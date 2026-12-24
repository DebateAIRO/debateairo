// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContractHttpError, StartListsRequestSchema, StartMergeRequestSchema, warmCrisisCheck, type StartCheckEvent, type StartCheckRequest,
  type StartListsEvent, type StartListsRequest, type StartMenu, type StartMergeRequest, type StartMergeResponse
} from "@debateai/contract";

/*
 * Intent first (plan 2026-12-21, Task 7; spec §5, step 2's two moments; owner: "the paths are not waiting for the clarifying
 * questions"): Next asks only the question check (and the clarifying questions); no path is written yet, and a button at the bottom
 * of the questions, "Show me the paths", asks for the lists, posted with the question box as it stands and every answer (the ticked
 * ones and the assumed outcome answer). Until then Start waits with "Paths coming…". The language choice of Next asks the check
 * again, never the lists. A kept step 2 opens as it was: with the button and nothing posted when no list had been asked, with its
 * menu and no button when one had. The page, its hooks, the card and the bar are the real ones; only the session, the consent and
 * the server are stood in. Every text is made up.
 */
type CheckCall = { input: StartCheckRequest; onEvent: (event: StartCheckEvent) => void; done: () => void };
type ListsCall = { input: StartListsRequest; onEvent: (event: StartListsEvent) => void; fail: (error: unknown) => void };
type MergeCall = { input: StartMergeRequest; answer: (response: StartMergeResponse) => void };

const server = vi.hoisted(() => ({
  clarifyAnswer: (_line: string): Promise<unknown> => Promise.resolve({ source: "NONE" }),
  free: false,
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
    getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: server.free ? "FREE" : "PLUS",
      start_step: server.free ? { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [5, 8, 11] }
        : { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] } }),
    clarifyAsk: async (input: { question_line: string }) => server.clarifyAnswer(input.question_line),
    startPathCheck: (input: StartCheckRequest, onEvent: (event: StartCheckEvent) => void, signal: AbortSignal) => new Promise<void>((done, reject) => {
      abortable(signal, reject);
      server.checks.push({ input, onEvent, done });
    }),
    startPathLists: (input: StartListsRequest, onEvent: (event: StartListsEvent) => void, signal: AbortSignal) => new Promise<void>((_done, reject) => {
      abortable(signal, reject);
      server.lists.push({ input, onEvent, fail: reject });
    }),
    startPathMerge: (input: StartMergeRequest, signal?: AbortSignal) => new Promise<StartMergeResponse>((answer, reject) => {
      abortable(signal, reject);
      server.merges.push({ input, answer });
    })
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { ASK_CLARIFY_GO_ON_MS } from "../../apps/ui/lib/v4/clarifyWait.js";
import { pathPlanFromMenu, pathPlanFromPicks } from "../../apps/ui/lib/v4/pathPlan.js";
import { boxOf } from "../../apps/ui/lib/v4/questionBox.js";
import { keptOfSaved, savedDocOf } from "../../apps/ui/lib/v4/savedQuestion.js";
import type { V4StartKept, V4StartReading } from "../../apps/ui/lib/v4/startKept.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, signedList, signedMenu } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const NEW_DEBATE = messages("newDebate");

const Q = START_FIXTURE_QUESTION;
const REWRITE = "Should Romania build new nuclear power plants?";
const SHOW = "Show me the paths";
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
const OFFER = { check_ref: "offer.sig", main_language: { code: "en", name: "English" },
  languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }], proposed_question: REWRITE };

const checkOf = (ref: string): StartCheckEvent => ({ event: "check", data: { check_ref: ref, language: { code: "en", name: "English" }, seats: 4 } });
const CHECK = checkOf("chk.sig");
const DONE: StartCheckEvent = { event: "end", data: { reason: "DONE" } };
const list = (n: number): StartListsEvent => ({ event: "list", data: { list: signedList(n) } });
const cut = (listsIn: number): StartListsEvent => ({ event: "cut", data: { lists_in: listsIn } });

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  server.clarifyAnswer = () => Promise.resolve(AI);
  server.free = false;
  server.checks = [];
  server.lists = [];
  server.merges = [];
  server.createDebate.mockReset();
  server.createDebate.mockImplementation(async () => ({ id: "11111111-1111-4111-8111-111111111111" }));
  router.push.mockReset();
  window.history.replaceState(null, "", "/debates");
});
afterEach(async () => {
  vi.useRealTimers();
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

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await settle();
}

const buttonNamed = (name: string, within: ParentNode = document): HTMLButtonElement | undefined =>
  [...within.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);
const nextButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!;
const startButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
const justLink = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarJust")!;
/** The button under the questions; the bar's big button says the same while nobody has asked for the paths (`startButton`). */
const showButton = (): HTMLButtonElement | undefined => host!.querySelector<HTMLButtonElement>(".a4ReadShowPathsBtn") ?? undefined;
/** The paths Start would look into. */
const rows = (): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>("[data-pick-row]")].filter((row) => row.querySelector(".pk-num") !== null);

async function emitCheck(...events: StartCheckEvent[]): Promise<void> {
  await act(async () => { for (const event of events) server.checks.at(-1)!.onEvent(event); });
  await settle();
}

async function emitLists(...events: StartListsEvent[]): Promise<void> {
  await act(async () => { for (const event of events) server.lists.at(-1)!.onEvent(event); });
  await settle();
}

async function answerMerge(menu: StartMenu = NUCLEAR_MENU): Promise<void> {
  await act(async () => { server.merges.at(-1)!.answer({ source: "AI", menu: signedMenu(menu) }); });
  await settle();
}

/** Step 2 with the check passed: no list asked yet. */
async function checked(): Promise<HTMLDivElement> {
  const page = await mount();
  await click(nextButton());
  await emitCheck(CHECK, DONE);
  return page;
}

describe("Next asks the check only; the paths wait for \"Show me the paths\"", () => {
  it("after Next: the check is asked once and no list; the button sits at the bottom of the questions; the bar's big button asks for them too", async () => {
    const page = await mount();
    await click(nextButton());
    expect(server.checks).toHaveLength(1);
    expect(server.checks[0]!.input).toEqual({ question_line: Q, site_language: "en", reading_level: "plain", before_start_id: expect.any(String) });
    await emitCheck(CHECK, DONE);
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(0);
    const button = showButton();
    expect(button).toBeDefined();
    const questions = page.querySelector(".a4AskCard")!;
    expect(questions.contains(button!)).toBe(true);
    const lastBlock = [...questions.querySelectorAll('.a4AskBlock[role="group"]')].at(-1)!;
    expect(lastBlock.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing is on its way, so nothing says so.
    expect(host!.textContent).not.toContain("Paths coming…");
    expect(startButton().textContent).toBe(SHOW);
    expect(startButton().disabled).toBe(false);
    // No path is being written yet: the card "What we'll look into" shows nothing.
    expect(page.querySelector(".a4StartCard")).toBeNull();
  });

  it("with the box emptied, the big button still says Show me the paths but cannot be pressed, and nothing is asked", async () => {
    await checked();
    expect([startButton().textContent, startButton().disabled]).toEqual([SHOW, false]);
    const ownWords = buttonNamed("Use my words instead", host!);
    if (ownWords !== undefined) await click(ownWords);
    const box = host!.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    expect([startButton().textContent, startButton().disabled]).toEqual([SHOW, true]);
    expect(showButton()!.disabled).toBe(true);
    await click(startButton());
    expect(server.lists).toHaveLength(0);
    expect(server.createDebate).not.toHaveBeenCalled();
  });

  it("tick one answer, press the button: the lists are asked once with the box and the answers (the assumed outcome one too); the menu lands", async () => {
    await checked();
    await click(buttonNamed("The north.", host!)!);
    await click(showButton()!);
    expect(server.lists).toHaveLength(1);
    const input = server.lists[0]!.input;
    expect(StartListsRequestSchema.safeParse(input).success).toBe(true);
    // The check names the question the lists are for, so the request carries no id of its own.
    expect(input).toEqual({ question_line: Q, check: "chk.sig", site_language: "en", reading_level: "plain",
      box_line: `${Q}\n\nWhich region? The north.`, said: { answers: [NORTH, ASSUMED_PLAN] } });
    expect(input.box_line).toContain("Which region? The north.");
    expect(showButton()).toBeUndefined();
    expect(startButton().disabled).toBe(true);
    await emitLists({ event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } }, list(1), list(2), cut(2));
    expect(server.merges).toHaveLength(1);
    expect(StartMergeRequestSchema.safeParse(server.merges[0]!.input).success).toBe(true);
    expect(server.merges[0]!.input.clarify).toEqual({ answers: [NORTH, ASSUMED_PLAN] });
    await answerMerge();
    expect(rows()).toHaveLength(5);
    expect(startButton().disabled).toBe(false);
    expect(server.checks).toHaveLength(1);
  });

  it("the bar's big button does what the one under the questions does: it asks for the paths once, starts nothing, and only then says they are coming", async () => {
    await checked();
    await click(startButton());
    expect(server.lists).toHaveLength(1);
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(showButton()).toBeUndefined();
    expect(startButton().textContent).toBe("Paths coming…");
    expect(startButton().disabled).toBe(true);
    await click(startButton());
    expect(server.lists).toHaveLength(1);
  });

  it("an answer changed after the press: nothing is asked again, and the merge reads the answers the lists were asked for", async () => {
    await checked();
    await click(showButton()!);
    expect(server.lists[0]!.input.said).toEqual({ answers: [ASSUMED_PLAN] });
    expect(server.lists[0]!.input.box_line).toBe(Q);
    await click(buttonNamed("The north.", host!)!);
    expect(server.lists).toHaveLength(1);
    expect(server.checks).toHaveLength(1);
    await emitLists(list(1), cut(1));
    expect(server.merges[0]!.input.clarify).toEqual({ answers: [ASSUMED_PLAN] });
  });

  it("a language offer at Next, then Use: the check is asked again with the choice, never the lists; the button follows its check", async () => {
    await mount();
    await click(nextButton());
    await emitCheck({ event: "language_offer", data: { offer: OFFER } }, { event: "end", data: { reason: "LANGUAGE_CHOICE" } });
    await click(buttonNamed(NEW_DEBATE["newDebate.languageCheck.use"]!)!);
    expect(server.checks).toHaveLength(2);
    expect(server.checks[1]!.input).toEqual({ question_line: REWRITE, site_language: "en", reading_level: "plain", before_start_id: server.checks[0]!.input.before_start_id,
      question_language_choice: { check_ref: "offer.sig", choice: "USE_REWRITE", original_question_line: Q } });
    expect(server.lists).toHaveLength(0);
    expect(showButton()).toBeUndefined();
    await emitCheck(checkOf("chk2.sig"), DONE);
    expect(server.lists).toHaveLength(0);
    await click(showButton()!);
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input).toMatchObject({ question_line: REWRITE, check: "chk2.sig", box_line: REWRITE,
      question_language_choice: { check_ref: "offer.sig", choice: "USE_REWRITE", original_question_line: Q } });
  });

  it("a lists call refused START_PATHS_STALE: the check is asked again silently and the lists once more with its new check", async () => {
    await checked();
    await click(showButton()!);
    await act(async () => { server.lists[0]!.fail(new ContractHttpError("SERVER_FAILURE", 409, "START_PATHS_STALE", "START_PATHS_STALE")); });
    await settle();
    expect(server.checks).toHaveLength(2);
    expect(server.checks[1]!.input).toEqual(server.checks[0]!.input);
    expect(startButton().textContent).toBe("Paths coming…");
    await emitCheck(checkOf("chk2.sig"), DONE);
    expect(server.lists).toHaveLength(2);
    expect(server.lists[1]!.input).toEqual({ ...server.lists[0]!.input, check: "chk2.sig" });
    // A second refusal is not retried: the reading is stale.
    await act(async () => { server.lists[1]!.fail(new ContractHttpError("SERVER_FAILURE", 409, "START_PATHS_STALE", "START_PATHS_STALE")); });
    await settle();
    expect(server.checks).toHaveLength(2);
    expect(host!.textContent).toContain("We need to read your question again. Press Back, then Next.");
  });

  it("'Just answer it' before any list: it asks for the lists itself, then goes when the menu lands, the paths chosen by the AIs", async () => {
    await checked();
    expect(justLink().getAttribute("aria-disabled")).toBeNull();
    await click(justLink());
    expect(server.lists).toHaveLength(1);
    expect(server.createDebate).not.toHaveBeenCalled();
    await emitLists(list(1), list(2), cut(2));
    await answerMerge();
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    const lane = server.createDebate.mock.calls[0]![8] as { startPaths: { chosen_by: string } };
    expect(lane.startPaths.chosen_by).toBe("AIS");
  });
});

/*
 * Intent first × one company (integration, fourth joining; dev's PR #707): the server holds the ask because only one company's AIs can be
 * reached. In this flow the reading has always run by then (its check at Next, its lists at "Show me the paths"), so the notice says only
 * that the debate has not started yet, never that nothing was used from the quota. The first ask with no reading keeps the other body:
 * v4-one-company-ask.test.tsx.
 */
describe("the one-company notice after Next, the questions and \"Show me the paths\"", () => {
  const HELD = () => new ContractHttpError("UNPROCESSABLE", 409, "ASK_ONE_COMPANY_NOTICE_REQUIRED", "ASK_ONE_COMPANY_NOTICE_REQUIRED");
  const notice = (): HTMLElement | null => host!.querySelector<HTMLElement>("[data-one-company-notice='ask']");
  const laneOf = (call: number) => server.createDebate.mock.calls[call]![8] as { startCheck?: unknown; startPaths?: { chosen_by: string } } | undefined;
  async function sent(): Promise<void> {
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
  }
  function saysNotStartedYet(): void {
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(notice()!.querySelector("[role='alert']")!.textContent)
      .toBe(`${CATALOG["v4.oneCompany.ask.title"]!}${CATALOG["v4.oneCompany.ask.bodyAtStart"]!}`);
    expect(notice()!.textContent).not.toMatch(/quota/u);
  }

  it("Start with the paths shown: the notice, then \"Start with one company\" sends the same ask with its sign; no list is asked again", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    await checked();
    expect(notice()).toBeNull();
    await click(showButton()!);
    await emitLists(list(1), list(2), cut(2));
    await answerMerge();
    expect(rows().length).toBeGreaterThan(0);
    await click(startButton());
    await sent();
    expect(laneOf(0)?.startCheck).toEqual({ ref: "chk.sig" });
    expect(laneOf(0)?.startPaths).toMatchObject({ chosen_by: "PERSON" });
    saysNotStartedYet();
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    const [first, second] = server.createDebate.mock.calls as unknown[][];
    for (const at of [0, 1, 2, 3, 4, 5, 6]) expect(second![at], `argument ${String(at)}`).toBe(first![at]);
    expect(second![7]).toEqual({ ...(first![7] as object | undefined), oneCompanyNotice: true });
    expect(second![8]).toEqual(first![8]);
    expect(notice()).toBeNull();
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
    expect(router.push).toHaveBeenCalledWith("/debates/11111111-1111-4111-8111-111111111111");
  });

  it("\"Wait for the others\" sends the same ask with the paths shown, to wait; no list is asked again", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    await checked();
    await click(showButton()!);
    await emitLists(list(1), list(2), cut(2));
    await answerMerge();
    await click(startButton());
    await sent();
    saysNotStartedYet();
    await click(notice()!.querySelector<HTMLButtonElement>("[data-one-company-wait]")!);
    await sent();
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    const [first, second] = server.createDebate.mock.calls as unknown[][];
    expect(second![7]).toEqual({ ...(first![7] as object | undefined), waitForOthers: true });
    expect(second![8]).toEqual(first![8]);
    expect(notice()).toBeNull();
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toHaveLength(1);
  });

  it("'Just answer it' before any list, the lists ending with none: the ask carries the check alone, and the notice says the same", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    await checked();
    await click(justLink());
    await emitLists({ event: "none", data: { reason: "TRANSPORT" } });
    await sent();
    expect(laneOf(0)?.startCheck).toEqual({ ref: "chk.sig" });
    expect(laneOf(0)?.startPaths).toBeUndefined();
    saysNotStartedYet();
  });
});

describe("a kept step 2 remembers whether the lists were asked", () => {
  const reading = (listsAsked: boolean): V4StartReading => ({
    check: { ref: "chk.sig" }, menu: listsAsked ? signedMenu(NUCLEAR_MENU) : null, lateLists: [], end: listsAsked ? "READY" : "LEFT_EARLY",
    checkedLine: Q, readingLevel: "plain", language: null, seats: null, listsAsked,
    listsFor: listsAsked ? { line: Q, answers: [ASSUMED_PLAN] } : null
  });
  const keptOf = (listsAsked: boolean): V4StartKept => {
    const plan = listsAsked ? pathPlanFromMenu(NUCLEAR_MENU, 5, false) : { ...pathPlanFromPicks([], false), width: 5 };
    const kept: V4StartKept = {
      v: 1, readLine: Q, box: boxOf(Q), sentGoal: { answers: [], matters: "" }, clarify: AI as V4StartKept["clarify"], check: { ref: "chk.sig" },
      menu: listsAsked ? signedMenu(NUCLEAR_MENU) : null, lists: [], lateLists: [], end: listsAsked ? "READY" : "LEFT_EARLY", plan, width: 5,
      mode: "thorough", carryOn: false, listsAsked, listsFor: reading(listsAsked).listsFor
    };
    // Through the account's document, as Pick up and a reload read it.
    const doc = savedDocOf({ kept, reading: reading(listsAsked) });
    expect(doc.page.lists_asked).toBe(listsAsked);
    return keptOfSaved(doc)!;
  };

  it("lists_asked false: the button shows and nothing is posted; its press asks the lists with the kept check", async () => {
    await mount(keptOf(false));
    expect(host!.querySelector(".a4AskReadTitle")).not.toBeNull();
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(0);
    expect(showButton()).toBeDefined();
    expect(startButton().textContent).toBe(SHOW);
    expect(startButton().disabled).toBe(false);
    await click(showButton()!);
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input).toMatchObject({ question_line: Q, check: "chk.sig", box_line: Q, said: { answers: [ASSUMED_PLAN] } });
  });

  it("lists_asked true: the kept menu shows, with no button, and nothing is posted", async () => {
    await mount(keptOf(true));
    expect(rows()).toHaveLength(5);
    expect(showButton()).toBeUndefined();
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(0);
    expect(server.merges).toHaveLength(0);
  });
});

describe("review of Task 7", () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };
  const STALE_409 = () => new ContractHttpError("SERVER_FAILURE", 409, "START_PATHS_STALE", "START_PATHS_STALE");

  it("a reopened question read under an accepted rewrite, its check gone stale: no silent check without the choice; it is read again", async () => {
    const kept: V4StartKept = {
      v: 1, readLine: REWRITE, box: boxOf(REWRITE), sentGoal: { answers: [], matters: "" }, clarify: AI as V4StartKept["clarify"],
      check: { ref: "chk.sig", original_question_line: Q }, menu: null, lists: [], lateLists: [], end: "LEFT_EARLY",
      plan: { ...pathPlanFromPicks([], false), width: 5 }, width: 5, mode: "thorough", carryOn: false, listsAsked: false, listsFor: null
    };
    await mount(kept);
    await click(showButton()!);
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input).toMatchObject({ question_line: REWRITE, check: "chk.sig" });
    await act(async () => { server.lists[0]!.fail(STALE_409()); });
    await settle();
    // No check was posted with the rewrite and no choice (its new check would hold no original line, which Start sends).
    expect(server.checks).toHaveLength(0);
    expect(host!.textContent).toContain("We need to read your question again. Press Back, then Next.");
    expect(startButton().disabled).toBe(true);
    expect(server.createDebate).not.toHaveBeenCalled();
    // Back, then Next: the person's own words are read afresh, so the language choice is asked as it should be.
    await click(host!.querySelector<HTMLButtonElement>(".a4AskBack")!);
    await click(nextButton());
    expect(server.checks).toHaveLength(1);
    expect(server.checks[0]!.input).toEqual({ question_line: Q, site_language: "en", reading_level: "plain", before_start_id: expect.any(String) });
  });

  it("'Just answer it' while the questions are still coming: nothing is asked until they come, then the lists go with their assumed answer", async () => {
    const reply = deferred<unknown>();
    server.clarifyAnswer = () => reply.promise;
    await mount();
    await click(nextButton());
    await emitCheck(CHECK, DONE);
    expect(showButton()).toBeUndefined();
    expect([startButton().textContent, startButton().disabled]).toEqual([SHOW, true]);
    await click(justLink());
    expect(server.lists).toHaveLength(0);
    // The press asked for the paths, so they are coming: the bar says so, and offers no second way to ask.
    expect([startButton().textContent, startButton().disabled]).toEqual(["Paths coming…", true]);
    await act(async () => { reply.resolve(AI); });
    await settle();
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input.said).toEqual({ answers: [ASSUMED_PLAN] });
  });

  it("'Just answer it' while the questions are still coming, and the clarifying call fails: the lists go with no answers", async () => {
    const reply = deferred<unknown>();
    server.clarifyAnswer = () => reply.promise;
    await mount();
    await click(nextButton());
    await emitCheck(CHECK, DONE);
    await click(justLink());
    expect(server.lists).toHaveLength(0);
    await act(async () => { reply.reject(new ContractHttpError("TOO_MANY_REQUESTS", 429, "RATE_LIMITED")); });
    await settle();
    expect(server.lists).toHaveLength(1);
    expect(server.lists[0]!.input).toMatchObject({ box_line: Q, said: { answers: [] } });
  });

  // The press waits for the lists; the notice that a Free debate is public stood when it was made, so nothing asks for a second one.
  it.each([["the questions are there", true], ["they are still coming at 15 seconds", false]])("Free, the public notice on the page: 'Just answer it' before any list goes in one press, with the notice's sign, when %s", async (_when, came) => {
    vi.useFakeTimers();
    server.free = true;
    if (!came) server.clarifyAnswer = () => new Promise(() => undefined);
    await checked();
    expect(host!.querySelector(".a4AskPublicNotice")).not.toBeNull();
    await click(justLink());
    if (!came) {
      expect(server.lists).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(ASK_CLARIFY_GO_ON_MS); });
      await settle();
    }
    expect(server.lists).toHaveLength(1);
    await emitLists(list(1), list(2), cut(2));
    await answerMerge();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await settle();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(server.createDebate.mock.calls[0]![7]).toEqual({ freePublicNotice: true });
  });

  it("a failed clarifying call (or one with no questions) still shows the button, and the lists go with no answers", async () => {
    for (const fails of [true, false]) {
      server.clarifyAnswer = () => fails ? Promise.reject(new ContractHttpError("TOO_MANY_REQUESTS", 429, "RATE_LIMITED")) : Promise.resolve({ source: "NONE" });
      server.checks = [];
      server.lists = [];
      await checked();
      expect(showButton()).toBeDefined();
      await click(showButton()!);
      expect(server.lists).toHaveLength(1);
      expect(server.lists[0]!.input).toMatchObject({ box_line: Q, said: { answers: [] } });
      await act(async () => root?.unmount());
      host?.remove();
      root = null;
      host = null;
    }
  });

  it("'Just answer it' before any list, the lists ending with none: the debate still starts (it chooses its own paths)", async () => {
    await checked();
    await click(justLink());
    expect(server.lists).toHaveLength(1);
    await emitLists({ event: "none", data: { reason: "TRANSPORT" } });
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
  });

  it("pressing the button puts focus on step 2's heading, not on the page's body", async () => {
    await checked();
    await act(async () => { showButton()!.focus(); });
    await click(showButton()!);
    expect(showButton()).toBeUndefined();
    expect(document.activeElement).toBe(host!.querySelector(".a4ReadAskedTitle"));
  });

  it("an old saved draft written without lists_asked opens as asked: its menu, no button, nothing posted", async () => {
    const plan = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
    const kept: V4StartKept = {
      v: 1, readLine: Q, box: boxOf(Q), sentGoal: { answers: [], matters: "" }, clarify: AI as V4StartKept["clarify"], check: { ref: "chk.sig" },
      menu: signedMenu(NUCLEAR_MENU), lists: [], lateLists: [], end: "READY", plan, width: 5, mode: "thorough", carryOn: false
    };
    const doc = savedDocOf({ kept, reading: { check: { ref: "chk.sig" }, menu: signedMenu(NUCLEAR_MENU), lateLists: [], end: "READY",
      checkedLine: Q, readingLevel: "plain", language: null, seats: null, listsAsked: true, listsFor: null } });
    expect(doc.page).not.toHaveProperty("lists_asked");
    expect(doc.page).not.toHaveProperty("lists_for");
    await mount(keptOfSaved(doc)!);
    expect(rows()).toHaveLength(5);
    expect(showButton()).toBeUndefined();
    expect(server.checks).toHaveLength(0);
    expect(server.lists).toHaveLength(0);
  });
});
