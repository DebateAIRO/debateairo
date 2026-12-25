import type { Pool, PoolClient } from "pg";
import { crossAccount } from "@debateai/db";
import { AnswerLengthSchema, DepthModeSchema, ScrutinySchema, type AnswerLength, type DepthMode, type Scrutiny } from "@debateai/contract";
import { heldScrutinyRoundsOf } from "@debateai/kernel";
import {
  DEBATE_SHAPE_PLAN_KEYS, debateShapeSiteCountsV2, type CostEstimateStartPolicy, type DebateShapePlanKey, type DebateShapeV2Input,
  type WebSites
} from "@debateai/register";
import { costStepCode } from "./cost-readout.js";
import { BUDGET_WALL_STOP_KINDS, BUDGET_WALL_STOP_REASONS } from "./estimate.js";
import { typicalStartPerPathMicros } from "./typical-estimate.js";
import { isWebSearchProviderRef } from "./web-charge.js";

/**
 * THE EXPECTED FIGURE: one honest figure for what a debate or a dig about to start will take of the person's quota, in what the
 * person is really charged (the charges the ledger counts for their month), never at list price. Three members: the typical
 * figure, a low one and a high one ("rarely more than"), and its basis.
 *
 * - MEASURED: five or more finished runs of the same KIND exist. A kind is what drives the cost: the plan tier, the plan's panel
 *   (the shape plan its receipt names), the depth, the depth mode, the scrutiny and the answer length the person chose, whether it
 *   reads the web, a first debate or a dig (told by what the run is, never by where its paths came from), and the exact number of
 *   paths. A run is never divided by its paths: the parts that do not grow with paths (the main answer, the story, a dig's
 *   updates) would be scaled away. What a run was charged is its own work as its person is charged for it (0243's
 *   ledger.run_own_work_micros: its debate, its story and what follows a dig on it, less what the site took over), the scope the run
 *   read compares with. Typical is the median, low and high the 10th and 90th percentiles (nearest rank), widened to at least the
 *   spread measured on the live site.
 * - FIRST: fewer than five. The figure is built from the debate's own planned AI calls (`plannedCallsOfPathDebate`: every
 *   planned call site once, each loop at its first round) times what one answered call of that kind on that AI really cost
 *   lately on this site (`CallCostTable`: the median, and the 10th and 90th percentiles for low and high), web reading
 *   included when the debate reads the web. Low and high are widened to at least the misses measured for a first figure.
 *   An AI with no recent calls of a kind is priced at the NEAREST stored figure: the same kind of call on every AI together;
 *   a kind never called lately, at every answered call together. With no recent call at all, or no plan, the figure comes
 *   from the start constants (`typicalStartPerPathMicros`), and it is FIRST too.
 * The END GAME of a question that asks for a thing is told apart in both: the runs of a kind may or may not have written one (nothing
 * stored says which), so a MEASURED figure, and one from the start constants, adds what the plan's end-game calls are expected to cost
 * (`PlannedCall.endGame`); FIRST has them in its plan. A call the end game may not need (Free's one repair, a path's text sent back;
 * `PlannedCall.possible`) is added to the high member alone, on top of its band, in every case.
 * The EXTRA ROUNDS (stage 2, Task 35a) differ in the same way: a first debate that writes an answer holds half of them, one that writes none
 * argues them all, and nothing stored says which a finished run did. So, on a settings version whose answers hold rounds, the measured figure of
 * a debate that argues them all is lifted (`liftOf`) by what it lies below the price of its own planned calls, at most by the price of the
 * rounds the others hold (`PlannedCall.othersHold`); the one lift goes on all three members. With no recent call to price them by, it stays as
 * measured. A debate that holds rounds is never lifted: finished runs that argued every round can only make its figure too high, for a while.
 * What a path's OWN EXAMPLES cost to read (stage 2, Task 28b, `ExpectedAsk.ownExamplesMicros`) is in no planned call, for the calls are the same
 * and only longer: a FIRST figure adds it to the high member, on top of the band. A MEASURED one never does, so that it is not counted twice once
 * the finished debates of the kind have read theirs.
 * Every figure is capped at the most one run may spend and is at least one micro-unit; low <= typical <= high.
 */
export type ExpectedRunKind = Readonly<{
  planTier: "free" | "premium";
  /** The plan's panel: the shape plan its receipt names. */
  panel: DebateShapePlanKey;
  depth: number;
  /** The three settings the person chooses that change the calls or their size: how deep the rounds go, how hard points are tested, how long the answer is. */
  depthMode: DepthMode;
  scrutiny: Scrutiny;
  answerLength: AnswerLength;
  /** The run reads the web. */
  web: boolean;
  /** A debate's start, or a dig (told by what the run is, never by where its paths came from). */
  origin: "START" | "DIG";
  /** The paths it argues, 1 to 8. */
  paths: number;
}>;

/** A kind without its number of paths: the runs of every width of it are read together. */
export type ExpectedKindFamily = Omit<ExpectedRunKind, "paths">;

export type ExpectedBasis = "MEASURED" | "FIRST";

export type ExpectedFigure = Readonly<{
  typicalMicros: number;
  lowMicros: number;
  highMicros: number;
  basis: ExpectedBasis;
  /** How many finished runs of the kind the figure was measured from (0 for FIRST). */
  measuredRuns: number;
}>;

/**
 * Calls of one kind a debate plans; `models` the AIs the calls are spread over evenly (empty: whichever AI takes that seat). `endGame`
 * (true only): calls the debate makes only because the person asked for a thing, on top of what every debate of its kind makes. `possible`
 * (true only, on an end game's call): it is made only when it is needed, so only the high figure counts it. `heldBack`: calls of this kind the
 * debate paid extra rounds for and holds back (Task 35a), in no figure's price; they count only where a figure is shared out by its number of calls.
 * `othersHold`: on a first debate that writes no answer and so argues every extra round, the calls of this kind that a debate of its kind that
 * writes one holds back; they are among `calls`.
 */
export type PlannedCall = Readonly<{ kind: string; calls: number; models: readonly string[]; endGame?: true; possible?: true; heldBack?: number;
  othersHold?: number }>;

/** One answered call's charge, by its kind (`expectedCallKindOf`) and the AI it was charged under. */
export type CallCharge = Readonly<{ kind: string; model: string; chargeMicros: number }>;

/** What one call is expected to take: its median, its 10th and 90th percentiles, and how near the stored figure was. */
export type PerCallFigure = Readonly<{ medianMicros: number; lowMicros: number; highMicros: number; from: "MODEL" | "KIND" | "ANY" }>;

export interface CallCostTable {
  /** Null: no recent answered call at all. */
  perCall(kind: string, models: readonly string[]): PerCallFigure | null;
}

export interface ExpectedRunSampleSource {
  /**
   * What each recent finished run of `family` was charged for its own work, by its number of paths (1 to 8), newest first, at most
   * `perPaths` of one width and `perOwner` of one owner and width.
   */
  readExpectedRunSamples(input: Readonly<{ family: ExpectedKindFamily; since: Date; perPaths: number; perOwner: number }>):
    Promise<ReadonlyMap<number, readonly number[]>>;
}

export interface CallChargeSource {
  /** The answered calls charged since `since`, newest first, at most `limit`. */
  readCallCharges(input: Readonly<{ since: Date; limit: number }>): Promise<readonly CallCharge[]>;
}

/** What an estimator is asked: the kind, and the debate's planned calls (null: no plan could be built; the constants answer). */
export type ExpectedAsk = Readonly<{ kind: ExpectedRunKind; plan: readonly PlannedCall[] | null; ownExamplesMicros?: number }>;

export interface ExpectedCostEstimator {
  expectedCost(ask: ExpectedAsk): Promise<ExpectedFigure>;
}

/** The finished runs of one kind needed before they are trusted. */
const MIN_RUNS = 5;
/** The runs one kind's sample holds, newest first, and the runs of one owner it may hold. */
const SAMPLE_SIZE = 20;
const MAX_PER_OWNER = 3;
/** The most of each 0243's `ledger.read_expected_samples` reads (it refuses more). */
const SAMPLE_SIZE_LIMIT = 20;
const PER_OWNER_LIMIT = 5;
/** How far back the runs and the calls are read. */
const RUN_LOOKBACK_MS = 60 * 24 * 60 * 60 * 1_000;
const CALL_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1_000;
/** The most calls read for the table. */
const CALL_ROWS_MAX = 20_000;
/** The answered calls of one kind on one AI (or of one kind, or of any kind) needed before their median is used. */
const MIN_CALLS = 3;
/**
 * How long one process keeps a family's sample and the call table fresh. Past that the last good one is still answered at once while
 * one read refreshes it behind; only a process that has none yet waits, at most the read's own time (`boundedRead`).
 */
const SAMPLE_CACHE_MS = 60_000;
const CALL_CACHE_MS = 5 * 60_000;
/**
 * The most one read may take, the wait for a connection included, before it is stopped; the estimator then keeps its last good figure.
 */
const SAMPLE_READ_TIMEOUT_MS = 1_500;
const CALL_READ_TIMEOUT_MS = 3_000;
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

/** A family's key; a family that is not well formed is refused. */
export function expectedFamilyKey(family: ExpectedKindFamily): string {
  if ((family?.planTier !== "free" && family?.planTier !== "premium") || !(DEBATE_SHAPE_PLAN_KEYS as readonly string[]).includes(family.panel)
    || !wholeAtLeast(family.depth, 1) || !DepthModeSchema.safeParse(family.depthMode).success || !ScrutinySchema.safeParse(family.scrutiny).success
    || !AnswerLengthSchema.safeParse(family.answerLength).success || typeof family.web !== "boolean"
    || (family.origin !== "START" && family.origin !== "DIG")) invalid();
  return `${family.planTier}|${family.panel}|${family.depth}|${family.depthMode}|${family.scrutiny}|${family.answerLength}`
    + `|${family.web ? "web" : "noweb"}|${family.origin}`;
}

/** A kind's key: its family's and its paths; a kind that is not well formed is refused. */
export function expectedKindKey(kind: ExpectedRunKind): string {
  if (!wholeAtLeast(kind?.paths, 1) || kind.paths > PATHS_MOST) invalid();
  return `${expectedFamilyKey(kind)}|${kind.paths}`;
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
 * The kinds of call no debate made before this release, and the kind each is priced as while it has no calls of its own: an attack on
 * the end game reads and answers as an answer check does, and every answered call together, most of them small, would be too low for it.
 * The two calls on a thing left open stand in the place of a held round's reply and defence, and are priced as those until they have their own.
 */
const STAND_IN_KINDS: Readonly<Record<string, string>> = Object.freeze({ "ENDGAME:ATTACK": "POST_COMPOSE_R9:EVALUATOR",
  "LEFTOVER:ATTACK": "JUDGE:points", "LEFTOVER:REPLY": "JUDGE:points" });

/**
 * The call table from recent answered calls. A kind on one AI is priced from its own calls once it has MIN_CALLS of them; else the
 * nearest stored figure: the same kind on every AI together, then every answered call together, each from MIN_CALLS calls.
 * Calls spread over several AIs are priced as the mean of each AI's figure. Null only with no usable call at all.
 * A kind in STAND_IN_KINDS is priced at its stand-in's figures until it has its own.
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
    const standIn = STAND_IN_KINDS[kind];
    if (standIn !== undefined) {
      const figure = one(standIn, model);
      return figure === null || figure.from === "ANY" ? figure : Object.freeze({ ...figure, from: "KIND" as const });
    }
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

/**
 * Widens a band to at least the given hundredths of the typical figure, adds `possible` (micro-units of calls that may be made) to its high
 * end and `lift` to all three, caps them, and keeps low <= typical <= high.
 */
function banded(raw: Readonly<{ typical: number; low: number; high: number }>, lowMost: number, highLeast: number, maximumMicros: number,
  basis: ExpectedBasis, measuredRuns: number, possible: (high: number) => number, lift = 0): ExpectedFigure {
  const capped = (micros: number): number => Math.max(1, Math.min(maximumMicros, Math.round(micros + lift)));
  const typicalMicros = capped(raw.typical);
  const lowMicros = Math.min(typicalMicros, capped(Math.min(raw.low, (raw.typical * lowMost) / 100)));
  const high = Math.max(raw.high, (raw.typical * highLeast) / 100);
  const highMicros = Math.max(typicalMicros, capped(high + possible(high)));
  return Object.freeze({ typicalMicros, lowMicros, highMicros, basis, measuredRuns });
}

/**
 * The expected figure from a kind's measured runs, the debate's plan and the call table (see the module's comment). `samples`: what
 * each recent finished run of the kind was charged. `fallbackTypicalMicros`: the start constants' figure for this debate. Neither knows
 * the end game's calls, so the plan's are added to both; the calls it may not need go on the high member alone, whatever that rests on.
 * A measured debate that argues every extra round, where others of its kind hold some, is lifted by what those may lack (`liftOf`).
 */
export function expectedFigureOf(input: Readonly<{
  samples: readonly number[];
  plan: readonly PlannedCall[] | null;
  table: CallCostTable;
  maximumMicros: number;
  fallbackTypicalMicros: number;
  ownExamplesMicros?: number;
}>): ExpectedFigure {
  if (!wholeAtLeast(input.maximumMicros, 1) || !wholeAtLeast(input.fallbackTypicalMicros, 1)) invalid();
  const ownExamples = input.ownExamplesMicros ?? 0;
  if (!wholeAtLeast(ownExamples, 0)) invalid();
  for (const cost of input.samples) if (!wholeAtLeast(cost, 0)) invalid();
  const plan = input.plan?.filter((call) => call.possible !== true) ?? null;
  const maybe = input.plan?.filter((call) => call.possible === true) ?? [];
  const possible = (high: number): number => possibleMicros(high, maybe, plan ?? [], input.table);
  if (input.samples.length >= MIN_RUNS) {
    const figure = figureOf(input.samples);
    const measured = withEndGame({ typical: figure.medianMicros, low: figure.lowMicros, high: figure.highMicros }, plan, input.table);
    return banded(measured, MEASURED_LOW_HUNDREDTHS, MEASURED_HIGH_HUNDREDTHS, input.maximumMicros, "MEASURED", input.samples.length, possible,
      liftOf(measured.typical, plan, input.table));
  }
  const fromPlan = plan === null ? null : planFigureOf(plan, input.table);
  const raw = fromPlan ?? withEndGame({ typical: input.fallbackTypicalMicros, low: input.fallbackTypicalMicros, high: input.fallbackTypicalMicros },
    plan, input.table);
  return banded(raw, FIRST_LOW_HUNDREDTHS, FIRST_HIGH_HUNDREDTHS, input.maximumMicros, "FIRST", 0, (high) => possible(high) + ownExamples);
}

type RawFigure = Readonly<{ typical: number; low: number; high: number }>;

/** Calls, the ones held back among them: a figure from the start constants, or from debates before the holding, is of a debate that made them. */
function countOf(calls: readonly PlannedCall[]): number {
  return calls.reduce((sum, call) => sum + call.calls + (call.heldBack ?? 0), 0);
}

/**
 * What the calls a debate may make (`maybe`) add to its high figure: each at its high price in the table; with no recent call to price
 * them by, the share of `high` they are of the calls it surely makes (`plan`).
 */
function possibleMicros(high: number, maybe: readonly PlannedCall[], plan: readonly PlannedCall[], table: CallCostTable): number {
  if (maybe.length === 0) return 0;
  return planFigureOf(maybe, table)?.high ?? (high * countOf(maybe)) / Math.max(1, countOf(plan));
}

/**
 * A figure that does not know the end game, with the plan's end-game calls added: each at its price in the table; with no recent call to
 * price them by, the share they are of the debate's planned calls. A plan with none: the figure as it is.
 */
function withEndGame(figure: RawFigure, plan: readonly PlannedCall[] | null, table: CallCostTable): RawFigure {
  const added = (plan ?? []).filter((call) => call.endGame === true);
  if (added.length === 0) return figure;
  const priced = planFigureOf(added, table);
  if (priced !== null) return { typical: figure.typical + priced.typical, low: figure.low + priced.low, high: figure.high + priced.high };
  const all = countOf(plan ?? []);
  const share = all / Math.max(1, all - countOf(added));
  return { typical: figure.typical * share, low: figure.low * share, high: figure.high * share };
}

/**
 * What finished debates of the kind may lack of this one, which argues every extra round (`PlannedCall.othersHold`): what their usual cost
 * lies below the price of its own planned calls, at most the price of the calls the others hold. 0 for any other debate, for one measured at
 * its plan's price or above, and with no recent call to price by.
 */
function liftOf(typical: number, plan: readonly PlannedCall[] | null, table: CallCostTable): number {
  const others = (plan ?? []).flatMap((call) => call.othersHold === undefined ? [] : [{ ...call, calls: call.othersHold }]);
  if (others.length === 0) return 0;
  const [whole, held] = [planFigureOf(plan!, table), planFigureOf(others, table)];
  return whole === null || held === null ? 0 : Math.max(0, Math.min(whole.typical - typical, held.typical));
}

/** The plan priced call by call; null when the table has no call at all to price it with, or the plan is empty. */
function planFigureOf(plan: readonly PlannedCall[], table: CallCostTable): RawFigure | null {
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
  /** The sizes admission resolves for it (`resolveDebateShapeV2`): its paths, where they come from, its list writers and gap rounds. */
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
  /** A dig's level (1 for a dig of the first debate): the paths above it its climb rewrites. 1 for a start. */
  digLevel: number;
  /**
   * The end game (design 2026-12-22), a first debate only: the person asked for a thing, so the main answer's calls give it. `attackers`: how
   * many AIs attack it (0..3; 0 on Free), `attackerModels` the AIs they are of (never empty with an attacker). Absent: no end game.
   */
  endGame?: Readonly<{ attackers: number; attackerModels: readonly string[] }>;
  /**
   * Stage 2, Task 35a: a debate with an end game that argues every extra round all the same (true only): one model alone takes part. Absent, with
   * an end game: half of them, rounded up, are held for what is left open (`heldScrutinyRoundsOf`). Its measured figure is never
   * lifted (`PlannedCall.othersHold`): where the panel has one model alone, no debate of its kind holds a round.
   */
  arguesEveryRound?: true;
  /**
   * The settings version it is asked under writes end games, so a first debate of its kind that writes an answer holds half of its extra rounds.
   * Read only for a first debate with no end game of its own. Absent: no debate holds any, and its measured figure is never lifted.
   */
  answersHoldRounds?: true;
  /**
   * A dig of a debate that has an end game (a dig only): the update writes the whole answer again. On a paid plan it may be repaired once and
   * checked once more, on Free repaired once. Absent: the ordinary update.
   */
  endGameUpdate?: true;
  /**
   * Stage 2: a dig that itself works for the thing the person asked for (a dig only; the settings version it is asked under writes end games).
   * Code may send its path's text back once. Absent: it never does.
   */
  digEndGame?: true;
}>;

/**
 * THE DEBATE'S PLANNED CALLS at their typical count (the call sites the gates' estimate enumerates, each once, never its worst case),
 * by family (`EXPECTED_PLAN_FAMILIES` names every family the runner makes and why FIRST counts it or leaves it out):
 * - every path's position, its points (with the deeper rounds and the scrutiny exchanges), the panel's graders and one review on every
 *   point; a run that builds its own list (RUN_BUILT, a dig with no pick among them) its list writers, their merge and its choose; the
 *   gap rounds; engine 2's comparing judges and look-ups; each path's answer so far once (a writer and a checker);
 * - a first debate's main answer and its story (a writer and a checker each) and the story's charts;
 * - a dig's own rewrite (a writer and a checker) and, on a paid plan, the suggestions of what to dig next on each of its paths and on
 *   the path it rewrote; its climb (a writer and a checker for each of the `digLevel - 1` paths above it); and the main answer's update
 *   (a writer and a checker), and, for a dig of a debate that has an end game (`endGameUpdate`), marked as the end game's: on a paid plan
 *   one repair and one check of the repair, whether or not it is needed; on Free its one possible repair;
 * - with a web part: its planner, every planned search, reader 1's batches, on a dig's Quick look the choice of pages each path reads
 *   whole, the pick and readers 2 and 3;
 * - a first debate with an end game: half of its extra scrutiny rounds are held (unless `arguesEveryRound`), so their exchanges leave the points,
 *   the scores and the reviews, and each makes place for one thing left open, argued in two calls (`LEFTOVER:`) that nobody scores or reviews;
 * - an end game (`endGame`), its calls marked so: the main answer's writer and checker above write and check it; a paid plan adds each
 *   attacker once, one repair and one check of the repair, whether or not it is needed; Free adds its one possible repair (a writer, no
 *   check of it), marked `possible`: in the high figure only. On every plan code may send each path's answer so far back to its writer once,
 *   and a dig that works for an end game (`digEndGame`) its own rewrite: one writer call each, marked `possible` too.
 * A loop's later rounds, another repair, a backup and a retry are left to the high figure's band, and to the measured runs once there are five.
 */
export function plannedCallsOfPathDebate(debate: PlannedDebate): readonly PlannedCall[] {
  if (!wholeAtLeast(debate.depth, 1) || !wholeAtLeast(debate.comparingJudges, 0) || !wholeAtLeast(debate.investigations, 0)
    || (debate.origin !== "START" && debate.origin !== "DIG") || !wholeAtLeast(debate.digLevel, 1)
    || !Array.isArray(debate.panelModels) || debate.panelModels.length === 0
    || (debate.endGame !== undefined && (debate.origin !== "START" || !wholeAtLeast(debate.endGame.attackers, 0) || debate.endGame.attackers > 3
      || !Array.isArray(debate.endGame.attackerModels) || (debate.endGame.attackers > 0 && debate.endGame.attackerModels.length === 0)))) invalid();
  const counts = debateShapeSiteCountsV2(debate.shape, debate.depth);
  const panel = debate.panelModels;
  const plan: PlannedCall[] = [];
  const add = (kind: string, calls: number, models: readonly string[] = [], endGame = false, heldBack = 0, othersHold = 0): void => {
    if (calls > 0) plan.push(Object.freeze({ kind, calls, models: Object.freeze([...models]), ...(endGame ? { endGame: true as const } : {}),
      ...(heldBack > 0 ? { heldBack } : {}), ...(othersHold > 0 ? { othersHold } : {}) }));
  };
  /** Calls the end game may turn out not to need: in the high figure only. */
  const maybe = (kind: string, calls: number): void => {
    plan.push(Object.freeze({ kind, calls, models: Object.freeze([]), endGame: true, possible: true }));
  };
  const paths = debate.shape.paths;
  add("JUDGE:root", counts.positionNodes, panel);
  // The exchanges of the held rounds, each a place for one leftover: a reply and a defence, their scores and their reviews are not asked for.
  const heldPlaces = heldScrutinyRoundsOf(debate.shape.scrutinyRoundsPerPoint) * debate.shape.scrutinyPointsPerDebate;
  const places = debate.endGame === undefined || debate.arguesEveryRound === true ? 0 : heldPlaces;
  const held = 2 * places;
  // The same exchanges, argued here and held by the debates of its kind that write an answer. A dig never holds any, and its kind is its own.
  const others = debate.origin === "START" && debate.endGame === undefined && debate.answersHoldRounds === true ? 2 * heldPlaces : 0;
  add("JUDGE:points", counts.nodes - counts.positionNodes - held, panel, false, held, others);
  add("PANEL", (counts.nodes - held) * debate.shape.graders, panel, false, held * debate.shape.graders, others * debate.shape.graders);
  add("JUDGE:review", counts.nodes - held, panel, false, held, others);
  add("LEFTOVER:ATTACK", places, panel);
  add("LEFTOVER:REPLY", places, panel);
  // The map's sites: a run's own list (its writers, their merge, its choose), then the gap rounds (debateShapeSiteCountsV2's mapSites).
  const ownList = debate.shape.pathsSource === "RUN_BUILT";
  add("MAP:list", ownList ? debate.shape.runListWriters : 0, panel);
  add("MAP:merge", ownList ? 1 : 0, panel);
  add("MAP:choose", ownList ? 1 : 0, panel);
  add("MAP:gap-paths", debate.shape.gapRounds, panel);
  add("VERDICT:judge", debate.comparingJudges, panel);
  add("VERDICT:investigate", debate.investigations, panel);
  add("PATH_OUTCOME:WRITER", paths);
  add("PATH_OUTCOME:CHECKER", paths);
  if (debate.origin === "START") {
    add("COMPOSER:SYNTHESIZER", 1);
    add("POST_COMPOSE_R9:EVALUATOR", 1);
    if (debate.endGame !== undefined && debate.shape.plan === "free") {
      maybe("COMPOSER:SYNTHESIZER", 1);
    } else if (debate.endGame !== undefined) {
      add("COMPOSER:SYNTHESIZER", 1, [], true);
      add("POST_COMPOSE_R9:EVALUATOR", 1, [], true);
      add("ENDGAME:ATTACK", debate.endGame.attackers, debate.endGame.attackerModels, true);
    }
    if (debate.endGame !== undefined) maybe("PATH_OUTCOME:WRITER", paths);
    add("STORY:STORYTELLER", 1);
    add("STORY:CHECKER", 1);
    add("STORY:CHARTS", 1);
  } else {
    add("PATH_REWRITE:WRITER", 1);
    add("PATH_REWRITE:CHECKER", 1);
    add("PATH_REWRITE:SUGGEST", debate.shape.plan === "free" ? 0 : paths + 1);
    add("PATH_CLIMB:WRITER", debate.digLevel - 1);
    add("PATH_CLIMB:CHECKER", debate.digLevel - 1);
    add("ANSWER_UPDATE:ANSWER", 1);
    add("ANSWER_UPDATE:ANSWER_CHECK", 1);
    if (debate.endGameUpdate === true && debate.shape.plan === "free") {
      maybe("ANSWER_UPDATE:ANSWER", 1);
    } else if (debate.endGameUpdate === true) {
      add("ANSWER_UPDATE:ANSWER", 1, [], true);
      add("ANSWER_UPDATE:ANSWER_CHECK", 1, [], true);
    }
    if (debate.digEndGame === true) maybe("PATH_REWRITE:WRITER", 1);
  }
  const web = debate.web;
  if (web !== null) {
    add("WEB:plan", web.plannerCalls);
    add("WEB_SEARCH", web.searches);
    add("WEB:read1", web.readerOneBatchesPerPack * web.packs);
    add("WEB:prepick", debate.origin === "DIG" && web.depth === "QUICK" ? web.packs : 0);
    add("WEB:pick", web.pickCalls);
    add("WEB:read-top", web.topReaderCalls);
  }
  return Object.freeze(plan);
}

/** How FIRST treats one family of call: counted under a kind of its plan, or left out, with why. */
export type ExpectedPlanTreatment = Readonly<{ counted: string }> | Readonly<{ leftOut: string }>;

const LATER_ROUND = "a loop's later round or a second try, sent only after the first was refused: left to the high figure";
const NOT_THE_RUNS = "charged before the run exists or outside it, never the run's own work";
const NO_CALL = "a charge with no call on record: there is no kind of call to price it by";

/**
 * EVERY FAMILY OF CALL the site makes (packages/budget cost-readout.ts `COST_STEP_WORDS`, and the call sites in the runner's, the api's,
 * the map's, the kernel's and the story's sources) and how the first figure treats it. tests/architecture/expected-plan-families.test.ts fails when the runner names a
 * family this list does not, so a new kind of call is never silently left out of the first figure.
 */
export const EXPECTED_PLAN_FAMILIES: Readonly<Record<string, ExpectedPlanTreatment>> = Object.freeze({
  "JUDGE": { counted: "JUDGE:root" },
  "JUDGE:root": { counted: "JUDGE:root" },
  "JUDGE:defender": { counted: "JUDGE:points" },
  "JUDGE:critic": { counted: "JUDGE:points" },
  "JUDGE:cross-root": { leftOut: "positions answering each other belong to a debate before paths; a path debate has no cross replies" },
  "PANEL": { counted: "PANEL" },
  "JUDGE:review": { counted: "JUDGE:review" },
  "VERDICT:judge": { counted: "VERDICT:judge" },
  "VERDICT:investigate": { counted: "VERDICT:investigate" },
  "STOPPING:round": { leftOut: "a step of the propagation the ledger records, not an AI call: never charged" },
  "MAP:list": { counted: "MAP:list" },
  "MAP:merge": { counted: "MAP:merge" },
  "MAP:choose": { counted: "MAP:choose" },
  "MAP:gap": { leftOut: "the gap round of a debate before paths; a path debate's is MAP:gap-paths" },
  "MAP:gap-paths": { counted: "MAP:gap-paths" },
  "MAP:angles": { leftOut: "the angles of a debate before paths; a path debate's paths come from its menu or from its own list writers" },
  "MAP:check": { leftOut: "engine 2's answer check, a call only when the map opens a debate before paths; none on a path debate" },
  "WEB:plan": { counted: "WEB:plan" },
  "WEB:read1": { counted: "WEB:read1" },
  "WEB:pick": { counted: "WEB:pick" },
  "WEB:prepick": { counted: "WEB:prepick" },
  "WEB:read-top": { counted: "WEB:read-top" },
  "WEB_RESEARCHED:read1": { leftOut: "a page the person adds later: not part of the debate as it is asked" },
  "WEB_RESEARCHED:read-top": { leftOut: "a page the person adds later: not part of the debate as it is asked" },
  "WEB_SEARCH": { counted: "WEB_SEARCH" },
  "PATH_OUTCOME:WRITER": { counted: "PATH_OUTCOME:WRITER" },
  "PATH_OUTCOME:CHECKER": { counted: "PATH_OUTCOME:CHECKER" },
  // The end game, stage 1: the answer's writer and checker give and check the thing asked for, and its attackers are a family of their
  // own. A dig's update writes and checks it again on the update's own two.
  "ENDGAME:ATTACK": { counted: "ENDGAME:ATTACK" },
  // Stage 2, Task 35a: what the debate left open, argued in the place of the extra rounds it holds back.
  "LEFTOVER:ATTACK": { counted: "LEFTOVER:ATTACK" },
  "LEFTOVER:REPLY": { counted: "LEFTOVER:REPLY" },
  "COMPOSER:SYNTHESIZER": { counted: "COMPOSER:SYNTHESIZER" },
  "POST_COMPOSE_R9:EVALUATOR": { counted: "POST_COMPOSE_R9:EVALUATOR" },
  "REPAIR:STRUCTURE": { leftOut: "a broken reply put back into its form, only after a broken reply: left to the high figure" },
  "RUN": { leftOut: NO_CALL },
  "RUN_UNANSWERED": { leftOut: "a call sent and never answered: no person is charged for it" },
  "STORY": { leftOut: NO_CALL },
  "STORY:STORYTELLER": { counted: "STORY:STORYTELLER" },
  "STORY:CHECKER": { counted: "STORY:CHECKER" },
  "STORY:CHARTS": { counted: "STORY:CHARTS" },
  "STORY_UNANSWERED": { leftOut: "a call sent and never answered: no person is charged for it" },
  "PATH_REWRITE": { leftOut: NO_CALL },
  "PATH_REWRITE:WRITER": { counted: "PATH_REWRITE:WRITER" },
  "PATH_REWRITE:CHECKER": { counted: "PATH_REWRITE:CHECKER" },
  "PATH_REWRITE:SUGGEST": { counted: "PATH_REWRITE:SUGGEST" },
  "PATH_CLIMB": { leftOut: NO_CALL },
  "PATH_CLIMB:WRITER": { counted: "PATH_CLIMB:WRITER" },
  "PATH_CLIMB:CHECKER": { counted: "PATH_CLIMB:CHECKER" },
  "ANSWER_UPDATE": { leftOut: NO_CALL },
  "ANSWER_UPDATE:ANSWER": { counted: "ANSWER_UPDATE:ANSWER" },
  "ANSWER_UPDATE:ANSWER_ASKED": { leftOut: "the update's writer asking to see paths it was not given: a second writer call only then, left to the high figure" },
  "ANSWER_UPDATE:ANSWER_CHECK": { counted: "ANSWER_UPDATE:ANSWER_CHECK" },
  "INVESTIGATION_REPORT": { leftOut: "the final report, a step of its own after the debate: never the debate's own work" },
  "INVESTIGATION_REPORT:ANSWER": { leftOut: "the final report, a step of its own after the debate: never the debate's own work" },
  "INVESTIGATION_REPORT:ANSWER_ASKED": { leftOut: "the final report, a step of its own after the debate: never the debate's own work" },
  "INVESTIGATION_REPORT:ANSWER_CHECK": { leftOut: "the final report, a step of its own after the debate: never the debate's own work" },
  "INVESTIGATION_REPORT:STORY": { leftOut: "the final report, a step of its own after the debate: never the debate's own work" },
  "INVESTIGATION_REPORT:STORY_CHECK": { leftOut: "the final report, a step of its own after the debate: never the debate's own work" },
  "INVESTIGATION_REPORT:GRAPHIC": { leftOut: "the final report, a step of its own after the debate: never the debate's own work" },
  "CONTRIBUTION_CHECK": { leftOut: NO_CALL },
  "CONTRIBUTION_CHECK:CHECKER": { leftOut: "the check of a dig on someone else's public debate, which the ask does not plan: one call, left to the high figure" },
  "PUBLIC_REPORT": { leftOut: "a report asked on a public debate: its own step, charged under its own source" },
  "PUBLIC_REPORT:ANSWER": { leftOut: "a report asked on a public debate: its own step, charged under its own source" },
  "PUBLIC_REPORT:ANSWER_ASKED": { leftOut: "a report asked on a public debate: its own step, charged under its own source" },
  "PUBLIC_REPORT:ANSWER_CHECK": { leftOut: "a report asked on a public debate: its own step, charged under its own source" },
  "PUBLIC_REPORT:STORY": { leftOut: "a report asked on a public debate: its own step, charged under its own source" },
  "PUBLIC_REPORT:STORY_CHECK": { leftOut: "a report asked on a public debate: its own step, charged under its own source" },
  "SYNTHESIS_CHECK": { leftOut: "the safety check of an answer: the site's, never charged to the person" },
  "LANGUAGE_CHECK": { leftOut: NOT_THE_RUNS },
  "QUESTION_CHECK": { leftOut: NOT_THE_RUNS },
  "ASK_CLARIFY": { leftOut: NOT_THE_RUNS },
  "PRE_START": { leftOut: NOT_THE_RUNS },
  "START": { leftOut: NOT_THE_RUNS },
  "START:angles": { leftOut: NOT_THE_RUNS },
  "START:list": { leftOut: NOT_THE_RUNS },
  "START:merge": { leftOut: NOT_THE_RUNS },
  "START:merge-late": { leftOut: NOT_THE_RUNS },
  "START:combine": { leftOut: NOT_THE_RUNS },
  "START:fit": { leftOut: NOT_THE_RUNS },
  "ASK:roster": { leftOut: "the note of which roster the ask gave a run: a record kept under a call site's key, never a call of any AI" },
  "SUPPORT": { leftOut: NOT_THE_RUNS }
});

/**
 * EVERY KIND OF CALL the gates' estimate enumerates (apps/api/src/preview-budget-estimate.ts `PreviewCallType`, and its web part's
 * roles, `webCallTokens`) and the families the first figure counts it under, or why it leaves it out. The same architecture test fails
 * when the gates name a kind this list does not.
 */
export const EXPECTED_GATE_CALLS: Readonly<Record<string, Readonly<{ counted: readonly string[] }> | Readonly<{ leftOut: string }>>> = Object.freeze({
  DEBATE: { counted: ["JUDGE:root", "JUDGE:points", "PANEL", "JUDGE:review", "LEFTOVER:ATTACK", "LEFTOVER:REPLY", "MAP:list", "MAP:choose", "MAP:gap-paths",
    "VERDICT:judge", "VERDICT:investigate"] },
  ANSWER_WRITER: { counted: ["COMPOSER:SYNTHESIZER"] },
  ANSWER_CHECKER: { counted: ["POST_COMPOSE_R9:EVALUATOR"] },
  // An end game's attackers (its receipt's `serve_leg.attack_sites`).
  END_GAME_ATTACK: { counted: ["ENDGAME:ATTACK"] },
  MAP_MERGE: { counted: ["MAP:merge"] },
  MAP_CHOOSE: { counted: ["MAP:choose"] },
  STORYTELLER: { counted: ["STORY:STORYTELLER"] },
  STORYTELLER_RETRY: { leftOut: LATER_ROUND },
  STORY_CHECKER: { counted: ["STORY:CHECKER"] },
  STORY_CHECKER_RETRY: { leftOut: LATER_ROUND },
  STRUCTURE_REPAIR: { leftOut: "a broken reply put back into its form, only after a broken reply: left to the high figure" },
  PATH_OUTCOME_WRITER: { counted: ["PATH_OUTCOME:WRITER"] },
  PATH_OUTCOME_CHECKER: { counted: ["PATH_OUTCOME:CHECKER"] },
  PROBE: { leftOut: "a health check of an AI: never charged to a person's month" },
  UNBILLED_RETRY: { leftOut: "a call the gate proved unbilled, sent again: it costs nothing" },
  readerOne: { counted: ["WEB:read1"] },
  pick: { counted: ["WEB:pick"] },
  topReaders: { counted: ["WEB:read-top"] },
  planner: { counted: ["WEB:plan"] },
  pack: { leftOut: "not a call: a pack is read inside the arguing calls, whose real charges already hold it" }
});

/** One kept read: its value, when it was read, and the read under way (only one at a time). */
type Kept<T> = { at: number; value: T | null; pending: Promise<T> | null };

/**
 * The expected figure from recent real charges. Per process, a family's sample (every width of a kind, one read) is fresh for
 * SAMPLE_CACHE_MS and the call table for CALL_CACHE_MS; past that the last good one is answered at once while one read refreshes it
 * behind, and a read that fails keeps it. Only a process with none yet waits, at most the slower read's own statement time (the two
 * reads go together).
 */
export class RecentChargesExpectedEstimator implements ExpectedCostEstimator {
  readonly #samples: ExpectedRunSampleSource;
  readonly #calls: CallChargeSource;
  readonly #maximumMicros: number;
  readonly #start: CostEstimateStartPolicy | null;
  readonly #clock: () => Date;
  readonly #families = new Map<string, Kept<ReadonlyMap<number, readonly number[]>>>();
  readonly #table: Kept<CallCostTable> = { at: 0, value: null, pending: null };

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
    expectedKindKey(ask.kind);
    const now = this.#clock().getTime();
    const { paths, ...family } = ask.kind;
    const familyKey = expectedFamilyKey(family);
    let kept = this.#families.get(familyKey);
    if (kept === undefined) {
      kept = { at: 0, value: null, pending: null };
      this.#families.set(familyKey, kept);
    }
    // The call table is asked for beside the sample, so a process with neither yet waits for the slower of the two reads, not their sum;
    // it is used when the kind is short of measured runs, a failure it brings then being the caller's, and to price an end game's calls on
    // top of measured runs, which stand without it (their share of the debate's calls answers), or their lift (`liftOf`).
    const tableRead = this.#fresh(this.#table, now, CALL_CACHE_MS, async () => callCostTableOf(await this.#calls.readCallCharges({
      since: new Date(now - CALL_LOOKBACK_MS), limit: CALL_ROWS_MAX })));
    tableRead.catch(() => undefined);
    const byWidth = await this.#fresh(kept, now, SAMPLE_CACHE_MS, () => this.#samples.readExpectedRunSamples({
      family, since: new Date(now - RUN_LOOKBACK_MS), perPaths: SAMPLE_SIZE, perOwner: MAX_PER_OWNER }));
    const samples = byWidth.get(paths) ?? [];
    const fallbackTypicalMicros = Math.max(1, typicalStartPerPathMicros(ask.kind, this.#start) * paths);
    const none = callCostTableOf([]);
    const table = samples.length < MIN_RUNS ? await tableRead
      : ask.plan?.some((call) => call.endGame === true || call.othersHold !== undefined) === true ? await tableRead.catch(() => none) : none;
    return expectedFigureOf({ samples, plan: ask.plan, table, maximumMicros: this.#maximumMicros, fallbackTypicalMicros,
      ...(ask.ownExamplesMicros === undefined ? {} : { ownExamplesMicros: ask.ownExamplesMicros }) });
  }

  /** A kept read: fresh, or the last good one while one read refreshes it, or (none yet) that read itself. */
  #fresh<T>(kept: Kept<T>, now: number, keepMs: number, read: () => Promise<T>): Promise<T> {
    return freshKept(kept, now, keepMs, read);
  }
}

/** A kept read: fresh, or the last good one while one read refreshes it, or (none yet) that read itself. */
function freshKept<T>(kept: Kept<T>, now: number, keepMs: number, read: () => Promise<T>): Promise<T> {
  if (kept.value !== null && now - kept.at < keepMs) return Promise.resolve(kept.value);
  if (kept.pending === null) {
    const pending = read().then((value) => {
      kept.value = value;
      kept.at = now;
      return value;
    }).finally(() => {
      if (kept.pending === pending) kept.pending = null;
    });
    kept.pending = pending;
    // A refresh behind the last good value that fails is not an unhandled failure: the last good value stays.
    if (kept.value !== null) pending.catch(() => undefined);
  }
  return kept.value !== null ? Promise.resolve(kept.value) : kept.pending;
}

/**
 * HOW LONG A DEBATE USUALLY TAKES until its answer is ready (UX review finding 22, design C of 14 Dec 2026): "Usually ready in 4 to 7
 * minutes." Measured, never guessed (the waiting card's law, wait-f8): from the same finished runs of the same KIND the expected figure
 * is measured from (0270's ledger.read_expected_ready_samples: 0243's runs, each with the seconds from its first AI call to the end of
 * its last call before its story). From MIN_RUNS runs of the kind at that width: low is the 10th percentile, rounded down to whole
 * minutes (at least 1), high the 90th, rounded up (never below low); both at most READY_MINUTES_MOST. Fewer runs: none (null).
 */
export type ReadyMinutesFigure = Readonly<{ lowMinutes: number; highMinutes: number; measuredRuns: number }>;

export interface ExpectedReadySampleSource {
  /**
   * The seconds each recent finished run of `family` took until its answer was ready, by its number of paths (1 to 8), newest first,
   * at most `perPaths` of one width and `perOwner` of one owner and width.
   */
  readExpectedReadySamples(input: Readonly<{ family: ExpectedKindFamily; since: Date; perPaths: number; perOwner: number }>):
    Promise<ReadonlyMap<number, readonly number[]>>;
}

export interface ExpectedReadyEstimator {
  /** The minutes a debate of `kind` usually takes until its answer is ready; null while fewer than MIN_RUNS of its kind finished. */
  readyMinutes(kind: ExpectedRunKind): Promise<ReadyMinutesFigure | null>;
}

/** The most minutes a figure names: six hours, the longest run 0270 reads. */
const READY_MINUTES_MOST = 360;

/** The figure from the seconds of a kind's finished runs at one width (see `ReadyMinutesFigure`); null with fewer than MIN_RUNS. */
export function readyMinutesOf(seconds: readonly number[]): ReadyMinutesFigure | null {
  for (const value of seconds) if (!wholeAtLeast(value, 1)) invalid();
  if (seconds.length < MIN_RUNS) return null;
  const sorted = sortedOf(seconds);
  const lowMinutes = Math.min(READY_MINUTES_MOST, Math.max(1, Math.floor(rankOf(sorted, LOW_RANK_HUNDREDTHS) / 60)));
  const highMinutes = Math.min(READY_MINUTES_MOST, Math.max(lowMinutes, Math.ceil(rankOf(sorted, HIGH_RANK_HUNDREDTHS) / 60)));
  return Object.freeze({ lowMinutes, highMinutes, measuredRuns: seconds.length });
}

/**
 * The ready minutes from the recent finished runs. Per process, a family's sample (every width of a kind, one read) is fresh for
 * SAMPLE_CACHE_MS; past that the last good one is answered at once while one read refreshes it behind, as the expected figure's.
 */
export class RecentRunsReadyEstimator implements ExpectedReadyEstimator {
  readonly #samples: ExpectedReadySampleSource;
  readonly #clock: () => Date;
  readonly #families = new Map<string, Kept<ReadonlyMap<number, readonly number[]>>>();

  constructor(options: Readonly<{ samples: ExpectedReadySampleSource; clock?: () => Date }>) {
    this.#samples = options.samples;
    this.#clock = options.clock ?? (() => new Date());
  }

  async readyMinutes(kind: ExpectedRunKind): Promise<ReadyMinutesFigure | null> {
    expectedKindKey(kind);
    const now = this.#clock().getTime();
    const { paths, ...family } = kind;
    const familyKey = expectedFamilyKey(family);
    let kept = this.#families.get(familyKey);
    if (kept === undefined) {
      kept = { at: 0, value: null, pending: null };
      this.#families.set(familyKey, kept);
    }
    const byWidth = await freshKept(kept, now, SAMPLE_CACHE_MS, () => this.#samples.readExpectedReadySamples({
      family, since: new Date(now - RUN_LOOKBACK_MS), perPaths: SAMPLE_SIZE, perOwner: MAX_PER_OWNER }));
    return readyMinutesOf(byWidth.get(paths) ?? []);
  }
}

function sampleNumber(value: unknown, least: number): number {
  const number = typeof value === "string" ? Number(value) : value;
  if (!wholeAtLeast(number, least)) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_UNREPRESENTABLE");
  return number;
}

/** A read that did not end within its time: the last good figure answers, as for any failed read. */
const EXPECTED_READ_TIMEOUT = "EXPECTED_READ_TIMEOUT";

/**
 * `work` when it settles within `ms`, else EXPECTED_READ_TIMEOUT at `ms`; what it settles to after that is handed to `late` (a
 * connection given back), and a late refusal is dropped.
 */
function withinTime<T>(work: Promise<T>, ms: number, late: (value: T) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let over = false;
    const timer = setTimeout(() => { over = true; reject(new Error(EXPECTED_READ_TIMEOUT)); }, Math.max(0, ms));
    timer.unref?.();
    work.then((value) => {
      if (over) late(value);
      else { over = true; clearTimeout(timer); resolve(value); }
    }, (error: unknown) => {
      if (!over) { over = true; clearTimeout(timer); reject(error instanceof Error ? error : new Error(String(error))); }
    });
  });
}

/**
 * One read on its own connection inside a read-only transaction, the whole of it within `timeoutMs` from the call: the wait for a
 * connection (a busy pool), then the transaction, whose statements also stop at the time left (`SET LOCAL`, so the bound never outlives
 * it), as the AI cost reads bound theirs. A connection that comes after the time is given straight back; one whose transaction ran out
 * of time or whose rollback failed is not given back to the pool.
 */
async function boundedRead<T>(pool: Pool, timeoutMs: number, read: (client: PoolClient) => Promise<T>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const client = await withinTime(pool.connect(), timeoutMs, (late) => late.release());
  let broken: Error | undefined;
  try {
    const left = deadline - Date.now();
    if (left < 1) throw new Error(EXPECTED_READ_TIMEOUT);
    return await withinTime((async () => {
      await client.query("BEGIN READ ONLY");
      await client.query(`SET LOCAL statement_timeout = '${String(left)}ms'`);
      const value = await read(client);
      await client.query("COMMIT");
      return value;
    })(), left, () => undefined);
  } catch (error) {
    if (error instanceof Error && error.message === EXPECTED_READ_TIMEOUT) broken = error;
    else await client.query("ROLLBACK").catch((rollback: unknown) => { broken = rollback instanceof Error ? rollback : new Error("ROLLBACK_FAILED"); });
    throw error;
  } finally {
    client.release(broken);
  }
}

/**
 * A family's sample through 0243's `ledger.read_expected_samples` (its rules are there: settled, no wall stop, a dig told by what the
 * run is, the person's own-work charge of each run, at most `perOwner` runs of one owner and `perPaths` of one width), every width in
 * one read, bounded by SAMPLE_READ_TIMEOUT_MS. A run that took nothing from its person (each call taken over by the site, as a dig in which
 * they received nothing) is no sample of what the next one takes: it is left out here, as the read leaves out a debate the check removed.
 */
export class PostgresExpectedRunSampleSource implements ExpectedRunSampleSource {
  constructor(private readonly pool: Pool) {}

  async readExpectedRunSamples(input: Readonly<{ family: ExpectedKindFamily; since: Date; perPaths: number; perOwner: number }>):
    Promise<ReadonlyMap<number, readonly number[]>> {
    // Row-level security S01 (X20): the recent runs of every account, read on the pool's cross-account target.
    return crossAccount("X20", async () => {
      expectedFamilyKey(input.family);
      if (!wholeAtLeast(input.perPaths, 1) || input.perPaths > SAMPLE_SIZE_LIMIT) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      if (!wholeAtLeast(input.perOwner, 1) || input.perOwner > Math.min(input.perPaths, PER_OWNER_LIMIT)) {
        throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      }
      const { family } = input;
      const rows = await boundedRead(this.pool, SAMPLE_READ_TIMEOUT_MS, async (client) => (await client.query<{ paths: number; cost_micros: string }>(
        `SELECT paths, cost_micros::text AS cost_micros FROM ledger.read_expected_samples($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::text[], $13::text[])`,
        [family.planTier, family.panel, family.depth, family.depthMode, family.scrutiny, family.answerLength, family.web, family.origin === "DIG",
          input.since, input.perPaths, input.perOwner, [...BUDGET_WALL_STOP_REASONS], [...BUDGET_WALL_STOP_KINDS]])).rows);
      const byWidth = new Map<number, number[]>();
      for (const row of rows) {
        const paths = sampleNumber(row.paths, 1);
        const cost = sampleNumber(row.cost_micros, 0);
        if (cost > 0) byWidth.set(paths, [...(byWidth.get(paths) ?? []), cost]);
      }
      return new Map([...byWidth].map(([paths, costs]) => [paths, Object.freeze(costs)] as const));
    });
  }
}

/**
 * A family's ready seconds through 0270's `ledger.read_expected_ready_samples` (0243's runs and rules, each with the seconds until its
 * answer was ready), every width in one read, bounded by SAMPLE_READ_TIMEOUT_MS.
 */
export class PostgresExpectedReadySampleSource implements ExpectedReadySampleSource {
  constructor(private readonly pool: Pool) {}

  async readExpectedReadySamples(input: Readonly<{ family: ExpectedKindFamily; since: Date; perPaths: number; perOwner: number }>):
    Promise<ReadonlyMap<number, readonly number[]>> {
    // Row-level security S01 (X20): the recent runs of every account, read on the pool's cross-account target.
    return crossAccount("X20", async () => {
      expectedFamilyKey(input.family);
      if (!wholeAtLeast(input.perPaths, 1) || input.perPaths > SAMPLE_SIZE_LIMIT) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      if (!wholeAtLeast(input.perOwner, 1) || input.perOwner > Math.min(input.perPaths, PER_OWNER_LIMIT)) {
        throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      }
      const { family } = input;
      const rows = await boundedRead(this.pool, SAMPLE_READ_TIMEOUT_MS, async (client) => (await client.query<{ paths: number; ready_seconds: number }>(
        `SELECT paths, ready_seconds FROM ledger.read_expected_ready_samples($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::text[], $13::text[])`,
        [family.planTier, family.panel, family.depth, family.depthMode, family.scrutiny, family.answerLength, family.web, family.origin === "DIG",
          input.since, input.perPaths, input.perOwner, [...BUDGET_WALL_STOP_REASONS], [...BUDGET_WALL_STOP_KINDS]])).rows);
      const byWidth = new Map<number, number[]>();
      for (const row of rows) {
        const paths = sampleNumber(row.paths, 1);
        byWidth.set(paths, [...(byWidth.get(paths) ?? []), sampleNumber(row.ready_seconds, 1)]);
      }
      return new Map([...byWidth].map(([paths, seconds]) => [paths, Object.freeze(seconds)] as const));
    });
  }
}

/**
 * UX review finding 24 (design C at the foot of every page, 14 Dec 2026): a person's own running debate as 0274's
 * `ledger.read_own_run_ready_kind` reads it, its kind as 0270 groups the finished runs and the start of its first AI call that is not its
 * story's (null before any call). Each member as stored; `readyByOf` checks them.
 */
export type OwnRunReadyKind = Readonly<{
  planTier: unknown; panel: unknown; depth: unknown; depthMode: unknown; scrutiny: unknown; answerLength: unknown; web: unknown;
  dig: unknown; paths: unknown; firstCallAt: Date | null;
}>;

/** The person's own debate's kind and first call, read inside their own request (null: not theirs, or no such debate). */
export interface OwnRunReadyKindSource {
  readOwnRunReadyKind(ownerRef: string, runId: string): Promise<OwnRunReadyKind | null>;
}

/** 0274's read on the API's request login, inside the person's own request. */
export class PostgresOwnRunReadyKindSource implements OwnRunReadyKindSource {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async readOwnRunReadyKind(ownerRef: string, runId: string): Promise<OwnRunReadyKind | null> {
    const result = await this.pool.query<{ kind: Record<string, unknown> | null }>(
      "SELECT ledger.read_own_run_ready_kind($1::uuid, $2::uuid) AS kind", [ownerRef, runId]);
    const kind = result.rows[0]?.kind ?? null;
    if (kind === null) return null;
    const first = kind.first_call_at;
    const firstCallAt = typeof first === "string" ? new Date(first) : null;
    if (firstCallAt !== null && Number.isNaN(firstCallAt.getTime())) throw new TypeError("OWN_RUN_READY_KIND_UNREPRESENTABLE");
    return Object.freeze({ planTier: kind.plan_tier, panel: kind.panel, depth: kind.depth, depthMode: kind.depth_mode, scrutiny: kind.scrutiny,
      answerLength: kind.answer_length, web: kind.web, dig: kind.dig, paths: kind.paths, firstCallAt });
  }
}

/** A stored number member ("3" or 3) as a whole number, or null. */
function storedWhole(value: unknown): number | null {
  const number = typeof value === "string" && /^\d{1,4}$/u.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) ? number : null;
}

/**
 * When the person's running debate is usually ready: its first AI call plus the high minutes of its kind's figure (the 90th percentile
 * of five or more finished debates of the same kind, `readyMinutesOf`). Measured, never guessed: null before its first call, for a kind
 * that is not well formed (a debate of an older shape), and while fewer than five of its kind finished.
 */
export async function readyByOf(kind: OwnRunReadyKind, estimator: ExpectedReadyEstimator): Promise<Date | null> {
  if (kind.firstCallAt === null) return null;
  const depth = storedWhole(kind.depth);
  const paths = storedWhole(kind.paths);
  if (depth === null || paths === null || typeof kind.dig !== "boolean") return null;
  const run = { planTier: kind.planTier, panel: kind.panel, depth, depthMode: kind.depthMode, scrutiny: kind.scrutiny,
    answerLength: kind.answerLength, web: kind.web, origin: kind.dig ? "DIG" : "START", paths } as ExpectedRunKind;
  try {
    expectedKindKey(run);
  } catch {
    return null;
  }
  const figure = await estimator.readyMinutes(run);
  return figure === null ? null : new Date(kind.firstCallAt.getTime() + figure.highMinutes * 60_000);
}

/**
 * The answered calls of the last days through 0243's `ledger.read_expected_call_charges` (each call once, of the sources a run's own
 * work is charged under, less what the site took over, with the call site of its newest ledger row), bounded by CALL_READ_TIMEOUT_MS.
 * A model call needs its call site; a web search is charged with none. `modelOf` names the AI a charge's provider ref stands for (the
 * ref itself when it names none), so the table and the plan speak of the same AIs.
 */
export class PostgresCallChargeSource implements CallChargeSource {
  constructor(private readonly pool: Pool, private readonly modelOf: (providerRef: string) => string = (ref) => ref) {}

  async readCallCharges(input: Readonly<{ since: Date; limit: number }>): Promise<readonly CallCharge[]> {
    // Row-level security S01 (X20): the recent calls of every account, read on the pool's cross-account target.
    return crossAccount("X20", async () => {
      if (!wholeAtLeast(input.limit, 1) || input.limit > CALL_ROWS_MAX) throw new TypeError("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
      const rows = await boundedRead(this.pool, CALL_READ_TIMEOUT_MS, async (client) => (await client.query<{ spend_source: string;
        provider_ref: string; call_site_key: string | null; charge_micros: string }>(
        "SELECT spend_source, provider_ref, call_site_key, charge_micros::text AS charge_micros FROM ledger.read_expected_call_charges($1::date, $2)",
        [input.since.toISOString().slice(0, 10), input.limit])).rows);
      const charges: CallCharge[] = [];
      for (const row of rows) {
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
