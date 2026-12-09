// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQuotaBeat, useQuotaRefresh } from "../../apps/ui/lib/v4/quotaPulse.js";
import { handOffStart } from "../../apps/ui/lib/v4/startHandOff.js";
import { RunProjectionSchema, type RunProjection, type RunQuotaExpected } from "../../packages/contract/src/index.js";
import { advance, CATALOG, harness, mountMap, page, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * One honest figure for what a debate takes, on the debate page. While it runs: "Used so far: …% of your month, of about …% expected."
 * with a small bar, from the run read the page already makes every 5 seconds (no read of its own), taken at a calm pace (every 30 seconds
 * at most), the header's quota circle reading again at those same moments when the figure moved, and nothing once the run ends. Past the
 * expected high figure the line stays truthful. A first estimate says its range. After: what its own work used and what was expected, and
 * what the report added. A team-funded person, a debate asked before the figure was stored and a failed debate see today's page. All
 * figures are made up.
 */

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const live = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-live-share]");
const bar = (): string => live()!.querySelector<HTMLElement>(".m4LiveBar i")!.style.width;
const finished = (): string => flat(page().querySelector("[data-run-share]"));

const MEASURED: RunQuotaExpected = Object.freeze({ basis: "MEASURED", month_permille: 30, month_low_permille: 24, month_high_permille: 40 });
const FIRST: RunQuotaExpected = Object.freeze({ basis: "FIRST", month_permille: 30, month_low_permille: 20, month_high_permille: 45 });

function running(runId: string, extra: Partial<RunProjection> = {}): RunProjection {
  return RunProjectionSchema.parse({ run_ref: runId, question_line: "Should the town open its pool in winter?", state: "RUNNING",
    terminal_reason: null, hold_until: null, path_progress: [], ...extra });
}

/** The header's quota circle stands in here as anything that reads again at a quota moment: how many moments it heard. */
let beatRoot: Root | null = null;
let beatHost: HTMLDivElement | null = null;
/** The header's circle reads on each quota moment and when the tab is shown again (useQuotaRefresh): how many reads it made. */
let circleReads = 0;
function Beat() {
  useQuotaRefresh(() => {
    circleReads += 1;
  });
  return <span data-beat={String(useQuotaBeat())} />;
}
/** The tab hidden or shown again, as the browser says it. */
async function tabShown(shown: boolean): Promise<void> {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (shown ? "visible" : "hidden") });
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
async function mountBeat(): Promise<void> {
  beatHost = document.createElement("div");
  document.body.append(beatHost);
  beatRoot = createRoot(beatHost);
  await act(async () => beatRoot?.render(<Beat />));
}
const beat = (): number => Number(beatHost!.querySelector("[data-beat]")!.getAttribute("data-beat"));

beforeEach(async () => {
  vi.useFakeTimers();
  resetHarness();
  circleReads = 0;
  await mountBeat();
});

afterEach(async () => {
  await unmountMap();
  await act(async () => beatRoot?.unmount());
  beatHost?.remove();
  beatRoot = null;
  beatHost = null;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  vi.useRealTimers();
});

describe("while a debate runs: the live line beside what was expected", () => {
  it("below what was expected: what was used so far, of about the expected figure, with its bar of the expected high figure", async () => {
    const runId = crypto.randomUUID();
    harness.run = running(runId, { quota_so_far_basis_points: 120, quota_expected: MEASURED });
    await mountMap(1600, runId);
    expect(flat(live())).toBe(word("v4.share.live.about", { used: "1.2", expected: "3.0" }));
    expect(flat(live())).toBe("Used so far: 1.2% of your month, of about 3.0% expected.");
    expect(live()!.getAttribute("data-live-share")).toBe("within");
    expect(bar()).toBe("30%");
    // The bar is the sentence drawn: screen readers hear the sentence once.
    expect(live()!.querySelector(".m4LiveBar")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("before any path exists (a run read with no paths), under the waiting card too", async () => {
    const runId = crypto.randomUUID();
    harness.run = RunProjectionSchema.parse({ run_ref: runId, question_line: "Should the town open its pool in winter?", state: "RUNNING",
      terminal_reason: null, hold_until: null, quota_so_far_basis_points: 120, quota_expected: MEASURED });
    await mountMap(1600, runId);
    expect(page().querySelector("[data-wait-block]")).not.toBeNull();
    expect(flat(live())).toBe("Used so far: 1.2% of your month, of about 3.0% expected.");
  });

  it("at what was expected, and a first estimate's range", async () => {
    const at = crypto.randomUUID();
    harness.run = running(at, { quota_so_far_basis_points: 300, quota_expected: MEASURED });
    await mountMap(1600, at);
    expect(flat(live())).toBe("Used so far: 3.0% of your month, of about 3.0% expected.");
    await unmountMap();
    const first = crypto.randomUUID();
    harness.run = running(first, { quota_so_far_basis_points: 120, quota_expected: FIRST });
    await mountMap(1600, first);
    expect(flat(live())).toBe("Used so far: 1.2% of your month, of between 2.0% and 4.5% expected.");
  });

  it("past the expected high figure the line stays truthful, its bar full; a first estimate says its range", async () => {
    const over = crypto.randomUUID();
    harness.run = running(over, { quota_so_far_basis_points: 510, quota_expected: MEASURED });
    await mountMap(1600, over);
    expect(flat(live())).toBe("Used so far: 5.1% of your month. This debate is taking more than the about 3.0% we expected.");
    expect(live()!.getAttribute("data-live-share")).toBe("over");
    expect(bar()).toBe("100%");
    await unmountMap();
    const first = crypto.randomUUID();
    harness.run = running(first, { quota_so_far_basis_points: 510, quota_expected: FIRST });
    await mountMap(1600, first);
    expect(flat(live())).toBe("Used so far: 5.1% of your month. This debate is taking more than the 2.0% to 4.5% we expected.");
  });

  it("a use under 0.1% says so, as the finished line does", async () => {
    const runId = crypto.randomUUID();
    harness.run = running(runId, { quota_so_far_basis_points: 4, quota_expected: MEASURED });
    await mountMap(1600, runId);
    expect(flat(live())).toBe("Used so far: less than 0.1% of your month, of about 3.0% expected.");
  });

  it("a team-funded person and a debate asked before the figure was stored see nothing new", async () => {
    const funded = crypto.randomUUID();
    // A team-funded run's read carries neither figure.
    harness.run = running(funded);
    await mountMap(1600, funded);
    expect(page().querySelector("[data-wait-block]")).not.toBeNull();
    expect(live()).toBeNull();
    await unmountMap();
    const older = crypto.randomUUID();
    harness.run = running(older, { quota_so_far_basis_points: 120 });
    await mountMap(1600, older);
    expect(live()).toBeNull();
  });

  it("until the run read carries the stored figure, the ask's own answer gives it, never a fresh room read", async () => {
    const runId = crypto.randomUUID();
    handOffStart({ runId, questionLine: "Should the town open its pool in winter?", paths: [], level: null, at: Date.now(), expected: FIRST });
    harness.run = running(runId, { quota_so_far_basis_points: 120 });
    await mountMap(1600, runId);
    expect(flat(live())).toBe("Used so far: 1.2% of your month, of between 2.0% and 4.5% expected.");
  });

  it("rides on the page's own run read, takes a new figure at a calm pace, the header's circle reading again at those moments; stops when it ends", async () => {
    const runId = crypto.randomUUID();
    harness.run = running(runId, { quota_so_far_basis_points: 120, quota_expected: MEASURED });
    await mountMap(1600, runId);
    const firstReads = harness.loadV4Reads;
    const heard = beat();
    expect(flat(live())).toContain("1.2%");
    // The next run read (5 seconds) carries more: the line keeps its figure until its calm pace allows a new one, and asks nothing itself.
    harness.run = running(runId, { quota_so_far_basis_points: 180, quota_expected: MEASURED });
    await advance(5_000);
    await settle();
    expect(harness.loadV4Reads).toBe(firstReads + 1);
    expect(flat(live())).toContain("1.2%");
    expect(beat()).toBe(heard);
    // Thirty seconds after its first figure, the run read then made gives the new one, and the circle reads again at that moment.
    await advance(25_000);
    await settle();
    expect(flat(live())).toBe("Used so far: 1.8% of your month, of about 3.0% expected.");
    expect(beat()).toBe(heard + 1);
    expect(harness.loadV4Reads).toBe(firstReads + 6);
    // Nothing moved: no new moment, however long it runs.
    await advance(60_000);
    await settle();
    expect(beat()).toBe(heard + 1);
    // It ends: the line goes, and the page reads nothing more for it.
    harness.run = null;
    await advance(5_000);
    await settle();
    expect(live()).toBeNull();
    const done = harness.loadV4Reads;
    await advance(120_000);
    await settle();
    expect(harness.loadV4Reads).toBe(done);
    expect(live()).toBeNull();
  });

  it("in a hidden tab the line keeps moving but no quota moment is sent; shown again, the circle catches up with one read", async () => {
    const runId = crypto.randomUUID();
    harness.run = running(runId, { quota_so_far_basis_points: 120, quota_expected: MEASURED });
    await mountMap(1600, runId);
    const heard = beat();
    await tabShown(false);
    const readsWhenHidden = circleReads;
    harness.run = running(runId, { quota_so_far_basis_points: 180, quota_expected: MEASURED });
    await advance(30_000);
    await settle();
    harness.run = running(runId, { quota_so_far_basis_points: 240, quota_expected: MEASURED });
    await advance(30_000);
    await settle();
    // The line took the new figures from the page's own run read, and nobody was asked to read usage while no one saw it.
    expect(flat(live())).toBe("Used so far: 2.4% of your month, of about 3.0% expected.");
    expect(beat()).toBe(heard);
    expect(circleReads).toBe(readsWhenHidden);
    // Shown again: the circle reads once (its own read on the tab's return), and no extra moment is sent for what passed meanwhile.
    await tabShown(true);
    await settle();
    expect(circleReads).toBe(readsWhenHidden + 1);
    expect(beat()).toBe(heard);
  });

  it("a failed debate keeps today's sentences, with no live line", async () => {
    const runId = crypto.randomUUID();
    harness.run = RunProjectionSchema.parse({ run_ref: runId, question_line: "Should the town open its pool in winter?", state: "FAILED",
      terminal_reason: "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", hold_until: null, quota_used: "SOME" });
    await mountMap(1600, runId);
    expect(flat(page())).toContain(CATALOG["v4.debate.failedSomeTaken"]);
    expect(live()).toBeNull();
    expect(page().querySelector("[data-run-share]")).toBeNull();
  });
});

describe("after: what it used, and what was expected", () => {
  it("its own work beside the expected figure, and what the report added, so the two figures add up to the whole", async () => {
    harness.runShare = { basisPoints: 400, ownWorkBasisPoints: 290, expected: MEASURED };
    await mountMap(1600, crypto.randomUUID());
    expect(finished()).toBe("This debate used 2.9% of your month's quota. We expected about 3.0%. The report used a further 1.1%.");
  });

  it("a first estimate says its range; with no report, nothing more", async () => {
    harness.runShare = { basisPoints: 290, ownWorkBasisPoints: 290, expected: FIRST };
    await mountMap(1600, crypto.randomUUID());
    expect(finished()).toBe("This debate used 2.9% of your month's quota. We expected between 2.0% and 4.5%.");
  });

  it("a report that added less than 0.1% says so", async () => {
    harness.runShare = { basisPoints: 295, ownWorkBasisPoints: 290, expected: MEASURED };
    await mountMap(1600, crypto.randomUUID());
    expect(finished()).toBe("This debate used 2.9% of your month's quota. We expected about 3.0%. The report added less than 0.1%.");
  });

  it("a debate asked before the figure was stored keeps today's line; a team-funded person sees none", async () => {
    harness.runShare = { basisPoints: 320, ownWorkBasisPoints: null, expected: null };
    await mountMap(1600, crypto.randomUUID());
    expect(finished()).toBe("This debate used 3.2% of your month's quota.");
    await unmountMap();
    harness.runShare = { basisPoints: null, ownWorkBasisPoints: null, expected: null };
    await mountMap(1600, crypto.randomUUID());
    expect(page().querySelector("[data-run-share]")).toBeNull();
    expect(live()).toBeNull();
  });
});
