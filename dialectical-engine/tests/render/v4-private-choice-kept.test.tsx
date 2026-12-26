// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, ContractHttpError, type Answer, type AnswerBranch, type AnswerBranches, type AskParent } from "@debateai/contract";
import { resetDigBoxIds } from "../../apps/ui/lib/v4/beforeStartId.js";
import { digKeptLeaves, openDigKept, resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { DIG_UNDO_MS, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetTabKept, TAB_KEPT_ITEM, tabKeptReady } from "../../apps/ui/lib/v4/tabKept.js";
import type { V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";
import { advance, branch, buttonNamed, buttonsNamed, CATALOG, click, expandBranch, harness, mountMap, openPath as openPathCard, page, panel, PATHS, resetHarness, seededAnswer, settle, tray, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

/*
 * What a person ticks to dig on their own public debate, and the box "Keep these digs private" beside it, stay together: however the page is
 * left and comes back, the ticks return with the choice or not at all, and only a dig that started takes its choice away. Otherwise the next
 * press would send the person's words to a public page. The page's own code and what it keeps in the tab run; its reads and the ask are
 * stand-ins.
 */
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
type Offer = Readonly<{ kind: "ANSWERED"; offered: boolean }> | Readonly<{ kind: "FAILED" }> | null;
const site = vi.hoisted(() => ({ isPublic: true, offer: null as unknown, who: "maria" as string | null, holdSession: null as Promise<void> | null }));
vi.mock("@/lib/v4/publicState", async (original) => {
  const here = { kind: "PUBLIC" as const, publicRef: "f1000000-0000-4000-8000-000000000001" };
  return { ...(await original<Record<string, unknown>>()), usePublicStage: (runId: string | null) => (runId !== null && site.isPublic ? here : null), useOwnerPublicChanges: () => undefined };
});
vi.mock("@/lib/v4/privateCopy", async (original) => ({ ...(await original<Record<string, unknown>>()), usePrivateCopyOfferRead: (on: boolean) => (on ? site.offer : null) }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/contractClient.js")>();
  return { ...real, contractClient: new Proxy(real.contractClient, { get: (target, name, self) => {
    if (name === "readSession") return async () => {
      if (site.holdSession !== null) await site.holdSession;
      if (site.who === null) throw new ContractHttpError("REQUEST_REFUSED" as never, 401, "SESSION_REQUIRED" as never);
      return { asker_id: site.who };
    };
    if (name === "readAnswerIndex") return async () => ({ items: [], open_runs: [], limit: 30, offset: 0, total: 0 });
    if (name === "readOwnerPublicChanges") return () => Promise.reject(new Error("offline"));
    return Reflect.get(target, name, self) as unknown;
  } }) };
});
const OFFERED: Offer = { kind: "ANSWERED", offered: true };

function branchOf(n: number, root: string): AnswerBranch {
  return { path_id: `b${n}`, order: n, title: `Path ${n}`, question: `Question of path ${n}?`, author: "AI_SUGGESTION",
    viewpoints: [{ title: `Path ${n}`, question: `Question of path ${n}?`, own: false }], state: "ARGUED", root_node_id: root,
    outcome: { state: "READY", text: { line: `Line ${n}.`, summary: `Summary ${n}.`, fate: "HELD_UP" }, what_changed: [], view: null, trust: "SURE", rests_on: [] } } as AnswerBranch;
}
const MORE = ["Falling prices", "Building delays", "Water use", "Grid balance"]
  .map((title, at) => ({ more_id: `more-kp0${String(at + 1)}`, title, question: `What about ${title.toLowerCase()}?`, is_new: false }));
function ownAnswer(runId: string): Answer {
  const branches: AnswerBranches = { source: "MENU", width: 3, paths: [branchOf(1, "n-mix"), branchOf(2, "n-renew"), branchOf(3, "n-nuclear")],
    more: MORE, also_raised: [], main_trust: "SURE", carry_on_to_report: false };
  return AnswerSchema.parse({ ...seededAnswer(runId), branches });
}

let runId = "";
const goTo = vi.fn();
async function mount(more: Readonly<{ reload?: true }> = {}): Promise<void> {
  await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true, goTo, ...more });
  await act(async () => { await tabKeptReady(); });
  await settle();
}
async function open(): Promise<void> {
  runId = crypto.randomUUID();
  harness.answer = ownAnswer(runId);
  await mount();
}
/** The page's memory is gone; the tab, its item and its address stay. */
async function gone(): Promise<void> {
  await unmountMap();
  resetDigKept();
  resetTabKept();
  resetDigUndo();
  resetDigBoxIds();
}
async function reload(): Promise<void> {
  await act(async () => { window.dispatchEvent(new Event("pagehide")); });
  await gone();
  await mount({ reload: true });
  await advance(400);
}

const keepBoxes = (): HTMLInputElement[] => [...page().querySelectorAll<HTMLInputElement>("[data-private-copy-keep]")];
const kept = (): readonly boolean[] => keepBoxes().map((box) => box.checked);
const inPanel = (): HTMLInputElement | null => panel().querySelector<HTMLInputElement>("[data-private-copy-keep]");
const cardBoxes = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".mp-pRows input[type=checkbox], [data-pick-box]")];
const cards = (): readonly boolean[] => cardBoxes().slice(0, 4).map((box) => box.checked);
/** The cards of the path in the panel. */
const rows = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".m4Sugs input[type=checkbox]")];
const tick = async (...at: number[]): Promise<void> => { for (const one of at) await click(cardBoxes()[one]!); };
const openPath = async (n: number): Promise<void> => { await click(page().querySelector<HTMLButtonElement>(`[data-path-card="b${String(n)}"] .m4PathCardMain`)!); };
const dig = async (): Promise<void> => { await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!); };
const goes = async (): Promise<void> => { await advance(DIG_UNDO_MS + 300); };
const undo = async (): Promise<void> => {
  await click(buttonsNamed(CATALOG["v4.dig.undo"]!, page().querySelector<HTMLElement>(".m4Undo")!)[0]!);
  await settle();
};
/** The digs sent: whether each asked to be kept private. */
const sentPrivate = (): readonly boolean[] => harness.submit.mock.calls.map((call) => (call[3] as AskParent).keep_private === true);
let started = 0;
const STARTED = (): V4AskOutcome => ({ kind: "STARTED", runId: `f6100000-0000-4000-8000-0000000000${String(10 + (started += 1))}`, onPrivateCopy: true }) as V4AskOutcome;
const REFUSED = { kind: "REFUSED", message: "Not now." } as V4AskOutcome;

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  Object.assign(site, { isPublic: true, offer: OFFERED, who: "maria", holdSession: null });
  started = 0;
  goTo.mockReset();
  resetDigKept();
  resetTabKept();
  resetDigUndo();
  resetDigBoxIds();
  window.sessionStorage.clear();
  harness.submit.mockImplementation(async () => STARTED());
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

/** Two cards under the main question, kept private. */
async function twoCards(): Promise<void> {
  await tick(0, 1);
  await click(keepBoxes()[0]!);
  expect([cards(), kept()]).toStrictEqual([[true, true, false, false], [true]]);
}
/** Pressed again, both are private. */
async function pressedAgainPrivate(count = 2): Promise<void> {
  harness.submit.mockClear();
  await dig();
  await goes();
  expect(sentPrivate()).toStrictEqual(Array.from({ length: count }, () => true));
}

describe("a dig kept private starts, and only its own choice goes", () => {
  it("a box ticked at another place meanwhile stays ticked, and that place's dig is private", async () => {
    await open();
    await openPath(2);
    await click(inPanel()!);
    await dig();
    await openPath(3);
    await click(inPanel()!);
    await goes();
    expect(goTo).toHaveBeenCalledTimes(1);
    expect(inPanel()!.checked).toBe(true);
    await dig();
    await goes();
    expect(sentPrivate()).toStrictEqual([true, true]);
    await openPath(2);
    expect(inPanel()!.checked).toBe(false);
  });

  it("the cards' box stays ticked while another place's private dig starts, and the other way round", async () => {
    await open();
    await twoCards();
    await openPath(2);
    await click(inPanel()!);
    await dig();
    await goes();
    expect(tray()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!.checked).toBe(true);
    await openPath(3);
    await click(inPanel()!);
    const trayDig = [...tray()!.querySelectorAll<HTMLButtonElement>("button.btn, button")].find((one) => (one.textContent ?? "").includes("2"))!;
    await click(trayDig);
    await goes();
    expect(sentPrivate()).toStrictEqual([true, true, true]);
    expect(inPanel()!.checked).toBe(true);
  });

  it("a card ticked while the others wait stays ticked after they start, with the box ticked", async () => {
    await open();
    await twoCards();
    await dig();
    await tick(2);
    await goes();
    expect([cards(), kept()]).toStrictEqual([[false, false, true, false], [true]]);
    await pressedAgainPrivate(1);
  });

  it("one card alone starts: it is no longer ticked, so it cannot be sent again without its choice", async () => {
    await open();
    await tick(0);
    await click(keepBoxes()[0]!);
    await dig();
    await goes();
    expect([cards()[0], kept()]).toStrictEqual([false, []]);
  });
});

describe("the page is loaded again", () => {
  it("cards under the main question: the ticks and the box come back together; the address names neither", async () => {
    await open();
    await twoCards();
    expect(window.location.search).not.toContain("pick");
    await reload();
    expect([cards(), kept()]).toStrictEqual([[true, true, false, false], [true]]);
    await pressedAgainPrivate();
  });

  it("the page ends without a word right after the box was ticked", async () => {
    await open();
    await tick(0, 1);
    await advance(400);
    await click(keepBoxes()[0]!);
    await gone();
    await mount({ reload: true });
    await advance(400);
    expect([cards(), kept()]).toStrictEqual([[true, true, false, false], [true]]);
  });

  it("the same for a path's own box", async () => {
    await open();
    await openPath(2);
    await advance(400);
    await click(inPanel()!);
    await gone();
    await mount({ reload: true });
    await advance(400);
    expect(inPanel()!.checked).toBe(true);
  });

  it("cards ticked on a path", async () => {
    await open();
    await openPath(2);
    await click(rows()[0]!);
    await click(inPanel()!);
    await reload();
    expect([rows()[0]!.checked, inPanel()!.checked]).toStrictEqual([true, true]);
    await pressedAgainPrivate(1);
  });

  it("a path of its own, ticked without cards", async () => {
    await open();
    await openPath(2);
    await click(inPanel()!);
    await reload();
    expect(inPanel()!.checked).toBe(true);
    await pressedAgainPrivate(1);
  });

  /** A card of the main question that an address can name (an open question; the paths left out are never in it). */
  const NAMED = MORE.length;
  const named = (): boolean | undefined => cardBoxes()[NAMED]?.checked;

  it("an older step of the tab's history still names a card: it comes back with the box, and once its dig started not at all", async () => {
    await open();
    await tick(NAMED);
    const before = window.location.href;
    expect(before).toContain("pick");
    await click(keepBoxes()[0]!);
    expect(window.location.search).not.toContain("pick");
    await act(async () => { digKeptLeaves(); });
    await gone();
    window.history.replaceState(null, "", before);
    let answer = (): void => undefined;
    site.holdSession = new Promise((resolve) => { answer = resolve; });
    await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true, goTo, reload: true });
    // What the tab keeps is not here yet: no card is ticked without its box.
    expect(named()).toBe(false);
    answer();
    site.holdSession = null;
    await act(async () => { await tabKeptReady(); });
    await advance(400);
    expect([named(), kept()]).toStrictEqual([true, [true]]);
    await dig();
    await goes();
    expect(sentPrivate()).toStrictEqual([true]);
    await act(async () => { digKeptLeaves(); });
    await gone();
    window.history.replaceState(null, "", before);
    await mount({ reload: true });
    await advance(400);
    expect(named()).toBe(false);
  });

  /** The page is loaded anew at `address` while the server is slow to say who is signed in; the answer returned lets it say so. */
  async function slowly(address: string, more: Readonly<{ privateCopyOn?: boolean }> = {}): Promise<() => Promise<void>> {
    await act(async () => { digKeptLeaves(); });
    await gone();
    window.history.replaceState(null, "", address);
    let answer = (): void => undefined;
    site.holdSession = new Promise((resolve) => { answer = resolve; });
    await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true, goTo, reload: true, ...more });
    return async () => {
      answer();
      site.holdSession = null;
      await settle();
      await advance(400);
    };
  }

  it("an older step of the history, and a server slower than the page waits: the card does not come back before its box can", async () => {
    await open();
    await tick(NAMED);
    const before = window.location.href;
    await click(keepBoxes()[0]!);
    const answers = await slowly(before);
    await advance(6_000);
    expect([named(), kept()]).toStrictEqual([false, []]);
    await answers();
    expect([named(), kept()]).toStrictEqual([true, [true]]);
  });

  it.each([["the same person", "maria"], ["another person", "ion"]] as const)("without the choice, a slow server, and %s: the ticks come back when it has answered", async (_name, who) => {
    await open();
    await tick(NAMED);
    site.who = who;
    const answers = await slowly(window.location.href);
    await advance(6_000);
    expect(named()).toBe(false);
    await answers();
    expect([named(), kept()]).toStrictEqual([true, [false]]);
  });

  it("without private copies the ticks of the address are there at once, however slow the server is", async () => {
    await open();
    await tick(NAMED);
    const answers = await slowly(window.location.href, { privateCopyOn: false });
    expect([named(), kept()]).toStrictEqual([true, []]);
    await answers();
    expect([named(), kept()]).toStrictEqual([true, []]);
  });

  it("a path's box is still ticked after many other dig boxes were opened in the tab", async () => {
    await open();
    await openPath(2);
    await click(inPanel()!);
    for (let n = 0; n < 14; n += 1) {
      await advance(1_000);
      openDigKept(`other|${String(n)}`);
    }
    await reload();
    await openPath(2);
    expect(inPanel()!.checked).toBe(true);
  });

  it("without the choice, an address alone still brings its ticks back", async () => {
    await open();
    await tick(NAMED);
    await gone();
    window.sessionStorage.clear();
    await mount({ reload: true });
    expect([named(), kept()]).toStrictEqual([true, [false]]);
  });
});

describe("the tab goes to Google for a sign-in and comes back", () => {
  const trip = async (ago: number): Promise<void> => {
    harness.submit = vi.fn(() => new Promise<V4AskOutcome>(() => undefined));
    await dig();
    await goes();
    harness.submit = vi.fn<typeof harness.submit>(async () => STARTED());
    const there = await toGoogleAndBack({ purpose: "DIG", pressedAtMs: Date.now() - ago, leave: gone, load: () => mount({ reload: true }) });
    expect(there.left).toBe(true);
    await advance(100);
  };

  it.each([["the cards", true], ["a path", false]] as const)("in time, then Undo: %s, still kept private", async (_name, ofCards) => {
    await open();
    if (ofCards) await twoCards();
    else {
      await openPath(2);
      await click(inPanel()!);
    }
    await trip(0);
    expect(readDigUndo().map((entry) => entry.dig.keepPrivate)).toStrictEqual(ofCards ? [true, true] : [true]);
    await undo();
    if (ofCards) expect(cards()).toStrictEqual([true, true, false, false]);
    expect(kept()).toStrictEqual([true]);
    await pressedAgainPrivate(ofCards ? 2 : 1);
  });

  it.each([["the cards", true], ["a path", false]] as const)("back too late: %s, still kept private, and nothing was sent", async (_name, ofCards) => {
    await open();
    if (ofCards) await twoCards();
    else {
      await openPath(2);
      await click(inPanel()!);
    }
    await trip(31 * 60_000);
    expect(readDigUndo()).toHaveLength(0);
    if (ofCards) expect(cards()).toStrictEqual([true, true, false, false]);
    expect(kept()).toStrictEqual([true]);
    await pressedAgainPrivate(ofCards ? 2 : 1);
  });
});

describe("the page is left for another one of the site while its digs are sent", () => {
  it("one of two cards is refused: back on the map it alone is ticked, with the box", async () => {
    harness.submit.mockReset();
    harness.submit.mockResolvedValueOnce(STARTED()).mockResolvedValueOnce(REFUSED);
    await open();
    await twoCards();
    await dig();
    await unmountMap();
    await goes();
    expect(sentPrivate()).toStrictEqual([true, true]);
    await mount({ reload: true });
    await advance(400);
    expect([cards(), kept()]).toStrictEqual([[false, true, false, false], [true]]);
    harness.submit.mockImplementation(async () => STARTED());
    await pressedAgainPrivate(1);
  });

  it.each([["refused: its box is still ticked", true], ["started: its box is empty", false]] as const)("a path's dig is %s", async (_name, refused) => {
    if (refused) harness.submit.mockResolvedValueOnce(REFUSED);
    await open();
    await openPath(2);
    await click(inPanel()!);
    await dig();
    await unmountMap();
    await goes();
    await mount({ reload: true });
    await advance(400);
    expect(inPanel()!.checked).toBe(refused);
  });
});

describe("Undo and Clear", () => {
  it("a private dig undone from another place: the box of its own place is still ticked", async () => {
    await open();
    await openPath(2);
    await click(inPanel()!);
    await dig();
    await openPath(3);
    await undo();
    await openPath(2);
    expect(inPanel()!.checked).toBe(true);
  });

  it("the cards' digs undone after another path's box was ticked: both boxes are ticked", async () => {
    await open();
    await twoCards();
    await dig();
    await openPath(3);
    await click(inPanel()!);
    await undo();
    expect([inPanel()!.checked, tray()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!.checked]).toStrictEqual([true, true]);
  });

  it("the cards cleared, then Undo: they come back with the box", async () => {
    await open();
    await twoCards();
    await openPath(3);
    await click(buttonNamed(CATALOG["v4.dig.trayClear"]!, tray()!));
    await undo();
    expect(tray()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!.checked).toBe(true);
  });

  it.each([["private", true], ["public", false]] as const)("a card ticked on a path while its %s dig waits, when no box shows: after Undo both go as the first one did", async (_name, isPrivate) => {
    runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId);
    await mount();
    await expandBranch(PATHS.renew);
    const leaves = () => [...branch(PATHS.renew).querySelectorAll<HTMLInputElement>(".m4MapLeafSuggestion input[type=checkbox]")];
    await click(leaves()[0]!);
    await openPathCard(PATHS.renew);
    if (isPrivate) await click(inPanel()!);
    await dig();
    await click(leaves()[1]!);
    await undo();
    expect([leaves().slice(0, 2).map((leaf) => leaf.checked), inPanel()!.checked]).toStrictEqual([[true, true], isPrivate]);
    await dig();
    await goes();
    expect(sentPrivate()).toStrictEqual([isPrivate]);
  });
});

describe("a card ticked on a path whose own box is ticked", () => {
  it("is another dig, so its box asks again, and the path's own is empty when the card is taken off", async () => {
    await open();
    await openPath(2);
    await click(inPanel()!);
    await click(rows()[0]!);
    expect(inPanel()!.checked).toBe(false);
    await click(rows()[0]!);
    expect(inPanel()!.checked).toBe(false);
  });

  it("while the path's private dig waits: after Undo, with the card taken off, the path's box is still ticked", async () => {
    await open();
    await expandBranch(1);
    await openPath(2);
    await click(inPanel()!);
    await dig();
    const leaf = () => [...page().querySelectorAll<HTMLInputElement>(".m4MapLeafOpen input[type=checkbox]")].at(-2)!;
    await click(leaf());
    expect(leaf().checked).toBe(true);
    await undo();
    await click(leaf());
    expect([leaf().checked, inPanel()!.checked]).toStrictEqual([false, true]);
  });
});

describe("the offer of private copies is not known, or not there", () => {
  it.each([["not read yet", null], ["could not be read", { kind: "FAILED" }], ["no longer offered", { kind: "ANSWERED", offered: false }]] as const)(
    "%s after a reload: the box still shows the choice, the press asks for private digs, and only the person's own untick makes them public", async (_name, offer) => {
      await open();
      await twoCards();
      site.offer = offer;
      harness.submit.mockImplementation(async () => REFUSED);
      await reload();
      expect([cards(), kept()]).toStrictEqual([[true, true, false, false], [true]]);
      await pressedAgainPrivate();
      expect([cards(), kept()]).toStrictEqual([[true, true, false, false], [true]]);
      await click(keepBoxes()[0]!);
      expect(kept()).toStrictEqual([]);
      harness.submit.mockClear();
      await dig();
      await goes();
      expect(sentPrivate()).toStrictEqual([false, false]);
    });

  it("a place without the choice shows no box while it is not offered", async () => {
    await open();
    await twoCards();
    site.offer = { kind: "ANSWERED", offered: false };
    await reload();
    await openPath(3);
    expect(inPanel()).toBeNull();
  });

  it("the debate left its public page meanwhile: the digs ask to stay private, so none goes public should it be back", async () => {
    await open();
    await twoCards();
    site.isPublic = false;
    await reload();
    expect(kept()).toStrictEqual([]);
    harness.submit.mockClear();
    await dig();
    await goes();
    expect(harness.submit.mock.calls.length).toBeGreaterThan(0);
    for (const call of harness.submit.mock.calls) {
      expect(call[3]).toMatchObject({ stays_private: true });
      expect(call[3]).not.toHaveProperty("keep_private");
    }
  });
});

describe("whose choice it is", () => {
  it.each([["nobody", null], ["another person", "ion"]] as const)("signed out, and the page is loaded by %s: no card is ticked, no box, and nothing is left in the tab", async (_name, who) => {
    await open();
    await twoCards();
    await openPath(2);
    await click(inPanel()!);
    await advance(400);
    expect(window.sessionStorage.getItem(TAB_KEPT_ITEM)).toContain("keepPrivate");
    site.who = who;
    await reload();
    expect(kept().filter(Boolean)).toStrictEqual([]);
    expect(window.sessionStorage.getItem(TAB_KEPT_ITEM) ?? "").not.toMatch(/keepPrivate|private\|/u);
    expect(window.location.search).not.toContain("pick");
    expect(cards()).not.toContain(true);
  });
});
