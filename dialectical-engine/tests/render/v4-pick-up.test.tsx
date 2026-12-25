// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ContractHttpError, warmCrisisCheck, type AskClarifyResponse, type AskRequest, type StartCheckEvent, type StartCheckRequest, type StartCombineRequest, type StartCombineResponse, type StartFitRequest,
  type StartFitResponse, type StartListsEvent, type StartListsRequest, type StartMergeRequest, type StartMergeResponse
} from "@debateai/contract";

/*
 * V4 start step, Task 76f (saved-questions spec 2026-11-04 §3.5, §3.10, §3.11; owner card "Where shown"; answers Q8 and S1 A;
 * read-f23): Pick up, and a reload on step 2, open step 2 exactly as the account kept it, with no AI call and nothing counted:
 * one read of the saved question and the room read fresh. The page's restore is Task 76e's; the seeded questions are drawn at
 * once (no held rows). Start then sends what was kept byte for byte and names the saved question. The page, its hooks, the card
 * and the bar are the real ones; the saved-question calls are the real contract client's over a fetch stand-in; the AI calls,
 * the session, the consent and the header are stood in. Every figure and text is made up.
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
/** What happened, in order: the saves and the full load of a new version (which must come after the latest change is saved). */
const order = vi.hoisted(() => [] as string[]);
const net = vi.hoisted(() => {
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const state = {
    calls: [] as NetCall[],
    list: [] as unknown[],
    reads: {} as Record<string, unknown>,
    /** The account answers no save. */
    refusePuts: false,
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
      if (call.method === "PUT" && state.refusePuts) return json(503, { error: "UNAVAILABLE", message: "UNAVAILABLE" });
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
/** What the session read said: signed in, unless a test opens the page with nobody signed in. */
const gate = vi.hoisted(() => ({ session: "IN" as "IN" | "OUT", refused: false }));
vi.mock("@/components/v4/V4AskGate", () => ({
  V4AskGate: ({ children }: { children: (session: "IN" | "OUT", refused: boolean) => ReactNode }) => children(gate.session, gate.refused)
}));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/lib/v4/startUndo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/lib/v4/startUndo.js")>()), START_UNDO_MS: 0
}));
vi.mock("@/lib/api", async () => {
  const { createContractClient } = await import("@debateai/contract");
  const account = createContractClient("http://localhost/", ((input: unknown, init?: RequestInit) => net.fetch(input, init)) as typeof fetch);
  return {
    heldSessionCookie: () => null,
    holdsNoSession: () => false,
    COOKIE_SESSION_MARKER: "cookie",
    createDebate: (...args: unknown[]) => server.createDebate(...args),
    contractClient: {
      readSession: async () => ({ asker_id: "maria" }), readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
      readDigLinks: async () => ({ parent: null, children: [] }),
      readReadingLevel: async () => ({ reading_level: "plain" }),
      saveReadingLevel: async () => ({ reading_level: "plain" }),
      getAskRoom: async () => {
        server.roomReads += 1;
        return server.roomAnswer(server.roomReads);
      },
      clarifyAsk: async (input: { question_line: string }) => {
        server.clarified.push(input.question_line);
        return server.clarifyAnswer(input.question_line);
      },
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
import { createDebate as sendDebate } from "../../apps/ui/lib/askApi.js";
import { heldSessionCookie } from "../../apps/ui/lib/contractClient.js";
import { pageLoaded } from "../../apps/ui/lib/pageAccount.js";
import { hostSignInAgain, readSignInAgain, signInAgainPageOpened } from "../../apps/ui/lib/signInAgain.js";
import {
  combineMembersKey, pathPlanCombineMembers, pathPlanFromMenu, pathPlanMembersKey, pathPlanReduce, pathPlanToStartPaths, type PathPlan, type PathPlanAction
} from "../../apps/ui/lib/v4/pathPlan.js";
import { freshTab, stateAsRead, tabLeftOn } from "../support/v4-tab-kept.js";
import { boxOf, boxPlace } from "../../apps/ui/lib/v4/questionBox.js";
import { savedDocOf } from "../../apps/ui/lib/v4/savedQuestion.js";
import type { V4StartKept, V4StartReading } from "../../apps/ui/lib/v4/startKept.js";
import { LOADED_FOR_KEY, WAITING_LOOK_MS, watchForNewVersion } from "../../apps/ui/lib/v3/newVersionLoad.js";
import { announceNewerVersion } from "../../apps/ui/lib/v3/releaseWatch.js";
import { NEW_CODE, websiteServing } from "../support/new-version.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION, signedList, signedMenu } from "../support/v4-start-menu.js";
import { joinedTitles, linkButton, linkTarget, listedKeys, pathCount, pickBox, rowTexts, tickedKeys } from "../support/v4-path-picker-dom.js";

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
// Intent first (Task 7): the old line "Your paths are kept. Press Next to see them." is retired; a reading checked with no list
// asked yet says this one instead, and a reading with its list says nothing.
const RETIRED_KEPT_LINE = "Your paths are kept. Press Next to see them.";
const KEPT_SHOW_LINE = "Your question is kept. Press Next, then Show me the paths.";
const SHOW = "Show me the paths";
const READ_AGAIN = "We need to read your question again. Press Back, then Next.";
const LEFT_EARLY = "The AIs had not finished when you left. Start still works: the debate will choose its own paths.";
const NARROWED_5 = "We've updated the site: it now looks into up to 5 paths. Untick paths or link some together until 5 are left.";
/** The try a kept question is opened under, beside its words in this tab's entry. */
const TRY = { id: expect.stringMatching(/^[0-9a-f-]{36}$/u) as string, at: expect.any(Number) as number };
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

function keptOf(plan: PathPlan = shapedPlan(), over: Partial<V4StartKept> = {}): V4StartKept {
  return {
    v: 1, readLine: Q, box: BOX_2050, sentGoal: { answers: [{ question: "Until when?", answer: "Up to 2050.", other: false }], matters: "" },
    clarify: AI, check: { ref: "chk.sig" }, menu: signedMenu(NUCLEAR_MENU), lists: [], lateLists: [signedList(3)], end: "READY",
    plan, width: 5, mode: "thorough", carryOn: true, ...over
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
  freshTab();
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
  net.refusePuts = false;
  gate.session = "IN";
  gate.refused = false;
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

async function mount(pickUpId: string | null = null): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  watcher?.disconnect();
  watcher = new MutationObserver(() => { heldRowsSeen += host?.querySelectorAll(".a4AskHeldRow").length ?? 0; });
  watcher.observe(host, { childList: true, subtree: true });
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={BILLING} locale="en"
      crisisCountryHint={null} initialQuestion="" initialLevel="plain" pickUpId={pickUpId} />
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

/** Untick a path, or tick it again. */
async function toggle(key: string): Promise<void> {
  await click(pickBox(key));
}

/** Link two paths as a person does: "Link" on the first, then the path it goes with. */
async function link(key: string, withKey: string): Promise<void> {
  await click(linkButton(key));
  await click(linkTarget(withKey));
}

/** The page opened, then Pick up pressed on the one saved question. */
async function pickedUp(): Promise<void> {
  await mount();
  expect(host!.querySelector(".a4NotStarted")).not.toBeNull();
  await click(pickUp());
}

describe("Pick up: no AI call (owner card 'Where shown'; read-f23)", () => {
  it("one GET by id and the room read; no clarify, lists, merge, combine or fit; the router's keys survive; no held row; focus on step 2's heading", async () => {
    keep();
    await mount();
    const roomReads = server.roomReads;
    const before = net.calls.length;
    await click(pickUp());
    expect(onStepTwo()).toBe(true);
    expect(callNames(net.calls.slice(before))).toEqual([`GET ${SAVED}/${PICKED}`]);
    expect(server.roomReads).toBeGreaterThan(roomReads);
    noAiCall();
    expect(heldRowsSeen).toBe(0);
    expect(host!.querySelector(".a4AskHeldRow")).toBeNull();
    expect(stateAsRead()).toEqual({ __NA: true, tree: [1], v4ask: { step: "read", words: Q, savedId: PICKED, tried: TRY } });
    expect(window.location.search).toBe("?step=2");
    expect(document.activeElement).toBe(host!.querySelector(".a4ReadAskedTitle"));
    // S1 A: while the account keeps the question, the card has no "Reloading this page reads your question again." line.
    expect(textCount(RELOAD_LINE)).toBe(0);
  });

  it("step 2 as left: the box, five paths with the linked and the own one, the answer picked, Thorough, the carry-on tick", async () => {
    keep();
    await pickedUp();
    expect(box().value.endsWith("Until when? Up to 2050.")).toBe(true);
    expect(pathCount()).toBe(5);
    expect(joinedTitles()).toEqual(["Hard weeks and using less"]);
    expect(rowTexts().filter((text) => text.includes("Fish in the Danube") && text.includes("added by you"))).toHaveLength(1);
    expect(buttonNamed("Up to 2050.", host!)!.getAttribute("aria-pressed")).toBe("true");
    expect(buttonNamed("Up to 2030.", host!)!.getAttribute("aria-pressed")).toBe("false");
    expect(host!.querySelector(".pk-said")!.textContent).toContain("You will investigate 5 paths:");
    expect(host!.querySelector(".a4AskMode button[aria-pressed='true']")?.textContent).toBe("Thorough");
    expect(host!.querySelector<HTMLInputElement>(".a4StartBarCarryOn input")!.checked).toBe(true);
  });

  it("a kept reading with its sentence (Design Document v2, 16b): the card says the question back, the kept answer drawn as the person's choice, no AI call", async () => {
    const restated = { ...AI, restatement: { parts: [
      { text: "You want to know how Romania keeps its power on " },
      { about: 0, phrases: ["up to 2030", "up to 2050"], assumed: 0 },
      { text: "." }
    ] } } as const satisfies AskClarifyResponse;
    keep(keptOf(shapedPlan(), { clarify: restated }));
    await pickedUp();
    noAiCall();
    // The person's question heads the step and takes the focus; the card's title is the second heading.
    expect(document.activeElement).toBe(host!.querySelector("h1.a4ReadAskedTitle"));
    expect(host!.querySelector("h2.a4AskReadTitle")?.textContent).toBe(CATALOG["v4.read.title"]);
    // The sentence is on screen where the box was, and its one stretch shows the answer the account kept, as her choice.
    expect(host!.querySelector(".a4AskCard textarea")).toBeNull();
    const stretches = [...host!.querySelectorAll<HTMLAnchorElement>(".a4ReadSentence a.a4ReadSlot")];
    expect(stretches.map((stretch) => stretch.className)).toEqual(["ap-ch a4ReadSlot a4ReadSlot--chosen"]);
    expect(stretches[0]!.textContent).toBe("your choice: up to 2050");
    expect(buttonNamed("Up to 2050.", host!)!.getAttribute("aria-pressed")).toBe("true");
    expect(host!.querySelector(".a4ChipAssumed")).toBeNull();
    expect(pathCount()).toBe(5);
  });

  it("Start after Pick up sends the stored start_check and start_paths byte for byte, and the saved question's id; the page itself deletes nothing", async () => {
    const kept = keptOf();
    keep(kept);
    await pickedUp();
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(server.createDebate.mock.calls[0]![0]).toBe(`${Q}\n\nUntil when? Up to 2050.`);
    const sent = lane()!;
    expect(JSON.stringify(sent.startCheck)).toBe(JSON.stringify({ ref: "chk.sig" }));
    const expected = { source: "MENU", menu: signedMenu(NUCLEAR_MENU), paths: [...pathPlanToStartPaths(kept.plan)], width: kept.plan.width,
      chosen_by: "PERSON", late_lists: [signedList(3)] };
    expect(JSON.stringify(sent.startPaths)).toBe(JSON.stringify(expected));
    expect(sent.savedQuestionId).toBe(PICKED);
    expect(sent.carryOnToReport).toBe(true);
    noAiCall();
    // The server removes the kept question, once the debate can go back in line no more.
    expect(callNames(accountCalls().filter((call) => call.method === "DELETE"))).toEqual([]);
  });

  // Task 76m (spec §3.2: "the combined questions already written, so that Undo and combine again stays free"): a combine the
  // person undid before the save is in neither the plan nor its Undo steps; the saved page keeps its AI words beside them.
  it("a joined path undone before the save: linking the same paths again takes its kept AI words at once, and Start sends them", async () => {
    const plan = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
    const linked = reduced(plan, { type: "LINK", key: "kp01", withKey: "kp02" });
    const members = combineMembersKey(pathPlanCombineMembers(linked.paths.find((path) => path.linked !== undefined)!));
    keep(keptOf(plan, { written: [{ members, title: "Hard weeks, two ways", question: "How would Romania get through its two hardest weeks?",
      combineRef: "cmb2.sig" }] }));
    await pickedUp();
    expect(joinedTitles()).toEqual([]);
    await link("kp01", "kp02");
    expect(joinedTitles()).toEqual(["Hard weeks, two ways"]);
    noAiCall();
    await press(startButton());
    const paths = (lane()!.startPaths as { paths: Array<{ combine_ref?: string; question?: string }> }).paths;
    expect(paths.filter((path) => path.combine_ref === "cmb2.sig")).toEqual([
      expect.objectContaining({ question: "How would Romania get through its two hardest weeks?" })]);
    noAiCall();
  });

  it("a path still being written when the person left has no words yet: the button is there again, no failure is told, and no combine request is sent", async () => {
    const writing = writingPlan();
    keep(keptOf(writing));
    await pickedUp();
    expect(pathCount()).toBe(writing.paths.length);
    expect(document.querySelectorAll('[data-pick-act="write"]')).toHaveLength(1);
    expect(host!.textContent).not.toContain(CATALOG["v4.pick.failed"]);
    await settle();
    expect(server.combines).toEqual([]);
  });

  it("a path still being written when the person left, whose words are kept: they are there, with nothing to ask", async () => {
    const writing = writingPlan();
    const members = pathPlanMembersKey(writing.paths.find((path) => path.wording === "WRITING")!);
    keep(keptOf(writing, { written: [{ members, title: "Hard weeks, two ways", question: "How would Romania get through them?", combineRef: "cmb2.sig" }] }));
    await pickedUp();
    expect(joinedTitles()).toEqual(["Hard weeks, two ways"]);
    expect(document.querySelectorAll('[data-pick-act="write"]')).toHaveLength(0);
    await settle();
    expect(server.combines).toEqual([]);
  });
});

describe("what Pick up can meet (spec §3.5, §3.10)", () => {
  it("NEEDS_READING: the same step 2, 'We need to read your question again. Press Back, then Next.' and Start greyed", async () => {
    keep(keptOf(), "NEEDS_READING");
    await pickedUp();
    expect(onStepTwo()).toBe(true);
    expect(pathCount()).toBe(5);
    expect(textCount(READ_AGAIN)).toBeGreaterThanOrEqual(1);
    expect(startButton().disabled).toBe(true);
    noAiCall();
  });

  it("LEFT_EARLY: the answers, no rows, its own line, and Start works", async () => {
    const empty: PathPlan = { ...pathPlanFromMenu(NUCLEAR_MENU, 5, false), paths: [], more: [], cards: [], suggestions: [], seenPathRefs: [] };
    keep(keptOf(empty, { menu: null, end: "LEFT_EARLY", lateLists: [] }));
    await pickedUp();
    expect(onStepTwo()).toBe(true);
    expect(listedKeys()).toEqual([]);
    expect(buttonNamed("Up to 2050.", host!)!.getAttribute("aria-pressed")).toBe("true");
    expect(textCount(LEFT_EARLY)).toBe(1);
    expect(startButton().disabled).toBe(false);
    noAiCall();
  });

  it("the fresh room's widths [3,5] with seven kept paths: the narrowed line, Start greyed until two are removed (answer Q8)", async () => {
    server.roomAnswer = () => Promise.resolve(room({ start_step: { lists: "ON", widths: { options: [3, 5], default: 5 }, share_by_paths: [4, 6, 8, 10, 12] } }));
    const seven = pathPlanFromMenu(NUCLEAR_MENU, 7, false);
    keep(keptOf(seven, { width: 7 }));
    await pickedUp();
    expect(pathCount()).toBe(7);
    expect(textCount(NARROWED_5)).toBe(1);
    expect(startButton().disabled).toBe(true);
    await toggle("kp07");
    expect(startButton().disabled).toBe(true);
    await toggle("kp06");
    expect(textCount(NARROWED_5)).toBe(0);
    expect(startButton().disabled).toBe(false);
  });

  it("GONE: the list is read again (and no longer holds it); a document the page cannot read: step 1 with its title", async () => {
    net.list = [{ id: PICKED, question: Q, saved_at: SAVED_AT }];
    await mount();
    const listReads = (): number => accountCalls().filter((call) => call.method === "GET" && call.path === SAVED).length;
    const before = listReads();
    net.list = [];
    await click(pickUp());
    expect(onStepTwo()).toBe(false);
    expect(listReads()).toBe(before + 1);
    expect(host!.querySelector(".a4NotStarted")).toBeNull();
    keep();
    net.reads = { [PICKED]: { ...(net.reads[PICKED] as Record<string, unknown>), doc: { v: 2, reading: {}, page: {} } } };
    await act(async () => root?.unmount());
    host?.remove();
    await mount();
    await click(pickUp());
    expect(onStepTwo()).toBe(false);
    expect(stepOneBox().value).toBe(Q);
    noAiCall();
  });

  // Review (wave 16, Task 76e's open point 4): the restore's fresh room read failing must not take the card away. Before the
  // fix, useAskRoom's failed read blanked the room, the start card went, and Start sent the line alone (no paths, no id).
  it("a fresh room read that fails at Pick up keeps the card: the rows stay, and Start sends the kept paths and the id", async () => {
    keep();
    await mount();
    const reads = server.roomReads;
    server.roomAnswer = () => Promise.reject(new Error("SERVER_FAILURE"));
    await click(pickUp());
    expect(server.roomReads).toBeGreaterThan(reads);
    expect(onStepTwo()).toBe(true);
    expect(pathCount()).toBe(5);
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    const sent = lane()!;
    expect((sent.startPaths as { paths: unknown[] }).paths).toHaveLength(5);
    expect(sent.savedQuestionId).toBe(PICKED);
    noAiCall();
  });

  /** Four ticked paths of the five kept: the joined one, two of the AIs' and the person's own. What Start must send of them, and which. */
  async function fourTicked(): Promise<Readonly<{ paths: unknown[]; ticked: string[] }>> {
    const kept = keptOf();
    keep(kept);
    await pickedUp();
    await toggle("kp05");
    expect(pathCount()).toBe(4);
    const paths = [...pathPlanToStartPaths(reduced(kept.plan, { type: "UNTICK", key: "kp05" }))];
    expect(paths).toHaveLength(4);
    expect(JSON.stringify(paths)).toContain("Fish in the Danube");
    return { paths, ticked: tickedKeys() };
  }

  /** The depth changes on step 2's bar; the level on step 1, and Next with the same words brings step 2 back as it was. */
  const CHANGES = {
    "the depth": async (): Promise<Record<string, unknown>> => {
      await click(buttonNamed("Quick look", host!.querySelector(".a4AskMode")!)!);
      return { depth: 1, reading_level: "background" };
    },
    "the reading level": async (): Promise<Record<string, unknown>> => {
      await browserBack();
      await click([...host!.querySelectorAll<HTMLInputElement>(".a4AskLevels input[type='radio']")].at(-1)!);
      await click(host!.querySelector(".a4AskActions .a4StartBarNext")!);
      return { depth: 2, reading_level: "expert" };
    }
  } as const;

  it.each([["the depth"], ["the reading level"]] as const)("a room read that fails after %s changed on step 2 keeps the chosen paths: Start sends them, the person's own path and the saved id", async (changed) => {
    // The settings under which a level has a read of its own, as the live site has them.
    server.roomAnswer = () => Promise.resolve(room({ shape_settings: true, length_settings: true }));
    const { paths, ticked } = await fourTicked();
    const reads = server.roomReads;
    server.roomAnswer = () => Promise.reject(new Error("SERVER_FAILURE"));
    const sentAs = await CHANGES[changed]();
    expect(server.roomReads).toBeGreaterThan(reads);
    expect(onStepTwo()).toBe(true);
    const shown = tickedKeys();
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    const sent = lane();
    expect((sent?.startPaths as { paths: unknown[] } | undefined)?.paths).toEqual(paths);
    expect(sent!.savedQuestionId).toBe(PICKED);
    expect(shown).toEqual(ticked);
    expect(server.createDebate.mock.calls[0]![1]).toMatchObject(sentAs);
    noAiCall();
  });

  /** Start is refused because one question already waits, and every read of the room from then on fails. */
  async function refusedForWaiting(): Promise<void> {
    server.roomAnswer = () => Promise.reject(new Error("SERVER_FAILURE"));
    server.createDebate.mockRejectedValueOnce(new ContractHttpError("UNPROCESSABLE", 422, "ASK_ALREADY_WAITING", "ASK_ALREADY_WAITING", null,
      { runRef: "r1", waitsUntil: "2099-01-01T08:00:00.000Z" }));
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    // The page says that one question waits, and holds Start.
    expect(host!.querySelector("[data-room='ALREADY_WAITING']")).not.toBeNull();
    expect(startButton().disabled).toBe(true);
  }
  /** The page reads the room again when its window gets focus. */
  async function focusRead(): Promise<void> {
    const reads = server.roomReads;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(server.roomReads).toBeGreaterThan(reads);
  }

  it("Start refused because one question already waits, and the room cannot be read after it: the next Start sends the chosen paths and the saved id", async () => {
    const { paths } = await fourTicked();
    await refusedForWaiting();
    // That read fails too, and nothing says any more that a question waits.
    await focusRead();
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    const sent = lane();
    expect((sent?.startPaths as { paths: unknown[] } | undefined)?.paths).toEqual(paths);
    expect(sent!.savedQuestionId).toBe(PICKED);
    expect(sent!.carryOnToReport).toBe(true);
    noAiCall();
  });

  it("Start refused because one question already waits, on a team's own quota: the next Start is still the team's, at the chosen depth", async () => {
    server.roomAnswer = () => Promise.resolve(room({ plan_id: null, funding: { kind: "INTERNAL", expires_at: "2099-01-01T00:00:00.000Z" } }));
    const { paths } = await fourTicked();
    await refusedForWaiting();
    await focusRead();
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect((lane()?.startPaths as { paths: unknown[] } | undefined)?.paths).toEqual(paths);
    for (const call of server.createDebate.mock.calls) {
      expect(call[1]).toMatchObject({ plan_tier: "premium", depth: 2 });
      expect(call[7]).toBeUndefined();
    }
    noAiCall();
  });

  it("Start refused because one question already waits, and the room cannot be read after it: the ticked paths stay in sight, while it waits and after", async () => {
    const { ticked } = await fourTicked();
    await refusedForWaiting();
    expect(tickedKeys()).toEqual(ticked);
    await focusRead();
    expect(tickedKeys()).toEqual(ticked);
  });

  it("nobody signed in: no room is kept, no start card", async () => {
    gate.session = "OUT";
    gate.refused = true;
    await mount();
    expect(server.roomReads).toBe(0);
    expect(host!.querySelector(".a4NotStarted")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    // A room read while somebody was signed in is forgotten once the page learns that nobody is, and a later read that fails brings none back.
    gate.session = "IN";
    gate.refused = false;
    await fourTicked();
    expect(host!.querySelector(".a4StartCard")).not.toBeNull();
    const now = async (session: "IN" | "OUT"): Promise<void> => {
      gate.session = session;
      gate.refused = session === "OUT";
      await act(async () => root!.render(
        <V4AskClient catalog={CATALOG} homeCatalog={HOME} newDebateCatalog={NEW_DEBATE} billingCatalog={BILLING} locale="en"
          crisisCountryHint={null} initialQuestion="" initialLevel="plain" pickUpId={null} />
      ));
      await settle();
    };
    await now("OUT");
    expect(host!.querySelector(".a4StartCard")).toBeNull();
    server.roomAnswer = () => Promise.reject(new Error("SERVER_FAILURE"));
    await now("IN");
    expect(host!.querySelector(".a4StartCard")).toBeNull();
  });

  it("the sign-in runs out while the depth changes: the ticked paths are still there after signing in again, and Start sends them", async () => {
    // The page's own sign-in dialog engine and the real ask; only the server and the cookies are stood in.
    let account: string | null = null;
    let sessions = 0;
    let cookies: Readonly<{ drop(): void }> | null = null;
    let changed = (): void => undefined;
    const holds = (next: string | null): void => {
      cookies?.drop();
      account = next;
      cookies = next === null ? null : holdSessionCookies(sessions += 1);
    };
    const signsIn = async (next: string): Promise<void> => {
      await act(async () => { holds(next); changed(); });
      await settle();
    };
    const ended = (): ContractHttpError => new ContractHttpError("SESSION_REQUIRED", 401, "SESSION_REQUIRED", "SESSION_REQUIRED");
    const asks: Array<Readonly<{ as: string | null; ask: AskRequest }>> = [];
    server.createDebate.mockImplementation((...args: unknown[]) => {
      const [question, config, token, , ...rest] = args as Parameters<typeof sendDebate>;
      return sendDebate(question, config, token, { submitAsk: async (ask: AskRequest) => {
        asks.push({ as: account, ask });
        if (account === null) throw ended();
        return { run_ref: "11111111-1111-4111-8111-111111111111", status: "QUEUED" };
      } } as never, ...rest);
    });
    server.roomAnswer = () => account === null ? Promise.reject(ended()) : Promise.resolve(room());
    holds("ana");
    pageLoaded(heldSessionCookie, "/debates");
    const unhost = hostSignInAgain({
      client: { readSession: async () => { if (account === null) throw ended(); return { asker_id: account } as never; } },
      onSignInChange: (listener) => { changed = listener; return () => undefined; },
      later: () => () => undefined,
      loadAnew: () => { throw new Error("not in this test"); }
    });
    try {
      signInAgainPageOpened("/debates");
      await settle();
      const { paths, ticked } = await fourTicked();
      holds(null);
      await CHANGES["the depth"]();
      expect(tickedKeys()).toEqual(ticked);
      await press(startButton());
      expect(readSignInAgain()).toMatchObject({ step: "SIGNED_OUT", purpose: "START" });
      // Another account: nothing goes as them.
      await signsIn("maria");
      expect(readSignInAgain()!.step).toBe("OTHER_ACCOUNT");
      expect(asks.map(({ as }) => as)).toEqual([null]);
      await signsIn("ana");
      expect(readSignInAgain()).toBeNull();
      expect(asks.map(({ as }) => as)).toEqual([null, "ana"]);
      for (const { ask } of asks) {
        expect(ask.start_paths?.paths).toEqual(paths);
        expect(ask.saved_question_id).toBe(PICKED);
        expect(ask.depth_params.depth).toBe(1);
      }
      noAiCall();
    } finally {
      unhost();
      holds(null);
    }
  });

  it("crisis words in a saved own path open the help screen instead of step 2", async () => {
    keep(keptOf(shapedPlan(CRISIS)));
    await pickedUp();
    expect(document.querySelector('[data-dialog="crisis-support"]')).not.toBeNull();
    expect(onStepTwo()).toBe(false);
    noAiCall();
  });

  // Task 76m (spec §3.2, §3.12): the person's own chip of a combine undone before the save is screened like the rest of their words.
  it("crisis words in an own chip of a combine undone before the save open the help screen instead of step 2", async () => {
    const plan = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
    const members = combineMembersKey([...pathPlanCombineMembers(plan.paths[0]!), { viewpoint_id: null, pick_no: null, title: null, question: CRISIS }]);
    keep(keptOf(plan, { written: [{ members, title: "Hard weeks and me", question: "How would my family get through the hardest weeks?", combineRef: "cmb2.sig" }] }));
    await pickedUp();
    expect(document.querySelector('[data-dialog="crisis-support"]')).not.toBeNull();
    expect(onStepTwo()).toBe(false);
    noAiCall();
  });

  // Intent first (Task 7): "Your paths are kept. Press Next to see them." is retired; with a list held step 1 shows no such line.
  it("Back goes to step 1 with the question, and with the list held no kept line", async () => {
    keep();
    await pickedUp();
    await browserBack();
    expect(onStepTwo()).toBe(false);
    expect(stepOneBox().value).toBe(Q);
    expect(textCount(RETIRED_KEPT_LINE)).toBe(0);
    expect(textCount(KEPT_SHOW_LINE)).toBe(0);
    expect(stateAsRead()).toEqual({ __NA: true, tree: [1], v4ask: { step: "ask", words: Q } });
    noAiCall();
  });

  // Intent first (Task 7): a question kept before "Show me the paths" was pressed (lists_asked false) opens with the button and
  // nothing posted; Back then says "Your question is kept. Press Next, then Show me the paths."
  it("lists_asked false: the button, no row and no AI call; Back goes to step 1 with 'Your question is kept. Press Next, then Show me the paths.'", async () => {
    const empty: PathPlan = { ...pathPlanFromMenu(NUCLEAR_MENU, 5, false), paths: [], more: [], cards: [], suggestions: [], seenPathRefs: [] };
    keep(keptOf(empty, { menu: null, end: "LEFT_EARLY", lateLists: [], listsAsked: false, listsFor: null }));
    expect((net.reads[PICKED] as { doc: { page: Record<string, unknown> } }).doc.page.lists_asked).toBe(false);
    await pickedUp();
    expect(onStepTwo()).toBe(true);
    expect(listedKeys()).toEqual([]);
    expect(host!.querySelector(".a4ReadShowPathsBtn")).not.toBeNull();
    expect([startButton().textContent, startButton().disabled]).toEqual([SHOW, false]);
    noAiCall();
    await browserBack();
    expect(onStepTwo()).toBe(false);
    expect(stepOneBox().value).toBe(Q);
    expect(textCount(KEPT_SHOW_LINE)).toBe(1);
    expect(textCount(RETIRED_KEPT_LINE)).toBe(0);
    noAiCall();
  });
});

// Design Document v2 (18b): Pick up pressed on "My questions" arrives as `/debates?pickup=<id>` (app/debates/page.tsx hands the id on once
// it reads as a saved question's). The ask page picks the question up once, as its own Pick up does, and the id leaves the address.
describe("Pick up from My questions: /debates?pickup=<id>", () => {
  const reads = (): number => accountCalls().filter((call) => call.method === "GET" && call.path === `${SAVED}/${PICKED}`).length;
  const listReads = (): number => accountCalls().filter((call) => call.method === "GET" && call.path === SAVED).length;

  it("opens step 2 as it was left with one read and no AI call; the address drops the id, and Back is step 1 at /debates", async () => {
    keep();
    window.history.replaceState({ __NA: true, tree: [1] }, "", `/debates?pickup=${PICKED}`);
    await mount(PICKED);
    await settle();
    expect(onStepTwo()).toBe(true);
    expect(reads()).toBe(1);
    noAiCall();
    expect(pathCount()).toBe(5);
    expect(box().value.endsWith("Until when? Up to 2050.")).toBe(true);
    expect(stateAsRead()).toEqual({ __NA: true, tree: [1], v4ask: { step: "read", words: Q, savedId: PICKED, tried: TRY } });
    expect(`${window.location.pathname}${window.location.search}`).toBe("/debates?step=2");
    await browserBack();
    expect(onStepTwo()).toBe(false);
    expect(stepOneBox().value).toBe(Q);
    expect(`${window.location.pathname}${window.location.search}`).toBe("/debates");
    expect(stateAsRead()).toEqual({ __NA: true, tree: [1], v4ask: { step: "ask", words: Q } });
    // Once only: back on step 1 (the page's own Pick up is offered again) nothing is read by itself.
    await settle();
    expect(reads()).toBe(1);
    noAiCall();
  });

  it("the id leaves the address as the read goes out, and another parameter of the address stays", async () => {
    keep();
    window.history.replaceState({ __NA: true, tree: [1] }, "", `/debates?level=expert&pickup=${PICKED}`);
    let addressAtRead: string | null = null;
    const fetchNow = net.fetch;
    net.fetch = async (input, init) => {
      if (new URL(String(input)).pathname === `${SAVED}/${PICKED}`) addressAtRead = `${window.location.pathname}${window.location.search}`;
      return fetchNow(input, init);
    };
    try {
      await mount(PICKED);
      await settle();
    } finally {
      net.fetch = fetchNow;
    }
    expect(addressAtRead).toBe("/debates?level=expert");
    expect(onStepTwo()).toBe(true);
    expect(`${window.location.pathname}${window.location.search}`).toBe("/debates?step=2&level=expert");
  });

  it("gone: step 1 stays, the list is read again, and the address no longer names it", async () => {
    net.list = [];
    window.history.replaceState({ __NA: true, tree: [1] }, "", `/debates?pickup=${PICKED}`);
    await mount(PICKED);
    await settle();
    expect(onStepTwo()).toBe(false);
    expect(reads()).toBe(1);
    expect(listReads()).toBe(2);
    expect(`${window.location.pathname}${window.location.search}`).toBe("/debates");
    expect(host!.querySelector(".a4NotStarted")).toBeNull();
    noAiCall();
  });

  it("on a site with no start step (no Pick up is offered there) nothing is read and the address is left alone", async () => {
    keep();
    const { start_step: _step, ...withoutStep } = room();
    server.roomAnswer = () => Promise.resolve(withoutStep);
    window.history.replaceState({ __NA: true, tree: [1] }, "", `/debates?pickup=${PICKED}`);
    await mount(PICKED);
    await settle();
    expect(onStepTwo()).toBe(false);
    expect(accountCalls()).toEqual([]);
    expect(window.location.search).toBe(`?pickup=${PICKED}`);
  });

  it("without the parameter (the id null) the page opens on step 1 and reads only the list", async () => {
    keep();
    await mount(null);
    await settle();
    expect(onStepTwo()).toBe(false);
    expect(callNames(accountCalls())).toEqual([`GET ${SAVED}`]);
  });
});

describe("a reload on step 2 reopens it from the account (owner answer S1 A)", () => {
  it("a remount on ?step=2 whose entry holds the id: the same restore with no AI call", async () => {
    keep();
    tabLeftOn({ step: "read", words: Q, savedId: PICKED }, "/debates?step=2");
    await mount();
    expect(onStepTwo()).toBe(true);
    expect(callNames(accountCalls())).toEqual([`GET ${SAVED}/${PICKED}`]);
    expect(pathCount()).toBe(5);
    expect(box().value.endsWith("Until when? Up to 2050.")).toBe(true);
    expect(window.location.search).toBe("?step=2");
    expect(textCount(RELOAD_LINE)).toBe(0);
    noAiCall();
  });

  /** The page is loaded again on step 2 of the question the account keeps (five paths ticked, unless `kept` says other), whatever the room read does. */
  async function reloaded(kept: V4StartKept = keptOf()): Promise<unknown[]> {
    keep(kept);
    window.history.replaceState({ __NA: true, v4ask: { step: "read", words: Q, savedId: PICKED } }, "", "/debates?step=2");
    await mount();
    expect(onStepTwo()).toBe(true);
    expect(host!.querySelector(".a4StartCard")).toBeNull();
    expect(startButton().disabled).toBe(false);
    return [...pathPlanToStartPaths(kept.plan)];
  }
  /** One Start, with everything the person chose: the paths (their own among them), the saved id, the depth and the box for the report. */
  function sentAsChosen(paths: unknown[]): void {
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    const sent = lane();
    expect((sent?.startPaths as { paths: unknown[] } | undefined)?.paths).toEqual(paths);
    expect(JSON.stringify(sent)).toContain("Fish in the Danube");
    expect(sent!.savedQuestionId).toBe(PICKED);
    expect(sent!.carryOnToReport).toBe(true);
    expect(server.createDebate.mock.calls[0]![1]).toMatchObject({ depth: 2 });
    noAiCall();
  }

  /** The room reads wait for the test: `answers` gives every one that waits this room; `first`, only the page's own first read. */
  function heldReads(): Readonly<{ first(value: unknown): Promise<void>; answers(value: unknown): Promise<void> }> {
    let waiting: Array<(value: unknown) => void> = [];
    server.roomAnswer = () => new Promise((answer) => { waiting.push(answer); });
    const give = async (which: ReadonlyArray<(value: unknown) => void>, value: unknown): Promise<void> => {
      waiting = waiting.filter((one) => !which.includes(one));
      await act(async () => { for (const answer of which) answer(value); });
      await settle();
      await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
      await settle();
    };
    return {
      first: (value) => give(waiting.slice(0, 1), value),
      answers: async (value) => {
        const now = waiting;
        server.roomAnswer = () => Promise.resolve(value);
        await give(now, value);
      }
    };
  }

  it("Start pressed before the room was read once waits for the plan, then sends the chosen paths at the chosen depth", async () => {
    const reads = heldReads();
    const paths = await reloaded();
    await press(startButton());
    // Whose plan it is was not read yet: sent now, a paid person's thorough debate would go as a free quick look.
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(startButton().textContent).toBe(CATALOG["v4.ask.checkingPlan"]);
    await reads.answers(room());
    sentAsChosen(paths);
    // A paid person's debate is their own plan's, and is not public: nothing says that they read the notice of the free plan.
    expect(server.createDebate.mock.calls[0]![1]).toMatchObject({ plan_tier: "premium" });
    expect(server.createDebate.mock.calls[0]![7]).toBeUndefined();
  });

  it("Start pressed before the room was read once, on Free: nothing is sent until the notice that the debate is public stands on the page", async () => {
    const reads = heldReads();
    const kept = keptOf(reduced(shapedPlan(), { type: "UNTICK", key: "kp04" }, { type: "UNTICK", key: "kp05" }), { mode: "quick", width: 3 });
    const paths = await reloaded(kept);
    expect(paths).toHaveLength(3);
    expect(host!.querySelector(".a4AskPublicNotice")).toBeNull();
    await press(startButton());
    await reads.answers(room({ plan_id: "FREE" }));
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(onStepTwo()).toBe(true);
    expect(host!.querySelector(".a4StartBar .a4AskPublicNotice")?.textContent).toBe(NEW_DEBATE["newDebate.freePublicNotice"]);
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect((lane()?.startPaths as { paths: unknown[] } | undefined)?.paths).toEqual(paths);
    expect(lane()!.savedQuestionId).toBe(PICKED);
    expect(server.createDebate.mock.calls[0]![7]).toEqual({ freePublicNotice: true });
    noAiCall();
  });

  it("a paid plan that ends while Start waits for Undo: nothing says that the notice was shown; it stands on the page then, and the next Start says so", async () => {
    const kept = keptOf(reduced(shapedPlan(), { type: "UNTICK", key: "kp04" }, { type: "UNTICK", key: "kp05" }), { mode: "quick", width: 3 });
    keep(kept);
    await pickedUp();
    // As the server does with a Free question that names no notice: held before anything starts.
    server.createDebate.mockImplementation(async (...sent: unknown[]) => {
      if (sent[7] === undefined) throw new ContractHttpError("FORBIDDEN", 403, "FREE_PUBLIC_NOTICE_REQUIRED", "FREE_PUBLIC_NOTICE_REQUIRED");
      return { id: "run-1" };
    });
    expect(host!.querySelector(".a4AskPublicNotice")).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    await click(startButton());
    // The window gets focus while Start can still be undone, and the read names Free.
    server.roomAnswer = () => Promise.resolve(room({ plan_id: "FREE" }));
    const reads = server.roomReads;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(server.roomReads).toBeGreaterThan(reads);
    expect(server.createDebate).not.toHaveBeenCalled();
    await wait(0);
    vi.useRealTimers();
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(server.createDebate.mock.calls[0]![7]).toBeUndefined();
    expect(router.push).not.toHaveBeenCalled();
    expect(host!.querySelector(".a4StartBar .a4AskPublicNotice")?.textContent).toBe(NEW_DEBATE["newDebate.freePublicNotice"]);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(server.createDebate.mock.calls[1]![7]).toEqual({ freePublicNotice: true });
    expect((lane()?.startPaths as { paths: unknown[] } | undefined)?.paths).toEqual([...pathPlanToStartPaths(kept.plan)]);
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it.each([["at the press"], ["at the send"]] as const)("Start stopped %s for the notice that the debate is public: the keyboard is on the notice", async (stopped) => {
    const kept = keptOf(reduced(shapedPlan(), { type: "UNTICK", key: "kp04" }, { type: "UNTICK", key: "kp05" }), { mode: "quick", width: 3 });
    if (stopped === "at the press") {
      const reads = heldReads();
      await reloaded(kept);
      startButton().focus();
      await press(startButton());
      await reads.answers(room({ plan_id: "FREE" }));
      expect(server.createDebate).not.toHaveBeenCalled();
    } else {
      keep(kept);
      await pickedUp();
      server.createDebate.mockRejectedValueOnce(new ContractHttpError("FORBIDDEN", 403, "FREE_PUBLIC_NOTICE_REQUIRED", "FREE_PUBLIC_NOTICE_REQUIRED"));
      startButton().focus();
      await press(startButton());
      expect(server.createDebate).toHaveBeenCalledTimes(1);
    }
    const notice = host!.querySelector(".a4StartBar .a4AskPublicNotice");
    expect(notice).not.toBeNull();
    expect(document.activeElement).toBe(notice);
  });

  it("the cursor in the question's box while the plan is read, and Start is stopped for the notice: the notice shows, and the cursor stays", async () => {
    const reads = heldReads();
    const kept = keptOf(reduced(shapedPlan(), { type: "UNTICK", key: "kp04" }, { type: "UNTICK", key: "kp05" }), { mode: "quick", width: 3 });
    await reloaded(kept);
    await press(startButton());
    await reads.first(room({ plan_id: "FREE" }));
    await act(async () => { box().focus(); });
    await reads.answers(room({ plan_id: "FREE" }));
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(host!.querySelector(".a4StartBar .a4AskPublicNotice")).not.toBeNull();
    expect(document.activeElement).toBe(box());
  });

  it("\"Just answer it\" pressed before any list, and the plan ends before the lists come: nothing is sent, the keyboard is on the notice, and the next press says it was shown", async () => {
    const empty: PathPlan = { ...pathPlanFromMenu(NUCLEAR_MENU, 3, false), paths: [], more: [], cards: [], suggestions: [], seenPathRefs: [] };
    keep(keptOf(empty, { menu: null, end: "LEFT_EARLY", lateLists: [], listsAsked: false, listsFor: null, mode: "quick", width: 3 }));
    await pickedUp();
    const just = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarJust")!;
    expect(host!.querySelector(".a4AskPublicNotice")).toBeNull();
    await click(just());
    expect(server.lists).toHaveLength(1);
    server.roomAnswer = () => Promise.resolve(room({ plan_id: "FREE" }));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(host!.querySelector(".a4StartBar .a4AskPublicNotice")).not.toBeNull();
    await act(async () => { for (const event of [{ event: "list", data: { list: signedList(1) } }, { event: "cut", data: { lists_in: 1 } }] as StartListsEvent[]) server.lists[0]!.onEvent(event); });
    await settle();
    await act(async () => { server.merges[0]!.answer({ source: "AI", menu: signedMenu(NUCLEAR_MENU) }); });
    await settle();
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    await settle();
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(onStepTwo()).toBe(true);
    expect(document.activeElement).toBe(host!.querySelector(".a4StartBar .a4AskPublicNotice"));
    await press(just());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(server.createDebate.mock.calls[0]![7]).toEqual({ freePublicNotice: true });
    expect((lane()!.startPaths as { chosen_by: string }).chosen_by).toBe("AIS");
  });

  it("a question whose list never came, Start pressed before the room was read once: the saved id and the box for the report go with it", async () => {
    const reads = heldReads();
    await reloaded(keptOf(shapedPlan(), { menu: null, end: "NONE", noneReason: "DEADLINE", lateLists: [] }));
    await press(startButton());
    await reads.answers(room());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    const sent = lane();
    expect(sent?.savedQuestionId).toBe(PICKED);
    expect(sent!.carryOnToReport).toBe(true);
    expect(sent!.startPaths).toBeUndefined();
    expect(server.createDebate.mock.calls[0]![1]).toMatchObject({ plan_tier: "premium", depth: 2 });
    noAiCall();
  });

  it.each([["the depth"], ["the box for the report"], ["Back"]] as const)("while the plan is checked %s is pressed: that Start sends nothing, and the next one what is on screen", async (changed) => {
    const reads = heldReads();
    // Step 1's entry stands behind the one loaded again, as Next left it.
    window.history.replaceState({ __NA: true, v4ask: { step: "ask", words: Q } }, "", "/debates");
    window.history.pushState(null, "");
    await reloaded();
    await press(startButton());
    expect(startButton().textContent).toBe(CATALOG["v4.ask.checkingPlan"]);
    if (changed === "the depth") await click(buttonNamed("Quick look", host!.querySelector(".a4AskMode")!)!);
    if (changed === "the box for the report") {
      // The page's own read answers first, and the box is there again.
      await reads.first(room());
      await click(host!.querySelector(".a4StartBarCarryOn input")!);
    }
    if (changed === "Back") await click(host!.querySelector(".a4AskBack")!);
    await reads.answers(room());
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(onStepTwo()).toBe(changed !== "Back");
    if (changed === "Back") return;
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(server.createDebate.mock.calls[0]![1]).toMatchObject({ depth: changed === "the depth" ? 1 : 2 });
    expect(lane()!.carryOnToReport).toBe(changed === "the depth" ? true : undefined);
    expect((lane()!.startPaths as { paths: unknown[] }).paths).toHaveLength(5);
  });

  it("while the plan is checked every path is unticked: that Start sends nothing", async () => {
    const reads = heldReads();
    await reloaded();
    await press(startButton());
    expect(startButton().textContent).toBe(CATALOG["v4.ask.checkingPlan"]);
    // The page's own read answers first, and the list is there again.
    await reads.first(room());
    for (const key of tickedKeys()) await toggle(key);
    expect(tickedKeys()).toEqual([]);
    await reads.answers(room());
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(onStepTwo()).toBe(true);
  });

  it("while the plan is checked an AI's words for linked paths land: that Start still goes, with the paths the person chose", async () => {
    const reads = heldReads();
    await reloaded(keptOf(writingPlan()));
    await press(startButton());
    await reads.first(room());
    await click(document.querySelector<HTMLElement>('[data-pick-act="write"]')!);
    expect(server.combines).toHaveLength(1);
    expect(startButton().textContent).toBe(CATALOG["v4.ask.checkingPlan"]);
    await act(async () => { server.combines[0]!.answer({ source: "AI", title: "Cost and time", question: "What do the plants cost, and by when?", combine_ref: "cmb.sig" }); });
    await settle();
    expect(server.createDebate).not.toHaveBeenCalled();
    await reads.answers(room());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    const sent = (lane()!.startPaths as { paths: Array<{ title: string }> }).paths;
    expect(sent).toHaveLength(writingPlan().paths.length);
    expect(sent.map((path) => path.title)).toContain("Cost and time");
  });

  /** The owner's row 70: the press was dropped, because the person changed something while their plan was read. */
  const changedLine = (): HTMLElement | null => host!.querySelector<HTMLElement>(".a4AskChanged");

  it.each([["the depth"], ["a path"]] as const)("a Start dropped because %s was changed while the plan was read says so, with the keyboard on the line; the next press takes it away", async (changed) => {
    const reads = heldReads();
    await reloaded();
    await press(startButton());
    await reads.first(room());
    expect(changedLine()).toBeNull();
    if (changed === "the depth") await click(buttonNamed("Quick look", host!.querySelector(".a4AskMode")!)!);
    else await toggle("kp05");
    expect(changedLine()).toBeNull();
    await reads.answers(room());
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(changedLine()?.textContent).toBe(CATALOG["v4.ask.changedWhileChecking"]);
    expect(changedLine()!.closest(".a4StartBar, .ak-lines")).not.toBeNull();
    expect(document.activeElement).toBe(changedLine());
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(changedLine()).toBeNull();
  });

  it("a Start that was not dropped, or whose plan could not be read, never says that something was changed", async () => {
    server.roomAnswer = () => Promise.reject(new Error("SERVER_FAILURE"));
    await reloaded();
    await press(startButton());
    expect(host!.querySelector(".a4AskPlanUnknown")).not.toBeNull();
    expect(changedLine()).toBeNull();
    server.roomAnswer = () => Promise.resolve(room());
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(changedLine()).toBeNull();
  });

  it("typing in the question's box while the plan is read: the line shows, and the cursor stays in the box", async () => {
    const reads = heldReads();
    await reloaded();
    await press(startButton());
    await reads.first(room());
    await act(async () => { box().focus(); });
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), `${box().value} And the cost?`);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    await reads.answers(room());
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(changedLine()?.textContent).toBe(CATALOG["v4.ask.changedWhileChecking"]);
    expect(document.activeElement).toBe(box());
  });

  it("Back while the plan is read: step 1 says nothing about a change", async () => {
    const reads = heldReads();
    window.history.replaceState({ __NA: true, v4ask: { step: "ask", words: Q } }, "", "/debates");
    window.history.pushState(null, "");
    await reloaded();
    await press(startButton());
    await click(host!.querySelector(".a4AskBack")!);
    await reads.answers(room());
    expect(onStepTwo()).toBe(false);
    expect(changedLine()).toBeNull();
  });

  it("the line about a change is gone after \"Edit my question\" and Next", async () => {
    const reads = heldReads();
    window.history.replaceState({ __NA: true, v4ask: { step: "ask", words: Q } }, "", "/debates");
    window.history.pushState(null, "");
    await reloaded();
    await press(startButton());
    await reads.first(room());
    await toggle("kp05");
    await reads.answers(room());
    expect(changedLine()).not.toBeNull();
    await browserBack();
    expect(onStepTwo()).toBe(false);
    await click(host!.querySelector(".a4AskActions .a4StartBarNext")!);
    expect(onStepTwo()).toBe(true);
    expect(changedLine()).toBeNull();
  });

  it("\"Use my words instead\" pressed while the plan is read: that Start sends nothing and the page says why; the next one sends no assumption", async () => {
    const restated = { ...AI, restatement: { parts: [
      { text: "You want to know how Romania keeps its power on " }, { about: 0, phrases: ["up to 2030", "up to 2050"], assumed: 0 }, { text: "." }
    ] } } as const satisfies AskClarifyResponse;
    const assumed = (call: number): unknown[] =>
      ((server.createDebate.mock.calls[call]![6] as { answers?: Array<{ assumed?: boolean }> } | undefined)?.answers ?? []).filter((answer) => answer.assumed === true);
    const kept = keptOf(shapedPlan(), { clarify: restated, box: boxOf(Q), sentGoal: { answers: [], matters: "" } });
    // Untouched, the sentence's assumption goes with Start.
    keep(kept);
    await pickedUp();
    await press(startButton());
    expect(assumed(0)).toHaveLength(1);
    await act(async () => root!.unmount());
    host!.remove();
    server.createDebate.mockClear();
    net.calls = [];
    const reads = heldReads();
    await reloaded(kept);
    await press(startButton());
    await reads.first(room());
    await click(buttonNamed(CATALOG["v4.read.useOwnWords"]!, host!)!);
    await reads.answers(room());
    expect(server.createDebate).not.toHaveBeenCalled();
    expect(changedLine()?.textContent).toBe(CATALOG["v4.ask.changedWhileChecking"]);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect(assumed(0)).toEqual([]);
  });

  it("a list written again that lands while the plan is read waits: Start goes with the list the person saw", async () => {
    const reads = heldReads();
    const paths = await reloaded(keptOf(shapedPlan(), { listsAsked: true, listsFor: { line: Q, answers: [] } }));
    await press(startButton());
    await reads.first(room());
    await click(buttonNamed(CATALOG["v4.read.pathsAgain"]!, host!)!);
    expect(server.lists).toHaveLength(1);
    await act(async () => { for (const event of [{ event: "list", data: { list: signedList(1) } }, { event: "cut", data: { lists_in: 1 } }] as StartListsEvent[]) server.lists[0]!.onEvent(event); });
    await settle();
    await act(async () => { server.merges[0]!.answer({ source: "AI", menu: signedMenu({ ...NUCLEAR_MENU, menu_id: "n".repeat(22) }) }); });
    await settle();
    expect(startButton().textContent).toBe(CATALOG["v4.ask.checkingPlan"]);
    await reads.answers(room());
    expect(server.createDebate).toHaveBeenCalledTimes(1);
    expect((lane()!.startPaths as { menu: unknown }).menu).toEqual(signedMenu(NUCLEAR_MENU));
    expect((lane()!.startPaths as { paths: unknown[] }).paths).toEqual(paths);
  });

  /** An older kept list with the person's own path `times` times; an answer is changed, and the paths are written again. */
  async function writtenAgain(times: number): Promise<void> {
    const plan = shapedPlan();
    const own = plan.paths.find((path) => path.question === "Fish in the Danube")!;
    const twins = Array.from({ length: times - 1 }, (_, at) => ({ ...own, key: `p9${at}` }));
    keep(keptOf({ ...plan, paths: [...plan.paths, ...twins] }, { listsAsked: true, listsFor: { line: Q, answers: [] } }));
    await pickedUp();
    await click(buttonNamed("Up to 2030.", host!)!);
    await click(buttonNamed(CATALOG["v4.read.pathsAgain"]!, host!)!);
    expect(server.lists).toHaveLength(1);
    expect(host!.querySelector(".a4StartOwnTwice")).toBeNull();
    await act(async () => { for (const event of [{ event: "list", data: { list: signedList(1) } }, { event: "cut", data: { lists_in: 1 } }] as StartListsEvent[]) server.lists[0]!.onEvent(event); });
    await settle();
    await act(async () => { server.merges[0]!.answer({ source: "AI", menu: signedMenu({ ...NUCLEAR_MENU, menu_id: "n".repeat(22) }) }); });
    await settle();
    expect(rowTexts().filter((text) => text.includes("Fish in the Danube"))).toHaveLength(1);
  }

  it("two of the person's own paths said the same, and the paths are written again: one is kept, and the page says so until the list is changed", async () => {
    await writtenAgain(2);
    expect(host!.querySelector(".a4StartOwnTwice")?.textContent).toBe(CATALOG["v4.read.ownPathsSame"]);
    await toggle(tickedKeys().at(-1)!);
    expect(host!.querySelector(".a4StartOwnTwice")).toBeNull();
  });

  it("one path of the person's own, and the paths are written again: nothing is said about two", async () => {
    await writtenAgain(1);
    expect(host!.querySelector(".a4StartOwnTwice")).toBeNull();
  });

  it("Start pressed after the room could not be read twice, and read at the press, sends the chosen paths", async () => {
    server.roomAnswer = () => Promise.reject(new Error("SERVER_FAILURE"));
    const paths = await reloaded();
    const reads = server.roomReads;
    expect(reads).toBeGreaterThan(1);
    server.roomAnswer = () => Promise.resolve(room());
    await press(startButton());
    expect(server.roomReads).toBeGreaterThan(reads);
    sentAsChosen(paths);
  });

  it("the site offers no paths any more: the server refuses the chosen ones, and the page says what to do", async () => {
    server.roomAnswer = () => Promise.resolve(room({ start_step: undefined }));
    server.createDebate.mockRejectedValueOnce(new ContractHttpError("SERVER_FAILURE", 409, "START_PATHS_STALE", "START_PATHS_STALE"));
    const paths = await reloaded();
    await press(startButton());
    sentAsChosen(paths);
    expect(onStepTwo()).toBe(true);
    expect([...host!.querySelectorAll("[role='alert']")].map((line) => line.textContent)).toEqual([CATALOG["v4.start.readAgainNeeded"]]);
    expect(router.push).not.toHaveBeenCalled();
    // Back, then Next, as it says: this site reads no paths, and Start sends the question.
    await browserBack();
    await click(host!.querySelector(".a4AskActions .a4StartBarNext")!);
    expect(onStepTwo()).toBe(true);
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(server.createDebate).toHaveBeenCalledTimes(2);
    expect(lane()?.startPaths).toBeUndefined();
  });

  it("GONE: step 1 with the entry's words, as Task 76c says", async () => {
    tabLeftOn({ step: "read", words: Q, savedId: PICKED }, "/debates?step=2");
    await mount();
    expect(onStepTwo()).toBe(false);
    expect(stepOneBox().value).toBe(Q);
    expect(stateAsRead()).toEqual({ __NA: true, v4ask: { step: "ask", words: Q } });
    expect(window.location.search).toBe("");
    noAiCall();
  });
});

/**
 * Another version of the site serves and a read of this page was refused: the page loads the new version by itself. Last in this file:
 * that a read was refused is known for as long as the page is open.
 */
describe("a new version of the site while step 2 is open", () => {
  let stop: () => void = () => undefined;
  let web: ReturnType<typeof websiteServing>;
  async function updated(): Promise<void> {
    // The site's frame draws every page inside this element.
    host!.id = "main-content";
    web = websiteServing({ code: NEW_CODE }, () => { order.push("LOAD"); });
    stop = watchForNewVersion();
    await act(async () => { announceNewerVersion("UNREADABLE"); });
    await settle();
  }
  afterEach(() => {
    stop();
    // Typed words are remembered as long as the page is open: the next test opens its own page.
    for (const field of host?.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("textarea, input") ?? []) field.value = "";
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("the account keeps the question: the waiting change is saved first, then the page loads, and step 2 opens again as it was", async () => {
    vi.useFakeTimers();
    keep();
    await pickedUp();
    await click(buttonNamed("Up to 2030.", host!)!);
    await updated();
    // The page saves a change a second after it; until it is saved nothing loads.
    expect(web.loads()).toBe(0);
    await wait(WAITING_LOOK_MS + 100);
    await wait(WAITING_LOOK_MS);
    expect(web.loads()).toBe(1);
    expect(order.slice(-2)).toEqual(["PUT", "LOAD"]);
    const put = accountCalls().find((call) => call.method === "PUT")!;
    expect(put.body!.doc!.page.box.text).toContain("Up to 2030.");
    // What the load leaves in the tab: step 2 and the kept question, beside the mark of the version it loaded for.
    expect(window.history.state).toMatchObject({ v4ask: { step: "read", savedId: PICKED }, [LOADED_FOR_KEY]: NEW_CODE });
    expect(window.location.search).toBe("?step=2");
  });

  it("the change could not be saved: no load, the words stay on the page", async () => {
    vi.useFakeTimers();
    keep();
    await pickedUp();
    net.refusePuts = true;
    await click(buttonNamed("Up to 2030.", host!)!);
    await updated();
    await wait(20_000);
    expect(web.loads()).toBe(0);
    expect(box().value).toContain("Up to 2030.");
  });

  it("a change that is no text (a path taken off) and could not be saved: no load", async () => {
    vi.useFakeTimers();
    keep();
    await pickedUp();
    net.refusePuts = true;
    await click(pickBox("kp04"));
    expect(pathCount()).toBe(4);
    await updated();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    net.refusePuts = false;
    await click(buttonNamed("Up to 2030.", host!)!);
    // In steps: the page draws "saved" only between two waits.
    for (let seconds = 0; seconds < 6; seconds += 1) await wait(1_000);
    expect(web.loads()).toBe(1);
  });

  it("step 1 with a typed question: no load while it is there", async () => {
    vi.useFakeTimers();
    await mount(null);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(stepOneBox(), Q);
      stepOneBox().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await updated();
    await wait(60_000);
    expect(web.loads()).toBe(0);
  });

  const typeIn = async (field: HTMLTextAreaElement | HTMLInputElement, text: string): Promise<void> => {
    await act(async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { field.blur(); });
  };

  const pickAct = (name: string): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(`[data-pick-act="${name}"]`)!;
  async function linkTwo(): Promise<void> {
    await click(linkButton("kp03"));
    await click(linkTarget("kp04")!);
  }
  /** What the account was last sent of the plan's linked path. */
  const linkSaved = () => (accountCalls().filter((call) => call.method === "PUT").at(-1)!.body!.doc!.page.plan as PathPlan).paths.find((path) => path.linked?.from.some((one) => one.key === "kp03"));

  it("a path typed in \"Add your own path\" and not added, the cursor elsewhere: no load, until nothing is typed there", async () => {
    vi.useFakeTimers();
    keep();
    await pickedUp();
    await click(pickAct("own"));
    const field = host!.querySelector<HTMLInputElement>(".pk-own input")!;
    await typeIn(field, "What would the unions accept?");
    await updated();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    expect(field.value).toBe("What would the unions accept?");
    await typeIn(field, "");
    await wait(20_000);
    expect(web.loads()).toBe(1);
  });

  it("while an AI writes one text for linked paths: no load; its words are saved first, then it loads", async () => {
    vi.useFakeTimers();
    keep();
    await pickedUp();
    await linkTwo();
    await click(pickAct("write"));
    expect(server.combines).toHaveLength(1);
    await updated();
    for (let seconds = 0; seconds < 9; seconds += 1) await wait(1_000);
    expect(web.loads()).toBe(0);
    await act(async () => { server.combines[0]!.answer({ source: "AI", title: "Cost and time", question: "What do the plants cost, and by when?", combine_ref: "cmb.sig" }); });
    for (let seconds = 0; seconds < 6; seconds += 1) await wait(1_000);
    expect(web.loads()).toBe(1);
    expect(order.slice(-2)).toEqual(["PUT", "LOAD"]);
    expect(linkSaved()).toMatchObject({ wording: "COMBINED", question: "What do the plants cost, and by when?", combineRef: "cmb.sig" });
  });

  it("the person's own words for linked paths that could not be saved: no load, until they are", async () => {
    vi.useFakeTimers();
    keep();
    await pickedUp();
    net.refusePuts = true;
    await typeIn(host!.querySelector<HTMLTextAreaElement>('[data-pick-field="QUESTION"]')!, "Who guards the plants in wartime?");
    await updated();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    net.refusePuts = false;
    await typeIn(host!.querySelector<HTMLTextAreaElement>('[data-pick-field="TITLE"]')!, "The guards");
    for (let seconds = 0; seconds < 6; seconds += 1) await wait(1_000);
    expect(web.loads()).toBe(1);
    const saved = (accountCalls().filter((call) => call.method === "PUT").at(-1)!.body!.doc!.page.plan as PathPlan).paths;
    expect(saved.find((path) => path.title === "The guards")).toMatchObject({ wording: "PERSON", title: "The guards", question: "Who guards the plants in wartime?" });
  });

  it("while a path is being linked: no load, until the linking ends", async () => {
    vi.useFakeTimers();
    keep();
    await pickedUp();
    await click(linkButton("kp03"));
    await updated();
    await wait(60_000);
    expect(web.loads()).toBe(0);
    await click(linkTarget("kp04")!);
    for (let seconds = 0; seconds < 6; seconds += 1) await wait(1_000);
    expect(web.loads()).toBe(1);
  });

  it("while a phone's drawer is open: no load, until it is closed", async () => {
    vi.useFakeTimers();
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true,
      value: (query: string) => ({ matches: query.includes("max-width"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) });
    try {
      keep();
      await pickedUp();
      const options = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarOptions")!;
      await click(options());
      expect(host!.querySelector(".ap-phoneMore")).not.toBeNull();
      await updated();
      await wait(60_000);
      expect(web.loads()).toBe(0);
      await click(options());
      for (let seconds = 0; seconds < 6; seconds += 1) await wait(1_000);
      expect(web.loads()).toBe(1);
    } finally {
      Reflect.deleteProperty(window, "matchMedia");
    }
  });

  it("while a saved question is being opened: no load", async () => {
    vi.useFakeTimers();
    keep();
    window.history.replaceState({ __NA: true, v4ask: { step: "read", words: Q, savedId: PICKED } }, "", "/debates?step=2");
    const fetchNow = net.fetch;
    let answer = (): void => undefined;
    const waiting = new Promise<void>((resolve) => { answer = resolve; });
    net.fetch = async (input, init) => {
      if (String(input).endsWith(PICKED)) await waiting;
      return fetchNow(input, init);
    };
    try {
      await mount();
      await updated();
      await wait(20_000);
      expect(web.loads()).toBe(0);
      answer();
      await wait(20_000);
      await wait(WAITING_LOOK_MS);
      expect(web.loads()).toBe(1);
    } finally {
      net.fetch = fetchNow;
    }
  });
});
