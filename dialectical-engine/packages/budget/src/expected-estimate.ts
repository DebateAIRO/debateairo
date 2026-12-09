import type { Pool } from "pg";
import { crossAccount } from "@debateai/db";
import {
  DEBATE_SHAPE_PLAN_KEYS, debateShapeSiteCountsV2, type CostEstimateStartPolicy, type DebateShapePlanKey, type DebateShapeV2Input,
  type WebSites
} from "@debateai/register";
import { costStepCode } from "./cost-readout.js";
import { BUDGET_WALL_STOP_KINDS, BUDGET_WALL_STOP_REASONS } from "./estimate.js";
import { TYPICAL_RUN_SPEND_SOURCES, typicalStartPerPathMicros } from "./typical-estimate.js";
import { isWebSearchProviderRef } from "./web-charge.js";

/**
 * THE EXPECTED FIGURE: one honest figure for what a debate or a dig about to start will take of the person's quota, in what the
 * person is really charged (the charges the ledger counts for their month), never at list price. Three members: the typical
 * figure, a low one and a high one ("rarely more than"), and its basis.
 *
 * - MEASURED: five or more finished runs of the same KIND exist. A kind is what drives the cost: the plan tier, the plan's panel
 *   (the shape plan its receipt names), the depth, whether it reads the web, a first debate or a dig, and the exact number of
 *   paths. A run is never divided by its paths: the parts that do not grow with paths (the main answer, the story, a dig's
 *   updates) would be scaled away. Typical is the median of what those runs were charged, low and high the 10th and 90th
 *   percentiles (nearest rank), widened to at least the spread measured on the live site.
 * - FIRST: fewer than five. The figure is built from the debate's own planned AI calls (`plannedCallsOfPathDebate`: every
 *   planned call site once, each loop at its first round) times what one answered call of that kind on that AI really cost
 *   lately on this site (`CallCostTable`: the median, and the 10th and 90th percentiles for low and high), web reading
 *   included when the debate reads the web. Low and high are widened to at least the misses measured for a first figure.
 *   An AI with no recent calls of a kind is priced at the NEAREST stored figure: the same kind of call on every AI together;
 *   a kind never called lately, at every answered call together. With no recent call at all, or no plan, the figure comes
 *   from the start constants (`typicalStartPerPathMicros`), and it is FIRST too.
 * Every figure is capped at the most one run may spend and is at least one micro-unit; low <= typical <= high.
 */
export type ExpectedRunKind = Readonly<{
  planTier: "free" | "premium";
  /** The plan's panel: the shape plan its receipt names. */
  panel: DebateShapePlanKey;
  depth: number;
  /** The run reads the web. */
  web: boolean;
  /** A debate's start, or a dig. */
  origin: "START" | "DIG";
  /** The paths it argues, 1 to 8. */
  paths: number;
}>;

export type ExpectedBasis = "MEASURED" | "FIRST";

export type ExpectedFigure = Readonly<{
  typicalMicros: number;
  lowMicros: number;
  highMicros: number;
  basis: ExpectedBasis;
  /** How many finished runs of the kind the figure was measured from (0 for FIRST). */
  measuredRuns: number;
}>;

/** Calls of one kind a debate plans; `models` the AIs the calls are spread over evenly (empty: whichever AI takes that seat). */
export type PlannedCall = Readonly<{ kind: string; calls: number; models: readonly string[] }>;

/** One answered call's charge, by its kind (`expectedCallKindOf`) and the AI it was charged under. */
export type CallCharge = Readonly<{ kind: string; model: string; chargeMicros: number }>;

/** What one call is expected to take: its median, its 10th and 90th percentiles, and how near the stored figure was. */
export type PerCallFigure = Readonly<{ medianMicros: number; lowMicros: number; highMicros: number; from: "MODEL" | "KIND" | "ANY" }>;

export interface CallCostTable {
  /** Null: no recent answered call at all. */
  perCall(kind: string, models: readonly string[]): PerCallFigure | null;
}

export interface ExpectedRunSampleSource {
  /** What each recent finished run of `kind` was charged, newest first, at most `limit`, at most `maxPerOwner` of one owner. */
  readExpectedRunSamples(input: Readonly<{ kind: ExpectedRunKind; since: Date; limit: number; maxPerOwner: number }>): Promise<readonly number[]>;
}

export interface CallChargeSource {
  /** The answered calls charged since `since`, newest first, at most `limit`. */
  readCallCharges(input: Readonly<{ since: Date; limit: number }>): Promise<readonly CallCharge[]>;
}

/** What an estimator is asked: the kind, and the debate's planned calls (null: no plan could be built; the constants answer). */
export type ExpectedAsk = Readonly<{ kind: ExpectedRunKind; plan: readonly PlannedCall[] | null }>;

export interface ExpectedCostEstimator {
  expectedCost(ask: ExpectedAsk): Promise<ExpectedFigure>;
}

/** The finished runs of one kind needed before they are trusted. */
const MIN_RUNS = 5;
/** The runs one kind's sample holds, newest first, and the runs of one owner it may hold. */
const SAMPLE_SIZE = 20;
const MAX_PER_OWNER = 3;
/** How far back the runs and the calls are read. */
const RUN_LOOKBACK_MS = 60 * 24 * 60 * 60 * 1_000;
const CALL_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1_000;
/** The most calls read for the table. */
const CALL_ROWS_MAX = 20_000;
/** The answered calls of one kind on one AI (or of one kind, or of any kind) needed before their median is used. */
const MIN_CALLS = 3;
/** How long one process keeps a kind's sample, and the call table. */
const SAMPLE_CACHE_MS = 60_000;
const CALL_CACHE_MS = 5 * 60_000;
/**
 * The narrowest band, in hundredths of the typical figure. A measured figure: low at most 80, high at least 125 (what measured
 * figures were really off by on the live site). A first figure: low at most 75, high at least 180 (the spread of the first figures
 * once their missing parts are counted: a one-path dig with web reading took up to 1.8 times its figure).
 */
const MEASURED_LOW_HUNDREDTHS = 80;
const MEASURED_HIGH_HUNDREDTHS = 125;
const FIRST_LOW_HUNDREDTHS = 75;
const FIRST_HIGH_HUNDREDTHS = 180;
/** Nearest-rank percentiles, in hundredths of the sample. */
const LOW_RANK_HUNDREDTHS = 10;
const HIGH_RANK_HUNDREDTHS = 90;
/** The most paths a run argues. */
const PATHS_MOST = 8;

function invalid(): never {
  throw new TypeError("EXPECTED_ESTIMATE_INPUT_INVALID");
}

function wholeAtLeast(value: unknown, least: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= least;
}

/** A kind's key; a kind that is not well formed is refused. */
export function expectedKindKey(kind: ExpectedRunKind): string {
  if ((kind?.planTier !== "free" && kind?.planTier !== "premium") || !(DEBATE_SHAPE_PLAN_KEYS as readonly string[]).includes(kind.panel)
    || !wholeAtLeast(kind.depth, 1) || typeof kind.web !== "boolean" || (kind.origin !== "START" && kind.origin !== "DIG")
    || !wholeAtLeast(kind.paths, 1) || kind.paths > PATHS_MOST) invalid();
  return `${kind.planTier}|${kind.panel}|${kind.depth}|${kind.web ? "web" : "noweb"}|${kind.origin}|${kind.paths}`;
}

/**
 * The kind of one charged call: its step as the cost read-out names it (`costStepCode`: the call site's family, a web search, or
 * the source outside a debate), with the two sides of a point (support and attack) as one kind, and a bare position as a root's.
 */
export function expectedCallKindOf(charge: Readonly<{ spendSource: string; callSiteKey: string | null; providerRef: string }>): string {
  const step = costStepCode(charge);
  if (step === "JUDGE:defender" || step === "JUDGE:critic") return "JUDGE:points";
  if (step === "JUDGE") return "JUDGE:root";
  return step;
}

function sortedOf(values: readonly number[]): number[] {
  return [...values].sort((left, right) => left - right);
}

function medianOf(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function rankOf(sorted: readonly number[], hundredths: number): number {
  return sorted[Math.max(1, Math.ceil((sorted.length * hundredths) / 100)) - 1]!;
}

function figureOf(values: readonly number[]): Readonly<{ medianMicros: number; lowMicros: number; highMicros: number }> {
  const sorted = sortedOf(values);
  return Object.freeze({ medianMicros: medianOf(sorted), lowMicros: rankOf(sorted, LOW_RANK_HUNDREDTHS), highMicros: rankOf(sorted, HIGH_RANK_HUNDREDTHS) });
}

/**
 * The call table from recent answered calls. A kind on one AI is priced from its own calls once it has MIN_CALLS of them; else the
 * nearest stored figure: the same kind on every AI together, then every answered call together, each from MIN_CALLS calls.
 * Calls spread over several AIs are priced as the mean of each AI's figure. Null only with no usable call at all.
 */
export function callCostTableOf(charges: readonly CallCharge[]): CallCostTable {
  const byKindModel = new Map<string, number[]>();
  const byKind = new Map<string, number[]>();
  const all: number[] = [];
  for (const charge of charges) {
    if (typeof charge?.kind !== "string" || typeof charge.model !== "string" || !wholeAtLeast(charge.chargeMicros, 0)) invalid();
    const pair = `${charge.kind}\u0000${charge.model}`;
    byKindModel.set(pair, [...(byKindModel.get(pair) ?? []), charge.chargeMicros]);
    byKind.set(charge.kind, [...(byKind.get(charge.kind) ?? []), charge.chargeMicros]);
    all.push(charge.chargeMicros);
  }
  const figures = new Map<string, ReturnType<typeof figureOf>>();
  const figureFor = (key: string, values: readonly number[] | undefined): ReturnType<typeof figureOf> | null => {
    if (values === undefined || values.length < MIN_CALLS) return null;
    const kept = figures.get(key);
    if (kept !== undefined) return kept;
    const made = figureOf(values);
    figures.set(key, made);
    return made;
  };
  const anyFigure = figureFor("\u0001any", all);
  const one = (kind: string, model: string | null): PerCallFigure | null => {
    const own = model === null ? null : figureFor(`m\u0000${kind}\u0000${model}`, byKindModel.get(`${kind}\u0000${model}`));
    if (own !== null) return Object.freeze({ ...own, from: "MODEL" as const });
    const ofKind = figureFor(`k\u0000${kind}`, byKind.get(kind));
    if (ofKind !== null) return Object.freeze({ ...ofKind, from: "KIND" as const });
    return anyFigure === null ? null : Object.freeze({ ...anyFigure, from: "ANY" as const });
  };
  return Object.freeze({
    perCall(kind: string, models: readonly string[]): PerCallFigure | null {
      const each = (models.length === 0 ? [null] : models).map((model) => one(kind, model));
      if (each.some((figure) => figure === null)) return null;
      const figures = each as PerCallFigure[];
      const mean = (pick: (figure: PerCallFigure) => number): number => figures.reduce((sum, figure) => sum + pick(figure), 0) / figures.length;
      // The nearest of the AIs' figures names the whole: a model's own only when every AI had its own.
      const from = figures.some((figure) => figure.from === "ANY") ? "ANY" : figures.some((figure) => figure.from === "KIND") ? "KIND" : "MODEL";
      return Object.freeze({ medianMicros: mean((figure) => figure.medianMicros), lowMicros: mean((figure) => figure.lowMicros),
        highMicros: mean((figure) => figure.highMicros), from });
    }
  });
}

/** Widens a band to at least the given hundredths of the typical figure, caps it, and keeps low <= typical <= high. */
function banded(raw: Readonly<{ typical: number; low: number; high: number }>, lowMost: number, highLeast: number, maximumMicros: number,
  basis: ExpectedBasis, measuredRuns: number): ExpectedFigure {
  const capped = (micros: number): number => Math.max(1, Math.min(maximumMicros, Math.round(micros)));
  const typicalMicros = capped(raw.typical);
  const lowMicros = Math.min(typicalMicros, capped(Math.min(raw.low, (raw.typical * lowMost) / 100)));
  const highMicros = Math.max(typicalMicros, capped(Math.max(raw.high, (raw.typical * highLeast) / 100)));
  return Object.freeze({ typicalMicros, lowMicros, highMicros, basis, measuredRuns });
}

/**
 * The expected figure from a kind's measured runs, the debate's plan and the call table (see the module's comment). `samples`: what
 * each recent finished run of the kind was charged. `fallbackTypicalMicros`: the start constants' figure for this debate.
 */
export function expectedFigureOf(input: Readonly<{
  samples: readonly number[];
  plan: readonly PlannedCall[] | null;
  table: CallCostTable;
  maximumMicros: number;
  fallbackTypicalMicros: number;
}>): ExpectedFigure {
  if (!wholeAtLeast(input.maximumMicros, 1) || !wholeAtLeast(input.fallbackTypicalMicros, 1)) invalid();
  for (const cost of input.samples) if (!wholeAtLeast(cost, 0)) invalid();
  if (input.samples.length >= MIN_RUNS) {
    const figure = figureOf(input.samples);
    return banded({ typical: figure.medianMicros, low: figure.lowMicros, high: figure.highMicros },
      MEASURED_LOW_HUNDREDTHS, MEASURED_HIGH_HUNDREDTHS, input.maximumMicros, "MEASURED", input.samples.length);
  }
  const fromPlan = input.plan === null ? null : planFigureOf(input.plan, input.table);
  const raw = fromPlan ?? { typical: input.fallbackTypicalMicros, low: input.fallbackTypicalMicros, high: input.fallbackTypicalMicros };
  return banded(raw, FIRST_LOW_HUNDREDTHS, FIRST_HIGH_HUNDREDTHS, input.maximumMicros, "FIRST", 0);
}

/** The plan priced call by call; null when the table has no call at all to price it with, or the plan is empty. */
function planFigureOf(plan: readonly PlannedCall[], table: CallCostTable): Readonly<{ typical: number; low: number; high: number }> | null {
  let typical = 0;
  let low = 0;
  let high = 0;
  for (const call of plan) {
    if (typeof call?.kind !== "string" || !wholeAtLeast(call.calls, 0) || !Array.isArray(call.models)) invalid();
    if (call.calls === 0) continue;
    const figure = table.perCall(call.kind, call.models);
    if (figure === null) return null;
    typical += call.calls * figure.medianMicros;
    low += call.calls * figure.lowMicros;
    high += call.calls * figure.highMicros;
  }
  return typical > 0 ? Object.freeze({ typical, low, high }) : null;
}

/** What the planner needs to know about one path debate or dig. */
export type PlannedDebate = Readonly<{
  /** The sizes admission resolves for it (`resolveDebateShapeV2`). */
  shape: DebateShapeV2Input;
  depth: number;
  /** The AIs of the plan's panel the arguing and grading calls are spread over. */
  panelModels: readonly string[];
  /** Engine 2's comparing judges and its look-ups of a point nobody could assess (0 without it). */
  comparingJudges: number;
  investigations: number;
  /** The web part its receipt would carry (null: it does not read the web). */
  web: WebSites | null;
  origin: "START" | "DIG";
}>;

/**
 * THE DEBATE'S PLANNED CALLS at their typical count (the call sites the gates' estimate enumerates, each once, never its worst
 * case): every path's position, its points (and the deeper rounds and the scrutiny exchanges), the panel's graders and one review
 * on every point, the gap rounds, engine 2's comparing judges and look-ups, each path's answer so far once (a writer and a checker), and then
 * a first debate's main answer and story (a writer and a checker each), or a dig's own rewrite and the main answer's update (a
 * writer and a checker each). With a web part: its planner, every planned search, reader 1's batches, the pick and readers 2 and
 * 3. A loop's further rounds, a repair, a backup, a retry and a deeper dig's climb (a rewrite of each level above it that changed,
 * which the ask cannot know before it starts) are left to the high figure, and to the measured runs once there are five.
 */
export function plannedCallsOfPathDebate(debate: PlannedDebate): readonly PlannedCall[] {
  if (!wholeAtLeast(debate.depth, 1) || !wholeAtLeast(debate.comparingJudges, 0) || !wholeAtLeast(debate.investigations, 0)
    || (debate.origin !== "START" && debate.origin !== "DIG")
    || !Array.isArray(debate.panelModels) || debate.panelModels.length === 0) invalid();
  const counts = debateShapeSiteCountsV2(debate.shape, debate.depth);
  const panel = debate.panelModels;
  const plan: PlannedCall[] = [];
  const add = (kind: string, calls: number, models: readonly string[] = []): void => {
    if (calls > 0) plan.push(Object.freeze({ kind, calls, models: Object.freeze([...models]) }));
  };
  add("JUDGE:root", counts.positionNodes, panel);
  add("JUDGE:points", counts.nodes - counts.positionNodes, panel);
  add("PANEL", counts.nodes * debate.shape.graders, panel);
  add("JUDGE:review", counts.nodes, panel);
  add("MAP:gap-paths", counts.mapSites, panel);
  add("VERDICT:judge", debate.comparingJudges, panel);
  add("VERDICT:investigate", debate.investigations, panel);
  add("PATH_OUTCOME:WRITER", debate.shape.paths);
  add("PATH_OUTCOME:CHECKER", debate.shape.paths);
  if (debate.origin === "START") {
    add("COMPOSER:SYNTHESIZER", 1);
    add("POST_COMPOSE_R9:EVALUATOR", 1);
    add("STORY:STORYTELLER", 1);
    add("STORY:CHECKER", 1);
  } else {
    add("PATH_REWRITE:WRITER", 1);
    add("PATH_REWRITE:CHECKER", 1);
    add("ANSWER_UPDATE:ANSWER", 1);
    add("ANSWER_UPDATE:ANSWER_CHECK", 1);
  }
  const web = debate.web;
  if (web !== null) {
    add("WEB:plan", web.plannerCalls);
    add("WEB_SEARCH", web.searches);
    add("WEB:read1", web.readerOneBatchesPerPack * web.packs);
    add("WEB:pick", web.pickCalls);
    add("WEB:read-top", web.topReaderCalls);
  }
  return Object.freeze(plan);
}

/**
 * The expected figure from recent real charges. Each kind's sample is read once per SAMPLE_CACHE_MS and the call table once per
 * CALL_CACHE_MS, per process.
 */
export class RecentChargesExpectedEstimator implements ExpectedCostEstimator {
  readonly #samples: ExpectedRunSampleSource;
  readonly #calls: CallChargeSource;
  readonly #maximumMicros: number;
  readonly #start: CostEstimateStartPolicy | null;
  readonly #clock: () => Date;
  readonly #sampleCache = new Map<string, Readonly<{ at: number; samples: readonly number[] }>>();
  #table: Readonly<{ at: number; table: Promise<CallCostTable> }> | null = null;

  constructor(options: Readonly<{
    samples: ExpectedRunSampleSource;
    calls: CallChargeSource;
    /** `mostOneRunMaySpendMicros(guardPolicy)`: the cap of every figure. */
    maximumMicros: number;
    /** The register's `costEstimateStartPolicy`: its per-depth figures scale the start constants; null or left out: no scaling. */
    start?: CostEstimateStartPolicy | null;
    clock?: () => Date;
  }>) {
    if (!wholeAtLeast(options.maximumMicros, 1)) throw new TypeError("EXPECTED_ESTIMATE_OPTIONS_INVALID");
    this.#samples = options.samples;
    this.#calls = options.calls;
    this.#maximumMicros = options.maximumMicros;
    this.#start = options.start ?? null;
    this.#clock = options.clock ?? (() => new Date());
  }

  async expectedCost(ask: ExpectedAsk): Promise<ExpectedFigure> {
    const key = expectedKindKey(ask.kind);
    const now = this.#clock().getTime();
    const kept = this.#sampleCache.get(key);
    let samples = kept !== undefined && now - kept.at < SAMPLE_CACHE_MS ? kept.samples : null;
    if (samples === null) {
      samples = await this.#samples.readExpectedRunSamples({
        kind: ask.kind, since: new Date(now - RUN_LOOKBACK_MS), limit: SAMPLE_SIZE, maxPerOwner: MAX_PER_OWNER
      });
      this.#sampleCache.set(key, Object.freeze({ at: now, samples }));
    }
    const fallbackTypicalMicros = Math.max(1, typicalStartPerPathMicros(ask.kind, this.#start) * ask.kind.paths);
    // The table is read only when the kind is short of measured runs.
    const table = samples.length >= MIN_RUNS ? callCostTableOf([]) : await this.#tableAt(now);
    return expectedFigureOf({ samples, plan: ask.plan, table, maximumMicros: this.#maximumMicros, fallbackTypicalMicros });
  }

  #tableAt(now: number): Promise<CallCostTable> {
    const kept = this.#table;
    if (kept !== null && now - kept.at < CALL_CACHE_MS) return kept.table;
    const table = this.#calls.readCallCharges({ since: new Date(now - CALL_LOOKBACK_MS), limit: CALL_ROWS_MAX }).then(callCostTableOf);
    const entry = Object.freeze({ at: now, table });
    this.#table = entry;
    // A read that fails is not kept.
    table.catch(() => { if (this.#table === entry) this.#table = null; });
    return table;
  }
}

function sampleNumber(text: string, least: number): number {
  const value = Number(text);
  if (!wholeAtLeast(value, least)) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_UNREPRESENTABLE");
  return value;
}

/**
 * The kind's sample, read from `core.run`, `core.work_item` and `ledger.model_spend` by `PostgresTypicalRunSampleSource`'s rules
 * (settled, no DAILY or ALLOWANCE wall stop, at most `maxPerOwner` runs of one owner, newest first by its last counted charge), for
 * the kind's plan tier, depth, web part and origin, and also its panel (the shape plan its receipt names) and its exact number of
 * paths. A run whose receipt names no paths is never a sample. Its cost: the sum of its `TYPICAL_RUN_SPEND_SOURCES` charges.
 */
export class PostgresExpectedRunSampleSource implements ExpectedRunSampleSource {
  constructor(private readonly pool: Pool) {}

  async readExpectedRunSamples(input: Readonly<{ kind: ExpectedRunKind; since: Date; limit: number; maxPerOwner: number }>): Promise<readonly number[]> {
    // Row-level security S01 (X20): the recent runs of every account, read on the pool's cross-account target.
    return crossAccount("X20", async () => {
      expectedKindKey(input.kind);
      if (!wholeAtLeast(input.limit, 1) || input.limit > 1_000) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      if (!wholeAtLeast(input.maxPerOwner, 1) || input.maxPerOwner > input.limit) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      const result = await this.pool.query<{ cost_micros: string }>(
        `WITH candidate AS (
           SELECT run.run_id, run.asker_id, sum(spend.charge_micros) AS cost_micros, max(spend.recorded_at) AS last_charged_at
           FROM core.run AS run
           JOIN ledger.model_spend AS spend
             ON spend.run_id = run.run_id AND spend.spend_source = ANY($9::text[])
           WHERE run.plan_tier = $1
             AND run.depth_params->>'depth' = $2
             AND COALESCE(jsonb_typeof(run.envelope_basis->'web') = 'object', false) = $3
             AND (COALESCE(run.envelope_basis->'shape'->>'paths_source', '') = 'DIG_PICKS') = $4
             AND COALESCE(run.envelope_basis->'shape'->>'paths', '') = $11
             AND COALESCE(run.envelope_basis->'shape'->>'plan', '') = $12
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
           SELECT candidate.run_id, candidate.cost_micros, candidate.last_charged_at,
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
         SELECT ranked.cost_micros::text AS cost_micros
         FROM ranked
         WHERE ranked.owner_rank <= $10
         ORDER BY ranked.last_charged_at DESC, ranked.run_id
         LIMIT $6`,
        [
          input.kind.planTier,
          String(input.kind.depth),
          input.kind.web,
          input.kind.origin === "DIG",
          input.since,
          input.limit,
          [...BUDGET_WALL_STOP_REASONS],
          [...BUDGET_WALL_STOP_KINDS],
          [...TYPICAL_RUN_SPEND_SOURCES],
          input.maxPerOwner,
          String(input.kind.paths),
          input.kind.panel
        ]
      );
      return Object.freeze(result.rows.map((row) => sampleNumber(row.cost_micros, 0)));
    });
  }
}

/**
 * The answered calls of the last days, newest first: each call's charges added up once (a call charged in two rows is one call),
 * of the sources a person is charged for (`TYPICAL_RUN_SPEND_SOURCES`), with the call site and the outcome of its newest ledger row.
 * A model call counts only when that row is OK; a web search (no call row) always. `modelOf` names the AI a charge's provider ref
 * stands for (the ref itself when it names none), so the table and the plan speak of the same AIs.
 */
export class PostgresCallChargeSource implements CallChargeSource {
  constructor(private readonly pool: Pool, private readonly modelOf: (providerRef: string) => string = (ref) => ref) {}

  async readCallCharges(input: Readonly<{ since: Date; limit: number }>): Promise<readonly CallCharge[]> {
    // Row-level security S01 (X20): the recent calls of every account, read on the pool's cross-account target.
    return crossAccount("X20", async () => {
      if (!wholeAtLeast(input.limit, 1) || input.limit > CALL_ROWS_MAX) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      // The calls by 0066's day index; their rows by 0210's ledger_entry_run index, one read for all their runs; a uuid inside a call
      // site key reads as '#', as the cost read-out reads it.
      const result = await this.pool.query<{ spend_source: string; provider_ref: string; call_site_key: string | null; charge_micros: string }>(
        `WITH call AS MATERIALIZED (
           SELECT spend.run_id, spend.attempt_id, min(spend.spend_source) AS spend_source, min(spend.provider_ref) AS provider_ref,
                  sum(spend.charge_micros) AS charge_micros, max(spend.recorded_at) AS recorded_at
           FROM ledger.model_spend AS spend
           WHERE spend.charged_on >= $1::date AND spend.run_id IS NOT NULL AND spend.spend_source = ANY($3::text[])
           GROUP BY spend.run_id, spend.attempt_id, COALESCE(spend.attempt_id::text, spend.spend_id::text)
           ORDER BY max(spend.recorded_at) DESC
           LIMIT $2
         ), entry AS MATERIALIZED (
           SELECT DISTINCT ON (row.attempt_id) row.attempt_id, row.call_site_key, row.outcome
           FROM ledger.ledger_entry AS row
           WHERE row.run_id IN (SELECT DISTINCT call.run_id FROM call) AND row.action_kind = 'MODEL_CALL' AND row.attempt_id IS NOT NULL
           ORDER BY row.attempt_id, row.sequence DESC
         )
         SELECT call.spend_source, call.provider_ref,
                regexp_replace(entry.call_site_key, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '#', 'gi') AS call_site_key,
                call.charge_micros::text AS charge_micros
         FROM call
         LEFT JOIN entry ON entry.attempt_id = call.attempt_id
         WHERE entry.attempt_id IS NULL OR entry.outcome = 'OK'
         ORDER BY call.recorded_at DESC`,
        [input.since.toISOString().slice(0, 10), input.limit, [...TYPICAL_RUN_SPEND_SOURCES]]
      );
      const charges: CallCharge[] = [];
      for (const row of result.rows) {
        // A model call needs its call row; a web search is charged with none.
        if (row.call_site_key === null && !isWebSearchProviderRef(row.provider_ref)) continue;
        charges.push(Object.freeze({
          kind: expectedCallKindOf({ spendSource: row.spend_source, callSiteKey: row.call_site_key, providerRef: row.provider_ref }),
          model: this.modelOf(row.provider_ref),
          chargeMicros: sampleNumber(row.charge_micros, 0)
        }));
      }
      return Object.freeze(charges);
    });
  }
}
