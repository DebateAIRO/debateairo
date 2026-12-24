import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CorrectedEndGameSchema, EndGameSchema, type EndGame, type PublicDebate } from "../../packages/contract/src/index.js";
import { END_GAME_FOLD_LINES, resultLeadOf, resultRowOf, updatedByOwnersDig, v4EndGameOf } from "../../apps/ui/lib/v4/endGameModel.js";
import { pathSettledOf } from "../../apps/ui/lib/v4/pathSettled.js";
import { ROW_SAMPLES } from "../support/end-game-samples.js";

/*
 * The end game (design 2026-12-22): the view-model of the answer that is the thing the person asked for. Every mark comes from the
 * structure, never from a line's text. Made-up recipe lines only.
 */
const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const settled = (text: string) => ({ text, state: "SETTLED" as const, other: null, why: null, unargued_amount: false });
const game = (more: Partial<EndGame> = {}): EndGame => EndGameSchema.parse({
  asked_for: "a complete recipe you can bake",
  title: "Two-day panettone",
  parts: [
    { heading: "First dough", lines: [settled("Strong flour: 500 g"),
      { text: "Butter: 180 g", state: "STILL_OPEN", other: "200 g", why: "One path found it richer.", unargued_amount: false }] },
    { heading: null, lines: [{ text: "Salt: 4 g", state: "NOT_ARGUED", other: null, why: null, unargued_amount: true }, settled("Bake at 180 °C for 45 minutes")] }
  ],
  choices: [{ choice: "The slow rise", why: "It keeps longer." }],
  reasons: { why_this_version: "It rises in a home oven.", stands_against: "A richer dough tastes better.", what_next: "Bake a small one first." },
  open: [{ text: "Butter: 180 g (200 g)", mark: "STILL_OPEN", would_change: "The crumb." }],
  set_aside: [{ what: "A one-day dough", why: "It dries out.", reason: null }, { what: "A long page", why: null, reason: "NOT_READ_IN_FULL" }],
  checking_changed: null, builds_on: null, harm: false, ...more
});
const viewOf = (value: Parameters<typeof v4EndGameOf>[0], lang: string | undefined = "en") => v4EndGameOf(value, lang, CATALOG)!;

describe("an answer no AI could check", () => {
  // Every page, the report and its PDF draw an end game from this view alone.
  it("carries its mark, whole or corrected by the team, and is otherwise the same thing", () => {
    expect(viewOf(game()).unchecked).toBe(false);
    expect(viewOf({ ...game(), unchecked: true })).toEqual({ ...viewOf(game()), unchecked: true });
    const corrected = CorrectedEndGameSchema.parse({ harm: true, unchecked: true, corrected: { answer: ["A calmer plan"], details: [] } });
    expect(viewOf(corrected).unchecked).toBe(true);
  });
});

describe("resultRowOf, over the list the runner's check reads too", () => {
  it("reads every shared sample line as the runner's check does", () => {
    for (const [text, isRow] of ROW_SAMPLES) expect(resultRowOf(text) !== null, text).toBe(isRow);
  });

  it("the full-width colon parts a name from its amount, a space after it or not, and never cuts a time", () => {
    expect(resultRowOf("黄油：180克")).toEqual({ name: "黄油", amount: "180克" });
    expect(resultRowOf("高筋面粉： 500 g")).toEqual({ name: "高筋面粉", amount: "500 g" });
    expect(resultRowOf("烘烤时间：18：00")).toEqual({ name: "烘烤时间", amount: "18：00" });
    expect(resultRowOf("18：00 开始烘烤")).toBeNull();
  });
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

describe("resultRowOf over the list it shares with the runner's reader of the same lines (itemOf, end-game-checks.test.ts)", () => {
  it.each(ROW_SAMPLES)("%j is a name and an amount: %s", (text, isRow) => {
    expect(resultRowOf(text) !== null).toBe(isRow);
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

/** Final review C-I2, completion round: the Hebrew amounts whose leading number is not plain digits. [amount, its number, the rest] */
const RTL_NUMBERS: ReadonlyArray<readonly [string, string, string]> = [
  ["20-25 דקות", "20-25", " דקות"], ["20–25 דקות", "20–25", " דקות"], ["1½ כוס", "1½", " כוס"], ["1/2 כוס", "1/2", " כוס"],
  ["½ כוס", "½", " כוס"], ["9:30 בבוקר", "9:30", " בבוקר"], [".5 קג", ".5", " קג"], ["1,5 ק״ג", "1,5", " ק״ג"], ["~200 גרם", "~200", " גרם"]
];

describe("resultLeadOf in a right-to-left block: the leading number may be a range, a time, a fraction or a decimal (final review C-I2)", () => {
  it.each(RTL_NUMBERS)("%s: only %s is the left-to-right piece", (amount, number, rest) => {
    expect(resultLeadOf(amount, true)).toEqual({ amount: number, rest });
  });

  it("the other signs before a number, ×, a multiplier and an attached % or ° are the number's too; a Latin unit joins it as before", () => {
    expect(resultLeadOf("<5 דקות", true)).toEqual({ amount: "<5", rest: " דקות" });
    expect(resultLeadOf("±2 מעלות", true)).toEqual({ amount: "±2", rest: " מעלות" });
    expect(resultLeadOf("2×3 מטר", true)).toEqual({ amount: "2×3", rest: " מטר" });
    expect(resultLeadOf("2x3 מטר", true)).toEqual({ amount: "2x3", rest: " מטר" });
    expect(resultLeadOf("15% שומן", true)).toEqual({ amount: "15%", rest: " שומן" });
    expect(resultLeadOf("180° בתנור", true)).toEqual({ amount: "180°", rest: " בתנור" });
    expect(resultLeadOf("500 g קמח", true)).toEqual({ amount: "500 g", rest: " קמח" });
    expect(resultLeadOf("1/2 cup", true)).toEqual({ amount: "1/2 cup", rest: "" });
    expect(resultLeadOf("קמח 500 g", true)).toBeNull();
    expect(resultLeadOf("20- דקות", true)).toBeNull();
  });

  it("correction: only a vulgar fraction starts an amount alone; a superscript or circled digit never does", () => {
    expect(resultLeadOf("⅓ כוס", true)).toEqual({ amount: "⅓", rest: " כוס" });
    expect(resultLeadOf("¾ כוס", true)).toEqual({ amount: "¾", rest: " כוס" });
    expect(resultLeadOf("¹ ראו למטה", true)).toBeNull();
    expect(resultLeadOf("② ראו למטה", true)).toBeNull();
    expect(resultRowOf("Note: ¹ see below")).toBeNull();
    expect(resultRowOf("Note: ② see below")).toBeNull();
    expect(resultRowOf("Milk: ½ cup")).toEqual({ name: "Milk", amount: "½ cup" });
    expect(resultRowOf("חלב: ⅓ כוס")).toEqual({ name: "חלב", amount: "⅓ כוס" });
    // After digits any number sign is still the number's ("1½").
    expect(resultLeadOf("1½ כוס", true)).toEqual({ amount: "1½", rest: " כוס" });
  });

  it("correction: the Arabic decimal and thousands separators join digit groups, the Arabic percent is attached; a trailing separator is not taken", () => {
    expect(resultLeadOf("١٫٥ كيلو", true)).toEqual({ amount: "١٫٥", rest: " كيلو" });
    expect(resultLeadOf("١٬٥٠٠ غرام", true)).toEqual({ amount: "١٬٥٠٠", rest: " غرام" });
    expect(resultLeadOf("١٥٪ دهن", true)).toEqual({ amount: "١٥٪", rest: " دهن" });
    // The run ends on a digit, a fraction, a percent or a degree: "2, 3" keeps only "2", the comma stays with the words.
    expect(resultLeadOf("2, 3 כוסות", true)).toEqual({ amount: "2", rest: ", 3 כוסות" });
    expect(resultLeadOf("٢، ٣ أكواب", true)).toEqual({ amount: "٢", rest: "، ٣ أكواب" });
    expect(resultLeadOf("20. דקות", true)).toBeNull();
  });

  it("any other block keeps the narrower rule, so its markup is as it was", () => {
    expect(resultLeadOf("20-25 דקות")).toBeNull();
    expect(resultLeadOf("½ כוס")).toBeNull();
    expect(resultLeadOf("18:00 the second dough")).toBeNull();
    expect(resultLeadOf("500 g קמח")).toEqual({ amount: "500 g", rest: " קמח" });
  });

  it("every one of those amounts after a colon is a row; an instruction or a sentence still is not", () => {
    for (const [amount] of RTL_NUMBERS) expect(resultRowOf(`חלב: ${amount}`), amount).toEqual({ name: "חלב", amount });
    // An amount that starts with a fraction sign or a decimal point is an amount, in any language.
    expect(resultRowOf("Milk: ½ cup")).toEqual({ name: "Milk", amount: "½ cup" });
    expect(resultRowOf("Sugar: .5 kg")).toEqual({ name: "Sugar", amount: ".5 kg" });
    expect(resultRowOf("Proof: <2 hours")).toEqual({ name: "Proof", amount: "<2 hours" });
    expect(resultRowOf("Step 2: bake 20 min")).toBeNull();
    expect(resultRowOf("Autumn term: older pupils start at 9:30")).toBeNull();
    expect(resultRowOf("Salt: a pinch")).toBeNull();
  });
});

describe("updatedByOwnersDig: whether \"Updated after your dig\" is said", () => {
  it("only when the version says its dig was the owner's own; a visitor's, or a version that does not say, never", () => {
    expect(updatedByOwnersDig({ dug_by: "OWNER" })).toBe(true);
    expect(updatedByOwnersDig({ dug_by: "VISITOR" })).toBe(false);
    expect(updatedByOwnersDig({})).toBe(false);
    expect(updatedByOwnersDig(null)).toBe(false);
    expect(updatedByOwnersDig(undefined)).toBe(false);
  });
});

describe("v4EndGameOf", () => {
  it("no end game, no card; the fold shows fifteen lines", () => {
    expect(v4EndGameOf(undefined, "en", CATALOG)).toBeNull();
    expect(END_GAME_FOLD_LINES).toBe(15);
  });

  it("the thing: its title, its parts, each line with its row, state and other option; headings count as lines", () => {
    const view = viewOf(game());
    expect([view.askedFor, view.title, view.lang, view.harm, view.corrected]).toEqual(["a complete recipe you can bake", "Two-day panettone", "en", false, null]);
    expect(view.parts.map((part) => part.heading)).toEqual(["First dough", null]);
    expect(view.parts.flatMap((part) => part.lines)).toEqual([
      { text: "Strong flour: 500 g", row: { name: "Strong flour", amount: "500 g" }, state: "SETTLED", other: null, unargued: false, changed: false },
      { text: "Butter: 180 g", row: { name: "Butter", amount: "180 g" }, state: "STILL_OPEN", other: "200 g", unargued: false, changed: false },
      { text: "Salt: 4 g", row: { name: "Salt", amount: "4 g" }, state: "NOT_ARGUED", other: null, unargued: true, changed: false },
      { text: "Bake at 180 °C for 45 minutes", row: null, state: "SETTLED", other: null, unargued: false, changed: false }
    ]);
    expect(view.lineCount).toBe(5);
    expect(view.anyUnargued).toBe(true);
    expect(viewOf(game({ parts: [{ heading: null, lines: [settled("Flour: 500 g")] }] })).anyUnargued).toBe(false);
    // Amounts alone: a line that was not argued and holds none does not count.
    expect(viewOf(game({ parts: [{ heading: null, lines: [{ ...settled("Let it cool"), state: "NOT_ARGUED" }] }] })).anyUnargued).toBe(false);
  });

  it("the reasons in their order, none when nothing stands against it; the choices and what checking changed", () => {
    expect(viewOf(game()).reasons).toEqual(["It rises in a home oven.", "A richer dough tastes better.", "Bake a small one first."]);
    expect(viewOf(game({ reasons: { why_this_version: "A.", stands_against: "", what_next: "B." } })).reasons).toEqual(["A.", "B."]);
    expect(viewOf(game()).choices).toEqual([{ choice: "The slow rise", why: "It keeps longer." }]);
    expect(viewOf(game()).checkingChanged).toBeNull();
    expect(viewOf(game({ checking_changed: "The butter was lowered." })).checkingChanged).toBe("The butter was lowered.");
    // No AI could check it: an objection may have changed it, and nothing says that checking did.
    expect(viewOf(game({ checking_changed: "The butter was lowered.", unchecked: true })).checkingChanged).toBeNull();
  });

  it("what is open keeps its mark; an example not read in full says so in the site's words", () => {
    const view = viewOf(game());
    expect(view.open).toEqual([{ text: "Butter: 180 g (200 g)", mark: "STILL_OPEN", would_change: "The crumb." }]);
    expect(view.setAside.map(({ what, why }) => [what, why])).toEqual([["A one-day dough", "It dries out."], ["A long page", "not read in full"]]);
    expect(view.setAside.map((item) => item.site === true)).toEqual([false, true]);
  });

  it("a line a dig changed is told apart; a debate too long to be read whole is, and no other says anything of it", () => {
    const lines = [{ ...settled("Butter: 170 g"), changed: true as const }, settled("Salt: 8 g")];
    expect(viewOf(game({ parts: [{ heading: null, lines }] })).parts[0]!.lines.map((line) => line.changed)).toEqual([true, false]);
    expect(viewOf(game({ shortened: true })).shortened).toBe(true);
    expect(viewOf(game())).not.toHaveProperty("shortened");
  });

  it("a line whose words look like a mark is an ordinary settled line", () => {
    const line = viewOf(game({ parts: [{ heading: null, lines: [settled("Butter [still open: or 200 g]")] }] })).parts[0]!.lines[0]!;
    expect(line).toEqual({ text: "Butter [still open: or 200 g]", row: null, state: "SETTLED", other: null, unargued: false, changed: false });
  });

  it("the pages it builds on: a title, else the site; null stays null, none stays none", () => {
    expect(viewOf(game()).buildsOn).toBeNull();
    expect(viewOf(game({ builds_on: [] })).buildsOn).toEqual([]);
    expect(viewOf(game({ builds_on: [{ title: "A home panettone", site: "bakery.example", link: "https://bakery.example/p" }, { title: null, site: "flour.example", link: null }] })).buildsOn)
      .toEqual([{ label: "A home panettone", link: "https://bakery.example/p" }, { label: "flour.example", link: null }]);
  });

  it("a corrected one: its two texts as plain lines, its warning and nothing of the structure; what was asked for and its pages are not known", () => {
    // Exactly what a public page serves once staff corrected the answer (packages/contract/src/end-game.ts): no `asked_for`, no `builds_on`.
    const view = viewOf(CorrectedEndGameSchema.parse({ harm: true, corrected: { answer: ["A calmer plan", "Butter: 180 g"], details: ["Because it is safer."] } }));
    expect(view).toEqual({ askedFor: null, title: null, parts: [], corrected: { answer: ["A calmer plan", "Butter: 180 g"], details: ["Because it is safer."] },
      lineCount: 2, reasons: [], choices: [], open: [], setAside: [], checkingChanged: null, anyUnargued: false, buildsOn: [], harm: true, unchecked: false, lang: "en" });
  });

  it("a corrected one with no line left still gives its warning; a page with the advice line alone has no end game, so no card", () => {
    expect(viewOf(CorrectedEndGameSchema.parse({ harm: true, corrected: { answer: [], details: [] } })))
      .toMatchObject({ corrected: { answer: [], details: [] }, lineCount: 0, harm: true });
    const page: Pick<PublicDebate, "end_game" | "advice_line"> = { advice_line: true };
    expect(v4EndGameOf(page.end_game, "en", CATALOG)).toBeNull();
  });
});

describe("pathSettledOf: what a path settled, as its card draws it", () => {
  const items = [{ text: "Salt: 8 g", open: false, other: null }, { text: "Butter: 180 g", open: true, other: "200 g" }, { text: "Yeast: 7 g", open: true, other: null }];
  it("the server's items, on a path a dig rewrote too: the settled ones, the disputed ones apart", () => {
    const drawn = { settled: ["Salt: 8 g"], stillOpen: [{ text: "Butter: 180 g", other: "200 g" }, { text: "Yeast: 7 g", other: null }] };
    for (const rewritten of [false, true]) expect(pathSettledOf(items, "Salt: 8 g\nButter: 180 g (200 g)", rewritten)).toEqual(drawn);
    expect(pathSettledOf(items.slice(0, 1), undefined, false)).toEqual({ settled: ["Salt: 8 g"] });
  });
  it("without items, stage 1's lines, and none on a path a dig rewrote; an empty list says that nothing was settled, in the text's own sentence", () => {
    expect(pathSettledOf(undefined, " Flour: 500 g \n\nWater: 230 g", false)).toEqual({ settled: ["Flour: 500 g", "Water: 230 g"] });
    expect(pathSettledOf(undefined, "Flour: 500 g", true)).toEqual({ settled: [] });
    expect(pathSettledOf(undefined, undefined, false)).toEqual({ settled: [] });
    expect(pathSettledOf([], "The arguing settled no amount.", false)).toEqual({ settled: ["The arguing settled no amount."] });
    expect(pathSettledOf([], "Flour: 500 g", true)).toEqual({ settled: [] });
  });
});
