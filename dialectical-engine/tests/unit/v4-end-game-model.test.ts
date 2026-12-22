import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CorrectedEndGameSchema, EndGameSchema, type EndGame, type PublicDebate } from "../../packages/contract/src/index.js";
import { END_GAME_FOLD_LINES, resultLeadOf, resultRowOf, v4EndGameOf } from "../../apps/ui/lib/v4/endGameModel.js";
import * as resultModel from "../../apps/ui/lib/v4/resultModel.js";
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

describe("resultRowOf, at its new home", () => {
  it("reads every shared sample line as the runner's check does", () => {
    for (const [text, isRow] of ROW_SAMPLES) expect(resultRowOf(text) !== null, text).toBe(isRow);
  });

  it("the full-width colon parts a name from its amount, a space after it or not, and never cuts a time", () => {
    expect(resultRowOf("黄油：180克")).toEqual({ name: "黄油", amount: "180克" });
    expect(resultRowOf("高筋面粉： 500 g")).toEqual({ name: "高筋面粉", amount: "500 g" });
    expect(resultRowOf("烘烤时间：18：00")).toEqual({ name: "烘烤时间", amount: "18：00" });
    expect(resultRowOf("18：00 开始烘烤")).toBeNull();
  });

  it("is still handed out by the older result's model, the same function", () => {
    expect(resultModel.resultRowOf).toBe(resultRowOf);
    expect(resultModel.resultLeadOf).toBe(resultLeadOf);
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
      { text: "Strong flour: 500 g", row: { name: "Strong flour", amount: "500 g" }, state: "SETTLED", other: null, unargued: false },
      { text: "Butter: 180 g", row: { name: "Butter", amount: "180 g" }, state: "STILL_OPEN", other: "200 g", unargued: false },
      { text: "Salt: 4 g", row: { name: "Salt", amount: "4 g" }, state: "NOT_ARGUED", other: null, unargued: true },
      { text: "Bake at 180 °C for 45 minutes", row: null, state: "SETTLED", other: null, unargued: false }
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
  });

  it("what is open keeps its mark; an example not read in full says so in the site's words", () => {
    const view = viewOf(game());
    expect(view.open).toEqual([{ text: "Butter: 180 g (200 g)", mark: "STILL_OPEN", would_change: "The crumb." }]);
    expect(view.setAside.map(({ what, why }) => [what, why])).toEqual([["A one-day dough", "It dries out."], ["A long page", "not read in full"]]);
    expect(view.setAside.map((item) => item.site === true)).toEqual([false, true]);
  });

  it("a line whose words look like a mark is an ordinary settled line", () => {
    const line = viewOf(game({ parts: [{ heading: null, lines: [settled("Butter [still open: or 200 g]")] }] })).parts[0]!.lines[0]!;
    expect(line).toEqual({ text: "Butter [still open: or 200 g]", row: null, state: "SETTLED", other: null, unargued: false });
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
      lineCount: 2, reasons: [], choices: [], open: [], setAside: [], checkingChanged: null, anyUnargued: false, buildsOn: [], harm: true, lang: "en" });
  });

  it("a corrected one with no line left still gives its warning; a page with the advice line alone has no end game, so no card", () => {
    expect(viewOf(CorrectedEndGameSchema.parse({ harm: true, corrected: { answer: [], details: [] } })))
      .toMatchObject({ corrected: { answer: [], details: [] }, lineCount: 0, harm: true });
    const page: Pick<PublicDebate, "end_game" | "advice_line"> = { advice_line: true };
    expect(v4EndGameOf(page.end_game, "en", CATALOG)).toBeNull();
  });
});
