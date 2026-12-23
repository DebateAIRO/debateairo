import { z } from "zod";
import { AccountReadingLevelSchema } from "./account-memory.js";
import { NamedLanguageSchema } from "./question-language.js";
import {
  START_STEP_LIMITS, START_STEP_NONE_REASONS, StartAngleSchema, SignedStartListSchema, SignedStartMenuSchema, StartCheckSchema, StartCombineMemberSchema,
  type StartCombineMember
} from "./start-paths.js";
import { AskClarifyResponseSchema, PurposeAnswerSchema, WEB_CONTRACT_LIMITS, type AskClarifyResponse } from "./web.js";

/**
 * V4 start step, Task 39c (saved questions spec 2026-11-04 §3.2, §3.12, §3.14; owner answers S1-S4 A of 4 Nov): A QUESTION
 * NOT STARTED YET, on the wire. Once the question passes its check at Next, the account keeps step 2 in two halves: the
 * reading the server signed (strict; checked again at every save and at Pick up) and the page's own state (passthrough;
 * stored as sent and never relied on, typed only where the export, the screen and the crisis screen read it). A parse here
 * is a check, never the stored value: the server keeps, and Pick up answers, the JSON text the page sent, so nothing in the
 * page half is trimmed and the read answer's `doc` is never parsed. This file imports only zod and the contract's leaf
 * modules, never ./index.js, for the module-cycle reason account-memory.ts gives; so the box's limit is the literal of
 * askQuestionMaxBytes() (./index.js), and a unit test holds them equal.
 */
export const SAVED_QUESTION_LIMITS = Object.freeze({
  /** Questions an account keeps (S3 A), and how many the ask page lists before "Show all". */
  kept: 20, shown: 5,
  /** The list's title: the box's first line, in UTF-16 code units. */
  titleMaxChars: 300,
  /** The question box, in UTF-8 bytes: askQuestionMaxBytes(). */
  boxMaxBytes: 8_192,
  /** The reading half, in UTF-8 bytes of its JSON: the largest ask Start allows (START_STEP_LIMITS.askBodyMaxBytes). */
  readingMaxBytes: 393_216,
  /** The page half, in UTF-8 bytes of its JSON (the page drops its oldest Undo steps first to fit). */
  pageMaxBytes: 262_144,
  /** The whole document: the reading, the page and 1 KiB for the wrapper. */
  docMaxBytes: 656_384,
  /** The first and later saves' route body limit: the document and the request around it. */
  saveBodyMaxBytes: 720_896
} as const);

/** How the reading had ended when this copy was saved. LEFT_EARLY: not yet (every save before the list or a none carries it). */
export const SAVED_QUESTION_ENDS = Object.freeze(["READY", "NONE", "LEFT_EARLY"] as const);
export type SavedQuestionEnd = typeof SAVED_QUESTION_ENDS[number];
/** What Pick up finds: the reading still verifies under today's signing key and plan, or it must be read again (Back, then Next). */
export const SAVED_QUESTION_STATES = Object.freeze(["READY", "NEEDS_READING"] as const);
export type SavedQuestionState = typeof SAVED_QUESTION_STATES[number];
/** The saved-question routes' refusals (Task 39e). SAVED_QUESTIONS_UNAVAILABLE also answers a Delete whose key could not be destroyed. */
export const SAVED_QUESTION_REFUSALS = Object.freeze(["SAVED_QUESTION_INVALID", "SAVED_QUESTION_GONE", "SAVED_QUESTION_REVISION",
  "SAVED_QUESTION_TOO_LARGE", "SAVED_QUESTIONS_OFF", "SAVED_QUESTIONS_UNAVAILABLE", "SAVED_QUESTIONS_FULL"] as const);
export type SavedQuestionRefusal = typeof SAVED_QUESTION_REFUSALS[number];

const L = START_STEP_LIMITS;
const S = SAVED_QUESTION_LIMITS;

/**
 * A saved question's id: a uuid in lowercase, as the API makes it (randomUUID). PostgreSQL compares uuids without case but the
 * question-key store compares ids as written, so an id in capitals would find the record and not its key (Task 39d's review).
 */
export const SavedQuestionIdSchema = z.uuid().refine((id) => id === id.toLowerCase(), { message: "a saved question's id is lowercase" });

/**
 * How far a reading with no paths yet has come, as the server keeps it for itself: the angles its first AI planned (what a list still to
 * be written is written from; none yet: it had not answered), whether every list writer has ended, which of them answered something that
 * could not be used (paid, so not asked again), and when the server last had something of it to keep. Only the server writes it, and it goes
 * once the paths are there.
 */
export const SavedQuestionUnfinishedSchema = z.object({
  angles: z.array(StartAngleSchema.extend({ label: z.string().min(1).max(650), focus: z.string().min(1).max(2_000) })).max(L.anglesMax),
  lists_ended: z.boolean(),
  lists_failed: z.array(z.number().int().min(1).max(L.listsMax)).max(L.listsMax).optional(),
  at: z.iso.datetime()
}).strict();

/**
 * The question box and the answers the person asked the paths for ("Show me the paths"), as the server keeps them for itself, in the words of
 * the page's own `lists_for`: the lists still missing are written for these and no others, also when the page left before it saved them. Only
 * the server writes it. It goes once the paths are there and the page's own half says the same. Absent in a copy of the release before, whose
 * lists were asked at Next for the question alone: its reading is never finished from here.
 */
export const SavedQuestionAskedForSchema = z.object({
  line: z.string().min(1).max(S.boxMaxBytes),
  answers: z.array(PurposeAnswerSchema).max(WEB_CONTRACT_LIMITS.clarifyAnswersGivenMax)
}).strict();

/** The half the server signed at Next: the line the AIs read, the proof it passed its check, the lists and how the reading ended. */
export const SavedQuestionReadingSchema = z.object({
  read_line: z.string().min(1).max(S.boxMaxBytes).refine((line) => line.trim() !== "", { message: "the read line holds words" }),
  reading_level: AccountReadingLevelSchema,
  check: StartCheckSchema,
  /** The lists stream's check event: the question's language and the list writers' seats. */
  language: NamedLanguageSchema.optional(),
  seats: z.number().int().min(1).max(L.listsMax).optional(),
  /** Step 2's clarifying questions as they were shown, so Pick up shows them without a call; the page's half may hold them whole (`kept_clarify`). */
  clarify: AskClarifyResponseSchema.nullable(),
  menu: SignedStartMenuSchema.nullable(),
  /** The lists not merged into the menu yet. */
  late_lists: z.array(SignedStartListSchema).max(L.lateListsMax),
  end: z.enum(SAVED_QUESTION_ENDS),
  none_reason: z.enum(START_STEP_NONE_REASONS).optional(),
  unfinished: SavedQuestionUnfinishedSchema.optional(),
  asked_for: SavedQuestionAskedForSchema.optional()
}).strict();

/**
 * The page's own state. Its strings are plain z.string() with their caps, never trimmed: a combined question and its signed
 * reference come back character for character. A chip's question may be the person's own words (ownTextMaxChars) or a
 * dig pick's question (pathQuestionMaxChars); a sentence or an answer of the box is bounded by the box.
 */
const PageViewpointSchema = z.object({
  source: z.object({ kind: z.enum(["MENU", "PICK", "OWN"]) }).passthrough(),
  question: z.string().max(Math.max(L.ownTextMaxChars, L.pathQuestionMaxChars))
}).passthrough();
const PagePathSchema = z.object({
  title: z.string().max(L.pathTitleMaxChars),
  question: z.string().max(L.pathQuestionMaxChars),
  /** Who wrote the words: the menu's AI, the AI combine, the person, a combine still being written, or the joined fallback. */
  wording: z.enum(["AI", "COMBINED", "PERSON", "WRITING", "FALLBACK"]),
  viewpoints: z.array(PageViewpointSchema)
}).passthrough();
const PagePlanStepSchema = z.object({
  paths: z.array(PagePathSchema).max(L.storedPathsMax),
  more: z.array(PagePathSchema).max(L.menuPathsMax)
}).passthrough();
const PageSentenceSchema = z.string().max(S.boxMaxBytes);

const CombineMembersSchema = z.array(StartCombineMemberSchema).min(1).max(L.pathMembersMax);
/**
 * A combine's members as the page keys them (its combineMembersKey: the members' JSON), as sent (never trimmed); null when the
 * text is not a list of combine members.
 */
function combineMembersOf(members: string): readonly StartCombineMember[] | null {
  let held: unknown;
  try {
    held = JSON.parse(members);
  } catch {
    return null;
  }
  return CombineMembersSchema.safeParse(held).success ? held as StartCombineMember[] : null;
}
/**
 * Task 76m (spec §3.2: "the combined questions already written, so that Undo and combine again stays free"): the AI's words for one
 * set of viewpoints put together in this reading, also one undone before the save (then neither the plan nor its Undo steps hold
 * them), by their members, with the combine's reference, character for character. A member with no viewpoint and no pick is the
 * person's own words, which savedQuestionOwnWords screens; so the members must read as a combine's members, and an entry holds
 * nothing else (strict). The page's whole half stays within pageMaxBytes.
 */
const PageCombinedWrittenSchema = z.object({
  members: z.string().refine((members) => combineMembersOf(members) !== null, { message: "a combine's members, as the page keys them" }),
  title: z.string().max(L.pathTitleMaxChars),
  question: z.string().max(L.pathQuestionMaxChars),
  combine_ref: z.string().max(L.refMaxChars)
}).strict();

export const SavedQuestionPageSchema = z.object({
  /** The question box: its text (at most boxMaxBytes of UTF-8, which savedQuestionDocFits checks) and the sentences placed in it. */
  box: z.object({
    text: z.string().max(S.boxMaxBytes),
    placed: z.array(z.object({ key: PageSentenceSchema, text: PageSentenceSchema }).passthrough())
  }).passthrough(),
  /** The answers picked or typed ("Other…": `other`). */
  sent_goal: z.object({
    answers: z.array(z.object({ question: PageSentenceSchema, answer: PageSentenceSchema, other: z.boolean() }).passthrough())
  }).passthrough(),
  /** The path plan with its Undo steps (each step the list and "+ N more" as they were). */
  plan: PagePlanStepSchema.extend({ undo: z.array(PagePlanStepSchema) }).passthrough(),
  width: z.number().int().min(1).max(L.pathsMax),
  /** Quick look or Thorough. */
  mode: z.enum(["quick", "thorough"]),
  carry_on: z.boolean(),
  /** Task 76m: the AI's combined words of this reading, oldest first (absent: none, or a page from before). */
  combined_written: z.array(PageCombinedWrittenSchema).optional(),
  /**
   * The clarifying reply whole, where the reading's `clarify` holds only what the release before can read of it (savedClarifyOf). It stands in
   * this half because that release lets a member it does not know through here, and refuses the whole question over one in the reading.
   */
  kept_clarify: AskClarifyResponseSchema.optional()
}).passthrough();

export const SavedQuestionDocSchema = z.object({
  v: z.literal(1),
  reading: SavedQuestionReadingSchema,
  page: SavedQuestionPageSchema
}).strict();
/** The document as received: a parse is a check, never the stored value. */
export type SavedQuestionDoc = z.input<typeof SavedQuestionDocSchema>;

/** The members of a clarifying reply that the release before (835a6d892) reads. Any other puts the reply beside (savedClarifyOf). */
const CLARIFY_READ_BEFORE: ReadonlySet<string> = new Set(["source", "questions", "purpose", "cares", "restatement"]);
/**
 * A clarifying reply as a copy keeps it, so that the site can go back to the release before and that release still opens the question, and
 * still writes its owner's data export. A reply it can read is `clarify`, as it is. Of one with a member it does not know (the outcome
 * question, `harm`), `clarify` holds the questions it knows, without the sentence (which may stand for an answer it does not know), or NONE
 * when no question is left; the whole reply is `kept_clarify`, for the page's half.
 */
export function savedClarifyOf(reply: AskClarifyResponse): Readonly<{ clarify: AskClarifyResponse; kept_clarify?: AskClarifyResponse }> {
  if (reply.source !== "AI" || Object.entries(reply).every(([name, value]) => value === undefined || CLARIFY_READ_BEFORE.has(name))) return { clarify: reply };
  const { questions, purpose, cares } = reply;
  const known: AskClarifyResponse = questions.length === 0 && purpose === undefined && cares === undefined ? { source: "NONE" }
    : { source: "AI", questions, ...(purpose === undefined ? {} : { purpose }), ...(cares === undefined ? {} : { cares }) };
  return { clarify: known, kept_clarify: reply };
}
/**
 * The page's half without what the server also writes there by itself (`kept_clarify`): what a page compares to tell a copy the server
 * completed from one another window changed.
 */
export function personHalfOf(page: SavedQuestionDoc["page"]): SavedQuestionDoc["page"] {
  const { kept_clarify: _kept, ...own } = page;
  return own;
}

/**
 * What only the server writes in a reading: how far one with no paths yet has come, and what its paths were asked for. The release before
 * (835a6d892) holds a reading to its own members and would refuse the whole question over these, so the account STORES them in the page's
 * half, as `kept_by_server`, where that release reads over what it does not know. Only the stored text has it: they are part of the reading
 * everywhere else, a page is sent them there, and `kept_by_server` from a page is never taken (savedQuestionFromPage).
 *
 * ACCEPTED KNOWINGLY: reading it from storage trusts it. The release before stores a page's half as it was sent, so after a way back to it a
 * hand-made request could plant a `kept_by_server` that this release then reads. It reaches only the sender's own question, and that still
 * needs a check this server validly signed for them. To tell it apart would take a server's mark on it, a mechanism of its own.
 */
const KeptByServerSchema = z.object({ unfinished: SavedQuestionUnfinishedSchema.optional(), asked_for: SavedQuestionAskedForSchema.optional() }).strict();
/** A kept question as the account stores it; as it is where the server keeps nothing of its own in it. */
export function savedQuestionToStore(doc: SavedQuestionDoc): SavedQuestionDoc {
  const { unfinished, asked_for, ...reading } = doc.reading;
  if (unfinished === undefined && asked_for === undefined) return doc;
  return { ...doc, reading, page: { ...doc.page,
    kept_by_server: { ...(unfinished === undefined ? {} : { unfinished }), ...(asked_for === undefined ? {} : { asked_for }) } } };
}
/** The document the account stored, with what the server keeps back in its reading. Anything that holds no such part is given back as it is. */
export function savedQuestionFromStore(stored: unknown): unknown {
  const doc = stored as Partial<SavedQuestionDoc> | null;
  if (typeof doc !== "object" || doc === null || typeof doc.page !== "object" || doc.page === null || typeof doc.reading !== "object") return stored;
  const { kept_by_server: kept, ...page } = doc.page;
  const held = KeptByServerSchema.safeParse(kept);
  return held.success ? { ...doc, reading: { ...doc.reading, ...held.data }, page } : stored;
}
/** The document as a page may send it: without what only the server writes. */
export function savedQuestionFromPage(doc: SavedQuestionDoc): SavedQuestionDoc {
  const { unfinished: _unfinished, asked_for: _askedFor, ...reading } = doc.reading;
  const { kept_by_server: _kept, ...page } = doc.page;
  return { ...doc, reading, page };
}

/** POST /v1/account/saved-questions: the first save. */
export const SavedQuestionCreateSchema = z.object({ doc: SavedQuestionDocSchema }).strict();
export type SavedQuestionCreate = z.infer<typeof SavedQuestionCreateSchema>;
/** PUT /v1/account/saved-questions/{id}: a later save, over the revision the page last had. */
export const SavedQuestionSaveSchema = z.object({ revision: z.number().int().min(1), doc: SavedQuestionDocSchema }).strict();
export type SavedQuestionSave = z.infer<typeof SavedQuestionSaveSchema>;

/** One line of "Not started yet": the question's title and the day it was saved. */
export const SavedQuestionSummarySchema = z.object({
  id: SavedQuestionIdSchema,
  question: z.string().max(S.titleMaxChars),
  saved_at: z.iso.datetime()
}).strict();
export type SavedQuestionSummary = z.infer<typeof SavedQuestionSummarySchema>;
/** GET /v1/account/saved-questions: newest first. */
export const SavedQuestionListSchema = z.object({ questions: z.array(SavedQuestionSummarySchema).max(S.kept) }).strict();
export type SavedQuestionList = z.infer<typeof SavedQuestionListSchema>;
/** GET /v1/account/saved-questions/{id} (Pick up): the stored document raw; the page checks it with SavedQuestionDocSchema.safeParse. */
export const SavedQuestionReadSchema = z.object({
  id: SavedQuestionIdSchema,
  revision: z.number().int().min(1),
  saved_at: z.iso.datetime(),
  state: z.enum(SAVED_QUESTION_STATES),
  doc: z.unknown()
}).strict();
export type SavedQuestionRead = z.infer<typeof SavedQuestionReadSchema>;
/** What a first or later save answers. */
export const SavedQuestionWrittenSchema = z.object({ id: SavedQuestionIdSchema, revision: z.number().int().min(1) }).strict();
export type SavedQuestionWritten = z.infer<typeof SavedQuestionWrittenSchema>;

const UTF8 = new TextEncoder();
const utf8Bytes = (text: string): number => UTF8.encode(text).length;
const LINE_BREAK = /\r\n|[\n\r]/u;

/** The UTF-8 bytes of `value`'s JSON text. */
export function savedQuestionPartBytes(value: unknown): number {
  return utf8Bytes(JSON.stringify(value) ?? "");
}

/** Whether a document fits: the reading, the page, the box and the whole document each within its limit. */
export function savedQuestionDocFits(doc: SavedQuestionDoc): "FITS" | "TOO_LARGE" {
  const fits = utf8Bytes(doc.page.box.text) <= S.boxMaxBytes
    && savedQuestionPartBytes(doc.reading) <= S.readingMaxBytes
    && savedQuestionPartBytes(doc.page) <= S.pageMaxBytes
    && savedQuestionPartBytes(doc) <= S.docMaxBytes;
  return fits ? "FITS" : "TOO_LARGE";
}

/** `text` cut to at most `max` UTF-16 code units, never inside a surrogate pair. */
function cutAtCodePoint(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** The list's title: the box's first line that holds words, else the read line; trimmed; cut to titleMaxChars at a code-point edge. */
export function savedQuestionTitleOf(doc: SavedQuestionDoc): string {
  const line = doc.page.box.text.split(LINE_BREAK).map((one) => one.trim()).find((one) => one !== "") ?? doc.reading.read_line.trim();
  return cutAtCodePoint(line, S.titleMaxChars).trimEnd();
}

/** What the paths were asked for, as the page's own half says it (`lists_for`, a member the page adds). */
const PageListsForSchema = z.object({ line: z.string(), answers: z.array(PurposeAnswerSchema) });
/**
 * The person's words in what the paths were asked for, in the server's half and in the page's: the question box as it was then, and each
 * answer they typed, with its brief. Nothing there says which answers were typed, so an answer is theirs unless it was assumed for them,
 * the clarifying reply offered it, or the page holds it as one they picked.
 */
function askedForOwnWords(doc: SavedQuestionDoc): readonly string[] {
  const reply = doc.page.kept_clarify ?? doc.reading.clarify;
  const asked = reply?.source === "AI" ? [...reply.questions, reply.purpose, reply.cares, reply.outcome] : [];
  const offered = new Set([...asked.flatMap((question) => question?.answers ?? []),
    ...doc.page.sent_goal.answers.flatMap((answer) => answer.other ? [] : [answer.answer])].map((answer) => answer.trim()));
  const onPage = PageListsForSchema.safeParse(doc.page["lists_for"]);
  return [doc.reading.asked_for, onPage.success ? onPage.data : undefined].flatMap((kept) => kept === undefined ? [] : [kept.line,
    ...kept.answers.flatMap((one) => one.assumed === true || offered.has(one.answer.trim()) ? [] : [one.answer, ...(one.brief === undefined ? [] : [one.brief])])]);
}

/**
 * What a save screens for crisis words, and what the data export gives as the person's own words, once each: the box; the title and question of every path in the person's wording
 * and the question of every chip in their own words, on the list, under "+ N more" and in every Undo step; every answer
 * they typed ("Other…"); the box and the typed answers the paths were asked for (askedForOwnWords); and (Task 76m) each of their own chips among the members of the combined words kept
 * (`combined_written`: a member with no viewpoint and no pick). Never the AIs' text (their paths, chips, combined words,
 * clarifying questions and answer options).
 */
export function savedQuestionOwnWords(doc: SavedQuestionDoc): readonly string[] {
  const { box, plan, sent_goal: goal, combined_written: combined } = doc.page;
  const paths = [plan, ...plan.undo].flatMap((step) => [...step.paths, ...step.more]);
  const words = [
    box.text,
    ...paths.flatMap((path) => [
      ...(path.wording === "PERSON" ? [path.title, path.question] : []),
      ...path.viewpoints.flatMap((viewpoint) => viewpoint.source.kind === "OWN" ? [viewpoint.question] : [])
    ]),
    ...goal.answers.flatMap((answer) => answer.other ? [answer.answer] : []),
    ...askedForOwnWords(doc),
    ...(combined ?? []).flatMap((written) => {
      const members = combineMembersOf(written.members);
      // The schema refuses members that are not a combine's; should such a text come here unchecked, all of it is screened.
      if (members === null) return [written.members];
      return members.flatMap((member) => member.viewpoint_id === null && member.pick_no === null
        ? [member.question, ...(member.title === null ? [] : [member.title])] : []);
    })
  ];
  return Object.freeze([...new Set(words.filter((text) => text.trim() !== ""))]);
}
