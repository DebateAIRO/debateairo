// tests/fixtures/way-back-835a6d892/saved-questions.ts
// THE WAY BACK (the end game, stage 1): how the release this one replaces, dev at 835a6d892, reads a question kept before Start: its strict
// form, what "Download my data" makes of it, and step 2 as its page opens it. Each part is copied with `git show 835a6d892:./<path>` from the
// file named above it, its body unchanged; only its imports point at the packages, for the shapes it shares with this release, each of
// which tests/unit/way-back-saved-questions.test.ts pins to its digest at that release. Of the export's loop only what it does with one
// opened question is here (`exportedQuestion`: the same lines, given back where that release pushes them on its list). Made-up data only.
// Update it with strict-shapes.ts.
import { z } from "zod";
import {
  AccountReadingLevelSchema, NamedLanguageSchema, START_STEP_LIMITS, START_STEP_NONE_REASONS, SignedStartListSchema, SignedStartMenuSchema,
  StartCheckSchema, StartCombineMemberSchema, WEB_CONTRACT_LIMITS, type SignedStartList, type SignedStartMenu, type StartCombineMember,
  type StartStepNoneReason
} from "@debateai/contract";
import type { PathPlan } from "../../../apps/ui/lib/v4/pathPlan.js";
import type { QuestionBox } from "../../../apps/ui/lib/v4/questionBox.js";
import type { DigMode, V4Goal } from "../../../apps/ui/lib/v4/types.js";

/* ---------------------------------------------------------------- packages/contract/src/web.ts */

const ClarifyTextSchema = z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.clarifyQuestionMaxChars);
const ClarifyAnswerSchema = z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.clarifyAnswerMaxChars);

/**
 * Decision 29: one question to the person, with the answers to choose from. "Other" is the page's own, never the AI's.
 * V4 start step, Task 76d (owner answer Q5; version 2 of the call, asked since 17 Nov inside the sealed version 3): `sentences`, the small AI's own sentence
 * for each answer, in the person's voice ("I mean the next 25 years."), exactly one per answer and in the same order; `about_place`, on
 * the one question that asks where (the page puts the site's country first among its answers). Both are absent from a version 1 reply.
 */
export const ClarifyQuestionSchema = z.object({
  text: ClarifyTextSchema,
  answers: z.array(ClarifyAnswerSchema).min(WEB_CONTRACT_LIMITS.clarifyAnswersMin).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax),
  sentences: z.array(ClarifyTextSchema).min(WEB_CONTRACT_LIMITS.clarifyAnswersMin).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax).optional(),
  about_place: z.literal(true).optional()
}).strict().refine((question) => question.sentences === undefined || question.sentences.length === question.answers.length,
  { message: "one sentence per answer", path: ["sentences"] });
export type ClarifyQuestion = z.infer<typeof ClarifyQuestionSchema>;

export const ClarifyRestatementPartSchema = z.union([
  z.object({ text: z.string().min(1).max(WEB_CONTRACT_LIMITS.clarifyRestatementTextMaxChars) }).strict(),
  z.object({
    about: z.union([z.number().int().min(0).max(WEB_CONTRACT_LIMITS.clarifyQuestionsMax - 1), z.literal("purpose"), z.literal("cares")]),
    phrases: z.array(ClarifyTextSchema).min(WEB_CONTRACT_LIMITS.clarifyAnswersMin).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax),
    assumed: z.number().int().min(0).max(WEB_CONTRACT_LIMITS.clarifyAnswersMax - 1)
  }).strict()
]);
export type ClarifyRestatementPart = z.infer<typeof ClarifyRestatementPartSchema>;
/** A part of the sentence that stands for one question's answer. */
export type ClarifyRestatementSlot = Extract<ClarifyRestatementPart, { about: unknown }>;
export const ClarifyRestatementSchema = z.object({
  parts: z.array(ClarifyRestatementPartSchema).min(1).max(WEB_CONTRACT_LIMITS.clarifyRestatementPartsMax)
}).strict();
export type ClarifyRestatement = z.infer<typeof ClarifyRestatementSchema>;

/**
 * The questions for step 2. `AI`: up to three questions and the one about what the answer is for (absent only when the AI would not write it, even
 * asked twice). `NONE`: no AI read the question (it failed, it was too slow, the person's pool or limit is spent, or this deployment has no paid AI):
 * the page shows no questions, only the person's own-words boxes, and they carry on.
 * V4 start step, Task 76d (owner answer Q4): version 2's `cares`, the question "What do you care about most?" with 2 to 4 answers; the page
 * shows it last. It counts as a question of its own.
 * Design Document v2 (16b): `restatement`, the question said back in one sentence. Each of its answer parts names a question this reply
 * has, with one phrase per answer of that question and an assumed answer among them, and a question has at most one part. The page
 * shows the assumptions and, at Start, sends each one the person left unchanged as an answer marked `assumed` (`PurposeAnswerSchema`),
 * while the sentence is on screen; with the person's own words in its place it sends none. A reply without it is whole, and the page
 * then shows step 2 as it did before.
 */
export const AskClarifyResponseSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("AI"), questions: z.array(ClarifyQuestionSchema).max(WEB_CONTRACT_LIMITS.clarifyQuestionsMax), purpose: ClarifyQuestionSchema.optional(),
    cares: ClarifyQuestionSchema.optional(), restatement: ClarifyRestatementSchema.optional() }).strict()
    .refine((reply) => reply.questions.length > 0 || reply.purpose !== undefined || reply.cares !== undefined, { message: "at least one question" })
    .superRefine((reply, context) => {
      const seen = new Set<number | "purpose" | "cares">();
      (reply.restatement?.parts ?? []).forEach((part, at) => {
        if (!("about" in part)) return;
        const path = ["restatement", "parts", at];
        const question = part.about === "purpose" ? reply.purpose : part.about === "cares" ? reply.cares : reply.questions[part.about];
        if (question === undefined) {
          context.addIssue({ code: "custom", message: "a part names a question of this reply", path: [...path, "about"] });
          return;
        }
        if (seen.has(part.about)) context.addIssue({ code: "custom", message: "one part per question", path: [...path, "about"] });
        seen.add(part.about);
        if (part.phrases.length !== question.answers.length) context.addIssue({ code: "custom", message: "one phrase per answer", path: [...path, "phrases"] });
        if (part.assumed >= part.phrases.length) context.addIssue({ code: "custom", message: "the assumed answer is one of the answers", path: [...path, "assumed"] });
      });
    }),
  z.object({ source: z.literal("NONE") }).strict()
]);
export type AskClarifyResponse = z.infer<typeof AskClarifyResponseSchema>;

/* ---------------------------------------------------------------- packages/contract/src/saved-questions.ts */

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

/** The half the server signed at Next: the line the AIs read, the proof it passed its check, the lists and how the reading ended. */
export const SavedQuestionReadingSchema = z.object({
  read_line: z.string().min(1).max(S.boxMaxBytes).refine((line) => line.trim() !== "", { message: "the read line holds words" }),
  reading_level: AccountReadingLevelSchema,
  check: StartCheckSchema,
  /** The lists stream's check event: the question's language and the list writers' seats. */
  language: NamedLanguageSchema.optional(),
  seats: z.number().int().min(1).max(L.listsMax).optional(),
  /** Step 2's clarifying questions as they were shown, so Pick up shows them without a call. */
  clarify: AskClarifyResponseSchema.nullable(),
  menu: SignedStartMenuSchema.nullable(),
  /** The lists not merged into the menu yet. */
  late_lists: z.array(SignedStartListSchema).max(L.lateListsMax),
  end: z.enum(SAVED_QUESTION_ENDS),
  none_reason: z.enum(START_STEP_NONE_REASONS).optional()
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
  combined_written: z.array(PageCombinedWrittenSchema).optional()
}).passthrough();

export const SavedQuestionDocSchema = z.object({
  v: z.literal(1),
  reading: SavedQuestionReadingSchema,
  page: SavedQuestionPageSchema
}).strict();
/** The document as received: a parse is a check, never the stored value. */
export type SavedQuestionDoc = z.input<typeof SavedQuestionDocSchema>;

const UTF8 = new TextEncoder();
const utf8Bytes = (text: string): number => UTF8.encode(text).length;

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

/**
 * What a save screens for crisis words, once each: the box; the title and question of every path in the person's wording
 * and the question of every chip in their own words, on the list, under "+ N more" and in every Undo step; every answer
 * they typed ("Other…"); and (Task 76m) each of their own chips among the members of the combined words kept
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

/* ---------------------------------------------------------------- apps/api/src/data-export/snapshot.ts (collectQuestionsNotStarted: one question, opened) */

export function exportedQuestion(text: string, { created_at, updated_at }: Readonly<{ created_at: string; updated_at: string }>): Record<string, unknown> {
  const doc = SavedQuestionDocSchema.parse(JSON.parse(text));
  const { reading, page } = doc;
  const titled = (paths: readonly Readonly<{ title: string; question: string }>[]) => paths.map(({ title, question }) => ({ title, question }));
  return {
    question: page.box.text, read_question: reading.read_line,
    answers: page.sent_goal.answers.map(({ question, answer }) => ({ question, answer })),
    paths: titled(page.plan.paths), other_suggestions: titled(page.plan.more), own_words: [...savedQuestionOwnWords(doc)],
    how_wide: page.width, mode: page.mode, carry_on_to_report: page.carry_on, created_at, saved_at: updated_at
  };
}

/* ---------------------------------------------------------------- apps/ui/lib/v4/startKept.ts */

export type V4StartEnd = "READY" | "NONE" | "LEFT_EARLY";

export type V4StartWritten = Readonly<{ members: string; title: string; question: string; combineRef: string }>;

export type V4StartKept = Readonly<{
  v: 1;
  readLine: string;
  box: QuestionBox;
  sentGoal: V4Goal;
  clarify: AskClarifyResponse | null;
  check: Readonly<{ ref: string; original_question_line?: string }>;
  menu: SignedStartMenu | null;
  lists: readonly SignedStartList[];
  lateLists: readonly SignedStartList[];
  end: V4StartEnd;
  noneReason?: StartStepNoneReason;
  plan: PathPlan;
  width: number;
  mode: DigMode;
  carryOn: boolean;
  written?: readonly V4StartWritten[];
}>;

const ENDS: ReadonlySet<unknown> = new Set<V4StartEnd>(["READY", "NONE", "LEFT_EARLY"]);
const NONE_REASONS: ReadonlySet<unknown> = new Set<string>(START_STEP_NONE_REASONS);
const MODES: ReadonlySet<unknown> = new Set<DigMode>(["quick", "thorough"]);

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : null;
}

function words(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function arrays(held: Readonly<Record<string, unknown>> | null, ...keys: readonly string[]): boolean {
  return held !== null && keys.every((key) => Array.isArray(held[key]));
}

/**
 * A kept step 2 the page can read, else null: another `v`, a missing member or a member of the wrong kind (the page then
 * behaves as Task 76c says: step 1 with the words). A list that is READY holds its menu. The members' insides (the menu, the
 * lists, the plan's paths) are the page's and the server's own shapes, checked again by the server at Start.
 */
export function startKeptOf(value: unknown): V4StartKept | null {
  const kept = recordOf(value);
  if (kept === null || kept.v !== 1 || !words(kept.readLine)) return null;
  const box = recordOf(kept.box);
  if (box === null || typeof box.text !== "string" || !Array.isArray(box.placed) || !arrays(recordOf(kept.sentGoal), "answers")) return null;
  const clarify = recordOf(kept.clarify);
  if (kept.clarify !== null && (clarify === null || (clarify.source !== "AI" && clarify.source !== "NONE"))) return null;
  const check = recordOf(kept.check);
  if (check === null || !words(check.ref) || (check.original_question_line !== undefined && !words(check.original_question_line))) return null;
  const menu = recordOf(kept.menu);
  if (kept.menu !== null && (menu === null || recordOf(menu.menu) === null)) return null;
  if (!Array.isArray(kept.lists) || !Array.isArray(kept.lateLists) || !ENDS.has(kept.end)) return null;
  if (kept.end === "READY" && kept.menu === null) return null;
  if (kept.noneReason !== undefined && !NONE_REASONS.has(kept.noneReason)) return null;
  const plan = recordOf(kept.plan);
  if (!arrays(plan, "paths", "more", "undo", "selected") || typeof plan?.width !== "number") return null;
  if (typeof kept.width !== "number" || !Number.isSafeInteger(kept.width) || kept.width < 1) return null;
  if (!MODES.has(kept.mode) || typeof kept.carryOn !== "boolean") return null;
  if (kept.written !== undefined && (!Array.isArray(kept.written) || !kept.written.every(writtenWords))) return null;
  return value as V4StartKept;
}

/** Task 76m: one entry of the AI's combined words, every member a text. */
function writtenWords(value: unknown): boolean {
  const written = recordOf(value);
  return written !== null && typeof written.members === "string" && typeof written.title === "string"
    && typeof written.question === "string" && typeof written.combineRef === "string";
}

/* ---------------------------------------------------------------- apps/ui/lib/v4/savedQuestion.ts */

export function keptOfSaved(doc: SavedQuestionDoc): V4StartKept | null {
  const held = recordOf(doc);
  if (held === null || held.v !== 1) return null;
  const reading = recordOf(held.reading);
  const page = recordOf(held.page);
  const goal = recordOf(page?.sent_goal);
  if (reading === null || page === null || goal === null) return null;
  const combined = page.combined_written;
  const written = Array.isArray(combined) ? combined.map((one: unknown) => {
    const entry = recordOf(one);
    return { members: entry?.members, title: entry?.title, question: entry?.question, combineRef: entry?.combine_ref };
  }) : undefined;
  return startKeptOf({
    v: 1,
    readLine: reading.read_line,
    box: page.box,
    sentGoal: { answers: goal.answers, matters: typeof goal.matters === "string" ? goal.matters : "" },
    clarify: reading.clarify,
    check: reading.check,
    menu: reading.menu,
    lists: [],
    lateLists: reading.late_lists,
    end: reading.end,
    ...(reading.none_reason === undefined ? {} : { noneReason: reading.none_reason }),
    plan: page.plan,
    width: page.width,
    mode: page.mode,
    carryOn: page.carry_on,
    ...(written === undefined ? {} : { written })
  });
}
