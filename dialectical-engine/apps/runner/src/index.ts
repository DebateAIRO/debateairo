import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes as cryptoRandomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Pool } from "pg";
import {
  PostgresRunFailureRepository,
  ProviderProbeRepository,
  RunCostSubstitutionRepository,
  RunRepository,
  ServeDisclosureRepository,
  assertNoOpenWriteTransaction,
  insertCallPrompt,
  readRunRoleAssignment,
  readRunRoleRotation,
  withRunContentLease,
  withWriteTransaction,
  type CompletionActivationResolution,
  type DiscoveredPanelMember,
  type RunCostSubstitutionReason,
  type RunRoleRotationRecord,
  type ServeDisclosureFloorState,
  type ServeDisclosureRecord,
  type PathProgressStore,
  type AnswerVersionKey,
  type PathResultsStore,
  type RunFailureFacts,
  type RunFailureOutcome,
  type StartPathsStore,
  type StoredStartPathSet
} from "@debateai/db";
import {
  RUN_PATH_SET_REFUSALS,
  RUN_STOPS_NOT_OURS,
  WorkItemRepository,
  assertClaimCoversCall,
  type RunFailureRow,
  type TerminalCompletionDeclaration
} from "@debateai/battery";
import { GraphRepository, recordEdgeMeasurementsOnClient } from "@debateai/graph";
import {
  Judge,
  JudgeContentRefusedError,
  PanelPathJudge,
  JudgementRepository,
  NodeReviewContentRefusedError,
  insertPreparedNodeReview,
  translateNodeReviewFailure,
  applyDeclaredDisagreement,
  bindWayOfKnowingDowngrade,
  createUnmeasuredDisagreement,
  parseStructuredArtifact,
  reduceAssessment,
  parsedStructuredRepairs,
  runJudgePanel,
  judgeLegLengthStep,
  JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT,
  type ClaimType,
  type CompositionMapRegisterRow,
  type JudgeAssessment,
  type JudgeLeg,
  type JudgementSelectionRule,
  type HonestSelectionRule,
  type EngineReviewStatus,
  type WayOfKnowingDowngradeRecord,
  PointInvestigationRepository,
  VerdictVoteRepository,
  askComparingJudge,
  type PointInvestigationSeat,
  type StoredVerdictVote,
  WEB_RESEARCHED_CALL_SITE_PREFIX,
  webResearchedCallSiteRole
} from "@debateai/judgement";
import { LedgerRepository, type AppendLedgerInput } from "@debateai/ledger";
import {
  ENGINE_BRANCHING_FACTOR,
  ENGINE_COMPOSITION_SEGMENT_CAP,
  ENGINE_FIXED_ORGANS_PER_COMPOSITION,
  ENGINE_MAX_RECOMPOSE,
  engineOfRun,
  lengthGuidanceAllowanceTokens,
  readVerdictLabelControls,
  resolveScoringOperator,
  type AdaptiveStoppingControls,
  type EngineSettings,
  type LengthGuidance,
  type StoryPolicy,
  type DebateShapeV2Input
} from "@debateai/register";
import {
  BudgetRepository,
  BATTERY_BUDGET_CONTRACTS,
  attemptCeilingForPhase,
  parseCostEnvelopeBasis,
  projectedCallCeilingMicros,
  receiptIsOneCompany,
  RUN_COST_ENVELOPE_ROOM_KEPT,
  sharedWallReached,
  type BudgetPressureDecision,
  type CostEnvelopePhase,
  type PersonAllowanceSource,
  type ProviderTargetPrice,
  type SharedWallApplication
} from "@debateai/budget";
import {
  countMeasuredEdges,
  decideBranchFreezes,
  decideRoundBoundary,
  evaluate,
  resolveLeverage,
  type BranchFreezeDecision,
  type EvaluationSnapshot,
  type NodeStrengthRecord,
  type PropagationOutcome,
  type RoundContinuationDecision
} from "@debateai/propagation";
import {
  ValuationRepository,
  buildValueOverlay,
  serveMixedAnswer,
  type CriterionCandidate,
  type MixedValueAnswer,
  type OptionVector,
  type WeightSource
} from "@debateai/valuation";
import {
  buildFramedPrompt,
  buildFramedRepairPrompt,
  fixReplyStructure,
  parsedWithRepairs,
  replyFailureClassOf,
  promptContractFingerprintText,
  schemaFailureLocator,
  structureRepairOriginalKey,
  type FramedPrompt,
  type PromptContract,
  OpenAICompatibleProviderGateway,
  PROMPT_CHECK_REFUSALS,
  PROVIDER_USAGE_CAP,
  providerCallGateUnsent,
  ProviderCallFailedError,
  ProviderContentUnacceptedError,
  ProviderStructureUnrepairedError,
  lengthRetryTokenCeiling,
  providerTargetPrice,
  rememberingAcceptedReply,
  sameModelAsPinned,
  type CallBound,
  type ContentClassification,
  modelKeptFromText,
  previewModelRowForRef,
  type ModelJsonRepair,
  type ModelReplyFacts,
  sharedFenceRandomBytes,
  type OpenAICompatibleGatewayOptions,
  type PromptPacket,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderCostEnvelopeSeam,
  PREVIEW_V2_FINAL_SEATS,
  type ProviderDiscoveryTarget,
  type ProviderGateway,
  type ReplyFailureClass
} from "@debateai/providers";
import { RoleAssignmentSchema, canonicalPromptFingerprint, type RoleAssignment, type SeatCandidate } from "@debateai/scorecard";
import {
  assertEvaluatorVerdict,
  BACKUP_MODEL_USED_MARK,
  buildFactBundle,
  compositionEvidenceRequired,
  createEnvelopeExhaustedResult,
  deriveBandCeiling,
  deriveVerdictLabel,
  digestLeverageByNodeId,
  digestPointsOmitted,
  idShapedTokensIn,
  keepsCompleteSynthesisRounds,
  nodeIdsNamedInText,
  synthesisWordingIndex,
  synthesisWordingRefusalsIn,
  SYNTHESIS_WORDING_REFUSALS,
  type SynthesisWordingIndex,
  LABEL_BASIS_INCOMPLETE_MARK,
  PROTECTED_CORE_GUARD_RETIRED_MARK,
  resolveDigestNodeRef,
  runServeGateChain,
  ServeRepository,
  toSynthesisPromptMaterial,
  SYNTHESIZER_PROMPT_CONTRACT,
  SYNTHESIZER_CONTRACTS_FINGERPRINT_TEXT,
  SYNTHESIZER_LENGTH_PROMPT_CONTRACT,
  SYNTHESIZER_LENGTH_READER_PROMPT_CONTRACT,
  SYNTHESIZER_LENGTH_READER_SOURCES_PROMPT_CONTRACT,
  SYNTHESIZER_LENGTH_SOURCES_PROMPT_CONTRACT,
  SYNTHESIZER_READER_PROMPT_CONTRACT,
  digestCitesExtracts,
  EVALUATOR_INSTRUCTIONS,
  EVALUATOR_V1_INSTRUCTIONS,
  type BandCeilingRegisterRow,
  type ComposedSegment,
  type CompositionBudgetResolution,
  type ConditionMarkRecord,
  seatBaseCallSiteKey,
  seatCallSiteKey,
  seatOfCallSiteKey,
  synthesisCallSiteKey,
  type DigestSourceNode,
  type EvaluatorRequest,
  type EvaluatorVerdict,
  type FactBundle,
  type JudgesVerdict,
  type PreservedConditionMarkRecord,
  type ServeGateResult,
  type ServeNode,
  type SynthesisDigest,
  type SynthesizerRequest,
  type VerdictLabelBasis,
  type VerdictLabelDerivation,
  verdictDerivationOfJudges
} from "@debateai/serve";
import {
  EXPANSION_DEPTH_MAX, EXPANSION_DEPTH_MIN, START_STEP_LIMITS, debateShapeSettingsOf, purposeLinesUnsaid,
  questionWithPurposeLines, readingLevelOf, type PathId, type PathGapRound, type PurposeLines
} from "@debateai/contract";
// V4 start step, Task 54: each path's answer so far, the main answer's trust word and label, and the points' trust words.
import {
  cutQuoteAtWordEdge, mainAnswerTrustWordOf, oneCompanyMainTrustWordOf, purposeLinesMaterial, trustOfPoint, type PathOutcome, type TrustWord
} from "@debateai/contract";
import { LivenessRepository, verdictDerivationOfPaths } from "@debateai/serve";
import { storyLengthField, withoutStoryNodeIds } from "@debateai/story";
import {
  PATH_OUTCOME_FAILED, pathCopyStops, pathInvestigationShares, pathOutcomeSubjectOf, pathOutcomesJobFor, pathReviewFactsOf, pathRunInvestigationsOf, oneCompanyFinalSeatsOf, pathsFinalSeatsOf,
  runPathChains, runPathOutcomeFor, type PathOutcomesJob, type PathOutcomesPath, type PathOutcomesSeat
} from "./path-outcomes.js";
import { trustRulePointOf } from "./trust-words.js";
import { writerPointsOf, writerTrustOf } from "./writer-trust.js";
import { PATHS_MAIN_ANSWER_SUBJECT, pathsGoalStated, runPathsMainAnswer, type PathsDossierPath } from "./paths-main-answer.js";
// The end game: in a debate that asks for a thing, the main answer is that thing.
import {
  END_GAME_LAST_TRY, END_GAME_STORED_MEANWHILE, END_GAME_UNEXPECTED_ERROR, END_GAME_WRITE_FAILED, endGameAnsweredBy, endGameAttackersFor, endGameLastAttackerFor,
  endGameKeysOfTurn, endGameLastTryOf, endGameStoredMeanwhile, endGameTurnOf, ordinaryAnswerOnRecord, pageLinkReaderOf, runEndGame, type AnsweredBy
} from "./end-game.js";
import { purposeLinesHarm, resultBriefOf, type EndGame } from "@debateai/contract";
import { fitStoryPathsToTokenLine } from "./token-line.js";
import { closingRandomBytes } from "./investigation-close.js";
// (Named for the paths here: the debate's own body never names the dig's rewrite, tests/unit/dig-no-story.test.ts.)
import type { PathRewritePoint as PathPoint, PathRewriteQuestion as PathQuestion } from "./path-rewrite-material.js";
import type { DossierSource } from "./investigation-dossier.js";
import {
  MapChoiceRepository, START_STEP_HAIKU_MODEL, mapAnswersArgued, mapCheckFailedMergedAnswerIds, mapCheckFailedStatements, mapLimitsFor,
  mapRunPathGapRounds, type MapResult, type MapSeat
} from "@debateai/map";
import {
  argumentLanguageDirective,
  questionLanguageFromRun,
  questionLanguageSentence,
  replyLanguageCheckFor,
  withQuestionLanguageField,
  type QuestionLanguage,
  LENGTH_GUIDANCE_START,
  LENGTH_GUIDANCE_STEPS,
  lengthGuidanceText,
  lengthGuidanceField,
  LENGTH_SENTENCE_ANSWER_CHECKER,
  READER_SENTENCE_ANSWER_CHECKER,
  withReaderField,
  type ReadingLevel,
  type CharactersPerWord,
  type LengthCallStep,
  type LengthGuide,
  type LengthGuidanceStep,
  ENGINE2_REDUCER_VERSION,
  comparingJudgeCallSiteKey,
  engineMaterialOf,
  pointInvestigationCallSiteKey,
  pointInvestigationMaterialOf,
  SERVED_ROOT_SELECTION_RULE,
  SERVED_ROOT_SELECTION_RULE_JUDGES,
  TypedDomainError,
  isRunLevelSpendStop,
  exhaustive,
  LEGACY_RELEASE_KEY,
  firstCheckerKeyOfBackup,
  readWithBackupCheckerKey,
  type CompositionBudgetTier,
  type ServedRootRule,
  type WayOfKnowing
} from "@debateai/kernel";
import { MemoryRepository, renderMemorySentence, validateMemorySentence } from "@debateai/memory";
import { END_GAME_ATTACK_PREFIX, type EndGameCall, type StoryCheckerBackups, type StoryCostFallback, type StorySnapshotFailure, type StoryWriteInput } from "@debateai/story";
import {
  backupModelUsedRecords,
  backupSwitchEventValue,
  buildAssignedRunSeatBook,
  buildLegacyRunSeatBook,
  createSeatCaller,
  effectiveSynthesisCollapse,
  legacySynthesisSeat,
  pinnedPositionOrder,
  plannedSeatSlot,
  roleAssignmentSeatProblem,
  roleFallbackEventValue,
  rotateSeats,
  rotatedSeatSelection,
  seatFailureCause,
  seatRotationOffset,
  seatSiteOrdinal,
  stampCandidateGateway,
  withEffectiveDegradedDiversity,
  type AssignedRunSeatBook,
  type ConfiguredSeatMaker,
  type LedgerSeatMove,
  type RouteHealth,
  type RunSeat,
  type RunSeatBook,
  type SeatIdentity,
  type SeatMember,
  type SeatSlot
} from "./run-seats.js";
import type { Hatchet, TaskWorkflowDeclaration } from "@hatchet-dev/typescript-sdk";
import { askedFirstThenCheapest, cheapestFirst } from "./cheapest-first.js";
import { CONTENT_REFUSED_HALT_REASON, OWN_ERROR_HALT_REASON, buildStoryRunSnapshot, storyAlsoRaisedFrom, storyAnswersNoteFrom, storyBackupCandidatesFrom, storyBackupMakersFrom, storyPathsInputOf, storyPathsPointsOfRun, storyRotationRoleMakers, storySeatRoleMaker } from "./story-snapshot.js";
import { runDigPathRewrite, suggestAndUpdateAfterStory, type PathRewriteRunnerSettings } from "./path-rewrite.js";
import { pokeInvestigationClosing, type InvestigationCloseSettings } from "./investigation-close.js";
import {
  pathsSelectChains, shapeCloseCallExtraSeats, shapeCloseCallFires, shapeCloseCallFold, shapeDistinctMakerOptions, shapeRankScrutiny,
  shapeSelectChains, type ScrutinyCandidate
} from "./shape-select.js";
import {
  createRunnerMapCaller, engineMapCheckUnbudgeted, mapConditionRecords, mapStageSeats, resolveShapeMap, rootZeroEngineMaterialCharsFor, rootZeroKeepRoomMicros,
  rootZeroMapMaterialCharsFor, rootZeroRoomAttempts, rootZeroRoomRefs, runMapStage, shapeEngineRootMaterial
} from "./map-stage.js";
import {
  buildScrutinyLegs, buildShapePlan, shapeLegCanRun, shapePositionCount, shapePositionsForTodaysOpening, shapePositionsFromMap,
  type ShapeLeg, type ShapePlan, type ShapePositionPlan
} from "./shape-plan.js";
import {
  isWebReaderOneCallSiteKey, isWebTopReaderCallSiteKey, postgresWebPlanStatusRecorder, postgresWebStepPorts, pathsWebPlanOf, runRunnerWebStep, webModeOfDepth, webModeOfReceipt,
  type WebStepRunnerSettings
} from "./web-step.js";
import { pathChosenText } from "./web-planner.js";
import {
  WEB_DIG_ROOT_SOURCES_MAX_BYTES, WEB_ROOT_SOURCES_MAX_BYTES, engineSourceWithCitedExtracts, legWithWebSources, pathsPackShares, readDebateWebPacks,
  webCitedExtractsOf, webPanelInput, webReviewInput, type DebateWebPacks
} from "./web-packs.js";
import { EVALUATOR_LENGTH_READER_SOURCES_PROMPT_CONTRACT, EVALUATOR_LENGTH_SOURCES_PROMPT_CONTRACT } from "./answer-checker-sources.js";
import {
  ANSWER_BACKUPS_PER_SITE, ANSWER_CHECKER_IS_WRITER_COMPANY, ANSWER_CHECKER_SAME_COMPANY, answerBackupSignalOf, answerBackupWouldAsk, answerRoleStandIn,
  askAnswerBackups, backupAnswerRequest, plannedAfterAnswerBackups, type AnswerBackups
} from "./answer-backups.js";
import {
  oneCompanyCheckersOf, oneCompanyWriterSeat, pathsRootHandOver, shapeDistinctMakers, shapeHandOverRoot, shapeMakerBar, shapeRootMakerBar, shapeSeatOrder, shapeSpareForRefusedRoot,
  shapeSpareThatAnswered, shapeWriterSeat
} from "./shape-seats.js";
// V4 start step, Task 53: a path debate's set, plan, roots and progress marks.
import {
  PATHS_RUN_CODES, carryOnToReportOf, gapAlreadyRaised, resolvePathsRunSet, runBuiltListSeats, runBuiltMenu, runBuiltStartPathSet
} from "./paths-run.js";
import { pathProgressMarksOf, type PathProgressMarks } from "./path-progress.js";
import {
  failureCauseOf, failurePlaceOf, failureSiteOf, logCodeOf, markFailureCall, markFailureCause, markFailureStep, markRefusedPrompt, runFailureSteps, trackingPathMarks, typedFailureCodeOf
} from "./failure-site.js";
import { refusedPromptNotes, refusedPromptRecordOf, type RefusedPromptNotes } from "./refused-prompt.js";
import {
  pathConsiderationsOf, pathPlanFitsReceipt, pathRootLegMaterial, pathRootSeats, pathsRunPathsOf, shapePositionsFromPaths, shapeViewOfV2,
  type PathsRunPath
} from "./path-plan.js";
import { purposeLinesOf } from "./path-rewrite-sources.js";
// Intent first, part 2: which arguing leg of a result debate takes the result wording.
import { resultDebateOfRun, resultLegMark } from "./result-debate.js";
import { keepAliveProviderGateway, runKeepAliveScope, startRunKeepAlive, type RunnerTaskControl } from "./run-keep-alive.js";
import type { RunnerRetirementSignal, TaskExecutionCounter } from "./runner-retirement.js";
import {
  callWaiverAlarm, EMPTY_REPLAY_BOOK, readReplayBook, replayingGateway, RUN_HANDOVER_IMPOSSIBLE, runHasRecordedAiCall, waiveCallsMadeAgain, waiveOpenAt, waiveRedoneCalls,
  waiveTurnCalls,
  type ReplayBook
} from "./run-replay.js";
import { holdRunPassages, passageRecordedRequest, releaseRunPassages } from "./passage-record.js";
import { isMonthPausedStop, RUN_MONTH_PAUSED } from "./month-pause.js";
import { assertNotLeaving, mayStillBeAsked } from "./leaving-stop.js";
import { backInLineStop, GONE_AT_PICKUP, isBackInLineStop, NEVER_ASKED_AGAIN, unresolvedAtPickup, type BackInLine } from "./back-in-line.js";
import { neverAsked, OTHER_COMPANY_NOT_ASKED, type OtherCompanyCheckers } from "./other-company-checkers.js";
import { CHECK_NOT_SENT_LEDGER_REF, DEBATE_DELETED, checkNotDelivered, checkNotSent, debateStillThere, type OwnCompanyChecks } from "./own-company-checks.js";
import type { PickupChecks } from "./pickup-checks.js";
import type { ReturningCompanies, ReturningCompanyWatch } from "./returning-companies.js";
import {
  alarmOwnErrorSkip, createOwnErrorSkipBook, isOwnErrorStepStop, ownErrorSkipsOneAi, saveFailureSkipsOneTurn, seatPlaceOf, type OwnErrorSkipStep,
  type OwnErrorStepCover, type OwnErrorTurnRecord, type OwnErrorTurnSkip
} from "./own-error-skip.js";
import type { RunInFlight } from "./run-in-flight.js";
import {
  ANSWER_UPDATE_CALL_SITE_PREFIX, CONTRIBUTION_CHECK_CALL_SITE_PREFIX, PATH_CLIMB_CALL_SITE_PREFIX, PATH_REWRITE_CALL_SITE_PREFIX, PUBLIC_REPORT_CALL_SITE_PREFIX,
  answerUpdateCallSiteRole, contributionCheckCallSiteRole, publicReportCallSiteRole, isPathRewriteCallSite,
  pathClimbCallSiteRole, pathRewriteCallSiteRole
} from "./path-rewrite-scope.js";
// V4 start step, Task 49: PATH_OUTCOME_CALL_SITE_PREFIX, each path's answer so far, booked on the debate's attempts and never walled.
import { INVESTIGATION_REPORT_CALL_SITE_PREFIX, PATH_OUTCOME_CALL_SITE_PREFIX, investigationReportCallSiteRole, pathOutcomeCallSiteKey } from "@debateai/story";
// Side-by-side spec §13 (S6): the per-version settings types (type-only: run-settings.ts imports this module) and the one
// debate-member mapping, from its own module so this one never loads the loader.
import type { RunFinalWriterTerms, RunnerSettingsResolution, RunSettingsVersions } from "./run-settings.js";
import { runnerSettingsOfVersion, type RunnerDebateMembers } from "./run-debate-members.js";
import type { DebateShapeRunnerSettings } from "./debate-shape-boot.js";
import type { EngineRunnerSettings } from "./engine-boot.js";
import { CALL_LANE_HELD_BACK, CALL_LANE_STOPPED, type CallScheduler, type CallSubject, type CallTicket } from "./call-scheduler.js";
import { createOrderedRecorder, createPartedOrderedRecorder, type OrderedRecorder } from "./ordered-recorder.js";
import { laneGateway, leavesWhileTheDebateRuns, type CallSubjectResolver } from "./call-lane-gateway.js";
import { createPanelPathBatcher, panelPathGroupsOf, type PanelPathAnswer, type PanelPathBatcher } from "./panel-path-batch.js";
import {
  assertFairInvestigator, engineFactsWithInvestigations, engineInvestigatedStatuses, engineInvestigationCandidates,
  investigatedStatusEntry, namedCodeDefect, pointInvestigationRowOfStored, recordPointInvestigationRows,
  runPointInvestigations, type PointInvestigationRow
} from "./engine-investigations.js";
import { engineMaterialGraphOf, engineMaterialInvestigationsOf, engineMaterialSourceOf, readEngineReviews } from "./engine-material-reader.js";
import { engineMapFactsOf, enginePositionWordsOf, engineSourceWithMap, type EngineMapFacts } from "./engine-map-facts.js";
import {
  comparingJudgeCodeDefect,
  comparingJudgesSourceOf,
  endsThisCopy,
  runComparingJudges,
  storedVoteOnConflict,
  type RecordedComparingJudgeVote
} from "./engine-judging.js";
import { engineHonestSelectionRule, honestAuthorOnly, reduceHonest } from "./engine-reduce.js";
import {
  engineCatchUpSelectionRule, engineLinkedGraph, engineNodeFactsOf, engineOwnReplyEdgeIdsOf, engineUnassessedRecords,
  pointInvestigationStandings, type EngineLinkedGraph, type EngineNodeFacts
} from "./engine-links.js";
import {
  createRunSitOutBook,
  runPanelRevisedReason,
  reviewEndsForMembersSatOut,
  type RunResilienceSettings,
  type RunSitOutBook,
  type RunSitOutView
} from "./run-sit-out.js";

// Model scorecard A15/A16: the seat book and the seat caller live in their own module.
export * from "./run-seats.js";
// Run resilience (spec 2026-10-12, fix (d)): the per-run sit-out book lives in its own module.
export * from "./run-sit-out.js";

/**
 * T9 / J24 — the two sealed synthesis roles, named ONCE. Every check that has
 * to refuse "without substitution" iterates this, so a role can never be
 * checked in one place and forgotten in another.
 */
export const SYNTHESIS_ROLES = Object.freeze(["SYNTHESIZER", "EVALUATOR"] as const);
export type SynthesisRoleName = typeof SYNTHESIS_ROLES[number];

export const RUNNER_BRANCHING_FACTOR = ENGINE_BRANCHING_FACTOR;
export const RUNNER_COMPOSITION_SEGMENT_CAP = ENGINE_COMPOSITION_SEGMENT_CAP;
export const RUNNER_FIXED_ORGANS_PER_COMPOSITION = ENGINE_FIXED_ORGANS_PER_COMPOSITION;
export const RUNNER_MAX_RECOMPOSE = ENGINE_MAX_RECOMPOSE;

const machineIdentifierSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]*$/u);

/**
 * V-28 (DL4-F2) — WHICH CEILING STOPPED THE RUN, if either did.
 *
 * Two independent bounds refuse the next provider call, and the serve leg's
 * catch has to tell them apart from a genuine failure, which must keep
 * travelling. Both end the run the same way, but they are reached by different
 * questions and are lifted by different operator actions, so the distinction is
 * named rather than inferred from a count.
 *
 * ENGINE MONEY RULE (spec §14.4.1), TASK M2 — "the same way" depends on WHERE
 * the refusal lands. While the debate is argued, every kind below stops the
 * ARGUING and the run goes on to write its answer with the tree it has
 * (`RUN_BODY_STOP_KINDS`); the stop rides the answer as its envelope record
 * (`runBodyStopDisclosure`). On an answer-writing call it still takes the
 * components-only envelope terminal, which serves the nodes already verified
 * (Task M3 puts a cheaper-model fallback in front of that).
 */
export const ENVELOPE_STOP_CODES = Object.freeze({
  /** The attempt ceiling pinned on the run head (`assertModelAttemptAllowed`). */
  RUN_COST_ENVELOPE_EXHAUSTED: "ATTEMPTS",
  /** The money ceiling sealed in `costEnvelopePolicy` (the gateway's seam). */
  RUN_COST_ENVELOPE_MONEY_REACHED: "MONEY",
  /**
   * RULING R2 (review round 2). A hosted vendor answered and reported no usage,
   * so the call cannot be billed and the money ceiling cannot be honoured for
   * anything that follows. That is a VENDOR or CONFIGURATION fault, not the
   * asker's, so the run ends the same clean way a money stop ends rather than
   * discarding work the asker will still be charged for. It keeps its own kind,
   * and therefore its own condition-mark reason: an operator told "you ran out
   * of money" would go and raise a ceiling that was never the problem.
   */
  PROVIDER_USAGE_UNREPORTED: "USAGE",
  /**
   * B9 (budget spec §2.9): under the new costEnvelopePolicy members the seam's
   * shared wall raises it mid-run, at the site day's finish edge; under the old
   * ones it is still asked only when a NEW run is admitted. It is listed for
   * consistency with `RUN_LEVEL_SPEND_STOP_CODES` in the kernel. Raised while a
   * run is under way, the difference between being listed and not is the
   * difference between the run keeping its work and failing outright.
   *
   * ROUND 4, RULING R-C: its OWN kind. Round 3 filed it under `MONEY`, so the
   * record it would have minted carried the per-run reason and sent the
   * operator to raise the wrong ceiling. A spent day is lifted by waiting for
   * the next one, not by re-sealing the per-run envelope.
   */
  DAILY_COST_ENVELOPE_REACHED: "DAILY",
  /**
   * B9 (budget spec §2.9, paid-plans spec §2.4.1): one of the run owner's
   * allowance windows would be crossed at its finish edge. Its OWN
   * kind, for ruling R-C's reason: it is lifted by the person's window
   * resetting or a larger plan, not by the site's day or the run's ceiling.
   */
  PERSON_ALLOWANCE_REACHED: "ALLOWANCE"
} as const);

export type EnvelopeStopKind = typeof ENVELOPE_STOP_CODES[keyof typeof ENVELOPE_STOP_CODES];

/**
 * The condition-mark record's reason, per stop: the operator's lift differs.
 * A bijection with `ENVELOPE_STOP_CODES` — each kind carries back the one code
 * that maps to it — and pinned as one by `v28-run-body-budget-stop.test.ts`, so
 * a kind can never again lift as another ceiling's.
 */
export const ENVELOPE_STOP_REASONS: Readonly<Record<EnvelopeStopKind, string>> = Object.freeze({
  ATTEMPTS: "RUN_COST_ENVELOPE_EXHAUSTED",
  MONEY: "RUN_COST_ENVELOPE_MONEY_REACHED",
  USAGE: "PROVIDER_USAGE_UNREPORTED",
  DAILY: "DAILY_COST_ENVELOPE_REACHED",
  ALLOWANCE: "PERSON_ALLOWANCE_REACHED"
});

/**
 * ROUND 4, RULING R-B — what a reader is told to DO about an answer that rests
 * on one lineage because a spend bound stopped the run before the other maker
 * positions could be afforded. One lift per stop, because "re-ask with more
 * money", "wait for the next day" and "fix the vendor" are different actions.
 * The ATTEMPT ceiling was listed only for completeness of the record while it
 * failed the run instead of stopping it; since Task M2 it is a run-body stop
 * (`RUN_BODY_STOP_KINDS`) and its lift is used like the others.
 *
 * B9: the ALLOWANCE lift is the OPERATOR's. It stays on the record, and the
 * reader's honesty drawer never prints it (`liftPathIsOperatorOnly`,
 * apps/ui/lib/v3/labels.ts), because it is English and names engine words and
 * the run owner in the third person.
 */
const SINGLE_LINEAGE_SPEND_STOP_LIFT_PATHS: Readonly<Record<EnvelopeStopKind, string>> = Object.freeze({
  ATTEMPTS: "Re-ask under a larger attempt ceiling so the other maker positions can be authored",
  MONEY: "Re-ask under a larger per-run cost envelope so the other maker positions can be afforded",
  USAGE: "Restore a vendor that reports usage, then re-ask so the other maker positions can be billed",
  DAILY: "Re-ask after the daily cost envelope resets so the other maker positions can be afforded",
  ALLOWANCE: "Re-ask after the run owner's allowance window resets, or on a larger plan, so the other maker positions can be afforded"
});

/**
 * `null` for anything that is not one of the envelope refusals listed above.
 *
 * FW-F (final review, Minor): the membership question is `Object.hasOwn`, not a
 * plain index with a `?? null` miss. `TypedDomainError.code` is an unconstrained
 * `string`, and a plain object answers for every name `Object.prototype`
 * defines — `constructor` returned the `Object` function, `__proto__` the
 * prototype — each of them truthy, so the miss never fired and the caller was
 * told a spend bound had been reached. At the serve-chain catch that is a forced
 * hard stop whose condition-mark record reads `ENVELOPE_STOP_REASONS[<function>]`
 * = `undefined`: a terminal naming a ceiling nobody reached. Driven by
 * `tests/unit/v28-run-money-terminal.test.ts`.
 */
export function envelopeStopKind(error: unknown): EnvelopeStopKind | null {
  if (!(error instanceof TypedDomainError)) return null;
  return Object.hasOwn(ENVELOPE_STOP_CODES, error.code)
    ? ENVELOPE_STOP_CODES[error.code as keyof typeof ENVELOPE_STOP_CODES]
    : null;
}

/**
 * C1 (review round 2) — WHAT A RUN-BODY PHASE DOES WITH AN ENVELOPE REFUSAL.
 *
 * A spend refusal raised during authoring, expansion or review must STOP THE
 * PHASE, never travel: travelling discards what the run already paid for. C1
 * then carried the stop to the envelope evaluation in front of the serve chain,
 * which turned it into the components-only terminal. Since Task M2 (spec
 * §14.4.1) that evaluation no longer reads it: the run goes on to write its
 * answer with what it has, and the stop rides the answer as its envelope
 * record (`runBodyStopDisclosure`).
 *
 * `null` means "this is not a phase stop, let it travel".
 *
 * ENGINE MONEY RULE (spec §14.4.1), TASK M2: the ATTEMPT ceiling is a phase stop
 * too. It used to be deliberately `null` — it propagated from these phases and
 * FAILED the run — because V-28 was about money. The owner's rule is that a cost
 * bound never costs the person their answer, and the attempt ceiling is a cost
 * bound by count, so it now stops the arguing like money does (the controller's
 * ruling R10, 2026-09-27).
 */
/**
 * C3 (re-review) — WHICH QUESTION THE ENVELOPE IS ASKED, per stop.
 *
 * Only the ATTEMPT ceiling asks "does ONE MORE attempt fit?" — the question
 * T17B's `pendingModelAttempts` exists for. Money and an unbillable vendor ask
 * neither of the attempt questions: a run can have dozens of attempts left and
 * still be unable to pay for, or bill, a single one, so the hard stop is
 * asserted on its own footing and the attempt count is reported as it stands.
 */
export function envelopeStopPendingAttempts(stop: EnvelopeStopKind): Readonly<{
  pendingModelAttempts: number;
  forceHardStop: boolean;
}> {
  return stop === "ATTEMPTS"
    ? Object.freeze({ pendingModelAttempts: 1, forceHardStop: false })
    : Object.freeze({ pendingModelAttempts: 0, forceHardStop: true });
}

/**
 * The kinds that stop a run-body phase, enumerated POSITIVELY: a fifth kind
 * added tomorrow does not become a phase stop by omission, it has to be listed
 * and reasoned about. Since Task M2 that is every kind: `ATTEMPTS` was
 * deliberately absent until the engine money rule (see above), and B9 added
 * `ALLOWANCE`, the run owner's window.
 */
const RUN_BODY_STOP_KINDS: readonly EnvelopeStopKind[] = Object.freeze(["ATTEMPTS", "MONEY", "USAGE", "DAILY", "ALLOWANCE"]);

export function expansionPhaseStop(error: unknown): EnvelopeStopKind | null {
  const stop = envelopeStopKind(error);
  return stop !== null && RUN_BODY_STOP_KINDS.includes(stop) ? stop : null;
}

export type ReviewFailureOutcome =
  | { readonly kind: "RETHROW" }
  | { readonly kind: "BUDGET_STOP"; readonly stop: EnvelopeStopKind }
  | { readonly kind: "UNAVAILABLE" };

/**
 * C1, second half — the node-review catch had a rethrow list that did not know
 * about money, so a refusal raised during a review came out as
 * `NODE_REVIEW_UNAVAILABLE`: a diagnostic naming the wrong cause, and one no
 * envelope path can recognise. The list is a DECISION now, so it can be tested
 * instead of read.
 *
 * Task M2: `RUN_COST_ENVELOPE_EXHAUSTED` left this list. The attempt ceiling is
 * a phase stop now (`RUN_BODY_STOP_KINDS`), so a review it refuses is a
 * `BUDGET_STOP` — the entry here could no longer be reached.
 *
 * L4-F9 repair: a debate that must stop (its claim taken, or its time limit
 * reached) is not one unavailable review; the stop leaves as it arrived.
 *
 * Parallel calls (Task 10, fix round 1): neither is a review the debate's
 * STOPPED lane refused unsent (CALL_LANE_STOPPED). Another chain failed and
 * stopped the lane; the refusal leaves as it arrived, so the runner throws that
 * real failure instead of this node's review (`throwBodyFailure` sets the
 * refusal aside).
 *
 * Parallel calls (Task 12): nor is a review the lane HELD BACK at dispatch
 * because the arguing had stopped while it waited (CALL_LANE_HELD_BACK). It
 * leaves as it arrived, and the chain that asked for it simply ends there
 * (`runChain`): a review never asked, never a failure.
 */
const REVIEW_RETHROWN_CODES: readonly string[] = Object.freeze([
  "CALL_BUDGET_EXHAUSTED",
  "PRODUCER_GRADING_FORBIDDEN",
  "RUNNER_CLAIM_LOST",
  "RUNNER_TIME_LIMIT_REACHED",
  "RUNNER_RETIRING",
  // W3-8 (the money rule): the month wall's planned stop ends this copy as a lost claim does.
  RUN_MONTH_PAUSED,
  // Decision 12: a step that could only go on mixed two wordings ends this copy too; `execute` sets the debate aside.
  RUN_HANDOVER_IMPOSSIBLE,
  // Its person deleted the debate: no other reviewer is asked either.
  "PRIVATE_CONTENT_ERASED",
  CALL_LANE_STOPPED,
  CALL_LANE_HELD_BACK
]);

/** Parallel calls (Task 12): a call the debate's lane held back at dispatch — never sent (spec §2.3, O6). */
function callHeldBack(error: unknown): boolean {
  return error instanceof TypedDomainError && error.code === CALL_LANE_HELD_BACK;
}

/**
 * L4-F9: the keep-alive's refusal — the debate must make no further model call (its claim taken, or its time up; and,
 * side-by-side spec §4, its release retiring). R22 W3-8 (the money rule): and the month wall's planned stop
 * (RUN_MONTH_PAUSED, ./month-pause.ts): this copy ends the same way, nothing more is saved, and `execute` releases the
 * claim instead of failing the debate, which stays paused in the database until the person continues.
 */
/** Grouped panel scoring: a group's key, "root<i>:r<round>" (apps/runner/src/panel-path-batch.ts panelPathGroupsOf). */
const PANEL_PATH_GROUP_KEY = /^root(\d+):r(\d+)$/u;
/** Grouped panel scoring: the most output a grouped call asks for, whatever its arguments' single rooms add up to. */
const PANEL_PATH_CALL_LIMITS = Object.freeze({ tokenCeilingMax: 32_768 });

/**
 * How long a copy the keep-alive stopped waits for the saves it had already started. A healthy save is a few database
 * statements and takes milliseconds; ten seconds leaves room for a slow database and still ends a copy whose save waits
 * on something that will not come soon, such as the run's graph-write lock held by another copy's write (that lock wait
 * has no limit of its own). Past it the copy ends anyway, with one content-free line. A node's graph write or a review
 * record still open then keeps nothing: once the copy has given its content lease back, the check inside its
 * transaction fails at once and the transaction rolls back. What a save writes after its node was already kept (the
 * node's reduced judgement) belongs to that node, which the next copy sets aside with this copy's other nodes.
 */
const SAVES_AT_STOP_WAIT_MS = 10_000;

/**
 * How long a debate waits for the answers of calls already sent before it is given up or taken up again. Each of those calls ends
 * by its own deadline (at most 21 minutes, and a minute more before a resend), so this limit is met only by a call that never
 * settles: the debate then goes on without that answer, with one content-free line.
 */
const SENT_CALLS_WAIT_MS = 25 * 60_000;

/** True when `landed` settled within SENT_CALLS_WAIT_MS. */
async function sentCallsLanded(landed: Promise<void>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([landed.then(() => true), new Promise<boolean>((resolve) => {
      timer = setTimeout(() => { resolve(false); }, SENT_CALLS_WAIT_MS);
      timer.unref();
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function keepAliveStop(error: unknown): boolean {
  return error instanceof TypedDomainError && (error.code === "RUNNER_CLAIM_LOST" || error.code === "RUNNER_TIME_LIMIT_REACHED"
    || error.code === "RUNNER_RETIRING" || error.code === RUN_MONTH_PAUSED || error.code === RUN_HANDOVER_IMPOSSIBLE);
}

export function reviewFailureOutcome(error: unknown): ReviewFailureOutcome {
  // The review step's stop for an error of ours met by every reviewer (own-error-skip.ts) leaves as it arrived: the debate ends
  // under that error's own code, never as one unavailable review.
  if (isOwnErrorStepStop(error)) return Object.freeze({ kind: "RETHROW" as const });
  const stop = expansionPhaseStop(error);
  if (stop !== null) return Object.freeze({ kind: "BUDGET_STOP" as const, stop });
  if (error instanceof TypedDomainError && REVIEW_RETHROWN_CODES.includes(error.code)) {
    return Object.freeze({ kind: "RETHROW" as const });
  }
  return Object.freeze({ kind: "UNAVAILABLE" as const });
}

/**
 * Engine 2 (spec §4.2b, E13): what one failed investigation call means. The keep-alive's refusal and a stopped lane
 * leave as they arrived (the debate must make no further call). No answer or vendor failure fails the debate: a reply
 * still refused after LG-A's repairs, a vendor error or a spend refusal leaves the point at the reduced weight
 * (INVESTIGATION_UNAVAILABLE), and none is a run-body stop. A code defect does fail it (below).
 */
export function pointInvestigationFailureOutcome(error: unknown): "RETHROW" | "UNAVAILABLE" {
  if (keepAliveStop(error)) return "RETHROW";
  if (error instanceof TypedDomainError && error.code === CALL_LANE_STOPPED) return "RETHROW";
  // A14 fix round 1 (PF-R2a8.17): a code defect fails the debate, as a defect should. A seat with no eligible member,
  // and a TypeError the code NAMED (its message is a code: POINT_INVESTIGATION_*, LENGTH_*, ENGINE_MATERIAL_INVALID:…)
  // inside the call's builders. Decided by the code, never by the class: fetch's own network failure is a TypeError
  // ("fetch failed") and stays unavailable.
  if (error instanceof TypedDomainError && error.code === "DEBATE_MAKER_UNRESOLVED") return "RETHROW";
  // R2a final wave (re-review Minor 3): a reply refused after the repairs is unavailable BY NAME, whatever carries it,
  // before the code-shape rule below could read it as a defect.
  if (error instanceof Error && POINT_INVESTIGATION_REPLY_REFUSALS.has(error instanceof TypedDomainError ? error.code : error.message)) {
    return "UNAVAILABLE";
  }
  if (namedCodeDefect(error)) return "RETHROW";
  return "UNAVAILABLE";
}

/** The investigator's reply refusals (packages/judgement's reader): a reply, never a code defect. */
const POINT_INVESTIGATION_REPLY_REFUSALS: ReadonlySet<string> = new Set(["POINT_INVESTIGATION_PARSE_FAILURE", "POINT_INVESTIGATION_SCHEMA_FAILURE"]);

/** A content-free code (a domain code or a system one such as ECONNRESET). */
const FAILURE_CODE_SHAPE = /^[A-Z][A-Z0-9_]{0,63}$/u;

/**
 * Engine 2 (A14 fix round 1): what an unavailable investigation call is named in the runner's line: its typed code, or
 * a code-shaped `code` property (ECONNRESET), else its class name. Never its message: it may carry vendor or AI text.
 */
export function pointInvestigationFailureCode(error: unknown): string {
  if (error instanceof TypedDomainError) return error.code;
  if (typeof error !== "object" || error === null) return "UNKNOWN";
  const code = (error as { readonly code?: unknown }).code;
  if (typeof code === "string" && FAILURE_CODE_SHAPE.test(code)) return code;
  // R2a final wave (re-review Minor 4): Node's fetch throws TypeError("fetch failed") with the socket's code on its cause.
  const cause: unknown = (error as { readonly cause?: unknown }).cause;
  const causeCode = typeof cause === "object" && cause !== null ? (cause as { readonly code?: unknown }).code : undefined;
  if (typeof causeCode === "string" && FAILURE_CODE_SHAPE.test(causeCode)) return causeCode;
  const name: unknown = (error as { readonly constructor?: { readonly name?: unknown } }).constructor?.name;
  return typeof name === "string" && /^[A-Za-z][A-Za-z0-9]{0,63}$/u.test(name) ? name : "UNKNOWN";
}

/** Engine 2 (A14 fix round 1): the runner's content-free investigation line. Codes and ids only, never debate or model text. */
export function logPointInvestigation(event: string, detail: Readonly<Record<string, unknown>>): void {
  console.warn(JSON.stringify({ ...detail, kind: "DEBATEAI_POINT_INVESTIGATION", event }));
}

/**
 * Engine 2 (R2b): the runner's content-free judging line, one per judge whose call failed (the step records it as
 * JUDGE_FAILED). Codes and ids only, never debate or model text, as the investigation line.
 */
export function logComparingJudge(event: string, detail: Readonly<Record<string, unknown>>): void {
  console.warn(JSON.stringify({ ...detail, kind: "DEBATEAI_COMPARING_JUDGE", event }));
}

/**
 * V4 start step, Task 56 ("Let the AIs carry on to the report"): the story stage of a first debate marks it DUE for the API's
 * carry-on tick (0159's core.record_carry_on_due: NOT_ASKED for a run with no chosen paths, with the box not ticked or with a dig's
 * set). NONE without a store. It never rejects: a failure is FAILED with one line holding its code only (no id, no words).
 */
export async function recordCarryOnDueSafely(store: Pick<StartPathsStore, "recordCarryOnDue"> | undefined, runId: string,
  log: (line: string) => void): Promise<"RECORDED" | "ALREADY" | "NOT_ASKED" | "NONE" | "FAILED"> {
  if (store === undefined) return "NONE";
  try {
    return await store.recordCarryOnDue(runId);
  } catch (error) {
    const code = error instanceof TypedDomainError ? error.code
      : error instanceof Error && /^[A-Z][A-Z0-9_]{2,63}$/u.test(error.message) ? error.message : "UNTYPED";
    log(JSON.stringify({ event: "runner.carry_on.due_failed", code }));
    return "FAILED";
  }
}

/**
 * ENGINE MONEY RULE (spec §14.4.1), TASK M2 — WHAT A NODE'S PANEL DOES WITH A
 * STOP RAISED BY ONE OF ITS MEMBERS.
 *
 * A run-level spend stop is never noted as a member failure (C2(b)). Since the
 * M2 polish that includes the attempt ceiling, which used to be noted as a
 * PROVIDER_ERROR member failure. On today's serial path (the debate's lane
 * admits one call) the panel asks its members one at a time and asks no
 * further member after the stop; when the debate's calls run together
 * (`askTogether`, ruling R32) every member was already asked at once, and the
 * first stop in member order is the panel's stop once every member settled.
 *
 *  · "TRAVEL" — every node but the first root: the panel rethrows the stop, and
 *    the phase catch that authored the node records it (the node is not
 *    minted, and the run goes on to its answer with what it has).
 *  · "AUTHOR_ONLY" — the first root's panel (`PANEL:root`). Nothing exists yet
 *    to answer from but this node, so letting the stop travel would fail the
 *    whole work item. The panel returns the voices it had already heard
 *    (`onRunLevelSpendStop: "RETURN_HEARD"`), the node rests on them — on the
 *    author's own judgement alone when none was heard — and the stop is handed
 *    back for the caller to record.
 *
 * `null` means "let it travel".
 */
export type PanelSpendStopRule = "AUTHOR_ONLY" | "TRAVEL";

export function panelSpendStop(error: unknown, rule: PanelSpendStopRule): EnvelopeStopKind | null {
  return rule === "AUTHOR_ONLY" ? expansionPhaseStop(error) : null;
}

/**
 * ENGINE MONEY RULE (spec §14.4.1), TASK M2 — THE ONE STOP THAT STILL ENDS A RUN
 * WITHOUT AN ANSWER.
 *
 * If the author's own FIRST call — the first root's judgement — is refused by a
 * ceiling, nothing exists to answer from: no node, no label, nothing a floor
 * could print. That is not money deciding the outcome; the owner's rule counts
 * it as technical. It fails TYPED, under its own code, so the operator is told
 * which kind of limit to look at.
 *
 * The code names the usual cause, a ceiling below one call. The MESSAGE does
 * not assume it (M2 review polish): a crash followed by a re-claim carries the
 * earlier claim's attempts and spend over, so a ceiling that fits one call can
 * still refuse the first call of the re-claim. So the message states both
 * readings and keeps the refusal's own evidence verbatim — for money, "spent X
 * of Y … the next call could cost Z" — which is what tells them apart. The
 * refusal is also kept as the `cause`.
 *
 * Only the two CEILINGS map here. A vendor that reports no usage and a spent day
 * are not a ceiling below one call: each already fails typed under its own code,
 * and each is lifted differently (ruling R-C). `null` means "let it travel as it
 * is".
 */
const FIRST_CALL_CEILING_KINDS: readonly EnvelopeStopKind[] = Object.freeze(["ATTEMPTS", "MONEY"]);

export function firstCallCeilingFailure(error: unknown): TypedDomainError | null {
  const stop = envelopeStopKind(error);
  if (stop === null || !FIRST_CALL_CEILING_KINDS.includes(stop)) return null;
  const evidence = error instanceof Error ? error.message : String(error);
  const failure = new TypedDomainError(
    "RUN_CEILING_BELOW_FIRST_CALL",
    `${ENVELOPE_STOP_REASONS[stop]} refused the first position's own call, so nothing exists to answer from.`
      + " Either the run's ceiling for arguing is below one call, or an earlier claim of this run"
      + ` spent it before a re-claim. The refusal said: ${evidence}`
  );
  failure.cause = error;
  return failure;
}

/**
 * ENGINE MONEY RULE (spec §14.4.1), TASK M2 — THE STOP WHILE ARGUING, KEPT ON THE
 * ANSWER IT NO LONGER PREVENTS.
 *
 * Before M2 a stop while arguing forced the envelope terminal, whose answer-scope
 * `ENVELOPE_EXHAUSTED` record named the stop — and that record is what told a
 * reader (the honesty drawer's "Run envelope exhausted") the debate was cut
 * short. The terminal is gone from that path; the record is not. It is the same
 * record, minted AFTER the serve chain, the way the owed-check and type-fallback
 * disclosures are, so:
 *
 *  · the answer-writer's own input is unchanged by it;
 *  · the chain's post-answer envelope check, which treats the mark as "the
 *    envelope terminal already fired", still runs.
 *
 * `null` — nothing to add:
 *
 *  · the run was never stopped;
 *  · the answer already carries the mark, because a refused ANSWER-WRITING call
 *    took the envelope terminal with its own record;
 *  · the answer is DEFECT: serve's own rule keeps DEFECT and ENVELOPE_EXHAUSTED
 *    independent terminals.
 */
export function runBodyStopDisclosure(input: Readonly<{
  runBodyBudgetStop: EnvelopeStopKind | null;
  resultConditionMarks: readonly string[];
  runId: string;
  servedRootNodeId: string;
}>): ConditionMarkRecord | null {
  if (input.runBodyBudgetStop === null) return null;
  if (input.resultConditionMarks.includes("ENVELOPE_EXHAUSTED")) return null;
  if (input.resultConditionMarks.includes("DEFECT")) return null;
  return Object.freeze({
    mark: "ENVELOPE_EXHAUSTED" as const,
    scope: "answer" as const,
    subjectRef: input.runId,
    reason: ENVELOPE_STOP_REASONS[input.runBodyBudgetStop],
    liftPath: null,
    servedRootRule: null,
    affectedNodeIds: Object.freeze([input.servedRootNodeId])
  } satisfies ConditionMarkRecord);
}

const compositionSchema = z.object({
  segments: z.array(z.object({
    segment_id: machineIdentifierSchema,
    text: z.string().trim().min(1),
    node_refs: z.array(machineIdentifierSchema),
    served_number_refs: z.array(machineIdentifierSchema)
  }).strict()).min(1).max(RUNNER_COMPOSITION_SEGMENT_CAP, "Composer output exceeds the engine segment cap")
}).strict();
/**
 * LG-A (spec 2026-10-15, L31): the writer's answer form (v4, as v3) asks for no served number ("served_number_refs is always []",
 * packages/serve/src/synthesis.ts), so a reply that left the list out has exactly one value it could have meant. The fixer
 * reads this twin, which pins it, and fills it (ONLY_VALUE_FILLED); acceptance is still `compositionSchema`'s, unchanged.
 */
const compositionFixGuide = z.object({
  segments: z.array(z.object({
    segment_id: machineIdentifierSchema,
    text: z.string().trim().min(1),
    node_refs: z.array(machineIdentifierSchema),
    served_number_refs: z.array(machineIdentifierSchema).max(0)
  }).strict()).min(1).max(RUNNER_COMPOSITION_SEGMENT_CAP)
}).strict();
// T9 retired the CONFORMANCE and post-compose-R9 organ schemas with the gates
// they served: both limbs are evaluator objection criteria now, graded in one
// EVALUATOR call whose wire shape is `evaluatorVerdictSchema` below.
/**
 * T9: the EVALUATOR organ's wire shape. One call grades the whole candidate on
 * the five criteria — the three the goal names (fairness to losers,
 * statement-label agreement, overstatement) plus the two re-routed gates
 * (restatement, citation tracing). `satisfied` is checked against the criteria
 * by `assertEvaluatorVerdict` in the serve package, so a provider cannot claim
 * satisfaction while failing a criterion.
 */
/**
 * F-SEALEDROWS-A / codex r2 B1a · THE EVALUATOR CONTRACT TEXT, exported so the
 * conformance fingerprint can hash THE THING THAT IS SENT instead of searching
 * this file for it.
 *
 * Three locators died to get here, and all three failed the same way — they
 * could resolve to something that is not this prompt. Quoting the prompt's own
 * words matched ZERO when T9 reworded it (loud). Taking the first object with a
 * `criteria` member let an unrelated schema declared earlier win (quiet).
 * Balancing braces over raw text miscounted a `}` inside a string, comment,
 * regex or template literal, and — worse — matched a COMMENTED-OUT declaration
 * after a real rename, returning an unrelated prompt with exit 0 (quiet again).
 * Text is not syntax, and every lexical approximation of syntax has an input
 * that defeats it.
 *
 * So there is no locator. The seeders import this constant and digest it; the
 * call site below sends this constant. The hashed value and the sent value are
 * the same object, which no search can be wrong about.
 *
 * V RULING 2026-09-04 is preserved exactly: the conformance slot covers the
 * EVALUATOR prompt ALONE. The writer's prompt keeps its own
 * `composerContractHash`. The text is unchanged byte for byte by this move, so
 * the sealed fingerprint VALUE is unchanged.
 *
 * EDITING THIS STRING CHANGES A SEALED REGISTER VALUE. That is the intended
 * behaviour — the fingerprint exists to make the change visible — but it means
 * both deployment registers must be re-seeded when it moves.
 */
export const EVALUATOR_CONTRACT_TEXT =
  "Return only JSON {satisfied,objection,criteria} where criteria is {fairness_to_losers,statement_label_agreement,no_overstatement,restatement,citation_tracing}, each a boolean. Set satisfied true only when every criterion is true. When satisfied is false, objection must state the objection in full; when it is true, objection must be null.";

/**
 * V-11 (RUN1): the EVALUATOR's prompt contract as it first shipped, kept as
 * history byte for byte. `EVALUATOR_CONTRACT_TEXT` is the answer form — code's
 * half — and `EVALUATOR_V1_INSTRUCTIONS` (which already shipped, inside the
 * payload's `instructions` member) is the owners' slot. Its fingerprint is the
 * `conformanceContractHash` of every register version sealed before v2 (the
 * preview's version 11 among them).
 */
export const EVALUATOR_V1_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: "serve.evaluator.v1",
  instruction: EVALUATOR_V1_INSTRUCTIONS,
  answerForm: EVALUATOR_CONTRACT_TEXT
});

/**
 * PRACTICE DEBATE 3 (2026-10-12): `serve.evaluator.v2`, what the runner sends.
 * Only the owners' instruction slot changed (owner approved 2026-10-12,
 * `EVALUATOR_INSTRUCTIONS`): the checker now also grades the reader's rule the
 * writer's `serve.synthesizer.v3` instruction states (v4 keeps that instruction). The answer form is the
 * same sealed `EVALUATOR_CONTRACT_TEXT`, so the verdict schema below is
 * unchanged. A new instruction is a new contract id, never an edit, and a new
 * `conformanceContractHash` the register must carry before the runner starts
 * (`assertRegisterPromptContractHashes`).
 */
export const EVALUATOR_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: "serve.evaluator.v2",
  instruction: EVALUATOR_INSTRUCTIONS,
  answerForm: EVALUATOR_CONTRACT_TEXT
});

/**
 * Length guidance (spec 2026-10-15 §3.2): `serve.evaluator.length.v1`, v2's instruction plus the checker's one sentence,
 * v2's answer form (so the verdict schema is unchanged). Its two targets arrive as material fields: `answer_length` (the
 * writer's) and `length` (its own reply's). Sent only for a run admitted with the length row; every other checker call
 * is v2's, byte for byte.
 */
export const EVALUATOR_LENGTH_CONTRACT_ID = "serve.evaluator.length.v1" as const;
export const EVALUATOR_LENGTH_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: EVALUATOR_LENGTH_CONTRACT_ID,
  instruction: `${EVALUATOR_INSTRUCTIONS} ${LENGTH_SENTENCE_ANSWER_CHECKER}`,
  answerForm: EVALUATOR_CONTRACT_TEXT
});
/**
 * V4 reading level (owner ruling N6, 2026-10-29): the checker told the level the writer wrote for, so it never objects to
 * plain wording or to precise terms that suit that reader. Two VARIANTS — v2's instruction, then (with its own target)
 * the length sentence, then the kernel's one reader sentence (READER_SENTENCE_ANSWER_CHECKER); v2's answer form, so the
 * verdict schema is unchanged. The level arrives as the material field `reader`. A debate asked without a level never
 * sends them: v2 or length.v1, byte for byte. OWNER WORDING — pending approval.
 */
export const EVALUATOR_READER_CONTRACT_ID = "serve.evaluator.reader.v1" as const;
export const EVALUATOR_LENGTH_READER_CONTRACT_ID = "serve.evaluator.length.reader.v1" as const;
export const EVALUATOR_READER_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: EVALUATOR_READER_CONTRACT_ID,
  instruction: `${EVALUATOR_INSTRUCTIONS} ${READER_SENTENCE_ANSWER_CHECKER}`,
  answerForm: EVALUATOR_CONTRACT_TEXT
});
export const EVALUATOR_LENGTH_READER_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: EVALUATOR_LENGTH_READER_CONTRACT_ID,
  instruction: `${EVALUATOR_INSTRUCTIONS} ${LENGTH_SENTENCE_ANSWER_CHECKER} ${READER_SENTENCE_ANSWER_CHECKER}`,
  answerForm: EVALUATOR_CONTRACT_TEXT
});
/** Shipped history: what `conformanceContractHash` sealed from length guidance until the reading level — v2, then length.v1 (108f1b29...). */
export const EVALUATOR_LENGTH_CONTRACTS_FINGERPRINT_TEXT: string = [
  promptContractFingerprintText(EVALUATOR_PROMPT_CONTRACT),
  promptContractFingerprintText(EVALUATOR_LENGTH_PROMPT_CONTRACT)
].join("\n---\n");
/**
 * What `conformanceContractHash` seals from the reading level (2026-10-29) on: every checker contract the runner sends —
 * v2, length.v1, reader.v1, then length.reader.v1 (as the writer's seal).
 */
export const EVALUATOR_CONTRACTS_FINGERPRINT_TEXT: string = [
  promptContractFingerprintText(EVALUATOR_PROMPT_CONTRACT),
  promptContractFingerprintText(EVALUATOR_LENGTH_PROMPT_CONTRACT),
  promptContractFingerprintText(EVALUATOR_READER_PROMPT_CONTRACT),
  promptContractFingerprintText(EVALUATOR_LENGTH_READER_PROMPT_CONTRACT)
].join("\n---\n");

/**
 * The fingerprints of the three prompt contracts this code SENDS, derived
 * exactly as the register's builder derives its rows
 * (`computeDevelopmentContractRows` in `./dev-deployment-register.ts`; that
 * builder keeps its own three lines on purpose, so
 * `tests/unit/f-sealedrows-a-dataflow.test.ts` can prove the row follows the
 * exported contract it imports).
 */
export function codePromptContractHashes(): Readonly<{ judge: string; composer: string; conformance: string }> {
  const digest = (text: string): string => createHash("sha256").update(text).digest("hex");
  return Object.freeze({
    judge: digest(JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT),
    composer: digest(SYNTHESIZER_CONTRACTS_FINGERPRINT_TEXT),
    conformance: digest(EVALUATOR_CONTRACTS_FINGERPRINT_TEXT)
  });
}

/** The register row each prompt fingerprint is sealed in, and the contract it names. */
const REGISTER_PROMPT_CONTRACT_ROWS = Object.freeze([
  { key: "judge", rowKey: "judgeContractHash" },
  { key: "composer", rowKey: "composerContractHash" },
  { key: "conformance", rowKey: "conformanceContractHash" }
] as const);

/**
 * PRACTICE DEBATE 3 (2026-10-12) — A PROMPT FINGERPRINT MISMATCH IS NEVER SILENT.
 * The runner records every judge, answer-writer and answer-checker call under
 * the fingerprint the REGISTER holds (`judgeContractHash`, `composerContractHash`,
 * `conformanceContractHash`), never under the one the code computes. Shipping a
 * new sealed prompt without a new register version therefore used to log the
 * new prompt's calls under the old prompt's fingerprint, with nothing red
 * anywhere. The runner's boot (main.ts) and the practice composition now call
 * this right after reading the register: a register that does not carry the
 * fingerprint of a prompt this code sends refuses the start, naming the row.
 *
 * Only the three PROMPT fingerprints are compared. `propagationContractHash`
 * and `serveContractHash` are digests of whole source files, which move with
 * any edit of those files; refusing on them would refuse every code-only
 * release, which is a separate owner decision.
 */
export function assertRegisterPromptContractHashes(
  registerHashes: Readonly<{ judge: string; composer: string; conformance: string }>,
  registerVersion: string | number | bigint
): void {
  const code = codePromptContractHashes();
  const differing = REGISTER_PROMPT_CONTRACT_ROWS.filter(({ key }) => registerHashes[key] !== code[key]);
  if (differing.length === 0) return;
  throw new TypedDomainError(
    "REGISTER_PROMPT_CONTRACT_HASH_MISMATCH",
    `Register version ${String(registerVersion)} does not carry the prompt fingerprints this code sends: `
    + differing.map(({ key, rowKey }) => `${rowKey} is ${registerHashes[key]}, the code's is ${code[key]}`).join("; ")
    + ". Publish a register version from this code and pin it in REGISTER_VERSION before starting the runner."
  );
}

/**
 * The contract with its language sentence, added at call time (never sealed: the synthesizer and evaluator fingerprints
 * exclude it). Without a lock, today's directive byte for byte; with a shaped run's lock (question-language spec
 * 2026-10-13 L6), THE one named sentence.
 */
function promptContractInArgumentLanguage(
  contract: PromptContract,
  argumentLanguageName: string,
  questionLanguage: QuestionLanguage | null = null
): PromptContract {
  return Object.freeze({
    ...contract,
    instruction: questionLanguage === null
      ? `${contract.instruction} ${argumentLanguageDirective(argumentLanguageName)}`
      : `${contract.instruction} ${questionLanguageSentence(questionLanguage)}`
  });
}

export function buildSynthesizerPromptPacket(request: SynthesizerRequest, argumentLanguageName: string): PromptPacket {
  return buildSynthesisRolePrompt(request, argumentLanguageName).packet;
}

export function buildEvaluatorPromptPacket(request: EvaluatorRequest, argumentLanguageName: string): PromptPacket {
  return buildSynthesisRolePrompt(request, argumentLanguageName).packet;
}

// codex r3 B1 part 2: EXPORTED so the schema/prompt agreement check can read the
// DECLARED criterion keys at runtime rather than scanning this file for them.
// Adding or renaming a criterion here without editing EVALUATOR_CONTRACT_TEXT is a
// real defect — providers follow the SENT prompt, so every response would omit a
// member this parser requires and the content-repair path would exhaust on a prompt
// that cannot satisfy its own schema. The test turns that red.
export const evaluatorVerdictSchema = z.object({
  satisfied: z.boolean(),
  objection: z.string().nullable(),
  criteria: z.object({
    fairness_to_losers: z.boolean(),
    statement_label_agreement: z.boolean(),
    no_overstatement: z.boolean(),
    restatement: z.boolean(),
    citation_tracing: z.boolean()
  }).strict()
}).strict().superRefine((verdict, context) => {
  // D2: a localized "none" sentinel (e.g. "niciuna") is a repairable schema
  // failure. Criteria agreement and objection text stay dev's single
  // enforcement in serve's assertEvaluatorVerdict.
  if (verdict.satisfied && verdict.objection !== null) {
    context.addIssue({ code: "custom", path: ["objection"], message: "a satisfied verdict requires the JSON null literal" });
  }
});

/**
 * Model scorecard A17 (spec §2.9) — THE SYNTHESIS PROMPT BUILDER, callable on
 * its own. Both runner closures build their packet here, and `moment:replay`
 * (`replayMoment`, acceptance/replay-moment.ts) calls this same function
 * through `captureMomentPacket` and `invokeMomentBuilder`
 * (acceptance/moment-tools.ts), so a replayed prompt is the live prompt by
 * construction. It stays in THIS module because the evaluator's contract is
 * declared here (the seeders import it and `f-sealedrows-a-dataflow` mocks that
 * export). `randomBytes` exists for the byte-equality test; production never
 * passes it. Paid plans S1a: it writes in the question's language (dev's
 * argument-language rule, D2), so the replayed prompt is the live one.
 * Question language (spec 2026-10-13 L6): with a shaped run's lock, the named
 * sentence replaces the directive and the `question_language` field rides LAST
 * (after `answer_length`); without one (null), the packet is today's, byte for byte.
 * V4 reading level (owner N6, 2026-10-29): with the run's level, the writer and the checker take their reader variant
 * and the `reader` field rides after the length fields, before `question_language`; without one (null, every V3 ask),
 * the packet is today's, byte for byte.
 */
export function buildSynthesisRolePrompt(
  request: SynthesizerRequest | EvaluatorRequest,
  argumentLanguageName: string,
  randomBytes?: (size: number) => Buffer,
  length: RoleLength | null = null,
  questionLanguage: QuestionLanguage | null = null,
  readingLevel: ReadingLevel | null = null
): FramedPrompt {
  // Length guidance (spec 2026-10-15 §3.2): the writer with a target takes its length variant; the checker takes its own
  // only with its own target (`ownWords`, a run admitted with the length row). Every other call: today's packet.
  const writerLengthed = request.role === "SYNTHESIZER" && length !== null;
  const checkerLengthed = request.role === "EVALUATOR" && length !== null && length.ownWords !== null;
  const told = readingLevel !== null;
  // Web search (W4-1; design §7.1 item 7): a lengthed writer whose digest carries a cited extract takes its sources variant
  // (the extract rides on its node). Without one (no packs, nothing cited), today's contract, byte for byte.
  const sourced = writerLengthed && digestCitesExtracts(request.digest);
  // W4-7: the checker reads the very extracts the writer read (the same digest), under its own sources variant: the
  // checker's instruction unchanged, so it never objects to a source it was not shown. None cited: today's packet.
  const checkerSourced = checkerLengthed && digestCitesExtracts(request.digest);
  if (request.role === "SYNTHESIZER" && !writerLengthed && digestCitesExtracts(request.digest)) {
    // Engine 2, the only engine that reads packs, always tells the length: an unlengthed writer with extracts is a defect.
    throw new TypedDomainError("SYNTHESIZER_SOURCES_UNLENGTHED", "A writer that reads extracts is always told its length");
  }
  if (request.role === "EVALUATOR" && !checkerLengthed && digestCitesExtracts(request.digest)) {
    // The same for its checker: engine 2 always tells it its own length; one sent the extracts blind would be a defect.
    throw new TypedDomainError("EVALUATOR_SOURCES_UNLENGTHED", "A checker that reads extracts is always told its length");
  }
  // V-MINIMUM-PAYLOAD: the one projection, applied once; a length variant only appends its own fields after it.
  const material = toSynthesisPromptMaterial(request, { checkerReadsExtracts: checkerSourced });
  return buildFramedPrompt({
    contract: promptContractInArgumentLanguage(
      request.role === "SYNTHESIZER"
        ? (sourced
          ? (told ? SYNTHESIZER_LENGTH_READER_SOURCES_PROMPT_CONTRACT : SYNTHESIZER_LENGTH_SOURCES_PROMPT_CONTRACT)
          : writerLengthed
          ? (told ? SYNTHESIZER_LENGTH_READER_PROMPT_CONTRACT : SYNTHESIZER_LENGTH_PROMPT_CONTRACT)
          : (told ? SYNTHESIZER_READER_PROMPT_CONTRACT : SYNTHESIZER_PROMPT_CONTRACT))
        : (checkerSourced
          ? (told ? EVALUATOR_LENGTH_READER_SOURCES_PROMPT_CONTRACT : EVALUATOR_LENGTH_SOURCES_PROMPT_CONTRACT)
          : checkerLengthed
          ? (told ? EVALUATOR_LENGTH_READER_PROMPT_CONTRACT : EVALUATOR_LENGTH_PROMPT_CONTRACT)
          : (told ? EVALUATOR_READER_PROMPT_CONTRACT : EVALUATOR_PROMPT_CONTRACT)),
      argumentLanguageName,
      questionLanguage
    ),
    // The language field wraps the ONE projection (and the length and reader fields after it): it rides LAST; with no
    // lock `withQuestionLanguageField` returns the same array, and with no level `withReaderField` does: today's bytes.
    material: withQuestionLanguageField(withReaderField(
      writerLengthed ? [...material, answerLengthField(length)]
        : checkerLengthed ? [...material, answerLengthField(length),
          lengthGuidanceField(length.ownWords!, length.languageCode, length.charactersPerWord)]
          : material,
      readingLevel),
      questionLanguage),
    ...(randomBytes === undefined ? {} : { randomBytes })
  });
}

/**
 * Spec §3.3 step 8: the writer's call bound is max(sealed bound, the answer length's writerBound) — never under the
 * sealed bound, never under the row's writer bound. Null (no shape): the sealed bound itself, the same object.
 */
export function shapeWriterBound(bound: CallBound, writerBound: number | null): CallBound {
  if (writerBound === null) return bound;
  if (!Number.isSafeInteger(writerBound) || writerBound < 1) throw new TypeError("SHAPE_WRITER_BOUND_INVALID");
  if (writerBound <= bound.tokenCeiling) return bound;
  return Object.freeze({ ...bound, tokenCeiling: writerBound });
}

/**
 * Length guidance (spec 2026-10-15 §3.3; INTERFACE §5.6): a debate step's call bound sized from the run's frozen numbers,
 * max(today, thinking room + runaway x words x tokens per word), the raise clamped to 32,768; never below today's. Row
 * absent (null), and every step sized elsewhere (the story: LG-D; the map: map-stage.ts; the structure repair: LG-A),
 * the bound itself, the same object.
 */
export function guidedCallBound(bound: CallBound, step: LengthCallStep, guidance: LengthGuidance | null): CallBound {
  if (guidance === null || !(LENGTH_GUIDANCE_STEPS as readonly string[]).includes(step)) return bound;
  const tokenCeiling = lengthGuidanceAllowanceTokens(guidance, step as LengthGuidanceStep, bound.tokenCeiling);
  return tokenCeiling === bound.tokenCeiling ? bound : Object.freeze({ ...bound, tokenCeiling });
}

/**
 * Length guidance (spec 2026-10-15 §3.2): one step's target for a judge, panel or review call, spread into the call's
 * input, from a run's receipt `length` and its stored language tag; nothing without the receipt's `length` (today's
 * request, byte for byte). The run's own calls and the review catch-up both use it (Task 12 review 3).
 */
export function lengthGuideFrom(guidance: LengthGuidance | null, step: LengthGuidanceStep, languageCode: string):
  Readonly<{ length?: LengthGuide }> {
  return guidance === null ? {}
    : { length: Object.freeze({ words: guidance.steps[step], languageCode, charactersPerWord: guidance.charactersPerWord }) };
}

/**
 * What a synthesis call is told about length (INTERFACE §5.4): the writer's target (`answer_length`), the checker's own
 * reply target (`ownWords`, LG-C2), the run's language tag (zh / ja / th name characters) and the row's factors. A run
 * without the length row but with the shape passes the shape's words with `languageCode: null`: today's "about N words".
 */
export type RoleLength = Readonly<{
  answerWords: number; ownWords: number | null; languageCode: string | null; charactersPerWord: CharactersPerWord;
}>;

/** The writer's `answer_length` field from a RoleLength: today's `synthesizerAnswerLengthField` text when it names words. */
function answerLengthField(length: RoleLength): Readonly<{ name: "answer_length"; content: string }> {
  return Object.freeze({ name: "answer_length", content: lengthGuidanceText(length.answerWords, length.languageCode, length.charactersPerWord) });
}

/** A17: the classification a live synthesis call applies, exported for replay (LG-A: the writer through its fix guide, as live). */
export function classifySynthesisRoleContent(role: SynthesisRoleName, content: string, reply?: ModelReplyFacts): ContentClassification {
  return role === "SYNTHESIZER"
    ? classifyStructuredContent(content, compositionSchema, reply, compositionFixGuide)
    : classifyStructuredContent(content, evaluatorVerdictSchema, reply);
}

/**
 * FAIR-01 (DR-140(b)): the SECOND real maker's leg. When configured, the
 * critic maker judges the strongest genuine counter-position through the same
 * ruled JUDGE organ, and the counter joins the answer graph as a first-class
 * defeater node with an attack edge — a rival judgement whose independence is
 * carried by recorded per-artifact maker lineage. Deliberately NOT the S08
 * CROSS critique-packet instrument: DR-141(4) rules that a run carrying
 * critique packets REFUSES at terminal (Q42 `critic_agrees` has no recorded
 * shape) until V rules the recording migration. When absent, the runner stays
 * honestly single-node (DR-137 mono-model runs remain lawful; DR-143 clause 1
 * keeps the >1-maker law run-level, enforced on the acceptance debate).
 */
export interface RunnerCritiqueSettings {
  readonly provider: ProviderGateway;
  readonly providerRef: string;
  readonly maker: string;
}

/**
 * S2-2 / T3 — the sealed T16 panel inputs as the runner consumes them. Every
 * member is READ from a register row by the deployment's boot; the runner binds
 * identifiers only and never restates a value (T16 consumer discipline).
 */
export interface RunnerPanelPolicy {
  readonly registerVersion: number;
  readonly dispersionScale: number;
  readonly repeatedFamilyMultiplier: number;
  readonly disagreementThreshold: number;
  /** The sealed band vocabulary's one-step-down map, total over the band order. */
  readonly oneStepDown: Readonly<Record<string, string>>;
  readonly providerFamilies: readonly {
    readonly familyRef: string;
    readonly providerRefs: readonly string[];
  }[];
  /** The sealed reason an unmapped provider carries; UNKNOWN is discount-exempt. */
  readonly unmappedReason: string;
  readonly sourceRefs: Readonly<Record<string, string>>;
}

/**
 * S6-1 / T11 — the sealed T16 verdict-label inputs as the runner consumes them.
 * Identifiers and provenance only: no member below is ever restated in code.
 */
export interface RunnerVerdictLabelPolicy {
  readonly registerVersion: number;
  readonly gamma: number;
  readonly highCut: number;
  readonly lowCut: number;
  readonly disagreementThreshold: number;
  readonly sourceRefs: Readonly<Record<string, string>>;
}

/**
 * S6-2 / T9: the sealed T16 synthesis-role family as the runner consumes it.
 *
 * The two role refs are NAMED PROVIDER IDENTITIES chosen by ruling J8 — never
 * by this file, and never by `#1 in the configured list`. `identicalRoleRefs`
 * is carried, not re-derived: T16's reader already compared them and printed
 * the startup warning (J7), and re-comparing here would be a second opinion
 * about a sealed fact.
 */
export interface RunnerSynthesisRolePolicy {
  readonly registerVersion: number;
  readonly synthesizerRoleRef: string;
  readonly evaluatorRoleRef: string;
  readonly evaluatorLoopMaxRounds: number;
  readonly identicalRoleRefs: boolean;
  /**
   * W10/3: the SEALED cost bound for each synthesis role, read from the T16
   * register family by the deployment's boot and handed here whole.
   *
   * REQUIRED, not optional, and that is the point: until this field existed the
   * synthesizer was handed COMPOSER's bound and the evaluator CONFORMANCE's —
   * two organs T9 retired, both at 60_000ms against the JUDGE's 180_000. An
   * optional field would have let a deployment keep borrowing them silently;
   * required makes every settings constructor a compile error until it says
   * which bound the role spends, which is the same guard board F33 chose for
   * `synthesisRolePolicy` itself.
   */
  readonly synthesizerBound: CallBound;
  readonly evaluatorBound: CallBound;
  readonly sourceRefs: Readonly<Record<string, string>>;
}

/**
 * confirm-item 5: the visible marks a degraded panel leaves on the node's
 * receipt. A partial panel PROCEEDS with the voices that parsed and says so;
 * a panel whose every non-author member failed is never allowed to look like a
 * clean self-grade.
 */
export const PANEL_PARTIAL_MARK = "PANEL-PARTIAL" as const;
export const PANEL_DEGRADED_SINGLE_VOICE_MARK = "PANEL-DEGRADED-SINGLE-VOICE" as const;
/** J13(b): both are canonical `CONDITION_MARKS` members, not runner-local strings. */
export type PanelDegradationMark =
  | typeof PANEL_PARTIAL_MARK
  | typeof PANEL_DEGRADED_SINGLE_VOICE_MARK;

type JudgePanelNote = Awaited<ReturnType<typeof runJudgePanel>>["notes"][number];

/**
 * confirm-item 5 and A15d (controller carry 10) — the marks and the reason a
 * panel's LOST voices earn. Two notes are lost paid voices: a member that fell
 * over (`MEMBER_FAILED`), and a seat whose answer came back from the author's
 * own maker or route and was refused after the call
 * (`PRODUCER_GRADING_REFUSED_AFTER_CALL`, A15c). The author's own seat skipped
 * before any call (`PRODUCER_GRADING_FORBIDDEN`) is expected and lost nothing.
 * The reason names WHICH members were lost and how — a disclosure that says
 * only "partial" tells a reader nothing they can act on.
 *
 * Paid plans S1a: dev's Task M2 rule (a panel a spend stop cut short is
 * PANEL-PARTIAL and names the stop) and B9c's (a seat left out for money names
 * the stop's own code, once) live here too, so every panel of an assigned run
 * and of a legacy one is disclosed by the one function.
 */
export function panelDegradationOf(
  nonAuthorVoices: number,
  notes: readonly JudgePanelNote[],
  spendStop: EnvelopeStopKind | null = null
): { readonly marks: readonly PanelDegradationMark[]; readonly panelFailureReason: string | null } {
  // The lost voices (the scorecard's two kinds). Named as dev's M2 names them:
  // tests/architecture/v28-serve-decision-wiring.test.ts pins the PANEL-PARTIAL
  // statement below, once in this file, by this name. B9c's SPEND_REFUSED seat
  // (a MEMBER_FAILED note) is a lost voice like any other.
  const memberFailures = notes.filter((note) => note.kind === "MEMBER_FAILED" || note.kind === "PRODUCER_GRADING_REFUSED_AFTER_CALL");
  const marks: PanelDegradationMark[] = [];
  if (nonAuthorVoices === 0) marks.push(PANEL_DEGRADED_SINGLE_VOICE_MARK);
  else if (memberFailures.length > 0 || spendStop !== null) marks.push(PANEL_PARTIAL_MARK);
  // The reason names WHICH members were lost and how. B9: a seat left out for
  // money names the stop's own code, once, exactly as a stop on the first root's
  // panel does (the honesty drawer's `panelSpendStopKind` reads it the same way:
  // the budget). Task M2: a panel a spend stop cut short also names the stop,
  // which is why the members after it never spoke.
  const reasons = [
    ...memberFailures.filter((note) => note.failureKind !== "SPEND_REFUSED")
      .map((note) => note.kind === "PRODUCER_GRADING_REFUSED_AFTER_CALL"
        ? `${note.memberRole}: ${note.failureKind} (answered by ${note.answeringMemberRole})`
        : `${note.memberRole}: ${note.failureKind}`),
    ...new Set(memberFailures
      .filter((note) => note.kind === "MEMBER_FAILED" && note.failureKind === "SPEND_REFUSED")
      .map((note) => note.reason)),
    ...(spendStop === null ? [] : [ENVELOPE_STOP_REASONS[spendStop]])
  ];
  return Object.freeze({
    marks: Object.freeze(marks),
    panelFailureReason: reasons.length === 0 ? null : reasons.join("; ")
  });
}

/**
 * A15d (controller carry 15) — the panel notes as the reduced judgement's
 * `disagreement.panel.notes` stores them. The post-call refusal keeps the maker
 * that ANSWERED beside the seat it answered for; every other note keeps its
 * exact stored shape.
 */
export function panelNoteRecords(notes: readonly JudgePanelNote[]): readonly Readonly<Record<string, string>>[] {
  return Object.freeze(notes.map((note) => Object.freeze(note.kind === "PRODUCER_GRADING_REFUSED_AFTER_CALL"
    ? {
      memberRole: note.memberRole,
      answeringMemberRole: note.answeringMemberRole,
      kind: note.kind,
      failureKind: note.failureKind,
      reason: note.reason
    }
    : {
      memberRole: note.memberRole,
      kind: note.kind,
      failureKind: note.failureKind,
      reason: note.reason
    })));
}

/** One node's panel degradation, bound to the node id the graph minted. */
interface PanelDegradationRecord {
  readonly subjectRef: string;
  readonly mark: PanelDegradationMark;
  readonly reason: string;
}

/**
 * Owner ruling 2026-10-10 — "shuffled per debate, then taken in turn". Each
 * maker's place in one debate's reviewer circle: a key seeded by the run id
 * alone (no clock, no Math.random), so the same debate always draws the same
 * circle and different debates draw different ones. Sorting by a seeded key is
 * a seeded shuffle that does not depend on the order the panel lists its
 * makers in, and a maker missing from one node's candidates (down, or its
 * seat's member filtered) does not reorder the others.
 */
function reviewerTurnKey(runId: string, maker: string): string {
  return createHash("sha256")
    .update(JSON.stringify(["debateai:reviewer-turn-order:v1", runId, maker]), "utf8")
    .digest("hex");
}

const compareReviewerTurn = (
  left: { readonly key: string; readonly maker: string },
  right: { readonly key: string; readonly maker: string }
): number => left.key < right.key ? -1 : left.key > right.key ? 1 : left.maker < right.maker ? -1 : left.maker > right.maker ? 1 : 0;

/** One debate's reviewer circle: the distinct makers in their seeded order. */
export function reviewerTurnOrder(runId: string, makers: readonly string[]): readonly string[] {
  return Object.freeze([...new Set(makers)]
    .map((maker) => ({ maker, key: reviewerTurnKey(runId, maker) }))
    .sort(compareReviewerTurn)
    .map((entry) => entry.maker));
}

/**
 * The reviewer of one node: always a different maker from its author, taken
 * IN TURN round this debate's seeded circle (`reviewerTurnOrder`). The turn
 * after the author's latest recorded reviewer is the next maker clockwise that
 * is not the author; an author with no review yet starts at the maker after
 * itself, so a debate's first reviews go once round the whole circle and every
 * maker reviews. One author's reviews therefore spread over the other makers
 * to within one review of each other.
 *
 * A pure function of (run, author, candidate makers, latest reviewer): the only
 * moving input is the latest reviewer, which changes only when a review for
 * that author LANDS — and a reviewed node is never reviewed again — so a
 * retried node is given the same reviewer. Of several candidates of the chosen
 * maker (two refs of one model), the first listed is taken, as before.
 */
export function selectDifferentMakerReviewer<T extends { readonly maker: string }>(
  runId: string,
  authorMaker: string,
  configuredMakers: readonly T[],
  latestReviewerMaker: string | null = null
): T {
  const candidates = configuredMakers.filter((candidate) => candidate.maker !== authorMaker);
  if (candidates.length === 0) {
    throw new TypedDomainError(
      "DIFFERENT_MAKER_REVIEWER_UNAVAILABLE",
      `No configured maker differs from node author ${authorMaker}`
    );
  }
  const circle = [...new Set(candidates.map((candidate) => candidate.maker))]
    .map((maker) => ({ maker, key: reviewerTurnKey(runId, maker) }))
    .sort(compareReviewerTurn);
  // The place the turn moves on from: the latest reviewer's, or the author's own
  // when it has none (or the latest is the author's maker, which cannot review).
  const from = latestReviewerMaker === null || latestReviewerMaker === authorMaker ? authorMaker : latestReviewerMaker;
  const fromEntry = { maker: from, key: reviewerTurnKey(runId, from) };
  const next = circle.find((entry) => compareReviewerTurn(entry, fromEntry) > 0) ?? circle[0]!;
  return candidates.find((candidate) => candidate.maker === next.maker)!;
}

/**
 * P8/DR-074: the raw deployment `scoringOperator` register row, resolved
 * through the SHIPPED chain (resolveScoringOperator) at the point of use. The
 * VALUE is V's at DR-023 — a missing row is a typed loud stop, never a
 * literal (AC-76/DR-039).
 */
export interface ScoringOperatorRegisterInput {
  readonly deploymentRowValue: unknown;
  readonly registerRef: string;
}

export interface RunDeathPolicy {
  readonly cooldownMs: number;
  readonly finalRetryAttempts: number;
  readonly maxCooldownHoldsPerRun: number;
}

export interface HoldProgressEvent {
  readonly kind: "node.retrying" | "ledger.could_not_do";
  readonly state: "COOLDOWN_HOLD" | "COOLDOWN_RETRY" | "MAKER_POSITION_HALTED" | "EXPANSION_HALTED" | "REVIEW_HALTED";
  readonly runId: string;
  readonly callSiteKey: string;
  readonly parentNodeId: string | null;
  readonly holdMs: number;
  readonly holdUntil: string | null;
  readonly attemptsSpent: number;
  readonly transportOutcome: "TIMED_OUT" | "FAILED";
  readonly plannedLegCount: number;
}

export interface HoldRecorder {
  countCooldownHolds(runId: string): Promise<number>;
  /**
   * Parallel AI calls (spec 2026-10-12 §2.3): takes one of the run's cooldown
   * holds, or refuses (false) when the run already holds `cap`. Present, it
   * replaces `withCooldownRetry`'s "count, then compare", which two sites
   * failing together would both pass. `reservingHoldRecorder` supplies it.
   */
  reserveHold?(runId: string, cap: number): Promise<boolean>;
  record(event: HoldProgressEvent): Promise<void>;
  wait(cooldownMs: number): Promise<void>;
}

/**
 * Parallel AI calls (spec 2026-10-12 §2.3) — THE RUN-WIDE HOLD CAP UNDER
 * CONCURRENT FAILURES. Wraps a recorder with an in-memory reservation per run:
 * `reserveHold` counts its hold as reserved synchronously, BEFORE it reads the
 * run's recorded holds, and admits it iff recorded + reserved <= cap, where
 * reserved is the count it saw when it reserved (itself included). Refused, it
 * releases at once; admitted, it stays reserved until the hold's COOLDOWN_HOLD
 * record has committed (or failed), when the database count takes over.
 *
 * The reserved count is the one taken at reservation, not one read after the
 * count returns: a hold that commits and releases while this one's count is
 * being read may be missing from that count, and would then be in neither
 * number. Taken at reservation, the later of two reservations always sees the
 * earlier (reserved, or by then recorded — at worst counted twice, which only
 * refuses). One runner process owns a claimed debate, so the count is exact.
 */
export function reservingHoldRecorder(recorder: HoldRecorder): HoldRecorder {
  const reserved = new Map<string, number>();
  const release = (runId: string): void => {
    const held = reserved.get(runId) ?? 0;
    if (held <= 1) reserved.delete(runId);
    else reserved.set(runId, held - 1);
  };
  return Object.freeze({
    countCooldownHolds: (runId: string) => recorder.countCooldownHolds(runId),
    reserveHold: async (runId: string, cap: number): Promise<boolean> => {
      const held = (reserved.get(runId) ?? 0) + 1;
      reserved.set(runId, held);
      let recorded: number;
      try {
        recorded = await recorder.countCooldownHolds(runId);
      } catch (error) {
        release(runId);
        throw error;
      }
      if (recorded + held <= cap) return true;
      release(runId);
      return false;
    },
    record: async (event: HoldProgressEvent): Promise<void> => {
      if (event.kind !== "node.retrying" || event.state !== "COOLDOWN_HOLD") return recorder.record(event);
      try {
        await recorder.record(event);
      } finally {
        release(event.runId);
      }
    },
    wait: (cooldownMs: number) => recorder.wait(cooldownMs)
  });
}

/**
 * Parallel AI calls (spec 2026-10-12 §2.1) — A REPLY'S PARENT, SAVED LATER. A support/attack reply and a
 * cross-exchange start their author call once the parent's AUTHOR call has returned (they need only its text), so the
 * parent's node — whose id its save mints — may not exist yet when the reply's call fails. `saved` is that id once
 * the parent is saved, or null when it never is (the reply is then dropped unsaved). Every record that names the
 * parent waits for it (`laterParentHold`), so it names the node the serial run's record names.
 */
interface LaterParentNode {
  readonly saved: Promise<string | null>;
}

/**
 * Parallel AI calls, ruling R26b — THE CHAIN STEP A MODEL CALL BELONGS TO: its place in today's serial order (the
 * runner's `ChainRank`), so a member that sits out can be placed where today's loop would first have seen it.
 */
const chainStageScope = new AsyncLocalStorage<{ readonly rank: readonly number[] }>();

/** The hold recorder of one site whose parent is saved later: each record waits for the parent's id and names it. */
function laterParentHold(recorder: HoldRecorder, parent: LaterParentNode): HoldRecorder {
  const reserve = recorder.reserveHold;
  return Object.freeze({
    countCooldownHolds: (runId: string) => recorder.countCooldownHolds(runId),
    ...(reserve === undefined ? {} : { reserveHold: (runId: string, cap: number) => reserve.call(recorder, runId, cap) }),
    record: async (event: HoldProgressEvent): Promise<void> => recorder.record({ ...event, parentNodeId: await parent.saved }),
    wait: (cooldownMs: number) => recorder.wait(cooldownMs)
  });
}

export interface HaltedExpansionRecord {
  readonly callSiteKey: string;
  readonly parentNodeId: string | null;
  readonly plannedLegCount: number;
  readonly terminalTransportOutcome: "TIMED_OUT" | "FAILED";
  readonly lastLedgerEntryRef: string;
  /**
   * R22 (owner ruling 2026-10-29): present when the leg was given up because its author's reply was refused after the
   * gateway's repairs (`JudgeContentRefusedError`), not because its transport died; the outcome is then the refused
   * attempt's FAILED row. Absent on every transport halt, whose record is today's to the byte.
   *
   * OWN_ERROR (own-error-skip.ts): the leg's author turn was given up because our own code failed in it, as an AI that could
   * not answer is. Its outcome is FAILED; no ledger row need exist for it (`OWN_ERROR_LEDGER_ENTRY_REF`).
   */
  readonly haltedBy?: "CONTENT_REFUSED" | "OWN_ERROR";
}

/**
 * The ledger reference a halt for an error of ours carries, in place of a row: the error may come before any call was recorded,
 * and when it comes after one, the runner does not look that row up. Nothing reads a halted record's ledger reference back (its
 * answer mark and its progress row name no ledger row); the site's attempts are counted off the ledger instead
 * (`ownErrorAttemptsSpent`, `siteAttemptsSpent`).
 */
export const OWN_ERROR_LEDGER_ENTRY_REF = "OWN_ERROR_NOT_ON_LEDGER" as const;
/** The same, for a one-company debate's review given up with nobody left to ask: no one row is its cause, and nothing reads it back. */
const NO_REVIEWER_LEDGER_ENTRY_REF = "NO_REVIEWER_LEFT_NOT_ON_LEDGER" as const;

/**
 * The answer's class-N record for one halted leg: the branch under `parentNodeId` was never authored. A transport halt
 * keeps today's reason; a leg given up for its refused content (R22) never claims a transport failure, and carries the
 * coded reason the story is never handed (`CONTENT_REFUSED_HALT_REASON`) until the owner approves its words; nor does a
 * leg given up for an error of ours (`OWN_ERROR_HALT_REASON`). The mark, its lift path and what the page says are the same.
 */
export function haltedExpansionConditionRecord(record: HaltedExpansionRecord): ConditionMarkRecord {
  return Object.freeze({
    mark: "UNAUTHORED-BRANCH-HALTED",
    scope: "node",
    subjectRef: record.parentNodeId!,
    reason: record.haltedBy === "CONTENT_REFUSED"
      ? CONTENT_REFUSED_HALT_REASON
      : record.haltedBy === "OWN_ERROR"
        ? OWN_ERROR_HALT_REASON
        : "Expansion halted after transport exhaustion; no node was authored to hide or reveal",
    liftPath: "Retry the halted authoring call in a new run",
    servedRootRule: null,
    affectedNodeIds: Object.freeze([record.parentNodeId!]),
    callSiteKey: record.callSiteKey,
    plannedLegCount: record.plannedLegCount,
    terminalTransportOutcome: record.terminalTransportOutcome,
    hiddenStrength: null,
    hiddenScoreThreshold: null,
    hiddenScoreThresholdSourceRef: null,
    excludedFromServedNumber: null
  });
}

export function remainingProviderAttempts(maxAttempts: number, consumed: number): number {
  return maxAttempts - consumed;
}

export async function withCooldownRetry<T>(input: {
  readonly runId: string;
  readonly callSiteKey: string;
  readonly parentNodeId: string | null;
  readonly plannedLegCount: number;
  readonly baseMaxAttempts: number;
  readonly failureScope: "MAKER_POSITION" | "EXPANSION" | "REVIEW";
  readonly policy: RunDeathPolicy;
  readonly hold: HoldRecorder;
  readonly attempt: (maxAttempts: number) => Promise<T>;
  /**
   * Model scorecard A15d (controller carry 3). DR-184-v5 provisions ONE
   * post-cooldown final retry per SITE — `2 * judge + final` across a seat's
   * two keys — but route health is re-probed at every claim, so a resumed pass
   * can seat the site's other member, whose key still holds a final retry of
   * its own. An assigned run's caller asks the ledger here whether the site's
   * OTHER seat key already spent one; if it did, the site halts on this
   * sequence's failure, with no hold and no wait. Absent (every legacy run),
   * the final retry is granted exactly as before.
   */
  readonly finalRetryPermitted?: () => Promise<boolean>;
  /**
   * Model scorecard A16a (controller ruling on concern 2): the site's TRUE
   * attempts, every seat key at the site counted off the ledger. A seat that
   * switched to its backup spent on TWO keys, and each error carries only its
   * own sequence, so an assigned run's hold and halt records read this instead.
   * Absent (every legacy run), they count the errors' attempts exactly as before.
   */
  readonly siteAttemptsSpent?: () => Promise<number>;
  /**
   * Run resilience (spec 2026-10-12, fix (d); ruling R-a): a failure after which the cooldown hold and the final
   * retry would only ask a member that now sits out the rest of the run — a call that ended in the vendor's gate-proven
   * unbilled refusal (review amendment R-d: never the gate's own), an unavailable gate, or a member already sitting
   * out, each seen through the run's sit-out book (`RunSitOutBook.haltsAtOnce`). Such a failure HALTS at
   * once: no ten-minute hold, no final retry. Absent (hosted, local, every direct caller), every failure keeps
   * today's path.
   */
  readonly haltsAtOnce?: (error: ProviderCallFailedError) => boolean;
  /**
   * R22 (owner ruling 2026-10-29, slip-recovery step 4): a leg whose author's reply was refused after the gateway's
   * whole repair chain (`JudgeContentRefusedError`: code salvage, the patch follow-up, the full re-ask its allowance
   * leaves) HALTS like a dead transport, so one author's format slip never fails the debate. No hold and no final
   * retry: asking again is what that chain already did. The runner sets it for a reply or a cross-exchange only (a leg
   * with a parent); absent (a root, a review, every direct caller), a refusal travels unchanged, as today.
   */
  readonly haltsOnContentRefusal?: boolean;
  /**
   * An error of our own in this AI's turn (own-error-skip.ts): told every failure that is neither a refusal this site halts
   * on nor a vendor's failure, it answers whether the turn is skipped, and then alarms the team itself. A skipped turn HALTS
   * at once, as an AI that could not answer: no hold, no final retry, its record FAILED with `haltedBy` OWN_ERROR. Absent
   * (root 0, a root the debate cannot do without, every direct caller), every such failure travels unchanged, as today.
   */
  readonly skipsOnOwnError?: (error: unknown) => boolean;
  /**
   * The site's attempts as the ledger holds them, for the halt of a turn skipped for an error of ours: the error carries no
   * count, and the turn may have spent a billed attempt before it (an assigned site reads `siteAttemptsSpent` instead).
   * Absent, the errors' own counts: none for an error of ours on the first sequence.
   */
  readonly ownErrorAttemptsSpent?: () => Promise<number>;
}): Promise<
  | { readonly kind: "AUTHORED"; readonly value: T }
  | { readonly kind: "HALTED"; readonly record: HaltedExpansionRecord }
> {
  const spent = async (fromErrors: number): Promise<number> =>
    input.siteAttemptsSpent === undefined ? fromErrors : await input.siteAttemptsSpent();
  /** The refusal this site may be given up on, or null when the failure must travel (R22). */
  const contentRefusal = (error: unknown): JudgeContentRefusedError | null =>
    input.haltsOnContentRefusal === true && error instanceof JudgeContentRefusedError ? error : null;
  /** A refused reply ends as its refused attempt's FAILED row, which the gateway's refusal names (R22). */
  const refusedAs = (error: JudgeContentRefusedError) => Object.freeze({
    lastOutcome: "FAILED" as const, lastLedgerEntryRef: error.refusal.lastLedgerEntryRef, haltedBy: "CONTENT_REFUSED" as const
  });
  /** Whether this failure is an error of ours that skips this AI's turn (never a vendor's failure, which keeps its path). */
  const ownErrorSkipped = (error: unknown): boolean =>
    input.skipsOnOwnError !== undefined && !(error instanceof ProviderCallFailedError) && input.skipsOnOwnError(error);
  /** A turn skipped for an error of ours ends FAILED, with no ledger row to name. */
  const ownErrorAs = Object.freeze({
    lastOutcome: "FAILED" as const, lastLedgerEntryRef: OWN_ERROR_LEDGER_ENTRY_REF, haltedBy: "OWN_ERROR" as const
  });
  const halted = async (error: Readonly<{
    lastOutcome: "TIMED_OUT" | "FAILED"; lastLedgerEntryRef: string; haltedBy?: "CONTENT_REFUSED" | "OWN_ERROR";
  }>, attemptsSpent: number) => {
    const record: HaltedExpansionRecord = Object.freeze({
      callSiteKey: input.callSiteKey,
      parentNodeId: input.parentNodeId,
      plannedLegCount: input.plannedLegCount,
      terminalTransportOutcome: error.lastOutcome,
      lastLedgerEntryRef: error.lastLedgerEntryRef,
      ...(error.haltedBy === undefined ? {} : { haltedBy: error.haltedBy })
    });
    await input.hold.record({
      kind: "ledger.could_not_do",
      state: input.failureScope === "EXPANSION"
        ? "EXPANSION_HALTED"
        : input.failureScope === "REVIEW" ? "REVIEW_HALTED" : "MAKER_POSITION_HALTED",
      runId: input.runId,
      callSiteKey: input.callSiteKey,
      parentNodeId: input.parentNodeId,
      holdMs: input.policy.cooldownMs,
      holdUntil: null,
      attemptsSpent: await spent(attemptsSpent),
      transportOutcome: error.lastOutcome,
      plannedLegCount: input.plannedLegCount
    });
    return { kind: "HALTED" as const, record };
  };
  const finalAttempt = async (error: ProviderCallFailedError) => {
    try {
      return {
        kind: "AUTHORED" as const,
        value: await input.attempt(input.baseMaxAttempts + input.policy.finalRetryAttempts)
      };
    } catch (retryError) {
      const refused = contentRefusal(retryError);
      if (refused !== null) return halted(refusedAs(refused), error.attempts + refused.refusal.attempts);
      if (ownErrorSkipped(retryError)) {
        return halted(ownErrorAs, input.ownErrorAttemptsSpent === undefined ? error.attempts : await input.ownErrorAttemptsSpent());
      }
      if (!(retryError instanceof ProviderCallFailedError)) throw retryError;
      return halted(retryError, error.attempts + retryError.attempts);
    }
  };
  try {
    return { kind: "AUTHORED", value: await input.attempt(input.baseMaxAttempts) };
  } catch (error) {
    const refused = contentRefusal(error);
    if (refused !== null) return halted(refusedAs(refused), refused.refusal.attempts);
    if (ownErrorSkipped(error)) return halted(ownErrorAs, input.ownErrorAttemptsSpent === undefined ? 0 : await input.ownErrorAttemptsSpent());
    if (!(error instanceof ProviderCallFailedError)) throw error;
    if (input.haltsAtOnce?.(error) === true) return halted(error, error.attempts);
    if (input.finalRetryPermitted !== undefined && !(await input.finalRetryPermitted())) {
      return halted(error, error.attempts);
    }
    // DR-186(8): review gets every ruled provider attempt plus the final
    // attempt, but never holds the in-run loading page open.
    if (input.failureScope === "REVIEW") return finalAttempt(error);
    let holdUntil: string;
    let heldAttempts: number;
    if (input.hold.reserveHold !== undefined) {
      // Parallel AI calls (spec 2026-10-12 §2.3): the reservation is taken
      // last, so nothing that can fail lies between it and the COOLDOWN_HOLD
      // record that releases it. Refused, the site keeps its final attempt.
      heldAttempts = await spent(error.attempts);
      if (!(await input.hold.reserveHold(input.runId, input.policy.maxCooldownHoldsPerRun))) return finalAttempt(error);
      holdUntil = new Date(Date.now() + input.policy.cooldownMs).toISOString();
    } else {
      const holds = await input.hold.countCooldownHolds(input.runId);
      // DR-184/C-1: the run-wide cap bounds waiting only. It must never eat the
      // final attempt that the structural ceiling provisions at every site.
      if (holds >= input.policy.maxCooldownHoldsPerRun) return finalAttempt(error);
      holdUntil = new Date(Date.now() + input.policy.cooldownMs).toISOString();
      heldAttempts = await spent(error.attempts);
    }
    await input.hold.record({
      kind: "node.retrying",
      state: "COOLDOWN_HOLD",
      runId: input.runId,
      callSiteKey: input.callSiteKey,
      parentNodeId: input.parentNodeId,
      holdMs: input.policy.cooldownMs,
      holdUntil,
      attemptsSpent: heldAttempts,
      transportOutcome: error.lastOutcome,
      plannedLegCount: input.plannedLegCount
    });
    await input.hold.wait(input.policy.cooldownMs);
    await input.hold.record({
      kind: "node.retrying",
      state: "COOLDOWN_RETRY",
      runId: input.runId,
      callSiteKey: input.callSiteKey,
      parentNodeId: input.parentNodeId,
      holdMs: input.policy.cooldownMs,
      holdUntil,
      attemptsSpent: heldAttempts,
      transportOutcome: error.lastOutcome,
      plannedLegCount: input.plannedLegCount
    });
    return finalAttempt(error);
  }
}

function snapshotWithoutNodes(snapshot: EvaluationSnapshot, excluded: ReadonlySet<string>): EvaluationSnapshot {
  let arrows = snapshot.arrows.filter((arrow) =>
    !excluded.has(arrow.sourceNodeId)
    && !(arrow.targetKind === "NODE" && arrow.targetNodeId !== null && excluded.has(arrow.targetNodeId))
  );
  let removedArrowIds = new Set(snapshot.arrows.filter((arrow) => !arrows.includes(arrow)).map((arrow) => arrow.arrowId));
  while (arrows.some((arrow) => arrow.targetKind === "EDGE" && arrow.targetEdgeId !== null && removedArrowIds.has(arrow.targetEdgeId))) {
    arrows = arrows.filter((arrow) =>
      !(arrow.targetKind === "EDGE" && arrow.targetEdgeId !== null && removedArrowIds.has(arrow.targetEdgeId))
    );
    removedArrowIds = new Set(snapshot.arrows.filter((arrow) => !arrows.includes(arrow)).map((arrow) => arrow.arrowId));
  }
  const keptArrowIds = new Set(arrows.map((arrow) => arrow.arrowId));
  return Object.freeze({
    nodes: Object.freeze(snapshot.nodes.filter((node) => !excluded.has(node.nodeId))),
    arrows: Object.freeze(arrows),
    arrowOrder: Object.freeze(snapshot.arrowOrder.filter((arrowId) => keptArrowIds.has(arrowId))),
    operatorResolutions: Object.freeze(snapshot.operatorResolutions.filter((row) => !excluded.has(row.parentNodeId))),
    clusterRecords: snapshot.clusterRecords
  });
}

/**
 * DR-184-A / DR-186: project the append-only graph onto nodes with a judged
 * basis. A basis may arrive through a reviewed descendant or through a
 * reviewed source on an incoming arrow (including an EDGE-targeted arrow).
 * The fixed point carries the distinct reviewed nodes behind each standing
 * claim, so every class-D record has a real, non-zero basis count.
 */
export function projectJudgedStanding(
  snapshot: EvaluationSnapshot,
  reviewedNodeIds: readonly string[]
): {
  readonly snapshot: EvaluationSnapshot;
  readonly hiddenNodeIds: readonly string[];
  readonly derivedStandingNodeIds: readonly string[];
  readonly judgedBasisCounts: Readonly<Record<string, number>>;
} {
  const nodeIds = new Set(snapshot.nodes.map((node) => node.nodeId));
  const reviewed = new Set(reviewedNodeIds.filter((nodeId) => nodeIds.has(nodeId)));
  const basisByNode = new Map(snapshot.nodes.map((node) => [
    node.nodeId,
    new Set(reviewed.has(node.nodeId) ? [node.nodeId] : [])
  ] as const));
  const childrenByParent = new Map<string, string[]>();
  for (const node of snapshot.nodes) {
    if (node.parentNodeId === null || node.parentNodeId === undefined) continue;
    const children = childrenByParent.get(node.parentNodeId) ?? [];
    children.push(node.nodeId);
    childrenByParent.set(node.parentNodeId, children);
  }
  const arrowById = new Map(snapshot.arrows.map((arrow) => [arrow.arrowId, arrow] as const));
  const resolvedTarget = new Map<string, string | null>();
  const resolveTargetNode = (arrowId: string, visiting = new Set<string>()): string | null => {
    if (resolvedTarget.has(arrowId)) return resolvedTarget.get(arrowId)!;
    if (visiting.has(arrowId)) return null;
    const arrow = arrowById.get(arrowId);
    if (arrow === undefined) return null;
    visiting.add(arrowId);
    const target = arrow.targetKind === "NODE"
      ? arrow.targetNodeId
      : arrow.targetEdgeId === null ? null : resolveTargetNode(arrow.targetEdgeId, visiting);
    visiting.delete(arrowId);
    resolvedTarget.set(arrowId, target);
    return target;
  };
  const incomingByTarget = new Map<string, string[]>();
  for (const arrow of snapshot.arrows) {
    const targetNodeId = resolveTargetNode(arrow.arrowId);
    if (targetNodeId === null) continue;
    const sources = incomingByTarget.get(targetNodeId) ?? [];
    sources.push(arrow.sourceNodeId);
    incomingByTarget.set(targetNodeId, sources);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of snapshot.nodes) {
      const basis = basisByNode.get(node.nodeId)!;
      const contributors = [
        ...(childrenByParent.get(node.nodeId) ?? []),
        ...(incomingByTarget.get(node.nodeId) ?? [])
      ];
      for (const contributor of contributors) {
        for (const reviewedNodeId of basisByNode.get(contributor) ?? []) {
          if (basis.has(reviewedNodeId)) continue;
          basis.add(reviewedNodeId);
          changed = true;
        }
      }
    }
  }
  const hiddenNodeIds = snapshot.nodes
    .filter((node) => basisByNode.get(node.nodeId)!.size === 0)
    .map((node) => node.nodeId);
  const derivedStandingNodeIds = snapshot.nodes
    .filter((node) => !reviewed.has(node.nodeId) && basisByNode.get(node.nodeId)!.size > 0)
    .map((node) => node.nodeId);
  return Object.freeze({
    snapshot: snapshotWithoutNodes(snapshot, new Set(hiddenNodeIds)),
    hiddenNodeIds: Object.freeze(hiddenNodeIds),
    derivedStandingNodeIds: Object.freeze(derivedStandingNodeIds),
    judgedBasisCounts: Object.freeze(Object.fromEntries(
      derivedStandingNodeIds.map((nodeId) => [nodeId, basisByNode.get(nodeId)!.size])
    ))
  });
}

export type ReviewCatchUpRefusal =
  | "CATCH_UP_DISCLOSURE_MISMATCH"
  | "DIFFERENT_MAKER_REVIEWER_UNAVAILABLE"
  | "CATCH_UP_WOULD_DOWNGRADE"
  | "CATCH_UP_NUMBER_WOULD_MOVE"
  | "CATCH_UP_FLOOR_WOULD_MOVE";

/**
 * The stored words of a point disclosed as unreviewed because its cross-maker review never landed (class H when hidden, class D
 * when it stands on its judged arguments), by why it never landed. A reviewer that could not be reached: the transport words, as
 * always. Every reviewer able to take the point answered with a reply refused after every repair (`haltedBy` CONTENT_REFUSED, the
 * runner's `reviewGivenUp`): the same disclosure, which never claims the reviewers could not be reached. Stored English, as every
 * review disclosure is; the page never prints a stored reason (it reads only the codes a reason starts with, and says "Our team keeps
 * the full details of this." for any other), but the story-writing AI reads these words. A review given up for an error of our own
 * in the reviewer's turn (`haltedBy` OWN_ERROR, own-error-skip.ts): neutral words that claim neither a transport nor a refused reply.
 */
export function unreviewedPointWords(haltedBy: HaltedExpansionRecord["haltedBy"]): Readonly<{
  hiddenReason: string;
  derivedReason: string;
  liftPath: string;
}> {
  if (haltedBy === "OWN_ERROR") {
    return Object.freeze({
      hiddenReason: "Cross-maker review could not be made; disclosed as unjudged and excluded from the served number",
      derivedReason: "This node's own cross-house review could not be made; it serves on the authority of its judged arguments, not on its own unreviewed assertion",
      liftPath: "Restore a valid cross-maker review"
    });
  }
  return haltedBy === "CONTENT_REFUSED"
    ? Object.freeze({
      hiddenReason: "The cross-maker reviewers' replies could not be used after every repair; disclosed as unjudged and excluded from the served number",
      derivedReason: "This node's own cross-house review replies could not be used after every repair; it serves on the authority of its judged arguments, not on its own unreviewed assertion",
      liftPath: "Restore a valid cross-maker review"
    })
    : Object.freeze({
      hiddenReason: "Cross-maker review transport exhausted; disclosed as unjudged and excluded from the served number",
      derivedReason: "This node's own cross-house review did not land; it serves on the authority of its judged arguments, not on its own unreviewed assertion",
      liftPath: "Restore a valid cross-maker review"
    });
}

/** The previous answer's class-H/class-D row, as the catch-up lane reads it. */
export interface StoredUnjudgedDisclosure {
  readonly call_site_key: string | null;
  readonly terminal_transport_outcome: "TIMED_OUT" | "FAILED" | null;
  /** Deliberately widened: this value arrives from a stored row, not from a literal. */
  readonly review_outcome: string | null;
}

/**
 * T6 / S4-2 / J14 (+ ADDENDUM) — the catch-up lane's read of the previous
 * answer's disclosure, and its refusal to propagate a malformed one.
 *
 * `prepareVersion` rebuilds every class-H/class-D record from the PREVIOUS
 * answer's records, so whatever shape it finds there it will write again. Two
 * lawful shapes exist: a transport outcome (the review never landed) or the
 * review outcome `cannot-assess` (it landed and could not judge). Anything
 * else — both at once, neither, a review arm naming an outcome that REACHED a
 * judgement, a record with no call site, or no record at all for a node the
 * standing projection set aside — is a typed loud stop.
 *
 * `agree` and `dispute` are refused here as well as at the contract, the writer
 * and the SQL layers (J14 addendum 1). The rule is restated at this layer
 * rather than assumed from the others because this is the one layer that reads
 * a row written by an EARLIER version of the schema, and the whole point of the
 * catch-up lane is that it runs long after the answer it rebuilds.
 */
export function assertUnjudgedDisclosureShape(
  nodeId: string,
  stored: StoredUnjudgedDisclosure | undefined
): {
  readonly callSiteKey: string;
  readonly terminalTransportOutcome: "TIMED_OUT" | "FAILED" | null;
  readonly reviewOutcome: "cannot-assess" | null;
} {
  const namesOneTrueReason = stored !== undefined
    && (stored.terminal_transport_outcome === null) !== (stored.review_outcome === null)
    && (stored.review_outcome === null || stored.review_outcome === "cannot-assess");
  if (stored === undefined || stored.call_site_key === null || !namesOneTrueReason) {
    throw new TypedDomainError("CATCH_UP_DISCLOSURE_MISMATCH", nodeId);
  }
  return Object.freeze({
    callSiteKey: stored.call_site_key,
    terminalTransportOutcome: stored.terminal_transport_outcome,
    reviewOutcome: stored.review_outcome === null ? null : "cannot-assess" as const
  });
}

/**
 * T5 r3 (codex r2 B1) — the review and the bearings that ONE call returned are
 * committed as a single fact, or not at all.
 *
 * `ledger.node_review` is append-only, node-unique, and
 * `JudgementRepository.readUnreviewedNodes` filters reviewed nodes out of all
 * future work. A review that commits on its own is therefore IRREVERSIBLE and
 * UNREPAIRABLE: if the magnitude write then fails, the edge stays UNKNOWN, a
 * retry cannot re-review the node (UNIQUE), and catch-up can no longer see it.
 * The bearing the model already produced — and that was already paid for — is
 * lost for the life of the run.
 *
 * Neither package may import the other (the declared architecture edges give
 * `judgement` and `graph` no dependency on each other), so the atomic
 * composition belongs here, at the composition root that already owns both.
 * Both production review sites — the in-run reviewer and the catch-up lane —
 * go through this function; there is no other way to persist a review.
 */
export async function recordReviewWithMeasurements(pool: Pool, input: {
  readonly runId: string;
  readonly nodeId: string;
  readonly authorRawArtifactRef: string;
  readonly reviewRawArtifactRef: string;
  readonly outcome: "agree" | "dispute" | "cannot-assess";
  readonly reasons: readonly string[];
  readonly measurements: readonly { readonly edgeId: string; readonly bearing: number | null }[];
}): Promise<string> {
  const judgements = new JudgementRepository(pool);
  return withRunContentLease(pool, [input.runId], async (lease) => {
    // Encryption happens before the transaction opens, exactly as it did when
    // the review was written alone.
    const prepared = await judgements.prepareNodeReview({
      runId: input.runId,
      nodeId: input.nodeId,
      authorRawArtifactRef: input.authorRawArtifactRef,
      reviewRawArtifactRef: input.reviewRawArtifactRef,
      outcome: input.outcome,
      reasons: input.reasons
    });
    try {
      return await withWriteTransaction(pool, async (client) => {
        // The same run lock `withGraphWrite` takes, so a concurrent graph write
        // cannot interleave between the two halves of this one fact.
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [input.runId]);
        const nodeReviewId = await insertPreparedNodeReview(client, prepared);
        await recordEdgeMeasurementsOnClient(client, input.runId, input.measurements);
        // As `withGraphWrite`, inside the transaction: a lease given back meanwhile (its copy of the debate ended) fails
        // this at once, so the review is not kept and the run's lock goes.
        await lease.assertLive();
        return nodeReviewId;
      });
    } catch (error) {
      throw translateNodeReviewFailure(error);
    }
  });
}

export interface ReviewCatchUpNode {
  readonly nodeId: string;
  readonly statement: string;
  readonly authorMaker: string;
  readonly authorRawArtifactRef: string;
  /**
   * T5 / S3-1 — the edges this node sources that are still UNMEASURED.
   *
   * A catch-up review is a real reviewer visit, so it measures what it can. The
   * list is empty only when the node genuinely has nothing left to measure;
   * declaring an edge-owning node to have none would be a false statement, not
   * a missing measurement. Already-MEASURED edges are excluded at the reader:
   * the one-way ratchet in 0052 refuses a second write, so re-offering them
   * would ask the reviewer for a number nothing could record.
   */
  readonly sourcedEdges: readonly {
    readonly edgeId: string;
    readonly targetStatement: string;
    readonly polarity: "support" | "attack";
  }[];
}

export interface ReviewCatchUpReviewer {
  readonly maker: string;
  readonly providerRef: string;
  review(input: {
    readonly runId: string;
    readonly subjectItemId: string;
    readonly callSiteKey: string;
    readonly questionLine: string;
    readonly argumentLanguageName?: string;
    /** P2d Task 7c: the run's lock, exactly as the runner's own review sends it (`JudgeSubjectInput.questionLanguage`). */
    readonly questionLanguage?: QuestionLanguage;
    readonly statement: string;
    readonly authorMaker: string;
    readonly providerRef: string;
    readonly contractHash: string;
    readonly bound: CallBound;
    /**
     * T5 / S3-1. Every edge the reviewed node still owns UNMEASURED, offered
     * for measurement on this one visit. A catch-up review is a real reviewer
     * visit and measures what it can.
     *
     * This list is empty ONLY when the node genuinely has nothing left to
     * measure — an already-MEASURED edge is excluded by the reader, because
     * 0052's one-way ratchet would refuse a second write. Declaring an
     * edge-owning node to have no edges is a FALSE statement, not a missing
     * measurement; that was finding F-T5-2 and it is outlawed, not documented.
     * A reviewer that looks and cannot say returns a null bearing instead,
     * which leaves the edge honestly UNKNOWN.
     */
    readonly edges: readonly {
      readonly edgeId: string;
      readonly targetStatement: string;
      readonly polarity: "support" | "attack";
    }[];
  }): Promise<{
    readonly outcome: "agree" | "dispute" | "cannot-assess";
    readonly reasons: readonly string[];
    readonly provenanceRef: string;
    /** One entry per offered edge — the same ONE call, no extra spend (S3-1). */
    readonly edgeMeasurements: readonly {
      readonly edgeId: string;
      readonly bearing: number | null;
    }[];
  }>;
}

/**
 * ENGINE MONEY RULE, TASK M5 review (M1) — a floor answer's floor, as the
 * catch-up compares it: the leading position and its label. `verdictState` is
 * null when the leading position MOVED: its label is not re-derived, because
 * the move alone refuses the version.
 */
export interface ReviewCatchUpFloor {
  readonly leadingNodeId: string;
  /** The owner's floor list's own type: it carries SPLIT (R2b, ruling E8), as the stored floor does. */
  readonly verdictState: ServeDisclosureFloorState | null;
}

export interface ReviewCatchUpVersionCandidate {
  readonly terminalBefore: "SERVED" | "DOWNGRADED" | "COMPONENTS_ONLY" | "BLOCKED";
  readonly terminalAfter: "SERVED" | "DOWNGRADED" | "COMPONENTS_ONLY" | "BLOCKED";
  readonly numberBefore: number | null;
  readonly numberAfter: number | null;
  /**
   * M5 review (M1): the floor of the answer being superseded (null when it has
   * none), and the floor re-derived from the catch-up's own propagation (null
   * when no servable position is left). A superseding version carries the
   * floor forward on the owner's record, so it may not move it.
   */
  readonly floorBefore: ReviewCatchUpFloor | null;
  readonly floorAfter: ReviewCatchUpFloor | null;
  readonly nowVisible: number;
  readonly stillSetAside: number;
  persist(): Promise<{ readonly answerVersion: number }>;
}

/**
 * One member review catch-up may ask. On an ASSIGNED run it is a pinned REVIEWER
 * seat's member and carries the candidate it answers as, so its calls go out at
 * that candidate's thinking level and are recorded under its candidate id and
 * scorecard version, exactly as the run's own reviews were (final review m5). A
 * legacy run's pinned panel members carry no candidate.
 */
export interface ReviewCatchUpPinnedMember {
  readonly maker: string;
  readonly providerRef: string;
  readonly candidate?: SeatCandidate;
  readonly scorecardVersion?: number | null;
}

/**
 * Final review m5: the members of an assignment's pinned REVIEWER seats, in seat
 * order, each main before its runner-up, each with its candidate and the
 * assignment's scorecard version. These are the models the drawer lists under
 * "Reviewing the arguments", and the only ones an assigned run's catch-up asks.
 */
export function pinnedReviewerMembers(assignment: RoleAssignment): readonly ReviewCatchUpPinnedMember[] {
  return Object.freeze((assignment.roles.REVIEWER ?? []).flatMap((seat) =>
    [seat.main, ...(seat.runnerUp === null ? [] : [seat.runnerUp])].map((candidate) => Object.freeze({
      maker: candidate.maker,
      providerRef: candidate.providerRef,
      candidate,
      scorecardVersion: assignment.scorecardVersion
    }))));
}

export interface ReviewCatchUpDependencies {
  withContentLease<T>(runId: string, use: () => Promise<T>): Promise<T>;
  /**
   * Final review m5: the run's pinned REVIEWER seats (`pinnedReviewerMembers`),
   * or null when the run pinned no role assignment — the legacy run, whose
   * catch-up keeps its pinned panel. An unreadable pin refuses loudly.
   */
  readPinnedReviewers(runId: string): Promise<readonly ReviewCatchUpPinnedMember[] | null>;
  /** The composition root probes these pinned members before any model spend. */
  probePinnedPanel(
    pinnedPanel: readonly ReviewCatchUpPinnedMember[]
  ): Promise<readonly ReviewCatchUpReviewer[]>;
  readUnreviewedNodes(runId: string): Promise<readonly ReviewCatchUpNode[]>;
  readDisclosedNodeIds(answerId: string, answerVersion: number): Promise<readonly string[]>;
  readLatestReviewerMaker(runId: string, authorMaker: string): Promise<string | null>;
  /**
   * T5 / S3-1 + codex r2 B1 — the review and the bearings that same call
   * returned are persisted together or not at all. There is deliberately no
   * way to record one without the other: a lone review is irreversible and
   * removes the node from every future work set.
   */
  recordReviewWithMeasurements(input: {
    readonly runId: string;
    readonly nodeId: string;
    readonly authorRawArtifactRef: string;
    readonly reviewRawArtifactRef: string;
    readonly outcome: "agree" | "dispute" | "cannot-assess";
    readonly reasons: readonly string[];
    readonly measurements: readonly { readonly edgeId: string; readonly bearing: number | null }[];
  }): Promise<string>;
  countRunModelAttempts(runId: string): Promise<number>;
  /** The pinned attempt ceiling the catch-up's own (BODY) calls are held to (Task M1). */
  readPinnedMaximumAttempts(runId: string): Promise<number>;
  prepareVersion(input: {
    readonly runId: string;
    readonly answerId: string;
    readonly fromVersion: number;
  }): Promise<ReviewCatchUpVersionCandidate>;
}

export interface ReviewCatchUpReport {
  readonly runId: string;
  readonly answerId: string;
  readonly fromVersion: number;
  readonly toVersion: number | null;
  readonly examined: number;
  readonly reviewed: number;
  readonly stillUnreviewed: number;
  readonly nowVisible: number;
  readonly stillSetAside: number;
  readonly attemptsSpent: number;
  readonly envelopeRemaining: number;
  readonly refusal: ReviewCatchUpRefusal | null;
}

/**
 * C-2: retain the original work item as subjectItemId, retain the ruled JUDGE
 * bound, and isolate cumulative per-call-site accounting by invocation. The
 * run id remains unchanged, so the pinned run-wide ceiling still applies.
 */
export function reviewCatchUpCallSiteKey(invocationId: string, nodeId: string): string {
  return `JUDGE:review:catch-up:${invocationId}:${nodeId}`;
}

const terminalRank = Object.freeze({ BLOCKED: 0, COMPONENTS_ONLY: 1, DOWNGRADED: 2, SERVED: 3 });

export async function runReviewCatchUp(input: {
  readonly runId: string;
  readonly answerId: string;
  readonly fromVersion: number;
  readonly workItemId: string;
  readonly questionLine: string;
  readonly argumentLanguageName?: string;
  /**
   * P2d Task 7c (controller ruling D-CATCHUP; ruling L-SHAPED-ONLY): the run's stored tag and its frozen receipt
   * (`core.run.envelope_basis`), both as `RunRepository.readFrozenHead` returns them. The receipt decides the lock
   * exactly as the runner decides it for its own reviews (`runQuestionLanguageLock`): a receipt with a shape locks every
   * catch-up review to the stored pair; a receipt with no shape, or none given, keeps today's review.
   */
  readonly argumentLanguageTag?: string;
  readonly envelopeBasis?: unknown;
  readonly invocationId: string;
  readonly pinnedPanel: readonly { readonly maker: string; readonly providerRef: string }[];
  readonly judgeBound: CallBound;
  readonly judgeContractHash: string;
  readonly runDeathPolicy: RunDeathPolicy;
  readonly hold: HoldRecorder;
  readonly dependencies: ReviewCatchUpDependencies;
}): Promise<ReviewCatchUpReport> {
  return input.dependencies.withContentLease(input.runId,async () => {
  const beforeAttempts = await input.dependencies.countRunModelAttempts(input.runId);
  const maximumAttempts = await input.dependencies.readPinnedMaximumAttempts(input.runId);
  // P2d Task 7c (controller ruling D-CATCHUP): THE RUN'S LOCK, read off its receipt as the runner reads it. The Postgres
  // reader above has already parsed this same receipt, so one that does not parse is refused there, as today.
  // The run's stored tag, as the lock and the length target both read it ("und" when none was given).
  const catchUpTag = input.argumentLanguageTag ?? "und";
  // V4 start step, Task 53: a path debate's receipt (shape receipt v2) locks the question's language as a v1 shape's does.
  const catchUpBasis = input.envelopeBasis === undefined ? null : parseCostEnvelopeBasis(input.envelopeBasis);
  // A run graded the older way (its receipt has no engine member) is never re-graded: refused, typed, here, before any
  // reviewer is probed, any review is asked for or recorded and any version is prepared. `prepareVersion` refuses it too,
  // for a caller that hands no receipt or prepares a version on its own.
  if (catchUpBasis !== null && catchUpBasis.engine === undefined) {
    throw new TypedDomainError("ENGINE_ONE_RETIRED", "This run's receipt has no engine member");
  }
  const catchUpLanguage: QuestionLanguage | null = catchUpBasis === null ? null
    : runQuestionLanguageLock(catchUpBasis.shape ?? catchUpBasis.shapeV2 ?? null, {
      argumentLanguageTag: catchUpTag,
      argumentLanguageName: input.argumentLanguageName ?? "the same language as the question"
    });
  const catchUpLanguageInput = catchUpLanguage === null ? {} : { questionLanguage: catchUpLanguage };
  // Length guidance: a catch-up review is sized and told like the run's own reviews, from the same receipt (never the
  // row), in the run's stored tag (Task 12 review 3).
  const catchUpLength = input.envelopeBasis === undefined ? null : parseCostEnvelopeBasis(input.envelopeBasis).length ?? null;
  const catchUpGuide = lengthGuideFrom(catchUpLength, "reviewer", catchUpTag);
  // Final review m5: an assigned run's catch-up reviews come from its pinned
  // REVIEWER seats — the models the drawer lists for reviewing — never from the
  // pinned panel, which on such a run is the POSITION mains. A legacy run keeps
  // its pinned panel exactly as before.
  // A debate run on the AIs of one company has its points checked while it runs, never here: a catch-up review is one by another
  // company's AI, and its panel has none. No reviewer is probed or asked, and the catch-up ends below before any version is prepared.
  const oneCompanyRun = input.envelopeBasis !== undefined && receiptIsOneCompany(input.envelopeBasis);
  const pinnedReviewers = oneCompanyRun ? null : await input.dependencies.readPinnedReviewers(input.runId);
  const reviewers = oneCompanyRun ? [] : await input.dependencies.probePinnedPanel(pinnedReviewers ?? input.pinnedPanel);
  const work = await input.dependencies.readUnreviewedNodes(input.runId);
  const disclosed = await input.dependencies.readDisclosedNodeIds(input.answerId, input.fromVersion);
  const sameSet = work.length === disclosed.length
    && work.every((node) => disclosed.includes(node.nodeId));
  const base = {
    runId: input.runId,
    answerId: input.answerId,
    fromVersion: input.fromVersion,
    examined: work.length
  } as const;
  const reportWithoutVersion = async (
    refusal: ReviewCatchUpRefusal,
    reviewed: number,
    stillUnreviewed: number
  ): Promise<ReviewCatchUpReport> => {
    const afterAttempts = await input.dependencies.countRunModelAttempts(input.runId);
    return Object.freeze({
      ...base, toVersion: null, reviewed, stillUnreviewed,
      nowVisible: 0, stillSetAside: stillUnreviewed,
      attemptsSpent: afterAttempts - beforeAttempts,
      envelopeRemaining: Math.max(0, maximumAttempts - afterAttempts), refusal
    });
  };
  if (!sameSet) return reportWithoutVersion("CATCH_UP_DISCLOSURE_MISMATCH", 0, work.length);
  if (oneCompanyRun) return reportWithoutVersion("DIFFERENT_MAKER_REVIEWER_UNAVAILABLE", 0, work.length);
  if (work.some((node) => !reviewers.some((reviewer) => reviewer.maker !== node.authorMaker))) {
    return reportWithoutVersion("DIFFERENT_MAKER_REVIEWER_UNAVAILABLE", 0, work.length);
  }
  let reviewed = 0;
  for (const node of work) {
    const latestReviewerMaker = await input.dependencies.readLatestReviewerMaker(input.runId, node.authorMaker);
    const reviewer = selectDifferentMakerReviewer(input.runId, node.authorMaker, reviewers, latestReviewerMaker);
    const callSiteKey = reviewCatchUpCallSiteKey(input.invocationId, node.nodeId);
    const outcome = await withCooldownRetry({
      runId: input.runId,
      callSiteKey,
      parentNodeId: node.nodeId,
      plannedLegCount: 1,
      baseMaxAttempts: input.judgeBound.maxAttempts,
      failureScope: "REVIEW",
      policy: input.runDeathPolicy,
      hold: input.hold,
      attempt: (maxAttempts) => reviewer.review({
        runId: input.runId,
        subjectItemId: input.workItemId,
        callSiteKey,
        questionLine: input.questionLine,
        argumentLanguageName: input.argumentLanguageName ?? "the same language as the question",
        ...catchUpLanguageInput,
        ...catchUpGuide,
        statement: node.statement,
        authorMaker: node.authorMaker,
        providerRef: reviewer.providerRef,
        contractHash: input.judgeContractHash,
        bound: { ...guidedCallBound(input.judgeBound, "reviewer", catchUpLength), maxAttempts },
        // T5 / S3-1: a catch-up review is a real reviewer visit. It measures
        // the edges this node still owns unmeasured — never a false empty list.
        edges: node.sourcedEdges
      })
    });
    if (outcome.kind === "HALTED") continue;
    await input.dependencies.recordReviewWithMeasurements({
      runId: input.runId,
      nodeId: node.nodeId,
      authorRawArtifactRef: node.authorRawArtifactRef,
      reviewRawArtifactRef: outcome.value.provenanceRef,
      outcome: outcome.value.outcome,
      reasons: outcome.value.reasons,
      // The magnitudes came back on the review call above; a cannot-assess
      // bearing is null and leaves its edge honestly UNKNOWN.
      measurements: outcome.value.edgeMeasurements
    });
    reviewed += 1;
  }
  if (reviewed === 0) {
    const afterAttempts = await input.dependencies.countRunModelAttempts(input.runId);
    return Object.freeze({
      ...base, toVersion: null, reviewed: 0, stillUnreviewed: work.length,
      nowVisible: 0, stillSetAside: work.length,
      attemptsSpent: afterAttempts - beforeAttempts,
      envelopeRemaining: Math.max(0, maximumAttempts - afterAttempts), refusal: null
    });
  }
  const candidate = await input.dependencies.prepareVersion({
    runId: input.runId, answerId: input.answerId, fromVersion: input.fromVersion
  });
  if (terminalRank[candidate.terminalAfter] < terminalRank[candidate.terminalBefore]) {
    return reportWithoutVersion("CATCH_UP_WOULD_DOWNGRADE", reviewed, work.length - reviewed);
  }
  // C-9/VROW-8: this refusal is deliberately load-bearing. Measured edge
  // magnitudes may make it fire; removing it silently changes a served number.
  if (!Object.is(candidate.numberAfter, candidate.numberBefore)) {
    return reportWithoutVersion("CATCH_UP_NUMBER_WOULD_MOVE", reviewed, work.length - reviewed);
  }
  // Engine money rule, M5 review (M1): a floor answer has no served number, so
  // the guard above can never see its label move. Its floor — the leading
  // position and the label — is re-derived from the same propagation, and a
  // version that would move either is refused the same way.
  if (catchUpFloorWouldMove(candidate.floorBefore, candidate.floorAfter)) {
    return reportWithoutVersion("CATCH_UP_FLOOR_WOULD_MOVE", reviewed, work.length - reviewed);
  }
  const persisted = await candidate.persist();
  const afterAttempts = await input.dependencies.countRunModelAttempts(input.runId);
  return Object.freeze({
    ...base, toVersion: persisted.answerVersion, reviewed,
    stillUnreviewed: work.length - reviewed,
    nowVisible: candidate.nowVisible, stillSetAside: candidate.stillSetAside,
    attemptsSpent: afterAttempts - beforeAttempts,
    envelopeRemaining: Math.max(0, maximumAttempts - afterAttempts), refusal: null
  });
  });
}

/** A floor moved when it is gone, led by another position, or labelled otherwise. */
export function catchUpFloorWouldMove(before: ReviewCatchUpFloor | null, after: ReviewCatchUpFloor | null): boolean {
  if (before === null) return false;
  return after === null || after.leadingNodeId !== before.leadingNodeId || after.verdictState !== before.verdictState;
}

/**
 * ENGINE MONEY RULE, TASK M5 review (M1) — THE FLOOR, RE-DERIVED from a
 * catch-up's own propagation, the way the runner derived it: the servable
 * maker positions (the graph's parentless, non-folder nodes that propagated)
 * are ranked by `selectServedRootByStrength`; when the same position leads, its
 * label is re-derived by the sealed `deriveVerdictLabel` from the new winning
 * strength and margin, the SAME disagreement the floor's label read (the
 * leading position's recorded panel dispersion, which a review never changes)
 * and the label controls of the register version the floor's receipt names.
 */
export function rederiveCatchUpFloor(input: Readonly<{
  nodes: readonly Readonly<{ nodeId: string; parentNodeId?: string | null; isFolder?: boolean }>[];
  strengths: readonly Readonly<{ nodeId: string; strength: number }>[];
  leadingNodeId: string;
  disagreement: VerdictLabelBasis["disagreement"];
  controls: VerdictLabelBasis["controls"];
}>): ReviewCatchUpFloor | null {
  const propagated = new Set(input.strengths.map((row) => row.nodeId));
  const servable = input.nodes.filter((node) =>
    (node.parentNodeId ?? null) === null && node.isFolder !== true && propagated.has(node.nodeId));
  if (servable.length === 0) return null;
  const selection = selectServedRootByStrength(servable, input.strengths);
  if (selection.root.nodeId !== input.leadingNodeId) {
    return Object.freeze({ leadingNodeId: selection.root.nodeId, verdictState: null });
  }
  const label = deriveVerdictLabel(Object.freeze({
    winner: selection.servedStrength,
    margin: selection.margin,
    disagreement: input.disagreement,
    controls: input.controls
  }));
  return Object.freeze({ leadingNodeId: selection.root.nodeId, verdictState: label.label });
}

/** Engine 2 (R2b): a floor's label receipt says the comparing judges chose it (its stored served-root rule). */
export function floorDecidedByJudges(servedRootRule: string | null): boolean {
  return servedRootRule === SERVED_ROOT_SELECTION_RULE_JUDGES;
}

export function createPostgresReviewCatchUpDependencies(input: {
  readonly pool: Pool;
  readonly reviewers: readonly {
    readonly maker: string;
    readonly providerRef: string;
    probe(): Promise<boolean>;
    readonly judge: Judge;
    /** Final review m5: the route's own gateway, which a pinned candidate's stamp wraps. */
    readonly provider: ProviderGateway;
  }[];
  readonly scoringOperator: ScoringOperatorRegisterInput;
  readonly propagationContractHash: string;
  readonly propagationNumberKind: string;
  readonly propagationProducer: string;
  readonly compositionBudget: CompositionBudgetResolution;
}): ReviewCatchUpDependencies {
  const judgements = new JudgementRepository(input.pool);
  const graph = new GraphRepository(input.pool);
  const ledger = new LedgerRepository(input.pool);
  const serve = new ServeRepository(input.pool);
  const budget = new BudgetRepository(input.pool);
  const disclosures = new ServeDisclosureRepository(input.pool);
  const resolveSnapshot = async (runId: string): Promise<EvaluationSnapshot> => {
    const materialised = await graph.materialiseSnapshot(runId);
    const targets = [...new Set(materialised.arrows.flatMap((arrow) =>
      arrow.targetKind === "NODE" && arrow.targetNodeId !== null ? [arrow.targetNodeId] : []
    ))];
    if (targets.length === 0) return materialised;
    const operator = resolveScoringOperator({
      parent: {}, run: {}, deployment: { scoringOperator: input.scoringOperator.deploymentRowValue }
    });
    return Object.freeze({
      ...materialised,
      operatorResolutions: Object.freeze(targets.map((parentNodeId) => Object.freeze({
        parentNodeId, operator: operator.value, suppliedBy: operator.suppliedBy
      })))
    });
  };
  const dependencies: ReviewCatchUpDependencies = {
    withContentLease: (runId,use) => withRunContentLease(input.pool,[runId],async () => use()),
    readPinnedReviewers: async (runId) => {
      const pinned = await readRunRoleAssignment(input.pool, runId);
      if (pinned === null) return null;
      const parsed = RoleAssignmentSchema.safeParse(pinned.assignment);
      if (!parsed.success) {
        throw new TypedDomainError(
          "RUN_ROLE_ASSIGNMENT_INVALID",
          "The run's pinned role assignment does not parse, so its reviewer seats cannot be named"
        );
      }
      return pinnedReviewerMembers(parsed.data);
    },
    probePinnedPanel: async (pinnedPanel) => {
      const pinnedByRef = new Map(pinnedPanel.map((member) => [member.providerRef, member] as const));
      const candidates = input.reviewers.filter((reviewer) => pinnedByRef.has(reviewer.providerRef));
      const health = await Promise.all(candidates.map(async (reviewer) => ({ reviewer, healthy: await reviewer.probe() })));
      return Object.freeze(health.filter(({ healthy }) => healthy).map(({ reviewer }) => {
        // Final review m5: a pinned REVIEWER seat's member answers as its candidate
        // (A15 R1: the level on the wire, the candidate id and version on the ledger
        // row), through the same stamp the run's own seats use. A legacy member has none.
        const pinned = pinnedByRef.get(reviewer.providerRef);
        const judge = pinned?.candidate === undefined
          ? reviewer.judge
          : new Judge(stampCandidateGateway(reviewer.provider, pinned.candidate, pinned.scorecardVersion ?? null));
        return Object.freeze({
          maker: reviewer.maker,
          providerRef: reviewer.providerRef,
          review: judge.review.bind(judge)
        });
      }));
    },
    readUnreviewedNodes: (runId) => judgements.readUnreviewedNodes(runId),
    readDisclosedNodeIds: (answerId, answerVersion) =>
      serve.readReviewCatchUpDisclosedNodeIds(answerId, answerVersion),
    readLatestReviewerMaker: (runId, maker) => judgements.readLatestReviewerMaker(runId, maker),
    recordReviewWithMeasurements: (record) => recordReviewWithMeasurements(input.pool, record),
    countRunModelAttempts: (runId) => budget.countRunModelAttempts(runId),
    // Task M1: the catch-up's JUDGE calls are BODY calls, refused at the pinned
    // ceiling less the answer's reserve, so what is left is measured against
    // that same ceiling (a receipt with no reserve gives the whole ceiling).
    readPinnedMaximumAttempts: async (runId) => attemptCeilingForPhase(await budget.readPinnedBasis(runId), "BODY"),
    prepareVersion: async ({ runId, answerId, fromVersion }) => {
      const source = await serve.readReviewCatchUpSource(runId);
      if (source.answerId !== answerId || source.answerVersion !== fromVersion) {
        throw new TypedDomainError("CATCH_UP_SOURCE_VERSION_CHANGED", `${answerId}@${fromVersion}`);
      }
      const fullSnapshot = await resolveSnapshot(runId);
      const reviewedNodeIds = await judgements.readReviewedNodeIds(runId);
      // Engine 2 (spec §4.2a; INTERFACE §7.2): the catch-up scores the graph with the link rules, as the run did; the
      // own-reply links are read from the graph (the save sites' record died with the run), and the investigations
      // from their record (A14). A run whose receipt has no engine member was graded the older way, which this release
      // no longer computes: it is refused, typed, before anything is read or written.
      const engine = engineOfRun(await budget.readPinnedBasis(runId));
      if (engine.engine !== 2) throw new TypedDomainError("ENGINE_ONE_RETIRED", "This run's receipt has no engine member");
      // A debate run on the AIs of one company has no review to add: its points stand on its authors' own grades, so a version
      // projected from reviews would hide them all. Refused, typed, before anything is written.
      if (receiptIsOneCompany((await budget.readPinnedBasis(runId)).wire)) {
        throw new TypedDomainError("DIFFERENT_MAKER_REVIEWER_UNAVAILABLE", "A debate run on the AIs of one company has no review to catch up");
      }
      const linked = engineLinkedGraph({
        engine, snapshot: fullSnapshot, reviewedNodeIds,
        disputedNodeIds: await judgements.readDisputedNodeIds(runId),
        cannotAssessNodeIds: await judgements.readCannotAssessNodeIds(runId),
        ownReplyEdgeIds: engineOwnReplyEdgeIdsOf(fullSnapshot),
        // A14: the run's investigation outcomes, read back (HOLDS = AGREE; FAILS = DISPUTE, its links still at the
        // cannot-assess weight; a dead end stays cannot-assess). R2a W4: codes only, nothing decrypted.
        investigated: new Map((await new PointInvestigationRepository(input.pool).readPointInvestigationResultsForRun(runId))
          .flatMap(investigatedStatusEntry))
      });
      const standing = projectJudgedStanding(linked.snapshot, linked.reviewedNodeIds);
      const propagation = evaluate(standing.snapshot);
      // Engine 2 (OVERVIEW §4 item 1): this version keeps the run's own judgement-selection rule, read from the previous
      // propagation version before this one is written.
      const catchUpSelectionRule = engineCatchUpSelectionRule({
        previousRule: await ledger.readLatestJudgementSelectionRule(runId)
      });
      const lineage = await judgements.readJudgementLineage(runId);
      const propagationRunId = await ledger.recordPropagation({
        runId,
        inputHash: hash(standing.snapshot),
        contractHash: input.propagationContractHash,
        graphFingerprint: hash(propagation.graphFingerprintMaterial),
        arrowOrder: propagation.arrowOrder,
        clusterRecords: propagation.clusterRecords,
        operatorResolutions: propagation.operatorResolutions,
        transmissionReductions: propagation.transmissionReductions,
        liftRecords: propagation.liftRecords,
        judgementSelectionRule: catchUpSelectionRule,
        sensitivityRecords: propagation.sensitivityRecords,
        strengths: propagation.strengths.map((strength) => {
          const own = lineage[strength.nodeId];
          if (own === undefined) throw new TypedDomainError("STRENGTH_LINEAGE_UNRESOLVED", strength.nodeId);
          return {
            ...strength,
            reducedJudgementRef: own.reducedJudgementRef,
            numberKind: input.propagationNumberKind,
            sourceRef: own.provenanceRef,
            producer: input.propagationProducer,
            replayHandle: `replay:${runId}:${strength.nodeId}`,
            wayOfKnowing: own.wayOfKnowing
          };
        })
      });
      const oldReviewRecords = new Map(source.answer.condition_mark_records
        .filter((record) => record.mark === "HIDDEN-UNJUDGEABLE" || record.mark === "DERIVED-STANDING-UNREVIEWED")
        .map((record) => [record.subject_ref, record] as const));
      // T10 / codex r1 B3: these records are HISTORY. One sealed before
      // migration 0055 carries the retired rule, and carrying it forward is the
      // point — relabelling it to today's rule would falsify how that answer was
      // actually chosen. The preserved shape is the only one that may hold a
      // retired rule, and only a superseding persist accepts it.
      const preservedRecords: PreservedConditionMarkRecord[] = source.answer.condition_mark_records
        .filter((record) => record.mark !== "HIDDEN-UNJUDGEABLE" && record.mark !== "DERIVED-STANDING-UNREVIEWED"
          // Engine 2: the reduced-weight records are rebuilt below from this propagation's own reading.
          && record.mark !== "UNASSESSED-AT-REDUCED-WEIGHT")
        .map((record) => ({
          mark: record.mark as ConditionMarkRecord["mark"], scope: record.scope,
          subjectRef: record.subject_ref, reason: record.reason, liftPath: record.lift_path,
          servedRootRule: record.served_root_rule, affectedNodeIds: record.affected_node_ids,
          callSiteKey: record.call_site_key, plannedLegCount: record.planned_leg_count,
          terminalTransportOutcome: record.terminal_transport_outcome,
          reviewOutcome: record.review_outcome,
          hiddenStrength: record.hidden_strength,
          hiddenScoreThreshold: record.hidden_score_threshold,
          hiddenScoreThresholdSourceRef: record.hidden_score_threshold_source_ref,
          excludedFromServedNumber: record.excluded_from_served_number,
          judgedBasisCount: record.judged_basis_count
        }));
      /**
       * T6 / S4-2 / J14 — the previous answer's disclosure is the provenance
       * this version rebuilds from, and it now has TWO lawful shapes: a
       * transport outcome (the review never landed) or a review outcome (it
       * landed and could not judge). A record naming neither, or naming both,
       * is still a typed loud stop — so is a hidden node with no record at all,
       * which is what every run carrying a cannot-assess review used to be.
       */
      const disclosureFields = (nodeId: string) =>
        assertUnjudgedDisclosureShape(nodeId, oldReviewRecords.get(nodeId));
      // The sentence follows the ROUTE, never the version being written: a
      // cannot-assess node must not be told its transport was exhausted, and
      // its lift is not a retry — `UNIQUE (node_id)` refuses a second review.
      const unjudgedDisclosure = (nodeId: string, kind: "hidden" | "derived") => {
        const fields = disclosureFields(nodeId);
        const unassessed = fields.reviewOutcome !== null;
        // A review given up over its reviewers' refused replies, or for an error of ours, keeps its own words (the stored record's),
        // never the transport's.
        const storedReason = oldReviewRecords.get(nodeId)?.reason;
        const notLanded = [unreviewedPointWords("CONTENT_REFUSED"), unreviewedPointWords("OWN_ERROR")]
          .find((words) => storedReason === words.hiddenReason || storedReason === words.derivedReason) ?? unreviewedPointWords(undefined);
        return {
          ...fields,
          reason: kind === "hidden"
            ? (unassessed
              ? "The cross-maker review returned cannot-assess; the node has no judged basis and is excluded from the served number"
              : notLanded.hiddenReason)
            : (unassessed
              ? "This node's own cross-house review returned cannot-assess; it serves on the authority of its judged arguments, not on its own unjudged assertion"
              : notLanded.derivedReason),
          liftPath: unassessed
            ? "Ask again with material a cross-maker reviewer can assess; this run's review is sealed and cannot be retried"
            : "Restore a valid cross-maker review"
        } as const;
      };
      const reviewRecords: PreservedConditionMarkRecord[] = [
        ...standing.hiddenNodeIds.map((nodeId) => ({
          mark: "HIDDEN-UNJUDGEABLE" as const, scope: "node" as const, subjectRef: nodeId,
          servedRootRule: null,
          affectedNodeIds: Object.freeze([nodeId]), ...unjudgedDisclosure(nodeId, "hidden"),
          excludedFromServedNumber: true
        })),
        ...standing.derivedStandingNodeIds.map((nodeId) => ({
          mark: "DERIVED-STANDING-UNREVIEWED" as const, scope: "node" as const, subjectRef: nodeId,
          servedRootRule: null,
          affectedNodeIds: Object.freeze([nodeId]), ...unjudgedDisclosure(nodeId, "derived"),
          excludedFromServedNumber: false, judgedBasisCount: standing.judgedBasisCounts[nodeId]!
        })),
        // Engine 2: one record per cannot-assess point no investigation settled.
        ...engineUnassessedRecords(linked)
      ];
      const records = Object.freeze([...preservedRecords, ...reviewRecords]);
      const conditionMarks = Object.freeze([...new Set([
        ...source.answer.condition_marks.filter((mark) =>
          mark !== "HIDDEN-UNJUDGEABLE" && mark !== "DERIVED-STANDING-UNREVIEWED"
          && mark !== "UNASSESSED-AT-REDUCED-WEIGHT"),
        ...(standing.hiddenNodeIds.length === 0 ? [] : ["HIDDEN-UNJUDGEABLE"]),
        ...(standing.derivedStandingNodeIds.length === 0 ? [] : ["DERIVED-STANDING-UNREVIEWED"]),
        ...(linked.unassessedNodeIds.length === 0 ? [] : ["UNASSESSED-AT-REDUCED-WEIGHT"])
      ])]);
      const currentNumber = source.servedNumber;
      const nextStrength = currentNumber === null ? null
        : propagation.strengths.find((row) => row.nodeId === currentNumber.nodeId)?.strength ?? null;
      // M5 review (M1): the floor the answer carries on the owner's record, and
      // the one this propagation would give it.
      const floorReceipt = await disclosures.readLatestFloorReceipt(answerId);
      const floorBefore: ReviewCatchUpFloor | null = floorReceipt === null ? null : Object.freeze({
        leadingNodeId: floorReceipt.floor.leadingNodeId,
        verdictState: floorReceipt.floor.verdictState
      });
      const floorAfter = floorReceipt === null ? null : await (async () => {
        // Engine 2 (R2b, spec §4.7): a floor the comparing judges chose stands as stored; a review never re-opens their
        // vote. It reads no ladder controls: its label never came from them, and the register version it names may carry
        // none (plan Task B12's harness) (pre-flight PF-R2b7.2). The rule is the label receipt's own (the propagation
        // receipt's served-root selection), never a condition-mark record's (controller carry 14).
        if (floorDecidedByJudges(floorReceipt.servedRootRule)) {
          return Object.freeze({ leadingNodeId: floorReceipt.floor.leadingNodeId, verdictState: floorReceipt.floor.verdictState });
        }
        const controls = await readVerdictLabelControls(input.pool, floorReceipt.registerVersion);
        return rederiveCatchUpFloor({
          nodes: fullSnapshot.nodes,
          strengths: propagation.strengths,
          leadingNodeId: floorReceipt.floor.leadingNodeId,
          disagreement: floorReceipt.disagreement,
          controls: Object.freeze({
            gamma: controls.gamma,
            highCut: controls.highCut,
            lowCut: controls.lowCut,
            disagreementThreshold: controls.disagreementThreshold
          })
        });
      })();
      const result = {
        terminal: source.answer.terminal,
        answerForm: source.answer.answer_form as ServeGateResult["answerForm"],
        factBundle: { ...source.factBundle, conditionMarks },
        gateTrace: Object.freeze([]),
        conditionMarks,
        conformance: Object.freeze([]),
        coverageMode: "NOT_RUN" as const,
        segments: Object.freeze([]),
        compositionBudget: input.compositionBudget,
        confidenceBand: source.answer.confidence_band,
        bandCeiling: source.answer.band_ceiling === null ? null : {
          label: source.answer.band_ceiling.label,
          basis: source.answer.band_ceiling.basis,
          registerRowKey: source.answer.band_ceiling.register_row_key,
          registerVersion: source.answer.band_ceiling.register_version,
          sourceRef: source.answer.band_ceiling.source_ref,
          liftPath: source.answer.band_ceiling.lift_path
        },
        // DR-184 review catch-up appends a new VERSION of an answer that was
        // already synthesized: it re-reads standing, it never re-runs the
        // digest or the loop. So T9's four fields are absent rather than
        // fabricated — projecting a loop this path did not run would put a
        // synthesis record on an answer nobody synthesized.
        digest: null,
        loopRounds: Object.freeze([]),
        standingObjection: null,
        crashClass: null,
        projections: {
          reversalPoint: source.answer.reversal_point,
          buildsOnPrevious: source.factBundle.buildsOnPrevious,
          memoryDisclosure: source.factBundle.memoryDisclosure
        }
      } as const;
      return Object.freeze({
        terminalBefore: source.answer.terminal,
        terminalAfter: result.terminal,
        numberBefore: currentNumber?.value ?? null,
        numberAfter: nextStrength,
        floorBefore,
        floorAfter,
        nowVisible: standing.snapshot.nodes.length,
        stillSetAside: standing.hiddenNodeIds.length,
        persist: async () => serve.persist({
          runId, workItemId: source.workItemId,
          synthesisCheckRequest: true,
          factBundleVersion: source.factBundleVersion,
          factBundleContentHash: hash(result.factBundle),
          factBundle: result.factBundle,
          result,
          segments: source.answer.composed_text.map((segment) => ({
            segmentId: segment.segment_id, text: segment.text,
            loadBearing: segment.load_bearing, assertedNodeRefs: Object.freeze([]),
            servedNumberRefs: segment.served_number_refs
          })),
          compositionRawArtifactRef: null,
          compositionAttempt: 0,
          conformanceRawArtifactRefs: Object.freeze([]),
          conditionMarkRecords: records,
          servedNumber: currentNumber === null || nextStrength === null ? null : {
            numberRef: currentNumber.numberRef, value: nextStrength,
            numberKind: currentNumber.numberKind, sourceRef: currentNumber.sourceRef,
            producer: currentNumber.producer,
            replayHandle: `replay:${runId}:${currentNumber.nodeId}:catch-up`,
            propagationRunId
          },
          supersedes: { answerId }
        })
      });
    }
  };
  return Object.freeze(dependencies);
}

export interface WalkingSkeletonSettings {
  readonly workerId: string;
  /**
   * Side-by-side spec §3: the release this runner runs as (RELEASE_KEY). It claims, renews, sweeps and fails only work
   * items of runs stamped with this key; another release's item is NO_WORK (RUNNER_RELEASE_MISMATCH). Absent means
   * `legacy` (runs written before 0123 or without a key); every shipped composition sets it.
   */
  readonly releaseKey?: string;
  /**
   * Side-by-side spec §4 (D1): a retiring release "stops claiming; it lets calls in flight settle". Once claims are
   * stopped `execute` answers NO_WORK before anything else (one RUNNER_RETIRING line); once calls are stopped every
   * running debate's next model call is refused unsent (RUNNER_RETIRING). Either way the work item is left as is for
   * this release's backstop, which sets it aside FAILED with the waiver (spec §4 step 3); the §3 fence keeps every
   * other release off it. Absent: the runner never retires (today's runner).
   */
  readonly retirement?: Pick<RunnerRetirementSignal, "claimsStopped" | "callsStopped">;
  readonly claimMs: number;
  readonly claimMarginMs: number;
  readonly judgeBound: CallBound;
  readonly providerRef: string;
  readonly maker: string;
  readonly judgeContractHash: string;
  readonly composerContractHash: string;
  readonly conformanceContractHash: string;
  readonly propagationContractHash: string;
  readonly serveContractHash: string;
  /**
   * T9 RETIRED this setting's only reader inside the runner: composition
   * retries are gone, and the loop's bound is the sealed
   * `evaluatorLoopMaxRounds` row. It stays on the settings because the
   * deployment still declares it and T17's envelope formula still reads
   * `maxRecompose * fixedOrgansPerComposition` as its call-site term — a term
   * that is now WRONG for the serve leg (the real count is
   * `rounds x 2 roles`). Refitting that formula is T17's, and is reported as a
   * finding rather than changed here.
   */
  readonly maxRecompose: number;
  readonly factBundleVersion: number;
  readonly judgementNumberKind: string;
  readonly judgementProducer: string;
  readonly propagationNumberKind: string;
  readonly propagationProducer: string;
  readonly compositionRow?: CompositionMapRegisterRow;
  readonly servePolicy?: {
    readonly compositionBudgets: Readonly<Record<CompositionBudgetTier, CompositionBudgetResolution>>;
    readonly candidateConfidenceBand: string;
    readonly bandCeiling: BandCeilingRegisterRow;
  };
  readonly judgementPolicy?: {
    readonly selectionRule: JudgementSelectionRule;
    readonly earnedWeight: number;
    readonly judgeWeightVersion: string;
    readonly reducerVersion: string;
  };
  /**
   * S2-2 / T3: the sealed T16 panel inputs, READ from the register by the
   * deployment's boot (`readPanelWeightingControls` + `readVerdictLabelControls`)
   * and handed here whole. The runner never carries any of these values as a
   * code constant — a missing family is the register reader's loud failure, not
   * a default invented here.
   */
  readonly panelPolicy?: RunnerPanelPolicy;
  /**
   * S3-2/S5-1 / T7: the sealed T16 adaptive-stopping rows (δ, ε), READ from the
   * register by the deployment's boot (`readAdaptiveStoppingControls`) and
   * handed here whole, exactly as `panelPolicy` is. The runner carries neither
   * value as a code constant and invents neither.
   */
  readonly stoppingPolicy?: AdaptiveStoppingControls;
  /**
   * S6-1 / T11: the sealed T16 verdict-label family as the runner consumes it,
   * READ from the register by the deployment's boot (`readVerdictLabelControls`).
   * Every served answer carries a code-derived label, so a deployment that never
   * sealed the family stops loudly at selection time rather than labelling on a
   * value this file invented.
   */
  readonly verdictLabelPolicy?: RunnerVerdictLabelPolicy;
  /**
   * S6-2 / T9: the sealed T16 synthesis-role family, READ from the register by
   * the deployment's boot (`readSynthesisRoleControls`). EVERY served statement
   * now comes out of the synthesizer/evaluator loop, so this is mandatory for
   * every maker count — the same shape as `verdictLabelPolicy` and for the same
   * reason (S06 codex r1 B1, board F33).
   */
  readonly synthesisRolePolicy: RunnerSynthesisRolePolicy;
  /**
   * VERDICT STORY (docs/superpowers/specs/2026-09-26-verdict-story-design.md).
   * Written after the work item is settled, inside this run's content lease,
   * and never able to change the answer, the label or the work item. OPTIONAL
   * on purpose: an absent writer means no story (every fixture, and the
   * acceptance root, which stays story-free on register v3).
   */
  readonly story?: {
    writeAfterSettle(input: StoryWriteInput): Promise<void>;
    reportSnapshotFailure(failure: StorySnapshotFailure): void;
  };
  /**
   * Dig-model revision task W3-5: the path rewrite (path-rewrite.ts). Set, a settled run that is a dig (an ask with a
   * parent) keeps its points and its answer text and writes NO story: the path it was dug from is rewritten in the
   * story's place, from the same snapshot (owner Q-D13). Absent (fixtures, local mode's acceptance root), or for a first
   * debate: the story, as today.
   */
  readonly pathRewrite?: PathRewriteRunnerSettings;
  /** W5-1: "Write my report"'s closing, poked when a member of a closing investigation settles (the story stage). */
  readonly investigationClose?: InvestigationCloseSettings;
  /**
   * ENGINE MONEY RULE (spec 2026-09-26 §14.4.2), TASK M3: each provider
   * target's price (`buildProviderPriceMap`), so a MONEY refusal of an
   * answer-writing call tries the cheaper claim-eligible makers first. Never
   * sealed. OPTIONAL with an EMPTY default rather than a required family: local
   * mode has no prices and no money ceiling (so it can never need the order),
   * the acceptance root runs local, and a missing map only changes the ORDER of
   * the tries — the per-call seam still decides what fits. The shipped runner
   * passes it (pinned by `tests/unit/m3-serve-fallback.test.ts`).
   */
  readonly providerPrices?: ProviderPriceMap;
  /**
   * LG-A (Task 14 carry): the most one structure-repair call can be projected at, on the repair target
   * (`previewStructureRepairCeiling`), when the route is wired; absent or null: no route. Root 0's room adds that call to
   * its first attempt and its own retry, at the target's price in `providerPrices` (`rootZeroKeepRoomMicros`): a routed
   * root 0 may send its first POST, the repair call and its own second POST (refused-repair salvage B), so its room never
   * under-counts them. No price for the target (local mode) adds nothing. Set, it also has a reclaim replay the calls A1
   * and B answered (`replayingGateway`).
   */
  readonly structureRepairCeiling?: Readonly<{ providerRef: string; requestBytes: number; completionTokenCeiling: number }> | null;
  /**
   * ENGINE MONEY RULE (spec §14.4.5), TASK M3: where the owner-side disclosure
   * row goes (default: `ServeDisclosureRepository` on the runner's pool) and
   * where a failure to write it is logged (default: one code-only JSON line).
   * The row can never change the answer: its writer never throws.
   */
  readonly serveDisclosure?: Readonly<{
    store?: Pick<ServeDisclosureRepository, "insert">;
    log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  }>;
  /**
   * B9 (budget spec §2.9): a call made while arguing that is refused for money —
   * the run's own ceiling, the site's day or the owner's window at a finish
   * edge — is retried at the same call site with the same framed prompt on the
   * run's other claim-eligible makers, cheapest first (`providerPrices`); the
   * first position's own call gets the same try. A cheaper maker that cannot
   * serve (a dead transport, content refused after its repairs) hands the
   * search on, and when nobody serves the planned refusal travels: while
   * arguing, a clean stop, never a failed run. On the first position's own
   * call a cheaper maker whose transport died hands its ProviderCallFailedError
   * back, so the cooldown holds and retries; RUN_CEILING_BELOW_FIRST_CALL is
   * raised only when every maker refused. Panel seats never move; a seat
   * refused for money is left out, as a failed seat is today, on every panel.
   * `true` only in hosted mode with the costEnvelopePolicy row's three band
   * members (the shipped main.ts: `envelopeBand !== null`); absent is today's
   * behaviour: no call while arguing ever moves, and a money-refused seat
   * stops the arguing as M2 rules.
   */
  readonly bodyCostFallback?: boolean;
  /**
   * How the panel scores a path debate's arguments, from the debate's settings version (its panelScoringPolicy row):
   * PER_PATH asks each grading model once per path and round (apps/runner/src/panel-path-batch.ts), when the debate's calls
   * run together; PER_ARGUMENT, or absent, is the panel of one call per argument and model, byte for byte.
   */
  readonly panelScoring?: "PER_ARGUMENT" | "PER_PATH";
  /**
   * B9: where each moved call's owner record goes (default:
   * `RunCostSubstitutionRepository` on the runner's pool) and where the moved
   * call and a failed write are logged (default: `logBodyCostFallback`). The
   * record can never change the debate: its writer never throws.
   */
  readonly costSubstitutions?: Readonly<{
    store?: Pick<RunCostSubstitutionRepository, "record">;
    log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  }>;
  /**
   * Debate shape (spec 2026-10-12 §3.3 step 1): where a shaped run's map is stored and read back (a re-claimed run
   * reuses its stored map and asks nothing again). Absent: the runner's pool. Never read by a run without a shape.
   */
  readonly mapChoices?: Readonly<{
    store: Pick<MapChoiceRepository, "writeMapRun" | "writeMapPosition" | "readMapResultForRun">;
  }>;
  readonly critique?: RunnerCritiqueSettings;
  readonly additionalMakers?: readonly RunnerCritiqueSettings[];
  /** DR-182 VROW-5: one immediate, no-hold health check at work-item claim. `stays`: whether the debate still has its private content. */
  readonly claimTimeProbe?: (member: DiscoveredPanelMember, stays: () => Promise<boolean>) => Promise<{
    readonly state: "HEALTHY" | "ABSENT";
    readonly modelId: string | null;
    readonly failureCode: string | null;
  }>;
  /** Preview only: the panel's checks at a pickup, held to each gate's own count (pickup-checks.ts), in place of `claimTimeProbe` one by one. */
  readonly pickupChecks?: Pick<PickupChecks, "panel">;
  /** The way back in line (./back-in-line.ts). Absent: a debate that finds too few companies' AIs at its first pickup is stopped. */
  readonly backInLine?: BackInLine;
  /** Probe sealed synthesis identities outside the selected plan's debate panel. `notAsked`: its gate's count let no check leave. */
  readonly claimTimeSynthesisRoleProbe?: (providerRef: string, stays: () => Promise<boolean>) => Promise<{
    readonly state: "HEALTHY" | "ABSENT";
    readonly modelId: string | null;
    readonly failureCode: string | null;
    readonly notAsked?: true;
  }>;
  /**
   * Role rotation, Task 11 (orchestrator ruling 2026-10-11): may the SEALED answer-role ref `roleRef` stand in for a
   * rotated debate's pinned member that is not claim-eligible? Only when the debate's start-of-debate estimate already
   * covers that ref's model. Absent: yes — off the preview the estimate prices the sealed roles exactly as for a debate
   * that is not rotated. The preview's runner answers with `previewSealedRoleFallbackCovered` (its rotated estimate
   * prices only the panel's models). No: the pinned role refuses with today's J24.
   */
  readonly answerRoleFallbackCovered?: (input: Readonly<{
    roleRef: string;
    panel: readonly DiscoveredPanelMember[];
  }>) => boolean;
  /**
   * Run resilience (spec docs/superpowers/specs/2026-10-12-preview-run-resilience-design.md; rulings R-a, R-b, R-c):
   * the preview's facts about each provider ref — the gate its calls go through and the model it serves — and, by
   * being set at all, the preview's run resilience:
   *  · (b) the re-claim check reads each maker's own attempts (the counting gateway already does, per request);
   *  · (d) a per-run sit-out book (`createRunSitOutBook`) wraps every claim-eligible maker's gateway: a model whose
   *    call ends in gate-proven unbilled refusals, or every member behind a gate that is unavailable (fix (c)), sits
   *    out the rest of the run, with no ten-minute hold (R-a); roots, panels, reviews, expansion, the answer roles and
   *    the story leave it out and keep their existing disclosures (R-b);
   *  · (a) the answer and story roles move on, with ROLE_UNAVAILABLE, from a member that sits out.
   * Absent (hosted and local, R-c): every one of those paths is today's, byte for byte. main.ts sets it from
   * `previewRunResilience` on the preview only.
   */
  readonly runResilience?: RunResilienceSettings;
  /**
   * Parallel AI calls (spec docs/superpowers/specs/2026-10-12-parallel-calls-design.md §3.2): the runner's one call
   * scheduler. Each claimed debate opens a lane in it, and every claim-eligible maker's gateway (its judge's too) goes
   * through that lane, outside the sit-out book, so body, serve and story calls all wait for a slot under the register's
   * limits (absent row: one call at a time per debate). The lane closes when `execute` ends, after the story. Absent:
   * nothing is wrapped, today's runner (and, like an absent row, today's one-call-after-another debate: Task 10).
   */
  readonly callScheduler?: CallScheduler;
  /**
   * Debate shape (spec 2026-10-12 §3): set at boot when the register seals debateShapePolicy (with its map hash).
   * A run whose receipt carries a shape needs it (DEBATE_SHAPE_RUNNER_UNCONFIGURED otherwise, Task 12); a run without
   * one never reads it. Absent: today's runner. A shaped run reads its map hash (the map's calls are checked against
   * it) and argues the shape (Task 13: the Phase 2a per-run refusal is gone).
   */
  readonly debateShape?: DebateShapeRunnerSettings | null;
  /**
   * Engine redesign (spec 2026-10-15 §3.3; INTERFACE §2.3): the seal every run's engine calls carry, read at boot when the
   * register seals an engineVersionPolicy row (enabled or not) with the length row and the code's engineContractHash. The
   * hosted and local loaders always set it (a version without the row is refused at boot), and a runner built by hand
   * hands it over too; a receipt without the engine member is set aside before it is read.
   */
  readonly engine: EngineRunnerSettings;
  /**
   * Perplexity plan 2026-10-30, task W3-1: the web step's settings (run-settings.ts `runnerWebSearchSettings`), a process
   * member. Set, every shaped run whose map argues its own answers runs the web step after the map's answer check (Free
   * and the off switch make no call). Absent (fixtures, local mode's acceptance root): no web step, nothing recorded.
   */
  readonly webSearch?: WebStepRunnerSettings;
  /**
   * Side-by-side spec §13 (S5 adds them, S6 reads them): the debate's own version's story policy (null: the version
   * sealed no story rows) and its call-lane limits (`perDebate`, `perModelPerDebate`, from its callConcurrencyPolicy
   * row; absent: one call at a time). Both come from `runnerSettingsOfVersion` (apps/runner/src/run-debate-members.ts).
   * S6: every story write carries `storyPolicy` and the debate's lane opens with `callLaneLimits`; absent: the story
   * writer's own policy and the scheduler's own limits, today's runner.
   */
  readonly storyPolicy?: StoryPolicy | null;
  readonly callLaneLimits?: Readonly<{ perDebate: number; perModelPerDebate: number }>;
  /**
   * Side-by-side spec §13 (S6), process members: the per-version resolver (main.ts and the practice runner:
   * `(version) => runnerSettings.settingsFor(version)`, the loader's cache) and the run → version map the money seams
   * and (addition D17) the preview's thinking table read by run id. With the resolver, each debate runs on its own
   * stamped version's merged settings (`mergeRunnerSettings`); absent (fixtures, acceptance/main.ts, plan D7): the
   * boot's settings, today's single-version runner.
   */
  readonly settingsForVersion?: (registerVersion: number) => Promise<RunnerSettingsResolution>;
  readonly runSettingsVersions?: RunSettingsVersions;
  /**
   * V4 start step, Task 53 (plan Review Focus 2), a process member: the run → final-writer terms map the preview call policy reads
   * by run id (`finalWriterTermsOf`, Task 3). Set at the claim from the claimed run's own receipt, before any call: a v2 run's plan
   * (Free or paid), a v1 run none. Absent (fixtures, hosted without the preview policy): nothing is told.
   */
  readonly runFinalWriterTerms?: RunFinalWriterTerms;
  /**
   * V4 start step, Task 53 (spec 2026-11-03 §4.3): a path debate's stores, on the runner's pool: the paths sealed at Start (0159), each
   * path's root and the gap round (0160), and each path's step and points (0161). A run admitted with shape receipt v2 needs the first
   * two (PATHS_RUNNER_UNCONFIGURED otherwise, before any call); without `pathProgress` nothing of the progress is written. A v1 run
   * never reads them.
   */
  readonly startPaths?: StartPathsStore;
  readonly pathResults?: PathResultsStore;
  readonly pathProgress?: PathProgressStore;
  /**
   * V4 start step, Task 56 ("Let the AIs carry on to the report"), a process member: where the story stage of a settled first
   * debate records it DUE for the API's carry-on tick (`recordCarryOnDueSafely`; main.ts hands it the paths store above). Absent:
   * nothing is marked, so nothing carries on.
   */
  readonly carryOn?: Pick<StartPathsStore, "recordCarryOnDue">;
  /**
   * The model, vendor and preview gate each provider ref's calls use (`previewCallSubjects` on the preview,
   * `targetCallSubjects` elsewhere). Read only with `callScheduler`; absent, each ref is its own model behind no gate.
   */
  readonly callSubjects?: CallSubjectResolver;
  /**
   * The AIs of OTHER companies (first asked first) that can be asked now to check a point or an answer of a debate admitted on one
   * company's AIs: they head its ordered list of checkers (shape-seats.ts `oneCompanyCheckersOf`). Asked each time a check starts, so
   * the answer may change while the debate runs. ONE object for the whole process (`createOtherCompanyCheckers`): it is also how they
   * are asked, so what one debate learnt of a gate holds for all. Read for a one-company debate only. Absent: no other company's.
   */
  readonly oneCompanyOtherCheckers?: OtherCompanyCheckers;
  /**
   * Notices, while a debate admitted on one company's AIs runs, that an AI of another company can be reached again
   * (returning-companies.ts): told here of each pickup and of its end. `oneCompanyOtherCheckers` names the AIs it found, so the two are
   * given together. ONE object for the whole process. Absent: nobody is looked for.
   */
  readonly returningCompanies?: Pick<ReturningCompanies, "pickup">;
  /**
   * How a one-company debate asks its OWN company's AIs to check, so that an AI of it that cannot be reached never closes the gate the
   * debate stands on (own-company-checks.ts). ONE object for the whole process. Read for a one-company debate only. Absent (no spending
   * gates): every check is made as any other call.
   */
  readonly oneCompanyOwnChecks?: OwnCompanyChecks;
  /**
   * The gateways hold a check back rather than let it close its gate (checks-spare-gates.ts), and have sent one that was not delivered
   * once more already: such a review is not tried again with that reviewer, the point goes to one of another company. Absent (no spending
   * gates): the site is tried once more after its hold, as ever.
   */
  readonly checksSpareTheirGates?: true;
  /**
   * The provider refs whose gateway has the vendor's own count of a packet (main.ts: `targetCountsTokens`, a target on Anthropic's
   * wire). A path story's checker that the 100K line kept from its draft asks a backup checker among these before the draft is served
   * not checked. Absent: none.
   */
  readonly countedProviderRefs?: readonly string[];
  /**
   * Ruling R31 (preview only): awaited by every lane call BEFORE it asks for a slot (`laneGateway`'s `beforeSlot`).
   * main.ts sets it to the runner-wide busy coordinator's `admit(subject.model)`, so a call to a busy model waits
   * holding no debate, model or gate slot. Read only with `callScheduler`; absent (hosted and local), nothing waits
   * before the slot.
   */
  readonly callBeforeSlot?: (subject: CallSubject) => Promise<void>;
  /**
   * Spec §3.6: where the claim renewals of a running debate go — a repository on the runner's own small keep-alive
   * pool, so a burst of a debate's writes never keeps a renewal waiting for a connection. Absent: the runner's pool.
   */
  readonly renewals?: Pick<WorkItemRepository, "renewClaim">;
  readonly scoringOperator?: ScoringOperatorRegisterInput;
  readonly runDeathPolicy?: RunDeathPolicy;
  readonly hiddenNodeScoreThreshold?: {
    readonly value: number;
    readonly sourceRef: string;
  };
  readonly holdRecorder?: HoldRecorder;
  readonly resolveTerminalActivations?: (input: {
    readonly runId: string;
    readonly waitingRows: readonly string[];
    /** The runner's own declaration of the terminal boundary being drained
     * (TERM-01/DR-139): this completion persists an answer record in the same
     * sequence. It is the same authority that supplies runId and waitingRows. */
    readonly completion: TerminalCompletionDeclaration;
  }) => Promise<readonly (CompletionActivationResolution & {
    /** Recorded execution of the row's scoped check, when one exists.
     * ACTIVE with no recorded execution is the DR-139(4) owed-check case. */
    readonly executedCheckRef?: string | null;
    /** DR-141(2): the row's evaluation consulted the DR-021 knob-10
     * question-type fallback; the travelling label rides the answer. */
    readonly typeFallbackConsulted?: boolean;
  })[]>;
}

export interface ValueOverlayExecutionInput {
  readonly runId: string;
  readonly propagationRunId: string;
  readonly criterionCandidates: readonly CriterionCandidate[];
  readonly actualEvidenceRefs: readonly string[];
  readonly options: readonly OptionVector[];
  readonly weightSource: WeightSource;
  readonly findingFacts: readonly string[];
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/**
 * FIX-HS1-eval-fence (hate-speech TEST rehearsal, 2026-09-30): a model reply
 * read as a structured value. The evaluator and the composer used to read it
 * with a strict `JSON.parse`, so a schema-valid verdict inside a ```json fence
 * ended live runs `EVALUATOR_CONTRACT_ERROR`, while the judge and panel paths
 * already read theirs with `parseStructuredArtifact` (raw, one fence, the first
 * balanced object). Every runner reader decodes here, the judge path's way, so
 * a call's classifier and its parser accept the same replies. A reply no
 * strategy decodes is refused exactly as before: the raw parse's own message.
 *
 * FIX-HS1-eval-fence-r1 (re-check B1, ruling V-24): the judge path's fallback
 * takes the FIRST balanced object, so "PASS, then FAIL" read as PASS and the
 * synthesis loop stopped without the objection the final verdict asked for.
 * A reply that is not raw JSON and opens two or more top-level objects is
 * refused before any strategy runs — the pre-fix refusal, re-asked as before.
 *
 * LG-A (L34): a decoded reply carries `repairs`, every repair the decode made, in order (none for raw JSON; the syntax
 * pass's list for SYNTAX_REPAIRED), so the reading (`readStructuredValue`) logs each one ahead of the fixer's.
 */
type DecodedReply =
  | { readonly decoded: true; readonly value: unknown; readonly repairs: readonly ModelJsonRepair[] }
  | { readonly decoded: false; readonly message: string };

/**
 * How many top-level `{` a reply opens, counting at most two. Outside an
 * object every character is prose, so a stray quote cannot hide a brace;
 * inside one, JSON strings are skipped, so a brace an objection quotes is not
 * a second object. An object left open (a cut reply) still counts. One linear
 * pass: model text is untrusted (CI-1b).
 */
function topLevelObjectsOpened(content: string): number {
  let opened = 0;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const character of content) {
    if (depth > 0 && inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") inString = false;
      continue;
    }
    if (character === "{") {
      if (depth === 0 && ++opened > 1) return opened;
      depth += 1;
    } else if (depth > 0 && character === "}") depth -= 1;
    else if (depth > 0 && character === "\"") inString = true;
  }
  return opened;
}

/**
 * All-steps format robustness (2026-10-12): the judge path's strategies now end with the story's two late repairs
 * (straight quotes inside a text escaped; only for a reply that finished normally, closing brackets), so `ending` —
 * how the reply ended, as the gateway saw it — is passed through. Without it the ending is unknown and the last repair
 * is not made. The decoded reply names every repair it needed, in order (LG-A, L34: a reply read through the syntax
 * pass, SYNTAX_REPAIRED, carries its repairs too; the classification's `jsonRepair` / `jsonRepairs`).
 */
function decodeStructuredReply(content: string, ending?: ModelReplyFacts): DecodedReply {
  try {
    return { decoded: true, value: JSON.parse(content), repairs: [] };
  } catch (error) {
    const refused: DecodedReply = { decoded: false, message: error instanceof Error ? error.message : String(error) };
    if (topLevelObjectsOpened(content) > 1) return refused;
    const tolerant = parseStructuredArtifact(content, z.unknown(), ending);
    return tolerant.kind === "PARSED" ? { decoded: true, value: tolerant.value, repairs: parsedStructuredRepairs(tolerant) } : refused;
  }
}

/**
 * LG-A Task 7b (controller ruling): the writer's and checker's texts face the reader, so the fixer KEEPS a stray text
 * under a name the schema declares as a text (a root `text` beside `segments[].text`) and the reply stays refused,
 * instead of dropping the AI's words. Names the schema never declares (`notes`) are still dropped.
 */
const RUNNER_READER_FIX_OPTIONS = Object.freeze({ keepDeclaredTexts: true });

/**
 * LG-A (spec 2026-10-15, L31): the runner's ONE structured reading (writer and checker): decode; the schema; when the
 * schema refuses, the reply fixer (on `guide` when the step has one; `RUNNER_READER_FIX_OPTIONS`), then the schema
 * again. The classifier and the parser both call it, so a call accepts exactly the replies its step then reads.
 */
function readStructuredValue<T>(content: string, schema: z.ZodType<T>, ending?: ModelReplyFacts, guide?: z.ZodType):
  | { readonly ok: true; readonly value: T; readonly repairs: readonly ModelJsonRepair[] }
  | { readonly ok: false; readonly parseStatus: "PARSE_FAILED"; readonly message: string }
  | { readonly ok: false; readonly parseStatus: "SCHEMA_FAILED"; readonly message: string; readonly failureClass: ReplyFailureClass } {
  const reply = decodeStructuredReply(content, ending);
  if (!reply.decoded) return { ok: false, parseStatus: "PARSE_FAILED", message: reply.message };
  const parsed = schema.safeParse(reply.value);
  if (parsed.success) return { ok: true, value: parsed.data, repairs: reply.repairs };
  const fixed = fixReplyStructure(reply.value, guide ?? schema, RUNNER_READER_FIX_OPTIONS);
  const refixed = fixed === null ? null : schema.safeParse(fixed.value);
  if (refixed !== null && refixed.success) return { ok: true, value: refixed.data, repairs: [...reply.repairs, ...fixed!.repairs] };
  // LG-A Task 7b review, I-1: the class is decided here, where the fixer's schema is known, so an absent member with one
  // possible value (the writer's served_number_refs) counts as form; the gateway, which cannot see the schema, reads it.
  const message = parsed.error.message;
  return { ok: false, parseStatus: "SCHEMA_FAILED", message,
    failureClass: replyFailureClassOf({ rawText: content, parseStatus: "SCHEMA_FAILED", parseError: message }, ending, guide ?? schema) };
}

function parseContent<T>(content: string, schema: z.ZodType<T>, code: string, ending?: ModelReplyFacts, guide?: z.ZodType): T {
  const read = readStructuredValue(content, schema, ending, guide);
  if (!read.ok) throw new TypedDomainError(code, read.message);
  return read.value;
}

function classifyStructuredContent<T>(content: string, schema: z.ZodType<T>, ending?: ModelReplyFacts, guide?: z.ZodType): ContentClassification {
  const read = readStructuredValue(content, schema, ending, guide);
  if (read.ok) return parsedWithRepairs(read.repairs);
  return read.parseStatus === "SCHEMA_FAILED"
    ? { parseStatus: read.parseStatus, parseError: read.message, failureClass: read.failureClass }
    : { parseStatus: read.parseStatus, parseError: read.message };
}

/**
 * L4-F11 / DL4-F4: the serve-chain repair packet used to append
 * `Machine parse error: ${parseError}` — the zod message, which quotes the
 * model's own rejected output — into a fresh user turn. It now appends one
 * fenced block carrying the typed code and the schema path, and
 * `buildFramedRepairPrompt` refuses anything that is not a machine locator.
 */
// Exported (all-steps format robustness, 2026-10-12) so the preview practice's formats lanes hand the gateway the same
// repair packet the runner does (tools/preview-practice/practice-lanes.ts).
export function buildSchemaRepairPacket(framed: FramedPrompt, rejected: {
  readonly parseStatus: string;
  readonly parseError: string;
}): PromptPacket {
  return buildFramedRepairPrompt(framed, schemaFailureLocator(rejected));
}

/**
 * ENGINE MONEY RULE, TASK M4 review fix I-1 — THE WRITER'S CITATIONS, CHECKED
 * AS CONTENT. Two ways a draft can name the engine's internals, each refused by
 * the writer's content classifier so the provider's own repair re-asks the
 * SAME call (the model's words are never rewritten):
 *
 *  · `COMPOSED_TEXT_NAMES_A_NODE` — a segment's prose names a node the way the
 *    digest does (`(n12)`) or by a UUID. The person reads the prose; the
 *    engine's ids are not theirs to read (the owner's rule: no internals in
 *    the answer). The checker reads only the prose and its objections return
 *    word for word, so "cite the digest node" is exactly what invites this.
 *  · `COMPOSED_REF_NOT_IN_DIGEST` — a `node_refs` entry the digest does not
 *    carry: unknown, a real id where the digest showed short refs, or a point
 *    the spine left out. It used to end the run FAILED; now it is re-asked.
 *
 * Practice debate 2 (2026-10-12), problem 7 adds two more, read the same way
 * (`synthesisWordingRefusalsIn`, language-independent like the story's):
 *
 *  · `COMPOSED_TEXT_PRINTS_A_SCORE` — a segment's prose prints a strength the
 *    material shows ("0.96", "0,96", the exact float), unless the person's
 *    question or a debater's statement states that figure itself.
 *  · `COMPOSED_TEXT_USES_ENGINE_CODE` — it uses one of the material's code
 *    tokens (`finalStrength`, `code_label`, `REASONING`, the verdict label,
 *    `number:final-strength` ...).
 *
 * Each is reported the way the story's checks report theirs: `SCHEMA_FAILED`
 * with a JSON array of issues whose `path` is the member's machine address and
 * whose `message` is the code — never a byte the model wrote. When every repair
 * is still refused, any of the four ends the round `SYNTHESIS_NO_ARTIFACT`
 * (`callSynthesisRole`), never a FAILED run: the answer always exists.
 */
export const COMPOSED_CITATION_REJECTIONS = Object.freeze([
  "COMPOSED_TEXT_NAMES_A_NODE",
  "COMPOSED_REF_NOT_IN_DIGEST",
  ...SYNTHESIS_WORDING_REFUSALS
] as const);
type ComposedCitationRejection = typeof COMPOSED_CITATION_REJECTIONS[number];

interface ComposedCitationIssue {
  readonly path: readonly (string | number)[];
  readonly message: ComposedCitationRejection;
}

/** A node ref the writer may cite: `"primary"`, or a node the digest carries that is in the serve set. */
function composedRefResolves(ref: string, citation: ComposedCitationContext): boolean {
  if (ref === "primary") return true;
  const nodeId = resolveDigestNodeRef(citation.digest, ref);
  return nodeId !== null && citation.servedNodes.some((node) => node.nodeId === nodeId);
}

interface ComposedCitationContext {
  readonly digest: SynthesisDigest;
  readonly servedNodes: readonly Readonly<{ nodeId: string }>[];
  /**
   * Review round 2: the id-shaped tokens the person's question and the
   * debate's FULL statements already contain (`idShapedTokensIn`). They are
   * the person's and the debaters' own words, so the prose may repeat them.
   */
  readonly exemptTokens: ReadonlySet<string>;
  /**
   * Problem 7 (2026-10-12): the scores and code tokens this request's material
   * shows, less the person's own (`synthesisWordingIndex`). Absent, the prose is
   * checked for internal node names only, as before; the runner and the preview
   * practice always pass it.
   */
  readonly wording?: SynthesisWordingIndex;
  /**
   * Reply language (2026-10-12): the person's question, whose language every
   * segment's prose must be in (`replyLanguageCheck`). Without it the prose's
   * language is not checked.
   */
  readonly questionLine?: string;
  /**
   * Question language (spec 2026-10-13 L6): a shaped run's lock. With it, the prose is checked against the lock
   * (`replyLanguageCheckFor`), never a re-guess of the question; absent, today's check.
   */
  readonly questionLanguage?: QuestionLanguage;
}

/**
 * Question language (spec 2026-10-13 L6; ruling L-SHAPED-ONLY, final review I2): THE RUN'S LOCK, decided by its
 * RECEIPT. A receipt with a shape (`envelope_basis.shape`) reads the stored tag and name back as the lock
 * (`questionLanguageFromRun`: null for "und" or a stored fallback name) — also when the run is left with one maker at
 * claim, so it is told and checked in the one language the API stored for it. A receipt with no shape is never locked,
 * whatever pair it stored: today's directive, fields and reply check, byte for byte.
 */
export function runQuestionLanguageLock(
  receiptShape: unknown, run: Readonly<{ argumentLanguageTag: string; argumentLanguageName: string }>
): QuestionLanguage | null {
  return receiptShape === null || receiptShape === undefined ? null
    : questionLanguageFromRun(run.argumentLanguageTag, run.argumentLanguageName);
}

/** Reply language (2026-10-12): the answer's prose, and the checker's objection (the next round's material). */
export const COMPOSED_PROSE = Object.freeze(["segments.*.text"] as const);
export const EVALUATOR_PROSE = Object.freeze(["objection"] as const);

/**
 * The writer's content classifier: the structured read first (`readStructuredValue`: the composition schema, and
 * when it refuses, the reply fixer on `compositionFixGuide`, then the schema again; LG-A, L31), then every segment's
 * prose and every cited ref (I-1), on the value that read returned. A token the person's
 * question or a node's full statement already states is exempt from the prose
 * check (review round 2). Deterministic, and it never throws on model content.
 */
export function classifyComposedContent(content: string, citation: ComposedCitationContext, reply?: ModelReplyFacts): ContentClassification {
  const structured = classifyStructuredContent(content, compositionSchema, reply, compositionFixGuide);
  if (structured.parseStatus !== "PARSED") return structured;
  const composed = parseContent(content, compositionSchema, "COMPOSITION_CONTRACT_ERROR", reply, compositionFixGuide);
  const issues: ComposedCitationIssue[] = [];
  for (const [segmentIndex, segment] of composed.segments.entries()) {
    if (nodeIdsNamedInText(citation.digest, segment.text, citation.exemptTokens).length > 0) {
      issues.push({ path: ["segments", segmentIndex, "text"], message: "COMPOSED_TEXT_NAMES_A_NODE" });
    }
    if (citation.wording !== undefined) {
      for (const refusal of synthesisWordingRefusalsIn(segment.text, citation.wording)) {
        issues.push({ path: ["segments", segmentIndex, "text"], message: refusal });
      }
    }
    for (const [refIndex, ref] of segment.node_refs.entries()) {
      if (!composedRefResolves(ref, citation)) {
        issues.push({ path: ["segments", segmentIndex, "node_refs", refIndex], message: "COMPOSED_REF_NOT_IN_DIGEST" });
      }
    }
  }
  if (issues.length > 0) return { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) };
  // Reply language (2026-10-12): checked once the citations hold, so a refusal names one kind of fix.
  const language = citation.questionLine === undefined ? [] : replyLanguageCheckFor(citation.questionLine, citation.questionLanguage, COMPOSED_PROSE)(composed);
  return language.length === 0
    ? structured
    : { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(language) };
}

/** The citation rejection a classifier error names first, or null for any other rejection. */
export function composedCitationRejectionOf(parseError: string): ComposedCitationRejection | null {
  try {
    const issues = JSON.parse(parseError) as unknown;
    const first = Array.isArray(issues) ? issues[0] as { readonly message?: unknown } | undefined : undefined;
    const code = first?.message;
    return typeof code === "string" && (COMPOSED_CITATION_REJECTIONS as readonly string[]).includes(code)
      ? code as ComposedCitationRejection
      : null;
  } catch {
    return null;
  }
}

/**
 * The writer's repair turn: the machine path of the first rejected member and the rule it broke, a citation rejection by its
 * own code (the engine's constant, which says what to fix), as every step's full re-ask names its first failure
 * (`schemaFailureLocator`).
 */
// Exported for the same reason as `buildSchemaRepairPacket`.
export function buildComposedRepairPacket(framed: FramedPrompt, rejected: {
  readonly parseStatus: string;
  readonly parseError: string;
  /** LG-A (L33): set only on a routed call's rejection (RejectedProviderContent.failureClass). */
  readonly failureClass?: ReplyFailureClass;
}): PromptPacket {
  return buildFramedRepairPrompt(framed, schemaFailureLocator(rejected));
}

/**
 * T9 (goal 263-266): a SYNTHESIZER or EVALUATOR call whose transport dies is
 * one of the four enumerated COMPONENTS_ONLY crash classes — a death, not a
 * quality judgement. It is typed HERE, at the seam, so the serve chain can name
 * the class without catching every error it sees. Content refusals keep their
 * existing organ code: a provider that answered with unusable content is a
 * contract error, not a dead transport.
 *
 * Task M4 review fix I-1: ONE content refusal is typed differently. A writer
 * whose every repair still named an internal id in its prose, or cited a node
 * the digest does not carry, has produced no draft the engine may serve: that
 * is `SYNTHESIS_NO_ARTIFACT`, the sealed chain's own class. A later round then
 * keeps the complete round before it (M3), and a first round ends
 * components-only (which the M5 floor answers) — never a FAILED run.
 *
 * Final review I-1: a CHEAPER maker's content refusal (its organ code here) is
 * mapped to `SYNTHESIS_NO_ARTIFACT` one level up, by `fallbackContentRefusal`,
 * because only there is it known that the maker was a fallback. The PLANNED
 * maker's content refusal (either code) goes to an AI of another company one
 * level further up (`callServeRoleWithBackups`).
 */
// A16c fix round 1 (Minor 6): exported so its mapping of a bare usage cap is pinned by a unit test.
export async function callSynthesisRole<T>(
  call: () => Promise<T>,
  site: { readonly role: SynthesisRoleName; readonly callSiteKey: string },
  organFailureCode: string
): Promise<T> {
  // A15: the call is a SEAT call, so this translation sits OUTSIDE it — the
  // seat caller sees the raw provider failure (A16 decides a backup on it) and
  // only what finally leaves the seat is typed for the serve chain.
  try {
    return await call();
  } catch (error) {
    if (error instanceof ProviderContentUnacceptedError) {
      const citation = site.role === "SYNTHESIZER" && error.lastParseStatus === "SCHEMA_FAILED"
        ? composedCitationRejectionOf(error.lastParseError)
        : null;
      if (citation !== null) {
        throw new TypedDomainError(
          "SYNTHESIS_NO_ARTIFACT",
          `The synthesizer's last repair at ${site.callSiteKey} was still refused: ${citation}`
        );
      }
      throw new TypedDomainError(organFailureCode, error.lastParseError);
    }
    if (error instanceof ProviderCallFailedError) {
      // The gateway's own failure rides as the cause, so the answer's backups read what really ended the call.
      const death = new TypedDomainError(
        "SYNTHESIS_TRANSPORT_DEATH",
        `${site.role} transport exhausted after ${String(error.attempts)} attempts at ${site.callSiteKey}`
      );
      death.cause = error;
      throw death;
    }
    // A16: a usage cap that reached a synthesis role through BOTH members of its
    // seat (or a seat without a runner-up) is a dead transport for the serve
    // chain — the components-only TRANSPORT_DEATH class — never a crash. The
    // gateway wraps a cap as ProviderCallFailedError (pre-flight ruling F11), so
    // the branch above takes it; this one keeps a bare cap from a double safe.
    if (error instanceof TypedDomainError && error.code === PROVIDER_USAGE_CAP) {
      const death = new TypedDomainError(
        "SYNTHESIS_TRANSPORT_DEATH",
        `${site.role} hit a subscription usage cap at ${site.callSiteKey}`
      );
      death.cause = error;
      throw death;
    }
    throw error;
  }
}

/**
 * ENGINE MONEY RULE (spec 2026-09-26 §14.4.2), TASK M3 — THE RUNNER'S PRICE MAP.
 *
 * providerRef → the target's price, in the shape `@debateai/budget` charges
 * with. It exists so a cheaper maker can be tried FIRST when the planned
 * answer-writing call is refused for money; it never decides whether a call
 * fits (the per-call money seam does, before sending) and it is never sealed:
 * prices live with the provider targets, and no register row may carry one.
 *
 * HOSTED only. Local mode is the relays and loopback model servers, which cost
 * nothing and have no money ceiling, so its map is empty and a fallback — which
 * a local run can never need — would follow the roster order. A target with no
 * declared price is left out rather than priced at a guess; in hosted mode
 * `assertPricedProviderTargets` has already refused one.
 *
 * The one price reader is `providerTargetPrice`. Each price is a frozen copy,
 * and the map is handed over typed read-only: nothing in the runner writes it.
 */
export type ProviderPriceMap = ReadonlyMap<string, ProviderTargetPrice>;

const EMPTY_PROVIDER_PRICES: ProviderPriceMap = Object.freeze(new Map<string, ProviderTargetPrice>());

export function buildProviderPriceMap(
  targets: readonly ProviderDiscoveryTarget[],
  mode: "hosted" | "local"
): ProviderPriceMap {
  if (mode !== "hosted") return EMPTY_PROVIDER_PRICES;
  const prices = new Map<string, ProviderTargetPrice>();
  for (const target of targets) {
    const price = providerTargetPrice(target);
    if (price !== null) prices.set(target.providerRef, Object.freeze({ ...price }));
  }
  return Object.freeze(prices);
}

/** A claim-eligible maker, as the serve chain's two roles can call it. */
export interface ServeRoleMaker {
  readonly provider: ProviderGateway;
  readonly providerRef: string;
}

/**
 * What THIS request would cost on a target, by the seam's own projection
 * (`projectedCallCeilingMicros`: bytes/2 × input price + max_tokens × output
 * price). The body measured is the one the gateway sends, less the target's
 * own `model` member — a few bytes, alike for every target — so the ORDER is
 * the seam's; whether a call FITS is always the seam's exact decision.
 *
 * A price the projection cannot use (malformed, or a charge too large to
 * represent) ranks the maker as unpriced rather than failing the search: the
 * order can never be the reason an answer is not written, and the seam still
 * refuses whatever does not fit.
 */
function projectedServeCallMicros(
  request: Pick<ProviderCallRequest, "packet" | "bound">,
  price: ProviderTargetPrice
): number | null {
  try {
    const completionTokenCeiling = lengthRetryTokenCeiling(request.bound.tokenCeiling, 0);
    return projectedCallCeilingMicros(price, {
      requestBytes: Buffer.byteLength(JSON.stringify({
        max_tokens: completionTokenCeiling,
        messages: request.packet.messages
      }), "utf8"),
      completionTokenCeiling
    });
  } catch {
    return null;
  }
}

/**
 * ENGINE MONEY RULE (spec §14.4.2), TASK M3 — WHO IS TRIED AFTER A MONEY
 * REFUSAL, AND IN WHICH ORDER.
 *
 * Every OTHER claim-eligible maker, once each, cheapest first by the projected
 * cost of this exact request; a maker the map has no price for comes after
 * every priced one; ties, and the whole list when the map is empty (local
 * mode), keep the roster order. For the checker, every maker other than the
 * one that wrote the draft under check comes first (`preferNot`); the writer
 * itself is offered last, so it checks its own draft only when nothing else
 * fits — and the disclosure row says so.
 *
 * Run resilience (spec 2026-10-12, fix (a)): with the preview's sit-out book (`sitOut`), a maker that sits out the
 * rest of the run is never offered, and when the planned maker moved because IT sits out (`avoidGate`: its gate), a
 * maker behind another gate comes before one behind the same gate — after the checker's `preferNot` rule, before
 * price. Without the book, or for a money refusal with nobody sitting out, the order is exactly today's.
 */
export function servePhaseFallbackOrder(input: Readonly<{
  planned: string;
  claimEligible: readonly ServeRoleMaker[];
  prices: ProviderPriceMap;
  request: Pick<ProviderCallRequest, "packet" | "bound">;
  preferNot: string | null;
  sitOut?: RunSitOutView;
  avoidGate?: string | null;
}>): readonly ServeRoleMaker[] {
  const seen = new Set<string>([input.planned]);
  const candidates: { readonly maker: ServeRoleMaker; readonly index: number; readonly micros: number | null }[] = [];
  const avoidGate = input.avoidGate ?? null;
  for (const maker of input.claimEligible) {
    if (seen.has(maker.providerRef)) continue;
    seen.add(maker.providerRef);
    if (input.sitOut?.sitsOut(maker.providerRef) === true) continue;
    const price = input.prices.get(maker.providerRef);
    candidates.push({
      maker,
      index: candidates.length,
      micros: price === undefined ? null : projectedServeCallMicros(input.request, price)
    });
  }
  const rank = (entry: typeof candidates[number]): readonly number[] => [
    input.preferNot !== null && entry.maker.providerRef === input.preferNot ? 1 : 0,
    // Fix (a): 0 for every maker when no gate is avoided, so the order below is today's.
    avoidGate !== null && input.sitOut?.gateOf(entry.maker.providerRef) === avoidGate ? 1 : 0,
    entry.micros === null ? 1 : 0,
    entry.micros ?? 0,
    entry.index
  ];
  return Object.freeze([...candidates].sort((left, right) => {
    const a = rank(left);
    const b = rank(right);
    for (let position = 0; position < a.length; position += 1) {
      if (a[position] !== b[position]) return a[position]! - b[position]!;
    }
    return 0;
  }).map((entry) => entry.maker));
}

export interface ServeRoleCallOutcome<T> {
  readonly result: T;
  readonly servedBy: ServeRoleMaker;
  readonly fallback: boolean;
  /**
   * Run resilience (spec 2026-10-12, fix (a)): why a fallback served — "ROLE_UNAVAILABLE" when the call moved
   * because the planned maker sits out the rest of the run, "MONEY" for the money fallback; null when the planned
   * maker served. The disclosure row records the role's reason from it (migration 0114's per-role reasons).
   * "BACKUP": an AI of another company answered after the planned one's reply was refused (`callServeRoleWithBackups`).
   */
  readonly movedFor: "MONEY" | "ROLE_UNAVAILABLE" | "BACKUP" | null;
}

/**
 * ENGINE MONEY RULE (spec §14.4.2), TASK M3 — ONE ANSWER-WRITING CALL, WITH
 * THE COST FALLBACK J24 NOW ALLOWS.
 *
 * The planned maker (the sealed role ref) is always asked first. Only a MONEY
 * refusal (`RUN_COST_ENVELOPE_MONEY_REACHED`, raised by the per-call seam BEFORE
 * an attempt is sent) moves the SAME request — the same call site, the same
 * framed prompt object, the same bound and contract — to the next maker in
 * `servePhaseFallbackOrder`. A refused try costs nothing only when the refusal
 * comes on its FIRST attempt: the seam decides before each attempt, so a later
 * repair or length retry refused for money also moves the request on, and the
 * attempts that maker already made stay charged and ledgered. The provider
 * is the only thing that changes; the prompt is never rebuilt. The seam decides
 * what fits: a maker it refuses for money is skipped, and the first that goes
 * through serves. Nothing fits → the planned call's own refusal travels, as it
 * always has.
 *
 * J24 AMENDED, not repealed: every other refusal — the attempt ceiling, a
 * vendor with no usage, a spent day, a dead transport, a vanished role
 * provider, a contract error, anything untyped — travels UNTOUCHED from the
 * planned call, and a fallback that fails for any reason but money ends the
 * search with its own failure. A sealed identity is substituted for cost only.
 *
 * TASK M7 (spec §14.4.6): the VERDICT STORY's calls take this same fallback
 * (`storyCostFallback`). Their money refusal is the story seam's own
 * (STORY_COST_ENVELOPE_REACHED), not the run's, so the caller may name which
 * refusal is money (`refusedForMoney`); the answer-writer's default is the
 * run's money stop, as before.
 *
 * FINAL REVIEW, Important 1: a FALLBACK try's own failure passes through
 * `onFallbackFailure` before it ends the search. The answer-writer and the
 * checker hand it `fallbackContentRefusal`; the story hands nothing, so its
 * failures travel as they are. The planned maker's failure is never mapped
 * here; the answer roles' backups read it one level up (`callServeRoleWithBackups`).
 *
 * RUN RESILIENCE (spec docs/superpowers/specs/2026-10-12-preview-run-resilience-design.md, fix (a); ruling R-c: the
 * preview only). With the run's sit-out book (`sitOut`), a call also moves on from a maker that SITS OUT the rest of
 * the run once its try failed — it was already sitting out (MAKER_SAT_OUT, nothing sent), its gate is unavailable
 * (PROVIDER_GATE_UNAVAILABLE), or its call ended in gate-proven unbilled refusals (busy) — whatever code its failure
 * reached this function under (a serve role's dead transport arrives as SYNTHESIS_TRANSPORT_DEATH). The book is the
 * one judge of all three, so no failure code is read twice. Such a move is ROLE_UNAVAILABLE, never MONEY; makers
 * that sit out are skipped (also one that starts sitting out while the search runs, as a gate halting mid-search
 * does), and a maker behind another gate is tried first. Nobody left: the planned refusal travels, as it always
 * has — on the answer roles a dead transport, which ends the answer components-only on the floor (Task M5), never
 * CALL_BUDGET_EXHAUSTED (fix (b) gives each maker its own allowance). Without the book: today's search, unchanged.
 */
export async function callServeRoleWithFallback<T>(input: Readonly<{
  planned: ServeRoleMaker;
  claimEligible: readonly ServeRoleMaker[];
  prices: ProviderPriceMap;
  preferNot: string | null;
  request: ProviderCallRequest;
  call: (maker: ServeRoleMaker, request: ProviderCallRequest) => Promise<T>;
  refusedForMoney?: (error: unknown) => boolean;
  onFallbackFailure?: (error: unknown, request: ProviderCallRequest) => unknown;
  sitOut?: RunSitOutView;
  /** A maker that may never take this call (the answer checker: one of the draft writer's company); absent, none. */
  barred?: (maker: ServeRoleMaker) => boolean;
}>): Promise<ServeRoleCallOutcome<T>> {
  const refusedForMoney = input.refusedForMoney ?? ((error: unknown) => envelopeStopKind(error) === "MONEY");
  const satOut = (maker: ServeRoleMaker): boolean => input.sitOut?.sitsOut(maker.providerRef) === true;
  try {
    return Object.freeze({
      result: await input.call(input.planned, input.request), servedBy: input.planned, fallback: false, movedFor: null
    });
  } catch (refusal) {
    // Fix (a): the book is read AFTER the try, so a maker the try itself just made sit out moves on too.
    const unavailable = satOut(input.planned);
    if (!unavailable && !refusedForMoney(refusal)) throw refusal;
    const movedFor = unavailable ? "ROLE_UNAVAILABLE" as const : "MONEY" as const;
    for (const maker of servePhaseFallbackOrder({
      planned: input.planned.providerRef,
      claimEligible: input.claimEligible,
      prices: input.prices,
      request: input.request,
      preferNot: input.preferNot,
      ...(input.sitOut === undefined ? {} : {
        sitOut: input.sitOut,
        avoidGate: unavailable ? input.sitOut.gateOf(input.planned.providerRef) ?? null : null
      })
    })) {
      if (satOut(maker) || input.barred?.(maker) === true) continue;
      const fallbackRequest = { ...input.request, providerRef: maker.providerRef };
      try {
        const result = await input.call(maker, fallbackRequest);
        return Object.freeze({ result, servedBy: maker, fallback: true, movedFor });
      } catch (error) {
        if (!refusedForMoney(error) && !satOut(maker)) {
          throw input.onFallbackFailure === undefined ? error : input.onFallbackFailure(error, fallbackRequest);
        }
      }
    }
    throw refusal;
  }
}

/**
 * A CLASSIC DEBATE'S ANSWER CALL WITH ITS BACKUPS: `callServeRoleWithFallback` first, unchanged (the planned maker, then
 * the cheaper makers for money or a maker that sits out). When what leaves it is the PLANNED maker's own failure and that
 * failure is a refused reply, an unreachable AI, an allowance an earlier copy of this run spent, or a planned checker of the
 * draft writer's company (`answerBackupSignalOf`), AIs of other companies answer the same request in its place, at most
 * ANSWER_BACKUPS_PER_SITE, each in turn (`askAnswerBackups`, apps/runner/src/answer-backups.ts), at the key the planned call used
 * on this run (`backupCallSiteKey`). None left ends the round with nothing to serve, which the serve chain serves. A cheaper
 * maker's own refusal keeps its ending (`fallbackContentRefusal`), and every stop travels as before.
 */
export async function callServeRoleWithBackups<T>(input: Parameters<typeof callServeRoleWithFallback<T>>[0] & Readonly<{
  role: "SYNTHESIZER" | "EVALUATOR";
  backups: AnswerBackups;
  /** The key the planned call was recorded under on this run (its seat marker included); absent, the request's own. */
  backupCallSiteKey?: () => string;
  /** The members the planned seat call asked (its main, its runner-up): when it failed, none of them is asked as a backup. */
  seatFailedRefs?: () => readonly string[];
}>): Promise<ServeRoleCallOutcome<T>> {
  const planned: { failure: unknown; failed: boolean } = { failure: null, failed: false };
  try {
    return await callServeRoleWithFallback({
      ...input,
      call: async (maker, request) => {
        try {
          return await input.call(maker, request);
        } catch (error) {
          if (maker === input.planned) {
            planned.failure = error;
            planned.failed = true;
          }
          throw error;
        }
      }
    });
  } catch (error) {
    // Only the planned maker's failure, travelling as it came out of its own call, is read for a backup.
    const signal = planned.failed && error === planned.failure
      ? answerBackupSignalOf(error, { sitsOut: false, deadTransport: input.backups.deadTransport })
      : null;
    if (signal === null) throw error;
    const callSiteKey = input.backupCallSiteKey?.() ?? input.request.callSiteKey;
    const backed = await askAnswerBackups({
      ...input.backups, role: input.role, callSiteKey, plannedRef: input.planned.providerRef, refusal: error, signal,
      ...(input.seatFailedRefs === undefined ? {} : { seatFailedRefs: input.seatFailedRefs() }),
      call: (backup) => input.call(backup, backupAnswerRequest(input.request, backup.providerRef, callSiteKey))
    });
    return Object.freeze({ result: backed.result, servedBy: backed.servedBy, fallback: false, movedFor: "BACKUP" as const });
  }
}

/**
 * FINAL REVIEW, Important 1 (spec §14.4.2, §14.4.9) — A CHEAPER MAKER THAT
 * LEAVES NOTHING TO SERVE.
 *
 * A cheaper maker is asked only because the planned one could not be paid.
 * When its draft or verdict is then refused for its CONTENT after its own
 * repairs — the writer's or the checker's contract, or a verdict whose
 * criteria disagree with it — it has produced nothing the engine may serve:
 * `SYNTHESIS_NO_ARTIFACT`, the sealed chain's own class, exactly as a writer
 * whose repairs never stop naming an id (Task M4, I-1). A later round then
 * keeps the complete round before it (M3), and round 1 ends components-only,
 * which the floor answers (M5). Money is never the reason a run FAILS, and a
 * complete round is never thrown away for it. The owner's row names the stop
 * (`serve_stop` NO_ARTIFACT).
 *
 * The PLANNED maker's own contract failure is never mapped here: it leaves
 * `callServeRoleWithFallback` as it came, and `callServeRoleWithBackups` hands
 * it to an AI of another company, ending SYNTHESIS_NO_ARTIFACT only when none
 * is left. Any other failure — a dead transport, a spend stop, anything
 * untyped — travels as itself.
 */
export const FALLBACK_CONTENT_REFUSAL_CODES: readonly string[] = Object.freeze([
  "COMPOSITION_CONTRACT_ERROR",
  "EVALUATOR_CONTRACT_ERROR",
  "EVALUATOR_VERDICT_INCOHERENT",
  "EVALUATOR_OBJECTION_MISSING"
]);

export function fallbackContentRefusal(
  error: unknown,
  request: Pick<ProviderCallRequest, "role" | "callSiteKey">
): unknown {
  if (!(error instanceof TypedDomainError) || !FALLBACK_CONTENT_REFUSAL_CODES.includes(error.code)) return error;
  const noArtifact = new TypedDomainError(
    "SYNTHESIS_NO_ARTIFACT",
    `The cost fallback's ${request.role} at ${request.callSiteKey} left nothing to serve: ${error.code}`
  );
  noArtifact.cause = error;
  return noArtifact;
}

/**
 * ENGINE MONEY RULE (spec §14.4.6), TASK M7 — THE STORY'S COST FALLBACK, over
 * one run's claim-eligible makers and the runner's price map. It IS the
 * answer-writer's fallback (`callServeRoleWithFallback`, with its order and
 * the seam's projection), handed to the story writer rather than copied into
 * it; the story names its own money refusal. Built per run at the post-settle
 * hook, beside the run's own role resolver, so a story never falls back onto a
 * maker the claim did not find healthy.
 */
export function storyCostFallback(
  claimEligible: readonly ServeRoleMaker[],
  prices: ProviderPriceMap,
  // Run resilience (spec 2026-10-12, fix (a)): the run's sit-out book, so a story role moves on from a member that
  // sits out exactly as the answer roles do. Absent off the preview.
  sitOut?: RunSitOutView
): StoryCostFallback {
  return (input) => callServeRoleWithFallback({ ...input, claimEligible, prices, ...(sitOut === undefined ? {} : { sitOut }) });
}

/**
 * B9 (budget spec §2.9) — CHEAPER MODELS WHILE ARGUING: the body's twin of
 * `servePhaseFallbackOrder` and `callServeRoleWithFallback`.
 *
 * WHICH REFUSALS MOVE A CALL. Money only: the run's own ceiling for arguing
 * (MONEY), the site's day at its finish edge (DAILY) and the run owner's
 * window at its finish edge (ALLOWANCE) — each raised by the seam before
 * anything is sent, so every refused try is free. The attempt ceiling and a
 * vendor that reports no usage never move a call: another model changes neither.
 */
export type BodyFallbackStop = Extract<EnvelopeStopKind, "MONEY" | "DAILY" | "ALLOWANCE">;

const BODY_FALLBACK_STOPS: readonly EnvelopeStopKind[] = Object.freeze(["MONEY", "DAILY", "ALLOWANCE"]);

export function bodyRefusedForMoney(error: unknown): BodyFallbackStop | null {
  const stop = envelopeStopKind(error);
  return stop !== null && BODY_FALLBACK_STOPS.includes(stop) ? stop as BodyFallbackStop : null;
}

/**
 * WHICH CALLS MAY MOVE: the authoring legs — the first position's own call
 * included — the defender, critic and cross-root legs, and the reviews. NEVER a
 * panel seat (`PANEL:`): every run model already sits on the panel, so a swap
 * would give one model two votes. Under the same setting a seat refused for
 * money is LEFT OUT, as a failed seat is today (`runJudgePanel`'s
 * `leaveOutMoneyRefusedSeats`, budget spec §2.9's Panel seats row), and the
 * panel carries on. Answer-writing calls keep their own fallback (M3).
 */
export function bodyCallMayMove(request: Pick<ProviderCallRequest, "role" | "lane" | "callSiteKey">): boolean {
  return request.role === "JUDGE"
    && request.lane === "served"
    && providerCallCostEnvelopePhase(request) === "BODY"
    && (request.callSiteKey === FIRST_POSITION_CALL_SITE_KEY
      || request.callSiteKey.startsWith(`${FIRST_POSITION_CALL_SITE_KEY}:`));
}

/** Why the planned maker could not be paid, as the owner's record names it. */
export function substitutionReason(stop: BodyFallbackStop, callSiteKey: string): RunCostSubstitutionReason {
  switch (stop) {
    case "MONEY":
      // Paid plans S1a: an assigned run's first call carries its seat marker.
      return seatBaseCallSiteKey(callSiteKey) === FIRST_POSITION_CALL_SITE_KEY ? "RUN_FIRST_CALL" : "RUN_ARGUING";
    case "DAILY":
      return "SITE_DAY";
    case "ALLOWANCE":
      return "PERSON";
    default:
      return exhaustive(stop);
  }
}

export interface BodyCallOutcome<T extends ServeRoleMaker> {
  readonly result: ProviderCallResult;
  /** The maker that actually wrote the answer to this call: the node's author, or its reviewer. */
  readonly servedBy: T;
  readonly substitution: Readonly<{ plannedProviderRef: string; reason: RunCostSubstitutionReason }> | null;
}

/**
 * ONE CALL WHILE ARGUING, WITH THE COST FALLBACK. The planned maker is always
 * asked first. Only a money refusal moves the SAME request — the same call
 * site, the same framed prompt object, the same bound and contract — to the
 * next maker in `servePhaseFallbackOrder` (cheapest first by this request's own
 * projection at each maker's price; every other eligible maker once). The
 * seam decides what fits.
 *
 * WHAT A CHEAPER MAKER'S OWN FAILURE DOES — the body's version of the serve
 * twin's FINAL REVIEW, Important 1 (`fallbackContentRefusal`). A cheaper maker
 * is asked only because the planned one could not be paid, so:
 *  · refused for money too → the next maker;
 *  · it could not serve — its transport died after its attempts
 *    (`ProviderCallFailedError`) or its content was refused after its repairs
 *    (`ProviderContentUnacceptedError`) → the next maker. While arguing,
 *    nothing it did can turn the planned money stop into a failure: never a
 *    cooldown hold (`withCooldownRetry` holds only on a transport failure it
 *    is handed), never JUDGE_SCHEMA_FAILURE or NODE_REVIEW_UNAVAILABLE;
 *  · anything else — an untyped error, a database or ledger error, the attempt
 *    ceiling, a vendor with no usage, PRODUCER_GRADING_FORBIDDEN,
 *    PROVIDER_PACKET_TOO_LARGE, any other typed code — travels unchanged and
 *    ends the search (J24: a sealed identity is substituted for cost only).
 * Nobody serves → the PLANNED refusal travels, as it always has: a clean MONEY,
 * DAILY or ALLOWANCE stop while arguing, and the answer is still written (budget
 * spec §1.1, §2.9). On the first position's own call (the bare key or either
 * seat marker), a cheaper maker whose transport died hands its
 * ProviderCallFailedError back, so the cooldown holds and retries;
 * RUN_CEILING_BELOW_FIRST_CALL is raised only when every maker
 * refused (budget spec §2.9, "The first call"). There a money stop is not clean
 * — root 0 fails it as a ceiling below one call — and a maker whose transport
 * died did not refuse: after the hold, root 0's final attempt asks the planned
 * maker first again (refused before sending, free) and then the cheaper makers
 * with the larger attempt count; a second transport death halts the position
 * (MAKER_POSITION_UNAVAILABLE), exactly as the planned maker's own would.
 *
 * Accepted gap, stated: the Judge's own checks after the gateway returned (its
 * re-parse, `resolveClaimType`, a review's bearing count) are not seen here.
 * None can fail for content the gateway's `classifyContent` accepted — the
 * same schema, `claim_type` bound to the closed vocabulary, the bearings'
 * length pinned by the review schema — so a cheaper maker that returned from the
 * gateway has served.
 */
export async function callBodyRoleWithFallback<T extends ServeRoleMaker>(input: Readonly<{
  planned: T;
  eligible: readonly T[];
  prices: ProviderPriceMap;
  request: ProviderCallRequest;
}>): Promise<BodyCallOutcome<T>> {
  try {
    return Object.freeze({
      result: await input.planned.provider.call(input.request), servedBy: input.planned, substitution: null
    });
  } catch (refusal) {
    const stop = bodyRefusedForMoney(refusal);
    if (stop === null) throw refusal;
    // The last cheaper maker whose transport died, handed back on the first
    // position's own call (see above); ignored everywhere else.
    let transportDeath: ProviderCallFailedError | null = null;
    for (const maker of servePhaseFallbackOrder({
      planned: input.planned.providerRef,
      claimEligible: input.eligible,
      prices: input.prices,
      request: input.request,
      preferNot: null
    })) {
      try {
        const result = await maker.provider.call({ ...input.request, providerRef: maker.providerRef });
        return Object.freeze({
          result,
          servedBy: maker as T,
          substitution: Object.freeze({
            plannedProviderRef: input.planned.providerRef,
            reason: substitutionReason(stop, input.request.callSiteKey)
          })
        });
      } catch (error) {
        // Refused for money too, or it could not serve: the next maker.
        if (bodyRefusedForMoney(error) !== null) continue;
        if (error instanceof ProviderCallFailedError) {
          transportDeath = error;
          continue;
        }
        if (error instanceof ProviderContentUnacceptedError) continue;
        // Anything else travels unchanged (J24).
        throw error;
      }
    }
    // Budget spec §2.9: on the first position's own call a maker whose
    // transport died did not refuse, so its failure goes to root 0's cooldown.
    // Paid plans S1a: an assigned run's first call carries its seat marker.
    if (transportDeath !== null && seatBaseCallSiteKey(input.request.callSiteKey) === FIRST_POSITION_CALL_SITE_KEY) {
      throw transportDeath;
    }
    throw refusal;
  }
}

/** One moved call, as the owner's record and the log line carry it: ids and a code, never text. */
export type BodyCostSubstitutionEvent = Readonly<{
  callSiteKey: string;
  plannedProviderRef: string;
  usedProviderRef: string;
  reason: RunCostSubstitutionReason;
}>;

/**
 * THE GATEWAY A MAKER'S JUDGE IS GIVEN FOR ONE RUN, under the new settings.
 * A call that may move goes through `callBodyRoleWithFallback` over the makers
 * `eligibleFor` names (for a review, every claim-eligible maker but the node's
 * ACTUAL author); every other call — panel seats, anything not arguing — goes
 * to the planned maker alone, exactly as before. `onServed` tells the runner
 * who actually wrote each movable call, so a node's author is the model that
 * wrote it; `onMoved` records a substitution.
 */
export function bodyCostFallbackGateway<T extends ServeRoleMaker>(input: Readonly<{
  planned: T;
  eligibleFor: (request: ProviderCallRequest) => readonly T[];
  prices: ProviderPriceMap;
  onServed: (callSiteKey: string, servedBy: T) => void;
  onMoved: (event: BodyCostSubstitutionEvent) => Promise<void>;
}>): ProviderGateway {
  return Object.freeze({
    call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
      if (!bodyCallMayMove(request)) return input.planned.provider.call(request);
      const outcome = await callBodyRoleWithFallback({
        planned: input.planned, eligible: input.eligibleFor(request), prices: input.prices, request
      });
      input.onServed(request.callSiteKey, outcome.servedBy);
      if (outcome.substitution !== null) {
        await input.onMoved(Object.freeze({
          callSiteKey: request.callSiteKey,
          plannedProviderRef: outcome.substitution.plannedProviderRef,
          usedProviderRef: outcome.servedBy.providerRef,
          reason: outcome.substitution.reason
        }));
      }
      return outcome.result;
    }
  });
}

/** B9 (budget spec §2.12): the runner's content-free line for a moved call (`runner.body.cheaper_model`) and for a record it could not write. */
export function logBodyCostFallback(event: string, detail: Readonly<Record<string, unknown>>): void {
  console.warn(JSON.stringify({ ...detail, kind: "DEBATEAI_BODY_COST_FALLBACK", event }));
}

/** NV-50 (security audit run 3): the runner's content-free spend line (ids and codes only). The detail goes first. */
export function logSpendJournal(event: string, detail: Readonly<Record<string, unknown>>): void {
  console.warn(JSON.stringify({ ...detail, kind: "DEBATEAI_SPEND", event }));
}

/**
 * ENGINE MONEY RULE (spec §14.4.2), TASK M3 — A ROUND KEPT AFTER A SPEND STOP
 * SAYS SO ON THE ANSWER.
 *
 * When an answer-writing call is stopped by a spend bound after a complete
 * round (money only after every cheaper maker was refused), the loop now keeps
 * that round (`keepsCompleteSynthesisRounds`) and the answer is SERVED instead
 * of taking the envelope terminal. The stop is not dropped: the answer carries
 * the same answer-scope `ENVELOPE_EXHAUSTED` record the envelope terminal (and,
 * since M2, a stop while arguing) carries, naming the bound that stopped it.
 * Minted after the chain, like `runBodyStopDisclosure`.
 *
 * `null` — nothing to add: no failure escaped a role call; no round was kept
 * (a round-1 refusal still takes the terminal, which has its own record); the
 * failure was a dead transport or an empty draft, which are not spend bounds;
 * the answer already carries the mark (the stop while arguing took it); or the
 * answer is DEFECT. The owner's row names the loop's stop in every one of these
 * cases (`serve_stop`, `serveLoopStopOf`).
 */
export function servePhaseStopDisclosure(input: Readonly<{
  servePhaseFailure: unknown;
  keptRounds: number;
  resultConditionMarks: readonly string[];
  runId: string;
  servedRootNodeId: string;
}>): ConditionMarkRecord | null {
  if (input.servePhaseFailure === null || input.keptRounds < 1) return null;
  const stop = envelopeStopKind(input.servePhaseFailure);
  if (stop === null) return null;
  if (input.resultConditionMarks.includes("ENVELOPE_EXHAUSTED")) return null;
  if (input.resultConditionMarks.includes("DEFECT")) return null;
  return Object.freeze({
    mark: "ENVELOPE_EXHAUSTED" as const,
    scope: "answer" as const,
    subjectRef: input.runId,
    reason: ENVELOPE_STOP_REASONS[stop],
    liftPath: null,
    servedRootRule: null,
    affectedNodeIds: Object.freeze([input.servedRootNodeId])
  } satisfies ConditionMarkRecord);
}

/** The kinds of stop that can end the answer-writing loop early (`serve.serve_disclosure.serve_stop`). */
export type ServeLoopStop = EnvelopeStopKind | "TRANSPORT_DEATH" | "NO_ARTIFACT";

/**
 * ENGINE MONEY RULE (spec §14.4.5), TASK M3 review polish — WHAT ENDED THE
 * ANSWER-WRITING LOOP EARLY, for the owner's record (`serve_stop`).
 *
 * The runner's view of the loop's `endedEarlyBy`: the sealed chain does not
 * hand the loop's outcome back, so the runner keeps the failure that left a
 * role call (`whileServing`) — money only after every cheaper maker was
 * refused — or the empty draft it handed the chain. Every failure named here
 * ends the loop: kept on a complete round, or, before one, a components-only
 * terminal. It is recorded either way, and it is the only durable trace of a
 * transport death after a kept round and of a serve-leg stop whose envelope
 * record the stop while arguing already took. `null` for anything else.
 *
 * Every code the loop keeps a round for (the kernel's spend stops and serve's
 * `ROUND_KEEPING_TECHNICAL_FAILURES`) names a stop here; a unit row pins that,
 * so a new code cannot silently record NULL (M3 review carry, Task M4).
 */
export function serveLoopStopOf(failure: unknown): ServeLoopStop | null {
  const stop = envelopeStopKind(failure);
  if (stop !== null) return stop;
  if (!(failure instanceof TypedDomainError)) return null;
  if (failure.code === "SYNTHESIS_TRANSPORT_DEATH") return "TRANSPORT_DEATH";
  if (failure.code === "SYNTHESIS_NO_ARTIFACT") return "NO_ARTIFACT";
  return null;
}

/**
 * ENGINE MONEY RULE (spec §14.4.3), TASK M4 — THE ONE POINT WHERE A CITATION
 * BECOMES A NODE ID.
 *
 * The answer-writer cites the nodes a segment rests on (`node_refs`) by the
 * refs the digest showed it: node ids at rungs 0-5, short refs (`n1`, …) at the
 * compact and spine rungs. Each is mapped back HERE, in the writer's adapter,
 * before the segment reaches the sealed chain — whose own checks (the serve
 * set, the load-bearing flag, SERVED_STATEMENT_CITES_NO_VERIFIED_NODE, the
 * cited set the answer's form and band are read from) therefore only ever see
 * real node ids.
 *
 *  · `"primary"` stays the served root's alias (fixtures and prompts written
 *    against the one-node serve set);
 *  · a ref the digest does not carry — an unknown ref, a real id where the
 *    digest showed short refs, or a point the spine left out, which is not in
 *    the digest and so cannot be cited — is refused before it gets here: the
 *    writer's classifier (`classifyComposedContent`, review fix I-1) re-asks
 *    the call, and a writer that never stops ends as SYNTHESIS_NO_ARTIFACT.
 *    This refusal (COMPOSITION_CONTRACT_ERROR, "Unknown composition node
 *    ref") stays as the backstop behind that check.
 */
export function composedNodeIdOf(input: Readonly<{
  ref: string;
  digest: SynthesisDigest;
  servedRootNodeId: string;
  servedNodes: readonly Readonly<{ nodeId: string }>[];
}>): string {
  if (input.ref === "primary") return input.servedRootNodeId;
  const nodeId = resolveDigestNodeRef(input.digest, input.ref);
  if (nodeId === null || !input.servedNodes.some((node) => node.nodeId === nodeId)) {
    throw new TypedDomainError("COMPOSITION_CONTRACT_ERROR", `Unknown composition node ref ${input.ref}`);
  }
  return nodeId;
}

/**
 * ENGINE MONEY RULE (spec §14.4.5), TASK M4 — the digest built for the
 * answer-writer, SERVED OR NOT, for the owner's record: its ladder rung (0-7)
 * and how many points it left out (0 below the spine rung). Set whenever the
 * writer was handed a digest, including when its call was then refused and the
 * answer ended components-only; null when no digest was handed over — the
 * digest could not exist, or the run took a terminal before the chain.
 */
export function serveDisclosureDigestFacts(
  digest: SynthesisDigest | null
): Readonly<{ rung: number; pointsOmitted: number }> | null {
  if (digest === null) return null;
  return Object.freeze({ rung: digest.compressionLevel, pointsOmitted: digestPointsOmitted(digest) });
}

/**
 * ENGINE MONEY RULE (spec §14.4.5), TASK M3 — WHAT THE ARGUING LEFT FOR THE
 * OWNER'S RECORD, taken where the body ends (the serve decision), never later.
 *
 *  · `bodyStop` — the stop that ended the arguing early, if any. The answer
 *    carries it as its envelope record, except on a DEFECT answer, where
 *    nothing did (M2 review): the row keeps it for every answer.
 *  · `pointsWithoutReview` — how many points the stop left without a
 *    cross-review, each seeded from its own panel with UNKNOWN edges (R-A). Only
 *    the spend-stopped footing has such points; a mono-maker run never
 *    cross-reviews and a run never stopped reviewed what it could, so both are
 *    null rather than a zero that would claim a count was taken.
 */
export function serveDisclosureBodyFacts(input: Readonly<{
  runBodyBudgetStop: EnvelopeStopKind | null;
  decision: Readonly<{ footing: MakerPositionServeFooting; seededWithoutReview: readonly string[] }>;
}>): Readonly<{ bodyStop: EnvelopeStopKind | null; pointsWithoutReview: number | null }> {
  return Object.freeze({
    bodyStop: input.runBodyBudgetStop,
    // Run resilience (fix (d)): the arguing that ended for want of members leaves its unreviewed points too.
    pointsWithoutReview: input.decision.footing === "SPEND_STOPPED" || input.decision.footing === "MEMBERS_SAT_OUT"
      ? input.decision.seededWithoutReview.length
      : null
  });
}

/**
 * ENGINE MONEY RULE (spec §14.4.4), TASK M5 — THE FLOOR: an answer even when no
 * answer could be written.
 *
 * The runner derives the arithmetic label BEFORE the answer-writing step (T11),
 * from the propagated numbers alone. When the sealed result still ends
 * COMPONENTS_ONLY — whatever the cause: money after every cheaper maker, a
 * digest that cannot exist, a dead transport, a draft with nothing to serve, a
 * round-1 checker that could not be paid, an attempt overspend — that label
 * still exists, and the owner's row keeps it:
 *
 *  · `verdictState`: the label, exactly as derived;
 *  · `leadingNodeId`: the position the label rests on, the same node the
 *    label's `servedNodeId` names;
 *  · `reason`: the sealed components-only cause (the result's crash class), a
 *    code. Every sealed components-only constructor names one, so a result
 *    without one is a typed stop (`SERVE_FLOOR_REASON_UNRESOLVED`), never an
 *    unnamed floor (M5 review, M5).
 *
 * The sealed answer stays COMPONENTS_ONLY: nothing here reaches it, so no
 * artifact and no checker verdict are invented (money map R1, route (a)). A
 * SERVED or DOWNGRADED answer carries its own label and has no floor; a FAILED
 * run persists no answer, so it has no row and no floor.
 */
export type ServeFloor = Readonly<{
  /** The owner's floor list's own type: it carries SPLIT (R2b, ruling E8), as the stored floor does. */
  verdictState: ServeDisclosureFloorState;
  leadingNodeId: string;
  reason: string;
}>;

export function serveFloorOf(input: Readonly<{
  terminal: ServeGateResult["terminal"];
  crashClass: ServeGateResult["crashClass"];
  label: ServeDisclosureFloorState;
  leadingNodeId: string;
}>): ServeFloor | null {
  if (input.terminal !== "COMPONENTS_ONLY") return null;
  if (input.crashClass === null) {
    throw new TypedDomainError(
      "SERVE_FLOOR_REASON_UNRESOLVED",
      "A components-only result names its sealed crash class; a floor is never written without its cause"
    );
  }
  return Object.freeze({
    verdictState: input.label,
    leadingNodeId: input.leadingNodeId,
    reason: input.crashClass
  });
}

/**
 * ENGINE MONEY RULE (spec §14.4.5), TASK M3 — THE OWNER-SIDE DISCLOSURE ROW.
 *
 * Content-free: provider refs, codes and counts. The served refs are the
 * makers that wrote and checked the round the answer serves (null when the
 * answer has no checked round). On a run that is not rotated, a served maker
 * other than the planned one can only be the money fallback — every other
 * substitution is refused — so the fallback flags and the reason are derived
 * from the refs, and migration 0076 refuses a row where they disagree. On a
 * rotated run (Task 11, migration 0114) the planned refs are the pin's, and a
 * sealed register ref that stood in for an unavailable pinned member is the one
 * other substitution: its role's reason is ROLE_UNAVAILABLE, named per role. `checkerSameAsWriter` is R9's disclosure:
 * DEGRADED-DIVERSITY reads the SEALED refs, so a fallback that put both roles
 * on one maker is recorded here instead. The digest fields (Task M4) are the
 * rung and the points left out of the digest the answer-writer was handed
 * (`serveDisclosureDigestFacts`); the floor fields (Task M5) are the floor of a
 * components-only answer (`serveFloorOf`), all three or none.
 */
export function buildServeDisclosureRecord(input: Readonly<{
  answerId: string;
  answerVersion: number;
  runId: string;
  planned: Readonly<{ writerRef: string; checkerRef: string }>;
  served: Readonly<{ writerRef: string; checkerRef: string }> | null;
  body: Readonly<{ bodyStop: EnvelopeStopKind | null; pointsWithoutReview: number | null }>;
  /** What ended the answer-writing loop early (`serveLoopStopOf`), or null. */
  serveStop: ServeLoopStop | null;
  /** The digest built for the answer-writer, served or not (`serveDisclosureDigestFacts`), or null. */
  digest: Readonly<{ rung: number; pointsOmitted: number }> | null;
  /** The floor of a components-only answer (`serveFloorOf`), or null. */
  floor: ServeFloor | null;
  /**
   * Role rotation, Task 11 (orchestrator ruling 2026-10-11): a rotated run's stand-ins — per answer role, the sealed
   * register ref that took the role because the pinned member was not claim-eligible, or null when the pin held it.
   * Present only on a rotated run; the record then names each fallback's reason per role. Absent on every other run,
   * whose record is today's to the byte.
   */
  standIns?: Readonly<{ writerRef: string | null; checkerRef: string | null }>;
}>): ServeDisclosureRecord {
  const writerFallback = input.served !== null && input.served.writerRef !== input.planned.writerRef;
  const checkerFallback = input.served !== null && input.served.checkerRef !== input.planned.checkerRef;
  // A role the stand-in served fell back because its pinned model was unavailable; any other served model than the
  // planned one was chosen for money (a stand-in a cheaper model then replaced included: what served was chosen for money).
  const reasonOf = (fallback: boolean, servedRef: string | undefined, standIn: string | null | undefined) =>
    !fallback ? null : standIn !== null && standIn !== undefined && servedRef === standIn ? "ROLE_UNAVAILABLE" as const : "MONEY" as const;
  const writerReason = reasonOf(writerFallback, input.served?.writerRef, input.standIns?.writerRef);
  const checkerReason = reasonOf(checkerFallback, input.served?.checkerRef, input.standIns?.checkerRef);
  return Object.freeze({
    answerId: input.answerId,
    answerVersion: input.answerVersion,
    runId: input.runId,
    writerPlannedRef: input.planned.writerRef,
    checkerPlannedRef: input.planned.checkerRef,
    writerServedRef: input.served?.writerRef ?? null,
    checkerServedRef: input.served?.checkerRef ?? null,
    writerFallback,
    checkerFallback,
    fallbackReason: writerReason === "MONEY" || checkerReason === "MONEY" ? "MONEY" as const : null,
    ...(input.standIns === undefined || writerReason === null ? {} : { writerFallbackReason: writerReason }),
    ...(input.standIns === undefined || checkerReason === null ? {} : { checkerFallbackReason: checkerReason }),
    // One ref, as the stored row's rule has it (0076's CHECK): two models of one company are told on the disclosure line
    // ANSWER_CHECKER_SAME_COMPANY instead, so the row is always written.
    checkerSameAsWriter: input.served !== null && input.served.checkerRef === input.served.writerRef,
    bodyStop: input.body.bodyStop,
    pointsWithoutReview: input.body.pointsWithoutReview,
    serveStop: input.serveStop,
    digestRung: input.digest?.rung ?? null,
    digestPointsOmitted: input.digest?.pointsOmitted ?? null,
    floorVerdictState: input.floor?.verdictState ?? null,
    floorLeadingNodeId: input.floor?.leadingNodeId ?? null,
    floorReason: input.floor?.reason ?? null
  });
}

/** The member a served round's seat planned (or handed the round to after a backup switch), or the typed defect of a round no seat planned. */
function plannedRoleRef(providerRef: string | undefined, role: "writer" | "checker"): string {
  if (providerRef === undefined) {
    throw new TypedDomainError(
      "SERVE_DRAFT_UNRESOLVED",
      `The served round names a ${role} round this run's ${role} seat never planned`
    );
  }
  return providerRef;
}

/** The maker a served round's role call recorded, or the typed defect of a round no call recorded. */
function servedRoleRef(providerRef: string | undefined, role: "writer" | "checker"): string {
  if (providerRef === undefined) {
    throw new TypedDomainError(
      "SERVE_DRAFT_UNRESOLVED",
      `The served round names a ${role} artifact this run's ${role} call did not record`
    );
  }
  return providerRef;
}

function databaseStateOf(error: unknown): string | null {
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  return typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code) ? code : null;
}

/**
 * The ONE disclosure log line (M3 review polish: `main.ts` composes this same
 * function rather than a copy). Codes and ids only: it never carries debate or
 * model text. The detail goes FIRST, so no detail key can overwrite the line's
 * kind or event.
 */
export function logServeDisclosure(event: string, detail: Readonly<Record<string, unknown>>): void {
  console.warn(JSON.stringify({ ...detail, kind: "DEBATEAI_SERVE_DISCLOSURE", event }));
}

/** `reply`: how the accepted reply ended (`rememberingAcceptedReply`), so it is read exactly as its classifier read it. */
export function parseComposerOutput(content: string, reply?: ModelReplyFacts): z.infer<typeof compositionSchema> {
  return parseContent(content, compositionSchema, "COMPOSITION_CONTRACT_ERROR", reply, compositionFixGuide);
}

/** The evaluator's verdict as the engine reads it (the parser of the EVALUATOR call); `reply` as for `parseComposerOutput`. */
export function parseEvaluatorOutput(content: string, reply?: ModelReplyFacts): z.infer<typeof evaluatorVerdictSchema> {
  return parseContent(content, evaluatorVerdictSchema, "EVALUATOR_CONTRACT_ERROR", reply);
}

/**
 * The EVALUATOR call's content classifier: the same reading as `parseEvaluatorOutput`. Reply language (2026-10-12):
 * with the person's question, an objection must be in its language (`EVALUATOR_PROSE`); with a shaped run's lock
 * (question-language spec 2026-10-13 L6), in the locked language.
 */
export function classifyEvaluatorContent(
  content: string, reply?: ModelReplyFacts, questionLine?: string, questionLanguage: QuestionLanguage | null = null
): ContentClassification {
  const structured = classifyStructuredContent(content, evaluatorVerdictSchema, reply);
  if (structured.parseStatus !== "PARSED" || questionLine === undefined) return structured;
  const language = replyLanguageCheckFor(questionLine, questionLanguage, EVALUATOR_PROSE)(parseEvaluatorOutput(content, reply));
  return language.length === 0 ? structured : { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(language) };
}

export interface DebateExpansionLeg {
  readonly round: number;
  readonly parentIndex: number;
  readonly childIndex: number;
  readonly polarity: "support" | "attack";
  readonly authorIndex: number;
}

export interface MultiMakerExpansionLeg extends DebateExpansionLeg {
  readonly rootIndex: number;
}

export interface CrossRootExchangeLeg {
  readonly authorIndex: number;
  readonly authorRootIndex: number;
  readonly targetRootIndex: number;
}

// The rule string is minted ONCE in the kernel vocabulary (serve records it,
// contract validates it, the DDL CHECKs it); the runner owns the SELECTOR and
// re-exports the rule so a reader of the selection finds both together.
export { SERVED_ROOT_SELECTION_RULE };

/** The margin between the served root and its runner-up, or why there is none. */
export type ServedRootMargin =
  | Readonly<{ kind: "MEASURED"; value: number }>
  | Readonly<{ kind: "ABSENT"; reason: "SINGLE_SERVABLE_ROOT" }>;

/**
 * The served-root decision as the propagation receipt records it. Under the comparing judges' rule (engine 2) the votes
 * chose `root`; `runnerUp`, `margin` and `tiebreak` describe the honest final strengths (the strongest other servable
 * root, the served root's strength minus its, which may be negative, and whether the two were equal), never the vote.
 */
export interface ServedRootSelection<T> {
  readonly rule: ServedRootRule;
  readonly root: T;
  readonly servedStrength: number;
  readonly runnerUp: Readonly<{ nodeId: string; strength: number }> | null;
  readonly margin: ServedRootMargin;
  readonly tiebreak: "NOT_APPLIED" | "LEXICOGRAPHIC_NODE_ID";
}

/**
 * T10 (goal 188-195; rulings S6-1, S6-3) — PROPAGATION chooses the served root.
 *
 * DR-161's configuration-order rule is deleted (its retired string survives
 * only in migrations/0055_t10_served_root_selection.sql, which retires it):
 * the served number is the MAXIMUM propagated strength among the servable roots, so reordering the
 * configured providers cannot change the answer. An exact tie is broken by
 * lexicographic node id — deterministic and equally order-independent; a tie is
 * CONTESTED under T11's ladder anyway, because its margin is zero.
 *
 * The margin to the RUNNER-UP (the second-highest root under the same total
 * order, never the next configured one) travels with the selection and is
 * recorded on the propagation receipt. A single servable root has no runner-up,
 * so its margin is ABSENT with a reason — T11 rung 0 reads exactly that.
 *
 * A servable root with no propagated strength is a typed loud stop, never a
 * default: serving a number the graph never produced is the failure this
 * selector exists to make impossible.
 */
export function selectServedRootByStrength<T extends { readonly nodeId: string }>(
  servableRoots: readonly T[],
  strengths: readonly { readonly nodeId: string; readonly strength: number }[]
): ServedRootSelection<T> {
  if (servableRoots.length === 0) {
    throw new TypedDomainError("SERVED_ROOT_UNRESOLVED", "No servable maker root exists");
  }
  const byNodeId = new Map(strengths.map((row) => [row.nodeId, row.strength]));
  const ranked = servableRoots.map((root) => {
    const strength = byNodeId.get(root.nodeId);
    if (strength === undefined || !Number.isFinite(strength)) {
      throw new TypedDomainError("SERVED_ROOT_STRENGTH_UNRESOLVED", root.nodeId);
    }
    return { root, strength };
  }).sort((left, right) => right.strength - left.strength
    // Lexicographic on code units, NOT localeCompare: collation is
    // locale-dependent, and a tiebreak that changes with the host locale is not
    // the deterministic tiebreak the goal asks for.
    || (left.root.nodeId < right.root.nodeId ? -1 : left.root.nodeId > right.root.nodeId ? 1 : 0));
  const winner = ranked[0]!;
  const runnerUp = ranked[1];
  return Object.freeze({
    rule: SERVED_ROOT_SELECTION_RULE,
    root: winner.root,
    servedStrength: winner.strength,
    runnerUp: runnerUp === undefined
      ? null
      : Object.freeze({ nodeId: runnerUp.root.nodeId, strength: runnerUp.strength }),
    margin: runnerUp === undefined
      ? Object.freeze({ kind: "ABSENT" as const, reason: "SINGLE_SERVABLE_ROOT" as const })
      : Object.freeze({ kind: "MEASURED" as const, value: winner.strength - runnerUp.strength }),
    tiebreak: runnerUp !== undefined && runnerUp.strength === winner.strength
      ? "LEXICOGRAPHIC_NODE_ID"
      : "NOT_APPLIED"
  });
}

/**
 * Engine 2 (spec 2026-10-15 §4.4; INTERFACE §9.5; R2b) — THE COMPARING JUDGES CHOOSE THE SERVED ROOT. Their verdict's
 * winner (`deriveJudgesVerdict`: counted votes, ties by the honest final strength, then the lexicographic node id) is
 * served, at its own honest final strength. The runner-up and the margin are the strongest OTHER servable root's, kept
 * for the record only: the votes decided, so the margin may be negative. Engine 1 never calls it.
 */
export function selectServedRootByJudges<T extends { readonly nodeId: string }>(
  servableRoots: readonly T[],
  verdict: JudgesVerdict,
  strengths: readonly { readonly nodeId: string; readonly strength: number }[]
): ServedRootSelection<T> {
  const root = servableRoots.find((candidate) => candidate.nodeId === verdict.winnerRootNodeId);
  if (root === undefined) throw new TypedDomainError("SERVED_ROOT_JUDGES_WINNER_UNSERVABLE", verdict.winnerRootNodeId);
  const byNodeId = new Map(strengths.map((row) => [row.nodeId, row.strength] as const));
  const strengthOf = (nodeId: string): number => {
    const strength = byNodeId.get(nodeId);
    if (strength === undefined || !Number.isFinite(strength)) throw new TypedDomainError("SERVED_ROOT_STRENGTH_UNRESOLVED", nodeId);
    return strength;
  };
  const servedStrength = strengthOf(root.nodeId);
  const runnerUp = servableRoots
    .filter((candidate) => candidate.nodeId !== root.nodeId)
    .map((candidate) => ({ nodeId: candidate.nodeId, strength: strengthOf(candidate.nodeId) }))
    .sort((left, right) => right.strength - left.strength
      || (left.nodeId < right.nodeId ? -1 : left.nodeId > right.nodeId ? 1 : 0))[0];
  return Object.freeze({
    rule: SERVED_ROOT_SELECTION_RULE_JUDGES,
    root,
    servedStrength,
    runnerUp: runnerUp === undefined ? null : Object.freeze({ nodeId: runnerUp.nodeId, strength: runnerUp.strength }),
    margin: runnerUp === undefined
      ? Object.freeze({ kind: "ABSENT" as const, reason: "SINGLE_SERVABLE_ROOT" as const })
      : Object.freeze({ kind: "MEASURED" as const, value: servedStrength - runnerUp.strength }),
    tiebreak: runnerUp !== undefined && runnerUp.strength === servedStrength ? "LEXICOGRAPHIC_NODE_ID" : "NOT_APPLIED"
  });
}

/** PANEL-01 rev3: budget records append without erasing prior honesty records. */
export function preserveEnvelopeTerminalConditionMarkRecords(
  existing: readonly ConditionMarkRecord[],
  budgetRecords: readonly ConditionMarkRecord[]
): readonly ConditionMarkRecord[] {
  return Object.freeze([...existing, ...budgetRecords]);
}

export interface FixedRootServeCandidate {
  readonly nodeId: string;
  readonly statement: string;
  readonly wayOfKnowing: WayOfKnowing;
  readonly provenanceRef: string;
  readonly locator: string | null;
  readonly restatementStatus: "PASS" | "FAIL" | "NOT_SAMPLED";
}

/** DR-159 B2-A: project exactly the selected root into the served-node set. */
export function buildFixedSingleRootServeNodes(
  authoredRoots: readonly FixedRootServeCandidate[],
  servedRootNodeId: string
): readonly ServeNode[] {
  const selectedRoots = authoredRoots.filter((root) => root.nodeId === servedRootNodeId);
  if (selectedRoots.length !== 1) {
    throw new TypedDomainError(
      "FIXED_SINGLE_ROOT_SERVE_VIOLATED",
      "DR-159 B2-A requires exactly one served root"
    );
  }
  return Object.freeze(selectedRoots.map((root) => Object.freeze({
    nodeId: root.nodeId,
    text: root.statement,
    wayOfKnowing: root.wayOfKnowing,
    provenanceRef: root.provenanceRef,
    locator: root.locator,
    restatementStatus: root.restatementStatus,
    loadBearing: true
  })));
}

/**
 * J23 / T9 — the SERVED and CITABLE node set follows the DIGEST.
 *
 * The goal's premise that T10 replaced `buildFixedSingleRootServeNodes` is
 * false: T10 replaced the served-root SELECTION RULE only, so the serve set
 * stayed one node and the composer could only ever cite `"primary"`. With one
 * node in the set, the way-of-knowing basis can only ever be 0/1 — production
 * shares were structurally incapable of being fractional.
 *
 * DR-159 B2-A, stated explicitly, is TWO constraints:
 *   (1) "project exactly the selected root into the served-node set" — exactly
 *       ONE maker POSITION is served;
 *   (2) the two-segment cap on composer output (`partitionServedSegments`,
 *       `RUNNER_COMPOSITION_SEGMENT_CAP`).
 *
 * This widening SATISFIES both rather than breaking either. Constraint (1) is
 * about which position is SERVED, not about which nodes may be CITED: exactly
 * one node here is load-bearing and it is the served root, and this function
 * refuses any other shape. The remaining materialized nodes — the losing maker
 * positions included — enter as CITABLE, NON-load-bearing evidence, which is
 * what the evaluator's fairness-to-losers and citation-tracing criteria require
 * a synthesizer to be able to reach. Constraint (2) is untouched: this changes
 * the citable node set, never the segment count.
 */
export function buildDigestFollowingServeNodes(input: {
  readonly authored: readonly FixedRootServeCandidate[];
  readonly servedRootNodeId: string;
}): readonly ServeNode[] {
  const served = buildFixedSingleRootServeNodes(input.authored, input.servedRootNodeId);
  const citable = input.authored
    .filter((node) => node.nodeId !== input.servedRootNodeId)
    .map((node) => Object.freeze({
      nodeId: node.nodeId,
      text: node.statement,
      wayOfKnowing: node.wayOfKnowing,
      provenanceRef: node.provenanceRef,
      locator: node.locator,
      restatementStatus: node.restatementStatus,
      loadBearing: false
    }));
  const nodes = Object.freeze([...served, ...citable]);
  if (nodes.filter((node) => node.loadBearing).length !== 1) {
    throw new TypedDomainError(
      "FIXED_SINGLE_ROOT_SERVE_VIOLATED",
      "DR-159 B2-A requires exactly one served root; widening the citable set may never add a second"
    );
  }
  if (new Set(nodes.map((node) => node.nodeId)).size !== nodes.length) {
    throw new TypedDomainError("SERVE_NODE_IDS_NOT_UNIQUE", "A materialized node appears twice in the serve set");
  }
  return nodes;
}

/**
 * DR-159 B3-B: depth is a closed, ASK-time count of expansion rounds.
 * S1-1: the range itself is the contract's (EXPANSION_DEPTH_MIN/MAX) — this
 * guard is defence in depth behind the contract door, never a second source.
 */
export function resolveExpansionDepth(depthParams: Readonly<Record<string, unknown>>): number {
  const depth = depthParams.depth;
  if (!Number.isInteger(depth) || typeof depth !== "number"
    || depth < EXPANSION_DEPTH_MIN || depth > EXPANSION_DEPTH_MAX) {
    throw new TypedDomainError(
      "RUN_DEPTH_PARAMS_INVALID",
      `DR-157/DR-159 require a pinned integer expansion depth from ${EXPANSION_DEPTH_MIN} through ${EXPANSION_DEPTH_MAX}`
    );
  }
  return depth;
}

/** PANEL-01: every independently authored root owns a complete B3-B subtree. */
export function buildMultiMakerExpansionPlan(
  depth: number,
  effectiveMakerCount: number
): readonly MultiMakerExpansionLeg[] {
  const ruledDepth = resolveExpansionDepth({ depth });
  if (!Number.isInteger(effectiveMakerCount) || effectiveMakerCount < 2) {
    throw new TypedDomainError(
      "MULTI_MAKER_PLAN_REQUIRES_MULTIPLE_MAKERS",
      "The PANEL-01 multi-maker planner requires at least two configured makers"
    );
  }
  const legs: MultiMakerExpansionLeg[] = [];
  let nextNodeIndex = effectiveMakerCount;
  for (let rootIndex = 0; rootIndex < effectiveMakerCount; rootIndex += 1) {
    let frontier = [rootIndex];
    for (let round = 1; round <= ruledDepth; round += 1) {
      const authorIndex = (rootIndex + round) % effectiveMakerCount;
      const nextFrontier: number[] = [];
      for (const parentIndex of frontier) {
        for (const polarity of Array.from(
          { length: RUNNER_BRANCHING_FACTOR },
          (_, index) => index === 0 ? "support" as const : "attack" as const
        )) {
          const childIndex = nextNodeIndex++;
          legs.push(Object.freeze({ round, rootIndex, parentIndex, childIndex, polarity, authorIndex }));
          nextFrontier.push(childIndex);
        }
      }
      frontier = nextFrontier;
    }
  }
  return Object.freeze(legs);
}

/**
 * T7 / S3-2 · ruling J15(a) — the GLOBAL round boundary, derived.
 *
 * `buildMultiMakerExpansionPlan` emits legs rootIndex-OUTER, round-INNER, so
 * `leg.round` RESETS at every root and a change in it is NOT a round boundary:
 * for M=2, depth 2 the sequence is `1,1,2,2,2,2 | 1,1,2,2,2,2`, and the change
 * at index 6 is root 0 finishing while root 1 has authored nothing. Acting on
 * that reading cut root 1 off the debate entirely.
 *
 * Round k is complete when EVERY root's round-k legs have completed — which, in
 * this ordering, is the LAST leg in the plan carrying round k. Returns leg index
 * → the round that completes at it.
 */
export function deriveGlobalRoundCompletions(
  plan: readonly MultiMakerExpansionLeg[]
): ReadonlyMap<number, number> {
  const finalIndexByRound = new Map<number, number>();
  plan.forEach((leg, index) => finalIndexByRound.set(leg.round, index));
  return Object.freeze(new Map([...finalIndexByRound]
    .sort(([leftRound], [rightRound]) => leftRound - rightRound)
    .map(([round, index]) => [index, round] as const)));
}

/**
 * T7 · ruling J15 ADDENDUM-2 — which frozen branches the decision can still
 * prevent from expanding.
 *
 * The global boundary lands late in a root-major plan, so by the time round k
 * completes, every root BEFORE the last has already authored its round-k
 * descendants. Freezing such a branch prevents nothing, and a
 * BRANCH-FROZEN-LOW-LEVERAGE mark on it would claim a skip that never happened
 * — a false honesty mark, which the goal repeals categorically (goal 26).
 *
 * A branch is preventable iff some leg AFTER the boundary would author beneath
 * it. Returns the preventable subset of `carryingChildIndices`, in the order
 * given.
 */
export function selectPreventableBranches(input: {
  readonly plan: readonly MultiMakerExpansionLeg[];
  readonly boundaryLegIndex: number;
  readonly carryingChildIndices: readonly number[];
}): readonly number[] {
  const subtreeOf = (childIndex: number): ReadonlySet<number> => {
    const indices = new Set([childIndex]);
    for (const candidate of input.plan) {
      if (indices.has(candidate.parentIndex)) indices.add(candidate.childIndex);
    }
    return indices;
  };
  return Object.freeze(input.carryingChildIndices.filter((childIndex) => {
    const subtree = subtreeOf(childIndex);
    return input.plan.some((leg, index) =>
      index > input.boundaryLegIndex && subtree.has(leg.parentIndex));
  }));
}

/**
 * T7 · codex B1 — the AUTHORITATIVE maker-root scope.
 *
 * `expectedRootCount` is the run's maker count and nothing else. This function
 * is deliberately blind to judged standing: it cannot narrow the scope to the
 * roots that happen to have been scored, because it is never told which those
 * are. A root the run never authored cannot be named, but it is still COUNTED,
 * so the shortfall reaches the decision instead of vanishing into a smaller
 * scope — which is exactly how r2 came to claim "no root moved > δ" about a
 * root it had never compared.
 */
export interface AuthoritativeRootScope {
  readonly expectedRootCount: number;
  readonly rootNodeIds: readonly string[];
}

export function selectAuthoritativeRootScope(input: {
  readonly effectiveMakerCount: number;
  readonly authoredRootNodeIdByMakerIndex: ReadonlyMap<number, string>;
}): AuthoritativeRootScope {
  if (!Number.isInteger(input.effectiveMakerCount) || input.effectiveMakerCount < 1) {
    throw new TypedDomainError(
      "STOPPING_ROOT_SCOPE_MAKER_COUNT_INVALID",
      "The authoritative root scope needs a positive integer maker count"
    );
  }
  return Object.freeze({
    expectedRootCount: input.effectiveMakerCount,
    rootNodeIds: Object.freeze(
      Array.from({ length: input.effectiveMakerCount }, (_, index) =>
        input.authoredRootNodeIdByMakerIndex.get(index))
        .flatMap((nodeId) => nodeId === undefined ? [] : [nodeId])
    )
  });
}

/** One response per ordered distinct maker pair: defend one root against each other root. */
export function buildCrossRootExchangePlan(effectiveMakerCount: number): readonly CrossRootExchangeLeg[] {
  if (!Number.isInteger(effectiveMakerCount) || effectiveMakerCount < 1) {
    throw new TypedDomainError("RUN_MAKER_COUNT_INVALID", "The effective maker count must be a positive integer");
  }
  return Object.freeze(Array.from({ length: effectiveMakerCount }, (_, authorRootIndex) =>
    Array.from({ length: effectiveMakerCount }, (_, targetRootIndex) => targetRootIndex === authorRootIndex
      ? null
      : Object.freeze({ authorIndex: authorRootIndex, authorRootIndex, targetRootIndex }))
  ).flat().filter((leg): leg is CrossRootExchangeLeg => leg !== null));
}

export interface MakerPositionDisclosureRoot {
  readonly nodeId: string;
  readonly maker: string;
}

/** The reason a debate whose AIs all come from one company carries on its two answer marks. */
const ONE_COMPANY_REASON = "MONO_MAKER_RUN";

/**
 * An answer's marks and records without what says that no other company's AI took part: a record whose reason says only that goes with
 * its mark, and one that says more keeps the rest. The two stay in step, as the answer's save asks.
 */
export function withoutOneCompanyRecords<M extends string>(input: Readonly<{ conditionMarks: readonly M[]; records: readonly ConditionMarkRecord[] }>): typeof input {
  const records = input.records.flatMap((record) => {
    const parts = record.reason.split("|");
    if (!parts.includes(ONE_COMPANY_REASON)) return [record];
    const rest = parts.filter((part) => part !== ONE_COMPANY_REASON);
    return rest.length === 0 ? [] : [Object.freeze({ ...record, reason: rest.join("|") })];
  });
  const gone = new Set<string>(input.records.map((record) => record.mark).filter((mark) => !records.some((record) => record.mark === mark)));
  return Object.freeze({ conditionMarks: Object.freeze(input.conditionMarks.filter((mark) => !gone.has(mark))), records: Object.freeze(records) });
}

/**
 * RE-REVIEW 2(a) — WHAT AN ANSWER MAY SAY ABOUT THE MAKER POSITIONS BEHIND IT.
 *
 * One decision, taken once, because the answer says this in two places that must
 * agree: the fact bundle's condition MARKS and the condition-mark RECORDS that
 * `assertRequiredConditionMarkRecords` pairs with them. They were computed by
 * two separate `effectiveMakerCount > 1` tests, and a state where those two
 * disagree is an answer that asserts a mark nothing explains.
 *
 * THE STATE THAT EXPOSED IT. A spend stop on root 1 of a two-maker run leaves
 * one authored position while `effectiveMakerCount` is still 2 — it is the
 * planned panel size and is never recomputed. The old code then demanded an
 * UNSERVED position from a set that had none and threw
 * `UNSERVED_MAKER_POSITION_UNRESOLVED`, before the envelope evaluation and with
 * no catch between, so a root that had been authored, panelled, reviewed and
 * PAID FOR was discarded anyway.
 *
 * The rule is now about what EXISTS rather than about what was planned:
 *
 *  · a position was authored and not served  -> disclose it, as always;
 *  · a genuine mono-maker run                -> its own two marks, as always;
 *  · a multi-maker run with ONE authored root -> ROUND 4, RULING R-B: the answer
 *    SAYS it rests on one lineage. Round 3 said nothing here, on the ground that
 *    `SINGLE-LINEAGE` meant `MONO_MAKER_RUN`; but the mark is the closed
 *    vocabulary and the record's REASON is a free string, so the mark carries
 *    the truth and the reason names what actually happened: the run-level
 *    spend-stop code (`RUN_COST_ENVELOPE_MONEY_REACHED`,
 *    `RUN_COST_ENVELOPE_EXHAUSTED` since Task M2, `PROVIDER_USAGE_UNREPORTED`,
 *    `DAILY_COST_ENVELOPE_REACHED`) — never
 *    `MONO_MAKER_RUN`, which means one maker was CONFIGURED, a different fact
 *    with a different lift. The only way the run body reaches one authored root
 *    at M > 1 is a spend stop (a halted root 1 throws `MAKER_POSITION_UNAVAILABLE`
 *    first), so that state with NO stop is refused loudly rather than given a
 *    mark with no reason.
 *
 * `monoMakerRecords` is REQUIRED (round 4, R-C): the marks and the records are
 * the two halves of one statement, and an optional half is how they diverge.
 *
 * Run resilience (spec 2026-10-12, fix (d); ruling R-b): on the preview a run can
 * also reach one authored root because its other members SAT OUT (busy, or behind
 * an unavailable gate) and too few were left to argue (`membersSatOut`, the
 * answer's RUN_PANEL_REVISED reason). That is not money, so the same SINGLE-LINEAGE
 * record names the members instead, with the lift the claim-time revision already
 * uses; no new reader text. Absent, the rule above is unchanged.
 */
export function buildMakerPositionDisclosure(input: Readonly<{
  effectiveMakerCount: number;
  runBodyBudgetStop: EnvelopeStopKind | null;
  authoredMakerPositions: readonly MakerPositionDisclosureRoot[];
  servedRoot: MakerPositionDisclosureRoot;
  /** The rule that chose `servedRoot` (engine 2: the judges'); absent: today's rule. */
  servedRootRule?: ServedRootRule;
  /** Engine 2: false when no judge's vote counted (the honest strengths chose); absent: true. (pre-flight PF-R2b2.1) */
  judgesChose?: boolean;
  monoMakerConditionMarks: readonly ConditionMarkRecord["mark"][];
  monoMakerRecords: readonly ConditionMarkRecord[];
  membersSatOut?: string | null;
  /**
   * V4 start step, Task 53 (spec 2026-11-03 §4.3): a path debate, whose roots are the paths chosen at Start, never rival
   * positions. When its one authored root is served (one path chosen, or one path left after the others ended without a root,
   * which their own path results say) and nothing stopped it, no lineage was lost: no lineage mark. Absent: today's rule.
   */
  pathsRun?: boolean;
}>): Readonly<{
  conditionMarks: readonly ConditionMarkRecord["mark"][];
  records: readonly ConditionMarkRecord[];
}> {
  if (input.effectiveMakerCount === 1) {
    return Object.freeze({
      conditionMarks: Object.freeze([...input.monoMakerConditionMarks]),
      records: Object.freeze([...input.monoMakerRecords])
    });
  }
  const unserved = input.authoredMakerPositions
    .filter((root) => root.nodeId !== input.servedRoot.nodeId);
  if (unserved.length === 0) {
    if (input.runBodyBudgetStop === null && input.membersSatOut !== undefined && input.membersSatOut !== null) {
      return Object.freeze({
        conditionMarks: Object.freeze(["SINGLE-LINEAGE" as const]),
        records: Object.freeze([Object.freeze({
          mark: "SINGLE-LINEAGE" as const,
          scope: "answer" as const,
          subjectRef: input.servedRoot.nodeId,
          reason: input.membersSatOut,
          liftPath: "RESTORE_PINNED_PROVIDER_AND_RUN_AGAIN",
          servedRootRule: null,
          affectedNodeIds: Object.freeze([input.servedRoot.nodeId])
        } satisfies ConditionMarkRecord)])
      });
    }
    if (input.runBodyBudgetStop === null && input.pathsRun === true) {
      return Object.freeze({ conditionMarks: Object.freeze([]), records: Object.freeze([]) });
    }
    if (input.runBodyBudgetStop === null) {
      throw new TypedDomainError(
        "MAKER_POSITION_DISCLOSURE_UNRESOLVED",
        `A ${input.effectiveMakerCount}-maker run authored one maker position and no spend bound stopped it; the run body cannot produce this state and no lineage disclosure is minted without a reason`
      );
    }
    return Object.freeze({
      conditionMarks: Object.freeze(["SINGLE-LINEAGE" as const]),
      records: Object.freeze([Object.freeze({
        mark: "SINGLE-LINEAGE" as const,
        scope: "answer" as const,
        subjectRef: input.servedRoot.nodeId,
        reason: ENVELOPE_STOP_REASONS[input.runBodyBudgetStop],
        liftPath: SINGLE_LINEAGE_SPEND_STOP_LIFT_PATHS[input.runBodyBudgetStop],
        servedRootRule: null,
        affectedNodeIds: Object.freeze([input.servedRoot.nodeId])
      } satisfies ConditionMarkRecord)])
    });
  }
  return Object.freeze({
    conditionMarks: Object.freeze(["UNSERVED-MAKER-POSITION" as const]),
    records: Object.freeze([
      buildUnservedMakerPositionRecord(input.authoredMakerPositions, input.servedRoot,
        input.servedRootRule ?? SERVED_ROOT_SELECTION_RULE, input.judgesChose ?? true)
    ])
  });
}

/**
 * The footing on which judged standing is projected for the served answer. MEMBERS_SAT_OUT (run resilience, spec
 * 2026-10-12, fix (d)): the preview's arguing ended because too few members were left, so, as on SPEND_STOPPED, no
 * review can be bought for what exists, and each node a review never reached stands on its own panel (R-A's rule).
 */
export type MakerPositionServeFooting = "MONO_MAKER" | "CROSS_REVIEWED" | "SPEND_STOPPED" | "MEMBERS_SAT_OUT";

export interface MakerPositionServeDecision<T extends MakerPositionDisclosureRoot> {
  readonly footing: MakerPositionServeFooting;
  /** The node ids that seeded `projectJudgedStanding` — what "reviewed" meant on this footing. */
  readonly judgedStandingSeed: readonly string[];
  /**
   * Engine money rule, Task M3 (spec §14.4.5; M2 review Minor 1): the seeds the
   * stop DENIED a cross-review — each stands on its own panel, with UNKNOWN
   * edges. Empty on every footing but SPEND_STOPPED.
   */
  readonly seededWithoutReview: readonly string[];
  readonly standing: ReturnType<typeof projectJudgedStanding>;
  readonly propagation: PropagationOutcome;
  readonly servableMakerPositions: readonly T[];
  readonly servedRootSelection: ServedRootSelection<T>;
  readonly servedRoot: T;
  readonly disclosure: ReturnType<typeof buildMakerPositionDisclosure>;
}

/**
 * ROUND 4 (V-28, RULINGS R-A / R-B) — THE POST-AUTHORING SERVE DECISION, TAKEN ONCE.
 *
 * Three rounds fixed the joint where a spend refusal was RAISED and each moved
 * the death one statement downstream: `MAKER_POSITION_UNAVAILABLE`, then
 * `UNSERVED_MAKER_POSITION_UNRESOLVED`, then
 * `NO_SERVABLE_MAKER_POSITION_AFTER_REVIEW`. The mechanism never changed. With
 * two makers and root 1 refused, the review guard (rightly) reviews nothing —
 * MONEY would be refused again and USAGE would be a billed call — so the
 * reviewed set is empty, and the serve-time projection seeded judged standing
 * from `effectiveMakerCount <= 1 ? every node : the reviewed set`. That keys on
 * the PLANNED panel size, which is never recomputed, so a paid-for root 0 was
 * hidden for want of a review no money could buy, the propagation ran over zero
 * nodes, no authored root was servable, and the run threw.
 *
 * R-A: a spend-stopped multi-maker run is projected on the single-maker footing,
 * because no judged standing can be bought once the envelope is reached. The
 * M = 1 branch seeds EVERY materialised node, since a mono run never reviews;
 * here every node the stop DENIED a review seeds its own basis in the same
 * way. For a stop during root authoring, or on the first review call, that is
 * every node and the projection is the M = 1 branch character for character.
 * For a stop after reviews have landed, their outcomes are kept as they are:
 * `agree`/`dispute` seed as always, and a review that returned `cannot-assess`
 * or whose transport died (`unjudgedReviewNodeIds`) keeps its node hidden WITH
 * its T6 / J14 record — seeding those too would erase a reviewer's verdict and
 * drop its disclosure from the answer, which nobody ruled.
 *
 * ONE decision, because the projection at the serve site and the disclosure at
 * the fact bundle are two halves of the same statement about what the answer
 * rests on, and the round-3 fix proved that a decision taken in two places is
 * one the runner can reach in one place and not the other. Pure — no pool, no
 * `this` — so `v28-spend-stopped-serve-decision.test.ts` drives it with the
 * exact state the refusal leaves behind; the runner's wiring to it is pinned by
 * `tests/architecture/v28-serve-decision-wiring.test.ts`.
 */
export function decideMakerPositionServe<T extends MakerPositionDisclosureRoot>(input: Readonly<{
  effectiveMakerCount: number;
  runBodyBudgetStop: EnvelopeStopKind | null;
  /** The maker ROOTS that exist — what was authored, never what was planned. */
  authoredMakerPositions: readonly T[];
  /** The operator-resolved graph, before any standing projection. */
  snapshot: EvaluationSnapshot;
  materialisedNodeIds: readonly string[];
  /** Nodes whose cross-maker review LANDED as a judgement (`agree`/`dispute`). */
  reviewedNodeIds: readonly string[];
  /** Nodes a review RAN for and left without judged standing: transport died, or `cannot-assess`. */
  unjudgedReviewNodeIds: readonly string[];
  monoMakerConditionMarks: readonly ConditionMarkRecord["mark"][];
  /** The mono-maker records name the served root, which is only known here. */
  monoMakerRecords: (servedRoot: T) => readonly ConditionMarkRecord[];
  /**
   * Run resilience (spec 2026-10-12, fix (d)): the answer's RUN_PANEL_REVISED reason when the preview's arguing
   * ended because too few members were left to argue; absent or null on every other run (today's decision).
   */
  membersSatOut?: string | null;
  /**
   * Engine 2 (spec 2026-10-15 §4.4; R2b): the comparing judges' verdict, taken on this same decision's propagation; the
   * served root and its disclosure then follow the judges (`selectServedRootByJudges`). Absent or null: today's
   * selection by strength, byte for byte.
   */
  judgesVerdict?: JudgesVerdict | null;
  /** V4 start step, Task 53: a path debate (`buildMakerPositionDisclosure`'s `pathsRun`); absent, today's decision. */
  pathsRun?: boolean;
}>): MakerPositionServeDecision<T> {
  const membersSatOut = input.membersSatOut ?? null;
  const footing: MakerPositionServeFooting = input.effectiveMakerCount <= 1
    ? "MONO_MAKER"
    : input.runBodyBudgetStop !== null ? "SPEND_STOPPED" : membersSatOut === null ? "CROSS_REVIEWED" : "MEMBERS_SAT_OUT";
  const seededWithoutReview: readonly string[] = (() => {
    if (footing !== "SPEND_STOPPED" && footing !== "MEMBERS_SAT_OUT") return Object.freeze([]);
    const reviewed = new Set(input.reviewedNodeIds);
    const unjudged = new Set(input.unjudgedReviewNodeIds);
    return Object.freeze(input.materialisedNodeIds.filter((nodeId) => !reviewed.has(nodeId) && !unjudged.has(nodeId)));
  })();
  const judgedStandingSeed: readonly string[] = (() => {
    switch (footing) {
      case "MONO_MAKER":
        return input.materialisedNodeIds;
      case "CROSS_REVIEWED":
        return input.reviewedNodeIds;
      case "SPEND_STOPPED":
      case "MEMBERS_SAT_OUT":
        return Object.freeze([...input.reviewedNodeIds, ...seededWithoutReview]);
      default: return exhaustive(footing);
    }
  })();
  const standing = projectJudgedStanding(input.snapshot, judgedStandingSeed);
  const propagation = evaluate(standing.snapshot);
  const propagatedNodeIds = new Set(propagation.strengths.map((row) => row.nodeId));
  const servableMakerPositions = Object.freeze(
    input.authoredMakerPositions.filter((root) => propagatedNodeIds.has(root.nodeId))
  );
  if (servableMakerPositions.length === 0) {
    throw new TypedDomainError(
      "NO_SERVABLE_MAKER_POSITION_AFTER_REVIEW",
      "Every authored maker position was excluded after cross-maker review transport exhaustion"
    );
  }
  // T10: propagation picks the served root, configuration order does not. Engine 2 (R2b): the comparing judges do.
  const judgesVerdict = input.judgesVerdict ?? null;
  const servedRootSelection = judgesVerdict === null
    ? selectServedRootByStrength(servableMakerPositions, propagation.strengths)
    : selectServedRootByJudges(servableMakerPositions, judgesVerdict, propagation.strengths);
  const servedRoot = servedRootSelection.root;
  const disclosure = buildMakerPositionDisclosure({
    effectiveMakerCount: input.effectiveMakerCount,
    runBodyBudgetStop: input.runBodyBudgetStop,
    authoredMakerPositions: input.authoredMakerPositions,
    servedRoot,
    servedRootRule: servedRootSelection.rule,
    // pre-flight PF-R2b2.1: false when no judge's vote counted (the honest strengths chose under the judges' rule).
    ...(judgesVerdict === null ? {} : { judgesChose: judgesVerdict.winnerVotes > 0 }),
    monoMakerConditionMarks: input.monoMakerConditionMarks,
    monoMakerRecords: input.monoMakerRecords(servedRoot),
    ...(membersSatOut === null ? {} : { membersSatOut }),
    ...(input.pathsRun === true ? { pathsRun: true } : {})
  });
  return Object.freeze({
    footing,
    judgedStandingSeed: Object.freeze([...judgedStandingSeed]),
    seededWithoutReview,
    standing,
    propagation,
    servableMakerPositions,
    servedRootSelection,
    servedRoot,
    disclosure
  });
}

// OWNER WORDING — approve before switch-on: the two judges' reasons below (engine 2) are option-1 drafts (O1 sheet).
export function buildUnservedMakerPositionRecord(
  authoredMakerPositions: readonly MakerPositionDisclosureRoot[],
  servedRoot: MakerPositionDisclosureRoot,
  rule: ServedRootRule = SERVED_ROOT_SELECTION_RULE,
  judgesChose = true
): ConditionMarkRecord {
  const unserved = authoredMakerPositions.filter((root) => root.nodeId !== servedRoot.nodeId);
  if (unserved.length === 0) {
    throw new TypedDomainError("UNSERVED_MAKER_POSITION_UNRESOLVED", "No unserved maker position exists");
  }
  const unservedDescription = unserved.map((root) => `${root.maker} position ${root.nodeId}`).join(", ");
  const served = `${servedRoot.maker} position ${servedRoot.nodeId}; ${unservedDescription} ${unserved.length === 1 ? "remains" : "remain"} graph-visible but unserved`;
  return Object.freeze({
    mark: "UNSERVED-MAKER-POSITION",
    scope: "answer",
    subjectRef: servedRoot.nodeId,
    // pre-flight PF-R2b2.1: the third sentence when no judge's vote counted.
    reason: rule !== SERVED_ROOT_SELECTION_RULE_JUDGES
      ? `The strongest post-exclusion maker root was served: ${served}`
      : judgesChose
        ? `The answer the judges chose was served: ${served}`
        : `No judge's choice could be counted, so the answer whose case held up best was served: ${served}`,
    liftPath: unserved.length === 1
      ? "Serve the other maker root in a separately ruled answer"
      : "Serve another maker root in a separately ruled answer",
    servedRootRule: rule,
    affectedNodeIds: Object.freeze([servedRoot.nodeId, ...unserved.map((root) => root.nodeId)])
  });
}

/**
 * T7 / S3-2 · adaptive stopping — the branch-freeze disclosure.
 *
 * A canonical `CONDITION_MARKS` member, not a runner-local string: the kernel
 * mints it beside `LEVERAGE_UNRESOLVED`, mid-list, so the DR-176 tail that
 * `CONDITION_MARKS.slice(-4)` reads positionally is untouched.
 */
export const BRANCH_FROZEN_LOW_LEVERAGE_MARK = "BRANCH-FROZEN-LOW-LEVERAGE" as const;

/**
 * The typed record a frozen branch leaves behind. It names the branch, the
 * ROOT-SCOPED leverage that froze it (mission ruling J3), the ε it was measured
 * against, and WHERE that ε came from — a sealed T16 register row, never a code
 * constant. Without the source ref the disclosure could not be audited against
 * the register version the run actually read.
 */
export function buildBranchFrozenRecord(input: {
  readonly carryingNodeId: string;
  readonly leverage: number;
  readonly epsilon: number;
  readonly epsilonSourceRef: string;
  readonly rootNodeIds: readonly string[];
  readonly frozenSubtreeNodeIds: readonly string[];
}): ConditionMarkRecord {
  if (input.epsilonSourceRef.trim() === "") {
    throw new TypedDomainError(
      "BRANCH_FREEZE_EPSILON_PROVENANCE_MISSING",
      `The freeze of ${input.carryingNodeId} cannot be disclosed without the sealed epsilon row it used`
    );
  }
  return Object.freeze({
    mark: BRANCH_FROZEN_LOW_LEVERAGE_MARK,
    scope: "node",
    subjectRef: input.carryingNodeId,
    reason: `Adaptive stopping froze branch ${input.carryingNodeId}: its root-scoped leverage `
      + `${input.leverage} over roots ${input.rootNodeIds.join(", ")} is strictly below the sealed `
      + `branch-freeze epsilon ${input.epsilon} (${input.epsilonSourceRef}); nothing was expanded beneath it`,
    liftPath: "Lower the sealed branch-freeze epsilon, or judge material that gives this branch root leverage",
    servedRootRule: null,
    affectedNodeIds: Object.freeze([...input.frozenSubtreeNodeIds])
  });
}

export interface AdaptiveStoppingRoundInput {
  readonly runId: string;
  readonly attemptId: string;
  /** Expansion rounds finished so far. 0 means the round-1 floor is in force. */
  readonly completedRounds: number;
  readonly depthCeiling: number;
  /** J3: propagation has no root notion, so the runner supplies the root ids. */
  readonly rootNodeIds: readonly string[];
  /**
   * codex B1: the run's maker-root count, from `selectAuthoritativeRootScope`.
   * δ-convergence is refused unless the decision compared this many roots, so
   * no caller can buy a stop by handing down a narrower scope.
   */
  readonly expectedRootCount: number;
  readonly branchCarryingNodeIds: readonly string[];
  /**
   * J15 ADDENDUM-2: the subset of `branchCarryingNodeIds` whose expansion this
   * decision can still prevent. Leverage is computed for every carrying branch;
   * only a branch in THIS list may publish a freeze mark, because only its
   * freeze actually skipped anything.
   */
  readonly preventableCarryingNodeIds: readonly string[];
  readonly previousStrengths: readonly NodeStrengthRecord[] | null;
  readonly snapshot: EvaluationSnapshot;
  /** δ and ε as read from T16's sealed rows — never a constant in this file. */
  readonly controls: AdaptiveStoppingControls;
  readonly propagationContractHash: string;
  readonly propagationProducer: string;
}

export interface AdaptiveStoppingRoundDependencies {
  readonly appendLedger: (entry: AppendLedgerInput) => Promise<unknown>;
}

export interface AdaptiveStoppingRoundOutcome {
  readonly propagation: PropagationOutcome;
  readonly continuation: RoundContinuationDecision;
  readonly freezes: readonly BranchFreezeDecision[];
  readonly frozenCarryingNodeIds: readonly string[];
  readonly conditionMarkRecords: readonly ConditionMarkRecord[];
}

/**
 * T7 · one round boundary of the debate loop.
 *
 * PURE CODE by construction: it evaluates the snapshot it was handed and
 * decides. It reaches no provider and appends exactly one PROPAGATION ledger
 * row per round — the DoD's "zero model calls" is a property of this function's
 * dependency surface, which contains no model client at all, and the ledger row
 * is what lets an auditor prove it after the fact.
 *
 * The ε freeze is only consulted once round 1 has completed: `resolveLeverage`
 * refuses to answer before then, which is the round-1 floor at the leverage
 * door as well as at the loop's.
 */
export async function runAdaptiveStoppingRound(
  input: AdaptiveStoppingRoundInput,
  dependencies: AdaptiveStoppingRoundDependencies
): Promise<AdaptiveStoppingRoundOutcome> {
  const startedAt = new Date();
  const propagation = evaluate(input.snapshot);
  // J15(b): the evidence this decision had, carried onto its record.
  const measuredEdgeCount = countMeasuredEdges(input.snapshot);
  const continuation = decideRoundBoundary({
    completedRounds: input.completedRounds,
    depthCeiling: input.depthCeiling,
    rootNodeIds: input.rootNodeIds,
    expectedRootCount: input.expectedRootCount,
    previousStrengths: input.previousStrengths,
    currentStrengths: propagation.strengths,
    measuredEdgeCount,
    delta: input.controls.delta
  });
  const freezes = input.completedRounds < 1 || input.branchCarryingNodeIds.length === 0
    ? Object.freeze([])
    : decideBranchFreezes({
      completedRounds: input.completedRounds,
      sensitivityRecords: propagation.sensitivityRecords,
      branchCarryingNodeIds: input.branchCarryingNodeIds,
      rootNodeIds: input.rootNodeIds,
      epsilon: input.controls.epsilon
    });
  const frozen = freezes.filter((decision) => decision.verdict === "FROZEN");
  // J15 ADDENDUM-2: the freeze DECISION covers every carrying branch, but only a
  // freeze that actually prevented an expansion may claim to have done so.
  const preventable = new Set(input.preventableCarryingNodeIds);
  const frozenAndPrevented = frozen.filter((decision) => preventable.has(decision.carryingNodeId));
  const epsilonSourceRef = input.controls.sourceRefs.branchFreezeEpsilon ?? "";
  await dependencies.appendLedger({
    runId: input.runId,
    attemptId: input.attemptId,
    actionKind: "PROPAGATION",
    callSiteKey: `STOPPING:round:${input.completedRounds}`,
    subjectItemId: input.rootNodeIds[0]!,
    stanceAtAction: "UNASSIGNED",
    outcome: "OK",
    actorRef: input.propagationProducer,
    inputHash: hash(input.snapshot),
    contractHash: input.propagationContractHash,
    startedAt,
    finishedAt: new Date()
  });
  return Object.freeze({
    propagation,
    continuation,
    freezes,
    frozenCarryingNodeIds: Object.freeze(frozen.map((decision) => decision.carryingNodeId)),
    conditionMarkRecords: Object.freeze(frozenAndPrevented.map((decision) => buildBranchFrozenRecord({
      carryingNodeId: decision.carryingNodeId,
      leverage: decision.leverage,
      epsilon: input.controls.epsilon,
      epsilonSourceRef,
      rootNodeIds: input.rootNodeIds,
      frozenSubtreeNodeIds: [decision.carryingNodeId]
    })))
  });
}

/**
 * DR-159 B2-A applies the two-segment cap to composer/conformance output.
 * The memory disclosure is a separately validated typed-renderer projection:
 * persist it for honesty, but never smuggle it into the conformance spend set.
 */
export function partitionServedSegments(
  composedSegments: readonly ComposedSegment[],
  renderedMemory: string | null
): {
  readonly conformanceSegments: readonly ComposedSegment[];
  readonly persistedSegments: readonly ComposedSegment[];
} {
  const conformanceSegments = Object.freeze([...composedSegments]);
  const persistedSegments = renderedMemory === null
    ? conformanceSegments
    : Object.freeze([
        ...conformanceSegments,
        Object.freeze({
          segmentId: "memory:disclosure",
          text: renderedMemory,
          loadBearing: false,
          assertedNodeRefs: Object.freeze([]),
          servedNumberRefs: Object.freeze([])
        })
      ]);
  return Object.freeze({ conformanceSegments, persistedSegments });
}

export function applySingleLineageBandCap(
  candidateBand: string,
  bandCeiling: BandCeilingRegisterRow
): string {
  const candidateIndex = bandCeiling.value.bandOrder.indexOf(candidateBand);
  if (candidateIndex < 1) {
    throw new TypedDomainError(
      "CRITIC_UNAVAILABLE_BAND_CAP_UNRESOLVED",
      `No ruled band exists immediately below ${candidateBand}`
    );
  }
  return bandCeiling.value.bandOrder[candidateIndex - 1]!;
}

/**
 * Board F30 / T12 — ENFORCE the degraded-panel step-down T3 already RECORDS.
 *
 * T3's confirm-item 5 records, on every reduced judgement, that a panel
 * collapsed to the author's own voice (`PANEL-DEGRADED-SINGLE-VOICE`) and that
 * the certainty band therefore steps one place down through T16's sealed
 * `downgradeBands` row. Nothing consumed that record on the served answer:
 * `ledger.reduced_judgement.disagreement.certaintyEffect` said `DOWNGRADED`
 * while `serve.answer.confidence_band` still shipped the candidate band. A
 * downgrade that is recorded and not applied is the silent-degradation shape
 * the goal repeals, so the band lane applies it.
 *
 * SCOPE — the SERVED ROOT's own record. The band is the answer's confidence in
 * the served position, and J16(a) reads every answer-scope quantity from the
 * served root: T11 takes its dispersion from exactly that node. A panel that
 * degraded on a node which never reached the answer is still disclosed on that
 * node (`panelDegradations` → node-scope condition marks) and does not restate
 * the served claim's confidence. The disputed-review arm beside this one is
 * run-scope on purpose and for a different reason: a dispute is a DECLARED
 * disagreement about the debate's content, wherever it was declared.
 *
 * Only the single-voice collapse steps the band. `PANEL-PARTIAL` means some
 * members were lost, not that the author graded itself, and T3 does not record
 * a step-down for it — inventing one here would be this file deciding a band.
 *
 * The move itself is `applyDeclaredDisagreement`'s, over the mapping the SEALED
 * row supplies; no band value is chosen here. At the weakest band T16 seals the
 * one-step-down target as the band itself, so the floor is a fixed point.
 */
export function applyPanelDegradedBandStepDown(input: {
  readonly certaintyBand: string;
  readonly servedRootNodeId: string;
  readonly panelDegradations: readonly {
    readonly subjectRef: string;
    readonly mark: string;
  }[];
  readonly oneStepDown: Readonly<Record<string, string>>;
  readonly predicateRef: string;
}): {
  readonly certaintyBand: string;
  readonly certaintyEffect: "DOWNGRADED" | "UNCHANGED";
  readonly predicateRef: string;
  readonly observationRef: string | null;
} {
  const degraded = input.panelDegradations.some((record) =>
    record.subjectRef === input.servedRootNodeId
    && record.mark === PANEL_DEGRADED_SINGLE_VOICE_MARK);
  if (!degraded) {
    return Object.freeze({
      certaintyBand: input.certaintyBand,
      certaintyEffect: "UNCHANGED" as const,
      predicateRef: input.predicateRef,
      observationRef: null
    });
  }
  const observationRef =
    `ledger.reduced_judgement:${PANEL_DEGRADED_SINGLE_VOICE_MARK}:${input.servedRootNodeId}`;
  const steppedDown = input.oneStepDown[input.certaintyBand] ?? null;
  const declared = applyDeclaredDisagreement({
    fires: steppedDown !== null,
    predicateRef: input.predicateRef,
    observationRef,
    certaintyBand: input.certaintyBand,
    downgradedBand: steppedDown
  });
  return Object.freeze({
    certaintyBand: declared.certaintyBand ?? input.certaintyBand,
    certaintyEffect: declared.certaintyEffect,
    predicateRef: declared.predicateRef,
    observationRef
  });
}

/**
 * One stage of the answer's end: a typed error travels as it is, any other leaves under the stage's code, which keeps the cause's recorded
 * code and place (`markFailureCause`), so the failure's row says what really failed and where.
 */
async function runnerStage<T>(code: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof TypedDomainError) throw error;
    throw keepingCause(error, new TypedDomainError(code, code));
  }
}

/** A general code of ours, keeping the recorded code, place and marks of the failure it wraps (failure-site.ts `markFailureCause`). */
function keepingCause(cause: unknown, wrapped: TypedDomainError): TypedDomainError {
  markFailureCause(wrapped, cause, runnerFailureCodeOf(cause));
  return wrapped;
}

/** What the claim-time gates read: a debate's settings (its version's members) and this process's claim time. */
export type RunnerGatedSettings = Pick<WalkingSkeletonSettings,
  "claimMs" | "claimMarginMs" | "judgeBound" | "synthesisRolePolicy" |
  "runDeathPolicy" | "compositionRow" | "judgementPolicy" | "servePolicy" | "scoringOperator" | "panelPolicy" |
  "stoppingPolicy" | "verdictLabelPolicy">;

/**
 * Side-by-side spec §13 (S6) — THE CLAIM-TIME GATES, against ONE debate's settings. The block `execute()` ran before
 * every claim (the longest deadline against the claim, the nine family gates, J24's configured-ref check), moved here
 * verbatim, so it runs against the debate's own merged settings (`mergeRunnerSettings`) rather than the boot's: every
 * code, message and order is unchanged. `configuredMakerRefs` are the runner's makers' provider refs (`.length > 1` is
 * the same multi-maker test). `execute()` calls it before the claim (Hatchet path) or right after it (`claimNext`), and
 * the per-version loader calls it last over each version it loads (apps/runner/src/run-settings.ts), so a version that
 * fails a gate is UNSUPPORTED at load. It returns the three settings `execute()` reads later, present.
 */
export function assertRunnerSettingsGates(input: Readonly<{
  settings: RunnerGatedSettings;
  configuredMakerRefs: readonly string[];
}>): Readonly<{
  compositionRow: CompositionMapRegisterRow;
  judgementPolicy: NonNullable<WalkingSkeletonSettings["judgementPolicy"]>;
  servePolicy: NonNullable<WalkingSkeletonSettings["servePolicy"]>;
}> {
  const { settings, configuredMakerRefs } = input;
  // The claim must cover the LONGEST call this execution can make: the
  // judge's, the answer writer's and the answer checker's, each under its own
  // sealed bound. These three are every bound a debate's calls run under; the
  // two retired steps' bounds were never longer than the judge's.
  const longestDeadline = Math.max(
    settings.judgeBound.deadlineMs,
    // Optional-chained ON PURPOSE, and `0` can never raise a maximum. The
    // ABSENT family is not this guard's to report: a caller who defeats the
    // required type (a JavaScript caller, a cast, settings built from parsed
    // data) must still reach the NAMED refusal below —
    // `SYNTHESIS_ROLE_CONTROLS_UNRESOLVED`, ~80 lines on — instead of dying
    // here on `Cannot read properties of undefined`. Measured: without this,
    // the test that pins that runtime gate reports a raw TypeError.
    // F2: `?.` on the POLICY alone was narrower than the case above. A policy
    // built from parsed data can arrive PRESENT with a bound missing, and
    // `?? 0` never saw it — the read of `.deadlineMs` died first. An
    // unresolved bound is refused HERE, under the SAME name, before the claim
    // and before anything is spent; `0` for an ABSENT family is unchanged, so
    // that case still reaches the gate below.
    //
    // Round 2: each bound is its OWN scalar argument, never a list. A numeric
    // ARRAY in shipped code is read by the S1-1 single-source oracle
    // (`tests/unit/s1-1-depth-contract.test.ts`) as a candidate domain for the
    // ruled depth ceiling, and one it cannot evaluate is conservatively a
    // site — this expression was flagged `[DOMAIN_ENUMERATION]` when it built
    // its arguments with `.map`. The maximum stays scalar for that reader.
    settings.synthesisRolePolicy === undefined
      ? 0
      : settings.synthesisRolePolicy.synthesizerBound?.deadlineMs ?? ((): never => {
        throw new TypedDomainError(
          "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED",
          "T9: the sealed synthesizerBound is a T16 register row (J8); a synthesis-role policy that reached the runner without it is refused by name, never dereferenced (goal 39-40)"
        );
      })(),
    settings.synthesisRolePolicy === undefined
      ? 0
      : settings.synthesisRolePolicy.evaluatorBound?.deadlineMs ?? ((): never => {
        throw new TypedDomainError(
          "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED",
          "T9: the sealed evaluatorBound is a T16 register row (J8); a synthesis-role policy that reached the runner without it is refused by name, never dereferenced (goal 39-40)"
        );
      })()
  );
  assertClaimCoversCall({
    claimMs: settings.claimMs,
    deadlineMs: longestDeadline,
    marginMs: settings.claimMarginMs,
    ...(settings.runDeathPolicy === undefined ? {} : {
      cooldownMs: settings.runDeathPolicy.cooldownMs,
      maxCooldownHoldsPerRun: settings.runDeathPolicy.maxCooldownHoldsPerRun
    })
  });
  const compositionRow = settings.compositionRow;
  if (compositionRow === undefined) {
    throw new TypedDomainError(
      "CLAIM_TYPE_COMPOSITION_MAP_UNRESOLVED",
      "S04 requires the V-ratified claim-type composition register row"
    );
  }
  const judgementPolicy = settings.judgementPolicy;
  if (judgementPolicy === undefined) {
    throw new TypedDomainError(
      "JUDGEMENT_POLICY_UNRESOLVED",
      "S04 requires V-ratified composition and judgement-selection register rows"
    );
  }
  const servePolicy = settings.servePolicy;
  if (servePolicy === undefined) {
    throw new TypedDomainError(
      "SERVE_POLICY_UNRESOLVED",
      "S05 requires V-ratified composition-budget and band-ceiling register rows"
    );
  }
  if (configuredMakerRefs.length > 1 && settings.scoringOperator === undefined) {
    // FAIR-01 × DR-074: the critique leg always yields an attack arrow, and
    // an arrow-bearing graph cannot propagate without the mandatory
    // deployment scoringOperator row. The value is V's at DR-023 — stop
    // loudly BEFORE any claim or model call, never invent it (AC-76/DR-039).
    throw new TypedDomainError(
      "SCORING_OPERATOR_UNRESOLVED",
      "DR-074: the mandatory deployment scoringOperator register row is unruled; its value is V's at DR-023 and is never invented (AC-76/DR-039)"
    );
  }
  if (configuredMakerRefs.length > 1 && settings.panelPolicy === undefined) {
    // S2-2 × J12: a multi-maker deployment that never sealed the T16 panel rows STOPS
    // LOUDLY, here — before the work item is claimed and before a single model call.
    // Recording a reason and grading the node on its author's own voice is the
    // silent-degradation shape the goal repeals; the Global DoD's "missing rows fail
    // loudly" and the scoringOperator precedent directly above both govern.
    throw new TypedDomainError(
      "PANEL_WEIGHTING_UNRESOLVED",
      "J12: a multi-maker run requires the sealed T16 panel-weighting rows (dispersion scale, repeated-family multiplier, downgrade bands, provider-family map) and the sealed disagreement threshold; they are read from the register and never invented"
    );
  }
  if (configuredMakerRefs.length > 1 && settings.stoppingPolicy === undefined) {
    // S3-2/S5-1 × J12, same shape and same place: a multi-maker run is the only
    // run that expands, and expansion is what δ and ε govern. Running the
    // ceiling with the stopping rule quietly absent — or with a δ/ε invented
    // here — is the silent-degradation shape the mission repeals.
    throw new TypedDomainError(
      "ADAPTIVE_STOPPING_UNRESOLVED",
      "J12: a multi-maker run requires the sealed T16 adaptive-stopping rows (globalStopDelta, branchFreezeEpsilon); they are read from the register and never invented"
    );
  }
  if (settings.verdictLabelPolicy === undefined) {
    // S6-1 / T11 x codex r1 B1: EVERY served answer carries a code-derived
    // three-state label, so the sealed T16 verdict-label family is mandatory
    // for every maker count — unlike J12's panel rows, which only bind at
    // M>=2. The gate sits HERE, beside J12's, before the work item is claimed
    // and before a single model call: a deployment that never handed the
    // runner these rows is going to refuse anyway, and refusing after
    // judgement and propagation bills it for a run that was always rejected.
    //
    // T7 merge: this gate follows the two above rather than preceding them, so
    // each comment's "directly above"/"beside J12's" stays true. Order is not
    // observable to either lane's landed assertion — both fixtures omit ONE
    // policy from a helper that supplies all of them, so the other gate passes.
    throw new TypedDomainError(
      "VERDICT_LABEL_CONTROLS_UNRESOLVED",
      "T11: the served answer's label reads gamma, the two cuts and the disagreement threshold from T16's sealed register rows; they are read from the register and never invented (goal 39-40)"
    );
  }
  if (settings.synthesisRolePolicy === undefined) {
    // S6-2 / T9 x J12 x board F33: EVERY served statement is written by the
    // synthesizer and graded by the evaluator, both of them NAMED provider
    // roles whose refs and loop bound are sealed T16 rows. So this family
    // binds at every maker count, and its gate sits HERE beside the other
    // two: refusing after judgement and propagation would bill the asker for
    // a run that could never have served an answer.
    throw new TypedDomainError(
      "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED",
      "T9: the synthesizer and evaluator role refs and the evaluator loop bound are sealed T16 register rows (J8); they are read from the register and never invented (goal 39-40)"
    );
  }
  // J24 discriminator (2) — the family being PRESENT is not the same as its
  // refs being RESOLVABLE. A sealed ref naming a provider this deployment
  // never configured can be refused before the work item is claimed, because
  // it needs no health information at all. Refusing here spends nothing.
  for (const role of SYNTHESIS_ROLES) {
    const roleRef = role === "SYNTHESIZER"
      ? settings.synthesisRolePolicy.synthesizerRoleRef
      : settings.synthesisRolePolicy.evaluatorRoleRef;
    if (!configuredMakerRefs.some((providerRef) => providerRef === roleRef)) {
      throw new TypedDomainError(
        "SYNTHESIS_ROLE_PROVIDER_UNRESOLVED",
        `J24: the sealed ${role} role ref ${roleRef} (register version ${String(settings.synthesisRolePolicy.registerVersion)}) names no configured provider on this deployment; a sealed identity is never substituted`
      );
    }
  }
  return Object.freeze({ compositionRow, judgementPolicy, servePolicy });
}

/**
 * Side-by-side spec §13 (S6) — ONE DEBATE'S SETTINGS: the runner's process settings with exactly the debate members
 * replaced by its version's (`runnerSettingsOfVersion`, apps/runner/src/run-debate-members.ts). Every process member (the
 * worker, the claim times, the makers, the scheduler, the story writer, the probes, the money seams, the retirement
 * signal, the version resolver and the run map) is kept as is. Pure; the result is frozen.
 */
export function mergeRunnerSettings(process: WalkingSkeletonSettings, debate: RunnerDebateMembers): WalkingSkeletonSettings {
  const merged: Record<string, unknown> = { ...process };
  for (const member of Object.keys(RUNNER_DEBATE_MEMBERS)) {
    merged[member] = (debate as Readonly<Record<string, unknown>>)[member];
  }
  return Object.freeze(merged as unknown as WalkingSkeletonSettings);
}

/** Every debate member, written once (the type refuses a missing or an extra one). */
const RUNNER_DEBATE_MEMBERS: Readonly<Record<keyof RunnerDebateMembers, true>> = Object.freeze({
  judgeBound: true, judgeContractHash: true, composerContractHash: true,
  conformanceContractHash: true, propagationContractHash: true, serveContractHash: true, factBundleVersion: true,
  compositionRow: true, servePolicy: true, judgementPolicy: true, scoringOperator: true, runDeathPolicy: true,
  hiddenNodeScoreThreshold: true, verdictLabelPolicy: true, panelPolicy: true, stoppingPolicy: true,
  synthesisRolePolicy: true, debateShape: true, engine: true, storyPolicy: true, callLaneLimits: true, panelScoring: true
});

/** Side-by-side spec §13 (S6): one debate's resolved settings version, as `execute()` runs it. */
type RunVersionResolution =
  | Readonly<{ kind: "SETTINGS"; version: number; settings: WalkingSkeletonSettings }>
  | Readonly<{ kind: "UNSUPPORTED"; version: number; code: string }>;

export class WalkingSkeletonRunner {
  readonly #runs: RunRepository;
  readonly #work: WorkItemRepository;
  /** Side-by-side spec §3: this runner's ONE release key, fixed at construction (absent = legacy); fence and check share it. */
  readonly #releaseKey: string;
  readonly #graph: GraphRepository;
  readonly #judge: Judge;
  readonly #judgements: JudgementRepository;
  readonly #ledger: LedgerRepository;
  readonly #budget: BudgetRepository;
  readonly #serve: ServeRepository;
  readonly #valuation: ValuationRepository;
  readonly #memory: MemoryRepository;
  readonly #providerProbes: ProviderProbeRepository;
  readonly #serveDisclosure: Pick<ServeDisclosureRepository, "insert">;
  readonly #costSubstitutions: Pick<RunCostSubstitutionRepository, "record">;
  readonly #mapChoices: Pick<MapChoiceRepository, "writeMapRun" | "writeMapPosition" | "readMapResultForRun">;
  readonly #pointInvestigations: Pick<PointInvestigationRepository, "recordPointInvestigation" | "readPointInvestigationsForRun">;
  readonly #configuredMakers: readonly {
    readonly judge: Judge;
    readonly provider: ProviderGateway;
    readonly providerRef: string;
    readonly maker: string;
  }[];

  constructor(
    private readonly pool: Pool,
    private readonly provider: ProviderGateway,
    private readonly settings: WalkingSkeletonSettings
  ) {
    this.#runs = new RunRepository(pool);
    // Side-by-side spec §3 (plan B D2): the runner claims and fails only its own release's work items, and its own
    // failure writes land under its own live claim, so its repository knows both its release and its worker id.
    this.#releaseKey = settings.releaseKey ?? LEGACY_RELEASE_KEY;
    this.#work = new WorkItemRepository(pool, {
      releaseKey: this.#releaseKey,
      workerId: settings.workerId
    });
    this.#graph = new GraphRepository(pool);
    // L4-F9 repair: every model call the runner makes goes through the keep-alive
    // of the debate making it, refused once that debate must stop.
    const primary = keepAliveProviderGateway(provider);
    this.#judge = new Judge(primary);
    this.#judgements = new JudgementRepository(pool);
    this.#ledger = new LedgerRepository(pool);
    this.#budget = new BudgetRepository(pool);
    this.#serve = new ServeRepository(pool);
    this.#valuation = new ValuationRepository(pool);
    this.#memory = new MemoryRepository(pool);
    this.#providerProbes = new ProviderProbeRepository(pool);
    this.#serveDisclosure = settings.serveDisclosure?.store ?? new ServeDisclosureRepository(pool);
    this.#costSubstitutions = settings.costSubstitutions?.store ?? new RunCostSubstitutionRepository(pool);
    this.#mapChoices = settings.mapChoices?.store ?? new MapChoiceRepository(pool);
    this.#pointInvestigations = new PointInvestigationRepository(pool);
    const critique = settings.critique === undefined ? undefined
      : { ...settings.critique, provider: keepAliveProviderGateway(settings.critique.provider) };
    this.#configuredMakers = Object.freeze([
      Object.freeze({ judge: this.#judge, provider: primary, providerRef: settings.providerRef, maker: settings.maker }),
      ...(critique === undefined ? [] : [Object.freeze({
        judge: new Judge(critique.provider),
        provider: critique.provider,
        providerRef: critique.providerRef,
        maker: critique.maker
      })]),
      ...(settings.additionalMakers ?? []).map((maker) => {
        const kept = keepAliveProviderGateway(maker.provider);
        return Object.freeze({ judge: new Judge(kept), provider: kept, providerRef: maker.providerRef, maker: maker.maker });
      })
    ]);
  }

  async executeNext(): Promise<RunnerExecutionResult> {
    return this.execute();
  }

  /**
   * ENGINE MONEY RULE (spec §14.4.5), TASK M3 — THE DISCLOSURE ROW'S WRITER.
   * It never throws: building the row, storing it and logging a failure each
   * sit behind the one catch, like the story hook, so the row can never change
   * the answer, the label, the run's outcome or the work item. A failure is
   * logged with its typed code (UNTYPED otherwise) and the ids, never text.
   *
   * Final review, Minor 2: it answers whether the answer version HAS its row
   * now (written here, or already there), because a floor exists for the
   * reader only through that row, and the floor's story waits for it.
   */
  async #recordServeDisclosure(
    ids: Readonly<{ runId: string; answerId: string }>,
    build: () => ServeDisclosureRecord
  ): Promise<boolean> {
    try {
      await this.#serveDisclosure.insert(build());
      return true;
    } catch (error) {
      try {
        (this.settings.serveDisclosure?.log ?? logServeDisclosure)("SERVE_DISCLOSURE_WRITE_FAILED", {
          code: error instanceof TypedDomainError ? error.code : "UNTYPED",
          // A database refusal's SQLSTATE (five characters, never a message).
          sqlState: databaseStateOf(error),
          runId: ids.runId,
          answerId: ids.answerId
        });
      } catch {
        // A log line can never cost the answer either.
      }
      return false;
    }
  }

  /**
   * B9 — ONE MOVED CALL'S OWNER RECORD AND ITS LOG LINE. Never throws, like the
   * serve disclosure row: the record can never change the debate. A failed
   * write is logged with its code (or UNTYPED) and the ids, never text.
   */
  async #recordCostSubstitution(runId: string, moved: BodyCostSubstitutionEvent): Promise<void> {
    const log = this.settings.costSubstitutions?.log ?? logBodyCostFallback;
    try {
      log("runner.body.cheaper_model", { runId, ...moved });
    } catch {
      // A log line can never cost the debate.
    }
    try {
      await this.#costSubstitutions.record({ runId, ...moved, recordedAt: new Date() });
    } catch (error) {
      try {
        log("RUN_COST_SUBSTITUTION_WRITE_FAILED", {
          code: error instanceof TypedDomainError ? error.code
            : error instanceof TypeError && /^[A-Z][A-Z0-9_]{2,95}$/u.test(error.message) ? error.message : "UNTYPED",
          sqlState: databaseStateOf(error),
          runId,
          callSiteKey: moved.callSiteKey
        });
      } catch {
        // Nor can its failure line.
      }
    }
  }

  async executeWorkItem(workItemId: string, task?: RunnerTaskControl): Promise<RunnerExecutionResult> {
    for (;;) {
      const result = await this.execute(workItemId, task);
      // A debate paused at the month wall keeps its claim until the calls it had sent are answered (`execute`). When the person
      // pressed Continue meanwhile, nobody was sent to go on, so this task does. An unreadable answer, or a task the job system gave
      // up, leaves the item to the lapsed re-send, which takes it within its five minutes.
      if (result.kind !== "MONTH_PAUSED" || task?.signal?.aborted === true
        || !(await this.#work.continuedAfterRelease(workItemId).catch(() => false))) return result;
    }
  }

  async executeValueOverlay(input: ValueOverlayExecutionInput): Promise<MixedValueAnswer> {
    return withRunContentLease(this.pool,[input.runId],async () => {
    const frozen = await this.#valuation.readFrozenPropagation(input.propagationRunId);
    if (frozen.runId !== input.runId) {
      throw new TypedDomainError(
        "OVERLAY_RUN_MISMATCH",
        "A value overlay may only project over a propagation receipt from the same run"
      );
    }
    const materialised = await this.#graph.materialiseSnapshot(input.runId);
    const snapshot: EvaluationSnapshot = Object.freeze({
      ...materialised,
      // P13: recomputation consumes the recorded order and structural receipts;
      // it never asks graph materialisation to derive an order a second time.
      arrowOrder: frozen.arrowOrder,
      operatorResolutions: frozen.operatorResolutions as EvaluationSnapshot["operatorResolutions"],
      clusterRecords: frozen.clusterRecords
    });
    const overlay = buildValueOverlay({
      snapshot,
      recordedStrengths: frozen.strengths,
      criterionCandidates: input.criterionCandidates,
      actualEvidenceRefs: input.actualEvidenceRefs,
      options: input.options,
      weightSource: input.weightSource
    });
    await this.#valuation.recordOverlay({
      runId: input.runId,
      propagationRunId: input.propagationRunId,
      overlay
    });
    return serveMixedAnswer({
      phase: "VALUE",
      empiricalSettlementRef: input.propagationRunId,
      findingFacts: input.findingFacts,
      overlay
    });
    });
  }

  /**
   * P8 × DR-074: an arrow-bearing graph propagates only under the ruled
   * deployment scoringOperator row, resolved through the SHIPPED chain with the
   * supplying level RECORDED on the receipt. Unruled ⇒ typed loud stop.
   *
   * T7 lifted this out of the end-of-run path so the per-round stopping
   * propagation reads the graph through the SAME door; two doors would let the
   * rounds and the served answer disagree about what the graph is.
   */
  async #resolveOperatorResolvedSnapshot(
    runId: string,
    // Side-by-side spec §13 (S6): the debate's own version's row, handed in by both callers (never the boot's).
    scoringRegisterRow: ScoringOperatorRegisterInput | undefined
  ): Promise<{
    readonly materialised: EvaluationSnapshot;
    readonly snapshot: EvaluationSnapshot;
  }> {
    const materialised = await this.#graph.materialiseSnapshot(runId);
    const arrowTargetNodeIds = [...new Set(materialised.arrows.flatMap((arrow) =>
      arrow.targetKind === "NODE" && arrow.targetNodeId !== null ? [arrow.targetNodeId] : []
    ))];
    if (arrowTargetNodeIds.length === 0) {
      return Object.freeze({ materialised, snapshot: materialised });
    }
    if (scoringRegisterRow === undefined) {
      throw new TypedDomainError(
        "SCORING_OPERATOR_UNRESOLVED",
        "DR-074: the mandatory deployment scoringOperator register row is unruled; its value is V's at DR-023 and is never invented (AC-76/DR-039)"
      );
    }
    const resolvedOperator = resolveScoringOperator({
      parent: {},
      run: {},
      deployment: { scoringOperator: scoringRegisterRow.deploymentRowValue }
    });
    return Object.freeze({
      materialised,
      snapshot: Object.freeze({
        ...materialised,
        operatorResolutions: Object.freeze(arrowTargetNodeIds.map((parentNodeId) => Object.freeze({
          parentNodeId,
          operator: resolvedOperator.value,
          suppliedBy: resolvedOperator.suppliedBy
        })))
      })
    });
  }

  /**
   * Side-by-side spec §13 (S6): one merged settings object per settings version (`mergeRunnerSettings` over the
   * version's debate members), kept for the life of this runner: a sealed version never changes. Only a version the
   * resolver answered with SETTINGS is kept here; its own cache keeps the refusals (UNSUPPORTED) and never a database
   * failure (ruling R31).
   */
  readonly #versionSettings = new Map<number, WalkingSkeletonSettings>();

  /** Side-by-side spec §13 (S6): one version's resolution, as this debate runs it. */
  async #runSettingsFor(
    version: number,
    settingsForVersion: NonNullable<WalkingSkeletonSettings["settingsForVersion"]>
  ): Promise<RunVersionResolution> {
    const known = this.#versionSettings.get(version);
    if (known !== undefined) return Object.freeze({ kind: "SETTINGS" as const, version, settings: known });
    const resolved = await settingsForVersion(version);
    if (resolved.kind === "UNSUPPORTED") return Object.freeze({ kind: "UNSUPPORTED" as const, version, code: resolved.code });
    // Two first debates of one version may both get here: the first merged object stays, so both share it.
    const merged = this.#versionSettings.get(version)
      ?? mergeRunnerSettings(this.settings, runnerSettingsOfVersion(resolved.version));
    this.#versionSettings.set(version, merged);
    return Object.freeze({ kind: "SETTINGS" as const, version, settings: merged });
  }

  /**
   * Side-by-side spec §13 (S6, plan D2): the Hatchet path's version, read BEFORE the claim by the work item id. Null for
   * no such item or run, or a run of another release (the fenced claim refuses it). Ruling R37: a resolver that rejects
   * untyped (a database blip; its cache keeps nothing) leaves the item READY and unclaimed, prints one content-free line
   * and lets the error reach the task (Hatchet retries); no claim the runner could only fail.
   */
  async #peekRunVersion(
    workItemId: string,
    settingsForVersion: NonNullable<WalkingSkeletonSettings["settingsForVersion"]>
  ): Promise<RunVersionResolution | null> {
    const peeked = await this.#work.peekRunSettingsVersion(workItemId);
    if (peeked === null || peeked.releaseKey !== this.#releaseKey) return null;
    try {
      return await this.#runSettingsFor(peeked.registerVersion, settingsForVersion);
    } catch (error) {
      console.warn(JSON.stringify({
        kind: "DEBATEAI_RUNNER_CLAIM", event: "RUN_SETTINGS_UNREADABLE", workItemId,
        version: String(peeked.registerVersion), code: error instanceof TypedDomainError ? error.code : "UNTYPED"
      }));
      throw error;
    }
  }

  /**
   * Side-by-side spec §13 (S6, plan D2): the `claimNext` path (only `executeNext`, the acceptance ceremony) cannot know
   * its run before claiming, so it claims with this process's worker and claim time, then reads the run's version.
   */
  async #claimNextThenResolveVersion(
    settingsForVersion: NonNullable<WalkingSkeletonSettings["settingsForVersion"]>
  ): Promise<Readonly<{
    claimed: Awaited<ReturnType<WorkItemRepository["claimNext"]>>;
    resolution: RunVersionResolution | null;
  }>> {
    const claimed = await this.#work.claimNext({ workerId: this.settings.workerId, claimSeconds: this.settings.claimMs / 1000 });
    if (claimed === null || claimed.runId === null) return Object.freeze({ claimed, resolution: null });
    // Decision 12: the version that owns the debate now (after a hand-over, the one it was handed to; else its stamp).
    const version = (await this.#work.peekRunSettingsVersion(claimed.workItemId))?.registerVersion
      ?? await this.#runs.readRunRegisterVersion(claimed.runId);
    return Object.freeze({ claimed, resolution: await this.#runSettingsFor(version, settingsForVersion) });
  }

  private async execute(workItemId?: string, task?: RunnerTaskControl): Promise<RunnerExecutionResult> {
    // Side-by-side spec §4 (D1): a retiring release stops claiming. The very first check, so nothing of this release
    // touches the item: no release read, no claim, no probe, no call. It is left as is for this release's backstop,
    // which sets it aside FAILED with the waiver (spec §4 step 3); the §3 fence keeps every other release off it.
    if (this.settings.retirement?.claimsStopped() === true) {
      console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "RUNNER_RETIRING", workItemId }));
      return { kind: "NO_WORK" };
    }
    // Side-by-side spec §3: another release's debate is that release's alone. Asked for one (a job sent to the wrong
    // task, an old retry, a hand dispatch), this runner answers NO_WORK with one content-free line BEFORE every gate
    // below, so a foreign item meets no claim check, no probe and no call, and is left READY for its own runner.
    if (workItemId !== undefined) {
      const releaseKey = this.#releaseKey;
      const runReleaseKey = await this.#work.releaseKeyOf(workItemId);
      if (runReleaseKey !== null && runReleaseKey !== releaseKey) {
        console.warn(JSON.stringify({
          kind: "DEBATEAI_RUNNER_CLAIM", event: "RUNNER_RELEASE_MISMATCH", workItemId, runReleaseKey, releaseKey
        }));
        return { kind: "NO_WORK" };
      }
    }
    /**
     * Side-by-side spec §13 (S6, plan D2) — THE DEBATE'S OWN SETTINGS VERSION. With a version resolver (main.ts and the
     * practice runner), the version is the run's stamped `core.run.register_version`: on the Hatchet path it is read
     * BEFORE the claim by the work item id (immutable, so race-free, and a refusing gate still leaves the item READY and
     * unclaimed); the `claimNext` path cannot know its run first, so it claims, then reads it. A run of another release
     * (or none) is not resolved: the fenced claim below refuses it (NO_WORK), as Phase 1 rules. Without a resolver
     * (fixtures, acceptance/main.ts, plan D7) `settings` is the boot's, today's single-version runner byte for byte.
     */
    const settingsForVersion = this.settings.settingsForVersion;
    const early = settingsForVersion === undefined ? null : workItemId === undefined
      ? await this.#claimNextThenResolveVersion(settingsForVersion)
      : Object.freeze({ claimed: undefined, resolution: await this.#peekRunVersion(workItemId, settingsForVersion) });
    if (early !== null && early.claimed === null) return { kind: "NO_WORK" };
    const resolution = early?.resolution ?? null;
    /**
     * O1 (side-by-side spec §13 runner point 3): EVERY setting this debate reads below is read from this one local, its
     * own version's merged settings, never from the boot's `this.settings`; every closure captures it. Nothing reads a
     * process-wide "current run" value (the rejected AsyncLocalStorage getter: the call scheduler's pump starts a waiting
     * call of debate B from inside debate A's release, so B's call would run in A's async context).
     */
    const settings: WalkingSkeletonSettings = resolution?.kind === "SETTINGS" ? resolution.settings : this.settings;
    const claimInput = { workerId: settings.workerId, claimSeconds: settings.claimMs / 1_000 };
    if (resolution?.kind === "UNSUPPORTED") {
      /**
       * A VERSION THIS RELEASE CANNOT RUN (side-by-side spec §13 runner point 3, §9 "the waiver"; Task S7; plan D3;
       * ruling R10) ends plainly, uses none of the person's quota and makes no model call. The fenced claim is taken
       * first (the `claimNext` path already holds it), so nothing is ever written for a run this copy does not hold.
       * Then Phase 1's set-aside of this one item, its claimed state allowed (`readyOnly: false`) and never under another
       * worker's live claim: FAILED with `RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED` (the site reads SET_ASIDE's plain
       * sentence) and the run's SETTINGS_VERSION_UNSUPPORTED waiver, on one transaction. The loader's code goes only to
       * this content-free journal line (the run, the version, the code); the error that ends the task carries none, and
       * the task's catch writes nothing over the set-aside (LEAVES_WORK_ITEM_ALONE). A set-aside that wrote nothing
       * (the item is no longer this copy's, or already ended) wrote no waiver either and is left to its holder.
       */
      const held = early?.claimed ?? await this.#work.claimById({ ...claimInput, workItemId: workItemId! });
      if (held === null) return { kind: "NO_WORK" };
      if (held.runId === null) throw new TypedDomainError("WORK_ITEM_WITHOUT_RUN", held.workItemId);
      const setAside = await this.#work.setAsideWorkItem({
        runId: held.runId,
        workItemId: held.workItemId,
        reason: "SETTINGS_VERSION_UNSUPPORTED",
        readyOnly: false
      });
      // Ruling R42 (final fix wave S2): `setAside` tells the operator whether this copy set the debate aside (true) or
      // wrote nothing because the item was no longer its own or had already ended (false: left to its holder). Final fix
      // wave S14: the loader's code with an owner-typed detail only when that detail is plainly an id.
      console.warn(JSON.stringify({
        kind: "DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED",
        runId: held.runId,
        version: String(resolution.version),
        code: settingsJournalCode(resolution.code),
        setAside
      }));
      throw new TypedDomainError("SETTINGS_VERSION_UNSUPPORTED", "SETTINGS_VERSION_UNSUPPORTED");
    }
    // The claim-time gates, against this debate's own settings (side-by-side spec §13): before the claim on the Hatchet
    // path, so a refusal leaves the item READY; right after it on the `claimNext` path with a resolver (plan D2).
    const { compositionRow, judgementPolicy, servePolicy } = assertRunnerSettingsGates({
      settings,
      configuredMakerRefs: this.#configuredMakers.map((maker) => maker.providerRef)
    });
    const claimed = workItemId === undefined
      ? early?.claimed ?? await this.#work.claimNext(claimInput)
      : await this.#work.claimById({ ...claimInput, workItemId });
    if (claimed === null) return { kind: "NO_WORK" };
    if (claimed.runId === null) throw new TypedDomainError("WORK_ITEM_WITHOUT_RUN", claimed.workItemId);
    const claimedRunId = claimed.runId;
    /** 0254: the steps this debate's paths reach and which path each root argues, for a failure's step (failure-site.ts). */
    const failureSteps = runFailureSteps();
    /**
     * Final fix wave S12: with a version resolver, a run this copy now holds runs on its own stamped version or not at
     * all. A resolution of nothing (the peek found no run of this release, then the claim succeeded: a race) would run
     * the debate on the boot's settings, and in local mode no money seam would notice; refused here, right after the
     * claim and before the lane, the keep-alive or any call. The task's catch records it as the debate's failure.
     */
    if (settingsForVersion !== undefined && resolution === null) {
      throw new TypedDomainError("RUN_SETTINGS_VERSION_UNKNOWN", "RUN_SETTINGS_VERSION_UNKNOWN:UNRESOLVED");
    }
    /**
     * Side-by-side spec §13 (S6): the run's version, recorded right after the claim and before the keep-alive, the lane
     * or any call, so every money seam and (addition D17) every preview call finds this run's own version by its run
     * id. Kept for the life of the process; a second claim at a different value is refused (RUN_SETTINGS_VERSION_DRIFT).
     * V4 start step, Task 57o-fix2 (owner, 8 Nov: "we shouldn't wait or stop anything"): a claim wins over any mapping a
     * background lane set first (its own version or today's settings), with one content-free line; it never fails the debate.
     */
    if (resolution !== null) settings.runSettingsVersions?.set(claimedRunId, resolution.version);
    /**
     * Parallel AI calls (spec 2026-10-12 §3.2): this debate's lane of the runner's call scheduler, opened once the
     * debate is claimed and closed in the `finally` below, after the story: a call still waiting then is refused
     * (CALL_LANE_STOPPED) and never sent. Without a scheduler there is no lane and nothing is wrapped. Final fix wave S12:
     * opened BEFORE the keep-alive starts, so a lane refusal (CALL_LANE_LIMITS_INVALID) leaves no claim renewing forever.
     */
    const callScheduler = settings.callScheduler;
    // Side-by-side spec §13 (S4): the lane opens with this debate's own version's limits (absent: the scheduler's).
    const callLane = callScheduler === undefined ? undefined : callScheduler.openLane(claimedRunId, settings.callLaneLimits);
    /**
     * L4-F9 repair (owner ruling 2026-10-11): the claim covers ONE model call and
     * the debate makes many, so it is renewed while the debate runs, fenced on the
     * deadline last seen; a second dispatch then finds the item taken. The debate
     * stops at its next model call once the claim is another copy's, or once
     * Hatchet gives up on the task (run-keep-alive.ts).
     */
    let keepAlive: ReturnType<typeof startRunKeepAlive>;
    try {
      keepAlive = startRunKeepAlive({
        claimDeadline: claimed.claimDeadline,
        renewEveryMs: settings.claimMs / 3,
        renew: (heldUntil) => (settings.renewals ?? this.#work).renewClaim({ ...claimInput, workItemId: claimed.workItemId, heldUntil }),
        ...(task === undefined ? {} : { task }),
        // Side-by-side spec §4: once this release retires, the debate's next model call is refused (RUNNER_RETIRING).
        stopCalls: () => settings.retirement?.callsStopped() === true
      });
    } catch (error) {
      // Final fix wave S12: the lane opened above is closed when the keep-alive cannot start (the `finally` below is not
      // reached yet).
      callLane?.close();
      throw error;
    }
    /**
     * WHETHER THIS DEBATE'S CALLS RUN TOGETHER: only when its lane admits more than one call at a time (the register's
     * `callConcurrencyPolicy` row, set above one per debate). With the row absent — or no scheduler at all — the debate
     * runs today's engine call for call: the opening positions one after another, then today's review pass, and every judge panel asks its members one at a time (ruling R32). So hosted
     * and local behave byte for byte as today (global constraints), the same calls meet the same ceilings, and a stop
     * lands exactly where it lands today (ruling R2: the serial run's saved content is the reference).
     */
    const callsRunTogether = callLane !== undefined && callLane.callsAtOnce > 1;
    const callSubjects = settings.callSubjects;
    /**
     * Spec §2.3 (Task 12): told of every failed call of this debate's lane BEFORE its slot frees (`laneGateway`'s
     * `onFailed`); set only while the arguing runs together (`argueTogether`), never on today's serial engine.
     */
    let laneCallFailed: ((error: unknown) => void) | null = null;
    /** A one-company debate's watch for the companies missing at its Start, from this pickup to its end (`returningCompanies`). */
    let returning = null as ReturningCompanyWatch | null;
    /** A maker's gateway through this debate's lane; the gateway itself without a scheduler. */
    const throughCallLane = (providerRef: string, provider: ProviderGateway): ProviderGateway =>
      callScheduler === undefined || callLane === undefined ? provider : laneGateway({
        lane: callLane,
        scheduler: callScheduler,
        subject: callSubjects === undefined
          ? Object.freeze({ model: providerRef, vendor: "default", gate: null })
          : callSubjects.subjectOf(providerRef),
        provider,
        onFailed: (error) => { laneCallFailed?.(error); },
        ...(settings.callBeforeSlot === undefined ? {} : { beforeSlot: settings.callBeforeSlot })
      });
    try {
    return await runKeepAliveScope.run(keepAlive, async () => {
    /**
     * VERDICT STORY (spec §3, amended): what the settled debate hands its story.
     * The snapshot is built INSIDE the lease below, where the in-memory material
     * lives, and the story runs AFTER the lease is released, so an erasure is
     * never held up for the length of a story.
     */
    const afterSettle: {
      story:
        | { readonly kind: "SNAPSHOT"; readonly input: StoryWriteInput }
        | ({ readonly kind: "SNAPSHOT_FAILED" } & StorySnapshotFailure)
        | null;
      /** V4 start step, Task 54: a path debate's roots in force (b<n> → its root), read in the lease for its suggestions; null otherwise. */
      pathRoots: readonly Readonly<{ ref: string; rootNodeId: string }>[] | null;
    } = { story: null, pathRoots: null };
    /**
     * V4 start step, Task 54: the Haiku target's free token count near the 100K line (R22 decision 28, as the closing's: the counter the
     * runner's Haiku seat was composed with), for a path debate's answers so far, its main answer and its story's fit; none: the byte
     * guard alone.
     */
    const pathsTokenCount = settings.pathRewrite?.tokenCount;
    /** Reclaim resume: the replay book read inside the lease, closed when the lease ends (nothing replays after it). */
    let replayBookInLease: ReplayBook = EMPTY_REPLAY_BOOK;
    let executed: RunnerExecutionResult;
    /**
     * A DEBATE PAUSED AT THE MONTH WALL BUYS NO CALL TWICE. The calls it had already sent are paid for, so their answers are waited
     * for and recorded, still inside the debate's content lease and under its claim (renewed meanwhile): only then may another copy
     * take the debate, and it finds every one of them on record. A call still waiting for its turn is refused, unsent, by the
     * stopped lane.
     */
    const sentCallsLandAtAPause = <T>(argue: () => Promise<T>) => async (): Promise<T> => {
      try {
        return await argue();
      } catch (error) {
        if (isMonthPausedStop(error) && callLane !== undefined) {
          callLane.stop();
          await callsLanded(callLane.drained());
        }
        throw error;
      }
    };
    const callsLanded = async (landed: Promise<void>): Promise<void> => {
      if (await sentCallsLanded(landed)) return;
      console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "SENT_CALLS_NOT_SETTLED", workItemId: claimed.workItemId, waitedMs: SENT_CALLS_WAIT_MS }));
    };
    try {
    executed = await this.#memory.withDisclosureContentLease([claimedRunId], sentCallsLandAtAPause(async () => {
    const runnerAttemptId = randomUUID();
    let run: Awaited<ReturnType<RunRepository["readFrozenHead"]>>;
    try {
      run = await this.#runs.readFrozenHead(claimedRunId);
    } catch (error) {
      if (error instanceof TypedDomainError) throw error;
      throw new TypedDomainError(
        "RUN_FROZEN_HEAD_READ_FAILED",
        "The frozen run could not be read through its required content lease"
      );
    }
    // Side-by-side spec §13 (S6): never happens (`core.run` is insert-only, a hand-over moves a debate only while no copy holds
    // it), refused by name if it ever did: the version that owns the debate is the one its settings came from.
    const ownedVersion = resolution === null ? null : (await this.#work.peekRunSettingsVersion(claimed.workItemId))?.registerVersion ?? run.registerVersion;
    if (resolution !== null && ownedVersion !== resolution.version) {
      throw new TypedDomainError(
        "RUN_SETTINGS_VERSION_DRIFT",
        `RUN_SETTINGS_VERSION_DRIFT:${String(resolution.version)}:${String(ownedVersion)}`
      );
    }
    const preflightHaltedSites = new Map<string, {
      readonly outcome: "TIMED_OUT" | "FAILED";
      readonly ledgerEntryRef: string;
    }>();
    /**
     * A15d (controller carry 6) — a resumed pass's SPENT seat keys, by bare
     * site. A `<site>:seat:<slot>` key the preflight found at its allowance,
     * whose partner key holds fewer than `judge` attempts, is not a halt: the
     * member in that slot is ineligible for the site on this pass and its
     * partner answers instead (`spentSeatSlots`). A partner at `judge` or more
     * keeps today's halt or terminal (A16a carry 7). Should the site's seat
     * hold no such partner after all, the site halts exactly as today
     * (`spentSiteHalts`, the same record the preflight would have made).
     */
    const spentSeatSlots = new Map<string, SeatSlot>();
    const spentSiteHalts = new Map<string, {
      readonly outcome: "TIMED_OUT" | "FAILED";
      readonly ledgerEntryRef: string;
    }>();
    // Parallel AI calls (spec 2026-10-12 §2.3): one reservation book per run,
    // so sites failing together cannot pass the run's hold cap.
    const runHoldRecorder = settings.holdRecorder === undefined
      ? undefined
      : reservingHoldRecorder(settings.holdRecorder);
    /**
     * The turns of the main steps skipped for an error of ours (own-error-skip.ts), read once the arguing is over: a step that had
     * one skipped and none answered ends the debate as it always did.
     */
    const ownErrorSkips = createOwnErrorSkipBook();
    /** A turn skipped for an error of ours, by its halt record: what the chain that holds its plan position keeps for it. */
    const ownErrorSkipOf = new WeakMap<HaltedExpansionRecord, OwnErrorTurnSkip>();
    /** When the arguing runs as chains: how each plan position's reply turn, and each node's review turn, ended (`ownErrorWatch`). */
    const ownErrorReplyEnds = new Map<number, OwnErrorTurnRecord>();
    const ownErrorReviewEnds = new Map<number, OwnErrorTurnRecord>();
    /** The plan positions whose answered turn our code could not save and left out (`unsavedTurnLeftOut`), and replies dropped under them. */
    const leftOutPositions = new Set<number>();
    /** What covers a step for its early stop (set once the plan is known, below); null while a stop has ended the arguing. */
    let ownErrorCover: ((step: "EXPANSION" | "REVIEW") => OwnErrorStepCover | null) | null = null;
    /** An assigned site's attempts: both of its seat keys, counted off the ledger. */
    const seatSiteAttemptsOffLedger = async (siteKey: string): Promise<number> => {
      let total = 0;
      for (const seat of ["main", "runnerUp"] as const) {
        total += await this.#ledger.countModelAttempts({
          runId: run.runId,
          workItemId: claimed.workItemId,
          contractHash: settings.judgeContractHash,
          callSiteKey: seatCallSiteKey(siteKey, seat)
        });
      }
      return total;
    };
    const cooldownAttemptOnce = async <T>(input: {
      readonly callSiteKey: string;
      /** Parallel AI calls (§2.1): a reply's parent may be saved later (`LaterParentNode`); its records wait for it. */
      readonly parentNodeId: string | null | LaterParentNode;
      readonly plannedLegCount: number;
      readonly failureScope: "MAKER_POSITION" | "EXPANSION" | "REVIEW";
      readonly attempt: (maxAttempts: number) => Promise<T>;
      /**
       * A15: on an assigned run, the seat member this site calls first, or null
       * when the ledger left the site no member to call. Absent on the legacy
       * book, which keeps today's path byte for byte.
       */
      readonly seatMember?: SeatMember | null | undefined;
      /**
       * A16a fix round 1: the member the site's post-cooldown retry goes to,
       * asked between the sequences — the site's first member, or the other one
       * when a usage cap downed it (R4) — so carry 3 reads the key opposite the
       * member that ACTUALLY retries. Absent, `seatMember` is taken.
       */
      readonly retrySeatMember?: () => SeatMember | null;
      /** R22: a reply's or a cross-exchange's refused content halts the leg (`withCooldownRetry`), never the debate. */
      readonly haltsOnContentRefusal?: boolean;
      /** The site's AI is asked once: a failure halts the site at once, whatever it was (another AI is asked next). */
      readonly asksOnce?: boolean;
      /**
       * An error of ours in this AI's turn skips the AI for this step (own-error-skip.ts): the seat the turn was asked of, and
       * the member it asked last, for the team's alarm. Absent (root 0, a root the debate cannot do without), it travels as today.
       */
      readonly ownErrorSkip?: Readonly<{
        seat: RunSeat;
        asked: () => SeatMember | null;
        /** Told the skip once the team is alarmed: its error, its seat's place and its chain's rank (set by `cooldownAttempt`). */
        met?: (skip: OwnErrorTurnSkip) => void;
      }>;
    }): Promise<
      | { readonly kind: "AUTHORED"; readonly value: T }
      | { readonly kind: "HALTED"; readonly record: HaltedExpansionRecord }
    > => {
      // A15a (controller carry 4): holds, halts and their records name the SITE —
      // 0069's `core.progress_value_is_code_shaped` refuses a seat suffix on an
      // encrypted run, and the halt list is keyed by site. Callers already pass
      // the bare site; this keeps a marked key from ever reaching the record.
      const siteKey = seatBaseCallSiteKey(input.callSiteKey);
      const policy = settings.runDeathPolicy;
      if (policy === undefined) {
        return { kind: "AUTHORED", value: await input.attempt(settings.judgeBound.maxAttempts) };
      }
      const hold = runHoldRecorder;
      if (hold === undefined) {
        throw new TypedDomainError("RUN_HOLD_RECORDER_UNRESOLVED", "runDeathPolicy requires a production hold recorder");
      }
      // A parent saved later is named once it is saved: by every hold record (`laterParentHold`) and by the halt.
      const laterParent = typeof input.parentNodeId === "object" && input.parentNodeId !== null ? input.parentNodeId : null;
      const knownParentNodeId = laterParent === null ? input.parentNodeId as string | null : null;
      /**
       * A16a (controller ruling on concern 2): an assigned site's TRUE attempts —
       * both of its seat keys, off the ledger — for its hold and halt records. A
       * seat that switched to its backup spent on two keys; the legacy book has
       * one bare key and keeps today's arithmetic byte for byte.
       */
      const siteAttemptsSpent = input.seatMember === undefined ? undefined : () => seatSiteAttemptsOffLedger(siteKey);
      const preflight = preflightHaltedSites.get(siteKey)
        ?? (input.seatMember === null ? spentSiteHalts.get(siteKey) : undefined);
      if (preflight !== undefined) {
        const preflightParentNodeId = laterParent === null ? knownParentNodeId : await laterParent.saved;
        const record = Object.freeze({
          callSiteKey: siteKey,
          parentNodeId: preflightParentNodeId,
          plannedLegCount: input.plannedLegCount,
          terminalTransportOutcome: preflight.outcome,
          lastLedgerEntryRef: preflight.ledgerEntryRef
        });
        await hold.record({
          kind: "ledger.could_not_do",
          state: input.failureScope === "EXPANSION"
            ? "EXPANSION_HALTED"
            : input.failureScope === "REVIEW" ? "REVIEW_HALTED" : "MAKER_POSITION_HALTED",
          runId: run.runId,
          callSiteKey: siteKey,
          parentNodeId: preflightParentNodeId,
          holdMs: policy.cooldownMs,
          holdUntil: null,
          attemptsSpent: siteAttemptsSpent === undefined
            ? settings.judgeBound.maxAttempts + policy.finalRetryAttempts
            : await siteAttemptsSpent(),
          transportOutcome: preflight.outcome,
          plannedLegCount: input.plannedLegCount
        });
        return { kind: "HALTED", record };
      }
      const seatMember = input.seatMember;
      const retried = withCooldownRetry({
        runId: run.runId,
        callSiteKey: siteKey,
        parentNodeId: knownParentNodeId,
        plannedLegCount: input.plannedLegCount,
        baseMaxAttempts: settings.judgeBound.maxAttempts,
        failureScope: input.failureScope,
        policy,
        hold: laterParent === null ? hold : laterParentHold(hold, laterParent),
        attempt: input.attempt,
        ...(input.haltsOnContentRefusal === true ? { haltsOnContentRefusal: true } : {}),
        // An error of ours in this AI's turn: the turn is skipped as an AI that could not answer, the team alarmed once, and
        // the skip kept for the step's end (`ownErrorSkips`).
        ...(input.ownErrorSkip === undefined ? {} : {
          skipsOnOwnError: (error: unknown): boolean => {
            if (!ownErrorSkipsOneAi(error)) return false;
            const skip = input.ownErrorSkip!;
            alarmOwnErrorSkip(error, {
              runId: run.runId, step: input.failureScope, callSiteKey: siteKey,
              providerRef: skip.asked()?.providerRef ?? null, role: skip.seat.role, seatIndex: skip.seat.pinnedSeatIndex
            });
            skip.met?.(Object.freeze({ error, seat: seatPlaceOf(skip.seat), rank: Object.freeze([...(chainStageScope.getStore()?.rank ?? [])]) }));
            return true;
          }
        }),
        ...(siteAttemptsSpent === undefined ? {} : { siteAttemptsSpent }),
        // The legacy book's one bare key, counted off the ledger, for the halt of a turn skipped for an error of ours.
        ...(input.ownErrorSkip === undefined || siteAttemptsSpent !== undefined ? {} : {
          ownErrorAttemptsSpent: () => this.#ledger.countModelAttempts({
            runId: run.runId, workItemId: claimed.workItemId, contractHash: settings.judgeContractHash, callSiteKey: siteKey
          })
        }),
        // Run resilience (spec 2026-10-12, ruling R-a): on the preview a busy member, an unavailable gate or a member
        // that already sits out halts the site at once — no ten-minute hold for a model that will not be asked again.
        // Finding 4 (review, 2026-10-12): the book judges it — a failure of the kind AND of a member that sat out through
        // its own gateway — so a busy failure the book never saw keeps the hold. `sitOut` is built at claim, below,
        // before any site is attempted; R-d: the gate's own unbilled refusals never sit a member out, so they hold.
        // A review that could not be delivered is not tried again: `own-company-checks.ts` or `checks-spare-gates.ts` decided what may be sent.
        ...(input.asksOnce === true ? { haltsAtOnce: () => true }
          : (ownChecks !== null || settings.checksSpareTheirGates === true) && input.failureScope === "REVIEW"
            ? { haltsAtOnce: (error: ProviderCallFailedError) => checkNotDelivered(error) || sitOut?.haltsAtOnce(error) === true }
            : sitOut === null ? {} : { haltsAtOnce: sitOut.haltsAtOnce }),
        // A15d (controller carry 3, the ruling's preferred option): the site's
        // ONE final retry. A seat key past the sequence bound has spent it, so
        // the member answering here gets none when its partner's key has.
        // A16a: the post-cooldown retry never switches, and it goes to the
        // member that ran the site's first sequence — or, when a usage cap downed
        // that member, to the other one (fix round 1). `retrySeatMember`, asked
        // now, names it, so this reads exactly the key opposite the member that
        // retries; a backup that answered inside the first sequence left the
        // site done.
        ...(seatMember === undefined || seatMember === null ? {} : {
          finalRetryPermitted: async () => {
            const retrying = input.retrySeatMember?.() ?? seatMember;
            return await this.#ledger.countModelAttempts({
              runId: run.runId,
              workItemId: claimed.workItemId,
              contractHash: settings.judgeContractHash,
              callSiteKey: seatCallSiteKey(siteKey, retrying.pinnedAs === "MAIN" ? "runnerUp" : "main")
            }) <= settings.judgeBound.maxAttempts;
          }
        })
      });
      if (laterParent === null) return retried;
      const outcome = await retried;
      return outcome.kind === "HALTED"
        ? { kind: "HALTED", record: Object.freeze({ ...outcome.record, parentNodeId: await laterParent.saved }) }
        : outcome;
    };
    /**
     * Each turn of a main step, through `cooldownAttemptOnce`, kept in the skip book (own-error-skip.ts) IN THE SERIAL ORDER, so the
     * step's stop is decided the same way however the calls finished, and the same on every copy that replays them:
     *  - one call at a time (today's engine, `chainsRun` false), the turns end in that order: each is kept as it ends, and after a
     *    skip the step's early stop is asked; met, it is thrown as the step's first error and the serial loop simply ends;
     *  - when the arguing runs as chains, a turn only says how it ended (`ownErrorSkipOf` keeps a skip by its halt record); the
     *    chain that holds its plan position keeps it for that position, and `ownErrorWatch` reads the positions in plan order.
     */
    const cooldownAttempt = async <T>(input: Parameters<typeof cooldownAttemptOnce<T>>[0]): ReturnType<typeof cooldownAttemptOnce<T>> => {
      const skipped: { value: OwnErrorTurnSkip | null } = { value: null };
      let outcome: Awaited<ReturnType<typeof cooldownAttemptOnce<T>>>;
      try {
        outcome = await cooldownAttemptOnce(input.ownErrorSkip === undefined ? input
          : { ...input, ownErrorSkip: Object.freeze({ ...input.ownErrorSkip, met: (skip: OwnErrorTurnSkip) => { skipped.value = skip; } }) });
      } catch (error) {
        if (!chainsRun && !ownErrorSkips.isStop(error)) ownErrorSkips.ended(input.failureScope, "OTHER");
        throw error;
      }
      const skip = skipped.value;
      if (outcome.kind === "HALTED" && outcome.record.haltedBy === "OWN_ERROR" && skip !== null) {
        ownErrorSkipOf.set(outcome.record, skip);
        await afterTurnSkipped(input.failureScope, seatBaseCallSiteKey(input.callSiteKey), skip.error);
      }
      if (chainsRun) return outcome;
      if (outcome.kind === "AUTHORED") ownErrorSkips.ended(input.failureScope, "ANSWERED");
      else if (skip === null || outcome.record.haltedBy !== "OWN_ERROR") ownErrorSkips.ended(input.failureScope, "OTHER");
      else {
        ownErrorSkips.note(input.failureScope, skip.rank, skip.error, skip.seat);
        if (input.failureScope !== "MAKER_POSITION") {
          const cover = ownErrorCover?.(input.failureScope) ?? null;
          const stop = cover === null ? null : ownErrorSkips.stopEarly(input.failureScope, cover);
          if (stop !== null) throw stop.error;
        }
      }
      return outcome;
    };
    /**
     * How a turn that ran as a chain ended, for the skip book: answered (`AUTHORED`), skipped for an error of ours (its halt record
     * kept in `ownErrorSkipOf`), or ended another way (a vendor's halt, a refused reply, a review given up or handed on).
     */
    const ownErrorTurnEndOf = (ended: Readonly<{ kind: "AUTHORED" } | { kind: "HALTED"; record: HaltedExpansionRecord }>): OwnErrorTurnRecord =>
      ended.kind === "AUTHORED" ? Object.freeze({ kind: "ANSWERED" as const })
        : (() => {
          const skip = ownErrorSkipOf.get(ended.record);
          return skip === undefined ? Object.freeze({ kind: "OTHER" as const }) : Object.freeze({ kind: "SKIPPED" as const, ...skip });
        })();
    /**
     * A turn our fault skipped or left out is the site's (own-error-skip.ts, "Who carries the call"): every attempt of the turn is waived,
     * once each. A waiver that could not be written raises its alarm and never fails the debate.
     */
    const waiveTurn = async (siteKey: string): Promise<void> => {
      try {
        await waiveTurnCalls(this.pool, run.runId, claimed.workItemId, siteKey);
      } catch (error) {
        callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", { runId: run.runId, subjectItemId: claimed.workItemId, callSiteKey: siteKey }, error);
      }
    };
    /** As `waiveTurn`, for one call of the main answer (its own subject): an earlier turn of the end game that nobody could write. */
    const waiveMainAnswerCall = async (siteKey: string): Promise<void> => {
      try {
        await waiveTurnCalls(this.pool, run.runId, PATHS_MAIN_ANSWER_SUBJECT, siteKey);
      } catch (error) {
        callWaiverAlarm("CALL_WAIVER_NOT_WRITTEN", { runId: run.runId, subjectItemId: PATHS_MAIN_ANSWER_SUBJECT, callSiteKey: siteKey }, error);
      }
    };
    /** The skipped turn's row on the team's list (core.run_turn_skip), once per turn; a row that could not be written leaves one line. */
    const recordTurnSkip = async (step: OwnErrorSkipStep, cause: "IN_TURN" | "NOT_SAVED", siteKey: string, error: unknown): Promise<void> => {
      const code = runnerFailureCodeOf(error);
      try {
        await new PostgresRunFailureRepository(this.pool).recordTurnSkip({ runId: run.runId, workItemId: claimed.workItemId, step, cause, code,
          pathRef: failureSteps.at(siteKey).pathRef, callSiteKey: siteKey, place: failurePlaceOf(error) });
      } catch (writeError) {
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUN_FAILURE", event: "TURN_SKIP_ROW_NOT_WRITTEN", runId: run.runId,
          workItemId: claimed.workItemId, callSiteKey: siteKey, code, state: logCodeOf(writeError) }));
      }
    };
    /** After a turn skipped for an error of ours inside it: the site carries what it bought, and the team's list gets its row. */
    const afterTurnSkipped = async (step: OwnErrorSkipStep, siteKey: string, error: unknown): Promise<void> => {
      await waiveTurn(siteKey);
      await recordTurnSkip(step, "IN_TURN", siteKey, error);
    };
    /**
     * AN ANSWERED TURN WHOSE SAVE FAILED (own-error-skip.ts, "An answer our code cannot save"). The failure is marked with the turn's
     * call-site key, so a debate that stops on it names the turn. A cause that repeats (`saveFailureSkipsOneTurn`) leaves the turn out as a
     * turn skipped for an error of ours is: a point its graph write already minted is set aside, the halt record is written
     * (`ledger.could_not_do`, FAILED, `haltedBy` OWN_ERROR), the team is alarmed and gets its row, the turn's paid calls are the site's,
     * and the step's book is told (one call at a time: the turn counted as answered is taken back, then noted as skipped, and the step's
     * early stop is asked and thrown when met; as chains: the turn's end at its plan position becomes a skip, read by `ownErrorWatch`).
     * Returns its halt record; null when the failure must travel as before (a passing cause, or a run with no run-death policy).
     */
    const unsavedTurnLeftOut = async (input: Readonly<{
      error: unknown; step: OwnErrorSkipStep; callSiteKey: string; parentNodeId: string | null; plannedLegCount: number; seat: RunSeat;
      member: SeatMember | null; rank: readonly number[]; mintedNodeId: string | null; ends: Map<number, OwnErrorTurnRecord> | null; position: number;
    }>): Promise<HaltedExpansionRecord | null> => {
      const siteKey = seatBaseCallSiteKey(input.callSiteKey);
      markFailureCall(input.error, siteKey);
      const policy = settings.runDeathPolicy;
      const hold = runHoldRecorder;
      if (policy === undefined || hold === undefined || !saveFailureSkipsOneTurn(input.error)) return null;
      if (input.mintedNodeId !== null) await this.#graph.retireNode(run.runId, input.mintedNodeId, retireClaim());
      const attemptsSpent = seatBook.assigned ? await seatSiteAttemptsOffLedger(siteKey) : await this.#ledger.countModelAttempts({
        runId: run.runId, workItemId: claimed.workItemId, contractHash: settings.judgeContractHash, callSiteKey: siteKey });
      const record: HaltedExpansionRecord = Object.freeze({
        callSiteKey: siteKey, parentNodeId: input.parentNodeId, plannedLegCount: input.plannedLegCount, terminalTransportOutcome: "FAILED" as const,
        lastLedgerEntryRef: OWN_ERROR_LEDGER_ENTRY_REF, haltedBy: "OWN_ERROR" as const
      });
      await hold.record({
        kind: "ledger.could_not_do",
        state: input.step === "EXPANSION" ? "EXPANSION_HALTED" : input.step === "REVIEW" ? "REVIEW_HALTED" : "MAKER_POSITION_HALTED",
        runId: run.runId, callSiteKey: siteKey, parentNodeId: input.parentNodeId, holdMs: policy.cooldownMs, holdUntil: null, attemptsSpent,
        transportOutcome: "FAILED", plannedLegCount: input.plannedLegCount
      });
      const code = runnerFailureCodeOf(input.error);
      alarmOwnErrorSkip(input.error, { runId: run.runId, step: input.step, callSiteKey: siteKey, providerRef: input.member?.providerRef ?? null,
        role: input.seat.role, seatIndex: input.seat.pinnedSeatIndex, code, saved: false });
      await recordTurnSkip(input.step, "NOT_SAVED", siteKey, input.error);
      await waiveTurn(siteKey);
      // A review left out leaves its point standing (unreviewed); any other turn's point is no point of the debate.
      if (input.step !== "REVIEW") leftOutPositions.add(input.position);
      const skip: OwnErrorTurnSkip = Object.freeze({ error: input.error, seat: seatPlaceOf(input.seat), rank: Object.freeze([...input.rank]) });
      ownErrorSkipOf.set(record, skip);
      // As chains, the turn's end at its plan position becomes a skip (read by `ownErrorWatch`); one call at a time, the book is told here.
      // The serial review pass (position -1) runs only one call at a time (`reviewPendingAuthoredNodes` is called only where chains are
      // off), so a position is always known when chains run.
      if (input.position >= 0) input.ends?.set(input.position, Object.freeze({ kind: "SKIPPED" as const, ...skip }));
      if (!chainsRun) {
        ownErrorSkips.unanswered(input.step);
        ownErrorSkips.note(input.step, skip.rank, skip.error, skip.seat);
        const cover = input.step === "MAKER_POSITION" ? null : ownErrorCover?.(input.step) ?? null;
        const stop = cover === null || input.step === "MAKER_POSITION" ? null : ownErrorSkips.stopEarly(input.step, cover);
        if (stop !== null) throw stop.error;
      }
      return record;
    };
    /** The chain's place in the serial order now (empty in the serial engine's own loops), for a turn left out at its save. */
    const rankNow = (): readonly number[] => Object.freeze([...(chainStageScope.getStore()?.rank ?? [])]);
    let envelopeBasis: ReturnType<typeof parseCostEnvelopeBasis>;
    try {
      envelopeBasis = parseCostEnvelopeBasis(run.envelopeBasis);
    } catch {
      /**
       * A receipt that says one company (its raw `one_company` member) and that this release cannot read is set aside before any
       * probe or call, as a version this release cannot run is (ONE_COMPANY_NOT_SUPPORTED, the task's catch): none of the person's
       * quota is used and Continue moves it where a release that reads it is current. It never ends as a stop on our side.
       */
      if (receiptIsOneCompany(run.envelopeBasis)) {
        throw new TypedDomainError("ONE_COMPANY_NOT_SUPPORTED", "This run's one-company receipt does not satisfy this runner's contract");
      }
      throw new TypedDomainError(
        "RUN_ENVELOPE_BASIS_INVALID",
        "The frozen run cost envelope does not satisfy the sealed runner contract"
      );
    }
    /**
     * Debate shape (spec 2026-10-12 §3): the sizes this run was admitted with (P2a: its receipt's `shape`), or null —
     * today's run, byte for byte. A shaped run needs the runner's shape settings (the sealed map hash) and a call
     * scheduler (its chains run through the lane; with no concurrency row the lane holds one call at a time).
     */
    /**
     * V4 start step, Task 53 (spec 2026-11-03 §4.3): a path debate's frozen sizes (shape receipt v2, `DR-185-shape-v2`), or null — every
     * other run, byte for byte. Its sizes are read as a shape (`shapeViewOfV2`), so the shape's language lock, settings, seats and chains
     * hold for it as for a v1 shape. Its final-writer terms are told to the call policy here, at the claim, before any call (Review
     * Focus 2): a v2 run's plan, Free or paid; any other run none.
     */
    const shapeV2: DebateShapeV2Input | null = envelopeBasis.shapeV2 ?? null;
    /**
     * A path debate admitted on the AIs of one company, the person told so before Start (its receipt's `one_company` member, the only
     * record of that fact; the parse above accepts it on a path debate with no grader only). It never changes, so a resumed or a
     * continued pass reads the same answer. Every one-company rule below keys on this value, never on a count of the companies left:
     * that company's AIs sit in every seat (another of its models where the panel holds one, else the same one); each point is reviewed
     * once, by the first of an ordered list of AIs that can answer (`oneCompanyCheckers`), and no AI grades it with numbers or
     * investigates it; the final answers are written within the company and checked through the same kind of list; and nothing only the
     * company's own AIs checked is ever "Sure", nor the label "Clear answer". False on every other run: today's rules, every one.
     */
    const oneCompany = receiptIsOneCompany(run.envelopeBasis);
    settings.runFinalWriterTerms?.set(run.runId, shapeV2 === null ? null : Object.freeze({ plan: shapeV2.plan === "free" ? "free" as const : "paid" as const }));
    const shapeShape = envelopeBasis.shape ?? (shapeV2 === null ? null : shapeViewOfV2(shapeV2));
    /**
     * Length guidance (spec 2026-10-15 §3.1): the numbers this run was admitted with (its receipt's `length`), or null —
     * today's prompts and bounds, byte for byte. The runner never reads the register row: a register change never
     * reaches a running or re-claimed debate.
     */
    const lengthGuidance = envelopeBasis.length ?? null;
    /**
     * Ruling "PF-C5 root-0 bound" (a): root 0's map material bound, the runaway limits with the receipt's `length` (L19,
     * no trims), today's limits without. Root 0's kept room reads this one value (Task 14 review 6); every root's framing
     * reads the engine's bound below.
     */
    const rootMaterialChars = rootZeroMapMaterialCharsFor(mapLimitsFor(lengthGuidance !== null));
    /**
     * Engine redesign (R1d; INTERFACE §1.5, §3.3): the engine this run was admitted with, read ONLY from its receipt
     * (`envelope_basis.engine`), never from the register row. A receipt without the member is a debate graded the older
     * way, which this release no longer runs: it is set aside before any call, as a version this release cannot run is
     * (ENGINE_ONE_RETIRED, below), before any other claim-time refusal of its receipt (a shape this runner has no
     * settings for included), so such a debate is always set aside. From here on `engine` is the receipt's engine
     * settings. The seal its calls carry is the runner's own engine settings, which every runner holds.
     */
    const engine = engineOfRun(envelopeBasis);
    if (engine.engine !== 2) throw new TypedDomainError("ENGINE_ONE_RETIRED", "This run's receipt has no engine member");
    if (envelopeBasis.shape !== undefined && envelopeBasis.shape !== null && (settings.debateShape == null || callScheduler === undefined)) {
      throw new TypedDomainError("DEBATE_SHAPE_RUNNER_UNCONFIGURED",
        "This run was admitted with the debate shape, and this runner has no sealed map contracts or no call scheduler");
    }
    /** The one engine seal of this run's calls (the map's, the web step's, the roots', the investigations', the judges'). */
    const engineSeal = settings.engine.engineContractHash;
    /**
     * V4 start step, Task 53: a path debate needs the shape settings (the sealed map hash its start steps and gap round carry), a call
     * scheduler and the stores of its paths and their roots; without any of them it is refused before any call.
     */
    if (shapeV2 !== null && (settings.debateShape == null || callScheduler === undefined
      || settings.startPaths === undefined || settings.pathResults === undefined)) {
      throw new TypedDomainError(PATHS_RUN_CODES.unconfigured,
        "This run was admitted as a path debate, and this runner lacks its shape settings, a call scheduler, engine 2 or its path stores");
    }
    /**
     * Engine redesign R3 (Ruling PF-R35.4 (a), pre-flight PF-R35.5): the root-0 material bound, computed ONCE, as
     * LG-C's `rootMaterialChars` is: root 0's kept room and every root's framing in `rootLegOf` read this one value. Null
     * without the shape (LG-C's value stands).
     */
    const rootEngineMaterialChars = shapeShape !== null
      ? rootZeroEngineMaterialCharsFor(mapLimitsFor(lengthGuidance !== null)) : null;
    const shapeSettings = shapeShape === null ? null : debateShapeSettingsOf(run.depthParams);
    const expansionDepth = resolveExpansionDepth(run.depthParams);
    /**
     * Model scorecard A15 (spec §2.7) — the role assignment the picker pinned at
     * ask admission, or null. Null is today's run exactly: the legacy seat book
     * below seats every claim-eligible debater in every role and keeps the
     * sealed synthesis refs. A pinned assignment that cannot seat a debate is a
     * TERMINAL refusal, like the other claim-time refusals: only a new ask can
     * repair it.
     */
    const pinnedRoleAssignment = await readRunRoleAssignment(this.pool, run.runId);
    let roleAssignment: RoleAssignment | null = null;
    if (pinnedRoleAssignment !== null) {
      const parsedAssignment = RoleAssignmentSchema.safeParse(pinnedRoleAssignment.assignment);
      const seatProblem = parsedAssignment.success
        ? roleAssignmentSeatProblem(parsedAssignment.data)
        : "the pinned assignment does not parse";
      if (!parsedAssignment.success || seatProblem !== null) {
        await this.#work.recordTerminalFailure({
          runId: run.runId,
          workItemId: claimed.workItemId,
          reason: "RUN_ROLE_ASSIGNMENT_INVALID"
        });
        throw new TypedDomainError(
          "RUN_ROLE_ASSIGNMENT_INVALID",
          `The run's pinned role assignment cannot seat a debate: ${seatProblem ?? "unparseable"}`
        );
      }
      // A14: the frozen ceiling provisions `panel_size` maker positions. More
      // debaters would author nodes the envelope never counted.
      if (parsedAssignment.data.roles.POSITION.length > envelopeBasis.panelSize) {
        throw new TypedDomainError(
          "RUN_ENVELOPE_BASIS_INVALID",
          `The frozen envelope provisions ${String(envelopeBasis.panelSize)} maker positions and the pinned assignment seats ${String(parsedAssignment.data.roles.POSITION.length)}`
        );
      }
      roleAssignment = parsedAssignment.data;
    }
    /**
     * Role rotation (spec 2026-10-11 Part 6): the four roles admission picked, pinned beside the run.
     * A rotated run swaps the two sealed answer-role refs for the pinned ones for THIS run only (the
     * per-run `synthesisRolePolicy` below) and hands its story the pinned pair; the legacy seat book and
     * every other path stay as they are. Admission picks only among the debate's own frozen panel, and a
     * run never carries both pins (admission pins a rotation only where no scorecard assignment is
     * pinned), so a pin that breaks either rule, or that does not read, is a TERMINAL refusal before any
     * probe or call, like RUN_ROLE_ASSIGNMENT_INVALID. A database failure is not a TypeError and keeps
     * today's (non-terminal) path.
     */
    let rotationPin: RunRoleRotationRecord | null;
    try {
      rotationPin = await readRunRoleRotation(this.pool, run.runId);
      if (rotationPin !== null && roleAssignment !== null) throw new TypeError("BOTH_PINS");
      if (rotationPin !== null) {
        const panelRefs = new Set(run.discoveredPanel.map((member) => member.provider_ref));
        const pinned = [rotationPin.answerWriter, rotationPin.answerChecker, rotationPin.storyteller, rotationPin.storyChecker];
        if (!pinned.every((role) => panelRefs.has(role.providerRef))) throw new TypeError("PIN_OFF_PANEL");
      }
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      await this.#work.recordTerminalFailure({ runId: run.runId, workItemId: claimed.workItemId, reason: "RUN_ROLE_ROTATION_INVALID" });
      throw new TypedDomainError("RUN_ROLE_ROTATION_INVALID", "The run's pinned role rotation cannot seat a debate");
    }
    /**
     * Reclaim resume (spec 2026-10-14-reclaim-resume-design.md; owner ruling 2026-10-14) — what earlier copies of this
     * run left: every model call they got answered for this work item, REPLAYED from the record by each member's
     * gateway (`replayingGateway`, under every other wrapper) instead of bought again, and every node they saved, set
     * aside (stale) before anything is argued, so this copy argues and reads back its own work only, as a first claim
     * does. Empty on a first claim: nothing is wrapped and nothing is set aside.
     */
    // The calls an earlier copy left on their way (it met its time limit, or lost its claim) are answered first, so the record is whole.
    if (callLane !== undefined) await callsLanded(callLane.earlierDrained());
    const replayBook = await readReplayBook(this.pool, run.runId, claimed.workItemId);
    replayBookInLease = replayBook;
    /**
     * A path debate's main answer has its own subject, so its own record (`PATHS_MAIN_ANSWER_SUBJECT`), read once when first
     * needed: by a stand-in chosen at pickup (who already answered there keeps the role) and by the main answer itself.
     */
    let mainAnswerBookRead: Promise<ReplayBook> | null = null;
    const mainAnswerBookOnce = (): Promise<ReplayBook> => mainAnswerBookRead ??= readReplayBook(this.pool, run.runId, PATHS_MAIN_ANSWER_SUBJECT);
    // Refused-repair salvage (2026-10-16): A1 and B exist only on a run whose structure-repair route is wired (main.ts sets
    // `structureRepairCeiling` only then), so only such a run replays the calls they answered (`replayingGateway`).
    const structureReplay = (settings.structureRepairCeiling ?? null) !== null;
    /** Setting nodes aside changes rows another copy saved, so it is fenced on THIS copy's claim (RUNNER_CLAIM_LOST). */
    const retireClaim = () => Object.freeze({
      workItemId: claimed.workItemId, workerId: settings.workerId,
      heldUntil: keepAlive.heldUntil(), claimMs: settings.claimMs
    });
    // V4 start step, Task 57f (the owner's 7 Nov answers: "Only if we can't re-use, then we need to pay for this ourselves"): a call an earlier
    // copy paid for that this copy must buy again (no answer, or one that no longer answers it) is the site's: its earlier charge is waived.
    const waiveCalls = (runId: string, attemptIds: readonly string[]) => waiveRedoneCalls(this.pool, runId, attemptIds).then(() => undefined);
    // A web reader's call made again only because our passage sweep took its saved reply (a debate that failed before 0253's hold, or
    // after its 30 days): this copy's attempts at it are the site's, and the earlier answer stays the person's one purchase.
    const waiveMadeAgain = (runId: string, subjectItemId: string, callSiteKey: string, held: readonly string[]) =>
      waiveCallsMadeAgain(this.pool, runId, subjectItemId, callSiteKey, held).then(() => undefined);
    const replayedMaker = <T extends ConfiguredSeatMaker>(maker: T): T => {
      if (replayBook.pending === 0 && (replayBook.redoCredits ?? 0) === 0) return maker;
      const provider = replayingGateway(replayBook, maker.provider, () => keepAlive.assertMayCall(), structureReplay, waiveCalls, waiveMadeAgain);
      return Object.freeze({ ...maker, provider, judge: new Judge(provider) });
    };
    /**
     * A one-company debate's checks by its own AIs (`oneCompanyOwnChecks`), and whose words each checks: a point's writer by the review's
     * call site, set before the review is asked, the final answers' writer once the final seats are known, and for an attack on a composed
     * answer who really wrote it, a backup writer too. Null on every other run.
     */
    const reviewedWriters = new Map<string, string>();
    /** The points' reviews, by call site, that everybody was passed over for and that are offered to them once more. */
    const offeredForTheLastTime = new Set<string>();
    let finalWriterRef: string | null = null;
    let attackedWriterRef: string | null = null;
    const ownChecks = !oneCompany || settings.oneCompanyOwnChecks === undefined ? null : settings.oneCompanyOwnChecks.ofDebate((request) => {
      const pointWriter = reviewedWriters.get(seatBaseCallSiteKey(request.callSiteKey));
      if (pointWriter !== undefined) {
        return { writerRef: pointWriter, writerIsLast: false, ...(offeredForTheLastTime.has(seatBaseCallSiteKey(request.callSiteKey)) ? { lastOffer: true as const } : {}) };
      }
      // An attack is no list's last step: its writer's model is the last one left only when no other of the company can be asked.
      if (attackedWriterRef !== null && request.callSiteKey.startsWith(END_GAME_ATTACK_PREFIX)) return { writerRef: attackedWriterRef, writerIsLast: false };
      return finalWriterRef !== null && /^(?:PATH_OUTCOME:CHECKER|POST_COMPOSE_R9:EVALUATOR|STORY:CHECKER):/u.test(request.callSiteKey)
        ? { writerRef: finalWriterRef, writerIsLast: true } : null;
    }, () => mayStillBeAsked(this.pool, run.runId));
    /** One small call of the pickup, for a debate that is still there: once its person deleted it no AI is asked, and the pickup ends. */
    const askedAtPickup = async <T>(providerRef: string, ask: (stays: () => Promise<boolean>) => Promise<T>): Promise<T> => {
      const stays = (): Promise<boolean> => mayStillBeAsked(this.pool, run.runId);
      await debateStillThere(stays, providerRef);
      const seen = await ask(stays);
      // Deleted while this AI was asked: the next one is not. An answer that came stands when this cannot be read.
      await debateStillThere(() => stays().catch(() => true), providerRef);
      return seen;
    };
    const debateGone = (error: unknown): boolean => error instanceof TypedDomainError && error.code === DEBATE_DELETED;
    const ownPanelRefs = new Set(ownChecks === null ? [] : run.discoveredPanel.map((member) => member.provider_ref));
    /**
     * The points whose check was still waiting for its place with one of the company's own AIs when another company's could be asked: it is
     * not sent, and the point is offered again, to the first on the list of that moment (`callReview`). Once for each point, so one is
     * never passed to and fro; a check that has left stays with the AI it was sent to.
     */
    const offeredToReturned = new Set<string>();
    const reviewsSent = new Set<string>();
    const guardedMaker = <T extends ConfiguredSeatMaker>(maker: T): T => {
      if (ownChecks === null || !ownPanelRefs.has(maker.providerRef)) return maker;
      const guarded = ownChecks.guarded(maker.providerRef, leavesWhileTheDebateRuns(maker.provider, () => keepAlive.assertMayCall()));
      const provider: ProviderGateway = Object.freeze({
        call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
          const site = seatBaseCallSiteKey(request.callSiteKey);
          if (reviewedWriters.has(site) && !reviewsSent.has(site)) {
            if (!offeredToReturned.has(site) && otherCompaniesNow().length > 0) {
              offeredToReturned.add(site);
              throw checkNotSent(maker.providerRef, "an AI of another company can be asked");
            }
            reviewsSent.add(site);
          }
          return guarded.call(request);
        }
      });
      return Object.freeze({ ...maker, provider, judge: new Judge(provider) });
    };
    const configuredByProviderRef = new Map(this.#configuredMakers.map((maker) => [maker.providerRef, replayedMaker(guardedMaker(maker))] as const));
    const absentAtClaim: Array<{ readonly member: DiscoveredPanelMember; readonly failureCode: string }> = [];
    const configuredMakers: Array<{
      readonly judge: Judge;
      readonly provider: ProviderGateway;
      readonly providerRef: string;
      readonly maker: string;
    }> = [];
    const debateStays = (): Promise<boolean> => mayStillBeAsked(this.pool, run.runId);
    const panelChecks = settings.pickupChecks === undefined ? null : await settings.pickupChecks.panel(
      run.discoveredPanel.map((member) => member.provider_ref).filter((ref) => configuredByProviderRef.has(ref)), debateStays);
    // Deleted while its AIs were asked: the pickup ends. Answers that came stand when this cannot be read.
    if (panelChecks !== null) await debateStillThere(() => debateStays().catch(() => true), run.discoveredPanel.map((member) => member.provider_ref).join(","));
    for (const member of run.discoveredPanel) {
      const configured = configuredByProviderRef.get(member.provider_ref);
      let notAsked = false;
      let state: "HEALTHY" | "ABSENT" = configured === undefined ? "ABSENT" : "HEALTHY";
      let modelId: string | null = configured === undefined ? null : member.model_id;
      let failureCode: string | null = configured === undefined ? unresolvedAtPickup(member.model_id) : null;
      if (configured !== undefined && settings.claimTimeProbe !== undefined) {
        try {
          const panelCheck = panelChecks?.get(member.provider_ref);
          const probe = panelCheck ?? await askedAtPickup(member.provider_ref, (there) => settings.claimTimeProbe!(member, there));
          notAsked = panelCheck?.notAsked === true;
          state = probe.state;
          modelId = probe.modelId;
          failureCode = probe.failureCode;
          // The pinned model under a stamped name keeps its seat; any other model does not (`sameModelAsPinned`, the gateway's rule).
          if (state === "HEALTHY" && !sameModelAsPinned(modelId, member.model_id)) {
            state = "ABSENT";
            modelId = null;
            failureCode = "CLAIM_MODEL_IDENTITY_CHANGED";
          }
        } catch (error) {
          if (debateGone(error)) throw error;
          state = "ABSENT";
          modelId = null;
          failureCode = error instanceof TypedDomainError ? error.code : "CLAIM_PROVIDER_PROBE_FAILED";
        }
      }
      if (state === "ABSENT") {
        const resolvedFailureCode = failureCode ?? "CLAIM_PROVIDER_ABSENT";
        // An AI that was not asked is out of this debate, and its last check stays what it was.
        if (!notAsked) {
          await this.#providerProbes.record({
            probeEvidenceRef: randomUUID(),
            providerRef: member.provider_ref,
            maker: member.maker,
            state: "ABSENT",
            modelId: null,
            failureCode: resolvedFailureCode,
            probedAt: new Date()
          });
        }
        absentAtClaim.push(Object.freeze({ member, failureCode: resolvedFailureCode }));
        continue;
      }
      if (settings.claimTimeProbe !== undefined) {
        await this.#providerProbes.record({
          probeEvidenceRef: randomUUID(),
          providerRef: member.provider_ref,
          maker: member.maker,
          state: "HEALTHY",
          modelId,
          failureCode: null,
          probedAt: new Date()
        });
      }
      configuredMakers.push(configured!);
    }
    /**
     * Run resilience (spec docs/superpowers/specs/2026-10-12-preview-run-resilience-design.md, fix (d); rulings R-a,
     * R-b) — THIS RUN'S SIT-OUT BOOK, on the preview only. Every claim-eligible maker's gateway (its judge's too) is
     * wrapped here, before any per-run copy is taken (`bodyMakers`, the seat book, `synthesisMakers` and the story's
     * makers all read these entries), so a member that sits out is refused before anything is sent wherever it was
     * planned. Without `runResilience` (hosted and local) nothing is wrapped and every path below is today's.
     */
    const sitOut: RunSitOutBook | null = settings.runResilience === undefined
      ? null
      : createRunSitOutBook(settings.runResilience);
    // Its first look runs beside the pickup: nothing here waits for it, and a check that starts reads what is known by then.
    if (oneCompany) returning = settings.returningCompanies?.pickup({ runId: run.runId, envelopeBasis: run.envelopeBasis,
      panel: run.discoveredPanel, sitsOut: (ref) => sitOut?.sitsOut(ref) === true }) ?? null;
    /**
     * Parallel AI calls (spec 2026-10-12 §3.2): the same loop puts every maker's gateway through this debate's call
     * lane, OUTSIDE the sit-out book: a call that waited for a slot meets the sit-out check only when it may start. So
     * every per-run copy below (body makers, the legacy seat book, the synthesis and story makers) uses the lane.
     * Without either, the maker is returned as it is: today's run.
     */
    /**
     * Ruling R26b: told after every failed call of a member gateway (with the book only); it places the moment too few
     * members are left to argue in today's order (`tooFewRank`). Set once the root seats exist.
     */
    let afterFailedCall: (() => void) | null = null;
    const observedFailures = (provider: ProviderGateway): ProviderGateway => Object.freeze({
      call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        try {
          return await provider.call(request);
        } catch (error) {
          // A call the lane held back was never sent: it cannot have made a member sit out (Task 12).
          if (!callHeldBack(error)) afterFailedCall?.();
          throw error;
        }
      }
    });
    const sitOutMaker = <T extends ConfiguredSeatMaker>(maker: T): T => {
      const sittingOut = sitOut === null ? maker.provider : sitOut.gateway(maker.providerRef, maker.provider);
      const laned = throughCallLane(maker.providerRef, sittingOut);
      const inTurn = ownChecks !== null && ownPanelRefs.has(maker.providerRef) ? ownChecks.inTurn(maker.providerRef, laned) : laned;
      const provider = sitOut === null ? inTurn : observedFailures(inTurn);
      if (provider === maker.provider) return maker;
      return Object.freeze({ ...maker, provider, judge: new Judge(provider) });
    };
    configuredMakers.forEach((maker, index) => { configuredMakers[index] = sitOutMaker(maker); });
    /** Fix (d): a seat sits out when every member it could call does; never without the book. */
    const seatSitsOut = (seat: RunSeat): boolean => sitOut !== null
      && membersOf(seat).every((member) => sitOut.sitsOut(member.providerRef));
    /**
     * B9 (budget spec §2.9) — CHEAPER MODELS WHILE ARGUING, under the new
     * settings. Each claim-eligible maker's judge is given a gateway for this
     * run (`bodyCostFallbackGateway`): a call while arguing refused for money
     * moves to the cheapest other claim-eligible maker that fits, at the same
     * call site with the same framed prompt. Two records make the rules hold:
     *
     *  · `bodyServedBy` — who actually wrote each movable call, so a node's
     *    author (its `maker`, its panel's producer) is the model that wrote it;
     *  · `reviewAuthorMakers` — the node a review call is about, so a review
     *    never moves onto the node's ACTUAL author.
     *
     * Without the setting the judges are untouched, byte-for-byte today's run.
     *
     * Paid plans S1a: placed directly after the claim-eligible loop, so
     * `bodyMakers` copies the complete `configuredMakers` and both books use the
     * one factory: a legacy book's seats spread the wrapped judges, and an
     * assigned book builds each member's judge over its STAMPED provider
     * (`judgeGatewayFor`). Every key recorded or looked up is the key without
     * its seat marker (`seatBaseCallSiteKey`).
     */
    const bodyServedBy = new Map<string, string>();
    const reviewAuthorMakers = new Map<string, string>();
    /**
     * Debate shape (Task 13 fix round 1): a shaped leg's maker bar (`shapeMakerBar`), by call site, so a call moved to
     * a cheaper maker never lands on the maker the leg must avoid. Empty on today's run.
     */
    const movedCallBars = new Map<string, (member: Readonly<{ maker: string; providerRef: string }>) => boolean>();
    const bodyMakers = Object.freeze([...configuredMakers]);
    const bodyPrices = settings.providerPrices ?? EMPTY_PROVIDER_PRICES;
    const bodyGatewayFor = (planned: ConfiguredSeatMaker, provider: ProviderGateway): ProviderGateway =>
      bodyCostFallbackGateway({
        planned: Object.freeze({ ...planned, provider }),
        prices: bodyPrices,
        eligibleFor: (request) => {
          const author = reviewAuthorMakers.get(seatBaseCallSiteKey(request.callSiteKey));
          const bar = movedCallBars.get(seatBaseCallSiteKey(request.callSiteKey));
          return author === undefined && bar === undefined ? bodyMakers
            : bodyMakers.filter((candidate) => candidate.maker !== author && (bar === undefined || bar(candidate)));
        },
        onServed: (callSiteKey, servedBy) => { bodyServedBy.set(seatBaseCallSiteKey(callSiteKey), servedBy.providerRef); },
        onMoved: (moved) => this.#recordCostSubstitution(run.runId, moved)
      });
    if (settings.bodyCostFallback === true) {
      bodyMakers.forEach((planned, index) => {
        configuredMakers[index] = Object.freeze({ ...planned, judge: new Judge(bodyGatewayFor(planned, planned.provider)) });
      });
    }
    /** B9: the model that actually answered a movable call — the planned member unless the call moved. */
    const actualAuthor = <T extends Readonly<{ providerRef: string; maker: string }>>(
      callSiteKey: string,
      planned: T
    ): T | typeof configuredMakers[number] => {
      const servedRef = bodyServedBy.get(seatBaseCallSiteKey(callSiteKey));
      if (servedRef === undefined || servedRef === planned.providerRef) return planned;
      return configuredMakers.find((candidate) => candidate.providerRef === servedRef) ?? planned;
    };
    /**
     * A15: an assigned run's seats may name routes OUTSIDE the pinned debate
     * panel (a judge from a maker that is not debating, a runner-up). Each gets
     * the same one no-hold probe an out-of-panel synthesis role gets, pinned to
     * the candidate's model id; a route this deployment never configured is
     * ABSENT for the same reason a pinned member is. Routes the panel loop above
     * already probed reuse its verdict.
     */
    let assignedSeats: AssignedRunSeatBook | null = null;
    // A15d: the panel's own absences, kept before an assigned run re-reads
    // `absentAtClaim` as its dropped POSITION seats below; J24 (3) names a
    // sealed ref's failure from here. A legacy run's copy is the list itself.
    const panelAbsentAtClaim = Object.freeze([...absentAtClaim]);
    // A15d (fix round 1, minor 4): ONE verdict per route per claim. Declared
    // here so the sealed-ref probe below reuses what this block probed, rather
    // than probing a route twice and letting the claim disagree with itself.
    // Empty on a legacy run.
    const routeHealth = new Map<string, RouteHealth>();
    if (roleAssignment !== null) {
      for (const member of configuredMakers) routeHealth.set(member.providerRef, Object.freeze({ state: "HEALTHY" as const }));
      for (const absent of absentAtClaim) {
        routeHealth.set(absent.member.provider_ref, Object.freeze({ state: "ABSENT" as const, failureCode: absent.failureCode }));
      }
      const assignmentRoutes = new Map<string, SeatCandidate>();
      for (const seats of Object.values(roleAssignment.roles)) {
        for (const pinned of seats) {
          for (const candidate of [pinned.main, pinned.runnerUp]) {
            if (candidate !== null && !assignmentRoutes.has(candidate.providerRef)) {
              assignmentRoutes.set(candidate.providerRef, candidate);
            }
          }
        }
      }
      for (const candidate of assignmentRoutes.values()) {
        if (routeHealth.has(candidate.providerRef)) continue;
        const configured = configuredByProviderRef.get(candidate.providerRef);
        if (configured === undefined) {
          routeHealth.set(candidate.providerRef, Object.freeze({ state: "ABSENT" as const, failureCode: unresolvedAtPickup(candidate.modelId) }));
          continue;
        }
        if (settings.claimTimeSynthesisRoleProbe === undefined) {
          routeHealth.set(candidate.providerRef, Object.freeze({ state: "HEALTHY" as const }));
          continue;
        }
        let observation: {
          readonly state: "HEALTHY" | "ABSENT";
          readonly modelId: string | null;
          readonly failureCode: string | null;
          readonly notAsked?: true;
        };
        try {
          observation = await askedAtPickup(candidate.providerRef, (stays) => settings.claimTimeSynthesisRoleProbe!(candidate.providerRef, stays));
        } catch (error) {
          if (debateGone(error)) throw error;
          observation = {
            state: "ABSENT", modelId: null,
            failureCode: error instanceof TypedDomainError ? error.code : "CLAIM_PROVIDER_PROBE_FAILED"
          };
        }
        const failureCode = observation.state === "HEALTHY" && sameModelAsPinned(observation.modelId, candidate.modelId)
          ? null
          : observation.state === "HEALTHY"
            ? "CLAIM_MODEL_IDENTITY_CHANGED"
            : observation.failureCode ?? "CLAIM_PROVIDER_ABSENT";
        if (observation.notAsked !== true) await this.#providerProbes.record({
          probeEvidenceRef: randomUUID(), providerRef: candidate.providerRef, maker: configured.maker,
          state: failureCode === null ? "HEALTHY" : "ABSENT",
          modelId: failureCode === null ? observation.modelId : null, failureCode, probedAt: new Date()
        });
        routeHealth.set(candidate.providerRef, failureCode === null
          ? Object.freeze({ state: "HEALTHY" as const })
          : Object.freeze({ state: "ABSENT" as const, failureCode }));
      }
      // Parallel AI calls (spec 2026-10-12 §3.2): an assigned seat's member calls through this debate's lane too. The
      // assigned book reads the configured makers, not the sit-out copies, as before; without a scheduler, as they are.
      const assignedConfigured: ReadonlyMap<string, ConfiguredSeatMaker> = callLane === undefined
        ? configuredByProviderRef
        : new Map([...configuredByProviderRef].map(([ref, maker]) => {
          const provider = throughCallLane(ref, maker.provider);
          return [ref, Object.freeze({ ...maker, provider, judge: new Judge(provider) })] as const;
        }));
      assignedSeats = buildAssignedRunSeatBook({
        assignment: roleAssignment, configured: assignedConfigured, routeHealth,
        // B9c x S1a: an assigned seat's judge goes through the cheaper-model gateway too.
        ...(settings.bodyCostFallback === true ? { judgeGatewayFor: bodyGatewayFor } : {})
      });
      // A POSITION seat with neither candidate claim-eligible is today's absent
      // maker: dropped, compacted and disclosed through the same
      // CLAIM_PANEL_REVISED record. A seat its runner-up saved is NOT absent —
      // its switch is disclosed as BACKUP-MODEL-USED (A16).
      absentAtClaim.splice(0, absentAtClaim.length, ...assignedSeats.droppedPositionSeats.map(({ candidate, failureCode }) => Object.freeze({
        member: Object.freeze({
          provider_ref: candidate.providerRef,
          maker: candidate.maker,
          model_id: candidate.modelId,
          probe_evidence_ref: "role-assignment",
          probed_at: "role-assignment"
        }),
        failureCode
      })));
    }
    /**
     * TOO FEW COMPANIES AT THE FIRST PICKUP, AND THEY MAY COME BACK. The line started this debate and its AIs could not be reached after all.
     * Nothing was asked yet, so where the missing AIs were only not reached (or not asked, to spare their gate) it goes back to its place and
     * starts by itself later. An AI this release has no more, or that is another model now, does not come back: without enough others the
     * debate is stopped below.
     */
    const companiesOf = (members: readonly Readonly<{ maker: string }>[]): number => new Set(members.map((member) => member.maker)).size;
    const companiesAdmitted = roleAssignment === null ? companiesOf(run.discoveredPanel) : roleAssignment.roles.POSITION.length;
    const companiesLeft = assignedSeats === null ? companiesOf(configuredMakers) : assignedSeats.book.position.length;
    const companiesNeeded = oneCompany || companiesAdmitted === 1 ? 1 : 2;
    if (settings.backInLine !== undefined && companiesLeft < companiesNeeded) {
      const present = assignedSeats === null ? configuredMakers : assignedSeats.book.position.map((seat) => seat.main);
      const mayComeBack = companiesOf([...present, ...absentAtClaim.filter((absent) => !GONE_AT_PICKUP.has(absent.failureCode)).map((absent) => absent.member)]);
      if (mayComeBack >= companiesNeeded && !(await runHasRecordedAiCall(this.pool, run.runId))
        && await settings.backInLine.returnToLine({ runId: run.runId, workItemId: claimed.workItemId, workerId: claimInput.workerId })) {
        throw backInLineStop();
      }
    }
    /**
     * TOO FEW COMPANIES, FOR GOOD. The debate keeps the AIs it was admitted with, so where the missing ones are never asked again
     * (NEVER_ASKED_AGAIN) no retry and no Continue can ever finish it. It is set aside with the whole quota given back (the task's catch,
     * COMPANY_NO_LONGER_ASKED); what it already found stays on its page. A debate with one company left at its first pickup keeps the stop
     * below, which gives the quota back too. An AI that is only away, or that the server's own list lacks today, may be there next time.
     */
    if (companiesLeft < companiesNeeded) {
      const present = assignedSeats === null ? configuredMakers : assignedSeats.book.position.map((seat) => seat.main);
      const couldBeAsked = companiesOf([...present, ...absentAtClaim.filter((absent) => absent.failureCode !== NEVER_ASKED_AGAIN).map((absent) => absent.member)]);
      if (couldBeAsked < companiesNeeded && (companiesLeft === 0 || await runHasRecordedAiCall(this.pool, run.runId))) {
        throw new TypedDomainError("COMPANY_NO_LONGER_ASKED", "Too few of the debate's companies may still be asked");
      }
    }
    if ((assignedSeats === null ? configuredMakers.length : assignedSeats.book.position.length) === 0) {
      // J26(b): this refusal is TERMINAL for the work item, for the same reason
      // the sealed-role refusal below is — every pinned provider being absent is
      // a condition only a deployment change can fix, so leaving the item
      // CLAIMED hands it to the reaper to retry against an unchanged world.
      // MEASURED, not assumed: before this line the item was left CLAIMED with a
      // null terminal_reason, which the all-absent arm now pins.
      await this.#work.recordTerminalFailure({
        runId: run.runId,
        workItemId: claimed.workItemId,
        reason: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM"
      });
      throw new TypedDomainError(
        "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM",
        "Every provider pinned at ask time was absent when the runner claimed the work item"
      );
    }
    /**
     * ONE COMPANY LEFT AT THE FIRST PICKUP. A debate admitted with several companies, with paths or without (its stored panel's
     * companies; under a scorecard's assignment its debater seats, no two of one company), whose members that passed the probe above are
     * all of one company (companies counted, so two models of one company are one; a seat its runner-up saved is that runner-up's) is
     * stopped here, before any AI is asked: the person was never told it would run on one company's AIs. It is set aside with a
     * waiver (the task's catch, ONE_COMPANY_AT_PICKUP), so none of their quota is counted, and they ask again. Only at the first
     * pickup: a debate with any AI call on its record (an earlier copy's, answered or not) stops the other way, below. Every member
     * absent was refused above, as before. No retry, no AI call.
     *
     * ONE COMPANY LEFT AT A LATER PICKUP. The same debate, with an AI call on its record (its server restarted, its automatic retry or
     * the person's Continue picked it up again), never ends as one company's lone answer: it stops here as a failure of ours
     * (ONE_COMPANY_LEFT_LATER), before any AI is asked and before anything it saved is set aside. The task parks it for its one automatic
     * retry, and a second stop is FAILED with Continue offered, so a copy that finds the other companies back goes on from what was
     * saved, each call already answered replayed and never bought twice.
     */
    if (!oneCompany && companiesAdmitted > 1 && companiesLeft === 1) {
      if (!(await runHasRecordedAiCall(this.pool, run.runId))) {
        throw new TypedDomainError("ONE_COMPANY_AT_PICKUP", "Only one company's AIs were left when the debate was first picked up");
      }
      throw new TypedDomainError("ONE_COMPANY_LEFT_LATER", "Only one company's AIs were left when the debate was picked up again");
    }
    // Role rotation: a debate is never refused because the AI chosen at Start for an answer role failed its check at pickup.
    // The role goes to a stand-in that passed its check: the SEALED register ref for that role first, when it is one of the
    // debate's panel REFS (not merely a panel model), so it was priced, switched on and health-checked with the panel and
    // never needs an off-panel probe the estimate did not count; then every other member that passed, by the answer
    // backups' rules (`answerRoleStandIn`: another company first, the other role's company only as the last resort). A
    // rotated debate's estimate counts the writer's and the checker's calls on every gate at that gate's dearest panel
    // member, so a panel stand-in stays inside what was counted before Start; the estimate's own answer is still asked of
    // each (`answerRoleFallbackCovered`). Only with no member left at all does the role refuse with today's J24 below. The
    // pin stays the disclosure's planned ref, so the stand-in is recorded as that role's fallback for ROLE_UNAVAILABLE
    // (`rotationStandIns`). The writer's role is settled first; the checker's stand-in then avoids the writer it will check.
    // A member that already answered in that role on an earlier copy of the run (the run's record still holds its answer at the
    // role's call sites) comes first, in the order it was asked, so a claim made again keeps the earlier copy's choice even after an
    // upload changed a price row; then the sealed ref; then the others cheapest first (`cheapestFirst`, the panel's stored models
    // at the reviewed rows' prices, ties in panel order).
    const claimEligibleRef = (ref: string): boolean => configuredMakers.some((maker) => maker.providerRef === ref);
    const rotationMakers = storyBackupMakersFrom(run.discoveredPanel.map((member) => Object.freeze({
      providerRef: member.provider_ref, maker: member.maker })));
    const storedModelOf = (ref: string): string | undefined => run.discoveredPanel.find((member) => member.provider_ref === ref)?.model_id;
    const standInNeeded = rotationPin !== null && settings.synthesisRolePolicy !== undefined
      && (!claimEligibleRef(rotationPin.answerWriter.providerRef) || !claimEligibleRef(rotationPin.answerChecker.providerRef));
    const mainAnswerAtClaim = standInNeeded ? await mainAnswerBookOnce() : null;
    const answeredInRole = (matches: (callSiteKey: string) => boolean): readonly string[] =>
      [...replayBook.answeredBy(matches), ...(mainAnswerAtClaim?.answeredBy(matches) ?? [])];
    const writerAnswered = standInNeeded ? answeredInRole((key) => key.startsWith("COMPOSER:SYNTHESIZER:")) : [];
    const checkerAnswered = standInNeeded
      ? answeredInRole((key) => key.startsWith("POST_COMPOSE_R9:EVALUATOR:") && firstCheckerKeyOfBackup(key) === null) : [];
    const standInFor = (pinnedRef: string, sealedRef: string, otherRoleRef: string, answered: readonly string[]): string | null => {
      if (claimEligibleRef(pinnedRef)) return null;
      const sealedFirst = sealedRef !== pinnedRef && claimEligibleRef(sealedRef)
        && run.discoveredPanel.some((member) => member.provider_ref === sealedRef) ? [sealedRef] : [];
      const inOrder = [...new Set([...answered.filter((ref) => ref !== pinnedRef && claimEligibleRef(ref)), ...sealedFirst,
        ...cheapestFirst(configuredMakers.map((maker) => maker.providerRef).filter((ref) => ref !== sealedRef), storedModelOf)])];
      return answerRoleStandIn({
        candidates: inOrder.flatMap((ref) => rotationMakers.filter((member) => member.providerRef === ref)),
        failedRefs: [pinnedRef], otherRoleRef, makers: rotationMakers,
        covered: (roleRef) => settings.answerRoleFallbackCovered?.({ roleRef, panel: run.discoveredPanel }) ?? true
      });
    };
    const rotationWriterStandIn = settings.synthesisRolePolicy === undefined || rotationPin === null ? null
      : standInFor(rotationPin.answerWriter.providerRef, settings.synthesisRolePolicy.synthesizerRoleRef,
        rotationPin.answerChecker.providerRef, writerAnswered);
    const rotationStandIns = settings.synthesisRolePolicy === undefined || rotationPin === null ? null : Object.freeze({
      writerRef: rotationWriterStandIn,
      checkerRef: standInFor(rotationPin.answerChecker.providerRef, settings.synthesisRolePolicy.evaluatorRoleRef,
        rotationWriterStandIn ?? rotationPin.answerWriter.providerRef, checkerAnswered)
    });
    // Role rotation: a rotated run's per-claim policy is the boot policy with the two answer-role refs
    // replaced by the pin's, or by a role's stand-in (bounds and loop bound unchanged). Every per-run use below
    // reads this one value; the pre-claim J24 (2) check above keeps the sealed refs, the fallback a one-maker
    // debate needs.
    const synthesisRolePolicy = settings.synthesisRolePolicy === undefined || rotationPin === null || rotationStandIns === null
      ? settings.synthesisRolePolicy
      : Object.freeze({
        ...settings.synthesisRolePolicy,
        synthesizerRoleRef: rotationStandIns.writerRef ?? rotationPin.answerWriter.providerRef,
        evaluatorRoleRef: rotationStandIns.checkerRef ?? rotationPin.answerChecker.providerRef
      });
    if (synthesisRolePolicy === undefined) {
      // Unreachable: the pre-claim gate refuses first. Typed rather than
      // optional-chained so a future caller cannot reach synthesis without it.
      throw new TypedDomainError(
        "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED",
        "T9: the sealed synthesis-role family is required before any role is resolved"
      );
    }
    // A plan selects debate voices; the register separately selects synthesis roles.
    // Reuse in-panel verdicts, including absence, and probe only out-of-panel roles.
    const synthesisMakers = [...configuredMakers];
    const synthesisFailures = new Map<string, string>();
    const panelRefs = new Set(run.discoveredPanel.map((member) => member.provider_ref));
    // A15: an assigned run takes a synthesis role from its ANSWER_WRITER /
    // ANSWER_CHECKER seat (spec §2.7; the owner relaxed J24's "never substitute"
    // for them on 2026-09-26), so THAT role's sealed ref is neither probed nor
    // enforced. A role the assignment leaves to its sealed ref — a FALLBACK seat
    // (pre-flight ruling F18) — keeps both exactly as today: skipping them would
    // call an out-of-panel sealed ref unprobed, and its absence would surface as
    // a mid-run death after the debate was paid for. A role whose pinned seat has
    // neither member claim-eligible is refused below, by its seat. The pre-claim
    // J24 (2) check above is unchanged.
    // A one-company debate has no off-panel role at all: its final answers sit with the company's own members (`pathsFinalSeats`), so
    // the register's sealed refs are neither probed nor required. Otherwise the outage that left one company (another company's gate
    // shut) would end it here. Every other debate keeps this step as it is.
    const sealedRefRoles = SYNTHESIS_ROLES.filter((role) => {
      if (oneCompany) return false;
      if (assignedSeats === null) return true;
      const seatRole = role === "SYNTHESIZER" ? "ANSWER_WRITER" as const : "ANSWER_CHECKER" as const;
      return (role === "SYNTHESIZER" ? assignedSeats.book.answerWriter : assignedSeats.book.answerChecker) === null
        && !assignedSeats.unavailableSynthesis.some((entry) => entry.role === seatRole);
    });
    for (const roleRef of new Set(sealedRefRoles.map((role) => role === "SYNTHESIZER"
      ? synthesisRolePolicy.synthesizerRoleRef
      : synthesisRolePolicy.evaluatorRoleRef))) {
      if (panelRefs.has(roleRef)) continue;
      // Run resilience (fix (d)): an out-of-panel role maker sits out on the same book as the panel.
      const unwrapped = configuredByProviderRef.get(roleRef);
      const configured = unwrapped === undefined ? undefined : sitOutMaker(unwrapped);
      if (configured === undefined && modelKeptFromText(previewModelRowForRef(roleRef)?.model)) synthesisFailures.set(roleRef, NEVER_ASKED_AGAIN);
      if (configured === undefined || settings.claimTimeSynthesisRoleProbe === undefined) continue;
      // A15d (fix round 1, minor 4): a route the assignment also names was
      // probed above in this claim; its verdict stands, and no second probe row
      // is written for it.
      const claimVerdict = routeHealth.get(roleRef);
      if (claimVerdict !== undefined) {
        if (claimVerdict.state === "HEALTHY") synthesisMakers.push(configured);
        else synthesisFailures.set(roleRef, claimVerdict.failureCode);
        continue;
      }
      let observation: Awaited<ReturnType<typeof settings.claimTimeSynthesisRoleProbe>>;
      try {
        observation = await askedAtPickup(roleRef, (stays) => settings.claimTimeSynthesisRoleProbe!(roleRef, stays));
      } catch (error) {
        if (debateGone(error)) throw error;
        observation = {
          state: "ABSENT" as const, modelId: null,
          failureCode: error instanceof TypedDomainError ? error.code : "CLAIM_PROVIDER_PROBE_FAILED"
        };
      }
      const healthy = observation.state === "HEALTHY" && observation.modelId !== null;
      const failureCode = healthy ? null : observation.failureCode ?? "CLAIM_PROVIDER_ABSENT";
      if (observation.notAsked !== true) await this.#providerProbes.record({
        probeEvidenceRef: randomUUID(), providerRef: roleRef, maker: configured.maker,
        state: healthy ? "HEALTHY" : "ABSENT",
        modelId: healthy ? observation.modelId : null, failureCode, probedAt: new Date()
      });
      if (healthy) synthesisMakers.push(configured);
      else synthesisFailures.set(roleRef, failureCode!);
    }
    // J24 discriminator (3) — the sealed refs are resolved against the
    // CLAIM-ELIGIBLE providers, i.e. after probing removed the absent ones. The
    // r1 defect was exactly here: the late resolver looked the ref up in the
    // UNFILTERED configured set, so a role provider that probing had just found
    // absent was still called, and its inevitable transport death was recorded
    // as an ordinary mid-call crash — a known role unavailability wearing the
    // costume of a runtime accident. Refuse instead, without substitution, and
    // leave a durable event naming the ROLE (J25: a disclosure a reader cannot
    // see is not a disclosure).
    for (const role of sealedRefRoles) {
      const roleRef = role === "SYNTHESIZER"
        ? synthesisRolePolicy.synthesizerRoleRef
        : synthesisRolePolicy.evaluatorRoleRef;
      if (synthesisMakers.some((maker) => maker.providerRef === roleRef)) continue;
      const absent = panelAbsentAtClaim.find((entry) => entry.member.provider_ref === roleRef);
      // J26(c): a refusal's own shape. No hold, no attempts, no legs — the three
      // zeros the first draft wrote were measurements nobody took.
      await this.#runs.recordRunLifecycleEvent({
        runId: run.runId,
        kind: "ledger.could_not_do",
        value: {
          state: "SYNTHESIS_ROLE_PROVIDER_ABSENT",
          call_site_key: `${role}:${roleRef}`,
          role_ref: roleRef,
          role,
          absent_failure_code: absent?.failureCode ?? synthesisFailures.get(roleRef) ?? null
        }
      });
      // A role held by an AI that is never asked again: no Continue can bring it back, so the debate is set aside as above.
      if ((absent?.failureCode ?? synthesisFailures.get(roleRef)) === NEVER_ASKED_AGAIN) {
        throw new TypedDomainError("COMPANY_NO_LONGER_ASKED", `The ${role} role is held by an AI that is never asked again`);
      }
      // J26(b): the refusal is TERMINAL for this work item. It is never released
      // or re-queued — retrying a sealed identity that is absent would loop
      // against a condition only a deployment change can fix, and substituting a
      // healthy provider is what J24 forbids. The state is recorded BEFORE the
      // throw so the terminal fact does not depend on who catches it.
      await this.#work.recordTerminalFailure({
        runId: run.runId,
        workItemId: claimed.workItemId,
        reason: `SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:${role}`
      });
      // Task 12: on a rotated run the role's ref is the debate's PIN (unless a sealed stand-in replaced it), so the
      // message says which: a pinned ref is never called sealed.
      const refKind = rotationPin !== null && roleRef === (role === "SYNTHESIZER" ? rotationPin.answerWriter : rotationPin.answerChecker).providerRef
        ? "pinned" : "sealed";
      throw new TypedDomainError(
        "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM",
        `J24: the ${refKind} ${role} role ref ${roleRef} was ${absent === undefined ? "not claim-eligible" : `absent at claim (${absent.failureCode})`}; the run refuses rather than serving from a provider ${refKind === "pinned" ? "the debate's pin" : "the sealed row"} did not name`
      );
    }
    // A15: the same refusal for an assigned run's synthesis seats — neither the
    // main nor the runner-up claim-eligible. Same event shape (0069 admits it
    // for encrypted runs), same terminal reason, no substitution.
    for (const unavailable of assignedSeats?.unavailableSynthesis ?? []) {
      const role = unavailable.role === "ANSWER_WRITER" ? "SYNTHESIZER" as const : "EVALUATOR" as const;
      await this.#runs.recordRunLifecycleEvent({
        runId: run.runId,
        kind: "ledger.could_not_do",
        value: {
          state: "SYNTHESIS_ROLE_PROVIDER_ABSENT",
          call_site_key: `${role}:${unavailable.candidate.providerRef}`,
          role_ref: unavailable.candidate.providerRef,
          role,
          absent_failure_code: unavailable.failureCode
        }
      });
      await this.#work.recordTerminalFailure({
        runId: run.runId,
        workItemId: claimed.workItemId,
        reason: `SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:${role}`
      });
      throw new TypedDomainError(
        "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM",
        `The pinned ${unavailable.role} seat had neither its main nor its runner-up claim-eligible (${unavailable.failureCode}); the run refuses rather than serving from a route the assignment did not name`
      );
    }
    /**
     * Opener rotation (spec 2026-10-11 Part 2, option B; owner rulings R2, R5, R7): a rotated run (a pin, and
     * so no scorecard assignment) seats its legacy book in the pin's position order, opener first, so root
     * position 0 (the bare `JUDGE` key) and position 1 rotate. Only the seat book is turned: `configuredMakers`
     * keeps panel order for the cost fallback and the synthesis makers. The pin is fixed, so every pass of the
     * work item gets the same order; a pin written in panel order (before the opener rotated) changes nothing.
     */
    const panelModelIds = new Map(run.discoveredPanel.map((member) => [member.provider_ref, member.model_id] as const));
    /**
     * A one-company debate's web members: its panel members that passed the claim's probe, in panel order (each through this debate's
     * lane and sit-out book, as `configuredMakers` holds them), with their models. Null on every other run: today's web seats.
     */
    const webOneCompanyMembers = !oneCompany ? null : configuredMakers.map((maker) => Object.freeze({ provider: maker.provider,
      providerRef: maker.providerRef, maker: maker.maker,
      model: callSubjects?.subjectOf(maker.providerRef).model ?? panelModelIds.get(maker.providerRef) ?? maker.providerRef }));
    const seatBook: RunSeatBook = assignedSeats?.book ?? buildLegacyRunSeatBook(rotationPin === null
      ? configuredMakers
      : pinnedPositionOrder(configuredMakers, (maker) => panelModelIds.get(maker.providerRef), rotationPin.eligibleModelIds));
    /**
     * Model scorecard A16c (R4; controller carries 8 and 15) — the progress
     * stream's side of every switch: the owner/admin record that names the
     * role, the seat, both routes, the cause and the key (the answer's own
     * record says it in plain words, below, before `serve.persist`). Withheld,
     * never refused, on a content-encrypted run (0069's closed progress shapes),
     * and told once per run however many passes make it.
     */
    const announceSwitch = async (
      value: Parameters<RunRepository["recordBackupSwitchEvent"]>[0]["value"]
    ): Promise<void> => {
      await this.#runs.recordBackupSwitchEvent({ runId: run.runId, value });
    };
    // A16a: the run id is part of every site's 80-20 ordinal (controller carry 1),
    // and the switches made at claim open the caller's switch record. A16c: each
    // switch made during a call, or through the ledger on a resumed pass, is told
    // BEFORE the other member is called.
    const seatCaller = createSeatCaller({
      assigned: seatBook.assigned,
      runId: run.runId,
      claimSwitches: assignedSeats?.claimSwitches ?? [],
      onSwitch: (record) => announceSwitch(backupSwitchEventValue(record))
    });
    // A16c (carries 8b and 8d): the switches made at claim, and the roles whose
    // pinned seats were ALL absent, so the debaters sit in them (A15d's
    // `fallbackRoles`) — only a role the assignment pinned seats for: a role it
    // left empty planned no model that could be unavailable.
    const fellBackRoles = (assignedSeats?.fallbackRoles ?? [])
      .filter((role) => (roleAssignment?.roles[role] ?? []).length > 0);
    for (const record of assignedSeats?.claimSwitches ?? []) await announceSwitch(backupSwitchEventValue(record));
    for (const role of fellBackRoles) {
      await announceSwitch(roleFallbackEventValue(role, roleAssignment?.roles[role] ?? [], role === "SUPPORT_ATTACK"
        ? seatBook.supportAttack
        : role === "JUDGE" ? seatBook.judge : seatBook.reviewer));
    }
    const effectiveMakerCount = seatBook.position.length;
    /**
     * No company other than a point's own takes part: a one-company debate (its receipt's member, and only that), whatever its
     * members, or today's run with one member. Its points rest on their authors' own grades (disclosed as today), and no AI grades or
     * investigates anything. A debate of several companies that is left with one company's members takes no shortcut here: it keeps
     * every rule of today, its recorded reviews and disputes included, and stops arguing through "too few left to argue" (below).
     */
    const noOtherCompany = oneCompany || effectiveMakerCount <= 1;
    /** Whether the points are reviewed: in a one-company debate too (`oneCompanyCheckers`), never in another run with one member. */
    const pointsReviewed = oneCompany || !noOtherCompany;
    /**
     * An AI that may check in a one-company debate, by its ref: a panel member that passed the claim's probe, or any other AI this runner
     * holds (through this debate's lane, sit-out book and, when calls refused for money move, that same rule), each in a reviewer seat of
     * its own. One outside the panel answers from the record first, and any call it needs is made as `other-company-checkers.ts` says.
     * Kept once made, so an AI has one seat for the whole debate. Empty on every other run.
     */
    const checkersHeld = new Map<string, Readonly<{ providerRef: string; maker: string; model: string; provider: ProviderGateway; seat: RunSeat }>>();
    /**
     * An AI outside the panel stands on its own gate, which this debate holds no money on: a call its gate or its price has no money for
     * is that AI's failure, so the next on the list is asked, never the debate's own money stop (the company's next call meets that
     * itself when it is true). So is a call that is not made because the AI is passed over or its gate takes none. The month's pause and
     * a person's own limit travel as they are.
     */
    const outsideCallAsFailed = (provider: ProviderGateway): ProviderGateway => Object.freeze({
      call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        try {
          return await provider.call(request);
        } catch (error) {
          if (providerCallGateUnsent(error)) settings.oneCompanyOwnChecks?.undelivered(request.providerRef, error);
          const stop = envelopeStopKind(error);
          const notAsked = error instanceof TypedDomainError && error.code === OTHER_COMPANY_NOT_ASKED;
          throw notAsked || stop === "MONEY" || stop === "DAILY" ? new ProviderCallFailedError(error, 0, "FAILED", NO_REVIEWER_LEDGER_ENTRY_REF) : error;
        }
      }
    });
    const checkerOfRef = (providerRef: string, model?: string) => {
      const held = checkersHeld.get(providerRef);
      if (held !== undefined) return held;
      const onPanel = configuredMakers.find((maker) => maker.providerRef === providerRef);
      const configured = this.#configuredMakers.find((maker) => maker.providerRef === providerRef);
      if (onPanel === undefined && configured === undefined) return null;
      const maker = onPanel ?? ((): ConfiguredSeatMaker => {
        const others = settings.oneCompanyOtherCheckers;
        const recordFirst = replayedMaker(Object.freeze({ ...configured!,
          provider: others?.guarded(run.runId, providerRef, leavesWhileTheDebateRuns(configured!.provider, () => keepAlive.assertMayCall())) ?? neverAsked(providerRef) }));
        const laned = sitOutMaker(Object.freeze({ ...recordFirst, provider: outsideCallAsFailed(recordFirst.provider) }));
        const provider = others?.inTurn(run.runId, providerRef, laned.provider) ?? laned.provider;
        return Object.freeze({ ...laned, provider,
          judge: new Judge(settings.bodyCostFallback === true ? bodyGatewayFor(laned, provider) : provider) });
      })();
      const seatIndex = checkersHeld.size;
      const made = Object.freeze({ providerRef, maker: maker.maker, provider: maker.provider,
        model: model ?? panelModelIds.get(providerRef) ?? callSubjects?.subjectOf(providerRef).model ?? providerRef,
        seat: Object.freeze({ ...buildLegacyRunSeatBook([maker]).reviewer[0]!, seatIndex, pinnedSeatIndex: seatIndex }) });
      checkersHeld.set(providerRef, made);
      return made;
    };
    /** THE HEAD OF EVERY ONE-COMPANY LIST: the AIs of other companies that can be asked now, first asked first. */
    const otherCompaniesNow = () => settings.oneCompanyOtherCheckers?.askableNow(run.runId) ?? [];
    const checkersOfRefs = (refs: readonly string[]) => refs.flatMap((ref) => checkerOfRef(ref) ?? []);
    /**
     * Who may check one point or one answer of a one-company debate now, in the order they are asked (`oneCompanyCheckersOf`): the AIs of
     * other companies that can be asked now, then the company's. An AI that already answered this check in an earlier copy is held even
     * when it is on neither list today: its answer is on record. One that sits out is passed over.
     */
    const oneCompanyCheckers = (input: Readonly<{ writerRef: string; company?: readonly string[]; firstModel?: string;
      answeredHere: readonly string[]; passedOver?: (providerRef: string) => boolean }>) => {
      const company = checkersOfRefs(input.company ?? configuredMakers.map((maker) => maker.providerRef));
      const writer = checkerOfRef(input.writerRef) ?? Object.freeze({ providerRef: input.writerRef, model: input.writerRef });
      return oneCompanyCheckersOf({ company, writer, answeredHere: input.answeredHere,
        otherCompanies: [...otherCompaniesNow().flatMap((other) => checkerOfRef(other.providerRef, other.model) ?? []),
          ...checkersOfRefs(input.answeredHere.filter((ref) => !company.some((member) => member.providerRef === ref)))],
        ...(input.firstModel === undefined ? {} : { firstModel: input.firstModel }),
        passedOver: (ref) => sitOut?.sitsOut(ref) === true || input.passedOver?.(ref) === true
          || (ownPanelRefs.has(ref) && !input.answeredHere.includes(ref) && ownChecks?.passedOver(ref, input.writerRef) === true) });
    };
    /**
     * Debate shape (spec §3.3 step 1): the run's shape context — its frozen sizes, its settings and the sealed map
     * hash — or null. A shaped run left with one maker at claim keeps today's single-position path (null). A one-company debate is
     * argued as paths whatever its members: one member is its whole panel.
     */
    const shapeRun = shapeShape !== null && shapeSettings !== null && settings.debateShape != null
      && (effectiveMakerCount >= 2 || (oneCompany && shapeV2 !== null))
      ? Object.freeze({ shape: shapeShape, settings: shapeSettings, mapContractHash: settings.debateShape.mapContractHash })
      : null;
    /**
     * V4 start step, Task 53 (spec 2026-11-03 §4.3): a path debate argued as paths — its v2 sizes, when the shape is argued at all (two
     * makers or more, or a one-company debate; one maker left at claim keeps today's single position, as a v1 shape does). Null on every
     * other run.
     */
    const pathsShape: DebateShapeV2Input | null = shapeV2 !== null && shapeRun !== null ? shapeV2 : null;
    /**
     * Engine redesign R3 (spec 2026-10-15 §5): the map and its answer step — new shape only. The receipt counted ONE
     * answer check (R1d `sites.answerCheck`). A receipt that did not count it never sends it: the run stops before the map
     * (deviation 10). V4 start step, Task 53: a path debate has no map (its paths were chosen before Start), so no answer
     * check and none counted.
     */
    const engineMap = shapeRun !== null && pathsShape === null;
    if (pathsShape === null) {
      if (engineMapCheckUnbudgeted(engine, shapeRun !== null)) {
        throw new TypedDomainError("ENGINE_MAP_CHECK_UNBUDGETED", "The run's receipt does not count the map's answer check");
      }
    }
    /**
     * The answer writer's target (spec 2026-10-15 §3.2 notes): the length row's words for every debate with it (they win
     * over the shape's), else a shaped run's answer length (today's "about N words"), else none (today's v4 packet; pre-flight PF-C3.2).
     */
    const synthesisLength: RoleLength | null = lengthGuidance !== null
      ? Object.freeze({ answerWords: lengthGuidance.steps.answer_writer, ownWords: null, languageCode: run.argumentLanguageTag,
        charactersPerWord: lengthGuidance.charactersPerWord })
      : shapeRun === null ? null
        : Object.freeze({ answerWords: shapeRun.shape.answerWords, ownWords: null, languageCode: null,
          charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord });
    /** The answer checker's targets (spec 2026-10-15 §3.2): the writer's words and its own, only with the receipt's `length`. */
    const checkerLength: RoleLength | null = lengthGuidance === null ? null
      : Object.freeze({ answerWords: lengthGuidance.steps.answer_writer, ownWords: lengthGuidance.steps.answer_checker,
        languageCode: run.argumentLanguageTag, charactersPerWord: lengthGuidance.charactersPerWord });
    /**
     * Length guidance (spec 2026-10-15 §3.2): one step's target for a judge, panel or review call of this run, spread into
     * the call's input; nothing without the receipt's `length` (today's request, byte for byte).
     */
    const lengthGuideOf = (step: LengthGuidanceStep): Readonly<{ length?: LengthGuide }> =>
      lengthGuideFrom(lengthGuidance, step, run.argumentLanguageTag);
    /**
     * Question language (spec 2026-10-13 L6; P2L Task 17) — THE RUN'S LOCK, decided by its SHAPE RECEIPT
     * (`runQuestionLanguageLock`): a shaped receipt reads its stored tag and name back as a lock; a receipt without a
     * shape is never locked, whatever tag it stored, so every one of its calls keeps today's directive, fields and
     * reply check byte for byte. Ruling L-SHAPED-ONLY (final review I2): the RECEIPT decides, not `shapeRun`, so a
     * shaped run left with one maker at claim (today's single-position path) keeps the lock the API stored for it.
     * Computed before the map stage, whose root-0 room frames it (PF-L38). Every call of a locked run carries it: the
     * judge legs, root 0's room, the review, the panel, the writer and its reading, the checker and its reading, the
     * map (which reads the same stored pair itself) and the story.
     */
    const shapeLanguage: QuestionLanguage | null = runQuestionLanguageLock(shapeShape, run);
    const shapeLanguageInput = shapeLanguage === null ? {} : { questionLanguage: shapeLanguage };
    /**
     * V4 reading level (owner N6, 2026-10-29): the person's level, stored with the run's depth_params by the API, or null
     * (every V3 ask, every older run). Only the final writers read it: the answer writer and checker, the storyteller and
     * the story checker. Null: every one of their packets is today's, byte for byte.
     */
    const readingLevel: ReadingLevel | null = readingLevelOf(run.depthParams);
    /**
     * A15 (R5) and controller ruling A14 (carry 1): debaters come from distinct
     * makers. On an assigned run a POSITION member may answer only when no OTHER
     * POSITION seat holds its maker — read off the CLAIMED book, never off who
     * happened to answer earlier on this pass, so a resumed pass finds the same
     * members eligible at every root. RoleAssignmentSchema already forbids a
     * shared POSITION maker, runner-ups included; this keeps the law where the
     * call is made. The legacy book is not re-validated.
     */
    const positionMakerIsFree = (seat: RunSeat, member: SeatIdentity): boolean => !seatBook.assigned
      || seatBook.position.every((other) => other === seat
        || [other.main, other.runnerUp].every((rival) => rival === null || rival.maker !== member.maker));
    /**
     * A15 (R5): the member that actually wrote each root; its cross-exchanges are
     * that member's. A15d (controller carries 1 and 2) seeds it from the LEDGER
     * before the first root: a root an earlier pass answered starts with the
     * member that answered it (the root call itself prefers that slot through
     * `ledgerSeatRule`). A16c (carry 14b): the separate `restoredRootMembers`
     * map this seeding used to go through was written and never read.
     */
    const positionAnswerers = new Map<number, SeatMember>();
    /**
     * A16a (controller rulings on carry 1 and on the resume gaps) — what
     * EARLIER passes of this work item recorded under each seat-marked key of
     * the judge contract and of the two synthesis contracts (their keys never
     * collide): its attempts, the order of its latest answer (an `OK` row; a
     * refused answer is `FAILED`), and the rows a spent site cites. Filled from
     * the ledger before the first root; empty on a first pass and on the legacy
     * book.
     */
    type SeatKeyRow = Awaited<ReturnType<LedgerRepository["readSeatMarkedModelCalls"]>>[number];
    const seatKeyHistory = new Map<string, {
      readonly attempts: number;
      readonly lastAnsweredAt: number | null;
      /**
       * A16c (controller carry 14a): the routes that ACTUALLY answered or
       * attempted under this key — the rows' actors. A cross-exchange keeps the
       * one key it holds when its root's writer changes, so a key's marker is
       * never read as who ran there.
       */
      readonly actors: ReadonlySet<string>;
      /** The key's latest row with an attempt id, and its latest failed one, each with its ledger order. */
      readonly latest: { readonly row: SeatKeyRow; readonly at: number } | null;
      readonly latestFailure: { readonly row: SeatKeyRow; readonly at: number } | null;
    }>();
    const seatKeyOf = (baseKey: string, member: SeatMember): string =>
      seatCallSiteKey(baseKey, member.pinnedAs === "MAIN" ? "main" : "runnerUp");
    /**
     * A16a (controller rulings on carry 1 and on the resume gaps) — A15d's root
     * restoration, for EVERY seat site of the judge and synthesis contracts. The
     * seat caller's down marks live in memory only, so without this a resumed
     * pass would try a site's main first again after the runner-up took the
     * site over, and meet the main's spent key (`CALL_BUDGET_EXHAUSTED`). From
     * the ledger instead, among the members the call's own rule allows:
     *  · a slot that ANSWERED the site and can still be called (fewer than
     *    `bound` attempts) is PREFERRED — tried first, with the other member
     *    still its backup (A16a fix round 1: a preference, never a filter, so an
     *    outage on the restored slot moves the site to its backup as R4 says);
     *  · a slot at or over `bound` is never tried while another slot can still
     *    be called — a finished switch stays made, and a spent main hands the
     *    site to an untried runner-up as carry 6 does.
     * `bound` is the site's first-sequence allowance (`judge`, or the synthesis
     * role's). It restricts a two-member seat only, and only when a member
     * remains; A15d's carry-6 hand-off and carry-3 check are untouched, and the
     * per-key caps keep a cooldown site within 2j + f. `baseKeyOf` is the
     * member's key before its seat marker (the panel names the answering route
     * in its key).
     */
    const ledgerSeatRule = (
      seat: RunSeat,
      baseKeyOf: (member: SeatMember) => string,
      allowed: (member: SeatMember) => boolean,
      bound: number
    ): { readonly eligible: (member: SeatMember) => boolean; readonly prefer?: SeatSlot } => {
      const everyone = { eligible: () => true };
      if (!seatBook.assigned || seat.runnerUp === null) return everyone;
      const members = [seat.main, seat.runnerUp].filter(allowed);
      const historyOf = (member: SeatMember) => seatKeyHistory.get(seatKeyOf(baseKeyOf(member), member));
      const answeredAt = (member: SeatMember): number => historyOf(member)?.lastAnsweredAt ?? -1;
      const callable = members.filter((member) => (historyOf(member)?.attempts ?? 0) < bound);
      const answered = callable.filter((member) => answeredAt(member) >= 0)
        .sort((left, right) => answeredAt(right) - answeredAt(left))[0];
      const eligible = callable.length > 0 && callable.length < members.length
        ? (member: SeatMember): boolean => callable.some((usable) => usable.pinnedAs === member.pinnedAs)
        : everyone.eligible;
      return answered === undefined ? { eligible } : { eligible, prefer: answered.pinnedAs };
    };
    /**
     * A16a (controller ruling on resume gap 2) — whether EVERY member a site's
     * call may use was already at or over `bound` on an earlier pass, so the
     * site can make no call; null otherwise. The site then reaches today's clean
     * halt (a judge site) or terminal (roots 0/1, a synthesis site) instead of a
     * `CALL_BUDGET_EXHAUSTED` crash. A16a fix round 1: `failure` is the latest
     * FAILED or TIMED_OUT row of those keys, cited with its OWN outcome by a
     * halt, and null when they hold no failure at all (every attempt answered):
     * a halt names a transport outcome, and the database admits only those two,
     * so such a site is never halted on a made-up one. `latest` is the keys'
     * latest row; a terminal cites `failure ?? latest` (A16c, controller carry
     * 14c: an OK row would settle a FAILED work item on an answer's attempt).
     */
    const spentSiteRow = (slots: readonly SeatSlot[], baseKey: string, bound: number): {
      readonly failure: (SeatKeyRow & { readonly outcome: "FAILED" | "TIMED_OUT" }) | null;
      readonly latest: SeatKeyRow;
    } | null => {
      if (!seatBook.assigned || slots.length === 0) return null;
      const histories = slots.map((slot) => seatKeyHistory.get(seatCallSiteKey(baseKey, slot === "MAIN" ? "main" : "runnerUp")));
      if (histories.some((history) => (history?.attempts ?? 0) < bound)) return null;
      const latestOf = (pick: "latest" | "latestFailure") => histories
        .map((history) => history?.[pick] ?? null)
        .filter((entry): entry is { readonly row: SeatKeyRow; readonly at: number } => entry !== null)
        .sort((left, right) => right.at - left.at)[0]?.row ?? null;
      const latest = latestOf("latest");
      if (latest === null) return null;
      const failed = latestOf("latestFailure");
      return {
        failure: failed === null || failed.outcome === "OK" ? null : { ...failed, outcome: failed.outcome },
        latest
      };
    };
    const membersOf = (seat: RunSeat): readonly SeatMember[] =>
      seat.runnerUp === null ? [seat.main] : [seat.main, seat.runnerUp];
    /**
     * Model scorecard A16c (controller carries 8c, 13 and 14a) — the switch a
     * RESUMED pass makes through the ledger rather than inside a call. It exists
     * when the member R3's split plans for the site (`plannedSeatSlot`) is one
     * the call's fairness rule allows but the LEDGER bars (`eligible`: carry 6's
     * spent slot, or `ledgerSeatRule`'s slot at its bound), and the other member
     * can answer and never ran at the site on an earlier pass. "Ran" is read off
     * the rows' ACTORS (carry 14a), never a key's marker. When the other member
     * DID run there, an earlier pass already switched the site and told the
     * stream; this pass only re-asks the member that answered (node ids are
     * rebuilt), so there is no second switch to record (carry 13) — the answer
     * still discloses the stand-in from who answered (`BackupAnswer`).
     *
     * WHY READING THE ACTORS AND READING THE MARKER AGREE (fix round 1,
     * Minor 3 — keep the actor read; the `ran-by-marker` mutant survives for
     * exactly this reason). For ONE claim shape the two are the same fact:
     * a member always records under its OWN slot's marker (`keyOf` in
     * run-seats.ts), RoleAssignmentSchema forbids one route twice in a role,
     * and the one seat that keeps an older marker — a cross-exchange, which
     * follows its root's writer — has no runner-up, so it never reaches this
     * function. "The other member's route ran at the site" is then "the other
     * member's key holds rows". They part only when the claim SHAPE flips
     * between passes: a role that fell back to the debaters on one pass and not
     * on the next (or the reverse) leaves a site key such as `…:seat:main`
     * holding ANOTHER seat's route. Neither reading is exact there: if that
     * debater's route is this seat's runner-up, the actor read sees it as "ran
     * here" and suppresses a real move, while the marker read would count the
     * debater's rows against the wrong member. Only the progress stream is at
     * stake — the answer's disclosure counts who answered on this pass — and
     * the per-key caps still bound the site.
     */
    const newLedgerMove = (input: {
      readonly seat: RunSeat;
      readonly siteKey: string;
      readonly baseKeyOf: (member: SeatMember) => string;
      readonly fair: (candidate: SeatIdentity) => boolean;
      readonly eligible: (member: SeatMember) => boolean;
      readonly ordinal?: number;
    }): LedgerSeatMove | undefined => {
      const { seat } = input;
      if (!seatBook.assigned || seat.runnerUp === null) return undefined;
      const plannedSlot = plannedSeatSlot(seat, input.siteKey, {
        runId: run.runId, ...(input.ordinal === undefined ? {} : { ordinal: input.ordinal })
      });
      const planned = plannedSlot === seat.main.pinnedAs ? seat.main : seat.runnerUp;
      const other = planned === seat.main ? seat.runnerUp : seat.main;
      if (!input.fair(planned) || !input.fair(other) || input.eligible(planned) || !input.eligible(other)) return undefined;
      const otherRanHere = [planned, other].some((member) =>
        seatKeyHistory.get(seatKeyOf(input.baseKeyOf(member), member))?.actors.has(other.providerRef) === true);
      return otherRanHere
        ? undefined
        : Object.freeze({ from: plannedSlot, callSiteKey: seatKeyOf(input.baseKeyOf(planned), planned) });
    };
    /**
     * A15: who may answer ONE seat call at `siteKey` on this pass — the call's
     * own fairness rule, minus a member whose key the preflight found spent
     * (carry 6), then the ledger's record of earlier passes (A16a,
     * `ledgerSeatRule`). `seatMember` is the member the seat caller will call
     * first; it is undefined on the legacy book, which keeps today's cooldown
     * path, and null when no member can be called. A16a (resume gap 2): when
     * every usable key is already spent, `spent` is the row the site cites and
     * the site halts through `spentSiteHalts` without a call. A16c: the options
     * also carry the fairness rule alone (`fair`), so a member it bars is never
     * counted as a stand-in, and the switch the ledger itself makes, `newLedgerMove`.
     */
    const seatCallPlan = (seat: RunSeat, siteKey: string, rule?: (candidate: SeatIdentity) => boolean) => {
      const judgeAttempts = settings.judgeBound.maxAttempts;
      const fair = (candidate: SeatIdentity): boolean => rule === undefined || rule(candidate);
      const allowed = (member: SeatMember): boolean => fair(member) && spentSeatSlots.get(siteKey) !== member.pinnedAs;
      const fromLedger = ledgerSeatRule(seat, () => siteKey, allowed, judgeAttempts);
      const eligible = (member: SeatMember): boolean => allowed(member) && fromLedger.eligible(member);
      const ledgerMove = newLedgerMove({ seat, siteKey, baseKeyOf: () => siteKey, fair, eligible });
      // What every seat call at this site passes: who may answer, and the slot a resumed pass prefers.
      const options = Object.freeze({
        eligible,
        fair,
        ...(fromLedger.prefer === undefined ? {} : { prefer: fromLedger.prefer }),
        ...(ledgerMove === undefined ? {} : { ledgerMove })
      });
      const spent = spentSiteRow(membersOf(seat).filter(eligible).map((member) => member.pinnedAs), siteKey, judgeAttempts);
      // A16a fix round 1: a halt cites a real failure with its own outcome; a site whose spent
      // keys hold none keeps the gateway's refusal rather than a halt on a made-up outcome.
      const halts = spent !== null && spent.failure !== null;
      if (halts) {
        spentSiteHalts.set(siteKey, { outcome: spent.failure!.outcome, ledgerEntryRef: spent.failure!.ledgerEntryRef });
      }
      return Object.freeze({
        ...options,
        options,
        spent,
        seatMember: !seatBook.assigned ? undefined : halts ? null : seatCaller.plan(seat, siteKey, options),
        /** The member the site's post-cooldown retry goes to, asked between the sequences (A15d carry 3). */
        retryMember: () => (seatBook.assigned ? seatCaller.plan(seat, siteKey, options) : null)
      });
    };
    // A16a fix round 1: the root a resumed pass restores is PREFERRED through the
    // ledger rule (`seatCallPlan`'s `prefer`), no longer a filter, so its seat
    // keeps its backup; the ledger read still seeds `positionAnswerers`.
    const positionRule = (seat: RunSeat) => (member: SeatIdentity): boolean => positionMakerIsFree(seat, member);
    /**
     * R22 (owner ruling 2026-10-29, "Backup AI takes the seat") — WHO MAY WRITE A ROOT POSITION WHOSE ANSWER WAS REFUSED
     * AFTER EVERY REPAIR: the seat's other member (its backup, which the root's own fairness rule already allows), when it
     * is of another maker and does not sit out the rest of the run (the preview's sit-out book). The member that answers
     * is the root's author for every later step (`positionAnswerers`, the node's maker), and the answer discloses it with
     * BACKUP-MODEL-USED. A seat with no such member (every legacy book: no runner-up) keeps today's rule: the refusal
     * fails the debate.
     */
    const positionBackup = (backup: SeatMember, refused: SeatMember): boolean =>
      backup.maker !== refused.maker && sitOut?.sitsOut(backup.providerRef) !== true;
    /** Final review M-1: a shaped root's maker bar narrows its POSITION rule (main and backup); none is today's rule. */
    const positionSeatRule = (seat: RunSeat, bar?: (member: Readonly<{ maker: string }>) => boolean) => bar === undefined
      ? positionRule(seat) : (member: SeatIdentity): boolean => positionRule(seat)(member) && bar(member);
    /**
     * Model scorecard A16c (controller carries 12 and 16) — THE SYNTHESIS SEATS
     * TAKE PART IN R3's 80-20 SPLIT, through the same site-pure ordinal every
     * other seat call reads (`seatSiteOrdinal`), hashed over the role's
     * RUN-LEVEL site — `COMPOSER:SYNTHESIZER` / `POST_COMPOSE_R9:EVALUATOR`, the
     * sites the serve chain's role controls are planned at — rather than a
     * round's own key. The writer and the checker are called once per ROUND, so
     * a per-round ordinal would flip identities mid-loop; one ordinal per run and
     * role makes a whole debate's synthesis use either the main or the runner-up
     * (R3), the same one on every resumed pass. Excluding them would make their
     * runner-ups backups only and silently drop the diversity the assignment
     * pinned for them. There is no second ordinal path (no run-wide hash, no
     * call index, no per-POSITION hash).
     */
    const synthesisOrdinal = (seat: RunSeat): number => seatSiteOrdinal({
      runId: run.runId,
      role: seat.role,
      pinnedSeatIndex: seat.pinnedSeatIndex,
      callSiteKey: seat.role === "ANSWER_CHECKER" ? "POST_COMPOSE_R9:EVALUATOR" : "COMPOSER:SYNTHESIZER"
    });
    /**
     * A16a (controller ruling on resume gap 1; fix round 1): who may answer a
     * synthesis site on this pass, and the slot it prefers — the ledger's record
     * of earlier passes, against the role's own sealed bound (`ledgerSeatRule`). At a site no slot can answer
     * every member is eligible: the call is refused for its spent allowance and
     * the answer's backups take it (`callServeRoleWithBackups`).
     */
    const synthesisSeatOptions = (role: "SYNTHESIZER" | "EVALUATOR", seat: RunSeat, siteKey: string) => {
      const rule = ledgerSeatRule(seat, () => siteKey, () => true, role === "SYNTHESIZER"
        ? settings.synthesisRolePolicy.synthesizerBound.maxAttempts
        : settings.synthesisRolePolicy.evaluatorBound.maxAttempts);
      const ordinal = synthesisOrdinal(seat);
      // A16c (carry 8c): a spent main's synthesis handed to its backup on a resumed pass is a switch.
      const ledgerMove = newLedgerMove({ seat, siteKey, baseKeyOf: () => siteKey, fair: () => true, eligible: rule.eligible, ordinal });
      return {
        ordinal,
        eligible: rule.eligible,
        ...(rule.prefer === undefined ? {} : { prefer: rule.prefer }),
        ...(ledgerMove === undefined ? {} : { ledgerMove })
      };
    };
    const panelPolicy = settings.panelPolicy;
    /**
     * Grouped panel scoring (PER_PATH; apps/runner/src/panel-path-batch.ts): set when a path debate's arguing starts and its
     * calls run together, so each path's round is scored by one call per grading model; null on every other run, whose
     * panels are one call per argument and model, as always.
     */
    let panelPathBatch: PanelPathBatcher<SeatMember> | null = null;
    // S2-2 / J13(b): one record per node whose panel degraded, bound to the node the
    // graph minted — the same discipline `bindWayOfKnowingDowngrade` follows. Declared
    // here because BOTH judgement producers (root and child) append to it.
    const panelDegradations: PanelDegradationRecord[] = [];
    // Debate shape (spec §3.3 step 6): one entry per node whose panel the close-call extension widened, bound to the
    // node it extended (root 0's included: `saveAuthored` saves it too). Task 14 turns them into
    // PANEL-CLOSE-CALL-EXTENDED records; always empty on today's run.
    const closeCallExtensions: { readonly nodeId: string; readonly added: number }[] = [];

    /**
     * S2-2 / T3 — the judge panel for ONE authored node.
     *
     * Every OTHER healthy maker assesses the node; the author's own assessment
     * is one member. The author is handed to `runJudgePanel` as a member too,
     * so the FX-HR-H6 producer bulkhead is exercised by the code that owns it
     * and leaves a recorded note, rather than being pre-filtered away here.
     *
     * Ruling R32: the members are asked one at a time — today's panel, byte
     * for byte — unless this debate's calls run together (`callsRunTogether`:
     * its lane admits more than one call), when every member is asked at once
     * and the answers are read in member order.
     *
     * S4-1: this is node-local and is NOT the cross-maker review call — the
     * review leg (edge measurement) stays exactly where it was.
     *
     * Panel legs live in their OWN `PANEL:` call-site namespace. They are not
     * authoring legs and must never be counted as one: the expansion-leg
     * enumerations key off `JUDGE:%:root%`, so a panel call that borrowed the
     * `JUDGE:` prefix would silently join that set.
     */
    const runNodePanel = async (input: {
      readonly authorMaker: string;
      readonly authorProviderRef: string;
      readonly authorJudgementRef: string;
      readonly authorAssessment: JudgeAssessment;
      readonly claimType: ClaimType;
      readonly statement: string;
      /** Decision 10: the graded point's way of knowing and locator, so the panel reads the extract it cites. */
      readonly cites?: Readonly<{ wayOfKnowing: string; locator: string | null }>;
      readonly callSiteKey: string;
      readonly questionLine: string;
      /**
       * Grouped panel scoring: the node's plan position, so its panel joins its path's round when the debate scores per path
       * (`panelPathBatch`); absent, or in no group, its panel is one call per grading model, as always.
       */
      readonly position?: number;
      /**
       * Task M2 (spec §14.4.1): what a run-level spend stop raised by a panel
       * member does — see `panelSpendStop`. "AUTHOR_ONLY" on the first root's
       * panel only; "TRAVEL" on every other node's panel.
       */
      readonly onSpendStop: PanelSpendStopRule;
    }): Promise<{
      readonly selectedJudgementRef: string;
      readonly tau: number;
      readonly selectionScore: number;
      readonly rule: HonestSelectionRule;
      readonly dispersion: number | null;
      readonly panelContractHashes: readonly string[];
      readonly disagreement: Readonly<Record<string, unknown>>;
      /**
       * J13(b): the canonical degradation marks this node earned, returned TYPED so the
       * caller can bind them to the node the graph mints. Reading them back out of the
       * untyped receipt JSON would be the facsimile pattern this mint exists to end.
       */
      readonly marks: readonly PanelDegradationMark[];
      readonly panelFailureReason: string | null;
      /**
       * Task M2: the stop that cut this panel short, for the caller to record;
       * `null` on every panel that ran to its end. Only an "AUTHOR_ONLY" panel
       * can return one.
       */
      readonly spendStop: EnvelopeStopKind | null;
      /** Debate shape (spec §3.3 step 6): the members the close-call extension called and heard (0: none; always 0 today). */
      readonly closeCallAdded: number;
    }> => {
      const judgeContractHash = settings.judgeContractHash;
      // Engine redesign R2 (INTERFACE §6.2): the selection rule names the engine row, on the register version and
      // source today's rule was read from (the receipt carries no register version). Built in engine-reduce.ts so this
      // file never names the engine row (runner-engine-wiring.test.ts, R1d).
      const honestRule = engineHonestSelectionRule(judgementPolicy.selectionRule);

      // S2-2: the walking-skeleton literal is reachable at M=1 ONLY. No other company to grade (a one-company debate, or one company
      // left): its author's own grade, as M=1's, and no grader is ever asked.
      if (noOtherCompany) {
        // Engine redesign R2 (spec §4.2 item 5): a one-maker debate rests on its author's honest grade, the last resort,
        // disclosed as a one-maker debate is (the single-lineage band cap), never as a degraded panel: there is no
        // panel here, and no panel rows to step a band down with.
        const author = honestAuthorOnly({
          authorJudgementRef: input.authorJudgementRef, authorMaker: input.authorMaker,
          authorAssessment: input.authorAssessment, engine, rule: honestRule
        });
        return Object.freeze({
          selectedJudgementRef: author.selectedJudgementRef,
          tau: author.tau,
          selectionScore: author.selectionScore,
          rule: author.rule,
          dispersion: null,
          panelContractHashes: Object.freeze([judgeContractHash]),
          disagreement: Object.freeze({ ...createUnmeasuredDisagreement(), honest: author.honest }),
          marks: Object.freeze([]),
          panelFailureReason: null,
          spendStop: null,
          closeCallAdded: 0
        });
      }
      if (panelPolicy === undefined) {
        // Unreachable: the M>=2 loud stop above rejects this deployment before the
        // work item is claimed. Kept as a typed defence so the missing-row condition
        // can never re-acquire a degraded, proceeding shape (J12).
        throw new TypedDomainError(
          "PANEL_WEIGHTING_UNRESOLVED",
          "J12: a multi-maker run reached the panel without the sealed T16 panel-weighting rows"
        );
      }

      // A15 (R5): the panel is the JUDGE seats. A seat whose every member is the
      // author's own maker is still handed over — under its main's maker and
      // route — so runJudgePanel records the FX-HR-H6 refusal exactly as it
      // always has. The seats that CAN judge are capped at `panel_size - 1` per
      // node, the panel basis (PANEL_SIZE_MINUS_ONE) the frozen ceiling was
      // minted for; on the legacy book the cap never binds.
      //
      // A15d (controller carry 9): "not the author" is the author's MAKER, not
      // its route — FX-HR-H6 is "no maker grades its own artifact", as A15c's
      // runJudgePanel and the database enforce it — so the seat caller never
      // pays for a call the panel would refuse, and a seat whose main shares the
      // author's maker is answered by its runner-up instead of being lost.
      const notTheAuthor = (member: SeatIdentity): boolean => member.maker !== input.authorMaker;
      // Debate shape (spec §3.3 step 6): a shaped run asks J graders per node (never more than the makers who are not
      // the author); today's run keeps today's cap.
      const panelCallCap = shapeRun === null
        ? Math.max(effectiveMakerCount, envelopeBasis.panelSize) - 1
        : Math.min(shapeRun.shape.graders, effectiveMakerCount - 1);
      const panelKeyFor = (member: SeatMember): string => `${input.callSiteKey}:${member.providerRef}`;
      // Run resilience (spec 2026-10-12, fix (d)): a member that sits out the rest of the run has no panel seat; it
      // is disclosed once, on the answer (RUN_PANEL_REVISED), not as a failed seat on every node.
      const plannedSeats = seatBook.judge.filter((seat) => !seatSitsOut(seat)).map((seat) => {
        // A16a (controller ruling on carry 1; fix round 1): a panel site a slot
        // answered on an earlier pass is PREFERRED for that slot again, and the
        // other member stays its backup (`ledgerSeatRule`).
        const fromLedger = ledgerSeatRule(seat, panelKeyFor, notTheAuthor, settings.judgeBound.maxAttempts);
        const eligible = (member: SeatMember): boolean => notTheAuthor(member) && fromLedger.eligible(member);
        // A16c: the author rule alone (`fair`), so a member it bars is never a stand-in, and the
        // ledger's own switch at this panel site (carry 8c), keyed by each member's route.
        const ledgerMove = newLedgerMove({
          seat, siteKey: input.callSiteKey, baseKeyOf: panelKeyFor, fair: notTheAuthor, eligible
        });
        const panelOptions = {
          eligible,
          fair: notTheAuthor,
          ...(fromLedger.prefer === undefined ? {} : { prefer: fromLedger.prefer }),
          ...(ledgerMove === undefined ? {} : { ledgerMove })
        };
        return { seat, panelOptions, planned: seatCaller.plan(seat, input.callSiteKey, panelOptions) };
      });
      // Final review I2: the `panelCallCap` seats this node calls, going round the
      // judge seats from a SITE-PURE offset (`seatRotationOffset`: run, role, base
      // key), never always the first ones — so across nodes every seat the drawer
      // lists judges, and a resumed pass calls the same seats at every node. The
      // per-node count is unchanged (DR-184-v5), and on the legacy book the cap
      // never binds, so every eligible seat is called there exactly as before.
      const calledSeats = rotatedSeatSelection(
        plannedSeats.map((entry) => entry.planned !== null),
        panelCallCap,
        seatRotationOffset({ runId: run.runId, role: "JUDGE", callSiteKey: input.callSiteKey })
      );
      type PlannedPanelSeat = (typeof plannedSeats)[number];
      // One called seat's panel member — the base panel's and, on a shaped run, the close-call extension's.
      const memberFor = (
        seat: PlannedPanelSeat["seat"],
        panelOptions: PlannedPanelSeat["panelOptions"],
        planned: NonNullable<PlannedPanelSeat["planned"]>,
        grouped: ReadonlyMap<string, PanelPathAnswer> | null = null
      ) => ({
        memberRole: planned.maker,
        actorRef: planned.providerRef,
        contractHash: judgeContractHash,
        judge: async () => {
          // Grouped panel scoring: this model's voice from its path's grouped call, or the stop that ended that call. A model the
          // grouped call did not score usably (none here) is asked below, today's single call with its own record.
          const fromPath = grouped?.get(planned.providerRef);
          if (fromPath?.kind === "STOPPED") throw fromPath.error;
          if (fromPath?.kind === "ASSESSED") {
            return { judgementRef: fromPath.judgementRef, assessment: fromPath.assessment, actorRef: planned.providerRef, memberRole: planned.maker };
          }
          const answered = await seatCaller.callSeat({
            seat,
            callSiteKey: input.callSiteKey,
            ...panelOptions,
            keyFor: panelKeyFor,
            call: (member, callSiteKey) => member.judge.assess({
              runId: run.runId,
              subjectItemId: claimed.workItemId,
              callSiteKey,
              questionLine: input.questionLine,
              argumentLanguageName: run.argumentLanguageName,
              ...shapeLanguageInput,
              ...lengthGuideOf("judge_panel"),
              statement: input.statement,
              ...(input.cites === undefined ? {} : webPanelInput(webPacks, { nodeId: input.callSiteKey, ...input.cites }, lengthGuidance !== null)),
              authorMaker: input.authorMaker,
              providerRef: member.providerRef,
              contractHash: judgeContractHash,
              bound: guidedCallBound(settings.judgeBound, "judge_panel", lengthGuidance)
            })
          });
          // A15c (controller carry 7): the member that ANSWERED, route and
          // maker together — never one without the other.
          return {
            judgementRef: answered.value.judgementRef,
            assessment: answered.value.assessment,
            actorRef: answered.member.providerRef,
            memberRole: answered.member.maker
          };
        }
      });
      // Task 11 fix round 1 (controller ruling T11-M): on a shaped run, the makers seated on this node's called seats —
      // a seat's backup never repeats one of them, nor the author's (`shapeDistinctMakerOptions`). Unused today.
      const calledMakers = plannedSeats.flatMap((entry, index) =>
        calledSeats[index] === true && entry.planned !== null ? [entry.planned.maker] : []);
      // Grouped panel scoring (PER_PATH): the node's request joins its path's round; the panel goes on once that round's grouped
      // calls answered. Every model it would call is named, so the grouped calls ask exactly today's voices.
      const grouped = input.position === undefined || panelPathBatch === null ? null : await panelPathBatch.arrive(input.position, {
        node: { key: input.callSiteKey, statement: input.statement,
          ...(input.cites === undefined ? {} : webPanelInput(webPacks, { nodeId: input.callSiteKey, ...input.cites }, lengthGuidance !== null)) },
        graders: plannedSeats.flatMap((entry, index) =>
          calledSeats[index] === true && entry.planned !== null ? [{ providerRef: entry.planned.providerRef, member: entry.planned }] : [])
      });
      const panelMembers = plannedSeats.flatMap(({ seat, panelOptions, planned }, seatPosition) => {
        if (planned === null) {
          return [{
            memberRole: seat.main.maker,
            actorRef: seat.main.providerRef,
            contractHash: judgeContractHash,
            judge: async (): Promise<never> => {
              throw new TypedDomainError(
                "PRODUCER_GRADING_FORBIDDEN",
                `${seat.role} seat ${String(seat.pinnedSeatIndex)} holds only the author's own maker`
              );
            }
          }];
        }
        if (calledSeats[seatPosition] !== true) return [];
        return [memberFor(seat, shapeDistinctMakerOptions(panelOptions, shapeRun === null
          ? null
          : { ownMaker: planned.maker, taken: new Set([input.authorMaker, ...calledMakers]) }), planned, grouped)];
      });
      // Decision 12 (run-replay.ts, THE HAND-OVER RULE): one panel is one step, so it never weighs two releases' wording.
      replayBook.openStep(plannedSeats.flatMap((entry, seatPosition) => calledSeats[seatPosition] === true && entry.planned !== null
        ? [{ callSiteKey: `${input.callSiteKey}:${entry.planned.providerRef}`, providerRef: entry.planned.providerRef }] : []),
      judgeContractHash);
      const panel = await runJudgePanel({
        artifactProducerRef: input.authorProviderRef,
        primary: {
          judgementRef: input.authorJudgementRef,
          assessment: input.authorAssessment,
          memberRole: input.authorMaker
        },
        members: panelMembers,
        // Ruling R32: one member at a time on today's serial path; all at once
        // only when this debate's lane admits more than one call.
        askTogether: callsRunTogether,
        // Task M2: only the first root's panel keeps the voices it heard when a
        // spend stop cuts it short; every other panel lets the stop travel.
        onRunLevelSpendStop: input.onSpendStop === "AUTHOR_ONLY" ? "RETURN_HEARD" : "RETHROW",
        // B9 (budget spec §2.9, the Panel seats row): with cheaper models on, a
        // seat refused for money is left out as a failed seat is, on EVERY panel
        // (root 0's included), and the panel carries on; the attempt ceiling and
        // a vendor with no usage keep the rule above. It never sets
        // runBodyBudgetStop: the next authoring call gets its own (free) fallback
        // try, and the arguing stops only when a movable call fits no maker.
        leaveOutMoneyRefusedSeats: settings.bodyCostFallback === true
      });
      /**
       * Task M2 — THE FIRST ROOT'S PANEL, CUT SHORT BY A SPEND STOP.
       *
       * The panel returned what it had gathered: the author, every member
       * voice already heard (and paid for), and every note — asked one at a
       * time, it ended where the stop stood; asked together (ruling R32), every
       * voice that came back around the stop is kept. They go through the SAME reduction as any panel whose remaining
       * members could not speak, so the disclosure is the existing one:
       *
       *  · one or more member voices heard -> selection over the author and
       *    those voices, PANEL-PARTIAL, exactly as a member failure degrades
       *    the panel (no single-voice step-down);
       *  · none heard -> the author alone (the honest median falls back to
       *    the author's own grade), with the single-voice disclosure and its
       *    step-down.
       *
       * Either way the stop is handed back for the caller to record.
       */
      const spendStop = Object.hasOwn(panel, "stoppedBy")
        ? panelSpendStop(panel.stoppedBy, input.onSpendStop)
        : null;
      if (Object.hasOwn(panel, "stoppedBy") && spendStop === null) throw panel.stoppedBy;

      // Engine redesign R2 (spec §4.2, INTERFACE §6.2): the voices heard are reduced by the honest median (engine-reduce.ts),
      // as one local function: the close-call extension below re-reduces every voice heard through it, so its extras enter
      // the median too.
      const reduceHeard = (voices: typeof panel.judgements) => reduceHonest({
        voices, authorJudgementRef: input.authorJudgementRef, engine, panel: panelPolicy,
        earnedWeight: judgementPolicy.earnedWeight, rule: honestRule
      });
      let reduced = reduceHeard(panel.judgements);
      /** The base panel's own reduction (J graders), before any close-call extra: what its degradation marks read. */
      const baseReduced = reduced;

      // Debate shape (spec §3.3 step 6; §6: the highest-voice rule is unchanged) — THE CLOSE-CALL EXTENSION. A
      // measured spread at or above the disagreement threshold calls up to E more graders, of makers neither the
      // author's nor already called at this node; their voices come AFTER every voice heard and the node is reduced
      // again. Never on today's run (`shapeRun === null`).
      let heard = panel.judgements;
      let notes = panel.notes;
      let closeCallAdded = 0;
      let closeCallStop: EnvelopeStopKind | null = null;
      const firstDispersion = reduced.dispersion.kind === "MEASURED" ? reduced.dispersion.value : null;
      if (shapeRun !== null && spendStop === null
        && shapeCloseCallFires(firstDispersion, panelPolicy.disagreementThreshold, shapeRun.shape.closeCallExtraGraders)) {
        // Pre-flight PF-B34: every maker already CALLED at this node — the ones heard and the ones that failed — so no
        // panel key (`PANEL:<node>:<providerRef>`, `panelKeyFor`) is ever asked twice.
        const onPanelMakers = [...heard.map((entry) => entry.memberRole), ...calledMakers];
        const extraSeats = shapeCloseCallExtraSeats({
          seatMakers: plannedSeats.map((entry) => entry.planned?.maker ?? null),
          called: calledSeats,
          authorMaker: input.authorMaker,
          onPanelMakers,
          extra: shapeRun.shape.closeCallExtraGraders,
          offset: seatRotationOffset({ runId: run.runId, role: "JUDGE", callSiteKey: `${input.callSiteKey}:close-call` })
        });
        if (extraSeats.length > 0) {
          const extension = await runJudgePanel({
            artifactProducerRef: input.authorProviderRef,
            primary: { judgementRef: input.authorJudgementRef, assessment: input.authorAssessment, memberRole: input.authorMaker },
            // Fix round 1 (owner ruling: graders from other makers): an extra seat's backup never repeats a maker already
            // on this node — the author's, one heard or called, or another extra seat's.
            members: extraSeats.map((index) => {
              const extra = plannedSeats[index]!;
              const taken = new Set([input.authorMaker, ...onPanelMakers, ...extraSeats.map((other) => plannedSeats[other]!.planned!.maker)]);
              return memberFor(extra.seat, shapeDistinctMakerOptions(extra.panelOptions, { ownMaker: extra.planned!.maker, taken }), extra.planned!);
            }),
            askTogether: callsRunTogether,
            // Pre-flight PF-B32 (law: always an answer): the SAME rule as the base panel — root 0's panel (AUTHOR_ONLY)
            // keeps what its extension heard and gets the stop back; every other panel lets it travel. Written "TRAVEL"
            // first on purpose: tests/architecture/v28-serve-decision-wiring.test.ts pins the base panel's own mapping
            // text exactly ONCE in this file (PANEL_STOP_MAPPING).
            onRunLevelSpendStop: input.onSpendStop === "TRAVEL" ? "RETHROW" : "RETURN_HEARD",
            leaveOutMoneyRefusedSeats: settings.bodyCostFallback === true
          });
          // The author is judgements[0] of both runs: kept once. The extras come AFTER every voice already heard. A stop
          // the extension handed back is classified by the base panel's own rule, or rethrown (shapeCloseCallFold).
          const folded = shapeCloseCallFold({ heard, notes, extension, stopOf: (error) => panelSpendStop(error, input.onSpendStop) });
          heard = folded.heard;
          notes = folded.notes;
          const heardExtras = folded.added;
          closeCallStop = folded.spendStop;
          if (heardExtras > 0) reduced = reduceHeard(heard);
          // Controller ruling T14-P: the extension's count is the extras that REDUCED (a heard extra the reduction
          // could not use is not a voice on this node), never the extras merely heard.
          closeCallAdded = reduced.reducedMembers.length - baseReduced.reducedMembers.length;
        }
      }
      // Pre-flight PF-B32: the stop that cut this panel short — the base panel's, else its extension's.
      const panelStop = spendStop ?? closeCallStop;
      const { reducedMembers, dispersion, weighted, selection } = reduced;
      /** The honest grades, median and source (INTERFACE §6.2). */
      const honestRecord = reduced.honest;

      // confirm-item 5. The author is always judgement[0]; every other entry is
      // a non-author voice that actually parsed.
      const nonAuthorVoices = reducedMembers.length - 1;
      // A15d (controller carry 10): a paid voice the panel refused after the
      // call is lost exactly as a failed member is, and is disclosed with it.
      // Controller ruling T14-P (debate shape): the degradation is the BASE panel's — an optional close-call extra that
      // failed, or a stop its extension met, never marks a complete J panel PANEL-PARTIAL (the extension is an extra;
      // what it added shows on its PANEL-CLOSE-CALL-EXTENDED record's count). Without an extension (every unshaped
      // run) the base panel IS the panel: today's marks, byte for byte.
      const { marks, panelFailureReason } = panelDegradationOf(baseReduced.reducedMembers.length - 1, panel.notes, spendStop);

      const candidateBand = settings.servePolicy?.candidateConfidenceBand ?? null;
      const steppedDownBand = candidateBand === null
        ? null
        : panelPolicy.oneStepDown[candidateBand] ?? null;
      // A single surviving voice steps the band down one place in the sealed
      // vocabulary; a measured spread at or above the sealed threshold fires
      // the declared disagreement. Either way the downgrade is DECLARED, never
      // computed from a value this file carries.
      const disagreementFires = nonAuthorVoices === 0
        || (dispersion.kind === "MEASURED" && dispersion.value >= panelPolicy.disagreementThreshold);
      const declared = applyDeclaredDisagreement({
        fires: disagreementFires && candidateBand !== null && steppedDownBand !== null,
        predicateRef: panelPolicy.sourceRefs.disagreementThreshold ?? panelPolicy.unmappedReason,
        observationRef: panelPolicy.sourceRefs.dispersionScale ?? panelPolicy.unmappedReason,
        certaintyBand: candidateBand,
        downgradedBand: steppedDownBand
      });

      return Object.freeze({
        marks: Object.freeze([...marks]),
        panelFailureReason,
        selectedJudgementRef: selection.selectedJudgementRef,
        tau: selection.tau,
        selectionScore: selection.selectionScore,
        rule: selection.rule,
        dispersion: dispersion.kind === "MEASURED" ? dispersion.value : null,
        panelContractHashes: Object.freeze(reducedMembers.map(() => judgeContractHash)),
        disagreement: Object.freeze({
          ...declared,
          marks: Object.freeze(marks),
          dispersionAbsentReason: dispersion.kind === "ABSENT" ? dispersion.reason : null,
          panel: Object.freeze({
            authorMaker: input.authorMaker,
            authorProviderRef: input.authorProviderRef,
            voiceCount: reducedMembers.length,
            nonAuthorVoiceCount: nonAuthorVoices,
            members: Object.freeze(weighted.map((entry) => Object.freeze({
              memberRole: entry.memberRole,
              familyRef: entry.family.kind === "KNOWN" ? entry.family.familyRef : null,
              familyOrdinal: entry.familyOrdinal,
              earnedWeight: judgementPolicy.earnedWeight,
              effectiveWeight: entry.effectiveWeight
            }))),
            // A15d (controller carry 15): a refusal after the call keeps the
            // maker that answered; every other note keeps its stored shape.
            notes: panelNoteRecords(notes),
            // Task M2: present only on a panel a spend stop cut short.
            ...(panelStop === null ? {} : { spendStop: ENVELOPE_STOP_REASONS[panelStop] })
          }),
          // Engine redesign R2 (INTERFACE §6.2): after `panel`.
          honest: honestRecord
        }),
        spendStop: panelStop,
        closeCallAdded
      });
    };

    const completable = await this.#ledger.findSuccessfulCommandArtifact({
      runId: run.runId,
      workItemId: claimed.workItemId
    });
    if (completable !== null) {
      await this.#work.settle({ workItemId: claimed.workItemId, ...completable });
      return { kind: "COMPLETED", answerId: completable.artifactRef };
    }
    for (const callSite of [
      {
        contractHash: settings.judgeContractHash,
        maxAttempts: settings.judgeBound.maxAttempts + (settings.runDeathPolicy?.finalRetryAttempts ?? 0)
      },
      // W10/3: the CONTRACT HASH still names the OUTPUT contract (the composition
      // and verdict schemas), which this ticket does not touch — but the attempt
      // budget must be the one the call actually spends, and that is now the
      // synthesis role's sealed `maxAttempts`, not the retired organ's.
      {
        contractHash: settings.composerContractHash,
        maxAttempts: settings.synthesisRolePolicy.synthesizerBound.maxAttempts
      },
      {
        contractHash: settings.conformanceContractHash,
        maxAttempts: settings.synthesisRolePolicy.evaluatorBound.maxAttempts
      }
    ]) {
      const exhausted = await this.#ledger.findExhaustedModelAttempt({
        runId: run.runId,
        workItemId: claimed.workItemId,
        ...callSite,
        // Run resilience (spec 2026-10-12, fix (b)): on the preview each maker's attempts are its own, as the
        // counting gateway counts them (`attemptScope`), so the serve fallback's hops never end the work item here.
        ...(settings.runResilience === undefined ? {} : { byActor: true })
      });
      if (exhausted !== null) {
        if (exhausted.outcome === "OK") continue;
        // A15 (controller carry 5): an assigned run records `:seat:<main|runnerUp>`
        // keys, while the cooldown wrapper (and so this halt list) and the two
        // root exceptions name the SITE by its bare key.
        const exhaustedSite = seatBaseCallSiteKey(exhausted.callSiteKey);
        const isJudgeSite = callSite.contractHash === settings.judgeContractHash;
        // Root 0's site, and root 1's on every run that does not argue paths, end the work item when spent. A path debate's root 1
        // is a path's root like every later one: its spent site halts as planned and its path drops again (`rootChain`), as the
        // copy that spent it dropped it. `pathsShape` is this pass's own reading of the run's receipt: set exactly when it argues paths.
        const isExemptRoot = exhaustedSite === "JUDGE" || (exhaustedSite === "JUDGE:root:secondary" && pathsShape === null);
        /**
         * A15d (controller carry 6; fix round 1): a judge seat key at its
         * allowance does not end the site while its PARTNER key is not itself
         * spent — the partner answers it on this pass, and on every later pass
         * (a resume after the partner already answered finds the same spent key
         * again and must hand it over again, or the rescue would be undone).
         *
         * "Not itself spent" is the partner's REACHABLE allowance: the spent key
         * passed the sequence bound, so it has used the site's ONE post-cooldown
         * final retry and cooldownAttempt withholds the partner's (carry 3). The
         * partner may still run its first sequence while its key holds fewer than
         * `judge` attempts; at `judge` the gateway would refuse the call
         * (CALL_BUDGET_EXHAUSTED), so the site keeps today's halt or terminal.
         * The per-key gateway cap plus carry 3 bound the site at DR-184-v5's
         * `2 * judge + final`.
         *
         * Why the switch is lawful (R4: a backup follows a transport failure,
         * never a schema one): a key passes the sequence bound only through the
         * post-cooldown final retry, and cooldownAttempt runs that retry only
         * after the FIRST sequence ended in a transport exhaustion. The final
         * retry itself may have ended in a schema failure; the switch answers
         * the first sequence's transport exhaustion. That needs a final retry to
         * exist, hence the guard.
         */
        const exhaustedMarker = seatOfCallSiteKey(exhausted.callSiteKey);
        // An answer site (the writer's or the checker's) an earlier copy spent never ends the work item here. Its
        // reply may have been refused and an AI of another company may have answered in its place: the site is
        // reached as on the copy that spent it, its planned call is refused for its spent allowance, which the
        // answer's backup rule reads as spent on an earlier copy (`answerBackupSignalOf`), and the same backup
        // answers it again; none left, the round ends with nothing to serve and the debate is served with what it
        // has, as on that copy. An assigned run's seat keys are planned at the site as before
        // (`ledgerSeatRule`): a slot that can still answer is asked first.
        if (!isJudgeSite) continue;
        // A one-company debate's review: the AI that spent its tries there may have been followed by another, whose answer is on record.
        // The site is reached as on the copy that spent it: who answered comes first, and a spent AI is passed over when it is asked.
        if (oneCompany && exhaustedSite.startsWith("JUDGE:review:")) continue;
        if (exhaustedMarker !== null && (settings.runDeathPolicy?.finalRetryAttempts ?? 0) >= 1) {
          const spentSlot: SeatSlot = exhaustedMarker === "main" ? "MAIN" : "RUNNER_UP";
          const rootSeat = exhaustedSite === "JUDGE"
            ? seatBook.position[0]
            : exhaustedSite === "JUDGE:root:secondary" ? seatBook.position[1] : undefined;
          // A root that would otherwise fail terminally needs its partner seated
          // now; any other site halts as today if it turns out to have none.
          const partnerSeated = !isExemptRoot || (rootSeat !== undefined
            && [rootSeat.main, rootSeat.runnerUp].some((member) => member !== null && member.pinnedAs !== spentSlot));
          const partnerAttempts = partnerSeated
            ? await this.#ledger.countModelAttempts({
              runId: run.runId,
              workItemId: claimed.workItemId,
              contractHash: callSite.contractHash,
              callSiteKey: seatCallSiteKey(exhaustedSite, exhaustedMarker === "main" ? "runnerUp" : "main")
            })
            : null;
          if (partnerAttempts !== null && partnerAttempts < settings.judgeBound.maxAttempts) {
            spentSeatSlots.set(exhaustedSite, spentSlot);
            // The halt below is only the fallback for a site whose seat turns out
            // to hold no partner on this pass (cooldownAttempt reads it only when
            // no member is eligible): the same record the preflight made before.
            if (!isExemptRoot) {
              spentSiteHalts.set(exhaustedSite, { outcome: exhausted.outcome, ledgerEntryRef: exhausted.ledgerEntryRef });
            }
            continue;
          }
        }
        if (!isExemptRoot) {
          preflightHaltedSites.set(exhaustedSite, {
            outcome: exhausted.outcome,
            ledgerEntryRef: exhausted.ledgerEntryRef
          });
          continue;
        }
        await this.#work.failFromExhaustedAttempt({ workItemId: claimed.workItemId, ...exhausted });
        return { kind: "TERMINAL_FAILED", artifactRef: exhausted.artifactRef };
      }
    }
    /**
     * A15d (controller carries 1 and 2) — what earlier passes of this work item
     * recorded under seat keys, read once, before the first root. A root one of
     * them answered is answered by the SAME member again (and its cross-exchanges
     * with it), and a cross-exchange site keeps the one key it already holds.
     * Nothing here is in-memory state from an earlier pass: every choice below is
     * the site's identity plus this ledger.
     */
    const recordedSlotBySite = new Map<string, SeatSlot>();
    // Pre-flight PF-B42: hoisted, so a shaped run can restore its roots' answerers in its own root order (below). It
    // stays empty without an assigned seat book, so nothing is restored, as today.
    const answeredSlotBySite = new Map<string, SeatSlot>();
    if (seatBook.assigned) {
      let order = 0;
      for (const contractHash of [
        settings.judgeContractHash, settings.composerContractHash, settings.conformanceContractHash
      ]) {
        const isJudge = contractHash === settings.judgeContractHash;
        for (const row of await this.#ledger.readSeatMarkedModelCalls({
          runId: run.runId, workItemId: claimed.workItemId, contractHash
        })) {
          const site = seatBaseCallSiteKey(row.callSiteKey);
          if (isJudge) {
            const slot: SeatSlot = seatOfCallSiteKey(row.callSiteKey) === "main" ? "MAIN" : "RUNNER_UP";
            if (!recordedSlotBySite.has(site)) recordedSlotBySite.set(site, slot);
            if (row.outcome === "OK") answeredSlotBySite.set(site, slot);
          }
          // A16a: every seat key's history, for `ledgerSeatRule` and `spentSiteRow` (rows arrive in ledger order).
          const seen = seatKeyHistory.get(row.callSiteKey);
          const cited = row.attemptId === null ? null : { row, at: order };
          seatKeyHistory.set(row.callSiteKey, {
            attempts: (seen?.attempts ?? 0) + 1,
            lastAnsweredAt: row.outcome === "OK" ? order : seen?.lastAnsweredAt ?? null,
            actors: new Set([...(seen?.actors ?? []), row.actorRef]),
            latest: cited ?? seen?.latest ?? null,
            latestFailure: row.outcome !== "OK" && cited !== null ? cited : seen?.latestFailure ?? null
          });
          order += 1;
        }
      }
      seatBook.position.forEach((seat, rootIndex) => {
        const siteKey = rootIndex === 0 ? "JUDGE" : rootIndex === 1 ? "JUDGE:root:secondary" : `JUDGE:root:${String(rootIndex)}`;
        const slot = answeredSlotBySite.get(siteKey);
        const restored = [seat.main, seat.runnerUp].find((member): member is SeatMember => member !== null
          && member.pinnedAs === slot && spentSeatSlots.get(siteKey) !== slot);
        if (restored === undefined) return;
        positionAnswerers.set(rootIndex, restored);
      });
      /**
       * A16a (controller rulings on the resume gaps) — a site this pass could
       * make NO call at ends the way the preflight ends an exhausted key, before
       * any call is made: roots 0 and 1 fail the work item terminally (the other
       * roots and every other judge site halt, through `seatCallPlan`, when they
       * are reached; so does a path debate's root 1, whose path then drops). A
       * synthesis site never ends it here: a slot that can still be called is
       * planned to it (`ledgerSeatRule`), so a seat backup that answered it, or an
       * untried one next to a spent main, answers it again; with every slot spent,
       * the site's call is refused for its spent allowance and an AI of another
       * company answers in its place (`callServeRoleWithBackups`).
       */
      const spentSites: { readonly row: SeatKeyRow }[] = [];
      // Task 13 fix round 1: a shaped run's root i is the i-th seat in the shape's root order (`shapeSeatOrder`, as
      // `rootSeats` below), so its roots 0 and 1 are read there; today's run reads the seat book's own order.
      const claimRootSeats: readonly RunSeat[] = shapeRun === null ? seatBook.position : shapeSeatOrder(seatBook.position);
      // A path debate's root 1 halts as its later roots do when reached (its path drops); only root 0's site ends it here.
      const terminalRoots: readonly (readonly [number, string])[] = pathsShape === null ? [[0, "JUDGE"], [1, "JUDGE:root:secondary"]] : [[0, "JUDGE"]];
      for (const [rootIndex, siteKey] of terminalRoots) {
        const seat = claimRootSeats[rootIndex];
        const spent = seat === undefined ? null : seatCallPlan(seat, siteKey, positionRule(seat)).spent;
        // A16c (controller carry 14c): the terminal cites the site's latest FAILURE — an OK row
        // would settle a FAILED work item on an answer's attempt. Only a site whose spent keys hold
        // no failure at all cites its latest row.
        if (spent !== null) spentSites.push({ row: spent.failure ?? spent.latest });
      }
      const cited = spentSites.find((entry) => entry.row.attemptId !== null)?.row;
      if (cited !== undefined && cited.attemptId !== null) {
        await this.#work.failFromExhaustedAttempt({
          workItemId: claimed.workItemId, attemptId: cited.attemptId, artifactRef: cited.artifactRef
        });
        return { kind: "TERMINAL_FAILED", artifactRef: cited.artifactRef };
      }
    }

    /**
     * C1 (review round 2) — WHICH SPEND BOUND, IF ANY, STOPPED THIS RUN BODY.
     *
     * Set by the first root's panel and by the authoring, expansion and review
     * phases when the gateway refuses on money, on the attempt ceiling or on an
     * unbillable vendor. It is NOT an error path: the phase stops where it is,
     * and the run keeps everything it has produced. `null` all the way through
     * is a run that was never stopped by a spend bound.
     *
     * ENGINE MONEY RULE (spec §14.4.1), TASK M2 — IT STOPS THE ARGUING, NOT THE
     * ANSWER. It used to be read at the serve gate to FORCE the components-only
     * envelope terminal, so a stopped run never reached the answer-writer. Now
     * nothing more is argued, the run goes on to serve with the tree as it
     * stands, and the stop rides the answer as its envelope record
     * (`runBodyStopDisclosure`), so a reader is still told the debate was cut
     * short.
     *
     * RE-REVIEW: declared before the secondary and additional ROOT loops, so a
     * refusal while authoring root 1 or 2 keeps the root 0 already minted and
     * panelled. Task M2 declares it before root 0 itself, because a stop on
     * root 0's own panel is recorded here too instead of failing the run.
     */
    let runBodyBudgetStop: EnvelopeStopKind | null = null;
    // Reclaim resume: an earlier copy's nodes are set aside before anything is argued — after every claim-time refusal
    // above (a run refused here keeps its tree as it was), and after an answer that copy already served was settled.
    if (replayBook.earlierNodes > 0) await this.#graph.retireNodes(run.runId, [], retireClaim());
    const judgementScheduledAt = new Date();
    await this.#ledger.append({
      runId: run.runId,
      attemptId: runnerAttemptId,
      actionKind: "JUDGEMENT_SCHEDULED",
      subjectItemId: claimed.workItemId,
      stanceAtAction: "UNASSIGNED",
      outcome: "OK",
      actorRef: settings.workerId,
      inputHash: hash({ questionLine: run.questionLine, workItemId: claimed.workItemId }),
      contractHash: settings.judgeContractHash,
      startedAt: judgementScheduledAt,
      finishedAt: new Date()
    });
    /**
     * Run resilience (spec 2026-10-12, fix (d)) — WHICH SEAT WRITES EACH ROOT. Root i is position seat i, as always,
     * unless root 0's own member sat out: then the next member that does not sit out opens, and the two seats trade
     * roots, so the member that sat out holds the later root, which is dropped like any other root of a member that
     * sits out (`rootSitsOut`). Without the sit-out book nothing ever trades and this is the seat book's own order.
     */
    const rootSeats: RunSeat[] = [...seatBook.position];
    // Debate shape (spec §3.3 step 2): positions go to different makers first, the opener (seat 0) staying first.
    if (shapeRun !== null) rootSeats.splice(0, rootSeats.length, ...shapeSeatOrder(rootSeats));
    /**
     * Pre-flight PF-B42: a shaped run's root i is rootSeats[i] (shapeSeatOrder), not position seat i, so who answered each root is
     * restored in root order, from the same ledger read as today's restore above. V4 start step, Task 53: a path debate restores
     * again once its roots are seated by path (`pathRootSeats`, below).
     */
    const restoreRootAnswerers = (): void => {
      positionAnswerers.clear();
      rootSeats.forEach((seat, rootIndex) => {
        const siteKey = rootIndex === 0 ? "JUDGE" : rootIndex === 1 ? "JUDGE:root:secondary" : `JUDGE:root:${String(rootIndex)}`;
        const slot = answeredSlotBySite.get(siteKey);
        const restored = [seat.main, seat.runnerUp].find((member): member is SeatMember => member !== null
          && member.pinnedAs === slot && spentSeatSlots.get(siteKey) !== slot);
        if (restored !== undefined) positionAnswerers.set(rootIndex, restored);
      });
    };
    if (shapeRun !== null) restoreRootAnswerers();
    /**
     * Debate shape, Stage 1 (spec §1, §3.3 step 1, §3.5): the map, before root 0. A re-claimed run finds its stored map
     * and asks nothing again; a spend stop that map met is restored (`resolveShapeMap`). A copy of the run that loses the
     * race to store its map argues the stored one. A stop during the map (money, attempts, lane) ends it with the code's
     * fallbacks; the arguing then stops after root 0 and the answer is written (O6). Controller ruling T12-R0: every map
     * call keeps room for root 0's first attempt + one retry (`rootZeroKeepRoomMicros`, ruling T12-R3), so a started
     * debate can always pay its first position. A keep-alive refusal abandons the run, as today. Never on today's run
     * (`shapeRun === null`): no map, no call, no storage.
     */
    /**
     * T12-R0 / T12-R2 / T12-R3: root 0's room (see below), worked out when asked: by the map's calls and, after the map, by
     * the web step (Perplexity plan W3-1), which keeps the same room. W4-1: the web step keeps it `withPack`: room for a
     * case writer that reads its path's pack (engine 2's fixed-words leg under its sources variant, the pack at its cut),
     * so a debate whose web step ran can still pay its first position; the map (before any pack exists) keeps today's.
     */
    const rootZeroRoomMicros = (withPack = false, sourcesChars: number = WEB_ROOT_SOURCES_MAX_BYTES): number => {
      // T12-R0 / T12-R2 / T12-R3: root 0's room, at the dearest member of root 0's OWN seat (and the seat it is handed
      // to when its member sits out); hosted prices only. It covers root 0's first attempt + one retry, the larger of a
      // length retry and a format repair (`rootZeroRoomAttempts`, `rootZeroKeepRoomMicros`), plus, on a routed run, the
      // structure-repair call (the sum: refused-repair salvage B is root 0's own second POST after it).
      const providerPrices = settings.providerPrices ?? EMPTY_PROVIDER_PRICES;
      const rootZeroPrices = rootZeroRoomRefs({ seats: rootSeats, membersOf, canHandOver: sitOut !== null, sitsOut: seatSitsOut })
        .flatMap((providerRef) => { const price = providerPrices.get(providerRef); return price === undefined ? [] : [price]; });
      // LG-A (Task 14 carry): on a routed run root 0 may also send the structure-repair call, at the repair target's price.
      const repairCeiling = settings.structureRepairCeiling ?? null;
      const repairPrice = repairCeiling === null ? undefined : providerPrices.get(repairCeiling.providerRef);
      return rootZeroKeepRoomMicros({ prices: rootZeroPrices, ...rootZeroRoomAttempts({
        questionLine: run.questionLine, argumentLanguageName: run.argumentLanguageName, questionLanguage: shapeLanguage,
        tokenCeiling: guidedCallBound(settings.judgeBound, "opening", lengthGuidance).tokenCeiling,
        lengthed: lengthGuidance !== null,
        // Ruling "PF-C5 root-0 bound" (a): with the row, root 0's map material is bounded by the runaway limits (L19).
        // W4-1: kept by the web step, engine 2's case writer with its path's pack at the cut.
        ...(withPack && rootEngineMaterialChars !== null ? { sourcesChars } : {}),
        materialChars: rootEngineMaterialChars ?? rootMaterialChars }),
        structureRepair: repairCeiling === null || repairPrice === undefined ? null : { price: repairPrice,
          attempt: { requestBytes: repairCeiling.requestBytes, completionTokenCeiling: repairCeiling.completionTokenCeiling } } });
    };
    let debateShapeMap: MapResult | null = null;
    let shapeMapResult: MapResult | null = null;
    let mapSpendStop: EnvelopeStopKind | null = null;
    // V4 start step, Task 53: a path debate has no map (its paths were chosen before Start, or are built below).
    if (shapeRun !== null && pathsShape === null) {
      const runMap = async (): Promise<Readonly<{ result: MapResult; spendStop: EnvelopeStopKind | null }>> => {
        /** PF-B40: map seats outside the claim-eligible list, wrapped once each. */
        const mapOnlyMembers = new Map<string, ConfiguredSeatMaker>();
        // T12-R0 / T12-R2 / T12-R3: root 0's room (`rootZeroRoomMicros`, above).
        const keepRoomMicros = rootZeroRoomMicros();
        const mapCaller = createRunnerMapCaller({
          runId: run.runId, subjectItemId: claimed.workItemId, mapContractHash: shapeRun.mapContractHash,
          judgeBound: settings.judgeBound,
          longBounds: { merge: shapeRun.shape.mapMergeBound, choose: shapeRun.shape.mapChooseBound },
          // Pre-flight PF-B40: an assigned (scorecard) seat book is built from `configuredByProviderRef` and can name a
          // route outside the claim-eligible `configuredMakers`; such a map seat calls through the same wrappers
          // (`sitOutMaker`: the sit-out book, `throughCallLane`, the failure observer), never as BUSY for good.
          memberOf: (aiRef) => {
            const eligible = configuredMakers.find((maker) => maker.providerRef === aiRef);
            if (eligible !== undefined) return eligible;
            const configured = configuredByProviderRef.get(aiRef);
            if (configured === undefined) return null;
            const wrapped = mapOnlyMembers.get(aiRef) ?? sitOutMaker(configured);
            mapOnlyMembers.set(aiRef, wrapped);
            return wrapped;
          },
          sitsOut: (aiRef) => sitOut !== null && sitOut.sitsOut(aiRef),
          satOutBy: (error) => sitOut !== null && sitOut.haltsAtOnce(error),
          spendStopOf: expansionPhaseStop,
          laneStopped: (error) => callHeldBack(error) || (error instanceof TypedDomainError && error.code === CALL_LANE_STOPPED),
          abandon: keepAliveStop,
          serial: !callsRunTogether,
          keepRoomMicros,
          // T12-R1: a refusal only because of root 0's room stops the map, never the arguing.
          roomKept: (error) => error instanceof TypedDomainError && error.code === RUN_COST_ENVELOPE_ROOM_KEPT,
          // Length guidance (spec 2026-10-15 §3.3): the receipt's numbers size each map call's allowance.
          lengthGuidance,
          // Engine redesign R3: a map call under an engine contract records the engine seal.
          engineContractHash: engineSeal
        });
        // Spec §2.3 (O6), the map's own guard: once the map has stopped, no queued map call starts.
        callLane?.guardStarts(() => !mapCaller.stopped());
        try {
          const result = await runMapStage({ opening: shapeRun.shape.opening, map: {
            questionLine: run.questionLine, languageName: run.argumentLanguageName, languageTag: run.argumentLanguageTag,
            seats: mapStageSeats(rootSeats, shapeRun.shape.mapAIs), caller: mapCaller, abandon: keepAliveStop, seed: run.runId,
            gapRoundsMax: shapeRun.shape.gapRounds, maxAnswers: shapeRun.shape.answers, pointsPerAnswer: shapeRun.shape.pointsPerAnswer,
            // Length guidance (spec 2026-10-15 §3.2): the receipt's map targets; absent = today's map.
            ...(lengthGuidance === null ? {} : { length: Object.freeze({ targets: lengthGuidance.map,
              charactersPerWord: lengthGuidance.charactersPerWord }) }),
            // Engine redesign R3 (spec §5): the v2 contracts, no code-sided points, and ONE answer check after choose.
            engine: { answerCheckCandidates: engine.answerCheck.candidates }
          } });
          return Object.freeze({ result, spendStop: mapCaller.spendStop() });
        } catch (error) {
          callLane?.stop();
          // Controller ruling T12-W: wait for the map calls already sent before the refusal leaves, so their MODEL_CALL
          // and spend rows land inside this run's execution and nothing of the map runs on after it is abandoned. The
          // wait is bounded: each of those calls ends by its own deadline (the gateway's per-attempt timeout), and the
          // caller sends nothing more once it has seen the refusal.
          await mapCaller.settled();
          throw error;
        } finally {
          callLane?.guardStarts(null);
        }
      };
      const resolved = await resolveShapeMap({
        store: this.#mapChoices, runId: run.runId, runMap,
        // Pre-flight PF-B31: never fewer than two positions (buildShapePlan refuses fewer; the receipt's answers is ≥ 2).
        // Ruling T-P5: never more than the map stores either (`shapePositionCount` holds MAP_LIMITS.chooseAnswersMax).
        answerCount: () => shapePositionCount(shapeRun.shape.answers, shapeDistinctMakers(rootSeats, seatSitsOut)),
        spendStopOfCode: (code) => expansionPhaseStop(new TypedDomainError(code, code)),
        // Engine redesign R3 (spec §5.2 item 8): the stored also-raised list lists unchosen answers.
        unchosenAnswers: true
      });
      shapeMapResult = resolved.result;
      mapSpendStop = resolved.spendStop;
      if (shapeMapResult.kind === "MAP" && shapeMapResult.choice !== null) debateShapeMap = shapeMapResult;
    }
    /** True when every member of root `rootIndex`'s seat sits out the rest of the run (never without the book). */
    const rootSitsOut = (rootIndex: number): boolean => rootSeats[rootIndex] !== undefined && seatSitsOut(rootSeats[rootIndex]!);
    /**
     * Fix (d): the roots dropped because their member sat out (`satOutDuringRun`), instead of
     * MAKER_POSITION_UNAVAILABLE: their subtrees and cross-exchanges are never planned, and the answer discloses the
     * members through RUN_PANEL_REVISED. A root HALTED by a billed failure keeps today's refusal, except on a path debate: there a
     * root other than root 0 that no company could write (every reply refused, or its AI unreachable after every retry) drops
     * too, and its path ends without a root.
     */
    const satOutDuringRun = new Set<number>();
    /**
     * Fix (d): fewer than two members left to argue ends the arguing — a stop that is not money, so it never rides
     * the answer as an envelope record — and the run goes on to its answer with what it has. Set once, never unset.
     */
    let membersSatOutStop = false;
    /**
     * The members left to argue. Debate shape (Task 15, binding note 3): a SHARE hand-over puts one seat in two
     * positions, so a shaped run counts the distinct MAKERS of the seats that do not sit out (`shapeDistinctMakers`,
     * what P is sized with) — a seat counted twice is still one maker. Row absent: today's count of seats.
     */
    const membersLeftToArgue = (): number => shapeRun !== null ? shapeDistinctMakers(rootSeats, seatSitsOut)
      : rootSeats.filter((_seat, rootIndex) => !rootSitsOut(rootIndex)).length;
    /**
     * Who is counted, and from how many on the arguing goes on. Every run without the one-company member: today's rule (the sit-out
     * book, more than one member; a failed call counts with more than one member). A one-company debate argues while one of its
     * members is left.
     */
    const fewestToArgue = oneCompany ? 1 : 2;
    const countsWhoIsLeft = oneCompany || (sitOut !== null && effectiveMakerCount > 1);
    const tooFewLeftToArgue = (): boolean => {
      if (countsWhoIsLeft && !membersSatOutStop) {
        membersSatOutStop = membersLeftToArgue() < fewestToArgue;
      }
      return membersSatOutStop;
    };
    /**
     * Ruling R26b — WHERE IN TODAY'S ORDER TOO FEW MEMBERS WERE FIRST LEFT: the rank of the chain step whose failed call
     * made the deciding member sit out (or whose reviewer choice found every reviewer sitting out); `[]` — before
     * everything — for a call made outside the chains. Read only by a round boundary's decision (`argueTogether`).
     */
    let tooFewRank: readonly number[] | null = null;
    const noteTooFew = (rank: readonly number[]): void => { tooFewRank ??= rank; };
    afterFailedCall = () => {
      if (tooFewRank !== null || !(oneCompany || effectiveMakerCount > 1)) return;
      if (membersLeftToArgue() < fewestToArgue) noteTooFew(chainStageScope.getStore()?.rank ?? []);
    };
    /**
     * Parallel AI calls (spec 2026-10-12 §2.1) — THE PLAN, KNOWN BEFORE ROOT 0. Both plans are pure functions of the
     * depth and the maker count, so every node's PLAN POSITION is fixed before any call: root i → i, expansion leg
     * j → M + j (its `childIndex`), cross-exchange k → M + E + k. Nodes are saved, and reviews recorded, in that
     * order — today's serial order — whatever order the calls finish in.
     *
     * PRO-01 × PANEL-01: each independently authored root owns its own B3-B breadth-first pro/con tree, with real
     * per-node maker lineage.
     */
    /**
     * Debate shape (spec §3.3 steps 2–5; plan Task 13) — THE SHAPE'S PLAN, in place of today's: P roots, each arguing a
     * DISTINCT chosen answer (assigned-root; without a map, today's opening for the first P seats), K chosen points
     * each and ONE cross-reply each in round 1, then one exchange per kept chain per deeper round, breadth-first, then
     * the reserved scrutiny slots. P is the receipt's answers, lowered to the distinct makers left, never below two
     * (`shapePositionCount`, pre-flight PF-B31); a map that hands back fewer than two answers argues today's opening.
     * Null on today's run: today's plan, value for value.
     */
    // V4 start step, Task 53: a path debate's roots are its paths, never this count (it would clamp 5 to 7 paths to 4, and refuse 1).
    const shapeAnswerCount = shapeRun === null || pathsShape !== null ? 0
      : shapePositionCount(shapeRun.shape.answers, shapeDistinctMakers(rootSeats, seatSitsOut));
    const shapeMapPositions = shapeRun === null || debateShapeMap === null || debateShapeMap.choice === null ? null
      : shapePositionsFromMap({ choice: debateShapeMap.choice, keyPoints: debateShapeMap.keyPoints,
        answers: shapeAnswerCount, pointsPerAnswer: shapeRun.shape.pointsPerAnswer });
    /** Ruling C-TWO: the map's own answers are argued (two or more); the story and the debate page share this rule. */
    const shapeMapArgued = shapeMapPositions !== null && mapAnswersArgued(shapeMapPositions.length);
    /**
     * Perplexity plan W3-1 — THE WEB STEP, after the map's answer check and before root 0 (web-step.ts), on an engine-2
     * run whose map argues its own answers (the web contracts are under the engine seal): every argued path at once,
     * through this debate's lane, keeping root 0's room. Free and the off switch make no call. It never stops the debate;
     * only a keep-alive stop passes through. Its packs are stored for the arguing calls (W4-1).
     */
    /**
     * Perplexity plan W4-1 — THE DEBATE'S PACKS, read back from the web store once the web step has settled (web-packs.ts):
     * the arguing legs read them, and the locator check, the reviewer, the judges, the writer and the storyteller read the
     * one extract a point cites. Null (Free, the web off, no pack kept, an old run): every call is today's, byte for byte.
     * Root i argues path `shapeMapPositions[i].answerId`, the ref the web step keyed its pack by.
     */
    let webPacks: DebateWebPacks | null = null;
    /**
     * V4 start step, Task 53 (spec 2026-11-03 §4.3): a path debate's paths in their order (root i argues path b<i+1>), each with the gap
     * round's points raised for it; null on every other run. Set below, before root 0.
     */
    let pathsRunPaths: readonly PathsRunPath[] | null = null;
    // V4 start step, Task 53: a path debate's root i argues path b<i+1>, the ref its web step keyed its pack by.
    const webPathOfRoot = (rootIndex: number | null): string | null => webPacks === null || rootIndex === null ? null
      : pathsRunPaths?.[rootIndex]?.pathId ?? shapeMapPositions?.[rootIndex]?.answerId ?? null;
    /**
     * One fence for this run's arguing legs that read sources, so the sources block they share is the same bytes on every
     * call and a vendor's cache can serve it (`Judge.judge`'s `sharedSourcesFence`). Drawn once per run in this process and
     * never stored: a run claimed again draws another, which costs one cache write and nothing else.
     */
    const sharedSourcesFence = sharedFenceRandomBytes(cryptoRandomBytes(32));
    /**
     * The locator check's list, on a debate with packs (`Judge.judge`'s `debateExtractIds`), and the shared fence when its
     * legs read the same packs; nothing otherwise.
     */
    const webLocatorInput = (): Readonly<{ debateExtractIds?: ReadonlySet<string>; sharedSourcesFence?: (size: number) => Buffer }> =>
      webPacks === null ? {} : { debateExtractIds: webPacks.extractIds, ...(webPacks.sharedByLegs ? { sharedSourcesFence } : {}) };
    if (settings.webSearch !== undefined && shapeMapArgued
      && shapeMapPositions !== null && debateShapeMap !== null && debateShapeMap.choice !== null) {
      const claimOf = new Map(debateShapeMap.keyPoints.map((keyPoint) => [keyPoint.keyPointId, keyPoint] as const));
      const pointsOf = (ids: readonly string[]) => ids.flatMap((id) => { const keyPoint = claimOf.get(id);
        return keyPoint === undefined ? [] : [{ text: keyPoint.claim, restsOn: keyPoint.restsOn ?? "assumption" as const }]; });
      const webStep = await runRunnerWebStep({
        pool: this.pool, settings: settings.webSearch,
        lane: callScheduler === undefined || callLane === undefined ? null : { lane: callLane, scheduler: callScheduler },
        runId: run.runId, subjectItemId: claimed.workItemId, mode: webModeOfReceipt(envelopeBasis.web) ?? webModeOfDepth(expansionDepth), question: run.questionLine,
        // Task 57p (0169): each reading notes the claimed run's settings version (its calls are charged under it).
        settingsVersion: settings.runSettingsVersions?.versionOf(run.runId) ?? null,
        questionLanguage: shapeLanguage, placeCountry: null, asOf: new Date(),
        siteLanguage: shapeLanguage === null ? { code: "en", name: "English" } : { code: shapeLanguage.code, name: shapeLanguage.name },
        paths: debateShapeMap.choice.answers.slice(0, shapeMapPositions.length).map((answer) => ({ pathRef: answer.answerId,
          answer: answer.statement, forPoints: pointsOf(answer.forKeyPointIds), againstPoints: pointsOf(answer.againstKeyPointIds) })),
        members: [...configuredByProviderRef.values()].map((maker) => ({ provider: sitOutMaker(maker).provider,
          providerRef: maker.providerRef, maker: maker.maker, model: callSubjects?.subjectOf(maker.providerRef).model ?? maker.providerRef })),
        // A one-company debate's web part is planned and read by its own panel's members only (web-step.ts `webStepSeatsOf`).
        oneCompanyMembers: webOneCompanyMembers,
        contractHash: engineSeal, openReplayStep: (members, contractHash) => replayBook.openStep(members, contractHash), bound: settings.judgeBound,
        keepRoomMicros: rootZeroRoomMicros(true), digKeepRoomMicros: rootZeroRoomMicros(true, WEB_DIG_ROOT_SOURCES_MAX_BYTES), abandon: keepAliveStop, stopsHere: (error) => expansionPhaseStop(error) !== null,
        // Task 91k: reader 1's reserve is the run's own receipt's (a debate started before the rise keeps its 7 a pack).
        readerOneCallsReserved: envelopeBasis.web?.readerOneCallsPerPack ?? null,
        // Reader 1's backup an earlier copy already asked and got answered stays the backup (its answers come back from the record).
        readerOneAnswered: replayBook.answeredBy(isWebReaderOneCallSiteKey),
        topReadersAnswered: replayBook.answeredBy(isWebTopReaderCallSiteKey),
        // A dig on a public debate is in no investigation: it searches in the mode its receipt was priced in.
        pricedMode: webModeOfReceipt(envelopeBasis.web)
      });
      // W4-1: only a step that kept a pack opens the store again; a re-claimed run reads the same packs, so its prompts
      // are the same bytes. No web search happens inside the debate: the legs read what was stored here. W4-7: with the
      // step's outcomes, so every path of a dig reads the one pack kept under its first path.
      if (webStep.paths.some((path) => path.packId !== null)) {
        webPacks = await readDebateWebPacks({ pool: this.pool, runId: run.runId, paths: webStep.paths, abandon: keepAliveStop });
        // R22: from here on every prompt of this run records a passage by its name (passage-record.ts).
        if (webPacks !== null) holdRunPassages(run.runId, webPacks.passages);
      }
    }
    /**
     * V4 start step, Task 53 (spec 2026-11-03 §4.2-§4.3; plan Task 53) — A PATH DEBATE'S PATHS, BEFORE ROOT 0. The run's own stored
     * step-2 lines are read once (null: it has none). Its set is read (a menu's or a dig's missing refuses the run, PATHS_SET_MISSING);
     * a run that builds its own list writes its lists and their merge first (the START: calls; a menu the contract refuses gives way to
     * one path, the question itself, and alarms the team), before any root and TERMINAL: a new copy would meet the same. More paths than the receipt
     * priced, or more than 3 on Free, is refused PATHS_OVER_RECEIPT. Its roots are then seated by path (`pathRootSeats`: paths may
     * outnumber companies), and beside each other run its web step (every v2 run whose runner has web settings: Free, no gate or the web
     * off record NOT_ON_PLAN or SWITCHED_OFF per path and make no call; it searches only on paid plans with a gate) and its gap round
     * (paid plans, read first). The web planners read the question with the stored lines (Task 48); every judge call (one claim frame)
     * and the gap round read it with the lines the question line does not already say, the answers counted as said (read-d3).
     */
    const pathMarks: PathProgressMarks = trackingPathMarks(pathProgressMarksOf(pathsShape === null ? undefined : settings.pathProgress,
      run.runId, (line) => { console.warn(line); }), failureSteps);
    /**
     * The question line every judge call and the gap round read: on a path debate, the question with the step-2 lines it does not
     * already say; on every other run, the run's question line, byte for byte.
     */
    let pathsQuestionLine = run.questionLine;
    let pathsPurposeLines: PurposeLines | null = null;
    /**
     * Intent first, part 2: a result debate, one whose person asked to be given a thing (a stored answer marked `result`). Read once per
     * run from its stored step-2 lines, so a copy that resumes reads the same value; it picks the result wording of the list writers, the
     * paths' web step, each path's opening and round-1 points, and each path's answer so far (`resultDebateOf`). A dig keeps false
     * whatever its lines say (they may be its first debate's copy, `result` mark included; a dig that names no pick is RUN_BUILT like a
     * first debate, so its run's stored ask marks it, `dig_run`), and so does every run without paths: today's wording, byte for byte.
     */
    let resultDebate = false;
    let pathsSetStored: StoredStartPathSet | null = null;
    /** V4 start step, Task 54: the gap round kept (paid plans), read for the story's "also raised"; null without one. */
    let pathsGapRound: PathGapRound | null = null;
    if (pathsShape !== null && shapeRun !== null) {
      const startPaths = settings.startPaths!;
      const pathResults = settings.pathResults!;
      /** A refusal no other copy could get past: the work item fails terminally with the code, before any root. */
      const refusedForGood = async (error: TypedDomainError): Promise<TypedDomainError> => {
        await this.#work.recordTerminalFailure({ runId: run.runId, workItemId: claimed.workItemId, reason: error.code });
        return error;
      };
      const terminalCodes: readonly string[] = [PATHS_RUN_CODES.noSet, PATHS_RUN_CODES.menuInvalid];
      pathsPurposeLines = await purposeLinesOf(this.pool, run.runId);
      // A dig of picks is never a result debate (`resultDebateOfRun` refuses its source first): its stored ask is not read. Nor is a run
      // whose receipt was minted without an end game (`end_game_attackers`: a settings version that writes none).
      resultDebate = await resultDebateOfRun({ pathsSource: pathsShape.pathsSource,
        readAskContract: async () => (await this.#runs.readStoredAsk(run.runId))?.askContract ?? null, lines: pathsPurposeLines,
        receiptResult: pathsShape.endGameAttackers !== undefined });
      const lines = pathsPurposeLines;
      pathsQuestionLine = questionWithPurposeLines(run.questionLine, lines, { answersSaid: true });
      /** The seats in the shape's root order (distinct companies first): the list writers, the planner and the gap round sit here. */
      const orderedSeats = [...rootSeats];
      const mapSeats: readonly MapSeat[] = mapStageSeats(orderedSeats, orderedSeats.length);
      /** PF-B40, as the map: a seat outside the claim-eligible list calls through the same wrappers, wrapped once. */
      const pathsMapOnly = new Map<string, ConfiguredSeatMaker>();
      const pathsMapCaller = () => createRunnerMapCaller({
        runId: run.runId, subjectItemId: claimed.workItemId, mapContractHash: shapeRun.mapContractHash, judgeBound: settings.judgeBound,
        longBounds: { merge: pathsShape.mapMergeBound, choose: pathsShape.mapMergeBound },
        memberOf: (aiRef) => {
          const eligible = configuredMakers.find((maker) => maker.providerRef === aiRef);
          if (eligible !== undefined) return eligible;
          const configured = configuredByProviderRef.get(aiRef);
          if (configured === undefined) return null;
          const wrapped = pathsMapOnly.get(aiRef) ?? sitOutMaker(configured);
          pathsMapOnly.set(aiRef, wrapped);
          return wrapped;
        },
        sitsOut: (aiRef) => sitOut !== null && sitOut.sitsOut(aiRef),
        satOutBy: (error) => sitOut !== null && sitOut.haltsAtOnce(error),
        spendStopOf: expansionPhaseStop,
        laneStopped: (error) => callHeldBack(error) || (error instanceof TypedDomainError && error.code === CALL_LANE_STOPPED),
        abandon: keepAliveStop,
        serial: !callsRunTogether,
        keepRoomMicros: rootZeroRoomMicros(),
        roomKept: (error) => error instanceof TypedDomainError && error.code === RUN_COST_ENVELOPE_ROOM_KEPT,
        lengthGuidance,
        engineContractHash: engineSeal
      });
      let set: StoredStartPathSet;
      try {
        set = await resolvePathsRunSet({
          store: startPaths, runId: run.runId, source: pathsShape.pathsSource,
          build: async () => {
            // The merge runs on the panel's Haiku member only (the estimate priced MAP_MERGE on the panel's gates, Task 40); with none
            // in the panel, or sitting out, the first list's code menu (no call).
            const haikuMember = configuredMakers.find((maker) => panelModelIds.get(maker.providerRef) === START_STEP_HAIKU_MODEL
              && !(sitOut?.sitsOut(maker.providerRef) ?? false));
            const startCaller = pathsMapCaller();
            // Spec §2.3 (O6), as the map's own guard: once the start steps have stopped, none of theirs still waiting starts.
            callLane?.guardStarts(() => !startCaller.stopped());
            try {
              const menu = await runBuiltMenu({ runId: run.runId, questionLine: run.questionLine, languageName: run.argumentLanguageName,
                languageTag: run.argumentLanguageTag, readingLevel, clarifyLines: purposeLinesUnsaid(run.questionLine, lines, { answersSaid: true }),
                seats: runBuiltListSeats(mapSeats, pathsShape.runListWriters),
                haiku: haikuMember === undefined ? null : Object.freeze({ aiRef: haikuMember.providerRef, maker: haikuMember.maker }), caller: startCaller,
                // Review of Task 88: a stop met by the start steps (the month wall's pause, a lost claim) leaves here, sealing nothing.
                abandoned: startCaller.abandoned,
                // Intent first, part 2: a result debate's list writers suggest what must be settled (start.list.result.v1).
                result: resultDebate });
              const startStop = startCaller.spendStop();
              if (startStop !== null) mapSpendStop ??= startStop;
              const ask = await this.#runs.readStoredAsk(run.runId);
              return runBuiltStartPathSet({ runId: run.runId, menu, width: pathsShape.paths, free: pathsShape.plan === "free",
                carryOnToReport: carryOnToReportOf(ask?.askContract ?? null), questionLine: run.questionLine });
            } catch (error) {
              // As the map: the calls already sent land their receipts before the refusal leaves.
              callLane?.stop();
              await startCaller.settled();
              throw error;
            } finally {
              callLane?.guardStarts(null);
            }
          }
        });
      } catch (error) {
        if (error instanceof TypedDomainError && terminalCodes.includes(error.code)) throw await refusedForGood(error);
        throw error;
      }
      if (set.paths.length > pathsShape.paths || (pathsShape.plan === "free" && set.paths.length > START_STEP_LIMITS.freePathsMax)) {
        throw await refusedForGood(new TypedDomainError(PATHS_RUN_CODES.overReceipt,
          "A path debate's paths outnumber what its receipt priced"));
      }
      pathsSetStored = set;
      // Spec §4.3: a company writes roots in more than one path when paths outnumber companies; the seats no root uses stay spares.
      rootSeats.splice(0, rootSeats.length, ...pathRootSeats(orderedSeats, set.paths.length), ...orderedSeats.slice(set.paths.length));
      restoreRootAnswerers();
      const plannerPaths = pathsRunPathsOf(set, null);
      // The mode, origin and cap its receipt priced: never more searches, or a deeper look, than were priced, whatever depth was asked.
      const webPlan = pathsWebPlanOf({ web: envelopeBasis.web, expansionDepth, pathsSource: pathsShape.pathsSource, paths: plannerPaths.length });
      const webMode = webPlan.mode;
      const webSearch = settings.webSearch;
      const webStep = webSearch === undefined ? Promise.resolve(null) : runRunnerWebStep({
        pool: this.pool, settings: webSearch,
        lane: callScheduler === undefined || callLane === undefined ? null : { lane: callLane, scheduler: callScheduler },
        runId: run.runId, subjectItemId: claimed.workItemId, mode: webMode, question: run.questionLine,
        // Task 57p (0169): each reading notes the claimed run's settings version (its calls are charged under it).
        settingsVersion: settings.runSettingsVersions?.versionOf(run.runId) ?? null,
        questionLanguage: shapeLanguage, placeCountry: null, asOf: new Date(),
        siteLanguage: shapeLanguage === null ? { code: "en", name: "English" } : { code: shapeLanguage.code, name: shapeLanguage.name },
        paths: [],
        pathsMode: Object.freeze({
          origin: webPlan.origin,
          cap: webPlan.cap,
          paths: plannerPaths.map((path) => Object.freeze({ pathNo: path.pathNo, pathRef: path.pathId, chosen: pathChosenText(path) })),
          alreadyInvestigated: "", reuse: null, purposeLines: lines,
          // Intent first, part 2: a result debate's planner and page readers (asked only for a START path step, web-step.ts).
          result: resultDebate
        }),
        members: [...configuredByProviderRef.values()].map((maker) => ({ provider: sitOutMaker(maker).provider,
          providerRef: maker.providerRef, maker: maker.maker, model: callSubjects?.subjectOf(maker.providerRef).model ?? maker.providerRef })),
        // A one-company debate's web part is planned and read by its own panel's members only (web-step.ts `webStepSeatsOf`).
        oneCompanyMembers: webOneCompanyMembers,
        contractHash: engineSeal, openReplayStep: (members, contractHash) => replayBook.openStep(members, contractHash), bound: settings.judgeBound,
        keepRoomMicros: rootZeroRoomMicros(true), digKeepRoomMicros: rootZeroRoomMicros(true, WEB_DIG_ROOT_SOURCES_MAX_BYTES), abandon: keepAliveStop,
        stopsHere: (error) => expansionPhaseStop(error) !== null,
        // Task 91k: reader 1's reserve is the run's own receipt's (a debate started before the rise keeps its 7 a pack).
        readerOneCallsReserved: envelopeBasis.web?.readerOneCallsPerPack ?? null,
        // Reader 1's backup an earlier copy already asked and got answered stays the backup (its answers come back from the record).
        readerOneAnswered: replayBook.answeredBy(isWebReaderOneCallSiteKey),
        topReadersAnswered: replayBook.answeredBy(isWebTopReaderCallSiteKey),
        // A dig on a public debate is in no investigation: it searches in the mode its receipt was priced in.
        pricedMode: webModeOfReceipt(envelopeBasis.web),
        // Item wait-d1: each path whose planner planned a search is FINDING_SOURCES once its decision is kept (0134), before any search.
        stepPorts: {
          prepare: () => postgresWebStepPorts(this.pool, run.runId),
          recordPlanPathStatuses: async (runId, statuses, cipher) => {
            await postgresWebPlanStatusRecorder(this.pool)(runId, statuses, cipher);
            for (const entry of statuses) if (entry.status === "PLANNED") pathMarks.step(entry.pathId as PathId, "FINDING_SOURCES");
          }
        }
      });
      const gapRound = (async (): Promise<PathGapRound | null> => {
        if (pathsShape.gapRounds <= 0 || pathsShape.plan === "free") return null;
        const stored = await pathResults.readPathGapRound(run.runId);
        if (stored !== null) return stored.round;
        const gapCaller = pathsMapCaller();
        let asked: Awaited<ReturnType<typeof mapRunPathGapRounds>>;
        try {
          asked = await mapRunPathGapRounds({ questionLine: pathsQuestionLine, languageName: run.argumentLanguageName,
            languageTag: run.argumentLanguageTag, readingLevel,
            paths: plannerPaths.map((path) => ({ pathId: path.pathId, title: path.title, question: path.question, viewpoints: pathConsiderationsOf(path) })),
            alreadyRaised: gapAlreadyRaised(set), rounds: pathsShape.gapRounds, seats: mapSeats, caller: gapCaller });
        } catch (error) {
          await gapCaller.settled();
          throw error;
        }
        // Repairs of stage 1, Task 21: a stop of this copy met inside the round is no round: it leaves as it came, nothing is stored, and the
        // next copy reads back what was answered and asks the rest.
        await gapCaller.settled();
        const gapLeft = gapCaller.abandoned();
        if (gapLeft !== null) throw gapLeft.error;
        const gapStop = gapCaller.spendStop();
        if (gapStop !== null) mapSpendStop ??= gapStop;
        const written = await pathResults.recordPathGapRound({ runId: run.runId, roundCount: asked.roundCount, round: asked.round });
        if (written === "RUN_ERASED") throw new TypedDomainError("PRIVATE_CONTENT_ERASED", "Private content is no longer available");
        // Task 21, second half: this copy's round is stored, so what an earlier one was charged for its questions and is not in it is the site's.
        if (written === "RECORDED") await waiveOpenAt(replayBook, { runId: run.runId, subjectItemId: claimed.workItemId },
          (place) => place.startsWith("MAP:gap-paths:"), waiveCalls);
        return written === "ALREADY" ? (await pathResults.readPathGapRound(run.runId))?.round ?? asked.round : asked.round;
      })();
      const [webSettled, gapSettled] = await Promise.allSettled([webStep, gapRound]);
      if (webSettled.status === "rejected") throw webSettled.reason;
      if (gapSettled.status === "rejected") throw gapSettled.reason;
      pathsRunPaths = pathsRunPathsOf(set, gapSettled.value);
      failureSteps.rootPaths(pathsRunPaths.map((path) => path.pathId));
      pathsGapRound = gapSettled.value;
      const stepped = webSettled.value;
      // W4-1 (Task 48): every path reads every path's pack, each under its path's title (`pathsPackShares`), when any kept one.
      if (stepped !== null && stepped.paths.some((path) => path.packId !== null)) {
        const packIdOf = new Map(stepped.paths.map((path) => [path.pathRef, path.packId] as const));
        const shares = pathsPackShares(pathsRunPaths.map((path) => ({ pathRef: path.pathId, label: path.title })));
        webPacks = await readDebateWebPacks({ pool: this.pool, runId: run.runId, abandon: keepAliveStop,
          paths: shares.map((share) => ({ pathRef: share.pathRef, packId: packIdOf.get(share.pathRef) ?? null,
            digPacks: share.reads.flatMap((read) => { const packId = packIdOf.get(read.keptUnder) ?? null;
              return packId === null ? [] : [{ packId, chosen: read.chosen }]; }) })) });
        if (webPacks !== null) holdRunPassages(run.runId, webPacks.passages);
      }
    }
    const shapePositions: readonly ShapePositionPlan[] | null = shapeRun === null ? null
      : pathsRunPaths !== null && pathsShape !== null ? shapePositionsFromPaths(pathsRunPaths, pathsShape.pointsPerPath)
        : shapeMapArgued ? shapeMapPositions
          : shapePositionsForTodaysOpening({ answers: shapeAnswerCount, pointsPerAnswer: shapeRun.shape.pointsPerAnswer });
    const shapePlan: ShapePlan | null = shapeRun === null || shapePositions === null ? null : buildShapePlan({
      positions: shapePositions, depth: expansionDepth,
      scrutiny: { roundsPerPoint: shapeRun.shape.scrutinyRoundsPerPoint, pointsPerDebate: shapeRun.shape.scrutinyPointsPerDebate },
      // V4 start step, Task 53: paths are not rivals, so a path debate's plan has no cross-reply.
      ...(pathsShape === null ? {} : { cross: false })
    });
    // V4 start step, Task 53: the plan must stay inside what the receipt priced, for the paths it argues (fewer paths price fewer sites).
    if (pathsShape !== null && shapePlan !== null && pathsSetStored !== null
      && !pathPlanFitsReceipt(shapePlan, { ...pathsShape, paths: pathsSetStored.paths.length }, expansionDepth)) {
      await this.#work.recordTerminalFailure({ runId: run.runId, workItemId: claimed.workItemId, reason: PATHS_RUN_CODES.overReceipt });
      throw new TypedDomainError(PATHS_RUN_CODES.overReceipt, "A path debate's plan does not fit what its receipt priced");
    }
    /** THE NUMBER OF ROOTS: the shape's P, or today's one root per maker. */
    const rootCount = shapePlan?.rootCount ?? effectiveMakerCount;
    const expansionPlan: readonly MultiMakerExpansionLeg[] = shapePlan !== null ? shapePlan.legs
      : effectiveMakerCount > 1 ? buildMultiMakerExpansionPlan(expansionDepth, effectiveMakerCount) : [];
    const crossExchangePlan = shapePlan !== null ? [] : buildCrossRootExchangePlan(effectiveMakerCount);
    /**
     * The early stop's cover of a step (own-error-skip.ts `stopEarly`): every seat it asks, and its whole first round (the plan's
     * round-1 replies; one review per first answer). Both are fixed when the run is claimed, so the cover never depends on the
     * moment it is read: a seat that sits out and a first answer that dropped stay in it (they have no skip of ours, so such a step
     * cannot stop early). The one thing read at that moment: a spend stop or too few members, which ended the arguing (the turns
     * left unasked are theirs); read early, it only lets the debate go on.
     */
    const ownErrorSeats = Object.freeze({
      EXPANSION: Object.freeze(seatBook.supportAttack.map(seatPlaceOf)),
      REVIEW: Object.freeze(seatBook.reviewer.map(seatPlaceOf))
    });
    const ownErrorFirstRoundReplies = new Set(expansionPlan.filter((leg) => leg.round === 1).map((leg) => leg.childIndex));
    ownErrorCover = (step) => {
      if (runBodyBudgetStop !== null || tooFewLeftToArgue()) return null;
      return Object.freeze({ seats: ownErrorSeats[step],
        firstRoundTurns: step === "EXPANSION" ? ownErrorFirstRoundReplies.size : noOtherCompany ? 0 : rootCount });
    };
    const totalPlannedNodes = shapePlan?.totalPlannedNodes ?? effectiveMakerCount + expansionPlan.length + crossExchangePlan.length;
    /** The scrutiny legs, once scrutiny has chosen its nodes (Task 14); empty until then. */
    const scrutinyLegs = new Map<number, ShapeLeg>();
    /** A plan position's shape leg (a root has none), or null on today's run. */
    const shapeLegAt = (position: number): ShapeLeg | null => shapePlan === null ? null
      : (shapePlan.legs[position - shapePlan.rootCount] ?? scrutinyLegs.get(position) ?? null);
    /** Adaptive (spec §3.3 step 5): the deeper legs of the chains NOT kept at the round-1 boundary — never sent. */
    const deselectedIndices = new Set<number>();
    /** A shaped run always argues through the chains; with no concurrency row its lane holds one call at a time. */
    const chainsRun = callsRunTogether || shapePlan !== null;
    // T7 / S3-2 + S5-1 · ruling J15(a) — adaptive stopping, evaluated at the
    // DERIVED global round boundary. `leg.round` resets at every root in this
    // root-major plan, so a change in it is not a boundary; round k completes at
    // the LAST leg carrying round k, when every root has finished round k.
    const globalRoundCompletions = deriveGlobalRoundCompletions(expansionPlan);
    /** A promise and the function that settles it, for a result another chain waits on (first settle wins). */
    const settable = <T>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((settle) => { resolve = settle; });
      return Object.freeze({ promise, resolve });
    };
    /**
     * Debate shape (spec §3.3 step 7) — THE NODES SCRUTINY CHOSE, each with the plan position it holds: set once by the
     * scrutiny chain in `argueTogether`, and read after the arguing for their SCRUTINY-EXTENDED records. Nothing (`[]`)
     * when no scrutiny slot is planned (today's run; a zero scrutiny budget), when scrutiny never ran (a stop, too few
     * members, a failure), or once the arguing is over without it (first settle wins).
     */
    const scrutinyChosen = settable<readonly { readonly position: number; readonly nodeId: string }[]>();
    if (shapePlan === null || shapePlan.scrutiny.count === 0) scrutinyChosen.resolve([]);
    /**
     * The saves this copy has started and not yet finished: each node saved and each review recorded, from the moment its
     * recorder starts it. The keep-alive stop (below) leaves the calls in flight behind but waits for these, so a save is
     * never still running once the copy has ended and given its content lease back: its transaction would hold the run's
     * graph-write lock and the ledger's sequence row while the next copy waits for them.
     */
    const savesInFlight = new Set<Promise<unknown>>();
    /**
     * An ordered recorder (ordered-recorder.ts) whose positions are each claimed once: committed, or given up by a
     * chain that has nothing (more) to write there (`skip`, harmless for a position already claimed), so no later
     * position ever waits on a chain that stopped, was dropped or failed. `skipBelow` gives up every unclaimed
     * earlier position — for the serial phases, where none of them can be claimed any more. V4 start step, Task 53b: with
     * `partOf` (a path debate), one ordered recorder per path over that path's own positions (`createPartedOrderedRecorder`), so
     * no path's saves wait on another's; without it (every other run), the one plan order, as before. With `saves`, each write
     * is one of `savesInFlight` from the moment it starts until it settles.
     */
    const positionRecorder = (size: number, partOf: ((position: number) => number | null) | null = null, saves = false) => {
      const recorder: OrderedRecorder = partOf === null ? createOrderedRecorder(size) : createPartedOrderedRecorder(size, partOf);
      const claimed = new Set<number>();
      /** Each position's turn, over: its write has settled, or it was given up. */
      const settled = Array.from({ length: size }, () => settable<void>());
      const skip = (position: number): void => {
        if (claimed.has(position)) return;
        claimed.add(position);
        recorder.skip(position);
        settled[position]!.resolve();
      };
      const started = <T>(write: () => Promise<T>) => (): Promise<T> => {
        const saving = write();
        savesInFlight.add(saving);
        const over = (): void => { savesInFlight.delete(saving); };
        saving.then(over, over);
        return saving;
      };
      return Object.freeze({
        /** Ordered-recorder rule: the write may START inside this call; everything it reads is set up before. */
        commit: <T>(position: number, write: () => Promise<T>): Promise<T> => {
          claimed.add(position);
          const written = recorder.commit(position, saves ? started(write) : write);
          written.then(() => settled[position]!.resolve(), () => settled[position]!.resolve());
          return written;
        },
        skip,
        skipBelow: (end: number): void => {
          for (let position = 0; position < end; position += 1) skip(position);
        },
        /** Resolves once every position below `end` has been written or given up. */
        through: async (end: number): Promise<void> => {
          await Promise.all(settled.slice(0, end).map((turn) => turn.promise));
        },
        /** V4 start step, Task 53: resolves once position `position` has been written or given up (never rejects). */
        at: (position: number): Promise<void> => settled[position]?.promise ?? Promise.resolve(),
        /** Resolves once every position has been written or given up. */
        done: (): Promise<void> => recorder.done()
      });
    };
    type PositionRecorder = ReturnType<typeof positionRecorder>;
    /**
     * V4 start step, Task 53b (the coordinator's ruling of 5 Nov; spec §4.3, chat-first-round: a path "does not wait for the other
     * paths") — ON A PATH DEBATE, THE PATH EACH PLAN POSITION ARGUES UNDER, by its root's index: root i itself, a leg its root's, a
     * scrutiny slot its leg's root once scrutiny chose it (null for a slot no leg uses). The recorders below then keep each path's
     * own plan order and no other: a slow path never holds back another path's saves, reviews or "over" signals. Null on every
     * other run, which keeps the one plan order (parallel-calls spec §2.1).
     */
    const pathPartOf = pathsRunPaths === null || shapePlan === null ? null
      : (position: number): number | null => position < rootCount ? position : shapeLegAt(position)?.rootIndex ?? null;
    /** Nodes, in plan order (on a path debate, each path's in its own). */
    const nodeRecorder = positionRecorder(totalPlannedNodes, pathPartOf, true);
    /** Each node's reviewer choice, in review order (spec §2.2: the reviewer turn never depends on who finished first). */
    const reviewChoices = positionRecorder(totalPlannedNodes, pathPartOf);
    /** Each node's review, recorded in review order. */
    const reviewRecorder = positionRecorder(totalPlannedNodes, pathPartOf, true);
    /**
     * Spec §2.3 — A FAILURE THAT ENDS THE DEBATE, WITH CALLS IN FLIGHT. The chain that meets it records it with its
     * place in today's serial order (`rank`) and stops the lane: no new call starts, and a call still waiting for a
     * slot is refused unsent (CALL_LANE_STOPPED). Every other chain is awaited, so the calls already sent land their
     * receipts; then the first failure in today's order is thrown, as today.
     */
    let bodyFailed = false;
    /**
     * A chain's RANK is its place in today's serial order, compared item by item: `[batch, phase, …]` — the review
     * batch whose stretch of plan positions holds it (`reviewBatchOf`), then 0 for an author call and its panel and
     * save, 1 for a review, 2 for a re-offered review (then the pass and the place in it), 3 for the batch's round
     * boundary decision; then the plan position.
     */
    type ChainRank = readonly number[];
    const compareRanks = (left: ChainRank, right: ChainRank): number => {
      for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
        const difference = (left[index] ?? -1) - (right[index] ?? -1);
        if (difference !== 0) return difference;
      }
      return 0;
    };
    const bodyFailures: { readonly rank: ChainRank; readonly error: unknown }[] = [];
    /**
     * Ruling R26 — WHERE IN TODAY'S ORDER EACH SPEND STOP WAS RAISED: the rank of the chain step that set
     * `runBodyBudgetStop`. A round boundary's decision (no model call) runs exactly where today's loop still reaches it:
     * when no stop was raised before that boundary's own review pass (`spendStoppedFrom`).
     */
    const spendStopRanks: ChainRank[] = [];
    const noteSpendStop = (rank: ChainRank): void => { spendStopRanks.push(rank); };
    // Debate shape (spec §3.3 / O6): a stop during the map is a stop before everything in today's order.
    if (mapSpendStop !== null) { runBodyBudgetStop ??= mapSpendStop; noteSpendStop([]); }
    /** Spec §2.3 (O6): no chain starts an AUTHOR or a REVIEW call once this is true. */
    const arguingStopped = (): boolean => bodyFailed || runBodyBudgetStop !== null || tooFewLeftToArgue();
    /**
     * Spec §2.3 — THE KEEP-ALIVE STOP (claim lost, time limit) met by a chain: settled with that refusal, once. The
     * arguing (`argueTogether`) then ends at once, without awaiting the calls in flight.
     */
    const keepAliveStopped = settable<unknown>();
    /**
     * Runs one chain to its end. The returned promise never rejects: a failure is kept (above), and `release` then
     * gives up whatever recorder positions the chain did not commit. `stage.rank` moves on as the chain does.
     * Task 12: a call the lane HELD BACK (the arguing had stopped while it waited) ends the chain as a stop does — its
     * positions given up, never a failure; a keep-alive refusal is a failure, and is also told to `keepAliveStopped`.
     */
    const runChain = (body: (stage: { rank: ChainRank }) => Promise<void>, rank: ChainRank, release: () => void): Promise<void> => {
      const stage = { rank };
      return chainStageScope.run(stage, () => body(stage)).catch((error: unknown) => {
        if (callHeldBack(error)) return;
        bodyFailed = true;
        bodyFailures.push(Object.freeze({ rank: stage.rank, error }));
        callLane?.stop();
        if (keepAliveStop(error)) keepAliveStopped.resolve(error);
      }).finally(release);
    };
    /** Once every chain has settled: the first failure in today's order. A call the stopped lane refused is never the cause. */
    const throwBodyFailure = (): void => {
      const causes = bodyFailures.filter(({ error }) => !(error instanceof TypedDomainError && error.code === CALL_LANE_STOPPED));
      const first = [...(causes.length > 0 ? causes : bodyFailures)].sort((left, right) => compareRanks(left.rank, right.rank))[0];
      if (first !== undefined) throw first.error;
    };
    /**
     * Spec §3.3 step 2: root i argues answer i (assigned-root); without a map, today's legs. Binding note 2 (Task 13):
     * the material is held within root 0's limits (`shapeEngineRootMaterial`), so the room the map kept for root 0 is a
     * ceiling; every root is framed by the same rule.
     */
    const rootLegOf = (rootIndex: number): JudgeLeg => {
      // V4 start step, Task 53 (Task 46's leg): a path's root writes what its angle shows and where it comes out, from its title, question,
      // viewpoints and the gap round's points for it, told the person's reading level (none: no reader field) and reading every path's
      // pack (Task 48's shares); no pack, the leg alone.
      const path = pathsRunPaths?.[rootIndex];
      if (path !== undefined) {
        // Intent first, part 2: a result debate's opening settles the path's question for what the person wants (wording C).
        return legWithWebSources({ kind: "path-root", ...pathRootLegMaterial(path), readingLevel, ...(resultDebate ? { result: true as const } : {}) },
          webPacks, { own: path.pathId });
      }
      const position = shapePositions?.[rootIndex];
      if (position === undefined || position.statement === null || position.mapPoints === null) {
        return rootIndex === 0 ? { kind: "primary-root" } : { kind: "independent-root" };
      }
      // A position with the map's words comes only from the map's own answers (`shapeMapPositions`), and the map runs only
      // where `engineMap` holds (a path's positions carry no map points and took the path's leg above; today's opening
      // carries none either). So a position with words on a debate whose map did not run is a code defect, refused typed:
      // no position is ever framed with the older grading's assigned-root leg.
      if (!engineMap) {
        throw new TypedDomainError("ENGINE_FACTS_INVALID", "A position with the map's words is argued only on a debate whose map ran");
      }
      // P2.6 (spec §5.2 item 6): the map's chosen words, whole; the writer writes only the case (judge.assigned-root.*.v2).
      // The ONE engine-2 bound computed above (pre-flight PF-R35.5); non-null whenever engineMap.
      const material = shapeEngineRootMaterial({ assignedAnswer: position.statement, mapPoints: position.mapPoints,
        pointsRaised: JSON.stringify((position.pointsRaised ?? []).map((point) => ({ text: point.text, rests_on: point.restsOn }))),
        assumptions: JSON.stringify(position.assumptions ?? []) }, rootEngineMaterialChars!);
      const engineLeg: JudgeLeg = { kind: "assigned-root", assignedAnswer: material.assignedAnswer, mapPoints: material.mapPoints,
        engine: { pointsRaised: material.pointsRaised, assumptions: material.assumptions } };
      // W4-1: the case writer reads its path's pack (the sources variant); a path with none, the v2 leg to the byte.
      return legWithWebSources(engineLeg, webPacks, { own: webPathOfRoot(rootIndex) });
    };
    const openFirstPosition = async (primarySeat: RunSeat, leg: JudgeLeg = { kind: "primary-root" }) => {
      const primaryPlan = seatCallPlan(primarySeat, "JUDGE", positionRule(primarySeat));
      const primaryAttempt = await cooldownAttempt({
        callSiteKey: FIRST_POSITION_CALL_SITE_KEY,
        parentNodeId: null,
        plannedLegCount: 1,
        failureScope: "MAKER_POSITION",
        seatMember: primaryPlan.seatMember,
        retrySeatMember: primaryPlan.retryMember,
        attempt: (maxAttempts) => seatCaller.callSeat({
          seat: primarySeat,
          callSiteKey: "JUDGE",
          ...primaryPlan.options,
          contentRefusalBackup: positionBackup,
          call: (member, callSiteKey) => member.judge.judge({
            runId: run.runId,
            subjectItemId: claimed.workItemId,
            callSiteKey,
            // DL4-F4: the question travels as the question, in its own fenced
            // field; the leg's directive is code's and rides the system message.
            // V4 start step, Task 53: on a path debate, the question with the step-2 lines it does not already say (read-d3), on every
            // leg alike, so the debate keeps ONE claim frame (FAIR-01); the run's question line on every other run.
            questionLine: pathsQuestionLine,
            argumentLanguageName: run.argumentLanguageName,
            ...shapeLanguageInput,
            ...lengthGuideOf(judgeLegLengthStep(leg)),
            leg,
            ...webLocatorInput(),
            providerRef: member.providerRef,
            contractHash: settings.judgeContractHash,
            bound: { ...guidedCallBound(settings.judgeBound, judgeLegLengthStep(leg), lengthGuidance), maxAttempts }
          })
        })
      }).catch((error: unknown) => {
        // Task M2 (spec §14.4.1): the author's own first call is the one stop that
        // leaves nothing to answer from. A ceiling that refuses it is below one
        // call — a configuration fault, failed typed under its own code. Anything
        // else, a vendor that reports no usage included, travels as it is.
        throw firstCallCeilingFailure(error) ?? error;
      });
      return primaryAttempt;
    };
    /**
     * Pre-flight PF-B45: per plan position, the maker that REALLY wrote it (the runner-up, or a cheaper maker a refused
     * call moved to), recorded before its statement is told — the shape's writer rule reads it, never the planned maker.
     * Declared before root 0, whose refused answer reads it (R22, `handRefusedRootToSpare`).
     */
    const answeredMakers: (string | undefined)[] = [];
    /**
     * The member (its ref) that actually wrote each plan position, beside its maker. A one-company debate tells its writers apart by
     * model, not company: a leg goes to another model than the one it answers where there is one (`oneCompanyWriterSeat`).
     */
    const answeredRefs: (string | undefined)[] = [];
    /**
     * Who a path's root may be handed to must differ from the root's own seat and from a refused one: by company in a debate of several
     * companies; by member in a one-company debate, whose seats are all one company's (another of its models takes it, if any).
     */
    const handOverKeyOf = (member: Readonly<{ maker: string; providerRef: string }>): string => oneCompany ? member.providerRef : member.maker;
    const rootCallSiteKey = (rootIndex: number): string =>
      rootIndex === 1 ? "JUDGE:root:secondary" : `JUDGE:root:${String(rootIndex)}`;
    /**
     * R22 (owner ruling 2026-10-30, "Yes, use the spare debater") — A POSITION WHOSE ANSWER WAS REFUSED AFTER EVERY
     * REPAIR GOES TO A SPARE DEBATER. 379ad0c99 hands it to the seat's backup; a seat with no usable backup (every seat
     * on the test site, whose legacy book has none) let the refusal fail the debate. A shaped run now hands the position
     * over the way a position whose maker sits out is handed over before its first call (`shapeHandOverRoot`'s SWAP): to
     * a seat no position uses, of a maker that is none of the refused seat's, up, not sitting out, never refused a
     * position and arguing no other one (`shapeSpareForRefusedRoot`). From then on the spare is the position's author for
     * every later step (`rootSeats`, `positionAnswerers`, `answeredMakers`, the node's maker), so its cross-replies, the
     * judges' own-maker rule and the neutral seating all see its maker. It is asked at the position's own site, for the
     * same leg, so every spending gate binds its call as it binds any other (the run's money and attempt ceilings, root
     * 0's first-call phase, the step's allowance, which the preview counts per maker), and its ledger rows sit beside the
     * refused ones under its own route. The switch is told on the progress stream (cause CONTENT_REFUSED), and the answer
     * discloses the stand-in with BACKUP-MODEL-USED (`spareAnswers`). No spare (today's opening: every seat argues a
     * position; a shape that argues every seat), and today's rule stands: the refusal fails the debate.
     */
    const refusedRootSeats = new Set<RunSeat>();
    /** The roots a spare took over: on this pass after a refusal, or on a resumed pass after an earlier one's. */
    const spareRoots = new Set<number>();
    /** How many of those roots a spare answered on this pass; each is a stand-in the answer discloses. */
    let spareAnswers = 0;
    const rootSiteKey = (rootIndex: number): string => rootIndex === 0 ? FIRST_POSITION_CALL_SITE_KEY : rootCallSiteKey(rootIndex);
    /** Hands root `rootIndex` to a spare after its refused answer; false when the failure must travel as today. */
    const handRefusedRootToSpare = async (rootIndex: number, error: unknown): Promise<boolean> => {
      if (shapePlan === null || !(error instanceof JudgeContentRefusedError)) return false;
      const refused = rootSeats[rootIndex]!;
      refusedRootSeats.add(refused);
      const siteKey = rootSiteKey(rootIndex);
      const otherRootMakers = answeredMakers.slice(0, rootCount).filter((_maker, index) => index !== rootIndex);
      // V4 start step, Task 53 (Review Focus 3): a path's root may go to a seat arguing another path (paths may outnumber companies),
      // never to the refused seat's company nor the root's own (`pathsRootHandOver`).
      const spare = pathsRunPaths !== null
        ? pathsRootHandOver({
          makers: rootSeats.map((seat) => handOverKeyOf(seat.main)), rootCount, rootIndex, sitsOut: rootSitsOut,
          refusedMakers: membersOf(refused).map(handOverKeyOf),
          takes: (index) => {
            const seat = rootSeats[index]!;
            return !refusedRootSeats.has(seat) && !seatSitsOut(seat) && seatCaller.plan(seat, siteKey) !== null;
          }
        })
        : shapeSpareForRefusedRoot({
          makers: rootSeats.map((seat) => seat.main.maker), rootCount, rootIndex, sitsOut: rootSitsOut,
          refusedMakers: membersOf(refused).map((member) => member.maker),
          takes: (index) => {
            const seat = rootSeats[index]!;
            return !refusedRootSeats.has(seat) && !seatSitsOut(seat) && seatCaller.plan(seat, siteKey) !== null
              && !otherRootMakers.includes(seat.main.maker);
          }
        });
      if (spare === null) return false;
      const to = rootSeats[spare]!;
      // A path debate's seat that argues another path keeps it, and takes this root too; a seat no root uses trades places.
      if (pathsRunPaths !== null && spare < rootCount) rootSeats[rootIndex] = to;
      else [rootSeats[rootIndex], rootSeats[spare]] = [to, refused];
      spareRoots.add(rootIndex);
      await announceSwitch(backupSwitchEventValue({
        role: "POSITION", seatIndex: refused.pinnedSeatIndex,
        fromProviderRef: refused.main.providerRef, fromCandidateId: refused.main.candidate?.candidateId ?? null,
        toProviderRef: to.main.providerRef, toCandidateId: to.main.candidate?.candidateId ?? null,
        cause: "CONTENT_REFUSED", callSiteKey: siteKey
      }));
      return true;
    };
    /**
     * R22 — A RESUMED PASS KEEPS THE SPARE. Before root `rootIndex`'s first call: a spare whose member answered the root's
     * site on an earlier pass, when no member of the root's own seat did (`shapeSpareThatAnswered`, from the replay
     * book), takes the root again at once. So the refused member is never asked again, and the spare's answer is
     * replayed from the record rather than bought twice; its switch was told on that pass.
     */
    const resumeSpareHandOver = (rootIndex: number): void => {
      if (shapePlan === null || spareRoots.has(rootIndex)) return;
      const siteKey = rootSiteKey(rootIndex);
      const spare = shapeSpareThatAnswered({
        seatRefs: rootSeats.map((seat) => membersOf(seat).map((member) => member.providerRef)), rootCount, rootIndex,
        answeredBy: replayBook.answeredBy((key) => seatBaseCallSiteKey(key) === siteKey), sitsOut: rootSitsOut
      });
      if (spare === null) return;
      refusedRootSeats.add(rootSeats[rootIndex]!);
      [rootSeats[rootIndex], rootSeats[spare]] = [rootSeats[spare]!, rootSeats[rootIndex]!];
      spareRoots.add(rootIndex);
    };
    /**
     * R22: root 0's refused answer goes to a spare, asked at once for the same leg (`handRefusedRootToSpare`); a spare
     * refused in turn goes on to the next one. None left, the refusal travels as today.
     */
    const openRootZeroBySpare = async (refusal: unknown): ReturnType<typeof openFirstPosition> => {
      let refused = refusal;
      for (;;) {
        if (!(await handRefusedRootToSpare(0, refused))) throw refused;
        try {
          return await openFirstPosition(rootSeats[0]!, rootLegOf(0));
        } catch (next) {
          // The spare's own call refused for money spent nothing on it: the debate ends on the refusal, as today.
          if (next instanceof TypedDomainError && next.code === "RUN_CEILING_BELOW_FIRST_CALL") throw refusal;
          refused = next;
        }
      }
    };
    resumeSpareHandOver(0);
    // V4 start step, Task 53 (item wait-d1): a path is ARGUING when its root's author call starts.
    if (pathsRunPaths !== null) pathMarks.step(pathsRunPaths[0]!.pathId, "ARGUING");
    let primaryAttempt = await openFirstPosition(rootSeats[0]!, rootLegOf(0)).catch(openRootZeroBySpare);
    // Fix (d): root 0 cannot be dropped — nothing would exist to answer from — so when its member sat out, the next
    // member that does not sit out opens instead (the two seats trade roots, above).
    for (let next = 1; primaryAttempt.kind === "HALTED" && rootSitsOut(0) && next < rootSeats.length; next += 1) {
      if (rootSitsOut(next)) continue;
      [rootSeats[0], rootSeats[next]] = [rootSeats[next]!, rootSeats[0]!];
      primaryAttempt = await openFirstPosition(rootSeats[0]!, rootLegOf(0)).catch(openRootZeroBySpare);
    }
    if (primaryAttempt.kind === "HALTED") {
      throw new TypedDomainError(
        "MAKER_POSITION_UNAVAILABLE",
        "The primary maker position failed after the full cooldown and final-retry courtesy"
      );
    }
    if (spareRoots.has(0)) spareAnswers += 1;
    const judged = primaryAttempt.value.value;
    // A15: the member that ANSWERED root 0 — its lineage, its panel's author
    // (controller carry 8), and the writer of its cross-exchanges.
    const primaryMaker = primaryAttempt.value.member;
    positionAnswerers.set(0, primaryMaker);
    // B9: the node's author is the model that actually wrote it — the member
    // that answered root 0, or the cheaper maker its refused first call moved to.
    const rootAuthor = actualAuthor(FIRST_POSITION_CALL_SITE_KEY, primaryMaker);
    answeredMakers[0] = rootAuthor.maker;
    answeredRefs[0] = rootAuthor.providerRef;
    const reduced = reduceAssessment({
      claimType: judged.normalizedClaim.claimType,
      assessment: judged.assessment,
      compositionRow,
      reducerVersion: judgementPolicy.reducerVersion
    });
    if (reduced.kind !== "REDUCED") {
      throw new TypedDomainError("COMPOSITION_UNRESOLVED", `No ratified composition for ${reduced.claimType}`);
    }

    interface AuthoredDebateNode {
      readonly nodeId: string;
      readonly statement: string;
      readonly provenanceRef: string;
      readonly reducedJudgementId: string;
      readonly wayOfKnowing: WayOfKnowing;
      readonly locator: string | null;
      readonly restatementStatus: "PASS" | "FAIL" | "NOT_SAMPLED";
      readonly reversalPoint: string;
      readonly authorIndex: number;
      readonly maker: string;
      /** A15: the seat member that actually wrote this node (main or runner-up). */
      readonly member: SeatMember;
      /**
       * S6-1 / T11: the panel dispersion recorded on THIS node's reduced
       * judgement (T3's `dispersion`), carried so the winning root's
       * disagreement is read from the node that actually earned it. `null` is
       * s04's ABSENT case — fewer than two parseable judgements — and is a
       * runtime value the label ladder reads, never a zero it can compare.
       */
      readonly panelDispersion: number | null;
      /**
       * Debate shape (spec §3.3 step 7): the node's panel-selected base score (its reduced judgement's tau), read by
       * scrutiny's "weak" need. Carried on every run; only a shaped run reads it.
       */
      readonly baseTau: number;
      /**
       * T5 / S3-1: every edge this node sources, carried to the node's ONE
       * review call so the reviewer measures them all on the visit it was
       * already making. A root sources none.
       */
      readonly sourcedEdges: readonly {
        readonly edgeId: string;
        readonly targetStatement: string;
        readonly polarity: "support" | "attack";
      }[];
    }
    /**
     * Every node saved so far, keyed by its PLAN POSITION (root i → i, expansion leg j → M + j, cross-exchange k →
     * M + E + k). Nodes are saved through the node recorder, in plan order, so this map's insertion order — the order
     * reviews are taken in — is today's serial order whatever order the calls finished in.
     */
    const authoredNodes = new Map<number, AuthoredDebateNode>();
    /**
     * Engine redesign R3 (spec §5.2 items 2, 6; cross-plan ruling PF-R41.7): the map's words, assumptions and bases for
     * every reader (investigations, judges, the writer's verdict material, the story), from the nodes saved so far
     * (`authoredNodes`, synchronous: never a chain's pending slot, pre-flight PF-R35.10). Read after the arguing, when every
     * position and point is saved. Null on a path debate, today's opening or a map fallback.
     */
    const engineMapFactsNow = (): EngineMapFacts | null => engineMap && shapeMapArgued && shapePositions !== null && shapePlan !== null
      && debateShapeMap !== null
      ? engineMapFactsOf({ positions: shapePositions, legs: shapePlan.legs, keyPoints: debateShapeMap.keyPoints,
        nodeIdAt: (position) => authoredNodes.get(position)?.nodeId ?? null })
      : null;
    const haltedExpansionRecords: HaltedExpansionRecord[] = [];
    // S2-3 / J5: way-of-knowing downgrades are bound to the node the graph
    // minted, never to the work item the judge was called with (codex T4-r1 B2).
    const wayOfKnowingDowngrades: WayOfKnowingDowngradeRecord[] = [];
    const hiddenReviewRecords: Array<{
      readonly nodeId: string;
      readonly record: HaltedExpansionRecord;
    }> = [];
    /**
     * T6 / S4-2 / J14 — the SECOND route into class H/D. The review LANDED and
     * returned `cannot-assess`, so the node carries no judged basis, exactly as
     * if the review had died — but the call succeeded, so there is no transport
     * outcome to name and `hiddenReviewRecords` above cannot hold it. The call
     * site is real and is captured at the site that made the call, never
     * reconstructed from the node id.
     */
    const unassessedReviewRecords: Array<{
      readonly nodeId: string;
      readonly callSiteKey: string;
      readonly outcome: "cannot-assess";
    }> = [];
    /**
     * Engine 2 (spec §4.2a rule 2; INTERFACE §7.2): each cross-reply's support link to its own answer, recorded where
     * the cross-reply is saved (`argueShapeCross`, `crossChain`, the serial cross-exchange). It stays in the graph and
     * on record; the link rules give it no weight.
     */
    const ownReplyEdgeIds = new Map<string, readonly string[]>();
    /**
     * A14's investigation calls fill this (a cannot-assess point's investigation outcome as a review status) before
     * `engineServeLinked` is read; A14 writes its investigation rows only after the serve decision, on the served graph.
     */
    const engineInvestigated = new Map<string, EngineReviewStatus>();
    const noteOwnReplyEdges = (saved: AuthoredDebateNode): void => {
      ownReplyEdgeIds.set(saved.nodeId, Object.freeze(
        saved.sourcedEdges.filter((edge) => edge.polarity === "support").map((edge) => edge.edgeId)));
    };
    /**
     * Engine 2: the link rules on a materialised graph, read from the reviews recorded so far (a disputed point counts
     * for less, an own reply is not support, a cannot-assess point keeps its links at the reduced weight and its
     * standing).
     */
    const engineLinkedGraphNow = async (graph: EvaluationSnapshot, reviewedNodeIds: readonly string[]):
      Promise<EngineLinkedGraph> => {
      const [disputedNodeIds, cannotAssessNodeIds] = !pointsReviewed
        ? [[], []] as const
        : await Promise.all([this.#judgements.readDisputedNodeIds(run.runId), this.#judgements.readCannotAssessNodeIds(run.runId)]);
      return engineLinkedGraph({ engine, snapshot: graph, reviewedNodeIds, disputedNodeIds, cannotAssessNodeIds,
        ownReplyEdgeIds, investigated: engineInvestigated });
    };

    /** One authoring leg: the seat that writes it, what it is asked, and where its node goes. */
    interface AuthorPositionInput {
      readonly authorIndex: number;
      /** A15: the seat that writes this node — POSITION, SUPPORT_ATTACK or a cross-exchange seat. */
      readonly seat: RunSeat;
      /**
       * DL4-F4: the authoring leg, TYPED. This parameter used to be a
       * `questionLine: string` that the four call sites below built by
       * concatenating a directive, the run's question and a previous model's
       * statement — the string the judge envelope then wrapped whole as one
       * "untrusted" field. There is no longer a parameter that can carry a
       * directive into the data or a statement into the directive.
       */
      readonly leg: JudgeLeg;
      readonly callSiteKey: string;
      /**
       * Debate shape (Task 13 fix round 1): the makers this leg must not be written by, as a rule on every member of
       * its seat (main and backup) and on a call moved to a cheaper maker. Absent on today's legs.
       */
      readonly makerBar?: (member: Readonly<{ maker: string }>) => boolean;
      /**
       * R22 (owner ruling 2026-10-30): the leg's JUDGEMENT_SCHEDULED receipt was already written, for the call whose
       * refused answer this one takes over (a spare debater's), so this call writes none of its own. Absent: today's.
       */
      readonly receiptWritten?: true;
      readonly role: string;
      readonly parentNodeId: string | null;
      readonly childKind: "support" | "defeater" | null;
      readonly siblingOrdinal: number;
      readonly plannedLegCount: number;
      /** Grouped panel scoring: the node's plan position (its panel joins its path's round); absent, its panel is per argument. */
      readonly panelPosition?: number;
      readonly explorationDecision: "continue" | "deepen" | "challenge";
      readonly edges: readonly {
        readonly targetNodeId: string;
        readonly targetStatement: string;
        readonly polarity: "support" | "attack";
      }[];
    }
    /**
     * What one leg's author call is given (spec §2.1): a reply or a cross-exchange is asked before its parent is saved,
     * so its parent may be a `LaterParentNode` — named in its hold and halt records once saved.
     */
    type AuthorCallInput = Omit<AuthorPositionInput, "parentNodeId"> & {
      readonly parentNodeId: string | null | LaterParentNode;
    };
    /** What a node's save needs from its leg: where the node goes in the graph. */
    type SaveInput = Pick<AuthorPositionInput,
      "authorIndex" | "parentNodeId" | "childKind" | "siblingOrdinal" | "explorationDecision" | "edges">;
    /** What one leg's author call and panel produced, before anything of it is saved. */
    interface AuthoredPosition {
      readonly judged: typeof judged;
      readonly reduced: Extract<ReturnType<typeof reduceAssessment>, { readonly kind: "REDUCED" }>;
      readonly selection: Awaited<ReturnType<typeof runNodePanel>>;
      /** B9: the model that actually wrote the node (a moved call's cheaper maker). */
      readonly author: Readonly<{ maker: string; providerRef: string }>;
      /** A15: the member that ANSWERED — main or runner-up. */
      readonly member: SeatMember;
    }

    /**
     * Parallel AI calls (spec 2026-10-12 §2.1) — ONE LEG'S AUTHOR CALL AND ITS PANEL, NOTHING SAVED: the first half of
     * what `authorPosition` used to do in one go. Legs run together this way while their nodes are saved in plan order
     * (`saveAuthored`, through the node recorder). Its one database write is the leg's JUDGEMENT_SCHEDULED receipt,
     * started BESIDE the author call rather than awaited before it, so chains started together reach the call lane in
     * the order they were started; a receipt's place in the ledger follows the clock (O7). A receipt that cannot be
     * written still fails the leg, once its call has settled.
     */
    const authorAndPanel = async (
      input: AuthorCallInput,
      /**
       * Spec §2.1: told the node's statement once its author call returned, before its panel — replies start from it —
       * with the maker that actually wrote it (pre-flight PF-B45).
       */
      authoredStatement?: (statement: string, maker: string, providerRef: string) => void
    ): Promise<
      | { readonly kind: "AUTHORED"; readonly value: AuthoredPosition }
      | { readonly kind: "HALTED"; readonly record: HaltedExpansionRecord }
    > => {
      const scheduled: Promise<unknown> = input.receiptWritten === true ? Promise.resolve() : this.#ledger.append({
        runId: run.runId,
        attemptId: runnerAttemptId,
        actionKind: "JUDGEMENT_SCHEDULED",
        subjectItemId: claimed.workItemId,
        stanceAtAction: "UNASSIGNED",
        outcome: "OK",
        actorRef: settings.workerId,
        inputHash: hash({ leg: input.leg, questionLine: run.questionLine, workItemId: claimed.workItemId }),
        contractHash: settings.judgeContractHash,
        startedAt: new Date(),
        finishedAt: new Date()
      });
      // Read once the call has settled (below); never left without a handler meanwhile.
      scheduled.catch(() => undefined);
      // One call at a time (today's engine): the receipt is written before the call, as it always was.
      if (!callsRunTogether) await scheduled;
      const childPlan = seatCallPlan(
        input.seat,
        input.callSiteKey,
        input.seat.role === "POSITION" ? positionSeatRule(input.seat, input.makerBar) : input.makerBar
      );
      if (input.makerBar !== undefined) movedCallBars.set(seatBaseCallSiteKey(input.callSiteKey), input.makerBar);
      /** The seat member asked last, named by the team's alarm when an error of ours skips its turn. */
      const asked: { member: SeatMember | null } = { member: null };
      const childAttempt = await cooldownAttempt({
        callSiteKey: input.callSiteKey,
        parentNodeId: input.parentNodeId,
        plannedLegCount: input.plannedLegCount,
        failureScope: input.parentNodeId === null ? "MAKER_POSITION" : "EXPANSION",
        haltsOnContentRefusal: input.parentNodeId !== null,
        // An error of ours in this AI's turn skips it as an AI that could not answer (own-error-skip.ts): a reply or a
        // cross-exchange halts its leg; a path debate's later root drops its path, as a root whose AI was not reached does.
        // Any other run's root ends the debate when it cannot be answered, so its error travels as it is, as today.
        ...(input.parentNodeId !== null || pathsRunPaths !== null
          ? { ownErrorSkip: { seat: input.seat, asked: () => asked.member } } : {}),
        seatMember: childPlan.seatMember,
        retrySeatMember: childPlan.retryMember,
        attempt: (maxAttempts) => seatCaller.callSeat({
          seat: input.seat,
          callSiteKey: input.callSiteKey,
          ...childPlan.options,
          // R22: a root's refused answer goes to its seat's backup; a reply's or a cross-exchange's halts its leg.
          ...(input.parentNodeId === null && input.seat.role === "POSITION" ? { contentRefusalBackup: positionBackup } : {}),
          call: (member, callSiteKey) => (asked.member = member).judge.judge({
            runId: run.runId,
            subjectItemId: claimed.workItemId,
            callSiteKey,
            // V4 start step, Task 53: on a path debate, the question with the step-2 lines it does not already say (read-d3), on every
            // leg alike, so the debate keeps ONE claim frame (FAIR-01); the run's question line on every other run.
            questionLine: pathsQuestionLine,
            argumentLanguageName: run.argumentLanguageName,
            ...shapeLanguageInput,
            ...lengthGuideOf(judgeLegLengthStep(input.leg)),
            leg: input.leg,
            // W4-1: on a debate with packs, "looked up" stays only for one of its extract ids.
            ...webLocatorInput(),
            providerRef: member.providerRef,
            contractHash: settings.judgeContractHash,
            bound: { ...guidedCallBound(settings.judgeBound, judgeLegLengthStep(input.leg), lengthGuidance), maxAttempts }
          })
        })
      }).catch(async (error: unknown) => {
        // The receipt was written first today; its own failure is the earlier one.
        await scheduled;
        throw error;
      });
      await scheduled;
      // Grouped panel scoring: a halted node has no panel, so its path's round no longer waits for it (its halt record then
      // waits for earlier saves).
      if (childAttempt.kind === "HALTED" && input.panelPosition !== undefined) panelPathBatch?.release(input.panelPosition);
      if (childAttempt.kind === "HALTED") return childAttempt;
      const childJudged = childAttempt.value.value;
      // A15: the member that ANSWERED — main or runner-up — is the node's maker
      // lineage, the panel's author (controller carry 8) and the reviewer rule's
      // author. Cross-exchange chains read `positionAnswerers` for their writer.
      const selectedMaker = childAttempt.value.member;
      // Pre-flight PF-B42: keyed by ROOT index on a shaped run (a root's `authorIndex`; its seat index is not its root
      // index there); by seat index, as today, otherwise.
      if (input.seat.role === "POSITION") positionAnswerers.set(shapePlan === null ? input.seat.seatIndex : input.authorIndex, selectedMaker);
      // B9: the author is the model that actually wrote this node (a moved call's cheaper maker).
      const author = actualAuthor(input.callSiteKey, selectedMaker);
      const childReduced = reduceAssessment({
        claimType: childJudged.normalizedClaim.claimType,
        assessment: childJudged.assessment,
        compositionRow,
        reducerVersion: judgementPolicy.reducerVersion
      });
      if (childReduced.kind !== "REDUCED") {
        throw new TypedDomainError("COMPOSITION_UNRESOLVED", `No ratified composition for ${childReduced.claimType}`);
      }
      authoredStatement?.(childJudged.statement, author.maker, author.providerRef);
      // Spec §2.3: once the author call was sent, its panel always runs — it finishes a paid step.
      const childSelection = await runNodePanel({
        authorMaker: author.maker,
        authorProviderRef: author.providerRef,
        authorJudgementRef: childJudged.provenanceRef,
        authorAssessment: childJudged.assessment,
        claimType: childJudged.normalizedClaim.claimType,
        statement: childJudged.statement,
        cites: { wayOfKnowing: childJudged.wayOfKnowing, locator: childJudged.locator },
        callSiteKey: `PANEL:${input.callSiteKey}`,
        // The PANEL assesses a node against THE DEBATE'S QUESTION. It used to
        // receive the leg's concatenated instruction string, so a parent's
        // statement rode into the panel prompt as well (DL4-F4).
        questionLine: run.questionLine,
        ...(input.panelPosition === undefined ? {} : { position: input.panelPosition }),
        // A stop here travels to the phase catch that authored this node.
        onSpendStop: "TRAVEL"
      });
      return { kind: "AUTHORED", value: Object.freeze({
        judged: childJudged, reduced: childReduced, selection: childSelection, author, member: selectedMaker
      }) };
    };

    /**
     * Parallel AI calls (spec 2026-10-12 §2.1) — SAVING ONE NODE IN ITS PLAN POSITION, the second half of what
     * `authorPosition` used to do: the node, its restatement and its edges (one graph write), its way-of-knowing and
     * panel-degradation records, its reduced judgement, and its place in `authoredNodes`. Only the node recorder
     * calls it, so nodes are saved in today's serial order whatever order their calls finished in.
     */
    /**
     * V4 start step, Task 53 (item wait-d1): the path each saved point is under (its leg's root's path), by node id; a root is not a
     * point and is not here. Its marks follow it: PUT_FORWARD when saved, CHECKING when its review is sent, CHECKED when recorded.
     */
    const pointPathIds = new Map<string, PathId>();
    const pathOfPosition = (position: number): PathId | null => {
      if (pathsRunPaths === null) return null;
      const rootIndex = position < rootCount ? position : shapeLegAt(position)?.rootIndex;
      return rootIndex === undefined ? null : pathsRunPaths[rootIndex]?.pathId ?? null;
    };
    const saveAuthored = async (position: number, input: SaveInput, authored: AuthoredPosition,
      /** Told the node's id once its graph write committed, so a save that fails after it can set that point aside. */
      minted?: { nodeId: string | null }): Promise<AuthoredDebateNode> => {
      const { judged: childJudged, reduced: childReduced, selection: childSelection, author } = authored;
      const { created: childNodeId, minted: childSourcedEdges } = await this.#graph.withGraphWrite(run.runId, async (writer) => {
        const created = await writer.addNode({
          runId: run.runId,
          statementText: childJudged.statement,
          claimType: childJudged.normalizedClaim.claimType,
          parentNodeId: input.parentNodeId,
          childKind: input.childKind,
          siblingOrdinal: input.siblingOrdinal,
          generationStatus: "complete",
          pathStatus: "active",
          explorationDecision: input.explorationDecision,
          provenanceRef: childJudged.provenanceRef,
          wayOfKnowing: childJudged.wayOfKnowing,
          locator: childJudged.locator,
          valueLaden: childJudged.valueLaden
        });
        await writer.addStrangerRestatement({
          nodeId: created,
          text: childJudged.restatementText,
          checkStatus: childJudged.restatementStatus
        });
        const minted: { readonly edgeId: string; readonly targetStatement: string; readonly polarity: "support" | "attack" }[] = [];
        for (const edge of input.edges) {
          const edgeId = await writer.addEdge({
            runId: run.runId,
            sourceNodeId: created,
            targetKind: "NODE",
            targetNodeId: edge.targetNodeId,
            targetEdgeId: null,
            targetEdgePolarity: null,
            polarity: edge.polarity,
            kind: edge.polarity === "attack" ? "rebutting" : null,
            strength: null,
            magnitudeStatus: "UNKNOWN",
            // T5 / S3-1: the stamp names the role that will measure this edge.
            strengthSource: "REVIEWER",
            provenanceRef: childJudged.provenanceRef
          });
          minted.push({ edgeId, targetStatement: edge.targetStatement, polarity: edge.polarity });
        }
        return { created, minted: Object.freeze(minted) };
      });
      if (minted !== undefined) minted.nodeId = childNodeId;
      const childReducedJudgementId = await this.#judgements.recordReduced({
        runId: run.runId,
        nodeId: childNodeId,
        rawArtifactRef: childJudged.provenanceRef,
        tau: childSelection.tau,
        numberKind: settings.judgementNumberKind,
        producer: settings.judgementProducer,
        wayOfKnowing: childJudged.wayOfKnowing,
        uncertaintyLadderPosition: childReduced.uncertaintyLadderPosition,
        uncertaintyDrivers: childReduced.drivers,
        scoreCaps: childReduced.caps,
        holes: childReduced.holes,
        branchIdentifier: childReduced.branch,
        reducerVersion: ENGINE2_REDUCER_VERSION,
        judgeWeightVersion: judgementPolicy.judgeWeightVersion,
        selectedJudgementRef: childSelection.selectedJudgementRef,
        dispersion: childSelection.dispersion,
        panelContractHashes: childSelection.panelContractHashes,
        disagreement: childSelection.disagreement
      });
      // Only once every write of the node took: a node whose save failed has no record here (it may be left out and set aside).
      // Reclaim resume: an earlier copy's node with this author reply is this node; its recorded review is this one's.
      replayBook.adopt(childNodeId, childJudged.provenanceRef);
      if (childJudged.wayOfKnowingDowngrade !== null) {
        wayOfKnowingDowngrades.push(bindWayOfKnowingDowngrade(childJudged.wayOfKnowingDowngrade, childNodeId));
      }
      // S2-2 / J13(b): one record per node whose panel degraded, bound to the node the graph minted.
      for (const mark of childSelection.marks) {
        panelDegradations.push(Object.freeze({
          subjectRef: childNodeId,
          mark,
          reason: childSelection.panelFailureReason ?? "Every non-author panel member failed"
        }));
      }
      if (childSelection.closeCallAdded > 0) {
        closeCallExtensions.push(Object.freeze({ nodeId: childNodeId, added: childSelection.closeCallAdded }));
      }
      const node: AuthoredDebateNode = Object.freeze({
        nodeId: childNodeId,
        sourcedEdges: childSourcedEdges,
        statement: childJudged.statement,
        provenanceRef: childJudged.provenanceRef,
        reducedJudgementId: childReducedJudgementId,
        wayOfKnowing: childJudged.wayOfKnowing,
        locator: childJudged.locator,
        restatementStatus: childJudged.restatementStatus,
        reversalPoint: childJudged.assessment.critic.summary,
        panelDispersion: childSelection.dispersion,
        baseTau: childSelection.tau,
        authorIndex: input.authorIndex,
        maker: author.maker,
        member: authored.member
      });
      authoredNodes.set(position, node);
      const pointPath = position < rootCount ? null : pathOfPosition(position);
      if (pointPath !== null) {
        pointPathIds.set(childNodeId, pointPath);
        pathMarks.point(pointPath, childNodeId, "PUT_FORWARD");
      }
      return node;
    };

    /**
     * The serial phases (expansion legs and cross-exchanges; Task 11 makes them chains too): a leg, then its node
     * saved in its plan position. Serially, every earlier position is already saved or never will be, so they are
     * given up first and the save never waits.
     */
    /**
     * One answered turn's save, as `saveAuthored` (and `after`, a path root's own row), or the turn left out when the save failed for a
     * cause that repeats (`unsavedTurnLeftOut`): its point set aside, out of `authoredNodes`. Any other failure travels, marked with its turn.
     */
    const saveOrLeaveOut = async (position: number, input: SaveInput & Readonly<{ callSiteKey: string; seat: RunSeat; plannedLegCount: number }>,
      authored: AuthoredPosition, at: Readonly<{ step: OwnErrorSkipStep; rank: readonly number[]; ends: Map<number, OwnErrorTurnRecord> | null }>,
      after?: (node: AuthoredDebateNode) => Promise<void>):
      Promise<Readonly<{ kind: "SAVED"; node: AuthoredDebateNode } | { kind: "LEFT_OUT"; record: HaltedExpansionRecord }>> => {
      const minted: { nodeId: string | null } = { nodeId: null };
      try {
        const node = await saveAuthored(position, input, authored, minted);
        try {
          await after?.(node);
        } catch (error) {
          // The point is saved but its root row is not: it is taken back out of everything this copy keeps for it.
          authoredNodes.delete(position);
          pointPathIds.delete(node.nodeId);
          const keepOthers = <T>(list: T[], of: (entry: T) => string | null): void => {
            for (let index = list.length - 1; index >= 0; index -= 1) if (of(list[index]!) === node.nodeId) list.splice(index, 1);
          };
          keepOthers(wayOfKnowingDowngrades, (entry) => entry.subjectRef);
          keepOthers(panelDegradations, (entry) => entry.subjectRef);
          keepOthers(closeCallExtensions, (entry) => entry.nodeId);
          throw error;
        }
        return Object.freeze({ kind: "SAVED" as const, node });
      } catch (error) {
        const record = await unsavedTurnLeftOut({ error, step: at.step, callSiteKey: input.callSiteKey, parentNodeId: input.parentNodeId,
          plannedLegCount: input.plannedLegCount, seat: input.seat, member: authored.member, rank: at.rank, mintedNodeId: minted.nodeId,
          ends: at.ends, position });
        if (record === null) throw error;
        return Object.freeze({ kind: "LEFT_OUT" as const, record });
      }
    };

    const authorPosition = async (input: AuthorPositionInput, position: number): Promise<
      | { readonly kind: "AUTHORED"; readonly value: AuthoredDebateNode }
      | { readonly kind: "HALTED"; readonly record: HaltedExpansionRecord }
    > => {
      const authored = await authorAndPanel(input);
      if (authored.kind === "HALTED") return authored;
      nodeRecorder.skipBelow(position);
      const rank = rankNow();
      const saved = await nodeRecorder.commit(position, () => saveOrLeaveOut(position, input, authored.value,
        { step: input.parentNodeId === null ? "MAKER_POSITION" : "EXPANSION", rank, ends: null }));
      return saved.kind === "SAVED" ? { kind: "AUTHORED", value: saved.node } : { kind: "HALTED", record: saved.record };
    };

    /**
     * Fix (d): root `rootIndex` is dropped (`satOutDuringRun`) when its member sits out; false otherwise. Debate shape
     * (spec §3.3 step 2, INTERFACE §7; pre-flight PF-B41): before the root's first call (`beforeCall`), a shaped run
     * hands the root over to a working seat instead (SWAP with a seat no root uses, or SHARE one), and it is not
     * dropped. After a call was made under the old seat it is never handed over: the root is dropped as today.
     */
    const dropSatOutRoot = (rootIndex: number, beforeCall: boolean): boolean => {
      if (!rootSitsOut(rootIndex)) return false;
      if (shapePlan !== null && beforeCall && pathsRunPaths !== null) {
        // V4 start step, Task 53 (Review Focus 3): a busy company's path root goes to another company's seat, a spare first, else one
        // arguing another path (which keeps its own); none left, the root drops as today.
        const to = pathsRootHandOver({ makers: rootSeats.map((seat) => handOverKeyOf(seat.main)), rootCount, rootIndex, sitsOut: rootSitsOut,
          refusedMakers: [], takes: (index) => seatCaller.plan(rootSeats[index]!, rootCallSiteKey(rootIndex)) !== null });
        if (to !== null) {
          if (to >= rootCount) [rootSeats[rootIndex], rootSeats[to]] = [rootSeats[to]!, rootSeats[rootIndex]!];
          else rootSeats[rootIndex] = rootSeats[to]!;
          return false;
        }
      } else if (shapePlan !== null && beforeCall) {
        const handOver = shapeHandOverRoot({ makers: rootSeats.map((seat) => seat.main.maker), rootCount, rootIndex, sitsOut: rootSitsOut });
        if (handOver.kind === "SWAP") {
          [rootSeats[rootIndex], rootSeats[handOver.withIndex]] = [rootSeats[handOver.withIndex]!, rootSeats[rootIndex]!];
          return false;
        }
        if (handOver.kind === "SHARE") {
          rootSeats[rootIndex] = rootSeats[handOver.withIndex]!;
          return false;
        }
      }
      satOutDuringRun.add(rootIndex);
      return true;
    };

    // DR-184/C-10: reviews are interleaved at round boundaries. Coverage is
    // invariant; reviewer assignment may change because rotation observes the
    // latest landed review, and that behaviour change is deliberately declared.
    const reviewScheduledNodeIds = new Set<string>();
    /**
     * Per node, the makers whose reply to its review was refused after every repair (`NodeReviewContentRefusedError`).
     * Such a reply is its reviewer's, not the point's: the point is offered to another reviewer, never to these makers
     * again, and only when no other maker may take it does the review end as unavailable (`offeredToAnotherReviewer`).
     * In a one-company debate it is kept per AI (its ref), as several AIs are one company's, and an AI that could not answer
     * at all, or that spent its tries there, is in it too (`reviewerKeyOf`).
     */
    const refusedReviewers = new Map<string, Set<string>>();
    /**
     * Per point of a one-company debate, the company's AIs its review was not sent to while somebody else was left (`own-company-checks.ts`).
     * When nobody else is left they are offered it once more, as the last ones; null: they were.
     */
    const reviewersNotSent = new Map<string, Set<string> | null>();
    const reviewerKeyOf = (member: SeatIdentity): string => oneCompany ? member.providerRef : member.maker;
    /**
     * Per node, its refused review replies in this copy of the run: the last one's FAILED ledger row and every refused call's
     * attempts, so a review given up on them records them as a halted review records its transport's.
     */
    const refusedReviewReplies = new Map<string, Readonly<{ ledgerEntryRef: string; attempts: number }>>();
    /**
     * Per node of a debate of several companies, the last review of it that could not be delivered or was not sent
     * (`checksSpareTheirGates`), already recorded as halted: with no other reviewer left the node ends unreviewed on it.
     */
    const undeliveredReviews = new Map<string, HaltedExpansionRecord>();
    /** The reviewer seat chosen for one node, with the member it calls first. */
    interface ReviewerChoice {
      readonly seat: RunSeat;
      readonly maker: string;
      readonly plan: ReturnType<typeof seatCallPlan>;
    }
    /** The reviewer seats in the order one node tries them, and those that may still review it, each with its first member. */
    const reviewerCandidatesOf = (authoredNode: AuthoredDebateNode, reviewCallSiteKey: string) => {
      if (oneCompany) {
        const inOrder = oneCompanyCheckers({ writerRef: authoredNode.member.providerRef,
          answeredHere: replayBook.answeredBy((key) => seatBaseCallSiteKey(key) === reviewCallSiteKey),
          passedOver: (ref) => refusedReviewers.get(authoredNode.nodeId)?.has(ref) === true });
        return { reviewerSeats: inOrder.map((checker) => checker.seat),
          candidates: inOrder.map((checker) => ({ seat: checker.seat, maker: checker.maker, plan: seatCallPlan(checker.seat, reviewCallSiteKey) })) };
      }
      // A15 (R5): reviewers come from the REVIEWER seats, and a seat may review
      // only through a member of a different maker than the author — checked
      // per member, so whichever member answers is held to the same rule. Nor
      // through a maker whose reply to this node's review was refused.
      const refused = refusedReviewers.get(authoredNode.nodeId);
      const differentMaker = (member: SeatIdentity): boolean => member.maker !== authoredNode.maker && refused?.has(member.maker) !== true;
      // Final review I2 (REVIEWER): on an assigned run the maker rotation below
      // starts at a SITE-PURE offset (`seatRotationOffset`), so no listed reviewer
      // seat can sit idle for a whole run — two seats of one maker, or a third
      // behind two that alternate. The legacy (unassigned) book keeps today's order.
      const reviewerSeats = seatBook.assigned
        ? rotateSeats(seatBook.reviewer, seatRotationOffset({ runId: run.runId, role: "REVIEWER", callSiteKey: reviewCallSiteKey }))
        : seatBook.reviewer;
      // Fix (d): a seat whose members all sit out is never chosen to review.
      const candidates = reviewerSeats.flatMap((seat) => {
        if (seatSitsOut(seat)) return [];
        const planned = seatCallPlan(seat, reviewCallSiteKey, differentMaker);
        const first = seatCaller.plan(seat, reviewCallSiteKey, planned.options);
        return first === null ? [] : [{ seat, maker: first.maker, plan: planned }];
      });
      return { reviewerSeats, candidates };
    };
    /** Today's failure of a node no reviewer could review. */
    const reviewUnavailable = (authoredNode: AuthoredDebateNode): TypedDomainError => new TypedDomainError(
      "NODE_REVIEW_UNAVAILABLE",
      `No valid cross-maker review was recorded for node ${authoredNode.nodeId}`
    );
    /**
     * Today's reviewer choice for ONE node, given the latest reviewer of its author's maker. "MEMBERS_SAT_OUT" ends
     * the arguing (`membersSatOutStop`); a node no maker but its author's could review throws, as always. A node whose every
     * other reviewer's reply was refused, or could not be asked for, is "REFUSED_BY_EVERY_REVIEWER": its review is given up (`reviewGivenUp`).
     * A one-company debate asks the first of its ordered list; with nobody left on it the review is given up the same way, and
     * neither ends the arguing.
     */
    const chooseReviewer = (authoredNode: AuthoredDebateNode, latestReviewerMaker: string | null):
      | { readonly kind: "MEMBERS_SAT_OUT" }
      | { readonly kind: "REFUSED_BY_EVERY_REVIEWER" }
      | { readonly kind: "REVIEW"; readonly reviewer: ReviewerChoice } => {
      // Reclaim resume: a node an earlier copy saved from the same reply keeps that copy's review site (`siteNodeId`).
      const reviewCallSiteKey = `JUDGE:review:${replayBook.siteNodeId(authoredNode.nodeId)}`;
      const { reviewerSeats, candidates: reviewerCandidates } = reviewerCandidatesOf(authoredNode, reviewCallSiteKey);
      if (oneCompany) {
        const first = reviewerCandidates[0];
        return first === undefined ? { kind: "REFUSED_BY_EVERY_REVIEWER" } : { kind: "REVIEW", reviewer: first };
      }
      // Its last reviewer could not be reached: the node ends unreviewed, as when there was no other to offer it to, and the arguing goes on.
      if (reviewerCandidates.length === 0 && undeliveredReviews.has(authoredNode.nodeId)) return { kind: "REFUSED_BY_EVERY_REVIEWER" };
      // Fix (d): every reviewer that could judge this node sits out — the same state as too few members left, so
      // the arguing ends here and the node keeps its own panel's footing (`membersSatOutStop`), never a dead run.
      // Finding 3 (review, 2026-10-12): only when a reviewer seat's member actually sat out; a node that never had a
      // reviewer of another maker keeps today's DIFFERENT_MAKER_REVIEWER_UNAVAILABLE (selectDifferentMakerReviewer).
      if (reviewEndsForMembersSatOut({
        book: sitOut,
        reviewerRefs: reviewerSeats.flatMap((seat) => membersOf(seat).map((member) => member.providerRef)),
        candidateMakers: reviewerCandidates.map((candidate) => candidate.maker),
        authorMaker: authoredNode.maker
      })) {
        membersSatOutStop = true;
        return { kind: "MEMBERS_SAT_OUT" };
      }
      if (reviewerCandidates.length === 0 && refusedReviewers.has(authoredNode.nodeId)) return { kind: "REFUSED_BY_EVERY_REVIEWER" };
      return {
        kind: "REVIEW",
        reviewer: selectDifferentMakerReviewer(run.runId, authoredNode.maker, reviewerCandidates, latestReviewerMaker)
      };
    };
    /**
     * A node whose reviewer's reply was refused after every repair: that maker is set aside for this node, and the node is
     * offered to another reviewer, as a node whose reviewer sat out is, when another may still take it and
     * enough members are left to argue. False: no other reviewer can, and the review ends as it always has.
     */
    const offeredToAnotherReviewer = (authoredNode: AuthoredDebateNode, refusedReviewer: SeatIdentity): boolean => {
      const refused = refusedReviewers.get(authoredNode.nodeId) ?? new Set<string>();
      refused.add(reviewerKeyOf(refusedReviewer));
      refusedReviewers.set(authoredNode.nodeId, refused);
      const reviewCallSiteKey = `JUDGE:review:${replayBook.siteNodeId(authoredNode.nodeId)}`;
      if (tooFewLeftToArgue()) return false;
      const someoneLeft = (): boolean => reviewerCandidatesOf(authoredNode, reviewCallSiteKey).candidates.length > 0;
      const notSent = reviewersNotSent.get(authoredNode.nodeId) ?? null;
      if (someoneLeft() || notSent === null) return someoneLeft();
      reviewersNotSent.set(authoredNode.nodeId, null);
      offeredForTheLastTime.add(seatBaseCallSiteKey(reviewCallSiteKey));
      for (const ref of notSent) refused.delete(ref);
      return someoneLeft();
    };
    /**
     * Whether a node offered to another reviewer after a refused reply had its next reviewer's call refused unsent at
     * the call site's allowance (CALL_BUDGET_EXHAUSTED). Unless the gateway counts each maker's attempts apart (the
     * preview's call policy), every reviewer of a node shares that allowance, and the refused reply spent it: no other
     * reviewer can take the node, so its review is given up as a refused reply's is (`reviewGivenUp`), never ended as a
     * step's tries used up. A one-company debate goes down its list to the end instead (`refusedInAnEarlierCopy`).
     */
    const allowanceSpentByRefusedReply = (authoredNode: AuthoredDebateNode, error: unknown): boolean =>
      !oneCompany && refusedReviewers.has(authoredNode.nodeId) && error instanceof TypedDomainError && error.code === "CALL_BUDGET_EXHAUSTED";
    /**
     * A node that every reviewer able to take it answered with a reply refused after every repair (or whose next reviewer found
     * the site's allowance spent by those replies): the reviewers failed, not the point, and not the debate. Its review ends as a
     * review whose reviewer could not be reached ends: the halt is recorded (`ledger.could_not_do` REVIEW_HALTED, naming the last
     * refused reply's FAILED row), the node is disclosed as unreviewed and kept out of the served number, and the debate goes on. A
     * run with no run-death policy ends here as it does when a reviewer cannot be reached: NODE_REVIEW_UNAVAILABLE.
     * A one-company debate's review also ends here when no AI is left on its list and none of them gave a refused reply.
     */
    const reviewGivenUp = async (authoredNode: AuthoredDebateNode): Promise<Extract<ReviewCallOutcome, { readonly kind: "HIDDEN" }>> => {
      const refused = refusedReviewReplies.get(authoredNode.nodeId);
      const undelivered = undeliveredReviews.get(authoredNode.nodeId);
      if (refused === undefined && undelivered !== undefined) return { kind: "HIDDEN", record: undelivered };
      const policy = settings.runDeathPolicy;
      if (policy === undefined || (refused === undefined && !oneCompany)) throw reviewUnavailable(authoredNode);
      const hold = runHoldRecorder;
      if (hold === undefined) {
        throw new TypedDomainError("RUN_HOLD_RECORDER_UNRESOLVED", "runDeathPolicy requires a production hold recorder");
      }
      const callSiteKey = `JUDGE:review:${replayBook.siteNodeId(authoredNode.nodeId)}`;
      const record: HaltedExpansionRecord = Object.freeze({
        callSiteKey, parentNodeId: authoredNode.nodeId, plannedLegCount: 1, terminalTransportOutcome: "FAILED" as const,
        ...(refused === undefined ? { lastLedgerEntryRef: NO_REVIEWER_LEDGER_ENTRY_REF }
          : { lastLedgerEntryRef: refused.ledgerEntryRef, haltedBy: "CONTENT_REFUSED" as const })
      });
      await hold.record({
        kind: "ledger.could_not_do",
        state: "REVIEW_HALTED",
        runId: run.runId,
        callSiteKey,
        parentNodeId: authoredNode.nodeId,
        holdMs: policy.cooldownMs,
        holdUntil: null,
        // As a halted review's: an assigned site's seat keys off the ledger; the legacy book, the refused calls' own attempts.
        attemptsSpent: seatBook.assigned ? await seatSiteAttemptsOffLedger(callSiteKey) : refused?.attempts
          ?? await this.#ledger.countModelAttempts({ runId: run.runId, workItemId: claimed.workItemId,
            contractHash: settings.judgeContractHash, callSiteKey }),
        transportOutcome: "FAILED",
        plannedLegCount: 1
      });
      return { kind: "HIDDEN", record };
    };
    /**
     * A review reply refused after every repair (by `refusedReviewer`) is its reviewer's, not the node's: the node is offered
     * to another reviewer, as one whose reviewer sat out is. When no other reviewer can take it, its review is given up as one whose
     * reviewer could not be reached is (`reviewGivenUp`), and the debate goes on. Anything that is no refused reply (a reviewer that
     * could not be reached on a run with no run-death policy, a defect, an unknown failure) never comes here.
     */
    const afterRefusedReview = async (authoredNode: AuthoredDebateNode, error: NodeReviewContentRefusedError, refusedReviewer: SeatIdentity)
      : Promise<ReviewCallOutcome> => {
      const before = refusedReviewReplies.get(authoredNode.nodeId);
      refusedReviewReplies.set(authoredNode.nodeId, Object.freeze({
        ledgerEntryRef: error.refusal.lastLedgerEntryRef, attempts: (before?.attempts ?? 0) + error.refusal.attempts }));
      return offeredToAnotherReviewer(authoredNode, refusedReviewer) ? { kind: "GIVEN_BACK" } : reviewGivenUp(authoredNode);
    };
    /**
     * A copy that claims the run again knows nothing of the refusals an earlier copy met (`refusedReviewers` lives in one copy), so
     * the reviewer it picks may be one whose refused replies already spent its allowance at this site: its call is refused unsent
     * (CALL_BUDGET_EXHAUSTED), a stop that would end the debate with no Continue. When every attempt that member made at this site
     * (with none of its own, every attempt made there) was a reply refused after its repairs, this is that refused reply again: the
     * point goes to another reviewer, or its review is given up (`afterRefusedReview`'s path). Null: the allowance was spent some
     * other way, which ends as it always has. In a one-company debate tries spent any way there pass the point on: its list goes on.
     */
    const refusedInAnEarlierCopy = async (authoredNode: AuthoredDebateNode, error: unknown, member: SeatMember | null)
      : Promise<ReviewCallOutcome | null> => {
      if (!(error instanceof TypedDomainError && error.code === "CALL_BUDGET_EXHAUSTED") || member === null) return null;
      if (oneCompany) return offeredToAnotherReviewer(authoredNode, member) ? { kind: "GIVEN_BACK" } : reviewGivenUp(authoredNode);
      const callSiteKey = `JUDGE:review:${replayBook.siteNodeId(authoredNode.nodeId)}`;
      const read = (actorRef?: string) => this.#ledger.readRefusedReplyAttempts({ runId: run.runId, workItemId: claimed.workItemId,
        contractHash: settings.judgeContractHash, callSiteKey, ...(actorRef === undefined ? {} : { actorRef }) });
      const own = await read(member.providerRef);
      const spent = own.attempts > 0 ? own : await read();
      if (spent.refusedReplies === 0 || spent.refusedReplies !== spent.attempts || spent.latestRefusedLedgerEntryRef === null) return null;
      const before = refusedReviewReplies.get(authoredNode.nodeId);
      refusedReviewReplies.set(authoredNode.nodeId, Object.freeze({
        ledgerEntryRef: spent.latestRefusedLedgerEntryRef, attempts: (before?.attempts ?? 0) + spent.refusedReplies }));
      return offeredToAnotherReviewer(authoredNode, member) ? { kind: "GIVEN_BACK" } : reviewGivenUp(authoredNode);
    };
    /** How one node's review call ended (nothing recorded yet): `recordReviewOutcome` records it in review order. */
    type ReviewCallOutcome =
      // V4 start step, Task 53b: `reviewerMaker` is the maker of the member that ANSWERED (the one the ledger names as its reviewer).
      | { readonly kind: "REVIEWED"; readonly review: Awaited<ReturnType<Judge["review"]>>; readonly callSiteKey: string; readonly reviewerMaker: string;
          /** The reviewer's seat and the member that answered, for a review whose save fails (`unsavedTurnLeftOut`). */
          readonly seat: RunSeat; readonly member: SeatMember }
      | { readonly kind: "HIDDEN"; readonly record: HaltedExpansionRecord }
      /**
       * The reviewer itself sat out during the call, or its reply was refused after every repair
       * (`offeredToAnotherReviewer`); the node is offered to another reviewer after this pass.
       */
      | { readonly kind: "GIVEN_BACK" }
      /** C1: a spend refusal stopped the reviewing (`runBodyBudgetStop`). */
      | { readonly kind: "STOPPED" };
    /**
     * One node's review call, through the reviewer chosen for it. Nothing is written here but the call's own receipts. A node
     * every other reviewer refused has no reviewer left: no call, its review given up (`reviewGivenUp`).
     */
    const callReview = async (authoredNode: AuthoredDebateNode, reviewer: ReviewerChoice | "REFUSED_BY_EVERY_REVIEWER")
      : Promise<ReviewCallOutcome> => {
      if (reviewer === "REFUSED_BY_EVERY_REVIEWER") return reviewGivenUp(authoredNode);
      const callSiteKey = `JUDGE:review:${replayBook.siteNodeId(authoredNode.nodeId)}`;
      // V4 start step, Task 53 (item wait-d1): a path's point is CHECKING once its review is sent.
      const pointPath = pointPathIds.get(authoredNode.nodeId);
      if (pointPath !== undefined) pathMarks.point(pointPath, authoredNode.nodeId, "CHECKING");
      /**
       * The seat member asked last: a refused reply is that member's maker's. A call moved to a cheaper maker never
       * brings that maker's refused reply here: the move goes on to the next maker, and when none serves the planned
       * maker's money refusal travels (`callBodyRoleWithFallback`), a stop, never a refused reply.
       */
      const asked: { member: SeatMember | null } = { member: null };
      /** Whether the call that failed last never reached its company, or was not sent for its gate's sake. */
      let undelivered = false;
      try {
        // B9: a review that has to move never moves onto the node's ACTUAL author. A one-company debate's may move to any of its AIs
        // but those already passed over for this node.
        if (oneCompany) {
          movedCallBars.set(callSiteKey, (member) => refusedReviewers.get(authoredNode.nodeId)?.has(member.providerRef) !== true);
          reviewedWriters.set(callSiteKey, authoredNode.member.providerRef);
        }
        else reviewAuthorMakers.set(callSiteKey, authoredNode.maker);
        const reviewAttempt = await cooldownAttempt({
          callSiteKey,
          parentNodeId: authoredNode.nodeId,
          plannedLegCount: 1,
          failureScope: "REVIEW",
          seatMember: reviewer.plan.seatMember,
          retrySeatMember: reviewer.plan.retryMember,
          // Another company's AI in a one-company debate is asked once: the next on the list takes the point.
          asksOnce: oneCompany && !configuredMakers.some((member) => member.providerRef === reviewer.seat.main.providerRef),
          // An error of ours in the reviewer's turn gives this point's review up as a reviewer that could not answer does
          // (own-error-skip.ts): the point is disclosed as unreviewed and the debate goes on.
          ownErrorSkip: { seat: reviewer.seat, asked: () => asked.member },
          attempt: (maxAttempts) => seatCaller.callSeat({
            seat: reviewer.seat,
            callSiteKey,
            ...reviewer.plan.options,
            call: (member, memberCallSiteKey) => (asked.member = member).judge.review({
              runId: run.runId,
              subjectItemId: claimed.workItemId,
              callSiteKey: memberCallSiteKey,
              questionLine: run.questionLine,
              argumentLanguageName: run.argumentLanguageName,
              ...shapeLanguageInput,
              ...lengthGuideOf("reviewer"),
              statement: authoredNode.statement,
              // W4-1 (item 6): a looked-up point is reviewed with the extract it names; it does not support it: a dispute.
              ...webReviewInput(webPacks, authoredNode, lengthGuidance !== null),
              authorMaker: authoredNode.maker,
              providerRef: member.providerRef,
              contractHash: settings.judgeContractHash,
              bound: { ...guidedCallBound(settings.judgeBound, "reviewer", lengthGuidance), maxAttempts },
              // S3-1: this ONE call measures every edge the node sources.
              edges: authoredNode.sourcedEdges
            })
          }).catch((error: unknown) => {
            undelivered = settings.checksSpareTheirGates === true && error instanceof ProviderCallFailedError && checkNotDelivered(error);
            throw error;
          })
        });
        if (reviewAttempt.kind === "HALTED") {
          // Not sent, for another company's AI can be asked by now: nobody is passed over for this point.
          if (reviewAttempt.record.lastLedgerEntryRef === CHECK_NOT_SENT_LEDGER_REF && offeredToReturned.has(callSiteKey)
            && !reviewsSent.has(callSiteKey)) return { kind: "GIVEN_BACK" };
          if (reviewAttempt.record.lastLedgerEntryRef === CHECK_NOT_SENT_LEDGER_REF && reviewersNotSent.get(authoredNode.nodeId) !== null) {
            reviewersNotSent.set(authoredNode.nodeId, new Set([...reviewersNotSent.get(authoredNode.nodeId) ?? [], reviewer.seat.main.providerRef]));
          }
          // A one-company debate: the AI could not answer, so the node goes to the next on its list, if any. An error of ours would meet
          // the next one too: the point is left unchecked.
          if (oneCompany && reviewAttempt.record.haltedBy !== "OWN_ERROR" && offeredToAnotherReviewer(authoredNode, reviewer.seat.main)) {
            return { kind: "GIVEN_BACK" };
          }
          if (oneCompany) return { kind: "HIDDEN", record: reviewAttempt.record };
          // Fix (d): the reviewer itself now sits out (busy, or its gate unavailable): the node is not unjudgeable,
          // its reviewer was; it is offered to another reviewer once this pass ends (the one that sat out is left
          // out of the choice), unless too few members are left to argue.
          if (seatSitsOut(reviewer.seat) && !tooFewLeftToArgue()) return { kind: "GIVEN_BACK" };
          // So is one that could not be reached: its company is set aside for this node.
          if (undelivered && asked.member !== null) {
            undeliveredReviews.set(authoredNode.nodeId, reviewAttempt.record);
            if (offeredToAnotherReviewer(authoredNode, asked.member)) return { kind: "GIVEN_BACK" };
          }
          return { kind: "HIDDEN", record: reviewAttempt.record };
        }
        // A15: the key the ledger holds for this review, seat marker included.
        return { kind: "REVIEWED", review: reviewAttempt.value.value, callSiteKey: reviewAttempt.value.callSiteKey,
          reviewerMaker: reviewAttempt.value.member.maker, seat: reviewer.seat, member: reviewAttempt.value.member };
      } catch (error) {
        if (allowanceSpentByRefusedReply(authoredNode, error)) return reviewGivenUp(authoredNode);
        const refusedEarlier = await refusedInAnEarlierCopy(authoredNode, error, asked.member);
        if (refusedEarlier !== null) return refusedEarlier;
        const outcome = reviewFailureOutcome(error);
        if (outcome.kind === "RETHROW") throw error;
        // C1: a spend refusal stops REVIEWING, it does not fail the run. The
        // nodes already reviewed keep their reviews; the rest stay unreviewed
        // and are disclosed as such, exactly as they are when a reviewer's
        // transport dies.
        if (outcome.kind === "BUDGET_STOP") {
          runBodyBudgetStop = outcome.stop;
          return { kind: "STOPPED" };
        }
        // A reply still refused after every repair is its reviewer's, not the node's (`afterRefusedReview`). Anything else
        // ends the review as it always has.
        if (error instanceof NodeReviewContentRefusedError) return afterRefusedReview(authoredNode, error, asked.member ?? reviewer.seat.main);
        throw reviewUnavailable(authoredNode);
      }
    };
    /** Records one node's landed review (or its hidden one); called in review order. */
    const recordReviewOutcome = async (
      authoredNode: AuthoredDebateNode,
      outcome: Extract<ReviewCallOutcome, { readonly kind: "REVIEWED" | "HIDDEN" }>,
      /** The node's plan position and the chain's place in the serial order, for a review whose save fails. */
      at: Readonly<{ position: number; rank: readonly number[] }>
    ): Promise<"RECORDED" | "LEFT_OUT"> => {
      if (outcome.kind === "HIDDEN") {
        hiddenReviewRecords.push({ nodeId: authoredNode.nodeId, record: outcome.record });
        return "RECORDED";
      }
      const review = outcome.review;
      try {
        // T5 / S3-1 + codex r2 B1: the review and the magnitudes it already
        // returned are ONE fact, committed in ONE transaction. Writing the
        // review alone is irreversible and would remove this node from every
        // future work set, stranding the bearing beyond any repair.
        await recordReviewWithMeasurements(this.pool, {
          runId: run.runId,
          nodeId: authoredNode.nodeId,
          authorRawArtifactRef: authoredNode.provenanceRef,
          reviewRawArtifactRef: review.provenanceRef,
          outcome: review.outcome,
          reasons: review.reasons,
          measurements: review.edgeMeasurements
        });
      } catch (error) {
        // As the review call's own catch: our refusals leave as they arrived. A cause that repeats leaves this point's review out, as a
        // reviewer that could not answer does: the point is disclosed as unreviewed and the debate goes on. Any other cause travels as
        // itself, naming the review's turn, so the debate's failure says what really failed and where.
        if (reviewFailureOutcome(error).kind === "RETHROW") {
          markFailureCall(error, seatBaseCallSiteKey(outcome.callSiteKey));
          throw error;
        }
        const record = await unsavedTurnLeftOut({ error, step: "REVIEW", callSiteKey: outcome.callSiteKey, parentNodeId: authoredNode.nodeId,
          plannedLegCount: 1, seat: outcome.seat, member: outcome.member, rank: at.rank, mintedNodeId: null, ends: ownErrorReviewEnds,
          position: at.position });
        if (record === null) throw error;
        hiddenReviewRecords.push({ nodeId: authoredNode.nodeId, record });
        return "LEFT_OUT";
      }
      // V4 start step, Task 53 (item wait-d1): a path's point is CHECKED once its review is recorded.
      const pointPath = pointPathIds.get(authoredNode.nodeId);
      if (pointPath !== undefined) pathMarks.point(pointPath, authoredNode.nodeId, "CHECKED");
      // T6/J14: recorded only AFTER the review commits, so the disclosure
      // can never name an outcome the ledger does not hold.
      if (review.outcome === "cannot-assess") {
        unassessedReviewRecords.push({
          nodeId: authoredNode.nodeId, callSiteKey: outcome.callSiteKey, outcome: review.outcome
        });
      }
      return "RECORDED";
    };
    /**
     * The serial review pass (the expansion and cross-exchange phases; Task 11 makes them chains): every saved node
     * not yet reviewed, in review order, the reviewer turn read off the ledger per node, exactly as before.
     */
    const reviewPendingAuthoredNodes = async (): Promise<void> => {
      // With no other company left there is no review, but in a one-company debate (`pointsReviewed`).
      if (!pointsReviewed) return;
      // RE-REVIEW I5: three call sites are unconditional, and each review is a
      // billed call. The guard lives HERE rather than at each of them, so a
      // fourth call site added tomorrow inherits it.
      if (runBodyBudgetStop !== null) return;
      // Run resilience (spec 2026-10-12, fix (d)): too few members left to argue ends the reviews with the arguing.
      if (tooFewLeftToArgue()) return;
      // Nodes whose reviewer sat out during their review, or whose reviewer's reply was refused, to be given another
      // reviewer below.
      let reviewerSatOut = false;
      for (const authoredNode of authoredNodes.values()) {
        if (reviewScheduledNodeIds.has(authoredNode.nodeId)) continue;
        if (tooFewLeftToArgue()) return;
        reviewScheduledNodeIds.add(authoredNode.nodeId);
        const latestReviewerMaker = await this.#judgements.readLatestReviewerMaker(run.runId, authoredNode.maker);
        const chosen = chooseReviewer(authoredNode, latestReviewerMaker);
        if (chosen.kind === "MEMBERS_SAT_OUT") {
          reviewScheduledNodeIds.delete(authoredNode.nodeId);
          return;
        }
        const outcome = await callReview(authoredNode, chosen.kind === "REVIEW" ? chosen.reviewer : chosen.kind);
        if (outcome.kind === "STOPPED") return;
        if (outcome.kind === "GIVEN_BACK") {
          reviewScheduledNodeIds.delete(authoredNode.nodeId);
          reviewerSatOut = true;
          continue;
        }
        await recordReviewOutcome(authoredNode, outcome, { position: -1, rank: rankNow() });
      }
      // Each pass that gives a node back marks one more member as sitting out, or sets one more maker aside for that
      // node (`refusedReviewers`), so this ends.
      if (reviewerSatOut) await reviewPendingAuthoredNodes();
    };

    /**
     * Parallel AI calls (spec 2026-10-12 §2.2) — THE REVIEWER TURN IN CHAINS, BATCH BY BATCH. Today's engine reviews in
     * BATCHES (`reviewPendingAuthoredNodes`): the roots; in the expansion, at each change of round and at each global
     * round boundary; after the expansion; after the cross-exchanges. Nodes are saved in plan order, so each batch is
     * one stretch of plan positions, and `reviewBatchEnds` are their ends (exclusive). A chain's reviewer is chosen in
     * REVIEW ORDER (the choice recorder), with today's rule, from the latest reviewer of the author's maker: read off
     * the ledger the first time the batch meets that maker — once every earlier batch's reviews, re-offers included,
     * are recorded: the ledger today's batch reads — then advanced here at each choice. So it never depends on which
     * review landed first, it is today's turn whenever the batch's reviews land as chosen, and each batch starts again
     * from the ledger.
     */
    const reviewBatchEnds: readonly number[] = (() => {
      const ends = [rootCount];
      let round = expansionPlan[0]?.round ?? null;
      expansionPlan.forEach((leg, legIndex) => {
        if (round !== null && leg.round !== round) {
          ends.push(rootCount + legIndex);
          round = leg.round;
        }
        if (globalRoundCompletions.has(legIndex)) ends.push(rootCount + legIndex + 1);
      });
      // 1. the end of the planned legs;
      ends.push(rootCount + expansionPlan.length);
      // 2. Debate shape, spec §3.3 step 7 (pre-flight PF-B44): one batch per scrutiny round (each 2·Q reserved slots),
      // in slot order, so the ends never decrease and no planned position lands in a scrutiny batch;
      if (shapePlan !== null) {
        for (let scrutinyRound = 1; scrutinyRound <= shapePlan.scrutiny.roundsPerNode; scrutinyRound += 1) {
          ends.push(shapePlan.scrutiny.start + scrutinyRound * 2 * shapePlan.scrutiny.nodesPerDebate);
        }
      }
      // 3. the end of the plan.
      ends.push(totalPlannedNodes);
      // Never decreasing, so the distinct ends are in order (an empty batch has no positions to place).
      return Object.freeze([...new Set(ends)]);
    })();
    /** The review batch a plan position belongs to. */
    const reviewBatchOf = (position: number): number => reviewBatchEnds.findIndex((end) => position < end);
    /** A chain's rank (`ChainRank`) while it authors, panels and saves the node at `position`, and while it reviews it. */
    const authorRank = (position: number): ChainRank => [reviewBatchOf(position), 0, position];
    const reviewRank = (position: number): ChainRank => [reviewBatchOf(position), 1, position];
    /** One review batch: its turn book, and what it waits for. */
    interface ReviewBatch {
      /** The latest reviewer per author maker: read off the ledger the first time the batch meets a maker, then advanced. */
      readonly latest: Map<string, string | null>;
      /** Every earlier batch is over: its reviews recorded and its given-back nodes offered again. */
      readonly ready: Promise<void>;
      /**
       * The nodes whose reviewer sat out during the call, or whose reviewer's reply was refused, in review order, offered
       * again after the batch.
       */
      readonly givenBack: AuthoredDebateNode[];
      /**
       * V4 start step, Task 53b: on a path debate, the path (its root's index) whose batch this is; its turn book reads that path's
       * own recorded reviews (`pathLatestReviewers`), never the ledger, which other paths write to at their own pace. Null: the
       * ledger, as today.
       */
      readonly path: number | null;
    }
    /**
     * V4 start step, Task 53b — EACH PATH'S OWN TURN LEDGER: per path, the latest reviewer maker of each author maker's nodes in that
     * path, set as each of its reviews is recorded (in that path's review order). It is what `readLatestReviewerMaker` reads, kept to
     * the path's own nodes: this copy's nodes are written during this arguing, so before it the path has none. So a path's reviewer
     * turn never depends on how far another path got.
     */
    const pathLatestReviewers = (pathsRunPaths ?? []).map(() => new Map<string, string>());
    /** Where one node's review chain stands: its position, its pass's two recorders, its batch. */
    interface ReviewSlot {
      readonly position: number;
      readonly choices: PositionRecorder;
      readonly reviews: PositionRecorder;
      readonly batch: ReviewBatch;
      /** The review's place in today's order (`ChainRank`). */
      readonly rank: ChainRank;
    }
    /** One node's review chain: the ordered choice, the call (spec §2.3: never started once the arguing stopped), the ordered record. */
    const reviewInChain = async (slot: ReviewSlot, authoredNode: AuthoredDebateNode): Promise<void> => {
      // V4 start step, Task 53: the node's review is over once recorded or given up; a node given back is over once offered again.
      let givenBack = false;
      try {
        await reviewInChainOnce(slot, authoredNode, () => { givenBack = true; });
      } finally {
        if (!givenBack) reviewOverOf(authoredNode.nodeId).resolve();
      }
    };
    const reviewInChainOnce = async (slot: ReviewSlot, authoredNode: AuthoredDebateNode, gaveBack: () => void): Promise<void> => {
      if (!pointsReviewed) return;
      const reviewer = await slot.choices.commit(slot.position, async (): Promise<ReviewerChoice | "REFUSED_BY_EVERY_REVIEWER" | null> => {
        await slot.batch.ready;
        if (arguingStopped()) return null;
        const latest = slot.batch.latest;
        if (!latest.has(authoredNode.maker)) {
          // V4 start step, Task 53b: a path's batch reads its own path's recorded reviews, never the run's ledger.
          latest.set(authoredNode.maker, slot.batch.path === null
            ? await this.#judgements.readLatestReviewerMaker(run.runId, authoredNode.maker)
            : pathLatestReviewers[slot.batch.path]!.get(authoredNode.maker) ?? null);
        }
        const chosen = chooseReviewer(authoredNode, latest.get(authoredNode.maker) ?? null);
        if (chosen.kind === "MEMBERS_SAT_OUT") {
          noteTooFew(slot.rank);
          return null;
        }
        reviewScheduledNodeIds.add(authoredNode.nodeId);
        // No reviewer is chosen for a node every other reviewer refused, so the turn book stays as it was.
        if (chosen.kind === "REFUSED_BY_EVERY_REVIEWER") return chosen.kind;
        latest.set(authoredNode.maker, chosen.reviewer.maker);
        return chosen.reviewer;
      });
      if (reviewer === null) return;
      if (arguingStopped()) {
        reviewScheduledNodeIds.delete(authoredNode.nodeId);
        return;
      }
      const outcome = await callReview(authoredNode, reviewer);
      // For the skip book, in review order (`ownErrorWatch`): a review handed on to another reviewer, or stopped, ended another way.
      ownErrorReviewEnds.set(slot.position, outcome.kind === "REVIEWED" || outcome.kind === "HIDDEN"
        ? ownErrorTurnEndOf(outcome.kind === "REVIEWED" ? { kind: "AUTHORED" } : { kind: "HALTED", record: outcome.record })
        : Object.freeze({ kind: "OTHER" as const }));
      if (outcome.kind === "STOPPED") noteSpendStop(slot.rank);
      await slot.reviews.commit(slot.position, async () => {
        // Spec §2.3: once a failure ends the debate, nothing more is recorded.
        if (outcome.kind === "STOPPED" || bodyFailed) return;
        if (outcome.kind === "GIVEN_BACK") {
          reviewScheduledNodeIds.delete(authoredNode.nodeId);
          slot.batch.givenBack.push(authoredNode);
          gaveBack();
          return;
        }
        const recorded = await recordReviewOutcome(authoredNode, outcome, { position: slot.position, rank: slot.rank });
        // V4 start step, Task 53b: the path's own turn ledger, in its review order: who reviewed this author's node, as the ledger says.
        if (slot.batch.path !== null && outcome.kind === "REVIEWED" && recorded === "RECORDED") pathLatestReviewers[slot.batch.path]!.set(authoredNode.maker, outcome.reviewerMaker);
      });
    };
    /**
     * The nodes a batch gave back are offered again — together, each to a reviewer chosen in review order — once that
     * batch is over; each pass that gives one back marks one more member as sitting out, or sets one more maker aside for
     * that node (`refusedReviewers`), so this ends. Each pass is a batch of its own, read off the ledger again, as today's
     * recursion reads it. `rank` places a failure here after everything the batch itself did; it is thrown once every
     * chain has settled. On a path debate a pass is one path's (`path`), read off that path's own turn ledger.
     */
    const reviewGivenBack = async (givenBack: readonly AuthoredDebateNode[], rank: ChainRank, path: number | null = null): Promise<void> => {
      let pending = givenBack;
      for (let pass = 1; pending.length > 0 && !arguingStopped(); pass += 1) {
        const choices = positionRecorder(pending.length);
        const reviews = positionRecorder(pending.length, null, true);
        const batch: ReviewBatch = Object.freeze({
          latest: new Map<string, string | null>(), ready: Promise.resolve(), givenBack: [] as AuthoredDebateNode[], path
        });
        await Promise.allSettled(pending.map((authoredNode, position) => runChain(
          () => reviewInChain({ position, choices, reviews, batch, rank: [...rank, pass, position] }, authoredNode),
          [...rank, pass, position],
          () => { choices.skip(position); reviews.skip(position); }
        )));
        pending = batch.givenBack;
      }
      // V4 start step, Task 53: every node given back has been offered again (or the arguing stopped): its review is over.
      for (const authoredNode of givenBack) reviewOverOf(authoredNode.nodeId).resolve();
    };

    /**
     * Parallel AI calls (spec 2026-10-12 §2.1) — WHAT A CHAIN WAITS FOR FROM ANOTHER. Per plan position: its statement
     * once its author call returned (a reply starts from its parent's, a cross-exchange from both roots'), and its
     * node once saved (a reply's hold and halt records name it). Null: it never will be — the position was dropped,
     * halted, stopped or never asked. A chain's `release` settles both, so nothing waits on a chain that ended.
     */
    const statements = Array.from({ length: totalPlannedNodes }, () => settable<string | null>());
    const savedNodes = Array.from({ length: totalPlannedNodes }, () => settable<AuthoredDebateNode | null>());
    /** A reply's parent at `position`, saved later: its node id once saved, or null if it never is. */
    const laterParentAt = (position: number): LaterParentNode =>
      Object.freeze({ saved: savedNodes[position]!.promise.then((node) => node?.nodeId ?? null) });
    /**
     * Grouped panel scoring: a reply's parent as `laterParentAt` gives it, but a reply about to wait for its parent's save (a
     * hold or halt record) first leaves its path's round, whose grouped calls that save may be waiting for; it is then scored
     * per argument, if at all.
     */
    const laterParentFor = (parentPosition: number, childPosition: number): LaterParentNode => {
      const parent = laterParentAt(parentPosition);
      return Object.freeze({ get saved() { panelPathBatch?.release(childPosition); return parent.saved; } });
    };
    /**
     * The review batches, set up when the arguing runs together (`argueTogether`); a node's review slot is in one. V4 start step,
     * Task 53b: on a path debate, each batch here only says when EVERY path's own batch of that stretch is over (a round boundary
     * and scrutiny wait for that); its `batch` is null and no slot's.
     */
    let reviewBatches: readonly { readonly batch: ReviewBatch | null; readonly done: Promise<void> }[] = [];
    /** V4 start step, Task 53b: on a path debate, each path's own review batches (by its root's index); a node's slot is in its path's. */
    let pathReviewBatches: readonly (readonly { readonly batch: ReviewBatch; readonly done: Promise<void> }[])[] = [];
    const reviewSlot = (position: number): ReviewSlot => Object.freeze({
      position, choices: reviewChoices, reviews: reviewRecorder,
      batch: (pathPartOf === null ? reviewBatches : pathReviewBatches[pathPartOf(position)!]!)[reviewBatchOf(position)]!.batch!,
      rank: reviewRank(position)
    });
    /** A chain gives up whatever it did not commit at its position, so no later position waits on it. */
    const releaseAt = (position: number) => (): void => {
      // Grouped panel scoring: a chain that ends never brings its node to its path's round (a no-op for one already there).
      panelPathBatch?.release(position);
      nodeRecorder.skip(position);
      reviewChoices.skip(position);
      reviewRecorder.skip(position);
      statements[position]!.resolve(null);
      savedNodes[position]!.resolve(null);
    };
    /**
     * V4 start step, Task 53 (chat-first-round, wait-d1; used by Task 54) — WHEN A PATH'S OWN ARGUING, THEN ITS OWN CHECKS, ARE OVER, on a
     * path debate (root i argues path b<i+1>). Neither waits for another path (Task 53b: each path saves and records in its own
     * order); only a deeper round still waits for the global round's decision before it, as the plan ties them.
     *  · `pathArguingOver(b<n>)`: every node of that root's chains is saved, given up or will never be asked (halted, frozen, dropped,
     *    after the adaptive stop or a spend stop); a leg after a round boundary settles only once that boundary decided. Task 53b: the
     *    LAST boundary (after the last planned round; at depth 1 the only one) is not waited for: it comes after every path's nodes
     *    and reviews and changes none of them (nothing planned is left to freeze or stop), so waiting would tie each path to the
     *    slowest. With a scrutiny budget, once scrutiny chose (after every boundary) and its legs under that root settled too. Then
     *    CHECKING is written for that path. A root that dropped resolves it at once (and writes nothing).
     *  · `pathChecksOver(b<n>)`: after that, once every saved node under that root (the root's own included) has its review recorded or
     *    given up, a node given back once offered again (the review batches' rule).
     */
    const reviewsOver = new Map<string, ReturnType<typeof settable<void>>>();
    const reviewOverOf = (nodeId: string): ReturnType<typeof settable<void>> => {
      const known = reviewsOver.get(nodeId);
      if (known !== undefined) return known;
      const made = settable<void>();
      reviewsOver.set(nodeId, made);
      return made;
    };
    const pathRootIndexOf = (pathId: PathId): number => pathsRunPaths?.findIndex((path) => path.pathId === pathId) ?? -1;
    /** A root's plan positions: itself and every leg of its chains (scrutiny legs, once chosen, beside). */
    const pathPlanPositionsOf = (rootIndex: number): readonly number[] =>
      [rootIndex, ...(shapePlan?.legs ?? []).filter((leg) => leg.rootIndex === rootIndex).map((leg) => leg.childIndex)];
    const pathScrutinyPositionsOf = (rootIndex: number): readonly number[] =>
      [...scrutinyLegs.values()].filter((leg) => leg.rootIndex === rootIndex).map((leg) => leg.childIndex);
    /** Per path, once: whether its root was argued (false: it dropped, or the run is no path debate), when its arguing is over. */
    const pathsArgued = new Map<PathId, Promise<boolean>>();
    const pathArguedOf = (pathId: PathId): Promise<boolean> => {
      const known = pathsArgued.get(pathId);
      if (known !== undefined) return known;
      const argued = (async (): Promise<boolean> => {
        const rootIndex = pathRootIndexOf(pathId);
        if (rootIndex < 0 || shapePlan === null) return false;
        if (await savedNodes[rootIndex]!.promise === null) return false;
        await Promise.all(pathPlanPositionsOf(rootIndex).map((position) => nodeRecorder.at(position)));
        if (shapePlan.scrutiny.count > 0) {
          await scrutinyChosen.promise;
          await Promise.all(pathScrutinyPositionsOf(rootIndex).map((position) => nodeRecorder.at(position)));
        }
        pathMarks.step(pathId, "CHECKING");
        return true;
      })();
      pathsArgued.set(pathId, argued);
      return argued;
    };
    const pathArguingOver = async (pathId: PathId): Promise<void> => { await pathArguedOf(pathId); };
    const pathChecksOver = async (pathId: PathId): Promise<void> => {
      if (!(await pathArguedOf(pathId))) return;
      const rootIndex = pathRootIndexOf(pathId);
      await Promise.all([...pathPlanPositionsOf(rootIndex), ...pathScrutinyPositionsOf(rootIndex)].flatMap((position) => {
        const saved = authoredNodes.get(position);
        return saved === undefined ? [] : [reviewOverOf(saved.nodeId).promise];
      }));
    };

    /**
     * Parallel AI calls (spec 2026-10-12 §2.1, part 1 of 3) — THE OPENING POSITIONS RUN TOGETHER.
     *
     * Root 0's author call ran alone and first, above (with today's seat swap). Now — when the debate's calls run
     * together (`callsRunTogether`, in `argueTogether` below; otherwise the same chains run one after another, as
     * today) — all at once, each as its own chain: root 0's panel; and for every other root its author call, then its
     * panel. Each chain then saves its node in its plan position (the node recorder: root i is saved after roots
     * 0..i−1 are saved or skipped), and from there reviews it (the reviewer chosen in review order, recorded in review
     * order). Today's per-root rules hold on each root's OWN result: a root whose member sits out is dropped without a
     * call (fix (d)); a spend refusal stops the arguing and keeps what exists (C1); a root halted by a billed failure
     * ends the debate (MAKER_POSITION_UNAVAILABLE) — the lane is stopped, every other chain is awaited, then the error
     * is thrown.
     *
     * Spec §2.3 (O6): a chain starts no author call and no review call once the arguing has stopped (a spend stop,
     * too few members left, or a failure that ends the debate) and gives up its positions; the panel of a node whose
     * author call was already sent always runs, as the serial leg that was underway always finished its panel.
     */
    const ROOT_SAVE: Omit<SaveInput, "authorIndex"> = Object.freeze({
      parentNodeId: null, childKind: null, siblingOrdinal: 0, explorationDecision: "continue", edges: Object.freeze([])
    });
    /** Root 0's panel result: its selection rule is recorded on the propagation receipt (below). */
    const rootZeroPanel: { selection: Awaited<ReturnType<typeof runNodePanel>> | null } = { selection: null };
    /**
     * Debate shape (spec §3.3 step 2): which root argued each chosen answer, written once the root is saved (inside its
     * node's turn). Binding note 4 (Task 13): an erased run stops the run as the graph's own write does
     * (PRIVATE_CONTENT_ERASED, the content lease's `assertLive`); the root's own write already refuses it first, so this
     * is the same stop. Nothing on today's run, or on a root that argues no map answer.
     */
    const writeMapPosition = async (rootIndex: number, node: AuthoredDebateNode): Promise<void> => {
      // V4 start step, Task 53: a path debate's root is written as its path's root (0160), in the same save turn; an erased run stops.
      const path = pathsRunPaths?.[rootIndex];
      if (path !== undefined) {
        const rooted = await settings.pathResults!.writePathRoot({ runId: run.runId, pathId: path.pathId, rootIndex, rootNodeId: node.nodeId,
          maker: node.maker });
        if (rooted === "RUN_ERASED") throw new TypedDomainError("PRIVATE_CONTENT_ERASED", "Private content is no longer available");
        return;
      }
      const answerId = shapePositions?.[rootIndex]?.answerId;
      if (typeof answerId !== "string") return;
      const written = await this.#mapChoices.writeMapPosition({ runId: run.runId, answerId, rootIndex, rootNodeId: node.nodeId, maker: node.maker });
      if (written === "RUN_ERASED") throw new TypedDomainError("PRIVATE_CONTENT_ERASED", "Private content is no longer available");
    };
    const rootZeroChain = async (stage: { rank: ChainRank }): Promise<void> => {
      const selection = await runNodePanel({
        authorMaker: rootAuthor.maker,
        authorProviderRef: rootAuthor.providerRef,
        authorJudgementRef: judged.provenanceRef,
        authorAssessment: judged.assessment,
        claimType: judged.normalizedClaim.claimType,
        statement: judged.statement,
        cites: { wayOfKnowing: judged.wayOfKnowing, locator: judged.locator },
        callSiteKey: "PANEL:root",
        questionLine: run.questionLine,
        // Grouped panel scoring: root 0's panel joins its path's first round (the stop rule below is its own, as always).
        position: 0,
        onSpendStop: "AUTHOR_ONLY"
      });
      // Task M2 (spec §14.4.1): a stop on the first root's panel no longer escapes
      // the work item. Root 0 rests on the voices its panel heard before the stop
      // (PANEL-PARTIAL), or on its author's own judgement when none was heard
      // (single voice), and the stop ends the arguing: no chain starts another
      // author or review call, and the run goes on to its answer.
      if (selection.spendStop !== null) runBodyBudgetStop = selection.spendStop;
      if (selection.spendStop !== null) noteSpendStop(stage.rank);
      rootZeroPanel.selection = selection;
      // Spec §2.3: once a failure ends the debate, nothing more is saved (its turn still passes, so no later save waits).
      const authoredRoot = await nodeRecorder.commit(0, async () => {
        if (bodyFailed) return null;
        // The debate's first answer is never left out: a save that fails stops the debate as before, naming the turn.
        try {
          const saved = await saveAuthored(0, { ...ROOT_SAVE, authorIndex: 0 }, {
            judged, reduced, selection, author: rootAuthor, member: primaryMaker
          });
          await writeMapPosition(0, saved);
          return saved;
        } catch (error) {
          markFailureCall(error, "JUDGE");
          throw error;
        }
      });
      savedNodes[0]!.resolve(authoredRoot);
      if (authoredRoot === null || !chainsRun) return;
      stage.rank = reviewRank(0);
      await reviewInChain(reviewSlot(0), authoredRoot);
    };
    const rootChain = async (rootIndex: number, stage: { rank: ChainRank }): Promise<void> => {
      // Spec §2.3 (O6): right before the author call. Fix (d): too few members left ends the arguing, and a root
      // whose member sits out is dropped without a call.
      if (arguingStopped()) return;
      // R22: a resumed pass keeps the spare an earlier pass handed this position to, before any call.
      resumeSpareHandOver(rootIndex);
      if (dropSatOutRoot(rootIndex, true)) return;
      // V4 start step, Task 53 (item wait-d1): a path is ARGUING when its root's author call starts.
      const rootPath = pathsRunPaths?.[rootIndex];
      if (rootPath !== undefined) pathMarks.step(rootPath.pathId, "ARGUING");
      const input: AuthorPositionInput = {
        authorIndex: rootIndex,
        seat: rootSeats[rootIndex]!,
        leg: rootLegOf(rootIndex),
        callSiteKey: rootCallSiteKey(rootIndex),
        role: rootIndex === 1 ? "secondary root author" : "additional maker root author",
        // Final review M-1 (shaped only): this root's backup or moved call never lands on a maker arguing another root. V4 start step,
        // Task 53: a path debate's roots have no such bar (a company may write roots in more than one path).
        ...(shapePlan === null || pathsRunPaths !== null ? {} : { makerBar: shapeRootMakerBar(rootSeats[rootIndex]!.main.maker,
          () => answeredMakers.slice(0, rootCount).filter((_maker, index) => index !== rootIndex)) }),
        ...ROOT_SAVE,
        plannedLegCount: 1,
        panelPosition: rootIndex
      };
      let authoredRoot: Awaited<ReturnType<typeof authorAndPanel>>;
      try {
        try {
          // Spec §2.1: the root's statement is told as soon as its author call returned — its replies start from it.
          authoredRoot = await authorAndPanel(input, (statement, maker, providerRef) => {
            answeredMakers[rootIndex] = maker;
            answeredRefs[rootIndex] = providerRef;
            statements[rootIndex]!.resolve(statement);
          });
        } catch (refusal) {
          // R22 (owner ruling 2026-10-30): a position refused after every repair goes to a spare debater, asked at once
          // for the same leg at the same site (`handRefusedRootToSpare`); a spare refused in turn goes on to the next.
          // None left, the refusal travels to the catch below as today.
          const told = (statement: string, maker: string, providerRef: string): void => {
            answeredMakers[rootIndex] = maker;
            answeredRefs[rootIndex] = providerRef;
            statements[rootIndex]!.resolve(statement);
          };
          let refused: unknown = refusal;
          for (;;) {
            if (!(await handRefusedRootToSpare(rootIndex, refused))) {
              // V4 start step, Task 53: a path's root no other company may take drops, as a root whose member sat out does; its path
              // ends without a root (Task 54: FAILED), and the debate goes on.
              if (pathsRunPaths !== null && refused instanceof JudgeContentRefusedError) {
                satOutDuringRun.add(rootIndex);
                return;
              }
              throw refused;
            }
            try {
              authoredRoot = await authorAndPanel({ ...input, seat: rootSeats[rootIndex]!,
                ...(pathsRunPaths !== null ? {} : { makerBar: shapeRootMakerBar(rootSeats[rootIndex]!.main.maker,
                  () => answeredMakers.slice(0, rootCount).filter((_maker, index) => index !== rootIndex)) }),
                receiptWritten: true }, told);
              break;
            } catch (next) {
              refused = next;
            }
          }
        }
      } catch (error) {
        const stop = expansionPhaseStop(error);
        if (stop === null) throw error;
        // Root 0 is authored, so the run HAS something to serve. Stopping here
        // keeps it; throwing would discard it.
        runBodyBudgetStop = stop;
        noteSpendStop(stage.rank);
        return;
      }
      if (authoredRoot.kind === "HALTED") {
        // Fix (d): halted because its member now sits out (busy, or its gate unavailable): dropped, not fatal. A call
        // was made under this seat, so a shaped root is never handed over here (pre-flight PF-B41).
        if (dropSatOutRoot(rootIndex, false)) return;
        // A path's root whose AI could not be reached after the runner-up, the hold and the final retry (this chain is never root
        // 0's): its path ends without a root, as a root every company refused does, and the debate goes on with the paths that
        // have one. Root 0's path always stays (root 0 has its own chain, and its failure still ends the debate), so a path debate
        // never has fewer than its one path. The halt is recorded as it always was (`ledger.could_not_do` MAKER_POSITION_HALTED).
        // Every other run keeps today's failure.
        if (pathsRunPaths !== null) {
          satOutDuringRun.add(rootIndex);
          return;
        }
        throw new TypedDomainError(
          "MAKER_POSITION_UNAVAILABLE",
          rootIndex === 1
            ? "The secondary maker position failed after the full cooldown and final-retry courtesy"
            : `Maker position ${String(rootIndex)} failed after the full cooldown and final-retry courtesy`
        );
      }
      if (spareRoots.has(rootIndex)) spareAnswers += 1;
      const authoredValue = authoredRoot.value;
      const rank = rankNow();
      const saved = await nodeRecorder.commit(rootIndex, async () => {
        if (bodyFailed) return null;
        // A path's later root whose answer our code cannot save drops its path, as a root whose AI could not answer does; any other
        // debate cannot do without the root, and stops as before, naming the turn.
        if (pathsRunPaths === null) {
          try {
            const node = await saveAuthored(rootIndex, input, authoredValue);
            await writeMapPosition(rootIndex, node);
            return node;
          } catch (error) {
            markFailureCall(error, input.callSiteKey);
            throw error;
          }
        }
        const filed = await saveOrLeaveOut(rootIndex, input, authoredValue, { step: "MAKER_POSITION", rank, ends: null },
          (node) => writeMapPosition(rootIndex, node));
        if (filed.kind === "SAVED") return filed.node;
        satOutDuringRun.add(rootIndex);
        return null;
      });
      savedNodes[rootIndex]!.resolve(saved);
      if (saved === null || !chainsRun) return;
      stage.rank = reviewRank(rootIndex);
      await reviewInChain(reviewSlot(rootIndex), saved);
    };
    if (!chainsRun) {
      // Today's engine, call for call: root 0's panel and save, each further root in order (the same chain, run
      // alone), then today's review pass over the roots.
      for (let rootIndex = 0; rootIndex < rootCount; rootIndex += 1) {
        await runChain(rootIndex === 0 ? rootZeroChain : (stage) => rootChain(rootIndex, stage), [0, 0, rootIndex], releaseAt(rootIndex));
        throwBodyFailure();
      }
      await reviewPendingAuthoredNodes();
    }

    const haltedIndices = new Set<number>();
    // Task 15 (Task 14 minor): the walk reaches the scrutiny legs too, once scrutiny has planned them (`scrutinyLegs`,
    // parents before children, after every leg of the plan), so a halted scrutiny reply counts the legs beneath it.
    // Empty on today's run and before scrutiny chose: today's walk.
    const subtreeIndices = (rootIndex: number): readonly number[] => {
      const indices = new Set([rootIndex]);
      for (const candidate of [...expansionPlan, ...scrutinyLegs.values()]) {
        if (indices.has(candidate.parentIndex)) indices.add(candidate.childIndex);
      }
      return Object.freeze([...indices]);
    };
    // Run resilience (spec 2026-10-12, fix (d)): a dropped root has no node, so nothing beneath it is ever planned.
    // (Today's engine; when the arguing runs together, a reply reads its dropped parent's missing statement instead.)
    const droppedSubtreeIndices = new Set([...satOutDuringRun].flatMap((rootIndex) => subtreeIndices(rootIndex)));
    const frozenIndices = new Set<number>();
    const branchFrozenRecords: ConditionMarkRecord[] = [];
    let previousRoundStrengths: readonly NodeStrengthRecord[] | null = null;
    /**
     * One GLOBAL round boundary: propagate (PURE CODE — no provider is reachable
     * from here), then apply the ε branch freeze and the global δ stop. Returns
     * true when the debate should stop expanding.
     */
    /**
     * The last round boundary's propagation, read by scrutiny (spec §3.3 step 7: a node's root leverage); null until a
     * boundary is decided (and on a run with no stopping policy, which decides none).
     */
    let lastBoundary: { completedRounds: number; propagation: PropagationOutcome; rootNodeIds: readonly string[];
      scoredNodeIds: ReadonlySet<string> } | null = null;
    /** Adaptive (spec §3.3 step 5): set once the round-1 boundary chose the chains to keep. */
    let adaptiveChosen = false;
    /**
     * True on a shaped run whose deeper rounds are adaptive: a deeper leg runs only under a chain the choice kept. Final
     * review M-2: read from the RECEIPT (`shape.depthMode`, what the price was made from), never from the run's settings.
     */
    const adaptiveShape = shapePlan !== null && shapeRun !== null && shapeRun.shape.depthMode === "adaptive";
    /**
     * Spec §3.3 step 5 (adaptive; contract deviation 6) — THE CHAINS PER POSITION KEPT AT THE ROUND-1 BOUNDARY: the
     * receipt's `deeperTopPoints` per position with the highest root leverage (`shapeSelectChains`; a frozen or unscored
     * point never). Binding note 1 (the money law): the plan builds all K chains, the price covers only these, so the
     * deeper legs of every other chain are never sent (`deselectedIndices`).
     */
    const keepAdaptiveChains = (leverageOf: (position: number) => number | null): void => {
      if (adaptiveChosen || shapePlan === null || shapeRun === null) return;
      adaptiveChosen = true;
      const chainsByRoot = new Map<number, number[]>();
      for (const leg of shapePlan.legs) {
        if (leg.kind === "POINT") chainsByRoot.set(leg.rootIndex, [...(chainsByRoot.get(leg.rootIndex) ?? []), leg.childIndex]);
      }
      // V4 start step, Task 53: a path debate keeps at least one chain on every path (`pathsSelectChains`).
      const kept = (pathsRunPaths === null ? shapeSelectChains : pathsSelectChains)({ chainsByRoot, leverageOf, frozen: frozenIndices,
        perRoot: shapeRun.shape.deeperTopPoints });
      for (const leg of shapePlan.legs) {
        if (leg.kind !== "REPLY" && leg.kind !== "DEFENCE") continue;
        if (leg.chain !== null && !kept.has(leg.chain)) deselectedIndices.add(leg.childIndex);
      }
    };
    /** Task 13 fix round 1: whether plan position `index` can still be asked (`shapeLegCanRun`); always on today's run. */
    const legCanRun = (index: number): boolean => shapeLegCanRun(shapeLegAt(index), {
      deselected: deselectedIndices.has(index), adaptive: adaptiveShape, chosen: adaptiveChosen, depth: expansionDepth
    });
    /** At round 1 of an adaptive shaped run, a boundary that cannot be measured keeps no chain (never more than priced). */
    const keepNoChainAtRoundOne = (completedRounds: number): void => {
      if (adaptiveShape && completedRounds === 1) keepAdaptiveChains(() => null);
    };
    const closeGlobalRound = async (completedRounds: number, boundaryLegIndex: number): Promise<boolean> => {
      const stoppingPolicy = settings.stoppingPolicy;
      if (stoppingPolicy === undefined) {
        keepNoChainAtRoundOne(completedRounds);
        return false;
      }
      const { snapshot: roundSnapshot } = await this.#resolveOperatorResolvedSnapshot(run.runId, settings.scoringOperator);
      const roundReviewedNodeIds = await this.#judgements.readReviewedNodeIds(run.runId);
      // Engine 2: the round's stopping reads the same link-weighted graph the answer is served from.
      const roundLinked = await engineLinkedGraphNow(roundSnapshot, roundReviewedNodeIds);
      const roundStanding = projectJudgedStanding(roundLinked.snapshot, roundLinked.reviewedNodeIds);
      const scoredNodeIds = new Set(roundStanding.snapshot.nodes.map((node) => node.nodeId));
      // codex B1 / J15 ADDENDUM-2: the AUTHORITATIVE maker-root scope, NEVER
      // narrowed to the roots that happen to have standing. A root whose review
      // exhausted is uncomparable, and `decideRoundBoundary` refuses convergence
      // because of it — dropping it here is what let r2 claim "no root moved"
      // about a root it had never looked at.
      const rootScope = selectAuthoritativeRootScope({
        effectiveMakerCount: rootCount,
        authoredRootNodeIdByMakerIndex: new Map(
          Array.from({ length: rootCount }, (_, index) => [index, authoredNodes.get(index)] as const)
            .flatMap(([index, root]) => root === undefined ? [] : [[index, root.nodeId] as const])
        )
      });
      if (rootScope.rootNodeIds.length === 0) {
        keepNoChainAtRoundOne(completedRounds);
        return false;
      }
      // The branches that could expand next are the nodes this round authored.
      const branchCarryingNodeIds = expansionPlan
        .filter((candidate) => candidate.round === completedRounds
          && !haltedIndices.has(candidate.childIndex)
          && !frozenIndices.has(candidate.childIndex))
        .flatMap((candidate) => {
          const authored = authoredNodes.get(candidate.childIndex);
          return authored !== undefined && scoredNodeIds.has(authored.nodeId)
            ? [{ index: candidate.childIndex, nodeId: authored.nodeId }]
            : [];
        });
      // ...and only some of those still have anything left to prevent.
      const preventableIndices = new Set(selectPreventableBranches({
        plan: expansionPlan,
        boundaryLegIndex,
        carryingChildIndices: branchCarryingNodeIds.map((branch) => branch.index)
      }));
      const boundary = await runAdaptiveStoppingRound({
        runId: run.runId,
        attemptId: runnerAttemptId,
        completedRounds,
        depthCeiling: expansionDepth,
        rootNodeIds: rootScope.rootNodeIds,
        expectedRootCount: rootScope.expectedRootCount,
        branchCarryingNodeIds: branchCarryingNodeIds.map((branch) => branch.nodeId),
        preventableCarryingNodeIds: branchCarryingNodeIds
          .flatMap((branch) => preventableIndices.has(branch.index) ? [branch.nodeId] : []),
        previousStrengths: previousRoundStrengths,
        snapshot: roundStanding.snapshot,
        controls: stoppingPolicy,
        propagationContractHash: settings.propagationContractHash,
        propagationProducer: settings.propagationProducer
      }, { appendLedger: (entry) => this.#ledger.append(entry) });
      previousRoundStrengths = boundary.propagation.strengths;
      const frozenNodeIds = new Set(boundary.frozenCarryingNodeIds);
      for (const branch of branchCarryingNodeIds) {
        if (!frozenNodeIds.has(branch.nodeId)) continue;
        for (const index of subtreeIndices(branch.index)) frozenIndices.add(index);
      }
      for (const record of boundary.conditionMarkRecords) branchFrozenRecords.push(record);
      lastBoundary = { completedRounds, propagation: boundary.propagation, rootNodeIds: rootScope.rootNodeIds, scoredNodeIds };
      if (adaptiveShape && completedRounds === 1 && expansionDepth > 1) {
        const recorded = new Set(boundary.propagation.sensitivityRecords.map((record) => record.removedNodeId));
        keepAdaptiveChains((position) => {
          const node = authoredNodes.get(position);
          // A point with no score, or no sensitivity record (nothing to measure its leverage on), is never kept.
          if (node === undefined || !scoredNodeIds.has(node.nodeId) || !recorded.has(node.nodeId)) return null;
          return resolveLeverage({ completedRounds, carryingNodeId: node.nodeId, sensitivityRecords: boundary.propagation.sensitivityRecords,
            rootNodeIds: rootScope.rootNodeIds }).leverage;
        });
      }
      return boundary.continuation.kind === "STOP";
    };
    let stoppedByAdaptiveRule = false;
    // DR-154(2) generalized proposal: each maker authors one ordered response
    // per other maker root. Each real response node defends its own root and
    // attacks its named target; both S07 edges carry UNKNOWN magnitude until
    // independently judged.
    //
    // A15 (R5; controller carries 2 and 11): a cross-exchange defends a root, so
    // it is written by the SAME member that ACTUALLY wrote that root — main or
    // runner-up, this pass's answer or the one the ledger restored — never by
    // the POSITION seat's main by default. The CROSS_EXCHANGE seats mirror the
    // claimed POSITION seats (A15b), so that member is already the right
    // candidate. A cross-exchange has no backup of its own (DR-184-v5: one key,
    // `judge + final`), so a site the ledger already holds under one marker
    // keeps that key on every later pass; the row's actor and candidate still
    // name the member that answered. That differs from the writer's own slot
    // whenever a later pass's root was written by the OTHER slot: a claim
    // re-probe seated the root differently (carry 3's class), or — since A16a
    // made the restored slot a preference — the slot an earlier pass restored
    // failed on this pass and its backup wrote the root. So a cross-exchange's
    // `:seat:` marker is the KEY the site is counted under, never a record of
    // who answered it: every disclosure reads the answering member or the
    // row's actor (A16c, controller carry 14a).
    const crossExchangeSeatFor = (exchange: CrossRootExchangeLeg): RunSeat => {
      const rootIndex = exchange.authorRootIndex;
      const siteKey = `JUDGE:cross-root:${exchange.authorRootIndex}->${exchange.targetRootIndex}`;
      const positionSeat = seatBook.position[rootIndex]!;
      const writer = positionAnswerers.get(rootIndex);
      if (writer === undefined) {
        throw new TypedDomainError("DEBATE_ROOT_MISSING", `Cross-exchange ${siteKey} has no written root ${String(rootIndex)}`);
      }
      const recorded = recordedSlotBySite.get(siteKey);
      return Object.freeze({
        role: "CROSS_EXCHANGE" as const,
        seatIndex: rootIndex,
        pinnedSeatIndex: positionSeat.pinnedSeatIndex,
        main: recorded === undefined || recorded === writer.pinnedAs ? writer : Object.freeze({ ...writer, pinnedAs: recorded }),
        runnerUp: null,
        diversityShare: 0,
        pinned: null
      });
    };
    /**
     * Parallel AI calls (spec 2026-10-12 §2.1, parts 1 and 2 of 3) — THE ARGUING RUNS TOGETHER, when the debate's calls
     * do (`callsRunTogether`). Root 0's author call ran alone and first, above. Now, all at once, each as its own chain:
     *  - root 0's panel, and every other root's author call, then its panel (part 1, above);
     *  - every support/attack reply: its author call starts once its PARENT's author call returned (it needs only the
     *    parent's text), then its panel;
     *  - every cross-exchange: its author call starts once both roots' author calls returned, then its panel.
     * Depth >= 2: a reply AFTER a global round boundary in the plan first waits for that boundary's freeze/stop decision
     * (`closeGlobalRound`), which waits for every node up to the boundary to be saved or given up and for their reviews
     * (re-offers included), and then reads what the decision froze or stopped. Replies before the boundary run freely,
     * as today they ran before the decision; so it sees, and prevents, exactly what it does in the serial run.
     * Every node is saved in its plan position (the node recorder) and reviewed from there (the review batches); a
     * cross-exchange, after the last boundary's decision, which in today's order it follows.
     *
     * Today's rules hold on each chain's own result: a reply under a halted, frozen or dropped branch, or after the
     * adaptive stop, is never asked; a halted reply halts its branch (recorded in plan order); a spend refusal stops the
     * arguing and keeps what exists; a reply whose parent was never minted (that parent's panel stop travelled) is paid
     * and dropped, as today's rule drops a stopped leg. Spec §2.3 (O6): no chain starts an author or a review call once
     * the arguing has stopped; once every chain has settled, the first failure in today's order is thrown.
     */
    const argueTogether = async (): Promise<void> => {
      // Grouped panel scoring (PER_PATH, the debate's own settings version): on a path debate, each path's root with its first
      // round, and each later planned round, is scored by one call per grading model once all its nodes are written or given up
      // (apps/runner/src/panel-path-batch.ts), under engine 2's seal, which holds the grouped prompts. A path debate's chains always
      // run side by side (`chainsRun`), so a node waiting for its round holds no call slot and never waits on a later node, even
      // when the lane takes one call at a time.
      if (settings.panelScoring === "PER_PATH" && pathsRunPaths !== null && shapePlan !== null) {
        const batch = createPanelPathBatcher<SeatMember>({
          isStop: (error) => [error, (error as { cause?: unknown } | null)?.cause].some((one) =>
            isRunLevelSpendStop(one) || callHeldBack(one) || keepAliveStop(one)
            || (one instanceof TypedDomainError && one.code === CALL_LANE_STOPPED)),
          askGroup: async ({ groupKey, providerRef, member, nodes }) => {
            const group = PANEL_PATH_GROUP_KEY.exec(groupKey);
            const rootIndex = Number(group?.[1] ?? 0);
            const round = Number(group?.[2] ?? 1);
            const pathRef = `${pathsRunPaths[rootIndex]?.pathId ?? `root${String(rootIndex)}`}:r${String(round)}`;
            const single = guidedCallBound(settings.judgeBound, "judge_panel", lengthGuidance);
            const answered = await new PanelPathJudge(member.provider).assessPath({
              runId: run.runId, subjectItemId: claimed.workItemId, callSiteKey: `PANEL:path:${pathRef}:${providerRef}`,
              questionLine: run.questionLine, argumentLanguageName: run.argumentLanguageName, ...shapeLanguageInput,
              ...lengthGuideOf("judge_panel"), pathRef, providerRef, contractHash: engineSeal, nodes,
              // One assessment's room per argument, within the most a grouped call asks.
              bound: Object.freeze({ ...single, tokenCeiling: Math.min(PANEL_PATH_CALL_LIMITS.tokenCeilingMax,
                Math.max(single.tokenCeiling, single.tokenCeiling * nodes.length)) })
            });
            return { judgementRef: answered.judgementRef, assessed: answered.assessed, missing: answered.missing };
          }
        });
        for (const group of panelPathGroupsOf({ roots: rootCount, planned: expansionDepth,
          legs: expansionPlan.map((leg) => ({ rootIndex: leg.rootIndex, round: leg.round, parentIndex: leg.parentIndex,
            childIndex: leg.childIndex, cross: shapeLegAt(leg.childIndex)?.kind === "CROSS" })) })) {
          batch.open(group.key, group.positions);
        }
        panelPathBatch = batch;
      }
      // The review batches: each is over once every earlier one is, its own reviews are recorded, and the nodes it
      // gave back were offered again.
      let earlierBatches: Promise<void> = Promise.resolve();
      if (pathPartOf === null) {
        reviewBatches = Object.freeze(reviewBatchEnds.map((end, batchIndex) => {
          const batch: ReviewBatch = Object.freeze({
            latest: new Map<string, string | null>(), ready: earlierBatches, givenBack: [] as AuthoredDebateNode[], path: null
          });
          earlierBatches = runChain(async () => {
            await batch.ready;
            await reviewRecorder.through(end);
            await reviewGivenBack(batch.givenBack, [batchIndex, 2]);
          }, [batchIndex, 2], () => undefined);
          return Object.freeze({ batch, done: earlierBatches });
        }));
      } else {
        // V4 start step, Task 53b: on a path debate the same batches, one set per path over that path's own positions: a path's batch
        // is over once that path's earlier ones are, its own reviews in that stretch are recorded (a scrutiny slot's path known once
        // scrutiny chose) and the nodes it gave back were offered again; it never waits on another path. A stretch is over for the
        // debate (a round boundary, scrutiny) once every path's is.
        const pathReviewsThrough = async (path: number, end: number): Promise<void> => {
          if (shapePlan !== null && end > shapePlan.scrutiny.start) await scrutinyChosen.promise;
          await Promise.all(Array.from({ length: end }, (_, position) => position)
            .filter((position) => pathPartOf(position) === path).map((position) => reviewRecorder.at(position)));
        };
        pathReviewBatches = Object.freeze((pathsRunPaths ?? []).map((_path, path) => {
          let earlierOfPath: Promise<void> = Promise.resolve();
          return Object.freeze(reviewBatchEnds.map((end, batchIndex) => {
            const batch: ReviewBatch = Object.freeze({
              latest: new Map<string, string | null>(), ready: earlierOfPath, givenBack: [] as AuthoredDebateNode[], path
            });
            earlierOfPath = runChain(async () => {
              await batch.ready;
              await pathReviewsThrough(path, end);
              await reviewGivenBack(batch.givenBack, [batchIndex, 2], path);
            }, [batchIndex, 2], () => undefined);
            return Object.freeze({ batch, done: earlierOfPath });
          }));
        }));
        reviewBatches = Object.freeze(reviewBatchEnds.map((_end, batchIndex) => Object.freeze({
          batch: null, done: Promise.all(pathReviewBatches.map((batches) => batches[batchIndex]!.done)).then(() => undefined)
        })));
        earlierBatches = reviewBatches[reviewBatches.length - 1]?.done ?? Promise.resolve();
      }
      /** Ruling R26: every spend stop raised so far comes at or after `rank` in today's order. */
      const spendStoppedFrom = (rank: ChainRank): boolean =>
        spendStopRanks.length > 0 && spendStopRanks.every((stopRank) => compareRanks(stopRank, rank) >= 0);
      // The global round boundaries, one decision after another.
      const boundaryDecisions: (readonly [number, Promise<void>])[] = [];
      let earlierDecisions: Promise<void> = Promise.resolve();
      for (const [boundaryLegIndex, completedRound] of globalRoundCompletions) {
        const boundaryEnd = rootCount + boundaryLegIndex + 1;
        const batchIndex = reviewBatchOf(boundaryEnd - 1);
        const after = earlierDecisions;
        earlierDecisions = runChain(async () => {
          await after;
          // Every node up to the boundary saved or given up, and reviewed: its review batch ends at the boundary.
          await nodeRecorder.through(boundaryEnd);
          await reviewBatches[batchIndex]!.done;
          // Today's loop never reached this boundary: a failure, the adaptive rule's stop at an earlier boundary, or a
          // stop it saw BEFORE the boundary. Ruling R26: a spend stop raised by this boundary's own review pass (or by
          // a step today's order puts after the boundary, a cross-exchange) still lets today's loop decide the round —
          // pure code and one PROPAGATION row — so the chains decide it too. R26b: today's loop asks "too few members
          // left?" last before the boundary's last reply, so too few left by that reply or anything after it in
          // today's order lets the round be decided too.
          if (stoppedByAdaptiveRule || bodyFailed) return;
          if (tooFewLeftToArgue() && !(tooFewRank !== null && compareRanks(tooFewRank, [batchIndex, 0, boundaryEnd - 1]) >= 0)) return;
          if (runBodyBudgetStop !== null && !spendStoppedFrom([batchIndex, 1])) return;
          stoppedByAdaptiveRule = await closeGlobalRound(completedRound, boundaryLegIndex);
        }, [batchIndex, 3], () => undefined);
        boundaryDecisions.push([boundaryLegIndex, earlierDecisions] as const);
      }
      const everyBoundaryDecided = earlierDecisions;
      // V4 start step, Task 53: each path's CHECKING is written as soon as its own arguing is over (never rejects); Task 53b: never
      // after the last boundary's decision, which waits for every path.
      if (pathsRunPaths !== null) for (const path of pathsRunPaths) void pathArguedOf(path.pathId);
      /** The decision a reply waits for: the last boundary before it in the plan (which waits for the ones before). */
      const decisionBefore = (legIndex: number): Promise<void> | undefined =>
        boundaryDecisions.filter(([boundaryLegIndex]) => boundaryLegIndex < legIndex).pop()?.[1];

      /**
       * One leg of the plan, from its parent's statement to its review. `decision` is the round boundary it waits for
       * (none for a leg before the first boundary). Debate shape (spec §3.3 steps 3–5): a shape leg's writer is a maker
       * other than the one it answers (`shapeWriterSeat` over the makers that ANSWERED, pre-flight PF-B45), it carries
       * its chosen point (`consideration`) and its own key, a cross-reply goes to `argueShapeCross`, and a deeper leg of
       * a chain the adaptive choice did not keep is never sent (binding note 1). Row absent: `shapeLegAt` is null and
       * every shape line is skipped — today's leg, byte for byte.
       */
      const argueLeg = async (leg: MultiMakerExpansionLeg, decision: Promise<void> | undefined, stage: { rank: ChainRank }): Promise<void> => {
        const position = leg.childIndex;
        if (decision !== undefined) await decision;
        // Its parent's text: null when the parent never got one (dropped, halted, stopped, or itself never asked).
        const parentStatement = await statements[leg.parentIndex]!.promise;
        // Pre-flight PF-B48: the adaptive (δ) stop ends the PLANNED rounds only; a scrutiny leg (round > depth) still
        // runs. A leg of today's plan always has round <= depth, so this is today's check.
        if (parentStatement === null || (stoppedByAdaptiveRule && leg.round <= expansionDepth)) return;
        if (haltedIndices.has(leg.parentIndex) || haltedIndices.has(leg.childIndex)
          || frozenIndices.has(leg.parentIndex) || frozenIndices.has(leg.childIndex)) return;
        // A parent whose answer our code could not save is no point to reply to: nothing is asked under it.
        if (leftOutPositions.has(leg.parentIndex)) return;
        // Spec §2.3 (O6): right before the reply's author call.
        if (arguingStopped()) return;
        const shapeLeg = shapeLegAt(leg.childIndex);
        // Binding note 1 (the money law): an adaptive run's planned deeper leg runs only under a chain the round-1
        // choice KEPT — never when that choice was not made (its boundary was never decided), never under another chain.
        if (deselectedIndices.has(leg.childIndex)) return;
        if (shapeLeg !== null && adaptiveShape && shapeLeg.round > 1 && shapeLeg.round <= expansionDepth && !adaptiveChosen) return;
        if (shapeLeg?.kind === "CROSS") return argueShapeCross(shapeLeg, stage);
        // A one-company debate: another model of the company than the one it answers, else that same seat; no leg is skipped for want
        // of another company.
        const writerIndex = shapeLeg === null ? null : oneCompany ? oneCompanyWriterSeat({
          seatRefs: seatBook.supportAttack.map((seat) => seat.main.providerRef),
          avoidRef: answeredRefs[leg.parentIndex] ?? null,
          preferRef: shapeLeg.kind === "DEFENCE" && shapeLeg.chain !== null ? answeredRefs[shapeLeg.chain] ?? null : null,
          offset: leg.rootIndex + leg.round + shapeLeg.siblingOrdinal,
          sitsOut: (index) => seatSitsOut(seatBook.supportAttack[index]!)
        }) : shapeWriterSeat({
          seatMakers: seatBook.supportAttack.map((seat) => seat.main.maker),
          // A point answers its position; a reply answers the node it attacks; a defence prefers the point's own maker.
          // Pre-flight PF-B45: the makers that ANSWERED (`answeredMakers`), never the planned ones.
          avoidMakers: [answeredMakers[leg.parentIndex] ?? ""],
          preferMaker: shapeLeg.kind === "DEFENCE" && shapeLeg.chain !== null ? answeredMakers[shapeLeg.chain] ?? null : null,
          offset: leg.rootIndex + leg.round + shapeLeg.siblingOrdinal,
          sitsOut: (index) => seatSitsOut(seatBook.supportAttack[index]!)
        });
        if (shapeLeg !== null && writerIndex === null) return;
        // A15 (R5): the legs come from the SUPPORT_ATTACK seats, rotating as today (a shape leg: the writer rule's seat).
        const seat = shapeLeg === null
          ? seatBook.supportAttack[(leg.rootIndex + leg.round) % seatBook.supportAttack.length]!
          : seatBook.supportAttack[writerIndex!]!;
        const role = leg.polarity === "support" ? "defender" : "critic";
        const plannedSubtreeIndices = subtreeIndices(leg.childIndex);
        // Task 13 fix round 1: the planned count holds only the legs that can still be asked (never a dropped chain's).
        const plannedLegCount = plannedSubtreeIndices.filter(legCanRun).length;
        // Task 13 fix round 1 (spec §3.3 step 3): the maker this leg answers never writes it — not the seat's backup,
        // not a call moved to a cheaper maker.
        // A one-company debate bars no maker: every AI that may answer is the company's.
        const makerBar = shapeLeg === null || oneCompany ? undefined : shapeMakerBar([answeredMakers[leg.parentIndex]]);
        // Intent first, part 2 (plan decision 2): a result debate's round-1 point of a path takes wording D or E; every other leg, today's.
        const resultMark = resultLegMark(resultDebate, pathsRunPaths !== null, shapeLeg?.kind);
        const call = {
          authorIndex: shapeLeg === null ? leg.authorIndex : seat.seatIndex,
          seat,
          // DL4-F4: the parent's statement is material, in its own fenced field; a shape point's chosen point too.
          // W4-1: a defender or critic reads the pack of the path its chain is under; none, today's leg to the byte.
          leg: legWithWebSources({ kind: leg.polarity === "support" ? "support" as const : "attack" as const, positionUnderDebate: parentStatement,
            ...(shapeLeg?.consideration != null ? { consideration: shapeLeg.consideration } : {}),
            ...(resultMark === undefined ? {} : { result: resultMark }) },
          webPacks, { own: webPathOfRoot(leg.rootIndex) }),
          callSiteKey: shapeLeg?.callSiteKey ?? `JUDGE:${role}:root${leg.rootIndex}:r${leg.round}:p${leg.parentIndex}`,
          ...(makerBar === undefined ? {} : { makerBar }),
          role,
          childKind: leg.polarity === "support" ? "support" as const : "defeater" as const,
          siblingOrdinal: shapeLeg?.siblingOrdinal ?? (leg.polarity === "support" ? 1 : 2),
          plannedLegCount,
          explorationDecision: leg.polarity === "support" ? "deepen" as const : "challenge" as const
        };
        let authored: Awaited<ReturnType<typeof authorAndPanel>>;
        try {
          authored = await authorAndPanel({ ...call, parentNodeId: laterParentFor(leg.parentIndex, position), edges: [], panelPosition: position },
            (statement, maker, providerRef) => {
              answeredMakers[position] = maker;
              answeredRefs[position] = providerRef;
              statements[position]!.resolve(statement);
            });
          ownErrorReplyEnds.set(position, ownErrorTurnEndOf(authored));
        } catch (error) {
          // C1, as today: a spend refusal on the author call or its panel stops the arguing; no node is minted.
          const stop = expansionPhaseStop(error);
          if (stop === null) throw error;
          runBodyBudgetStop = stop;
          noteSpendStop(stage.rank);
          return;
        }
        if (authored.kind === "HALTED") {
          // As today: nothing beneath a halted reply is asked, and its halt is recorded in plan order.
          plannedSubtreeIndices.forEach((index) => haltedIndices.add(index));
          statements[position]!.resolve(null);
          const halted = { ...authored.record, plannedLegCount };
          await nodeRecorder.commit(position, async () => {
            if (!bodyFailed) haltedExpansionRecords.push(halted);
          });
          return;
        }
        const authoredValue = authored.value;
        const rank = rankNow();
        let droppedUnderLeftOut = false;
        const saved = await nodeRecorder.commit(position, async () => {
          // Saved after its parent (plan order). Spec §2.3: nothing is saved after a failure, and a reply whose parent
          // was never minted has nothing to attach to: paid, and dropped.
          const parent = authoredNodes.get(leg.parentIndex);
          if (bodyFailed) return null;
          if (parent === undefined) {
            // Under a parent our code left out, the reply's call is the site's too, and it is no turn of the step's book.
            if (leftOutPositions.has(leg.parentIndex)) {
              leftOutPositions.add(position);
              ownErrorReplyEnds.delete(position);
              droppedUnderLeftOut = true;
            }
            return null;
          }
          const filed = await saveOrLeaveOut(position, {
            ...call,
            parentNodeId: parent.nodeId,
            edges: [{ targetNodeId: parent.nodeId, targetStatement: parent.statement, polarity: leg.polarity }]
          }, authoredValue, { step: "EXPANSION", rank, ends: ownErrorReplyEnds });
          if (filed.kind === "SAVED") return filed.node;
          // Left out as a halted reply is: nothing beneath it is asked, and its halt is recorded in plan order.
          plannedSubtreeIndices.forEach((index) => haltedIndices.add(index));
          haltedExpansionRecords.push({ ...filed.record, plannedLegCount });
          return null;
        });
        if (droppedUnderLeftOut) await waiveTurn(seatBaseCallSiteKey(call.callSiteKey));
        savedNodes[position]!.resolve(saved);
        if (saved === null) return;
        stage.rank = reviewRank(position);
        await reviewInChain(reviewSlot(position), saved);
      };
      const legChain = (legIndex: number, stage: { rank: ChainRank }): Promise<void> =>
        argueLeg(expansionPlan[legIndex]!, decisionBefore(legIndex), stage);

      /**
       * Spec §3.3 step 4: ONE cross-reply per position, to its strongest rival, by the member that wrote the position.
       * It sits in round 1, before the round-1 boundary, so it does not await the boundary decisions as today's
       * cross-exchanges do; it is a child of its own root, so the recorders and `subtreeIndices` treat it as any leg.
       */
      const argueShapeCross = async (shapeLeg: ShapeLeg, stage: { rank: ChainRank }): Promise<void> => {
        const position = shapeLeg.childIndex;
        const target = shapeLeg.targetRootIndex;
        if (target === null) return;
        const [ownPosition, otherMakersPosition] = await Promise.all([statements[shapeLeg.rootIndex]!.promise, statements[target]!.promise]);
        // As today: a dropped root neither defends nor is attacked, and a root never written has no cross-reply (nor one left out).
        if (ownPosition === null || otherMakersPosition === null || arguingStopped()) return;
        if (leftOutPositions.has(shapeLeg.rootIndex) || leftOutPositions.has(target)) return;
        // Controller ruling T15-S (owner principle: positions argued by different AIs): after a SHARE hand-over two
        // positions can have one maker, and a maker never replies to itself — that cross-reply is skipped, never sent
        // (so it stays within the price). Read from who REALLY wrote each root (`answeredMakers`).
        if (answeredMakers[shapeLeg.rootIndex] !== undefined && answeredMakers[shapeLeg.rootIndex] === answeredMakers[target]) return;
        // Pre-flight PF-B42: keyed by root index in a shaped run.
        const writer = positionAnswerers.get(shapeLeg.rootIndex);
        if (writer === undefined) {
          // As `crossExchangeSeatFor`: a written root always has its answerer recorded; none is a defect, never a skip.
          throw new TypedDomainError("DEBATE_ROOT_MISSING", `Cross-reply ${shapeLeg.callSiteKey} has no written root ${String(shapeLeg.rootIndex)}`);
        }
        // Pre-flight PF-B43, as `crossExchangeSeatFor`: a site an earlier pass already recorded keeps its slot (the
        // attempt ceiling is exact only under that precondition, packages/register/src/index.ts).
        const recorded = recordedSlotBySite.get(shapeLeg.callSiteKey);
        // Final review M-1: a backup or a moved call never answers as the maker of the position it replies to.
        const crossBar = shapeMakerBar([answeredMakers[target]]);
        const call = {
          authorIndex: shapeLeg.rootIndex,
          seat: Object.freeze({
            role: "CROSS_EXCHANGE" as const,
            seatIndex: shapeLeg.rootIndex,
            pinnedSeatIndex: rootSeats[shapeLeg.rootIndex]!.pinnedSeatIndex,
            main: recorded === undefined || recorded === writer.pinnedAs ? writer : Object.freeze({ ...writer, pinnedAs: recorded }),
            runnerUp: null,
            diversityShare: 0,
            pinned: null
          }),
          // W4-1: a reply to a rival reads its own path's pack, then the rival's.
          leg: legWithWebSources({ kind: "cross-root" as const, ownPosition, otherMakersPosition }, webPacks,
            { own: webPathOfRoot(shapeLeg.rootIndex), rival: webPathOfRoot(target) }),
          ...(crossBar === undefined ? {} : { makerBar: crossBar }),
          callSiteKey: shapeLeg.callSiteKey,
          role: "cross-root response",
          childKind: "support" as const,
          siblingOrdinal: shapeLeg.siblingOrdinal,
          plannedLegCount: 1,
          explorationDecision: "challenge" as const
        };
        let authored: Awaited<ReturnType<typeof authorAndPanel>>;
        try {
          authored = await authorAndPanel({ ...call, parentNodeId: laterParentAt(shapeLeg.rootIndex), edges: [] },
            (statement, maker, providerRef) => {
              answeredMakers[position] = maker;
              answeredRefs[position] = providerRef;
              statements[position]!.resolve(statement);
            });
          ownErrorReplyEnds.set(position, ownErrorTurnEndOf(authored));
        } catch (error) {
          const stop = expansionPhaseStop(error);
          if (stop === null) throw error;
          runBodyBudgetStop = stop;
          noteSpendStop(stage.rank);
          return;
        }
        if (authored.kind === "HALTED") {
          const halted = authored.record;
          await nodeRecorder.commit(position, async () => {
            if (!bodyFailed) haltedExpansionRecords.push(halted);
          });
          return;
        }
        const authoredValue = authored.value;
        const rank = rankNow();
        let droppedUnderLeftOut = false;
        const saved = await nodeRecorder.commit(position, async () => {
          const authorRoot = authoredNodes.get(shapeLeg.rootIndex);
          const targetRoot = authoredNodes.get(target);
          if (bodyFailed) return null;
          if (authorRoot === undefined || targetRoot === undefined) {
            if (leftOutPositions.has(shapeLeg.rootIndex) || leftOutPositions.has(target)) {
              leftOutPositions.add(position);
              ownErrorReplyEnds.delete(position);
              droppedUnderLeftOut = true;
            }
            return null;
          }
          const filed = await saveOrLeaveOut(position, {
            ...call,
            parentNodeId: authorRoot.nodeId,
            edges: [
              { targetNodeId: authorRoot.nodeId, targetStatement: authorRoot.statement, polarity: "support" },
              { targetNodeId: targetRoot.nodeId, targetStatement: targetRoot.statement, polarity: "attack" }
            ]
          }, authoredValue, { step: "EXPANSION", rank, ends: ownErrorReplyEnds });
          if (filed.kind === "SAVED") return filed.node;
          haltedExpansionRecords.push(filed.record);
          return null;
        });
        if (droppedUnderLeftOut) await waiveTurn(seatBaseCallSiteKey(call.callSiteKey));
        savedNodes[position]!.resolve(saved);
        if (saved === null) return;
        noteOwnReplyEdges(saved);
        stage.rank = reviewRank(position);
        await reviewInChain(reviewSlot(position), saved);
      };

      const crossChain = async (exchangeIndex: number, stage: { rank: ChainRank }): Promise<void> => {
        const exchange = crossExchangePlan[exchangeIndex]!;
        const position = effectiveMakerCount + expansionPlan.length + exchangeIndex;
        const [ownPosition, otherMakersPosition] = await Promise.all([
          statements[exchange.authorRootIndex]!.promise, statements[exchange.targetRootIndex]!.promise
        ]);
        // As today: a dropped root neither defends nor is attacked (fix (d)), and a root never written has no exchange.
        if (ownPosition === null || otherMakersPosition === null) return;
        if (leftOutPositions.has(exchange.authorRootIndex) || leftOutPositions.has(exchange.targetRootIndex)) return;
        // Spec §2.3 (O6): right before the exchange's author call.
        if (arguingStopped()) return;
        const call = {
          authorIndex: exchange.authorIndex,
          seat: crossExchangeSeatFor(exchange),
          leg: { kind: "cross-root" as const, ownPosition, otherMakersPosition },
          callSiteKey: `JUDGE:cross-root:${exchange.authorRootIndex}->${exchange.targetRootIndex}`,
          role: "cross-root response",
          childKind: "support" as const,
          siblingOrdinal: 3 + (exchange.targetRootIndex < exchange.authorRootIndex
            ? exchange.targetRootIndex
            : exchange.targetRootIndex - 1),
          plannedLegCount: 1,
          explorationDecision: "challenge" as const
        };
        let authored: Awaited<ReturnType<typeof authorAndPanel>>;
        try {
          authored = await authorAndPanel({ ...call, parentNodeId: laterParentAt(exchange.authorRootIndex), edges: [] });
          ownErrorReplyEnds.set(position, ownErrorTurnEndOf(authored));
        } catch (error) {
          const stop = expansionPhaseStop(error);
          if (stop === null) throw error;
          runBodyBudgetStop = stop;
          noteSpendStop(stage.rank);
          return;
        }
        // In today's order every cross-exchange comes after the expansion and its last round decision.
        await everyBoundaryDecided;
        if (authored.kind === "HALTED") {
          const halted = authored.record;
          await nodeRecorder.commit(position, async () => {
            if (!bodyFailed) haltedExpansionRecords.push(halted);
          });
          return;
        }
        const authoredValue = authored.value;
        const rank = rankNow();
        let droppedUnderLeftOut = false;
        const saved = await nodeRecorder.commit(position, async () => {
          const authorRoot = authoredNodes.get(exchange.authorRootIndex);
          const targetRoot = authoredNodes.get(exchange.targetRootIndex);
          if (bodyFailed) return null;
          if (authorRoot === undefined || targetRoot === undefined) {
            if (leftOutPositions.has(exchange.authorRootIndex) || leftOutPositions.has(exchange.targetRootIndex)) {
              leftOutPositions.add(position);
              ownErrorReplyEnds.delete(position);
              droppedUnderLeftOut = true;
            }
            return null;
          }
          const filed = await saveOrLeaveOut(position, {
            ...call,
            parentNodeId: authorRoot.nodeId,
            edges: [
              { targetNodeId: authorRoot.nodeId, targetStatement: authorRoot.statement, polarity: "support" },
              { targetNodeId: targetRoot.nodeId, targetStatement: targetRoot.statement, polarity: "attack" }
            ]
          }, authoredValue, { step: "EXPANSION", rank, ends: ownErrorReplyEnds });
          if (filed.kind === "SAVED") return filed.node;
          haltedExpansionRecords.push(filed.record);
          return null;
        });
        if (droppedUnderLeftOut) await waiveTurn(seatBaseCallSiteKey(call.callSiteKey));
        savedNodes[position]!.resolve(saved);
        if (saved === null) return;
        noteOwnReplyEdges(saved);
        stage.rank = reviewRank(position);
        await reviewInChain(reviewSlot(position), saved);
      };

      // Root 0's author call has returned: its replies and exchanges may start from its statement now.
      statements[0]!.resolve(judged.statement);
      const chains = [runChain(rootZeroChain, authorRank(0), releaseAt(0))];
      for (let rootIndex = 1; rootIndex < rootCount; rootIndex += 1) {
        chains.push(runChain((stage) => rootChain(rootIndex, stage), authorRank(rootIndex), releaseAt(rootIndex)));
      }
      expansionPlan.forEach((leg, legIndex) => {
        chains.push(runChain((stage) => legChain(legIndex, stage), authorRank(leg.childIndex), releaseAt(leg.childIndex)));
      });
      crossExchangePlan.forEach((_exchange, exchangeIndex) => {
        const position = effectiveMakerCount + expansionPlan.length + exchangeIndex;
        chains.push(runChain((stage) => crossChain(exchangeIndex, stage), authorRank(position), releaseAt(position)));
      });
      /**
       * Spec §3.3 step 7 — SCRUTINY (Premium only: a zero budget plans no slot). Once every planned round is decided and
       * reviewed, the needy nodes are chosen ONCE (`shapeRankScrutiny`) and get `roundsPerPoint` exchanges each, in the
       * reserved slots, breadth-first (`buildScrutinyLegs`: at most `nodesPerDebate` nodes, 2·R·Q slots — never more
       * than P2a priced); a slot no chosen node uses is given up. Never after a spend stop, too few members or a
       * failure (`arguingStopped`); the adaptive (δ) stop judges the PLANNED rounds converged, not the needy nodes, so
       * scrutiny still runs after it (pre-flight PF-B48, in `argueLeg`).
       */
      if (shapePlan !== null && shapeRun !== null && shapePlan.scrutiny.count > 0) {
        const plannedEnd = shapePlan.scrutiny.start;
        chains.push(runChain(async () => {
          await everyBoundaryDecided;
          await reviewRecorder.through(plannedEnd);
          await Promise.all(reviewBatches.filter((_batch, index) => reviewBatchEnds[index]! <= plannedEnd).map((batch) => batch.done));
          if (arguingStopped()) {
            scrutinyChosen.resolve([]);
            return;
          }
          const disputed = new Set(await this.#judgements.readDisputedNodeIds(run.runId));
          const boundary = lastBoundary;
          const recorded = new Set(boundary?.propagation.sensitivityRecords.map((record) => record.removedNodeId) ?? []);
          const candidates = [...authoredNodes.entries()].flatMap(([position, node]): ScrutinyCandidate[] => {
            // Pre-flight PF-B48: a node the stopping rule froze is never scrutinised (its legs would be skipped
            // silently); a cross-reply answers another position and is not a point of its own.
            if (position >= plannedEnd || shapeLegAt(position)?.kind === "CROSS" || frozenIndices.has(position)) return [];
            // Root leverage: only for a node the last boundary scored AND measured (`resolveLeverage` refuses a node
            // with no sensitivity record); none otherwise — the node can still be needy by spread or dispute.
            const leverage = boundary === null || !boundary.scoredNodeIds.has(node.nodeId) || !recorded.has(node.nodeId) ? null
              : resolveLeverage({ completedRounds: boundary.completedRounds, carryingNodeId: node.nodeId,
                sensitivityRecords: boundary.propagation.sensitivityRecords, rootNodeIds: boundary.rootNodeIds }).leverage;
            return [{ position, rootIndex: position < rootCount ? position : shapeLegAt(position)!.rootIndex,
              dispersion: node.panelDispersion, disputed: disputed.has(node.nodeId), rootLeverage: leverage, baseTau: node.baseTau }];
          });
          const chosen = shapeRankScrutiny({
            candidates,
            // No sealed panel policy: a spread never makes a node needy (the panel itself refuses such a run first).
            disagreementThreshold: panelPolicy?.disagreementThreshold ?? Number.POSITIVE_INFINITY,
            leverageMin: shapeRun.shape.scrutinyLeverageMin,
            weakBelow: shapeRun.shape.scrutinyWeakBelow,
            pointsPerDebate: shapePlan.scrutiny.nodesPerDebate
          });
          for (const leg of buildScrutinyLegs({ plan: shapePlan, depth: expansionDepth, selected: chosen })) scrutinyLegs.set(leg.childIndex, leg);
          scrutinyChosen.resolve(chosen.map((entry) => Object.freeze({ position: entry.position, nodeId: authoredNodes.get(entry.position)!.nodeId })));
        }, [reviewBatchOf(plannedEnd - 1), 3, 1], () => scrutinyChosen.resolve([])));
        for (let slot = shapePlan.scrutiny.start; slot < totalPlannedNodes; slot += 1) {
          chains.push(runChain(async (stage) => {
            await scrutinyChosen.promise;
            const leg = scrutinyLegs.get(slot);
            // A slot no chosen node uses is given up (the chain's release).
            if (leg === undefined) return;
            await argueLeg(leg, undefined, stage);
          }, authorRank(slot), releaseAt(slot)));
        }
      }
      /**
       * The skip book's view of the chains (own-error-skip.ts): each step's turns read in plan order, each position once it is
       * written or given up, so the step's early stop is decided on the turns before it in the serial order, never on which call
       * ended first. Met, the body fails as a chain's failure fails it (`runChain`): the lane is stopped at once, nothing more is
       * sent, and once every chain has settled the step's first error is thrown under its own code.
       */
      const ownErrorWatch = async (step: "EXPANSION" | "REVIEW", recorder: PositionRecorder, from: number,
        ends: ReadonlyMap<number, OwnErrorTurnRecord>): Promise<void> => {
        for (let position = from; position < totalPlannedNodes; position += 1) {
          await recorder.at(position);
          if (bodyFailed) return;
          const end = ends.get(position);
          if (end === undefined) continue;
          if (end.kind !== "SKIPPED") {
            ownErrorSkips.ended(step, end.kind);
            continue;
          }
          // A turn of the step's first round: a round-1 reply's position, or a first answer's review.
          ownErrorSkips.note(step, end.rank, end.error, end.seat,
            step === "EXPANSION" ? ownErrorFirstRoundReplies.has(position) : position < rootCount);
          const cover = ownErrorCover?.(step) ?? null;
          const stop = cover === null ? null : ownErrorSkips.stopEarly(step, cover);
          if (stop === null) continue;
          bodyFailed = true;
          bodyFailures.push(Object.freeze({ rank: end.rank, error: stop.error }));
          callLane?.stop();
          return;
        }
      };
      const ownErrorWatches = Promise.all([
        ownErrorWatch("EXPANSION", nodeRecorder, rootCount, ownErrorReplyEnds),
        // A missing check never ends a one-company debate: its reviews are not in the book.
        ...(oneCompany ? [] : [ownErrorWatch("REVIEW", reviewRecorder, 0, ownErrorReviewEnds)])
      ]).catch(() => undefined);
      const allSettled = (async () => {
        await Promise.allSettled(chains);
        await Promise.allSettled([everyBoundaryDecided, earlierBatches]);
        await nodeRecorder.done();
        await reviewChoices.done();
        await reviewRecorder.done();
        await ownErrorWatches;
      })();
      // Spec §2.3 — the keep-alive stop: the debate ends NOW, with today's code, and the calls in flight are never
      // awaited here (their receipts still land; the lane was stopped, so nothing new is sent, and nothing more is saved:
      // the body has failed). A pause at the month wall waits for them before the claim is given up (`sentCallsLandAtAPause`).
      // Every promise left behind is handled, so none can reject unhandled. Any other way, every
      // chain is awaited and the first failure in today's order is thrown, as before.
      const keepAliveRefusal = await Promise.race([allSettled.then(() => null), keepAliveStopped.promise]);
      if (keepAliveRefusal !== null) {
        for (const abandoned of [allSettled, ...chains, everyBoundaryDecided, earlierBatches]) abandoned.catch(() => undefined);
        // A save already started is the one thing waited for: a few database statements, never a call. It finishes (or
        // fails) while this copy still holds its content lease; none starts now, since every save first checks that the
        // body has not failed. The wait is bounded (SAVES_AT_STOP_WAIT_MS): past it the copy ends anyway.
        const waitEndsAt = Date.now() + SAVES_AT_STOP_WAIT_MS;
        while (savesInFlight.size > 0) {
          const left = waitEndsAt - Date.now();
          const settled = left > 0 && await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => { resolve(false); }, left);
            void Promise.allSettled([...savesInFlight]).then(() => { clearTimeout(timer); resolve(true); });
          });
          if (!settled) {
            console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "SAVES_LEFT_AT_STOP", workItemId: claimed.workItemId,
              saves: savesInFlight.size, waitedMs: SAVES_AT_STOP_WAIT_MS }));
            break;
          }
        }
        throw keepAliveRefusal;
      }
      throwBodyFailure();
    };
    /**
     * Engine 2 (spec §4.2b, E13; INTERFACE §8): the investigations of "cannot assess" points, after every review and
     * before the final propagation. Each qualifying point gets one row; its outcome is read as the review it lacked.
     * It returns the statuses for `engineInvestigated` and keeps the facts and rows for the record, which is written
     * after the serve decision (Ruling PF-R2a8.10). Engine 1 never reaches this. V4 start step, Task 54: over the points of
     * `scope` only (a path's own nodes, its root left out), and with a path's `share` of the debate's cap; the debate's
     * own step, after the arguing (below), is the whole debate with the cap whole, as before.
     */
    const investigatePointsIn = async (
      engineSettings: EngineSettings,
      facts: ReadonlyMap<string, EngineNodeFacts>,
      materialisedSnapshot: EvaluationSnapshot,
      scope: Readonly<{
        rootIds: ReadonlySet<string>;
        ownNodeIds: ReadonlySet<string>;
        arguingMakers: ReadonlySet<string>;
        share?: Readonly<{ first: number; slots: number }>;
      }>
    ): Promise<Readonly<{
      statuses: ReadonlyMap<string, EngineReviewStatus>;
      facts: ReadonlyMap<string, EngineNodeFacts>;
      rows: readonly PointInvestigationRow[];
    }>> => {
      const { rootIds, ownNodeIds, share } = scope;
      /** Task 54: a path's k-th investigation is the debate's `VERDICT:investigate:<first + k>`; without a share, the key as planned. */
      const debateKey = (callSiteKey: string): string => share === undefined ? callSiteKey
        : pointInvestigationCallSiteKey(share.first + Number(callSiteKey.slice(callSiteKey.lastIndexOf(":") + 1)));
      const cannotAssess = [...facts.values()]
        .filter((entry) => entry.status === "CANNOT_ASSESS" && ownNodeIds.has(entry.nodeId) && !rootIds.has(entry.nodeId))
        .map((entry) => entry.nodeId);
      if (cannotAssess.length === 0) return Object.freeze({ statuses: new Map(), facts, rows: Object.freeze([]) });
      if (lengthGuidance === null) {
        throw new TypedDomainError("ENGINE_REQUIRES_LENGTH_POLICY", "Engine 2 runs only with the length row frozen on its receipt");
      }
      // Before the final propagation the points' honest scores (their base strengths) stand in for final strengths:
      // they order the candidates; the investigator's material carries no number.
      const honestScores = new Map(materialisedSnapshot.nodes.map((node) => [node.nodeId, node.baseStrength ?? 0] as const));
      const reviews = await readEngineReviews(this.pool, run.runId, cannotAssess);
      const source = engineSourceWithMap(engineMaterialSourceOf(engineMaterialGraphOf({
        question: run.questionLine,
        rootCount,
        authored: authoredNodes,
        mapWords: Array.from({ length: rootCount }, (_unused, rootIndex) => shapePositions?.[rootIndex]?.statement ?? null),
        snapshot: materialisedSnapshot,
        facts,
        honestFinalStrength: honestScores
      }), reviews, new Map()), engineMapFactsNow());
      const lengthGuide = Object.freeze({ words: lengthGuidance.steps.investigator, languageCode: run.argumentLanguageTag,
        charactersPerWord: lengthGuidance.charactersPerWord });
      /** The seat each offered investigator came from (the identity object `pickPointInvestigator` hands back). */
      const investigatorSeat = new Map<PointInvestigationSeat, RunSeat>();
      const fairFor = (authorMaker: string, reviewerMaker: string) => (member: Readonly<{ maker: string }>): boolean =>
        member.maker !== authorMaker && member.maker !== reviewerMaker;
      const investigated = await runPointInvestigations({
        engine: share === undefined ? engineSettings
          : Object.freeze({ ...engineSettings, investigate: Object.freeze({ maxPerDebate: share.slots }) }),
        facts,
        candidates: engineInvestigationCandidates({ source, cannotAssess, reviews, honestScores }),
        spendStopped: runBodyBudgetStop !== null,
        arguingMakers: scope.arguingMakers,
        seatsFor: (candidate, callSiteKey) => {
          const fair = fairFor(candidate.authorMaker, candidate.reviewerMaker);
          return seatBook.reviewer.flatMap((seat) => {
            if (seatSitsOut(seat)) return [];
            const first = seatCaller.plan(seat, debateKey(callSiteKey), { eligible: fair });
            if (first === null) return [];
            const identity: PointInvestigationSeat = Object.freeze({ maker: first.maker, providerRef: first.providerRef });
            investigatorSeat.set(identity, seat);
            return [identity];
          });
        },
        rotationOffsetOf: (callSiteKey) => seatRotationOffset({ runId: run.runId, role: "REVIEWER", callSiteKey: debateKey(callSiteKey) }),
        materialOf: (nodeId) => pointInvestigationMaterialOf(source, nodeId),
        call: async ({ callSiteKey: plannedKey, investigator, candidate, material }) => {
          const callSiteKey = debateKey(plannedKey);
          const seat = investigatorSeat.get(investigator);
          if (seat === undefined) {
            logPointInvestigation("INVESTIGATION_UNAVAILABLE", { runId: run.runId, callSiteKey, code: "INVESTIGATOR_SEAT_UNPLANNED" });
            return Object.freeze({ kind: "UNAVAILABLE" as const });
          }
          const fair = fairFor(candidate.authorMaker, candidate.reviewerMaker);
          // B9: a call moved to a cheaper maker never lands on the point's author or its reviewer either.
          movedCallBars.set(callSiteKey, fair);
          try {
            const answered = await seatCaller.callSeat({
              seat,
              callSiteKey,
              eligible: fair,
              fair,
              call: (member, memberCallSiteKey) => member.judge.investigatePoint({
                runId: run.runId,
                subjectItemId: claimed.workItemId,
                callSiteKey: memberCallSiteKey,
                providerRef: member.providerRef,
                contractHash: engineSeal,
                bound: guidedCallBound(settings.judgeBound, "investigator", lengthGuidance),
                material,
                length: lengthGuide,
                argumentLanguageName: run.argumentLanguageName,
                ...shapeLanguageInput,
              })
            });
            // R2a W3: the maker that answered is neither the author's nor the reviewer's (a breach is a code defect).
            assertFairInvestigator(answered.value.maker, candidate);
            return Object.freeze({ kind: "ANSWERED" as const, answer: Object.freeze({
              reply: answered.value.reply,
              rawArtifactRef: answered.value.provenanceRef,
              maker: answered.value.maker,
              providerRef: actualAuthor(callSiteKey, answered.member).providerRef,
              modelId: answered.value.model
            }) });
          } catch (error) {
            if (pointInvestigationFailureOutcome(error) === "RETHROW") throw error;
            logPointInvestigation("INVESTIGATION_UNAVAILABLE", { runId: run.runId, callSiteKey, code: pointInvestigationFailureCode(error) });
            return Object.freeze({ kind: "UNAVAILABLE" as const });
          }
        }
      });
      // A HOLDS or FAILS outcome is the review the point lacked (AGREE / DISPUTE); a dead end stays cannot-assess. A
      // FAILS point keeps `cannotAssessReview`, so A6 keeps its links at the cannot-assess weight and puts the dispute
      // weight on its score (pre-flight PF-R2a8.11).
      return Object.freeze({
        statuses: engineInvestigatedStatuses(investigated.rows),
        facts: investigated.facts,
        rows: investigated.rows
      });
    };
    /**
     * V4 start step, Task 54 (spec 2026-11-03 §4.3, the owner's "First round" answer; items chat-first-round, journey-f1, wait-d1,
     * map-d2) — EACH PATH'S ANSWER SO FAR AS SOON AS ITS OWN CHECKS END. Beside the arguing, one chain per path, all at once
     * (`runPathChains`; their calls go through the run's lane like any other call): it waits for its own path's checks
     * (`pathChecksOver`); investigates the cannot-assess points under its root only, with its share of the debate's investigations
     * (`pathInvestigationShares`: the keys and the cap never depend on which path ends first; each point once in the run); reads its
     * points' trust words (the review, how fresh, how known, and a looked-up point's locator in the packs: `trustOfPoint`); writes its
     * answer so far on a one-path job (Task 49; Haiku writes and GLM checks, else the run's answer seats), stored at once, so the run
     * read shows it filled in; then one FOUND mark per point with a trust word. A path whose root dropped is FAILED with no call. A
     * chain never waits for another path; a step that fails is FAILED for that path only; a re-claimed run's stored answer so far is
     * read back with no investigation and no call, and its marks written again. The main answer waits for every chain (below).
     * Nothing of this on every other run.
     */
    let pathsArguingFailed = false;
    const PATHS_ARGUING_ENDED = "PATHS_ARGUING_ENDED";
    /**
     * Whether this copy's arguing has failed (a chain failed, or the step stop for an error of ours, own-error-skip.ts): every save
     * then stops, so a path whose root, points or reviews were not saved would read as having none.
     */
    const arguingHasFailed = (): boolean => bodyFailed || pathsArguingFailed;
    /**
     * The paths' answers so far are stored once, and a copy that claims the run again reads them back instead of writing them. So a
     * copy whose arguing has failed stores none: what it would store is not that path's own outcome but what was cut off with the
     * arguing (a path whose root's save was stopped reads as having no root, FAILED with no call). The write is refused with the
     * arguing's end (PATHS_ARGUING_ENDED, which ends a path's chain without a row), and the next copy works the path again from the
     * record: every call an earlier copy got answered is replayed, so nothing is bought twice. A FAILED a path earns on its own,
     * while the arguing is sound, is stored as before.
     */
    const pathsOutcomeStore: PathOutcomesJob["store"] & Pick<PathResultsStore, "readEndGame" | "readNotebook" | "recordEndGame"> = Object.freeze({
      readPathOutcomes: (runId: string) => settings.pathResults!.readPathOutcomes(runId),
      recordPathOutcome: (input: Parameters<PathOutcomesJob["store"]["recordPathOutcome"]>[0]) => arguingHasFailed()
        ? Promise.reject(new TypedDomainError(PATHS_ARGUING_ENDED, "The arguing ended in a failure: no path's answer so far is stored"))
        : settings.pathResults!.recordPathOutcome(input),
      // The end game, by the same rule: a copy whose arguing failed stores none.
      readEndGame: (runId: string, version: AnswerVersionKey) => settings.pathResults!.readEndGame(runId, version),
      readNotebook: (runId: string, version: AnswerVersionKey) => settings.pathResults!.readNotebook(runId, version),
      recordEndGame: (input: Parameters<PathResultsStore["recordEndGame"]>[0]) => arguingHasFailed()
        ? Promise.reject(new TypedDomainError(PATHS_ARGUING_ENDED, "The arguing ended in a failure: no answer is stored"))
        : settings.pathResults!.recordEndGame(input)
    });
    /** Each path's investigations (its rows and the facts they settled), for the debate's record after the serve decision. */
    const pathInvestigations = new Map<PathId, Awaited<ReturnType<typeof investigatePointsIn>>>();
    /** Each path as its answer so far read it (its points with their trust words, its pages), for the main answer. */
    const pathJobPaths = new Map<PathId, PathOutcomesPath>();
    /** Each path's answer so far, once every chain has ended (null on every other run). */
    let pathOutcomes: ReadonlyMap<PathId, PathOutcome> | null = null;
    const pathsFree = pathsShape?.plan === "free";
    /** The run's members a path's final calls may sit in (each with its model), and the gateway that routes by their refs. */
    const pathsFinalMembers = (() => {
      const listed = new Map<string, Readonly<{ providerRef: string; maker: string; model: string; provider: ProviderGateway }>>();
      const add = (member: Readonly<{ providerRef: string; maker: string; provider: ProviderGateway }>): void => {
        if (listed.has(member.providerRef) || (sitOut !== null && sitOut.sitsOut(member.providerRef))) return;
        const model = panelModelIds.get(member.providerRef) ?? callSubjects?.subjectOf(member.providerRef).model ?? member.providerRef;
        listed.set(member.providerRef, Object.freeze({ providerRef: member.providerRef, maker: member.maker, model, provider: member.provider }));
      };
      for (const maker of synthesisMakers) add(maker);
      if (seatBook.answerWriter !== null) add(seatBook.answerWriter.main);
      if (seatBook.answerChecker !== null) add(seatBook.answerChecker.main);
      return [...listed.values()];
    })();
    /**
     * Review of Task 54: a stop that ends this copy (a lost claim, the time limit, a retiring release, a stopped lane), met inside a
     * path's answer so far or the main answer, is kept (`pathCopyStops`): nothing more is stored after it and it ends this copy, as
     * R22's answer calls let it leave as it came; the writers' loop alone would have read it as a failed round, stored FAILED.
     */
    const pathsStops = pathCopyStops(Object.freeze({
      call: (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const member = pathsFinalMembers.find((candidate) => candidate.providerRef === request.providerRef)
          ?? checkersHeld.get(request.providerRef);
        return member === undefined
          ? Promise.reject(new TypedDomainError("PATHS_FINAL_SEAT_UNRESOLVED", "A path's final call names a member the run does not hold"))
          : member.provider.call(request);
      }
    }), pathsOutcomeStore, (error) => endsThisCopy(error) || keepAliveStop(error));
    const pathsGateway: ProviderGateway = pathsStops.gateway;
    /**
     * Who may check in GLM's place when its check of an answer so far or of the main answer cannot be completed, and who may write the
     * main answer or a path's answer so far in Haiku's place: the members the paths' gateway routes to, in the run's panel order, each
     * called through that gateway (so a stop that ends this copy is still kept), and every claim-eligible member's company before the
     * sit-out filter, so a benched writer or checker still excludes its company.
     */
    const pathsCheckerBackups: StoryCheckerBackups = Object.freeze({
      candidates: storyBackupCandidatesFrom({ panelRefs: run.discoveredPanel.map((member) => member.provider_ref),
        claimEligible: pathsFinalMembers.map((member) => Object.freeze({ provider: pathsGateway, providerRef: member.providerRef, maker: member.maker })) }),
      makers: storyBackupMakersFrom([...synthesisMakers, ...pathsFinalMembers])
    });
    /**
     * Haiku writes and GLM checks (two makers); else the run's own answer writer and checker, when they are two makers. A one-company
     * debate: the company's own writer and checker (`oneCompanyFinalSeatsOf`), another model of it where there is one, else the same.
     */
    const pathsFinalSeats = ((): PathOutcomesJob["seats"] | null => {
      const seat = (member: (typeof pathsFinalMembers)[number]): PathOutcomesSeat =>
        Object.freeze({ providerRef: member.providerRef, model: member.model, maker: member.maker });
      const final = oneCompany ? oneCompanyFinalSeatsOf(pathsFinalMembers) : pathsFinalSeatsOf(pathsFinalMembers);
      if (final !== null) return Object.freeze({ writer: seat(final.writer), checker: seat(final.checker) });
      const writer = pathsFinalMembers.find((member) => member.providerRef
        === (seatBook.answerWriter?.main.providerRef ?? synthesisRolePolicy.synthesizerRoleRef));
      const checker = pathsFinalMembers.find((member) => member.providerRef
        === (seatBook.answerChecker?.main.providerRef ?? synthesisRolePolicy.evaluatorRoleRef));
      return writer === undefined || checker === undefined || writer.maker === checker.maker ? null
        : Object.freeze({ writer: seat(writer), checker: seat(checker) });
    })();
    if (oneCompany) finalWriterRef = pathsFinalSeats?.writer.providerRef ?? null;
    /**
     * Who may check an answer of a one-company debate whose step starts now (`answeredHere`: who an earlier copy asked to check it and got
     * answered), off the same ordered list as its points' reviewers and to its end: the other companies' AIs, at most
     * ANSWER_BACKUPS_PER_SITE of them, the company's other models, then the writer's own.
     */
    const pathsCheckersNow = (answeredHere: readonly string[]): ReturnType<typeof oneCompanyCheckers> => {
      if (!oneCompany || pathsFinalSeats === null) return [];
      const inOrder = oneCompanyCheckers({ writerRef: pathsFinalSeats.writer.providerRef, company: pathsFinalMembers.map((member) => member.providerRef),
        firstModel: PREVIEW_V2_FINAL_SEATS.checker, answeredHere });
      const others = inOrder.filter((checker) => checker.maker !== pathsFinalSeats.writer.maker).slice(0, ANSWER_BACKUPS_PER_SITE);
      return inOrder.filter((checker) => checker.maker === pathsFinalSeats.writer.maker || others.includes(checker));
    };
    /**
     * Who attacks a one-company debate's composed answer, read when it is written and first checked (`writerRef`: who really wrote it): off
     * that same list, so another company's AIs first, then the company's other models, the writer's own only when it is alone. Never more
     * than the company has models: that is what the price shown before Start counts, so an AI of another company takes a place and adds none.
     */
    const oneCompanyAttackersFor = (attack: Readonly<{ count: number; turn: number; answeredBy: AnsweredBy; gateway: ProviderGateway }>):
      Required<Pick<EndGameCall, "attackersFor" | "lastAttacker">> => {
      const seating = (writerRef: string) => {
        attackedWriterRef = writerRef;
        const listed = oneCompanyCheckers({ writerRef, company: pathsFinalMembers.map((member) => member.providerRef),
          answeredHere: attack.answeredBy((key) => key.startsWith(END_GAME_ATTACK_PREFIX)) });
        const models = new Set(run.discoveredPanel.map((member) => panelModelIds.get(member.provider_ref) ?? member.provider_ref)).size;
        return { backups: Object.freeze({ candidates: Object.freeze(listed.map((member) =>
          Object.freeze({ provider: attack.gateway, providerRef: member.providerRef, maker: member.maker }))) }), count: Math.min(attack.count, models),
        turn: attack.turn, answeredBy: attack.answeredBy, modelOf: (ref: string) => checkersHeld.get(ref)?.model ?? ref };
      };
      return { attackersFor: (writerRef, failedRefs) => endGameAttackersFor({ ...seating(writerRef), oneCompany: true })(writerRef, failedRefs),
        // None of them answered: the writer's own model, whoever else is on the list.
        lastAttacker: (writerRef, lost) => endGameLastAttackerFor(seating(writerRef))(writerRef, lost) };
    };
    /** The final seats with the first of those checkers; with nobody on the list, and on every other run, the seats above. */
    const pathsSeatsWith = ([checker]: ReturnType<typeof pathsCheckersNow>): PathOutcomesJob["seats"] | null =>
      checker === undefined || pathsFinalSeats === null ? pathsFinalSeats : Object.freeze({ writer: pathsFinalSeats.writer,
        checker: Object.freeze({ providerRef: checker.providerRef, model: checker.model, maker: checker.maker }) });
    /** Who takes over when the first cannot complete its check: the rest of the list, asked through `provider`. None when it is alone on it. */
    const pathsCheckersAfter = (checkers: ReturnType<typeof pathsCheckersNow>, provider: ProviderGateway): StoryCheckerBackups => Object.freeze({
      sameCompany: true as const,
      candidates: Object.freeze(checkers.slice(1).map((checker) => Object.freeze({ provider, providerRef: checker.providerRef, maker: checker.maker })))
    });
    /**
     * The question the paths' answers so far and the main answer read (Task 53 (a)): the run's line as the person asked it, the step-2
     * place, time and purpose in their own fields, the reading level and the question's language lock.
     */
    const pathsQuestion: PathQuestion = (() => {
      const lines = purposeLinesMaterial(run.questionLine, pathsPurposeLines);
      return Object.freeze({ line: run.questionLine, place: lines.place, time: lines.time, purpose: lines.purpose, readingLevel, language: shapeLanguage });
    })();
    const pathsLog = (event: string, detail: Record<string, unknown>): void => {
      console.warn(JSON.stringify({ ...detail, kind: "DEBATEAI_PATH_OUTCOME", event }));
    };
    const pathOutcomesBase: Omit<PathOutcomesJob, "paths"> | null = pathsFinalSeats === null ? null : Object.freeze({
      runId: run.runId, free: pathsFree, question: pathsQuestion, readingLevel,
      language: Object.freeze({ name: run.argumentLanguageName, tag: shapeLanguage === null ? "und" : run.argumentLanguageTag }),
      seats: pathsFinalSeats, gateway: pathsGateway, store: pathsStops.store,
      // A one-company debate's answers so far take their backup checkers off its own list (`pathsCheckersAfter`), and their words are
      // sealed under its limit.
      ...(oneCompany ? { oneCompany: true as const } : { checkerBackups: pathsCheckerBackups }),
      // R22 decision 28, as the closing's: the Haiku target's free count near the line (`pathsTokenCount`); none: the byte guard alone.
      tokenCount: pathsTokenCount, log: pathsLog,
      // Intent first, part 2: a result debate's answer so far also says what the path settles (path.outcome.result.v1 and its check).
      result: resultDebate
    });
    /** A path's saved nodes: its root, then each saved leg of its chains (scrutiny legs too), in plan order. */
    const pathNodesOf = (rootIndex: number): readonly AuthoredDebateNode[] => {
      const legs = [...(shapePlan?.legs ?? []), ...[...scrutinyLegs.values()].sort((left, right) => left.childIndex - right.childIndex)]
        .filter((leg) => leg.rootIndex === rootIndex);
      return [rootIndex, ...legs.map((leg) => leg.childIndex)].flatMap((position) => {
        const node = authoredNodes.get(position);
        return node === undefined ? [] : [node];
      });
    };
    /** The points' facts as the page reads them: each node's newest review, its trust word (code's rule), and nothing for none. */
    const pathPointFactsOf = async (nodes: readonly AuthoredDebateNode[]): Promise<Readonly<{
      words: ReadonlyMap<string, TrustWord>; outcomes: ReadonlyMap<string, string | null> }>> => {
      const words = new Map<string, TrustWord>();
      const outcomes = new Map<string, string | null>();
      if (nodes.length === 0) return Object.freeze({ words, outcomes });
      const rows = (await this.pool.query<{ node_id: string; relevant_as_of: Date; outcome: string | null; writer_maker: string | null; checker_maker: string | null }>(
        `SELECT node.node_id::text AS node_id, node.relevant_as_of, review.outcome, writer.maker AS writer_maker, checker.maker AS checker_maker
           FROM core.node AS node
           LEFT JOIN LATERAL (SELECT outcome, review_raw_artifact_ref FROM ledger.node_review
             WHERE node_id = node.node_id ORDER BY at_seq DESC LIMIT 1) AS review ON true
           LEFT JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = node.provenance_ref
           LEFT JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = review.review_raw_artifact_ref
          WHERE node.run_id = $1 AND node.node_id = ANY($2::uuid[])`, [run.runId, nodes.map((node) => node.nodeId)])).rows;
      const byId = new Map(nodes.map((node) => [node.nodeId.toLowerCase(), node] as const));
      const cited = webCitedExtractsOf(webPacks, nodes);
      const liveness = new LivenessRepository(this.pool);
      for (const row of rows) {
        const node = byId.get(row.node_id.toLowerCase());
        if (node === undefined) continue;
        outcomes.set(node.nodeId, row.outcome);
        const staleness = await liveness.readSubjectStaleness({ runId: run.runId, subjectKind: "NODE", subjectRef: row.node_id,
          relevantAsOf: row.relevant_as_of });
        const placed = trustOfPoint(trustRulePointOf({ wayOfKnowing: node.wayOfKnowing, outcome: row.outcome, staleness: staleness.state,
          writerMaker: row.writer_maker, checkerMaker: row.checker_maker }, node.wayOfKnowing === "LOOKED_UP" && cited.has(node.nodeId)),
          { free: pathsFree, fell: false, oneCompany });
        if (placed.trust !== null) words.set(node.nodeId, placed.trust);
      }
      return Object.freeze({ words, outcomes });
    };
    /** The path as its answer so far reads it: its menu text, its root, its points (each right after the one it argues), its pages. */
    const pathJobPathOf = async (path: PathsRunPath, rootIndex: number): Promise<PathOutcomesPath> => {
      const root = rootIndex < 0 ? null : await savedNodes[rootIndex]!.promise;
      const nodes = root === null ? [] : pathNodesOf(rootIndex);
      const facts = await pathPointFactsOf(nodes.slice(1));
      const legs = [...(shapePlan?.legs ?? []), ...[...scrutinyLegs.values()].sort((left, right) => left.childIndex - right.childIndex)]
        .filter((leg) => leg.rootIndex === rootIndex);
      const points: PathPoint[] = [];
      const visit = (parentIndex: number): void => {
        for (const leg of legs) {
          if (leg.parentIndex !== parentIndex) continue;
          const node = authoredNodes.get(leg.childIndex);
          if (node === undefined) continue;
          points.push(Object.freeze({ id: node.nodeId, text: withoutStoryNodeIds(node.statement),
            onId: parentIndex === rootIndex ? null : authoredNodes.get(parentIndex)?.nodeId ?? null,
            side: leg.polarity === "support" ? "for" as const : "against" as const,
            trust: facts.words.get(node.nodeId) ?? null, disputed: facts.outcomes.get(node.nodeId) === "dispute" }));
          visit(leg.childIndex);
        }
      };
      if (root !== null) visit(rootIndex);
      const pointIds = new Set(points.map((point) => point.id));
      const sources: DossierSource[] = [...webCitedExtractsOf(webPacks, nodes.slice(1))].flatMap(([pointId, extract]) => pointIds.has(pointId)
        ? [Object.freeze({ pointId, site: extract.site, link: null, title: extract.title, quote: cutQuoteAtWordEdge(extract.quote), line: extract.note ?? null })]
        : []);
      return Object.freeze({
        pathId: path.pathId, pathNo: path.pathNo, title: path.title, question: path.question,
        statement: root === null ? path.question : withoutStoryNodeIds(root.statement),
        viewpoints: pathConsiderationsOf({ ...path, gapPoints: [] }), ownWords: path.ownWords, rootNodeId: root?.nodeId ?? null,
        points: Object.freeze(points), sources: Object.freeze(sources)
      });
    };
    /**
     * Each path's share of the debate's investigations, in the person's order. Task 54e (the owner's answer of 5 Nov, "One per path"):
     * on a paid path debate every path holds at least one, as its receipt priced (`pathRunInvestigationsOf`); Free keeps the cap.
     */
    const pathShares = pathsRunPaths === null ? []
      : pathInvestigationShares(pathRunInvestigationsOf(engine, pathsRunPaths.length), pathsRunPaths.length);
    const pathChains = pathsRunPaths === null || pathsSetStored === null ? null : runPathChains(pathsRunPaths.map((path) => path.pathId), (pathId) => {
      const rootIndex = pathRootIndexOf(pathId);
      const path = pathsRunPaths!.find((candidate) => candidate.pathId === pathId)!;
      return Object.freeze({
        checksOver: async () => {
          await pathChecksOver(pathId);
          if (arguingHasFailed()) throw new TypedDomainError(PATHS_ARGUING_ENDED, "The arguing ended in a failure: no path goes on");
        },
        stored: async () => (await settings.pathResults!.readPathOutcomes(run.runId)).get(pathId) ?? null,
        investigate: async () => {
          // No point is looked up by its own company: with no other company left, no investigation.
          if (noOtherCompany || rootIndex < 0) return;
          const root = await savedNodes[rootIndex]!.promise;
          if (root === null) return;
          // Every root is saved or dropped before any path's checks end: the debate's arguing makers, whichever path ends first.
          const roots = (await Promise.all(Array.from({ length: rootCount }, (_unused, index) => savedNodes[index]!.promise)))
            .filter((node): node is AuthoredDebateNode => node !== null);
          // Review of Task 54: the facts of this path's own nodes only (the brief's "restricted to its nodes"): other paths still
          // record their reviews while these lists are read one after another, so the run's whole lists can disagree.
          const ownNodeIds = new Set(pathNodesOf(rootIndex).map((node) => node.nodeId));
          const facts = engineNodeFactsOf({
            ...pathReviewFactsOf({
              reviewedNodeIds: await this.#judgements.readReviewedNodeIds(run.runId),
              disputedNodeIds: await this.#judgements.readDisputedNodeIds(run.runId),
              cannotAssessNodeIds: await this.#judgements.readCannotAssessNodeIds(run.runId)
            }, ownNodeIds),
            ownReplyEdgeIds
          });
          const { snapshot: pathSnapshot } = await this.#resolveOperatorResolvedSnapshot(run.runId, settings.scoringOperator);
          const share = pathShares[pathsRunPaths!.indexOf(path)]!;
          pathInvestigations.set(pathId, await investigatePointsIn(engine, facts, pathSnapshot, {
            rootIds: new Set([root.nodeId]), ownNodeIds,
            arguingMakers: new Set(roots.map((node) => node.maker)), share
          }));
        },
        pathOf: async () => {
          const jobPath = await pathJobPathOf(path, rootIndex);
          pathJobPaths.set(pathId, jobPath);
          return jobPath;
        },
        outcomeOf: async (jobPath: PathOutcomesPath) => {
          if (pathOutcomesBase === null) {
            throw new TypedDomainError("PATHS_FINAL_SEATS_UNRESOLVED", "A path's answer so far needs a writer and a checker of two makers");
          }
          // A resumed copy: what an earlier copy's calls for this path's answer got answered (their own subject) comes back from the
          // record, a backup writer's and a backup checker's too, so nothing is bought twice. Who an earlier copy already asked as a
          // backup and got answered comes first, in the order asked, whatever a newer release's price rows say; the members never
          // asked follow cheapest first (`askedFirstThenCheapest`), as the main answer's backups.
          const book = await readReplayBook(this.pool, run.runId, pathOutcomeSubjectOf(pathId));
          const gateway: ProviderGateway = book.pending === 0 && (book.redoCredits ?? 0) === 0 ? pathOutcomesBase.gateway
            // Task 30 (repairs of stage 1): the guard outermost, so a stop met while a recorded answer is read back is kept too.
            : pathsStops.guard(replayingGateway(book, pathOutcomesBase.gateway, () => keepAlive.assertMayCall(), structureReplay, waiveCalls));
          const backupsOf = (answered: readonly string[]): StoryCheckerBackups => Object.freeze({ ...pathsCheckerBackups,
            candidates: Object.freeze(askedFirstThenCheapest(pathsCheckerBackups.candidates, (candidate) => candidate.providerRef,
              (candidate) => pathsFinalMembers.find((member) => member.providerRef === candidate.providerRef)?.model, answered)
              .map((candidate) => Object.freeze({ ...candidate, provider: gateway }))) });
          const writerSite = pathOutcomeCallSiteKey("WRITER", jobPath.pathNo, 1);
          const firstWrittenBy = book.answeredBy((key) => key === writerSite);
          // An earlier copy's first write answered by a backup: this copy goes to it first, and its answer comes back from the record.
          const backupWroteEarlier = firstWrittenBy.find((ref) => ref !== pathOutcomesBase.seats.writer.providerRef);
          const checkerSite = pathOutcomeCallSiteKey("CHECKER", jobPath.pathNo, 1).slice(0, -1);
          const checkedBy = book.answeredBy((key) => key.startsWith(checkerSite) && firstCheckerKeyOfBackup(key) === null);
          const ownCheckers = pathsCheckersNow(checkedBy);
          return runPathOutcomeFor(pathOutcomesJobFor({ base: Object.freeze({ ...pathOutcomesBase, gateway,
            seats: pathsSeatsWith(ownCheckers) ?? pathOutcomesBase.seats,
            ...(backupWroteEarlier === undefined ? {} : { backupWroteEarlier }),
            // A one-company debate: a backup writer of the company (never the writer nor its checker), and its own list's next checkers.
            writerBackups: oneCompany ? Object.freeze({ ...backupsOf(firstWrittenBy), sameCompany: true as const }) : backupsOf(firstWrittenBy),
            checkerBackups: oneCompany ? pathsCheckersAfter(ownCheckers, gateway) : backupsOf(book.answeredBy((key) =>
              key.startsWith(PATH_OUTCOME_CALL_SITE_PREFIX) && firstCheckerKeyOfBackup(key) !== null)) }), path: jobPath }), pathId);
        },
        found: (foundPath: PathId, nodeId: string, trust: TrustWord) => { pathMarks.found(foundPath, nodeId, trust); },
        failed: async () => {
          const recorded = await pathsStops.store.recordPathOutcome({ runId: run.runId, pathId, outcome: PATH_OUTCOME_FAILED });
          if (recorded === "RUN_ERASED") throw new TypedDomainError("PRIVATE_CONTENT_ERASED", "Private content is no longer available");
          return recorded === "ALREADY" ? (await settings.pathResults!.readPathOutcomes(run.runId)).get(pathId) ?? PATH_OUTCOME_FAILED : PATH_OUTCOME_FAILED;
        },
        endsRun: (error: unknown) => endsThisCopy(error) || keepAliveStop(error) || isMonthPausedStop(error) || namedCodeDefect(error)
          || (error instanceof TypedDomainError && [PATHS_ARGUING_ENDED, CALL_LANE_STOPPED, "PRIVATE_CONTENT_ERASED"].includes(error.code)),
        log: pathsLog
      });
    });
    // Review of Task 54: a chain that ends this copy rejects, and the chains are awaited only after the arguing, so they are handled
    // from the start: never an unhandled rejection meanwhile (awaiting `pathChains` below still throws).
    void pathChains?.catch(() => undefined);
    if (chainsRun) {
      /**
       * Spec §2.3 (O6; Task 10 review carry, ruled) — NO AUTHOR OR REVIEW CALL STARTS ONCE THE ARGUING HAS STOPPED, not
       * even one already waiting in the lane: the lane asks this guard at the moment it would start a call, and holds a
       * refused one back (CALL_LANE_HELD_BACK: never sent; its chain ends as a stopped chain ends). Panel calls always
       * start — the panel of a node whose author call was sent finishes that paid step. A spend refusal is known to the
       * guard from the moment it leaves the lane, before its slot frees (`laneCallFailed`): with the cheaper-model
       * setting off (B9) every such refusal stops the arguing once its chain hears it, so nothing waiting behind it
       * slips out first; with the setting on, a refusal may instead move to a cheaper maker, so only the recorded stop
       * counts. Only here: today's serial engine (one call at a time) never has a guard.
       *
       * Ruling R30 (Task 12 fix round 1) — A KEEP-ALIVE REFUSAL ENDS THE ARGUING WHICHEVER CALL MET IT. The keep-alive
       * sits below the lane, so every refusal it makes passes this hook — a panel member's too, which the panel would
       * otherwise take as one failed member while other nodes' author calls land, run their panels and save, with
       * another copy maybe running the same debate (L4-F9). So, whatever the cheaper-model setting: the body is failed
       * (nothing more is saved), the lane stopped (nothing more is sent) and the arguing ends at once (`keepAliveStopped`).
       */
      let spendRefusalSeen = false;
      const spendRefusalsCount = settings.bodyCostFallback !== true;
      laneCallFailed = (error) => {
        if (keepAliveStop(error)) {
          bodyFailed = true;
          callLane?.stop();
          keepAliveStopped.resolve(error);
          return;
        }
        if (spendRefusalsCount && expansionPhaseStop(error) !== null) spendRefusalSeen = true;
      };
      callLane?.guardStarts((ticket: CallTicket) =>
        (ticket.priority !== "AUTHOR" && ticket.priority !== "REVIEW") || !(spendRefusalSeen || arguingStopped()));
      try {
        await argueTogether();
      } catch (error) {
        // V4 start step, Task 54: the arguing failed, so no path's chain goes on to its calls, and none is left to reject unhandled.
        pathsArguingFailed = true;
        pathChains?.catch(() => undefined);
        throw error;
      } finally {
        // The answer's own calls follow: they are never held back.
        callLane?.guardStarts(null);
        laneCallFailed = null;
        // V4 start step, Task 53: the arguing is over, whatever ended it: nothing a path waits on is still to come.
        for (const saved of authoredNodes.values()) reviewOverOf(saved.nodeId).resolve();
      }
      // V4 start step, Task 53 (item wait-d1): every path's CHECKING and every point's marks are written before the answer. Task 54:
      // and every path's chain has ended (its answer so far stored, its FOUND marks sent).
      if (pathsRunPaths !== null) {
        await Promise.all(pathsRunPaths.map((path) => pathArguingOver(path.pathId)));
        pathOutcomes = pathChains === null ? null : await pathChains;
        await pathMarks.settled();
      }
      // V4 start step, Task 53b: on a path debate the paths saved and recorded side by side, so what their saves and reviews kept came
      // in the order the paths happened to move. Each list is put back in plan order (by its node's position; a stable sort, so one
      // node's entries keep theirs), so the answer reads the same whichever path ended first.
      if (pathPartOf !== null) {
        const positionOfNode = new Map([...authoredNodes].map(([position, node]) => [node.nodeId, position] as const));
        const at = (nodeId: string | null): number => nodeId === null ? -1 : positionOfNode.get(nodeId) ?? -1;
        panelDegradations.sort((left, right) => at(left.subjectRef) - at(right.subjectRef));
        closeCallExtensions.sort((left, right) => at(left.nodeId) - at(right.nodeId));
        wayOfKnowingDowngrades.sort((left, right) => at(left.subjectRef) - at(right.subjectRef));
        hiddenReviewRecords.sort((left, right) => at(left.nodeId) - at(right.nodeId));
        unassessedReviewRecords.sort((left, right) => at(left.nodeId) - at(right.nodeId));
        // A halted leg has no node: by the node it answers, then its own call site (one per plan leg).
        haltedExpansionRecords.sort((left, right) => at(left.parentNodeId) - at(right.parentNodeId)
          || (left.callSiteKey < right.callSiteKey ? -1 : left.callSiteKey > right.callSiteKey ? 1 : 0));
      }
    } else {
      let activeExpansionRound = expansionPlan[0]?.round ?? null;
      for (const [legIndex, leg] of expansionPlan.entries()) {
        // C1: an earlier leg, or a review between rounds, reached a spend bound.
        // Expansion stops here and, since Task M2, the run carries what it has
        // on to its answer; the stop rides that answer as its envelope record.
        if (runBodyBudgetStop !== null) break;
        // Fix (d): too few members left to argue ends the expansion as it ends the roots.
        if (tooFewLeftToArgue()) break;
        if (activeExpansionRound !== null && leg.round !== activeExpansionRound) {
          await reviewPendingAuthoredNodes();
          activeExpansionRound = leg.round;
          // RE-REVIEW I5: the review above can itself reach the bound, and the
          // loop-top check has already run for this iteration. Without this the
          // leg below would be authored — one more billed call — after the run
          // was told it cannot pay.
          if (runBodyBudgetStop !== null) break;
          if (tooFewLeftToArgue()) break;
        }
        const skipped = haltedIndices.has(leg.parentIndex) || haltedIndices.has(leg.childIndex)
          || frozenIndices.has(leg.parentIndex) || frozenIndices.has(leg.childIndex)
          || droppedSubtreeIndices.has(leg.parentIndex) || droppedSubtreeIndices.has(leg.childIndex);
        if (!skipped) {
        const parent = authoredNodes.get(leg.parentIndex);
        if (parent === undefined) {
          throw new TypedDomainError("DEBATE_EXPANSION_PARENT_MISSING", `Node index ${leg.parentIndex}`);
        }
        const role = leg.polarity === "support" ? "defender" : "critic";
        const plannedSubtreeIndices = subtreeIndices(leg.childIndex);
        let authored: Awaited<ReturnType<typeof authorPosition>>;
        try {
        authored = await authorPosition({
          authorIndex: leg.authorIndex,
          // A15 (R5): the legs come from the SUPPORT_ATTACK seats, rotating as
          // today — `(rootIndex + round) % seatCount`, which on the legacy book
          // (one seat per debater) is exactly `leg.authorIndex`.
          seat: seatBook.supportAttack[(leg.rootIndex + leg.round) % seatBook.supportAttack.length]!,
          // DL4-F4, the leg that carried the injection: `parent.statement` is the
          // PREVIOUS model's output. It is material, it gets its own fenced
          // field, and the directive it used to be glued to is code's.
          leg: {
            kind: leg.polarity === "support" ? "support" : "attack",
            positionUnderDebate: parent.statement
          },
          callSiteKey: `JUDGE:${role}:root${leg.rootIndex}:r${leg.round}:p${leg.parentIndex}`,
          role,
          parentNodeId: parent.nodeId,
          childKind: leg.polarity === "support" ? "support" : "defeater",
          siblingOrdinal: leg.polarity === "support" ? 1 : 2,
          plannedLegCount: plannedSubtreeIndices.length,
          explorationDecision: leg.polarity === "support" ? "deepen" : "challenge",
          edges: [{ targetNodeId: parent.nodeId, targetStatement: parent.statement, polarity: leg.polarity }]
        }, leg.childIndex);
        } catch (error) {
          // C1: a spend refusal is not an expansion failure, and nothing is
          // recorded as halted: no transport failed. The refusal may have come on
          // the leg's own author call (money and the attempt ceiling refuse before
          // sending) or on its panel, after the author call was made and billed
          // (a usage stop always comes after its call). Either way no node is
          // minted for the leg, and the branch simply stops being expanded.
          const stop = expansionPhaseStop(error);
          if (stop === null) throw error;
          runBodyBudgetStop = stop;
          break;
        }
        // A saved leg is already in `authoredNodes`, at its plan position (`leg.childIndex`).
        if (authored.kind === "HALTED") {
          const indices = plannedSubtreeIndices;
          indices.forEach((index) => haltedIndices.add(index));
          haltedExpansionRecords.push({ ...authored.record, plannedLegCount: indices.length });
        }
        }
        // J15(a): every root has now finished this round, so the boundary is real.
        const completedRound = globalRoundCompletions.get(legIndex);
        if (completedRound !== undefined) {
          await reviewPendingAuthoredNodes();
          stoppedByAdaptiveRule = await closeGlobalRound(completedRound, legIndex);
          if (stoppedByAdaptiveRule) break;
        }
      }
      await reviewPendingAuthoredNodes();
      for (const [exchangeIndex, exchange] of crossExchangePlan.entries()) {
        // C1: same rule as the expansion loop above.
        if (runBodyBudgetStop !== null) break;
        // Fix (d): too few members left ends the exchanges; a dropped root neither defends nor is attacked.
        if (tooFewLeftToArgue()) break;
        if (satOutDuringRun.has(exchange.authorRootIndex) || satOutDuringRun.has(exchange.targetRootIndex)) continue;
        const authorRoot = authoredNodes.get(exchange.authorRootIndex);
        const targetRoot = authoredNodes.get(exchange.targetRootIndex);
        if (authorRoot === undefined || targetRoot === undefined) {
          throw new TypedDomainError("DEBATE_ROOT_MISSING", "A cross-root exchange requires both authored roots");
        }
        let authored: Awaited<ReturnType<typeof authorPosition>>;
        try {
        authored = await authorPosition({
          authorIndex: exchange.authorIndex,
          seat: crossExchangeSeatFor(exchange),
          leg: {
            kind: "cross-root",
            ownPosition: authorRoot.statement,
            otherMakersPosition: targetRoot.statement
          },
          callSiteKey: `JUDGE:cross-root:${exchange.authorRootIndex}->${exchange.targetRootIndex}`,
          role: "cross-root response",
          parentNodeId: authorRoot.nodeId,
          childKind: "support",
          // Root expansion occupies ordinals 1/2. Preserve M=2's historical
          // ordinal 3 while allocating one deterministic slot per other root.
          siblingOrdinal: 3 + (exchange.targetRootIndex < exchange.authorRootIndex
            ? exchange.targetRootIndex
            : exchange.targetRootIndex - 1),
          plannedLegCount: 1,
          explorationDecision: "challenge",
          edges: [
            { targetNodeId: authorRoot.nodeId, targetStatement: authorRoot.statement, polarity: "support" },
            { targetNodeId: targetRoot.nodeId, targetStatement: targetRoot.statement, polarity: "attack" }
          ]
        }, effectiveMakerCount + expansionPlan.length + exchangeIndex);
        } catch (error) {
          const stop = expansionPhaseStop(error);
          if (stop === null) throw error;
          runBodyBudgetStop = stop;
          break;
        }
        // A saved exchange is already in `authoredNodes`, at its plan position (after every expansion leg's).
        if (authored.kind === "HALTED") haltedExpansionRecords.push(authored.record);
        else noteOwnReplyEdges(authored.value);
      }
      await reviewPendingAuthoredNodes();
    }
    // Debate shape: the arguing is over — a scrutiny it never reached chose nothing (first settle wins).
    scrutinyChosen.resolve([]);
    // An error of ours skipped every turn of a step that ended, and its skips never covered it (own-error-skip.ts): nothing of that
    // step is left to go on with, so the debate ends on the first of those errors, as it always did. Never when a spend stop or too
    // few members ended the arguing: the turns left unasked are theirs.
    const ownErrorStop = runBodyBudgetStop !== null || tooFewLeftToArgue() ? null : ownErrorSkips.stopWhenEveryTurnSkipped();
    if (ownErrorStop !== null) throw ownErrorStop.error;
    // Root 0's chain ran its panel or failed, and a failure was thrown just above.
    const selection = rootZeroPanel.selection;
    if (selection === null) {
      throw new TypedDomainError("MAKER_POSITION_UNAVAILABLE", "The primary maker position's panel did not finish");
    }

    const authoredNodeList = [...authoredNodes.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, authored]) => authored);
    /**
     * W4-1: the extract each looked-up node cites, by node id (after the locator check, only this debate's): the comparing
     * judges, the answer writer and the storyteller read it with the point (item 7). Empty without packs: today's bytes.
     */
    const webCited = webCitedExtractsOf(webPacks, authoredNodeList);
    const authoredMakerPositions = Array.from({ length: rootCount }, (_, index) => authoredNodes.get(index))
      .filter((candidate): candidate is AuthoredDebateNode => candidate !== undefined);
    // Reclaim resume: a node of this run that THIS copy did not save (a copy that lost the run, still writing) is set
    // aside before the graph is scored, so the answer is built on this copy's tree alone; a map position such a copy
    // pointed at its own root is moved to this copy's root.
    if (await this.#graph.retireNodes(run.runId, authoredNodeList.map((node) => node.nodeId), retireClaim()) > 0) {
      for (let rootIndex = 0; rootIndex < rootCount; rootIndex += 1) {
        const root = authoredNodes.get(rootIndex);
        if (root !== undefined) await writeMapPosition(rootIndex, root);
      }
    }
    const { materialised, snapshot: operatorResolvedSnapshot } =
      await this.#resolveOperatorResolvedSnapshot(run.runId, settings.scoringOperator);
    let snapshot: EvaluationSnapshot = operatorResolvedSnapshot;
    const monoMakerConditionMarks = oneCompany || effectiveMakerCount === 1
      ? ["SINGLE-LINEAGE", "CRITIQUE-UNAVAILABLE"] as const
      : [] as const;
    /**
     * The two records a genuine mono-maker run mints, built for the root the
     * decision below serves. Their reason is `MONO_MAKER_RUN` — one maker was
     * CONFIGURED — and they are consumed on the M = 1 footing only; a
     * multi-maker run cut short by a spend bound gets its own `SINGLE-LINEAGE`
     * record whose reason names the stop (round 4, R-B).
     */
    const monoMakerRecords = (monoServedRoot: AuthoredDebateNode): readonly ConditionMarkRecord[] => Object.freeze([
          Object.freeze({
            mark: "SINGLE-LINEAGE",
            scope: "answer",
            subjectRef: monoServedRoot.nodeId,
            reason: ONE_COMPANY_REASON,
            liftPath: "RUN_DIFFERENT_MAKER_CRITIQUE",
            servedRootRule: null,
            affectedNodeIds: Object.freeze([monoServedRoot.nodeId])
          }),
          Object.freeze({
            mark: "CRITIQUE-UNAVAILABLE",
            scope: "answer",
            subjectRef: monoServedRoot.nodeId,
            reason: [
              ...(absentAtClaim.length === 0 ? [] : [
                `CLAIM_PANEL_REVISED:${absentAtClaim.map(({ member, failureCode }) => `${member.provider_ref}=${failureCode}`).join(",")}`
              ]),
              // A path debate run on one company's AIs is argued to its depth: what it lacks is only another company's check.
              oneCompany ? ONE_COMPANY_REASON : `MONO_LINEAGE_DEPTH_NOT_EXPANDED:requested_depth=${expansionDepth}`
            ].join("|"),
            liftPath: "RUN_DIFFERENT_MAKER_CRITIQUE",
            servedRootRule: null,
            affectedNodeIds: Object.freeze([monoServedRoot.nodeId])
          })
    ] satisfies readonly ConditionMarkRecord[]);
    const propagationStartedAt = new Date();
    /**
     * ROUND 4 (V-28, R-A / R-B): projection, propagation, served-root selection
     * and the maker-position disclosure are ONE decision, taken here and read
     * again at the fact bundle. The reviewed set is read from the ledger only
     * when a review could have run; what it MEANS for the projection — the
     * footing — is the decision's, not this site's. A spend-stopped run is
     * projected on the single-maker footing (R-A): the review guard above
     * bought no review for the roots that exist, and none can be bought now.
     */
    /**
     * Run resilience (spec 2026-10-12, fix (d); ruling R-b): the claim-eligible members that sat out during the
     * arguing, as the answer discloses them (`RUN_PANEL_REVISED:<ref>=PROVIDER_BUSY|PROVIDER_GATE_UNAVAILABLE`,
     * merged into the CRITIQUE-UNAVAILABLE record below); null on every other run.
     */
    const panelRevisedDuringRun = runPanelRevisedReason(sitOut, configuredMakers.map((maker) => maker.providerRef));
    /**
     * A10's PointInvestigationRecord is nested (`investigator`, `standings`); this is the one mapping. A row that never
     * reached a reply (UNAVAILABLE, a money stop included) names the planned member's model id, as B5 does for a failed
     * judge (`panelModelIds`, the run's discovered panel, apps/runner/src/index.ts:5824 (at 1bc8f549b)). The repository
     * answers INSERTED / ALREADY_PRESENT / RUN_ERASED. A RUN_ERASED is deliberately ignored here (pre-flight PF-R2a8.7).
     * An ALREADY_PRESENT (another write stored this point first; open question 8) hands back the STORED row, read back,
     * which stands in for this copy's own in every later reading (A10's write-once rule, as the map's stored result
     * does in `resolveShapeMap`); never this copy's fresh outcome.
     */
    const recordPointInvestigationRow = async (row: PointInvestigationRow): Promise<PointInvestigationRow | undefined> => {
      const outcome = await this.#pointInvestigations.recordPointInvestigation({
        runId: run.runId, nodeId: row.nodeId, investigationOrder: row.investigationOrder, result: row.result,
        basis: row.basis,
        investigator: row.maker === null || row.providerRef === null ? null : Object.freeze({
          maker: row.maker, providerRef: row.providerRef,
          modelId: row.modelId ?? panelModelIds.get(row.providerRef) ?? row.providerRef
        }),
        rawArtifactRef: row.rawArtifactRef,
        standings: row.standingsMoved === null || row.leaderWithoutRootNodeId === null || row.leaderWithRootNodeId === null
          ? null
          : Object.freeze({ leaderWithoutRootNodeId: row.leaderWithoutRootNodeId,
            leaderWithRootNodeId: row.leaderWithRootNodeId, moved: row.standingsMoved }),
        content: row.content
      });
      if (outcome !== "ALREADY_PRESENT") return undefined;
      const stored = (await this.#pointInvestigations.readPointInvestigationsForRun(run.runId))
        .find((entry) => entry.nodeId.toLowerCase() === row.nodeId.toLowerCase());
      // The stored row, under this copy's spelling of the node id (the ledger hands ids back lower-case).
      // Unreachable today: a reclaim sets earlier copies' nodes aside, so a second record for one (run, node) cannot arise.
      return stored === undefined ? undefined : Object.freeze({ ...pointInvestigationRowOfStored(stored), nodeId: row.nodeId });
    };
    /**
     * Engine 2 (spec §4.2b, E13; INTERFACE §8): the debate's investigations of "cannot assess" points, after every review and
     * before the final propagation, over every node this copy saved (the roots left out), the cap whole (`investigatePointsIn`).
     */
    const investigateCannotAssessPoints = (
      engineSettings: EngineSettings,
      facts: ReadonlyMap<string, EngineNodeFacts>,
      materialisedSnapshot: EvaluationSnapshot
    ) => investigatePointsIn(engineSettings, facts, materialisedSnapshot, {
      rootIds: new Set(authoredMakerPositions.map((root) => root.nodeId)),
      ownNodeIds: new Set(authoredNodeList.map((node) => node.nodeId)),
      arguingMakers: new Set(authoredMakerPositions.map((root) => root.maker))
    });
    /** A14: the investigations' facts and rows, kept for the record after the serve decision (null: none ran). */
    let engineInvestigation: Readonly<{
      statuses: ReadonlyMap<string, EngineReviewStatus>;
      facts: ReadonlyMap<string, EngineNodeFacts>;
      rows: readonly PointInvestigationRow[];
    }> | null = null;
    if (!noOtherCompany) {
      const investigationFacts = engineNodeFactsOf({
        reviewedNodeIds: await this.#judgements.readReviewedNodeIds(run.runId),
        disputedNodeIds: await this.#judgements.readDisputedNodeIds(run.runId),
        cannotAssessNodeIds: await this.#judgements.readCannotAssessNodeIds(run.runId),
        ownReplyEdgeIds
      });
      if (pathsRunPaths === null) {
        engineInvestigation = await investigateCannotAssessPoints(engine, investigationFacts, snapshot);
      } else {
        // V4 start step, Task 54: a path debate's points were investigated by their paths' chains (each once, each path its share);
        // this step reads what they found and makes no call: their rows in the person's path order, numbered on, each settled fact.
        const facts = new Map(investigationFacts);
        const rows: PointInvestigationRow[] = [];
        for (const path of pathsRunPaths) {
          const found = pathInvestigations.get(path.pathId);
          if (found === undefined) continue;
          for (const row of found.rows) {
            const fact = found.facts.get(row.nodeId);
            if (fact !== undefined) facts.set(row.nodeId, fact);
            rows.push(Object.freeze({ ...row, investigationOrder: rows.length + 1 }));
          }
        }
        engineInvestigation = Object.freeze({ statuses: engineInvestigatedStatuses(rows), facts, rows: Object.freeze(rows) });
      }
      for (const [nodeId, status] of engineInvestigation.statuses) engineInvestigated.set(nodeId, status);
    }
    /**
     * Engine 2 (spec §4.2a; INTERFACE §7.2): the link rules on the graph the answer is served from: the decision below
     * reads this link-weighted graph and its seed.
     */
    const engineServeLinked = await engineLinkedGraphNow(snapshot,
      pointsReviewed ? await this.#judgements.readReviewedNodeIds(run.runId) : []);
    const serveDecisionInput = Object.freeze({
      // It counts the servable roots: the shape's P (always at least two, never the mono-maker footing) or today's M. V4 start step,
      // Task 53: a path debate may argue one path, cross-reviewed by its makers: its footing is its makers', never the mono-maker one.
      // A one-company debate's points stand on the one-maker footing (every point counted), so one whose review could not be had is
      // never hidden for it.
      effectiveMakerCount: pathsRunPaths === null ? rootCount : oneCompany ? 1 : effectiveMakerCount,
      runBodyBudgetStop,
      authoredMakerPositions,
      snapshot: engineServeLinked.snapshot,
      materialisedNodeIds: materialised.nodes.map((node) => node.nodeId),
      reviewedNodeIds: engineServeLinked.reviewedNodeIds,
      unjudgedReviewNodeIds: [
        ...hiddenReviewRecords.map(({ nodeId }) => nodeId),
        ...unassessedReviewRecords.map(({ nodeId }) => nodeId)
      ],
      monoMakerConditionMarks,
      monoMakerRecords,
      // Fix (d): the arguing that ended because too few members were left is not money, and says why.
      ...(tooFewLeftToArgue() ? { membersSatOut: panelRevisedDuringRun } : {}),
      // V4 start step, Task 53: a path debate's one served root (one path) is no lost lineage.
      ...(pathsRunPaths === null ? {} : { pathsRun: true })
    });
    /**
     * Engine 2 (spec 2026-10-15 §4.3-§4.4, §4.7; R2b) — THE COMPARING JUDGES, after the arguing, the reviews, the
     * investigations and the final propagation, before the label and the answer writer. They read the honest final
     * strengths of this same decision (taken once by strength: pure, no call); the decision below is then taken again
     * with their verdict, from the same inputs, so the projection and the propagation are identical and only the served
     * root and its disclosure follow the judges. Nothing here fails the debate but a code defect or a stop that ends this
     * copy (`runComparingJudges`). A path debate: null, and the decision is taken once.
     */
    // V4 start step, Task 53 (spec 2026-11-03 §4.3): a path debate's paths are not rivals, so no comparing judge picks one of them.
    const comparingJudges = pathsRunPaths !== null ? null : await (async () => {
      const strengthDecision = decideMakerPositionServe(serveDecisionInput);
      const strengthOf = new Map(strengthDecision.propagation.strengths.map((row) => [row.nodeId, row.strength] as const));
      const servable = new Set(strengthDecision.servableMakerPositions.map((root) => root.nodeId));
      // The judges read the link-weighted serve graph and its facts (`engineServeLinked`): with an empty facts map a
      // cross-reply could be filed as a support of its own answer (pre-flight PF-R2a7.6, PF-R2b3.7).
      // The texts: the graph this decision served from is in memory (A12's `engineMaterialGraphOf`, over A8's
      // link-weighted snapshot and facts). Only the review reasons are read (A12's `readEngineReviews`, inside the
      // disclosure content lease this run body holds, plan deviation 18). The investigations are THIS copy's own
      // outcomes, from memory: A14 writes their rows only after the serve decision below (Ruling PF-R2a8.10), and these
      // are the outcomes this propagation used (pre-flight PF-R2b3.6).
      const graph = engineMaterialGraphOf({
        question: run.questionLine,
        rootCount,
        authored: authoredNodes,
        mapWords: Array.from({ length: rootCount }, (_unused, rootIndex) => shapePositions?.[rootIndex]?.statement ?? null),
        snapshot: engineServeLinked.snapshot,
        facts: engineServeLinked.facts,
        honestFinalStrength: strengthOf
      });
      const source = engineSourceWithMap(engineMaterialSourceOf(graph,
        await readEngineReviews(this.pool, run.runId, graph.points.map((point) => point.nodeId)),
        engineMaterialInvestigationsOf(engineInvestigation?.rows ?? [])), engineMapFactsNow());
      // Only servable answers are compared (letters stay fixed); every point is ordered by THIS pass's honest final
      // strength (the propagation receipt is recorded after the label); a point that did not propagate (hidden, no base,
      // or abstained) goes last, and only a point that should have propagated and has no strength is a code defect
      // (controller carry 7, B5 fix 1; pre-flight PF-R2b3.19). R4 (R4
      // pre-flight consistency; Ruling PF-R43.1): the servable source keeps its name, so R4's final writers' bundle reads
      // the very source the judges read (returned below as `materialSource`).
      const servableSource = comparingJudgesSourceOf({
        // W4-1 (item 7): a case or point that cites one of this debate's extracts carries it; none, the same source.
        source: engineSourceWithCitedExtracts(source, webCited),
        servableRootIds: servable,
        honestFinalStrength: strengthOf,
        propagatableNodeIds: new Set(strengthDecision.standing.snapshot.nodes
          .filter((node) => node.baseStrength !== null && node.abstained !== true).map((node) => node.nodeId)),
        standingNodeIds: new Set(strengthDecision.standing.snapshot.nodes.map((node) => node.nodeId)),
        hiddenNodeIds: new Set(strengthDecision.standing.hiddenNodeIds)
      });
      const material = engineMaterialOf(servableSource);
      const judgeLength = lengthGuideOf("comparing_judge").length;
      if (judgeLength === undefined) {
        // Unreachable: a receipt with `engine` and no `length` is refused when it is parsed (INTERFACE §1.5).
        throw new TypedDomainError("ENGINE_REQUIRES_LENGTH_POLICY", "Engine 2's judges read their words from the length row");
      }
      // The judges' calls carry the run's one engine seal (`engineSeal`, read at the claim): R1d's boot refuses a runner
      // whose register seal differs from `engineContractHash()`.
      const judgeBound = guidedCallBound(settings.judgeBound, "comparing_judge", lengthGuidance);
      const planKey = comparingJudgeCallSiteKey(1);
      const judgeSeats = seatBook.judge.filter((seat) => !seatSitsOut(seat)).flatMap((seat) => {
        const member = seatCaller.plan(seat, planKey);
        if (member === null) return [];
        // Owner ruling 2026-10-29 ("prefer neutral judges"): the seat's other member, up and not sitting out, which judges
        // in the planned member's place only when its maker argued no answer and the planned member's did
        // (`pickComparingJudges`). Same seat, so its thinking level, gateway, lane and money checks are the seat's own.
        const other = seatCaller.plan(seat, planKey, { eligible: (candidate) => candidate.pinnedAs !== member.pinnedAs });
        const alternate = other === null || other.maker === member.maker || (sitOut !== null && sitOut.sitsOut(other.providerRef))
          ? null : other;
        return [Object.freeze({ seat, member, alternate })];
      });
      const runSeatOf = new Map(judgeSeats.flatMap(({ seat, member, alternate }) => [[member.providerRef, seat] as const,
        ...(alternate === null ? [] : [[alternate.providerRef, seat] as const])]));
      const modelIdOf = (member: Readonly<{ providerRef: string; candidate: SeatCandidate | null }>): string =>
        member.candidate?.modelId ?? panelModelIds.get(member.providerRef) ?? member.providerRef;
      const verdictVotes = new VerdictVoteRepository(this.pool);
      // A10's StoredVerdictVote is nested (`judge`, `choice`); this mapping is the one place that reads it.
      const recordedVoteOf = (row: StoredVerdictVote): RecordedComparingJudgeVote => Object.freeze({
        judgeSeat: row.judgeSeat, maker: row.judge.maker, providerRef: row.judge.providerRef, modelId: row.judge.modelId,
        rawArtifactRef: row.rawArtifactRef, chosenLetter: row.choice?.letter ?? null,
        conditional: row.choice?.conditional ?? null, sameAs: row.choice?.sameAs ?? [],
        questionKind: row.choice?.questionKind ?? null, reasons: row.choice?.reasons ?? null
      });
      const readRecordedVotes = async (): Promise<readonly RecordedComparingJudgeVote[]> =>
        (await verdictVotes.readVerdictVotesForRun(run.runId)).map(recordedVoteOf);
      const judged = await runComparingJudges({
        engine,
        material,
        arguedByMaker: new Map(authoredMakerPositions.map((root) => [root.nodeId, root.maker] as const)),
        honestFinalStrength: new Map([...strengthOf].filter(([nodeId]) => servable.has(nodeId))),
        candidates: judgeSeats.map(({ member, alternate }) => Object.freeze({
          maker: member.maker, providerRef: member.providerRef, modelId: modelIdOf(member),
          ...(alternate === null ? {} : { alternate: Object.freeze({
            maker: alternate.maker, providerRef: alternate.providerRef, modelId: modelIdOf(alternate)
          }) })
        })),
        rotationOffset: seatRotationOffset({ runId: run.runId, role: "JUDGE", callSiteKey: planKey }),
        moneyStopped: runBodyBudgetStop !== null,
        recorded: await readRecordedVotes(),
        // Controller ruling R2b-B5.1: read again after the judges answered, so every fresh row's counted is the final tally's.
        readRecorded: readRecordedVotes,
        ask: async (judge) => {
          const judgeKey = comparingJudgeCallSiteKey(judge.seat);
          try {
            const runSeat = runSeatOf.get(judge.providerRef);
            if (runSeat === undefined) throw new TypedDomainError("COMPARING_JUDGE_SEAT_UNRESOLVED", judge.providerRef);
            // A stand-in member answers only for the same maker, so the maker rules (never two judges of one maker; a
            // vote for its own maker's answer ignored) hold for whoever answers.
            const sameMaker = (member: SeatIdentity): boolean => member.maker === judge.maker;
            const answered = await seatCaller.callSeat({
              seat: runSeat,
              callSiteKey: comparingJudgeCallSiteKey(judge.seat),
              eligible: sameMaker,
              fair: sameMaker,
              // The member's own gateway (lane-wrapped, sit-out aware), never the member's arguing judge: the judges'
              // calls never move to a cheaper maker the way an arguing call may (ruling PF-R2b1.1: B1 admits
              // comparing-judges.ts in s10-carrier-erasure-red's provider-call list for exactly this call shape). A
              // JUDGE call on the served lane: the arguing's (BODY) money and attempt ceiling, as the investigator's.
              call: (member, callSiteKey) => askComparingJudge(member.provider, {
                runId: run.runId,
                subjectItemId: claimed.workItemId,
                callSiteKey,
                argumentLanguageName: run.argumentLanguageName,
                ...shapeLanguageInput,
                material,
                seat: judge.seat,
                length: judgeLength,
                providerRef: member.providerRef,
                contractHash: engineSeal,
                bound: judgeBound
              })
            });
            return Object.freeze({
              reply: answered.value.reply, rawArtifactRef: answered.value.rawArtifactRef,
              maker: answered.member.maker, providerRef: answered.member.providerRef, modelId: answered.value.model
            });
          } catch (error) {
            // A failed judge is recorded as JUDGE_FAILED by the step; this line names it by code only, never its text.
            if (!endsThisCopy(error) && !comparingJudgeCodeDefect(error)) {
              logComparingJudge("JUDGE_FAILED", { runId: run.runId, callSiteKey: judgeKey, code: pointInvestigationFailureCode(error) });
            }
            throw error;
          }
        },
        // A10's VerdictVoteRecord is nested: a failed judge (no letter) records `choice: null` and JUDGE_FAILED. A seat
        // another write stored first (ALREADY_PRESENT; open question 8) hands back its STORED row, read back, which the
        // step then counts in place of this copy's vote (controller carry 6); one that cannot be read back is a code
        // defect. A RUN_ERASED is ignored, as A14's is. The counted column is a hint; readers recount through
        // deriveJudgesVerdict from the stored letters, groups and makers (controller ruling R2b-B5.1).
        record: async (vote) => {
          const choice = vote.chosenLetter === null || vote.chosenRootNodeId === null || vote.conditional === null
            || vote.questionKind === null || vote.reasons === null
            ? null
            : Object.freeze({ letter: vote.chosenLetter, rootNodeId: vote.chosenRootNodeId, conditional: vote.conditional,
              questionKind: vote.questionKind, sameAs: vote.sameAs, reasons: vote.reasons });
          const outcome = await verdictVotes.recordVerdictVote({
            runId: run.runId, judgeSeat: vote.judgeSeat,
            judge: Object.freeze({ maker: vote.maker, providerRef: vote.providerRef, modelId: vote.modelId }),
            rawArtifactRef: vote.rawArtifactRef, choice, counted: vote.counted, notCountedReason: vote.notCountedReason
          });
          return storedVoteOnConflict(outcome, vote.judgeSeat, readRecordedVotes);
        }
      });
      // R4 (R4 pre-flight consistency; Ruling PF-R43.1): R4's final writers read the judges' own servable source and this
      // pass's honest strengths (every node's, by node id; R4 Task 8 picks the servable roots' out of it). R2's readers of
      // `comparingJudges` (`.verdict`, `.records`, `.ballots`, `.verdictMaterial`) are unchanged.
      return Object.freeze({ ...judged, materialSource: servableSource, honestFinalStrength: strengthOf });
    })();
    const makerPositionServe = decideMakerPositionServe({
      ...serveDecisionInput,
      // Engine 2 (R2b): the comparing judges' verdict picks the served root; a path debate: the decision by strength.
      ...(comparingJudges === null ? {} : { judgesVerdict: comparingJudges.verdict })
    });
    /**
     * Engine 2 (spec §4.2b "Measured"; INTERFACE §8.6): the investigation rows, written now that the serve decision has
     * named the served graph. "Standings moved" is read on that graph (the operator-resolved snapshot projected on the
     * decision's own seed, BEFORE the link weights: projection and the link weights commute, A6's test) with every
     * outcome applied, over the servable roots only, so the record names the leader the served propagation names. The
     * rows as recorded (a row another write stored first stands in for this copy's own) then decide every later reading:
     * the investigation's facts, its statuses and `engineInvestigated`.
     */
    if (engineInvestigation !== null && engineInvestigation.rows.length > 0) {
      const investigation = engineInvestigation;
      const servedGraph = projectJudgedStanding(operatorResolvedSnapshot, makerPositionServe.judgedStandingSeed).snapshot;
      const servableRootIds = makerPositionServe.servableMakerPositions.map((root) => root.nodeId);
      const recordedRows = await recordPointInvestigationRows({
        rows: investigation.rows,
        facts: investigation.facts,
        standingsOf: (nodeId, finalFacts) => pointInvestigationStandings({
          snapshot: servedGraph, facts: finalFacts, engine, nodeId, servableRootIds
        }),
        record: recordPointInvestigationRow
      });
      const recordedFacts = engineFactsWithInvestigations(investigation.facts, recordedRows);
      const recordedStatuses = engineInvestigatedStatuses(recordedRows);
      engineInvestigation = Object.freeze({ statuses: recordedStatuses, facts: recordedFacts, rows: recordedRows });
      engineInvestigated.clear();
      for (const [nodeId, status] of recordedStatuses) engineInvestigated.set(nodeId, status);
    }
    // Task M3 (spec §14.4.5): what the arguing left for the owner's disclosure
    // row, taken HERE, where the body ends and the serve decision reads the same
    // stop. Nothing from the serve gate on reads the stop itself
    // (`tests/architecture/v28-serve-decision-wiring.test.ts`, pins 5 and 7).
    const serveDisclosureBody = serveDisclosureBodyFacts({ runBodyBudgetStop, decision: makerPositionServe });
    const standing = makerPositionServe.standing;
    snapshot = makerPositionServe.standing.snapshot;
    const classHNodeIds = new Set(standing.hiddenNodeIds);
    const classDNodeIds = new Set(standing.derivedStandingNodeIds);
    const propagation = makerPositionServe.propagation;
    const threshold = settings.hiddenNodeScoreThreshold;
    const lowScoreRows = threshold === undefined
      ? []
      : propagation.strengths.filter((row) => row.strength <= threshold.value);
    const servableMakerPositions = makerPositionServe.servableMakerPositions;
    const servedRootSelection = makerPositionServe.servedRootSelection;
    const servedRoot = makerPositionServe.servedRoot;
    /**
     * Debate shape (spec §3.3 steps 1, 6, 7) — THE SHAPE'S RECORDS ON THE ANSWER, each with its mark. Pre-flight PF-B47:
     * `ServeRepository.persist` refuses a record that names no node, so every one names a node: a map record the served
     * root (answer scope, `mapConditionRecords`), a close-call or scrutiny record the node it extended (node scope).
     * Reasons are codes only (`<MARK>:<STEP>`, `<CODE>:<count>`), never text a person reads. Nothing on today's run.
     */
    const scrutinyRecords: ConditionMarkRecord[] = [];
    for (const { position, nodeId } of await scrutinyChosen.promise) {
      // Spec §3.3 step 7: one SCRUTINY-EXTENDED record per scrutinised node, naming the exchanges it got (saved ones).
      const added = [...scrutinyLegs.values()].filter((leg) => leg.chain === position)
        .flatMap((leg) => authoredNodes.get(leg.childIndex)?.nodeId ?? []);
      if (added.length === 0) continue;
      scrutinyRecords.push(Object.freeze({
        mark: "SCRUTINY-EXTENDED" as const, scope: "node" as const, subjectRef: nodeId,
        reason: `SCRUTINY_EXTENDED:${String(added.length)}`, liftPath: null, servedRootRule: null,
        affectedNodeIds: Object.freeze([nodeId, ...added])
      }));
    }
    // Controller ruling T14-P: the count is the extras that reduced (`runNodePanel`'s `closeCallAdded`).
    const closeCallRecords: readonly ConditionMarkRecord[] = closeCallExtensions.map((entry) => Object.freeze({
      mark: "PANEL-CLOSE-CALL-EXTENDED" as const, scope: "node" as const, subjectRef: entry.nodeId,
      reason: `PANEL_CLOSE_CALL_EXTENDED:${String(entry.added)}`, liftPath: null, servedRootRule: null,
      affectedNodeIds: Object.freeze([entry.nodeId])
    }));
    const mapRecords = shapeMapResult === null ? [] : mapConditionRecords(shapeMapResult, run.runId, servedRoot.nodeId);
    const shapeRecords: readonly ConditionMarkRecord[] = Object.freeze([...mapRecords, ...closeCallRecords, ...scrutinyRecords]);
    // T11: the three-state label is derived HERE — from the propagated numbers
    // only, before composition and before any synthesis step, so the derivation
    // stays acyclic (confirm-item 3: the round-3 objection is a mark, never a
    // label input). The mark it may earn is attached to the served answer's
    // result below, once the terminal is known.
    const verdictLabelControls = settings.verdictLabelPolicy;
    if (verdictLabelControls === undefined) {
      // Unreachable from executeWorkItem: the claim-time gate above refuses
      // first. Kept as the typed defence for any future caller that reaches
      // selection by another path — the label is never derived from a value
      // this file chose.
      throw new TypedDomainError(
        "VERDICT_LABEL_CONTROLS_UNRESOLVED",
        "T11: the served answer's label reads gamma, the two cuts and the disagreement threshold from T16's sealed register rows; a deployment that never sealed them stops loudly rather than labelling on invented values (goal 39-40)"
      );
    }
    const servedRootJudgement = authoredMakerPositions.find((root) => root.nodeId === servedRoot.nodeId);
    if (servedRootJudgement === undefined) {
      // Unreachable by construction (the servable set is a subset of the
      // authored one). Typed rather than optional-chained, so a future
      // refactor cannot turn "no such node" into "no disagreement".
      throw new TypedDomainError("SERVED_ROOT_JUDGEMENT_UNRESOLVED", servedRoot.nodeId);
    }
    const servedRootDispersion = servedRootJudgement.panelDispersion;
    const verdictLabelBasis: VerdictLabelBasis = Object.freeze({
      winner: servedRootSelection.servedStrength,
      margin: servedRootSelection.margin,
      // The NAMED quantity: the recorded panel dispersion of the WINNING root's
      // reduced judgement (T3's `dispersion`), on T16's seeded scale. Fewer than
      // two parseable judgements is ABSENT with s04's own reason.
      disagreement: servedRootDispersion === null
        ? Object.freeze({ kind: "ABSENT" as const, reason: "FEWER_THAN_TWO_PARSEABLE_JUDGEMENTS" })
        : Object.freeze({ kind: "MEASURED" as const, value: servedRootDispersion }),
      controls: Object.freeze({
        gamma: verdictLabelControls.gamma,
        highCut: verdictLabelControls.highCut,
        lowCut: verdictLabelControls.lowCut,
        disagreementThreshold: verdictLabelControls.disagreementThreshold
      })
    });
    // V4 start step, Task 54 (spec §4.3): a path debate's label is code's, from its main answer's trust word, the weakest its paths'
    // words hold, in the person's path order (`mainAnswerTrustWordOf`); no judge and no ladder chose it. It rides the receipt below.
    // In a debate one company wrote, a path's word may be withheld, so it is asked whether its points were checked
    // (`oneCompanyMainTrustWordOf`), as the served answer asks (packages/serve branches.ts).
    const oneCompanyChecked: ReadonlySet<string> | null = !oneCompany || pathOutcomes === null || pathsRunPaths === null ? null
      : new Set((await this.#judgements.readReviewedNodeIds(run.runId)).map((nodeId) => nodeId.toLowerCase()));
    const pathsMainTrust = pathOutcomes === null || pathsRunPaths === null ? null
      : oneCompanyChecked !== null ? oneCompanyMainTrustWordOf(pathsRunPaths.map((path) => pathOutcomes!.get(path.pathId) ?? null),
        oneCompanyChecked.size > 0)
        : mainAnswerTrustWordOf(pathsRunPaths.map((path) => pathOutcomes!.get(path.pathId)?.trust ?? null));
    // Engine 2 (spec 2026-10-15 §4.4; R2b): a path debate's label is its paths' (above); every other debate's is the comparing
    // judges', rung 5. One of the two is always here: a path debate's chains always end with their outcomes, and every other
    // debate has its judges. Neither is a code defect, refused typed: no label is ever derived from T11's ladder here.
    if (pathOutcomes === null && comparingJudges === null) {
      throw new TypedDomainError("VERDICT_LABEL_BASIS_UNRESOLVED",
        "The answer's label comes from its paths' outcomes or from the comparing judges, and this debate has neither");
    }
    // A one-company debate's label is never "Clear answer" (PATHS_ONE_COMPANY), whatever its words.
    const verdictLabel = pathOutcomes !== null ? verdictDerivationOfPaths(pathsMainTrust, oneCompany)
      : verdictDerivationOfJudges(comparingJudges!.verdict);
    // J23: the citable set follows the DIGEST — same source, same membership,
    // so "every load-bearing claim traces to a digest node" is satisfiable by
    // construction rather than by the synthesizer guessing. Exactly one node is
    // load-bearing (DR-159 B2-A clause 1); the rest are citable evidence. At
    // the digest's spine rung (Task M4) a left-out point stays in this set but
    // is not in the digest, and the writer's one mapping point
    // (`composedNodeIdOf`) refuses a citation of it.
    const servedNodes = buildDigestFollowingServeNodes({
      authored: authoredNodeList,
      servedRootNodeId: servedRoot.nodeId
    });
    const replayHandle = `replay:${run.runId}:${servedRoot.nodeId}`;
    const propagationRunId = await this.#ledger.recordPropagation({
      runId: run.runId,
      inputHash: hash(snapshot),
      contractHash: settings.propagationContractHash,
      graphFingerprint: hash(propagation.graphFingerprintMaterial),
      arrowOrder: propagation.arrowOrder,
      clusterRecords: propagation.clusterRecords,
      operatorResolutions: propagation.operatorResolutions,
      transmissionReductions: propagation.transmissionReductions,
      liftRecords: propagation.liftRecords,
      // T10: the served-root decision and its MARGIN TO THE RUNNER-UP are
      // recorded on the propagation receipt — the same record that already
      // carries the judgement selection rule and the operator supplying level.
      servedRootSelection: {
        rule: servedRootSelection.rule,
        servedNodeId: servedRoot.nodeId,
        servedStrength: servedRootSelection.servedStrength,
        runnerUp: servedRootSelection.runnerUp,
        margin: servedRootSelection.margin,
        tiebreak: servedRootSelection.tiebreak,
        candidateCount: servableMakerPositions.length,
        // T11 reads the same numbers; recording the label beside them makes the
        // receipt self-checking rather than a pair of records that can drift.
        verdictLabel: {
          label: verdictLabel.label,
          rung: verdictLabel.rung,
          trigger: verdictLabel.trigger,
          basisAbsence: verdictLabel.basisAbsence,
          disagreement: verdictLabelBasis.disagreement,
          registerVersion: verdictLabelControls.registerVersion,
          sourceRefs: verdictLabelControls.sourceRefs
        },
        // R2 B11: engine 2 only, record only: the groups the judges' count used; never served, never read by a writer, the
        // judges or the story.
        ...(comparingJudges === null ? {} : { judgesGroups: comparingJudges.verdict.groups })
      },
      judgementSelectionRule: {
        ...selection.rule,
        selectedJudgementRef: selection.selectedJudgementRef,
        selectionScore: selection.selectionScore
      },
      sensitivityRecords: propagation.sensitivityRecords,
      // FAIR-01/DR-115: every strength record cites ITS OWN node's judgement,
      // artifact and way of knowing — the position's lineage is never stamped
      // onto the counter's number. An unmapped node is a typed loud stop.
      strengths: propagation.strengths.map((strength) => {
        const lineage = authoredNodeList.find((candidate) => candidate.nodeId === strength.nodeId);
        if (lineage === undefined) {
          throw new TypedDomainError("STRENGTH_LINEAGE_UNRESOLVED", strength.nodeId);
        }
        return {
          ...strength,
          reducedJudgementRef: lineage.reducedJudgementId,
          numberKind: settings.propagationNumberKind,
          sourceRef: lineage.provenanceRef,
          producer: settings.propagationProducer,
          replayHandle: `replay:${run.runId}:${lineage.nodeId}`,
          wayOfKnowing: lineage.wayOfKnowing
        };
      })
    });
    await this.#ledger.append({
      runId: run.runId,
      attemptId: runnerAttemptId,
      actionKind: "PROPAGATION",
      subjectItemId: servedRoot.nodeId,
      stanceAtAction: "UNASSIGNED",
      outcome: "OK",
      actorRef: settings.propagationProducer,
      inputHash: hash(snapshot),
      contractHash: settings.propagationContractHash,
      rawArtifactRef: servedRoot.provenanceRef,
      startedAt: propagationStartedAt,
      finishedAt: new Date()
    });
    const memoryDisclosure = await this.#memory.readDisclosure(run.runId);
    /**
     * T6 / S4-2 / J14 — the two routes into class H/D, carried as ONE list.
     *
     * The standing consequence is identical either way, so the MARK is the same
     * and the class is not split; what differs is the REASON, which the record
     * has always existed to carry. Each route states its own truth: the
     * transport route names a transport outcome and a lift that is real (retry
     * the review), the cannot-assess route names the review outcome and a lift
     * that is honest about `UNIQUE (node_id)` — this run's review is sealed and
     * no retry can reach it.
     */
    const unjudgedReviewDisclosures: readonly {
      readonly nodeId: string;
      readonly callSiteKey: string;
      readonly terminalTransportOutcome: "TIMED_OUT" | "FAILED" | null;
      readonly reviewOutcome: "cannot-assess" | null;
      readonly hiddenReason: string;
      readonly derivedReason: string;
      readonly liftPath: string;
    }[] = Object.freeze([
      // A review given up over its reviewers' refused replies never says they could not be reached (`unreviewedPointWords`).
      ...hiddenReviewRecords.map(({ nodeId, record }) => Object.freeze({
        nodeId,
        callSiteKey: record.callSiteKey,
        terminalTransportOutcome: record.terminalTransportOutcome,
        reviewOutcome: null,
        ...unreviewedPointWords(record.haltedBy)
      })),
      ...unassessedReviewRecords.map(({ nodeId, callSiteKey, outcome }) => Object.freeze({
        nodeId,
        callSiteKey,
        terminalTransportOutcome: null,
        reviewOutcome: outcome,
        hiddenReason: "The cross-maker review returned cannot-assess; the node has no judged basis and is excluded from the served number",
        derivedReason: "This node's own cross-house review returned cannot-assess; it serves on the authority of its judged arguments, not on its own unjudged assertion",
        liftPath: "Ask again with material a cross-maker reviewer can assess; this run's review is sealed and cannot be retried"
      }))
    ]);
    const classHReviewRecords = unjudgedReviewDisclosures.filter(({ nodeId }) => classHNodeIds.has(nodeId));
    const classDReviewRecords = unjudgedReviewDisclosures.filter(({ nodeId }) => classDNodeIds.has(nodeId));
    const classHSubtree = (rootNodeId: string): readonly string[] => {
      const affected = new Set([rootNodeId]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const node of materialised.nodes) {
          if (node.parentNodeId === null || node.parentNodeId === undefined
            || !affected.has(node.parentNodeId) || affected.has(node.nodeId)) continue;
          affected.add(node.nodeId);
          changed = true;
        }
      }
      return Object.freeze([...affected].filter((nodeId) => classHNodeIds.has(nodeId)));
    };
    /** Engine 2: every cannot-assess point no investigation settled, disclosed at its reduced weight (never hidden). */
    const engineLinkRecords: readonly ConditionMarkRecord[] = engineUnassessedRecords(engineServeLinked);
    const hiddenConditionMarks = Object.freeze([
      ...(absentAtClaim.length > 0 || panelRevisedDuringRun !== null ? ["CRITIQUE-UNAVAILABLE" as const] : []),
      ...(classHReviewRecords.length > 0 ? ["HIDDEN-UNJUDGEABLE" as const] : []),
      ...(classDReviewRecords.length > 0 ? ["DERIVED-STANDING-UNREVIEWED" as const] : []),
      ...(lowScoreRows.length > 0 ? ["HIDDEN-LOW-SCORE" as const] : []),
      ...(haltedExpansionRecords.length > 0 ? ["UNAUTHORED-BRANCH-HALTED" as const] : []),
      // T7 / S3-2: a branch the stopping rule froze is a skip, and the Scope law
      // requires every skip to be visible in the ANSWER, not only in a receipt.
      ...(branchFrozenRecords.length > 0 ? [BRANCH_FROZEN_LOW_LEVERAGE_MARK] : []),
      // S2-3 / J5: the honesty mark is only visible if it reaches the answer.
      ...(wayOfKnowingDowngrades.length > 0 ? ["WAY-OF-KNOWING-DOWNGRADED" as const] : []),
      // S2-2 / J13(b): same rule for the panel degradations — a mark recorded only on
      // the node's receipt is not disclosed to the reader of the answer.
      ...new Set(panelDegradations.map((record) => record.mark)),
      // Debate shape: the map's fallbacks and fills, and the two extensions — each mark with its record (below).
      ...new Set(shapeRecords.map((record) => record.mark)),
      // Engine 2: the reduced-weight mark with its records (below).
      ...new Set(engineLinkRecords.map((record) => record.mark)),
      // Engine 2 (R2b): a missing, unavailable or ignored judge is disclosed on the answer, each mark with its record.
      ...new Set((comparingJudges?.records ?? []).map((record) => record.mark))
    ]);
    /**
     * RE-REVIEW 2(a) / ROUND 4: the maker-position disclosure is the serve
     * decision's, taken above with the projection it belongs to, so the fact
     * bundle's marks and the records paired with them cannot disagree — and
     * cannot be reached at one site and not the other.
     */
    const factBundle: FactBundle = buildFactBundle({
      facts: Object.freeze([servedRoot.statement]),
      residualObjections: Object.freeze([]),
      badges: Object.freeze([]),
      conditionMarks: Object.freeze([...new Set([
        ...makerPositionServe.disclosure.conditionMarks,
        ...hiddenConditionMarks
      ])]),
      reversalPoint: servedRoot.reversalPoint,
      buildsOnPrevious: {
        value: memoryDisclosure?.matched === true,
        answerRef: memoryDisclosure?.prior?.answer_id ?? null
      },
      memoryDisclosure
    });
    let finalSegments: readonly ComposedSegment[] = [];
    /** The end game this debate serves as its main answer: its story is told of it. */
    let pathsServedEndGame: EndGame | null = null;
    let compositionRawArtifactRef: string | null = null;
    let compositionAttempt = 0;
    const conformanceRawArtifactRefs: string[] = [];
    /**
     * ENGINE MONEY RULE (spec §14.4.2), TASK M3 — what each answer-writing call
     * left, keyed by the artifact it recorded: the draft a KEPT round is
     * persisted from (after a kept round, the last draft written is not the one
     * served), the maker that actually wrote each draft and checked each one,
     * and the last failure that escaped a role call and can end the loop on a
     * complete round. Read after the chain; never by the prompt.
     */
    /** Whose check the served main answer of a path debate has; null: nobody's. */
    let answerCheckerRef: string | null = null;
    /** Whose reply a recorded check is; null: it is not on record. */
    const checkerOfRecord = async (artifactRef: string | null): Promise<string | null> => artifactRef === null ? null
      : (await this.pool.query<{ provider_ref: string }>("SELECT provider_ref FROM ledger.raw_artifact WHERE raw_artifact_id = $1", [artifactRef])).rows[0]?.provider_ref ?? null;
    const servedDrafts = new Map<string, Readonly<{
      segments: readonly ComposedSegment[];
      round: number;
      providerRef: string;
    }>>();
    const servedChecks = new Map<string, string>();
    const draftWriterByRound = new Map<number, string>();
    /**
     * Paid plans S1a (silent conflict 4): the member each round's seat asked FIRST
     * (written before the call; after a backup switch, overwritten by the member that
     * answered), so that only a money fallback leaves planned ≠ served (0076's CHECKs).
     */
    const writerPlannedByRound = new Map<number, string>();
    /** The member each round's writer seat asked first, never overwritten: its company never checks that round as a backup. */
    const writerAskedFirstByRound = new Map<number, string>();
    const checkerPlannedByRound = new Map<number, string>();
    /**
     * Run resilience (spec 2026-10-12, fix (a)): per round, the member a role moved to because its planned member sat
     * out the rest of the run. The disclosure row names that role's fallback ROLE_UNAVAILABLE, never MONEY.
     */
    const writerUnavailableByRound = new Map<number, string>();
    const checkerUnavailableByRound = new Map<number, string>();
    /** Per round, the AI of another company that wrote or checked it after the planned one's reply was refused. */
    const writerBackupByRound = new Map<number, string>();
    const checkerBackupByRound = new Map<number, string>();
    /** The member the checker's seat will ask first at `round` — the writer's `preferNot` (M3 review polish). */
    const plannedCheckerRef = (round: number): string => {
      if (seatBook.answerChecker === null) return synthesisRoles.evaluatorRoleRef;
      const siteKey = synthesisCallSiteKey({ role: "EVALUATOR", round });
      return (seatCaller.plan(seatBook.answerChecker, siteKey, synthesisSeatOptions("EVALUATOR", seatBook.answerChecker, siteKey))
        ?? seatBook.answerChecker.main).providerRef;
    };
    /**
     * Who may write or check a round in place of the planned AI whose reply was refused: this run's claim-eligible members in
     * its stored panel's order, without those sitting out the rest of the run when the backup is picked, as the story's backups
     * are; every member's company (the seats' members too) so the rule knows each role's company. Told on the disclosure line.
     */
    const answerMakers = storyBackupMakersFrom([...synthesisMakers, ...[seatBook.answerWriter, seatBook.answerChecker]
      .flatMap((seat) => seat === null ? [] : membersOf(seat))]);
    const answerMakerOf = (ref: string): string | null => answerMakers.find((member) => member.providerRef === ref)?.maker ?? null;
    /**
     * Who may check a draft `writerRef` really wrote when an AI of another company can: never an AI of its company, by whatever
     * route the checker is reached (the planned seat member, its runner-up, a cheaper maker for money, a backup). The register's
     * own sealed choice of one identity for both roles on a run without seats (lawful by the sealed rule, disclosed as
     * DEGRADED-DIVERSITY) still checks that identity's own draft. When no AI of another company may check at all, the checker
     * site falls back to the draft's own company as its last resort (see the checker's adapter).
     */
    const mayCheckDraftOf = (writerRef: string) => (candidate: Readonly<{ providerRef: string }>): boolean => {
      if (!seatBook.assigned && synthesisRoles.synthesizerRoleRef === synthesisRoles.evaluatorRoleRef
        && writerRef === synthesisRoles.synthesizerRoleRef && candidate.providerRef === writerRef) return true;
      if (candidate.providerRef === writerRef) return false;
      const writerMaker = answerMakerOf(writerRef);
      return writerMaker === null || answerMakerOf(candidate.providerRef) !== writerMaker;
    };
    // A rescue at the answer site `siteKey` (its bare key: a seat's marker is read off) is tried in this order: the members an earlier
    // copy of the run already asked there and got answered (the run's record still holds the answer, which the replay hands back when
    // this copy sends the same request), in the order they were asked; then the rest cheapest first (`askedFirstThenCheapest`: the
    // run's stored panel models at the reviewed rows' prices, ties in the stored panel's order). So a resumed copy keeps the backup an
    // earlier copy chose, even after an upload changed a price row.
    const answerBackupsOf = (siteKey: string, otherRoleRef: string, round: number, alsoNotRefs: readonly string[] = []): AnswerBackups => {
      const askedHere = replayBook.answeredBy((key) => seatBaseCallSiteKey(key) === siteKey);
      return Object.freeze({
        candidates: () => askedFirstThenCheapest(storyBackupCandidatesFrom({ panelRefs: run.discoveredPanel.map((member) => member.provider_ref),
          claimEligible: synthesisMakers.filter((member) => sitOut?.sitsOut(member.providerRef) !== true) }), (member) => member.providerRef,
          (member) => panelModelIds.get(member.providerRef), askedHere),
        makers: answerMakers,
        ...(sitOut === null ? {} : { sitsOut: (providerRef: string) => sitOut.sitsOut(providerRef) }),
        deadTransport: (failure: unknown) => seatFailureCause(failure) !== null,
        otherRoleRef, alsoNotRefs, round,
        log: (event: string, detail: Record<string, unknown>) => (settings.serveDisclosure?.log ?? logServeDisclosure)(event,
          { runId: run.runId, ...detail })
      });
    };
    let servePhaseFailure: unknown = null;
    /** Task M4: the digest the answer-writer was handed (every round's is the same), for the owner's row. */
    let writerDigest: SynthesisDigest | null = null;
    const servePrices = settings.providerPrices ?? EMPTY_PROVIDER_PRICES;
    const whileServing = async <T>(call: () => Promise<T>): Promise<T> => {
      try {
        return await call();
      } catch (error) {
        if (keepsCompleteSynthesisRounds(error)) servePhaseFailure = error;
        throw error;
      }
    };
    let conditionMarkRecords: readonly ConditionMarkRecord[] = makerPositionServe.disclosure.records;
    conditionMarkRecords = Object.freeze([
      ...conditionMarkRecords,
      // T7 / S3-2: one typed record per frozen branch, minted at the round
      // boundary that froze it and carried whole to the answer.
      ...branchFrozenRecords,
      // Debate shape: one record per shape mark (map, close call, scrutiny); none on today's run.
      ...shapeRecords,
      // Engine 2: one UNASSESSED-AT-REDUCED-WEIGHT record per unsettled cannot-assess point.
      ...engineLinkRecords,
      // Engine 2 (R2b): the comparing judges' records (none on a path debate).
      ...(comparingJudges?.records ?? []),
      // Run resilience (fix (d), R-b): the members that sat out during the arguing join the claim-time revision in
      // the ONE record; with none, the reason is today's to the byte.
      ...((absentAtClaim.length === 0 && panelRevisedDuringRun === null) || effectiveMakerCount === 1 || oneCompany ? [] : [Object.freeze({
        mark: "CRITIQUE-UNAVAILABLE" as const,
        scope: "answer" as const,
        subjectRef: servedRoot.nodeId,
        reason: [
          ...(absentAtClaim.length === 0 ? [] : [
            `CLAIM_PANEL_REVISED:${absentAtClaim.map(({ member, failureCode }) => `${member.provider_ref}=${failureCode}`).join(",")}`
          ]),
          ...(panelRevisedDuringRun === null ? [] : [panelRevisedDuringRun])
        ].join("|"),
        liftPath: "RESTORE_PINNED_PROVIDER_AND_RUN_AGAIN",
        servedRootRule: null,
        affectedNodeIds: Object.freeze([servedRoot.nodeId])
      })]),
      ...classHReviewRecords.map((disclosure): ConditionMarkRecord => Object.freeze({
        mark: "HIDDEN-UNJUDGEABLE",
        scope: "node",
        subjectRef: disclosure.nodeId,
        reason: disclosure.hiddenReason,
        liftPath: disclosure.liftPath,
        servedRootRule: null,
        affectedNodeIds: classHSubtree(disclosure.nodeId),
        callSiteKey: disclosure.callSiteKey,
        plannedLegCount: null,
        terminalTransportOutcome: disclosure.terminalTransportOutcome,
        reviewOutcome: disclosure.reviewOutcome,
        hiddenStrength: null,
        hiddenScoreThreshold: null,
        hiddenScoreThresholdSourceRef: null,
        excludedFromServedNumber: true
      })),
      ...classDReviewRecords.map((disclosure): ConditionMarkRecord => Object.freeze({
        mark: "DERIVED-STANDING-UNREVIEWED",
        scope: "node",
        subjectRef: disclosure.nodeId,
        reason: disclosure.derivedReason,
        liftPath: disclosure.liftPath,
        servedRootRule: null,
        affectedNodeIds: Object.freeze([disclosure.nodeId]),
        callSiteKey: disclosure.callSiteKey,
        plannedLegCount: null,
        terminalTransportOutcome: disclosure.terminalTransportOutcome,
        reviewOutcome: disclosure.reviewOutcome,
        hiddenStrength: null,
        hiddenScoreThreshold: null,
        hiddenScoreThresholdSourceRef: null,
        excludedFromServedNumber: false,
        judgedBasisCount: standing.judgedBasisCounts[disclosure.nodeId]!
      })),
      ...lowScoreRows.map((row): ConditionMarkRecord => Object.freeze({
        mark: "HIDDEN-LOW-SCORE",
        scope: "node",
        subjectRef: row.nodeId,
        reason: `Recorded strength ${row.strength} is at or below the ruled hidden-node threshold`,
        liftPath: "Raise the recorded strength above the ruled threshold",
        servedRootRule: null,
        affectedNodeIds: Object.freeze([row.nodeId]),
        callSiteKey: null,
        plannedLegCount: null,
        terminalTransportOutcome: null,
        hiddenStrength: row.strength,
        hiddenScoreThreshold: threshold!.value,
        hiddenScoreThresholdSourceRef: threshold!.sourceRef,
        excludedFromServedNumber: false
      })),
      ...haltedExpansionRecords.map(haltedExpansionConditionRecord),
      // S2-3 / J5: one typed record per downgraded node, projected onto that
      // node through `affectedNodeIds` so the disclosure is visible where the
      // override happened — not only on the answer.
      // S2-2 / J13(b): one typed record per degraded panel, projected onto the node
      // whose panel degraded so the disclosure is visible where it happened.
      ...panelDegradations.map((record): ConditionMarkRecord => Object.freeze({
        mark: record.mark,
        scope: "node" as const,
        subjectRef: record.subjectRef,
        reason: record.reason,
        liftPath: record.mark === PANEL_DEGRADED_SINGLE_VOICE_MARK
          ? "Re-ask when another healthy maker can assess this node"
          : "Re-ask to collect the assessments the failed panel members owed",
        servedRootRule: null,
        affectedNodeIds: Object.freeze([record.subjectRef]),
        callSiteKey: null,
        plannedLegCount: null,
        terminalTransportOutcome: null,
        hiddenStrength: null,
        hiddenScoreThreshold: null,
        hiddenScoreThresholdSourceRef: null,
        excludedFromServedNumber: null
      })),
      ...wayOfKnowingDowngrades.map((record): ConditionMarkRecord => Object.freeze({
        mark: "WAY-OF-KNOWING-DOWNGRADED",
        scope: "node",
        subjectRef: record.subjectRef,
        reason: record.reason,
        liftPath: "Re-ask with a source the judge can pin, or read the node as reasoning",
        servedRootRule: null,
        affectedNodeIds: Object.freeze([record.subjectRef]),
        callSiteKey: null,
        plannedLegCount: null,
        terminalTransportOutcome: null,
        hiddenStrength: null,
        hiddenScoreThreshold: null,
        hiddenScoreThresholdSourceRef: null,
        excludedFromServedNumber: null
      }))
    ]);
    // ---- T9: the synthesis serve chain's inputs -------------------------
    // Role rotation: the per-claim policy (the pin's two answer refs on a rotated run, else the sealed one).
    const synthesisRoles = synthesisRolePolicy;
    if (synthesisRoles === undefined) {
      // Unreachable from executeWorkItem: the claim-time gate refuses first.
      // Kept as the typed defence for any future caller that reaches serve by
      // another path — a role ref is never a value this file chose.
      throw new TypedDomainError(
        "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED",
        "T9: the synthesizer and evaluator role refs and the evaluator loop bound are sealed T16 register rows (J8); a deployment that never sealed them stops loudly rather than synthesizing on invented identities (goal 39-40)"
      );
    }
    /**
     * J8: the role ref names a CONFIGURED PROVIDER IDENTITY. Resolving it by
     * lookup — never by position — is what keeps "the first configured
     * provider" from quietly becoming the synthesizer when the deployment
     * reorders its providers. An unresolvable ref is loud: synthesizing on a
     * provider the sealed row did not name is exactly the substitution the
     * sealed row exists to prevent.
     */
    const resolveSynthesisRoleMaker = (
      roleRef: string,
      role: SynthesisRoleName
    ): ConfiguredSeatMaker => {
      // codex r1 B1: this looked the ref up in `this.#configuredMakers` — the
      // UNFILTERED set — so a role provider that claim-time probing had already
      // found absent was still called here. It resolves against the
      // CLAIM-ELIGIBLE set now, and the claim-time discriminator above has
      // already refused this run if either sealed ref is missing from it, so
      // reaching this throw means a provider went away AFTER a healthy claim.
      const configured = synthesisMakers.find((maker) => maker.providerRef === roleRef);
      if (configured === undefined) {
        throw new TypedDomainError(
          "SYNTHESIS_ROLE_PROVIDER_UNRESOLVED",
          `${role} role ref ${roleRef} (register version ${String(synthesisRoles.registerVersion)}) is not among the claim-eligible providers`
        );
      }
      return configured;
    };
    const strengthByNodeId = new Map(propagation.strengths.map((row) => [row.nodeId, row.strength] as const));
    const makerPositionNodeIds = new Set(authoredMakerPositions.map((root) => root.nodeId));
    const marksByNodeId = new Map<string, string[]>();
    for (const record of conditionMarkRecords) {
      for (const affected of record.affectedNodeIds) {
        const existing = marksByNodeId.get(affected) ?? [];
        if (!existing.includes(record.mark)) existing.push(record.mark);
        marksByNodeId.set(affected, existing);
      }
    }
    /**
     * DIGEST membership (goal 223-226): one entry per MATERIALIZED node, roots
     * and children alike. Not the served set, not the top-2, not the roots —
     * everything the debate authored. A node with no propagated strength keeps
     * its place with a null number; dropping it would be exactly the silent
     * subset the goal forbids.
     *
     * Task M4 (spec §14.4.3): each node also carries its LEVERAGE, from the
     * same sensitivity records the story reads, so the digest's spine rung
     * ranks "most decisive" by the story's own number. It is never sent.
     */
    const digestLeverage = digestLeverageByNodeId(propagation.sensitivityRecords);
    /**
     * Task M4 review round 2: what the answer's prose may repeat although it
     * looks like an internal id — every such token in the person's question
     * and in each node's full statement (not the digest's clipped summaries).
     */
    // W4-1: a cited extract is material the writer may quote and name (item 7), so its words count as the person's here.
    const personTexts = Object.freeze([run.questionLine, ...authoredNodeList.map((node) => node.statement),
      ...[...webCited.values()].flatMap((extract) => [extract.quote, extract.site, ...(extract.title === null ? [] : [extract.title])])]);
    const personIdTokens = idShapedTokensIn(personTexts);
    const digestNodes: readonly DigestSourceNode[] = Object.freeze(authoredNodeList.map((node) => Object.freeze({
      nodeId: node.nodeId,
      statement: node.statement,
      finalStrength: strengthByNodeId.get(node.nodeId) ?? null,
      wayOfKnowing: node.wayOfKnowing,
      marks: Object.freeze([...(marksByNodeId.get(node.nodeId) ?? [])]),
      polarityRelations: Object.freeze(materialised.arrows
        .filter((arrow) => arrow.sourceNodeId === node.nodeId
          && arrow.targetKind === "NODE" && arrow.targetNodeId !== null)
        .map((arrow) => Object.freeze({
          polarity: arrow.polarity === "attack" ? "attack" as const : "support" as const,
          targetNodeId: arrow.targetNodeId!
        }))),
      isPosition: makerPositionNodeIds.has(node.nodeId),
      // A SURVIVING objection: it attacks something and it still carries a
      // propagated number at the end of the debate.
      isSurvivingObjection: strengthByNodeId.has(node.nodeId)
        && materialised.arrows.some((arrow) => arrow.sourceNodeId === node.nodeId && arrow.polarity === "attack"),
      leverage: digestLeverage.get(node.nodeId) ?? null,
      // W4-1 (item 7): the writer reads a looked-up node with the extract it rests on; none, today's digest.
      ...(webCited.has(node.nodeId) ? { citedExtract: webCited.get(node.nodeId)! } : {})
    })));
    const serveStartedAt = new Date();
    /**
     * T17B/B1 — `pendingModelAttempts` names WHICH question is being asked.
     *
     * 0 (the default, and every caller that reports on what the run has already
     * spent) asks "has this run spent MORE than it was allowed?" — J28's
     * comparison, WITHIN at equality, unchanged.
     *
     * 1 asks "may this run spend ANOTHER attempt?", which is the only question
     * the refused-attempt catch below has ever been asking. At `consumed ==
     * max` those two have opposite answers, and before this argument existed
     * both were being derived from the post-consumption count alone.
     */
    const evaluateEnvelope = (
      pendingModelAttempts = 0,
      forceHardStop = false
    ): Promise<BudgetPressureDecision> =>
      this.#budget.evaluateRunPressure({
        runId: run.runId,
        basis: envelopeBasis,
        pendingModelAttempts,
        forceHardStop,
        pendingRows: BATTERY_BUDGET_CONTRACTS
          .filter((row) => row.budgetClass === "ENRICHMENT" || row.skipPolicy === "PROTECTED_CORE_REFUSES_SKIP")
          .map((row) => ({ batteryRowId: row.batteryRowId, affectedNodeIds: [servedRoot.nodeId] })),
        verifiedNodeIds: [servedRoot.nodeId]
      });
    const recordEnvelope = (decision: BudgetPressureDecision): Promise<void> => this.#budget.recordDecision({
      runId: run.runId,
      workItemId: claimed.workItemId,
      attemptId: runnerAttemptId,
      actorRef: "run-cost-envelope",
      contractHash: settings.serveContractHash,
      decision
    });
    const makeEnvelopeTerminal = async (
      decision: Extract<BudgetPressureDecision, { kind: "HARD_STOP" }>,
      /**
       * V-28: WHICH ceiling stopped the run. The terminal and its condition mark
       * are the same for both — the answer a reader gets is components-only
       * either way — but the RECORD says which bound was reached, because
       * "re-ask with more attempts" and "re-ask with more money" are different
       * things for the operator to do and the lift path must not lie about it.
       */
      stop: EnvelopeStopKind = "ATTEMPTS"
    ) => {
      await recordEnvelope(decision);
      finalSegments = [];
      compositionRawArtifactRef = null;
      compositionAttempt = 0;
      conformanceRawArtifactRefs.length = 0;
      conditionMarkRecords = preserveEnvelopeTerminalConditionMarkRecords(conditionMarkRecords, [
        ...decision.enrichmentSkips.map((row): ConditionMarkRecord => Object.freeze({
          mark: row.conditionMark,
          scope: "node",
          subjectRef: row.batteryRowId,
          reason: "ENRICHMENT_ROW_SKIPPED_BY_BUDGET",
          liftPath: null,
          servedRootRule: null,
          affectedNodeIds: row.affectedNodeIds
        })),
        Object.freeze({
          mark: decision.terminal.conditionMark,
          scope: "answer",
          subjectRef: run.runId,
          reason: ENVELOPE_STOP_REASONS[stop],
          liftPath: null,
          servedRootRule: null,
          affectedNodeIds: decision.terminal.servedNodeIds
        }),
        // F4 / J25: when the envelope terminal fires with the served root's R9
        // restatement FAILING, the retired guard gets a RECORD, not only a
        // trace token — `assertRequiredConditionMarkRecords` pairs every mark
        // with one, and a reader of the answer sees the record, never the trace.
        ...(servedRoot.restatementStatus === "PASS" ? [] : [Object.freeze({
          mark: PROTECTED_CORE_GUARD_RETIRED_MARK,
          scope: "answer" as const,
          subjectRef: servedRoot.nodeId,
          reason: `The envelope was exhausted with no served statement while the protected-core restatement status was ${servedRoot.restatementStatus}; under F4 that status is observed and disclosed, and no longer decides the terminal`,
          liftPath: "Re-ask with a larger cost envelope, or restore a restatement a stranger can verify",
          servedRootRule: null,
          affectedNodeIds: Object.freeze([servedRoot.nodeId])
        } satisfies ConditionMarkRecord)])
      ]);
      return createEnvelopeExhaustedResult({
        factBundle,
        compositionBudget: servePolicy.compositionBudgets[run.compositionBudgetTier],
        verifiedNodeIds: decision.terminal.servedNodeIds,
        skippedEnrichmentRows: decision.enrichmentSkips.map((row) => row.batteryRowId),
        // F4 / goal 248-251: the protected-core guard was keyed on R9's
        // GATE-HOOD, and T9 retired that gate — R9 is an evaluator objection
        // criterion now. So the restatement status is OBSERVED and DISCLOSED
        // here (it rides the trace as PROTECTED_CORE_GUARD_RETIRED when it is
        // not PASS) and no longer DECIDES. An exhausted envelope with no served
        // statement takes the envelope terminal either way.
        protectedCoreRestatement: servedRoot.restatementStatus,
        // Nothing has been persisted for this run yet at any of the three call
        // sites below: the answer is written after the chain returns. The
        // envelope terminal therefore never retracts a served answer.
        servedStatementExists: false
      });
    };
    /**
     * T6 / S4-2 — the review outcome reaches the certainty band.
     *
     * A cross-maker review that came back `dispute` is a DECLARED disagreement
     * about the debate's content, so it fires the same primitive T3's panel
     * spread fires: the band steps down through the SEALED one-step-down row,
     * never through arithmetic this file performs. It is read after every
     * review has landed, because that is the first moment the run knows what
     * the reviewers said.
     *
     * The provenance names what actually decided: the sealed downgrade-bands
     * row is the predicate consulted, and the observation is the node_review
     * rows themselves. The panel's numeric disagreement threshold plays NO
     * part on this path, so citing it here would be a false provenance.
     *
     * Deliberately a function called on the serve-gate path only. The band —
     * mono-lineage cap included — was already computed nowhere else, and
     * `applySingleLineageBandCap` can stop loudly; hoisting it would make an
     * envelope-terminal answer that never needed a band fail for the want of
     * one, which is a behaviour change this task did not ask for.
     */
    const servedCandidateConfidenceBand = async (): Promise<string> => {
      const monoCapped = oneCompany || effectiveMakerCount === 1
        ? applySingleLineageBandCap(servePolicy.candidateConfidenceBand, servePolicy.bandCeiling)
        : servePolicy.candidateConfidenceBand;
      /**
       * F30: T3's recorded degraded-panel step-down, APPLIED to the served
       * answer. A mono-maker run has no panel at all, so this and the cap above
       * are mutually exclusive in practice; they are written as a chain because
       * each is an independent declared downgrade and neither may swallow the
       * other silently.
       */
      const servedRootPanelDegraded = panelDegradations.some((record) =>
        record.subjectRef === servedRoot.nodeId
        && record.mark === PANEL_DEGRADED_SINGLE_VOICE_MARK);
      if (servedRootPanelDegraded && panelPolicy === undefined) {
        // Unreachable: only an M>=2 run has a panel, and J12's claim-time gate
        // refuses an M>=2 deployment whose T16 panel rows were never sealed.
        // Typed rather than defaulted, so the missing-row condition can never
        // re-acquire a degraded, proceeding shape.
        throw new TypedDomainError(
          "PANEL_WEIGHTING_UNRESOLVED",
          "J12: a degraded panel requires the sealed downgrade-bands row to declare its certainty downgrade"
        );
      }
      const capped = panelPolicy === undefined ? monoCapped : applyPanelDegradedBandStepDown({
        certaintyBand: monoCapped,
        servedRootNodeId: servedRoot.nodeId,
        panelDegradations,
        oneStepDown: panelPolicy.oneStepDown,
        predicateRef: panelPolicy.sourceRefs.downgradeBands ?? panelPolicy.unmappedReason
      }).certaintyBand;
      const disputedNodeIds = await this.#judgements.readDisputedNodeIds(run.runId);
      if (disputedNodeIds.length === 0) return capped;
      // A dispute can only exist where a cross-maker review ran, so the panel
      // rows are sealed whenever this fires (a mono-maker run reviews nothing).
      // The guard states that rather than assuming it.
      if (panelPolicy === undefined) {
        throw new TypedDomainError(
          "PANEL_WEIGHTING_UNRESOLVED",
          "J12: a disputed cross-maker review requires the sealed downgrade-bands row to declare its certainty downgrade"
        );
      }
      const steppedDown = panelPolicy.oneStepDown[capped] ?? null;
      return applyDeclaredDisagreement({
        fires: steppedDown !== null,
        predicateRef: panelPolicy.sourceRefs.downgradeBands ?? panelPolicy.unmappedReason,
        observationRef: `ledger.node_review:dispute:${disputedNodeIds.join(",")}`,
        certaintyBand: capped,
        downgradedBand: steppedDown
      }).certaintyBand ?? capped;
    };
    /**
     * ENGINE MONEY RULE (spec §14.4.1), TASK M2 — A STOP WHILE ARGUING NEVER
     * SKIPS THE ANSWER.
     *
     * C1 (review round 2) asked the run body's own spend stop HERE and forced
     * the envelope decision to a hard stop with it, so a run stopped while
     * arguing took the components-only terminal and the answer-writer was never
     * called. V-28 is amended: the stop ends the arguing only. This question is
     * asked on the attempt count alone — J28's comparison, WITHIN at equality —
     * exactly as for a run that was never stopped, and a stopped run goes on to
     * the answer with the tree as it stands. The stop is not lost: it rides the
     * answer as its envelope record, appended after the chain.
     *
     * The only terminal taken here is the attempt-overspend one, for a run that
     * somehow spent MORE attempts than its receipt allows.
     */
    const initialEnvelopeDecision = await evaluateEnvelope();
    let result: Awaited<ReturnType<typeof runServeGateChain>>;
    // F4: no `restatementStatus === "PASS"` conjunct. The envelope terminal
    // fires on HARD_STOP whenever no served statement exists yet, independent
    // of restatement status — never serving over budget.
    if (initialEnvelopeDecision.kind === "HARD_STOP") {
      result = await makeEnvelopeTerminal(initialEnvelopeDecision);
    } else {
      await recordEnvelope(initialEnvelopeDecision);
      const candidateConfidenceBand = await servedCandidateConfidenceBand();
      /**
       * V4 start step, Task 54 (spec 2026-11-03 §4.3) — A PATH DEBATE'S MAIN ANSWER, in the synthesis chain's place, once every path's
       * chain has ended: Task 50's writer (report.answer.v4) and checker over the paths' answers so far (Haiku writes and GLM checks,
       * else the run's answer seats; the dossier's question is the person's whole line, their care sentence inside it), on the served
       * lane at the first debate's own answer keys (the answer's own money, never walled; no serve.synthesizer.v4). Its segments are
       * served as written. When it FAILED: one segment per path's line, on that path's root, in path order (composed by code from the
       * paths' own answers so far); with no line at all, today's floor (components-only, NO_ARTIFACT). The label is the main trust
       * word's (above); the band is the serve chain's own rule over the nodes the segments rest on (`deriveBandCeiling`).
       */
      type PathsServed = Readonly<{ segments: readonly ComposedSegment[]; artifactRef: string | null; attempt: number; checkRefs: readonly string[] }>;
      let pathsServed: PathsServed | null = null;
      const pathsServe = pathOutcomes === null || pathsRunPaths === null ? null : async (): Promise<ServeGateResult> => {
        const outcomes = pathOutcomes!;
        const paths: readonly PathsDossierPath[] = pathsRunPaths!.map((path) => {
          const jobPath = pathJobPaths.get(path.pathId);
          return Object.freeze({ pathId: path.pathId, rootNodeId: jobPath?.rootNodeId ?? null, title: path.title, question: path.question,
            ownWords: path.ownWords, outcome: outcomes.get(path.pathId) ?? null,
            // How sure the calls may sound: in a one-company debate never surer than "Still argued" on a checked point (writer-trust.ts).
            points: oneCompanyChecked === null ? jobPath?.points ?? [] : writerPointsOf(jobPath?.points ?? [], oneCompanyChecked),
            sources: jobPath?.sources ?? [] });
        });
        let main: Awaited<ReturnType<typeof runPathsMainAnswer>> | null = null;
        const mainAnswerWords = lengthGuidance?.steps.answer_writer ?? pathsShape!.answerWords;
        /**
         * What the main answer's writer and checks are asked through. A resumed copy: what an earlier copy's calls got answered (their own
         * subject, counted across copies) comes back from the record, the backups' calls too, so a backup writer the resumed copy is owed
         * is never bought twice.
         */
        const mainAnswerCallsOnce = async () => {
          const mainAnswerBook = await mainAnswerBookOnce();
          const mainAnswerGateway: ProviderGateway = mainAnswerBook.pending === 0 && (mainAnswerBook.redoCredits ?? 0) === 0 ? pathsGateway
            // Task 30 (repairs of stage 1): the guard outermost, as for a path's answer.
            : pathsStops.guard(replayingGateway(mainAnswerBook, pathsGateway, () => keepAlive.assertMayCall(), structureReplay, waiveCalls));
          // Who an earlier copy already asked as a backup writer, or as a backup checker, and got answered, comes first, in the
          // order it was asked, so its recorded answer is handed back whatever a newer release's price rows say; the members
          // never asked follow cheapest first (`askedFirstThenCheapest`).
          const mainAnswerBackupsOf = (answered: readonly string[]): StoryCheckerBackups => Object.freeze({ ...pathsCheckerBackups,
            candidates: Object.freeze(askedFirstThenCheapest(pathsCheckerBackups.candidates, (candidate) => candidate.providerRef,
              (candidate) => pathsFinalMembers.find((member) => member.providerRef === candidate.providerRef)?.model, answered)
              .map((candidate) => Object.freeze({ ...candidate, provider: mainAnswerGateway }))) });
          const writersAsked = mainAnswerBackupsOf(mainAnswerBook.answeredBy((key) => key.startsWith("COMPOSER:SYNTHESIZER:")));
          // A one-company debate: a backup writer of the company (never the writer nor its checker), and its own list's next checkers.
          const mainAnswerWriterBackups = oneCompany ? Object.freeze({ ...writersAsked, sameCompany: true as const }) : writersAsked;
          const mainAnswerCheckers = pathsCheckersNow(mainAnswerBook.answeredBy((key) =>
            key.startsWith("POST_COMPOSE_R9:EVALUATOR:") && firstCheckerKeyOfBackup(key) === null));
          const backupsAnswered = mainAnswerBook.answeredBy((key) => firstCheckerKeyOfBackup(key) !== null);
          // Of a one-company debate too, one who already checked in another's place stays among them, whatever the list says now.
          const mainAnswerCheckerBackups = oneCompany ? pathsCheckersAfter([...mainAnswerCheckers,
            ...checkersOfRefs(backupsAnswered.filter((ref) => !mainAnswerCheckers.some((checker) => checker.providerRef === ref)))], mainAnswerGateway)
            : mainAnswerBackupsOf(backupsAnswered);
          return Object.freeze({ mainAnswerBook, mainAnswerGateway, mainAnswerBackupsOf, mainAnswerWriterBackups, mainAnswerCheckerBackups,
            mainAnswerSeats: pathsSeatsWith(mainAnswerCheckers) });
        };
        /**
         * THE END GAME (./end-game.ts): in a debate that asks for a thing, that thing is the main answer, on the main answer's own calls and
         * its own money. Nobody could write it, or no two AIs are there to: the debate stops with END_GAME_WRITE_FAILED before anything is
         * served, a stop of ours, so it is tried again and can be carried on, since waiting can cure it. When no further try is possible
         * (`endGameLastTryOf`), whatever failed, a fault of ours included, it takes the main answer below, its end game's failed calls the
         * site's, and ends at worst in its paths' own lines. A debate whose receipt holds no end game (one started before it) or whose purpose
         * lines name no thing takes the main answer below, as ever; so does one too wide for the end game (null: nobody was asked and nothing is stored). So it always gets an answer;
         * without an end game its story is told of no answer asked for either.
         */
        const endGameAttackers = pathsShape?.endGameAttackers;
        const endGameBrief = resultDebate ? resultBriefOf(pathsPurposeLines) : null;
        const endGameAskedFor = pathsPurposeLines?.answers?.find((answer) => answer.result === true)?.answer;
        let endGame: Awaited<ReturnType<typeof endGameStoredMeanwhile>> = null;
        const writesEndGame = endGameAttackers !== undefined && endGameBrief !== null && endGameAskedFor !== undefined;
        if (writesEndGame) {
          const began = await settings.pathResults!.readEndGameTurn(run.runId);
          const endsCopy = (error: unknown): boolean => endsThisCopy(error) || keepAliveStop(error) || isMonthPausedStop(error);
          // An earlier copy already went on to the main answer below and got it answered: that answer is the one to finish. The end game is not
          // asked again, though the calls handed to the site then no longer count and the ceiling reads as open: it would use up what the
          // answer's own check needs, at the person's cost.
          let ordinary = false;
          try {
            const calls = await mainAnswerCallsOnce();
            if (calls.mainAnswerSeats === null) throw new TypedDomainError(END_GAME_WRITE_FAILED, "The debate has no writer and checker for its answer");
            // An end game already stored is the debate's answer all the same: `runEndGame` reads it first and asks nobody.
            ordinary = ordinaryAnswerOnRecord(calls.mainAnswerBook) && await pathsStops.store.readEndGame(run.runId, "first") === null;
            if (ordinary) throw new TypedDomainError(END_GAME_WRITE_FAILED, "The debate's ordinary answer is already on record");
            const answeredBy = endGameAnsweredBy(calls.mainAnswerBook);
            const turn = endGameTurnOf(answeredBy, began.turn);
            endGame = await runEndGame({ runId: run.runId, free: pathsFree, answerWords: mainAnswerWords, question: pathsQuestion, paths,
              seats: calls.mainAnswerSeats, gateway: calls.mainAnswerGateway, writerBackups: calls.mainAnswerWriterBackups,
              checkerBackups: calls.mainAnswerCheckerBackups, tokenCount: pathsTokenCount, log: pathsLog, brief: endGameBrief,
              askedFor: endGameAskedFor, harm: purposeLinesHarm(pathsPurposeLines), gap: pathsGapRound, packs: webPacks,
              pageLinkOf: pageLinkReaderOf(this.pool, run.runId, endsCopy),
              rootStatements: new Map([...pathJobPaths].map(([pathId, path]) => [pathId, path.statement])),
              ...(oneCompany ? oneCompanyAttackersFor({ count: endGameAttackers, turn, answeredBy, gateway: calls.mainAnswerGateway })
                : { attackersFor: endGameAttackersFor({ backups: calls.mainAnswerBackupsOf([]), count: endGameAttackers, turn, answeredBy, oneCompany, modelOf: (ref) => ref }) }),
              turn, answeredBy, waiveTurn: waiveMainAnswerCall, store: pathsStops.store, endsCopy });
            pathsStops.throwIfStopped();
          } catch (error) {
            const code = error instanceof TypedDomainError ? error.code : null;
            if (endsCopy(error) || code === "PRIVATE_CONTENT_ERASED") throw error;
            pathsStops.throwIfStopped();
            const lastTry = ordinary ? "ORDINARY_ANSWER_ON_RECORD" as const
              : await endGameLastTryOf(began, () => this.#budget.assertModelAttemptAllowed(run.runId, "SERVE"));
            if (lastTry === null) throw error;
            if (code !== END_GAME_WRITE_FAILED) pathsLog(END_GAME_UNEXPECTED_ERROR, { runId: run.runId, code: pointInvestigationFailureCode(error) });
            pathsLog(END_GAME_LAST_TRY, { runId: run.runId, reason: lastTry, turn: began.turn });
            // The person pays the main answer below as a debate without an end game does, never the end game that gave them nothing. The first
            // turn's keys are the main answer's own: an earlier copy's answer there, on this same way out, stays theirs.
            for (let turn = ordinary ? 1 : 0; turn <= began.turn; turn += 1) {
              for (const key of endGameKeysOfTurn(turn)) await waiveMainAnswerCall(key);
            }
          }
        }
        if (endGame === null && pathsFinalSeats !== null) {
          try {
            const { mainAnswerGateway, mainAnswerWriterBackups, mainAnswerCheckerBackups, mainAnswerSeats } = await mainAnswerCallsOnce();
            main = await runPathsMainAnswer({ runId: run.runId, free: pathsFree, answerWords: mainAnswerWords,
              // Task 50's note: the main answer reads the language lock and the reading level from its question.
              question: pathsQuestion, paths, seats: mainAnswerSeats ?? pathsFinalSeats, gateway: mainAnswerGateway, checkerBackups: mainAnswerCheckerBackups,
              // A writer of another company when Haiku's draft cannot be had: the same members.
              writerBackups: mainAnswerWriterBackups,
              tokenCount: pathsTokenCount, log: pathsLog,
              // Task 50b: the person said what they care about (the purpose lines' marked answer): the answer says how that goal fares.
              goalStated: pathsGoalStated(pathsPurposeLines) });
            // Review of Task 54: its loop ends FAILED on a stop that ends this copy too; that stop ends the copy (no fallback served).
            pathsStops.throwIfStopped();
          } catch (error) {
            // Task 50: bad input throws rather than ending FAILED; a stop that ends the run still ends it.
            if (endsThisCopy(error) || keepAliveStop(error) || isMonthPausedStop(error)) throw error;
            pathsLog("PATHS_MAIN_ANSWER_UNEXPECTED_ERROR", { runId: run.runId, code: pointInvestigationFailureCode(error) });
          }
        }
        const written = main?.written.outcome ?? null;
        const servedRoundOf = written !== null && written.outcome !== "FAILED" ? main!.written.rounds.find((round) => round.round === written.servedRound) : undefined;
        if (endGame !== null) {
          pathsServed = Object.freeze({ segments: endGame.segments, artifactRef: endGame.served.artifactRef, attempt: endGame.served.attempt,
            checkRefs: endGame.served.checkRefs });
          answerCheckerRef = oneCompany ? await checkerOfRecord(endGame.served.checkRefs.at(-1) ?? null) : null;
        } else if (main !== null && servedRoundOf !== undefined && main.segments.length > 0) {
          answerCheckerRef = servedRoundOf.checker?.lineage.provider_ref ?? null;
          pathsServed = Object.freeze({ segments: main.segments, artifactRef: servedRoundOf.writer.artifactRef, attempt: servedRoundOf.round,
            checkRefs: Object.freeze(main.written.rounds.filter((round) => round.round <= servedRoundOf.round)
              .flatMap((round) => round.checker === null ? [] : [round.checker.artifactRef])) });
        } else {
          const lines = paths.flatMap((path) => {
            const line = path.outcome?.text?.line ?? null;
            const root = path.rootNodeId === null ? undefined : authoredNodeList.find((node) => node.nodeId === path.rootNodeId);
            return line === null || root === undefined ? [] : [{ line, root }];
          });
          pathsServed = Object.freeze({
            segments: Object.freeze(lines.map(({ line, root }, at) => Object.freeze({ segmentId: `s${String(at + 1)}`, text: line, loadBearing: at === 0,
              assertedNodeRefs: Object.freeze([root.nodeId]), servedNumberRefs: Object.freeze([]) }))),
            // The paths' own lines: the composition's artifact is the writer's last reply when one came back, else the first line's root's.
            artifactRef: main?.written.rounds.at(-1)?.writer.artifactRef ?? lines[0]?.root.provenanceRef ?? null, attempt: 1, checkRefs: Object.freeze([])
          });
        }
        // Another copy may have written the end game this one could not: once stored, it is the answer.
        if (writesEndGame && endGame === null) {
          endGame = await endGameStoredMeanwhile({ runId: run.runId, question: pathsQuestion, paths, answerWords: mainAnswerWords,
            store: pathsStops.store }, pathsServed);
          if (endGame !== null) {
            pathsLog(END_GAME_STORED_MEANWHILE, { runId: run.runId });
            pathsServed = Object.freeze({ segments: endGame.segments, artifactRef: endGame.served.artifactRef, attempt: endGame.served.attempt,
              checkRefs: endGame.served.checkRefs });
          }
        }
        pathsServedEndGame = endGame?.endGame ?? null;
        const projections = Object.freeze({ reversalPoint: factBundle.reversalPoint, buildsOnPrevious: factBundle.buildsOnPrevious,
          memoryDisclosure: factBundle.memoryDisclosure });
        const compositionBudget = servePolicy.compositionBudgets[run.compositionBudgetTier];
        if (pathsServed.segments.length === 0) {
          // Today's floor: nothing to serve, the components only, with its sealed cause (the persist then carries no composition).
          pathsServed = null;
          return Object.freeze({ terminal: "COMPONENTS_ONLY" as const, answerForm: null, factBundle,
            gateTrace: Object.freeze(["COMPONENTS_ONLY_DEFECT" as const]),
            conditionMarks: Object.freeze(factBundle.conditionMarks.includes("DEFECT") ? [...factBundle.conditionMarks] : [...factBundle.conditionMarks, "DEFECT"]),
            conformance: Object.freeze([]), coverageMode: "NOT_RUN" as const, segments: Object.freeze([]), compositionBudget, confidenceBand: null,
            bandCeiling: null, digest: null, loopRounds: Object.freeze([]), standingObjection: null, degradedDiversity: null, crashClass: "NO_ARTIFACT" as const,
            projections });
        }
        const segments = pathsServed.segments;
        const cited = new Set(segments.flatMap((segment) => [...segment.assertedNodeRefs]));
        const citedNodes = authoredNodeList.filter((node) => cited.has(node.nodeId));
        const ceiling = deriveBandCeiling({
          basis: { LOOKED_UP: citedNodes.filter((node) => node.wayOfKnowing === "LOOKED_UP").length,
            RAN: citedNodes.filter((node) => node.wayOfKnowing === "RAN").length,
            REASONING: citedNodes.filter((node) => node.wayOfKnowing === "REASONING").length },
          candidateConfidenceBand, row: servePolicy.bandCeiling
        });
        const checked = endGame !== null ? endGame.served.checked : written !== null && written.outcome === "READY";
        return Object.freeze({ terminal: "SERVED" as const, answerForm: Object.freeze({ kind: "VERDICT" as const, text: segments.map((segment) => segment.text).join("\n") }),
          factBundle,
          gateTrace: Object.freeze([pathsServed.attempt > 1 ? "RECOMPOSED_ONCE" as const : "COMPOSED" as const,
            ceiling.kind === "CAPPED" ? "BAND_CEILING_CAPPED" as const : "BAND_CEILING_PASS" as const, "SERVE" as const]),
          conditionMarks: Object.freeze([...factBundle.conditionMarks]),
          conformance: Object.freeze(segments.map((segment) => Object.freeze({ segmentId: segment.segmentId, state: "JUDGED" as const, conforms: checked }))),
          coverageMode: "EXHAUSTIVE" as const, segments, compositionBudget, confidenceBand: ceiling.confidenceBand, bandCeiling: ceiling.ceiling,
          digest: null, loopRounds: Object.freeze([]), standingObjection: null, degradedDiversity: null, crashClass: null, projections });
      };
      try {
        if (pathsServe !== null) result = await runnerStage("SERVE_GATE_CHAIN_FAILED", pathsServe);
        else result = await runnerStage("SERVE_GATE_CHAIN_FAILED", () => runServeGateChain({
      nodes: servedNodes,
      factBundle,
      compositionBudget: servePolicy.compositionBudgets[run.compositionBudgetTier],
      // T6 / S4-2: the mono-lineage cap and, on top of it, the declared
      // downgrade a disputed cross-maker review fires.
      candidateConfidenceBand,
      // T9: EVERY materialized node, with its number, its polarity relations,
      // its way of knowing and its marks. This list is the digest's membership.
      // The byte budget shortens the summaries, then each entry's shape; T9's
      // law as amended by Task M4 (spec §14.4.3) lets it drop membership at the
      // LAST rung only, only when every earlier rung is over budget, and the
      // drop is disclosed (the compressed mark, the owner's row).
      digestNodes,
      servedRootNodeId: servedRoot.nodeId,
      // T10/T11's numbers, derived BEFORE synthesis, handed to both roles so
      // the evaluator can check statement-label agreement against the label the
      // code produced rather than one the synthesizer asserted.
      codeLabel: Object.freeze({
        verdictLabel: verdictLabel.label,
        servedNodeId: servedRoot.nodeId,
        servedStrength: servedRootSelection.servedStrength,
        margin: servedRootSelection.margin.kind === "MEASURED" ? servedRootSelection.margin.value : null,
        registerVersion: verdictLabelControls.registerVersion
      }),
      // J8: the role refs and the loop bound are SEALED rows. Nothing here
      // defaults, derives or re-declares them.
      // A15: an assigned run names the members its seat caller will call first
      // (A16's 80-20 ordinal chooses between main and runner-up); the loop bound
      // stays the sealed row's.
      synthesisRoleControls: Object.freeze({
        // A16a: planned as round 1's site will be (`synthesisSeatOptions`), so a
        // resumed pass names the slot the ledger hands that site to.
        synthesizerRoleRef: seatBook.answerWriter === null
          ? synthesisRoles.synthesizerRoleRef
          : seatCaller.plan(seatBook.answerWriter, "COMPOSER:SYNTHESIZER", {
            ...synthesisSeatOptions("SYNTHESIZER", seatBook.answerWriter,
              synthesisCallSiteKey({ role: "SYNTHESIZER", stage: "INITIAL", round: 1 }))
          })?.providerRef
            ?? seatBook.answerWriter.main.providerRef,
        evaluatorRoleRef: seatBook.answerChecker === null
          ? synthesisRoles.evaluatorRoleRef
          : seatCaller.plan(seatBook.answerChecker, "POST_COMPOSE_R9:EVALUATOR", {
            ...synthesisSeatOptions("EVALUATOR", seatBook.answerChecker, synthesisCallSiteKey({ role: "EVALUATOR", round: 1 }))
          })?.providerRef
            ?? seatBook.answerChecker.main.providerRef,
        evaluatorLoopMaxRounds: synthesisRoles.evaluatorLoopMaxRounds
      })
    }, {
      /**
       * The SYNTHESIZER role call. Fresh context: the wire payload IS the
       * recorded request, so "no debate transcript beyond the named artifacts"
       * is a property of the bytes that leave this process, not a claim about
       * them. On a retry the request carries the prior evaluator objection
       * VERBATIM — the loop converges by feedback, never by accident.
       */
      synthesize: async (request: SynthesizerRequest) => {
        writerDigest ??= request.digest;
        const writerSiteKey = synthesisCallSiteKey({ role: "SYNTHESIZER", stage: request.stage, round: request.round });
        // A15: an assigned run's ANSWER_WRITER seat. The sealed ref is resolved ONLY without
        // one, against the claim-eligible set exactly as before (J8/J24): an assigned seat's
        // routes are never in `synthesisMakers` (`sealedRefRoles` leaves them out).
        const writerSeat = seatBook.answerWriter
          ?? legacySynthesisSeat("ANSWER_WRITER", resolveSynthesisRoleMaker(request.roleRef, "SYNTHESIZER"));
        const writerOptions = synthesisSeatOptions("SYNTHESIZER", writerSeat, writerSiteKey);
        // The member the seat asks first (the 80-20 ordinal, or the slot a resumed pass's
        // ledger prefers). A money refusal can only come from it (A16a: money never
        // switches), so it is the fallback's planned maker and this round's planned writer.
        const plannedWriter = seatCaller.plan(writerSeat, writerSiteKey, writerOptions) ?? writerSeat.main;
        const planned: ServeRoleMaker = plannedWriter;
        writerPlannedByRound.set(request.round, planned.providerRef);
        if (!writerAskedFirstByRound.has(request.round)) writerAskedFirstByRound.set(request.round, planned.providerRef);
        // The key the planned call is recorded under on this run (an assigned run's seat marker included; the member the seat
        // last called, after a runner-up switch): a backup writer answers at the same key.
        let writerPlannedKey = seatBook.assigned ? seatKeyOf(writerSiteKey, plannedWriter) : writerSiteKey;
        // Every member the seat call asks (its main, then its runner-up after a failure): when the call fails, none is a backup.
        const writerSeatAsked: string[] = [];
        // DL4-F4 / L4-F11: the packet used to be a bare instruction plus one
        // `JSON.stringify` of the whole request — the model-authored digest
        // summaries and the prior objection sat in the same compartment as the
        // engine's own `instructions`, with nothing saying which was which.
        // D2 + A17: ONE builder for the live call and moment:replay, in the question's language. Debate shape (spec §3.3
        // step 8; Task 5 binding note): a shaped run's writer is asked for about the row's answer length — every writer
        // call, first try and retries (each is a request through here); the checker's packet is never lengthed.
        const framed = buildSynthesisRolePrompt(request, run.argumentLanguageName, undefined, synthesisLength,
          shapeLanguage, readingLevel);
        const packet = framed.packet;
        /**
         * The draft as the engine reads it. Final review I-1: it is read INSIDE
         * the call each maker makes, so a cheaper maker's draft that this
         * reading refuses is that maker's content failure (`fallbackContentRefusal`).
         * The planned maker's refused draft goes to a writer of another company.
         */
        // All-steps format robustness (2026-10-12): the writer's classifier, remembered, so its accepted draft is read
        // again exactly as the classifier read it (the last tolerant repair depends on how the reply ended).
        // Problem 7 (2026-10-12): no score and no code token from this request's material in the prose.
        const writerWording = synthesisWordingIndex({ request, personTexts });
        const writerReading = rememberingAcceptedReply((content, reply) => classifyComposedContent(content, {
          digest: request.digest,
          servedNodes,
          exemptTokens: personIdTokens,
          wording: writerWording,
          // P2L Task 17: the question AND the lock — the reading drops the lock when the question is absent.
          questionLine: run.questionLine,
          ...shapeLanguageInput
        }, reply));
        const composedSegmentsOf = (content: string): readonly ComposedSegment[] => {
          const parsed = parseComposerOutput(content, writerReading.acceptedAs(content).reply);
          const segments = parsed.segments.map((segment) => {
            if (segment.segment_id === "memory:disclosure") {
              throw new TypedDomainError("COMPOSITION_CONTRACT_ERROR", "The memory disclosure segment id is reserved for the typed renderer");
            }
            return Object.freeze({
              segmentId: segment.segment_id,
              text: segment.text,
              loadBearing: false,
              // J23: a citation may name ANY node the digest carries, by the ref the
              // digest showed it under — its real id at rungs 0-5, its short ref at
              // the compact and spine rungs (Task M4) — and is mapped back to the
              // real id HERE, the one mapping point, before the sealed checks.
              // `"primary"` stays admissible as the served root's alias so sealed
              // prompts and fixtures written against the one-node set keep working;
              // an unknown ref is still a loud contract error.
              assertedNodeRefs: Object.freeze(segment.node_refs.map((ref) => composedNodeIdOf({
                ref,
                digest: request.digest,
                servedRootNodeId: servedRoot.nodeId,
                servedNodes
              }))),
              servedNumberRefs: Object.freeze([...segment.served_number_refs])
            });
          });
          // The sealed chain refuses repeated segment ids with this same code;
          // read here first, so a draft that repeats one is that maker's content
          // failure: a fallback's ends its search, the planned maker's goes to a backup writer.
          if (new Set(segments.map((segment) => segment.segmentId)).size !== segments.length) {
            throw new TypedDomainError("COMPOSITION_CONTRACT_ERROR", "Composed segment ids must be stable and unique");
          }
          return segments;
        };
        // Task M3 (spec §14.4.2): refused for MONEY, this SAME request — call
        // site, framed prompt, bound — is offered to the cheaper claim-eligible
        // makers; only the provider changes, and the seam decides what fits.
        // M3 review polish: the planned CHECKER's maker is offered last, so the
        // cheapest fallback writer is not the maker that will check its draft
        // whenever another maker fits. Paid plans S1a: the planned call is the
        // SEAT (main or runner-up, the backup on a cap now or an outage after
        // retries, R4), and the fallback wraps it, so a money refusal — which the
        // seat caller never switches on (A16a) — still reaches the cheaper makers.
        // A planned draft refused after every repair goes to a writer of another
        // company than the writer's and the round's checker's (`callServeRoleWithBackups`).
        const served = await whileServing(() => callServeRoleWithBackups({
          role: "SYNTHESIZER",
          backups: answerBackupsOf(writerSiteKey, plannedCheckerRef(request.round), request.round),
          backupCallSiteKey: () => writerPlannedKey,
          seatFailedRefs: () => writerSeatAsked,
          planned,
          claimEligible: synthesisMakers,
          prices: servePrices,
          // Run resilience (spec 2026-10-12, fix (a)): a writer that sits out hands the round on (ROLE_UNAVAILABLE).
          ...(sitOut === null ? {} : { sitOut }),
          preferNot: plannedCheckerRef(request.round),
          call: async (maker, call) => {
            if (maker === planned) {
              const answered = await callSynthesisRole(() => seatCaller.callSeat({
                seat: writerSeat,
                callSiteKey: writerSiteKey,
                ...writerOptions,
                call: (member, callSiteKey) => {
                  writerPlannedKey = callSiteKey;
                  writerSeatAsked.push(member.providerRef);
                  return member.provider.call({ ...call, callSiteKey, providerRef: member.providerRef });
                }
              }), { role: "SYNTHESIZER", callSiteKey: writerSiteKey }, "COMPOSITION_CONTRACT_ERROR");
              // A backup switch is not a fallback: the member that answered is this round's planned writer.
              writerPlannedByRound.set(request.round, answered.member.providerRef);
              return Object.freeze({
                response: answered.value,
                recordedKey: answered.callSiteKey,
                servedRef: answered.member.providerRef,
                composedSegments: composedSegmentsOf(answered.value.content)
              });
            }
            const response = await callSynthesisRole(() => maker.provider.call(call),
              { role: "SYNTHESIZER", callSiteKey: call.callSiteKey }, "COMPOSITION_CONTRACT_ERROR");
            return Object.freeze({
              response, recordedKey: call.callSiteKey, servedRef: maker.providerRef, composedSegments: composedSegmentsOf(response.content)
            });
          },
          onFallbackFailure: fallbackContentRefusal,
          request: {
            runId: run.runId,
            subjectItemId: claimed.workItemId,
            // CALL SITE vs ROLE. The `role` is the T9 identity making the call;
            // the call-site KEY names the SLOT in the serve chain, and
            // `core.read_terminal_recorded_facts` (migrations/0049) counts
            // `COMPOSER:%` into `composer_calls`, which five battery-row
            // PREDICATES read as `>= 1`. T9 moved WHO calls and WHAT is asked,
            // not where the slot is, so the prefix stays and the role is named
            // inside it. Renaming the slots needs a migration that redefines
            // that function — filed as a follow-up, not smuggled in here.
            // A15: a seat call appends the seat marker; the prefix stays.
            callSiteKey: writerSiteKey,
            role: "SYNTHESIZER",
            lane: "served",
            modelRole: "ANSWER_WRITER",
            // W10/3: the SYNTHESIZER's own sealed bound. It used to be
            // `composerBound` — an organ T9 retired — which is how the longest
            // generation in the system ended up with a 60-second clock while the
            // judge, answering about ONE node, had 180.
            // Debate shape (spec §3.3 step 8): max(the sealed bound, the row's writer bound) — never under the sealed one;
            // the sealed bound itself, the same object, on today's run (`shapeWriterBound`).
            bound: guidedCallBound(shapeWriterBound(settings.synthesisRolePolicy.synthesizerBound,
              shapeRun === null ? null : shapeRun.shape.writerBound), "answer_writer", lengthGuidance),
            contractHash: settings.composerContractHash,
            // Length guidance: the writer is told its target, so its words are recorded beside what it wrote.
            ...(lengthGuidance === null ? {} : { guidedWords: lengthGuidance.steps.answer_writer }),
            providerRef: planned.providerRef,
            packet,
            // Task M4 review fix I-1: the schema, then the prose and the cited refs.
            classifyContent: writerReading.classifyContent,
            buildRepairPacket: (rejected) => buildComposedRepairPacket(framed, rejected)
          }
        }));
        const { response, recordedKey: synthesizerCallSiteKey, servedRef: writerServedRef, composedSegments } = served.result;
        if (served.movedFor === "ROLE_UNAVAILABLE") writerUnavailableByRound.set(request.round, writerServedRef);
        // A backup writer is this round's planned writer on the owner's row, as a seat's backup switch is.
        if (served.movedFor === "BACKUP") {
          writerBackupByRound.set(request.round, writerServedRef);
          writerPlannedByRound.set(request.round, writerServedRef);
        }
        const renderedMemory = renderMemorySentence(factBundle.memoryDisclosure);
        validateMemorySentence(factBundle.memoryDisclosure, renderedMemory);
        const partitioned = partitionServedSegments(composedSegments, renderedMemory);
        finalSegments = partitioned.persistedSegments;
        compositionRawArtifactRef = response.rawArtifactRef;
        // `serve_state` reads this: round 1 COMPOSED, a later round
        // RECOMPOSED_ONCE. The loop round IS the composition attempt now.
        compositionAttempt = request.round;
        servedDrafts.set(response.rawArtifactRef, Object.freeze({
          segments: partitioned.persistedSegments,
          round: request.round,
          providerRef: writerServedRef
        }));
        // The checker's `preferNot` reads the REAL writer, after a backup switch too.
        draftWriterByRound.set(request.round, writerServedRef);
        // M3 review polish: an empty draft is what the sealed chain answers with
        // SYNTHESIS_NO_ARTIFACT, its first check on every draft; it ends the loop
        // (kept on a complete round), so the owner's record names it. The
        // composition schema requires a segment, so today nothing reaches this.
        if (partitioned.conformanceSegments.length === 0) {
          servePhaseFailure = new TypedDomainError(
            "SYNTHESIS_NO_ARTIFACT",
            `The synthesizer returned no segment to serve at ${synthesizerCallSiteKey}`
          );
        }
        return {
          candidate: partitioned.conformanceSegments,
          // codex r1 B2: the RECORDED artifact for THIS round. `compositionRawArtifactRef`
          // is overwritten by the next round, so the retry's back-reference has to be
          // the per-round value taken here, never that field read later.
          candidateRef: response.rawArtifactRef,
          // codex r3 B2: the producer identity travels with the reference, and
          // `persist` checks the pair against the ledger before committing. It is
          // the key the call was RECORDED under (a seat marker on a seat call, bare
          // on a fallback).
          candidateCallSiteKey: synthesizerCallSiteKey
        };
      },
      /**
       * The EVALUATOR role call. It replaces BOTH retired provider limbs —
       * per-segment conformance and post-compose R9 — because both are now
       * objection criteria rather than terminals, and one grader that sees the
       * whole candidate can weigh them against each other.
       */
      evaluate: async (request: EvaluatorRequest) => {
        const checkerSiteKey = synthesisCallSiteKey({ role: "EVALUATOR", round: request.round });
        const checkerSeat = seatBook.answerChecker
          ?? legacySynthesisSeat("ANSWER_CHECKER", resolveSynthesisRoleMaker(request.roleRef, "EVALUATOR"));
        // The round's writer always answered before its checker is asked; the planned writer names it otherwise.
        const draftWriterRef = draftWriterByRound.get(request.round) ?? writerPlannedByRound.get(request.round) ?? null;
        const anotherCompanyChecks = draftWriterRef === null ? () => true : mayCheckDraftOf(draftWriterRef);
        /**
         * THE DRAFT'S OWN COMPANY ONLY AS THE LAST RESORT. A checker of another company than the draft's real writer is always
         * preferred, on every route below. Only when, as this site starts asking, no AI of another company may check at all
         * (each one of the checker's seat and of the run's line-up sits out, is behind a halted gate, or is not on the panel), the
         * check goes as it went before that rule: to the member the site's own routes reach, the draft's own company included,
         * one call, and it is told: the owner's row when the checker is the writer's very ref (DEGRADED-DIVERSITY where the run
         * marks it), the disclosure line ANSWER_CHECKER_SAME_COMPANY when it is another model of the writer's company.
         * A draft checked by its own company and marked is better than one nobody checked; but never when another company could
         * check: then the other companies are asked (the backups at most two), and with none of them answering the round ends
         * with no checker. A money stop, the attempt ceiling, the month wall or a stopped run never makes a company ineligible.
         */
        /**
         * The checker's backups at this site: of neither the draft's real writer's company nor the planned checker's; when those are
         * one company (a cheaper maker for money, a member that sat out or a seat's runner-up wrote it), not the company of the writer
         * the round asked first either, so a site never asks a backup of a company that holds one of its two roles.
         */
        const checkerBackupsFor = (plannedRef: string): AnswerBackups => answerBackupsOf(checkerSiteKey, draftWriterRef ?? plannedRef, request.round,
          draftWriterRef !== null && answerMakerOf(draftWriterRef) !== null && answerMakerOf(draftWriterRef) === answerMakerOf(plannedRef)
            ? [writerAskedFirstByRound.get(request.round)].filter((ref): ref is string => ref !== undefined) : []);
        // Eligible: exactly the AIs of another company this site's routes could ask: a member of the checker's seat that does not
        // sit out, or else the first backup the backups would ask (with no such seat member, the planned call is the seat's main,
        // barred, and only the backups can reach another company).
        const anotherCompanyEligible = draftWriterRef === null || answerMakerOf(draftWriterRef) === null
          || membersOf(checkerSeat).some((member) => sitOut?.sitsOut(member.providerRef) !== true && anotherCompanyChecks(member))
          || answerBackupWouldAsk("EVALUATOR", checkerBackupsFor(checkerSeat.main.providerRef), checkerSeat.main.providerRef);
        const mayCheck = anotherCompanyEligible ? anotherCompanyChecks : () => true;
        // The seat's own rules, and never a member of the draft writer's company while another may check: not first, not as the
        // runner-up after a failure.
        const seatOptions = synthesisSeatOptions("EVALUATOR", checkerSeat, checkerSiteKey);
        const checkerOptions = { ...seatOptions, eligible: (member: SeatMember) => seatOptions.eligible(member) && mayCheck(member),
          fair: (candidate: SeatIdentity) => mayCheck(candidate) };
        const plannedChecker = seatCaller.plan(checkerSeat, checkerSiteKey, checkerOptions);
        // No member of the seat may check this draft: the planned call is never sent, and the backups take the round.
        const checkerBarred = plannedChecker === null;
        const planned: ServeRoleMaker = plannedChecker ?? checkerSeat.main;
        checkerPlannedByRound.set(request.round, planned.providerRef);
        // The key the planned call is recorded under on this run (see the writer's): a backup checker answers at the same key.
        let checkerPlannedKey = seatBook.assigned ? seatKeyOf(checkerSiteKey, plannedChecker ?? checkerSeat.main) : checkerSiteKey;
        // Every member the seat call asks (see the writer's): when the call fails, none is a backup.
        const checkerSeatAsked: string[] = [];
        const framed = buildSynthesisRolePrompt(request, run.argumentLanguageName, undefined, checkerLength, shapeLanguage,
          readingLevel);
        const packet = framed.packet;
        /**
         * The verdict as the engine reads it, its coherence included (the loop
         * checks it again, unchanged). Final review I-1: read INSIDE the call
         * each maker makes, like the writer's draft, so a cheaper checker whose
         * verdict this reading refuses has left nothing to serve.
         */
        // All-steps format robustness (2026-10-12): remembered as the writer's is.
        const checkerReading = rememberingAcceptedReply((content, reply) => classifyEvaluatorContent(content, reply, run.questionLine, shapeLanguage));
        const evaluatorVerdictOf = (content: string): EvaluatorVerdict => {
          const parsed = parseEvaluatorOutput(content, checkerReading.acceptedAs(content).reply);
          return assertEvaluatorVerdict(Object.freeze({
            satisfied: parsed.satisfied,
            objection: parsed.objection,
            criteria: Object.freeze({
              fairnessToLosers: parsed.criteria.fairness_to_losers,
              statementLabelAgreement: parsed.criteria.statement_label_agreement,
              noOverstatement: parsed.criteria.no_overstatement,
              restatement: parsed.criteria.restatement,
              citationTracing: parsed.criteria.citation_tracing
            })
          }));
        };
        // Task M3 (spec §14.4.2): the checker's cost fallback prefers a maker
        // other than the one that wrote the draft it checks — the member that
        // REALLY wrote it — and takes that one only when nothing else fits (the
        // disclosure row records it, R9). The planned call is the SEAT (S1a).
        // A planned verdict refused after every repair goes to a checker of another
        // company than the draft's real writer's and the checker's (`callServeRoleWithBackups`).
        const served = await whileServing(() => callServeRoleWithBackups({
          role: "EVALUATOR",
          backups: checkerBackupsFor(planned.providerRef),
          backupCallSiteKey: () => checkerPlannedKey,
          seatFailedRefs: () => checkerSeatAsked,
          planned,
          claimEligible: synthesisMakers,
          prices: servePrices,
          // Run resilience (fix (a)): a checker that sits out hands the round on (ROLE_UNAVAILABLE).
          ...(sitOut === null ? {} : { sitOut }),
          preferNot: draftWriterByRound.get(request.round) ?? null,
          // A cheaper maker for money is never of the draft writer's company either: none left, the money stop travels.
          barred: (maker) => !mayCheck(maker),
          call: async (maker, call) => {
            if (maker === planned) {
              if (checkerBarred) {
                throw new TypedDomainError(ANSWER_CHECKER_IS_WRITER_COMPANY, `No member of the checker's seat may check the draft at ${checkerSiteKey}`);
              }
              const answered = await callSynthesisRole(() => seatCaller.callSeat({
                seat: checkerSeat,
                callSiteKey: checkerSiteKey,
                ...checkerOptions,
                call: (member, callSiteKey) => {
                  checkerPlannedKey = callSiteKey;
                  checkerSeatAsked.push(member.providerRef);
                  return member.provider.call({ ...call, callSiteKey, providerRef: member.providerRef });
                }
              }), { role: "EVALUATOR", callSiteKey: checkerSiteKey }, "EVALUATOR_CONTRACT_ERROR");
              checkerPlannedByRound.set(request.round, answered.member.providerRef);
              return Object.freeze({
                response: answered.value,
                recordedKey: answered.callSiteKey,
                servedRef: answered.member.providerRef,
                verdict: evaluatorVerdictOf(answered.value.content)
              });
            }
            const response = await callSynthesisRole(() => maker.provider.call(call),
              { role: "EVALUATOR", callSiteKey: call.callSiteKey }, "EVALUATOR_CONTRACT_ERROR");
            return Object.freeze({ response, recordedKey: call.callSiteKey, servedRef: maker.providerRef, verdict: evaluatorVerdictOf(response.content) });
          },
          onFallbackFailure: fallbackContentRefusal,
          request: {
            runId: run.runId,
            subjectItemId: claimed.workItemId,
            // Same contract as the synthesizer's key above: `POST_COMPOSE_R9:%`
            // feeds `r9_calls`, which the R9 battery row prints in its executed
            // check ref. The evaluator IS the restatement check now, so the slot
            // is still occupied and the ref still names something that happened.
            callSiteKey: checkerSiteKey,
            role: "EVALUATOR",
            lane: "served",
            modelRole: "ANSWER_CHECKER",
            // W10/3: the EVALUATOR's own sealed bound, formerly CONFORMANCE's.
            bound: guidedCallBound(settings.synthesisRolePolicy.evaluatorBound, "answer_checker", lengthGuidance),
            contractHash: settings.conformanceContractHash,
            // Length guidance: the checker is told its own target, so its words are recorded beside what it wrote.
            ...(lengthGuidance === null ? {} : { guidedWords: lengthGuidance.steps.answer_checker }),
            providerRef: planned.providerRef,
            packet,
            classifyContent: checkerReading.classifyContent,
            buildRepairPacket: (rejected) => buildSchemaRepairPacket(framed, rejected)
          }
        }));
        const { response, recordedKey: evaluatorCallSiteKey, servedRef: checkerServedRef, verdict } = served.result;
        // The last resort with another model of the draft writer's own company: told here, since the owner's row says "same" of
        // one ref only.
        const writerCompany = draftWriterRef === null || checkerServedRef === draftWriterRef ? null : answerMakerOf(draftWriterRef);
        if (writerCompany !== null && answerMakerOf(checkerServedRef) === writerCompany) {
          (settings.serveDisclosure?.log ?? logServeDisclosure)(ANSWER_CHECKER_SAME_COMPANY, { runId: run.runId, round: request.round,
            callSiteKey: evaluatorCallSiteKey, writerModel: draftWriterRef, checkerModel: checkerServedRef, maker: writerCompany });
        }
        if (served.movedFor === "ROLE_UNAVAILABLE") checkerUnavailableByRound.set(request.round, checkerServedRef);
        // A backup checker is this round's planned checker on the owner's row, as a seat's backup switch is.
        if (served.movedFor === "BACKUP") {
          checkerBackupByRound.set(request.round, checkerServedRef);
          checkerPlannedByRound.set(request.round, checkerServedRef);
        }
        conformanceRawArtifactRefs.push(response.rawArtifactRef);
        servedChecks.set(response.rawArtifactRef, checkerServedRef);
        return Object.freeze({
          verdict,
          // J29: the evaluator's own recorded artifact, so the round's verdict
          // and objection resolve through `ledger.raw_artifact` rather than
          // being duplicated into a second plaintext table.
          verdictRef: response.rawArtifactRef,
          verdictCallSiteKey: evaluatorCallSiteKey
        });
      },
      applyBandCeiling: ({ basis, candidateConfidenceBand: band }) => deriveBandCeiling({
        basis,
        candidateConfidenceBand: band,
        row: servePolicy.bandCeiling
      })
        }));
      } catch (error) {
        const stop = envelopeStopKind(error);
        if (stop === null) throw error;
        // The gateway REFUSED a next provider call, so the question here is
        // whether one more attempt fits — not whether the run has overspent.
        // Asking with the pending attempt counted is what makes this context
        // stop sharing J28's branch: at `consumed == max` a completed run is
        // WITHIN and keeps its answer, while this refused attempt is a
        // HARD_STOP and gets the ruled components-only terminal instead of a
        // rethrow that produced no envelope record at all.
        //
        // V-28: a MONEY refusal asks neither of those questions. The run may
        // have dozens of attempts left and still be unable to pay for one, so
        // the pending attempt is 0 (it would be a falsehood about the attempt
        // ledger) and the hard stop is asserted on its own footing.
        // RE-REVIEW C3: which question this stop asks is a named decision, so a
        // third stop kind added tomorrow cannot quietly fall to the attempt
        // branch the way USAGE did.
        const asked = envelopeStopPendingAttempts(stop);
        const exhausted = await evaluateEnvelope(asked.pendingModelAttempts, asked.forceHardStop);
        // NO restatement conjunct. F4 / goal 248-251: the protected-core guard
        // was keyed on R9's gate-hood and is KNOWINGLY RETIRED with it, so the
        // envelope terminal fires on HARD_STOP whenever no served statement
        // exists yet, INDEPENDENT OF RESTATEMENT STATUS. The status is observed
        // and disclosed as a condition mark instead of deciding the terminal.
        // The two changes are orthogonal and both stand: T17B's `pendingModelAttempts`
        // fixes WHICH question is asked, F4 removes a guard from the answer.
        if (exhausted.kind !== "HARD_STOP") throw error;
        result = await makeEnvelopeTerminal(exhausted, stop);
      }
      // Task M3 (spec §14.4.2): the answer serves the chain's LAST round, and
      // after a kept round that is not the last draft written. The persist takes
      // that round's own draft, artifact and attempt, never a later draft its
      // checker did not read — and, for a result that serves NO round (a crash
      // class the chain returned after a draft was written, e.g. round 1's
      // checker transport dying), no draft at all. With a stale draft attached
      // the sealed persist wrote the composed text and then a conformance record
      // with the crash result's coverage mode `NOT_RUN`, which the database's
      // CHECK refuses (`serve.conformance_record.coverage_mode IN
      // ('EXHAUSTIVE','SAMPLED')`, 23514): ANSWER_PERSIST_FAILED, and the whole
      // run failed instead of ending components-only / DEFECT.
      const servedRound = result.loopRounds.at(-1);
      // V4 start step, Task 54: a path debate's main answer (or its paths' lines) is served as composed above, its writer's reply the
      // composition's artifact and its checker's replies the conformance's; the floor and the envelope's stop serve none.
      // (Set inside `pathsServe`, which control flow does not follow.)
      const pathsComposed = pathsServed as PathsServed | null;
      if (pathsComposed !== null && result.terminal === "SERVED") {
        finalSegments = pathsComposed.segments;
        compositionRawArtifactRef = pathsComposed.artifactRef;
        compositionAttempt = pathsComposed.attempt;
        conformanceRawArtifactRefs.splice(0, conformanceRawArtifactRefs.length, ...pathsComposed.checkRefs);
      } else if (servedRound === undefined) {
        finalSegments = [];
        compositionRawArtifactRef = null;
        compositionAttempt = 0;
        conformanceRawArtifactRefs.length = 0;
      } else {
        const draft = servedDrafts.get(servedRound.candidateRef);
        if (draft === undefined || draft.round !== servedRound.round) {
          throw new TypedDomainError(
            "SERVE_DRAFT_UNRESOLVED",
            `The served round ${String(servedRound.round)} names a draft this run's writer did not record`
          );
        }
        finalSegments = draft.segments;
        compositionRawArtifactRef = servedRound.candidateRef;
        compositionAttempt = draft.round;
      }
      if (!result.conditionMarks.includes("DEFECT") && !result.conditionMarks.includes("ENVELOPE_EXHAUSTED")) {
        const finalEnvelopeDecision = await evaluateEnvelope();
        if (finalEnvelopeDecision.kind === "HARD_STOP") {
          result = await makeEnvelopeTerminal(finalEnvelopeDecision);
        } else {
          await recordEnvelope(finalEnvelopeDecision);
        }
      }
    }
    // Task M2 (spec §14.4.1): a stop while arguing no longer decides the
    // terminal, but it stays on the record of the answer, so the honesty drawer
    // still says the debate was cut short and which bound cut it.
    const runBodyStopRecord = runBodyStopDisclosure({
      runBodyBudgetStop,
      resultConditionMarks: result.conditionMarks,
      runId: run.runId,
      servedRootNodeId: servedRoot.nodeId
    });
    if (runBodyStopRecord !== null) {
      conditionMarkRecords = Object.freeze([...conditionMarkRecords, runBodyStopRecord]);
      result = { ...result, conditionMarks: Object.freeze([...result.conditionMarks, runBodyStopRecord.mark]) };
    }
    // Task M3 (spec §14.4.2): a round kept after a spend stop on an
    // answer-writing call is served, and the stop rides it the same way. When
    // the arguing was stopped too, the record above already names a bound.
    const servePhaseStopRecord = servePhaseStopDisclosure({
      servePhaseFailure,
      keptRounds: result.loopRounds.length,
      resultConditionMarks: result.conditionMarks,
      runId: run.runId,
      servedRootNodeId: servedRoot.nodeId
    });
    if (servePhaseStopRecord !== null) {
      conditionMarkRecords = Object.freeze([...conditionMarkRecords, servePhaseStopRecord]);
      result = { ...result, conditionMarks: Object.freeze([...result.conditionMarks, servePhaseStopRecord.mark]) };
    }
    // The served number is the POSITION node's final strength — selected by
    // node identity, never by array position (a multi-node graph reorders).
    const strength = propagation.strengths.find((row) => row.nodeId === servedRoot.nodeId);
    if (strength === undefined) throw new TypedDomainError("EMPTY_PROPAGATION", run.runId);
    const terminalEvaluator = settings.resolveTerminalActivations;
    if (terminalEvaluator === undefined) {
      throw new TypedDomainError(
        "TERMINAL_ACTIVATION_EVALUATOR_UNRESOLVED",
        "Run completion cannot manufacture activation results for outstanding WAIT rows"
      );
    }
    const current = await runnerStage(
      "TERMINAL_STATE_READ_FAILED",
      () => this.#runs.readCurrentState(run.runId)
    );
    const resolutions = await runnerStage("TERMINAL_ACTIVATION_EVALUATION_FAILED", () => terminalEvaluator({
      runId: run.runId,
      waitingRows: current.activations.filter((row) => row.state === "WAIT").map((row) => row.batteryRowId),
      completion: Object.freeze({
        kind: "ANSWER_RECORD_PERSIST",
        servedNodeIds: Object.freeze([servedRoot.nodeId]),
        servedNumberPlanned: compositionEvidenceRequired(result)
      })
    }));
    await runnerStage(
      "TERMINAL_ACTIVATION_DRAIN_FAILED",
      () => this.#runs.drainWaitsForCompletion(run.runId, resolutions)
    );
    // DR-139(4): every row ACTIVE at terminal whose owed check has no recorded
    // execution rides the served answer as a typed loud condition mark naming
    // that check. Executing owed checks at terminal is the ruled follow-up,
    // out of TERM-01.
    const owedChecks = resolutions.filter(
      (resolution) => resolution.state === "ACTIVE" && (resolution.executedCheckRef ?? null) === null
    );
    if (owedChecks.length > 0) {
      conditionMarkRecords = Object.freeze([
        ...conditionMarkRecords,
        ...owedChecks.map((resolution): ConditionMarkRecord => Object.freeze({
          mark: "OWED-CHECK-UNEXECUTED",
          scope: "answer",
          subjectRef: resolution.batteryRowId,
          reason: `DR-139(4): ${resolution.batteryRowId} is ACTIVE at run completion and its owed check has no recorded execution`,
          liftPath: null,
          servedRootRule: null,
          affectedNodeIds: [servedRoot.nodeId]
        }))
      ]);
      if (!result.conditionMarks.includes("OWED-CHECK-UNEXECUTED")) {
        result = { ...result, conditionMarks: Object.freeze([...result.conditionMarks, "OWED-CHECK-UNEXECUTED"]) };
      }
    }
    // DR-141(2): whenever the terminal evaluation consulted the DR-021
    // knob-10 question-type fallback, its travelling label rides the served
    // answer — one named record per consulting battery row.
    const typeFallbackRows = resolutions.filter((resolution) => resolution.typeFallbackConsulted === true);
    if (typeFallbackRows.length > 0) {
      conditionMarkRecords = Object.freeze([
        ...conditionMarkRecords,
        ...typeFallbackRows.map((resolution): ConditionMarkRecord => Object.freeze({
          mark: "UNRESOLVED-TYPE-FALLBACK",
          scope: "answer",
          subjectRef: resolution.batteryRowId,
          reason: `DR-021 knob 10 · DR-141(2): ${resolution.batteryRowId} was evaluated through the factual question-type fallback because no recorded type resolution exists`,
          liftPath: null,
          servedRootRule: null,
          affectedNodeIds: [servedRoot.nodeId]
        }))
      ]);
      if (!result.conditionMarks.includes("UNRESOLVED-TYPE-FALLBACK")) {
        result = { ...result, conditionMarks: Object.freeze([...result.conditionMarks, "UNRESOLVED-TYPE-FALLBACK"]) };
      }
    }
    // T11 / confirm-item 6: an answer whose label was derived without a complete
    // basis says so ON THE ANSWER. The derivation itself happened before
    // composition; the disclosure is attached HERE, where the terminal is known,
    // because only a terminal that carries a served number carries a label —
    // exactly the pattern the owed-check and type-fallback disclosures use.
    // The SAME predicate serve uses for a usable verdict basis: a served number
    // on a SERVED or DOWNGRADED terminal. Anything else projects unavailability
    // and carries no label, so a basis mark there would name a label nobody was
    // shown. serve stops loudly if this and its own predicate ever disagree.
    const answerCarriesLabel = compositionEvidenceRequired(result)
      && (result.terminal === "SERVED" || result.terminal === "DOWNGRADED");
    if (answerCarriesLabel && verdictLabel.marks.length > 0) {
      conditionMarkRecords = Object.freeze([
        ...conditionMarkRecords,
        Object.freeze({
          mark: LABEL_BASIS_INCOMPLETE_MARK,
          scope: "answer",
          subjectRef: servedRoot.nodeId,
          reason: `The three-state label was derived without ${verdictLabel.basisAbsence.map((limb) => limb === "MARGIN"
            ? "a margin (no runner-up root exists to measure one against)"
            : "a disagreement measure (the winning root's panel returned fewer than two parseable judgements)").join(" and without ")}; the label is CONTESTED because a basis this thin can never print SUPPORTED`,
          liftPath: verdictLabel.basisAbsence.includes("MARGIN")
            ? "Run a second maker so a rival root exists to measure a margin against"
            : "Restore a second parseable panel judgement on the served root",
          servedRootRule: null,
          affectedNodeIds: [servedRoot.nodeId]
        } satisfies ConditionMarkRecord)
      ]);
      if (!result.conditionMarks.includes(LABEL_BASIS_INCOMPLETE_MARK)) {
        result = { ...result, conditionMarks: Object.freeze([...result.conditionMarks, LABEL_BASIS_INCOMPLETE_MARK]) };
      }
    }
    /**
     * Model scorecard A16c (R4/R6; controller carries 8, 9, 12, 13 and 15) —
     * every stand-in this answer's content came from is disclosed ON THE ANSWER,
     * whatever the terminal: this point is reached by the envelope, crash and
     * served paths alike (the owed-check pattern above).
     *
     * WHO answered is exact here although it is read off this pass: a resumed
     * pass re-authors every site (node ids are rebuilt, so no earlier answer is
     * reused), and the ledger decided who this pass asked — the slot an earlier
     * pass's switch left the site with is preferred, a spent one is handed over
     * — so a switch made on an earlier pass still shows as its stand-in answering
     * here, counted once (carry 13). A role whose pinned seats were all absent
     * counts when the debaters answered any of its calls (carry 8d). Plain words
     * only (carry 15); the internals rode the progress stream.
     */
    const backupRecords = backupModelUsedRecords({
      answers: seatCaller.backupAnswers(),
      fallbackRoles: fellBackRoles.filter((role) => seatCaller.answered(role).length > 0),
      // R22 (owner ruling 2026-10-30): every position a spare debater wrote after its seat's answer was refused.
      spareAnswers
    }, servedRoot.nodeId);
    // An AI of another company checked the answer one company wrote: its record no longer says that none did.
    if (oneCompany && answerCheckerRef !== null && !run.discoveredPanel.some((member) => member.provider_ref === answerCheckerRef)) {
      const kept = withoutOneCompanyRecords({ conditionMarks: result.conditionMarks, records: conditionMarkRecords });
      conditionMarkRecords = kept.records;
      result = { ...result, conditionMarks: kept.conditionMarks };
    }
    if (backupRecords.length > 0) {
      conditionMarkRecords = Object.freeze([...conditionMarkRecords, ...backupRecords]);
      if (!result.conditionMarks.includes(BACKUP_MODEL_USED_MARK)) {
        result = { ...result, conditionMarks: Object.freeze([...result.conditionMarks, BACKUP_MODEL_USED_MARK]) };
      }
    }
    /**
     * A16c (carry 9) — on an assigned run DEGRADED-DIVERSITY follows the writer
     * and checker that ACTUALLY answered: the ledger's seat-marked rows, read by
     * the ACTOR on each row (carry 14a), for exactly the artifacts this answer's
     * rounds cite — so a writer an earlier pass switched to and this pass asked
     * again counts, and a discarded pass's rounds never do. A crash answer is
     * left alone (W2). The legacy run keeps the sealed-ref rule.
     *
     * Fix round 1 (Minor 5): a failure of this READ is reported as the
     * terminal-state read it is — the stage the runner already uses for the
     * run's recorded state at terminal (`TERMINAL_STATE_READ_FAILED`, above) —
     * never as a persist failure: nothing has been persisted yet. No new code.
     */
    if (seatBook.assigned && result.crashClass === null) {
      const actorByArtifact = new Map<string, string>();
      for (const contractHash of [settings.composerContractHash, settings.conformanceContractHash]) {
        const rows = await runnerStage("TERMINAL_STATE_READ_FAILED", () => this.#ledger.readSeatMarkedModelCalls({
          runId: run.runId, workItemId: claimed.workItemId, contractHash
        }));
        for (const row of rows) {
          if (row.outcome === "OK" && row.artifactRef !== null) actorByArtifact.set(row.artifactRef, row.actorRef);
        }
      }
      const actorsOf = (artifactRefs: readonly string[]): readonly string[] => artifactRefs.flatMap((ref) => {
        const actor = actorByArtifact.get(ref);
        return actor === undefined ? [] : [actor];
      });
      result = withEffectiveDegradedDiversity(result, effectiveSynthesisCollapse(
        actorsOf(result.loopRounds.map((round) => round.candidateRef)),
        actorsOf(result.loopRounds.map((round) => round.verdictRef))
      ));
    }
    // Task M5 (spec §14.4.4): an answer that still ends COMPONENTS_ONLY keeps the
    // label derived above as its FLOOR, on the owner's row, with the position
    // the label rests on and the sealed cause. The sealed persist below is
    // handed no basis for it: the answer stays components-only.
    const floor = serveFloorOf({
      terminal: result.terminal,
      crashClass: result.crashClass,
      label: verdictLabel.label,
      leadingNodeId: servedRoot.nodeId
    });
    const persisted = await runnerStage("ANSWER_PERSIST_FAILED", () => this.#serve.persist({
      runId: run.runId,
      workItemId: claimed.workItemId,
      synthesisCheckRequest: true,
      factBundleVersion: settings.factBundleVersion,
      factBundleContentHash: hash(factBundle),
      factBundle,
      result,
      segments: finalSegments,
      compositionRawArtifactRef,
      compositionAttempt,
      conformanceRawArtifactRefs,
      conditionMarkRecords,
      servedNumber: compositionEvidenceRequired(result) ? {
        numberRef: "number:final-strength",
        value: strength.strength,
        numberKind: settings.propagationNumberKind,
        sourceRef: servedRoot.provenanceRef,
        producer: settings.propagationProducer,
        replayHandle,
        propagationRunId
      } : null,
      // Engine 2 (R2b): the label record, the comparing judges' or (V4 start step, Task 54) a path debate's main trust word's;
      // an answer that carries no label passes none.
      ...(answerCarriesLabel ? { judgesDerivation: verdictLabel } : {})
      // The final answer is never left out; a save that fails stops the debate, its row naming the real cause and place.
    }));
    // Task M3 (spec §14.4.5): the owner-side disclosure row, once, after the
    // sealed persist, for every answer. It can never change the answer: the
    // writer logs a failure by code and carries on.
    const answeredRound = result.loopRounds.at(-1);
    const disclosureRecorded = await this.#recordServeDisclosure({ runId: run.runId, answerId: persisted.answerId }, () => buildServeDisclosureRecord({
      answerId: persisted.answerId,
      answerVersion: persisted.answerVersion,
      runId: run.runId,
      // Paid plans S1a: a backup switch is disclosed by BACKUP-MODEL-USED and the
      // ledger's switch records; only a money fallback leaves planned ≠ served (0076).
      // An AI of another company that wrote or checked the served round after the planned
      // one's reply was refused is that role's planned AI here (`plannedAfterAnswerBackups`).
      planned: plannedAfterAnswerBackups(seatBook.assigned && answeredRound !== undefined
        ? {
            writerRef: plannedRoleRef(writerPlannedByRound.get(answeredRound.round), "writer"),
            checkerRef: plannedRoleRef(checkerPlannedByRound.get(answeredRound.round), "checker")
          }
        // Role rotation, Task 11: a rotated run plans its pin's refs, so a stand-in is disclosed as a fallback.
        : rotationPin === null
          ? { writerRef: synthesisRoles.synthesizerRoleRef, checkerRef: synthesisRoles.evaluatorRoleRef }
          : { writerRef: rotationPin.answerWriter.providerRef, checkerRef: rotationPin.answerChecker.providerRef },
      {
        writerRef: answeredRound === undefined ? undefined : writerBackupByRound.get(answeredRound.round),
        checkerRef: answeredRound === undefined ? undefined : checkerBackupByRound.get(answeredRound.round)
      }),
      served: answeredRound === undefined ? null : {
        writerRef: servedRoleRef(servedDrafts.get(answeredRound.candidateRef)?.providerRef, "writer"),
        checkerRef: servedRoleRef(servedChecks.get(answeredRound.verdictRef), "checker")
      },
      body: serveDisclosureBody,
      serveStop: serveLoopStopOf(servePhaseFailure),
      digest: serveDisclosureDigestFacts(writerDigest),
      floor,
      ...(rotationStandIns === null ? {} : { standIns: rotationStandIns }),
      // Run resilience (fix (a)): a role moved off a member that sat out stands in for it, as a sealed stand-in does
      // (0114's per-role ROLE_UNAVAILABLE). Only when such a move served the answered round; otherwise the line above.
      ...(answeredRound === undefined
        || (!writerUnavailableByRound.has(answeredRound.round) && !checkerUnavailableByRound.has(answeredRound.round))
        ? {}
        : { standIns: {
            writerRef: writerUnavailableByRound.get(answeredRound.round) ?? rotationStandIns?.writerRef ?? null,
            checkerRef: checkerUnavailableByRound.get(answeredRound.round) ?? rotationStandIns?.checkerRef ?? null
          } })
    }));
    await runnerStage(
      "ANSWER_MEMORY_OBSERVATION_FAILED",
      () => this.#memory.observeAnswerContradiction(persisted.answerId, "memory:served-verdict-observer")
    );
    await runnerStage("SERVE_LEDGER_APPEND_FAILED", () => this.#ledger.append({
      runId: run.runId,
      attemptId: runnerAttemptId,
      actionKind: "SERVE",
      subjectItemId: persisted.answerId,
      stanceAtAction: "UNASSIGNED",
      outcome: "OK",
      actorRef: "serve-gate-chain",
      inputHash: hash({ factBundle, propagationRunId }),
      contractHash: settings.serveContractHash,
      startedAt: serveStartedAt,
      finishedAt: new Date()
    }));
    const wonSettlement = await this.#work.settle({
      workItemId: claimed.workItemId,
      attemptId: runnerAttemptId,
      artifactRef: persisted.answerId
    });
    if (wonSettlement) {
      /**
       * VERDICT STORY (spec §3, amended): the work item is DONE and nothing can
       * re-claim it. Only an answer that carries a label gets a story: its own
       * served label, or — Task M5, spec §14.4.4 — its FLOOR, whose story takes
       * the SAME label basis and has the leading position's own statement as
       * its answer. The story's checks are unchanged: the label stays fixed.
       * The snapshot is built HERE, inside the run's content lease, where the
       * in-memory material is; the story itself runs after the lease (below
       * `executeWorkItem`'s catch), each step under its own short disclosure
       * lease on this runner's pool. Building the snapshot cannot fail the
       * settled run: a failure is kept and logged by code after the lease.
       *
       * Final review, Minor 2: a floor answer's story waits for the floor's
       * ROW. The owner's page and the public page learn the floor from that row
       * alone, so a story told from the in-memory floor after the row's write
       * failed would state an answer beside a page that says the verdict is
       * unavailable. The failed write is already logged by its code
       * (SERVE_DISCLOSURE_WRITE_FAILED); there is then no floor story.
       */
      const storyWriter = settings.story;
      const floorRecorded = floor !== null && disclosureRecorded;
      /**
       * V4 start step, Task 54 (Task 51's story v5): a path debate's story is told from its paths (each with its answer so far), the
       * main answer and its trust word, and the gap round's points no path took up; Haiku tells it and GLM checks it (else the run's
       * own story roles). Its material starts at the ladder step the Haiku target's real count lets through (`pathsFromStep`), and
       * every round reads one fence. Its suggestions are its paths' (the roots in force, read here, in the lease). None on any other run.
       */
      let pathsStory: Readonly<{ paths: StoryWriteInput["paths"]; fromStep: number; randomBytes: (size: number) => Buffer; fenceSeed: Buffer }> | null = null;
      if (pathOutcomes !== null && pathsSetStored !== null) {
        try {
          afterSettle.pathRoots = Object.freeze((await settings.pathResults!.readPathRoots(run.runId))
            .map((root) => Object.freeze({ ref: root.pathId, rootNodeId: root.rootNodeId })));
        } catch {
          // No roots read: no suggestions, never the answer.
        }
      }
      if (pathOutcomes !== null && pathsSetStored !== null && storyWriter !== undefined && (answerCarriesLabel || floorRecorded)) {
        try {
          // How sure the story may sound: a one-company debate's withheld words are no missing limit here (writer-trust.ts).
          const told = oneCompanyChecked === null ? { outcomes: pathOutcomes, mainTrust: pathsMainTrust }
            : writerTrustOf({ outcomes: pathOutcomes, pointsOf: (pathId) => pathJobPaths.get(pathId)?.points, checked: oneCompanyChecked });
          const storyPaths = storyPathsInputOf({ set: pathsSetStored, outcomes: told.outcomes, mainAnswer: finalSegments.map((segment) => segment.text),
            // The thing the person asked for, when that is the main answer; none: today's story.
            mainTrust: told.mainTrust, gap: pathsGapRound, endGame: pathsServedEndGame });
          const disputed = new Set(await this.#judgements.readDisputedNodeIds(run.runId));
          const fitted = await fitStoryPathsToTokenLine({ ...storyPaths,
            // Task 54c (W1-5): the points the writer will send, each looked-up point with the extract it cites, so the extracts count in the fit.
            points: storyPathsPointsOfRun(authoredNodeList, disputed, webCited),
            questionLine: pathsQuestionLine,
            length: lengthGuidance === null ? null : storyLengthField(lengthGuidance.story, run.argumentLanguageTag, lengthGuidance.charactersPerWord),
            readingLevel, language: shapeLanguage }, pathsTokenCount, pathsLog);
          // The fence's seed is kept with the story's material when the story is late (late-work.ts), so a later try reads the same fence.
          const fenceSeed = cryptoRandomBytes(32);
          pathsStory = Object.freeze({ paths: storyPaths, fromStep: fitted.ladderStep, randomBytes: closingRandomBytes(fenceSeed), fenceSeed });
        } catch (error) {
          pathsLog("PATHS_STORY_INPUT_FAILED", { runId: run.runId, code: pointInvestigationFailureCode(error) });
        }
      }
      /** Haiku tells a path debate's story and GLM checks it (the main answer's seats), when the run holds both. */
      const pathsStoryRoles = pathsStory === null ? null : (() => {
        // A one-company debate's story is written by its main answer's writer and checked by whom the list gives now.
        const final = oneCompany ? oneCompanyFinalSeatsOf(pathsFinalMembers) : pathsFinalSeatsOf(pathsFinalMembers);
        if (final === null) return null;
        const [first, ...next] = pathsCheckersNow([]);
        const checker = first ?? final.checker;
        return Object.freeze({
          roles: Object.freeze({
            storyteller: Object.freeze({ provider: final.writer.provider, providerRef: final.writer.providerRef }),
            checker: Object.freeze({ provider: checker.provider, providerRef: checker.providerRef })
          }),
          // Who takes the check over when the first cannot complete it.
          checkerBackupCandidates: next.map((member) => Object.freeze({ provider: member.provider, providerRef: member.providerRef, maker: member.maker })),
          // Asked for this story only: a later try of it, hours on, is checked by the company's own.
          firstWriteOnlyRefs: [checker, ...next].filter((member) => member.maker !== final.writer.maker).map((member) => member.providerRef)
        });
      })();
      if (storyWriter !== undefined && (answerCarriesLabel || floorRecorded)) {
        try {
          afterSettle.story = {
            kind: "SNAPSHOT",
            input: buildStoryRunSnapshot({
              runId: run.runId,
              workItemId: claimed.workItemId,
              answerId: persisted.answerId,
              answerVersion: persisted.answerVersion,
              // V4 start step, Task 54 (Task 53 (b)): a path debate's story reads the question with the step-2 lines it does not
              // already say, as its legs did; every other run's line, byte for byte.
              questionLine: pathsQuestionLine,
              // V4 start step, Task 54: a path debate's story is v5, told from its paths, at the runner's ladder step, one fence.
              ...(pathsStory === null ? {} : { paths: pathsStory.paths, pathsFromStep: pathsStory.fromStep, randomBytes: pathsStory.randomBytes,
                fenceSeed: pathsStory.fenceSeed }),
              // The same language the debate's own prompts were told to write in
              // (argumentLanguageDirective), and the tag the story is stored with.
              argumentLanguage: { tag: run.argumentLanguageTag, name: run.argumentLanguageName },
              // P2L Task 17: the story writes in the lock only when the run's shape receipt locked it.
              languageLocked: shapeLanguage !== null,
              // V4 reading level (owner N6): the story is written for the person's level; null, today's story.
              readingLevel,
              ...(lengthGuidance === null ? {} : { lengthGuidance }),
              // Engine redesign R1d (spec 2026-10-15 §7; INTERFACE §5.1): the receipt's engine, never the row, so the story is
              // told v4 (with the length table above). The backup storytellers are this run's claim-eligible members in the
              // stored panel's order (spec §7.2 item 11), without those the preview's sit-out book has benched: a backup never
              // goes to an AI that sits out the rest of the run (G7 + the sit-out rule; its call would be refused before
              // sending and the cost fallback could move it to the first storyteller's or the checker's maker). Off the
              // preview `sitOut` is null: no filter. Ruling W1 (whole-branch review Minor 1): the maker rule reads every
              // claim-eligible member's maker BEFORE that filter (`backupMakers`, out-of-panel register refs included), so a
              // benched first storyteller or an out-of-panel checker still excludes its maker: the maker exclusion first, the
              // sit-out filter after.
              engine,
              // R2 (spec §7.2 item 2): the comparing judges' question kinds pick the story's one shape.
              ...(comparingJudges !== null ? { questionKinds: comparingJudges.verdict.questionKinds } : {}),
              backupCandidates: storyBackupCandidatesFrom({
                panelRefs: run.discoveredPanel.map((member) => member.provider_ref),
                claimEligible: synthesisMakers.filter((member) => sitOut?.sitsOut(member.providerRef) !== true)
              }),
              backupMakers: storyBackupMakersFrom(synthesisMakers),
              // A one-company debate: a backup storyteller of the same company (never the storyteller nor its checker), and its own list's
              // next checkers.
              // Its story is told from its paths or not at all: a path story whose input failed is a FAILED story, never the classic one,
              // whose roles are no seats of a one-company debate.
              ...(oneCompany ? { backupSameCompany: true as const, pathsRequired: true as const,
                checkerBackupCandidates: pathsStoryRoles?.checkerBackupCandidates ?? [],
                firstWriteOnlyRefs: pathsStoryRoles?.firstWriteOnlyRefs ?? [] } : {}),
              // Beside the backups: the refs whose vendor counts a packet itself, so a checker the 100K line kept from the draft can be
              // followed by one that counts it.
              ...(settings.countedProviderRefs !== undefined ? { countedRefs: settings.countedProviderRefs } : {}),
              compositionBudgetTier: run.compositionBudgetTier,
              verdict: { label: verdictLabel.label, rung: verdictLabel.rung, trigger: verdictLabel.trigger },
              servedRootNodeId: servedRoot.nodeId,
              servedStrength: servedRootSelection.servedStrength,
              runnerUp: servedRootSelection.runnerUp,
              margin: servedRootSelection.margin,
              // The SAME quantity the label's disagreement rung read: the winning
              // root's recorded panel dispersion, or ABSENT with s04's reason.
              disagreement: verdictLabelBasis.disagreement,
              thresholds: {
                gamma: verdictLabelControls.gamma,
                highCut: verdictLabelControls.highCut,
                lowCut: verdictLabelControls.lowCut,
                disagreementThreshold: verdictLabelControls.disagreementThreshold
              },
              confidenceBand: result.confidenceBand,
              answerMarks: result.conditionMarks,
              // A floor answer has no prose: its answer is the leading position's
              // own statement (the node the label's servedNodeId names).
              servedSegments: floor === null ? finalSegments : [{ text: servedRootJudgement.statement }],
              authored: authoredNodeList,
              // W4-1 (item 7): the storyteller reads a looked-up point with the extract it rests on; none, today's story.
              ...(webCited.size === 0 ? {} : { citedExtracts: webCited }),
              positionNodeIds: makerPositionNodeIds,
              ...(engineMap ? enginePositionWordsOf(engineMapFactsNow()) : {}),
              // Debate shape P2c (spec 2026-10-12 §3.3 step 8): the map's unchosen points, for the story's "also
              // raised, not debated" paragraph, only when the map's own answers were argued; undefined otherwise.
              // Ruling W-CUT: a chosen answer past the positions argued is listed too (the page's stored list agrees).
              alsoRaised: storyAlsoRaisedFrom(shapeMapArgued ? debateShapeMap : null, shapeMapPositions?.length ?? 0,
                engineMap ? { checkFailed: mapCheckFailedStatements(debateShapeMap?.answerCheck),
                  checkFailedMergedAnswerIds: mapCheckFailedMergedAnswerIds(debateShapeMap?.answerCheck) } : undefined),
              // Owner ruling C-STORY: one plain sentence when the answers came from a map fallback, read from the map's
              // whole result (debateShapeMap is null on a fallback); undefined on today's run.
              answersNote: storyAnswersNoteFrom(shapeMapResult,
                shapeRun !== null && !shapeMapArgued),
              baseStrengths: materialised.nodes,
              finalStrengths: propagation.strengths,
              // The WHOLE graph's arrows, in the engine's fixed order, so every
              // argued point keeps its arrow and the points number the same way.
              arrows: materialised.arrows,
              arrowOrder: materialised.arrowOrder,
              sensitivity: propagation.sensitivityRecords,
              conditionMarkRecords,
              // The run's OWN claim-eligible providers: a role provider that the
              // claim-time probe found absent is never called for the story.
              resolveProvider: (roleRef) => {
                // Role rotation, Task 12: on a rotated run the register's story ref serves only when it is a panel ref.
                if (rotationPin !== null && !panelRefs.has(roleRef)) return null;
                const maker = synthesisMakers.find((candidate) => candidate.providerRef === roleRef);
                return maker === undefined ? null : { provider: maker.provider, providerRef: maker.providerRef };
              },
              // Task M7 (spec §14.4.6): a story call refused for money is offered
              // to the SAME claim-eligible makers, cheapest first by this runner's
              // price map — the answer-writer's own fallback (Task M3).
              // Run resilience (fix (a)): and from a member that sits out, as the answer roles do (the third argument).
              costFallback: storyCostFallback(synthesisMakers, servePrices, sitOut ?? undefined),
              // Part 4, P4-D (P3-N1; controller C3, 3 October 2026): on a pinned
              // assignment whose answer job has a SCORECARD seat, the story is
              // written and checked by this debate's OWN answer writer and checker
              // — the seat member that answered the served round, main or
              // runner-up (the seat's main when no round answered) — so a Free
              // story stays on the Free roster. A FALLBACK seat (null) keeps the
              // register's ref, already in `synthesisMakers`; legacy runs set none.
              // The cost fallback above is unchanged: the planned maker first,
              // then the run's own debaters.
              roleMakers: seatBook.assigned && (seatBook.answerWriter !== null || seatBook.answerChecker !== null)
                ? {
                    storyteller: storySeatRoleMaker(seatBook.answerWriter,
                      answeredRound === undefined ? undefined : writerPlannedByRound.get(answeredRound.round)),
                    checker: storySeatRoleMaker(seatBook.answerChecker,
                      answeredRound === undefined ? undefined : checkerPlannedByRound.get(answeredRound.round))
                  }
                // Role rotation (spec 2026-10-11 Part 6): a rotated run (never an assigned one; the claim
                // refuses both pins) hands the story its pinned pair, looked up among this run's
                // claim-eligible members. Task 12 ("always an answer"): a pinned member not claim-eligible
                // hands its role to another claim-eligible member of the stored panel, in panel order, the
                // story checker always of another maker than the storyteller serving
                // (`storyRotationRoleMakers`). None: null, and the story uses the register's ref, as for a
                // FALLBACK seat (packages/story writer.ts), only when that ref is a panel ref (above).
                : rotationPin === null
                  ? undefined
                  : storyRotationRoleMakers({
                      panelRefs: run.discoveredPanel.map((member) => member.provider_ref),
                      claimEligible: synthesisMakers,
                      storytellerRef: rotationPin.storyteller.providerRef,
                      storyCheckerRef: rotationPin.storyChecker.providerRef
                    }),
              // V4 start step, Task 54: a path debate's story sits where its main answer did, Haiku and GLM, when the run holds both.
              ...(pathsStoryRoles === null ? {} : { roleMakers: pathsStoryRoles.roles }),
              // Each story step re-takes the SAME disclosure lease the debate held
              // (this run and its memory-linked prior run), briefly, on this
              // runner's pool: every store and gateway inside it borrows it, and
              // an erasure between steps ends the story at the next one.
              stepLease: (use) => this.#memory.withDisclosureContentLease([run.runId], use)
            })
          };
        } catch (error) {
          afterSettle.story = {
            kind: "SNAPSHOT_FAILED", answerId: persisted.answerId, answerVersion: persisted.answerVersion, error
          };
        }
      }
      return { kind: "COMPLETED", answerId: persisted.answerId };
    }
    const winningArtifact = await this.#work.readSettledArtifact(claimed.workItemId);
    if (winningArtifact === null) {
      throw new TypedDomainError("SETTLEMENT_RACE_WITHOUT_WINNER", claimed.workItemId);
    }
    return { kind: "COMPLETED", answerId: winningArtifact };
    }));
    } catch (error) {
      if (error instanceof TypedDomainError) throw error;
      // The failure's row names what really failed, where, and on which turn (a save the database refused, say).
      throw keepingCause(error, new TypedDomainError(
        "RUNNER_DISCLOSURE_PIPELINE_FAILED",
        "The runner failed inside its private-content disclosure lease"
      ));
    } finally {
      replayBookInLease.close();
    }
    /**
     * VERDICT STORY (spec §3, amended): the run's lease is released, the work
     * item is DONE and the answer is served. The story runs now, and nothing it
     * does can change that: the writer never rejects, and this catch exists so
     * that no defect in the writer can reach the failure path of a DONE item.
     */
    const storyWriter = settings.story;
    const settled = afterSettle.story;
    if (storyWriter !== undefined && settled !== null) {
      try {
        if (settled.kind === "SNAPSHOT") {
          // Dig-model revision W3-5 (owner Q-D13): a dig keeps its points and its answer text, both stored above, and
          // writes NO story: the path it was dug from is rewritten in the story's place (path-rewrite.ts, which never
          // rejects). A first debate, or a runner without the rewrite's settings, gets its story as today.
          // V4 start step, Task 56: whether this is a first debate (the rewrite ran for no dig), for the carry-on's DUE mark below.
          let firstDebate = false;
          if (!(await runDigPathRewrite(settings.pathRewrite, settled.input))) {
            firstDebate = true;
            // Side-by-side spec §13 (S3, ruling R36): every write carries this debate's own version's story policy (null
            // included: the version sealed no story rows); undefined only without per-version settings (the writer's own).
            await storyWriter.writeAfterSettle(settings.storyPolicy === undefined ? settled.input : Object.freeze({ ...settled.input, policy: settings.storyPolicy }));
          }
          // What the AI offers to dig into on a debate that got its story, now that it is written; a path debate's suggestions are its
          // paths', each read from its root and keyed b<n>. Beside them, when the run got its story and is a dig under the main question
          // of a path debate (a path left out before Start), the main-answer update for that new first-level path (path-climb.ts); a
          // first debate and any other dig do nothing there. Side by side, so the update never waits behind the suggestion calls; both
          // run outside the run's lease, as the rewrite's climb, and never reject (path-rewrite.ts `suggestAndUpdateAfterStory`).
          await suggestAndUpdateAfterStory(settings.pathRewrite, settled.input, afterSettle.pathRoots ?? undefined, firstDebate);
          // V4 start step, Task 56: a first debate whose ask ticked "Let the AIs carry on to the report" is now settled with its
          // suggestions written, so the API's carry-on tick may dig into them (DUE). Before the closing poke; never rejects.
          if (firstDebate) await recordCarryOnDueSafely(settings.carryOn, settled.input.runId, (line) => { console.error(line); });
          // W5-1 (owner F7 A): a closing waits for its running digs and their rewrites; this member is now settled, so a
          // closing of its investigation may start at once rather than at the next sweep. Never rejects.
          await pokeInvestigationClosing(settings.investigationClose, settled.input.runId);
        } else {
          storyWriter.reportSnapshotFailure(settled);
        }
      } catch {
        // See above: the story can never cost the verdict.
      }
    }
    return executed;
    });
    } catch (error) {
      // 0254: the step the debate was in when it failed, and its path, read from the call the failure names (failure-site.ts).
      markFailureStep(error, failureSteps.at(failureSiteOf(error).callSiteKey));
      if (error instanceof TypedDomainError && error.code === RUN_HANDOVER_IMPOSSIBLE) {
        /**
         * Decision 12 — THE ONE THING THAT CANNOT HAND OVER: a recorded answer this release cannot read, in a step whose other
         * answers already stand, so asking it again would mix the step. As a version this release cannot run (spec §13 S7):
         * set aside FAILED with the waiver, none of the person's allowance used, the site's plain sentence. What the AIs
         * found stays where it is: links, quotes and notes stay on the record after the passage sweep.
         */
        keepAlive.stop();
        const setAside = await this.#work.setAsideWorkItem({ runId: claimedRunId, workItemId: claimed.workItemId,
          reason: "SETTINGS_VERSION_UNSUPPORTED", readyOnly: false });
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUN_HANDOVER", event: "IMPOSSIBLE", runId: claimedRunId, setAside }));
        throw new TypedDomainError("SETTINGS_VERSION_UNSUPPORTED", "SETTINGS_VERSION_UNSUPPORTED");
      }
      if (error instanceof TypedDomainError && error.code === "ENGINE_ONE_RETIRED") {
        /**
         * A DEBATE GRADED THE OLDER WAY (its receipt has no engine member): this release no longer runs that grading, so it is
         * set aside as a version this release cannot run is, before any call: FAILED with `RUN_SET_ASIDE:ENGINE_ONE_RETIRED`
         * (the site reads SET_ASIDE's plain sentence) and the run's SETTINGS_VERSION_UNSUPPORTED waiver, on one transaction;
         * none of the person's allowance is used. The task's catch then writes nothing over it.
         */
        keepAlive.stop();
        const setAside = await this.#work.setAsideWorkItem({ runId: claimedRunId, workItemId: claimed.workItemId,
          reason: "SETTINGS_VERSION_UNSUPPORTED", cause: "ENGINE_ONE_RETIRED", readyOnly: false });
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "ENGINE_ONE_RETIRED", runId: claimedRunId, setAside }));
        throw new TypedDomainError("SETTINGS_VERSION_UNSUPPORTED", "SETTINGS_VERSION_UNSUPPORTED");
      }
      if (error instanceof TypedDomainError && error.code === "ONE_COMPANY_NOT_SUPPORTED") {
        /**
         * A ONE-COMPANY RECEIPT THIS RELEASE CANNOT READ: set aside as a version this release cannot run is, before any call: FAILED
         * with `RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED` (the site reads SET_ASIDE's plain sentence) and the run's
         * SETTINGS_VERSION_UNSUPPORTED waiver, on one transaction; none of the person's quota is used, and Continue moves it where a
         * release that reads it is current. The task's catch then writes nothing over it.
         */
        keepAlive.stop();
        const setAside = await this.#work.setAsideWorkItem({ runId: claimedRunId, workItemId: claimed.workItemId,
          reason: "SETTINGS_VERSION_UNSUPPORTED", cause: "ONE_COMPANY_NOT_SUPPORTED", readyOnly: false });
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "ONE_COMPANY_NOT_SUPPORTED", runId: claimedRunId, setAside }));
        throw new TypedDomainError("SETTINGS_VERSION_UNSUPPORTED", "SETTINGS_VERSION_UNSUPPORTED");
      }
      if (error instanceof TypedDomainError && error.code === "ONE_COMPANY_AT_PICKUP") {
        /**
         * A DEBATE ADMITTED WITH SEVERAL COMPANIES THAT HAD ONE COMPANY LEFT AT ITS FIRST PICKUP: stopped before any AI was
         * asked, FAILED with `RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP` (the page reads this exact code for its own sentence) and the run's
         * OWNER_STOPPED waiver, on one transaction, so none of the person's quota is counted, the charges before Start included. It
         * is never continued nor reopened (the person asks again), and never retried: the task's catch writes nothing over it.
         */
        keepAlive.stop();
        const setAside = await this.#work.setAsideWorkItem({ runId: claimedRunId, workItemId: claimed.workItemId,
          reason: "OWNER_STOPPED", cause: "ONE_COMPANY_AT_PICKUP", readyOnly: false });
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "ONE_COMPANY_AT_PICKUP", runId: claimedRunId, setAside }));
        throw new TypedDomainError("SETTINGS_VERSION_UNSUPPORTED", "SETTINGS_VERSION_UNSUPPORTED");
      }
      if (error instanceof TypedDomainError && error.code === "COMPANY_NO_LONGER_ASKED") {
        /**
         * A DEBATE THAT CAN NEVER BE FINISHED: too few of its AIs are of companies the public Provider Register lists. FAILED with
         * `RUN_SET_ASIDE:COMPANY_NO_LONGER_ASKED` (the site reads SET_ASIDE's plain sentence) and the run's OWNER_STOPPED waiver, on one
         * transaction, so none of the person's quota is counted. It is never continued nor reopened: the person asks again. The task's
         * catch writes nothing over it.
         */
        keepAlive.stop();
        const setAside = await this.#work.setAsideWorkItem({ runId: claimedRunId, workItemId: claimed.workItemId,
          reason: "OWNER_STOPPED", cause: "COMPANY_NO_LONGER_ASKED", readyOnly: false });
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "COMPANY_NO_LONGER_ASKED", runId: claimedRunId, setAside }));
        throw new TypedDomainError("SETTINGS_VERSION_UNSUPPORTED", "SETTINGS_VERSION_UNSUPPORTED");
      }
      if (isBackInLineStop(error)) {
        // The job this copy held is gone and nothing is left to write: it ends without a failure, and the line starts the debate again.
        keepAlive.stop();
        console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "BACK_IN_LINE", runId: claimedRunId }));
        return { kind: "BACK_IN_LINE" };
      }
      if (!isMonthPausedStop(error)) throw error;
      /**
       * R22 W3-8 (the money rule) — THE MONTH WALL'S PLANNED STOP. The pause is recorded (./month-pause.ts), the arguing
       * ended as at a lost claim, nothing more was saved and no answer written; the calls already sent are answered and on
       * record (`sentCallsLandAtAPause`). The keep-alive stops renewing, the claim is
       * given up now, fenced on the deadline this copy last set, and the task ends without a failure: no FAILED row,
       * no Hatchet retry. While the debate is paused no runner claims or re-sends it (packages/battery
       * `NOT_MONTH_PAUSED`); after Continue the next copy replays every call already answered and goes on. A release
       * that finds another copy's claim changes nothing.
       */
      keepAlive.stop();
      const released = await this.#work.releaseClaim({
        workItemId: claimed.workItemId, workerId: claimInput.workerId, heldUntil: keepAlive.heldUntil()
      });
      console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_CLAIM", event: "MONTH_PAUSED", workItemId: claimed.workItemId, released }));
      return { kind: "MONTH_PAUSED" };
    } finally {
      callLane?.close();
      returning?.ended();
      keepAlive.stop();
      releaseRunPassages(claimedRunId);
    }
  }
}

/**
 * Final fix wave S14 — THE COMMON RULE for an owner-typed detail in a settings code (`CODE:detail[:detail…]`), the same
 * rule the native operator's THINKING_REFUSAL pass-through and the practice's thinking-level check
 * (tools/preview-practice/practice-redaction.ts `printableSettingsCode`) apply. The detail is key-shaped when it holds an
 * unbroken run of 24+ letters and digits, a `//` (a socket or URL path) or a vendor `sk-` prefix.
 */
const SETTINGS_DETAIL_KEY_SHAPED = /[A-Za-z0-9]{24,}|\/\/|\bsk-/u;
/** Final fix wave S14: one detail part a journal line may name whole (a model id, a step or level word, a row key). */
const SETTINGS_DETAIL_PART = /^[A-Za-z0-9_.\/-]{1,64}$/u;

/**
 * Final fix wave S14: the `code` field of the runner's DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED lines (the cache's and the
 * per-debate one) and of the boot's DEBATEAI_RUNNER_SETTINGS summary. A loader's code may carry what the owner typed
 * into a settings version (a model or step name in PREVIEW_THINKING_LEVELS_INVALID:…); it is printed whole only when
 * every detail part is plainly an id and the detail is not key-shaped, else the bare code (the part before the first
 * ':'). A code without a detail is printed as it is.
 */
export function settingsJournalCode(code: string): string {
  const colon = code.indexOf(":");
  if (colon === -1) return code;
  const detail = code.slice(colon + 1);
  const plain = detail.split(":").every((part) => SETTINGS_DETAIL_PART.test(part)) && !SETTINGS_DETAIL_KEY_SHAPED.test(detail);
  return plain ? code : code.slice(0, colon);
}

export type RunnerExecutionResult =
  | { readonly kind: "NO_WORK" }
  | { readonly kind: "COMPLETED"; readonly answerId: string }
  | { readonly kind: "TERMINAL_FAILED"; readonly artifactRef: string | null }
  /**
   * R22 W3-8 (the money rule): the debate reached the month wall. Its pause is recorded, its claim released, nothing is
   * FAILED and no answer written: it stays paused in the database until the person continues (./month-pause.ts).
   */
  | { readonly kind: "MONTH_PAUSED" }
  /** Its AIs were away at its first pickup: it is back in line, its job gone, nothing FAILED (./back-in-line.ts). */
  | { readonly kind: "BACK_IN_LINE" };

export interface RunnerFailureRecorder {
  recordTerminalFailure(input: {
    readonly runId: string;
    readonly workItemId: string;
    readonly reason: string;
    /** 0254: the failure's row, written on the same transaction as the FAILED write (packages/battery `RunFailureRow`). */
    readonly failure?: RunFailureRow;
  }): Promise<boolean>;
  /**
   * V4 start step, Task 57e: the one automatic retry (packages/battery WorkItemRepository.parkForRetry, main.ts's recorder): this copy's
   * claim kept until a few minutes from now and the work item's one retry recorded (PARKED), or nothing written (RETRIED: it had its retry;
   * NOT_HELD: not this copy's claim). Absent (fixtures, an older wiring): no retry, today's FAILED at once.
   */
  parkForRetry?(input: Readonly<{ runId: string; workItemId: string; failure?: RunFailureRow }>): Promise<"PARKED" | "RETRIED" | "NOT_HELD">;
  /** 0254: a failure neither parked nor recorded FAILED: its row alone. Absent (fixtures, an older wiring): no row. */
  recordUnsettledFailure?(input: Readonly<{ runId: string; workItemId: string; failure: RunFailureRow }>): Promise<void>;
}

// ─── BEGIN OPERATIONAL DIAGNOSTIC ALPHABET ─────────────────────────────────────
// TWIN COPY. This block is byte-identical in apps/api/src/index.ts and
// apps/runner/src/index.ts, and `tests/unit/api-operational-error.test.ts`
// fails if the two copies drift. It is duplicated rather than shared because a
// shared module is outside this change's file contract (F-DIAG-OPERATIONAL-REGEX);
// the duplication is pinned by that test instead of by hand.
//
// WHAT IS BOUNDED HERE IS THE OUTPUT ALPHABET, not the input shape. Every string
// this block can return is a literal declared inside it. The caught value is only
// ever used as a LOOKUP KEY, and a key that misses becomes the fallback. Nothing
// is derived from the caught value — no substring of it is returned, no regex
// capture, no case transform.
//
// The two rules this replaces both returned caught text when it happened to LOOK
// like a constant: `message` was returned verbatim when it matched
// /^[A-Z][A-Z0-9_]{2,63}$/u, and `name` was camel-to-SNAKE upper-cased and
// returned when the result matched the same shape. `code` was forwarded verbatim
// as `DEPENDENCY_${code}` when it matched /^[A-Z0-9_]{2,32}$/u. All three are
// attacker- or driver-influenced text; an uppercase-shaped string is not a known
// constant (codex, sessions-argon2 r1 F2). A 20-character uppercase credential in
// `.code`, an upper-cased SQL fragment in `.message`, and a hex digest in `.name`
// all satisfied those shapes and were emitted verbatim.
//
// The TypedDomainError branch is bounded the same way (codex r1 F1): the kernel
// types that code as `string`, so it was an open passthrough too.
//
// This follows the pattern that landed in apps/api/src/risk-signal-identity.ts.

/** The one diagnostic emitted for anything not recognized below. */
const OPERATIONAL_DIAGNOSTIC_FALLBACK = "UNEXPECTED_ERROR";

/** The one diagnostic emitted for a TypedDomainError whose code is not declared below. */
const UNRECOGNIZED_DOMAIN_CODE = "UNRECOGNIZED_DOMAIN_ERROR";

/**
 * Every domain code this system declares. `TypedDomainError`'s constructor takes
 * `code: string` (packages/kernel/src/index.ts:388) and stores it without any
 * runtime restriction, so the typed branch was an open passthrough for whatever
 * a caller handed it — codex r1 F1, probe value `DIAG_REVIEW_SENTINEL`. The API
 * diagnostic is logged on every 5xx and the runner's is PERSISTED into
 * core.work_item.terminal_reason (packages/battery/src/index.ts:434) with no
 * later alphabet check, so the check has to happen here, at the boundary.
 *
 * This map bounds the DIAGNOSTIC only. No thrown error's code or message changes:
 * a declared code keeps its diagnostic exactly, and an undeclared one becomes
 * UNRECOGNIZED_DOMAIN_CODE. A TypeScript union would not do this job, because the
 * value arrives at runtime from a `string` field.
 *
 * SWEEP REVISION: the producer sweep reads the tree at dev
 * d5b4f7f568aceec55a9cfca72b62473e7ee26c19, and every cited line is a line of THAT
 * revision. The r1 artifact cited r0-tip line numbers while naming the base, which
 * was wrong for the two files this change itself edits (codex r1b C1).
 *
 * Scope: packages/**, apps/api/src/** and apps/runner/src/index.ts — the module
 * each formatter lives in, whose imports are the 14 @debateai packages plus zod,
 * pg and the Hatchet SDK — 90 files, tests excluded. Three producer forms:
 *
 *   420  `new TypedDomainError("CODE", …)` calls with a literal first argument.
 *     2  subclass declarations passing a literal code to super(). These are the
 *        only two classes extending TypedDomainError in the tree:
 *        ProviderCallFailedError (packages/providers/src/index.ts:52, super at :62
 *        → PROVIDER_CALL_FAILED) and ProviderContentUnacceptedError (:68, super at
 *        :78 → PROVIDER_CONTENT_UNACCEPTED), both thrown by the provider gateway at
 *        :491 and :499. A `new TypedDomainError(` sweep never visits super(), and
 *        the class-name map below cannot cover for the omission: these objects
 *        satisfy `instanceof TypedDomainError`, so this lookup answers first
 *        (codex r1b F3).
 *    13  calls whose first argument is a variable, each resolved to the literals its
 *        callers supply — the parseContent / callSynthesisRole / runnerStage /
 *        requireNonblank / nonBlank / requiredText / requireNonBlank code
 *        parameters, the DATABASE_POOL_FAILED constant, the settlement ternary, and
 *        the two template forms in packages/register (readFamily's family codes and
 *        STRUCTURAL_CEILING_*).
 *
 * The requireNonblank resolution is 12 literal-argument calls plus ONE loop — the
 * five `[input.x, "EVALUATOR_DOMAIN_*_INVALID"]` tuple pairs of
 * validateAdmissionIdentity (packages/evaluator/src/index.ts:1019-1026). An earlier
 * version matched any two-element array anywhere in that file, and so admitted
 * MATCHED_EXISTING (an admission decision), PROWESS_RANK (a phase-order member) and
 * UNASSESSABLE (a grade verdict) as though they were codes (codex r1b F2). None is
 * a domain code; all three are excluded, and both formatter tests now assert that
 * each of them is REFUSED.
 *
 * Per-code citations: logs/diag-bounded/r2-03-domain-code-citations.log.
 *
 * Over-inclusive within that scope, deliberately and in the safe direction: a
 * declared code that never arrives is inert, because a hit returns this list's own
 * literal. Membership is evidence of a code DECLARED at that file and line, not
 * proof that it propagates to a formatter — callSynthesisRole (apps/runner/src/
 * index.ts:1313-1321) deliberately replaces both provider codes with other typed
 * codes on its own path, and cooldown handling consumes some transport failures.
 * The expected membership is generated from those citations and committed in
 * tests/unit/api-operational-error.test.ts; both formatter tests compare this map
 * against it in BOTH directions, so a wrong member and a missing member each turn
 * a test red.
 */
const KNOWN_DOMAIN_CODES: readonly string[] = Object.freeze([
  "ABSENT_SIGNAL_HAS_FRESHNESS",
  "ACTIVE_SETTINGS_READ_DEADLINE",
  "ACTIVE_SETTINGS_VERSION_INVALID",
  "ADAPTIVE_STOPPING_CONTROLS_INVALID",
  "ADAPTIVE_STOPPING_CONTROLS_PROVENANCE_MISSING",
  "ADAPTIVE_STOPPING_CONTROLS_UNRESOLVED",
  "ADAPTIVE_STOPPING_UNRESOLVED",
  "ALGORITHM_REGISTER_ROWS_INVALID",
  "AMENDED_QUERY_REQUIRED",
  "AMENDMENT_REASON_REQUIRED",
  "ANSWER_INDEX_PAGE_INVALID",
  "ANSWER_MEMORY_OBSERVATION_FAILED",
  "ANSWER_MODEL_ASSIGNMENT_INVALID",
  "ANSWER_PERSIST_FAILED",
  "ARROW_ENDPOINT_ABSENT",
  "ASK_ALREADY_WAITING",
  "ASK_COARSE_FIT_INPUT_INVALID",
  "ASK_MODEL_ASSIGNMENT_INVALID",
  "ASK_MODEL_CANDIDATE_UNAVAILABLE",
  "ASK_MODEL_STRENGTH_BUDGET_TOO_SMALL",
  "ASK_ROOM_DAY_UNSETTLED",
  "ATTEMPT_ACCESS_DEPTH_MISSING",
  "AUTH_POLICY_INVALID",
  "AUTH_POLICY_UNRESOLVED",
  "BAND_CEILING_BAND_UNKNOWN",
  "BAND_CEILING_BASIS_INVALID",
  "BAND_CEILING_BASIS_MISMATCH",
  "BAND_CEILING_CUT_EMPTY",
  "BAND_CEILING_CUT_INVALID",
  "BAND_CEILING_DECISION_INVALID",
  "BAND_CEILING_FLOOR_BAND_INVALID",
  "BAND_CEILING_FLOOR_UNDESCRIBED",
  "BAND_CEILING_LABELS_INVALID",
  "BAND_CEILING_LABEL_INVALID",
  "BAND_CEILING_LABEL_UNKNOWN",
  "BAND_CEILING_LIFT_PATH_INVALID",
  "BAND_CEILING_ROW_INVALID",
  "BAND_CEILING_SOURCE_INVALID",
  "BAND_CEILING_VERSION_INVALID",
  "BAND_LABEL_INVALID",
  "BAND_LABEL_UNKNOWN",
  "BAND_ORDER_INVALID",
  "BILLING_ENTITLEMENT_ROW_INVALID",
  "BILLING_OWNER_REF_INVALID",
  "BILLING_OWNER_UNKNOWN",
  "BILLING_PLAN_GAUGES_MISSING",
  "BILLING_PLAN_UNKNOWN",
  "BLANK_QUERY_REFUSED",
  "BLOCKED_TERMINAL_RETIRED",
  "BRANCH_FREEZE_EPSILON_PROVENANCE_MISSING",
  "BUDGET_SKIP_AFFECTED_NODES_REQUIRED",
  "CALIBRATION_STRATEGY_INVALID",
  "CALL_BUDGET_EXHAUSTED",
  "CALL_LANE_HELD_BACK",
  "CALL_LANE_STOPPED",
  "CALL_SITE_SEAT_ALREADY_MARKED",
  "CALL_SITE_SEAT_MARKER_REQUIRED",
  "CATCH_UP_ANSWER_NOT_FOUND",
  "CATCH_UP_DISCLOSURE_MISMATCH",
  "CATCH_UP_SOURCE_VERSION_CHANGED",
  "CATEGORICAL_SPAWN_CHILD_MISSING",
  "CLAIM_TYPE_COMPOSITION_MAP_INVALID",
  "CLAIM_TYPE_COMPOSITION_MAP_PROVENANCE_MISSING",
  "CLAIM_TYPE_COMPOSITION_MAP_UNRESOLVED",
  "COMPARING_JUDGE_SEATS_INVALID",
  "COMPLETENESS_GATE_FAILED",
  "COMPOSITION_BUDGET_UNRESOLVED",
  "COMPOSITION_CONTRACT_ERROR",
  "COMPOSITION_UNRESOLVED",
  "CONDITION_MARK_AFFECTED_NODES_REQUIRED",
  "CONDITION_MARK_RECORD_REQUIRED",
  "CONDITION_MARK_RECORD_WITHOUT_MARK",
  "CONDITION_MARK_REVIEW_REASON_UNTRUE",
  "CONDITION_MARK_TRANSPORT_REASON_UNTRUE",
  "CONFIGURED_PROVIDER_SET_INVALID",
  "CONFIGURED_PROVIDER_SET_UNRESOLVED",
  "CONSUMER_AUTHORIZATION_FAILED",
  "CONSUMER_CONTENT_REFUSED",
  "CONSUMER_PROVIDER_FAILED",
  "CONSUMER_PROVIDER_TIMED_OUT",
  "CONSUMER_PUBLIC_CIPHER_UNAVAILABLE",
  "CONSUMER_PUBLIC_SAMPLE_UNAVAILABLE",
  "CONTENT_CIPHER_UNAVAILABLE",
  "CONTENT_LEASE_SCOPE_CHANGED",
  "CONTENT_LEASE_SCOPE_EXPANSION_FORBIDDEN",
  "CONVERGENCE_CONTROLS_INVALID",
  "CONVERGENCE_CONTROLS_PROVENANCE_MISSING",
  "CONVERGENCE_CONTROLS_UNRESOLVED",
  "COST_ENVELOPE_CEILING_INVALID",
  "COST_ENVELOPE_CHARGE_UNREPRESENTABLE",
  "COST_ENVELOPE_DAY_INVALID",
  "COST_ENVELOPE_GUARD_INPUT_INVALID",
  "COST_ENVELOPE_KEEP_ROOM_INVALID",
  "COST_ENVELOPE_PRICE_INVALID",
  "COST_ENVELOPE_PRICE_UNPRICED",
  "COST_ENVELOPE_PROJECTION_INVALID",
  "COST_ENVELOPE_RESERVATION_TTL_INVALID",
  "COST_ENVELOPE_RUN_REQUIRED",
  "COST_ENVELOPE_SPEND_INVALID",
  "COST_ENVELOPE_USAGE_INVALID",
  "CRITERION_ID_DUPLICATE",
  "CRITERION_ID_INVALID",
  "CRITERION_LABEL_INVALID",
  "CRITIC_UNAVAILABLE_BAND_CAP_UNRESOLVED",
  "CRITIQUE_CONTEXT_NOT_ISOLATED",
  "DAILY_COST_ENVELOPE_REACHED",
  "DATABASE_POOL_FAILED",
  "DEBATE_EXPANSION_PARENT_MISSING",
  "DEBATE_MAKER_UNRESOLVED",
  "DEBATE_ROOT_MISSING",
  "DEBATE_SHAPE_RUNNER_UNCONFIGURED",
  "DECISION_IDEMPOTENCY_CONFLICT",
  "DECISION_IDENTITY_UNSERIALIZABLE",
  "DECISION_SPAWN_COUNT_INVALID",
  "DEEPENING_IDENTITY_MISSING",
  "DEEPENING_ROUND_INVALID",
  "DEPLOYMENT_REGISTER_UNAVAILABLE",
  "DERIVED_STANDING_RECORD_INVALID",
  "DIFFERENT_MAKER_REVIEWER_UNAVAILABLE",
  "DIGEST_NODE_IDS_NOT_UNIQUE",
  "DIGEST_NODE_SET_EMPTY",
  "DIGEST_SERVED_ROOT_ABSENT",
  "DISPUTED_RESOLUTION_REQUIRES_HUMAN",
  "DISTINCT_CERTIFICATION_CAPTURES_REQUIRED",
  "DUPLICATE_SNAPSHOT_NODE",
  "EDGE_BEARING_OUT_OF_RANGE",
  "EDGE_IDENTITY_CONFLICT",
  "EDGE_INTEGRITY_ERROR",
  "EDGE_MEASURED_MAGNITUDE_MISSING",
  "EDGE_MEASUREMENT_REFUSED",
  "EDGE_TARGET_MISSING",
  "EMPIRICAL_FINDINGS_MISSING",
  "EMPIRICAL_SETTLEMENT_MISSING",
  "EMPTY_DECISION_REASON",
  "EMPTY_EVENT_STREAM",
  "EMPTY_OVERLAY_OWNER",
  "EMPTY_PROPAGATION",
  "ENGINE_CATCH_UP_RULE_MISSING",
  "ENGINE_MAP_CHECK_UNBUDGETED",
  "ENGINE_RECORD_INVALID",
  "ENGINE_ROW_INVALID",
  "ENGINE_RUNNER_UNCONFIGURED",
  "ENGINE_SCORING_COMBINE_UNSUPPORTED",
  "ENVELOPE_EXHAUSTED_WITHOUT_VERIFIED_COMPONENTS",
  "ENVELOPE_FORMULA_INPUTS_INVALID",
  "ENVELOPE_FORMULA_INPUTS_PROVENANCE_MISSING",
  "ENVELOPE_FORMULA_INPUTS_UNRESOLVED",
  "ENVELOPE_TERMINAL_OVER_SERVED_STATEMENT",
  "ENVELOPE_VERIFIED_NODE_SET_EMPTY",
  "EVALUATOR_ADDON_OUTPUT_INVALID",
  "EVALUATOR_ADDON_POLICY_INVALID",
  "EVALUATOR_ADDON_RUN_ID_INVALID",
  "EVALUATOR_CATALOG_UNAVAILABLE",
  "EVALUATOR_CONSUMER_MODEL_NOT_ENUMERATED",
  "EVALUATOR_CONTRACT_ERROR",
  "EVALUATOR_DOMAIN_ASSIGNMENT_ADMISSION_MISMATCH",
  "EVALUATOR_DOMAIN_ID_INVALID",
  "EVALUATOR_DOMAIN_MODEL_ID_INVALID",
  "EVALUATOR_DOMAIN_MODEL_VERSION_INVALID",
  "EVALUATOR_DOMAIN_PROPOSAL_ARTIFACT_MISMATCH",
  "EVALUATOR_DOMAIN_PROVENANCE_INVALID",
  "EVALUATOR_DOMAIN_PROVIDER_INVALID",
  "EVALUATOR_DOMAIN_REFUSAL_REASON_INVALID",
  "EVALUATOR_DOMAIN_RUN_ID_INVALID",
  "EVALUATOR_GROWN_DOMAIN_PROVENANCE_REQUIRED",
  "EVALUATOR_HARVEST_RUN_ID_INVALID",
  "EVALUATOR_MAKER_PANEL_COLLISION",
  "EVALUATOR_OBJECTION_MISSING",
  "EVALUATOR_PROFILE_DERIVATION_CONFLICT",
  "EVALUATOR_PROFILE_STRATEGY_ROW_KEY_INVALID",
  "EVALUATOR_PROFILE_STRATEGY_SOURCE_REF_INVALID",
  "EVALUATOR_PROVIDER_ENDPOINT_FORBIDDEN",
  "EVALUATOR_PROVIDER_FAMILY_INVALID",
  "EVALUATOR_PROVIDER_FAMILY_UNRESOLVED",
  "EVALUATOR_PROVIDER_PANEL_COLLISION",
  "EVALUATOR_PROVIDER_SCOPE_UNAUTHORIZED",
  "EVALUATOR_RANK_DERIVATION_CONFLICT",
  "EVALUATOR_TAGGER_ARTIFACT_REQUIRED",
  "EVALUATOR_TAGGER_MAKER_MISMATCH",
  "EVALUATOR_TAGGER_OUTPUT_INVALID",
  "EVALUATOR_TAG_EVENT_REASON_INVALID",
  "EVALUATOR_TAG_INPUT_HASH_INVALID",
  "EVALUATOR_TAG_PROVENANCE_INVALID",
  "EVALUATOR_TAG_QUESTION_INVALID",
  "EVALUATOR_TAG_RUN_ID_INVALID",
  "EVALUATOR_VERDICT_INCOHERENT",
  "EVIDENCE_ITEM_REF_REQUIRED",
  "EVIDENCE_REPLAY_HANDLE_REQUIRED",
  "EXPLORATION_FLOOR_INVALID",
  "EXTERNAL_RESOLVER_REQUIRED",
  "FIXED_SINGLE_ROOT_SERVE_VIOLATED",
  "FRESHNESS_BOUND_INVALID",
  "FRESHNESS_REGISTER_ROW_REQUIRED",
  "FRESHNESS_SOURCE_MISSING",
  "GRAPH_CHILD_STRUCTURE_INVALID",
  "GRAPH_CYCLE_DETECTED",
  "GRAPH_CYCLE_WRITE_REJECTED",
  "GRAPH_PARENT_NOT_FOUND",
  "GRAPH_ROOT_STRUCTURE_INVALID",
  "GRAPH_RUN_MISMATCH",
  "HIDDEN_CONDITION_MARK_RECORD_INVALID",
  "HONESTY_FIELD_MISSING",
  "HONEST_MEDIAN_EMPTY",
  "INCONSISTENT_PRE_COMPOSITION_EVIDENCE",
  "INDEPENDENT_BUDGET_MARKS_CONFLATED",
  "INSTRUMENT_REF_REQUIRED",
  "INVALID_COMPOSITION_ATTEMPT",
  "JUDGEMENT_POLICY_UNRESOLVED",
  "JUDGES_VERDICT_INPUT_INVALID",
  "JUDGE_ASSIGNED_ROOT_V2_UNLENGTHED",
  // FW-B / F-I2: the judgement package's closed leg table refuses an undeclared
  // material name (packages/judgement/src/index.ts) on the way INTO the frame,
  // so the refusal travels the same path a schema failure does.
  "JUDGE_LEG_MATERIAL_UNDECLARED",
  "JUDGE_PARSE_FAILURE",
  "JUDGE_SCHEMA_FAILURE",
  "LABEL_BASIS_DISCLOSURE_MISMATCH",
  "LEVERAGE_ROOT_SCOPE_EMPTY",
  "LEVERAGE_ROUND_INCOMPLETE",
  "LEVERAGE_SUBTREE_ROOT_UNRECORDED",
  "LIFT_TARGET_ABSENT",
  "LIVENESS_AFFECTED_EMPTY",
  "LIVENESS_NODE_NOT_FOUND",
  "LIVENESS_PARENT_CYCLE",
  "LIVENESS_POLICY_INVALID",
  "LIVENESS_POLICY_PROVENANCE_MISSING",
  "LIVENESS_POLICY_UNRESOLVED",
  "LIVENESS_QUERY_INVALID",
  "LIVENESS_THRESHOLD_INVALID",
  "LIVENESS_TIME_INVALID",
  "MAKER_INVENTORY_UNSATISFIED",
  "MAKER_POLICY_INVALID",
  "MAKER_POSITION_DISCLOSURE_UNRESOLVED",
  "MAKER_POSITION_UNAVAILABLE",
  "MALFORMED_ARROW_ORDER",
  "MAP_CHECK_ENGINE_ONLY",
  "MAP_CHECK_IDS_INVALID",
  "MAP_ENGINE_REQUIRES_LENGTH",
  "MAP_GAP_ITEM_UNKNOWN",
  "MAP_RECORD_INVALID",
  "MAP_REPLY_UNREADABLE",
  "MAP_ROW_INVALID",
  "MEMORY_ASKER_SCOPE_MISMATCH",
  "MEMORY_DIFFERENCE_REQUIRED",
  "MEMORY_DISCLOSURE_GATE_FAILED",
  "MEMORY_MATCH_FACT_REQUIRED",
  "MEMORY_PRIOR_ANSWER_MISSING",
  "MEMORY_PULL_CAP_EXCEEDED",
  "MEMORY_PULL_POLICY_INVALID",
  "MEMORY_PULL_UNPINNED",
  "MEMORY_QUESTION_EMPTY",
  "MEMORY_QUESTION_NOT_CANONICAL",
  "MEMORY_RUN_NOT_FOUND",
  "MEMORY_RUN_NOT_OWNED",
  "MISSING_COMPOSITION_ARTIFACT",
  "MODEL_ASSERTED_EVIDENCE_SCORE_REFUSED",
  "MODEL_FAMILY_REQUIRED",
  "MULTI_MAKER_PLAN_REQUIRES_MULTIPLE_MAKERS",
  "NEGATIVE_CAPTURE_REQUIRED",
  "NODE_ID_REQUIRED",
  "NODE_REVIEW_PARSE_FAILURE",
  "NODE_REVIEW_SCHEMA_FAILURE",
  "NODE_REVIEW_UNAVAILABLE",
  "NONSPAWNING_DECISION_HAS_CHILD",
  "NO_ELIGIBLE_MODEL",
  "NO_SERVABLE_MAKER_POSITION_AFTER_REVIEW",
  "NO_USABLE_JUDGEMENTS",
  "OFF_PLAN_QUERY_REFUSED",
  "OFF_SUBJECT_SHARE_REQUIRED",
  "OPERATOR_RESOLUTION_MISSING",
  "OPPOSITION_QUERY_REQUIRED",
  "OPTION_CRITERION_UNRESOLVED",
  "OPTION_ID_DUPLICATE",
  "OPTION_ID_INVALID",
  "OPTION_LABEL_INVALID",
  "ORG_POLICY_PROFILE_INVALID",
  "OVERLAY_DETACHMENT_VIOLATION",
  "OVERLAY_RUN_MISMATCH",
  "OWNER_ASK_ADMISSION_SCOPE_EXPANSION_FORBIDDEN",
  "OWNER_PRIVATE_HISTORY_SCAN_SATURATED",
  "PANEL_DISCOVERY_POLICY_UNRESOLVED",
  "PANEL_WEIGHTING_CONTROLS_INVALID",
  "PANEL_WEIGHTING_CONTROLS_PROVENANCE_MISSING",
  "PANEL_WEIGHTING_CONTROLS_UNRESOLVED",
  "PANEL_WEIGHTING_UNRESOLVED",
  "PARTIAL_SCORE_RUN_IDENTITY",
  "PERSON_ALLOWANCE_REACHED",
  "POSITIVE_CAPTURE_REQUIRED",
  "PRESENT_SIGNAL_FRESHNESS_UNKNOWN",
  "PREVIEW_LINE_UP_ENV_CONFLICT",
  "PREVIEW_LINE_UP_POLICY_INVALID",
  "PREVIEW_LINE_UP_REQUIRED",
  "PREVIEW_LINE_UP_WITHOUT_PREVIEW",
  "PRIVATE_CONTENT_ERASED",
  "PRODUCER_GRADING_FORBIDDEN",
  "PRODUCING_RUN_REQUIRED",
  "PRODUCT_ROLE_POLICY_DUPLICATE",
  "PRODUCT_ROLE_POLICY_INVALID",
  "PRODUCT_ROLE_POLICY_PROVENANCE_MISSING",
  "PRODUCT_ROLE_POLICY_REGISTER_COUNT_MISMATCH",
  "PRODUCT_ROLE_POLICY_REGISTER_UNSEALED",
  "PRODUCT_ROLE_POLICY_UNRESOLVED",
  // FW-B / F-I2: every refusal packages/providers/src/prompt-frame.ts can raise —
  // the BUILDER's six as well as the DOOR's five. A refused packet short-circuits
  // the gateway, is re-thrown by the phase catch and reaches the task boundary;
  // without these rows it became `UNRECOGNIZED_DOMAIN_ERROR` — durable state
  // naming nothing, which is the defect codex r1b F3 closed for the provider
  // subclasses. The list is swept from that file by test, so a seventh refusal
  // added there cannot land without a row here.
  "PROMPT_CANARY_UNAVAILABLE",
  "PROMPT_CONTRACT_INCOMPLETE",
  "PROMPT_FENCE_UNAVAILABLE",
  "PROMPT_FRAME_ABSENT",
  "PROMPT_FRAME_FENCE_FORGED",
  "PROMPT_FRAME_FENCE_MISMATCH",
  "PROMPT_FRAME_FOREIGN_TURN",
  "PROMPT_FRAME_MATERIAL_MALFORMED",
  "PROMPT_INSTRUCTION_RESERVED_TOKEN",
  "PROMPT_MATERIAL_FIELD_NAME_INVALID",
  "PROMPT_PATCH_NOT_APPLICABLE",
  "PROMPT_REPAIR_NOT_A_LOCATOR",
  "PROMPT_REVISION_NOT_APPLICABLE",
  "PROPAGATION_MAGNITUDE_INVALID",
  "PROPAGATION_RECEIPT_INVALID",
  "PROPAGATION_RECEIPT_MISSING",
  "PROPAGATION_STRENGTH_INVALID",
  "PROPER_SCORE_INVALID",
  "PROTECTED_CITATION_COMPARE_SKIPPED",
  "PROVIDER_CALL_FAILED",
  "PROVIDER_CALL_INSIDE_TRANSACTION",
  "PROVIDER_CONTENT_UNACCEPTED",
  "PROVIDER_CONTEXT_WINDOW_EXCEEDED",
  "PROVIDER_RUN_REQUIRED",
  "PROVIDER_THINKING_LEVEL_CHANGED",
  "PROVIDER_THINKING_LEVEL_UNSUPPORTED",
  "PROVIDER_USAGE_CAP",
  "PROVIDER_USAGE_INVALID",
  "PROVIDER_USAGE_UNREPORTED",
  "PUBLICATION_LEASE_CONTENDED",
  "PUBLICATION_LEASE_SCOPE_EXPANSION_FORBIDDEN",
  "QUERY_SET_REF_REQUIRED",
  "RAW_ARTIFACT_RUN_REQUIRED",
  "RECONSTRUCTION_INPUT_MISSING",
  "RECOVERY_POLICY_DUPLICATE",
  "RECOVERY_POLICY_INVALID",
  "RECOVERY_POLICY_PROVENANCE_MISSING",
  "RECOVERY_POLICY_REGISTER_COUNT_MISMATCH",
  "RECOVERY_POLICY_REGISTER_UNSEALED",
  "RECOVERY_POLICY_UNRESOLVED",
  "REGENERATION_POLICY_MISMATCH",
  "REGENERATION_POLICY_UNRECORDED",
  "REGENERATION_REJECTION_EVIDENCE_MISSING",
  "RETIRED_SERVED_ROOT_RULE_NOT_WRITABLE",
  "REVISION_TRIGGER_NOT_FOUND",
  "RISK_TIER_POLICY_INVALID",
  "RISK_TIER_POLICY_PROVENANCE_MISSING",
  "RISK_TIER_POLICY_UNRESOLVED",
  "RIVAL_CARVER_UNAVAILABLE",
  "RUNNER_CLAIM_LOST",
  "RUNNER_DISCLOSURE_PIPELINE_FAILED",
  "RUNNER_FAILURE_STATE_NOT_RECORDED",
  "RUNNER_TIME_LIMIT_REACHED",
  "RUN_CEILING_BELOW_FIRST_CALL",
  "RUN_CEILING_BELOW_ONE_CALL",
  "RUN_CONTENT_ENCRYPTION_REQUIRED",
  "RUN_CONTENT_ROLLBACK_INCOMPLETE",
  "RUN_COST_ENVELOPE_EXHAUSTED",
  "RUN_COST_ENVELOPE_MONEY_REACHED",
  "RUN_COST_ENVELOPE_ROOM_KEPT",
  "RUN_COST_ENVELOPE_UNRESOLVED",
  "RUN_DEPTH_PARAMS_INVALID",
  "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM",
  "RUN_ENVELOPE_BASIS_INVALID",
  "RUN_FROZEN_HEAD_READ_FAILED",
  "RUN_HANDOVER_IMPOSSIBLE",
  "RUN_HOLD_RECORDER_UNRESOLVED",
  "RUN_LEGACY_ASKER_INVALID",
  "RUN_MAKER_COUNT_INVALID",
  "RUN_MONTH_PAUSED",
  "RUN_NOT_FOUND",
  "RUN_OWNER_INVALID",
  "RUN_OWNER_RAW_ID_FORBIDDEN",
  "RUN_OWNER_REF_INVALID",
  "RUN_PRINCIPAL_SESSION_MISMATCH",
  "RUN_ROLE_ASSIGNMENT_INVALID",
  "RUN_ROLE_ROTATION_INVALID",
  "RUN_SETTINGS_VERSION_DRIFT",
  "RUN_SETTINGS_VERSION_UNKNOWN",
  "SCALAR_DECISION_CANNOT_SPAWN",
  "SCORECARD_INTERVAL_INVALID",
  "SCORECARD_TASK_CLASS_AMBIGUOUS",
  "SCORECARD_TASK_CLASS_MAP_INVALID",
  "SCORECARD_TASK_CLASS_UNRESOLVED",
  "SCORED_REJECTED_EVIDENCE_REFUSED",
  "SCORING_OPERATOR_UNRESOLVED",
  "SELF_ROUTING_FORBIDDEN",
  "SENSITIVITY_FEEDBACK_ORDER_INVALID",
  "SEQUENCE_ALLOCATION_FAILED",
  "SERVED_NUMBER_NOT_FOUND",
  "SERVED_ROOT_JUDGEMENT_UNRESOLVED",
  "SERVED_ROOT_JUDGES_WINNER_UNSERVABLE",
  "SERVED_ROOT_STRENGTH_UNRESOLVED",
  "SERVED_ROOT_UNRESOLVED",
  "SERVED_STATEMENT_CITES_NO_VERIFIED_NODE",
  "SERVE_DISCLOSURE_RECORD_INVALID",
  "SERVE_DISCLOSURE_ROW_INVALID",
  "SERVE_DRAFT_UNRESOLVED",
  "SERVE_FLOOR_REASON_UNRESOLVED",
  "SERVE_GATE_CHAIN_FAILED",
  "SERVE_ITEMS_NOT_A_LIST",
  "SERVE_ITEM_INVALID",
  "SERVE_ITEM_OUT_OF_NODE_SET",
  "SERVE_LEDGER_APPEND_FAILED",
  "SERVE_NODE_IDS_NOT_UNIQUE",
  "SERVE_NODE_SET_EMPTY",
  "SERVE_OUTPUT_NOT_FROM_LEDGER",
  "SERVE_POLICY_UNRESOLVED",
  "SERVE_STATUS_UNKNOWN",
  "SESSION_POLICY_INVALID",
  "SESSION_POLICY_UNRESOLVED",
  "SETTINGS_CHECK_NO_AI_CALL",
  "SETTINGS_HASH_UNDECLARED",
  "SETTINGS_VERSION_UNSUPPORTED",
  "SETTLEMENT_FIELD_REQUIRED",
  "SETTLEMENT_IDENTITY_INVALID",
  "SETTLEMENT_NUMBER_INVALID",
  "SETTLEMENT_PROVENANCE_INVALID",
  "SETTLEMENT_RACE_WITHOUT_WINNER",
  "SETTLEMENT_READ_BACK_FAILED",
  "SHADOW_SUBJECT_REQUIRED",
  "SHADOW_UNLOCK_REQUIRED",
  "SOURCE_REF_REQUIRED",
  "SPAWN_SLOT_IDENTITY_CONFLICT",
  "STOPPING_DEPTH_CEILING_INVALID",
  "STOPPING_EXPECTED_ROOT_COUNT_INVALID",
  "STOPPING_MEASURED_EDGE_COUNT_INVALID",
  "STOPPING_PREVIOUS_ROUND_MISSING",
  "STOPPING_ROOT_SCOPE_EMPTY",
  "STOPPING_ROOT_SCOPE_MAKER_COUNT_INVALID",
  "STOPPING_ROOT_SCOPE_OVERFULL",
  "STOPPING_ROOT_STRENGTH_UNRESOLVED",
  "STOPPING_ROUND_COUNT_INVALID",
  "STORED_RESULT_MISSING",
  "STORY_PROVIDER_SCOPE_UNAUTHORIZED",
  "STORY_ROW_INVALID",
  "STRENGTH_LINEAGE_UNRESOLVED",
  "STRUCTURAL_CEILING_BACKUPSEQUENCESPROVISIONED_INVALID",
  "STRUCTURAL_CEILING_BRANCHINGFACTOR_INVALID",
  "STRUCTURAL_CEILING_COMPOSITIONSEGMENTCAP_INVALID",
  "STRUCTURAL_CEILING_COMPOSITION_SHAPE_INCOHERENT",
  "STRUCTURAL_CEILING_DEPTH_ABOVE_SEALED_MAXIMUM",
  "STRUCTURAL_CEILING_DEPTH_INVALID",
  "STRUCTURAL_CEILING_EVALUATORMAXROUNDS_INVALID",
  "STRUCTURAL_CEILING_FINALRETRYATTEMPTS_INVALID",
  "STRUCTURAL_CEILING_FIXEDORGANSPERCOMPOSITION_INVALID",
  "STRUCTURAL_CEILING_INPUTS_UNRESOLVED",
  "STRUCTURAL_CEILING_JUDGEMAXATTEMPTS_INVALID",
  "STRUCTURAL_CEILING_MAXCOOLDOWNHOLDSPERRUN_INVALID",
  "STRUCTURAL_CEILING_MAXDEPTH_INVALID",
  "STRUCTURAL_CEILING_MAXRECOMPOSE_INVALID",
  "STRUCTURAL_CEILING_ORGANMAXATTEMPTS_INVALID",
  "STRUCTURAL_CEILING_PANELSIZE_INVALID",
  "STRUCTURAL_CEILING_REVIEWERCALLSPERNODE_INVALID",
  "STRUCTURAL_CEILING_SYNTHESIS_ROUNDS_INCOHERENT",
  "STRUCTURAL_CEILING_SYNTHESIZERMAXROUNDS_INVALID",
  "STRUCTURAL_CEILING_TREE_INVALID",
  "SUPERSEDED_ANSWER_IDENTITY_MISMATCH",
  "SUPERSEDED_ANSWER_NOT_FOUND",
  "SYNTHESIS_CANDIDATE_REF_MISSING",
  "SYNTHESIS_LOOP_PRODUCED_NO_CANDIDATE",
  "SYNTHESIS_NO_ARTIFACT",
  "SYNTHESIS_REQUEST_NOT_FRESH_CONTEXT",
  "SYNTHESIS_ROLE_CONTROLS_INVALID",
  "SYNTHESIS_ROLE_CONTROLS_PROVENANCE_MISSING",
  "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED",
  "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM",
  "SYNTHESIS_ROLE_PROVIDER_UNRESOLVED",
  "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED",
  "SYNTHESIS_TRANSPORT_DEATH",
  "TERMINAL_ACTIVATION_DRAIN_FAILED",
  "TERMINAL_ACTIVATION_EVALUATION_FAILED",
  "TERMINAL_ACTIVATION_EVALUATOR_UNRESOLVED",
  "TERMINAL_ACTIVATION_UNRESOLVED",
  "TERMINAL_FACT_READ_FAILED",
  "TERMINAL_ROW_NOT_EVALUATABLE",
  "TERMINAL_STATE_READ_FAILED",
  "TIER_PROVENANCE_MISSING",
  "UNDERCUT_TARGET_INVALID",
  "UNSERVED_MAKER_POSITION_UNRESOLVED",
  "UNSUPPRESSED_BAND_REQUIRED",
  "VALUE_CRITERIA_EMPTY",
  "VALUE_OPTIONS_INSUFFICIENT",
  "VALUE_PHASE_NOT_READY",
  "VERDICT_LABEL_BASIS_AMBIGUOUS",
  "VERDICT_LABEL_BASIS_UNRESOLVED",
  "VERDICT_LABEL_CONTROLS_INVALID",
  "VERDICT_LABEL_CONTROLS_PROVENANCE_MISSING",
  "VERDICT_LABEL_CONTROLS_UNRESOLVED",
  "VERDICT_LABEL_INPUT_INVALID",
  "WAITING_LINE_REQUIRES_BAND",
  "WAIT_RESOLUTION_INCOMPLETE",
  "WAIT_RESOLUTION_NOT_CURRENT",
  "WAY_OF_KNOWING_DOWNGRADE_NODE_UNRESOLVED",
  "WEIGHT_CRITERION_INVALID",
  "WEIGHT_VALUE_INVALID",
  "WEIGHT_VECTOR_CRITERIA_MISMATCH",
  "WEIGHT_VECTOR_EMPTY",
  "WEIGHT_VECTOR_ZERO",
  "WORK_ITEM_WITHOUT_RUN"
]);

const KNOWN_DOMAIN_DIAGNOSTICS: ReadonlyMap<string, string> = new Map(
  KNOWN_DOMAIN_CODES.map((code) => [code, code] as const)
);

/**
 * Failure constants that can arrive as the `message` of a PLAIN error (not a
 * TypedDomainError, which is answered by its own `code` above) on the paths these
 * two formatters see. Two producer categories, both enumerated mechanically at
 * commit d5b4f7f568aceec55a9cfca72b62473e7ee26c19 and cited per constant in
 * logs/diag-bounded/r0-03-allow-list-citations.log (the saved artifact name):
 *
 *   TypeScript  grep -rEn 'new (Error|TypeError|RangeError|SyntaxError)("[A-Z][A-Z0-9_]{1,63}"'
 *               --include='*.ts' packages apps/api/src | grep -v /tests/
 *   PostgreSQL  grep -rnoE "MESSAGE *= *'[A-Z][A-Z0-9_]{1,63}'" migrations/*.sql
 *               (a RAISE EXCEPTION reaches the driver as DatabaseError.message)
 *
 * Scope of that sweep, and what it deliberately leaves out: apps/ui,
 * apps/evaluator-worker, apps/replay and apps/scheduler are separate processes
 * that neither formatter's module imports; every apps/runner/src/dev-*.ts and
 * main.ts constant is excluded because apps/runner/src/index.ts imports none of
 * those modules, so none of them is reachable from executeWorkItem.
 *
 * WHAT MEMBERSHIP MEANS: the sweep is evidence that the constant is a LITERAL
 * MESSAGE DECLARED at that file and line. It is NOT evidence that the constant
 * propagates to a formatter, and several demonstrably do not — codex r1 traced
 * PROVIDER_PROBE_RESPONSE_INVALID (consumed by the catch at provider-probe.ts:115)
 * and PSEUDONYM_ALLOCATION_EXHAUSTED (replaced by AUTH_REGISTRATION_FAILED at
 * registration.ts:1437). The list is an over-approximation, on purpose and in the
 * safe direction: admitting a constant that never arrives costs nothing, because
 * the value returned on a hit is this block's own literal. Under-inclusion costs
 * only diagnostic detail — an unlisted constant degrades to the error-class
 * category or to the fallback, which is safe and visible. Both copies are
 * identical, so a constant that can only reach one formatter is inert in the other.
 */
const KNOWN_FAILURE_CONSTANTS: readonly string[] = Object.freeze([
  "ACCOUNT_CREATE_OUTCOME_MISSING",
  "ACCOUNT_CREATE_RECEIPT_INVALID",
  "ACCOUNT_DUPLICATE_ID_MISSING",
  "ACCOUNT_ERASURE_PREPARED",
  "ACCOUNT_NOTIFICATION_CHANNEL_REQUIRED",
  "ACCOUNT_NOT_ACTIVE",
  "ACCOUNT_RECOVERY_BINDING_IMMUTABLE",
  "ADDON_GRADING_LINEAGE_UNRESOLVED",
  "API_AUTHORIZATION_SYSTEM_DATABASE_URL_MUST_BE_SEPARATE",
  "API_AUTHORIZATION_SYSTEM_DATABASE_URL_REQUIRED",
  "API_SYSTEM_DATABASE_URL_MUST_BE_SEPARATE",
  "API_SYSTEM_DATABASE_URL_REQUIRED",
  "ARGON2_POOL_CAPACITY_INVALID",
  "ARGON2_POOL_WORKER_COUNT_INVALID",
  "ASK_ADMISSION_DATABASE_POOLS_MUST_BE_SEPARATE",
  "ATTEMPT_LEDGER_CONSUMPTION_INVALID",
  "ATTEMPT_LEDGER_PENDING_INVALID",
  "AUDIT_ATTEMPT_NOT_CONSUMED",
  "AUDIT_ATTEMPT_REQUIRED",
  "AUDIT_CANONICAL_VALUE_INVALID",
  "AUDIT_CHAIN_INVALID",
  "AUDIT_CONTEXT_DIGEST_INVALID",
  "AUDIT_EVENT_INVALID",
  "AUDIT_EVENT_SEMANTICS_INVALID",
  "AUDIT_EVENT_TARGET_INVALID",
  "AUDIT_EVENT_TYPE_RESERVED",
  "AUDIT_OPERATION_CAPABILITY_REQUIRED",
  "AUDIT_SUCCESS_REQUIRES_DOMAIN_CAPABILITY",
  "AUDIT_TOKEN_MUST_BE_RANDOM_UUID_V4",
  "AUTHORIZATION_DATABASE_URL_MUST_BE_SEPARATE",
  "AUTHORIZATION_DATABASE_URL_REQUIRED",
  "AUTH_RATE_LIMIT_POLICY_INVALID",
  "AUTH_RISK_SIGNAL_CONTEXT_INVALID",
  "AUTH_RISK_SIGNAL_CROSS_ACCOUNT",
  "AUTH_RISK_SIGNAL_IMMUTABLE",
  "AUTH_RISK_SIGNAL_KIND_INVALID",
  "AUTH_RISK_SIGNAL_POISONED",
  "AUTH_RISK_SIGNAL_PURGE_LIMIT_INVALID",
  "AUTH_RISK_SIGNAL_PURGE_OUTCOME_INVALID",
  "AUTH_RISK_SIGNAL_SCAN_SATURATED",
  "AUTH_RISK_SIGNAL_SCOPE_AMBIGUOUS",
  "AUTH_RISK_SIGNAL_SCOPE_UNRESOLVED",
  "BLIND_SAMPLE_REASONS_INVALID",
  "CAPTURE_QUEUE_CAPACITY_INVALID",
  "CONFIGURED_PROVIDER_DUPLICATE",
  "CONSUMER_OUTPUT_WRITE_FAILED",
  "CONSUMER_PROVIDER_ISOLATION_FAILED",
  "CONTENT_ATTESTATION_INVALID",
  "CONTENT_ATTESTATION_REQUIRED",
  "CONTENT_ATTESTATION_RUN_UNRESOLVED",
  "CONTENT_ATTESTATION_SCOPE_UNRESOLVED",
  "CONTENT_ATTESTATION_SECRET_UNRESOLVED",
  "CONTENT_ATTESTATION_STATE_INVALID",
  "CONTENT_BLIND_INDEX_CARRIER_UNDECLARED",
  "CONTENT_BLIND_INDEX_STATE_INVALID",
  "CONTENT_BLIND_INDEX_V1_KEY_MUST_BE_RETIRED",
  "CONTENT_BLIND_INDEX_V1_ROWS_FORBIDDEN",
  "CONTENT_CIPHER_ALREADY_CONFIGURED",
  "CONTENT_DERIVED_LOCATOR_CARRIER_UNDECLARED",
  "CONTENT_DERIVED_LOCATOR_V1_ROWS_FORBIDDEN",
  "CONTENT_ENCRYPTION_KEY_PATHS_REQUIRED",
  "CONTENT_LEASE_RUN_REQUIRED",
  "CONTENT_LEASE_UNLOCK_FAILED",
  "CONTENT_LOCATOR_RUN_UNRESOLVED",
  "CONTENT_PROVISION_DATABASE_ROLE_ATTESTATION_FAILED",
  "CONTENT_PROVISION_DATABASE_ROLE_MUST_BE_ISOLATED",
  "CONTENT_PROVISION_DATABASE_URL_MUST_BE_SEPARATE",
  "CONVERGENCE_EPSILON_INVALID",
  "DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED",
  "DATA_EXPORT_DATABASE_URL_MUST_BE_SEPARATE",
  "DATA_EXPORT_DATABASE_URL_REQUIRED",
  "ENCRYPTED_RUN_OWNER_INVALID",
  "ENCRYPTED_RUN_OWNER_TRANSFER_REQUIRES_REWRAP",
  "ERASURE_DATABASE_ROLE_ATTESTATION_FAILED",
  "ERASURE_DATABASE_ROLE_MUST_BE_ISOLATED",
  "ERASURE_DATABASE_URL_MUST_BE_SEPARATE",
  "ERASURE_NOTIFICATION_BINDING_IMMUTABLE",
  "ERASURE_NOTIFICATION_CHANNEL_INVALID",
  "ERASURE_NOTIFICATION_ERROR_CODE_INVALID",
  "ERASURE_NOTIFICATION_LEASE_UNLOCK_FAILED",
  "ERASURE_NOTIFICATION_REQUEST_INVALID",
  "EVALUATOR_ADDON_ADVISORY_UNLOCK_FAILED",
  "EVALUATOR_ADDON_OBSERVATION_CONFLICT",
  "EVALUATOR_ADDON_RUN_ORDINAL_INVALID",
  "EVALUATOR_ADDON_SAMPLE_INTERVAL_INVALID",
  "EVALUATOR_ADDON_TIME_INVALID",
  "EVALUATOR_CONSUMER_SELECTION_INVALID",
  "EVALUATOR_CONSUMER_SELECTION_TIME_INVALID",
  "EVALUATOR_DEV_MENU_DATABASE_URL_REQUIRED",
  "EVALUATOR_DEV_MENU_PRODUCTION_FORBIDDEN",
  "EVALUATOR_DEV_MENU_REGISTER_VERSION_REQUIRED",
  "EVALUATOR_HARVEST_TIME_INVALID",
  "EVALUATOR_JUDGE_RANK_INVALID",
  "EVALUATOR_JUDGE_SEAT_COUNT_INVALID",
  "EVALUATOR_LEDGER_SCOPE_UNAUTHORIZED",
  "EVALUATOR_PRIVATE_CONSUMER_OUTPUT_FORBIDDEN",
  "EVALUATOR_PROFILE_DERIVATION_VERSION_INVALID",
  "EVALUATOR_PROFILE_TIME_INVALID",
  "EVALUATOR_PUBLIC_AGGREGATE_OUTPUT_REQUIRED",
  "EVALUATOR_REGISTER_VERSION_INVALID",
  "EVALUATOR_SEAT_COUNT_INVALID",
  "EVALUATOR_SEAT_SHARE_CANDIDATE_DUPLICATE",
  "EVALUATOR_SEAT_SHARE_DEPTH_INVALID",
  "EVALUATOR_SEAT_SHARE_FORMULA_VERSION_INVALID",
  "EVALUATOR_SEAT_SHARE_POLICY_RECEIPT_INVALID",
  "EVALUATOR_SEAT_SHARE_PREMIUM_DEPTH_INVALID",
  "EVALUATOR_SEAT_SHARE_PROWESS_RANK_INVALID",
  "EVALUATOR_SEAT_SHARE_RELATIVE_COST_INVALID",
  "EVALUATOR_SEAT_SHARE_WEIGHT_INVALID",
  "EVALUATOR_SHADOW_DECISION_WRITE_FAILED",
  "IDENTITY_CHANNEL_UNSUPPORTED",
  "IDENTITY_CHILD_PARENT_IMMUTABLE",
  "IDENTITY_OWNER_REF_IMMUTABLE",
  "IDENTITY_PSEUDONYM_IMMUTABLE",
  "IDENTITY_USER_NOT_FOUND",
  "LEGACY_RUN_CLAIM_INVALID",
  "LEGACY_RUN_CLAIM_RESULT_INVALID",
  "LOGIN_RISK_SIGNAL_SCOPE_UNRESOLVED",
  "MAIL_OPERATOR_CODE_INVALID",
  "MFA_FAILURE_REASON_INVALID",
  "MFA_POLICY_UNRESOLVED",
  "MFA_RECOVERY_CODE_SET_INVALID",
  "MODEL_CALL_USAGE_EMPTY",
  "MODEL_CALL_USAGE_INVALID",
  "MODEL_CALL_USAGE_TOKEN_INVALID",
  "MODEL_CALL_USAGE_TOTAL_MISMATCH",
  "MODEL_CALL_USAGE_WRITE_FAILED",
  "OBS_CAPTURE_SELF_TEMPLATE_MISSING",
  "OWNED_RUN_LOCK_SCOPE_INVALID",
  "OWNER_ASK_ADMISSION_LEASE_UNLOCK_FAILED",
  "OWNER_REF_UNRESOLVED",
  "OWN_MAIL_CONFIGURATION_INVALID",
  "PASSKEY_CREDENTIAL_BINDING_IMMUTABLE",
  "PASSKEY_SIGNATURE_COUNTER_DECREASE",
  "PRIVATE_CONTENT_ERASED",
  "PRIVATE_CONTENT_OWNER_INACTIVE",
  "PRIVATE_ERASURE_AUDIT_BINDING_REQUIRED",
  "PRODUCER_GRADING_FORBIDDEN",
  "PROVIDER_DISCOVERY_TARGETS_INVALID",
  "PROVIDER_DISCOVERY_TARGETS_REQUIRED",
  "PROVIDER_DISCOVERY_TARGET_BASE_URL_INVALID",
  "PROVIDER_DISCOVERY_TARGET_DUPLICATE",
  "PROVIDER_DISCOVERY_TARGET_SET_MISMATCH",
  "PROVIDER_PROBE_FRESHNESS_INVALID",
  "PROVIDER_PROBE_INVALID",
  "PROVIDER_PROBE_RESPONSE_INVALID",
  "PROVIDER_PROBE_TIMEOUT_INVALID",
  "PROVIDER_PROBE_UNAVAILABLE",
  "PSEUDONYM_ALLOCATION_EXHAUSTED",
  "PUBLICATION_AUDIT_HEAD_CHANGED",
  "PUBLICATION_CLEANUP_DATABASE_ROLE_INVALID",
  "PUBLICATION_CLEANUP_DATABASE_URL_MUST_BE_SEPARATE",
  "PUBLICATION_CLEANUP_DATABASE_URL_REQUIRED",
  "PUBLICATION_DATABASE_ROLES_MUST_BE_SEPARATE",
  "PUBLICATION_DATABASE_ROLE_ATTESTATION_FAILED",
  "PUBLICATION_KEY_DOMAIN_MUST_BE_SEPARATE",
  "PUBLICATION_KEY_EXISTS",
  "PUBLICATION_KEY_PATHS_REQUIRED",
  "PUBLICATION_KEY_PROVISION_CLEANUP_PENDING",
  "PUBLICATION_KEY_PROVISION_INTENT_INCOMPLETE",
  "PUBLICATION_KEY_STORE_PATH_REQUIRED",
  "PUBLICATION_LEASE_REF_REQUIRED",
  "PUBLICATION_LEASE_UNLOCK_FAILED",
  "PUBLICATION_REF_ALLOCATION_FAILED",
  "PUBLICATION_REF_REPLAY",
  "PUBLICATION_REQUIRES_CONTENT_ENCRYPTION",
  "PUBLICATION_V2_AUDIT_BINDING_REQUIRED",
  "PUBLICATION_V2_REF_BINDING_REQUIRED",
  "PUBLIC_AGGREGATE_PROVIDER_CONFIGURATION_INVALID",
  "RATE_LIMIT_REFUSAL_AGGREGATE_INVALID",
  "RAW_ARTIFACT_RUN_REQUIRED",
  "RECOVERY_ENUMERATION_FLOOR_INVALID",
  "RECOVERY_PUBLIC_RESPONSE_POLICY_INVALID",
  "RECOVERY_RISK_SIGNAL_SCOPE_UNRESOLVED",
  "RECOVERY_START_CANDIDATE_AMBIGUOUS",
  "RECOVERY_START_INPUT_INVALID",
  "RECOVERY_START_OUTCOME_INVALID",
  "REDACTOR_RETURNED_UNBRANDED_ENVELOPE",
  "REGISTER_REQUIRED_ROW_VERSION_INVALID",
  "REGISTRATION_HASH_CANCELLED",
  "RELATIVE_COST_RUNTIME_CLASS_MISMATCH",
  "RELATIVE_COST_WINDOW_INVALID",
  "RELATIVE_COST_WINDOW_ORDER_INVALID",
  "RESEND_COOLDOWN_INVALID",
  "RESEND_RECEIPT_INVALID",
  "RUN_CONTENT_KEY_EXISTS",
  "RUN_CONTENT_KEY_OWNER_REF_INVALID",
  "RUN_CONTENT_KEY_RUN_ID_INVALID",
  "RUN_CONTENT_KEY_STORE_PATH_REQUIRED",
  "RUN_CONTENT_KEY_USER_ID_INVALID",
  "RUN_EXECUTION_REF_ALLOCATION_FAILED",
  "RUN_EXECUTION_REF_REQUIRED",
  "RUN_KEY_PROVISION_INTENT_INCOMPLETE",
  "RUN_LEGACY_ASKER_INVALID",
  "RUN_OWNERSHIP_OWNER_REF_NOT_ACTIVE",
  "RUN_OWNERSHIP_OWNER_REF_NOT_UUID_V4",
  "RUN_OWNERSHIP_PRINCIPAL_INVALID",
  "RUN_OWNERSHIP_RUN_NOT_FOUND",
  "RUN_OWNER_REF_INVALID",
  "S10_ENCRYPTED_RUN_OWNER_REWRAP_REQUIRED",
  "S10_IDENTITY_SESSION_REF_MIGRATION_REQUIRED",
  "S10_PUBLICATION_ACTOR_REF_MIGRATION_REQUIRED",
  "S10_WHATSAPP_CHANNEL_UNSUPPORTED",
  "S7_RAW_USER_ID_IN_IMMUTABLE_MEMORY",
  "S7_RAW_USER_ID_IN_IMMUTABLE_RUN",
  "SERVER_RUN_ENCRYPTION_INTENT_REQUIRED",
  "SESSION_BINDING_KEY_INVALID",
  "SESSION_CREDENTIAL_HASH_INVALID",
  "SETTLEMENT_WATCH_HANDLE_REQUIRED",
  "SPOOL_ENVELOPE_MAX_BYTES_INVALID",
  "SPOOL_ENVELOPE_TOO_LARGE",
  "SPOOL_FD_IDENTITY_CHANGED",
  "SPOOL_FD_INVALID",
  "SPOOL_REQUIRES_POST_REDACTION_ENVELOPE",
  "SPOOL_REQUIRES_PREPARED_POST_REDACTION_RECORD",
  "SPOOL_STREAM_POISONED",
  "SPOOL_WRITE_INCOMPLETE",
  "USER_DEK_STORE_PATH_REQUIRED",
  "USER_DEK_STORE_USER_ID_INVALID",
  "VERIFICATION_DELIVERY_OUTCOME_INVALID",
  "ZONE_FLUSH_INTERVAL_INVALID",
  "ZONE_FLUSH_JITTER_INVALID"
]);

/**
 * Keyed by `message`, valued by this block's own literal, so the string returned
 * on a hit is never the caught object's string even when the two are equal.
 */
const KNOWN_FAILURE_MESSAGES: ReadonlyMap<string, string> = new Map(
  KNOWN_FAILURE_CONSTANTS.map((constant) => [constant, constant] as const)
);

/**
 * Recognized Node/libuv system codes, keyed by `error.code`. A Node system
 * rejection is a plain `Error` whose class says nothing, so `code` is consulted
 * before `name`. Node's much larger `ERR_*` vocabulary is deliberately absent:
 * those arrive with a class that the class map below already answers.
 */
const DEPENDENCY_CODE_CATEGORIES: ReadonlyMap<string, string> = new Map([
  ["ENOENT", "DEPENDENCY_NODE_ENOENT"],
  ["EACCES", "DEPENDENCY_NODE_EACCES"],
  ["EPERM", "DEPENDENCY_NODE_EPERM"],
  ["EISDIR", "DEPENDENCY_NODE_EISDIR"],
  ["ENOTDIR", "DEPENDENCY_NODE_ENOTDIR"],
  ["EEXIST", "DEPENDENCY_NODE_EEXIST"],
  ["EMFILE", "DEPENDENCY_NODE_EMFILE"],
  ["ENFILE", "DEPENDENCY_NODE_ENFILE"],
  ["ENOSPC", "DEPENDENCY_NODE_ENOSPC"],
  ["ECONNREFUSED", "DEPENDENCY_NODE_ECONNREFUSED"],
  ["ECONNRESET", "DEPENDENCY_NODE_ECONNRESET"],
  ["ECONNABORTED", "DEPENDENCY_NODE_ECONNABORTED"],
  ["ETIMEDOUT", "DEPENDENCY_NODE_ETIMEDOUT"],
  ["ENOTFOUND", "DEPENDENCY_NODE_ENOTFOUND"],
  ["EPIPE", "DEPENDENCY_NODE_EPIPE"],
  ["EHOSTUNREACH", "DEPENDENCY_NODE_EHOSTUNREACH"],
  ["ENETUNREACH", "DEPENDENCY_NODE_ENETUNREACH"],
  ["EADDRINUSE", "DEPENDENCY_NODE_EADDRINUSE"],
  ["EAI_AGAIN", "DEPENDENCY_NODE_EAI_AGAIN"],
  ["ABORT_ERR", "DEPENDENCY_NODE_ABORT_ERR"]
]);

/**
 * PostgreSQL SQLSTATE CLASS (the first two characters of a five-character code),
 * keyed by class and valued by this block's own literal. The full published class
 * vocabulary of PostgreSQL's error-codes appendix is enumerated rather than the
 * subset this system raises today, because the appendix is a closed contract and
 * a subset would silently degrade an unfamiliar-but-real server rejection.
 *
 * The class, not the five-character code, is the unit: `DEPENDENCY_${code}` used
 * to forward all five characters, and a five-character code is a value the server
 * chose, not one this block declared. Two characters are used only as a lookup
 * key; the string returned is the literal on the right.
 */
const SQLSTATE_CLASS_CATEGORIES: ReadonlyMap<string, string> = new Map([
  ["00", "DEPENDENCY_SQL_00_SUCCESS"],
  ["01", "DEPENDENCY_SQL_01_WARNING"],
  ["02", "DEPENDENCY_SQL_02_NO_DATA"],
  ["03", "DEPENDENCY_SQL_03_STATEMENT_INCOMPLETE"],
  ["08", "DEPENDENCY_SQL_08_CONNECTION"],
  ["09", "DEPENDENCY_SQL_09_TRIGGERED_ACTION"],
  ["0A", "DEPENDENCY_SQL_0A_FEATURE_UNSUPPORTED"],
  ["0B", "DEPENDENCY_SQL_0B_TRANSACTION_INITIATION"],
  ["0F", "DEPENDENCY_SQL_0F_LOCATOR"],
  ["0L", "DEPENDENCY_SQL_0L_GRANTOR"],
  ["0P", "DEPENDENCY_SQL_0P_ROLE_SPECIFICATION"],
  ["0Z", "DEPENDENCY_SQL_0Z_DIAGNOSTICS"],
  ["20", "DEPENDENCY_SQL_20_CASE_NOT_FOUND"],
  ["21", "DEPENDENCY_SQL_21_CARDINALITY"],
  ["22", "DEPENDENCY_SQL_22_DATA_EXCEPTION"],
  ["23", "DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT"],
  ["24", "DEPENDENCY_SQL_24_CURSOR_STATE"],
  ["25", "DEPENDENCY_SQL_25_TRANSACTION_STATE"],
  ["26", "DEPENDENCY_SQL_26_STATEMENT_NAME"],
  ["27", "DEPENDENCY_SQL_27_TRIGGERED_DATA_CHANGE"],
  ["28", "DEPENDENCY_SQL_28_AUTHORIZATION"],
  ["2B", "DEPENDENCY_SQL_2B_DEPENDENT_PRIVILEGES"],
  ["2D", "DEPENDENCY_SQL_2D_TRANSACTION_TERMINATION"],
  ["2F", "DEPENDENCY_SQL_2F_ROUTINE_EXCEPTION"],
  ["34", "DEPENDENCY_SQL_34_CURSOR_NAME"],
  ["38", "DEPENDENCY_SQL_38_EXTERNAL_ROUTINE"],
  ["39", "DEPENDENCY_SQL_39_EXTERNAL_ROUTINE_INVOCATION"],
  ["3B", "DEPENDENCY_SQL_3B_SAVEPOINT"],
  ["3D", "DEPENDENCY_SQL_3D_CATALOG_NAME"],
  ["3F", "DEPENDENCY_SQL_3F_SCHEMA_NAME"],
  ["40", "DEPENDENCY_SQL_40_TRANSACTION_ROLLBACK"],
  ["42", "DEPENDENCY_SQL_42_ACCESS_OR_SYNTAX"],
  ["44", "DEPENDENCY_SQL_44_WITH_CHECK_OPTION"],
  ["53", "DEPENDENCY_SQL_53_INSUFFICIENT_RESOURCES"],
  ["54", "DEPENDENCY_SQL_54_PROGRAM_LIMIT"],
  ["55", "DEPENDENCY_SQL_55_OBJECT_STATE"],
  ["57", "DEPENDENCY_SQL_57_OPERATOR_INTERVENTION"],
  ["58", "DEPENDENCY_SQL_58_SYSTEM"],
  ["72", "DEPENDENCY_SQL_72_SNAPSHOT_FAILURE"],
  ["F0", "DEPENDENCY_SQL_F0_CONFIG_FILE"],
  ["HV", "DEPENDENCY_SQL_HV_FOREIGN_DATA_WRAPPER"],
  ["P0", "DEPENDENCY_SQL_P0_PLPGSQL"],
  ["XX", "DEPENDENCY_SQL_XX_INTERNAL"]
]);

/**
 * Recognized error classes, keyed by `error.name`. The domain entries are the
 * classes that set `this.name` in apps/ and packages/, read at the commit above;
 * `pg`'s DatabaseError sets `name` to the wire message type, so an ordinary query
 * rejection arrives as "error". The `Development*` and production-CLI classes are
 * absent for the same reason their constants are: apps/runner/src/index.ts imports
 * none of those modules.
 */
const ERROR_CLASS_CATEGORIES: ReadonlyMap<string, string> = new Map([
  ["Error", "ERROR"],
  ["TypeError", "TYPE_ERROR"],
  ["RangeError", "RANGE_ERROR"],
  ["SyntaxError", "SYNTAX_ERROR"],
  ["ReferenceError", "REFERENCE_ERROR"],
  ["EvalError", "EVAL_ERROR"],
  ["URIError", "URI_ERROR"],
  ["AggregateError", "AGGREGATE_ERROR"],
  ["AbortError", "ABORT_ERROR"],
  ["ZodError", "SCHEMA_VALIDATION_ERROR"],
  ["error", "DATABASE_ERROR"],
  ["DatabaseError", "DATABASE_ERROR"],
  ["TypedDomainError", "TYPED_DOMAIN_ERROR"],
  ["Argon2InfrastructureError", "HASHING_UNAVAILABLE"],
  ["AskRefusal", "ASK_REFUSAL"],
  ["AuthFlowError", "AUTH_FLOW_ERROR"],
  ["ContractHttpError", "CONTRACT_HTTP_ERROR"],
  ["CryptoError", "CRYPTO_ERROR"],
  ["CryptoAuthenticationError", "CRYPTO_ERROR"],
  ["CryptoInputError", "CRYPTO_ERROR"],
  ["KekUnresolvedError", "CRYPTO_ERROR"],
  ["RuntimeKekUnresolvedError", "CRYPTO_ERROR"],
  ["PublicationKeyUnresolvedError", "CRYPTO_ERROR"],
  ["RunContentKeyUnresolvedError", "CRYPTO_ERROR"],
  ["MailDeliveryError", "MAIL_DELIVERY_ERROR"],
  ["MalformedRequestError", "MALFORMED_REQUEST_ERROR"],
  ["MfaEnrollmentHttpError", "MFA_ENROLLMENT_HTTP_ERROR"],
  ["PanelMemberFailure", "PANEL_MEMBER_FAILURE"],
  ["ProviderCallFailedError", "PROVIDER_CALL_FAILED_ERROR"],
  ["ProviderContentUnacceptedError", "PROVIDER_CONTENT_UNACCEPTED_ERROR"],
  ["RunnerStartupReconciliationError", "RUNNER_STARTUP_RECONCILIATION_ERROR"],
  ["GracefulShutdownError", "GRACEFUL_SHUTDOWN_ERROR"]
]);

/**
 * The complete diagnostic vocabulary for a caught operational failure: a
 * TypedDomainError's own code, or one literal declared above.
 */
function operationalDiagnosticOf(error: unknown): string {
  if (error instanceof TypedDomainError) {
    return KNOWN_DOMAIN_DIAGNOSTICS.get(error.code) ?? UNRECOGNIZED_DOMAIN_CODE;
  }
  const record = error !== null && typeof error === "object"
    ? error as Readonly<{ code?: unknown; message?: unknown; name?: unknown }>
    : undefined;
  if (typeof record?.message === "string") {
    const known = KNOWN_FAILURE_MESSAGES.get(record.message);
    if (known !== undefined) return known;
  }
  if (typeof record?.code === "string") {
    const byCode = DEPENDENCY_CODE_CATEGORIES.get(record.code);
    if (byCode !== undefined) return byCode;
    if (record.code.length === 5) {
      const bySqlstateClass = SQLSTATE_CLASS_CATEGORIES.get(record.code.slice(0, 2));
      if (bySqlstateClass !== undefined) return bySqlstateClass;
    }
  }
  if (typeof record?.name === "string") {
    const byClass = ERROR_CLASS_CATEGORIES.get(record.name);
    if (byClass !== undefined) return byClass;
  }
  return OPERATIONAL_DIAGNOSTIC_FALLBACK;
}
// ─── END OPERATIONAL DIAGNOSTIC ALPHABET ───────────────────────────────────────

/**
 * The code a failure of a run's work is recorded under: a typed error's own code when it is on the runtime list (recorded-codes.ts:
 * every code the tree can throw, the alphabet above included), else the bounded diagnostic, which never reads a message, and for a
 * typed code off the list UNRECOGNIZED_DOMAIN_ERROR, as before. A code built from data is never on the list, so never stored.
 */
export function runnerFailureCodeOf(error: unknown): string {
  return typedFailureCodeOf(error) ?? operationalDiagnosticOf(error);
}

/**
 * A typed error whose code is not on the runtime list: one loud line (DEBATEAI_UNLISTED_CODE) that says a code is missing from the
 * list, with the code's length and where it was thrown (the step, the path, the call and the place, as the failure's
 * DEBATEAI_RUN_FAILURE line gives them), enough to find the throw in the source. Never the code, nor anything computed from it: a
 * code off the list may be built from data, and a short one could be found back from a digest by trying. Null for any other failure.
 */
export function unlistedCodeLineOf(error: unknown, dispatch: Readonly<{ runId: string; workItemId: string }>,
  facts: RunFailureFacts): Readonly<Record<string, unknown>> | null {
  if (!(error instanceof TypedDomainError) || typedFailureCodeOf(error) !== null) return null;
  return Object.freeze({
    kind: "DEBATEAI_UNLISTED_CODE", runId: dispatch.runId, workItemId: dispatch.workItemId, length: String(error.code).length,
    step: facts.step, pathRef: facts.pathRef, callSiteKey: facts.callSiteKey, place: facts.place
  });
}

/** The `reason` recorded by recordTerminalFailure, and persisted with the run. */
export function runnerTerminalFailureReason(error: unknown): string {
  return `RUNNER_EXECUTION_FAILED:${runnerFailureCodeOf(error)}`;
}

/**
 * 0254 — WHAT AND WHERE: one failure's facts as its row and its journal line keep them: the code (`runnerFailureCodeOf`), the step and
 * the path, the call-site key, the place in our program (failure-site.ts) and the refused prompt kept for it. Ids, codes, keys and
 * positions only: never the error's message.
 */
export function runFailureFactsOf(error: unknown): RunFailureFacts {
  const site = failureSiteOf(error);
  // A general code of ours that wrapped a failure it could not name keeps that failure's code and place (failure-site.ts).
  const cause = failureCauseOf(error);
  return Object.freeze({
    code: cause?.code ?? runnerFailureCodeOf(error), step: site.step, pathRef: site.pathRef, callSiteKey: site.callSiteKey,
    place: cause?.place ?? failurePlaceOf(error), refusedPromptId: site.refusedPromptId
  });
}

/** One content-free journal line per failure of a run's work: what happened next and the failure's facts. */
function logRunFailure(event: RunFailureOutcome, dispatch: Readonly<{ runId: string; workItemId: string }>, facts: RunFailureFacts,
  attempt: number): void {
  try {
    console.warn(JSON.stringify({
      kind: "DEBATEAI_RUN_FAILURE", event, runId: dispatch.runId, workItemId: dispatch.workItemId, attempt, code: facts.code,
      step: facts.step, pathRef: facts.pathRef, callSiteKey: facts.callSiteKey, place: facts.place, refusedPromptId: facts.refusedPromptId,
      // The alarm a FAILED write that did not take raises, beside the capture envelope (which has no emitter installed today).
      ...(event === "NOT_RECORDED" ? { alarm: "RUNNER_FAILURE_STATE_NOT_RECORDED" } : {})
    }));
  } catch {
    // The line never changes the task's outcome.
  }
}

/** The row of a failure, with a line for a row the database would not take (its state only). */
function runFailureRowOf(dispatch: Readonly<{ runId: string; workItemId: string }>, facts: RunFailureFacts): RunFailureRow {
  return Object.freeze({
    ...facts,
    notWritten: (state: string) => {
      console.warn(JSON.stringify({ kind: "DEBATEAI_RUN_FAILURE", event: "ROW_NOT_WRITTEN", runId: dispatch.runId,
        workItemId: dispatch.workItemId, code: facts.code, state }));
    }
  });
}

/**
 * DL4-F1: whatever the task throws, the Hatchet SDK serialises its {message, stack} into
 * Hatchet's own store and to stderr — outside the AEAD boundary. A typed failure keeps its
 * code (the terminal vocabulary the callers and tests rely on) and loses its text; anything
 * else leaves as the bounded operational diagnostic. No cause, no foreign stack frames.
 */
function scrubbedTaskFailure(error: unknown): TypedDomainError {
  const code = error instanceof TypedDomainError ? error.code : runnerTerminalFailureReason(error);
  const scrubbed = new TypedDomainError(code, code);
  scrubbed.stack = `${scrubbed.name}: ${code}`;
  return scrubbed;
}

/**
 * L4-F6: the workflow input, validated before anything reads it. `.strict()` so
 * an extra key is a refusal rather than a silently ignored surprise, and the
 * refusal never quotes the value it refused (constraint 6) — a dispatch is
 * attacker-controllable, so its contents are exactly the class of text that
 * must not reach a log.
 */
const walkingSkeletonDispatchSchema = z.object({
  runId: z.string().uuid(),
  workItemId: z.string().uuid()
}).strict();

/**
 * AMENDMENT 2026-09-22 (SYNC2 §6.2). `@debateai/obs-capture` is a SECOND sink
 * for error text beside the job system's own Postgres and stderr, and it
 * carries whatever it is handed as `payload_ref` once an emitter is installed.
 * DL4-F1 scrubbed the first sink; this is the same treatment for the second:
 * a code and a machine PATH, never the error, whose message can hold model
 * output.
 *
 * EVERY `capture.emit` at a failure boundary goes through this builder. There
 * is no parameter for an error object on the envelope it returns.
 */
export function captureFailureEnvelope(input: {
  readonly error: unknown;
  readonly taxonomyClass: string;
  readonly capturePoint: string;
  readonly disposition: string;
  readonly source: string;
  readonly attemptIndex?: number;
}): Readonly<Record<string, unknown>> & { readonly code: string; readonly path: string } {
  return Object.freeze({
    code: input.error instanceof TypedDomainError ? input.error.code : "OBS_CAPTURE_SELF",
    // The bounded operational diagnostic: a closed alphabet derived from the
    // error's CLASS and SQLSTATE, never from its text.
    path: operationalDiagnosticOf(input.error),
    taxonomy_class: input.taxonomyClass,
    capture_point: input.capturePoint,
    disposition: input.disposition,
    source: input.source,
    ...(input.attemptIndex === undefined ? {} : { attempt_index: input.attemptIndex })
  });
}

/**
 * How long a debate may wait for a free place on a runner before Hatchet gives
 * it up. The runner takes the site's places at once (RUNNER_CAPACITY.concurrentRuns); Hatchet's own
 * default is 5 minutes, shorter than one debate. Owner ruling 2026-10-10.
 */
export const RUNNER_QUEUE_WAIT_LIMIT = "30m" as const;

/**
 * How long one debate may run before Hatchet gives it up. One task is one whole
 * debate; a task declared without a limit is registered by the SDK with '60s'.
 * Owner ruling 2026-10-10: 60 minutes in every deployment, the preview's value
 * since 2026-10-06.
 */
export const RUNNER_EXECUTION_LIMIT = "3600s" as const;

/**
 * The stops after which the task's catch records nothing: the work item is another runner's to settle. A claim
 * another copy took (L4-F9), and a debate of another release (side-by-side spec §3; `execute` answers NO_WORK for one
 * before anything runs, so this is the defence for a mismatch raised anywhere later). Neither becomes a
 * `terminal_reason`. Side-by-side spec §4: nor a debate stopped because its release is retiring (RUNNER_RETIRING): the
 * item is left as is for this release's backstop, which sets it aside FAILED with the waiver (spec §4 step 3); the §3
 * fence keeps every other release off it. Side-by-side spec §13, §9 (Task S7): nor a debate whose settings version this
 * release cannot run (SETTINGS_VERSION_UNSUPPORTED): `execute` already set it aside, FAILED with
 * `RUN_SET_ASIDE:SETTINGS_VERSION_UNSUPPORTED` and its waiver, so a wrapped failure here would replace SET_ASIDE's plain
 * sentence with another one (or the item is no longer this copy's, and is left to its holder).
 */
const LEAVES_WORK_ITEM_ALONE: ReadonlySet<string> = new Set([
  "RUNNER_CLAIM_LOST",
  // R22 W3-8: a month pause `execute` did not get to answer itself (MONTH_PAUSED) is never FAILED either.
  RUN_MONTH_PAUSED,
  "RUNNER_RELEASE_MISMATCH",
  "RUNNER_RETIRING",
  "SETTINGS_VERSION_UNSUPPORTED"
]);

/**
 * V4 start step, Task 57e (the owner's 6 Nov rule: "either we fix the code that produced the error, we should re-use what we already paid
 * for"; confirmed plan: one automatic retry after a few minutes, from the last saved step) — THE STOPS THAT ARE NOT OURS, never retried: the
 * person's own act (a debate or account they erased while it ran: PRIVATE_CONTENT_ERASED), a limit the debate reached (its own ceiling, a
 * step's tries used up), and every spending wall (the person's quota, the site's day, the debate's money ceiling, a team grant that is gone).
 * A crisis stop and a refused question never reach a runner (the asks route answers them before any debate exists); the month wall's planned
 * stop and the other stops that leave the work item alone are never recorded at all (LEAVES_WORK_ITEM_ALONE).
 * Task 57f: the list is the work package's RUN_STOPS_NOT_OURS, which Continue reads too (a failed debate continues only on a stop of ours).
 */
const NEVER_RETRIED: ReadonlySet<string> = RUN_STOPS_NOT_OURS;

/**
 * V4 start step, Task 57e: whether a debate's stop is ours and earns its one automatic retry: a provider out (PROVIDER_CALL_FAILED), an AI's
 * reply that could not be read, a time limit (RUNNER_TIME_LIMIT_REACHED), any fault of our code or database (an untyped throw, or a typed
 * one). Never a stop the person caused or a wall (NEVER_RETRIED), nor one that leaves the work item alone. The retry resumes from what the
 * debate saved (0119's true resume replays every call already answered, so nothing is bought twice) and seats the debate as any copy does:
 * a member that sits out hands its seat to the debate's backup where one exists (run resilience). Claim-time refusals that record their own
 * FAILED before they throw (a pinned role or model gone) stay terminal: the park finds the item no longer CLAIMED.
 */
export function runFailureRetriesOnce(error: unknown): boolean {
  if (!(error instanceof TypedDomainError)) return true;
  return !LEAVES_WORK_ITEM_ALONE.has(error.code) && !NEVER_RETRIED.has(error.code);
}

/**
 * Review of Task 57h: a path debate's claim-time refusal that its stored set makes final (packages/battery RUN_PATH_SET_REFUSALS) is recorded
 * FAILED by the run itself, with its plain code, before it throws (refusedForGood), and the task's catch below re-writes an already FAILED
 * item's reason (WorkItemRepository.recordTerminalFailure, D2). So the catch writes that same code, one of the set's three literals, never the
 * wrapped form RUNNER_EXECUTION_FAILED:<code>: Continue and 0165 read the plain code. Null otherwise.
 */
function pathSetRefusalOf(error: unknown): string | null {
  return error instanceof TypedDomainError && RUN_PATH_SET_REFUSALS.has(error.code) ? error.code : null;
}

/**
 * Task 57e: parks a debate that stopped on our side for its one retry; true when parked. A park that does not take (it had its retry, the
 * claim is not this copy's) or that fails leaves today's path: the caller records FAILED. Its line names ids and an outcome only. 0254: a
 * park that takes writes the failure's row on its own transaction (`failure`), so the first failure says what and where too.
 */
async function parkedForRetry(failures: RunnerFailureRecorder, dispatch: Readonly<{ runId: string; workItemId: string }>,
  error: unknown, failure: RunFailureRow): Promise<boolean> {
  if (failures.parkForRetry === undefined || !runFailureRetriesOnce(error)) return false;
  let parked: "PARKED" | "RETRIED" | "NOT_HELD" | "FAILED";
  try {
    parked = await failures.parkForRetry({ runId: dispatch.runId, workItemId: dispatch.workItemId, failure });
  } catch {
    parked = "FAILED";
  }
  console.warn(JSON.stringify({ kind: "DEBATEAI_RUN_RETRY", event: parked, runId: dispatch.runId, workItemId: dispatch.workItemId }));
  return parked === "PARKED";
}

export function declareHatchetWalkingSkeletonTask(input: {
  readonly client: Pick<Hatchet, "task">;
  readonly runner: WalkingSkeletonRunner;
  readonly failures: RunnerFailureRecorder;
  readonly workflowName: string;
  readonly engineRetries: number;
  readonly previewExecutionTimeout?: "3600s";
  /**
   * Side-by-side spec §4 (D1): counts this task while its handler runs, the verdict story included (it runs inside the
   * task after the work item is DONE), so a retiring release knows when none of its tasks is left.
   */
  readonly executions?: Pick<TaskExecutionCounter, "enter" | "workingOn">;
}): TaskWorkflowDeclaration<{ runId: string; workItemId: string }, { kind: string; answerId?: string }> {
  if(input.previewExecutionTimeout!==undefined&&input.previewExecutionTimeout!=="3600s")throw new TypeError("PREVIEW_EXECUTION_TIMEOUT_INVALID");
  if (!Number.isInteger(input.engineRetries) || input.engineRetries < 0) {
    throw new TypeError("Hatchet retry count must be a non-negative register value");
  }
  const executionTimeout = input.previewExecutionTimeout ?? RUNNER_EXECUTION_LIMIT;
  // The debate keeps its own copy of the limit it was registered with (L4-F9 repair).
  const executionLimitMs = Number(executionTimeout.slice(0, -1)) * 1_000;
  return input.client.task({
    name: input.workflowName,
    retries: input.engineRetries,
    scheduleTimeout: RUNNER_QUEUE_WAIT_LIMIT,
    executionTimeout,
    // S06 capture binding. It was written in e8d99d33 and destroyed by the
    // conflict resolution in merge 1c9578a2, which took the mainline side of
    // this file whole; the test that specifies it survived the same merge.
    // Restored here. Observability never changes product semantics: every
    // capture is optional (`capture?.`), the emitter is total, and the error
    // that escapes is the one that would have escaped without any of this.
    fn: async (
      rawDispatch: { runId: string; workItemId: string },
      hatchetContext?: {
        retryCount?(): number;
        readonly abortController?: { readonly signal: AbortSignal };
        refreshTimeout?(incrementBy: `${number}s`): Promise<void>;
      }
    ) => {
      // Side-by-side spec §4 (D1): the task is counted for its whole handler, the story included, failure or not.
      const leave = input.executions?.enter();
      // R2 (final review): and, once its dispatch is valid, it names its work item, so the lapsed re-send skips it.
      let forget: (() => void) | undefined;
      try {
        // L4-F6: BEFORE the runner, before the repository, before anything reads
        // a field — and, at INT2 (SYNC2 into integration), before the S06 capture
        // binding too, so an unvalidated dispatch string can never become an obs
        // context ref. A malformed dispatch is a typed refusal that names no value.
        const parsed = walkingSkeletonDispatchSchema.safeParse(rawDispatch);
        if (!parsed.success) {
          throw new TypedDomainError(
            "RUNNER_WORKFLOW_INPUT_INVALID",
            "RUNNER_WORKFLOW_INPUT_INVALID"
          );
        }
        const dispatch = parsed.data;
        forget = input.executions?.workingOn(dispatch.workItemId);
        const capture = await import("@debateai/obs-capture").catch(() => undefined);
        // Read the SDK accessor inside a guard: a throwing retryCount() must not
        // reject the task before executeWorkItem has run (s06-rework-1.md §4).
        let observedRetryCount: unknown;
        try {
          observedRetryCount = hatchetContext?.retryCount?.();
        } catch {
          observedRetryCount = undefined;
        }
        const attemptIndex = typeof observedRetryCount === "number"
          && Number.isSafeInteger(observedRetryCount)
          && observedRetryCount >= 0
          ? observedRetryCount
          : 0;
        // L4-F9 repair: the debate hears Hatchet — its stop signal, its "still
        // working" call and its limit. Read inside a guard like retryCount: a
        // throwing accessor never stops the debate from starting; without the
        // signal the debate still stops at the limit on its own clock.
        let signal: AbortSignal | undefined;
        try {
          signal = hatchetContext?.abortController?.signal;
        } catch {
          signal = undefined;
        }
        const refreshTimeout = typeof hatchetContext?.refreshTimeout === "function"
          ? (incrementBy: `${number}s`) => hatchetContext.refreshTimeout!(incrementBy)
          : undefined;
        const task: RunnerTaskControl = Object.freeze({
          executionLimitMs,
          ...(signal === undefined ? {} : { signal }),
          ...(refreshTimeout === undefined ? {} : { refreshTimeout })
        });
        const execute = async () => {
          try {
            const result = await input.runner.executeWorkItem(dispatch.workItemId, task);
            return result.kind === "COMPLETED"
              ? { kind: result.kind, answerId: result.answerId }
              : { kind: result.kind };
          } catch (error) {
            // AMENDMENT 2026-09-22, routed at INT2: the envelope carries the
            // failure's CODE and its bounded diagnostic PATH. The error object
            // itself — whose message can hold model output — never enters the
            // second sink.
            capture?.emit(captureFailureEnvelope({
              error,
              taxonomyClass: "JOB_FAILURE",
              capturePoint: "job",
              disposition: "THROWN",
              source: "hatchet",
              attemptIndex
            }));
            // L4-F9 repair: a copy whose claim another copy took leaves the work
            // item to that copy. Recording FAILED here would end a debate that is
            // still running, under the asker's eyes. Side-by-side spec §3: the same
            // for another release's debate — that release finishes or fails it.
            if (error instanceof TypedDomainError && LEAVES_WORK_ITEM_ALONE.has(error.code)) {
              throw scrubbedTaskFailure(error);
            }
            // 0254: what failed and where, for the row written with the park or the FAILED write and for one journal line, the first
            // failure included. The error's own place stays here: the error that leaves the task is scrubbed below as before.
            const facts = runFailureFactsOf(error);
            const failure = runFailureRowOf(dispatch, facts);
            // A typed code off the runtime list is recorded as the catch-all: this line says one is missing, by its length and its throw.
            const unlisted = unlistedCodeLineOf(error, dispatch, facts);
            if (unlisted !== null) console.error(JSON.stringify(unlisted));
            // V4 start step, Task 57e: a stop on our side is not FAILED the first time. The copy keeps its claim a few minutes and the
            // retry is recorded; the lapsed re-send then hands the debate to a runner again, which resumes it from what it saved. The task
            // ends without a failure (no Hatchet retry: an early one would find the claim still held). A second stop is FAILED as today.
            if (await parkedForRetry(input.failures, dispatch, error, failure)) {
              logRunFailure("PARKED", dispatch, facts, attemptIndex);
              return { kind: "RETRY_PARKED" };
            }
            let recorded: boolean;
            try {
              recorded = await input.failures.recordTerminalFailure({
                runId: dispatch.runId,
                workItemId: dispatch.workItemId,
                reason: pathSetRefusalOf(error) ?? runnerTerminalFailureReason(error),
                failure
              });
            } catch (writeError) {
              logRunFailure("NOT_RECORDED", dispatch, facts, attemptIndex);
              throw writeError;
            }
            logRunFailure(recorded ? "FAILED" : "NOT_RECORDED", dispatch, facts, attemptIndex);
            if (!recorded) {
              try {
                await input.failures.recordUnsettledFailure?.({ runId: dispatch.runId, workItemId: dispatch.workItemId, failure });
              } catch (rowError) {
                failure.notWritten?.(databaseStateOf(rowError) ?? "UNKNOWN");
              }
              // OBS-R064: a handler that cannot record the failure must still
              // propagate the ORIGINAL error. The unrecorded state is an alarm
              // alongside it, never a replacement for it.
              const recordingFailure = new TypedDomainError(
                "RUNNER_FAILURE_STATE_NOT_RECORDED",
                dispatch.workItemId
              );
              capture?.emit(captureFailureEnvelope({
                error: recordingFailure,
                taxonomyClass: "JOB_FAILURE",
                capturePoint: "job",
                disposition: "HANDLED",
                source: "hatchet",
                attemptIndex
              }));
            }
            // DL4-F1 re-seated inside the restored S06 binding (DEV-SYNC 2026-09-22): the
            // error that leaves this task still IS the one that would have escaped without
            // any of the capture work — same code, same terminal vocabulary, same whether
            // recording succeeded or not (OBS-R064) — but its text and stack are scrubbed
            // before the Hatchet SDK writes them outside the AEAD boundary.
            throw scrubbedTaskFailure(error);
          }
        };
        // Awaited, so the `finally` below counts the task out only once it has ended.
        if (capture === undefined) return await execute();
        return await capture.runWithObsContext(Object.freeze({
          run_ref: Object.freeze({ kind: "run", value: dispatch.runId }),
          work_item_ref: Object.freeze({ kind: "work_item", value: dispatch.workItemId })
        }), execute);
      } finally {
        forget?.();
        leave?.();
      }
    }
  });
}

/**
 * Verdict story: the call-site namespace the story allowance accepts and the
 * run allowance refuses (spec 2026-09-26 §8). `packages/story` mints the keys
 * (`storyCallSiteKey`). A story call site is EXACTLY `STORY:STORYTELLER:{round}`
 * or `STORY:CHECKER:{round}`, the round 1 to 8 (the `storyLoopMaxRounds` schema
 * cap, packages/register/src/story-policy.ts), and each carries its own role:
 * the storyteller is a SYNTHESIZER call and the checker an EVALUATOR call.
 * Charts (design 2026-10-28): the story's chart call is `STORY:CHARTS:1`, one
 * call after an accepted story, with the storyteller's role (SYNTHESIZER).
 * Anything else under the prefix is not a story call at all.
 */
const STORY_CALL_SITE_PREFIX = "STORY:";
const STORY_CALL_SITE = /^STORY:(STORYTELLER|CHECKER):[1-8]$/u;
const STORY_CHARTS_CALL_SITE = "STORY:CHARTS:1";

/** The role a well-formed story call site must carry, or null for any other key. W3-2: a dig's path rewrite's too. */
function storyCallSiteRole(callSiteKey: string): ProviderCallRequest["role"] | null {
  if (callSiteKey === STORY_CHARTS_CALL_SITE) return "SYNTHESIZER";
  const rewrite = pathRewriteCallSiteRole(callSiteKey);
  if (rewrite !== null) return rewrite;
  // W5-1: the final report's four sites (packages/story INVESTIGATION_REPORT_CALL_SITE), each with its one role.
  const report = investigationReportCallSiteRole(callSiteKey);
  if (report !== null) return report;
  // R22 decisions 2 and 3: the climb's two sites and the main-answer update's two, each with its one role.
  const climbed = pathClimbCallSiteRole(callSiteKey) ?? answerUpdateCallSiteRole(callSiteKey);
  if (climbed !== null) return climbed;
  // Decision 13: the AI check on a contribution, and a report on a public debate.
  const publicTree = contributionCheckCallSiteRole(callSiteKey) ?? publicReportCallSiteRole(callSiteKey);
  if (publicTree !== null) return publicTree;
  // W4-4: "Add to researched"'s readers.
  const researched = webResearchedCallSiteRole(callSiteKey);
  if (researched !== null) return researched;
  // The story's own sites; a backup story checker's site is its checker's.
  return readWithBackupCheckerKey(callSiteKey, (key) => {
    const site = STORY_CALL_SITE.exec(key);
    if (site === null) return null;
    return site[1] === "STORYTELLER" ? "SYNTHESIZER" as const : "EVALUATOR" as const;
  }, (role) => role === "EVALUATOR");
}

/**
 * Verdict story — the story scope (spec 2026-09-26 §8), as `createPostgresProviderGateway` decides it: a story-lane call
 * names one of the story's own call sites with that site's role, and no other lane uses the STORY: namespace. LG-A: a
 * structure-repair call (`REPAIR:STRUCTURE:<key>`) is judged by the key it repairs, so a story repair keeps the story's
 * lane, allowance and money (L32).
 */
export function storyCallScopeAgrees(request: Pick<ProviderCallRequest, "lane" | "callSiteKey" | "role">): boolean {
  const key = structureRepairOriginalKey(request.callSiteKey);
  const storyScope = request.lane === "story";
  const storyKey = key.startsWith(STORY_CALL_SITE_PREFIX) || key.startsWith(PATH_REWRITE_CALL_SITE_PREFIX)
    || key.startsWith(INVESTIGATION_REPORT_CALL_SITE_PREFIX) || key.startsWith(PATH_CLIMB_CALL_SITE_PREFIX)
    || key.startsWith(ANSWER_UPDATE_CALL_SITE_PREFIX) || key.startsWith(WEB_RESEARCHED_CALL_SITE_PREFIX)
    || key.startsWith(CONTRIBUTION_CHECK_CALL_SITE_PREFIX) || key.startsWith(PUBLIC_REPORT_CALL_SITE_PREFIX);
  return !((storyScope || storyKey) && (!storyScope || storyCallSiteRole(key) !== request.role));
}

/**
 * Engine money rule, Task M1 (spec 2026-09-26 §14.4.1) — WHICH CEILING A CALL
 * SEES. An answer-writing call is the synthesizer or the evaluator on the
 * served lane, and only that pair: the judges use the served lane too, so the
 * lane alone would put every judge call on the answer's money, and the role
 * alone would put the story's storyteller and checker there. Every other call
 * a run makes is BODY. The phase picks the ceiling (the money seam's and the
 * attempt ceiling's) and is recorded on the charge; it never changes a
 * refusal's code.
 */
export function providerCallCostEnvelopePhase(
  request: Pick<ProviderCallRequest, "role" | "lane"> & Partial<Pick<ProviderCallRequest, "callSiteKey">>
): CostEnvelopePhase {
  // V4 start step, Task 49 (decided 3 Nov): a path's answer so far is the writer and the checker on the served lane, but it draws on
  // the debate's attempts (the receipt counts it among the author sites), so the answer's reserve stays whole for the main answer.
  // LG-A: a structure-repair call is its original's. A request without a key keeps today's answer.
  // The end game's calls are the main answer's own, its attackers' too (ENDGAME:ATTACK:<n>): the answer's reserve holds them.
  const originalKey = structureRepairOriginalKey(request.callSiteKey ?? "");
  if (originalKey.startsWith(PATH_OUTCOME_CALL_SITE_PREFIX)) return "BODY";
  return (request.role === "SYNTHESIZER" || request.role === "EVALUATOR") && request.lane === "served"
    ? "SERVE"
    : "BODY";
}

/**
 * B9 (budget spec §2.9) — THE FIRST POSITION'S OWN CALL SITE. The primary
 * root author's judgement is asked at exactly this key; every other authoring
 * leg is `JUDGE:<leg>…`, every panel seat `PANEL:…`.
 */
export const FIRST_POSITION_CALL_SITE_KEY = "JUDGE" as const;

/**
 * B9 (budget spec §2.9) — WHICH CALLS THE SHARED WALL MEASURES. A debate call
 * made while arguing (BODY, on the served lane) is walled. Exempt: the first
 * position's own call — a started debate always gets its first position — and
 * every answer-writing call (the seam never walls SERVE either), the story's
 * calls and the evaluator add-on's, none of which is the debate's arguing.
 */
/**
 * Which of the run's own rules bind one call. A story's and the authenticated evaluator's calls are bound by their own seams, never the
 * run's attempt ceiling. A call the site pays for (`sitePaid`: made again because our passage sweep took its earlier answer,
 * run-replay.ts) is not counted against the run's attempt ceiling, in flight or after (its attempts are waived), and its money seam is
 * built site-paid: no run money ceiling, no shared wall, no month pause. The call site's own allowance still binds every call.
 */
export function providerCallRunRules(request: Pick<ProviderCallRequest, "sitePaid">,
  scopes: Readonly<{ authenticatedEvaluatorScope: boolean; storyScope: boolean }>): Readonly<{ sitePaid: boolean; runCeilingBinds: boolean }> {
  const sitePaid = request.sitePaid === true && !scopes.authenticatedEvaluatorScope && !scopes.storyScope;
  return Object.freeze({ sitePaid, runCeilingBinds: !scopes.authenticatedEvaluatorScope && !scopes.storyScope && !sitePaid });
}

export function providerCallSharedWall(
  request: Pick<ProviderCallRequest, "role" | "lane" | "callSiteKey">
): SharedWallApplication {
  // V4 start step, Task 49 (decided 3 Nov): a path's answer so far is answer writing, never the debate's arguing, so neither the
  // shared wall nor the person's month ever refuses it mid-debate, while its phase stays BODY (the owner's rule that the budget never
  // hard-stops a debate), as the dig rewrite's never-walled seam is.
  const originalKey = structureRepairOriginalKey(request.callSiteKey);
  if (originalKey.startsWith(PATH_OUTCOME_CALL_SITE_PREFIX)) return "EXEMPT";
  if (request.lane !== "served" || providerCallCostEnvelopePhase(request) !== "BODY") return "EXEMPT";
  // Paid plans S1a: an assigned run's first call carries its seat marker. LG-A: a structure-repair call is its original's.
  return seatBaseCallSiteKey(structureRepairOriginalKey(request.callSiteKey)) === FIRST_POSITION_CALL_SITE_KEY ? "EXEMPT" : "APPLY";
}

/**
 * B9 (budget spec §2.9, ruling R-19) — THE PERSON WALL WHEN THE RUNNER'S
 * REGISTER VERSION SEALED NO billingPlans. B6 writes a run's charge scope only
 * when hosted billing is on, so a run that HAS one was admitted, and is charged,
 * against a person's windows this runner cannot read (the API and the runner
 * are on different register versions: a mismatched REGISTER_VERSION, or a
 * staggered restart). It fails CLOSED: every walled call of such a run is
 * refused as the person's month (PERSON_ALLOWANCE_REACHED), so the arguing
 * stops and the answer is still written. A run with no charge scope never
 * reaches it: the wall asks for windows only for a pinned owner.
 */
export function plansUnresolvedPersonAllowance(): PersonAllowanceSource {
  return Object.freeze({
    read: async () => {
      throw sharedWallReached("PERSON_MONTH");
    }
  });
}

/**
 * Parallel AI calls (spec 2026-10-12 §3.5): a money seam that may count its
 * call's projection in flight (`CostEnvelopeGuard.providerSeam`), and releases
 * it when the gateway's call has settled.
 */
type InFlightReleasingSeam = ProviderCostEnvelopeSeam & { readonly releaseInFlight?: () => void };

/**
 * NV-50 (security audit run 3): a call's money seam whose `recordUnanswered` leaves one `DEBATEAI_SPEND` /
 * `UNANSWERED_CHARGE_WRITE_FAILED` line (its code, SQLSTATE and ids, never text) when the charge for an attempt that
 * was sent and never answered could not be written, then rethrows, so the gateway stops the call. A log line never
 * costs the call. A seam without the member, or no seam, comes back unchanged. The shipped seams are object literals
 * of arrow members (`CostEnvelopeGuard`), so the copy keeps every member; the original is called as a method.
 */
export function withUnansweredWriteJournal<S extends ProviderCostEnvelopeSeam>(
  seam: S | undefined, runId: string, callSiteKey: string
): S | undefined {
  if (seam?.recordUnanswered === undefined) return seam;
  return Object.freeze({
    ...seam,
    recordUnanswered: async (observed: Parameters<NonNullable<ProviderCostEnvelopeSeam["recordUnanswered"]>>[0]) => {
      try {
        await seam.recordUnanswered!(observed);
      } catch (error) {
        try {
          logSpendJournal("UNANSWERED_CHARGE_WRITE_FAILED", {
            code: error instanceof TypedDomainError ? error.code
              : error instanceof TypeError && /^[A-Z][A-Z0-9_]{2,95}$/u.test(error.message) ? error.message : "UNTYPED",
            sqlState: databaseStateOf(error),
            runId,
            callSiteKey,
            attemptId: observed.attemptId
          });
        } catch {
          // A log line can never cost the call.
        }
        throw error;
      }
    }
  });
}

export function createPostgresProviderGateway(
  pool: Pool,
  options: Omit<OpenAICompatibleGatewayOptions, "persistRawArtifact" | "appendLedgerEntry" | "assertNoOpenWriteTransaction" | "persistCallPrompt">
    & {
      /**
       * V-28 (DL4-F2): the money bound, built per CALL from the run the gateway
       * was handed. A gateway is constructed once per target — the price is the
       * target's — but the spend belongs to the run, and one gateway serves
       * every run that reaches it, so the seam cannot be a construction-time
       * value. Absent = no money bound, which is local mode byte-for-byte.
       *
       * Task M1: and from the call's PHASE (`providerCallCostEnvelopePhase`),
       * because an answer-writing call and a call made while the debate is
       * argued are held to different ceilings over the same run total.
       * B9: and whether the call is measured against the shared wall
       * (`providerCallSharedWall`).
       */
      readonly buildCostEnvelopeSeam?: (
        runId: string,
        phase: CostEnvelopePhase,
        sharedWall: SharedWallApplication,
        /** A call the site pays for (`ProviderCallRequest.sitePaid`): its seam admits it outside the run's ceiling and every wall. */
        options?: Readonly<{ sitePaid?: boolean }>
      ) => InFlightReleasingSeam;
      /**
       * Verdict story (spec §8): the STORY's own money bound, built per call
       * from the leased run exactly as the run's is. A story call on a metered
       * gateway (one with `buildCostEnvelopeSeam`) that has no story seam is
       * refused, so a story can never spend unbounded where the debate cannot.
       */
      readonly buildStoryCostEnvelopeSeam?: (runId: string) => InFlightReleasingSeam;
      /** W3-2: a dig's path rewrite (story lane, `PATH_REWRITE:` sites) spends its own never-walled seam. */
      readonly buildPathRewriteCostEnvelopeSeam?: (runId: string) => InFlightReleasingSeam;
      /** W5-1: the final report (story lane, `INVESTIGATION_REPORT:` sites, the root run) spends its own never-walled seam. */
      readonly buildInvestigationReportCostEnvelopeSeam?: (runId: string) => InFlightReleasingSeam;
      /** R22 decision 2: the climb (story lane, `PATH_CLIMB:` sites, the run of the dig that started it) spends its own never-walled seam. */
      readonly buildPathClimbCostEnvelopeSeam?: (runId: string) => InFlightReleasingSeam;
      /** R22 decision 3: the main-answer update (story lane, `ANSWER_UPDATE:` sites, the triggering dig's run) spends its own never-walled seam. */
      readonly buildAnswerUpdateCostEnvelopeSeam?: (runId: string) => InFlightReleasingSeam;
      /** Decision 13: the AI check on a contribution (story lane, `CONTRIBUTION_CHECK:` sites, the dig's run) spends its own never-walled seam. */
      readonly buildContributionCheckCostEnvelopeSeam?: (runId: string) => InFlightReleasingSeam;
      /** Decision 13: a report on a public debate (story lane, `PUBLIC_REPORT:` sites, its carrier run) spends its own never-walled seam. */
      readonly buildPublicReportCostEnvelopeSeam?: (runId: string) => InFlightReleasingSeam;
      /**
       * Parallel AI calls (spec 2026-10-12 §3.5): this process's calls in
       * flight, for the run-wide attempt ceiling. A call bounded by that ceiling
       * counts itself before the ceiling is first asked and is released once it
       * settles, so its ledger rows are written by then; both ceiling checks add
       * the run's OTHER calls in flight. Absent = today's checks, byte for byte.
       * Never the money seam's counter (run-in-flight.ts).
       */
      readonly inFlight?: RunInFlight;
    }
): ProviderGateway {
  const { buildCostEnvelopeSeam, ...gatewayOptions } = options;
  const { buildStoryCostEnvelopeSeam, buildPathRewriteCostEnvelopeSeam, buildInvestigationReportCostEnvelopeSeam,
    buildPathClimbCostEnvelopeSeam, buildAnswerUpdateCostEnvelopeSeam, buildContributionCheckCostEnvelopeSeam, buildPublicReportCostEnvelopeSeam, inFlight,
    ...httpOptions } = gatewayOptions;
  const ledger = new LedgerRepository(pool);
  const budget = new BudgetRepository(pool);
  const http = new OpenAICompatibleProviderGateway({
    ...httpOptions,
    assertNoOpenWriteTransaction,
    persistRawArtifact: (artifact) => ledger.appendRawArtifact(artifact),
    appendLedgerEntry: async (entry) => (await ledger.append(entry)).ledgerEntryId,
    // Model scorecard §2.3: every attempt's exact prompt, through the run's
    // content envelope (ledger.call_prompt). The fingerprint is the scorecard's
    // own canonical one, so a replayed moment is compared with the SAME
    // function that recorded it.
    persistCallPrompt: (prompt) => insertCallPrompt(pool, {
      runId: prompt.runId,
      attemptId: prompt.attemptId,
      promptText: prompt.promptText,
      promptFingerprint: canonicalPromptFingerprint(prompt.messages)
    })
  });
  const callRecorded = async (incoming: ProviderCallRequest, refused: RefusedPromptNotes): Promise<ProviderCallResult> => {
      // R22: whatever built this prompt, a passage goes on record only by its name (passage-record.ts).
      let request: ProviderCallRequest;
      try {
        request = passageRecordedRequest(incoming);
      } catch (error) {
        // 0254: a prompt a prompt check refused here is kept sealed with the debate, as it was built (refused-prompt.ts). The passage
        // record's own swap no longer refuses (a text it cannot swap exactly stays on record and the team is alarmed), so this is kept for
        // any check that still throws on the way in.
        if (error instanceof TypedDomainError && PROMPT_CHECK_REFUSALS.has(error.code)) await refused.keep(error.code, incoming.packet, null);
        throw error;
      }
      if (request.runId === null) {
        throw new TypedDomainError(
          "PROVIDER_RUN_REQUIRED",
          "Every provider content operation must be bound to one leased run"
        );
      }
      /**
       * Verdict story — THE STORY SCOPE, decided before anything is read. The
       * lane and the call-site namespace must agree: a story lane on a debate
       * call site would hide a debate call in the story's allowance, and a
       * STORY: call site on a debate lane would bill a story to the run. A
       * story call must also name one of the story's own call sites, with the
       * role that site carries (`storyCallSiteRole`), so the story lane cannot
       * be used for a free-form or out-of-range call.
       */
      const storyScope = request.lane === "story";
      if (!storyCallScopeAgrees(request)) {
        throw new TypedDomainError(
          "STORY_PROVIDER_SCOPE_UNAUTHORIZED",
          "A story call and the STORY: call-site namespace must agree"
        );
      }
      // Final fix wave S1: a defence for a composition that meters debate calls but gives no story seam. main.ts and the
      // practice always give both, so in production a version without a story ceiling is refused by its guard's story
      // seam instead (the same STORY_ENVELOPE_MISSING, built below before the provider-failure capture).
      const pathRewrite = storyScope && isPathRewriteCallSite(structureRepairOriginalKey(request.callSiteKey));
      // W5-1: the final report's sites spend the report seam (never walled), on the investigation's root run.
      const reportCall = storyScope && investigationReportCallSiteRole(structureRepairOriginalKey(request.callSiteKey)) !== null;
      // W4-4: "Add to researched" is charged like a climb: a small follow-up on the page's own run, counted for its owner, never walled
      // (PATH_CLIMB rows: a kind of its own would mean redefining 0140's team readers for so small a call).
      const climbCall = storyScope && (pathClimbCallSiteRole(structureRepairOriginalKey(request.callSiteKey)) !== null
        || webResearchedCallSiteRole(structureRepairOriginalKey(request.callSiteKey)) !== null);
      const answerUpdateCall = storyScope && answerUpdateCallSiteRole(structureRepairOriginalKey(request.callSiteKey)) !== null;
      const originalKey = structureRepairOriginalKey(request.callSiteKey);
      const storyLaneSeam = storyScope && contributionCheckCallSiteRole(originalKey) !== null ? buildContributionCheckCostEnvelopeSeam
        : storyScope && publicReportCallSiteRole(originalKey) !== null ? buildPublicReportCostEnvelopeSeam
        : answerUpdateCall ? buildAnswerUpdateCostEnvelopeSeam : climbCall ? buildPathClimbCostEnvelopeSeam
        : reportCall ? buildInvestigationReportCostEnvelopeSeam
        : pathRewrite ? buildPathRewriteCostEnvelopeSeam : buildStoryCostEnvelopeSeam;
      if (storyScope && storyLaneSeam === undefined
        && buildCostEnvelopeSeam !== undefined) {
        throw new TypedDomainError(
          "STORY_ENVELOPE_MISSING",
          "A metered deployment makes no story call without the story's own money bound"
        );
      }
      // S06 gateway seam, restored with the task binding above (e8d99d33,
      // lost in merge 1c9578a2). The run this call is bound to joins the
      // ambient context; the caller's own fields are preserved.
      const leasedRunId = request.runId;
      const capture = await import("@debateai/obs-capture").catch(() => undefined);
      const execute = async (): Promise<ProviderCallResult> => {
      const claimsEvaluatorScope=request.lane==="evaluator"
        || request.callSiteKey.startsWith("evaluator.")
        || request.subjectItemId.startsWith("evaluator:");
      let authenticatedEvaluatorScope=false;
      if (claimsEvaluatorScope) {
        if (request.lane!=="evaluator") {
          throw new TypedDomainError(
            "EVALUATOR_PROVIDER_SCOPE_UNAUTHORIZED",
            "Evaluator provider purpose, call site, and subject must agree"
          );
        }
        const authorized=await pool.query<{ authorized:boolean }>(
          `SELECT evaluator.provider_call_request_is_authorized($1,$2,$3,$4)
             AS authorized`,
          [request.runId,request.callSiteKey,request.subjectItemId,request.providerRef]
        );
        authenticatedEvaluatorScope=authorized.rows[0]?.authorized===true;
        if (!authenticatedEvaluatorScope) {
          throw new TypedDomainError(
            "EVALUATOR_PROVIDER_SCOPE_UNAUTHORIZED",
            "Evaluator provider purpose is not bound to a live evaluator attempt"
          );
        }
      }
      /**
       * Task M1: decided once, from the request, and used for both run-wide
       * ceilings below — the attempt ceiling and the money seam — so the two
       * can never disagree about which part of the run a call belongs to.
       */
      const costEnvelopePhase = providerCallCostEnvelopePhase(request);
      return withRunContentLease(pool,[leasedRunId],async () => {
      // Verdict story: the story's attempts are its own. Each STORY: call site
      // is bounded by its sealed call bound (the per-site count below), and the
      // rounds by `storyLoopMaxRounds`; the RUN's ceiling is never consulted,
      // so a debate that used every attempt still gets its story.
      const { sitePaid, runCeilingBinds } = providerCallRunRules(request, { authenticatedEvaluatorScope, storyScope });
      // Parallel AI calls (spec 2026-10-12 §3.5): a call the run's ceiling binds
      // counts itself in flight FIRST, synchronously, and every ceiling check
      // then adds the run's OTHER calls in flight, counted before the ledger is
      // read. Released in the finally below, once every row of the call is written.
      const releaseCall = runCeilingBinds && inFlight !== undefined ? inFlight.begin(leasedRunId, 0n) : undefined;
      const otherAttemptsInFlight = (): Readonly<{ inFlightAttempts: number }> => ({
        inFlightAttempts: releaseCall === undefined ? 0 : inFlight!.attempts(leasedRunId) - 1
      });
      let costEnvelope: InFlightReleasingSeam | undefined;
      // A debate its person deleted buys nothing more: asked here, before anything is read or counted, and again before each send below.
      const stays = () => assertNotLeaving(pool, leasedRunId, storyScope || authenticatedEvaluatorScope ? "BESIDE" : "DEBATE");
      try {
      await stays();
      if (runCeilingBinds) {
        await budget.assertModelAttemptAllowed(leasedRunId, costEnvelopePhase, otherAttemptsInFlight());
      }
      const consumed = await ledger.countModelAttempts({
        runId: request.runId,
        workItemId: request.subjectItemId,
        contractHash: request.contractHash,
        callSiteKey: request.callSiteKey,
        // Run resilience (spec 2026-10-12, fix (b)): the preview's call policy asks for the step's allowance per
        // maker; the incident's fourth fallback hop was refused here on rows three OTHER makers had written.
        ...(request.attemptScope === "actor" ? { actorRef: request.providerRef } : {}),
        // A call the site pays for counts only this copy's tries here: an earlier copy's, whose answer our sweep took, are left out.
        ...(sitePaid && request.earlierCopyAttemptIds !== undefined ? { leaveOut: request.earlierCopyAttemptIds } : {})
      });
      const remaining = remainingProviderAttempts(request.bound.maxAttempts, consumed);
      if (remaining <= 0) {
        throw new TypedDomainError("CALL_BUDGET_EXHAUSTED", request.subjectItemId);
      }
      /**
       * V-28: the money envelope binds EVERY call, the authenticated evaluator
       * scope included. That scope is exempt from the ATTEMPT ceiling because
       * its attempts are billed to the evaluator rather than to the run
       * (`ledger_entry_is_authenticated_scope`), but its calls are made against
       * the same paid vendor with the same money, so exempting them from the
       * money ceiling would leave a hole the size of the evaluator leg. The run
       * id is the leased one, for the same reason as the attempt hook below.
       *
       * Verdict story: a story call is bound by the STORY's seam instead —
       * its own ceiling, summed over STORY charges only.
       *
       * Task M1: the run's seam is built for the call's phase, so an
       * answer-writing call is compared with the answer's ceiling.
       *
       * Parallel AI calls: built here, so the finally below can release what
       * it still counts in flight once the call has settled.
       *
       * Final fix wave S1 (FINAL-FIX 6): built BEFORE the try that captures a
       * failed call as PROVIDER_EXHAUSTED. A seam that cannot be built (the run's
       * version unknown to this process, RUN_SETTINGS_VERSION_UNKNOWN; a version
       * without a story ceiling, STORY_ENVELOPE_MISSING) is a settings refusal:
       * it ends the call before anything is sent, with its own code, uncaptured.
       */
      costEnvelope = storyScope
        ? storyLaneSeam?.(leasedRunId)
        : sitePaid ? buildCostEnvelopeSeam?.(leasedRunId, costEnvelopePhase, "EXEMPT", { sitePaid: true })
        : buildCostEnvelopeSeam?.(leasedRunId, costEnvelopePhase, providerCallSharedWall(request));
      // NV-50: a sent attempt's charge that could not be written leaves a journal line before the call stops.
      costEnvelope = withUnansweredWriteJournal(costEnvelope, leasedRunId, request.callSiteKey);
      try {
        return await http.call({
          // Preview retry fix, option B (spec 2026-10-11 §1.1): the spread forwards the preview's
          // `maxAttemptsThisCall` (one POST per call), and `remaining` stays the step's billed allowance,
          // which `countModelAttempts` reads without REFUSED rows. Hosted and local never set the field.
          ...request,
          bound: { ...request.bound, maxAttempts: remaining },
          // DL4-F3: the pinned run ceiling is consulted before EVERY attempt of the gateway's
          // retry loop (B26c's hook, wired here), not only once per call; the refusal is the
          // run's own RUN_COST_ENVELOPE_EXHAUSTED and no ledger row is written for it. The
          // run id is the leased one the S06 seam bound above, not a re-read of the request.
          assertAttemptAllowed: async () => {
            if (runCeilingBinds) await budget.assertModelAttemptAllowed(leasedRunId, costEnvelopePhase, otherAttemptsInFlight());
            await stays();
          },
          ...(costEnvelope === undefined ? {} : { costEnvelope }),
          // 0254: a prompt the gateway's own checks refuse before it is sent is kept sealed with the debate (refused-prompt.ts).
          refusedPromptRecord: refusedPromptRecordOf(refused, incoming.packet)
        });
      } catch (error) {
        // Final review M-2: a routed call that ends for the structure repair (ProviderStructureUnrepairedError) is not
        // exhausted: withStructureRepair, around this gateway, sends the repair call next, and a repair that does not do
        // ends there as a content refusal. Only a call that really ended here is captured as a provider failure.
        if (!(error instanceof ProviderStructureUnrepairedError)) {
          capture?.emit(captureFailureEnvelope({
            error,
            taxonomyClass: "PROVIDER_EXHAUSTED",
            capturePoint: "provider",
            disposition: "THROWN",
            source: "first_party"
          }));
        }
        throw error;
      }
      } finally {
        costEnvelope?.releaseInFlight?.();
        releaseCall?.();
      }
      });
      };
      if (capture === undefined) return execute();
      const ambient = capture.getObsContext();
      return capture.runWithObsContext(Object.freeze({
        ...ambient,
        run_ref: Object.freeze({ kind: "run", value: leasedRunId })
      }), execute);
  };
  return {
    async call(incoming: ProviderCallRequest): Promise<ProviderCallResult> {
      const refused = refusedPromptNotes(pool, incoming);
      try {
        return await callRecorded(incoming, refused);
      } catch (error) {
        // 0254: a failure while this call was built or made names its call-site key, and the refused prompt it kept (failure-site.ts).
        markFailureCall(error, incoming.callSiteKey);
        const kept = refused.kept();
        if (kept !== null) markRefusedPrompt(error, kept);
        throw error;
      }
    }
  };
}
