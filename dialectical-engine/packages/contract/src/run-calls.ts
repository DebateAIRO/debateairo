import { z } from "zod";
import { CALL_COUNT_LIMITS, CallCountsSchema, type CallKind } from "./call-counts.js";
import { PathIdSchema } from "./start-paths.js";

// The counts by kind live in ./call-counts.ts, which imports nothing of the contract, so the public page's shapes (./web.ts) can use them.
export { CALL_KINDS, CallCountSchema, PublicDigCallsSchema, type CallCount, type CallKind, type PublicDigCalls } from "./call-counts.js";

/**
 * How many AI calls a debate made, and what for, so a person sees what their credits paid for. Counts only: never an
 * amount, a price, a model or a token. A call is one try at one call site of the run's ledger; a later try at the same
 * call site (a retry, a backup model, a structure repair) is a retry and is counted apart.
 *
 * Each path's calls are those that name the path: its web reading, its arguing, the scoring of its points, the checks of
 * its points and its summing up. The calls for the debate as a whole (the final answer and its checks, the story, and
 * anything that names no path) are `whole`.
 */
/** The kinds a path's own calls can be, in the order the page shows them. */
export const PATH_CALL_KINDS = Object.freeze(["WEB", "ARGUING", "SCORING", "CHECKING", "SUMMING"] as const satisfies readonly CallKind[]);
export type PathCallKind = typeof PATH_CALL_KINDS[number];

export const RUN_CALLS_LIMITS = Object.freeze({ pathsMax: 8, countMax: CALL_COUNT_LIMITS.countMax });

export const RunCallsPathSchema = z.object({ path_id: PathIdSchema, counts: CallCountsSchema }).strict();
export type RunCallsPath = z.infer<typeof RunCallsPathSchema>;

/** Paths once each, in their order (b1, b2…). */
const PathsSchema = z.array(RunCallsPathSchema).max(RUN_CALLS_LIMITS.pathsMax).superRefine((paths, context) => {
  const numbers = paths.map((one) => Number(one.path_id.slice(1)));
  if (numbers.some((at, index) => index > 0 && at <= numbers[index - 1]!)) {
    context.addIssue({ code: "custom", message: "Paths are listed once each, in their order" });
  }
});

/**
 * What went into a debate and the digs made on it, as one line: how many different AI makers (companies) took part, how
 * many AI calls they made (every try, a retry included), how many web searches were sent, how many different pages were
 * read, and how many digs are counted in. Counts only: never which makers, nor an amount, a price, a model or a token.
 */
export const RUN_TOTALS_LIMITS = Object.freeze({ aisMax: 100, countMax: 10_000_000, digsMax: 10_000 });

const total = z.number().int().min(0).max(RUN_TOTALS_LIMITS.countMax);

export const RunTotalsSchema = z.object({
  ais: z.number().int().min(0).max(RUN_TOTALS_LIMITS.aisMax),
  calls: total,
  searches: total,
  pages: total,
  digs: z.number().int().min(0).max(RUN_TOTALS_LIMITS.digsMax),
  // How many of `searches` the first debate itself sent (the run counted first, not its digs), so the line can say that only the
  // digs looked things up. Last and optional: totals counted before it still parse, and a count that cannot tell leaves it out.
  first_searches: total.optional(),
  // How many different AI models made the calls counted, given only when the run counted first is a debate of one company's AIs (its
  // receipt's `one_company` member) and everything counted is that one company's (`ais` 1), so the line can say how many AIs of that
  // one company took part where `ais` counts companies.
  // Last and optional: absent on every other debate, so their totals are as before.
  models: z.number().int().min(1).max(RUN_TOTALS_LIMITS.aisMax).optional()
}).strict().refine((totals) => totals.first_searches === undefined || totals.first_searches <= totals.searches, {
  message: "The first debate's searches are part of all the searches", path: ["first_searches"]
});
export type RunTotals = z.infer<typeof RunTotalsSchema>;

/**
 * GET /v1/runs/{id}/calls: the owner's read of one debate's or dig's calls. `totals` counts the run read and every dig
 * below it: for a first debate, the debate and all its digs; for a dig, the dig and the digs made on it. Last and
 * optional, so an answer from before it still parses, and a read that could not count them leaves them out.
 */
export const RunCallsSchema = z.object({
  run_ref: z.uuid(),
  paths: PathsSchema,
  whole: CallCountsSchema,
  totals: RunTotalsSchema.optional()
}).strict();
export type RunCalls = z.infer<typeof RunCallsSchema>;

/**
 * What a shared debate carries: each path's calls and the debate's totals (its digs included), counted when the owner
 * published it. `totals` is last and optional: a copy published before it still parses, and shows no totals line.
 */
export const PublicRunCallsSchema = z.object({ paths: PathsSchema, totals: RunTotalsSchema.optional() }).strict();
export type PublicRunCalls = z.infer<typeof PublicRunCallsSchema>;
