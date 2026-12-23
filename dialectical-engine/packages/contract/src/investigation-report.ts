import { z } from "zod";
import { PathIdSchema } from "./start-paths.js";
import { StoryFateSchema } from "./story.js";
import { TrustMarkSchema, TrustWordSchema, WEB_CONTRACT_LIMITS } from "./web.js";
import { PublicRefusalReasonSchema } from "./refusal-reason.js";
import { CorrectedEndGameSchema, EndGameSchema } from "./end-game.js";
import { DebateResultSchema } from "./result.js";

/**
 * THE FINAL REPORT OVER AN INVESTIGATION (plan 2026-10-30 task W5-1; design W0-1 with the owner's answers F1-F14, the
 * dig-model revision's section 4 and draft 5.6, approved; the money rule of 31 Oct). "Write my report" closes the
 * investigation (a debate and all its digs), numbers its next report version, and the runner writes over the whole of
 * it: the answer (Claude Haiku), its check (GLM), the story in the investigation's sections (Haiku), its check (GLM).
 * The PDF is made from a stored version by code. Reopening and closing again writes a new version; every earlier one
 * stays readable, and the newest finished one is current (owner Q5). The current version's answer is what the map's top
 * shows (owner Q-D11), with the first debate's answer one click away.
 *
 * What these shapes hold, and what they never do:
 *  - the report's own texts (its answer's segments, its story's parts) and the sources it rests on, each with the quote
 *    people see (at most 120 characters, cut at a word edge) and reader 1's line about the page (owner F9);
 *  - never an engine number, a score, a lineage, a round count or a failure code;
 *  - a version still being written may be waiting for the digs still running and their rewrites (owner F7 A): the page
 *    then says so (`waiting_for_digs`, how many);
 *  - a shortened dossier is disclosed with the approved line (owner F13), `shortened: true`;
 *  - from R22 on (decision 17, the PDF), each version also keeps the tree of paths as they stood when it was written, and
 *    each source its address, so a finished report stays as written whatever is erased later (decision 16). Both are
 *    optional: a version written before them has neither;
 *  - from R22's fuller PDF on (decision 27), each path also keeps its points with their trust words, and a dig's first path what
 *    was dug, the person's own words beside their verdict, and what the dig changed, all of it what the AIs already wrote, so the PDF
 *    reads at the time of the version. All optional. The API serves them only on the current version (the PDF prints only that one);
 *  - V4 start step, Task 55b (the owner's request for report-f4): on a path debate each first-level path also keeps its path id and its
 *    trust word, and a path with the person's own words keeps those words with the verdict on them (its answer so far's, or the newest
 *    dig's of that path), so the report page can show "Your point of view" for any version. Optional, last, on level 0 only.
 *
 * It imports only zod and the modules beside it that never import ./index.js (start-paths.js for the path id), for the module-cycle
 * reason web.ts gives.
 */
export const INVESTIGATION_REPORT_LIMITS = Object.freeze({
  /** R4's answer form: at most two segments (the answer, then what evidence would decide it). */
  answerSegmentsMax: 2,
  /** Runaway guards (about 5-10 times what the AIs are asked for), as STORY_RUNAWAY_LIMITS are. */
  segmentMaxChars: 12_000,
  partMaxChars: 8_000,
  stillOpenMax: 12,
  sourcesMax: 1_000,
  /** The paths of the whole tree: at most 8 for the first debate and for each dig. */
  pathsMax: 8 * (1 + WEB_CONTRACT_LIMITS.investigationDigsMax),
  /** A dig reaches at most level 10. */
  pathLevelMax: 10,
  /** Runaway guards on what a path keeps for the PDF. */
  pathPointsMax: 200,
  pathChangedMax: 40,
  digPicksMax: 40,
  /** V4 start step, Task 55b: a path's own words kept with a version (the plan's bound; the owner's "Four per path" card, Task 92c, may move it). */
  pathOwnWordsMax: 4,
  versionsMax: WEB_CONTRACT_LIMITS.reportVersionsMax,
  digsMax: WEB_CONTRACT_LIMITS.investigationDigsMax
});

const Part = z.string().trim().min(1).max(INVESTIGATION_REPORT_LIMITS.partMaxChars);

/** The report's answer over the whole investigation: one or two plain segments (R4's form, never a heading or a label). */
export const InvestigationReportAnswerSchema = z.object({
  segments: z.array(z.string().trim().min(1).max(INVESTIGATION_REPORT_LIMITS.segmentMaxChars))
    .min(1).max(INVESTIGATION_REPORT_LIMITS.answerSegmentsMax)
}).strict();
export type InvestigationReportAnswer = z.infer<typeof InvestigationReportAnswerSchema>;

/**
 * The report's story in the investigation's sections (W0-1 §2.6, approved): "The answer" (`short_answer`), "What would
 * change it", "How the investigation went" (one paragraph per follow-up debate that mattered, in map order, each naming
 * its dig), "What is still open". "Sources" is the version's `sources`, listed by code.
 */
export const InvestigationReportStorySchema = z.object({
  short_answer: Part,
  what_would_change: Part,
  how_it_went: z.array(z.object({ dig_run_id: z.uuid(), paragraph: Part }).strict()).max(INVESTIGATION_REPORT_LIMITS.digsMax),
  still_open: z.array(Part).max(INVESTIGATION_REPORT_LIMITS.stillOpenMax)
}).strict().superRefine((story, context) => {
  if (new Set(story.how_it_went.map((entry) => entry.dig_run_id.toLowerCase())).size !== story.how_it_went.length) {
    context.addIssue({ code: "custom", message: "each dig has at most one paragraph" });
  }
});
export type InvestigationReportStory = z.infer<typeof InvestigationReportStorySchema>;

/** One source the report rests on: the page, the quote people see (at most 120 characters) and reader 1's line. */
export const InvestigationReportSourceSchema = z.object({
  site: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.siteMaxChars),
  title: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.titleMaxChars).nullable(),
  quote: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.quoteMaxChars),
  line: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.explanationMaxChars).nullable(),
  /** The page's address; a version written before R22 has none. */
  link: z.url({ protocol: /^https?$/u }).max(WEB_CONTRACT_LIMITS.linkMaxChars).nullable().optional()
}).strict();
export type InvestigationReportSource = z.infer<typeof InvestigationReportSourceSchema>;

/**
 * One path as the version was written over it: its latest line and what became of it (null: a dig whose rewrite failed left no
 * word on it). Level 0: the first debate's; k: a dig's at level k.
 */
export const InvestigationReportPathSchema = z.object({
  line: Part,
  summary: Part.nullable(),
  fate: StoryFateSchema.nullable(),
  level: z.number().int().min(0).max(INVESTIGATION_REPORT_LIMITS.pathLevelMax),
  /**
   * Every point argued on the path; `sources` are places in the version's `sources`. `mark`: on a point with no trust word that an AI of
   * its writer's own company agreed with (`TRUST_MARKS`); absent on every other point.
   */
  points: z.array(z.object({
    text: Part,
    trust: TrustWordSchema.nullable(),
    side: z.enum(["for", "against"]).nullable(),
    sources: z.array(z.number().int().min(0).max(INVESTIGATION_REPORT_LIMITS.sourcesMax)).max(40),
    mark: TrustMarkSchema.optional()
  }).strict().refine((point) => point.mark === undefined || point.trust === null, { message: "a grey mark is on a point with no trust word" })).max(INVESTIGATION_REPORT_LIMITS.pathPointsMax).optional(),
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
export type InvestigationReportPath = z.infer<typeof InvestigationReportPathSchema>;

/**
 * THE REPORT'S GRAPHICS (design 2026-12-17). The kinds, sorted by what the reader is asking. `entries`: how many; `heads`: how many
 * headings (the two columns' names, or the options of a table; null: none); `figures`: how many numbers each entry's figure states;
 * `result`: whether the graphic must also say the overall result in words.
 */
export const REPORT_GRAPHIC_GROUPS = Object.freeze(["HOW_MUCH", "HOW_IT_CHANGED", "WHICH_ONE", "IT_DEPENDS", "WHAT_TO_DO", "WHAT_IS_KNOWN", "WHY_AND_NEXT"] as const);
export type ReportGraphicGroup = typeof REPORT_GRAPHIC_GROUPS[number];
type GraphicRule = Readonly<{ group: ReportGraphicGroup; entries: readonly [number, number]; heads: readonly [number, number] | null;
  figures: "ONE" | "RANGE" | "SHARE" | "PAIR" | null; result: boolean }>;
export const REPORT_GRAPHIC_KINDS = Object.freeze({
  key_number: { group: "HOW_MUCH", entries: [1, 1], heads: null, figures: "ONE", result: false },
  bars: { group: "HOW_MUCH", entries: [2, 6], heads: null, figures: "ONE", result: false },
  range: { group: "HOW_MUCH", entries: [1, 5], heads: null, figures: "RANGE", result: false },
  people: { group: "HOW_MUCH", entries: [1, 2], heads: null, figures: "SHARE", result: false },
  parts: { group: "HOW_MUCH", entries: [2, 5], heads: null, figures: "ONE", result: false },
  trend: { group: "HOW_IT_CHANGED", entries: [3, 8], heads: null, figures: "ONE", result: false },
  change: { group: "HOW_IT_CHANGED", entries: [1, 3], heads: [2, 2], figures: "PAIR", result: false },
  options: { group: "WHICH_ONE", entries: [2, 5], heads: [2, 4], figures: null, result: true },
  ranking: { group: "WHICH_ONE", entries: [3, 6], heads: null, figures: null, result: true },
  two_sides: { group: "WHICH_ONE", entries: [2, 6], heads: [2, 2], figures: null, result: true },
  fork: { group: "IT_DEPENDS", entries: [2, 4], heads: null, figures: null, result: false },
  steps: { group: "WHAT_TO_DO", entries: [3, 6], heads: null, figures: null, result: false },
  checklist: { group: "WHAT_TO_DO", entries: [3, 6], heads: null, figures: null, result: false },
  timeline: { group: "WHAT_TO_DO", entries: [3, 6], heads: null, figures: null, result: false },
  known: { group: "WHAT_IS_KNOWN", entries: [2, 6], heads: [2, 2], figures: null, result: false },
  claims: { group: "WHAT_IS_KNOWN", entries: [1, 5], heads: null, figures: null, result: true },
  causes: { group: "WHY_AND_NEXT", entries: [2, 5], heads: null, figures: null, result: true },
  chain: { group: "WHY_AND_NEXT", entries: [3, 5], heads: null, figures: null, result: false },
  outlook: { group: "WHY_AND_NEXT", entries: [2, 6], heads: [2, 2], figures: null, result: false }
} as const satisfies Record<string, GraphicRule>);
export type ReportGraphicKind = keyof typeof REPORT_GRAPHIC_KINDS;
export const REPORT_GRAPHIC_KIND_NAMES = Object.freeze(Object.keys(REPORT_GRAPHIC_KINDS)) as unknown as readonly [ReportGraphicKind, ...ReportGraphicKind[]];
/** The kinds whose entries stand in one of two columns (`side` 1 or 2). */
export const REPORT_GRAPHIC_COLUMN_KINDS: ReadonlySet<ReportGraphicKind> = new Set(["two_sides", "known", "outlook"]);

/** The longest text of each part, in characters: what fits the drawing in the languages with the longest words. */
export const REPORT_GRAPHIC_LIMITS = Object.freeze({ graphicsMax: 2, title: 130, measure: 160, head: 48, name: 80, text: 170, cell: 80, number: 44, result: 220, caution: 260 });

const graphicText = (max: number) => z.string().trim().min(1).max(max);
/** One entry: a bar, a step, a case, a row. Its numbers are read by code from the figure the text states, never given by an AI. */
export const ReportGraphicEntrySchema = z.object({
  name: graphicText(REPORT_GRAPHIC_LIMITS.name),
  text: graphicText(REPORT_GRAPHIC_LIMITS.text).optional(),
  /** The figure as it is printed ("≈25%"), and for a before-and-after pair the second one. */
  number: graphicText(REPORT_GRAPHIC_LIMITS.number).optional(),
  number_to: graphicText(REPORT_GRAPHIC_LIMITS.number).optional(),
  value: z.number().finite().optional(),
  /** The high end of a range, the "after" of a pair, or the "out of" of a share. */
  value_to: z.number().finite().optional(),
  /** The column (1 or 2); for a claim 1 holds, 2 holds in part, 3 does not hold. */
  side: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  /** A table row's cells, one per option; null: the text does not say. */
  cells: z.array(graphicText(REPORT_GRAPHIC_LIMITS.cell).nullable()).min(2).max(4).optional()
}).strict();
export type ReportGraphicEntry = z.infer<typeof ReportGraphicEntrySchema>;

export const ReportGraphicSchema = z.object({
  kind: z.enum(REPORT_GRAPHIC_KIND_NAMES),
  title: graphicText(REPORT_GRAPHIC_LIMITS.title),
  measure: graphicText(REPORT_GRAPHIC_LIMITS.measure).optional(),
  heads: z.array(graphicText(REPORT_GRAPHIC_LIMITS.head)).min(2).max(4).optional(),
  entries: z.array(ReportGraphicEntrySchema).min(1).max(8),
  result: graphicText(REPORT_GRAPHIC_LIMITS.result).optional(),
  caution: graphicText(REPORT_GRAPHIC_LIMITS.caution).optional()
}).strict().superRefine((graphic, context) => {
  const rule: GraphicRule = REPORT_GRAPHIC_KINDS[graphic.kind];
  const refuse = (message: string) => context.addIssue({ code: "custom", message });
  if (graphic.entries.length < rule.entries[0] || graphic.entries.length > rule.entries[1]) refuse("entries");
  const heads = graphic.heads?.length ?? 0;
  if (rule.heads === null ? heads !== 0 : heads < rule.heads[0] || heads > rule.heads[1]) refuse("heads");
  if (rule.result && graphic.result === undefined) refuse("result");
  if (rule.figures !== null && graphic.entries.some((entry) => entry.number === undefined || entry.value === undefined
    || (rule.figures !== "ONE" && entry.value_to === undefined) || (rule.figures === "PAIR" && entry.number_to === undefined))) refuse("figures");
  if (graphic.kind === "options" && graphic.entries.some((entry) => entry.cells?.length !== heads)) refuse("cells");
  if (REPORT_GRAPHIC_COLUMN_KINDS.has(graphic.kind) && ([1, 2] as const).some((side) => !graphic.entries.some((entry) => entry.side === side))) refuse("sides");
  if (graphic.kind === "claims" && graphic.entries.some((entry) => entry.side === undefined)) refuse("sides");
});
export type ReportGraphic = z.infer<typeof ReportGraphicSchema>;
export const ReportGraphicsSchema = z.array(ReportGraphicSchema).min(1).max(REPORT_GRAPHIC_LIMITS.graphicsMax);

const VersionBase = {
  report_version: z.number().int().positive(),
  closed_at: z.iso.datetime()
};

/** A finished version: the answer, the story (null: it could not be written, the page shows the N14 line), the sources. */
function finishedVersion<S extends "READY" | "READY_WITH_RESERVATION">(state: S) {
  return z.object({
    ...VersionBase,
    state: z.literal(state),
    written_at: z.iso.datetime(),
    answer: InvestigationReportAnswerSchema,
    story: InvestigationReportStorySchema.nullable(),
    sources: z.array(InvestigationReportSourceSchema).max(INVESTIGATION_REPORT_LIMITS.sourcesMax),
    /** The tree of paths as it stood (decision 17); a version written before R22 has none. */
    paths: z.array(InvestigationReportPathSchema).max(INVESTIGATION_REPORT_LIMITS.pathsMax).optional(),
    /** The dossier was shortened (ladder steps 2-5): the approved F13 line is shown. */
    shortened: z.boolean(),
    /**
     * Migration 0259: the story was served with no check, because the second AI that checks it could never be asked (our own size line
     * kept the call from being sent): the page and the PDF say "A second AI could not check this summary." Only with a story. Absent: the
     * story was checked, or there is none, or the server is older than it.
     */
    story_not_checked: z.literal(true).optional(),
    /**
     * Migration 0260: the answer was served with no check, its checker never asked (then the state is READY_WITH_RESERVATION): the page and
     * the PDF say "A second AI could not check this answer." in place of the reservation line. Absent: checked, or an older server.
     */
    answer_not_checked: z.literal(true).optional(),
    /** The graphics the PDF draws (design 2026-12-17), served on the current version only. Absent: none was drawn, or an older server. */
    graphics: ReportGraphicsSchema.optional(),
    /**
     * The end game (./end-game.ts) the report opens with; on a public debate the page's own, as corrected once staff corrected its text (a
     * private report never has a corrected one). Absent: none, or an older server.
     */
    end_game: z.union([EndGameSchema, CorrectedEndGameSchema]).optional(),
    /**
     * This version has no end game to say it (it was told of none, or its own cannot be read), and the page still says that the answer is no
     * professional advice. Worked out at the read, never stored; never beside `end_game`, whose own `harm` says it. Absent: nothing to say, or
     * an older server.
     */
    advice_line: z.literal(true).optional(),
    /** Intent first, part 3a (./result.ts): the result the report's answer was told of, printed above it. Absent: none, or an older server. */
    result: DebateResultSchema.optional()
  }).strict();
}

/**
 * One report version. WRITING: the runner is writing it, or waiting for `waiting_for_digs` digs still running (or still
 * rewriting their paths) before it starts (F7 A). FAILED: no answer could be written; the person may write it again
 * (a new version). READY / READY_WITH_RESERVATION: written and checked (the last round may leave a reservation).
 */
/**
 * Late, not lost (migration 0242): a version whose writers all failed on our side. RETRYING (on a WRITING version): the site is
 * trying it again by itself, for up to a day. WITH_THE_TEAM (on a FAILED version): a day of tries is over and the team was told;
 * the person may still write it again. Absent: the version is not late. Optional, so a server older than it still parses.
 */
export const InvestigationReportLateSchema = z.enum(["RETRYING", "WITH_THE_TEAM"]);
export type InvestigationReportLate = z.infer<typeof InvestigationReportLateSchema>;

export const InvestigationReportVersionSchema = z.discriminatedUnion("state", [
  z.object({ ...VersionBase, state: z.literal("WRITING"), waiting_for_digs: z.number().int().min(0).max(INVESTIGATION_REPORT_LIMITS.digsMax),
    late: z.literal("RETRYING").optional() }).strict(),
  /**
   * `refusal` (migration 0206): a report on a public debate the person pressed for, which the page's check kept off the page, and why (absent
   * when its codes are not known). Only on the presser's own read.
   */
  z.object({ ...VersionBase, state: z.literal("FAILED"), written_at: z.iso.datetime(), kept_off: z.literal(true).optional(),
    refusal: PublicRefusalReasonSchema.optional(), late: z.literal("WITH_THE_TEAM").optional() }).strict(),
  finishedVersion("READY"),
  finishedVersion("READY_WITH_RESERVATION")
]);
export type InvestigationReportVersion = z.infer<typeof InvestigationReportVersionSchema>;

/**
 * GET /v1/runs/{id}/investigation: the investigation the debate is in, its versions oldest first (1, 2, 3…; only the
 * newest may still be WRITING), and `current`, the newest finished version's number (null before any). A debate in no
 * investigation answers OPEN with no versions and no id.
 */
export const InvestigationReportsSchema = z.object({
  investigation_id: z.uuid().nullable(),
  root_run_id: z.uuid(),
  state: z.enum(["OPEN", "CLOSED"]),
  digs: z.number().int().min(0).max(INVESTIGATION_REPORT_LIMITS.digsMax),
  versions: z.array(InvestigationReportVersionSchema).max(INVESTIGATION_REPORT_LIMITS.versionsMax),
  current: z.number().int().positive().nullable(),
  /**
   * V4 start step, Task 56b (item public-f25; owner answer Q20 B: only a debate's very first report uses the kept reserve): on the
   * owner's read only, whether their next "Write my report" would be the debate's first report (none written or being written, theirs
   * or a visitor's), which goes ahead while new starts wait for the reset. A yes or no only; absent where the API reads no counts.
   */
  first_closing_left: z.boolean().optional(),
  /**
   * The debate is public: "Write my report" writes the report on its public page, and `versions` ends with the reports that page shows
   * (whoever wrote them), numbered on after any written before it went public, then the one being written there. A public debate never
   * closes, so under a finished version the page offers "Update my report" (a new report) instead of "Keep digging". Absent: a private debate.
   */
  public_debate: z.literal(true).optional()
}).strict().superRefine((read, context) => {
  if (read.versions.some((version, at) => version.report_version !== at + 1)) {
    context.addIssue({ code: "custom", message: "report versions are 1, 2, 3… in order" });
  }
  if (read.versions.slice(0, -1).some((version) => version.state === "WRITING")) {
    context.addIssue({ code: "custom", message: "only the newest version may still be writing" });
  }
  const finished = read.versions.filter((version) => version.state === "READY" || version.state === "READY_WITH_RESERVATION");
  if (read.current !== (finished.at(-1)?.report_version ?? null)) {
    context.addIssue({ code: "custom", message: "the current version is the newest finished one" });
  }
  if (read.investigation_id === null && (read.versions.length > 0 || read.state !== "OPEN")) {
    context.addIssue({ code: "custom", message: "a debate in no investigation has no versions and is open" });
  }
});
export type InvestigationReports = z.infer<typeof InvestigationReportsSchema>;

/** 202 of "Write my report" (POST /v1/runs/{id}/report, body InvestigationCloseRequestSchema): the version now writing. */
export const InvestigationReportAcceptedSchema = z.object({
  state: z.literal("WRITING"),
  report_version: z.number().int().positive(),
  waiting_for_digs: z.number().int().min(0).max(INVESTIGATION_REPORT_LIMITS.digsMax),
  /** The press asked for the report by email and the wish is kept with this version: it is mailed once it is ready. */
  email_report: z.literal(true).optional()
}).strict();
export type InvestigationReportAccepted = z.infer<typeof InvestigationReportAcceptedSchema>;

/** POST /v1/runs/{id}/reopen: nothing but the request. A dig on a closed investigation reopens it too (owner Q2, Q5). */
export const InvestigationReopenRequestSchema = z.object({}).strict();
export const InvestigationReopenedSchema = z.object({ state: z.literal("OPEN") }).strict();
export type InvestigationReopened = z.infer<typeof InvestigationReopenedSchema>;

/** 409 of a reopen (or another "Write my report") while the newest version is still being written: nothing changed. */
export const INVESTIGATION_REPORT_WRITING = "INVESTIGATION_REPORT_WRITING" as const;
export const InvestigationReportWritingSchema = z.object({
  error: z.literal(INVESTIGATION_REPORT_WRITING),
  message: z.literal(INVESTIGATION_REPORT_WRITING),
  report_version: z.number().int().positive()
}).strict();
export type InvestigationReportWriting = z.infer<typeof InvestigationReportWritingSchema>;

/**
 * Decisions 13 and 16: a report on a public debate as its page shows it. `writer`: a pseudonym, only a reference, or null once the name went ("a contributor"). Every string is in the HS-S02
 * lists (apps/api/src/publication-check/material.ts). A story's `dig_run_id` here is the contribution's public reference, never a run id.
 */
export const PublicReportVersionSchema = z.object({
  report_version: z.number().int().min(1),
  written_at: z.iso.datetime(),
  writer: z.string().trim().min(1).nullable(),
  answer: InvestigationReportAnswerSchema,
  story: InvestigationReportStorySchema.nullable(),
  sources: z.array(InvestigationReportSourceSchema).max(INVESTIGATION_REPORT_LIMITS.sourcesMax),
  paths: z.array(InvestigationReportPathSchema).max(INVESTIGATION_REPORT_LIMITS.pathsMax).optional(),
  shortened: z.boolean(),
  /**
   * Whether the last check left a reservation, as the report was written (READY_WITH_RESERVATION: the page and the PDF say so). Optional and
   * last: the page's stored copy of a report never carries it, since the release before parses that copy strictly, so a report served from
   * it carries none and its reader says nothing of a reservation.
   */
  state: z.enum(["READY", "READY_WITH_RESERVATION"]).optional(),
  /**
   * Whether the debate the report was written over rests on any page looked up on the web (false: "Not checked on the web."). Optional and
   * last: the page's stored copy never carries it, and the API works it out from the report's sources when it reads the copy; a reader
   * given a report without it works it out from the page's own counts.
   */
  web_checked: z.boolean().optional(),
  /**
   * Migration 0259: the report's story was served with no check (its checker could never be asked). Optional and last, as `state`: the
   * page's stored copy never carries it, since the release before parses that copy strictly; the API reads it beside the copy, from the
   * runner's row, when it reads the page. Only with a story.
   */
  story_not_checked: z.literal(true).optional(),
  /** Migration 0260: the report's answer was served with no check, read beside the copy as `story_not_checked`. */
  answer_not_checked: z.literal(true).optional(),
  /** The end game (./end-game.ts) the report opens with, the page's own at each read, as corrected once staff corrected its text. */
  end_game: z.union([EndGameSchema, CorrectedEndGameSchema]).optional(),
  /** The page's own line at each read, where it has no end game to say that the answer is no professional advice. Never in a stored copy. */
  advice_line: z.literal(true).optional(),
  /** Intent first, part 3a (./result.ts): the result the report's answer was told of. Optional and last: a copy without it shows none. */
  result: DebateResultSchema.optional()
}).strict();
export type PublicReportVersion = z.infer<typeof PublicReportVersionSchema>;
