// tests/unit/result-amounts.test.ts
// Intent first, part 3a, Task 4 (plan decision 7): THE AMOUNTS CHECK, code only. An amount is a run of digits in any script, each digit read
// as its value (so Arabic-Indic and Devanagari digits equal ASCII ones), compared as a WHOLE run: 500 is not found inside 1500, nor the
// reverse. Separators end a run (26-28 °C is 26 and 28). Numbers written as words are not checked. A line of the result's parts is listed
// when at least one of its runs is in none of the sources it is given. The end game reads its amounts the same way (end-game-checks). Data
// made up.
import { describe, expect, it } from "vitest";
import { DEBATE_RESULT_LIMITS, DebateResultSchema, type DebateResult } from "@debateai/contract";
import { amountRunsOf, unarguedAmountLines } from "../../apps/runner/src/result-amounts.js";

const resultOf = (...parts: string[][]): Pick<DebateResult, "parts"> =>
  Object.freeze({ parts: parts.map((lines, at) => Object.freeze({ heading: `Part ${String(at + 1)}`, lines })) });

describe("amountRunsOf: each run of digits, in any script, as ASCII digits", () => {
  it("reads Arabic-Indic and Devanagari digits as the ASCII digits of the same value", () => {
    expect(amountRunsOf("Flour: ٥٠٠ g")).toEqual(["500"]);
    expect(amountRunsOf("Flour: ५०० g")).toEqual(["500"]);
    expect(amountRunsOf("Flour: 500 g")).toEqual(["500"]);
    // Extended Arabic-Indic (Persian) and full-width digits too.
    expect(amountRunsOf("۱۲ ساعت")).toEqual(["12"]);
    expect(amountRunsOf("１８０度")).toEqual(["180"]);
  });

  it("reads each digit's own value where digit sets sit side by side (the mathematical digits: bold 5, double-struck 0, sans-serif 0)", () => {
    expect(amountRunsOf("\u{1D7D3}\u{1D7D8}\u{1D7E2}")).toEqual(["500"]);
  });

  it("ends a run at every other character: 26-28 °C is 26 and 28, 1,5 kg is 1 and 5, 1/2 cup is 1 and 2", () => {
    expect(amountRunsOf("Proof at 26-28 °C")).toEqual(["26", "28"]);
    expect(amountRunsOf("1,5 kg of flour")).toEqual(["1", "5"]);
    expect(amountRunsOf("1/2 cup, then 2.5 dl")).toEqual(["1", "2", "2", "5"]);
    expect(amountRunsOf("12 hours, then 12 more")).toEqual(["12", "12"]);
  });

  it("checks no number written as words, and finds nothing in a line without digits", () => {
    expect(amountRunsOf("twelve eggs and a pinch of salt")).toEqual([]);
    expect(amountRunsOf("")).toEqual([]);
  });
});

describe("unarguedAmountLines: the part lines with an amount nobody argued", () => {
  it("does not list an amount written in Arabic-Indic or Devanagari digits that a source holds in ASCII digits", () => {
    expect(unarguedAmountLines(resultOf(["Flour: ٥٠٠ g", "Flour: ५०० g"]), ["The path settled 500 g of flour."])).toEqual([]);
  });

  it("compares whole runs: 1500 is not found in a source holding only 500, nor 500 in one holding only 1500", () => {
    expect(unarguedAmountLines(resultOf(["Flour: 1500 g"]), ["Use 500 g of flour."])).toEqual(["Flour: 1500 g"]);
    expect(unarguedAmountLines(resultOf(["Flour: 500 g"]), ["Use 1500 g of flour."])).toEqual(["Flour: 500 g"]);
  });

  it("compares runs as written, leading zeros included: 05:30 is listed against a source holding only 5:30", () => {
    expect(unarguedAmountLines(resultOf(["Bake at 05:30"]), ["Bake at 5:30."])).toEqual(["Bake at 05:30"]);
    expect(unarguedAmountLines(resultOf(["Bake at 05:30"]), ["Bake at 05:30."])).toEqual([]);
  });

  it("finds 26 and 28 of a range in sources that hold them apart", () => {
    expect(unarguedAmountLines(resultOf(["Proof at 26-28 °C"]), ["Keep it at 26 °C.", "Never above 28 °C."])).toEqual([]);
    expect(unarguedAmountLines(resultOf(["Proof at 26-28 °C"]), ["Keep it at 26 °C."])).toEqual(["Proof at 26-28 °C"]);
  });

  it("never lists a line with no digit, nor one whose number is written as a word", () => {
    expect(unarguedAmountLines(resultOf(["Mix the dough until smooth.", "Add twelve eggs."]), [])).toEqual([]);
  });

  it("lists a line holding one argued and one unargued amount", () => {
    expect(unarguedAmountLines(resultOf(["Bake 40 minutes at 180 °C"]), ["Bake at 180 °C."])).toEqual(["Bake 40 minutes at 180 °C"]);
  });

  it("lists the lines in the parts' order, each line once, never a heading", () => {
    const result = Object.freeze({ parts: [
      { heading: "Day 1: 3 steps", lines: ["Flour: 900 g", "Mix well.", "Sugar: 7 g"] },
      { heading: null, lines: ["Flour: 900 g", "Butter: 180 g"] }
    ] });
    expect(unarguedAmountLines(result, ["Butter: 180 g"])).toEqual(["Flour: 900 g", "Sugar: 7 g"]);
  });

  it("lists at most every line of every part, and the list stands in a stored result", () => {
    const lines = Array.from({ length: DEBATE_RESULT_LIMITS.linesPerPartMax }, (_line, at) => `Step ${String(at + 1)}: wait`);
    const parts = Array.from({ length: DEBATE_RESULT_LIMITS.partsMax }, () => lines);
    const listed = unarguedAmountLines(resultOf(...parts), []);
    expect(listed).toEqual(lines);
    expect(listed.length).toBeLessThanOrEqual(DEBATE_RESULT_LIMITS.partsMax * DEBATE_RESULT_LIMITS.linesPerPartMax);
    const stored: DebateResult = { parts: resultOf(...parts).parts, still_argued: [], not_argued: [], testing_changed: null,
      unargued_amount_lines: listed, builds_on: null, harm: false };
    expect(DebateResultSchema.safeParse(stored).success).toBe(true);
  });
});
