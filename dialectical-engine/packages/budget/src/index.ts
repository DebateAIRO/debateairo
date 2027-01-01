import { z } from "zod";
import { createHash } from "node:crypto";
import { ExpansionDepthSchema } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import {
  DEBATE_SHAPE_FORMULA_VERSION,
  SERVE_LEG,
  debateShapeOfReceipt,
  debateShapeReceiptSchema,
  debateShapeSiteCounts,
  engineReceiptSchema,
  engineSettingsOfReceipt,
  lengthGuidanceOfReceipt,
  lengthGuidanceReceiptSchema,
  webSitesOfReceipt,
  // V4 start step, Task 13: shape receipt v2 and web receipt v2 beside v1.
  debateShapeV2FormulaOf,
  debateShapeReceiptV2Schema,
  debateShapeSiteCountsV2,
  debateShapeV2OfReceipt,
  webReceiptAnySchema,
  // V4 start step, Task 54e: a paid path debate's investigations, one per path at least.
  investigationSitesOf,
  type DebateShapeCeilingInput,
  type DebateShapeV2Input,
  type EngineSettings,
  type LengthGuidance,
  type WebSites
} from "@debateai/register";
import type { Pool } from "pg";
import { allocateSequence, withWriteTransaction } from "@debateai/db";
import { LedgerRepository } from "@debateai/ledger";
import { isCostEnvelopePhase, type CostEnvelopePhase } from "./cost-envelope.js";

/**
 * V-28 (DL4-F2): the run-wide bound in MONEY, beside the attempt ceiling this
 * file has always held. The arithmetic and the two decisions are pure and live
 * in their own module so the provider gateway can be handed a seam without
 * `@debateai/providers` taking on the ledger. See ./cost-envelope.ts.
 */
export {
  COST_ENVELOPE_CHARGE_UNREPRESENTABLE,
  COST_ENVELOPE_CURRENCY,
  COST_MICROS_PER_USD,
  DAILY_COST_ENVELOPE_REACHED,
  MAX_REPORTED_USAGE_COUNTER,
  PERSON_ALLOWANCE_REACHED,
  PROJECTED_INPUT_BYTES_PER_TOKEN,
  PROVIDER_USAGE_UNREPORTED,
  RUN_COST_ENVELOPE_MONEY_REACHED,
  RUN_COST_ENVELOPE_ROOM_KEPT,
  STORY_COST_ENVELOPE_REACHED,
  MonthWallReachedError,
  isMonthWallReached,
  chargeMicrosForUsage,
  chargeableUsage,
  costEnvelopeDay,
  dailyCostEnvelopeReached,
  decideDailyCostEnvelope,
  decideRealSpendEnvelope,
  decideRunCostEnvelope,
  END_STEP_CEILING_REFUSED,
  REAL_SPEND_IN_FLIGHT_ROOM_CEILINGS,
  storyRealSpendReached,
  type RealSpendEnvelopeDecision,
  type RealSpendRefusalReason,
  isCostEnvelopePhase,
  projectedCallCeilingMicros,
  projectedCallUsage,
  providerUsageUnreported,
  readReportedUsage,
  readUsageCounters,
  runCostEnvelopeReached,
  runCostEnvelopeRoomKept,
  settledChargeForUsage,
  sharedWallReached,
  storyCostEnvelopeReached,
  vendorFigureMicros,
  type ChargeBasis,
  type CostEnvelopePhase,
  type DailyCostEnvelopeDecision,
  type ProviderCachePrices,
  type ProviderTargetPrice,
  type ProviderVendorPrices,
  type ReportedCostMember,
  type ReportedUsage,
  type RunCostEnvelopeDecision,
  type SettledCharge,
  type UsageCounterRead,
  type VendorFigureFallback
} from "./cost-envelope.js";

/**
 * V-28: the persisted spend (migration 0066) and the two guards built on it —
 * the gateway's per-call seam and the daily gate a NEW run passes through.
 */
export { BEFORE_START_RULE, type BeforeStartRule } from "./before-start-rule.js";
export {
  CostEnvelopeGuard,
  DEFAULT_RESERVATION_TTL_MS,
  ASK_CLARIFY_CHARGE_RESERVATION,
  ASK_CLARIFY_CHARGE_WRITER,
  ASK_CLARIFY_TRY_CHARGE_WRITER,
  LANGUAGE_CHECK_SPEND_WRITER,
  askClarifyChargeWriterPresent,
  askClarifyReservationPresent,
  deleteAskClarifyReservationsDue,
  recordAskClarifyCharge,
  reserveAskClarifyCharge,
  type AskClarifyChargeEntry,
  PRE_START_CHARGE_KINDS,
  PRE_START_CHARGE_WRITER,
  preStartChargeWriterPresent,
  preStartSpendRef,
  recordPreStartCharge,
  type PreStartChargeEntry,
  type PreStartChargeKind,
  // Which question or dig box a call before Start was made for, its link at Start, and a failed debate's quota read.
  PRE_START_TRY_CHARGE_WRITER,
  linkBeforeStartCalls,
  readRunQuotaUsed,
  type RunQuotaUsed,
  QUESTION_CHECK_SPEND_WRITER,
  PostgresModelSpendStore,
  assertRunCeilingCoversOneCall,
  costEnvelopeGuardPolicy,
  languageCheckChargeMicros,
  languageCheckSpendWriterPresent,
  mostOneRunMaySpendMicros,
  questionCheckSpendWriterPresent,
  recordLanguageCheckSpend,
  recordQuestionCheckSpend,
  type CostEnvelopeGuardInput,
  type InFlightSpend,
  type LanguageCheckSpendEntry,
  type QuestionCheckSpendEntry,
  type ListFallbackNote,
  type SpendBasisFailureNote,
  type ModelSpendEntry,
  type ModelSpendSource,
  type ModelSpendStore,
  type ProviderCostSeam,
  type ProviderSeamInput,
  type RunProviderSeamInput,
  type RunOwnerSpendReader,
  type SharedWallApplication,
  type SharedWallInput,
  type WebSearchCostSeam,
  OWNER_SPEND_SOURCES,
  OWNER_SPEND_SOURCES_SQL
} from "./model-spend.js";

/** Web search (plan 2026-10-30, W2-2): one search's price and ledger name, and the web part's estimate. */
export {
  WEB_SEARCH_MODEL,
  WEB_SEARCH_PROVIDER_REF,
  WEB_SEARCH_PROVIDER_REF_PREFIX,
  WEB_SEARCH_REQUEST_MICROS,
  isWebSearchProviderRef,
  webSearchChargeMicros,
  type WebSearchOutcome
} from "./web-charge.js";
export {
  DIG_UPDATE_CALL_ALLOWANCES,
  WEB_CALL_ALLOWANCES,
  estimateDigUpdatesMicros,
  estimateWebPartMicros,
  webCallTokens,
  type WebPartEstimate,
  type WebRolePrices
} from "./web-estimate.js";

/** The owner's cost read-out: where the money for AI calls went, by step, by job, by model and by run. */
export {
  COST_JOB_NONE,
  COST_JOB_WORDS,
  COST_READOUT_DEAREST_RUNS,
  COST_READOUT_MAX_DAYS,
  COST_STEP_RUN_WITHOUT_CALL,
  COST_STEP_NAMES,
  COST_STEP_WEB_SEARCH,
  COST_STEP_WORDS,
  PostgresCostReadoutReader,
  buildCostReadout,
  callSiteFamily,
  costJobCode,
  costReadoutDollars,
  costReadoutLastDays,
  costReadoutSpan,
  costStepCode,
  costStepName,
  costStepWords,
  renderCostReadout,
  type CostReadout,
  type CostReadoutGroup,
  type CostReadoutLine,
  type CostReadoutRunLine,
  type CostReadoutRuns,
  type CostReadoutScope,
  type CostReadoutTotals
} from "./cost-readout.js";
/** The Owner's AI cost page on the Team page: the database's sums arranged by part, step, model and vendor. */
export {
  AI_COST_GATE_VENDORS,
  AI_COST_SEARCH_VENDOR,
  aiCostVendorOf,
  buildAiCostDebate,
  buildAiCostPage,
  type AiCostDebateAnswer,
  type AiCostDebateLineAnswer,
  type AiCostDebateLineView,
  type AiCostDebateView,
  type AiCostGroupAnswer,
  type AiCostModelLine,
  type AiCostPageView,
  type AiCostPart,
  type AiCostRefused,
  type AiCostSpanAnswer,
  type AiCostStepLine,
  type AiCostSums
} from "./ai-cost.js";
/** The Owner's AI problems page on the Team page: the problem sends of a span of days by step, AI and kind, and how they ended. */
export {
  AI_PROBLEM_ENDINGS,
  AI_PROBLEM_KINDS,
  AI_PROBLEM_LINES_SHOWN,
  AI_PROBLEM_NO_CALL_SITE,
  AI_PROBLEM_RULES_SHOWN,
  AI_RESCUED_CODES_SHOWN,
  AI_RESCUED_KIND,
  aiProblemStepOf,
  buildAiProblemsPage,
  type AiProblemEnded,
  type AiProblemEnding,
  type AiProblemKind,
  type AiProblemLine,
  type AiProblemRow,
  type AiProblemRule,
  type AiProblemsDebateAnswer,
  type AiProblemsLineAnswer,
  type AiProblemsPageView,
  type AiProblemsReportAnswer,
  type AiProblemsRowAnswer,
  type AiProblemsSpanAnswer,
  type AiProblemsStoryAnswer,
  type AiRescuedAnswer,
  type AiRescuedLine
} from "./ai-problems.js";
/** Every AI call of one debate, a page at a time, each named by its step as the AI problems tab names it. */
export {
  AI_CALL_OUTCOMES,
  AI_CALLS_PAGE_ROWS,
  buildAiCallsPage,
  type AiCallAnswer,
  type AiCallOutcome,
  type AiCallRow,
  type AiCallsAnswer,
  type AiCallsPageView,
  type AiCallsRunAnswer
} from "./ai-calls.js";

/**
 * Budget spec 2026-09-28 §2.3 with the paid-plans spec §2.4.1 (B1): the room for
 * one scope, the admission over every scope, the running wall, and the person's
 * windows as billing supplies them.
 */
export {
  decideAdmission,
  decideRoom,
  decideSharedWall,
  waitingUntil,
  type Admission,
  type AdmissionHold,
  type Room,
  type ScopeRoom,
  type WaitsFor,
  type Wall
} from "./room.js";
/** The money rule (owner, 31 Oct 2026): derived borrowing, the month wall, the reserve and the one cross-month switch. */
export {
  BORROW_CARRIES_ACROSS_MONTH,
  BORROW_WINDOW_SPANS_MS,
  borrowPercent,
  decideMonthWall,
  deriveBorrows,
  startLimitMicros,
  tiledWindows,
  type BorrowWindow
} from "./room.js";
export {
  NO_PERSON_ALLOWANCE,
  type PersonAllowanceSource,
  type PersonWindow,
  type SpendScope
} from "./person-allowance.js";

/** Budget spec 2026-09-28 §2.5 (B2): the estimate a hold and a room are decided with. */
export {
  BUDGET_WALL_STOP_KINDS,
  BUDGET_WALL_STOP_REASONS,
  PostgresRecentRunUsageSource,
  RecentRunsCostEstimator,
  estimateFromSampleCosts,
  priceRecentRun,
  settingsClassKey,
  type CostEstimator,
  type RecentRunCharge,
  type RecentRunUsage,
  type RecentRunUsageSource,
  type RunSettingsClass,
  type RunShapeClass,
  waitingShapeClassOf
} from "./estimate.js";
/** The typical figure shown before a start, from what similar finished runs were really charged; it decides nothing. */
export {
  PostgresTypicalRunSampleSource,
  RecentChargesTypicalEstimator,
  TYPICAL_RUN_SPEND_SOURCES,
  typicalRunCostFromSamples,
  typicalStartPerPathMicros,
  type TypicalCostEstimator,
  type TypicalRunClass,
  type TypicalRunCost,
  type TypicalRunSample,
  type TypicalRunSampleSource
} from "./typical-estimate.js";
/** The expected figure: what a debate or dig about to start will take, measured from its kind's runs or built from its planned calls. */
export {
  PostgresCallChargeSource,
  PostgresExpectedRunSampleSource,
  PostgresExpectedReadySampleSource,
  PostgresOwnRunReadyKindSource,
  RecentRunsReadyEstimator,
  readyByOf,
  readyMinutesOf,
  type OwnRunReadyKind,
  type OwnRunReadyKindSource,
  EXPECTED_GATE_CALLS,
  EXPECTED_PLAN_FAMILIES,
  RecentChargesExpectedEstimator,
  callCostTableOf,
  expectedCallKindOf,
  expectedFamilyKey,
  expectedFigureOf,
  expectedKindKey,
  plannedCallsOfPathDebate,
  type CallCharge,
  type CallChargeSource,
  type CallCostTable,
  type ExpectedAsk,
  type ExpectedBasis,
  type ExpectedCostEstimator,
  type ExpectedFigure,
  type ExpectedKindFamily,
  type ExpectedPlanTreatment,
  type ExpectedReadyEstimator,
  type ExpectedReadySampleSource,
  type ReadyMinutesFigure,
  type ExpectedRunKind,
  type ExpectedRunSampleSource,
  type PerCallFigure,
  type PlannedCall,
  type PlannedDebate
} from "./expected-estimate.js";

/** Budget spec 2026-09-28 §2.6 (B3): the day lock, then the person lock, for every room decision. */
export { withSpendDecisionLock } from "./spend-lock.js";


export const RATIFIED_BATTERY_ROW_IDS = [
  "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8", "Q9", "Q10",
  "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17", "Q18", "Q19", "Q20",
  "Q21", "Q22", "Q23", "Q24", "Q25", "Q26", "Q27", "Q28", "Q29", "Q30",
  "Q31", "Q32", "Q33", "Q34", "Q35", "Q36", "Q37", "Q38", "Q39", "Q40",
  "Q41", "Q42", "Q43", "Q44", "Q45", "Q46", "Q47", "Q48", "Q49", "Q50",
  "Q51", "Q52", "Q53", "Q54", "Q55", "Q56", "Q57", "Q58", "Q59", "Q60",
  "Q61", "Q62", "R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "R9"
] as const;

export type RatifiedBatteryRowId = typeof RATIFIED_BATTERY_ROW_IDS[number];
export type BudgetClass = "CORRECTNESS" | "ENRICHMENT";
export type BudgetSkipPolicy = "SKIPPABLE_BY_BUDGET" | "NEVER_SKIPPABLE" | "PROTECTED_CORE_REFUSES_SKIP";

const enrichmentRows = new Set<RatifiedBatteryRowId>(["Q27", "Q49"]);

export const BATTERY_BUDGET_CONTRACTS = Object.freeze(
  RATIFIED_BATTERY_ROW_IDS.map((batteryRowId) => Object.freeze({
    batteryRowId,
    budgetClass: enrichmentRows.has(batteryRowId) ? "ENRICHMENT" as const : "CORRECTNESS" as const,
    skipPolicy: enrichmentRows.has(batteryRowId)
      ? "SKIPPABLE_BY_BUDGET" as const
      : batteryRowId === "R9"
        ? "PROTECTED_CORE_REFUSES_SKIP" as const
        : "NEVER_SKIPPABLE" as const
  }))
);

/**
 * T17 (DR-184-v4): the run head's basis carries the four call-site legs and the
 * serve chain it was minted against, so an audit of a stored receipt can see
 * WHICH topology the run was admitted under. The schema is strict on purpose —
 * a DR-184-v2 basis, which counted no panel leg, is REFUSED loudly here rather
 * than enforced as an undercount against a live panel.
 */
/**
 * The receipt member a run is admitted with when the structure-repair model's gate was shut (halted, its window closed,
 * or not wired) and none of the run's seats was on that gate. Such a run never asks the repair model to copy a broken
 * reply, for its whole life, and its estimate counts no copy call. The same AI is still asked again first, as for every
 * run; where the copy would follow, the call ends as when the copy is unavailable: an unusable reply, so the caller's own
 * backups take over. The API writes it at admission; the runner reads it by run id before every copy; neither ever
 * changes it.
 */
export const NO_STRUCTURE_REPAIR_RECEIPT_MEMBER = "no_structure_repair" as const;

/** Whether a stored or freshly minted receipt says its run sends no structure-repair call. */
export function receiptRefusesStructureRepair(basis: unknown): boolean {
  return typeof basis === "object" && basis !== null && !Array.isArray(basis)
    && (basis as Readonly<Record<string, unknown>>)[NO_STRUCTURE_REPAIR_RECEIPT_MEMBER] === true;
}

/**
 * The receipt member a path debate is admitted with when every AI that can take part comes from one company, and the person
 * was told so before Start. Such a debate has no grader (no company grades its own AI's work), so its shape has 0 graders.
 * The API writes it at admission; nobody ever changes it.
 */
export const ONE_COMPANY_RECEIPT_MEMBER = "one_company" as const;

/** Whether a stored or freshly minted receipt says its debate runs on the AIs of one company. Reads the raw receipt. */
export function receiptIsOneCompany(basis: unknown): boolean {
  return typeof basis === "object" && basis !== null && !Array.isArray(basis)
    && (basis as Readonly<Record<string, unknown>>)[ONE_COMPANY_RECEIPT_MEMBER] === true;
}

/** Every receipt formula with a `shape` member starts so (DR-185-shape-v1, -v2 and its variants). */
const DEBATE_SHAPE_FORMULA_FAMILY = "DR-185-shape-";

const costEnvelopeBasisSchema = z.object({
  kind: z.literal("COMPUTED_STRUCTURAL_CEILING"),
  max_model_attempts: z.number().int().positive(),
  panel_size: z.number().int().positive(),
  depth: ExpansionDepthSchema,
  /**
   * Read WITH `formula_version`: `organ` is the per-round serve limit on a
   * DR-184-v4 receipt and the serve site's total, backup included, on a
   * DR-184-v5 one. A14 fix round 1 — `cross_exchange_site` is OPTIONAL: a v5
   * receipt carries it (the cross-exchange author sites, which have no backup),
   * and a v4 receipt, including every one already stored, never does. Still
   * strict: any OTHER key is refused, and the new one must be a positive integer.
   */
  per_site_attempts: z.object({
    judge: z.number().int().positive(),
    organ: z.number().int().positive(),
    panel_member: z.number().int().positive(),
    cooldown_site: z.number().int().positive(),
    cross_exchange_site: z.number().int().positive().optional()
  }).strict(),
  call_sites: z.object({
    author: z.number().int().positive(),
    panel: z.number().int().min(0),
    reviewer: z.number().int().min(0),
    serve: z.number().int().positive()
  }).strict(),
  /**
   * F-T17T9-3: the leg has ONE arm. The composition chain is retired, so its
   * three fields are gone from the receipt rather than carried unbilled, and
   * `.strict()` makes a receipt that re-introduces them fail loudly. `selected`
   * survives as the discriminator: it is `SERVE_LEG.chain`, READ from the
   * constructor's package, so a pre-T9 basis naming COMPOSITION is refused.
   * `attack_sites` (end game, stage 1, Task 5): the end game's attackers, billed in the answer's own leg; present exactly on a
   * receipt of the end-game formula and equal to its shape's `end_game_attackers` (checked below).
   */
  serve_leg: z.object({
    synthesis_loop_sites: z.number().int().positive(),
    selected: z.literal(SERVE_LEG.chain),
    attack_sites: z.number().int().min(0).optional()
  }).strict(),
  /**
   * Engine money rule, Task M1 — the answer's calls, held back from the body
   * (`computeStructuralCeilingBasis`). OPTIONAL: a receipt minted before the
   * member existed parses, and has no reserve.
   */
  serve_reserve_attempts: z.number().int().nonnegative().optional(),
  hold_cap: z.number().int().positive(),
  final_retry_attempts: z.number().int().positive(),
  formula_version: z.string().trim().min(1),
  bounds_source_ref: z.string().trim().min(1),
  /**
   * Debate shape (spec 2026-10-12 §3.6): the run's frozen sizes; present exactly on a DR-185-shape-v1 receipt (version 1)
   * or a DR-185-shape-v2 one (version 2, V4 start step Task 13: a path debate's sizes), or a DR-185-shape-v2-end-game one (version 2
   * with `end_game_attackers`: a path debate whose answer is the thing the person asked for).
   */
  shape: z.discriminatedUnion("version", [debateShapeReceiptSchema, debateShapeReceiptV2Schema]).optional(),
  /** Length guidance (spec 2026-10-15 §3.1): the run's frozen numbers; present exactly when the row was in force at admission. */
  length: lengthGuidanceReceiptSchema.optional(),
  /**
   * Engine redesign (INTERFACE §3.2): the run's engine-2 values and extra sites; present exactly when the engine row was
   * in force at admission. Absent: engine 1. Not tied to `formula_version` (unlike `shape`).
   */
  engine: engineReceiptSchema.optional(),
  /**
   * Web search (plan 2026-10-30, W2-2): the run's web part (searches, reader calls, pick calls, readers 2-3 calls);
   * present exactly when the run was admitted with web search on. Absent: no web part, today's receipt.
   */
  web: webReceiptAnySchema.optional(),
  /**
   * Present (and true) exactly when the run was admitted while the structure-repair model's gate was shut and none of
   * its seats was on that gate (`receiptRefusesStructureRepair`). Absent: today's receipt.
   */
  [NO_STRUCTURE_REPAIR_RECEIPT_MEMBER]: z.literal(true).optional(),
  /**
   * Present (and true) exactly when the path debate was admitted on the AIs of one company (`receiptIsOneCompany`). Absent:
   * today's receipt, several companies.
   */
  [ONE_COMPANY_RECEIPT_MEMBER]: z.literal(true).optional()
}).strict().superRefine((basis, ctx) => {
  /**
   * S09B: the serve leg is disclosed TWICE — once as the billed site count
   * (`call_sites.serve`) and once as the arm it was read from (`serve_leg`) —
   * and nothing made them agree, so a basis could bill a count its own
   * disclosed leg did not support.
   *
   * The check is KEPT and its RULE is no longer restated here. Before
   * F-T17T9-3 this block re-typed the constructor's two decisions
   * (`max(composition, synthesis)` and the `>=` tie policy) as independent
   * guards; they were faithful, and they made the rule unchangeable one file
   * at a time — correcting the constructor produced bases this parser refused
   * at the run head. It now READS the rule from `SERVE_LEG`, so the receipt is
   * still checked against the constructor's rule and the two cannot drift.
   *
   * The tie policy and the larger-arm guard are GONE rather than relaxed:
   * with one arm there is nothing to select between, and the retired arm can no
   * longer appear on a receipt at all (the schema above is strict).
   *
   * WHAT THIS CHECKS, EXACTLY (codex r1 F4). Three things: the receipt's SHAPE
   * (the strict schema above), the CHAIN IDENTITY (`selected` must be
   * `SERVE_LEG.chain`), and the internal CONSISTENCY of the two disclosures
   * (`call_sites.serve` must equal the leg it discloses). It does NOT prove that
   * an accepted receipt is one the constructor would have minted: the other
   * legs — author, panel, reviewer — and `max_model_attempts` are read as
   * disclosed, and nothing here recomputes them from panel size and depth. A
   * receipt with a self-consistent serve leg and a wrong author count parses.
   */
  /**
   * I1 (P2a final review): the leg is one site per synthesis role per round, and the two roles share ONE sealed loop
   * bound (`SERVE_LEG.sites` refuses unequal bounds), so every receipt this parser can accept was minted even. An odd
   * count cannot split between the answer writer and the checker, and a reader that cannot split it must never fall
   * back to pricing the run as something else.
   */
  if (basis.serve_leg.synthesis_loop_sites % 2 !== 0) {
    ctx.addIssue({
      code: "custom",
      path: ["serve_leg", "synthesis_loop_sites"],
      message: `synthesis-loop sites ${basis.serve_leg.synthesis_loop_sites} are odd: the writer and the checker share them evenly`
    });
  }
  const billed = SERVE_LEG.billed(basis.serve_leg);
  if (basis.call_sites.serve !== billed) {
    ctx.addIssue({
      code: "custom",
      path: ["call_sites", "serve"],
      message: `serve call sites ${basis.call_sites.serve} disagree with the `
        + `${basis.serve_leg.selected} arm ${billed}`
    });
  }
  /**
   * Task M1: the reserve is the serve leg priced in attempts, as the receipt
   * itself bills it (`call_sites.serve x per_site_attempts.organ`), so a
   * receipt cannot hold back a number its own legs do not support. And it is
   * a share OF the ceiling: a reserve above it would leave the body a negative
   * allowance.
   */
  const reserve = basis.serve_reserve_attempts;
  if (reserve !== undefined) {
    const serveLegAttempts = basis.call_sites.serve * basis.per_site_attempts.organ;
    if (reserve !== serveLegAttempts) {
      ctx.addIssue({
        code: "custom",
        path: ["serve_reserve_attempts"],
        message: `serve reserve ${reserve} disagrees with the serve leg's ${serveLegAttempts} attempts`
      });
    }
    if (reserve > basis.max_model_attempts) {
      ctx.addIssue({
        code: "custom",
        path: ["serve_reserve_attempts"],
        message: `serve reserve ${reserve} exceeds the ceiling ${basis.max_model_attempts}`
      });
    }
  }
  /**
   * Debate shape (spec 2026-10-12 §3.6): a shape receipt and its formula name go together, and its legs are the ones
   * its own sizes give (`debateShapeSiteCounts`, the constructor's rule, READ here, never restated), so a receipt can
   * never bill a shape its own numbers do not support, nor carry sizes the debaters cannot fill.
   */
  const anyShape = basis.shape;
  // A version-2 member with `end_game_attackers` goes with the end-game formula, one without it with today's, so each formula refuses the
  // other's. A formula of the debate-shape family without a shape is refused whatever its name, one this release never mints included.
  const shapeFormula = anyShape === undefined ? null : anyShape.version === 1 ? DEBATE_SHAPE_FORMULA_VERSION
    : debateShapeV2FormulaOf(anyShape.end_game_attackers === undefined ? {} : { endGameAttackers: anyShape.end_game_attackers });
  if (shapeFormula !== null ? basis.formula_version !== shapeFormula
    : basis.formula_version.startsWith(DEBATE_SHAPE_FORMULA_FAMILY)) {
    ctx.addIssue({ code: "custom", path: ["shape"], message: `formula ${basis.formula_version} and its shape member disagree` });
  }
  // The end game (stage 1, Task 5): the attackers are disclosed twice, in the shape and in the leg that pays them, and the two agree on
  // every receipt: both absent on any but the end-game formula's, both there (0 too) and equal on its own.
  const attackers = anyShape?.version === 2 ? anyShape.end_game_attackers : undefined;
  if (basis.serve_leg.attack_sites !== attackers) {
    ctx.addIssue({ code: "custom", path: ["serve_leg", "attack_sites"],
      message: `attack sites ${String(basis.serve_leg.attack_sites ?? "none")} are not the shape's ${String(attackers ?? "none")} attackers` });
  }
  /**
   * V4 start step, Task 13: a path debate's legs are the ones its own sizes give (`debateShapeSiteCountsV2`, the
   * constructor's rule, READ here): author sites = map + nodes + every path's answer so far; no cross exchange (so no
   * backup); graders and reviewers on every node.
   */
  if (anyShape !== undefined && anyShape.version === 2) {
    const shape = anyShape;
    let counts: ReturnType<typeof debateShapeSiteCountsV2> | null = null;
    try {
      counts = debateShapeSiteCountsV2(debateShapeV2OfReceipt(shape), basis.depth);
    } catch (error) {
      ctx.addIssue({ code: "custom", path: ["shape", "nodes"],
        message: `shape sites cannot be counted at ${basis.depth} rounds (${error instanceof Error ? error.message : String(error)})` });
    }
    if (counts !== null && (counts.mapSites !== shape.map_sites || counts.nodes !== shape.nodes
      || counts.pathOutcomeSites !== shape.path_outcome_sites)) {
      ctx.addIssue({ code: "custom", path: ["shape", "nodes"],
        message: `shape sites ${shape.map_sites}/${shape.nodes}/${shape.path_outcome_sites} disagree with its sizes` });
    }
    const noScrutiny = shape.scrutiny === "standard";
    if (noScrutiny !== (shape.scrutiny_rounds_per_point === 0) || noScrutiny !== (shape.scrutiny_points_per_debate === 0)) {
      ctx.addIssue({ code: "custom", path: ["shape", "scrutiny"],
        message: `scrutiny ${shape.scrutiny} with ${shape.scrutiny_rounds_per_point} rounds and ${shape.scrutiny_points_per_debate} points`
          + " disagrees: standard scrutiny means 0 rounds and 0 points" });
    }
    if (basis.call_sites.author !== shape.map_sites + shape.nodes + shape.path_outcome_sites) {
      ctx.addIssue({ code: "custom", path: ["call_sites", "author"],
        message: `author sites ${basis.call_sites.author} are not map plus nodes plus path outcomes` });
    }
    if (basis.call_sites.panel !== (shape.graders + shape.close_call_extra_graders) * shape.nodes) {
      ctx.addIssue({ code: "custom", path: ["call_sites", "panel"], message: `panel sites ${basis.call_sites.panel} are not graders per node` });
    }
    if (basis.call_sites.reviewer < shape.nodes || basis.call_sites.reviewer % shape.nodes !== 0) {
      ctx.addIssue({ code: "custom", path: ["call_sites", "reviewer"],
        message: `reviewer sites ${basis.call_sites.reviewer} are not whole reviews per node (${shape.nodes} nodes)` });
    }
    if (shape.graders + shape.close_call_extra_graders > basis.panel_size - 1) {
      ctx.addIssue({ code: "custom", path: ["shape", "graders"], message: `the shape's graders exceed ${basis.panel_size} debaters` });
    }
    // A path debate with no grader is a one-company debate, and only that: a debate of several companies keeps one grader at
    // least, and a one-company debate has none at all (no company grades its own AI's work), close-call extras included.
    if (basis[ONE_COMPANY_RECEIPT_MEMBER] === true) {
      if (shape.graders !== 0 || shape.close_call_extra_graders !== 0) {
        ctx.addIssue({ code: "custom", path: ["shape", "graders"],
          message: `a one-company debate has no grader, not ${shape.graders} and ${shape.close_call_extra_graders} close-call extras` });
      }
      // Its end game keeps the plan's attackers, that company's own AIs, whatever the number of its models: 0 to 3, the shape schema's bound.
    } else {
      if (shape.graders < 1) {
        ctx.addIssue({ code: "custom", path: ["shape", "graders"], message: "a debate of several companies has one grader at least" });
      }
      // Several companies: the attackers are never the writer's own, so there are fewer of them than debaters (admission's own rule).
      if ((shape.end_game_attackers ?? 0) > basis.panel_size - 1) {
        ctx.addIssue({ code: "custom", path: ["shape", "end_game_attackers"], message: `the end game's attackers exceed ${basis.panel_size} debaters` });
      }
    }
    if (basis.per_site_attempts.cross_exchange_site !== undefined) {
      ctx.addIssue({ code: "custom", path: ["shape", "backup_sequences"], message: "a path debate provisions no backup sequence" });
    }
  }
  // Only a path debate (shape receipt v2) is ever admitted on one company: on any other receipt the member is refused.
  if (basis[ONE_COMPANY_RECEIPT_MEMBER] === true && (anyShape === undefined || anyShape.version !== 2)) {
    ctx.addIssue({ code: "custom", path: [ONE_COMPANY_RECEIPT_MEMBER], message: "only a path debate is ever admitted on one company" });
  }
  const shape = anyShape !== undefined && anyShape.version === 1 ? anyShape : undefined;
  if (shape !== undefined) {
    /**
     * T4-ABSORB (c): this refinement also runs on a receipt that already failed a non-aborting check (a depth of 0),
     * and the site count throws a plain TypeError there. A bad receipt is an ISSUE, so the refusal stays
     * RUN_COST_ENVELOPE_UNRESOLVED and never escapes the parser as a thrown TypeError.
     */
    let counts: ReturnType<typeof debateShapeSiteCounts> | null = null;
    try {
      counts = debateShapeSiteCounts(debateShapeOfReceipt(shape), basis.depth);
    } catch (error) {
      ctx.addIssue({ code: "custom", path: ["shape", "nodes"],
        message: `shape sites cannot be counted at ${basis.depth} rounds (${error instanceof Error ? error.message : String(error)})` });
    }
    if (counts !== null
      && (counts.mapSites !== shape.map_sites || counts.nodes !== shape.nodes || counts.crossNodes !== shape.cross_nodes)) {
      ctx.addIssue({ code: "custom", path: ["shape", "nodes"],
        message: `shape sites ${shape.map_sites}/${shape.nodes}/${shape.cross_nodes} disagree with its sizes` });
    }
    // T4-ABSORB (b): standard scrutiny has no budget, and a budget is never standard (as the ceiling's shape check).
    const noScrutiny = shape.scrutiny === "standard";
    if (noScrutiny !== (shape.scrutiny_rounds_per_point === 0) || noScrutiny !== (shape.scrutiny_points_per_debate === 0)) {
      ctx.addIssue({ code: "custom", path: ["shape", "scrutiny"],
        message: `scrutiny ${shape.scrutiny} with ${shape.scrutiny_rounds_per_point} rounds and ${shape.scrutiny_points_per_debate} points`
          + " disagrees: standard scrutiny means 0 rounds and 0 points" });
    }
    if (basis.call_sites.author !== shape.map_sites + shape.nodes) {
      ctx.addIssue({ code: "custom", path: ["call_sites", "author"], message: `author sites ${basis.call_sites.author} are not map plus nodes` });
    }
    if (basis.call_sites.panel !== (shape.graders + shape.close_call_extra_graders) * shape.nodes) {
      ctx.addIssue({ code: "custom", path: ["call_sites", "panel"], message: `panel sites ${basis.call_sites.panel} are not graders per node` });
    }
    // T4-ABSORB (b): the ceiling bills r x nodes reviewer sites with the sealed r >= 1; r is not on the receipt, so
    // the leg must be a whole, positive number of reviews on every node.
    if (basis.call_sites.reviewer < shape.nodes || basis.call_sites.reviewer % shape.nodes !== 0) {
      ctx.addIssue({ code: "custom", path: ["call_sites", "reviewer"],
        message: `reviewer sites ${basis.call_sites.reviewer} are not whole reviews per node (${shape.nodes} nodes)` });
    }
    if (shape.answers > basis.panel_size || shape.map_ais > basis.panel_size
      || shape.graders + shape.close_call_extra_graders > basis.panel_size - 1) {
      ctx.addIssue({ code: "custom", path: ["shape", "answers"], message: `the shape's sizes exceed ${basis.panel_size} debaters` });
    }
    if ((basis.per_site_attempts.cross_exchange_site !== undefined) !== (shape.backup_sequences === 1)) {
      ctx.addIssue({ code: "custom", path: ["shape", "backup_sequences"], message: "the backup flag and the per-site attempts disagree" });
    }
  }
  /**
   * Engine redesign (INTERFACE §3.2): engine 2 is always lengthed, and the engine's added calls are its own sites at
   * the panel-member allowance, so a receipt can never carry engine values without the words, nor bill engine calls
   * its own sites do not give.
   */
  const engine = basis.engine;
  if (engine !== undefined) {
    if (basis.length === undefined) {
      ctx.addIssue({ code: "custom", path: ["engine"], message: "the engine member needs the length member" });
    }
    const added = (engine.sites.comparing_judges + engine.sites.investigations + engine.sites.answer_check)
      * basis.per_site_attempts.panel_member;
    if (engine.sites.added_model_attempts !== added) {
      ctx.addIssue({ code: "custom", path: ["engine", "sites", "added_model_attempts"],
        message: `engine added attempts ${String(engine.sites.added_model_attempts)} disagree with its sites' ${String(added)}` });
    }
    // V4 start step, Task 54e (the owner's answer of 5 Nov, "One per path"): the investigation sites are the row's cap, and on a
    // paid path debate (shape receipt v2) one per path at least: the ceiling's rule (`investigationSitesOf`), READ here.
    // Review of Task 54e: as T4-ABSORB (c)'s site count above, a receipt that already failed a range check (paths or a cap below
    // 0) reaches here, and the rule throws a plain TypeError there: an ISSUE, never a TypeError escaping the parser.
    const pathDebate = anyShape !== undefined && anyShape.version === 2 ? { plan: anyShape.plan, paths: anyShape.paths } : null;
    let investigations: number | null = null;
    try {
      investigations = investigationSitesOf(engine.investigate.max_per_debate, pathDebate);
    } catch (error) {
      ctx.addIssue({ code: "custom", path: ["engine", "sites", "investigations"],
        message: `investigation sites cannot be counted (${error instanceof Error ? error.message : String(error)})` });
    }
    if (investigations !== null && engine.sites.investigations !== investigations) {
      ctx.addIssue({ code: "custom", path: ["engine", "sites", "investigations"],
        message: `investigation sites ${String(engine.sites.investigations)} are not ${String(investigations)}` });
    }
  }
});

export interface CostEnvelopeBasis {
  readonly maxModelAttempts: number;
  readonly panelSize: number;
  readonly depth: number;
  /** The serve leg the receipt discloses, so a reader need not re-parse it. */
  readonly serveLeg: {
    readonly synthesisLoopSites: number;
    readonly selected: typeof SERVE_LEG.chain;
  };
  /**
   * Task M1: the attempts held back for the answer's calls. 0 for a receipt
   * minted before the member existed, whose every call sees the whole ceiling.
   */
  readonly serveReserveAttempts: number;
  /**
   * Debate shape: the sizes the run was admitted with (DR-185-shape-v1 only); absent on every other receipt. The ONE
   * reader of a shaped receipt (PF7): later readers take the sizes from here, never from `wire.shape`.
   */
  readonly shape?: DebateShapeCeilingInput;
  /** V4 start step, Task 13: a path debate's sizes (shape receipt v2); absent on every other receipt, never with `shape`. */
  readonly shapeV2?: DebateShapeV2Input;
  /** Length guidance: the numbers the run was admitted with; absent on every run admitted without the row. */
  readonly length?: LengthGuidance;
  /**
   * Engine redesign: the engine-2 values the run was admitted with; absent on every engine-1 run. Read it through
   * `engineOfRun(basis)` (`@debateai/register`), never from `wire.engine`.
   */
  readonly engine?: EngineSettings;
  /** Web search (W2-2): the web part the run was admitted with; absent on every run admitted without web search. */
  readonly web?: WebSites;
  readonly wire: Readonly<Record<string, unknown>>;
}

/**
 * Task M1 — THE ATTEMPT CEILING A CALL OF THIS PHASE SEES. A call made while
 * the debate is argued (BODY) sees the pinned ceiling less the answer's
 * reserve; an answer-writing call (SERVE) sees the whole ceiling. Both count
 * the run's same attempts, so a body that uses up its calls leaves the answer
 * its calls. With no reserve on the receipt both are the pinned ceiling.
 */
export function attemptCeilingForPhase(basis: CostEnvelopeBasis, phase: CostEnvelopePhase): number {
  if (!isCostEnvelopePhase(phase)) throw new TypeError("MODEL_SPEND_PHASE_INVALID");
  return phase === "SERVE" ? basis.maxModelAttempts : basis.maxModelAttempts - basis.serveReserveAttempts;
}

export function parseCostEnvelopeBasis(value: unknown): CostEnvelopeBasis {
  const parsed = costEnvelopeBasisSchema.safeParse(value);
  if (!parsed.success) {
    /**
     * T17B/B2 — the refusal names WHICH check refused.
     *
     * Every basis defect used to produce one identical sentence, so no caller
     * and no test could tell the cross-field guards apart. That is the shape
     * D56 rules out: a guard whose firing cannot be observed cannot be shown to
     * fire for the reason it exists, and two guards that are indistinguishable
     * at the surface are indistinguishable to a mutant too — one of them can be
     * deleted with every test still green.
     *
     * The CODE is unchanged, and the original sentence is kept as the prefix,
     * so the existing consumers and the assertion that matches that sentence
     * are unaffected. Only the numbers and enum names already present in the
     * rejected receipt are appended.
     */
    throw new TypedDomainError(
      "RUN_COST_ENVELOPE_UNRESOLVED",
      "The run head has no valid register-supplied cost-envelope basis: "
        + parsed.error.issues.map((issue) => issue.message).join("; ")
    );
  }
  return Object.freeze({
    maxModelAttempts: parsed.data.max_model_attempts,
    panelSize: parsed.data.panel_size,
    depth: parsed.data.depth,
    serveLeg: Object.freeze({
      synthesisLoopSites: parsed.data.serve_leg.synthesis_loop_sites,
      selected: parsed.data.serve_leg.selected
    }),
    serveReserveAttempts: parsed.data.serve_reserve_attempts ?? 0,
    ...(parsed.data.shape === undefined ? {}
      : parsed.data.shape.version === 1 ? { shape: debateShapeOfReceipt(parsed.data.shape) } : { shapeV2: debateShapeV2OfReceipt(parsed.data.shape) }),
    ...(parsed.data.length === undefined ? {} : { length: lengthGuidanceOfReceipt(parsed.data.length) }),
    ...(parsed.data.engine === undefined ? {} : { engine: engineSettingsOfReceipt(parsed.data.engine) }),
    ...(parsed.data.web === undefined ? {} : { web: webSitesOfReceipt(parsed.data.web) }),
    wire: Object.freeze(parsed.data)
  });
}

export type RowBudgetOutcome =
  | { readonly kind: "NOT_SKIPPED" }
  | { readonly kind: "SKIPPED"; readonly outcome: "SKIPPED_BY_BUDGET"; readonly conditionMark: "SKIPPED-BY-BUDGET" }
  | { readonly kind: "REFUSED"; readonly outcome: "REFUSED"; readonly reason: "PROTECTED_CORE_REFUSES_SKIP" | "CORRECTNESS_ROW_REFUSES_SKIP" };

export function decideRowBudgetOutcome(
  batteryRowId: RatifiedBatteryRowId,
  envelopeExhausted: boolean
): RowBudgetOutcome {
  if (!envelopeExhausted) return Object.freeze({ kind: "NOT_SKIPPED" });
  const contract = BATTERY_BUDGET_CONTRACTS.find((row) => row.batteryRowId === batteryRowId)!;
  if (contract.skipPolicy === "SKIPPABLE_BY_BUDGET") {
    return Object.freeze({
      kind: "SKIPPED",
      outcome: "SKIPPED_BY_BUDGET",
      conditionMark: "SKIPPED-BY-BUDGET"
    });
  }
  return Object.freeze({
    kind: "REFUSED",
    outcome: "REFUSED",
    reason: contract.skipPolicy === "PROTECTED_CORE_REFUSES_SKIP"
      ? "PROTECTED_CORE_REFUSES_SKIP"
      : "CORRECTNESS_ROW_REFUSES_SKIP"
  });
}

export interface PendingBudgetRow {
  readonly batteryRowId: RatifiedBatteryRowId;
  readonly affectedNodeIds: readonly string[];
}

export type BudgetPressureDecision =
  | {
      readonly kind: "WITHIN_ENVELOPE";
      readonly state: "WITHIN";
      readonly consumedModelAttempts: number;
    }
  | {
      readonly kind: "HARD_STOP";
      readonly state: "EXHAUSTED";
      readonly consumedModelAttempts: number;
      readonly enrichmentSkips: readonly {
        readonly batteryRowId: RatifiedBatteryRowId;
        readonly outcome: "SKIPPED_BY_BUDGET";
        readonly conditionMark: "SKIPPED-BY-BUDGET";
        readonly affectedNodeIds: readonly string[];
      }[];
      readonly protectedCoreRefusals: readonly {
        readonly batteryRowId: RatifiedBatteryRowId;
        readonly outcome: "REFUSED";
        readonly reason: "PROTECTED_CORE_REFUSES_SKIP";
        readonly affectedNodeIds: readonly string[];
      }[];
      readonly terminal: {
        readonly conditionMark: "ENVELOPE_EXHAUSTED";
        readonly servedNodeIds: readonly string[];
      };
    };

export function decideBudgetPressure(input: {
  readonly basis: CostEnvelopeBasis;
  readonly consumedModelAttempts: number;
  /**
   * T17B/B1 — how many FURTHER attempts the caller is asking about, default 0.
   *
   * THE TWO EQUALITY CONTEXTS. This function was being asked two different
   * questions through one branch whose only input was the post-consumption
   * count, and at `consumed == max` those questions have OPPOSITE answers:
   *
   *   pending 0 — "has this run spent MORE than it was allowed?"  no  -> WITHIN
   *   pending 1 — "may this run spend ANOTHER attempt?"           no  -> HARD_STOP
   *
   * J28 ruled the first one, and it stays exactly as it was: a run that
   * completes having spent its whole envelope is WITHIN and keeps its answer.
   * The second is what `assertModelAttemptAllowed` has always decided when it
   * refuses at `consumed >= max`; before this parameter existed the runner's
   * catch re-derived that refusal from the count alone, got J28's WITHIN back,
   * and rethrew — so a refused attempt reached neither the components-only
   * envelope terminal nor an ENVELOPE_EXHAUSTED record.
   *
   * The caller now says WHICH question it is asking instead of the branch
   * guessing from a number that cannot distinguish them.
   */
  readonly pendingModelAttempts?: number;
  /**
   * V-28 (DL4-F2) — THE HARD STOP THAT IS NOT ABOUT ATTEMPTS.
   *
   * The attempt ceiling and the spend bounds are independent limits on the same
   * run: a cheap topology can exhaust its attempts with money to spare, and one
   * expensive call can spend the money with dozens of attempts untouched. When
   * a spend bound refuses, this flag says so, and the run takes the SAME
   * components-only terminal the attempt ceiling has always taken — inheriting
   * every guarantee that path carries (the verified components are served, a
   * served statement is never retracted, DEFECT and ENVELOPE_EXHAUSTED stay
   * independent) instead of growing a second one.
   *
   * NAMED `forceHardStop`, not `moneyEnvelopeReached`: ruling R2 made an
   * unbillable vendor take this branch too, so "money" stopped being the truth
   * about what sets it. The caller decides WHICH bound spoke; this says only
   * that the answer is no.
   *
   * `consumedModelAttempts` is still reported as it stands: the run did not
   * overspend attempts, and saying it did would be a falsehood on the record.
   */
  readonly forceHardStop?: boolean;
  readonly pendingRows: readonly PendingBudgetRow[];
  readonly verifiedNodeIds: readonly string[];
}): BudgetPressureDecision {
  if (!Number.isInteger(input.consumedModelAttempts) || input.consumedModelAttempts < 0) {
    throw new TypeError("ATTEMPT_LEDGER_CONSUMPTION_INVALID");
  }
  const pendingModelAttempts = input.pendingModelAttempts ?? 0;
  if (!Number.isInteger(pendingModelAttempts) || pendingModelAttempts < 0) {
    throw new TypeError("ATTEMPT_LEDGER_PENDING_INVALID");
  }
  /**
   * J28 — the REPORTING comparison follows the PERMISSION comparison.
   * `assertModelAttemptAllowed` PERMITS exactly `maxModelAttempts` attempts
   * (it refuses at `consumed >= max`), so a run that spends exactly what the
   * structure permits has not exceeded anything and is WITHIN. Reporting that
   * state as EXHAUSTED made a lawful maximum-path run complete and then say it
   * had run out — and, worse, fired the envelope terminal that REPLACED the
   * answer it had just served (`makeEnvelopeTerminal`, in the runner's serve
   * section). Nothing about what is ALLOWED changes here; only what the run
   * says about itself. V-S09-8 records the alternative reading, which is V's.
   *
   * The `+ pendingModelAttempts` term is what keeps that ruling intact while
   * still telling the truth about a REFUSED attempt: at the default 0 this is
   * character-for-character J28's comparison, and the refusal context supplies
   * the 1 that makes its own question the one being answered.
   */
  if (input.forceHardStop !== true
    && input.consumedModelAttempts + pendingModelAttempts <= input.basis.maxModelAttempts) {
    return Object.freeze({
      kind: "WITHIN_ENVELOPE",
      state: "WITHIN",
      consumedModelAttempts: input.consumedModelAttempts
    });
  }
  if (input.verifiedNodeIds.length === 0) {
    throw new TypedDomainError(
      "ENVELOPE_EXHAUSTED_WITHOUT_VERIFIED_COMPONENTS",
      "A hard stop must identify the already-verified components it can serve"
    );
  }
  const enrichmentSkips: Array<Extract<BudgetPressureDecision, { kind: "HARD_STOP" }>["enrichmentSkips"][number]> = [];
  const protectedCoreRefusals: Array<Extract<BudgetPressureDecision, { kind: "HARD_STOP" }>["protectedCoreRefusals"][number]> = [];
  for (const pending of input.pendingRows) {
    const decision = decideRowBudgetOutcome(pending.batteryRowId, true);
    if (decision.kind === "SKIPPED") {
      if (pending.affectedNodeIds.length === 0) {
        throw new TypedDomainError("BUDGET_SKIP_AFFECTED_NODES_REQUIRED", pending.batteryRowId);
      }
      enrichmentSkips.push(Object.freeze({
        batteryRowId: pending.batteryRowId,
        outcome: decision.outcome,
        conditionMark: decision.conditionMark,
        affectedNodeIds: Object.freeze([...pending.affectedNodeIds])
      }));
    } else if (decision.kind === "REFUSED" && decision.reason === "PROTECTED_CORE_REFUSES_SKIP") {
      protectedCoreRefusals.push(Object.freeze({
        batteryRowId: pending.batteryRowId,
        outcome: decision.outcome,
        reason: decision.reason,
        affectedNodeIds: Object.freeze([...pending.affectedNodeIds])
      }));
    }
  }
  return Object.freeze({
    kind: "HARD_STOP",
    state: "EXHAUSTED",
    consumedModelAttempts: input.consumedModelAttempts,
    enrichmentSkips: Object.freeze(enrichmentSkips),
    protectedCoreRefusals: Object.freeze(protectedCoreRefusals),
    terminal: Object.freeze({
      conditionMark: "ENVELOPE_EXHAUSTED",
      servedNodeIds: Object.freeze([...input.verifiedNodeIds])
    })
  });
}

export interface ConvergenceSnapshot {
  readonly semanticsRef: string;
  readonly topologyRef: string;
  readonly evidenceTopologyRef: string;
  readonly strengths: Readonly<Record<string, number>> | null;
}

export type ConvergenceComparison =
  | { readonly kind: "NOT_COMPARABLE"; readonly reason: "FIRST_EVALUATION" | "SEMANTICS_CHANGED" | "TOPOLOGY_CHANGED" | "STRENGTHS_UNAVAILABLE" }
  | { readonly kind: "COMPARABLE"; readonly converged: boolean; readonly maxDelta: number };

export function compareConvergence(input: {
  readonly previous: ConvergenceSnapshot | null;
  readonly current: ConvergenceSnapshot;
  readonly epsilon: number;
}): ConvergenceComparison {
  if (!Number.isFinite(input.epsilon) || input.epsilon < 0) throw new TypeError("CONVERGENCE_EPSILON_INVALID");
  if (input.previous === null) return Object.freeze({ kind: "NOT_COMPARABLE", reason: "FIRST_EVALUATION" });
  if (input.previous.semanticsRef !== input.current.semanticsRef) {
    return Object.freeze({ kind: "NOT_COMPARABLE", reason: "SEMANTICS_CHANGED" });
  }
  if (
    input.previous.topologyRef !== input.current.topologyRef
    || input.previous.evidenceTopologyRef !== input.current.evidenceTopologyRef
  ) {
    return Object.freeze({ kind: "NOT_COMPARABLE", reason: "TOPOLOGY_CHANGED" });
  }
  if (input.previous.strengths === null || input.current.strengths === null) {
    return Object.freeze({ kind: "NOT_COMPARABLE", reason: "STRENGTHS_UNAVAILABLE" });
  }
  const overlappingNodeIds = Object.keys(input.current.strengths)
    .filter((nodeId) => Object.hasOwn(input.previous!.strengths!, nodeId));
  if (overlappingNodeIds.length === 0) {
    return Object.freeze({ kind: "NOT_COMPARABLE", reason: "STRENGTHS_UNAVAILABLE" });
  }
  const maxDelta = Math.max(...overlappingNodeIds.map((nodeId) => Math.abs(
    input.current.strengths![nodeId]! - input.previous!.strengths![nodeId]!
  )));
  return Object.freeze({ kind: "COMPARABLE", converged: maxDelta <= input.epsilon, maxDelta });
}

export class BudgetRepository {
  readonly #ledger: LedgerRepository;

  constructor(private readonly pool: Pool) {
    this.#ledger = new LedgerRepository(pool);
  }

  /**
   * The run-wide attempt ceiling's count. Preview retry fix, option B (spec 2026-10-11 §1.2 (d)): REFUSED
   * rows (provably unbilled refusals) are left out, so a storm of free 429s never turns into
   * RUN_COST_ENVELOPE_EXHAUSTED. LG-A (spec 2026-10-15, L32): a story's structure-repair call
   * (`REPAIR:STRUCTURE:STORY:…`) is the story's, like the story call it repairs, so it is left out too.
   */
  async countRunModelAttempts(runId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      // 0253: an attempt whose charge the site took over (0165's call waiver) is not counted against the run's ceiling a second time.
      // The waived attempts are read once per query (a scalar subquery), not once per row.
      `SELECT count(*)::text AS count
       FROM ledger.ledger_entry
       WHERE run_id = $1 AND action_kind = 'MODEL_CALL' AND outcome <> 'REFUSED'
         AND call_site_key NOT LIKE 'STORY:%'
         AND call_site_key NOT LIKE 'REPAIR:STRUCTURE:STORY:%'
         AND NOT evaluator.ledger_entry_is_authenticated_scope(ledger_entry_id)
         AND (attempt_id IS NULL OR NOT (attempt_id = ANY ((SELECT ledger.call_waived_attempts_of_run($1))::uuid[])))`,
      [runId]
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async readPinnedBasis(runId: string): Promise<CostEnvelopeBasis> {
    const result = await this.pool.query<{ envelope_basis: unknown }>(
      "SELECT envelope_basis FROM core.run WHERE run_id = $1",
      [runId]
    );
    if (result.rows[0] === undefined) throw new TypedDomainError("RUN_NOT_FOUND", runId);
    return parseCostEnvelopeBasis(result.rows[0].envelope_basis);
  }

  /**
   * Task M1: asked with the call's phase. A BODY call is refused at the pinned
   * ceiling less the answer's reserve, a SERVE call at the whole ceiling
   * (`attemptCeilingForPhase`); the code is the same for both.
   *
   * Parallel AI calls (spec 2026-10-12 §3.5): `inFlightAttempts` is how many
   * OTHER calls of this run are in flight in this process — sent, or about to
   * be, with no ledger row yet. The call is allowed iff
   * `consumed + inFlightAttempts < ceiling`. The caller counts them BEFORE this
   * reads the ledger, so a call that settles in between is seen in one place or
   * the other (or both: the conservative side). Absent means 0: today's rule.
   */
  async assertModelAttemptAllowed(
    runId: string,
    phase: CostEnvelopePhase,
    options?: Readonly<{ inFlightAttempts?: number }>
  ): Promise<void> {
    if (!isCostEnvelopePhase(phase)) throw new TypeError("MODEL_SPEND_PHASE_INVALID");
    const inFlight = options?.inFlightAttempts ?? 0;
    if (!Number.isSafeInteger(inFlight) || inFlight < 0) throw new TypeError("MODEL_ATTEMPT_IN_FLIGHT_INVALID");
    const basis = await this.readPinnedBasis(runId);
    const ceiling = attemptCeilingForPhase(basis, phase);
    const consumed = await this.countRunModelAttempts(runId);
    if (consumed + inFlight >= ceiling) {
      // Engine money rule, Task M2 polish: the counts ride the refusal, as the
      // money refusal's "spent X of Y" does, so a ceiling set below one call can
      // be told from a re-claim that inherited an earlier claim's attempts.
      throw new TypedDomainError(
        "RUN_COST_ENVELOPE_EXHAUSTED",
        `Run ${runId} exhausted the ${phase} share of its pinned computed structural ceiling:`
          + ` the next call would be attempt ${consumed + inFlight + 1} of a ${phase} ceiling of ${ceiling}`
          + ` (the whole ceiling is ${basis.maxModelAttempts})`
          + (inFlight === 0 ? "" : `, with ${inFlight} other call${inFlight === 1 ? "" : "s"} in flight`)
      );
    }
  }

  async evaluateRunPressure(input: {
    readonly runId: string;
    readonly basis: CostEnvelopeBasis;
    /** T17B/B1 — see `decideBudgetPressure`: which question the caller is asking. */
    readonly pendingModelAttempts?: number;
    /** V-28 — see `decideBudgetPressure`: a spend bound refused the next call. */
    readonly forceHardStop?: boolean;
    readonly pendingRows: readonly PendingBudgetRow[];
    readonly verifiedNodeIds: readonly string[];
  }): Promise<BudgetPressureDecision> {
    return decideBudgetPressure({
      basis: input.basis,
      consumedModelAttempts: await this.countRunModelAttempts(input.runId),
      // Resolved here rather than forwarded as `undefined`: the repo builds under
      // `exactOptionalPropertyTypes`, so an absent caller means 0, explicitly.
      pendingModelAttempts: input.pendingModelAttempts ?? 0,
      forceHardStop: input.forceHardStop ?? false,
      pendingRows: input.pendingRows,
      verifiedNodeIds: input.verifiedNodeIds
    });
  }

  async recordDecision(input: {
    readonly runId: string;
    readonly workItemId: string;
    readonly attemptId: string;
    readonly actorRef: string;
    readonly contractHash: string;
    readonly decision: BudgetPressureDecision;
  }): Promise<void> {
    const now = new Date();
    if (input.decision.kind === "HARD_STOP") {
      for (const row of input.decision.enrichmentSkips) {
        await this.#ledger.append({
          runId: input.runId,
          attemptId: input.attemptId,
          actionKind: "BUDGET_SKIP",
          subjectItemId: input.workItemId,
          stanceAtAction: "UNASSIGNED",
          outcome: row.outcome,
          actorRef: input.actorRef,
          inputHash: createHash("sha256").update(JSON.stringify({
            batteryRowId: row.batteryRowId,
            affectedNodeIds: row.affectedNodeIds
          })).digest("hex"),
          contractHash: input.contractHash,
          startedAt: now,
          finishedAt: now
        });
      }
      for (const row of input.decision.protectedCoreRefusals) {
        await this.#ledger.append({
          runId: input.runId,
          attemptId: input.attemptId,
          actionKind: "BUDGET_SKIP",
          subjectItemId: input.workItemId,
          stanceAtAction: "UNASSIGNED",
          outcome: row.outcome,
          actorRef: input.actorRef,
          inputHash: createHash("sha256").update(JSON.stringify({
            batteryRowId: row.batteryRowId,
            reason: row.reason
          })).digest("hex"),
          contractHash: input.contractHash,
          startedAt: now,
          finishedAt: now
        });
      }
    }
    await withWriteTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
         VALUES ($1,$2,'ENVELOPE_CONSUMED',$3::jsonb)`,
        [input.runId, await allocateSequence(client), JSON.stringify(input.decision.consumedModelAttempts)]
      );
      if (input.decision.kind === "HARD_STOP" && input.decision.enrichmentSkips.length > 0) {
        await client.query(
          `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
           VALUES ($1,$2,'ENVELOPE_STATE',$3::jsonb)`,
          [input.runId, await allocateSequence(client), JSON.stringify("ENRICHMENT_SKIPPED")]
        );
      }
      if (input.decision.kind === "HARD_STOP") {
        await client.query(
          `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
           VALUES ($1,$2,'ENVELOPE_STATE',$3::jsonb)`,
          [input.runId, await allocateSequence(client), JSON.stringify("EXHAUSTED")]
        );
      }
    });
  }
}
