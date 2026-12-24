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
  boxesKeptInTab, keepBoxesInTab, keepWordsInTab, onTabForgotten, resetTabKept, TAB_KEPT_ITEM, tabIsOfRead, tabKeptReady, wordsKeptInTab
} from "../../apps/ui/lib/v4/tabKept.js";
import { announceSessionChange, installSessionChangeReceiver, SESSION_CHANGE_CHANNEL } from "../../apps/ui/components/support/sessionChange.js";
import { endSession } from "../../apps/ui/lib/endSession.js";
import { signInDialogIsOver, signInDialogOpens } from "../../apps/ui/lib/signInMoment.js";
import { bringDigKeptBack, digKeptBack, digWordsOf, dropDigKept, keepDigWords, openDigKept, resetDigKept, writeDigKept } from "../../apps/ui/lib/v4/digKept.js";

const WORDS = "Should my own clinic close its night ward?";
const BOX = { kept: [["box|run|path", { tried: { id: "try-1", at: 1 }, at: 1, open: false, briefs: [], words: { question: "My private worry" } }]] };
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
  resetDigKept();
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

  it("a read of the page's own says whose it is; one that began before a change of session says nothing", async () => {
    const key = await keepBoth();
    resetTabKept();
    tabIsOfRead()({ asker_id: "maria" });
    expect(wordsKeptInTab(key)).toBe(WORDS);
    expect(tabKeptReady()).toBeNull();
    expect(session.reads).toBe(1);
    resetTabKept();
    const old = tabIsOfRead();
    announceSessionChange();
    old({ asker_id: "maria" });
    expect(wordsKeptInTab(key)).toBeNull();
    expect(item()).toBeNull();
    // Also where the tab held nothing: what the next person writes is never kept under the name of the one before.
    window.sessionStorage.clear();
    resetTabKept();
    const before = tabIsOfRead();
    session.who = "ion";
    announceSessionChange();
    before({ asker_id: "maria" });
    keepWordsInTab(WORDS);
    await settle();
    expect(item()).toContain('"owner":"ion"');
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

describe("the server cannot say for a while who is signed in, as the page loads", () => {
  const [FIRST, SECOND] = ["box|run|first", "box|run|second"];
  /** Maria's first box in the tab; the page loads anew and goes on without an answer; a second box is opened and written in. */
  async function goesOnWithoutAnswer(): Promise<string> {
    const key = keepWordsInTab(WORDS);
    openDigKept(FIRST);
    keepDigWords(FIRST, { question: "My private worry" });
    writeDigKept();
    await settle();
    expect(item()).toContain("My private worry");
    vi.useFakeTimers();
    session.who = "UNREAD";
    resetTabKept();
    resetDigKept();
    bringDigKeptBack();
    expect(digKeptBack()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(4_100);
    expect(digKeptBack()).toBeNull();
    openDigKept(SECOND);
    keepDigWords(SECOND, { question: "My second worry" });
    await vi.advanceTimersByTimeAsync(400);
    // The first is where it was, the second in memory: neither is shown to be anyone's yet.
    expect(digWordsOf(FIRST)).toBeNull();
    expect(item()).toContain("My private worry");
    expect(item()).not.toContain("My second worry");
    return key;
  }

  it("the same person after all: both boxes are there, in the page and in the tab, and the question's words too", async () => {
    const key = await goesOnWithoutAnswer();
    session.who = "maria";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(digWordsOf(FIRST)).toEqual({ question: "My private worry" });
    expect(digWordsOf(SECOND)).toEqual({ question: "My second worry" });
    expect(wordsKeptInTab(key)).toBe(WORDS);
    for (const text of [WORDS, "My private worry", "My second worry"]) expect(item()).toContain(text);
  });

  it("another person: the first one's box and words go unseen, and what was written since is the other's own", async () => {
    const key = await goesOnWithoutAnswer();
    session.who = "ion";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(digWordsOf(FIRST)).toBeNull();
    expect(wordsKeptInTab(key)).toBeNull();
    expect(JSON.parse(item()!)).toMatchObject({ owner: "ion" });
    expect(item()).toContain("My second worry");
    for (const text of [WORDS, "My private worry"]) expect(item()).not.toContain(text);
  });

  it("no one: nothing of it is left in the tab, and nothing is written", async () => {
    await goesOnWithoutAnswer();
    session.who = null;
    await vi.advanceTimersByTimeAsync(10_000);
    keepDigWords(SECOND, { question: "Another" });
    await vi.advanceTimersByTimeAsync(400);
    expect(digWordsOf(FIRST)).toBeNull();
    expect(item()).toBeNull();
  });

  it("the same box opened again meanwhile: what was written since stays, the rest comes back; a box whose dig started meanwhile does not", async () => {
    await goesOnWithoutAnswer();
    openDigKept(FIRST);
    keepDigWords(FIRST, { question: null, editing: false, answers: [["When?", { answer: "In winter", other: false }]] });
    session.who = "maria";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(digWordsOf(FIRST)).toEqual({ question: "My private worry", editing: false, answers: [["When?", { answer: "In winter", other: false }]] });
    vi.useRealTimers();
    resetTabKept();
    resetDigKept();
    window.sessionStorage.clear();
    session.who = "maria";
    await goesOnWithoutAnswer();
    openDigKept(FIRST);
    dropDigKept(FIRST);
    session.who = "maria";
    await vi.advanceTimersByTimeAsync(10_000);
    expect(digWordsOf(FIRST)).toBeNull();
    expect(item()).not.toContain("My private worry");
  });

  it("the answer is slow, not missing: the page goes on after 4 seconds all the same, and both boxes are there once it comes", async () => {
    await keepBoth();
    vi.useFakeTimers();
    let answer = (): void => undefined;
    session.hold = new Promise((resolve) => { answer = resolve; });
    resetTabKept();
    resetDigKept();
    bringDigKeptBack();
    await vi.advanceTimersByTimeAsync(3_900);
    expect(digKeptBack()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect(digKeptBack()).toBeNull();
    openDigKept(SECOND);
    keepDigWords(SECOND, { question: "My second worry" });
    await vi.advanceTimersByTimeAsync(20_000);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    for (const text of ["My private worry", "My second worry"]) expect(item()).toContain(text);
  });

  it("it stops asking after a while, and asks again with the next thing it keeps", async () => {
    await goesOnWithoutAnswer();
    await vi.advanceTimersByTimeAsync(300_000);
    const before = session.reads;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(session.reads).toBe(before);
    session.who = "maria";
    keepDigWords(SECOND, { question: "My second worry, longer" });
    await vi.advanceTimersByTimeAsync(400);
    for (const text of ["My private worry", "My second worry, longer"]) expect(item()).toContain(text);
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
    vi.useFakeTimers();
    const told = vi.fn();
    const stop = onTabForgotten(told);
    session.who = "UNREAD";
    announceSessionChange();
    await settle();
    expect(item()).toBeNull();
    // A read that failed for a moment loses nothing.
    await vi.advanceTimersByTimeAsync(500);
    expect(told).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(told).toHaveBeenCalledTimes(1);
    expect(item()).toBeNull();
    expect(boxesKeptInTab()).toBeNull();
    stop();
  });

  it("two changes heard one right after the other, the same person still there: nothing is lost", async () => {
    const key = await keepBoth();
    resetTabKept();
    announceSessionChange();
    announceSessionChange();
    await settle();
    expect(wordsKeptInTab(key)).toBe(WORDS);
    expect(item()).toContain("My private worry");
  });
});

describe("what is on screen, for a person who is gone", () => {
  let told: ReturnType<typeof vi.fn<() => void>>;
  let stop = (): void => undefined;
  beforeEach(() => {
    told = vi.fn<() => void>();
    stop = onTabForgotten(told);
  });
  afterEach(() => { stop(); });
  const change = async (who: string | null): Promise<void> => {
    session.who = who;
    announceSessionChange();
    await settle();
  };

  it("one open tab, several people one after another: the page is told each time one of them is gone, and once when another comes after them", async () => {
    await keepBoth();
    await change(null);
    expect(told).toHaveBeenCalledTimes(1);
    for (const [who, times] of [["ion", 2], ["ion", 2], [null, 3], [null, 3], ["maria", 4], ["ion", 5], [null, 6]] as const) {
      await change(who);
      expect(told, String(who)).toHaveBeenCalledTimes(times);
      keepWordsInTab("Typed since?");
      await settle();
      expect(item()).toBeNull();
    }
  });

  it.each([["maria", 0], ["ion", 1], [null, 1]] as const)(
    "while the sign-in dialog is open, another account comes and is signed out, and the page is told nothing; then %s is there", async (last, times) => {
      const key = await keepBoth();
      signInDialogOpens();
      await change("ion");
      await endSession({ logout: async () => { session.who = null; } } as never, { redirectTo: null });
      await settle();
      expect(told).not.toHaveBeenCalled();
      expect(item()).toBeNull();
      await change(last);
      expect(told).not.toHaveBeenCalled();
      signInDialogIsOver();
      await settle();
      expect(told).toHaveBeenCalledTimes(times);
      expect(wordsKeptInTab(key)).toBe(times === 0 ? WORDS : null);
      expect(item() === null).toBe(times === 1);
    });

  it("a page that kept nothing is told as well, once the person it was for is gone; a visitor's page is not when someone signs in", async () => {
    await tabKeptReady();
    await change(null);
    expect(told).toHaveBeenCalledTimes(1);
    resetTabKept();
    await tabKeptReady();
    await change("ion");
    expect(told).toHaveBeenCalledTimes(1);
    await change(null);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("brought back whole by the browser after a sign-out on a later page: nothing is written into the tab again, and the page is told", async () => {
    for (const who of [null, "ion"]) {
      session.who = "maria";
      resetTabKept();
      told.mockClear();
      await keepBoth();
      const uninstall = installSessionChangeReceiver();
      window.sessionStorage.clear();
      session.who = who;
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
      keepBoxesInTab(BOX);
      expect(item()).toBeNull();
      await settle();
      expect(item(), String(who)).toBeNull();
      expect(told, String(who)).toHaveBeenCalledTimes(1);
      uninstall();
    }
  });

  it("brought back for the same person, also while the server cannot be asked: nothing is lost and nothing is let go", async () => {
    const key = await keepBoth();
    vi.useFakeTimers();
    const uninstall = installSessionChangeReceiver();
    session.who = "UNREAD";
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    keepWordsInTab("Typed since?");
    await vi.advanceTimersByTimeAsync(600_000);
    expect(told).not.toHaveBeenCalled();
    expect(item()).not.toContain("Typed since?");
    session.who = "maria";
    await vi.advanceTimersByTimeAsync(30_000);
    for (const text of [WORDS, "My private worry", "Typed since?"]) expect(item()).toContain(text);
    expect(wordsKeptInTab(key)).toBe(WORDS);
    expect(told).not.toHaveBeenCalled();
    uninstall();
  });

  it("brought back after a later page of the same tab kept a box of its own: both stay", async () => {
    openDigKept("box|run|here");
    keepDigWords("box|run|here", { question: "Of this page" });
    bringDigKeptBack();
    writeDigKept();
    await settle();
    const uninstall = installSessionChangeReceiver();
    const mine = JSON.parse(item()!) as { boxes: { kept: unknown[] } };
    const later = ["box|run|later", { tried: { id: "try-2", at: 2 }, at: 2, open: true, briefs: [], words: { question: "Of the later page" } }];
    window.sessionStorage.setItem(TAB_KEPT_ITEM, JSON.stringify({ ...mine, boxes: { kept: [...mine.boxes.kept, later] } }));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    keepDigWords("box|run|here", { question: "Of this page, longer" });
    await settle();
    writeDigKept();
    for (const text of ["Of this page, longer", "Of the later page"]) expect(item()).toContain(text);
    uninstall();
  });

  it("a visitor's page brought back: nothing is asked and nothing let go", async () => {
    session.who = null;
    await tabKeptReady();
    const reads = session.reads;
    const uninstall = installSessionChangeReceiver();
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await settle();
    expect(session.reads).toBe(reads);
    expect(told).not.toHaveBeenCalled();
    uninstall();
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
