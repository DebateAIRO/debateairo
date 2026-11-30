import type { Pool } from "pg";
import { crossAccount } from "@debateai/db";
import type { CostEstimateStartPolicy } from "@debateai/register";
import { BUDGET_WALL_STOP_KINDS, BUDGET_WALL_STOP_REASONS } from "./estimate.js";

/**
 * THE TYPICAL FIGURE shown before a debate or a dig starts: what similar finished runs were really charged, beside the room's
 * own estimate (estimate.ts), which keeps deciding the hold, the waiting line and CLOSE. Nothing is held, walled or refused
 * from this figure: it only informs the person.
 *  - The sample: the most recent settled runs of one class (plan tier, depth, web search on or off, a debate's start or a
 *    dig) with any number of paths, at most a few per owner, none a DAILY or ALLOWANCE wall stopped, read as
 *    `PostgresRecentRunUsageSource` reads its sample.
 *  - A run's cost is the sum of what its own work was charged (`TYPICAL_RUN_SPEND_SOURCES`), divided by its paths, so runs
 *    of every width teach every width.
 *  - For N paths: typical = the median per path x N, high = the 90th percentile per path x N (nearest rank), never below
 *    typical, both capped at the most one run may spend and at least one micro-unit.
 *  - Short of trusted samples, a start figure per path (`typicalStartPerPathMicros`), high a fixed margin above it.
 */
export type TypicalRunClass = Readonly<{
  planTier: "free" | "premium";
  depth: number;
  /** The run searches the web (its receipt names a web part). */
  web: boolean;
  /** A debate's start, or a dig (a path debate's dig: its receipt's paths come from the picks). */
  origin: "START" | "DIG";
}>;

/** One sampled run: what its own work was charged, and the paths it argued. */
export type TypicalRunSample = Readonly<{ costMicros: number; paths: number }>;

/** The typical and the high figure for one width; `basis` says whether real runs or the start figure gave them. */
export type TypicalRunCost = Readonly<{ typicalMicros: number; highMicros: number; basis: "RUNS" | "START" }>;

export interface TypicalRunSampleSource {
  readTypicalRunSamples(input: Readonly<{
    runClass: TypicalRunClass;
    since: Date;
    limit: number;
    maxPerOwner: number;
  }>): Promise<ReadonlyArray<TypicalRunSample>>;
}

export interface TypicalCostEstimator {
  typicalCostMicros(runClass: TypicalRunClass, paths: number): Promise<TypicalRunCost>;
}

/**
 * The charges that belong to a run's own work: its model calls and web searches (RUN), its story (STORY), and what follows a
 * dig on the dig's own run (its path rewrite, the climb, the main answer's update, the check on a contribution). These are the
 * kinds the person's quota counts for a run; a final report is a later step of its own, and an unanswered attempt or the
 * site's own check never reaches the person's quota.
 */
export const TYPICAL_RUN_SPEND_SOURCES = Object.freeze(
  ["RUN", "STORY", "PATH_REWRITE", "PATH_CLIMB", "ANSWER_UPDATE", "CONTRIBUTION_CHECK"] as const
);

/** The runs one class's sample holds, newest first. */
const SAMPLE_SIZE = 20;
/** The samples needed before real runs are trusted over the start figure. */
const MIN_SAMPLES = 5;
/** The runs of one owner the sample may hold. */
const MAX_PER_OWNER = 3;
/** How far back the sample looks. */
const LOOKBACK_MS = 60 * 24 * 60 * 60 * 1_000;
/** How long one process keeps a class's sample. */
const CACHE_MS = 60_000;

/** Short of trusted samples: the start figure per path, in micro-units, by plan and web search. */
const START_PER_PATH_MICROS = Object.freeze({ free: 17_000, premium: 37_000, premiumWeb: 75_000 });
/** Short of trusted samples: the high figure is this many hundredths of the typical one. */
const START_HIGH_HUNDREDTHS = 140;
/** The 90th percentile's rank, in hundredths of the sample. */
const HIGH_RANK_HUNDREDTHS = 90;

function invalid(): never {
  throw new TypeError("TYPICAL_ESTIMATE_INPUT_INVALID");
}

function wholeAtLeast(value: unknown, least: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= least;
}

function classKey(runClass: TypicalRunClass): string {
  if ((runClass?.planTier !== "free" && runClass?.planTier !== "premium") || !wholeAtLeast(runClass.depth, 1)
    || typeof runClass.web !== "boolean" || (runClass.origin !== "START" && runClass.origin !== "DIG")) invalid();
  return `${runClass.planTier}|${runClass.depth}|${runClass.web ? "web" : "noweb"}|${runClass.origin}`;
}

/**
 * The start figure per path for a class short of trusted samples: Free's, or a paid plan's with or without web search (a
 * dig takes a debate's). A depth above 1 is scaled by the register's start figures (that depth's over depth 1's) when the
 * policy names both; otherwise it is not scaled.
 */
export function typicalStartPerPathMicros(runClass: Pick<TypicalRunClass, "planTier" | "depth" | "web">,
  start: CostEstimateStartPolicy | null): number {
  if ((runClass?.planTier !== "free" && runClass?.planTier !== "premium") || !wholeAtLeast(runClass.depth, 1)) invalid();
  const base = runClass.planTier === "free" ? START_PER_PATH_MICROS.free
    : runClass.web ? START_PER_PATH_MICROS.premiumWeb : START_PER_PATH_MICROS.premium;
  if (runClass.depth === 1 || start === null) return base;
  const first = start.startMicrosByDepth.get(1);
  const own = start.startMicrosByDepth.get(runClass.depth);
  if (!wholeAtLeast(first, 1) || !wholeAtLeast(own, 1)) return base;
  return Math.max(1, Math.round((base * own) / first));
}

/**
 * The typical and high figure for `paths` paths, from the sampled runs normalised per path. Trusted from MIN_SAMPLES runs:
 * the median and the 90th percentile (nearest rank) per path, times `paths`. Short of them: `startPerPathMicros` times
 * `paths`, the high figure START_HIGH_HUNDREDTHS hundredths of it. Both capped at `maximumMicros` and at least one
 * micro-unit; the high figure is never below the typical one.
 */
export function typicalRunCostFromSamples(input: Readonly<{
  samples: ReadonlyArray<TypicalRunSample>;
  paths: number;
  maximumMicros: number;
  startPerPathMicros: number;
}>): TypicalRunCost {
  if (!wholeAtLeast(input.paths, 1) || !wholeAtLeast(input.maximumMicros, 1) || !wholeAtLeast(input.startPerPathMicros, 1)) invalid();
  for (const sample of input.samples) {
    if (!wholeAtLeast(sample?.costMicros, 0) || !wholeAtLeast(sample.paths, 1)) invalid();
  }
  const capped = (micros: number): number => Math.max(1, Math.min(input.maximumMicros, micros));
  if (input.samples.length < MIN_SAMPLES) {
    const typicalStart = input.startPerPathMicros * input.paths;
    const typicalMicros = capped(typicalStart);
    const highMicros = capped(Math.max(Math.floor((typicalStart * START_HIGH_HUNDREDTHS + 50) / 100), typicalMicros));
    return Object.freeze({ typicalMicros, highMicros, basis: "START" as const });
  }
  const perPath = input.samples.map((sample) => sample.costMicros / sample.paths).sort((left, right) => left - right);
  const middle = Math.floor(perPath.length / 2);
  const median = perPath.length % 2 === 1 ? perPath[middle]! : (perPath[middle - 1]! + perPath[middle]!) / 2;
  const high = perPath[Math.ceil((perPath.length * HIGH_RANK_HUNDREDTHS) / 100) - 1]!;
  const typicalMicros = capped(Math.round(median * input.paths));
  const highMicros = capped(Math.max(Math.round(high * input.paths), typicalMicros));
  return Object.freeze({ typicalMicros, highMicros, basis: "RUNS" as const });
}

/**
 * The typical figure from the recent runs' real charges. Each class's sample is read once per CACHE_MS per process; every
 * width is worked out from that one sample.
 */
export class RecentChargesTypicalEstimator implements TypicalCostEstimator {
  readonly #source: TypicalRunSampleSource;
  readonly #maximumMicros: number;
  readonly #start: CostEstimateStartPolicy | null;
  readonly #clock: () => Date;
  readonly #cache = new Map<string, Readonly<{ at: number; samples: ReadonlyArray<TypicalRunSample> }>>();

  constructor(options: Readonly<{
    source: TypicalRunSampleSource;
    /** `mostOneRunMaySpendMicros(guardPolicy)`, the same maximum the room's estimator is given: the cap of both figures. */
    maximumMicros: number;
    /** The register's `costEstimateStartPolicy` (its per-depth figures scale the start figure); null or left out: no scaling. */
    start?: CostEstimateStartPolicy | null;
    clock?: () => Date;
  }>) {
    if (!wholeAtLeast(options.maximumMicros, 1)) throw new TypeError("TYPICAL_ESTIMATE_OPTIONS_INVALID");
    this.#source = options.source;
    this.#maximumMicros = options.maximumMicros;
    this.#start = options.start ?? null;
    this.#clock = options.clock ?? (() => new Date());
  }

  async typicalCostMicros(runClass: TypicalRunClass, paths: number): Promise<TypicalRunCost> {
    const key = classKey(runClass);
    if (!wholeAtLeast(paths, 1)) invalid();
    const now = this.#clock().getTime();
    const cached = this.#cache.get(key);
    let samples = cached !== undefined && now - cached.at < CACHE_MS ? cached.samples : null;
    if (samples === null) {
      samples = await this.#source.readTypicalRunSamples({
        runClass, since: new Date(now - LOOKBACK_MS), limit: SAMPLE_SIZE, maxPerOwner: MAX_PER_OWNER
      });
      this.#cache.set(key, Object.freeze({ at: now, samples }));
    }
    return typicalRunCostFromSamples({
      samples, paths, maximumMicros: this.#maximumMicros, startPerPathMicros: typicalStartPerPathMicros(runClass, this.#start)
    });
  }
}

function sampleNumber(text: string, least: number): number {
  const value = Number(text);
  if (!wholeAtLeast(value, least)) throw new TypeError("TYPICAL_ESTIMATE_SAMPLE_UNREPRESENTABLE");
  return value;
}

/**
 * The sample, read from `core.run`, `core.work_item` and `ledger.model_spend` with `PostgresRecentRunUsageSource`'s rules:
 * settled = at least one work item and none READY, CLAIMED or FAILED; no run whose answer carries a DAILY or ALLOWANCE
 * condition mark or whose disclosure row records such a stop; at most `maxPerOwner` runs of one owner, each owner's newest,
 * the owner read as core.run_waiting_v reads it. The class: the run's plan tier and depth, whether its receipt names a web
 * part, and whether its receipt's paths came from a dig's picks. Only runs whose receipt names their paths (1 to 8). A run's
 * recency is its last counted charge; its cost, the sum of its `TYPICAL_RUN_SPEND_SOURCES` charges.
 */
export class PostgresTypicalRunSampleSource implements TypicalRunSampleSource {
  constructor(private readonly pool: Pool) {}

  async readTypicalRunSamples(input: Readonly<{
    runClass: TypicalRunClass;
    since: Date;
    limit: number;
    maxPerOwner: number;
  }>): Promise<ReadonlyArray<TypicalRunSample>> {
    // Row-level security S01 (X20): the recent runs of every account, read on the pool's cross-account target.
    return crossAccount("X20", async () => {
      classKey(input.runClass);
      if (!wholeAtLeast(input.limit, 1) || input.limit > 1_000) throw new TypeError("TYPICAL_ESTIMATE_SAMPLE_SIZE_INVALID");
      if (!wholeAtLeast(input.maxPerOwner, 1) || input.maxPerOwner > input.limit) throw new TypeError("TYPICAL_ESTIMATE_SAMPLE_SIZE_INVALID");
      const result = await this.pool.query<{ run_id: string; paths: string; cost_micros: string }>(
        `WITH candidate AS (
           SELECT run.run_id, run.asker_id, run.envelope_basis->'shape'->>'paths' AS paths,
                  sum(spend.charge_micros) AS cost_micros, max(spend.recorded_at) AS last_charged_at
           FROM core.run AS run
           JOIN ledger.model_spend AS spend
             ON spend.run_id = run.run_id AND spend.spend_source = ANY($9::text[])
           WHERE run.plan_tier = $1
             AND run.depth_params->>'depth' = $2
             AND COALESCE(jsonb_typeof(run.envelope_basis->'web') = 'object', false) = $3
             AND (COALESCE(run.envelope_basis->'shape'->>'paths_source', '') = 'DIG_PICKS') = $4
             AND COALESCE(run.envelope_basis->'shape'->>'paths', '') ~ '^[1-8]$'
             AND EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = run.run_id)
             AND NOT EXISTS (
               SELECT 1 FROM core.work_item AS work
               WHERE work.run_id = run.run_id AND work.state IN ('READY','CLAIMED','FAILED')
             )
             AND NOT EXISTS (
               SELECT 1 FROM serve.answer AS answer
               JOIN serve.condition_mark AS mark
                 ON mark.answer_id = answer.answer_id AND mark.answer_version = answer.answer_version
               WHERE answer.run_id = run.run_id AND mark.reason = ANY($7::text[])
             )
             AND NOT EXISTS (
               SELECT 1 FROM serve.serve_disclosure AS disclosure
               WHERE disclosure.run_id = run.run_id
                 AND (disclosure.body_stop = ANY($8::text[]) OR disclosure.serve_stop = ANY($8::text[]))
             )
           GROUP BY run.run_id
           HAVING max(spend.recorded_at) >= $5
         ), ranked AS (
           SELECT candidate.run_id, candidate.paths, candidate.cost_micros, candidate.last_charged_at,
                  row_number() OVER (
                    PARTITION BY CASE
                      WHEN latest.owner_ref IS NOT NULL THEN latest.owner_ref::text
                      WHEN candidate.asker_id LIKE 'owner:%' THEN substr(candidate.asker_id, 7)
                      ELSE 'asker:' || candidate.asker_id
                    END
                    ORDER BY candidate.last_charged_at DESC, candidate.run_id
                  ) AS owner_rank
           FROM candidate
           LEFT JOIN LATERAL (
             SELECT event.owner_ref FROM core.run_ownership_event AS event
             WHERE event.run_id = candidate.run_id
             ORDER BY event.at_seq DESC
             LIMIT 1
           ) AS latest ON true
         )
         SELECT ranked.run_id, ranked.paths, ranked.cost_micros::text AS cost_micros
         FROM ranked
         WHERE ranked.owner_rank <= $10
         ORDER BY ranked.last_charged_at DESC, ranked.run_id
         LIMIT $6`,
        [
          input.runClass.planTier,
          String(input.runClass.depth),
          input.runClass.web,
          input.runClass.origin === "DIG",
          input.since,
          input.limit,
          [...BUDGET_WALL_STOP_REASONS],
          [...BUDGET_WALL_STOP_KINDS],
          [...TYPICAL_RUN_SPEND_SOURCES],
          input.maxPerOwner
        ]
      );
      return Object.freeze(result.rows.map((row) => Object.freeze({
        costMicros: sampleNumber(row.cost_micros, 0),
        paths: sampleNumber(row.paths, 1)
      })));
    });
  }
}
