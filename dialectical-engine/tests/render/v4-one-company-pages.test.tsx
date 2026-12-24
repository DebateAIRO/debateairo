// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnswerSchema, InvestigationReportsSchema, type InvestigationReports, type InvestigationReportVersion, type RunProjection
} from "../../packages/contract/src/index.js";
import {
  advance, buttonNamed, CATALOG, click, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, settle, unmountMap, type MapWidth
} from "./v4-debate-harness.js";

const one = vi.hoisted(() => ({ company: false, reports: null as unknown }));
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
    loadInvestigation: async () => one.reports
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
// The dig brief is the harness's: none, so "Dig here" starts the dig at once.
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

import { howSureSentence } from "../../apps/ui/components/v4/V4TrustBar.js";
import { V4DebateHead } from "../../apps/ui/components/v4/V4DebateHead.js";
import { companyHeadKey } from "../../apps/ui/lib/v4/oneCompany.js";
import { ShadeKey } from "../../apps/ui/components/ui/kit.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { wordsOfMap } from "../../apps/ui/lib/v4/trust.js";
import { V4FailedScreen } from "../../apps/ui/components/v4/V4FailedScreen.js";
import { V4DigNotes } from "../../apps/ui/components/v4/V4DigUndo.js";
import { V4OneCompanyNotice } from "../../apps/ui/components/v4/V4OneCompanyNotice.js";
import { V4PublicPanel } from "../../apps/ui/components/v4/V4PublicPanel.js";
import { CheckedSection, ReportVersion } from "../../apps/ui/components/v4/V4ReportClient.js";
import { DebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import type { DebateSummary } from "../../apps/ui/lib/types.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { addDig, DIG_UNDO_MS, readDigUndo, resetDigUndo, type DigUndoResult } from "../../apps/ui/lib/v4/digUndo.js";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import { buildInvestigationReportPdfModel } from "../../apps/ui/lib/report/investigationReportModel.js";
import { InvestigationReportDocument } from "../../apps/ui/lib/report/InvestigationReportDocument.js";
import { loadReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import * as storyFixtures from "../../apps/ui/lib/v3/storyFixture.js";
import type { OneCompanyAsk } from "../../apps/ui/lib/v4/oneCompany.js";
import type { V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";
import { sameCompanyBody } from "../../tools/v4-mock-api/same-company.js";
import { createSeed, END_GAME_SCENES, endGameAnswerOf } from "../../tools/v4-mock-api/seed.js";

/*
 * A debate in which only AIs from one company took part (the run read's or the public read's `one_company`), as its pages say it: the
 * head while it runs and once it has finished, the line beside the answer's trust word, the report's cover and "How this was checked",
 * and the pickup stop's own sentence with no Continue. A debate without the fact draws exactly as before: each place is compared with
 * the same place drawn without it, the one line taken out. Made-up texts only.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const PUBLIC = messages("public");
const HOME = messages("home");
const S5 = "Only AIs from one company are taking part in this debate. An AI from the same company checks it, not one from another company.";
const S6 = "Only AIs from one company took part in this debate. An AI from the same company checked it, not one from another company.";
const S7 = "One company's AIs wrote and checked this answer, so read it with more care than usual.";
const S9 = "Only AIs from one company took part, so the points were checked only by the same company's AI. Points it agreed with, and points nobody checked, are shown in grey, each with its own mark.";
const PICKUP = "When your debate was about to start, only one company's AIs could be reached, so we did not start it. It did not use your quota. Please ask your question again.";
const PICKUP_CODE = "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP";
const flat = (node: Element | null): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();

/** React's own ids (useId) count on across mounts: they are named by their order in the markup instead. */
function sameIds(html: string): string {
  const seen = new Map<string, string>();
  return html.replace(/_r_[0-9a-z]+_/gu, (id) => {
    if (!seen.has(id)) seen.set(id, `id${String(seen.size)}`);
    return seen.get(id)!;
  });
}

/** The markup of `node` with every element matching `selector` taken out. */
function without(node: Element, selector: string): string {
  const copy = node.cloneNode(true) as Element;
  for (const found of [...copy.querySelectorAll(selector)]) found.remove();
  return sameIds(copy.outerHTML);
}

function drawn(element: ReactElement): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(element);
  return host;
}

describe("the approved sentences are the catalogue's, word for word", () => {
  it("where no AI could check the answer, the head's line and the PDF's are the first sentence of the finished debate's, in English and in Romanian", () => {
    const ro = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/ro/${name}.json`), "utf8")) as Record<string, string>;
    for (const [v4, pub, first] of [
      [CATALOG, PUBLIC, "Only AIs from one company took part in this debate."],
      [ro("v4"), ro("public"), "La această dezbatere au participat doar modele de IA de la o singură companie."]
    ] as const) {
      expect(v4["v4.oneCompany.head.unchecked"]).toBe(first);
      expect(pub["public.report.investigation.oneCompanyUnchecked"]).toBe(first);
      expect(v4["v4.oneCompany.head.done"]!.startsWith(`${first} `)).toBe(true);
    }
  });

  it("S1 to S7, S9 and the pickup stop", () => {
    expect(CATALOG["v4.oneCompany.ask.title"]).toBe("Only one company's AIs can be reached right now");
    expect(CATALOG["v4.oneCompany.ask.body"]).toBe("If you start now, AIs from one company will write the whole debate, and an AI from the same company will check the points. It may be the same AI that wrote them. If an AI from another company can be reached again, it takes over the checking. It is not told who wrote the text and has its own instructions, but you lose the benefit of different companies checking each other. Nothing has started yet and nothing was used from your quota.");
    expect(CATALOG["v4.oneCompany.ask.start"]).toBe("Start with one company");
    expect(CATALOG["v4.oneCompany.ask.later"]).toBe("Try again later");
    expect(CATALOG["v4.oneCompany.dig.body"]).toBe("If you dig now, AIs from one company will write this dig, and an AI from the same company will check it, unless one from another company can be reached again.");
    expect(CATALOG["v4.oneCompany.head.running"]).toBe(S5);
    expect(CATALOG["v4.oneCompany.head.done"]).toBe(S6);
    expect(CATALOG["v4.oneCompany.trust"]).toBe(S7);
    expect(CATALOG["v4.report.checkedOneCompany"]).toBe(S9);
    expect(CATALOG["v4.failure.oneCompanyAtPickup"]).toBe(PICKUP);
    expect(PUBLIC["public.report.investigation.oneCompany"]).toBe(S6);
  });
});

describe("the debate's head (V4DebateHead), the same at every address", () => {
  const head = (over: Partial<Parameters<typeof V4DebateHead>[0]> = {}) => drawn(
    <V4DebateHead question="Should the harbour light the pier?" byline={{ kind: "ASKED", at: "2026-12-01T10:00:00.000Z" }}
      totals={<p data-v4-totals="">Totals</p>} report={<button type="button">Report</button>} catalog={CATALOG} publicCatalog={PUBLIC}
      homeCatalog={HOME} locale="en" {...over} />
  ).firstElementChild!;

  it("says S5 while it runs and S6 once it has finished, where the changed-after-review line stands, and nothing else changes", () => {
    const plain = head();
    expect(plain.querySelector("[data-one-company]")).toBeNull();
    const running = head({ oneCompany: "RUNNING" });
    const done = head({ oneCompany: "DONE" });
    expect(flat(running.querySelector("[data-one-company='RUNNING']"))).toBe(S5);
    expect(flat(done.querySelector("[data-one-company='DONE']"))).toBe(S6);
    expect(without(running, "[data-one-company]")).toBe(plain.outerHTML);
    expect(without(done, "[data-one-company]")).toBe(plain.outerHTML);
    // No AI could check its answer: the line for that, or none; while it still runs, nothing changes.
    const key = companyHeadKey("ONE", "HEAD_DONE", true);
    expect([...head({ oneCompany: "DONE", answerUnchecked: true }).querySelectorAll("[data-one-company]")].map(flat)).toEqual(key === null ? [] : [CATALOG[key]]);
    expect(flat(head({ oneCompany: "RUNNING", answerUnchecked: true }).querySelector("[data-one-company]"))).toBe(S5);
    // After the changed-after-review line, before the totals line.
    const both = head({ oneCompany: "DONE", changedAfterReview: true });
    const line = both.querySelector("[data-one-company]")!;
    expect(both.querySelector("[data-public-changed]")!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(both.querySelector("[data-v4-totals]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("the owner's debate page", () => {
  const running = (runId: string, over: Partial<RunProjection> = {}): RunProjection => ({
    run_ref: runId, question_line: "Should countries build new nuclear power?", state: "RUNNING", terminal_reason: null, hold_until: null, ...over
  } as RunProjection);

  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = false;
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  for (const width of [375, 1600] as const satisfies readonly MapWidth[]) {
    it(`a finished debate: S6 in its head and S7 beside the answer's trust word; without the fact, the same page with neither (${width} px)`, async () => {
      const runId = crypto.randomUUID();
      await mountMap(width, runId);
      const head = page().querySelector("[data-debate-head]")!;
      const card = page().querySelector(".m4AnswerCard")!;
      const plainHead = sameIds(head.outerHTML);
      // The card without its trust words (the bar's line and the key), which the fact caps: compared whole below. (The bar and the key
      // stand in the trust column's own box, `.mp-ansSure`, since the answer's paragraphs became an index and a page, V 2026-12-18.)
      const plainRest = without(card, ".m4AnswerSure, .mp-ansSure > .key");
      expect(page().querySelector("[data-one-company], [data-one-company-trust]")).toBeNull();
      await unmountMap();

      // The same debate, its points checked by a second AI of the writers' company: what its bar must say is worked out from its own map.
      const seeded = seededAnswer(runId);
      const checkedInHouse = sameCompanyBody("TWO_MODELS", seeded, () => undefined) as typeof seeded;
      // Its key: only the shades the capped map shows, and the grey one.
      const cappedMap = buildV4Map({ runId, answer: checkedInHouse, story: harness.story, oneCompany: true });
      expect(cappedMap.sameCompanyAgreed).toBeGreaterThan(1);
      const cappedKey = drawn(<ShadeKey sure={CATALOG["v4.trust.SURE"]!} cased={CATALOG["v4.trust.SURE_FOR_CASE"]!}
        argued={CATALOG["v4.trust.STILL_ARGUED"]!} fell={CATALOG["v4.trust.DIDNT_HOLD"]!} same={CATALOG["v4.trust.sameCompany"]!} only={wordsOfMap(cappedMap)} />).firstElementChild!.outerHTML;

      one.company = true;
      harness.answer = checkedInHouse;
      await mountMap(width, runId);
      const factHead = page().querySelector("[data-debate-head]")!;
      const factCard = page().querySelector(".m4AnswerCard")!;
      expect(flat(factHead.querySelector("[data-one-company='DONE']"))).toBe(S6);
      expect(flat(factCard.querySelector("[data-one-company-trust]"))).toBe(S7);
      // Beside how sure the answer is: in the answer's trust column, after its words and shades.
      expect(factCard.querySelector(".mp-ansR > .mp-ansSure > .key + [data-one-company-trust]")).not.toBeNull();
      expect(without(factHead, "[data-one-company]")).toBe(plainHead);
      // Its bar's line says how many points only the same company's AI checked, and calls nothing sure; its key shows only the shades it
      // shows, and everything else in the card is the card without the fact.
      const howSure = flat(factCard.querySelector(".m4AnswerSure"));
      expect(howSure).toContain(howSureSentence(cappedMap.counts, CATALOG, cappedMap.unchecked, true, cappedMap.sameCompanyAgreed));
      expect(howSure).toContain(`${String(cappedMap.sameCompanyAgreed)} checked only by the same company's AI`);
      expect(howSure).not.toMatch(/\b[Ss]ure\b(?!:)/u);
      expect(factCard.querySelector(".mp-ansSure > .key")?.outerHTML ?? "").toBe(cappedKey);
      expect(without(factCard, "[data-one-company-trust], .m4AnswerSure, .mp-ansSure > .key")).toBe(plainRest);
    });

    it(`a debate still running says S5 from its first screen; one without the fact says nothing (${width} px)`, async () => {
      const runId = crypto.randomUUID();
      harness.run = running(runId, { one_company: true });
      await mountMap(width, runId);
      expect(flat(page().querySelector("[data-one-company='RUNNING']"))).toBe(S5);
      expect(page().querySelector("[data-one-company='DONE']")).toBeNull();
      await unmountMap();
      harness.run = running(runId);
      await mountMap(width, runId);
      expect(page().querySelector("[data-one-company]")).toBeNull();
    });
  }

  it("the pickup stop: its own sentence, never the update's, and no Continue even when the read says continuable", async () => {
    const runId = crypto.randomUUID();
    harness.run = running(runId, { state: "FAILED", terminal_reason: PICKUP_CODE, quota_used: "NONE", continuable: true });
    await mountMap(1600, runId);
    expect(flat(page())).toContain(PICKUP);
    expect(flat(page())).not.toContain(HOME["runFailure.SET_ASIDE"]!);
    expect(flat(page())).not.toContain(CATALOG["v4.failed.continueReason.SET_ASIDE"]!);
    expect([...page().querySelectorAll("button")].some((button) => button.textContent === CATALOG["v4.failed.continue"])).toBe(false);
    // "Ask this again" is the way on, as for any question that did not start.
    expect([...page().querySelectorAll("a")].some((link) => link.textContent === CATALOG["v4.debate.askAgain"])).toBe(true);
    await unmountMap();
    // Every other set-aside keeps its sentence and its Continue.
    harness.run = running(runId, { state: "FAILED", terminal_reason: "RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED", quota_used: "NONE", continuable: true });
    await mountMap(1600, runId);
    expect(flat(page())).not.toContain(PICKUP);
    expect(flat(page())).toContain(CATALOG["v4.failed.continueReason.SET_ASIDE"]!);
    expect([...page().querySelectorAll("button")].some((button) => button.textContent === CATALOG["v4.failed.continue"])).toBe(true);
  });
});

describe("the stopped screen and the home list", () => {
  const run = (reason: string): RunProjection => ({
    run_ref: "r-1", question_line: "Should the harbour light the pier?", state: "FAILED", terminal_reason: reason, hold_until: null, quota_used: "NONE"
  } as RunProjection);
  const screen = (reason: string) => drawn(
    <V4FailedScreen run={run(reason)} askAgainHref="/debates?again=r-1" askHref="/debates" dig={null} catalog={CATALOG} homeCatalog={HOME} />
  );

  it("the stopped screen says the pickup sentence, the runner's wrapped code too; the other set-asides keep theirs", () => {
    expect(flat(screen(PICKUP_CODE).querySelector(".m4DebStatus"))).toContain(PICKUP);
    expect(flat(screen(`RUNNER_EXECUTION_FAILED:${PICKUP_CODE}`).querySelector(".m4DebStatus"))).toContain(PICKUP);
    const other = screen("RUN_SET_ASIDE:BACKSTOP");
    expect(flat(other)).toContain(HOME["runFailure.SET_ASIDE"]!);
    expect(flat(other)).not.toContain(PICKUP);
    // "It did not use your quota." is in the sentence itself, so no second quota line is added.
    expect(screen(PICKUP_CODE).querySelector(".m4DebStatus")!.textContent).not.toContain(CATALOG["v4.debate.failedNothingTaken"]!);
    // A near miss of the code is not the pickup stop.
    expect(flat(screen(`${PICKUP_CODE}_LATER`))).not.toContain(PICKUP);
  });

  it("the home list's card says the pickup sentence from the card words; another set-aside keeps the home sentence", () => {
    const summary = (reason: string): DebateSummary => ({
      id: "r-1", run_ref: "r-1", topic: "Should the harbour light the pier?", status: "failed", created_at: "2026-12-01T10:00:00.000Z", terminal_reason: reason
    } as DebateSummary);
    const list = (reason: string, words: Record<string, string>) => drawn(
      <DebatesBuffer debates={[summary(reason)]} catalog={HOME} timeCatalog={{}} locale="en" checkingLabel="" cardWords={words} />
    );
    const cardWords = { "v4.failure.oneCompanyAtPickup": PICKUP };
    expect(flat(list(PICKUP_CODE, cardWords).querySelector("[data-library-says]"))).toBe(PICKUP);
    expect(flat(list("RUN_SET_ASIDE:BACKSTOP", cardWords).querySelector("[data-library-says]"))).toBe(HOME["runFailure.SET_ASIDE"]);
    // Card words without the sentence never show its key: the shared sentence stands.
    expect(flat(list(PICKUP_CODE, {}).querySelector("[data-library-says]"))).toBe(HOME["runFailure.SET_ASIDE"]);
  });

  it("the home page hands the list the pickup sentence among its card words", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/page.tsx"), "utf8");
    expect(source).toMatch(/LIST_CARD_KEYS[^;]*"v4\.failure\.oneCompanyAtPickup"/u);
  });
});

describe("the report", () => {
  const finished: InvestigationReportVersion = {
    report_version: 1, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
    answer: { segments: ["A made-up report answer."] }, story: null, sources: [], shortened: false
  } as InvestigationReportVersion;
  const version = (over: Partial<Parameters<typeof ReportVersion>[0]> = {}) => drawn(
    <ReportVersion version={finished as never} isCurrent webNote={null} question="Should the harbour light the pier?" mapHref="/debates/r-1"
      locale="en" language="en" catalog={CATALOG} actions={null} after={null} {...over} />
  ).firstElementChild!;

  it("its cover says S6 with the web and shortened lines; without the fact the cover is as before", () => {
    const plain = version();
    expect(plain.querySelector("[data-report-one-company]")).toBeNull();
    expect(plain.querySelector(".rp-covFoot")).toBeNull();
    const fact = version({ oneCompany: true });
    expect(flat(fact.querySelector(".rp-covFoot [data-report-one-company]"))).toBe(S6);
    // The foot holds only the line here; with it taken out the cover is the same but for the empty foot.
    const free = version({ webNote: "FREE" });
    const freeFact = version({ webNote: "FREE", oneCompany: true });
    expect(without(freeFact, "[data-report-one-company]")).toBe(free.outerHTML);
    const shortened = version({ version: { ...finished, shortened: true } as never });
    const shortenedFact = version({ version: { ...finished, shortened: true } as never, oneCompany: true });
    expect(without(shortenedFact, "[data-report-one-company]")).toBe(shortened.outerHTML);
  });

  it("\"How this was checked\" says S9 in place of the second-AI line, and keeps the rest", () => {
    const plain = drawn(<CheckedSection free={false} catalog={CATALOG} />).firstElementChild!;
    const fact = drawn(<CheckedSection free={false} oneCompany catalog={CATALOG} />).firstElementChild!;
    expect(flat(plain.querySelector(".rp-lead .rp-text"))).toBe(CATALOG["v4.report.checkedSecondAi"]);
    expect(plain.querySelector("[data-report-one-company]")).toBeNull();
    expect(flat(fact.querySelector(".rp-lead .rp-text[data-report-one-company]"))).toBe(S9);
    expect(flat(fact)).not.toContain(CATALOG["v4.report.checkedSecondAi"]!);
    // Besides the lead, only what "Still argued" means names who checked: this debate's own company.
    const argued = "[data-report-word='STILL_ARGUED'] dd";
    expect(flat(plain.querySelector(argued))).toBe(CATALOG["v4.report.word.STILL_ARGUED"]);
    expect(flat(fact.querySelector(argued))).toBe("The same company's AI disagreed or could not tell, so it is still open.");
    expect(without(fact, `.rp-lead .rp-text, ${argued}`)).toBe(without(plain, `.rp-lead .rp-text, ${argued}`));
    expect(drawn(<CheckedSection free={false} oneCompany={false} catalog={CATALOG} />).innerHTML).toBe(drawn(<CheckedSection free={false} catalog={CATALOG} />).innerHTML);
  });

  describe("the owner's report page, from the debate's run read", () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;
    const investigation = (runId: string): InvestigationReports => InvestigationReportsSchema.parse({
      investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: runId, state: "CLOSED", digs: 0, versions: [finished], current: 1
    });
    async function mountReport(runId: string): Promise<HTMLDivElement> {
      const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root?.render(<V4ReportClient id={runId} locale="en" initialLevel="background" catalog={CATALOG} newDebateCatalog={{}} />));
      await settle();
      return host;
    }
    beforeEach(() => {
      vi.useFakeTimers();
      resetHarness();
      one.company = false;
      window.history.replaceState(null, "", "/");
    });
    afterEach(async () => {
      await act(async () => root?.unmount());
      host?.remove();
      root = null;
      host = null;
      vi.useRealTimers();
    });

    it("says S6 on the cover and S9 in how it was checked; a debate without the fact says neither", async () => {
      const runId = crypto.randomUUID();
      one.reports = investigation(runId);
      one.company = true;
      // Every point checked by an AI of the company that wrote it.
      const seeded = seededAnswer(runId);
      harness.answer = { ...seeded, nodes: seeded.nodes.map((node) => (node.review === null ? node : { ...node, review: { ...node.review, reviewer_lineage: node.maker_lineage } })) } as typeof seeded;
      const fact = await mountReport(runId);
      expect(flat(fact.querySelector(".rp-covFoot [data-report-one-company]"))).toBe(S6);
      expect(flat(fact.querySelector("#rp-checked [data-report-one-company]"))).toBe(S9);
      await act(async () => root?.unmount());
      host?.remove();
      // The same debate, its points checked by another company's AIs: the report says so.
      harness.answer = seeded;
      expect(flat((await mountReport(runId)).querySelector("#rp-checked [data-report-one-company]"))).toBe(CATALOG["v4.report.checkedMixed"]);
      await act(async () => root?.unmount());
      host?.remove();
      one.company = false;
      const plain = await mountReport(runId);
      expect(plain.querySelector("[data-report-one-company]")).toBeNull();
      expect(flat(plain.querySelector("#rp-checked .rp-lead"))).toContain(CATALOG["v4.report.checkedSecondAi"]);
    });
  });
});

describe("a one-company answer no AI could check", () => {
  const CHECKED = "An AI from the same company checked it, not one from another company.";
  const TOOK_PART = "Only AIs from one company took part in this debate.";
  const NOBODY = "No AI could check this answer.";
  const recipe = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!;
  const answerOf = (runId: string, unchecked: boolean) => {
    const answer = AnswerSchema.parse({ ...endGameAnswerOf(createSeed(storyFixtures), recipe), run_ref: runId });
    return unchecked ? AnswerSchema.parse({ ...answer, end_game: { ...answer.end_game!, unchecked: true } }) : answer;
  };
  const reportOf = (unchecked: boolean) => ({
    report_version: 1, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
    answer: { segments: ["A made-up report answer."] }, story: null, sources: [], shortened: false,
    end_game: { ...recipe.endGame, ...(unchecked ? { unchecked: true as const } : {}) }
  } as InvestigationReportVersion);
  /** Every string the PDF prints, in order: its own components are called, down to their texts. */
  const pdfTexts = (node: unknown): string[] => {
    if (typeof node === "string" || typeof node === "number") return [String(node)];
    if (Array.isArray(node)) return node.flatMap(pdfTexts);
    if (node === null || typeof node !== "object" || !("props" in node)) return [];
    const { type, props } = node as { type: unknown; props: Record<string, unknown> };
    return pdfTexts(typeof type === "function" ? (type as (props: unknown) => unknown)(props) : props.children);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = true;
  });
  afterEach(async () => {
    await unmountMap();
    one.company = false;
    vi.useRealTimers();
  });

  it("each head says who took part and not that an AI of the company checked it: the debate's page, the public page, the report's cover, the PDF; a checked one's heads all do", async () => {
    const debatePage = async (unchecked: boolean): Promise<string> => {
      const runId = crypto.randomUUID();
      harness.answer = answerOf(runId, unchecked);
      await mountMap(1600, runId);
      const words = flat(page());
      expect(page().querySelector("[data-debate-head]")).not.toBeNull();
      await unmountMap();
      return words;
    };
    const publicPage = (unchecked: boolean): string => {
      const drawnPage = drawn(<PublicDebatePageClient debate={publicReadsDebate({ one_company: true, ...(unchecked ? { answer_unchecked: true } : {}) })} locale="en"
        storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={HOME} v4Catalog={CATALOG} />);
      expect(drawnPage.querySelector("[data-debate-head]")).not.toBeNull();
      return flat(drawnPage);
    };
    const cover = (unchecked: boolean): string => flat(drawn(
      <ReportVersion version={reportOf(unchecked) as never} isCurrent webNote={null} question="Should the harbour light the pier?" mapHref="/debates/r-1"
        locale="en" language="en" catalog={CATALOG} actions={null} after={null} oneCompany />
    ).querySelector(".rp-cov"));
    const catalogs = await loadReportCatalogs({ questionTag: "en", interfaceLocale: "en", load: loadNamespace });
    const pdf = (unchecked: boolean): string => pdfTexts(InvestigationReportDocument({
      model: buildInvestigationReportPdfModel({ question: "Should the harbour light the pier?", version: reportOf(unchecked) as never, catalogs, oneCompany: true })
    })).join(" ");

    for (const [place, words] of [["the debate's page", debatePage], ["the public page", publicPage], ["the report's cover", cover], ["the PDF", pdf]] as const) {
      const unchecked = await words(true);
      expect(unchecked, place).toContain(NOBODY);
      expect(unchecked, place).toContain(TOOK_PART);
      expect(unchecked, place).not.toContain(CHECKED);
      expect(await words(false), place).toContain(CHECKED);
    }
  });
});

describe("a \"Still argued\" point with no reason shows no empty line", () => {
  it("the public panel draws the point's word and its words, and no basis line at all", () => {
    const debate = publicReadsDebate({ one_company: true });
    const { map, views, subs, subById } = publicMapOf(debate);
    const path = map.paths[0]!;
    const capped = { ...path, points: path.points.map((point) => ({ ...point, trust: "STILL_ARGUED" as const, basis: null })) };
    const cappedMap = { ...map, paths: [capped, ...map.paths.slice(1)] };
    const panel = drawn(
      <V4PublicPanel debate={debate} map={cappedMap} views={views} subs={subs} subById={subById} selected={`path:${capped.id}`} onSelect={() => undefined}
        words catalog={CATALOG} publicCatalog={PUBLIC} storyLocale="en" locale="en" actions={null} headingRef={{ current: null }} />
    );
    // Every line of words the panel draws has words (the bar's shades are drawn spans, not lines).
    const lines = [...panel.querySelectorAll("p, li")];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect((line.textContent ?? "").trim(), line.outerHTML).not.toBe("");
    for (const key of ["v4.basis.ARGUED_AND_AGREED", "v4.basis.LOOKED_UP_AND_AGREED", "v4.basis.DISPUTED"]) {
      if (CATALOG[key] !== undefined) expect(flat(panel)).not.toContain(CATALOG[key]!);
    }
  });
});

describe("the notice's two buttons (V4OneCompanyNotice)", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    root = null;
  });
  async function mount(node: ReactNode): Promise<HTMLDivElement> {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(node));
    return host;
  }

  it("ask: laid out as the kit's note: its icon, then one column holding the title, the body and the buttons' row", () => {
    const note = drawn(<V4OneCompanyNotice kind="ask" onStart={() => undefined} onLater={() => undefined} catalog={CATALOG} />)
      .querySelector(".note[data-one-company-notice='ask']")!;
    expect(note.classList.contains("stack")).toBe(false);
    const children = [...note.children];
    expect(children.map((child) => child.tagName.toLowerCase())).toEqual(["svg", "div"]);
    const column = children[1]!;
    expect(column.classList.contains("stack")).toBe(true);
    expect(column.querySelector("[role='alert'] p.b")!.textContent).toBe(CATALOG["v4.oneCompany.ask.title"]);
    expect(column.querySelector(".row [data-one-company-start]")).not.toBeNull();
    expect(column.querySelector(".row [data-one-company-later]")).not.toBeNull();
  });

  for (const kind of ["ask", "dig"] as const) {
    it(`${kind}: the title, its own body, and the two buttons, each doing only its own thing; a busy Start does nothing`, async () => {
      const onStart = vi.fn();
      const onLater = vi.fn();
      const node = await mount(<V4OneCompanyNotice kind={kind} onStart={onStart} onLater={onLater} catalog={CATALOG} />);
      expect(flat(node)).toBe([CATALOG["v4.oneCompany.ask.title"], CATALOG[kind === "ask" ? "v4.oneCompany.ask.body" : "v4.oneCompany.dig.body"],
        CATALOG["v4.oneCompany.ask.start"], CATALOG["v4.oneCompany.ask.later"]].join(""));
      expect(node.querySelector("[data-one-company-start]")!.textContent).toBe(CATALOG["v4.oneCompany.ask.start"]);
      expect(node.querySelector("[data-one-company-later]")!.textContent).toBe(CATALOG["v4.oneCompany.ask.later"]);
      await act(async () => { node.querySelector<HTMLButtonElement>("[data-one-company-start]")!.click(); });
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(onLater).not.toHaveBeenCalled();
      await act(async () => { node.querySelector<HTMLButtonElement>("[data-one-company-later]")!.click(); });
      expect(onLater).toHaveBeenCalledTimes(1);
      await act(async () => root!.render(<V4OneCompanyNotice kind={kind} busy onStart={onStart} onLater={onLater} catalog={CATALOG} />));
      await act(async () => { node.querySelector<HTMLButtonElement>("[data-one-company-start]")!.click(); });
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(node.querySelector("[data-one-company-start]")!.getAttribute("aria-busy")).toBe("true");
    });
  }
});

describe("a dig held for the one-company notice, in its note on the map", () => {
  const HELD: OneCompanyAsk = Object.freeze({ args: ["A dig's question", {} as never, "cookie"] as never });
  const STARTED: V4AskOutcome = { kind: "STARTED", runId: "77777777-7777-4777-8777-777777777777" };
  const digNotice = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-one-company-notice='dig']");

  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    one.company = false;
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  async function heldDig(): Promise<void> {
    harness.submit = vi.fn<(...args: unknown[]) => Promise<V4AskOutcome>>()
      .mockResolvedValueOnce({ kind: "STOPPED", oneCompany: HELD })
      .mockResolvedValue(STARTED) as never;
    await mountMap();
    await openPath(PATHS.smr);
    await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    await settle();
  }

  it("the note shows the notice with S4 and its two buttons; \"Start with one company\" sends the same dig with the held ask", async () => {
    await heldDig();
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(flat(digNotice())).toContain(CATALOG["v4.oneCompany.ask.title"]);
    expect(flat(digNotice())).toContain(CATALOG["v4.oneCompany.dig.body"]);
    await click(digNotice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
    await advance(100);
    await settle();
    expect(harness.submit).toHaveBeenCalledTimes(2);
    const [first, second] = (harness.submit as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    for (const at of [0, 1, 2, 3, 4, 5]) expect(second![at], `argument ${String(at)}`).toEqual(first![at]);
    expect(second![6]).toEqual(first![6]);
    expect(second![7]).toEqual({ oneCompany: HELD });
    expect(first!.length).toBeLessThan(8);
    expect(digNotice()).toBeNull();
    expect(flat(page())).toContain(CATALOG["v4.dig.seeIt"]);
  });

  it("\"Try again later\": the note goes, and nothing more is sent", async () => {
    await heldDig();
    await click(digNotice()!.querySelector<HTMLButtonElement>("[data-one-company-later]")!);
    await advance(100);
    expect(digNotice()).toBeNull();
    expect(harness.submit).toHaveBeenCalledTimes(1);
  });
});

describe("the dig note that holds the notice (V4DigNotes)", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  const HELD: OneCompanyAsk = Object.freeze({ args: ["q", {} as never, "cookie"] as never });
  beforeEach(() => {
    vi.useFakeTimers();
    resetDigUndo();
  });
  afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    root = null;
    resetDigUndo();
    vi.useRealTimers();
  });
  const pending = (id: string) => ({ target: { kind: "path", path: { id, line: `Path ${id}` } } as never, mode: "quick" as const, sendsAt: Date.now() + DIG_UNDO_MS });
  async function notes(answers: DigUndoResult[], returnTo: HTMLElement): Promise<HTMLDivElement> {
    for (const [at, answer] of answers.entries()) {
      addDig({ parentRunId: "r1", runIds: [], dig: pending(`p${String(at)}`), sharePercent: null, showMode: false, failedLine: "x", send: async () => answer });
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 10); });
    host = document.createElement("div");
    document.body.append(host, returnTo);
    root = createRoot(host);
    await act(async () => root!.render(<V4DigNotes entries={readDigUndo()} catalog={CATALOG} locale="en" narrow returnFocus={() => returnTo} />));
    return host;
  }

  it("on a phone an older note holding the notice is not folded (its buttons stay shown); a plain older note still folds", async () => {
    const back = document.createElement("button");
    const node = await notes([{ kind: "REFUSED", message: "m", oneCompany: HELD }, { kind: "REFUSED", message: "No." }], back);
    const items = [...node.querySelectorAll(".m4Undo")];
    expect(items).toHaveLength(2);
    expect(items[0]!.querySelector("[data-one-company-notice='dig']")).not.toBeNull();
    expect(items[0]!.classList.contains("m4UndoFolded")).toBe(false);
    await act(async () => root!.render(<V4DigNotes entries={[...readDigUndo()].reverse()} catalog={CATALOG} locale="en" narrow returnFocus={() => back} />));
    const reversed = [...node.querySelectorAll(".m4Undo")];
    expect(reversed[0]!.querySelector("[data-one-company-notice]")).toBeNull();
    expect(reversed[0]!.classList.contains("m4UndoFolded")).toBe(true);
  });

  for (const which of ["later", "start"] as const) {
    it(`"${which === "later" ? "Try again later" : "Start with one company"}" pressed from the keyboard gives focus back where Close does`, async () => {
      const back = document.createElement("button");
      const node = await notes([{ kind: "REFUSED", message: "m", oneCompany: HELD }], back);
      const button = node.querySelector<HTMLButtonElement>(`[data-one-company-${which}]`)!;
      button.focus();
      await act(async () => { button.click(); });
      expect(document.activeElement).toBe(back);
    });
  }
});
