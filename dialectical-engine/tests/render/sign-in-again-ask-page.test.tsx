// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck } from "@debateai/contract";

/*
 * The ask page from Next to Start, met by a sign-in that has ended: every press that needs the server asks for the sign-in in the one dialog
 * over the page, and once the page's own account signed in, the very same request goes once more, and only once. Cancelled, nothing more is
 * sent and the page keeps everything. What the page asks by itself never opens the dialog. The page, its hooks, its card and the dialog's
 * engine are the real ones; the server is stood in, and every one of its answers is made up.
 */
type Route = "clarify" | "check" | "lists" | "merge" | "combine" | "fit" | "ask" | "keptList" | "keptRead" | "keptSave" | "consent";
type Call = Readonly<{ route: Route; input: unknown; refused: boolean; signal: AbortSignal | undefined; onEvent: (event: unknown) => void;
  answer: (value: unknown) => void }>;
const server = vi.hoisted(() => ({
  account: "ana" as string | null,
  plan: "PLUS",
  /** How many paths the card opens with; Free takes at most three. */
  width: 5,
  calls: [] as Call[],
  refuse: (): unknown => new Error("set below"),
  answers: {} as Partial<Record<Route, (input: unknown) => unknown>>
}));
/** One call as the API takes it: refused before any work without a session; otherwise answered at once, or when the test says. */
const take = vi.hoisted(() => (route: Route, input: unknown, signal?: AbortSignal, onEvent: (event: never) => void = () => undefined): Promise<never> =>
  new Promise((answer, reject) => {
    const refused = server.account === null;
    server.calls.push({ route, input, refused, signal, onEvent: onEvent as Call["onEvent"], answer: answer as Call["answer"] });
    signal?.addEventListener("abort", () => { reject(new DOMException("The operation was aborted.", "AbortError")); });
    if (refused) reject(server.refuse());
    else if (server.answers[route] !== undefined) (answer as Call["answer"])(server.answers[route]!(input));
  }));
const consent = vi.hoisted(() => ({ asked: 0 }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/debates" }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => { consent.asked += 1; return true; }, declined: false, dialog: null })
}));
vi.mock("@/lib/v4/startUndo", async (original) => ({ ...(await original<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0 }));
vi.mock("@/lib/api", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/api.js")>();
  return {
    ...real,
    createDebate: (...[question, config, token, , ...rest]: Parameters<typeof real.createDebate>) =>
      real.createDebate(question, config, token, { submitAsk: (input: unknown) => take("ask", input) } as never, ...rest),
    contractClient: {
      readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
      readDigLinks: async () => ({ parent: null, children: [] }),
      readReadingLevel: async () => ({ reading_level: "plain" }),
      saveReadingLevel: async () => ({ reading_level: "plain" }),
      getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: server.plan,
        start_step: { lists: "ON", widths: { options: [3, 5, 7], default: server.width }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] } }),
      clarifyAsk: (input: unknown, signal?: AbortSignal) => take("clarify", input, signal),
      startPathCheck: (input: unknown, onEvent: (event: never) => void, signal: AbortSignal) => take("check", input, signal, onEvent),
      startPathLists: (input: unknown, onEvent: (event: never) => void, signal: AbortSignal) => take("lists", input, signal, onEvent),
      startPathMerge: (input: unknown, signal?: AbortSignal) => take("merge", input, signal),
      startPathCombine: (input: unknown, signal?: AbortSignal) => take("combine", input, signal),
      startPathFit: (input: unknown, signal?: AbortSignal) => take("fit", input, signal),
      listSavedQuestions: () => take("keptList", null),
      readSavedQuestion: (id: string) => take("keptRead", id),
      createSavedQuestion: (doc: unknown) => take("keptSave", doc),
      saveSavedQuestion: (_id: string, _revision: number, doc: unknown) => take("keptSave", doc),
      deleteSavedQuestion: async () => undefined
    }
  };
});

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { SignInAgainDialog } from "../../apps/ui/components/SignInAgainDialog.js";
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { loadMovedPageAnew, loadPageForAnotherPerson } from "../../apps/ui/lib/loadPageAnew.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { closeSignInAgain, hostSignInAgain, readSignInAgain, signInAgainPageOpened } from "../../apps/ui/lib/signInAgain.js";
import { ASK_CLARIFY_PAGE_WAIT_MS } from "../../apps/ui/lib/v4/clarifyWait.js";
import { pathPlanFromPicks } from "../../apps/ui/lib/v4/pathPlan.js";
import { boxOf } from "../../apps/ui/lib/v4/questionBox.js";
import { useAskClarify } from "../../apps/ui/lib/v4/useAskClarify.js";
import { START_PAGE_WAITS, useStartPaths } from "../../apps/ui/lib/v4/useStartPaths.js";
import { resetSignInTrip } from "../../apps/ui/lib/signInTrip.js";
import { resetTabKept, tabIsOf } from "../../apps/ui/lib/v4/tabKept.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { toGoogleAndBack, type Trip } from "../support/sign-in-trip.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, signedList, signedMenu } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const NEW_DEBATE = messages("newDebate");
const Q = START_FIXTURE_QUESTION;
const REWRITE = "Should Romania build new nuclear power plants?";
const RUN = "11111111-1111-4111-8111-111111111111";
const SIGNED_OUT = CATALOG["v4.start.none.SIGNED_OUT"]!;
const SHOW = CATALOG["v4.read.showPaths"]!;
const AGAIN = "Write the paths again for your new answers";
const JUST = "Just answer it";
const AI = { source: "AI", questions: [{ text: "Until when?", answers: ["Up to 2030.", "Up to 2050."] }] };
const CHECK = { event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } };
const DONE = { event: "end", data: { reason: "DONE" } };
const OFFER = { check_ref: "offer.sig", main_language: { code: "en", name: "English" },
  languages_seen: [{ code: "en", name: "English" }, { code: "ro", name: "Romanian" }], proposed_question: REWRITE };
const LISTS = [1, 2].map((n) => ({ event: "list", data: { list: signedList(n) } }));
const CUT = { event: "cut", data: { lists_in: 2 } };

let releaseCookies: () => void = () => undefined;
let sessions = 0;
let change: () => void = () => undefined;
/** Signs this account in, with a session cookie of its own; null ends the sign-in. */
function holds(account: string | null): void {
  releaseCookies();
  server.account = account;
  const cookies = account === null ? null : holdSessionCookies(sessions += 1);
  releaseCookies = () => { cookies?.drop(); releaseCookies = () => undefined; };
}
async function settle(): Promise<void> {
  for (let round = 0; round < 6; round += 1) await act(async () => { for (let tick = 0; tick < 12; tick += 1) await Promise.resolve(); });
}
async function signsIn(account = "ana"): Promise<void> {
  await act(async () => { holds(account); change(); });
  await settle();
}

let unhost: () => void = () => undefined;
/** The part of every page that draws the dialog, on a page that has just been loaded. */
function hostPage(): void {
  pageLoaded(heldSessionCookie, "/debates");
  unhost = hostSignInAgain({
    client: { readSession: async () => { if (server.account === null) throw server.refuse(); return { asker_id: server.account } as never; } },
    onSignInChange: (listener) => { change = listener; return () => undefined; },
    later: () => () => undefined,
    loadAnew: () => { throw new Error("not in these tests"); }
  });
  signInAgainPageOpened("/debates");
}
let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(async () => {
  server.refuse = () => new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED", "SESSION_REQUIRED");
  server.calls = [];
  server.answers = { clarify: () => AI, keptList: () => ({ questions: [] }), keptSave: () => ({ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000a01", revision: 1 }),
    keptRead: (id) => ({ id, question: Q, saved_at: "2026-10-20T09:00:00.000Z", revision: 1, state: "READY", doc: null }),
    ask: () => ({ run_ref: RUN, status: "QUEUED" }) };
  consent.asked = 0;
  server.plan = "PLUS";
  server.width = 5;
  router.push.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/debates");
  holds("ana");
  hostPage();
  await settle();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  unhost();
  releaseCookies();
  resetSignInTrip();
  resetTabKept();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const calls = (route: Route): Call[] => server.calls.filter((call) => call.route === route);
const last = (route: Route): Call => calls(route).at(-1)!;
const buttonNamed = (name: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll("button")].find((one) => one.textContent?.trim() === name);
const nextButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!;
const startButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
const justButton = (): HTMLButtonElement => [...host!.querySelectorAll("button")].find((one) => one.textContent?.trim().startsWith(JUST))!;
const onStepTwo = (): boolean => host!.querySelector(".a4AskReadTitle") !== null;
const rows = (): number => host!.querySelectorAll("[data-pick-row] .pk-num").length;

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await settle();
}
/** A press whose Undo window (none here) runs out. */
async function press(target: Element): Promise<void> {
  await click(target);
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await settle();
}
async function type(field: HTMLTextAreaElement, text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function emit(route: "check" | "lists", ...events: unknown[]): Promise<void> {
  await act(async () => { for (const event of events) last(route).onEvent(event); });
  await settle();
}
async function answer(route: Route, value: unknown): Promise<void> {
  await act(async () => { last(route).answer(value); });
  await settle();
}
async function mount(initialQuestion = Q): Promise<void> {
  // The page's gate, stood in here, says whose the tab is before it draws the page.
  if (server.account !== null) tabIsOf({ asker_id: server.account });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={NEW_DEBATE}
    billingCatalog={messages("billing")} locale="en" crisisCountryHint={null} initialQuestion={initialQuestion} initialLevel="plain" />));
  await settle();
}
async function toChecked(): Promise<void> {
  await mount();
  await click(nextButton());
  await emit("check", CHECK, DONE);
}
async function toPaths(): Promise<void> {
  await toChecked();
  await click(buttonNamed(SHOW)!);
  await emit("lists", ...LISTS, CUT);
  await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
  expect(rows()).toBe(server.width);
}

/** The dialog stands, and each of these routes met the ended sign-in once. */
function asks(...routes: Route[]): void {
  expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT" });
  for (const route of routes) expect(calls(route).filter((call) => call.refused), route).toHaveLength(1);
}
/** After the sign-in: the dialog is gone, and each route's refused request went once more, word for word, and never again. */
async function sentOnce(...routes: Route[]): Promise<void> {
  await settle();
  expect(readSignInAgain()).toBeNull();
  for (const route of routes) {
    const at = calls(route).findIndex((call) => call.refused);
    const after = calls(route).slice(at + 1);
    expect(after, route).toHaveLength(1);
    expect(after[0]!.refused).toBe(false);
    expect(after[0]!.input).toEqual(calls(route)[at]!.input);
  }
}
/** The person closes the dialog and then signs in all the same: nothing that was pressed before goes. */
async function cancels(): Promise<void> {
  await act(async () => { closeSignInAgain(); });
  const at = Date.now();
  await settle();
  expect(readSignInAgain()).toBeNull();
  // The next press is a later one: nobody presses twice in the same millisecond.
  await vi.waitFor(() => { expect(Date.now()).toBeGreaterThan(at); }, { interval: 1 });
}

/** The real page's load ends all the page before it did to the browser's history: its functions, and what it no longer lets anyone hear. */
let deaf: EventListenerOrEventListenerObject[] = [];
function releaseHistory(): void {
  for (const listener of deaf) window.removeEventListener("popstate", listener, { capture: true });
  deaf = [];
  Reflect.deleteProperty(window.history, "pushState");
  Reflect.deleteProperty(window.history, "replaceState");
}

describe("Next", () => {
  it("asks before anything is read; signed in again, the account is looked at once more and the question is read once", async () => {
    await mount();
    const before = consent.asked;
    holds(null);
    await click(nextButton());
    asks("keptList");
    expect(onStepTwo()).toBe(false);
    expect(calls("check")).toEqual([]);
    expect(calls("clarify")).toEqual([]);
    await signsIn();
    await sentOnce("keptList");
    // The consent could not be read while signed out, so it is asked of the account again before any AI reads the question.
    expect(consent.asked).toBe(before + 2);
    expect(onStepTwo()).toBe(true);
    expect(calls("check")).toHaveLength(1);
    expect(calls("clarify")).toHaveLength(1);
  });

  it("cancelled: step 1 stays with the words, nothing is read, and Next asks again", async () => {
    await mount();
    holds(null);
    await click(nextButton());
    await cancels();
    expect(onStepTwo()).toBe(false);
    expect(host!.querySelector("textarea")!.value).toBe(Q);
    expect(nextButton().disabled).toBe(false);
    await signsIn();
    expect(server.calls.filter((call) => call.route === "check" || call.route === "clarify")).toEqual([]);
    await click(nextButton());
    expect(calls("check")).toHaveLength(1);
  });

  it("the sign-in ends while a question the account keeps is looked into: the look starts over once after the sign-in", async () => {
    server.answers.keptList = () => ({ questions: [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000b02", question: Q, saved_at: "2026-10-20T09:00:00.000Z" }] });
    await mount();
    server.answers.keptList = () => {
      if (calls("keptRead").length === 0) holds(null);
      return { questions: [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000b02", question: Q, saved_at: "2026-10-20T09:00:00.000Z" }] };
    };
    server.answers.keptRead = () => ({ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000b02", question: Q, revision: 1, state: "READY", doc: null });
    await click(nextButton());
    asks("keptRead");
    expect(calls("check")).toEqual([]);
    await signsIn();
    await sentOnce("keptRead");
    expect(calls("check")).toHaveLength(1);
  });

  it("the sign-in ends just after that look: the check and the questions share one dialog, and each goes once more", async () => {
    await mount();
    server.answers.keptList = () => { holds(null); return { questions: [] }; };
    await click(nextButton());
    asks("check", "clarify");
    await signsIn();
    await sentOnce("check", "clarify");
    await emit("check", CHECK, DONE);
    expect(buttonNamed("Up to 2050.")).toBeDefined();
    expect(buttonNamed(SHOW)).toBeDefined();
  });

  it("the dialog may stand longer than the page waits for the questions or for the check", async () => {
    await mount();
    server.answers.keptList = () => { holds(null); return { questions: [] }; };
    vi.useFakeTimers();
    await click(nextButton());
    asks("check", "clarify");
    await act(async () => { await vi.advanceTimersByTimeAsync(START_PAGE_WAITS.giveUpMs + ASK_CLARIFY_PAGE_WAIT_MS); });
    await signsIn();
    await sentOnce("check", "clarify");
    await emit("check", CHECK, DONE);
    expect(buttonNamed("Up to 2050.")).toBeDefined();
    expect(buttonNamed(SHOW)).toBeDefined();
  });

  it("the page's own waits hold again for what is sent after the sign-in", async () => {
    await mount();
    server.answers.keptList = () => { holds(null); return { questions: [] }; };
    delete server.answers.clarify;
    vi.useFakeTimers();
    await click(nextButton());
    await signsIn();
    await act(async () => { await vi.advanceTimersByTimeAsync(ASK_CLARIFY_PAGE_WAIT_MS); });
    expect(last("clarify").signal!.aborted).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(START_PAGE_WAITS.giveUpMs); });
    expect(last("check").signal!.aborted).toBe(true);
    expect(calls("check")).toHaveLength(2);
    // Asked before and after the sign-in, and only listened for since then (stage 1 repairs, Task 4b).
    const listens = calls("clarify").map((call) => (call.input as { join_only?: boolean }).join_only === true);
    expect(listens.slice(0, 2)).toEqual([false, false]);
    expect(listens.length).toBeGreaterThan(2);
    expect(listens.slice(2).every(Boolean)).toBe(true);
  });
});

describe("the question's language", () => {
  const offered = async (): Promise<void> => {
    await mount();
    await click(nextButton());
    await emit("check", { event: "language_offer", data: { offer: OFFER } }, { event: "end", data: { reason: "LANGUAGE_CHOICE" } });
  };

  it("the person's choice is checked once after the sign-in, with that choice", async () => {
    await offered();
    holds(null);
    await click(buttonNamed(NEW_DEBATE["newDebate.languageCheck.use"]!)!);
    asks("check");
    await signsIn();
    await sentOnce("check");
    expect(last("check").input).toMatchObject({ question_line: REWRITE, question_language_choice: { choice: "USE_REWRITE", original_question_line: Q } });
  });

  it("\"Use my words instead\" reads the person's own words once after the sign-in", async () => {
    await offered();
    await click(buttonNamed(NEW_DEBATE["newDebate.languageCheck.use"]!)!);
    await emit("check", CHECK, DONE);
    holds(null);
    await click(buttonNamed(CATALOG["v4.ask.useMyWords"]!)!);
    asks("check");
    await signsIn();
    await sentOnce("check");
    expect(last("check").input).toMatchObject({ question_line: Q, question_language_choice: { choice: "KEEP_MINE" } });
  });
});

describe("\"Show me the paths\"", () => {
  it("the paths are asked for once more after the sign-in, with the same box and answers, and come", async () => {
    await toChecked();
    await click(buttonNamed("Up to 2050.")!);
    holds(null);
    await click(buttonNamed(SHOW)!);
    asks("lists");
    await signsIn();
    await sentOnce("lists");
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    expect(rows()).toBe(5);
    expect(calls("merge")).toHaveLength(1);
  });

  it("cancelled: the card says to sign in again, nothing goes by itself, and the button is there to press", async () => {
    await toChecked();
    holds(null);
    await click(buttonNamed(SHOW)!);
    await cancels();
    expect(host!.textContent).toContain(SIGNED_OUT);
    await signsIn();
    expect(calls("lists")).toHaveLength(1);
    await click(buttonNamed(SHOW)!);
    expect(calls("lists")).toHaveLength(2);
    expect(last("lists").refused).toBe(false);
  });

  it("the sign-in ends while the AIs write: their lists are put together once after it, however long the dialog stood", async () => {
    await toChecked();
    vi.useFakeTimers();
    await click(buttonNamed(SHOW)!);
    holds(null);
    await emit("lists", ...LISTS, CUT);
    asks("merge");
    await act(async () => { await vi.advanceTimersByTimeAsync(START_PAGE_WAITS.giveUpMs); });
    await signsIn();
    await sentOnce("merge");
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    expect(rows()).toBe(5);
    expect(calls("lists")).toHaveLength(1);
  });
});

describe("the paths on the card", () => {
  it("\"Write the paths again\": asked once more after the sign-in; the list that stands stays meanwhile", async () => {
    await toPaths();
    await click(buttonNamed("Up to 2050.")!);
    holds(null);
    vi.useFakeTimers();
    await click(buttonNamed(AGAIN)!);
    asks("lists");
    expect(rows()).toBe(5);
    await act(async () => { await vi.advanceTimersByTimeAsync(START_PAGE_WAITS.giveUpMs); });
    await signsIn();
    await sentOnce("lists");
    await emit("lists", ...LISTS, CUT);
    expect(calls("merge")).toHaveLength(2);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    expect(rows()).toBe(5);
    expect(buttonNamed(AGAIN)).toBeUndefined();
  });

  it("\"Write the paths again\": the sign-in ends while the AIs write, and their lists are put together once after it", async () => {
    await toPaths();
    await click(buttonNamed("Up to 2050.")!);
    vi.useFakeTimers();
    await click(buttonNamed(AGAIN)!);
    holds(null);
    await emit("lists", ...LISTS, CUT);
    asks("merge");
    await act(async () => { await vi.advanceTimersByTimeAsync(START_PAGE_WAITS.giveUpMs); });
    expect(rows()).toBe(5);
    await signsIn();
    await sentOnce("merge");
    expect(calls("lists")).toHaveLength(2);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    expect(buttonNamed(AGAIN)).toBeUndefined();
  });

  it("\"Write the paths again\" cancelled: the list stands, its line says to sign in, and nothing goes by itself", async () => {
    await toPaths();
    await click(buttonNamed("Up to 2050.")!);
    holds(null);
    await click(buttonNamed(AGAIN)!);
    await cancels();
    expect(rows()).toBe(5);
    expect(host!.querySelector(".a4StartAgainWhy")?.textContent).toBe(SIGNED_OUT);
    await signsIn();
    expect(calls("lists")).toHaveLength(2);
  });

  it("joining paths: their words are asked for once more after the sign-in, and land", async () => {
    await toPaths();
    holds(null);
    vi.useFakeTimers();
    await click(host!.querySelector("[data-pick-act=link]")!);
    await click(host!.querySelector("[data-pick-target]")!);
    await click(host!.querySelector("[data-pick-act=write]")!);
    asks("combine");
    await act(async () => { await vi.advanceTimersByTimeAsync(START_PAGE_WAITS.combineMs); });
    await signsIn();
    await sentOnce("combine");
    await answer("combine", { source: "AI", title: "Hard weeks and using less", question: "How would Romania get through them?", combine_ref: "cmb.sig" });
    expect(host!.textContent).toContain("Hard weeks and using less");
  });

  it("a path of one's own is added as it was written, with the sign-in over too: no AI is asked about it, so nothing asks for a sign-in", async () => {
    await toPaths();
    holds(null);
    await click(host!.querySelector("[data-pick-act=own]")!);
    const field = host!.querySelector<HTMLInputElement>(".pk-own input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "What would it cost the villages nearby?");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(host!.querySelector(".pk-own button[type=submit]")!);
    expect(host!.textContent).toContain("What would it cost the villages nearby?");
    expect(calls("fit")).toHaveLength(0);
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
});

describe("\"Just answer it\" and Start", () => {
  it("before the paths: the paths are asked for once after the sign-in, and the debate then starts by itself, once", async () => {
    await toChecked();
    holds(null);
    await click(justButton());
    asks("lists");
    expect(calls("ask")).toEqual([]);
    await signsIn();
    await sentOnce("lists");
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(calls("ask")).toHaveLength(1);
  });

  it.each([["the API's 401", 401, "SESSION_REQUIRED"], ["the browser holding no session any more", 409, "COOKIE_SESSION_REQUIRED"]])(
    "before the paths, cancelled (%s): the press is over, so the debate does not start and nothing asks a second time", async (_how, status, code) => {
    server.refuse = () => new ContractHttpError(status === 401 ? "SESSION_REQUIRED" : "CONFLICT", status, code, code);
    await toChecked();
    holds(null);
    await click(justButton());
    await cancels();
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(readSignInAgain()).toBeNull();
    expect(calls("ask")).toEqual([]);
    expect(host!.textContent).toContain(SIGNED_OUT);
    await signsIn();
    expect(calls("ask")).toEqual([]);
    expect(calls("lists")).toHaveLength(1);
  });

  it("on step 1, and Start on step 2: the debate is started once after the sign-in", async () => {
    await mount();
    holds(null);
    await press(justButton());
    asks("ask");
    expect(readSignInAgain()!.purpose).toBe("START");
    await signsIn();
    await sentOnce("ask");
    await act(async () => root?.unmount());
    host!.remove();
    server.calls = [];
    window.history.replaceState({}, "", "/debates");
    await toPaths();
    holds(null);
    await press(startButton());
    asks("ask");
    await signsIn();
    await sentOnce("ask");
  });
});

describe("the question the account keeps", () => {
  const kept = { id: "5a1c0f3e-2b7d-4c9e-8f00-000000000b01", question: "Should Bucharest build a second metro ring?", saved_at: "2026-10-20T09:00:00.000Z" };

  it("Pick up reads it once more after the sign-in; cancelled, the page stays as it was", async () => {
    server.answers.keptList = () => ({ questions: [kept] });
    server.answers.keptRead = () => { throw new Error("read below"); };
    await mount();
    holds(null);
    await click(host!.querySelector("[data-saved-pick-up]")!);
    asks("keptRead");
    await cancels();
    expect(onStepTwo()).toBe(false);
    expect(calls("keptRead")).toHaveLength(1);
    server.calls = [];
    server.answers.keptRead = () => ({ ...kept, revision: 1, state: "UNREADABLE", doc: null });
    await click(host!.querySelector("[data-saved-pick-up]")!);
    asks("keptRead");
    await signsIn();
    await sentOnce("keptRead");
  });

  it.each([["the API's 401", 401], ["no session cookie, a 409", 409]])("saving stops with the sign-in (%s), never asks by itself, and goes on after a press signed the person in", async (_how, status) => {
    if (status === 409) server.refuse = () => new ContractHttpError("CONFLICT", 409, "COOKIE_SESSION_REQUIRED", "COOKIE_SESSION_REQUIRED");
    await toPaths();
    const saved = calls("keptSave").length;
    holds(null);
    vi.useFakeTimers();
    await click(buttonNamed("Up to 2050.")!);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    await settle();
    expect(calls("keptSave")).toHaveLength(saved + 1);
    expect(readSignInAgain()).toBeNull();
    expect(host!.textContent).toContain(SIGNED_OUT);
    await click(buttonNamed(AGAIN)!);
    await signsIn();
    expect(calls("keptSave").length).toBeGreaterThan(saved + 1);
    expect(last("keptSave").refused).toBe(false);
    expect(JSON.stringify(last("keptSave").input)).toContain("Up to 2050.");
    expect(host!.textContent).not.toContain(SIGNED_OUT);
  });
});

describe("another account signs in while the dialog asks", () => {
  const box = (): string => host!.querySelector<HTMLTextAreaElement>(".a4AskBox textarea, textarea")!.value;
  const back = async (by = -1): Promise<void> => {
    await act(async () => { const moved = new Promise((done) => window.addEventListener("popstate", done, { once: true })); window.history.go(by); await moved; });
    await settle();
  };
  /** The browser's list of this tab's places: those of this page, from the first one its Back reaches without a load. */
  const lists = (before: readonly boolean[], after: readonly boolean[] = []): void => {
    vi.stubGlobal("navigation", { currentEntry: { index: before.length }, entries: () => [...before, true, ...after].map((sameDocument) => ({ sameDocument })) });
  };
  beforeEach(() => {
    const add = window.addEventListener.bind(window) as typeof window.addEventListener;
    vi.spyOn(window, "addEventListener").mockImplementation((...[name, listener, how]: Parameters<typeof window.addEventListener>) => {
      if (name === "popstate" && typeof how === "object" && how.capture === true) deaf.push(listener);
      add(name, listener, how);
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    releaseHistory();
  });

  it("\"Close\": nothing is sent as them, and the page they get has none of the first person's words, by Back too", async () => {
    await toChecked();
    expect(window.sessionStorage.getItem("debateai.v4.kept")).toContain(Q);
    holds(null);
    await click(buttonNamed(SHOW)!);
    const before = server.calls.length;
    await signsIn("maria");
    expect(readSignInAgain()).toMatchObject({ step: "OTHER_ACCOUNT" });
    const dialogAt = document.body.appendChild(document.createElement("div"));
    const dialog = createRoot(dialogAt);
    const load = vi.fn();
    await act(async () => dialog.render(<SignInAgainDialog view={readSignInAgain()!} catalog={{ ...messages("auth"), ...CATALOG }} load={() => loadPageForAnotherPerson(load)} />));
    await click(document.querySelector("[data-sign-in-again-close]")!);
    // An answer that still comes to the first person's page writes nothing into the tab.
    window.history.pushState({ v4ask: { step: "ask", words: Q } }, "");
    await act(async () => { await vi.waitFor(() => { expect(load).toHaveBeenCalledTimes(1); }); });
    expect(window.location.search).toBe("");
    expect(server.calls).toHaveLength(before);

    // The load: the page opens anew on the same place, for the person who is there.
    await act(async () => { dialog.unmount(); root!.unmount(); });
    dialogAt.remove();
    host!.remove();
    resetTabKept();
    pageLoaded(heldSessionCookie, "/debates");
    await mount("");
    expect(box()).toBe("");
    expect(onStepTwo()).toBe(false);
    releaseHistory();
    await back();
    expect(box()).toBe("");
    expect(JSON.stringify([window.history.state, { ...window.sessionStorage }])).not.toContain(Q);
    expect(document.body.textContent).not.toContain(Q);
  });

  it("they sign out in the dialog and the first person signs in: her page is there, and the press goes once", async () => {
    await toChecked();
    holds(null);
    await click(buttonNamed(SHOW)!);
    await signsIn("maria");
    expect(readSignInAgain()).toMatchObject({ step: "OTHER_ACCOUNT" });
    await act(async () => { holds(null); change(); });
    await settle();
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT" });
    await signsIn();
    await sentOnce("lists");
    expect(onStepTwo()).toBe(true);
    expect(window.sessionStorage.getItem("debateai.v4.kept")).toContain(Q);
  });

  it("only places of this same page are walked, both ways, and the page is loaded where it was", async () => {
    const at = (n: number) => { window.history.pushState({ n, v4ask: { step: "ask", words: `${Q} ${n}` } }, "", `/debates?n=${n}`); };
    window.history.replaceState({ n: 0, v4ask: { step: "ask", words: `${Q} 0` } }, "", "/debates?n=0");
    for (const n of [1, 2, 3, 4]) at(n);
    await back(-1);
    // Place 0 is from before an earlier full load: Back to it would load, so it is not gone to.
    lists([false, true, true], [true]);
    const go = vi.spyOn(window.history, "go");
    const load = vi.fn();
    await loadPageForAnotherPerson(load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(go.mock.calls.map(([by]) => by)).toEqual([-1, -1, 2, 1, -1]);
    go.mockRestore();
    releaseHistory();
    expect(window.history.state).toEqual({ n: 3 });
    expect(window.location.search).toBe("?n=3");
    const states: unknown[] = [];
    for (const by of [1, -2, -1, -1]) { await back(by); states.push(window.history.state); }
    expect(states).toEqual([{ n: 4 }, { n: 2 }, { n: 1 }, { n: 0, v4ask: { step: "ask", words: `${Q} 0` } }]);
  });

  /** The router's own part of an entry, as it writes it: its tree names the page by its address. */
  const routersPart = (query: object) => ({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ["", { children: [`__PAGE__?${JSON.stringify(query)}`, {}] }] });
  const askedInAddress = `/debates?topic=${encodeURIComponent(Q)}`;
  const holdsQuestion = (): boolean => `${decodeURIComponent(window.location.href.replaceAll("+", " "))} ${JSON.stringify(window.history.state)}`.includes(Q);

  it("a question that came in the address, at Next: the address and the entry have none of it, and the reading level stays", async () => {
    // The page was only just opened: its place has no entry of the ask page yet.
    window.history.replaceState(routersPart({ topic: Q, level: "plain" }), "", `${askedInAddress}&level=plain`);
    const load = vi.fn(() => { expect(holdsQuestion()).toBe(false); });
    await loadPageForAnotherPerson(load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("?level=plain");
    expect(window.history.state).toEqual({});
    releaseHistory();
    // A place the router has not written yet has no state, and gets none.
    window.history.replaceState(null, "", askedInAddress);
    await loadPageForAnotherPerson(load);
    expect(window.location.search).toBe("");
    expect(window.history.state).toBeNull();
  });

  it("a question that came in the address, from step 2: no place that Back or Forward reaches has it", async () => {
    window.history.replaceState(routersPart({ topic: Q }), "", askedInAddress);
    window.history.pushState({ ...routersPart({ topic: Q }), v4ask: { step: "read", words: Q } }, "", "/debates?step=2");
    window.history.pushState(routersPart({ topic: Q }), "", askedInAddress);
    await back();
    lists([true], [true]);
    const load = vi.fn();
    await loadPageForAnotherPerson(load);
    expect(load).toHaveBeenCalledTimes(1);
    releaseHistory();
    const places: unknown[] = [];
    for (const by of [-1, 1, 1]) { await back(by); places.push([window.location.search, window.history.state, holdsQuestion()]); }
    expect(places).toEqual([["", {}, false], ["", {}, false], ["", {}, false]]);
  });

  it("a page that goes on to the ask page with a question in its address forgets that way on, and keeps any other", async () => {
    window.history.replaceState(null, "", `/confirm-age?next=${encodeURIComponent(askedInAddress)}`);
    await loadPageForAnotherPerson(vi.fn());
    expect(window.location.search).toBe("");
    releaseHistory();
    window.history.replaceState(null, "", "/confirm-age?next=%2Fsettings");
    await loadPageForAnotherPerson(vi.fn());
    expect(new URLSearchParams(window.location.search).get("next")).toBe("/settings");
  });

  it.each(["/", "/login"])("the places gone through look like moves of the person (over %s): the tab is emptied and loaded once all the same", async (path) => {
    window.history.replaceState({ v4ask: { step: "ask", words: Q } }, "", "/debates");
    window.history.pushState({ v4ask: { step: "read", words: Q } }, "", "/debates?step=2");
    lists([true]);
    const go = vi.spyOn(window.history, "go");
    const [load, again] = [vi.fn(), vi.fn()];
    const over = loadPageForAnotherPerson(load);
    const leaves = vi.spyOn(window, "addEventListener");
    leaves.mockClear();
    pageLoaded(heldSessionCookie, path);
    loadMovedPageAnew();
    await loadPageForAnotherPerson(again);
    await over;
    loadMovedPageAnew();
    expect(go.mock.calls.map(([by]) => by)).toEqual([-1, 1]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(again).not.toHaveBeenCalled();
    expect(leaves.mock.calls.filter(([name]) => name === "beforeunload")).toEqual([]);
    expect(window.location.search).toBe("");
    go.mockRestore();
  });

  it("a browser that does not list the places, or does not move: this one is emptied, and the page is loaded all the same", async () => {
    window.history.replaceState({ v4ask: { step: "started", runId: RUN } }, "", "/debates");
    const go = vi.spyOn(window.history, "go").mockImplementation(() => undefined);
    const load = vi.fn();
    await loadPageForAnotherPerson(load);
    expect(go).not.toHaveBeenCalled();
    expect(window.history.state).toEqual({});
    releaseHistory();
    lists([true]);
    vi.useFakeTimers();
    const over = loadPageForAnotherPerson(load);
    await vi.advanceTimersByTimeAsync(1_000);
    await over;
    expect(go).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("what the page asks by itself never opens the dialog", () => {
  it("a list that comes late: it is not put with the others, and the paths that stand stay", async () => {
    await toPaths();
    holds(null);
    await emit("lists", { event: "late_list", data: { list: signedList(3) } });
    expect(calls("merge").some((call) => call.refused)).toBe(true);
    expect(readSignInAgain()).toBeNull();
    expect(rows()).toBe(5);
  });

  it("a page that came back only listens to what was already asked", async () => {
    const listens = { v: 1, readLine: Q, box: boxOf(Q), sentGoal: { answers: [], matters: "" }, clarify: null, check: { ref: "chk.sig" }, menu: null, lists: [],
      lateLists: [], end: "LEFT_EARLY", plan: pathPlanFromPicks([], false), width: 5, mode: "quick", carryOn: false, listsAsked: true,
      listsFor: { line: Q, answers: [] }, goOn: { how: "JOIN", level: "plain" } } as never;
    const ROOM = { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] } as never;
    const BOX = { line: Q, answers: [] };
    const Page = (): ReactNode => {
      useAskClarify({ active: true, question: Q, mayCall: true, joinOnly: true });
      useStartPaths({ active: true, questionLine: Q, siteLanguage: "en" as never, readingLevel: "plain", box: BOX, room: ROOM, freePlan: false, kept: listens });
      return null;
    };
    holds(null);
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root!.render(<Page />));
    await settle();
    expect(last("lists")).toMatchObject({ refused: true, input: { join_only: true } });
    expect(last("clarify")).toMatchObject({ refused: true, input: { join_only: true } });
    expect(readSignInAgain()).toBeNull();
  });
});

describe("a person who signs in only with Google: the same tab leaves and comes back, and the press is made once more", () => {
  /** The dialog stands; the tab goes to Google and comes back to a page loaded anew, signed in. */
  async function viaGoogle(pressedAtMs?: number, purpose: "REQUEST" | "START" = "REQUEST"): Promise<Trip> {
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", purpose, trip: { words: true } });
    server.calls = [];
    const trip = await toGoogleAndBack({ purpose, account: "ana", ...(pressedAtMs === undefined ? {} : { pressedAtMs }),
      leave: async () => {
        await act(async () => root!.unmount());
        host!.remove();
        unhost();
        resetTabKept();
        holds("ana");
        server.calls = [];
      },
      load: async () => {
        hostPage();
        await mount();
        await settle();
      } });
    expect(trip.left).toBe(true);
    expect(trip.after).toBeNull();
    return trip;
  }

  it("Next: the words come back and the question is read once", async () => {
    await mount();
    await type(host!.querySelector("textarea")!, `${Q} By 2040?`);
    holds(null);
    await click(nextButton());
    await viaGoogle();
    expect(calls("check")).toHaveLength(1);
    expect(last("check").input).toMatchObject({ question_line: `${Q} By 2040?` });
    expect(calls("clarify")).toHaveLength(1);
    expect(onStepTwo()).toBe(true);
  });

  it("Next, the sign-in over only for the check and the questions: step 1 comes back, and both go once", async () => {
    await mount();
    const nothingKept = server.answers.keptList!;
    server.answers.keptList = () => { holds(null); return { questions: [] }; };
    await click(nextButton());
    asks("check", "clarify");
    server.answers.keptList = nothingKept;
    await viaGoogle();
    expect(calls("check")).toHaveLength(1);
    expect(calls("clarify")).toHaveLength(1);
  });

  it("\"Show me the paths\": step 2 comes back with its answers, nothing is read again, and the very same paths are asked for once", async () => {
    await toChecked();
    await click(buttonNamed("Up to 2050.")!);
    holds(null);
    await click(buttonNamed(SHOW)!);
    const { input } = last("lists");
    await viaGoogle();
    expect(calls("lists").map((call) => call.input)).toEqual([input]);
    expect(calls("check")).toEqual([]);
    expect(calls("clarify")).toEqual([]);
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    expect(rows()).toBe(5);
    expect(calls("ask")).toEqual([]);
  });

  it("\"Just answer it\" before the paths: the paths are asked for once, then the debate starts by itself, once", async () => {
    await toChecked();
    holds(null);
    await click(justButton());
    await viaGoogle();
    expect(calls("lists")).toHaveLength(1);
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(calls("ask")).toHaveLength(1);
  });

  const notice = (): HTMLElement | null => host!.querySelector(".a4AskPublicNotice");
  const undoRunsOut = async (): Promise<void> => {
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
  };
  it.each([
    ["\"Just answer it\" on step 1", async () => { await mount(); }, justButton],
    ["Start on step 2", toPaths, startButton],
    ["\"Just answer it\" on step 2", toPaths, justButton]
  ])("%s, on Free meanwhile: the notice was not on the page at the person's press, so the debate waits for a press under it", async (_name, open, button) => {
    server.width = 3;
    await open();
    expect(notice()).toBeNull();
    holds(null);
    await press(button());
    asks("ask");
    server.plan = "FREE";
    await viaGoogle(undefined, "START");
    await undoRunsOut();
    expect(calls("ask")).toEqual([]);
    expect(notice()).not.toBeNull();
    expect(document.activeElement).toBe(notice());
    await press(button());
    expect(calls("ask")).toHaveLength(1);
    expect(last("ask").input).toMatchObject({ free_public_notice: true });
  });

  it("\"Just answer it\" before the paths, on Free meanwhile: the paths come, and the debate waits for a press under the notice", async () => {
    await toChecked();
    holds(null);
    await click(justButton());
    server.plan = "FREE";
    await viaGoogle();
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await undoRunsOut();
    expect(calls("ask")).toEqual([]);
    expect(notice()).not.toBeNull();
  });

  it.each([["on Free", "FREE"], ["on a paid plan", "PLUS"]])("Start, %s before and after: the debate starts by itself, once, and says of the notice what was true", async (_name, plan) => {
    server.plan = plan;
    server.width = 3;
    await toPaths();
    holds(null);
    await press(startButton());
    await viaGoogle(undefined, "START");
    await undoRunsOut();
    expect(calls("ask")).toHaveLength(1);
    expect((last("ask").input as { free_public_notice?: true }).free_public_notice).toBe(plan === "FREE" ? true : undefined);
  });

  it("\"Write the paths again\": the list that stood is there again, and the new one is asked for once", async () => {
    await toPaths();
    await click(buttonNamed("Up to 2050.")!);
    holds(null);
    await click(buttonNamed(AGAIN)!);
    const { input } = last("lists");
    await viaGoogle();
    expect(rows()).toBe(5);
    expect(calls("lists").map((call) => call.input)).toEqual([input]);
  });

  it("Pick up: that question is read once, also when another one is typed in the box", async () => {
    const kept = { id: "5a1c0f3e-2b7d-4c9e-8f00-000000000b01", question: "Should Bucharest build a second metro ring?", saved_at: "2026-10-20T09:00:00.000Z" };
    server.answers.keptList = () => ({ questions: [kept] });
    server.answers.keptRead = () => ({ ...kept, revision: 1, state: "UNREADABLE", doc: null });
    await mount();
    holds(null);
    await click(host!.querySelector("[data-saved-pick-up]")!);
    await viaGoogle();
    expect(calls("keptRead").map((call) => call.input)).toEqual([kept.id]);
  });

  it("back after more than half an hour: the step is there as it was, and nothing goes by itself", async () => {
    await toChecked();
    await click(buttonNamed("Up to 2050.")!);
    holds(null);
    await click(buttonNamed(SHOW)!);
    await viaGoogle(Date.now() - 31 * 60_000);
    expect(calls("lists")).toEqual([]);
    expect(onStepTwo()).toBe(true);
    expect(host!.querySelector("textarea")!.value).toContain("Up to 2050.");
    expect(buttonNamed(SHOW)).toBeDefined();
  });

  it("the words of joined paths cannot be asked for from a page loaded anew: the tab is not sent away", async () => {
    await toPaths();
    holds(null);
    await click(host!.querySelector("[data-pick-act=link]")!);
    await click(host!.querySelector("[data-pick-target]")!);
    await click(host!.querySelector("[data-pick-act=write]")!);
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", trip: null });
  });
});
