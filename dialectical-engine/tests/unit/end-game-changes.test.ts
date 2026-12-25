import { describe, expect, it } from "vitest";
import { EndGameSchema, type EndGame } from "@debateai/contract";
import { withChangedLines, type BroughtByDig } from "../../apps/runner/src/end-game-changes.js";

/** Task 36: which lines of a person's own answer their dig changed (Rulings 69 and 89). Made-up answers; no AI. */

type Said = string | Readonly<{ text: string; other?: string | null; state?: "SETTLED" | "STILL_OPEN" | "NOT_ARGUED"; why?: string | null }>;
const partOf = (heading: string | null, lines: readonly Said[]) => ({ heading, lines: lines.map((said) => {
  const line = typeof said === "string" ? { text: said } : said;
  return { state: "SETTLED" as const, other: null, why: null, unargued_amount: false, ...line };
}) });
const gameOf = (...parts: ReturnType<typeof partOf>[]): EndGame => EndGameSchema.parse({ asked_for: "A loaf", title: "The loaf", parts, choices: [],
  reasons: { why_this_version: "It held.", stands_against: "", what_next: "Bake it." }, open: [], set_aside: [], checking_changed: null, builds_on: null, harm: false });
const gameWith = (...lines: Said[]): EndGame => gameOf(partOf(null, lines));
const changedTexts = (game: EndGame): string[] => game.parts.flatMap((part) => part.lines).filter((line) => line.changed === true).map((line) => line.text);
/** Every line rests on what the dig brought (N9), but those named: they rest on what stood before (N1). */
const onTheDig = (game: EndGame, but: readonly string[] = []): BroughtByDig => ({ refs: new Set(["N9"]), rests_on: game.parts.flatMap((part, partAt) =>
  part.lines.map((line, lineAt) => ({ part: partAt, line: lineAt, refs: ["N1", ...(but.includes(line.text) ? [] : ["N9"])] }))) });
const changedIn = (after: EndGame, before: Parameters<typeof withChangedLines>[1], dig = onTheDig(after)): string[] => changedTexts(withChangedLines(after, before, dig));

describe("the lines a dig changed", () => {
  it("marks a line whose amount is another one, and none that says the same thing written differently", () => {
    expect(changedIn(gameWith("Butter: 170 g", "Salt: 8 g"), gameWith("Butter: 180 g", "salt ..... 8 g"))).toEqual(["Butter: 170 g"]);
    expect(changedIn(gameWith("Fold the peel in  last."), gameWith("fold the peel in last"))).toEqual([]);
    expect(changedIn(gameWith("Butter – 180g"), gameWith("Butter: 180 g"))).toEqual([]);
    expect(changedIn(gameWith("Rest it overnight."), gameWith("Rest it for an hour."))).toEqual(["Rest it overnight."]);
  });

  it("a line that rests on nothing the dig brought is not marked, whatever it says; nor any line of a dig that settled nothing", () => {
    const [before, now] = [gameWith("Bake 30 minutes at 230 °C", "Butter: 180 g"), gameWith("Bake at 230 °C for 30 minutes", "Butter: 170 g")];
    expect(changedIn(now, before)).toEqual(["Bake at 230 °C for 30 minutes", "Butter: 170 g"]);
    expect(changedIn(now, before, onTheDig(now, ["Bake at 230 °C for 30 minutes"]))).toEqual(["Butter: 170 g"]);
    expect(changedIn(now, before, { ...onTheDig(now), refs: new Set() })).toEqual([]);
    expect(changedIn(now, before, { ...onTheDig(now), rests_on: [] })).toEqual([]);
  });

  it.each([["Bake 30 minutes at 230 °C", "At 230 °C bake 30 minutes"], ["Fold in the peel, then the raisins", "Then fold in the raisins, the peel"], ["Butter ..... 180g", "butter: 180 g"], ["Butter: 180 g", "180 g butter"]])(
    "the same words and signs in another order or spelling are said before: %s, then %s", (before, now) => {
      expect(changedIn(gameWith(now), gameWith(before))).toEqual([]);
    });

  it.each([["Butter: 180 g", "Butter: 180 g, melted"], ["Butter: 180 g, melted", "Butter: 180 g"], ["Yeast: 5 g", "Yeast: .5 g"], ["Butter 100 g, sugar 200 g", "Sugar 100 g, butter 200 g"], ["Rest from 2 to 3 pm", "Rest from 3 to 2 pm"], ["Cover it", "Uncover it"]])(
    "a word, a sign or an amount that came, went or changed places is not: %s, then %s", (before, now) => {
      expect(changedIn(gameWith(now), gameWith(before))).toEqual([now]);
    });

  it("marks nothing without an answer before it, or after one staff corrected", () => {
    const game = gameWith("Butter: 170 g");
    expect(changedIn(game, null)).toEqual([]);
    expect(changedIn(game, { corrected: { answer: ["The loaf, corrected."], details: [] }, harm: false })).toEqual([]);
  });

  it.each([["Yeast: .5 g", "Yeast: 5 g"], ["Salt: <8 g", "Salt: 8 g"], ["Rum: 5 %", "Rum: 5 €"], ["Butter: 1 kg", "Butter: 1 cup"]])("a sign or a unit alone is a change: %s, before %s", (now, before) => {
    expect(changedIn(gameWith(now), gameWith(before))).toEqual([now]);
  });

  it("a line's other option counts: a new one, one that went, another one; not the same one again", () => {
    const open = (other: string | null): Said => ({ text: "Butter: 180 g", state: "STILL_OPEN", other });
    expect(changedIn(gameWith(open("170 g")), gameWith("Butter: 180 g"))).toEqual(["Butter: 180 g"]);
    expect(changedIn(gameWith("Butter: 180 g"), gameWith(open("170 g")))).toEqual(["Butter: 180 g"]);
    expect(changedIn(gameWith(open("170 g")), gameWith(open("160 g")))).toEqual(["Butter: 180 g"]);
    expect(changedIn(gameWith(open("170 g.")), gameWith(open("170 g")))).toEqual([]);
  });

  it("its reason or its state alone is no change: neither is one of the two things Ruling 69 compares", () => {
    expect(changedIn(gameWith({ text: "Butter: 180 g", state: "STILL_OPEN", why: "Nobody weighed it." }), gameWith("Butter: 180 g"))).toEqual([]);
  });

  it("a line that only moved, in its part or to another one, is not marked, and a line that went is not listed", () => {
    const before = gameOf(partOf("Dough", ["Flour: 500 g", "Salt: 8 g"]), partOf("Method", ["Bake it hot"]));
    expect(changedIn(gameOf(partOf("Method", ["Bake it hot", "Salt: 8 g"]), partOf("Dough", ["Flour: 500 g"])), before)).toEqual([]);
    expect(changedIn(gameOf(partOf("Dough", ["Salt: 8 g"])), before)).toEqual([]);
  });

  it("the number that counts a step is no part of what it says: one new step marks that step alone", () => {
    expect(changedIn(gameWith("1. Weigh the flour", "2. Rest the dough", "3. Bake it"), gameWith("1. Weigh the flour", "2. Bake it"))).toEqual(["2. Rest the dough"]);
    expect(changedIn(gameWith("• Weigh the flour"), gameWith("Weigh the flour"))).toEqual([]);
  });

  it("a number that counts nothing is part of it: a date that moved is a change", () => {
    expect(changedIn(gameWith("25. Dezember: Brot backen"), gameWith("24. Dezember: Brot backen"))).toEqual(["25. Dezember: Brot backen"]);
  });

  it("a line said once before and twice now is one new line; where its part tells which stood before, the other one is marked", () => {
    const twice = gameOf(partOf("Glaze", ["Water: 20 g"]), partOf("Dough", ["Water: 20 g"]));
    const now = withChangedLines(twice, gameOf(partOf("Dough", ["Water: 20 g"])), onTheDig(twice));
    expect(now.parts.map((part) => part.lines[0]!.changed)).toEqual([true, undefined]);
  });

  it("changes nothing else of the answer, takes a mark of before off, and what it gives is stored and read as it is", () => {
    const after = gameWith("Butter: 170 g", "Salt: 8 g");
    const marked = withChangedLines(after, gameWith("Butter: 180 g", "Salt: 8 g"), onTheDig(after));
    expect(EndGameSchema.parse(marked)).toEqual(marked);
    expect(marked.parts[0]!.lines[1]).not.toHaveProperty("changed");
    expect(withChangedLines(marked, gameWith("Butter: 170 g", "Salt: 8 g"), onTheDig(after))).toEqual(after);
  });
});
