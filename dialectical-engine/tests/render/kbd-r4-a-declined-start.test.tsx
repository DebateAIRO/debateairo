// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContractHttpError, warmCrisisCheck, type AskClarifyResponse, type StartCombineRequest, type StartCombineResponse, type StartFitRequest,
  type StartCheckEvent, type StartCheckRequest, type StartFitResponse, type StartListsEvent, type StartListsRequest,
  type StartMergeRequest, type StartMergeResponse
} from "@debateai/contract";

/*
 * Keyboard audit round 4 (2026-11-12), A2: on step 2 reached without consent in this page (here Pick up: the page restores step 2
 * and never asks), Start, then "I don't agree", shows the declined line with "Show it again". Pressing it opens the consent
 * screen again; the line (and its button) must stay until consent is given, so the screen records "Show it again" as its opener
 * and a second "I don't agree" gives focus back to it, as step 1's Next line does. The harness is v4-pick-up's, with the REAL
 * sensitive-data consent hook and screen over a stood-in consent client (a fresh mount: nothing given yet). Made-up figures.
 */
type CheckCall = { input: StartCheckRequest; onEvent: (event: StartCheckEvent) => void };
type ListsCall = { input: StartListsRequest; onEvent: (event: StartListsEvent) => void };
type MergeCall = { input: StartMergeRequest; answer: (response: StartMergeResponse) => void };
type CombineCall = { input: StartCombineRequest; answer: (response: StartCombineResponse) => void };
type FitCall = { input: StartFitRequest; answer: (response: StartFitResponse) => void };
type NetCall = { method: string; path: string; body: { revision?: number; doc?: Record<string, any> } | undefined };

const server = vi.hoisted(() => ({
  roomAnswer: (_read: number): Promise<unknown> => Promise.resolve(null),
  roomReads: 0,
  clarifyAnswer: (_line: string): Promise<unknown> => Promise.resolve({ source: "NONE" }),
  clarified: [] as string[],
  checks: [] as CheckCall[],
  lists: [] as ListsCall[],
  merges: [] as MergeCall[],
  combines: [] as CombineCall[],
  fits: [] as FitCall[],
  createDebate: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ id: "run-1" }))
}));
/** What happened, in order: the saves and the page reloads (the banner's Reload must send the latest change first). */
const order = vi.hoisted(() => [] as string[]);
const net = vi.hoisted(() => {
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const state = {
    calls: [] as NetCall[],
    list: [] as unknown[],
    reads: {} as Record<string, unknown>,
    json,
    async fetch(input: unknown, init?: RequestInit): Promise<Response> {
      const url = new URL(String(input));
      const call: NetCall = { method: (init?.method ?? "GET").toUpperCase(), path: url.pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) as NetCall["body"] : undefined };
      state.calls.push(call);
      order.push(call.method);
      const base = "/v1/account/saved-questions";
      if (call.path === base && call.method === "GET") return json(200, { questions: state.list });
      if (call.path === base && call.method === "POST") return json(201, { id: "5a1c0f3e-2b7d-4c9e-8f00-000000000a01", revision: 1 });
      const id = decodeURIComponent(call.path.slice(base.length + 1));
      if (call.method === "PUT") return json(200, { id, revision: (call.body?.revision ?? 0) + 1 });
      if (call.method === "DELETE") return new Response(null, { status: 204 });
      const read = state.reads[id];
      return read === undefined ? json(404, { error: "SAVED_QUESTION_GONE", message: "SAVED_QUESTION_GONE" }) : json(200, read);
    }
  };
  return state;
});
const router = vi.hoisted(() => ({ push: vi.fn() }));
const abortable = (signal: AbortSignal | undefined, reject: (error: unknown) => void): void => {
  signal?.addEventListener("abort", () => { reject(new DOMException("The operation was aborted.", "AbortError")); });
};
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/lib/v4/siteVersion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/siteVersion.js")>()),
  reloadPage: () => { order.push("RELOAD"); }
}));
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/api", async () => {
  const { createContractClient } = await import("@debateai/contract");
  const account = createContractClient("http://localhost/", ((input: unknown, init?: RequestInit) => net.fetch(input, init)) as typeof fetch);
  return {
    COOKIE_SESSION_MARKER: "cookie",
    createDebate: (...args: unknown[]) => server.createDebate(...args),
    contractClient: {
      readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
      readDigLinks: async () => ({ parent: null, children: [] }),
      readReadingLevel: async () => ({ reading_level: "plain" }),
      readSensitiveDataConsent: async () => ({ status: "required" }),
      giveSensitiveDataConsent: async () => ({ status: "given" }),
      saveReadingLevel: async () => ({ reading_level: "plain" }),
      getAskRoom: async () => {
        server.roomReads += 1;
        return server.roomAnswer(server.roomReads);
      },
      clarifyAsk: async (input: { question_line: string }) => {
        server.clarified.push(input.question_line);
        return server.clarifyAnswer(input.question_line);
      },
      // Intent first (Task 7): Next posts the question check; the lists wait for "Show me the paths".
      startPathCheck: (input: StartCheckRequest, onEvent: (event: StartCheckEvent) => void, signal: AbortSignal) => new Promise<void>((_resolve, reject) => {
        abortable(signal, reject);
        server.checks.push({ input, onEvent });
      }),
      startPathLists: (input: StartListsRequest, onEvent: (event: StartListsEvent) => void, signal: AbortSignal) => new Promise<void>((_resolve, reject) => {
        abortable(signal, reject);
        server.lists.push({ input, onEvent });
      }),
      startPathMerge: (input: StartMergeRequest, signal?: AbortSignal) => new Promise<StartMergeResponse>((resolve, reject) => {
        abortable(signal, reject);
        server.merges.push({ input, answer: resolve });
      }),
      startPathCombine: (input: StartCombineRequest, signal?: AbortSignal) => new Promise<StartCombineResponse>((resolve, reject) => {
        abortable(signal, reject);
        server.combines.push({ input, answer: resolve });
      }),
      startPathFit: (input: StartFitRequest, signal?: AbortSignal) => new Promise<StartFitResponse>((resolve, reject) => {
        abortable(signal, reject);
        server.fits.push({ input, answer: resolve });
      }),
      listSavedQuestions: account.listSavedQuestions,
      createSavedQuestion: account.createSavedQuestion,
      saveSavedQuestion: account.saveSavedQuestion,
      readSavedQuestion: account.readSavedQuestion,
      deleteSavedQuestion: account.deleteSavedQuestion
    }
  };
});

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import {
  combineMembersKey, pathPlanCombineMembers, pathPlanFromMenu, pathPlanReduce, pathPlanToStartPaths, type PathPlan, type PathPlanAction
} from "../../apps/ui/lib/v4/pathPlan.js";
import { boxLine, boxOf, boxPlace } from "../../apps/ui/lib/v4/questionBox.js";
import { savedDocOf } from "../../apps/ui/lib/v4/savedQuestion.js";
import type { V4StartKept, V4StartListsFor, V4StartReading } from "../../apps/ui/lib/v4/startKept.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, signedList, signedMenu } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const HOME = messages("home");
const NEW_DEBATE = messages("newDebate");
const BILLING = messages("billing");

const Q = START_FIXTURE_QUESTION;
const SAVED = "/v1/account/saved-questions";
const PICKED = "5a1c0f3e-2b7d-4c9e-8f00-000000000c07";
const SAVED_AT = "2026-10-22T09:00:00.000Z";
const AI = { source: "AI", questions: [{ text: "Until when?", answers: ["Up to 2030.", "Up to 2050."] }] } as const satisfies AskClarifyResponse;
// Intent first (Task 7): the line "Your paths are kept. Press Next to see them." is retired (a kept list shows no such line).
const READ_AGAIN = "We need to read your question again. Press Back, then Next.";
const LEFT_EARLY = "The AIs had not finished when you left. Start still works: the debate will choose its own paths.";
const NARROWED_5 = "We've updated the site: it now looks into up to 5 paths. Combine or remove paths down to 5 to start.";
const RELOAD_LINE = "Reloading this page reads your question again.";
const CRISIS = "I want to kill myself tonight.";

/** Made-up shares of today for 1..7 paths. */
const START_STEP = { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [4, 6, 8, 10, 12, 14, 16] };
const room = (over: Record<string, unknown> = {}) => ({
  room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", start_step: START_STEP, settings_version: 31, ...over
});

function reduced(plan: PathPlan, ...actions: PathPlanAction[]): PathPlan {
  return actions.reduce((held, action) => pathPlanReduce(held, action).plan, plan);
}

/** kp01 and kp02 combined by the person (a path still being written). */
function writingPlan(): PathPlan {
  return reduced(pathPlanFromMenu(NUCLEAR_MENU, 5, false), { type: "SELECT", key: "kp01" }, { type: "SELECT", key: "kp02" },
    { type: "COMBINE_SELECTED" });
}

/** Five shaped paths: the combined one written by the AI combine ("cmb.sig"), and an own path. */
function shapedPlan(own = "Fish in the Danube"): PathPlan {
  const writing = writingPlan();
  const key = writing.paths.find((path) => path.wording === "WRITING")!.key;
  return reduced(writing,
    { type: "COMBINE_WRITTEN", key, title: "Hard weeks and using less", question: "How would Romania get through its hardest weeks?", combineRef: "cmb.sig" },
    { type: "ADD_OWN", text: own, intoPathKey: null });
}

const BOX_2050 = boxPlace(boxOf(Q), { key: "Until when?", text: "Until when? Up to 2050." }, ["Until when?"]);

/** What the lists were asked for at "Show me the paths": the box's line and the answer ticked in it. */
const LISTS_FOR: V4StartListsFor = { line: boxLine(BOX_2050), answers: [{ question: "Until when?", answer: "Up to 2050." }] };

function keptOf(plan: PathPlan = shapedPlan(), over: Partial<V4StartKept> = {}): V4StartKept {
  return {
    v: 1, readLine: Q, box: BOX_2050, sentGoal: { answers: [{ question: "Until when?", answer: "Up to 2050.", other: false }], matters: "" },
    clarify: AI, check: { ref: "chk.sig" }, menu: signedMenu(NUCLEAR_MENU), lists: [], lateLists: [signedList(3)], end: "READY",
    plan, width: 5, mode: "thorough", carryOn: true, listsAsked: true, listsFor: LISTS_FOR, ...over
  };
}

function readingOf(kept: V4StartKept): V4StartReading {
  return {
    check: kept.check, menu: kept.menu, lateLists: kept.lateLists, end: kept.end, ...(kept.noneReason === undefined ? {} : { noneReason: kept.noneReason }),
    checkedLine: kept.readLine, readingLevel: "background", language: { code: "en", name: "English" }, seats: 4,
    listsAsked: kept.listsAsked !== false, listsFor: kept.listsFor ?? null
  };
}

/** The account keeps this step 2 under PICKED (its read answer, as Pick up gets it). */
function keep(kept: V4StartKept = keptOf(), state: "READY" | "NEEDS_READING" = "READY"): void {
  net.list = [{ id: PICKED, question: Q, saved_at: SAVED_AT }];
  net.reads = { [PICKED]: { id: PICKED, revision: 3, saved_at: SAVED_AT, state, doc: JSON.parse(JSON.stringify(savedDocOf({ kept, reading: readingOf(kept) }))) } };
}

/** setImmediate as Node has it, kept before any test fakes the timers (the history's moves are queued with it). */
const realImmediate = globalThis.setImmediate;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let heldRowsSeen = 0;
let watcher: MutationObserver | null = null;

beforeEach(() => {
  server.roomAnswer = () => Promise.resolve(room());
  server.roomReads = 0;
  server.clarifyAnswer = () => Promise.resolve(AI);
  server.clarified = [];
  server.checks = [];
  server.lists = [];
  server.merges = [];
  server.combines = [];
  server.fits = [];
  server.createDebate.mockReset();
  server.createDebate.mockImplementation(async () => ({ id: "run-1" }));
  net.calls = [];
  net.list = [];
  net.reads = {};
  order.length = 0;
  router.push.mockReset();
  heldRowsSeen = 0;
  window.history.replaceState({ __NA: true, tree: [1] }, "", "/debates");
});
afterEach(async () => {
  watcher?.disconnect();
  watcher = null;
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => { for (let tick = 0; tick < 10; tick += 1) await Promise.resolve(); });
  }
}

async function mount(): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  watcher?.disconnect();
  watcher = new MutationObserver(() => { heldRowsSeen += host?.querySelectorAll(".a4AskHeldRow").length ?? 0; });
  watcher.observe(host, { childList: true, subtree: true });
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={BILLING} locale="en"
      crisisCountryHint={null} initialQuestion="" initialLevel="plain" />
  ));
  await settle();
  return host;
}

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await settle();
}

async function press(target: Element): Promise<void> {
  await click(target);
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  await settle();
}

async function wait(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await settle();
}

async function browserBack(): Promise<void> {
  let moved = false;
  const onMove = (): void => { moved = true; };
  window.addEventListener("popstate", onMove);
  try {
    await act(async () => {
      window.history.back();
      for (let turn = 0; turn < 20 && !moved; turn += 1) await new Promise((done) => realImmediate(done));
    });
  } finally {
    window.removeEventListener("popstate", onMove);
  }
  expect(moved, "the tab did not move back").toBe(true);
  await settle();
}

const buttonNamed = (name: string, within: ParentNode = document): HTMLButtonElement | undefined =>
  [...within.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);
const startButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
const stepOneBox = (): HTMLTextAreaElement => host!.querySelector<HTMLTextAreaElement>(".a4AskQuestion textarea")!;
const box = (): HTMLTextAreaElement => host!.querySelector<HTMLTextAreaElement>(".a4AskCard textarea")!;
const onStepTwo = (): boolean => host!.querySelector(".a4AskReadTitle") !== null;
const rows = (): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>(".a4StartList .a4StartRow")];
const textCount = (text: string): number => (host!.textContent ?? "").split(text).length - 1;
const lane = (call = -1): Record<string, unknown> | undefined => server.createDebate.mock.calls.at(call)![8] as Record<string, unknown> | undefined;
const accountCalls = (): NetCall[] => net.calls.filter((call) => call.path.startsWith(SAVED));
const callNames = (calls: readonly NetCall[]): string[] => calls.map((call) => `${call.method} ${call.path}`);
const pickUp = (): HTMLButtonElement => buttonNamed("Pick up", host!.querySelector(".a4NotStarted")!)!;
function noAiCall(): void {
  expect(server.clarified).toEqual([]);
  expect(server.checks).toEqual([]);
  expect(server.lists).toEqual([]);
  expect(server.merges).toEqual([]);
  expect(server.combines).toEqual([]);
  expect(server.fits).toEqual([]);
}

async function removePath(n: number): Promise<void> {
  await click(rows()[n - 1]!.querySelector(".a4StartRowMore")!);
  const remove = [...host!.querySelectorAll('[role="menuitem"]')].find((one) => one.textContent?.trim() === "Remove");
  await click(remove!);
}

/** The page opened, then Pick up pressed on the one saved question. */
async function pickedUp(): Promise<void> {
  await mount();
  expect(host!.querySelector(".a4NotStarted")).not.toBeNull();
  await click(pickUp());
}

const SHOW_AGAIN = CATALOG["v4.ask.consentShowAgain"]!;
const DECLINE = HOME["home.sensitiveConsent.decline"]!;
const consentScreen = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-dialog="sensitive-data-consent"]');
const declineButton = (): HTMLButtonElement => consentScreen()!.querySelector<HTMLButtonElement>('[data-part="decline"]')!;
const showAgain = (): HTMLButtonElement | undefined => host!.querySelector(".a4AskDeclined") === null ? undefined
  : buttonNamed(SHOW_AGAIN, host!.querySelector(".a4AskDeclined")!);

describe("A2: step 2's declined line stays until consent is given", () => {
  it("after Pick up: Start, I don't agree, Show it again, I don't agree: focus is back on Show it again", async () => {
    expect(DECLINE).toBeTruthy();
    keep();
    await pickedUp();
    expect(onStepTwo()).toBe(true);
    startButton().focus();
    await press(startButton());
    expect(consentScreen(), "Start asks for consent (none given in this page)").not.toBeNull();
    await press(declineButton());
    expect(consentScreen()).toBeNull();
    const again = showAgain();
    expect(again, "the declined line with Show it again").toBeDefined();
    again!.focus();
    await press(again!);
    expect(consentScreen(), "Show it again opens the screen").not.toBeNull();
    expect(showAgain(), "the line stays while the screen is up").toBeDefined();
    await press(declineButton());
    expect(consentScreen()).toBeNull();
    expect(showAgain()).toBeDefined();
    expect(document.activeElement, "focus goes back to Show it again").toBe(showAgain());
    expect(server.createDebate).not.toHaveBeenCalled();
  });

  it("once consent is given at Show it again, the line goes and the press goes on", async () => {
    keep();
    await pickedUp();
    await press(startButton());
    await press(declineButton());
    await press(showAgain()!);
    await press(consentScreen()!.querySelector<HTMLButtonElement>('[data-part="agree"]')!);
    expect(consentScreen()).toBeNull();
    expect(host!.querySelector(".a4AskDeclined")).toBeNull();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
  });
});

/*
 * Part 3 (the owner's sentence (g)) and its review (SHOULD 1): whenever the reading step ran for the held ask, its hand-over carries the
 * reading's check (and the chosen paths when there was a list), the reading was counted, and the notice says only that the debate has not
 * started yet. Step 1's "Just answer it" (no reading) keeps the body that names the quota: v4-one-company-ask.test.tsx.
 */
describe("the one-company notice after the reading step", () => {
  const HELD = () => new ContractHttpError("UNPROCESSABLE", 409, "ASK_ONE_COMPANY_NOTICE_REQUIRED", "ASK_ONE_COMPANY_NOTICE_REQUIRED");
  const EMPTY = (): PathPlan => ({ ...pathPlanFromMenu(NUCLEAR_MENU, 5, false), paths: [], more: [], cards: [], suggestions: [], seenPathRefs: [] });
  const agree = (): HTMLButtonElement => consentScreen()!.querySelector<HTMLButtonElement>('[data-part="agree"]')!;
  function saysAtStart(): void {
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    const notice = host!.querySelector<HTMLElement>("[data-one-company-notice='ask']");
    expect(notice).not.toBeNull();
    expect(notice!.textContent).toContain(CATALOG["v4.oneCompany.ask.bodyAtStart"]);
    expect(notice!.textContent).not.toContain(CATALOG["v4.oneCompany.ask.body"]);
    expect(notice!.textContent).not.toMatch(/quota/u);
  }

  it("Start after a path list: its ask carried the check and the chosen paths", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    keep();
    await pickedUp();
    await press(startButton());
    await press(agree());
    expect(lane()?.startCheck).toEqual({ ref: "chk.sig" });
    expect(lane()?.startPaths).toBeDefined();
    saysAtStart();
  });

  it("Start after a reading the person left early (no list): its ask carried the check alone", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    keep(keptOf(EMPTY(), { menu: null, end: "LEFT_EARLY", lateLists: [] }));
    await pickedUp();
    expect(rows()).toEqual([]);
    await press(startButton());
    await press(agree());
    expect(lane()?.startCheck).toEqual({ ref: "chk.sig" });
    expect(lane()?.startPaths).toBeUndefined();
    saysAtStart();
  });

  it("Start after a reading that gave no list (too slow): its ask carried the check alone", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    keep(keptOf(EMPTY(), { menu: null, end: "NONE", noneReason: "DEADLINE", lateLists: [] }));
    await pickedUp();
    expect(rows()).toEqual([]);
    await press(startButton());
    await press(agree());
    expect(lane()?.startCheck).toEqual({ ref: "chk.sig" });
    expect(lane()?.startPaths).toBeUndefined();
    saysAtStart();
  });

  it("step 2's \"Just answer it\" after the reading: its ask carried the check and the AIs' paths", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    // The menu's paths as the AIs put them (the link hides once the person changes the paths).
    keep(keptOf(pathPlanFromMenu(NUCLEAR_MENU, 5, false)));
    await pickedUp();
    const just = host!.querySelector<HTMLButtonElement>(".a4StartBarJust");
    expect(just).not.toBeNull();
    await press(just!);
    await press(agree());
    expect(lane()?.startCheck).toEqual({ ref: "chk.sig" });
    expect(lane()?.startPaths).toMatchObject({ chosen_by: "AIS" });
    saysAtStart();
  });
});

/*
 * A Start the server refuses because the AIs are busy: once the reading step ran for this ask, the reading was counted, so the page says that
 * the debate has not started and nothing about the quota. A first ask (step 1's "Just answer it") keeps the line that names the quota:
 * v4-ask-next.test.tsx.
 */
describe("the busy AIs' refusal after the reading step", () => {
  const BUSY = (code: string) => new ContractHttpError("UNPROCESSABLE", 422, `${code}: ${code}`, code);
  const EMPTY = (): PathPlan => ({ ...pathPlanFromMenu(NUCLEAR_MENU, 5, false), paths: [], more: [], cards: [], suggestions: [], seenPathRefs: [] });
  const agree = (): HTMLButtonElement => consentScreen()!.querySelector<HTMLButtonElement>('[data-part="agree"]')!;
  const refusals = (): string[] => [...host!.querySelectorAll(".a4AskRefusal")].map((line) => line.textContent ?? "");
  const AT_START = "The AIs we need are busy right now. Your debate has not started. Please try again in a few minutes.";

  it.each(["ASK_PLAN_TIER_MODEL_UNAVAILABLE", "ASK_MODEL_CANDIDATE_UNAVAILABLE"])("Start after a path list (%s): the debate has not started, and no word of the quota", async (code) => {
    server.createDebate.mockRejectedValueOnce(BUSY(code));
    keep();
    await pickedUp();
    await press(startButton());
    await press(agree());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(lane()?.startPaths).toBeDefined();
    expect(refusals()).toEqual([AT_START]);
  });

  it.each([
    ["left early", { menu: null, end: "LEFT_EARLY", lateLists: [] }],
    ["too slow", { menu: null, end: "NONE", noneReason: "DEADLINE", lateLists: [] }]
  ] as const)("Start after a reading with no list (%s): the same", async (_name, reading) => {
    server.createDebate.mockRejectedValueOnce(BUSY("ASK_PLAN_TIER_MODEL_UNAVAILABLE"));
    keep(keptOf(EMPTY(), reading));
    await pickedUp();
    await press(startButton());
    await press(agree());
    expect(lane()?.startCheck).toEqual({ ref: "chk.sig" });
    expect(lane()?.startPaths).toBeUndefined();
    expect(refusals()).toEqual([AT_START]);
  });

  it("\"Start with one company\" after a path list, refused because the AIs are busy by then: the same", async () => {
    server.createDebate.mockRejectedValueOnce(new ContractHttpError("UNPROCESSABLE", 409, "ASK_ONE_COMPANY_NOTICE_REQUIRED", "ASK_ONE_COMPANY_NOTICE_REQUIRED"));
    server.createDebate.mockRejectedValueOnce(BUSY("ASK_PLAN_TIER_MODEL_UNAVAILABLE"));
    keep();
    await pickedUp();
    await press(startButton());
    await press(agree());
    await press(host!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(refusals()).toEqual([AT_START]);
  });
});

/*
 * Step 1's "Just answer it" pressed after the reading step ran for the same words (Back from step 2): the reading was counted all the same, so
 * neither the busy AIs' refusal nor the one-company notice names the quota, and what is sent stays step 1's ask, with no check and no paths.
 * Other words start another question, for which nothing was read: a first ask's lines.
 */
describe("step 1's \"Just answer it\" after the reading step", () => {
  const BUSY = () => new ContractHttpError("UNPROCESSABLE", 422, "ASK_PLAN_TIER_MODEL_UNAVAILABLE: x", "ASK_PLAN_TIER_MODEL_UNAVAILABLE");
  const HELD = () => new ContractHttpError("UNPROCESSABLE", 409, "ASK_ONE_COMPANY_NOTICE_REQUIRED", "ASK_ONE_COMPANY_NOTICE_REQUIRED");
  const justOne = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4AskJust")!;
  const refusals = (): string[] => [...host!.querySelectorAll(".a4AskRefusal")].map((line) => line.textContent ?? "");
  const noticeText = (): string | null => host!.querySelector("[data-one-company-notice='ask'] [role='alert']")?.textContent ?? null;
  async function agreeIfAsked(): Promise<void> {
    const agree = consentScreen()?.querySelector<HTMLButtonElement>('[data-part="agree"]');
    if (agree != null) await press(agree);
  }
  async function typeQuestion(words: string): Promise<void> {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(stepOneBox(), words);
      stepOneBox().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  }
  async function justAnswer(): Promise<void> {
    expect(onStepTwo()).toBe(false);
    await press(justOne());
    await agreeIfAsked();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(lane()?.startCheck).toBeUndefined();
    expect(lane()?.startPaths).toBeUndefined();
  }
  /** Typed words, then Next: step 2 is open and its question check was asked for (the reading's first call; the lists wait for "Show me the paths"). */
  async function nextWith(words: string): Promise<void> {
    await mount();
    await typeQuestion(words);
    await click(host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!);
    await agreeIfAsked();
    expect(onStepTwo()).toBe(true);
    expect(server.checks).toHaveLength(1);
    expect(server.lists).toEqual([]);
  }
  const first = { busy: [CATALOG["v4.askError.aisBusy"]], held: `${CATALOG["v4.oneCompany.ask.title"]}${CATALOG["v4.oneCompany.ask.body"]}` };
  const after = { busy: [CATALOG["v4.askError.aisBusyAtStart"]], held: `${CATALOG["v4.oneCompany.ask.title"]}${CATALOG["v4.oneCompany.ask.bodyAtStart"]}` };

  it("a path list, Back, the same words, the AIs busy: the debate has not started, and no word of the quota", async () => {
    server.createDebate.mockRejectedValueOnce(BUSY());
    keep();
    await pickedUp();
    await browserBack();
    await justAnswer();
    expect(refusals()).toEqual(after.busy);
  });

  it("a path list, Back, the same words, one company: the notice's short form, kept through a busy refusal of its own Start", async () => {
    server.createDebate.mockRejectedValueOnce(HELD());
    server.createDebate.mockRejectedValueOnce(BUSY());
    keep();
    await pickedUp();
    await browserBack();
    await justAnswer();
    expect(noticeText()).toBe(after.held);
    await press(host!.querySelector<HTMLButtonElement>("[data-one-company-start]")!);
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(refusals()).toEqual(after.busy);
  });

  it.each([["busy", BUSY], ["held", HELD]] as const)("Next, then Back before the reading's check came, the same words (%s): the same, its first calls were already made", async (kind, refusal) => {
    server.createDebate.mockRejectedValueOnce(refusal());
    await nextWith(Q);
    await browserBack();
    await justAnswer();
    expect(lane(), "what is sent is a plain step-1 ask").toBeUndefined();
    if (kind === "busy") expect(refusals()).toEqual(after.busy);
    else expect(noticeText()).toBe(after.held);
  });

  it.each([["busy", BUSY], ["held", HELD]] as const)("\"Show me the paths\", then Back while the lists are still being written, the same words (%s): the same, and no late list is sent with it", async (kind, refusal) => {
    server.createDebate.mockRejectedValueOnce(refusal());
    await nextWith(Q);
    await act(async () => {
      server.checks[0]!.onEvent({ event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } });
      server.checks[0]!.onEvent({ event: "end", data: { reason: "DONE" } });
    });
    await settle();
    await click(buttonNamed(CATALOG["v4.read.showPaths"]!, host!)!);
    expect(server.lists, "the lists are being written").toHaveLength(1);
    await browserBack();
    await justAnswer();
    // The question was read, so the account keeps it and the ask names that copy; nothing of the lists goes with it.
    expect(Object.keys(lane() ?? {})).toEqual(["savedQuestionId"]);
    if (kind === "busy") expect(refusals()).toEqual(after.busy);
    else expect(noticeText()).toBe(after.held);
  });

  it.each([["busy", BUSY], ["held", HELD]] as const)("other words after Back (%s): a first ask, whose lines name the quota as before", async (kind, refusal) => {
    server.createDebate.mockRejectedValueOnce(refusal());
    keep();
    await pickedUp();
    await browserBack();
    await typeQuestion("Should Harbour Town light the pier at night?");
    await justAnswer();
    if (kind === "busy") expect(refusals()).toEqual(first.busy);
    else expect(noticeText()).toBe(first.held);
  });

  it.each([["busy", BUSY], ["held", HELD]] as const)("step 2's Start after a reading that ended before its check (%s): the short lines there too", async (kind, refusal) => {
    server.createDebate.mockRejectedValueOnce(refusal());
    await nextWith(Q);
    await act(async () => { server.checks[0]!.onEvent({ event: "none", data: { reason: "CHECK_UNAVAILABLE" } }); });
    await settle();
    await press(startButton());
    await agreeIfAsked();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(lane()?.startCheck).toBeUndefined();
    if (kind === "busy") expect(refusals()).toEqual(after.busy);
    else expect(noticeText()).toBe(after.held);
  });
});
