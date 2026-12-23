// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunProjection } from "../../packages/contract/src/index.js";
import type { CancelWaitingOutcome } from "../../apps/ui/lib/v4/cancelWaiting.js";
import { advance, branch, buttonsNamed, CATALOG, click, harness, mountMap, page, PATHS, resetHarness, seededAnswer, seededStory, settle, text, unmountMap } from "./v4-debate-harness.js";

/*
 * "Cancel" on a debate or a dig that waits for its turn: on its own page and on the dig's place on the map. What the page says afterwards is
 * what the server said: taken back (and whether the question is kept), or, when it had started a moment before, the running debate itself.
 */
const cancel = vi.hoisted(() => ({ presses: [] as string[], answer: (async () => ({ kind: "FAILED" })) as (runId: string) => Promise<unknown> }));
vi.mock("@/lib/v4/cancelWaiting", async (original) => ({ ...await original<Record<string, unknown>>(),
  cancelWaiting: (runId: string) => { cancel.presses.push(runId); return cancel.answer(runId); } }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

const Q = "Should Romania build new nuclear plants?";
const TAKEN_BACK = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";
const read = (runId: string, state: string, terminal_reason: string | null = null): RunProjection =>
  ({ run_ref: runId, question_line: Q, state, terminal_reason, hold_until: null, ...(state === "WAITING" ? { waits_until: "2030-01-01T00:00:00.000Z" } : {}) }) as unknown as RunProjection;
const cancelButtons = (): HTMLButtonElement[] => buttonsNamed(CATALOG["v4.wait.cancel"]!);
const answers = (outcome: CancelWaitingOutcome, then?: () => void): void => { cancel.answer = async () => { then?.(); return outcome; }; };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  resetHarness();
  cancel.presses = [];
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("a waiting debate's own page", () => {
  it("offers Cancel only while it waits", async () => {
    const runId = crypto.randomUUID();
    harness.run = read(runId, "WAITING");
    await mountMap(1600, runId);
    expect(cancelButtons()).toHaveLength(1);
    harness.run = read(runId, "RUNNING");
    await advance(5_000);
    await settle();
    expect(cancelButtons()).toEqual([]);
  });

  it.each([[true, "v4.wait.cancelledKept"], [false, "v4.start.undo.done"]] as const)("taken back (question kept: %s): the sentence, focused, and nothing about a failure", async (questionKept, key) => {
    const runId = crypto.randomUUID();
    harness.run = read(runId, "WAITING");
    await mountMap(1600, runId);
    answers({ kind: "CANCELLED", questionKept }, () => { harness.run = read(runId, "FAILED", TAKEN_BACK); });
    await click(cancelButtons()[0]!);
    await settle();
    expect(cancel.presses).toEqual([runId]);
    const title = page().querySelector<HTMLElement>("[data-taken-back] h1")!;
    expect(title.textContent).toBe(CATALOG[key]);
    expect(document.activeElement).toBe(title);
    expect(text()).toContain(Q);
    for (const said of ["v4.debate.failedTitle", "v4.failed.continue", "v4.debate.askAgainNoteQuestion"]) expect(text()).not.toContain(CATALOG[said]!);
    // A kept question is started from "Not started yet"; "Ask this again" would read it a second time.
    const links = [...page().querySelectorAll("[data-taken-back] a")].map((link) => link.textContent);
    expect(links).toEqual(questionKept ? [CATALOG["v4.debate.askNew"]] : [CATALOG["v4.debate.askAgain"], CATALOG["v4.debate.askNew"]]);
  });

  it("opened later: the debate did not start, and no claim about the question", async () => {
    const runId = crypto.randomUUID();
    harness.run = read(runId, "FAILED", TAKEN_BACK);
    await mountMap(1600, runId);
    expect(page().querySelector("[data-taken-back] h1")!.textContent).toBe(CATALOG["v4.start.undo.done"]);
    expect(text()).not.toContain(CATALOG["v4.wait.cancelledKept"]!);
  });

  it("it had started a moment before: the page shows it running, never a word about a cancel", async () => {
    const runId = crypto.randomUUID();
    harness.run = read(runId, "WAITING");
    await mountMap(1600, runId);
    answers({ kind: "NOT_WAITING" }, () => { harness.run = read(runId, "RUNNING"); });
    await click(cancelButtons()[0]!);
    await settle();
    expect(cancelButtons()).toEqual([]);
    expect(text()).toContain(CATALOG["v4.state.LOOKING"]!);
    expect(page().querySelector("[data-taken-back]")).toBeNull();
  });

  it("no clear answer: it is said, the debate still reads as waiting, and Cancel can be pressed again; a second press while the first is on its way sends nothing", async () => {
    const runId = crypto.randomUUID();
    harness.run = read(runId, "WAITING");
    await mountMap(1600, runId);
    let let_go!: (outcome: CancelWaitingOutcome) => void;
    cancel.answer = () => new Promise((resolve) => { let_go = resolve; });
    await click(cancelButtons()[0]!);
    expect(cancelButtons()[0]!.getAttribute("aria-busy")).toBe("true");
    await click(cancelButtons()[0]!);
    expect(cancel.presses).toEqual([runId]);
    await act(async () => let_go({ kind: "FAILED" }));
    await settle();
    expect(page().querySelector("[data-wait-cancel] [role=status]")!.textContent).toBe(CATALOG["v4.makePublic.stopFailed"]);
    await click(cancelButtons()[0]!);
    expect(cancel.presses).toEqual([runId, runId]);
  });
});

describe("a waiting dig, on its place of the person's own map", () => {
  const DIG = "d9000000-0000-4000-8000-000000000031";
  const openDig = async (): Promise<void> => { await click(branch(PATHS.smr).querySelector<HTMLElement>(".m4MapDig")!); };
  async function openWaitingDig(): Promise<string> {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId);
    harness.story = seededStory();
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: DIG, places: ["path:n-smr"], mode: "quick", created_at: "2026-10-31T10:00:00.000Z" }] };
    harness.digView = (link) => ({ link, state: "WAITING", headline: null, counts: null });
    await mountMap(1600, runId);
    await openDig();
    return runId;
  }

  it("Cancel names the dig's own run; the place is free again and says the dig did not start", async () => {
    await openWaitingDig();
    expect(cancelButtons()).toHaveLength(1);
    answers({ kind: "CANCELLED", questionKept: false }, () => {
      harness.digView = (link) => ({ link, state: "FAILED", headline: null, counts: null, terminalReason: TAKEN_BACK });
    });
    await click(cancelButtons()[0]!);
    await settle();
    expect(cancel.presses).toEqual([DIG]);
    expect(page().querySelector("[data-dig-taken-back]")!.textContent).toBe(CATALOG["v4.undo.cancelled"]);
    expect(cancelButtons()).toEqual([]);
    expect(text()).not.toContain(CATALOG["v4.panel.digFailed"] ?? "never drawn");
  });

  it("a dig that runs has no Cancel here", async () => {
    await openWaitingDig();
    await unmountMap();
    const runId = crypto.randomUUID();
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: DIG, places: ["path:n-smr"], mode: "quick", created_at: "2026-10-31T10:00:00.000Z" }] };
    harness.answer = seededAnswer(runId);
    harness.digView = (link) => ({ link, state: "RUNNING", headline: null, counts: null });
    await mountMap(1600, runId);
    await openDig();
    expect(cancelButtons()).toEqual([]);
  });

  it("the dig's own page: the dig did not start, with the way back to its map", async () => {
    const parent = crypto.randomUUID();
    harness.records = { parent: { parent_run_id: parent, child_run_id: DIG, places: ["path:n-smr"], mode: "quick", created_at: "2026-10-31T10:00:00.000Z" }, children: [] };
    harness.run = read(DIG, "FAILED", TAKEN_BACK);
    await mountMap(1600, DIG);
    expect(page().querySelector("[data-taken-back] h1")!.textContent).toBe(CATALOG["v4.undo.cancelled"]);
    expect([...page().querySelectorAll<HTMLAnchorElement>("[data-taken-back] a")].some((link) => link.getAttribute("href")?.includes(parent))).toBe(true);
  });
});
