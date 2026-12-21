import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Answer, MainAnswerVersion, RunTotals } from "@debateai/contract";
import { loadReportCatalogs, type ReportCatalogLoader, type ReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { buildReportModel } from "../../apps/ui/lib/report/reportModel.js";
import { STORY_FIXTURE_ANSWER, STORY_FIXTURE_DEBATE_ID, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import { toStoryView } from "../../apps/ui/lib/v3/storyView.js";
import { totalsLine } from "../../apps/ui/lib/v4/runTotals.js";

/*
 * The one-company pages, part 4, outside the V4 map: the stored label of an answer whose main answer as it stands one company's AIs rewrote
 * ("Clear answer" reads "Close call" on the classic story pill and the classic report's cover, as the runner derives a one-company debate's
 * label), and S12 on the totals line. Made-up figures only.
 */
const V4 = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const loadFromFiles: ReportCatalogLoader = async (locale, namespace) =>
  JSON.parse(readFileSync(resolve(process.cwd(), "apps/ui/messages", locale, `${namespace}.json`), "utf8")) as Record<string, string>;
let ENGLISH: ReportCatalogs;
beforeAll(async () => {
  ENGLISH = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: loadFromFiles });
});

const version = (n: number, oneCompany: boolean): MainAnswerVersion => ({
  version: n, updated_at: `2026-10-2${String(7 + n)}T10:00:00.000Z`, trigger: "PATH_REWRITE", position_ref: "n-mix",
  segments: [{ text: `Version ${String(n)}.` }], ...(oneCompany ? { one_company: true as const } : {})
});
/** The fixture's answer labelled "Clear answer", with main-answer versions that say, oldest first, whether one company wrote each. */
const clear = (...companies: readonly boolean[]): Answer => {
  const history = companies.map((oneCompany, at) => version(at + 1, oneCompany));
  return { ...STORY_FIXTURE_ANSWER, verdict_state: "SUPPORTED", ...(history.length === 0 ? {} : { main_answer: { current: history.at(-1)!, history } }) } as Answer;
};

describe("the stored label of the reverse case", () => {
  it("the story pill: \"Close call\" when the main answer as it stands is one company's; as stored when several wrote it or only an earlier version was one's", () => {
    const label = (answer: Answer) => toStoryView(answer, storyFixture("READY"), STORY_FIXTURE_DEBATE_ID, "en").label;
    expect(label(clear())).toBe("SUPPORTED");
    expect(label(clear(false))).toBe("SUPPORTED");
    expect(label(clear(true, false))).toBe("SUPPORTED");
    expect(label(clear(false, true))).toBe("CONTESTED");
  });

  it("the classic report's cover", () => {
    const words = (answer: Answer) => buildReportModel(answer, storyFixture("READY"), new Date("2026-11-01T12:00:00.000Z"), ENGLISH).cover.labelWords;
    expect(words(clear(false))).toBe("Clear answer");
    expect(words(clear(false, true))).toBe("Close call");
  });
});

describe("S12, the totals line of a debate of one company's AIs", () => {
  const totals = (over: Partial<RunTotals> = {}): RunTotals => ({ ais: 1, calls: 40, searches: 3, pages: 6, digs: 0, ...over });
  const ais = (over: Partial<RunTotals> = {}) => totalsLine(totals(over), V4, "en")!.split(" · ")[0];

  it("is the approved sentence", () => {
    expect(V4["v4.totals.ais.oneCompany"]).toBe("{n} AIs, all from one company");
  });

  it("two or more models of the one company: \"{n} AIs, all from one company\"; one model: \"1 AI\"; no count of models: as before", () => {
    expect(ais({ models: 3 })).toBe("3 AIs, all from one company");
    expect(ais({ models: 2 })).toBe("2 AIs, all from one company");
    expect(ais({ models: 1 })).toBe("1 AI");
    expect(ais()).toBe("1 AI");
    expect(ais({ ais: 4 })).toBe("4 AIs, each from a different company");
    // The rest of the line is the same with or without the count of models.
    expect(totalsLine(totals({ models: 3 }), V4, "en")!.split(" · ").slice(1)).toEqual(totalsLine(totals(), V4, "en")!.split(" · ").slice(1));
  });
});

describe("the classic answer drawer's label", () => {
  it("is drawn through the same cap (answerLabelOf), never the stored label as it is", () => {
    const drawer = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/AnswerHonestyDrawer.tsx"), "utf8");
    expect(drawer).toContain("const shownLabel = answerLabelOf(answer, answer.verdict_state);");
    expect(drawer).toContain("{storyLabelWords(shownLabel, publicCatalog)}");
    expect(drawer).not.toContain("storyLabelWords(answer.verdict_state");
  });
});
