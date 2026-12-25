import { z } from "zod";
import { PathIdSchema } from "./start-paths.js";
import { WEB_CONTRACT_LIMITS } from "./web.js";

/**
 * THE END GAME: THE THING THE PERSON ASKED FOR, AS THE ANSWER (design 2026-12-22, parts 6, 9 and 10). In a debate that asks for a thing (a
 * recipe, a plan, a letter), one AI writes that thing whole from the notebook (./notebook.ts), and it is the main answer. It is structured
 * data; code places every label and mark, and renders the plain text stored where the answer's text always was (`endGamePlainTexts`).
 *
 *  - `asked_for`: the answer the person chose when asked what they want, as stored ("You asked for: …");
 *  - `parts`: the thing itself, one item to a line, each line with its state; `other` is a still-open line's other option, `why` why it is
 *    open; `unargued_amount`: code found the line's amount in nothing the line rests on;
 *  - `choices`: what the writer chose where two paths disagreed, and why;
 *  - `reasons`: why this version, what stands against it ("" when nothing does), what to do next;
 *  - `open`: what could still change the answer. STILL_OPEN: argued and not settled; NOT_CHECKED: no round argued it; SETTLED_LEFT_OUT: the
 *    debate settled it and the answer leaves it out; FOUND_LEFT_OUT: the debate only found it (an example on a page, a missing point a path
 *    took up) and the answer neither uses it nor sets it aside. `would_change`: what it would change;
 *  - `set_aside`: what the answer does not use, with why, or NOT_READ_IN_FULL (an example too long for the writer's call);
 *  - `checking_changed`: the repair's sentence on what checking changed; null when there was no repair;
 *  - `builds_on`: the pages the answer rests on; null = written from the AIs' own knowledge (no page was given); [] = it names none;
 *  - `harm`: the question was marked as able to harm the person's health, legal position or money;
 *  - `unchecked`: no AI could check the debate's first answer, so it stands as its writer left it. Absent in every other. The
 *    pages, the report and its PDF then say that no AI could check the answer, and never how sure it is.
 *
 * Stage 2 adds three marks, each absent when there is nothing to say and none of them ever plain text: a line's `changed` (the dig this version
 * was written after changed it), an open point's `dig` (it can be dug: `ref` its entry in the notebook, `path_id` its path, null where it has
 * none; `only_you`: on the owner's own page of a published debate, the public page does not show this point, worked out at each read and never
 * stored) and `shortened` (the writer did not get every argument and page quote).
 *
 * An open item's text and a set-aside item's name hold a whole notebook entry, and the two lists as many of them as there are, so neither
 * has an upper limit: what is bounded is the size of the whole as it is stored (packages/db, 0280).
 */
export const END_GAME_LIMITS = Object.freeze({
  titleMaxChars: 160,
  partsMax: 12,
  linesPerPartMax: 60,
  lineMaxChars: 400,
  headingMaxChars: 120,
  /** A line's other option, a choice's two texts, and a `why` the writer wrote itself. */
  noteMaxChars: 600,
  reasonMaxChars: 4_000,
  choicesMax: 24,
  checkingChangedMaxChars: 1_200,
  buildsOnMax: 12,
  /** Each of the two plain texts: the previous release reads no longer one. */
  plainTextMaxChars: 12_000,
  /** A line's stored `why` and a set-aside item's; in the notebook, a path's title and a reason. A guard against a runaway, never a cut. */
  entryTextMaxChars: 12_000
});
const L = END_GAME_LIMITS;

/**
 * A text that holds no line break: a title, a heading, a line or its other option is one line on the page. Every break a page or a PDF may
 * draw is refused: line feed, carriage return, vertical tab, form feed, next line (U+0085), line and paragraph separators.
 */
const ONE_LINE = /^[^\n\r\u000B\u000C\u0085\u2028\u2029]*$/u;
export const oneLineText = (max: number) => z.string().trim().min(1).max(max).regex(ONE_LINE);
/** A text that holds a whole notebook entry: never empty, never bounded. */
export const wholeText = z.string().trim().min(1);
const words = (max: number) => wholeText.max(max);
/** The number of an entry in the notebook (./notebook.ts): N1, N2, … */
export const NotebookEntryRefSchema = z.string().regex(/^N[1-9][0-9]*$/u);

/** One page the answer builds on, as the page names it: its title, its site and its address (each as the sources carry them). */
export const EndGameSourceSchema = z.object({
  title: words(WEB_CONTRACT_LIMITS.titleMaxChars).nullable(),
  site: words(WEB_CONTRACT_LIMITS.siteMaxChars),
  link: z.url({ protocol: /^https?$/u }).max(WEB_CONTRACT_LIMITS.linkMaxChars).nullable()
}).strict();
export type EndGameSource = z.infer<typeof EndGameSourceSchema>;

const EndGameLineStateSchema = z.enum(["SETTLED", "STILL_OPEN", "NOT_ARGUED"]);
export type EndGameLineState = z.infer<typeof EndGameLineStateSchema>;

const EndGameLineSchema = z.object({
  text: oneLineText(L.lineMaxChars),
  state: EndGameLineStateSchema,
  other: oneLineText(L.noteMaxChars).nullable(),
  why: words(L.entryTextMaxChars).nullable(),
  unargued_amount: z.boolean(),
  changed: z.literal(true).optional()
}).strict().superRefine((line, context) => {
  if (line.other !== null && line.state !== "STILL_OPEN") {
    context.addIssue({ code: "custom", path: ["other"], message: "only a line still open has another option" });
  }
});
export type EndGameLine = z.infer<typeof EndGameLineSchema>;

const EndGameSetAsideSchema = z.object({
  what: wholeText,
  why: words(L.entryTextMaxChars).nullable(),
  reason: z.literal("NOT_READ_IN_FULL").nullable()
}).strict().superRefine((item, context) => {
  if ((item.why === null) === (item.reason === null)) {
    context.addIssue({ code: "custom", message: "a set-aside item has exactly one of why and reason" });
  }
});

/** Which version of the answer an end game is: "first", or the id of the update that wrote it (a UUID in lower case, as the database gives it). */
const VERSION = "first|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
export const END_GAME_VERSION_PATTERN = new RegExp(`^(?:${VERSION})$`, "u");
const PLACE = new RegExp(`^eg:(${VERSION}):(0|[1-9][0-9]*)$`, "u");

/** The object schema itself, so it can be picked from: the rules across fields sit on the line and on the set-aside item. */
export const EndGameSchema = z.object({
  asked_for: words(WEB_CONTRACT_LIMITS.purposeLineMaxChars),
  title: oneLineText(L.titleMaxChars),
  parts: z.array(z.object({
    heading: oneLineText(L.headingMaxChars).nullable(),
    lines: z.array(EndGameLineSchema).min(1).max(L.linesPerPartMax)
  }).strict()).min(1).max(L.partsMax),
  choices: z.array(z.object({ choice: words(L.noteMaxChars), why: words(L.noteMaxChars) }).strict()).max(L.choicesMax),
  reasons: z.object({
    why_this_version: words(L.reasonMaxChars),
    stands_against: z.string().trim().max(L.reasonMaxChars),
    what_next: words(L.reasonMaxChars)
  }).strict(),
  open: z.array(z.object({
    text: wholeText,
    mark: z.enum(["STILL_OPEN", "NOT_CHECKED", "SETTLED_LEFT_OUT", "FOUND_LEFT_OUT"]),
    would_change: words(L.noteMaxChars).nullable(),
    // Names of places, which the publication check does not read, so each is held to its form and can carry no text.
    dig: z.object({ ref: NotebookEntryRefSchema.nullable(), path_id: PathIdSchema.nullable(), only_you: z.literal(true).optional() }).strict().optional()
  }).strict()),
  set_aside: z.array(EndGameSetAsideSchema),
  checking_changed: words(L.checkingChangedMaxChars).nullable(),
  builds_on: z.array(EndGameSourceSchema).max(L.buildsOnMax).nullable(),
  harm: z.boolean(),
  unchecked: z.literal(true).optional(),
  shortened: z.literal(true).optional()
}).strict();
export type EndGame = z.infer<typeof EndGameSchema>;

/**
 * An end game as the read of a public page, or of a person's private copy of one, gives it (index.ts `PublicDebatePageSchema`; web.ts `READS_OPEN_POINTS_QUERY`): of each open point a dig
 * can start from, the place it starts from, and the path it lands on, one of the page's or the one it would add. Put on at the read, and on no other
 * shape: what is stored, and what a dig starts from, is `EndGameSchema`, which refuses both. Absent: no dig starts from that point.
 */
export const PageEndGameSchema = EndGameSchema.extend({ open: z.array(EndGameSchema.shape.open.element.extend({
  dig_place: z.string().regex(PLACE).optional(),
  dig_lands_on: z.union([PathIdSchema, z.string().regex(/^added:op:[0-9a-f]{32}$/u)]).optional()
}).strict()) }).strict();
export type PageEndGame = z.infer<typeof PageEndGameSchema>;

/** An open point of an end game as a place a dig can start from: the version it stands in and its index in that version's `open`, from 0. */
export type EndGamePlace = Readonly<{ version: string; index: number }>;
/** The place as a dig sends it: "eg:first:3". */
export function endGamePlaceOf(place: EndGamePlace): string {
  return `eg:${place.version}:${String(place.index)}`;
}
/** The way back; null for every other place, and for one `endGamePlaceOf` never writes. */
export function parseEndGamePlace(place: string): EndGamePlace | null {
  const [, version, digits] = PLACE.exec(place) ?? [];
  const index = Number(digits);
  return version === undefined || !Number.isSafeInteger(index) ? null : { version, index };
}

/**
 * An end game whose text staff corrected: its two plain texts as corrected, each cut into its lines, and the two marks (the harm one, and
 * `unchecked`: a correction checks nothing). No other text of it,
 * not even what was asked for or the pages it builds on: staff's page does not show those, so they could still hold what staff took out.
 */
export const CorrectedEndGameSchema = EndGameSchema.pick({ harm: true, unchecked: true }).extend({
  corrected: z.object({ answer: z.array(z.string().trim().min(1)), details: z.array(z.string().trim().min(1)) }).strict()
}).strict();
export type CorrectedEndGame = z.infer<typeof CorrectedEndGameSchema>;

/** One blank line between items: the previous release's page joins lines parted by a single break. */
const BETWEEN = "\n\n";
const withNote = (text: string, note: string | null): string => (note === null ? text : `${text} — ${note}`);

function firstPlainText(endGame: EndGame): string {
  return [endGame.title, ...endGame.parts.flatMap((part) => [...(part.heading === null ? [] : [part.heading]),
    ...part.lines.map((line) => (line.state === "STILL_OPEN" && line.other !== null ? `${line.text} (${line.other})` : line.text))])].join(BETWEEN);
}

/** The second text with the given items of the two lists: they stand after the choices and before what checking changed. */
function secondPlainText(endGame: EndGame, listed: readonly string[]): string {
  const { why_this_version, stands_against, what_next } = endGame.reasons;
  return [why_this_version, ...(stands_against === "" ? [] : [stands_against]), what_next,
    ...endGame.choices.map((item) => withNote(item.choice, item.why)), ...listed,
    ...(endGame.checking_changed === null ? [] : [endGame.checking_changed])].join(BETWEEN);
}

/**
 * The answer's plain text, as the previous release stores and reads it: first the thing itself (its title, headings and lines, an open line
 * followed by its other option in brackets), then the reasons, the choices, what is open, what was set aside and what checking changed. It
 * carries no label, since the text has no language of its own. When the second would pass `plainTextMaxChars`, whole items are left out of
 * it, the last first: of `set_aside`, then of `open`; the structure keeps them all.
 * A stored answer's structure is served only while this gives, character for character, the text stored beside it (packages/serve
 * branches.ts `endGameMembersOf`): changed for stored end games, it would hide the structure of every answer written before.
 */
export function endGamePlainTexts(endGame: EndGame): readonly [string, string] {
  const items = [...endGame.open.map((item) => withNote(item.text, item.would_change)),
    ...endGame.set_aside.map((item) => withNote(item.what, item.why))];
  let room = L.plainTextMaxChars - secondPlainText(endGame, []).length;
  const listed: string[] = [];
  for (const item of items) {
    room -= BETWEEN.length + item.length;
    if (room < 0) break;
    listed.push(item);
  }
  return [firstPlainText(endGame), secondPlainText(endGame, listed)];
}

/** Whether both plain texts stay within `plainTextMaxChars`, the second without the two lists its items may be left out of. */
export function endGamePlainFits(endGame: EndGame): boolean {
  return firstPlainText(endGame).length <= L.plainTextMaxChars && secondPlainText(endGame, []).length <= L.plainTextMaxChars;
}
