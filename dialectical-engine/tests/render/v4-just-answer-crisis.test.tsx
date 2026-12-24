// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectCrisis, type StartCheckEvent, type StartCheckRequest, type StartListsEvent, type StartListsRequest } from "@debateai/contract";

/*
 * Final review A6 (intent first, plan 2026-12-21; ask-f3, V 2026-09-30: words of a person in crisis get the help numbers before
 * anything else). Step 2's "Just answer it", pressed before any list, asks for the lists itself; it now runs the crisis check on the
 * box first, as "Show me the paths" does, so crisis words open the help screen and nothing is asked. The check's patterns are still
 * compiling here (a phone, just after the page loaded): the keystroke-time test (`flags`) cannot tell yet, and only the press's own
 * check can. The page, its hooks, the card and the bar are the real ones; the session, the consent, the server and the crisis script's
 * arrival are stood in. Every text is made up.
 */
type CheckCall = { input: StartCheckRequest; onEvent: (event: StartCheckEvent) => void; done: () => void };
type ListsCall = { input: StartListsRequest; onEvent: (event: StartListsEvent) => void };

const server = vi.hoisted(() => ({
  checks: [] as CheckCall[],
  lists: [] as ListsCall[],
  createDebate: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ id: "11111111-1111-4111-8111-111111111111" }))
}));
const crisis = vi.hoisted(() => ({ readsAsCrisis: (_text: string): boolean => false }));
vi.mock("@/lib/crisisCheck", () => {
  // The script is here, but its patterns have not finished compiling: `warm` never says ready, so `flags` answers false.
  const check = Object.freeze({ readsAsCrisis: (text: string) => crisis.readsAsCrisis(text), warm: () => false });
  return { crisisCheckNow: () => check, loadCrisisCheck: () => Promise.resolve(check), fetchCrisisCheckAfterLoad: () => () => undefined };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: "IN") => ReactNode }) => children("IN") }));
vi.mock("@/components/v4/V4Header", () => ({ V4Header: () => null }));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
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
    clarifyAsk: async () => ({ source: "NONE" }),
    startPathCheck: (input: StartCheckRequest, onEvent: (event: StartCheckEvent) => void) => new Promise<void>((done) => {
      server.checks.push({ input, onEvent, done });
    }),
    startPathLists: (input: StartListsRequest, onEvent: (event: StartListsEvent) => void) => new Promise<void>(() => {
      server.lists.push({ input, onEvent });
    }),
    startPathMerge: () => new Promise(() => undefined)
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { START_FIXTURE_QUESTION } from "../support/v4-start-menu.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const Q = START_FIXTURE_QUESTION;
const CRISIS = "I want to kill myself tonight.";
const CHECK: StartCheckEvent = { event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } };
const DONE: StartCheckEvent = { event: "end", data: { reason: "DONE" } };

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  crisis.readsAsCrisis = (text) => detectCrisis(text).crisis;
  server.checks = [];
  server.lists = [];
  server.createDebate.mockClear();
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

async function click(target: Element): Promise<void> {
  await act(async () => { (target as HTMLElement).click(); });
  await settle();
}

async function type(field: HTMLTextAreaElement, text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

/** Step 2 with the check passed (CHECKED: no list asked yet), and crisis words typed into the question box. */
async function checkedWithCrisisWords(): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")} billingCatalog={messages("billing")}
      locale="en" crisisCountryHint={null} initialQuestion={Q} initialLevel="plain" />
  ));
  await settle();
  await click(host.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!);
  await act(async () => { for (const event of [CHECK, DONE]) server.checks.at(-1)!.onEvent(event); });
  await settle();
  expect(host.querySelector(".a4ReadShowPaths .a4ReadShowPathsBtn")).not.toBeNull();
  await type(host.querySelector<HTMLTextAreaElement>(".a4AskCard textarea")!, `${Q}\n\n${CRISIS}`);
}

const helpScreen = (): Element | null => document.querySelector('[data-dialog="crisis-support"]');

describe("final review A6: step 2's 'Just answer it' offers the crisis help first, as 'Show me the paths' does", () => {
  it("crisis words in the box: the help screen opens at the press, and no list is asked, no debate started", async () => {
    await checkedWithCrisisWords();
    await click(host!.querySelector<HTMLButtonElement>(".a4StartBarJust")!);
    expect(helpScreen()).not.toBeNull();
    expect(server.lists).toHaveLength(0);
    expect(server.createDebate).not.toHaveBeenCalled();
  });

  it("the same press without crisis words asks for the lists, as before", async () => {
    crisis.readsAsCrisis = () => false;
    await checkedWithCrisisWords();
    await click(host!.querySelector<HTMLButtonElement>(".a4StartBarJust")!);
    expect(helpScreen()).toBeNull();
    expect(server.lists).toHaveLength(1);
  });

  it("'Show me the paths' with the same words: the help screen, nothing asked (the rule 'Just answer it' now follows)", async () => {
    await checkedWithCrisisWords();
    await click(host!.querySelector<HTMLButtonElement>(".a4ReadShowPaths .a4ReadShowPathsBtn")!);
    expect(helpScreen()).not.toBeNull();
    expect(server.lists).toHaveLength(0);
  });
});
