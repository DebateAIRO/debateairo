// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck } from "@debateai/contract";

/*
 * The person leaves while the AI still writes the questions for their question: another person who signs in at this computer sees neither the
 * question nor the late answer, on the page or in what the tab keeps, and nothing is asked in their name. The ask page and its session gate
 * are the real ones; the server, the consent and the account's parts of the header are stood in. Every text is made up.
 */
const server = vi.hoisted(() => ({ who: "maria" as string | null, lists: 0, opened: [] as string[], loads: 0, pageReadsLost: 0 }));
const wait = vi.hoisted(() => ({ calls: [] as { who: string | null; input: unknown; answer: (value: unknown) => void }[], stopped: 0 }));
const router = vi.hoisted(() => ({ push: vi.fn(), pathname: "/debates" }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => router.pathname, useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/v4/V4QuotaPill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/components/v4/V4QuotaPill.js")>()), V4QuotaPill: () => null
}));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationRequired: async () => false, ageConfirmationHref: () => "#age" }));
vi.mock("@/lib/loadPageAnew", () => ({ loadPageForAnotherPerson: async () => { server.loads += 1; } }));
vi.mock("@/lib/api", () => {
  const signedIn = async (): Promise<{ asker_id: string }> => {
    if (server.who === null) throw new ContractHttpError("REQUEST_REFUSED" as never, 401, "SESSION_REQUIRED" as never);
    return { asker_id: server.who };
  };
  const never = (): Promise<never> => new Promise(() => undefined);
  return {
    COOKIE_SESSION_MARKER: "cookie", validateSession: async () => {
      if (server.pageReadsLost === 0) return signedIn();
      server.pageReadsLost -= 1;
      throw new TypeError("Failed to fetch");
    }, createDebate: never, forgetEndedSession: () => undefined,
    heldSessionCookie: () => null, holdsNoSession: () => server.who === null,
    contractClient: {
      readSession: signedIn, getLegalStatus: async () => ({ must_accept: [] }),
      readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }), readDigLinks: async () => ({ parent: null, children: [] }),
      readReadingLevel: async () => ({ reading_level: "plain" }), saveReadingLevel: async () => ({ reading_level: "plain" }),
      getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS",
        start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } }),
      clarifyAsk: (input: unknown, signal?: AbortSignal) => new Promise((answer, reject) => { wait.calls.push({ who: server.who, input, answer }); signal?.addEventListener("abort", () => { wait.stopped += 1; reject(new DOMException("x", "AbortError")); }); }),
      startPathCheck: async (_input: unknown, onEvent: (event: unknown) => void) => {
        onEvent({ event: "check", data: { check_ref: "chk.sig", language: { code: "en", name: "English" }, seats: 4 } });
        onEvent({ event: "end", data: { reason: "DONE" } });
      },
      startPathLists: () => { server.lists += 1; return never(); },
      startPathMerge: never, startPathCombine: never, startPathFit: never,
      openSavedQuestion: async (id: string) => { server.opened.push(id); throw new ContractHttpError("REQUEST_REFUSED" as never, 404, "NOT_FOUND" as never); }
    }
  };
});

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { freshTab } from "../support/v4-tab-kept.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();
const messages = (name: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const Q = "Should I sell my mother's house in the spring?";

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const settle = async (): Promise<void> => { await act(async () => { for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => { setImmediate(done); }); }); };
const askPage = (initialQuestion: string) => <V4AskClient catalog={messages("v4")} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")}
  billingCatalog={messages("billing")} locale="en" crisisCountryHint={null} initialQuestion={initialQuestion} initialLevel="plain" />;
async function mount(initialQuestion = ""): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(askPage(initialQuestion)));
  await settle();
}
async function leave(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
}
const box = (): HTMLTextAreaElement => host!.querySelector<HTMLTextAreaElement>(".a4AskQuestion textarea")!;
/** Everything a person at this computer can read of the page and its tab. */
const everything = (): string => [document.body.innerHTML, ...[...document.querySelectorAll("textarea")].map((one) => one.value),
  JSON.stringify({ ...window.sessionStorage }), JSON.stringify({ ...window.localStorage }), JSON.stringify(window.history.state), window.location.href].join("\n");
/** The same, and what the links on the page and the address say in the way addresses are written. */
const everythingRead = (): string => decodeURIComponent(everything().replaceAll("+", " ").replace(/%(?![0-9A-Fa-f]{2})/gu, "%25"));
async function type(words: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  expect(box().value).toBe(words);
}
/** In another tab somebody signs in, or (null) the person signs out. */
async function elsewhere(who: string | null): Promise<void> {
  server.who = who;
  await act(async () => { announceSessionChange(); });
  await settle();
}
/** What this tab keeps, in its storage, its entry and its address. */
const kept = (): string => decodeURIComponent([JSON.stringify({ ...window.sessionStorage }), JSON.stringify(window.history.state), window.location.href].join(" ").replaceAll("+", " "));

beforeEach(() => {
  freshTab();
  server.who = "maria";
  server.lists = 0;
  server.opened = [];
  server.loads = 0;
  server.pageReadsLost = 0;
  router.pathname = "/debates";
  window.history.pushState(null, "", "/debates");
});
afterEach(async () => {
  await leave();
  vi.restoreAllMocks();
});

describe("the questions still being written when the person leaves", () => {
  const LATE = { source: "AI", questions: [{ text: "Is the house in her name?", answers: ["Yes", "No"] }] };
  const toWait = async (): Promise<void> => {
    wait.calls = [];
    wait.stopped = 0;
    await mount();
    await type(Q);
    await act(async () => { host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!.click(); });
    await settle();
    expect(wait.calls).toHaveLength(1);
  };
  it("another person signs in: the request is stopped, its late answer is not on the page or in the tab, and nothing is asked in their name", async () => {
    await toWait();
    await elsewhere(null);
    await elsewhere("ion");
    await act(async () => { wait.calls[0]!.answer(LATE); });
    await settle();
    expect(everythingRead()).not.toContain("Is the house in her name?");
    expect(everythingRead()).not.toContain(Q);
    expect(wait.stopped).toBe(1);
    expect(wait.calls.filter((call) => call.who === "ion")).toEqual([]);
  });
  it("signed out only: the late answer writes nothing of theirs into the tab, and a reload by another person shows none of it", async () => {
    await toWait();
    await elsewhere(null);
    await act(async () => { wait.calls[0]!.answer(LATE); });
    await settle();
    expect(kept()).not.toContain(Q);
    expect(kept()).not.toContain("Is the house in her name?");
    await leave();
    resetTabKept();
    server.who = "ion";
    await mount();
    expect(everythingRead()).not.toContain(Q);
    expect(everythingRead()).not.toContain("Is the house in her name?");
  });
});
