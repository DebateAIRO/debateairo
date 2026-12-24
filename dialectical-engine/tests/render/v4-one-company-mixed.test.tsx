// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer, InvestigationReportVersion, MainAnswerVersion, PublicDebate, PublicDebateSummary, RunProjection, WebSource } from "../../packages/contract/src/index.js";
import { CATALOG, advance, click, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

const one = vi.hoisted(() => ({ company: false, reports: null as unknown, readRuns: [] as string[], runFact: null as boolean | null, runChecked: undefined as "SOME" | "ANSWER" | undefined, runFails: false,
  /** What "Write my report" does to the investigation, on the server's side. */
  onWrite: () => undefined as void }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
// The run read's `one_company`, as lib/v4/load.ts carries it to the served debate (`oneCompany`): set by `one.company`.
vi.mock("@/lib/v4/load", async (original) => {
  const mocked = (await import("./v4-debate-harness.js")).loadMock(await original()) as Record<string, unknown> & {
    loadV4: (id: string) => Promise<Record<string, unknown>>;
  };
  return {
    ...mocked,
    loadV4: async (id: string) => {
      const read = await mocked.loadV4(id);
      return one.company && read.kind === "SERVED" ? { ...read, oneCompany: true } : read;
    },
    // A fresh object at each read, as the server's answer is: the page follows its digs each time the reports are read.
    loadInvestigation: async () => structuredClone(one.reports),
    writeReport: async () => {
      one.onWrite();
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0, emailed: false };
    }
  };
});
// The run read the page asks again when a dig lands (lib/v4/oneCompanyFollow.ts): its `one_company` is `one.runFact`, its
// `other_company_checked` `one.runChecked`.
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<Record<string, unknown> & { contractClient: Record<string, unknown> }>();
  return {
    ...real,
    contractClient: new Proxy(real.contractClient, {
      get: (target, key) => (key === "readRun"
        ? async (runId: string) => {
          one.readRuns.push(runId);
          if (one.runFails) throw new Error("the run read failed");
          return { run_ref: runId, question_line: "q", state: "SETTLED", terminal_reason: null, hold_until: null, ...(one.runFact === true ? { one_company: true } : {}),
            ...(one.runChecked === undefined ? {} : { other_company_checked: one.runChecked }) };
        }
        : Reflect.get(target, key))
    })
  };
});
vi.mock("@/lib/v4/reportWriting", async (original) => ({ ...(await original()), loadRunPublished: async () => false }));
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()),
  usePublicStage: () => null
}));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { PublicDebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import { LandingSample } from "../../apps/ui/components/landing/LandingSample.js";
import { V4PublicReportPage } from "../../apps/ui/components/v4/V4PublicReportPage.js";
import { ReportVersion } from "../../apps/ui/components/v4/V4ReportClient.js";
import { V4PathRewrite, V4RewriteDigPoints } from "../../apps/ui/components/v4/V4PathRewrite.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { publicPathViews } from "../../apps/ui/lib/v4/publicPage.js";
import { answerSureKey } from "../../apps/ui/lib/v4/mapLooks.js";
import { mainAnswerVersionAt, rowLabelOf } from "../../apps/ui/lib/v4/trust.js";
import type { DigLink, DigView, V4Path, V4Point } from "../../apps/ui/lib/v4/types.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { sameCompanyBody } from "../../tools/v4-mock-api/same-company.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

/*
 * The one-company pages, part 4: debates whose digs were written by a different number of companies than the debate itself.
 *  - The reverse case: a debate of several companies whose main answer as it stands a one-company dig rewrote (the newest version's
 *    `one_company`) shows that answer as one company's: its word never "Sure" nor "Sure, for the case named", its label never "Clear
 *    answer", and S7 beside it, on the owner's map, its report, the public page and its report. An earlier version keeps its own words.
 *  - A dig's own parts follow that dig's fact (its own run read, its contribution), whatever the debate above it is.
 *  - The debate's own fact goes stale on an open page: when a dig lands the page reads it again (the notes drop), and a newer main answer
 *    one company wrote brings the cap without a reload.
 * Side by side each time: one company, several, the reverse, and the notes dropped. Made-up texts only.
 */
const JOINED = "AIs from one company wrote this debate, and AIs from another company joined in to check it. Points checked only by the same company's AI are marked.";
const S6 = "Only AIs from one company took part in this debate. An AI from the same company checked it, not one from another company.";
const S7 = "One company's AIs wrote and checked this answer, so read it with more care than usual.";
const ANSWER_CHECKED_ELSEWHERE = "One company's AIs wrote this answer, and an AI from another company checked it.";
const ONE_READER = "Only one AI read this page, and no second AI checked it.";
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const PUBLIC = messages("public");
const HOME = messages("home");

const version = (n: number, oneCompany: boolean, at = `2026-10-2${String(7 + n)}T10:00:00.000Z`): MainAnswerVersion => ({
  version: n, updated_at: at, trigger: "PATH_REWRITE", position_ref: "n-mix",
  segments: [{ text: `The main answer as version ${String(n)} has it.` }], ...(oneCompany ? { one_company: true as const } : {})
});
/** A main answer whose versions say, oldest first, whether one company wrote each. */
const mainAnswer = (...companies: readonly boolean[]): NonNullable<Answer["main_answer"]> => {
  const history = companies.map((oneCompany, at) => version(at + 1, oneCompany));
  return { current: history.at(-1) ?? null, history };
};
const html = (element: ReactElement): HTMLElement => {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host;
};
const source = (id: string, extra: Partial<WebSource> = {}): WebSource => ({
  extract_id: id, quote: `A made-up line from page ${id}.`, title: `Made-up report ${id}`, site: "grid-costs.example", link: `https://grid-costs.example/${id}`,
  read_depth: "WHOLE", explanation: { text: `Reader one says what page ${id} is about.`, language: "en" }, published_on: "2025-06-12", ...extra
});

/** A report version's paths on a debate without paths of its own (no path id, no word): the cover has only the points to count, all "Sure". */
const noWordPaths = [{ level: 0, line: "The first side held up.", summary: "A made-up summary.", fate: "HELD_UP",
  points: [{ text: "A made-up point.", trust: "SURE", side: "for", sources: [] }, { text: "Another made-up point.", trust: "SURE", side: "for", sources: [] }] }];
/** The cover's "How sure" line as it is written, or null when it writes none. */
const howSureSaid = (host: Element): string | null => host.querySelector(".rp-covFoot .howSure p")?.textContent ?? null;
const coverShades = (host: Element): string[] => [...host.querySelectorAll(".rp-covFoot .mix > span")].map((shade) => shade.className);

describe("the reverse case: one cap, in lib/v4/trust.ts", () => {
  /** A path debate whose answer, worked out from its paths, is "Sure"; its first path's own word too. */
  const answer = (runId: string, main?: NonNullable<Answer["main_answer"]>): Answer => seededAnswer(runId, {
    branches: branchesFixture([branchFixture(1), branchFixture(2)], { main_trust: "SURE" }), ...(main === undefined ? {} : { main_answer: main })
  });

  it("the owner's map: the answer's word withheld and the map says so; the paths keep their words; several, one company and an earlier version side by side", () => {
    const runId = crypto.randomUUID();
    const several = buildV4Map({ runId, answer: answer(runId, mainAnswer(false)), story: null });
    const reverse = buildV4Map({ runId, answer: answer(runId, mainAnswer(false, true)), story: null });
    const earlier = buildV4Map({ runId, answer: answer(runId, mainAnswer(true, false)), story: null });
    const firstOnly = buildV4Map({ runId, answer: answer(runId), story: null });
    const oneCompany = buildV4Map({ runId, answer: answer(runId, mainAnswer(true)), story: null, oneCompany: true });
    expect(several.mainTrust).toBe("SURE");
    expect(several.answerOneCompany).toBeUndefined();
    expect(reverse.mainTrust).toBeNull();
    expect(reverse.answerOneCompany).toBe(true);
    // Only the answer: every path, point and count is the several-company map's.
    expect({ ...reverse, mainTrust: several.mainTrust, answerOneCompany: undefined }).toEqual({ ...several, answerOneCompany: undefined });
    // An earlier version one company wrote, and a debate that stands on its first answer: as several.
    expect(earlier.mainTrust).toBe("SURE");
    expect(earlier.answerOneCompany).toBeUndefined();
    expect(firstOnly.answerOneCompany).toBeUndefined();
    // A debate of one company has no answer word either and says so on its own (S7 from its fact), not as the reverse case.
    expect(oneCompany.oneCompany).toBe(true);
    expect(oneCompany.mainTrust).toBeNull();
    expect(oneCompany.answerOneCompany).toBeUndefined();
  });

  it("the public page's map: the main-answer update's fact", () => {
    const base = publicReadsDebate({ branches: { ...publicReadsDebate().branches!, main_trust: "SURE" } });
    const update = base.main_answer_update!;
    const several = publicMapOf(base).map;
    const reverse = publicMapOf({ ...base, main_answer_update: { ...update, one_company: true } }).map;
    const oneCompany = publicMapOf({ ...base, one_company: true }).map;
    expect(several.mainTrust).toBe("SURE");
    expect(several.answerOneCompany).toBeUndefined();
    expect(reverse.mainTrust).toBeNull();
    expect(reverse.answerOneCompany).toBe(true);
    expect(reverse.paths).toEqual(several.paths);
    expect(oneCompany.oneCompany).toBe(true);
    expect(oneCompany.answerOneCompany).toBeUndefined();
  });

  it("a list row's label: \"Clear answer\" reads \"Close call\" when the row says its page's answer is one company's; any other label, and any other row, as stored", () => {
    expect(rowLabelOf({ main_answer_one_company: true }, "SUPPORTED")).toBe("CONTESTED");
    expect(rowLabelOf({}, "SUPPORTED")).toBe("SUPPORTED");
    for (const label of ["CONTESTED", "UNSUPPORTED", "SPLIT", null] as const) expect(rowLabelOf({ main_answer_one_company: true }, label)).toBe(label);
  });

  it("the version that stood when a report was written", () => {
    const history = [version(1, false, "2026-11-01T10:00:00.000Z"), version(2, true, "2026-11-03T10:00:00.000Z")];
    expect(mainAnswerVersionAt(history, "2026-10-30T10:00:00.000Z")).toBeNull();
    expect(mainAnswerVersionAt(history, "2026-11-02T10:00:00.000Z")?.version).toBe(1);
    expect(mainAnswerVersionAt(history, "2026-11-03T10:00:00.000Z")?.version).toBe(2);
    expect(mainAnswerVersionAt(undefined, "2026-11-03T10:00:00.000Z")).toBeNull();
  });
});

describe("the report's cover", () => {
  const finished = {
    report_version: 1, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
    answer: { segments: ["A made-up report answer."] }, story: null, sources: [], shortened: false,
    paths: [{ path_id: "b1", level: 1, line: "Path one held up.", fate: "HELD_UP", trust: "SURE",
      points: [{ text: "A made-up point.", trust: "SURE", sources: [] }, { text: "Another made-up point.", trust: "STILL_ARGUED", sources: [] }] }]
  } as unknown as InvestigationReportVersion;
  const cover = (over: Partial<Parameters<typeof ReportVersion>[0]> = {}) => html(
    <ReportVersion version={finished as never} isCurrent webNote={null} question="Should the harbour light the pier?" mapHref="/debates/r-1"
      locale="en" language="en" catalog={CATALOG} actions={null} after={null} {...over} />
  );

  it("a version that covered a main answer one company wrote: its word withheld, and S7 beside it; otherwise as before", () => {
    const plain = cover();
    const reverse = cover({ answerOneCompany: true });
    expect(plain.textContent).toContain(CATALOG[answerSureKey("SURE")]!);
    expect(plain.querySelector("[data-one-company-trust]")).toBeNull();
    // No word of the answer's own: neither the "Sure" that was worked out nor a "Still argued" nobody found.
    expect(howSureSaid(plain)).not.toBeNull();
    expect(howSureSaid(reverse)).toBeNull();
    expect(reverse.textContent).not.toContain(CATALOG[answerSureKey("SURE")]!);
    expect(reverse.querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
    expect(reverse.querySelector("[data-report-one-company]")).toBeNull();
  });

  it("with no answer word (a debate without paths): the count of the points speaks for several companies' answer; for one company's, only the shades", () => {
    const noWord = { ...finished, paths: noWordPaths } as unknown as typeof finished;
    const several = cover({ version: noWord as never });
    const reverse = cover({ version: noWord as never, answerOneCompany: true });
    const oneCompany = cover({ version: noWord as never, oneCompany: true });
    expect(howSureSaid(several)).toBe(`${CATALOG["v4.panel.confidence"]} ${CATALOG["v4.sure.SURE.all"]}`);
    expect(coverShades(several)).toEqual(["sh-sure"]);
    expect(reverse.querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
    expect(howSureSaid(reverse)).toBeNull();
    expect(reverse.querySelector(".rp-covFoot")!.textContent).not.toContain(CATALOG["v4.panel.confidence"]);
    // The shades stay, with their key, and nothing is read out in the sentence's place.
    expect(coverShades(reverse)).toEqual(["sh-sure"]);
    expect(reverse.querySelector(".rp-covFoot .key")?.outerHTML).toBe(several.querySelector(".rp-covFoot .key")!.outerHTML);
    expect(reverse.querySelector(".rp-covFoot .mix")?.getAttribute("aria-hidden")).toBe("true");
    expect(reverse.querySelector(".rp-covFoot [aria-label], .rp-covFoot .sr")).toBeNull();
    // A debate of one company: its points keep the words another company's AI gave them, and no sentence calls the answer sure.
    expect(howSureSaid(oneCompany)).toBeNull();
    expect(coverShades(oneCompany)).toEqual(["sh-sure"]);
    expect(oneCompany.querySelector("[data-one-company-trust]")).toBeNull();
  });
});

describe("the owner's pages", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = false;
    one.reports = null;
    one.readRuns = [];
    one.runFact = null;
    one.runChecked = undefined;
    one.runFails = false;
    // The page's share comes from the harness, so every run read these tests count is the fact's own (lib/v4/oneCompanyFollow.ts).
    harness.runShare = { basisPoints: null, ownWorkBasisPoints: null, expected: null };
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });
  const note = (): string | null => page().querySelector(".m4AnswerCard [data-one-company-trust]")?.textContent ?? null;
  const head = (): string | null => page().querySelector("[data-debate-head] [data-one-company]")?.textContent ?? null;

  it("the answer card: S7 for one company and for the reverse case; none for several, nor when only an earlier version was one company's", async () => {
    const seen: Array<string | null> = [];
    for (const [company, main] of [[false, mainAnswer(false)], [false, mainAnswer(false, true)], [false, mainAnswer(true, false)], [true, mainAnswer(true)]] as const) {
      const runId = crypto.randomUUID();
      one.company = company;
      harness.answer = seededAnswer(runId, { main_answer: main });
      await mountMap(1600, runId);
      seen.push(note());
      if (!company) expect(head()).toBeNull();
      await unmountMap();
    }
    expect(seen).toEqual([null, S7, null, S7]);
  });

  it("a dig's change landing while the page is open: the main answer one company wrote brings S7 without a reload", async () => {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, { main_answer: { ...mainAnswer(false), writing: true } });
    harness.fresh = seededAnswer(runId, { main_answer: mainAnswer(false, true) });
    await mountMap(1600, runId);
    expect(note()).toBeNull();
    await advance(16_000);
    await settle();
    expect(note()).toBe(S7);
  });

  it("the notes dropped: a one-company debate whose dig of several companies lands while it is open reads its fact again, and the notes go", async () => {
    const runId = crypto.randomUUID();
    one.company = true;
    one.runFact = false;
    harness.answer = seededAnswer(runId, { main_answer: { ...mainAnswer(true), writing: true } });
    harness.fresh = seededAnswer(runId, { main_answer: mainAnswer(true, false) });
    await mountMap(1600, runId);
    expect(head()).toBe(S6);
    expect(note()).toBe(S7);
    // Nothing reads the fact as the page opens (its first read is the load's); the landing reads it again, once.
    expect(one.readRuns).toEqual([]);
    await advance(16_000);
    await settle();
    expect(one.readRuns).toEqual([runId]);
    expect(head()).toBeNull();
    expect(note()).toBeNull();
  });

  it("a landing whose read of the fact fails changes nothing: the notes stay, and nothing is read again on its own", async () => {
    const runId = crypto.randomUUID();
    one.company = true;
    one.runFails = true;
    harness.answer = seededAnswer(runId, { main_answer: { ...mainAnswer(true), writing: true } });
    harness.fresh = seededAnswer(runId, { main_answer: mainAnswer(true, false) });
    await mountMap(1600, runId);
    await advance(16_000);
    await settle();
    expect(one.readRuns).toEqual([runId]);
    expect(head()).toBe(S6);
    await advance(120_000);
    await settle();
    expect(one.readRuns).toEqual([runId]);
    expect(head()).toBe(S6);
  });

  it("a dig that another company's AI checked lands while the page is open: its head says that they joined in, and the answer keeps its note", async () => {
    const runId = crypto.randomUUID();
    one.company = true;
    one.runFact = true;
    one.runChecked = "SOME";
    harness.answer = seededAnswer(runId, { main_answer: { ...mainAnswer(true), writing: true } });
    harness.fresh = seededAnswer(runId, { main_answer: mainAnswer(true, true) });
    await mountMap(1600, runId);
    expect(head()).toBe(S6);
    await advance(16_000);
    await settle();
    expect(one.readRuns).toEqual([runId]);
    expect(head()).toBe(JOINED);
    expect(note()).toBe(S7);
  });

  it("only the story was left when another company's AI came back and checked it: the page's head says so once it lands; a debate of several companies reads nothing", async () => {
    for (const company of [true, false]) {
      const runId = crypto.randomUUID();
      one.company = company;
      one.runFact = company;
      one.runChecked = company ? "SOME" : undefined;
      one.readRuns = [];
      harness.answer = seededAnswer(runId);
      const landed = harness.story;
      harness.story = { ...landed!, status: "WRITING" } as unknown as typeof landed;
      await mountMap(1600, runId);
      expect([head(), one.readRuns]).toEqual([company ? S6 : null, []]);
      harness.story = landed;
      await advance(60_000);
      await settle();
      expect([head(), one.readRuns]).toEqual([company ? JOINED : null, company ? [runId] : []]);
      await unmountMap();
    }
  });

  it("nothing lands: the fact is not read again, however long the page stays open", async () => {
    const runId = crypto.randomUUID();
    one.company = true;
    one.runFact = false;
    harness.answer = seededAnswer(runId, { main_answer: mainAnswer(true) });
    await mountMap(1600, runId);
    await advance(120_000);
    await settle();
    expect(one.readRuns).toEqual([]);
    expect(head()).toBe(S6);
  });

  it("the same landing when the debate is still one company's (its dig was one company's too): the notes stay", async () => {
    const runId = crypto.randomUUID();
    one.company = true;
    one.runFact = true;
    harness.answer = seededAnswer(runId, { main_answer: { ...mainAnswer(true), writing: true } });
    harness.fresh = seededAnswer(runId, { main_answer: mainAnswer(true, true) });
    await mountMap(1600, runId);
    await advance(16_000);
    await settle();
    expect(one.readRuns).toEqual([runId]);
    expect(head()).toBe(S6);
    expect(note()).toBe(S7);
  });

  it("the report page: a version written after the main answer one company wrote carries S7; one written before keeps its words", async () => {
    const runId = crypto.randomUUID();
    const history = [version(1, false, "2026-11-01T10:00:00.000Z"), version(2, true, "2026-11-03T10:00:00.000Z")];
    harness.answer = seededAnswer(runId, { main_answer: { current: history[1]!, history } });
    const finished = (n: number, writtenAt: string) => ({
      report_version: n, closed_at: writtenAt, state: "READY", written_at: writtenAt, answer: { segments: ["A made-up report answer."] }, story: null,
      sources: [], shortened: false,
      paths: [{ path_id: "b1", level: 0, line: "Path one held up.", summary: "A made-up summary.", fate: "HELD_UP", trust: "SURE",
        points: [{ text: "A made-up point.", trust: "SURE", side: "for", sources: [] }] }]
    });
    const { InvestigationReportsSchema } = await import("../../packages/contract/src/index.js");
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const cover = async (writtenAt: string, over: Readonly<Record<string, unknown>> = {}): Promise<Element> => {
      one.reports = InvestigationReportsSchema.parse({ investigation_id: "5b0c0000-0000-4000-8000-0000000000a1", root_run_id: runId, state: "OPEN", digs: 0, versions: [{ ...finished(1, writtenAt), ...over }], current: 1 });
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(<V4ReportClient id={runId} locale="en" catalog={CATALOG} newDebateCatalog={{}} />));
      await settle();
      const copy = host.cloneNode(true) as Element;
      await act(async () => root.unmount());
      host.remove();
      return copy;
    };
    const before = await cover("2026-11-02T10:00:00.000Z");
    const after = await cover("2026-11-04T10:00:00.000Z");
    expect(before.querySelector("[data-report-version-body]")).not.toBeNull();
    expect(before.querySelector("[data-one-company-trust]")).toBeNull();
    expect(before.textContent).toContain(CATALOG[answerSureKey("SURE")]!);
    expect(after.querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
    expect(howSureSaid(after)).toBeNull();
    // With no answer word: the points' count speaks for the earlier version, and never beside S7.
    const beforeNoWord = await cover("2026-11-02T10:00:00.000Z", { paths: noWordPaths });
    const afterNoWord = await cover("2026-11-04T10:00:00.000Z", { paths: noWordPaths });
    expect(howSureSaid(beforeNoWord)).toContain(CATALOG["v4.sure.SURE.all"]);
    expect(afterNoWord.querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
    expect(howSureSaid(afterNoWord)).toBeNull();
    expect(coverShades(afterNoWord)).toEqual(["sh-sure"]);
  });

  it("the report's list of digs: a one-company dig's bar says nothing was checked without \"yet\"; a several-company one keeps it", async () => {
    const { InvestigationReportsSchema } = await import("../../packages/contract/src/index.js");
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const bars: string[] = [];
    for (const digOne of [false, true]) {
      const runId = crypto.randomUUID();
      one.reports = InvestigationReportsSchema.parse({ investigation_id: null, root_run_id: runId, state: "OPEN", digs: 0, versions: [], current: null });
      harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places: ["path:n-smr"], mode: "quick",
        created_at: "2026-10-31T10:00:00.000Z" }] };
      harness.digView = (link: DigLink) => ({ link, state: "DONE", headline: "The dig's short answer.", counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
        ...(digOne ? { oneCompany: true as const } : {}) });
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      await act(async () => root.render(<V4ReportClient id={runId} locale="en" catalog={CATALOG} newDebateCatalog={{}} />));
      await settle();
      bars.push([...host.querySelectorAll("[data-report-bar]")].map((bar) => bar.textContent ?? "").join(" | "));
      await act(async () => root.unmount());
      host.remove();
    }
    expect(bars[0]).toContain(CATALOG["v4.sure.none"]);
    expect(bars[1]).toContain(CATALOG["v4.trustCount.none"]);
    expect(bars[1]).not.toContain(CATALOG["v4.sure.none"]);
  });

  it("a dig's own bar follows its own fact: a one-company dig on a several-company map says nothing was checked without \"yet\"", async () => {
    const bars: string[] = [];
    for (const digOne of [false, true]) {
      const runId = crypto.randomUUID();
      harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places: ["path:n-smr"], mode: "quick",
        created_at: "2026-10-31T10:00:00.000Z" }] };
      harness.digView = (link: DigLink) => ({ link, state: "DONE", headline: "The dig's short answer.", counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
        ...(digOne ? { oneCompany: true as const } : {}) });
      await mountMap(1600, runId);
      bars.push(page().querySelector(".m4MapDig .m4BarTrack")?.getAttribute("aria-label") ?? "");
      // And in its panel, once opened.
      await click(page().querySelector<HTMLButtonElement>(".m4MapDig")!);
      bars.push(page().querySelector(".m4PanelBar")?.textContent ?? "");
      await unmountMap();
    }
    const [card, cardPanel, oneCard, onePanel] = bars;
    expect(card).toContain(CATALOG["v4.sure.none"]);
    expect(cardPanel).toContain(CATALOG["v4.sure.none"]);
    expect(oneCard).toContain(CATALOG["v4.trustCount.none"]);
    expect(oneCard).not.toContain(CATALOG["v4.sure.none"]);
    expect(onePanel).toContain(CATALOG["v4.trustCount.none"]);
    expect(onePanel).not.toContain(CATALOG["v4.sure.none"]);
  });
});

describe("a dig's own fact", () => {
  it("its view: a one-company dig's points its own company agreed with carry the grey mark and are counted apart; one another company checked keeps its word", async () => {
    const { loadDigView } = await vi.importActual<typeof import("../../apps/ui/lib/v4/load.js")>("../../apps/ui/lib/v4/load.js");
    const parentRunId = crypto.randomUUID();
    const childRunId = crypto.randomUUID();
    const link: DigLink = { parentRunId, childRunId, openQuestionIds: [], questions: ["A dig."], mode: "quick", startedAt: null };
    const digAnswer = seededAnswer(childRunId, { dig: { parent_run_id: parentRunId, position_ref: "n-mix", places: ["path:n-mix"], level: 1, picks: [], rewrite: null } });
    const view = async (oneCompany: boolean, served: Answer = digAnswer) => loadDigView(link, {
      readRun: async () => ({ run_ref: childRunId, question_line: "q", state: "SETTLED", terminal_reason: null, hold_until: null,
        ...(oneCompany ? { one_company: true } : {}) }) as RunProjection,
      readRunAnswer: async () => served,
      readAnswerStory: async () => { throw new Error("a dig writes no story"); }
    } as never);
    const several = await view(false);
    const fact = await view(true, sameCompanyBody("TWO_MODELS", digAnswer, () => undefined) as Answer);
    const byAnother = await view(true);
    expect(several.oneCompany).toBeUndefined();
    expect(fact.oneCompany).toBe(true);
    expect(several.counts!.SURE + several.counts!.SURE_FOR_CASE).toBeGreaterThan(0);
    expect(fact.counts!.SURE + fact.counts!.SURE_FOR_CASE).toBe(0);
    expect(fact.counts!.STILL_ARGUED).toBe(several.counts!.STILL_ARGUED);
    expect(fact.sameCompanyAgreed).toBe(several.counts!.SURE + several.counts!.SURE_FOR_CASE);
    const grey = (fact.points ?? []).filter((point) => point.mark === "SAME_COMPANY_AGREED");
    expect(grey.every((point) => point.trust === null)).toBe(true);
    expect((fact.points ?? []).some((point) => point.trust === "SURE" || point.trust === "SURE_FOR_CASE")).toBe(false);
    // The debate is one company's, but another company's AI checked these points: today's words, no grey mark.
    expect(byAnother.counts).toEqual(several.counts);
    expect(byAnother.sameCompanyAgreed).toBeUndefined();
    expect((byAnother.points ?? []).some((point) => point.mark !== undefined)).toBe(false);
  });

  it("its points under a path it rewrote: a page only one AI read says so for a one-company dig, today's line for any other", () => {
    const point: V4Point = { id: "n1", text: "A made-up point.", trust: "STILL_ARGUED", basis: null, reasons: [], answeredBy: null, asOf: null,
      sources: [source("S1-1", { fewer_readers: true })] } as unknown as V4Point;
    const drawn = (oneCompany: boolean) => html(<V4RewriteDigPoints points={[point]} served={new Map()} catalog={CATALOG} locale="en"
      {...(oneCompany ? { oneCompany: true } : {})} />).textContent ?? "";
    expect(drawn(false)).toContain(CATALOG["v4.web.fewerReaders"]);
    expect(drawn(true)).toContain(ONE_READER);
    expect(drawn(true)).not.toContain(CATALOG["v4.web.fewerReaders"]);
  });

  it("the path it rewrote hands its points the dig's own fact (a failed rewrite shows them at once)", () => {
    const digRunId = crypto.randomUUID();
    const point = { id: "n1", text: "A made-up point.", trust: "STILL_ARGUED", basis: null, reasons: [], answeredBy: null, asOf: null,
      sources: [source("S1-1", { fewer_readers: true })] } as unknown as V4Point;
    const path = { id: "n-mix", fate: null, line: "A made-up path.", points: [], counts: { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 },
      unchecked: 0, open: [],
      rewrites: { original: { line: "A made-up path.", fate: null }, changedBelow: false, history: [{ rewrite_id: "rw-1", dig_run_id: digRunId, dig_level: 1,
        dig_finished_at: "2026-11-01T10:00:00.000Z", state: "FAILED", failed_at: "2026-11-01T10:05:00.000Z" }] } } as unknown as V4Path;
    const dig = (oneCompany: boolean): DigView => ({ link: { parentRunId: "p", childRunId: digRunId, openQuestionIds: [], questions: ["A dig."], mode: "quick", startedAt: null },
      state: "DONE", headline: null, counts: null, points: [point], ...(oneCompany ? { oneCompany: true as const } : {}) });
    const drawn = (oneCompany: boolean) => html(<V4PathRewrite path={path} digs={[dig(oneCompany)]} linkLevel={null} catalog={CATALOG} locale="en" />).textContent ?? "";
    expect(drawn(false)).toContain(CATALOG["v4.web.fewerReaders"]);
    expect(drawn(true)).toContain(ONE_READER);
    expect(drawn(true)).not.toContain(CATALOG["v4.web.fewerReaders"]);
  });

  it("its public paths: a one-company contribution's own paths mark no point checked and carry the fact; a several-company one's keep their marks", () => {
    const base = publicReadsDebate();
    const contribution = base.contributions![0]!;
    const withMarks = (oneCompany: boolean): PublicDebate => ({ ...base, contributions: [{ ...contribution, basis: "WEB",
      dig_paths: contribution.dig_paths!.map((own) => ({ ...own, sources: [{ ...source("S1-1"), cited_by: [1] }], checked: [{ place: 1, extract_id: "S1-1" }] })),
      ...(oneCompany ? { one_company: true as const } : {}) }] } as PublicDebate);
    const digPath = (debate: PublicDebate) => publicPathViews(debate).flatMap((path) => path.digs.flatMap((dig) => dig.paths))[0]!;
    expect(digPath(withMarks(false)).checked).toEqual([{ place: 1, extract_id: "S1-1" }]);
    expect(digPath(withMarks(false)).oneCompany).toBeUndefined();
    expect(digPath(withMarks(true)).checked).toBeUndefined();
    expect(digPath(withMarks(true)).oneCompany).toBe(true);
  });
});

describe("the report page left open while a dig lands, then a report finishes writing", () => {
  const BEFORE = [version(1, false, "2026-11-01T10:00:00.000Z")];
  const ONE_LANDED = [...BEFORE, version(2, true, "2026-11-03T10:00:00.000Z")];
  const answerOf = (runId: string, history: readonly MainAnswerVersion[]) => seededAnswer(runId, { main_answer: { current: history.at(-1)!, history: [...history] } });
  const writing = (waiting: number) => ({ report_version: 1, closed_at: "2026-11-04T09:50:00.000Z", state: "WRITING", waiting_for_digs: waiting });
  const ready = (n = 1, at = "2026-11-04T10:00:00.000Z") => ({ report_version: n, closed_at: at, state: "READY", written_at: at, answer: { segments: ["A made-up report answer."] },
    story: null, sources: [], shortened: false, paths: [{ path_id: "b1", level: 0, line: "Path one held up.", summary: "A made-up summary.", fate: "HELD_UP", trust: "SURE",
      points: [{ text: "A made-up point.", trust: "SURE", side: "for", sources: [] }] }] });
  const RUNNING = (link: DigLink) => ({ link, state: "RUNNING", headline: null, counts: null });
  const DONE = (state: string) => (link: DigLink) => ({ link, state: "DONE", headline: null, counts: { SURE: 1, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, rewrite: { state } });
  const SURE = CATALOG[answerSureKey("SURE")]!;
  let end: (() => Promise<void>) | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    Object.assign(one, { company: false, reports: null, readRuns: [], runFact: null, runFails: false, onWrite: () => undefined });
    harness.runShare = { basisPoints: null, ownWorkBasisPoints: null, expected: null };
  });
  afterEach(async () => {
    await end?.();
    end = null;
    vi.useRealTimers();
  });

  /** The report page of a debate with one dig, open (`versions` null: its reports could not be read); `covers` keeps every "How sure" line its cover was ever drawn with. */
  async function open(options: Readonly<{ versions: readonly unknown[] | null; history?: readonly MainAnswerVersion[]; dig?: unknown; reopened?: true }>) {
    const { InvestigationReportsSchema } = await import("../../packages/contract/src/index.js");
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const runId = crypto.randomUUID();
    const reports = (versions: readonly unknown[], reopened?: true): void => {
      const list = versions as readonly { state: string; report_version: number }[];
      one.reports = InvestigationReportsSchema.parse({ investigation_id: "5b0c0000-0000-4000-8000-0000000000a1", root_run_id: runId, state: list.length === 0 || reopened === true ? "OPEN" : "CLOSED",
        digs: 1, versions, current: list.filter((one) => one.state === "READY").at(-1)?.report_version ?? null });
    };
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places: ["path:n-smr"], mode: "quick", created_at: "2026-10-31T10:00:00.000Z" }] };
    harness.digView = (options.dig ?? RUNNING) as typeof harness.digView;
    harness.answer = answerOf(runId, options.history ?? BEFORE);
    if (options.versions === null) one.reports = null;
    else reports(options.versions, options.reopened);
    const host = document.createElement("div");
    document.body.append(host);
    const covers = new Set<string>();
    const watcher = new MutationObserver(() => { const said = howSureSaid(host); if (said !== null) covers.add(said); });
    watcher.observe(host, { childList: true, subtree: true, characterData: true });
    const root = createRoot(host);
    end = async () => { watcher.disconnect(); await act(async () => root.unmount()); host.remove(); };
    await act(async () => root.render(<V4ReportClient id={runId} locale="en" catalog={CATALOG} newDebateCatalog={{}} />));
    await settle();
    return {
      runId, host, covers, reports,
      /** The server's side: the answer's versions as they stand from now on (`null`: the read fails). */
      stands: (history: readonly MainAnswerVersion[] | null) => {
        harness.loadAnswer.mockImplementation(async () => (history === null ? null : answerOf(runId, history)));
      },
      write: async () => { await click(host.querySelector<HTMLButtonElement>("[data-report-write]")!); await settle(); },
      later: async (ms = 120_000) => { await advance(ms); await settle(); },
      s6: () => host.querySelector("[data-version] [data-report-one-company]")?.textContent ?? null,
      s7: () => host.querySelector("[data-one-company-trust]")?.textContent ?? null,
      shown: () => host.querySelector("[data-report-version-body]")?.getAttribute("data-version") ?? null
    };
  }

  it("a one-company dig lands while the page is idle, then \"Write my report\" there: the new report never says \"Sure.\" and carries S7", async () => {
    const page = await open({ versions: [] });
    page.stands(ONE_LANDED);
    harness.digView = DONE("READY") as never;
    await page.later(600_000);
    one.onWrite = () => page.reports([writing(0)]);
    await page.write();
    expect(page.shown()).toBeNull();
    page.reports([ready()]);
    await page.later();
    expect(page.shown()).toBe("1");
    expect(page.s7()).toBe(S7);
    expect([...page.covers]).toEqual([]);
  });

  it("the report waits for the dig, whose main answer is stored after the dig reads as done: the same", async () => {
    const page = await open({ versions: [writing(1)] });
    page.stands(BEFORE);
    harness.digView = DONE("WRITING") as never;
    await page.later(60_000);
    page.stands(ONE_LANDED);
    harness.digView = DONE("READY") as never;
    page.reports([writing(0)]);
    await page.later();
    page.reports([ready()]);
    await page.later();
    expect(page.s7()).toBe(S7);
    expect([...page.covers]).toEqual([]);
  });

  it("the report is drawn only once the answer that stands was read, however long that read takes", async () => {
    const page = await open({ versions: [writing(0)] });
    let answer: (value: Answer | null) => void = () => undefined;
    harness.loadAnswer.mockImplementation(() => new Promise((resolve) => { answer = resolve as typeof answer; }));
    page.reports([ready()]);
    await page.later();
    expect(page.shown()).toBeNull();
    answer(answerOf(page.runId, ONE_LANDED));
    await settle();
    expect(page.shown()).toBe("1");
    expect(page.s7()).toBe(S7);
  });

  it("an older read of the answer that comes back last changes nothing: S7 stays", async () => {
    const page = await open({ versions: [writing(1)] });
    const reads: Array<(value: Answer | null) => void> = [];
    harness.loadAnswer.mockImplementation(() => new Promise((resolve) => { reads.push(resolve as (value: Answer | null) => void); }));
    // The dig reads as done: the answer is read, before its new version is stored; that read is slow.
    harness.digView = DONE("READY") as never;
    await page.later(60_000);
    expect(reads).toHaveLength(1);
    page.reports([ready()]);
    await page.later();
    expect(reads).toHaveLength(2);
    reads[1]!(answerOf(page.runId, ONE_LANDED));
    await settle();
    expect(page.s7()).toBe(S7);
    reads[0]!(answerOf(page.runId, BEFORE));
    await settle();
    expect(page.s7()).toBe(S7);
  });

  it("the read of the answer fails once just as the report arrives: it is tried once more, and the report never says \"Sure.\"", async () => {
    const page = await open({ versions: [writing(0)] });
    page.stands(ONE_LANDED);
    harness.loadAnswer.mockImplementationOnce(async () => null);
    const before = harness.loadAnswer.mock.calls.length;
    page.reports([ready()]);
    await page.later();
    expect(page.shown()).toBe("1");
    expect(page.s7()).toBe(S7);
    expect([...page.covers]).toEqual([]);
    expect(harness.loadAnswer.mock.calls.length).toBe(before + 2);
  });

  it("the read keeps failing: two tries, no more however long the page stays open, and the report shows with what the page knew", async () => {
    const page = await open({ versions: [writing(0)] });
    page.stands(null);
    const before = harness.loadAnswer.mock.calls.length;
    page.reports([ready()]);
    await page.later(600_000);
    expect(page.shown()).toBe("1");
    expect(harness.loadAnswer.mock.calls.length).toBe(before + 2);
  });

  it("a second report, written from a page that already shows a first: it too is drawn from the answer that stands then", async () => {
    const page = await open({ versions: [ready()], reopened: true });
    expect(page.shown()).toBe("1");
    expect([...page.covers]).toEqual([expect.stringContaining(SURE)]);
    page.stands(ONE_LANDED);
    one.onWrite = () => page.reports([ready(), { ...writing(0), report_version: 2 }]);
    await page.write();
    page.covers.clear();
    page.reports([ready(), ready(2)]);
    await page.later();
    expect(page.shown()).toBe("2");
    expect(page.s7()).toBe(S7);
    expect([...page.covers]).toEqual([]);
  });

  it("\"Write my report\" when the report already stands at the press's own read: the same from its first draw", async () => {
    const page = await open({ versions: [] });
    page.stands(ONE_LANDED);
    one.onWrite = () => page.reports([ready()]);
    await page.write();
    expect(page.shown()).toBe("1");
    expect(page.s7()).toBe(S7);
    expect([...page.covers]).toEqual([]);
  });

  it("opening the page on a finished report waits for no read of the answer: the report shows while the read its digs bring is still out", async () => {
    harness.loadAnswer.mockImplementation(() => new Promise<Answer | null>(() => undefined));
    const page = await open({ versions: [ready()] });
    expect(page.shown()).toBe("1");
    // Its list of digs filling in reads each once; the report brings no read of its own.
    expect({ answers: harness.loadAnswer.mock.calls.length, runs: one.readRuns.length }).toEqual({ answers: 1, runs: 1 });
  });

  it("a read that fails changes nothing: the report shows, and a note the page already knew stays", async () => {
    const page = await open({ versions: [writing(0)], history: ONE_LANDED });
    page.stands(null);
    page.reports([ready()]);
    await page.later();
    expect(page.shown()).toBe("1");
    expect(page.s7()).toBe(S7);
    expect([...page.covers]).toEqual([]);
  });

  it("the versions could not be read at open; Try again, after a one-company dig landed, finds a report: it carries S7 from the first draw", async () => {
    const page = await open({ versions: null });
    page.stands(ONE_LANDED);
    page.reports([ready()]);
    await click([...page.host.querySelectorAll("button")].find((button) => button.textContent === CATALOG["v4.common.retry"])!);
    await settle();
    expect(page.shown()).toBe("1");
    expect(page.s7()).toBe(S7);
    expect([...page.covers]).toEqual([]);
  });

  it("a several-company dig landed on a one-company debate: the new report drops the one-company line; it stays when either read fails, and says what the report's points show", async () => {
    const seen: Array<string | null> = [];
    for (const fails of ["none", "run", "answer"] as const) {
      Object.assign(one, { company: true, runFact: true, runFails: false });
      const page = await open({ versions: [writing(0)], history: [version(1, true, "2026-11-01T10:00:00.000Z")] });
      one.runFact = false;
      one.runFails = fails === "run";
      page.stands(fails === "answer" ? null : [version(1, true, "2026-11-01T10:00:00.000Z"), version(2, false, "2026-11-03T10:00:00.000Z")]);
      page.reports([ready()]);
      await page.later();
      expect(page.shown()).toBe("1");
      seen.push(page.s6());
      await end!();
      end = null;
    }
    // The report's points carry words another company's AI gave, so its line says that one joined in.
    expect(seen).toEqual([null, JOINED, JOINED]);
  });

  it("no read of its own: a finished report opened and left open reads neither the answer nor the fact again; one that finishes reads each once", async () => {
    const quiet = await open({ versions: [ready()], dig: DONE("READY") });
    const atOpen = { answers: harness.loadAnswer.mock.calls.length, runs: one.readRuns.length };
    await quiet.later(600_000);
    expect({ answers: harness.loadAnswer.mock.calls.length, runs: one.readRuns.length }).toEqual(atOpen);
    await end!();
    const page = await open({ versions: [writing(0)], dig: DONE("READY") });
    await page.later(600_000);
    const before = { answers: harness.loadAnswer.mock.calls.length, runs: one.readRuns.length };
    page.reports([ready()]);
    await page.later(600_000);
    expect(page.shown()).toBe("1");
    expect({ answers: harness.loadAnswer.mock.calls.length, runs: one.readRuns.length }).toEqual({ answers: before.answers + 1, runs: before.runs + 1 });
  });
});

describe("the public page and its report", () => {
  const overview = (debate: PublicDebate) => html(<PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en"
    onDetails={() => undefined} onRead={() => undefined} />);
  const report = (debate: PublicDebate) => html(<V4PublicReportPage debate={debate} version={null} pdfOffered={false} catalog={CATALOG} publicCatalog={PUBLIC}
    storyLocale="en" locale="en" />);
  const base = publicReadsDebate();
  const update = base.main_answer_update!;
  const reverse: PublicDebate = { ...base, main_answer_update: { ...update, one_company: true } };

  it("the answer: S7 for one company and for the reverse case (the private copy's debate read too), none for several", () => {
    expect(overview(base).querySelector("[data-one-company-trust]")).toBeNull();
    expect(overview(reverse).querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
    expect(overview({ ...base, one_company: true }).querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
  });

  it("a version another company's AI checked says that, on the page and in a report written after it; the first answer's own fact never speaks for a version", () => {
    const checked: PublicDebate = { ...reverse, main_answer_update: { ...update, one_company: true, other_company_checked: true } };
    expect(overview(checked).querySelector("[data-one-company-trust]")?.textContent).toBe(ANSWER_CHECKED_ELSEWHERE);
    const after = (debate: PublicDebate): PublicDebate => ({ ...debate, reports: [{ ...base.reports![0]!, written_at: "2026-11-30T09:00:00.000Z" }] });
    expect(report(after(checked)).querySelector("[data-one-company-trust]")?.textContent).toBe(ANSWER_CHECKED_ELSEWHERE);
    expect(overview({ ...reverse, one_company: true, other_company_checked: "ANSWER" }).querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
  });

  it("its report: a version written after the main answer one company wrote carries S7; one written before it keeps its words", () => {
    const before = base.reports![0]!;
    expect(Date.parse(before.written_at)).toBeLessThan(Date.parse(update.updated_at));
    expect(report(reverse).querySelector("[data-one-company-trust]")).toBeNull();
    const after: PublicDebate = { ...reverse, reports: [{ ...before, written_at: "2026-11-30T09:00:00.000Z" }] };
    expect(report(after).querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
    expect(report({ ...after, main_answer_update: update }).querySelector("[data-one-company-trust]")).toBeNull();
    // With no answer word (a debate without paths): the points' count speaks for several companies' answer, and never beside S7.
    const noWord = (debate: PublicDebate): PublicDebate => ({ ...debate, reports: [{ ...debate.reports![0]!, paths: noWordPaths }] }) as unknown as PublicDebate;
    expect(howSureSaid(report(noWord({ ...after, main_answer_update: update })))).toContain(CATALOG["v4.sure.SURE.all"]);
    const reverseNoWord = report(noWord(after));
    expect(reverseNoWord.querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
    expect(howSureSaid(reverseNoWord)).toBeNull();
    expect(coverShades(reverseNoWord)).toEqual(["sh-sure"]);
  });
});

describe("the public lists' rows: the row's own fact (`main_answer_one_company`)", () => {
  const row = (ref: string, oneCompany: boolean): PublicDebateSummary & { vote_count: number } => ({
    public_ref: ref, author_pseudonym: "Calm Otter", question: "Should the harbour light the pier?", published_at: "2026-10-24T08:00:00.000Z",
    verdict: "SUPPORTED", confidence_band: "moderate", vote_count: 3, ...(oneCompany ? { main_answer_one_company: true as const } : {})
  });
  const refs = Array.from({ length: 5 }, (_, at) => `bbbbbbbb-0000-4000-8000-00000000000${String(at + 1)}`);

  it("the library row: \"Supported\" reads \"Close call\" when its page's answer is one company's; the row beside it keeps its label", () => {
    const host = html(<PublicDebatesBuffer debates={[row(refs[0]!, false), row(refs[1]!, true)]} catalog={HOME} timeCatalog={{}} locale="en" />);
    const pills = [...host.querySelectorAll("[data-library-verdict]")].map((pill) => pill.textContent);
    expect(pills).toEqual([HOME["home.verdict.supported"], HOME["home.verdict.contested"]]);
  });

  it("the library row: the count of its points never speaks for an answer that is one company's, as on its page: the shades alone", () => {
    const trust_counts = { sure: 5, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0 };
    const host = html(<PublicDebatesBuffer debates={[{ ...row(refs[0]!, false), trust_counts }, { ...row(refs[1]!, true), trust_counts }]} catalog={HOME} timeCatalog={{}} locale="en" />);
    expect(host.querySelectorAll(".mix")).toHaveLength(2);
    expect([...host.querySelectorAll("[data-library-sure]")]).toHaveLength(1);
  });

  it("the library row of a debate one company's AIs ran: never sure, whoever checked its points; what is still argued is said", () => {
    const said = (counts: Partial<NonNullable<PublicDebateSummary["trust_counts"]>>): string | null => {
      const trust_counts = { sure: 0, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0, ...counts };
      const host = html(<PublicDebatesBuffer debates={[{ ...row(refs[0]!, false), one_company: true, trust_counts }]} catalog={HOME} cardWords={CATALOG} timeCatalog={{}} locale="en" />);
      expect(host.querySelectorAll(".mix")).toHaveLength(1);
      return host.querySelector("[data-library-sure]")?.textContent ?? null;
    };
    expect(said({ sure: 5 })).toBeNull();
    expect(said({ sure: 4, still_argued: 1 })).toBe(`${CATALOG["v4.panel.confidence"]} ${CATALOG["v4.sure.argued.one"]}`);
    expect(said({ same_company_agreed: 3 })).toBe(`${CATALOG["v4.panel.confidence"]} ${CATALOG["v4.sure.sameCompany.all"]}`);
  });

  it("the landing's five most upvoted: the same, on its chip", () => {
    const top = refs.map((ref, at) => row(ref, at === 2));
    const host = html(<LandingSample catalog={HOME} locale="en" top={top} />);
    const chips = [...host.querySelectorAll(".topItem .topMeta .tw")].map((chip) => chip.textContent);
    expect(chips).toEqual([1, 2, 3, 4, 5].map((n) => HOME[n === 3 ? "home.verdict.contested" : "home.verdict.supported"]));
  });
});

describe("the answer's \"How sure\" with no answer word (a debate without paths)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = false;
    harness.runShare = { basisPoints: null, ownWorkBasisPoints: null, expected: null };
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  it("the owner's card: the count of the points speaks for an answer of several companies; for one a one-company dig rewrote, only the shades", async () => {
    const seen: Array<Readonly<{ line: string | null; label: string | null; hidden: string | null }>> = [];
    const others: Array<Readonly<{ root: string | null; panel: string | null; panelBar: boolean }>> = [];
    for (const main of [mainAnswer(false), mainAnswer(false, true)]) {
      const runId = crypto.randomUUID();
      harness.answer = seededAnswer(runId, { main_answer: main });
      await mountMap(1600, runId);
      const bar = page().querySelector(".m4AnswerCard .m4AnswerSure")!;
      seen.push({ line: bar.querySelector(".m4BarCounts")?.textContent ?? null, label: bar.querySelector(".m4BarTrack")?.getAttribute("aria-label") ?? null,
        hidden: bar.querySelector(".m4BarTrack")?.getAttribute("aria-hidden") ?? null });
      // The question's bar on the map and the question's panel bar say the answer the same way.
      others.push({ root: page().querySelector(".m4MapRootTitle")?.parentElement?.querySelector(".m4BarTrack")?.getAttribute("aria-label") ?? null,
        panel: page().querySelector(".m4PanelBar .m4BarCounts")?.textContent ?? null, panelBar: page().querySelector(".m4PanelBar") !== null });
      await unmountMap();
    }
    const [several, reverse] = seen;
    expect(several!.line).toContain(CATALOG["v4.panel.confidence"]);
    expect(several!.label).not.toBeNull();
    expect(reverse!.line).toBeNull();
    expect(reverse!.label).toBeNull();
    expect(reverse!.hidden).toBe("true");
    expect(others[0]!.root).not.toBeNull();
    expect(others[1]!.root).toBeNull();
    expect(others[0]!.panelBar).toBe(true);
    expect(others[0]!.panel).toContain(CATALOG["v4.panel.confidence"]);
    expect(others[1]!.panelBar).toBe(true);
    expect(others[1]!.panel).toBeNull();
  });

  it("the public page: the same, from the main-answer update's fact", () => {
    const base = publicReadsDebate();
    const plain: PublicDebate = { ...base, branches: undefined, story_short: undefined } as unknown as PublicDebate;
    const sure = (debate: PublicDebate) => html(<PublicDebateOverview debate={debate} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en"
      onDetails={() => undefined} onRead={() => undefined} />).querySelector("[data-public-answer] .mp-ansR");
    const several = sure(plain);
    const reverse = sure({ ...plain, main_answer_update: { ...plain.main_answer_update!, one_company: true } });
    expect(several?.textContent).toContain(CATALOG["v4.panel.confidence"]);
    expect(reverse?.textContent).not.toContain(CATALOG["v4.panel.confidence"]);
    expect(reverse?.querySelector(".mix")).not.toBeNull();
    expect(reverse?.querySelector("[data-one-company-trust]")?.textContent).toBe(S7);
  });
});

