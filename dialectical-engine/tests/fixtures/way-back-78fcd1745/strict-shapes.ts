// tests/fixtures/way-back-78fcd1745/strict-shapes.ts
// THE WAY BACK to release r49 (78fcd1745), the live one: the strict shapes it reads what this release stores with. Those that are the same at
// 835a6d892, a later state of the shared branch that was never live, are taken from that fixture; tests/unit/way-back-end-game.test.ts pins
// every one to its digest at 78fcd1745, computed there from that release's own code. The ones that differ are copied here with
// `git show 78fcd1745:./<path>` from the file named above each, the body unchanged. Made-up data only.
// When another release is the one to go back to, make a folder for it the same way and point the test at it.
import { z } from "zod";
import {
  AnswerLengthSchema, DepthModeSchema, INVESTIGATION_REPORT_LIMITS, InvestigationReportAnswerSchema, InvestigationReportSourceSchema,
  InvestigationReportStorySchema, RUN_TOTALS_LIMITS, ScrutinySchema
} from "@debateai/contract";
import { START_PATHS_SOURCES } from "@debateai/kernel";
import { DEBATE_SHAPE_PLAN_KEYS } from "@debateai/register";
import { DEBATE_SHAPE_V2_FORMULA_VERSION, InvestigationReportPathSchema } from "../way-back-835a6d892/strict-shapes.js";

export {
  AnswerBranchesSchema, ComposedSegmentSchema, DEBATE_SHAPE_V2_FORMULA_VERSION, InvestigationReportPathSchema, MainAnswerSegmentsSchema,
  PathOutcomeSchema, PurposeLinesSchema, pageParagraphs, privatePageWords, publicPageWords, storedPathTextOf, storedText
} from "../way-back-835a6d892/strict-shapes.js";

export const WAY_BACK_RELEASE = "78fcd1745";

/* ---------------------------------------------------------------- apps/api/src/investigation-report.ts (a private report's content) */
// It has no `graphics`: a report stored with one is refused whole.

export const InvestigationReportContentSchema = z.object({
  v: z.literal(1),
  answer: InvestigationReportAnswerSchema,
  story: InvestigationReportStorySchema.nullable(),
  sources: z.array(InvestigationReportSourceSchema).max(INVESTIGATION_REPORT_LIMITS.sourcesMax),
  paths: z.array(InvestigationReportPathSchema).max(INVESTIGATION_REPORT_LIMITS.pathsMax).optional(),
  shortened: z.boolean()
}).strict();

/* ---------------------------------------------------------------- packages/contract/src/run-calls.ts (the totals in a public page's snapshot) */
// It has no `models`: a page stored with it, a debate of one company's AIs, is refused whole.

const total = z.number().int().min(0).max(RUN_TOTALS_LIMITS.countMax);

export const RunTotalsSchema = z.object({
  ais: z.number().int().min(0).max(RUN_TOTALS_LIMITS.aisMax),
  calls: total,
  searches: total,
  pages: total,
  digs: z.number().int().min(0).max(RUN_TOTALS_LIMITS.digsMax),
  first_searches: total.optional()
}).strict().refine((totals) => totals.first_searches === undefined || totals.first_searches <= totals.searches, {
  message: "The first debate's searches are part of all the searches", path: ["first_searches"]
});

/* ---------------------------------------------------------------- packages/register/src/debate-shape-v2.ts (the receipt it reads a path debate by) */
// `graders` is 1 at least: the receipt of a debate one company's AIs argue, which has none, is refused.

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
  graders: z.number().int().min(1),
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

/* ---------------------------------------------------------------- packages/register/src/debate-shape-policy.ts (the settings' debate shape row) */

/** The members its strict row has; it refuses a settings version whose row holds any other. */
export const DEBATE_SHAPE_POLICY_MEMBERS: readonly string[] = Object.freeze(["kind", "version", "plans", "answerLength", "mapStepBounds", "enabled", "startStep"]);
