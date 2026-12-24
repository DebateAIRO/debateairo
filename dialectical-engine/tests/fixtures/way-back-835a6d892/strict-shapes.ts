// tests/fixtures/way-back-835a6d892/strict-shapes.ts
// THE WAY BACK for the intent-first release (final review C1, C-I1, B-I1): the strict shapes of the release it replaces, dev at
// 835a6d892, for every row a result debate writes that this release must leave readable to it. Each shape is copied with
// `git show 835a6d892:./<path>` from the file named above it, its body unchanged; only its imports point at the packages, for the shapes
// it shares with this release unchanged, each of which tests/unit/way-back-end-game.test.ts pins to its digest. Made-up data only.
// Update this file, and the pins, when the release that must stay a way back changes. Completion round: the release being replaced is
// dev at 18864f597 (origin/dev), not fca75cd4f; every file copied here is the same at both (`git diff fca75cd4f 18864f597` touches none
// of them, and none of the pinned shapes), so only the name changed. Integration step 3 (the one-company work joined): the release being
// replaced is dev at 835a6d892. Of the files copied here only packages/register/src/debate-shape-v2.ts changed since 18864f597, and in the
// copied part only the receipt's `graders`, which now takes 0 (a one-company debate's, whose whole receipt says `one_company`); the
// receipt's formula, its other members and `isShapeReceiptV2` are as before, so a result receipt is still no shape receipt there.
// Integration step 5 (dev at 57662029b joined): dev's report paths may hold a point's grey mark (`mark`), which 835a6d892 does not know, so
// its path shape is no longer shared: it is copied here, and its copy is pinned to the same digest.
import { z } from "zod";
import {
  AnswerLengthSchema, DepthModeSchema, DigResultFields, INVESTIGATION_REPORT_LIMITS, InvestigationReportAnswerSchema, InvestigationReportSourceSchema,
  InvestigationReportStorySchema, PathIdSchema, PathTextSchema, PointOfViewVerdictSchema, ScrutinySchema, StoryFateSchema, TrustWordSchema,
  type Answer, type AnswerStory, type StoryBody, type StoryFate
} from "@debateai/contract";
import { PATH_RESULT_LIMITS, START_PATH_AUTHORS, START_PATHS_SOURCES, START_STEP_LIMITS, pathIdOf } from "@debateai/kernel";
import { DEBATE_SHAPE_PLAN_KEYS } from "@debateai/register";
import { DIG_MODEL_LIMITS } from "@debateai/contract";

export const WAY_BACK_RELEASE = "835a6d892";

/* ---------------------------------------------------------------- packages/contract/src/path-outcome.ts */

export const PATH_OUTCOME_STATES = Object.freeze(["READY", "READY_WITH_RESERVATION", "FAILED"] as const);

export const PathOutcomeSchema = z.object({
  state: z.enum(PATH_OUTCOME_STATES),
  text: PathTextSchema.nullable(),
  what_changed: z.array(z.string().trim().min(1).max(DIG_MODEL_LIMITS.sentenceMaxChars)).max(PATH_RESULT_LIMITS.whatChangedMax),
  view: PointOfViewVerdictSchema.nullable(),
  trust: TrustWordSchema.nullable(),
  rests_on: z.array(z.string().min(1).max(160)).max(PATH_RESULT_LIMITS.restsOnMax)
}).strict().superRefine((outcome, context) => {
  if (outcome.state === "FAILED") {
    if (outcome.text !== null || outcome.what_changed.length > 0 || outcome.view !== null || outcome.trust !== null || outcome.rests_on.length > 0) {
      context.addIssue({ code: "custom", message: "a failed path has no text, no changes, no view, no trust word and no evidence" });
    }
  } else if (outcome.text === null) {
    context.addIssue({ code: "custom", path: ["text"], message: "a ready path has its text" });
  }
});

/* ---------------------------------------------------------------- packages/contract/src/branches.ts (the owner's Answer and the run read) */

export const ANSWER_BRANCH_LIMITS = Object.freeze({ pathsMax: 8,
  viewpointsMax: START_STEP_LIMITS.pathMembersMax,
  moreMax: 54, alsoRaisedMax: 40, alsoRaisedMaxChars: 400, titleMaxChars: 120, questionMaxChars: 1000, moreTitleMaxChars: 80,
  moreQuestionMaxChars: 240, nodeRefMaxChars: 160 });
export const BRANCH_STATES = Object.freeze(["LOOKING", "ARGUED", "FAILED"] as const);
export const MORE_ID_PATTERN = /^more-kp[0-5][0-9]$/u;

const B = ANSWER_BRANCH_LIMITS;
const words = (max: number) => z.string().trim().min(1).max(max);

export const AnswerBranchViewpointSchema = z.object({
  title: words(B.titleMaxChars).nullable(),
  question: words(B.questionMaxChars),
  own: z.boolean()
}).strict().superRefine((viewpoint, context) => {
  if (viewpoint.own && viewpoint.title !== null) context.addIssue({ code: "custom", path: ["title"], message: "the person's own words carry no title" });
});

export const AnswerBranchSchema = z.object({
  path_id: PathIdSchema,
  order: z.number().int().min(1).max(B.pathsMax),
  title: words(B.titleMaxChars),
  question: words(B.questionMaxChars),
  author: z.enum(START_PATH_AUTHORS),
  viewpoints: z.array(AnswerBranchViewpointSchema).max(B.viewpointsMax),
  state: z.enum(BRANCH_STATES),
  root_node_id: z.string().min(1).max(B.nodeRefMaxChars).nullable(),
  outcome: PathOutcomeSchema.nullable()
}).strict().superRefine((branch, context) => {
  if (branch.state === "LOOKING") {
    if (branch.outcome !== null) context.addIssue({ code: "custom", path: ["outcome"], message: "a path still being looked into has no outcome" });
    return;
  }
  const failed = branch.outcome?.state === "FAILED";
  if (branch.outcome === null || failed !== (branch.state === "FAILED")) {
    context.addIssue({ code: "custom", path: ["state"], message: "a path's state follows its outcome" });
  }
});

export const AnswerBranchMoreSchema = z.object({
  more_id: z.string().regex(MORE_ID_PATTERN),
  title: words(B.moreTitleMaxChars),
  question: words(B.moreQuestionMaxChars),
  is_new: z.boolean()
}).strict();

export const AnswerBranchesSchema = z.object({
  source: z.enum(START_PATHS_SOURCES),
  width: z.number().int().min(1).max(B.pathsMax),
  paths: z.array(AnswerBranchSchema).min(1).max(B.pathsMax),
  more: z.array(AnswerBranchMoreSchema).max(B.moreMax),
  also_raised: z.array(words(B.alsoRaisedMaxChars)).max(B.alsoRaisedMax),
  main_trust: TrustWordSchema.nullable(),
  carry_on_to_report: z.boolean()
}).strict().superRefine((branches, context) => {
  if (!branches.paths.every((branch, index) => branch.path_id === pathIdOf(index + 1) && branch.order === index + 1)) {
    context.addIssue({ code: "custom", path: ["paths"], message: "paths are numbered b1..bN in their order" });
  }
  const more = branches.more.map((item) => item.more_id);
  if (new Set(more).size !== more.length) context.addIssue({ code: "custom", path: ["more"], message: "each more item is listed once" });
});

/* ---------------------------------------------------------------- packages/contract/src/investigation-report.ts (a report's path) */

const Part = z.string().trim().min(1).max(INVESTIGATION_REPORT_LIMITS.partMaxChars);

export const InvestigationReportPathSchema = z.object({
  line: Part,
  summary: Part.nullable(),
  fate: StoryFateSchema.nullable(),
  level: z.number().int().min(0).max(INVESTIGATION_REPORT_LIMITS.pathLevelMax),
  /** Every point argued on the path; `sources` are places in the version's `sources`. */
  points: z.array(z.object({
    text: Part,
    trust: TrustWordSchema.nullable(),
    side: z.enum(["for", "against"]).nullable(),
    sources: z.array(z.number().int().min(0).max(INVESTIGATION_REPORT_LIMITS.sourcesMax)).max(40)
  }).strict()).max(INVESTIGATION_REPORT_LIMITS.pathPointsMax).optional(),
  /** On a dig's first path: what was dug, the person's own words and their verdict, what the dig changed. */
  dig: z.object({
    picks: z.array(Part).max(INVESTIGATION_REPORT_LIMITS.digPicksMax),
    own_words: z.array(Part).max(INVESTIGATION_REPORT_LIMITS.digPicksMax),
    view: z.object({ outcome: z.enum(["HELPED", "DID_NOT_HELP", "NOT_SETTLED"]), reason: Part }).strict().nullable(),
    changed: z.array(Part).max(INVESTIGATION_REPORT_LIMITS.pathChangedMax)
  }).strict().optional(),
  /** V4 start step, Task 55b, on a path debate's first-level path only: its path id (b<n>; a path dug from "+ N more" has none). */
  path_id: PathIdSchema.optional(),
  /** Its answer so far's trust word (null: none), on a path debate's first-level path only. */
  trust: TrustWordSchema.nullable().optional(),
  /** The person's own words on it, in order, with the verdict on them (null: none written yet), on a path debate's first-level path only. */
  own: z.object({
    own_words: z.array(Part).min(1).max(INVESTIGATION_REPORT_LIMITS.pathOwnWordsMax),
    view: z.object({ outcome: z.enum(["HELPED", "DID_NOT_HELP", "NOT_SETTLED"]), scope: z.enum(["PATH", "MAIN_QUESTION"]), reason: Part }).strict().nullable()
  }).strict().optional(),
  /**
   * V4 start step, Task 55f: on each path of a dig on the main question itself (not on one of its paths), and on each path of the digs
   * dug from it, so the page and the PDF place that dig, with the paths dug from it, under the question rather than under the last path.
   * Absent on every other path, a dig the walk did not reach among them, and on every version written before it.
   */
  under: z.literal("QUESTION").optional()
}).strict().superRefine((path, context) => {
  if (path.level !== 0 && (path.path_id !== undefined || path.trust !== undefined || path.own !== undefined)) {
    context.addIssue({ code: "custom", message: "a path's id, trust word and own words are kept on a first-level path only" });
  }
  if (path.level === 0 && path.under !== undefined) {
    context.addIssue({ code: "custom", message: "a first-level path is the first debate's own, never dug from the question" });
  }
});

/* ---------------------------------------------------------------- apps/api/src/investigation-report.ts (a private report's content) */

export const InvestigationReportContentSchema = z.object({
  v: z.literal(1),
  answer: InvestigationReportAnswerSchema,
  story: InvestigationReportStorySchema.nullable(),
  sources: z.array(InvestigationReportSourceSchema).max(INVESTIGATION_REPORT_LIMITS.sourcesMax),
  paths: z.array(InvestigationReportPathSchema).max(INVESTIGATION_REPORT_LIMITS.pathsMax).optional(),
  shortened: z.boolean(),
  graphics: z.unknown().optional()
}).strict();

/* ---------------------------------------------------------------- packages/register/src/debate-shape-v2.ts (the receipt the old runner claims) */

export const DEBATE_SHAPE_V2_FORMULA_VERSION = "DR-185-shape-v2" as const;

const share = (name: string) => {
  const error = `${name} must be a share from 0 to 1`;
  return z.number({ error }).min(0, { error }).max(1, { error });
};
export const debateShapeReceiptV2Schema = z.object({
  version: z.literal(2),
  plan: z.enum(DEBATE_SHAPE_PLAN_KEYS),
  depth_mode: DepthModeSchema,
  scrutiny: ScrutinySchema,
  answer_length: AnswerLengthSchema,
  paths: z.number().int().min(1).max(8),
  paths_source: z.enum(START_PATHS_SOURCES),
  run_list_writers: z.number().int().min(0).max(9),
  graders: z.number().int().min(0),
  points_per_path: z.number().int().min(1),
  deeper_top_points: z.number().int().min(1),
  gap_rounds: z.number().int().min(0),
  close_call_extra_graders: z.number().int().min(0),
  scrutiny_rounds_per_point: z.number().int().min(0),
  scrutiny_points_per_debate: z.number().int().min(0),
  scrutiny_leverage_min: share("scrutiny_leverage_min"),
  scrutiny_weak_below: share("scrutiny_weak_below"),
  answer_words: z.number().int().positive(),
  writer_bound: z.number().int().positive(),
  map_sites: z.number().int().min(0),
  nodes: z.number().int().min(1),
  path_outcome_sites: z.number().int().min(2),
  backup_sequences: z.literal(0),
  map_merge_bound: z.number().int().positive()
}).strict();

/** Whether a structural basis is a v2 shape receipt: its formula and a `shape` member its own schema accepts. */
export function isShapeReceiptV2(basis: Readonly<Record<string, unknown>>): boolean {
  return basis.formula_version === DEBATE_SHAPE_V2_FORMULA_VERSION && debateShapeReceiptV2Schema.safeParse(basis.shape).success;
}

/* ---------------------------------------------------------------- packages/contract/src/web.ts (a debate's purpose lines, completion round) */
// Its limits are its own numbers: purposeLineMaxChars 500, clarifyQuestionsMax 3, anglesMax 5 (WEB_CONTRACT_LIMITS at 18864f597 and at
// 835a6d892).

const PurposeLineSchema = z.string().trim().min(1).max(500);
export const PurposeAnswerSchema = z.object({ question: PurposeLineSchema, answer: PurposeLineSchema, cares: z.literal(true).optional(),
  assumed: z.literal(true).optional() }).strict()
  .refine((answer) => answer.assumed !== true || answer.cares !== true, { message: "an assumed answer is not a stated goal", path: ["cares"] });
export const PurposeLinesSchema = z.object({
  place: PurposeLineSchema.optional(),
  time: PurposeLineSchema.optional(),
  purpose: PurposeLineSchema.optional(),
  answers: z.array(PurposeAnswerSchema).min(1).max(3 + 2).optional(),
  matters: PurposeLineSchema.optional(),
  angles: z.array(PurposeLineSchema).min(1).max(5).optional()
}).strict().refine((lines) => lines.place !== undefined || lines.time !== undefined || lines.purpose !== undefined
  || lines.answers !== undefined || lines.matters !== undefined || lines.angles !== undefined,
{ message: "at least one line" });

/* ---------------------------------------------------------------- the answer's own text (the end game's way back, stage 1) */
// An end game reaches that release as text alone: the first answer's as `composed_text` (packages/contract/src/index.ts), one written again
// after a dig as a main-answer version's segments (packages/contract/src/web.ts).

export const ComposedSegmentSchema = z.object({
  segment_id: z.string().trim().min(1),
  text: z.string().trim().min(1),
  load_bearing: z.boolean(),
  served_number_refs: z.array(z.string().trim().min(1))
}).strict();

export const MainAnswerSegmentSchema = z.object({ text: z.string().trim().min(1).max(12_000) }).strict();
/** `segments` of its MainAnswerVersionSchema. */
export const MainAnswerSegmentsSchema = z.array(MainAnswerSegmentSchema).min(1).max(2);

/* ---------------------------------------------------------------- what its pages show of a first answer (Fix 1) */
// The story's shape (packages/contract/src/story.ts) is byte for byte this release's own.

/** apps/ui/lib/v4/mapModel.ts `readyBody`. */
function readyBody(story: AnswerStory | null): StoryBody | null {
  if (story === null || story.story === null) return null;
  return story.status === "READY" || story.status === "READY_WITH_RESERVATION" ? story.story : null;
}

/** apps/ui/lib/v4/mapModel.ts `composedText`. */
function composedText(answer: Pick<Answer, "composed_text">): string | null {
  const composed = answer.composed_text
    .map((segment) => segment.text.trim())
    .filter((text) => text.length > 0)
    .join("\n\n");
  return composed.length > 0 ? composed : null;
}

/**
 * The private page: the members of apps/ui/lib/v4/mapModel.ts `buildV4Map` that hold a first answer's words, and the lines of its paths
 * (`storySpecs`: a debate whose receipt it does not know has no `branches`). There the story's point numbers are also taken out of `sections`. */
export function privatePageWords(answer: Pick<Answer, "composed_text">, story: AnswerStory | null) {
  const body = readyBody(story);
  return {
    headline: body?.short.headline ?? null,
    summary: body?.short.summary ?? null,
    sections: body === null ? [] : body.long.sections.map((section) => section.paragraphs.map((paragraph) => paragraph.text)),
    paths: body === null ? [] : body.short.paths.map((storyPath) => storyPath.line),
    fallbackText: body === null ? composedText(answer) : null
  };
}

/** The public page: `composed`, `sections` ("Read the whole answer") and `fallbackText` of apps/ui/lib/v4/publicMap.ts. */
export function publicPageWords(debate: Readonly<{ answer: Readonly<{ summary_segments: readonly Readonly<{ text: string }>[] }> }>,
  story: Readonly<{ summary: string | null }> | undefined) {
  const composed = debate.answer.summary_segments.map((segment) => segment.text.trim()).filter((text) => text.length > 0).join("\n\n");
  return {
    sections: story === undefined || composed.length === 0 || composed === (story.summary ?? "").trim() ? []
      : [{ title: "", paragraphs: composed.split("\n\n") }],
    fallbackText: story === undefined && composed.length > 0 ? composed : null
  };
}

/** Its card's paragraphs of an answer written again after a dig: `Segments` in apps/ui/components/v4/V4AnswerCard.tsx. */
export const pageParagraphs = (segments: readonly string[]): readonly string[] =>
  segments.flatMap((segment) => segment.split(/\n\s*\n/u).map((one) => one.trim()).filter((one) => one.length > 0));

/* ---------------------------------------------------------------- a stored rewrite of a path, as that release reads it */
// Not strict: it takes the members it knows by name. `storedText`, `storedRestsOn` and `digResultOf` are copied from
// packages/serve/src/path-rewrites.ts (the page and the answer), `storedPathTextOf` from apps/runner/src/path-climb-sources.ts (the climb).

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
function digResultOf(value: unknown) {
  if (!isRecord(value)) return {};
  const result = DigResultFields.result.safeParse(value.result);
  const basis = DigResultFields.basis.safeParse(value.basis);
  const settled = DigResultFields.settled.safeParse(value.settled);
  const stillOpen = DigResultFields.still_open.safeParse(value.still_open);
  return Object.freeze({ ...(result.success && result.data !== undefined ? { result: result.data } : {}),
    ...(result.success && result.data !== undefined && basis.success && basis.data !== undefined ? { basis: basis.data } : {}),
    ...(settled.success && settled.data !== undefined ? { settled: settled.data } : {}),
    ...(stillOpen.success && stillOpen.data !== undefined ? { still_open: stillOpen.data } : {}) });
}
function storedRestsOn(value: Readonly<Record<string, unknown>>): readonly string[] | null {
  if (!("rests_on" in value) || value.rests_on === undefined) return [];
  const restsOn = value.rests_on;
  return Array.isArray(restsOn) && restsOn.every((id): id is string => typeof id === "string") ? restsOn : null;
}
export function storedText(value: unknown) {
  if (!isRecord(value) || !isRecord(value.text) || !Array.isArray(value.what_changed) || !Array.isArray(value.dig_paths)) return null;
  const restsOn = storedRestsOn(value);
  if (restsOn === null) return null;
  const { line, summary, fate } = value.text;
  if (typeof line !== "string" || typeof summary !== "string" || typeof fate !== "string") return null;
  if (!value.what_changed.every((sentence): sentence is string => typeof sentence === "string")) return null;
  if (!(value.view_reason === null || typeof value.view_reason === "string")) return null;
  const digPaths = value.dig_paths.flatMap((path: unknown) => isRecord(path) && typeof path.position_ref === "string"
    && typeof path.line === "string" && typeof path.fate === "string"
    ? [{ position_ref: path.position_ref, line: path.line, fate: path.fate }] : [null]);
  if (digPaths.some((path) => path === null)) return null;
  return { text: { line, summary, fate }, what_changed: value.what_changed, view_reason: value.view_reason,
    dig_paths: digPaths, rests_on: restsOn, result: digResultOf(value) };
}
export function storedPathTextOf(value: unknown): Readonly<{ line: string; summary: string; fate: StoryFate }> | null {
  if (!isRecord(value) || !isRecord(value.text)) return null;
  const fate = StoryFateSchema.safeParse(value.text.fate);
  return typeof value.text.line === "string" && typeof value.text.summary === "string" && fate.success
    ? Object.freeze({ line: value.text.line, summary: value.text.summary, fate: fate.data }) : null;
}
