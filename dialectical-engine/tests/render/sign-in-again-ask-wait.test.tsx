// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck } from "@debateai/contract";

/*
 * The person goes on while the clarifying questions are still being written, and then their sign-in ends. The page may listen for those questions,
 * also after the same tab went to Google and back, and never asks an AI for them a second time; the paths go once. The page, its hooks and the
 * dialog's engine are the real ones, with short waits; the server is stood in, and every one of its answers is made up.
 */
type Route = "clarify" | "check" | "lists" | "merge" | "combine" | "fit" | "ask" | "keptList" | "keptRead" | "keptSave" | "consent";
type Call = Readonly<{ route: Route; input: unknown; refused: boolean; signal: AbortSignal | undefined; onEvent: (event: unknown) => void;
  answer: (value: unknown) => void }>;
const server = vi.hoisted(() => ({
  account: "ana" as string | null,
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
vi.mock("@/lib/v4/clarifyWait", async (original) => ({ ...(await original<Record<string, unknown>>()), ASK_CLARIFY_LISTEN_MS: 40 }));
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
      getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS",
        start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] }, clarify_go_on_ms: 1 }),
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
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { hostSignInAgain, readSignInAgain, signInAgainPageOpened } from "../../apps/ui/lib/signInAgain.js";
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
const RUN = "11111111-1111-4111-8111-111111111111";
const SHOW = CATALOG["v4.read.showPaths"]!;
const JUST = "Just answer it";
const AI = { source: "AI", questions: [{ text: "Until when?", answers: ["Up to 2030.", "Up to 2050."] }] };
const CHECK = { event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } };
const DONE = { event: "end", data: { reason: "DONE" } };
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
const justButton = (): HTMLButtonElement => [...host!.querySelectorAll("button")].find((one) => one.textContent?.trim().startsWith(JUST))!;
const onStepTwo = (): boolean => host!.querySelector(".a4AskReadTitle") !== null;
const rows = (): number => host!.querySelectorAll("[data-pick-row] .pk-num").length;

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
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

const joins = () => calls("clarify").filter((call) => (call.input as { join_only?: boolean }).join_only === true);
const asksAi = () => calls("clarify").filter((call) => (call.input as { join_only?: boolean }).join_only !== true);
const time = async (ms: number): Promise<void> => { await act(async () => { await new Promise((done) => setTimeout(done, ms)); }); await settle(); };
/** Next, the check passed, the questions still being written, and the time after which the person may go on over. */
async function toLongWait(): Promise<void> {
  server.answers.clarify = undefined as never;
  await toChecked();
  await time(15);
}
describe("the wait for the clarifying questions, met by an ended sign-in", () => {
  /** The dialog stands; the tab goes to Google and comes back to a page loaded anew, signed in. */
  async function viaGoogle(): Promise<Trip> {
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", purpose: "REQUEST", trip: { words: true } });
    server.calls = [];
    const trip = await toGoogleAndBack({ purpose: "REQUEST", account: "ana",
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

  it("gone on while they are written, \"Show me the paths\", over Google and back: the page listens for them again, asks no AI, and shows them", async () => {
    await toLongWait();
    holds(null);
    await click(buttonNamed(SHOW)!);
    await viaGoogle();
    await time(15);
    expect(calls("lists")).toHaveLength(1);
    expect(asksAi()).toEqual([]);
    expect(joins().length).toBeGreaterThan(0);
    await act(async () => { joins().at(-1)!.answer(AI); });
    await settle();
    expect(host!.textContent).toContain("Until when?");
  });

  it("no questions can be had: the page asks the server once whether they are on their way, says there are none, and listens no more", async () => {
    await toLongWait();
    holds(null);
    await click(buttonNamed(SHOW)!);
    server.answers.clarify = () => ({ source: "NONE" });
    await viaGoogle();
    await time(200);
    expect(asksAi()).toEqual([]);
    expect(joins()).toHaveLength(1);
    expect(host!.textContent).not.toContain("Analyzing your question");
    expect(calls("lists")).toHaveLength(1);
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    expect(rows()).toBe(5);
    await time(200);
    expect(joins()).toHaveLength(1);
  });

  it("the same press: no AI is asked a second time and the paths go once", async () => {
    await toLongWait();
    expect(asksAi()).toHaveLength(1);
    holds(null);
    await click(buttonNamed(SHOW)!);
    await viaGoogle();
    await time(120);
    expect(asksAi()).toEqual([]);
    expect(calls("check")).toEqual([]);
    expect(calls("lists")).toHaveLength(1);
    expect(calls("ask")).toEqual([]);
  });

  it("the sign-in ends while the page only listens: no dialog opens by itself, no AI is asked, and the step and its words stay", async () => {
    await toLongWait();
    holds(null);
    await time(200);
    expect(joins().some((call) => call.refused)).toBe(true);
    expect(readSignInAgain()).toBeNull();
    expect(asksAi()).toHaveLength(1);
    expect(onStepTwo()).toBe(true);
    expect(buttonNamed(SHOW)).toBeDefined();
  });

  it("that listening refused, then signed in again at the press: the paths go once and the questions are not bought again", async () => {
    await toLongWait();
    holds(null);
    await time(200);
    await click(buttonNamed(SHOW)!);
    await signsIn();
    expect(calls("lists").filter((call) => !call.refused)).toHaveLength(1);
    expect(asksAi()).toHaveLength(1);
  });

  it("\"Just answer it\" during the wait over Google: the paths go once, no debate starts before them, and no AI is asked for the questions", async () => {
    await toLongWait();
    holds(null);
    await click(justButton());
    await viaGoogle();
    await time(60);
    expect(calls("lists")).toHaveLength(1);
    expect(asksAi()).toEqual([]);
    expect(calls("ask")).toEqual([]);
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await time(20);
    expect(calls("ask")).toHaveLength(1);
  });

  it("a reload during the wait listens, and asks no AI", async () => {
    server.answers.keptRead = (id) => ({ id, question: Q, saved_at: "2026-10-20T09:00:00.000Z", revision: 1, state: "READY", doc: calls("keptSave").length === 0 ? kept : last("keptSave").input });
    let kept: unknown = null;
    await toLongWait();
    expect(calls("keptSave").length).toBeGreaterThan(0);
    kept = last("keptSave").input;
    await act(async () => { root!.unmount(); });
    host!.remove();
    resetTabKept();
    server.calls = [];
    await mount("");
    await time(120);
    expect(asksAi()).toEqual([]);
    expect(joins().length).toBeGreaterThan(0);
  });
});
