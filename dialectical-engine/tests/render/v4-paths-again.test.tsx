// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContractHttpError, QUESTION_NOT_STARTED, StartListsRequestSchema, StartMergeRequestSchema, assumedPurposeAnswersOf, warmCrisisCheck,
  type AskClarifyResponse, type SignedStartMenu, type StartCheckEvent, type StartCheckRequest, type StartListsEvent, type StartListsRequest,
  type StartMergeRequest, type StartMergeResponse
} from "@debateai/contract";

/*
 * Intent first (plan 2026-12-21, Task 8; spec §6 part 2): once the paths were written, a change of an answer keeps the list and
 * offers "Write the paths again for your new answers", with the line that reading the question uses a little of the quota. Its
 * press asks the lists again with the question box and the answers as they stand; the old list stays usable (and Start with it)
 * until the new one lands and replaces it. Changing back to the answers the list was written for takes the line away, with no call.
 * The lists call may refuse the question and its answers, or find the check unavailable, on its own (no check event first), on the
 * first press and on "write again": the person keeps everything they typed and ticked, the old list stays, and they may try again.
 * The page, its hooks, the card and the bar are the real ones; only the session, the consent and the server are stood in. Every
 * text is made up.
 */
type CheckCall = { input: StartCheckRequest; onEvent: (event: StartCheckEvent) => void; done: () => void };
type ListsCall = { input: StartListsRequest; onEvent: (event: StartListsEvent) => void; fail: (error: unknown) => void; done: () => void };
type MergeCall = { input: StartMergeRequest; answer: (response: StartMergeResponse) => void; fail: (error: unknown) => void };

const server = vi.hoisted(() => ({
  clarifyAnswer: (_line: string): Promise<unknown> => Promise.resolve({ source: "NONE" }),
  checks: [] as CheckCall[],
  lists: [] as ListsCall[],
  merges: [] as MergeCall[],
  createDebate: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ id: "11111111-1111-4111-8111-111111111111" }))
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));
const abortable = (signal: AbortSignal | undefined, reject: (error: unknown) => void): void => {
  signal?.addEventListener("abort", () => { reject(new DOMException("The operation was aborted.", "AbortError")); });
};
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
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
    getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS",
      start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] } }),
    clarifyAsk: async (input: { question_line: string }) => server.clarifyAnswer(input.question_line),
    startPathCheck: (input: StartCheckRequest, onEvent: (event: StartCheckEvent) => void, signal: AbortSignal) => new Promise<void>((done, reject) => {
      abortable(signal, reject);
      server.checks.push({ input, onEvent, done });
    }),
    startPathLists: (input: StartListsRequest, onEvent: (event: StartListsEvent) => void, signal: AbortSignal) => new Promise<void>((done, reject) => {
      abortable(signal, reject);
      server.lists.push({ input, onEvent, fail: reject, done });
    }),
    startPathMerge: (input: StartMergeRequest, signal?: AbortSignal) => new Promise<StartMergeResponse>((answer, reject) => {
      abortable(signal, reject);
      server.merges.push({ input, answer, fail: reject });
    })
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { linkButton, linkTarget, linkedGroup, listedKeys, pickBox, rowTexts, tickedKeys } from "../support/v4-path-picker-dom.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, TWO_PATH_MENU, signedList, signedMenu } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const NEW_DEBATE = messages("newDebate");

const Q = START_FIXTURE_QUESTION;
const SHOW = "Show me the paths";
const AGAIN = "Write the paths again for your new answers";
const QUOTA = "Reading your question uses a little of your quota.";
const WRITING = CATALOG["v4.start.phase.READING"]!;
const PASSING = CATALOG["v4.start.none.PASSING"]!;
const OUTCOME_TEXT = "What should the answer give you?";
const PLAN_ANSWER = "A plan Romania could follow";
const PLAN_BRIEF = "Every step of the plan, with its year and its cost.";
const OUTCOME = {
  text: OUTCOME_TEXT,
  answers: [PLAN_ANSWER, "A clear verdict with the reasons"],
  sentences: ["What I want to get is: a plan Romania could follow.", "What I want to get is: a clear verdict with the reasons."],
  briefs: [PLAN_BRIEF, null],
  assumed: 1
};
const WHERE = { text: "Which region?", answers: ["The north.", "The south."] };
const AI = { source: "AI", outcome: OUTCOME, questions: [WHERE] };
const NORTH = { question: "Which region?", answer: "The north." };
const ASSUMED_PLAN = { question: OUTCOME_TEXT, answer: PLAN_ANSWER, assumed: true, result: true, brief: PLAN_BRIEF };
/** The menu written for the new answers: another menu id, two paths. */
const AGAIN_MENU: SignedStartMenu = { menu: { ...TWO_PATH_MENU, menu_id: "n".repeat(22) }, ref: "menuAgain.sig" };
const REFUSED: StartListsEvent[] = [
  { event: "refused", data: { status: 422, body: { error: QUESTION_NOT_STARTED, message: QUESTION_NOT_STARTED, kind: "WEAPONS",
    screen: "REFUSE", emergency_number: false } } },
  { event: "end", data: { reason: "REFUSED" } }
];
const UNAVAILABLE: StartListsEvent[] = [{ event: "none", data: { reason: "CHECK_UNAVAILABLE" } }];
const STALE_409 = () => new ContractHttpError("SERVER_FAILURE", 409, "START_PATHS_STALE", "START_PATHS_STALE");

const checkOf = (ref: string): StartCheckEvent => ({ event: "check", data: { check_ref: ref, language: { code: "en", name: "English" }, seats: 4 } });
const CHECK = checkOf("chk.sig");
const DONE: StartCheckEvent = { event: "end", data: { reason: "DONE" } };
const list = (n: number): StartListsEvent => ({ event: "list", data: { list: signedList(n) } });
const cut = (listsIn: number): StartListsEvent => ({ event: "cut", data: { lists_in: listsIn } });

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  server.clarifyAnswer = () => Promise.resolve(AI);
  server.checks = [];
  server.lists = [];
  server.merges = [];
  server.createDebate.mockReset();
  server.createDebate.mockImplementation(async () => ({ id: "11111111-1111-4111-8111-111111111111" }));
  router.push.mockReset();
  window.history.replaceState(null, "", "/debates");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
  }
}

async function mount(): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={NEW_DEBATE} billingCatalog={messages("billing")} locale="en"
      crisisCountryHint={null} initialQuestion={Q} initialLevel="plain" />
  ));
  await settle();
  return host;
}

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await settle();
}

const buttonNamed = (name: string, within: ParentNode = document): HTMLButtonElement | undefined =>
  [...within.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);
const nextButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!;
const startButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
const showButton = (): HTMLButtonElement | undefined => buttonNamed(SHOW, host!);
const againButton = (): HTMLButtonElement | undefined => buttonNamed(AGAIN, host!);
/** The paths Start would look into. */
const rows = (): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>(".pk-num")];
const north = (): HTMLButtonElement => buttonNamed("The north.", host!)!;
const refusalScreen = (): Element | null => document.querySelector('[data-dialog="question-refusal"]');
const justLink = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarJust")!;
const againWhy = (): string | null => host!.querySelector(".a4StartAgainWhy")?.textContent ?? null;
/** The owner's row 66: no new paths came, and the earlier ones stand. */
const againNothing = (): string | null => host!.querySelector(".a4StartAgainNothing")?.textContent ?? null;
const NOTHING_NEW = CATALOG["v4.read.pathsAgainNone"];

async function emitCheck(...events: StartCheckEvent[]): Promise<void> {
  await act(async () => { for (const event of events) server.checks.at(-1)!.onEvent(event); });
  await settle();
}

async function emitLists(...events: StartListsEvent[]): Promise<void> {
  await act(async () => { for (const event of events) server.lists.at(-1)!.onEvent(event); });
  await settle();
}

async function answerMerge(menu: SignedStartMenu = signedMenu(NUCLEAR_MENU)): Promise<void> {
  await act(async () => { server.merges.at(-1)!.answer({ source: "AI", menu }); });
  await settle();
}

async function failLists(error: unknown): Promise<void> {
  await act(async () => { server.lists.at(-1)!.fail(error); });
  await settle();
}

async function closeRefusalScreen(): Promise<void> {
  await click(refusalScreen()!.querySelector('[data-part="back"]')!);
}

/** Step 2 with the check passed: no list asked yet. */
async function checked(): Promise<HTMLDivElement> {
  const page = await mount();
  await click(nextButton());
  await emitCheck(CHECK, DONE);
  return page;
}

/** Step 2 with the first list landed (written for the assumed outcome answer alone). */
async function ready(): Promise<HTMLDivElement> {
  const page = await checked();
  await click(showButton()!);
  await emitLists(list(1), list(2), cut(2));
  await answerMerge();
  expect(rows()).toHaveLength(5);
  return page;
}

/** The lists asked again after "The north." was ticked. */
async function writingAgain(): Promise<HTMLDivElement> {
  const page = await ready();
  await click(north());
  await click(againButton()!);
  expect(server.lists).toHaveLength(2);
  return page;
}

const sentPurposeLines = (): unknown => server.createDebate.mock.calls.at(-1)![6];
type SentLane = { startCheck?: { ref: string }; startPaths: { menu?: SignedStartMenu; paths: unknown[] } };
const sentLane = (): SentLane => server.createDebate.mock.calls.at(-1)![8] as SentLane;

async function pressStart(): Promise<void> {
  await click(startButton());
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await settle();
}

describe("\"Write the paths again for your new answers\"", () => {
  it("after the list landed, ticking another answer shows the line beside the quota line and keeps the list; Start stays enabled", async () => {
    await ready();
    expect(againButton()).toBeUndefined();
    await click(north());
    const button = againButton();
    expect(button).toBeDefined();
    expect(button!.closest(".a4StartAgain")!.textContent).toContain(QUOTA);
    expect(rows()).toHaveLength(5);
    expect(startButton().disabled).toBe(false);
    expect(server.lists).toHaveLength(1);
  });

  it("what a press takes away is said before the button, and read with it; gone once the paths are being written, and when there is nothing to write again", async () => {
    const over = (): Element | null => host!.querySelector(".a4StartAgainOver");
    await ready();
    expect(over()).toBeNull();
    await click(north());
    expect(over()!.textContent).toBe("The list starts over. Only the paths you wrote stay.");
    expect(over()!.compareDocumentPosition(againButton()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.getElementById(againButton()!.getAttribute("aria-describedby")!)).toBe(over());
    await click(againButton()!);
    expect(over()).toBeNull();
    await emitLists(list(1), cut(1));
    await answerMerge(AGAIN_MENU);
    expect(over()).toBeNull();
  });

  it("its press asks the lists again with the new box and answers; the old list and Start work meanwhile; the new list replaces it", async () => {
    await writingAgain();
    const input = server.lists[1]!.input;
    expect(StartListsRequestSchema.safeParse(input).success).toBe(true);
    expect(input).toEqual({ question_line: Q, check: "chk.sig", site_language: "en", reading_level: "plain",
      box_line: `${Q}\n\nWhich region? The north.`, said: { answers: [NORTH, ASSUMED_PLAN] } });
    expect(rows()).toHaveLength(5);
    expect(startButton().disabled).toBe(false);
    expect(againButton()).toBeUndefined();
    expect(host!.querySelector(".a4StartAgain")!.textContent).toContain(WRITING);
    expect(againNothing()).toBeNull();
    await emitLists({ event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } }, list(1), cut(1));
    expect(server.merges).toHaveLength(2);
    const merge = server.merges[1]!.input;
    expect(StartMergeRequestSchema.safeParse(merge).success).toBe(true);
    expect(merge.clarify).toEqual({ answers: [NORTH, ASSUMED_PLAN] });
    expect(merge).not.toHaveProperty("prior_menu");
    expect(rows()).toHaveLength(5);
    await answerMerge(AGAIN_MENU);
    expect(rows()).toHaveLength(2);
    expect(againButton()).toBeUndefined();
    expect(host!.querySelector(".a4StartAgain")).toBeNull();
    expect(againNothing()).toBeNull();
    expect(startButton().disabled).toBe(false);
    // Start now goes with the new list.
    await pressStart();
    expect(sentLane().startPaths.menu).toEqual(AGAIN_MENU);
  });

  it("unticking back to the answers the list was written for takes the line away, with no call", async () => {
    await ready();
    await click(north());
    expect(againButton()).toBeDefined();
    await click(north());
    expect(againButton()).toBeUndefined();
    expect(server.lists).toHaveLength(1);
    expect(server.checks).toHaveLength(1);
  });

  it("two quick presses send one call", async () => {
    await ready();
    await click(north());
    const button = againButton()!;
    await act(async () => { button.click(); button.click(); });
    await settle();
    expect(server.lists).toHaveLength(2);
  });

  it("Start while the paths are written again: the debate starts with the old list's paths and the answers as they stand", async () => {
    await writingAgain();
    await pressStart();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(sentLane().startPaths.menu).toEqual(signedMenu(NUCLEAR_MENU));
    expect(sentLane().startPaths.paths).toHaveLength(5);
    expect(sentPurposeLines()).toEqual({ answers: [NORTH, ASSUMED_PLAN] });
  });

  it("a 409 START_PATHS_STALE on write again asks the check again silently, then the lists once more with its new check", async () => {
    await writingAgain();
    await failLists(STALE_409());
    expect(server.checks).toHaveLength(2);
    expect(server.checks[1]!.input).toEqual(server.checks[0]!.input);
    expect(rows()).toHaveLength(5);
    expect(startButton().disabled).toBe(false);
    await emitCheck(checkOf("chk2.sig"), DONE);
    expect(server.lists).toHaveLength(3);
    expect(server.lists[2]!.input).toEqual({ ...server.lists[1]!.input, check: "chk2.sig" });
    await emitLists(list(1), cut(1));
    expect(server.merges.at(-1)!.input).toMatchObject({ check_ref: "chk2.sig", clarify: { answers: [NORTH, ASSUMED_PLAN] } });
    await answerMerge(AGAIN_MENU);
    expect(rows()).toHaveLength(2);
  });
});

describe("the lists call refuses, or finds the check unavailable, on its own", () => {
  it("on write again, refused: the refusal screen; closing it keeps step 2, the old list, Start and the ticks; the line can be pressed again", async () => {
    await writingAgain();
    await emitLists(...REFUSED);
    expect(refusalScreen()).not.toBeNull();
    await closeRefusalScreen();
    expect(refusalScreen()).toBeNull();
    expect(againNothing()).toBeNull();
    expect(host!.querySelector(".a4ReadAskedTitle")).not.toBeNull();
    expect(rows()).toHaveLength(5);
    expect(startButton().disabled).toBe(false);
    expect(north().getAttribute("aria-pressed")).toBe("true");
    await click(againButton()!);
    expect(server.lists).toHaveLength(3);
    expect(server.lists[2]!.input).toEqual(server.lists[1]!.input);
  });

  it("on write again, the check unavailable: the old list and Start stay, the line comes back and can be pressed again", async () => {
    await writingAgain();
    await emitLists(...UNAVAILABLE);
    expect(rows()).toHaveLength(5);
    expect(startButton().disabled).toBe(false);
    // The old list stands, so the line saying the debate will choose its own paths would be untrue here.
    expect(host!.textContent).not.toContain(PASSING);
    expect(north().getAttribute("aria-pressed")).toBe("true");
    await click(againButton()!);
    expect(server.lists).toHaveLength(3);
  });

  it("on the first press, refused: the refusal screen; closing it keeps step 2 and the ticks, and 'Show me the paths' asks again", async () => {
    await checked();
    await click(north());
    await click(showButton()!);
    await emitLists(...REFUSED);
    expect(refusalScreen()).not.toBeNull();
    await closeRefusalScreen();
    expect(host!.querySelector(".a4ReadAskedTitle")).not.toBeNull();
    expect(north().getAttribute("aria-pressed")).toBe("true");
    // Nothing is on its way any more: the bar offers to ask for the paths again, as the button under the questions does.
    expect(startButton().textContent).toBe("Show me the paths");
    expect(startButton().disabled).toBe(false);
    expect(showButton()).toBeDefined();
    await click(showButton()!);
    expect(server.lists).toHaveLength(2);
    expect(server.lists[1]!.input).toEqual(server.lists[0]!.input);
  });

  it("on the first press, the check unavailable: its line, Start works, and 'Show me the paths' asks again", async () => {
    await checked();
    await click(north());
    await click(showButton()!);
    await emitLists(...UNAVAILABLE);
    expect(host!.textContent).toContain(PASSING);
    expect(startButton().disabled).toBe(false);
    expect(north().getAttribute("aria-pressed")).toBe("true");
    await click(showButton()!);
    expect(server.lists).toHaveLength(2);
    expect(server.lists[1]!.input).toEqual(server.lists[0]!.input);
  });
});

describe("one source for what the person said", () => {
  // A reply with a sentence that says the question back (its stretch for the outcome question too) and the harm mark.
  const RICH = { ...AI, harm: true, restatement: { parts: [
    { text: "You want " },
    { about: "outcome", phrases: ["a plan Romania could follow", "a clear verdict"], assumed: 0 },
    { text: " for " },
    { about: 0, phrases: ["the north", "the south"], assumed: 1 },
    { text: "." }
  ] } };

  it("changing nothing: the lists' answers are the server's assumed answers, and Start sends the same answers whole, with the harm mark", async () => {
    server.clarifyAnswer = () => Promise.resolve(RICH);
    await checked();
    await click(showButton()!);
    const assumed = assumedPurposeAnswersOf(RICH as AskClarifyResponse);
    expect(assumed).toHaveLength(2);
    expect(server.lists[0]!.input.said.answers).toEqual(assumed);
    await emitLists(list(1), cut(1));
    await answerMerge();
    await pressStart();
    expect(sentPurposeLines()).toEqual({ answers: assumed, harm: true });
    expect((sentPurposeLines() as { answers: unknown[] }).answers).toEqual(server.lists[0]!.input.said.answers);
  });
});

describe("review of Task 8", () => {
  /** The old list stands with Start, and the line is there to press again. */
  function oldListStands(): void {
    expect(rows()).toHaveLength(5);
    expect(startButton().disabled).toBe(false);
    expect(againButton()).toBeDefined();
    expect(host!.textContent).not.toContain(CATALOG["v4.start.readAgainNeeded"]!);
  }
  const drain = async (): Promise<void> => {
    for (let round = 0; round < 3; round += 1) {
      await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
      await settle();
    }
  };

  it("'Just answer it' with the lists refused: the lists are asked exactly once, and the refusal screen shows", async () => {
    await checked();
    await click(justLink());
    expect(server.lists).toHaveLength(1);
    await emitLists(...REFUSED);
    await drain();
    expect(server.lists).toHaveLength(1);
    expect(refusalScreen()).not.toBeNull();
    expect(server.createDebate).not.toHaveBeenCalled();
    await closeRefusalScreen();
    await drain();
    expect(server.lists).toHaveLength(1);
    expect(showButton()).toBeDefined();
  });

  it("'Just answer it' with the lists' check unavailable: asked once, and the debate starts with the AIs choosing its paths", async () => {
    await checked();
    await click(justLink());
    await emitLists(...UNAVAILABLE);
    await drain();
    expect(server.lists).toHaveLength(1);
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    // No list came, so none goes: the debate chooses its own paths, as after any lists call that ends with none.
    const lane = server.createDebate.mock.calls[0]![8] as { startPaths?: { menu?: unknown } } | undefined;
    expect(lane?.startPaths?.menu).toBeUndefined();
  });

  it("a second 409 on write again keeps the old list, Start and the line", async () => {
    await writingAgain();
    await failLists(STALE_409());
    await emitCheck(checkOf("chk2.sig"), DONE);
    expect(server.lists).toHaveLength(3);
    await failLists(STALE_409());
    oldListStands();
    await pressStart();
    expect(sentLane().startPaths.menu).toEqual(signedMenu(NUCLEAR_MENU));
    // Round 2: the write-again's new check stayed its own: the old menu goes with the check it was written under.
    expect(sentLane().startCheck?.ref).toBe("chk.sig");
  });

  it("round 2: a write-again whose silent check signed anew: after the swap, Start sends the new check with the new menu", async () => {
    await writingAgain();
    await failLists(STALE_409());
    await emitCheck(checkOf("chk2.sig"), DONE);
    await emitLists(list(1), cut(1));
    expect(server.merges.at(-1)!.input.check_ref).toBe("chk2.sig");
    await answerMerge(AGAIN_MENU);
    await pressStart();
    expect(sentLane().startPaths.menu).toEqual(AGAIN_MENU);
    expect(sentLane().startCheck?.ref).toBe("chk2.sig");
  });

  it("a language offer on the silent check of write again keeps the old list, Start and the line", async () => {
    await writingAgain();
    await failLists(STALE_409());
    await emitCheck({ event: "language_offer", data: { offer: { check_ref: "offer.sig", main_language: { code: "en", name: "English" },
      languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }], proposed_question: "Another question?" } } },
      { event: "end", data: { reason: "LANGUAGE_CHOICE" } });
    oldListStands();
  });

  it("a stale merge on write again keeps the old list, Start and the line", async () => {
    await writingAgain();
    await emitLists(list(1), cut(1));
    await act(async () => { server.merges.at(-1)!.fail(STALE_409()); });
    await settle();
    oldListStands();
  });

  it("signed out on write again: the old list stays and the signed-out line says why", async () => {
    await writingAgain();
    await failLists(new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED"));
    oldListStands();
    expect(againWhy()).toBe(CATALOG["v4.start.none.SIGNED_OUT"]);
    expect(againNothing()).toBeNull();
  });

  it("the network gone on write again: the offline line", async () => {
    await writingAgain();
    await failLists(new TypeError("Failed to fetch"));
    oldListStands();
    expect(againWhy()).toBe(CATALOG["v4.start.none.OFFLINE"]);
    expect(againNothing()).toBeNull();
  });

  it("the quota used up on write again: not the quota's line (it says Start waits, untrue beside the old list), but that the earlier paths stand", async () => {
    await writingAgain();
    await emitLists({ event: "none", data: { reason: "POOL_EMPTY" } });
    oldListStands();
    expect(againWhy()).toBeNull();
    expect(againNothing()).toBe(NOTHING_NEW);
    expect(host!.textContent).not.toContain(CATALOG["v4.start.none.QUOTA"]!);
  });

  it("nothing to offer on write again: the page says that the earlier paths stand; pressed again, that goes while they are written", async () => {
    await writingAgain();
    await emitLists({ event: "none", data: { reason: "NO_LISTS" } });
    oldListStands();
    expect(againWhy()).toBeNull();
    expect(againNothing()).toBe(NOTHING_NEW);
    await click(againButton()!);
    expect(server.lists).toHaveLength(3);
    expect(againNothing()).toBeNull();
  });
});

describe("final review A5: a broken lists stream lets the person ask again, as a check that could not run does", () => {
  const TOO_SLOW = CATALOG["v4.start.none.TOO_SLOW"]!;
  const OFFLINE = CATALOG["v4.start.none.OFFLINE"]!;
  /** How each break comes: the stream closing with no end (a restart), the network gone, the server draining, its own deadline. */
  const BREAKS: ReadonlyArray<readonly [string, () => Promise<void>, string]> = [
    ["the stream closes with no end (TRANSPORT)", async () => { await act(async () => { server.lists.at(-1)!.done(); }); await settle(); }, PASSING],
    ["the network goes (TRANSPORT)", () => failLists(new TypeError("Failed to fetch")), OFFLINE],
    ["the server drains for an upload (DRAINING)", () => emitLists({ event: "end", data: { reason: "DRAINING" } }), PASSING],
    ["the server's own deadline (DEADLINE)", () => emitLists({ event: "none", data: { reason: "DEADLINE" } }), TOO_SLOW]
  ];

  for (const [name, broken, line] of BREAKS) {
    it(`on the first press, ${name}: its line, Start works, and 'Show me the paths' asks again with the same check`, async () => {
      await checked();
      await click(north());
      await click(showButton()!);
      expect(showButton()).toBeUndefined();
      await broken();
      expect(host!.textContent).toContain(line);
      expect(startButton().disabled).toBe(false);
      expect(north().getAttribute("aria-pressed")).toBe("true");
      expect(showButton()).toBeDefined();
      await click(showButton()!);
      expect(server.lists).toHaveLength(2);
      expect(server.lists[1]!.input).toEqual(server.lists[0]!.input);
      expect(server.lists[1]!.input.check).toBe("chk.sig");
      expect(server.checks).toHaveLength(1);
      // The second reading lands as the first would have.
      await emitLists(list(1), cut(1));
      await answerMerge();
      expect(rows()).toHaveLength(5);
    });

    it(`on write again, ${name}: the old list and Start stay, the line comes back and asks again with the same check`, async () => {
      await writingAgain();
      await broken();
      expect(rows()).toHaveLength(5);
      expect(startButton().disabled).toBe(false);
      expect(north().getAttribute("aria-pressed")).toBe("true");
      await click(againButton()!);
      expect(server.lists).toHaveLength(3);
      expect(server.lists[2]!.input).toEqual(server.lists[1]!.input);
      expect(server.checks).toHaveLength(1);
    });
  }

  it("on the first press, the page's own give-up (DEADLINE, 215 s): the too-slow line, and 'Show me the paths' asks again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await checked();
      await click(showButton()!);
      await act(async () => { vi.advanceTimersByTime(215_000); });
      await settle();
      expect(host!.textContent).toContain(TOO_SLOW);
      expect(startButton().disabled).toBe(false);
      await click(showButton()!);
      expect(server.lists).toHaveLength(2);
      expect(server.lists[1]!.input).toEqual(server.lists[0]!.input);
      // The give-up stopped the first reading's calls; the new post is not stopped with them.
      await emitLists(list(1), cut(1));
      expect(server.merges).toHaveLength(1);
      await answerMerge();
      expect(rows()).toHaveLength(5);
    } finally {
      vi.useRealTimers();
    }
  });

  /** The browser offline (navigator.onLine false) until `up`, which also fires the browser's "online". */
  function goOffline(): { up: () => Promise<void> } {
    const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    return {
      up: async () => {
        onLine.mockRestore();
        await act(async () => { window.dispatchEvent(new Event("online")); });
        await settle();
      }
    };
  }

  it("pressed while already offline: nothing is posted, the offline line; back online 'Show me the paths' is there and posts with the same check", async () => {
    await checked();
    await click(north());
    const net = goOffline();
    try {
      await click(showButton()!);
      expect(server.lists).toHaveLength(0);
      expect(host!.textContent).toContain(OFFLINE);
      expect(startButton().disabled).toBe(false);
      expect(showButton()).toBeDefined();
    } finally {
      await net.up();
    }
    expect(host!.textContent).not.toContain(OFFLINE);
    await click(showButton()!);
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input.check).toBe("chk.sig");
    expect(server.lists[0]!.input.said.answers).toContainEqual({ ...NORTH });
    expect(server.checks).toHaveLength(1);
    await emitLists(list(1), cut(1));
    await answerMerge();
    expect(rows()).toHaveLength(5);
  });

  it("'Write the paths again' pressed while already offline: nothing is posted, the old list stays; back online the line posts with the same check", async () => {
    await ready();
    await click(north());
    const net = goOffline();
    try {
      await click(againButton()!);
      expect(server.lists).toHaveLength(1);
      expect(againWhy()).toBe(OFFLINE);
      expect(rows()).toHaveLength(5);
      expect(againButton()).toBeDefined();
    } finally {
      await net.up();
    }
    expect(againWhy()).toBeNull();
    await click(againButton()!);
    expect(server.lists).toHaveLength(2);
    expect(server.lists[1]!.input.check).toBe("chk.sig");
    expect(server.lists[1]!.input.said.answers).toContainEqual({ ...NORTH });
    expect(server.checks).toHaveLength(1);
  });

  it("a refusal, the quota used up or nothing to offer still asks nothing again by itself, and offers no 'Show me the paths'", async () => {
    for (const reason of ["POOL_EMPTY", "NO_LISTS", "OFF"] as const) {
      await act(async () => root?.unmount());
      host?.remove();
      server.lists = [];
      server.checks = [];
      await checked();
      await click(showButton()!);
      await emitLists({ event: "none", data: { reason } });
      expect(showButton(), reason).toBeUndefined();
      expect(server.lists, reason).toHaveLength(1);
    }
  });
});

describe("the ticked list written again", () => {
  const MINE = "Do we have enough engineers?";
  /** Another list under the same names. */
  const SAME_NAMES: SignedStartMenu = { menu: { ...NUCLEAR_MENU, menu_id: "s".repeat(22) }, ref: "menuSame.sig" };
  const undoButton = (): Element | null => host!.querySelector(".a4StartUndo");
  const prompt = (): Element | null => host!.querySelector("[data-pick-linking]");
  async function addOwn(text: string): Promise<void> {
    await click(host!.querySelector('[data-pick-act="own"]')!);
    const box = host!.querySelector<HTMLInputElement>(".pk-own input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { box.form!.requestSubmit(); });
    await settle();
  }
  async function land(menu: SignedStartMenu): Promise<void> {
    await emitLists(list(1), cut(1));
    await answerMerge(menu);
  }

  it("the offer stands in the list's own card, under the list", async () => {
    await ready();
    await click(north());
    const again = host!.querySelector(".a4StartCard .a4StartAgain")!;
    expect(again).not.toBeNull();
    const last = pickBox(listedKeys().at(-1)!);
    expect(last.compareDocumentPosition(again) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("on a phone the long press wraps, so the page is never wider than the window", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8");
    const phone = css.split("\n").filter((line) => line.startsWith("@media (max-width:759px)")).join("");
    expect(phone).toMatch(/[,{]\.a4StartAgainLine\{flex-wrap:wrap/u);
    expect(phone).toMatch(/[,}]\.a4StartAgainBtn\.btn\{max-width:100%;[^}]*white-space:normal/u);
  });

  it("while it is written the old list can still be ticked and linked; the new one comes with its own ticks, no link and no Undo, and the "
    + "path the person typed", async () => {
    await ready();
    await addOwn(MINE);
    await writingAgainNow();
    await click(pickBox("kp05"));
    await click(linkButton("kp01"));
    await click(linkTarget("kp02"));
    expect(linkedGroup("kp01")).not.toBeNull();
    expect(undoButton()).not.toBeNull();
    await land(SAME_NAMES);
    expect(host!.querySelector("[data-pick-group]")).toBeNull();
    expect(undoButton()).toBeNull();
    expect(rowTexts().filter((text) => text.includes(MINE))).toHaveLength(1);
    expect(tickedKeys().filter((key) => key.startsWith("kp"))).toEqual(["kp01", "kp02", "kp03", "kp04", "kp05", "kp06"].slice(0, rows().length - 1));
  });

  it("a path being linked when the new list lands is let go, also when the new list has a path of the same name", async () => {
    await ready();
    await writingAgainNow();
    await click(linkButton("kp01"));
    expect(prompt()).not.toBeNull();
    await land(SAME_NAMES);
    expect(listedKeys()).toContain("kp01");
    expect(prompt()).toBeNull();
    expect(startButton().disabled).toBe(false);
  });

  it("a line under a path of the old list goes with it, also when the new list calls another path by its name", async () => {
    const renamed: SignedStartMenu = { menu: { ...SAME_NAMES.menu,
      paths: NUCLEAR_MENU.paths.map((path) => ({ ...path, title: `${path.title}, again` })) }, ref: "menuRenamed.sig" };
    await ready();
    await click(pickBox("kp06"));
    await click(pickBox("kp07"));
    await click(pickBox("kp08"));
    expect(rows()).toHaveLength(7);
    const line = (): Element | null => host!.querySelector('[data-pick-note="kp08"]');
    expect(line()).not.toBeNull();
    await writingAgainNow();
    expect(line()).not.toBeNull();
    await land(renamed);
    expect(rows()).toHaveLength(7);
    expect(line()).toBeNull();
  });

  it("when the button that had the focus goes with the old list, the focus goes to the first path of the new one", async () => {
    await ready();
    await click(north());
    againButton()!.focus();
    await click(againButton()!);
    expect(document.activeElement).toBe(host!.querySelector(".a4StartAgainWriting"));
    await land(SAME_NAMES);
    expect(document.activeElement).toBe(pickBox(listedKeys()[0]!));
  });

  it("a list that lands while a pressed Start can still be taken back: the debate starts with the list the person saw", async () => {
    await ready();
    await writingAgainNow();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await click(startButton());
      await land(AGAIN_MENU);
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      await settle();
      expect(sentLane().startPaths.menu).toEqual(signedMenu(NUCLEAR_MENU));
    } finally {
      vi.useRealTimers();
    }
  });

  it("the new list comes on Undo", async () => {
    await ready();
    await writingAgainNow();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await click(startButton());
      const undo = (): HTMLButtonElement | null => host!.querySelector<HTMLButtonElement>(".v4Undo button");
      expect(undo()).not.toBeNull();
      await land(AGAIN_MENU);
      expect(server.createDebate).not.toHaveBeenCalled();
      await click(undo()!);
      expect(listedKeys()).toEqual(AGAIN_MENU.menu.paths.map((path) => path.path_ref));
      expect(server.createDebate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  async function writingAgainNow(): Promise<void> {
    await click(north());
    await click(againButton()!);
    expect(server.lists).toHaveLength(2);
  }
});
