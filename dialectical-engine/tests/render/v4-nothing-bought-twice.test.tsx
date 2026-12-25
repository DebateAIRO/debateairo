// @vitest-environment node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck, type AskClarifyEarlier, type ContractClient } from "@debateai/contract";
import { ownerScopeOf } from "../../apps/api/src/question-language/decider.js";
import { startTryRefOfId } from "../../apps/api/src/start-step/signing.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { askEntry, freshTab } from "../support/v4-tab-kept.js";
import { SavedQuestionDocSchema as PreviousDocSchema } from "../fixtures/way-back-835a6d892/saved-questions.js";
import { CLARIFY_OUTCOME, CLARIFY_WHEN, beforeStartServer, type AiKind, type BeforeStartServer } from "../support/before-start-server.js";
import {
  groupButton, joinedField, joinedTitles, linkButton, linkTarget, linkedGroup, listedKeys, pathCount, pickBox, tickedKeys
} from "../support/v4-path-picker-dom.js";

/*
 * Nothing is lost, and nothing is bought twice, when a person reloads or types the same question again. The page is the real one, and
 * so is the server behind it (tests/support/before-start-server.ts: the real API, start step, clarifying port and saved questions); only
 * the AIs, the database and the account's settings are stood in. Every test counts how many times an AI was asked, because a page that
 * looks right may still have paid again. The clock is moved past the server's ten-minute memory where that memory would hide a repeat.
 * On a phone's width. Every text is made up.
 */
// The server's own files are read by their file addresses, which the browser environment does not give; so this file runs in node's
// environment with the browser stand-in put in place first.
await vi.hoisted(async () => {
  const [{ JSDOM }, { populateGlobal }] = await Promise.all([import("jsdom"), import("vitest/runtime")]);
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost:3000/debates", pretendToBeVisual: true });
  populateGlobal(globalThis, dom.window, { bindFunctions: true });
});
const gate = vi.hoisted(() => ({ session: "IN" as "IN" | "OUT" }));
const site = vi.hoisted(() => ({ client: null as unknown }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
/** Whether the self-harm check's script, which the site fetches after the page, has arrived. */
const crisisScript = vi.hoisted(() => ({ here: true }));
vi.mock("@/lib/crisisCheck", async (importOriginal) => {
  const real = await importOriginal<typeof import("./stubs/crisis-check.js")>();
  return { ...real, crisisCheckNow: () => crisisScript.here ? real.crisisCheckNow() : null };
});
/** The page's whole wait for the clarifying answer, where a test cannot let the real three minutes pass; null: the real one. */
const wholeWait = vi.hoisted(() => ({ ms: null as number | null }));
vi.mock("@/lib/v4/clarifyWait", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../apps/ui/lib/v4/clarifyWait.js")>();
  return { ...real, get ASK_CLARIFY_PAGE_WAIT_MS() { return wholeWait.ms ?? real.ASK_CLARIFY_PAGE_WAIT_MS; } };
});
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/debates", useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/v4/V4AskGate", () => ({
  V4AskGate: ({ children }: { children: (session: "IN" | "OUT") => ReactNode }) => children(gate.session)
}));
vi.mock("@/components/v4/V4QuotaPill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/components/v4/V4QuotaPill.js")>()), V4QuotaPill: () => null
}));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: async () => ({ id: "run-1" }),
  contractClient: new Proxy({}, { get: (_target, name) => (site.client as Record<string | symbol, unknown>)[name] })
}));

import { createContractClient } from "@debateai/contract";
import { useAskClarify } from "../../apps/ui/lib/v4/useAskClarify.js";
import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const HOME = messages("home");
const NEW_DEBATE = messages("newDebate");
const BILLING = messages("billing");
const A = "Should the town build a second ferry pier before next summer?";
const B = "Should the town close its centre to cars at weekends?";
const ROOM = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", settings_version: 31,
  start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } };
const ELSEWHERE = CATALOG["v4.saved.elsewhere"]!;
/** Past everything the server remembers by itself. */
const LATER_MS = 11 * 60_000;
/** The button that asks for the paths again once an answer changed. */
const AGAIN = CATALOG["v4.read.pathsAgain"]!;
const NO_QUESTIONS = CATALOG["v4.read.noQuestions"]!;

/** The connections the page has open, to break them all at once while it stays. */
const connections: AbortController[] = [];
/** Which question each paid call was recorded for. */
const charged: (string | undefined)[] = [];
let server: BeforeStartServer;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function open(finishesKept = true, outcome = false, clarifyLimits?: Readonly<{ perHour: number; perDay: number }>,
  waiting?: NonNullable<Parameters<typeof beforeStartServer>[0]>["waiting"]): Promise<void> {
  charged.length = 0;
  server = await beforeStartServer({ finishesKept, outcome, ...(clarifyLimits === undefined ? {} : { clarifyLimits }),
    ...(waiting === undefined ? {} : { waiting }), money: { record: async (entry) => { charged.push(entry.tryRef); } } });
  const real = server.fetchAs(server.maria);
  const api = createContractClient("http://server.test/", ((input: unknown, init: RequestInit = {}) => {
    const mine = new AbortController();
    connections.push(mine);
    init.signal?.addEventListener("abort", () => mine.abort(), { once: true });
    if (init.signal?.aborted === true) mine.abort();
    return real(input as never, { ...init, signal: mine.signal });
  }) as typeof fetch);
  site.client = { ...api, getAskRoom: async () => ROOM, readSession: async () => server.maria.authenticated.session,
    readAccountEmail: async () => ({ email: "maria@example.com", recovery_email: null, pending: null }),
    getBillingUsage: async () => { throw new Error("404: billing off"); },
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
    readDigLinks: async () => ({ parent: null, children: [] }) } satisfies Partial<Record<keyof ContractClient, unknown>>;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T09:00:00.000Z") });
  window.innerWidth = 375;
  freshTab();
  window.history.replaceState({ __NA: true }, "", "/debates");
});
afterEach(async () => {
  await leave();
  await server.close();
  wholeWait.ms = null;
  vi.useRealTimers();
});

async function turn(ms = 5): Promise<void> {
  await act(async () => { await new Promise((done) => setTimeout(done, ms)); });
}
/** Waits for the page or the server, at most five seconds. */
async function until(what: string, ready: () => boolean): Promise<void> {
  for (let round = 0; round < 1_000; round += 1) {
    if (ready()) return;
    await turn();
  }
  throw new Error(`waited too long for: ${what}`);
}
/** Long enough for anything the page would still ask to have been asked. */
const quiet = (): Promise<void> => turn(150);

async function mount(question = ""): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={BILLING} locale="en"
      crisisCountryHint={null} initialQuestion={question} initialLevel="plain" />
  ));
  await turn(20);
}
/** The page goes, as a reload or a closed tab takes it away: its connections close with it. */
async function leave(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  await turn(20);
}
/** A reload: the page goes and comes back on this tab's own history entry. */
async function reload(): Promise<void> {
  await leave();
  resetTabKept();
  await mount();
}
/** A new tab on the ask page: nothing of the page before it. */
async function newTab(): Promise<void> {
  await leave();
  freshTab();
  window.history.replaceState({ __NA: true }, "", "/debates");
  await mount();
}
const later = (ms = LATER_MS): void => { vi.setSystemTime(Date.now() + ms); };

const next = (): HTMLButtonElement | null => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext");
const stepOneBox = (): HTMLTextAreaElement | null => host!.querySelector<HTMLTextAreaElement>(".a4AskQuestion textarea");
const says = (text: string): boolean => (host!.textContent ?? "").includes(text);
const onStepTwo = (): boolean => host!.querySelector(".a4AskReadTitle") !== null;
/** The account keeps the question, and this tab's entry names it (so a reload finds it). */
const keptHere = (): boolean => typeof (window.history.state as { v4ask?: { savedId?: unknown } } | null)?.v4ask?.savedId === "string";
const kept = (): number => server.store.rows.size;
const bought = (): Partial<Record<AiKind, number>> => ({ ANGLES: server.asked("ANGLES"), LIST: server.asked("LIST"), MERGE: server.asked("MERGE"),
  CLARIFY: server.asked("CLARIFY") });

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await turn();
}
async function type(text: string): Promise<void> {
  const field = stepOneBox()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await turn();
}
/** Step 1's Next alone: the check and the clarifying questions. No path is asked for before "Show me the paths". */
async function read(text: string): Promise<void> {
  await type(text);
  await until("Next to be pressable", () => next() !== null && !next()!.disabled);
  await click(next()!);
}
const show = (): HTMLButtonElement | null => host!.querySelector<HTMLButtonElement>(".a4ReadShowPathsBtn");
async function showPaths(): Promise<void> {
  await until("Show me the paths", () => show() !== null && !show()!.disabled);
  await click(show()!);
}
/** Next, then "Show me the paths" once the questions are there; a question whose paths the account keeps opens with them, with no press. */
async function ask(text: string): Promise<void> {
  await read(text);
  await until("step 2 with its button or its paths", () => onStepTwo() && (pathCount() > 0 || show() !== null));
  if (pathCount() === 0) await showPaths();
}
async function back(): Promise<void> {
  await act(async () => { window.history.back(); });
  await until("step 1", () => stepOneBox() !== null);
}
/** One question read once: who plans, the five AIs that each write a list, the one that puts the lists together, and the questions. */
const ONE_READING = { ANGLES: 1, LIST: 5, MERGE: 1, CLARIFY: 1 };
/** Step 1 again, and Next with the words it holds: the person asks for what is missing. */
async function nextAgain(): Promise<void> {
  await back();
  await until("Next to be pressable", () => next() !== null && !next()!.disabled);
  await click(next()!);
}
/**
 * The two ways back: the same tab loaded again, and Pick up in another one. Neither asks an AI; clarifying questions that were lost, or could not
 * be had, are asked for again by the person's own Next only.
 */
const WAYS_BACK: readonly (readonly [string, () => Promise<void>])[] = [["a reload", async () => { await mount(); }], ["Pick up", async () => {
  window.history.replaceState({ __NA: true }, "", "/debates");
  await mount();
  await until("the kept question", () => host!.querySelector("[data-saved-pick-up]") !== null);
  await click(host!.querySelector("[data-saved-pick-up]")!);
}]];
type Doc = Readonly<{ reading: Readonly<{ read_line: string; clarify: unknown; menu: unknown; end: string; late_lists: readonly unknown[]; unfinished?: unknown }>;
  page: Readonly<{ width: number; box: Readonly<{ text: string }>; sent_goal: Readonly<{ answers: readonly Readonly<{ answer: string }>[] }>; try?: Readonly<{ id: string }>; kept_clarify?: unknown }> }>;
const caller = () => {
  const { ownerRef, userId } = server.maria.authenticated as unknown as Readonly<{ ownerRef: string; userId: string }>;
  return { ownerRef, userId };
};
const gateOf = () => ({ teamAdmits: true, consentGiven: async () => true,
  bindingOf: async () => ({ ownerScope: ownerScopeOf({ kind: "server", ownerRef: caller().ownerRef }), planKey: "premium" as const }) });
/** The copies the account keeps, newest first, as the server opens them. */
async function copies(): Promise<readonly Readonly<{ id: string; revision: number; doc: Doc }>[]> {
  const { questions } = await server.service.list(caller(), gateOf());
  return Promise.all(questions.map(async ({ id }) => {
    const read = (await server.service.read(caller(), id, gateOf()))!;
    return { id, revision: read.revision, doc: read.doc as Doc };
  }));
}
const pressed = (text: string): Element => [...host!.querySelectorAll("button")].find((one) => one.textContent?.trim() === text)!;
const tried = (): string | undefined => (window.history.state as { v4ask?: { tried?: { id?: string } } } | null)?.v4ask?.tried?.id;

const tryOf = (id: string): string => startTryRefOfId(server.key, { ownerScope: ownerScopeOf({ kind: "server", ownerRef: caller().ownerRef }), id });

describe("which question the calls before Start were made for", () => {
  it("each of them says it, over a reload, a server that forgot and a second Next; other words are another question", async () => {
    await open();
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    const question = tried()!;
    await reload();
    server.letGo("CLARIFY");
    await until("the questions", () => says(CLARIFY_WHEN));
    server.hold("LIST");
    await showPaths();
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());
    await reload();
    server.letGo("LIST");
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(charged).toEqual(Array.from({ length: 8 }, () => tryOf(question)));

    await back();
    await ask(B);
    await until("the other question's paths", () => pathCount() === 5 && server.asked("CLARIFY") === 2);
    await quiet();
    const other = tried()!;
    expect(other).not.toBe(question);
    expect(charged.slice(8)).toEqual(Array.from({ length: 8 }, () => tryOf(other)));
  });
});

describe("reload while the AIs are still writing", () => {
  it("in the middle of the clarifying questions: they are waited for, not asked again, and no path is asked for before the press", async () => {
    await open();
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    await reload();
    await until("step 2 again", onStepTwo);
    await quiet();
    expect(show()).toBeNull();
    server.letGo("CLARIFY");
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect(bought()).toEqual({ ANGLES: 0, LIST: 0, MERGE: 0, CLARIFY: 1 });
    await showPaths();
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("the outcome question: a page that goes before it came finds it on its return, kept so that the release before reads the copy too; and the page "
    + "goes on saving", async () => {
    await open(true, true);
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    await leave();
    server.letGo("CLARIFY");
    await turn(50);
    const [left] = await copies();
    expect(left!.doc.page.kept_clarify).toMatchObject({ outcome: { text: CLARIFY_OUTCOME } });
    expect(PreviousDocSchema.safeParse(left!.doc).success).toBe(true);
    later();
    await mount();
    await until("the questions", () => says(CLARIFY_OUTCOME) && says(CLARIFY_WHEN));
    await quiet();
    expect(bought()).toEqual({ ANGLES: 0, LIST: 0, MERGE: 0, CLARIFY: 1 });
    await showPaths();
    await until("the paths", () => pathCount() === 5);
    await turn(1_300);
    expect(says(ELSEWHERE)).toBe(false);
    const [after] = await copies();
    expect(after!.doc.reading.menu).not.toBeNull();
    expect(after!.doc.page).toMatchObject({ lists_asked: true, kept_clarify: { outcome: { text: CLARIFY_OUTCOME } } });
    expect(PreviousDocSchema.safeParse(after!.doc).success).toBe(true);
  });

  it("the outcome question lands in the copy while the page is there: the page goes on over it, never as over another window's change", async () => {
    await open(true, true);
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    const [first] = await copies();
    server.letGo("CLARIFY");
    await until("the questions", () => says(CLARIFY_OUTCOME));
    await turn(1_300);
    // The server put the reply in, and the page saved over that.
    expect((await copies())[0]!.revision).toBeGreaterThan(first!.revision + 1);
    await showPaths();
    await until("the paths", () => pathCount() === 5);
    await turn(1_300);
    expect(says(ELSEWHERE)).toBe(false);
    const [copy] = await copies();
    expect(copy!.doc.page).toMatchObject({ lists_asked: true, kept_clarify: { outcome: { text: CLARIFY_OUTCOME } } });
    expect(PreviousDocSchema.safeParse(copy!.doc).success).toBe(true);
  });

  it("a reload in the same second as the press for the paths: the press is kept, and they are heard, never lost and never asked for twice", async () => {
    await open();
    server.hold("ANGLES");
    await mount();
    await read(A);
    await until("the questions", () => says(CLARIFY_WHEN) && show() !== null && keptHere());
    await turn(1_300);
    later(60_000);
    const pressedAt = Date.now();
    await showPaths();
    await until("the first AI to be asked", () => server.asked("ANGLES") === 1);
    await turn(100);
    const [copy] = await copies();
    expect(copy!.doc.page).toMatchObject({ lists_asked: true, try: { at: pressedAt } });
    await reload();
    await until("step 2 again", onStepTwo);
    await quiet();
    expect(show()).toBeNull();
    server.letGo("ANGLES");
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("the questions answered at leisure: the ten minutes the server remembers count from the press, not from Next", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await read(A);
    await until("the questions", () => says(CLARIFY_WHEN) && keptHere());
    later(9 * 60_000 + 30_000);
    await showPaths();
    await until("the AIs to be asked", () => server.asked("LIST") === 5);
    await turn(1_300);
    await reload();
    await until("step 2 again", onStepTwo);
    server.letGo("LIST");
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("in the middle of the lists: step 2 comes back, waits for the same AIs, and shows their paths and questions", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());

    await reload();
    await until("step 2 again", onStepTwo);
    server.letGo("LIST");
    await until("the paths", () => pathCount() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("three reloads in a row: still one reading", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());
    for (let times = 0; times < 3; times += 1) await reload();
    server.letGo("LIST");
    await until("the paths", () => pathCount() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect(bought()).toEqual(ONE_READING);
    expect(kept()).toBe(1);
  });

  it("while the lists are being put together, with an answer ticked meanwhile: the same last step is waited for, not asked a second time", async () => {
    await open();
    server.hold("MERGE");
    await mount();
    await ask(A);
    await until("the lists to be put together", () => server.asked("MERGE") === 1 && keptHere() && says("Up to 2050"));
    await quiet();
    await click(pressed("Up to 2050"));
    await turn(1_300);
    await reload();
    await until("step 2 again", onStepTwo);
    await quiet();
    server.letGo("MERGE");
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
    expect((await copies())[0]!.doc.page.sent_goal.answers.map((one) => one.answer)).toEqual(["Up to 2050"]);
  });

  it("the answers a person ticked before the reload go with the lists when the server puts them together", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await read(A);
    await until("the questions", () => says("Up to 2050"));
    await click(pressed("Up to 2050"));
    await showPaths();
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());
    await turn(1_300);
    await reload();
    await until("step 2 again", onStepTwo);
    await quiet();
    server.letGo("LIST");
    await until("the paths", () => pathCount() === 5);
    expect(bought()).toEqual(ONE_READING);
    for (const kind of ["ANGLES", "LIST", "MERGE"] as const) expect(server.wordsOf(kind), kind).toContain("Up to 2050");
  });

  it("the paths asked for again with another answer, and a reload before they came: the old ones stand, and the next press waits for the ones being written, not for others", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && keptHere());
    await turn(1_300);
    const old = (await copies())[0]!.doc.reading.menu;
    server.hold("LIST");
    await click(pressed("Up to 2050"));
    await until("the button for new paths", () => pressed(AGAIN) !== undefined);
    await click(pressed(AGAIN));
    await until("the AIs to be asked again", () => server.asked("LIST") === 10);
    await turn(1_300);
    await reload();
    await until("the old paths", () => pathCount() === 5);
    await quiet();
    expect((await copies())[0]!.doc.reading.menu).toEqual(old);
    await click(pressed(AGAIN));
    await quiet();
    server.letGo("LIST");
    await until("the new paths", () => pressed(AGAIN) === undefined && server.asked("MERGE") === 2);
    // The page saves them once they are on it: waited for (at most five seconds more), not for a moment that a quick machine may not reach.
    for (let round = 0; round < 50 && JSON.stringify((await copies())[0]!.doc.reading.menu) === JSON.stringify(old); round += 1) await turn(100);
    expect(pathCount()).toBe(5);
    expect(bought()).toEqual({ ANGLES: 2, LIST: 10, MERGE: 2, CLARIFY: 1 });
    const { menu } = (await copies())[0]!.doc.reading;
    expect(menu).not.toBeNull();
    expect(menu).not.toEqual(old);
  });
});

describe("what Next started is carried to its end by the server, and only once", () => {
  it("the page closed in the middle of the lists: the paths and the questions are there on the way back, eleven minutes or an hour later, on any device", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());
    await leave();
    server.letGo("LIST");
    await quiet();
    expect(bought()).toEqual(ONE_READING);
    for (const [name, comeBack] of WAYS_BACK) {
      later();
      server.restarted();
      await comeBack();
      await until(`the paths after ${name}`, () => pathCount() === 5);
      await until("the questions", () => says(CLARIFY_WHEN));
      await quiet();
      await leave();
    }
    later(60 * 60_000);
    await newTab();
    await ask(A);
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
    expect(kept()).toBe(1);
  });

  it("the page closed while the first AI still planned: the lists are asked for all the same", async () => {
    await open();
    server.hold("ANGLES");
    await mount();
    await ask(A);
    await until("the first AI to be asked", () => server.asked("ANGLES") === 1 && keptHere());
    await leave();
    server.letGo("ANGLES");
    await quiet();
    expect(bought()).toEqual(ONE_READING);
    later();
    await mount();
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("while the lists are being put together, away for 11 minutes: the finished paths wait in the kept question", async () => {
    await open();
    server.hold("MERGE");
    await mount();
    await ask(A);
    await until("the lists to be put together", () => server.asked("MERGE") === 1);
    await until("the question to be kept", keptHere);
    await quiet();
    await leave();
    server.letGo("MERGE");
    await quiet();
    later();
    await mount();
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("the question deleted while its lists are written: nothing more is asked", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());
    await leave();
    for (const one of await copies()) await server.service.remove(caller(), one.id);
    server.letGo("LIST");
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, MERGE: 0 });
    expect(kept()).toBe(0);
  });
});

/** A reading stopped by a restart of the server when its plan, its questions and `lists` of its five lists had come; the page is closed. */
async function stoppedAfter(lists: number): Promise<void> {
  await open();
  server.hold("LIST");
  await mount();
  await ask(A);
  await until("the questions", () => server.asked("LIST") === 5 && keptHere() && says(CLARIFY_WHEN));
  await leave();
  server.letGo("LIST", lists);
  await quiet();
  server.restarted();
  server.letGo("LIST");
}
const STOPPED = { ...ONE_READING, MERGE: 0 };

describe("a restart of the server in the middle of a reading", () => {
  it("after 3 of 7 answers the server itself asks for the 4 that are missing, never for 7; the paths are there on the way back", async () => {
    await stoppedAfter(2);
    expect(bought()).toEqual(STOPPED);
    expect((await copies())[0]!.doc.reading.late_lists).toHaveLength(2);
    // Too soon to tell that it stopped: the other process may still be writing.
    expect(await server.resumeTick()).toBe(0);
    later(4 * 60_000);
    expect(await server.resumeTick()).toBe(1);
    await quiet();
    const WHOLE = { ANGLES: 1, LIST: 5 + 3, MERGE: 1, CLARIFY: 1 };
    expect(bought()).toEqual(WHOLE);
    expect(await server.resumeTick()).toBe(0);
    for (const [name, comeBack] of WAYS_BACK) {
      later(60 * 60_000);
      await comeBack();
      await until(`the paths after ${name}`, () => pathCount() === 5);
      await until("the questions", () => says(CLARIFY_WHEN));
      await quiet();
      await leave();
    }
    expect(bought()).toEqual(WHOLE);
    expect(kept()).toBe(1);
  });

  it("before the first AI had answered: the check is not asked again, and the reading goes on under the same id", async () => {
    await open();
    server.hold("ANGLES");
    await mount();
    await ask(A);
    await until("the first AI to be asked", () => server.asked("ANGLES") === 1 && keptHere() && says(CLARIFY_WHEN));
    await quiet();
    const before = (await copies())[0]!.doc.reading;
    await leave();
    server.restarted();
    server.letGo("ANGLES");
    later(4 * 60_000);
    expect(await server.resumeTick()).toBe(1);
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, ANGLES: 2 });
    const after = (await copies())[0]!.doc.reading as unknown as { check: unknown; menu: unknown };
    expect(after.menu).not.toBeNull();
    expect(after.check).toEqual((before as unknown as { check: unknown }).check);
  });

  it("the person's own Next while the server still finishes it: the lists not asked for yet go out beside the one that is, and every path comes, none asked for twice", async () => {
    await stoppedAfter(2);
    server.hold("LIST");
    later(4 * 60_000);
    const pass = server.resumeTick();
    await until("the first of the three to be asked for", () => server.asked("LIST") === 6);
    await mount();
    await until("step 2 again", onStepTwo);
    await quiet();
    expect(server.asked("LIST")).toBe(6);
    await nextAgain();
    await until("the other two beside it", () => server.asked("LIST") === 8);
    expect(await pass).toBe(1);
    server.letGo("LIST");
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
    later(4 * 60_000);
    expect(await server.resumeTick()).toBe(0);
  });

  it("one resume for a reading, not a loop: a second restart leaves the rest to the person's own Next, which asks only for it", async () => {
    await stoppedAfter(2);
    server.hold("LIST");
    later(4 * 60_000);
    const pass = server.resumeTick();
    await until("the first of the three to be asked for", () => server.asked("LIST") === 6);
    server.letGo("LIST", 1);
    await quiet();
    server.restarted();
    server.letGo("LIST");
    void pass;
    for (let times = 0; times < 3; times += 1) {
      later(4 * 60_000);
      expect(await server.resumeTick()).toBe(0);
    }
    expect(bought()).toEqual({ ...STOPPED, LIST: 7 });
    await mount();
    await until("step 2 again", onStepTwo);
    await quiet();
    expect(bought()).toEqual({ ...STOPPED, LIST: 7 });
    await nextAgain();
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, LIST: 7 + 2 });
  });

  it("the question deleted, the account closed, or a question left for more than a day: nothing is asked", async () => {
    await stoppedAfter(2);
    later(4 * 60_000);
    server.owners.clear();
    expect(await server.resumeTick()).toBe(0);
    server.owners.set(caller().ownerRef, caller().userId);
    const before = Date.now();
    later(25 * 60 * 60_000);
    expect(await server.resumeTick()).toBe(0);
    vi.setSystemTime(before);
    for (const one of await copies()) await server.service.remove(caller(), one.id);
    expect(await server.resumeTick()).toBe(0);
    expect(bought()).toEqual(STOPPED);
  });
});

describe("which kept questions the server opens by itself, with nobody there", () => {
  /** A pass each minute, as the server makes them; how many readings they took up. */
  const passes = async (minutes: number): Promise<number> => {
    let taken = 0;
    for (let minute = 0; minute < minutes; minute += 1) {
      later(60_000);
      const now = await server.resumeTick();
      // What it kept is written before the clock goes on.
      if (now > 0) await quiet();
      taken += now;
    }
    return taken;
  };

  it("never a finished one, however new", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && keptHere() && says(CLARIFY_WHEN));
    await quiet();
    await leave();
    const opened = server.opens.length;
    expect(await passes(30)).toBe(0);
    expect(server.opens).toHaveLength(opened);
    expect(bought()).toEqual(ONE_READING);
  });

  it("a stopped one only while its account is active, consents and has room; deleted, never; and then just once, that one", async () => {
    await stoppedAfter(2);
    const [mine] = await copies();
    const opened = server.opens.length;
    const { ownerRef, userId } = caller();
    for (const [why, off, on] of [
      ["the account closed or frozen", () => { server.owners.clear(); }, () => { server.owners.set(ownerRef, userId); }],
      ["the consent withdrawn", () => { server.account.consents = false; }, () => { server.account.consents = true; }],
      ["no room in the allowance", () => { server.account.room = false; }, () => { server.account.room = true; }]
    ] as const) {
      off();
      expect(await passes(10), why).toBe(0);
      expect(server.opens.length, why).toBe(opened);
      expect(bought(), why).toEqual(STOPPED);
      on();
    }
    expect(await passes(1)).toBe(1);
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
    expect(new Set(server.opens.slice(opened))).toEqual(new Set([mine!.id]));
    const after = server.opens.length;
    expect(await passes(20)).toBe(0);
    expect(server.opens).toHaveLength(after);
  });

  it("deleted by the person: nothing is opened and nothing asked", async () => {
    await stoppedAfter(2);
    for (const one of await copies()) await server.service.remove(caller(), one.id);
    const opened = server.opens.length;
    expect(await passes(10)).toBe(0);
    expect(server.opens).toHaveLength(opened);
    expect(bought()).toEqual(STOPPED);
  });

  it("the consent withdrawn, or the account frozen, while the last lists are written with the page closed: the last step is not asked", async () => {
    for (const off of [() => { server.account.consents = false; }, () => { server.owners.clear(); }]) {
      await open();
      server.hold("LIST");
      await mount();
      await ask(A);
      await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere() && says(CLARIFY_WHEN));
      await leave();
      off();
      server.letGo("LIST");
      await quiet();
      expect(bought()).toEqual(STOPPED);
      await server.close();
    }
  });

  /** Somebody's ordinary call answered: the gates' counts are back at zero. */
  const answeredSomebody = (): void => { server.counts.anthropic = 0; server.counts.deepinfra = 0; };

  it("no AI to be reached: one call, and nothing more for an hour, nothing spent; then one try, which is answered, and the four that were missing, and never more", async () => {
    await stoppedAfter(2);
    for (const kind of ["ANGLES", "LIST", "MERGE", "CLARIFY"] as const) server.outOfReach.add(kind);
    expect(await passes(17)).toBe(1);
    expect(server.unanswered()).toBe(1);
    expect(bought()).toEqual(STOPPED);
    expect((await copies())[0]!.doc.reading.late_lists).toHaveLength(2);
    server.outOfReach.clear();
    const opened = server.opens.length;
    expect(await passes(40)).toBe(0);
    expect([server.opens.length, server.unanswered()]).toEqual([opened, 1]);
    // Nobody is on the site, so nobody's answer clears the count.
    expect(await passes(20)).toBe(1);
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
    expect((await copies())[0]!.doc.reading.menu).not.toBeNull();
    expect(await passes(30)).toBe(0);
    expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
  });

  it("reached by others and never by the server, for hours: three tries of one call each, and the person's own Next still asks only for what is missing", async () => {
    await stoppedAfter(2);
    for (const kind of ["ANGLES", "LIST", "MERGE", "CLARIFY"] as const) server.outOfReach.add(kind);
    let taken = 0;
    for (let round = 0; round < 6; round += 1) {
      taken += await passes(30);
      expect(Math.max(server.counts.anthropic, server.counts.deepinfra)).toBeLessThanOrEqual(1);
      answeredSomebody();
    }
    expect([taken, server.unanswered()]).toEqual([3, 3]);
    server.outOfReach.clear();
    expect(await passes(30)).toBe(0);
    expect(bought()).toEqual(STOPPED);
    await mount();
    await until("step 2 again", onStepTwo);
    await nextAgain();
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
  });
});

describe("a reload and Pick up ask no AI by themselves; the person's own Next asks only for what is missing", () => {
  for (const [name, comeBack] of WAYS_BACK) {
    it(`${name} after a restart that came when 3 of 7 answers were given, before the server took it up: 0 calls; Next then asks for the 4 that are missing, and the server does not ask again`, async () => {
      await stoppedAfter(2);
      later(60_000);
      await comeBack();
      await until("step 2 again", onStepTwo);
      await quiet();
      expect(bought()).toEqual(STOPPED);

      await nextAgain();
      await until("the paths", () => pathCount() === 5);
      await quiet();
      expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
      later(4 * 60_000);
      expect(await server.resumeTick()).toBe(0);
      expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
    });

    it(`${name} after a restart in the middle of the last step: 0 calls; Next then asks for that one`, async () => {
      await open();
      server.hold("MERGE");
      await mount();
      await ask(A);
      await until("the lists to be put together", () => server.asked("MERGE") === 1 && keptHere() && says(CLARIFY_WHEN));
      await quiet();
      await leave();
      server.restarted();
      server.letGo("MERGE");
      await comeBack();
      await until("step 2 again", onStepTwo);
      await quiet();
      expect(bought()).toEqual(ONE_READING);
      await nextAgain();
      await until("the paths", () => pathCount() === 5);
      await quiet();
      expect(bought()).toEqual({ ...ONE_READING, MERGE: 2 });
    });

    it(`${name} when the clarifying questions never came: no opening asks for them; the person's own Next does, once`, async () => {
      await open();
      server.hold("CLARIFY");
      await mount();
      await read(A);
      await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
      await quiet();
      await leave();
      server.restarted();
      server.letGo("CLARIFY");
      server.hold("CLARIFY");
      await comeBack();
      await until("Show me the paths", () => show() !== null);
      await quiet();
      expect(server.asked("CLARIFY")).toBe(1);
      await nextAgain();
      await until("the questions to be asked for", () => server.asked("CLARIFY") === 2 && keptHere());
      await quiet();
      expect(show()).toBeNull();
      // An opening while they are on their way: they are waited for, not asked for again, and the button comes after them.
      await leave();
      await comeBack();
      await until("step 2 again", onStepTwo);
      await quiet();
      expect(show()).toBeNull();
      server.letGo("CLARIFY");
      await until("the questions", () => says(CLARIFY_WHEN));
      await until("Show me the paths", () => show() !== null);
      await quiet();
      expect(bought()).toEqual({ ANGLES: 0, LIST: 0, MERGE: 0, CLARIFY: 2 });
      // They are in the copy: later, and with Next, nothing more is asked.
      later();
      await leave();
      await comeBack();
      await until("the questions", () => says(CLARIFY_WHEN));
      await nextAgain();
      await until("the questions", () => says(CLARIFY_WHEN));
      await quiet();
      expect(bought()).toEqual({ ANGLES: 0, LIST: 0, MERGE: 0, CLARIFY: 2 });
      await showPaths();
      await until("the paths", () => pathCount() === 5);
      await quiet();
      expect(bought()).toEqual({ ...ONE_READING, CLARIFY: 2 });
      expect(server.clarifyCharged()).toBe(1);
    });

    // Owner, 24 Dec 2026: "If the person asked once for that request, why wouldn't the site know about it and give it to him once it's finished?"
    it(`the page is closed at 5 s, the answer comes at 40 s, the question is opened at 60 s (${name}): the questions are there, one call, one charge`, async () => {
      await open();
      server.hold("CLARIFY");
      await mount();
      await read(A);
      await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
      later(5_000);
      await leave();
      later(35_000);
      server.letGo("CLARIFY");
      await turn(50);
      later(20_000);
      await comeBack();
      await until("the questions", () => says(CLARIFY_WHEN) && show() !== null);
      await quiet();
      expect([bought().CLARIFY, server.clarifyCharged(), server.clarifySitePaid()]).toEqual([1, 1, 0]);
    });

    it(`opened at 20 s instead (${name}): it listens, and the questions arrive on the page`, async () => {
      await open();
      server.hold("CLARIFY");
      await mount();
      await read(A);
      await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
      later(5_000);
      await leave();
      later(15_000);
      await comeBack();
      await until("step 2 again", onStepTwo);
      await quiet();
      expect([says(CLARIFY_WHEN), show()]).toEqual([false, null]);
      later(20_000);
      server.letGo("CLARIFY");
      await until("the questions", () => says(CLARIFY_WHEN) && show() !== null);
      await quiet();
      expect([bought().CLARIFY, server.clarifyCharged(), server.clarifySitePaid()]).toEqual([1, 1, 0]);
    });
  }

  it("clarifying questions that cannot be had: no opening asks again, nothing is charged, and the paths can be asked for all the same; the person's own Next asks once", async () => {
    await open();
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    await leave();
    server.restarted();
    server.letGo("CLARIFY");
    server.outOfReach.add("CLARIFY");
    for (const [, comeBack] of WAYS_BACK) {
      later();
      await comeBack();
      await until("Show me the paths", () => show() !== null);
      await turn(1_300);
      expect([server.unanswered(), bought().CLARIFY, server.clarifyCharged()]).toEqual([0, 1, 0]);
      expect((await copies())[0]!.doc.reading.clarify).toBeNull();
      await leave();
    }
    server.outOfReach.clear();
    later();
    await mount();
    await until("Show me the paths", () => show() !== null);
    await quiet();
    expect([server.unanswered(), bought().CLARIFY]).toEqual([0, 1]);
    await nextAgain();
    await until("the questions", () => says(CLARIFY_WHEN) && keptHere());
    await turn(1_300);
    expect([server.unanswered(), bought().CLARIFY, server.clarifyCharged()]).toEqual([0, 2, 1]);
    later();
    await reload();
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect([server.unanswered(), bought().CLARIFY, server.clarifyCharged()]).toEqual([0, 2, 1]);
  });

  /** What goes wrong while the page is there, and how many clarifying calls an AI had answered or still held by then. */
  const breakConnections = (): Promise<void> => act(async () => { for (const one of connections.splice(0)) one.abort(new TypeError("network error")); });
  const FAILS_WHILE_THERE: readonly (readonly [string, number, () => void, () => Promise<void>])[] = [
    ["the AI cannot be reached", 0, () => { server.outOfReach.add("CLARIFY"); }, async () => { server.outOfReach.clear(); }],
    ["the server restarts", 1, () => { server.hold("CLARIFY"); }, async () => {
      await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
      server.restarted();
      server.letGo("CLARIFY");
      await breakConnections();
    }]
  ];
  for (const [name, before, begins, breaks] of FAILS_WHILE_THERE) {
    for (const [way, comeBack] of WAYS_BACK) {
      it(`the questions fail while the page is there (${name}): the button comes with no question, as ever, nothing is kept or charged; ${way} asks nothing, and the person's own Next asks once`, async () => {
        await open();
        begins();
        await mount();
        await read(A);
        if (before === 1) await breaks();
        await until("Show me the paths", () => show() !== null && keptHere());
        expect(says(CLARIFY_WHEN)).toBe(false);
        await turn(1_300);
        if (before === 0) await breaks();
        expect([bought().CLARIFY, server.unanswered(), server.clarifyCharged()]).toEqual([before, 1 - before, 0]);
        expect((await copies())[0]!.doc.reading.clarify).toBeNull();
        await leave();
        later();
        await comeBack();
        await until("Show me the paths", () => show() !== null);
        await turn(1_300);
        expect([bought().CLARIFY, server.unanswered(), server.clarifyCharged()]).toEqual([before, 1 - before, 0]);
        await nextAgain();
        await until("the questions", () => says(CLARIFY_WHEN) && keptHere());
        await quiet();
        expect([bought().CLARIFY, server.clarifyCharged()]).toEqual([before + 1, 1]);
        await turn(1_300);
        await leave();
        later();
        await comeBack();
        await until("the questions", () => says(CLARIFY_WHEN));
        await quiet();
        expect([bought().CLARIFY, server.clarifyCharged()]).toEqual([before + 1, 1]);
      });
    }
  }

  it("the page loses its connection and stays: it listens again, the questions arrive on that same page and go into the copy, paid once", async () => {
    await open(true, true);
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    await breakConnections();
    // Past the first pause: the page listens by now, and still waits.
    await turn(2_500);
    expect([says(CLARIFY_WHEN), show()]).toEqual([false, null]);
    server.letGo("CLARIFY");
    await until("the questions", () => says(CLARIFY_WHEN) && says(CLARIFY_OUTCOME) && show() !== null);
    expect([bought().CLARIFY, server.clarifyCharged()]).toEqual([1, 1]);
    // The person changes something: the save takes nothing away.
    await click([...host!.querySelectorAll<HTMLElement>("[role='radio'], button, input[type='radio']")]
      .find((one) => (one.closest("label") ?? one).textContent?.includes("Quick look"))!);
    await turn(1_300);
    expect((await copies())[0]!.doc.page).toMatchObject({ mode: "quick", kept_clarify: { outcome: { text: CLARIFY_OUTCOME } } });
    later();
    await reload();
    await until("the questions", () => says(CLARIFY_WHEN) && says(CLARIFY_OUTCOME));
    await quiet();
    expect([bought().CLARIFY, server.clarifyCharged()]).toEqual([1, 1]);
  });

  // Review of Task 4b (I1). The phone is locked at 10 s, so nothing the page asks gets through; the answer comes at 40 s and is kept with the question.
  it("the page's whole wait ends while the kept question has the answer: the questions are shown, 'No extra questions for this one.' is never said, one call, one charge", async () => {
    await open();
    server.hold("CLARIFY");
    wholeWait.ms = 4_000;
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    let saidNone = false;
    const watching = new MutationObserver(() => { saidNone ||= says(NO_QUESTIONS); });
    watching.observe(host!, { childList: true, subtree: true, characterData: true });
    let listened = 0;
    site.client = { ...(site.client as object), clarifyAsk: async () => { listened += 1; throw new TypeError("Failed to fetch"); } };
    await breakConnections();
    server.letGo("CLARIFY");
    await until("the answer to be kept", () => server.clarifyCharged() === 1);
    await until("the page's wait to end", () => says(CLARIFY_WHEN) || says(NO_QUESTIONS));
    await quiet();
    watching.disconnect();
    expect([says(CLARIFY_WHEN), saidNone]).toEqual([true, false]);
    expect(listened).toBeGreaterThan(0);
    expect([bought().CLARIFY, server.clarifyCharged(), server.clarifySitePaid()]).toEqual([1, 1, 0]);
  });

  // Review of Task 4b (I2). The page had stopped waiting when the answer came; the server that gave it is gone (an upload), and its memory with it.
  it("the answer is kept, the server's memory is empty, Back and Next on the same page: the kept questions are shown, still one call and one charge", async () => {
    await open();
    server.hold("CLARIFY");
    wholeWait.ms = 1_000;
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    await until("the page's wait to end", () => says(NO_QUESTIONS) && show() !== null);
    server.letGo("CLARIFY");
    await until("the answer to be kept", () => server.clarifyCharged() === 1);
    await quiet();
    expect((await copies())[0]!.doc.reading.clarify).toMatchObject({ source: "AI" });
    server.restarted();
    wholeWait.ms = null;
    await nextAgain();
    await until("the questions", () => says(CLARIFY_WHEN));
    await turn(1_300);
    expect([bought().CLARIFY, server.clarifyCharged(), server.clarifySitePaid()]).toEqual([1, 1, 0]);
    expect((await copies())[0]!.doc.reading.clarify).toMatchObject({ source: "AI" });
  });

  it("two windows on a question whose questions failed: the one call is the person's Next in the first, and the second listens", async () => {
    await open();
    server.outOfReach.add("CLARIFY");
    await mount();
    await read(A);
    await until("Show me the paths", () => show() !== null && keptHere());
    await turn(1_300);
    await leave();
    server.outOfReach.clear();
    server.hold("CLARIFY");
    later();
    await mount();
    await until("Show me the paths", () => show() !== null);
    expect(server.asked("CLARIFY")).toBe(0);
    await nextAgain();
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    const [firstRoot, firstHost] = [root!, host!];
    await mount();
    await until("step 2 again", onStepTwo);
    await quiet();
    expect(server.asked("CLARIFY")).toBe(1);
    server.letGo("CLARIFY");
    await until("the questions in both", () => says(CLARIFY_WHEN) && (firstHost.textContent ?? "").includes(CLARIFY_WHEN));
    await quiet();
    expect([bought().CLARIFY, server.clarifyCharged()]).toEqual([1, 1]);
    await act(async () => firstRoot.unmount());
    firstHost.remove();
  });

  it("once the paths were asked for, no opening asks for the questions that failed", async () => {
    await open();
    server.outOfReach.add("CLARIFY");
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && keptHere());
    await turn(1_300);
    await leave();
    server.outOfReach.clear();
    for (const [, comeBack] of WAYS_BACK) {
      later();
      await comeBack();
      await until("the paths", () => pathCount() === 5);
      await turn(1_300);
      expect(bought()).toEqual({ ...ONE_READING, CLARIFY: 0 });
      await leave();
    }
    expect([server.unanswered(), server.clarifyCharged()]).toEqual([1, 0]);
  });

  it("the person's limit of clarifying calls bounds the person's own Next: past it, no AI is asked, and the page is as ever", async () => {
    await open(true, false, { perHour: 2, perDay: 4 });
    server.outOfReach.add("CLARIFY");
    await mount();
    await read(A);
    for (const calls of [1, 2, 2, 2]) {
      await until("Show me the paths", () => show() !== null && keptHere());
      await turn(1_300);
      expect(server.unanswered()).toBe(calls);
      await reload();
      await until("Show me the paths", () => show() !== null);
      await quiet();
      expect(server.unanswered()).toBe(calls);
      await nextAgain();
    }
    // The hour over, the person's Next asks again.
    server.outOfReach.clear();
    later(3_600_001);
    await until("Show me the paths", () => show() !== null && keptHere());
    await nextAgain();
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect([bought().CLARIFY, server.clarifyCharged()]).toEqual([1, 1]);
  });

  it("a page that only listened for them, or was given none, never keeps 'no questions': late ones still go in, and the person's own Next still asks", async () => {
    await open();
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("the questions to be asked for", () => server.asked("CLARIFY") === 1 && keptHere());
    await quiet();
    await leave();
    server.restarted();
    server.letGo("CLARIFY");
    // As a copy is whose paths were asked for at Next: the page opens it and asks for nothing.
    const [copy] = await copies();
    const { lists_asked: _asked, lists_for: _for, ...page } = copy!.doc.page as unknown as Record<string, unknown>;
    await server.service.save(caller(), copy!.id, { revision: copy!.revision, doc: { ...copy!.doc, page } }, gateOf());
    for (const wait of [0, LATER_MS]) {
      later(wait);
      await mount();
      await until("step 2 again", onStepTwo);
      await quiet();
      const quick = [...host!.querySelectorAll<HTMLElement>("[role='radio'], button, input[type='radio']")].find((one) => (one.closest("label") ?? one).textContent?.includes(wait === 0 ? "Quick look" : "Thorough"))!;
      await click(quick);
      await turn(1_300);
      const [now] = await copies();
      expect((now!.doc.page as unknown as { mode: string }).mode).toBe(wait === 0 ? "quick" : "thorough");
      expect(now!.doc.reading.clarify).toBeNull();
      if (wait === 0) await leave();
    }
    expect(bought()).toEqual({ ANGLES: 0, LIST: 0, MERGE: 0, CLARIFY: 1 });
    await nextAgain();
    await until("the questions", () => says(CLARIFY_WHEN));
    expect(bought().CLARIFY).toBe(2);
  });

  it("a server from before this change refuses to be only listened to: the page shows what is kept, and nothing is asked", async () => {
    await open(false);
    const old = site.client as ContractClient;
    const refuses = async (): Promise<never> => { throw new ContractHttpError("BAD_REQUEST", 400, "MALFORMED_REQUEST"); };
    site.client = { ...old,
      startPathLists: (input: { join_only?: boolean }, ...rest: never[]) => input.join_only === true ? refuses() : (old.startPathLists as never as (...given: unknown[]) => Promise<void>)(input, ...rest),
      startPathMerge: (input: { join_only?: boolean }, ...rest: never[]) => input.join_only === true ? refuses() : (old.startPathMerge as never as (...given: unknown[]) => Promise<unknown>)(input, ...rest),
      clarifyAsk: (input: { join_only?: boolean }, ...rest: never[]) => input.join_only === true ? refuses() : (old.clarifyAsk as never as (...given: unknown[]) => Promise<unknown>)(input, ...rest) };
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the questions", () => server.asked("LIST") === 5 && keptHere() && says(CLARIFY_WHEN));
    await quiet();
    await reload();
    await until("step 2 again", onStepTwo);
    server.letGo("LIST");
    await quiet();
    expect(pathCount()).toBe(0);
    expect(says(CLARIFY_WHEN)).toBe(true);
    expect(bought()).toEqual({ ...ONE_READING, MERGE: 0 });
  });
});

describe("what an answer of 'no questions' says", () => {
  /** The hook alone, over one made-up answer. */
  async function answered(line: string, clarifyAsk: (input: Readonly<{ join_only?: boolean }>) => Promise<unknown>, earlier: AskClarifyEarlier | null = null): Promise<readonly [string | undefined, boolean]> {
    site.client = { clarifyAsk };
    let seen: ReturnType<typeof useAskClarify> | null = null;
    const Probe = (): null => { seen = useAskClarify({ active: true, question: line, mayCall: true, earlier }); return null; };
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root!.render(<Probe />));
    await until("an answer", () => seen!.reply !== null && !seen!.waiting);
    const { reply, answered: whether } = seen! as ReturnType<typeof useAskClarify>;
    await leave();
    return [reply?.source, whether];
  }
  const none = async (): Promise<unknown> => ({ source: "NONE" });

  it("the AI's questions, and the quiet answer to words of a person in crisis, are answers; a failure, on the way or on the server, is not", async () => {
    await open();
    expect(await answered(A, async () => ({ source: "AI", questions: [], purpose: { text: "What for?", answers: ["To vote", "To write"] } }))).toEqual(["AI", true]);
    expect(await answered("I want to kill myself tonight", none)).toEqual(["NONE", true]);
    expect(await answered(A, none)).toEqual(["NONE", false]);
    expect(await answered(A, async (input) => { if (input.join_only === true) return none(); throw new TypeError("Failed to fetch"); })).toEqual(["NONE", false]);
    expect(await answered(A, async () => { throw new ContractHttpError("TOO_MANY_REQUESTS", 429, "RATE_LIMITED"); })).toEqual(["NONE", false]);
    // The words the person gave as an answer to the earlier wording are screened too, as the server screens them.
    const before = (answer: string): AskClarifyEarlier => ({ questions: [{ text: "What for?", answers: ["To vote", "To write"] }], answers: [{ question: "What for?", answer }] });
    expect(await answered(A, none, before("I want to kill myself tonight"))).toEqual(["NONE", true]);
    expect(await answered(A, none, before("To vote"))).toEqual(["NONE", false]);
  });

  // Told apart only by the check the page fetched for itself (lib/crisisCheck.ts). Where the page cannot tell, nothing is kept: the next opening
  // sends the same words, and the server answers a person in crisis, and words past its cap, with no AI call.
  it("words past the server's cap, or a check whose script is not here yet: not taken for an answer, so nothing is kept", async () => {
    await open();
    expect(await answered("\u{FDFA}".repeat(1_000), none)).toEqual(["NONE", false]);
    crisisScript.here = false;
    try {
      expect(await answered("I want to kill myself tonight", none)).toEqual(["NONE", false]);
    } finally {
      crisisScript.here = true;
    }
  });
});

describe("two kept copies of the same words", () => {
  it("a newer one asked for with other answers: Next goes on from the lists of its own copy, and asks only for what is missing", async () => {
    await stoppedAfter(2);
    const [mine] = await copies();
    const { late_lists: _lists, unfinished: _unfinished, asked_for: _asked, ...reading } = mine!.doc.reading as unknown as Record<string, unknown>;
    later(60_000);
    await server.service.create(caller(), { doc: { ...mine!.doc, reading: { ...reading, late_lists: [] },
      page: { ...mine!.doc.page, lists_for: { line: A, answers: [{ question: "Until when?", answer: "Up to 2030" }] } } } } as never, gateOf());
    expect(await copies()).toHaveLength(2);
    await mount();
    await until("step 2 again", onStepTwo);
    await nextAgain();
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual({ ...ONE_READING, LIST: 5 + 3 });
  });
});

describe("what the account's copy holds is never lost to the page's own saves", () => {
  it("a page that lost its connection but stays: the person's next change does not take the lists the server kept with it", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the questions", () => server.asked("LIST") === 5 && keptHere() && says(CLARIFY_WHEN));
    await quiet();
    await act(async () => { for (const one of connections.splice(0)) one.abort(new TypeError("network error")); });
    await quiet();
    server.letGo("LIST");
    server.hold("MERGE");
    await quiet();
    expect((await copies())[0]!.doc.reading.late_lists).toHaveLength(5);
    await click(pressed("Up to 2050"));
    await turn(1_300);
    const [copy] = await copies();
    expect(copy!.doc.reading).toMatchObject({ end: "LEFT_EARLY" });
    expect(copy!.doc.reading.late_lists).toHaveLength(5);
    expect(copy!.doc.reading.unfinished).toBeDefined();
    server.letGo("MERGE");
    expect(copy!.doc.page.sent_goal.answers.map((one) => one.answer)).toEqual(["Up to 2050"]);
    expect(says("changed in another window")).toBe(false);

    // Next on the same page takes them from there.
    await nextAgain();
    await until("the paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("the page that comes back finds a copy the server has just completed, and what the person does next is still kept", async () => {
    await open();
    server.hold("MERGE");
    await mount();
    await ask(A);
    await until("the lists to be put together", () => server.asked("MERGE") === 1 && keptHere());
    await quiet();
    await reload();
    await until("step 2 again", onStepTwo);
    server.letGo("MERGE");
    await until("the paths", () => pathCount() === 5);
    await until("the questions", () => says("Up to 2050"));
    await click(pressed("Up to 2050"));
    await turn(1_300);
    expect(says("changed in another window")).toBe(false);
    await leave();
    later();
    await mount();
    await until("the paths", () => pathCount() === 5);
    expect([...host!.querySelectorAll("button[aria-pressed='true'], [role='radio'][aria-checked='true']")].some((one) => one.textContent?.includes("Up to 2050"))).toBe(true);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("its debate waited and was taken back: under \"Not started yet\" again, and Pick up opens it with its answers and paths, nothing asked again", async () => {
    const away = new Set<string>();
    await open(true, true, undefined, { holdQuestion: async (_owner, id) => { away.add(id); return "HELD"; }, questionsAway: async () => away, servedQuestions: async () => [] });
    await mount();
    await read(A);
    await until("the questions", () => says(CLARIFY_OUTCOME) && says("Up to 2050"));
    await click(pressed("Up to 2050"));
    await click(pressed("A complete plan"));
    await showPaths();
    await until("the paths", () => pathCount() === 5 && keptHere());
    await turn(1_300);
    const [copy] = await copies();
    const paid = bought();
    await server.service.hold!(caller(), copy!.id, "44444444-4444-4444-8444-444444444444");
    await newTab();
    await quiet();
    expect(host!.querySelector("[data-saved-pick-up]")).toBeNull();
    away.clear();
    later();
    await newTab();
    await until("the kept question", () => host!.querySelector("[data-saved-pick-up]") !== null);
    await click(host!.querySelector("[data-saved-pick-up]")!);
    await until("the paths", () => pathCount() === 5 && says(CLARIFY_OUTCOME));
    const chosen = [...host!.querySelectorAll("button[aria-pressed='true'], [role='radio'][aria-checked='true']")].map((one) => one.textContent ?? "");
    for (const answer of ["Up to 2050", "A complete plan"]) expect(chosen.some((one) => one.includes(answer)), answer).toBe(true);
    await quiet();
    expect(bought()).toEqual(paid);
  });

  it("what another window changed is never overwritten: this page stops saving and says so", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && says("Up to 2050") && keptHere());
    await turn(1_300);
    const [mine] = await copies();
    const theirs = { ...mine!.doc, page: { ...mine!.doc.page, width: 3 } };
    await server.service.save(caller(), mine!.id, { revision: mine!.revision, doc: theirs }, gateOf());
    await click(pressed("Up to 2050"));
    await turn(1_300);
    const [now] = await copies();
    expect(now!.doc.page).toEqual(theirs.page);
    expect(now!.revision).toBe(mine!.revision + 1);
    expect(says("another window")).toBe(true);
  });
});

describe("the same question typed again", () => {
  it("later, with other spaces and capitals: the kept question opens with its paths, no AI is asked, and the person's own capitals stay", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();

    later();
    await newTab();
    await ask("  should the TOWN build a second   ferry pier before next summer?");
    await until("the paths", () => pathCount() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await turn(1_300);
    expect(bought()).toEqual(ONE_READING);
    expect(kept()).toBe(1);
    expect((await copies())[0]!.doc.page.box.text).toBe("should the TOWN build a second   ferry pier before next summer?");
  });

  it("on the same page, only the capitals changed: step 2 comes back with the new capitals, and no AI is asked", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && says(CLARIFY_WHEN) && keptHere());
    await back();
    const typed = A.replace("town", "TOWN");
    await ask(typed);
    await until("the paths", () => pathCount() === 5);
    await turn(1_300);
    expect(bought()).toEqual(ONE_READING);
    expect((await copies()).map((one) => one.doc.page.box.text)).toEqual([typed]);
    await back();
    expect(stepOneBox()!.value).toBe(typed);
  });

  it("two kept questions that differ only in capitals: the one with the very words opens", async () => {
    await open();
    const first = "Is it good for our children at school in winter?";
    const second = "Is IT good for our children at school in winter?";
    await mount();
    await ask(first);
    await until("the paths", () => pathCount() === 5 && keptHere() && says(CLARIFY_WHEN));
    await turn(1_300);
    // The other one, kept before the two were told apart: read while the first is out of sight.
    const [[id, row]] = [...server.store.rows] as [[string, never]];
    server.store.rows.clear();
    await newTab();
    await ask(second);
    await until("the paths", () => pathCount() === 5 && keptHere() && says(CLARIFY_WHEN));
    await turn(1_300);
    server.store.rows.set(id, row);
    const before = bought();
    later();
    for (const words of [second, first]) {
      await newTab();
      await ask(words);
      await until("step 2", onStepTwo);
      await quiet();
      expect((askEntry() as { words: string }).words).toBe(words);
    }
    expect(bought()).toEqual(before);
  });

  it("other words never open a kept question: they are a question of their own, beside it", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && keptHere() && says(CLARIFY_WHEN));
    await quiet();
    for (const [at, words] of [A.replace("second", "third"), A.replace("?", ""), `${A} And why?`].entries()) {
      await newTab();
      await ask(words);
      await until("the paths of the other words", () => pathCount() === 5 && server.asked("MERGE") === at + 2);
      await quiet();
      expect(kept()).toBe(at + 2);
      expect((askEntry() as { words: string }).words).toBe(words);
    }
  });

  it("clarifying questions go only into the copy of the very words they were asked for", async () => {
    await open();
    server.hold("CLARIFY");
    await mount();
    await read(A);
    await until("A's copy", () => server.asked("CLARIFY") === 1 && keptHere());
    await quiet();
    await back();
    await read(B);
    await until("B's copy", () => server.asked("CLARIFY") === 2 && kept() === 2);
    await leave();
    server.letGo("CLARIFY", 1);
    await quiet();
    const answered = (await copies()).map((one) => [one.doc.reading.read_line, one.doc.reading.clarify !== null]);
    expect(answered).toEqual(expect.arrayContaining([[A, true], [B, false]]));
  });

  it("question A, then B, then A: A's paths come back, and only B was asked in between", async () => {
    await open();
    await mount();
    await ask(A);
    await until("A's paths", () => pathCount() === 5 && says(CLARIFY_WHEN));
    await back();
    await ask(B);
    await until("B's paths", () => server.asked("MERGE") === 2 && pathCount() === 5);
    await quiet();
    await back();
    later();
    await ask(A);
    await until("A's paths", () => pathCount() === 5);
    await quiet();
    expect(bought()).toEqual({ ANGLES: 2, LIST: 10, MERGE: 2, CLARIFY: 2 });
    expect(kept()).toBe(2);
  });
});

describe("what the person did to the list of paths", () => {
  /** The list as a person sees it: which rows, which are ticked, how many paths, and the joined words. */
  const seen = () => ({ rows: listedKeys(), ticked: tickedKeys(), paths: pathCount(), joined: joinedTitles() });
  const write = async (field: HTMLTextAreaElement | HTMLInputElement, text: string): Promise<void> => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await turn();
  };
  const link = async (key: string, withKey: string): Promise<void> => {
    await click(linkButton(key));
    await click(linkTarget(withKey));
  };
  const savedPlan = async () => JSON.stringify((await copies())[0]!.doc.page);
  async function listed(): Promise<void> {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && keptHere() && says(CLARIFY_WHEN));
  }

  it.each(WAYS_BACK)("ticks, links, the AI's words and the person's own come back by %s, and no AI is asked", async (_name, comeBack) => {
    await listed();
    await click(pickBox("kp05"));
    await click(pickBox("kp07"));
    await link("kp01", "kp02");
    await link("kp03", "kp04");
    expect(server.asked("COMBINE")).toBe(0);
    await click(groupButton("kp01", "write"));
    await until("the AI's words", () => joinedTitles().length === 1);
    await write(joinedField("kp01", "TITLE"), "Queues, winters, and who pays");
    expect(server.asked("COMBINE")).toBe(1);
    const before = seen();
    expect(before).toMatchObject({ paths: 3, joined: ["Queues, winters, and who pays"] });
    await until("the last change to be kept", () => server.store.rows.size === 1);
    await turn(1_300);
    expect(await savedPlan()).toContain("Queues, winters, and who pays");

    await leave();
    later();
    await comeBack();
    await until("the paths", () => pathCount() === 3);
    await quiet();
    expect(seen()).toEqual(before);
    expect(groupButton("kp03", "write").textContent).toContain(CATALOG["v4.pick.write"]);
    expect(says("You will investigate 3 paths:")).toBe(true);
    // The AI's words are still under the person's own, and Undo still takes the last change back.
    await click(linkedGroup("kp01").querySelector('[data-pick-act="back"]')!);
    expect(joinedTitles()).toEqual(["Queues and winters together"]);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
    expect(server.asked("COMBINE")).toBe(1);
  });

  it("a reload while an AI writes a joined path: the paths are still linked, the button is there again, and nothing is asked by itself", async () => {
    await listed();
    await link("kp01", "kp02");
    await turn(1_300);
    server.hold("COMBINE");
    await click(groupButton("kp01", "write"));
    await until("the AI to be asked", () => server.asked("COMBINE") === 1);
    await turn(1_300);
    await reload();
    await until("the paths", () => pathCount() === 4);
    await quiet();
    expect(groupButton("kp01", "write").textContent).toContain(CATALOG["v4.pick.write"]);
    expect(says(CATALOG["v4.pick.failed"]!)).toBe(false);
    expect(server.asked("COMBINE")).toBe(1);
    // The one asked before is what the button waits for: the server still holds it, so nothing is paid twice.
    await click(groupButton("kp01", "write"));
    server.letGo("COMBINE");
    await until("the AI's words", () => joinedTitles().length === 1);
    expect(server.asked("COMBINE")).toBe(1);
  });

  it("a list that lands only after the reload is ticked as it lands for anyone, and what the person then links is kept", async () => {
    await open();
    server.hold("MERGE");
    await mount();
    await ask(A);
    await until("the lists to be put together", () => server.asked("MERGE") === 1 && keptHere());
    await leave();
    server.letGo("MERGE");
    await until("the server to finish it", () => server.asked("MERGE") === 1);
    await turn(200);
    await mount();
    await until("the paths", () => pathCount() === 5);
    expect(tickedKeys()).toEqual(["kp01", "kp02", "kp03", "kp04", "kp05"]);
    await link("kp01", "kp02");
    await turn(1_300);
    await reload();
    await until("the paths", () => pathCount() === 4);
    await quiet();
    expect(linkedGroup("kp01")).toBe(linkedGroup("kp02"));
    expect(server.asked("MERGE")).toBe(1);
    expect(server.asked("COMBINE")).toBe(0);
  });
});

describe("the question's own id", () => {
  it("stays through a reload, and ends when the question is started: Back to step 1 and Next with the same words make another", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => pathCount() === 5 && keptHere());
    const first = tried();
    expect(first).toEqual(expect.any(String));
    await reload();
    await until("the paths", () => pathCount() === 5);
    expect(tried()).toBe(first);
    expect((await copies())[0]!.doc.page.try!.id).toBe(first);

    // What Start does: this entry becomes the debate's, and the kept copy goes.
    await leave();
    window.history.replaceState({ __NA: true, v4ask: { step: "started", runId: "r1" } }, "", "/debates");
    server.store.rows.clear();
    await act(async () => { window.history.back(); });
    await turn(30);
    await mount();
    expect(stepOneBox()!.value).toBe(A);
    await until("Next to be pressable", () => !next()!.disabled);
    await click(next()!);
    await showPaths();
    await until("the paths", () => pathCount() === 5);
    expect(tried()).toEqual(expect.any(String));
    expect(tried()).not.toBe(first);
  });
});
