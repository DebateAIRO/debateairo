// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { warmCrisisCheck, type AskClarifyResponse, type StartCheckEvent, type StartListsEvent, type StartMergeResponse } from "@debateai/contract";

/*
 * V4 start step, Task 76h (4 Nov night: ask-d3, read-f5, read-f8, read-f15, read-f23; the owner's cards "Add these as extra
 * moves" and "As picked, on measured time"): step 2's clarifying questions. One status line stays for the whole step and only
 * its words change; two pale rows hold the questions' place while they are read; the questions take them top first, later
 * ones slide in; a slow reading says so (and, past the measured usual time, offers a free "Try again"); "Other…" puts the
 * cursor in its line; on every plan the person may answer every question shown (intent first, Task 4: Free's cap is gone). The
 * page, its hooks, the card and the bar are the real ones; only the session, the consent and the server are stood in.
 * Every figure and text is made up.
 */
const server = vi.hoisted(() => ({
  roomAnswer: (_read: number): Promise<unknown> => Promise.resolve(null),
  clarifyAnswer: (_line: string, _signal?: AbortSignal): Promise<unknown> => Promise.resolve({ source: "NONE" }),
  asked: [] as string[],
  /** Each clarifying request in turn: whether it only listened. */
  listened: [] as boolean[],
  onCheck: null as ((event: StartCheckEvent) => void) | null,
  onLists: null as ((event: StartListsEvent) => void) | null,
  mergeAnswer: null as ((response: StartMergeResponse) => void) | null,
  createDebate: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ id: "11111111-1111-4111-8111-111111111111" })),
  checks: 0,
  lists: 0,
  merges: 0
}));
const wait = vi.hoisted(() => ({ usualTop: null as number | null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
// The measured usual time of the clarifying call (Task 91c's sitting): each case says what it is.
vi.mock("@/lib/v4/clarifyWait", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../apps/ui/lib/v4/clarifyWait.js")>();
  return { ...real, get ASK_CLARIFY_USUAL_TOP_MS() { return wait.usualTop; } };
});
// Start waits out its Undo window before the send; here the window is 0 (the window itself: v4-start-undo).
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: (...args: unknown[]) => server.createDebate(...args),
  contractClient: {
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" }),
    getAskRoom: async () => server.roomAnswer(0),
    clarifyAsk: async (input: { question_line: string; join_only?: boolean }, signal?: AbortSignal) => {
      server.asked.push(input.question_line);
      server.listened.push(input.join_only === true);
      return server.clarifyAnswer(input.question_line, signal);
    },
    // Intent first (Task 7): Next posts the question check only; the lists wait for "Show me the paths".
    startPathCheck: (_input: unknown, onEvent: (event: StartCheckEvent) => void) => {
      server.checks += 1;
      server.onCheck = onEvent;
      return new Promise<void>(() => undefined);
    },
    startPathLists: (_input: unknown, onEvent: (event: StartListsEvent) => void) => {
      server.lists += 1;
      server.onLists = onEvent;
      return new Promise<void>(() => undefined);
    },
    startPathMerge: () => {
      server.merges += 1;
      return new Promise((resolve) => { server.mergeAnswer = resolve; });
    },
    startPathCombine: () => new Promise(() => undefined),
    startPathFit: () => new Promise(() => undefined)
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { V4AskQuestions } from "../../apps/ui/components/v4/V4AskQuestions.js";
import { clarifyingQuestions } from "../../apps/ui/lib/v4/askText.js";
import { EMPTY_GOAL } from "../../apps/ui/lib/v4/types.js";
import { ASK_CLARIFY_GO_ON_MS, ASK_CLARIFY_LISTEN_MS, ASK_CLARIFY_PAGE_WAIT_MS } from "../../apps/ui/lib/v4/clarifyWait.js";
import { pathPlanFromMenu } from "../../apps/ui/lib/v4/pathPlan.js";
import { boxOf } from "../../apps/ui/lib/v4/questionBox.js";
import type { V4StartKept } from "../../apps/ui/lib/v4/startKept.js";
import { pathCount } from "../support/v4-path-picker-dom.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, signedList, signedMenu } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const NEW_DEBATE = messages("newDebate");
const CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8");

const Q = START_FIXTURE_QUESTION;
const ANALYZING = "Analyzing your question…";
const STILL = "Still analyzing. Your words are still here.";
const LONGER = "This is taking longer than usual. You can wait, or try again.";
const TITLE = "A few things that would change the answer";
const NO_QUESTIONS = "No extra questions for this one.";
// Intent first (Task 4): Free answers every question, so its one line names only the paths.
const FREE_LINE = "On Free you can pick up to 3 paths.";
const HONEST = "These would help us better understand your question";
const OTHER_LABEL = "Your own extra clarification";

const REGION = { text: "Which region?", answers: ["The north.", "The south."] };
const YEARS = { text: "Which years?", answers: ["Soon.", "Later."] };
const MONEY = { text: "Whose money?", answers: ["Public.", "Private."] };
const PURPOSE = { text: "What do you want it for?", answers: ["To vote.", "To teach."] };
/** Three questions on the page: two of the AI's and the purpose question, last. */
const THREE: AskClarifyResponse = { source: "AI", questions: [REGION, YEARS], purpose: PURPOSE };
const ONE: AskClarifyResponse = { source: "AI", questions: [REGION] };
const FOUR: AskClarifyResponse = { source: "AI", questions: [REGION, YEARS, MONEY], purpose: PURPOSE };

const START_STEP = { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] };
const PLUS_ROOM = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", start_step: START_STEP };
const FREE_ROOM = { ...PLUS_ROOM, plan_id: "FREE", start_step: { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [5, 8, 11] } };
const never = (): Promise<unknown> => new Promise(() => undefined);

let root: Root | null = null;
let host: HTMLDivElement | null = null;
/** The clarifying call's answer, held until a case gives it. */
let release: ((reply: unknown) => void) | null = null;
const held = (): Promise<unknown> => new Promise((resolve) => { release = resolve; });

beforeEach(() => {
  server.roomAnswer = () => Promise.resolve(PLUS_ROOM);
  server.clarifyAnswer = held;
  server.asked = [];
  server.listened = [];
  server.createDebate.mockClear();
  server.checks = 0;
  server.lists = 0;
  server.merges = 0;
  wait.usualTop = null;
  release = null;
  window.history.replaceState(null, "", "/debates");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
  Reflect.deleteProperty(window, "matchMedia");
});

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
  }
}

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await settle();
}

async function mount(kept?: V4StartKept): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={NEW_DEBATE} billingCatalog={messages("billing")} locale="en"
      crisisCountryHint={null} initialQuestion={Q} initialLevel="plain" {...(kept === undefined ? {} : { kept })} />
  ));
  await settle();
  return host;
}

async function toStepTwo(): Promise<HTMLDivElement> {
  const host = await mount();
  await click(host.querySelector(".a4AskActions .a4StartBarNext")!);
  expect(host.querySelector(".a4AskReadTitle")).not.toBeNull();
  return host;
}

async function answer(reply: unknown): Promise<void> {
  await act(async () => { release!(reply); });
  await settle();
}

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await settle();
}

/** Back by the page's own button, then the browser's history move it starts lands. */
async function backThenNext(): Promise<void> {
  await click(host!.querySelector(".a4AskBack")!);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  await settle();
  await click(host!.querySelector(".a4AskActions .a4StartBarNext")!);
}

function reduceMotion(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true, writable: true,
    value: (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })
  });
}

const region = (): HTMLElement => host!.querySelector<HTMLElement>('.a4AskCard [role="status"]')!;
const heldRows = (): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>(".a4AskHeldRow")];
const blocks = (): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>('.a4AskBlock[role="group"]')];
const buttonNamed = (name: string, within: ParentNode = host!): HTMLButtonElement | undefined =>
  [...within.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);
const box = (): HTMLTextAreaElement => host!.querySelector<HTMLTextAreaElement>(".a4AskCard textarea")!;
const textCount = (text: string): number => (host!.textContent ?? "").split(text).length - 1;

describe("one status line for the whole of step 2 (read-f5), and the wait (ask-d3, read-f23)", () => {
  it("after Next and a yes: the line reads 'Analyzing your question…' (the design's running state in the card's head, which nobody hears twice), with two held rows and no Free line", async () => {
    vi.useFakeTimers();
    server.roomAnswer = () => Promise.resolve(FREE_ROOM);
    await toStepTwo();
    expect(region().textContent).toBe(ANALYZING);
    expect(host!.querySelectorAll('.a4AskCard [role="status"]')).toHaveLength(1);
    // The redesign (10-ask.js AskPathsWaiting): the moving line is the head's running state; the spoken line is the status.
    const line = host!.querySelector(".a4ReadHead .state.run")!;
    expect(line.getAttribute("aria-hidden")).toBe("true");
    expect(line.textContent).toBe(ANALYZING);
    expect(region().classList.contains("sr")).toBe(true);
    expect(heldRows()).toHaveLength(2);
    for (const row of heldRows()) expect(row.closest('[aria-hidden="true"]')).not.toBeNull();
    // The held rows come before the Free line and the card would (read-f8: no Free line while they show).
    expect(heldRows()[1]!.compareDocumentPosition(host!.querySelector(".a4StartCard")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host!.textContent).not.toContain(FREE_LINE);
    expect(blocks()).toHaveLength(0);
  });

  it("at 6 seconds the same line reads 'Still analyzing. Your words are still here.'", async () => {
    vi.useFakeTimers();
    await toStepTwo();
    const status = region();
    await advance(5_999);
    expect(status.textContent).toBe(ANALYZING);
    await advance(1);
    expect(region()).toBe(status);
    expect(status.textContent).toBe(STILL);
  });

  it("past the measured usual time: the longer line and 'Try again' after it, which asks once more for the same line, posts no check and no list and keeps the focus", async () => {
    vi.useFakeTimers();
    wait.usualTop = 7_000;
    await toStepTwo();
    const status = region();
    expect(server.asked).toEqual([Q]);
    // Intent first (Task 7): Next posts the check once and no list.
    expect(server.checks).toBe(1);
    expect(server.lists).toBe(0);
    await advance(7_000);
    expect(status.textContent).toBe(STILL);
    expect(buttonNamed("Try again")).toBeUndefined();
    await advance(1);
    expect(status.textContent).toBe(LONGER);
    const again = buttonNamed("Try again")!;
    // Right after the line, outside it.
    expect(status.nextElementSibling).toBe(again);
    expect(status.contains(again)).toBe(false);
    again.focus();
    await click(again);
    expect(server.asked).toEqual([Q, Q]);
    expect(server.checks).toBe(1);
    expect(server.lists).toBe(0);
    expect(server.merges).toBe(0);
    expect(document.activeElement).toBe(again);
    expect(region()).toBe(status);
    expect(status.textContent).toBe(LONGER);
    // The page's own wait starts again from the press: no give-up at the first call's.
    await advance(ASK_CLARIFY_PAGE_WAIT_MS - 1);
    expect(status.textContent).toBe(LONGER);
    expect(heldRows()).toHaveLength(2);
    await advance(1);
    expect(status.textContent).toBe(NO_QUESTIONS);
    expect(buttonNamed("Try again")).toBeUndefined();
  });

  it("with no usual time measured, no longer line and no 'Try again' (still none at 9_999 ms)", async () => {
    vi.useFakeTimers();
    await toStepTwo();
    await advance(9_999);
    expect(region().textContent).toBe(STILL);
    expect(host!.textContent).not.toContain(LONGER);
    expect(buttonNamed("Try again")).toBeUndefined();
  });

  it("at the page's wait it gives up: 'No extra questions for this one.' in the same line, with no held row", async () => {
    vi.useFakeTimers();
    server.clarifyAnswer = never;
    await toStepTwo();
    const status = region();
    await advance(ASK_CLARIFY_PAGE_WAIT_MS);
    expect(region()).toBe(status);
    expect(status.textContent).toBe(NO_QUESTIONS);
    expect(heldRows()).toHaveLength(0);
    expect(host!.querySelector(".a4ReadHead .state.run")).toBeNull();
  });

  it("NONE: the same line says there are none, with no heading, no Free line, no honest note and no held row", async () => {
    server.roomAnswer = () => Promise.resolve(FREE_ROOM);
    await toStepTwo();
    const status = region();
    await answer({ source: "NONE" });
    expect(region()).toBe(status);
    expect(status.textContent).toBe(NO_QUESTIONS);
    expect(status.classList.contains("sr")).toBe(false);
    // The card's own title ("How we read your question") stays; the optional questions' heading does not show.
    expect(host!.querySelector(".a4AskSubTitle")).toBeNull();
    expect(host!.textContent).not.toContain(FREE_LINE);
    expect(host!.textContent).not.toContain(HONEST);
    expect(heldRows()).toHaveLength(0);
  });
});

/*
 * Stage 1 repairs (2026-12-24), Task 4b. The owner: "If the person asked once for that request, why wouldn't the site know about it and give it to
 * him once it's finished?" The page asks once and then only listens; after 15 seconds the person may go on; what comes later is still shown.
 */
describe("the page listens for its one call, and the person may go on after 15 seconds", () => {
  const OUTCOME = { text: "What should the answer give you?", answers: ["A plan I can follow.", "A clear verdict."],
    sentences: ["What I want to get is: a plan I can follow.", "What I want to get is: a clear verdict."], briefs: ["Every step of the plan.", null], assumed: 1 };
  /** Two answers the AI assumes: the outcome question's, and the sentence's "the north". */
  const LATE = { source: "AI", questions: [REGION], outcome: OUTCOME, restatement: { parts: [{ text: "Whether to build more in " },
    { about: 0, phrases: ["the north", "the south"], assumed: 0 }, { text: ", as " }, { about: "outcome", phrases: ["a plan", "a verdict"], assumed: 0 }] } } as unknown as AskClarifyResponse;
  const NORTH = { question: "Which region?", answer: "The north." };
  /** Its button while the page draws it as the AI's assumption: the person ticks it all the same. */
  const ASSUMED_NORTH = CATALOG["v4.read.assumedAnswer"]!.replace("{answer}", NORTH.answer);
  /** "Show me the paths" under the questions. */
  const showButton = (): HTMLButtonElement | undefined => host!.querySelector<HTMLButtonElement>(".a4ReadShowPathsBtn") ?? undefined;
  const AGAIN = "Write the paths again for your new answers";
  const LISTENING = { event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } } as const;
  /** Like a real request, one the page lets go of fails. */
  const heldRequest = (_line: string, signal?: AbortSignal): Promise<unknown> => new Promise((resolve, reject) => {
    release = resolve;
    signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
  });
  const onlyFirstAsked = (): void => {
    expect(server.listened[0]).toBe(false);
    expect(server.listened.slice(1).every(Boolean)).toBe(true);
  };

  async function checked(): Promise<void> {
    vi.useFakeTimers();
    server.clarifyAnswer = heldRequest;
    await toStepTwo();
    await act(async () => { server.onCheck!(LISTENING); server.onCheck!({ event: "end", data: { reason: "DONE" } }); });
    await settle();
  }
  async function pathsLand(): Promise<void> {
    await act(async () => { for (const event of [{ event: "list", data: { list: signedList(1) } }, { event: "cut", data: { lists_in: 1 } }] as StartListsEvent[]) server.onLists!(event); });
    await settle();
    await act(async () => { server.mergeAnswer!({ source: "AI", menu: signedMenu(NUCLEAR_MENU) }); });
    await settle();
    expect(pathCount()).toBe(5);
  }
  /** The person went on at 15 seconds, the paths came, and the questions after them, at 40. */
  async function questionsAfterThePaths(): Promise<void> {
    await checked();
    await advance(ASK_CLARIFY_GO_ON_MS);
    await click(showButton()!);
    await pathsLand();
    await advance(25_000);
    await answer(LATE);
    expect(blocks()).toHaveLength(2);
  }
  async function startSends(): Promise<unknown> {
    await click(host!.querySelector(".a4StartBarStart")!);
    await advance(0);
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    return server.createDebate.mock.calls[0]![6];
  }

  it("Review Focus 3: from 15 s the button for the paths is there while the page still listens; questions that come after it was pressed are shown, no path is asked for again, and nothing says 'Write the paths again for your new answers'", async () => {
    await checked();
    await advance(ASK_CLARIFY_GO_ON_MS - 1);
    expect(showButton()).toBeUndefined();
    await advance(1);
    expect(showButton()).toBeDefined();
    expect(region().textContent).toBe(STILL);
    await click(showButton()!);
    await pathsLand();
    expect(server.listened).toEqual([false]);
    // The page lets its request go before the website's forwarding cuts it, and listens at once.
    await advance(ASK_CLARIFY_LISTEN_MS - ASK_CLARIFY_GO_ON_MS);
    expect(server.listened).toEqual([false, true]);
    await advance(ASK_CLARIFY_LISTEN_MS);
    expect(server.listened).toEqual([false, true, true]);
    expect(region().textContent).toBe(STILL);
    await answer(LATE);
    expect(region().textContent).toBe(TITLE);
    expect(blocks()).toHaveLength(2);
    expect(pathCount()).toBe(5);
    await advance(ASK_CLARIFY_PAGE_WAIT_MS);
    onlyFirstAsked();
    expect([server.asked.length, server.lists, server.merges]).toEqual([3, 1, 1]);
    expect(buttonNamed(AGAIN)).toBeUndefined();
  });

  it("the bar's own button for the paths opens at the same 15 seconds as the one under the questions, and asks for them once", async () => {
    const bar = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
    await checked();
    await advance(ASK_CLARIFY_GO_ON_MS - 1);
    expect(bar().textContent).toBe(CATALOG["v4.read.showPaths"]);
    expect(bar().disabled).toBe(true);
    await advance(1);
    expect(showButton()?.disabled).toBe(false);
    expect(bar().disabled).toBe(false);
    await click(bar());
    await pathsLand();
    expect([server.lists, server.merges]).toEqual([1, 1]);
    expect(server.createDebate).not.toHaveBeenCalled();
  });

  it("… and Start sends none of the answers the AI assumed in them", async () => {
    await questionsAfterThePaths();
    expect(await startSends()).toBeUndefined();
  });

  it("… until the person ticks one: then that one, and the button to write the paths again is there", async () => {
    await questionsAfterThePaths();
    await click(buttonNamed(ASSUMED_NORTH)!);
    expect(buttonNamed(AGAIN)).toBeDefined();
    expect(server.lists).toBe(1);
    expect(await startSends()).toEqual({ answers: [NORTH] });
  });

  it.each([["nothing ticked", false], ["one ticked", true]] as const)("the same after the question is reopened: %s", async (_what, ticks) => {
    const plan = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
    await mount({ v: 1, readLine: Q, box: boxOf(Q), sentGoal: { answers: [], matters: "" }, clarify: LATE, check: { ref: "chk.sig" }, menu: signedMenu(NUCLEAR_MENU),
      lists: [], lateLists: [], end: "READY", plan, width: 5, mode: "quick", carryOn: false, listsAsked: true, listsFor: { line: Q, answers: [] } });
    expect(server.asked).toEqual([]);
    expect(pathCount()).toBe(5);
    expect(blocks()).toHaveLength(2);
    expect(buttonNamed(AGAIN)).toBeUndefined();
    if (ticks) {
      await click(buttonNamed(ASSUMED_NORTH)!);
      expect(buttonNamed(AGAIN)).toBeDefined();
    }
    vi.useFakeTimers();
    expect(await startSends()).toEqual(ticks ? { answers: [NORTH] } : undefined);
  });

  it("questions that come before the paths are asked for: their assumed answers go with the paths, and with Start, as ever", async () => {
    await checked();
    await advance(ASK_CLARIFY_GO_ON_MS);
    await answer(LATE);
    await click(showButton()!);
    await pathsLand();
    expect(buttonNamed(AGAIN)).toBeUndefined();
    expect(await startSends()).toEqual({ answers: [{ question: OUTCOME.text, answer: "A plan I can follow.", assumed: true, result: true, brief: "Every step of the plan." },
      { ...NORTH, assumed: true }] });
  });

  it("'Just answer it' on step 2 waits for the questions 15 seconds at most, and then asks for the paths without them", async () => {
    await checked();
    await advance(5_000);
    await click(host!.querySelector(".a4StartBarJust")!);
    await advance(ASK_CLARIFY_GO_ON_MS - 5_001);
    expect(server.lists).toBe(0);
    await advance(1);
    expect(server.lists).toBe(1);
    onlyFirstAsked();
  });

  it("the server's setting says after how long the person may go on", async () => {
    server.roomAnswer = () => Promise.resolve({ ...PLUS_ROOM, clarify_go_on_ms: 8_000 });
    await checked();
    await advance(7_999);
    expect(showButton()).toBeUndefined();
    await advance(1);
    expect(showButton()).toBeDefined();
  });

  it("a connection that breaks again and again: the page listens after 2, 4, 8, 15 and 15 seconds, never asks a second time, and shows the questions when it is back", async () => {
    await checked();
    server.clarifyAnswer = () => Promise.reject(new TypeError("Failed to fetch"));
    await advance(ASK_CLARIFY_LISTEN_MS);
    const times: number[] = [];
    for (let second = 1; second <= 60; second += 1) {
      const before = server.asked.length;
      await advance(1_000);
      if (server.asked.length > before) times.push(second);
    }
    expect(times).toEqual([2, 6, 14, 29, 44, 59]);
    onlyFirstAsked();
    expect(region().textContent).toBe(STILL);
    server.clarifyAnswer = () => Promise.resolve(LATE);
    await advance(15_000);
    expect(blocks()).toHaveLength(2);
  });

  it("a page that is left stops listening", async () => {
    await checked();
    await advance(ASK_CLARIFY_LISTEN_MS);
    const calls = server.asked.length;
    await act(async () => root!.unmount());
    await vi.advanceTimersByTimeAsync(ASK_CLARIFY_PAGE_WAIT_MS);
    expect(server.asked).toHaveLength(calls);
    root = null;
  });
});

describe("the arrival (read-f23, ask-d3: the owner's 'Add these as extra moves')", () => {
  it("three questions: the line announces the section title once, the first two take the held rows top first, the third slides in", async () => {
    await toStepTwo();
    const status = region();
    await answer(THREE);
    expect(region()).toBe(status);
    expect(status.textContent).toBe(TITLE);
    // Visually hidden: the heading shows the same words.
    expect(status.classList.contains("sr")).toBe(true);
    expect(host!.querySelector(".a4AskSubTitle")!.textContent).toContain(TITLE);
    const [first, second, third] = blocks();
    expect(first!.classList.contains("a4AskReveal")).toBe(true);
    expect(first!.style.animationDelay).toBe("0ms");
    expect(second!.classList.contains("a4AskReveal")).toBe(true);
    expect(second!.style.animationDelay).toBe("150ms");
    expect(third!.classList.contains("a4AskArrive")).toBe(true);
    expect(third!.classList.contains("a4AskReveal")).toBe(false);
    expect(third!.style.animationDelay).toBe("270ms");
    expect(heldRows()).toHaveLength(0);
    expect(host!.querySelector(".a4ReadHead .state.run")).toBeNull();
    // A later change leaves the line as it is: no count, no second sentence.
    await click(buttonNamed("The north.")!);
    expect(region()).toBe(status);
    expect(status.textContent).toBe(TITLE);
  });

  it("one question: the unused held row folds shut, and goes once its fold has ended", async () => {
    await toStepTwo();
    await answer(ONE);
    expect(blocks()).toHaveLength(1);
    expect(blocks()[0]!.classList.contains("a4AskReveal")).toBe(true);
    const rows = heldRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.classList.contains("a4AskHeldFold")).toBe(true);
    await act(async () => { rows[0]!.dispatchEvent(new Event("transitionend", { bubbles: true })); });
    await settle();
    expect(heldRows()).toHaveLength(0);
  });

  it("with less motion: the same still state line (app.css stills its dot), then the questions at once with the 1-second highlight", async () => {
    vi.useFakeTimers();
    reduceMotion();
    await toStepTwo();
    expect(host!.querySelector(".a4ReadHead .state.run")!.getAttribute("aria-hidden")).toBe("true");
    await answer(THREE);
    for (const block of blocks()) {
      expect(block.style.animationDelay).toBe("");
      expect(block.classList.contains("a4AskReveal") || block.classList.contains("a4AskArrive")).toBe(false);
    }
    expect(heldRows()).toHaveLength(0);
    const questions = host!.querySelector(".a4AskQuestions")!;
    expect(questions.classList.contains("v4Highlight")).toBe(true);
    await advance(999);
    expect(questions.classList.contains("v4Highlight")).toBe(true);
    await advance(1);
    expect(questions.classList.contains("v4Highlight")).toBe(false);
  });

  it("a reply the page already holds (Back, then Next with the same words) shows at once: no held row, no wait words, no move", async () => {
    await toStepTwo();
    await answer(THREE);
    await backThenNext();
    expect(host!.querySelector(".a4AskReadTitle")).not.toBeNull();
    expect(server.asked).toEqual([Q]);
    expect(blocks()).toHaveLength(3);
    expect(heldRows()).toHaveLength(0);
    expect(region().textContent).toBe(TITLE);
    expect(host!.textContent).not.toContain(ANALYZING);
    expect(host!.querySelector(".a4AskReveal, .a4AskArrive, .a4ReadHead .state.run")).toBeNull();
  });

  it("seeded (Task 76e's and 76f's restore): drawn at once, even right after a wait, with no held row and no move", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const draw = async (reply: AskClarifyResponse | null, waiting: boolean, seeded: boolean): Promise<void> => {
      await act(async () => root!.render(
        <div className="a4AskCard">
          <V4AskQuestions clarify={{ reply, waiting, startedAt: waiting ? Date.now() : null, retry: () => undefined }}
            questions={reply === null ? [] : clarifyingQuestions(reply)} goal={EMPTY_GOAL} planIsFree={false} seeded={seeded}
            onAnswer={() => undefined} catalog={CATALOG} newDebateCatalog={NEW_DEBATE} locale="en" />
        </div>
      ));
    };
    await draw(null, true, false);
    expect(heldRows()).toHaveLength(2);
    await draw(THREE, false, true);
    expect(blocks()).toHaveLength(3);
    expect(heldRows()).toHaveLength(0);
    expect(region().textContent).toBe(TITLE);
    expect(host.querySelector(".a4AskReveal, .a4AskArrive")).toBeNull();
    // Seeded from the first frame: no wait words at all.
    await act(async () => root!.unmount());
    root = createRoot(host);
    await draw(THREE, false, true);
    expect(region().textContent).toBe(TITLE);
    expect(heldRows()).toHaveLength(0);
  });
});

describe("'Other…' puts the cursor in its line (read-f15)", () => {
  it("on every question, the purpose question included; a restore never moves the focus", async () => {
    await toStepTwo();
    await answer(THREE);
    for (const block of blocks()) {
      await click(buttonNamed("Other…", block)!);
      const input = block.querySelector<HTMLInputElement>(".a4AskInline input")!;
      expect(document.activeElement).toBe(input);
      expect(block.querySelector(`label[for="${input.id}"]`)?.textContent).toBe(OTHER_LABEL);
    }
    // Back and Next with the same words: the lines come back open, and the focus goes to step 2's heading, not into them.
    await backThenNext();
    expect(blocks()[0]!.querySelector(".a4AskInline input")).not.toBeNull();
    expect(document.activeElement).toBe(host!.querySelector(".a4ReadAskedTitle"));
  });
});

/*
 * Intent first (plan 2026-12-21, Task 4; spec §5: "On every plan the person may answer every question shown"): Free's cap of 3
 * answers, its still line and its muted buttons are gone; Free's one line names only the paths.
 */
describe("every plan answers every question shown (intent first, Task 4)", () => {
  it("Free: four answers given, no cap line and no muted button; Free's one line names the paths", async () => {
    server.roomAnswer = () => Promise.resolve(FREE_ROOM);
    await toStepTwo();
    await answer(FOUR);
    expect(textCount(FREE_LINE)).toBe(1);
    for (const name of ["The north.", "Soon.", "Public.", "To vote."]) await click(buttonNamed(name)!);
    for (const name of ["The north.", "Soon.", "Public.", "To vote."]) expect(buttonNamed(name)!.getAttribute("aria-pressed")).toBe("true");
    expect(host!.querySelector(".a4AskCapLine")).toBeNull();
    expect(host!.textContent).not.toContain("answers given");
    expect(host!.querySelector(".a4ChipMuted, [aria-disabled='true'].ap-pill")).toBeNull();
    expect(box().value.split("\n\n")[1]!.split("\n")).toHaveLength(4);
  });

  it("a paid plan: no Free line, no cap line and no muted button", async () => {
    await toStepTwo();
    await answer(FOUR);
    for (const name of ["The north.", "Soon.", "Public.", "To vote."]) await click(buttonNamed(name)!);
    expect(host!.textContent).not.toContain(FREE_LINE);
    expect(host!.querySelector(".a4AskCapLine")).toBeNull();
    expect(host!.querySelector(".a4ChipMuted, [aria-disabled='true'].ap-pill")).toBeNull();
  });
});

describe("the CSS (read as text)", () => {
  // The redesign (2026-11-28): the ask page is drawn by app/design/screens/10-ask.css; the moves keep Task 76h's timings.
  const own = CSS.replace(/\/\*[\s\S]*?\*\//gu, "");
  const seconds = (rule: string): number => {
    const match = /animation:[^;}]*?(\d*\.?\d+)(m?s)/u.exec(rule) ?? /transition:[^;}]*?(\d*\.?\d+)(m?s)/u.exec(rule);
    expect(match, rule).not.toBeNull();
    return Number(match![1]) / (match![2] === "ms" ? 1000 : 1);
  };
  const rule = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const match = new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`, "mu").exec(own);
    expect(match, `${selector} has a rule`).not.toBeNull();
    return match![1]!;
  };

  it("the two moves and the fold, each under 0.5 s, and all still under reduced motion", () => {
    expect(seconds(rule(".ap-reveal"))).toBeLessThan(0.5);
    expect(seconds(rule(".ap-arrive"))).toBeLessThan(0.5);
    expect(seconds(rule(".a4AskHeldRow"))).toBeLessThan(0.5);
    const reduced = [...own.matchAll(/@media \(prefers-reduced-motion: reduce\)\{([^@]*)\}/gu)].map((match) => match[1]!).join("\n");
    expect(reduced).toMatch(/\.ap-arrive,\.ap-reveal[^{]*\{animation:none\}/u);
    expect(reduced).toMatch(/\.a4AskHeldRow\{transition:none\}/u);
  });

  it("the reveal fades in place, the slide rises 8px, the fold fades: no shimmer on the held rows", () => {
    expect(rule(".ap-reveal")).toMatch(/animation:ap-reveal /u);
    expect(rule(".ap-arrive")).toMatch(/animation:ap-arrive /u);
    expect(own).toMatch(/@keyframes ap-arrive\{from\{[^}]*translateY\(8px\)/u);
    expect(rule(".a4AskHeldFold")).toContain("opacity:0");
    expect(own).not.toMatch(/shimmer/iu);
  });

  it("what the app adds uses logical properties only, and turns the design's one right margin into the meter's end", () => {
    const added = CSS.slice(CSS.indexOf("/* ---- what the app needs")).replace(/\/\*[\s\S]*?\*\//gu, "");
    expect(added).toContain(".ap-meter{margin-right:0;margin-inline-end:10px}");
    const rest = added.replace(".ap-meter{margin-right:0;margin-inline-end:10px}", "");
    expect(rest).not.toMatch(/(?:^|[\s;{])(?:left|right|margin-left|margin-right|padding-left|padding-right)\s*:/mu);
    expect(rest).not.toMatch(/text-align:\s*(?:left|right)/u);
  });
});

