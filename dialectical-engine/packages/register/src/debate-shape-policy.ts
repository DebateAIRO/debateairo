import type { Pool } from "pg";
import { z } from "zod";
import { exhaustive, LENGTH_GUIDANCE_START, START_STEP_LIMITS } from "@debateai/kernel";
import {
  debateShapeSettingsOf, purposeLinesAskForResult, readingLevelOf, type AnswerLength, type DebateShapeSettings, type DepthMode, type DepthParams,
  type PlanTier, type PurposeLines, type Scrutiny, type StartPathsSource
} from "@debateai/contract";
import type { PlanId } from "./billing-plans.js";
import type { LengthGuidancePolicy } from "./length-guidance-policy.js";
import { canonicalDecimal, canonicalRegisterJson, type CanonicalJsonAst, type CanonicalRegisterJson } from "./register-publication.js";

/**
 * Debate shape (spec docs/superpowers/specs/2026-10-12-debate-shape-design.md §3.1): ONE optional row in its own family,
 * like answerRoleRotationPolicy and callConcurrencyPolicy. It is NOT a register.required_row, not in the bootstrap and
 * not in the development rows, so every sealed version without it keeps parsing and reads ABSENT: today's shape, byte
 * for byte (the owners' rollback). A row that does not parse is loud: the API's and the runner's boots refuse.
 * A new value is a new register version, never an edit.
 */
export const DEBATE_SHAPE_POLICY_ROW_KEY = "debateShapePolicy" as const;
/** The plan keys a row sizes: the four sold plans, and `premium` for a premium ask with no plan id (billing off). */
export const DEBATE_SHAPE_PLAN_KEYS = Object.freeze(["free", "plus", "pro", "max", "premium"] as const);
export type DebateShapePlanKey = typeof DEBATE_SHAPE_PLAN_KEYS[number];
/** The openings Phase 1 compared; the owners' default is the angle map (ruling S1). */
export const DEBATE_SHAPE_OPENINGS = Object.freeze(["ANGLE_MAP", "BLIND_LISTS", "SNOWBALL"] as const);
export type DebateShapeOpening = typeof DEBATE_SHAPE_OPENINGS[number];

export type DebateShapeScrutinyBudget = Readonly<{ roundsPerPoint: number; pointsPerDebate: number }>;
export type DebateShapePlan = Readonly<{
  mapAIs: number;
  answers: number;
  graders: number;
  pointsPerAnswer: number;
  deeperTopPoints: number;
  gapRoundsMax: number;
  closeCallExtraGraders: number;
  fixedDepthAllowed: boolean;
  scrutiny: Readonly<{
    deep: DebateShapeScrutinyBudget | null;
    exhaustive: DebateShapeScrutinyBudget | null;
    scrutinyLeverageMin: number;
    scrutinyWeakBelow: number;
  }>;
  opening: DebateShapeOpening;
}>;
export type DebateShapeLength = Readonly<{ words: number; writerBound: number }>;
/** Controller ruling X1 (P2b ruling R-2): the max_tokens of the map's merge and choose calls, two long structured lists. */
export type DebateShapeMapStepBounds = Readonly<{ merge: number; choose: number }>;
/** V4 start step, Task 11: How wide's choices for one plan (1 to 3 path counts, rising, 1..7) and the one it starts on. */
export type DebateShapeWidths = Readonly<{ options: readonly number[]; default: number }>;
/** V4 start step, Task 11: the start step's switch: present (and the row not switched off) = on, with each plan's widths. */
export type DebateShapeStartStep = Readonly<{ widths: Readonly<Record<DebateShapePlanKey, DebateShapeWidths>> }>;
export type DebateShapePolicy = Readonly<{
  kind: "DEBATE_SHAPE_POLICY";
  version: 1;
  plans: Readonly<Record<DebateShapePlanKey, DebateShapePlan>>;
  answerLength: Readonly<Record<AnswerLength, DebateShapeLength>>;
  /** A row written without it reads the start values (32,768 each); every other member stays required. */
  mapStepBounds: DebateShapeMapStepBounds;
  /**
   * Amendment 2026-10-13 (the preview's rollback): absent = on, so every sealed value keeps its meaning and its bytes;
   * `false` = no shape for the ASK side (`debateShapeInForce`). Never written by the start values.
   */
  readonly enabled?: boolean;
  /**
   * V4 start step, Task 11 (spec 2026-11-03 §9): the step before Start, ON when present. Optional with NO default, and
   * never written by the start values, so every row without it keeps its exact bytes and today's (R22's) behaviour.
   */
  readonly startStep?: DebateShapeStartStep;
  /**
   * The end game (stage 1, Task 5): per plan, how many AIs attack an answer that gives the person the thing they asked for, before it is
   * shown (each 0..3; of other companies than the writer's, or in a one-company debate that company's own). Optional with NO default and
   * never written by the start values, so every stored row keeps its exact bytes; a row without it reads END_GAME_ATTACKERS_START
   * (`endGameAttackersOf`).
   */
  readonly endGameAttackers?: Readonly<Record<DebateShapePlanKey, number>>;
  /**
   * THE OWNER'S OFF SWITCH FOR END GAMES. `false` = no debate started under this version writes one (`policyWritesEndGame`), whatever
   * `endGameAttackers` says, which is kept for when the switch is taken out again. Only `false` is written (absent = the end-game
   * policy decides), and a publish keeps it unless it is told `on` or `off` (`endGamePolicyFor`), as `enabled` is the off switch of the
   * whole shape.
   */
  readonly endGame?: false;
}>;

/** The end game's attackers per plan when the row names none (Free has none). */
export const END_GAME_ATTACKERS_START: Readonly<Record<DebateShapePlanKey, number>> = Object.freeze({ free: 0, plus: 2, pro: 3, max: 3, premium: 3 });

/** The end game's attackers on `plan`: the row's own count, else the start value. */
export function endGameAttackersOf(policy: DebateShapePolicy, plan: DebateShapePlanKey): number {
  return policy.endGameAttackers?.[plan] ?? END_GAME_ATTACKERS_START[plan];
}

/**
 * Whether a settings version writes end games at all. Only a version whose shape row carries the end-game policy
 * (`endGameAttackers`, which only the settings written for this release have) does; under every version before it, a debate whose person
 * asked for a thing is minted, priced and run as today, its receipt byte for byte what the release before mints (so a way back after the
 * upload, or a run admitted under an older version, never meets an end game).
 */
export function policyWritesEndGame(policy: DebateShapePolicy | null | undefined): boolean {
  return policy?.endGameAttackers !== undefined && policy.endGame !== false;
}

/**
 * A ROW THAT WRITES END GAMES, for what must run with them (the practice's own register, tests). Reading a stored version never supplies the
 * attackers (`policyWritesEndGame`), and a publish adds them only when it is told to (`endGamePolicyFor`). A row in force that names no
 * attackers gains the start values (END_GAME_ATTACKERS_START). A row that names its own, a row switched off (`enabled: false`, no shape in
 * force, so no end game either way) and a row whose end games the owner switched off (`endGame: false`) are returned as they are.
 */
export function withEndGamePolicy(policy: DebateShapePolicy): DebateShapePolicy {
  // The owner's `endGame: false` is kept as it is, its attackers (or none) too.
  if (policy.endGame === false || policyWritesEndGame(policy) || debateShapeInForce(policy) === null) return policy;
  return Object.freeze({ ...policy, endGameAttackers: END_GAME_ATTACKERS_START });
}

/** What a publish may be told of the end game, in one word; with no word a new settings version keeps what the version before it says. */
export const END_GAME_CHOICES = Object.freeze(["on", "off"] as const);
export type EndGameChoice = typeof END_GAME_CHOICES[number];

/**
 * THE ROW A NEW SETTINGS VERSION IS PUBLISHED WITH, after the publisher's one word. No word (null): the row as it is, so a version before the
 * end game stays without one, and one that writes end games goes on writing them. `on`: the row writes end games, with its own attackers
 * or the start values, and the owner's `endGame: false` taken out. `off`: the row with neither member, exactly what a release from before
 * the end game sealed, so that release can still read the version (`endGame: false` it would refuse); its own attacker counts go with it.
 * `on` over a row that is not in force refuses: no debate under it could write one.
 */
export function endGamePolicyFor(policy: DebateShapePolicy, choice: EndGameChoice | null): DebateShapePolicy {
  if (choice === null) return policy;
  const { endGame: _switch, endGameAttackers, ...rest } = policy;
  switch (choice) {
    case "on":
      if (debateShapeInForce(policy) === null) throw new TypeError("END_GAME_NEEDS_DEBATE_SHAPE");
      return Object.freeze({ ...rest, endGameAttackers: endGameAttackers ?? END_GAME_ATTACKERS_START });
    case "off": return _switch === undefined && endGameAttackers === undefined ? policy : Object.freeze(rest);
    default: return exhaustive(choice);
  }
}

/**
 * THE ONE DEFINITION OF A DEBATE THAT WRITES AN END GAME at its admission, which the ask (apps/api `startOfAsk`) and the shape
 * (`resolveDebateShapeV2`) follow, and the runner reads back from the receipt it was minted with: a start-step path debate that is no
 * dig, whose final step-2 lines ask for a thing, under a settings version that writes end games. A readmission (`planReadmission`) follows
 * the waiting debate's own receipt instead of the version: a debate keeps the side it started on.
 */
export function askWritesEndGame(input: Readonly<{ policy: DebateShapePolicy | null | undefined; dig: boolean; pathsSource: StartPathsSource;
  lines: PurposeLines | null | undefined }>): boolean {
  return policyWritesEndGame(input.policy) && !input.dig && input.pathsSource !== "DIG_PICKS" && purposeLinesAskForResult(input.lines);
}

/**
 * The sizes ONE admitted debate runs (spec §3.1, §3.6): the plan's row capped by the makers present, the asked
 * settings (already normalised for the plan) and their budgets. Minted by the API at admission and frozen on the run's
 * receipt (`envelope_basis.shape`); the runner reads them back from there and never resolves the plan again.
 */
export type DebateShapeCeilingInput = Readonly<{
  plan: DebateShapePlanKey;
  depthMode: DepthMode;
  scrutiny: Scrutiny;
  answerLength: AnswerLength;
  mapAIs: number;
  answers: number;
  graders: number;
  pointsPerAnswer: number;
  deeperTopPoints: number;
  gapRounds: number;
  closeCallExtraGraders: number;
  scrutinyRoundsPerPoint: number;
  scrutinyPointsPerDebate: number;
  scrutinyLeverageMin: number;
  scrutinyWeakBelow: number;
  opening: DebateShapeOpening;
  answerWords: number;
  writerBound: number;
  /** X1: the map's merge and choose bounds, from the row's mapStepBounds (the runner asks max(judge bound, these)). */
  mapMergeBound: number;
  mapChooseBound: number;
}>;

const whole = (min: number, max: number) => z.number().int().min(min).max(max);
/** A share 0..1 with at most six decimals: the register's canonical decimal limit. */
const share = z.number().min(0).max(1).refine((value) => Number(value.toFixed(6)) === value);
const scrutinyBudget = (roundsMax: number, pointsMax: number) =>
  z.object({ roundsPerPoint: whole(1, roundsMax), pointsPerDebate: whole(1, pointsMax) }).strict();
const planSchema = z.object({
  mapAIs: whole(2, 9),
  // Ruling T-P5: 2..4, the map's own bound (MAP_LIMITS.chooseAnswersMax; migration 0117's answer ids a1..a4), so a
  // published plan never asks the map's storage for a fifth answer after the map is paid.
  answers: whole(2, 4),
  graders: whole(1, 5),
  pointsPerAnswer: whole(1, 6),
  deeperTopPoints: whole(1, 6),
  gapRoundsMax: whole(0, 3),
  closeCallExtraGraders: whole(0, 4),
  fixedDepthAllowed: z.boolean(),
  scrutiny: z.object({
    deep: scrutinyBudget(5, 30).nullable(),
    exhaustive: scrutinyBudget(8, 60).nullable(),
    scrutinyLeverageMin: share,
    scrutinyWeakBelow: share
  }).strict(),
  opening: z.enum(DEBATE_SHAPE_OPENINGS)
}).strict();
const lengthSchema = z.object({ words: whole(50, 5000), writerBound: whole(1024, 65536) }).strict();
/**
 * X1: each map step bound is at least the sealed judge bound's floor (8,192: a map call never asks for less than any
 * other debate call) and at most 32,768 (the practice tool's R-1 room, every reviewed preview row's answer cap).
 */
const mapStepBoundsSchema = z.object({ merge: whole(8192, 32768), choose: whole(8192, 32768) }).strict();
/** The start values of mapStepBounds, and what a row written without the member reads. */
const mapStepBoundsStartValues = (): DebateShapeMapStepBounds => ({ merge: 32768, choose: 32768 });
/** V4 start step, Task 11: one plan's widths; any defect is reported at `options` or `default`. */
const widthsSchema = z.object({
  options: z.array(z.number()).superRefine((options, ctx) => {
    const rising = options.every((value, index) => index === 0 || value > options[index - 1]!);
    if (options.length < 1 || options.length > 3 || !options.every((value) => Number.isInteger(value) && value >= 1 && value <= 7) || !rising) {
      ctx.addIssue({ code: "custom", message: "1 to 3 widths, whole numbers 1 to 7, rising" });
    }
  }),
  default: z.number()
}).strict().superRefine((widths, ctx) => {
  if (!widths.options.includes(widths.default)) ctx.addIssue({ code: "custom", path: ["default"], message: "the default is one of the widths" });
});
const startStepSchema = z.object({
  widths: z.object({ free: widthsSchema, plus: widthsSchema, pro: widthsSchema, max: widthsSchema, premium: widthsSchema }).strict()
}).strict();
const policySchema = z.object({
  kind: z.literal("DEBATE_SHAPE_POLICY"),
  version: z.literal(1),
  plans: z.object({ free: planSchema, plus: planSchema, pro: planSchema, max: planSchema, premium: planSchema }).strict(),
  answerLength: z.object({ short: lengthSchema, standard: lengthSchema, detailed: lengthSchema }).strict(),
  mapStepBounds: mapStepBoundsSchema.default(mapStepBoundsStartValues),
  // Amendment 2026-10-13: optional with NO default, so a row written without it keeps its exact bytes and reads as on.
  enabled: z.boolean().optional(),
  // V4 start step, Task 11: optional with NO default, as `enabled`.
  startStep: startStepSchema.optional(),
  // The end game: optional with NO default, as `enabled`; each plan named, 0..3 attackers.
  endGameAttackers: z.object({ free: whole(0, 3), plus: whole(0, 3), pro: whole(0, 3), max: whole(0, 3), premium: whole(0, 3) }).strict().optional(),
  // The owner's off switch for end games; optional with NO default, as `enabled`, and only ever `false`.
  endGame: z.literal(false).optional()
}).strict().superRefine((policy, ctx) => {
  const { short, standard, detailed } = policy.answerLength;
  if (!(short.words < standard.words && standard.words < detailed.words)) {
    ctx.addIssue({ code: "custom", path: ["answerLength", "words"], message: "the words rise short < standard < detailed" });
  }
  if (!(short.writerBound <= standard.writerBound && standard.writerBound <= detailed.writerBound)) {
    ctx.addIssue({ code: "custom", path: ["answerLength", "writerBound"], message: "the writer bound never falls with length" });
  }
});

const invalid = (path: string): never => { throw new TypeError(`DEBATE_SHAPE_POLICY_INVALID:${path}`); };

/** An own `__proto__` key (as JSON.parse makes one) is refused by name, never dropped by a parse. */
function protoKeyPath(value: unknown, path: readonly string[]): string | null {
  if (value === null || typeof value !== "object") return null;
  for (const key of Object.keys(value)) {
    if (key === "__proto__") return [...path, key].join(".");
    const inner = protoKeyPath((value as Record<string, unknown>)[key], [...path, key]);
    if (inner !== null) return inner;
  }
  return null;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/** Strict: any defect throws `DEBATE_SHAPE_POLICY_INVALID:<path>` (`$` for the root). */
export function parseDebateShapePolicy(value: unknown): DebateShapePolicy {
  const proto = protoKeyPath(value, []);
  if (proto !== null) return invalid(proto);
  const parsed = policySchema.safeParse(value);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path ?? [];
    return invalid(path.length === 0 ? "$" : path.map(String).join("."));
  }
  return deepFreeze(parsed.data) as DebateShapePolicy;
}

/** ABSENT reads as null (today's shape); a malformed row throws, so the caller's boot refuses. */
export async function readDebateShapePolicy(pool: Pick<Pool, "query">, registerVersion: number): Promise<DebateShapePolicy | null> {
  const result = await pool.query<{ value_json: unknown }>(
    `SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2`,
    [registerVersion, DEBATE_SHAPE_POLICY_ROW_KEY]
  );
  const row = result.rows[0];
  return row === undefined ? null : parseDebateShapePolicy(row.value_json);
}

/**
 * The row as the ASK side must read it (amendment 2026-10-13, the preview's rollback): absent, or written with
 * `enabled: false`, is no row — today's asks and today's receipts. The runner and the hosted readiness check read the
 * row raw, so a disabled row still needs its sealed map hash and shaped runs admitted before the switch still finish.
 */
export function debateShapeInForce(policy: DebateShapePolicy | null): DebateShapePolicy | null {
  return policy === null || policy.enabled === false ? null : policy;
}

/** The largest output bounds a run under this row may ask for: the writer (detailed is never below the others, the
 * parser checks it) and the larger map step. The Free boot eligibility check asks the WRITER bound (never only the
 * sealed one); the map bound is not checked at boot (POSITION can fall back; a recorded known limit, pre-flight PF-B22). */
export function debateShapeLargestBounds(policy: DebateShapePolicy): Readonly<{ writer: number; map: number }> {
  return Object.freeze({ writer: policy.answerLength.detailed.writerBound, map: Math.max(policy.mapStepBounds.merge, policy.mapStepBounds.choose) });
}

/**
 * The answer writer's ceiling the Free answer-job eligibility check asks (pre-flight PF-B22) at the API boot: the
 * sealed writer bound with no row in force, else the larger of it and the row's largest
 * writer bound (a Free `detailed` answer asks that much, and Free's writer has no fallback).
 */
export function debateShapeWriterCeiling(sealedWriterBound: number, policyInForce: DebateShapePolicy | null): number {
  return policyInForce === null ? sealedWriterBound : Math.max(sealedWriterBound, debateShapeLargestBounds(policyInForce).writer);
}

/** The canonical AST: every number a DECIMAL node (integers and the six-decimal shares alike). */
function shapeAst(value: unknown): CanonicalJsonAst {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return canonicalDecimal(String(value));
  // V4 start step, Task 11: the widths' options are the row's first list; a list stays a list.
  if (Array.isArray(value)) return Object.freeze(value.map(shapeAst));
  return Object.freeze(Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, inner]) => [key, shapeAst(inner)])
  ));
}

/** The row a publisher seals (the preview's v2 kit), re-checked by the parser. */
export function debateShapePolicyRow(policy: DebateShapePolicy, sourceRef: string): Readonly<{
  rowKey: typeof DEBATE_SHAPE_POLICY_ROW_KEY; valueJsonText: CanonicalRegisterJson; sourceRef: string;
}> {
  if (typeof sourceRef !== "string" || sourceRef.trim() === "") return invalid("sourceRef");
  const checked = parseDebateShapePolicy(policy);
  return Object.freeze({ rowKey: DEBATE_SHAPE_POLICY_ROW_KEY, valueJsonText: canonicalRegisterJson(shapeAst(checked)), sourceRef });
}

/** The owners' start values (rulings S5-S8; answer words OVERVIEW C-1); `opening` is the Phase 1 pick (ruling S1: the angle map). */
export function debateShapePolicyStartValues(opening: DebateShapeOpening = "ANGLE_MAP"): DebateShapePolicy {
  const premiumScrutiny = {
    deep: { roundsPerPoint: 2, pointsPerDebate: 6 },
    exhaustive: { roundsPerPoint: 3, pointsPerDebate: 15 },
    scrutinyLeverageMin: 0.05,
    scrutinyWeakBelow: 0.5
  };
  const premium = (mapAIs: number, answers: number) => ({
    mapAIs, answers, graders: 3, pointsPerAnswer: 4, deeperTopPoints: 2, gapRoundsMax: 2, closeCallExtraGraders: 2,
    fixedDepthAllowed: true, scrutiny: premiumScrutiny, opening
  });
  return parseDebateShapePolicy({
    kind: "DEBATE_SHAPE_POLICY",
    version: 1,
    plans: {
      free: {
        mapAIs: 3, answers: 3, graders: 2, pointsPerAnswer: 3, deeperTopPoints: 1, gapRoundsMax: 1, closeCallExtraGraders: 2,
        fixedDepthAllowed: false,
        scrutiny: { deep: null, exhaustive: null, scrutinyLeverageMin: 0.05, scrutinyWeakBelow: 0.5 },
        opening
      },
      plus: premium(4, 3),
      pro: premium(5, 4),
      max: premium(7, 4),
      premium: premium(5, 4)
    },
    // OVERVIEW C-1 / engine INTERFACE §4.1 (owner G5): the answer writer's words are the length row's start words, one
    // vocabulary (200 / 350 / 1,000); the writer bounds are unchanged. A sealed version keeps its own words: start
    // values seed only new versions.
    answerLength: {
      short: { words: LENGTH_GUIDANCE_START.answerWriterWords.short, writerBound: 8192 },
      standard: { words: LENGTH_GUIDANCE_START.answerWriterWords.standard, writerBound: 12288 },
      detailed: { words: LENGTH_GUIDANCE_START.answerWriterWords.detailed, writerBound: 16384 }
    },
    mapStepBounds: mapStepBoundsStartValues()
  });
}

/**
 * V4 start step, Task 11 (spec 2026-11-03 §9): the owners' widths for How wide: Free 3 only (How wide hidden), every
 * paid plan 3, 5 or 7, starting on 5. Never part of debateShapePolicyStartValues(): a switched-on row is written
 * `{ ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() }`.
 */
export function debateShapeStartStepStartValues(): DebateShapeStartStep {
  const paid = { options: [3, 5, 7], default: 5 };
  return deepFreeze({ widths: { free: { options: [3], default: 3 }, plus: { ...paid, options: [...paid.options] },
    pro: { ...paid, options: [...paid.options] }, max: { ...paid, options: [...paid.options] }, premium: { ...paid, options: [...paid.options] } } });
}

/**
 * V4 start step, Task 11: a plan's widths when the start step is on (a row in force carrying the member), else null.
 * Free is capped at 3 paths in code whatever the row says (spec §2.6; owner 29 and 31 Oct): its widths keep only those
 * of at most 3 (none left: [3]), and its default stays when kept, else the largest kept.
 */
export function debateShapeStartStepOf(policy: DebateShapePolicy | null, plan: DebateShapePlanKey): DebateShapeWidths | null {
  if (policy === null || policy.enabled === false || policy.startStep === undefined) return null;
  const widths = policy.startStep.widths[plan];
  if (plan !== "free") return Object.freeze({ options: Object.freeze([...widths.options]), default: widths.default });
  const kept = widths.options.filter((width) => width <= START_STEP_LIMITS.freePathsMax);
  const options = kept.length === 0 ? [START_STEP_LIMITS.freePathsMax] : kept;
  return Object.freeze({ options: Object.freeze(options), default: options.includes(widths.default) ? widths.default : Math.max(...options) });
}

/** INTERFACE §1: the run's plan id when billing is on, else the tier (free -> free, premium -> premium). */
export function debateShapePlanKeyOf(planId: PlanId | null, planTier: PlanTier): DebateShapePlanKey {
  if (planId !== null) {
    switch (planId) {
      case "FREE": return "free";
      case "PLUS": return "plus";
      case "PRO": return "pro";
      case "MAX": return "max";
      default: return exhaustive(planId);
    }
  }
  switch (planTier) {
    case "free": return "free";
    case "premium": return "premium";
    default: return exhaustive(planTier);
  }
}

/** A plan's budget for an asked scrutiny (null: the plan has none); shared with shape v2 (debate-shape-v2.ts). */
export function scrutinyBudgetOf(plan: DebateShapePlan, scrutiny: Scrutiny): DebateShapeScrutinyBudget | null {
  switch (scrutiny) {
    case "standard": return Object.freeze({ roundsPerPoint: 0, pointsPerDebate: 0 });
    case "deep": return plan.scrutiny.deep;
    case "exhaustive": return plan.scrutiny.exhaustive;
    default: return exhaustive(scrutiny);
  }
}

/** Ruling S6 (controller ruling PF9): with the row present, Free is adaptive with this depth ceiling, billing on or off. */
const FREE_SHAPE_DEPTH_CEILING = 2;

/**
 * The plan's normalisation (spec §3.2). With the row: fixed -> adaptive where the plan does not allow it, a scrutiny
 * the plan has no budget for -> standard, Free's depth capped at its ceiling (ruling S6), and every key written in one
 * order. Without it: `{ depth }` exactly (the same object for a depth-only ask), so nothing a client sends can change
 * today's stored bytes and the depth is untouched. Length guidance (spec 2026-10-15 §3.1): with the shape row absent and
 * the length row in force, `{ depth, answerLength }` exactly, in that order (the answer length is the one setting the
 * length row reads). With billing on, billing's Free gauge sets the depth first; this ceiling can only lower it.
 * V4 reading level (owner N6, 2026-10-29): an asked `readingLevel` is kept, last, in every branch; it is no shape setting
 * and no row changes it. An ask without one is normalised exactly as before (the same object for `{ depth }`).
 */
export function normaliseDepthParamsForShape(depthParams: DepthParams, policy: DebateShapePolicy | null, plan: DebateShapePlanKey,
  lengthPolicy: LengthGuidancePolicy | null = null): DepthParams {
  const readingLevel = readingLevelOf(depthParams);
  const level = readingLevel === null ? {} : { readingLevel };
  if (policy === null) {
    if (lengthPolicy !== null) {
      return Object.freeze({ depth: depthParams.depth, answerLength: debateShapeSettingsOf(depthParams).answerLength, ...level });
    }
    return Object.keys(depthParams).length === 1 + Object.keys(level).length
      ? depthParams : Object.freeze({ depth: depthParams.depth, ...level });
  }
  const rules = policy.plans[plan];
  const asked = debateShapeSettingsOf(depthParams);
  const depth = plan === "free" ? Math.min(depthParams.depth, FREE_SHAPE_DEPTH_CEILING) : depthParams.depth;
  const depthMode: DepthMode = asked.depthMode === "fixed" && !rules.fixedDepthAllowed ? "adaptive" : asked.depthMode;
  const scrutiny: Scrutiny = scrutinyBudgetOf(rules, asked.scrutiny) === null ? "standard" : asked.scrutiny;
  return Object.freeze({ depth, depthMode, scrutiny, answerLength: asked.answerLength, ...level });
}

/** An un-normalised setting is an engine fault, never a silent fix; shared with shape v2. */
export const notNormalised = (key: string): never => { throw new TypeError(`DEBATE_SHAPE_SETTINGS_NOT_NORMALISED:${key}`); };

/**
 * The sizes for `makers` distinct makers (INTERFACE §1): answers <= makers, map AIs <= makers, graders <= makers - 1 and
 * the close-call extras only from makers not already grading. Fewer than two makers: null (today's single position).
 * The settings must already be normalised for `plan`; an un-normalised one is an engine fault, never a silent fix.
 */
export function resolveDebateShape(input: Readonly<{
  policy: DebateShapePolicy; plan: DebateShapePlanKey; makers: number; settings: DebateShapeSettings;
}>): DebateShapeCeilingInput | null {
  if (!Number.isSafeInteger(input.makers) || input.makers < 1) throw new TypeError("DEBATE_SHAPE_MAKERS_INVALID");
  if (input.makers < 2) return null;
  const rules = input.policy.plans[input.plan];
  const { depthMode, scrutiny, answerLength } = input.settings;
  if (depthMode === "fixed" && !rules.fixedDepthAllowed) return notNormalised("depthMode");
  const budget = scrutinyBudgetOf(rules, scrutiny) ?? notNormalised("scrutiny");
  const graders = Math.min(rules.graders, input.makers - 1);
  const length = input.policy.answerLength[answerLength];
  return Object.freeze({
    plan: input.plan,
    depthMode,
    scrutiny,
    answerLength,
    mapAIs: Math.min(rules.mapAIs, input.makers),
    answers: Math.min(rules.answers, input.makers),
    graders,
    pointsPerAnswer: rules.pointsPerAnswer,
    deeperTopPoints: rules.deeperTopPoints,
    gapRounds: rules.gapRoundsMax,
    closeCallExtraGraders: Math.min(rules.closeCallExtraGraders, input.makers - 1 - graders),
    scrutinyRoundsPerPoint: budget.roundsPerPoint,
    scrutinyPointsPerDebate: budget.pointsPerDebate,
    scrutinyLeverageMin: rules.scrutiny.scrutinyLeverageMin,
    scrutinyWeakBelow: rules.scrutiny.scrutinyWeakBelow,
    opening: rules.opening,
    answerWords: length.words,
    writerBound: length.writerBound,
    mapMergeBound: input.policy.mapStepBounds.merge,
    mapChooseBound: input.policy.mapStepBounds.choose
  });
}
