// @vitest-environment node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { warmCrisisCheck, type ContractClient } from "@debateai/contract";
import { CLARIFY_WHEN, beforeStartServer, type AiKind, type BeforeStartServer } from "../support/before-start-server.js";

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
  COOKIE_SESSION_MARKER: "cookie",
  createDebate: async () => ({ id: "run-1" }),
  contractClient: new Proxy({}, { get: (_target, name) => (site.client as Record<string | symbol, unknown>)[name] })
}));

import { createContractClient } from "@debateai/contract";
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
/** Past everything the server remembers by itself. */
const LATER_MS = 11 * 60_000;

let server: BeforeStartServer;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function open(finishesKept = true): Promise<void> {
  server = await beforeStartServer({ finishesKept });
  const api = createContractClient("http://server.test/", server.fetchAs(server.maria));
  site.client = { ...api, getAskRoom: async () => ROOM, readSession: async () => server.maria.authenticated.session,
    readAccountEmail: async () => ({ email: "maria@example.com", recovery_email: null, pending: null }),
    getBillingUsage: async () => { throw new Error("404: billing off"); },
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
    readDigLinks: async () => ({ parent: null, children: [] }) } satisfies Partial<Record<keyof ContractClient, unknown>>;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T09:00:00.000Z") });
  window.innerWidth = 375;
  window.history.replaceState({ __NA: true }, "", "/debates");
});
afterEach(async () => {
  await leave();
  await server.close();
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
  await mount();
}
/** A new tab on the ask page: nothing of the page before it. */
async function newTab(): Promise<void> {
  await leave();
  window.history.replaceState({ __NA: true }, "", "/debates");
  await mount();
}
const later = (ms = LATER_MS): void => { vi.setSystemTime(Date.now() + ms); };

const next = (): HTMLButtonElement | null => host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext");
const stepOneBox = (): HTMLTextAreaElement | null => host!.querySelector<HTMLTextAreaElement>(".a4AskQuestion textarea");
const paths = (): number => host!.querySelectorAll(".a4StartList .a4StartRow").length;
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
async function ask(text: string): Promise<void> {
  await type(text);
  await until("Next to be pressable", () => next() !== null && !next()!.disabled);
  await click(next()!);
}
async function back(): Promise<void> {
  await act(async () => { window.history.back(); });
  await until("step 1", () => stepOneBox() !== null);
}
/** One question read once: who plans, the five AIs that each write a list, the one that puts the lists together, and the questions. */
const ONE_READING = { ANGLES: 1, LIST: 5, MERGE: 1, CLARIFY: 1 };

describe("reload while the AIs are still writing", () => {
  it("in the middle of the lists: step 2 comes back, waits for the same AIs, and shows their paths and questions", async () => {
    await open();
    server.hold("LIST");
    server.hold("CLARIFY");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());

    await reload();
    await until("step 2 again", onStepTwo);
    server.letGo("LIST");
    server.letGo("CLARIFY");
    await until("the paths", () => paths() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("the page stays away until long after the AIs finished: their lists wait in the kept question, and only the last step is asked", async () => {
    await open();
    server.hold("LIST");
    server.hold("CLARIFY");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());

    await leave();
    server.letGo("LIST");
    server.letGo("CLARIFY");
    await quiet();
    later();
    await mount();
    await until("step 2 again", onStepTwo);
    await until("the paths", () => paths() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("the AIs finish while the page is away, and the server is restarted a minute later: the lists are in the kept question, so none is asked for again", async () => {
    await open();
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());
    await leave();
    server.letGo("LIST");
    await quiet();
    server.restarted();
    later(60_000);
    await mount();
    await until("the paths", () => paths() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("while the lists are being put together: the finished paths wait in the kept question, and no AI is asked again", async () => {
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
    await until("the paths", () => paths() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });
});

describe("reload while the AIs are still writing, at the edges", () => {
  it("before any list was asked for (the first AI still plans them): the lists are asked for once, when the page is back", async () => {
    await open();
    server.hold("ANGLES");
    await mount();
    await ask(A);
    await until("the question to be kept", keptHere);
    await leave();
    server.letGo("ANGLES");
    await quiet();
    expect(server.asked("LIST")).toBe(0);
    await mount();
    await until("the paths", () => paths() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });

  it("a server from before this change: a reload still waits for the same AIs, and a page away too long opens as it did, asking nothing", async () => {
    await open(false);
    server.hold("LIST");
    await mount();
    await ask(A);
    await until("the AIs to be asked", () => server.asked("LIST") === 5 && keptHere());
    await reload();
    server.letGo("LIST");
    await until("the paths", () => paths() === 5);
    await quiet();
    expect(bought()).toEqual(ONE_READING);

    server.hold("LIST");
    await back();
    await ask(B);
    await until("B's AIs to be asked", () => server.asked("LIST") === 10 && keptHere());
    await quiet();
    await leave();
    server.letGo("LIST");
    await quiet();
    later();
    await mount();
    await until("step 2 again", onStepTwo);
    await quiet();
    expect(paths()).toBe(0);
    expect(server.asked("LIST")).toBe(10);
    expect(server.asked("MERGE")).toBe(1);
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
    await until("the paths", () => paths() === 5);
    await until("the questions", () => says("Up to 2050"));
    await click([...host!.querySelectorAll("button")].find((one) => one.textContent?.trim() === "Up to 2050")!);
    await turn(1_300);
    expect(says("changed in another window")).toBe(false);
    await leave();
    later();
    await mount();
    await until("the paths", () => paths() === 5);
    expect([...host!.querySelectorAll("button[aria-pressed='true'], [role='radio'][aria-checked='true']")].some((one) => one.textContent?.includes("Up to 2050"))).toBe(true);
    await quiet();
    expect(bought()).toEqual(ONE_READING);
  });
});

describe("the same question typed again", () => {
  it("later, with other spaces and capitals: the kept question opens with its paths, and no AI is asked", async () => {
    await open();
    await mount();
    await ask(A);
    await until("the paths", () => paths() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await until("the paths to be kept", () => (server.store.rows.values().next().value?.revision ?? 0) >= 2);
    await quiet();

    later();
    await newTab();
    await ask("  should the town build a second   ferry pier before next summer?");
    await until("the paths", () => paths() === 5);
    await until("the questions", () => says(CLARIFY_WHEN));
    await quiet();
    expect(bought()).toEqual(ONE_READING);
    expect(kept()).toBe(1);
  });

  it("question A, then B, then A: A's paths come back, and only B was asked in between", async () => {
    await open();
    await mount();
    await ask(A);
    await until("A's paths", () => paths() === 5 && says(CLARIFY_WHEN));
    await back();
    await ask(B);
    await until("B's paths", () => server.asked("MERGE") === 2 && paths() === 5);
    await quiet();
    await back();
    later();
    await ask(A);
    await until("A's paths", () => paths() === 5);
    await quiet();
    expect(bought()).toEqual({ ANGLES: 2, LIST: 10, MERGE: 2, CLARIFY: 2 });
    expect(kept()).toBe(2);
  });
});
