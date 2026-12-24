// tests/unit/result-amounts.test.ts
// Intent first, part 3a, Task 4 (plan decision 7): THE AMOUNTS OF A TEXT, code only. An amount is a run of digits in any script, each digit
// read as its value (so Arabic-Indic and Devanagari digits equal ASCII ones). Separators end a run (26-28 °C is 26 and 28). Numbers written as
// words are not read. What the answer's code check does with them is in end-game-checks. Data made up.
import { describe, expect, it } from "vitest";
import { amountRunsOf } from "../../apps/runner/src/result-amounts.js";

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
