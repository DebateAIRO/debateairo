// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, type Answer, type AnswerBranch, type AskParent, type OwnerPublicChanges } from "@debateai/contract";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import { DIG_UNDO_MS, dropAllDigs, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import type { V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { anyWordsInBoxes, wordsLostTo } from "../../apps/ui/lib/v4/wordsInBoxes.js";
import { advance, buttonNamed, CATALOG, click, harness, mountMap, page, panel, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { resetDigBoxIds } from "../../apps/ui/lib/v4/beforeStartId.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { resetTabKept, TAB_KEPT_ITEM } from "../../apps/ui/lib/v4/tabKept.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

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
 * The person's own map of their public debate, where cards under the main question may be linked: one press starts a dig for each card and
 * one for each link, each link goes with its own one path, and a card somebody's dig has is never sent. The page's own code runs; its
 * reads, the ask and the AI's call are stand-ins; every text is made up.
 */
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const stage = vi.hoisted(() => ({ public: true, offered: false, changes: null as unknown, who: null as string | null, combine: null as null | ((request: unknown) => Promise<unknown>) }));
vi.mock("@/lib/v4/publicState", async (original) => ({ ...(await original<Record<string, unknown>>()),
  usePublicStage: (runId: string | null) => (runId !== null && stage.public ? { kind: "PUBLIC" as const, publicRef: "f1000000-0000-4000-8000-000000000001" } : null) }));
vi.mock("@/lib/v4/privateCopy", async (original) => ({ ...(await original<Record<string, unknown>>()),
  usePrivateCopyOfferRead: (on: boolean) => (on ? { kind: "ANSWERED", offered: stage.offered } : null) }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/contractClient.js")>();
  return { ...real, contractClient: new Proxy(real.contractClient, { get: (target, name, self) => {
    if (name === "readAnswerIndex") return async () => ({ items: [], open_runs: [], limit: 30, offset: 0, total: 0 });
    if (name === "readOwnerPublicChanges") return async () => stage.changes;
    if (name === "readSession" && stage.who !== null) return async () => ({ asker_id: stage.who });
    if (name === "startPathCombine") return (request: unknown) => stage.combine!(request);
    return Reflect.get(target, name, self) as unknown;
  } }) };
});

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const flat = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();

function branch(n: number, root: string): AnswerBranch {
  return { path_id: `b${n}`, order: n, title: `Path ${n}`, question: `Question of path ${n}?`, author: "AI_SUGGESTION",
    viewpoints: [{ title: `Path ${n}`, question: `Question of path ${n}?`, own: false }], state: "ARGUED", root_node_id: root,
    outcome: { state: "READY", text: { line: `Line ${n}.`, summary: `Summary ${n}.`, fate: "HELD_UP" }, what_changed: [], view: null, trust: "SURE", rests_on: [] } } as AnswerBranch;
}
const MORE = ["Falling prices", "Building delays", "Water use", "Grid balance", "Old plants"]
  .map((title, at) => ({ more_id: `more-kp0${String(at + 1)}`, title, question: `What about ${title.toLowerCase()}?`, is_new: false }));
const [M1, M2, M3, M4, M5] = MORE.map((more) => more.more_id) as [string, string, string, string, string];
const QUESTION = (place: string): string => MORE.find((more) => more.more_id === place)!.question;
function ownAnswer(runId: string): Answer {
  return AnswerSchema.parse({ ...seededAnswer(runId), branches: { source: "MENU", width: 3, paths: [branch(1, "n-mix"), branch(2, "n-renew"), branch(3, "n-nuclear")],
    more: MORE, also_raised: [], main_trust: "SURE", carry_on_to_report: false } });
}
const changes = (more: Partial<OwnerPublicChanges> = {}): OwnerPublicChanges => ({ public_ref: PUBLIC_REF, added_paths: [], cards_link: true, ...more });

/** A card's pick box by its place on the public page. */
const key = (place: string): string => (place.startsWith("more-") ? `more:${place}` : `open:${place}`);
const box = (place: string): HTMLInputElement | null => panel().querySelector<HTMLInputElement>(`[data-pick-box="${key(place)}"]`);
const row = (place: string): HTMLElement => panel().querySelector<HTMLElement>(`[data-pick-row="${key(place)}"]`)!;
const tick = async (...places: readonly string[]): Promise<void> => { for (const place of places) await click(box(place)!); };
const ticked = (): string[] => [...panel().querySelectorAll<HTMLInputElement>("[data-pick-box]:checked")].map((one) => one.getAttribute("data-pick-box")!);
const act_ = (scope: ParentNode, name: string): HTMLButtonElement => scope.querySelector<HTMLButtonElement>(`[data-pick-act="${name}"]`)!;
const link = async (place: string, other: string): Promise<void> => {
  await click(act_(row(place), "link"));
  await click(panel().querySelector<HTMLElement>(`[data-pick-target="${key(other)}"]`)!);
};
const group = (): HTMLElement | null => panel().querySelector<HTMLElement>("[data-pick-group]");
const inGroup = (): string[] => [...group()?.querySelectorAll("[data-pick-row]") ?? []].map((one) => one.getAttribute("data-pick-row")!);
const field = (name: "TITLE" | "QUESTION"): HTMLTextAreaElement | null => panel().querySelector<HTMLTextAreaElement>(`[data-pick-field="${name}"]`);
const type = async (at: HTMLTextAreaElement, text: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(at, text);
    at.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
};
const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;
const why = (): string => flat(page().querySelector(`[id="${digButton().getAttribute("aria-describedby") ?? "none"}"]`));
const notes = (): string => [...page().querySelectorAll(".m4Undo")].map(flat).join(" ");
const undoRunsOut = async (): Promise<void> => { await advance(DIG_UNDO_MS + 100); await settle(); };
/** What each dig was sent with: its cards, and the one path a link's dig carries. */
const sent = () => harness.submit.mock.calls.map((call) => ({ places: (call[3] as AskParent).places, picks: (call[3] as AskParent).picks?.map((pick) => pick.place),
  paths: ((call as unknown[])[6] as { startPaths?: { paths: unknown[]; width: number } } | undefined)?.startPaths }));
const [AI_TITLE, AI_QUESTION, REF] = ["Prices and delays", "Do prices and delays change the answer?", "cmb.sig"];
const alone = (place: string) => ({ places: [place], picks: [place], paths: undefined });
const linked = (title: string, question: string, ref: string | null, members = [1, 2]) => ({ source: "DIG_PICKS", width: 1, chosen_by: "PERSON",
  paths: [{ title, question, members: members.map((pick_no) => ({ pick_no })), ...(ref === null ? {} : { combine_ref: ref }) }] });

async function mount(width: 1600 | 375 = 1600, more: Readonly<{ privateCopyOn?: boolean }> = {}): Promise<string> {
  const runId = crypto.randomUUID();
  harness.answer = ownAnswer(runId);
  await mountMap(width, runId, null, "background", null, undefined, more);
  await settle();
  return runId;
}

let combine: ReturnType<typeof vi.fn<(request: unknown) => Promise<unknown>>>;
beforeEach(() => {
  vi.useFakeTimers();
  holdSessionCookies();
  resetHarness();
  combine = vi.fn(async () => ({ source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF }));
  for (const forgets of [resetDigKept, resetTabKept, resetDigBoxIds]) forgets();
  window.sessionStorage.clear();
  Object.assign(stage, { who: null, public: true, offered: false, changes: changes(), combine: (request: unknown) => combine(request) });
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("cards under the main question of the person's own public debate, where they may be linked", () => {
  it("they are the ticked list; nothing says they cannot be linked", async () => {
    await mount();
    expect(box(M1)).not.toBeNull();
    expect(panel().querySelectorAll("[data-pick-box]").length).toBeGreaterThan(MORE.length);
    await tick(M1, M2);
    expect(act_(row(M1), "link")).not.toBeNull();
    expect(page().textContent).not.toContain(CATALOG["v4.cards.noLink"]);
    expect(page().textContent).not.toContain(CATALOG["v4.cards.each"]);
  });

  it("the server offers no linking: the list is as it was, with the line that says so", async () => {
    stage.changes = changes({ cards_link: undefined });
    await mount();
    expect(box(M1)).toBeNull();
    const boxes = [...panel().querySelectorAll<HTMLInputElement>(".mp-pRows input[type=checkbox]")];
    await click(boxes[0]!);
    await click(boxes[1]!);
    expect(flat(panel().querySelector("[data-several-no-link]"))).toBe(CATALOG["v4.cards.noLink"]);
    await click(digButton());
    await undoRunsOut();
    expect(sent()).toEqual([alone(M1), alone(M2)]);
  });

  it("the digs may be kept private: no linking either, whatever the server offers", async () => {
    stage.offered = true;
    await mount(1600, { privateCopyOn: true });
    expect(box(M1)).toBeNull();
    expect(panel().querySelector("[data-pick-act]")).toBeNull();
    expect(panel().querySelectorAll(".mp-pRows input[type=checkbox]").length).toBeGreaterThan(MORE.length);
  });

  it("nothing linked: a dig for each card, sent once, in the list's order, with nothing asked of an AI", async () => {
    await mount();
    await tick(M3, M1, M2);
    expect(flat(digButton())).toContain(word("v4.cards.start", { count: 3 }));
    await click(digButton());
    expect(harness.submit).not.toHaveBeenCalled();
    await undoRunsOut();
    expect(sent()).toEqual([alone(M1), alone(M2), alone(M3)]);
    expect(combine).not.toHaveBeenCalled();
    expect(harness.ensureConsent).toHaveBeenCalledTimes(1);
    expect(ticked()).toEqual([]);
  });

  it("two linked are one dig with one path, numbered in the site's order, with the words an AI wrote at the press on their button", async () => {
    const runId = await mount();
    await tick(M2);
    await link(M2, M1);
    expect(inGroup()).toHaveLength(2);
    expect(combine).not.toHaveBeenCalled();
    await click(act_(group()!, "write"));
    await settle();
    expect(combine).toHaveBeenCalledTimes(1);
    const request = combine.mock.calls[0]![0] as { context: unknown; members: { pick_no: number; question: string }[] };
    expect(request.context).toEqual({ kind: "DIG", parent_run_id: runId, before_start_id: expect.any(String) });
    expect(new Map(request.members.map((member) => [member.pick_no, member.question]))).toEqual(new Map([[1, QUESTION(M1)], [2, QUESTION(M2)]]));
    expect([field("TITLE")!.value, field("QUESTION")!.value]).toEqual([AI_TITLE, AI_QUESTION]);
    await click(digButton());
    await undoRunsOut();
    expect(sent()).toEqual([{ places: [M1, M2], picks: [M1, M2], paths: linked(AI_TITLE, AI_QUESTION, REF, request.members.map((member) => member.pick_no)) }]);
    expect(combine).toHaveBeenCalledTimes(1);
    expect(ticked()).toEqual([]);
  });

  it("a link and a single card go in one press: words nobody wrote are asked for once, after the Undo time, and each dig goes once", async () => {
    const order: string[] = [];
    combine.mockImplementation(async () => { order.push("combine"); return { source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF }; });
    harness.submit = vi.fn(async (...args: unknown[]) => { order.push((args[3] as AskParent).places.join("+")); return { kind: "STARTED", runId: crypto.randomUUID() } as V4AskOutcome; });
    await mount();
    await tick(M1, M4);
    await link(M1, M3);
    expect(flat(digButton())).toContain(word("v4.cards.start", { count: 2 }));
    expect(flat(panel())).toContain(CATALOG["v4.start.ticked.written.one"]);
    await click(digButton());
    expect(order).toEqual([]);
    await undoRunsOut();
    expect(order).toEqual(["combine", `${M1}+${M3}`, M4]);
    expect(sent()[0]!.paths).toEqual(linked(AI_TITLE, AI_QUESTION, REF));
    expect(sent()[1]).toEqual(alone(M4));
    expect(ticked()).toEqual([]);
  });

  it("two links in one press: each call says the id its own dig starts with, and a card alone says none", async () => {
    await mount();
    await tick(M1, M3, M5);
    await link(M1, M2);
    await link(M3, M4);
    await click(digButton());
    await undoRunsOut();
    const asked = combine.mock.calls.map((call) => (call[0] as { context: { before_start_id?: string } }).context.before_start_id);
    expect(asked).toHaveLength(2);
    expect(asked[0]).toEqual(expect.any(String));
    expect(asked[1]).toEqual(expect.any(String));
    expect(asked[1]).not.toBe(asked[0]);
    expect(sent().map((one) => one.places)).toEqual([[M1, M2], [M3, M4], [M5]]);
    expect(harness.submit.mock.calls.map((call) => ((call as unknown[])[6] as { beforeStartId?: string } | undefined)?.beforeStartId)).toEqual([asked[0], asked[1], undefined]);
  });

  it("a dig that waited is taken back: what the page says of its cards is read again, and they can be ticked", async () => {
    stage.changes = changes({ held_cards: [M1, M3] });
    let back = false;
    harness.digView = (one) => ({ link: one, state: back ? "FAILED" : "WAITING", headline: null, counts: null, ...(back ? { terminalReason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON" } : {}) });
    await mount();
    expect(box(M1)).toBeNull();
    await tick(M2);
    await click(digButton());
    await undoRunsOut();
    // Taken back; the page no longer says that anybody has those cards.
    back = true;
    stage.changes = changes();
    await advance(30_000);
    await settle();
    expect(box(M1)).not.toBeNull();
    expect(box(M2)).not.toBeNull();
    expect(box(M3)).not.toBeNull();
  });

  it("a link takes what one dig of one path takes, said the same before the press and in the note", async () => {
    harness.room = { room: "ROOM", scope: "PERSON_DAY", resets_at: "2026-10-28T06:00:00.000Z", new_starts: "ALLOWED", plan_id: "PLUS", length_settings: true,
      dig_share_percent: 11, dig_share_by_paths: [11, 22, 33, 44] } as AskRoom;
    await mount();
    await tick(M1);
    await link(M1, M3);
    expect(flat(digButton())).toContain(word("v4.undo.barShare", { percent: 11 }));
    await tick(M4);
    expect(flat(digButton())).toBe(`${word("v4.cards.start", { count: 2 })} · ${word("v4.undo.barShare", { percent: 22 })}`);
    await click(digButton());
    expect(readDigUndo().map((entry) => entry.sharePercent)).toEqual([11, 11]);
    expect(notes()).toContain(word("v4.undo.digShare", { percent: 22 }));
  });

  it("the tab goes to Google for the sign-in: a link's dig with its words goes once more as it was; one an AI has still to write for keeps the page here", async () => {
    harness.submit = vi.fn(() => new Promise<V4AskOutcome>(() => undefined));
    const runId = await mount();
    const back = () => toGoogleAndBack({ purpose: "DIG", leave: async () => { await unmountMap(); resetDigUndo(); },
      load: async () => { await mountMap(1600, runId, null, "background", null, undefined, { reload: true }); await settle(); } });
    await tick(M1);
    await link(M1, M3);
    await click(digButton());
    expect((await back()).left).toBe(false);
    resetDigUndo();
    await click(act_(group()!, "write"));
    await click(digButton());
    await undoRunsOut();
    const before = sent();
    expect(before).toMatchObject([{ places: [M1, M3], paths: linked(AI_TITLE, AI_QUESTION, REF) }]);
    harness.submit = vi.fn<typeof harness.submit>(async () => ({ kind: "STARTED", runId: crypto.randomUUID() }));
    expect((await back()).left).toBe(true);
    await undoRunsOut();
    expect(sent()).toEqual(before);
    expect(combine).toHaveBeenCalledTimes(1);
  });

  it("a reload: the ticks, the link and its words are there again; the dig says the id its words were asked with, each goes once, and nothing of them is kept after", async () => {
    stage.who = "maria";
    harness.submit = vi.fn(async () => ({ kind: "STARTED", runId: crypto.randomUUID() }) as V4AskOutcome);
    const runId = await mount();
    await tick(M1, M4);
    await link(M1, M3);
    await click(act_(group()!, "write"));
    await type(field("TITLE")!, "Mine");
    await advance(400);
    const id = (combine.mock.calls[0]![0] as { context: { before_start_id: string } }).context.before_start_id;
    const reload = async (): Promise<void> => {
      await act(async () => { window.dispatchEvent(new Event("beforeunload")); });
      await unmountMap();
      for (const forgets of [resetDigKept, resetTabKept, resetDigUndo, resetDigBoxIds]) forgets();
      await mountMap(1600, runId, null, "background", null, undefined, { reload: true });
      await settle();
      await advance(400);
    };
    await reload();
    expect(ticked()).toEqual([key(M1), key(M3), key(M4)]);
    expect(inGroup()).toEqual([key(M1), key(M3)]);
    expect([field("TITLE")!.value, field("QUESTION")!.value]).toEqual(["Mine", AI_QUESTION]);
    await click(digButton());
    await undoRunsOut();
    expect(sent().map((one) => one.places)).toEqual([[M1, M3], [M4]]);
    expect(sent()[0]!.paths).toEqual(linked("Mine", AI_QUESTION, null));
    expect((harness.submit.mock.calls[0] as unknown[])[6]).toMatchObject({ beforeStartId: id });
    expect(combine).toHaveBeenCalledTimes(1);
    await advance(400);
    expect(window.sessionStorage.getItem(TAB_KEPT_ITEM) ?? "").not.toContain("Mine");
    await reload();
    expect(ticked()).toEqual([]);
    expect(harness.submit).toHaveBeenCalledTimes(2);
  });

  it("Undo stops all of them: nothing is asked or sent, and the link stays", async () => {
    await mount();
    await tick(M1, M4);
    await link(M1, M3);
    await click(digButton());
    expect(readDigUndo()).toHaveLength(2);
    await click(buttonNamed(CATALOG["v4.dig.undo"]!, page().querySelector<HTMLElement>(".m4Undo")!));
    await undoRunsOut();
    expect(combine).not.toHaveBeenCalled();
    expect(harness.submit).not.toHaveBeenCalled();
    expect(inGroup()).toEqual([key(M1), key(M3)]);
    expect(ticked()).toHaveLength(3);
  });

  it("no AI could write them: the link goes in its cards' own words, with no reference to an AI's", async () => {
    combine.mockResolvedValue({ source: "NONE", reason: "TOO_SLOW" });
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(digButton());
    await undoRunsOut();
    const [path] = sent()[0]!.paths!.paths as { title: string; question: string; combine_ref?: string }[];
    expect(path!.question).toContain(QUESTION(M1));
    expect(path!.question).toContain(QUESTION(M2));
    expect(path).not.toHaveProperty("combine_ref");
  });

  it("words the person changed are sent as theirs, and an emptied box stops the press and shows it", async () => {
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(act_(group()!, "write"));
    await settle();
    await type(field("TITLE")!, "");
    await click(digButton());
    await undoRunsOut();
    expect(harness.submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field("TITLE"));
    await type(field("TITLE")!, "My own title");
    await click(digButton());
    await undoRunsOut();
    expect((sent()[0]!.paths!.paths as { title: string }[])[0]!.title).toBe("My own title");
    expect(combine).toHaveBeenCalledTimes(1);
  });

  it("Free links up to 3 cards, a paid plan up to 4; the ticks themselves have no such limit", async () => {
    for (const [tier, most] of [["free", 3], ["premium", 4]] as const) {
      harness.planTier = tier;
      await mount();
      await tick(M1);
      await link(M1, M2);
      for (const place of [M3, M4, M5]) {
        await click(act_(group()!, "more"));
        const target = panel().querySelector<HTMLElement>(`[data-pick-target="${key(place)}"]`);
        if (target !== null) await click(target);
      }
      expect(inGroup()).toHaveLength(most);
      await tick(M5);
      expect(ticked()).toHaveLength(most + 1);
      await unmountMap();
    }
  });

  it("a card somebody is digging has no tick box and says so; none can be linked with it", async () => {
    stage.changes = changes({ held_cards: [M2] });
    await mount();
    expect(box(M2)).toBeNull();
    expect(flat(row(M2))).toContain(CATALOG["v4.cards.held"]);
    await tick(M1);
    await click(act_(row(M1), "link"));
    expect(panel().querySelector(`[data-pick-target="${key(M2)}"]`)).toBeNull();
    expect(panel().querySelector(`[data-pick-target="${key(M3)}"]`)).not.toBeNull();
  });

  it("a linked card that another dig took meanwhile is named; the link and the words stay, and out of it the rest goes", async () => {
    harness.submit = vi.fn(async (...args: unknown[]) => {
      if (!(args[3] as AskParent).places.includes(M2)) return { kind: "STARTED", runId: crypto.randomUUID() } as V4AskOutcome;
      stage.changes = changes({ held_cards: [M2] });
      return { kind: "REFUSED", message: "taken", pageChanged: { cause: "PUBLIC_DIG_CARD_DIGGING" } as never, cardTaken: "DIGGING", takenCard: M2 } as V4AskOutcome;
    });
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(act_(group()!, "write"));
    await settle();
    await type(field("TITLE")!, "My own title");
    await click(digButton());
    await undoRunsOut();
    await settle(20_000);
    const line = word("v4.cards.linkedDigging", { card: QUESTION(M2) });
    expect(notes()).toContain(line);
    expect(inGroup()).toEqual([key(M1), key(M2)]);
    expect(field("TITLE")!.value).toBe("My own title");
    // The button rests and says the same; a press sends nothing.
    expect(digButton().getAttribute("aria-disabled")).toBe("true");
    expect(why()).toContain(line);
    await click(digButton());
    await undoRunsOut();
    expect(harness.submit).toHaveBeenCalledTimes(1);
    await click(act_(row(M2), "out"));
    expect(group()).toBeNull();
    expect(ticked()).toEqual([key(M1)]);
    await click(digButton());
    await undoRunsOut();
    expect(sent().at(-1)!.places).toEqual([M1]);
  });

  it("one already dug is named with its path on the map; it stays in the link until it is taken out, then leaves the list", async () => {
    const path = { position_ref: "added:more-kp02", line: "Delays decide it.", summary: "In short.", fate: "HELD_UP", added_on: "2026-12-24", added_by: null } as OwnerPublicChanges["added_paths"][number];
    harness.submit = vi.fn(async () => {
      stage.changes = changes({ added_paths: [path], dug_cards: [{ place: M2, position_ref: "added:more-kp02" }] });
      return { kind: "REFUSED", message: "taken", pageChanged: { cause: "PUBLIC_DIG_CARD_DUG" } as never, cardTaken: "DUG", takenCard: M2 } as V4AskOutcome;
    });
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(digButton());
    await undoRunsOut();
    await settle(20_000);
    expect(notes()).toContain(word("v4.cards.linkedDug", { card: QUESTION(M2) }));
    expect(inGroup()).toEqual([key(M1), key(M2)]);
    expect(why()).toContain(word("v4.cards.linkedDug", { card: QUESTION(M2) }));
    expect(digButton().getAttribute("aria-disabled")).toBe("true");
    await click(act_(row(M2), "out"));
    expect(row(M2)).toBeNull();
    expect(ticked()).toEqual([key(M1)]);
  });

  it.each([
    ["a plain reason", { kind: "REFUSED", message: "Not now." }, "Not now."],
    ["a change of the map", { kind: "REFUSED", message: "The page changed.", pageChanged: { cause: null } }, null],
    ["a screen nobody saw", { kind: "STOPPED" }, CATALOG["v4.dig.notStartedAway"]!]
  ])("the map is left, and the dig refused for %s: the note keeps what the person typed for the link, and not the title an AI wrote", async (_why, answer, message) => {
    harness.submit.mockImplementation(async () => answer as unknown as V4AskOutcome);
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(group()!.querySelector<HTMLElement>('[data-pick-act="write"]')!);
    await settle();
    await type(field("QUESTION")!, "Ask the builders first.");
    await click(digButton());
    await unmountMap();
    await undoRunsOut();
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(readDigUndo()[0]!.result).toMatchObject({ kind: "REFUSED", ...(message === null ? {} : { message }), typed: [{ of: "QUESTION", text: "Ask the builders first." }] });
  });

  it("the map goes from under them (signed out, or the debate deleted elsewhere): the words typed for a link are given back, not the title an AI wrote", async () => {
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(group()!.querySelector<HTMLElement>('[data-pick-act="write"]')!);
    await settle();
    expect(anyWordsInBoxes()).toBe(false);
    await type(field("QUESTION")!, "Ask the builders first.");
    let leaving: Promise<void> | null = null;
    const lost = wordsLostTo(() => { leaving = unmountMap(); });
    await leaving;
    expect(lost).toEqual([{ of: "QUESTION", text: "Ask the builders first." }]);
    expect(anyWordsInBoxes()).toBe(false);
  });

  it("somebody else is on the page while an AI writes the words a pressed dig waits for: it is not sent", async () => {
    let answer: (words: unknown) => void = () => undefined;
    combine.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(digButton());
    await undoRunsOut();
    expect(combine).toHaveBeenCalledTimes(1);
    dropAllDigs();
    answer({ source: "AI", title: AI_TITLE, question: AI_QUESTION, combine_ref: REF });
    await settle();
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("refused for a plain reason while the map is there: the list has the words, and the note does not repeat them", async () => {
    harness.submit.mockImplementation(async () => ({ kind: "REFUSED", message: "Not now." }) as V4AskOutcome);
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(group()!.querySelector<HTMLElement>('[data-pick-act="write"]')!);
    await settle();
    await type(field("QUESTION")!, "Ask the builders first.");
    await click(digButton());
    await undoRunsOut();
    expect(readDigUndo()[0]!.result).toEqual({ kind: "REFUSED", message: "Not now." });
    expect(field("QUESTION")!.value).toBe("Ask the builders first.");
    // The phone's stack grows for a reason by this name (12-map.css).
    expect(page().querySelector(".m4Undo-refused")!.textContent).toContain("Not now.");
  });

  it("signed words Start no longer takes are written again at the next press, never sent twice", async () => {
    let first = true;
    harness.submit = vi.fn(async () => {
      if (!first) return { kind: "STARTED", runId: crypto.randomUUID() } as V4AskOutcome;
      first = false;
      return { kind: "REFUSED", message: "stale", startPathsStale: true } as V4AskOutcome;
    });
    await mount();
    await tick(M1);
    await link(M1, M2);
    await click(digButton());
    await undoRunsOut();
    expect(notes()).toContain(CATALOG["v4.dig.failed"]);
    combine.mockResolvedValue({ source: "AI", title: "Again", question: "Written again?", combine_ref: "new.sig" });
    await click(digButton());
    await undoRunsOut();
    expect(combine).toHaveBeenCalledTimes(2);
    expect(sent()[1]!.paths).toEqual(linked("Again", "Written again?", "new.sig"));
  });

  it("the path linked cards added says who added it and that cards were put together; the cards it took are no cards any more", async () => {
    stage.changes = changes({
      added_paths: [{ position_ref: "added:more-kp01", line: "Prices fell while plants were late.", summary: "What both show together.", fate: "HELD_UP",
        added_on: "2026-12-24", added_by: "Quiet Heron", joined_cards: [M1, M2] } as OwnerPublicChanges["added_paths"][number]],
      dug_cards: [{ place: M1, position_ref: "added:more-kp01" }, { place: M2, position_ref: "added:more-kp01" }]
    });
    await mount();
    expect(flat(page())).toContain(word("v4.public.addedPath.linked", { name: "Quiet Heron", date: formatDate("en", "2026-12-24T00:00:00.000Z", { dateStyle: "long", timeZone: "UTC" }), count: 2 }));
    expect([box(M1), box(M2)]).toEqual([null, null]);
    expect(row(M1)).toBeNull();
    expect(box(M3)).not.toBeNull();
  });

  it("an open question the link took is no card any more either, though only the path's first card names it", async () => {
    await mount();
    const open = panel().querySelector<HTMLElement>('[data-pick-box^="open:"]')!.getAttribute("data-pick-box")!;
    const place = open.slice("open:".length);
    await unmountMap();
    stage.changes = changes({
      added_paths: [{ position_ref: "added:more-kp01", line: "Prices fell while plants were late.", summary: "What both show together.", fate: "HELD_UP",
        added_on: "2026-12-24", added_by: "Quiet Heron", joined_cards: [M1, place] } as OwnerPublicChanges["added_paths"][number]],
      dug_cards: [{ place: M1, position_ref: "added:more-kp01" }, { place, position_ref: "added:more-kp01" }]
    });
    await mount();
    expect(row(M1)).toBeNull();
    expect(row(place)).toBeNull();
    expect(box(M3)).not.toBeNull();
  });

  it("its author's account is gone and the read gives no count: the line of any path whose author is gone, with no count", async () => {
    stage.changes = changes({ added_paths: [{ position_ref: "added:more-kp01", line: "Prices fell.", summary: "In short.", fate: "HELD_UP", added_on: "2026-12-24", added_by: null }],
      dug_cards: [{ place: M1, position_ref: "added:more-kp01" }] });
    await mount();
    expect(flat(page())).toContain(word("v4.map.addedOnPublicPage", { date: formatDate("en", "2026-12-24T00:00:00.000Z", { dateStyle: "long", timeZone: "UTC" }) }));
    expect(flat(page())).not.toMatch(/cards together|\{count\}/u);
  });

  it("its author's account is gone and the read keeps the count: from how many cards it was made is still said", async () => {
    stage.changes = changes({ added_paths: [{ position_ref: "added:more-kp01", line: "Prices fell.", summary: "In short.", fate: "HELD_UP", added_on: "2026-12-24", added_by: null,
      joined_count: 3 } as OwnerPublicChanges["added_paths"][number]], dug_cards: [{ place: M1, position_ref: "added:more-kp01" }] });
    await mount();
    expect(flat(page())).toContain(word("v4.public.addedPathGone.linked", { date: formatDate("en", "2026-12-24T00:00:00.000Z", { dateStyle: "long", timeZone: "UTC" }), count: 3 }));
  });

  it("on a private debate the same cards stay one dig, with a path for each", async () => {
    stage.public = false;
    await mount();
    await tick(M1, M2);
    await click(digButton());
    await undoRunsOut();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]!.places).toEqual([M1, M2]);
    expect(sent()[0]!.paths!.paths).toHaveLength(2);
  });
});
