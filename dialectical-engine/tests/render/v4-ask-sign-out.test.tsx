// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, warmCrisisCheck } from "@debateai/contract";

/*
 * The words of a person's question after they sign out: on a shared computer the next person finds none of them, in the box, in the tab's
 * storage, in the address or with the browser's Back. The ask page and its session gate are the real ones; the server, the consent and the
 * account's parts of the header are stood in. Every text is made up.
 */
const server = vi.hoisted(() => ({ who: "maria" as string | null, lists: 0, opened: [] as string[] }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/debates", useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/v4/V4QuotaPill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/ui/components/v4/V4QuotaPill.js")>()), V4QuotaPill: () => null
}));
vi.mock("@/components/SensitiveDataConsent", () => ({
  isSensitiveDataConsentRefusal: () => false,
  useSensitiveDataConsent: () => ({ ensureConsent: async () => true, declined: false, dialog: null })
}));
vi.mock("@/lib/ageConfirmation", () => ({ ageConfirmationRequired: async () => false, ageConfirmationHref: () => "#age" }));
vi.mock("@/lib/api", () => {
  const signedIn = async (): Promise<{ asker_id: string }> => {
    if (server.who === null) throw new ContractHttpError("REQUEST_REFUSED" as never, 401, "SESSION_REQUIRED" as never);
    return { asker_id: server.who };
  };
  const never = (): Promise<never> => new Promise(() => undefined);
  return {
    COOKIE_SESSION_MARKER: "cookie", validateSession: signedIn, createDebate: never, forgetEndedSession: () => undefined,
    heldSessionCookie: () => null, holdsNoSession: () => server.who === null,
    contractClient: {
      readSession: signedIn, getLegalStatus: async () => ({ must_accept: [] }),
      readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }), readDigLinks: async () => ({ parent: null, children: [] }),
      readReadingLevel: async () => ({ reading_level: "plain" }), saveReadingLevel: async () => ({ reading_level: "plain" }),
      getAskRoom: async () => ({ room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS",
        start_step: { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] } }),
      // Next asks an AI for the check of the question; "Show me the paths" asks for the lists. Either is one call to an AI.
      clarifyAsk: async () => ({ source: "NONE" }), startPathCheck: () => { server.lists += 1; return never(); },
      startPathLists: () => { server.lists += 1; return never(); },
      startPathMerge: never, startPathCombine: never, startPathFit: never,
      openSavedQuestion: async (id: string) => { server.opened.push(id); throw new ContractHttpError("REQUEST_REFUSED" as never, 404, "NOT_FOUND" as never); }
    }
  };
});

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";
import { announceSessionChange, installSessionChangeReceiver } from "../../apps/ui/components/support/sessionChange.js";
import { endSession } from "../../apps/ui/lib/endSession.js";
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
async function mount(): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<V4AskClient catalog={messages("v4")} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")}
    billingCatalog={messages("billing")} locale="en" crisisCountryHint={null} initialQuestion="" initialLevel="plain" />));
  await settle();
}
async function leave(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
}
const box = (): HTMLTextAreaElement => host!.querySelector<HTMLTextAreaElement>(".a4AskQuestion textarea")!;
async function back(): Promise<void> {
  const moved = new Promise((done) => { window.addEventListener("popstate", done, { once: true }); });
  await act(async () => { window.history.back(); await moved; });
  await settle();
}
/** Everything a person at this computer can read of the page and its tab. */
const everything = (): string => [document.body.innerHTML, ...[...document.querySelectorAll("textarea")].map((one) => one.value),
  JSON.stringify({ ...window.sessionStorage }), JSON.stringify({ ...window.localStorage }), JSON.stringify(window.history.state), window.location.href].join("\n");
async function toStepTwo(): Promise<void> {
  await mount();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), Q);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
  await act(async () => { host!.querySelector<HTMLButtonElement>(".a4AskActions .a4StartBarNext")!.click(); });
  await settle();
  expect(host!.querySelector(".a4AskReadTitle")).not.toBeNull();
  expect(server.lists).toBe(1);
  expect(JSON.stringify({ ...window.sessionStorage })).toContain(Q);
}

beforeEach(() => {
  freshTab();
  server.who = "maria";
  server.lists = 0;
  server.opened = [];
  window.history.pushState(null, "", "/debates");
});
afterEach(async () => {
  await leave();
  vi.restoreAllMocks();
});

describe("the question's words after a sign-out", () => {
  const ways: readonly (readonly [string, () => Promise<unknown>])[] = [
    ["on this page", () => endSession({ logout: async () => undefined as never }, { redirectTo: null })],
    ["in another tab, which this one hears of", async () => { announceSessionChange(); }]
  ];
  for (const [where, signOut] of ways) {
    it(`signed out ${where}: the page starts afresh, and Back shows no words`, async () => {
      await toStepTwo();
      server.who = null;
      await act(async () => { await signOut(); });
      await settle();
      expect(everything()).not.toContain(Q);
      expect(box().value).toBe("");
      expect(window.location.search).toBe("");
      await back();
      expect(everything()).not.toContain(Q);
      expect(box().value).toBe("");
      expect(server.lists).toBe(1);
    });
  }

  it("one tab left open, two people one after another, both signing in and out elsewhere: neither one's question stays on screen", async () => {
    const elsewhere = async (who: string | null): Promise<void> => {
      server.who = who;
      await act(async () => { announceSessionChange(); });
      await settle();
    };
    const type = async (words: string): Promise<void> => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      expect(box().value).toBe(words);
    };
    await mount();
    // Typed only: no Next, so the tab's storage never had it.
    await type(Q);
    await elsewhere(null);
    expect(everything()).not.toContain(Q);
    await elsewhere("ion");
    const his = "Should I leave my own job in May?";
    await type(his);
    await elsewhere("ion");
    expect(box().value).toBe(his);
    await elsewhere(null);
    expect(everything()).not.toContain(his);
    expect(box().value).toBe("");
  });

  it("words only typed, with no Next: gone too when another person takes the first one's place in one go, or the browser brings the page back after a sign-out", async () => {
    const ways: readonly (readonly [string, string | null, () => void])[] = [
      ["another person at once", "ion", () => { announceSessionChange(); }],
      ["brought back", null, () => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); }]
    ];
    const uninstall = installSessionChangeReceiver();
    for (const [how, who, happens] of ways) {
      freshTab();
      server.who = "maria";
      await mount();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), Q);
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
      expect(window.sessionStorage, how).toHaveLength(0);
      server.who = who;
      await act(async () => { happens(); });
      await settle();
      expect(everything(), how).not.toContain(Q);
      expect(box().value, how).toBe("");
      await leave();
    }
    uninstall();
  });

  it("signed out while the tab showed nothing of the site: a page opened from its history has no words, for no one and for the next person", async () => {
    await toStepTwo();
    await leave();
    for (const who of [null, "ion"]) {
      resetTabKept();
      server.who = who;
      await mount();
      expect(everything()).not.toContain(Q);
      expect(box().value).toBe("");
      await leave();
    }
    // Nor for the person themselves later: it went as the page loaded for someone else.
    resetTabKept();
    server.who = "maria";
    await mount();
    expect(everything()).not.toContain(Q);
    expect(server.lists).toBe(1);
  });

  it("the same person after a plain reload: the words are back, and no AI is asked", async () => {
    await toStepTwo();
    await leave();
    resetTabKept();
    await mount();
    expect(box().value).toBe(Q);
    expect(server.lists).toBe(1);
  });
});
