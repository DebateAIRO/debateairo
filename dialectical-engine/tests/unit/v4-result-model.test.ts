import { describe, expect, it } from "vitest";
import { DebateResultSchema, type DebateResult } from "../../packages/contract/src/index.js";
import { resultLeadOf, resultRowOf, v4ResultOf } from "../../apps/ui/lib/v4/resultModel.js";

/*
 * Intent first, part 3b, Task 1 (plan decisions 2 and 5): the view-model of a debate's result. Code, never the AI's dots, makes the
 * amount column; a line whose amounts no path argued is marked by exact match with the code check's list; "Builds on" names each page by
 * its title, else its site, and keeps a link only when it is a web address. Made-up recipe lines only.
 */
const result = (more: Partial<DebateResult> = {}): DebateResult => DebateResultSchema.parse({
  parts: [
    { heading: "First dough", lines: ["Strong flour ........ 500 g", "Butter: 180 g", "Starter\t120 g"] },
    { heading: null, lines: ["Bake at 180 °C for 45 minutes"] }
  ],
  still_argued: ["The yolk level; the lower figure is used."],
  not_argued: ["The salt and the vanilla."],
  testing_changed: null,
  unargued_amount_lines: [],
  builds_on: null,
  harm: false,
  ...more
});

describe("resultRowOf: which lines are a name and an amount", () => {
  it("a leader of dots, a tab, or 'name: tail' with a digit in a short tail is a row", () => {
    expect(resultRowOf("Strong flour ........ 500 g")).toEqual({ name: "Strong flour", amount: "500 g" });
    expect(resultRowOf("Butter: 180 g")).toEqual({ name: "Butter", amount: "180 g" });
    expect(resultRowOf("Starter\t120 g")).toEqual({ name: "Starter", amount: "120 g" });
    expect(resultRowOf("Sugar … 90 g")).toEqual({ name: "Sugar", amount: "90 g" });
  });

  it("a sentence with numbers, a long tail after a colon, and a line with no digit stay one plain line", () => {
    expect(resultRowOf("Bake at 180 °C for 45 minutes")).toBeNull();
    expect(resultRowOf("Note: rest the dough overnight before shaping it into the mould")).toBeNull();
    expect(resultRowOf("Fold in the candied peel")).toBeNull();
    expect(resultRowOf("Salt: a pinch")).toBeNull();
  });

  it("a leader with nothing on one side is not a row", () => {
    expect(resultRowOf("........ 500 g")).toBeNull();
    expect(resultRowOf("Strong flour ........")).toBeNull();
  });

  it("Task 1 fix: a leader row needs a digit on the amount side, and a dot before a digit stays in the amount", () => {
    expect(resultRowOf("Mix well… then rest")).toBeNull();
    expect(resultRowOf("Knead ........ until smooth")).toBeNull();
    expect(resultRowOf("Yeast ..... .5 g")).toEqual({ name: "Yeast", amount: ".5 g" });
    expect(resultRowOf("Yeast ..... 0.5 g")).toEqual({ name: "Yeast", amount: "0.5 g" });
  });

  it("Task 2 review: a leader row's amount starts with a digit (or a dot and a digit) and is at most 32 characters, as the colon rule's tail", () => {
    expect(resultRowOf("Mix well… then rest 2 hours")).toBeNull();
    expect(resultRowOf("Knead ........ about 10 minutes")).toBeNull();
    expect(resultRowOf("Eggs ..... 2 large ones, at room temperature, beaten")).toBeNull();
    expect(resultRowOf("Eggs ..... 2 large, beaten")).toEqual({ name: "Eggs", amount: "2 large, beaten" });
    // 33 characters is a sentence; 32 is still an amount.
    expect(resultRowOf(`Flour ..... 5${"0".repeat(32)}`)).toBeNull();
    expect(resultRowOf(`Flour ..... 5${"0".repeat(31)}`)).toEqual({ name: "Flour", amount: `5${"0".repeat(31)}` });
  });
});

describe("resultRowOf: the colon rule's tail starts as an amount does (final review C-M1)", () => {
  it("an instruction or a sentence after a colon is one plain line, whatever digits it holds", () => {
    expect(resultRowOf("Step 2: bake 20 min")).toBeNull();
    expect(resultRowOf("Autumn term: older pupils start at 9:30")).toBeNull();
    expect(resultRowOf("Note: rest 2 hours")).toBeNull();
    expect(resultRowOf("הערה: לאפות 20 דקות")).toBeNull();
  });

  it("a tail that starts with a digit, a dot and a digit, or an approximate sign and a digit stays a row", () => {
    expect(resultRowOf("Flour: 500 g")).toEqual({ name: "Flour", amount: "500 g" });
    expect(resultRowOf("Butter: ~200 g")).toEqual({ name: "Butter", amount: "~200 g" });
    expect(resultRowOf("Eggs: 3")).toEqual({ name: "Eggs", amount: "3" });
    expect(resultRowOf("Yeast: .5 g")).toEqual({ name: "Yeast", amount: ".5 g" });
    expect(resultRowOf("Weeks 1 and 2: 15 minutes a day")).toEqual({ name: "Weeks 1 and 2", amount: "15 minutes a day" });
    // The leader rule and the colon rule are one rule for the amount side.
    expect(resultRowOf("Butter ..... ~200 g")).toEqual({ name: "Butter", amount: "~200 g" });
  });

  it("an approximate amount's number and unit are one piece too", () => {
    expect(resultLeadOf("~200 g")).toEqual({ amount: "~200 g", rest: "" });
    expect(resultLeadOf("≈350 גרם")).toEqual({ amount: "≈350", rest: " גרם" });
  });
});

describe("resultLeadOf: the amount a plain line starts with (Task 1 fix)", () => {
  it("digits, their marks and one short Latin unit, before a space or the end", () => {
    expect(resultLeadOf("500 g קמח")).toEqual({ amount: "500 g", rest: " קמח" });
    expect(resultLeadOf("1,5 kg flour")).toEqual({ amount: "1,5 kg", rest: " flour" });
    expect(resultLeadOf("180 °C for 45 minutes")).toEqual({ amount: "180 °C", rest: " for 45 minutes" });
    expect(resultLeadOf("3 eggs, beaten")).toEqual({ amount: "3", rest: " eggs, beaten" });
    expect(resultLeadOf("250 g")).toEqual({ amount: "250 g", rest: "" });
  });

  it("never takes a word of the line's own language as a unit, and a line that starts with no digit has none", () => {
    expect(resultLeadOf("500 קמח לבן")).toEqual({ amount: "500", rest: " קמח לבן" });
    expect(resultLeadOf("Bake at 180 °C")).toBeNull();
    expect(resultLeadOf("18:00 the second dough")).toBeNull();
  });
});

describe("v4ResultOf: the result as the page draws it", () => {
  it("no result: nothing", () => {
    expect(v4ResultOf(undefined, "en")).toBeNull();
  });

  it("keeps the parts, their order and their lines, each line with its row or none", () => {
    const model = v4ResultOf(result(), "en")!;
    expect(model.parts.map((part) => part.heading)).toEqual(["First dough", null]);
    expect(model.parts[0]!.lines).toEqual([
      { text: "Strong flour ........ 500 g", row: { name: "Strong flour", amount: "500 g" }, lead: null, unargued: false },
      { text: "Butter: 180 g", row: { name: "Butter", amount: "180 g" }, lead: null, unargued: false },
      { text: "Starter\t120 g", row: { name: "Starter", amount: "120 g" }, lead: null, unargued: false }
    ]);
    expect(model.parts[1]!.lines).toEqual([{ text: "Bake at 180 °C for 45 minutes", row: null, lead: null, unargued: false }]);
    // A plain line that starts with an amount keeps it as one piece (the rest of the line as it is).
    expect(v4ResultOf(result({ parts: [{ heading: null, lines: ["500 g קמח"] }] }), "he")!.parts[0]!.lines)
      .toEqual([{ text: "500 g קמח", row: null, lead: { amount: "500 g", rest: " קמח" }, unargued: false }]);
    expect(model.stillArgued).toEqual(["The yolk level; the lower figure is used."]);
    expect(model.notArgued).toEqual(["The salt and the vanilla."]);
    expect(model.testingChanged).toBeNull();
    expect(model.anyUnargued).toBe(false);
    expect(model.harm).toBe(false);
    expect(model.lang).toBe("en");
  });

  it("marks a line the code check listed (exact match only), and says some line is marked", () => {
    const model = v4ResultOf(result({ unargued_amount_lines: ["Butter: 180 g", "Butter: 180"] }), "en")!;
    expect(model.parts[0]!.lines.map((line) => line.unargued)).toEqual([false, true, false]);
    expect(model.parts[1]!.lines.map((line) => line.unargued)).toEqual([false]);
    expect(model.anyUnargued).toBe(true);
  });

  it("'Builds on': null stays null (own knowledge), [] stays [], a page is its title else its site, a non-web link is dropped", () => {
    expect(v4ResultOf(result({ builds_on: null }), "en")!.buildsOn).toBeNull();
    expect(v4ResultOf(result({ builds_on: [] }), "en")!.buildsOn).toEqual([]);
    const pages = result({
      builds_on: [
        { title: "A home panettone", site: "example.org", link: "https://example.org/panettone" },
        { title: null, site: "bakers.example", link: null }
      ]
    });
    // The contract only lets a web address through; the model holds to it too, whatever reaches it.
    pages.builds_on!.push({ title: "Bad", site: "bad.example", link: "javascript:alert(1)" });
    expect(v4ResultOf(pages, "en")!.buildsOn).toEqual([
      { label: "A home panettone", link: "https://example.org/panettone" },
      { label: "bakers.example", link: null },
      { label: "Bad", link: null }
    ]);
  });

  it("carries what testing changed, the warning and an unknown language", () => {
    const model = v4ResultOf(result({ testing_changed: "The butter was lowered.", harm: true }), undefined)!;
    expect(model.testingChanged).toBe("The butter was lowered.");
    expect(model.harm).toBe(true);
    expect(model.lang).toBeUndefined();
  });
});
