// Stage 1 "one answer", Task 1: the end game (the thing the person asked for, written whole as THE answer), the plain text code renders
// from it, the version staff corrected, and the notebook it is written from; and where the end game rides: the served answer, the public
// page, a report version and a public report version, each optional, so every value stored or served before it parses unchanged. Data is
// made up.
import { describe, expect, it } from "vitest";
import {
  AnswerBranchSchema, AnswerSchema, AskParentSchema, CorrectedEndGameSchema, DIG_CHECK_POINTER, DIG_OPEN_POINT_GONE, DigLinkPlaceSchema, DigOpenPointGoneSchema, contractInventory,
  END_GAME_LIMITS, EndGameSchema, PageEndGameSchema, PublicDebatePageSchema, InvestigationReportVersionSchema, NOTEBOOK_LEFTOVER_ORDER, NOTEBOOK_LIMITS, NotebookSchema, OwnerPublicChangesSchema,
  PUBLIC_DIG_TEXT_POINTER, PublicBranchesSchema, PublicDebateSchema, PublicReportVersionSchema, endGamePlaceOf, endGamePlainFits, endGamePlainTexts, parseEndGamePlace,
  publicBranchesOf, settledItemsOf, type CorrectedEndGame, type EndGame, type EndGameLine, type Notebook, type NotebookEntry
} from "../../packages/contract/src/index.js";
import { extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { STORED_STAGE_ONE_GAMES } from "../fixtures/stored-stage-one-end-games.js";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const line = (text: string, more: Partial<EndGameLine> = {}): EndGameLine =>
  ({ text, state: "SETTLED", other: null, why: null, unargued_amount: false, ...more });
const game: EndGame = {
  asked_for: "A complete recipe I can bake",
  title: "Two-day panettone",
  parts: [{ heading: "First dough", lines: [line("Strong flour: 500 g")] }],
  choices: [{ choice: "The lower butter", why: "it holds in a home oven" }],
  reasons: { why_this_version: "It rises in a home oven.", stands_against: "The crumb is less rich.", what_next: "Bake one loaf first." },
  open: [{ text: "The butter", mark: "STILL_OPEN", would_change: "a richer crumb" }],
  set_aside: [{ what: "The contest formula", why: "it needs a proofing chamber", reason: null }],
  checking_changed: "The butter was lowered.",
  builds_on: [{ title: "Panettone, step by step", site: "example.org", link: "https://example.org/panettone" }],
  harm: false
};
const withLine = (one: EndGameLine): EndGame => ({ ...game, parts: [{ heading: "First dough", lines: [one] }] });
const withOpen = (count: number, text: string): EndGame =>
  ({ ...game, open: Array.from({ length: count }, () => ({ text, mark: "NOT_CHECKED" as const, would_change: null })) });
const withSetAside = (one: unknown) => ({ ...game, set_aside: [one] });
const correctedGame: CorrectedEndGame = {
  harm: game.harm,
  corrected: { answer: ["Two-day panettone", "Butter: 180 g"], details: ["It rises in a home oven."] }
};
/** A Hebrew end game of 12 parts, each with its heading, whose first plain text is exactly `chars` characters long: 3 lines to a part. */
const hebrewGameOf = (chars: number): EndGame => {
  const title = "פנטונה";
  const heading = "בצק ראשון";
  const lineCount = 12 * 3;
  // The title, then 12 headings and 36 lines, each after a blank line (2 characters); the letters left are shared out over the lines.
  const letters = chars - title.length - 12 * (2 + heading.length) - lineCount * 2;
  const lineOf = (index: number) => line("א".repeat(Math.floor(letters / lineCount) + (index < letters % lineCount ? 1 : 0)));
  return { ...game, title, parts: Array.from({ length: 12 }, (_part, part) => ({ heading, lines: [0, 1, 2].map((at) => lineOf(part * 3 + at)) })) };
};
const entry = (ref: string, more: Partial<NotebookEntry> = {}): NotebookEntry =>
  ({ ref, kind: "SETTLED", status: "SETTLED", path_id: "path-1", path: "The formula", text: "Butter: 180 g", attack: null, page: null,
    reason: null, node_ids: ["node-1"], ...more });
const notebook: Notebook = {
  v: 1,
  entries: [entry("N1"), entry("N2", { kind: "ATTACK", status: "ARGUED", attack: "DISPUTED" }),
    entry("N3", { kind: "EXAMPLE", status: "FOUND", path_id: null, path: null, page: { title: null, site: "example.org", link: null }, node_ids: [] })],
  rests_on: [{ part: 0, line: 0, refs: ["N1", "path-1"] }],
  written: { artifact_ref: "artifact-1", attempt: 1, check_refs: ["artifact-2"], checked: true }
};

describe("the end game's shape", () => {
  it("has the plan's limits", () => {
    expect(END_GAME_LIMITS).toEqual({ titleMaxChars: 160, partsMax: 12, linesPerPartMax: 60, lineMaxChars: 400, headingMaxChars: 120,
      noteMaxChars: 600, reasonMaxChars: 4_000, choicesMax: 24, checkingChangedMaxChars: 1_200, buildsOnMax: 12, plainTextMaxChars: 12_000,
      entryTextMaxChars: 12_000 });
    expect(Object.isFrozen(END_GAME_LIMITS)).toBe(true);
  });

  it("takes a whole end game as it is, and one written from own knowledge with nothing standing against it", () => {
    expect(EndGameSchema.parse(game)).toEqual(game);
    const free: EndGame = { ...game, reasons: { ...game.reasons, stands_against: "" }, choices: [], open: [], set_aside: [],
      checking_changed: null, builds_on: null, harm: true };
    expect(EndGameSchema.parse(free)).toEqual(free);
  });

  it("refuses a member it does not name, no part, a part with no line, and a title, heading, line or other option with a line break", () => {
    const part = game.parts[0]!;
    for (const bad of [
      { ...game, extra: 1 },
      { ...game, parts: [] },
      { ...game, parts: [{ heading: "First dough", lines: [] }] },
      { ...game, parts: Array.from({ length: 13 }, () => part) },
      { ...game, title: "Two-day\npanettone" },
      { ...game, parts: [{ ...part, heading: "First\u2029dough" }] },
      withLine(line("a\u2028b")),
      withLine(line("a", { state: "STILL_OPEN", other: "b\u0085c" })),
      withLine(line("x".repeat(401))),
      { ...game, reasons: { ...game.reasons, why_this_version: "" } }
    ]) expect(EndGameSchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 160)).toBe(false);
  });

  it("names another option only on a line still open", () => {
    expect(EndGameSchema.safeParse(withLine(line("Butter: 180 g", { other: "200 g" }))).success).toBe(false);
    expect(EndGameSchema.safeParse(withLine(line("Butter: 180 g", { state: "NOT_ARGUED", other: "200 g" }))).success).toBe(false);
    expect(EndGameSchema.safeParse(withLine(line("Butter: 180 g", { state: "STILL_OPEN", other: "200 g" }))).success).toBe(true);
    expect(EndGameSchema.safeParse(withLine(line("Butter: 180 g", { state: "STILL_OPEN", why: "nobody weighed it" }))).success).toBe(true);
  });

  it("gives every open item one of four marks, never none", () => {
    for (const mark of ["STILL_OPEN", "NOT_CHECKED", "SETTLED_LEFT_OUT", "FOUND_LEFT_OUT"]) {
      expect(EndGameSchema.safeParse({ ...game, open: [{ text: "The butter", mark, would_change: null }] }).success, mark).toBe(true);
    }
    expect(EndGameSchema.safeParse({ ...game, open: [{ text: "The butter", mark: null, would_change: null }] }).success).toBe(false);
  });

  it("gives a set-aside item exactly one of its why and its reason", () => {
    expect(EndGameSchema.safeParse(withSetAside({ what: "x", why: "y", reason: "NOT_READ_IN_FULL" })).success).toBe(false);
    expect(EndGameSchema.safeParse(withSetAside({ what: "x", why: null, reason: null })).success).toBe(false);
    expect(EndGameSchema.safeParse(withSetAside({ what: "x", why: null, reason: "NOT_READ_IN_FULL" })).success).toBe(true);
  });

  it("holds a whole notebook text", () => {
    expect(EndGameSchema.safeParse(withOpen(1, "x".repeat(9_000))).success).toBe(true);
    expect(EndGameSchema.safeParse(withLine(line("Butter: 180 g", { state: "STILL_OPEN", why: "x".repeat(9_000) }))).success).toBe(true);
    expect(EndGameSchema.safeParse(withSetAside({ what: "x".repeat(9_000), why: "y".repeat(9_000), reason: null })).success).toBe(true);
  });

  it("never bounds what holds a whole notebook entry, nor how many there are: an open item's text, what is set aside, an entry's text", () => {
    const long = "x".repeat(30_000);
    expect(EndGameSchema.safeParse(withOpen(1, long)).success).toBe(true);
    expect(EndGameSchema.safeParse(withSetAside({ what: long, why: "y", reason: null })).success).toBe(true);
    expect(NotebookSchema.safeParse({ ...notebook, entries: [entry("N1", { text: long })] }).success).toBe(true);
    const thousand: EndGame = { ...withOpen(1_000, "The butter"),
      set_aside: Array.from({ length: 1_000 }, () => ({ what: "The contest formula", why: null, reason: "NOT_READ_IN_FULL" as const })) };
    expect(EndGameSchema.parse(thousand)).toEqual(thousand);
    expect(endGamePlainFits(thousand)).toBe(true);
    expect(endGamePlainTexts(thousand)[1].length).toBeLessThanOrEqual(12_000);
    // Empty is still refused, and every other text keeps its limit.
    expect(EndGameSchema.safeParse(withOpen(1, " ")).success).toBe(false);
    expect(EndGameSchema.safeParse(withSetAside({ what: "x", why: long, reason: null })).success).toBe(false);
    expect(EndGameSchema.safeParse(withLine(line("Butter: 180 g", { state: "STILL_OPEN", why: long }))).success).toBe(false);
    for (const more of [{ reason: long }, { path: long }]) {
      expect(NotebookSchema.safeParse({ ...notebook, entries: [entry("N1", more)] }).success).toBe(false);
    }
  });

  it("keeps the one-line rule to the title, headings, lines and other options: every notebook text and why may hold a line break", () => {
    const broken = "a\nb";
    const value: EndGame = { ...withLine(line("Butter: 180 g", { state: "STILL_OPEN", why: broken })), choices: [{ choice: broken, why: broken }],
      open: [{ text: broken, mark: "NOT_CHECKED", would_change: broken }], set_aside: [{ what: broken, why: broken, reason: null }] };
    expect(EndGameSchema.parse(value)).toEqual(value);
  });

  it("a page it builds on is named by a web address or none, never another", () => {
    expect(EndGameSchema.safeParse({ ...game, builds_on: [{ title: null, site: "example.org", link: "ftp://example.org/a" }] }).success).toBe(false);
  });

  it("may say that no AI could check it: only `true`, in the whole form and a corrected one, and never in its plain texts", () => {
    expect(EndGameSchema.parse({ ...game, unchecked: true })).toEqual({ ...game, unchecked: true });
    expect(EndGameSchema.parse(game)).not.toHaveProperty("unchecked");
    for (const unchecked of [false, null, "true"]) expect(EndGameSchema.safeParse({ ...game, unchecked }).success).toBe(false);
    // One our team corrected keeps it: the page still has to say it.
    expect(CorrectedEndGameSchema.parse({ ...correctedGame, unchecked: true })).toEqual({ ...correctedGame, unchecked: true });
    expect(CorrectedEndGameSchema.safeParse({ ...correctedGame, unchecked: false }).success).toBe(false);
    expect(Object.keys(CorrectedEndGameSchema.shape).sort()).toEqual(["corrected", "harm", "unchecked"]);
    expect(endGamePlainTexts({ ...game, unchecked: true })).toEqual(endGamePlainTexts(game));
  });

  it("a corrected one carries the corrected texts and the harm mark, and no text staff do not see", () => {
    expect(CorrectedEndGameSchema.parse(correctedGame)).toEqual(correctedGame);
    for (const hidden of [{ parts: game.parts }, { asked_for: game.asked_for }, { builds_on: game.builds_on }]) expect(CorrectedEndGameSchema.safeParse({ ...correctedGame, ...hidden }).success).toBe(false);
    expect(CorrectedEndGameSchema.safeParse({ ...correctedGame, corrected: { ...correctedGame.corrected, title: "x" } }).success).toBe(false);
  });
});

describe("the end game's plain text", () => {
  it("is the title, headings and lines, then the reasons, choices, open and set-aside items and what checking changed; no label", () => {
    expect(endGamePlainTexts(game)).toEqual([
      "Two-day panettone\n\nFirst dough\n\nStrong flour: 500 g",
      ["It rises in a home oven.", "The crumb is less rich.", "Bake one loaf first.", "The lower butter — it holds in a home oven",
        "The butter — a richer crumb", "The contest formula — it needs a proofing chamber", "The butter was lowered."].join("\n\n")
    ]);
  });

  it("puts an open line's other option after it in brackets", () => {
    const [first, second] = endGamePlainTexts(withLine(line("Butter: 180 g", { state: "STILL_OPEN", other: "200 g", why: "richer" })));
    expect(first).toBe("Two-day panettone\n\nFirst dough\n\nButter: 180 g (200 g)");
    expect(second.startsWith(game.reasons.why_this_version)).toBe(true);
  });

  it("treats every mark of an open item the same, and writes none", () => {
    const texts = (["STILL_OPEN", "NOT_CHECKED", "SETTLED_LEFT_OUT", "FOUND_LEFT_OUT"] as const)
      .map((mark) => endGamePlainTexts({ ...game, open: [{ text: "The butter", mark, would_change: null }] }));
    for (const text of texts) expect(text).toEqual(texts[0]);
    expect(texts[0]![1].split("\n\n")).toContain("The butter");
  });

  it("leaves out what is empty, and prints an item not read in full by its name alone", () => {
    const bare: EndGame = { ...game, parts: [{ heading: null, lines: [line("Salt: 10 g")] }], reasons: { ...game.reasons, stands_against: "" },
      choices: [], open: [], set_aside: [{ what: "The long example", why: null, reason: "NOT_READ_IN_FULL" }], checking_changed: null };
    expect(endGamePlainTexts(bare)).toEqual(["Two-day panettone\n\nSalt: 10 g",
      "It rises in a home oven.\n\nBake one loaf first.\n\nThe long example"]);
  });

  it("leaves whole items out of a second text that is too long, never part of one", () => {
    const long = withOpen(60, "x".repeat(500));
    expect(EndGameSchema.safeParse(long).success).toBe(true);
    const shortened = endGamePlainTexts(long)[1];
    expect(shortened.length).toBeLessThanOrEqual(12_000);
    const kept = shortened.split("\n\n").filter((item) => item.startsWith("x"));
    expect(kept.every((item) => item.length === 500)).toBe(true);
    // One more would not have fitted.
    expect(kept.length).toBeGreaterThan(0);
    expect(shortened.length + 502).toBeGreaterThan(12_000);
    expect(shortened.endsWith("The butter was lowered.")).toBe(true);
    expect(endGamePlainFits(long)).toBe(true);
  });

  it("leaves out set-aside items before open ones, the last first, and stops at the first that does not fit", () => {
    const open = [{ text: "o".repeat(5_000), mark: "NOT_CHECKED" as const, would_change: null }];
    const aside = (what: string) => ({ what, why: null, reason: "NOT_READ_IN_FULL" as const });
    const items = (value: EndGame) => endGamePlainTexts(value)[1].split("\n\n").map((item) => item[0]);
    expect(items({ ...game, open, set_aside: [aside("a".repeat(5_000)), aside("b".repeat(5_000)), aside("c")] })).toEqual(["I", "T", "B", "T", "o", "a", "T"]);
    expect(items({ ...game, open: [...open, ...open, ...open], set_aside: [aside("c")] })).toEqual(["I", "T", "B", "T", "o", "o", "T"]);
  });

  it("fills the second text to exactly its limit", () => {
    const base = endGamePlainTexts({ ...game, open: [], set_aside: [] })[1].length;
    const of = (size: number): EndGame => ({ ...withOpen(1, "x".repeat(size)), set_aside: [] });
    expect(endGamePlainTexts(of(12_000 - base - 2))[1].length).toBe(12_000);
    expect(endGamePlainTexts(of(12_000 - base - 1))[1].length).toBe(base);
  });

  it("fits when the first text does, and the second without its two lists", () => {
    expect(endGamePlainTexts(hebrewGameOf(12_000))[0].length).toBe(12_000);
    expect(endGamePlainTexts(hebrewGameOf(12_001))[0].length).toBe(12_001);
    expect(hebrewGameOf(12_000).parts).toHaveLength(12);
    expect(EndGameSchema.safeParse(hebrewGameOf(12_001)).success).toBe(true);
    expect(endGamePlainFits(hebrewGameOf(12_000))).toBe(true);
    expect(endGamePlainFits(hebrewGameOf(12_001))).toBe(false);
    const reason = "r".repeat(4_000);
    const wordy: EndGame = { ...game, reasons: { why_this_version: reason, stands_against: reason, what_next: reason } };
    expect(EndGameSchema.safeParse(wordy).success).toBe(true);
    expect(endGamePlainFits(wordy)).toBe(false);
  });
});

describe("the notebook's shape", () => {
  it("takes a whole notebook, and one before the writing", () => {
    expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    expect(NotebookSchema.parse({ v: 1, entries: [], rests_on: [], written: null })).toEqual({ v: 1, entries: [], rests_on: [], written: null });
  });

  it("refuses a ref used twice, a ref of another form, another version and a member it does not name", () => {
    expect(NotebookSchema.safeParse({ v: 1, entries: [entry("N1"), entry("N1")], rests_on: [], written: null }).success).toBe(false);
    expect(NotebookSchema.safeParse({ v: 1, entries: [entry("N1"), entry("N2")], rests_on: [], written: null }).success).toBe(true);
    for (const ref of ["N0", "L1", "N01", ""]) expect(NotebookSchema.safeParse({ ...notebook, entries: [entry(ref)] }).success, ref).toBe(false);
    expect(NotebookSchema.safeParse({ ...notebook, v: 2 }).success).toBe(false);
    expect(NotebookSchema.safeParse({ ...notebook, extra: 1 }).success).toBe(false);
  });
});

describe("where the end game rides: optional", () => {
  it("the served answer and the public page: an old one parses unchanged, one with an end game too", () => {
    expect(AnswerSchema.shape.end_game.safeParse(undefined).success).toBe(true);
    const old = buildFairShapedAnswer();
    expect(AnswerSchema.parse(old)).toEqual(old);
    expect(AnswerSchema.parse({ ...old, end_game: game })).toEqual({ ...old, end_game: game });
    expect(AnswerSchema.safeParse({ ...old, end_game: { ...game, parts: [] } }).success).toBe(false);
    // Staff correct the public copy alone, so the owner's own answer never holds a corrected one, and neither does what their map reads of the
    // public page: their map is drawn from their own answer, as it was written.
    expect(AnswerSchema.safeParse({ ...old, end_game: correctedGame }).success).toBe(false);
    expect(Object.keys(OwnerPublicChangesSchema.shape).filter((key) => ["end_game", "advice_line", "branches"].includes(key))).toEqual([]);
    const page = seedPublicDebates()[0]!;
    expect(PublicDebateSchema.parse(page)).toEqual(page);
    expect(PublicDebateSchema.parse({ ...page, end_game: game })).toEqual({ ...page, end_game: game });
  });

  it("a finished report version and a public report version", () => {
    const text = { written_at: "2026-12-21T09:10:00.000Z", answer: { segments: ["Bake the lower-yolk version first."] }, story: null, sources: [],
      shortened: false };
    const finished = { ...text, report_version: 2, closed_at: "2026-12-21T09:00:00.000Z", state: "READY" };
    expect(InvestigationReportVersionSchema.parse(finished)).toEqual(finished);
    expect(InvestigationReportVersionSchema.parse({ ...finished, end_game: game })).toEqual({ ...finished, end_game: game });
    // The owner's read of a public report: the end game as staff corrected it, in its strict shape, and nothing hidden beside it.
    expect(InvestigationReportVersionSchema.parse({ ...finished, end_game: correctedGame })).toEqual({ ...finished, end_game: correctedGame });
    expect(InvestigationReportVersionSchema.safeParse({ ...finished, end_game: { ...correctedGame, asked_for: game.asked_for } }).success).toBe(false);
    const shown = { ...text, report_version: 1, writer: "Quiet Heron" };
    expect(PublicReportVersionSchema.parse(shown)).toEqual(shown);
    expect(PublicReportVersionSchema.parse({ ...shown, end_game: game })).toEqual({ ...shown, end_game: game });
  });
});

/* ----------------------------------------------------------------- stage 2, Task 19 */

const UPDATE_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const refused = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown): boolean => !schema.safeParse(value).success;

describe("stage 2: what an end game may say beside its texts", () => {
  type Dig = NonNullable<EndGame["open"][number]["dig"]>;
  const gameWithDig = (dig: unknown) => ({ ...game, open: [{ ...game.open[0]!, dig }] });
  const marked: EndGame = { ...game, parts: [{ heading: "First dough", lines: [line("Strong flour: 500 g", { changed: true })] }],
    open: [{ ...game.open[0]!, dig: { ref: "N5", path_id: "b1" } satisfies Dig }], shortened: true };

  it("a changed line, an open point that can be dug and `shortened`: each may be there or not, and only `true` says a mark", () => {
    expect(EndGameSchema.parse(marked)).toEqual(marked);
    for (const dig of [{ ref: "N5", path_id: "b1", only_you: true }, { ref: null, path_id: null }]) expect(EndGameSchema.parse(gameWithDig(dig))).toEqual(gameWithDig(dig));
    for (const dig of [null, {}, { ref: "N5" }, { path_id: "b1" }, { ref: "", path_id: null }, { ref: "N5", path_id: "b1", only_you: false }, { ref: "N5", path_id: "b1", place: "w" }]) {
      expect(refused(EndGameSchema, gameWithDig(dig)), JSON.stringify(dig)).toBe(true);
    }
    // Both are names of places, which the publication check does not read, so neither can carry a text (Task 19 review, finding 2).
    for (const ref of ["N", "N0", "N05", "n5", "N5 ", "N5\n", "the butter", "N5: the butter", "b1"]) {
      expect(refused(EndGameSchema, gameWithDig({ ref, path_id: "b1" })), JSON.stringify(ref)).toBe(true);
    }
    for (const pathId of ["b0", "b9", "b1 ", "b1\n", "B1", "path-1", "the first dough", "N5"]) {
      expect(refused(EndGameSchema, gameWithDig({ ref: "N5", path_id: pathId })), JSON.stringify(pathId)).toBe(true);
    }
    for (const mark of [false, null, "true"]) {
      expect(refused(EndGameSchema, { ...game, shortened: mark })).toBe(true);
      expect(refused(EndGameSchema, { ...game, parts: [{ heading: null, lines: [{ ...line("Salt: 10 g"), changed: mark }] }] })).toBe(true);
    }
    expect(Object.keys(EndGameSchema.shape).slice(-2)).toEqual(["unchecked", "shortened"]);
  });

  it("none of the three is ever plain text, and a corrected end game takes none", () => {
    expect(endGamePlainTexts(marked)).toEqual(endGamePlainTexts(game));
    for (const more of [{ shortened: true }, { open: marked.open }, { parts: marked.parts }]) expect(refused(CorrectedEndGameSchema, { ...correctedGame, ...more })).toBe(true);
  });

  // Stage 2, Task 31f: where a reader of a public page digs an open point from, and which path that dig lands on.
  it("a public page's open point may say where a dig starts and which path it lands on: two names of places, held to their forms, so neither can carry a text; never plain text", () => {
    const placed = (more: unknown) => ({ ...game, open: [{ ...game.open[0]!, ...(more as object) }] });
    const HEX = "0123456789abcdef0123456789abcdef";
    for (const more of [{ dig_place: "eg:first:0", dig_lands_on: "b1" }, { dig_place: `eg:${UPDATE_ID}:12`, dig_lands_on: `added:op:${HEX}` }]) {
      expect(PageEndGameSchema.parse(placed(more))).toEqual(placed(more));
      expect(endGamePlainTexts(PageEndGameSchema.parse(placed(more)))).toEqual(endGamePlainTexts(game));
      expect(refused(CorrectedEndGameSchema, { ...correctedGame, ...more })).toBe(true);
      // The page's read alone: the form everything stored has refuses either.
      for (const one of Object.entries(more)) expect(refused(EndGameSchema, placed(Object.fromEntries([one]))), one[0]).toBe(true);
      expect([refused(PublicDebatePageSchema.shape.end_game, placed(more)), refused(PublicDebateSchema.shape.end_game, placed(more))]).toEqual([false, true]);
    }
    // The two shapes of a public debate, the one that is stored and the one its page reads, differ in nothing else.
    expect(Object.keys(PublicDebatePageSchema.shape)).toEqual(Object.keys(PublicDebateSchema.shape));
    for (const place of ["", "eg:first", "eg:first:01", "eg:first:0\n", "eg:other:0", "w", "path:b1", `op:${HEX}`, "the butter"]) expect(refused(PageEndGameSchema, placed({ dig_place: place })), JSON.stringify(place)).toBe(true);
    for (const path of ["", "b0", "b9", "b1\n", "path:b1", `op:${HEX}`, "added:w", "added:o:1", `added:op:${HEX.slice(1)}`, `added:op:${HEX}\n`, `added:op:${HEX.toUpperCase()}`, "the butter"]) {
      expect(refused(PageEndGameSchema, placed({ dig_lands_on: path })), JSON.stringify(path)).toBe(true);
    }
  });

  // The rendering is frozen (Ruling 92): what stage 1 stored is served with its structure only while these stay equal.
  it.each(STORED_STAGE_ONE_GAMES.map((stored) => [stored.name, stored] as const))("stored by stage 1, it still reads and gives its own text: %s", (_name, stored) => {
    expect(EndGameSchema.parse(stored.endGame)).toEqual(stored.endGame);
    expect(endGamePlainTexts(stored.endGame)).toEqual(stored.plainTexts);
  });
});

describe("stage 2: the place of an open point", () => {
  it("the refusal of a dig from a point that is gone is in the contract's list of shapes, beside its two sisters", () => {
    const names = Object.keys(contractInventory.resources);
    const at = names.indexOf("DigPicksOnePathSchema");
    expect(names.slice(at, at + 3)).toEqual(["DigPicksOnePathSchema", "DigFreePicksMaxSchema", "DigOpenPointGoneSchema"]);
  });

  it("names the version and the point's index, both ways, and is a place a dig may send", () => {
    expect(endGamePlaceOf({ version: "first", index: 3 })).toBe("eg:first:3");
    for (const place of [{ version: "first", index: 3 }, { version: "first", index: 0 }, { version: UPDATE_ID, index: 399 }]) {
      expect(parseEndGamePlace(endGamePlaceOf(place))).toEqual(place);
      expect(DigLinkPlaceSchema.safeParse(endGamePlaceOf(place)).success).toBe(true);
    }
  });

  it("no other place is one", () => {
    for (const other of ["eg:first:-1", "eg:first:03", "eg:x:1", "p:abc", "path:b1", "w", "", "eg:first", "eg:first:", "eg:first:1.5", "eg:first:1 ", "eg:first:1\n",
      "o:1", "xeg:first:1", "eg:first:1:2", `eg:${UPDATE_ID.toUpperCase()}:1`, "eg:first:99999999999999999999"]) expect(parseEndGamePlace(other), JSON.stringify(other)).toBeNull();
  });

  it("an ask may say that the page showed the point as one only the person sees; the refusal of an old place has its own code", () => {
    const parentAt = (place: string) => ({ parent_run_id: UPDATE_ID, places: [place], mode: "quick" });
    const only = { ...parentAt("eg:first:0"), only_you: true };
    expect(AskParentSchema.parse(only)).toEqual(only);
    expect(AskParentSchema.parse(parentAt("eg:first:0"))).toEqual(parentAt("eg:first:0"));
    expect(refused(AskParentSchema, { ...only, only_you: false })).toBe(true);
    expect(DIG_OPEN_POINT_GONE).toBe("DIG_OPEN_POINT_GONE");
    expect(DigOpenPointGoneSchema.safeParse({ error: "DIG_OPEN_POINT_GONE", message: "DIG_OPEN_POINT_GONE" }).success).toBe(true);
  });

  it("the answer says which version its end game is; an answer from before says none", () => {
    const old = buildFairShapedAnswer();
    for (const version of ["first", UPDATE_ID]) expect(AnswerSchema.parse({ ...old, end_game_version: version, end_game: game }).end_game_version).toBe(version);
    expect(AnswerSchema.parse({ ...old, end_game: game })).not.toHaveProperty("end_game_version");
    for (const version of ["", "second", null]) expect(refused(AnswerSchema, { ...old, end_game_version: version }), String(version)).toBe(true);
    const members = Object.keys(AnswerSchema.shape);
    expect(members.indexOf("end_game_version")).toBe(members.indexOf("branches") - 1);
    expect(members.slice(-4)).toEqual(["branches", "carry_on_part", "end_game", "advice_line"]);
    // The public page never has it.
    expect(refused(PublicDebateSchema, { ...seedPublicDebates()[0]!, end_game: game, end_game_version: "first" })).toBe(true);
  });
});

describe("stage 2: what a notebook entry may hold", () => {
  const bookWith = (more: Record<string, unknown>) => ({ ...notebook, entries: [{ ...entry("N1"), ...more }] });
  const reads = (more: Record<string, unknown>): boolean => NotebookSchema.safeParse(bookWith(more)).success;

  it("a notebook of stage 1 reads as it is, and one with every new member too", () => {
    expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    const full = { ...notebook, entries: [
      entry("N1", { status: "OPEN", other: "200 g" }),
      entry("N2", { kind: "GAP", status: "OPEN", leftover: "CONFLICT", about: ["N1", "N3"], argument: "Butter: 180 g", reply: "175 g is safer.", other: "175 g" }),
      entry("N3", { kind: "ATTACK", status: "NOT_ARGUED", path_id: "b1", leftover: "MISPLACED", belongs_to: "b2", reason: "It is about the oven.", what: "The oven is too hot" }),
      entry("N4", { kind: "EXAMPLE", status: "FOUND", leftover: "UNUSED_EXAMPLE", extract: { dig: null, path_id: "b1", label: "S1-1" } }),
      entry("N5", { kind: "EXAMPLE", status: "FOUND", extract: { dig: UPDATE_ID, path_id: "b1", label: "S1-1" } })] };
    expect(NotebookSchema.parse(full)).toEqual(full);
  });

  it("the leftovers are five, in the spec's order", () => {
    expect(NOTEBOOK_LEFTOVER_ORDER).toEqual(["CONFLICT", "MISSING_PART", "UNTAKEN_FIX", "UNUSED_EXAMPLE", "MISPLACED"]);
    expect(Object.isFrozen(NOTEBOOK_LEFTOVER_ORDER)).toBe(true);
    for (const leftover of NOTEBOOK_LEFTOVER_ORDER) expect(reads({ leftover }), leftover).toBe(true);
    expect(reads({ leftover: "OTHER" })).toBe(false);
  });

  it("the other side holds up to 1,000 characters, line breaks allowed", () => {
    for (const [other, fits] of [["x".repeat(1_000), true], ["Butter: 170 g\nthen rest", true], ["x".repeat(1_001), false], [" ", false]] as const) {
      expect(reads({ kind: "SETTLED", status: "OPEN", other })).toBe(fits);
    }
  });

  it("an argument needs a leftover and a reply needs an argument, each at most 3,100 characters", () => {
    expect(NOTEBOOK_LIMITS).toEqual({ otherMaxChars: 1_000, argumentMaxChars: 3_100 });
    const text = "x".repeat(3_100);
    expect(reads({ leftover: "MISSING_PART", argument: text })).toBe(true);
    expect(reads({ leftover: "MISSING_PART", argument: text, reply: text })).toBe(true);
    expect(reads({ leftover: "MISSING_PART", argument: `${text}x` })).toBe(false);
    expect(reads({ leftover: "MISSING_PART", argument: text, reply: `${text}x` })).toBe(false);
    expect(reads({ argument: text })).toBe(false);
    expect(reads({ leftover: "MISSING_PART", reply: "y" })).toBe(false);
    expect(reads({ kind: "SETTLED", reply: "y" })).toBe(false);
  });

  it("`about` names two entries and stands on a conflict alone; `belongs_to` on a misplaced one alone, and never its own path", () => {
    expect(reads({ leftover: "CONFLICT", about: ["N1", "N2"] })).toBe(true);
    for (const about of [["N1"], ["N1", "N1"], ["N1", "N2", "N3"], ["N1", "b2"]]) expect(reads({ leftover: "CONFLICT", about }), about.join()).toBe(false);
    for (const leftover of ["MISSING_PART", undefined]) expect(reads({ leftover, about: ["N1", "N2"] })).toBe(false);
    const misplaced = { kind: "ATTACK", status: "NOT_ARGUED", path_id: "b1", leftover: "MISPLACED" };
    expect(reads({ ...misplaced, belongs_to: "b2" })).toBe(true);
    expect(reads({ ...misplaced, belongs_to: "b1" })).toBe(false);
    expect(reads({ ...misplaced, belongs_to: "b9" })).toBe(false);
    for (const leftover of ["CONFLICT", undefined]) expect(reads({ ...misplaced, leftover, belongs_to: "b2" })).toBe(false);
  });

  it("`what` stands only beside a reason, one line of at most 200 characters; `extract` only on an example", () => {
    expect(reads({ reason: "It is too rich.", what: "x".repeat(200) })).toBe(true);
    for (const what of ["x".repeat(201), "a\nb", ""]) expect(reads({ reason: "It is too rich.", what })).toBe(false);
    expect(reads({ reason: null, what: "Too rich" })).toBe(false);
    const extract = { dig: null, path_id: "b1", label: "S1-1" };
    expect(reads({ kind: "EXAMPLE", extract })).toBe(true);
    expect(reads({ kind: "SETTLED", extract })).toBe(false);
    for (const bad of [{ ...extract, label: "" }, { ...extract, page: "x" }, { path_id: "b1", label: "S1-1" }]) expect(reads({ kind: "EXAMPLE", extract: bad })).toBe(false);
  });
});

describe("stage 2: a path's items on a page", () => {
  const items = settledItemsOf({ items: [{ item: "Butter: 180 g", rests_on: ["n1"], disputed: true, other: "200 g" },
    { item: "Salt: 8 g", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null });
  const shown = publicBranchesOf(branchesFixture(2));
  const publicWith = (more: Record<string, unknown>) => ({ ...shown, paths: [{ ...shown.paths[0]!, ...more }, shown.paths[1]!] });

  it("the answer's path and the public page's may carry them; neither needs them, and the public copy takes none from the answer yet", () => {
    const branch = branchFixture(1);
    expect(AnswerBranchSchema.parse({ ...branch, settled_items: items })).toEqual({ ...branch, settled_items: items });
    expect(AnswerBranchSchema.parse(branch)).toEqual(branch);
    expect(PublicBranchesSchema.parse(publicWith({ settled_items: items }))).toEqual(publicWith({ settled_items: items }));
    expect(PublicBranchesSchema.parse(shown)).toEqual(shown);
    expect(publicBranchesOf(branchesFixture([branchFixture(1, { settled_items: items }), branchFixture(2)]))).toEqual(shown);
    for (const bad of [[{ text: "Salt: 8 g", open: false, other: "9 g" }], [{ text: "Salt: 8 g", open: false }], [{ text: "", open: false, other: null }],
      [{ text: "a\nb", open: false, other: null }], Array.from({ length: 61 }, () => items[1])]) {
      expect(refused(AnswerBranchSchema, { ...branch, settled_items: bad })).toBe(true);
      expect(refused(PublicBranchesSchema, publicWith({ settled_items: bad }))).toBe(true);
    }
  });

  it("every text of them on a public page reaches the check before publishing", () => {
    const page = PublicDebateSchema.parse({ ...seedPublicDebates()[0]!, branches: publicWith({ settled_items: items }) });
    expect(extractCheckedText(page).filter((one) => one.kind === "STORY").map((one) => one.text)).toEqual(expect.arrayContaining(["Butter: 180 g", "200 g", "Salt: 8 g"]));
  });

  it("the check's pointers name the texts of a dig's items and refusals, and nothing else of them", () => {
    for (const pointer of ["items/0/item", "items/59/other", "not_taken/119/what", "not_taken/0/why", "nothing_settled", "settled", "dig_paths/0/line"]) {
      expect([DIG_CHECK_POINTER, PUBLIC_DIG_TEXT_POINTER].every((one) => one.test(pointer)), pointer).toBe(true);
    }
    for (const wrong of ["items/0", "items/0/rests_on", "items/0/disputed", "items/1000/item", "items/item", "not_taken/0", "not_taken/0/path", "not_taken/0/point", "nothing_settled/0"]) {
      expect([DIG_CHECK_POINTER, PUBLIC_DIG_TEXT_POINTER].some((one) => one.test(wrong)), wrong).toBe(false);
    }
  });
});
