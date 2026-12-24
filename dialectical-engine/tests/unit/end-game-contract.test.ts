// Stage 1 "one answer", Task 1: the end game (the thing the person asked for, written whole as THE answer), the plain text code renders
// from it, the version staff corrected, and the notebook it is written from; and where the end game rides: the served answer, the public
// page, a report version and a public report version, each optional, so every value stored or served before it parses unchanged. Data is
// made up.
import { describe, expect, it } from "vitest";
import {
  AnswerSchema, CorrectedEndGameSchema, END_GAME_LIMITS, EndGameSchema,
  InvestigationReportVersionSchema, NotebookSchema, OwnerPublicChangesSchema, PublicDebateSchema, PublicReportVersionSchema, endGamePlainFits, endGamePlainTexts,
  type CorrectedEndGame, type EndGame, type EndGameLine, type Notebook, type NotebookEntry
} from "../../packages/contract/src/index.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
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
