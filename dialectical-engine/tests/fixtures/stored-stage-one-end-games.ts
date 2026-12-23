// tests/fixtures/stored-stage-one-end-games.ts (the end game, stage 2, Task 19; Ruling 92).
// END GAMES AS STAGE 1 STORES THEM, each with the two plain texts stored beside it, both written out by hand. A stored structure is served
// only while `endGamePlainTexts` gives, character for character, the text beside it, so the rendering is frozen: a change that turns one of
// these red would hide the structure of every answer written before it. Never update a text here to make a test green: a new rendering needs
// a new version of the stored part. Made-up data only.
import type { EndGame } from "@debateai/contract";

export type StoredStageOneGame = Readonly<{ name: string; endGame: EndGame; plainTexts: readonly [string, string] }>;

/** A text as it is stored: its items, one blank line between two. */
const stored = (...items: readonly string[]): string => items.join("\n\n");
const LONG = "o".repeat(5_000);

export const STORED_STAGE_ONE_GAMES: readonly StoredStageOneGame[] = Object.freeze([
  {
    name: "a recipe with a line of each state, an item of each mark and something set aside of each kind",
    endGame: {
      asked_for: "A panettone recipe I can bake at home", title: "Two-day panettone",
      parts: [
        { heading: "First dough", lines: [
          { text: "Strong flour: 250 g", state: "SETTLED", other: null, why: null, unargued_amount: false },
          { text: "Butter: 180 g", state: "STILL_OPEN", other: "200 g", why: "Two paths weigh the crumb differently.", unargued_amount: false },
          { text: "Yeast: 7 g", state: "STILL_OPEN", other: null, why: "Nobody gave another amount.", unargued_amount: false }] },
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
      harm: false
    },
    plainTexts: [
      stored("Two-day panettone", "First dough", "Strong flour: 250 g", "Butter: 180 g (200 g)", "Yeast: 7 g", "Bake at 170 °C for 50 minutes"),
      stored("It rests on what the paths settled.", "It takes two days.", "Bake it once and weigh the loaf.", "The longer rise — It keeps the crumb open.",
        "The yolk count is still argued. — The dough would need less water.", "Nobody checked the salt.", "A page keeps the dough at 26 °C.",
        "Candied peel goes in last.", "A one-hour version — It does not rise.", "A bakery manual", "The butter was lowered after an objection.")
    ]
  },
  {
    name: "a letter in Hebrew from the AIs' own knowledge that nobody could check, with nothing standing against it",
    endGame: {
      asked_for: "מכתב קצר לשכנים", title: "מכתב לשכנים",
      parts: [{ heading: null, lines: [{ text: "שלום לכולם,", state: "NOT_ARGUED", other: null, why: null, unargued_amount: false },
        { text: "המסיבה מתחילה ב־19:00", state: "STILL_OPEN", other: "20:00", why: null, unargued_amount: false }] }],
      choices: [], reasons: { why_this_version: "הוא קצר.", stands_against: "", what_next: "לתלות ליד המעלית." }, open: [], set_aside: [],
      checking_changed: null, builds_on: null, harm: true, unchecked: true
    },
    plainTexts: [stored("מכתב לשכנים", "שלום לכולם,", "המסיבה מתחילה ב־19:00 (20:00)"), stored("הוא קצר.", "לתלות ליד המעלית.")]
  },
  {
    name: "a plan whose second text is too long for all its items: the third open one and what follows it are left out",
    endGame: {
      asked_for: "A training plan", title: "Ten weeks to a first run",
      parts: [{ heading: "Week 1", lines: [{ text: "Walk: 30 minutes", state: "SETTLED", other: null, why: null, unargued_amount: false }] }],
      choices: [], reasons: { why_this_version: "It starts slowly.", stands_against: "It takes ten weeks.", what_next: "Start on Monday." },
      open: [1, 2, 3].map(() => ({ text: LONG, mark: "NOT_CHECKED" as const, would_change: null })),
      set_aside: [{ what: "A four-week plan", why: "It hurts the knees.", reason: null }], checking_changed: "The first week was made shorter.", builds_on: [], harm: true
    },
    plainTexts: [stored("Ten weeks to a first run", "Week 1", "Walk: 30 minutes"),
      stored("It starts slowly.", "It takes ten weeks.", "Start on Monday.", LONG, LONG, "The first week was made shorter.")]
  }
]);
