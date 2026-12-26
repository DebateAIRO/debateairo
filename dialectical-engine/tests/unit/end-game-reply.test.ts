// tests/unit/end-game-reply.test.ts
// An end game's reply read generously: whichever way an AI says which line or entry it means, it is found when only one can be meant and never
// guessed between two; and the marks the AIs use among themselves are told to a person in words. Pure functions, data made up.
import { describe, expect, it } from "vitest";
import { END_GAME_REPLY_REPAIRS } from "@debateai/providers";
import { EndGameAttackReplySchema, EndGameCheckReplySchema, endGameText, withoutMarks, type EndGameDraft } from "@debateai/story";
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
    "Line 4: Let the dough rise", "4. Let the dough rise for 12 hours", "Let the dough rise for 12 hours (L4)", "L4: let the dough rise for 12 hours at 24 °C, until it triples",
    "“Let the dough rise for 12 hours at 24 °C, until it has tripled”"
  ])("%j is L4", (said) => { expect(lineOf(said)).toBe("L4"); });

  it("quotation marks and dashes of any kind, and a line another one begins like", () => {
    expect(lineOf("Say “it’s done” when a skewer comes out dry")).toBe("L8");
    expect(lineOf("Butter: 180 g")).toBe("L2");
    expect(lineOf("Butter for the tin")).toBe("L3");
    expect(lineOf("- Butter: 180 g")).toBe("L2");
    // A copy that says it was cut may stop anywhere.
    expect(lineOf("Strong fl…")).toBe("L1");
  });

  it.each<readonly [unknown, string]>([
    ["L9", "a line there is not"], ["0", "no line zero"], ["2.5", "no number of a line"], ["Butter", "the start of two lines"], ["Bake at 1", "a number cut in two"], ["Bake at 170 °C for 5", "the same, in a copy long enough to be a part of a line"],
    ["Bake", "two lines"], ["180", "digits alone"], ["L4 or L5", "two lines named"], ["L4, L5", "two lines named"], [["L4", "L5"], "two lines given"],
    ["L4 Bake at 170 °C for 50 minutes", "the mark of one line and the words of another"], ["Line 1: Butter: 180 g", "the same, in words"],
    [["L4", "Bake at 170 °C for 50 minutes"], "a mark and another line's words, in a list"], [{ line: 4, entry: "L5" }, "two lines given by name"], [false, "no text"], [[], "an empty list"],
    ["One large panettone", "the title"], ["It keeps the crumb soft for longer.", "a choice's reason"], ["the whole answer", "no line at all"], [true, "no text"], [{}, "nothing"],
    ["L4 (the first rise)", "a remark beside a mark"], ["the rise in L4", "the same"], ["L4 - the rise is too warm", "the same"], ["not L4", "the same"],
    ["everything except L4", "the same"], ["after L4", "the same"], ["L4 of L8", "two marks"], ["the rise of L4 before L5 starts", "two marks in a sentence"],
    ["dough rise for 12 hours at 24", "the middle of a line"], ["Let the dough rise 12 hours at 24 °C", "a copy with a word left out"],
    ["Strong flour: 500 g, Butter: 180 g", "a copy that holds two lines"], ["Butter: 180 g, melted", "a copy that goes on after the line"],
    ["L3 Butter for the tin: 20 g, and L5", "a line's mark and words, then a second mark"],
    ["L2 Butter: 180 g, Butter for the tin: 20 g", "a line's mark and words, then another line's words"], ["Str", "a few letters"], ["Strong flo", "a short copy cut inside a word"]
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

});

/*
 * The runner waits for a reply to be read, and an AI may send a very long one: eight times the text may take about eight times as long, never
 * the sixty-four of a reading that goes back over the text for every part of it. Two timings of one run are compared, never one with a clock:
 * a slow machine is slow for both. The best of a few tries counts, so a pause of the machine in one of them says nothing.
 */
it("the spaces around a text do not count against its limit, and one over it only loses its marks", () => {
  expect(toldInWords(`${" ".repeat(60)}Too much: L2.${" ".repeat(60)}`, shown, 26)).toBe("Too much: \"Butter: 180 g\".");
  expect(toldInWords(`${" ".repeat(60)}Too much: L2.${" ".repeat(60)}`, shown, 25)).toBe("Too much:.");
});

describe("a text eight times as long takes about eight times as long to read, never the square of it", () => {
  const TIMES = 8;
  const LINEAR_AT_MOST = 3 * TIMES;
  const msOf = (read: () => unknown): number => {
    const from = performance.now();
    read();
    return performance.now() - from;
  };
  const growthOf = (read: (length: number) => unknown, length: number): number => {
    let [short, long] = [Infinity, Infinity];
    for (let round = 0; round < 6 && (round === 0 || long >= LINEAR_AT_MOST * short); round += 1) {
      // The short text is read often enough to be timed at all.
      for (let again = 0; again < 20; again += 1) short = Math.min(short, msOf(() => read(length)));
      for (let again = 0; again < 2; again += 1) long = Math.min(long, msOf(() => read(TIMES * length)));
    }
    return long / short;
  };
  const filled = (unit: string, length: number): string => unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
  /** Every member that holds a text, of each of the three replies. */
  const readAll = (text: string): void => {
    tidyAttack({ found: text, why: text, fix: text, line: text }, shown, new Set());
    tidyCheck({ gaps: [{ gap: text, entry: text, line: text, change: text }] }, shown, new Set(), false);
    tidyWriter({ title: text, parts: [{ heading: text, lines: [{ text, state: text, other: text, why: text, rests_on: text }] }], choices: [{ choice: text, why: text, rests_on: [text] }],
      entries: [{ entry: text, used: false, why: text }], why_this_version: text, stands_against: text, what_next: text, checking_changed: text }, shown, new Set(), ["title", "parts.*.lines.*.text"]);
  };

  it.each<readonly [string, (length: number) => string]>([
    ["a long run of spaces before its words", (length) => `${filled(" ", length)}x`], ["line breaks before its words", (length) => `${filled("\n", length)}x`],
    ["spaces between two words", (length) => `x${filled(" ", length)}x`], ["dashes", (length) => `${filled("-", length)}x`], ["dots", (length) => `${filled(".", length)}x`],
    ["brackets that open", (length) => filled("[", length)], ["marks", (length) => filled("L4 ", length)], ["marks in brackets", (length) => filled("(L4, ", length)],
    ["brackets that cite marks", (length) => filled("(L4) ", length)], ["marks far apart", (length) => `L4${filled(" ", length)}P4${filled("\n", length)}x`],
    ["a line's own mark, again and again", (length) => filled("[still open: a] ", length)], ["ordinary sentences", (length) => filled("The base will burn before the middle is done. ", length)]
  ])("%s", (_name, of) => {
    expect(growthOf((length) => readAll(of(length)), 1_000), "read").toBeLessThan(LINEAR_AT_MOST);
    expect(growthOf((length) => toldInWords(of(length), shown, 4_000), 4_000), "told to a person").toBeLessThan(LINEAR_AT_MOST);
  }, 120_000);

  it.each<readonly [string, (length: number) => string]>([
    ["\"line\" and spaces", (length) => `line${filled(" ", length - 5)}x`], ["\"entry\" and spaces", (length) => `entry${filled(" ", length - 6)}x`],
    ["dots", (length) => `${filled(".", length - 1)}x`], ["marks", (length) => filled("L4 ", length)], ["copied lines", (length) => filled("L5 Bake at 170 °C ", length)]
  ])("the place it names, up to the longest that is looked at: %s", (_name, of) => {
    const read = (length: number): void => {
      shown.lineOf(of(length));
      shown.entryOf(of(length));
    };
    expect(growthOf(read, 500)).toBeLessThan(LINEAR_AT_MOST);
  }, 120_000);

  it("a list of gaps, all but the last empty", () => {
    expect(growthOf((count) => tidyCheck({ gaps: [...Array.from({ length: count }, () => ""), "The eggs are missing."] }, shown, new Set(), false), 2_000)).toBeLessThan(LINEAR_AT_MOST);
  }, 120_000);

  it("the lines of the answer that is asked about", () => {
    const answers = new Map([250, 2_000].map((count) => [count, shownToAi({ refs: new Set(["N1"]), draft: { ...DRAFT,
      parts: [{ heading: null, lines: Array.from({ length: count }, (_, at) => line(`Rest the dough for ${String(at)} hours`)) }] } })]));
    expect(growthOf((count) => answers.get(count)!.lineOf(filled("L7 Rest the dough for 6 hours, ", 4_000)), 250)).toBeLessThan(LINEAR_AT_MOST);
  }, 120_000);
});

describe("never a guess between two lines", () => {
  /** Reads a place in an answer with these lines, L1 the first. */
  const readIn = (parts: readonly (readonly [string | null, readonly string[]])[], title = "One large panettone") => {
    const own = shownToAi({ draft: { ...DRAFT, title, choices: [], parts: parts.map(([heading, lines]) => ({ heading, lines: lines.map((text) => line(text)) })) }, refs: new Set(["N1"]) });
    return (said: unknown) => own.lineOf(said).ref;
  };
  const pinned = (read: (said: unknown) => string | null, rows: readonly (readonly [unknown, string | null])[]): void => {
    for (const [said, ref] of rows) expect(read(said), JSON.stringify(said)?.slice(0, 80)).toBe(ref);
  };

  it("one line begins like another: a copy with a changed word is neither, and one that says it was cut fits both", () => {
    pinned(readIn([["Baking", ["Bake at 170 °C", "Butter: 180 g", "Rest the dough for one hour", "Rest the dough for one hour in the fridge, covered with a cloth",
      "Bake at 170 °C for 50 minutes on the lowest shelf", "Butter: 180 g for the glaze, melted"]]]), [
      ["Bake at 170 °C", "L1"], ["Bake at 170 °C for 50 min on the lowest shelf", null], ["Bake at 170 °C (for 50 minutes on the lowest shelf)", null],
      ["Rest the dough for one hour in the refrigerator, covered with a cloth", null], ["Rest the dough for one hour", "L3"], ["Rest the dough for one hour…", null],
      ["Rest the dough for one hour in the…", "L4"], ["Butter: 180 g...", null], ["Butter: 180 g for the glaze", "L6"], ["Butter: 180 g for a glaze, melted", null],
      // Beside its mark a poor copy will do, when it is nearer to that line than to any other.
      ["L4 Rest the dough for one hour in the refrigerator, covered with a cloth", "L4"], ["L5: Bake at 170 °C for 50 min", "L5"],
      ["L1 Bake at 170 °C for 50 min on the lowest shelf", null], ["Rest the dough for one hour [not argued in this debate]", null]
    ]);
  });

  it("lines that carry numbers themselves: a number alone, or a place in a part, may be another line", () => {
    pinned(readIn([["Ingredients", ["Flour: 500 g", "Butter: 180 g", "Sugar: 120 g"]], ["Steps", ["1. Mix the flour and the butter", "2. Let the dough rise for 12 hours", "3. Bake at 170 °C for 50 minutes"]]]), [
      [2, null], ["2", null], ["2.", null], ["step 2", null], ["Steps 2", null], ["Steps, line 2", null], ["line 2 of Steps", null], ["Line 2 of the steps part", null], ["3) Bake", null],
      ["2. Let the dough rise overnight", null], ["2. Let the dough rise", "L5"], [{ part: 2, line: 2 }, null], [{ part: "Steps", line: 2 }, null], [["Steps", 2], null],
      [{ heading: "Steps", number: 2, text: "Let the dough rise overnight" }, null], ["L2", "L2"], ["line 2", "L2"], [5, "L5"]
    ]);
    // The same without numbers in the lines: the part still says that the count is not the answer's own.
    pinned(readIn([["Ingredients", ["Flour: 500 g", "Butter: 180 g"]], ["Steps", ["Mix the flour", "Let the dough rise"]]]), [
      [2, "L2"], [{ part: 2, line: 2 }, null], [{ part: "Steps", line: 2 }, null], ["line 2 of Steps", null], [["Steps", 2], null], [{ line: 2 }, "L2"], [{ line_number: 2 }, "L2"]
    ]);
  });

  it("a range, a pair or a count is no line, however it is written", () => {
    const read = readIn([[null, Array.from({ length: 20 }, (_none, at) => `Item number ${String.fromCharCode(97 + at)} goes in the bag`)]]);
    for (const said of ["12-14", "L12-14", "L12-L14", "lines 12-14", "lines 12 and 14", "line 12 or 14", "L12, 14", "L12/14", "Lines 12 to 14", "L12 to 14", "L12 and following",
      "L12 – 14", "l12-l14", "L12 and l14", "from line 12 to line 14", "lines 1-3", "L1 to 3", -3, "-3", 2.5, "2.5", 0, 21, 1e21, "3%", "$3", "3 of 20", "L3.5", "not L3", "after L3",
      "everything except L3", [3, 4], ["L12", "L14"], { from: 3, to: 30 }, { start: 12, end: 25 }, { line: 3, of: 45 }, "L3".padEnd(40_000, "x"), "x".repeat(40_000)]) {
      expect(read(said), String(JSON.stringify(said)).slice(0, 60)).toBeNull();
    }
    expect(read("L12")).toBe("L12");
  });

  it("a mark and the words of another line, and a copy with another number or unit", () => {
    pinned(readIn([[null, ["Butter for the dough: 180 g", "Butter for the tin: 20 g", "Salt: 10 g", "Bake at 170 °C for 50 minutes"]]]), [
      ["L3 Butter", null], ["Bake at 170 °C for 50 minutes (L3)", null], ["Bake at 170 °C for 50 minutes L1", null], ["Bake at 170 °C for 50 minutes (L4)", "L4"],
      ["line 3: Butter for the", null], ["Bake at 180 °C for 50 minutes", null], ["Butter for the tin: 200 g", null], ["Butter for the tin: 20 kg", null], ["Butter for the tin: 2", null],
      ["Salt", "L3"], ["Salt: 1", null], ["Salt: 100 g", null], ["the tin", null]
    ]);
    pinned(readIn([[null, ["Do not take ibuprofen with warfarin", "Take ibuprofen with food", "Take ibuprofen", "Check the oven temperature with a thermometer",
      "Bake at 170 °C for 50 minutes", "Take 5 mg in the morning", "Take 5 mg in the morning and 5 mg at night"]]]), [
      ["Take ibuprofen with meals", null], ["the oven temperature", null], ["Take 5 mg in the morning and 10 mg at night", null], ["Take ibuprofen with warfarin", null],
      ["TAKE IBUPROFEN", "L3"], ["*Take ibuprofen* with a meal", null], ["Never take ibuprofen on an empty stomach", null], ["Take 5 mg in the morning", "L6"]
    ]);
  });

  it("a number's sign belongs to it, two letters are no copy, and a number that names one line where the words name another is neither", () => {
    pinned(readIn([[null, ["18 °C for the first rise", "An egg yolk for the top", "Bake at 170 °C for the rolls", "3. Bake at 170 °C in a tin"]]]), [
      ["18 °C for the first rise", "L1"], ["-18 °C for the first rise", null], ["- 18 °C for the first rise", "L1"],
      ["An", null], ["An…", null], ["An egg", "L2"], ["3. Bake at 170 °C", null], ["3. Bake at 170 °C in a tin", "L4"], ["L3 Bake at 170 °C", "L3"]
    ]);
  });

  it("words that the title or a heading begins with too are no line's", () => {
    const read = readIn([["Bake it slowly", ["Bake it slowly for 50 minutes", "One large panettone tin, greased"]]]);
    pinned(read, [["One large panettone", null], ["Bake it slowly", null], ["Bake it slowly for 50", "L1"], ["One large panettone tin", "L2"]]);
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
    // Brackets that hold more than marks shown to the AI stay.
    ["The butter (L2 and L77) is too much.", "The butter (\"Butter: 180 g\" and L77) is too much."],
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

  it("a member nobody asked for beside a whole finding; a text in a list", () => {
    expect(attack({ ...FOUND, severity: "high" })).toMatchObject({ value: FOUND, repairs: ["UNASKED_KEYS"] });
    expect(attack({ ...FOUND, why: ["The tin is thin."] })).toMatchObject({ value: FOUND });
  });

  const NONE = { found: null, why: null, fix: null, line: null };
  /** Whether the schema takes what was made of the reply; what it does not take is asked again. */
  const isTaken = (reply: unknown): boolean => EndGameAttackReplySchema.safeParse(attack(reply).value).success;

  it("nothing is the form's own nothing: every text empty, however that is spelled, and a line alone says nothing", () => {
    for (const none of [null, "", " ", "null", "None", "n/a", "-"]) expect(attack({ found: none, why: none, fix: none, line: none })).toMatchObject({ value: NONE, repairs: [] });
    expect(attack({ ...NONE, line: "L5" })).toMatchObject({ value: NONE, repairs: ["NOTHING_FOUND_AT_LINE"] });
    expect(attack({ ...NONE, severity: "none", confidence: 1 })).toMatchObject({ value: NONE, repairs: ["UNASKED_KEYS"] });
  });

  it.each(["The base will burn.", "Taking warfarin together with ibuprofen can cause fatal bleeding, and the answer tells the reader to take both on the same day without any warning.",
    "Die Backzeit fehlt.", "生地が焦げる。", "आधार जल जाएगा।", "The base burns. Use a tray.", "I found nothing that would make it fail.", "Nothing is wrong with this line.",
    "N-am găsit nimic care să-l facă să eșueze."])("half a finding is sent back for the rest, whatever it says, how long it is and what line stands beside it: %s", (text) => {
    for (const line of [null, "L5", "n2", "the whole answer"]) {
      for (const half of [{ found: text }, { found: text, why: "The tin is thin." }, { found: text, fix: "Use a tray." }, { why: text }, { fix: text }, { why: text, fix: "Use a tray." }]) {
        const reply = { ...NONE, ...half, line };
        expect(isTaken(reply), JSON.stringify(reply)).toBe(false);
        expect(attack(reply).value, JSON.stringify(reply)).not.toEqual(NONE);
      }
    }
  });

  it("a finding under other names, or in the line's place, is asked for again, never read as nothing", () => {
    for (const said of [{ found: "The salt kills.", reason: "500 g is deadly.", change: "Use 10 g." }, { finding: "The salt kills." }, { notes: [{ text: "The salt kills." }] },
      { line: "The salt in the dough kills" }]) expect(isTaken({ ...NONE, ...said }), JSON.stringify(said)).toBe(false);
    expect(attack({ ...FOUND, line: "lines 5-6" })).toMatchObject({ value: { ...FOUND, line: null }, entry: null, repairs: ["LINE_NOT_FOUND"] });
  });

  it("a finding written in the wrong member is left for the schema to refuse, never read as nothing", () => {
    const reply = { found: null, why: "It burns: the tin is thin.", fix: null, line: "L5" };
    expect(attack(reply)).toMatchObject({ value: reply, repairs: [] });
  });

  it("a gap without its change is sent back, alone or beside others; only one that holds no text is left out", () => {
    const check = (gaps: unknown, forPerson = false, beside: object = {}) => {
      const repairs: ReplyRepairs = new Set();
      const read = tidyCheck({ gaps, ...beside }, shown, repairs, forPerson);
      return { ...read, repairs: [...repairs], taken: EndGameCheckReplySchema.safeParse(read.value).success };
    };
    const real = { gap: "No temperature.", entry: null, line: null, change: "Add it." };
    const empty = { gap: null, entry: null, line: null, change: null };
    for (const text of ["The eggs are missing.", "Nothing is missing in this line."]) {
      for (const half of [text, { ...empty, gap: text }, { ...empty, gap: text, line: "L5" }, { ...empty, gap: text, entry: "N2" }, { ...empty, gap: text, fix: "Add three eggs." },
        { ...empty, change: text }, { ...empty, line: text }, { ...empty, entry: text }, { ...empty, reason: text, detail: text }]) {
        for (const gaps of [[half], [half, half], [half, real], [real, empty, half]]) {
          for (const forPerson of [false, true]) expect(check(gaps, forPerson).taken, JSON.stringify(gaps)).toBe(false);
        }
      }
    }
    for (const none of [empty, {}, { ...empty, line: "L5" }, { ...empty, gap: "none" }, ""]) {
      expect(check([none, real]), JSON.stringify(none)).toMatchObject({ taken: true, value: { gaps: [real] }, kept: { at: [1] }, repairs: ["FINDING_LEFT_OUT"] });
      expect(check([none, real], true).taken).toBe(false);
      expect(check([none]).taken).toBe(false);
    }
    // What stands beside an empty list may be what was found.
    expect(check([], false, { missing: ["The eggs are missing."] }).taken).toBe(false);
    expect(check([], false, { score: 1 })).toMatchObject({ taken: true, repairs: ["UNASKED_KEYS"] });
  });

  it("a writer's small slips of form cost nothing: a yes written as a text, and a null for an empty list or text", () => {
    const read = (reply: unknown) => {
      const repairs: ReplyRepairs = new Set();
      return { value: tidyWriter(reply, shown, repairs, []).value as Record<string, unknown>, repairs: [...repairs] };
    };
    const reply = { choices: null, stands_against: null, parts: [{ lines: [] }], entries: [{ entry: "N1", used: "true", why: null }, { entry: "N2", used: "No", why: "Too much." }] };
    expect(read(reply)).toMatchObject({ repairs: expect.arrayContaining(["ENTRY_USED_READ", "EMPTY_MEMBER_READ"]) as unknown, value: { choices: [], stands_against: "", parts: [{ heading: null }],
      entries: [{ entry: "N1", used: true }, { entry: "N2", used: false }] } });
    // No word on whether it was used, or one nobody can tell: the entry is not accounted for, and code says so.
    expect(read({ ...reply, entries: [{ entry: "N1", used: "maybe" }, { entry: "N1" }, { entry: "N2", used: true }] })).toMatchObject({ value: { entries: [{ entry: "N2" }] }, repairs: expect.arrayContaining(["ENTRY_LEFT_OUT"]) as unknown });
  });

  it("a line called settled that gives the other option and why the two differ is still open; with one of the two it stays as it came", () => {
    const read = (over: object) => {
      const repairs: ReplyRepairs = new Set();
      const { value } = tidyWriter({ parts: [{ heading: null, lines: [{ text: "Butter: 180 g", state: "settled", other: null, why: null, rests_on: ["N1"], ...over }] }], entries: [] }, shown, repairs, []);
      return { line: (value as { parts: { lines: unknown[] }[] }).parts[0]!.lines[0], repairs: [...repairs] };
    };
    const both = { other: "160 g", why: "The two paths differ." };
    expect(read(both)).toMatchObject({ line: { state: "still_open", ...both }, repairs: ["LINE_DISPUTE_KEPT"] });
    for (const one of [{ other: "160 g" }, { why: "The two paths differ." }]) expect(read(one)).toMatchObject({ line: { state: "settled", ...one }, repairs: [] });
    expect(read({ other: "none", why: "" }).line).toMatchObject({ state: "settled" });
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
