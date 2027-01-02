// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { InvestigationReportsSchema, type InvestigationReports, type InvestigationReportVersion, type RunProjection } from "../../packages/contract/src/index.js";
import type { ReopenResult, WriteReportResult } from "../../apps/ui/lib/v4/load.js";
import type { DigLink, DigView } from "../../apps/ui/lib/v4/types.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { CATALOG, harness, mountMap, page, resetHarness, seededAnswer, seededStory, settle, unmountMap } from "./v4-debate-harness.js";

const reports = vi.hoisted(() => ({
  load: (async () => null) as (runId: string) => Promise<unknown>,
  write: (async () => ({ kind: "FAILED" })) as (runId: string) => Promise<unknown>,
  reopen: (async () => ({ kind: "FAILED" })) as (runId: string) => Promise<unknown>,
  /** report-f14: the question's language the page's read carries (undefined: none). */
  language: undefined as string | undefined,
  // The level the debate's run read names (the map's loader hands it on as `level`); the report never takes the address's.
  servedLevel: undefined as "plain" | "background" | "expert" | undefined,
  /** report-f10: a read of the debate that fails, in place of the harness's. */
  fail: null as Error | null,
  /** Review F5: debates whose own answer is not served yet (still running, or failed), whatever the harness serves. */
  notServed: new Map<string, "RUNNING" | "FAILED">(),
  /** Review F6: each dig's read, in place of the harness's (null: the harness's). */
  digView: null as ((link: DigLink) => Promise<DigView>) | null,
  /** Every id the page read the debate by. */
  reads: [] as string[]
}));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
// ask-d6 A had the report row end in the V4 account button (the old V4AccountMenu, deleted with the redesign). The redesign
// (22-report.js): the app's one top bar holds the account menu (its round button, `button.av`), so the report draws none.
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => {
  const base = (await import("./v4-debate-harness.js")).loadMock(await original());
  return {
    ...base,
    loadV4: async (id: string) => {
      reports.reads.push(id);
      if (reports.fail !== null) throw reports.fail;
      const notServed = reports.notServed.get(id);
      if (notServed !== undefined) {
        return { kind: "RUN", runId: id, run: { run_ref: id, question_line: "Q?", state: notServed,
          terminal_reason: notServed === "FAILED" ? "RUNNER_FAILED" : null, hold_until: null } as RunProjection };
      }
      const served = await base.loadV4(id);
      if (served.kind !== "SERVED") return served;
      return { ...served, ...(reports.language === undefined ? {} : { language: reports.language }),
        ...(reports.servedLevel === undefined ? {} : { level: reports.servedLevel }) };
    },
    loadInvestigation: (runId: string) => reports.load(runId),
    loadDigView: (link: DigLink) => reports.digView === null ? base.loadDigView(link) : reports.digView(link),
    writeReport: (runId: string) => reports.write(runId),
    reopenInvestigation: (runId: string) => reports.reopen(runId)
  };
});
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * R22 W5-1 — THE FINAL REPORT OVER AN INVESTIGATION, on the report page and at the top of the map (owner Q-D11), with the
 * owner's screen review of 3 Nov (OWNER-PICKS-2026-11-03.md, "report"; Round 2 answered A on every question):
 *  - f3: once a report exists the page is the report, the first debate's answer behind a closed row; before any, the card
 *    "Your report isn't written yet" and the first answer under its own heading; each version its own answer and paths;
 *  - f1: the full answer under the short answer; r2-20: each path ONE trust word, never "Held up" / "Partly held" / "Set aside"
 *    / "Fell"; f18: no counts on the bars, unchecked points in grey;
 *  - f2, f6, f7, f8: what the page says when a read or a press fails, while digs run, while it is written and when it is slow;
 *  - f9, f10: a dig's report address moves to the first question's; a report that cannot be found says so;
 *  - f5, f11, f12: one header row with Share (the PDF made inside the page, Print, Copy link), no V3 PDF, no quota share;
 *  - f13, r2-13, f14, f16, f17, f19: paper, Free's paper line, AI text's language, loading and focus, digging on, how sure.
 * Made-up texts only.
 */

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const DIG = "22222222-2222-4222-8222-222222222222";
// Owner 5 Nov, question 4 A: the report's dates in the long form with the year, a clock only in the 24-hour form. Built
// with the site's own helper, so the expected words follow its English order (day first, question 5 B).
const date = (iso: string) => formatDate("en", iso, { dateStyle: "long" });
const clock = (iso: string) => formatDate("en", iso, { timeStyle: "short", hourCycle: "h23" });
// The redesign (build/app/screens/22-report.js, 28 Nov 2026): the report's look is the design's own sheet.
const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/22-report.css"), "utf8");
/** The sheet's own part: what the app adds to the design's rules. */
const ownCss = css.slice(css.indexOf("the app: what the design does not draw"));
/** The last print block (the app's paper rules for the report). */
const printCss = css.slice(css.lastIndexOf("@media print"));

const STORY = {
  short_answer: "A made-up short answer over the whole investigation.",
  what_would_change: "A made-up line on what would change it.",
  how_it_went: [{ dig_run_id: DIG, paragraph: "The made-up dig found the costs were lower than first said." }],
  still_open: ["A made-up open question."]
};
const SOURCE = { site: "grid-costs.example", title: "A made-up report", quote: "A made-up quote from the page.", line: "Reader one says why it matters.",
  link: "https://grid-costs.example/costs" };
/** A version's paths as stored: the current one keeps the points, an earlier one only line, summary, fate and level. */
const PATHS = [
  { line: "A made-up first path.", summary: "Its made-up summary.", fate: "PARTLY_HELD", level: 0,
    points: [{ text: "A sure point.", trust: "SURE", side: "for", sources: [0] }, { text: "An argued point.", trust: "STILL_ARGUED", side: "against", sources: [] }] },
  { line: "A made-up dug path.", summary: null, fate: "HELD_UP", level: 1,
    points: [{ text: "A case point.", trust: "SURE_FOR_CASE", side: "for", sources: [] }, { text: "Not checked.", trust: null, side: null, sources: [] }] },
  { line: "A made-up fallen path.", summary: null, fate: "FELL", level: 0, points: [{ text: "A sure point.", trust: "SURE", side: "for", sources: [] }] }
];
const LIGHT_PATHS = PATHS.map(({ line, summary, fate, level }) => ({ line, summary, fate, level }));

function finished(version: number, written: string, extra: Partial<Record<string, unknown>> = {}): InvestigationReportVersion {
  return { report_version: version, closed_at: "2026-10-30T09:00:00.000Z", state: "READY", written_at: written,
    answer: { segments: [`The made-up answer of version ${version}.`, "What evidence would decide it."] }, story: STORY, sources: [SOURCE],
    shortened: false, ...extra } as InvestigationReportVersion;
}
const WRITING_AT = "2026-10-31T09:00:00.000Z";
const writing = (version: number, waiting: number): InvestigationReportVersion =>
  ({ report_version: version, closed_at: WRITING_AT, state: "WRITING", waiting_for_digs: waiting });
const failed = (version: number): InvestigationReportVersion =>
  ({ report_version: version, closed_at: "2026-10-31T09:00:00.000Z", state: "FAILED", written_at: "2026-10-31T09:20:00.000Z" });

/** `digs`: how many digs the investigation holds (review F1: with none, writing starts when the version closes). */
function investigation(runId: string, state: "OPEN" | "CLOSED", versions: InvestigationReportVersion[], digs = 1): InvestigationReports {
  const current = versions.filter((version) => version.state === "READY" || version.state === "READY_WITH_RESERVATION").at(-1)?.report_version ?? null;
  return InvestigationReportsSchema.parse({ investigation_id: "55555555-5555-4555-8555-555555555555", root_run_id: runId, state, digs, versions, current });
}
const noInvestigation = (runId: string): InvestigationReports =>
  InvestigationReportsSchema.parse({ investigation_id: null, root_run_id: runId, state: "OPEN", digs: 0, versions: [], current: null });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function mountReport(runId: string, level: "plain" | "background" | "expert" = "background", locale = "en"): Promise<HTMLDivElement> {
  const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<V4ReportClient id={runId} locale={locale} initialLevel={level} catalog={CATALOG} newDebateCatalog={{}} />));
  await settle();
  return host;
}
async function press(button: HTMLElement): Promise<void> {
  await act(async () => button.click());
  await settle();
}
// A version's button shows its name and its date on two lines; its name (aria-label) is the whole label.
const buttonOf = (node: ParentNode, name: string) =>
  [...node.querySelectorAll("button")].find((button) => button.textContent?.trim() === name || button.getAttribute("aria-label") === name) ?? null;
/**
 * The redesign: the versions sit in the side column and the version shown in the document beside it, so a report with
 * versions is the whole page (null while there are none).
 */
const versionSection = (node: ParentNode) => node.querySelector("[data-report-versions]") === null ? null : node.querySelector<HTMLElement>(".rp-wrap");
/** The versions' buttons, newest first. */
const versionButtons = (node: ParentNode) => [...node.querySelectorAll<HTMLButtonElement>("[data-report-version]")];
const versionLabels = (node: ParentNode) => versionButtons(node).map((button) => button.getAttribute("aria-label"));
const text = (node: ParentNode | null) => (node?.textContent ?? "").replace(/\s+/gu, " ");
/** What a heading says aloud (its tile and the hinge's star are hidden from screen readers). */
const spoken = (element: Element) => {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) hidden.remove();
  return (copy.textContent ?? "").trim();
};
/**
 * journey-d2 A (owner, 3 Nov; built 9 Nov): a version being written, or waiting for digs, is told in the shared waiting card, the
 * map's own (V4ReportStrip V4ReportWait): its state word, "Started …" when this visit knows it, the page's line, then "You can
 * leave this page. It keeps going.".
 */
const waitCard = (box: ParentNode | null) => ({
  word: text(box?.querySelector("[data-wait-word]") ?? null),
  started: box?.querySelector("[data-wait-started]") === null || box === null ? null : text(box.querySelector("[data-wait-started]")),
  line: text(box?.querySelector("[data-report-wait-line]") ?? null),
  leaves: text(box?.querySelector("[data-wait-leave]") ?? null) === word("v4.wait.leave")
});
/** Opens the report's More menu (Print, Copy private link); its choices by their ids. */
async function moreMenu(node: ParentNode): Promise<Record<string, HTMLButtonElement>> {
  const button = node.querySelector<HTMLButtonElement>("[data-report-more-button]")!;
  if (button.getAttribute("aria-expanded") !== "true") await press(button);
  return Object.fromEntries([...node.querySelectorAll<HTMLButtonElement>("[data-report-more] [data-share]")].map((item) => [item.dataset.share!, item]));
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  reports.language = undefined;
  reports.servedLevel = undefined;
  reports.fail = null;
  reports.reads = [];
  reports.notServed = new Map();
  reports.digView = null;
  reports.load = async () => null;
  reports.write = async () => ({ kind: "FAILED" });
  reports.reopen = async () => ({ kind: "FAILED" });
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await unmountMap().catch(() => undefined);
  vi.useRealTimers();
});

describe("the report page's versions", () => {
  it("lists two versions newest first, marks the current one, and shows it with the F13 and N14 lines when it says so", async () => {
    const runId = crypto.randomUUID();
    const read = investigation(runId, "CLOSED", [
      finished(1, "2026-10-29T10:00:00.000Z"),
      finished(2, "2026-10-31T10:00:00.000Z", { story: null, shortened: true })
    ]);
    reports.load = vi.fn(async () => read);
    const node = versionSection(await mountReport(runId))!;
    expect(node.querySelector("h2")!.textContent).toBe("Report versions");
    expect(versionLabels(node)).toEqual([
      word("v4.investigation.versionCurrent", { n: 2, date: date("2026-10-31T10:00:00.000Z") }),
      word("v4.investigation.version", { n: 1, date: date("2026-10-29T10:00:00.000Z") })
    ]);
    expect(versionLabels(node)[0]).toBe(`Version 2 · ${date("2026-10-31T10:00:00.000Z")} (current)`);
    // The design draws the name over the date: both are on the button.
    expect(text(versionButtons(node)[0]!)).toContain("Version 2");
    expect(text(versionButtons(node)[0]!)).toContain(date("2026-10-31T10:00:00.000Z"));
    // Question 4 A: the long form with the year, whichever order the site's English puts it in.
    for (const label of versionLabels(node).map((label) => label ?? "")) {
      expect(label).toContain("October");
      expect(label).toContain("2026");
    }
    expect(versionButtons(node)[0]!.getAttribute("aria-pressed")).toBe("true");
    // Version 2: shortened, and no story (the approved lines, word for word); its answer stands in.
    expect(node.textContent).toContain("The investigation was very large, so the report was written from a shortened version of it.");
    expect(node.textContent).toContain("We couldn't write a short answer this time. The parts below show everything the AIs found.");
    expect(node.textContent).toContain("The made-up answer of version 2.");
    expect(node.textContent).not.toContain("How the investigation went");
    // A finished version stands: "Keep digging" is offered, not "Write my report".
    expect(buttonOf(node, "Keep digging")).not.toBeNull();
    expect(buttonOf(node, "Write my report")).toBeNull();
  });

  it("f1: a written report shows its whole answer under its short answer, as the PDF does", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    const body = versionSection(await mountReport(runId))!.querySelector("[data-report-version-body]")!;
    expect(body.querySelector(".rp-cov .rp-covH")!.textContent).toBe(STORY.short_answer);
    const answer = body.querySelector("[data-report-answer-text]")!;
    expect(answer.compareDocumentPosition(body.querySelector(".rp-covH")!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect([...answer.querySelectorAll(".rp-text p")].map((part) => part.textContent))
      .toEqual(["The made-up answer of version 1.", "What evidence would decide it."]);
  });

  it("0259: a version whose story was served not checked says so under its short answer; the answer's own reservation line is the answer's", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z", { story_not_checked: true })]));
    const body = versionSection(await mountReport(runId))!.querySelector("[data-report-version-body]")!;
    const line = body.querySelector("[data-report-story-not-checked]");
    expect(line?.textContent).toBe(word("v4.story.notChecked"));
    expect(line?.previousElementSibling).toBe(body.querySelector(".rp-covH"));
    // A READY answer keeps no reservation line of its own.
    expect(text(body.querySelector("[data-report-answer-text]"))).not.toContain(word("v4.story.reservation"));
    await act(async () => root?.unmount());
    host?.remove();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    const plain = versionSection(await mountReport(runId))!.querySelector("[data-report-version-body]")!;
    expect(plain.querySelector("[data-report-story-not-checked]")).toBeNull();
  });

  it("0260: an answer served not checked says so under the answer in place of the reservation line", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z",
      { state: "READY_WITH_RESERVATION", answer_not_checked: true })]));
    const body = versionSection(await mountReport(runId))!.querySelector("[data-report-version-body]")!;
    const answer = body.querySelector("[data-report-answer-text]")!;
    expect(answer.querySelector("[data-report-answer-not-checked]")?.textContent).toBe(word("v4.answer.notChecked"));
    expect(text(answer)).not.toContain(word("v4.story.reservation"));
    await act(async () => root?.unmount());
    host?.remove();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z", { state: "READY_WITH_RESERVATION" })]));
    const reserved = versionSection(await mountReport(runId))!.querySelector("[data-report-answer-text]")!;
    expect(reserved.querySelector("[data-report-answer-not-checked]")).toBeNull();
    expect(text(reserved)).toContain(word("v4.story.reservation"));
  });

  it("a report of an unchecked thing whose own text was not checked either says it once, and the reservation's sentence is not there", async () => {
    const runId = crypto.randomUUID();
    const RECIPE = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
    const LINE = word("v4.answer.uncheckedByAny");
    const OWN = word("v4.answer.notChecked");
    const RESERVED = word("v4.story.reservation");
    /** How often the report's version says each of the three sentences, and whether the card says the first. */
    const saysOf = async (extra: Partial<Record<string, unknown>>) => {
      reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z", extra)]));
      const body = versionSection(await mountReport(runId))!.querySelector("[data-report-version-body]")!;
      const said = { line: text(body).split(LINE).length - 1, own: text(body).split(OWN).length - 1, reserved: text(body).split(RESERVED).length - 1,
        onCard: body.querySelector("[data-end-game] [data-answer-unchecked]")?.textContent ?? null };
      await act(async () => root?.unmount());
      host?.remove();
      return said;
    };
    const unchecked = { ...RECIPE, unchecked: true };
    const ownNotChecked = { state: "READY_WITH_RESERVATION", answer_not_checked: true };
    expect(await saysOf({ end_game: unchecked, ...ownNotChecked })).toEqual({ line: 1, own: 0, reserved: 0, onCard: LINE });
    // The report's own text was checked: the card alone speaks, and a reservation on the own text is still that text's.
    expect(await saysOf({ end_game: unchecked })).toEqual({ line: 1, own: 0, reserved: 0, onCard: LINE });
    expect(await saysOf({ end_game: unchecked, state: "READY_WITH_RESERVATION" })).toEqual({ line: 1, own: 0, reserved: 1, onCard: LINE });
    // The thing was checked and the report's own text was not: that text says so, as before.
    expect(await saysOf({ end_game: RECIPE, ...ownNotChecked })).toEqual({ line: 0, own: 1, reserved: 0, onCard: null });
    expect(await saysOf({ end_game: RECIPE })).toEqual({ line: 0, own: 0, reserved: 0, onCard: null });
  });

  it("shows an earlier version under the approved section headings, with its sources", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z"),
      finished(2, "2026-10-31T10:00:00.000Z", { story: null, shortened: true })]));
    const node = versionSection(await mountReport(runId))!;
    await press(versionButtons(node)[1]!);
    expect(versionButtons(node)[1]!.getAttribute("aria-pressed")).toBe("true");
    const body = node.querySelector("[data-report-version-body]")!;
    // The redesign: the approved headings are the document's sections (the answer's is read out over the cover's short
    // answer); a version written before R22 says so under "The paths". The screen flicker check (1 Jan 2027): the versions list is
    // drawn under the cover too, at every width, and the sheet shows it there on a phone only (it was drawn there by a hook that
    // asked the browser its width, and moved after the first paint), so its heading follows the answer's.
    expect([...body.querySelectorAll("h2")].map(spoken))
      .toEqual(["The answer", "Report versions", "What would change it", "How the investigation went", "What is still open", "The paths", "Sources"]);
    expect(body.querySelector(".rp-versPhone h2")!.textContent).toBe("Report versions");
    expect(body.textContent).toContain(STORY.short_answer);
    expect(body.textContent).toContain(STORY.how_it_went[0]!.paragraph);
    expect(body.textContent).not.toContain("shortened version");
    expect(body.textContent).not.toContain("We couldn't write a short answer");
    const source = body.querySelector("[data-report-source]")!;
    expect(source.querySelector(".rp-site")!.textContent).toBe(`${SOURCE.site} ${CATALOG["v4.common.newTab"]}`);
    expect(source.querySelector("h3")!.textContent).toBe(SOURCE.title);
    expect(source.querySelector("p.t2")!.textContent).toBe(SOURCE.line);
    expect(source.querySelector("blockquote")!.textContent).toBe(SOURCE.quote);
    // report-f13: "Version 1, written <its own date>", on the cover above its body (on paper too).
    expect(node.querySelector("[data-report-version-line]")!.textContent).toBe(`Version 1, written ${date("2026-10-29T10:00:00.000Z")}`);
  });

  it("the cover's 'How sure' is the answer's own word as the version kept it, the map's word, not the count of its points", async () => {
    const runId = crypto.randomUUID();
    const sureLine = (node: ParentNode): string | null => node.querySelector("[data-report-version-body] .rp-cov .howSure p")?.textContent ?? null;
    const label = CATALOG["v4.panel.confidence"]!;
    // A path debate's first-level paths keep their words: most points are sure, one path is still argued, so the answer is.
    const points = (trust: string, n: number) => Array.from({ length: n }, (_, at) => ({ text: `A made-up point ${at}.`, trust, side: "for", sources: [] }));
    const pathDebate = [
      { line: "A made-up sure path.", summary: null, fate: "HELD_UP", level: 0, path_id: "b1", trust: "SURE_FOR_CASE", points: points("SURE_FOR_CASE", 6) },
      { line: "A made-up argued path.", summary: null, fate: "PARTLY_HELD", level: 0, path_id: "b2", trust: "STILL_ARGUED",
        points: [...points("SURE", 2), ...points("STILL_ARGUED", 2)] },
      // A path dug later has no word of the answer's: it never moves the cover.
      { line: "A made-up dug path.", summary: null, fate: "FELL", level: 1, points: points("DIDNT_HOLD", 1) }
    ];
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [
      // An earlier version kept its own words: every path sure for the case named then.
      finished(1, "2026-10-29T10:00:00.000Z", { paths: pathDebate.slice(0, 2).map((path) => ({ ...path, trust: "SURE_FOR_CASE" })) }),
      finished(2, "2026-10-31T10:00:00.000Z", { paths: pathDebate })
    ]));
    const node = versionSection(await mountReport(runId))!;
    expect(sureLine(node)).toBe(`${label} ${CATALOG["v4.sure.STILL_ARGUED.all"]}`);
    expect(sureLine(node)).not.toContain(CATALOG["v4.sure.SURE_FOR_CASE.most"]);
    await press(buttonOf(node, word("v4.investigation.version", { n: 1, date: date("2026-10-29T10:00:00.000Z") }))!);
    expect(sureLine(node)).toBe(`${label} ${CATALOG["v4.sure.SURE_FOR_CASE.all"]}`);
  });

  it("a version whose paths keep no word of the answer's counts its points on the cover, as before", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-31T10:00:00.000Z", { paths: PATHS })]));
    const node = versionSection(await mountReport(runId))!;
    const line = node.querySelector("[data-report-version-body] .rp-cov .howSure p")!.textContent!;
    expect(line).toContain(CATALOG["v4.sure.SURE.most"]);
    expect(line).toContain(CATALOG["v4.sure.argued.one"]);
  });

  it("f3 + r2-20: each version shows its OWN paths, each with one trust word and no outcome tag; a pre-R22 earlier version says it keeps only its answer", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [
      finished(1, "2026-10-28T10:00:00.000Z"),
      finished(2, "2026-10-29T10:00:00.000Z", { paths: LIGHT_PATHS }),
      finished(3, "2026-10-31T10:00:00.000Z", { paths: PATHS })
    ]));
    const node = versionSection(await mountReport(runId))!;
    const rows = () => [...node.querySelectorAll<HTMLElement>("[data-report-version-body] [data-report-path]")];
    // The current version keeps its points: one trust word each by the evidence rule, and a bar without counts.
    expect(rows().map((row) => row.querySelector("[data-report-word-chip]")?.textContent ?? null)).toEqual(["Still argued", "Sure, for the case named", "Didn't hold"]);
    expect(rows().map((row) => row.dataset.level)).toEqual(["0", "1", "0"]);
    expect(rows()[0]!.querySelector("[data-report-path-line]")!.textContent).toBe(PATHS[0]!.line);
    expect(rows()[0]!.querySelectorAll(".mix")).toHaveLength(1);
    // The bar is shades only; its words for a screen reader count nothing.
    expect(rows()[0]!.querySelector(".mix")!.textContent).toBe("");
    expect([...node.querySelectorAll("[data-report-bar]")].filter((words) => /\d/u.test(words.textContent ?? ""))).toEqual([]);
    for (const tag of ["Held up", "Partly held", "Set aside", "Fell"]) expect(text(node), tag).not.toContain(tag);
    // Version 2 kept only line, summary, fate and level: its own paths, a fallen one marked, no bars.
    await press(buttonOf(node, word("v4.investigation.version", { n: 2, date: date("2026-10-29T10:00:00.000Z") }))!);
    expect(rows().map((row) => row.querySelector("[data-report-word-chip]")?.textContent ?? null)).toEqual([null, null, "Didn't hold"]);
    expect(node.querySelector("[data-report-version-body] [data-report-path] .mix")).toBeNull();
    // Version 1 was written before R22.
    await press(buttonOf(node, word("v4.investigation.version", { n: 1, date: date("2026-10-28T10:00:00.000Z") }))!);
    expect(rows()).toHaveLength(0);
    expect(node.textContent).toContain(word("v4.investigation.onlyAnswer"));
  });

  it("f3: once a report exists the page is the report; the first debate's answer waits behind a closed row at the bottom", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    const node = await mountReport(runId);
    const first = node.querySelector<HTMLElement>("[data-report-first]")!;
    const fold = first.querySelector(".fold")!;
    expect(fold.classList.contains("open")).toBe(false);
    expect(fold.querySelector(".foldH")!.getAttribute("aria-expanded")).toBe("false");
    expect(text(fold.querySelector(".foldH"))).toBe(word("v4.investigation.firstAnswer"));
    expect(first.textContent).toContain("Our answer: put most new money into renewables and storage");
    expect(node.querySelector(".rp-doc")!.lastElementChild).toBe(first);
    // Nothing of the first answer sits outside the row, and the report is not headed like it.
    expect(text(node.querySelector(".rp-doc")).split("Our answer: put most new money").length).toBe(2);
    expect(node.textContent).not.toContain(word("v4.report.firstAnswerNotReport"));
  });

  it("f3: before any report, the card says it isn't written yet, with Write my report, and the first answer under its own heading", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    const node = await mountReport(runId);
    expect(versionSection(node)).toBeNull();
    const card = node.querySelector("[data-report-card]")!;
    expect(card.textContent).toContain(word("v4.report.notWrittenYet"));
    expect(buttonOf(card, "Write my report")).not.toBeNull();
    const open = node.querySelector("[data-report-first-answer]")!;
    expect(spoken(open.querySelector("h2")!)).toBe(word("v4.report.firstAnswerNotReport"));
    expect(open.textContent).toContain(CATALOG["v4.report.answerHeading"]);
    expect(node.querySelector("[data-report-first]")).toBeNull();
  });

  it("f7: while the newest is being written: 'Version 2 · being written', when it started (no minutes), read again until it is written", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:04:00.000Z"));
    const runId = crypto.randomUUID();
    // No digs to wait for: writing started when the version closed.
    const before = investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z"), writing(2, 0)], 0);
    const after = investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z"), finished(2, "2026-10-31T10:05:00.000Z")], 0);
    const load = vi.fn(async () => before);
    reports.load = load;
    const node = versionSection(await mountReport(runId))!;
    expect(versionLabels(node)[0]).toBe("Version 2 · being written");
    expect(versionLabels(node)[1]).toContain("(current)");
    expect(waitCard(node.querySelector("[data-report-status]"))).toEqual({
      word: word("v4.state.BEING_WRITTEN"), started: word("v4.wait.started", { time: clock(WRITING_AT) }), line: "", leaves: true
    });
    expect(text(node)).not.toMatch(/minutes|usually/u);
    // The redesign (22-report.js, ReportBeingWritten): the version being written is shown first, its card standing with the
    // question in the threads' tray, the first debate's answer behind its closed row under it.
    expect(versionButtons(node)[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(node.querySelector("[data-report-status] .rp-loom #v4-report-title")).not.toBeNull();
    expect(node.querySelector("[data-report-version-body]")).toBeNull();
    expect(node.querySelector("[data-report-first] .fold")).not.toBeNull();
    expect(buttonOf(node, "Write my report")).toBeNull();
    expect(buttonOf(node, "Keep digging")).toBeNull();
    // Version 1 stays readable, one press away, with the card above it.
    await press(versionButtons(node)[1]!);
    expect(node.textContent).toContain(STORY.short_answer);
    expect(waitCard(node.querySelector("[data-report-status]")).word).toBe(word("v4.state.BEING_WRITTEN"));
    expect(buttonOf(node, "Write my report")).toBeNull();
    expect(buttonOf(node, "Keep digging")).toBeNull();
    const reads = load.mock.calls.length;
    load.mockImplementation(async () => after);
    await settle(10_000);
    expect(load.mock.calls.length).toBe(reads + 1);
    expect(node.querySelector("[data-wait-state]")).toBeNull();
    expect(versionLabels(node)[0]).toContain("(current)");
  });

  it("question 4 A (owner, 5 Nov): a start on another day names it in the long form with the year, the clock in 24 hours", async () => {
    // The owner's third round (5 Nov afternoon): the long form everywhere, the same as the map's report line, the waiting
    // card and the list of your questions (one helper, lib/v4/stateWords.ts whenText; v4-map-report-answers pins the map).
    // Pressed just before midnight, read just after it (local time): another day, still well inside the 15 minutes.
    const closed = new Date(2026, 10, 4, 23, 55).toISOString();
    vi.setSystemTime(new Date(2026, 10, 5, 0, 5));
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [{ ...writing(1, 0), closed_at: closed } as InvestigationReportVersion], 0));
    const node = versionSection(await mountReport(runId))!;
    const status = waitCard(node.querySelector("[data-report-status]")).started!;
    expect(status).toBe(word("v4.wait.started", { time: `${date(closed)}, ${clock(closed)}` }));
    // The parts, whichever order the site's English puts the day and the month in.
    for (const part of ["November", "2026", ", 23:55"]) expect(status).toContain(part);
    expect(status).not.toMatch(/\b(?:AM|PM)\b/u);
  });

  it("question 4 A: on another day, a page in another language joins the date and the clock in its own way, not with an English comma", async () => {
    const closed = new Date(2026, 10, 4, 23, 55).toISOString();
    vi.setSystemTime(new Date(2026, 10, 5, 0, 5));
    for (const locale of ["de", "ja"]) {
      if (root !== null) {
        await act(async () => root?.unmount());
        host?.remove();
      }
      const runId = crypto.randomUUID();
      reports.load = vi.fn(async () => investigation(runId, "CLOSED", [{ ...writing(1, 0), closed_at: closed } as InvestigationReportVersion], 0));
      const node = versionSection(await mountReport(runId, "background", locale))!;
      const status = waitCard(node.querySelector("[data-report-status]")).started!;
      const joined = formatDate(locale, closed, { dateStyle: "long", timeStyle: "short", hourCycle: "h23" });
      expect(status, locale).toBe(word("v4.wait.started", { time: joined }));
      expect(status, locale).not.toContain(`${formatDate(locale, closed, { dateStyle: "long" })}, `);
    }
  });

  it("f7: while a dig runs, ONLY the line that names it; with several, the line with no number (the owner's 5 Nov answer 23 A)", async () => {
    const runId = crypto.randomUUID();
    const child = crypto.randomUUID();
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: child, places: ["path:n-mix"], mode: "quick", created_at: "2026-10-30T10:00:00.000Z" }] };
    harness.digView = (link) => ({ link, state: "RUNNING", headline: null, counts: null });
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [writing(1, 1)]));
    const node = versionSection(await mountReport(runId))!;
    const mixLine = buildV4Map({ runId, answer: seededAnswer(runId), story: seededStory() }).paths.find((path) => path.id === "n-mix")!.line;
    expect(waitCard(node.querySelector("[data-report-status]"))).toEqual({
      word: word("v4.state.WAITING.noTime"), started: null, line: `Your report starts when your dig on “${mixLine}” finishes.`, leaves: true
    });
    expect(node.textContent).not.toContain(word("v4.state.BEING_WRITTEN"));
    // The review of 9 Nov: the line keeps its status role, so a change of the dig it names is read out, as before the card.
    expect(node.querySelector("[data-report-wait-line]")!.getAttribute("role")).toBe("status");
    expect(versionLabels(node)[0]).toBe("Version 1 · being written");

    await act(async () => root?.unmount());
    host?.remove();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [writing(1, 2)]));
    const several = versionSection(await mountReport(runId))!;
    expect(waitCard(several.querySelector("[data-report-status]")).line).toBe("Your report starts when the digs in progress finish.");
  });

  it("f8: after 15 minutes it says it is taking longer and keeps checking; Check again, the tab coming back and the network returning read at once", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:16:00.000Z"));
    const runId = crypto.randomUUID();
    // No digs to wait for, so writing started when the version closed, 16 minutes ago.
    const load = vi.fn(async () => investigation(runId, "CLOSED", [writing(1, 0)], 0));
    reports.load = load;
    const node = versionSection(await mountReport(runId))!;
    expect(text(node.querySelector("[data-report-status]"))).toContain(word("v4.investigation.slow"));
    // Still the shared card, with the page's own "taking longer" part in it.
    expect(waitCard(node.querySelector("[data-report-status]")).word).toBe(word("v4.state.BEING_WRITTEN"));
    const reads = load.mock.calls.length;
    await press(buttonOf(node, "Check again")!);
    expect(load.mock.calls.length).toBe(reads + 1);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(load.mock.calls.length).toBe(reads + 2);
    await act(async () => window.dispatchEvent(new Event("online")));
    await settle();
    expect(load.mock.calls.length).toBe(reads + 3);
    // It never stops checking: hours later it still reads again.
    await settle(3 * 60 * 60_000);
    expect(load.mock.calls.length).toBeGreaterThan(reads + 3);
    // The server says the report failed: the failure, with "Write it again".
    load.mockImplementation(async () => investigation(runId, "CLOSED", [failed(1)], 0));
    await press(buttonOf(node, "Check again")!);
    expect(node.textContent).toContain(word("v4.investigation.failed"));
    expect(buttonOf(node, "Write it again")).not.toBeNull();
  });

  it("review F1: a version that waited for a dig, opened later, says it is being written with no time, and 'taking longer' only 15 minutes into this visit", async () => {
    // The button was pressed at 08:20; a dig ran until about 09:10; this visit begins at 09:16, after the dig finished.
    vi.setSystemTime(new Date("2026-10-31T09:16:00.000Z"));
    const runId = crypto.randomUUID();
    const pressedEarly = { ...writing(1, 0), closed_at: "2026-10-31T08:20:00.000Z" } as InvestigationReportVersion;
    const load = vi.fn(async () => investigation(runId, "CLOSED", [pressedEarly]));
    reports.load = load;
    const node = versionSection(await mountReport(runId))!;
    const status = () => text(node.querySelector("[data-report-status]"));
    expect(waitCard(node.querySelector("[data-report-status]"))).toEqual({ word: word("v4.state.BEING_WRITTEN"), started: null, line: "", leaves: true });
    expect(status()).not.toContain("Started");
    expect(status()).not.toContain(word("v4.investigation.slow"));
    await settle(14 * 60_000);
    expect(status()).not.toContain(word("v4.investigation.slow"));
    await settle(60_000);
    expect(status()).toContain(word("v4.investigation.slow"));
  });

  it("review F1: a version this visit saw waiting for a dig started when the dig finished, not when the button was pressed", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:30:00.000Z"));
    const runId = crypto.randomUUID();
    const waitingEarly = (left: number) => ({ ...writing(1, left), closed_at: "2026-10-31T08:20:00.000Z" }) as InvestigationReportVersion;
    const load = vi.fn(async () => investigation(runId, "CLOSED", [waitingEarly(1)]));
    reports.load = load;
    const node = versionSection(await mountReport(runId))!;
    expect(waitCard(node.querySelector("[data-report-status]")).line).toBe("Your report starts when the dig in progress finishes.");
    // The dig finishes; the next check (10 s later) sees no dig left to wait for.
    load.mockImplementation(async () => investigation(runId, "CLOSED", [waitingEarly(0)]));
    await settle(10_000);
    const seen = new Date(Date.now()).toISOString();
    expect(waitCard(node.querySelector("[data-report-status]")).started).toBe(word("v4.wait.started", { time: clock(seen) }));
    expect(text(node.querySelector("[data-report-status]"))).not.toContain(clock("2026-10-31T08:20:00.000Z"));
  });

  it("review F1: this page's own press, with digs in the investigation: started when the version closed", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:01:00.000Z"));
    const runId = crypto.randomUUID();
    const load = vi.fn(async () => noInvestigation(runId));
    reports.load = load;
    reports.write = vi.fn(async (): Promise<WriteReportResult> => ({ kind: "WRITING", reportVersion: 1, waitingForDigs: 0 }));
    const node = await mountReport(runId);
    load.mockImplementation(async () => investigation(runId, "CLOSED", [writing(1, 0)]));
    await press(buttonOf(node, "Write my report")!);
    expect(waitCard(node.querySelector("[data-report-status]")).started).toBe(word("v4.wait.started", { time: clock(WRITING_AT) }));
  });

  it("a FAILED version says so and offers \"Write it again\", which posts and reads the versions again", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:02:00.000Z"));
    const runId = crypto.randomUUID();
    const load = vi.fn(async () => investigation(runId, "CLOSED", [failed(1)]));
    const write = vi.fn(async (): Promise<WriteReportResult> => ({ kind: "WRITING", reportVersion: 2, waitingForDigs: 0 }));
    reports.load = load;
    reports.write = write;
    const node = versionSection(await mountReport(runId))!;
    expect(node.textContent).toContain("This report could not be written. You can write it again.");
    load.mockImplementation(async () => investigation(runId, "CLOSED", [failed(1), writing(2, 0)]));
    await press(buttonOf(node, "Write it again")!);
    expect(write).toHaveBeenCalledWith(runId);
    expect(waitCard(node.querySelector("[data-report-status]"))).toMatchObject({ word: word("v4.state.BEING_WRITTEN"), started: word("v4.wait.started", { time: clock(WRITING_AT) }) });
    expect(node.textContent).not.toContain("Your report starts when");
    // report-f16: focus moved to the status line.
    expect(document.activeElement).toBe(node.querySelector("[data-report-status]"));
  });

  it("browser check: a newer version that failed offers \"Write it again\" with its line, above the earlier version shown", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:30:00.000Z"));
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-30T09:20:00.000Z"), failed(2)]));
    const node = versionSection(await mountReport(runId))!;
    const status = node.querySelector("[data-report-status]")!;
    expect(status.textContent).toContain(word("v4.investigation.failed"));
    const again = buttonOf(node, "Write it again");
    expect(again).not.toBeNull();
    expect(status.contains(again)).toBe(true);
    // Only once, and before the earlier version's body.
    expect([...node.querySelectorAll("button")].filter((button) => button.textContent?.trim() === "Write it again")).toHaveLength(1);
    const body = node.querySelector("[data-report-version-body]")!;
    expect(again!.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("f6: a press whose answer is lost says it could not confirm, reads again, and shows the waiting state if it did start", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:02:00.000Z"));
    const runId = crypto.randomUUID();
    const load = vi.fn(async () => noInvestigation(runId));
    reports.load = load;
    reports.write = vi.fn(async (): Promise<WriteReportResult> => ({ kind: "FAILED" }));
    const node = await mountReport(runId);
    // The server had started it after all.
    load.mockImplementation(async () => investigation(runId, "CLOSED", [writing(1, 0)]));
    await press(buttonOf(node, "Write my report")!);
    expect(node.textContent).not.toContain(word("v4.investigation.startUnconfirmed"));
    expect(waitCard(node.querySelector("[data-report-status]"))).toMatchObject({ word: word("v4.state.BEING_WRITTEN"), started: word("v4.wait.started", { time: clock(WRITING_AT) }) });
  });

  it("f6: when nothing started, the could-not-confirm line stays with Try again, and never says nothing was used", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    const write = vi.fn(async (): Promise<WriteReportResult> => ({ kind: "FAILED" }));
    reports.write = write;
    const node = await mountReport(runId);
    await press(buttonOf(node, "Write my report")!);
    const card = node.querySelector("[data-report-card]")!;
    expect(card.textContent).toContain(word("v4.investigation.startUnconfirmed"));
    expect(card.textContent).not.toMatch(/Nothing was used/u);
    expect(document.activeElement).toBe(card);
    await press(buttonOf(card, "Try again")!);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("\"Keep digging\" reopens the investigation; then \"Write my report\" is offered again", async () => {
    const runId = crypto.randomUUID();
    const load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    const reopen = vi.fn(async (): Promise<ReopenResult> => ({ kind: "OPEN" }));
    reports.load = load;
    reports.reopen = reopen;
    const node = versionSection(await mountReport(runId))!;
    // report-f17: how digging goes on, with the way back to the map.
    const more = node.querySelector("[data-report-keep]")!;
    expect(more.textContent).toContain("You can dig more from the map. This report stays as it is, and your next one becomes version 2.");
    expect(more.querySelector("a")!.getAttribute("href")).toMatch(new RegExp(`^/debates/${runId}(?:\\?|$)`, "u"));
    load.mockImplementation(async () => investigation(runId, "OPEN", [finished(1, "2026-10-29T10:00:00.000Z")]));
    await press(buttonOf(node, "Keep digging")!);
    expect(reopen).toHaveBeenCalledWith(runId);
    expect(buttonOf(node, "Write my report")).not.toBeNull();
    expect(buttonOf(node, "Keep digging")).toBeNull();
  });

  it("a public debate's written report offers \"Update my report\" (a new report, asked on purpose), never \"Keep digging\"", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:02:00.000Z"));
    const runId = crypto.randomUUID();
    const shown = (versions: InvestigationReportVersion[]) => InvestigationReportsSchema.parse({ ...investigation(runId, "CLOSED", versions, 0), public_debate: true });
    const load = vi.fn(async () => shown([finished(1, "2026-10-29T10:00:00.000Z")]));
    const write = vi.fn(async (): Promise<WriteReportResult> => ({ kind: "WRITING", reportVersion: 2, waitingForDigs: 0 }));
    reports.load = load;
    reports.write = write;
    const node = versionSection(await mountReport(runId))!;
    expect(node.textContent).toContain(STORY.short_answer);
    expect(buttonOf(node, "Keep digging")).toBeNull();
    expect(node.textContent).not.toContain("You can dig more from the map.");
    expect(buttonOf(node, "Write my report")).toBeNull();
    // One plain line beside the button says what an update does.
    expect(node.querySelector("[data-report-keep] [data-report-update-what]")!.textContent).toBe(word("v4.report.updateWhat"));
    expect(word("v4.report.updateWhat")).toBe("It writes a new report from the map as it is now.");
    load.mockImplementation(async () => shown([finished(1, "2026-10-29T10:00:00.000Z"), writing(2, 0)]));
    await press(buttonOf(node, "Update my report")!);
    expect(write).toHaveBeenCalledWith(runId);
    expect(versionLabels(node)[0]).toBe("Version 2 · being written");
    expect(buttonOf(node, "Update my report")).toBeNull();
  });

  it("a public debate's report that could not be written says so and offers \"Write it again\", as a private one does", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:30:00.000Z"));
    const runId = crypto.randomUUID();
    const shown = (versions: InvestigationReportVersion[]) => InvestigationReportsSchema.parse({ ...investigation(runId, "CLOSED", versions, 0), public_debate: true });
    const load = vi.fn(async () => shown([finished(1, "2026-10-30T09:20:00.000Z"), failed(2)]));
    const write = vi.fn(async (): Promise<WriteReportResult> => ({ kind: "WRITING", reportVersion: 3, waitingForDigs: 0 }));
    reports.load = load;
    reports.write = write;
    const node = versionSection(await mountReport(runId))!;
    expect(node.querySelector("[data-report-status]")!.textContent).toContain(word("v4.investigation.failed"));
    expect([...node.querySelectorAll("button")].filter((button) => button.textContent?.trim() === "Write it again")).toHaveLength(1);
    expect(buttonOf(node, "Update my report")).toBeNull();
    expect(buttonOf(node, "Keep digging")).toBeNull();
    load.mockImplementation(async () => shown([finished(1, "2026-10-30T09:20:00.000Z"), failed(2), writing(3, 0)]));
    await press(buttonOf(node, "Write it again")!);
    expect(write).toHaveBeenCalledWith(runId);
    expect(versionLabels(node)[0]).toBe("Version 3 · being written");
  });

  // Migration 0206: the person who pressed for a public report the page's check kept off is told so, and why, with what every refusal says.
  it("a public debate's report the page's check kept off says why, that it was automated and how to ask for a review, and still offers \"Write it again\"", async () => {
    vi.setSystemTime(new Date("2026-10-31T09:30:00.000Z"));
    const runId = crypto.randomUUID();
    const keptOff = { ...failed(2), kept_off: true as const, refusal: { grounds: ["PERSONAL_DATA" as const, "CONTENT" as const], certainty: "REFUSED_OR_DOUBTED" } };
    reports.load = vi.fn(async () => InvestigationReportsSchema.parse({ ...investigation(runId, "CLOSED", [finished(1, "2026-10-30T09:20:00.000Z"), keptOff], 0), public_debate: true }));
    const node = versionSection(await mountReport(runId))!;
    const status = node.querySelector("[data-report-status]")!;
    expect(status.querySelector("[data-report-kept-off]")!.textContent).toBe(word("v4.investigation.keptOff", { why: word("v4.refusal.why.EITHER_MIXED") }));
    expect(status.textContent).not.toContain(word("v4.investigation.failed"));
    expect(status.textContent).toContain(word("v4.makePublic.refused.automated"));
    expect(status.textContent).toContain(word("v4.makePublic.refused.appeal"));
    expect(buttonOf(node, "Write it again")).not.toBeNull();
  });

  it("f6: Keep digging whose answer is lost says it could not confirm digging is open", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    reports.reopen = vi.fn(async (): Promise<ReopenResult> => ({ kind: "FAILED" }));
    const node = versionSection(await mountReport(runId))!;
    await press(buttonOf(node, "Keep digging")!);
    expect(node.textContent).toContain(word("v4.investigation.reopenUnconfirmed"));
    expect(buttonOf(node, "Try again")).not.toBeNull();
  });

  it("f2: a read that fails says so in the report's place, with Try again, and keeps Write my report", async () => {
    const runId = crypto.randomUUID();
    const load = vi.fn(async (): Promise<InvestigationReports | null> => null);
    reports.load = load;
    const node = await mountReport(runId);
    expect(versionSection(node)).toBeNull();
    const card = node.querySelector("[data-report-card]")!;
    expect(card.textContent).toContain(word("v4.investigation.loadFailed"));
    expect(buttonOf(card, "Write my report")).not.toBeNull();
    // The first answer stays one click away (whether a report exists is not known).
    expect(node.querySelector("[data-report-first] .fold")).not.toBeNull();
    load.mockImplementation(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    await press(buttonOf(card, "Try again")!);
    expect(versionSection(node)).not.toBeNull();
    expect(node.querySelector("[data-report-card]")).toBeNull();
  });

  it("f16: while the report part is read, one grey placeholder holds its place", async () => {
    const runId = crypto.randomUUID();
    let answer: (read: InvestigationReports) => void = () => undefined;
    reports.load = vi.fn(() => new Promise<InvestigationReports>((resolveRead) => { answer = resolveRead; }));
    const node = await mountReport(runId);
    expect(node.querySelector("[data-report-loading]")!.textContent).toBe(word("v4.report.loadingReport"));
    expect(node.querySelector(".rp-doc h1")).toBeNull();
    await act(async () => answer(noInvestigation(runId)));
    await settle();
    expect(node.querySelector("[data-report-loading]")).toBeNull();
    expect(node.querySelector(".rp-doc h1")).not.toBeNull();
  });
});

describe("the report page's address and states", () => {
  it("f9: a report opened with a dig's id moves to the first question's report", async () => {
    const rootRun = crypto.randomUUID();
    const dig = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(rootRun, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    const node = await mountReport(dig);
    await settle();
    expect(reports.reads).toEqual([dig, rootRun]);
    expect(window.location.pathname).toBe(`/debates/${rootRun}/report`);
    // The level ruling (owner, 5 Nov; links since 9 Nov): a debate keeps its own level, read from the server, so the moved
    // address and the way back carry none, whatever level the page was opened at.
    expect(window.location.search).toBe("");
    expect(node.querySelector("[data-report-back]")!.getAttribute("href")).toBe(`/debates/${rootRun}`);
    expect(versionSection(node)).not.toBeNull();
  });

  it("review F5: a dig still running, or one that failed, moves to the first question's report too", async () => {
    for (const state of ["RUNNING", "FAILED"] as const) {
      if (state === "FAILED") {
        await act(async () => root?.unmount());
        host?.remove();
      }
      window.history.replaceState(null, "", "/");
      const rootRun = crypto.randomUUID();
      const dig = crypto.randomUUID();
      reports.reads = [];
      reports.notServed = new Map([[dig, state]]);
      reports.load = vi.fn(async () => investigation(rootRun, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
      const node = await mountReport(dig);
      await settle();
      expect(reports.reads, state).toEqual([dig, rootRun]);
      expect(window.location.pathname, state).toBe(`/debates/${rootRun}/report`);
      expect(window.location.search, state).toBe("");
      expect(node.textContent, state).not.toContain(word("v4.report.notReady"));
      expect(node.textContent, state).not.toContain(word("v4.report.failed"));
      expect(versionSection(node), state).not.toBeNull();
    }
  });

  it("review F5: a first question still running keeps its own line, shown once the check has answered", async () => {
    const runId = crypto.randomUUID();
    reports.notServed = new Map([[runId, "RUNNING"]]);
    let answer: (read: InvestigationReports | null) => void = () => undefined;
    reports.load = vi.fn(() => new Promise<InvestigationReports | null>((resolveRead) => { answer = resolveRead; }));
    const node = await mountReport(runId);
    expect(node.textContent).not.toContain(word("v4.report.notReady"));
    // The screen flicker check (1 Jan 2027): one waiting view for every read (the report's tray and its words), not a bare
    // "Loading…" line first and the tray after it.
    expect(node.querySelector("[data-report-state] [role=status]")!.textContent).toBe(CATALOG["v4.report.loadingReport"]);
    expect(node.querySelector("[data-report-state] [data-report-loading]")).not.toBeNull();
    await act(async () => answer(noInvestigation(runId)));
    await settle();
    expect(node.textContent).toContain(word("v4.report.notReady"));
    expect(reports.reads).toEqual([runId]);
    expect(window.location.pathname).toBe("/");
  });

  it("f10: a report that does not exist, or is someone else's, says so with Ask a new question", async () => {
    reports.fail = new ContractHttpError("NOT_FOUND", 404, "not found");
    const node = await mountReport(crypto.randomUUID());
    expect(node.textContent).toContain(word("v4.report.notFound"));
    expect(node.textContent).not.toContain(word("v4.report.loadFailed"));
    const ask = [...node.querySelectorAll("a")].find((link) => link.textContent === CATALOG["v4.debate.askNew"])!;
    expect(ask.getAttribute("href")).toBe("/debates");
    expect(node.querySelector("[data-report-back]")).toBeNull();
    // No such debate: no classic view to offer anywhere. The redesign: the app's one top bar holds the account menu, so the
    // report draws none of its own.
    expect(node.querySelector("button.av, [role=menu]")).toBeNull();
    expect(node.querySelector("a[href^=\"/debate/\"]")).toBeNull();
  });

  it("f10: a passing fault still offers Try again", async () => {
    reports.fail = new ContractHttpError("SERVER_FAILURE", 500, "boom");
    const node = await mountReport(crypto.randomUUID());
    expect(node.textContent).toContain(word("v4.report.loadFailed"));
    expect(buttonOf(node, "Try again")).not.toBeNull();
  });

  it("f10: a failed debate offers Ask a new question (after map-f30's way back); no classic view anywhere, the account menu included", async () => {
    const runId = crypto.randomUUID();
    harness.run = { run_ref: runId, question_line: "Q?", state: "FAILED", terminal_reason: "RUNNER_FAILED", hold_until: null } as RunProjection;
    const node = await mountReport(runId);
    const state = node.querySelector("[data-report-state]")!;
    expect(state.textContent).toContain(word("v4.report.failed"));
    // Its links (the steps above it lead back to the map as on every report).
    const links = [...state.querySelectorAll(".rp-open a")];
    // map-f30 first: back to the debate's own page, where "Ask this again" is; then report-f10's Ask a new question.
    expect(links.map((link) => link.textContent)).toEqual([CATALOG["v4.report.backToQuestion"], CATALOG["v4.debate.askNew"]]);
    // The design's main button first, then an outlined one.
    expect(links[0]!.className).toBe("btn");
    expect(links[1]!.className).toBe("btn out");
    // The level ruling (links since 9 Nov): neither carries a level; the debate keeps its own, and a new question picks its own.
    expect(links[0]!.getAttribute("href")).toBe(`/debates/${runId}`);
    expect(links[1]!.getAttribute("href")).toBe("/debates");
    // The small link under it went, and no classic view is offered anywhere: every debate is a V4 one (the report draws no
    // account menu of its own; the app's top bar has it).
    expect(node.querySelector(`a[href="/debate/${runId}"]`)).toBeNull();
    expect(node.querySelector("button.av, [role=menu]")).toBeNull();
  });
});

describe("the report's own header (f12) and its PDF (f5, f11)", () => {
  const fetches: Array<[string, string | undefined]> = [];
  const answerFetch = (head: number, get: () => Response = () => new Response(null, { status: 200 })) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      fetches.push([String(url), init?.method]);
      return init?.method === "HEAD" ? new Response(null, { status: head }) : get();
    }));
  afterEach(() => { vi.unstubAllGlobals(); fetches.length = 0; });

  it("the side column: Back to the map, then Share and More, with no level menu (5 Nov ruling); no quota share, and no classic view anywhere", async () => {
    answerFetch(200);
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    const node = await mountReport(runId);
    // The redesign (22-report.js): the report's own controls are the side column's parts: the way back first, where the reader
    // is ("On this page"), then Share and More as two outlined pills with the line that says what a copy did (until a finished
    // version is shown: they stand on its cover then, v4-report-download-pdf). The
    // account menu is the app's top bar's (components/TopBar.tsx), so the column draws none (ask-d6 A's round button went).
    const side = node.querySelector<HTMLElement>("aside.rp-aside")!;
    expect([...side.children].map((child) => child.className)).toEqual(["rp-back", "rp-toc", "rp-do rp-noPrint"]);
    const acts = side.querySelector(".rp-acts")!;
    expect([...acts.children].map((child) => child.className)).toEqual(["rp-share", "rp-share"]);
    // The level ruling (owner, 5 Nov; links since 9 Nov): a debate keeps its own level, read from the server, so no link on the
    // page carries one, though it was opened at ?level=background.
    const back = side.querySelector("[data-report-back]")!;
    expect(back.getAttribute("href")).toBe(`/debates/${runId}`);
    expect(text(back)).toBe(CATALOG["v4.report.backToMap"]);
    const levelled = [...node.querySelectorAll("a")].map((link) => link.getAttribute("href") ?? "").filter((href) => href.includes("level="));
    expect(levelled).toEqual([]);
    // ...and where the reader is says only "Your report", with no level: the four steps, "Your report" marked.
    expect(text(node.querySelector("[data-report-steps] [aria-current=step]"))).toBe(CATALOG["v4.rail.stepReport"]);
    // The reading-level ruling (5 Nov): the level is chosen only when asking; the report's controls name none.
    expect(text(side)).not.toContain(CATALOG["v4.readingLevel.background"]);
    expect(node.querySelector("select")).toBeNull();
    expect(node.textContent).not.toMatch(/allowance|quota|% used/u);
    // No foot link, and no account menu of the report's own, so no classic view: every debate is a V4 one.
    expect(node.querySelector(`a[href="/debate/${runId}"]`)).toBeNull();
    expect(node.querySelector("button.av, [role=menu]")).toBeNull();
    // report-f5: before a report, More offers Print and the private link, never the old V3 PDF.
    const items = await moreMenu(node);
    expect(Object.keys(items)).toEqual(["print", "private-link"]);
    expect(node.querySelector(`a[href="/debate/${runId}/report"]`)).toBeNull();
    expect(items["private-link"]!.textContent).toBe("Copy private linkOnly you can open it");
  });

  it("Print prints, and Copy link copies the owner-only address and says so", async () => {
    answerFetch(200);
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const node = await mountReport(runId);
    await press((await moreMenu(node)).print!);
    expect(print).toHaveBeenCalledTimes(1);
    await press((await moreMenu(node))["private-link"]!);
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/debates/${runId}/report`);
    const status = () => node.querySelector("[data-report-share-status]")!.textContent;
    expect(status()).toBe(word("v4.report.linkCopied"));
    // Owner 5 Nov, question 35 A: "Link copied." stays until the next Share choice (as on the "Public" line), no timer.
    await settle(60_000);
    expect(status()).toBe(word("v4.report.linkCopied"));
    // The next choice replaces it: Print clears it.
    await press((await moreMenu(node)).print!);
    expect(print).toHaveBeenCalledTimes(2);
    expect(status()).toBe("");
    // A copy that fails says so, and that line stays until the next choice (as before: the old timer only cleared "Link
    // copied.", so this part guards what was already so).
    writeText.mockImplementationOnce(async () => { throw new Error("denied"); });
    await press((await moreMenu(node))["private-link"]!);
    expect(status()).toBe(word("v4.report.copyFailed"));
    await settle(60_000);
    expect(status()).toBe(word("v4.report.copyFailed"));
    await press((await moreMenu(node))["private-link"]!);
    expect(status()).toBe(word("v4.report.linkCopied"));
    print.mockRestore();
  });

  it("question 35 A: a second Copy link clears the line first, so the status line says 'Link copied.' anew and is read out again", async () => {
    answerFetch(200);
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const node = await mountReport(runId);
    const status = () => node.querySelector("[data-report-share-status]")!.textContent;
    await press((await moreMenu(node))["private-link"]!);
    expect(status()).toBe(word("v4.report.linkCopied"));
    // The second press: while the copy is under way the line says nothing, then it says "Link copied." again. Setting the same
    // words twice would change nothing on the page, and a screen reader would say nothing the second time. The screen flicker
    // check (1 Jan 2027): the emptied line keeps its room with a no-break space, so what stands under it does not jump up and
    // back within the one press.
    let release: () => void = () => undefined;
    writeText.mockImplementationOnce(() => new Promise<undefined>((resolveCopy) => { release = () => resolveCopy(undefined); }));
    await press((await moreMenu(node))["private-link"]!);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(status()).toBe("\u00a0");
    await act(async () => release());
    await settle();
    expect(status()).toBe(word("v4.report.linkCopied"));
  });

  it("f11: once a report stands, its cover offers the newest version's PDF, made inside the page with 'Making your PDF…'", async () => {
    let finish: (response: Response) => void = () => undefined;
    answerFetch(200);
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      fetches.push([String(url), init?.method]);
      if (init?.method === "HEAD") return Promise.resolve(new Response(null, { status: 200 }));
      return new Promise<Response>((resolveFetch) => { finish = resolveFetch; });
    }));
    const created = vi.fn(() => "blob:made-up");
    Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() });
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z"), finished(2, "2026-10-31T10:00:00.000Z")]));
    const node = await mountReport(runId);
    expect(fetches).toContainEqual([`/debates/${runId}/report/pdf`, "HEAD"]);
    await press(node.querySelector<HTMLButtonElement>(".rp-cov [data-report-pdf]")!);
    expect(node.querySelector("[data-report-share-status]")!.textContent).toBe(word("v4.report.pdfMaking"));
    await act(async () => finish(new Response("%PDF-", { status: 200, headers: {
      "content-type": "application/pdf", "content-disposition": "attachment; filename=\"report.pdf\"; filename*=UTF-8''raport-%C8%99coli.pdf" } })));
    await settle();
    expect(created).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual(["raport-școli.pdf"]);
    expect(node.querySelector("[data-report-share-status]")!.textContent).toBe(word("v4.report.pdfSaved"));
    // The address stayed on the page.
    expect(window.location.pathname).toBe("/");
    click.mockRestore();
  });

  it("f11: a PDF that cannot be made says so in one sentence, with Try again, and the page stays", async () => {
    answerFetch(200, () => new Response("busy", { status: 429, headers: { "content-type": "text/plain" } }));
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    const node = await mountReport(runId);
    await press(node.querySelector<HTMLButtonElement>(".rp-cov [data-report-pdf]")!);
    expect(node.querySelector("[data-report-share-status]")!.textContent).toBe(word("v4.report.pdfFailed"));
    await press(buttonOf(node.querySelector("[data-report-pdf-failed]")!, "Try again")!);
    expect(fetches.filter(([, method]) => method === undefined)).toHaveLength(2);
  });

  it("f11: says plainly when the PDF cannot be made in this language, and offers none; nothing is offered before the check answers", async () => {
    let head: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolveHead) => { head = resolveHead; })));
    const runId = crypto.randomUUID();
    // A language the PDF's fonts cannot print: the route's own rule, which the page reads while the check is on its way.
    reports.language = "ar";
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-31T10:00:00.000Z")]));
    const node = await mountReport(runId);
    expect(node.querySelector("[data-report-pdf]")).toBeNull();
    await act(async () => head(new Response(null, { status: 404 })));
    await settle();
    expect(node.querySelector("[data-report-pdf]")).toBeNull();
    expect(node.textContent).toContain(word("v4.investigation.pdfUnavailable"));
  });

  it("the screen flicker check (1 Jan 2027): the download is on the cover from its first draw, by the route's own rule; only a clear 404 takes it away", async () => {
    // Drawn only once the check had answered, the key arrived after the cover and pushed Share and More aside.
    let head: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolveHead) => { head = resolveHead; })));
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-31T10:00:00.000Z")]));
    const node = await mountReport(runId);
    expect(node.querySelector(".rp-cov [data-report-pdf]")).not.toBeNull();
    expect(node.querySelector("[data-report-take] [data-report-pdf]")).not.toBeNull();
    await act(async () => head(new Response(null, { status: 404 })));
    await settle();
    expect(node.querySelector("[data-report-pdf]")).toBeNull();
    expect(node.textContent).toContain(word("v4.investigation.pdfUnavailable"));
  });
});

describe("the report on paper and in other languages", () => {
  it("f13: on paper each source prints its address, and a closed row prints nothing", () => {
    expect(printCss).toMatch(/a\.rp-site::after\{content:" " attr\(href\)/u);
    // The first answer's row prints only when the reader opened it; any closed fold prints nothing.
    expect(printCss).toMatch(/\.rp-first:has\(> \.fold\.open\)\{display:block\}/u);
    expect(printCss).toMatch(/\.fold:not\(\.open\)\{display:none\}/u);
    expect(printCss).toMatch(/\.rp-screenOnly,\.rp-noPrint,[^{]*\{display:none!important\}/u);
  });

  it("on paper the document stands alone: no top bar, footer, cookie bar or dialog, skip link, help button or new-version note", () => {
    // The retired app/v4/v4-report.css hid the site's chrome on paper; 22-report.css does now, by the redesign's classes.
    const chrome = /body:has\(\.rp-doc\) :is\(([^)]*)\)\{display:none!important\}/u.exec(printCss)?.[1]?.split(",") ?? [];
    for (const part of [".topbar", ".footl", ".foot", ".consentBar", ".consentScrim", ".consentCard", ".scrim", ".skipLink", ".newVersionNote", ".supportWidget"]) {
      expect(chrome, part).toContain(part);
    }
    // The site-wide dig note and the public mark are the map sheet's, kept off paper there.
    const map = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    expect(map).toMatch(/@media print\{\.mp-sHost,\.mp-sStack,\.mp-sNoPrint\{display:none\}\}/u);
  });

  it("V4C-10: a press on its way keeps its focus and looks switched off, with the wait cursor (never natively disabled)", () => {
    expect(ownCss).toMatch(/\.rp-wrap \.btn\[aria-busy="true"\]\{cursor:progress;opacity:\.55;pointer-events:auto\}/u);
  });

  it("r2-13: on Free the screen keeps the full line and paper gets 'Not checked on the web.'", async () => {
    const runId = crypto.randomUUID();
    const free = seededAnswer(runId);
    harness.answer = { ...free, web: { ...free.web!, paths: free.web!.paths.map((path) => ({ ...path, search: { status: "NOT_ON_PLAN" }, other_pages: [] })) } } as typeof free;
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z")]));
    const node = await mountReport(runId);
    const notes = [...node.querySelectorAll("[data-report-web]")];
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      expect(note.querySelector(".rp-screenOnly")!.textContent).toBe(CATALOG["v4.web.free"]);
      expect(note.querySelector(".rp-printOnly")!.textContent).toBe("Not checked on the web.");
    }
    // Shown with the report version too (on its cover), not only with the first answer.
    expect(versionSection(node)!.querySelector("[data-report-version-body] [data-report-web]")).not.toBeNull();
    expect(ownCss).toMatch(/\.rp-printBrand,\.rp-printOnly\{display:none\}/u);
    expect(printCss).toMatch(/\.rp-screenOnly,[^{]*\{display:none!important\}/u);
  });

  it("f14: AI text carries the debate's language and follows its own direction; lists of it too", async () => {
    reports.language = "ar";
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [finished(1, "2026-10-29T10:00:00.000Z", { paths: PATHS })]));
    const node = await mountReport(runId);
    // The shared web notes and source lists carry their own language (reader 1's) and are not the report's.
    const marked = [...node.querySelectorAll<HTMLElement>("[data-ai-generated]")].filter((element) => element.closest(".v4WebNote, .m4WebNote, .m4Sources, .m4OtherPages") === null);
    expect(marked.length).toBeGreaterThan(10);
    // The w6 browser check (5 Nov): an item of a list of AI text carries no direction of its own, so the list's dir="auto"
    // reads the items' text and takes their direction, and its markers and padding sit on their reading side. With a
    // direction on every item the list found no text of its own and stayed left to right on an English page, and an
    // Arabic item's bullet went past the page's right edge (the page scrolled sideways at 375 px).
    const LISTS = ".rp-opens, .rp-list, .rp-digQs, .rp-text[dir=auto]:not(p)";
    const items = marked.filter((element) => element.parentElement?.matches(LISTS) === true);
    expect(items.length).toBeGreaterThan(0);
    expect(items.filter((element) => element.hasAttribute("dir"))).toEqual([]);
    expect(marked.filter((element) => element.lang !== "ar" || (!items.includes(element) && element.dir !== "auto"))).toEqual([]);
    expect(node.querySelectorAll(LISTS).length).toBeGreaterThan(0);
    for (const list of node.querySelectorAll<HTMLElement>(LISTS)) {
      expect(list.getAttribute("dir")).toBe("auto");
      expect(list.lang).toBe("ar");
    }
    // Padding and rule lines sit on the reading side: the app's own rules use the reading side's words (or are a right to
    // left text's own), and the design's lists of AI text keep their marks on the reading side in a right to left text.
    const sided = ownCss.split("}").filter((rule) => /padding-left|border-left|margin-left/u.test(rule));
    expect(sided.filter((rule) => !rule.includes(":dir(rtl)"))).toEqual([]);
    for (const rule of [".rp-opts:dir(rtl) > p", ".rp-opens:dir(rtl) li", ".rp-list:dir(rtl)"]) expect(ownCss).toContain(rule);
    // Art. 50(2), the owner's "Never mark the question": the report's title is the person's question, in its own direction.
    const title = node.querySelector("#v4-report-title")!;
    expect(title.querySelector("[data-ai-generated]")).toBeNull();
    expect(title.closest("[data-ai-generated]")).toBeNull();
    const question = title.querySelector<HTMLElement>("span[dir=auto]")!;
    expect(question.lang).toBe("ar");
    for (const sent of node.querySelectorAll("[data-report-sent]")) expect(sent.closest("[data-ai-generated]")).toBeNull();
  });
});

describe("the first debate's answer on the report", () => {
  it("r2-20 + f18: each path shows one trust word and a bar without counts; the checking sentence counts nothing", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    const node = await mountReport(runId);
    // Before any report the first answer is open, its paths in their own part.
    const paths = [...node.querySelectorAll<HTMLElement>("#rp-paths [data-report-path]")];
    expect(paths).toHaveLength(4);
    // The fallen answer (nuclear) reads "Didn't hold"; every path's word is one of the four trust words, never an outcome tag.
    expect(paths[2]!.querySelector("[data-report-word-chip]")!.textContent).toBe("Didn't hold");
    const trustWords = ["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD"].map((key) => CATALOG[`v4.trust.${key}`]);
    expect([...node.querySelectorAll("[data-report-word-chip]")].filter((tag) => !trustWords.includes(tag.textContent ?? ""))).toEqual([]);
    for (const tag of ["Held up", "Partly held", "Set aside"]) expect(text(node.querySelector("#rp-paths")), tag).not.toContain(tag);
    // Shades only on the bars, and their words for a screen reader count nothing.
    expect([...node.querySelectorAll("#rp-paths .mix")].filter((bar) => bar.textContent !== "")).toEqual([]);
    expect([...node.querySelectorAll("[data-report-bar]")].filter((words) => /\d/u.test(words.textContent ?? ""))).toEqual([]);
    expect(node.textContent).toContain("A second AI checked each point. Points it did not check are shown in grey.");
  });

  it("f18: at the expert level every point is listed, an unchecked one in grey, and nothing is counted", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    reports.servedLevel = "expert";
    const node = await mountReport(runId, "expert");
    const unchecked = [...node.querySelectorAll<HTMLElement>("[data-report-point=\"UNCHECKED\"]")];
    expect(unchecked.length).toBeGreaterThan(0);
    expect(unchecked[0]!.querySelector(".tag")!.textContent).toBe(CATALOG["v4.trust.unchecked"]);
    expect(node.textContent).not.toMatch(/points? here (?:was|were) not checked/u);
  });

  it("with no level from the run read, the report's level is Plain words, where the first screen's choice starts", async () => {
    // The owner's 5 Nov ruling: the level choice on the first screen always starts on Plain words. This is the page's own
    // default, not a server rule (the server gives a debate with no level no reader sentence). The run read's own level wins
    // whenever it names one (the wiring list's item 19 b); no level is taken from the address (7 Nov).
    const { reportLevelOf } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    expect(reportLevelOf(null)).toBe("plain");
    for (const level of ["plain", "background", "expert"] as const) expect(reportLevelOf(level), level).toBe(level);
  });

  it("f19: 'How sure we are' shows at every reading level", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => noInvestigation(runId));
    const node = await mountReport(runId, "plain");
    expect(node.querySelector("[data-report-confidence]")!.textContent).toContain("fairly sure about the direction");
  });

  it("f16: the digs are listed together once every one is read", async () => {
    const runId = crypto.randomUUID();
    harness.records = { parent: null, children: [
      { parent_run_id: runId, child_run_id: crypto.randomUUID(), places: ["path:n-mix"], mode: "quick", created_at: "2026-10-30T10:00:00.000Z" },
      { parent_run_id: runId, child_run_id: crypto.randomUUID(), places: ["path:n-renew"], mode: "thorough", created_at: "2026-10-30T10:01:00.000Z" }
    ] };
    reports.load = vi.fn(async () => noInvestigation(runId));
    const node = await mountReport(runId);
    const digs = node.querySelector("[data-report-digs]")!;
    expect(digs.querySelectorAll("[data-report-dig]")).toHaveLength(2);
    expect(digs.textContent).not.toContain(CATALOG["v4.common.loading"]);
  });
});

describe("the report's digs (review F6, F7)", () => {
  const link = (runId: string, child: string, path: string, minute: number) =>
    ({ parent_run_id: runId, child_run_id: child, places: [`path:${path}`], mode: "quick", created_at: `2026-10-30T10:0${minute}:00.000Z` });

  it("F6: the page is drawn once the digs are read, so 'Your digs' is there from the first draw, never popping in", async () => {
    const runId = crypto.randomUUID();
    const child = crypto.randomUUID();
    harness.records = { parent: null, children: [link(runId, child, "n-mix", 0)] };
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolveHeld) => { release = resolveHeld; });
    reports.digView = async (dig) => {
      await held;
      return { link: dig, state: "DONE", headline: "The dig's short answer.", counts: { SURE: 1, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 } };
    };
    reports.load = vi.fn(async () => noInvestigation(runId));
    const node = await mountReport(runId);
    expect(node.querySelector("[data-report-loading]")!.textContent).toBe(word("v4.report.loadingReport"));
    expect(node.querySelector(".rp-doc h1")).toBeNull();
    await act(async () => release());
    await settle();
    expect(node.querySelector("[data-report-loading]")).toBeNull();
    const digs = node.querySelector("[data-report-digs]")!;
    expect(digs.querySelectorAll("[data-report-dig]")).toHaveLength(1);
    expect(node.textContent).not.toContain(CATALOG["v4.common.loading"]);
    // The level ruling (owner, 5 Nov; links since 9 Nov): a dig keeps its first question's level, read from the server, so the
    // dig's map link carries none.
    expect(digs.querySelector("[data-report-dig] a.cardLink")!.getAttribute("href")).toBe(`/debates/${child}`);
  });

  it("a dig its person took back while it waited is no dig of the report; one that failed still is", async () => {
    const runId = crypto.randomUUID();
    const back = crypto.randomUUID();
    const failed = crypto.randomUUID();
    harness.records = { parent: null, children: [link(runId, back, "n-mix", 0), link(runId, failed, "n-renew", 1)] };
    reports.digView = async (dig) => ({ link: dig, state: "FAILED", headline: null, counts: null,
      terminalReason: dig.childRunId === back ? "RUN_SETUP_FAILED:CANCELLED_BY_PERSON" : "RUN_SETUP_FAILED:DISPATCH" });
    reports.load = vi.fn(async () => noInvestigation(runId));
    const node = await mountReport(runId);
    const cards = [...node.querySelectorAll("[data-report-digs] [data-report-dig]")];
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain(CATALOG["v4.report.digState.FAILED"]);
  });

  it("F7: while the report waits, each dig is read again with the versions, so the line names the dig really still going", async () => {
    const runId = crypto.randomUUID();
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    harness.records = { parent: null, children: [link(runId, first, "n-mix", 0), link(runId, second, "n-renew", 1)] };
    // The first dig runs; the second has finished but still rewrites its path.
    const now = new Map<string, Pick<DigView, "state" | "rewrite">>([
      [first, { state: "RUNNING" }],
      [second, { state: "DONE", rewrite: { state: "WRITING" } as DigView["rewrite"] }]
    ]);
    const reads: string[] = [];
    reports.digView = async (dig) => {
      reads.push(dig.childRunId);
      return { link: dig, headline: null, counts: null, ...now.get(dig.childRunId)! };
    };
    const load = vi.fn(async () => investigation(runId, "CLOSED", [writing(1, 2)]));
    reports.load = load;
    const node = versionSection(await mountReport(runId))!;
    expect(waitCard(node.querySelector("[data-report-status]")).line).toBe("Your report starts when the digs in progress finish.");
    // The first dig finishes; the report now waits only for the second one's rewrite.
    now.set(first, { state: "DONE", rewrite: null });
    load.mockImplementation(async () => investigation(runId, "CLOSED", [writing(1, 1)]));
    await settle(10_000);
    await settle();
    const lines = buildV4Map({ runId, answer: seededAnswer(runId), story: seededStory() }).paths;
    const renew = lines.find((path) => path.id === "n-renew")!.line;
    expect(waitCard(node.querySelector("[data-report-status]")).line).toBe(`Your report starts when your dig on “${renew}” finishes.`);
    expect(reads.filter((id) => id === first).length).toBeGreaterThan(1);
  });
});

describe("the map's answer: always the debate's own main answer, a report never takes its place", () => {
  it("with finished report versions the card still shows the debate's answer, and no report text is in it or in the panel", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "OPEN", [finished(1, "2026-10-29T10:00:00.000Z"), finished(2, "2026-10-31T10:00:00.000Z")]));
    await mountMap(1600, runId);
    const card = page().querySelector<HTMLElement>(".m4AnswerCard")!;
    expect(card.querySelector(".m4Eyebrow > .mut")!.textContent).toBe(CATALOG["v4.panel.answerRoot"]);
    expect(card.textContent).toContain("Our answer: put most new money into renewables and storage");
    expect(card.textContent).not.toContain("The made-up answer of version 2.");
    expect(card.textContent).not.toContain("From your report");
    // No earlier version made of a report either: the debate was never rewritten here, so there is no fold.
    expect(card.querySelector(".m4AnswerEarlier")).toBeNull();
    expect(page().querySelector(".m4PanelReportAnswer")).toBeNull();
  });

  it("before any finished version the map shows the first debate's answer as before", async () => {
    const runId = crypto.randomUUID();
    reports.load = vi.fn(async () => investigation(runId, "CLOSED", [writing(1, 0)]));
    await mountMap(1600, runId);
    expect(page().querySelector(".m4PanelReportAnswer")).toBeNull();
    const card = page().querySelector<HTMLElement>(".m4AnswerCard")!;
    expect(card.querySelector(".m4Eyebrow > .mut")!.textContent).toBe(CATALOG["v4.panel.answerRoot"]);
    expect(card.querySelector(".m4AnswerEarlier")).toBeNull();
  });
});
