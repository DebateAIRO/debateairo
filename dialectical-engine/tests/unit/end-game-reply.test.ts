// tests/unit/end-game-reply.test.ts
// An end game's reply read generously: whichever way an AI says which line or entry it means, it is found when only one can be meant and never
// guessed between two; and the marks the AIs use among themselves are told to a person in words. Pure functions, data made up.
import { describe, expect, it } from "vitest";
import { END_GAME_REPLY_REPAIRS } from "@debateai/providers";
import { endGameText, withoutMarks, type EndGameDraft } from "@debateai/story";
import { findingForPerson, shownToAi, tidyAttack, tidyCheck, tidyWriter, toldInWords, type ReplyRepairs } from "../../packages/story/src/end-game-reply.js";

const line = (text: string, over: Partial<EndGameDraft["parts"][number]["lines"][number]> = {}) =>
  ({ text, state: "SETTLED" as const, other: null, why: null, rests_on: ["N1"], ...over });
const DRAFT: EndGameDraft = {
  title: "One large panettone",
  parts: [
    { heading: "Dough", lines: [
      line("Strong flour: 500 g"), // L1
      line("Butter: 180 g"), // L2
      line("Butter for the tin: 20 g"), // L3
      line("Let the dough rise for 12 hours at 24 °C, until it has tripled", { state: "STILL_OPEN", why: "One path says 10 hours.", other: "10 hours" }) // L4
    ] },
    { heading: "Baking", lines: [
      line("Bake at 170 °C for 50 minutes"), // L5
      line("Hang it upside down for 8 hours", { state: "NOT_ARGUED", rests_on: [] }), // L6
      line("Bake at 160 °C for the last 10 minutes"), // L7
      line("Say \"it's done\" when a skewer comes out dry") // L8
    ] }
  ],
  choices: [{ choice: "Butter, not oil", why: "It keeps the crumb soft for longer." , rests_on: ["A1"] }],
  entries: [], why_this_version: "It stays soft the longest.", stands_against: "", what_next: "Buy strong flour first.", checking_changed: null
};
const WORDS: Readonly<Record<string, string>> = { N1: "The starter must be fed three times before the first dough", N2: "Candied orange peel, 120 g",
  A1: "A cold rise", N95: "never told" };
const shown = shownToAi({ draft: DRAFT, refs: new Set(["N1", "N2", "N95", "A1", "P4"]), wordsOfRef: (ref) => WORDS[ref] ?? null, ordinary: new Set(["N95"]) });

describe("which line is meant", () => {
  const lineOf = (said: unknown) => shown.lineOf(said).ref;

  it.each([
    "L4", " L4 ", "l4", "[L4]", "(L4)", "**L4**", "L4.", "L 4", "4", 4, "#4", "line 4", "Line 4", "line no. 4", "Line number 4:", "lines 4", ["L4"], { ref: "L4" }, { line: 4 }, [4], [["L4"]], ["L4", "Let the dough rise for 12 hours"], ["Let the dough rise for 12 hours at 24 °C, until it has tripled"],
    { number: 4, text: "Let the dough rise for 12 hours at 24 °C, until it has tripled" },
    "Let the dough rise for 12 hours at 24 °C, until it has tripled",
    "let the dough  rise for 12 hours at 24 °C, until it has tripled.",
    "Let the dough rise for 12 hours",
    "Let the dough rise for 12 hours at 24 °C, until…",
    "Let the dough rise for 12 hours at 24 °C, until it has tripled [still open: One path says 10 hours.; the other option: 10 hours]",
    "L4 Let the dough rise for 12 hours at 24 °C, until it has tripled",
    "L4: Let the dough rise for 12 hours at 24 °C, until it has tripled [still open: One path says 10 hours.; the other option: 10 hours]",
    "Line 4: Let the dough rise", "4. Let the dough rise for 12 hours", "L4 (the first rise)", "the rise in L4", "L4 - the rise is too warm",
    "“Let the dough rise for 12 hours at 24 °C, until it has tripled”"
  ])("%j is L4", (said) => { expect(lineOf(said)).toBe("L4"); });

  it("quotation marks and dashes of any kind, and a line another one begins like", () => {
    expect(lineOf("Say “it’s done” when a skewer comes out dry")).toBe("L8");
    expect(lineOf("Butter: 180 g")).toBe("L2");
    expect(lineOf("Butter for the tin")).toBe("L3");
    expect(lineOf("- Butter: 180 g")).toBe("L2");
  });

  it.each<readonly [unknown, string]>([
    ["L9", "a line there is not"], ["0", "no line zero"], ["2.5", "no number of a line"], ["Butter", "the start of two lines"], ["Bake at 1", "a number cut in two"], ["Bake at 170 °C for 5", "the same, in a copy long enough to be a part of a line"],
    ["Bake", "two lines"], ["180", "digits alone"], ["L4 or L5", "two lines named"], ["L4, L5", "two lines named"], [["L4", "L5"], "two lines given"],
    ["L4 Bake at 170 °C for 50 minutes", "the mark of one line and the words of another"], ["Line 1: Butter: 180 g", "the same, in words"],
    [["L4", "Bake at 170 °C for 50 minutes"], "a mark and another line's words, in a list"], [{ line: 4, entry: "L5" }, "two lines given by name"], [false, "no text"], [[], "an empty list"],
    ["One large panettone", "the title"], ["It keeps the crumb soft for longer.", "a choice's reason"], ["the whole answer", "no line at all"], [true, "no text"], [{}, "nothing"]
  ])("%j finds no line: %s", (said) => { expect(shown.lineOf(said)).toEqual({ ref: null, how: "NOT_FOUND" }); });

  it("nothing said is nothing said, never a line that was not found", () => {
    for (const none of [null, undefined, "", "  "]) expect(shown.lineOf(none)).toEqual({ ref: null, how: "NONE" });
  });

  it("two lines with the same words are told apart by the mark alone", () => {
    const twice = shownToAi({ draft: { ...DRAFT, parts: [{ heading: null, lines: [line("Rest one hour"), line("Rest one hour")] }] }, refs: new Set() });
    expect(twice.lineOf("Rest one hour").ref).toBeNull();
    expect(twice.lineOf("L2 Rest one hour").ref).toBe("L2");
  });

  it("every line, copied as the AI was shown it, whole or without its number", () => {
    const rows = endGameText(DRAFT).split("\n").filter((row) => /^L\d/u.test(row));
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      const ref = row.split(" ")[0]!;
      expect(lineOf(row)).toBe(ref);
      expect(lineOf(row.slice(ref.length + 1))).toBe(ref);
    }
  });

  it("a very long text is read in no time", () => {
    const from = performance.now();
    lineOf("[".repeat(200_000));
    lineOf("L4 ".repeat(100_000));
    tidyAttack({ found: "( L4 ".repeat(50_000), why: null, fix: null, line: null }, shown, new Set());
    toldInWords("(L4, ".repeat(20_000), shown, 4_000);
    toldInWords(`L4${" ".repeat(100_000)}P4${"\n".repeat(100_000)}x`, shown, 4_000);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});

describe("which entry is meant", () => {
  it("its mark in any spelling, or its text; a path's own mark as it stands", () => {
    for (const said of ["N1", "n1", "[N1]", "entry 1", 1, WORDS.N1!, `N1: ${WORDS.N1!}`, "The starter must be fed three times"]) expect(shown.entryOf(said).ref, String(said)).toBe("N1");
    expect(shown.entryOf("A1").ref).toBe("A1");
    expect(shown.entryOf("N7").ref).toBeNull();
  });
});

describe("a text a person reads", () => {
  const told = (text: string) => toldInWords(text, shown, 4_000);
  it.each([
    ["The base burns.", "The base burns."],
    ["L2 is too much.", "\"Butter: 180 g\" is too much."],
    ["The butter (L2) is too much.", "The butter is too much."],
    ["The butter (see L2 and N1) is too much.", "The butter is too much."],
    ["L2 Butter: 180 g is too much.", "Butter: 180 g is too much."],
    ["The line \"L2\" is too much.", "The line \"Butter: 180 g\" is too much."],
    ["L4 is too long.", "\"Let the dough rise for 12 hours at 24 °C, until it has tripled\" is too long."],
    ["N1 is not used.", "\"The starter must be fed three times before the first dough\" is not used."],
    // A mark nobody has words for goes; a word the debate uses itself stays, and so does one that is no mark here.
    ["As P4 says, it burns.", "As says, it burns."],
    ["Wear an N95 mask near L77.", "Wear an N95 mask near L77."],
    ["Nobody argued the hanging [not argued in this debate], so test it.", "Nobody argued the hanging, so test it."],
    ["The rise is open [still open: One path says 10 hours.; the other option: 10 hours].", "The rise is open."]
  ])("%s", (text, expected) => { expect(told(text)).toBe(expected); });

  it("never longer than allowed, never empty, and the same text when it holds no mark", () => {
    const many = "L4 and ".repeat(100);
    expect(toldInWords(many, shown, 800)).not.toMatch(/L4/u);
    expect(toldInWords(many, shown, 800)!.length).toBeLessThanOrEqual(800);
    expect(told("P4")).toBeNull();
    expect(withoutMarks("Two breaks\n\nstay [as they are].")).toBe("Two breaks\n\nstay [as they are].");
  });

  it("a finding: its reason stands in where nothing is left of it, and null when nothing is left of either", () => {
    const whole = { found: false, why: false };
    expect(findingForPerson({ found: "P4", why: "It burns." }, whole, shown)).toEqual({ found: "It burns.", why: null });
    expect(findingForPerson({ found: "P4", why: "P4" }, whole, shown)).toBeNull();
    expect(findingForPerson({ found: "It burns. The tray would", why: null }, { found: true, why: false }, shown)).toEqual({ found: "It burns.", why: null });
    expect(findingForPerson({ found: "It burns because the tray would", why: null }, { found: true, why: false }, shown)!.found).toBe("It burns because the tray would…");
  });
});

describe("the replies' forms", () => {
  const attack = (reply: unknown) => {
    const repairs: ReplyRepairs = new Set();
    return { ...tidyAttack(reply, shown, repairs), repairs: [...repairs] };
  };
  const FOUND = { found: "It burns.", why: "The tin is thin.", fix: "Use a tray.", line: "L5" };

  it("an attack as asked is untouched", () => {
    expect(attack(FOUND)).toMatchObject({ value: FOUND, repairs: [] });
    const nothing = { found: null, why: null, fix: null, line: null };
    expect(attack(nothing)).toMatchObject({ value: nothing, repairs: [] });
  });

  it("nothing found, with words on it; a member nobody asked for; a text in a list", () => {
    expect(attack({ found: null, why: "The answer holds.", fix: null, line: "L1" })).toMatchObject({ value: { found: null, why: null, fix: null, line: null }, repairs: ["NOTHING_FOUND_EXPLAINED"] });
    expect(attack({ ...FOUND, severity: "high" })).toMatchObject({ value: FOUND, repairs: ["UNASKED_KEYS"] });
    expect(attack({ ...FOUND, why: ["The tin is thin."] })).toMatchObject({ value: FOUND });
  });

  it("a reply that found nothing and still asks for a change, or that is no attack, is left for the schema to refuse", () => {
    for (const reply of [{ found: null, why: null, fix: "Use a tray.", line: null }, { broken: true }, [FOUND], "It burns.", null]) {
      expect(attack(reply)).toMatchObject({ value: reply, repairs: [] });
    }
  });

  it("a check: where a gap was left out, the place each of the others had is kept", () => {
    const repairs: ReplyRepairs = new Set();
    const gap = { gap: "No temperature.", entry: null, line: null, change: "Add it." };
    expect(tidyCheck({ gaps: [{}, gap] }, shown, repairs, false)).toMatchObject({ value: { gaps: [gap] }, kept: { member: "gaps", at: [1] } });
    expect(tidyCheck({ gaps: [{}, gap] }, shown, repairs, true)).toMatchObject({ value: { gaps: [{}, gap] } });
    expect(tidyCheck({ gaps: [] }, shown, new Set(), false)).toMatchObject({ value: { gaps: [] } });
  });

  it("after a dig: a part that says nothing in its form is left out, and the reply it came in is not changed", () => {
    const repairs: ReplyRepairs = new Set();
    const reply = Object.freeze({ parts: Object.freeze([]), entries: Object.freeze([]), moved: null, settled: "Less butter.", still_open: "honey" });
    expect(tidyWriter(reply, shown, repairs, []).value).toMatchObject({ moved: "", settled: "Less butter.", still_open: null });
    expect([...repairs]).toEqual(["DIG_PART_LEFT_OUT"]);
  });

  it("every mend's name fits the column it is stored in", () => {
    expect(new Set(END_GAME_REPLY_REPAIRS).size).toBe(END_GAME_REPLY_REPAIRS.length);
    for (const code of END_GAME_REPLY_REPAIRS) expect(code).toMatch(/^[A-Z][A-Z0-9_]{0,47}$/u);
  });
});
