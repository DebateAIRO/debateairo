// tests/unit/public-card-dig-admission.test.ts
// A dig on a card under a public debate's main question, as the API admits it before anything is charged: one card of the three kinds, a card the
// page shows with its text (or, for a path left out before Start, the owner's own stored question), and a card nobody is digging and no path was
// added from. The card's text is the API's own read, never what the dig sent; it goes into the dig's copy only. Made-up words and ids.
import { describe, expect, it } from "vitest";
import { PublicDebateSchema, PublicMaterialSchema, publicNotebookOf, type DigPick, type PublicDebate, type PublicDigParent } from "@debateai/contract";
import type { PublicCardTaken } from "@debateai/db";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import type { OpenPoint } from "../../apps/api/src/dig-admission.js";
import { admitPublicDig, publicMaterialOf, publicOpenPointAt } from "../../apps/api/src/public-tree.js";
import { pageEndGame, publicEndGame } from "../support/public-end-game-fixture.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
const { contributions: _c, main_answer_update: _m, reports: _r, ...snapshot } = seeded;
const ROOT = "f9000000-0000-4000-8000-000000000001";
const PAGE: PublicDebate = { ...(snapshot as PublicDebate),
  answer: { ...snapshot.answer, residual_objections: ["Fares pay for repairs.", "  ", "Buses fill up at rush hour."], reversal_point: "A study of fare-free towns." } };
const WOULD_CHANGE = PAGE.story_short!.change.text.trim();
const LEFT_OUT = "Would night trains help more than free fares?";

/** The ports as the asks route gives them; `states` names the cards that are not free, by reference; null: the debate is not public. */
function portsOf(page: PublicDebate, input: Readonly<{ states?: Readonly<Record<string, PublicCardTaken>> | null; leftOut?: Readonly<Record<string, string>> | "NONE" }> = {}) {
  const asked: string[] = [];
  return {
    asked,
    ports: {
      readPublicDebate: async () => page,
      tree: {
        readDigParent: async () => ({ root_run_id: ROOT, parent_run_id: ROOT, level: 1, writing: false }),
        readCards: async (ref: string) => { asked.push(ref); return input.states === null ? null : { taken: new Map(Object.entries(input.states ?? {})), arriving: new Set<string>(), joined: new Map() }; }
      },
      ...(input.leftOut === "NONE" ? {} : { leftOutText: async (place: string) => (input.leftOut === undefined || input.leftOut === "NONE" ? undefined : input.leftOut[place]) ?? null })
    }
  };
}
const view = (place: string, text = "My own view on it."): DigPick => ({ kind: "OWN_VIEW", suggestion_id: null, place, text });
const parentAt = (places: readonly string[], picks: readonly DigPick[] = [], extra: Partial<PublicDigParent> = {}): PublicDigParent =>
  ({ public_ref: PAGE.public_ref, places: [...places], mode: "quick", ...(picks.length === 0 ? {} : { picks: [...picks] }), ...extra });

describe("a dig on a card under a public debate's main question", () => {
  it("each kind is admitted on its card's own reference, with the card's text as the page (or the owner's list) has it", async () => {
    const { ports } = portsOf(PAGE, { leftOut: { "more-kp07": `  ${LEFT_OUT}  ` } });
    expect(await admitPublicDig({ parent: parentAt(["w"], [view("w")]), free: true }, ports))
      .toMatchObject({ kind: "ADMIT", positionRef: "added:w", parentRunId: ROOT, card: { place: "w", text: WOULD_CHANGE } });
    expect(await admitPublicDig({ parent: parentAt(["o:2"]), free: true }, ports))
      .toMatchObject({ kind: "ADMIT", positionRef: "added:o:2", card: { place: "o:2", text: "Buses fill up at rush hour." } });
    const leftOut = await admitPublicDig({ parent: parentAt(["more-kp07"], [{ kind: "HELPS_MAIN_QUESTION", suggestion_id: "more-kp07", place: "more-kp07",
      text: "Anything the person typed instead." }]), free: true }, ports);
    // Never the text the request carried: the owner's own stored question.
    expect(leftOut).toMatchObject({ kind: "ADMIT", positionRef: "added:more-kp07", card: { place: "more-kp07", text: LEFT_OUT } });
  });

  it("what would change the answer: the story's line, else the reversal point the page shows; with neither, no card", async () => {
    const { story_short: _story, ...noStory } = PAGE;
    expect(await admitPublicDig({ parent: parentAt(["w"]), free: false }, portsOf(noStory as PublicDebate).ports))
      .toMatchObject({ kind: "ADMIT", card: { place: "w", text: "A study of fare-free towns." } });
    const empty = { ...noStory, answer: { ...noStory.answer, reversal_point: "   " } } as PublicDebate;
    expect(await admitPublicDig({ parent: parentAt(["w"]), free: false }, portsOf(empty).ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  });

  it("an objection the page does not show, or shows empty, is refused: a place past the list, and an empty one", async () => {
    const { ports } = portsOf(PAGE);
    expect(await admitPublicDig({ parent: parentAt(["o:3"]), free: false }, ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
    expect(await admitPublicDig({ parent: parentAt(["o:1"]), free: false }, ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  });

  it("one card only, where cards may not be linked: mixed places, a pick on another place; and wherever, a dig under a contribution and a place of no kind are refused", async () => {
    const { ports, asked } = portsOf(PAGE);
    expect(await admitPublicDig({ parent: parentAt(["w", "o:0"]), free: false }, { ...ports, linkedCards: false })).toEqual({ kind: "NEEDS_A_PATH" });
    expect(await admitPublicDig({ parent: parentAt(["w"], [view("o:0")]), free: false }, { ...ports, linkedCards: false })).toEqual({ kind: "NEEDS_A_PATH" });
    expect(await admitPublicDig({ parent: parentAt(["w"], [], { dig_ref: "f2000000-0000-4000-8000-000000000001" }), free: false }, {
      ...ports, readPublicDebate: async () => ({ ...PAGE, contributions: [] }) })).toEqual({ kind: "NEEDS_A_PATH" });
    expect(await admitPublicDig({ parent: parentAt(["q:1"]), free: false }, ports)).toEqual({ kind: "NEEDS_A_PATH" });
    expect(await admitPublicDig({ parent: parentAt([]), free: false }, ports)).toEqual({ kind: "NEEDS_A_PATH" });
    // None of these asked whether the card was taken: they were refused first.
    expect(asked).toEqual([]);
  });

  it("an open point's own name (op:<digest>) is never taken from outside, as before it had one: refused without a cause, nothing asked, the right digest too", async () => {
    const page = PublicDebateSchema.parse({ ...PAGE, end_game: publicEndGame() });
    const place = publicOpenPointPlaceOf("Nobody checked the salt.");
    const { ports, asked } = portsOf(page);
    for (const parent of [parentAt([place]), parentAt([place], [view(place)]), parentAt([], [view(place)]), parentAt(["w"], [view(place)]), parentAt([place], [], { keep_private: true })]) {
      expect(await admitPublicDig({ parent, free: false }, ports)).toEqual({ kind: "NEEDS_A_PATH" });
    }
    expect(asked).toEqual([]);
  });

  it("a path left out before Start: refused to anyone but the debate's owner, and when the owner's list does not hold it", async () => {
    // A public page's dig (`public_parent`): no owner's list is read at all.
    expect(await admitPublicDig({ parent: parentAt(["more-kp07"]), free: false }, portsOf(PAGE, { leftOut: "NONE" }).ports)).toEqual({ kind: "NEEDS_A_PATH" });
    // A stranger's own map read of the debate reads nothing; the owner's list without that item reads nothing.
    expect(await admitPublicDig({ parent: parentAt(["more-kp07"]), free: false }, portsOf(PAGE, { leftOut: {} }).ports)).toEqual({ kind: "NEEDS_A_PATH" });
    expect(await admitPublicDig({ parent: parentAt(["more-kp09"]), free: false }, portsOf(PAGE, { leftOut: { "more-kp07": LEFT_OUT } }).ports))
      .toEqual({ kind: "NEEDS_A_PATH" });
    // A read that fails is no text.
    const failing = { ...portsOf(PAGE).ports, leftOutText: async () => { throw new Error("RUN_NOT_FOUND"); } };
    expect(await admitPublicDig({ parent: parentAt(["more-kp07"]), free: false }, failing)).toEqual({ kind: "NEEDS_A_PATH" });
  });

  it("a taken card is refused with its state: being dug, or dug (its path on the page); a card freed again is admitted", async () => {
    const taken = portsOf(PAGE, { states: { "added:w": "DIGGING", "added:o:0": "DUG" } });
    expect(await admitPublicDig({ parent: parentAt(["w"]), free: false }, taken.ports)).toEqual({ kind: "CARD_TAKEN", state: "DIGGING" });
    expect(await admitPublicDig({ parent: parentAt(["o:0"]), free: false }, taken.ports)).toEqual({ kind: "CARD_TAKEN", state: "DUG" });
    expect(taken.asked).toEqual([PAGE.public_ref, PAGE.public_ref]);
    // Kept private or finally failed: the database names the card no more.
    expect(await admitPublicDig({ parent: parentAt(["w"]), free: false }, portsOf(PAGE, { states: { "added:o:0": "DUG" } }).ports))
      .toMatchObject({ kind: "ADMIT", positionRef: "added:w" });
    // A debate no longer public by then.
    expect(await admitPublicDig({ parent: parentAt(["w"]), free: false }, portsOf(PAGE, { states: null }).ports)).toEqual({ kind: "NOT_FOUND" });
  });

  it("a guessed path the page does not have still needs a path; the checks before stay first", async () => {
    const { ports } = portsOf(PAGE);
    expect(await admitPublicDig({ parent: parentAt(["path:added:w"]), free: false }, ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
    expect(await admitPublicDig({ parent: parentAt(["path:not-on-the-page"]), free: false }, ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
    const many = ["One.", "Two.", "Three.", "Four."].map((text) => view("w", text));
    expect(await admitPublicDig({ parent: parentAt(["w"], many), free: true }, ports)).toEqual({ kind: "MALFORMED", reason: "FREE_PICKS_OVER" });
  });

  describe("several cards a person linked", () => {
    const linked = (page: PublicDebate, input: Parameters<typeof portsOf>[1] = {}) => ({ ...portsOf(page, input).ports, linkedCards: true });
    const admit = (places: readonly string[], input: Parameters<typeof portsOf>[1] = {}, picks: readonly DigPick[] = [], extra: Partial<PublicDigParent> = {}, free = false) =>
      admitPublicDig({ parent: parentAt(places, picks, extra), free }, linked(PAGE, input));

    it("are one dig, on the reference of the first in the cards' own order, whatever order they were named in, each with the page's text", async () => {
      const both = { kind: "ADMIT", positionRef: "added:w", card: { place: "w", text: WOULD_CHANGE, linked: [{ place: "o:0", text: "Fares pay for repairs." }] } };
      expect(await admit(["w", "o:0"])).toMatchObject(both);
      expect(await admit(["o:0", "w"], {}, [view("o:0"), view("w")])).toMatchObject(both);
      expect(await admit(["more-kp07", "o:2", "o:0"], { leftOut: { "more-kp07": LEFT_OUT } })).toMatchObject({ positionRef: "added:o:0",
        card: { place: "o:0", linked: [{ place: "o:2", text: "Buses fill up at rush hour." }, { place: "more-kp07", text: LEFT_OUT }] } });
      // The same card named twice is that card.
      const one = await admit(["w", "w"]);
      expect(one).toMatchObject({ kind: "ADMIT", positionRef: "added:w", card: { place: "w" } });
      expect(one).not.toHaveProperty("card.linked");
    });

    it("need every one free: refused with the first that is not and why, by the cards' order", async () => {
      expect(await admit(["o:2", "w", "o:0"], { states: { "added:o:0": "DUG", "added:o:2": "DIGGING" } })).toEqual({ kind: "CARD_TAKEN", state: "DUG", place: "o:0" });
      expect(await admit(["w", "o:2"], { states: { "added:o:0": "DUG" } })).toMatchObject({ kind: "ADMIT" });
      expect(await admit(["w", "o:0"], { states: null })).toEqual({ kind: "NOT_FOUND" });
    });

    it("are two to four cards of the debate itself: anything else among them, a fifth, a card without words, a dig under a contribution needs a path", async () => {
      const needs = { kind: "NEEDS_A_PATH" };
      const path = PAGE.story_short!.paths[0]!.position_ref;
      expect(await admit(["w", "general"])).toEqual(needs);
      // A path of the page among them is told as it was before cards could be linked.
      expect(await admit(["w", `path:${path}`])).toEqual({ kind: "MALFORMED", reason: "PICKS_NOT_ON_ONE_PATH" });
      expect(await admit(["w"], {}, [view("o:0")])).toEqual(needs);
      expect(await admit(["w", "o:0"], {}, [view("o:2")])).toEqual(needs);
      expect(await admit(["w", "o:0"], {}, [], { dig_ref: "f2000000-0000-4000-8000-000000000001" })).toMatchObject(needs);
      expect(await admit(["w", "o:1"])).toEqual({ ...needs, cause: "PUBLIC_DIG_PLACE_GONE" });
      expect(await admit(["w", "more-kp07"], { leftOut: "NONE" })).toEqual(needs);
      const roomy: PublicDebate = { ...PAGE, answer: { ...PAGE.answer, residual_objections: ["One.", "Two.", "Three.", "Four."] } };
      const of = (places: readonly string[], free: boolean) => admitPublicDig({ parent: parentAt(places), free }, linked(roomy));
      expect(await of(["w", "o:0", "o:1", "o:2"], false)).toMatchObject({ kind: "ADMIT" });
      expect(await of(["w", "o:0", "o:1", "o:2", "o:3"], false)).toEqual(needs);
      // The Free plan takes as many cards as it takes picks.
      expect(await of(["w", "o:0", "o:1"], true)).toMatchObject({ kind: "ADMIT" });
      expect(await of(["w", "o:0", "o:1", "o:2"], true)).toEqual({ kind: "MALFORMED", reason: "FREE_PICKS_OVER" });
    });

    it("an open point's own name among them, which only the server ever makes: no card of theirs, so refused before a card is read or a check is bought", async () => {
      const words = "The two paths disagree on the rise: 12 or 18 hours.";
      const page = { ...PAGE, end_game: publicEndGame({ open: [{ text: words, mark: "STILL_OPEN", would_change: null }] }) } as PublicDebate;
      const place = publicOpenPointPlaceOf(words);
      const { ports, asked } = portsOf(page);
      for (const places of [["w", place], [place, "o:0"]]) {
        expect(await admitPublicDig({ parent: parentAt(places), free: false }, { ...ports, linkedCards: true }), places.join()).toEqual({ kind: "NEEDS_A_PATH" });
      }
      expect(asked).toEqual([]);
    });

    it("are refused as before where the site does not offer linking, and no card's state is read; the site's own switch offers it", async () => {
      const { ports, asked } = portsOf(PAGE);
      expect(await admitPublicDig({ parent: parentAt(["w", "o:0"]), free: false }, { ...ports, linkedCards: false })).toEqual({ kind: "NEEDS_A_PATH" });
      expect(asked).toEqual([]);
      expect(await admitPublicDig({ parent: parentAt(["w", "o:0"]), free: false }, ports)).toMatchObject({ kind: "ADMIT", card: { place: "w", linked: [{ place: "o:0" }] } });
    });

    it("go into the dig's copy all together, in their order", () => {
      const card = { place: "w", text: WOULD_CHANGE, linked: [{ place: "o:0", text: "Fares pay for repairs." }] };
      expect(publicMaterialOf(PAGE, { now: new Date("2026-12-02T00:00:00.000Z"), card }).card).toEqual(card);
    });
  });

  it("the card's text goes into the dig's own copy only, which a runner of an older release cannot read", () => {
    const now = new Date("2026-12-02T00:00:00.000Z");
    const copy = publicMaterialOf(PAGE, { now, card: { place: "o:2", text: "Buses fill up at rush hour." } });
    expect(copy.card).toEqual({ place: "o:2", text: "Buses fill up at rush hour." });
    expect(publicMaterialOf(PAGE, { now })).not.toHaveProperty("card");
    // The copy as an older release read it: the same members without the card, refused whole with one.
    const older = PublicMaterialSchema.omit({ card: true }).strict();
    expect(older.safeParse(publicMaterialOf(PAGE, { now })).success).toBe(true);
    expect(older.safeParse(copy).success).toBe(false);
  });

  it("what the answer is written again from goes last into the dig's own copy, beside the card; without it the copy's bytes are as before", () => {
    const now = new Date("2026-12-02T00:00:00.000Z");
    const card = { place: "o:2", text: "Buses fill up at rush hour." };
    const base = { end_game: publicEndGame(), notebook: publicNotebookOf(PAGE, publicEndGame(), {}, {}) };
    const copy = publicMaterialOf(PAGE, { now, card, endGameBase: base });
    expect(copy.end_game_base).toEqual(base);
    expect(Object.keys(copy).slice(-2)).toEqual(["card", "end_game_base"]);
    const { end_game_base: _base, ...rest } = copy;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(publicMaterialOf(PAGE, { now, card })));
    // Strict, as the rest of the copy is: no member of anybody's own beside the two.
    expect(PublicMaterialSchema.safeParse({ ...copy, end_game_base: { ...base, settled: {} } }).success).toBe(false);
  });
});

describe("a dig on an open point of the owner's own answer, which the page shows too (eg:<version>:<index>; stage 2, Task 31b)", () => {
  const page = PublicDebateSchema.parse({ ...PAGE, end_game: publicEndGame() });
  const path = PAGE.story_short!.paths[0]!.position_ref;
  const [SHOWN, SETTLED, OWNERS] = ["Nobody checked the salt.", "Candied peel goes in last.", "Only my own dig found it."];
  const PLACE = "eg:first:7";
  /** The owner's list reads `text` at that place, on the path given. */
  const owns = (text: string, pathId: string | null = path) => async (): Promise<OpenPoint | null> => ({ version: "first", ref: "N7", pathId: pathId as OpenPoint["pathId"], text });
  const admit = (over: Readonly<{ parent?: PublicDigParent; page?: PublicDebate; reader?: () => Promise<OpenPoint | null> }>) =>
    admitPublicDig({ parent: over.parent ?? parentAt([PLACE]), free: true }, { ...portsOf(over.page ?? page).ports, ...(over.reader === undefined ? {} : { readOwnOpenPoint: over.reader }) });
  const GONE = { kind: "MALFORMED", reason: "OPEN_POINT_GONE" };

  it("lands on the point's path, its place as it was sent, no card asked for", async () => {
    const { ports, asked } = portsOf(page);
    const admitted = await admitPublicDig({ parent: parentAt([PLACE]), free: true }, { ...ports, readOwnOpenPoint: owns(SHOWN) });
    expect(admitted).toMatchObject({ kind: "ADMIT", positionRef: path, parentRunId: ROOT, places: [PLACE], picks: [] });
    expect(admitted).not.toHaveProperty("card");
    expect(asked).toEqual([]);
  });

  it("gone: not on the page, settled there, on a path the page does not show, a corrected page, a page without a list, under a dig, and for anyone but the owner", async () => {
    const corrected = PublicDebateSchema.parse({ ...PAGE, end_game: { harm: false, corrected: { answer: [SHOWN], details: [] } } });
    for (const over of [{ reader: owns(OWNERS) }, { reader: owns(SETTLED) }, { reader: owns(SHOWN, "b9") }, { reader: async () => null }, {},
      { reader: owns(SHOWN), page: corrected }, { reader: owns(SHOWN), page: PAGE }, { reader: owns(SHOWN), parent: parentAt(["eg:first:01"]) }]) {
      expect(await admit(over)).toEqual(GONE);
    }
    const dig = seeded.contributions!.find((one) => (one.dig_paths ?? []).length > 0)!;
    expect(await admit({ reader: owns(SHOWN), page: seeded, parent: parentAt([PLACE], [], { dig_ref: dig.update_ref }) })).toEqual(GONE);
  });

  it("comes alone: never beside another place or a pick", async () => {
    for (const parent of [parentAt([PLACE, `path:${path}`]), parentAt(["w", PLACE]), parentAt([PLACE], [view(PLACE)]), parentAt([`path:${path}`], [view(PLACE)])]) {
      expect(await admit({ reader: owns(SHOWN), parent })).toEqual({ kind: "MALFORMED", reason: "PICKS_NOT_ON_ONE_PATH" });
    }
  });
});

describe("anybody's dig on an open point of the page itself, by its place in the page's own list (stage 2, Task 31f)", () => {
  const path = PAGE.story_short!.paths[0]!.position_ref;
  const [ON_PATH, CONFLICT, SETTLED, ELSEWHERE, TOO_LONG] = ["Nobody checked the salt.", "The two paths disagree on the rise: 12 or 18 hours.", "Candied peel goes in last.", "On a path the page has no more.", "x".repeat(40_001)];
  const CONFLICT_PLACE = publicOpenPointPlaceOf(CONFLICT);
  const LATER = "c6000000-0000-4000-8000-000000000001";
  const item = (text: string, more: object = {}) => ({ text, mark: "STILL_OPEN" as const, would_change: null, ...more });
  /** The page as its read gives it to a reader. The fixture's paths have no `b<n>` names, so its first one is named so here. */
  const named = { ...PAGE, story_short: { ...PAGE.story_short!, paths: PAGE.story_short!.paths.map((one, at) => (at === 0 ? { ...one, position_ref: "b1" } : one)) } } as PublicDebate;
  const page = (version = "first") => ({ ...named, end_game: pageEndGame({ open: [item(ON_PATH, { dig_place: `eg:${version}:0`, dig_lands_on: "b1" }),
    item(CONFLICT, { dig_place: `eg:${version}:1`, dig_lands_on: `added:${CONFLICT_PLACE}` }), { ...item(SETTLED), mark: "SETTLED_LEFT_OUT" }, item(ELSEWHERE),
    item(TOO_LONG, { dig_place: `eg:${version}:4`, dig_lands_on: "b1" })] }) }) as PublicDebate;
  const admit = (parent: PublicDigParent, on: PublicDebate = page(), input: Parameters<typeof portsOf>[1] = {}, free = true) => {
    const { ports, asked } = portsOf(on, input);
    return admitPublicDig({ parent, free }, { ...ports, pageOpenPoints: true }).then((admission) => ({ admission, asked }));
  };
  const GONE = { kind: "MALFORMED", reason: "OPEN_POINT_GONE" };

  it("publicOpenPointAt: the item of the version the page shows, in the page's words, on the path it lands on; nothing else is one", () => {
    expect(publicOpenPointAt(page(), { version: "first", index: 0 })).toEqual({ version: "first", ref: null, pathId: "b1", text: ON_PATH });
    expect(publicOpenPointAt(page(), { version: "first", index: 1 })).toEqual({ version: "first", ref: null, pathId: null, text: CONFLICT });
    for (const place of [{ version: "first", index: 2 }, { version: "first", index: 3 }, { version: "first", index: 99 }, { version: LATER, index: 0 }]) expect(publicOpenPointAt(page(), place), JSON.stringify(place)).toBeNull();
    expect(publicOpenPointAt(page(LATER), { version: LATER, index: 0 })?.text).toBe(ON_PATH);
    for (const other of [PAGE, { ...PAGE, end_game: publicEndGame() }, { ...PAGE, end_game: { harm: false, corrected: { answer: [ON_PATH], details: [] } } }] as PublicDebate[]) {
      expect(publicOpenPointAt(other, { version: "first", index: 0 })).toBeNull();
    }
  });

  it("a point of a path lands on it, with the page's words for the dig's copy; one of no path is a card of its own, named by its words", async () => {
    const onPath = await admit(parentAt(["eg:first:0"]));
    expect(onPath.admission).toMatchObject({ kind: "ADMIT", positionRef: "b1", parentRunId: ROOT, places: ["eg:first:0"], picks: [], openPoint: { text: ON_PATH, path_id: "b1" } });
    expect(onPath.admission).not.toHaveProperty("card");
    expect(onPath.asked).toEqual([]);
    const conflict = await admit(parentAt(["eg:first:1"]));
    expect(conflict.admission).toMatchObject({ kind: "ADMIT", positionRef: `added:${CONFLICT_PLACE}`, card: { place: CONFLICT_PLACE, text: CONFLICT } });
    expect(conflict.asked).toEqual([PAGE.public_ref]);
  });

  it("somebody is digging it, or dug it; its path is on the page: the dig lands there and asks nothing of the cards", async () => {
    for (const state of ["DIGGING", "DUG"] as const) expect((await admit(parentAt(["eg:first:1"]), page(), { states: { [`added:${CONFLICT_PLACE}`]: state } })).admission).toEqual({ kind: "CARD_TAKEN", state });
    const added = { ...seeded.contributions![0]!, position_ref: `added:${CONFLICT_PLACE}`, added_path: true as const, own_rewrite: true, on_ref: null };
    const there = await admit(parentAt(["eg:first:1"]), { ...page(), contributions: [added] });
    expect(there.admission).toMatchObject({ kind: "ADMIT", positionRef: `added:${CONFLICT_PLACE}` });
    expect(there.admission).not.toHaveProperty("card");
    expect(there.asked).toEqual([]);
  });

  it("gone: another version, no such item, one settled, one that says no place, a place of another form, words no copy can hold, a path the page has no more, and under a dig", async () => {
    for (const place of [`eg:${LATER}:0`, "eg:first:99", "eg:first:2", "eg:first:3", "eg:first:01", "eg:first:4"]) expect((await admit(parentAt([place]))).admission, place).toEqual(GONE);
    expect((await admit(parentAt(["eg:first:0"]), { ...page(), story_short: PAGE.story_short! })).admission).toEqual(GONE);
    expect((await admit(parentAt(["eg:first:0"], [], { dig_ref: seeded.contributions![0]!.update_ref! }))).admission).toEqual(GONE);
  });

  it("comes alone; and the two lists are never mixed: without this word the page's own places are gone, and with it the owner's list is not asked", async () => {
    for (const parent of [parentAt(["eg:first:0", "w"]), parentAt(["w", "eg:first:1"]), parentAt(["eg:first:1"], [view("eg:first:1")])]) {
      expect((await admit(parent)).admission).toEqual({ kind: "MALFORMED", reason: "PICKS_NOT_ON_ONE_PATH" });
    }
    expect(await admitPublicDig({ parent: parentAt(["eg:first:0"]), free: true }, portsOf(page()).ports)).toEqual(GONE);
    const owners = async (): Promise<OpenPoint> => { throw new Error("the owner's list is not asked"); };
    expect(await admitPublicDig({ parent: parentAt(["eg:first:0"]), free: true }, { ...portsOf(page()).ports, pageOpenPoints: true, readOwnOpenPoint: owners })).toMatchObject({ kind: "ADMIT", positionRef: "b1" });
    expect(path).not.toBe("b1");
  });
});

describe("a dig of a narrower point a dig left open on a public page (open:<path>)", () => {
  const path = PAGE.story_short!.paths[0]!.position_ref;
  const withOpen: PublicDebate = { ...PAGE, open_now: [{ kind: "STILL_OPEN", text: "Whether it lasts.", would_settle: "Two more winters.", under: path, place: `open:${path}` }] };
  it("lands as a dig on that path while the page shows a point open there; no card is read or held", async () => {
    const { ports, asked } = portsOf(withOpen);
    expect(await admitPublicDig({ parent: parentAt([`open:${path}`]), free: true }, ports))
      .toMatchObject({ kind: "ADMIT", positionRef: path, parentRunId: ROOT, places: [`open:${path}`] });
    expect(asked).toEqual([]);
  });
  it("is a guess on a path the page shows no open point on, or a path the page does not show", async () => {
    expect(await admitPublicDig({ parent: parentAt([`open:${path}`]), free: true }, portsOf(PAGE).ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_QUESTION_CHANGED" });
    expect(await admitPublicDig({ parent: parentAt(["open:no-such-path"]), free: true }, portsOf(withOpen).ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  });
});

describe("why a dig on a public page cannot start, as the admission names it", () => {
  const DIG = "f2000000-0000-4000-8000-000000000001";
  /** A page the database answers for: `live` the page itself, `digLive` the dig above, `held` the review check (null: it fails). */
  const goneAt = (input: Readonly<{ live: boolean; digLive?: boolean; held?: boolean | null; page?: PublicDebate | null }>) => {
    const { ports } = portsOf(PAGE);
    const row = { root_run_id: ROOT, parent_run_id: ROOT, level: 1, writing: false };
    return { ...ports, readPublicDebate: async () => input.page === undefined ? PAGE : input.page,
      tree: { ...ports.tree, readDigParent: async (_ref: string, dig: string | null) => (dig === null ? input.live : input.live && input.digLive === true) ? row : null },
      isUnderReview: async () => { if (input.held === null) throw new Error("down"); return input.held === true; } };
  };
  const path = PAGE.story_short!.paths[0]!.position_ref;
  const onPath = parentAt([`path:${path}`]);
  const underDig = parentAt([`path:${path}`], [], { dig_ref: DIG });

  it("under review, no longer public, the dig above gone: each its own cause", async () => {
    expect(await admitPublicDig({ parent: onPath, free: false }, goneAt({ live: false, held: true }))).toEqual({ kind: "NOT_FOUND", cause: "PUBLIC_DIG_UNDER_REVIEW" });
    expect(await admitPublicDig({ parent: onPath, free: false }, goneAt({ live: false }))).toEqual({ kind: "NOT_FOUND", cause: "PUBLIC_DIG_NOT_PUBLIC" });
    expect(await admitPublicDig({ parent: underDig, free: false }, goneAt({ live: true }))).toEqual({ kind: "NOT_FOUND", cause: "PUBLIC_DIG_PARENT_GONE" });
    // The page itself gone too: the page, not the dig, is what is said.
    expect(await admitPublicDig({ parent: underDig, free: false }, goneAt({ live: false }))).toEqual({ kind: "NOT_FOUND", cause: "PUBLIC_DIG_NOT_PUBLIC" });
  });

  it("claims no cause it cannot be sure of: a page that could not be read just now, a failed review check, a server that cannot ask", async () => {
    expect(await admitPublicDig({ parent: onPath, free: false }, goneAt({ live: true, page: null }))).toEqual({ kind: "NOT_FOUND" });
    expect(await admitPublicDig({ parent: onPath, free: false }, goneAt({ live: false, held: null }))).toEqual({ kind: "NOT_FOUND" });
    const { isUnderReview: _ask, ...older } = goneAt({ live: false });
    expect(await admitPublicDig({ parent: onPath, free: false }, older)).toEqual({ kind: "NOT_FOUND" });
  });

  it("a dig the database keeps but the page no longer shows is the dig that is gone; on a dig still shown, only the path is", async () => {
    expect(await admitPublicDig({ parent: underDig, free: false }, { ...goneAt({ live: true, digLive: true }), readPublicDebate: async () => ({ ...PAGE, contributions: [] }) }))
      .toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PARENT_GONE" });
    const shown = seeded.contributions!.find((one) => (one.dig_paths ?? []).length > 0)!;
    expect(await admitPublicDig({ parent: parentAt(["path:not-in-the-dig"], [], { dig_ref: shown.update_ref }), free: false },
      goneAt({ live: true, digLive: true, page: seeded }))).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  });

  it("a checked point that left the page is gone; one still on it that no path cites only has no path to dig", async () => {
    const node = PAGE.answer.nodes![0]!.node_id;
    const noPaths = { ...PAGE, story_short: { ...PAGE.story_short!, paths: PAGE.story_short!.paths.map((one) => ({ ...one, node_refs: [] })) } } as PublicDebate;
    expect(await admitPublicDig({ parent: parentAt([`p:${node}`]), free: false }, portsOf(noPaths).ports)).toEqual({ kind: "NEEDS_A_PATH" });
    expect(await admitPublicDig({ parent: parentAt(["p:not-on-the-page"]), free: false }, portsOf(noPaths).ports)).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  });
});
