import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { PublicDebate } from "@debateai/contract";
import {
  cardDigsOfPlan, linkedCardsAfter, linkedCardsPlan, linkedCombineRequest, linkedOwnWords, linkedToWrite, takenCards, takenInLink
} from "../../apps/ui/lib/v4/linkedCards.js";
import { pathPlanMembersKey, pathPlanReduce, type PathLinkAction, type PathPlan } from "../../apps/ui/lib/v4/pathPlan.js";
import { byCardOrder, publicCardView, publicLinkedDigAsk, type PublicPathView } from "../../apps/ui/lib/v4/publicPage.js";
import type { CardTaken } from "../../apps/ui/lib/v4/severalDigs.js";

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const card = (id: string, text: string): PublicPathView => publicCardView({ id, kind: id === "w" ? "WOULD_CHANGE" : "OBJECTION", text, star: false, pathId: null })!;
const CARDS = [card("o:0", "Zero."), card("o:1", "One."), card("o:2", "Two."), card("o:10", "Ten."), card("w", "Change.")];
const NONE: ReadonlyMap<string, CardTaken> = new Map();
const taken = (...of: readonly (readonly [string, CardTaken])[]): ReadonlyMap<string, CardTaken> => new Map(of);
const plan = (cards = CARDS, of = NONE): PathPlan => linkedCardsPlan(null, cards, of, false);
const act = (from: PathPlan, ...actions: readonly PathLinkAction[]): PathPlan => actions.reduce((held, action) => pathPlanReduce(held, action).plan, from);
const tick = (key: string): PathLinkAction => ({ type: "TICK", key, max: 99 });
const link = (key: string, withKey: string): PathLinkAction => ({ type: "LINK", key, withKey });
const keys = (paths: readonly { key: string }[]): string[] => paths.map((path) => path.key);
const inLink = (from: PathPlan): string[] => keys(from.paths.find((path) => path.linked !== undefined)?.linked?.from ?? []);

describe("the list of the cards", () => {
  it("starts with nothing ticked, in the page's order, and is the same list while the page is the same", () => {
    const list = plan();
    expect([keys(list.paths), keys(list.more)]).toEqual([[], ["o:0", "o:1", "o:2", "o:10", "w"]]);
    const ticked = act(list, tick("o:1"));
    expect(linkedCardsPlan(ticked, CARDS, NONE, false)).toBe(ticked);
    const linked = act(ticked, link("o:1", "w"));
    expect(linkedCardsPlan(linked, CARDS, NONE, false)).toBe(linked);
  });

  it("a new card comes unticked in its place; one that went leaves, also from a link, whose other cards stay ticked", () => {
    const linked = act(plan(), tick("o:1"), link("o:1", "o:2"), tick("w"));
    const without = linkedCardsPlan(linked, CARDS.filter((one) => one.ref !== "o:2"), NONE, false);
    expect(keys(without.paths)).toEqual(["o:1", "w"]);
    expect(without.rows).not.toContain("o:2");
    const more = linkedCardsPlan(linked, [CARDS[0]!, card("o:9", "Nine."), ...CARDS.slice(1)], NONE, false);
    expect(more.rows).toEqual(["o:0", "o:9", "o:1", "o:2", "o:10", "w"]);
    expect(keys(more.more)).toEqual(["o:0", "o:9", "o:10"]);
    expect(linkedCardsPlan(more, [CARDS[0]!, card("o:9", "Nine."), ...CARDS.slice(1)], NONE, false)).toBe(more);
  });

  it("a card another dig took is unticked alone; in a link it stays, also once its path is why it left the page, until it is taken out", () => {
    const alone = linkedCardsPlan(act(plan(), tick("o:0"), tick("w")), CARDS, taken(["o:0", "DIGGING"]), false);
    expect(keys(alone.paths)).toEqual(["w"]);
    const linked = act(plan(), tick("o:1"), link("o:1", "o:2"));
    const after = linkedCardsPlan(linked, CARDS.filter((one) => one.ref !== "o:2"), taken(["o:2", "DUG"]), false);
    expect(inLink(after)).toEqual(["o:1", "o:2"]);
    expect(takenInLink(after, taken(["o:2", "DUG"]))).toMatchObject({ card: "Two.", how: "DUG" });
    expect(takenInLink(after, NONE)).toBeNull();
    const out = linkedCardsPlan(act(after, { type: "TAKE_OUT", key: "o:2" }), CARDS.filter((one) => one.ref !== "o:2"), taken(["o:2", "DUG"]), false);
    expect([keys(out.paths), out.rows]).toEqual([["o:1"], ["o:0", "o:1", "o:10", "w"]]);
  });

  it("an Undo never brings back a tick on a card that is taken now", () => {
    const list = act(plan(), tick("o:0"), { type: "UNTICK", key: "o:0" });
    const undone = pathPlanReduce(list, { type: "UNDO" }).plan;
    expect(keys(undone.paths)).toEqual(["o:0"]);
    expect(keys(linkedCardsPlan(undone, CARDS, taken(["o:0", "DIGGING"]), false).paths)).toEqual([]);
    expect(linkedCardsAfter(act(plan(), tick("o:0")), ["o:0"])).toMatchObject({ paths: [], undo: [] });
  });

  it("a card whose words changed on the page takes them, also when nothing is ticked", () => {
    const now = CARDS.map((one) => (one.ref === "o:1" ? card("o:1", "One, corrected.") : one));
    expect(linkedCardsPlan(plan(), now, NONE, false).more[1]!.question).toBe("One, corrected.");
    const linked = act(plan(), tick("o:1"), link("o:1", "o:2"));
    expect(linkedCardsPlan(linked, now, NONE, false).paths[0]!.viewpoints[0]!.question).toBe("One, corrected.");
  });
});

describe("what it digs", () => {
  it("the site's order: what would change the answer, then the objections by number", () => {
    expect(["o:10", "more-b", "o:2", "w", "more-a", "o:0"].sort(byCardOrder)).toEqual(["w", "o:0", "o:2", "o:10", "more-a", "more-b"]);
  });

  it("one dig for each path, in the list's order; a link's cards in the site's order; nothing when a card is not on the page", () => {
    const list = act(plan(), tick("o:0"), tick("o:10"), link("o:10", "w"));
    const digs = cardDigsOfPlan(list, CARDS)!;
    expect(digs.map((dig) => keys(dig.cards.map((one) => ({ key: one.ref }))))).toEqual([["o:0"], ["w", "o:10"]]);
    expect(digs.map((dig) => dig.joined === null)).toEqual([true, false]);
    expect(cardDigsOfPlan(list, CARDS.slice(0, 2))).toBeNull();
  });

  it("the AI is asked by the site's order of the cards, whatever order they were linked in", () => {
    const one = act(plan(), tick("o:10"), link("o:10", "w")).paths[0]!;
    const other = act(plan(), tick("w"), link("w", "o:10")).paths[0]!;
    expect(linkedCombineRequest("ref", one, "plain")).toEqual(linkedCombineRequest("ref", other, "plain"));
    expect(linkedCombineRequest("ref", one, "plain").context).toMatchObject({ places: ["w", "o:10"] });
    expect(pathPlanMembersKey(one)).toBe(pathPlanMembersKey(other));
    const two = act(plan(), tick("o:2"), link("o:2", "o:0"));
    const three = act(two, link(two.paths[0]!.key, "w")).paths[0]!;
    expect(linkedCombineRequest("ref", three, "plain")).toMatchObject({ context: { places: ["w", "o:0", "o:2"] },
      members: [{ pick_no: 1, question: "Change." }, { pick_no: 2, question: "Zero." }, { pick_no: 3, question: "Two." }] });
    // Other cards are other words.
    expect(pathPlanMembersKey(act(plan(), tick("o:0"), link("o:0", "w")).paths[0]!)).not.toBe(pathPlanMembersKey(one));
  });

  it("words are an AI's to write only where the person wrote none", () => {
    const list = act(plan(), tick("o:0"), link("o:0", "o:1"));
    expect(linkedToWrite(list, list.paths[0]!)).toBe(true);
    expect(linkedOwnWords(list.paths[0]!)).toEqual([]);
    const written = act(act(list, { type: "WRITE_JOINED", key: list.paths[0]!.key }), { type: "COMBINE_WRITTEN", key: list.paths[0]!.key, title: "T", question: "Q", combineRef: "r" } as never);
    expect([linkedToWrite(written, written.paths[0]!), linkedOwnWords(written.paths[0]!)]).toEqual([false, []]);
    const mine = act(written, { type: "SET_JOINED_WORDS", key: written.paths[0]!.key, title: "Mine", question: "Q" });
    expect([linkedToWrite(mine, mine.paths[0]!), linkedOwnWords(mine.paths[0]!)]).toEqual([false, ["Mine", "Q"]]);
  });

  it("the ask names every card as its place and its pick, and the path's members by number; not one card, and no card that is none", () => {
    const ask = (cards: readonly PublicPathView[], members: readonly string[]) => publicLinkedDigAsk({ publicRef: "f1000000-0000-4000-8000-000000000001", question: "Main?", cards,
      path: { title: "T", question: "Q", members }, catalog: CATALOG, locale: "en", mode: "quick" });
    const sent = ask([CARDS[3]!, CARDS[4]!], ["o:10", "w"])!;
    expect(sent.parent).toMatchObject({ places: ["w", "o:10"], picks: [{ place: "w", text: "Change." }, { place: "o:10", text: "Ten." }] });
    expect(sent.startPaths.paths).toEqual([{ title: "T", question: "Q", members: [{ pick_no: 2 }, { pick_no: 1 }] }]);
    expect(sent.questionLine).toContain("Change.");
    expect(sent.questionLine).toContain("Ten.");
    expect(ask([CARDS[0]!], ["o:0"])).toBeNull();
    const { card: _card, ...path } = CARDS[0]!;
    expect(ask([path, CARDS[1]!], ["o:0", "o:1"])).toBeNull();
  });
});

it("the cards no dig can take: those being dug, the reader's own just started, and every card of a dig whose path is on the page", () => {
  const debate = { held_cards: ["o:0", "o:3"], dug_cards: [{ place: "o:3", position_ref: "added:o:3" }], contributions: [{ position_ref: "added:w", joined_cards: ["w", "o:4"] }, { position_ref: "added:o:5", added_path: true }, { position_ref: "p-fares" }] } as unknown as PublicDebate;
  expect([...takenCards(debate, ["o:1"])]).toEqual([["o:1", "DIGGING"], ["o:0", "DIGGING"], ["o:3", "DUG"], ["w", "DUG"], ["o:4", "DUG"], ["o:5", "DUG"]]);
  expect(takenCards({} as PublicDebate, []).size).toBe(0);
});
