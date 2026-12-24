import { describe, expect, it } from "vitest";
import { rootCardPlace, rootCardsAfter, rootCardsDigs, rootLinkNumbers, digCardPicks, digCardPlan } from "../../apps/ui/lib/v4/digCardPlan.js";
import { pathPlanReduce, type PathLinkAction, type PathPlan } from "../../apps/ui/lib/v4/pathPlan.js";
import { cardNamedShort } from "../../apps/ui/lib/v4/publicPage.js";
import { morePick, openPick } from "../../apps/ui/lib/v4/suggestions.js";
import type { V4DigPick } from "../../apps/ui/lib/v4/types.js";

const open = (id: string, text: string): V4DigPick => openPick({ id, kind: id === "w" ? "WOULD_CHANGE" : "OBJECTION", text, star: false, pathId: null });
const more = (id: string, title: string): V4DigPick => morePick({ id, title, question: `${title}?`, isNew: false } as Parameters<typeof morePick>[0]);
/** As the map lists them: the paths left out first, then the open questions. */
const CARDS = [more("more-a", "A"), more("more-b", "B"), open("o:1", "One."), open("o:10", "Ten."), open("w", "Change.")];
const K = { a: "more:more-a", b: "more:more-b", one: "open:o:1", ten: "open:o:10", w: "open:w" } as const;
const plan = (...actions: readonly PathLinkAction[]): PathPlan => actions.reduce((held, action) => pathPlanReduce(held, action).plan, digCardPlan(null, CARDS, [], false));
const tick = (key: string): PathLinkAction => ({ type: "TICK", key, max: 99 });
const link = (key: string, withKey: string): PathLinkAction => ({ type: "LINK", key, withKey });
const placesOf = (digs: ReturnType<typeof rootCardsDigs>): unknown[] => (digs ?? []).map((dig) => (dig.target.kind === "picks" ? dig.target.picks.map(rootCardPlace) : null));

describe("the digs of the cards under a public debate's main question, on the owner's map", () => {
  it("a card's place is what the public page calls it; a card of a path has none", () => {
    expect(CARDS.map(rootCardPlace)).toEqual(["more-a", "more-b", "o:1", "o:10", "w"]);
    expect(rootCardPlace(openPick({ id: "o:1", kind: "OBJECTION", text: "Of a path.", star: false, pathId: "b1" }))).toBeNull();
  });

  it("one dig for each row in the list's order; a link's cards numbered in the site's order, whichever was linked first", () => {
    const two = plan(tick(K.b), tick(K.ten), link(K.ten, K.w));
    const list = pathPlanReduce(two, link(two.paths.find((path) => path.linked !== undefined)!.key, K.a)).plan;
    const picks = digCardPicks(list, CARDS, [], null);
    const digs = rootCardsDigs(list, picks)!;
    expect(placesOf(digs)).toEqual(expect.arrayContaining([["more-b"], ["w", "o:10", "more-a"]]));
    expect(digs).toHaveLength(2);
    const dig = digs.find((one) => one.paths !== undefined)!;
    expect(dig.paths).toMatchObject({ source: "DIG_PICKS", width: 1, chosen_by: "PERSON" });
    expect(dig.paths!.paths).toHaveLength(1);
    const linkedPath = list.paths.find((path) => path.linked !== undefined)!;
    expect([...rootLinkNumbers(linkedPath, CARDS)]).toEqual([[K.w, 1], [K.ten, 2], [K.a, 3]]);
    expect(dig.paths!.paths[0]!.members).toEqual(linkedPath.viewpoints.map((viewpoint) => ({ pick_no: { [K.w]: 1, [K.ten]: 2, [K.a]: 3 }[viewpoint.key] })));
    // Nobody wrote its words: they are asked for at the send. The single card asks for nothing.
    expect(dig.toWrite).toMatchObject({ at: 0, own: null });
    expect(digs.find((one) => one !== dig)).not.toHaveProperty("toWrite");
    expect(rootCardsDigs(list, picks.slice(1))).toBeNull();
  });

  it("once one of them started its cards are ticked no more, the rest keeps its link, and no Undo brings the first back", () => {
    const list = plan(tick(K.one), tick(K.a), link(K.a, K.b));
    const after = rootCardsAfter(list, new Set([K.one]));
    expect(after.paths).toHaveLength(1);
    expect(after.paths[0]!.linked).toBeDefined();
    expect(after.undo).toEqual([]);
    const other = rootCardsAfter(list, new Set([K.a, K.b]));
    expect(other.paths.map((path) => path.key)).toEqual([K.one]);
    expect(other.more.map((path) => path.key)).toEqual(expect.arrayContaining([K.a, K.b]));
    expect(rootCardsAfter(list, new Set())).toBe(list);
  });

  it("a long card is named by its first words, cut at a word; a short one whole, without its own full stop", () => {
    expect(cardNamedShort("Two short words.")).toBe("Two short words");
    const long = cardNamedShort("Nuclear waste storage and public acceptance were raised but not argued through, in some countries.");
    expect(long).toBe("Nuclear waste storage and public acceptance were raised but not argued…");
    expect(long.length).toBeLessThanOrEqual(72);
    expect(cardNamedShort("x".repeat(200))).toHaveLength(72);
  });
});
