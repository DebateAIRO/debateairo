import { passwordResetEndpointContracts, passwordResetContractSchemas } from "./password-reset.js";
import { MADE_BY_NEWER_RELEASE } from "./http-error.js";
import { RUN_VISIBILITY_PUBLIC_STAGES } from "./run-visibility-stages.js";
import { mfaRecoveryEndpointContracts, backupEmailEndpointContracts, mfaRecoveryContractSchemas, recoveryPermitEndpointContracts, recoveryPermitContractSchemas } from "./mfa-recovery.js";
export * from "./password-reset.js";
export * from "./mfa-recovery.js";
import { socialAuthContractSchemas } from './social-auth.js';
export * from './social-auth.js';
import { staffContractInventory, fundedStaffContractInventory } from "./staff-access.js";
export * from "./staff-access.js";
export * from "./failed-tasks.js";
import { FinishedMailRequestSchema, FinishedMailResponseSchema } from "./failed-tasks.js";
// The door to a failed task's content and the team alarms (0258), on the Team page.
export * from "./failed-task-door.js";
export * from "./right-now.js";
import { z } from "zod";
import { QuestionLanguageChoiceSchema, QuestionLanguageOfferSchema, SiteLanguageSchema, type QuestionLanguageOffer } from "./question-language.js";
export * from "./question-language.js";
// V4 start step, Task 9: the step before Start's ids, limits and wire shapes.
export * from "./start-paths.js";
import {
  StartCheckEventSchema, StartCheckRequestSchema, StartCheckSchema, StartCombineRequestSchema, StartCombineResponseSchema, StartFitRequestSchema,
  StartFitResponseSchema, StartListsEventSchema, StartListsRequestSchema, StartMergeEventSchema, StartMergeRequestSchema, StartPathsSchema, StartRefSchema
} from "./start-paths.js";
// V4 start step, Task 15: a path debate's results per path.
export * from "./path-outcome.js";
// V4 start step, Task 16: Answer.branches, the run read's and the public snapshot's paths.
export * from "./branches.js";
import { ANSWER_BRANCH_LIMITS, AnswerBranchesSchema, PublicBranchesSchema } from "./branches.js";
// V4 start step, Task 57a: the run read's progress of each path and the carry-on part.
export * from "./run-paths.js";
import { CARRY_ON_PARTS, RUN_ANSWER_STEPS, RunPathProgressSchema } from "./run-paths.js";
// How many AI calls a debate's paths made, and what for: the owner's read and the shared debate's copy.
export * from "./run-calls.js";
import { PublicRunCallsSchema, RunCallsSchema, RunTotalsSchema } from "./run-calls.js";
// V4 start step, Task 39c: a question not started yet, as the account keeps it (saved questions spec 2026-11-04).
export * from "./saved-questions.js";
import { SavedQuestionIdSchema } from "./saved-questions.js";
// V4 start step, Task 39e: the five saved-question routes' requests and answers, in the inventory's resources.
import {
  SavedQuestionCreateSchema, SavedQuestionListSchema, SavedQuestionReadSchema, SavedQuestionSaveSchema, SavedQuestionWrittenSchema
} from "./saved-questions.js";
// The dig brief: what a dig will try to settle, written before it starts.
export * from "./before-start.js";
import { BeforeStartIdSchema } from "./before-start.js";
export * from "./dig-brief.js";
export * from "./live-line.js";
import { LiveLineFrameSchema, LiveLineLookSchema } from "./live-line.js";
import { DigBriefRequestSchema, DigBriefResponseSchema } from "./dig-brief.js";
import { SessionSchema, LegalDocumentPairSchema } from "./auth-shared.js";
export * from "./auth-shared.js";
import { ConsumerAuthenticationCredentialSchema, consumerAuthContractSchemas } from "./consumer-auth.js";
export * from "./consumer-auth.js";
import { ABSTENTION_KINDS, CONDITION_MARKS, DEBATE_ROLES, LEDGER_ACTION_KINDS, LEDGER_OUTCOMES, MODEL_STRENGTHS, READING_LEVELS, SERVED_ROOT_RULE_HISTORY, TIER_SOURCES } from "@debateai/kernel";
import { PlanTierSchema } from "./plan-tiers.js"; export * from "./plan-tiers.js";
import { MakerLineageSchema, PublicMakerLineageSchema } from "./lineage.js"; export * from "./lineage.js";
import { AnswerStorySchema, PublicStoryShortSchema, StoryLanguageTagSchema } from "./story.js"; export * from "./story.js";
import { AnswerDisclosureSchema, AnswerFloorSchema } from "./disclosure.js"; export * from "./disclosure.js";
import { VerdictStateSchema } from "./verdict-state.js"; export * from "./verdict-state.js";
import { DebateMapViewSchema } from "./map-view.js"; export * from "./map-view.js";
import {
  ReadingLevelStateSchema, ReadingLevelSaveRequestSchema, LastVisitSchema, LastVisitRecordRequestSchema, LastVisitRecordedSchema,
  DigLinkRecordSchema, DigLinksSchema, DigLinkRecordRequestSchema, DigLinkRecordedSchema, DigLinkModeSchema
} from "./account-memory.js";
export * from "./account-memory.js";
import { PrivateCopyStartRefusedSchema, OwnPrivateCopySchema, PrivateCopyDeleteRequestSchema, PrivateCopyDeleteAnswerSchema, PrivateCopyPageSchema, PrivateCopyOfferSchema, PrivateCopyRetryAnswerSchema, PrivateCopyListSchema, PrivateCopyListEntrySchema, PublicDebateRefusedSchema, PublicReportAcceptedSchema, PublicReportRequestSchema, AnswerContributionSchema, AnswerMainAnswerSchema, MainAnswerVersionSchema, PublicContributionSchema, PublicDigParentSchema, PublicMainAnswerSchema, PurposeLinesSchema, AskClarifyRequestSchema, AskClarifyResponseSchema, AnswerWebSchema, AskParentSchema, DebateInvestigationSchema, DigSharePercentSchema, TypicalShareSchema, RunQuotaExpectedSchema, DigSuggestionSchema, InvestigationCloseRequestSchema,
  ResearchedAddRequestSchema, ResearchedAddedSchema, ResearchedRefusedSchema, RoomReserveSchema, WebOtherPageSchema, WebPathSchema, WebSourceSchema,
  WEB_CONTRACT_LIMITS, AnswerDigSchema, AnswerPathRewritesSchema, DigTooDeepSchema, DigPicksOnePathSchema, DigFreePicksMaxSchema, DigOpenPointGoneSchema, MonthPauseSchema, PathRewriteSchema,
  PathRewritesSchema, PointOfViewVerdictSchema, RoomNewStartsSchema, RunContinueRefusedSchema, RunContinueRequestSchema,
  RunCancelRequestSchema, RunCancelledSchema, RunContinuedSchema, RunNotCancelledSchema, RunNotContinuedSchema, UsageBorrowSchema, UsageBorrowsSchema,
  OtherCompanyCheckedSchema, OwnPublicVotesSchema, OwnPublicDebateSchema, PublicVoteAnswerSchema, PublicVoteRequestSchema, PublicTrustCountsSchema, OwnerPublicChangesSchema,
  PublicCardsFields } from "./web.js";
export * from "./web.js";
// What a dig gave back: its result word (decided by code), what it settled and what it left open, and what would change the answer now.
import { DugCardsSchema, OpenNowSchema } from "./dig-result.js";
export * from "./dig-result.js";
export * from "./open-question-pick.js";
// Stage 1 "one answer": the thing the person asked for, as the answer, and the notebook it is written from.
import { CorrectedEndGameSchema, END_GAME_VERSION_PATTERN, EndGameSchema, PageEndGameSchema } from "./end-game.js";
export * from "./end-game.js";
export * from "./notebook.js";
export * from "./public-notebook.js";
export * from "./public-material.js";
import { InvestigationReopenRequestSchema, InvestigationReopenedSchema, InvestigationReportAcceptedSchema, InvestigationReportsSchema,
  InvestigationReportWritingSchema, PublicReportVersionSchema } from "./investigation-report.js";
export * from "./investigation-report.js";
// Migration 0206: why an automated check kept something of a person's off a public page, said to that person alone.
export * from "./refusal-reason.js";
import { PublicRefusalReasonSchema } from "./refusal-reason.js";
export * from "./crisis.js";
export * from "./question-check.js";
export * from "./harm-helpline.js";
import { SynthesisCheckHoldSchema, SynthesisFlagSchema, RemovalNoticeTakeSchema } from "./synthesis-check.js";
export * from "./synthesis-check.js";
import { PublicationReviewSummarySchema } from "./publication-review.js";
export * from "./publication-review.js";
export * from "./publication-review-snapshot.js";
export * from "./romania-address.js";
export * from "./billing-address.js";
// The help chat's message body and the conversation token it carries back (migration 0252).
export * from "./support-chat.js";

export const RiskTierSchema = z.enum(["casual", "standard", "high-stakes"]);
export const TierSourceSchema = z.enum(TIER_SOURCES);
export const AskTierSourceSchema = z.enum(["ASKER", "MACHINE_DEFAULT"]);
export const CompositionBudgetTierSchema = z.enum(["low", "medium", "high"]);
/**
 * Model-scorecard design, the model-strength control (owner ruling R2): Economy, Balanced or
 * Best, minted in @debateai/kernel. OPTIONAL on the ask, because "absent" must stay
 * distinguishable: the default is the active scorecard's pickerSettings.defaultStrength, or
 * BALANCED when there is none.
 */
export const ModelStrengthSchema = z.enum(MODEL_STRENGTHS);
export const WayOfKnowingSchema = z.enum(["LOOKED_UP", "RAN", "REASONING"]);
export const CheckStatusSchema = z.enum(["PASS", "FAIL", "NOT_SAMPLED"]);
export const StalenessStateSchema = z.enum(["FRESH", "UNDER_REVIEW", "STALE", "ARCHIVED_REVIVED"]);
export const ConditionMarkSchema = z.enum(CONDITION_MARKS);
export const AbstentionKindSchema = z.enum(ABSTENTION_KINDS);
export type ConditionMark = z.infer<typeof ConditionMarkSchema>;
export type AbstentionKind = z.infer<typeof AbstentionKindSchema>;
export type StalenessState = z.infer<typeof StalenessStateSchema>;

export const EVENT_CONSUMERS = Object.freeze({
  "run.accepted": Object.freeze(["W6", "W16"]),
  "run.planning": Object.freeze(["W6"]),
  "run.running": Object.freeze(["W6"]),
  "run.terminal": Object.freeze(["W6", "W20"]),
  "node.spawned": Object.freeze(["W6", "W8", "W10"]),
  "node.generating": Object.freeze(["W6", "W8"]),
  "node.being_judged": Object.freeze(["W6", "W8"]),
  "node.scored": Object.freeze(["W6", "W8", "W10"]),
  "node.text_delta": Object.freeze(["W6", "W20"]),
  "node.complete": Object.freeze(["W6", "W8"]),
  "node.failed": Object.freeze(["W6", "W8"]),
  "node.retrying": Object.freeze(["W6", "W8"]),
  "graph.edge_added": Object.freeze(["W6", "W10"]),
  "graph.cycle_refused": Object.freeze(["W6", "W10"]),
  "serve.bundle_frozen": Object.freeze(["W6", "W20"]),
  "serve.composition_started": Object.freeze(["W6", "W20"]),
  "serve.composition_delta": Object.freeze(["W6", "W20"]),
  "serve.conformance_verdict": Object.freeze(["W6", "W20"]),
  "serve.recompose_or_defect": Object.freeze(["W6", "W20"]),
  "honesty.abstention_typed": Object.freeze(["W6", "W9"]),
  "honesty.budget_skip_marked": Object.freeze(["W6", "W12", "W21"]),
  "honesty.fallback_labeled": Object.freeze(["W6", "W12"]),
  "honesty.investigation_gap_opened": Object.freeze(["W6", "W14"]),
  "honesty.memory_link_decided": Object.freeze(["W6", "W15"]),
  "honesty.staleness_trigger_fired": Object.freeze(["W6", "W11"]),
  "honesty.under_explored_marked": Object.freeze(["W6", "W11"]),
  "ledger.attempt": Object.freeze(["W6", "W18"]),
  "ledger.failure": Object.freeze(["W6", "W18"]),
  "ledger.could_not_do": Object.freeze(["W6", "W18"])
} as const);
export const EVENT_TYPES = Object.freeze(Object.keys(EVENT_CONSUMERS) as Array<keyof typeof EVENT_CONSUMERS>);
export const EventTypeSchema = z.enum(EVENT_TYPES);
export type EventType = z.infer<typeof EventTypeSchema>;

export const InvestigationGapSchema = z.object({
  gap_ref: z.string().trim().min(1),
  gap: z.string().trim().min(1),
  verdict: ConditionMarkSchema,
  why: z.string().trim().min(1),
  effort_grade: z.string().trim().min(1),
  constructed_prompt: z.string().trim().min(1),
  accepts_user_input: z.boolean(),
  model_authored: z.literal(true)
}).strict();
export type InvestigationGap = z.infer<typeof InvestigationGapSchema>;

export const InvestigationRequestSchema = z.object({
  user_input: z.string().min(1).nullable(),
  human_steer_input: z.literal(true)
}).strict();
export const InvestigationAcceptedSchema = z.object({
  request_ref: z.string().min(1),
  status: z.literal("RECORDED"),
  replay_handle: z.string().min(1)
}).strict();
export type InvestigationRequest = z.infer<typeof InvestigationRequestSchema>;
export type InvestigationAccepted = z.infer<typeof InvestigationAcceptedSchema>;

export const ExecutionLedgerDigestSchema = z.object({
  answer_id: z.string().min(1),
  run_ref: z.string().min(1),
  work_items: z.array(z.object({
    node_ref: z.string().min(1),
    status: z.enum(["READY", "PENDING", "ERROR"]),
    reason: z.string().nullable()
  }).strict()),
  entries: z.array(z.object({
    entry_ref: z.string().min(1),
    action_kind: z.enum(LEDGER_ACTION_KINDS),
    subject_ref: z.string().min(1),
    outcome: z.enum(LEDGER_OUTCOMES),
    actor_ref: z.string().min(1),
    started_at: z.iso.datetime(),
    finished_at: z.iso.datetime()
  }).strict())
}).strict();
export type ExecutionLedgerDigest = z.infer<typeof ExecutionLedgerDigestSchema>;

export const HONESTY_EVENT_CONSUMERS = Object.freeze({
  "honesty.staleness_trigger_fired": Object.freeze(["W6", "W11"])
} as const);

export const NODE_LIFECYCLE_EVENT_CONSUMERS = Object.freeze({
  "node.spawned": Object.freeze(["W6", "W8", "W10"]),
  "node.generating": Object.freeze(["W6", "W8"]),
  "node.being_judged": Object.freeze(["W6", "W8"]),
  "node.scored": Object.freeze(["W6", "W8", "W10"])
} as const);

// S1-1 / DR-157 / DR-159: the expansion-depth bound is declared HERE and only
// here. Every other surface — the ask schema below, the runner's
// RUN_DEPTH_PARAMS_INVALID guard — imports these constants instead of restating
// the range, so moving the bound is a one-line change with no second literal.
export const EXPANSION_DEPTH_MIN = 1;
export const EXPANSION_DEPTH_MAX = 5;
// Owner ruling 2026-10-10: the private preview offers depth 1 to 3 for now, because deeper debates do not
// fit its daily money; hosted deployments keep the whole range. Module-private (the source-purity law).
const PREVIEW_EXPANSION_DEPTH_CEILING = 3;
/** The deepest debate a composer offers: on the private preview its ceiling, elsewhere EXPANSION_DEPTH_MAX. */
export function expansionDepthMaxFor(preview: boolean): number {
  return preview ? Math.min(PREVIEW_EXPANSION_DEPTH_CEILING, EXPANSION_DEPTH_MAX) : EXPANSION_DEPTH_MAX;
}

export const ExpansionDepthSchema = z.number().int().min(EXPANSION_DEPTH_MIN).max(EXPANSION_DEPTH_MAX);
export type ExpansionDepth = z.infer<typeof ExpansionDepthSchema>;

// The largest question an ask may carry lives in ./ask-question-size.ts (phone loading, 7 Dec 2026); exported here as before.
export { askQuestionMaxBytes } from "./ask-question-size.js";

/**
 * The ruled domain, DERIVED from the bound above. Selectors and option lists
 * import this instead of enumerating the values by hand, so widening the bound
 * widens every chooser without touching a consumer.
 */
export const EXPANSION_DEPTH_VALUES: readonly number[] = Object.freeze(
  Array.from(
    { length: EXPANSION_DEPTH_MAX - EXPANSION_DEPTH_MIN + 1 },
    (_unused, index) => EXPANSION_DEPTH_MIN + index
  )
);

/** Debate shape (spec 2026-10-12 §3.2): how the deeper rounds are chosen. Missing reads as "adaptive". */
export const DepthModeSchema = z.enum(["fixed", "adaptive"]);
export type DepthMode = z.infer<typeof DepthModeSchema>;
/** Debate shape (spec §3.2, ruling S7): the scrutiny budget asked for. Missing reads as "standard". */
export const ScrutinySchema = z.enum(["standard", "deep", "exhaustive"]);
export type Scrutiny = z.infer<typeof ScrutinySchema>;
/** Debate shape (spec §3.2, ruling S8): the answer's target length. Missing reads as "standard". */
export const AnswerLengthSchema = z.enum(["short", "standard", "detailed"]);
export type AnswerLength = z.infer<typeof AnswerLengthSchema>;

/**
 * V4 reading level (owner ruling N6, 2026-10-29): the reader the answer writer and the storyteller write for. Missing
 * (every V3 /new ask, every older run) reads as none: today's prompts, byte for byte.
 */
export const ReadingLevelSchema = z.enum(READING_LEVELS);
export type ReadingLevel = z.infer<typeof ReadingLevelSchema>;

/**
 * Closed at the contract door: the depth, plus the three optional shape settings (spec 2026-10-12 §3.2), plus the V4
 * reading level (N6), which rides here the way `answerLength` does and is stored with the run's depth_params.
 */
export const DepthParamsSchema = z.object({
  depth: ExpansionDepthSchema,
  depthMode: DepthModeSchema.optional(),
  scrutiny: ScrutinySchema.optional(),
  answerLength: AnswerLengthSchema.optional(),
  readingLevel: ReadingLevelSchema.optional()
}).strict();
export type DepthParams = z.infer<typeof DepthParamsSchema>;

/** The three shape settings of an asked or stored depth_params. */
export type DebateShapeSettings = Readonly<{ depthMode: DepthMode; scrutiny: Scrutiny; answerLength: AnswerLength }>;

function shapeSettingOf<T extends string>(
  depthParams: Readonly<Record<string, unknown>>, key: keyof DebateShapeSettings, schema: z.ZodType<T>, fallback: T
): T {
  // M5: an own key holding `undefined` (an internally built object; JSON cannot carry one) reads as missing too.
  if (!Object.hasOwn(depthParams, key) || depthParams[key] === undefined) return fallback;
  const parsed = schema.safeParse(depthParams[key]);
  if (!parsed.success) throw new TypeError(`DEPTH_PARAMS_SHAPE_INVALID:${key}`);
  return parsed.data;
}

/** A missing key reads as its default (every run stored before the shape); a present value outside its enum is refused. */
export function debateShapeSettingsOf(depthParams: Readonly<Record<string, unknown>>): DebateShapeSettings {
  return Object.freeze({
    depthMode: shapeSettingOf(depthParams, "depthMode", DepthModeSchema, "adaptive"),
    scrutiny: shapeSettingOf(depthParams, "scrutiny", ScrutinySchema, "standard"),
    answerLength: shapeSettingOf(depthParams, "answerLength", AnswerLengthSchema, "standard")
  });
}

/**
 * V4 reading level (N6): an asked or stored depth_params' level, or null when it has none (every V3 ask, every run stored
 * before the level). A present value outside the three levels is refused, as a shape setting is.
 */
export function readingLevelOf(depthParams: Readonly<Record<string, unknown>>): ReadingLevel | null {
  if (!Object.hasOwn(depthParams, "readingLevel") || depthParams.readingLevel === undefined) return null;
  const parsed = ReadingLevelSchema.safeParse(depthParams.readingLevel);
  if (!parsed.success) throw new TypeError("DEPTH_PARAMS_SHAPE_INVALID:readingLevel");
  return parsed.data;
}

// V4 start step, Task 9: the site language and the question-language choice moved to ./question-language.js, unchanged,
// so the start step's contract can use them without importing this file; re-exported below.

/** Side-by-side spec §13 (Task S12): a sealed settings version's number, as the room read names it and an ask echoes it. */
const SettingsVersionSchema = z.number().int().positive();

export const AskRequestSchema = z.object({
  question_line: z.string().trim().min(1),
  risk_tier: RiskTierSchema,
  tier_source: AskTierSourceSchema,
  tier_provenance_ref: z.string().trim().min(1),
  composition_budget_tier: CompositionBudgetTierSchema,
  depth_params: DepthParamsSchema,
  decision_scope: z.string().trim().min(1),
  as_of: z.iso.datetime(),
  steering_presets: z.array(z.string().trim().min(1)),
  plan_tier: PlanTierSchema,
  model_strength: ModelStrengthSchema.optional(),
  steering_annotations: z.array(z.string().min(1)),
  // Question language (spec 2026-10-13): read only when the debate shape row is present; ignored otherwise.
  site_language: SiteLanguageSchema.optional(),
  question_language_choice: QuestionLanguageChoiceSchema.optional(),
  // Side-by-side spec §13 (Task S12): the settings version the /new page's room read answered from (its
  // `settings_version`). Present and no longer the active one, an ask whose choices the active version does not offer is
  // refused 409 ASK_SETTINGS_CHANGED ("please choose again"); absent (an older page), the ask is normalised as before.
  settings_version: SettingsVersionSchema.optional(),
  // Plan 2026-10-30 W1-6: a dig names the debate it digs (AskParentSchema, ./web.ts); absent, the ask is a new question.
  parent: AskParentSchema.optional(),
  // Decision 13 of 31 Oct: a dig on a public debate (PublicDigParentSchema, ./web.ts) instead of `parent`; absent, the ask is as before.
  public_parent: PublicDigParentSchema.optional(),
  // Decision 5: the debate's place, time and purpose lines, structured (PurposeLinesSchema, ./web.ts); absent, the debate keeps none.
  purpose_lines: PurposeLinesSchema.optional(),
  // Decision 13: this Free ask showed the notice that its question and debate are public. Only such a debate ever goes public.
  free_public_notice: z.literal(true).optional(),
  // This ask showed the notice that only one company's AIs can be reached now, and the person chose to start anyway. Only such
  // an ask may ever be admitted on one company. Absent: the ask is as before.
  one_company_notice: z.literal(true).optional(),
  // V4 start step, Task 14 (spec 2026-11-03 §4.2), last: the proof that this line is the one checked at Next, the chosen
  // paths, and the carry-on box ("Let the AIs carry on to the report", owner answer 9; only ever true). Absent: R22's ask.
  start_check: StartCheckSchema.optional(),
  start_paths: StartPathsSchema.optional(),
  carry_on_to_report: z.literal(true).optional(),
  // V4 start step, Task 39c (saved questions spec 2026-11-04 §3.7), last: the question not started yet this ask starts from,
  // removed once the debate is accepted. Read only by that removal: never stored with the run, sealed, logged or passed to the runner.
  saved_question_id: SavedQuestionIdSchema.optional(),
  // A dig started from its brief, last: the server's signed reference to the brief's own lines (DigBriefResponse `words_ref`), so the
  // question check can tell the lines of the dig's question the person kept from the brief from the ones they wrote. Read only by that
  // check: never stored with the run. A reference that does not verify makes every line count as the person's.
  dig_brief_ref: StartRefSchema.optional(),
  // The page reads a refusal named text by text (QuestionNotStarted `typed_texts`). Absent (an older page): the refusal keeps its older
  // shape. Read only by the refusal's shape: never stored with the run.
  reads_typed_texts: z.literal(true).optional(),
  // The question's or the dig box's own id, the same its small calls before Start were sent with, so they are given to this debate. Read
  // only by that hand-over: never stored with the run.
  before_start_id: BeforeStartIdSchema.optional(),
  // The page can show a debate or dig that waits for AIs (`waits_for_ais`), last: when too few companies' AIs can be reached at Start, it
  // waits in line and starts on its own. Absent (an older page): the ask is refused, as before. Never stored with the run.
  may_wait: z.literal(true).optional(),
  // The answer to the one-company notice that waits for the other companies' AIs instead of starting (`one_company_notice`).
  wait_for_others: z.literal(true).optional()
  // V4 start step, Task 57f (the owner's 7 Nov answers): Task 57e's `again_of` (a new debate on what a failed question kept) is gone; the
  // same failed debate continues instead (POST /v1/runs/{id}/continue), and changed words are a new question, charged as new.
}).strict();
export type AskRequest = z.infer<typeof AskRequestSchema>;

/**
 * Budget spec 2026-09-28 §2.2 / paid-plans spec §2.4.1 — the limit a question
 * waits for or is close to: the site's day, or one of the person's windows.
 * The same four words as `SpendScope` in @debateai/budget (the contract cannot
 * import it); tests/unit/b6a-waiting-projection.test.ts reads both.
 */
export const SpendScopeSchema = z.enum(["SITE_DAY", "PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH", "PERSON_GRANT", "TEAM_MONTH"]);

/**
 * Final review Part 1b, Important 1 — WHY A QUESTION WAITS when no reset is
 * what it waits for: OWN_DEBATES, every limit that is full is one of the
 * person's windows, full only because of their own running debates. The
 * question starts by itself as soon as one of them finishes, so its expected
 * start is the waker's next tick and the UI says so instead of naming a reset
 * or offering an upgrade. Never the site's day (budget spec §2.7). The same
 * word as `WaitsFor` in @debateai/budget (the contract cannot import it);
 * tests/unit/b6a-waiting-projection.test.ts reads both.
 */
export const WaitsForSchema = z.enum(["OWN_DEBATES"]);
/**
 * A waiting debate or dig waits for AIs: too few companies' could be reached (BUSY), or one company's could and its person chose to wait
 * for the others (ONE_COMPANY). No moment can be told for its start: `waits_until` is then only the next look at the line, never shown.
 */
export const WaitsForAisSchema = z.enum(["BUSY", "ONE_COMPANY"]);
export type WaitsForAis = z.infer<typeof WaitsForAisSchema>;

/**
 * On a debate's own read (`?reads_ais_wait=1`): the page reads `waits_for_ais`. A page from before that member reads the answer strictly and
 * could not show the debate at all, so without it the member is left out.
 */
export const READS_AIS_WAIT_QUERY = "reads_ais_wait" as const;
const PERSON_SCOPES: ReadonlySet<string> = new Set(["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH", "PERSON_GRANT"]);

/**
 * Paid plans (spec 2026-09-29 §2.3.4): the gauges the SERVER decided for an
 * ask from the person's plan, present only when billing decided them (hosted,
 * billing on): the plan's tier, and the risk tier, composition and depth the
 * run is asked with (for Free, its sealed fixed gauges, which is why a Free
 * person's controls stay disabled in the UI). It reports the PLAN's tier, not
 * the roster that runs: when the interim coarse fit moves a paid question that
 * STARTs to the Free roster (spec §2.6 item 7, A5), `plan_tier` still says
 * "premium" while the Free roster's models argue. That move is recorded for the
 * owner only (`core.run_cost_substitution`); whether a paying person is told is
 * an owner decision (final review Part 1b, Owner item 4).
 */
export const AskAppliedSchema = z.object({
  plan_tier: PlanTierSchema,
  risk_tier: RiskTierSchema,
  composition_budget_tier: CompositionBudgetTierSchema,
  depth: ExpansionDepthSchema
}).strict();
export type AskApplied = z.infer<typeof AskAppliedSchema>;

export const AskAcceptedSchema = z.object({
  run_ref: z.string().min(1),
  status: z.enum(["QUEUED", "WAITING"]),
  // Budget spec §2.7 and AMENDMENTS-R1 A16: a question that waits in line says
  // when it is expected to start and which limit it waits for. Present iff WAITING.
  waits_until: z.iso.datetime().optional(),
  waiting_scope: SpendScopeSchema.optional(),
  // Final review Part 1b, Important 1: only on a WAITING answer whose person's
  // own running debates are all that fill their windows (a person scope).
  waits_for: WaitsForSchema.optional(),
  // Decision 13: a dig on a public debate that could not join its tree (a failure of the store between the run's start and its join): it runs as the person's own private debate.
  public_dig_not_joined: z.literal(true).optional(),
  // A dig asked to be kept private on a public debate (`keep_private`, or dug under a place the person's own private dig found): it is on
  // their private copy of that debate, which nobody else sees, and changes nothing on the public page.
  on_private_copy: OwnPrivateCopySchema.optional(),
  // Such a dig that could not join the copy after its start (the page changed or closed in between, or a store failed): it runs as the
  // person's own private debate, and is never made public instead.
  private_copy_not_joined: z.literal(true).optional(),
  applied: AskAppliedSchema.optional(),
  // Model-scorecard design, cost estimate before a run: the strength the picker applied, and
  // whether the per-run money ceiling stepped it down. Optional, so an accepted ask without
  // them reads exactly as before (QUEUED or WAITING alike; paid plans S1a).
  model_strength_applied: ModelStrengthSchema.optional(),
  model_strength_stepped_down: z.boolean().optional(),
  // 0243: what the debate is expected to take of the person's month, as stored with its hold or its place in line (the shares as shown
  // before Start, RunQuotaExpectedSchema). A room read before it may have measured the kind otherwise; from Start on the page shows this
  // stored figure (and GET /v1/runs/:id `quota_expected`, the same row). Absent where none was stored or none is shown.
  quota_expected: RunQuotaExpectedSchema.optional(),
  // Only on a WAITING answer to an ask that said it can show it (`may_wait`, `wait_for_others`), last.
  waits_for_ais: WaitsForAisSchema.optional()
}).strict().superRefine((accepted, context) => {
  const waiting = accepted.status === "WAITING";
  if (waiting !== (accepted.waits_until !== undefined) || waiting !== (accepted.waiting_scope !== undefined)) {
    context.addIssue({
      code: "custom",
      message: "WAITING requires waits_until and waiting_scope, and QUEUED forbids both"
    });
  }
  if (accepted.waits_for !== undefined && (!waiting || !PERSON_SCOPES.has(accepted.waiting_scope ?? ""))) {
    context.addIssue({ code: "custom", message: "waits_for names a WAITING answer's person scope only" });
  }
  if (accepted.waits_for_ais !== undefined && (!waiting || accepted.waits_for !== undefined)) {
    context.addIssue({ code: "custom", path: ["waits_for_ais"], message: "only a WAITING answer that waits for nothing else waits for AIs" });
  }
  // A dig is public or kept private, never both: nothing of a private one reads as a public dig.
  if ([accepted.on_private_copy !== undefined, accepted.private_copy_not_joined === true, accepted.public_dig_not_joined === true].filter(Boolean).length > 1) {
    context.addIssue({ code: "custom", message: "on_private_copy, private_copy_not_joined and public_dig_not_joined exclude one another" });
  }
});
export type AskAccepted = z.infer<typeof AskAcceptedSchema>;

/**
 * Budget spec §2.7 — the 422 body of ASK_ALREADY_WAITING: the waiting run and its
 * expected start, and nothing else (no figure, no limit, no count). `waits_for`
 * (final review Part 1b, Important 1) when that start waits on the person's own
 * running debates rather than a reset.
 */
export const AskAlreadyWaitingSchema = z.object({
  error: z.literal("ASK_ALREADY_WAITING"),
  message: z.literal("ASK_ALREADY_WAITING"),
  run_ref: z.string().min(1),
  waits_until: z.iso.datetime(),
  waits_for: WaitsForSchema.optional()
}).strict();
export type AskAlreadyWaiting = z.infer<typeof AskAlreadyWaitingSchema>;

/**
 * Side-by-side uploads spec 2026-10-21 §5, §6 (plan C task C14): the 409 body of a debate read whose debate was made by
 * a newer release than the API answering it — the site shows "open it on the current site", never a 404 or a crash.
 * Sent on debate reads only (a run, its answer, a public debate): the page's sentence says "this debate".
 */
export { MADE_BY_NEWER_RELEASE };
export const MadeByNewerReleaseSchema = z.object({
  error: z.literal(MADE_BY_NEWER_RELEASE),
  message: z.literal(MADE_BY_NEWER_RELEASE)
}).strict();
export type MadeByNewerRelease = z.infer<typeof MadeByNewerReleaseSchema>;

/**
 * Question language (spec 2026-10-13, D1): the 409 body of a real-mix offer. The server signed `check_ref`; the
 * page shows the languages and the proposed rewrite and answers with `question_language_choice` on the same ask.
 * Pre-flight PF-L19 and ruling L-B64: two to six languages, each primary code once, each name at most 64 UTF-8
 * bytes — the decider safeParses its offer with this schema and locks instead, so the 409 never becomes a 500.
 */
export const QUESTION_LANGUAGE_CHOICE_NEEDED = "QUESTION_LANGUAGE_CHOICE_NEEDED" as const;
export const QuestionLanguageChoiceNeededSchema = z.object({
  error: z.literal(QUESTION_LANGUAGE_CHOICE_NEEDED),
  message: z.literal(QUESTION_LANGUAGE_CHOICE_NEEDED),
  offer: QuestionLanguageOfferSchema
}).strict();
export type QuestionLanguageChoiceNeeded = z.infer<typeof QuestionLanguageChoiceNeededSchema>;
export type AskSubmitOutcome =
  | Readonly<{ kind: "ACCEPTED"; accepted: AskAccepted }>
  | Readonly<{ kind: "LANGUAGE_CHOICE_NEEDED"; offer: QuestionLanguageOffer }>;

/** Paid-plans spec §1.2: the four plans, as billingPlans names them (`PlanId` in @debateai/register). */
export const PlanIdSchema = z.enum(["FREE", "PLUS", "PRO", "MAX"]);
export const FundingBasisSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("SUBSCRIPTION"), planId: PlanIdSchema, entitlementEventId: z.uuid() }).strict(),
  z.object({ kind: z.literal("INTERNAL"), grantId: z.uuid(), grantEventId: z.uuid() }).strict()
]) satisfies z.ZodType<import("@debateai/kernel").FundingBasis>;

/** Budget spec §2.7: GET /v1/asks/room — the ask's settings class, as query parameters. */
export const AskRoomQuerySchema = z.object({
  plan_tier: PlanTierSchema,
  composition_budget_tier: CompositionBudgetTierSchema,
  depth: z.string().regex(/^[0-9]{1,2}$/u).transform(Number).pipe(ExpansionDepthSchema),
  // Debate shape (spec 2026-10-12 §3.2): the /new page reads the room for the settings it will send.
  depth_mode: DepthModeSchema.optional(),
  scrutiny: ScrutinySchema.optional(),
  answer_length: AnswerLengthSchema.optional(),
  // Plan 2026-10-30 W1-6 (Q14): a room read for a dig names its parent, its mode and how many picks it combines, so the
  // answer can say the dig's share of today. The mode and the picks only beside a parent.
  dig_parent: z.uuid().optional(),
  // A dig on a public page names that page (`dig_public_ref`, and `dig_public_under` for a dig under one of its digs) in place of a run:
  // the answer then gives that dig's share as for any dig, the person never needing to own the debate.
  dig_public_ref: z.uuid().optional(),
  dig_public_under: z.uuid().optional(),
  dig_mode: DigLinkModeSchema.optional(),
  dig_picks: z.string().regex(/^[0-9]{1,2}$/u).transform(Number)
    .pipe(z.number().int().min(1).max(WEB_CONTRACT_LIMITS.digPicksMax)).optional(),
  // The end game, stage 1: the person's answer to the outcome question asks for a thing, so the share says what giving it takes. "1" or
  // absent, a new question only: a dig writes no end game.
  wants_thing: z.literal("1").optional()
}).strict().superRefine((query, context) => {
  if (query.wants_thing !== undefined && (query.dig_parent !== undefined || query.dig_public_ref !== undefined)) {
    context.addIssue({ code: "custom", message: "wants_thing goes only on a new question's read, never beside a dig" });
  }
  if (query.dig_parent !== undefined && query.dig_public_ref !== undefined) {
    context.addIssue({ code: "custom", message: "a dig names its own debate or a public page, never both" });
  }
  if (query.dig_parent === undefined && query.dig_public_ref === undefined && (query.dig_mode !== undefined || query.dig_picks !== undefined)) {
    context.addIssue({ code: "custom", message: "dig_mode and dig_picks go only beside dig_parent or dig_public_ref" });
  }
  if (query.dig_public_under !== undefined && query.dig_public_ref === undefined) {
    context.addIssue({ code: "custom", message: "dig_public_under goes only beside dig_public_ref" });
  }
});

/**
 * Length guidance (spec 2026-10-15 §3.8; controller ruling Q9): the answer writer's three targets for the person's plan,
 * which the /new page states. A target, not a capacity figure, so it may ride the room read (I6 is about capacity).
 */
const AnswerWordsSchema = z.object({
  short: z.number().int().min(50).max(5000),
  standard: z.number().int().min(50).max(5000),
  detailed: z.number().int().min(50).max(5000)
}).strict();

/**
 * Budget spec §2.7 / AMENDMENTS-R1 A16 — THE ROOM READ: a word, the limit it is
 * about, when that limit resets or the waiting question starts, the person's own
 * waiting run, and their plan. Never a capacity figure (I6: figures about the room are a capacity oracle); its only
 * numbers are the plan's answer-length targets (`answer_words`, length guidance), which say nothing about capacity.
 */
/**
 * Side-by-side spec §13 addition, D24 (Task SA7 part A): the preview line-up of the version a room read was read from —
 * the model ids on Free and on Premium — so the /new page names the AIs that version seats instead of only the list its
 * build was made with. Model names the page already shows; no capacity figure (I6). The page checks every id against its
 * own reviewed list before showing it. Optional: absent off the preview and from an older API (spec §7, additive only).
 */
const PreviewRostersSchema = z.object({
  free: z.array(z.string().min(1)).min(1),
  premium: z.array(z.string().min(1)).min(1)
}).strict();

/** W1-6 (Q2): "blocked until {reset}" is a FULL person window whose reset `resets_at` names. */
function roomReserveIssues(answer: Readonly<{ room: string; scope: string | null; reserve?: string | undefined }>, context: z.RefinementCtx): void {
  if (answer.reserve === "BLOCKED" && (answer.room !== "FULL" || !PERSON_SCOPES.has(answer.scope ?? ""))) {
    context.addIssue({ code: "custom", message: "BLOCKED names a full person window and its reset" });
  }
}

/**
 * W2-7 (the money rule, owner 31 Oct): new starts wait for the reset of a FULL person window; a read carries a new
 * question's estimate or a dig's, never both.
 */
function roomMoneyIssues(answer: Readonly<{ room: string; scope: string | null; new_starts?: string | undefined;
  start_share_percent?: number | undefined; dig_share_percent?: number | undefined; start_step?: unknown;
  dig_share_by_paths?: readonly number[] | undefined; start_typical_share?: unknown; dig_typical_share?: unknown;
  dig_typical_share_by_paths?: readonly unknown[] | undefined }>, context: z.RefinementCtx): void {
  if (answer.new_starts !== undefined && (answer.room !== "FULL" || !PERSON_SCOPES.has(answer.scope ?? ""))) {
    context.addIssue({ code: "custom", message: "new starts wait only for the reset of a full person window" });
  }
  if (answer.start_share_percent !== undefined && answer.dig_share_percent !== undefined) {
    context.addIssue({ code: "custom", message: "a room read estimates a new question or a dig, not both" });
  }
  // V4 start step, Task 14: the start step belongs to a new question's read, never a dig's.
  if (answer.start_step !== undefined && answer.dig_share_percent !== undefined) {
    context.addIssue({ code: "custom", message: "the start step comes with a new question's read, not a dig's" });
  }
  // V4 start step, Task 79b: a path debate's dig's share per path count comes only beside the dig's own share (so never on a new
  // question's read, its share or its start step).
  if (answer.dig_share_by_paths !== undefined && answer.dig_share_percent === undefined) {
    context.addIssue({ code: "custom", message: "the share per path count comes with a dig's read and its share" });
  }
  // The typical share is a new question's or a dig's, as the read's own share is: never both, never a new question's beside a
  // dig's share, never a dig's beside a new question's share or start step.
  const startTypical = answer.start_typical_share !== undefined;
  const digTypical = answer.dig_typical_share !== undefined || answer.dig_typical_share_by_paths !== undefined;
  if ((startTypical && (digTypical || answer.dig_share_percent !== undefined))
    || (digTypical && (answer.start_share_percent !== undefined || answer.start_step !== undefined))) {
    context.addIssue({ code: "custom", message: "a typical share is a new question's or a dig's, as the read's own share is" });
  }
}

/**
 * V4 start step, Task 79b (owner answer Q19 of 4 Nov: "a dig's share follows a combine"): on a dig's read where the start step runs,
 * the dig's share of today (Free: of its month) for each number of paths it may look into, entry i - 1 for i paths (1 to 7), each a
 * whole percent (Task 38's rule), so a combine that takes one path away always shows.
 */
const DigShareByPathsSchema = z.array(z.number().int().min(0).max(100)).min(1).max(7);
/** The typical share (TypicalShareSchema, ./web.ts) for each number of paths, entry i - 1 for i paths (1 to 7). */
const TypicalShareByPathsSchema = z.array(TypicalShareSchema).min(1).max(7);

/**
 * V4 start step, Task 14 (spec 2026-11-03 §2.6): How wide's choices (1 to 3 path counts, whole numbers 1 to 7, rising)
 * and the one it starts on.
 */
export const StartStepWidthsSchema = z.object({
  options: z.array(z.number().int().min(1).max(7)).min(1).max(3),
  default: z.number().int().min(1).max(7)
}).strict().superRefine((widths, context) => {
  if (!widths.options.every((value, index) => index === 0 || value > widths.options[index - 1]!)) {
    context.addIssue({ code: "custom", path: ["options"], message: "the widths rise" });
  }
  if (!widths.options.includes(widths.default)) context.addIssue({ code: "custom", path: ["default"], message: "the default is one of the widths" });
});
/**
 * UX review finding 22 (design C, 14 Dec 2026): how long a debate of one width usually takes until its answer is ready, in whole
 * minutes from its start: `low` to `high` (the 10th and the 90th percentile of five or more finished debates of the same kind, 0270).
 * Measured only, never guessed: a width with fewer finished debates of its kind has none (null).
 */
export const ReadyMinutesSchema = z.object({
  low: z.number().int().min(1).max(360),
  high: z.number().int().min(1).max(360)
}).strict().superRefine((minutes, context) => {
  if (minutes.high < minutes.low) context.addIssue({ code: "custom", path: ["high"], message: "the high minutes are never below the low ones" });
});
export type ReadyMinutes = z.infer<typeof ReadyMinutesSchema>;

/**
 * V4 start step, Task 14: the room read's start step: whether the lists run before Start, How wide's widths, and the
 * share of today a debate of 1, 2, … paths takes (one entry per path count up to the widest), absent when the read has
 * no money-rule window (internal funding, billing off).
 */
export const StartStepRoomSchema = z.object({
  lists: z.enum(["ON", "OFF"]),
  widths: StartStepWidthsSchema,
  share_by_paths: z.array(z.number().int().min(0).max(100)).optional(),
  // The typical share of a debate of 1, 2, … paths (TypicalShareSchema), one entry per path count up to the widest.
  typical_share_by_paths: TypicalShareByPathsSchema.optional(),
  // Finding 22 (design C): how long a debate of 1, 2, … paths usually takes until its answer is ready (ReadyMinutesSchema; null for a
  // width not measured yet), one entry per path count up to the widest. Not money: sent on an internal grant too. Absent: none measured.
  ready_minutes_by_paths: z.array(ReadyMinutesSchema.nullable()).min(1).max(7).optional()
}).strict().superRefine((room, context) => {
  if (room.ready_minutes_by_paths !== undefined && room.ready_minutes_by_paths.length !== Math.max(...room.widths.options)) {
    context.addIssue({ code: "custom", path: ["ready_minutes_by_paths"], message: "one entry per path count, up to the widest" });
  }
  if (room.share_by_paths !== undefined && room.share_by_paths.length !== Math.max(...room.widths.options)) {
    context.addIssue({ code: "custom", path: ["share_by_paths"], message: "one share per path count, up to the widest" });
  }
  if (room.typical_share_by_paths !== undefined && room.typical_share_by_paths.length !== Math.max(...room.widths.options)) {
    context.addIssue({ code: "custom", path: ["typical_share_by_paths"], message: "one typical share per path count, up to the widest" });
  }
});
export type StartStepRoom = z.infer<typeof StartStepRoomSchema>;

/**
 * A CLOSE room named by the person's month, under the money rule: FITS when what was used plus the estimate of what is
 * read for stays within the month, MAY_PAUSE when it does not. The month is the wall for running work, so a debate
 * started on MAY_PAUSE is likely to pause before it ends and to continue from the month's reset.
 */
export const RoomMonthFitSchema = z.enum(["FITS", "MAY_PAUSE"]);
export type RoomMonthFit = z.infer<typeof RoomMonthFitSchema>;

const CustomerAskRoomResponseSchema = z.object({
  room: z.enum(["FITS", "CLOSE", "FULL", "ALREADY_WAITING"]),
  scope: z.enum(["SITE_DAY", "PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH"]).nullable(),
  resets_at: z.iso.datetime().nullable(),
  waiting_run_ref: z.string().min(1).nullable(),
  plan_id: PlanIdSchema.nullable(),
  // Final review Part 1b, Important 1: a question that would wait (or the one
  // waiting) waits only for the person's own running debates; `resets_at` is
  // then the waker's next tick, not a reset.
  waits_for: WaitsForSchema.optional(),
  // Debate shape P2c (Contract deviation 7): present, and only ever `true`, when the deployment's
  // debateShapePolicy row is in force, so the /new page may offer depth mode, scrutiny and answer
  // length. Absent otherwise: the API would drop them, so the page offers none of them.
  shape_settings: z.literal(true).optional(),
  // Length guidance (spec 2026-10-15 §3.8): present only with the length row (its plan's words) or the shape row (its
  // answer lengths); `length_settings` only when the length row is in force, so the page offers the answer length.
  answer_words: AnswerWordsSchema.optional(),
  length_settings: z.literal(true).optional(),
  // Side-by-side spec §13 (Task S12): the settings version this answer was read from (the active one), present when the
  // API answers the pages from the activation pointer. The page sends it back with the ask (`AskRequest.settings_version`).
  settings_version: SettingsVersionSchema.optional(),
  // Addition D24 (Task SA7 part A): on the preview, that version's line-up (PreviewRostersSchema); absent elsewhere.
  preview_rosters: PreviewRostersSchema.optional(),
  // Plan 2026-10-30 W1-6 (Q2): the reserve's word, KEPT or BLOCKED (RoomReserveSchema, ./web.ts); absent before R22.
  reserve: RoomReserveSchema.optional(),
  // W1-6 (Q14): a dig's share of today, only on a read asked for a dig (the owner-approved exception to I6).
  dig_share_percent: DigSharePercentSchema.optional(),
  // W2-7 (money rule): a new question's estimate, as a share of today in the same steps; absent on a read for a dig.
  start_share_percent: DigSharePercentSchema.optional(),
  // W2-7 (money rule): new questions and digs wait for `resets_at` (RoomNewStartsSchema, ./web.ts); running work goes on.
  new_starts: RoomNewStartsSchema.optional(),
  // The money rule: on a CLOSE room named by the person's month, whether the estimate of what is read for fits in what is
  // left of that month (RoomMonthFitSchema). The month is the wall, so the page promises a full run to neither.
  month_fit: RoomMonthFitSchema.optional(),
  // V4 start step, Task 14: the step before Start, present only when its switch is on for the read's plan.
  start_step: StartStepRoomSchema.optional(),
  // V4 start step, Task 79b: a path debate's dig's share for each number of paths (DigShareByPathsSchema), beside its own share.
  dig_share_by_paths: DigShareByPathsSchema.optional(),
  // The typical share (TypicalShareSchema, ./web.ts) of a new question's own class or of a dig's, beside the read's own share.
  start_typical_share: TypicalShareSchema.optional(),
  dig_typical_share: TypicalShareSchema.optional(),
  // A path debate's dig's typical share for each number of paths, beside `dig_share_by_paths`.
  dig_typical_share_by_paths: TypicalShareByPathsSchema.optional(),
  // Stage 1 repairs (2026-12-24): after how many milliseconds the person may go on without the clarifying questions (askClarifyPolicy's
  // go_on_ms). Absent: the 15 seconds the page knows.
  clarify_go_on_ms: z.number().int().positive().optional()
}).strict().superRefine((answer, context) => {
  roomReserveIssues(answer, context);
  roomMoneyIssues(answer, context);
  if (answer.waits_for !== undefined
    && (!(answer.room === "FULL" || answer.room === "ALREADY_WAITING") || !PERSON_SCOPES.has(answer.scope ?? ""))) {
    context.addIssue({ code: "custom", message: "waits_for names a person scope of a question that would wait" });
  }
  const fits = answer.room === "FITS";
  if (fits !== (answer.scope === null) || (fits && answer.resets_at !== null)) {
    context.addIssue({ code: "custom", message: "FITS names no scope and no reset; every other room names its scope" });
  }
  if ((answer.room === "ALREADY_WAITING") !== (answer.waiting_run_ref !== null)) {
    context.addIssue({ code: "custom", message: "only ALREADY_WAITING names the waiting run" });
  }
  if ((answer.room === "FULL" || answer.room === "ALREADY_WAITING") && answer.resets_at === null) {
    context.addIssue({ code: "custom", message: "a question that would wait says when it would start" });
  }
  if (answer.month_fit !== undefined && (answer.room !== "CLOSE" || answer.scope !== "PERSON_MONTH" || answer.resets_at === null)) {
    context.addIssue({ code: "custom", message: "the month's fit comes with a CLOSE room named by the person's month, with its reset" });
  }
});
const InternalFundingUsageSchema = z.object({kind:z.literal("INTERNAL"),expires_at:z.iso.datetime()}).strict();
const InternalAskRoomResponseSchema = z.object({
  room:z.enum(["FITS","CLOSE","FULL","ALREADY_WAITING"]),scope:z.enum(["SITE_DAY","PERSON_DAY","PERSON_WEEK","PERSON_GRANT","TEAM_MONTH"]).nullable(),
  resets_at:z.iso.datetime().nullable(),waiting_run_ref:z.string().min(1).nullable(),plan_id:z.null(),funding:InternalFundingUsageSchema,waits_for:WaitsForSchema.optional(),shape_settings:z.literal(true).optional(),answer_words:AnswerWordsSchema.optional(),length_settings:z.literal(true).optional(),
  // Side-by-side spec §13 (Task S12): as the customer answer's `settings_version`.
  settings_version:SettingsVersionSchema.optional(),
  // Addition D24 (Task SA7 part A): as the customer answer's `preview_rosters`.
  preview_rosters:PreviewRostersSchema.optional(),
  // Plan 2026-10-30 W1-6: as the customer answer's `reserve` and `dig_share_percent`.
  reserve:RoomReserveSchema.optional(),
  dig_share_percent:DigSharePercentSchema.optional(),
  // W2-7: as the customer answer's `start_share_percent` and `new_starts`.
  start_share_percent:DigSharePercentSchema.optional(),
  new_starts:RoomNewStartsSchema.optional(),
  // V4 start step, Task 14: as the customer answer's `start_step`.
  start_step:StartStepRoomSchema.optional(),
  // V4 start step, Task 79b: as the customer answer's `dig_share_by_paths`.
  dig_share_by_paths:DigShareByPathsSchema.optional(),
  // Stage 1 repairs (2026-12-24): as the customer answer's `clarify_go_on_ms`.
  clarify_go_on_ms:z.number().int().positive().optional()
}).strict().superRefine((answer,context)=>{
  roomReserveIssues(answer,context);
  roomMoneyIssues(answer,context);
  if ((answer.room==="FITS") !== (answer.scope===null) || (answer.room==="FITS" && answer.resets_at!==null)
    || ((answer.room==="ALREADY_WAITING") !== (answer.waiting_run_ref!==null))
    || ((answer.room==="FULL" || answer.room==="ALREADY_WAITING") && answer.resets_at===null)
    || (answer.waits_for!==undefined && (!(answer.room==="FULL" || answer.room==="ALREADY_WAITING") || !PERSON_SCOPES.has(answer.scope??""))))
    context.addIssue({code:"custom",message:"Internal room state is inconsistent"});
});
export const AskRoomResponseSchema = z.union([CustomerAskRoomResponseSchema,InternalAskRoomResponseSchema]);
export type AskRoomResponse = z.infer<typeof AskRoomResponseSchema>;

/** Paid-plans spec §1.2 (U1): GET /v1/billing/usage — whole percentages per window, never an amount. */
const CustomerBillingUsageResponseSchema = z.object({
  plan_id: PlanIdSchema,
  windows: z.array(z.object({
    scope: z.enum(["PERSON_DAY", "PERSON_WEEK", "PERSON_MONTH"]),
    percent: z.number().int().min(0).max(110),
    resets_at: z.iso.datetime()
  }).strict()).max(3),
  // W2-7 (money rule): what running work borrowed from the next day or week to finish (UsageBorrowSchema, ./web.ts).
  borrowed: UsageBorrowsSchema.optional()
}).strict();
const InternalBillingUsageResponseSchema = z.object({
 plan_id:z.null(),funding:InternalFundingUsageSchema,windows:z.array(z.object({scope:z.enum(["PERSON_DAY","PERSON_WEEK","PERSON_GRANT"]),percent:z.number().int().min(0).max(100),resets_at:z.iso.datetime()}).strict()).min(1).max(3)
}).strict();
export const BillingUsageResponseSchema = z.union([CustomerBillingUsageResponseSchema,InternalBillingUsageResponseSchema]);
export type BillingUsageResponse = z.infer<typeof BillingUsageResponseSchema>;

/**
 * Spec 2026-10-05 §2.16 (Part C): the price currencies. Every plan has a price in each; the buyer's tax country picks
 * one (the register's `currency_by_country`), and each subscription keeps it for good. The AI credit is never priced
 * here: it stays in US dollars.
 */
export const BillingCurrencySchema = z.enum(["USD", "EUR", "RON"]);
export type BillingCurrency = z.infer<typeof BillingCurrencySchema>;

/** Paid-plans spec §2.5.3: money crosses the wire as a decimal string with exactly two places, "20.00". */
export const BillingDecimalMoneySchema = z.string().regex(/^(?:0|[1-9]\d{0,8})\.\d{2}$/);

/** Spec 2026-10-05 §2.16.5: a plan's net price in each currency. */
export const BillingPricesSchema = z.object({
  USD: BillingDecimalMoneySchema, EUR: BillingDecimalMoneySchema, RON: BillingDecimalMoneySchema
}).strict();
export type BillingPrices = z.infer<typeof BillingPricesSchema>;

const BillingIso2Schema = z.string().regex(/^[A-Z]{2}$/);

/**
 * Terms §12: "Prices include VAT or GST, which depends on where you live"; in the United States and Canada the sales tax
 * for the billing address is added at checkout. The tax the connection's country
 * adds to every plan, as the tax engine the quote asks answers it for that country alone (no address yet).
 */
export const BillingPlansTaxSchema = z.object({
  country: BillingIso2Schema,
  tax_name: z.string().min(1).max(64),
  /** Basis points; a US rate may be fractional (8.875 % = 887.5). */
  tax_rate_bp: z.number().min(0).max(10_000),
  tax_status: z.enum(["TAXABLE", "NON_TAXABLE", "NOT_REGISTERED", "REVERSE_CHARGE"])
}).strict();
export type BillingPlansTax = z.infer<typeof BillingPlansTaxSchema>;

/**
 * GET /v1/billing/plans' optional query: the country the visitor says they live in, as the checkout's. Absent, the
 * connection's country. No postal code is asked: in the US and Canada the checkout prices the tax from the billing
 * address (an old link's `postal_code` is dropped).
 */
export const BillingPlansQuerySchema = z.object({
  country: z.string().trim().toUpperCase().pipe(BillingIso2Schema).optional()
}).strip();
export type BillingPlansQuery = z.infer<typeof BillingPlansQuerySchema>;

/**
 * Where the list's prices are for, and whether they could be priced there. PRICED: `tax` and every `total_price` are
 * that place's. With no country chosen, no account country and no known connection country (unknown or a Tor exit), a
 * server with a default country prices that one; COUNTRY_NEEDED: no country is known and the server has no default.
 * TAX_AT_PAYMENT (owner, 8 Dec 2026): the US and Canada, where the tax depends on the state or province and the local
 * rates under it, which only the billing address tells; `tax` and every `total_price` are null, the cards show our
 * price before tax (`net_prices`) and say the tax is added at payment, and the checkout prices it before the buyer pays.
 * TAX_UNAVAILABLE: the tax service has not answered for that place, or was not asked, since the place is closed for
 * payment (`purchase` then says so). PRICED shows a price with its tax, TAX_AT_PAYMENT
 * one before tax; no other status shows a price.
 */
export const BillingPlansPlaceSchema = z.object({
  country: BillingIso2Schema.nullable(),
  status: z.enum(["PRICED", "TAX_AT_PAYMENT", "COUNTRY_NEEDED", "TAX_UNAVAILABLE"])
}).strict();
export type BillingPlansPlace = z.infer<typeof BillingPlansPlaceSchema>;

/**
 * GET /v1/billing/plans (public). Every plan's net price in each currency, and `currency`, the one the place pays in
 * (spec 2026-10-05 §2.16.1). Credit is never shown in dollars: "3" reads "3× the Plus allowance". Terms §12: `tax` is
 * the place's tax and each plan's `total_price` its price in `currency` with that tax; both are present exactly when
 * `place.status` is PRICED, so a net price is never offered as the price.
 * `environment` is the payment system this server's card payments go to, the same value the checkout answers: the
 * pages show their test-mode note while it is "sandbox", and drop it by themselves once the server is switched to
 * live. Optional, so an answer without it (an older server, a test's hand-made answer) shows no note.
 * `purchase` is whether the paid plans can be bought from that place, by that account, so the cards say so before the
 * checkout does: OPEN; COUNTRY_CLOSED, the country is closed for payment; REGION_CLOSED / REGION_TERMS_EXCLUDED, a US
 * state or Canadian province closed, or excluded by the Terms (no longer sent: the list takes no postal code since
 * 8 Dec 2026, so only the checkout, from the billing address, refuses a region); INVITED_ONLY, the signed-in
 * account is not one of the accounts invited to buy. The prices are told the same in every case. Optional: absent (no
 * country known, an older server, a hand-made answer) says nothing, and the pages show the plans as before. The
 * checkout still refuses on its own.
 */
export const BillingPlansResponseSchema = z.object({
  currency: BillingCurrencySchema,
  place: BillingPlansPlaceSchema,
  tax: BillingPlansTaxSchema.nullable(),
  environment: z.enum(["sandbox", "live"]).optional(),
  purchase: z.enum(["OPEN", "COUNTRY_CLOSED", "REGION_CLOSED", "REGION_TERMS_EXCLUDED", "INVITED_ONLY"]).optional(),
  plans: z.array(z.object({
    plan_id: PlanIdSchema,
    net_prices: BillingPricesSchema,
    total_price: BillingDecimalMoneySchema.nullable(),
    allowance_vs_plus: z.string().regex(/^\d+(?:\.\d+)?$/)
  }).strict()).min(1)
}).strict().refine(
  (answer) => (answer.tax !== null) === (answer.place.status === "PRICED")
    && answer.plans.every((plan) => (plan.total_price === null) === (answer.tax === null)),
  { message: "TOTAL_PRICE_WITHOUT_TAX" }
);
export type BillingPlansResponse = z.infer<typeof BillingPlansResponseSchema>;

/** POST /v1/billing/quote (paid-plans spec §2.5.3; P19's pre-fill makes `country` optional; R-15 adds `name`). */
export const BillingQuoteRequestSchema = z.object({
  plan_id: PlanIdSchema.exclude(["FREE"]),
  /** Absent: the country of the caller's address is used, and answered back as `country`. */
  country: BillingIso2Schema.optional(),
  /** Older pages' single name; the first and last name below replace it (spec 2026-10-05 §2.5.3). */
  name: z.string().trim().min(1).max(256).optional(),
  /**
   * Spec 2026-10-05 §2.6.1: NETOPIA's cardholder. Optional here so the page's first quote (the connection's country,
   * its pre-fill) needs none; `address_required` stays true, and the checkout refuses 422 BILLING_ADDRESS_REQUIRED,
   * until every field a paid checkout needs is given.
   */
  first_name: z.string().trim().min(1).max(120).optional(),
  last_name: z.string().trim().min(1).max(120).optional(),
  /** Any spelling of an international number; the server keeps it as E.164 (`e164Phone`) or refuses 422. */
  phone: z.string().trim().min(4).max(32).optional(),
  street: z.string().trim().min(1).max(256).optional(),
  /** The county (RO) or state (US/CA). */
  region: z.string().trim().min(1).max(64).optional(),
  postal_code: z.string().trim().min(1).max(16).optional(),
  city: z.string().trim().min(1).max(128).optional(),
  company: z.object({
    name: z.string().trim().min(1).max(256),
    vat_id: z.string().trim().min(2).max(32),
    address: z.string().trim().min(1).max(512)
  }).strict().optional()
}).strict();
export type BillingQuoteRequest = z.infer<typeof BillingQuoteRequestSchema>;

/** The page builds "VAT 21% (Romania)" itself (spec §2.5.3) from tax_name, the rate and the country. */
export const BillingQuoteResponseSchema = z.object({
  quote_ref: z.uuid(),
  plan_id: PlanIdSchema.exclude(["FREE"]),
  net: BillingDecimalMoneySchema,
  tax: BillingDecimalMoneySchema,
  total: BillingDecimalMoneySchema,
  currency: BillingCurrencySchema,
  tax_name: z.string().min(1).max(64),
  /** Basis points; a US rate may be fractional (8.875 % = 887.5). */
  tax_rate_bp: z.number().min(0).max(10_000),
  tax_country: BillingIso2Schema,
  tax_region: z.string().max(64).nullable(),
  tax_status: z.enum(["TAXABLE", "NON_TAXABLE", "NOT_REGISTERED", "REVERSE_CHARGE"]),
  /** The country the quote was made for: the one sent, or the connection's. */
  country: BillingIso2Schema,
  /** The connection's country; sentence G3 names it when `country_confirm_needed`. */
  ip_country: z.string().regex(/^[A-Z]{2}$/),
  country_confirm_needed: z.boolean(),
  /**
   * Spec 2026-10-05 §2.6.1: NETOPIA's cardholder (names, phone, street, city, the postal code and, in the US, Canada
   * and Romania, the region) and R-15's invoice fields must all be given before the checkout can start.
   */
  address_required: z.boolean(),
  renews_on: z.iso.datetime(),
  /** Null where no withdrawal right applies (outside `withdrawalCountries`). */
  withdrawal_days: z.number().int().positive().nullable(),
  expires_at: z.iso.datetime()
}).strict();
export type BillingQuoteResponse = z.infer<typeof BillingQuoteResponseSchema>;

const BillingDocumentPairSchema = z.object({
  version: z.string().min(1).max(64),
  sha256: z.string().regex(/^[0-9a-f]{64}$/)
}).strict();

export const BillingCheckoutRequestSchema = z.object({
  quote_ref: z.uuid(),
  /** The interface locale the consents were shown in; it is also the locale of every billing email. */
  locale: z.string().regex(/^[a-z]{2}$/),
  consents: z.object({ renewal_terms: BillingDocumentPairSchema, immediate_start: BillingDocumentPairSchema }).strict(),
  country_confirmed: z.literal(true).optional()
}).strict();
export type BillingCheckoutRequest = z.infer<typeof BillingCheckoutRequestSchema>;

/**
 * Spec 2026-10-05 §2.6.2 step 7: NETOPIA's payment page for this checkout's charge. The page sends the browser there
 * with a top-level navigation, never a frame or a fetch. The server stores and answers only an https URL on a NETOPIA
 * host (the package's rule, §2.2 rule 10); http is accepted here only so the local fakes can serve one.
 */
export const BillingCheckoutResponseSchema = z.object({
  redirect_url: z.url({ protocol: /^https?$/u }).max(2_048),
  charge_ref: z.string().regex(/^[0-9a-f]{32}$/),
  environment: z.enum(["sandbox", "live"])
}).strict();
export type BillingCheckoutResponse = z.infer<typeof BillingCheckoutResponseSchema>;

/** The 409 while the open checkout's payment is paid or almost, unreadable, or being opened (spec §2.6.3, D7 #5). */
export const BillingCheckoutPendingErrorSchema = z.object({
  error: z.literal("CHECKOUT_PENDING"),
  message: z.literal("CHECKOUT_PENDING"),
  charge_ref: z.string().regex(/^[0-9a-f]{32}$/)
}).strict();
/** What `startBillingCheckout` resolves to for that 409, beside NETOPIA's page. */
export type BillingCheckoutPendingResponse = Readonly<{ state: "PENDING"; charge_ref: string }>;

/** NEEDS_ACTION: the bank declined and the person can try again; FAILED: refused or voided, final. */
export const BillingChargeStatusResponseSchema = z.object({
  state: z.enum(["PENDING", "SUCCEEDED", "FAILED", "NEEDS_ACTION"]),
  reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).nullable(),
  /** Spec 2026-10-05 §2.6.5: so the one return page words an upgrade's confirmation. */
  kind: z.enum(["INITIAL", "RENEWAL", "UPGRADE", "CARD_CHECK"])
}).strict();
export type BillingChargeStatusResponse = z.infer<typeof BillingChargeStatusResponseSchema>;

/**
 * The paid subset of B7a's `PlanIdSchema`: a subscription is never on Free (0085 CHECKs plan_id IN PLUS/PRO/MAX).
 * tests/unit/billing-subscription-view.test.ts pins every member to `PlanIdSchema`.
 */
export const SubscribedPlanIdSchema = z.enum(["PLUS", "PRO", "MAX"]);

export const BillingSubscriptionResponseSchema = z.object({
  subscription: z.object({
    plan_id: SubscribedPlanIdSchema,
    status: z.enum(["CREATED", "ACTIVE", "PAST_DUE", "SUSPENDED", "ENDED", "WITHDRAWN"]),
    cancel_requested: z.boolean(),
    current_period_end: z.iso.datetime().nullable(),
    renews_on: z.iso.datetime().nullable(),
    renewal_total: BillingDecimalMoneySchema.nullable(),
    /** Spec 2026-10-05 §2.16.3: the subscription's own currency; every amount about it is in it. */
    currency: BillingCurrencySchema,
    scheduled_downgrade_plan_id: SubscribedPlanIdSchema.nullable(),
    withdrawal_open_until: z.iso.datetime().nullable(),
    /** The window's last day in the consumer's own calendar (the UI's "withdraw until {date}"); null with no window. */
    withdrawal_last_day: z.iso.date().nullable(),
    /**
     * The day the plan started (its first activation) in the consumer's own calendar (UTC for a country with several
     * zones, the mainland's for Portugal and Spain): the withdrawal statement names the contract by its plan and this
     * day. Null when it is not known.
     */
    started_on: z.iso.date().nullable(),
    can_upgrade: z.boolean(),
    can_change_card: z.boolean(),
    /** C-15: Settings offers "Undo cancellation" only when the revoke route would accept it. */
    can_revoke_cancel: z.boolean(),
    /**
     * Whether a new plan can be bought while this one is shown: false only for a live plan of the payment system the
     * site pays in. A live plan of another one (it can never be renewed or changed here) is replaced by the new plan
     * from the moment it is paid, and Settings says so with a link to the plans page.
     */
    can_buy_new: z.boolean()
  }).strict().nullable()
}).strict();
export type BillingSubscriptionResponse = z.infer<typeof BillingSubscriptionResponseSchema>;

/**
 * A downgrade target is a paid plan below Max; Free is reached by cancelling. `net_price` and `currency` are the lower
 * plan's monthly price before tax exactly as the confirmation showed it: the server schedules the downgrade only at
 * that price, so the price recorded for the next renewals is the one the person agreed to.
 */
export const BillingDowngradeRequestSchema = z.object({
  plan_id: z.enum(["PLUS", "PRO"]), net_price: BillingDecimalMoneySchema, currency: BillingCurrencySchema
}).strict();

export const BillingInvoicesResponseSchema = z.object({
  invoices: z.array(z.object({
    number: z.string().min(1).max(64),
    issued_on: z.iso.date(),
    total: BillingDecimalMoneySchema,
    currency: BillingCurrencySchema,
    kind: z.enum(["INVOICE", "CREDIT_NOTE"]),
    url: z.url().nullable()
  }).strict())
}).strict();
export type BillingInvoicesResponse = z.infer<typeof BillingInvoicesResponseSchema>;

/** P12c: an upgrade goes to a dearer paid plan; Plus is never an upgrade target. */
export const BillingUpgradeQuoteRequestSchema = z.object({ plan_id: z.enum(["PRO", "MAX"]) }).strict();
/**
 * P12c (A7): the prorated difference with its tax, and the new plan's full recurring total the next renewal charges.
 * `tax_rate_basis_points` is not required to be whole: a US combined rate such as 8.875 % is 887.5 basis points
 * (0085's `numeric(8,2)`).
 */
export const BillingUpgradeQuoteResponseSchema = z.object({
  quote_ref: z.uuid(),
  plan_id: z.enum(["PRO", "MAX"]),
  net: BillingDecimalMoneySchema,
  tax: BillingDecimalMoneySchema,
  total: BillingDecimalMoneySchema,
  currency: BillingCurrencySchema,
  tax_name: z.string().min(1).max(64),
  tax_rate_basis_points: z.number().nonnegative().max(10_000),
  tax_country: z.string().regex(/^[A-Z]{2}$/u),
  recurring_total: BillingDecimalMoneySchema,
  renews_on: z.iso.datetime(),
  expires_at: z.iso.datetime(),
  /**
   * True when a cancel was pending when this quote was made: paying for the upgrade also undoes it, and the plan then
   * renews every month at the new price. The confirmation says so before the pay button.
   */
  undoes_cancel: z.boolean()
}).strict();
export type BillingUpgradeQuoteResponse = z.infer<typeof BillingUpgradeQuoteResponseSchema>;
/** N12 (spec §2.10, §2.18): the quote, and the card-saving agreement the page showed (recorded, surface UPGRADE). */
export const BillingUpgradeRequestSchema = z.object({
  plan_id: z.enum(["PRO", "MAX"]),
  quote_ref: z.uuid(),
  locale: z.string().regex(/^[a-z]{2}$/),
  renewal_terms: BillingDocumentPairSchema
}).strict();
export type BillingUpgradeRequest = z.infer<typeof BillingUpgradeRequestSchema>;
/** N12: NETOPIA's page for the prorated total; the plan changes only once NETOPIA confirms the payment (VERIFY_PAYMENT). */
export const BillingUpgradeResponseSchema = z.object({
  redirect_url: z.url({ protocol: /^https?$/u }).max(2_048),
  charge_ref: z.string().regex(/^[0-9a-f]{32}$/u)
}).strict();
export type BillingUpgradeResponse = z.infer<typeof BillingUpgradeResponseSchema>;
/** N12: the 409 body while an upgrade of this subscription is paid or on its way; the page waits on `charge_ref`. */
export const BillingUpgradePendingErrorSchema = z.object({
  error: z.literal("UPGRADE_PENDING"),
  message: z.literal("UPGRADE_PENDING"),
  charge_ref: z.string().regex(/^[0-9a-f]{32}$/u)
}).strict();
/** What `upgradeSubscription` resolves to for that 409, beside NETOPIA's page. */
export type BillingUpgradePendingResponse = Readonly<{ state: "PENDING"; charge_ref: string }>;
/** OUG 34/2014 art. 11^1 (owner ruling 2026-11-04): the signed-in session withdraws; the body is empty, no step-up grant. */
export const BillingWithdrawRequestSchema = z.object({}).strict();
/**
 * `refund`: what goes back to the card. Null when a refund made in NETOPIA's admin already touched a payment:
 * the plan has ended, and the owner settles what is still due and writes (P14c; M8 follows).
 */
export const BillingWithdrawResponseSchema = z.object({
  refund: BillingDecimalMoneySchema.nullable(), currency: BillingCurrencySchema
}).strict();
export type BillingWithdrawResponse = z.infer<typeof BillingWithdrawResponseSchema>;
/** N13 (spec §2.11): the billing details the card page pre-fills; country and region are the tax location (read-only). */
export const BillingCardDetailsResponseSchema = z.object({
  country: BillingIso2Schema,
  region: z.string().max(64).nullable(),
  first_name: z.string().max(128).nullable(),
  last_name: z.string().max(128).nullable(),
  phone: z.string().max(16).nullable(),
  street: z.string().max(256).nullable(),
  city: z.string().max(128).nullable(),
  postal_code: z.string().max(16).nullable()
}).strict();
export type BillingCardDetailsResponse = z.infer<typeof BillingCardDetailsResponseSchema>;
/**
 * N13: the card-saving agreement and the corrected payer (spec §2.5.3: the country and the region are never sent). The
 * names are the quote's 120 each, so the profile's joined "first last" name fits its 256.
 */
export const BillingCardChangeRequestSchema = z.object({
  locale: z.string().regex(/^[a-z]{2}$/),
  renewal_terms: BillingDocumentPairSchema,
  first_name: z.string().trim().min(1).max(120),
  last_name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(8).max(20),
  street: z.string().trim().min(1).max(256),
  city: z.string().trim().min(1).max(128),
  postal_code: z.string().trim().min(1).max(16).optional()
}).strict();
export type BillingCardChangeRequest = z.infer<typeof BillingCardChangeRequestSchema>;
/** N13: NETOPIA's page for the 0 check; `hold_amount` is what the page names ("0.00": nothing is held). */
export const BillingCardChangeResponseSchema = z.object({
  redirect_url: z.url({ protocol: /^https?$/u }).max(2_048),
  charge_ref: z.string().regex(/^[0-9a-f]{32}$/),
  hold_amount: BillingDecimalMoneySchema
}).strict();
export type BillingCardChangeResponse = z.infer<typeof BillingCardChangeResponseSchema>;
/** Any string shaped like an address; whether it belongs to anyone is never answered. */
export const BillingCancelLinkRequestSchema = z.object({ email: z.string().min(3).max(320) }).strict();
export const BillingCancelLinkAcceptedSchema = z.object({ status: z.literal("ACCEPTED") }).strict();
export const BillingCancelByTokenRequestSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) }).strict();

/**
 * The language a run's question was argued in (spec 2026-09-26 §14.3): dev's
 * `core.run.argument_language_tag` (a BCP-47 tag, "und" when detection was not
 * confident) and `argument_language_name`, the English name the debate's model
 * calls are told to write in. The UI reads the tag to show the verdict story's
 * fixed text in the question's language and to offer switching the site to it.
 */
export const ArgumentLanguageSchema = z.object({
  tag: StoryLanguageTagSchema,
  name: z.string().trim().min(1).max(80)
}).strict();
export type ArgumentLanguage = z.infer<typeof ArgumentLanguageSchema>;

/**
 * Plan 2026-10-31 decision 12: a page the AIs read before a debate was set aside by an update, for the person to read on
 * after it stopped: its address and title, reader 1's note and the short quotes shown from it (all kept after the passages go).
 */
export const RunFoundPageSchema = z.object({
  url: z.url().max(2_048).refine((url) => /^https?:\/\//iu.test(url)),
  site: z.string().trim().min(1).max(255),
  title: z.string().trim().min(1).max(500),
  note: z.string().trim().min(1).max(2_000).nullable(),
  quotes: z.array(z.string().trim().min(1).max(500)).max(32)
}).strict();
export type RunFoundPage = z.infer<typeof RunFoundPageSchema>;

export const RunProjectionSchema = z.object({
  run_ref: z.string().min(1),
  question_line: z.string().trim().min(1),
  state: z.enum(["QUEUED", "WAITING", "CLAIMED", "RUNNING", "HOLDING", "SETTLED", "FAILED"]),
  terminal_reason: z.string().trim().min(1).nullable(),
  hold_until: z.iso.datetime().nullable(),
  synthesis_check: SynthesisCheckHoldSchema.optional(),
  // R2 (spec 2026-09-26 §14.3): null on a database without dev's migration
  // 0072; optional, so a reader built before the field still parses.
  argument_language: ArgumentLanguageSchema.nullable().optional(),
  // Budget spec §2.7: when a WAITING run is expected to start (recomputed on
  // every read). Optional, so a reader built before the field still parses.
  waits_until: z.iso.datetime().nullable().optional(),
  // Final review Part 1b, Important 1: a WAITING run that waits only for its
  // person's own running debates (`waits_until` is then the next tick).
  waits_for: WaitsForSchema.nullable().optional(),
  // W2-7 (money rule): the month wall paused this debate's planned calls and searches (MonthPauseSchema, ./web.ts).
  month_pause: MonthPauseSchema.optional(),
  // Decision 12: only on a debate that an update set aside: what the AIs found stays readable.
  found: z.array(RunFoundPageSchema).max(64).optional(),
  // V4 start step, Task 75c (owner answer Q15, 5 Nov): the reading level the debate was asked at, which its map, digs and report
  // keep (as its stored depth_params hold it); absent when it was asked without one, so an older reader still parses. Before the
  // paths, which stay last.
  reading_level: ReadingLevelSchema.optional(),
  // V4 start step, Task 16: a path debate's paths as they stand while it runs; absent on every R22 run.
  branches: AnswerBranchesSchema.optional(),
  // V4 start step, Task 57a (./run-paths.ts), last: each path's step line, dots and findings, in the paths' order ([] while the AIs
  // are still choosing the paths), and the part a carry-on debate is running. Both absent on every R22 run.
  path_progress: z.array(RunPathProgressSchema).max(ANSWER_BRANCH_LIMITS.pathsMax).optional(),
  carry_on_part: z.enum(CARRY_ON_PARTS).optional(),
  // The end game (./run-paths.ts): a debate whose answer is a thing the person asked for, still running, every path done: whether that
  // answer is being written or checked. Absent on every other run, so an older reader still parses.
  answer_step: z.enum(RUN_ANSWER_STEPS).optional(),
  // True when only AIs from one company take part in this debate, so no AI from another company checks it. Read by the API from
  // the run's receipt at each read, never stored with the read. Absent: AIs from several companies, as on every debate so far, so
  // an older reader still parses.
  one_company: z.literal(true).optional(),
  // Only beside `one_company`: an AI of another company has checked something in it (./web.ts). Absent: none has.
  other_company_checked: OtherCompanyCheckedSchema.optional(),
  // V4 start step, Task 57c (the owner's 5 Nov answer Q20 A and its follow-up), last: whether a FAILED debate used any of the person's
  // quota. NONE: nothing was taken (its path-list charge was given back, 0165, and nothing else ran); SOME: some was. Absent on every
  // other run, and where the server cannot say, so an older reader still parses.
  quota_used: z.enum(["NONE", "SOME"]).optional(),
  // V4 start step, Task 57f (the owner's 7 Nov answers: "continue where it 'broke', and not charge the customer again"; Task 57e's
  // `reusable`, renamed), last: true when POST /v1/runs/{id}/continue would continue this FAILED debate, as far as the read can know: it is
  // the person's own, a first question or a dig, its content live, its stop ours (never their own act, a spending wall or a step's tries
  // used up) or an upload's set-aside where Continue moves it to the release that is current (Task 57j), and fewer than 2 continues of it
  // failed on our side (Task 57m; an update's set-aside is never one of them, Task 57m-fix). Absent otherwise (the press is then 409
  // RUN_NOT_CONTINUABLE).
  continuable: z.literal(true).optional(),
  // V4 start step, Task 57m (owner 8 Nov: "We should stop after 2 continues that fail"), last: true when this FAILED debate would be
  // continuable but two continues of it already failed again, so Continue is no longer offered and the page says it keeps failing. Never
  // beside `continuable`; absent for any other reason it cannot continue.
  keeps_failing: z.literal(true).optional(),
  // Migration 0257, last: with `keeps_failing`, or while it waits for AIs (0300), true when its person ticked "Email me when it has finished"
  // and the email waits.
  finished_mail: z.literal(true).optional(),
  // Migration 0261, last: true when the team ended this FAILED debate or dig (or it ended by itself): it can never go on, and the site took
  // over its AI calls. Never beside `continuable`, `keeps_failing` or `finished_mail`.
  ended: z.literal(true).optional(),
  // A finished debate or dig, read by its owner, last: what it took from their quota as a share of their plan's month, in basis points
  // (320 is 3.2%). Never an amount of money. Absent while it runs, when nothing was taken, on an internal grant's run, and to anyone else.
  quota_share_basis_points: z.number().int().min(0).max(100_000_000).optional(),
  // Read by its owner, last: what the debate or dig was expected to take of their month, as they were shown it before Start (0243's
  // stored figure, RunQuotaExpectedSchema). Absent for a debate asked before the figure was stored, on an internal grant's run (shown
  // nothing), on a FAILED one (its own sentences stay), and to anyone else.
  quota_expected: RunQuotaExpectedSchema.optional(),
  // While it runs, read by its owner, last: what its own work has used of their month so far, in basis points (its debate, its story and
  // what follows a dig on it, never a report: the scope `quota_expected` predicts), read afresh. Absent once it ended, when nothing was
  // taken yet, and as above.
  quota_so_far_basis_points: z.number().int().min(0).max(100_000_000).optional(),
  // A finished debate or dig with `quota_expected`, read by its owner, last: what its own work took of their month (the same scope as
  // `quota_so_far_basis_points`), beside `quota_share_basis_points`, which counts everything charged on the run, a report included.
  quota_own_work_basis_points: z.number().int().min(0).max(100_000_000).optional(),
  // UX review finding 24 (design C at the foot of every page, 14 Dec 2026), while it runs, read by its owner, last: when it is usually
  // ready, a clock time: its first AI call plus the high minutes of how long five or more finished debates of its kind took (0270, 0274).
  // Measured, never guessed: absent before its first call, while too few of its kind finished, once it ended, and to anyone else.
  ready_by: z.iso.datetime().optional(),
  // A WAITING debate or dig that waits for AIs, last; absent for every other wait, so an older reader still parses.
  waits_for_ais: WaitsForAisSchema.optional()
}).strict().superRefine((run, context) => {
  if (run.answer_step !== undefined && (run.state === "SETTLED" || run.state === "FAILED"
    || run.branches === undefined || run.branches.paths.some((path) => path.state === "LOOKING"))) {
    context.addIssue({ code: "custom", path: ["answer_step"], message: "only a debate that still runs, its paths done, says its answer is written or checked" });
  }
  if (run.ready_by !== undefined && (run.state === "SETTLED" || run.state === "FAILED")) {
    context.addIssue({ code: "custom", path: ["ready_by"], message: "only a debate that still runs says when it is usually ready" });
  }
  if (run.found !== undefined && run.state !== "FAILED") {
    context.addIssue({ code: "custom", message: "only a debate that stopped lists what was found so far" });
  }
  if (run.quota_share_basis_points !== undefined && run.state !== "SETTLED") {
    context.addIssue({ code: "custom", path: ["quota_share_basis_points"], message: "only a finished debate says its share of the month" });
  }
  if (run.quota_so_far_basis_points !== undefined && (run.state === "SETTLED" || run.state === "FAILED")) {
    context.addIssue({ code: "custom", path: ["quota_so_far_basis_points"], message: "only a debate that still runs says what it used so far" });
  }
  if (run.quota_own_work_basis_points !== undefined && run.state !== "SETTLED") {
    context.addIssue({ code: "custom", path: ["quota_own_work_basis_points"], message: "only a finished debate says what its own work took" });
  }
  if (run.quota_expected !== undefined && run.state === "FAILED") {
    context.addIssue({ code: "custom", path: ["quota_expected"], message: "a failed debate keeps its own sentences" });
  }
  if (run.quota_used !== undefined && run.state !== "FAILED") {
    context.addIssue({ code: "custom", path: ["quota_used"], message: "only a failed debate says whether any quota was used" });
  }
  if (run.continuable !== undefined && run.state !== "FAILED") {
    context.addIssue({ code: "custom", path: ["continuable"], message: "only a failed debate continues where it stopped" });
  }
  if (run.finished_mail !== undefined && run.keeps_failing === undefined && run.waits_for_ais === undefined) {
    context.addIssue({ code: "custom", path: ["finished_mail"], message: "only a debate that keeps failing or waits for AIs has the email tick" });
  }
  if (run.ended !== undefined && (run.state !== "FAILED" || run.continuable !== undefined || run.keeps_failing !== undefined
    || run.finished_mail !== undefined)) {
    context.addIssue({ code: "custom", path: ["ended"], message: "only a failed debate that waits for nothing more is ended" });
  }
  if (run.keeps_failing !== undefined && (run.state !== "FAILED" || run.continuable !== undefined)) {
    context.addIssue({ code: "custom", path: ["keeps_failing"], message: "only a failed debate that cannot continue keeps failing" });
  }
  if (run.month_pause !== undefined && !(run.state === "CLAIMED" || run.state === "RUNNING" || run.state === "HOLDING")) {
    context.addIssue({ code: "custom", message: "only a debate already running pauses at the month wall" });
  }
  if (run.waits_for !== undefined && run.waits_for !== null && run.state !== "WAITING") {
    context.addIssue({ code: "custom", message: "only a WAITING run waits for anything" });
  }
  if (run.waits_for_ais !== undefined && (run.state !== "WAITING" || (run.waits_for !== undefined && run.waits_for !== null))) {
    context.addIssue({ code: "custom", path: ["waits_for_ais"], message: "only a WAITING run that waits for nothing else waits for AIs" });
  }
  if ((run.state === "FAILED") !== (run.terminal_reason !== null)) {
    context.addIssue({
      code: "custom",
      message: "FAILED requires a terminal reason and non-failed runs forbid one"
    });
  }
  if ((run.state === "HOLDING") !== (run.hold_until !== null)) {
    context.addIssue({ code: "custom", message: "HOLDING requires hold_until and other states forbid it" });
  }
  if ((run.state === "WAITING") !== (run.waits_until !== undefined && run.waits_until !== null)) {
    context.addIssue({ code: "custom", message: "WAITING requires waits_until and other states forbid it" });
  }
  // V4 start step, Task 57a: the progress follows the paths one for one; none while the paths are being chosen; the carry-on part
  // only on a path debate whose carry-on box is ticked.
  const progress = run.path_progress;
  const paths = run.branches?.paths;
  if (progress !== undefined && paths !== undefined
    && (progress.length !== paths.length || progress.some((entry, index) => entry.path_id !== paths[index]?.path_id))) {
    context.addIssue({ code: "custom", path: ["path_progress"], message: "the paths and their progress name the same paths" });
  }
  if (progress !== undefined && progress.length === 0 && run.branches !== undefined) {
    context.addIssue({ code: "custom", path: ["path_progress"], message: "a path debate still choosing its paths has none to show" });
  }
  if (run.carry_on_part !== undefined && progress === undefined) {
    context.addIssue({ code: "custom", path: ["carry_on_part"], message: "only a path debate carries the carry-on part" });
  }
  // V4 start step, Task 57b (owner, 4 Nov, "Show it from the start"): beside the paths the box must be ticked; before the paths are
  // named (no `branches`), the server sends a part only for an ask whose box is ticked, and it is the answer.
  if (run.carry_on_part !== undefined && run.branches !== undefined && run.branches.carry_on_to_report !== true) {
    context.addIssue({ code: "custom", path: ["carry_on_part"], message: "the carry-on part needs the box ticked" });
  }
  if (run.carry_on_part !== undefined && run.branches === undefined && progress !== undefined
    && (progress.length > 0 || run.carry_on_part !== "ANSWER")) {
    context.addIssue({ code: "custom", path: ["carry_on_part"], message: "before its paths are named, a carry-on debate is on its answer" });
  }
});
export type RunProjection = z.infer<typeof RunProjectionSchema>;

export const SessionSummarySchema = z.object({
  session_id: z.uuid(),
  created_at: z.iso.datetime(),
  last_seen_at: z.iso.datetime(),
  idle_expires_at: z.iso.datetime(),
  absolute_expires_at: z.iso.datetime(),
  last_mfa_at: z.iso.datetime(),
  current: z.boolean()
}).strict();
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const SessionListSchema = z.object({
  sessions: z.array(SessionSummarySchema)
}).strict();
export type SessionList = z.infer<typeof SessionListSchema>;

export const RevokeAllSessionsSchema = z.object({ revoked: z.number().int().nonnegative() }).strict();

/**
 * Age gate: an account that still owes its one-time age check confirms it with the ticked
 * "I am 18 or over." box, the same box sign-up asks for. Anything but `true` is refused.
 */
export const AgeConfirmationRequestSchema = z.object({ age_confirmed: z.literal(true) }).strict();
export type AgeConfirmationRequest = z.infer<typeof AgeConfirmationRequestSchema>;
export const AgeCheckResultSchema = z.object({ outcome: z.literal("allowed") }).strict();
export type AgeCheckResult = z.infer<typeof AgeCheckResultSchema>;
export const AgeConfirmationStatusSchema = z.object({ status: z.enum(["required", "confirmed"]) }).strict();
export type AgeConfirmationStatus = z.infer<typeof AgeConfirmationStatusSchema>;
/** What sign-up sends for the two documents it displayed, and the locale it displayed them in. */
export const RegisterLegalDocumentsSchema = z.object({
  terms: LegalDocumentPairSchema,
  privacy: LegalDocumentPairSchema,
  locale: z.string().regex(/^[a-z]{2}$/u)
}).strict();
export type RegisterLegalDocuments = z.infer<typeof RegisterLegalDocumentsSchema>;

/** Paid plans L4. Only the Terms and the Privacy Policy are ever re-accepted. */
export const LegalReacceptableKindSchema = z.enum(["TERMS", "PRIVACY"]);
export const LegalStatusDocumentSchema = LegalDocumentPairSchema.extend({ kind: LegalReacceptableKindSchema }).strict();
export const LegalStatusResponseSchema = z.object({
  must_accept: z.array(LegalStatusDocumentSchema).max(2)
}).strict();
export type LegalStatusResponse = z.infer<typeof LegalStatusResponseSchema>;
export const LegalAcceptRequestSchema = z.object({
  documents: z.array(LegalStatusDocumentSchema).min(1).max(2)
    .refine((documents) => new Set(documents.map((document) => document.kind)).size === documents.length),
  locale: z.string().regex(/^[a-z]{2}$/u)
}).strict();
export type LegalAcceptRequest = z.infer<typeof LegalAcceptRequestSchema>;
/**
 * Paid plans G3a: `service`: sign-in and the support assistant are open here. `country` (10 December 2026) is the
 * address's own country, present only where sign-up is open: the sign-up form starts with it picked.
 */
export const GeoAvailabilityResponseSchema = z.object({
  signup: z.boolean(), pay: z.boolean(), service: z.boolean(), country: z.string().regex(/^[A-Z]{2}$/u).optional()
}).strict();
export type GeoAvailabilityResponse = z.infer<typeof GeoAvailabilityResponseSchema>;
/**
 * Side-by-side spec §13, addition D24 (owner's answer to Q-L6, 2026-10-22: providers only, not the models, listed
 * automatically): `GET /v1/public/ai-providers`, the companies the API's declared provider targets reach, for the
 * "AI providers" legal page. Strict, so a model id, a URL or a price can never ride along; at most 32 entries (the
 * declared-target limit), each a company key (`anthropic`, `deepinfra`) or `host:<hostname>` (1-260 characters).
 */
export const PublicAiProvidersResponseSchema = z.object({
  companies: z.array(z.string().min(1).max(260)).max(32)
}).strict();
export type PublicAiProvidersResponse = z.infer<typeof PublicAiProvidersResponseSchema>;

/**
 * Sensitive-data consent (V's ruling of 2026-09-29). Before the first debate an account
 * agrees, once, to the processing of sensitive information (politics, religion, health,
 * sexuality) in its own questions. Without it `POST /v1/asks` answers 403 with
 * `SENSITIVE_DATA_CONSENT_REQUIRED`. The version names the wording agreed to.
 */
export const SENSITIVE_DATA_NOTICE_VERSION = "2026-09-29" as const;
export const SENSITIVE_DATA_CONSENT_REQUIRED = "SENSITIVE_DATA_CONSENT_REQUIRED" as const;
/**
 * V4 start step, Task 36 (ask-f2; owner answer Q14): where the start step runs, a new question from a person on the Free plan
 * that arrives without `free_public_notice` is refused 403 with this code (body `{ error, message }`, as the consent above),
 * before anything is checked or charged; the page shows the notice and sends again.
 */
export const FREE_PUBLIC_NOTICE_REQUIRED = "FREE_PUBLIC_NOTICE_REQUIRED" as const;
export const SensitiveDataConsentRequestSchema = z.object({
  notice_version: z.literal(SENSITIVE_DATA_NOTICE_VERSION),
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/)
}).strict();
export const SensitiveDataConsentStatusSchema = z.object({ status: z.enum(["required", "given"]) }).strict();
export type SensitiveDataConsentStatus = z.infer<typeof SensitiveDataConsentStatusSchema>;
export const VisibilityGrantActionSchema = z.enum(["PUBLISH"]);
export const RunTargetedGrantActionSchema = z.enum([
  "PUBLISH", "DELETE_PRIVATE_DEBATE"
]);
export const StepUpAuthorizationRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: RunTargetedGrantActionSchema,
    target_run_id: z.uuid()
  }).strict(),
  z.object({ action: z.literal("DELETE_ACCOUNT") }).strict(),
  z.object({ action: z.literal("REMOVE_AUTH_METHOD"), target_factor_id: z.uuid() }).strict(),
  z.object({ action: z.enum(["LINK_PROVIDER", "UNLINK_PROVIDER"]), target_provider: z.enum(["google"]) }).strict(),
  z.object({ action: z.literal("CHANGE_EMAIL") }).strict(),
  z.object({ action: z.enum(["READ_PHONE_PROFILE", "CHANGE_PHONE_PROFILE", "CHANGE_RECOVERY_EMAIL", "ADD_PASSKEY", "ADD_TOTP", "REGENERATE_RECOVERY_CODES", "EXPORT_DATA"]) }).strict(),
  z.object({ action: z.literal("WITHDRAW_SUBSCRIPTION") }).strict(),
  // Switching emailed sign-in codes back on: a passkey, or password and authenticator code (POST /v1/auth/passkeys/step-up/*
  // or POST /v1/auth/step-up). A provider confirmation is refused for it.
  z.object({ action: z.literal("ENABLE_EMAIL_CODES") }).strict(),
  // "It was me" for one new passkey (POST /v1/account/new-passkeys/trust): a trusted passkey, or password and authenticator
  // code. A provider confirmation is refused for it, and so is the new passkey itself.
  z.object({ action: z.literal("TRUST_PASSKEY"), target_factor_id: z.uuid() }).strict()
]);
export const StepUpGrantResponseSchema = z.discriminatedUnion("action", [
  z.object({ token:z.string().regex(/^[A-Za-z0-9_-]{43}$/), action:z.literal("REMOVE_AUTH_METHOD"), target_factor_id:z.uuid(), expires_at:z.iso.datetime() }).strict(),
  z.object({ token:z.string().regex(/^[A-Za-z0-9_-]{43}$/), action:z.enum(["LINK_PROVIDER","UNLINK_PROVIDER"]), target_provider:z.enum(["google"]), expires_at:z.iso.datetime() }).strict(),
  z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    action: RunTargetedGrantActionSchema,
    target_run_id: z.uuid(),
    expires_at: z.iso.datetime()
  }).strict(),
  z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    action: z.literal("DELETE_ACCOUNT"),
    expires_at: z.iso.datetime()
  }).strict(),
  z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    action: z.enum(["CHANGE_EMAIL", "READ_PHONE_PROFILE", "CHANGE_PHONE_PROFILE", "CHANGE_RECOVERY_EMAIL", "ADD_PASSKEY", "ADD_TOTP", "REGENERATE_RECOVERY_CODES", "EXPORT_DATA"]),
    expires_at: z.iso.datetime()
  }).strict(),
  z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    action: z.literal("WITHDRAW_SUBSCRIPTION"),
    expires_at: z.iso.datetime()
  }).strict(),
  z.object({
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    action: z.literal("ENABLE_EMAIL_CODES"),
    expires_at: z.iso.datetime()
  }).strict(),
  z.object({ token:z.string().regex(/^[A-Za-z0-9_-]{43}$/), action:z.literal("TRUST_PASSKEY"), target_factor_id:z.uuid(), expires_at:z.iso.datetime() }).strict()
]);
// Design note 2026-10-09 item 3: a used recovery code is never refilled; the strict shape refuses a replacement code.
export const StepUpResponseSchema = z.object({
  status: z.literal("step_up_complete"),
  csrf_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  step_up_grant: StepUpGrantResponseSchema.optional()
}).strict();

export type StepUpAuthorizationRequest = z.infer<typeof StepUpAuthorizationRequestSchema>;
export type StepUpGrantResponse = z.infer<typeof StepUpGrantResponseSchema>;
export type StepUpResponse = z.infer<typeof StepUpResponseSchema>;
export const DATA_EXPORT_LOCALES = [
  "ar", "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "ga", "he", "hi", "hr", "hu", "id", "it",
  "ja", "ko", "lt", "lv", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi", "zh"
] as const;
const DataExportTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const DataExportRequestSchema = z.object({
  step_up_grant: DataExportTokenSchema,
  locale: z.enum(DATA_EXPORT_LOCALES)
}).strict();
export const DataExportStatusSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("NONE") }).strict(),
  z.object({ status: z.literal("PREPARING"), requested_at: z.iso.datetime() }).strict(),
  z.object({ status: z.literal("SENT"), requested_at: z.iso.datetime(), expires_at: z.iso.datetime() }).strict(),
  z.object({ status: z.literal("FAILED"), requested_at: z.iso.datetime() }).strict()
]);
export type DataExportStatus = z.infer<typeof DataExportStatusSchema>;
export const DataExportDownloadRequestSchema = z.object({ token: DataExportTokenSchema }).strict();
export const DATA_EXPORT_ERROR_CODES = [
  "EXPORT_UNAVAILABLE", "EXPORT_EMAIL_REQUIRED", "EXPORT_ACCOUNT_ERASING", "EXPORT_ACCOUNT_HELD",
  "EXPORT_IN_PROGRESS", "EXPORT_RATE_LIMITED", "EXPORT_WRONG_ACCOUNT", "EXPORT_LINK_INVALID"
] as const;
export const BeginSocialStepUpRequestSchema = z.object({authorization:StepUpAuthorizationRequestSchema,next:z.enum(['/','/new','/settings','/settings/security','/account']).optional()}).strict();
export const SocialStepUpStatusRequestSchema = z.object({continuation_token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict();
export const SocialStepUpStatusResponseSchema = z.object({authorization:StepUpAuthorizationRequestSchema,expires_at:z.iso.datetime(),available_methods:z.array(z.enum(['passkey','totp','recovery_code']))}).strict();
export const CompleteSocialStepUpRequestSchema = z.union([SocialStepUpStatusRequestSchema.extend({code:z.string().min(1).max(1024)}).strict(),SocialStepUpStatusRequestSchema.extend({challenge_handle:z.string().regex(/^[A-Za-z0-9_-]{43}$/),credential:ConsumerAuthenticationCredentialSchema}).strict()]);
export type SocialStepUpStatusResponse = z.infer<typeof SocialStepUpStatusResponseSchema>;
export type CompleteSocialStepUpRequest = z.infer<typeof CompleteSocialStepUpRequestSchema>;
export const BeginPasskeyStepUpRequestSchema = z.object({ authorization:StepUpAuthorizationRequestSchema }).strict();
export const CompletePasskeyStepUpRequestSchema = z.object({ challenge_handle:z.string().regex(/^[A-Za-z0-9_-]{43}$/),credential:ConsumerAuthenticationCredentialSchema }).strict();
/**
 * GET /v1/account/auth-methods. `synced` says where a passkey lives: true when it is kept in a password manager that
 * copies it to the person's other devices (the authenticator reported it backed up), false when it lives on this one
 * device only, and null for an authenticator app. Optional so an answer from a server that does not send it still parses.
 */
/**
 * Whether the account may sign in with an emailed code: "on", "off" (switched off in Settings), or "not_offered" (no
 * password, no verified sign-in address, or an account that is or was staff). Switching off needs only the session;
 * switching on needs a fresh ENABLE_EMAIL_CODES confirmation.
 */
export const EmailCodesStateSchema = z.enum(["on", "off", "not_offered"]);
export type EmailCodesState = z.infer<typeof EmailCodesStateSchema>;
/**
 * A new passkey (database step 0201): one added through the window after a sign-in (POST /v1/auth/passkeys/after-sign-in)
 * by a session whose sign-in was weak (an emailed code, or a passkey that was itself still new). It signs in and confirms
 * the everyday actions at once, and everything else only once it is NEW_PASSKEY_WAIT_SECONDS old, unless someone says "It
 * was me" sooner. A passkey added any other way is trusted at once.
 */
export const NEW_PASSKEY_WAIT_SECONDS = 604800 as const;
/** How long after a strong sign-in (not a later confirmation) its session may say "It was me" with no further check. */
export const NEW_PASSKEY_VOUCH_WINDOW_SECONDS = 600 as const;
/**
 * The everyday actions: the only ones a new passkey or an emailed code confirms. Every other action is serious and needs a
 * trusted passkey, password and authenticator code, or (where it is offered) a provider confirmation.
 */
export const EVERYDAY_CONFIRMATION_ACTIONS = Object.freeze(["PUBLISH", "DELETE_PRIVATE_DEBATE", "EXPORT_DATA"] as const);
/**
 * What this session may do about a new passkey (0201): "now" with no further check, "after_confirmation" with a fresh
 * TRUST_PASSKEY grant (for "It was me") or REMOVE_AUTH_METHOD grant (for "Remove it"), or "not_available" from here.
 */
export const NewPasskeyActionSchema = z.enum(["now", "after_confirmation", "not_available"]);
export type NewPasskeyAction = z.infer<typeof NewPasskeyActionSchema>;
export const NewPasskeyActionsSchema = z.object({ trust: NewPasskeyActionSchema, remove: NewPasskeyActionSchema }).strict();
export type NewPasskeyActions = z.infer<typeof NewPasskeyActionsSchema>;
/**
 * `email_codes` (0200): optional, so an answer from a server that does not send it still parses. 0201, each optional too:
 * a passkey's `trusted_from` is when it starts confirming serious actions while it is new, and null once trusted (always
 * null for an authenticator app); `email_code` among `available_step_up_methods` while emailed codes are on, for the
 * EVERYDAY_CONFIRMATION_ACTIONS only (POST /v1/auth/step-up/email-code/*); `new_passkey_actions`, what this session may do
 * about a new passkey.
 */
export const AuthMethodsResponseSchema = z.object({ methods:z.array(z.object({ factor_id:z.uuid(),type:z.enum(["passkey","totp"]),label:z.string().nullable(),created_at:z.iso.datetime(),last_used_at:z.iso.datetime().nullable(),removable:z.boolean(),synced:z.boolean().nullable().optional(),trusted_from:z.iso.datetime().nullable().optional() }).strict()),recovery_codes_remaining:z.number().int().min(0).max(10),available_step_up_methods:z.array(z.enum(["passkey","password_totp","provider","email_code"])).max(4),step_up_providers:z.array(z.enum(["google"])).max(4),email_codes:EmailCodesStateSchema.optional(),new_passkey_actions:NewPasskeyActionsSchema.optional() }).strict();
export type AuthMethodsResponse = z.infer<typeof AuthMethodsResponseSchema>;
export const RemoveAuthMethodRequestSchema = z.object({factor_id:z.uuid(),step_up_grant:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict();
export const RegenerateRecoveryCodesRequestSchema = z.object({step_up_grant:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).strict();
export const RecoveryCodesResponseSchema = z.object({codes:z.array(z.string()).length(10)}).strict();
// Owner ruling 2026-10-09: an authenticator recovery waiting its 24 hours, as Settings → Security shows it, and its cancel.
export const MfaRecoveryPendingResponseSchema = z.object({pending:z.object({not_before:z.iso.datetime(),started_at:z.iso.datetime()}).strict().nullable()}).strict();
export type MfaRecoveryPendingResponse = z.infer<typeof MfaRecoveryPendingResponseSchema>;
export const MfaRecoveryPendingCancelRequestSchema = z.object({}).strict();
export const MfaRecoveryPendingCancelledSchema = z.object({status:z.literal("cancelled")}).strict();
/**
 * How long after a completed sign-in the session may add a passkey on this device without a second check: the
 * database's own window (migrations/0199_passkey_after_sign_in.sql), measured from the session's last full sign-in
 * proof (`last_mfa_at` of GET /v1/auth/sessions). A page offers "Add a passkey on this device" only inside it.
 */
export const PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS = 600 as const;
/**
 * POST /v1/auth/passkeys/after-sign-in: an empty body. The answer is a StepUpResponse whose `step_up_grant` is a
 * single-use ADD_PASSKEY grant for `beginPasskeyEnrollment({ step_up_grant })`; `csrf_token` is the one the request
 * carried, since the session is not rotated. Every refusal, the window having passed included, is AUTH_CREDENTIALS_INVALID.
 */
export const PasskeyAfterSignInRequestSchema = z.object({}).strict();
/** POST /v1/account/email-codes/off: an empty body; the signed-in session and its CSRF token are enough. Any code not yet used stops working. */
export const EmailCodesOffRequestSchema = z.object({}).strict();
/** POST /v1/account/email-codes/on: the single-use ENABLE_EMAIL_CODES grant of a fresh passkey, or password and authenticator code, confirmation. */
export const EmailCodesOnRequestSchema = z.object({ step_up_grant: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
/** The answer of both: the state after. */
export const EmailCodesResponseSchema = z.object({ email_codes: EmailCodesStateSchema }).strict();
export type EmailCodesResponse = z.infer<typeof EmailCodesResponseSchema>;
/**
 * Settings' "Help us improve" (migration 0235): whether our team may look at how the AIs worked on the signed-in person's private
 * debates, to find faults and make the answers better. On unless the person turned it off. A debate asked on Free (it becomes
 * public when it is finished) and a public debate's report are outside it, unless the publication check kept that Free debate
 * private. Only while the server's IMPROVE_READING_OFFERED is on: otherwise GET answers `{ offered: false }`, Settings shows nothing,
 * and turning it on is refused (409 IMPROVE_SETTING_NOT_OFFERED). `shown`: the person turned it off at least once, owns a debate not
 * asked on Free, or a Free one the check kept private (Settings also shows it to a person whose plan is a paid one now). `off_since`: when it was turned off, while it is off. Turning it off always works and is never refused
 * for a rate limit. Nothing about who looked, what or when.
 */
export const ImproveSettingSchema = z.discriminatedUnion("offered", [
  z.object({ offered: z.literal(false) }).strict(),
  z.object({ offered: z.literal(true), shown: z.boolean(), state: z.enum(["on", "off"]), off_since: z.iso.datetime().nullable() }).strict()
]);
export type ImproveSetting = z.infer<typeof ImproveSettingSchema>;
/** POST /v1/account/help-improve/off and /on: an empty body; the signed-in session and its CSRF token. Off always works. */
export const ImproveSettingRequestSchema = z.object({}).strict();
/**
 * GET /v1/account/new-passkeys, light enough for every page: the account's new passkeys that this session did not add (a
 * notice "a new passkey was added" with "It was me" and "Remove it"), and what this session may do about them. `actions`
 * reads the account's own rows; GET /v1/account/auth-methods answers the same with the deployment's password and provider
 * rules applied.
 */
export const NewPasskeysResponseSchema = z.object({
  passkeys: z.array(z.object({ factor_id: z.uuid(), label: z.string().nullable(), created_at: z.iso.datetime(), trusted_from: z.iso.datetime(), synced: z.boolean() }).strict()).max(64),
  actions: NewPasskeyActionsSchema
}).strict();
export type NewPasskeysResponse = z.infer<typeof NewPasskeysResponseSchema>;
/**
 * POST /v1/account/new-passkeys/trust ("It was me") and …/remove ("Remove it"): one new passkey, and a step_up_grant when
 * `new_passkey_actions` says "after_confirmation" (TRUST_PASSKEY for trust, REMOVE_AUTH_METHOD for remove, both for this
 * factor). 204 when done. Refusals: 401 AUTH_CREDENTIALS_INVALID (not a new passkey of the account, no grant where one is
 * needed, a weak session), 409 MFA_ENROLLMENT_STATE_INVALID (removing it would leave the account no way in).
 */
export const NewPasskeyDecisionRequestSchema = z.object({ factor_id: z.uuid(), step_up_grant: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }).strict();
export type NewPasskeyDecisionRequest = z.infer<typeof NewPasskeyDecisionRequestSchema>;
/**
 * 409 on a passkey confirmation (POST /v1/auth/passkeys/step-up/options or …/complete, POST
 * /v1/account/social/step-up/complete) for a serious action: the passkey is new and confirms it only from `trusted_from`
 * (at …/options: every passkey of the account is new, and `trusted_from` is the soonest). A wrong passkey is still 401
 * AUTH_CREDENTIALS_INVALID.
 */
export const PASSKEY_NOT_YET_TRUSTED = "PASSKEY_NOT_YET_TRUSTED" as const;
export const PasskeyNotYetTrustedSchema = z.object({ error: z.literal(PASSKEY_NOT_YET_TRUSTED), message: z.literal(PASSKEY_NOT_YET_TRUSTED), trusted_from: z.iso.datetime() }).strict();
export type PasskeyNotYetTrusted = z.infer<typeof PasskeyNotYetTrustedSchema>;
/** What an emailed confirmation code may confirm: the everyday actions, with the same target their grants carry. */
export const EmailConfirmAuthorizationSchema = z.discriminatedUnion("action", [
  z.object({ action: RunTargetedGrantActionSchema, target_run_id: z.uuid() }).strict(),
  z.object({ action: z.literal("EXPORT_DATA") }).strict()
]);
export type EmailConfirmAuthorization = z.infer<typeof EmailConfirmAuthorizationSchema>;
/**
 * POST /v1/auth/step-up/email-code/send: a signed-in session asks for a code to the account's sign-in address to confirm one
 * everyday action. Offered only while `email_code` is among `available_step_up_methods`. A new code ends the session's code
 * before. Refusals: 401 AUTH_CREDENTIALS_INVALID (codes off or not offered, an action that is not everyday), 429
 * MFA_RATE_LIMITED (60 seconds between codes, EMAIL_SIGN_IN_CODES_PER_DAY codes per account in 24 hours).
 */
export const EmailConfirmCodeSendRequestSchema = z.object({ authorization: EmailConfirmAuthorizationSchema }).strict();
export type EmailConfirmCodeSendRequest = z.infer<typeof EmailConfirmCodeSendRequestSchema>;
/** `expires_at`: when the code ends. `resend_after`: from when another may be asked for, or null when the day's are spent. */
export const EmailConfirmCodeSentResponseSchema = z.object({
  status: z.literal("code_sent"), expires_at: z.iso.datetime(), resend_after: z.iso.datetime().nullable()
}).strict();
export type EmailConfirmCodeSentResponse = z.infer<typeof EmailConfirmCodeSentResponseSchema>;
/**
 * POST /v1/auth/step-up/email-code/complete: the six digits. Answered as POST /v1/auth/passkeys/after-sign-in is: a
 * StepUpResponse whose grant is for the action the code was asked for; `csrf_token` is the one the request carried, since
 * the session is not rotated. A wrong code is 401 AUTH_CREDENTIALS_INVALID; 429 MFA_RATE_LIMITED once its 5 tries are used.
 */
export const EmailConfirmCodeCompleteRequestSchema = z.object({ code: z.string().regex(/^\d{6}$/u) }).strict();
export type EmailConfirmCodeCompleteRequest = z.infer<typeof EmailConfirmCodeCompleteRequestSchema>;
export const consumerSecurityContractSchemas=Object.freeze({NewPasskeysResponseSchema,NewPasskeyDecisionRequestSchema,PasskeyNotYetTrustedSchema,EmailConfirmCodeSendRequestSchema,EmailConfirmCodeSentResponseSchema,EmailConfirmCodeCompleteRequestSchema,EmailCodesOffRequestSchema,EmailCodesOnRequestSchema,EmailCodesResponseSchema,ImproveSettingSchema,ImproveSettingRequestSchema,PasskeyAfterSignInRequestSchema,StepUpAuthorizationRequestSchema,StepUpResponseSchema,BeginPasskeyStepUpRequestSchema,CompletePasskeyStepUpRequestSchema,AuthMethodsResponseSchema,RemoveAuthMethodRequestSchema,RegenerateRecoveryCodesRequestSchema,RecoveryCodesResponseSchema,MfaRecoveryPendingResponseSchema,MfaRecoveryPendingCancelRequestSchema,MfaRecoveryPendingCancelledSchema});

export const PUBLICATION_PART_KINDS = ["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"] as const;
export const PublicationPartKindSchema = z.enum(PUBLICATION_PART_KINDS);
export type PublicationPartKind = z.infer<typeof PublicationPartKindSchema>;
/**
 * PERSONAL_DATA: the ground of a refusal (or a doubt) under the publication check's personal-details rule alone. When that rule is
 * one of several, the content rule's ground is told, and `personal_details` still says where personal details were found.
 */
export const PublicationRefusalGroundSchema = z.enum(["TERMS", "TERMS_AND_POSSIBLY_ILLEGAL", "PERSONAL_DATA"]);
const inOrder = <T>(order: readonly T[], values: readonly T[]): boolean =>
  values.every((value, index) => index === 0 || order.indexOf(values[index - 1]!) < order.indexOf(value));
/**
 * Where the personal-details rule refused or doubted the text: the parts, in publication order, each once. Never what was found:
 * the judge names the rule and the parts, nothing else.
 */
export const PublicationPersonalDetailsSchema = z.object({
  parts: z.array(PublicationPartKindSchema).min(1)
}).strict().superRefine((found, context) => {
  if (!inOrder(PUBLICATION_PART_KINDS, found.parts)) context.addIssue({ code: "custom", path: ["parts"], message: "Parts must be unique and in publication order" });
});
export const PublicationRefusalStatementSchema = z.object({
  outcome: z.enum(["BLOCK", "UNSURE"]),
  parts: z.array(PublicationPartKindSchema).min(1),
  ground: PublicationRefusalGroundSchema,
  /** Present whenever the personal-details rule refused or doubted any part, beside whatever ground applies. */
  personal_details: PublicationPersonalDetailsSchema.optional(),
  automated: z.literal(true),
  visibility: z.literal("PRIVATE")
}).strict().superRefine((statement, context) => {
  if (!inOrder(PUBLICATION_PART_KINDS, statement.parts)) {
    context.addIssue({ code: "custom", path: ["parts"], message: "Parts must be unique and in publication order" });
  }
  if (statement.outcome === "UNSURE" && statement.ground === "TERMS_AND_POSSIBLY_ILLEGAL") {
    context.addIssue({ code: "custom", path: ["ground"], message: "An uncertain refusal cannot claim possible illegality" });
  }
  if (statement.ground === "PERSONAL_DATA" && statement.personal_details === undefined) {
    context.addIssue({ code: "custom", path: ["personal_details"], message: "A refusal on the personal-data ground says where the personal details were" });
  }
});
export type PublicationRefusalStatement = z.infer<typeof PublicationRefusalStatementSchema>;
export const PUBLICATION_CONTENT_REFUSED_MESSAGE = "The content check refused to publish this debate. It stays private.";
export const PublicationContentRefusalSchema = z.object({
  error: z.literal("PUBLICATION_CONTENT_REFUSED"),
  message: z.literal(PUBLICATION_CONTENT_REFUSED_MESSAGE),
  statement: PublicationRefusalStatementSchema
}).strict();
/**
 * Security review F2 (migration 0171): the 409 body of a publish of a dig. The owner decided that a dig, a debate dug from another, is never
 * published; nothing was read, checked or provisioned for the attempt, and the debate stays private.
 */
export const DIG_NOT_PUBLISHABLE = "DIG_NOT_PUBLISHABLE" as const;
export const DigNotPublishableSchema = z.object({
  error: z.literal(DIG_NOT_PUBLISHABLE),
  message: z.literal(DIG_NOT_PUBLISHABLE)
}).strict();
export type DigNotPublishable = z.infer<typeof DigNotPublishableSchema>;

export const PublishDebateRequestSchema = z.object({
  step_up_grant: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  warning_acknowledged: z.literal(true),
  /**
   * The cleaned version the person said yes to and presses for (its proposal's id). Only that version goes public by such a press: when it no
   * longer stands the press is refused, and never taken as one for the debate's own copy. Null: for the debate's own copy. Absent, from a page
   * that knows of no versions: for the version they said yes to, when there is one.
   */
  cleaned_version: z.uuid().nullable().optional()
}).strict();

const StepUpGrantTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const AccountErasureScheduleRequestSchema = z.object({
  confirmation: z.literal("DELETE MY ACCOUNT"),
  step_up_grant: StepUpGrantTokenSchema
}).strict();
export const AccountErasureStatusSchema = z.discriminatedUnion("status", [
  z.object({ status:z.literal("NONE") }).strict(),
  z.object({
    status:z.enum(["SCHEDULED","DUE","PROCESSING"]),
    execute_at:z.iso.datetime(),
    cancellation_ref:z.uuid()
  }).strict()
]);
export const AccountErasureCancelRequestSchema = z.object({
  cancellation_ref:z.uuid()
}).strict();
export const AccountErasureCancelledSchema = z.object({
  status:z.literal("CANCELLED")
}).strict();
// Turn 14 — change email. The request needs a CHANGE_EMAIL step-up grant; the
// two link routes carry only the bearer mailed to the new (confirm) or the
// current (cancel) address.
const EmailAddressSchema = z.string().min(3).max(254);
export const AccountEmailSchema = z.object({
  email: EmailAddressSchema,
  recovery_email: EmailAddressSchema.nullable(),
  pending: z.object({
    new_email: EmailAddressSchema,
    expires_at: z.iso.datetime()
  }).strict().nullable(),
  // Design Document v2 (3a): the account's own pseudonym, the name the top bar's identity pill shows. Optional: a reply
  // without it is still whole, and the bar then names the account by its generic word.
  pseudonym: z.string().trim().min(1).max(128).optional()
}).strict();
export type AccountEmail = z.infer<typeof AccountEmailSchema>;
export const EmailChangeRequestSchema = z.object({
  new_email: EmailAddressSchema,
  step_up_grant: StepUpGrantTokenSchema
}).strict();
export const EmailChangePendingSchema = z.object({
  status: z.literal("PENDING"),
  new_email: EmailAddressSchema,
  expires_at: z.iso.datetime()
}).strict();
export type EmailChangePending = z.infer<typeof EmailChangePendingSchema>;
export const EmailChangeLinkRequestSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/)
}).strict();
export const EmailChangeConfirmedSchema = z.object({ status: z.literal("CONFIRMED") }).strict();
export const EmailChangeCancelledSchema = z.object({ status: z.literal("CANCELLED") }).strict();

export const AccountPhoneProfileSchema=z.object({phone_present:z.boolean(),phone_masked:z.string().nullable(),phone_verified:z.literal(false),updated_at:z.iso.datetime().nullable()}).strict();
export type AccountPhoneProfile=z.infer<typeof AccountPhoneProfileSchema>;
export const PhoneProfileRevealRequestSchema=z.object({step_up_grant:StepUpGrantTokenSchema}).strict();
export const PhoneProfileRevealSchema=z.object({phone:z.string().nullable(),phone_verified:z.literal(false)}).strict();
export type PhoneProfileReveal=z.infer<typeof PhoneProfileRevealSchema>;
export const PhoneProfileUpdateRequestSchema=z.object({phone:z.string().min(1).max(128),step_up_grant:StepUpGrantTokenSchema}).strict();
export const RecoveryEmailSettingsSchema=z.object({state:z.enum(["absent","pending","verified"]),email:EmailAddressSchema.nullable(),pending:z.object({email:EmailAddressSchema,expires_at:z.iso.datetime()}).strict().nullable()}).strict();
export type RecoveryEmailSettings=z.infer<typeof RecoveryEmailSettingsSchema>;
export const RecoveryEmailRequestSchema=z.object({email:EmailAddressSchema,step_up_grant:StepUpGrantTokenSchema}).strict();
export const RecoveryEmailRemoveRequestSchema=z.object({step_up_grant:StepUpGrantTokenSchema}).strict();

export const accountProfileContractSchemas = {
  AccountPhoneProfileSchema, PhoneProfileRevealRequestSchema, PhoneProfileRevealSchema, PhoneProfileUpdateRequestSchema,
  RecoveryEmailSettingsSchema, RecoveryEmailRequestSchema, RecoveryEmailRemoveRequestSchema,
  EmailChangeLinkRequestSchema, EmailChangeConfirmedSchema
} as const;

export const PrivateDebateErasureRequestSchema = z.object({
  step_up_grant:StepUpGrantTokenSchema
}).strict();
export const PrivateDebateErasureStatusSchema = z.object({
  status:z.enum(["CLEANED","PENDING"])
}).strict();
/**
 * GET /v1/debates/{id}/deletion: how far a debate's own deletion is, for its owner. MARKING: part of it is still in use. MARKED: nobody can
 * read any of it, and its keys are being destroyed. DONE: it is gone. WENT_PUBLIC: it was public by the time of its turn, so nothing was
 * deleted. A debate nobody asked to delete, or somebody else's: 404.
 */
export const DebateDeletionSchema = z.object({
  state: z.enum(["MARKING", "MARKED", "DONE", "WENT_PUBLIC"]),
  asked_at: z.iso.datetime()
}).strict();
export type DebateDeletion = z.infer<typeof DebateDeletionSchema>;
export const LegacyRunClaimRequestSchema = z.object({
  legacy_token:z.string().min(1).max(1024)
}).strict();
export const LegacyRunClaimResultSchema = z.object({
  status:z.enum(["CLAIMED","NO_MATCH"]),
  claimed_count:z.number().int().nonnegative()
}).strict();

export const PublicationTransitionSchema = z.object({
  state: z.enum(["PRIVATE", "PUBLISHED"]),
  public_ref: z.uuid().nullable()
}).strict();
// The stages the website's public mark names live in ./run-visibility-stages.ts (phone loading, 7 Dec 2026); exported here as before.
export { RUN_VISIBILITY_PUBLIC_STAGES };
/**
 * Publishing waits for its checks (migration 0237). When an AI check of a Publish could not run at all (no verdict, only failures), the
 * press is kept as a wait: the site tries the checks again by itself, spaced out and a bounded number of times, and the debate goes public
 * when they pass. Nothing is public while it waits. POST /v1/runs/{id}/publish then answers 202 with PublishWaitingSchema, and so does a
 * second press while it waits (no second wait, no second set of checks). POST /v1/runs/{id}/publish-wait/cancel stops it.
 * The visibility read's `publish_wait`, to the owner alone and only while the debate is private: WAITING, or how the latest wait ended
 * without publishing: REFUSED (the publication check's statement, as Publish shows it), APPROVAL_REQUIRED (the end-of-debate check flagged
 * it: a member of the team must approve it first), NOT_CHECKED (the checks still could not run after the last try), CHANGED (what would
 * go public is no longer what the person pressed Publish on) or ENDED (something publishing needs no longer held: the session that
 * pressed was signed out, the debate was erased, it changed hands, the account is closing). A wait the person stopped, or one that
 * published, is not sent.
 */
export const PublishWaitSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("WAITING") }).strict(),
  z.object({ state: z.literal("REFUSED"), statement: PublicationRefusalStatementSchema }).strict(),
  z.object({ state: z.literal("APPROVAL_REQUIRED") }).strict(),
  z.object({ state: z.literal("NOT_CHECKED") }).strict(),
  z.object({ state: z.literal("CHANGED") }).strict(),
  z.object({ state: z.literal("ENDED") }).strict()
]);
export type PublishWait = z.infer<typeof PublishWaitSchema>;
/** The 202 of POST /v1/runs/{id}/publish: the press is kept, and the debate goes public by itself when its checks pass. */
export const PublishWaitingSchema = z.object({ state: z.literal("WAITING_FOR_CHECKS") }).strict();
export type PublishWaiting = z.infer<typeof PublishWaitingSchema>;
/** What POST /v1/runs/{id}/publish answers when it is not refused: published (201), or waiting for its checks (202). */
export const PublishRunResponseSchema = z.union([PublicationTransitionSchema, PublishWaitingSchema]);
/** POST /v1/runs/{id}/publish-wait/cancel: CANCELLED, or NOT_WAITING when no wait of the person's was open (it ended or published first). */
export const PublishWaitCancelledSchema = z.object({ state: z.enum(["CANCELLED", "NOT_WAITING"]) }).strict();
export type PublishWaitCancelled = z.infer<typeof PublishWaitCancelledSchema>;
/**
 * Why a Make public that the site kept ended without the debate going public: a check refused it (with the statement), the team refused it,
 * what would go public is no longer what the person agreed to, the account's safety changed since the press (a passkey removed, a password
 * reset or the account recovered, closing, or locked), the end-of-debate check removed the debate, the person deleted it, it is not one
 * that may be published any more, or the AIs that check it answered again and again and never with an answer that could be used (NOT_CHECKED).
 */
export const PublishRequestEndReasonSchema = z.enum(["REFUSED", "TEAM_REFUSED", "ANSWER_CHANGED", "PEN_NAME_CHANGED", "PASSKEY_REMOVED",
  "PASSWORD_RESET", "ACCOUNT_RECOVERED", "ACCOUNT_CLOSING", "ACCOUNT_LOCKED", "REMOVED", "DELETED", "NOT_ALLOWED", "NOT_CHECKED"]);
export type PublishRequestEndReason = z.infer<typeof PublishRequestEndReasonSchema>;
/**
 * GET /v1/runs/{id}/publish-request, to the debate's owner alone: where their latest Make public stands. The press is kept by the site and
 * carried to its end by itself (migration 0296), so this is all a page needs to say it truly, whenever it is opened.
 * NONE: nothing was asked, or the person stopped it. CHECKING: the checks run or are about to. WAITING_FOR_AIS: no AI answered;
 * `next_try_at` is the next try, null while one is running. WAITING_FOR_SITE: the site itself keeps failing; it goes on trying. NEEDS_TEAM: a check marked it, so a person on the team must read it once the
 * owner asks (POST /v1/runs/{id}/publication-review). WITH_TEAM: they asked. PUBLIC and ENDED: it is over.
 */
export const PublishRequestStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("NONE") }).strict(),
  z.object({ state: z.literal("CHECKING") }).strict(),
  z.object({ state: z.literal("WAITING_FOR_AIS"), next_try_at: z.iso.datetime({ offset: true }).nullable() }).strict(),
  z.object({ state: z.literal("WAITING_FOR_SITE") }).strict(),
  z.object({ state: z.literal("NEEDS_TEAM") }).strict(),
  z.object({ state: z.literal("WITH_TEAM") }).strict(),
  z.object({ state: z.literal("PUBLIC"), public_ref: z.uuid() }).strict(),
  z.object({ state: z.literal("ENDED"), reason: PublishRequestEndReasonSchema, statement: PublicationRefusalStatementSchema.optional(),
    /** REFUSED at once: this very text was refused before, and it was not checked again. */
    same_text: z.literal(true).optional() }).strict()
]).refine((read) => read.state !== "ENDED" || (read.reason === "REFUSED") === (read.statement !== undefined),
  { message: "a statement goes with REFUSED alone" })
  .refine((read) => read.state !== "ENDED" || read.reason === "REFUSED" || read.same_text === undefined, { message: "same_text goes with REFUSED alone" });
export type PublishRequestState = z.infer<typeof PublishRequestStateSchema>;
/**
 * GET /v1/runs/{id}/cleaned-version, to the debate's owner alone: the version of their debate that can go public, after a check refused it as it
 * is. NONE: there is none. PREPARING: the site works on it. OFFERED: it waits for their answer. ACCEPTED: they said yes, and nothing is public
 * by that alone: the press of Make public that follows is bound to this version. NOT_POSSIBLE: no version could be made.
 * `changes`: what differs, `after` null when the text is taken out; only the public page changes.
 */
export const CLEANED_VERSION_REASONS = ["PRIVATE_PERSON", "THE_PERSON_THEMSELVES", "CONTENT_RULES", "SAME_DETAIL"] as const;
const CleanedVersionOfferSchema = {
  proposal_id: z.uuid(),
  changes: z.array(z.object({ reason: z.enum(CLEANED_VERSION_REASONS), before: z.string(), after: z.string().nullable() }).strict()),
  dropped_sources: z.array(z.object({ title: z.string().nullable(), site: z.string().nullable(), link: z.string().nullable() }).strict())
};
export const CleanedVersionShownSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("NONE") }).strict(),
  z.object({ state: z.literal("PREPARING") }).strict(),
  z.object({ state: z.literal("OFFERED"), ...CleanedVersionOfferSchema }).strict(),
  z.object({ state: z.literal("ACCEPTED"), ...CleanedVersionOfferSchema }).strict(),
  z.object({ state: z.literal("NOT_POSSIBLE") }).strict()
]);
export type CleanedVersionShown = z.infer<typeof CleanedVersionShownSchema>;
/** POST /v1/runs/{id}/cleaned-version/answer: the person's answer to the version they were shown. OUT_OF_DATE: it is no longer that one. */
export const CleanedVersionAnswerPressSchema = z.object({ proposal_id: z.uuid(), answer: z.enum(["PUBLISH_THIS_VERSION", "KEEP_IT_PRIVATE"]) }).strict();
export type CleanedVersionAnswerPress = z.infer<typeof CleanedVersionAnswerPressSchema>;
export const CleanedVersionAnswerSaidSchema = z.object({ state: z.enum(["SAID", "OUT_OF_DATE"]) }).strict();
export type CleanedVersionAnswerSaid = z.infer<typeof CleanedVersionAnswerSaidSchema>;
/** Why a press of Make public was not kept, told to the debate's owner alone; anyone else reads the opaque RUN_NOT_FOUND. */
export const PUBLISH_CONFIRMATION_EXPIRED = "CONFIRMATION_EXPIRED" as const;
export const PUBLISH_ALREADY_PUBLIC = "ALREADY_PUBLIC" as const;
/** The press was for a cleaned version that is no longer the one the person said yes to. */
export const PUBLISH_VERSION_CHANGED = "CLEANED_VERSION_CHANGED" as const;
const PUBLISH_NOT_KEPT = [PUBLISH_CONFIRMATION_EXPIRED, PUBLISH_ALREADY_PUBLIC, PUBLISH_VERSION_CHANGED] as const;
export const PublishNotKeptSchema = z.object({
  error: z.enum(PUBLISH_NOT_KEPT), message: z.enum(PUBLISH_NOT_KEPT)
}).strict();
/**
 * GET /v1/runs/{id}/visibility: the publish's own two fields and, security review F2, `dig`: sent (true) only for a dig, which is never published,
 * so the page offers no Publish for it. The publish's 201 keeps the two fields alone.
 * `public_stage`: sent only to the owner, and only as KEPT_PRIVATE, for a private Free debate the publication check refused (BLOCK or UNSURE,
 * migration 0189): it stays private for good. The API sends neither stage before the check; the page shows nothing more than private without one.
 * `public_stage_reason`: beside KEPT_PRIVATE only, why, from the codes of the check's record (migration 0206); absent when they are not known.
 */
export const RunVisibilitySchema = z.object({
  state: z.enum(["PRIVATE", "PUBLISHED"]),
  public_ref: z.uuid().nullable(),
  dig: z.boolean().optional(),
  public_stage: z.enum(RUN_VISIBILITY_PUBLIC_STAGES).optional(),
  public_stage_reason: PublicRefusalReasonSchema.optional(),
  /**
   * Sent (true) only to the owner, only for their own finished debate that is private now, is not a dig and did not run on the Free plan
   * (a Free debate goes public by itself): the one debate the owner's page offers "Make public" on. Absent for every other debate and from
   * an API built before it, and then the page offers nothing. The publish route itself does not read it.
   */
  may_publish: z.boolean().optional(),
  /** Migration 0237: the owner's own private debate's publishing wait, or how the latest one ended (PublishWaitSchema). Absent: none to tell. */
  publish_wait: PublishWaitSchema.optional()
}).strict().refine((read) => read.public_stage_reason === undefined || read.public_stage === "KEPT_PRIVATE",
  { message: "a reason goes only with KEPT_PRIVATE" })
  .refine((read) => read.publish_wait === undefined || read.state === "PRIVATE", { message: "a publishing wait is told only of a private debate" });
export type RunVisibility = z.infer<typeof RunVisibilitySchema>;

/**
 * A public debate's language on the public list (design of 11 Dec 2026): a language's first subtag, two or three lowercase letters
 * (`ro`, `pt`, `fil`), or `und` for a debate whose language could not be told.
 */
export const PublicDebateLanguageSchema = z.string().regex(/^[a-z]{2,3}$/u);
/** The languages the public list is asked for at once: one to twelve, the reader's own and the ones they added, each once. */
export const PublicDebateLanguagesSchema = z.array(PublicDebateLanguageSchema).min(1).max(12)
  .refine((codes) => new Set(codes).size === codes.length, { message: "each language once" });

export const PublicDebateSummarySchema = z.object({
  public_ref: z.uuid(),
  author_pseudonym: z.string().trim().min(1),
  question: z.string().trim().min(1),
  published_at: z.iso.datetime(),
  models: z.array(z.string().trim().min(1)).optional(),
  verdict: VerdictStateSchema.nullable(),
  confidence_band: z.string().trim().min(1).nullable(),
  // Engine money rule, Task M6 (spec §14.4.4): a components-only snapshot's
  // floor label (`PublicDebate.floor.verdict_state`), so the public library row
  // shows the label the page shows instead of "verdict unavailable". Absent
  // for every other snapshot; the floor's position and cause never ride here.
  floor_verdict: VerdictStateSchema.optional(),
  // Upvotes (spec 2026-11-26): how many accounts upvote this debate now. A number only, never who.
  // Optional: an API from before the upvotes sends none (additive only), and the row then shows no vote box.
  vote_count: z.number().int().nonnegative().optional(),
  // The row's "how sure" mix (design frame LibraryPublic; owner, 30 Nov 2026): how many published points carry each trust word
  // and how many were not checked, counted by the page's own rule (web.ts publicTrustCounts), so the row and its page agree.
  // Counts only, never a point, a score or a model. Absent for a debate published without its tree, and from an earlier API.
  trust_counts: PublicTrustCountsSchema.optional(),
  // The row's totals line (what went into the answer, the digs the page shows counted in), the very totals the page shows under its
  // question (`PublicDebate.calls.totals`), so the row and its page say the same line. Absent when the page has none, and from an
  // earlier API: the row then shows no line.
  totals: RunTotalsSchema.optional(),
  // The debate's language (design of 11 Dec 2026, the Debates library's languages): the one saved with the debate when it was made
  // (core.run.argument_language_tag), its first part, `und` when no language could be told. Sent only on a list asked by language.
  language: PublicDebateLanguageSchema.optional(),
  // The answer the page shows now was rewritten by a dig of one company (`PublicDebate.main_answer_update.one_company`, from the page
  // just read): the row caps its label and answer word as the page does. Optional: absent otherwise, and from an earlier API.
  main_answer_one_company: z.literal(true).optional(),
  // The debate itself ran on the AIs of one company (the page's own `PublicDebate.one_company`, from the same receipt), whoever wrote the
  // answer shown now: the row then says no "sure" made from the count of its points. Last and optional: absent otherwise, and from an
  // earlier API.
  one_company: z.literal(true).optional(),
  // No AI could check the answer the page shows now (the page's own `PublicDebate.answer_unchecked`): the row's label is capped and nothing
  // on it says how sure the answer is. Last and optional: absent otherwise, and from an earlier API.
  answer_unchecked: z.literal(true).optional()
}).strict();
export type PublicDebateSummary = z.infer<typeof PublicDebateSummarySchema>;

export const PublicDebateListSchema = z.object({
  items: z.array(PublicDebateSummarySchema),
  total: z.number().int().nonnegative(),
  // On a list asked by language: every language that has public debates now, with how many, most first. Absent otherwise.
  languages: z.array(z.object({
    code: PublicDebateLanguageSchema,
    total: z.number().int().positive()
  }).strict()).optional()
}).strict();
export type PublicDebateList = z.infer<typeof PublicDebateListSchema>;

export const DeploymentSchema = z.object({
  register: z.object({
    register_version: z.number().int().positive(),
    rows: z.array(z.object({
      row_key: z.string().trim().min(1),
      value: z.unknown(),
      source_ref: z.string().trim().min(1)
    }).strict())
  }).strict(),
  scorecards: z.array(z.object({
    model_id: z.string().trim().min(1),
    model_version: z.string().trim().min(1),
    provider: z.string().trim().min(1),
    task_class: z.string().trim().min(1),
    metric: z.string().trim().min(1),
    value: z.number().finite().nullable(),
    basis: z.enum(["MEASURED_OUTCOME", "MEASURED_PROCESS", "EXTERNAL_BENCHMARK", "NONE"]),
    derivation_hash: z.string().regex(/^[a-f0-9]{64}$/i),
    source_ref: z.string().trim().min(1),
    as_of: z.iso.datetime()
  }).strict()),
  model_ledger: z.array(z.object({
    task_class: z.string().trim().min(1),
    model_id: z.string().trim().min(1),
    model_version: z.string().trim().min(1),
    provider: z.string().trim().min(1),
    routing_decision_ref: z.string().trim().min(1)
  }).strict()),
  fleet: z.discriminatedUnion("state", [
    z.object({ state: z.literal("UNAVAILABLE"), reason: z.literal("NO_TYPED_FLEET_SOURCE") }).strict(),
    z.object({ state: z.literal("AVAILABLE"), workers: z.array(z.object({
      worker_ref: z.string().trim().min(1), status: z.enum(["ONLINE", "OFFLINE"]), source_ref: z.string().trim().min(1)
    }).strict()) }).strict()
  ])
}).strict();
export type Deployment = z.infer<typeof DeploymentSchema>;

export const LabeledNumberSchema = z.object({
  value: z.number().finite(),
  kind: z.string().min(1),
  source: z.string().min(1),
  producer: z.string().min(1),
  provenance_ref: z.string().min(1),
  replay_handle: z.string().min(1)
}).strict();

// S5-2 (goal 119-128): the WITHHELD slot existed solely to carry the repealed
// second operator's conjunct-withholding reason. With `accumulate` pinned as THE
// operator nothing can produce it, so the slot is repealed together with its
// branch rather than left as an unreachable status a later writer could revive.
export const NumberSlotSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("PRESENT"), number: LabeledNumberSchema }).strict(),
  z.object({ status: z.literal("EVICTED"), mark: z.literal("MISSING-NUMBER") }).strict()
]);

export const ComposedSegmentSchema = z.object({
  segment_id: z.string().trim().min(1),
  text: z.string().trim().min(1),
  load_bearing: z.boolean(),
  served_number_refs: z.array(z.string().trim().min(1))
}).strict();

export const BandCeilingSchema = z.object({
  label: z.string().trim().min(1),
  basis: z.object({
    LOOKED_UP: z.number().int().nonnegative(),
    RAN: z.number().int().nonnegative(),
    REASONING: z.number().int().nonnegative()
  }).strict(),
  register_row_key: z.string().trim().min(1),
  register_version: z.number().int().positive(),
  source_ref: z.string().trim().min(1),
  lift_path: z.string().trim().min(1)
}).strict();

export const ShadowSuppressionSchema = z.object({
  gate: z.enum(["EVIDENCE_GATE", "VALUE_OVERLAY"]),
  subject_ref: z.string().trim().min(1),
  would_have_suppressed: z.unknown(),
  unlock_condition: z.string().trim().min(1)
}).strict();

export const ValueHingeProjectionSchema = z.object({
  value_hinge_ref: z.string().min(1),
  left_option_ref: z.string().min(1),
  right_option_ref: z.string().min(1),
  criterion_refs: z.array(z.string().min(1)),
  weight_source: z.enum(["owner_elicited", "org_policy", "none"]),
  weight_owner: z.string().nullable(),
  rejected_criteria: z.array(z.string().min(1))
}).strict();

export const AbstentionSchema = z.object({
  kind: AbstentionKindSchema,
  question_class: z.string().trim().min(1),
  risk_tier: RiskTierSchema,
  price: z.number().finite().gt(0).lt(1),
  register_row_key: z.string().trim().min(1),
  register_version: z.number().int().positive(),
  register_source_ref: z.string().trim().min(1),
  unlock_condition: z.string().trim().min(1),
  ledger_unknown_ref: z.string().trim().min(1)
}).strict();

/** The answer list row's limits: the longest public path reference a dig's row names (`dig_public_place`). */
export const ANSWER_ROW_LIMITS = Object.freeze({ publicPlaceMaxChars: 160 });

/**
 * V4 start step, Task 79c (owner answer Q33 A, 5 Nov 2026): "Your maps" shows a dig made on someone else's public page as a card of
 * its own, "Dig: {its pick}" (dig-f30's words), the one case of a dig card of its own. A row of GET /v1/answers (served or still open)
 * says whether it is one (`dug_on_public`) and, for one, its first pick's words (`dig_pick`, the person's own as they sent it; absent
 * when the dig had no pick or the words cannot be read), and the public page it shows on (`dig_public_ref`) with the path it was made on
 * (`dig_public_place`) while the dig is on that page, so its card opens that page at the dig. All optional and last: a row without them
 * is today's, and a dig of the person's own debate, public or not, says false (it sits under its own question).
 */
function publicDigRowMembers() {
  return {
    dug_on_public: z.boolean().optional(),
    dig_pick: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.pickTextMaxChars).optional(),
    // Where such a dig shows: the public page it was made on (its `public_ref`), and the path of that page it was made on (the page's
    // own position reference, as its address names a path), so the row opens the public page at the dig. Absent while the dig is not on
    // that page, and when not known.
    dig_public_ref: z.uuid().optional(),
    dig_public_place: z.string().trim().min(1).max(ANSWER_ROW_LIMITS.publicPlaceMaxChars).optional()
  };
}
/**
 * Migration 0265: a row of GET /v1/answers whose run is a dig kept on the person's private copy of a public debate (or reserved for one)
 * names that public debate (`private_copy_of`, its `public_ref`). Such a dig is part of the copy, never a debate of its own: the list
 * draws it with the copy. Absent on every other row, while the site offers no private copies, and when it could not be read. Last.
 */
function privateCopyRowMembers() {
  return { private_copy_of: z.uuid().optional() };
}
function publicDigRowCheck(row: Readonly<{ dug_on_public?: boolean | undefined; dig_pick?: string | undefined; dig_public_ref?: string | undefined;
  dig_public_place?: string | undefined }>, context: z.RefinementCtx): void {
  for (const member of ["dig_pick", "dig_public_ref", "dig_public_place"] as const) {
    if (row[member] !== undefined && row.dug_on_public !== true) {
      context.addIssue({ code: "custom", path: [member], message: "only a dig made on someone else's public page names its pick and its page" });
    }
  }
  if (row.dig_public_place !== undefined && row.dig_public_ref === undefined) {
    context.addIssue({ code: "custom", path: ["dig_public_place"], message: "a dig's place is on its page" });
  }
}

export const AnswerSummarySchema = z.object({
  answer_id: z.string().min(1),
  run_ref: z.string().min(1),
  answer_version: z.number().int().positive(),
  question_line: z.string().min(1),
  verdict_state: VerdictStateSchema.nullable(),
  abstention: AbstentionSchema.nullable(),
  serve_state: z.enum(["COMPOSED", "RECOMPOSED_ONCE", "COMPONENTS_ONLY"]),
  staleness_state: StalenessStateSchema,
  builds_on_previous: z.boolean(),
  created_at_sequence: z.number().int().positive(),
  synthesis_flag: SynthesisFlagSchema.nullable().optional(),
  synthesis_check: SynthesisCheckHoldSchema.optional(),
  publication_review: PublicationReviewSummarySchema.nullable().optional(),
  // DL3-F2: the library row states the model lineage that made it, exactly as
  // PublicDebateSummarySchema.models does for a published debate. The index
  // query already reads every answer projection it summarises, so this costs
  // nothing there and removes the home page's per-row full answer read.
  // Optional, never invented: a row with no recorded maker lineage says so by
  // omission rather than by an empty claim about what ran.
  models: z.array(z.string().trim().min(1)).optional(),
  // Migration 0237, the owner's own list only: WAITING while a Publish of this debate waits for its checks, NOT_PUBLISHED when the
  // latest one ended without publishing and the owner has not opened the debate's page since (that page says why). Absent otherwise.
  // Before the dig members, which end the row.
  publish_wait: z.enum(["WAITING", "NOT_PUBLISHED", "YOUR_ANSWER"]).optional(),
  // V4 start step, Task 79c (owner answer Q33 A, 5 Nov), last: whether this is a dig made on someone else's public page, and its pick.
  ...publicDigRowMembers(),
  // The run this one was dug from, as its investigation keeps it (null: a first debate in an investigation); absent when the run is in
  // no investigation, was dug from a run that is not the reader's own, or the list could not read it.
  dug_from: z.uuid().nullable().optional(),
  // On a dig: whether its first place is a path's, read from the dig's own record whoever's run it was dug from, so a dig written off
  // English is named by its pick, never by the path's line (the account's dig link says the same, read one run at a time). Absent when
  // not known.
  dig_path_first: z.boolean().optional(),
  // On a dig: its investigation's first debate, where a list hangs it when the debate it was dug from is not on the list's page; only when
  // that debate is the reader's own.
  dig_root: z.uuid().optional(),
  // The debate's totals line, as its own page counts it (RunCalls.totals): the debate and every dig below it. Absent on a dig's row, and
  // when the list could not count it: the card then shows no line.
  totals: RunTotalsSchema.optional(),
  ...privateCopyRowMembers()
}).strict().superRefine(publicDigRowCheck);
export const OpenRunSummarySchema = z.object({
  run_ref: z.string().min(1),
  question_line: z.string().trim().min(1),
  state: z.enum(["QUEUED", "WAITING", "CLAIMED", "RUNNING", "HOLDING", "SETTLED", "FAILED"]),
  terminal_reason: z.string().trim().min(1).nullable(),
  created_at_sequence: z.number().int().positive(),
  // V4 start step, Task 79c, last: the same two members on a run still open (a dig on a public page that is still running).
  ...publicDigRowMembers(),
  // The run this one was dug from and whether its first place is a path's, as on a served row; a run still open has no totals line.
  dug_from: z.uuid().nullable().optional(),
  dig_path_first: z.boolean().optional(),
  dig_root: z.uuid().optional(),
  ...privateCopyRowMembers()
}).strict().superRefine((run, context) => {
  if ((run.state === "FAILED") !== (run.terminal_reason !== null)) {
    context.addIssue({
      code: "custom",
      message: "FAILED requires a terminal reason and non-failed runs forbid one"
    });
  }
  publicDigRowCheck(run, context);
});
export const AnswerIndexSchema = z.object({
  items: z.array(AnswerSummarySchema),
  open_runs: z.array(OpenRunSummarySchema),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  total: z.number().int().nonnegative()
}).strict();
export type AnswerIndex = z.infer<typeof AnswerIndexSchema>;

export const NodeReviewSchema = z.object({
  outcome: z.enum(["agree", "dispute", "cannot-assess"]),
  reasons: z.array(z.string().trim().min(1)).min(1),
  provenance_ref: z.string().min(1),
  reviewer_lineage: MakerLineageSchema
}).strict();
export type NodeReview = z.infer<typeof NodeReviewSchema>;

export const NodeSchema = z.object({
  node_id: z.string().min(1),
  claim: z.string().min(1),
  way_of_knowing: WayOfKnowingSchema,
  base_score: LabeledNumberSchema,
  final_strength: LabeledNumberSchema.nullable(),
  provenance_ref: z.string().min(1),
  maker_lineage: MakerLineageSchema.nullable(),
  review: NodeReviewSchema.nullable(),
  locator: z.string().nullable(),
  stranger_restatement: z.object({ check_status: CheckStatusSchema }).strict(),
  defeater_refs: z.array(z.string().min(1)),
  defeater_exhaustion_marked: z.boolean(),
  disagreement: z.record(z.string(), z.unknown()).nullable(),
  condition_marks: z.array(ConditionMarkSchema),
  abstention: AbstentionSchema.nullable(),
  staleness_state: StalenessStateSchema,
  relevant_as_of: z.iso.datetime(),
  // Plan 2026-10-30 W1-6: the checked extracts the point rests on, as people see them (WebSourceSchema, ./web.ts), and
  // the server's flag that its locator is one of them. Both optional: a point without the flag is never "Sure" (Q17).
  sources: z.array(WebSourceSchema).max(WEB_CONTRACT_LIMITS.sourcesPerPointMax).optional(),
  looked_up_checked: z.boolean().optional()
}).strict();
export type Node = z.infer<typeof NodeSchema>;

export const PublicNodeReviewSchema = NodeReviewSchema.extend({
  reviewer_lineage: PublicMakerLineageSchema
});
export type PublicNodeReview = z.infer<typeof PublicNodeReviewSchema>;

export const PublicNodeSchema = NodeSchema.omit({ disagreement: true }).extend({
  disagreement: z.null(),
  maker_lineage: PublicMakerLineageSchema.nullable(),
  review: PublicNodeReviewSchema.nullable()
});
export type PublicNode = z.infer<typeof PublicNodeSchema>;

export const EdgeSchema = z.object({
  edge_id: z.string().min(1),
  from_node_ref: z.string().min(1),
  target_kind: z.enum(["NODE", "EDGE"]),
  target_ref: z.string().min(1),
  relation: z.enum(["support", "attack", "defeat", "shared-crux"]),
  strength: z.discriminatedUnion("status", [
    z.object({ status: z.literal("PRESENT"), number: LabeledNumberSchema }).strict(),
    z.object({ status: z.literal("UNKNOWN"), reason: z.literal("NO_JUDGEMENT_OR_MAGNITUDE") }).strict()
  ]),
  provenance_ref: z.string().min(1),
  placeholder: z.boolean()
}).strict();
export type Edge = z.infer<typeof EdgeSchema>;

/**
 * T6 / S4-2 / J14 (+ ADDENDUM) — the typed condition-mark record, extracted so
 * the contract layer's own rules can be probed directly rather than only
 * through a whole `Answer`.
 *
 * DR-139(4): each record names its subject (an OWED-CHECK-UNEXECUTED record
 * names the battery row whose owed check has no recorded execution at
 * terminal).
 */
export const ConditionMarkRecordSchema = z.object({
  mark: ConditionMarkSchema,
  scope: z.enum(["answer", "node"]),
  subject_ref: z.string().min(1),
  reason: z.string().min(1),
  lift_path: z.string().nullable(),
  // T10 / codex r1 B3 / J17: the READ vocabulary is the rule HISTORY, not the
  // live rule alone. Answers sealed before migration 0055 carry the retired
  // DR-161 value and 0055 preserves those rows rather than relabelling them, so
  // a contract accepting only the live rule turned every pre-0055 multi-maker
  // answer into a schema failure on both answer routes. Widening breaks no
  // consumer: nothing switches or compares on this field.
  served_root_rule: z.enum(SERVED_ROOT_RULE_HISTORY).nullable(),
  call_site_key: z.string().min(1).nullable().default(null),
  planned_leg_count: z.number().int().nonnegative().nullable().default(null),
  terminal_transport_outcome: z.enum(["TIMED_OUT", "FAILED"]).nullable().default(null),
  // T6 / S4-2 / J14: the second route into class H/D. A review that came back
  // `cannot-assess` reached its reviewer, so it has no transport outcome; the
  // reason it leaves the node unjudged is the outcome itself.
  review_outcome: z.enum(["cannot-assess"]).nullable().default(null),
  hidden_strength: z.number().min(0).max(1).nullable().default(null),
  hidden_score_threshold: z.number().min(0).max(1).nullable().default(null),
  hidden_score_threshold_source_ref: z.string().min(1).nullable().default(null),
  excluded_from_served_number: z.boolean().nullable().default(null),
  judged_basis_count: z.number().int().positive().nullable().default(null),
  affected_node_ids: z.array(z.string().min(1)).default([])
}).strict().superRefine((record, context) => {
  // T6/J14: EXACTLY ONE reason. A transport outcome (the review never landed)
  // or a review outcome (it landed and could not judge) — never both, never
  // neither. Stated as an XOR so the transport route keeps the requirement it
  // has always had instead of the second route weakening it into optional.
  const namesOneUnjudgedReason = (record.terminal_transport_outcome === null)
    !== (record.review_outcome === null);
  if (record.mark === "HIDDEN-UNJUDGEABLE" && (
    record.call_site_key === null || !namesOneUnjudgedReason
    || record.excluded_from_served_number !== true || record.affected_node_ids.length === 0
  )) context.addIssue({ code: "custom", message: "Class H requires a call site, exactly one unjudged reason, and affected hidden nodes" });
  if (record.mark === "HIDDEN-LOW-SCORE" && (
    record.hidden_strength === null || record.hidden_score_threshold === null
    || record.hidden_score_threshold_source_ref === null
    || record.excluded_from_served_number !== false || record.affected_node_ids.length === 0
  )) context.addIssue({ code: "custom", message: "Class L requires threshold provenance, presentation-only status, and affected hidden nodes" });
  if (record.mark === "DERIVED-STANDING-UNREVIEWED" && (
    record.call_site_key === null || !namesOneUnjudgedReason
    || record.excluded_from_served_number !== false
    || record.judged_basis_count === null || record.affected_node_ids.length === 0
  )) context.addIssue({ code: "custom", message: "Class D requires unjudged-review provenance and a positive judged basis" });
  // Engine 2 (R2a; spec §4.2a rule 3): the read side of serve's UNASSESSED_CONDITION_MARK_RECORD_INVALID. A point kept
  // at a reduced weight names its landed cannot-assess review and nothing else: no transport outcome, no call site, no
  // served-number exclusion and no judged basis count (it is neither class H nor D).
  if (record.mark === "UNASSESSED-AT-REDUCED-WEIGHT" && (
    record.review_outcome !== "cannot-assess" || record.terminal_transport_outcome !== null || record.call_site_key !== null
    || record.excluded_from_served_number !== null || record.judged_basis_count !== null
  )) context.addIssue({ code: "custom", message: "A reduced-weight record names its cannot-assess review and nothing else" });
  if (record.mark === "UNAUTHORED-BRANCH-HALTED" && (
    record.call_site_key === null || record.planned_leg_count === null
    || record.terminal_transport_outcome === null || record.affected_node_ids.length === 0
  )) context.addIssue({ code: "custom", message: "Class N requires halted-call provenance and a surviving parent" });
});

export const PublicDebateSchema = z.object({
  public_ref: z.uuid(),
  author_pseudonym: z.string().trim().min(1),
  question: z.string().trim().min(1),
  published_at: z.iso.datetime(),
  answer: z.object({
    terminal: z.enum(["SERVED", "DOWNGRADED", "COMPONENTS_ONLY"]),
    verdict: VerdictStateSchema.nullable(),
    verdict_available: z.boolean(),
    confidence_band: z.string().trim().min(1).nullable(),
    summary_segments: z.array(z.object({ text: z.string().min(1) }).strict()),
    badges: z.array(z.string()),
    residual_objections: z.array(z.string()),
    reversal_point: z.string().min(1),
    as_of: z.iso.datetime(),
    nodes: z.array(PublicNodeSchema).optional(),
    edges: z.array(EdgeSchema).optional(),
    tree_included: z.boolean().optional()
  }).strict(),
  // Verdict story (spec 2026-09-26 §10): copied at publish time when the story
  // is READY or READY_WITH_RESERVATION. Optional, so every snapshot published
  // before it still parses.
  story_short: PublicStoryShortSchema.optional(),
  // The question's language tag (spec §14.3), copied at publish time from the
  // run: the public page shows the short story's fixed text in it. Not private
  // (low-entropy operational metadata dev keeps even after erasure); optional,
  // so every snapshot published before it still parses.
  language: StoryLanguageTagSchema.optional(),
  // Engine money rule, Task M5 (spec §14.4.4): the floor of a components-only
  // answer, copied at publish time from the owner's record: the label the
  // engine derived and the published position it rests on, whose own
  // statement the public page shows. No reason code, no model: optional, so
  // every snapshot published before it still parses.
  floor: AnswerFloorSchema.optional(),
  // Debate shape P2c (spec 2026-10-12 §3.3 step 8): the map view copied at publish time,
  // so the public page can list what was raised but not debated and title each position.
  // Optional: every snapshot published before it still parses.
  map_view: DebateMapViewSchema.optional(),
  // Decision 13 of 31 Oct: what contributions changed since this snapshot (the snapshot itself never changes; these are read from
  // 0137's sealed updates at each read). Optional: every snapshot published before them parses, and the API adds them, never the seal.
  contributions: z.array(PublicContributionSchema).max(WEB_CONTRACT_LIMITS.publicContributionsMax).optional(),
  main_answer_update: PublicMainAnswerSchema.optional(),
  // Decision 13: the first author's account is gone: `author_pseudonym` then reads "a contributor" and the page says it in its own language.
  author_name_gone: z.literal(true).optional(),
  /** Decision 33: part of this debate was changed after a review. Plainly marked; no reason is ever given. */
  changed_after_review: z.literal(true).optional(),
  // Decisions 13 and 16: every report anyone wrote on it, oldest first; the newest is current, the earlier ones stay readable.
  reports: z.array(PublicReportVersionSchema).max(WEB_CONTRACT_LIMITS.publicReportsMax).optional(),
  // V4 start step, Task 16: a public path debate's paths (publicBranchesOf); absent on every R22 debate.
  branches: PublicBranchesSchema.optional(),
  // V4 start step, Task 75d (owner's second-round answers): the reading level the debate was asked at, copied at publish time from
  // the run (as `language` is), so the public page shows it at that level and a dig made there is kept at it. Last and optional:
  // every snapshot published before it parses, and a page reads one without it as Plain words.
  reading_level: ReadingLevelSchema.optional(),
  // Each path's AI calls, counted when the owner published (./run-calls.ts): counts only. Last and optional: every snapshot
  // published before it parses, and a page shows no calls line for one without it.
  calls: PublicRunCallsSchema.optional(),
  // Details were taken out before it was published (migration 0301): added at each read, never in the sealed copy.
  details_taken_out: z.literal(true).optional(),
  // True when only AIs from one company took part in this debate, so no AI from another company checked it. Added by the API at
  // each read from the debate's first run's receipt, never sealed in the snapshot, so every snapshot keeps its bytes. Absent: AIs
  // from several companies, as on every debate published so far.
  one_company: z.literal(true).optional(),
  // Only beside `one_company`, and read as it is: an AI of another company has checked something in the debate (./web.ts).
  other_company_checked: OtherCompanyCheckedSchema.optional(),
  // Only on GET /v1/public/debates/{id}, for a page that says it reads them (./web.ts, "Cards under the main question").
  ...PublicCardsFields,
  // The newest report was asked for before a change that reached the page since: the report no longer covers the whole debate. Worked
  // out by the API at each read from the times of the page's copies, never sealed in the snapshot. Absent: no report, or none older.
  report_older: z.literal(true).optional(),
  // Upvotes on the page itself (design frames PublicDebate and PublicDebateSignedIn; owner, 30 Nov 2026): how many accounts
  // upvote this debate now, a number only, never who. Never in the sealed snapshot: GET /v1/public/debates/{id} adds it at each
  // read, from its own count read apart from the page's, and leaves it out when that read fails (the page then shows no count).
  vote_count: z.number().int().nonnegative().optional(),
  // What the digs gave back, worked out by the API at each read from the page's copies, never sealed in the snapshot (./dig-result.ts):
  // the cards under the main question a dig took, each with its path and result word, and what would change the answer now (the narrower
  // points the digs left open, then the cards no dig took). The first answer's "what would change it" is never rewritten. Absent: no dig
  // gave back anything yet, and the page reads as before.
  dug_cards: DugCardsSchema.optional(),
  open_now: OpenNowSchema.optional(),
  // The end game (./end-game.ts): the thing the person asked for, as the answer, of the version whose text the page shows; as corrected once
  // staff corrected that text. Merged in at each read from the pieces beside the page's copies (0281), never stored in one.
  end_game: z.union([EndGameSchema, CorrectedEndGameSchema]).optional(),
  // Right after it: the page has no end game to say it, and still says that the answer is no professional advice. Worked out at each read,
  // never stored in a copy, and never beside `end_game`, whose own `harm` says it.
  advice_line: z.literal(true).optional(),
  // No AI could check the answer the page shows now (the `unchecked` mark of that version's end game), whether or not the page may still
  // serve that end game: the page says so, and never how sure the answer is. Worked out at each read, never stored in a copy.
  answer_unchecked: z.literal(true).optional()
}).strict();
export type PublicDebate = z.infer<typeof PublicDebateSchema>;
/**
 * The public debate as its page's read answers (GET /v1/public/debates/{id}): the same, whose answer's open points may each say where a dig on them
 * starts (./end-game.ts `PageEndGameSchema`). Of the read alone: a copy that is stored is a `PublicDebateSchema`, which refuses it.
 */
export const PublicDebatePageSchema = PublicDebateSchema.extend({ end_game: z.union([PageEndGameSchema, CorrectedEndGameSchema]).optional() }).strict();
export type PublicDebatePage = z.infer<typeof PublicDebatePageSchema>;

/**
 * The person's copy read as a debate (GET /v1/account/private-copies/{id}/debate): the copy's own facts (`private_copy`: it is their private
 * copy, its moment and state), and the debate in the public debate's own read shape as the copy has it.
 */
export const PrivateCopyDebateSchema = z.object({
  private_copy: OwnPrivateCopySchema,
  debate: PublicDebatePageSchema,
  /**
   * The references (`PublicContribution.update_ref`) of the contributions on this debate that are the person's own private digs' rows (their
   * rewrites and the paths above that changed), so the page names them as theirs. Absent: none, or a server from before.
   */
  own_refs: z.array(z.uuid()).max(WEB_CONTRACT_LIMITS.publicContributionsMax).optional()
}).strict();
export type PrivateCopyDebate = z.infer<typeof PrivateCopyDebateSchema>;

/**
 * A21 — WHICH MODELS WERE CHOSEN FOR EACH DEBATE JOB, projected from the run's
 * pinned role assignment (core.run_role_assignment); absent when the run pinned
 * none (no scorecard was in force) OR its pin could not be read (A21.1 fix
 * round 1: omitted whole and reported to the operator as
 * ANSWER_MODEL_ASSIGNMENT_INVALID), so an absent field never proves which of
 * the two happened. Owner decisions O1/O3: the honesty drawer
 * shows visitors only the model names per job and never the step-down; this
 * full detail is for the JSON export and audit. Engine identifiers only —
 * makers, model ids, thinking levels — never a provider route, a candidate id,
 * a price or a prompt.
 */
const AnswerModelSeatSchema = z.object({
  maker: z.string().min(1),
  model_id: z.string().min(1),
  thinking_level: z.string().min(1)
}).strict();

export const AnswerModelAssignmentSchema = z.object({
  strength: ModelStrengthSchema,
  stepped_down: z.boolean(),
  scorecard_version: z.number().int().positive().nullable(),
  roles: z.array(z.object({
    role: z.enum(DEBATE_ROLES),
    seats: z.array(z.object({
      seat_index: z.number().int().nonnegative(),
      source: z.enum(["SCORECARD", "FALLBACK"]),
      main: AnswerModelSeatSchema,
      runner_up: AnswerModelSeatSchema.nullable(),
      runner_up_share: z.number().min(0).max(1)
    }).strict())
  }).strict())
}).strict();
export type AnswerModelAssignment = z.infer<typeof AnswerModelAssignmentSchema>;

/**
 * R2 (spec §4.4, INTERFACE §9.8): how the comparing judges' choices fell, for the owner's honesty panel. Read when the
 * answer is read (`judgesComparisonOf`, @debateai/serve), from the stored votes and the answer's own nodes; absent on
 * every engine-1 answer. Each answer is a position of the debate, named by its root node; `honest_score` is its
 * latest final strength (a review catch-up refreshes it), shown as a bar, never printed; `judges_chose` counts the
 * counted choices that picked it. No letters: they exist only in the judges' material.
 *
 * Ruling W1 (R2b whole-branch review I1): `same_answer_as` names the other answers the judges' count treated as the
 * same answer as this one (its group, ruling R2b-B2.1; empty when none). The count decides on a group's combined
 * choices, so the panel shows a group together with one combined count. The list is in the count's order: groups by
 * their combined counted choices, the served answer's group first, a group's answers side by side.
 */
export const JudgesComparisonSchema = z.object({
  judges_seated: z.number().int().min(1).max(5),
  judges_counted: z.number().int().min(0),
  answers: z.array(z.object({
    root_node_id: z.string().min(1),
    honest_score: z.number().min(0).max(1).nullable(),
    judges_chose: z.number().int().min(0),
    same_answer_as: z.array(z.string().min(1))
  }).strict()).min(1)
}).strict().superRefine((comparison, context) => {
  if (comparison.judges_counted > comparison.judges_seated) {
    context.addIssue({ code: "custom", message: "judges_counted cannot exceed judges_seated" });
  }
  if (comparison.answers.reduce((sum, entry) => sum + entry.judges_chose, 0) > comparison.judges_counted) {
    context.addIssue({ code: "custom", message: "the answers' choices cannot exceed judges_counted" });
  }
  // A group is named from each of its answers: another listed answer, never itself, and both ways.
  const sameOf = new Map(comparison.answers.map((entry) => [entry.root_node_id, entry.same_answer_as] as const));
  for (const entry of comparison.answers) {
    if (entry.same_answer_as.some((other) => other === entry.root_node_id
      || !(sameOf.get(other) ?? []).includes(entry.root_node_id))) {
      context.addIssue({ code: "custom", message: "same_answer_as must name other listed answers, each naming this one back" });
    }
  }
});
export type JudgesComparison = z.infer<typeof JudgesComparisonSchema>;

export const AnswerSchema = z.object({
  answer_id: z.string().min(1),
  answer_version: z.number().int().positive(),
  run_ref: z.string().min(1),
  question_line: z.string().min(1),
  terminal: z.enum(["SERVED", "DOWNGRADED", "BLOCKED", "COMPONENTS_ONLY"]),
  verdict_state: VerdictStateSchema.nullable(),
  verdict_unavailable: z.object({ reason_ref: z.string().trim().min(1) }).strict().nullable(),
  confidence_band: z.string().min(1).nullable(),
  band_ceiling: BandCeilingSchema.nullable(),
  answer_form: z.unknown().nullable(),
  serve_state: z.enum(["COMPOSED", "RECOMPOSED_ONCE", "COMPONENTS_ONLY"]),
  composed_text: z.array(ComposedSegmentSchema),
  number_slots: z.array(NumberSlotSchema),
  abstention: AbstentionSchema.nullable(),
  shadow_suppressions: z.array(ShadowSuppressionSchema),
  nodes: z.array(NodeSchema),
  edges: z.array(EdgeSchema),
  badges: z.array(z.string()),
  residual_objections: z.array(z.string()),
  value_hinges: z.array(ValueHingeProjectionSchema),
  condition_marks: z.array(ConditionMarkSchema),
  // DR-139(4): typed loud condition-mark records on the served answer —
  // each names its subject (an OWED-CHECK-UNEXECUTED record names the battery
  // row whose owed check has no recorded execution at terminal).
  condition_mark_records: z.array(ConditionMarkRecordSchema),
  reversal_point: z.string().min(1),
  builds_on_previous: z.object({
    value: z.boolean(),
    answer_ref: z.string().min(1).nullable()
  }).strict(),
  memory_disclosure: z.object({
    matched: z.boolean(),
    memory_link_id: z.string().nullable(),
    tier: z.enum(["EXACT_QUESTION", "SAME_BINDING", "PARTIAL_BINDING", "TERM_OVERLAP"]).nullable(),
    relation: z.enum(["REPEATS", "REFINES", "CONTRADICTS_PRIOR", "RELATED_ONLY"]).nullable(),
    decided_by: z.string().nullable(),
    prior: z.object({
      run_id: z.string(), answer_id: z.string(), answer_version: z.number().int().positive(),
      question_line: z.string(), answered_at: z.iso.datetime(), verdict: z.string().nullable(),
      confidence_band: z.string().nullable(), staleness_state: z.string()
    }).strict().nullable(),
    agreed_fields: z.array(z.string()),
    disagreed_fields: z.array(z.string()),
    not_compared_fields: z.array(z.string()),
    pulls: z.array(z.object({
      artifactId: z.string(), version: z.number().int().positive(), contentHash: z.string().regex(/^[a-f0-9]{64}$/i),
      asOf: z.iso.datetime(), stalenessStateAtPull: z.string(), askerScope: z.string(), registerRowKey: z.string(),
      registerVersion: z.number().int().positive(), registerSourceRef: z.string()
    }).strict()),
    candidates_not_linked: z.array(z.object({
      prior_run_id: z.string(), tier: z.enum(["EXACT_QUESTION", "SAME_BINDING", "PARTIAL_BINDING", "TERM_OVERLAP"])
    }).strict()),
    unlink: z.object({ available: z.boolean(), memory_link_id: z.string().nullable() }).strict()
  }).strict().nullable(),
  risk_tier: RiskTierSchema,
  tier_source: TierSourceSchema,
  tier_provenance_ref: z.string().trim().min(1),
  cost_envelope: z.object({
    basis: z.record(z.string(), z.unknown()),
    state: z.enum(["WITHIN", "ENRICHMENT_SKIPPED", "EXHAUSTED"]),
    consumed_model_attempts: z.number().int().nonnegative(),
    protected_core: z.literal("NEVER_SKIPPABLE")
  }).strict(),
  composition_budget_tier: CompositionBudgetTierSchema,
  conformance_outcome: z.string().min(1),
  ledger_digest_handle: z.string().min(1),
  inspection_handle: z.string().min(1),
  as_of: z.iso.datetime(),
  staleness_state: StalenessStateSchema,
  relevant_as_of: z.iso.datetime(),
  // A21: optional, so every stored and fixture answer without it still parses.
  model_assignment: AnswerModelAssignmentSchema.optional(),
  // R2: engine 2 only (INTERFACE §9.8); optional, so every engine-1 and older answer parses unchanged.
  judges_comparison: JudgesComparisonSchema.optional(),
  // Plan 2026-10-30 W1-6: each path's web search, other pages and dig suggestions (AnswerWebSchema, ./web.ts); optional,
  // so every answer served before R22 parses unchanged.
  web: AnswerWebSchema.optional(),
  // W2-7 (dig model): each path's rewrites by digs and the "changed since" count (AnswerPathRewritesSchema, ./web.ts),
  // and, on a dig's own answer, what it dug and its rewrite (AnswerDigSchema). Optional: older answers parse unchanged.
  path_rewrites: AnswerPathRewritesSchema.optional(),
  dig: AnswerDigSchema.optional(),
  // Decisions 3, 5 and 13 of 31 Oct (./web.ts): the main answer's automatic versions, the debate's purpose lines, and how the digger's
  // contribution to a public debate stands. Optional: older answers parse unchanged.
  main_answer: AnswerMainAnswerSchema.optional(),
  // The author's own page of a debate that has a public page holds a private dig of theirs, so it stands still: what public digs wrote since is
  // not on it, and every dig started from it stays private. Absent: it follows the public page, or there is none.
  holds_private_dig: z.literal(true).optional(),
  // What would change the answer now on the person's own debate (./dig-result.ts `openNowOf`): the narrower points its digs left open,
  // then the cards under the main question no dig took; and the cards a dig took. Worked out at each read; the stored first answer is
  // never rewritten. Optional: a debate no dig gave anything back to reads as before.
  open_now: OpenNowSchema.optional(),
  dug_cards: DugCardsSchema.optional(),
  purpose_lines: PurposeLinesSchema.optional(),
  contribution: AnswerContributionSchema.optional(),
  // The end game, stage 2: which version `end_game` below is, "first" or an update's id; the page builds the place of an open point from it
  // (./end-game.ts `endGamePlaceOf`). Where there is no `end_game` there is none of this either, and none on an answer from a server before it (the
  // schema does not hold the two together). Never on a public page.
  end_game_version: z.string().regex(END_GAME_VERSION_PATTERN).optional(),
  // V4 start step, Task 16: a path debate's paths (each its own branch); absent on every R22 answer.
  branches: AnswerBranchesSchema.optional(),
  // V4 start step, Task 57a (./run-paths.ts), last: the part a carry-on debate is running once its answer is served (digs, then the
  // report); absent on every R22 answer.
  carry_on_part: z.enum(CARRY_ON_PARTS).optional(),
  // The end game (./end-game.ts): the thing the person asked for, as the answer, of the very version whose text is served; absent on every
  // answer that asked for no thing, and on a version that has none.
  end_game: EndGameSchema.optional(),
  // Right after it: this version has no end game to say it (an earlier release wrote it, it cannot be read, or the debate was too
  // wide for one), and the page still says that the answer is no professional advice. Never beside `end_game`, whose own `harm` says it.
  advice_line: z.literal(true).optional()
}).strict().superRefine((answer, context) => {
  // W1-6: the server's checked flag stands only on a looked-up point whose locator is one of its own sources.
  for (const node of answer.nodes) {
    if (node.looked_up_checked === true && (node.way_of_knowing !== "LOOKED_UP"
      || !(node.sources ?? []).some((source) => source.extract_id === node.locator))) {
      context.addIssue({ code: "custom", message: "looked_up_checked needs a looked-up point whose locator is one of its sources" });
    }
  }
  if ((answer.confidence_band === null) !== (answer.band_ceiling === null)) {
    context.addIssue({ code: "custom", message: "confidence_band and band_ceiling must be present together" });
  }
  if ((answer.verdict_state === null) === (answer.verdict_unavailable === null)) {
    context.addIssue({ code: "custom", message: "exactly one verdict projection must be present" });
  }
  if (answer.verdict_unavailable !== null && answer.confidence_band !== null) {
    context.addIssue({ code: "custom", message: "an unavailable verdict cannot carry a confidence band" });
  }
  // V4 start step, Task 57a: the carry-on part only on a path debate whose carry-on box is ticked.
  if (answer.carry_on_part !== undefined && answer.branches?.carry_on_to_report !== true) {
    context.addIssue({ code: "custom", path: ["carry_on_part"], message: "the carry-on part needs the box ticked" });
  }
});
export type Answer = z.infer<typeof AnswerSchema>;

export const InspectionSchema = z.object({
  answer_id: z.string().min(1),
  answer_version: z.number().int().positive(),
  conformance: z.object({
    outcome: z.enum(["PASS", "FAIL", "NOT_RUN"]),
    coverage_mode: z.enum(["EXHAUSTIVE", "SAMPLED", "NOT_RUN"]),
    segment_results: z.array(z.object({
      segment_id: z.string().min(1),
      state: z.enum(["JUDGED", "SAMPLED_PASSED", "NOT_SAMPLED"]),
      conforms: z.boolean()
    }).strict())
  }).strict(),
  segment_suppressions: z.array(z.object({
    segment_id: z.string().min(1),
    evicted_number_ref: z.string().min(1)
  }).strict()),
  shadow_suppressions: z.array(ShadowSuppressionSchema)
}).strict();
export type Inspection = z.infer<typeof InspectionSchema>;

export const RunEventSchema = z.object({
  event_id: z.string().min(1),
  event_type: EventTypeSchema,
  run_ref: z.string().min(1),
  subject_ref: z.string().min(1).nullable().optional(),
  at_sequence: z.number().int().positive(),
  payload: z.record(z.string(), z.unknown())
}).strict().superRefine((event, context) => {
  if (event.event_type === "honesty.investigation_gap_opened") {
    const parsed = InvestigationGapSchema.safeParse(event.payload);
    if (!parsed.success) context.addIssue({ code: "custom", message: "Investigation gap payload violates its closed projection" });
  }
});
export type RunEvent = z.infer<typeof RunEventSchema>;

export const contractInventory = Object.freeze({
  routes: Object.freeze([
    ...Object.keys(passwordResetEndpointContracts),
    ...Object.keys(mfaRecoveryEndpointContracts),
    ...Object.keys(recoveryPermitEndpointContracts),
    ...Object.keys(backupEmailEndpointContracts),
    ...staffContractInventory.routes,
    ...fundedStaffContractInventory.routes,
    // Current social account surfaces are governed and documented like every other route.
    "GET /v1/auth/providers",
    "POST /v1/auth/social/{provider}/begin",
    "GET /v1/auth/social/{provider}/callback",
    "POST /v1/auth/social/signup/status",
    "POST /v1/auth/social/login/status",
    "POST /v1/auth/social/signup/complete",
    "GET /v1/account/social-providers",
    "POST /v1/account/social/{provider}/link",
    "POST /v1/account/social/unlink",
    "POST /v1/account/social/{provider}/step-up/begin",
    "POST /v1/account/social/step-up/status",
    "POST /v1/account/social/step-up/passkey-options",
    "POST /v1/account/social/step-up/complete",
    "POST /v1/auth/register",
    "POST /v1/auth/verify-email",
    "POST /v1/auth/verify-email/password",
    "POST /v1/auth/resend-verification",
    "POST /v1/auth/recovery/start",
    "POST /v1/auth/recovery/prove",
    "POST /v1/auth/recovery/enrollment/options",
    "POST /v1/auth/recovery/enrollment/complete",
    "POST /v1/auth/recovery/enrollment/status",
    "POST /v1/auth/recovery/enrollment/complete-evidence",
    "POST /v1/auth/onboarding/status",
    "POST /v1/auth/onboarding/complete",
    "POST /v1/auth/passkeys/step-up/options",
    "POST /v1/auth/passkeys/step-up/complete",
    "POST /v1/auth/passkeys/after-sign-in",
    "POST /v1/account/email-codes/off",
    "POST /v1/account/email-codes/on",
    "GET /v1/account/help-improve",
    "POST /v1/account/help-improve/off",
    "POST /v1/account/help-improve/on",
    "GET /v1/account/new-passkeys",
    "POST /v1/account/new-passkeys/trust",
    "POST /v1/account/new-passkeys/remove",
    "POST /v1/auth/step-up/email-code/send",
    "POST /v1/auth/step-up/email-code/complete",
    "GET /v1/account/auth-methods",
    "POST /v1/account/auth-methods/remove",
    "POST /v1/account/recovery-codes/regenerate",
    "GET /v1/account/mfa-recovery",
    "POST /v1/account/mfa-recovery/cancel",

    "POST /v1/auth/mfa/totp/begin",
    "POST /v1/auth/mfa/totp/verify",
    "POST /v1/auth/mfa/recovery-codes/generate",
    "POST /v1/auth/mfa/recovery-codes/confirm",
    "POST /v1/auth/passkeys/enrollment/options",
    "POST /v1/auth/passkeys/enrollment/complete",
    "POST /v1/auth/passkeys/login/options",
    "POST /v1/auth/passkeys/login/complete",
    "POST /v1/auth/login",
    "POST /v1/auth/login/email-code/send",
    "POST /v1/auth/login/email-code/complete",
    "POST /v1/auth/logout",
    "GET /v1/auth/sessions",
    "DELETE /v1/auth/sessions/{id}",
    "DELETE /v1/auth/sessions",
    "GET /v1/auth/remembered-devices",
    "DELETE /v1/auth/remembered-devices",
    "POST /v1/auth/step-up",
    "GET /v1/auth/age-confirmation",
    "POST /v1/auth/age-confirmation",
    "GET /v1/account/sensitive-data-consent",
    "POST /v1/account/sensitive-data-consent",
    "DELETE /v1/account",
    "GET /v1/account/erasure",
    "POST /v1/account/erasure/cancel",
    "GET /v1/account/export",
    "POST /v1/account/export",
    "POST /v1/account/export/download",
    "POST /v1/account/removal-notice/take",
    // V4 account memory (owner rulings N7 and N11, migration 0131): the reading level kept in the account.
    "GET /v1/account/reading-level",
    "POST /v1/account/reading-level",
    // V4 start step, Task 39e (./saved-questions.ts): the questions not started yet: the list, the first save, a later save, Pick up
    // and Delete.
    "GET /v1/account/saved-questions",
    "POST /v1/account/saved-questions",
    "PUT /v1/account/saved-questions/{id}",
    "GET /v1/account/saved-questions/{id}",
    "DELETE /v1/account/saved-questions/{id}",
    // Undo of that Delete, while its few seconds run.
    "POST /v1/account/saved-questions/{id}/keep",
    "GET /v1/account/legal-status",
    // 0157 (DSA Art 17; D1): the person's own statements of reasons.
    "GET /v1/account/moderation-statements",
    "POST /v1/account/legal-accept",
    "GET /v1/account/profile",
    "POST /v1/account/profile/reveal",
    "POST /v1/account/profile",
    "GET /v1/account/recovery-email",
    "POST /v1/account/recovery-email",
    "POST /v1/account/recovery-email/confirm",
    "DELETE /v1/account/recovery-email",
    "GET /v1/account/email",
    "POST /v1/account/email/change",
    "POST /v1/account/email/change/resend",
    "DELETE /v1/account/email/change",
    "POST /v1/account/email/change/confirm",
    "POST /v1/account/email/change/cancel",
    "DELETE /v1/debates/{id}",
    "GET /v1/debates/{id}/deletion",
    "GET /v1/public/debates",
    "GET /v1/public/debates/{id}",
    // Addition D24: the companies the declared provider targets reach, for the "AI providers" page.
    "GET /v1/public/ai-providers",
    // The line an open page keeps (./live-line.ts): a public debate's, for a visitor, and an account's.
    "GET /v1/public/debates/{id}/live",
    "GET /v1/live",
    // Decision 13: a report on a public debate.
    "POST /v1/public/debates/{id}/report",
    "POST /v1/public/debates/{id}/flag",
    // Upvotes on public debates: cast, take back, and the signed-in person's own votes among a page's debates.
    "PUT /v1/public/debates/{id}/vote",
    "DELETE /v1/public/debates/{id}/vote",
    "GET /v1/account/public-debate-votes",
    // Whether a public debate is the signed-in person's own (its public page then shows them their owner's controls).
    "GET /v1/account/own-public-debates/{id}",
    // A private copy of a public debate, for its owner only: what they keep private on it, the copy as a debate, whether they may keep a
    // dig private, the copy's one Delete and a dig's "try again".
    "GET /v1/account/private-copies/{id}",
    "GET /v1/account/private-copies/{id}/debate",
    "GET /v1/account/private-copy-offer",
    "DELETE /v1/account/private-copies/{id}",
    "POST /v1/account/private-copies/{id}/digs/{run_id}/retry",
    // The list of the signed-in person's private copies, for "My questions".
    "GET /v1/account/private-copies",
    "GET /v1/geo/availability",
    "POST /v1/support/messages",
    "GET /v1/support/status",
    "POST /v1/asks",
    "GET /v1/asks/room",
    // Decision 29: dynamic step 2.
    "POST /v1/asks/clarify",
    // The dig brief: what a dig will try to settle, before it starts.
    "POST /v1/asks/dig-brief",
    // V4 start step, Task 30: the four calls before Start (./start-paths.ts); the lists and the merge answer as an event stream.
    // Intent first (plan 2026-12-21, Task 5): the check at Next, its own call, an event stream too.
    "POST /v1/asks/paths/check",
    "POST /v1/asks/paths/lists",
    "POST /v1/asks/paths/merge",
    "POST /v1/asks/paths/combine",
    "POST /v1/asks/paths/fit",
    "GET /v1/session",
    "GET /v1/deployment",
    // Side-by-side spec §6 (plan C5): the API's liveness and readiness probes.
    "GET /livez",
    "GET /readyz",
    "GET /v1/dev/evaluator",
    "POST /v1/dev/evaluator/consumer-selection",
    "GET /v1/answers",
    "GET /v1/answers/{id}",
    "GET /v1/answers/{id}/inspection",
    "GET /v1/answers/{id}/nodes/{nodeId}",
    "GET /v1/answers/{id}/ledger-digest",
    "GET /v1/answers/{id}/story",
    "GET /v1/answers/{id}/disclosure",
    "GET /v1/answers/{id}/map",
    "POST /v1/answers/{id}/investigations/{gapRef}",
    "POST /v1/answers/{id}/memory-link/unlink",
    "GET /v1/runs/{id}",
    "GET /v1/runs/{id}/visibility",
    // The owner's map of a public debate: the paths digs added from its cards and whether the report is older, as its page shows them.
    "GET /v1/runs/{id}/public-changes",
    "GET /v1/runs/{id}/events",
    "GET /v1/runs/{id}/answer",
    "POST /v1/runs/{id}/publish",
    // Migration 0237: the person stops a Publish that waits for its checks.
    "POST /v1/runs/{id}/publish-wait/cancel",
    // Migration 0296: where the owner's latest Make public stands.
    "GET /v1/runs/{id}/publish-request",
    // The version of a debate that can go public, and its owner's answer to it (migration 0301).
    "GET /v1/runs/{id}/cleaned-version",
    "POST /v1/runs/{id}/cleaned-version/answer",
    // Migration 0250: the one check on the person's own dig of a public debate, its rounds and its proposal, and their version for a re-check.
    "GET /v1/runs/{id}/dig-check",
    "POST /v1/runs/{id}/dig-check",
    "POST /v1/runs/{id}/publication-review",
    "GET /v1/runs/{id}/publication-review",
    // V4 account memory (N7, N11): the last visit of a debate and the dig links around it.
    "GET /v1/runs/{id}/last-visit",
    "POST /v1/runs/{id}/last-visit",
    "GET /v1/runs/{id}/dig-links",
    "POST /v1/runs/{id}/dig-links",
    // How many AI calls the debate's paths made, and what for (./run-calls.ts).
    "GET /v1/runs/{id}/calls",
    // R22 W3-8 (the money rule): Continue on a debate paused at the month wall, once the month has reset.
    "POST /v1/runs/{id}/continue",
    // Migration 0293: the person takes back a debate or a dig that waits.
    "POST /v1/runs/{id}/cancel",
    // Migration 0257: the person's "Email me when it has finished" on a debate or dig that no longer offers Continue.
    "POST /v1/runs/{id}/finished-mail",
    // R22 W5-1: the final report over an investigation: its versions, "Write my report" and "Keep digging".
    "GET /v1/runs/{id}/investigation",
    "POST /v1/runs/{id}/report",
    "POST /v1/runs/{id}/reopen",
    // W4-4: "Add to researched": one of a path's other pages, from the map.
    "POST /v1/runs/{id}/researched",
    "GET /v1/billing/usage",
    "GET /v1/billing/plans",
    "POST /v1/billing/quote",
    "POST /v1/billing/checkout",
    "GET /v1/billing/charges/{chargeRef}",
    "POST /v1/billing/netopia/notify",
    "GET /v1/billing/subscription",
    "GET /v1/billing/invoices",
    "POST /v1/billing/subscription/downgrade",
    "POST /v1/billing/subscription/cancel",
    "POST /v1/billing/subscription/cancel-revoke",
    "POST /v1/billing/subscription/upgrade-quote",
    "POST /v1/billing/subscription/upgrade",
    "POST /v1/billing/subscription/withdraw",
    "GET /v1/billing/subscription/card",
    "POST /v1/billing/subscription/card",
    "POST /v1/billing/cancel-link",
    "POST /v1/billing/cancel-by-token"
  ]),
  resources: Object.freeze({
    ...passwordResetContractSchemas,
    ...mfaRecoveryContractSchemas,
    ...recoveryPermitContractSchemas,
    ...consumerAuthContractSchemas,
    ...socialAuthContractSchemas,
    ...staffContractInventory.resources,
    ...fundedStaffContractInventory.resources,
    FundingBasisSchema,
    AskRequestSchema, AskAcceptedSchema, AskAlreadyWaitingSchema, QuestionLanguageChoiceNeededSchema, AskRoomQuerySchema, AskRoomResponseSchema,
    BillingUsageResponseSchema, RunProjectionSchema, SessionSchema, SessionSummarySchema,
    SessionListSchema, RevokeAllSessionsSchema, VisibilityGrantActionSchema,
    AgeConfirmationRequestSchema, AgeCheckResultSchema, AgeConfirmationStatusSchema, RegisterLegalDocumentsSchema,
    LegalStatusResponseSchema, LegalAcceptRequestSchema, GeoAvailabilityResponseSchema, PublicAiProvidersResponseSchema,
    SensitiveDataConsentRequestSchema, SensitiveDataConsentStatusSchema,
    RunTargetedGrantActionSchema,
    BeginSocialStepUpRequestSchema,SocialStepUpStatusRequestSchema,SocialStepUpStatusResponseSchema,CompleteSocialStepUpRequestSchema,StepUpAuthorizationRequestSchema, StepUpResponseSchema, BeginPasskeyStepUpRequestSchema, CompletePasskeyStepUpRequestSchema, PasskeyAfterSignInRequestSchema, EmailCodesOffRequestSchema, EmailCodesOnRequestSchema, EmailCodesResponseSchema, ImproveSettingSchema, ImproveSettingRequestSchema, NewPasskeysResponseSchema, NewPasskeyDecisionRequestSchema, PasskeyNotYetTrustedSchema, EmailConfirmCodeSendRequestSchema, EmailConfirmCodeSentResponseSchema, EmailConfirmCodeCompleteRequestSchema, AuthMethodsResponseSchema, RemoveAuthMethodRequestSchema, RegenerateRecoveryCodesRequestSchema, RecoveryCodesResponseSchema, MfaRecoveryPendingResponseSchema, MfaRecoveryPendingCancelRequestSchema, MfaRecoveryPendingCancelledSchema,
    DataExportRequestSchema, DataExportStatusSchema, DataExportDownloadRequestSchema,
    PublishDebateRequestSchema,
    AccountErasureScheduleRequestSchema,AccountErasureStatusSchema,
    AccountErasureCancelRequestSchema,AccountErasureCancelledSchema,PrivateDebateErasureRequestSchema,
    PrivateDebateErasureStatusSchema,DebateDeletionSchema,LegacyRunClaimRequestSchema,LegacyRunClaimResultSchema,
    AccountPhoneProfileSchema,PhoneProfileRevealRequestSchema,PhoneProfileRevealSchema,PhoneProfileUpdateRequestSchema,
    RecoveryEmailSettingsSchema,RecoveryEmailRequestSchema,RecoveryEmailRemoveRequestSchema,
    AccountEmailSchema,EmailChangeRequestSchema,EmailChangePendingSchema,EmailChangeLinkRequestSchema,
    EmailChangeConfirmedSchema,EmailChangeCancelledSchema,
    PublicationTransitionSchema, PublishWaitSchema, PublishWaitingSchema, PublishWaitCancelledSchema, PublishRequestStateSchema, PublishNotKeptSchema, RunVisibilitySchema, OwnerPublicChangesSchema, DigNotPublishableSchema, PublicDebateSummarySchema, PublicDebateSchema, PublicDebateListSchema,
    DeploymentSchema, AnswerSummarySchema, OpenRunSummarySchema, AnswerIndexSchema,
    SynthesisFlagSchema, SynthesisCheckHoldSchema, RemovalNoticeTakeSchema,
    AnswerSchema, InspectionSchema, NodeSchema,
    RunEventSchema, ComposedSegmentSchema, NumberSlotSchema, BandCeilingSchema, StalenessStateSchema,
    ShadowSuppressionSchema, AbstentionSchema, InvestigationGapSchema, InvestigationRequestSchema,
    InvestigationAcceptedSchema, ExecutionLedgerDigestSchema, ValueHingeProjectionSchema, ConditionMarkSchema, EdgeSchema,
    AnswerStorySchema, AnswerDisclosureSchema, DebateMapViewSchema, BillingPlansResponseSchema,
    ReadingLevelStateSchema, ReadingLevelSaveRequestSchema, LastVisitSchema, LastVisitRecordRequestSchema, LastVisitRecordedSchema,
    DigLinkRecordSchema, DigLinksSchema, DigLinkRecordRequestSchema, DigLinkRecordedSchema,
    RunCallsSchema, PublicRunCallsSchema,
    // Plan 2026-10-30 W1-6: the web, dig-suggestion and investigation shapes (./web.ts); no route yet.
    WebSourceSchema, WebOtherPageSchema, WebPathSchema, AnswerWebSchema, DigSuggestionSchema, AskParentSchema,
    DebateInvestigationSchema, ResearchedAddRequestSchema, ResearchedAddedSchema, ResearchedRefusedSchema, InvestigationCloseRequestSchema,
    // W2-7: the dig model's rewrite and nesting shapes and the money rule's words (./web.ts); no route yet.
    PathRewriteSchema, PathRewritesSchema, AnswerPathRewritesSchema, AnswerDigSchema, PointOfViewVerdictSchema, DigTooDeepSchema,
    // W3-8: the two dig refusals with their own codes (./web.ts).
    DigPicksOnePathSchema, DigFreePicksMaxSchema,
    // The end game, stage 2: the refusal of a dig from an open point that is not there any more (./web.ts).
    DigOpenPointGoneSchema,
    MonthPauseSchema, UsageBorrowSchema, RunContinueRequestSchema, RunContinuedSchema, RunContinueRefusedSchema,
    RunCancelRequestSchema, RunCancelledSchema, RunNotCancelledSchema,
    FinishedMailRequestSchema, FinishedMailResponseSchema,
    // W5-1: the final report over an investigation (./investigation-report.ts).
    InvestigationReportsSchema, InvestigationReportAcceptedSchema, InvestigationReopenRequestSchema, InvestigationReopenedSchema,
    InvestigationReportWritingSchema,
    // The owner's changes of 31 Oct (./web.ts): the shapes the Tree and Public lanes fill; no route yet.
    PurposeLinesSchema, MainAnswerVersionSchema, AnswerMainAnswerSchema, PublicDigParentSchema, AnswerContributionSchema,
    PublicContributionSchema, PublicMainAnswerSchema, PublicReportVersionSchema, PublicReportRequestSchema, PublicReportAcceptedSchema, PublicDebateRefusedSchema,
    // Upvotes on public debates (./web.ts): the press's request and answer, and the own-votes read.
    PublicVoteRequestSchema, PublicVoteAnswerSchema, OwnPublicVotesSchema,
    // Whether a public debate is the signed-in person's own.
    OwnPublicDebateSchema,
    // A private copy of a public debate (./web.ts): Start's refusals for a dig asked to be kept private, the copy's state for its owner,
    // what the person keeps private on a public debate, whether they may, the copy's one Delete and a dig's "try again".
    PrivateCopyStartRefusedSchema, OwnPrivateCopySchema, PrivateCopyDeleteRequestSchema, PrivateCopyDeleteAnswerSchema, PrivateCopyPageSchema, PrivateCopyDebateSchema,
    PrivateCopyOfferSchema, PrivateCopyRetryAnswerSchema,
    // The list of the person's private copies.
    PrivateCopyListSchema, PrivateCopyListEntrySchema,
    // The line an open page keeps (./live-line.ts): a frame's data, and a slow look's answer.
    LiveLineFrameSchema, LiveLineLookSchema,
    // Decision 29: dynamic step 2.
    AskClarifyRequestSchema, AskClarifyResponseSchema,
    // The dig brief (./dig-brief.ts).
    DigBriefRequestSchema, DigBriefResponseSchema,
    // V4 start step, Task 30: the four calls before Start, their requests and what each answers (an event of a stream, or JSON).
    StartListsRequestSchema, StartListsEventSchema, StartMergeRequestSchema, StartMergeEventSchema, StartCombineRequestSchema,
    StartCombineResponseSchema, StartFitRequestSchema, StartFitResponseSchema,
    // Intent first (plan 2026-12-21, Task 5): the check at Next.
    StartCheckRequestSchema, StartCheckEventSchema,
    // V4 start step, Task 39e: the saved-question routes' requests (the first and later saves) and answers (the list, Pick up, a save).
    SavedQuestionCreateSchema, SavedQuestionSaveSchema, SavedQuestionListSchema, SavedQuestionReadSchema, SavedQuestionWrittenSchema,
    // V4 start step, Task 57f: Continue's refusals of a failed debate it cannot continue, or with no room left for the rest.
    RunNotContinuedSchema,
    BillingQuoteRequestSchema, BillingQuoteResponseSchema, BillingCheckoutRequestSchema, BillingCheckoutResponseSchema,
    BillingCheckoutPendingErrorSchema, BillingChargeStatusResponseSchema,
    BillingSubscriptionResponseSchema, BillingDowngradeRequestSchema, BillingInvoicesResponseSchema,
    BillingUpgradeQuoteRequestSchema, BillingUpgradeQuoteResponseSchema, BillingUpgradeRequestSchema,
    BillingUpgradeResponseSchema, BillingUpgradePendingErrorSchema, BillingWithdrawRequestSchema, BillingWithdrawResponseSchema,
    BillingCardDetailsResponseSchema, BillingCardChangeRequestSchema, BillingCardChangeResponseSchema, BillingCancelLinkRequestSchema, BillingCancelLinkAcceptedSchema,
    BillingCancelByTokenRequestSchema
  })
});
