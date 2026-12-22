// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";

/*
 * What this browser tab keeps of a person's work: one item, theirs alone, emptied at a sign-out wherever it was heard, and never written
 * again before the page is loaded anew. Every text is made up.
 */
const session = vi.hoisted(() => ({ who: "maria" as string | null | "UNREAD", reads: 0, hold: null as Promise<void> | null }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<Record<string, unknown>>();
  return { ...real, contractClient: { readSession: async () => {
    session.reads += 1;
    if (session.hold !== null) await session.hold;
    if (session.who === "UNREAD") throw new TypeError("offline");
    if (session.who === null) throw new ContractHttpError("REQUEST_REFUSED" as never, 401, "SESSION_REQUIRED" as never);
    return { asker_id: session.who };
  } } };
});

import {
  boxesKeptInTab, keepBoxesInTab, keepWordsInTab, onTabForgotten, resetTabKept, TAB_KEPT_ITEM, tabKeptReady, wordsKeptInTab
} from "../../apps/ui/lib/v4/tabKept.js";
import { announceSessionChange, installSessionChangeReceiver, SESSION_CHANGE_CHANNEL } from "../../apps/ui/components/support/sessionChange.js";
import { endSession } from "../../apps/ui/lib/endSession.js";

const WORDS = "Should my own clinic close its night ward?";
const BOX = { kept: [["box|run|path", { words: { question: "My private worry" } }]] };
const item = (): string | null => window.sessionStorage.getItem(TAB_KEPT_ITEM);
const settle = async (): Promise<void> => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); };
/** The same tab, its page loaded anew. */
const reload = async (): Promise<void> => {
  resetTabKept();
  await tabKeptReady();
};

beforeEach(() => {
  session.who = "maria";
  session.reads = 0;
  session.hold = null;
  resetTabKept();
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

async function keepBoth(): Promise<string> {
  const key = keepWordsInTab(WORDS);
  keepBoxesInTab(BOX);
  await settle();
  expect(item()).toContain(WORDS);
  expect(item()).toContain("My private worry");
  return key;
}

describe("what a tab keeps comes back after a reload", () => {
  it("in one item of the tab's own storage and nowhere else, for the person who wrote it", async () => {
    const key = await keepBoth();
    expect(Object.keys(window.sessionStorage)).toEqual([TAB_KEPT_ITEM]);
    expect(window.localStorage).toHaveLength(0);
    await reload();
    expect(wordsKeptInTab(key)).toBe(WORDS);
    expect(boxesKeptInTab()).toEqual(BOX);
    expect(tabKeptReady()).toBeNull();
  });

  it("nothing of it is there to show before the server has said who is signed in", async () => {
    const key = await keepBoth();
    let answer = (): void => undefined;
    session.hold = new Promise((resolve) => { answer = resolve; });
    resetTabKept();
    const ready = tabKeptReady();
    await settle();
    expect(wordsKeptInTab(key)).toBeNull();
    expect(boxesKeptInTab()).toBeNull();
    answer();
    await ready;
    expect(wordsKeptInTab(key)).toBe(WORDS);
  });

  it("the server could not be asked: nothing is shown and nothing is lost, and it is asked again a moment later", async () => {
    const key = await keepBoth();
    vi.useFakeTimers();
    session.who = "UNREAD";
    resetTabKept();
    const ready = tabKeptReady();
    await vi.advanceTimersByTimeAsync(500);
    expect(wordsKeptInTab(key)).toBeNull();
    expect(item()).toContain(WORDS);
    session.who = "maria";
    await vi.advanceTimersByTimeAsync(1_000);
    await ready;
    expect(wordsKeptInTab(key)).toBe(WORDS);
  });

  it("the same words have one key, the newest twenty stay, and an item of another shape is as none", async () => {
    const first = keepWordsInTab("Question 0?");
    expect(keepWordsInTab("Question 0?")).toBe(first);
    for (let no = 1; no <= 20; no += 1) keepWordsInTab(`Question ${String(no)}?`);
    expect(wordsKeptInTab(first)).toBeNull();
    for (const text of ["{", "7", JSON.stringify({ v: 2, owner: "maria", words: { a: WORDS } }), JSON.stringify({ v: 1, words: { a: WORDS } })]) {
      window.sessionStorage.setItem(TAB_KEPT_ITEM, text);
      await reload();
      expect(wordsKeptInTab("a"), text).toBeNull();
    }
  });

  it("a page that could not write it (no storage, no room) goes on from memory", async () => {
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const key = keepWordsInTab(WORDS);
    await settle();
    expect(wordsKeptInTab(key)).toBe(WORDS);
    full.mockRestore();
  });
});

describe("a sign-out empties it, for good", () => {
  const client = { logout: async () => { session.who = null; return undefined as never; } };

  it("on the page where the person signs out: the item and the memory, at once", async () => {
    const key = await keepBoth();
    const told = vi.fn();
    const stop = onTabForgotten(told);
    await endSession(client, { redirectTo: null });
    expect(window.sessionStorage).toHaveLength(0);
    expect(wordsKeptInTab(key)).toBeNull();
    expect(boxesKeptInTab()).toBeNull();
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });

  it("from a page that never used it (settings): the item of this tab is emptied all the same", async () => {
    await keepBoth();
    resetTabKept();
    await endSession({ logout: client.logout }, { redirectTo: null });
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("heard from another tab: taken out at once, before the server is asked, and forgotten once it says no one is signed in", async () => {
    const key = await keepBoth();
    const stop = installSessionChangeReceiver();
    session.who = null;
    const other = new BroadcastChannel(SESSION_CHANGE_CHANNEL);
    other.postMessage({ type: "session-change" });
    await vi.waitFor(() => { expect(item()).toBeNull(); });
    await vi.waitFor(() => { expect(wordsKeptInTab(key)).toBeNull(); });
    other.close();
    stop();
  });

  it("nothing is kept again until the page is loaded anew, whoever signs in meanwhile, and never under another person", async () => {
    await keepBoth();
    session.who = null;
    announceSessionChange();
    await settle();
    keepBoxesInTab(BOX);
    keepWordsInTab(WORDS);
    await settle();
    expect(item()).toBeNull();
    session.who = "ion";
    announceSessionChange();
    await settle();
    keepBoxesInTab(BOX);
    keepWordsInTab(WORDS);
    await settle();
    expect(item()).toBeNull();
    await reload();
    keepWordsInTab("Ion's own question?");
    await settle();
    expect(JSON.parse(item()!)).toMatchObject({ owner: "ion" });
    expect(item()).not.toContain(WORDS);
    expect(item()).not.toContain("My private worry");
  });

  it("another person signed in, in one go: nothing of the first one's is written under their id", async () => {
    await keepBoth();
    session.who = "ion";
    announceSessionChange();
    keepBoxesInTab(BOX);
    await settle();
    expect(item()).toBeNull();
  });

  it("a tab that heard nothing (asleep, or closed with the browser): the item goes as the page loads for no one, or for another person", async () => {
    for (const who of [null, "ion"]) {
      session.who = "maria";
      resetTabKept();
      const key = await keepBoth();
      session.who = who;
      await reload();
      expect(item(), String(who)).toBeNull();
      expect(wordsKeptInTab(key)).toBeNull();
      expect(boxesKeptInTab()).toBeNull();
    }
  });

  it("the server cannot say who is signed in after the message: it is let go, not kept on a guess", async () => {
    await keepBoth();
    session.who = "UNREAD";
    announceSessionChange();
    await settle();
    expect(item()).toBeNull();
    expect(boxesKeptInTab()).toBeNull();
  });
});

it("a change that was no sign-out (the same person, a new sign-in method in another tab) loses nothing", async () => {
  const key = await keepBoth();
  const told = vi.fn();
  const stop = onTabForgotten(told);
  announceSessionChange();
  expect(item()).toBeNull();
  await settle();
  expect(item()).toContain(WORDS);
  expect(item()).toContain("My private worry");
  expect(wordsKeptInTab(key)).toBe(WORDS);
  expect(told).not.toHaveBeenCalled();
  stop();
  // Also in a tab whose page has not read it.
  resetTabKept();
  announceSessionChange();
  await settle();
  expect(item()).toContain(WORDS);
});
