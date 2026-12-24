import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { Answer, MainAnswerVersion, RunTotals } from "@debateai/contract";
import { loadReportCatalogs, type ReportCatalogLoader, type ReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { buildReportModel } from "../../apps/ui/lib/report/reportModel.js";
import { STORY_FIXTURE_ANSWER, STORY_FIXTURE_DEBATE_ID, storyFixture } from "../../apps/ui/lib/v3/storyFixture.js";
import { toStoryView } from "../../apps/ui/lib/v3/storyView.js";
import { companyHeadKey, companyLineKey, partSettledKey } from "../../apps/ui/lib/v4/oneCompany.js";
import { totalsLine } from "../../apps/ui/lib/v4/runTotals.js";
import { sameCompanyAnswer } from "../../apps/ui/lib/v4/trust.js";

/*
 * The one-company pages, part 4, outside the V4 map: the classic pages, which show the first answer, keep its stored label whatever a later
 * main-answer version is (an earlier answer several companies wrote keeps its own words; a one-company first answer comes labelled by the
 * runner), and S12 on the totals line. Made-up figures only.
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

describe("the classic pages show the FIRST answer, so they keep its own label whatever a later version is", () => {
  it("the story pill", () => {
    const label = (answer: Answer) => toStoryView(answer, storyFixture("READY"), STORY_FIXTURE_DEBATE_ID, "en").label;
    for (const answer of [clear(), clear(false), clear(true, false), clear(false, true)]) expect(label(answer)).toBe("SUPPORTED");
  });

  it("the classic report's cover", () => {
    const words = (answer: Answer) => buildReportModel(answer, storyFixture("READY"), new Date("2026-11-01T12:00:00.000Z"), ENGLISH).cover.labelWords;
    expect(words(clear(false))).toBe("Clear answer");
    expect(words(clear(false, true))).toBe("Clear answer");
  });
});

describe("over what a path settled", () => {
  const same = { trust: null, mark: "SAME_COMPANY_AGREED" as const };
  const another = { trust: "SURE" as const, basis: "WEB_CHECKED_AND_AGREED" as const };
  it("one company's AIs agreed on it; once another company's checked a point of it, and on every other debate, it is settled", () => {
    const agreed = "v4.oneCompany.partAgreed", settled = "v4.paths.partSettled";
    expect(partSettledKey({ oneCompany: true, points: [] })).toBe(agreed);
    expect(partSettledKey({ oneCompany: true, points: [same, { trust: "DIDNT_HOLD" }] })).toBe(agreed);
    expect(partSettledKey({ oneCompany: true, points: [same, another] })).toBe(settled);
    for (const points of [[], [same], [another]]) expect(partSettledKey({ points })).toBe(settled);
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
  it("is the first answer's stored label, as the drawer has always said it (no cap reads a later version there; only one no AI could check is capped)", () => {
    const drawer = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/AnswerHonestyDrawer.tsx"), "utf8");
    expect(drawer).toContain("{storyLabelWords(labelOfAnswer(answer, answer.verdict_state), publicCatalog)}");
    expect(drawer).not.toContain("main_answer");
  });
});

describe("the mock's public list row", () => {
  it("says `main_answer_one_company` when its page's main-answer update was written by one company, as the API's list does; nothing otherwise", async () => {
    const { publicList } = await import("../../tools/v4-mock-api/public-votes.js");
    const { PublicDebateListSchema } = await import("@debateai/contract");
    const { publicReadsDebate } = await import("../support/publicPageReadsFixture.js");
    const page = publicReadsDebate();
    const row = (debate: unknown) => PublicDebateListSchema.parse(publicList([debate], () => true, 10, 0)).items[0]!;
    expect(row(page).main_answer_one_company).toBeUndefined();
    expect(row({ ...page, main_answer_update: { ...page.main_answer_update!, one_company: true } }).main_answer_one_company).toBe(true);
  });

  it("says `one_company` when the debate itself ran on one company's AIs, as the API's list does; nothing otherwise", async () => {
    const { publicList } = await import("../../tools/v4-mock-api/public-votes.js");
    const { PublicDebateListSchema } = await import("@debateai/contract");
    const { publicReadsDebate } = await import("../support/publicPageReadsFixture.js");
    const { one_company: _one, ...page } = publicReadsDebate();
    const row = (debate: unknown) => PublicDebateListSchema.parse(publicList([debate], () => true, 10, 0)).items[0]!;
    expect(row(page).one_company).toBeUndefined();
    expect(row({ ...page, one_company: true }).one_company).toBe(true);
  });
});


describe("an answer only the same company's AIs checked", () => {
  const PLACES = ["WHOLE_ANSWER", "LEFT_OUT", "PDF_WHOLE_ANSWER", "PDF_LEFT_OUT"] as const;

  it("its line and the word \"agreed\" stand only where no other company's AI checked anything", () => {
    for (const place of PLACES) {
      expect(companyLineKey("ONE", place), place).toBeTypeOf("string");
      for (const state of ["JOINED", "JOINED_ANSWER", "SEVERAL"] as const) expect(companyLineKey(state, place), `${state} ${place}`).toBeNull();
    }
  });

  it("where no AI could check the answer, the debate's line says only who took part, and there is none where another company had joined in", () => {
    for (const place of ["HEAD_DONE", "PDF"] as const) {
      expect(companyHeadKey("ONE", place, true), place).not.toBe(companyLineKey("ONE", place));
      expect(companyHeadKey("ONE", place, false), place).toBe(companyLineKey("ONE", place));
      for (const state of ["JOINED", "JOINED_ANSWER", "SEVERAL"] as const) expect(companyHeadKey(state, place, true), `${state} ${place}`).toBeNull();
      expect(companyHeadKey("JOINED", place, false), place).toBe(companyLineKey("JOINED", place));
    }
  });

  it("another company's check of the debate, or of the version that stands, takes them away; an answer of several companies never has them", () => {
    expect(sameCompanyAnswer({}, true, undefined, undefined)).toBe(true);
    expect(sameCompanyAnswer({ answerOneCompany: true }, false, undefined, { one_company: true })).toBe(true);
    for (const otherChecked of ["SOME", "ANSWER"] as const) expect(sameCompanyAnswer({ answerOneCompany: true }, true, otherChecked, null), otherChecked).toBe(false);
    expect(sameCompanyAnswer({ answerOneCompany: true }, true, undefined, { one_company: true, other_company_checked: true })).toBe(false);
    expect(sameCompanyAnswer({ answerOneCompany: true, answerUnchecked: true }, false, undefined, undefined)).toBe(false);
    expect(sameCompanyAnswer({}, false, undefined, undefined)).toBe(false);
  });
});
