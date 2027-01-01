// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
// Types only from money.ts: a value import here would load its mock before the harness (the page would then get the real module).
import type { StoppedContinueOutcome } from "../../apps/ui/lib/v4/money.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { addDig, addDigs, DIG_UNDO_MS, readDigUndo, resetDigUndo, sendHeldDig, type AddDigInput, type DigUndoResult } from "../../apps/ui/lib/v4/digUndo.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { closeSignInAgain, onSignInAgain, readSignInAgain, signInAgainCannotShow } from "../../apps/ui/lib/signInAgain.js";
import { START_UNDO_MS } from "../../apps/ui/lib/v4/startUndo.js";
import type { DigView, PendingDig } from "../../apps/ui/lib/v4/types.js";
import type { RunProjection } from "../../packages/contract/src/index.js";
import { openPageOf, type OpenPage } from "../support/open-page-of.js";
import { advance, branch, buttonNamed, CATALOG, click, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, seededStory, settle,
  unmountMap } from "./v4-debate-harness.js";

const stopped = vi.hoisted(() => ({ press: undefined as unknown as Mock<(runId: string) => Promise<StoppedContinueOutcome>> }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
// No brief is offered, so "Dig here" starts the dig at once.
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));
vi.mock("@/lib/v4/money", async (original) => ({
  ...(await import("./v4-debate-harness.js")).moneyMock(await original()),
  continueStopped: (runId: string) => stopped.press(runId)
}));

/*
 * A dig, a failed dig tried again and "Continue where it stopped" wait five seconds for their Undo. They go only as whoever pressed them: when
 * somebody else pressed on Ana's open page and Ana signs in meanwhile, nothing leaves as hers, and the page says so. What she pressed herself
 * goes on, also after her session was renewed. The page's own code runs; its reads and what it sends are stand-ins, and every word is made up.
 */
const NOT_STARTED = "Cancelled. Your dig did not start.";
const STOP = "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED";
let here: OpenPage;
let windows = 0;
let stopCounting: () => void = () => undefined;
const note = (): string => page().querySelector(".m4Undo")?.textContent ?? "";
const digHere = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
const undoRunsOut = async (): Promise<void> => { await advance(DIG_UNDO_MS + 100); await settle(10); };

beforeEach(async () => {
  vi.useFakeTimers();
  resetHarness();
  resetDigUndo();
  stopped.press = vi.fn(async (_runId: string): Promise<StoppedContinueOutcome> => ({ kind: "CONTINUING" }));
  here = await openPageOf("ana", "/debates/x", act);
  windows = 0;
  let open = false;
  stopCounting = onSignInAgain(() => {
    if (readSignInAgain() !== null && !open) windows += 1;
    open = readSignInAgain() !== null;
  });
});
afterEach(async () => {
  await unmountMap();
  stopCounting();
  here.close();
  resetDigUndo();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A map with one failed dig, which its own page says can continue. */
async function failedDigOpen(): Promise<void> {
  const runId = crypto.randomUUID();
  const map = buildV4Map({ runId, answer: seededAnswer(runId), story: seededStory() });
  const questionLine = digQuestion({ kind: "path", path: map.paths.find((path) => path.id === "n-mix")! }, seededAnswer(runId).question_line, CATALOG, "en");
  harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places: ["path:n-mix"], mode: "thorough", created_at: "2026-11-07T10:05:00.000Z" }] };
  harness.digView = (link): DigView => ({ link, state: "FAILED", headline: null, counts: null, terminalReason: STOP, questionLine, continuable: true });
  await mountMap(1600, runId);
  await click(branch(PATHS.mix).querySelector<HTMLButtonElement>(".m4MapDig")!);
}
async function stoppedDebateOpen(): Promise<void> {
  const runId = crypto.randomUUID();
  harness.run = { run_ref: runId, question_line: "Should Brightwater ban cars on Sundays?", state: "FAILED", terminal_reason: STOP, hold_until: null,
    quota_used: "SOME", continuable: true } as unknown as RunProjection;
  await mountMap(1600, runId);
}
type Place = Readonly<{ name: string; open: () => Promise<void>; button: () => HTMLButtonElement; sent: () => Mock; said: string | null }>;
const PLACES: readonly Place[] = [
  { name: "a dig from the map", open: async () => { await mountMap(); await openPath(PATHS.mix); }, button: digHere, sent: () => harness.submit as unknown as Mock, said: NOT_STARTED },
  { name: "a failed dig tried again", open: failedDigOpen, button: () => buttonNamed(CATALOG["v4.digFailed.retry"]!, panel()), sent: () => stopped.press, said: NOT_STARTED },
  { name: "Continue where it stopped", open: stoppedDebateOpen, button: () => buttonNamed(CATALOG["v4.failed.continue"]!), sent: () => stopped.press, said: null }
];

describe.each(PLACES)("$name", ({ open, button, sent, said }) => {
  it("Bogdan pressed and Ana is there when the Undo ends: nothing is sent as her, the page says so, and her own press then goes", async () => {
    await open();
    await here.signsIn("bogdan");
    await click(button());
    await advance(1_000);
    await here.signsIn("ana");
    await undoRunsOut();
    expect(sent()).not.toHaveBeenCalled();
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN", purpose: said === null ? "REQUEST" : "DIG" });
    await act(async () => { closeSignInAgain(); });
    await settle(10);
    expect(sent()).not.toHaveBeenCalled();
    if (said !== null) expect(note()).toContain(said);
    await advance(10);
    await click(button());
    await undoRunsOut();
    expect(sent()).toHaveBeenCalledTimes(1);
    expect(windows).toBe(1);
  });

  it("Bogdan pressed and nobody is there when it ends: the dialog promises nothing, and Ana's sign-in sends nothing", async () => {
    await open();
    await here.signsIn("bogdan");
    await click(button());
    await here.signsIn(null);
    await undoRunsOut();
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", goesOn: false });
    await here.signsIn("ana");
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
    expect(sent()).not.toHaveBeenCalled();
  });

  it("the dialog cannot be shown: nothing is sent as her all the same", async () => {
    await open();
    await here.signsIn("bogdan");
    await click(button());
    await here.signsIn("ana");
    await undoRunsOut();
    await act(async () => { signInAgainCannotShow(); });
    await settle(10);
    expect(sent()).not.toHaveBeenCalled();
    if (said !== null) expect(note()).toContain(said);
  });

  it.each([["the same session", false], ["her session was renewed meanwhile", true]])("Ana pressed it herself (%s): it goes, once, and nothing is asked", async (_how, renewed) => {
    await open();
    await click(button());
    await advance(1_000);
    if (renewed) await here.signsIn("ana");
    await undoRunsOut();
    expect(sent()).toHaveBeenCalledTimes(1);
    expect(windows).toBe(0);
  });
});

it("the consent is still read when Ana signs in over Bogdan's press: no Undo window starts for it", async () => {
  let agree: (yes: boolean) => void = () => undefined;
  await mountMap();
  await openPath(PATHS.mix);
  harness.ensureConsent = vi.fn(() => new Promise<boolean>((resolve) => { agree = resolve; }));
  await here.signsIn("bogdan");
  await click(digHere());
  await here.signsIn("ana");
  await act(async () => { agree(true); });
  await settle(10);
  expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
  expect(readDigUndo()).toEqual([]);
  await undoRunsOut();
  expect(harness.submit).not.toHaveBeenCalled();
});

describe("in the site's line of digs", () => {
  const RUN = "11111111-1111-4111-8111-111111111111";
  const map = buildV4Map({ runId: RUN, answer: seededAnswer(RUN), story: seededStory() });
  /** A dig of one path. What it is sent with is noted; told that it is not theirs, it says that it did not start, as the pages' own do. */
  const dig = (at: number, went: PendingDig[], more: Partial<AddDigInput> = {}): AddDigInput => ({ parentRunId: RUN, runIds: [RUN], sharePercent: null, showMode: true,
    failedLine: "", dig: { target: { kind: "path", path: map.paths[at]! }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS },
    send: async (one): Promise<DigUndoResult> => { went.push(one); return one.notTheirs === true ? { kind: "REFUSED", message: NOT_STARTED } : { kind: "STARTED", childRunId: RUN, startedAt: "" }; }, ...more });
  const wait = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  it("three digs of one press: none goes, and the person is told once", async () => {
    const went: PendingDig[] = [];
    await here.signsIn("bogdan");
    const slowly = async (one: PendingDig): Promise<DigUndoResult> => {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      went.push(one);
      return { kind: "REFUSED", message: NOT_STARTED };
    };
    addDigs([0, 1, 2].map((at) => dig(at, went, { send: slowly })), Date.now() + DIG_UNDO_MS);
    await here.signsIn("ana");
    await wait(DIG_UNDO_MS);
    expect(went).toEqual([]);
    await act(async () => { closeSignInAgain(); });
    await wait(100);
    expect(went.map((one) => one.notTheirs)).toEqual([true, true, true]);
    expect(readDigUndo().map((entry) => entry.result)).toEqual(Array(3).fill({ kind: "REFUSED", message: NOT_STARTED }));
    expect(windows).toBe(1);
  });

  it("what a dig waits for before it goes is not asked for as somebody else", async () => {
    const before = vi.fn(async () => undefined);
    await here.signsIn("bogdan");
    addDig(dig(0, [], { before }));
    await here.signsIn("ana");
    await wait(DIG_UNDO_MS);
    expect(before).not.toHaveBeenCalled();
  });

  it("she signs in while the dig waits for its words: it is not sent", async () => {
    const went: PendingDig[] = [];
    let words: () => void = () => undefined;
    await here.signsIn("bogdan");
    addDig(dig(0, went, { before: () => new Promise<void>((resolve) => { words = resolve; }) }));
    await wait(DIG_UNDO_MS);
    await here.signsIn("ana");
    await act(async () => { words(); });
    await wait(10);
    expect(went).toEqual([]);
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
  });

  it("a dig held for the one-company notice and pressed on by Ana is hers, whoever pressed it first", async () => {
    const went: PendingDig[] = [];
    const oneCompany = {} as PendingDig["oneCompany"];
    await here.signsIn("bogdan");
    const id = addDig(dig(0, went, { send: async (one) => { went.push(one); return went.length === 1 ? { kind: "REFUSED", message: "", oneCompany: oneCompany! } : { kind: "STARTED", childRunId: RUN, startedAt: "" }; } }));
    await wait(DIG_UNDO_MS);
    expect(went).toHaveLength(1);
    await here.signsIn("ana");
    await act(async () => { sendHeldDig(id, "START"); });
    await wait(10);
    expect(went).toHaveLength(2);
    expect(went[1]!.notTheirs).toBeUndefined();
    expect(windows).toBe(0);
  });
});

it("the two Undo windows are the site's own", () => { expect([DIG_UNDO_MS, START_UNDO_MS]).toEqual([5_000, 5_000]); });
