/**
 * Stage 1 "one answer", Task 13: the end game a public page shows, for tests. One made-up recipe with every member the page serves, a line
 * of each state and an item of each mark, parsed with the contract's own schemas so a fixture is always a legal end game.
 */
import { AnswerSchema, EndGameSchema, PageEndGameSchema, endGamePlainTexts, pathIdOf, type Answer, type EndGame, type PageEndGame } from "@debateai/contract";
import { branchFixture, branchesFixture, outcomeFixture } from "./branchesFixture.js";
import { buildFairShapedAnswer } from "./v2uiFixtures.js";

/** The same as a page's read gives it, whose open points may say where a dig on them starts (Task 31f). */
export function pageEndGame({ open, ...change }: Partial<PageEndGame>): PageEndGame {
  return PageEndGameSchema.parse({ ...publicEndGame(change), ...(open === undefined ? {} : { open }) });
}
export function publicEndGame(change: Partial<EndGame> = {}): EndGame {
  return EndGameSchema.parse({
    asked_for: "A panettone recipe I can bake at home", title: "Two-day panettone",
    parts: [
      { heading: "First dough", lines: [
        { text: "Strong flour: 250 g", state: "SETTLED", other: null, why: null, unargued_amount: false },
        { text: "Butter: 180 g", state: "STILL_OPEN", other: "Butter: 150 g", why: "Two paths weigh the crumb differently.", unargued_amount: false }] },
      { heading: null, lines: [{ text: "Bake at 170 °C for 50 minutes", state: "NOT_ARGUED", other: null, why: null, unargued_amount: true }] }
    ],
    choices: [{ choice: "The longer rise", why: "It keeps the crumb open." }],
    reasons: { why_this_version: "It rests on what the paths settled.", stands_against: "It takes two days.", what_next: "Bake it once and weigh the loaf." },
    open: [
      { text: "The yolk count is still argued.", mark: "STILL_OPEN", would_change: "The dough would need less water." },
      { text: "Nobody checked the salt.", mark: "NOT_CHECKED", would_change: null },
      { text: "A page keeps the dough at 26 °C.", mark: "FOUND_LEFT_OUT", would_change: null },
      { text: "Candied peel goes in last.", mark: "SETTLED_LEFT_OUT", would_change: null }
    ],
    set_aside: [{ what: "A one-hour version", why: "It does not rise.", reason: null }, { what: "A bakery manual", why: null, reason: "NOT_READ_IN_FULL" }],
    checking_changed: "The butter was lowered after an objection.",
    builds_on: [{ title: "A home panettone", site: "bakery.example", link: "https://bakery.example/panettone" }],
    harm: false, ...change
  });
}
/** What each path of the fixture's debate settled, by its path id: b1 two lines, b2 one. */
export const PUBLIC_SETTLED = Object.freeze({ b1: "The first dough rests overnight.\nThe flour is strong.", b2: "The oven stays at 170 °C." });

/** The served answer of a debate with two paths: the texts of `text` (an end game's own two unless given), its paths' settled lines, and `end_game` when given. */
export function endGameAnswer(input: Readonly<{ runId: string; text: EndGame; inForce?: EndGame | undefined; adviceLine?: boolean }>): Answer {
  return AnswerSchema.parse({ ...buildFairShapedAnswer(), run_ref: input.runId,
    composed_text: endGamePlainTexts(input.text).map((text, at) => ({ segment_id: `s${String(at + 1)}`, text, load_bearing: true, served_number_refs: [] })),
    branches: branchesFixture([1, 2].map((order) => branchFixture(order, { outcome: outcomeFixture("READY", { settled: PUBLIC_SETTLED[pathIdOf(order) as "b1" | "b2"] }) }))),
    ...(input.inForce === undefined ? {} : { end_game: input.inForce }), ...(input.adviceLine === true ? { advice_line: true } : {}) });
}

/** Every text a person reads in an end game. */
export function textsOfEndGame(game: EndGame): readonly string[] {
  return [game.asked_for, game.title,
    ...game.parts.flatMap((part) => [part.heading, ...part.lines.flatMap((line) => [line.text, line.other, line.why])]),
    ...game.choices.flatMap((item) => [item.choice, item.why]), game.reasons.why_this_version, game.reasons.stands_against, game.reasons.what_next,
    ...game.open.flatMap((item) => [item.text, item.would_change]), ...game.set_aside.flatMap((item) => [item.what, item.why]), game.checking_changed,
    ...(game.builds_on ?? []).flatMap((page) => [page.title, page.site, page.link])].filter((text): text is string => text !== null && text !== "");
}

/** What a scripted vendor writes when a dig has the whole answer written again: each settled amount of the notebook it was given is said once more, so code asks for no repair. */
export function endGameReply(notebook: string, title: string): string {
  const entries = JSON.parse(notebook) as ReadonlyArray<{ ref: string; text: string }>;
  const amounts = entries.filter(({ text }) => /: \d/u.test(text)).map(({ ref, text }) => ({ text, state: "settled", other: null, why: null, rests_on: [ref] }));
  return JSON.stringify({ title, parts: [{ heading: null, lines: [{ text: `What ${title} says.`, state: "not_argued", other: null, why: null, rests_on: [] }, ...amounts] }], choices: [],
    entries: entries.map(({ ref }) => ({ entry: ref, used: true, why: null })), why_this_version: "It rests on what the paths settled.", stands_against: "", what_next: "Bake it once.",
    moved: "The dig weighed the winter.", settled: "", still_open: null });
}
