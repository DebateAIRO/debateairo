// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck, type RunProjection } from "@debateai/contract";

/*
 * What waits before it is sent goes only as whoever pressed it. Start waits five seconds for its Undo, and "Just answer it" on step 2 waits
 * for the clarifying questions. When somebody else pressed on Ana's open page and Ana signs in while it waits, nothing leaves as hers: the
 * dialog says so, and the step stays with its button. What she pressed herself goes on, also after her session was renewed meanwhile. The page,
 * its hooks and the dialog's engine are the real ones; the server is stood in, and every one of its answers is made up.
 */
type Route = "clarify" | "check" | "lists" | "merge" | "combine" | "fit" | "ask" | "keptList" | "keptRead" | "keptSave" | "consent" | "continue";
type Call = Readonly<{ route: Route; input: unknown; refused: boolean; as: string | null; signal: AbortSignal | undefined; onEvent: (event: unknown) => void;
  answer: (value: unknown) => void }>;
const server = vi.hoisted(() => ({
  account: "ana" as string | null,
  /** How long "Just answer it" waits for the questions. */
  goOnMs: 1,
  room: (room: unknown): unknown => room,
  /** The page's door: nothing of Ana's page leaves while somebody else is signed in. */
  door: false,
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
    const refused = server.account === null || (server.door && server.account !== "ana");
    server.calls.push({ route, input, refused, as: server.account, signal, onEvent: onEvent as Call["onEvent"], answer: answer as Call["answer"] });
    signal?.addEventListener("abort", () => { reject(new DOMException("The operation was aborted.", "AbortError")); });
    if (refused) reject(server.refuse());
    else if (server.answers[route] !== undefined) (answer as Call["answer"])(server.answers[route]!(input));
  }));
const consent = vi.hoisted(() => ({ asked: 0, read: async (): Promise<boolean> => true }));
/** The script that reads the words for a crisis: there at once, or still on its way until the test says. */
const script = vi.hoisted(() => ({ late: null as Promise<void> | null }));
vi.mock("@/lib/crisisCheck", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/crisisCheck.js")>();
  return { ...real, crisisCheckNow: () => (script.late === null ? CHECKS : null), loadCrisisCheck: async () => { await script.late; return CHECKS; } };
});
const CHECKS = vi.hoisted(() => ({ readsAsCrisis: () => false, warm: () => true }));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/debates" }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => { consent.asked += 1; return consent.read(); }, declined: false, dialog: null })
}));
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
      getAskRoom: async () => server.room({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: server.plan,
        start_step: { lists: "ON", widths: { options: [3, 5, 7], default: server.width }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] }, clarify_go_on_ms: server.goOnMs }) as never,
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

/** What "Change the question" read of the stopped debate: its words, and that it can continue. */
const again = vi.hoisted(() => ({ read: null as unknown }));
vi.mock("@/lib/v4/useAskAgain", () => ({ useAskAgain: (id: string | null) => (id === null ? null : again.read) }));
vi.mock("@/lib/v4/money", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/money.js")>();
  return { ...real, continueStopped: (id: string) => real.continueStopped(id, { continueRun: () => take("continue", id) } as never) };
});

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { closeSignInAgain, hostSignInAgain, readSignInAgain, signInAgainPageOpened } from "../../apps/ui/lib/signInAgain.js";
import { useStoppedContinue } from "../../apps/ui/components/v4/useStoppedContinue.js";
import { START_UNDO_MS } from "../../apps/ui/lib/v4/startUndo.js";
import { resetSignInTrip } from "../../apps/ui/lib/signInTrip.js";
import { resetTabKept, tabIsOf } from "../../apps/ui/lib/v4/tabKept.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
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
async function signsIn(account: string | null): Promise<void> {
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
  server.goOnMs = 1;
  server.room = (room) => room;
  server.door = false;
  consent.read = async () => true;
  script.late = null;
  server.width = 5;
  router.push.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/debates");
  vi.useFakeTimers();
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
async function emit(route: "check" | "lists", ...events: unknown[]): Promise<void> {
  await act(async () => { for (const event of events) last(route).onEvent(event); });
  await settle();
}
async function answer(route: Route, value: unknown): Promise<void> {
  await act(async () => { last(route).answer(value); });
  await settle();
}
async function mount(initialQuestion = Q, againRunId?: string): Promise<void> {
  // The page's gate, stood in here, says whose the tab is before it draws the page.
  if (server.account !== null) tabIsOf({ asker_id: server.account });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={NEW_DEBATE}
    billingCatalog={messages("billing")} locale="en" crisisCountryHint={null} initialQuestion={initialQuestion} initialLevel="plain" {...(againRunId === undefined ? {} : { againRunId })} />));
  await settle();
}
async function toChecked(): Promise<void> {
  await mount();
  await click(nextButton());
  await emit("check", CHECK, DONE);
}
const time = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
async function toPaths(): Promise<void> {
  await toChecked();
  await click(buttonNamed(SHOW)!);
  await emit("lists", ...LISTS, CUT);
  await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
  expect(rows()).toBe(server.width);
}

const undoRunsOut = (): Promise<void> => time(START_UNDO_MS + 100);
const later = (): Promise<void> => time(1_000);
/** Who the page's requests went out as, those the server took. */
const wentAs = (route: Route): (string | null)[] => calls(route).filter((call) => !call.refused).map((call) => call.as);
const PLACES: readonly (readonly [string, () => Promise<void>, () => HTMLButtonElement])[] = [
  ["\"Just answer it\" on step 1", mount, justButton],
  ["Start on step 2", toPaths, startButton],
  ["\"Just answer it\" on step 2", toPaths, justButton]
];

describe.each(PLACES)("%s, and somebody else signs in within its Undo", (_name, open, button) => {
  it("Bogdan pressed and Ana is there when it ends: nothing is sent as her, the page says so, and her own press then goes", async () => {
    await open();
    await signsIn("bogdan");
    await click(button());
    await later();
    await signsIn("ana");
    const before = server.calls.length;
    await undoRunsOut();
    expect(calls("ask")).toEqual([]);
    expect(server.calls.slice(before).filter((call) => call.route !== "keptSave")).toEqual([]);
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN", purpose: "START" });
    await act(async () => { closeSignInAgain(); });
    await later();
    expect(calls("ask")).toEqual([]);
    expect(readSignInAgain()).toBeNull();
    // The step is back with its button, and nothing says that the site could not be reached.
    expect(host!.textContent).not.toContain("couldn't");
    await click(button());
    await undoRunsOut();
    expect(wentAs("ask")).toEqual(["ana"]);
  });

  it("Bogdan pressed and nobody is there when it ends: the dialog promises nothing, and Ana's sign-in sends nothing", async () => {
    await open();
    await signsIn("bogdan");
    await click(button());
    await signsIn(null);
    await undoRunsOut();
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", goesOn: false, trip: null });
    await signsIn("ana");
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
    expect(calls("ask")).toEqual([]);
  });

  it.each([
    ["the same session", async () => undefined],
    ["her session was renewed meanwhile", async () => { await signsIn("ana"); }],
    ["she signed out and in again meanwhile", async () => { await signsIn(null); await later(); await signsIn("ana"); }]
  ])("Ana pressed it herself (%s): it goes, once", async (_how, meanwhile) => {
    await open();
    await click(button());
    await later();
    await meanwhile();
    await undoRunsOut();
    expect(wentAs("ask")).toEqual(["ana"]);
    expect(readSignInAgain()).toBeNull();
  });

  it("Ana pressed it herself and her sign-in ended meanwhile: she signs in, and it goes by itself, once", async () => {
    await open();
    await click(button());
    await signsIn(null);
    await undoRunsOut();
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", goesOn: true });
    await signsIn("ana");
    await later();
    expect(wentAs("ask")).toEqual(["ana"]);
  });
});

describe("\"Just answer it\" pressed while the clarifying questions are written", () => {
  /** Next, the check passed, and the questions still on their way. */
  async function toQuestionsLoading(): Promise<void> {
    server.goOnMs = 15_000;
    server.answers.clarify = undefined as never;
    await toChecked();
    await later();
    expect(calls("lists")).toEqual([]);
  }
  /** The questions arrive, or the time for them runs out. */
  const ENDS: readonly (readonly [string, () => Promise<void>])[] = [
    ["the questions arrive", () => answer("clarify", AI)],
    ["they take too long", () => time(15_100)]
  ];
  async function pathsCome(): Promise<void> {
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await undoRunsOut();
  }

  it.each(ENDS)("Bogdan pressed, Ana signs in, %s: no path is asked for and no debate starts as her", async (_how, end) => {
    await toQuestionsLoading();
    await signsIn("bogdan");
    await click(justButton());
    await later();
    await signsIn("ana");
    await end();
    await undoRunsOut();
    expect(calls("lists")).toEqual([]);
    expect(calls("ask")).toEqual([]);
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN", purpose: "START" });
    await act(async () => { closeSignInAgain(); });
    await later();
    expect(calls("lists")).toEqual([]);
    await click(justButton());
    await later();
    expect(wentAs("lists")).toEqual(["ana"]);
    await pathsCome();
    expect(wentAs("ask")).toEqual(["ana"]);
  });

  it("Bogdan pressed, and Ana signs in while the paths are written: the paths are shown, and no debate starts as her", async () => {
    await toChecked();
    await signsIn("bogdan");
    await click(justButton());
    expect(calls("lists")).toHaveLength(1);
    await signsIn("ana");
    await pathsCome();
    expect(calls("ask")).toEqual([]);
    expect(rows()).toBe(5);
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
  });

  it.each(ENDS)("Ana pressed it herself and her session was renewed, %s: the paths go once, then the debate starts by itself, once", async (_how, end) => {
    await toQuestionsLoading();
    await click(justButton());
    await signsIn("ana");
    await end();
    expect(wentAs("lists")).toEqual(["ana"]);
    await pathsCome();
    expect(wentAs("ask")).toEqual(["ana"]);
    expect(readSignInAgain()).toBeNull();
  });
});

describe("what a press waits for besides its Undo", () => {
  /** Something the press waits for, and the moment it comes. */
  function waits<Value>(): Readonly<{ here: Promise<Value>; come: (value: Value) => Promise<void> }> {
    let come: (value: Value) => void = () => undefined;
    const here = new Promise<Value>((resolve) => { come = resolve; });
    return { here, come: async (value) => { await act(async () => { come(value); }); await settle(); } };
  }
  async function notSentAsAna(): Promise<void> {
    await undoRunsOut();
    expect(calls("ask")).toEqual([]);
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN", purpose: "START" });
  }

  it("\"Just answer it\" on step 1, while the plan is read once more: a press of Bogdan's is not sent as Ana", async () => {
    server.room = () => { throw new Error("offline"); };
    await mount();
    const plan = waits<void>();
    server.room = (room) => plan.here.then(() => room);
    await signsIn("bogdan");
    await click(justButton());
    await signsIn("ana");
    await plan.come();
    await notSentAsAna();
  });

  it.each<readonly [string, () => Promise<void>, () => HTMLButtonElement]>([
    ...PLACES, ["\"Just answer it\" before the paths", toChecked, justButton]
  ])("%s, while the words are read for help first: a press of Bogdan's is not sent as Ana", async (_name, open, button) => {
    await open();
    const read = waits<void>();
    script.late = read.here;
    await signsIn("bogdan");
    await click(button());
    await signsIn("ana");
    await read.come();
    if (calls("lists").length > 0) {
      await emit("lists", ...LISTS, CUT);
      await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    }
    await notSentAsAna();
  });

  it.each([["at the press", 0], ["as it is sent", START_UNDO_MS + 100]])("the agreement, asked for %s, is still open when Ana signs in over Bogdan's Start: it is not sent as her", async (_when, ms) => {
    await toPaths();
    const asked = consent.asked;
    const agreed = waits<boolean>();
    if (ms === 0) consent.read = () => agreed.here;
    await signsIn("bogdan");
    await click(startButton());
    if (ms > 0) expect(consent.asked).toBe(asked + 1);
    consent.read = () => agreed.here;
    await time(ms);
    expect(consent.asked).toBe(asked + (ms === 0 ? 1 : 2));
    expect(calls("ask")).toEqual([]);
    await signsIn("ana");
    await agreed.come(true);
    await notSentAsAna();
  });

  /** Two paths are joined by hand; the words of the joined one are written only when Start needs them. */
  async function toJoinedPaths(): Promise<void> {
    await toPaths();
    await click(host!.querySelector("[data-pick-act=link]")!);
    await click(host!.querySelector("[data-pick-target]")!);
    expect(calls("combine")).toEqual([]);
  }

  it("Bogdan's Start with joined paths, and Ana there when its Undo ends: no AI is asked for the words as her", async () => {
    await toJoinedPaths();
    await signsIn("bogdan");
    await click(startButton());
    await signsIn("ana");
    await undoRunsOut();
    expect(calls("combine")).toEqual([]);
    await notSentAsAna();
  });

  it("Ana signs in while the words of Bogdan's joined paths are written: the debate does not start as her", async () => {
    await toJoinedPaths();
    await signsIn("bogdan");
    await click(startButton());
    await undoRunsOut();
    expect(wentAs("combine")).toEqual(["bogdan"]);
    await signsIn("ana");
    await answer("combine", { source: "AI", title: "Hard weeks and using less", question: "How would Romania get through them?", combine_ref: "cmb.sig" });
    await notSentAsAna();
  });

  it("Ana pressed \"Just answer it\", Bogdan is there when the paths come, and she is back before the Undo ends: it goes as hers, once", async () => {
    await toChecked();
    await click(justButton());
    await signsIn("bogdan");
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await signsIn("ana");
    await undoRunsOut();
    expect(wentAs("ask")).toEqual(["ana"]);
    expect(readSignInAgain()).toBeNull();
  });
});

describe("the question that saves itself", () => {
  const PICKED = "Up to 2050.";
  /** The person's own half of each save that the account took. */
  const kept = (): string[] => calls("keptSave").filter((call) => !call.refused).map((call) => JSON.stringify((call.input as { page: unknown }).page));
  /** Ana's question on step 2, kept in her account; from here on the page's door is there. */
  async function toKept(): Promise<void> {
    await toChecked();
    await time(3_000);
    expect(kept().length).toBeGreaterThan(0);
    expect(kept().at(-1)).not.toContain(PICKED);
    server.door = true;
  }
  const waits = (): Promise<void> => time(20_000);

  it("Bogdan picks an answer and asks for the paths; Ana signs in, in the window: his answer is not saved in her question, as the window says", async () => {
    await toKept();
    const before = kept().length;
    await signsIn("bogdan");
    await click(buttonNamed(PICKED)!);
    await waits();
    await click(buttonNamed(SHOW)!);
    expect(readSignInAgain()).toMatchObject({ step: "OTHER_ACCOUNT" });
    await signsIn("ana");
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
    await waits();
    await act(async () => { closeSignInAgain(); });
    await waits();
    expect(kept()).toHaveLength(before);
    // Her own next change is kept, with the page as she then sees it.
    await click(buttonNamed("Up to 2030.")!);
    await waits();
    expect(kept().length).toBeGreaterThan(before);
  });

  it("Bogdan picks an answer and Ana signs in elsewhere before it was saved: it is not saved in her question", async () => {
    await toKept();
    const before = kept().length;
    await signsIn("bogdan");
    await click(buttonNamed(PICKED)!);
    await signsIn("ana");
    await waits();
    expect(kept()).toHaveLength(before);
    expect(readSignInAgain()).toBeNull();
  });

  it("the paths Ana asked for arrive after Bogdan's pick: what the AIs bring does not carry his answer along", async () => {
    await toKept();
    await click(buttonNamed(SHOW)!);
    await time(3_000);
    const before = kept().length;
    await signsIn("bogdan");
    await click(buttonNamed(PICKED)!);
    await signsIn("ana");
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await waits();
    expect(kept().slice(before).filter((doc) => doc.includes(PICKED))).toEqual([]);
  });

  it("only Ana's sign-in had ended: what she picked is saved once she is back in the window", async () => {
    await toKept();
    await signsIn(null);
    await click(buttonNamed(PICKED)!);
    await waits();
    await click(buttonNamed(SHOW)!);
    await signsIn("ana");
    await waits();
    expect(kept().at(-1)).toContain(PICKED);
  });

  it("Ana's session was renewed before it was saved: it is saved", async () => {
    await toKept();
    await click(buttonNamed(PICKED)!);
    await signsIn("ana");
    await waits();
    expect(kept().at(-1)).toContain(PICKED);
  });
});

describe("pressed with nobody signed in", () => {
  it("asked for in the window, which says that it goes on: Ana signs in there, and it does, once", async () => {
    await toPaths();
    await signsIn(null);
    await click(startButton());
    await undoRunsOut();
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", goesOn: true });
    await signsIn("ana");
    await undoRunsOut();
    expect(wentAs("ask")).toEqual(["ana"]);
  });

  it("\"Just answer it\" before the paths, asked for in the window: Ana signs in there, and her debate starts by itself, once", async () => {
    await toChecked();
    await signsIn(null);
    await click(justButton());
    await later();
    expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", goesOn: true });
    await signsIn("ana");
    await later();
    await emit("lists", ...LISTS, CUT);
    await answer("merge", { source: "AI", menu: signedMenu(NUCLEAR_MENU) });
    await undoRunsOut();
    expect(wentAs("ask")).toEqual(["ana"]);
    expect(readSignInAgain()).toBeNull();
  });

  it("Ana signs in without the window, within the Undo: it does not go, and the page says so", async () => {
    await toPaths();
    await signsIn(null);
    await click(startButton());
    await signsIn("ana");
    await undoRunsOut();
    expect(calls("ask")).toEqual([]);
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
  });

  it("Bogdan signs in: it does not go, not when Ana comes after him either", async () => {
    await toPaths();
    await signsIn(null);
    await click(startButton());
    await signsIn("bogdan");
    await undoRunsOut();
    expect(readSignInAgain()).toMatchObject({ step: "OTHER_ACCOUNT", goesOn: false });
    await signsIn("ana");
    expect(readSignInAgain()).toMatchObject({ step: "PRESS_AGAIN" });
    expect(calls("ask")).toEqual([]);
  });
});

/*
 * "Change the question" of a stopped debate, with its words left as they were: the ask page hands the press to the debate's own page, which
 * starts the same Continue there once it has read the debate. That read can wait for as long as nobody it answers is signed in.
 */
describe("Next or \"Just answer it\" that continues a stopped debate", () => {
  const STOPPED = { run_ref: RUN, question_line: Q, state: "FAILED", terminal_reason: "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED", hold_until: null,
    quota_used: "SOME", continuable: true, reading_level: "plain" } as RunProjection;
  /** The debate's page, drawn with what it has read. */
  function DebatePage({ loaded }: { loaded: boolean }) {
    const kept = useStoppedContinue({ runId: RUN, run: loaded ? STOPPED : null, loaded, dig: false, room: null, reread: () => undefined, catalog: CATALOG, locale: "en" });
    return <main>{kept.offered ? <button type="button" onClick={kept.press}>Continue here</button> : null}{kept.note}</main>;
  }
  const debatePage = async (loaded: boolean): Promise<void> => { await act(async () => root!.render(<DebatePage loaded={loaded} />)); await settle(); };
  async function askPage(): Promise<void> {
    again.read = { question: Q, level: "plain", continuable: true };
    server.answers.continue = () => ({ state: "CONTINUING" });
    await mount("", RUN);
  }
  const BUTTONS = [["Next", nextButton], ["\"Just answer it\"", justButton]] as const;

  it.each(BUTTONS)("%s: Bogdan pressed and Ana is there when the debate is read: it does not continue as her, and her own press does", async (_name, button) => {
    await askPage();
    await signsIn("bogdan");
    await click(button());
    expect(router.push).toHaveBeenCalledWith(`/debates/${RUN}`);
    await debatePage(false);
    await time(3_000);
    await signsIn("ana");
    await debatePage(true);
    await undoRunsOut();
    expect(calls("continue")).toEqual([]);
    expect(readSignInAgain()).toBeNull();
    await click(buttonNamed("Continue here")!);
    await undoRunsOut();
    expect(wentAs("continue")).toEqual(["ana"]);
  });

  it.each(BUTTONS)("%s: Ana comes while the words are still read for help, before the press is handed over: the same", async (_name, button) => {
    await askPage();
    let read: () => void = () => undefined;
    script.late = new Promise<void>((resolve) => { read = resolve; });
    await signsIn("bogdan");
    await click(button());
    await signsIn("ana");
    await act(async () => { read(); });
    await settle();
    expect(router.push).toHaveBeenCalledTimes(1);
    await debatePage(true);
    await undoRunsOut();
    expect(calls("continue")).toEqual([]);
  });

  it.each(BUTTONS)("%s: Ana pressed it herself and her session was renewed: it continues by itself, once", async (_name, button) => {
    await askPage();
    await click(button());
    await debatePage(false);
    await signsIn("ana");
    await debatePage(true);
    await undoRunsOut();
    expect(wentAs("continue")).toEqual(["ana"]);
  });
});

