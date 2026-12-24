// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContractHttpError, QUESTION_NOT_STARTED, START_PATHS_STALE, StartPathsSchema, startListNosOfMenu, type PurposeAnswer, type StartCheckEvent, type StartCheckRequest,
  type StartCombineRequest, type StartCombineResponse, type StartFitRequest, type StartFitResponse, type StartListsEvent, type StartListsRequest,
  type StartMergeRequest, type StartMergeResponse, type StartMenu, type StartMenuViewpoint, type StartStepRoom
} from "@debateai/contract";

/*
 * V4 start step, Task 70 (chat-start-waits-for-paths, read-d6, read-d2, choose-d2, read-d4, choose-d1, choose-f10, choose-f11,
 * choose-f3, choose-f22, ask-f7, owner answers Q8 and Q10): the start card's hook. One lists post for the line read at Next;
 * the check, the progress the dots draw, the lists as they come, one merge at the cut with the answers as they are then; a
 * Start that waits for the paths (greyed until READY or NONE, and while the plan holds more paths than the room's widest)
 * and never hangs (the page gives up after 215 s); one line for why the list is missing; the language offer; no lifetime on
 * the suggestions. Only the server is stood in: each call is held until the test answers it.
 * Task 71 (read-d2, choose-d2, choose-f4, owner answer Q8, ask-f13, read-f1): late lists merge in as new ideas, unticked, one
 * late merge at a time; linking asks no AI: "Write the joined path" makes one combine call, and Start one for each linked path
 * without words, answered from the page's memory the next time the same paths are linked; the person's own words are never
 * replaced but at their own press; the own-path fit; a stale reading starts nothing new and is read again on Back, then Next;
 * "Use my words instead" reads the person's own words fresh; `shaped` for the page's leave rule.
 * Intent first (plan 2026-12-21, Task 7; owner: "the paths are not waiting for the clarifying questions"): Next posts only the
 * check; its signed check leaves the reading CHECKED, with nothing more asked, and `requestLists()` ("Show me the paths") posts the
 * lists with the question box as it stands then (`box`), frozen into `listsFor`: the merges read those answers, and a later change
 * of the box asks nothing. The language choice posts the check again, never the lists; a lists call refused START_PATHS_STALE asks
 * the same check again and the lists once more.
 */
type CheckCall = { input: StartCheckRequest; onEvent: (event: StartCheckEvent) => void; signal: AbortSignal; end: () => void; fail: (error: unknown) => void };
type ListsCall = { input: StartListsRequest; onEvent: (event: StartListsEvent) => void; signal: AbortSignal; end: () => void; fail: (error: unknown) => void };
type MergeCall = { input: StartMergeRequest; signal: AbortSignal | undefined; answer: (response: StartMergeResponse) => void; fail: (error: unknown) => void };
type CombineCall = { input: StartCombineRequest; signal: AbortSignal | undefined; answer: (response: StartCombineResponse) => void; fail: (error: unknown) => void };
type FitCall = { input: StartFitRequest; answer: (response: StartFitResponse) => void; fail: (error: unknown) => void };

const server = vi.hoisted(() => ({
  checks: [] as CheckCall[],
  lists: [] as ListsCall[],
  merges: [] as MergeCall[],
  combines: [] as CombineCall[],
  fits: [] as FitCall[]
}));
const abortable = (signal: AbortSignal | undefined, reject: (error: unknown) => void): void => {
  signal?.addEventListener("abort", () => { reject(new DOMException("The operation was aborted.", "AbortError")); });
};
vi.mock("@/lib/api", () => ({
  contractClient: {
    startPathCheck: (input: StartCheckRequest, onEvent: (event: StartCheckEvent) => void, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
      abortable(signal, reject);
      server.checks.push({ input, onEvent, signal, end: resolve, fail: reject });
    }),
    startPathLists: (input: StartListsRequest, onEvent: (event: StartListsEvent) => void, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
      abortable(signal, reject);
      server.lists.push({ input, onEvent, signal, end: resolve, fail: reject });
    }),
    startPathMerge: (input: StartMergeRequest, signal?: AbortSignal) => new Promise<StartMergeResponse>((resolve, reject) => {
      abortable(signal, reject);
      server.merges.push({ input, signal, answer: resolve, fail: reject });
    }),
    startPathCombine: (input: StartCombineRequest, signal?: AbortSignal) => new Promise<StartCombineResponse>((resolve, reject) => {
      abortable(signal, reject);
      server.combines.push({ input, signal, answer: resolve, fail: reject });
    }),
    startPathFit: (input: StartFitRequest, signal?: AbortSignal) => new Promise<StartFitResponse>((resolve, reject) => {
      abortable(signal, reject);
      server.fits.push({ input, answer: resolve, fail: reject });
    })
  }
}));

import { contractClient } from "@/lib/api";
import { START_PAGE_WAITS, useStartPaths, type V4StartCardState } from "../../apps/ui/lib/v4/useStartPaths.js";
import {
  pathPlanCombineMembers, pathPlanFromMenu, pathPlanReduce, pathPlanRows, pathPlanToAsk, pathPlanToStartPaths, pathPlanWithOwnFrom, type PathPlan, type PlanPath
} from "../../apps/ui/lib/v4/pathPlan.js";
import type { V4StartKept } from "../../apps/ui/lib/v4/startKept.js";
import type { V4StartHandOver } from "../../apps/ui/lib/v4/types.js";
import { NUCLEAR_MENU, NUCLEAR_MENU_REV2, START_FIXTURE_QUESTION, TWO_PATH_MENU, signedList, signedMenu } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Q = START_FIXTURE_QUESTION;
const REWRITE = "Should Romania build new nuclear power plants?";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Made-up shares of today for 1..7 paths (choose-f22: the share counts the real paths). */
const ROOM: StartStepRoom = { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [5, 8, 11, 15, 18, 22, 25] };
const FREE_ROOM: StartStepRoom = { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [5, 8, 11] };

type Input = Parameters<typeof useStartPaths>[0];
const BASE: Input = {
  active: true, questionLine: Q, siteLanguage: "en", readingLevel: "plain", box: { line: Q, answers: [] }, room: ROOM, freePlan: false
};

/** The signed check: the check call's, and the lists stream's own echo of it (one schema). */
const checkOf = (ref: string): StartCheckEvent => ({ event: "check", data: { check_ref: ref, language: { code: "en", name: "English" }, seats: 4 } });
const CHECK = checkOf("chk.sig");
const progress = (answered: number, of = 4): StartListsEvent => ({ event: "progress", data: { answered, of } });
const list = (n: number): StartListsEvent => ({ event: "list", data: { list: signedList(n) } });
const cut = (listsIn: number): StartListsEvent => ({ event: "cut", data: { lists_in: listsIn } });
const none = (reason: "CHECK_UNAVAILABLE" | "OFF" | "NOT_ASKED" | "POOL_EMPTY" | "NO_LISTS" | "DEADLINE" | "DRAINING"): StartCheckEvent => ({ event: "none", data: { reason } });
const end = (reason: "DONE" | "LANGUAGE_CHOICE" | "REFUSED" | "NONE"): StartCheckEvent => ({ event: "end", data: { reason } });
/** The lists post of the usual reading: the read line, its check, and the box as BASE holds it (the bare line, no answer). */
const LISTS_INPUT: StartListsRequest = { question_line: Q, check: "chk.sig", site_language: "en", reading_level: "plain", box_line: Q,
  said: { answers: [] } };
const STALE_409 = (): ContractHttpError => new ContractHttpError("SERVER_FAILURE", 409, `${START_PATHS_STALE}: check too old`, START_PATHS_STALE);
const NORTH: PurposeAnswer = { question: "Which region?", answer: "The north." };
const BY_2050: PurposeAnswer = { question: "By when?", answer: "Up to 2050." };
const TOP_FIVE = [...pathPlanToStartPaths(pathPlanFromMenu(NUCLEAR_MENU, 5, false))];
const lateList = (n: number): StartListsEvent => ({ event: "late_list", data: { list: signedList(n) } });
const OFFER = { check_ref: "offer.sig", main_language: { code: "en", name: "English" },
  languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }], proposed_question: REWRITE };
/** Made-up words an AI combine writes for kp01 and kp02. */
const WRITTEN = { source: "AI", title: "Costs and a calm winter week",
  question: "What would new plants cost households, and would they keep the lights on in a calm winter week?", combine_ref: "cmb.sig" } as const;
const LINK_KP01_KP02 = { type: "LINK", key: "kp01", withKey: "kp02" } as const;
/** The linked path that holds a path of the menu; made-up tests always have one. */
const linkedWith = (key: string, plan: PathPlan = card!.plan!): PlanPath => plan.paths.find((path) => path.linked?.from.some((one) => one.key === key) === true)!;
/** Link two paths of the menu and press "Write the joined path". */
async function linkAndWrite(key = "kp01", withKey = "kp02"): Promise<void> {
  await dispatch({ type: "LINK", key, withKey });
  await dispatch({ type: "WRITE_JOINED", key: linkedWith(key).key });
}

/** The server's CODE menu of list 1 alone (its first merge ran past its deadline): list 1's viewpoints, one path each. */
const LIST_ONE_MENU: StartMenu = {
  ...NUCLEAR_MENU,
  viewpoints: NUCLEAR_MENU.viewpoints.filter((viewpoint) => viewpoint.viewpoint_id.startsWith("pt1")),
  paths: NUCLEAR_MENU.paths.filter((path) => path.viewpoint_ids.every((id) => id.startsWith("pt1"))),
  cards: [],
  suggestions: []
};
/** The late merge of list 2 into it: revision 2, every path of list 2 new. */
const LIST_TWO_MERGED: StartMenu = {
  ...NUCLEAR_MENU,
  revision: 2,
  paths: NUCLEAR_MENU.paths.map((path) => path.viewpoint_ids.every((id) => id.startsWith("pt1")) ? path : { ...path, is_new: true })
};
const PT41: StartMenuViewpoint = { viewpoint_id: "pt41", title: "List 4 idea", question: "What does list 4 ask about new nuclear plants?",
  why: "Made-up reason.", angle_id: "g1", repeat_ids: [] };
/** The late merge of list 4 into revision 2: revision 3, list 4's idea as the new path kp11. */
const NUCLEAR_MENU_REV3: StartMenu = {
  ...NUCLEAR_MENU_REV2,
  revision: 3,
  viewpoints: [...NUCLEAR_MENU_REV2.viewpoints, PT41],
  paths: [...NUCLEAR_MENU_REV2.paths, { path_ref: "kp11", title: PT41.title, question: PT41.question, viewpoint_ids: ["pt41"], put_together: false, is_new: true }]
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let card: V4StartCardState | null = null;
let props: Input = BASE;

function Probe(input: Readonly<{ input: Input }>): ReactNode {
  card = useStartPaths(input.input);
  return null;
}

async function flush(): Promise<void> {
  await act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
}
async function mount(over: Partial<Input> = {}): Promise<void> {
  props = { ...BASE, ...over };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Probe input={props} />));
  await flush();
}
async function rerender(over: Partial<Input>): Promise<void> {
  props = { ...props, ...over };
  await act(async () => root!.render(<Probe input={props} />));
  await flush();
}
const lastCheck = (): CheckCall => server.checks.at(-1)!;
const lastLists = (): ListsCall => server.lists.at(-1)!;
/** Events of the latest check call (Next, the language choice, or the silent re-check). */
async function emitCheck(...events: StartCheckEvent[]): Promise<void> {
  await act(async () => { for (const event of events) lastCheck().onEvent(event); });
  await flush();
}
async function endCheck(): Promise<void> {
  await act(async () => { lastCheck().end(); });
  await flush();
}
/** Events of the latest lists call (after "Show me the paths"). */
async function emit(...events: StartListsEvent[]): Promise<void> {
  await act(async () => { for (const event of events) lastLists().onEvent(event); });
  await flush();
}
async function endStream(): Promise<void> {
  await act(async () => { lastLists().end(); });
  await flush();
}
/** "Show me the paths". */
async function requestLists(): Promise<void> {
  await act(async () => { card!.requestLists(); });
  await flush();
}
/** The check passes (CHECKED), then "Show me the paths" asks the lists (READING). */
async function checkAndAsk(check: StartCheckEvent = CHECK): Promise<void> {
  await emitCheck(check, end("DONE"));
  await requestLists();
}
/** Next, the check, and the press: the lists are being read. */
async function toReading(over: Partial<Input> = {}): Promise<void> {
  await mount(over);
  await checkAndAsk();
}
async function answerMerge(menu: StartMenu = NUCLEAR_MENU): Promise<void> {
  await act(async () => { server.merges.at(-1)!.answer({ source: "AI", menu: signedMenu(menu) }); });
  await flush();
}
async function advance(ms: number): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(ms); });
  await flush();
}
/** The usual reading: the check, the press, two seats' lists, the cut, and the merge's menu. */
async function toReady(over: Partial<Input> = {}, menu: StartMenu = NUCLEAR_MENU): Promise<void> {
  await toReading(over);
  await emit(CHECK, progress(1), list(1), progress(2), list(2), cut(2));
  await answerMerge(menu);
}
async function handOver(chosenBy: "PERSON" | "AIS", questionLine = Q): Promise<V4StartHandOver> {
  let result: V4StartHandOver | null = null;
  await act(async () => { result = await card!.handOver({ chosenBy, questionLine }); });
  return result!;
}
async function dispatch(...actions: Parameters<V4StartCardState["dispatch"]>[0][]): Promise<void> {
  await act(async () => { for (const action of actions) card!.dispatch(action); });
  await flush();
}
async function answerMergeNone(): Promise<void> {
  await act(async () => { server.merges.at(-1)!.answer({ source: "NONE", reason: "UNREADABLE" }); });
  await flush();
}
async function answerCombine(response: StartCombineResponse = WRITTEN): Promise<void> {
  await act(async () => { server.combines.at(-1)!.answer(response); });
  await flush();
}
const keys = (paths: readonly Readonly<{ key: string }>[]): string[] => paths.map((path) => path.key);

beforeEach(() => {
  server.checks.length = 0;
  server.lists.length = 0;
  server.merges.length = 0;
  server.combines.length = 0;
  server.fits.length = 0;
  card = null;
});

afterEach(async () => {
  if (root !== null) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("before the reading (OFF, IDLE)", () => {
  it("OFF without the room's step before Start: no post, Start works, the hand-over is the line alone", async () => {
    await mount({ room: null });
    expect(card!.phase).toBe("OFF");
    expect(card!.startReady).toBe(true);
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(0);
    expect(await handOver("PERSON")).toEqual({ questionLine: Q, ownWords: [] });
    expect(await handOver("AIS")).toEqual({ questionLine: Q, ownWords: [] });
  });

  it("OFF when the room's lists are OFF", async () => {
    await mount({ room: { ...ROOM, lists: "OFF" } });
    expect(card!.phase).toBe("OFF");
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(0);
  });

  it("IDLE until active: nothing is posted, Start works, the hand-over is the line alone", async () => {
    await mount({ active: false });
    expect(card!.phase).toBe("IDLE");
    expect(card!.startReady).toBe(true);
    expect(card!.progress).toBeNull();
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(0);
    expect(await handOver("PERSON")).toEqual({ questionLine: Q, ownWords: [] });
  });
});

describe("the check at Next, the lists at the press, the cut and the one merge", () => {
  it("Next posts the check alone (the read line, the site language, the reading level); CHECKED asks nothing more until the press", async () => {
    await mount();
    expect(server.checks).toHaveLength(1);
    expect(server.checks[0]!.input).toEqual({ question_line: Q, site_language: "en", reading_level: "plain" });
    expect(server.lists).toHaveLength(0);
    expect(card!.phase).toBe("CHECKING");
    await emitCheck(CHECK, end("DONE"));
    await endCheck();
    expect(card!.phase).toBe("CHECKED");
    expect(card!.checkedLine).toBe(Q);
    expect(card!.listsFor).toBeNull();
    expect(card!.reading).toMatchObject({ check: { ref: "chk.sig" }, listsAsked: false, listsFor: null });
    expect(server.lists).toHaveLength(0);
    expect(server.merges).toHaveLength(0);
    await requestLists();
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input).toEqual(LISTS_INPUT);
    expect(card!.phase).toBe("READING");
    expect(card!.listsFor).toEqual({ line: Q, answers: [] });
    expect(card!.reading).toMatchObject({ listsAsked: true, listsFor: { line: Q, answers: [] } });
    expect(server.checks).toHaveLength(1);
  });

  it("check → press → progress → lists → cut: the merge gets the read line, the check and the lists so far; READY with kp01..kp05", async () => {
    await mount();
    await emitCheck(CHECK, end("DONE"));
    expect(card!.phase).toBe("CHECKED");
    expect(card!.progress).toBeNull();
    await requestLists();
    expect(card!.phase).toBe("READING");
    expect(card!.progress).toEqual({ answered: 0, of: 4 });
    await emit(CHECK);
    expect(card!.progress).toEqual({ answered: 0, of: 4 });
    await emit(progress(1), list(1), progress(2), list(2));
    expect(card!.progress).toEqual({ answered: 2, of: 4 });
    expect(server.merges).toHaveLength(0);
    await emit(cut(2));
    expect(card!.phase).toBe("MERGING");
    expect(server.merges).toHaveLength(1);
    expect(server.merges[0]!.input).toEqual({
      question_line: Q, check_ref: "chk.sig", reading_level: "plain", lists: [signedList(1), signedList(2)]
    });
    expect("clarify" in server.merges[0]!.input).toBe(false);
    await answerMerge();
    expect(card!.phase).toBe("READY");
    expect(card!.plan!.paths.map((path) => path.key)).toEqual(["kp01", "kp02", "kp03", "kp04", "kp05"]);
    expect(card!.menu).toEqual(signedMenu(NUCLEAR_MENU));
    expect(card!.checkedLine).toBe(Q);
    expect(server.lists).toHaveLength(1);
  });

  it("the merge reads the answers frozen at requestLists (never `matters`); the late merge too; a box change after the press asks nothing", async () => {
    const northLine = `${Q}\n\nWhich region? The north.`;
    await mount();
    await emitCheck(CHECK, end("DONE"));
    // A box change at CHECKED asks nothing by itself: the box is read at the press.
    await rerender({ box: { line: northLine, answers: [NORTH] } });
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(0);
    expect(card!.phase).toBe("CHECKED");
    await requestLists();
    expect(server.lists[0]!.input.box_line).toBe(northLine);
    expect(server.lists[0]!.input.said).toEqual({ answers: [NORTH] });
    expect(card!.listsFor).toEqual({ line: northLine, answers: [NORTH] });
    await emit(CHECK, list(1));
    await rerender({ box: { line: `${northLine}\nBy when? Up to 2050.`, answers: [NORTH, BY_2050] } });
    expect(server.lists).toHaveLength(1);
    expect(server.checks).toHaveLength(1);
    expect(card!.listsFor).toEqual({ line: northLine, answers: [NORTH] });
    await emit(cut(1));
    expect(server.merges[0]!.input.clarify).toEqual({ answers: [NORTH] });
    expect(server.merges[0]!.input.lists).toEqual([signedList(1)]);
    await answerMerge();
    await emit(lateList(3));
    expect(server.merges).toHaveLength(2);
    expect(server.merges[1]!.input.clarify).toEqual({ answers: [NORTH] });
  });

  it("every seat answering before the cut: `end DONE` while the merge runs waits for it, READY, never NONE", async () => {
    await toReading();
    await emit(CHECK, progress(1), list(1), progress(2), list(2), progress(3), list(3), progress(4), list(4), cut(4), end("DONE"));
    await endStream();
    expect(card!.phase).toBe("MERGING");
    expect(card!.noneReason).toBeNull();
    await answerMerge();
    expect(card!.phase).toBe("READY");
  });

  it("Start waits for the paths: greyed in CHECKING, CHECKED, READING and MERGING, pressable at READY", async () => {
    await mount();
    expect(card!.phase).toBe("CHECKING");
    expect(card!.startReady).toBe(false);
    await emitCheck(CHECK, end("DONE"));
    expect(card!.phase).toBe("CHECKED");
    expect(card!.startReady).toBe(false);
    await expect(card!.handOver({ chosenBy: "PERSON", questionLine: Q })).rejects.toThrow("START_HAND_OVER_NOT_READY");
    await requestLists();
    expect(card!.phase).toBe("READING");
    expect(card!.startReady).toBe(false);
    await emit(list(1), cut(1));
    expect(card!.phase).toBe("MERGING");
    expect(card!.startReady).toBe(false);
    await answerMerge();
    expect(card!.startReady).toBe(true);
  });

  it("a merge answering NONE, or failing: NONE, and Start works", async () => {
    await toReading();
    await emit(CHECK, list(1), cut(1));
    await act(async () => { server.merges[0]!.answer({ source: "NONE", reason: "UNREADABLE" }); });
    await flush();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneReason).toBe("UNREADABLE");
    expect(card!.noneLine).toBe("PASSING");
    expect(card!.startReady).toBe(true);
    await rerender({ questionLine: `${Q} Again.` });
    await checkAndAsk();
    await emit(CHECK, list(1), cut(1));
    await act(async () => { server.merges[1]!.fail(new ContractHttpError("SERVER_FAILURE", 502, "Bad gateway")); });
    await flush();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("PASSING");
    expect(card!.startReady).toBe(true);
  });

  it("the check could not be asked: the AIs are busy, Start may be pressed, and Back then Next with the same words asks again", async () => {
    await mount();
    await emitCheck(none("CHECK_UNAVAILABLE"), end("NONE"));
    expect([card!.phase, card!.noneReason, card!.noneLine, card!.startReady]).toEqual(["NONE", "CHECK_UNAVAILABLE", "BUSY", true]);
    await rerender({ active: false });
    expect(server.checks).toHaveLength(1);
    await rerender({ active: true });
    expect([server.checks.length, server.lists.length, card!.phase]).toEqual([2, 0, "CHECKING"]);
  });

  it("the question passed and its check with the answers could not be asked: Back then Next keeps the passed check, and \"Show me the paths\" asks again with it", async () => {
    await toReading();
    await emit(none("CHECK_UNAVAILABLE") as StartListsEvent, end("NONE") as StartListsEvent);
    expect([card!.phase, card!.noneReason, card!.noneLine]).toEqual(["NONE", "CHECK_UNAVAILABLE", "PASSING"]);
    await rerender({ active: false });
    await rerender({ active: true });
    expect([server.checks.length, server.lists.length, card!.phase, card!.noneLine]).toEqual([1, 1, "NONE", "PASSING"]);
    await requestLists();
    expect([server.checks.length, server.lists.length, card!.phase]).toEqual([1, 2, "READING"]);
    expect(lastLists().input).toEqual(LISTS_INPUT);
  });

  it("a merge that never answers: NONE after the page's merge wait, TOO_SLOW, the reading aborted", async () => {
    vi.useFakeTimers();
    await toReading();
    await emit(CHECK, list(1), cut(1));
    await advance(START_PAGE_WAITS.mergeMs - 1);
    expect(card!.phase).toBe("MERGING");
    await advance(1);
    expect(card!.phase).toBe("NONE");
    expect(card!.noneReason).toBe("DEADLINE");
    expect(card!.noneLine).toBe("TOO_SLOW");
    expect(server.merges[0]!.signal!.aborted).toBe(true);
    expect(card!.startReady).toBe(true);
  });

  it("a merge answered 409 START_PATHS_STALE: STALE, Start greyed", async () => {
    await toReading();
    await emit(CHECK, list(1), cut(1));
    await act(async () => { server.merges[0]!.fail(new ContractHttpError("SERVER_FAILURE", 409, `${START_PATHS_STALE}: plan changed`, START_PATHS_STALE)); });
    await flush();
    expect(card!.phase).toBe("STALE");
    expect(card!.startReady).toBe(false);
  });

  it("a new read line aborts the reading and posts its check once; the same line asks nothing again; leaving never aborts", async () => {
    await toReading();
    await rerender({ active: false });
    expect(card!.phase).toBe("READING");
    expect(server.lists[0]!.signal.aborted).toBe(false);
    await rerender({ active: true });
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
    await rerender({ active: false, questionLine: `${Q} Today.` });
    expect(server.lists[0]!.signal.aborted).toBe(true);
    expect(card!.phase).toBe("IDLE");
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
    await rerender({ active: true });
    expect(server.checks).toHaveLength(2);
    expect(server.checks[1]!.input.question_line).toBe(`${Q} Today.`);
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("CHECKING");
    expect(card!.checkedLine).toBeNull();
    expect(card!.listsFor).toBeNull();
  });
});

describe("intent first: \"Show me the paths\" (requestLists)", () => {
  it("requestLists does nothing outside CHECKED (OFF, IDLE, CHECKING, LANGUAGE_CHOICE, READING, MERGING, READY, NONE); a second press asks once", async () => {
    await mount({ room: null });
    await requestLists();
    expect(card!.phase).toBe("OFF");
    await act(async () => root!.unmount());
    host?.remove();
    await mount({ active: false });
    await requestLists();
    expect(card!.phase).toBe("IDLE");
    await act(async () => root!.unmount());
    host?.remove();
    await mount();
    await requestLists();
    expect(card!.phase).toBe("CHECKING");
    await emitCheck({ event: "language_offer", data: { offer: OFFER } }, end("LANGUAGE_CHOICE"));
    await requestLists();
    expect(card!.phase).toBe("LANGUAGE_CHOICE");
    expect(server.lists).toHaveLength(0);
    await act(async () => { card!.chooseLanguage("KEEP_MINE"); });
    await flush();
    await emitCheck(CHECK, end("DONE"));
    expect(card!.phase).toBe("CHECKED");
    await requestLists();
    await requestLists();
    expect(card!.phase).toBe("READING");
    expect(server.lists).toHaveLength(1);
    await emit(CHECK, list(1), cut(1));
    await requestLists();
    expect(card!.phase).toBe("MERGING");
    await answerMerge();
    await requestLists();
    expect(card!.phase).toBe("READY");
    expect(server.lists).toHaveLength(1);
    expect(server.merges).toHaveLength(1);
    await rerender({ questionLine: `${Q} Again.` });
    await emitCheck(none("NO_LISTS"), end("NONE"));
    expect(card!.phase).toBe("NONE");
    await requestLists();
    expect(card!.phase).toBe("NONE");
    expect(server.lists).toHaveLength(1);
    expect(server.checks).toHaveLength(3);
  });

  it("an empty box line sends the checked line as the box's line", async () => {
    await mount({ box: { line: "   ", answers: [] } });
    await checkAndAsk();
    expect(server.lists[0]!.input).toEqual(LISTS_INPUT);
    expect(card!.listsFor).toEqual({ line: Q, answers: [] });
  });

  it("CHECKED waits for the press with no timer: three days on it is still CHECKED with nothing asked, and the press then asks the lists", async () => {
    vi.useFakeTimers();
    await mount();
    await emitCheck(CHECK, end("DONE"));
    await advance(3 * DAY_MS);
    expect(card!.phase).toBe("CHECKED");
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(0);
    expect(server.checks[0]!.signal.aborted).toBe(false);
    await requestLists();
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("READING");
  });

  it("a lists call refused 409 START_PATHS_STALE asks the same check again silently, then the lists once with the new check; a second refusal: STALE", async () => {
    const northLine = `${Q}\n\nWhich region? The north.`;
    await toReading({ box: { line: northLine, answers: [NORTH] } });
    const first = server.lists[0]!.input;
    expect(first).toEqual({ ...LISTS_INPUT, box_line: northLine, said: { answers: [NORTH] } });
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    expect(server.checks).toHaveLength(2);
    expect(server.checks[1]!.input).toEqual(server.checks[0]!.input);
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("READING");
    expect(card!.startReady).toBe(false);
    // The box changed meanwhile: the lists go again for the box frozen at the press.
    await rerender({ box: { line: Q, answers: [] } });
    await emitCheck(checkOf("chk2.sig"), end("DONE"));
    expect(server.lists).toHaveLength(2);
    expect(server.lists[1]!.input).toEqual({ ...first, check: "chk2.sig" });
    expect(card!.phase).toBe("READING");
    expect(card!.reading!.check).toEqual({ ref: "chk2.sig" });
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    expect(card!.phase).toBe("STALE");
    expect(card!.startReady).toBe(false);
    expect(server.checks).toHaveLength(2);
    expect(server.lists).toHaveLength(2);
  });

  it("the stale re-check of a language choice asks it with the choice; answered with a language offer instead: STALE, no lists", async () => {
    await mount();
    await emitCheck({ event: "language_offer", data: { offer: OFFER } }, end("LANGUAGE_CHOICE"));
    await act(async () => { card!.chooseLanguage("KEEP_MINE"); });
    await flush();
    await checkAndAsk();
    expect(server.lists[0]!.input.question_language_choice).toEqual({ check_ref: "offer.sig", choice: "KEEP_MINE" });
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    expect(server.checks).toHaveLength(3);
    expect(server.checks[2]!.input).toEqual(server.checks[1]!.input);
    await emitCheck({ event: "language_offer", data: { offer: OFFER } }, end("LANGUAGE_CHOICE"));
    expect(card!.phase).toBe("STALE");
    expect(card!.languageOffer).toBeNull();
    expect(server.lists).toHaveLength(1);
  });

  it("a lists call failing otherwise is not asked again: NONE with its line", async () => {
    await toReading();
    await act(async () => { lastLists().fail(new ContractHttpError("SERVER_FAILURE", 502, "Bad gateway")); });
    await flush();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("PASSING");
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
  });
});

describe("the hand-over at Start", () => {
  it("PERSON at READY: the read line's check as the check gave it, and the plan", async () => {
    await toReady();
    expect(await handOver("PERSON")).toEqual({
      questionLine: Q,
      startCheck: { ref: "chk.sig" },
      startPaths: { source: "MENU", menu: signedMenu(NUCLEAR_MENU), paths: TOP_FIVE, width: 5, chosen_by: "PERSON" },
      ownWords: []
    });
  });

  it("the box's line goes as the question; the check stays the read line's, with nothing else in it", async () => {
    await toReady();
    const line = `${Q}\n\nOver what time? To 2050.`;
    const given = await handOver("PERSON", line);
    expect(given.questionLine).toBe(line);
    expect(given.startCheck).toEqual({ ref: "chk.sig" });
    expect(Object.keys(given.startCheck!)).toEqual(["ref"]);
  });

  it("\"Just answer it\" at READY after a REMOVE sends the menu's top five, not the shaped plan", async () => {
    await toReady();
    await dispatch({ type: "REMOVE", key: "kp03" });
    expect(card!.plan!.paths.map((path) => path.key)).toEqual(["kp01", "kp02", "kp04", "kp05"]);
    expect(await handOver("AIS")).toEqual({
      questionLine: Q,
      startCheck: { ref: "chk.sig" },
      startPaths: { source: "MENU", menu: signedMenu(NUCLEAR_MENU), paths: TOP_FIVE, width: 5, chosen_by: "AIS" },
      ownWords: []
    });
  });

  it("PERSON waits for a path still being written, at most the combine wait, then sends its joined words", async () => {
    vi.useFakeTimers();
    await toReady();
    await linkAndWrite();
    expect(card!.plan!.paths[0]!.wording).toBe("WRITING");
    let given: V4StartHandOver | null = null;
    await act(async () => { void card!.handOver({ chosenBy: "PERSON", questionLine: Q }).then((result) => { given = result; }); });
    await advance(START_PAGE_WAITS.combineMs - 1);
    expect(given).toBeNull();
    await advance(1);
    const expected = pathPlanReduce(pathPlanFromMenu(NUCLEAR_MENU, 5, false), LINK_KP01_KP02).plan;
    expect(given!.startPaths!.paths).toEqual([...pathPlanToStartPaths(expected)]);
    expect(given!.startPaths!.paths[0]!.combine_ref).toBeUndefined();
    expect(card!.plan!.paths[0]!.wording).toBe("FALLBACK");
  });

  it("a READY card left three days is still READY, Start works, and its hand-over keeps the same check (answer Q8)", async () => {
    vi.useFakeTimers();
    await toReady();
    await advance(3 * DAY_MS);
    expect(card!.phase).toBe("READY");
    expect(card!.startReady).toBe(true);
    const given = await handOver("PERSON");
    expect(given.startCheck).toEqual({ ref: "chk.sig" });
    expect(given.startPaths!.paths).toEqual(TOP_FIVE);
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
    expect(server.merges).toHaveLength(1);
  });
});

describe("when the list is missing (choose-f11, choose-f3)", () => {
  it("none → NONE NO_LISTS, PASSING, Start works, and the hand-over carries the check only", async () => {
    await toReading();
    await emit(CHECK, none("NO_LISTS"), end("NONE"));
    await endStream();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneReason).toBe("NO_LISTS");
    expect(card!.noneLine).toBe("PASSING");
    expect(card!.startReady).toBe(true);
    expect(await handOver("PERSON")).toEqual({ questionLine: Q, startCheck: { ref: "chk.sig" }, ownWords: [] });
    expect(await handOver("AIS")).toEqual({ questionLine: Q, startCheck: { ref: "chk.sig" }, ownWords: [] });
  });

  it("an `end` with no cut before it (no list came): NONE NO_LISTS", async () => {
    await toReading();
    await emit(CHECK, progress(4), end("DONE"));
    expect(card!.phase).toBe("NONE");
    expect(card!.noneReason).toBe("NO_LISTS");
  });

  it("the check's `end` with no check before it: NONE NO_LISTS, and no list is asked", async () => {
    await mount();
    await emitCheck(end("DONE"));
    expect(card!.phase).toBe("NONE");
    expect(card!.noneReason).toBe("NO_LISTS");
    await requestLists();
    expect(server.lists).toHaveLength(0);
  });

  it("none OFF and NOT_ASKED on the check → NOT_OFFERED, and no list is asked", async () => {
    await mount();
    await emitCheck(none("OFF"), end("NONE"));
    expect(card!.noneLine).toBe("NOT_OFFERED");
    expect(card!.startReady).toBe(true);
    expect(await handOver("PERSON")).toEqual({ questionLine: Q, ownWords: [] });
    await rerender({ questionLine: `${Q} Again.` });
    await emitCheck(none("NOT_ASKED"), end("NONE"));
    expect(card!.noneLine).toBe("NOT_OFFERED");
    expect(server.checks).toHaveLength(2);
    expect(server.lists).toHaveLength(0);
  });

  it("none POOL_EMPTY → QUOTA, and Start waits for the reset", async () => {
    await mount();
    await emitCheck(none("POOL_EMPTY"), end("NONE"));
    expect(card!.noneLine).toBe("QUOTA");
    expect(card!.startReady).toBe(false);
  });

  it("none DEADLINE → TOO_SLOW", async () => {
    await toReading();
    await emit(CHECK, none("DEADLINE"), end("NONE"));
    expect(card!.noneLine).toBe("TOO_SLOW");
    expect(card!.startReady).toBe(true);
  });

  it("a 401 from the check post, or from the lists post → SIGNED_OUT", async () => {
    await mount();
    await act(async () => { lastCheck().fail(new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED")); });
    await flush();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("SIGNED_OUT");
    expect(server.lists).toHaveLength(0);
    await rerender({ questionLine: `${Q} Again.` });
    await checkAndAsk();
    await act(async () => { lastLists().fail(new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED")); });
    await flush();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("SIGNED_OUT");
    expect(server.checks).toHaveLength(2);
  });

  it("navigator.onLine false → OFFLINE and Start greyed, nothing posted; back online → Start works, nothing sent", async () => {
    const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    await mount();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("OFFLINE");
    expect(card!.online).toBe(false);
    expect(card!.startReady).toBe(false);
    onLine.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await flush();
    expect(card!.online).toBe(true);
    expect(card!.startReady).toBe(true);
    expect(card!.phase).toBe("NONE");
    // Back online the offline line goes: the list is still missing, so the passing-fault line says Start works.
    expect(card!.noneLine).toBe("PASSING");
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(0);
    expect(server.merges).toHaveLength(0);
  });

  it("offline at the press: NONE OFFLINE, and no list is posted", async () => {
    await mount();
    await emitCheck(CHECK, end("DONE"));
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    await requestLists();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("OFFLINE");
    expect(server.lists).toHaveLength(0);
  });

  it("a network failure (TypeError) → OFFLINE; Start follows the online and offline events", async () => {
    await toReading();
    await act(async () => { lastLists().fail(new TypeError("Failed to fetch")); });
    await flush();
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("OFFLINE");
    // The browser still says it is online, so no `online` event would ever come back: Start stays pressable (never hangs).
    expect(card!.startReady).toBe(true);
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    await flush();
    expect(card!.online).toBe(false);
    expect(card!.startReady).toBe(false);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await flush();
    expect(card!.online).toBe(true);
    expect(card!.startReady).toBe(true);
    expect(card!.phase).toBe("NONE");
    expect(server.lists).toHaveLength(1);
  });

  it("the page gives up after 215 s: NONE DEADLINE, TOO_SLOW, aborted, Start works, nothing sent by itself", async () => {
    vi.useFakeTimers();
    await toReading();
    await emit(CHECK, progress(1));
    await advance(START_PAGE_WAITS.giveUpMs - 1);
    expect(card!.phase).toBe("READING");
    await advance(1);
    expect(card!.phase).toBe("NONE");
    expect(card!.noneReason).toBe("DEADLINE");
    expect(card!.noneLine).toBe("TOO_SLOW");
    expect(server.lists[0]!.signal.aborted).toBe(true);
    expect(card!.startReady).toBe(true);
    await advance(3 * DAY_MS);
    expect(server.lists).toHaveLength(1);
    expect(server.merges).toHaveLength(0);
    expect(await handOver("PERSON")).toEqual({ questionLine: Q, startCheck: { ref: "chk.sig" }, ownWords: [] });
  });

  it("a check that never answers: the page gives up after 215 s too (TOO_SLOW, aborted), and no list is asked", async () => {
    vi.useFakeTimers();
    await mount();
    await advance(START_PAGE_WAITS.giveUpMs - 1);
    expect(card!.phase).toBe("CHECKING");
    await advance(1);
    expect(card!.phase).toBe("NONE");
    expect(card!.noneLine).toBe("TOO_SLOW");
    expect(server.checks[0]!.signal.aborted).toBe(true);
    expect(server.lists).toHaveLength(0);
    expect(card!.startReady).toBe(true);
  });
});

describe("the check's other answers (ask-f7)", () => {
  it("refused on the check: REFUSED with a readable 422 refusal, Start greyed, no list asked", async () => {
    await mount();
    await emitCheck({ event: "refused", data: { status: 422, body: { error: QUESTION_NOT_STARTED, message: QUESTION_NOT_STARTED, kind: "WEAPONS",
      screen: "REFUSE", emergency_number: false } } }, end("REFUSED"));
    expect(card!.phase).toBe("REFUSED");
    expect(card!.refusal).toBeInstanceOf(ContractHttpError);
    expect(card!.refusal!.status).toBe(422);
    expect(card!.refusal!.serverCode).toBe(QUESTION_NOT_STARTED);
    expect(card!.refusal!.questionNotStarted).toEqual({ kind: "WEAPONS", screen: "REFUSE", emergencyNumber: false });
    expect(card!.startReady).toBe(false);
    await requestLists();
    expect(server.lists).toHaveLength(0);
  });

  it("the language offer: USE_REWRITE posts the check again for the rewrite with the choice, never the lists; the press then sends the choice; the hand-over carries the original line", async () => {
    await mount();
    const offer = { check_ref: "offer.sig", main_language: { code: "en", name: "English" },
      languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }], proposed_question: REWRITE };
    await emitCheck({ event: "language_offer", data: { offer } }, end("LANGUAGE_CHOICE"));
    await endCheck();
    expect(card!.phase).toBe("LANGUAGE_CHOICE");
    expect(card!.languageOffer).toEqual(offer);
    expect(card!.startReady).toBe(false);
    await act(async () => { card!.chooseLanguage("USE_REWRITE"); });
    await flush();
    expect(server.checks).toHaveLength(2);
    expect(server.checks[1]!.input).toEqual({ question_line: REWRITE, site_language: "en", reading_level: "plain",
      question_language_choice: { check_ref: "offer.sig", choice: "USE_REWRITE", original_question_line: Q } });
    expect(server.lists).toHaveLength(0);
    expect(card!.phase).toBe("CHECKING");
    expect(card!.languageOffer).toBeNull();
    await emitCheck(checkOf("chk2.sig"), end("DONE"));
    expect(card!.phase).toBe("CHECKED");
    expect(card!.checkedLine).toBe(REWRITE);
    expect(server.lists).toHaveLength(0);
    // The page's box holds the rewrite once it is used.
    await rerender({ box: { line: REWRITE, answers: [] } });
    await requestLists();
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input).toEqual({ question_line: REWRITE, check: "chk2.sig", site_language: "en", reading_level: "plain",
      question_language_choice: { check_ref: "offer.sig", choice: "USE_REWRITE", original_question_line: Q }, box_line: REWRITE,
      said: { answers: [] } });
    await emit(checkOf("chk2.sig"), list(1), cut(1));
    expect(server.merges[0]!.input.question_line).toBe(REWRITE);
    expect(server.merges[0]!.input.check_ref).toBe("chk2.sig");
    await answerMerge();
    const given = await handOver("PERSON", REWRITE);
    expect(given.startCheck).toEqual({ ref: "chk2.sig", original_question_line: Q });
    expect(server.checks).toHaveLength(2);
  });

  it("the language offer: KEEP_MINE posts the check again with the person's line and the choice, no original; the press sends the choice", async () => {
    await mount();
    const offer = { check_ref: "offer.sig", main_language: { code: "en", name: "English" },
      languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }], proposed_question: REWRITE };
    await emitCheck({ event: "language_offer", data: { offer } }, end("LANGUAGE_CHOICE"));
    await act(async () => { card!.chooseLanguage("KEEP_MINE"); });
    await flush();
    expect(server.checks[1]!.input).toEqual({ question_line: Q, site_language: "en", reading_level: "plain",
      question_language_choice: { check_ref: "offer.sig", choice: "KEEP_MINE" } });
    expect(server.lists).toHaveLength(0);
    await checkAndAsk();
    expect(card!.checkedLine).toBe(Q);
    expect(server.lists[0]!.input).toEqual({ ...LISTS_INPUT, question_language_choice: { check_ref: "offer.sig", choice: "KEEP_MINE" } });
    await emit(CHECK, none("NO_LISTS"), end("NONE"));
    expect(card!.phase).toBe("NONE");
    expect((await handOver("PERSON")).startCheck).toEqual({ ref: "chk.sig" });
  });
});

describe("width, share, the ready note, stale and narrowed", () => {
  it("Free: width 3 whatever the room's default, and three paths", async () => {
    await mount({ freePlan: true, room: FREE_ROOM });
    expect(card!.width).toBe(3);
    await act(async () => root!.unmount());
    host?.remove();
    // Review of Task 70: a row whose default says 5 is capped in code before the list lands too: three places wait, and
    // the share counts three (the landed plan below is capped again by pathPlanFromMenu, so only this catches it).
    await mount({ freePlan: true, room: ROOM });
    expect(card!.width).toBe(3);
    expect(card!.sharePercent).toBe(11);
    await checkAndAsk();
    await emit(CHECK, progress(1), list(1), progress(2), list(2), cut(2));
    await answerMerge();
    expect(card!.width).toBe(3);
    expect(card!.plan!.paths).toHaveLength(3);
    expect((await handOver("AIS")).startPaths!.width).toBe(3);
  });

  it("a press on 3 while the list is still read: the bar shows 3 at once, the list lands with three paths, and three are sent", async () => {
    await toReading();
    await emit(CHECK, progress(1), list(1));
    expect(card!.phase).toBe("READING");
    await dispatch({ type: "SET_WIDTH", width: 3 });
    expect(card!.width).toBe(3);
    expect(card!.sharePercent).toBe(11);
    await emit(progress(2), list(2), cut(2));
    expect(card!.phase).toBe("MERGING");
    expect(card!.width).toBe(3);
    await answerMerge();
    expect(card!.phase).toBe("READY");
    expect(card!.width).toBe(3);
    expect(keys(card!.plan!.paths)).toEqual(["kp01", "kp02", "kp03"]);
    const sent = (await handOver("PERSON")).startPaths!;
    expect(sent.width).toBe(3);
    expect(sent.paths).toHaveLength(3);
  });

  it("presses before the list lands: the last one counts (5 → 3 → 7), and the landed list changes width as before", async () => {
    await mount();
    await dispatch({ type: "SET_WIDTH", width: 3 });
    await emitCheck(CHECK, end("DONE"));
    expect(card!.width).toBe(3);
    await requestLists();
    await emit(CHECK, list(1), cut(1));
    await dispatch({ type: "SET_WIDTH", width: 7 });
    expect(card!.width).toBe(7);
    await answerMerge();
    expect(card!.plan!.paths).toHaveLength(7);
    await dispatch({ type: "SET_WIDTH", width: 5 });
    expect(card!.width).toBe(5);
    expect(card!.plan!.paths).toHaveLength(5);
  });

  it("before the list lands a width the room does not offer is not kept, and Free stays at 3", async () => {
    await mount();
    await emitCheck(CHECK, end("DONE"));
    await dispatch({ type: "SET_WIDTH", width: 4 });
    expect(card!.width).toBe(5);
    await act(async () => root!.unmount());
    host?.remove();
    await mount({ freePlan: true, room: ROOM });
    await emitCheck(CHECK, end("DONE"));
    await dispatch({ type: "SET_WIDTH", width: 7 });
    expect(card!.width).toBe(3);
    await requestLists();
    await emit(list(1), cut(1));
    await answerMerge();
    expect(card!.plan!.paths).toHaveLength(3);
  });

  it("a width pressed for one question is not carried to the next, and a press after the list is missing changes nothing", async () => {
    await mount();
    await emitCheck(CHECK, end("DONE"));
    await dispatch({ type: "SET_WIDTH", width: 3 });
    expect(card!.width).toBe(3);
    await rerender({ questionLine: `${Q} Today.` });
    expect(card!.width).toBe(5);
    await checkAndAsk();
    await emit(CHECK, list(1), cut(1));
    await answerMerge();
    expect(card!.plan!.paths).toHaveLength(5);
    await act(async () => root!.unmount());
    host?.remove();
    await mount();
    await emitCheck(none("NO_LISTS"), end("NONE"));
    expect(card!.phase).toBe("NONE");
    await dispatch({ type: "SET_WIDTH", width: 3 });
    expect(card!.width).toBe(5);
  });

  it("a two-path menu at width 5: the share counts the two real paths (choose-f22)", async () => {
    await mount();
    expect(card!.width).toBe(5);
    expect(card!.sharePercent).toBe(18);
    await checkAndAsk();
    await emit(CHECK, list(1), cut(1));
    await answerMerge(TWO_PATH_MENU);
    expect(card!.width).toBe(5);
    expect(card!.plan!.paths).toHaveLength(2);
    expect(card!.sharePercent).toBe(8);
    // The landing is no change of the person's: no grey "−10%" when the real paths replace the places.
    expect(card!.shareDelta).toBeNull();
  });

  it("the share 18 → 15 shows its change −3 for 2 seconds", async () => {
    vi.useFakeTimers();
    await toReady();
    expect(card!.sharePercent).toBe(18);
    expect(card!.shareDelta).toBeNull();
    await dispatch({ type: "REMOVE", key: "kp05" });
    expect(card!.sharePercent).toBe(15);
    expect(card!.shareDelta).toBe(-3);
    await advance(START_PAGE_WAITS.deltaShowMs - 1);
    expect(card!.shareDelta).toBe(-3);
    await advance(1);
    expect(card!.shareDelta).toBeNull();
    expect(card!.sharePercent).toBe(15);
  });

  it("\"Your paths are ready ↓\" holds for 4 seconds after READY", async () => {
    vi.useFakeTimers();
    await mount();
    expect(card!.justLanded).toBe(false);
    await checkAndAsk();
    await emit(CHECK, list(1), cut(1));
    await answerMerge();
    expect(card!.justLanded).toBe(true);
    expect(card!.lateIdeas).toBe(0);
    await advance(START_PAGE_WAITS.readyNoteMs - 1);
    expect(card!.justLanded).toBe(true);
    await advance(1);
    expect(card!.justLanded).toBe(false);
  });

  it("markStale(): STALE, Start greyed, and no combine or fit is asked after it", async () => {
    await toReady();
    let fit: Promise<string | null> | null = null;
    await act(async () => { fit = card!.fitOwn("Fish?"); });
    expect(server.fits).toHaveLength(1);
    expect(server.fits[0]!.input).toEqual({ question_line: Q, check_ref: "chk.sig", reading_level: "plain", own_text: "Fish?",
      paths: card!.plan!.paths.map((path) => ({ key: path.key, title: path.title, question: path.question })) });
    await act(async () => { server.fits[0]!.answer({ source: "AI", fits_key: "kp02" }); });
    expect(await fit!).toBe("kp02");
    await act(async () => { card!.markStale(); });
    await flush();
    expect(card!.phase).toBe("STALE");
    expect(card!.startReady).toBe(false);
    let late: string | null = "unset";
    await act(async () => { late = await card!.fitOwn("Fish?"); });
    expect(late).toBeNull();
    expect(server.fits).toHaveLength(1);
    await linkAndWrite();
    expect(card!.plan!.paths[0]!.wording).toBe("FALLBACK");
    expect(server.combines).toHaveLength(0);
    expect(card!.phase).toBe("STALE");
  });

  it("a fit naming no current path answers null; a fit answered 409 STALE makes the card STALE", async () => {
    await toReady();
    let fit: Promise<string | null> | null = null;
    await act(async () => { fit = card!.fitOwn("Fish?"); });
    await act(async () => { server.fits[0]!.answer({ source: "AI", fits_key: "kp09" }); });
    expect(await fit!).toBeNull();
    await act(async () => { fit = card!.fitOwn("Fish?"); });
    await act(async () => { server.fits[1]!.fail(new ContractHttpError("SERVER_FAILURE", 409, START_PATHS_STALE, START_PATHS_STALE)); });
    expect(await fit!).toBeNull();
    await flush();
    expect(card!.phase).toBe("STALE");
  });

  it("narrowed: five paths in a room whose widest is 3 → narrowedTo 3, Start greyed; two REMOVEs → null, Start works", async () => {
    await toReady();
    expect(card!.narrowedTo).toBeNull();
    await rerender({ room: { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [5, 8, 11] } });
    expect(card!.phase).toBe("READY");
    expect(card!.narrowedTo).toBe(3);
    expect(card!.startReady).toBe(false);
    await dispatch({ type: "REMOVE", key: "kp05" });
    expect(card!.narrowedTo).toBe(3);
    await dispatch({ type: "REMOVE", key: "kp04" });
    expect(card!.narrowedTo).toBeNull();
    expect(card!.startReady).toBe(true);
    await rerender({ room: ROOM });
    expect(card!.narrowedTo).toBeNull();
    expect(server.lists).toHaveLength(1);
    expect(server.merges).toHaveLength(1);
  });

  // Review of Task 70 (answer Q8): after a site update allows fewer paths and the person removed down to the new widest,
  // "Just answer it" sends the AIs' top paths at that widest, never more than the site now allows (the server would refuse
  // five as START_PATHS_NARROWED, and the page would ask to remove down again, which the person already did).
  it("narrowed, then removed down to the room's widest: \"Just answer it\" sends the menu's top three, not five", async () => {
    await toReady();
    await rerender({ room: { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [5, 8, 11] } });
    await dispatch({ type: "REMOVE", key: "kp05" }, { type: "REMOVE", key: "kp04" });
    expect(card!.narrowedTo).toBeNull();
    expect(card!.startReady).toBe(true);
    expect(await handOver("AIS")).toEqual({
      questionLine: Q,
      startCheck: { ref: "chk.sig" },
      startPaths: { source: "MENU", menu: signedMenu(NUCLEAR_MENU), paths: [...pathPlanToStartPaths(pathPlanFromMenu(NUCLEAR_MENU, 3, false))],
        width: 3, chosen_by: "AIS" },
      ownWords: []
    });
  });
});

describe("Task 71: late lists merge in as new ideas (choose-f4)", () => {
  it("a late list at READY → one late merge with the menu so far; the paths stay, kp10 comes new at the end of more, the hand-over carries revision 2", async () => {
    await toReady();
    expect(server.merges).toHaveLength(1);
    await emit(lateList(3));
    expect(server.merges).toHaveLength(2);
    expect(server.merges[1]!.input).toEqual({
      question_line: Q, check_ref: "chk.sig", reading_level: "plain", lists: [signedList(3)], prior_menu: signedMenu(NUCLEAR_MENU)
    });
    expect(card!.lateLists).toEqual([signedList(3)]);
    // A Start while the late merge runs carries list 3 in late_lists.
    expect((await handOver("PERSON")).startPaths).toEqual({
      source: "MENU", menu: signedMenu(NUCLEAR_MENU), paths: TOP_FIVE, width: 5, chosen_by: "PERSON", late_lists: [signedList(3)]
    });
    await answerMerge(NUCLEAR_MENU_REV2);
    expect(card!.phase).toBe("READY");
    expect(card!.menu).toEqual(signedMenu(NUCLEAR_MENU_REV2));
    expect(keys(card!.plan!.paths)).toEqual(["kp01", "kp02", "kp03", "kp04", "kp05"]);
    expect(keys(card!.plan!.more)).toEqual(["kp06", "kp07", "kp08", "kp09", "kp10"]);
    expect(card!.plan!.more.at(-1)!.isNew).toBe(true);
    expect(card!.lateIdeas).toBe(1);
    expect(card!.lateLists).toEqual([]);
    expect((await handOver("PERSON")).startPaths).toEqual({
      source: "MENU", menu: signedMenu(NUCLEAR_MENU_REV2), paths: TOP_FIVE, width: 5, chosen_by: "PERSON"
    });
    expect(server.merges).toHaveLength(2);
    expect(server.lists).toHaveLength(1);
  });

  it("queued: a late list during a late merge waits, then goes alone in the next one with the newer menu; until then Start carries it", async () => {
    await toReady();
    await emit(lateList(3));
    await emit(lateList(4));
    expect(server.merges).toHaveLength(2);
    expect(server.merges[1]!.input.lists).toEqual([signedList(3)]);
    await answerMerge(NUCLEAR_MENU_REV2);
    expect(server.merges).toHaveLength(3);
    expect(server.merges[2]!.input).toEqual({
      question_line: Q, check_ref: "chk.sig", reading_level: "plain", lists: [signedList(4)], prior_menu: signedMenu(NUCLEAR_MENU_REV2)
    });
    expect((await handOver("PERSON")).startPaths).toEqual({
      source: "MENU", menu: signedMenu(NUCLEAR_MENU_REV2), paths: TOP_FIVE, width: 5, chosen_by: "PERSON", late_lists: [signedList(4)]
    });
    await answerMerge(NUCLEAR_MENU_REV3);
    expect(card!.menu!.menu.revision).toBe(3);
    expect(keys(card!.plan!.more)).toEqual(["kp06", "kp07", "kp08", "kp09", "kp10", "kp11"]);
    expect(card!.lateIdeas).toBe(2);
    expect(card!.lateLists).toEqual([]);
    expect(server.merges).toHaveLength(3);
  });

  it("a late list before the first menu waits for it, then is merged with that menu", async () => {
    await toReading();
    await emit(CHECK, list(1), list(2), cut(2), lateList(3));
    expect(server.merges).toHaveLength(1);
    expect(server.merges[0]!.input.lists).toEqual([signedList(1), signedList(2)]);
    // Before there is a menu every list is on its own, so a reload now keeps all three.
    expect(card!.lateLists).toEqual([signedList(1), signedList(2), signedList(3)]);
    await answerMerge();
    expect(server.merges).toHaveLength(2);
    expect(server.merges[1]!.input).toEqual({
      question_line: Q, check_ref: "chk.sig", reading_level: "plain", lists: [signedList(3)], prior_menu: signedMenu(NUCLEAR_MENU)
    });
  });

  it("a first merge past its deadline (the server's menu of list 1) → one late merge of list 2; a Start before it carries list 2; list 2's ideas then come under more, marked new", async () => {
    await toReading();
    await emit(CHECK, list(1), list(2), cut(2));
    await act(async () => { server.merges[0]!.answer({ source: "CODE", menu: signedMenu(LIST_ONE_MENU) }); });
    await flush();
    expect(card!.phase).toBe("READY");
    expect(keys(card!.plan!.paths)).toEqual(["kp01", "kp02", "kp03", "kp06"]);
    expect(server.merges).toHaveLength(2);
    expect(server.merges[1]!.input).toEqual({
      question_line: Q, check_ref: "chk.sig", reading_level: "plain", lists: [signedList(2)], prior_menu: signedMenu(LIST_ONE_MENU)
    });
    expect((await handOver("PERSON")).startPaths!.late_lists).toEqual([signedList(2)]);
    await answerMerge(LIST_TWO_MERGED);
    expect(keys(card!.plan!.paths)).toEqual(["kp01", "kp02", "kp03", "kp06"]);
    expect(keys(card!.plan!.more)).toEqual(["kp04", "kp05", "kp07", "kp08", "kp09"]);
    expect(card!.plan!.more.flatMap((path) => path.viewpoints.map((viewpoint) => viewpoint.key))).toEqual(["pt21", "pt22", "pt23", "pt25", "pt24"]);
    expect(card!.plan!.more.every((path) => path.isNew)).toBe(true);
    expect(card!.lateIdeas).toBe(5);
    expect(card!.lateLists).toEqual([]);
    expect("late_lists" in (await handOver("PERSON")).startPaths!).toBe(false);
  });

  it("a late merge answering NONE is asked once more with the same lists; NONE again keeps the menu, and the lists go with Start", async () => {
    await toReady();
    await emit(lateList(3));
    await answerMergeNone();
    expect(server.merges).toHaveLength(3);
    expect(server.merges[2]!.input).toEqual(server.merges[1]!.input);
    await answerMergeNone();
    expect(server.merges).toHaveLength(3);
    expect(card!.phase).toBe("READY");
    expect(card!.menu).toEqual(signedMenu(NUCLEAR_MENU));
    expect(keys(card!.plan!.more)).toEqual(["kp06", "kp07", "kp08", "kp09"]);
    expect(card!.lateIdeas).toBe(0);
    expect(card!.lateLists).toEqual([signedList(3)]);
    expect((await handOver("PERSON")).startPaths!.late_lists).toEqual([signedList(3)]);
    // A later list is merged by the next late merge, with the lists still held.
    await emit(lateList(4));
    expect(server.merges).toHaveLength(4);
    expect(server.merges[3]!.input.lists).toEqual([signedList(3), signedList(4)]);
  });

  it("a late merge that never answers is stopped after the page's late-merge wait and asked once more", async () => {
    vi.useFakeTimers();
    await toReady();
    await emit(lateList(3));
    await advance(START_PAGE_WAITS.lateMergeMs - 1);
    expect(server.merges).toHaveLength(2);
    await advance(1);
    expect(server.merges[1]!.signal!.aborted).toBe(true);
    expect(server.merges).toHaveLength(3);
    expect(server.merges[2]!.input).toEqual(server.merges[1]!.input);
    expect(card!.phase).toBe("READY");
    expect(server.lists[0]!.signal.aborted).toBe(false);
  });

  it("a late merge answered 409 START_PATHS_STALE → STALE, and no late merge after it", async () => {
    await toReady();
    await emit(lateList(3));
    await act(async () => { server.merges[1]!.fail(new ContractHttpError("SERVER_FAILURE", 409, START_PATHS_STALE, START_PATHS_STALE)); });
    await flush();
    expect(card!.phase).toBe("STALE");
    expect(card!.startReady).toBe(false);
    await emit(lateList(4));
    expect(server.merges).toHaveLength(2);
  });

  it("no late merge after revision 9: the list waits and goes with Start", async () => {
    await toReady({}, { ...NUCLEAR_MENU, revision: 9 });
    await emit(lateList(3));
    expect(server.merges).toHaveLength(1);
    expect(card!.lateLists).toEqual([signedList(3)]);
  });
});

describe("Task 71: combines are asked once (choose-d2, choose-f10)", () => {
  it("linking asks nothing; the button makes one call with the read line, the check and the menu id; written → COMBINED; Undo, and linking the same two again, ask nothing", async () => {
    await toReady();
    await dispatch(LINK_KP01_KP02);
    expect(card!.plan!.paths[0]!.wording).toBe("FALLBACK");
    expect(server.combines).toHaveLength(0);
    await dispatch({ type: "WRITE_JOINED", key: linkedWith("kp01").key });
    const writing = card!.plan!.paths[0]!;
    expect(writing.wording).toBe("WRITING");
    expect(server.combines).toHaveLength(1);
    expect(server.combines[0]!.input).toEqual({
      context: { kind: "MENU", question_line: Q, check_ref: "chk.sig", menu_id: "m".repeat(22) },
      reading_level: "plain",
      members: [...pathPlanCombineMembers(writing)]
    });
    await answerCombine();
    expect(card!.plan!.paths[0]).toMatchObject({ key: writing.key, wording: "COMBINED", title: WRITTEN.title, question: WRITTEN.question, combineRef: "cmb.sig" });
    await dispatch({ type: "UNDO" }, { type: "UNDO" });
    expect(keys(card!.plan!.paths)).toEqual(["kp01", "kp02", "kp03", "kp04", "kp05"]);
    // The words are there already, so linking the same two again shows them at once.
    await dispatch(LINK_KP01_KP02);
    expect(card!.plan!.paths[0]).toMatchObject({ wording: "COMBINED", title: WRITTEN.title, question: WRITTEN.question, combineRef: "cmb.sig" });
    expect(server.combines).toHaveLength(1);
  });

  it("NONE → FALLBACK and the next press asks again; past the combine wait → stopped, FALLBACK, and asked again next time", async () => {
    vi.useFakeTimers();
    await toReady();
    await linkAndWrite();
    await answerCombine({ source: "NONE", reason: "UNREADABLE" });
    expect(card!.plan!.paths[0]).toMatchObject({ wording: "FALLBACK", combineRef: null });
    await dispatch({ type: "WRITE_JOINED", key: linkedWith("kp01").key });
    expect(server.combines).toHaveLength(2);
    expect(card!.plan!.paths[0]!.wording).toBe("WRITING");
    await advance(START_PAGE_WAITS.combineMs - 1);
    expect(card!.plan!.paths[0]!.wording).toBe("WRITING");
    await advance(1);
    expect(server.combines[1]!.signal!.aborted).toBe(true);
    expect(card!.plan!.paths[0]).toMatchObject({ wording: "FALLBACK", combineRef: null });
    expect(card!.phase).toBe("READY");
    await dispatch({ type: "WRITE_JOINED", key: linkedWith("kp01").key });
    expect(server.combines).toHaveLength(3);
  });

  it("Start waits for a path still being written and goes as soon as it is written, with its combine reference", async () => {
    await toReady();
    await linkAndWrite();
    let given: V4StartHandOver | null = null;
    await act(async () => { void card!.handOver({ chosenBy: "PERSON", questionLine: Q }).then((result) => { given = result; }); });
    await flush();
    expect(given).toBeNull();
    await answerCombine();
    expect(given!.startPaths!.paths[0]).toEqual({ title: WRITTEN.title, question: WRITTEN.question,
      members: [{ viewpoint_id: "pt11" }, { viewpoint_id: "pt13" }], combine_ref: "cmb.sig" });
  });

  // Review of Task 71: a late merge may land while Start waits for a path being written. The hand-over then sends the
  // newer menu (which holds list 3), never the menu from before the wait with late_lists counted against the newer one:
  // that pair held list 3 nowhere, so its ideas never reached the debate.
  it("a late merge landing while Start waits for a path being written: the newer menu goes, and every list is in it or in late_lists", async () => {
    await toReady();
    await emit(lateList(3));
    expect(server.merges).toHaveLength(2);
    await linkAndWrite();
    let given: V4StartHandOver | null = null;
    await act(async () => { void card!.handOver({ chosenBy: "PERSON", questionLine: Q }).then((result) => { given = result; }); });
    await flush();
    expect(given).toBeNull();
    await answerMerge(NUCLEAR_MENU_REV2);
    await answerCombine();
    const sent = given!.startPaths!;
    expect(sent.menu).toEqual(signedMenu(NUCLEAR_MENU_REV2));
    expect("late_lists" in sent).toBe(false);
    const listNos = [...startListNosOfMenu(sent.menu.menu), ...(sent.late_lists ?? []).map((one) => one.list.list_no)];
    expect([...listNos].sort()).toEqual([1, 2, 3]);
    expect(sent.paths[0]!.combine_ref).toBe("cmb.sig");
  });

  it("three days at READY: still READY, the button still asks, and the hand-over keeps its check and its paths (answer Q8)", async () => {
    vi.useFakeTimers();
    await toReady();
    await advance(3 * DAY_MS);
    expect(card!.phase).toBe("READY");
    await linkAndWrite();
    expect(server.combines).toHaveLength(1);
    expect(server.combines[0]!.input.context).toEqual({ kind: "MENU", question_line: Q, check_ref: "chk.sig", menu_id: "m".repeat(22) });
    await answerCombine();
    const given = await handOver("PERSON");
    expect(given.startCheck).toEqual({ ref: "chk.sig" });
    expect(given.startPaths!.menu).toEqual(signedMenu(NUCLEAR_MENU));
    expect(given.startPaths!.paths[0]!.combine_ref).toBe("cmb.sig");
    expect(given.startPaths!.paths.slice(1)).toEqual(TOP_FIVE.slice(2));
    expect(server.lists).toHaveLength(1);
    expect(server.merges).toHaveLength(1);
  });

  it("STALE starts no combine, and a combine already asked finishes", async () => {
    await toReady();
    await linkAndWrite();
    await act(async () => { card!.markStale(); });
    await flush();
    expect(card!.phase).toBe("STALE");
    await answerCombine();
    expect(card!.plan!.paths[0]).toMatchObject({ wording: "COMBINED", combineRef: "cmb.sig" });
    await linkAndWrite("kp03", "kp04");
    // Nothing is written while the reading is stale, so nothing says that it is.
    expect(card!.plan!.paths.some((path) => path.wording === "WRITING")).toBe(false);
    expect(server.combines).toHaveLength(1);
  });

  it("a combine answered 409 START_PATHS_STALE → STALE", async () => {
    await toReady();
    await linkAndWrite();
    await act(async () => { server.combines[0]!.fail(new ContractHttpError("SERVER_FAILURE", 409, START_PATHS_STALE, START_PATHS_STALE)); });
    await flush();
    expect(card!.phase).toBe("STALE");
    expect(card!.startReady).toBe(false);
  });
});

describe("linked paths: who asks an AI, and when", () => {
  const MINE = { title: "Bills and dark weeks", question: "What would people pay, and would the lights stay on?" } as const;
  async function start(): Promise<() => V4StartHandOver | null> {
    let given: V4StartHandOver | null = null;
    await act(async () => { void card!.handOver({ chosenBy: "PERSON", questionLine: Q }).then((result) => { given = result; }); });
    await flush();
    return () => given;
  }

  it("ticking, linking, linking one more, taking out, taking apart and every Undo of them ask nothing", async () => {
    await toReady();
    await dispatch({ type: "UNTICK", key: "kp05" }, { type: "TICK", key: "kp06", max: 7 }, LINK_KP01_KP02);
    await dispatch({ type: "LINK", key: "kp03", withKey: linkedWith("kp01").key });
    await dispatch({ type: "TAKE_OUT", key: "kp01" });
    await dispatch({ type: "TAKE_APART", key: linkedWith("kp03").key });
    await dispatch({ type: "UNDO" }, { type: "UNDO" }, { type: "UNDO" }, { type: "UNDO" }, { type: "UNDO" }, { type: "UNDO" });
    expect(card!.plan!.undo).toEqual([]);
    expect(server.combines).toHaveLength(0);
    expect(server.fits).toHaveLength(0);
  });

  it("Start asks once for each linked path without words, waits for them, and sends the AI's words", async () => {
    await toReady();
    await dispatch(LINK_KP01_KP02, { type: "LINK", key: "kp03", withKey: "kp04" });
    const steps = card!.plan!.undo.length;
    const given = await start();
    expect(server.combines).toHaveLength(2);
    expect(card!.plan!.paths.filter((path) => path.wording === "WRITING")).toHaveLength(2);
    expect(given()).toBeNull();
    await act(async () => {
      server.combines[0]!.answer(WRITTEN);
      server.combines[1]!.answer({ ...WRITTEN, title: "Safety and saving", combine_ref: "cmb2.sig" });
    });
    await flush();
    expect(given()!.startPaths!.paths.map((path) => path.combine_ref)).toEqual(["cmb.sig", "cmb2.sig", undefined]);
    // Start's asking is no change of the person's: Undo has nothing more to take back.
    expect(card!.plan!.undo).toHaveLength(steps);
  });

  it("a linked path already written is not asked again at Start; one more path linked to it is", async () => {
    await toReady();
    await linkAndWrite();
    await answerCombine();
    expect((await handOver("PERSON")).startPaths!.paths[0]!.combine_ref).toBe("cmb.sig");
    expect(server.combines).toHaveLength(1);
    await dispatch({ type: "LINK", key: "kp03", withKey: linkedWith("kp01").key });
    expect(server.combines).toHaveLength(1);
    const given = await start();
    expect(server.combines).toHaveLength(2);
    expect(server.combines[1]!.input.members).toHaveLength(linkedWith("kp03").viewpoints.length);
    await answerCombine({ ...WRITTEN, title: "All three", combine_ref: "cmb3.sig" });
    expect(given()!.startPaths!.paths[0]).toMatchObject({ title: "All three", combine_ref: "cmb3.sig" });
  });

  it("words the person changed are never replaced: not at Start, not when a path is linked after them", async () => {
    await toReady();
    await linkAndWrite();
    await answerCombine();
    await dispatch({ type: "SET_JOINED_WORDS", key: linkedWith("kp01").key, ...MINE });
    await dispatch({ type: "LINK", key: "kp03", withKey: linkedWith("kp01").key });
    const given = await handOver("PERSON");
    expect(server.combines).toHaveLength(1);
    expect(given.startPaths!.paths[0]).toMatchObject(MINE);
    expect(given.startPaths!.paths[0]!.combine_ref).toBeUndefined();
    // They are read with the rest of what the person typed.
    expect(given.ownWords).toEqual(expect.arrayContaining([MINE.title, MINE.question]));
  });

  it("the person's own words, held while an AI writes in their place at their press, are among what Start reads, and are back when no words come", async () => {
    vi.useFakeTimers();
    await toReady();
    await dispatch(LINK_KP01_KP02);
    await dispatch({ type: "WRITE_MYSELF", key: linkedWith("kp01").key });
    await dispatch({ type: "SET_JOINED_WORDS", key: linkedWith("kp01").key, ...MINE });
    await dispatch({ type: "LINK", key: "kp03", withKey: linkedWith("kp01").key });
    expect(server.combines).toHaveLength(0);
    await dispatch({ type: "WRITE_JOINED", key: linkedWith("kp01").key });
    expect(card!.plan!.paths[0]!.wording).toBe("WRITING");
    expect(server.combines).toHaveLength(1);
    const given = await start();
    await advance(START_PAGE_WAITS.combineMs);
    expect(given()!.startPaths!.paths[0]).toMatchObject(MINE);
    expect(given()!.ownWords).toEqual(expect.arrayContaining([MINE.title, MINE.question]));
  });

  it("no words at Start (none, a failure, no answer in time): it goes with the joined words, never held back", async () => {
    vi.useFakeTimers();
    for (const [n, way] of (["NONE", "FAIL", "SILENT"] as const).entries()) {
      if (root !== null) await act(async () => root!.unmount());
      host?.remove();
      await toReady();
      await dispatch(LINK_KP01_KP02);
      const joined = { title: card!.plan!.paths[0]!.title, question: card!.plan!.paths[0]!.question };
      const given = await start();
      expect(server.combines).toHaveLength(n + 1);
      if (way === "NONE") await answerCombine({ source: "NONE", reason: "UNREADABLE" });
      if (way === "FAIL") await act(async () => { server.combines.at(-1)!.fail(new TypeError("Failed to fetch")); });
      await advance(way === "SILENT" ? START_PAGE_WAITS.combineMs : 0);
      expect(given(), way).not.toBeNull();
      expect(given()!.startPaths!.paths[0], way).toMatchObject(joined);
      expect(given()!.startPaths!.paths[0]!.combine_ref, way).toBeUndefined();
    }
  });

  it("Undo of the press on the button takes the AI's words away again, and pressing again asks nothing new", async () => {
    await toReady();
    await linkAndWrite();
    await answerCombine();
    await dispatch({ type: "UNDO" });
    expect(linkedWith("kp01").wording).toBe("FALLBACK");
    expect(server.combines).toHaveLength(1);
    await dispatch({ type: "WRITE_JOINED", key: linkedWith("kp01").key });
    expect(linkedWith("kp01")).toMatchObject({ wording: "COMBINED", title: WRITTEN.title });
    expect(server.combines).toHaveLength(1);
  });

  it("an Undo back to a writing whose call has ended asks nothing: the path has no words yet, and is not shown as being written", async () => {
    await toReady();
    await linkAndWrite();
    await dispatch({ type: "TAKE_APART", key: linkedWith("kp01").key });
    await answerCombine({ source: "NONE", reason: "UNREADABLE" });
    await dispatch({ type: "UNDO" });
    expect(linkedWith("kp01").wording).toBe("FALLBACK");
    expect(server.combines).toHaveLength(1);
  });

  it("an Undo back to a writing whose call still runs waits for it, and its words land", async () => {
    await toReady();
    await linkAndWrite();
    await dispatch({ type: "TAKE_APART", key: linkedWith("kp01").key });
    await dispatch({ type: "UNDO" });
    expect(linkedWith("kp01").wording).toBe("WRITING");
    await answerCombine();
    expect(linkedWith("kp01")).toMatchObject({ wording: "COMBINED", title: WRITTEN.title });
    expect(server.combines).toHaveLength(1);
  });

  it("an own path a full list left unticked is kept: the refusal comes with the changed list", async () => {
    await toReady();
    await dispatch({ type: "TICK_FIRST", count: 7 });
    let refusal: string | null = null;
    await act(async () => { refusal = card!.dispatch({ type: "ADD_OWN_PATH", text: "Fish in the Danube", max: 7 }); });
    expect(refusal).toBe("PATHS_FULL");
    expect(pathPlanRows(card!.plan!).at(-1)).toMatchObject({ kind: "PATH", n: null });
    expect(card!.plan!.more.some((path) => path.question === "Fish in the Danube")).toBe(true);
  });

  it("Start sends the smallest width offered that holds the ticked paths; Free never more than 3", async () => {
    await toReady();
    expect((await handOver("PERSON")).startPaths!.width).toBe(5);
    await dispatch({ type: "TICK", key: "kp06", max: 7 });
    expect((await handOver("PERSON")).startPaths!.width).toBe(7);
    await dispatch({ type: "TICK_FIRST", count: 3 }, { type: "UNTICK", key: "kp03" });
    expect((await handOver("PERSON")).startPaths!.width).toBe(3);
    // The site changed the widths it offers while the list was open: one it offers now is sent.
    await rerender({ room: { ...ROOM, widths: { options: [4, 6], default: 4 } } });
    expect((await handOver("PERSON")).startPaths!.width).toBe(4);
    await act(async () => root!.unmount());
    host?.remove();
    await toReady({ freePlan: true, room: FREE_ROOM });
    await dispatch({ type: "UNTICK", key: "kp03" });
    expect((await handOver("PERSON")).startPaths!.width).toBe(3);
  });

  it("linking alone is a change the page keeps", async () => {
    await toReady();
    expect(card!.shaped).toBe(false);
    await dispatch(LINK_KP01_KP02);
    expect(card!.shaped).toBe(true);
  });
});

describe("Task 71: the own-path fit", () => {
  const OWN = "Fish farming near the plants?";
  /** fitOwn asked inside act; its answer stays a promise (wrapped, so awaiting the ask does not wait for the answer). */
  async function askFit(text = OWN): Promise<Readonly<{ answer: Promise<string | null> }>> {
    let fit: Promise<string | null> | null = null;
    await act(async () => { fit = card!.fitOwn(text); });
    return { answer: fit! };
  }

  it("the key of a path on the list, for the trimmed words", async () => {
    await toReady();
    const fit = (await askFit(`  ${OWN}  `)).answer;
    expect(server.fits[0]!.input.own_text).toBe(OWN);
    await act(async () => { server.fits[0]!.answer({ source: "AI", fits_key: "kp04" }); });
    expect(await fit).toBe("kp04");
    expect(card!.phase).toBe("READY");
  });

  it("NONE → null", async () => {
    await toReady();
    const fit = (await askFit()).answer;
    await act(async () => { server.fits[0]!.answer({ source: "NONE", reason: "DEADLINE" }); });
    expect(await fit).toBeNull();
  });

  it("a key not on the list (kp08 waits under more) → null", async () => {
    await toReady();
    const fit = (await askFit()).answer;
    await act(async () => { server.fits[0]!.answer({ source: "AI", fits_key: "kp08" }); });
    expect(await fit).toBeNull();
  });

  it("before the check, at CHECKED, and with none and no check: null, nothing asked", async () => {
    await mount();
    let fit = (await askFit()).answer;
    expect(server.fits).toHaveLength(0);
    expect(await fit).toBeNull();
    await emitCheck(CHECK, end("DONE"));
    expect(card!.phase).toBe("CHECKED");
    fit = (await askFit()).answer;
    expect(server.fits).toHaveLength(0);
    expect(await fit).toBeNull();
    await rerender({ questionLine: `${Q} Again.` });
    await emitCheck(none("OFF"), end("NONE"));
    expect(card!.phase).toBe("NONE");
    fit = (await askFit()).answer;
    expect(server.fits).toHaveLength(0);
    expect(await fit).toBeNull();
  });

  it("on a stale reading: null, nothing asked", async () => {
    await toReady();
    await act(async () => { card!.markStale(); });
    await flush();
    const fit = (await askFit()).answer;
    expect(server.fits).toHaveLength(0);
    expect(await fit).toBeNull();
  });
});

describe("Task 71: nothing on step 2 is read again (read-d2, choose-d2)", () => {
  it("the box is read only at requestLists: what the page does to its box later asks nothing, changes no phase and leaves listsFor as it was", async () => {
    await toReady();
    expect(card!.listsFor).toEqual({ line: Q, answers: [] });
    const box = `${Q}\n\nWhich region? The north.\nAnd the south too.`;
    await rerender({ box: { line: box, answers: [NORTH] } });
    expect(card!.listsFor).toEqual({ line: Q, answers: [] });
    expect(card!.reading).toMatchObject({ listsAsked: true, listsFor: { line: Q, answers: [] } });
    const given = await handOver("PERSON", box);
    expect(given.questionLine).toBe(box);
    expect(card!.phase).toBe("READY");
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
    expect(server.merges).toHaveLength(1);
    expect(server.combines).toHaveLength(0);
    expect(server.fits).toHaveLength(0);
  });

  it("Back, then Next with the same line at READY asks nothing again", async () => {
    await toReady();
    const plan = card!.plan;
    await rerender({ active: false });
    await rerender({ active: true });
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("READY");
    expect(card!.plan).toBe(plan);
  });

  it("Back, then Next with the same line at CHECKED asks nothing again, and the press then asks the lists", async () => {
    await mount();
    await emitCheck(CHECK, end("DONE"));
    await rerender({ active: false });
    await rerender({ active: true });
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(0);
    expect(card!.phase).toBe("CHECKED");
    await requestLists();
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input).toEqual(LISTS_INPUT);
  });

  it("a swapped question goes as question_swap {card_id, original_question_line}", async () => {
    await toReady();
    await dispatch({ type: "MAKE_MY_QUESTION", cardId: "cd1", originalQuestion: Q });
    expect((await handOver("PERSON")).startPaths!.question_swap).toEqual({ card_id: "cd1", original_question_line: Q });
  });
});

describe("Task 71: a stale reading is read again on Back, then Next (read-f1)", () => {
  it("markStale(), then inactive and active again with the same line → one check post, CHECKED, and READY again after the press", async () => {
    await toReady();
    await act(async () => { card!.markStale(); });
    await flush();
    await rerender({ active: false });
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("STALE");
    await rerender({ active: true });
    expect(server.checks).toHaveLength(2);
    expect(server.checks[1]!.input).toEqual({ question_line: Q, site_language: "en", reading_level: "plain" });
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("CHECKING");
    expect(card!.plan).toBeNull();
    expect(card!.listsFor).toBeNull();
    await emitCheck(checkOf("chk2.sig"), end("DONE"));
    expect(card!.phase).toBe("CHECKED");
    await requestLists();
    expect(server.lists).toHaveLength(2);
    expect(server.lists[1]!.input).toEqual({ ...LISTS_INPUT, check: "chk2.sig" });
    await emit(checkOf("chk2.sig"), list(1), list(2), cut(2));
    await answerMerge();
    expect(card!.phase).toBe("READY");
    expect(card!.startReady).toBe(true);
    expect((await handOver("PERSON")).startCheck).toEqual({ ref: "chk2.sig" });
    await rerender({ active: false });
    await rerender({ active: true });
    expect(server.checks).toHaveLength(2);
    expect(server.lists).toHaveLength(2);
  });
});

describe("Task 71: \"Use my words instead\" (ask-f13)", () => {
  it("after USE_REWRITE, keepMyWords() gives the original words and reads them fresh with KEEP_MINE; the offer does not come back", async () => {
    await mount();
    await emitCheck({ event: "language_offer", data: { offer: OFFER } }, end("LANGUAGE_CHOICE"));
    await endCheck();
    await act(async () => { card!.chooseLanguage("USE_REWRITE"); });
    await flush();
    await checkAndAsk(checkOf("chk2.sig"));
    await emit(checkOf("chk2.sig"), list(1), cut(1));
    await answerMerge();
    expect(card!.phase).toBe("READY");
    expect(card!.checkedLine).toBe(REWRITE);
    const rewritten = card!.plan;
    let kept: string | null = null;
    await act(async () => { kept = card!.keepMyWords(); });
    expect(kept).toBe(Q);
    await rerender({ questionLine: Q });
    expect(server.checks).toHaveLength(3);
    expect(server.checks[2]!.input).toEqual({ question_line: Q, site_language: "en", reading_level: "plain",
      question_language_choice: { check_ref: "offer.sig", choice: "KEEP_MINE" } });
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("CHECKING");
    expect(card!.plan).toBeNull();
    expect(card!.menu).toBeNull();
    expect(card!.progress).toBeNull();
    expect(card!.lateLists).toEqual([]);
    expect(card!.listsFor).toBeNull();
    await emitCheck({ event: "language_offer", data: { offer: OFFER } });
    expect(card!.phase).toBe("CHECKING");
    expect(card!.languageOffer).toBeNull();
    await checkAndAsk(checkOf("chk3.sig"));
    expect(card!.checkedLine).toBe(Q);
    expect(server.lists).toHaveLength(2);
    expect(server.lists[1]!.input).toEqual({ ...LISTS_INPUT, check: "chk3.sig",
      question_language_choice: { check_ref: "offer.sig", choice: "KEEP_MINE" } });
    await emit(checkOf("chk3.sig"), list(1), cut(1));
    expect(server.merges[1]!.input.question_line).toBe(Q);
    expect(server.merges[1]!.input.check_ref).toBe("chk3.sig");
    await answerMerge();
    expect(card!.phase).toBe("READY");
    expect(card!.plan).not.toBe(rewritten);
    expect((await handOver("PERSON")).startCheck).toEqual({ ref: "chk3.sig" });
    let again: string | null = "unset";
    await act(async () => { again = card!.keepMyWords(); });
    expect(again).toBeNull();
    expect(server.checks).toHaveLength(3);
    expect(server.lists).toHaveLength(2);
  });

  it("keepMyWords() with no rewrite accepted → null and no request", async () => {
    await toReady();
    let kept: string | null = "unset";
    await act(async () => { kept = card!.keepMyWords(); });
    expect(kept).toBeNull();
    await act(async () => root!.unmount());
    host?.remove();
    await mount({ questionLine: `${Q} Again.` });
    await emitCheck({ event: "language_offer", data: { offer: OFFER } }, end("LANGUAGE_CHOICE"));
    kept = "unset";
    await act(async () => { kept = card!.keepMyWords(); });
    expect(kept).toBeNull();
    await act(async () => { card!.chooseLanguage("KEEP_MINE"); });
    await flush();
    kept = "unset";
    await act(async () => { kept = card!.keepMyWords(); });
    expect(kept).toBeNull();
    expect(server.checks).toHaveLength(3);
    expect(server.lists).toHaveLength(1);
    expect(card!.phase).toBe("CHECKING");
  });
});

describe("Task 71: shaped, for the page's leave rule (Task 76c)", () => {
  it("false at READY, true after a REMOVE, false after its UNDO, true after ADD_OWN", async () => {
    await toReady();
    expect(card!.shaped).toBe(false);
    await dispatch({ type: "REMOVE", key: "kp05" });
    expect(card!.shaped).toBe(true);
    await dispatch({ type: "UNDO" });
    expect(card!.shaped).toBe(false);
    // The list is full at How wide 5: the person's own path takes kp05's place.
    await dispatch({ type: "ADD_OWN", text: "Fish farming near the plants?", intoPathKey: null, swapWithKey: "kp05" });
    expect(card!.plan!.paths.at(-1)!.tag).toBe("ADDED_BY_YOU");
    expect(card!.shaped).toBe(true);
  });

  it("the hook adds no beforeunload listener", async () => {
    const listen = vi.spyOn(window, "addEventListener");
    await toReady();
    await dispatch({ type: "REMOVE", key: "kp05" }, { type: "ADD_OWN", text: "Fish farming near the plants?", intoPathKey: null });
    expect(card!.shaped).toBe(true);
    expect(listen.mock.calls.some(([type]) => type === "beforeunload")).toBe(false);
  });
});

describe("intent first, Task 8: writing the paths again", () => {
  const MENU_B: StartMenu = { ...NUCLEAR_MENU, menu_id: "n".repeat(22) };

  it("answersChanged compares the box and the answers with the material the list was written for, as the server's box hash does", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    expect(card!.answersChanged).toBe(false);
    // Spaces around the line and the care mark are not part of the material.
    await rerender({ box: { line: `  ${Q} `, answers: [{ ...NORTH, cares: true }] } });
    expect(card!.answersChanged).toBe(false);
    await rerender({ box: { line: Q, answers: [NORTH, BY_2050] } });
    expect(card!.answersChanged).toBe(true);
    await rerender({ box: { line: Q, answers: [{ ...NORTH, assumed: true }] } });
    expect(card!.answersChanged).toBe(true);
    await rerender({ box: { line: `${Q} Today.`, answers: [NORTH] } });
    expect(card!.answersChanged).toBe(true);
  });

  it("writeAgain does nothing when nothing changed, or before a list landed", async () => {
    await toReading({ box: { line: Q, answers: [NORTH] } });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    expect(server.lists).toHaveLength(1);
    await emit(CHECK, list(1), cut(1));
    await answerMerge();
    await rerender({ box: { line: Q, answers: [NORTH] } });
    await act(async () => { card!.writeAgain(); });
    expect(server.lists).toHaveLength(1);
  });

  it("while a Start is pressed (holdMenu), the new list waits; it replaces the old one once the hold ends", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    expect(card!.writingAgain).toBe(true);
    await rerender({ holdMenu: true });
    await emit(CHECK, list(1), cut(1));
    await answerMerge(MENU_B);
    expect(card!.menu!.menu.menu_id).toBe(NUCLEAR_MENU.menu_id);
    const held = await handOver("PERSON");
    expect(held.startPaths?.menu?.menu.menu_id).toBe(NUCLEAR_MENU.menu_id);
    await rerender({ holdMenu: false });
    expect(card!.menu!.menu.menu_id).toBe(MENU_B.menu_id);
    expect(card!.listsFor).toEqual({ line: Q, answers: [BY_2050] });
    expect(card!.writingAgain).toBe(false);
    expect(card!.answersChanged).toBe(false);
  });

  it("a late list of the new reading merges into the new menu with the new answers; the old reading's lists are never sent with it", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    await emit(CHECK, list(1), cut(1));
    await answerMerge(MENU_B);
    expect(card!.menu!.menu.menu_id).toBe(MENU_B.menu_id);
    await emit(lateList(3));
    const late = server.merges.at(-1)!.input;
    expect(late.prior_menu?.menu.menu_id).toBe(MENU_B.menu_id);
    expect(late.clarify).toEqual({ answers: [BY_2050] });
    expect(late.lists.map((one) => one.list.list_no)).toEqual([3]);
  });
});

describe("intent first, Task 8 review: a write-again that brings no new list", () => {
  const MENU_B: StartMenu = { ...NUCLEAR_MENU, menu_id: "n".repeat(22) };
  /** The list landed for NORTH, BY_2050 ticked since, and "write again" pressed: its lists call is the latest. */
  async function writing(over: Partial<Input> = {}): Promise<void> {
    await toReady({ box: { line: Q, answers: [NORTH] }, ...over });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    expect(card!.writingAgain).toBe(true);
    expect(server.lists).toHaveLength(2);
  }
  /** The old list stands, Start works with it, and the line can be pressed again. */
  function oldListStands(): void {
    expect(card!.phase).toBe("READY");
    expect(card!.menu!.menu.menu_id).toBe(NUCLEAR_MENU.menu_id);
    expect(card!.startReady).toBe(true);
    expect(card!.writingAgain).toBe(false);
    expect(card!.answersChanged).toBe(true);
  }

  it("a second 409 START_PATHS_STALE (after the silent check) ends only the write-again", async () => {
    await writing();
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    expect(server.checks).toHaveLength(2);
    await emitCheck(checkOf("chk2.sig"), end("DONE"));
    expect(server.lists).toHaveLength(3);
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    oldListStands();
    expect(card!.againLine).toBeNull();
    await act(async () => { card!.writeAgain(); });
    await flush();
    expect(server.lists).toHaveLength(4);
  });

  it("a language offer on the silent check ends only the write-again", async () => {
    await writing();
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    await emitCheck({ event: "language_offer", data: { offer: OFFER } }, end("LANGUAGE_CHOICE"));
    oldListStands();
    expect(card!.languageOffer).toBeNull();
    expect(server.lists).toHaveLength(2);
  });

  it("a stale merge ends only the write-again", async () => {
    await writing();
    await emit(CHECK, list(1), cut(1));
    await act(async () => { server.merges.at(-1)!.fail(STALE_409()); });
    await flush();
    oldListStands();
  });

  it("a 409 on a reopened question read under an accepted rewrite (no silent check to ask) ends only the write-again", async () => {
    const kept = {
      v: 1, readLine: REWRITE, box: { text: REWRITE, placed: [] }, sentGoal: { answers: [], matters: "" }, clarify: null,
      check: { ref: "chk.sig", original_question_line: Q }, menu: signedMenu(NUCLEAR_MENU), lists: [], lateLists: [], end: "READY",
      plan: pathPlanFromMenu(NUCLEAR_MENU, 5, false), width: 5, mode: "NORMAL", carryOn: false, listsAsked: true,
      listsFor: { line: REWRITE, answers: [NORTH] }
    } as unknown as V4StartKept;
    await mount({ kept, box: { line: REWRITE, answers: [NORTH] } });
    expect(card!.phase).toBe("READY");
    expect(server.checks).toHaveLength(0);
    await rerender({ box: { line: REWRITE, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    expect(server.lists).toHaveLength(1);
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    expect(server.checks).toHaveLength(0);
    oldListStands();
  });

  it("the reasons an existing line says truly beside the old list: signed out, offline (round 2: not the quota, whose line says Start waits)", async () => {
    await writing();
    await act(async () => { lastLists().fail(new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED")); });
    await flush();
    oldListStands();
    expect(card!.againLine).toBe("SIGNED_OUT");
    await act(async () => { card!.writeAgain(); });
    await flush();
    expect(card!.againLine).toBeNull();
    await act(async () => { lastLists().fail(new TypeError("Failed to fetch")); });
    await flush();
    expect(card!.againLine).toBe("OFFLINE");
    await act(async () => { card!.writeAgain(); });
    await flush();
    await emit(none("POOL_EMPTY") as unknown as StartListsEvent);
    oldListStands();
    // Round 2: the quota's line says "Start works again once it resets", untrue while Start goes with the old list.
    expect(card!.againLine).toBeNull();
  });

  it("no line for the other ends (the debate would not choose its own paths: the old list stands), nor with a refusal", async () => {
    await writing();
    await emit(none("NO_LISTS") as unknown as StartListsEvent);
    oldListStands();
    expect(card!.againLine).toBeNull();
    await act(async () => { card!.writeAgain(); });
    await flush();
    await emit({ event: "none", data: { reason: "CHECK_UNAVAILABLE" } });
    expect(card!.againLine).toBeNull();
    await act(async () => { card!.writeAgain(); });
    await flush();
    await emit({ event: "refused", data: { status: 422, body: { error: QUESTION_NOT_STARTED, message: QUESTION_NOT_STARTED, kind: "WEAPONS",
      screen: "REFUSE", emergency_number: false } } }, { event: "end", data: { reason: "REFUSED" } });
    oldListStands();
    expect(card!.refusal).not.toBeNull();
    expect(card!.againLine).toBeNull();
  });

  it("offline, the press posts nothing and says so; back online the line goes", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    const onLine = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      await act(async () => { card!.writeAgain(); });
      await flush();
      expect(server.lists).toHaveLength(1);
      oldListStands();
      expect(card!.againLine).toBe("OFFLINE");
    } finally {
      delete (navigator as { onLine?: boolean }).onLine;
      if (onLine !== undefined) Object.defineProperty(Navigator.prototype, "onLine", onLine);
    }
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await flush();
    expect(card!.againLine).toBeNull();
  });

  it("what the person typed comes with the new list: their own path and their words in a path of the AI's, sent at Start", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    const last = card!.plan!.paths[4]!.key;
    const first = card!.plan!.paths[0]!.key;
    await dispatch({ type: "ADD_OWN", text: "What about the workers in Cernavoda?", intoPathKey: null, swapWithKey: last },
      { type: "ADD_OWN", text: "And the river water in summer?", intoPathKey: first });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    await emit(CHECK, list(1), cut(1));
    await answerMerge(MENU_B);
    expect(card!.menu!.menu.menu_id).toBe(MENU_B.menu_id);
    const paths = card!.plan!.paths;
    expect(paths).toHaveLength(5);
    expect(paths.slice(0, 2).map((path) => path.question)).toEqual(["And the river water in summer?", "What about the workers in Cernavoda?"]);
    expect(paths.slice(2).every((path) => path.wording === "AI")).toBe(true);
    const sent = (await handOver("PERSON")).startPaths!;
    expect(sent.menu!.menu.menu_id).toBe(MENU_B.menu_id);
    expect(sent.paths.slice(0, 2).map((path) => path.members)).toEqual([[{ own_text: "And the river water in summer?" }],
      [{ own_text: "What about the workers in Cernavoda?" }]]);
    // The keys are new: none of the old plan's own keys meets a key of the new one twice.
    const keys = [...card!.plan!.paths, ...card!.plan!.more].map((path) => path.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("pathPlanWithOwnFrom: an own path in \"+ N more\" stays there; with nothing typed the new plan is as written", () => {
    const fresh = pathPlanFromMenu(MENU_B, 5, false);
    const old = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
    expect(pathPlanWithOwnFrom(fresh, old)).toEqual({ plan: fresh, leftOut: 0 });
    expect(pathPlanWithOwnFrom(fresh, old).plan).toBe(fresh);
    const added = pathPlanReduce(old, { type: "ADD_OWN", text: "My own path", intoPathKey: null, swapWithKey: old.paths[0]!.key }).plan;
    const narrowed = { ...added, paths: added.paths.slice(1), more: [added.paths[0]!, ...added.more] };
    const { plan: carried, leftOut } = pathPlanWithOwnFrom(fresh, narrowed);
    expect(leftOut).toBe(0);
    expect(carried.paths).toEqual(fresh.paths);
    expect(carried.more[0]!.question).toBe("My own path");
    expect(carried.more.length).toBe(fresh.more.length + 1);
  });
});

describe("intent first, Task 8 review, round 2", () => {
  const MENU_B: StartMenu = { ...NUCLEAR_MENU, menu_id: "n".repeat(22) };
  const REFUSAL: StartListsEvent = { event: "refused", data: { status: 422, body: { error: QUESTION_NOT_STARTED, message: QUESTION_NOT_STARTED,
    kind: "WEAPONS", screen: "REFUSE", emergency_number: false } } };
  /** A write-again whose first lists call was refused 409 and whose silent re-check signed chk2.sig: its second lists call is out. */
  async function rechecked(): Promise<void> {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    expect(server.checks).toHaveLength(2);
    await emitCheck(checkOf("chk2.sig"), end("DONE"));
    expect(server.lists).toHaveLength(3);
    expect(lastLists().input.check).toBe("chk2.sig");
  }
  /** What Start sends now: the check and the menu. */
  async function sent(): Promise<Readonly<{ check: string | undefined; menu: string | undefined }>> {
    const given = await handOver("PERSON");
    return { check: given.startCheck?.ref, menu: given.startPaths?.menu?.menu.menu_id };
  }

  it("the silent re-check of a write-again stays its own: a second 409 after it, and Start sends the old check with the old menu", async () => {
    await rechecked();
    expect(await sent()).toEqual({ check: "chk.sig", menu: NUCLEAR_MENU.menu_id });
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    expect(card!.phase).toBe("READY");
    expect(await sent()).toEqual({ check: "chk.sig", menu: NUCLEAR_MENU.menu_id });
  });

  it("… and the same after its lists end with none, or are refused", async () => {
    await rechecked();
    await emit({ event: "none", data: { reason: "NO_LISTS" } });
    expect(await sent()).toEqual({ check: "chk.sig", menu: NUCLEAR_MENU.menu_id });
    await act(async () => { root?.unmount(); });
    root = null;
    host?.remove();
    host = null;
    server.checks = [];
    server.lists = [];
    server.merges = [];
    await rechecked();
    await emit(REFUSAL, { event: "end", data: { reason: "REFUSED" } });
    expect(card!.refusal).not.toBeNull();
    expect(await sent()).toEqual({ check: "chk.sig", menu: NUCLEAR_MENU.menu_id });
  });

  it("the new check goes in with the new menu: its merge reads it, and after the swap Start sends the new check with the new menu", async () => {
    await rechecked();
    await emit(checkOf("chk2.sig"), list(1), cut(1));
    expect(server.merges.at(-1)!.input.check_ref).toBe("chk2.sig");
    expect(await sent()).toEqual({ check: "chk.sig", menu: NUCLEAR_MENU.menu_id });
    await answerMerge(MENU_B);
    expect(await sent()).toEqual({ check: "chk2.sig", menu: MENU_B.menu_id });
  });

  it("a 409 on the silent check itself ends only the write-again: the old list, Start and the old check stay", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    await act(async () => { lastLists().fail(STALE_409()); });
    await flush();
    await act(async () => { lastCheck().fail(STALE_409()); });
    await flush();
    expect(card!.phase).toBe("READY");
    expect(card!.startReady).toBe(true);
    expect(card!.writingAgain).toBe(false);
    expect(card!.answersChanged).toBe(true);
    expect(card!.againLine).toBeNull();
    expect(await sent()).toEqual({ check: "chk.sig", menu: NUCLEAR_MENU.menu_id });
  });

  it("the signed-out line of a write-again goes when the page's session read says signed in again", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] }, signedIn: true });
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    await act(async () => { lastLists().fail(new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED")); });
    await flush();
    expect(card!.againLine).toBe("SIGNED_OUT");
    await rerender({ signedIn: false });
    expect(card!.againLine).toBe("SIGNED_OUT");
    await rerender({ signedIn: true });
    expect(card!.againLine).toBeNull();
  });

  /** A plan with the person's own paths put in, each in the place of the list's first AI path. */
  const withOwn = (plan: ReturnType<typeof pathPlanFromMenu>, texts: readonly string[]) => texts.reduce((now, text) => {
    const ai = now.paths.find((path) => path.wording === "AI")!;
    return pathPlanReduce(now, { type: "ADD_OWN", text, intoPathKey: null, swapWithKey: ai.key }).plan;
  }, plan);

  it("Free with three own paths: the new plan stays within Free's three, all three kept, and Start's paths pass the contract", async () => {
    const old = withOwn(pathPlanFromMenu(NUCLEAR_MENU, 3, true), ["Own one?", "Own two?", "Own three?"]);
    expect(old.paths.map((path) => path.question)).toEqual(["Own one?", "Own two?", "Own three?"]);
    const { plan, leftOut } = pathPlanWithOwnFrom(pathPlanFromMenu(MENU_B, 3, true), old);
    expect(leftOut).toBe(0);
    expect(plan.paths.map((path) => path.question)).toEqual(["Own one?", "Own two?", "Own three?"]);
    expect(plan.paths.length).toBeLessThanOrEqual(3);
    const body = { source: "MENU", menu: signedMenu(MENU_B), paths: [...pathPlanToStartPaths(plan)], width: plan.width, chosen_by: "PERSON" };
    expect(StartPathsSchema.safeParse(body).success).toBe(true);
  });

  it("round 3: an own path on the list asking what a path of the new menu in \"+ N more\" asks stays chosen; the menu path stays off the list", () => {
    const fresh = pathPlanFromMenu(MENU_B, 5, false);
    const menuQuestion = fresh.more[0]!.question;
    const old = withOwn(pathPlanFromMenu(NUCLEAR_MENU, 5, false), [` ${menuQuestion} `, "Something else?"]);
    const { plan, leftOut } = pathPlanWithOwnFrom(fresh, old);
    expect(leftOut).toBe(0);
    expect(plan.paths.slice(0, 2).map((path) => [path.question, path.wording])).toEqual([[menuQuestion, "PERSON"], ["Something else?", "PERSON"]]);
    expect(plan.paths).toHaveLength(5);
    expect(plan.more.filter((path) => path.question === menuQuestion).map((path) => path.wording)).toEqual(["AI"]);
    expect(pathPlanToStartPaths(plan)[0]!.members).toEqual([{ own_text: menuQuestion }]);
  });

  it("round 3: a path of the new menu that would land on the list asking a carried own path's words waits in \"+ N more\"", () => {
    const fresh = pathPlanFromMenu(MENU_B, 5, false);
    const onListQuestion = fresh.paths[3]!.question;
    const old = withOwn(pathPlanFromMenu(NUCLEAR_MENU, 5, false), ["Mine first?", onListQuestion]);
    const { plan } = pathPlanWithOwnFrom(fresh, old);
    const listed = plan.paths.map((path) => path.question);
    expect(listed.filter((question) => question === onListQuestion)).toHaveLength(1);
    expect(plan.paths.find((path) => path.question === onListQuestion)!.wording).toBe("PERSON");
    expect(plan.paths).toHaveLength(5);
  });

  it("the same words as an own path and as own words inside a path of the AI's come over once; a rewritten path's words come too", () => {
    let old = withOwn(pathPlanFromMenu(NUCLEAR_MENU, 5, false), ["The same words?"]);
    const ai = old.paths.find((path) => path.wording === "AI")!;
    old = pathPlanReduce(old, { type: "ADD_OWN", text: "The same words?", intoPathKey: ai.key }).plan;
    const other = old.paths.find((path) => path.wording === "AI" && path.key !== ai.key)!;
    old = pathPlanReduce(old, { type: "REWRITE", key: other.key, title: "My title", question: "My rewritten question?" }).plan;
    const { plan, leftOut } = pathPlanWithOwnFrom(pathPlanFromMenu(MENU_B, 5, false), old);
    const all = [...plan.paths, ...plan.more].map((path) => path.question);
    expect(all.filter((question) => question === "The same words?")).toHaveLength(1);
    expect(all.filter((question) => question === "My rewritten question?")).toHaveLength(1);
    expect(plan.paths.length).toBeLessThanOrEqual(plan.width);
    // Round 3: the own words in the AI's path were all carried already (a true duplicate), and that is what leftOut counts.
    expect(leftOut).toBe(1);
  });

  it("round 3: own paths past How wide are all kept: the list holds How wide, the rest wait in \"+ N more\" (never sent at Start)", () => {
    const texts = Array.from({ length: 7 }, (_, at) => `Own path ${at + 1}?`);
    const full = withOwn(pathPlanFromMenu(NUCLEAR_MENU, 7, false), texts);
    expect(full.paths.every((path) => path.wording === "PERSON")).toBe(true);
    const extra = withOwn(pathPlanFromMenu(NUCLEAR_MENU, 7, false), ["Own path 8?", "Own path 9?"]).paths.filter((path) => path.wording === "PERSON");
    const old = { ...full, more: [...extra, ...full.more] };
    const { plan, leftOut } = pathPlanWithOwnFrom(pathPlanFromMenu(MENU_B, 5, false), old);
    expect(leftOut).toBe(0);
    expect(plan.paths.map((path) => path.question)).toEqual(texts.slice(0, 5));
    expect(plan.more.slice(0, 4).map((path) => path.question)).toEqual([...texts.slice(5), "Own path 8?", "Own path 9?"]);
    const body = { source: "MENU", menu: signedMenu(MENU_B), paths: [...pathPlanToStartPaths(plan)], width: plan.width, chosen_by: "PERSON" };
    expect(StartPathsSchema.safeParse(body).success).toBe(true);
  });
});

describe("the ticked list written again", () => {
  /** Another menu under the same names, so a path of the old list left behind anywhere would be taken for one of the new list's. */
  const MENU_B: StartMenu = { ...NUCLEAR_MENU, menu_id: "n".repeat(22) };
  const OWN = "What about the workers in Cernavoda?";
  const OWN_IN_LINK = "Do the plants need more water in summer?";
  /** An answer changed, the list asked for again, and the new one landed. */
  async function writtenAgain(): Promise<void> {
    await rerender({ box: { line: Q, answers: [BY_2050] } });
    await act(async () => { card!.writeAgain(); });
    await flush();
    await emit(CHECK, list(1), cut(1));
    await answerMerge(MENU_B);
    expect(card!.menu!.menu.menu_id).toBe(MENU_B.menu_id);
  }
  const rowKey = (words: string): string => pathPlanRows(card!.plan!).find((row) => row.kind === "PATH" && row.path.question === words)!.key;

  it("the paths ticked, unticked and linked on the old list, their joined words and Undo go; what the person typed stays, once each", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await dispatch({ type: "UNTICK", key: "kp05" }, { type: "UNTICK", key: "kp04" }, { type: "UNTICK", key: "kp03" });
    await dispatch({ type: "ADD_OWN_PATH", text: OWN, max: 7 }, { type: "ADD_OWN_PATH", text: OWN_IN_LINK, max: 7 });
    await dispatch({ type: "LINK", key: "kp01", withKey: rowKey(OWN_IN_LINK) });
    await dispatch({ type: "WRITE_JOINED", key: linkedWith("kp01").key });
    await answerCombine();
    expect(linkedWith("kp01").wording).toBe("COMBINED");
    await writtenAgain();
    const plan = card!.plan!;
    expect(plan.undo).toEqual([]);
    expect([...plan.paths, ...plan.more].filter((path) => path.linked !== undefined)).toEqual([]);
    expect(pathPlanRows(plan).every((row) => row.kind === "PATH")).toBe(true);
    expect(plan.paths.filter((path) => path.wording === "PERSON").map((path) => path.question).sort()).toEqual([OWN_IN_LINK, OWN].sort());
    // As many as the person had ticked, and the new list's own paths fill the place that is left, from the top.
    expect(plan.paths.filter((path) => path.wording === "AI").map((path) => path.key)).toEqual(["kp01"]);
    const sent = (await handOver("PERSON")).startPaths!;
    expect(sent.paths.filter((path) => path.members.some((member) => "own_text" in member))).toHaveLength(2);
    expect(sent.paths.some((path) => path.combine_ref !== undefined)).toBe(false);
  });

  it("the words the person gave a linked path come as one path of theirs, never the AI's words for the old paths", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await linkAndWrite();
    await answerCombine();
    await dispatch({ type: "SET_JOINED_WORDS", key: linkedWith("kp01").key, title: "My winter", question: "Who pays when the wind stops?" });
    await dispatch({ type: "LINK", key: "kp03", withKey: "kp04" });
    await writtenAgain();
    const mine = card!.plan!.paths.filter((path) => path.wording === "PERSON");
    expect(mine.map((path) => [path.title, path.question])).toEqual([["My winter", "Who pays when the wind stops?"]]);
    expect(pathPlanToStartPaths(card!.plan!)[0]!.members).toEqual([{ own_text: "Who pays when the wind stops?" }]);
  });

  it("words on their way for the old list are stopped, and the new list neither has them nor counts them as asked for", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await linkAndWrite();
    expect(card!.asked.size).toBe(1);
    await writtenAgain();
    expect(server.combines[0]!.signal?.aborted).toBe(true);
    expect(card!.asked.size).toBe(0);
    expect(card!.written).toEqual([]);
    // The same two linked again on the new list: their words are asked for anew, with the new list's name.
    await linkAndWrite();
    expect(server.combines).toHaveLength(2);
    expect(server.combines[1]!.input.context).toMatchObject({ kind: "MENU", menu_id: MENU_B.menu_id });
  });

  it("words written before the new list landed are not the new list's either", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await linkAndWrite();
    await answerCombine();
    expect(card!.asked.size).toBe(1);
    await writtenAgain();
    expect(card!.asked.size).toBe(0);
    await dispatch(LINK_KP01_KP02);
    expect(linkedWith("kp01").wording).toBe("FALLBACK");
  });

  it("an answer for the old list that comes after the new one landed changes nothing, a refusal of its old check neither", async () => {
    for (const late of [WRITTEN, STALE_409()]) {
      await toReady({ box: { line: Q, answers: [NORTH] } });
      let answer: (response: StartCombineResponse) => void = () => undefined;
      let fail: (error: unknown) => void = () => undefined;
      // A connection that had its answer already when the page let it go.
      vi.spyOn(contractClient, "startPathCombine").mockImplementationOnce(() => new Promise((done, reject) => {
        answer = done;
        fail = reject;
      }));
      await linkAndWrite();
      await writtenAgain();
      await act(async () => { if ("source" in late) answer(late); else fail(late); });
      await flush();
      expect(card!.phase).toBe("READY");
      expect(card!.written).toEqual([]);
      expect(card!.asked.size).toBe(0);
      await dispatch(LINK_KP01_KP02);
      expect(linkedWith("kp01").wording).toBe("FALLBACK");
      await act(async () => root!.unmount());
      host?.remove();
      for (const calls of Object.values(server)) calls.length = 0;
    }
  });

  /** The person's own two, linked on the list. */
  async function ownLinked(): Promise<void> {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await dispatch({ type: "UNTICK", key: "kp05" }, { type: "UNTICK", key: "kp04" });
    await dispatch({ type: "ADD_OWN_PATH", text: OWN, max: 7 }, { type: "ADD_OWN_PATH", text: OWN_IN_LINK, max: 7 });
    await dispatch({ type: "LINK", key: rowKey(OWN), withKey: rowKey(OWN_IN_LINK) });
  }
  const ownLink = () => pathPlanRows(card!.plan!).find((row) => row.kind === "LINKED")!;
  const write = async (): Promise<void> => dispatch({ type: "WRITE_JOINED", key: ownLink().key });

  it("an AI's words for two of the person's own paths stay: shown, sent, and here again after taking them apart, with no other call", async () => {
    await ownLinked();
    await write();
    await answerCombine();
    await writtenAgain();
    expect(ownLink()).toMatchObject({ words: { state: "WRITTEN", by: "AI" }, from: [{ question: OWN }, { question: OWN_IN_LINK }] });
    expect(card!.asked.size).toBe(1);
    expect(card!.written).toHaveLength(1);
    const words = ownLink().path;
    await dispatch({ type: "TAKE_APART", key: ownLink().key });
    await dispatch({ type: "LINK", key: rowKey(OWN), withKey: rowKey(OWN_IN_LINK) });
    expect(ownLink().path).toMatchObject({ wording: "COMBINED", question: words.question, combineRef: words.combineRef });
    const sent = (await handOver("PERSON")).startPaths!;
    expect(sent.paths.filter((path) => path.combine_ref !== undefined)).toHaveLength(1);
    expect(server.combines).toHaveLength(1);
  });

  it("words for them that are on their way are not cut off, and land on the new list", async () => {
    await ownLinked();
    await write();
    await writtenAgain();
    expect(server.combines[0]!.signal?.aborted).toBe(false);
    expect(ownLink().words).toEqual({ state: "WRITING" });
    expect(card!.asked.size).toBe(1);
    await answerCombine();
    expect(ownLink().words).toMatchObject({ state: "WRITTEN", by: "AI" });
    expect(server.combines).toHaveLength(1);
  });

  it("a refusal of the old check for them leaves the new list as it is, with the words still to be written", async () => {
    await ownLinked();
    await write();
    await writtenAgain();
    await act(async () => { server.combines[0]!.fail(STALE_409()); });
    await flush();
    expect(card!.phase).toBe("READY");
    expect(ownLink().words).toEqual({ state: "FAILED" });
    expect(card!.asked.size).toBe(0);
  });

  it("two of them with no words yet: Start still has an AI write them, for the new list", async () => {
    await ownLinked();
    await writtenAgain();
    expect(ownLink().words).toEqual({ state: "NONE" });
    expect(pathPlanToAsk(card!.plan!, card!.asked)).toHaveLength(1);
    let sent: V4StartHandOver | null = null;
    await act(async () => { void card!.handOver({ chosenBy: "PERSON", questionLine: Q }).then((given) => { sent = given; }); });
    await flush();
    expect(server.combines.map((call) => call.input.context)).toMatchObject([{ kind: "MENU", menu_id: MENU_B.menu_id }]);
    await answerCombine();
    expect(sent!.startPaths!.paths.filter((path) => path.combine_ref !== undefined)).toHaveLength(1);
  });

  it("the AI's words the person kept as they are never come as the person's: with a path of the old list they go", async () => {
    await toReady({ box: { line: Q, answers: [NORTH] } });
    await dispatch({ type: "ADD_OWN_PATH", text: OWN, max: 7 });
    await dispatch({ type: "LINK", key: "kp01", withKey: rowKey(OWN) });
    await dispatch({ type: "WRITE_JOINED", key: linkedWith("kp01").key });
    await answerCombine();
    const kept = linkedWith("kp01").question;
    await dispatch({ type: "KEEP_JOINED_WORDS", key: linkedWith("kp01").key });
    await writtenAgain();
    expect([...card!.plan!.paths, ...card!.plan!.more].map((path) => path.question)).not.toContain(kept);
    expect(card!.plan!.paths.filter((path) => path.wording === "PERSON").map((path) => path.question)).toEqual([OWN]);
  });
});
