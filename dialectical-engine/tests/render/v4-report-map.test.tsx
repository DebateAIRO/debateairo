// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noArrow, unDot } from "../../apps/ui/components/v4/V4MapUndoNote.js";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import type { WriteReportResult } from "../../apps/ui/lib/v4/load.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { DIG_RUNS, PATH_REWRITES } from "../../tools/v4-mock-api/rewrite-seed.js";
import type { DigLink, DigView } from "../../apps/ui/lib/v4/types.js";
import {
  AnswerSchema, InvestigationReportsSchema, type Answer, type InvestigationReports, type InvestigationReportVersion
} from "../../packages/contract/src/index.js";
import {
  advance, buttonNamed, CATALOG, click, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, seededStory, settle,
  unmountMap
} from "./v4-debate-harness.js";

const reports = vi.hoisted(() => ({
  load: (async () => null) as (runId: string) => Promise<unknown>,
  write: (async () => ({ kind: "FAILED" })) as (runId: string) => Promise<unknown>,
  /** Every run id "Write it" was sent for. */
  written: [] as string[],
  /** report-f15: what the question's visibility read says (null: it cannot be read). */
  published: false as boolean | null,
  visibilityReads: [] as string[]
}));

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => ({
  ...(await import("./v4-debate-harness.js")).loadMock(await original()),
  loadInvestigation: (runId: string) => reports.load(runId),
  writeReport: (runId: string) => {
    reports.written.push(runId);
    return reports.write(runId);
  }
}));
vi.mock("@/lib/v4/reportWriting", async (original) => ({
  ...(await original()),
  loadRunPublished: async (runId: string) => {
    reports.visibilityReads.push(runId);
    return reports.published;
  }
}));
// WHOLE-11: every quota moment the page tells (the real one still runs, so every figure reads again as before).
const pulses = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/v4/quotaPulse", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/quotaPulse.js")>();
  return { ...real, quotaChanged: () => { pulses.count += 1; real.quotaChanged(); } };
});
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
// The dig brief is the harness's: none unless a test asks for one, so "Dig here" starts the dig as these tests read it.
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

/*
 * V4 screen review (owner picks 3 Nov 2026, OWNER-PICKS-2026-11-03.md "report"; Round 2 answered A on every question), on
 * the map page (V4DebateClient):
 *  - report-d1 A: "Write my report" turns into a small strip in the same spot: what the report covers, its share of today
 *    once the server says it, that no dig can start while it is written, Write it and Not yet (Esc too); Write it sends
 *    at once (after a dig still in its Undo window); a press that cannot be confirmed says so and checks the versions; with
 *    the start step's "carry on to the report" box there is no strip; on the phone the strip grows from the pinned bar.
 *  - report-d2 A: the person stays on the map, which shows the report waiting for digs or being written in the shared
 *    waiting card ("Being written", "Started 14:02" only when this visit knows it), the rail step says so with the working
 *    dot, dig buttons rest with "Digging opens again when your report is written.", 15 minutes on the report page's
 *    "taking longer" line; when it is ready, the map's ready moment; a version that failed reads "Didn't finish" and the
 *    button "Write it again".
 *  - report-f15: on Free, "This question is public, so your report will be public too." before writing (only when the
 *    question is public: its check may have kept it private), and no share of today.
 * Made-up texts only.
 */

const INVESTIGATION_ID = "4e000000-0000-4000-8000-0000000000aa";
const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
// journey-f15 / f16 (owner's screen review): one 24-hour clock on every V4 page ("14:31", never "02:31 PM").
const clock = (ms: number) => new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));

function investigation(runId: string, state: "OPEN" | "CLOSED", versions: InvestigationReportVersion[], digs = 0,
  extra: Record<string, unknown> = {}): InvestigationReports {
  const current = versions.filter((version) => version.state === "READY").at(-1)?.report_version ?? null;
  const parsed = InvestigationReportsSchema.parse({
    investigation_id: versions.length === 0 && digs === 0 && state === "OPEN" ? null : INVESTIGATION_ID, root_run_id: runId, state, digs, versions, current
  });
  // A field the server does not send yet rides along as the page would receive it once the contract names it.
  return { ...parsed, ...extra } as InvestigationReports;
}
const writing = (version: number, closedAt: string, waiting = 0): InvestigationReportVersion =>
  ({ report_version: version, closed_at: closedAt, state: "WRITING", waiting_for_digs: waiting });
const finished = (version: number): InvestigationReportVersion => ({
  report_version: version, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
  answer: { segments: ["The report's made-up answer."] }, story: null, sources: [], shortened: false
} as InvestigationReportVersion);
const failedVersion = (version: number): InvestigationReportVersion =>
  ({ report_version: version, closed_at: "2026-11-04T10:00:00.000Z", state: "FAILED", written_at: "2026-11-04T10:20:00.000Z" });

/**
 * V4 start step (review of Tasks 60-62): a served path debate whose "carry on to the report" box was ticked, as the contract
 * serves it (`Answer.branches` is whole: at least one path; Task 60's map reads its paths). One made-up path on the seeded
 * answer's first position.
 */
function carryOnAnswer(runId: string): Answer {
  return AnswerSchema.parse({
    ...seededAnswer(runId),
    branches: {
      source: "MENU", width: 1,
      paths: [{
        path_id: "b1", order: 1, title: "A made-up path", question: "A made-up question about the mix?", author: "AI_SUGGESTION",
        viewpoints: [{ title: "A made-up path", question: "A made-up question about the mix?", own: false }], state: "ARGUED",
        root_node_id: "n-mix",
        outcome: { state: "READY", text: { line: "A made-up line.", summary: "A made-up summary.", fate: "HELD_UP" }, what_changed: [],
          view: null, trust: "SURE", rests_on: [] }
      }],
      more: [], also_raised: [], main_trust: "SURE", carry_on_to_report: true
    }
  });
}

const header = (): HTMLElement => page().querySelector<HTMLElement>(".v4StandInHeader")!;
const topButton = (): HTMLButtonElement | null => header().querySelector<HTMLButtonElement>("button.m4DebReportLink");
const strip = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-report-strip]");
const waitCard = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-report-wait]");
const railStep = (): HTMLElement | null => page().querySelector<HTMLElement>(".m4DebRail-column [data-report-state]");
/** The report's state on the rail, in the design's state (kit.state): its word, then its start time muted beside it. */
const railWords = (): string[] => [...(railStep()?.querySelectorAll(".state > span") ?? [])].map((part) => flat(part));
const note = (): HTMLElement | null => page().querySelector<HTMLElement>(".m4ReadyNote");
const flat = (node: Element | null): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();

/** dig-f29's good time (the map-layouts recipe): one dig covers every open question and comes back sure. */
function digEverythingOpen(runId: string): void {
  const map = buildV4Map({ runId, answer: seededAnswer(runId), story: seededStory() });
  const places = [...new Set([...map.open, ...map.paths.flatMap((path) => path.open)].map((question) => question.id))];
  harness.records = {
    parent: null,
    children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places, mode: "quick", created_at: "2026-10-30T10:00:00.000Z" }]
  };
  harness.digView = (link: DigLink): DigView => ({
    link, state: "DONE", headline: null, counts: { SURE: 1, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, rewrite: null,
    points: [{ id: "d1", text: "Checked.", trust: "SURE", basis: null, reasons: [], answeredBy: null, asOf: null }]
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  reports.written = [];
  reports.visibilityReads = [];
  reports.published = false;
  reports.load = async () => null;
  reports.write = async () => ({ kind: "FAILED" });
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("report-d1: \"Write my report\" turns into a short strip in the same spot", () => {
  it("shows what the report covers and that no dig can start while it is written, with Write it and Not yet; Not yet and Esc bring the button back", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 0);
    await mountMap(1600, runId);
    // The report is one button near the top, in the public page's words: before any report, "Write a report".
    expect(topButton()!.textContent).toContain(CATALOG["v4.public.report.write"]);
    // Before the press nothing waits: no card, no rail line, the dig buttons work.
    expect(waitCard()).toBeNull();
    expect(railStep()).toBeNull();

    await click(topButton()!);
    const opened = strip()!;
    expect(opened.closest(".v4StandInHeader")).not.toBeNull();
    // The wave-2 checks (P4): the map hands the strip to the header's `after`, so it comes after the account button.
    expect(header().querySelector("[data-stand-in-account]")!.compareDocumentPosition(opened) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(topButton()).toBeNull();
    // No dig yet: the report will mostly restate the first answer. No share line until the server says one.
    expect(flat(opened)).toContain(CATALOG["v4.reportStrip.coversNoDigs"]);
    expect(flat(opened)).toContain(CATALOG["v4.reportStrip.digsWait"]);
    expect(opened.querySelector("[data-report-share]")).toBeNull();
    expect(opened.querySelector("[data-report-public]")).toBeNull();
    expect(document.activeElement).toBe(buttonNamed(CATALOG["v4.reportStrip.write"]!, opened));
    // A screen reader hears the lines with the group.
    for (const id of (opened.getAttribute("aria-describedby") ?? "").split(" ")) expect(document.getElementById(id)).not.toBeNull();
    // No unmeasured time, no price, and the share word is quota.
    expect(flat(opened)).not.toMatch(/minute|usually|allowance|\$|€/iu);

    await click(buttonNamed(CATALOG["v4.reportStrip.notYet"]!, opened));
    expect(strip()).toBeNull();
    expect(document.activeElement).toBe(topButton());
    expect(reports.written).toEqual([]);

    await click(topButton()!);
    await act(async () => {
      strip()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await settle();
    expect(strip()).toBeNull();
    expect(document.activeElement).toBe(topButton());
    expect(reports.written).toEqual([]);
  });

  it("ACCESS-6: while the press is on its way Write it stays focusable; a press that finds a finished report gives focus back to the button", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    let answer: (result: WriteReportResult) => void = () => undefined;
    reports.write = () => new Promise<WriteReportResult>((resolve) => { answer = resolve; });
    await mountMap(1600, runId);
    await click(topButton()!);
    const write = buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!);
    await click(write);
    expect(write.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(write);
    // A second press meanwhile sends nothing more.
    await click(write);
    expect(reports.written).toEqual([runId]);
    // Asked from elsewhere meanwhile: the reply finds a finished report, so no waiting card comes, and focus goes back.
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await act(async () => { answer({ kind: "CLOSED" }); });
    await settle(200);
    expect(strip()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(header().contains(document.activeElement)).toBe(true);
  });

  it("says what the digs found when there are digs, and the report's share of today once the server says it", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 2, { report_share_percent: 5 });
    await mountMap(1600, runId);
    await click(topButton()!);
    expect(flat(strip())).toContain(CATALOG["v4.reportStrip.covers"]);
    expect(flat(strip()!.querySelector("[data-report-share]"))).toBe(word("v4.reportStrip.share", { percent: 5 }));
    // A Free person never sees a share (the report comes from the small reserve).
    await unmountMap();
    harness.planTier = "free";
    const free = crypto.randomUUID();
    reports.load = async () => investigation(free, "OPEN", [], 2, { report_share_percent: 5 });
    await mountMap(1600, free);
    await click(topButton()!);
    expect(strip()!.querySelector("[data-report-share]")).toBeNull();
  });

  it("Write it sends at once; the map shows the report being written, since the press, and dig buttons rest; then its ready moment", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    let closedAt = "";
    reports.write = async () => {
      closedAt = new Date().toISOString();
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, closedAt)], 1);
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0 } satisfies WriteReportResult;
    };
    await mountMap(1600, runId);
    await click(topButton()!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    expect(reports.written).toEqual([runId]);
    expect(strip()).toBeNull();

    // The shared waiting card: "Being written", the start this visit knows (its own press), the quiet reason, focus on it.
    const card = waitCard()!;
    expect(card.dataset.reportWait).toBe("WRITING");
    expect(flat(card.querySelector("[data-wait-word]"))).toBe(CATALOG["v4.state.BEING_WRITTEN"]);
    expect(flat(card.querySelector("[data-wait-started]"))).toBe(word("v4.wait.started", { time: clock(Date.parse(closedAt)) }));
    expect(flat(card)).toContain(CATALOG["v4.reportWait.digsRest"]);
    expect(flat(card)).toContain(CATALOG["v4.wait.leave"]);
    expect(document.activeElement).toBe(card);
    // The rail's step says so with the working dot; the button leads to the report page while it is written.
    expect(railWords()).toEqual([CATALOG["v4.state.BEING_WRITTEN"], word("v4.wait.started", { time: clock(Date.parse(closedAt)) })]);
    expect(railStep()!.querySelector(".m4WaitDot-PULSE")).not.toBeNull();
    expect(topButton()).toBeNull();
    // Task 76l (owner, 5 Nov: no level from the address on V4 pages): the report page reads the debate's level itself.
    expect(header().querySelector("a.m4DebReportLink")!.getAttribute("href")).toBe(`/v4/debate/${runId}/report`);
    // The owner's answers of 5 Nov (question 2 A): once asked for, the link reads "See my report".
    expect(flat(header().querySelector("a.m4DebReportLink"))).toBe(CATALOG["v4.rail.seeReport"]);
    // Dig buttons rest, with the reason under them. journey-f14 (the wave-2 review): one pattern with the quota wait, so the
    // button stays focusable, points at the visible reason, and a press gives that line the highlight again.
    await openPath(PATHS.renew);
    const dig = panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
    expect(dig.getAttribute("aria-disabled")).toBe("true");
    const rest = panel().querySelector<HTMLElement>("[data-dig-rest]")!;
    expect(flat(rest)).toBe(CATALOG["v4.reportWait.digsRest"]);
    expect(dig.getAttribute("aria-describedby")).toBe(rest.id);
    await click(dig);
    expect(panel().querySelector<HTMLElement>("[data-dig-rest]")!.classList.contains("v4Highlight")).toBe(true);
    expect(page().querySelectorAll(".m4Undo")).toHaveLength(0);
    expect(harness.submit).not.toHaveBeenCalled();

    // Ready: the map's one ready moment, and digging opens again.
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await advance(15_100);
    await settle(200);
    expect(note()!.textContent).toContain(CATALOG["v4.ready.report"]);
    expect(waitCard()).toBeNull();
    expect(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!.getAttribute("aria-disabled")).toBeNull();
  });

  it("WHOLE-11: Write it, once accepted, and the report then written are quota moments: the figures read again each time", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    reports.write = async () => {
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0 } satisfies WriteReportResult;
    };
    await mountMap(1600, runId);
    const before = pulses.count;
    await click(topButton()!);
    // Opening the strip uses nothing.
    expect(pulses.count).toBe(before);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    await settle(200);
    expect(pulses.count).toBe(before + 1);
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await advance(15_100);
    await settle(200);
    expect(waitCard()).toBeNull();
    expect(pulses.count).toBe(before + 2);
  });

  it("the waiting card held focus and goes once the report is written: focus goes on to the header's report link, not the page", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    reports.write = async () => {
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0 } satisfies WriteReportResult;
    };
    await mountMap(1600, runId);
    await click(topButton()!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    expect(document.activeElement).toBe(waitCard());
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await advance(15_100);
    await settle(200);
    expect(waitCard()).toBeNull();
    expect(document.activeElement).toBe(header().querySelector("a.m4DebReportLink"));
  });

  it("the second browser check (item 7): a dig started on this page counts as a dig, though the investigation was read before it", async () => {
    const runId = crypto.randomUUID();
    // Read once when the page opened: no digs yet (it is not read again until a report is asked for).
    reports.load = async () => investigation(runId, "OPEN", [], 0);
    await mountMap(1600, runId);
    await openPath(PATHS.renew);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await advance(DIG_UNDO_MS + 100);
    await settle(50);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    await click(topButton()!);
    // The strip says the report brings what the digs found together, never that nothing was dug.
    expect(flat(strip())).toContain(CATALOG["v4.reportStrip.covers"]);
    expect(flat(strip())).not.toContain(CATALOG["v4.reportStrip.coversNoDigs"]);
  });

  it("the wave-2 checks (P1): the hand-off does not scroll the page, and a click on plain text since the press means nothing is moved", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    reports.write = async () => {
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0 } satisfies WriteReportResult;
    };
    await mountMap(1600, runId);
    await click(topButton()!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    expect(document.activeElement).toBe(waitCard());
    // The person clicks on the answer's text: the card loses focus to the page itself (a blur with nothing next).
    await act(async () => { waitCard()!.blur(); });
    await settle(5);
    expect(document.activeElement).toBe(document.body);
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await advance(15_100);
    await settle(200);
    expect(waitCard()).toBeNull();
    // journey-f17: focus kept where it was; the page does not jump to the header.
    expect(focus.mock.instances.filter((element) => element instanceof HTMLElement && element.matches(".m4DebReportLink"))).toEqual([]);
    expect(document.activeElement).toBe(document.body);
    focus.mockRestore();
  });

  it("the wave-2 checks (P1): when the card held focus, focus goes on without scrolling; on the phone to the pinned bar, always in view", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    reports.write = async () => {
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0 } satisfies WriteReportResult;
    };
    await mountMap(375, runId, "n-renew");
    await click(topButton()!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    expect(document.activeElement).toBe(waitCard());
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await advance(15_100);
    await settle(200);
    expect(waitCard()).toBeNull();
    const bar = page().querySelector<HTMLElement>(".m4DebPhoneBar .m4DebPhoneChoose")!;
    expect(document.activeElement).toBe(bar);
    const call = focus.mock.calls[focus.mock.instances.indexOf(bar)];
    expect(call).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
  });

  it("a press that cannot be confirmed says so and checks the versions: writing found shows the wait, else Try again", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    reports.write = async () => ({ kind: "FAILED" });
    await mountMap(1600, runId);
    await click(topButton()!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    // Nothing started as far as the page can tell: the line stays, never "Nothing was used", and Write it reads Try again.
    expect(flat(strip())).toContain(CATALOG["v4.investigation.startUnconfirmed"]);
    expect(flat(strip())).not.toMatch(/Nothing was used/u);
    const again = buttonNamed(CATALOG["v4.common.retry"]!, strip()!);
    expect(document.activeElement).toBe(again);

    // The reply was lost after the server started: the check finds it being written.
    reports.write = async () => {
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
      return { kind: "FAILED" };
    };
    await click(again);
    expect(strip()).toBeNull();
    expect(waitCard()!.dataset.reportWait).toBe("WRITING");
  });

  it("with the start step's \"carry on to the report\" box there is no strip: the press asks for the report at once", async () => {
    const runId = crypto.randomUUID();
    harness.answer = carryOnAnswer(runId);
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    reports.write = async () => {
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0 };
    };
    await mountMap(1600, runId);
    await click(topButton()!);
    expect(strip()).toBeNull();
    expect(reports.written).toEqual([runId]);
    expect(waitCard()!.dataset.reportWait).toBe("WRITING");
  });

  it("with the carry-on box, the pressed header button keeps its focus while the press waits, and a second press sends nothing", async () => {
    const runId = crypto.randomUUID();
    harness.answer = carryOnAnswer(runId);
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    let finish: (value: { kind: "WRITING"; reportVersion: number; waitingForDigs: number }) => void = () => undefined;
    reports.write = () => new Promise((resolve) => { finish = resolve; });
    await mountMap(1600, runId);
    const button = topButton()!;
    button.focus();
    await click(button);
    // Never natively disabled: focus stays on it (ACCESS-6's rule), and it says it is busy.
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(button);
    await click(button);
    expect(reports.written).toEqual([runId]);
    reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
    await act(async () => finish({ kind: "WRITING", reportVersion: 1, waitingForDigs: 0 }));
    await settle(200);
    expect(waitCard()!.dataset.reportWait).toBe("WRITING");
    expect(document.activeElement).not.toBe(document.body);
  });

  it("with the carry-on box, the map keeps watching while nothing is written: the report the AIs start shows being written", async () => {
    const runId = crypto.randomUUID();
    harness.answer = carryOnAnswer(runId);
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    await mountMap(1600, runId);
    expect(waitCard()).toBeNull();
    // The server presses "Write my report" by itself once the carry-on's digs are done.
    reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
    await advance(15_100);
    await settle(200);
    expect(waitCard()!.dataset.reportWait).toBe("WRITING");
    expect(reports.written).toEqual([]);
  });

  it("without the box, nothing is read again while nothing is written", async () => {
    const runId = crypto.randomUUID();
    let reads = 0;
    reports.load = async () => {
      reads += 1;
      return investigation(runId, "OPEN", [], 1);
    };
    await mountMap(1600, runId);
    const before = reads;
    await advance(60_000);
    await settle(200);
    expect(reads).toBe(before);
  });

  it("on the phone, \"Write my report\" in the pinned bar grows into the strip there; while it is written the bar says so", async () => {
    const runId = crypto.randomUUID();
    // Nothing open is left without a dig: dig-f29's good time, so the bar's job is "Write my report".
    digEverythingOpen(runId);
    reports.load = async () => investigation(runId, "OPEN", [], 1);
    reports.write = async () => {
      reports.load = async () => investigation(runId, "CLOSED", [writing(1, new Date().toISOString())], 1);
      return { kind: "WRITING", reportVersion: 1, waitingForDigs: 0 };
    };
    await mountMap(375, runId);
    const bar = (): HTMLElement => page().querySelector<HTMLElement>(".m4DebPhoneBar")!;
    const barReport = bar().querySelector<HTMLButtonElement>("button.m4DebPhoneReport")!;
    expect(barReport.textContent).toBe(CATALOG["v4.rail.writeReport"]);
    await click(barReport);
    expect(strip()!.closest(".m4Stack")).not.toBeNull();
    expect(strip()!.dataset.reportStrip).toBe("bottom");
    // The bar's own report button steps back while the strip is open; Not yet brings it back, with focus.
    expect(bar().querySelector(".m4DebPhoneReport")).toBeNull();
    await click(buttonNamed(CATALOG["v4.reportStrip.notYet"]!, strip()!));
    expect(document.activeElement).toBe(bar().querySelector(".m4DebPhoneReport"));

    await click(bar().querySelector<HTMLButtonElement>("button.m4DebPhoneReport")!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    expect(reports.written).toEqual([runId]);
    const status = bar().querySelector("[data-bar-status]")!;
    // One line, its parts as sentences (the redesign writes no " · " between words).
    expect(flat(status)).toBe(unDot(`${CATALOG["v4.rail.stepReport"]} · ${CATALOG["v4.state.BEING_WRITTEN"]} · ${word("v4.wait.started", {
      time: clock(Date.parse((await reports.load(runId) as InvestigationReports).versions[0]!.closed_at))
    })}`));
    expect(status.querySelector(".m4WaitDot-PULSE")).not.toBeNull();
    expect(bar().querySelector(".m4DebPhoneDig")).toBeNull();
    // No "Good time to write your report" while it is written.
    expect(page().querySelector(".m4StackGoodTime")).toBeNull();
  });

  it("journey-f14 (OWNER-7): while it is written, the docked tray's button rests too and names the panel's visible reason, said once", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "CLOSED", [writing(1, "2026-11-04T10:00:00.000Z")], 1);
    await mountMap(1600, runId);
    await openPath(PATHS.renew);
    const boxes = [...panel().querySelectorAll<HTMLInputElement>(".m4Sugs input[type=checkbox]")];
    await click(boxes[0]!);
    await click(boxes[1]!);
    // Another path open: the panel's own button no longer digs the picks, so the docked tray carries their button.
    await openPath(PATHS.smr);
    const tray = page().querySelector<HTMLElement>(".m4DebTrayDock")!;
    const trayDig = tray.querySelector<HTMLButtonElement>(".m4DebTrayActions .m4BtnPrimary")!;
    expect(trayDig.getAttribute("aria-disabled")).toBe("true");
    const rest = panel().querySelector<HTMLElement>("[data-dig-rest]")!;
    expect(flat(rest)).toBe(CATALOG["v4.reportWait.digsRest"]);
    // Said once: the tray names the panel's line instead of drawing its own copy.
    expect(trayDig.getAttribute("aria-describedby")).toBe(rest.id);
    expect(tray.querySelector("[data-dig-rest]")).toBeNull();
    await click(trayDig);
    expect(panel().querySelector<HTMLElement>("[data-dig-rest]")!.classList.contains("v4Highlight")).toBe(true);
    await advance(DIG_UNDO_MS + 1_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("journey-f14 on the phone: while it is written, picks keep their greyed button with a visible reason; a whole path keeps \"Choose what to dig ›\"", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "CLOSED", [writing(1, "2026-11-04T10:00:00.000Z")], 1);
    await mountMap(375, runId, "n-renew");
    const bar = (): HTMLElement => page().querySelector<HTMLElement>(".m4DebPhoneBar")!;
    // A whole path (the wave-2 checks, P3): dig-f31's "Choose what to dig ›" still leads to the choices, their greyed
    // buttons and "Add to tray"; nothing there digs, and the report's state is on the waiting card.
    const choose = bar().querySelector<HTMLButtonElement>(".m4DebPhoneChoose")!;
    // The design draws the arrow as an icon: the words are the catalogue's without it.
    expect(flat(choose)).toBe(noArrow(CATALOG["v4.dig.chooseWhat"]!));
    expect(bar().querySelector("[data-bar-status]")).toBeNull();
    expect(waitCard()!.dataset.reportWait).toBe("WRITING");
    expect(page().querySelector("[data-bar-why]")).toBeNull();
    // With a pick, the bar's dig button stays where it is, greyed, with the reason as a visible line right above it.
    await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!);
    const dig = bar().querySelector<HTMLButtonElement>(".m4DebPhoneDig")!;
    expect(dig.getAttribute("aria-disabled")).toBe("true");
    const why = page().querySelector<HTMLElement>("[data-bar-why]")!;
    expect(flat(why)).toBe(CATALOG["v4.reportWait.digsRest"]);
    expect(why.matches(".sr, .srOnly")).toBe(false);
    expect(dig.getAttribute("aria-describedby")).toBe(why.id);
    await click(dig);
    // W2L-5: the press gives the bar's own visible line the highlight (the panel's copy is hidden on screen on a phone).
    expect(page().querySelector<HTMLElement>("[data-bar-why]")!.classList.contains("v4Highlight")).toBe(true);
    await advance(DIG_UNDO_MS + 1_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });
});

describe("Write it pressed while a dig counts down its Undo window", () => {
  /** Every aria-describedby in the panel names a line that is drawn. */
  const describedLinesDrawn = (): void => {
    for (const element of panel().querySelectorAll("[aria-describedby]")) {
      for (const id of element.getAttribute("aria-describedby")!.split(/\s+/u).filter(Boolean)) expect(document.getElementById(id), id).not.toBeNull();
    }
  };

  it("digging rests at once (the press waits for the dig), and the counting dig's button names only a line that is drawn", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 0);
    reports.write = () => new Promise(() => undefined);
    await mountMap(1600, runId);
    await openPath(PATHS.renew);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    expect(page().querySelector(".m4Undo-counting")).not.toBeNull();
    await click(topButton()!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    const dig = panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
    expect(dig.getAttribute("aria-disabled")).toBe("true");
    describedLinesDrawn();
    // Nothing more is sent from a press meanwhile.
    await click(dig);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("picks elsewhere: the docked tray's dig button rests at once too, greyed, naming a line that is drawn", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [], 0);
    reports.write = () => new Promise(() => undefined);
    await mountMap(1600, runId);
    await openPath(PATHS.renew);
    const boxes = [...panel().querySelectorAll<HTMLInputElement>(".m4Sugs input[type=checkbox]")];
    await click(boxes[0]!);
    await click(boxes[1]!);
    // On smr, its whole-path dig starts its Undo window; the picks on renew dock in the tray with their own button.
    await openPath(PATHS.smr);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    const trayDig = (): HTMLButtonElement => page().querySelector<HTMLButtonElement>(".m4DebTrayDock .m4DebTrayActions .m4BtnPrimary")!;
    expect(trayDig().getAttribute("aria-disabled")).toBeNull();
    await click(topButton()!);
    await click(buttonNamed(CATALOG["v4.reportStrip.write"]!, strip()!));
    // The press waits for the counting dig (start.busy): digging rests already.
    expect(trayDig().getAttribute("aria-disabled")).toBe("true");
    const named = trayDig().getAttribute("aria-describedby")!;
    expect(document.getElementById(named)?.textContent).toBe(CATALOG["v4.reportWait.digsRest"]);
    describedLinesDrawn();
    await click(trayDig());
    expect(harness.submit).not.toHaveBeenCalled();
  });
});

describe("report-d2: waiting for the report on the map", () => {
  it("while it waits for a dig: \"Waiting\", the report page's line, the quiet reason, and no time", async () => {
    const runId = crypto.randomUUID();
    // Every open question was dug (dig-f29's good time), so only the wait keeps the good-time note away.
    digEverythingOpen(runId);
    // The owner's answer 23 A (5 Nov; Task 76j's wiring): the map has read its one dig, still running, so the line names it as
    // the report page does.
    const done = harness.digView!;
    let named: string | null = null;
    harness.digView = (link) => {
      named = link.questions[0] ?? null;
      return { ...done(link), state: "RUNNING" };
    };
    reports.load = async () => investigation(runId, "CLOSED", [writing(1, "2026-11-04T10:00:00.000Z", 1)], 1);
    await mountMap(1600, runId);
    const card = waitCard()!;
    expect(card.dataset.reportWait).toBe("WAITING_DIGS");
    expect(flat(card.querySelector("[data-wait-word]"))).toBe(CATALOG["v4.state.WAITING.noTime"]);
    expect(named).not.toBeNull();
    expect(flat(card)).toContain(`Your report starts when your dig on “${named!}” finishes.`);
    expect(flat(card)).toContain(CATALOG["v4.reportWait.digsRest"]);
    expect(card.querySelector("[data-wait-started]")).toBeNull();
    // No "Good time to write your report" while it waits, and no mark on the button.
    expect(page().querySelector(".m4DebRailGoodTime")).toBeNull();
    expect(header().querySelector(".m4DebReportGood")).toBeNull();
    // The owner's answers of 5 Nov (question 2 A): while it waits for a dig, the header's link reads "See my report".
    expect(flat(header().querySelector("a.m4DebReportLink"))).toBe(CATALOG["v4.rail.seeReport"]);
  });

  it("while it waits for a dig the map could not read (its stand-in), the line names no dig: the report page's plain line", async () => {
    const runId = crypto.randomUUID();
    digEverythingOpen(runId);
    harness.digView = () => { throw new Error("made-up failed read"); };
    reports.load = async () => investigation(runId, "CLOSED", [writing(1, "2026-11-04T10:00:00.000Z", 1)], 1);
    await mountMap(1600, runId);
    const card = waitCard()!;
    expect(card.dataset.reportWait).toBe("WAITING_DIGS");
    expect(flat(card)).toContain(CATALOG["v4.investigation.waitingDigs.one"]);
    expect(card.querySelector(".m4DebReportWaitLine [data-ai-generated]")).toBeNull();
  });

  it("opened on a version already being written, with digs and no press here: no start time; 15 minutes on, the report page's line", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "CLOSED", [writing(1, "2026-11-04T08:00:00.000Z")], 2);
    await mountMap(1600, runId);
    const card = waitCard()!;
    expect(card.dataset.reportWait).toBe("WRITING");
    expect(card.querySelector("[data-wait-started]")).toBeNull();
    expect(railWords()).toEqual([CATALOG["v4.state.BEING_WRITTEN"]]);
    expect(card.querySelector("[data-report-slow]")).toBeNull();
    await advance(15 * 60_000 + 100);
    await settle(200);
    const slow = waitCard()!.querySelector("[data-report-slow]")!;
    expect(flat(slow)).toContain(CATALOG["v4.investigation.slow"]);
    expect(buttonNamed(CATALOG["v4.investigation.checkAgain"]!, slow)).toBeTruthy();
  });

  it("a version that could not be written reads \"Didn't finish\", and the button reads \"Write it again\"", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "CLOSED", [failedVersion(1)], 1);
    await mountMap(1600, runId);
    expect(waitCard()!.dataset.reportWait).toBe("FAILED");
    expect(flat(waitCard())).toContain(CATALOG["v4.investigation.failed"]);
    expect(railWords()).toEqual([CATALOG["v4.state.DIDNT_FINISH"]]);
    expect(flat(topButton())).toBe(CATALOG["v4.investigation.writeAgain"]);
    // Digging is open: only a report being written makes it rest.
    await openPath(PATHS.renew);
    expect(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!.getAttribute("aria-disabled")).toBeNull();
  });

  it("a report that stands with nothing reopened: no strip and no good-time note; the button leads to the report", async () => {
    const runId = crypto.randomUUID();
    digEverythingOpen(runId);
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await mountMap(1600, runId);
    expect(topButton()).toBeNull();
    expect(header().querySelector("a.m4DebReportLink")).not.toBeNull();
    // A current report: "Read the report", to the report page (a private debate's is the owner's own).
    const read = header().querySelector<HTMLAnchorElement>("a.m4DebReportLink")!;
    expect(flat(read)).toBe(CATALOG["v4.reportButton.read"]);
    expect(read.getAttribute("href")).toBe(`/v4/debate/${runId}/report`);
    expect(header().querySelector("[data-report-older]")).toBeNull();
    expect(page().querySelector(".m4DebRailGoodTime")).toBeNull();
    expect(waitCard()).toBeNull();
  });
});

describe("the owner's answers of 5 Nov 2026, question 2 A: \"See my report\" until something new can be asked", () => {
  const hold = (): HTMLElement | null => header().querySelector<HTMLElement>("[data-report-hold]");

  it("before the map's first report check answers, the button's place is held with no words; then it shows at once", async () => {
    const runId = crypto.randomUUID();
    let answer: (read: InvestigationReports | null) => void = () => undefined;
    reports.load = () => new Promise((resolve) => { answer = resolve; });
    await mountMap(1600, runId);
    // The place is there (nothing moves when the button comes), with no words, no link and no button, hidden from readers.
    expect(hold()).not.toBeNull();
    expect(hold()!.textContent).toBe("");
    expect(hold()!.getAttribute("aria-hidden")).toBe("true");
    expect(header().querySelector(".m4DebReportLink")).toBeNull();
    expect(flat(header())).not.toContain(CATALOG["v4.public.report.write"]);
    await act(async () => answer(investigation(runId, "CLOSED", [finished(1)], 1)));
    await settle(50);
    expect(hold()).toBeNull();
    expect(flat(header().querySelector("a.m4DebReportLink"))).toBe(CATALOG["v4.reportButton.read"]);
  });

  it("when that first check fails, a \"Write a report\" link to the report page stays", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => null;
    await mountMap(1600, runId);
    expect(hold()).toBeNull();
    const link = header().querySelector<HTMLAnchorElement>("a.m4DebReportLink")!;
    expect(flat(link)).toBe(CATALOG["v4.public.report.write"]);
    expect(link.getAttribute("href")).toBe(`/v4/debate/${runId}/report`);
  });

  it("a dig that reopens the investigation keeps \"Read the report\" while the debate has not changed since the report", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "CLOSED", [finished(1)], 1);
    await mountMap(1600, runId);
    expect(flat(header().querySelector("a.m4DebReportLink"))).toBe(CATALOG["v4.reportButton.read"]);
    // A dig started on this map reopens the investigation (the server's rule), so the versions are read again.
    reports.load = async () => investigation(runId, "OPEN", [finished(1)], 2);
    await openPath(PATHS.renew);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await advance(DIG_UNDO_MS + 100);
    await settle(50);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    // Nothing changed yet: the report still covers the debate, so nothing pushes writing another.
    expect(flat(header().querySelector("a.m4DebReportLink"))).toBe(CATALOG["v4.reportButton.read"]);
    expect(topButton()).toBeNull();
  });

  it("once the debate changed after the report: the line, \"Write a newer one\" (which asks) and \"Read the older report\"", async () => {
    const runId = crypto.randomUUID();
    // Paths changed since report version 1 (the answer's count, as the "older than the map" box reads it): the mock's rewritten first debate.
    const answer = AnswerSchema.parse(seededAnswer(runId, { path_rewrites: PATH_REWRITES[DIG_RUNS.root]! }));
    expect(answer.path_rewrites!.changed_since.since_report_version).toBe(1);
    harness.answer = answer.web === undefined ? answer : { ...answer, web: { ...answer.web, paths: answer.web.paths.map((path) => ({ ...path,
      other_pages: path.other_pages.filter((other) => other.researched?.state !== "READING") })) } };
    reports.load = async () => investigation(runId, "OPEN", [finished(1)], 2);
    await mountMap(1600, runId);
    // The head keeps only its button; the sentence and the way to the older report sit under the head, where they can wrap.
    expect(flat(topButton())).toBe(CATALOG["v4.reportButton.writeNewer"]);
    expect(page().querySelector(".mp-head [data-report-older]")).toBeNull();
    expect(flat(page().querySelector(".mp-head"))).not.toContain(CATALOG["v4.reportButton.older"]);
    const older = page().querySelector<HTMLElement>("[data-report-older]")!;
    expect(older.previousElementSibling?.classList.contains("mp-head")).toBe(true);
    expect(older.textContent).toContain(CATALOG["v4.reportButton.older"]);
    const read = older.querySelector<HTMLAnchorElement>("a[data-report-read]")!;
    expect(flat(read)).toBe(CATALOG["v4.reportButton.readOlder"]);
    expect(read.getAttribute("href")).toBe(`/v4/debate/${runId}/report`);
    // "Write a newer one" opens the same short strip "Write a report" does.
    await click(topButton()!);
    expect(strip()).not.toBeNull();
  });

  it("a public debate's investigation never closes, yet its current report offers only the reading", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "OPEN", [finished(1)], 0, { public_debate: true });
    await mountMap(1600, runId);
    expect(topButton()).toBeNull();
    expect(flat(header().querySelector("a.m4DebReportLink"))).toBe(CATALOG["v4.reportButton.read"]);
  });

  it("after a version that did not finish it keeps \"Write it again\" (unchanged)", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, "CLOSED", [finished(1), failedVersion(2)], 1);
    await mountMap(1600, runId);
    expect(flat(topButton())).toBe(CATALOG["v4.investigation.writeAgain"]);
    expect(flat(header())).not.toContain(CATALOG["v4.rail.seeReport"]);
  });
});

describe("report-f15: on Free, the report will be public too", () => {
  it("says so before writing when the question is public, and not when its check kept it private", async () => {
    harness.planTier = "free";
    const runId = crypto.randomUUID();
    reports.published = true;
    reports.load = async () => investigation(runId, "OPEN", [], 0);
    await mountMap(1600, runId);
    expect(reports.visibilityReads).toEqual([runId]);
    await click(topButton()!);
    expect(flat(strip()!.querySelector("[data-report-public]"))).toBe(CATALOG["v4.report.publicToo"]);
    expect(strip()!.getAttribute("aria-describedby")).toContain("public");

    await unmountMap();
    const kept = crypto.randomUUID();
    reports.published = false;
    reports.load = async () => investigation(kept, "OPEN", [], 0);
    await mountMap(1600, kept);
    await click(topButton()!);
    expect(strip()!.querySelector("[data-report-public]")).toBeNull();
  });

  it("a paid question never reads its visibility for the strip", async () => {
    const runId = crypto.randomUUID();
    reports.published = true;
    reports.load = async () => investigation(runId, "OPEN", [], 0);
    await mountMap(1600, runId);
    await click(topButton()!);
    expect(reports.visibilityReads).toEqual([]);
    expect(strip()!.querySelector("[data-report-public]")).toBeNull();
  });
});
