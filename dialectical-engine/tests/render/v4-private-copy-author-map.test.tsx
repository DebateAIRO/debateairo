// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { busyForLoad } from "../../apps/ui/lib/v3/newVersionLoad.js";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { AnswerSchema, type Answer, type DigSuggestion } from "../../packages/contract/src/index.js";
import { advance, branch, buttonNamed, CATALOG, click, digPart, expandBranch, harness, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, settle, tray, unmountMap } from "./v4-debate-harness.js";

/*
 * The author's own map of their public debate (V4DebateClient) and the box "Keep this dig private" on its dig block (V4Panel): drawn only
 * while the website's switch is on, the debate is public and the offer read says offered; unticked every time; unticked, the dig is
 * exactly today's request; ticked, the dig asks to go on the author's private copy and the author is taken to it. The page's own code
 * runs; its reads, the ask, the debate's public state and the offer read are stand-ins.
 */
const stage = vi.hoisted(() => ({ value: null as null | Readonly<{ kind: "PUBLIC"; publicRef: string }>, offered: true, offerReads: 0, noParent: false }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));
vi.mock("@/lib/v4/publicState", async (original) => ({ ...(await original<Record<string, unknown>>()), usePublicStage: () => stage.value }));
/** `noParent`: a dig whose place cannot be named to the server. */
vi.mock("@/lib/v4/suggestions", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/suggestions.js")>();
  return { ...real, askParentOf: (...of: Parameters<typeof real.askParentOf>) => (stage.noParent ? null : real.askParentOf(...of)) };
});
vi.mock("@/lib/v4/privateCopy", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePrivateCopyOfferRead: (on: boolean) => {
    if (!on) return null;
    stage.offerReads += 1;
    return { kind: "ANSWERED", offered: stage.offered };
  }
}));

const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const box = () => panel().querySelector<HTMLInputElement>("[data-private-copy-keep]");

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  stage.value = { kind: "PUBLIC", publicRef: PUBLIC_REF };
  stage.offered = true;
  stage.offerReads = 0;
  stage.noParent = false;
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

/** The path's dig button in the panel: the first orange call to action of the dig block. */
const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;

describe("the box on the author's own map of their public debate", () => {
  it("offered and public: the box on the dig block, unticked; ticked, the block says the dig goes on the private copy", async () => {
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.renew);
    expect(box()).not.toBeNull();
    expect(box()!.checked).toBe(false);
    expect(panel().querySelector("[data-private-copy-dig-terms]")).toBeNull();
    await click(box()!);
    expect(box()!.checked).toBe(true);
    expect(panel().querySelector("[data-private-copy-dig-terms]")!.textContent).toBe(CATALOG["v4.privateCopy.dig.terms"]);
    // Another place: unticked again.
    await openPath(PATHS.nuclear);
    expect(box()!.checked).toBe(false);
  });

  it("unticked: today's request, exactly", async () => {
    const runId = await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.renew);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]![3]).toStrictEqual({ parent_run_id: runId, places: ["path:n-renew"], mode: "quick" });
  });

  it("ticked: the same dig with keep_private; the author is taken to their private copy; the box is unticked again", async () => {
    const goTo = vi.fn();
    harness.submit.mockResolvedValue({ kind: "STARTED", runId: "f6100000-0000-4000-8000-0000000000aa", onPrivateCopy: true });
    const runId = await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true, goTo });
    await openPath(PATHS.renew);
    await click(box()!);
    await click(digButton());
    // While the dig counts down its Undo window the block says only that it starts: no box.
    expect(box()).toBeNull();
    await advance(DIG_UNDO_MS + 100);
    expect(box()?.checked ?? false).toBe(false);
    expect(harness.submit.mock.calls[0]![3]).toStrictEqual({ parent_run_id: runId, places: ["path:n-renew"], mode: "quick", keep_private: true });
    expect(goTo).toHaveBeenCalledWith(`/public/debate/${PUBLIC_REF}/private-copy`);
  });

  it("ticked, the box holds an automatic load of a new version, which would forget the tick; unticked, it does not", async () => {
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.renew);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(busyForLoad(true)).toBe(false);
    await click(box()!);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(busyForLoad(true)).toBe(true);
    await click(box()!);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(busyForLoad(true)).toBe(false);
  });

  it("undone, the dig's box is still ticked: pressed again, it is private again", async () => {
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true, goTo: vi.fn() });
    await openPath(PATHS.renew);
    await click(box()!);
    await click(digButton());
    expect(box()).toBeNull();
    await click(buttonNamed(CATALOG["v4.dig.undo"]!, panel()));
    await settle();
    expect(harness.submit).not.toHaveBeenCalled();
    expect(box()!.checked).toBe(true);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit.mock.calls[0]![3]).toMatchObject({ places: ["path:n-renew"], keep_private: true });
  });

  it("the brief follows the box: unticked, the author's own debate's; ticked, their private copy's, the only one Start takes for a dig on it", async () => {
    harness.brief = "AI";
    const runId = await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.renew);
    await click(digButton());
    await settle();
    expect(harness.briefRequests.at(-1)).toStrictEqual({ parent_run_id: runId, place: "path:n-renew", reads_words_ref: true, before_start_id: expect.any(String) });
    await click(box()!);
    await settle();
    expect(harness.briefRequests.at(-1)).toStrictEqual({ public_ref: PUBLIC_REF, place: "path:n-renew", keep_private: true, reads_words_ref: true, before_start_id: expect.any(String) });
    await click(box()!);
    await settle();
    // Unticked again: the author's own debate's brief is still there, so no AI writes it a second time.
    expect(harness.briefRequests).toHaveLength(2);
    expect(panel().querySelector("[data-dig-brief]")!.getAttribute("data-dig-brief")).toBe("ready");
  });

  it.each([
    ["the website's switch is off", { privateCopyOn: false }, () => undefined],
    ["the offer says not offered", { privateCopyOn: true }, () => { stage.offered = false; }],
    ["the debate is not public", { privateCopyOn: true }, () => { stage.value = null; }]
  ] as const)("no box when %s", async (_name, more, before) => {
    before();
    await mountMap(1600, undefined, null, "background", null, undefined, more);
    await openPath(PATHS.renew);
    expect(box()).toBeNull();
    if (!more.privateCopyOn || stage.value === null) expect(stage.offerReads).toBe(0);
  });

  /** Two suggestions of a path picked on the tree: the tray docks with its own dig button (the panel does not dig them). */
  async function twoPicks(): Promise<void> {
    await expandBranch(PATHS.renew);
    const boxes = [...branch(PATHS.renew).querySelectorAll<HTMLInputElement>(".m4MapLeafSuggestion input[type=checkbox]")];
    await click(boxes[0]!);
    await click(boxes[1]!);
  }
  const trayBox = () => tray()!.querySelector<HTMLInputElement>("[data-private-copy-keep]");
  const trayDig = () => [...tray()!.querySelectorAll<HTMLButtonElement>("button")].find((one) => (one.textContent ?? "").startsWith(CATALOG["v4.dig.trayDigThese"]!))!;
  /** The parent a dig sent, with its run id taken out (each mount is its own debate). */
  const sentParent = (at = 0) => {
    const { parent_run_id: _run, ...rest } = harness.submit.mock.calls[at]![3] as Record<string, unknown>;
    return rest;
  };

  it("the tray's own dig: the same box beside its button; ticked sends keep_private, unticked sends exactly today's request", async () => {
    // Today's request, from a page that offers no box.
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: false });
    await twoPicks();
    expect(trayBox()).toBeNull();
    await click(trayDig());
    await advance(DIG_UNDO_MS + 100);
    const today = sentParent(0);
    await unmountMap();
    // Offered, unticked: the very same request.
    resetHarness();
    stage.value = { kind: "PUBLIC", publicRef: PUBLIC_REF };
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await twoPicks();
    expect(trayBox()!.checked).toBe(false);
    await click(trayDig());
    await advance(DIG_UNDO_MS + 100);
    expect(sentParent(0)).toStrictEqual(today);
    await unmountMap();
    // Offered, ticked beside the tray's button: the same dig with keep_private.
    resetHarness();
    stage.value = { kind: "PUBLIC", publicRef: PUBLIC_REF };
    harness.submit.mockResolvedValue({ kind: "STARTED", runId: "f6100000-0000-4000-8000-0000000000ab", onPrivateCopy: true });
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true, goTo: vi.fn() });
    await twoPicks();
    await click(trayBox()!);
    await click(trayDig());
    await advance(DIG_UNDO_MS + 100);
    expect(sentParent(0)).toStrictEqual({ ...today, keep_private: true });
  });

  it("a tick for one place is never assumed for another: ticked on a path's dig block, a dig of other picks goes as today", async () => {
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await twoPicks();
    await openPath(PATHS.smr);
    await click(box()!);
    expect(box()!.checked).toBe(true);
    // The tray's box is for the picks, not for the path whose box is ticked.
    expect(trayBox()!.checked).toBe(false);
    await click(trayDig());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit.mock.calls[0]![3]).not.toHaveProperty("keep_private");
  });

  it("a tick is for exactly the picks it was ticked beside: a pick added afterwards unticks it, removing the pick does not tick it again, and the dig goes as today", async () => {
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await twoPicks();
    await click(trayBox()!);
    expect(trayBox()!.checked).toBe(true);
    // The still-argued point under the same path, picked from the tree.
    const third = branch(PATHS.renew).querySelector<HTMLInputElement>(".m4MapLeafOpen input[type=checkbox]")!;
    await click(third);
    expect(trayBox()!.checked).toBe(false);
    // Removing that pick shows the ticked picks again, but the tick was dropped: it never comes back by itself.
    await click(third);
    expect(trayBox()!.checked).toBe(false);
    await click(trayDig());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit.mock.calls[0]![3]).not.toHaveProperty("keep_private");
  });

  it("a point's angles changed after the tick untick it, and changing them back does not tick it again", async () => {
    const runId = crypto.randomUUID();
    const angle = (id: string, text: string): DigSuggestion =>
      ({ suggestion_id: id, kind: "UNDOCUMENTED", side: null, text, places: ["path:n-renew"], points: ["n-renew-storage"] });
    const seeded = seededAnswer(runId);
    harness.answer = AnswerSchema.parse({ ...seeded, web: { ...seeded.web!, paths: seeded.web!.paths.map((path) => (path.position_ref !== "n-renew" ? path
      : { ...path, suggestions: [angle("s-a", "How long can storage carry a calm week?"), angle("s-b", "What does storage cost per stored hour?")] })) } });
    await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true });
    await expandBranch(PATHS.renew);
    await click(branch(PATHS.renew).querySelector<HTMLElement>(".m4MapLeafOpen .m4MapOpenMain")!);
    expect(panel().classList.contains("m4Panel-open")).toBe(true);
    const angles = () => [...panel().querySelectorAll<HTMLInputElement>(".m4PointAngles input[type=checkbox]")];
    await click(box()!);
    expect(box()!.checked).toBe(true);
    await click(angles()[1]!);
    expect(box()!.checked).toBe(false);
    await click(angles()[1]!);
    expect(box()!.checked).toBe(false);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit.mock.calls[0]![3]).not.toHaveProperty("keep_private");
  });

  it("no box before the page knows whether this is a dig's map: an answer without its dig level waits for the dig records' read", async () => {
    let release: (links: unknown) => void = () => undefined;
    harness.records = new Promise((resolve) => { release = resolve; }) as never;
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.smr);
    expect(box()).toBeNull();
    await act(async () => { release({ parent: null, children: [] }); await Promise.resolve(); });
    await settle();
    expect(box()).not.toBeNull();
  });

  // On a phone the bar is the one dig button of the question, a path or an open point (the panel's own is hidden): the box sits beside the
  // bar, for the bar's own dig, and the panel draws none.
  const bar = () => page().querySelector<HTMLButtonElement>(".m4StackPhone .m4DebPhoneDig")!;
  const barBox = () => page().querySelector<HTMLInputElement>("[data-phone-keep-private] [data-private-copy-keep]");
  const pickOne = async () => { await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!); };
  /** From the Map sheet, the path at `index` in the outline. */
  const openFromSheet = async (index: number) => {
    const mapButton = [...page().querySelectorAll<HTMLButtonElement>("button")].find((one) => (one.textContent ?? "").trim() === CATALOG["v4.debate.mapButton"]);
    if (mapButton !== undefined) await click(mapButton);
    await click(page().querySelectorAll<HTMLElement>(".m4OutPath")[index]!);
  };
  /** Mounts the phone map on a path, runs the same steps, presses the bar, and gives back what it sent. */
  async function phoneRun(on: boolean, steps: () => Promise<void>, tick = false): Promise<Record<string, unknown>> {
    resetHarness();
    stage.value = { kind: "PUBLIC", publicRef: PUBLIC_REF };
    await mountMap(375, undefined, "n-renew", "background", null, undefined, { privateCopyOn: on, goTo: vi.fn() });
    await steps();
    expect(panel().querySelector("[data-private-copy-keep]")).toBeNull();
    if (on) {
      expect(barBox()!.checked).toBe(false);
      // Inset as the bar's own content, with a tap target as tall as the bar's buttons (12-map.css .mp-sKeep).
      expect(page().querySelector("[data-phone-keep-private]")!.classList.contains("mp-sKeep")).toBe(true);
      if (tick) await click(barBox()!);
    } else expect(barBox()).toBeNull();
    await click(bar());
    await advance(DIG_UNDO_MS + 100);
    const sent = sentParent(0);
    await unmountMap();
    return sent;
  }

  it("the box above the bar is inset as the bar's content and as tall as its buttons", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    expect(css).toContain(".mp-sKeep{padding:8px var(--gut) 0}");
    expect(css).toContain(".mp-sBar{flex:none;display:flex;align-items:center;gap:8px;padding:10px var(--gut) 12px}");
    expect(css).toContain(".mp-sKeep label{min-height:44px;align-items:center}");
  });

  it.each([
    ["the bar digs picks of the path whose panel is open", async () => { await pickOne(); }],
    ["picks of one path, the panel open on another path (the bar still digs the picks)", async () => { await pickOne(); await openFromSheet(PATHS.nuclear); }]
  ] as const)("phone, %s: no box in the panel; the bar's box unticked sends exactly today's request, ticked adds keep_private", async (_name, steps) => {
    const today = await phoneRun(false, steps);
    expect(await phoneRun(true, steps)).toStrictEqual(today);
    expect(await phoneRun(true, steps, true)).toStrictEqual({ ...today, keep_private: true });
  });

  it("phone, an open point with picks waiting on its path: no box in the panel; the bar's box governs what the bar digs", async () => {
    const steps = async () => {
      await pickOne();
      const mapButton = [...page().querySelectorAll<HTMLButtonElement>("button")].find((one) => (one.textContent ?? "").trim() === CATALOG["v4.debate.mapButton"]);
      if (mapButton !== undefined) await click(mapButton);
      const point = () => page().querySelector<HTMLButtonElement>(".m4OutOpen .m4OutMain[data-parent=\"path:n-renew\"]");
      for (const fold of [...page().querySelectorAll<HTMLButtonElement>(".m4OutFold[aria-expanded=false]")]) if (point() === null) await click(fold);
      await click(point()!);
      expect(panel().className).toContain("m4Panel-open");
    };
    const today = await phoneRun(false, steps);
    expect(await phoneRun(true, steps)).toStrictEqual(today);
    expect(await phoneRun(true, steps, true)).toStrictEqual({ ...today, keep_private: true });
  });
});

/*
 * The author's own page of their public debate while it holds a private dig of theirs (`Answer.holds_private_dig`): the server keeps every dig
 * from it private, so each says so and asks for exactly that (`stays_private`); to dig publicly the author opens the public page.
 */
describe("the author's own map of their public debate that holds a private dig", () => {
  const holding = async (width: 1600 | 375 = 1600, selected: string | null = null, extra: Partial<Answer> = { holds_private_dig: true }): Promise<string> => {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId, extra);
    await mountMap(width, runId, selected, "background", null, undefined, { privateCopyOn: true });
    await settle();
    return runId;
  };
  const sent = (): unknown[] => harness.submit.mock.calls.map((call) => call[3]);
  const note = (within: Element): HTMLElement | null => within.querySelector<HTMLElement>("[data-dig-only-you]");
  /** Who sees the dig, on the page that holds the private dig also why, and the way to the public debate. */
  const saysItsKeys = (one: HTMLElement | null, keys = ["v4.privateCopy.dig.onlyYou", "v4.privateCopy.dig.fromHoldingPage", "v4.privateCopy.toPublic"]): void => {
    expect(one!.textContent).toBe(keys.map((key) => CATALOG[key]!).join(" "));
    expect(one!.querySelector("a")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}`);
  };

  it("the dig sends that it stays private", async () => {
    const runId = await holding();
    await openPath(PATHS.renew);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    // One press, one dig; and nothing with it that only a public dig says.
    expect(sent()).toStrictEqual([{ parent_run_id: runId, places: ["path:n-renew"], mode: "quick", stays_private: true }]);
    expect(harness.submit.mock.calls[0]![6]).toBeUndefined();
  });

  it("so does a dig of an open point", async () => {
    const runId = await holding();
    await expandBranch(PATHS.renew);
    await click(branch(PATHS.renew).querySelector<HTMLElement>(".m4MapLeafOpen .m4MapOpenMain")!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ parent_run_id: runId, stays_private: true });
  });

  it("each of several ticked cards is a dig of its own that stays private", async () => {
    const runId = await holding();
    const cards = (): HTMLInputElement[] => [...panel().querySelectorAll<HTMLInputElement>(".mp-pRows input[type=checkbox]")];
    await click(cards()[0]!);
    await click(cards()[1]!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sent()).toHaveLength(2);
    for (const parent of sent()) expect(parent).toMatchObject({ parent_run_id: runId, stays_private: true });
  });

  it("no box \"Keep this dig private\", which the server would refuse here, and its offer is not read; the brief is asked for as a private debate's", async () => {
    harness.brief = "AI";
    const runId = await holding();
    await openPath(PATHS.renew);
    expect(box()).toBeNull();
    expect(stage.offerReads).toBe(0);
    await click(digButton());
    await settle();
    expect(harness.briefRequests.at(-1)).toStrictEqual({ parent_run_id: runId, place: "path:n-renew", before_start_id: expect.any(String) });
    saysItsKeys(note(panel()));
  });

  it("the tray's own dig says it under its button and sends it", async () => {
    await holding();
    await expandBranch(PATHS.renew);
    const boxes = [...branch(PATHS.renew).querySelectorAll<HTMLInputElement>(".m4MapLeafSuggestion input[type=checkbox]")];
    await click(boxes[0]!);
    await click(boxes[1]!);
    saysItsKeys(note(tray()!));
    expect(tray()!.querySelector("[data-private-copy-keep]")).toBeNull();
    await click([...tray()!.querySelectorAll<HTMLButtonElement>("button")].find((one) => (one.textContent ?? "").startsWith(CATALOG["v4.dig.trayDigThese"]!))!);
    await advance(DIG_UNDO_MS + 100);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ stays_private: true });
  });

  it("on a phone it stands by the bar, the dig button there, and the bar's dig sends it", async () => {
    await holding(375, "n-renew");
    // A whole path with nothing picked: the bar leads to the choices and digs nothing, so there is nothing to say yet.
    expect(note(page())).toBeNull();
    await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!);
    expect(note(panel())).toBeNull();
    expect(page().querySelectorAll("[data-dig-only-you]")).toHaveLength(1);
    saysItsKeys(note(page().querySelector("[data-phone-only-you]")!));
    await click(page().querySelector<HTMLButtonElement>(".m4StackPhone .m4DebPhoneDig")!);
    await advance(DIG_UNDO_MS + 100);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ stays_private: true });
  });

  it("the private dig's own map says the same, though its answer names no private dig: the server keeps every dig from there private", async () => {
    const root = crypto.randomUUID();
    harness.ancestors = { [root]: seededAnswer(root, { holds_private_dig: true }) };
    const runId = await holding(1600, null, { dig: digPart(root, 1) });
    await openPath(PATHS.smr);
    // Not why: this page is the private dig, it holds none.
    saysItsKeys(note(panel()), ["v4.privateCopy.dig.onlyYou", "v4.privateCopy.toPublic"]);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    expect(panel().querySelector("[data-public-will-be]")).toBeNull();
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ parent_run_id: runId, stays_private: true });
  });

  it("the map of the author's own public dig, on a debate that holds a private dig: no dig is offered there, so nothing is said of one", async () => {
    stage.value = null;
    const root = crypto.randomUUID();
    harness.ancestors = { [root]: seededAnswer(root, { holds_private_dig: true }) };
    await holding(1600, null, { holds_private_dig: true, dig: digPart(root, 1), contribution: { public_ref: PUBLIC_REF, state: "ON_THE_PAGE", rewrite: null } });
    await openPath(PATHS.smr);
    expect(digButton()).toBeNull();
    expect(note(page())).toBeNull();
  });

  it("refused because it cannot stay private: said in the site's own words, sent once, and nothing goes public instead", async () => {
    const words = CATALOG["v4.privateCopy.refused.KEEP_PRIVATE_PLACE_INVALID"]!;
    harness.submit.mockResolvedValue({ kind: "REFUSED", message: words });
    await holding();
    await openPath(PATHS.renew);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sent()).toHaveLength(1);
    expect(page().textContent).toContain(words);
  });

  it("a dig that cannot name its debate to the server is not sent at all: alone it would be a new question, public on Free", async () => {
    await holding();
    await openPath(PATHS.renew);
    stage.noParent = true;
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(page().textContent).toContain(CATALOG["v4.privateCopy.refused.KEEP_PRIVATE_PLACE_INVALID"]);
  });

  it("a page read before the private dig sends nothing about it (as a tab from before the upload); once its answer says so, the next dig does", async () => {
    const runId = await holding(1600, null, {});
    await openPath(PATHS.renew);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sent()[0]).not.toHaveProperty("stays_private");
    await unmountMap();
    harness.answer = seededAnswer(runId, { holds_private_dig: true });
    await mountMap(1600, runId, null, "background", null, undefined, { privateCopyOn: true });
    await settle();
    await openPath(PATHS.nuclear);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(sent()[1]).toMatchObject({ parent_run_id: runId, stays_private: true });
  });
});
