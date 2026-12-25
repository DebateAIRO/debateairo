import { previewGateSocket, validatePreviewProviderTestConfig, previewLineUpOfConfig, previewPlanTierRosters, previewAskAdmits, PREVIEW_TEAM_ONLY, PREVIEW_TEAM_RUNS_SQL, PREVIEW_ACCOUNT_RUNS_SQL, type PreviewAsksOpenTo, type PreviewProviderTestConfig } from "@debateai/providers";
import { registerPasswordResetRoutes, passwordResetPolicyInventory } from "./password-reset-routes.js";
import { registerEmailMfaRoutes, emailMfaPolicyInventory } from "./email-mfa-routes.js";
import { registerRecoveryPermitRoutes, recoveryPermitPolicyInventory } from "./recovery-permit-routes.js";
import type { RecoveryPermitApplication } from "./recovery-permit.js";
import { AccountMemoryInputError, type AccountMemoryStore } from "./account-memory.js";
import {
  digSuggestionTextFromAnswer,
  admitDig, digDepthParamsAtParentLevel, digPathIndexOf, digPickAuthorOf, joinAtStart, openPointAt, openPointOnPath, openPointPathDug, recordDigPicksAtStart,
  digSidesOf, namesOpenPoint, namesServerMadePlace, openPointSideOf, openTextsOf, type OpenPoint, type OpenPointSide,
  type DigAdmission, type DigAdmissionPorts,
  type DigJoinPort, type DigPathIndex,
  type DigPicksPort, type DigSuggestionTextReader
} from "./dig-admission.js";
import { addToResearched, readRunReceiptOneCompany } from "./web-researched.js";
import { readCompaniesShown, readOneCompanyShown, readOtherCompanyChecked, withMainAnswerCompanies, withOwnChangesOnly, withRewriteCompanies } from "./one-company-tree.js";
import { continuePausedRun, monthPauseOf, type ContinuedRunWake, type MonthPausePort, type MonthRoomReader, type RunHandoverPort } from "./month-pause.js";
// V4 start step, Task 57f: Continue also continues the person's own failed debate where it stopped.
import { continueFailedRun, readFailedRunMark, RUN_CANCELLED_BY_PERSON, RUN_SETUP_CODES, type FailedRunContinueOptions, type RunSetupCode } from "./run-continue.js";
import {
  readInvestigationReports, reopenInvestigation, withPublicReports, writeInvestigationReport, type InvestigationReportPorts
} from "./investigation-report.js";
import type { PasswordResetApplication } from "./password-reset.js";
import { settingsVersionPassed, type ReleaseLifecycleState, type ReleaseState, type ReleaseWatcher } from "./release-state.js";
import { activeVersionAlarm, journalSettingsCode, type ActiveVersionAlarm } from "./admission-alarm.js";
import type { BackupEmailApplication, MfaRecoveryApplication } from "./email-mfa-recovery.js";
import type { SocialStepUpApplication } from './social-step-up.js';
import { SocialAuthError, SOCIAL_BROWSER_COOKIE, SOCIAL_FLOW_COOKIE, type SocialAuthApplication } from './social-auth.js';
import { socialBrowserHash } from './social-providers/hashes.js';
import { SocialProviderSchema, CompleteSocialSignupRequestSchema } from '@debateai/contract';
import type {ConsumerRecoveryApplication} from "./consumer-recovery.js";
import type {OnboardingEvidenceApplication} from "./onboarding-evidence.js";
import type { ConsumerSecurityApplication } from "./consumer-security.js";
import type { ConsumerWebAuthnApplication } from "./consumer-webauthn.js";
import type { AuthSourceAdmission } from "./registration.js";
import { requireTurnstileProof, TurnstileGateError, type TurnstileVerifier } from "./turnstile.js";
import { AccountProfileError, type AccountProfileService } from "./account-profile.js";
import { RecoveryEmailError, type RecoveryEmailService } from "./recovery-email.js";
import { moderationStatementsOf, type ModerationStatementPorts } from "./moderation-statements.js";
import { pressPublicFlag, type PublicFlagPorts } from "./public-flag.js";
import { ownVoteRefsOf, type PublicVotePorts } from "./public-vote.js";
import type { OwnDigRefusal, OwnReportRefusal, PublicCardTaken, PostgresPublicDebateRepository, PostgresPublicTreeRepository, PostgresReportMailWishRepository, ProfileSession, PublicContributionRead, PublicPageMark } from "@debateai/db";
import { reasonOfRecord, withRefusals } from "./refusal-reasons.js";
import { readOwnDigCheck, sendDigVersion, type DigCheckRoutePorts } from "./dig-check.js";
import { outsideRequestScope, runInRequestScope, setRequestCredential, PasskeyNotYetTrustedError, RunWaitRepository } from "@debateai/db";
import { DIG_CHECK_LIMITS, LIVE_TOKEN_HEADER } from "@debateai/contract";
import { EmailConfirmCodeCompleteRequestSchema, EmailConfirmCodeSendRequestSchema, EmailConfirmCodeSentResponseSchema, PASSKEY_NOT_YET_TRUSTED, PasskeyNotYetTrustedSchema } from "@debateai/contract";
import { normalizeManualPhone } from "./phone-profile.js";
import { heldBill, type CheckBill, type CheckCharges } from "./check-charge.js";
import { answerForOutcome, withoutAlternative, type AskQuestionCheck, type QuestionCheckAsk } from "./question-check/ask-gate.js";
import { askTextGoesPublic } from "./question-check/public-text.js";
import { questionCheckFirstPart } from "./question-check/verdict.js";
import {
  digBriefLinesOf, digBriefSlotLinesOf, eitherProven, isServersDigQuestion, pageSuggestionsByIdOf, pickAsStored, provenTextsOf,
  publicDigStartDecision, questionLineTypedPart, storedSuggestionsOfPublicDig, stringsOf, suggestionTextsOf, typedTextsOfPublicDig
} from "./question-check/typed-texts.js";
import { openQuestionTextsOfPage, ownSuggestionAsServed, type OpenQuestionTexts } from "./open-question-picks.js";
import { loadShippedDigFraming, shippedDigFraming } from "./question-check/dig-framing.js";
import { openPurposeLinesOf, questionWithPurposeLines, recordPurposeLinesAtAsk, type PurposeLinesPort } from "./purpose-lines.js";
import { admitPublicDig, notFoundCause, cardRefsOfDig, cardsOfDig, heldCardsOf, ownerPublicChangesOf, pageWithoutOpenPoints, publicOpenPointAt, withoutCards, withoutOpenPlaces, joinPublicDigAtStart, pressPublicReport, publicDigStartKept, type PageAtAdmission, type PublicDigAdmission, type PublicPageForDig, ownDigRewriteOf, ownDigStandingOf } from "./public-tree.js";
import {
  hiddenCopyDigsOf, joinPrivateCopyAtStart, logHiddenDigUnread, privateCopyBriefScopeRead, privateCopyCheck, privateCopyDebateFrom, privateCopyDebateOf, privateCopyDelete,
  privateCopyDigsOf, privateCopyHeldParentRefusal, privateCopyListOf, privateCopyOwnDigOf, privateCopyOwnRowOf, privateCopyPageOf, privateCopyParentOf, privateCopyPointRefusal,
  privateCopyRefusedAnswer, privateCopyReserve, privateCopyRetry, type PrivateCopyBriefScope, type PrivateCopyDig, type PrivateCopyPorts
} from "./private-copy.js";
import { ASK_CLARIFY_START_WAIT_MS, clarifyForAsk, type AskClarifyListener, type AskClarifyPort } from "./ask-clarify.js";
import type { DigBriefPort } from "./dig-brief.js";
import { briefSourceOfOwnersPublicDig, briefSourceOfPublic, digBriefMaterialOf, languageNameOf, openListOfPage, ownBriefSourceOf, type DigBriefSource, type OpenList } from "./dig-brief-material.js";
import { catalogLocaleOf, resolveSourceMailLocale } from "./mail-locale.js";
import type { ReportForMail } from "./report-mail.js";
import { exhaustive, type FundingBasis } from "@debateai/kernel";
import { AsyncResource } from "node:async_hooks";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import {
  AccountEmailSchema,
  AccountErasureScheduleRequestSchema,
  AccountErasureCancelRequestSchema,
  AccountErasureStatusSchema,
  DataExportRequestSchema,
  DataExportStatusSchema,
  DataExportDownloadRequestSchema,
  DebateMapViewSchema,
  EmailChangeCancelledSchema,
  EmailChangeConfirmedSchema,
  EmailChangeLinkRequestSchema,
  EmailChangePendingSchema,
  EmailChangeRequestSchema,
  ANSWER_ROW_LIMITS,
  AnswerIndexSchema,
  ArgumentLanguageSchema,
  AskAcceptedSchema,
  AskAlreadyWaitingSchema,
  AskRequestSchema,
  askQuestionMaxBytes,
  AskClarifyRequestSchema,
  DigBriefRequestSchema,
  DigBriefResponseSchema,
  AskClarifyResponseSchema,
  type AskClarifyResponse,
  assumedPurposeAnswersOf,
  PurposeLinesSchema,
  DeploymentSchema,
  EventTypeSchema,
  InvestigationAcceptedSchema,
  InvestigationRequestSchema,
  MADE_BY_NEWER_RELEASE,
  MadeByNewerReleaseSchema,
  PrivateDebateErasureRequestSchema,
  PrivateDebateErasureStatusSchema,
  PLAN_TIER_ROSTERS,
  PublicationContentRefusalSchema,
  PublicationTransitionSchema,
  PublishWaitCancelledSchema,
  PublishWaitingSchema,
  PublishNotKeptSchema,
  PUBLISH_VERSION_CHANGED,
  PublishRequestStateSchema,
  CleanedVersionShownSchema,
  CleanedVersionAnswerPressSchema,
  CleanedVersionAnswerSaidSchema,
  RunVisibilitySchema,
  LINKED_PUBLIC_CARDS_OFFERED,
  OwnerPublicChangesSchema,
  READS_CARDS_QUERY,
  READS_OPEN_POINTS_QUERY,
  publicAddedPathPlaceOf,
  type OwnerPublicChanges,
  DIG_NOT_PUBLISHABLE,
  DigNotPublishableSchema,
  PublicDebateListSchema,
  PublicDebateLanguagesSchema,
  PublicDebatePageSchema,
  PublicDebateRefusedSchema,
  PublicDigNotFoundSchema,
  PublicReportAcceptedSchema,
  PublicFlagAnswerSchema,
  PublicFlagRequestSchema,
  PublicVoteAnswerSchema,
  PublicVoteRequestSchema,
  OwnPublicVotesSchema,
  OwnPublicDebateSchema,
  PrivateCopyDeleteRequestSchema,
  PrivateCopyOfferSchema,
  PrivateCopyDebateSchema,
  PublicReportRequestSchema,
  type PublicDebate,
  type PublicDigParent,
  PublishDebateRequestSchema,
  RunEventSchema,
  READS_AIS_WAIT_QUERY,
  RunProjectionSchema,
  // V4 start step, Task 75c: the run read's reading level.
  ReadingLevelSchema,
  type RunFoundPage,
  SessionSchema,
  AccountPhoneProfileSchema, PhoneProfileRevealRequestSchema, PhoneProfileRevealSchema, PhoneProfileUpdateRequestSchema,
  RecoveryEmailSettingsSchema, RecoveryEmailRequestSchema, RecoveryEmailRemoveRequestSchema,
  StepUpAuthorizationRequestSchema,
  AuthenticationResponseSchema, PasskeyEnrollmentResponseSchema, StepUpResponseSchema, BeginTotpEnrollmentRequestSchema, CompleteTotpEnrollmentRequestSchema, TotpEnrollmentOptionsResponseSchema, TotpEnrollmentResponseSchema, LoginContinuationResponseSchema, RememberedDevicesResponseSchema, ForgottenRememberedDevicesResponseSchema, EmailSignInCodeSendRequestSchema, EmailSignInCodeSentResponseSchema, EmailSignInCodeCompleteRequestSchema,
  type Answer,
  type AnswerIndex,
  type ArgumentLanguage,
  type AskAccepted,
  type AskApplied,
  type AskRequest,
  type Deployment,
  type ExecutionLedgerDigest,
  type Inspection,
  type InvestigationAccepted,
  type Node,
  type RunProjection,
  type Session,
  CRISIS_SUPPORT_OFFERED,
  crisisCheckTexts,
  warmCrisisCheck,
  SENSITIVE_DATA_CONSENT_REQUIRED,
  SENSITIVE_DATA_NOTICE_VERSION,
  SensitiveDataConsentRequestSchema,
  AgeConfirmationRequestSchema,
  PUBLICATION_CONTENT_REFUSED_MESSAGE,
  RegisterLegalDocumentsSchema,
  RegisterRequestSchema,
  ResendVerificationRequestSchema,
  type RegisterLegalDocuments,
  LegalAcceptRequestSchema,
  LegalStatusResponseSchema,
  GeoAvailabilityResponseSchema,
  PublicAiProvidersResponseSchema,
  AskRoomQuerySchema,
  AskRoomResponseSchema,
  QUESTION_LANGUAGE_CHOICE_NEEDED,
  QuestionLanguageChoiceNeededSchema,
  PUBLICATION_APPROVAL_REQUIRED,
  DEBATE_REMOVED_BY_CHECK,
  RemovalNoticeTakeSchema,
  ReadingLevelStateSchema,
  ReadingLevelSaveRequestSchema,
  LastVisitSchema,
  LastVisitRecordRequestSchema,
  LastVisitRecordedSchema,
  DigLinksSchema,
  RunCallsSchema, type RunCalls,
  DigLinkRecordRequestSchema,
  DigLinkRecordedSchema,
  ACCOUNT_MEMORY_LIMITS,
  DIG_LEVEL_MAX,
  DIG_TOO_DEEP,
  DigTooDeepSchema,
  DIG_OPEN_POINT_GONE,
  DIG_PICKS_ONE_PATH,
  DigOpenPointGoneSchema,
  DigPicksOnePathSchema,
  DIG_FREE_PICKS_MAX,
  DigFreePicksMaxSchema,
  FREE_DIG_PICKS_MAX,
  RunContinueRequestSchema,
  FinishedMailRequestSchema,
  FinishedMailResponseSchema,
  RUN_NOT_WAITING,
  RunCancelRequestSchema,
  RunCancelledSchema,
  RunContinuedSchema,
  RunNotCancelledSchema,
  InvestigationCloseRequestSchema,
  InvestigationReopenRequestSchema,
  InvestigationReopenedSchema,
  InvestigationReportAcceptedSchema,
  InvestigationReportsSchema,
  InvestigationReportWritingSchema,
  webRanOnFree,
  INVESTIGATION_REPORT_WRITING,
  RunContinueRefusedSchema,
  RUN_PAUSED_UNTIL_RESET,
  // V4 start step, Task 57f: Continue's refusals of a failed debate.
  RunNotContinuedSchema, RUN_CONTINUE_NO_ROOM, RUN_NOT_CONTINUABLE,
  parseEndGamePlace, type AskParent, type EndGame,
  // V4 start step, Task 30: the four calls before Start.
  START_PATHS_EXPIRED, START_PATHS_INVALID, START_PATHS_STALE, StartCombineRequestSchema, StartCombineResponseSchema, StartFitRequestSchema,
  StartFitResponseSchema, StartListsEventSchema, StartListsRequestSchema, StartMergeEventSchema, StartMergeRequestSchema,
  StartCheckEventSchema, StartCheckRequestSchema, type PurposeAnswer,
  type StartCombineResponse, type StartFitResponse, type StartMergeResponse, type StartStepNoneReason,
  // V4 start step, Task 36: Start's refusals of the paths, the Free notice lock and the route's own body limit.
  FREE_PUBLIC_NOTICE_REQUIRED, START_PATHS_NARROWED, START_PATHS_TOO_MANY, START_STEP_LIMITS
} from "@debateai/contract";
import type { Pool, PoolClient, QueryResultRow, QueryResult } from "pg";
import { assertPreviewBudgetAdmits, PREVIEW_UNAVAILABLE_CODE, PreviewGateUnavailableRefusal, previewStructureRepairShut, type PreviewAdmissionLock, type PreviewBudgetGateSettings } from "./preview-budget-estimate.js";
import { createInitialBatteryRows, recordReasonFailure, SplitLifecycleProjection, WorkItemRepository } from "@debateai/battery";
import type { AdmissionHold, SpendScope, WaitsFor } from "@debateai/budget";
import { NO_STRUCTURE_REPAIR_RECEIPT_MEMBER, readRunQuotaUsed, type RunQuotaUsed } from "@debateai/budget";
import {
  MAX_OWNER_PRIVATE_HISTORY_SCAN,
  RELEASE_LIFECYCLE_STATES,
  RunCostSubstitutionRepository,
  RunRepository,
  crossAccountPool,
  decryptLeasedContentForRun,
  insertRunRoleAssignment,
  insertRunRoleRotation,
  isDatabasePoolBusy,
  prepareLeasedContentEncryptionForRun,
  queryPrivateStream,
  resolveRunRef,
  settingsRefusalCode,
  withOwnerAskAdmissionLease,
  withRunContentLease,
  type CryptoEnvelope,
  type DiscoveredPanelMember,
  type OwnerAskAdmissionLease,
  type ReadmissionPrincipal,
  type RunOwnershipAccess,
  type StartPathsStore,
  type StoredAsk,
  type WaitingRun,
  type WaitingRunCursor
} from "@debateai/db";
// V4 start step, Task 58: the run read's carry-on part (Task 53a's carry-on mark, the person's newest report version).
import {
  PostgresInvestigationReportRepository, PostgresOwnClosingsReader, PostgresPathProgressRepository, PostgresPublicPageRepository,
  PostgresPublicTreeRepository as PublicTreeOfRunReader, type RunLoadingProjection
} from "@debateai/db";
// V4 start step, Task 56b: Task 53a's counts of a public debate's report versions, for the person's own closings of it.
import type { OwnClosingsStore } from "@debateai/db";
// V4 start step, Task 79c: a dig's first pick (0135), for its card on "Your maps" when it was made on someone else's public page.
import { PostgresDigPicksRunnerRepository, PostgresPublicDebateRunnerRepository, type PublicTreeOfRun } from "@debateai/db";
import { WEB_CONTRACT_LIMITS, type DigPick, type QuestionCheckTypedText } from "@debateai/contract";
import type { CarryOnPart, OtherCompanyChecked } from "@debateai/contract";
import type { RunQuotaExpected } from "@debateai/contract";
import { carryOnPartOf, carryOnReportOfInvestigation, carryOnReportOfPublic, type CarryOnReportState } from "./carry-on-part.js";
// V4 start step, Task 56 ("Let the AIs carry on to the report"): the carry-on's pure steps, driven here through the routes' own steps.
import {
  carryOnDigOf, carryOnTick, type AskAsker, type AskAsOwnerOutcome, type CarryOnAsker, type CarryOnPorts, type CarryOnTick,
  type WriteReportAsOwnerOutcome
} from "./carry-on.js";
import { ServeRepository, SynthesisCheckRepository, type PostgresOwnPageReader, readSynthesisTexts, verdictOfRecord, type MemoryQuestionRegistration, type OwnRunListFacts, type PublicationReviewRepository, type VerdictOfRecord } from "@debateai/serve";
import type { SynthesisVerdict, SynthesisCheckCategory } from "@debateai/contract";
import { applyCriticUnavailableCap, assertMakerAdmission } from "@debateai/critique";
export {
  ASK_MODEL_ASSIGNMENT_INVALID,
  ASK_MODEL_REFUSALS,
  answerTokenCeilingsByRole,
  askModelPickerSettings,
  askTargetFacts,
  debaterSeatCount,
  describeModelScorecard,
  expectedCallsByRoleFromBasis,
  isUsablePerRunCeiling,
  reachableInTodaysOrder,
  seatDemandForDebaters,
  targetPricesOf,
  type AdmittedModelAssignment,
  type AskModelPickerSettings,
  type AskMoneyPolicy,
  type AskTargetFacts,
  type CallTokenCeilings
} from "./ask-model-picker.js";
export {
  hostedMoneyOf,
  personRoomMicrosAt,
  personRoomOf,
  pickWithinPersonRoom,
  pickerMoneyLimits,
  type PersonRoomInput,
  type PersonRoomPick
} from "./person-room-picker.js";
import {
  hostedMoneyOf,
  personRoomMicrosAt,
  personRoomOf,
  pickWithinPersonRoom,
  type PersonRoomInput,
  type PersonRoomPick
} from "./person-room-picker.js";
import {
  QuestionLanguageChoiceNeeded,
  ownerScopeOf,
  questionLanguageAskContractMember,
  runLanguageOf,
  type QuestionLanguageLock,
  type QuestionLanguagePort
} from "./question-language/decider.js";
export { QuestionLanguageChoiceNeeded, type QuestionLanguagePort } from "./question-language/decider.js";
import {
  RoleAssignmentSchema,
  pickRotatedRoles,
  rotationPinFields,
  roleRotationSeed,
  type RoleAssignment,
  type RoleRotationCounts,
  type RotatedRoles,
  type Scorecard
} from "@debateai/scorecard";
import {
  ASK_MODEL_ASSIGNMENT_INVALID,
  ASK_MODEL_REFUSALS,
  answerTokenCeilingsForBasis,
  debaterSeatCount,
  expectedCallsByRoleFromBasis,
  isUsablePerRunCeiling,
  reachableInTodaysOrder,
  seatDemandForDebaters,
  targetPricesOf,
  type AdmittedModelAssignment,
  type AskModelPickerSettings
} from "./ask-model-picker.js";
import {
  AGE_RULE_VERSION,
  isMailAddress,
  MIN_AGE,
  parseDeclaredRegion,
  parseReleaseKey,
  releaseTaskName,
  TypedDomainError,
  ITALY_APPROVAL_REQUIRED,
  type DeclaredRegion,
  type ItalyApprovalLeg,
  type RiskTier,
  type TierSource
} from "@debateai/kernel";
import { LivenessRepository } from "@debateai/liveness";
import type { Hatchet } from "@hatchet-dev/typescript-sdk";
import type {
  EvaluatorConsumerSelectionResult,
  EvaluatorDevMenuView
} from "@debateai/evaluator";
import { Argon2InfrastructureError } from "@debateai/crypto";
import {
  AUTH_RETRYABLE_UNAVAILABLE_CODE,
  AuthFlowError,
  type RegistrationApplication
} from "./registration.js";
import type { AdmissionDecision, AdmissionLimiter, AdmissionScope } from "./admission.js";
import {
  AskAlreadyWaitingError,
  accessOfWaitingRun,
  nextWholeMinute,
  runSettingsClassOfAsk,
  typicalShareBody,
  type AskRoom,
  type AskRoomAnswer,
  type AskRoomPort,
  type AskRoomReader,
  type AskWaitingLinePort,
  type AisStanding,
  type AisWait,
  AskWaitingLimitError,
  type RoomPreview,
  type RoomQuestion,
  type WaitingStart
} from "./ask-room.js";
import {
  keepStartForReadmission, keepsEveryStoredChoice, planReadmission, readWaitingReceiptFacts, readmittedArgumentLanguage, readmittedAskContract, type ReadmissionPlan
} from "./readmission.js";
import { planWaitingHandover, readWaitingRunAdmission, releaseTakesHandovers, type WaitingHandoverPlan } from "./waiting-handover.js";
import type { WaitingAisPass, WaitingAisPort } from "./waiting-for-ais.js";
import {
  ASK_SIGN_IN_REQUIRED,
  appliedAskOf,
  coarseFitFor,
  decideRoomSettingsAndPlan,
  resolveBillingAsk,
  type AskBilling
} from "./ask-billing.js";
import {
  debateShapePlanKeyOf,
  isShapeReceiptV2,
  planById,
  policyWritesEndGame,
  structuralBasisProvisionsBackup,
  type DebateShapeCeilingInput,
  type DebateShapePlanKey,
  type DebateShapePolicy,
  type DebateShapeV2Input,
  type EngineSettings,
  type EngineVersionPolicy,
  type LengthGuidance,
  type LengthGuidancePolicy
} from "@debateai/register";
import type { AdmissionRunMembers } from "./admission-settings.js";
import {
  askShapesForPanel, normaliseAskForDebateShape, roomDepthParams, startRunBuiltPaths, startStepWidthsFor, type AskStartShape
} from "./debate-shape-ask.js";
import {
  digAskContractMember, ownExamplesAskContractMember, sealStartPathsAtSetup, startAskContractMember, startOfAsk, type AskStart, type AskStartHandOver,
  type DugOpenPoint,
  // V4 start step, Task 36: POST /v1/asks at Start.
  freeNoticeMissing, signBriefCandidatePaths, startHandOverOf, startQuestionCheckText, startStepOnInView, startTextsOfBody, startWidthsOfView, wholeQuestionCheckText, type StartDig,
  type StartHandOverAtAsk
} from "./start-paths-at-ask.js";
// V4 start step, Task 30: the step behind the four calls before Start, its key and its stream writer.
import { START_STEP_TIMING, type StartStepTiming } from "@debateai/map";
import { detectArgumentLanguage } from "@debateai/kernel";
import { runOfFailedStart, startFailedWithRun, type BeforeStartLinks } from "./start-step/before-start.js";
import { briefCandidatesHash, briefLineHash, briefPageMarkOf, digBriefLineHashes, digBriefSlotsOf, newStartTryRef, signDigBriefWords, startDigTryRefOf, startTryRefOfCheck, startTryRefOfId, verifyStartListsCheck, verifyStartMergeRequest, type StartStepKey } from "./start-step/signing.js";
import { createStartKeeping } from "./start-step/keeping.js";
import type { StartGates } from "./start-step/gates.js";
import { createStartResume, type StartResumeDeps } from "./start-step/resume.js";
import { startStepBindingOf, type StartCombineInput, type StartStepContext, type StartStepPort } from "./start-step/step.js";
import { openStartStream, startAnswerOrDraining, startClientGoneOf, type StartStream, type StartStreamStop } from "./start-step/stream.js";
// V4 start step, Task 39e: the questions not started yet (saved questions spec 2026-11-04), their five routes and the removal at Start.
import { registerSavedQuestionRoutes } from "./saved-questions/routes.js";
import { DEBATE_DELETED, registerLeavingDoor, withoutLeavingDebates, type DebateDeletionApplication } from "./debate-deletion.js";
import { registerImproveSettingRoutes, type ImproveSettingApplication } from "./improve-setting.js";
import type { SavedQuestionBinding, SavedQuestionFinished, SavedQuestionService } from "./saved-questions/service.js";
import { digParentOfAsk, engineForAsk, webSitesForAsk } from "./engine-ask.js";
import type { WebSites } from "@debateai/register";
import { lengthAnswerWordsFor, lengthGuidanceForAsk } from "./length-guidance-ask.js";
import type { MfaApplication } from "./mfa.js";
import type { AuthSourceContext } from "@debateai/db";
import { authenticatedSessionOf, sessionTokenHash, type AuthenticatedSession, type SessionApplication, type LoginResult } from "./sessions.js";
import type { StaffCapability } from "@debateai/kernel";
import { isAuthorityFault } from "./authority-fault.js";
import { RIGHT_NOW_ROUTE } from "./staff/right-now.js";
import { registerStaffRoutes, staffAuthorizationPolicyInventory, type StaffHttpApplication } from "./staff/routes.js";
import { previewBuyerVerdict, type PreviewApprovedBuyers } from "./preview-approved-buyers.js";
import { exactStaffCookie, exactStaffCsrfPair, STAFF_COOKIE_NAME, STAFF_CSRF_COOKIE_NAME, STAFF_CSRF_HEADER, streamAuthorizedEvents, type StaffAccessApplication, type StaffAuthentication } from "./staff/access.js";
export { staffRoutePolicy, staffCookies, clearStaffCookies, STAFF_COOKIE_NAME, STAFF_CSRF_COOKIE_NAME, STAFF_CSRF_HEADER } from "./staff/access.js";
import { PublicDebateUnavailableError, storyReadDiagnostic, type PublicationApplication } from "./publications.js";
import { MadeByNewerReleaseError, madeByNewerRelease } from "./made-by-newer-release.js";
import type { PublicationContentCheck } from "./publication-check/check.js";
import { UNCONFIGURED_SYNTHESIS_PUBLISH_GATE, type SynthesisPublishGate } from "./synthesis-check/publish-gate.js";
import type { PublishWaits } from "./publish-wait.js";
import type { CleanedVersions } from "./cleaned-version/own.js";
import { olderWaitOf, type PublishRequests } from "./publish-request.js";
import { createPublicationReviewOwnerRoutes } from "./publication-review/owner.js";
import { OPEN_SYNTHESIS_ANSWER_ACCESS, type SynthesisAnswerAccess } from "./synthesis-check/hold.js";
import type { AnswerStoryApplication } from "./stories.js";
import type { AnswerDisclosureApplication } from "./disclosures.js";
import { answerNodeIds, type AnswerMapViewApplication } from "./map-views.js";
import type { AccountErasureApplication } from "./account-erasure.js";
import type { DataExportApplication } from "./data-export/service.js";
import {
  readOwnerRun, servedOwnerRun, readOwnerRunAnswer, readOwnerAnswer, readOwnerInspection, unlessRemovedByCheck, hiddenByReview, ownerAnswerShown,
  readOwnerLedgerDigest, readOwnerStory, readOwnerDisclosure, readOwnerNode
} from "./owner-read.js";
import type { LegalAcceptanceApplication } from "./legal.js";
import type { CountryGate } from "./country-gate.js";
import type { GeoLookup } from "@debateai/geo";
import { decideItalyApproval } from "./italy-approval.js";
import {
  EmailChangeError,
  type EmailChangeErrorCode,
  type EmailChangePending,
  type EmailChangeSession,
  type EmailSettings
} from "./email-change.js";
import type { RecoveryApplication } from "./recovery.js";
import { clientIpNetworkScope, normalizeClientIp, TRUSTED_UI_PROXY_NETWORKS } from "./client-ip.js";
import { gateForwardedHeaders, UI_API_PROOF_VERDICT_HEADER, type UiApiProofVerdict } from "./ui-api-proof.js";
import { AI_GENERATED_HEADERS, carriesAiGeneratedContent, markAiGenerated } from "./ai-generated.js";
import {
  installSupportRoutes,
  type SupportAdmission,
  type SupportApplication,
  type SupportRoutePath
} from "./support/index.js";
import {
  installBillingRoutes,
  type BillingAdmission,
  type BillingRouteOptions,
  type BillingRoutePath
} from "./billing/index.js";
import type { BillingErasureHook } from "./billing/erasure-hook.js";
import {
  RUN_EVENT_HEARTBEAT_FRAME, snapshotRunEventItems, tailRunEvents,
  type RunEventMark, type RunEventTailClock, type RunEventTailTiming
} from "./run-event-tail.js";
import { RUN_EVENT_STREAM_REFUSAL, RunEventStreamSlots } from "./run-event-streams.js";
import { createLiveLineAnswer, type LiveLinePorts } from "./live/routes.js";

/** How long the public read waits for its token; past it the page is answered without one. */
const PUBLIC_READ_TOKEN_WAIT_MS = 500;

type RouteAuthPolicy = "public" | "user" | "operator" | "staff";
type RouteOriginPolicy = "trusted";
/**
 * How a public route looks at a session. "optional": a presented session is checked, and a failed lookup fails the
 * request. "best-effort" (GET only): a presented session is used when it can be read, and the request is otherwise
 * answered as a visitor's; it never fails the request and never refreshes the cookie.
 * "unextended" (a user route, GET only): the session must be good, but the request is not a use of it: neither its end nor its cookie
 * moves. For the line of an open page, which would otherwise keep its reader signed in for as long as the page stays open.
 */
type RouteSessionPolicy = "optional" | "best-effort" | "unextended";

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

/** The `diagnostic` of an operational error record (see the 5xx branch below). */
export function apiOperationalErrorDiagnostic(error: unknown): string {
  return operationalDiagnosticOf(error);
}

export const authorizationPolicyInventory = Object.freeze([
  ...passwordResetPolicyInventory,
  ...emailMfaPolicyInventory,
  ...recoveryPermitPolicyInventory,
  {route:'POST /v1/account/social/{provider}/step-up/begin',auth:'user',origin:'trusted',resource:'identity',action:'social-step-up'},
  {route:'POST /v1/account/social/step-up/status',auth:'user',origin:'trusted',resource:'identity',action:'social-step-up'},
  {route:'POST /v1/account/social/step-up/passkey-options',auth:'user',origin:'trusted',resource:'identity',action:'social-step-up'},
  {route:'POST /v1/account/social/step-up/complete',auth:'user',origin:'trusted',resource:'identity',action:'social-step-up'},
  {route:'GET /v1/auth/providers',auth:'public',resource:'identity',action:'social-providers'},
  {route:'POST /v1/auth/social/{provider}/begin',auth:'public',origin:'trusted',resource:'identity',action:'social-begin'},
  {route:'GET /v1/auth/social/{provider}/callback',auth:'public',resource:'identity',action:'social-callback'},
  {route:'POST /v1/auth/social/login/status',auth:'public',origin:'trusted',resource:'identity',action:'social-signup'},
  {route:'POST /v1/auth/social/signup/status',auth:'public',origin:'trusted',resource:'identity',action:'social-signup'},
  {route:'POST /v1/auth/social/signup/complete',auth:'public',origin:'trusted',resource:'identity',action:'social-signup'},
  {route:'GET /v1/account/social-providers',auth:'user',resource:'identity',action:'social-links'},
  {route:'POST /v1/account/social/{provider}/link',auth:'user',origin:'trusted',resource:'identity',action:'social-link'},
  {route:'POST /v1/account/social/unlink',auth:'user',origin:'trusted',resource:'identity',action:'social-unlink'},
  // Auth API hardening 2026-10-09: the four public account routes the site's own pages call with
  // fetch POST (verify-email included — the mailed link opens a page that posts the token) take the
  // same exact-Origin rule as login, so a browser on another site cannot drive them.
  { route: "POST /v1/auth/register", auth: "public", origin: "trusted", resource: "identity", action: "register" },
  { route: "POST /v1/auth/verify-email", auth: "public", origin: "trusted", resource: "identity", action: "verify-email" },
  // NV-14 Revision 3: the same rule for the route that carries the token holder's password (mounted after S04).
  { route: "POST /v1/auth/verify-email/password", auth: "public", origin: "trusted", resource: "identity", action: "verify-email" },
  { route: "POST /v1/auth/resend-verification", auth: "public", origin: "trusted", resource: "identity", action: "resend-verification" },
  { route:"POST /v1/auth/recovery/prove",auth:"public",origin:"trusted",resource:"identity",action:"restricted-onboarding" },
  { route:"POST /v1/auth/recovery/enrollment/options",auth:"public",origin:"trusted",resource:"identity",action:"restricted-onboarding" },
  { route:"POST /v1/auth/recovery/enrollment/complete",auth:"public",origin:"trusted",resource:"identity",action:"restricted-onboarding" },
  { route:"POST /v1/auth/recovery/enrollment/status",auth:"public",origin:"trusted",resource:"identity",action:"restricted-onboarding" },
  { route:"POST /v1/auth/recovery/enrollment/complete-evidence",auth:"public",origin:"trusted",resource:"identity",action:"restricted-onboarding" },
  { route:"POST /v1/auth/onboarding/status",auth:"public",origin:"trusted",resource:"identity",action:"restricted-onboarding" },
  { route:"POST /v1/auth/onboarding/complete",auth:"public",origin:"trusted",resource:"identity",action:"restricted-onboarding" },
  { route: "POST /v1/auth/recovery/start", auth: "public", origin: "trusted", resource: "identity", action: "start-recovery" },
  { route: "POST /v1/auth/mfa/totp/begin", auth: "public", origin: "trusted", session: "optional", resource: "identity", action: "begin-totp" },
  { route: "POST /v1/auth/mfa/totp/verify", auth: "public", origin: "trusted", session: "optional", resource: "identity", action: "verify-totp" },
  { route: "POST /v1/auth/mfa/recovery-codes/generate", auth: "public", resource: "identity", action: "generate-recovery-codes" },
  { route: "POST /v1/auth/mfa/recovery-codes/confirm", auth: "public", resource: "identity", action: "confirm-recovery-code" },
  { route: "POST /v1/auth/passkeys/enrollment/options", auth: "public", origin: "trusted", session: "optional", resource: "identity", action: "passkey-enrollment-options" },
  { route: "POST /v1/auth/passkeys/enrollment/complete", auth: "public", origin: "trusted", session: "optional", resource: "identity", action: "passkey-enrollment-complete" },
  { route: "POST /v1/auth/passkeys/login/options", auth: "public", origin: "trusted", resource: "identity", action: "passkey-login-options" },
  { route: "POST /v1/auth/passkeys/login/complete", auth: "public", origin: "trusted", resource: "identity", action: "passkey-login-complete" },
  { route: "POST /v1/auth/login", auth: "public", origin: "trusted", resource: "identity", action: "login" },
  // Sign in with an emailed code (0200): the second step after the password, held to the exact Origin like login.
  { route: "POST /v1/auth/login/email-code/send", auth: "public", origin: "trusted", resource: "identity", action: "login" },
  { route: "POST /v1/auth/login/email-code/complete", auth: "public", origin: "trusted", resource: "identity", action: "login" },
  { route: "POST /v1/auth/logout", auth: "user", resource: "session-self", action: "logout" },
  { route: "GET /v1/auth/sessions", auth: "user", resource: "session-owner", action: "list" },
  { route: "DELETE /v1/auth/sessions/{id}", auth: "user", resource: "session-owner", action: "revoke" },
  { route: "DELETE /v1/auth/sessions", auth: "user", resource: "session-owner", action: "revoke-all" },
  // Remember this device (0208): how many the signed-in account has, and forget them all (Settings → Security).
  { route: "GET /v1/auth/remembered-devices", auth: "user", resource: "session-self", action: "consumer-security" },
  { route: "DELETE /v1/auth/remembered-devices", auth: "user", resource: "session-self", action: "consumer-security" },
  { route: "GET /v1/account/auth-methods", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/account/auth-methods/remove", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/account/recovery-codes/regenerate", auth:"user",resource:"session-self",action:"consumer-security" },
  // Owner ruling 2026-10-09: an authenticator recovery waiting its 24 hours, read and cancelled from Settings → Security.
  { route: "GET /v1/account/mfa-recovery", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/account/mfa-recovery/cancel", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/auth/passkeys/step-up/options", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/auth/passkeys/step-up/complete", auth:"user",resource:"session-self",action:"consumer-security" },
  // A passkey added right after a sign-in (0199): the ADD_PASSKEY grant without a second check, inside the sign-in's window.
  { route: "POST /v1/auth/passkeys/after-sign-in", auth:"user",resource:"session-self",action:"consumer-security" },
  // Settings → Security, emailed sign-in codes (0200): off with the session alone, on with an ENABLE_EMAIL_CODES grant.
  { route: "POST /v1/account/email-codes/off", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/account/email-codes/on", auth:"user",resource:"session-self",action:"consumer-security" },
  // A new passkey (0201): the notice's light read on any page, "It was me" and "Remove it".
  { route: "GET /v1/account/new-passkeys", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/account/new-passkeys/trust", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/account/new-passkeys/remove", auth:"user",resource:"session-self",action:"consumer-security" },
  { route: "POST /v1/auth/step-up", auth: "user", resource: "session-self", action: "step-up" },
  // An emailed code that confirms one everyday action (0201), beside the other confirmations.
  { route: "POST /v1/auth/step-up/email-code/send", auth: "user", resource: "session-self", action: "step-up" },
  { route: "POST /v1/auth/step-up/email-code/complete", auth: "user", resource: "session-self", action: "step-up" },
  { route: "GET /v1/auth/age-confirmation", auth: "user", resource: "session-self", action: "read-age-confirmation" },
  { route: "POST /v1/auth/age-confirmation", auth: "user", resource: "session-self", action: "confirm-age" },
  // Sensitive-data consent (V, 2026-09-29): the one-time agreement before the first debate.
  { route: "GET /v1/account/sensitive-data-consent", auth: "user", resource: "session-self", action: "read-sensitive-data-consent" },
  { route: "POST /v1/account/sensitive-data-consent", auth: "user", resource: "session-self", action: "give-sensitive-data-consent" },
  // Settings' "Help us improve" (0235): whether our team may look at how the AIs worked on the person's private debates.
  { route: "GET /v1/account/help-improve", auth: "user", resource: "session-self", action: "read-improve-setting" },
  { route: "POST /v1/account/help-improve/off", auth: "user", resource: "session-self", action: "improve-setting-off" },
  { route: "POST /v1/account/help-improve/on", auth: "user", resource: "session-self", action: "improve-setting-on" },
  { route: "DELETE /v1/account", auth: "user", resource: "identity", action: "schedule-erasure" },
  { route: "GET /v1/account/erasure", auth: "user", resource: "identity", action: "read-erasure" },
  { route: "POST /v1/account/erasure/cancel", auth: "user", resource: "identity", action: "cancel-erasure" },
  { route: "GET /v1/account/export", auth: "user", resource: "identity", action: "read-data-export" },
  { route: "POST /v1/account/export", auth: "user", resource: "identity", action: "request-data-export" },
  { route: "POST /v1/account/export/download", auth: "user", resource: "identity", action: "download-data-export" },
  { route: "POST /v1/account/removal-notice/take", auth: "user", resource: "identity", action: "take-removal-notice" },
  // V4 account memory (N7, migration 0131): the account's reading level. A write carries the CSRF pair like any user route.
  { route: "GET /v1/account/reading-level", auth: "user", resource: "identity", action: "read-reading-level" },
  { route: "POST /v1/account/reading-level", auth: "user", resource: "identity", action: "save-reading-level" },
  // V4 start step
  // Task 39e (saved questions spec 2026-11-04 §3.14): the questions not started yet, each a signed-in person's own; a write (POST, PUT,
  // DELETE) carries the CSRF pair like any user route.
  { route: "GET /v1/account/saved-questions", auth: "user", resource: "identity", action: "list-saved-questions" },
  { route: "POST /v1/account/saved-questions", auth: "user", resource: "identity", action: "create-saved-question" },
  { route: "PUT /v1/account/saved-questions/{id}", auth: "user", resource: "identity", action: "save-saved-question" },
  { route: "GET /v1/account/saved-questions/{id}", auth: "user", resource: "identity", action: "read-saved-question" },
  { route: "DELETE /v1/account/saved-questions/{id}", auth: "user", resource: "identity", action: "delete-saved-question" },
  { route: "POST /v1/account/saved-questions/{id}/keep", auth: "user", resource: "identity", action: "keep-saved-question" },
  { route: "GET /v1/account/legal-status", auth: "user", resource: "identity", action: "read-legal-status" },
  { route: "GET /v1/account/moderation-statements", auth: "user", resource: "identity", action: "read-moderation-statements" },
  { route: "POST /v1/account/legal-accept", auth: "user", resource: "identity", action: "accept-legal" },
  // Turn 14 — change email. The owner routes ride the cookie session and CSRF;
  // the two link routes need only the first-party Origin and the mailed bearer.
  { route: "GET /v1/account/profile", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/profile/reveal", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/profile", auth: "user", resource: "identity", action: "profile-self" },
  { route: "GET /v1/account/recovery-email", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/recovery-email", auth: "user", resource: "identity", action: "profile-self" },
  { route: "POST /v1/account/recovery-email/confirm", auth: "public", origin:"trusted", resource: "identity", action: "confirm-recovery-email" },
  { route: "DELETE /v1/account/recovery-email", auth: "user", resource: "identity", action: "profile-self" },
  { route: "GET /v1/account/email", auth: "user", resource: "identity", action: "read-email" },
  { route: "POST /v1/account/email/change", auth: "user", resource: "identity", action: "request-email-change" },
  { route: "POST /v1/account/email/change/resend", auth: "user", resource: "identity", action: "resend-email-change" },
  { route: "DELETE /v1/account/email/change", auth: "user", resource: "identity", action: "cancel-email-change" },
  { route: "POST /v1/account/email/change/confirm", auth: "public", origin: "trusted", resource: "identity", action: "confirm-email-change" },
  { route: "POST /v1/account/email/change/cancel", auth: "public", origin: "trusted", resource: "identity", action: "cancel-email-change-link" },
  { route: "DELETE /v1/debates/{id}", auth: "user", resource: "run-owner", action: "erase-private" },
  { route: "GET /v1/debates/{id}/deletion", auth: "user", resource: "run-owner", action: "read-deletion" },
  { route: "GET /v1/public/debates", auth: "public", resource: "public-debate", action: "list" },
  { route: "GET /v1/public/debates/{id}", auth: "public", resource: "public-debate", action: "read" },
  // Addition D24 (owner 2026-10-22): the companies the declared provider targets reach, for the "AI providers" page.
  { route: "GET /v1/public/ai-providers", auth: "public", resource: "deployment", action: "read-ai-providers" },
  // The line an open page keeps, so that it learns at once that what it shows has changed: a public debate's, for a visitor, and an
  // account's, with the one debate on screen.
  { route: "GET /v1/public/debates/{id}/live", auth: "public", resource: "public-debate", action: "watch" },
  { route: "GET /v1/live", auth: "user", session: "unextended", resource: "session-self", action: "watch" },
  // Decision 13: a report on a public debate, by a signed-in person with credit.
  { route: "POST /v1/public/debates/{id}/report", auth: "user", resource: "public-debate", action: "write-report" },
  { route: "POST /v1/public/debates/{id}/flag", auth: "user", resource: "public-debate", action: "flag" },
  // Upvotes on public debates: a signed-in account's own vote; a write carries the CSRF pair like any user route.
  { route: "PUT /v1/public/debates/{id}/vote", auth: "user", resource: "public-debate", action: "vote" },
  { route: "DELETE /v1/public/debates/{id}/vote", auth: "user", resource: "public-debate", action: "withdraw-vote" },
  { route: "GET /v1/account/public-debate-votes", auth: "user", resource: "public-debate", action: "read-own-votes" },
  { route: "GET /v1/account/own-public-debates/{id}", auth: "user", resource: "public-debate", action: "read-own-debate" },
  // A private copy of a public debate, for its owner only (./private-copy.ts).
  { route: "GET /v1/account/private-copies/{id}", auth: "user", resource: "public-debate", action: "read-private-copy" },
  { route: "GET /v1/account/private-copies/{id}/debate", auth: "user", resource: "public-debate", action: "read-private-copy" },
  { route: "GET /v1/account/private-copy-offer", auth: "user", resource: "public-debate", action: "read-private-copy-offer" },
  { route: "DELETE /v1/account/private-copies/{id}", auth: "user", resource: "run-owner", action: "erase-private-copy" },
  { route: "POST /v1/account/private-copies/{id}/digs/{run_id}/retry", auth: "user", resource: "run-owner", action: "retry-private-copy-dig" },
  { route: "GET /v1/account/private-copies", auth: "user", resource: "public-debate", action: "list-private-copies" },
  { route: "GET /v1/geo/availability", auth: "public", resource: "geo", action: "read-availability" },
  // Anonymous support writes require the exact first-party Origin.
  { route: "POST /v1/support/messages", auth: "public", origin: "trusted", session: "optional", resource: "support-message", action: "create" },
  { route: "GET /v1/support/status", auth: "public", session: "optional", resource: "support-status", action: "read" },
  { route: "POST /v1/asks", auth: "user", resource: "run-owner", action: "create" },
  { route: "GET /v1/asks/room", auth: "user", resource: "run-owner", action: "read-room" },
  { route: "POST /v1/asks/clarify", auth: "user", resource: "run-owner", action: "read-clarifying-questions" },
  // The dig brief: what a dig of one point will try to settle, before it starts; a signed-in person's read of a debate they may dig.
  { route: "POST /v1/asks/dig-brief", auth: "user", resource: "run-owner", action: "read-dig-brief" },
  // V4 start step
  // Task 30 (spec 2026-11-03 §4.1): the four calls before Start, each a signed-in person's read of their own question, as the clarify call.
  // Intent first (plan 2026-12-21, Task 5): the check at Next, its own call; a signed-in person's read of their own question too.
  { route: "POST /v1/asks/paths/check", auth: "user", resource: "run-owner", action: "read-start-check" },
  { route: "POST /v1/asks/paths/lists", auth: "user", resource: "run-owner", action: "read-start-lists" },
  { route: "POST /v1/asks/paths/merge", auth: "user", resource: "run-owner", action: "read-start-menu" },
  { route: "POST /v1/asks/paths/combine", auth: "user", resource: "run-owner", action: "read-start-combine" },
  { route: "POST /v1/asks/paths/fit", auth: "user", resource: "run-owner", action: "read-start-fit" },
  { route: "GET /v1/session", auth: "user", resource: "session-self", action: "read" },
  { route: "GET /v1/deployment", auth: "operator", resource: "deployment", action: "read" },
  // Side-by-side spec §6 (plan C5): the process probes. Public and session-free (the website's /readyz and Caddy poll
  // them); neither reads a person's data nor charges an admission budget.
  { route: "GET /livez", auth: "public", resource: "deployment", action: "liveness" },
  { route: "GET /readyz", auth: "public", resource: "deployment", action: "readiness" },
  { route: "GET /v1/dev/evaluator", auth: "operator", resource: "evaluator", action: "read" },
  { route: "POST /v1/dev/evaluator/consumer-selection", auth: "operator", resource: "evaluator", action: "select-consumer" },
  { route: "GET /v1/answers", auth: "user", resource: "run-owner", action: "list" },
  { route: "GET /v1/answers/{id}", auth: "user", resource: "run-owner", action: "read-answer" },
  { route: "GET /v1/answers/{id}/inspection", auth: "user", resource: "run-owner", action: "read-inspection" },
  { route: "GET /v1/answers/{id}/nodes/{nodeId}", auth: "user", resource: "run-owner", action: "read-node" },
  { route: "GET /v1/answers/{id}/ledger-digest", auth: "user", resource: "run-owner", action: "read-ledger-digest" },
  { route: "GET /v1/answers/{id}/story", auth: "user", resource: "run-owner", action: "read-story" },
  { route: "GET /v1/answers/{id}/disclosure", auth: "user", resource: "run-owner", action: "read-disclosure" },
  { route: "GET /v1/answers/{id}/map", auth: "user", resource: "run-owner", action: "read-map-view" },
  { route: "POST /v1/answers/{id}/investigations/{gapRef}", auth: "user", resource: "run-owner", action: "investigate" },
  { route: "POST /v1/answers/{id}/memory-link/unlink", auth: "user", resource: "run-owner", action: "unlink-memory" },
  { route: "GET /v1/runs/{id}", auth: "user", resource: "run-owner", action: "read-run" },
  { route: "GET /v1/runs/{id}/visibility", auth: "user", resource: "run-owner", action: "read-visibility" },
  { route: "GET /v1/runs/{id}/public-changes", auth: "user", resource: "run-owner", action: "read-public-changes" },
  { route: "GET /v1/runs/{id}/events", auth: "user", resource: "run-owner", action: "read-events" },
  { route: "GET /v1/runs/{id}/answer", auth: "user", resource: "run-owner", action: "read-run-answer" },
  { route: "POST /v1/runs/{id}/publish", auth: "user", resource: "run-owner", action: "publish" },
  // Migration 0237: the person stops a Publish that waits for its checks, owner-scoped in the database.
  { route: "POST /v1/runs/{id}/publish-wait/cancel", auth: "user", resource: "run-owner", action: "cancel-publish-wait" },
  // Migration 0296: where the owner's latest Make public stands, owner-scoped in the database.
  { route: "GET /v1/runs/{id}/publish-request", auth: "user", resource: "run-owner", action: "read-publish-request" },
  // Migration 0301: the version of the owner's debate that can go public, and their answer to it, owner-scoped in the database.
  { route: "GET /v1/runs/{id}/cleaned-version", auth: "user", resource: "run-owner", action: "read-cleaned-version" },
  { route: "POST /v1/runs/{id}/cleaned-version/answer", auth: "user", resource: "run-owner", action: "answer-cleaned-version" },
  // Migration 0250: the one check on the person's own dig of a public debate, owner-scoped in the database.
  { route: "GET /v1/runs/{id}/dig-check", auth: "user", resource: "run-owner", action: "read-dig-check" },
  { route: "POST /v1/runs/{id}/dig-check", auth: "user", resource: "run-owner", action: "send-dig-version" },
  { route: "POST /v1/runs/{id}/publication-review", auth: "user", resource: "run-owner", action: "request-review" },
  { route: "GET /v1/runs/{id}/publication-review", auth: "user", resource: "run-owner", action: "read-review" },
  // V4 account memory (N7, N11, migration 0131): a debate's last visit and its dig links, owner-scoped in the database.
  { route: "GET /v1/runs/{id}/last-visit", auth: "user", resource: "run-owner", action: "read-last-visit" },
  { route: "POST /v1/runs/{id}/last-visit", auth: "user", resource: "run-owner", action: "record-last-visit" },
  { route: "GET /v1/runs/{id}/dig-links", auth: "user", resource: "run-owner", action: "read-dig-links" },
  { route: "POST /v1/runs/{id}/dig-links", auth: "user", resource: "run-owner", action: "record-dig-link" },
  // How many AI calls the debate's paths made, and what for: counts only, the owner's own debate.
  { route: "GET /v1/runs/{id}/calls", auth: "user", resource: "run-owner", action: "read-calls" },
  // R22 W3-8 (the money rule): Continue on a month-paused debate, owner-scoped in the database (0134's resume_paused_run).
  { route: "POST /v1/runs/{id}/continue", auth: "user", resource: "run-owner", action: "continue-run" },
  // Migration 0293: the person takes back a debate or a dig that waits, owner-scoped in the database.
  { route: "POST /v1/runs/{id}/cancel", auth: "user", resource: "run-owner", action: "cancel-waiting-run" },
  // Migration 0257: "Email me when it has finished" on a debate or dig that no longer offers Continue, owner-scoped in the database.
  { route: "POST /v1/runs/{id}/finished-mail", auth: "user", resource: "run-owner", action: "finished-mail" },
  // R22 W5-1: the final report over an investigation (0133's closings, 0136's report versions), owner-scoped in the database.
  { route: "GET /v1/runs/{id}/investigation", auth: "user", resource: "run-owner", action: "read-investigation" },
  { route: "POST /v1/runs/{id}/report", auth: "user", resource: "run-owner", action: "write-report" },
  { route: "POST /v1/runs/{id}/reopen", auth: "user", resource: "run-owner", action: "reopen-investigation" },
  { route: "POST /v1/runs/{id}/researched", auth: "user", resource: "run-owner", action: "add-researched" },
  { route: "GET /v1/billing/usage", auth: "user", resource: "billing", action: "read-usage" },
  { route: "GET /v1/billing/plans", auth: "public", session: "best-effort", resource: "billing", action: "read-plans" },
  { route: "POST /v1/billing/quote", auth: "user", resource: "billing", action: "quote" },
  { route: "POST /v1/billing/checkout", auth: "user", resource: "billing", action: "checkout" },
  { route: "GET /v1/billing/charges/{chargeRef}", auth: "user", resource: "billing", action: "read-charge" },
  // N9 (spec 2026-10-05 §2.7.1): NETOPIA's signed message; no session, no CSRF, verified by its own signature.
  { route: "POST /v1/billing/netopia/notify", auth: "public", resource: "billing", action: "notify" },
  // P12: the subscriber's own subscription. Every mutation carries the CSRF pair like any user route.
  { route: "GET /v1/billing/subscription", auth: "user", resource: "billing", action: "read-subscription" },
  { route: "GET /v1/billing/invoices", auth: "user", resource: "billing", action: "list-invoices" },
  { route: "POST /v1/billing/subscription/downgrade", auth: "user", resource: "billing", action: "downgrade" },
  { route: "POST /v1/billing/subscription/cancel", auth: "user", resource: "billing", action: "cancel" },
  { route: "POST /v1/billing/subscription/cancel-revoke", auth: "user", resource: "billing", action: "cancel-revoke" },
  // P12c: the upgrade's quote (prorated, taxed, with the new plan's recurring total) and the charge that spends it.
  { route: "POST /v1/billing/subscription/upgrade-quote", auth: "user", resource: "billing", action: "quote-upgrade" },
  { route: "POST /v1/billing/subscription/upgrade", auth: "user", resource: "billing", action: "upgrade" },
  // P12d: the step-up grant rides in the body, like DELETE /v1/account's.
  { route: "POST /v1/billing/subscription/withdraw", auth: "user", resource: "billing", action: "withdraw" },
  // P12e / N13 (spec §2.11): the card page's details and NETOPIA's 0 check.
  { route: "GET /v1/billing/subscription/card", auth: "user", resource: "billing", action: "read-card-details" },
  { route: "POST /v1/billing/subscription/card", auth: "user", resource: "billing", action: "change-card" },
  // P13: cancel without signing in (Terms §12). First-party Origin only; never a session.
  { route: "POST /v1/billing/cancel-link", auth: "public", origin: "trusted", resource: "billing", action: "request-cancel-link" },
  { route: "POST /v1/billing/cancel-by-token", auth: "public", origin: "trusted", resource: "billing", action: "cancel-by-token" },
  ...staffAuthorizationPolicyInventory
] as const satisfies readonly Readonly<{
  route: string;
  auth: RouteAuthPolicy;
  origin?: RouteOriginPolicy;
  session?: RouteSessionPolicy;
  staffCapability?: StaffCapability;
  resource: "identity" | "session-self" | "session-owner" | "run-owner" | "public-debate" |
    "deployment" | "evaluator" | "support-session" | "support-message" | "support-case" |
    "support-status" | "geo" | "billing" | "staff-self" | "staff-team" | "staff-invitation" | "owner-possession" | "staff-audit" | "staff-publication-review";
  action: string;
}>[]);

type AuthorizationRoute = typeof authorizationPolicyInventory[number]["route"];
const authorizationPolicies = new Map<string, typeof authorizationPolicyInventory[number]>(
  authorizationPolicyInventory.map((policy) => [policy.route, policy])
);
/** Owner ruling 2026-11-07: the team pages, each charged to the signed-in person's `staffRequests` budget. */
const staffRouteNames: ReadonlySet<string> = new Set(staffAuthorizationPolicyInventory.map((policy) => policy.route));

type RoutePolicyConfig = {readonly config: {readonly auth: RouteAuthPolicy; readonly staffCapability?: StaffCapability;
  readonly origin?: RouteOriginPolicy; readonly session?: RouteSessionPolicy}};
function routePolicy(route: Exclude<AuthorizationRoute, typeof staffAuthorizationPolicyInventory[number]["route"]>):
  {readonly config: {readonly auth: Exclude<RouteAuthPolicy, "staff">; readonly origin?: RouteOriginPolicy; readonly session?: RouteSessionPolicy}};
function routePolicy(route: AuthorizationRoute): RoutePolicyConfig;
function routePolicy(route: AuthorizationRoute): { readonly config: {
  readonly auth: RouteAuthPolicy;
  readonly staffCapability?: StaffCapability;
  readonly origin?: RouteOriginPolicy;
  readonly session?: RouteSessionPolicy;
} } {
  const policy = authorizationPolicies.get(route);
  if (policy === undefined) throw new TypeError(`AUTHORIZATION_POLICY_UNDECLARED:${route}`);
  return Object.freeze({
    config: Object.freeze({
      auth: policy.auth as RouteAuthPolicy,
      ...("staffCapability" in policy ? { staffCapability: policy.staffCapability } : {}),
      ...("origin" in policy ? { origin: policy.origin } : {}),
      ...("session" in policy ? { session: policy.session } : {})
    })
  });
}

/**
 * Credential, token, and management routes carry at most ~1.1 KiB of
 * legitimate body (L1 "B5"); each declares the 16 KiB ceiling explicitly.
 */
function credentialRoutePolicy(route: AuthorizationRoute): ReturnType<typeof routePolicy> & {
  readonly bodyLimit: typeof AUTH_BODY_LIMIT_BYTES;
} {
  return Object.freeze({ ...routePolicy(route), bodyLimit: AUTH_BODY_LIMIT_BYTES });
}

function canonicalRoute(method: string, url: string): string {
  return `${method.toUpperCase()} ${url.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, "{$1}")}`;
}

/**
 * The team's "Right now" page is opened while something fails, so on its read alone a check of who asks that could not be made is a 503,
 * never the 401 or 403 of a session or a membership that is gone. Every other route answers both alike.
 */
function tellsFaults(request: FastifyRequest): boolean {
  return canonicalRoute(request.method, request.routeOptions.url ?? "") === RIGHT_NOW_ROUTE;
}

export const SESSION_COOKIE_NAME = "__Host-debateai-session" as const;
export const CSRF_COOKIE_NAME = "__Host-debateai-csrf" as const;
/**
 * Remember this device (0208): the browser's device token. HttpOnly and SameSite=Strict, read only by POST /v1/auth/login
 * (a same-origin request from the sign-in page); it lives as long as the database's row (30 days), never longer.
 */
export const DEVICE_COOKIE_NAME = "__Host-debateai-device" as const;
export const DEVICE_COOKIE_MAX_AGE_SECONDS = 2_592_000 as const;
/**
 * F-07 / L1-F4 request ceilings. The server default bounds the free-text
 * routes (asks, investigations: realistic worst case is tens of KiB); every
 * credential, token, and management route declares the 16 KiB ceiling (its
 * largest legitimate field is a 1024-byte legacy token). The request timeout
 * bounds how long a client may take to deliver one request; SSE responses are
 * unaffected. The param length stays at Fastify's default: L1 ruled against
 * loosening it to 128.
 */
export const API_BODY_LIMIT_BYTES = 262_144 as const;
export const AUTH_BODY_LIMIT_BYTES = 16_384 as const;
export const API_REQUEST_TIMEOUT_MS = 30_000 as const;
export const API_MAX_PARAM_LENGTH = 100 as const;
/**
 * The request-shape bound, in UTF-8 bytes, so an unbounded password can never
 * reach Argon2. V-14 (ruled 2026-09-21) also made the maximum register policy:
 * a deployment register publishes a superseding `passwordPolicy` row carrying
 * `max_length: 1024`, which `RegistrationService` enforces beside the ruled
 * minimum, counted in UTF-16 code units. This bound stays, and stays first: it
 * is never looser than the policy rule (UTF-8 bytes are never fewer than UTF-16
 * code units) and it is the only ceiling for a register version that publishes
 * no maximum.
 */
export const AUTH_PASSWORD_MAX_BYTES = 1_024 as const;
/**
 * L4-F2: `question_line` is trimmed but not bounded by the contract, and the runner re-sends it
 * verbatim on every model attempt — so an unbounded question turns one ask into unbounded model
 * spend. Bounded at the route (no contract edit) in UTF-8 bytes, measured after the contract trim.
 */
export const ASK_QUESTION_MAX_BYTES = askQuestionMaxBytes();
const SESSION_IDLE_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const RETIRED_DEV_HEADER=["x","user","dev","token"].join("-");
const ResourceIdSchema = z.uuid();
const SessionIdSchema = ResourceIdSchema;
/**
 * L1-F7: `{gapRef}` was unvalidated free text bounded only by the router's
 * parameter length. It is model-authored, so it is bounded here at the route
 * rather than in `@debateai/contract`, which is a live-mission surface. The
 * blank guard mirrors the contract's `gap_ref` (`z.string().trim().min(1)`)
 * while keeping the caller's value verbatim — the API never silently repairs.
 * A gapRef longer than the router's `maxParamLength` never reaches this
 * schema; it takes the typed 414 (L1-F6) instead.
 */
const InvestigationGapRefSchema = z.string().min(1).max(API_MAX_PARAM_LENGTH)
  .refine((value) => value.trim().length > 0);
const SECURITY_HEADERS = Object.freeze({
  "content-security-policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
});

/**
 * Fastify classifies a request body before any handler runs. Each of these
 * is a client fault with a constant envelope; none is a server failure.
 */
type TransportFaultEnvelope = Readonly<{
  statusCode: 400 | 413 | 414 | 415;
  code: "MALFORMED_REQUEST" | "PAYLOAD_TOO_LARGE" | "URI_TOO_LONG" | "UNSUPPORTED_MEDIA_TYPE";
}>;
const TRANSPORT_FAULT_ENVELOPES: ReadonlyMap<string, TransportFaultEnvelope> = new Map<string, TransportFaultEnvelope>([
  ["FST_ERR_CTP_BODY_TOO_LARGE", { statusCode: 413, code: "PAYLOAD_TOO_LARGE" }],
  ["FST_ERR_CTP_EMPTY_JSON_BODY", { statusCode: 400, code: "MALFORMED_REQUEST" }],
  ["FST_ERR_CTP_INVALID_JSON_BODY", { statusCode: 400, code: "MALFORMED_REQUEST" }],
  ["FST_ERR_CTP_INVALID_MEDIA_TYPE", { statusCode: 415, code: "UNSUPPORTED_MEDIA_TYPE" }],
  ["FST_ERR_CTP_INVALID_CONTENT_LENGTH", { statusCode: 400, code: "MALFORMED_REQUEST" }],
  ["FST_ERR_BAD_URL", { statusCode: 400, code: "MALFORMED_REQUEST" }],
  // L1-F6: the framework 414 echoed the oversized parameter back at the
  // caller. The constant envelope reflects nothing.
  ["FST_ERR_MAX_PARAM_LENGTH", { statusCode: 414, code: "URI_TOO_LONG" }]
]);

function passwordWithinRequestBound(body: Readonly<Record<string, unknown>>): boolean {
  return typeof body.password !== "string"
    || Buffer.byteLength(body.password, "utf8") <= AUTH_PASSWORD_MAX_BYTES;
}

declare module "fastify" {
  interface FastifyContextConfig {
    auth?: RouteAuthPolicy;
    staffCapability?: StaffCapability;
    origin?: RouteOriginPolicy;
    session?: RouteSessionPolicy;
  }

  interface FastifyRequest {
    session: Session;
    authenticatedSession?: AuthenticatedSession;
    staffAuthentication?: StaffAuthentication;
    cookieRefresh?: Readonly<{ sessionToken: string; csrfToken: string | null }>;
  }

  // V4 start step, Task 56: one pass of the carry-on ("Let the AIs carry on to the report"), decorated by buildApi; main.ts runs it
  // every whole minute while this release is current. Without ApiOptions.carryOn it answers zeros.
  interface FastifyInstance {
    carryOnTick(): Promise<CarryOnTick>;
    /**
     * One pass over the kept questions whose reading stopped before its end (./start-step/resume.ts): how many it took up. Decorated by
     * buildApi; main.ts runs it every whole minute while this release is current. Without ApiOptions.activeAccountOf, startGates or
     * startPassesOneAtATime it takes up none.
     */
    startResumeTick(): Promise<number>;
    /** The report by email: the owner's current finished report, as the PDF route reads it (./report-mail.ts). */
    readReportForMail(ownerRef: string, runId: string): Promise<ReportForMail | null>;
  }
}

export interface AskApplication {
  withContentLease<T>(runId: string, use: () => Promise<T>): Promise<T>;
  /**
   * V4 start step, Task 35: `startHandOver` is the route's hand-over of the paths and the check verified at Start (Task 36),
   * bound to the plan and settings version they were signed for; absent, the ask is today's (or RUN_BUILT on a v2 version).
   */
  /**
   * `admitted`: what the route's admission read of a dig that the ask does not carry, its level (the expected figure's climb, as the room
   * read counts it); absent for a new question, and for a dig whose level could not be read (then counted as a dig of the first debate).
   * `onPage`, beside `rootResult` only: the dig goes on a public page or on a private copy of one, however the ask names its parent.
   * `openPoint`, beside it too: the open point of the answer the dig was started from.
   */
  submit(ask: AskRequest, session: Session, principal: AskPrincipal, startHandOver?: AskStartHandOver,
    admitted?: Readonly<{ digLevel?: number; runId?: string; rootResult?: true; onPage?: true; openPoint?: DugOpenPoint; languageBill?: CheckBill }>): Promise<AskAccepted>;
  readAnswer(answerId: string, session: Session, version: number | undefined, ownership: RunOwnershipAccess): Promise<Answer | null>;
  readRunAnswer(runId: string, session: Session, ownership: RunOwnershipAccess): Promise<Answer | null>;
  /** Decision 12: what the AIs found on a debate set aside; asked only after that debate's owner-gated read. */
  readRunFound?(runId: string): Promise<readonly RunFoundPage[]>;
  /** `withOneCompany: false`: a caller that only asks whether the run is the reader's reads no one-company fact (a list's row check). */
  readRun(runId: string, session: Session, ownership: RunOwnershipAccess, read?: Readonly<{ withOneCompany?: false }>): Promise<RunProjection | null>;
  readAnswerIndex(session: Session, limit: number, offset: number, ownership: RunOwnershipAccess): Promise<AnswerIndex>;
  readSynthesisChecks?(answerId: string, session: Session, ownership: RunOwnershipAccess): Promise<readonly {
    answer_version: number; verdict: SynthesisVerdict; categories: readonly SynthesisCheckCategory[]; checked_at: string
  }[]>;
  /** The data export alone: which stored versions of the debate's answer its author's archive may hold (`ServeRepository.readExportableVersions`). */
  readExportableVersions?(runId: string, ownership: RunOwnershipAccess): Promise<ReadonlySet<string>>;
  readInspection(answerId: string, session: Session, version: number | undefined, ownership: RunOwnershipAccess): Promise<Inspection | null>;
  readLedgerDigest(answerId: string, session: Session, ownership: RunOwnershipAccess): Promise<ExecutionLedgerDigest | null>;
  readNode(answerId: string, nodeId: string, session: Session, ownership: RunOwnershipAccess): Promise<Node | null>;
  recordInvestigation(answerId: string, gapRef: string, userInput: string | null, session: Session, ownership: RunOwnershipAccess): Promise<InvestigationAccepted | null>;
  unlinkMemoryLink(answerId: string, session: Session, ownership: RunOwnershipAccess): Promise<{ readonly memory_link_id: string; readonly state: "UNLINKED" } | null>;
  readDeployment(session: Session): Promise<Deployment>;
  events(runId: string, session: Session, ownership: RunOwnershipAccess, signal?: AbortSignal): AsyncIterable<unknown>;
  /**
   * Live run events (2026-10-11): one cheap owner-gated read whose mark moves with any new event of
   * the run, and whether all its work is finished; null when the run is not the caller's. With it the
   * events route follows the run on one open stream; without it the route answers the snapshot alone.
   */
  eventMark?(runId: string, session: Session, ownership: RunOwnershipAccess, signal?: AbortSignal): Promise<RunEventMark | null>;
  /**
   * Side-by-side uploads spec 2026-10-21 §4 (plan C task C9): the newest run of a re-admitted debate
   * (`core.resolve_run_ref`), or the id itself when it was never superseded. Every run-id route follows it,
   * so an old link or an open page names the run that actually runs. A step-up grant does NOT (controller
   * ruling (h) on the C9 review): it stays bound to the id the page sent, which the debate page takes from
   * the run projection's own run_ref. Absent: ids pass through unchanged.
   */
  resolveRunRef?(runId: string): Promise<string>;
  /**
   * Side-by-side uploads spec 2026-10-21 §5, §6 (plan C task C14): the release a run was admitted by
   * (`core.run.release_key`), or null when no such run exists. Read only after an owner-gated debate read of that run
   * failed its contract parse, to tell a newer release's data (409 MADE_BY_NEWER_RELEASE) from this release's own bug
   * (a loud 500). Absent: every such failure stays a 500.
   */
  readRunReleaseKey?(runId: string): Promise<string | null>;
  /** Whether the run's own receipt says only AIs from one company take part (its `one_company` member). Absent: never. */
  readRunOneCompany?(runId: string): Promise<boolean>;
  /** The same fact as the run's page shows it (`readOneCompanyShown`, the owner's rule for later digs). Absent: never. */
  readRunOneCompanyShown?(runId: string): Promise<boolean>;
  /** The same for an answer: the release of the run that answered it (`serve.answer.run_id`), or null. */
  readAnswerReleaseKey?(answerId: string): Promise<string | null>;
  /**
   * V4 start step, Task 56: a debate's ask as it was stored (`RunRepository.readStoredAsk`, under its own content lease), null when
   * no such run. Read only by the carry-on, for the settings each of its digs is asked with. Absent: nothing carries on.
   */
  readStoredAsk?(runId: string): Promise<StoredAsk | null>;
  /**
   * V4 start step, Task 57c (the owner's 5 Nov answer Q20 A): whether a FAILED debate used any of the person's quota (0165), read only
   * after that debate's owner-gated read; null when it cannot be said (a legacy asker's debate). Absent: the run read says nothing of it.
   */
  readRunQuotaUsed?(runId: string, ownership: RunOwnershipAccess): Promise<RunQuotaUsed | null>;
  /** How many AI calls the reader's own debate made, and what for (counts only); null for another's. Absent: the route answers not found. */
  readRunCalls?(runId: string, ownership: RunOwnershipAccess): Promise<RunCalls | null>;
  /**
   * What the reader's own list knows of a page of their runs, in one query for the whole page: each run's totals as its own page counts
   * them (none for a dig), the run it was dug from, and whether their dig on a public debate still has its page. A run not theirs is absent.
   * Absent: the list's rows carry none of it.
   */
  readOwnRunListFacts?(runIds: readonly string[], ownership: RunOwnershipAccess): Promise<ReadonlyMap<string, OwnRunListFacts>>;
}

/** Side-by-side C9: a parsed run id followed to its newest run; the id itself when the application cannot resolve. */
async function resolvedRunId(options: Pick<ApiOptions, "application">, id: string): Promise<string> {
  return options.application.resolveRunRef === undefined ? id : options.application.resolveRunRef(id);
}


/**
 * Who a new run is for. V4 start step, Task 56: a server principal's `carryOn` makes the run a carry-on dig of that debate's path,
 * passed unchanged to both `startRun` call sites (0163 provisions its key from the debate's own binding, no live session needed);
 * only the carry-on ports built in buildApi set it, never a route.
 */
export type AskPrincipal =
  | Readonly<{
      readonly kind: "server"; readonly userId: string; readonly ownerRef: string;
      readonly carryOn?: Readonly<{ parentRunId: string; pathId: string }>;
    }>
  | Readonly<{ readonly kind: "legacy"; readonly legacyAskerId: string }>;

export interface EmailChangeApplication {
  settings(session: EmailChangeSession): Promise<EmailSettings | null>;
  request(
    session: EmailChangeSession,
    input: Readonly<{ newEmail: string; grantToken: string }>,
    source: AuthSourceContext
  ): Promise<EmailChangePending>;
  resend(session: EmailChangeSession, source: AuthSourceContext): Promise<EmailChangePending>;
  cancel(session: EmailChangeSession, source: AuthSourceContext): Promise<void>;
  confirm(token: string, source: AuthSourceContext): Promise<void>;
  cancelByLink(token: string, source: AuthSourceContext): Promise<void>;
}

const EMAIL_CHANGE_STATUS: Readonly<Record<EmailChangeErrorCode, number>> = Object.freeze({
  EMAIL_INVALID: 422,
  EMAIL_UNCHANGED: 422,
  STEP_UP_REQUIRED: 403,
  RESEND_COOLDOWN: 429,
  SEND_LIMIT: 429,
  NO_PENDING_CHANGE: 404,
  LINK_INVALID: 404,
  LINK_EXPIRED: 410,
  ADDRESS_UNAVAILABLE: 409
});

/** Decision 13: what the public routes need (composed in main.ts on the API's own pool, which carries the content cipher). */
export type PublicTreeOptions = Readonly<{
  pool: Pool;
  tree: PostgresPublicTreeRepository;
  contributions: PostgresPublicDebateRepository;
  /** Whether the author's own page stands still, holding a private dig of theirs. Always given: left out, it would send a dig from that page to the public one. */
  ownPage: Pick<PostgresOwnPageReader, "standsSince" | "holdsPrivateDig">;
  /** With `sayUnavailable`, a debate that cannot be read for the moment throws instead of answering null. */
  readPublicDebate: (publicationRef: string, read?: Readonly<{ sayUnavailable?: true }>) => Promise<PublicDebate | null>;
  /** The same page as a dig's material is built from it, with what the dig writes the whole answer again from (./publications.ts). */
  readPublicPageForDig: (publicationRef: string, read?: Readonly<{ sayUnavailable?: true }>) => Promise<PublicPageForDig | null>;
  /** What the page shows now, by reference; null when it is not on show. Absent: no earlier read of a page ever stands in for a later one. */
  readPageMark?: (publicationRef: string) => Promise<PublicPageMark | null>;
  /**
   * V4 start step, Task 56h: a run of the presser's own, made only to carry their report of a public debate nothing else can carry (its author left, nobody's
   * dig is here); its id, or null when none can be made. Absent: such a press answers PUBLIC_DEBATE_NO_CARRIER, as before.
   */
  ownReportCarrier?: (presser: Readonly<{ ownerRef: string; userId: string; sessionId: string; free: boolean }>, publicationRef: string) => Promise<string | null>;
  /**
   * Late, not lost (0242): the person's own reports on this page still late (`PostgresLateWorkOwnerRepository.readOwnPublicReports`), on the
   * request login inside their own request. Absent: none is ever read as late.
   */
  readOwnLateReports?: (ownerRef: string, publicationRef: string) => Promise<readonly Readonly<{ report_version: number; state: "RETRYING" | "GIVEN_UP" }>[]>;
}>;

/**
 * V4 start step, Task 56b (item public-f25; owner answer Q20 B: "Only a debate's very first report uses the kept reserve: if a visitor
 * wrote the first report, the owner's own report waits for the next month"). The person's own closings of one debate, codes and counts
 * only (no content opened): `privateClosings`, the versions of the investigation it is in that did not fail (a written one, or the newest
 * still being written; one that FAILED, or was reopened before it was written, wrote nothing); `ownPublicReports` and `publicReports`,
 * Task 53a's counts of its public report versions that did not fail, the person's and every writer's (the person's own included).
 */
export type OwnClosings = Readonly<{ privateClosings: number; ownPublicReports: number; publicReports: number }>;

/** The person's next press would be the debate's first report: none written or being written, theirs or a visitor's (answer Q20). */
export function ownFirstClosingLeft(own: OwnClosings): boolean {
  return own.privateClosings === 0 && own.publicReports === 0;
}

/** The person's own reports of this debate, never a visitor's (Task 56's carry-on counts them). */
export function ownClosingsCount(own: OwnClosings): number {
  return own.privateClosings + own.ownPublicReports;
}

/**
 * Task 56b: the person's own closings of a debate, from 0136's reports read (a debate in no investigation has none) and, for a public
 * debate (`publicationRef`: the publication it is the root of), Task 53a's counts. Null without the counts port: the routes then answer
 * as they did before Task 56b.
 */
export async function ownClosingsOf(input: Readonly<{ ownerRef: string; runId: string; publicationRef: string | null }>,
  ports: Readonly<{ reports: InvestigationReportPorts["reports"]; ownClosings: OwnClosingsStore | undefined }>): Promise<OwnClosings | null> {
  if (ports.ownClosings === undefined) return null;
  const read = await ports.reports.read(input.ownerRef, input.runId);
  const closings = read?.investigation.closings ?? [];
  const outcomeOf = new Map((read?.reports ?? []).map((report) => [report.report_version, report.outcome] as const));
  const newest = Math.max(0, ...closings.map((closing) => closing.report_version));
  const privateClosings = closings.filter((closing) => {
    const outcome = outcomeOf.get(closing.report_version);
    // Not written yet: only the newest closing, still closed, is being written (./investigation-report.ts reads them so).
    return outcome === undefined ? closing.reopened_at === null && closing.report_version === newest : outcome !== "FAILED";
  }).length;
  const counts = input.publicationRef === null ? Object.freeze({ own: 0, all: 0 })
    : await ports.ownClosings.countPublicReports(input.ownerRef, input.publicationRef);
  return Object.freeze({ privateClosings, ownPublicReports: counts.own, publicReports: counts.all });
}

export interface ApiOptions {
  readonly questionCheck?: AskQuestionCheck;
  readonly previewProviderTestConfig?: PreviewProviderTestConfig;
  /**
   * Step 1 (owner, 2026-10-08): the identity user ids that may start debates on the private
   * preview. Read only with `previewProviderTestConfig`; absent there, nobody may.
   */
  readonly previewTeamUserIds?: readonly string[];
  /** PREVIEW_ASKS_OPEN_TO set: on the preview any signed-in account may start debates; the asks rule does not read the team list. */
  readonly previewAsksOpen?: true;
  /**
   * PREVIEW_ASKS_OPEN_TO's value, handed whenever `previewAsksOpen` is: read only by the buyer rule (previewBuyerAdmits),
   * which lets any signed-in account buy under "everyone" with real payments or "everyone-with-test-payments" on the
   * sandbox, and keeps buying to the team list otherwise. Absent, buying is the team list's on the preview.
   */
  readonly previewAsksOpenTo?: PreviewAsksOpenTo;
  /**
   * The Owner's list of approved buyers (migration 0186), read by the buyer rule only, and only for an account not on the
   * team line while asks are open to everyone with buying kept to listed accounts, with test payments or real ones
   * (previewBuyerNeedsApproval). Absent there, such an account is refused 503 PREVIEW_BUYERS_UNAVAILABLE: it fails closed.
   */
  readonly previewApprovedBuyers?: PreviewApprovedBuyers;
  readonly application: AskApplication;
  readonly registration?: RegistrationApplication;
  /** Mandatory for signup and resend; absent configuration fails closed. */
  readonly turnstile?: TurnstileVerifier;
  /**
   * Auth API hardening 2026-10-09 (server setting TURNSTILE_LOGIN_REQUIRED, default off): the
   * email + password step of POST /v1/auth/login requires a single-use Turnstile proof with the
   * action "login". Off until the website being served draws the sign-in widget; when on it fails
   * closed exactly like sign-up. The second step (challenge + code) is bound to the first and needs no new proof.
   */
  readonly turnstileLoginRequired?: boolean;
  /**
   * Same, for the three public recovery starts (TURNSTILE_RECOVERY_REQUIRED, default off):
   * password-reset/start ("password-reset"), mfa-recovery/start ("mfa-recovery") and
   * recovery/start ("account-recovery"). Each mails an address anyone can type, so each is a
   * bot target; the proof is checked after the per-source admission, before any mail work.
   */
  readonly turnstileRecoveryRequired?: boolean;
  /** NV-03: the UI's proof (ui-api-proof.ts); absent or null, no forwarded client address is honoured. */
  readonly uiApiProof?: Buffer | null;
  readonly recovery?: RecoveryApplication;
  readonly passwordReset?: PasswordResetApplication;
  readonly backupEmail?: BackupEmailApplication;
  readonly mfaRecovery?: MfaRecoveryApplication;
  /** The person's side of the Owner's permit for a locked-out account (0188); absent, its five routes are not registered. */
  readonly recoveryPermit?: RecoveryPermitApplication;
  readonly mfa?: MfaApplication;
  readonly sessions?: SessionApplication;
  readonly consumerWebAuthn?: ConsumerWebAuthnApplication;
  readonly consumerSecurity?:ConsumerSecurityApplication;
  readonly socialAuth?:SocialAuthApplication;
  readonly socialStepUp?:SocialStepUpApplication;
  readonly consumerRecovery?:ConsumerRecoveryApplication;
  readonly onboardingEvidence?:OnboardingEvidenceApplication;
  readonly staffAccess?: StaffAccessApplication;
  readonly staffPolicyVersion?: 1 | 2;
  readonly staff?: StaffHttpApplication;
  readonly publications?: PublicationApplication;
  readonly publicationReviews?: Readonly<{
    repository: PublicationReviewRepository;
    readOwnedAnswer(input: Readonly<{ runId: string; authenticated: AuthenticatedSession }>): Promise<Answer | null>;
    readVerdictOfRecord(input: Readonly<{ runId: string; authenticated: AuthenticatedSession; answer: Answer }>): Promise<VerdictOfRecord>;
  }>;
  /**
   * hate-speech S02 (SPEC-v2 R1, D-S02-22): the pre-publish content check,
   * composed in main.ts. Absent, every publish answers 503
   * PUBLICATION_CHECK_UNAVAILABLE — a composition that forgets the check
   * publishes nothing (fail closed), never everything.
   */
  readonly publicationContentCheck?: PublicationContentCheck;
  readonly synthesisPublishGate?: SynthesisPublishGate;
  /**
   * Migration 0237 (./publish-wait.ts): a Publish whose check could not run is kept as a wait and published by the sweep when its checks
   * pass (202 WAITING_FOR_CHECKS), a second press while it waits starts nothing, and the visibility read tells the owner where it stands.
   * Absent, a check that could not run answers 503 PUBLICATION_CHECK_UNAVAILABLE as before, and POST /v1/runs/{id}/publish-wait/cancel 404.
   */
  readonly publishWaits?: PublishWaits;
  /**
   * Migration 0296 (./publish-request.ts): every press of Make public is kept as a request the site finishes by itself, and answered at once.
   * `publishWaits` beside it goes on telling and stopping the waits opened before. Absent, a press runs its checks inside its own request.
   */
  readonly publishRequests?: PublishRequests;
  /** Migration 0301: the version of a refused debate that can go public. Absent: none is prepared, and its two routes answer 404. */
  readonly cleanedVersions?: CleanedVersions;
  /**
   * Migration 0250: the one check on a person's own dig of a public debate: its rounds, its proposal and the person's version for a re-check.
   * `pool`: the request pool (the person's own request reaches only their own dig). `recheckShare`: what one re-check is expected to take
   * of the person's month, from what that dig's checks took. Absent: GET and POST /v1/runs/{id}/dig-check answer 404.
   */
  readonly digCheck?: Readonly<{ pool: Pool; recheckShare?: (ownerRef: string, runId: string, checkedRounds: number) => Promise<Readonly<{ check: number; withRewrite: number; oneCall: number }> | null> }>;
  readonly synthesisAnswerAccess?: SynthesisAnswerAccess;
  /**
   * Verdict story (spec 2026-09-26 §10). Optional like `publications`: the
   * many test compositions of AskApplication do not supply it, and the route
   * answers its closed 404 when it is absent.
   */
  readonly stories?: AnswerStoryApplication;
  /** The clock the story route measures its waiting window with; tests pin it. */
  readonly storyClock?: () => Date;
  /**
   * Engine money rule, Task M5 (spec 2026-09-26 §14.4.5): the owner's read of
   * the disclosure record. Optional like `stories`; the route answers its
   * closed 404 when it is absent, and the story route then knows no floor.
   */
  readonly disclosures?: AnswerDisclosureApplication;
  /**
   * Debate shape P2c (spec 2026-10-12 §3.3 step 8): the owner's read of the debate's map
   * view. Optional like `disclosures`; without it the route answers its closed 404.
   */
  readonly mapViews?: AnswerMapViewApplication;
  /**
   * V4 account memory (owner rulings N7 and N11, migration 0131): the reading level, each debate's last visit and each
   * dig's link, kept in the account. Its six routes are always mounted; without it they answer 503
   * ACCOUNT_MEMORY_UNAVAILABLE, and the V4 pages fall back to what they do without memory. The asks route writes each
   * dig's own row through it as the dig starts (0171, the security review's F2: a dig is never published).
   */
  readonly accountMemory?: AccountMemoryStore;
  /**
   * Plan 2026-10-30 dig-model revision W3-2 (0134): each debate's dig level and its month pause, on the API's own pool
   * (`PostgresDigModelRepository`). Absent: an ask's `parent` is not read (as before W3-2: the page's after-start dig
   * link is the only one) and no run read carries `month_pause`.
   */
  readonly digModel?: Pick<DigAdmissionPorts, "readDigLevel" | "readDigRootHasEndGame"> & MonthPausePort;
  /** W3-2 (0133, 0134): at start, a dig joins its parent's investigation (`PostgresInvestigationRepository.join`). */
  readonly investigations?: DigJoinPort;
  /** W3-7 (0135): once a dig joined, what it was made of is kept for its path rewrite (`PostgresDigPicksRepository`). */
  readonly digPicks?: DigPicksPort;
  /** Decision 13: digs and reports on a public debate, by anyone with credit (./public-tree.ts); absent: only the first snapshot is readable. */
  readonly publicTree?: PublicTreeOptions;
  /** Whether a dig may be made of several linked cards of a public debate. Absent: the site's one switch (LINKED_PUBLIC_CARDS_OFFERED). */
  readonly linkedPublicCards?: boolean;
  /**
   * A person's private copy of a public debate (0256, ./private-copy.ts): its switch, the person's doors and the reader of whether a run is
   * a dig on a copy. Absent or switched off: a dig asked to be kept private is refused (KEEP_PRIVATE_NOT_OFFERED), nothing of the copy is
   * read, and Start is exactly as before.
   */
  readonly privateCopy?: PrivateCopyPorts;
  readonly publicFlags?: PublicFlagPorts;
  /** Upvotes on public debates (0194): the vote store, on the request pool under the caller's session. Absent: the two writes answer 404 and the own-votes read answers an empty list. */
  readonly publicVotes?: PublicVotePorts;
  /** 0157 (D1): the signed-in person's own statements of reasons, their facts opened under each debate's key. */
  readonly moderationStatements?: ModerationStatementPorts;
  /** Decision 5 of 31 Oct (0138): a debate's place, time and purpose lines, sealed under its run key at the ask. */
  readonly purposeLines?: PurposeLinesPort;
  /** Decision 29: dynamic step 2's small call. Absent: every page gets the generic purpose options. */
  readonly askClarify?: AskClarifyPort;
  /** The dig brief's small call (./dig-brief.ts). Absent: every brief is NONE, and the page offers the point's own words. */
  readonly digBrief?: DigBriefPort;
  /** W3-7: a parent's stored dig suggestion, to tell an AI suggestion from the person's edit (W4-3's store; absent: none). */
  readonly digSuggestionText?: DigSuggestionTextReader;
  /** W3-2: whether a person's month has room again after a month pause (the ask room's `monthHasRoom`). */
  readonly monthRoom?: MonthRoomReader;
  /**
   * A finished debate's or dig's share of its owner's month, in basis points (./billing/usage.ts runQuotaShareBasisPoints), or null when it
   * is not their subscription run or took nothing. Absent: no run read carries a share.
   */
  readonly runQuotaShare?: (ownerRef: string, runId: string) => Promise<number | null>;
  /**
   * What a debate or dig was expected to take of its owner's month, as they were shown it before Start (0243: the basis and the month's
   * typical, low and high shares), or null for anyone else's, a debate shown nothing and one asked before the figure was stored. Absent:
   * no run read carries it.
   */
  readonly runQuotaExpected?: (ownerRef: string, runId: string) => Promise<RunQuotaExpected | null>;
  /**
   * A debate's or dig's own work as a share of its owner's month, in basis points (./billing/usage.ts runOwnWorkShareOf: its debate, its
   * story and what follows a dig on it, never a report): the scope `runQuotaExpected` predicts, read for the same person as the share.
   */
  readonly runQuotaOwnWork?: (ownerRef: string, runId: string) => Promise<number | null>;
  /**
   * UX review finding 24 (design C at the foot of every page): when the owner's running debate is usually ready, an ISO time (its first AI
   * call plus the high minutes of its kind's measured figure: 0274's read, 0270's figure), or null when it cannot be said (no call yet, too
   * few of its kind finished, not the person's). Absent: no run read carries it.
   */
  readonly runReadyBy?: (ownerRef: string, runId: string) => Promise<string | null>;
  /** R22 W3-8: after Continue, the paused debate's work item is handed to its runner again (./month-pause.ts). */
  readonly continuedRunWake?: ContinuedRunWake;
  /** Decision 12 (./month-pause.ts): where Continue hands a debate of another release; absent: Continue resumes it where it is. */
  readonly runHandover?: RunHandoverPort;
  /**
   * V4 start step, Task 57f (./run-continue.ts): Continue on the person's own FAILED debate (0165's read and re-open, and the room for the
   * rest), and the FAILED read's `continuable`. Absent: Continue is the month wall's alone, and no read says `continuable`.
   */
  readonly failedRunContinue?: FailedRunContinueOptions;
  /** Migration 0293: the person's Cancel of a debate or a dig that waits (`RunWaitRepository.cancel`). Absent: the route answers 404. */
  readonly waitingRunCancel?: Pick<RunWaitRepository, "cancel">;
  /**
   * Migration 0257: the person's "Email me when it has finished" tick, read and written inside their own request (identity's own
   * definers check whose connection it is). Absent: the FAILED read never says `finished_mail`, and the route answers 404.
   */
  readonly finishedMail?: Readonly<{
    read(ownerRef: string, runId: string): Promise<boolean>;
    wish(input: Readonly<{ ownerRef: string; runId: string; mailLocale: string; on: boolean }>): Promise<"ON" | "OFF" | "NOT_FAILED" | "NOT_OWNED">;
    /** Migration 0300: the same tick on a debate or dig that waits for AIs. Absent: only a failed one takes it. */
    wishWaiting?(input: Readonly<{ ownerRef: string; runId: string; mailLocale: string; on: boolean }>): Promise<"ON" | "OFF" | "NOT_WAITING" | "NOT_OWNED">;
  }>;
  /**
   * R22 W5-1: the final report over an investigation (./investigation-report.ts): 0136's reports read, 0133's open, close
   * and reopen, the ownership check and the opener of what the runner sealed under the ROOT's run key. Absent: the three
   * routes answer the closed 404, as Continue does without `digModel`.
   */
  readonly investigationReports?: InvestigationReportPorts;
  /** The report by email (0198): where a ticked press keeps its wish. Absent: a tick is accepted and nothing is kept or mailed. */
  readonly reportMailWishes?: Pick<PostgresReportMailWishRepository, "wish">;
  /** W4-4: "Add to researched" (./web-researched.ts): 0132's writer and 0133's clock. Absent: the route answers the closed 404. */
  readonly webResearched?: Readonly<{
    record(ownerRef: string, runId: string, pageId: string): Promise<"RECORDED" | "ALREADY" | "NOT_OWNED" | "NOT_OTHER_PAGE">;
    markActivity(ownerRef: string, runId: string): Promise<void>;
    /** Whether the debate's receipt says one company (./web-researched.ts refuses such a press with the closed 404). Absent: never. */
    readOneCompany?(runId: string): Promise<boolean>;
  }>;
  readonly accountErasure?: AccountErasureApplication;
  /** A person's Delete, kept and finished by the site (0295, ./debate-deletion.ts). Absent: `accountErasure`'s Delete, all at once or not at all. */
  readonly debateDeletion?: DebateDeletionApplication;
  readonly dataExport?: DataExportApplication;
  /** Paid plans L4: re-acceptance of the Terms and the Privacy Policy; the routes answer 503 without it. */
  readonly legal?: LegalAcceptanceApplication;
  /** Turn 14 — change email; the routes answer a closed 503 when it is absent. */
  readonly emailChange?: EmailChangeApplication;
  readonly accountProfile?: Pick<AccountProfileService,"phoneProfile"|"revealPhoneProfile"|"updatePhoneProfile">;
  readonly recoveryEmail?: Pick<RecoveryEmailService,"recoveryEmail"|"requestRecoveryEmail"|"confirmRecoveryEmail"|"removeRecoveryEmail">;
  readonly allowedOrigin?: string;
  readonly evaluatorDevMenu?: EvaluatorDevMenuApplication;
  readonly evaluatorDevMenuRegisterVersion?: number;
  readonly evaluatorDevMenuClock?: () => Date;
  /**
   * Side-by-side spec §6 (plan C5): this process's RELEASE_KEY, sent as `x-debateai-release` on every response (JSON,
   * refusals, the house 404, the run-event stream's raw head). Always supplied by main; absent, no header is sent.
   */
  readonly releaseKey?: string;
  /**
   * Side-by-side spec §6 (plan C5): the release watcher's answers behind GET /readyz. Always supplied by main; absent
   * (test compositions), /readyz answers ready with `releaseKey` (null when that is absent too) and no reasons.
   * /readyz reads only `readiness()`; `draining()` ends every live run-event stream at its next poll (plan C6).
   */
  readonly readiness?: Pick<ReleaseWatcher, "readiness" | "draining">;
  /** B10 admission budgets; optional for test compositions, always supplied by main. */
  readonly admission?: AdmissionLimiter;
  readonly admissionClock?: () => Date;
  /**
   * Live run events (2026-10-11): the stream's poll, heartbeat and life timings and its clock.
   * Absent in production (run-event-tail.ts RUN_EVENT_TAIL_TIMING); tests shorten them.
   */
  readonly runEventTail?: Partial<RunEventTailTiming> & { readonly clock?: RunEventTailClock };
  /** The lines of open pages. Absent: both routes answer 503, a public read names no token, and the pages look slowly instead. */
  readonly liveLine?: LiveLinePorts;
  /** Budget spec §2.7 (B7a): the room read. Absent (local mode, or no band) answers FITS. */
  readonly askRoom?: AskRoomReader;
  /**
   * Paid plans (B8, ruling R-28): with billing on, the room read decides its
   * query's settings as `submit` would (the plan's tier; Free's fixed gauges).
   * Absent, the room is read for the settings as sent.
   */
  readonly askBilling?: AskBilling;
  /** Debate shape (spec 2026-10-12 §3.1): the register's optional row, for the room read's normalisation. Absent: today's. */
  readonly debateShapePolicy?: DebateShapePolicy;
  /** Length guidance (spec 2026-10-15 §3.8): the register's optional row, for the room read's normalisation and words. */
  readonly lengthGuidancePolicy?: LengthGuidancePolicy;
  /**
   * Paid plans (spec 2026-09-29 §2.5; B7a onward): the billing routes' dependencies,
   * supplied by main only when hosted with billing on; each route whose member is
   * absent answers the house 404, which is local mode and billing off alike.
   */
  readonly billing?: BillingRouteOptions;
  /**
   * P15, W7 (P2-I10): scheduling an erasure stops the owner's renewal at once; the paid plan runs until the erasure
   * commits, when the reconciler's sweep ends it. Present only when hosted with billing on; the sweep also repeats a
   * renewal stop that failed here.
   */
  readonly billingErasure?: Pick<BillingErasureHook, "stop">;
  readonly support?: SupportApplication;
  readonly networkPseudonym?: (network: string) => string;
  /**
   * Paid plans G3a: the country gate on sign-up and new debates. Composed only in hosted mode when the
   * register version in force publishes `countryPolicy`; absent, every route behaves exactly as before.
   */
  readonly countryGate?: CountryGate;
  /**
   * Italy clause approval (S01, R14-R17): the one GeoLookup the country gate also asks (main.ts composes it whenever
   * hosted, gate or not) and the line sink for the IP leg's skips. Without `lookup` the IP leg is skipped and logged on
   * every sign-up; the picked leg still decides. Absent = a composition that predates this mission (tests): the picked
   * leg still decides, the IP leg is skipped and nothing is logged.
   */
  readonly italyApproval?: Readonly<{ lookup?: GeoLookup; log: (line: string) => void }>;
  /**
   * A21 (owner decision O4): whether a VALID model scorecard is in force — the yes/no
   * GET /v1/session tells the /new page, which marks the model-strength control "not in
   * effect" when it is not. Composed from the same scorecard read admission runs under
   * (apps/api/src/main.ts, acceptance/main.ts). Absent means no.
   */
  readonly modelScorecardInForce?: boolean;
  /**
   * Side-by-side spec §13 (Task S10): what the ACTIVE settings version says to the pages, asked once per request by
   * GET /v1/asks/room (its shape and length rows, and the version the room estimates with) and GET /v1/session (whether
   * it scores its models). main.ts composes it over the activation pointer and the per-version admission cache. Absent
   * (test compositions, acceptance): both read `debateShapePolicy`, `lengthGuidancePolicy` and `modelScorecardInForce`
   * above, and the room read's class counts `previewProviderTestConfig`'s roster, as before. Present, it replaces those
   * four for both routes (addition D16, Task SA6: the class counts the view's composed configuration); the team rule
   * still tests the static configuration's presence only.
   */
  readonly admissionView?: () => Promise<AdmissionView>;
  /**
   * Side-by-side spec §13, addition D24 (owner's answer to Q-L6, 2026-10-22: providers only, not the models, listed
   * automatically): the companies the declared provider targets reach (`providerCompaniesOfTargets`, computed once at
   * boot in apps/api/src/main.ts), answered on GET /v1/public/ai-providers for the "AI providers" legal page. Absent
   * = an empty list, which the page reads as "every reviewed company".
   */
  readonly aiProviderCompanies?: readonly string[];
  // V4 start step
  /**
   * V4 start step, Task 38 (the member Task 30 composes as its `StartStepPort`): the pre-Start step's route. GET
   * /v1/asks/room says the lists run before Start (`start_step.lists` ON) only on "PREVIEW"; "NONE" or absent: OFF.
   * Task 30: the step itself (./start-step/step.ts; main.ts composes it, Task 31), behind POST /v1/asks/paths/lists, …/merge,
   * …/combine and …/fit. Absent, or on "NONE": each of the four answers none OFF.
   */
  readonly startStep?: StartStepPort;
  /**
   * V4 start step, Task 30: the key the step signs its references with (the same one main.ts gives the step), with which the
   * merge's references are verified before its stream opens. Absent: the four calls answer none OFF.
   */
  readonly startStepKey?: StartStepKey;
  /** Gives the calls before Start to the debate they were made for (./start-step/before-start.ts). Absent: none is given, and all stay counted. */
  readonly beforeStart?: BeforeStartLinks;
  /** Counts Start's question check and language check on the person's quota (./check-charge.ts). Absent: they are the site's own cost. */
  readonly checkCharges?: CheckCharges;
  /**
   * V4 start step, Task 30: the two streams' heartbeat and longest life (START_STEP_TIMING's two members, as numbers: tests shorten
   * them). Absent in production: START_STEP_TIMING's.
   */
  readonly startStepTiming?: Readonly<Partial<Record<keyof Pick<StartStepTiming, "heartbeatMs" | "streamMaxLifeMs">, number>>>;
  /**
   * V4 start step, Task 36: the chosen paths store, the ONE object main.ts also hands the AskApplication's settings (on the runtime
   * pool, whose login holds debateai_runtime: core.read_start_paths is granted to it only). The asks route itself seals nothing:
   * `submit` does, in its START_PATHS setup step; the later steps that read the marks (the carry-on, Task 56) take it from here.
   */
  readonly startPaths?: StartPathsStore;
  /**
   * V4 start step, Task 56b (item public-f25; owner answer Q20 B): Task 53a's counts of a public debate's report versions
   * (`PostgresOwnClosingsReader`, on the API's own pool: 0161 grants identity.count_public_reports to its billing role only). With it,
   * the owner's "Write my report" on their own public debate, and their press on its public page, go ahead while new starts wait for
   * the reset when the press is the debate's first report (the kept reserve), and the owner's investigation read says so
   * (`first_closing_left`). Absent: both presses and the read answer as before.
   */
  readonly ownClosings?: OwnClosingsStore;
  // V4 start step
  /**
   * V4 start step, Task 39e (saved questions spec 2026-11-04 §3.14; owner answers S3 A, S4 A): the questions not started yet, each under
   * a key of its own (./saved-questions/service.ts; main.ts composes it over 0162's store, the question-key store and the start step's
   * key), behind GET and POST /v1/account/saved-questions and PUT, GET and DELETE …/{id}, and removed after a 202 of POST /v1/asks that
   * names one. Absent: the five routes are mounted all the same and answer 503 SAVED_QUESTIONS_UNAVAILABLE; Start removes nothing.
   */
  readonly savedQuestions?: SavedQuestionService;
  /**
   * The active account behind an owner_ref (null: closed, frozen or gone), asked before the server does anything for a kept question with
   * nobody there: before `startResumeTick` opens one, and before the last step of a reading whose page has gone.
   */
  readonly activeAccountOf?: (ownerRef: string) => Promise<string | null>;
  /** What the calls `startResumeTick` makes go through (./start-step/gates.ts). Absent: it makes none. */
  readonly startGates?: StartGates;
  /**
   * The gates of the one call a person's press on somebody else's public debate makes ("Write the joined path"): apart from `startGates`,
   * so a press never waits for the server's own calls. One such call at a time in this server process; another process has its own (gates.ts
   * says what several can do to a gate together). Absent: that call is never made (none OFF).
   */
  readonly publicDigGates?: StartGates;
  /** Runs one pass of `startResumeTick` unless another server is making one (packages/db/src/one-pass.ts). Absent: it makes none. */
  readonly startPassesOneAtATime?: StartResumeDeps["oneAtATime"];
  /**
   * Settings' "Help us improve" (0235, ./improve-setting.ts): the person's own switch, on unless they turn it off, shown only
   * while the server's IMPROVE_READING_OFFERED is on. Absent: the three routes are mounted all the same and answer 503
   * IMPROVE_SETTING_UNAVAILABLE after the sign-in.
   */
  readonly improveSetting?: ImproveSettingApplication;
  // V4 start step
  /**
   * V4 start step, Task 56 ("Let the AIs carry on to the report"; owner ruling 3 Nov, evening): the carry-on marks (0159's DUE →
   * BEGUN → DONE, `PostgresStartPathsStore`; main.ts passes Task 36's one store, `startPaths` above). With it, `api.carryOnTick()`
   * digs once into each path's top suggestion of a ticked first debate, through POST /v1/asks's own steps, then presses "Write my
   * report" through POST /v1/runs/{id}/report's. Absent: the tick answers zeros.
   */
  readonly carryOn?: CarryOnPorts["marks"];
  /**
   * V4 start step, Task 56: the one room (`AskRoom`, the same object as `askRoom`), for the carry-on's unlocked look before each dig,
   * the dig's whole share of today (`digShareMicros`) and the look for a free place (`hasFreePlace`). Absent (local mode, billing
   * off): no dig is stopped for room or made to wait for a place.
   */
  readonly carryOnRoom?: Pick<AskRoom, "precheck" | "digShareMicros" | "hasFreePlace">;
  // V4 start step
  /**
   * V4 start step, Task 79c (owner answer Q33 A, 5 Nov): the first pick's words of a dig made on someone else's public page, for its
   * card on "Your maps" ("Dig: {its pick}"): 0135's pick, opened under the dig's own run key and content lease; null when it keeps
   * none. Absent: read with 0135's reader (`PostgresDigPicksRunnerRepository`) on `publicTree`'s pool. Only asked with `publicTree`.
   */
  readonly publicDigPick?: (digRunId: string) => Promise<string | null>;
}

/**
 * Side-by-side spec §13 (Task S10) — THE ACTIVE VERSION, AS THE PAGES READ IT (`ApiOptions.admissionView`): its number
 * (the room read's question names it, so the room estimates with that version's estimator), its shape and length rows
 * in force (absent: none), and whether it scores its models (GET /v1/session's one yes/no). Addition D16 (Task SA6): on
 * the preview it carries the version's composed preview configuration, and the room read's settings class counts that
 * version's roster (`makerCount`); absent off the preview.
 */
export type AdmissionView = Readonly<{
  registerVersion: number;
  debateShapePolicy?: DebateShapePolicy;
  lengthGuidancePolicy?: LengthGuidancePolicy;
  modelScorecardInForce: boolean;
  previewProviderTestConfig?: PreviewProviderTestConfig;
}>;

/**
 * The check a route composed without `publicationContentCheck` runs: no judge,
 * no record, always UNAVAILABLE `JUDGE_NOT_CONFIGURED` (SPEC-v2 R7 last cause).
 * PLAN S02-11 placed it in publication-check/check.ts, which is outside this
 * cluster's file contract; it lives beside the one route that uses it.
 */
const UNCONFIGURED_PUBLICATION_CONTENT_CHECK: PublicationContentCheck = Object.freeze({
  check: async () => Object.freeze({ outcome: "UNAVAILABLE" as const, cause: "JUDGE_NOT_CONFIGURED" as const })
});

/**
 * hate-speech S02 (D-S02-21, SPEC-v2 §6 step 9; FIX-HS2-p1 sd-N5): in a LOCAL deployment, SIGUSR2 switches the
 * publish check's judge OFF — idempotently: it writes the switch's flag file, and a second signal leaves it off —
 * and writes one content-free line per signal. Removing the flag file switches the judge back on; the state lives
 * in the file, so it survives an API restart. Off means every publish answers 503 — the switch can make publishing
 * refuse, never skip the check. main.ts installs it only when the deployment is not hosted; the boot script itself
 * registers no process signal (tests/architecture/t1-argon2-worker-contract.test.ts:495, :706-707).
 */
export function installPublicationJudgeSwitchSignal(
  target: Readonly<{ on(event: "SIGUSR2", listener: () => void): unknown }>,
  judgeSwitch: Readonly<{ switchOff(): boolean }>,
  log: (line: string) => void = (line) => { console.error(line); }
): void {
  // FIX-HS2-p2 api-N2: a listener that throws would take the API down; the failure is logged as a content-free code.
  target.on("SIGUSR2", () => {
    let line: string;
    try {
      line = JSON.stringify({ event: "api.publication_check.switch", configured: judgeSwitch.switchOff() });
    } catch {
      line = JSON.stringify({ event: "api.publication_check.switch", error: "PUBLICATION_JUDGE_SWITCH_FAILED" });
    }
    try { log(line); } catch { /* a failing log sink must not end the process either */ }
  });
}

export interface EvaluatorDevMenuApplication {
  readView(registerVersion: number): Promise<EvaluatorDevMenuView>;
  selectConsumerModel(input: {
    readonly modelId: string;
    readonly selectedBy: string;
    readonly orderRef: string;
    readonly selectedAt: Date;
  }): Promise<EvaluatorConsumerSelectionResult>;
}

/**
 * Marks a domain error that was observed while evaluating whether an ask may
 * be admitted. Typed errors from deployment reads or persistence deliberately
 * do not receive this marker and therefore remain internal failures.
 */
/**
 * RULING R1 (V-28, review round 2) — THE DAY-SPENT REFUSAL IS A RETRY.
 *
 * Every ask refusal answers 422 ("this request is wrong") except this one, which
 * is not wrong: it is well formed, it would have been admitted an hour earlier,
 * and it will be admitted again after midnight. 429 with `Retry-After` says "not
 * now, and here is when" — the next UTC midnight, the instant the daily envelope
 * resets — so a caller waits the right amount of time instead of hammering the
 * surface or giving up on a debate it could still have.
 */
export function askRefusalStatus(code: string): 400 | 401 | 403 | 409 | 422 | 429 {
  if (code === ASK_SIGN_IN_REQUIRED) return 401;
  // Step 1: the same 403 the route answers when it refuses a person outside the preview's team.
  if (code === PREVIEW_TEAM_ONLY) return 403;
  // Question language (spec 2026-10-13): a stale, forged or mismatched choice; the page checks the question again.
  if (QUESTION_LANGUAGE_CHOICE_REFUSALS.has(code)) return 409;
  // Side-by-side spec §13 (Task S12): the settings changed under the page; it reads the room again and says so.
  if (code === ASK_SETTINGS_CHANGED) return 409;
  // Only one company's AIs can be reached: the page shows the notice and asks again with the person's sign.
  if (code === ASK_ONE_COMPANY_NOTICE_REQUIRED) return 409;
  // V4 start step, Task 36: paths that do not verify or do not fit How wide are a wrong request (400); paths of another reading or
  // plan (STALE), or more than a moved version allows (NARROWED, Task 35b), are 409, so the page reads again or asks to combine.
  // EXPIRED keeps its 409 but is never answered now: references have no lifetime (Task 26b).
  if (START_PATHS_REFUSAL_STATUS.has(code)) return START_PATHS_REFUSAL_STATUS.get(code)!;
  return code === "DAILY_COST_ENVELOPE_REACHED" ? 429 : 422;
}

/** V4 start step, Task 36: the status of each refusal of the chosen paths, at Start (the route) or in `submit` (`startOfAsk`). */
const START_PATHS_REFUSAL_STATUS: ReadonlyMap<string, 400 | 409> = new Map<string, 400 | 409>([
  [START_PATHS_INVALID, 400], [START_PATHS_TOO_MANY, 400], [START_PATHS_STALE, 409], [START_PATHS_NARROWED, 409], [START_PATHS_EXPIRED, 409]
]);

/**
 * Side-by-side spec §13 (Task S12) — "PLEASE CHOOSE AGAIN": the ask names the settings version the /new page's room read
 * answered from, the active version has moved since, and it no longer offers one of the person's choices
 * (`askSettingsChangedUnderPage`). A 409 like the question-language refusals: nothing was decided, so the page reads the
 * room again and shows one plain sentence (`newDebate.settingsChanged`); the code itself is never shown.
 */
const ASK_SETTINGS_CHANGED = "ASK_SETTINGS_CHANGED";

/** Question language (spec 2026-10-13): the refusals of the person's answer to an offer (reference.ts, decider.ts). */
const QUESTION_LANGUAGE_CHOICE_REFUSALS: ReadonlySet<string> = new Set([
  "QUESTION_LANGUAGE_CHECK_INVALID", "QUESTION_LANGUAGE_CHECK_EXPIRED", "QUESTION_LANGUAGE_CHOICE_MISMATCH"
]);

/**
 * I6 (re-review) — WHAT THE CALLER IS TOLD.
 *
 * The daily refusal's message carries the deployment's ceiling and its spend so
 * far, because that is what an operator needs to see. It is NOT what a caller
 * needs: it is a commercial figure, and a capacity oracle for anyone who wants
 * to exhaust the day — ask once, read the ceiling, ask again and watch the
 * number climb. Same class as the support status-page leak DL1-F4.
 *
 * So the public body is the CODE alone for the refusals in the set below
 * (ASK_REFUSALS_WITH_OPERATOR_FIGURES), whose messages carry operator-only
 * figures. Every other ask refusal keeps its message, because those describe
 * the ASK the caller sent and withholding them would only make a lawful refusal
 * unactionable. The figures stay on the error, and the boundary logs them for
 * the operator.
 */
export function askRefusalPublicMessage(code: string, message: string): string {
  return ASK_REFUSALS_WITH_OPERATOR_FIGURES.has(code) ? code : message;
}

/**
 * The refusals whose message carries the OPERATOR's figures (I6): the day's ceiling and spend, and — debate shape,
 * spec 2026-10-12 — the attempt ceiling's own terms that the receipt readers name when a receipt does not add up
 * (the serve reserve, the serve leg's attempts, a size against the panel). They describe the engine's receipt, not
 * the ask the caller sent, so the caller is told the code and the operator's log keeps the message. Engine redesign R1d
 * (Task 6 review 2): the engine row in force without the length row names engine words (owner rule: no internals in
 * user-facing text), so it is told by its code too, and so is an ask with no engine row in force (ENGINE_ROW_REQUIRED).
 */
const ASK_REFUSALS_WITH_OPERATOR_FIGURES: ReadonlySet<string> = new Set([
  "DAILY_COST_ENVELOPE_REACHED",
  "RUN_COST_ENVELOPE_UNRESOLVED",
  "STRUCTURAL_CEILING_SHAPE_INVALID",
  "STRUCTURAL_CEILING_ENGINE_INVALID",
  "ENGINE_REQUIRES_LENGTH_POLICY",
  "ENGINE_ROW_REQUIRED",
  ASK_MODEL_ASSIGNMENT_INVALID
]);

/**
 * The HTTP-date for the next UTC midnight, or `null` when retrying cannot help. A refusal that
 * names its own retry instant uses that one, whatever its status: the preview gate's day ends at
 * Bucharest midnight, and a preview gate that cannot be used right now asks for about a minute.
 */
export function askRefusalRetryAfter(code: string, now: Date, retryAt?: Date): string | null {
  if (retryAt !== undefined && Number.isFinite(retryAt.getTime()) && retryAt.getTime() > now.getTime()) return retryAt.toUTCString();
  if (askRefusalStatus(code) !== 429) return null;
  const midnight = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1
  ));
  return midnight.toUTCString();
}

/**
 * Connection budget (2026-10-10): the one envelope for a busy database, and how
 * long a well-behaved client waits before trying again. The site's own pages
 * treat any 503 as "try again in a moment" (apps/ui/lib/v3/requestFailure.ts).
 */
const SERVICE_BUSY_CODE = "SERVICE_BUSY";
const SERVICE_BUSY_RETRY_AFTER_SECONDS = "2";

/** A public debate for the pages that show it: "UNAVAILABLE" when it only cannot be read for the moment, null when it is not there to be read. */
async function readPublicDebateNow(publications: Pick<PublicationApplication, "readPublicDebate">, publicationRef: string): Promise<PublicDebate | "UNAVAILABLE" | null> {
  try {
    return await publications.readPublicDebate(publicationRef, { sayUnavailable: true });
  } catch (error) {
    if (error instanceof PublicDebateUnavailableError) return "UNAVAILABLE";
    throw error;
  }
}

/** The API's one retryable "busy" answer. It names neither the cause nor the debate, so it says nothing of whether there is one. */
function publicDebateUnavailable(reply: FastifyReply): FastifyReply {
  return reply.status(503).header("Cache-Control", "no-store").header("retry-after", SERVICE_BUSY_RETRY_AFTER_SECONDS)
    .send({ error: SERVICE_BUSY_CODE, message: SERVICE_BUSY_CODE });
}

export class AskRefusal extends Error {
  readonly code: string;
  /** The refusal's own reset instant, when it names one (the preview's Bucharest day). */
  readonly retryAt?: Date;

  constructor(refusal: TypedDomainError) {
    super(refusal.message);
    this.name = "AskRefusal";
    this.code = refusal.code;
    const retryAt = (refusal as TypedDomainError & Readonly<{ retryAt?: unknown }>).retryAt;
    if (retryAt instanceof Date) this.retryAt = retryAt;
  }
}

/**
 * Budget spec §2.7 (B6b) — ASK_ALREADY_WAITING: the one ask refusal whose body
 * names something, the person's own waiting run and its expected start, and
 * (final review Part 1b, Important 1) whether that start waits on the person's
 * own running debates rather than a reset.
 */
export class AskAlreadyWaitingRefusal extends AskRefusal {
  readonly runRef: string;
  readonly waitsUntil: Date;
  readonly waitsFor: WaitsFor | null;

  constructor(refusal: AskAlreadyWaitingError) {
    super(refusal);
    this.name = "AskAlreadyWaitingRefusal";
    this.runRef = refusal.runRef;
    this.waitsUntil = refusal.waitsUntil;
    this.waitsFor = refusal.waitsFor;
  }
}

/** Side-by-side C14: the 409 MADE_BY_NEWER_RELEASE refusal of a debate read (made-by-newer-release.ts). */
export { MadeByNewerReleaseError };

/**
 * Side-by-side C14: one debate read whose contract parse failed (a `ZodError`), answered as a newer release's data when
 * the debate is stamped by a NEWER release (`madeByNewerRelease`). Anything else is rethrown as it was: this release's
 * own data, or an older release's, failing this code's parse is a real bug and stays a loud 500, as does any non-parse
 * failure, an API that names no release of its own, a debate with no readable key, or a key read that itself fails.
 */
async function withNewerReleaseFallback<T>(
  read: () => Promise<T>,
  releaseKeyOf: () => Promise<string | null>,
  ownReleaseKey: string | undefined,
  debate: Readonly<{ route: string; id: string }>
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ZodError" || ownReleaseKey === undefined) throw error;
    // C14 review: a key reader that throws synchronously is a failed read like any other; it never replaces the parse
    // failure.
    const releaseKey = await Promise.resolve().then(releaseKeyOf).catch(() => null);
    if (releaseKey === null || !madeByNewerRelease(releaseKey, ownReleaseKey)) throw error;
    // C14 review: one operator line, content-free (the route, the resolved run id (C9) or the answer id, the debate's
    // release key), and the parse failure kept as the error's cause.
    console.error(JSON.stringify({ event: "api.debate.made_by_newer_release", route: debate.route, id: debate.id, releaseKey }));
    throw new MadeByNewerReleaseError(error);
  }
}

/**
 * Side-by-side C14: the `event_type` of a run event this release could not read, for the journal line — only when it
 * has the shape of an event name (lowercase words joined by `.` or `_`, at most 64 characters); anything else is null,
 * so the line stays content-free.
 */
function unreadableEventType(event: unknown): string | null {
  const eventType = typeof event === "object" && event !== null ? (event as Record<string, unknown>).event_type : undefined;
  return typeof eventType === "string" && /^[a-z][a-z0-9_.]{0,63}$/u.test(eventType) ? eventType : null;
}

class MalformedRequestError extends Error {
  /**
   * L1-F5: a ZodError message is the entire issue list — every field path,
   * every expected enum value, and each `.strict()` extra-key name. The
   * transport message is therefore the constant code, and the schema detail
   * survives only on `cause`, which never leaves the process.
   */
  constructor(error: Error) {
    super("MALFORMED_REQUEST", { cause: error });
    this.name = "MalformedRequestError";
  }
}

function parseRequest<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  try {
    return schema.parse(value);
  } catch (error) {
    if (error instanceof Error && error.name === "ZodError") {
      throw new MalformedRequestError(error);
    }
    throw error;
  }
}

function markAskRefusal(error: unknown): never {
  if (error instanceof TypedDomainError) throw new AskRefusal(error);
  throw error;
}

/**
 * The public list's `languages` (design of 11 Dec 2026): absent, the list as before (undefined); otherwise the codes
 * PublicDebateLanguagesSchema admits, comma-separated, each a language's first subtag or `und`, kept once each in their order.
 * Anything else (an empty value, a repeated parameter, a bad code, too many) is null, a malformed request.
 */
function publicListLanguages(raw: unknown): readonly string[] | undefined | null {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 64) return null;
  const codes = PublicDebateLanguagesSchema.safeParse([...new Set(raw.split(","))]);
  return codes.success ? Object.freeze(codes.data) : null;
}

function exactCookie(raw: unknown, name: string): string | null {
  if (typeof raw !== "string" || raw.length === 0 || /[\r\n\0]/.test(raw)) return null;
  const matches: string[] = [];
  for (const member of raw.split(";")) {
    const index = member.indexOf("=");
    if (index < 1) continue;
    if (member.slice(0, index).trim() === name) matches.push(member.slice(index + 1).trim());
  }
  return matches.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(matches[0]!) ? matches[0]! : null;
}

/** The submitted Turnstile proof of a JSON body; anything but a string is the empty (refused) proof. */
function turnstileTokenOf(body: unknown): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return "";
  const token = (body as Record<string, unknown>).turnstile_token;
  return typeof token === "string" ? token : "";
}

function exactOrigin(value: unknown, allowedOrigin: string | undefined): boolean {
  return typeof value === "string" && allowedOrigin !== undefined
    && !value.includes(",") && value === allowedOrigin;
}

function exactCsrfPair(header: unknown, cookie: string | null): string | null {
  if (typeof header !== "string" || cookie === null || !/^[A-Za-z0-9_-]{43}$/.test(header)) return null;
  const headerBytes = Buffer.from(header, "utf8");
  const cookieBytes = Buffer.from(cookie, "utf8");
  return headerBytes.byteLength === cookieBytes.byteLength && timingSafeEqual(headerBytes, cookieBytes)
    ? header : null;
}

function sessionCookie(value: string, maxAgeSeconds: number): string {
  // Row-level security S01 (PLAN S4.2, DECISIONS D28): the one place a request issues a session token, so every
  // statement the request makes from here on carries that session's account context.
  setRequestCredential(value);
  return `${SESSION_COOKIE_NAME}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Lax`;
}

function csrfCookie(value: string, maxAgeSeconds: number): string {
  return `${CSRF_COOKIE_NAME}=${value}; Path=/; Max-Age=${maxAgeSeconds}; Secure; SameSite=Lax`;
}

/** All verified consumer methods share this sole public bearer/cookie projection. */
function completeAuthenticatedResponse(reply:FastifyReply,result:LoginResult,extraCookies:readonly string[]=[]):FastifyReply {
  // Design note 2026-10-09 item 3: a used recovery code is never refilled, so no replacement code is returned.
  const response=AuthenticationResponseSchema.parse({status:result.status,csrf_token:result.csrfToken,session:result.session});
  reply.header("set-cookie",[sessionCookie(result.sessionToken,SESSION_IDLE_MAX_AGE_SECONDS),csrfCookie(result.csrfToken,SESSION_IDLE_MAX_AGE_SECONDS),...(exactCookie(reply.request.headers.cookie,SOCIAL_BROWSER_COOKIE)===null?[]:[`${SOCIAL_BROWSER_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`]),...extraCookies]);
  return reply.send(response);
}

/** Remember this device (0208): the device cookie, set for its whole 30 days or cleared. */
function deviceCookie(value: string | null): string {
  return value === null
    ? `${DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`
    : `${DEVICE_COOKIE_NAME}=${value}; Path=/; Max-Age=${DEVICE_COOKIE_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Strict`;
}

/**
 * After a sign-in by a password and a second step, when the person ticked "Remember this device": a new device cookie, or
 * none when the database refused (the sign-in itself stands either way; a failure here never undoes it).
 */
async function rememberedDeviceCookies(sessions: SessionApplication, request: FastifyRequest, wanted: unknown, result: LoginResult, source: AuthSourceContext): Promise<readonly string[]> {
  if (wanted !== true || sessions.rememberDevice === undefined) return [];
  try {
    const remembered = await sessions.rememberDevice({ result, replacesDeviceToken: exactCookie(request.headers.cookie, DEVICE_COOKIE_NAME) }, source);
    return remembered === null ? [] : [deviceCookie(remembered.deviceToken)];
  } catch (error) {
    request.log.error({ err: error }, "REMEMBERED_DEVICE_NOT_SAVED");
    return [];
  }
}

function expiredCookies(): readonly string[] {
  const expired = "Thu, 01 Jan 1970 00:00:00 GMT";
  return Object.freeze([
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=${expired}; HttpOnly; Secure; SameSite=Lax`,
    `${CSRF_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=${expired}; Secure; SameSite=Lax`
  ]);
}

/** The country the edge reported for this request, when it reported one (recorded, never decisive). */
function edgeCountry(headers: Readonly<Record<string, unknown>>): string | null {
  const value = headers["cf-ipcountry"];
  return typeof value === "string" && /^[A-Z]{2}$/.test(value) && value !== "XX" && value !== "T1"
    ? value : null;
}

/** Fails closed: without the consent store, no debate can be admitted and none is recorded. */
function sensitiveDataConsentUnavailable(reply: FastifyReply): FastifyReply {
  return reply.status(503).send({
    error: "SENSITIVE_DATA_CONSENT_UNAVAILABLE", message: "SENSITIVE_DATA_CONSENT_UNAVAILABLE"
  });
}

function refreshedCookies(input: Readonly<{
  sessionToken: string;
  csrfToken: string | null;
}>): readonly string[] {
  return Object.freeze([
    sessionCookie(input.sessionToken, SESSION_IDLE_MAX_AGE_SECONDS),
    ...(input.csrfToken === null ? [] : [csrfCookie(input.csrfToken, SESSION_IDLE_MAX_AGE_SECONDS)])
  ]);
}

/** Paid plans G3a: the code sign-in and support answer where the service is not offered. */
const COUNTRY_SERVICE_UNAVAILABLE = "COUNTRY_SERVICE_UNAVAILABLE";
/** Every POST that can end in a new session. Cancel links ("this wasn't me") stay open everywhere. */
const SIGN_IN_ROUTES: ReadonlySet<string> = new Set([
  "/v1/auth/login",
  "/v1/auth/login/email-code/send",
  "/v1/auth/login/email-code/complete",
  "/v1/auth/passkeys/login/options",
  "/v1/auth/passkeys/login/complete",
  "/v1/auth/social/:provider/begin",
  "/v1/auth/social/login/status",
  "/v1/auth/recovery/start",
  "/v1/auth/recovery/prove",
  "/v1/auth/recovery/enrollment/options",
  "/v1/auth/recovery/enrollment/complete",
  "/v1/auth/password-reset/start",
  "/v1/auth/password-reset/exchange",
  "/v1/auth/password-reset/complete",
  "/v1/auth/mfa-recovery/start",
  "/v1/auth/mfa-recovery/exchange",
  "/v1/auth/recovery-permit/start",
  "/v1/auth/recovery-permit/request",
  "/v1/auth/recovery-permit/finish"
]);
/**
 * The onboarding steps after sign-up and recovery: without a session already held they end in a new
 * one (an enrollment token, not a cookie, carries the caller), so they are sign-in doors too. With a
 * session held they add a factor to it and stay open.
 */
const ONBOARDING_SIGN_IN_ROUTES: ReadonlySet<string> = new Set([
  "/v1/auth/mfa/totp/begin",
  "/v1/auth/mfa/totp/verify",
  "/v1/auth/mfa/recovery-codes/generate",
  "/v1/auth/mfa/recovery-codes/confirm",
  "/v1/auth/passkeys/enrollment/options",
  "/v1/auth/passkeys/enrollment/complete"
]);

export function createProcessNetworkPseudonym(): (network: string) => string {
  const key = randomBytes(32);
  return (network) => createHmac("sha256", key).update(network, "utf8").digest("hex");
}

/**
 * V4 start step, Task 56: who a request's steps act for: its session and, signed in, its account. A route passes its request; the
 * carry-on passes the person's first-debate session and account (no live sign-in), which is all these steps read.
 */
type AskerOfRequest = Readonly<{ session: Session; authenticatedSession?: Pick<AuthenticatedSession, "ownerRef" | "userId"> }>;
/** V4 start step, Task 56: a route's answer as data, so a step the carry-on shares answers without a reply; the route sends it as is. */
type RouteAnswer = Readonly<{ status: number; body: Readonly<Record<string, unknown>>; headers?: Readonly<Record<string, string>> }>;

function sendAnswer(reply: FastifyReply, answer: RouteAnswer): FastifyReply {
  for (const [name, value] of Object.entries(answer.headers ?? {})) reply.header(name, value);
  return reply.status(answer.status).send(answer.body);
}

export function buildApi(given: ApiOptions): FastifyInstance {
  // Every read of a debate goes through these: one its person asked to delete is not there any more.
  const options: ApiOptions = given.debateDeletion === undefined ? given
    : { ...given, application: withoutLeavingDebates(given.application, given.debateDeletion) };
  const processNetworkPseudonym = createProcessNetworkPseudonym();
  // The page's framing sentences of a dig's question, read once here where digs on public debates are served; a catalogue that could not
  // be read is said in one line, by code only, and its lines are judged as typed.
  const digFraming = options.publicTree === undefined ? null
    : loadShippedDigFraming((line) => { console.error(JSON.stringify(Object.freeze({ event: line.event, code: line.code }))); });
  const previewConfig=validatePreviewProviderTestConfig(options.previewProviderTestConfig);
  /**
   * Side-by-side spec §13 (Task S10): the version the pages are answered from, asked once per request — the active one
   * when main.ts composes `admissionView`, else the static members (no version named: the room estimates as before).
   */
  const staticView: Omit<AdmissionView, "registerVersion"> = Object.freeze({
    ...(options.debateShapePolicy === undefined ? {} : { debateShapePolicy: options.debateShapePolicy }),
    ...(options.lengthGuidancePolicy === undefined ? {} : { lengthGuidancePolicy: options.lengthGuidancePolicy }),
    modelScorecardInForce: options.modelScorecardInForce === true,
    // Addition D16 (Task SA6): without the view, the room read's class counts the static (site) configuration's roster.
    ...(previewConfig === undefined ? {} : { previewProviderTestConfig: previewConfig })
  });
  const admissionView = async (): Promise<Omit<AdmissionView, "registerVersion"> & Readonly<{ registerVersion?: number }>> =>
    options.admissionView === undefined ? staticView : options.admissionView();
  /**
   * Whether the outcome question ("What should the answer give you?") may be asked now: only under settings that write the thing a person asks
   * for. Under any other the answer would be an ordinary one and nothing would tell the person so, so the question is not asked: the
   * clarifying call is then the one from before that question, whatever the page asks for. Settings that cannot be read are such settings too.
   */
  const outcomeQuestionAsked = async (): Promise<boolean> => {
    try {
      return policyWritesEndGame((await admissionView()).debateShapePolicy);
    } catch {
      return false;
    }
  };
  /**
   * Addition D24, final fix wave S13: GET /v1/public/ai-providers' one answer, parsed ONCE, here, when the API is built
   * (main.ts builds it at boot): a set the strict schema refuses (an empty name, more than 32 companies) refuses the
   * build loudly and content-free (PUBLIC_AI_PROVIDERS_INVALID), instead of a 500 on every page read.
   */
  const aiProvidersAnswer = (() => {
    try {
      return Object.freeze(PublicAiProvidersResponseSchema.parse({ companies: [...(options.aiProviderCompanies ?? [])] }));
    } catch {
      throw new TypeError("PUBLIC_AI_PROVIDERS_INVALID");
    }
  })();
  // Crisis check: compile its patterns now, not on the first question (about a second, once).
  warmCrisisCheck();
  const allowedOrigin = options.allowedOrigin === undefined
    ? undefined : new URL(options.allowedOrigin).origin;
  /**
   * The headers every answer carries: the security set, no-store, and (side-by-side spec §6, plan C5) the release that
   * wrote it — the browser compares its code part. Set by the onSend hook below and by `frameworkErrors`, whose replies
   * Fastify builds without onSend.
   */
  const setResponseHeaders = (reply: FastifyReply): void => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
    reply.header("cache-control", "no-store");
    if (options.releaseKey !== undefined) reply.header("x-debateai-release", options.releaseKey);
  };
  const api = Fastify({
    logger: false,
    trustProxy: [...TRUSTED_UI_PROXY_NETWORKS],
    exposeHeadRoutes: false,
    bodyLimit: API_BODY_LIMIT_BYTES,
    requestTimeout: API_REQUEST_TIMEOUT_MS,
    routerOptions: { maxParamLength: API_MAX_PARAM_LENGTH },
    /**
     * Router-level faults never reach `setErrorHandler`: Fastify serializes
     * them itself, and its 414 quotes the offending URL straight back at the
     * caller (L1-F6). They take the same constant typed envelopes here, and an
     * unrecognised one falls back to the constant 400 rather than a framework
     * body. Nothing here echoes any part of the request. These replies skip the onSend hooks (Fastify builds them with
     * no route context), so they set the common headers themselves (side-by-side C5 fix round 1).
     */
    frameworkErrors: (error: FastifyError, _request: FastifyRequest, reply: FastifyReply) => {
      const fault = TRANSPORT_FAULT_ENVELOPES.get(error.code)
        ?? { statusCode: 400 as const, code: "MALFORMED_REQUEST" as const };
      setResponseHeaders(reply);
      void reply.status(fault.statusCode).send({ error: fault.code, message: fault.code });
    }
  });
  /**
   * NV-03: a loopback peer names the client only with the UI's proof. This must stay the FIRST request hook: it runs
   * before every other hook, handler and request.ip read, removes the proof header, and unless the proof matched
   * deletes the forwarded headers and cf-ipcountry from the raw headers Fastify computes request.ip from. The verdict
   * is kept per request for GET /readyz.
   */
  const uiApiProofVerdicts = new WeakMap<object, UiApiProofVerdict>();
  api.addHook("onRequest", (request, _reply, done) => {
    uiApiProofVerdicts.set(request.raw, gateForwardedHeaders(request.raw.headers, options.uiApiProof ?? null));
    done();
  });
  /**
   * Row-level security S01 (PLAN S4.2, DECISIONS D28, D29): every request runs in a request scope of its own, opened
   * here, by the first hook registered after NV-03's header gate above (which makes no statement and reads no account),
   * so each statement it makes on a T1 pool runs on that pool's own login and
   * carries the account context of its session once the session preHandler below has authenticated it — and never
   * another request's. A statement made outside every request goes to the pool's system login. preValidation re-enters
   * the request's scope after the body is parsed (defensive: Fastify 5.12.5 keeps it without, spike 2).
   */
  const requestScopes = new WeakMap<object, AsyncResource>();
  api.addHook("onRequest", (request, _reply, done) => {
    runInRequestScope(() => {
      requestScopes.set(request, new AsyncResource("debateai-request-scope"));
      done();
    });
  });
  api.addHook("preValidation", (request, _reply, done) => {
    const scope = requestScopes.get(request);
    if (scope === undefined) {
      done();
      return;
    }
    scope.runInAsyncScope(done);
  });
  api.addHook("onRoute", (route) => {
    for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
      const key = canonicalRoute(method, route.url);
      const policy = authorizationPolicies.get(key);
      if (policy === undefined
        || route.config?.auth !== policy.auth
        || route.config?.staffCapability !== ("staffCapability" in policy ? policy.staffCapability : undefined)
        || route.config?.origin !== ("origin" in policy ? policy.origin : undefined)
        || route.config?.session !== ("session" in policy ? policy.session : undefined)) {
        throw new TypeError(`AUTHORIZATION_POLICY_UNDECLARED:${key}`);
      }
    }
  });
  api.decorateRequest("session");
  api.decorateRequest("authenticatedSession");
  api.decorateRequest("staffAuthentication");
  api.decorateRequest("cookieRefresh");
  /**
   * Paid plans L3b: the Terms and Privacy pairs a register request carried, keyed by the request object
   * (filled by the register preHandler hook below, read by sourceFor). A WeakMap, so nothing outlives the
   * request and no request decoration is added.
   */
  const registerLegalDocuments = new WeakMap<object, RegisterLegalDocuments>();
  const registerPublicBodies = new WeakMap<object, Record<string, unknown>>();
  const sourceAdmissions = new WeakMap<object, AuthSourceAdmission>();
  api.addHook("onResponse", async request => { sourceAdmissions.get(request)?.release(); sourceAdmissions.delete(request); });
  const mailDisplays = new WeakMap<object, Readonly<{ locale: string; timeZone: string | null }>>();
  // Region picker S01: parsed region for the current register request only.
  const registerDeclaredRegions = new WeakMap<object, DeclaredRegion>();
  // Italy clause approval S01: the leg the Italy hook decided for this register request (set only when one fired).
  const registerItalyLegs = new WeakMap<object, ItalyApprovalLeg>();
  const sourceFor = (request: {
    readonly ip: string;
    readonly id: string;
    readonly headers: Readonly<Record<string, unknown>>;
    readonly raw: { readonly socket: { readonly remoteAddress: string | undefined } };
  }) => {
    // Registration, MFA and sessions share T2's one canonical public source.
    const ip = normalizeClientIp(request.ip)
      ?? normalizeClientIp(request.raw.socket.remoteAddress)
      ?? "unknown";
    // Age gate + paid plans G3a (RULINGS-R3 R3-3): the country recorded with an age check — the edge's
    // cf-ipcountry when a Cloudflare edge reported one, else the country gate's own lookup of this
    // address when a gate is composed (the V3 kit has Caddy, no Cloudflare). Recorded, never decisive.
    const countryCode = edgeCountry(request.headers) ?? options.countryGate?.recordedCountry(ip) ?? null;
    // Paid plans L3b: present only on a register request whose hook parsed a well-formed triple.
    const legal = registerLegalDocuments.get(request);
    const region = registerDeclaredRegions.get(request);
    return Object.freeze({
      ip,
      userAgent: typeof request.headers["user-agent"] === "string"
        ? request.headers["user-agent"] as string
        : "unknown",
      requestId: request.id,
      ...(socialBrowserHash(exactCookie(request.headers.cookie as string | undefined,SOCIAL_BROWSER_COOKIE)) === undefined ? {} : { socialBrowserHash: socialBrowserHash(exactCookie(request.headers.cookie as string | undefined,SOCIAL_BROWSER_COOKIE))! }),
      // Age gate (R3-3): the country computed above (the edge's, else the country gate's lookup),
      // left out when neither gives one.
      ...(countryCode === null ? {} : { countryCode }),
      ...(legal === undefined ? {} : { legal }),
      ...(mailDisplays.get(request) === undefined ? {} : { mailDisplay: mailDisplays.get(request)! }),
      // C03.3 (R-09, D-54): the request's mail language, read once here: the register or resend body, else the cookie, else en.
      mailLocale: resolveSourceMailLocale(request.headers.cookie as string | undefined, mailDisplays.get(request)?.locale),
      ...(region === undefined ? {} : { region }),
      ...(registerItalyLegs.get(request) === undefined ? {} : { italyLeg: registerItalyLegs.get(request)! })
    });
  };
  const admissionRefusalAuditedUntil = new Map<string, number>();
  const runEventStreams = new RunEventStreamSlots();
  /** NV-20: one refusal line per route, reason and Retry-After window; never one per request, never an id or address. */
  const runEventRefusalAuditedUntil = new Map<string, number>();
  const answerLiveLine = options.liveLine === undefined ? null
    : createLiveLineAnswer(options.liveLine, () => (options.admissionClock?.() ?? new Date()).getTime());
  if (options.liveLine !== undefined) {
    const { engine } = options.liveLine;
    api.addHook("preClose", async () => { engine.close(); });
  }
  const ADMISSION_ALLOWED: AdmissionDecision = Object.freeze({ allowed: true as const });
  /**
   * B10: refuses when the sealed admission budget for `key` is spent. The
   * audit is one structured line per route, reason, and window; never one
   * per request, and never carrying an address or owner.
   */
  const chargeAdmission = (
    scope: AdmissionScope, route: AuthorizationRoute, key: string
  ): AdmissionDecision => {
    if (options.admission === undefined) return ADMISSION_ALLOWED;
    const now = options.admissionClock?.() ?? new Date();
    const decision = options.admission.decide(scope, key, now);
    if (decision.allowed) return decision;
    const auditKey = `${route}:${decision.reason}`;
    if ((admissionRefusalAuditedUntil.get(auditKey) ?? 0) <= now.getTime()) {
      admissionRefusalAuditedUntil.set(auditKey, now.getTime() + decision.windowMs);
      console.error(JSON.stringify(Object.freeze({
        event: "api.admission.refused", route, reason: decision.reason, windowMs: decision.windowMs
      })));
    }
    return decision;
  };
  const admitOrRefuse = (
    reply: FastifyReply, scope: AdmissionScope, route: AuthorizationRoute, key: string
  ): boolean => {
    const decision = chargeAdmission(scope, route, key);
    if (decision.allowed) return true;
    void reply.status(429)
      .header("retry-after", String(Math.max(1, Math.ceil(decision.retryAfterMs / 1_000))))
      .send({ error: "ADMISSION_RATE_LIMITED", message: "ADMISSION_RATE_LIMITED" });
    return false;
  };
  /**
   * Auth API hardening 2026-10-09: the Turnstile proof of a public recovery start, asked only while
   * TURNSTILE_RECOVERY_REQUIRED is on. It answers the refusal itself (the start routes map thrown
   * errors to their own unavailable code) and returns false, like admitOrRefuse.
   */
  const recoveryStartProofOrRefuse = async (
    reply: FastifyReply, body: unknown, action: "password-reset" | "mfa-recovery" | "account-recovery"
  ): Promise<boolean> => {
    if (options.turnstileRecoveryRequired !== true) return true;
    try {
      await requireTurnstileProof(options.turnstile, { token: turnstileTokenOf(body), action });
      return true;
    } catch (error) {
      if (!(error instanceof TurnstileGateError)) throw error;
      void reply.status(error.statusCode).send({ error: error.code, message: error.code });
      return false;
    }
  };
  // V4 start step, Task 56: only the account is read, so the carry-on's person (no live sign-in) is answered as a request is.
  const ownershipFor = (request: AskerOfRequest): RunOwnershipAccess => request.authenticatedSession === undefined
    ? Object.freeze({ ownerRef: null, legacyAskerId: request.session.asker_id })
    : Object.freeze({ ownerRef: request.authenticatedSession.ownerRef, legacyAskerId: null });
  api.addHook("onSend", async (request, reply, payload) => {
    setResponseHeaders(reply);
    // Reissue the same opaque generation after successful cookie auth so the
    // browser transport observes the ruled sliding 14-day idle lifetime. The
    // conditional database refresh remains the sole authorization decision,
    // and route-level rotation/deletion headers take precedence here.
    if (request.cookieRefresh !== undefined && reply.getHeader("set-cookie") === undefined) {
      reply.header("set-cookie", refreshedCookies(request.cookieRefresh));
    }
    return payload;
  });
  api.addHook("preHandler", async (request, reply) => {
    if (request.is404) return;
    const authPolicy = request.routeOptions.config.auth;
    if (authPolicy === "public") {
      if (request.routeOptions.config.origin === "trusted"
        && !exactOrigin(request.headers.origin, allowedOrigin)) {
        return reply.status(403).send({ error: "CSRF_VALIDATION_FAILED" });
      }
      if (request.routeOptions.config.session === "optional") {
        const rawCookie = request.headers.cookie;
        const sessionToken = exactCookie(rawCookie, SESSION_COOKIE_NAME);
        if (sessionToken === null || options.sessions === undefined) return;
        const authenticated = await options.sessions.authenticate(sessionToken, sourceFor(request));
        if (authenticated === null) return;
        setRequestCredential(sessionToken);
        request.authenticatedSession = authenticated;
        request.session = authenticated.session;
        const csrfCookieToken = exactCookie(rawCookie, CSRF_COOKIE_NAME);
        if (MUTATING_METHODS.has(request.method)) {
          const csrf = exactCsrfPair(request.headers["x-csrf-token"], csrfCookieToken);
          if (!exactOrigin(request.headers.origin, allowedOrigin) || csrf === null
            || !options.sessions.verifyCsrf(authenticated, csrf)) {
            return reply.status(403).send({ error: "CSRF_VALIDATION_FAILED" });
          }
        }
        request.cookieRefresh = Object.freeze({ sessionToken, csrfToken: csrfCookieToken });
      }
      if (request.routeOptions.config.session === "best-effort" && request.method === "GET") {
        // The plans list prices a signed-in account for its own country, but never fails over a session: no token, an
        // unknown one or a lookup that throws all leave the request a visitor's. No cookie is refreshed, since the
        // answer may be kept by the browser. Only GET looks at a session here, so no CSRF check is needed and any
        // other method stays a visitor's.
        const sessionToken = exactCookie(request.headers.cookie, SESSION_COOKIE_NAME);
        if (sessionToken === null || options.sessions === undefined) return;
        try {
          const authenticated = await options.sessions.authenticate(sessionToken, sourceFor(request));
          if (authenticated === null) return;
          setRequestCredential(sessionToken);
          request.authenticatedSession = authenticated;
          request.session = authenticated.session;
        } catch {
          return;
        }
      }
      return;
    }
    if (authPolicy !== "user" && authPolicy !== "operator" && authPolicy !== "staff") {
      return reply.status(401).send({ error: "SESSION_REQUIRED" });
    }
    const rawCookie = request.headers.cookie;
    const cookieWasPresented = typeof rawCookie === "string"
      && rawCookie.split(";").some((member) => member.trimStart().startsWith(`${SESSION_COOKIE_NAME}=`));
    if (request.headers[RETIRED_DEV_HEADER] !== undefined || (authPolicy === "staff" && request.headers.authorization !== undefined)) {
      return reply.status(401).send({ error: "SESSION_REQUIRED" });
    }
    if (request.routeOptions.config.session === "unextended") {
      const sessionToken = cookieWasPresented ? exactCookie(rawCookie, SESSION_COOKIE_NAME) : null;
      const tokenHash = sessionToken === null ? null : sessionTokenHash(sessionToken);
      if (sessionToken === null || tokenHash === null || request.method !== "GET") return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (options.liveLine === undefined) return reply.status(503).send({ error: "LIVE_LINE_UNAVAILABLE" });
      const record = await options.liveLine.readSession(tokenHash).catch((error: unknown) => {
        options.liveLine?.engine.noteFailure("SESSIONS", error);
        return undefined;
      });
      // The sign-in could not be read: the page returns shortly. It says nothing of whether the sign-in is good.
      if (record === undefined) return reply.status(503).headers({ "cache-control": "no-store", "retry-after": "5" }).send({ error: "LIVE_LINE_UNAVAILABLE", message: "LIVE_LINE_UNAVAILABLE" });
      if (record === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      setRequestCredential(sessionToken);
      request.authenticatedSession = authenticatedSessionOf(record, tokenHash);
      request.session = request.authenticatedSession.session;
      return;
    }
    if (cookieWasPresented) {
      const sessionToken = exactCookie(rawCookie, SESSION_COOKIE_NAME);
      let authenticated = sessionToken === null || options.sessions === undefined
        ? null : await options.sessions.authenticate(sessionToken, sourceFor(request));
      if (authenticated===null
        && sessionToken!==null
        && request.method==="GET"
        && request.routeOptions.url==="/v1/account/erasure"
        && options.sessions?.authenticateErasureStatus!==undefined) {
        authenticated=await options.sessions.authenticateErasureStatus(
          sessionToken,sourceFor(request)
        );
      }
      if (authenticated === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      setRequestCredential(sessionToken!);
      request.authenticatedSession = authenticated;
      request.session = authenticated.session;
      const csrfCookieToken = exactCookie(rawCookie, CSRF_COOKIE_NAME);
      if (MUTATING_METHODS.has(request.method)) {
        const csrf = exactCsrfPair(
          request.headers["x-csrf-token"], csrfCookieToken
        );
        if (!exactOrigin(request.headers.origin, allowedOrigin) || csrf === null
          || !options.sessions!.verifyCsrf(authenticated, csrf)) {
          return reply.status(403).send({ error: "CSRF_VALIDATION_FAILED" });
        }
      }
      request.cookieRefresh = Object.freeze({ sessionToken: sessionToken!, csrfToken: csrfCookieToken });
      // Owner ruling 2026-11-07: every team page (each route of the staff inventory, whether it asks for a team member or
      // for any signed-in person) charges that person's own staffRequests budget when the version in force seals one,
      // before the team key, the capability and every other team read. A refusal is 429 and the wait, nothing else.
      const routeName = canonicalRoute(request.method, request.routeOptions.url ?? "");
      if (staffRouteNames.has(routeName) && options.admission?.configured("staffRequests") === true
        && !admitOrRefuse(reply, "staffRequests", routeName as AuthorizationRoute, authenticated.ownerRef)) return reply;
      if (authPolicy === "staff") {
        const staffToken = exactStaffCookie(rawCookie, STAFF_COOKIE_NAME);
        if (staffToken === null || options.staffAccess === undefined) {
          return reply.status(401).send({ error: "STAFF_AUTHORITY_INVALID" });
        }
        const tells = tellsFaults(request);
        let unchecked = false;
        const staffAuth = await (tells ? options.staffAccess.authenticate(authenticated, staffToken, undefined, (error) => { unchecked = isAuthorityFault(error); })
          : options.staffAccess.authenticate(authenticated, staffToken));
        if (staffAuth === null) return unchecked ? reply.status(503).send({ error: "STAFF_UNAVAILABLE" }) : reply.status(401).send({ error: "STAFF_AUTHORITY_INVALID" });
        try {
          await options.staffAccess.assertCurrent(staffAuth);
          if (request.routeOptions.config.staffCapability !== undefined) await options.staffAccess.requireCapability(staffAuth, request.routeOptions.config.staffCapability);
        }
        catch (error) {
          if (tells && isAuthorityFault(error)) return reply.status(503).send({ error: "STAFF_UNAVAILABLE" });
          return reply.status(403).send({ error: "STAFF_AUTHORITY_INVALID" });
        }
        if (MUTATING_METHODS.has(request.method)) {
          const csrf = exactStaffCsrfPair(request.headers[STAFF_CSRF_HEADER], exactStaffCookie(rawCookie, STAFF_CSRF_COOKIE_NAME));
          if (csrf === null || !await options.staffAccess.verifyCsrf(staffAuth, csrf)) return reply.status(403).send({ error: "CSRF_VALIDATION_FAILED" });
        }
        request.staffAuthentication = staffAuth;
      }
      if (authPolicy === "operator") {
        return reply.status(403).send({ error: "OPERATOR_REQUIRED" });
      }
      return;
    }
    return reply.status(401).send({ error: "SESSION_REQUIRED" });
  });
  api.addHook("preSerialization", async (request, reply, payload) => {
    if (reply.statusCode >= 400) return payload;
    if (request.routeOptions.url?.startsWith("/v1/admin/") && request.authenticatedSession !== undefined) {
      try {
        if (options.sessions?.assertCurrent === undefined) throw new Error("SESSION_REQUIRED");
        await options.sessions.assertCurrent(request.authenticatedSession);
      } catch (error) {
        const fault = tellsFaults(request) && isAuthorityFault(error), body = { error: fault ? "STAFF_UNAVAILABLE" : "SESSION_REQUIRED" };
        reply.code(fault ? 503 : 401);
        return typeof payload === "string" ? JSON.stringify(body) : body;
      }
    }
    if (request.staffAuthentication === undefined) return payload;
    try { await options.staffAccess!.assertCurrent(request.staffAuthentication); }
    catch (error) {
      if (tellsFaults(request) && isAuthorityFault(error)) { reply.code(503); return { error: "STAFF_UNAVAILABLE" }; }
      reply.code(401); return { error: "STAFF_AUTHORITY_INVALID" };
    }
    return payload;
  });
  // EU AI Act Art. 50(2): a successful body that carries AI-generated content says so in a header (./ai-generated.ts names
  // the routes and what decides each). Registered after the hook above, so it reads the status that hook leaves; a
  // refusal is never marked. The event streams bypass this (their writeHead names the mark), as does the language offer.
  api.addHook("preSerialization", async (request, reply, payload) => {
    if (reply.statusCode < 200 || reply.statusCode >= 300) return payload;
    if (carriesAiGeneratedContent(canonicalRoute(request.method, request.routeOptions.url ?? ""), payload)) markAiGenerated(reply);
    return payload;
  });
  // Fastify skips preSerialization for string/Buffer/stream payloads. Final emission always checks.
  api.addHook("onSend", async (request, reply, payload) => {
    if (reply.statusCode >= 400) return payload;
    if (request.routeOptions.url?.startsWith("/v1/admin/") && request.authenticatedSession !== undefined) {
      try {
        if (options.sessions?.assertCurrent === undefined) throw new Error("SESSION_REQUIRED");
        await options.sessions.assertCurrent(request.authenticatedSession);
      } catch (error) {
        const fault = tellsFaults(request) && isAuthorityFault(error), body = { error: fault ? "STAFF_UNAVAILABLE" : "SESSION_REQUIRED" };
        reply.code(fault ? 503 : 401);
        return typeof payload === "string" ? JSON.stringify(body) : body;
      }
    }
    if (request.staffAuthentication === undefined) return payload;
    try {
      if (payload !== null && typeof payload === "object" && !Buffer.isBuffer(payload)) throw new Error("STAFF_AUTHORITY_INVALID");
      await options.staffAccess!.assertCurrent(request.staffAuthentication);
      return payload;
    } catch (error) {
      reply.header("content-type","application/json; charset=utf-8");
      if (tellsFaults(request) && isAuthorityFault(error)) { reply.code(503); return JSON.stringify({error:"STAFF_UNAVAILABLE"}); }
      reply.code(401);
      return JSON.stringify({error:"STAFF_AUTHORITY_INVALID"});
    }
  });
  /**
   * Paid plans G3a (spec §2.3.3): the country gate in front of register. The registration mount region
   * is frozen (S04), so — like the age gate below — the refusal is decided in a hook, before the age box is
   * read and before any account work. The answer is the code only.
   */
  api.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST" || !["/v1/auth/register","/v1/auth/social/signup/complete"].includes(request.routeOptions.url ?? "")) return;
    const countryRefusal = options.countryGate?.signup(sourceFor(request)) ?? null;
    if (countryRefusal !== null) return reply.status(403).send({ error: countryRefusal });
  });
  /**
   * Paid plans G3a, sign-in: no new sign-in where the service is not offered (sign-up's rule — the
   * address's switch, Tor, unknown). Every door that ends in a new session is closed there: password,
   * passkey, social, account recovery, password reset, MFA recovery and onboarding without a session.
   * A session already held, every
   * read, and the "this wasn't me" cancel links are never gated. The answer is the code only.
   */
  api.addHook("preHandler", async (request, reply) => {
    if (options.countryGate === undefined) return;
    const route = request.routeOptions.url ?? "";
    const isSignIn = request.method === "POST"
      ? SIGN_IN_ROUTES.has(route) || (request.authenticatedSession === undefined && ONBOARDING_SIGN_IN_ROUTES.has(route))
      : request.method === "GET" && route === "/v1/auth/social/:provider/callback";
    if (!isSignIn || options.countryGate.service(sourceFor(request)) === null) return;
    // A social callback is a browser navigation: the login page says why, in the visitor's language.
    if (request.method === "GET") return reply.redirect("/login", 303);
    return reply.status(403).send({ error: COUNTRY_SERVICE_UNAVAILABLE });
  });
  /** Region picker S01 (SPEC R17, R18): parse the declared region after the IP gate and before age. */
  api.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST" || !["/v1/auth/register", "/v1/auth/social/signup/complete"].includes(request.routeOptions.url ?? "")) return;
    const body = typeof request.body === "object" && request.body !== null && !Array.isArray(request.body)
      ? request.body as Record<string, unknown> : null;
    const region = body === null ? null : parseDeclaredRegion(body);
    if (region === null) throw new AuthFlowError("AUTH_INPUT_INVALID");
    const declaredRefusal = options.countryGate?.declaredSignupRefusal(region) ?? null;
    if (declaredRefusal !== null) return reply.status(403).send({ error: declaredRefusal });
    registerDeclaredRegions.set(request, region);
  });
  /**
   * Age gate in front of register. The registration mount region is frozen (S04), so the age is
   * decided here: only the ticked "I am 18 or over." box (`age_confirmed: true`) affirms adulthood,
   * and it overwrites anything the client claimed. A body without it is invalid input and the
   * service is never called.
   */
  api.addHook("preHandler", async (request) => {
    if (request.method !== "POST" || !["/v1/auth/register","/v1/auth/social/signup/complete"].includes(request.routeOptions.url ?? "")) return;
    const body = typeof request.body === "object" && request.body !== null && !Array.isArray(request.body)
      ? request.body as Record<string, unknown>
      : null;
    if (body === null || body.age_confirmed !== true) throw new AuthFlowError("AUTH_INPUT_INVALID");
    // Keep the original submitted facts separate from the server age decision.
    registerPublicBodies.set(request, { ...body });
    body.adult_affirmed = true;
  });
  /**
   * Paid plans L3b (spec §2.3.2): the pairs of the documents the sign-up page displayed. The registration
   * mount region is frozen (S04), so — as the age gate does for the age box — they are read here and travel to
   * the service on the source (sourceFor), separately from account profile input. The canonical hook
   * below rejects a missing or malformed triple; the service pre-proof admission port resolves
   * well-formed pairs against the current manifest before any budget or proof. Runs after the age gate.
   */
  api.addHook("preHandler", async (request) => {
    if (request.method !== "POST" || !["/v1/auth/register","/v1/auth/social/signup/complete"].includes(request.routeOptions.url ?? "")) return;
    const body = typeof request.body === "object" && request.body !== null && !Array.isArray(request.body)
      ? request.body as Record<string, unknown>
      : null;
    if (body === null) return;
    const legal = RegisterLegalDocumentsSchema.safeParse({
      terms: body.terms, privacy: body.privacy, locale: body.locale
    });
    if (legal.success) registerLegalDocuments.set(request, legal.data);
  });
  // Parse submitted facts, never the body carrying the server's injected age decision.
  api.addHook("preHandler", async (request, reply) => {
    const path = request.routeOptions.url;
    if (request.method !== "POST" || (path !== "/v1/auth/register" && path !== "/v1/auth/resend-verification" && path !== "/v1/auth/social/signup/complete")) return;
    const socialSignup = path === "/v1/auth/social/signup/complete";
    const signup = path === "/v1/auth/register" || socialSignup;
    const submitted = signup ? registerPublicBodies.get(request) : request.body;
    if (submitted && typeof submitted === "object" && !passwordWithinRequestBound(submitted as Record<string, unknown>)) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    // Open sign-up mail (2026-10-09): an address the mail step would refuse answers its own stable code, before
    // the schema's catch-all. Shape only, never account state, so it says nothing about who is registered.
    if (!socialSignup && submitted && typeof submitted === "object"
      && typeof (submitted as Record<string, unknown>).email === "string"
      && !isMailAddress((submitted as Record<string, unknown>).email)) {
      throw new AuthFlowError("EMAIL_INVALID");
    }
    const parsed = socialSignup ? CompleteSocialSignupRequestSchema.safeParse(registerPublicBodies.get(request)) : path === "/v1/auth/register"
      ? RegisterRequestSchema.safeParse(registerPublicBodies.get(request))
      : ResendVerificationRequestSchema.safeParse(request.body);
    if (!parsed.success || !passwordWithinRequestBound(parsed.data)) throw new AuthFlowError("AUTH_INPUT_INVALID");
    if (signup) {
      const body = request.body as Record<string, unknown>;
      // The phone is optional (owner ruling 2026-10-09); a given one must still parse.
      if (body.phone !== undefined) {
        try { body.phone = normalizeManualPhone(body.phone); } catch { throw new AuthFlowError("AUTH_INPUT_INVALID"); }
      }
    }
    mailDisplays.set(request, Object.freeze({ locale: parsed.data.ui_locale, timeZone: parsed.data.time_zone }));
    const body = request.body as Record<string, unknown>;
    const admission = await options.registration?.admitSource?.(socialSignup
      ? {route:"social",source:sourceFor(request),input:{email:parsed.data.email,phone:typeof body.phone === "string" ? body.phone : null,adultAffirmed:body.adult_affirmed===true}}
      : path === "/v1/auth/register"
      ? { route: "register", source: sourceFor(request), input: {
          email: typeof body.email === "string" ? body.email : "", password: typeof body.password === "string" ? body.password : "",
          phone: typeof body.phone === "string" ? body.phone : null, recoveryEmail: null, adultAffirmed: body.adult_affirmed === true
        } }
      : { route: "resend", source: sourceFor(request), input: { email: parsed.data.email } });
    if (admission !== undefined) sourceAdmissions.set(request, admission);
    try { await requireTurnstileProof(options.turnstile, { token: parsed.data.turnstile_token, action: signup ? "signup" : "resend-verification" }); }
    catch (error) { admission?.release(); sourceAdmissions.delete(request); throw error; }
  });
  /**
   * Italy clause approval S01 (R7, R9-R11, R15): the server decides with the page's OR — Italy picked in Region, or
   * this request's IP in Italy by the one GeoLookup — after every earlier guard (country gate, region and US state,
   * age, strict schema, stale documents, bot check). A triggered sign-up without the approval gets one constant 409
   * that names neither the leg nor a country, whatever the address; the onResponse hook above releases its source
   * admission as for every response. The approval is read from the SUBMITTED copy, and where neither leg fired it is
   * ignored and never stored.
   */
  api.addHook("preHandler", async (request, reply) => {
    const path = request.routeOptions.url;
    if (request.method !== "POST" || (path !== "/v1/auth/register" && path !== "/v1/auth/social/signup/complete")) return;
    const region = registerDeclaredRegions.get(request);
    const submitted = registerPublicBodies.get(request);
    if (region === undefined || submitted === undefined) throw new AuthFlowError("AUTH_INPUT_INVALID");
    const leg = decideItalyApproval({
      pickedCountry: region.country,
      ip: sourceFor(request).ip,
      surface: path === "/v1/auth/register" ? "register" : "social_complete",
      lookup: options.italyApproval?.lookup,
      log: options.italyApproval?.log ?? (() => undefined)
    });
    if (leg === null) return;
    if (submitted.italy_approval !== true) {
      return reply.status(409).send({ error: ITALY_APPROVAL_REQUIRED, message: ITALY_APPROVAL_REQUIRED });
    }
    registerItalyLegs.set(request, leg);
  });
  /**
   * A dig of a private copy that a review hid is served by no route of its own run while it is hidden: every route under /v1/runs/:id
   * answers that route's not found before its handler runs, so nothing of the run is read, streamed, reserved, charged or consumed. It
   * comes after the session hook, so a signed-out request is refused as before, and another person's id answers the same not found as
   * any run of theirs. The id is the one the page holds; the run and answer reads also check the run an old id resolves to. Only while
   * the site offers copies: with the switch off nothing is asked. A check that cannot be made (its read failed or ran past its limit)
   * serves nothing either: the person is asked to try again (503), and one code line says why.
   */
  api.addHook("preHandler", async (request, reply) => {
    if (request.is404 || options.privateCopy === undefined || !options.privateCopy.offered) return;
    const route = request.routeOptions.url ?? "";
    if (route !== "/v1/runs/:id" && !route.startsWith("/v1/runs/:id/")) return;
    const runId = ResourceIdSchema.safeParse((request.params as Readonly<{ id?: unknown }>).id);
    if (!runId.success) return;
    const hidden = await hiddenByReview(options, runId.data).catch((error: unknown) => {
      logHiddenDigUnread(error);
      return null;
    });
    if (hidden === null) return reply.status(503).send({ error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" });
    if (!hidden) return;
    return reply.status(404).send({ error: route === "/v1/runs/:id/answer" ? "ANSWER_NOT_SERVED" : "RUN_NOT_FOUND" });
  });
  if (options.debateDeletion !== undefined) registerLeavingDoor(api, options.debateDeletion);
  /**
   * L1-F6: unknown routes, and HEAD/OPTIONS on known ones (`exposeHeadRoutes`
   * stays false), returned Fastify's own {message,error,statusCode} envelope —
   * a framework fingerprint and a route-existence oracle. One constant typed
   * 404 covers all of them; it is a client fault, never an `api.request.failed`.
   */
  api.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: "NOT_FOUND", message: "NOT_FOUND" }));
  api.setErrorHandler((error, request, reply) => {
    if (error instanceof SocialAuthError) return reply.status(error.statusCode).send({error:error.code,message:error.code});
    // A new passkey (0201) proven for a serious action, or a confirmation begun when every passkey is new: told apart from a
    // wrong passkey, with the time from which it confirms.
    if (error instanceof PasskeyNotYetTrustedError && !reply.sent && !reply.raw.headersSent) {
      return reply.status(409).send(PasskeyNotYetTrustedSchema.parse({ error: PASSKEY_NOT_YET_TRUSTED, message: PASSKEY_NOT_YET_TRUSTED, trusted_from: error.trustedFrom.toISOString() }));
    }
    if (error instanceof TurnstileGateError) {
      return reply.status(error.statusCode).send({ error: error.code, message: error.code });
    }
    if (reply.sent || reply.raw.headersSent) {
      // A streaming response has no lawful error envelope left to send. Abort
      // the one connection instead of fabricating a terminal SSE event (DR-115)
      // or letting Fastify attempt a second write and crash the process.
      if (!reply.raw.writableEnded && !reply.raw.destroyed) {
        try {
          reply.raw.destroy();
        } catch {
          try {
            reply.raw.socket?.destroy();
          } catch {
            // The error handler must remain total even if the transport is
            // already tearing itself down.
          }
        }
      }
      return;
    }
    const rawError = error instanceof Error ? error : new Error(String(error));
    const consumerRefusal = new Set(['SOCIAL_FLOW_INVALID','SOCIAL_PARENT_INVALID','SOCIAL_LAST_PATH','CONSUMER_PASSWORD_PATH_UNAVAILABLE','STEP_UP_GRANT_GENERATION_INVALID','CONSUMER_SECURITY_INVALID','CONSUMER_RECOVERY_INVALID','CONSUMER_LAST_METHOD','CONSUMER_WEBAUTHN_INVALID','ONBOARDING_AUTHORITY_INVALID','ONBOARDING_EVIDENCE_CHANGED','ONBOARDING_EVIDENCE_REQUIRED','ONBOARDING_AGE_REQUIRED','ONBOARDING_AGE_NOT_REQUIRED']);
    const knownError = rawError.message==='CONSUMER_PASSWORD_PATH_UNAVAILABLE'||rawError.message==='CONSUMER_LAST_METHOD' ? new AuthFlowError('MFA_ENROLLMENT_STATE_INVALID') : consumerRefusal.has(rawError.message) ? new AuthFlowError('AUTH_CREDENTIALS_INVALID') : rawError;
    const frameworkCode = (knownError as Error & Readonly<{ code?: unknown }>).code;
    const transportFault = typeof frameworkCode === "string"
      ? TRANSPORT_FAULT_ENVELOPES.get(frameworkCode) : undefined;
    if (transportFault !== undefined) {
      // Too large, empty or invalid JSON, unsupported media type: the client
      // is at fault, so the envelope is constant and the >=500 failure log
      // below is never reached (L1-F4).
      return reply.status(transportFault.statusCode).send({
        error: transportFault.code, message: transportFault.code
      });
    }
    // Budget spec §2.7 (B6b): 422 with the waiting run and its expected start,
    // and nothing else. Every other refusal keeps the envelope below.
    // Question language (spec 2026-10-13): a real mix ends the request with the offer; no run exists. The decider
    // sends only an offer the contract accepts (PF-L19: one it refuses becomes the lock), so this parse holds.
    if (knownError instanceof QuestionLanguageChoiceNeeded) {
      // EU AI Act Art. 50(2): the offer's `proposed_question` is the AI's rewrite of the question, so this 409 is marked.
      markAiGenerated(reply);
      return reply.status(409).send(QuestionLanguageChoiceNeededSchema.parse({
        error: QUESTION_LANGUAGE_CHOICE_NEEDED, message: QUESTION_LANGUAGE_CHOICE_NEEDED, offer: knownError.offer
      }));
    }
    if (knownError instanceof AskAlreadyWaitingRefusal) {
      return reply.status(422).send(AskAlreadyWaitingSchema.parse({
        error: "ASK_ALREADY_WAITING",
        message: "ASK_ALREADY_WAITING",
        run_ref: knownError.runRef,
        waits_until: knownError.waitsUntil.toISOString(),
        ...(knownError.waitsFor === null ? {} : { waits_for: knownError.waitsFor })
      }));
    }
    // Side-by-side spec §5, §6 (plan C14): a debate a newer release made — "open it on the current site", not a fault.
    if (knownError instanceof MadeByNewerReleaseError) {
      return reply.status(409).send(MadeByNewerReleaseSchema.parse({
        error: MADE_BY_NEWER_RELEASE, message: MADE_BY_NEWER_RELEASE
      }));
    }
    const malformed = knownError instanceof MalformedRequestError || knownError instanceof SyntaxError;
    const authFlow = knownError instanceof AuthFlowError;
    // Only an error marked at the ask-evaluation stage is a refusal. Register,
    // memory, sequence-allocation and other persistence faults remain 5xx even
    // when they happen behind POST /v1/asks (DR-115).
    const askRefusal = knownError instanceof AskRefusal;
    // A pool failure that reached this boundary without being typed by the auth
    // service still takes the one constant retryable envelope. It must never
    // fall through to the generic 500 branch, whose body is `knownError.message`
    // — for these that message IS the internal ARGON2_* code.
    const argon2Unavailable = knownError instanceof Argon2InfrastructureError;
    // Connection budget (2026-10-10): a database pool that could not hand out a
    // connection within its wait limit, or a full server, is busy, not broken —
    // one constant retryable 503 that names neither the database nor the pool.
    const databaseBusy = !malformed && !authFlow && !argon2Unavailable && !askRefusal
      && isDatabasePoolBusy(knownError);
    const statusCode = malformed ? 400
      : authFlow ? knownError.statusCode
        : argon2Unavailable || databaseBusy ? 503
          // R1: an ask refusal is 422, except the one that will pass tomorrow.
          : askRefusal ? askRefusalStatus(knownError.code) : 500;
    const errorCode = malformed
      ? "MALFORMED_REQUEST"
      : authFlow ? knownError.code
        : argon2Unavailable ? AUTH_RETRYABLE_UNAVAILABLE_CODE
          : databaseBusy ? SERVICE_BUSY_CODE
            : askRefusal ? knownError.code : "INTERNAL_ERROR";
    if (statusCode >= 500) {
      console.error(JSON.stringify(Object.freeze({
        event: "api.request.failed",
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url,
        diagnostic: apiOperationalErrorDiagnostic(knownError)
      })));
    }
    // R1: `Retry-After` names the instant the daily envelope resets, so a client
    // library that honours the header waits exactly as long as it must.
    const retryAfter = askRefusal ? askRefusalRetryAfter(knownError.code, new Date(), knownError.retryAt)
      : databaseBusy ? SERVICE_BUSY_RETRY_AFTER_SECONDS : null;
    if (retryAfter !== null) reply.header("retry-after", retryAfter);
    // I6: the spend figures the refusal carries are the OPERATOR's, so they are
    // logged here and withheld from the body below.
    if (askRefusal && askRefusalPublicMessage(knownError.code, knownError.message) !== knownError.message) {
      console.error(JSON.stringify(Object.freeze({
        event: "api.ask.refused",
        requestId: request.id,
        code: knownError.code,
        detail: knownError.message
      })));
    }
    return reply.status(statusCode).send({
      error: errorCode,
      message: statusCode >= 500 || malformed
        ? errorCode
        : askRefusal ? askRefusalPublicMessage(knownError.code, knownError.message) : knownError.message
    });
  });

  const socialCookie = (name:string,value:string,expiresAt:string) => `${name}=${value}; Path=/; Max-Age=${Math.max(0,Math.min(300,Math.floor((new Date(expiresAt).getTime()-Date.now())/1000)))}; HttpOnly; Secure; SameSite=Lax`;
  const clearedSocialCookie = (name:string) => `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  api.get('/v1/auth/providers',routePolicy('GET /v1/auth/providers'),async(request,reply)=>{if(!admitOrRefuse(reply,'publicReads','GET /v1/auth/providers',clientIpNetworkScope(sourceFor(request).ip)))return reply;return reply.send(await options.socialAuth?.authProviders() ?? {providers:[]});});
  api.post<{Params:{provider:string}}>('/v1/auth/social/:provider/begin',credentialRoutePolicy('POST /v1/auth/social/{provider}/begin'),async(request,reply)=>{
    const provider=SocialProviderSchema.safeParse(request.params.provider);if(!provider.success)throw new SocialAuthError('SOCIAL_PROOF_INVALID');if(!options.socialAuth)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');
    const result=await options.socialAuth.begin(provider.data,request.body??{},sourceFor(request));
    reply.header('set-cookie',socialCookie(SOCIAL_FLOW_COOKIE,result.flowCookie,result.expiresAt));
    return reply.send({authorization_url:result.authorization_url});
  });
  const socialCallback = async(provider:'google',input:unknown,request:FastifyRequest,reply:FastifyReply)=>{
    reply.header('set-cookie',clearedSocialCookie(SOCIAL_FLOW_COOKIE));
    if(!options.socialAuth)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');
    const result=await options.socialAuth.callback(provider,input,exactCookie(request.headers.cookie,SOCIAL_FLOW_COOKIE),sourceFor(request));
    if(result.status==='linked')return reply.redirect(result.next,303);
    reply.header('set-cookie',[clearedSocialCookie(SOCIAL_FLOW_COOKIE),socialCookie(SOCIAL_BROWSER_COOKIE,result.browserCookie,result.expiresAt)]);
    return reply.redirect('/social/complete#'+new URLSearchParams({kind:result.status==='mfa_required'?'login':result.status==='provider_step_up_required'?'stepup':'signup',token:result.token,next:result.next}),303);
  };
  api.get<{Params:{provider:string}}>('/v1/auth/social/:provider/callback',routePolicy('GET /v1/auth/social/{provider}/callback'),async(request,reply)=>{
    const provider=SocialProviderSchema.safeParse(request.params.provider);if(!provider.success)throw new SocialAuthError('SOCIAL_PROOF_INVALID');return socialCallback(provider.data,request.query,request,reply);
  });
  api.post('/v1/auth/social/login/status',credentialRoutePolicy('POST /v1/auth/social/login/status'),async(request,reply)=>{if(!options.socialAuth)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');return reply.send(await options.socialAuth.loginStatus(request.body,sourceFor(request)));});
  api.post('/v1/auth/social/signup/status',credentialRoutePolicy('POST /v1/auth/social/signup/status'),async(request,reply)=>{if(!options.socialAuth)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');return reply.send(await options.socialAuth.signupStatus(request.body,sourceFor(request)));});
  api.post('/v1/auth/social/signup/complete',credentialRoutePolicy('POST /v1/auth/social/signup/complete'),async(request,reply)=>{
    if(!options.socialAuth||!sourceAdmissions.get(request))throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');
    const result=await options.socialAuth.completeSignup(registerPublicBodies.get(request),sourceFor(request),sourceAdmissions.get(request)!);
    if('status' in result)return reply.send(result);
    reply.header('set-cookie',clearedSocialCookie(SOCIAL_BROWSER_COOKIE));return reply.status(202).send({...result,retry_after_seconds:60});
  });
  api.get('/v1/account/social-providers',routePolicy('GET /v1/account/social-providers'),async(request,reply)=>{if(!options.socialAuth)return reply.send({providers:[]});return reply.send(await options.socialAuth.linked(request.authenticatedSession!));});
  api.post<{Params:{provider:string}}>('/v1/account/social/:provider/link',credentialRoutePolicy('POST /v1/account/social/{provider}/link'),async(request,reply)=>{
    const provider=SocialProviderSchema.safeParse(request.params.provider);if(!provider.success)throw new SocialAuthError('SOCIAL_PROOF_INVALID');if(!options.socialAuth)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');
    const result=await options.socialAuth.begin(provider.data,request.body,sourceFor(request),request.authenticatedSession!);reply.header('set-cookie',socialCookie(SOCIAL_FLOW_COOKIE,result.flowCookie,result.expiresAt));return reply.send({authorization_url:result.authorization_url});
  });
  api.post<{Params:{provider:string}}>('/v1/account/social/:provider/step-up/begin',credentialRoutePolicy('POST /v1/account/social/{provider}/step-up/begin'),async(request,reply)=>{
    const provider=SocialProviderSchema.safeParse(request.params.provider);if(!provider.success)throw new SocialAuthError('SOCIAL_PROOF_INVALID');if(!options.socialAuth)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');
    const result=await options.socialAuth.beginStepUp(provider.data,request.body,sourceFor(request),request.authenticatedSession!);reply.header('set-cookie',socialCookie(SOCIAL_FLOW_COOKIE,result.flowCookie,result.expiresAt));return reply.send({authorization_url:result.authorization_url});
  });
  api.post('/v1/account/social/step-up/status',credentialRoutePolicy('POST /v1/account/social/step-up/status'),async(request,reply)=>{if(!options.socialStepUp)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');return reply.send(await options.socialStepUp.status(request.body,request.authenticatedSession!,sourceFor(request)));});
  api.post('/v1/account/social/step-up/passkey-options',credentialRoutePolicy('POST /v1/account/social/step-up/passkey-options'),async(request,reply)=>{if(!options.socialStepUp)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');return reply.send(await options.socialStepUp.beginPasskey(request.body,request.authenticatedSession!,sourceFor(request)));});
  api.post('/v1/account/social/step-up/complete',{...credentialRoutePolicy('POST /v1/account/social/step-up/complete'),bodyLimit:32768},async(request,reply)=>{
    if(!options.socialStepUp)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');const r=await options.socialStepUp.complete(request.body,request.authenticatedSession!,sourceFor(request));reply.header('set-cookie',[sessionCookie(r.sessionToken,SESSION_IDLE_MAX_AGE_SECONDS),csrfCookie(r.response.csrf_token,SESSION_IDLE_MAX_AGE_SECONDS),clearedSocialCookie(SOCIAL_BROWSER_COOKIE)]);return reply.send(r.response);
  });
  api.post('/v1/account/social/unlink',credentialRoutePolicy('POST /v1/account/social/unlink'),async(request,reply)=>{if(!options.socialAuth)throw new SocialAuthError('SOCIAL_PROVIDER_UNAVAILABLE');await options.socialAuth.unlink(request.body,request.authenticatedSession!,sourceFor(request));return reply.status(204).send();});

  if(options.consumerRecovery!==undefined){
    const recovery=options.consumerRecovery;
    api.post('/v1/auth/recovery/prove',credentialRoutePolicy('POST /v1/auth/recovery/prove'),async(request,reply)=>reply.send(await recovery.prove(request.body,sourceFor(request))));
    api.post('/v1/auth/recovery/enrollment/options',credentialRoutePolicy('POST /v1/auth/recovery/enrollment/options'),async(request,reply)=>reply.send(await recovery.beginEnrollment(request.body,sourceFor(request))));
    api.post('/v1/auth/recovery/enrollment/complete',{...credentialRoutePolicy('POST /v1/auth/recovery/enrollment/complete'),bodyLimit:32768},async(request,reply)=>completeAuthenticatedResponse(reply,await recovery.completeEnrollment(request.body,sourceFor(request))));
  }
  if(options.onboardingEvidence!==undefined){
    const evidence=options.onboardingEvidence;
    api.post('/v1/auth/onboarding/status',credentialRoutePolicy('POST /v1/auth/onboarding/status'),async(request,reply)=>reply.send(await evidence.status('PENDING',request.body,sourceFor(request))));
    api.post('/v1/auth/onboarding/complete',credentialRoutePolicy('POST /v1/auth/onboarding/complete'),async(request,reply)=>{await evidence.complete('PENDING',request.body,sourceFor(request));return reply.status(204).send();});
    api.post('/v1/auth/recovery/enrollment/status',credentialRoutePolicy('POST /v1/auth/recovery/enrollment/status'),async(request,reply)=>reply.send(await evidence.status('RECOVERY',request.body,sourceFor(request))));
    api.post('/v1/auth/recovery/enrollment/complete-evidence',credentialRoutePolicy('POST /v1/auth/recovery/enrollment/complete-evidence'),async(request,reply)=>{await evidence.complete('RECOVERY',request.body,sourceFor(request));return reply.status(204).send();});
  }
  if(options.consumerSecurity!==undefined){
    const security=options.consumerSecurity;
    api.get('/v1/account/auth-methods',routePolicy('GET /v1/account/auth-methods'),async(request,reply)=>{if(!admitOrRefuse(reply,'publicReads','GET /v1/account/auth-methods',clientIpNetworkScope(sourceFor(request).ip)))return reply;return reply.send(await security.authMethods(request.authenticatedSession!));});
    api.post('/v1/account/auth-methods/remove',credentialRoutePolicy('POST /v1/account/auth-methods/remove'),async(request,reply)=>{await security.removeAuthMethod(request.body,request.authenticatedSession!,sourceFor(request));return reply.status(204).send();});
    api.get('/v1/account/mfa-recovery',routePolicy('GET /v1/account/mfa-recovery'),async(request,reply)=>{if(!admitOrRefuse(reply,'publicReads','GET /v1/account/mfa-recovery',clientIpNetworkScope(sourceFor(request).ip)))return reply;return reply.send(await security.pendingMfaRecovery(request.authenticatedSession!));});
    api.post('/v1/account/mfa-recovery/cancel',credentialRoutePolicy('POST /v1/account/mfa-recovery/cancel'),async(request,reply)=>reply.send(await security.cancelPendingMfaRecovery(request.body,request.authenticatedSession!,sourceFor(request))));
    api.post('/v1/account/recovery-codes/regenerate',credentialRoutePolicy('POST /v1/account/recovery-codes/regenerate'),async(request,reply)=>reply.send(await security.regenerateRecoveryCodes(request.body,request.authenticatedSession!,sourceFor(request))));
    api.post('/v1/auth/passkeys/step-up/options',credentialRoutePolicy('POST /v1/auth/passkeys/step-up/options'),async(request,reply)=>reply.send(await security.beginPasskeyStepUp(request.body,request.authenticatedSession!,sourceFor(request))));
    api.post('/v1/auth/passkeys/step-up/complete',{...credentialRoutePolicy('POST /v1/auth/passkeys/step-up/complete'),bodyLimit:32768},async(request,reply)=>{
      const result=await security.completePasskeyStepUp(request.body,request.authenticatedSession!,sourceFor(request));
      reply.header('set-cookie',[sessionCookie(result.sessionToken,SESSION_IDLE_MAX_AGE_SECONDS),csrfCookie(result.response.csrf_token,SESSION_IDLE_MAX_AGE_SECONDS)]);
      return reply.send(result.response);
    });
    api.post('/v1/account/email-codes/off',credentialRoutePolicy('POST /v1/account/email-codes/off'),async(request,reply)=>{
      if(security.switchOffEmailCodes===undefined)throw new AuthFlowError('AUTH_CREDENTIALS_INVALID');
      return reply.send(await security.switchOffEmailCodes(request.body,request.authenticatedSession!,sourceFor(request)));
    });
    api.post('/v1/account/email-codes/on',credentialRoutePolicy('POST /v1/account/email-codes/on'),async(request,reply)=>{
      if(security.switchOnEmailCodes===undefined)throw new AuthFlowError('AUTH_CREDENTIALS_INVALID');
      return reply.send(await security.switchOnEmailCodes(request.body,request.authenticatedSession!,sourceFor(request)));
    });
    // A new passkey (0201): the light read for a notice on any page, "It was me" and "Remove it".
    api.get('/v1/account/new-passkeys',routePolicy('GET /v1/account/new-passkeys'),async(request,reply)=>{
      if(!admitOrRefuse(reply,'publicReads','GET /v1/account/new-passkeys',clientIpNetworkScope(sourceFor(request).ip)))return reply;
      if(security.newPasskeys===undefined)throw new AuthFlowError('AUTH_CREDENTIALS_INVALID');
      return reply.send(await security.newPasskeys(request.authenticatedSession!));
    });
    api.post('/v1/account/new-passkeys/trust',credentialRoutePolicy('POST /v1/account/new-passkeys/trust'),async(request,reply)=>{
      if(security.trustNewPasskey===undefined)throw new AuthFlowError('AUTH_CREDENTIALS_INVALID');
      await security.trustNewPasskey(request.body,request.authenticatedSession!,sourceFor(request));return reply.status(204).send();
    });
    api.post('/v1/account/new-passkeys/remove',credentialRoutePolicy('POST /v1/account/new-passkeys/remove'),async(request,reply)=>{
      if(security.removeNewPasskey===undefined)throw new AuthFlowError('AUTH_CREDENTIALS_INVALID');
      await security.removeNewPasskey(request.body,request.authenticatedSession!,sourceFor(request));return reply.status(204).send();
    });
    // No rotation: the session keeps its token, so the answer carries back the CSRF token the request was checked with.
    api.post('/v1/auth/passkeys/after-sign-in',credentialRoutePolicy('POST /v1/auth/passkeys/after-sign-in'),async(request,reply)=>{
      const grant=await security.grantPasskeyAfterSignIn(request.body,request.authenticatedSession!,sourceFor(request));
      const csrf=request.cookieRefresh?.csrfToken;
      if(csrf===undefined||csrf===null)throw new AuthFlowError('AUTH_CREDENTIALS_INVALID');
      return reply.send(StepUpResponseSchema.parse({status:'step_up_complete',csrf_token:csrf,step_up_grant:grant}));
    });
  }
  if(options.consumerWebAuthn!==undefined){
    const consumer=options.consumerWebAuthn;
    api.post("/v1/auth/passkeys/enrollment/options",{...routePolicy("POST /v1/auth/passkeys/enrollment/options"),bodyLimit:32768},async(request,reply)=>
      reply.send(await consumer.beginPasskeyEnrollment(request.body,sourceFor(request),request.authenticatedSession)));
    api.post("/v1/auth/passkeys/enrollment/complete",{...routePolicy("POST /v1/auth/passkeys/enrollment/complete"),bodyLimit:32768},async(request,reply)=>{
      const result=await consumer.completePasskeyEnrollment(request.body,sourceFor(request),request.authenticatedSession);
      if(result.status==='enrolled')return reply.send(PasskeyEnrollmentResponseSchema.parse(result));
      return completeAuthenticatedResponse(reply,result);
    });
    api.post("/v1/auth/passkeys/login/options",{...routePolicy("POST /v1/auth/passkeys/login/options"),bodyLimit:32768},async(request,reply)=>
      reply.send(await consumer.beginPasskeyLogin(request.body??{},sourceFor(request))));
    api.post("/v1/auth/passkeys/login/complete",{...routePolicy("POST /v1/auth/passkeys/login/complete"),bodyLimit:32768},async(request,reply)=>{
      const result=await consumer.completePasskeyLogin(request.body,sourceFor(request));
      return completeAuthenticatedResponse(reply,result);
    });
  }

  if (options.sessions !== undefined) {
    api.post("/v1/auth/login", credentialRoutePolicy("POST /v1/auth/login"), async (request, reply) => {
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown> : {};
      if (!passwordWithinRequestBound(body)) {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      if (typeof body.challenge_token === "string") {
        const result = await options.sessions!.completeLogin({
          challengeToken: body.challenge_token,
          code: typeof body.code === "string" ? body.code : ""
        }, sourceFor(request));
        return completeAuthenticatedResponse(reply,result,await rememberedDeviceCookies(options.sessions!,request,body.remember_device,result,sourceFor(request)));
      }
      // Auth API hardening 2026-10-09: with TURNSTILE_LOGIN_REQUIRED on, the password step carries a
      // single-use proof (action "login"). The service asks it after the per-source budget and before
      // the per-account budget, so proof-less bots can neither reach the password check nor spend the
      // account's sign-in budget (lock its owner out).
      const proof = options.turnstileLoginRequired === true
        ? () => requireTurnstileProof(options.turnstile, { token: turnstileTokenOf(body), action: "login" })
        : undefined;
      const result = await options.sessions!.beginLogin({
        email: typeof body.email === "string" ? body.email : "",
        password: typeof body.password === "string" ? body.password : ""
      }, sourceFor(request), proof);
      // Remember this device (0208): on a browser remembered for this account, the password alone finishes the sign-in.
      const deviceToken = exactCookie(request.headers.cookie, DEVICE_COOKIE_NAME);
      if (deviceToken !== null && options.sessions!.finishOnRememberedDevice !== undefined) {
        // A failure here only ever asks for the second step: the sign-in goes on exactly as on a browser never remembered.
        const finished = await options.sessions!.finishOnRememberedDevice({ challengeToken: result.challengeToken, deviceToken }, sourceFor(request))
          .catch((error: unknown) => { request.log.error({ err: error }, "REMEMBERED_DEVICE_CHECK_FAILED"); return null; });
        if (finished !== null) return completeAuthenticatedResponse(reply, finished);
      }
      return reply.status(202).send(LoginContinuationResponseSchema.parse({ status: result.status, challenge_token: result.challengeToken, available_methods:result.availableMethods??["totp"] }));
    });
    // Sign in with an emailed code (0200): the code to the sign-in address, then the six digits. Every refusal is the
    // login's AUTH_CREDENTIALS_INVALID, and a limit (the database's or the sign-in budget) MFA_RATE_LIMITED.
    api.post("/v1/auth/login/email-code/send", credentialRoutePolicy("POST /v1/auth/login/email-code/send"), async (request, reply) => {
      const body = parseRequest(EmailSignInCodeSendRequestSchema, request.body);
      if (options.sessions!.sendEmailCode === undefined) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      const sent = await options.sessions!.sendEmailCode({ challengeToken: body.challenge_token }, sourceFor(request));
      return reply.send(EmailSignInCodeSentResponseSchema.parse({ status: "code_sent", expires_at: sent.expiresAt.toISOString(),
        resend_after: sent.resendAfter === null ? null : sent.resendAfter.toISOString() }));
    });
    api.post("/v1/auth/login/email-code/complete", credentialRoutePolicy("POST /v1/auth/login/email-code/complete"), async (request, reply) => {
      const body = parseRequest(EmailSignInCodeCompleteRequestSchema, request.body);
      if (options.sessions!.completeEmailCodeLogin === undefined) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      const result = await options.sessions!.completeEmailCodeLogin({ challengeToken: body.challenge_token, code: body.code }, sourceFor(request));
      return completeAuthenticatedResponse(reply, result, await rememberedDeviceCookies(options.sessions!, request, body.remember_device, result, sourceFor(request)));
    });
    api.post("/v1/auth/logout", credentialRoutePolicy("POST /v1/auth/logout"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      await options.sessions!.logout(authenticated, sourceFor(request));
      reply.header("set-cookie", expiredCookies());
      return reply.status(204).send();
    });
    api.get("/v1/auth/sessions", routePolicy("GET /v1/auth/sessions"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      return reply.send({ sessions: await options.sessions!.listSessions(authenticated) });
    });
    api.delete<{ Params: { id: string } }>("/v1/auth/sessions/:id", credentialRoutePolicy("DELETE /v1/auth/sessions/{id}"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      const parsedSessionId = SessionIdSchema.safeParse(request.params.id);
      if (!parsedSessionId.success) return reply.status(404).send({ error: "NOT_FOUND" });
      const revoked = await options.sessions!.revokeSession(authenticated, parsedSessionId.data, sourceFor(request));
      if (!revoked) return reply.status(404).send({ error: "NOT_FOUND" });
      if (parsedSessionId.data === authenticated.session.session_id) reply.header("set-cookie", expiredCookies());
      return reply.status(204).send();
    });
    api.delete("/v1/auth/sessions", credentialRoutePolicy("DELETE /v1/auth/sessions"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      const revoked = await options.sessions!.revokeAllSessions(authenticated, sourceFor(request));
      reply.header("set-cookie", [...expiredCookies(), deviceCookie(null)]);
      return reply.send({ revoked });
    });
    // Remember this device (0208): Settings → Security shows how many, and forgets them all (this browser's cookie too).
    api.get("/v1/auth/remembered-devices", routePolicy("GET /v1/auth/remembered-devices"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      if (options.sessions!.countRememberedDevices === undefined) return reply.send(RememberedDevicesResponseSchema.parse({ remembered: 0 }));
      return reply.send(RememberedDevicesResponseSchema.parse({ remembered: await options.sessions!.countRememberedDevices(authenticated) }));
    });
    api.delete("/v1/auth/remembered-devices", credentialRoutePolicy("DELETE /v1/auth/remembered-devices"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      const forgotten = options.sessions!.forgetRememberedDevices === undefined ? 0
        : await options.sessions!.forgetRememberedDevices(authenticated, "FORGOTTEN", sourceFor(request));
      reply.header("set-cookie", deviceCookie(null));
      return reply.send(ForgottenRememberedDevicesResponseSchema.parse({ forgotten }));
    });
    // Age gate: the one-time check for accounts created before sign-up asked about age.
    api.get("/v1/auth/age-confirmation", routePolicy("GET /v1/auth/age-confirmation"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      if (options.sessions!.readAgeConfirmation === undefined) {
        return reply.status(503).send({ error: "AGE_CHECK_UNAVAILABLE", message: "AGE_CHECK_UNAVAILABLE" });
      }
      return reply.send({ status: await options.sessions!.readAgeConfirmation(authenticated) });
    });
    api.post("/v1/auth/age-confirmation", credentialRoutePolicy("POST /v1/auth/age-confirmation"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      if (options.sessions!.confirmAccountAge === undefined) {
        return reply.status(503).send({ error: "AGE_CHECK_UNAVAILABLE", message: "AGE_CHECK_UNAVAILABLE" });
      }
      // Only the ticked "I am 18 or over." box is accepted; the check is then recorded as passed.
      if (!AgeConfirmationRequestSchema.safeParse(request.body).success) {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      const source = sourceFor(request);
      const outcome = await options.sessions!.confirmAccountAge(authenticated, {
        passed: true,
        minAgeApplied: MIN_AGE,
        // The same recorded country as registration: the edge's, else the country gate's.
        countryCode: source.countryCode ?? null,
        ruleVersion: AGE_RULE_VERSION
      }, source);
      if (outcome === "passed") return reply.send({ outcome: "allowed" });
      /* "refused" is an account refused by an earlier date-of-birth check: it is frozen and has no live
         session, so it reads as one; the session cookies go. */
      if (outcome === "refused") reply.header("set-cookie", expiredCookies());
      return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
    });
    // Sensitive-data consent (V, 2026-09-29): read and give the one-time agreement.
    api.get("/v1/account/sensitive-data-consent", routePolicy("GET /v1/account/sensitive-data-consent"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      if (options.sessions!.readSensitiveDataConsent === undefined) return sensitiveDataConsentUnavailable(reply);
      return reply.send({ status: await options.sessions!.readSensitiveDataConsent(authenticated) });
    });
    api.post("/v1/account/sensitive-data-consent", credentialRoutePolicy("POST /v1/account/sensitive-data-consent"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      if (options.sessions!.recordSensitiveDataConsent === undefined) return sensitiveDataConsentUnavailable(reply);
      const body = SensitiveDataConsentRequestSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      const outcome = await options.sessions!.recordSensitiveDataConsent(authenticated, {
        noticeVersion: SENSITIVE_DATA_NOTICE_VERSION,
        locale: body.data.locale
      });
      if (outcome === "SESSION_NOT_FOUND") return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      return reply.send({ status: "given" });
    });
    api.post("/v1/auth/step-up", credentialRoutePolicy("POST /v1/auth/step-up"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown> : {};
      if (!passwordWithinRequestBound(body)) {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      // Side-by-side C9, controller ruling (h): a run target is NOT followed to its newest run. The grant stays bound to
      // the id the page sent and is echoed back exactly (no successor disclosed); the page acts on the run projection's
      // own run_ref, so after a re-admission it sends the newest run here and on the path alike.
      const authorization = body.authorization === undefined
        ? undefined
        : parseRequest(StepUpAuthorizationRequestSchema, body.authorization);
      const rotated = await options.sessions!.stepUp({
        session: authenticated,
        password: typeof body.password === "string" ? body.password : "",
        code: typeof body.code === "string" ? body.code : "",
        ...(authorization === undefined ? {} : { authorization:
          "target_run_id" in authorization ? {action:authorization.action,targetRunId:authorization.target_run_id}
            : "target_factor_id" in authorization ? {action:authorization.action,targetFactorId:authorization.target_factor_id}
            : "target_provider" in authorization ? {action:authorization.action,targetProvider:authorization.target_provider}
            : {action:authorization.action}
        })
      }, sourceFor(request));
      reply.header("set-cookie", [
        sessionCookie(rotated.sessionToken, SESSION_IDLE_MAX_AGE_SECONDS),
        csrfCookie(rotated.csrfToken, SESSION_IDLE_MAX_AGE_SECONDS)
      ]);
      return reply.send({
        status: "step_up_complete",
        csrf_token: rotated.csrfToken,
        ...(authorization === undefined
          || rotated.grantToken === undefined
          || rotated.grantExpiresAt === undefined
          ? {}
          : {step_up_grant:{...authorization,token:rotated.grantToken,expires_at:rotated.grantExpiresAt.toISOString()}})

      });
    });
    // An emailed code that confirms one everyday action (0201): a signed-in session asks for it, then types it. The session
    // is not rotated, so the answer carries back the CSRF token the request was checked with.
    api.post("/v1/auth/step-up/email-code/send", credentialRoutePolicy("POST /v1/auth/step-up/email-code/send"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      if (options.sessions!.sendEmailConfirmCode === undefined) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      const body = parseRequest(EmailConfirmCodeSendRequestSchema, request.body);
      const sent = await options.sessions!.sendEmailConfirmCode({ session: authenticated, authorization: body.authorization }, sourceFor(request));
      return reply.send(EmailConfirmCodeSentResponseSchema.parse({ status: "code_sent", expires_at: sent.expiresAt.toISOString(), resend_after: sent.resendAfter === null ? null : sent.resendAfter.toISOString() }));
    });
    api.post("/v1/auth/step-up/email-code/complete", credentialRoutePolicy("POST /v1/auth/step-up/email-code/complete"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(409).send({ error: "COOKIE_SESSION_REQUIRED" });
      if (options.sessions!.completeEmailConfirmCode === undefined) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      const body = parseRequest(EmailConfirmCodeCompleteRequestSchema, request.body);
      const done = await options.sessions!.completeEmailConfirmCode({ session: authenticated, code: body.code }, sourceFor(request));
      const csrf = request.cookieRefresh?.csrfToken;
      if (csrf === undefined || csrf === null) throw new AuthFlowError("AUTH_CREDENTIALS_INVALID");
      return reply.send(StepUpResponseSchema.parse({ status: "step_up_complete", csrf_token: csrf,
        step_up_grant: { ...done.authorization, token: done.grantToken, expires_at: done.grantExpiresAt.toISOString() } }));
    });
  }
  api.delete("/v1/account",credentialRoutePolicy("DELETE /v1/account"),async (request,reply)=>{
    const authenticated=request.authenticatedSession;
    if (authenticated===undefined) {
      return reply.status(409).send({ error:"COOKIE_SESSION_REQUIRED" });
    }
    const input=parseRequest(AccountErasureScheduleRequestSchema,request.body);
    if (options.accountErasure===undefined) {
      return reply.status(503).send({ error:"ACCOUNT_ERASURE_UNAVAILABLE" });
    }
    // C11.1 (R-16): the schedule request's source carries its mail language into the SCHEDULED row.
    const scheduled=await options.accountErasure.schedule({
      authenticated,grantToken:input.step_up_grant,
      source:sourceFor(request)
    });
    if (scheduled==="NOTIFICATION_CHANNEL_REQUIRED") {
      return reply.status(409).send({ error:"ACCOUNT_NOTIFICATION_CHANNEL_REQUIRED" });
    }
    if (scheduled===null || scheduled.status==="NONE" || scheduled.executeAt===undefined) {
      return reply.status(404).send({ error:"NOT_FOUND" });
    }
    if (options.billingErasure!==undefined) {
      try {
        await options.billingErasure.stop(authenticated.ownerRef);
      } catch {
        // The erasure is scheduled either way; the billing sweep repeats this renewal stop within minutes.
        console.error("[BILLING_ERASURE_STOP_PENDING]");
      }
    }
    return reply.status(202).send(AccountErasureStatusSchema.parse({
      status:scheduled.status,execute_at:scheduled.executeAt.toISOString(),
      cancellation_ref:scheduled.cancellationRef
    }));
  });
  api.get("/v1/account/erasure",routePolicy("GET /v1/account/erasure"),async (request,reply)=>{
    const authenticated=request.authenticatedSession;
    if (authenticated===undefined) {
      return reply.status(409).send({ error:"COOKIE_SESSION_REQUIRED" });
    }
    if (options.accountErasure===undefined) {
      return reply.status(503).send({ error:"ACCOUNT_ERASURE_UNAVAILABLE" });
    }
    const current=await options.accountErasure.current(authenticated);
    return reply.send(AccountErasureStatusSchema.parse(current.status==="NONE"
      ? { status:"NONE" }
      : { status:current.status,execute_at:current.executeAt!.toISOString(),
          cancellation_ref:current.cancellationRef! }
    ));
  });
  api.post(
    "/v1/account/erasure/cancel",
    credentialRoutePolicy("POST /v1/account/erasure/cancel"),
    async (request,reply)=>{
      const authenticated=request.authenticatedSession;
      if (authenticated===undefined) {
        return reply.status(409).send({ error:"COOKIE_SESSION_REQUIRED" });
      }
      if (options.accountErasure===undefined) {
        return reply.status(503).send({ error:"ACCOUNT_ERASURE_UNAVAILABLE" });
      }
      const input=parseRequest(AccountErasureCancelRequestSchema,request.body);
      // C11.2 (R-16): the cancel request's source carries its mail language into the CANCELLED row.
      if (!await options.accountErasure.cancel({
        authenticated,cancellationRef:input.cancellation_ref,source:sourceFor(request)
      })) {
        return reply.status(404).send({ error:"NOT_FOUND" });
      }
      return reply.send({ status:"CANCELLED" });
    }
  );
  api.post("/v1/account/export", credentialRoutePolicy("POST /v1/account/export"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const input = parseRequest(DataExportRequestSchema, request.body);
    if (options.dataExport === undefined) return reply.status(503).send({ error: "EXPORT_UNAVAILABLE" });
    const outcome = await options.dataExport.request({
      userId: authenticated.userId,
      sessionId: authenticated.session.session_id,
      grantToken: input.step_up_grant,
      locale: input.locale,
      source: sourceFor(request)
    });
    switch (outcome.kind) {
      case "ACCEPTED":
        return reply.status(202).send(DataExportStatusSchema.parse({
          status: "PREPARING", requested_at: outcome.requestedAt.toISOString()
        }));
      case "STEP_UP_INVALID": return reply.status(403).send({ error: "STEP_UP_REQUIRED" });
      case "EMAIL_REQUIRED": return reply.status(409).send({ error: "EXPORT_EMAIL_REQUIRED" });
      case "ERASING": return reply.status(409).send({ error: "EXPORT_ACCOUNT_ERASING" });
      case "HELD": return reply.status(409).send({ error: "EXPORT_ACCOUNT_HELD" });
      case "IN_PROGRESS": return reply.status(409).send({ error: "EXPORT_IN_PROGRESS" });
      case "RATE_LIMITED": return reply.status(429).header("retry-after", String(outcome.retryAfterSeconds))
        .send({ error: "EXPORT_RATE_LIMITED" });
      default: return exhaustive(outcome);
    }
  });
  api.get("/v1/account/export", routePolicy("GET /v1/account/export"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (options.dataExport === undefined) return reply.status(503).send({ error: "EXPORT_UNAVAILABLE" });
    return reply.send(DataExportStatusSchema.parse(await options.dataExport.status(authenticated.userId)));
  });
  api.post("/v1/account/export/download", credentialRoutePolicy("POST /v1/account/export/download"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const input = parseRequest(DataExportDownloadRequestSchema, request.body);
    if (options.dataExport === undefined) return reply.status(503).send({ error: "EXPORT_UNAVAILABLE" });
    const result = await options.dataExport.download(authenticated.userId, input.token, sourceFor(request));
    switch (result.kind) {
      case "OK": return reply.status(200).header("content-type", "application/zip")
        .header("content-disposition", `attachment; filename="${result.filename}"`)
        .header("cache-control", "no-store").send(result.bytes);
      case "WRONG_ACCOUNT": return reply.status(403).send({ error: "EXPORT_WRONG_ACCOUNT" });
      case "INVALID": return reply.status(404).send({ error: "EXPORT_LINK_INVALID" });
      case "HELD": return reply.status(409).send({ error: "EXPORT_ACCOUNT_HELD" });
      case "UNAVAILABLE": return reply.status(503).send({ error: "EXPORT_UNAVAILABLE" });
      default: return exhaustive(result);
    }
  });
  api.post("/v1/account/removal-notice/take", credentialRoutePolicy("POST /v1/account/removal-notice/take"), async (request, reply) => {
    const ownerRef = ownershipFor(request).ownerRef;
    const access = options.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS;
    return reply.send(RemovalNoticeTakeSchema.parse({
      notice: ownerRef === null ? false : await access.takeRemovalNotice(ownerRef)
    }));
  });
  // V4 account memory (owner rulings N7 and N11, migration 0131). The account is the signed-in one (the cookie session:
  // `auth: "user"` admits nothing else), so a write can only ever touch the caller's own rows; the run routes below are
  // owner-scoped in the database too. No admission scope, as every account self route: storage is one row per account
  // (the level) or per owned debate (a visit, a dig), so it cannot grow past what the account owns.
  // Plan 2026-10-30 dig-model revision W3-2 (owner Q-D1): where the parent map's places hang, read from the parent's
  // story the way the map reads it; null when the parent has no story yet (every point then hangs under the question).
  const digPathIndexFor = async (request: AskerOfRequest, parentRunId: string,
    readAnswer = () => readOwnerRunAnswer(options, parentRunId, request.session, ownershipFor(request))): Promise<DigPathIndex | null> => {
    if (options.stories === undefined) return null;
    const ownership = ownershipFor(request);
    const answer = await readAnswer();
    if (answer === null) return null;
    const story = await options.stories.readStory({ answerId: answer.answer_id, answerVersion: answer.answer_version, ownership });
    const paths = story?.body?.short.paths;
    return paths === undefined ? null : digPathIndexOf(paths);
  };
  /**
   * The end game, stage 1: whether the first debate a dig may change has an end game, so its figure plans that answer written again. `page`: the
   * public page the dig is on, or the page its private copy is of; asked then of the page's FIRST debate (the run the publication is of), never
   * of the debate the dig hangs under. Without a page, of the root of the dig's own parent. It only feeds the price estimate, so a read that
   * fails, or a page just admitted whose first debate is not found, never fails the dig: it reads as none (today's figure), told once by its
   * recorded code, no text and no id.
   */
  type DigRootAsked = Readonly<{ page: string } | { parentRunId: string }>;
  const tellDigRootUnread = (diagnostic: string): void =>
    console.error(JSON.stringify({ event: "api.dig.root_result_unread", diagnostic }));
  const digRootHasEndGame = async (of: DigRootAsked): Promise<boolean> => {
    if (options.digModel?.readDigRootHasEndGame === undefined) return false;
    try {
      const runId = "page" in of ? await options.publicFlags?.repository.readTarget(of.page) ?? null : of.parentRunId;
      if (runId === null) { tellDigRootUnread("PAGE_FIRST_DEBATE_NOT_FOUND"); return false; }
      return await options.digModel.readDigRootHasEndGame(runId);
    } catch (error) {
      tellDigRootUnread(apiOperationalErrorDiagnostic(error));
      return false;
    }
  };
  /**
   * The public page a dig from the person's own map joins: their published debate's, or the page that shows their dig; null when the run is on
   * none, and when the debate is theirs and holds a private dig of theirs: every dig from there then stays private, as any dig of a private
   * debate. Rejects when either cannot be read.
   */
  const publicTreeOfOwnMap = async (ownerRef: string | undefined, parentRunId: string): Promise<PublicTreeOfRun | null> => {
    const tree = await options.publicTree?.tree.readTreeOfRun(parentRunId) ?? null;
    return tree === null || (ownerRef !== undefined && await options.publicTree!.ownPage.holdsPrivateDig(ownerRef, parentRunId)) ? null : tree;
  };
  /**
   * Whose first debate the room read of a dig from the person's own map asks, as the ask of the same dig does: the page's when the parent is on a
   * public page (`publicParentOf`) or is a dig on the person's private copy of one, else the parent's own. Where the parent stands could not
   * be read: its own, as before, told by the same event.
   */
  const digRootAskedOf = async (ownerRef: string, parentRunId: string): Promise<DigRootAsked> => {
    if (options.digModel?.readDigRootHasEndGame === undefined) return { parentRunId };
    try {
      const tree = await publicTreeOfOwnMap(ownerRef, parentRunId);
      if (tree !== null) return { page: tree.publication_ref };
      const held = options.privateCopy?.offered === true ? await privateCopyParentOf(options.privateCopy, ownerRef, parentRunId) : null;
      return held?.kind === "MINE" ? { page: held.dig.publication_ref } : { parentRunId };
    } catch (error) {
      tellDigRootUnread(apiOperationalErrorDiagnostic(error));
      return { parentRunId };
    }
  };
  // W3-8: each refusal of a dig no page sends has its own code, so the page can say which one it was. An open point that is gone from the
  // answer is one too: the page is older than the answer, and says so.
  const malformedDig = (reason: Extract<DigAdmission, { kind: "MALFORMED" }>["reason"]): RouteAnswer => {
    switch (reason) {
      case "FREE_PICKS_OVER":
        return { status: 400, body: DigFreePicksMaxSchema.parse({ error: DIG_FREE_PICKS_MAX, message: DIG_FREE_PICKS_MAX, picks_max: FREE_DIG_PICKS_MAX }) };
      case "PICKS_NOT_ON_ONE_PATH": return { status: 400, body: DigPicksOnePathSchema.parse({ error: DIG_PICKS_ONE_PATH, message: DIG_PICKS_ONE_PATH }) };
      case "OPEN_POINT_GONE": return { status: 400, body: DigOpenPointGoneSchema.parse({ error: DIG_OPEN_POINT_GONE, message: DIG_OPEN_POINT_GONE }) };
      default: return exhaustive(reason);
    }
  };
  // W3-2: a dig's admission (./dig-admission.ts) before anything is charged; the path its places share when the ask may go
  // on (W3-7: its picks are kept on it), else the refusal to send. Another
  // account's parent is the closed 404; a parent at the deepest level 409 DIG_TOO_DEEP; picks the page never sends
  // (more than Free combines, or from more than one path) a 400 with its own code (W3-8: DIG_FREE_PICKS_MAX, DIG_PICKS_ONE_PATH), and so is an
  // open point the answer in force does not show (DIG_OPEN_POINT_GONE). `openPoint`: the one the dig starts from, by its references alone.
  // V4 start step, Task 56: the refusal is answered as data (askAsOwner's, shared with the carry-on), never sent here.
  const digRefusal = async (request: AskerOfRequest, parent: AskParent,
    settings: Pick<AskRequest, "plan_tier" | "composition_budget_tier" | "depth_params">
  ): Promise<Readonly<{ refused: RouteAnswer }> | Readonly<{ positionRef: string | null; level?: number; openPoint?: DugOpenPoint }>> => {
    const digModel = options.digModel;
    if (digModel === undefined) return { positionRef: null };
    const ownerRef = request.authenticatedSession?.ownerRef;
    if (ownerRef === undefined) return { refused: { status: 404, body: { error: "RUN_NOT_FOUND" } } };
    const decided = await decideRoomSettingsAndPlan(settings, ownerRef, options.askBilling);
    // The parent's answer in force, read at most once: for its paths, and for the open point of it the dig starts from.
    let answerRead: Promise<Answer | null> | undefined;
    const parentAnswer = () => answerRead ??= readOwnerRunAnswer(options, parent.parent_run_id, request.session, ownershipFor(request));
    const admission = await admitDig({ ownerRef, parent, free: decided.settings.plan_tier === "free" }, {
      readDigLevel: (owner, runId) => digModel.readDigLevel(owner, runId),
      readPathIndex: (_owner, runId) => digPathIndexFor(request, runId, parentAnswer),
      readOpenPoint: async (_owner, _runId, place) => {
        const answer = await parentAnswer();
        return answer?.end_game === undefined || answer.end_game_version === undefined ? null : openPointAt(answer.end_game, answer.end_game_version, place);
      }
    });
    switch (admission.kind) {
      case "ADMIT": {
        // The narrower point an earlier dig left open is marked too, when the answer in force lists that very point; where it does not, the dig
        // starts without the mark. An answer that cannot be read ends here without the mark too, but only on a site that composes no stories:
        // with stories the admission above has already read that same answer for the parent's paths, and its failure refused the dig there.
        const leftOpenOn = openPointPathDug(parent);
        const answer = leftOpenOn === null ? null : await parentAnswer().catch(() => null);
        const openPoint = admission.openPoint ?? (leftOpenOn === null || answer === null ? null : openPointOnPath(answer, leftOpenOn));
        return { positionRef: admission.positionRef, level: admission.parentLevel + 1,
          ...(openPoint === null ? {} : { openPoint: Object.freeze({ version: openPoint.version, ref: openPoint.ref }) }) };
      }
      case "NOT_FOUND": return { refused: { status: 404, body: { error: "RUN_NOT_FOUND" } } };
      case "TOO_DEEP":
        return { refused: { status: 409, body: DigTooDeepSchema.parse({ error: DIG_TOO_DEEP, message: DIG_TOO_DEEP, level_max: DIG_LEVEL_MAX }) } };
      case "MALFORMED": return { refused: malformedDig(admission.reason) };
      default: return exhaustive(admission);
    }
  };
  // The person's plan and whether new starts wait for a reset, as a quick look on their own plan (W4-4's read, shared with a public report's press).
  const roomOfPerson = async (request: AskerOfRequest, ownerRef: string): Promise<Readonly<{ planId: string | null; waitsForReset: boolean }>> => {
    if (options.askRoom === undefined) return { planId: null, waitsForReset: false };
    const view = await admissionView();
    const decided = await decideRoomSettingsAndPlan({ plan_tier: "premium", composition_budget_tier: "low",
      depth_params: roomDepthParams(AskRoomQuerySchema.parse({ plan_tier: "premium", composition_budget_tier: "low", depth: "1" })) }, ownerRef, options.askBilling);
    const roomPlan = debateShapePlanKeyOf(decided.planId, decided.settings.plan_tier);
    const room = await options.askRoom.readRoom({ access: ownershipFor(request), ...(view.registerVersion === undefined ? {} : { registerVersion: view.registerVersion }),
      settingsClass: runSettingsClassOfAsk(normaliseAskForDebateShape(decided.settings, view.debateShapePolicy ?? null, roomPlan,
        view.lengthGuidancePolicy ?? null), view.previewProviderTestConfig, roomPlan) });
    return { planId: room.planId, waitsForReset: room.newStarts === "BLOCKED_UNTIL_RESET" };
  };
  // V4 start step, Task 56b (owner answer Q20 B): the publication a debate is the public root of, as the report route reads it; null for a
  // private debate and for a dig (a dig's report is its investigation's).
  const publicRootOf = async (runId: string): Promise<string | null> => {
    const tree = await options.publicTree?.tree.readTreeOfRun(runId);
    return tree === null || tree === undefined || tree.dig_update_id !== null ? null : tree.publication_ref;
  };
  // Task 56b: whether a press on the person's OWN public debate is its first report (none written or being written, theirs or a
  // visitor's), which then uses the kept reserve instead of waiting for the reset. Asked only while new starts wait. False without the
  // counts (today's rule) and for anyone but the debate's owner, decided as the owner routes decide it (`investigationReports.owns`).
  const ownFirstReportLeft = async (ownerRef: string, runId: string, publicationRef: string): Promise<boolean> => {
    const reports = options.investigationReports;
    if (reports === undefined || options.ownClosings === undefined || !(await reports.owns(ownerRef, runId))) return false;
    const own = await ownClosingsOf({ ownerRef, runId, publicationRef }, { reports: reports.reports, ownClosings: options.ownClosings });
    return own !== null && ownFirstClosingLeft(own);
  };
  // Decision 13: the public debate a run's report belongs to: the debate itself once it is public, or the public debate an allowed dig
  // of it was dug on (a dig on a public debate lives on the publication, never in an investigation of its own). `rootRunId`: the public
  // debate's own run, which decides whether a press is its owner's first report; null when it cannot be read (the press is then not the
  // owner's first). Null for a private debate, and for a dig not allowed onto the page (kept private, or still checked).
  const publicReportTreeOf = async (runId: string): Promise<Readonly<{ publicationRef: string; rootRunId: string | null }> | null> => {
    const tree = await options.publicTree?.tree.readTreeOfRun(runId);
    if (tree === null || tree === undefined) return null;
    if (tree.dig_update_id === null) return Object.freeze({ publicationRef: tree.publication_ref, rootRunId: runId });
    const root = await options.publicFlags?.repository.readTarget(tree.publication_ref) ?? null;
    return Object.freeze({ publicationRef: tree.publication_ref, rootRunId: root });
  };
  // Task 56b: the same rule on the public page, where the presser names the publication: its debate is 0151's read of the run the
  // publication is of (the flag route's `readTarget`); without that read the press is a stranger's, as today.
  const ownFirstReportLeftOnPage = async (ownerRef: string, publicationRef: string): Promise<boolean> => {
    if (options.ownClosings === undefined || options.publicFlags === undefined) return false;
    const runId = await options.publicFlags.repository.readTarget(publicationRef);
    return runId !== null && await ownFirstReportLeft(ownerRef, runId, publicationRef);
  };
  /** The settings a dig's admission reads its plan from before Start: the quick look on the person's own plan (roomOfPerson). */
  const digLookSettings = () => Object.freeze({ plan_tier: "premium" as const, composition_budget_tier: "low" as const,
    depth_params: roomDepthParams(AskRoomQuerySchema.parse({ plan_tier: "premium", composition_budget_tier: "low", depth: "1" })) });
  // Decision 13: the page a dig names. `public_parent` is a stranger's (the page is all they know); a `parent` the person owns goes public-side once that debate is public, or is an allowed contribution,
  // unless that debate holds a private dig of theirs (`publicTreeOfOwnMap`). `public_parent` is never touched by that: it is how the author digs publicly.
  const publicParentOf = async (ask: AskRequest, ownerRef: string | undefined): Promise<PublicDigParent | null> => {
    if (options.publicTree === undefined) return null;
    if (ask.public_parent !== undefined) return ask.public_parent;
    if (ask.parent === undefined) return null;
    const tree = await publicTreeOfOwnMap(ownerRef, ask.parent.parent_run_id);
    if (tree === null) return null;
    return { public_ref: tree.publication_ref, ...(tree.dig_update_id === null ? {} : { dig_ref: tree.dig_update_id }), places: ask.parent.places, mode: ask.parent.mode,
      ...(ask.parent.picks === undefined ? {} : { picks: ask.parent.picks }) };
  };
  /** Whether the person's own page of their published debate holds a private dig of theirs; "UNREAD": it cannot be told now. */
  const privateDigHeld = async (ownerRef: string, runId: string): Promise<boolean | "UNREAD"> => {
    try {
      return await options.publicTree?.ownPage.holdsPrivateDig(ownerRef, runId) ?? "UNREAD";
    } catch (error) {
      console.error(JSON.stringify({ event: "api.dig.own_page_unread", diagnostic: apiOperationalErrorDiagnostic(error) }));
      return "UNREAD";
    }
  };
  /**
   * The end game, stage 2 (Rulings 139, 140, 197): a dig that names one open point of the person's own PUBLISHED debate, and which side it is on, from
   * the store and the page as anyone reads it, never from what the ask says (./dig-admission.ts `openPointSideOf`). `point` and `own`: that point
   * and the answer it stands in, as the owner alone reads them. NOT_ASKED for every other dig, which reads nothing here. NO_PAGE, with the page's own
   * `publicationRef`: no second try reads that page (`publicPageGoneAnswer`). A page a newer release made rejects as its read does, and so does the
   * person's own answer one made (the owner, 25 December), since no second try here reads it.
   */
  type OpenPointAsked = Readonly<{ side: OpenPointSide; point: OpenPoint | null; own: Readonly<{ endGame: EndGame; version: string }> | null; publicationRef?: string }>;
  const openPointAsked = async (request: AskerOfRequest, parent: Pick<AskParent, "parent_run_id" | "places" | "picks">): Promise<OpenPointAsked> => {
    const notAsked: OpenPointAsked = Object.freeze({ side: "NOT_ASKED", point: null, own: null });
    const ownerRef = request.authenticatedSession?.ownerRef;
    const store = options.publicTree;
    const place = parent.places.length === 1 && parent.picks === undefined ? parseEndGamePlace(parent.places[0]!) : null;
    if (place === null || ownerRef === undefined || store === undefined) return notAsked;
    const tree = await store.tree.readTreeOfRun(parent.parent_run_id);
    if (tree === null || tree.dig_update_id !== null) return notAsked;
    const answer = await withNewerReleaseFallback(
      () => readOwnerRunAnswer(options, parent.parent_run_id, request.session, ownershipFor(request)),
      () => options.application.readRunReleaseKey?.(parent.parent_run_id) ?? Promise.resolve(null),
      options.releaseKey,
      { route: "a dig on an open point", id: parent.parent_run_id }
    ).catch((error: unknown) => {
      if (error instanceof MadeByNewerReleaseError) throw error;
      return "UNREAD" as const;
    });
    if (answer === "UNREAD") return Object.freeze({ side: "UNREAD", point: null, own: null });
    const own = answer?.end_game === undefined || answer.end_game_version === undefined ? null : Object.freeze({ endGame: answer.end_game, version: answer.end_game_version });
    if (own === null) return Object.freeze({ side: "GONE", point: null, own });
    const holds = await privateDigHeld(ownerRef, parent.parent_run_id);
    // "Try again" only for what may pass: a page that is not there to be read (null) is no such fault, nor is a newer release's.
    const page = holds !== false ? "UNREAD" : await store.readPublicDebate(tree.publication_ref, { sayUnavailable: true }).catch((error: unknown) => {
      if (error instanceof MadeByNewerReleaseError) throw error;
      if (!(error instanceof PublicDebateUnavailableError)) console.error(JSON.stringify({ event: "api.dig.public_page_unread", diagnostic: apiOperationalErrorDiagnostic(error) }));
      return "UNREAD" as const;
    });
    return Object.freeze({ side: openPointSideOf(own.endGame, own.version, page, place, holds),
      point: openPointAt(own.endGame, own.version, place), own, publicationRef: tree.publication_ref });
  };
  /** The person's own answer as their page is given it: on a published debate each open point says its side (`digSidesOf`); any other answer as it is. */
  const withDigSides = async (request: AskerOfRequest, answer: Answer): Promise<Answer> => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    const store = options.publicTree;
    const endGame = answer.end_game;
    if (ownerRef === undefined || store === undefined || endGame?.open.some((item) => item.dig !== undefined) !== true) return answer;
    try {
      const tree = await store.tree.readTreeOfRun(answer.run_ref);
      if (tree === null || tree.dig_update_id !== null) return answer;
      const holds = await privateDigHeld(ownerRef, answer.run_ref);
      const page = holds === false ? await store.readPublicDebate(tree.publication_ref) : null;
      return { ...answer, end_game: digSidesOf(endGame, page?.end_game ?? null, holds === false && page === null ? "UNREAD" : holds) };
    } catch (error) {
      console.error(JSON.stringify({ event: "api.dig.own_page_unread", diagnostic: apiOperationalErrorDiagnostic(error) }));
      return { ...answer, end_game: digSidesOf(endGame, null, "UNREAD") };
    }
  };
  /**
   * Migration 0301: a text of the owner's own debate that its public page never showed, on its way to that page. Where details were taken out
   * of the page before it was published, the text is used only when it says none of them; any doubt, or a read that fails, and it is not there.
   */
  const forThePage = async (request: AskerOfRequest, runId: string, publicationRef: string, text: string | null): Promise<string | null> => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    const versions = options.cleanedVersions;
    if (text === null || versions === undefined || !await versions.tookDetailsOut(publicationRef)) return text;
    return ownerRef !== undefined && await versions.mayGoOnPage({ ownerRef, runId }, publicationRef, text) ? text : null;
  };
  const linkedCards = options.linkedPublicCards ?? LINKED_PUBLIC_CARDS_OFFERED;
  /**
   * What a page's read says of the cards under its main question, for a page that says it reads them (`READS_CARDS_QUERY`): which are being dug
   * now, and whether several may be linked. A page that does not say so gets the read without a member it would refuse; one that does not say it
   * knows open points as such places (`READS_OPEN_POINTS_QUERY`) is told of none, nor of where a dig on one starts. `standsStill`: the
   * author's own page that holds a private dig, which is told neither: both speak of the public page as it is now.
   */
  const readsOpenPoints = (request: Readonly<{ query: unknown }>): boolean =>
    (request.query as Readonly<Record<string, unknown>> | null)?.[READS_OPEN_POINTS_QUERY] === "1";
  const withCardsFor = async <T extends PublicDebate | OwnerPublicChanges>(request: Readonly<{ query: unknown }>, publicationRef: string, debate: PublicDebate, given: T, standsStill = false): Promise<T> => {
    const read = "end_game" in given && !readsOpenPoints(request) ? withoutOpenPlaces(given) as T : given;
    if ((request.query as Readonly<Record<string, unknown>> | null)?.[READS_CARDS_QUERY] !== "1") return withoutCards(read);
    if (standsStill) return read;
    const held = heldCardsOf(debate, await options.publications?.readPublicCards?.(publicationRef) ?? null, readsOpenPoints(request));
    return { ...read, ...(held === undefined ? {} : { held_cards: held }), ...(linkedCards ? { cards_link: true } : {}) };
  };
  /** One card adds one path: refused before anything is charged, while someone digs it or once its path was added; of several cards, which. */
  const cardTakenAnswer = (state: PublicCardTaken, place?: string): Readonly<{ status: 409; body: Readonly<Record<string, unknown>> }> => {
    const code = state === "DIGGING" ? "PUBLIC_DIG_CARD_DIGGING" : "PUBLIC_DIG_CARD_DUG";
    return { status: 409, body: PublicDebateRefusedSchema.parse({ error: code, message: code, ...(place === undefined ? {} : { card: place }) }) };
  };
  /** A dig that names an open point by the server's own name for it (`namesServerMadePlace`): answered as a place that is no path of the page. */
  const serverMadePlaceAnswer = (): RouteAnswer =>
    ({ status: 400, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" }) });
  /** A dig that finds no page to land on. The cause goes beside the code the refusal always had, so a page from before the causes still reads the refusal it knows. */
  const publicPageNotFound = (cause: Extract<PublicDigAdmission, { kind: "NOT_FOUND" }>["cause"]): RouteAnswer => ({ status: 404,
    body: cause === undefined ? { error: "RUN_NOT_FOUND" } : PublicDigNotFoundSchema.parse({ error: "RUN_NOT_FOUND", message: cause }) });
  /** Whether the page is under review, for the cause of a page that is not there (`notFoundCause`). */
  const underReviewPort = () => (options.publications?.isUnderReview === undefined ? {} : { isUnderReview: (ref: string) => options.publications!.isUnderReview!(ref) });
  /** An open point of a published debate whose page is not there to be read (`openPointAsked`, NO_PAGE): answered as any other dig of that page is. */
  const publicPageGoneAnswer = async (publicationRef: string): Promise<RouteAnswer> =>
    publicPageNotFound((await notFoundCause({ public_ref: publicationRef }, { tree: options.publicTree!.tree, ...underReviewPort() })).cause);
  // V4 start step, Task 56: the refusal is answered as data (askAsOwner's, shared with the carry-on), never sent here.
  // `openPoint`: the open point of the debate's owner's own answer the dig names (`openPointAsked`), theirs alone; "PAGE": a dig from the public
  // page, anybody's, whose place counts the page's own list and nobody's own answer; absent, every such place is gone. `readCopy`: beside "PAGE",
  // for a dig kept private, the person's own copy, whose list a place counts that the page has no point at.
  const publicDigRefusal = async (request: AskerOfRequest, parent: PublicDigParent,
    settings: Pick<AskRequest, "plan_tier" | "composition_budget_tier" | "depth_params" | "parent" | "public_parent">, openPoint: OpenPoint | "PAGE" | null = null,
    readCopy?: () => Promise<PublicDebate | null>
  ): Promise<Readonly<{ refused: RouteAnswer }> | Readonly<{ admission: Extract<PublicDigAdmission, { kind: "ADMIT" }>; page: PublicDebate | null }>> => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    const store = options.publicTree;
    if (ownerRef === undefined || store === undefined) return { refused: { status: 404, body: { error: "RUN_NOT_FOUND" } } };
    const decided = await decideRoomSettingsAndPlan(settings, ownerRef, options.askBilling);
    // A path left out before Start is on the debate's owner's own map only: its question is read from their stored answer, with the asking
    // person's own access (anyone else reads nothing), and only for a dig from that map (`parent`, never a public page's `public_parent`).
    const ownMap = settings.public_parent === undefined ? settings.parent : undefined;
    const leftOutText = ownMap === undefined ? undefined : async (place: string): Promise<string | null> => forThePage(request, ownMap.parent_run_id, parent.public_ref,
      (await options.application.readRunAnswer(ownMap.parent_run_id, request.session, ownershipFor(request)))?.branches?.more.find((item) => item.more_id === place)?.question ?? null);
    let page: PublicDebate | null = null;
    const admission = await admitPublicDig({ parent, free: decided.settings.plan_tier === "free" },
      { tree: store.tree, linkedCards, readPublicDebate: async (ref) => (page = await store.readPublicDebate(ref)), ...(leftOutText === undefined ? {} : { leftOutText }),
        ...(openPoint === null ? {} : openPoint === "PAGE" ? { pageOpenPoints: true as const, ...(readCopy === undefined ? {} : { readCopy }) }
          : { readOwnOpenPoint: async () => openPoint }),
        ...underReviewPort() });
    switch (admission.kind) {
      case "ADMIT": {
        // A spent pool starts no dig on someone else's debate: nothing joins and nothing waits in line on their page.
        if ((await roomOfPerson(request, ownerRef)).waitsForReset) {
          return { refused: { status: 409, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_WAITS_FOR_RESET", message: "PUBLIC_DEBATE_WAITS_FOR_RESET" }) } };
        }
        return { admission, page };
      }
      case "NOT_FOUND": return { refused: publicPageNotFound(admission.cause) };
      case "TOO_DEEP": return { refused: { status: 409, body: DigTooDeepSchema.parse({ error: DIG_TOO_DEEP, message: DIG_TOO_DEEP, level_max: DIG_LEVEL_MAX }) } };
      case "NEEDS_A_PATH": return { refused: { status: 400, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DIG_NEEDS_A_PATH",
        message: admission.cause ?? "PUBLIC_DIG_NEEDS_A_PATH" }) } };
      case "CARD_TAKEN": return { refused: cardTakenAnswer(admission.state, admission.place) };
      case "MALFORMED": return { refused: malformedDig(admission.reason) };
      default: return exhaustive(admission);
    }
  };
  const accountMemoryOrRefuse = (reply: FastifyReply): AccountMemoryStore | null => {
    if (options.accountMemory !== undefined) return options.accountMemory;
    void reply.status(503).send({ error: "ACCOUNT_MEMORY_UNAVAILABLE", message: "ACCOUNT_MEMORY_UNAVAILABLE" });
    return null;
  };
  const accountMemoryMalformed = (reply: FastifyReply) =>
    reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
  api.get("/v1/account/reading-level", routePolicy("GET /v1/account/reading-level"), async (request, reply) => {
    const ownerRef = ownershipFor(request).ownerRef;
    if (ownerRef === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const memory = accountMemoryOrRefuse(reply);
    if (memory === null) return reply;
    return reply.send(ReadingLevelStateSchema.parse({ reading_level: await memory.readReadingLevel(ownerRef) }));
  });
  api.post("/v1/account/reading-level", credentialRoutePolicy("POST /v1/account/reading-level"), async (request, reply) => {
    const ownerRef = ownershipFor(request).ownerRef;
    if (ownerRef === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const body = ReadingLevelSaveRequestSchema.safeParse(request.body);
    if (!body.success) return accountMemoryMalformed(reply);
    const memory = accountMemoryOrRefuse(reply);
    if (memory === null) return reply;
    try {
      return reply.send(ReadingLevelStateSchema.parse({ reading_level: await memory.saveReadingLevel(ownerRef, body.data.reading_level) }));
    } catch (error) {
      if (error instanceof AccountMemoryInputError) return accountMemoryMalformed(reply);
      throw error;
    }
  });
  // V4 start step
  // Task 39e (saved questions spec 2026-11-04 §3.12, §3.14): the five routes of the questions not started yet. What only the request
  // knows is read here as POST /v1/asks and the step before Start read it: the account from the session, the preview's team rule, the
  // data consent, and the one binding Next derives (startStepBindingOf) under the active version, less its version.
  // Settings' "Help us improve" (0235): the signed-in person's own switch, never another account's.
  registerImproveSettingRoutes(api, {
    routePolicy: (route) => routePolicy(route),
    credentialRoutePolicy: (route) => credentialRoutePolicy(route),
    application: options.improveSetting,
    sessionOf: (request) => request.authenticatedSession,
    sourceFor: (request) => sourceFor(request)
  });
  /** Whether an AI may be asked for this account with nobody there: the site's own rule on who may, and the data consent as it stands now. */
  const mayAskAlone = async ({ userId }: Readonly<{ userId: string }>): Promise<boolean> =>
    previewAskAdmits(previewConfig, options.previewTeamUserIds, options.previewAsksOpen, userId)
    && options.sessions?.readSensitiveDataConsent !== undefined && await options.sessions.readSensitiveDataConsent({ userId }) === "given";
  /** The answers the AIs give before Start, kept on the account as they come, and whose they are. */
  const startKeeping = createStartKeeping({ savedQuestions: options.savedQuestions,
    mayAskAlone: async (caller) => await mayAskAlone(caller)
      && (options.activeAccountOf === undefined || await options.activeAccountOf(caller.ownerRef) === caller.userId),
    readPersonPool: options.askRoom?.readPersonPool?.bind(options.askRoom),
    bindingOf: async (ownerRef) => startStepBindingOf({ ownerRef, askBilling: options.askBilling, registerVersion: (await admissionView()).registerVersion }) });
  /**
   * Whether a question read at Next will be public, by the rule Start reads (askTextGoesPublic): a new question, on the plan its binding
   * decided; the page shows the Free notice to every Free person before Start, and Start refuses a Free question sent without it.
   */
  const nextTextGoesPublic = (planKey: string): boolean => askTextGoesPublic({ newQuestion: true, publicPages: options.publicTree !== undefined,
    freePlan: planKey === "free", noticeShown: true, joinsPublicDebate: false, serverCarryOn: false });
  const callerOfAsker = (asker: AuthenticatedSession) => Object.freeze({ ownerRef: asker.ownerRef, userId: asker.userId });
  registerSavedQuestionRoutes(api, {
    created: (checkRef) => { options.startStep?.copyMade?.(checkRef); },
    routePolicy: (route) => routePolicy(route),
    service: options.savedQuestions,
    callerOf: (request) => request.authenticatedSession === undefined ? null
      : Object.freeze({ ownerRef: request.authenticatedSession.ownerRef, userId: request.authenticatedSession.userId }),
    teamAdmits: (request) => previewAskAdmits(previewConfig, options.previewTeamUserIds, options.previewAsksOpen, request.authenticatedSession?.userId),
    consentGiven: async (request) => request.authenticatedSession !== undefined && options.sessions?.readSensitiveDataConsent !== undefined
      && await options.sessions.readSensitiveDataConsent(request.authenticatedSession) === "given",
    bindingOf: async (caller) => {
      const binding = await startStepBindingOf({ ownerRef: caller.ownerRef, askBilling: options.askBilling,
        registerVersion: (await admissionView()).registerVersion });
      return binding === null ? null : Object.freeze({ ownerScope: binding.ownerScope, planKey: binding.planKey });
    },
    edgeCountry: (request) => edgeCountry(request.headers)
  });
  // Purpose-bound account phone profile and optional recovery email.
  const profileSession = (authenticated: AuthenticatedSession): ProfileSession => ({
    userId: authenticated.userId, sessionId: authenticated.session.session_id, tokenHash: authenticated.tokenHash
  });
  const profileRefusal = (reply: FastifyReply, error: unknown) => {
    if (error instanceof AccountProfileError || error instanceof RecoveryEmailError)
      return reply.status(error.code === "STEP_UP_REQUIRED" ? 403 : error.code === "LINK_EXPIRED" ? 410 : 400).send({
        error: error.code
      });
    throw error;
  };
  api.get("/v1/account/profile", routePolicy("GET /v1/account/profile"), async (request, reply) => {
    if (options.accountProfile === undefined)
      return reply.status(503).send({
        error: "ACCOUNT_PROFILE_UNAVAILABLE"
      });
    const result = await options.accountProfile.phoneProfile(profileSession(request.authenticatedSession!),sourceFor(request));
    return result === null ? reply.status(401).send({
      error: "SESSION_REQUIRED"
    }) : reply.send(AccountPhoneProfileSchema.parse(result));
  });
  api.post("/v1/account/profile/reveal", credentialRoutePolicy("POST /v1/account/profile/reveal"), async (request, reply) => {
    if (options.accountProfile === undefined)
      return reply.status(503).send({
        error: "ACCOUNT_PROFILE_UNAVAILABLE"
      });
    const input = parseRequest(PhoneProfileRevealRequestSchema, request.body);
    try {
      return reply.send(PhoneProfileRevealSchema.parse(await options.accountProfile.revealPhoneProfile(profileSession(request.authenticatedSession!), input.step_up_grant, sourceFor(request))));
    }
    catch (error) {
      return profileRefusal(reply, error);
    }
  });
  api.post("/v1/account/profile", credentialRoutePolicy("POST /v1/account/profile"), async (request, reply) => {
    if (options.accountProfile === undefined)
      return reply.status(503).send({
        error: "ACCOUNT_PROFILE_UNAVAILABLE"
      });
    const input = parseRequest(PhoneProfileUpdateRequestSchema, request.body);
    try {
      return reply.send(AccountPhoneProfileSchema.parse(await options.accountProfile.updatePhoneProfile(profileSession(request.authenticatedSession!), {
        phone: input.phone, grantToken: input.step_up_grant
      }, sourceFor(request))));
    }
    catch (error) {
      return profileRefusal(reply, error);
    }
  });
  api.get("/v1/account/recovery-email", routePolicy("GET /v1/account/recovery-email"), async (request, reply) => {
    if (options.recoveryEmail === undefined)
      return reply.status(503).send({
        error: "RECOVERY_EMAIL_UNAVAILABLE"
      });
    const result = await options.recoveryEmail.recoveryEmail(profileSession(request.authenticatedSession!));
    return result === null ? reply.status(401).send({
      error: "SESSION_REQUIRED"
    }) : reply.send(RecoveryEmailSettingsSchema.parse(result));
  });
  api.post("/v1/account/recovery-email", credentialRoutePolicy("POST /v1/account/recovery-email"), async (request, reply) => {
    if (options.recoveryEmail === undefined)
      return reply.status(503).send({
        error: "RECOVERY_EMAIL_UNAVAILABLE"
      });
    const input = parseRequest(RecoveryEmailRequestSchema, request.body);
    try {
      return reply.status(202).send(RecoveryEmailSettingsSchema.parse(await options.recoveryEmail.requestRecoveryEmail(profileSession(request.authenticatedSession!), {
        email: input.email, grantToken: input.step_up_grant
      }, sourceFor(request))));
    }
    catch (error) {
      return profileRefusal(reply, error);
    }
  });
  api.delete("/v1/account/recovery-email", credentialRoutePolicy("DELETE /v1/account/recovery-email"), async (request, reply) => {
    if (options.recoveryEmail === undefined)
      return reply.status(503).send({
        error: "RECOVERY_EMAIL_UNAVAILABLE"
      });
    const input = parseRequest(RecoveryEmailRemoveRequestSchema, request.body);
    try {
      await options.recoveryEmail.removeRecoveryEmail(profileSession(request.authenticatedSession!), {
        grantToken: input.step_up_grant
      }, sourceFor(request));
      return reply.status(204).send();
    }
    catch (error) {
      return profileRefusal(reply, error);
    }
  });
  api.post("/v1/account/recovery-email/confirm", credentialRoutePolicy("POST /v1/account/recovery-email/confirm"), async (request, reply) => {
    if (options.recoveryEmail === undefined)
      return reply.status(503).send({
        error: "RECOVERY_EMAIL_UNAVAILABLE"
      });
    const input = parseRequest(EmailChangeLinkRequestSchema, request.body);
    try {
      await options.recoveryEmail.confirmRecoveryEmail(input, sourceFor(request));
      return reply.send(EmailChangeConfirmedSchema.parse({
        status: "CONFIRMED"
      }));
    }
    catch (error) {
      return profileRefusal(reply, error);
    }
  });
  const emailChangeSession = (authenticated: AuthenticatedSession): EmailChangeSession =>
    Object.freeze({ userId: authenticated.userId, sessionId: authenticated.session.session_id });
  const pendingBody = (pending: EmailChangePending) => EmailChangePendingSchema.parse({
    status: "PENDING", new_email: pending.newEmail, expires_at: pending.expiresAt.toISOString()
  });
  const emailChangeRefusal = (reply: FastifyReply, error: unknown) => {
    if (error instanceof EmailChangeError) {
      return reply.status(EMAIL_CHANGE_STATUS[error.code]).send({ error: error.code });
    }
    throw error;
  };
  api.get("/v1/account/email", routePolicy("GET /v1/account/email"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (options.emailChange === undefined) return reply.status(503).send({ error: "EMAIL_CHANGE_UNAVAILABLE" });
    const settings = await options.emailChange.settings(emailChangeSession(authenticated));
    if (settings === null) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    // Design Document v2 (3a): the session's own pseudonym, for the top bar's identity pill. One the contract would not
    // take (none, blank, too long) is left out, so the addresses are still read and the bar says "Account".
    const pseudonym = AccountEmailSchema.shape.pseudonym.safeParse(settings.pseudonym ?? undefined);
    return reply.send(AccountEmailSchema.parse({
      email: settings.email,
      recovery_email: settings.recoveryEmail,
      pending: settings.pending === null ? null : {
        new_email: settings.pending.newEmail, expires_at: settings.pending.expiresAt.toISOString()
      },
      ...(pseudonym.success && pseudonym.data !== undefined ? { pseudonym: pseudonym.data } : {})
    }));
  });
  api.post("/v1/account/email/change", credentialRoutePolicy("POST /v1/account/email/change"),
    async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (options.emailChange === undefined) return reply.status(503).send({ error: "EMAIL_CHANGE_UNAVAILABLE" });
      const input = parseRequest(EmailChangeRequestSchema, request.body);
      try {
        const pending = await options.emailChange.request(emailChangeSession(authenticated), {
          newEmail: input.new_email, grantToken: input.step_up_grant
        }, sourceFor(request));
        return reply.status(202).send(pendingBody(pending));
      } catch (error) {
        return emailChangeRefusal(reply, error);
      }
    });
  api.post("/v1/account/email/change/resend", credentialRoutePolicy("POST /v1/account/email/change/resend"),
    async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (options.emailChange === undefined) return reply.status(503).send({ error: "EMAIL_CHANGE_UNAVAILABLE" });
      try {
        const pending = await options.emailChange.resend(emailChangeSession(authenticated), sourceFor(request));
        return reply.status(202).send(pendingBody(pending));
      } catch (error) {
        return emailChangeRefusal(reply, error);
      }
    });
  api.delete("/v1/account/email/change", credentialRoutePolicy("DELETE /v1/account/email/change"),
    async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (options.emailChange === undefined) return reply.status(503).send({ error: "EMAIL_CHANGE_UNAVAILABLE" });
      try {
        await options.emailChange.cancel(emailChangeSession(authenticated), sourceFor(request));
        return reply.status(204).send();
      } catch (error) {
        return emailChangeRefusal(reply, error);
      }
    });
  api.post("/v1/account/email/change/confirm", credentialRoutePolicy("POST /v1/account/email/change/confirm"),
    async (request, reply) => {
      if (options.emailChange === undefined) return reply.status(503).send({ error: "EMAIL_CHANGE_UNAVAILABLE" });
      const input = parseRequest(EmailChangeLinkRequestSchema, request.body);
      try {
        await options.emailChange.confirm(input.token, sourceFor(request));
        return reply.send(EmailChangeConfirmedSchema.parse({ status: "CONFIRMED" }));
      } catch (error) {
        return emailChangeRefusal(reply, error);
      }
    });
  api.post("/v1/account/email/change/cancel", credentialRoutePolicy("POST /v1/account/email/change/cancel"),
    async (request, reply) => {
      if (options.emailChange === undefined) return reply.status(503).send({ error: "EMAIL_CHANGE_UNAVAILABLE" });
      const input = parseRequest(EmailChangeLinkRequestSchema, request.body);
      try {
        await options.emailChange.cancelByLink(input.token, sourceFor(request));
        return reply.send(EmailChangeCancelledSchema.parse({ status: "CANCELLED" }));
      } catch (error) {
        return emailChangeRefusal(reply, error);
      }
    });
  api.delete<{ Params:{ id:string } }>(
    "/v1/debates/:id",
    credentialRoutePolicy("DELETE /v1/debates/{id}"),
    async (request,reply)=>{
      const parsedRunId=ResourceIdSchema.safeParse(request.params.id);
      const runId=parsedRunId.success ? await resolvedRunId(options,parsedRunId.data) : null;
      const authenticated=request.authenticatedSession;
      if (runId===null || authenticated===undefined) {
        return reply.status(404).send({ error:"NOT_FOUND" });
      }
      const input=parseRequest(PrivateDebateErasureRequestSchema,request.body);
      const deletion=options.debateDeletion;
      if (deletion===undefined && options.accountErasure===undefined) {
        return reply.status(503).send({ error:"ACCOUNT_ERASURE_UNAVAILABLE" });
      }
      const pressed={ runId,authenticated,grantToken:input.step_up_grant,source:sourceFor(request) };
      const outcome=deletion===undefined ? await options.accountErasure!.deletePrivateDebate(pressed) : await deletion.press(pressed);
      // Nothing was kept and the confirmation is still good: the page sends the same press again by itself.
      if (outcome==="NOT_KEPT") return reply.status(503).send({ error:"DELETE_NOT_KEPT" });
      if (outcome==="NOT_FOUND") return reply.status(404).send({ error:"NOT_FOUND" });
      if (outcome==="PUBLISHED") {
        return reply.status(409).send({ error:"DEBATE_MUST_BE_PRIVATE" });
      }
      if (outcome==="LEGACY_RESIDUAL") {
        return reply.status(409).send({ error:"LEGACY_CONTENT_RETAINED" });
      }
      // A dig is part of its debate: deleted alone only when the check kept it private or its debate is certainly gone, and nothing
      // was dug from it (migration 0248). Nothing was deleted and the confirmation was not used.
      if (outcome==="DIG_NOT_DELETABLE") {
        return reply.status(409).send({ error:"DIG_NOT_DELETABLE" });
      }
      // The same rule could not be read just now: nothing was deleted and the confirmation was not used, so the person may try again.
      if (outcome==="DIG_RULE_UNREAD") {
        return reply.status(409).send({ error:"DELETE_NOT_CHECKED" });
      }
      return reply.status(outcome==="PENDING" ? 202 : 200).send(
        PrivateDebateErasureStatusSchema.parse({ status:outcome })
      );
    }
  );
  // How far that Delete is, for the page that pressed it, one that lost the answer, and every other page of the person's.
  api.get<{ Params:{ id:string } }>("/v1/debates/:id/deletion", routePolicy("GET /v1/debates/{id}/deletion"), async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
    const authenticated = request.authenticatedSession;
    const deletion = options.debateDeletion === undefined || !parsedRunId.success || authenticated === undefined ? null
      : await options.debateDeletion.read({ runId: parsedRunId.data, authenticated });
    return deletion === null ? reply.status(404).send({ error: "NOT_FOUND" }) : reply.send(deletion);
  });

  api.get<{ Querystring: { limit?: string; offset?: string; languages?: string } }>(
    "/v1/public/debates",
    routePolicy("GET /v1/public/debates"),
    async (request, reply) => {
      // NV-19 (DL5-F3): every public read is charged to the caller's network; an IPv6 address is its /64.
      if (!admitOrRefuse(reply, "publicReads", "GET /v1/public/debates", clientIpNetworkScope(sourceFor(request).ip))) return reply;
      const limit = Number(request.query.limit);
      const offset = Number(request.query.offset);
      // The Debates library's languages (design of 11 Dec 2026): `languages=ro,de` lists only the debates in those languages, by
      // the language saved with each debate. Absent, the list is every language's, as before.
      const languages = publicListLanguages(request.query.languages);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100
        || !Number.isInteger(offset) || offset < 0 || languages === null) {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      if (options.publications === undefined) {
        return reply.send(PublicDebateListSchema.parse(languages === undefined ? { items: [], total: 0 } : { items: [], total: 0, languages: [] }));
      }
      return reply.send(PublicDebateListSchema.parse(
        await options.publications.list(limit, offset, languages)
      ));
    }
  );

  api.get<{ Params: { id: string } }>(
    "/v1/public/debates/:id",
    routePolicy("GET /v1/public/debates/{id}"),
    async (request, reply) => {
      if (!admitOrRefuse(reply, "publicReads", "GET /v1/public/debates/{id}", clientIpNetworkScope(sourceFor(request).ip))) return reply;
      const publicationRef = ResourceIdSchema.safeParse(request.params.id);
      if (!publicationRef.success || options.publications === undefined) {
        return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
      }
      // Taken before the read, so that a change between the two is told on the line and never missed. A header, because a page of the
      // release before refuses an answer with a member it does not know.
      const liveToken = await options.liveLine?.engine.publicToken(publicationRef.data.toLowerCase(), PUBLIC_READ_TOKEN_WAIT_MS) ?? null;
      // A debate that only cannot be read for the moment: the review is still asked, since a hidden one is said to be hidden.
      const read = await readPublicDebateNow(options.publications, publicationRef.data);
      const debate = read === "UNAVAILABLE" ? null : read;
      if (debate !== null) {
        if (liveToken !== null) reply.header(LIVE_TOKEN_HEADER, liveToken);
        // The page's upvote count (owner, 30 Nov 2026), read after the page and apart from it, here and not in readPublicDebate,
        // which the public list calls once per row. A count that cannot be read is left out, never a failed page.
        const publications = options.publications;
        const counted = await Promise.resolve().then(() => publications.readVoteCount?.(publicationRef.data) ?? null)
          .catch(() => null);
        const shown = typeof counted === "number" && Number.isSafeInteger(counted) && counted >= 0;
        // Migration 0301: said on the page of a debate that went public as a cleaned version. A read that fails says nothing.
        const cleaned = await Promise.resolve().then(() => options.cleanedVersions?.tookDetailsOut(publicationRef.data) ?? false).catch(() => false);
        return reply.send(PublicDebatePageSchema.parse({ ...(await withCardsFor(request, publicationRef.data, debate, debate)), ...(shown ? { vote_count: counted } : {}), ...(cleaned ? { details_taken_out: true } : {}) }));
      }
      // Decision 33: hidden under review. Gone for now, no-store, and nothing of it: the page says one plain line. Whether it is may not be
      // readable for the moment: then nothing is said of the debate, the same for every address that shows none.
      const underReview = await Promise.resolve().then(() => options.publications?.isUnderReview?.(publicationRef.data) ?? false)
        .catch((error: unknown) => {
          console.error(JSON.stringify({ event: "api.publication.review_unasked", id: publicationRef.data, diagnostic: storyReadDiagnostic(error) }));
          return "UNREAD" as const;
        });
      if (underReview === true) return reply.status(410).header("Cache-Control", "no-store").send({ error: "DEBATE_UNDER_REVIEW" });
      if (read === "UNAVAILABLE" || underReview === "UNREAD") return publicDebateUnavailable(reply);
      return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    }
  );
  const liveHeaders = Object.freeze({ ...SECURITY_HEADERS, ...(options.releaseKey === undefined ? {} : { "x-debateai-release": options.releaseKey }) });
  /** A page of another site may not open lines in a reader's name: their number is limited. The site's own pages send no origin, or ours. */
  const fromElsewhere = (request: FastifyRequest): boolean =>
    request.headers.origin !== undefined && !exactOrigin(request.headers.origin, allowedOrigin);
  api.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>(
    "/v1/public/debates/:id/live",
    routePolicy("GET /v1/public/debates/{id}/live"),
    async (request, reply) => {
      if (fromElsewhere(request)) return reply.status(403).send({ error: "CSRF_VALIDATION_FAILED" });
      const publicationRef = ResourceIdSchema.safeParse(request.params.id);
      if (!publicationRef.success || options.publications === undefined) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
      if (answerLiveLine === null) return reply.status(503).send({ error: "LIVE_LINE_UNAVAILABLE" });
      const debate = publicationRef.data.toLowerCase();
      return answerLiveLine({
        route: "GET /v1/public/debates/{id}/live", request, reply, address: clientIpNetworkScope(sourceFor(request).ip), person: null, debate,
        once: request.query.once === "1", watch: async () => ({ ownerRef: null, publicationRef: debate }), missing: "DEBATE_NOT_FOUND", headers: liveHeaders
      });
    }
  );
  api.get<{ Querystring: Record<string, unknown> }>("/v1/live", routePolicy("GET /v1/live"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (fromElsewhere(request)) return reply.status(403).send({ error: "CSRF_VALIDATION_FAILED" });
    if (answerLiveLine === null) return reply.status(503).send({ error: "LIVE_LINE_UNAVAILABLE" });
    const { publication, run } = request.query;
    const missing = run === undefined ? "DEBATE_NOT_FOUND" : "RUN_NOT_FOUND";
    const asked = publication ?? run;
    const debate = asked === undefined ? null : ResourceIdSchema.safeParse(asked);
    if ((publication !== undefined && run !== undefined) || debate?.success === false
      || (publication !== undefined && options.publications === undefined)) return reply.status(404).send({ error: missing });
    const { ownerRef } = authenticated;
    const id = debate === null ? null : debate.data.toLowerCase();
    return answerLiveLine({
      route: "GET /v1/live", request, reply, address: clientIpNetworkScope(sourceFor(request).ip),
      person: { sessionId: authenticated.session.session_id, ownerRef, tokenHash: authenticated.tokenHash }, debate: id,
      once: request.query.once === "1", missing, headers: liveHeaders,
      watch: async () => {
        if (id === null) return { ownerRef };
        if (run === undefined) return { ownerRef, publicationRef: id };
        // Kept apart from the request, because the line asks again long after it: who asks is fixed when the line opens.
        const [session, ownership] = [request.session, ownershipFor(request)];
        return { ownerRef, runId: (await resolvedRunId(options, id)).toLowerCase(), askedId: id,
          served: () => servedOwnerRun(options, id, (asked) => resolvedRunId(options, asked), session, ownership) };
      }
    });
  });
  // 0157 (DSA Art 17; D1): the person's own statements of reasons, with the facts the mail leaves out. Theirs only; no-store.
  api.get("/v1/account/moderation-statements", routePolicy("GET /v1/account/moderation-statements"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (options.moderationStatements === undefined) return reply.status(503).send({ error: "MODERATION_STATEMENTS_UNAVAILABLE" });
    reply.header("Cache-Control", "no-store");
    return reply.send(await moderationStatementsOf(authenticated.ownerRef, options.moderationStatements));
  });
  // Decision 35: Report on a public debate, signed in. One answer shape; every refusal reads the same, so nothing about the check, the limits or the debate leaks.
  api.post<{ Params: { id: string } }>("/v1/public/debates/:id/flag", credentialRoutePolicy("POST /v1/public/debates/{id}/flag"), async (request, reply) => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    const body = PublicFlagRequestSchema.safeParse(request.body ?? {});
    if (ownerRef === undefined || options.publicFlags === undefined) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    if (!body.success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    if (!admitOrRefuse(reply, "asks", "POST /v1/public/debates/{id}/flag", ownerRef)) return reply;
    reply.header("Cache-Control", "no-store");
    const publicationRef = ResourceIdSchema.safeParse(request.params.id);
    if (!publicationRef.success) return reply.send(PublicFlagAnswerSchema.parse({ state: "NOT_FOUND" }));
    const state = await pressPublicFlag({ ownerRef, publicationRef: publicationRef.data, flagId: randomUUID(), where: body.data.where, claim: body.data.claim }, options.publicFlags);
    return reply.send(PublicFlagAnswerSchema.parse({ state }));
  });
  // Upvotes on public debates (0194): one vote per account per debate; a repeat PUT changes nothing and DELETE takes it back. Every absence is the one 404,
  // only the count leaves the server, and the account is the session's, never the request's. The three share the publicVotes budget, charged before the id is looked at.
  api.put<{ Params: { id: string } }>("/v1/public/debates/:id/vote", credentialRoutePolicy("PUT /v1/public/debates/{id}/vote"), async (request, reply) => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    if (ownerRef === undefined || options.publicVotes === undefined) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    if (!PublicVoteRequestSchema.safeParse(request.body === undefined ? {} : request.body).success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    if (!admitOrRefuse(reply, "publicVotes", "PUT /v1/public/debates/{id}/vote", ownerRef)) return reply;
    reply.header("Cache-Control", "no-store");
    const publicationRef = ResourceIdSchema.safeParse(request.params.id);
    if (!publicationRef.success) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    const result = await options.publicVotes.repository.cast(ownerRef, publicationRef.data);
    if ((result.outcome === "CAST" || result.outcome === "ALREADY") && result.upvotes !== null) {
      return reply.send(PublicVoteAnswerSchema.parse({ voted: true, vote_count: result.upvotes }));
    }
    return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
  });
  api.delete<{ Params: { id: string } }>("/v1/public/debates/:id/vote", credentialRoutePolicy("DELETE /v1/public/debates/{id}/vote"), async (request, reply) => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    if (ownerRef === undefined || options.publicVotes === undefined) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    if (!admitOrRefuse(reply, "publicVotes", "DELETE /v1/public/debates/{id}/vote", ownerRef)) return reply;
    reply.header("Cache-Control", "no-store");
    const publicationRef = ResourceIdSchema.safeParse(request.params.id);
    if (!publicationRef.success) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    const result = await options.publicVotes.repository.withdraw(ownerRef, publicationRef.data);
    if (result.upvotes === null) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    return reply.send(PublicVoteAnswerSchema.parse({ voted: false, vote_count: result.upvotes }));
  });
  api.get<{ Querystring: Record<string, unknown> }>("/v1/account/public-debate-votes", routePolicy("GET /v1/account/public-debate-votes"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!admitOrRefuse(reply, "publicVotes", "GET /v1/account/public-debate-votes", authenticated.ownerRef)) return reply;
    reply.header("Cache-Control", "no-store");
    const refs = ownVoteRefsOf(request.query.refs);
    if (refs === null) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    if (options.publicVotes === undefined) return reply.send(OwnPublicVotesSchema.parse({ voted: [] }));
    return reply.send(OwnPublicVotesSchema.parse({ voted: await options.publicVotes.repository.readOwn(authenticated.ownerRef, refs) }));
  });
  // Whether a public debate is the signed-in person's own, and which of their debates it is, so its public page can show them their owner's
  // controls. A malformed reference, a page that does not exist, one not public now and one someone else owns all answer the same null.
  api.get<{ Params: { id: string } }>("/v1/account/own-public-debates/:id", routePolicy("GET /v1/account/own-public-debates/{id}"), async (request, reply) => {
    const authenticated = request.authenticatedSession;
    if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    // The same budget as the person's other reads of public debates (their own votes), charged before the reference is looked at.
    if (!admitOrRefuse(reply, "publicVotes", "GET /v1/account/own-public-debates/{id}", authenticated.ownerRef)) return reply;
    reply.header("Cache-Control", "no-store");
    const publicationRef = ResourceIdSchema.safeParse(request.params.id);
    const read = options.publications?.readOwnedPublication;
    const runId = !publicationRef.success || read === undefined ? null
      : await read.call(options.publications, { publicationRef: publicationRef.data, authenticated }).catch(() => {
        // A read that failed answers as "not yours", with one journal line that names nothing (no person, no page).
        console.error(JSON.stringify({ event: "api.own_public_debate.read_failed" }));
        return null;
      });
    // Migration 0206: the person's own reports on this page that its check kept off it, with why; theirs alone, read on the request login inside
    // their own request, the newest within the contract's limit. This list never fails the route: a read that fails, or a list the contract
    // would refuse, answers as before, with no list.
    const keptOff = !publicationRef.success || options.publicTree === undefined ? []
      : await Promise.resolve().then(() => options.publicTree!.tree.readOwnReportRefusals(authenticated.ownerRef, publicationRef.data)).catch((): readonly OwnReportRefusal[] => []);
    const listed = keptOff.slice(-WEB_CONTRACT_LIMITS.reportVersionsMax).map((row) => {
      const reason = reasonOfRecord(row);
      return reason === undefined ? { report_version: row.report_version } : { report_version: row.report_version, refusal: reason };
    });
    // 0242: the person's own reports on this page still late, the same calm words as their own debate's report; a read that fails reads as none.
    const lateOwn = !publicationRef.success || options.publicTree?.readOwnLateReports === undefined ? []
      : await options.publicTree.readOwnLateReports(authenticated.ownerRef, publicationRef.data).catch(() => []);
    const lateListed = lateOwn.slice(0, WEB_CONTRACT_LIMITS.reportVersionsMax).map((row) => ({ report_version: row.report_version,
      late: row.state === "GIVEN_UP" ? "WITH_THE_TEAM" as const : "RETRYING" as const }));
    const answer = OwnPublicDebateSchema.safeParse({ run_id: runId, ...(listed.length === 0 ? {} : { kept_off_reports: listed }),
      ...(lateListed.length === 0 ? {} : { late_reports: lateListed }) });
    if (!answer.success) console.error(JSON.stringify({ event: "api.own_public_debate.kept_off_unsent" }));
    return reply.send(answer.success ? answer.data : OwnPublicDebateSchema.parse({ run_id: runId }));
  });
  // A PRIVATE COPY OF A PUBLIC DEBATE, for its owner only (./private-copy.ts, 0256 and 0262). Every answer is the signed-in person's own,
  // read inside their own request, never stored by a proxy, and says nothing of anyone else's copy: a debate the person keeps nothing
  // private on answers exactly as one nobody does. While the site does not offer private copies (PRIVATE_COPY_OFFERED off, or no copy ports)
  // the six routes are not there at all: each answers exactly as an unknown route does, to anyone, reading and charging nothing.
  if (options.privateCopy !== undefined && options.privateCopy.offered) {
    const ports: PrivateCopyPorts = options.privateCopy;
    // The person's list for "My questions": one line per public debate they keep something private on, the question only while anyone may
    // read that public debate now. A list that cannot be read is "try again" (503), never an empty list that would look like none.
    api.get("/v1/account/private-copies", routePolicy("GET /v1/account/private-copies"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (!admitOrRefuse(reply, "publicVotes", "GET /v1/account/private-copies", authenticated.ownerRef)) return reply;
      reply.header("Cache-Control", "no-store");
      const list = await privateCopyListOf(ports, authenticated.ownerRef).catch(() => null);
      if (list === null) return reply.status(503).send({ error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" });
      return reply.send(list);
    });
    api.get<{ Params: { id: string } }>("/v1/account/private-copies/:id", routePolicy("GET /v1/account/private-copies/{id}"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (!admitOrRefuse(reply, "publicVotes", "GET /v1/account/private-copies/{id}", authenticated.ownerRef)) return reply;
      reply.header("Cache-Control", "no-store");
      const publicationRef = ResourceIdSchema.safeParse(request.params.id);
      if (!publicationRef.success) return reply.status(404).send({ error: "NOT_FOUND" });
      // A read that fails is "try again", never "nothing here".
      const page = await privateCopyPageOf(ports, authenticated.ownerRef, publicationRef.data).catch(() => undefined);
      if (page === undefined) return reply.status(503).send({ error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" });
      return page === null ? reply.status(404).send({ error: "NOT_FOUND" }) : reply.send(page);
    });
    api.get<{ Params: { id: string } }>("/v1/account/private-copies/:id/debate", routePolicy("GET /v1/account/private-copies/{id}/debate"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (!admitOrRefuse(reply, "publicVotes", "GET /v1/account/private-copies/{id}/debate", authenticated.ownerRef)) return reply;
      reply.header("Cache-Control", "no-store");
      const publicationRef = ResourceIdSchema.safeParse(request.params.id);
      if (!publicationRef.success) return reply.status(404).send({ error: "NOT_FOUND" });
      const read = await privateCopyDebateOf(ports, authenticated.ownerRef, publicationRef.data).catch(() => Object.freeze({ kind: "UNREAD" as const }));
      if (read.kind === "NOT_FOUND") return reply.status(404).send({ error: "NOT_FOUND" });
      // Closed while its public debate is under review: nothing of it is shown until the review ends.
      if (read.kind === "UNDER_REVIEW") return reply.status(409).send({ error: "PRIVATE_COPY_UNDER_REVIEW", message: "PRIVATE_COPY_UNDER_REVIEW" });
      if (read.kind !== "DEBATE") return reply.status(503).send({ error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" });
      // The debate says it is the person's private copy: its own facts beside it, in one strict answer.
      // Where a dig on each open point of the copy starts is told only to a page that says it knows such places, as on the public page.
      return reply.send(PrivateCopyDebateSchema.parse({ private_copy: read.copy, debate: readsOpenPoints(request) ? read.debate : withoutOpenPlaces(read.debate),
        ...(read.ownRefs.length === 0 ? {} : { own_refs: read.ownRefs }) }));
    });
    api.get("/v1/account/private-copy-offer", routePolicy("GET /v1/account/private-copy-offer"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      reply.header("Cache-Control", "no-store");
      // The person's plan, as Start decides it: paid only, a team grant counting as paid; a site with no plans has none.
      const offered = options.askBilling !== undefined && await decideRoomSettingsAndPlan({ plan_tier: "premium", composition_budget_tier: "low",
        depth_params: roomDepthParams(AskRoomQuerySchema.parse({ plan_tier: "premium", composition_budget_tier: "low", depth: "1" })) }, authenticated.ownerRef, options.askBilling)
        .then((decided) => decided.planId !== null && decided.settings.plan_tier === "premium", () => false);
      return reply.send(PrivateCopyOfferSchema.parse({ offered }));
    });
    api.delete<{ Params: { id: string } }>("/v1/account/private-copies/:id", credentialRoutePolicy("DELETE /v1/account/private-copies/{id}"), async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (!admitOrRefuse(reply, "publicVotes", "DELETE /v1/account/private-copies/{id}", authenticated.ownerRef)) return reply;
      reply.header("Cache-Control", "no-store");
      const publicationRef = ResourceIdSchema.safeParse(request.params.id);
      if (!publicationRef.success) return reply.status(404).send({ error: "NOT_FOUND" });
      const input = parseRequest(PrivateCopyDeleteRequestSchema, request.body);
      const answer = await privateCopyDelete(ports, { ownerRef: authenticated.ownerRef, userId: authenticated.userId, sessionId: authenticated.session.session_id,
        publicationRef: publicationRef.data, grantToken: input.step_up_grant, source: sourceFor(request) });
      const status = answer.state === "DELETED" ? 200 : answer.state === "DELETING" ? 202 : answer.state === "NOT_FOUND" ? 404 : 409;
      return reply.status(status).send(answer);
    });
    api.post<{ Params: { id: string; run_id: string } }>("/v1/account/private-copies/:id/digs/:run_id/retry",
      credentialRoutePolicy("POST /v1/account/private-copies/{id}/digs/{run_id}/retry"), async (request, reply) => {
        const authenticated = request.authenticatedSession;
        if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
        if (!admitOrRefuse(reply, "asks", "POST /v1/account/private-copies/{id}/digs/{run_id}/retry", authenticated.ownerRef)) return reply;
        reply.header("Cache-Control", "no-store");
        const publicationRef = ResourceIdSchema.safeParse(request.params.id);
        const runId = ResourceIdSchema.safeParse(request.params.run_id);
        if (!publicationRef.success || !runId.success) return reply.status(404).send({ error: "NOT_FOUND" });
        // A dig on a path left out before Start reads its question from the debate's owner's own stored answer, with the person's own access
        // (anyone else reads nothing), as Start reads it.
        const leftOutText = async (rootRunId: string, place: string): Promise<string | null> => forThePage(request, rootRunId, publicationRef.data,
          (await options.application.readRunAnswer(rootRunId, request.session, ownershipFor(request)))?.branches?.more.find((item) => item.more_id === place)?.question ?? null);
        const answer = await privateCopyRetry(ports, { ownerRef: authenticated.ownerRef, publicationRef: publicationRef.data, runId: runId.data, now: new Date(),
          leftOutText });
        if (answer === "NOT_FOUND") return reply.status(404).send({ error: "NOT_FOUND" });
        if (answer === "UNAVAILABLE") {
          const refused = privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE");
          return reply.status(refused.status).send(refused.body);
        }
        return reply.status(answer.state === "REOPENED" ? 202 : 409).send(answer);
      });
  }
  // Decisions 13 and 16: a report on a public debate, by anyone with credit, while nothing is ongoing. The asks' budget: a stranger can press it. Their username is only a reference, and they pay.
  api.post<{ Params: { id: string } }>("/v1/public/debates/:id/report", credentialRoutePolicy("POST /v1/public/debates/{id}/report"), async (request, reply) => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    const publicationRef = ResourceIdSchema.safeParse(request.params.id);
    const store = options.publicTree;
    if (ownerRef === undefined || !publicationRef.success || store === undefined) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
    if (!PublicReportRequestSchema.safeParse(request.body ?? {}).success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    if (!admitOrRefuse(reply, "asks", "POST /v1/public/debates/{id}/report", ownerRef)) return reply;
    const room = await roomOfPerson(request, ownerRef);
    // Task 56b (owner answer Q20 B): the debate's owner presses its first report from the kept reserve, as from "Write my report".
    if (room.waitsForReset && !(await ownFirstReportLeftOnPage(ownerRef, publicationRef.data))) {
      return reply.status(409).send(PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_WAITS_FOR_RESET", message: "PUBLIC_DEBATE_WAITS_FOR_RESET" }));
    }
    // Task 56h: when nothing else can carry it, a run of the presser's own, made for this report (on their session, as their dig's run is).
    const presser = request.authenticatedSession!;
    const ownReportCarrier = store.ownReportCarrier;
    const free = room.planId === "FREE";
    const press = await pressPublicReport({ ownerRef, publicationRef: publicationRef.data, reportId: randomUUID(), free, now: new Date(), pool: store.pool, tree: store.tree,
      readPublicDebate: store.readPublicDebate, ...(ownReportCarrier === undefined ? {} : {
        ownCarrier: () => ownReportCarrier({ ownerRef, userId: presser.userId, sessionId: presser.session.session_id, free }, publicationRef.data) }) });
    switch (press.kind) {
      case "WRITING": return reply.status(202).send(PublicReportAcceptedSchema.parse({ state: "WRITING", report_version: press.reportVersion }));
      case "ONGOING": return reply.status(409).send(PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_ONGOING", message: "PUBLIC_DEBATE_ONGOING" }));
      case "NO_CARRIER": return reply.status(409).send(PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_NO_CARRIER", message: "PUBLIC_DEBATE_NO_CARRIER" }));
      case "NOT_FOUND": return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
      default: return exhaustive(press);
    }
  });
  // Addition D24: the same answer for every caller (company keys only, no model, URL or price), charged to the
  // per-source public-read budget by the caller's network (DL5-F3: an IPv6 address is its /64), as GET /v1/billing/plans.
  api.get("/v1/public/ai-providers", routePolicy("GET /v1/public/ai-providers"), async (request, reply) => {
    if (!admitOrRefuse(reply, "publicReads", "GET /v1/public/ai-providers", clientIpNetworkScope(sourceFor(request).ip))) {
      return reply;
    }
    return reply.send(aiProvidersAnswer);
  });
  if (options.registration !== undefined) {
    api.post("/v1/auth/register", credentialRoutePolicy("POST /v1/auth/register"), async (request, reply) => {
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown>
        : {};
      if (!passwordWithinRequestBound(body)) {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      const response = await options.registration!.register({
        email: typeof body.email === "string" ? body.email : "",
        password: typeof body.password === "string" ? body.password : "",
        recoveryEmail: null,
        phone: typeof body.phone === "string" ? body.phone : "",
        adultAffirmed: body.adult_affirmed === true
      }, sourceFor(request), sourceAdmissions.get(request));
      return reply.status(202).send({ message: response.message, retry_after_seconds: 60 });
    });
    api.post("/v1/auth/verify-email", credentialRoutePolicy("POST /v1/auth/verify-email"), async (request, reply) => {
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown>
        : {};
      const response = await options.registration!.verifyEmail({
        token: typeof body.token === "string" ? body.token : ""
      }, sourceFor(request));
      return reply.send(response);
    });
    api.post("/v1/auth/resend-verification", credentialRoutePolicy("POST /v1/auth/resend-verification"), async (request, reply) => {
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown>
        : {};
      const response = await options.registration!.resendVerification({
        email: typeof body.email === "string" ? body.email : ""
      }, sourceFor(request), sourceAdmissions.get(request));
      return reply.status(202).send({ message: response.message, retry_after_seconds: 60 });
    });
  }
  const registrationMounted = options.registration !== undefined;
  // NV-14 Revision 3: verification with the password the token holder chooses (the new verify page's only call).
  // Mounted after the registration region (S04), which keeps POST /v1/auth/verify-email as it was at d5c02f8bd: the
  // password-less route the release before's page calls, so it stays the N-1 fallback.
  if (registrationMounted) {
    api.post("/v1/auth/verify-email/password", credentialRoutePolicy("POST /v1/auth/verify-email/password"), async (request, reply) => {
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown>
        : {};
      // Required here, and bounded as register bounds it, before any service work.
      const password = body.password;
      if (typeof password !== "string" || !passwordWithinRequestBound(body)) {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      const response = await options.registration!.verifyEmail({
        token: typeof body.token === "string" ? body.token : "",
        password
      }, sourceFor(request));
      return reply.send(response);
    });
  }
  // Paid plans L4: re-acceptance. Mounted after the registration region (S04), whatever the list order.
  const LegalLocaleSchema = z.string().regex(/^[a-z]{2}$/u);
  api.get<{ Querystring: { locale?: string } }>(
    "/v1/account/legal-status",
    routePolicy("GET /v1/account/legal-status"),
    async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (options.legal === undefined) return reply.status(503).send({ error: "LEGAL_ACCEPTANCE_UNAVAILABLE" });
      const locale = LegalLocaleSchema.safeParse(request.query.locale ?? "en");
      if (!locale.success) {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      const mustAccept = await options.legal.status(authenticated.ownerRef, locale.data);
      return reply.send(LegalStatusResponseSchema.parse({ must_accept: mustAccept }));
    }
  );
  api.post(
    "/v1/account/legal-accept",
    credentialRoutePolicy("POST /v1/account/legal-accept"),
    async (request, reply) => {
      const authenticated = request.authenticatedSession;
      if (authenticated === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
      if (options.legal === undefined) return reply.status(503).send({ error: "LEGAL_ACCEPTANCE_UNAVAILABLE" });
      const input = parseRequest(LegalAcceptRequestSchema, request.body);
      const source = sourceFor(request);
      const outcome = await options.legal.accept({
        ownerRef: authenticated.ownerRef,
        locale: input.locale,
        documents: input.documents,
        source: { ip: source.ip, userAgent: source.userAgent }
      });
      if (outcome === "STALE") return reply.status(409).send({ error: "LEGAL_DOCUMENT_STALE" });
      return reply.status(204).send();
    }
  );
  // Paid plans G3a: the sign-up page's country check. Public, after the registration region (S04), and
  // keyed by the source's NETWORK scope (DL5-F3: an IPv6 address counts as its /64).
  api.get("/v1/geo/availability", routePolicy("GET /v1/geo/availability"), async (request, reply) => {
    const source = sourceFor(request);
    if (options.admission?.configured("geoAvailability") === true
      && !admitOrRefuse(reply, "geoAvailability", "GET /v1/geo/availability",
        (options.networkPseudonym ?? processNetworkPseudonym)(clientIpNetworkScope(source.ip)))) {
      return reply;
    }
    // No gate composed (local mode, or hosted without countryPolicy): sign-up is open and payment is
    // not offered through this answer.
    return reply.send(GeoAvailabilityResponseSchema.parse(
      options.countryGate?.availability(source.ip) ?? { signup: true, pay: false, service: true }
    ));
  });

  if (options.passwordReset) registerPasswordResetRoutes(api,{service:options.passwordReset,policy:route=>credentialRoutePolicy(route),source:sourceFor,admitStart:async(request,reply)=>admitOrRefuse(reply,"recoveryStart","POST /v1/auth/password-reset/start",clientIpNetworkScope(sourceFor(request).ip))&&await recoveryStartProofOrRefuse(reply,request.body,"password-reset")});
  registerEmailMfaRoutes(api,{...(options.backupEmail?{backup:options.backupEmail}:{}),...(options.mfaRecovery?{mfa:options.mfaRecovery}:{}),policy:route=>credentialRoutePolicy(route),source:sourceFor,admitStart:async(request,reply)=>admitOrRefuse(reply,"recoveryStart","POST /v1/auth/mfa-recovery/start",clientIpNetworkScope(sourceFor(request).ip))&&await recoveryStartProofOrRefuse(reply,request.body,"mfa-recovery")});
  // The permit's start is admitted as /recover's own start is: the per-network limit, then the Turnstile proof of the same page while it is required.
  registerRecoveryPermitRoutes(api,{...(options.recoveryPermit?{service:options.recoveryPermit}:{}),policy:route=>credentialRoutePolicy(route),source:sourceFor,admitStart:async(request,reply)=>admitOrRefuse(reply,"recoveryStart","POST /v1/auth/recovery-permit/start",clientIpNetworkScope(sourceFor(request).ip))&&await recoveryStartProofOrRefuse(reply,request.body,"account-recovery")});
  if (options.recovery !== undefined) {
    api.post("/v1/auth/recovery/start", credentialRoutePolicy("POST /v1/auth/recovery/start"), async (request, reply) => {
      // L1-F3: this route had no per-source admission control at all — only a
      // 500 ms enumeration floor — so one source could drive unbounded blind
      // -index computations, recovery-start round trips and risk-signal writes.
      // The budget is charged to the SOURCE and never to the address, so the
      // refusal is identical whether or not the account exists: it adds no
      // enumeration oracle to a route whose whole design is generic.
      if (!admitOrRefuse(reply, "recoveryStart", "POST /v1/auth/recovery/start", clientIpNetworkScope(sourceFor(request).ip))) {
        return reply;
      }
      if (!await recoveryStartProofOrRefuse(reply, request.body, "account-recovery")) return reply;
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown>
        : {};
      const response = await options.recovery!.start({
        email: typeof body.email === "string" ? body.email : ""
      }, sourceFor(request));
      return reply.status(202).send(response);
    });
  }

  if (options.mfa !== undefined) {
    api.post("/v1/auth/mfa/totp/begin", credentialRoutePolicy("POST /v1/auth/mfa/totp/begin"), async (request, reply) => {
      const body=parseRequest(BeginTotpEnrollmentRequestSchema,request.body);
      const result=await options.mfa!.beginTotp("enrollment_token" in body?{enrollmentToken:body.enrollment_token}:{stepUpGrant:body.step_up_grant},sourceFor(request),request.authenticatedSession);
      return reply.send(TotpEnrollmentOptionsResponseSchema.parse(result));
    });
    api.post("/v1/auth/mfa/totp/verify", credentialRoutePolicy("POST /v1/auth/mfa/totp/verify"), async (request, reply) => {
      const body=parseRequest(CompleteTotpEnrollmentRequestSchema,request.body);
      const result=await options.mfa!.verifyTotp({enrollmentToken:body.enrollment_token,code:body.code},sourceFor(request),request.authenticatedSession);
      return result.status==="authenticated"?completeAuthenticatedResponse(reply,result):reply.send(TotpEnrollmentResponseSchema.parse(result));
    });
    api.post("/v1/auth/mfa/recovery-codes/generate", credentialRoutePolicy("POST /v1/auth/mfa/recovery-codes/generate"), async (request, reply) => {
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown>
        : {};
      return reply.send(await options.mfa!.generateRecoveryCodes({
        enrollmentToken: typeof body.enrollment_token === "string" ? body.enrollment_token : ""
      }, sourceFor(request)));
    });
    api.post("/v1/auth/mfa/recovery-codes/confirm", credentialRoutePolicy("POST /v1/auth/mfa/recovery-codes/confirm"), async (request, reply) => {
      const body = typeof request.body === "object" && request.body !== null
        ? request.body as Record<string, unknown>
        : {};
      return reply.send(await options.mfa!.confirmRecoveryCode({
        enrollmentToken: typeof body.enrollment_token === "string" ? body.enrollment_token : "",
        recoveryCode: typeof body.recovery_code === "string" ? body.recovery_code : ""
      }, sourceFor(request)));
    });
  }

  api.get("/v1/session", routePolicy("GET /v1/session"), async (request, reply) => {
    // A21 (owner decision O4): the one deployment fact /new reads with the session — a strict
    // boolean, so nothing but yes or no can leave here, whatever a composition passed in. Side-by-side spec §13 (S10):
    // the active settings version's scorecard (`admissionView`), the one the next ask is admitted on.
    return reply.send({ ...request.session, model_scorecard_in_force: (await admissionView()).modelScorecardInForce === true });
  });

  api.get("/v1/deployment", routePolicy("GET /v1/deployment"), async (request, reply) => {
    return reply.send(DeploymentSchema.parse(await options.application.readDeployment(request.session)));
  });

  /**
   * Side-by-side spec §6 (plan C5): the process probes. Neither needs a session, reads the database or charges an
   * admission budget: /readyz answers from the release watcher's last read (never a query of its own), so the website's
   * /readyz and Caddy's health check can poll it every second. `cache-control: no-store` comes from the onSend hook.
   * The verdict header tells the website whether its proof matched (NV-03); the body stays what root's tools read.
   */
  api.get("/livez", routePolicy("GET /livez"), async (_request, reply) => reply.send({ live: true }));
  api.get("/readyz", routePolicy("GET /readyz"), async (request, reply) => {
    const readiness = options.readiness?.readiness()
      ?? Object.freeze({ ready: true, releaseKey: options.releaseKey ?? null, reasons: Object.freeze([]) });
    const verdict = uiApiProofVerdicts.get(request.raw);
    if (verdict === "accepted" || verdict === "refused") reply.header(UI_API_PROOF_VERDICT_HEADER, verdict);
    return reply.status(readiness.ready ? 200 : 503)
      .send({ ready: readiness.ready, releaseKey: readiness.releaseKey, reasons: [...readiness.reasons] });
  });

  if (options.evaluatorDevMenu !== undefined) {
    if (!Number.isInteger(options.evaluatorDevMenuRegisterVersion)
      || options.evaluatorDevMenuRegisterVersion! < 1) {
      throw new TypeError("EVALUATOR_DEV_MENU_REGISTER_VERSION_REQUIRED");
    }
    api.get("/v1/dev/evaluator", routePolicy("GET /v1/dev/evaluator"), async (_request, reply) => {
      return reply.send(await options.evaluatorDevMenu!.readView(options.evaluatorDevMenuRegisterVersion!));
    });

    api.post("/v1/dev/evaluator/consumer-selection", routePolicy("POST /v1/dev/evaluator/consumer-selection"), async (request, reply) => {
      const body = request.body;
      if (typeof body !== "object" || body === null || !("model_id" in body)
        || typeof body.model_id !== "string" || body.model_id.trim() === "") {
        return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      }
      try {
        const selection = await options.evaluatorDevMenu!.selectConsumerModel({
          modelId: body.model_id,
          selectedBy: request.session.asker_id,
          orderRef: `dev-menu:${request.session.session_id}`,
          selectedAt: options.evaluatorDevMenuClock?.() ?? new Date()
        });
        return reply.status(201).send(selection);
      } catch (error) {
        if (error instanceof TypedDomainError && [
          "EVALUATOR_CATALOG_UNAVAILABLE",
          "EVALUATOR_CONSUMER_MODEL_NOT_ENUMERATED"
        ].includes(error.code)) {
          return reply.status(409).send({ error: error.code, message: error.message });
        }
        throw error;
      }
    });
  }

  // V4 start step, Task 56 ("Let the AIs carry on to the report"): POST /v1/asks's steps that need only the person, shared by the route
  // and the carry-on (which acts as the person with no live sign-in), so a carry-on dig is admitted only by the person's own steps.
  const askAskerOf = (request: Pick<FastifyRequest, "session" | "authenticatedSession" | "headers">): AskAsker => Object.freeze({ session: request.session,
    owner: request.authenticatedSession === undefined ? null
      : Object.freeze({ ownerRef: request.authenticatedSession.ownerRef, userId: request.authenticatedSession.userId }),
    edgeCountry: edgeCountry(request.headers) });
  // The route's three pre-parse checks that need only the person, in its order: the consent, the preview team, the asks budget.
  // Null: go on; otherwise the answer the route sends (and the carry-on reads as REFUSED).
  const askPreflight = async (asker: AskAsker): Promise<RouteAnswer | null> => {
    // Sensitive-data consent (V, 2026-09-29): an account that has not agreed starts no
    // debate. Checked before admission, so a refusal here spends none of the account's quota.
    if (asker.owner !== null) {
      // Fails closed: without the consent store, no debate can be admitted and none is recorded.
      if (options.sessions?.readSensitiveDataConsent === undefined) {
        return { status: 503, body: { error: "SENSITIVE_DATA_CONSENT_UNAVAILABLE", message: "SENSITIVE_DATA_CONSENT_UNAVAILABLE" } };
      }
      if (await options.sessions.readSensitiveDataConsent(asker.owner) !== "given") {
        return { status: 403, body: { error: SENSITIVE_DATA_CONSENT_REQUIRED, message: SENSITIVE_DATA_CONSENT_REQUIRED } };
      }
    }
    // Step 1 (owner, 2026-10-08): the private preview spends the company's money on every
    // model call, so only its team starts debates there. Third, after the crisis and consent
    // checks; before the quota, the country rule, admission and its paid discovery probe, so a
    // refusal here spends nothing. Off the preview there is no team rule.
    if (!previewAskAdmits(previewConfig, options.previewTeamUserIds, options.previewAsksOpen, asker.owner?.userId)) {
      return { status: 403, body: { error: PREVIEW_TEAM_ONLY } };
    }
    // B10: the sealed asks budget, as admitOrRefuse answers it.
    const decision = chargeAdmission("asks", "POST /v1/asks", asker.owner?.ownerRef ?? asker.session.asker_id);
    if (decision.allowed) return null;
    return { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil(decision.retryAfterMs / 1_000))) },
      body: { error: "ADMISSION_RATE_LIMITED", message: "ADMISSION_RATE_LIMITED" } };
  };
  // V4 start step, Task 36 (decided 3 Nov): this route's own body limit, START_STEP_LIMITS.askBodyMaxBytes (384 KiB), which carries
  // the largest legal Start (seven paths of the person's own words in a 3-byte script, the signed menu and its late lists); it widens
  // F-07's API_BODY_LIMIT_BYTES for this one route, and every other route keeps the server default.
  api.post("/v1/asks", { ...routePolicy("POST /v1/asks"), bodyLimit: START_STEP_LIMITS.askBodyMaxBytes }, async (request, reply) => {
    // Ask pre-flight, step 1 — the crisis check (V, 2026-09-30; V, 2026-10-01: "make sure this
    // crisis check is done in the pre-flight"). A question that reads as a person in crisis gets
    // help numbers, never a debate. It stays the FIRST thing this route does: before the
    // consent, quota and country rules, and before any other pre-flight check of the question
    // (the question check, S04, which runs after the body's validation). A person in crisis must never meet a refusal or a "check
    // unavailable" message instead of help, and their words go to no judge model. Nothing of
    // the question is kept. `country` is the edge's guess, only to pick which helplines the
    // screen shows first. Pinned by tests/unit/crisis-check-api.test.ts.
    const questionLine = typeof request.body === "object" && request.body !== null
      && "question_line" in request.body && typeof request.body.question_line === "string"
      ? request.body.question_line.trim() : "";
    // Only a question the API would accept is checked: a longer one is refused as malformed
    // below anyway, and checking 256 KB of text would hold the event loop for seconds. Trimmed
    // first, exactly as AskRequestSchema keeps it, so the limit measured here is the limit
    // below: padding a crisis question past 8 KB with spaces must not skip the check. The whole line, so words typed on step 2
    // are screened too, and then every word the person wrote there (their paths, own texts and rewrites, `startTextsOfBody`),
    // with the same answer: their words go to no model, the question check's included.
    // The lists run over at most crisisCheckMaxChars() of any one text as spelled for the check, and at most
    // crisisCheckRequestMaxChars() of all of them together. No ordinary question or Start reaches either; one that does
    // (compatibility forms such as ﷺ, which normalise to many letters) is never checked in part: it gets help numbers, never a
    // debate, so a crisis phrase past the cap still meets help (crisisCheckTexts).
    const screenedLine = Buffer.byteLength(questionLine, "utf8") <= ASK_QUESTION_MAX_BYTES ? [questionLine] : [];
    if (crisisCheckTexts([...screenedLine, ...startTextsOfBody(request.body)])) {
      return reply.status(422).send({
        error: CRISIS_SUPPORT_OFFERED, message: CRISIS_SUPPORT_OFFERED,
        country: edgeCountry(request.headers)
      });
    }
    // Steps 2 to 4 (V4 start step, Task 56: askPreflight, shared with the carry-on): the sensitive-data consent, the preview
    // team, the asks budget.
    const asker = askAskerOf(request);
    const preflight = await askPreflight(asker);
    if (preflight !== null) return sendAnswer(reply, preflight);
    // Paid plans G3a: no new debate from an always-blocked country. Reading is never gated.
    const countryRefusal = options.countryGate?.ask(sourceFor(request)) ?? null;
    if (countryRefusal !== null) return reply.status(403).send({ error: countryRefusal });
    // V4 start step
    // Task 39e (saved questions spec 2026-11-04 §3.7): the question not started yet this ask starts from is read only by the removal
    // once the ask is accepted (below); it is never handed to `submit`, so never stored with the run, sealed, logged or passed to the runner.
    // The brief's signed lines are read only by the question check of a dig on a public debate, and whether the page reads a refusal named
    // text by text only by the refusal's shape: neither is handed to `submit`.
    // So is the question's or the dig box's own id, read only to give its small calls to the debate.
    const { saved_question_id: savedQuestionId, dig_brief_ref: digBriefRef, reads_typed_texts: readsTypedTexts, before_start_id: beforeStartId, ...ask } = parseRequest(AskRequestSchema, request.body);
    if (Buffer.byteLength(ask.question_line, "utf8") > ASK_QUESTION_MAX_BYTES) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    // A dig names its debate one way: the person's own (`parent`) or a public page (`public_parent`), never both (no page sends both, and
    // the admission, the price and the hand-over must all read the same one).
    if (ask.parent !== undefined && ask.public_parent !== undefined) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    // V4 start step, Task 56: everything after the body's checks is the person's own question and dig step (askAsOwner, below,
    // shared with the carry-on); the route sends what it answers.
    const answered = await askAsOwner(asker, ask, { ...(savedQuestionId === undefined ? {} : { savedQuestionId }),
      ...(digBriefRef === undefined ? {} : { digBriefRef }), ...(readsTypedTexts === true ? { readsTypedTexts: true } : {}),
      ...(beforeStartId === undefined ? {} : { beforeStartId }) });
    // EU AI Act Art. 50(2): a refusal that offers the AI judge's wording instead of the person's text carries AI-written words: marked.
    if (answered.kind === "REFUSED" && (typeof answered.body.alternative === "string" || (Array.isArray(answered.body.typed_texts)
      && (answered.body.typed_texts as readonly QuestionCheckTypedText[]).some((typed) => typed.rewrite !== undefined)))) markAiGenerated(reply);
    return reply.status(answered.status).send(answered.body);
  });
  /**
   * A public debate as its page shows it, for a dig's typed texts: its own question (context for the judge), and every string it holds,
   * which a dig's question and picks may carry from it and which no person typed for the dig. A page that cannot be read gives none.
   */
  const publicDebateTextsOf = async (publicationRef: string): Promise<Readonly<{ question: readonly string[]; texts: readonly string[];
    suggestions: ReadonlySet<string>; openQuestions: OpenQuestionTexts; suggestionsById: ReadonlyMap<string, string | null>; changedAfterReview: boolean; wordsTakenOut: boolean; read: boolean }>> => {
    const debate = await options.publicTree?.readPublicDebate(publicationRef).catch(() => null);
    const question: unknown = debate?.question;
    const openQuestions: OpenQuestionTexts = debate === null || debate === undefined ? new Map<string, string | null>() : openQuestionTextsOfPage(debate);
    return { read: debate !== null && debate !== undefined, openQuestions, question: typeof question === "string" && question.trim().length > 0 ? [question] : [], texts: debate === null || debate === undefined ? [] : stringsOf(debate),
      suggestions: debate === null || debate === undefined ? new Set<string>() : suggestionTextsOf(debate),
      suggestionsById: debate === null || debate === undefined ? new Map<string, string | null>()
        : new Map([...openQuestions, ...pageSuggestionsByIdOf(debate)]),
      changedAfterReview: debate?.changed_after_review === true,
      // Migration 0301: details were taken out before it was published, so the person's own debate says what its page does not, as after a
      // review. A read that fails counts as so.
      wordsTakenOut: debate?.changed_after_review === true || await Promise.resolve().then(() => options.cleanedVersions?.tookDetailsOut(publicationRef) ?? false).catch(() => true) };
  };
  /** The try of the question or dig box a page named by its own random id; null for none, or where no reference is signed. */
  const tryRefOfId = (ownerRef: string, id: string | undefined): string | null => id === undefined || options.startStepKey === undefined ? null
    : startTryRefOfId(options.startStepKey, { ownerScope: ownerScopeOf({ kind: "server", ownerRef }), id });
  /**
   * The tries whose calls before Start are this Start's: the question's or the dig box's own id; the reading its check carries (the same one,
   * unless two pages shared a reading of the same words); and for a dig whose page names no box, the combines over its parent's picks. A dig
   * the server starts itself for the carry-on had no call before it, so it takes none a person's open box made.
   */
  const startTriesOf = (asker: AskAsker, ask: AskRequest, extras: Readonly<{ beforeStartId?: string; principal?: unknown }>, digParentRunId: string | null): readonly string[] => {
    const key = options.startStepKey;
    if (key === undefined || asker.owner === null) return [];
    const ownerScope = ownerScopeOf({ kind: "server", ownerRef: asker.owner.ownerRef });
    const named = tryRefOfId(asker.owner.ownerRef, extras.beforeStartId);
    const ofCheck = ask.start_check === undefined ? null : startTryRefOfCheck(key, ownerScope, ask.start_check.ref);
    return [
      ...(named === null ? [] : [named]),
      ...(ofCheck === null ? [] : [ofCheck]),
      ...(digParentRunId === null || extras.beforeStartId !== undefined || extras.principal !== undefined ? [] : [startDigTryRefOf(key, { ownerScope, parentRunId: digParentRunId })])
    ];
  };
  /**
   * V4 start step, Task 56: POST /v1/asks after the body's checks, as one step the route and the carry-on share: the Free notice
   * lock, Decision 13's public branch, the dig's admission, Task 36's hand-over, the question check, `submit`, the dig's join and
   * picks, the public join, the Free notice and the purpose lines. It answers the route's reply as data: ACCEPTED (202, its body,
   * `public_dig_not_joined` included) or REFUSED (the route's refusal; `body.error` is its code). `extras.principal` is set only by
   * the carry-on ports (a server principal's carry-on dig); `extras.savedQuestionId` only by the route.
   */
  type AskReservation = { held: Readonly<{ ports: PrivateCopyPorts; ownerRef: string; id: string }> | null;
    /** The cards of a public debate this Start holds for the run it makes, until its dig has joined with them. */
    cards: Readonly<{ tree: PublicTreeOptions["tree"]; ownerRef: string; runId: string }> | null };
  /**
   * A dig kept private reserves its place on the person's copy before the question check; from then until its run is made, every way out of
   * Start (a refusal, a throw anywhere) gives the reservation back, awaited, so the copy's Delete never waits for a dig that was not started.
   * A give-back that fails is logged with its code (the reservation then holds the Delete back for an hour at most). Once the run is made
   * the reservation is the join's, and is never given back. The cards of a public debate are held the same way, and given back whenever the
   * dig did not join; a give-back that fails is logged, and the hold then ends by itself within minutes.
   */
  const askAsOwner = async (asker: AskAsker, ask: AskRequest, extras: Readonly<{ savedQuestionId?: string; digBriefRef?: string; readsTypedTexts?: true; beforeStartId?: string;
    principal?: Pick<Extract<AskPrincipal, { kind: "server" }>, "carryOn"> }> = {}): Promise<AskAsOwnerOutcome> => {
    const reservation: AskReservation = { held: null, cards: null };
    try {
      return await askAsOwnerHolding(asker, ask, extras, reservation);
    } finally {
      const cards = reservation.cards;
      if (cards !== null) await cards.tree.releaseCards(cards.ownerRef, cards.runId).catch((error: unknown) => {
        console.error(JSON.stringify(Object.freeze({ event: "api.public_cards.not_released", run_id: cards.runId, diagnostic: apiOperationalErrorDiagnostic(error) })));
      });
      const unused = reservation.held;
      reservation.held = null;
      if (unused !== null) {
        try {
          const given = await unused.ports.copies.releaseReservation(unused.ownerRef, unused.id);
          if (given === "RUN_MADE") console.error(JSON.stringify(Object.freeze({ event: "api.private_copy.reservation_run_made", reservation_id: unused.id })));
        } catch (error) {
          // Its code: the database's SQLSTATE, or a code-shaped message (never free text).
          const record = error !== null && typeof error === "object" ? error as Readonly<{ code?: unknown; message?: unknown }> : {};
          const code = typeof record.code === "string" && /^[0-9A-Z]{5}$/u.test(record.code) ? record.code
            : typeof record.message === "string" && /^[A-Z][A-Z0-9_]{0,95}$/u.test(record.message) ? record.message : "UNKNOWN";
          console.error(JSON.stringify(Object.freeze({ event: "api.private_copy.reservation_not_released", reservation_id: unused.id, code,
            diagnostic: apiOperationalErrorDiagnostic(error) })));
        }
      }
    }
  };
  /**
   * A public dig on an open point of the person's own answer, linked to their debate by the server itself, once it has joined: under the place it
   * was sent with, which moves with the answer, and under one that does not, the point's own name or its path. The page's own link call comes
   * after and changes nothing (the first link stands). A link that fails is logged and never changes the 202.
   */
  const linkOpenPointDig = async (ownerRef: string, parent: AskParent, childRunId: string, positionRef: string): Promise<void> => {
    try {
      const outcome = await options.accountMemory?.recordDigLink(ownerRef, parent.parent_run_id, { child_run_id: childRunId, mode: parent.mode,
        places: [...parent.places, publicAddedPathPlaceOf(positionRef) ?? `path:${positionRef}`] });
      if (outcome !== undefined && outcome !== "RECORDED") console.error(JSON.stringify({ event: "api.dig.open_point_not_linked", run_id: childRunId, outcome }));
    } catch (error) {
      console.error(JSON.stringify({ event: "api.dig.open_point_not_linked", run_id: childRunId, diagnostic: apiOperationalErrorDiagnostic(error) }));
    }
  };
  const askAsOwnerHolding = async (asker: AskAsker, ask: AskRequest, extras: Readonly<{ savedQuestionId?: string; digBriefRef?: string; readsTypedTexts?: true; beforeStartId?: string;
    principal?: Pick<Extract<AskPrincipal, { kind: "server" }>, "carryOn"> }>, reservation: AskReservation): Promise<AskAsOwnerOutcome> => {
    const owner = asker.owner;
    const request: AskerOfRequest = owner === null ? Object.freeze({ session: asker.session }) : Object.freeze({ session: asker.session, authenticatedSession: owner });
    const refusedWith = (answer: Pick<RouteAnswer, "status" | "body">): AskAsOwnerOutcome =>
      Object.freeze({ kind: "REFUSED", status: answer.status, body: answer.body });
    // The name the server gives an open point of a public page is made here and taken from nobody: refused before anything is read.
    if ([ask.parent, ask.public_parent].some((asked) => asked !== undefined && namesServerMadePlace(asked))) return refusedWith(serverMadePlaceAnswer());
    const savedQuestionId = extras.savedQuestionId;
    // V4 start step, Task 36: the active version, read once for this ask (the Free notice lock and the hand-over), and the person's
    // plan, decided once (the lock and the Free notice record after submit), each only when asked for.
    let viewRead: ReturnType<typeof admissionView> | null = null;
    const viewOnce = (): ReturnType<typeof admissionView> => viewRead ??= admissionView();
    const askSettings = Object.freeze({ plan_tier: ask.plan_tier, composition_budget_tier: ask.composition_budget_tier, depth_params: ask.depth_params });
    const decideFor = (ownerRef: string) => decideRoomSettingsAndPlan(askSettings, ownerRef, options.askBilling);
    let decidedPlan: ReturnType<typeof decideFor> | null = null;
    const decidedOnce = (ownerRef: string): ReturnType<typeof decideFor> => decidedPlan ??= decideFor(ownerRef);
    // V4 start step, Task 36 (ask-f2; owner answer Q14): THE FREE NOTICE LOCK. A new question from a person on the Free plan that
    // arrives without the notice flag is refused with a plain code, before the dig checks, the question check, the room or any
    // charge; the page then shows the notice and sends again. Only where the start step runs: its switch is the version's, the same
    // for every plan (`startStepOnInView`), so a version without it reads no plan here and an old page's Free question goes through
    // as today. Digs and public digs are contributions and are never held; an internal grant decides premium; a site with no plans
    // has no plan id.
    const newQuestion = ask.parent === undefined && ask.public_parent === undefined;
    if (owner !== null && newQuestion && startStepOnInView(await viewOnce())) {
      const decided = await decidedOnce(owner.ownerRef);
      const switchOn = startWidthsOfView(await viewOnce(), debateShapePlanKeyOf(decided.planId, decided.settings.plan_tier)) !== null;
      if (freeNoticeMissing({ ask, signedIn: true, decided: { planTier: decided.settings.plan_tier, planId: decided.planId }, switchOn })) {
        return refusedWith({ status: 403, body: { error: FREE_PUBLIC_NOTICE_REQUIRED, message: FREE_PUBLIC_NOTICE_REQUIRED } });
      }
    }
    // Plan 2026-10-30 dig-model revision W3-2: a dig's own checks come before the question check (a paid site call) and
    // before the room, so a refused dig is charged nothing. Without the dig model the parent is not read (as before).
    // Decision 13: a dig on a public debate: named by the page it was started from, or by the author's own map once the debate is public. Every dig on a public debate is a contribution, whoever
    // digs, and joins the public tree on the person's own credit; a debate that is not public is the closed 404, whatever was guessed.
    // The end game, stage 2: a dig on an open point of the person's own published debate goes where that point is seen, and the server says where.
    // The ask only repeats what its page showed (`only_you`): beside anything but that one place it is no request a page sends, and a side other than
    // the server's is an old page's. Both are refused here, before anything is asked, started or charged, so a
    // point read as "only you" never goes public, nor the other way round. A point only they see takes the road of a dig on a private debate.
    const askedAlone = ask.parent?.only_you === true ? ask.parent : null;
    const onlyYou = askedAlone !== null;
    if (askedAlone !== null && (ask.public_parent !== undefined || askedAlone.keep_private === true || askedAlone.picks !== undefined
      || askedAlone.places.length !== 1 || parseEndGamePlace(askedAlone.places[0]!) === null)) {
      return refusedWith({ status: 400, body: { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" } });
    }
    // Whether the person's own page stands still could not be read: nothing starts, so nothing goes public that the page may have called private.
    let openPoint: OpenPointAsked | null;
    let publicParentRef: PublicDigParent | null;
    try {
      openPoint = ask.parent === undefined || ask.public_parent !== undefined ? null : await openPointAsked(request, ask.parent);
      // Whose side the point is on cannot be told now: as below, try again. Only a point that is really gone, or on another side, is an old page's.
      if (openPoint?.side === "UNREAD") return refusedWith(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
      if (openPoint?.side === "NO_PAGE") return refusedWith(await publicPageGoneAnswer(openPoint.publicationRef!));
      if (openPoint !== null && (openPoint.side === "GONE" || onlyYou !== (openPoint.side === "ONLY_YOU"))) return refusedWith(malformedDig("OPEN_POINT_GONE"));
      publicParentRef = openPoint?.side === "ONLY_YOU" ? null : await publicParentOf(ask, owner?.ownerRef);
    } catch (error) {
      if (ask.parent === undefined || error instanceof MadeByNewerReleaseError) throw error;
      return refusedWith(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
    }
    // The page said this dig stays private, and the server finds no private dig (it failed meanwhile): nothing starts, and never on the public page.
    if (ask.parent?.stays_private === true && publicParentRef !== null) return refusedWith(privateCopyRefusedAnswer("KEEP_PRIVATE_PLACE_INVALID"));
    // A dig kept on the person's private copy of the public debate (./private-copy.ts): asked so on a public page's place (`keep_private`),
    // or dug under a place one of their own private digs found, which is always private whatever the page sends (the server's own rows say
    // the parent is a dig on their copy). Each refusal comes before anything is charged, and none makes the dig public instead.
    // While the switch is off nothing of the copy is read at all and Start is exactly as before: no run can be a dig on a copy, since
    // nothing joins one (only this route calls 0256's join, and only while the switch is on).
    const copyOffered = options.privateCopy !== undefined && options.privateCopy.offered ? options.privateCopy : null;
    // The box ticked on the author's own map (`parent.keep_private`): honoured only when the server itself found the parent is the person's
    // own published debate on a public page (publicParentOf resolved it to the debate itself, not to a dig in its tree, and the run is theirs).
    // Anywhere else it is refused with its own code before anything is reserved or charged: never ignored, never made public instead. When
    // whether the run is theirs could not be read just now, nothing starts and the page may try again.
    if (ask.parent?.keep_private === true) {
      const placed = owner !== null && ask.public_parent === undefined && publicParentRef !== null && (publicParentRef.dig_ref ?? null) === null
        && options.digModel !== undefined;
      if (!placed) return refusedWith(privateCopyRefusedAnswer("KEEP_PRIVATE_PLACE_INVALID"));
      let level: Awaited<ReturnType<NonNullable<typeof options.digModel>["readDigLevel"]>>;
      try {
        level = await options.digModel!.readDigLevel(owner.ownerRef, ask.parent.parent_run_id);
      } catch {
        return refusedWith(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
      }
      if (level === null) return refusedWith(privateCopyRefusedAnswer("KEEP_PRIVATE_PLACE_INVALID"));
    }
    const keepPrivate = publicParentRef !== null && (ask.public_parent?.keep_private === true || ask.parent?.keep_private === true);
    let heldParent: PrivateCopyDig | null = null;
    // A parent in the public tree is never a dig on a copy (0256 refuses to join one), so only a parent the public tree does not hold is asked.
    if (copyOffered !== null && owner !== null && ask.parent !== undefined && publicParentRef === null && openPoint?.side !== "ONLY_YOU") {
      let found: Awaited<ReturnType<typeof privateCopyParentOf>>;
      try {
        found = await privateCopyParentOf(copyOffered, owner.ownerRef, ask.parent.parent_run_id);
      } catch {
        // Unsure whether the parent is a dig on the person's copy: nothing starts, so nothing of the copy is dug as anything else.
        return refusedWith(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
      }
      // A dig on someone else's copy, or on a copy deleted or taken down, is dug as an unknown run would be.
      if (found?.kind === "GONE") return refusedWith({ status: 404, body: { error: "RUN_NOT_FOUND" } });
      heldParent = found?.dig ?? null;
    }
    let held: Readonly<{ publicationRef: string; parentRunId: string; parentRef: string | null; positionRef: string }> | null = null;
    let heldLevel: number | undefined;
    if (keepPrivate || heldParent !== null) {
      if (copyOffered === null) return refusedWith(privateCopyRefusedAnswer("KEEP_PRIVATE_NOT_OFFERED"));
      if (owner === null) return refusedWith({ status: 404, body: { error: "RUN_NOT_FOUND" } });
      // Paid only, as the server decides it: a site with no plans has no paid plan to read.
      const decided = await decidedOnce(owner.ownerRef);
      if (options.askBilling === undefined || decided.planId === null || decided.settings.plan_tier !== "premium") {
        return refusedWith(privateCopyRefusedAnswer("KEEP_PRIVATE_NEEDS_PAID_PLAN"));
      }
    }
    let publicAdmission: Extract<PublicDigAdmission, { kind: "ADMIT" }> | null = null;
    let pageAtAdmission: PageAtAdmission | null = null;
    if (publicParentRef !== null) {
      if (keepPrivate && await copyOffered!.isUnderReview(publicParentRef.public_ref)) {
        return refusedWith(privateCopyRefusedAnswer("KEEP_PRIVATE_DEBATE_HIDDEN"));
      }
      // Read before the page is, so that a review step after either is told; one that cannot be read refuses nothing here.
      const mark = keepPrivate ? null : await options.publicTree?.readPageMark?.(publicParentRef.public_ref).catch(() => null) ?? null;
      // Kept private from an open point of the answer: one the page does not have at that place is looked for on the person's own copy.
      const copyRead: { kind?: Awaited<ReturnType<typeof privateCopyDebateOf>>["kind"] } = {};
      const readCopy = !keepPrivate || owner === null ? undefined : async (): Promise<PublicDebate | null> => {
        const read = await privateCopyDebateOf(copyOffered!, owner.ownerRef, publicParentRef.public_ref).catch(() => Object.freeze({ kind: "UNREAD" as const }));
        copyRead.kind = read.kind;
        return read.kind === "DEBATE" ? read.debate : null;
      };
      const refused = await publicDigRefusal(request, publicParentRef, ask, ask.public_parent !== undefined ? "PAGE" : openPoint?.point, readCopy);
      if ("refused" in refused) {
        // Whether the copy has the point could not be told now, or the copy is closed for a review: never that the point is gone.
        if (copyRead.kind === "UNREAD") return refusedWith(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
        if (copyRead.kind === "UNDER_REVIEW") return refusedWith(privateCopyRefusedAnswer("KEEP_PRIVATE_DEBATE_HIDDEN"));
        const tooDeep = keepPrivate && (refused.refused.body as Readonly<{ error?: unknown }>).error === DIG_TOO_DEEP;
        return refusedWith(tooDeep ? privateCopyRefusedAnswer("KEEP_PRIVATE_TOO_DEEP") : refused.refused);
      }
      publicAdmission = refused.admission;
      // A private copy keeps, and reads again, one card of a dig: several linked are not kept on one.
      if (keepPrivate && publicAdmission.card?.linked !== undefined) {
        return refusedWith({ status: 400, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" }) });
      }
      pageAtAdmission = mark === null || refused.page === null ? null : Object.freeze({ page: refused.page, mark });
      if (keepPrivate && owner !== null) {
        // A place a public dig found is named by the page's public reference of that dig, as the page and the admission name it; the copy's
        // reservation below resolves it. Whether the place may be kept on the copy is decided there, once, before anything is paid for.
        // The dig the place belongs to, by the page's public reference: the one the page named, or the one the server found for the author's map.
        held = Object.freeze({ publicationRef: publicAdmission.publicationRef, parentRunId: publicAdmission.parentRunId,
          parentRef: publicParentRef.dig_ref ?? null, positionRef: publicAdmission.positionRef });
        // An open point of the page's answer must stand on the person's copy too, whose answer can be another version. One the page does not have
        // at that place was found on the copy itself (`readCopy`), and is not asked again.
        const pagePlace = ask.public_parent === undefined || !namesOpenPoint(publicParentRef) ? null : parseEndGamePlace(publicParentRef.places[0]!);
        const point = pagePlace === null || refused.page === null ? openPoint?.point ?? null : publicOpenPointAt(refused.page, pagePlace);
        if (point !== null) {
          const newer = await privateCopyPointRefusal(copyOffered!, owner.ownerRef, publicAdmission.publicationRef, point.text);
          if (newer !== null) return refusedWith(privateCopyRefusedAnswer(newer));
        }
      }
    }
    if (heldParent !== null && ask.parent !== undefined && owner !== null) {
      const closed = privateCopyHeldParentRefusal(heldParent);
      if (closed === "GONE") return refusedWith({ status: 404, body: { error: "RUN_NOT_FOUND" } });
      if (closed !== null) return refusedWith(privateCopyRefusedAnswer(closed));
      // A spent pool starts no dig on a public debate's copy either, as on its page.
      if ((await roomOfPerson(request, owner.ownerRef)).waitsForReset) {
        return refusedWith({ status: 409, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_WAITS_FOR_RESET", message: "PUBLIC_DEBATE_WAITS_FOR_RESET" }) });
      }
      // The place on the private dig's own map, as any dig of the person's own debate finds it; a dig of a copy lands on one of its paths.
      const parent = ask.parent;
      const anchored = await admitDig({ ownerRef: owner.ownerRef, parent, free: false }, {
        readDigLevel: async () => heldParent.dig_level, readPathIndex: (_owner, runId) => digPathIndexFor(request, runId) });
      if (anchored.kind === "MALFORMED") return refusedWith(malformedDig(anchored.reason));
      if (anchored.kind !== "ADMIT") return refusedWith(anchored.kind === "TOO_DEEP" ? privateCopyRefusedAnswer("KEEP_PRIVATE_TOO_DEEP") : { status: 404, body: { error: "RUN_NOT_FOUND" } });
      if (anchored.positionRef === null) {
        return refusedWith({ status: 400, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" }) });
      }
      held = Object.freeze({ publicationRef: heldParent.publication_ref, parentRunId: parent.parent_run_id, parentRef: null, positionRef: anchored.positionRef });
      heldLevel = heldParent.dig_level + 1;
    }
    const digParent = options.digModel === undefined || publicAdmission !== null || heldParent !== null ? undefined : ask.parent;
    let digPositionRef: string | null = null;
    let digOpenPoint: DugOpenPoint | undefined;
    let digRootResult = false;
    // The dig's level, as the room read counts it for its share: the own dig's admission reads it, a public dig's admission names it.
    let digLevel: number | undefined = publicAdmission?.level ?? heldLevel;
    if (digParent !== undefined) {
      const admitted = await digRefusal(request, digParent, {
        plan_tier: ask.plan_tier, composition_budget_tier: ask.composition_budget_tier, depth_params: ask.depth_params
      });
      if ("refused" in admitted) return refusedWith(admitted.refused);
      digPositionRef = admitted.positionRef;
      digOpenPoint = admitted.openPoint;
      digLevel = admitted.level;
    }
    // The end game, stage 1: a dig of a debate whose answer is a thing the person asked for plans that answer written again: on a public page
    // and on a private copy of one by the page's first debate, else by the root of the person's own debate. A dig from an open point of the
    // answer has just read that answer, so it needs no second word for it.
    const digPage = publicAdmission?.publicationRef ?? heldParent?.publication_ref;
    if (digPage !== undefined) digRootResult = await digRootHasEndGame({ page: digPage });
    else if (digParent !== undefined) digRootResult = digOpenPoint !== undefined || await digRootHasEndGame({ parentRunId: digParent.parent_run_id });
    // V4 start step, Task 75c (owner answer Q15, 5 Nov): a dig, own or public, is written at its parent debate's reading level,
    // whatever this request names (another is ignored, never refused); a parent asked without one gives the dig none. Read from the
    // parent's stored ask once the dig is admitted; without the reader (or a parent that cannot be read) the ask stays as sent.
    // Task 75d (owner's second-round answers: "every dig is stored and priced at its debate's level"): priced at it too (the length its
    // level picks, digDepthParamsAtParentLevel). A dig on a public page whose run the person cannot read (someone else's: the run's
    // own policy) follows the level the page shows, a page published without one reading as Plain words.
    const levelParentRunId = publicAdmission?.parentRunId ?? ask.parent?.parent_run_id ?? null;
    if (levelParentRunId !== null) {
      const parentAsk = options.application.readStoredAsk === undefined ? null : await options.application.readStoredAsk(levelParentRunId);
      const pageLevel = publicAdmission === null ? null
        : publicAdmission.readingLevel === undefined ? {} : { readingLevel: publicAdmission.readingLevel };
      ask = Object.freeze({ ...ask, depth_params: digDepthParamsAtParentLevel(ask.depth_params, parentAsk?.depthParams ?? pageLevel) });
    }
    // A dig kept private: its place on the person's copy is decided once, now, before the question check and before the run is made and
    // charged, under the copy's and the public tree's locks (0262's reservation); the join after the run is made takes that decision. A
    // refusal here charges nothing and asks no check; a reservation that cannot be made starts nothing.
    // The run's id is chosen here, by the server, and named by the reservation before the run exists; the run is then made with it.
    const heldRunId = held !== null && copyOffered !== null && owner !== null ? randomUUID() : undefined;
    if (held !== null && copyOffered !== null && owner !== null && heldRunId !== undefined) {
      const reserved = await privateCopyReserve(copyOffered, { ownerRef: owner.ownerRef, ...held, runId: heldRunId });
      if (reserved.kind === "REFUSED") return refusedWith(reserved.answer);
      reservation.held = Object.freeze({ ports: copyOffered, ownerRef: owner.ownerRef, id: reserved.reservationId });
    }
    // The copy a brief for this dig must have been written from: a dig that goes on the person's live copy takes only a brief signed for that
    // copy (its id, version, moment and the page's text revision, so a brief written before a review changed what the copy shows is out of
    // date), never one of the public page or of another copy; with no live copy yet, the dig makes one from the page as it is now, and a brief
    // of the page itself stands as before. Read only when the ask carries something a brief signed; a copy or revision that cannot be read
    // starts nothing (the reservation is given back), as Start's other copy reads do.
    let briefCopy: PrivateCopyBriefScope | null = null;
    if (held !== null && copyOffered !== null && owner !== null && (extras.digBriefRef !== undefined || ask.start_paths !== undefined)) {
      try {
        const live = await copyOffered.copies.readOwnCopy(owner.ownerRef, held.publicationRef);
        briefCopy = live === null ? null : await privateCopyBriefScopeRead(copyOffered, owner.ownerRef, live);
      } catch {
        return refusedWith(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
      }
    }
    // A copy's brief is signed with the ids as the database spells them (lower case); a page's brief as before, with the ids as they came.
    const briefParentOf = (runId: string): string => (briefCopy === null ? runId : runId.toLowerCase());
    const briefPageOf = (publicationRef: string): string => (briefCopy === null ? publicationRef : publicationRef.toLowerCase());
    if (options.questionCheck === undefined) {
      return refusedWith({ status: 503, body: { error: "QUESTION_CHECK_UNAVAILABLE", message: "QUESTION_CHECK_UNAVAILABLE" } });
    }
    // W3-7: what the dig's parent offered, read once for the dig (its picks' authors at Start, then the picks kept after the join).
    const digSuggestionText = options.digSuggestionText ?? digSuggestionTextFromAnswer((parentRunId) =>
      options.application.readRunAnswer(parentRunId, request.session, ownershipFor(request)),
    // What would change the answer is the story's line, as the map shows it.
    async (answer) => (await options.stories?.readStory({ answerId: answer.answer_id, answerVersion: answer.answer_version,
      ownership: ownershipFor(request) }))?.body?.short.change.text ?? null);
    // V4 start step, Task 36 (spec 2026-11-03 §4.2; read-d2, choose-d2; owner answer Q8): THE HAND-OVER. A signed-in ask that carries
    // start members or a dig's picks: the paths signed at Next, verified with the one binding Next derives (startStepBindingOf),
    // under the active version, or one path per pick (their authors read only where the step runs for the dig). A refusal is
    // answered here, before the question check and before anything is charged or sealed: 400 INVALID or TOO_MANY, 409 STALE or NARROWED.
    // Task 36b (spec: "Digs work the same way"): the dig the hand-over reads, own or public, by one rule: its parent's run and its picks.
    // A public dig's parent is the run behind the page (admitPublicDig's, never one the page sends), and its picks are never passed off as
    // an AI's here: nothing of a stranger's debate is read to compare them with, so each is `digPickAuthorOf(pick, null)`, and the check before
    // Start reads them so. (Who wrote them is said once that check has passed, from the decision below, `publicDigStartDecision`'s, which the
    // picks kept for the check after the dig carry too.)
    // A dig under a place of the person's own private dig reads that dig's own suggestions, as a dig of their own debate does.
    const ownParentOfStart = digParent ?? (heldParent !== null ? ask.parent : undefined);
    const digOfStart = ownParentOfStart !== undefined ? { parentRunId: ownParentOfStart.parent_run_id, picks: ownParentOfStart.picks ?? [], places: ownParentOfStart.places, own: true }
      : publicAdmission === null ? null : { parentRunId: publicAdmission.parentRunId, picks: publicAdmission.picks, places: publicAdmission.places, own: false };
    let start: StartHandOverAtAsk | null = null;
    let startFrom: Parameters<typeof startHandOverOf>[0] | null = null;
    if (owner !== null && (ask.start_check !== undefined || ask.start_paths !== undefined || (digOfStart?.picks.length ?? 0) > 0)) {
      const view = await viewOnce();
      // Where the switch is off nothing runs, so no plan is read for a binding (null: a menu is STALE, the rest is today's ask).
      const binding = !startStepOnInView(view) ? null
        : await startStepBindingOf({ ownerRef: owner.ownerRef, askBilling: options.askBilling, registerVersion: view.registerVersion });
      const digRuns = digOfStart !== null && binding !== null && startWidthsOfView(view, binding.planKey) !== null;
      const dig: StartDig | null = digOfStart === null || !digRuns ? null : Object.freeze({ parentRunId: digOfStart.parentRunId, picks: digOfStart.picks,
        place: digOfStart.places.length === 1 ? digOfStart.places[0]! : null,
        ...(briefCopy === null || held === null ? {} : { briefCopy: { ...briefCopy, publicationRef: held.publicationRef } }),
        pickAuthors: Object.freeze(await Promise.all(digOfStart.picks.map(async (pick) => digPickAuthorOf(pick,
          pick.suggestion_id === null || !digOfStart.own ? null : await digSuggestionText(owner.ownerRef, digOfStart.parentRunId, pick.suggestion_id))))) });
      try {
        startFrom = { key: options.startStepKey, ownerRef: owner.ownerRef, ask, binding, view, dig, now: new Date() };
        start = startHandOverOf(startFrom);
      } catch (error) {
        if (error instanceof TypedDomainError && START_PATHS_REFUSAL_STATUS.has(error.code)) {
          return refusedWith({ status: askRefusalStatus(error.code), body: { error: error.code, message: error.code } });
        }
        throw error;
      }
    }
    // What the person typed goes public word for word when the ask's text will be public (askTextGoesPublic, the rule Next reads too): a
    // new question on the Free plan sent with the Free notice (on the plan decided here, never the page's word), and a dig that joins a
    // public debate, on any plan. For such an ask the same one call is also given the subjects judged only for public text (personal
    // details that could identify a person). A paid plan's own question, one paid for by the team, a dig of a private debate and a dig
    // the server starts itself for the carry-on are judged exactly as before.
    const textGoesPublic = owner !== null && askTextGoesPublic({ newQuestion, publicPages: options.publicTree !== undefined,
      // The plan is read only where it can matter (a new question sent with the notice on a site with public pages).
      freePlan: newQuestion && ask.free_public_notice === true && options.publicTree !== undefined
        && (await decidedOnce(owner.ownerRef)).settings.plan_tier === "free",
      // A dig kept on the person's private copy joins no public debate: its text is judged as a private dig's is.
      noticeShown: ask.free_public_notice === true, joinsPublicDebate: publicAdmission !== null && held === null,
      serverCarryOn: extras.principal?.carryOn !== undefined });
    // Decision 5 of 31 Oct: place, time and purpose lines the question does not already say are checked with it. V4 start step,
    // Task 36 (read-d2, read-d3): with a hand-over, the one text Start's check reads (`startQuestionCheckText`): on the line as
    // checked at Next only what is new (null: nothing, no call), on a line changed on step 2 the whole line, and every own word. Next's
    // check is relied on for text that will be public only when Next judged that line as public text (its signed check says so) and the
    // ask is a new question.
    const nextJudgedEnough = start !== null && start.lock !== null && (!textGoesPublic || (newQuestion && start.checkJudgedAsPublicText));
    // Intent first (plan 2026-12-21, Task 10): "JUST ANSWER IT". A signed-in person's new question sent with no purpose lines and nothing
    // of the start step (step 1's "Just answer it": no answers, no check from Next, no paths) gets the clarifying call here, once, so the
    // debate still knows what the answer should give them: the answers it assumed (the outcome question's with its marks among them) and
    // its harm mark become the ask's purpose lines, stored, checked and handed on as the page's would be. The route has made the
    // clarifying route's own checks already (crisis, consent, the preview's team, the country); the pool is read here as there. A dig, a
    // carry-on, an ask with lines or with either of the start step's members (even a check that did not verify, which leaves `start`
    // null: the person came by step 2), never. Anything that fails (an empty pool, the person's limit, the call's deadline, a reply with
    // no assumed answer) leaves the ask exactly as sent.
    // Its cost names the question's own try, or one made here for a page that named none, and Start gives it to the debate with the others.
    let askedHere: string | null = null;
    const triesOfStart = startTriesOf(asker, ask, extras, digOfStart !== null && digOfStart.picks.length > 0 ? digOfStart.parentRunId : null);
    /** The person's month as it is now, read once: a pool that cannot be read is treated as empty. */
    let poolRead: Promise<Readonly<{ empty: boolean; funding: FundingBasis | null }>> | undefined;
    const poolOnce = (ownerRef: string): Promise<Readonly<{ empty: boolean; funding: FundingBasis | null }>> =>
      poolRead ??= options.askRoom?.readPersonPool === undefined ? Promise.resolve({ empty: false, funding: null })
        : options.askRoom.readPersonPool(ownerRef, new Date()).catch(() => ({ empty: true, funding: null }));
    if (owner !== null && newQuestion && ask.start_check === undefined && ask.start_paths === undefined && ask.purpose_lines === undefined
      && extras.principal?.carryOn === undefined && options.askClarify !== undefined) {
      const reader = options.askClarify;
      const assumed = await (async () => {
        const pool = await poolOnce(owner.ownerRef);
        if (pool.empty) return null;
        // Task 10 follow-up: a page that goes away never cuts this wait short, since the Start goes on without it: the debate takes the
        // answers it is charged for. The Start waits as long as the askClarifyPolicy setting says (15 s), retries included; then the debate starts as
        // sent, and the call it began ends and is the site's. The person's pool, read just above, has no timer of its own.
        askedHere = tryRefOfId(owner.ownerRef, extras.beforeStartId) ?? newStartTryRef();
        const answer = await clarifyForAsk({ owner: { ownerRef: owner.ownerRef, funding: pool.funding }, questionLine: ask.question_line, madeFor: { tryRef: askedHere },
          signal: new AbortController().signal, port: reader, withOutcome: await outcomeQuestionAsked() });
        if (answer === null || answer.source !== "AI") return null;
        const lines = PurposeLinesSchema.safeParse({ answers: assumedPurposeAnswersOf(answer), ...(answer.harm === true ? { harm: true } : {}) });
        return lines.success ? lines.data : null;
      })().catch(() => null);
      if (assumed !== null) ask = Object.freeze({ ...ask, purpose_lines: assumed });
    }
    const wholeLine = questionWithPurposeLines(ask.question_line, ask.purpose_lines);
    // Every text of the ask the person may have written: that line, which says every answer, then each answer's brief it does not hold. A dig on
    // a public debate has all of them judged, so no text stored with it goes unread.
    const wholeText = wholeQuestionCheckText(wholeLine, ask.purpose_lines);
    // A dig on a public debate is judged text by text: what the person typed (each own view, each pick that is not a stored suggestion
    // word for word, each chosen path's words they wrote, and the dig's question line), apart from what they did not write (a suggestion
    // picked as it was, the debate's own question, the dug card's text), which the judge reads as context only (typedTextsOfPublicDig).
    // The judge names the typed texts it finds details in that could identify a person, and proposes a rewrite of each.
    const publicDig = textGoesPublic && !newQuestion && publicAdmission !== null;
    let questionRewritable = false;
    // Start's decision of what was typed is made for a dig on a public page's place whether it joins the page or the person's private copy,
    // and kept with it; only a dig that joins the page is judged text by text (`judgedTyped`).
    const typed = !(publicDig || held !== null) || publicAdmission === null || owner === null ? null : await (async () => {
      const debate = await publicDebateTextsOf(publicAdmission.publicationRef);
      // A suggestion is compared with the one the server stored: on the person's own map, their debate's answer (which they may read),
      // as far as the public page still serves it (ownSuggestionAsServed); on someone else's page, the suggestions that public page offers, word for word. A suggestion the server holds nowhere counts as typed.
      const ownParent = ask.parent;
      const storedSuggestions = await storedSuggestionsOfPublicDig(publicAdmission.picks, ownParent === undefined
        ? { pageSuggestions: debate.suggestions, openQuestions: debate.openQuestions }
        : { ownSuggestionText: (suggestionId) =>
          ownSuggestionAsServed(suggestionId, { ...debate, changedAfterReview: debate.wordsTakenOut }, () => digSuggestionText(owner.ownerRef, ownParent.parent_run_id, suggestionId)) });
      const cards = publicAdmission.card === undefined ? [] : cardsOfDig(publicAdmission.card);
      const asStored = (pick: DigPick, at: number): boolean => pickAsStored(pick, storedSuggestions[at] ?? null);
      const chosen = ask.start_paths === undefined ? null : start?.verified?.paths ?? null;
      // The dig's question line: the lines the server can prove are not the person's go as context (the brief it signed for this person,
      // debate, point and page, kept word for word; the page's readable texts and the picks taken as stored, alone or in the page's own
      // framing sentences); a line that carries a typed pick or path is left to that pick's or path's own judging, never sent as context; the
      // rest is theirs. A brief reference that does not verify proves nothing, so a page that only claims its line is the brief's is typed.
      const ownerScope = ownerScopeOf({ kind: "server", ownerRef: owner.ownerRef });
      const places = [...new Set([...publicAdmission.places, ...publicAdmission.picks.map((pick) => pick.place)])];
      const now = new Date();
      // A dig on the person's live copy reads only a brief signed for that copy (`briefCopy`).
      const copyBinding = briefCopy === null ? {} : { copy: briefCopy };
      const signedLines = options.startStepKey === undefined || extras.digBriefRef === undefined ? null
        : places.map((place) => digBriefLineHashes(options.startStepKey!, { ownerScope, parentRunId: briefParentOf(publicAdmission.parentRunId), place,
          publicationRef: briefPageOf(publicAdmission.publicationRef), ...copyBinding }, extras.digBriefRef, now)).find((lines) => lines !== null) ?? null;
      const signedSlots = options.startStepKey === undefined || extras.digBriefRef === undefined ? null
        : places.map((place) => digBriefSlotsOf(options.startStepKey!, { ownerScope, parentRunId: briefParentOf(publicAdmission.parentRunId), place,
          publicationRef: briefPageOf(publicAdmission.publicationRef), ...copyBinding }, extras.digBriefRef, now)).find((found) => found !== null) ?? null;
      // Once a review has changed the page, or when details were taken out before it was published, a brief written before it, or from the
      // person's own debate (which still holds the words taken out), proves nothing: its lines are judged, and so are its candidates. Only a
      // brief of the page as it is since the newest review does: it says so of itself, by the page's mark. The mark is asked for after the page
      // was read, so a review step in between makes the brief too old, never too new. A page that could not be read may have been changed.
      const briefOfPageNow = debate.read && signedSlots !== null && signedSlots.reviewed === debate.changedAfterReview && (!debate.changedAfterReview
        || (signedSlots.pageMark !== null && signedSlots.pageMark === briefPageMarkOf(await options.publicTree?.readPageMark?.(publicAdmission.publicationRef).catch(() => null) ?? null)));
      const mayHoldRemovedWords = held === null && (debate.wordsTakenOut || !debate.read);
      const briefLines = mayHoldRemovedWords && !briefOfPageNow ? null : signedLines;
      // A brief signed for a copy carries no slots, and none is read for a dig on a live copy whatever it carries.
      const slots = briefOfPageNow ? signedSlots : null;
      // One path per candidate goes untyped only when the paths are exactly the candidates of this same brief, which the server verified.
      const chosenPaths = ask.start_paths?.paths ?? null;
      const startPathsOfBrief = slots !== null && chosenPaths !== null && chosen !== null
        && chosenPaths.every((path) => path.members.length === 1 && "candidate_no" in path.members[0]!)
        && briefCandidatesHash(chosenPaths.map((path) => path.question)) === slots.candidates;
      const paths = !mayHoldRemovedWords || startPathsOfBrief ? chosen : chosen?.map((path, at) =>
        chosenPaths?.[at]?.members.some((member) => "candidate_no" in member) === true ? { ...path, ownWords: [path.title, path.question] } : path) ?? null;
      // Only the texts a person reads on the page prove anything: never its ids, dates, numbers or links. The dug card and the picks taken as
      // stored are the page's own words whatever their shape (a one-word suggestion is still one).
      const proven = eitherProven(provenTextsOf(debate.texts, true),
        provenTextsOf([...cards.map((card) => card.text), ...publicAdmission.picks.filter(asStored).map((pick) => pick.text)]));
      // A line that is a typed pick or path, whole, is that text's own judging; never a line of one on its own (the words sent decide nothing).
      const typedWords = provenTextsOf([...publicAdmission.picks.filter((pick, at) => !asStored(pick, at)).map((pick) => pick.text),
        ...(paths ?? []).flatMap((path) => path.ownWords)].map((text) => text.replace(/\s+/gu, " ").trim()));
      const question = questionLineTypedPart({ questionLine: wholeText, briefLines, proven, typedWords, framing: digFraming ?? shippedDigFraming(), hashOf: briefLineHash });
      questionRewritable = question.typed?.rewritable === true;
      const judged = typedTextsOfPublicDig({
        picks: publicAdmission.picks,
        storedSuggestions,
        paths,
        question: question.typed,
        context: [...cards.map((card) => card.text), ...debate.question, ...question.known]
      });
      // Start's decision for the one check after the dig, kept with it at the join: made apart from what the check before Start reads, and
      // stricter. The question counts as not typed only when it is exactly the one the server builds itself from a brief written from the
      // public page; a pick, only when it is a suggestion the public page offers now, by its id and in its words (publicDigStartDecision).
      const decision = publicDigStartDecision({
        picks: publicAdmission.picks, pageSuggestions: debate.suggestionsById,
        questionIsServers: isServersDigQuestion({ questionLine: ask.question_line, pageQuestion: debate.question[0] ?? "", slots, hashOf: briefLineHash }),
        purposeLinesSent: ask.purpose_lines !== undefined, startCheckSent: ask.start_check !== undefined, startPathsSent: ask.start_paths !== undefined,
        startPathsOfBrief, paths, cardPlace: publicAdmission.card?.place ?? null, cardsLinked: cards.length > 1,
        members: { decisionScope: ask.decision_scope, tierProvenanceRef: ask.tier_provenance_ref, steeringPresets: ask.steering_presets,
          steeringAnnotations: ask.steering_annotations },
        judgeTyped: judged.forJudge.typed.length
      });
      return Object.freeze({ ...judged, decision });
    })();
    const judgedTyped = held === null ? typed : null;
    // Nothing typed at all (a brief kept as it was, suggestions picked as they were): nothing of the person's to judge, so no call.
    const checkedText = judgedTyped !== null ? (judgedTyped.forJudge.typed.length === 0 ? null : wholeText)
      // Final review A1 (completion round): with no hand-over, a brief that says more than its answer is checked with the whole line.
      : start === null ? wholeText
      : startQuestionCheckText({ questionLine: ask.question_line, purposeLines: ask.purpose_lines, ownWords: start.verified?.ownWords ?? [],
        startCheckVerified: nextJudgedEnough, questionEdited: start.questionEdited });
    // Start's own two checks, of what it sends for the first time and of the language when Next did not decide it, count on the person's quota
    // like Next's (./check-charge.ts), for the question's try, which Start then gives to the debate. With no room left in the month, or nobody
    // signed in, they are the site's. They are held until the Start has ended: one the site itself did not start used nothing.
    const decidesLanguage = start === null || start.lock === null;
    const checkCharges = options.checkCharges;
    const startBill: ReturnType<typeof heldBill> | undefined = owner === null || checkCharges === undefined || (checkedText === null && !decidesLanguage) ? undefined : await (async () => {
      const pool = await poolOnce(owner.ownerRef);
      if (pool.empty) return undefined;
      askedHere ??= triesOfStart[0] ?? newStartTryRef();
      return heldBill(checkCharges.billFor({ ownerRef: owner.ownerRef, funding: pool.funding, tryRef: askedHere }));
    })();
    const bill = startBill?.bill;
    const judgedAs: QuestionCheckAsk = { ...(textGoesPublic || judgedTyped !== null ? { textGoesPublic: true } : {}),
      ...(judgedTyped === null ? {} : { typed: judgedTyped.forJudge }), ...(bill === undefined ? {} : { bill }) };
    const outcome = checkedText === null ? null
      : Object.keys(judgedAs).length === 0 ? await options.questionCheck.check(checkedText) : await options.questionCheck.check(checkedText, judgedAs);
    // Each typed text the details were found in, by every place the person typed it, with its rewrite. A rewrite of the question goes
    // only where its first part is the person's: else there is no box it could go back in.
    const typedTexts: QuestionCheckTypedText[] = outcome?.outcome !== "REFUSE" || judgedTyped === null ? []
      : (outcome.found ?? []).flatMap((found) => judgedTyped.refsOf(found.id).map((ref) => ({ ref,
        ...(found.rewrite === undefined || (ref === "question" && !questionRewritable) ? {} : { rewrite: found.rewrite }) })));
    // The one wording a refusal may carry for a page that reads no typed texts: a new question's, of its question box when it was judged
    // from its first words; and on a public dig, the rewrite of its one own view, where the person wrote exactly one.
    const ownViewRefs = publicAdmission?.picks.flatMap((pick, at) => (pick.kind === "OWN_VIEW" ? [`pick:${String(at)}`] : [])) ?? [];
    const oneViewRewrite = judgedTyped === null || new Set(publicAdmission?.picks.filter((pick) => pick.kind === "OWN_VIEW").map((pick) => pick.text.trim())).size !== 1
      ? undefined : typedTexts.find((one) => ownViewRefs.includes(one.ref))?.rewrite;
    const fitted = outcome === null || outcome.outcome !== "REFUSE" ? outcome
      : newQuestion && checkedText !== null && questionCheckFirstPart(checkedText) === questionCheckFirstPart(ask.question_line) ? outcome
      : oneViewRewrite !== undefined ? { ...withoutAlternative(outcome), alternative: oneViewRewrite } : withoutAlternative(outcome);
    const answer = fitted === null ? null : answerForOutcome(fitted, asker.edgeCountry, extras.readsTypedTexts === true ? typedTexts : []);
    if (answer !== null) return refusedWith(answer);
    // The check has passed. On somebody else's public page, a pick Start found to be a suggestion that page offers now, by its id and word for
    // word, is the AIs' and is handed on as theirs, as on the person's own debate; any other stays the person's. The same paths are read once
    // more with those authors, so a path joined from such picks says the same.
    if (start !== null && startFrom !== null && startFrom.dig !== null && digOfStart?.own === false && typed !== null) {
      const { picks } = typed.decision;
      const { dig } = startFrom;
      start = startHandOverOf({ ...startFrom, dig: Object.freeze({ ...dig, pickAuthors: Object.freeze(dig.pickAuthors.map((author, at) =>
        (picks[at]?.asOffered === true ? "AI_SUGGESTION" as const : author))) }) });
    }
    // V4 start step, Task 36: `submit` gets the hand-over as its fourth argument, and three arguments without one; the ask keeps its
    // whole `question_line`, as the person sent it. Task 56: the carry-on's dig adds its `carryOn` to the server principal.
    const handOver: readonly [] | readonly [AskStartHandOver] = start === null ? []
      : [Object.freeze({ binding: start.binding, verified: start.verified, lock: start.lock })];
    const principal: AskPrincipal = owner === null
      ? Object.freeze({ kind: "legacy" as const, legacyAskerId: request.session.asker_id })
      : Object.freeze({ kind: "server" as const, userId: owner.userId, ownerRef: owner.ownerRef, ...extras.principal });
    // A dig on cards of a public debate takes them all now, right before its run is made and charged: of two people who press in the same
    // instant one has the cards, and the other is told, and pays nothing.
    if (publicAdmission?.card !== undefined && held === null && owner !== null && options.publicTree !== undefined) {
      const { tree } = options.publicTree;
      const cards = cardsOfDig(publicAdmission.card);
      const runId = randomUUID();
      const taken = await tree.holdCards({ ownerRef: owner.ownerRef, publicationRef: publicAdmission.publicationRef, runId, positionRefs: cardRefsOfDig(publicAdmission.card) });
      // Nothing starts: the checks Start made are the site's.
      if (taken.outcome === "CARD_TAKEN" || taken.outcome === "NOT_PUBLIC") await startBill?.end(false);
      if (taken.outcome === "CARD_TAKEN") return refusedWith(cardTakenAnswer(taken.state, cards.length === 1 ? undefined : publicAddedPathPlaceOf(taken.cardRef) ?? undefined));
      if (taken.outcome === "NOT_PUBLIC") return refusedWith({ status: 404, body: PublicDigNotFoundSchema.parse({ error: "RUN_NOT_FOUND", message: "PUBLIC_DIG_NOT_PUBLIC" }) });
      reservation.cards = Object.freeze({ tree, ownerRef: owner.ownerRef, runId });
    }
    // A dig's level, and the run id its place on a private copy or its cards were held under, come fifth, after the hand-over (undefined in its
    // place when there is none); an ask that is no dig is submitted as before.
    const chosenRunId = heldRunId ?? reservation.cards?.runId;
    const languageBill = decidesLanguage ? bill : undefined;
    const admittedTail = digLevel === undefined && chosenRunId === undefined && !digRootResult && languageBill === undefined ? undefined
      : Object.freeze({ ...(digLevel === undefined ? {} : { digLevel }), ...(chosenRunId === undefined ? {} : { runId: chosenRunId }),
        ...(digRootResult ? { rootResult: true as const, ...(digPage === undefined ? {} : { onPage: true as const }), ...(digOpenPoint === undefined ? {} : { openPoint: digOpenPoint }) } : {}),
        ...(languageBill === undefined ? {} : { languageBill }) });
    const tail = (admittedTail === undefined ? handOver : [handOver[0], admittedTail]) as
      readonly [startHandOver?: AskStartHandOver, admitted?: Readonly<{ digLevel?: number; runId?: string; rootResult?: true; onPage?: true; openPoint?: DugOpenPoint; languageBill?: CheckBill }>];
    const startTries = [...triesOfStart, ...(askedHere === null || triesOfStart.includes(askedHere) ? [] : [askedHere])];
    let submitted: Awaited<ReturnType<typeof options.application.submit>>;
    try {
      submitted = await options.application.submit(ask, request.session, principal, ...tail);
    } catch (error) {
      // The run was made and its setup failed: the calls before Start were for that debate, so they are given to it, and come back.
      const failedRun = runOfFailedStart(error);
      // An offer of another wording is the language check's own answer, which the person goes on from: it counts, as at Next.
      await startBill?.end(failedRun !== null || error instanceof QuestionLanguageChoiceNeeded);
      if (failedRun !== null && owner !== null) await options.beforeStart?.started({ ownerRef: owner.ownerRef, tryRefs: startTries, runId: failedRun });
      throw error;
    }
    // The run is made: the reservation is now the join's (below), never given back. A join that does not happen here (it fails, or the API
    // stops first) is finished by the runner's sweep, which finds the run by the reservation.
    const reservationId = reservation.held?.id ?? null;
    reservation.held = null;
    await startBill?.end(true);
    const accepted = AskAcceptedSchema.parse(submitted);
    // The debate takes the calls before Start of each try this Start names, so they come back if the site stops it. A giving that fails
    // never changes the 202 (the calls stay counted).
    if (owner !== null) await options.beforeStart?.started({ ownerRef: owner.ownerRef, tryRefs: startTries, runId: accepted.run_ref });
    // V4 start step
    // Task 39e (saved questions spec 2026-11-04 §3.7; owner answer S4 A): the debate is accepted and now holds the question, so the
    // question not started yet it came from goes from the list. 0294: it stays kept, away from the list, until an AI was asked for the
    // debate, one that started at once too: a debate that waits, or goes back in line, can be taken back by its person, and then the question is
    // theirs again. The waker's pass then removes it as Delete does (the caller's own only, its key destroyed first). A refusal above put
    // nothing away; a failure here never changes the 202, and its line names no word: the question stays in the list, seen twice, never lost.
    if (savedQuestionId !== undefined && owner !== null && options.savedQuestions !== undefined) {
      const caller = Object.freeze({ ownerRef: owner.ownerRef, userId: owner.userId });
      const holds = options.savedQuestions.hold !== undefined;
      try {
        if (holds) await options.savedQuestions.hold!(caller, savedQuestionId, accepted.run_ref);
        else await options.savedQuestions.remove(caller, savedQuestionId);
      } catch {
        console.error(JSON.stringify(Object.freeze({ event: holds ? "api.saved_question.hold_failed" : "api.saved_question.remove_failed",
          saved_question_id: savedQuestionId })));
      }
    }
    // Security review F2 (0171): a dig is never published, and is known as one by its own row (identity.dig_run), which the submit's run creation
    // has already written in the same statement as the run (the application marks an owner's ask with a parent or a public parent), for a private
    // dig and a public one alike, so it is there whatever the joins below answer (and before the 202 of a public join that did not take), and stays
    // whatever becomes of the parent.
    // W3-2: at start (started or waiting in line) the server writes the dig's link and joins it to its parent's
    // investigation; a join that does not take leaves the run as it is (the page's own link call is the fallback).
    const digOwner = owner?.ownerRef;
    if (digParent !== undefined && digOwner !== undefined && options.investigations !== undefined) {
      const joined = await joinAtStart({ ownerRef: digOwner, parent: digParent, childRunId: accepted.run_ref, anchor: digPositionRef }, options.investigations);
      // W3-7: a dig that joined keeps what it was made of (0135), for the rewrite of the path its picks are on.
      if ((joined === "JOINED" || joined === "ALREADY") && options.digPicks !== undefined) {
        await recordDigPicksAtStart({ ownerRef: digOwner, parent: digParent, childRunId: accepted.run_ref, positionRef: digPositionRef },
          options.digPicks, digSuggestionText);
      }
    }
    // A dig kept private joins the person's private copy of the public debate, never its tree, by the reservation made before Start: its picks
    // are kept with Start's decision of what was typed (a dig under a private dig's place has no such decision: what it carries came from the
    // copy), and its AIs read the page as the copy has it. A copy gone meanwhile keeps the run as a stray of the page, which its owner reads
    // and deletes with the copy's Delete.
    if (held !== null && digOwner !== undefined && copyOffered !== null && reservationId !== null) {
      const parentPicks = publicAdmission?.picks ?? ask.parent?.picks ?? [];
      const decided = publicAdmission === null ? null : publicDigStartKept(publicAdmission.picks, typed === null ? null : typed.decision);
      const kept = decided?.picks ?? await Promise.all(parentPicks.map(async (pick) => Object.freeze({ author: digPickAuthorOf(pick, pick.suggestion_id === null ? null
        : await digSuggestionText(digOwner, held!.parentRunId, pick.suggestion_id).catch(() => null)), text: pick.text, suggestionId: pick.suggestion_id })));
      const joined = await joinPrivateCopyAtStart(copyOffered, { ownerRef: digOwner, childRunId: accepted.run_ref, publicationRef: held.publicationRef,
        reservationId, picks: parentPicks, kept,
        nothingTyped: decided?.nothingTyped ?? false, ...(publicAdmission?.card === undefined ? {} : { card: publicAdmission.card }),
        ...(publicAdmission?.openPoint === undefined ? {} : { openPoint: publicAdmission.openPoint }), now: new Date() });
      // Kept as a stray, or left for the runner's sweep to place: said plainly, and never public.
      if (!("copy" in joined)) return Object.freeze({ kind: "ACCEPTED", status: 202, body: { ...accepted, private_copy_not_joined: true } });
      return Object.freeze({ kind: "ACCEPTED", status: 202, body: { ...accepted, on_private_copy: joined.copy } });
    }
    // Decision 13: a public dig's own run joins the public tree, with its copy of the page and its picks.
    if (publicAdmission !== null && digOwner !== undefined && options.publicTree !== undefined) {
      // What Start decided the person typed is kept with the dig, so the one check after it reads this decision (none: typed). The database's
      // public join refuses a run that is a dig of a copy or a stray itself; while the switch is on the API asks first too, and an unanswered
      // question refuses the join (the dig is then charged and not joined). While it is off nothing is asked.
      const privateCopy = copyOffered;
      const joined = await joinPublicDigAtStart({ ownerRef: digOwner, childRunId: accepted.run_ref, admission: publicAdmission, now: new Date(), pool: options.publicTree.pool, tree: options.publicTree.tree,
        contributions: options.publicTree.contributions, readPublicPageForDig: options.publicTree.readPublicPageForDig, pageAtAdmission,
        ...(options.publicTree.readPageMark === undefined ? {} : { readPageMark: options.publicTree.readPageMark }),
        startDecision: typed === null ? null : typed.decision,
        ...(privateCopy === null ? {} : { onPrivateCopy: async (runId: string) => (await privateCopy.digOfRun(runId)) !== null }) });
      // A join admitted a moment ago is refused now only by a race (the page or its root made private meanwhile, a climb past level 10) or a store that failed in between, and that
      // can only be said plainly: the debate runs as the person's own, a dig all the same by its row above, and the page is left alone.
      if (joined !== "JOINED" && joined !== "ALREADY") return Object.freeze({ kind: "ACCEPTED", status: 202, body: { ...accepted, public_dig_not_joined: true } });
      reservation.cards = null;
      if (openPoint?.side === "PUBLIC" && ask.parent !== undefined) await linkOpenPointDig(digOwner, ask.parent, accepted.run_ref, publicAdmission.positionRef);
    }
    // Decision 13: the page showed the Free notice, on the Free plan: this debate goes public when finished, after the AI check. A dig is a contribution instead; a paid plan's flag means nothing.
    // V4 start step, Task 36: the plan the lock decided, when it did (no second call).
    if (ask.free_public_notice === true && newQuestion && digOwner !== undefined && options.publicTree !== undefined) {
      const decided = await decidedOnce(digOwner);
      if (decided.settings.plan_tier === "free") {
        await options.publicTree.contributions.recordFreeNotice(digOwner, accepted.run_ref).catch(() => undefined);
      }
    }
    // Decision 5 of 31 Oct: a new debate's place, time and purpose lines, stored encrypted at the ask. A dig reads its first debate's.
    if (ask.purpose_lines !== undefined && ask.parent === undefined && ask.public_parent === undefined
      && digOwner !== undefined && options.purposeLines !== undefined) {
      await recordPurposeLinesAtAsk({ ownerRef: digOwner, runId: accepted.run_ref, lines: ask.purpose_lines }, options.purposeLines);
    }
    return Object.freeze({ kind: "ACCEPTED", status: 202, body: accepted });
  };

  /**
   * Decisions 29 and 31: the clarifying questions for step 2, before a debate exists. A signed-in person only. The question reaches the AI only when the
   * ask itself could send it there: not a question in crisis (their words go to no model, as on POST /v1/asks), never before the sensitive-data
   * consent, never off the preview's team, never from a blocked country, and never on an empty pool, for the call counts in the person's quota. In each
   * of those cases, as on any failure, the answer is NONE: the page shows no questions and the person carries on. This route never stands between a
   * person and Start.
   */
  api.post("/v1/asks/clarify", routePolicy("POST /v1/asks/clarify"), async (request, reply) => {
    const asker = request.authenticatedSession;
    if (asker === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const body = AskClarifyRequestSchema.safeParse(request.body);
    if (!body.success || Buffer.byteLength(body.data.question_line, "utf8") > ASK_QUESTION_MAX_BYTES) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    const question = body.data.question_line;
    // V4 start step, Task 76d (read-f1): the questions shown for an earlier wording and the person's answers (a typed "Other…" answer is
    // their own words, so it is read for crisis words too); the reading frames them only once version 2 of the call is sealed.
    const earlier = body.data.earlier ?? null;
    const none = { source: "NONE" as const };
    // Whether the page is still there when the reply comes, and, when it is not, whether the question the account keeps took it: that decides
    // who pays (ask-clarify.ts, Money).
    const gone = startClientGoneOf(reply);
    let keptHere = false;
    const keep = (clarify: AskClarifyResponse) => {
      keptHere = true;
      return startKeeping.finish(callerOfAsker(asker), null, { kind: "CLARIFY", readLine: question, clarify });
    };
    const listener: AskClarifyListener = { listening: () => !gone.aborted, keep: async (clarify) => await keep(clarify) === "KEPT" };
    // The question and the answers are screened together under the same caps as the ask's (crisisCheckTexts): a text or a
    // request past its cap is answered as a crisis would be, with no questions.
    const mayAsk = options.askClarify !== undefined
      && !crisisCheckTexts([question, ...(earlier?.answers ?? []).map((given) => given.answer)])
      && previewAskAdmits(previewConfig, options.previewTeamUserIds, options.previewAsksOpen, asker.userId)
      && (options.countryGate?.ask(sourceFor(request)) ?? null) === null
      && options.sessions?.readSensitiveDataConsent !== undefined
      && await options.sessions.readSensitiveDataConsent(asker) === "given";
    if (!mayAsk) return reply.send(none);
    // A pool that cannot be read is treated as empty: nothing is spent that cannot be counted, and the person carries on.
    // A page that came back only hears what is still being written or was just written: it spends nothing, so no pool is read for it.
    // A page that shows the outcome question asks for it; an older page never does. It is asked only under settings that write what it offers
    // (outcomeQuestionAsked); under any other the page shows the other questions alone.
    const withOutcome = body.data.with_outcome === true && await outcomeQuestionAsked();
    // The call may outlive this process's stop, so while it drains the listening ends with 503 (nobody had the reply here), and the page
    // listens again at the next process.
    let letGo = false;
    const heard = body.data.join_only !== true ? none : await startAnswerOrDraining(Promise.resolve(options.askClarify!.joined?.(asker.ownerRef, question,
      withOutcome, { ...listener, listening: () => !letGo && !gone.aborted })), () => options.readiness?.draining() ?? false);
    if (heard === "DRAINING") {
      letGo = true;
      return reply.status(503).header("cache-control", "no-store").send({ error: "DRAINING", message: "DRAINING" });
    }
    if (body.data.join_only === true) return reply.send(AskClarifyResponseSchema.parse(heard ?? none));
    const pool = options.askRoom?.readPersonPool === undefined ? { empty: false, funding: null }
      : await options.askRoom.readPersonPool(asker.ownerRef, new Date()).catch(() => ({ empty: true, funding: null }));
    if (pool.empty) return reply.send(none);
    const madeFor = { tryRef: tryRefOfId(asker.ownerRef, body.data.before_start_id) };
    const answer = AskClarifyResponseSchema.parse(await options.askClarify!.read(asker.ownerRef, question, pool.funding, madeFor, earlier, withOutcome, listener));
    // An answer given is kept with the question at once, whether or not the page is still there to save it (gone, it was offered there already).
    if (answer.source === "AI" && !keptHere) void keep(answer);
    return reply.send(answer);
  });

  /**
   * A DIG'S BRIEF INSIDE THE PERSON'S PRIVATE COPY of a public debate (./private-copy.ts): the place is checked as Start would check that dig,
   * then the brief is written from the copy's own text of the place. `target`: the copy's page and its place, named by the page (a public
   * dig's reference shown on the copy, or one of the person's own digs' rows on it), or by the server for a dig of the person's own dig of
   * the copy (`ownRunId`, found from its rows when the page names that dig's own debate). Refused, in Start's order and with its codes: a plan
   * that is not paid (403), the public debate hidden for a review (409), the public page's own admission of the place (its codes; too deep is
   * the copy's own), a copy closed for good or deleted (404), and the copy's reservation, asked read only (0272: the place newer than the copy,
   * the parent unknown, removed or hidden by a review, the level): nothing is charged and no AI is asked. A check that cannot be made is
   * "try again" (503). With no live copy the dig would make one from the public page as it is now, so the brief is written from that page.
   * The source is the copy as its page and its digs' material read it, so what a review hid from the copy never reaches the AI. The brief is
   * signed for the copy (its id, version, the page change it rests on and the page's text revision), or, with no copy yet, for the page;
   * never with lines that vouch that nothing was typed.
   */
  type CopyBrief = Readonly<{ kind: "REFUSED"; answer: Readonly<{ status: number; body: unknown }> }> | Readonly<{ kind: "NONE" }>
    | Readonly<{ kind: "SOURCE"; source: DigBriefSource | null; language: string | null; digsRunId: string; publicationRef: string; scope: PrivateCopyBriefScope | null }>;
  const copyBriefOf = async (request: AskerOfRequest & Readonly<{ authenticatedSession: Pick<AuthenticatedSession, "ownerRef" | "userId"> }>, ports: PrivateCopyPorts,
    target: Readonly<{ publicationRef: string; digRef: string | null; ownRunId: string | null; place: string }>): Promise<CopyBrief> => {
    const refused = (answer: Readonly<{ status: number; body: unknown }>): CopyBrief => Object.freeze({ kind: "REFUSED" as const, answer });
    const ownerRef = request.authenticatedSession.ownerRef;
    const settings = Object.freeze({ plan_tier: "premium" as const, composition_budget_tier: "low" as const,
      depth_params: roomDepthParams(AskRoomQuerySchema.parse({ plan_tier: "premium", composition_budget_tier: "low", depth: "1" })) });
    // Paid only, as Start decides it: a site with no plans has no paid plan to read.
    const decided = await decideRoomSettingsAndPlan(settings, ownerRef, options.askBilling);
    if (options.askBilling === undefined || decided.planId === null || decided.settings.plan_tier !== "premium") {
      return refused(privateCopyRefusedAnswer("KEEP_PRIVATE_NEEDS_PAID_PLAN"));
    }
    if (await ports.isUnderReview(target.publicationRef)) return refused(privateCopyRefusedAnswer("KEEP_PRIVATE_DEBATE_HIDDEN"));
    let copy: Awaited<ReturnType<PrivateCopyPorts["copies"]["readOwnCopy"]>>;
    try {
      copy = await ports.copies.readOwnCopy(ownerRef, target.publicationRef);
    } catch {
      return refused(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
    }
    if (copy?.state === "TAKEN_DOWN") return refused({ status: 404, body: { error: "RUN_NOT_FOUND" } });
    if (copy?.state === "UNDER_REVIEW") return refused(privateCopyRefusedAnswer("KEEP_PRIVATE_DEBATE_HIDDEN"));
    // The place's dig: one of the person's own digs of the copy (by its run, or by its row the page names), else a public dig or the debate.
    const own = target.ownRunId !== null
      ? (copy === null ? null : copy.digs.find((dig) => dig.dig_run_id.toLowerCase() === target.ownRunId!.toLowerCase()) ?? null)
      : copy === null || target.digRef === null ? null : privateCopyOwnDigOf(copy, target.digRef);
    if (target.ownRunId !== null && own === null) return refused({ status: 404, body: { error: "RUN_NOT_FOUND" } });
    let digsRunId: string;
    let positionRef: string;
    let publicationRef = target.publicationRef;
    let sourceRef: string | null;
    // An open point of the answer: of the page's own list, anybody's, of the copy's own list, or by its place in the author's own list, theirs alone.
    let openPoint: OpenPointAsked | null = null;
    let pagePoint: Readonly<{ point: OpenPoint; list: OpenList | null }> | null = null;
    let copyPoint: OpenPoint | null = null;
    if (own !== null && copy !== null) {
      const runId = "runId" in own ? own.runId : own.dig_run_id;
      const level = "digLevel" in own ? own.digLevel : own.dig_level;
      if (level + 1 > DIG_LEVEL_MAX) return refused(privateCopyRefusedAnswer("KEEP_PRIVATE_TOO_DEEP"));
      // A spent pool starts no dig on a public debate's copy either, as on its page.
      if ((await roomOfPerson(request, ownerRef)).waitsForReset) {
        return refused({ status: 409, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_WAITS_FOR_RESET", message: "PUBLIC_DEBATE_WAITS_FOR_RESET" }) });
      }
      // The place on the private dig's own map, as Start finds it for a dig under it.
      const anchored = await admitDig({ ownerRef, parent: { parent_run_id: runId, places: [target.place], mode: "quick" }, free: false }, {
        readDigLevel: async () => level, readPathIndex: (_owner, parentRunId) => digPathIndexFor(request, parentRunId) });
      if (anchored.kind === "MALFORMED") return refused(malformedDig(anchored.reason));
      if (anchored.kind !== "ADMIT") {
        return refused(anchored.kind === "TOO_DEEP" ? privateCopyRefusedAnswer("KEEP_PRIVATE_TOO_DEEP") : { status: 404, body: { error: "RUN_NOT_FOUND" } });
      }
      if (anchored.positionRef === null) {
        return refused({ status: 400, body: PublicDebateRefusedSchema.parse({ error: "PUBLIC_DIG_NEEDS_A_PATH", message: "PUBLIC_DIG_NEEDS_A_PATH" }) });
      }
      digsRunId = runId;
      positionRef = anchored.positionRef;
      publicationRef = copy.publication_ref;
      sourceRef = privateCopyOwnRowOf(copy, runId);
    } else {
      const publicParent: PublicDigParent = Object.freeze({ public_ref: target.publicationRef, ...(target.digRef === null ? {} : { dig_ref: target.digRef }),
        places: [target.place], mode: "quick" as const, keep_private: true });
      const named = target.digRef === null ? parseEndGamePlace(target.place) : null;
      let point: OpenPoint | "PAGE" | null = null;
      let copied: PublicDebate | null = null;
      if (named !== null) {
        // The page's own list first: the place its read gave, which anybody may dig. Its version is the page's, never one of the author's.
        const page = await ports.readPublicDebate(target.publicationRef).catch((error: unknown) => {
          if (error instanceof MadeByNewerReleaseError) throw error;
          return null;
        });
        const found = page === null ? null : publicOpenPointAt(page, named);
        if (page !== null && found === null && copy !== null) {
          // Then the copy's own list, as Start: the version in the place says whose list it counts.
          const read = await privateCopyDebateFrom(ports, copy).catch(() => Object.freeze({ kind: "UNREAD" as const }));
          if (read.kind === "UNREAD") return refused(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
          copyPoint = read.kind === "DEBATE" ? publicOpenPointAt(read.debate, named) : null;
          copied = read.kind === "DEBATE" && copyPoint !== null ? read.debate : null;
        }
        if (page !== null && found !== null) {
          pagePoint = Object.freeze({ point: found, list: openListOfPage(page) });
          point = "PAGE";
        } else if (copyPoint !== null) {
          point = "PAGE";
        } else {
          const rootRunId = await options.publicFlags?.repository.readTarget(target.publicationRef) ?? null;
          openPoint = rootRunId === null ? null : await openPointAsked(request, { parent_run_id: rootRunId, places: publicParent.places });
          // As Start: our own read that failed is no point that is out of date.
          if (openPoint?.side === "UNREAD") return refused(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
          if (openPoint?.side === "NO_PAGE") return refused(await publicPageGoneAnswer(openPoint.publicationRef!));
          // Nobody's own answer, and a page that is not there to be read: the page's own refusal below says so.
          if (openPoint?.side !== "PUBLIC" && (page !== null || openPoint?.own != null)) return refused(malformedDig("OPEN_POINT_GONE"));
          point = openPoint?.side === "PUBLIC" ? openPoint.point : "PAGE";
        }
      }
      const admitted = await publicDigRefusal(request, publicParent, { ...settings, public_parent: publicParent }, point, async () => copied);
      if ("refused" in admitted) {
        const tooDeep = (admitted.refused.body as Readonly<{ error?: unknown }>).error === DIG_TOO_DEEP;
        return refused(tooDeep ? privateCopyRefusedAnswer("KEEP_PRIVATE_TOO_DEEP") : admitted.refused);
      }
      digsRunId = admitted.admission.parentRunId;
      positionRef = admitted.admission.positionRef;
      publicationRef = admitted.admission.publicationRef;
      sourceRef = target.digRef;
    }
    const checked = await privateCopyCheck(ports, { ownerRef, publicationRef, parentRunId: digsRunId,
      parentRef: own === null ? target.digRef : null, positionRef });
    if (checked.kind === "REFUSED") return refused(checked.answer);
    if (copy === null) {
      // No live copy: the dig would make one from the public page as it is now, which the brief is then written from.
      const debate = await ports.readPublicDebate(publicationRef);
      if (debate === null) return refused({ status: 404, body: { error: "RUN_NOT_FOUND" } });
      return Object.freeze({ kind: "SOURCE" as const, source: briefSourceOfPublic(debate, sourceRef, new Date(), pagePoint?.list ?? openPoint?.own ?? undefined), language: languageNameOf(debate.language),
        digsRunId, publicationRef, scope: null });
    }
    // The copy's scope, with the page's text revision, read before any copy text that reaches the AI. The copy read above (for its state
    // and her digs' places) is never the text: the copy is read again after the revision, so neither her own rows nor the public part the
    // AI is given can be older than the revision the brief is signed with. A review landing after the revision read only makes the text
    // newer than the signature, so Start finds the brief out of date (never a brief signed as current over text a review has since hidden).
    let scope: PrivateCopyBriefScope;
    let fresh: Awaited<ReturnType<PrivateCopyPorts["copies"]["readOwnCopy"]>>;
    try {
      scope = await privateCopyBriefScopeRead(ports, ownerRef, copy);
      fresh = await ports.copies.readOwnCopy(ownerRef, publicationRef);
    } catch {
      return refused(privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE"));
    }
    // The copy as its page and its digs' material read it: the public page as of the copy's moment, with its review corrections and the rows a
    // review took off left out, and the copy's own rows, less every dig a review hid and what was built on it. A dig of hers hidden since the
    // first read is in neither, and a place under it is then no place of the copy: no brief.
    const read = await privateCopyDebateFrom(ports, fresh).catch(() => Object.freeze({ kind: "UNREAD" as const }));
    if (read.kind === "UNDER_REVIEW") return refused(privateCopyRefusedAnswer("KEEP_PRIVATE_DEBATE_HIDDEN"));
    if (read.kind === "NOT_FOUND") return refused({ status: 404, body: { error: "RUN_NOT_FOUND" } });
    if (read.kind !== "DEBATE") return Object.freeze({ kind: "NONE" as const });
    const dug = copyPoint ?? pagePoint?.point ?? openPoint?.point ?? null;
    if (dug !== null && !openTextsOf(read.debate.end_game).has(dug.text)) {
      // The copy's own point went from it since it was read above (a review); any other never stood on this copy.
      return refused(copyPoint === null ? privateCopyRefusedAnswer("KEEP_PRIVATE_PLACE_NEWER") : malformedDig("OPEN_POINT_GONE"));
    }
    return Object.freeze({ kind: "SOURCE" as const, source: sourceRef === null && own !== null ? null : briefSourceOfPublic(read.debate, sourceRef, new Date(), pagePoint?.list ?? openPoint?.own ?? undefined),
      language: languageNameOf(read.debate.language), digsRunId: digsRunId.toLowerCase(), publicationRef: publicationRef.toLowerCase(),
      scope });
  };

  /**
   * THE DIG BRIEF: before a dig starts, what it will try to settle (./dig-brief.ts). The page names the point only (a debate the person owns,
   * a public page, or the person's private copy of a public page, and the point's place); the server reads the point and only what stands
   * beside it (./dig-brief-material.ts). In order:
   *  - the calls before Start's own admission budget (`startStepCalls`), first, when the version in force seals one;
   *  - the dig's own admission, exactly as POST /v1/asks would answer this dig (a debate not the person's or not public: 404; too deep: 409;
   *    a card on a public page someone is digging or has dug: 409 PUBLIC_DIG_CARD_DIGGING or PUBLIC_DIG_CARD_DUG; a dig on the private copy:
   *    Start's refusals of a dig kept private, `copyBriefOf`): no brief for a dig that would be refused;
   *  - a dig that joins a public page, the author's own too, is prepared from what that page shows and from nothing private; a page that cannot
   *    be read answers NONE;
   *  - then the clarifying call's own rules, each answered NONE: never on crisis words in the person's own words that would reach the AI (the
   *    main question, a path they wrote), never before the sensitive-data consent, never off the preview's team, never from a blocked country,
   *    never on an empty pool; and NONE for a point the debate does not show. NONE is never a refusal: the page offers the point's own words
   *    as the dig's question, and the person digs as before.
   * While the site does not offer private copies (PRIVATE_COPY_OFFERED off, or no copy ports) nothing of a copy is read and the route is
   * exactly as before: a request for a copy's place is malformed, as it was before copies existed.
   */
  api.post("/v1/asks/dig-brief", routePolicy("POST /v1/asks/dig-brief"), async (request, reply) => {
    const asker = request.authenticatedSession;
    if (asker === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    // Whether the dig's window is still open when the brief comes: that decides who pays (dig-brief.ts, Money).
    const briefPageGone = startClientGoneOf(reply);
    if (options.admission?.configured("startStepCalls") === true && !admitOrRefuse(reply, "startStepCalls", "POST /v1/asks/dig-brief", asker.ownerRef)) {
      return reply;
    }
    const body = DigBriefRequestSchema.safeParse(request.body);
    const copyOffered = options.privateCopy !== undefined && options.privateCopy.offered ? options.privateCopy : null;
    if (!body.success || ("keep_private" in body.data && copyOffered === null)) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    const asked = body.data;
    if (namesServerMadePlace({ places: [asked.place] })) return reply.status(400).send(serverMadePlaceAnswer().body);
    const none = { source: "NONE" as const };
    const place = asked.place;
    const settings = digLookSettings();
    let source: DigBriefSource | null;
    let language: string | null;
    // The debate a dig of this point digs, as POST /v1/asks reads it (a public page's run behind it), so the candidates are signed for it.
    let digsRunId: string;
    // The public page the debate is on now (null: it is private): the brief's signed lines vouch for a dig of that page only.
    let publicationRef: string | null;
    // Whether the brief is written from the public page itself (someone's dig of a public page), not from the owner's own debate or a copy.
    // A brief on an open point never vouches, as the author's own never did: such a dig always has its check (index `digBriefSlotLinesOf`).
    let fromPublicPage = !("parent_run_id" in asked) && !("keep_private" in asked) && parseEndGamePlace(place) === null;
    // Whether that public page had been changed after a review when the brief was written from it.
    let publicChangedAfterReview = false;
    // Which page it was then (`briefPageMarkOf`), read before the page is, so a review step in between makes the brief too old, never too new.
    let pageMark: string | null = null;
    // The person's private copy the brief is written from, which it is signed for (null: none, or a dig that would make the copy).
    let copyScope: PrivateCopyBriefScope | null = null;
    // A dig on the person's private copy: named so by the page, or (as Start decides it) a dig of their own dig of a copy.
    let copyTarget: Readonly<{ publicationRef: string; digRef: string | null; ownRunId: string | null }> | null = "keep_private" in asked
      ? Object.freeze({ publicationRef: asked.public_ref, digRef: asked.dig_ref ?? null, ownRunId: null }) : null;
    // An open point of their published debate takes the side Start gives it; one only they see is briefed as a dig on a private debate.
    const ownParent: AskParent | null = "parent_run_id" in asked ? Object.freeze({ parent_run_id: asked.parent_run_id, places: [place], mode: "quick" as const }) : null;
    const openPoint = ownParent === null ? null : await openPointAsked(request, ownParent);
    // Its side cannot be told now: a fault of ours, as an own page that cannot be read is below, never a point that is out of date.
    if (openPoint?.side === "UNREAD") throw new Error("DIG_OPEN_POINT_SIDE_UNREAD");
    if (openPoint?.side === "GONE" || openPoint?.side === "NO_PAGE") {
      const gone = openPoint.side === "GONE" ? malformedDig("OPEN_POINT_GONE") : await publicPageGoneAnswer(openPoint.publicationRef!);
      return reply.status(gone.status).send(gone.body);
    }
    // As Start: the dig joins no public page from an own page that holds a private dig, so it is then prepared from the person's own answer.
    const tree = "parent_run_id" in asked ? await publicTreeOfOwnMap(asker.ownerRef, asked.parent_run_id) : null;
    if ("parent_run_id" in asked && tree === null && copyOffered !== null) {
      // As Start: a parent the public tree does not hold may be a dig on the person's copy, which digs as a dig of the copy. Unsure: nothing.
      let found: Awaited<ReturnType<typeof privateCopyParentOf>>;
      try {
        found = await privateCopyParentOf(copyOffered, asker.ownerRef, asked.parent_run_id);
      } catch {
        const unavailable = privateCopyRefusedAnswer("PRIVATE_COPY_UNAVAILABLE");
        return reply.status(unavailable.status).send(unavailable.body);
      }
      if (found?.kind === "GONE") return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      if (found?.kind === "MINE") copyTarget = Object.freeze({ publicationRef: found.dig.publication_ref, digRef: null, ownRunId: asked.parent_run_id });
    }
    if (copyTarget !== null && copyOffered !== null) {
      const copied = await copyBriefOf({ session: request.session, authenticatedSession: asker }, copyOffered, { ...copyTarget, place });
      if (copied.kind === "REFUSED") return reply.status(copied.answer.status).send(copied.answer.body);
      if (copied.kind === "NONE") return reply.send(none);
      ({ source, language, digsRunId, publicationRef } = copied);
      copyScope = copied.scope;
      fromPublicPage = false;
    } else if ("parent_run_id" in asked) {
      const parent = ownParent!;
      const publicSide = openPoint?.side === "ONLY_YOU" ? null : tree;
      // The person's own debate goes public-side once it is public (publicParentOf): its cards keep the one-dig-per-card rule.
      const refused = publicSide !== null
        ? await publicDigRefusal(request, { public_ref: publicSide.publication_ref, ...(publicSide.dig_update_id === null ? {} : { dig_ref: publicSide.dig_update_id }),
          places: [place], mode: "quick" }, { ...settings, parent }, openPoint?.point)
        : await digRefusal(request, parent, settings);
      if ("refused" in refused) return reply.status(refused.refused.status).send(refused.refused.body);
      digsRunId = "admission" in refused ? refused.admission.parentRunId : asked.parent_run_id;
      publicationRef = "admission" in refused ? refused.admission.publicationRef : null;
      const ownership = ownershipFor(request);
      if (publicSide !== null) {
        // The dig joins the public page, so the AI reads what the page shows and never the person's own answer: that may hold what a private
        // dig found, or words the team took out. A page that cannot be read gives no preparation, and the own answer never stands in for it.
        const run = await readOwnerRun(options, asked.parent_run_id, request.session, ownership).catch(() => undefined);
        if (run === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
        const debate = await options.publicTree!.readPublicDebate(publicSide.publication_ref).catch(() => null);
        if (debate === null) return reply.send(none);
        // A path left out before Start is on the author's own map only: its question is the one `publicDigRefusal` admitted, read from their
        // answer and let through to the page (`forThePage`). Their answer is not read again here.
        const left = "admission" in refused && place.startsWith("more-") ? refused.admission.card : undefined;
        source = briefSourceOfOwnersPublicDig(debate, publicSide.dig_update_id, left === undefined ? null : { id: left.place, question: left.text }, new Date(), openPoint?.own);
        language = languageNameOf(debate.language) ?? run?.argument_language?.name ?? null;
      } else {
        const answer = await readOwnerRunAnswer(options, asked.parent_run_id, request.session, ownership);
        if (answer === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
        const story = options.stories === undefined ? null
          : await options.stories.readStory({ answerId: answer.answer_id, answerVersion: answer.answer_version, ownership }).catch(() => null);
        // A point is read as the debate's own trust rule reads it: one company's debate never calls a point "Sure" (`trustOfPoint`).
        source = await ownBriefSourceOf(options.application, asked.parent_run_id, answer, story?.body ?? null);
        // The debate's language, as the dig's combined question reads it; a run read that fails leaves it to the question's own words.
        const run = await readOwnerRun(options, asked.parent_run_id, request.session, ownership).catch(() => null);
        language = run?.argument_language?.name ?? null;
      }
    } else {
      const publicParent: PublicDigParent = Object.freeze({ public_ref: asked.public_ref, ...(asked.dig_ref === undefined ? {} : { dig_ref: asked.dig_ref }),
        places: [place], mode: "quick" });
      const refused = await publicDigRefusal(request, publicParent, { ...settings, public_parent: publicParent }, "PAGE");
      if ("refused" in refused) return reply.status(refused.refused.status).send(refused.refused.body);
      digsRunId = refused.admission.parentRunId;
      publicationRef = refused.admission.publicationRef;
      pageMark = briefPageMarkOf(await options.publicTree!.readPageMark?.(asked.public_ref).catch(() => null) ?? null);
      const debate = await options.publicTree!.readPublicDebate(asked.public_ref);
      if (debate === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      publicChangedAfterReview = debate.changed_after_review === true;
      source = briefSourceOfPublic(debate, asked.dig_ref ?? null, new Date());
      language = languageNameOf(debate.language);
    }
    const material = source === null ? null
      : digBriefMaterialOf(source, place, language ?? detectArgumentLanguage(source.question)?.nameEn ?? "the language of the main question");
    if (material === null) return reply.send(none);
    // The person's own words that would reach the AI: the main question, and a path they wrote: the dug one, the one the point hangs under,
    // or one beside it.
    const ownWords = [material.question, ...(material.point.own_view === true ? [material.point.text] : []),
      ...(material.point.under_own_view === true && material.point.under !== null ? [material.point.under] : []),
      ...(material.beside.under === "MAIN_QUESTION" ? material.beside.paths.filter((path) => path.own_view === true).map((path) => path.finding)
        : material.beside.path_own_view === true ? [material.beside.path_finding] : [])];
    const mayAsk = options.digBrief !== undefined
      && !crisisCheckTexts(ownWords)
      && previewAskAdmits(previewConfig, options.previewTeamUserIds, options.previewAsksOpen, asker.userId)
      && (options.countryGate?.ask(sourceFor(request)) ?? null) === null
      && options.sessions?.readSensitiveDataConsent !== undefined
      && await options.sessions.readSensitiveDataConsent(asker) === "given";
    if (!mayAsk) return reply.send(none);
    const pool = options.askRoom?.readPersonPool === undefined ? { empty: false, funding: null }
      : await options.askRoom.readPersonPool(asker.ownerRef, new Date()).catch(() => ({ empty: true, funding: null }));
    if (pool.empty) return reply.send(none);
    const read = await options.digBrief!.read(asker.ownerRef, material, pool.funding, { tryRef: tryRefOfId(asker.ownerRef, asked.before_start_id) },
      { listening: () => !briefPageGone.aborted });
    // A brief written from the person's private copy is signed for that copy (its id, version, moment and text revision) and its page: it
    // never verifies for a public dig, nor after a review changed what the copy shows, and a brief of the page itself never for a dig on it.
    const copyOf = copyScope === null || publicationRef === null ? {} : { copy: copyScope };
    // "How wide": each candidate signed as a path of its own for this person, debate and point, where this site signs the start step's
    // references and the brief wrote the note that tells such a dig's debaters what to argue; else the page offers one path only.
    const signed = read.source !== "AI" || options.startStepKey === undefined || read.brief.note_per_candidate === undefined ? {}
      : { candidate_paths: signBriefCandidatePaths(options.startStepKey,
      { ownerScope: ownerScopeOf({ kind: "server", ownerRef: asker.ownerRef }), parentRunId: digsRunId, place,
        ...(copyScope === null || publicationRef === null ? {} : { copy: { ...copyScope, publicationRef } }) }, read.brief.candidates) };
    // The brief's own lines, signed for this person, debate, point and page, with the time, so Start can tell the ones the person kept
    // from the ones they wrote. Only to a page that says it reads them: an older page's brief keeps its old shape.
    const words = read.source !== "AI" || options.startStepKey === undefined || asked.reads_words_ref !== true ? {}
      : { words_ref: signDigBriefWords(options.startStepKey, { ownerScope: ownerScopeOf({ kind: "server", ownerRef: asker.ownerRef }),
        parentRunId: digsRunId, place, publicationRef, ...copyOf }, digBriefLinesOf(read.brief), new Date(),
        // Its lines by their place in a dig's question, only for a brief written from the public page itself: a brief written from the owner's
        // own debate, or from or for a private copy, may hold what the public page does not show, so it never vouches that nothing was typed.
        fromPublicPage ? digBriefSlotLinesOf(read.brief, publicChangedAfterReview, publicChangedAfterReview ? pageMark : null) : undefined) };
    return reply.send(DigBriefResponseSchema.parse({ ...read, ...signed, ...words }));
  });

  // V4 start step
  /**
   * V4 start step, Task 30 (spec 2026-11-03 §4.1; owner answers Q2 and Q8 of 4 Nov): THE FOUR CALLS BEFORE START, built like the
   * clarifying questions above. A signed-in person only. The person's words reach the step only when the ask itself could send them
   * to an AI: no crisis in the line or in any of their own words (their words go to no model), never before the sensitive-data
   * consent, never off the preview's team, never from a blocked country (each: none NOT_ASKED); only where the step runs, with its
   * key, on an active settings version (else none OFF); and never on an empty pool, for every call counts in the person's quota
   * (none POOL_EMPTY). These are answered before the step is asked, so none of them is ever kept as a reading (Task 28). The lists
   * and the merge answer as an event stream (./start-step/stream.ts), the combine and the fit once, as JSON. A reference that does
   * not verify is refused before a byte of a stream: 400 START_PATHS_INVALID, 409 START_PATHS_STALE (and 409 START_PATHS_EXPIRED,
   * which nothing answers since references lost their lifetime, Task 26b). A reference signed under an older settings version is not
   * refused (answer Q8): the step verifies with the version not compared and runs on the active one. A step that fails: none TRANSPORT.
   */
  type StartFront = Readonly<{ none: StartStepNoneReason }> | Readonly<{ port: StartStepPort; key: StartStepKey; context: StartStepContext }>;
  /**
   * Owner ruling 2026-11-09 (CodeQL js/missing-rate-limiting): each of the four calls before Start that runs a small AI charges the
   * signed-in person's own `startStepCalls` budget first, before the body is read, when the version in force seals one; a version
   * that carries none changes nothing. A refusal is 429 ADMISSION_RATE_LIMITED with Retry-After, before a byte of any stream.
   */
  const startStepAdmitted = (reply: FastifyReply, route: AuthorizationRoute, asker: AuthenticatedSession): boolean =>
    options.admission?.configured("startStepCalls") !== true || admitOrRefuse(reply, "startStepCalls", route, asker.ownerRef);
  const startFront = async (request: FastifyRequest, asker: AuthenticatedSession, ownWords: readonly string[], joinOnly = false): Promise<StartFront> => {
    // The person's words are screened together under the same caps as the ask's (crisisCheckTexts): a text or a request past
    // its cap is answered as a crisis would be, none NOT_ASKED.
    const mayAsk = !crisisCheckTexts(ownWords)
      && previewAskAdmits(previewConfig, options.previewTeamUserIds, options.previewAsksOpen, asker.userId)
      && (options.countryGate?.ask(sourceFor(request)) ?? null) === null
      && options.sessions?.readSensitiveDataConsent !== undefined
      && await options.sessions.readSensitiveDataConsent(asker) === "given";
    if (!mayAsk) return { none: "NOT_ASKED" };
    const port = options.startStep;
    const key = options.startStepKey;
    if (port === undefined || key === undefined || port.route === "NONE") return { none: "OFF" };
    // The one binding (startStepBindingOf): the person's plan as their room is read, under the active version (none: the step is off).
    const binding = await startStepBindingOf({ ownerRef: asker.ownerRef, askBilling: options.askBilling,
      registerVersion: (await admissionView()).registerVersion });
    if (binding === null) return { none: "OFF" };
    // A pool that cannot be read is treated as empty, as the clarify call's: nothing is spent that cannot be counted.
    // A page that only joins spends nothing, so an empty pool never keeps from it what was already written.
    const pool = joinOnly || options.askRoom?.readPersonPool === undefined ? { empty: false, funding: null }
      : await options.askRoom.readPersonPool(asker.ownerRef, new Date()).catch(() => ({ empty: true, funding: null }));
    if (pool.empty) return { none: "POOL_EMPTY" };
    return { port, key, context: Object.freeze({ ownerRef: asker.ownerRef, ...binding, funding: pool.funding }) };
  };
  const startRefusalOf = (error: unknown): Readonly<{ status: 400 | 409; code: string }> | null => {
    if (!(error instanceof TypedDomainError)) return null;
    if (error.code === START_PATHS_INVALID) return { status: 400, code: error.code };
    return error.code === START_PATHS_STALE || error.code === START_PATHS_EXPIRED ? { status: 409, code: error.code } : null;
  };
  /**
   * An answer's words as the person's own, for the front door's screen: the question as the page sent it (an outcome question's text is
   * the page's), the answer, and a typed answer's brief (Task 6 fix round 1, finding 2).
   */
  const startAnswerWords = (answers: readonly PurposeAnswer[] | undefined): readonly string[] => (answers ?? []).flatMap((one) =>
    [one.question, one.answer, ...(one.brief === undefined ? [] : [one.brief])]);
  const startMalformed = (reply: FastifyReply) => reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
  const startLineTooLong = (line: string): boolean => Buffer.byteLength(line, "utf8") > ASK_QUESTION_MAX_BYTES;
  /** A step that threw: one content-free line; the person is answered none TRANSPORT. */
  const startStepFailed = (route: AuthorizationRoute): void => {
    console.error(JSON.stringify(Object.freeze({ event: "api.start_step.failed", route })));
  };
  const startStreamOf = (request: FastifyRequest, reply: FastifyReply, clientGone: AbortSignal, front: StartFront,
    onStop: (cause: StartStreamStop, stream: StartStream) => void): StartStream => openStartStream(reply, {
    // writeHead bypasses onSend: the security set, the release and a refreshed cookie are named here, as on the run-event stream.
    // EU AI Act Art. 50(2): so is the AI-generated mark, on a stream the step writes (a front that answers none writes no AI word).
    headers: { ...SECURITY_HEADERS, ...(options.releaseKey === undefined ? {} : { "x-debateai-release": options.releaseKey }),
      ...(request.cookieRefresh === undefined ? {} : { "set-cookie": [...refreshedCookies(request.cookieRefresh)] }),
      ...("none" in front ? {} : AI_GENERATED_HEADERS) },
    heartbeatMs: options.startStepTiming?.heartbeatMs ?? START_STEP_TIMING.heartbeatMs,
    maxLifeMs: options.startStepTiming?.streamMaxLifeMs ?? START_STEP_TIMING.streamMaxLifeMs,
    draining: () => options.readiness?.draining() ?? false, onStop, clientGone });
  const streamNone = (stream: StartStream, reason: StartStepNoneReason): void => {
    stream.write("none", { reason });
    stream.end("end", { reason: "NONE" });
  };
  /**
   * The check's and the lists' sender: every event, a kept reading's replayed ones too, is read by the contract before it is written; one
   * it refuses: none TRANSPORT.
   */
  const startSenderOf = <E extends Readonly<{ event: string; data: unknown }>>(stream: StartStream, schema: z.ZodType<E>) => (event: E): void => {
    const read = schema.safeParse(event);
    if (!read.success) streamNone(stream, "TRANSPORT");
    else if (read.data.event === "end") stream.end(read.data.event, read.data.data);
    else stream.write(read.data.event, read.data.data);
  };

  /**
   * Intent first (plan 2026-12-21, Task 5): THE CHECK AT NEXT, its own call, before any list: the lists route's front door, admission and
   * stream, and the step's check alone (the signed check, the language offer, the refusal or none, then one end). It writes no list.
   */
  api.post("/v1/asks/paths/check", routePolicy("POST /v1/asks/paths/check"), async (request, reply) => {
    const asker = request.authenticatedSession;
    if (asker === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!startStepAdmitted(reply, "POST /v1/asks/paths/check", asker)) return reply;
    const clientGone = startClientGoneOf(reply);
    const body = StartCheckRequestSchema.safeParse(request.body);
    if (!body.success || startLineTooLong(body.data.question_line)) return startMalformed(reply);
    const asked = body.data;
    const original = asked.question_language_choice?.original_question_line;
    const front = await startFront(request, asker, original === undefined ? [asked.question_line] : [asked.question_line, original]);
    const stream = startStreamOf(request, reply, clientGone, front, (cause, open) => {
      if (cause === "DRAINING") open.end("end", { reason: "DRAINING" });
      else streamNone(open, "DEADLINE");
    });
    if ("none" in front) return streamNone(stream, front.none);
    try {
      await front.port.check({ ...asked, ...front.context, country: edgeCountry(request.headers), textGoesPublic: nextTextGoesPublic(front.context.planKey) },
        startSenderOf(stream, StartCheckEventSchema), stream.signal);
    } catch {
      startStepFailed("POST /v1/asks/paths/check");
    }
    if (!stream.ended()) streamNone(stream, "TRANSPORT");
  });

  api.post("/v1/asks/paths/lists", routePolicy("POST /v1/asks/paths/lists"), async (request, reply) => {
    const asker = request.authenticatedSession;
    if (asker === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!startStepAdmitted(reply, "POST /v1/asks/paths/lists", asker)) return reply;
    const clientGone = startClientGoneOf(reply);
    const body = StartListsRequestSchema.safeParse(request.body);
    if (!body.success || startLineTooLong(body.data.question_line) || startLineTooLong(body.data.box_line)) return startMalformed(reply);
    const asked = body.data;
    const original = asked.question_language_choice?.original_question_line;
    // Intent first (Task 6): the person's own words are the line, the box as it stands and their answers (each one's question and a typed
    // one's brief too).
    const front = await startFront(request, asker, [asked.question_line, ...(original === undefined ? [] : [original]), asked.box_line,
      ...startAnswerWords(asked.said.answers)], asked.join_only === true);
    // Task 6: the posted check verified before the stream opens, as the step will verify it: the line read at Next compared, the version
    // not (answer Q8); a check for another line is 409 START_PATHS_STALE.
    if (!("none" in front)) {
      try {
        verifyStartListsCheck(front.key, { ownerScope: front.context.ownerScope, questionLine: asked.question_line, planKey: front.context.planKey,
          ref: asked.check });
      } catch (error) {
        const refused = startRefusalOf(error);
        if (refused === null) throw error;
        return reply.status(refused.status).send({ error: refused.code, message: refused.code });
      }
    }
    // Draining: the lists end DRAINING (the page reads again from the next process); past the stream's longest life: none DEADLINE.
    const stream = startStreamOf(request, reply, clientGone, front, (cause, open) => {
      if (cause === "DRAINING") open.end("end", { reason: "DRAINING" });
      else streamNone(open, "DEADLINE");
    });
    if ("none" in front) return streamNone(stream, front.none);
    try {
      const keeper = startKeeping.keeperFor(callerOfAsker(asker), { ownerScope: front.context.ownerScope, planKey: front.context.planKey },
        { readLine: asked.question_line, readingLevel: asked.reading_level });
      await front.port.lists({ ...asked, ...front.context, country: edgeCountry(request.headers), textGoesPublic: nextTextGoesPublic(front.context.planKey) },
        startSenderOf(stream, StartListsEventSchema), stream.signal, keeper);
    } catch {
      startStepFailed("POST /v1/asks/paths/lists");
    }
    if (!stream.ended()) streamNone(stream, "TRANSPORT");
  });

  api.post("/v1/asks/paths/merge", routePolicy("POST /v1/asks/paths/merge"), async (request, reply) => {
    const asker = request.authenticatedSession;
    if (asker === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!startStepAdmitted(reply, "POST /v1/asks/paths/merge", asker)) return reply;
    const clientGone = startClientGoneOf(reply);
    const body = StartMergeRequestSchema.safeParse(request.body);
    if (!body.success || startLineTooLong(body.data.question_line)) return startMalformed(reply);
    const asked = body.data;
    // The person's own words: the line, their answers to the clarifying questions (each one's question and a typed one's brief too) and
    // what matters to them (the lists are the AIs').
    const front = await startFront(request, asker, [asked.question_line, ...startAnswerWords(asked.clarify?.answers),
      ...(asked.clarify?.matters === undefined ? [] : [asked.clarify.matters])], asked.join_only === true);
    // Verified before the stream opens, as the step will verify them: the line read at Next compared, the version not (answer Q8).
    if (!("none" in front)) {
      try {
        verifyStartMergeRequest(front.key, { ownerScope: front.context.ownerScope, questionLine: asked.question_line,
          planKey: front.context.planKey, request: asked });
      } catch (error) {
        const refused = startRefusalOf(error);
        if (refused === null) throw error;
        return reply.status(refused.status).send({ error: refused.code, message: refused.code });
      }
    }
    const stream = startStreamOf(request, reply, clientGone, front, (cause, open) => {
      streamNone(open, cause === "DRAINING" ? "DRAINING" : "DEADLINE");
    });
    if ("none" in front) return streamNone(stream, front.none);
    let answer: StartMergeResponse;
    try {
      answer = await front.port.merge({ ...asked, ...front.context }, stream.signal);
    } catch {
      startStepFailed("POST /v1/asks/paths/merge");
      answer = { source: "NONE", reason: "TRANSPORT" };
    }
    if (answer.source !== "NONE") {
      void startKeeping.finish(callerOfAsker(asker), front.context, { kind: "MENU", readLine: asked.question_line, readingLevel: asked.reading_level,
        checkRef: asked.check_ref, menu: answer.menu });
    }
    // A stream already ended (drained, too old, the page gone) writes nothing more; a menu the contract refuses: none TRANSPORT.
    const read = StartMergeEventSchema.safeParse(answer.source === "NONE" ? { event: "none", data: { reason: answer.reason } }
      : { event: "menu", data: { source: answer.source, menu: answer.menu } });
    if (!read.success || read.data.event === "end") return streamNone(stream, "TRANSPORT");
    stream.write(read.data.event, read.data.data);
    stream.end("end", { reason: read.data.event === "menu" ? "DONE" : "NONE" });
  });

  api.post("/v1/asks/paths/combine", routePolicy("POST /v1/asks/paths/combine"), async (request, reply) => {
    const asker = request.authenticatedSession;
    if (asker === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!startStepAdmitted(reply, "POST /v1/asks/paths/combine", asker)) return reply;
    const clientGone = startClientGoneOf(reply);
    const body = StartCombineRequestSchema.safeParse(request.body);
    const menuLine = body.success && body.data.context.kind === "MENU" ? body.data.context.question_line : null;
    if (!body.success || (menuLine !== null && startLineTooLong(menuLine))) return startMalformed(reply);
    const asked = body.data;
    const front = await startFront(request, asker, [...(menuLine === null ? [] : [menuLine]),
      ...asked.members.flatMap((member) => member.title === null ? [member.question] : [member.title, member.question])]);
    if ("none" in front) return reply.send(StartCombineResponseSchema.parse({ source: "NONE", reason: front.none }));
    // A dig's points are put together under its parent debate: its question, in its language. The person's own is named by its run; somebody
    // else's public one by its page and the dig's place there, admitted and refused exactly as Start and the dig brief do.
    let digParent: StartCombineInput["digParent"] = null;
    let publicDig: StartCombineInput["publicDig"];
    if (asked.context.kind === "PUBLIC_DIG") {
      const { public_ref, dig_ref, places } = asked.context;
      const publicParent: PublicDigParent = Object.freeze({ public_ref, ...(dig_ref === undefined ? {} : { dig_ref }), places, mode: "quick" });
      const refused = await publicDigRefusal(request, publicParent, { ...digLookSettings(), public_parent: publicParent });
      if ("refused" in refused) return reply.status(refused.refused.status).send(refused.refused.body);
      if (refused.page === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      if (options.publicDigGates === undefined) return reply.send(StartCombineResponseSchema.parse({ source: "NONE", reason: "OFF" }));
      publicDig = Object.freeze({ parentRunId: refused.admission.parentRunId, gates: options.publicDigGates.pass() });
      const { question, language } = refused.page;
      const name = languageNameOf(language);
      const detected = detectArgumentLanguage(question);
      digParent = Object.freeze({ questionLine: question, language: name !== null && language !== undefined ? { code: language, name }
        : { code: detected.tag, name: detected.nameEn } });
    }
    if (asked.context.kind === "DIG") {
      const run = await readOwnerRun(options, asked.context.parent_run_id, request.session, ownershipFor(request));
      if (run === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      const named = run.argument_language ?? null;
      const detected = named === null ? detectArgumentLanguage(run.question_line) : null;
      digParent = Object.freeze({ questionLine: run.question_line, language: detected === null ? { code: named!.tag, name: named!.name }
        : { code: detected.tag, name: detected.nameEn } });
    }
    // The debate's question goes to the AI with the points, so it is screened with them, as at Start, whose question line quotes it.
    if (digParent !== null && crisisCheckTexts([digParent.questionLine, ...asked.members.map((member) => member.question)])) {
      return reply.send(StartCombineResponseSchema.parse({ source: "NONE", reason: "NOT_ASKED" }));
    }
    let answer: StartCombineResponse;
    try {
      answer = await front.port.combine({ ...asked, ...front.context, digParent, ...(publicDig === undefined ? {} : { publicDig }) }, clientGone);
    } catch (error) {
      const refused = startRefusalOf(error);
      if (refused !== null) return reply.status(refused.status).send({ error: refused.code, message: refused.code });
      startStepFailed("POST /v1/asks/paths/combine");
      answer = { source: "NONE", reason: "TRANSPORT" };
    }
    const read = StartCombineResponseSchema.safeParse(answer);
    return reply.send(read.success ? read.data : { source: "NONE", reason: "TRANSPORT" });
  });

  api.post("/v1/asks/paths/fit", routePolicy("POST /v1/asks/paths/fit"), async (request, reply) => {
    const asker = request.authenticatedSession;
    if (asker === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    if (!startStepAdmitted(reply, "POST /v1/asks/paths/fit", asker)) return reply;
    const clientGone = startClientGoneOf(reply);
    const body = StartFitRequestSchema.safeParse(request.body);
    if (!body.success || startLineTooLong(body.data.question_line)) return startMalformed(reply);
    const asked = body.data;
    const front = await startFront(request, asker, [asked.question_line, asked.own_text,
      ...asked.paths.flatMap((path) => [path.title, path.question])]);
    if ("none" in front) return reply.send(StartFitResponseSchema.parse({ source: "NONE", reason: front.none }));
    let answer: StartFitResponse;
    try {
      answer = await front.port.fit({ ...asked, ...front.context }, clientGone);
    } catch (error) {
      const refused = startRefusalOf(error);
      if (refused !== null) return reply.status(refused.status).send({ error: refused.code, message: refused.code });
      startStepFailed("POST /v1/asks/paths/fit");
      answer = { source: "NONE", reason: "TRANSPORT" };
    }
    const read = StartFitResponseSchema.safeParse(answer);
    return reply.send(read.success ? read.data : { source: "NONE", reason: "TRANSPORT" });
  });

  /**
   * V4 start step, Task 56: the question GET /v1/asks/room asks the room, built one way for the route and for a carry-on dig's look
   * (`roomQuestionForDig`): the access, the view's version, a dig's or a start's member, and the class the room estimates (the
   * settings decided for the person, normalised under the plan key submit would use, on the view's composed roster).
   */
  const roomQuestionOf = (input: Readonly<{ access: RunOwnershipAccess; view: Awaited<ReturnType<typeof admissionView>>;
    settings: Pick<AskRequest, "plan_tier" | "composition_budget_tier" | "depth_params">; roomPlanKey: DebateShapePlanKey; dig?: RoomQuestion["dig"];
    start?: RoomQuestion["start"]; paths: Parameters<typeof runSettingsClassOfAsk>[3] }>): RoomQuestion => Object.freeze({
    access: input.access,
    ...(input.view.registerVersion === undefined ? {} : { registerVersion: input.view.registerVersion }),
    ...(input.dig === undefined ? {} : { dig: input.dig }),
    ...(input.start === undefined ? {} : { start: input.start }),
    // Addition D16 (Task SA6): the class counts the roster of the version the view names (its composed preview
    // configuration), the one the next ask is admitted on; the team rule above tests presence only.
    settingsClass: runSettingsClassOfAsk(normaliseAskForDebateShape(input.settings, input.view.debateShapePolicy ?? null, input.roomPlanKey,
      input.view.lengthGuidancePolicy ?? null), input.view.previewProviderTestConfig, input.roomPlanKey, input.paths)
  });
  /** V4 start step, Task 56: the room's question for a carry-on dig, as GET /v1/asks/room builds it for a dig of one pick. */
  const roomQuestionForDig = async (asker: Pick<CarryOnAsker, "ownerRef">, ask: AskRequest): Promise<RoomQuestion> => {
    const parent = ask.parent;
    if (parent === undefined) throw new TypedDomainError("CARRY_ON_DIG_INVALID", "A carry-on dig names its debate");
    const level = options.digModel === undefined ? null : await options.digModel.readDigLevel(asker.ownerRef, parent.parent_run_id);
    // As the ask prices it: a dig of a debate that has an end game plans its answer written again.
    const rootResult = await digRootHasEndGame(await digRootAskedOf(asker.ownerRef, parent.parent_run_id));
    const view = await admissionView();
    const decided = await decideRoomSettingsAndPlan({ plan_tier: ask.plan_tier, composition_budget_tier: ask.composition_budget_tier,
      depth_params: ask.depth_params }, asker.ownerRef, options.askBilling);
    return roomQuestionOf({ access: Object.freeze({ ownerRef: asker.ownerRef, legacyAskerId: null }), view, settings: decided.settings,
      roomPlanKey: debateShapePlanKeyOf(decided.planId, decided.settings.plan_tier),
      dig: Object.freeze({ parentRunId: parent.parent_run_id, mode: parent.mode, picks: parent.picks?.length ?? null,
        ...(level === null ? {} : { level: level + 1 }), ...(rootResult ? { rootResult: true as const } : {}) }), paths: undefined });
  };
  api.get<{ Querystring: Record<string, unknown> }>("/v1/asks/room", routePolicy("GET /v1/asks/room"), async (request, reply) => {
    // Paid plans P4-G (go-live row 31): the room read is the estimator and the room's reads on every call, so it
    // charges its own owner-keyed budget when the version in force seals one (required with the band, ruling C7).
    // The page treats the 429 as "no word", and the ask itself stays authoritative.
    if (options.admission?.configured("askRoomReads") === true
      && !admitOrRefuse(reply, "askRoomReads", "GET /v1/asks/room",
        request.authenticatedSession?.ownerRef ?? request.session.asker_id)) return reply;
    const query = AskRoomQuerySchema.safeParse(request.query);
    if (!query.success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    const access = ownershipFor(request);
    // Plan 2026-10-30 dig-model revision W3-2: a read for a dig names its parent; the parent is checked as the ask will
    // check it (the person's, below the deepest level), and the answer gives the dig's share of today.
    let digParent = query.data.dig_parent;
    let digLevel: number | undefined;
    let digRootResult = false;
    if (digParent !== undefined && options.digModel !== undefined) {
      const level = access.ownerRef === null ? null : await options.digModel.readDigLevel(access.ownerRef, digParent);
      if (level === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      if (level >= DIG_LEVEL_MAX) {
        return reply.status(409).send(DigTooDeepSchema.parse({ error: DIG_TOO_DEEP, message: DIG_TOO_DEEP, level_max: DIG_LEVEL_MAX }));
      }
      digLevel = level + 1;
      // As the ask prices it: a dig of a debate that has an end game plans its answer written again.
      digRootResult = await digRootHasEndGame(await digRootAskedOf(access.ownerRef!, digParent));
    }
    // A dig on a public page names the page, not a run: the debate it digs and its level are read from the public tree, as its ask's
    // admission reads them (`admitPublicDig`), and its share is then a dig's like any other.
    if (query.data.dig_public_ref !== undefined) {
      const read = options.publicTree === undefined ? null
        : await options.publicTree.tree.readDigParent(query.data.dig_public_ref, query.data.dig_public_under ?? null);
      if (read === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      if (read.level > DIG_LEVEL_MAX) {
        return reply.status(409).send(DigTooDeepSchema.parse({ error: DIG_TOO_DEEP, message: DIG_TOO_DEEP, level_max: DIG_LEVEL_MAX }));
      }
      digParent = read.parent_run_id;
      digLevel = read.level;
      digRootResult = await digRootHasEndGame({ page: query.data.dig_public_ref });
    }
    const digMember = digParent === undefined ? {} : {
      dig: Object.freeze({ parentRunId: digParent, mode: query.data.dig_mode ?? "quick" as const, picks: query.data.dig_picks ?? null,
        ...(digLevel === undefined ? {} : { level: digLevel }), ...(digRootResult ? { rootResult: true as const } : {}) })
    };
    // Side-by-side spec §13 (S10): the active version's rows, read once for this request; the room estimates with it.
    const view = await admissionView();
    // Length guidance (spec 2026-10-15 §3.8): the plan key the room's settings were decided for, which names the answer
    // words; without a room reader, the query's own tier.
    let roomPlanKey: DebateShapePlanKey = "free";
    if (options.askRoom === undefined) roomPlanKey = debateShapePlanKeyOf(null, query.data.plan_tier);
    // B8 (R-28): with billing on, the room is read for the ask the server would run. Debate shape (spec
    // 2026-10-12 §3.2): with the query's shape settings, normalised under the plan key submit would use.
    // V4 start step, Task 38: decided before the room is asked (the same calls, in the same order: the view, this, the
    // room), so the start step below is read for the room's own plan key.
    const decided = options.askRoom === undefined ? null : await decideRoomSettingsAndPlan({
      plan_tier: query.data.plan_tier,
      composition_budget_tier: query.data.composition_budget_tier,
      depth_params: roomDepthParams(query.data)
    }, access.ownerRef, options.askBilling);
    if (decided !== null) roomPlanKey = debateShapePlanKeyOf(decided.planId, decided.settings.plan_tier);
    // V4 start step, Task 38 (spec 2026-11-03 §2.6): a new question's read (never a dig's) gets How wide's widths when the
    // start step runs for this person on the view's version (`startStepWidthsFor`, the one v2 predicate submit reads), the
    // room estimates the debate an ask without chosen paths would run (`startRunBuiltPaths`: the default width), and the
    // room is asked for the share of each path count up to the widest, with the web part the ask itself would price
    // (`webSitesForAsk`: a search gate on a paid plan, QUICK below depth 2). Null: today's read, byte for byte.
    const stepWidths = startStepWidthsFor({ policy: view.debateShapePolicy ?? null, scorecardInForce: view.modelScorecardInForce,
      serverPrincipal: access.ownerRef !== null }, roomPlanKey);
    const startWidths = digParent !== undefined ? null : stepWidths;
    const searchGate = view.previewProviderTestConfig !== undefined && previewGateSocket(view.previewProviderTestConfig, "perplexity") !== undefined;
    const startMember = ((): Pick<RoomQuestion, "start"> => {
      if (startWidths === null) return {};
      const maxPaths = Math.max(...startWidths.options);
      const web = webSitesForAsk({ searchGate, shape: null,
        shapeV2: { plan: roomPlanKey, paths: maxPaths }, depth: query.data.depth, parent: undefined });
      // The end game, stage 1: the page's word that the person asked for a thing counts where the ask's own would (`askWritesEndGame`).
      const thing = query.data.wants_thing === "1" && policyWritesEndGame(view.debateShapePolicy);
      return { start: Object.freeze({ maxPaths, web: web?.depth ?? null, ...(thing ? { result: true as const } : {}) }) };
    })();
    // V4 start step, Task 79b (owner answer Q19 of 4 Nov, "a dig's share follows a combine"; spec 2026-11-03 §4.4): a dig's read where
    // the start step runs for this person on the view's version (the same widths: such a dig is argued as paths, one per pick or as the
    // page shaped them) asks the room for the dig's share for each path count up to the most it may send (`startPathsFit`: How wide's
    // widest, Free 3), with the web part the dig itself would price (`webSitesForAsk` from a dig: a search gate on a paid plan, in the
    // dig's own mode). The dig's own class is unchanged. Without widths: today's dig read, byte for byte.
    const digQuestion = ((): Pick<RoomQuestion, "dig"> => {
      const dig = "dig" in digMember ? digMember.dig : undefined;
      if (dig === undefined) return {};
      if (stepWidths === null) return { dig };
      const widest = Math.max(...stepWidths.options);
      const maxPaths = roomPlanKey === "free" ? Math.min(widest, START_STEP_LIMITS.freePathsMax) : widest;
      const web = webSitesForAsk({ searchGate, shape: null, shapeV2: { plan: roomPlanKey, paths: maxPaths },
        depth: query.data.depth, parent: { mode: dig.mode },
        // Task 28b: priced with its own examples where its run will be marked so (`ownExamplesAskContractMember`): its debate has an end game, and
        // this version writes them.
        ...("rootResult" in dig && policyWritesEndGame(view.debateShapePolicy) ? { ownExamples: true as const } : {}) });
      return { dig: Object.freeze({ ...dig, paths: Object.freeze({ maxPaths, web: web?.depth ?? null,
        ...(web?.ownExamples === true ? { ownExamples: true as const } : {}) }) }) };
    })();
    const answer: AskRoomAnswer = options.askRoom === undefined || decided === null
      ? Object.freeze({ room: "FITS" as const, scope: null, resetsAt: null, waitingRunRef: null, planId: null })
      // V4 start step, Task 56: the question built one way (roomQuestionOf) for this read and for a carry-on dig's look.
      : await options.askRoom.readRoom(roomQuestionOf({ access, view, settings: decided.settings, roomPlanKey, ...digQuestion, ...startMember,
          paths: startWidths === null ? undefined : startRunBuiltPaths(startWidths, roomPlanKey) }));
    return reply.send(AskRoomResponseSchema.parse({
      room: answer.room,
      scope: answer.scope,
      resets_at: answer.resetsAt?.toISOString() ?? null,
      waiting_run_ref: answer.waitingRunRef,
      plan_id: answer.planId,
      ...(answer.funding === undefined ? {} : {funding:{kind:"INTERNAL",expires_at:answer.funding.expiresAt.toISOString()}}),
      ...(answer.waitsFor === undefined ? {} : { waits_for: answer.waitsFor }),
      // W3-2 (the money rule): the reserve kept, the estimate as a share of today, and new starts waiting for a reset.
      ...(answer.reserve === undefined ? {} : { reserve: answer.reserve }),
      ...(answer.startSharePercent === undefined ? {} : { start_share_percent: answer.startSharePercent }),
      ...(answer.digSharePercent === undefined ? {} : { dig_share_percent: answer.digSharePercent }),
      ...(answer.newStarts === undefined ? {} : { new_starts: answer.newStarts }),
      ...(answer.monthFit === undefined ? {} : { month_fit: answer.monthFit }),
      // Debate shape P2c (Contract deviation 7): the same row the normalisation above reads. After P2b, main.ts hands
      // the API only an in-force row (`debateShapeInForce`); without one the member is never written, so the body is
      // today's byte for byte, and the page offers none of the three settings it would drop.
      ...(view.debateShapePolicy === undefined ? {} : { shape_settings: true as const }),
      // Length guidance (spec 2026-10-15 §3.8; ruling Q9): the plan's answer words and the length switch. Without either
      // row neither member is written: today's body, byte for byte.
      ...((): Record<string, unknown> => {
        const words = lengthAnswerWordsFor(view.lengthGuidancePolicy, view.debateShapePolicy, roomPlanKey);
        return words === null ? {} : { answer_words: { short: words.short, standard: words.standard, detailed: words.detailed } };
      })(),
      ...(view.lengthGuidancePolicy === undefined ? {} : { length_settings: true as const }),
      // Side-by-side spec §13 (Task S12): the version this answer was read from, which the page sends back with its ask;
      // without the view (no version named) the member is never written: today's body, byte for byte.
      ...(view.registerVersion === undefined ? {} : { settings_version: view.registerVersion }),
      // Addition D24 (Task SA7 part A): on the preview, the line-up of that same version, from the composed config the
      // class above counts (previewLineUpOfConfig), so the list /new shows and the room's class can never disagree. Off
      // the preview (no composed config) the member is never written: today's body, byte for byte.
      ...((): Record<string, unknown> => {
        if (view.previewProviderTestConfig === undefined) return {};
        const lineUp = previewLineUpOfConfig(view.previewProviderTestConfig);
        return { preview_rosters: { free: [...lineUp.free_model_ids], premium: [...lineUp.premium_model_ids] } };
      })(),
      // Stage 1 repairs (2026-12-24): after how long the person may go on without the clarifying questions, when the server's setting is another
      // than the page's own 15 s; with that one the member is never written: today's body, byte for byte.
      ...(options.askClarify?.goOnMs === undefined || options.askClarify.goOnMs === ASK_CLARIFY_START_WAIT_MS ? {}
        : { clarify_go_on_ms: options.askClarify.goOnMs }),
      // V4 start step, Task 38 (spec 2026-11-03 §2.6): whether the lists run before Start (the preview route only), How
      // wide's widths, and the share of today for each path count when the room gave it (none: no money-rule window, an
      // internal grant, no room). Without widths the member is never written: today's body, byte for byte.
      ...(startWidths === null ? {} : { start_step: {
        lists: options.startStep?.route === "PREVIEW" ? "ON" as const : "OFF" as const,
        widths: { options: [...startWidths.options], default: startWidths.default },
        ...(answer.startShareByPaths === undefined ? {} : { share_by_paths: [...answer.startShareByPaths] }),
        ...(answer.startTypicalShareByPaths === undefined ? {} : { typical_share_by_paths: answer.startTypicalShareByPaths.map(typicalShareBody) }),
        // Finding 22 (design C): how long a debate of each width usually takes until its answer is ready, when measured.
        ...(answer.startReadyByPaths === undefined ? {} : { ready_minutes_by_paths: answer.startReadyByPaths
          .map((figure) => figure === null ? null : { low: figure.lowMinutes, high: figure.highMinutes }) })
      } }),
      // V4 start step, Task 79b (owner answer Q19): a path debate's dig's share for each number of paths, when the room gave it (a dig's
      // read where the start step runs, under the money rule). Absent: today's body, byte for byte.
      ...(answer.digShareByPaths === undefined ? {} : { dig_share_by_paths: [...answer.digShareByPaths] }),
      // The typical shares, when the room gave them (what similar finished runs usually take, and rarely go past). Absent: the page
      // shows today's line.
      ...(answer.startTypicalShare === undefined ? {} : { start_typical_share: typicalShareBody(answer.startTypicalShare) }),
      ...(answer.digTypicalShare === undefined ? {} : { dig_typical_share: typicalShareBody(answer.digTypicalShare) }),
      ...(answer.digTypicalShareByPaths === undefined ? {} : { dig_typical_share_by_paths: answer.digTypicalShareByPaths.map(typicalShareBody) })
    }));
  });

  // V4 start step, Task 79c (owner answer Q33 A, 5 Nov): "Your maps" shows a dig made on someone else's public page as a card of its own,
  // "Dig: {its pick}" (dig-f30's words). Of the listed runs, the ones that are such a dig, each with its first pick's words (null: none
  // kept, or not readable). A run is one when it is the person's own contribution to a public tree (0137's read, as the run's answer
  // reads it) whose debate, the tree's root, the owner-gated run read does not find: a dig of the person's own debate, public or not,
  // sits under its own question. Each root is asked once per list. A read that fails leaves its run out (its row says false); a pick
  // that cannot be read leaves the run in without one. Null without the public tree or a signed-in person: the rows are today's.
  // Such a dig also names the public page and the path of it it was made on, from the same contribution read, but only while it is on
  // that page (contributionStateOf: its check let it through and no review keeps it off). In every other state, checking, delayed, kept
  // private, not finished, removed or held off for a review, the page has no trace of it: the row names no page, and its card opens the
  // dig's own map, where what became of it is said. A page that stopped being public is not known from this read: no route makes a page
  // private again, and a review that hides it holds its digs off the page, which this read does say.
  type PublicDigOfRow = Readonly<{ pick: string | null; publicRef: string | null; place: string | null }>;
  const publicDigsOfRows = async (request: AskerOfRequest, runIds: readonly string[], facts: ReadonlyMap<string, OwnRunListFacts>):
    Promise<ReadonlyMap<string, PublicDigOfRow> | null> => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    const tree = options.publicTree;
    if (ownerRef === undefined || tree === undefined) return null;
    const pickOf = options.publicDigPick
      ?? (async (digRunId: string) => (await new PostgresDigPicksRunnerRepository(tree.pool).read(digRunId))?.picks[0]?.text ?? null);
    const roots = new Map<string, Promise<boolean>>();
    const rootIsTheirs = (rootRunId: string): Promise<boolean> => {
      const key = rootRunId.toLowerCase();
      // Whether the root is theirs only: no one-company fact, so the list asks nothing more per root for it.
      const known = roots.get(key) ?? options.application.readRun(rootRunId, request.session, ownershipFor(request), { withOneCompany: false })
        .then((run) => run !== null);
      roots.set(key, known);
      return known;
    };
    const found = new Map<string, PublicDigOfRow>();
    await Promise.all([...new Set(runIds)].map(async (runId) => {
      try {
        const own = await tree.contributions.readOwn(ownerRef, runId);
        const contribution = own.find((entry) => entry.dig_run_id.toLowerCase() === runId.toLowerCase());
        if (contribution === undefined || await rootIsTheirs(contribution.root_run_id)) return;
        // The page must also still be its debate's current publication, as 0204's read says beside the list: a page that went with
        // its author's account, or a debate a check took down, is gone, and when that read failed or said nothing the page is not
        // known to be there; either way the card opens the dig's own map.
        const onPage = contributionStateOf(contribution) === "ON_THE_PAGE" && facts.get(runId.toLowerCase())?.publicPageCurrent === true;
        found.set(runId, { pick: await pickOf(runId).catch(() => null), publicRef: onPage ? contribution.publication_ref : null,
          place: onPage ? contribution.position_ref : null });
      } catch {
        // Not known: the row stays as it was, not marked.
      }
    }));
    return found;
  };

  // The run each listed row was dug from, by the account's dig links, for the rows the list's own read left unsaid (every debate in no
  // investigation, which is most of them). With it, every row says on the list whether it is a dig, so the browser does not ask each
  // debate's dig links one by one. Each run is read as GET /v1/runs/:id/dig-links reads it (one statement per run: 0131 has no read of
  // many runs at once), side by side, at most one page of rows. A parent that is not this account's run is not named: such a row, a run
  // the read says is not the account's, and a read that fails are left out, and the browser reads those itself as before. The parent is
  // known to be the account's when the list's own read or a dig-link read of this page found it, else by reading its dig links (null for
  // a run that is not the account's), once per parent.
  type DigLinkOfRow = Readonly<{ dugFrom: string | null; pathFirst?: boolean }>;
  const digLinksOfRows = async (request: AskerOfRequest, runIds: readonly string[], ownRuns: ReadonlySet<string>):
    Promise<ReadonlyMap<string, DigLinkOfRow>> => {
    const memory = options.accountMemory;
    const ownerRef = ownershipFor(request).ownerRef;
    const found = new Map<string, DigLinkOfRow>();
    if (memory === undefined || ownerRef === null || runIds.length === 0) return found;
    const reads = new Map<string, ReturnType<AccountMemoryStore["readDigLinks"]>>();
    const readOf = (runId: string) => {
      const known = reads.get(runId);
      if (known !== undefined) return known;
      const read = Promise.resolve().then(() => memory.readDigLinks(ownerRef, runId));
      reads.set(runId, read);
      return read;
    };
    let failed = 0;
    await Promise.all([...new Set(runIds.map((runId) => runId.toLowerCase()))].map(async (runId) => {
      try {
        const links = await readOf(runId);
        if (links === null) return;
        if (links.parent === null) {
          found.set(runId, { dugFrom: null });
          return;
        }
        const parent = ResourceIdSchema.safeParse(links.parent.parent_run_id);
        if (!parent.success) return;
        const parentId = parent.data.toLowerCase();
        if (!ownRuns.has(parentId) && await readOf(parentId) === null) return;
        const first = links.parent.places[0];
        found.set(runId, { dugFrom: parentId, ...(first === undefined ? {} : { pathFirst: first.startsWith("path:") }) });
      } catch {
        failed += 1;
      }
    }));
    if (failed > 0) console.error(JSON.stringify({ event: "api.answers.dig_links_unread", rows: failed }));
    return found;
  };

  api.get<{ Querystring: { limit?: string; offset?: string; dig_links?: string } }>("/v1/answers", routePolicy("GET /v1/answers"), async (request, reply) => {
    const limit = Number(request.query.limit);
    const offset = Number(request.query.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_OWNER_PRIVATE_HISTORY_SCAN
      || !Number.isInteger(offset) || offset < 0) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    const index = await options.application.readAnswerIndex(
      request.session, limit, offset, ownershipFor(request)
    );
    const access = options.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS;
    const items = (await Promise.all(index.items.map(async (item) => {
      const state = await access.stateOf({
        runId: item.run_ref, answerId: item.answer_id, answerVersion: item.answer_version
      });
      if (state === "REMOVED") return null;
      if (state === "HELD") {
        const { synthesis_flag: _flag, models: _models, ...held } = item;
        return { ...held, verdict_state: null, abstention: null, synthesis_check: "CHECKING" as const };
      }
      return item;
    }))).filter((item) => item !== null);
    const runRefs = [...items, ...index.open_runs].map((row) => row.run_ref);
    // What the list knows of the page's own runs, in one query for the whole page (0204): each served debate's totals line, as its
    // own page counts it (none for a dig), the run each was dug from, and whether a dig on a public debate still has its page. A read
    // that fails leaves the rows without them.
    let factsRead = options.application.readOwnRunListFacts !== undefined && runRefs.length > 0;
    const facts: ReadonlyMap<string, OwnRunListFacts> = options.application.readOwnRunListFacts === undefined || runRefs.length === 0 ? new Map()
      : await options.application.readOwnRunListFacts(runRefs, ownershipFor(request)).catch((error: unknown) => {
        console.error(JSON.stringify({ event: "api.answers.list_facts_unread", diagnostic: error instanceof Error ? error.name : "UNKNOWN" }));
        factsRead = false;
        return new Map<string, OwnRunListFacts>();
      });
    // Each row says whether it is a dig made on someone else's public page, with its pick, and while it is on that page, the page and path.
    const publicDigs = await publicDigsOfRows(request, runRefs, facts);
    // The rows the list's read left without a parent, and that are no public dig, ask the account's dig links. A run the list's read did
    // not find is not the account's (when that read was made), so its dig links are not asked. Only a list that places digs under their
    // questions asks for this (`dig_links=1`): any other reader of the list is spared a read per row.
    const linksAsked = request.query.dig_links !== "1" ? [] : runRefs.filter((runRef) => {
      const known = facts.get(runRef.toLowerCase());
      if (publicDigs?.has(runRef) === true) return false;
      return known === undefined ? !factsRead : known.dugFrom === undefined;
    });
    const digLinks = await digLinksOfRows(request, linksAsked, new Set(facts.keys()));
    const publicPart = (runRef: string) => {
      if (publicDigs === null) return {};
      const dig = publicDigs.get(runRef);
      if (dig === undefined) return { dug_on_public: false };
      const pick = dig.pick?.trim() ?? "";
      const place = dig.place?.trim() ?? "";
      const page = ResourceIdSchema.safeParse(dig.publicRef ?? "");
      return { dug_on_public: true,
        ...(pick.length === 0 || pick.length > WEB_CONTRACT_LIMITS.pickTextMaxChars ? {} : { dig_pick: pick }),
        ...(page.success ? { dig_public_ref: page.data.toLowerCase(),
          ...(place.length === 0 || place.length > ANSWER_ROW_LIMITS.publicPlaceMaxChars ? {} : { dig_public_place: place }) } : {}) };
    };
    // The run a row was dug from, when its investigation says, else when its dig link says (with whether the link's first place is a
    // path's); and on a served debate (not a dig), its totals line.
    const listPart = (runRef: string, served: boolean) => {
      const known = facts.get(runRef.toLowerCase());
      const link = known?.dugFrom === undefined ? digLinks.get(runRef.toLowerCase()) : undefined;
      const parentPart = link !== undefined
        ? { dug_from: link.dugFrom, ...(link.pathFirst === undefined ? {} : { dig_path_first: link.pathFirst }) }
        : { ...(known?.dugFrom === undefined ? {} : { dug_from: known.dugFrom }),
          ...(known === undefined || known.pathFirst === null ? {} : { dig_path_first: known.pathFirst }) };
      if (known === undefined) return parentPart;
      return { ...parentPart,
        ...(known.digRoot === null ? {} : { dig_root: known.digRoot }),
        ...(served && known.totals !== undefined ? { totals: known.totals } : {}) };
    };
    // Migration 0237: on the owner's finished debates, a Publish that waits for its checks, or one that ended without publishing and that
    // the owner has not seen on the debate's page yet. A read that fails leaves the rows without the mark.
    const authenticatedOwner = request.authenticatedSession;
    const marksOf = async (from: Pick<PublishWaits, "readOwnList"> | undefined): Promise<ReadonlyMap<string, "WAITING" | "NOT_PUBLISHED">> =>
      from === undefined || authenticatedOwner === undefined || items.length === 0 ? new Map()
        : from.readOwnList({ runIds: items.map((row) => row.run_ref), authenticated: authenticatedOwner })
          .catch(() => new Map<string, "WAITING" | "NOT_PUBLISHED">());
    // Migration 0301: those with a version that waits for their owner's answer.
    const answersOf = async (): Promise<ReadonlySet<string>> =>
      options.cleanedVersions === undefined || authenticatedOwner === undefined || items.length === 0 ? new Set()
        : options.cleanedVersions.waiting(authenticatedOwner.ownerRef, items.map((row) => row.run_ref)).catch(() => new Set<string>());
    const [waitMarks, requestMarks, answersAwaited] = await Promise.all([marksOf(options.publishWaits), marksOf(options.publishRequests), answersOf()]);
    const waitPart = (runRef: string) => {
      const marks = [requestMarks.get(runRef.toLowerCase()), waitMarks.get(runRef.toLowerCase())];
      // One that is still open is what happens now, whatever the other kind ended as.
      const mark = marks.includes("WAITING") ? "WAITING" : answersAwaited.has(runRef.toLowerCase()) ? "YOUR_ANSWER" : marks[0] ?? marks[1];
      return mark === undefined ? {} : { publish_wait: mark };
    };
    // Migration 0265: a run that is a dig of the person's private copy names the public debate it belongs to, so the list never draws it as
    // a debate of its own. One read for the page, only while copies are offered.
    const copyDigsRead = authenticatedOwner === undefined ? new Map<string, string>() : await privateCopyDigsOf(options.privateCopy, authenticatedOwner.ownerRef, runRefs);
    const copyDigs = copyDigsRead ?? new Map<string, string>();
    const copyPart = (runRef: string) => {
      const page = copyDigs.get(runRef.toLowerCase());
      return page === undefined ? {} : { private_copy_of: page };
    };
    // A dig of the copy that a review hid is left out of the list while it is hidden, as every read of its run answers not found.
    const hiddenDigs = await hiddenCopyDigsOf(options.privateCopy, runRefs, copyDigsRead);
    const listed = (row: Readonly<{ run_ref: string }>) => !hiddenDigs.has(row.run_ref.toLowerCase());
    // 0293: a debate or a dig its person took back before it started is no debate of theirs: its question is back among the ones not started.
    // Like a hidden dig it still counts in the page's total, so a reader that pages through the list misses nothing.
    const takenBack = (row: Readonly<{ terminal_reason?: string | null }>) => row.terminal_reason === RUN_CANCELLED_BY_PERSON;
    return reply.send(AnswerIndexSchema.parse({ ...index,
      items: items.filter(listed).map((row) => ({ ...row, ...publicPart(row.run_ref), ...listPart(row.run_ref, true), ...waitPart(row.run_ref), ...copyPart(row.run_ref) })),
      open_runs: index.open_runs.filter((row) => listed(row) && !takenBack(row)).map((row) => ({ ...row, ...publicPart(row.run_ref), ...listPart(row.run_ref, false), ...copyPart(row.run_ref) })) }));
  });

  api.get<{ Params: { id: string }; Querystring: { version?: string } }>("/v1/answers/:id", routePolicy("GET /v1/answers/{id}"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    if (!answerId.success) return reply.status(404).send({ error: "ANSWER_NOT_FOUND" });
    const rawVersion = request.query.version;
    const version = rawVersion === undefined ? undefined : Number(rawVersion);
    if (version !== undefined && (!Number.isInteger(version) || version < 1)) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    // Side-by-side C14: an answer a newer release made reads as 409 MADE_BY_NEWER_RELEASE, keyed through its run.
    const answer = await withNewerReleaseFallback(
      () => readOwnerAnswer(options, answerId.data, version, request.session, ownershipFor(request)),
      () => options.application.readAnswerReleaseKey?.(answerId.data) ?? Promise.resolve(null),
      options.releaseKey,
      { route: "GET /v1/answers/{id}", id: answerId.data }
    );
    return answer === null ? reply.status(404).send({ error: "ANSWER_NOT_FOUND" }) : reply.send(await withDigSides(request, answer));
  });

  api.get<{ Params: { id: string }; Querystring: { version?: string } }>("/v1/answers/:id/inspection", routePolicy("GET /v1/answers/{id}/inspection"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    if (!answerId.success) return reply.status(404).send({ error: "INSPECTION_NOT_FOUND" });
    const rawVersion = request.query.version;
    const version = rawVersion === undefined ? undefined : Number(rawVersion);
    if (version !== undefined && (!Number.isInteger(version) || version < 1)) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    const inspection = await readOwnerInspection(options, answerId.data, version, request.session, ownershipFor(request));
    return inspection === null
      ? reply.status(404).send({ error: "INSPECTION_NOT_FOUND" })
      : reply.send(inspection);
  });

  api.get<{ Params: { id: string } }>("/v1/answers/:id/ledger-digest", routePolicy("GET /v1/answers/{id}/ledger-digest"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    if (!answerId.success) return reply.status(404).send({ error: "LEDGER_DIGEST_NOT_FOUND" });
    const digest = await readOwnerLedgerDigest(options, answerId.data, request.session, ownershipFor(request));
    return digest === null ? reply.status(404).send({ error: "LEDGER_DIGEST_NOT_FOUND" }) : reply.send(digest);
  });

  // Verdict story (spec 2026-09-26 §10). Mounted outside the guarded
  // registration zone. "Not yours", "malformed" and "not composed" share one
  // closed 404. The answer read is the ownership gate and supplies the
  // version and the verdict presence. M5 review, I1: the story read is the
  // latest version at or below the answer's that HAS a story (a DR-184 catch-up
  // version carries its predecessor's story forward), the response names the
  // story's OWN version, and a story not stored yet is waited for from the
  // version it is written for (the answer's first), never from a catch-up.
  api.get<{ Params: { id: string } }>("/v1/answers/:id/story", routePolicy("GET /v1/answers/{id}/story"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    if (!answerId.success) {
      return reply.status(404).send({ error: "STORY_NOT_FOUND" });
    }
    const story = await readOwnerStory(options, answerId.data, request.session, ownershipFor(request), {
      requestId: request.id, route: request.routeOptions.url ?? "/v1/answers/:id/story"
    });
    return story === null ? reply.status(404).send({ error: "STORY_NOT_FOUND" }) : reply.send(story);
  });

  // Engine money rule, Task M5 (spec 2026-09-26 §14.4.5): the owner's read of
  // the answer's disclosure record — the floor, the models planned and used,
  // the digest, and what cut the debate short. The story's gate: the answer
  // read is the ownership check, and "not yours", "malformed", "not composed"
  // and "no record" share one closed 404. The repository picks the latest
  // answer version that HAS a record and applies the ownership predicate again.
  // Final review, Minor 6: a CORRUPT record — a floor without its label
  // receipt (the repository's SERVE_DISCLOSURE_ROW_INVALID) or a cause outside
  // the closed list (the contract parse) — degrades to the same closed 404,
  // with one log line carrying the bounded diagnostic, never the message. An
  // operational failure (the database unreachable, say) is NOT a missing
  // record: it keeps the closed 500, so the owner page can tell "no record"
  // from "could not read" and keep a floor it already shows (floorAnswer.ts).
  api.get<{ Params: { id: string } }>("/v1/answers/:id/disclosure", routePolicy("GET /v1/answers/{id}/disclosure"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    if (!answerId.success) {
      return reply.status(404).send({ error: "DISCLOSURE_NOT_FOUND" });
    }
    const disclosure = await readOwnerDisclosure(options, answerId.data, request.session, ownershipFor(request), {
      requestId: request.id, route: request.routeOptions.url ?? "/v1/answers/:id/disclosure"
    });
    return disclosure === null
      ? reply.status(404).send({ error: "DISCLOSURE_NOT_FOUND" })
      : reply.send(disclosure);
  });

  // Debate shape P2c (spec 2026-10-12 §3.3 step 8, §3.4): the debate page's map view.
  // Ruling C-MAPREAD: the page asks on every load and most debates have no map, so the first
  // gate is `findMapRun` — one owner query that names the answer's run, then (V4 start step,
  // Task 59) one code-only question whether that run has chosen paths
  // (core.read_start_path_ids, no lease, no decryption; a path run has no classic map and
  // answers 404 here, its map choice never read), then one lookup of the map choice — and a
  // debate with no map answers 404 before the full answer read or any content lease. A caller
  // who does not own the answer gets the same 404 after the owner query alone. Only then is the
  // answer read (owner-scoped, for its nodes), and the application checks again
  // (core.run_is_owned_by) before it reads the map (pre-flight PF-C16); `readMapView` then asks
  // the path-run question again, so a run whose map opened the debate costs two of those
  // questions per load. "Not yours", "malformed", "no reader", "a path run" and "no map
  // choice" (incl. an erased run) are one closed 404. Titles land on the nodes the map
  // recorded (C-ROOTS), kept only when the answer holds them, so a title never names a node
  // the page cannot show. A corrupt map row stays the closed 500 (PF-C19).
  api.get<{ Params: { id: string } }>("/v1/answers/:id/map", routePolicy("GET /v1/answers/{id}/map"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    const mapViews = options.mapViews;
    if (!answerId.success || mapViews === undefined) return reply.status(404).send({ error: "MAP_VIEW_NOT_FOUND" });
    const ownership = ownershipFor(request);
    const mapRunId = await mapViews.findMapRun({ answerId: answerId.data, ownership });
    if (mapRunId === null) return reply.status(404).send({ error: "MAP_VIEW_NOT_FOUND" });
    const answer = await options.application.readAnswer(answerId.data, request.session, undefined, ownership);
    if (answer === null || answer.run_ref !== mapRunId || await hiddenByReview(options, answer.run_ref)) return reply.status(404).send({ error: "MAP_VIEW_NOT_FOUND" });
    if (await (options.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS).stateOf({
      runId: answer.run_ref, answerId: answer.answer_id, answerVersion: answer.answer_version
    }) !== "SHOW") return reply.status(404).send({ error: "MAP_VIEW_NOT_FOUND" });
    const view = await mapViews.readMapView({
      runId: answer.run_ref,
      nodeIds: answerNodeIds(answer),
      ownership
    });
    return view === null
      ? reply.status(404).send({ error: "MAP_VIEW_NOT_FOUND" })
      : reply.send(DebateMapViewSchema.parse(view));
  });

  api.get<{ Params: { id: string; nodeId: string } }>("/v1/answers/:id/nodes/:nodeId", routePolicy("GET /v1/answers/{id}/nodes/{nodeId}"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    const nodeId = ResourceIdSchema.safeParse(request.params.nodeId);
    if (!answerId.success || !nodeId.success) return reply.status(404).send({ error: "NODE_NOT_FOUND" });
    const node = await readOwnerNode(options, answerId.data, nodeId.data, request.session, ownershipFor(request));
    return node === null ? reply.status(404).send({ error: "NODE_NOT_FOUND" }) : reply.send(node);
  });

  api.post<{ Params: { id: string; gapRef: string } }>("/v1/answers/:id/investigations/:gapRef", routePolicy("POST /v1/answers/{id}/investigations/{gapRef}"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    if (!answerId.success) return reply.status(404).send({ error: "INVESTIGATION_GAP_NOT_FOUND" });
    const gapRef = parseRequest(InvestigationGapRefSchema, request.params.gapRef);
    const input = parseRequest(InvestigationRequestSchema, request.body);
    // A held or removed answer, or the answer of a dig a review hid, starts no investigation: refused before anything is recorded.
    if ((options.synthesisAnswerAccess !== undefined || options.privateCopy?.offered === true)
      && !await ownerAnswerShown(options, answerId.data, request.session, ownershipFor(request))) {
      return reply.status(404).send({ error: "INVESTIGATION_GAP_NOT_FOUND" });
    }
    const accepted = await options.application.recordInvestigation(
      answerId.data, gapRef, input.user_input, request.session, ownershipFor(request)
    );
    return accepted === null ? reply.status(404).send({ error: "INVESTIGATION_GAP_NOT_FOUND" }) : reply.status(202).send(InvestigationAcceptedSchema.parse(accepted));
  });

  api.get<{ Params: { id: string } }>("/v1/runs/:id/events", routePolicy("GET /v1/runs/{id}/events"), async (request, reply) => {
    // Security fixes run 3 (NV-20): a slot of this session's and this account's live-stream cap is taken before any
    // admission charge, query or stream effect, and the finally below frees it on every exit (run-event-streams.ts).
    const streamOwner = request.authenticatedSession;
    if (streamOwner === undefined) return reply.status(401).send({ error: "SESSION_REQUIRED" });
    const streamSlot = runEventStreams.open({ sessionId: streamOwner.session.session_id, ownerRef: streamOwner.ownerRef });
    if (typeof streamSlot === "string") {
      const now = (options.admissionClock?.() ?? new Date()).getTime();
      const auditKey = `GET /v1/runs/{id}/events:${streamSlot}`;
      if ((runEventRefusalAuditedUntil.get(auditKey) ?? 0) <= now) {
        runEventRefusalAuditedUntil.set(auditKey, now + RUN_EVENT_STREAM_REFUSAL.retryAfterSeconds * 1_000);
        console.error(JSON.stringify(Object.freeze({
          event: "api.run_events.refused", route: "GET /v1/runs/{id}/events", reason: streamSlot,
          windowMs: RUN_EVENT_STREAM_REFUSAL.retryAfterSeconds * 1_000
        })));
      }
      return reply.status(429).header("retry-after", String(RUN_EVENT_STREAM_REFUSAL.retryAfterSeconds))
        .send({ error: "RUN_EVENT_STREAMS_LIMITED", message: "RUN_EVENT_STREAMS_LIMITED" });
    }
    try {
      // NV-20: a client that left while the preHandler authenticated it costs no admission charge and no read.
      if (reply.raw.destroyed) return;
      if (!admitOrRefuse(reply, "publicReads", "GET /v1/runs/{id}/events", clientIpNetworkScope(sourceFor(request).ip))) return reply;
      const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
      const ownership = ownershipFor(request);
      // Side-by-side C9: the stream follows the newest run; a stream still open on an old id reads a null mark
      // (eventMark) and ends with the clean close the page treats as "reconnect", and the reconnect lands here.
      const runId = parsedRunId.success ? await resolvedRunId(options, parsedRunId.data) : null;
      // A dig a review hid streams nothing, also when the page's id resolves to it (the preHandler checked the id as the page holds it).
      const resolvedElsewhere = runId !== null && parsedRunId.success && runId.toLowerCase() !== parsedRunId.data.toLowerCase();
      if (runId === null || (resolvedElsewhere && await hiddenByReview(options, runId)) || await unlessRemovedByCheck(options, runId,
        () => options.application.readRun(runId, request.session, ownership)) === null) {
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      const access = options.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS;
      if (await access.stateOf({ runId }) !== "SHOW") {
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      // NV-20: a client that left while the run was resolved or read has already emitted its only 'close'; the
      // stream's peer listener (attached synchronously below, before any await) would never hear it.
      if (reply.raw.destroyed) return;
      reply.raw.writeHead(200, {
        ...SECURITY_HEADERS,
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        // writeHead bypasses onSend: the stream names its release here (side-by-side spec §6, plan C5).
        ...(options.releaseKey === undefined ? {} : { "x-debateai-release": options.releaseKey }),
        // EU AI Act Art. 50(2): the run's events carry the AIs' work, and writeHead bypasses the hook that marks the rest.
        ...AI_GENERATED_HEADERS,
        ...(request.cookieRefresh === undefined
          ? {} : { "set-cookie": [...refreshedCookies(request.cookieRefresh)] }),
        connection: "keep-alive"
      });
      // Live run events (2026-10-11): one admission (above) buys one long-lived stream that
      // replays the stored events, then follows the run until its terminal event — or until this
      // process drains (side-by-side spec §6, plan C6): a clean close, and the page reconnects and
      // replays. A replay-only stream (no change mark) ends on its own.
      const application = options.application;
      const readiness = options.readiness;
      const snapshot = async function* (signal: AbortSignal) {
        for await (const event of options.application.events(runId, request.session, ownership, signal)) {
          if (await access.stateOf({ runId }) !== "SHOW") return;
          yield event;
        }
      };
      await streamAuthorizedEvents({
        events: signal => application.eventMark === undefined
          ? snapshotRunEventItems(snapshot(signal))
          : tailRunEvents({
            snapshot,
            mark: async markSignal => {
              // The owner may enter the synthesis hold while this SSE response is
              // open. Stop the stream before a heartbeat or a later event reveals
              // any private progress from the held run.
              if (await access.stateOf({ runId }) !== "SHOW") return null;
              return application.eventMark === undefined
                ? null : application.eventMark(runId, request.session, ownership, markSignal);
            },
            signal,
            ...(readiness === undefined ? {} : { draining: () => readiness.draining() }),
            ...(options.runEventTail === undefined ? {} : { timing: options.runEventTail }),
            ...(options.runEventTail?.clock === undefined ? {} : { clock: options.runEventTail.clock })
          }),
        check: async signal => {
          if (request.authenticatedSession === undefined || options.sessions?.assertCurrent === undefined) throw new Error("SESSION_REQUIRED");
          await options.sessions.assertCurrent(request.authenticatedSession, signal);
        },
        write: item => {
          if (item.kind === "heartbeat") {
            reply.raw.write(RUN_EVENT_HEARTBEAT_FRAME);
            return;
          }
          // Side-by-side spec §6 (plan C14): an event this release cannot read (a newer release's kind or shape) is
          // skipped with one journal line; the stream goes on. Throwing here ended the stream, the page reconnected,
          // replayed the same event and ended again, forever. No new event type is ever sent.
          const parsed = RunEventSchema.safeParse(item.event);
          if (!parsed.success) {
            console.error(JSON.stringify(Object.freeze({
              event: "api.run_event.unreadable", runId, event_type: unreadableEventType(item.event)
            })));
            return;
          }
          const event = parsed.data;
          reply.raw.write(`id: ${event.event_id}\nevent: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`);
        },
        close: () => { if (!reply.raw.destroyed) reply.raw.end(); }, peer: reply.raw
      });
    } finally {
      streamSlot.release();
    }
  });
  api.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>("/v1/runs/:id", routePolicy("GET /v1/runs/{id}"), async (request, reply) => {
    const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
    if (!parsedRunId.success) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const runId = await resolvedRunId(options, parsedRunId.data);
    // Side-by-side C14: after C9's resolution, so the key read is the newest run's.
    const read = await withNewerReleaseFallback(
      () => readOwnerRun(options, runId, request.session, ownershipFor(request)),
      () => options.application.readRunReleaseKey?.(runId) ?? Promise.resolve(null),
      options.releaseKey,
      { route: "GET /v1/runs/{id}", id: runId }
    );
    if (read === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    // Only a page that says it reads `waits_for_ais` gets it: one from before that member could not read the answer at all.
    const { waits_for_ais: waitsForAis, ...withoutAisWait } = read;
    const run: RunProjection = waitsForAis === undefined || request.query[READS_AIS_WAIT_QUERY] === "1" ? read : withoutAisWait;
    if (run.state === "FAILED") {
      // V4 start step, Task 57c (the owner's 5 Nov answer Q20 A): a failed debate says whether any of the person's quota was used (0165),
      // after its owner-gated read above; nothing is said where the server cannot say. A debate that did not fail reads as before.
      const quotaUsed = await options.application.readRunQuotaUsed?.(runId, ownershipFor(request)) ?? null;
      // Task 57f (the owner's 7 Nov answers: continue where it stopped; 57e's `reusable`, renamed): it says `continuable` exactly when Continue
      // would continue it (./run-continue.ts, the rule the route shares), as far as the read can know; nothing when it cannot be read.
      const continueOwner = request.authenticatedSession?.ownerRef;
      const continueStore = options.failedRunContinue?.store;
      // Task 57j: a debate an update set aside, only where Continue would move it to this release (the route's hand-over).
      // Task 57m: or `keeps_failing`, when only its two continues that failed again stand in the way. 0261: or `ended`, when the team
      // ended it (or it ended by itself): it never goes on, and neither Continue nor the tick is offered.
      const mark = continueOwner === undefined || continueStore === undefined ? null
        : await Promise.resolve().then(() => readFailedRunMark({ ownerRef: continueOwner, runId }, {
          store: continueStore, ...(options.runHandover === undefined ? {} : { handover: options.runHandover }) })).catch(() => null);
      // 0257: where Continue is no longer offered, whether its person ticked "Email me when it has finished"; nothing when it cannot be read.
      const finishedMail = mark !== "KEEPS_FAILING" || continueOwner === undefined || options.finishedMail === undefined ? false
        : await options.finishedMail.read(continueOwner, runId).catch(() => false);
      const failed = quotaUsed === null && mark === null ? run
        : RunProjectionSchema.parse({ ...run, ...(quotaUsed === null ? {} : { quota_used: quotaUsed }),
          ...(mark === "CONTINUABLE" ? { continuable: true } : {}), ...(mark === "KEEPS_FAILING" ? { keeps_failing: true } : {}),
          ...(finishedMail ? { finished_mail: true } : {}), ...(mark === "ENDED" ? { ended: true } : {}) });
      // Decision 12: a debate an update set aside keeps what the AIs found readable on its page.
      if (failed.terminal_reason?.includes("RUN_SET_ASIDE:") === true && options.application.readRunFound !== undefined) {
        const found = await options.application.readRunFound(runId);
        if (found.length > 0) return reply.send(RunProjectionSchema.parse({ ...failed, found }));
      }
      return reply.send(failed);
    }
    // W3-2 (the money rule): a debate paused at the month wall says until when, and whether Continue is offered.
    const ownerRef = request.authenticatedSession?.ownerRef;
    // 0243: what the debate was expected to take, as its owner was shown it before Start; nothing where the server cannot say.
    const expected = ownerRef === undefined || options.runQuotaExpected === undefined ? null
      : await options.runQuotaExpected(ownerRef, runId).catch(() => null);
    const expectedMember = expected === null ? {} : { quota_expected: expected };
    if (run.state === "SETTLED") {
      // A finished debate or dig tells its owner what share of their month it took; nothing where the server cannot say.
      const share = ownerRef === undefined || options.runQuotaShare === undefined ? null
        : await options.runQuotaShare(ownerRef, runId).catch(() => null);
      // Beside what was expected, its own work's share, the scope the expected figure predicts (the whole share may hold a report).
      const ownWork = expected === null || ownerRef === undefined || options.runQuotaOwnWork === undefined ? null
        : await options.runQuotaOwnWork(ownerRef, runId).catch(() => null);
      return reply.send(share === null && expected === null ? run
        : RunProjectionSchema.parse({ ...run, ...(share === null ? {} : { quota_share_basis_points: share }), ...expectedMember,
          ...(ownWork === null ? {} : { quota_own_work_basis_points: ownWork }) }));
    }
    if (run.waits_for_ais !== undefined) {
      // 0300: while it waits for AIs, whether its person ticked the email; nothing when it cannot be read.
      const mailWaits = ownerRef === undefined || options.finishedMail?.wishWaiting === undefined ? false
        : await options.finishedMail.read(ownerRef, runId).catch(() => false);
      return reply.send(expected === null && !mailWaits ? run : RunProjectionSchema.parse({ ...run, ...expectedMember, ...(mailWaits ? { finished_mail: true } : {}) }));
    }
    // While it runs: what its own work used so far (the scope the expected figure predicts), read afresh, beside what was expected.
    // Read only for a debate that was shown a figure, so a debate asked before the figure was stored costs no more reads than before.
    const soFar = expected === null || ownerRef === undefined || options.runQuotaOwnWork === undefined ? null
      : await options.runQuotaOwnWork(ownerRef, runId).catch(() => null);
    // Finding 24 (design C at the foot of every page): while it runs, when it is usually ready; nothing where the server cannot say.
    const readyBy = ownerRef === undefined || options.runReadyBy === undefined
      || !(run.state === "CLAIMED" || run.state === "RUNNING" || run.state === "HOLDING") ? null
      : await options.runReadyBy(ownerRef, runId).catch(() => null);
    const live = expected === null && readyBy === null ? run : RunProjectionSchema.parse({ ...run, ...expectedMember,
      ...(soFar === null ? {} : { quota_so_far_basis_points: soFar }), ...(readyBy === null ? {} : { ready_by: readyBy }) });
    if (options.digModel === undefined || ownerRef === undefined
      || !(run.state === "CLAIMED" || run.state === "RUNNING" || run.state === "HOLDING")) return reply.send(live);
    const pause = await options.digModel.readPause(ownerRef, runId);
    if (pause?.state !== "PAUSED") return reply.send(live);
    const now = new Date();
    const monthPause = monthPauseOf(pause, await options.monthRoom?.monthHasRoom(ownerRef, now) ?? false);
    return reply.send(monthPause === null ? live : RunProjectionSchema.parse({ ...live, month_pause: monthPause }));
  });
  api.get<{ Params: { id: string } }>(
    "/v1/runs/:id/visibility",
    routePolicy("GET /v1/runs/{id}/visibility"),
    async (request, reply) => {
      const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
      const runId = parsedRunId.success ? await resolvedRunId(options, parsedRunId.data) : null;
      const authenticated = request.authenticatedSession;
      if (runId === null || authenticated === undefined || options.publications === undefined) {
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      const visibility = await options.publications.readOwnedVisibility({
        runId,
        authenticated
      });
      if (visibility === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      // Migration 0237: a private debate's publishing wait, or how the latest one ended, told to its owner. A read that fails says nothing more.
      const told = visibility.state === "PRIVATE" && visibility.dig !== true;
      // Migration 0296: a press the site keeps is the debate's latest, so a page that knows only the older wait is told of it in those words.
      const asked = !told || options.publishRequests === undefined ? null
        : await options.publishRequests.readOwn({ runId, authenticated }).catch(() => null);
      const wait = !told || options.publishWaits === undefined || (asked !== null && asked.state !== "NONE" && asked.state !== "ENDED") ? null
        : await options.publishWaits.readOwn({ runId, authenticated }).catch(() => null);
      // A wait still open beside a press that ended is what happens now: it is told, and can be stopped.
      if (asked !== null && asked.state !== "NONE" && wait?.state !== "WAITING") {
        const older = olderWaitOf(asked);
        if (older !== null && asked.state === "ENDED") await options.publishRequests?.markSeen({ runId, authenticated }).catch(() => undefined);
        return reply.send(RunVisibilitySchema.parse(older === null ? visibility : { ...visibility, publish_wait: older }));
      }
      // An ending told here is no longer news on the owner's list. A mark that fails to be written leaves the list's mark as it was.
      if (wait !== null && wait.state !== "WAITING") await options.publishWaits?.markSeen({ runId, authenticated }).catch(() => undefined);
      return reply.send(RunVisibilitySchema.parse(wait === null ? visibility : { ...visibility, publish_wait: wait }));
    }
  );
  // The owner's own map of a public debate: what its page shows that the debate's own answer does not (public-tree.ts
  // ownerPublicChangesOf). The debate is the session owner's by the visibility read's own rule, and what comes back is the page as
  // anyone reads it, opened under the publication's key: no other person's debate is read. Asked only for a public debate.
  api.get<{ Params: { id: string } }>(
    "/v1/runs/:id/public-changes",
    routePolicy("GET /v1/runs/{id}/public-changes"),
    async (request, reply) => {
      const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
      const runId = parsedRunId.success ? await resolvedRunId(options, parsedRunId.data) : null;
      const authenticated = request.authenticatedSession;
      if (runId === null || authenticated === undefined || options.publications === undefined) {
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      const visibility = await options.publications.readOwnedVisibility({ runId, authenticated });
      if (visibility === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      const debate = visibility.state !== "PUBLISHED" || visibility.public_ref === null ? null
        : await readPublicDebateNow(options.publications, visibility.public_ref);
      if (debate === "UNAVAILABLE") return publicDebateUnavailable(reply);
      if (debate === null) return reply.status(404).send({ error: "DEBATE_NOT_FOUND" });
      // The author's own page stands still once it holds a private dig: it takes only what the public page showed before.
      let stands: Parameters<typeof ownerPublicChangesOf>[1];
      try {
        const since = options.publicTree === undefined ? null : await options.publicTree.ownPage.standsSince(authenticated.ownerRef, runId);
        stands = since === null ? undefined : { since, recordedAt: new Map((await new PostgresPublicDebateRunnerRepository(options.publicTree!.pool)
          .readPageUpdates(debate.public_ref)).map((update) => [update.update_id, update.recorded_at])) };
      } catch {
        return publicDebateUnavailable(reply);
      }
      return reply.header("Cache-Control", "no-store").send(OwnerPublicChangesSchema.parse(
        await withCardsFor(request, visibility.public_ref!, debate, ownerPublicChangesOf(readsOpenPoints(request) ? debate : pageWithoutOpenPoints(debate), stands), stands !== undefined)));
    }
  );
  api.get<{ Params: { id: string } }>("/v1/runs/:id/answer", routePolicy("GET /v1/runs/{id}/answer"), async (request, reply) => {
    const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
    if (!parsedRunId.success) return reply.status(404).send({ error: "ANSWER_NOT_SERVED" });
    const runId = await resolvedRunId(options, parsedRunId.data);
    // Side-by-side C14: after C9's resolution, so the key read is the newest run's.
    const served = await withNewerReleaseFallback(
      () => readOwnerRunAnswer(options, runId, request.session, ownershipFor(request)),
      () => options.application.readRunReleaseKey?.(runId) ?? Promise.resolve(null),
      options.releaseKey,
      { route: "GET /v1/runs/{id}/answer", id: runId }
    );
    if (served === null) return reply.status(404).send({ error: "ANSWER_NOT_SERVED" });
    const answer = await withDigSides(request, served);
    // Decision 13: on a dig made on a public debate, what became of it, for the digger only.
    const ownerRef = request.authenticatedSession?.ownerRef;
    const own = ownerRef === undefined || options.publicTree === undefined ? [] : await options.publicTree.contributions.readOwn(ownerRef, runId).catch((): readonly PublicContributionRead[] => []);
    const contribution = own.find((entry) => entry.dig_run_id.toLowerCase() === runId.toLowerCase());
    if (contribution === undefined) return reply.send(answer);
    const rewrite = await ownDigRewriteOf(options.publicTree!.pool, contribution.dig_run_id, contribution.parent_run_id);
    // A late or unfinished rewrite or check says so (the runner keeps a failure on our side for a later try).
    const standing = contribution.outcome === "ALLOWED" ? undefined : await ownDigStandingOf(options.publicTree!.pool, contribution.dig_run_id, contribution.parent_run_id);
    const told: import("@debateai/contract").AnswerContribution = { public_ref: contribution.publication_ref, rewrite, state: contributionStateOf(contribution, standing) };
    // Migration 0206: why the check kept it private, or kept off the page what it changed above itself, to the digger alone (their own read
    // on the request login). A read that fails says the state without a reason, as before.
    const refusals = contribution.outcome === null || ownerRef === undefined ? []
      : await Promise.resolve().then(() => options.publicTree!.contributions.readOwnRefusals(ownerRef, runId)).catch((): readonly OwnDigRefusal[] => []);
    return reply.send({ ...answer, contribution: withRefusals(told, contribution.dig_run_id, refusals) });
  });
  /**
   * Migration 0296: MAKE PUBLIC, KEPT. The press asks no AI: it is bound to the copy as it is now, kept with its confirmation, and answered
   * (202); the site carries it from there. What stands in the way is said by its own name, to the debate's owner alone; for anyone else, and
   * for a debate that is not one to publish, it is the same RUN_NOT_FOUND as ever. A press whose answer was lost reads as what it did: it
   * finds its own request, or the debate public.
   */
  const keepPublishRequest = async (request: FastifyRequest, reply: FastifyReply,
    press: Readonly<{ runId: string; authenticated: AuthenticatedSession; grantToken: string; cleanedVersion?: string | null | undefined }>) => {
    const { runId, authenticated } = press;
    const publications = options.publications!, requests = options.publishRequests!;
    const kept = () => reply.status(202).send(PublishWaitingSchema.parse({ state: "WAITING_FOR_CHECKS" }));
    const notKept = (error: z.infer<typeof PublishNotKeptSchema>["error"]) => reply.status(409).send(PublishNotKeptSchema.parse({ error, message: error }));
    const notFound = () => reply.status(404).send({ error: "RUN_NOT_FOUND" });
    // A Delete pressed while this press was read: nothing is kept, and its person is told why.
    const notThere = async () => options.debateDeletion !== undefined && await options.debateDeletion.isLeaving(runId)
      ? reply.status(409).send({ error: DEBATE_DELETED, message: DEBATE_DELETED }) : notFound();
    // Migration 0301: a press for a version is never answered by an open press for something else, or the debate's own copy could go public
    // on it. The open one is stopped, and this one takes its place.
    const openAlready = async (): Promise<"THIS" | "ANOTHER" | null> => !await waitsAlready(runId, authenticated) ? null : typeof press.cleanedVersion !== "string"
      || await options.cleanedVersions?.openPressIsFor({ ownerRef: authenticated.ownerRef, runId }, press.cleanedVersion) === true ? "THIS" : "ANOTHER";
    const [visibility, granted] = [await publications.readOwnedVisibility({ runId, authenticated }),
      await publications.preflightGrant({ runId, authenticated, grantToken: press.grantToken, action: "PUBLISH" })];
    if (!granted) {
      if (visibility?.state === "PUBLISHED") return notKept("ALREADY_PUBLIC");
      if (visibility !== null && visibility.dig !== true && await openAlready() === "THIS") return kept();
      await publications.auditPreflightDenial({ authenticated, requestId: request.id });
      return visibility === null || visibility.dig === true ? notFound() : notKept("CONFIRMATION_EXPIRED");
    }
    if (visibility?.dig === true || await publications.isDig?.({ runId, authenticated }) === true) {
      return reply.status(409).send(DigNotPublishableSchema.parse({ error: DIG_NOT_PUBLISHABLE, message: DIG_NOT_PUBLISHABLE }));
    }
    if (visibility === null) return notFound();
    if (visibility.state === "PUBLISHED") return notKept("ALREADY_PUBLIC");
    const open = await openAlready();
    if (open === "THIS") return kept();
    // NV-46: each press the site takes on is counted per owner, because its checks are paid ones.
    if (!admitOrRefuse(reply, "publishChecks", "POST /v1/runs/{id}/publish", authenticated.ownerRef)) return reply;
    const contentLease = {
      run: <T>(use: () => Promise<T>) => options.application.withContentLease(runId, use),
      readAnswer: () => options.application.readRunAnswer(runId, request.session, ownershipFor(request))
    };
    const answer = await contentLease.run(contentLease.readAnswer).catch((error: unknown) => {
      if (!(error instanceof TypedDomainError) || error.code !== "PRIVATE_CONTENT_ERASED") throw error;
      return null;
    });
    if (answer === null) {
      const access = options.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS;
      if (await access.ownerOf?.(runId) === authenticated.ownerRef && await access.stateOf({ runId }) === "REMOVED"
        && await access.removalNoticeExists(authenticated.ownerRef)) {
        return reply.status(410).send({ error: DEBATE_REMOVED_BY_CHECK, message: DEBATE_REMOVED_BY_CHECK });
      }
      return notThere();
    }
    const copy = await publications.publicCopyOf?.({ runId, answer, authenticated, source: sourceFor(request), contentLease }) ?? null;
    if (copy === null) return notThere();
    // Migration 0301: a press for a cleaned version is bound to that version's digest. When their yes to it no longer stands, the press is
    // refused: it is never kept as one for the debate's own copy.
    const agreed = options.cleanedVersions === undefined ? (typeof press.cleanedVersion === "string" ? null : copy.digest)
      : await options.cleanedVersions.pressedDigest({ ownerRef: authenticated.ownerRef, runId }, press.cleanedVersion, copy.digest);
    if (agreed === null) return notKept(PUBLISH_VERSION_CHANGED);
    if (open === "ANOTHER") {
      await requests.cancel({ runId, authenticated });
      await options.publishWaits?.cancel({ runId, authenticated });
    }
    const pressed = await requests.open({ runId, authenticated, grantToken: press.grantToken, answer, copy: { ...copy, digest: agreed } });
    switch (pressed) {
      case "ASKED": case "ALREADY": return kept();
      case "ALREADY_PUBLIC": return notKept("ALREADY_PUBLIC");
      case "CONFIRMATION_EXPIRED": return notKept("CONFIRMATION_EXPIRED");
      case "CHANGED": case "NOT_ALLOWED": return notThere();
      default: return exhaustive(pressed);
    }
  };
  /** Whether a press of Make public on this debate is under way, kept by this release or by the one before. */
  const waitsAlready = async (runId: string, authenticated: AuthenticatedSession): Promise<boolean> => {
    const state = (await options.publishRequests?.readOwn({ runId, authenticated }))?.state;
    if (state === "CHECKING" || state === "WAITING_FOR_AIS" || state === "NEEDS_TEAM" || state === "WITH_TEAM") return true;
    return (await options.publishWaits?.readOwn({ runId, authenticated }))?.state === "WAITING";
  };
  // Migration 0296: where the owner's latest Make public stands. An ending told here is no longer news on their list.
  api.get<{ Params: { id: string } }>(
    "/v1/runs/:id/publish-request",
    routePolicy("GET /v1/runs/{id}/publish-request"),
    async (request, reply) => {
      const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
      const runId = parsedRunId.success ? await resolvedRunId(options, parsedRunId.data) : null;
      const authenticated = request.authenticatedSession;
      if (runId === null || authenticated === undefined || options.publications === undefined || options.publishRequests === undefined
        || await options.publications.readOwnedVisibility({ runId, authenticated }) === null) {
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      const state = await options.publishRequests.readOwn({ runId, authenticated });
      if (state.state === "ENDED") await options.publishRequests.markSeen({ runId, authenticated }).catch(() => undefined);
      return reply.header("Cache-Control", "no-store").send(PublishRequestStateSchema.parse(state));
    }
  );
  // Migration 0301: the version of the owner's debate that can go public, after a check refused it as it is, and their answer. The answer
  // publishes nothing: "Publish this version" is a yes to one exact copy, and the press of Make public that follows is bound to it.
  const cleanedVersionAsker = async (request: FastifyRequest, id: string) => {
    const parsedRunId = ResourceIdSchema.safeParse(id);
    const runId = parsedRunId.success ? await resolvedRunId(options, parsedRunId.data) : null;
    const authenticated = request.authenticatedSession;
    if (runId === null || authenticated === undefined || options.publications === undefined || options.cleanedVersions === undefined
      || await options.publications.readOwnedVisibility({ runId, authenticated }) === null) return null;
    return { authenticated, versions: options.cleanedVersions, asker: { ownerRef: authenticated.ownerRef, runId } };
  };
  api.get<{ Params: { id: string } }>("/v1/runs/:id/cleaned-version", routePolicy("GET /v1/runs/{id}/cleaned-version"), async (request, reply) => {
    const asked = await cleanedVersionAsker(request, request.params.id);
    if (asked === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    return reply.header("Cache-Control", "no-store").send(CleanedVersionShownSchema.parse(await asked.versions.read(asked.asker)));
  });
  api.post<{ Params: { id: string } }>("/v1/runs/:id/cleaned-version/answer", credentialRoutePolicy("POST /v1/runs/{id}/cleaned-version/answer"), async (request, reply) => {
    const asked = await cleanedVersionAsker(request, request.params.id);
    if (asked === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const press = parseRequest(CleanedVersionAnswerPressSchema, request.body);
    // A press for this version that is still under way stops first: after "Keep it private" nothing goes public.
    if (press.answer === "KEEP_IT_PRIVATE") await options.publishRequests?.cancel({ runId: asked.asker.runId, authenticated: asked.authenticated });
    return reply.header("Cache-Control", "no-store").send(CleanedVersionAnswerSaidSchema.parse(await asked.versions.answer(asked.asker, press)));
  });
  api.post<{ Params: { id: string } }>(
    "/v1/runs/:id/publish",
    credentialRoutePolicy("POST /v1/runs/{id}/publish"),
    async (request, reply) => {
      const startedAt = new Date();
      const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
      const runId = parsedRunId.success ? await resolvedRunId(options, parsedRunId.data) : null;
      const authenticated = request.authenticatedSession;
      if (runId === null || authenticated === undefined) {
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      const input = parseRequest(PublishDebateRequestSchema, request.body);
      if (options.publications === undefined) {
        return reply.status(503).send({ error: "PUBLICATION_UNAVAILABLE" });
      }
      if (options.publishRequests !== undefined) return keepPublishRequest(request, reply, { runId, authenticated, grantToken: input.step_up_grant, cleanedVersion: input.cleaned_version });
      // Only a kept press can be for a cleaned version: what follows publishes the debate's own copy.
      if (typeof input.cleaned_version === "string") return reply.status(409).send(PublishNotKeptSchema.parse({ error: PUBLISH_VERSION_CHANGED, message: PUBLISH_VERSION_CHANGED }));
      if (!await options.publications.preflightGrant({
        runId,
        authenticated,
        grantToken: input.step_up_grant,
        action: "PUBLISH"
      })) {
        await options.publications.auditPreflightDenial({
          authenticated,
          requestId: request.id
        });
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      // Security review F2 (migration 0171): the owner decided that a dig is never published. Asked once the grant is known live, so another's
      // debate still answers the audited 404 above, and before the answer is read, the synthesis gate runs or a key is made; the application and
      // the database's key provision refuse a dig as well.
      if (await options.publications.isDig?.({ runId, authenticated }) === true) {
        return reply.status(409).send(DigNotPublishableSchema.parse({ error: DIG_NOT_PUBLISHABLE, message: DIG_NOT_PUBLISHABLE }));
      }
      // Migration 0237: a press while the debate already waits for its checks starts no second wait and no second set of checks. A read
      // that fails is no wait: the press goes on as before, and the database's own open answers ALREADY_WAITING if one is open.
      const publishWaits = options.publishWaits;
      const waitingAlready = publishWaits === undefined ? null
        : await publishWaits.readOwn({ runId, authenticated }).catch(() => null);
      if (waitingAlready?.state === "WAITING") return reply.status(202).send(PublishWaitingSchema.parse({ state: "WAITING_FOR_CHECKS" }));
      // NV-46: every content check is counted per owner before any judge call; a failed preflight is not counted.
      if (!admitOrRefuse(reply, "publishChecks", "POST /v1/runs/{id}/publish", authenticated.ownerRef)) return reply;
      // FIX-HS2-p1 sd-B1 (ruling R-P): each private-content phase holds the run's lease (one pooled client) only
      // for its own reads and writes; `publish` awaits the content check — up to D on an external judge — under
      // none, and re-reads the answer under a fresh lease before it commits.
      const contentLease = {
        run: <T>(use: () => Promise<T>) => options.application.withContentLease(runId, use),
        readAnswer: () => options.application.readRunAnswer(runId, request.session, ownershipFor(request))
      };
      let answer: Answer | null;
      try { answer = await contentLease.run(contentLease.readAnswer); }
      catch (error) {
        if (!(error instanceof TypedDomainError) || error.code !== "PRIVATE_CONTENT_ERASED") throw error;
        answer = null;
      }
      if (answer === null) {
        const access = options.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS;
        const ownerRef = ownershipFor(request).ownerRef;
        if (ownerRef !== null && await access.ownerOf?.(runId) === ownerRef
          && await access.stateOf({ runId }) === "REMOVED"
          && await access.removalNoticeExists(ownerRef)) {
          return reply.status(410).send({ error: DEBATE_REMOVED_BY_CHECK, message: DEBATE_REMOVED_BY_CHECK });
        }
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      const pressedAnswer = answer;
      // A Delete pressed while this goes on ends it here: no check is asked for it any more, and its person is told why.
      const deletedMeanwhile = async (): Promise<boolean> => options.debateDeletion !== undefined && await options.debateDeletion.isLeaving(runId);
      const sayDeleted = () => reply.status(409).send({ error: DEBATE_DELETED, message: DEBATE_DELETED });
      /**
       * A check could not run (no verdict): with waits wired, the press is kept as a wait while its grant is still live, and the debate goes
       * public by itself when its checks pass (202). Without them, or when the wait cannot be kept (the grant ran out meanwhile, the debate
       * may not wait), the house 503 as before. Never for a verdict: a refusal or a flag answers below exactly as before. The wait is bound
       * to `digest`, the copy built before the check that could not run (null: none, and the press cannot wait).
       */
      const checkUnavailable = async (digest: string | null) => {
        if (await deletedMeanwhile()) return sayDeleted();
        const waiting = publishWaits === undefined || digest === null ? false
          : await publishWaits.open({ runId, authenticated, grantToken: input.step_up_grant, answer: pressedAnswer, publicCopyDigest: digest })
            .catch(() => false);
        return waiting
          ? reply.status(202).send(PublishWaitingSchema.parse({ state: "WAITING_FOR_CHECKS" }))
          : reply.status(503).send({ error: "PUBLICATION_CHECK_UNAVAILABLE", message: "PUBLICATION_CHECK_UNAVAILABLE" });
      };
      // Migration 0237: the copy this press is on, built before the end-of-debate check as a Publish builds its own before its publication
      // check, so a wait that check leaves is bound to what the person pressed on and not to a copy built after minutes of tries.
      const pressedCopyDigest = publishWaits === undefined || options.publications.publicCopyDigest === undefined ? null
        : await options.publications.publicCopyDigest({ runId, answer: pressedAnswer, authenticated, source: sourceFor(request), contentLease })
          .catch(() => null);
      const synthesisDecision = await (options.synthesisPublishGate ?? UNCONFIGURED_SYNTHESIS_PUBLISH_GATE).decide({
        runId, answer, contentLease, startedAt
      });
      if (synthesisDecision === "APPROVAL_REQUIRED") {
        return reply.status(409).send({ error: PUBLICATION_APPROVAL_REQUIRED, message: PUBLICATION_APPROVAL_REQUIRED });
      }
      if (synthesisDecision === "REMOVED") {
        // S01-R38: 410 while the owner's removal notice exists (a Publish whose own check removed the debate
        // finds the notice that check wrote); once the notice is taken, Publish answers as for any deleted debate,
        // even while the keys still wait for the erasure timer.
        const ownerRef = ownershipFor(request).ownerRef;
        if (options.synthesisAnswerAccess !== undefined && ownerRef !== null
          && !await options.synthesisAnswerAccess.removalNoticeExists(ownerRef)) {
          return reply.status(404).send({ error: "RUN_NOT_FOUND" });
        }
        return reply.status(410).send({ error: DEBATE_REMOVED_BY_CHECK, message: DEBATE_REMOVED_BY_CHECK });
      }
      if (synthesisDecision === "UNAVAILABLE") return checkUnavailable(pressedCopyDigest);
      if (await deletedMeanwhile()) return sayDeleted();
      const published = await options.publications.publish({
        runId,
        answer,
        authenticated,
        grantToken: input.step_up_grant,
        source: sourceFor(request),
        contentCheck: options.publicationContentCheck ?? UNCONFIGURED_PUBLICATION_CONTENT_CHECK,
        contentLease
      });
      if ((published === null || published.state === "REFUSED") && await deletedMeanwhile()) return sayDeleted();
      if (published === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      // hate-speech S02 (SPEC-v2 R6, R9): a refusal is 409 with the closed-code
      // statement and nothing else; an unavailable check is the house 503 shape.
      if (published.state === "REFUSED") {
        return reply.status(409).send(PublicationContentRefusalSchema.parse({
          error: "PUBLICATION_CONTENT_REFUSED",
          message: PUBLICATION_CONTENT_REFUSED_MESSAGE,
          statement: published.statement
        }));
      }
      // The copy the publication check was asked about, built before it: what this press is on.
      if (published.state === "CHECK_UNAVAILABLE") return checkUnavailable(published.public_copy_digest ?? null);
      return reply.status(201).send(PublicationTransitionSchema.parse(published));
    }
  );
  // Migration 0237: the person stops a Publish that waits for its checks. Nothing was public while it waited, so nothing else changes; a
  // try already under way finds the wait stopped and publishes nothing. NOT_WAITING when none was open (it ended or published first).
  api.post<{ Params: { id: string } }>(
    "/v1/runs/:id/publish-wait/cancel",
    credentialRoutePolicy("POST /v1/runs/{id}/publish-wait/cancel"),
    async (request, reply) => {
      const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
      const runId = parsedRunId.success ? await resolvedRunId(options, parsedRunId.data) : null;
      const authenticated = request.authenticatedSession;
      if (runId === null || authenticated === undefined || options.publishWaits === undefined) {
        return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      }
      // Both kinds, always: after a switch back to the release before, which keeps only waits, a debate may have one of each open.
      const stopped = [await options.publishRequests?.cancel({ runId, authenticated }), await options.publishWaits.cancel({ runId, authenticated })];
      const cancelled = stopped.includes("STOPPED") || stopped.includes("CANCELLED") ? "CANCELLED" : "NOT_WAITING";
      return reply.header("Cache-Control", "no-store").send(PublishWaitCancelledSchema.parse({ state: cancelled }));
    }
  );
  // Migration 0250: the one check on the person's own dig of a public debate. Its read, with the newest refusal's proposal while a version
  // may be sent, and the person's version for a re-check, which starts when their month has room, as a new dig does, and waits otherwise.
  const digCheckPorts = (request: AskerOfRequest & Readonly<{ authenticatedSession?: { ownerRef: string } }>, runId: string): DigCheckRoutePorts | null => {
    const ownerRef = request.authenticatedSession?.ownerRef;
    const digCheck = options.digCheck;
    if (ownerRef === undefined || digCheck === undefined) return null;
    const recheckShare = digCheck.recheckShare;
    return Object.freeze({ pool: digCheck.pool, ownerRef, runId, hasRoom: async () => !(await roomOfPerson(request, ownerRef)).waitsForReset,
      ...(recheckShare === undefined ? {} : { recheckShare: (checkedRounds: number) => recheckShare(ownerRef, runId, checkedRounds) }) });
  };
  api.get<{ Params: { id: string } }>("/v1/runs/:id/dig-check", routePolicy("GET /v1/runs/{id}/dig-check"), async (request, reply) => {
    const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
    const ports = parsedRunId.success ? digCheckPorts(request, parsedRunId.data) : null;
    const read = ports === null ? null : await readOwnDigCheck(ports);
    if (read === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    return reply.header("Cache-Control", "no-store").send(read);
  });
  // A version's body may carry up to DIG_CHECK_LIMITS.requestTextChars of the person's own words: the contract and this limit agree.
  api.post<{ Params: { id: string } }>("/v1/runs/:id/dig-check", { ...credentialRoutePolicy("POST /v1/runs/{id}/dig-check"), bodyLimit: DIG_CHECK_LIMITS.requestMaxBytes }, async (request, reply) => {
    const parsedRunId = ResourceIdSchema.safeParse(request.params.id);
    const ports = parsedRunId.success ? digCheckPorts(request, parsedRunId.data) : null;
    if (ports === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    if (!admitOrRefuse(reply, "asks", "POST /v1/runs/{id}/dig-check", ports.ownerRef)) return reply;
    const sent = await sendDigVersion(ports, request.body);
    if (sent.kind === "REFUSED") return reply.status(sent.status).send({ error: sent.error, message: sent.error,
      ...(sent.pointer === undefined ? {} : { pointer: sent.pointer }), ...(sent.guard === undefined ? {} : { guard: sent.guard }) });
    return reply.status(202).header("Cache-Control", "no-store").send(sent.body);
  });
  const publicationReviewOwner = options.publicationReviews === undefined ? null : createPublicationReviewOwnerRoutes({
    repository: options.publicationReviews.repository,
    publications: options.publications,
    readOwnedAnswer: options.publicationReviews.readOwnedAnswer,
    readVerdictOfRecord: options.publicationReviews.readVerdictOfRecord,
    auditDenial: async ({ authenticated, requestId }) => options.publications?.auditPreflightDenial({ authenticated, requestId })
  });
  api.post<{ Params: { id: string } }>(
    "/v1/runs/:id/publication-review",
    credentialRoutePolicy("POST /v1/runs/{id}/publication-review"),
    async (request, reply) => {
      const runId = ResourceIdSchema.safeParse(request.params.id);
      const authenticated = request.authenticatedSession;
      if (!runId.success || authenticated === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      if (publicationReviewOwner === null) return reply.status(503).send({ error: "PUBLICATION_REVIEW_UNAVAILABLE" });
      const response = await publicationReviewOwner.ask({
        runId: runId.data, authenticated, body: request.body, requestId: request.id
      });
      return reply.status(response.status).send(response.body);
    }
  );
  api.get<{ Params: { id: string } }>(
    "/v1/runs/:id/publication-review",
    routePolicy("GET /v1/runs/{id}/publication-review"),
    async (request, reply) => {
      const runId = ResourceIdSchema.safeParse(request.params.id);
      const authenticated = request.authenticatedSession;
      if (!runId.success || authenticated === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      if (publicationReviewOwner === null) return reply.status(503).send({ error: "PUBLICATION_REVIEW_UNAVAILABLE" });
      const response = await publicationReviewOwner.read({ runId: runId.data, authenticated });
      return reply.status(response.status).send(response.body);
    }
  );
  // V4 account memory (owner rulings N7 and N11, migration 0131): "not this account's debate" is the closed 404 every
  // run-owner route answers, decided by 0131's functions (the run's latest ownership event names the caller's account).
  // The id is the one the page holds, never resolved to a re-admitted run, so a write and its later read meet.
  const memoryRunOf = (request: Readonly<{ params: { id: string }; session: Session; authenticatedSession?: AuthenticatedSession }>) => {
    const runId = ResourceIdSchema.safeParse(request.params.id);
    const ownerRef = ownershipFor(request).ownerRef;
    return runId.success && ownerRef !== null ? { runId: runId.data, ownerRef } : null;
  };
  api.get<{ Params: { id: string } }>("/v1/runs/:id/last-visit", routePolicy("GET /v1/runs/{id}/last-visit"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const memory = accountMemoryOrRefuse(reply);
    if (memory === null) return reply;
    const visit = await memory.readLastVisit(target.ownerRef, target.runId);
    return visit === null ? reply.status(404).send({ error: "RUN_NOT_FOUND" }) : reply.send(LastVisitSchema.parse(visit));
  });
  api.post<{ Params: { id: string } }>(
    "/v1/runs/:id/last-visit",
    { ...routePolicy("POST /v1/runs/{id}/last-visit"), bodyLimit: ACCOUNT_MEMORY_LIMITS.visitBodyMaxBytes },
    async (request, reply) => {
      const target = memoryRunOf(request);
      if (target === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      const body = LastVisitRecordRequestSchema.safeParse(request.body);
      if (!body.success) return accountMemoryMalformed(reply);
      const memory = accountMemoryOrRefuse(reply);
      if (memory === null) return reply;
      let seenAt: Date | null;
      try {
        seenAt = await memory.recordLastVisit(target.ownerRef, target.runId, body.data.items);
      } catch (error) {
        if (error instanceof AccountMemoryInputError) return accountMemoryMalformed(reply);
        throw error;
      }
      return seenAt === null
        ? reply.status(404).send({ error: "RUN_NOT_FOUND" })
        : reply.send(LastVisitRecordedSchema.parse({ seen_at: seenAt.toISOString() }));
    }
  );
  api.get<{ Params: { id: string } }>("/v1/runs/:id/dig-links", routePolicy("GET /v1/runs/{id}/dig-links"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const memory = accountMemoryOrRefuse(reply);
    if (memory === null) return reply;
    const links = await memory.readDigLinks(target.ownerRef, target.runId);
    if (links === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    // A child that is a dig of the person's copy a review hid is left out, its run and its places with it, as every read of its run
    // answers not found. A check that cannot be made lists no child: try again, never a child that may be hidden.
    const childRuns = links.children.map((child) => child.child_run_id);
    const hiddenChildren = await privateCopyDigsOf(options.privateCopy, target.ownerRef, childRuns)
      .then((named) => hiddenCopyDigsOf(options.privateCopy, childRuns, named))
      .catch((error: unknown) => {
        logHiddenDigUnread(error);
        return null;
      });
    if (hiddenChildren === null) return reply.status(503).send({ error: "PRIVATE_COPY_UNAVAILABLE", message: "PRIVATE_COPY_UNAVAILABLE" });
    return reply.send(DigLinksSchema.parse(hiddenChildren.size === 0 ? links
      : { ...links, children: links.children.filter((child) => !hiddenChildren.has(child.child_run_id.toLowerCase())) }));
  });
  // How many AI calls the debate's paths made, and what for (packages/serve run-calls.ts): after the owner's own read of the
  // run, so another account's debate, a malformed id and one the check removed all read as the one not found.
  api.get<{ Params: { id: string } }>("/v1/runs/:id/calls", routePolicy("GET /v1/runs/{id}/calls"), async (request, reply) => {
    const runId = ResourceIdSchema.safeParse(request.params.id);
    const readCalls = options.application.readRunCalls?.bind(options.application);
    if (!runId.success || readCalls === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const run = await readOwnerRun(options, runId.data, request.session, ownershipFor(request));
    if (run === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const calls = await readCalls(runId.data, ownershipFor(request));
    return calls === null ? reply.status(404).send({ error: "RUN_NOT_FOUND" }) : reply.send(RunCallsSchema.parse(calls));
  });
  api.post<{ Params: { id: string } }>("/v1/runs/:id/dig-links", credentialRoutePolicy("POST /v1/runs/{id}/dig-links"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const body = DigLinkRecordRequestSchema.safeParse(request.body);
    if (!body.success || body.data.child_run_id === target.runId) return accountMemoryMalformed(reply);
    const memory = accountMemoryOrRefuse(reply);
    if (memory === null) return reply;
    let outcome: Awaited<ReturnType<AccountMemoryStore["recordDigLink"]>>;
    try {
      outcome = await memory.recordDigLink(target.ownerRef, target.runId, body.data);
    } catch (error) {
      if (error instanceof AccountMemoryInputError) return accountMemoryMalformed(reply);
      throw error;
    }
    switch (outcome) {
      case "RECORDED": return reply.send(DigLinkRecordedSchema.parse({ recorded: true }));
      // Either debate is not the caller's: one closed answer, whichever it was.
      case "NOT_OWNED": return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      case "CONFLICT": return reply.status(409).send({ error: "DIG_LINK_CONFLICT", message: "DIG_LINK_CONFLICT" });
      default: return exhaustive(outcome);
    }
  });
  // Migration 0257: "Email me when it has finished", offered only where Continue no longer is (the FAILED read's `keeps_failing`, the
  // rule ./run-continue.ts shares), ticked or unticked inside the person's own request in the language of the page. Another account's
  // debate is the closed 404; a debate that is not keeping failing now is 409 FINISHED_MAIL_NOT_OFFERED (nothing written); an untick
  // is always allowed. Migration 0300: offered too while it waits for AIs, by the database's own look at it.
  api.post<{ Params: { id: string } }>("/v1/runs/:id/finished-mail", credentialRoutePolicy("POST /v1/runs/{id}/finished-mail"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null || options.finishedMail === undefined || options.failedRunContinue === undefined) {
      return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    }
    const body = FinishedMailRequestSchema.safeParse(request.body ?? {});
    if (!body.success) return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    const wish = { ownerRef: target.ownerRef, runId: target.runId, mailLocale: catalogLocaleOf(sourceFor(request).mailLocale), on: body.data.on };
    const waiting = await options.finishedMail.wishWaiting?.(wish) ?? "NOT_WAITING";
    if (waiting === "ON" || waiting === "OFF") return reply.send(FinishedMailResponseSchema.parse({ on: waiting === "ON" }));
    if (waiting === "NOT_OWNED") return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    if (body.data.on) {
      const mark = await readFailedRunMark(target, { store: options.failedRunContinue.store,
        ...(options.runHandover === undefined ? {} : { handover: options.runHandover }) });
      if (mark !== "KEEPS_FAILING") return reply.status(409).send({ error: "FINISHED_MAIL_NOT_OFFERED", message: "FINISHED_MAIL_NOT_OFFERED" });
    }
    const wished = await options.finishedMail.wish(wish);
    switch (wished) {
      case "ON": return reply.send(FinishedMailResponseSchema.parse({ on: true }));
      case "OFF": return reply.send(FinishedMailResponseSchema.parse({ on: false }));
      case "NOT_OWNED": return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      case "NOT_FAILED": return reply.status(409).send({ error: "FINISHED_MAIL_NOT_OFFERED", message: "FINISHED_MAIL_NOT_OFFERED" });
      default: return exhaustive(wished);
    }
  });
  // R22 W3-8 (the money rule): Continue on a debate paused at the month wall (./month-pause.ts): another account's debate
  // is the closed 404, a press while the month has no room 409 RUN_PAUSED_UNTIL_RESET (nothing changed), a second press CONTINUING.
  api.post<{ Params: { id: string } }>("/v1/runs/:id/continue", credentialRoutePolicy("POST /v1/runs/{id}/continue"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null || options.digModel === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    if (!RunContinueRequestSchema.safeParse(request.body ?? {}).success) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    // V4 start step, Task 57f (./run-continue.ts): the person's own FAILED debate continues where it stopped (re-opened once, then woken), and a
    // second press while it runs is CONTINUING. A debate neither failed nor re-opened goes on to the month wall's Continue below, unchanged.
    if (options.failedRunContinue !== undefined) {
      const failed = await continueFailedRun({ ...target, now: new Date() }, { ...options.failedRunContinue,
        ...(options.continuedRunWake === undefined ? {} : { wake: options.continuedRunWake }),
        ...(options.runHandover === undefined ? {} : { handover: options.runHandover }) });
      switch (failed.kind) {
        case "NOT_FAILED": break;
        case "CONTINUING": return reply.send(RunContinuedSchema.parse({ state: "CONTINUING" }));
        case "NOT_FOUND": return reply.status(404).send({ error: "RUN_NOT_FOUND" });
        case "NOT_CONTINUABLE": return reply.status(409).send(RunNotContinuedSchema.parse({ error: RUN_NOT_CONTINUABLE, message: RUN_NOT_CONTINUABLE }));
        case "NO_ROOM": return reply.status(409).send(RunNotContinuedSchema.parse({ error: RUN_CONTINUE_NO_ROOM, message: RUN_CONTINUE_NO_ROOM }));
        case "TRY_AGAIN": return reply.status(503).send({ error: "RUN_CONTINUE_TRY_AGAIN", message: "RUN_CONTINUE_TRY_AGAIN" });
        default: return exhaustive(failed);
      }
    }
    const room = options.monthRoom ?? Object.freeze({ monthHasRoom: async () => false });
    const outcome = await continuePausedRun({ ...target, now: new Date() }, options.digModel, room, options.continuedRunWake,
      undefined, options.runHandover);
    switch (outcome.kind) {
      case "CONTINUING": return reply.send(RunContinuedSchema.parse({ state: "CONTINUING" }));
      case "NOT_FOUND": return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      case "NOT_PAUSED": return reply.status(409).send({ error: "RUN_NOT_PAUSED", message: "RUN_NOT_PAUSED" });
      // Decision 12: an upload is switching over this moment; nothing changed, the person's next press goes through.
      case "TRY_AGAIN": return reply.status(503).send({ error: "RUN_CONTINUE_TRY_AGAIN", message: "RUN_CONTINUE_TRY_AGAIN" });
      case "UNTIL_RESET": return reply.status(409).send(RunContinueRefusedSchema.parse({
        error: RUN_PAUSED_UNTIL_RESET, message: RUN_PAUSED_UNTIL_RESET, until: outcome.until }));
      default: return exhaustive(outcome);
    }
  });
  // A Cancel waits in the database for the decision of a start of the same person, on the connections every reader of the site shares: so
  // each person has one there at a time. A second press on the same run is answered with the first one's answer, another run's waits here.
  type WaitingRunCancel = Awaited<ReturnType<RunWaitRepository["cancel"]>>;
  const cancelling = new Map<string, Readonly<{ last: Promise<unknown>; runs: Map<string, Promise<WaitingRunCancel>> }>>();
  const cancelInTurn = (line: Pick<RunWaitRepository, "cancel">, { ownerRef, runId }: Readonly<{ ownerRef: string; runId: string }>): Promise<WaitingRunCancel> => {
    const before = cancelling.get(ownerRef);
    const running = before?.runs.get(runId);
    if (running !== undefined) return running;
    const answer = (before?.last ?? Promise.resolve()).then(() => line.cancel(ownerRef, runId));
    const runs = before?.runs ?? new Map<string, Promise<WaitingRunCancel>>();
    runs.set(runId, answer);
    // Never rejects: the next one in turn goes on whatever became of this one.
    const last = answer.then(() => undefined, () => undefined).then(() => {
      runs.delete(runId);
      if (runs.size === 0) cancelling.delete(ownerRef);
    });
    cancelling.set(ownerRef, { last, runs });
    return answer;
  };
  // Migration 0293: Cancel on a debate or a dig that waits. The database decides it against a start of the same moment; this only says what
  // came of it: another account's is the closed 404, one that has started, or that was closed for another reason, 409 with which of the two.
  api.post<{ Params: { id: string } }>("/v1/runs/:id/cancel", credentialRoutePolicy("POST /v1/runs/{id}/cancel"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null || options.waitingRunCancel === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    if (!RunCancelRequestSchema.safeParse(request.body ?? {}).success) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    if (!admitOrRefuse(reply, "publicVotes", "POST /v1/runs/{id}/cancel", target.ownerRef)) return reply;
    const { outcome, questionKept } = await cancelInTurn(options.waitingRunCancel, target);
    switch (outcome) {
      case "CANCELLED": return reply.send(RunCancelledSchema.parse({ state: "CANCELLED", question_kept: questionKept }));
      case "STARTED":
      case "CLOSED": return reply.status(409).send(RunNotCancelledSchema.parse({ error: RUN_NOT_WAITING, message: RUN_NOT_WAITING, state: outcome }));
      case "NOT_FOUND": return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      default: return exhaustive(outcome);
    }
  });
  // R22 W5-1: the final report over an investigation (./investigation-report.ts). Another account's debate is the closed
  // 404 on all three; "Write my report" answers 202 with the version being written (a second press the same version), 409
  // INVESTIGATION_CLOSED once a finished version stands (the page offers "Keep digging"); a reopen while a version is being
  // written is 409 INVESTIGATION_REPORT_WRITING, nothing changed.
  api.get<{ Params: { id: string } }>("/v1/runs/:id/investigation", routePolicy("GET /v1/runs/{id}/investigation"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null || options.investigationReports === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const privateRead = await readInvestigationReports(target, options.investigationReports);
    if (privateRead === null) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    // Decision 13: on a public debate (or an allowed dig on one) "Write my report" writes the public report, so the read carries where
    // each public report stands (0195) with the content of those the page shows. A page hidden under review, or a debate whose report
    // states are not the person's to know, reads as the private read alone.
    const publicTree = options.publicTree === undefined ? null : await publicReportTreeOf(target.runId);
    const states = publicTree === null ? null : await options.publicTree!.tree.readReportStates(target.ownerRef, publicTree.publicationRef);
    const debate = publicTree === null || states === null ? null : await options.publicTree!.readPublicDebate(publicTree.publicationRef);
    // Migration 0206: the person's own reports the page's check kept off it, with why (theirs alone). A read that fails says none.
    const refusals = publicTree === null || states === null || debate === null ? []
      : await Promise.resolve().then(() => options.publicTree!.tree.readOwnReportRefusals(target.ownerRef, publicTree.publicationRef)).catch((): readonly OwnReportRefusal[] => []);
    const read = publicTree === null || states === null || debate === null ? privateRead
      : withPublicReports(privateRead, { publicationRef: publicTree.publicationRef, states, reports: debate.reports ?? [], refusals });
    // Task 56b: whether the person's next press would be the debate's first report (the owner's read only; absent without the counts).
    if (options.ownClosings === undefined) return reply.send(read);
    if (publicTree !== null) {
      // The press's own rule (writeReportAsOwner): only the public debate's owner has a first report, counted on that debate.
      const left = publicTree.rootRunId !== null && await ownFirstReportLeft(target.ownerRef, publicTree.rootRunId, publicTree.publicationRef);
      return reply.send(InvestigationReportsSchema.parse({ ...read, first_closing_left: left }));
    }
    const own = await ownClosingsOf({ ...target, publicationRef: null },
      { reports: options.investigationReports.reports, ownClosings: options.ownClosings });
    return reply.send(own === null ? read : InvestigationReportsSchema.parse({ ...read, first_closing_left: ownFirstClosingLeft(own) }));
  });
  api.post<{ Params: { id: string } }>("/v1/runs/:id/report", credentialRoutePolicy("POST /v1/runs/{id}/report"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null || options.investigationReports === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const body = InvestigationCloseRequestSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    // V4 start step, Task 56: the press itself is the person's own report step (writeReportAsOwner, below, shared with the carry-on).
    const answer = await writeReportAsOwner(askAskerOf(request), target.runId);
    // The report by email: a ticked press keeps the wish with the version it started or joined. A wish that cannot be kept never
    // undoes the press; the answer then simply does not say the report will be emailed.
    if (answer.kind !== "WRITING" || body.data.email_report !== true || options.reportMailWishes === undefined) return sendAnswer(reply, answer);
    const kept = await keepReportMailWish(target, answer.reportVersion, sourceFor(request).mailLocale);
    return kept ? reply.status(202).send(InvestigationReportAcceptedSchema.parse({ ...answer.body, email_report: true })) : sendAnswer(reply, answer);
  });
  /** The wish behind a ticked press: the public report on a public debate (as the press wrote it), else the private closing. */
  const keepReportMailWish = async (target: Readonly<{ ownerRef: string; runId: string }>, reportVersion: number, mailLocale: string): Promise<boolean> => {
    try {
      const publicTree = options.publicTree === undefined ? null : await publicReportTreeOf(target.runId);
      return await options.reportMailWishes!.wish({ ownerRef: target.ownerRef, runId: target.runId, publicationRef: publicTree?.publicationRef ?? null,
        reportVersion, mailLocale: catalogLocaleOf(mailLocale) });
    } catch {
      console.error("[REPORT_MAIL_WISH_FAILED]");
      return false;
    }
  };
  /**
   * The report by email: what the mail sweep needs to make the same PDF the owner's download makes, read as the owner's own
   * GET /v1/runs/{id}/investigation reads it (the public reports with it on a public debate) and as the PDF route reads the first
   * question: its own words, whether it ran on Free and its language tag, and the totals of the debate and its digs. Null when
   * there is no finished current version now (the debate is no longer the owner's, or its report is not readable): the mail is
   * then dropped.
   */
  api.decorate("readReportForMail", async (ownerRef: string, runId: string): Promise<ReportForMail | null> => {
    const reports = options.investigationReports;
    if (reports === undefined) return null;
    const target = Object.freeze({ ownerRef, runId });
    const privateRead = await readInvestigationReports(target, reports);
    if (privateRead === null) return null;
    const publicTree = options.publicTree === undefined ? null : await publicReportTreeOf(runId);
    const states = publicTree === null ? null : await options.publicTree!.tree.readReportStates(ownerRef, publicTree.publicationRef);
    const debate = publicTree === null || states === null ? null : await options.publicTree!.readPublicDebate(publicTree.publicationRef);
    const read = publicTree === null || states === null || debate === null ? privateRead
      : withPublicReports(privateRead, { publicationRef: publicTree.publicationRef, states, reports: debate.reports ?? [] });
    const version = read.versions.find((entry) => entry.report_version === read.current && (entry.state === "READY" || entry.state === "READY_WITH_RESERVATION"));
    if (version === undefined || !("answer" in version)) return null;
    const ownership = Object.freeze({ ownerRef, legacyAskerId: null });
    const session = Object.freeze({ asker_id: `owner:${ownerRef}`, session_id: randomUUID(), caller_scope: "ASKER" as const,
      ownership_provenance: "server_session" as const, provisional_identity_model: false as const });
    const rootAnswer = await options.application.readRunAnswer(read.root_run_id, session, ownership);
    const rootRun = rootAnswer === null ? null : await options.application.readRun(read.root_run_id, session, ownership);
    if (rootAnswer === null || rootRun === null) return null;
    // The totals of the first debate and all its digs, as the owner's own read counts them (GET /v1/runs/{id}/calls), counted
    // now, so the mailed PDF made right after carries them as they stand. A read that fails mails the PDF without the line.
    const totals = options.application.readRunCalls === undefined ? null
      : await options.application.readRunCalls(read.root_run_id, ownership).then((calls) => calls?.totals ?? null, () => {
        console.error("[REPORT_MAIL_TOTALS_UNREAD]");
        return null;
      });
    return Object.freeze({ rootRunId: read.root_run_id, question: rootAnswer.question_line, free: webRanOnFree(rootAnswer.web),
      questionTag: rootRun.argument_language?.tag ?? null, version, totals,
      // Only AIs from one company took part in the first debate: from its own receipt, as the run read serves it.
      ...(rootRun.one_company === true ? { oneCompany: true as const } : {}),
      ...(rootRun.other_company_checked === undefined ? {} : { otherCompanyChecked: rootRun.other_company_checked }) });
  });
  /**
   * V4 start step, Task 56: POST /v1/runs/{id}/report after its body check, as one step the route and the carry-on share. Decision
   * 13's public branch (Task 56b's reserve rule: the debate's first report goes ahead while new starts wait, a further one waits for
   * the reset) or 0133's close of the investigation. It answers the route's reply as data: WRITING (202) or REFUSED (its status and
   * code: INVESTIGATION_CLOSED, PUBLIC_DEBATE_*, RUN_NOT_FOUND).
   */
  const writeReportAsOwner = async (asker: AskAsker, runId: string): Promise<WriteReportAsOwnerOutcome & RouteAnswer> => {
    const refused = (status: number, body: Readonly<Record<string, unknown>>) =>
      Object.freeze({ kind: "REFUSED" as const, status, code: String(body.error), body });
    const writing = (reportVersion: number, waitingForDigs: number) => Object.freeze({ kind: "WRITING" as const, reportVersion, waitingForDigs,
      status: 202, body: InvestigationReportAcceptedSchema.parse({ state: "WRITING", report_version: reportVersion, waiting_for_digs: waitingForDigs }) });
    const reports = options.investigationReports;
    if (asker.owner === null || reports === undefined) return refused(404, { error: "RUN_NOT_FOUND" });
    const target = Object.freeze({ runId, ownerRef: asker.owner.ownerRef });
    const request: AskerOfRequest = Object.freeze({ session: asker.session, authenticatedSession: asker.owner });
    // Decision 13: a public debate never closes: its author's press is the same public report as anyone's, on the public copy. So is a
    // press from the map of an allowed dig on it: the dig lives on the publication, and its report is the public debate's.
    const publicTree = options.publicTree === undefined ? null : await publicReportTreeOf(target.runId);
    if (publicTree !== null && options.publicTree !== undefined) {
      const room = await roomOfPerson(request, target.ownerRef);
      // Task 56b (owner answer Q20 B): the debate's first report uses the kept reserve (charged as today, to the person, on the public
      // report's seam); a further one, after the person's own or a visitor's, waits for the reset like a dig.
      if (room.waitsForReset && !(publicTree.rootRunId !== null && await ownFirstReportLeft(target.ownerRef, publicTree.rootRunId, publicTree.publicationRef))) {
        return refused(409, PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_WAITS_FOR_RESET", message: "PUBLIC_DEBATE_WAITS_FOR_RESET" }));
      }
      const press = await pressPublicReport({ ownerRef: target.ownerRef, publicationRef: publicTree.publicationRef, reportId: randomUUID(), free: room.planId === "FREE", now: new Date(),
        pool: options.publicTree.pool, tree: options.publicTree.tree, readPublicDebate: options.publicTree.readPublicDebate });
      switch (press.kind) {
        case "WRITING": return writing(press.reportVersion, 0);
        case "ONGOING": return refused(409, PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_ONGOING", message: "PUBLIC_DEBATE_ONGOING" }));
        case "NO_CARRIER": return refused(409, PublicDebateRefusedSchema.parse({ error: "PUBLIC_DEBATE_NO_CARRIER", message: "PUBLIC_DEBATE_NO_CARRIER" }));
        case "NOT_FOUND": return refused(404, { error: "RUN_NOT_FOUND" });
        default: return exhaustive(press);
      }
    }
    const outcome = await writeInvestigationReport(target, reports);
    switch (outcome.kind) {
      case "WRITING": return writing(outcome.reportVersion, outcome.waitingForDigs);
      case "CLOSED": return refused(409, { error: "INVESTIGATION_CLOSED", message: "INVESTIGATION_CLOSED" });
      case "NOT_FOUND": return refused(404, { error: "RUN_NOT_FOUND" });
      default: return exhaustive(outcome);
    }
  };
  api.post<{ Params: { id: string } }>("/v1/runs/:id/reopen", credentialRoutePolicy("POST /v1/runs/{id}/reopen"), async (request, reply) => {
    const target = memoryRunOf(request);
    if (target === null || options.investigationReports === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    if (!InvestigationReopenRequestSchema.safeParse(request.body ?? {}).success) {
      return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    const outcome = await reopenInvestigation(target, options.investigationReports);
    switch (outcome.kind) {
      case "OPEN": return reply.send(InvestigationReopenedSchema.parse({ state: "OPEN" }));
      case "WRITING": return reply.status(409).send(InvestigationReportWritingSchema.parse({
        error: INVESTIGATION_REPORT_WRITING, message: INVESTIGATION_REPORT_WRITING, report_version: outcome.reportVersion }));
      case "NOT_FOUND": return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      default: return exhaustive(outcome);
    }
  });
  // W4-4: "Add to researched" (./web-researched.ts). Another account's debate is the closed 404; 202 READING, the same for a page added before;
  // the refusals are 409, nothing charged. The room is read as a quick look on the person's own plan: it only asks whether new starts wait.
  api.post<{ Params: { id: string } }>("/v1/runs/:id/researched", credentialRoutePolicy("POST /v1/runs/{id}/researched"), async (request, reply) => {
    const target = memoryRunOf(request);
    const store = options.webResearched;
    if (target === null || store === undefined) return reply.status(404).send({ error: "RUN_NOT_FOUND" });
    const outcome = await addToResearched({ ownerRef: target.ownerRef, runId: target.runId, body: request.body ?? {} }, {
      readAnswer: (runId) => options.application.readRunAnswer(runId, request.session, ownershipFor(request)),
      readRunExists: async (runId) => (await options.application.readRun(runId, request.session, ownershipFor(request))) !== null,
      readRoom: () => roomOfPerson(request, target.ownerRef),
      record: store.record,
      markActivity: store.markActivity,
      ...(store.readOneCompany === undefined ? {} : { readOneCompany: store.readOneCompany })
    });
    switch (outcome.kind) {
      case "ADDED": return reply.status(202).send(outcome.body);
      case "REFUSED": return reply.status(409).send(outcome.body);
      case "MALFORMED": return reply.status(400).send({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
      case "NOT_FOUND": return reply.status(404).send({ error: "RUN_NOT_FOUND" });
      default: return exhaustive(outcome);
    }
  });
  api.post<{ Params: { id: string } }>("/v1/answers/:id/memory-link/unlink", routePolicy("POST /v1/answers/{id}/memory-link/unlink"), async (request, reply) => {
    const answerId = ResourceIdSchema.safeParse(request.params.id);
    if (!answerId.success) return reply.status(404).send({ error: "MEMORY_LINK_NOT_FOUND" });
    // The answer of a dig a review hid answers not found here too, as every other read of it does; only while the site offers copies.
    if (options.privateCopy?.offered === true) {
      const answer = await options.application.readAnswer(answerId.data, request.session, undefined, ownershipFor(request));
      if (answer !== null && await hiddenByReview(options, answer.run_ref)) return reply.status(404).send({ error: "MEMORY_LINK_NOT_FOUND" });
    }
    const unlinked = await options.application.unlinkMemoryLink(
      answerId.data, request.session, ownershipFor(request)
    );
    return unlinked === null
      ? reply.status(404).send({ error: "MEMORY_LINK_NOT_FOUND" })
      : reply.send(unlinked);
  });
  /**
   * DL1-F2. The B10 limiter never reached a support route: every public support
   * read was unmetered and the heavy `/status` aggregate ran uncached on every
   * call. The support routes charge the same limiter, through the same typed
   * refusal, under their own sealed scopes. A deployment whose register version
   * carries no support budget is unchanged: `admitSupport` admits.
   */
  const admitSupport: SupportAdmission = Object.freeze({
    gate: (reply, scope, route, key) => options.admission?.configured(scope) !== true
      || admitOrRefuse(reply, scope, route, key),
    // DL1-F7: decides and audits without answering, so the support routes can
    // send their own RATE_LIMITED envelope — the one the widget renders — for
    // a spent model share, exactly as they do for every other window.
    charge: (scope, route, key) => options.admission?.configured(scope) !== true
      || chargeAdmission(scope, route, key).allowed
  });
  installSupportRoutes(
    api, options.support, (route: SupportRoutePath) => routePolicy(route), admitSupport,
    // Paid plans G3a: no support assistant where the service is not offered (sign-up's rule).
    (request) => (options.countryGate?.service(sourceFor(request)) ?? null) !== null
  );
  // Paid plans (R-3): the one billing routes module, always installed.
  const admitBilling: BillingAdmission = Object.freeze({
    gate: (reply, scope, route, key) => options.admission?.configured(scope) !== true
      || admitOrRefuse(reply, scope, route, key)
  });
  // P8c (R3-2, the age gate): the checkout refuses an account that still owes its one-time age check. Bound, because
  // SessionService reads its repository through `this` (apps/api/src/sessions.ts:561-564).
  const billingSessions = options.sessions;
  const billingAgeConfirmation = billingSessions?.readAgeConfirmation?.bind(billingSessions);
  // Who may start a purchase (a checkout or a plan upgrade) on the preview, by previewBuyerVerdict: any signed-in account
  // only with real payments and asks open to everyone, or in the friends' test on the sandbox (everyone-with-test-payments);
  // otherwise the team list, and under everyone-with-listed-buyers, with test payments or real ones, also the Owner's list
  // of approved buyers (0186), read only for an account not on the team list and refusing when it cannot be read. The price
  // requests and the card change carry no rule. Off the preview nothing changes.
  const previewBuyerRule = previewConfig === undefined ? undefined
    : (session: AuthenticatedSession) => previewBuyerVerdict({ config: previewConfig, teamUserIds: options.previewTeamUserIds,
      asksOpenTo: options.previewAsksOpenTo, livePayments: options.billing?.paymentEnvironment === "live", userId: session.userId,
      approved: options.previewApprovedBuyers, log: (line) => console.error(line) });
  installBillingRoutes(api, {
    ...(options.billing ?? {}),
    policy: (route: BillingRoutePath) => routePolicy(route),
    admission: admitBilling,
    // R3-3: only the address and the agent. `sourceFor` also carries the age gate's `cf-ipcountry` value;
    // billing's IP country is the DB-IP lookup's, never the edge header.
    source: (request) => {
      const { ip, userAgent } = sourceFor(request);
      return Object.freeze({ ip, userAgent });
    },
    ...(billingAgeConfirmation === undefined ? {} : { ageConfirmation: billingAgeConfirmation }),
    ...(previewBuyerRule === undefined ? {} : { buyerAdmits: previewBuyerRule })
  });
  if (options.staffPolicyVersion === 2) registerStaffRoutes(api, options.staff,
    route => routePolicy(route as AuthorizationRoute), {sourceFor, refreshedCookies});
  // V4 start step, Task 56 ("Let the AIs carry on to the report"; owner ruling 3 Nov, evening): the carry-on's ports, over the two
  // routes' own steps (askPreflight, askAsOwner, writeReportAsOwner) and the room's look; ./carry-on.ts drives them. The person acts
  // with no live sign-in: the first debate's session, and each dig's server principal carries its carry-on dig (the one place a
  // principal gets one), so 0163 provisions its key from that debate's binding. Without the marks the tick answers zeros.
  const { activeAccountOf, startGates, startPassesOneAtATime: oneAtATime, startStep: resumedStep, savedQuestions: resumedFrom } = options;
  if (activeAccountOf === undefined || startGates === undefined || oneAtATime === undefined || resumedStep?.resume === undefined || resumedFrom?.takeUp === undefined) {
    api.decorate("startResumeTick", async (): Promise<number> => 0);
  } else {
    const deps: StartResumeDeps = {
      userOf: (ownerRef) => activeAccountOf(ownerRef),
      savedQuestions: resumedFrom, step: resumedStep, gates: startGates, oneAtATime, keeping: startKeeping,
      mayAsk: mayAskAlone,
      bindingOf: async (ownerRef) => startStepBindingOf({ ownerRef, askBilling: options.askBilling, registerVersion: (await admissionView()).registerVersion }),
      readPersonPool: async (ownerRef, now) => options.askRoom?.readPersonPool === undefined ? { empty: false, funding: null }
        : options.askRoom.readPersonPool(ownerRef, now),
      textGoesPublic: (planKey) => nextTextGoesPublic(planKey),
      clock: () => new Date(),
      report: (line) => { console.error(JSON.stringify(line)); }
    };
    const pass = createStartResume(deps);
    api.decorate("startResumeTick", () => outsideRequestScope(pass));
  }
  const carryOnMarks = options.carryOn;
  if (carryOnMarks === undefined) {
    api.decorate("carryOnTick", async (): Promise<CarryOnTick> => Object.freeze({ begun: 0, digs: 0, pressed: 0, waiting: 0 }));
  } else {
    const carryOnPorts: CarryOnPorts = {
      marks: carryOnMarks,
      readStoredAsk: async (runId) => options.application.readStoredAsk === undefined ? null : options.application.readStoredAsk(runId),
      readAnswer: (asker, runId) => options.application.readRunAnswer(runId, asker.session, Object.freeze({ ownerRef: asker.ownerRef, legacyAskerId: null })),
      // The plan decided for the person as a room read decides it; the reserve kept inside the day and week is a paid plan's own
      // (INSIDE_LIMITS); Free's sits on top of its credit, where no dig can take it.
      planOf: async (asker, stored) => {
        const decided = await decideRoomSettingsAndPlan({ plan_tier: stored.planTier ?? "free", composition_budget_tier: stored.compositionBudgetTier,
          depth_params: stored.depthParams as AskRequest["depth_params"] }, asker.ownerRef, options.askBilling);
        const plans = options.askBilling?.plans;
        const plan = plans === undefined || decided.planId === null || !plans.plans.some((each) => each.planId === decided.planId) ? null
          : planById(plans, decided.planId);
        const planReserveMicros = plan !== null && plan.reserveHeld === "INSIDE_LIMITS" ? plan.reserveMicros ?? 0 : 0;
        // A month already started keeps the reserve it started with when an upload raised it since (billing-core
        // plans-in-force.ts). The person's own month window carries that reserve, so a dig stops where a new question does.
        const billing = options.askBilling;
        const month = planReserveMicros === 0 || billing === undefined ? undefined
          : (await billing.coarseFit.personAllowance.read(asker.ownerRef, billing.clock())).find((window) => window.scope === "PERSON_MONTH");
        return Object.freeze({ free: decided.settings.plan_tier === "free", reserveInsideMicros: month?.keepsReserveMicros ?? planReserveMicros });
      },
      roomForDig: async (asker, ask) => {
        const room = options.carryOnRoom;
        if (room === undefined) return null;
        const question = await roomQuestionForDig(asker, ask);
        const preview = await room.precheck(question);
        return Object.freeze({ preview, digMicros: await room.digShareMicros(question) });
      },
      placeFree: async (asker) => options.carryOnRoom === undefined ? true : options.carryOnRoom.hasFreePlace(asker.ownerRef),
      // One memory for the API's whole life: the ticks of this process share it.
      passes: new Map(),
      askPreflight: async (asker) => {
        const refused = await askPreflight(Object.freeze({ session: asker.session,
          owner: Object.freeze({ ownerRef: asker.ownerRef, userId: asker.userId }), edgeCountry: null }));
        return refused === null ? Object.freeze({ allowed: true as const }) : Object.freeze({ allowed: false as const, code: String(refused.body.error) });
      },
      askAsOwner: (asker, ask) => askAsOwner(asker, ask, { principal: { carryOn: carryOnDigOf(ask) } }),
      // Private: 0133's closings, every one the person pressed (a FAILED or reopened one included: the person pressed first, so the
      // carry-on never starts a second version), and 0136's waiting count; public: the person's own reports of this debate
      // (ownClosingsCount), waiting 0 (its own press answers ONGOING).
      readReport: async (asker, runId) => {
        const reports = options.investigationReports;
        const publicationRef = await publicRootOf(runId);
        if (reports === undefined) return Object.freeze({ public: publicationRef !== null, closings: 0, waiting: 0 });
        if (publicationRef !== null) {
          const own = await ownClosingsOf({ ownerRef: asker.ownerRef, runId, publicationRef }, { reports: reports.reports, ownClosings: options.ownClosings });
          return Object.freeze({ public: true, closings: own === null ? 0 : ownClosingsCount(own), waiting: 0 });
        }
        const read = await reports.reports.read(asker.ownerRef, runId);
        return Object.freeze({ public: false, closings: read?.investigation.closings.length ?? 0, waiting: Math.max(0, Math.trunc(read?.waiting ?? 0)) });
      },
      writeReportAsOwner: (asker, runId) => writeReportAsOwner(asker, runId),
      log: (line) => { console.error(line); }
    };
    api.decorate("carryOnTick", () => carryOnTick(carryOnPorts, new Date()));
  }
  return api;
}

export interface Dispatcher {
  dispatch(input: { readonly runId: string; readonly workItemId: string }): Promise<void>;
}

/**
 * Side-by-side spec §2, §4 (plan C task C4) — A SEND THE RUN'S RELEASE NO LONGER SERVES. The routed dispatcher has
 * already closed the run's never-claimed first job FAILED (`RUN_SETUP_FAILED:RELEASE_NOT_SERVED`) and written its waiver
 * when `closed`; `closed` is false when a runner claimed the job meanwhile (that debate is under way) or it was settled.
 * Every send site handles it: the asker reads QUEUED (the debate page says it did not start), the waker counts it
 * failed, the stalled-start re-send logs it, and none records a DISPATCH failure over it.
 */
export class ReleaseNotServedError extends TypedDomainError {
  constructor(readonly runId: string, readonly releaseKey: string, readonly closed: boolean) {
    super("RELEASE_NOT_SERVED", "The run's release no longer serves it");
  }
}

/** A run's own release (`core.run.release_key`), that release's state (null: never recorded, or `legacy`), and whether any release is current. */
export interface RunReleaseLookup {
  lookup(runId: string): Promise<Readonly<{ releaseKey: string; state: ReleaseState | null; anyCurrent: boolean }> | null>;
}

/**
 * The lookup over 0123 (A-x2: the API's runtime login reads `core.run.release_key` and executes both definer readers),
 * one statement per send on the runtime pool; null when there is no such run. Results are frozen.
 */
export class PostgresRunReleaseLookup implements RunReleaseLookup {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async lookup(runId: string): Promise<Readonly<{ releaseKey: string; state: ReleaseState | null; anyCurrent: boolean }> | null> {
    const result = await this.pool.query<{
      release_key: string; state: string | null; front_pair_stopped: boolean | null; retire_requested: boolean | null;
      still_draining: boolean | null; any_current: boolean;
    }>(
      `SELECT identity.run_release_now(run.run_id) AS release_key, state.state, state.front_pair_stopped, state.retire_requested, state.still_draining,
              EXISTS (SELECT 1 FROM core.read_current_release()) AS any_current
       FROM core.run AS run
       LEFT JOIN LATERAL core.read_release_state(identity.run_release_now(run.run_id)) AS state ON true
       WHERE run.run_id = $1`,
      [runId]
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    if (row.state !== null && !RELEASE_LIFECYCLE_STATES.has(row.state)) throw new TypeError("RELEASE_STATE_ROW_INVALID");
    return Object.freeze({
      releaseKey: row.release_key,
      state: row.state === null ? null : Object.freeze({
        state: row.state as ReleaseLifecycleState,
        frontPairStopped: row.front_pair_stopped === true,
        retireRequested: row.retire_requested === true,
        stillDraining: row.still_draining === true
      }),
      anyCurrent: row.any_current === true
    });
  }
}

/**
 * Side-by-side spec §4: a release serves its runs while it is CURRENT, and while it DRAINS until root asks it to retire
 * (its runner still claims and finishes its own debates). A draining release staged again for a rollback reads STAGED
 * yet still drains (final review A4: `stillDraining`), so it keeps serving its drained debates until a retire request,
 * as it did while DRAINING; a STAGED release that never drained serves nothing. With no release recorded anywhere a
 * local deployment is today's single-release world, and every run is served; a hosted one fails closed (plan C's area
 * constraint).
 */
export function releaseServes(input: Readonly<{ state: ReleaseState | null; anyCurrent: boolean; hosted: boolean }>): boolean {
  if (input.state?.state === "CURRENT") return true;
  if (input.state?.state === "DRAINING" && !input.state.retireRequested) return true;
  if (input.state?.state === "STAGED" && input.state.stillDraining && !input.state.retireRequested) return true;
  return !input.anyCurrent && !input.hosted;
}

/** Spec §4: one journal line per release key per half hour at most, so a burst of refused sends is one line. */
const RELEASE_NOT_SERVED_ALERT_WINDOW_MS = 1_800_000;

/**
 * Side-by-side spec §4 (plan C task C4) — A REFUSED SEND IS JOURNALED. The API emails nobody about releases: it prints
 * `DEBATEAI_RELEASE_NOT_SERVED {"releaseKey":…,"state":…|null}` on stderr, at most once per release key per `windowMs` in
 * this process. That journal line is all there is: no deploy watcher mails it (final fix wave X5), so the owner sees it
 * in the API's journal (deploy/vps/README.md lists it with the waker's api.wait.release_not_served row). Content-free: a
 * key we mint and a lifecycle word.
 */
export function createReleaseNotServedAlert(options: Readonly<{
  clock?: () => number; windowMs?: number; write?: (line: string) => void;
}> = {}): Readonly<{ note(releaseKey: string, state: ReleaseLifecycleState | null): void }> {
  const clock = options.clock ?? Date.now;
  const windowMs = options.windowMs ?? RELEASE_NOT_SERVED_ALERT_WINDOW_MS;
  const write = options.write ?? ((line: string) => { process.stderr.write(`${line}\n`); });
  const lastAt = new Map<string, number>();
  return Object.freeze({
    note(releaseKey: string, state: ReleaseLifecycleState | null): void {
      const now = clock();
      const last = lastAt.get(releaseKey);
      if (last !== undefined && now - last < windowMs) return;
      lastAt.set(releaseKey, now);
      write(`DEBATEAI_RELEASE_NOT_SERVED ${JSON.stringify({ releaseKey, state })}`);
    }
  });
}

/** The failure reason a refused send closes the run's first job with (plain failure sentences read it NOT_STARTED). */
const RELEASE_NOT_SERVED_SETUP_FAILURE = "RUN_SETUP_FAILED:RELEASE_NOT_SERVED" satisfies `RUN_SETUP_FAILED:${RunSetupCode}`;

/** A setup failure whose job `recordSetupFailure` closed: the run, the closed job and the reason written. */
export type SetupFailureRow = Readonly<{ runId: string; workItemId: string; reason: string }>;

/**
 * 0254 — A SETUP FAILURE'S ROW. Inside a request `recordSetupFailure` runs on the API's request login, which may not run
 * core.record_run_failure (no request may add a failure row to any run), so the row is written once the FAILED write has committed,
 * on the API's system login (X42), as the runner's team gate writes its own. A row refused or failed there leaves the FAILED as it is
 * and writes one journal line: the database's code and the ids, never content.
 */
export async function recordSetupFailureRow(pool: Pool, failure: SetupFailureRow): Promise<void> {
  await recordReasonFailure(crossAccountPool(pool, "X42"), failure.runId, failure.workItemId, failure.reason, (sqlstate) => {
    console.error(JSON.stringify(Object.freeze({
      event: "api.run.setup_failure_row_unwritten", runId: failure.runId, workItemId: failure.workItemId, reason: failure.reason, sqlstate
    })));
  });
}

/**
 * Side-by-side spec §2, §3, §4 (plan C task C4) — EVERY SEND IS ROUTED BY THE RUN'S OWN RELEASE. Two releases live at
 * once never share a Hatchet task, so each send reads the run's `release_key` and that release's state and sends to
 * `releaseTaskName(base, release_key)` (`legacy` keeps the bare base name) while that release serves the run
 * (`releaseServes`). Otherwise nothing is sent (O1: a debate is never touched by another release's code), and the send
 * is refused loudly and harmlessly: the never-claimed first job is closed FAILED as RUN_SETUP_FAILED:RELEASE_NOT_SERVED
 * (`recordSetupFailure` closes a READY job only, and is not fenced by release, so the API's legacy-fenced repository
 * closes another release's job without widening any claim fence), the run's waiver is written when that closed it
 * (spec §9: never the person's quota), and its failure row (`failureRow`, 0254), one content-free journal line, the owner
 * alert, and ReleaseNotServedError. A run
 * that does not exist is RUN_NOT_FOUND, and nothing is sent or closed. This is the API's only sender (the unrouted
 * dispatcher it replaces is deleted), so no path bypasses the routing.
 */
export class ReleaseRoutedDispatcher implements Dispatcher {
  readonly #client: Pick<Hatchet, "runNoWait">;
  readonly #workflowName: string;
  readonly #hosted: boolean;
  readonly #lookup: RunReleaseLookup;
  readonly #work: Pick<WorkItemRepository, "recordSetupFailure">;
  readonly #failureRow: (failure: SetupFailureRow) => Promise<void>;
  readonly #waive: (runId: string) => Promise<void>;
  readonly #alert: ReturnType<typeof createReleaseNotServedAlert>;

  constructor(options: Readonly<{
    client: Pick<Hatchet, "runNoWait">; workflowName: string; hosted: boolean;
    lookup: RunReleaseLookup; work: Pick<WorkItemRepository, "recordSetupFailure">;
    /** 0254: the closed job's failure row, after the close committed (main.ts: `recordSetupFailureRow` on the request pool). */
    failureRow: (failure: SetupFailureRow) => Promise<void>;
    waive: (runId: string) => Promise<void>; alert: ReturnType<typeof createReleaseNotServedAlert>;
  }>) {
    if (options.workflowName.trim().length === 0) throw new TypeError("Hatchet workflow name must be a register value");
    this.#client = options.client;
    this.#workflowName = options.workflowName;
    this.#hosted = options.hosted;
    this.#lookup = options.lookup;
    this.#work = options.work;
    this.#failureRow = options.failureRow;
    this.#waive = options.waive;
    this.#alert = options.alert;
  }

  async dispatch(input: { readonly runId: string; readonly workItemId: string }): Promise<void> {
    const release = await this.#lookup.lookup(input.runId);
    if (release === null) throw new TypedDomainError("RUN_NOT_FOUND", "The run to send does not exist");
    if (releaseServes({ state: release.state, anyCurrent: release.anyCurrent, hosted: this.#hosted })) {
      await this.#client.runNoWait(releaseTaskName(this.#workflowName, release.releaseKey), {
        runId: input.runId,
        workItemId: input.workItemId
      }, {
        additionalMetadata: {
          v3RunId: input.runId,
          v3WorkItemId: input.workItemId,
          sourceOfRecord: "core.work_item"
        }
      });
      return;
    }
    const closedJob = await this.#work.recordSetupFailure({
      runId: input.runId, ...firstRunJob(input.runId), reason: RELEASE_NOT_SERVED_SETUP_FAILURE
    });
    const closed = closedJob !== null;
    if (closedJob !== null) {
      // C4 ruling: the job is closed and never claimed, so it holds no spend and a missing waiver costs the person
      // nothing; a failed waiver write must not escape untyped. One content-free line lets the owner see it, the
      // alert and the typed refusal below still follow.
      try {
        await this.#waive(input.runId);
      } catch (error) {
        const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
        console.error(JSON.stringify(Object.freeze({
          event: "api.dispatch.release_not_served_waiver_failed", runId: input.runId, releaseKey: release.releaseKey,
          sqlstate: typeof code === "string" ? code : null
        })));
      }
      // 0254: the closed job's failure row, after the close committed; it never throws.
      await this.#failureRow({ runId: input.runId, workItemId: closedJob, reason: RELEASE_NOT_SERVED_SETUP_FAILURE });
    }
    const state = release.state?.state ?? null;
    console.error(JSON.stringify(Object.freeze({
      event: "api.dispatch.release_not_served", runId: input.runId, releaseKey: release.releaseKey, state, closed
    })));
    this.#alert.note(release.releaseKey, state);
    throw new ReleaseNotServedError(input.runId, release.releaseKey, closed);
  }
}

export interface RunCreationSettings {
  readonly previewProviderTestConfig?: PreviewProviderTestConfig;
  /**
   * Contract A §5: the preview's start-of-debate estimate asks the gate what is left today.
   * Read only with `previewProviderTestConfig`; absent there, every preview ask is refused
   * (fail closed). Off the preview it is never asked.
   */
  readonly previewBudgetGate?: PreviewBudgetGateSettings;
  /** Step 1: the preview's team; `submit` refuses everyone else (the route refuses them first). */
  readonly previewTeamUserIds?: readonly string[];
  /** PREVIEW_ASKS_OPEN_TO set: any signed-in account may ask, and the waker and the re-send start any account's runs. */
  readonly previewAsksOpen?: true;
  readonly strangerSampleRate: number;
  readonly registerVersion: number;
  /**
   * Side-by-side spec §1 (INTERFACE "core.run.release_key"): the release this API is (its checked RELEASE_KEY). Every
   * run it admits — the direct path, a room START and a room WAIT — is stamped with it, so a debate is never served by
   * another release's runner (ruling O1). Checked at construction: `legacy` or a malformed key refuses
   * RELEASE_KEY_INVALID, and a key whose number is not `registerVersion` RELEASE_KEY_REGISTER_MISMATCH, before anything
   * is admitted.
   */
  readonly releaseKey: string;
  readonly batteryVersion: string;
  readonly settlementWatchHandle: string;
  readonly memoryPullPolicy?: MemoryQuestionRegistration["pullPolicy"];
  /**
   * V-28(2) — THE DAILY MONEY ENVELOPE, asked of a NEW run and nowhere else.
   *
   * Absent means no daily bound, which is local mode's behaviour byte-for-byte:
   * the relays and loopback model servers spend nothing this could bound. The
   * hosted composition supplies `CostEnvelopeGuard.assertDailyEnvelopeAdmitsNew-
   * Run`, which refuses `DAILY_COST_ENVELOPE_REACHED` once the application's UTC
   * day has reached the sealed ceiling. Runs already under way never consult it
   * and finish.
   */
  readonly assertDailyCostEnvelope?: () => Promise<void>;
  /**
   * Budget spec 2026-09-28 §2.4–§2.7 with the paid-plans spec §2.4 (B6) — THE ROOM.
   *
   * Absent means today's behaviour exactly: local mode, or a hosted register whose
   * costEnvelopePolicy carries no band, keeps `assertDailyCostEnvelope` and its
   * 429. Present (hosted, band published), the ask is decided by the room instead:
   * START with a hold, WAIT in line, or ASK_ALREADY_WAITING. main.ts supplies one
   * or the other, never both.
   */
  readonly room?: AskRoomPort;
  /**
   * Paid plans (spec 2026-09-29 §2.3.4, §2.6 item 7): present ONLY in hosted
   * mode with billing on. It makes the server decide the ask's plan tier, Free's
   * fixed gauges and the interim cheaper roster, and refuses a request with no
   * signed-in owner (ASK_SIGN_IN_REQUIRED). Absent means today's ask exactly.
   */
  readonly billing?: AskBilling;
  /** Budget spec §2.7 (B7b): the line the waker drains. main.ts supplies the room itself. */
  readonly waitingLine?: AskWaitingLinePort;
  /**
   * Migration 0294: a debate or dig whose AIs cannot be reached at Start waits for them in the line, and the waker finds out when they can,
   * asking no AI (./waiting-for-ais.ts). Read with the room and the preview's gates only. Absent: such an ask is refused, as before.
   */
  readonly waitingAis?: WaitingAisPort;
  /**
   * `busyModelIds` (preview only, spec 2026-10-11 busy model §3/§3a): the models whose probe this round
   * was a gate-proven unbilled refusal, none of them in the panel (`createProviderDiscoveryResolver`'s
   * preview round, which never resends at ask time).
   * `absentFailureCodes` (preview only): for each model the round asked for that is not in the panel, the failure code
   * its health check recorded this round, by model id; read only for the operator's line when such a model sits out.
   * `probeModelIds`: the models this ask may seat. The preview round probes only their targets; absent means every
   * declared target (`DiscoverProviderPanel`).
   */
  readonly resolveDiscoveredPanel: (probeModelIds?: readonly string[]) => Promise<readonly DiscoveredPanelMember[]
    & Readonly<{ busyModelIds?: readonly string[]; absentFailureCodes?: Readonly<Record<string, string>> }>>;
  readonly resolveEnvelopeBasis: (input: {
    readonly depthParams: Readonly<Record<string, unknown>>;
    readonly riskTier: RiskTier;
    readonly panelSize: number;
    /**
     * A14/A20 (pre-flight ruling F17): 1 only when the run's pinned role
     * assignment gives a seat a runner-up (DR-184-v5), else 0 (DR-184-v4, the
     * number V ruled on 2026-09-05 to seal without padding). Admission decides
     * it; the composition passes it to `computeStructuralCeilingBasis`.
     */
    readonly backupSequencesProvisioned: 0 | 1;
    /** Debate shape (spec 2026-10-12 §3.6): the sizes this panel runs (`resolveDebateShape`), or null for today's shape. */
    readonly shape: DebateShapeCeilingInput | null;
    /**
     * V4 start step, Task 34: a path debate's sizes (`askShapesForPanel`: shape receipt v2), never with `shape`; null or
     * absent for every other debate (today's receipt, byte for byte).
     */
    readonly shapeV2?: DebateShapeV2Input | null;
    /** Length guidance (spec 2026-10-15 §3.1): the debate's numbers (`lengthGuidanceForAsk`), or null without the row. */
    readonly length: LengthGuidance | null;
    /** W2-2 (R22): the web part (`webSitesForAsk`), or null where the debate cannot search. */
    readonly web: WebSites | null;
    /** Engine redesign (INTERFACE §1.4): engine 2's settings for this panel (`engineForAsk`; an ask without the row is refused). */
    readonly engine: EngineSettings;
    /**
     * A path debate admitted on one company's AIs, after the person was told so (`one_company_notice`): passed on to
     * `computeStructuralCeilingBasis`, whose receipt then carries the `one_company` member. Absent for every other debate.
     */
    readonly oneCompany?: true;
  }) => Promise<Readonly<Record<string, unknown>>>;
  readonly resolveRisk: (askerRiskTier: RiskTier, tierSource: AskRequest["tier_source"], provenanceRef: string) => {
    readonly effectiveRiskTier: RiskTier;
    readonly tierSource: TierSource;
    readonly tierProvenanceRef: string;
  };
  /**
   * A20 — THE PER-ROLE MODEL PICKER (spec 2026-09-26 §2.4), asked only when the
   * scorecard it carries is VALID. Absent, or present with an ABSENT or REFUSED
   * scorecard, admission is today's plan-roster filter byte for byte and no role
   * assignment is pinned.
   */
  readonly modelPicker?: AskModelPickerSettings;
  /**
   * Role rotation (spec 2026-10-11): present only when the register's answerRoleRotationPolicy row is ON.
   * Asked only for a debate with two or more makers and no scorecard assignment (a VALID scorecard
   * admits through `admitWithScorecard`, which never reads it). Absent: today's fixed roles, byte for byte.
   */
  readonly roleRotation?: Readonly<{ readCounts: () => Promise<RoleRotationCounts> }>;
  /**
   * Debate shape (spec 2026-10-12 §3.1): present only when the register's optional debateShapePolicy row is in force.
   * Absent: every ask's depth_params is today's `{ depth }` and every basis today's, byte for byte.
   */
  readonly debateShapePolicy?: DebateShapePolicy;
  /**
   * Length guidance (spec 2026-10-15 §3.1): present only when the register's optional lengthGuidancePolicy row is there.
   * Absent: no receipt carries `length`, and the answer-length choice is kept only with the shape row, as today.
   */
  readonly lengthGuidancePolicy?: LengthGuidancePolicy;
  /**
   * Engine redesign (spec 2026-10-15 §3.2): the register's engineVersionPolicy row in force. Every version this API admits on
   * has it (its loader refuses one without it, ENGINE_ROW_REQUIRED); a composition that leaves it out has every ask refused
   * with that code (`engineForAsk`).
   */
  readonly engineVersionPolicy?: EngineVersionPolicy;
  /** Question language (spec 2026-10-13): read only with `debateShapePolicy`; the first step of submit. */
  readonly questionLanguage?: QuestionLanguagePort;
  /**
   * Side-by-side spec §13 (S9 composes it in main.ts and the practice; S10 reads it per ask): the active settings version
   * (the activation pointer, or the site version while it is empty) and that version's admission members
   * (./admission-settings.ts). Present, every ask reads the pointer ONCE, first, and is admitted and stamped on that
   * version's members over the process members here (`askSettingsOf`); the version members spread beside it are only
   * the site version's defaults. Absent (test compositions, acceptance): every ask is admitted on the members here.
   */
  readonly admissionSettings?: Readonly<{
    activeSettingsVersion(): Promise<number>;
    admissionSettingsFor(version: number): Promise<AdmissionRunMembers>;
  }>;
  /**
   * Ruling R77 (final fix wave F2b): the once-a-minute alarm an ask says when the active version is not passed by this
   * release or cannot be loaded by this API (./admission-alarm.ts). Absent: the process's own (`activeVersionAlarm`);
   * tests hand their own. A process member, never a version's.
   */
  readonly activeVersionAlarm?: ActiveVersionAlarm;
  /**
   * V4 start step, Task 35 (spec 2026-11-03 §4.2): the chosen paths' store (0159), where a debate admitted with shape
   * receipt v2 seals the paths the person chose before its first job (RUN_SETUP_FAILED:START_PATHS). Absent: such a debate
   * is refused at that step (START_PATHS_STORE_UNAVAILABLE). A process member, never a version's.
   */
  readonly startPaths?: StartPathsStore;
  /**
   * V4 start step, Task 35: where a v2 debate's purpose lines are kept at that same step (a dig with none of its own keeps
   * its first debate's); a failure is logged and the debate goes on. Absent: none are kept there. A process member.
   */
  readonly purposeLines?: PurposeLinesPort;
}

/**
 * Side-by-side spec §13 (Task S10): every member a settings version decides (`AdmissionRunMembers`), named once. The
 * record's type makes the compiler refuse a member missing here or one the version does not decide.
 */
const ADMISSION_RUN_MEMBER_KEYS: readonly (keyof AdmissionRunMembers)[] = Object.freeze(Object.keys({
  registerVersion: true, previewProviderTestConfig: true, previewBudgetGate: true, assertDailyCostEnvelope: true,
  resolveEnvelopeBasis: true, resolveRisk: true, modelPicker: true, roleRotation: true, debateShapePolicy: true,
  lengthGuidancePolicy: true, engineVersionPolicy: true, questionLanguage: true
} satisfies Record<keyof AdmissionRunMembers, true>) as (keyof AdmissionRunMembers)[]);

/**
 * Side-by-side spec §13 (Task S10) — ONE VERSION'S SETTINGS FOR AN ASK: the process members (the release, the pools'
 * ports, the room, billing, the team) with EVERY version member replaced by `members`'. A member the version does not
 * have is absent, never the site version's (the site's shape row must not shape an ask admitted on a version without
 * one). Frozen; `registerVersion` is the version's, so the run and its memory question are stamped with it.
 */
function settingsOfVersion(process: RunCreationSettings, members: AdmissionRunMembers): RunCreationSettings {
  const base: Record<string, unknown> = { ...process };
  for (const key of ADMISSION_RUN_MEMBER_KEYS) delete base[key];
  return Object.freeze({ ...(base as Omit<RunCreationSettings, keyof AdmissionRunMembers>), ...members });
}

/** The one content-free line of a version this API cannot admit on (Task S10): the version and the loader's code. */
const ADMISSION_SETTINGS_UNSUPPORTED = "ADMISSION_SETTINGS_UNSUPPORTED";

/** The one content-free line of a direct-path ask on a version this release has not passed (Task S11, ruling R47). */
const ADMISSION_SETTINGS_NOT_PASSED = "ADMISSION_SETTINGS_NOT_PASSED";

/**
 * How long the "please try again in a minute" answer of a direct-path ask on a version this API cannot load or has not
 * passed asks the caller to wait.
 */
const ADMISSION_SETTINGS_RETRY_MS = 60000;

/**
 * Side-by-side spec §13 (S10, S11): the settings one ask is admitted on. `settingsUnavailable` (ruling R47): the active
 * version could not be loaded by this API, so `settings` are the application's own (the site version's) and the ask may
 * not start: with a room it waits (SWITCHING), without one it is refused plainly (`settingsUnavailableRefusal`).
 */
type AskSettings = Readonly<{ settings: RunCreationSettings; settingsUnavailable: boolean }>;

/** Side-by-side spec §13 (S10): each application's settings per version, by its process settings (built once a version). */
const VERSION_SETTINGS = new WeakMap<RunCreationSettings, Map<number, RunCreationSettings>>();

/**
 * Side-by-side spec §13 (settings changes without an upload), API points 1-3 — THE SETTINGS ONE ASK IS ADMITTED ON.
 * Plain words: the owners can switch the settings version new debates use without an upload; each ask asks which
 * version is active ONCE, before anything is decided, and everything frozen at its admission (the receipt, the seats,
 * the risk tier, the memory question, the estimate) comes from that one version, so a switch while it is admitted
 * changes nothing of it. The version's members (`admissionSettingsFor`, loaded once and kept: ./admission-settings.ts)
 * replace every version member of the application's settings (`settingsOfVersion`); the result is kept per version
 * (sealed versions never change). Without `admissionSettings` (test compositions, acceptance) every ask is admitted on
 * the application's settings. A version the cache refuses with a settings code never reaches an ask in practice
 * (activation needs a PASS that ran the same loader): `unsupportedAdmissionVersion` says so once and the answer is
 * `settingsUnavailable` (Task S11, ruling R47: the room's SWITCHING wait, else the plain refusal). A database failure is
 * not a settings refusal: it propagates. A module function over the settings alone (not a private member), so submit's
 * pre-admission refusals stay callable on a bare `{ settings }` (preview-team-only-asks, preview-budget-estimate).
 */
async function askSettingsOf(process: RunCreationSettings): Promise<AskSettings> {
  const source = process.admissionSettings;
  if (source === undefined) return Object.freeze({ settings: process, settingsUnavailable: false });
  const version = await source.activeSettingsVersion();
  let versions = VERSION_SETTINGS.get(process);
  const kept = versions?.get(version);
  if (kept !== undefined) return Object.freeze({ settings: kept, settingsUnavailable: false });
  let members: AdmissionRunMembers;
  try {
    members = await source.admissionSettingsFor(version);
  } catch (error) {
    const code = settingsRefusalCode(error);
    if (code === null) throw error;
    unsupportedAdmissionVersion(version, code, process.activeVersionAlarm ?? activeVersionAlarm);
    return Object.freeze({ settings: process, settingsUnavailable: true });
  }
  if (members.registerVersion !== version) throw new TypeError("ADMISSION_SETTINGS_VERSION_MISMATCH");
  const settings = settingsOfVersion(process, members);
  if (versions === undefined) {
    versions = new Map();
    VERSION_SETTINGS.set(process, versions);
  }
  versions.set(version, settings);
  return Object.freeze({ settings, settingsUnavailable: false });
}

/**
 * Side-by-side spec §13 (S10) — AN ACTIVE VERSION THIS API CANNOT ADMIT ON: one content-free line
 * (ADMISSION_SETTINGS_UNSUPPORTED: the version and the loader's code, its owner-typed detail withheld unless plainly not a
 * secret: final fix wave S14, `journalSettingsCode`), and ruling R77's once-a-minute alarm (UNSUPPORTED). What the ask
 * then comes to is the caller's (Task S11, ruling R47): with a room it waits in line (SWITCHING), without one the plain
 * refusal below.
 */
function unsupportedAdmissionVersion(version: number, code: string, alarm: ActiveVersionAlarm): void {
  console.error(JSON.stringify({ kind: "DEBATEAI_ADMISSION_SETTINGS", code: ADMISSION_SETTINGS_UNSUPPORTED, version, cause: journalSettingsCode(code) }));
  alarm(version, "UNSUPPORTED");
}

/**
 * Side-by-side spec §13 "The API re-checks at admission" (Task S11, ruling R47) — THE DIRECT PATH'S ANSWER (no room, so
 * no waiting line: final fix wave P7) to an ask on a version this API cannot load or this release has not passed: the
 * ask is not started, nothing is written or charged, and the person reads the plain "cannot be reached right now,
 * please try again in a minute" refusal with its retry instant.
 */
function settingsUnavailableRefusal(): never {
  return markAskRefusal(new PreviewGateUnavailableRefusal(new Date(Date.now() + ADMISSION_SETTINGS_RETRY_MS)));
}

/**
 * Side-by-side spec §13 (Task S12) — DID THE SETTINGS CHANGE UNDER THE PAGE? Plain words: the /new page offered the
 * person's choices as the version its room read named (`settings_version`); if the owners switched the active version
 * since, and the new one no longer offers one of those choices, the person is asked to choose again rather than given a
 * debate silently different from what they picked. True only when the ask names a version other than the one it is
 * admitted on (`settings.registerVersion`) AND either it carries a model strength while that version scores no models,
 * or that version's shape and length rows, under the person's plan key, drop or change a member of the depth settings
 * the plan left them (`keepsEveryStoredChoice`, the re-admission rule: a member the normaliser adds is a new default,
 * kept). The plan key is the one the room read and submit use: with billing on, the person's plan
 * (`decideRoomSettingsAndPlan`, a read; nothing is written or charged), so a plan's own normalisation is never mistaken for
 * the version's. An ask naming no version (an older page) or the active one is today's ask: false, nothing read.
 */
async function askSettingsChangedUnderPage(
  ask: AskRequest, settings: RunCreationSettings, principal: AskPrincipal
): Promise<boolean> {
  if (ask.settings_version === undefined || ask.settings_version === settings.registerVersion) return false;
  if (ask.model_strength !== undefined && settings.modelPicker?.scorecard.state !== "VALID") return true;
  const decided = await decideRoomSettingsAndPlan({
    plan_tier: ask.plan_tier, composition_budget_tier: ask.composition_budget_tier, depth_params: ask.depth_params
  }, principal.kind === "server" ? principal.ownerRef : null, settings.billing);
  // An unknown tier (a direct caller) is keyed as Free, as submit keys it until today's typed check refuses it.
  const plan: DebateShapePlanKey = Object.hasOwn(PLAN_TIER_ROSTERS, decided.settings.plan_tier as string)
    ? debateShapePlanKeyOf(decided.planId, decided.settings.plan_tier) : "free";
  const normalised = normaliseAskForDebateShape(decided.settings, settings.debateShapePolicy ?? null, plan,
    settings.lengthGuidancePolicy ?? null);
  return !keepsEveryStoredChoice(decided.settings.depth_params, normalised.depth_params);
}

/** One planned admission: the run's basis, panel and (with a VALID scorecard) its assignment. */
export type PlannedAskAdmission = {
  readonly risk: ReturnType<RunCreationSettings["resolveRisk"]>;
  readonly envelopeBasis: Readonly<Record<string, unknown>>;
  readonly discoveredPanel: readonly DiscoveredPanelMember[];
  readonly criticUnavailableCap: ReturnType<typeof applyCriticUnavailableCap>;
  /** A20: present only when a VALID scorecard drove admission. */
  readonly modelAssignment?: AdmittedModelAssignment;
  /** Role rotation (spec 2026-10-11): the four roles picked for this debate, pinned by submit before the work is queued. */
  readonly roleRotation?: RotatedRoles;
  /** S2: the figure the run's hold opens with when the picker planned it (hosted); B6 uses its estimator otherwise. */
  readonly pickedHoldMicros?: number;
  /** S2 / A5: nothing fitted the person's room at any strength; the debate starts on the cheapest choice the site allows (logged when it does). */
  readonly personRoomTight?: boolean;
};

export type AskAdmission = PlannedAskAdmission & {
  /**
   * S2: only for a WAIT preview with a person measured — the same ask planned as if
   * it started NOW (the preview's own instant). `#submitWithRoom` pins it when the
   * LOCKED decision starts the debate after all.
   */
  readonly ifStartsNow?: PlannedAskAdmission;
};

export function preserveSubmittedTierSource<T extends { readonly tierSource: TierSource }>(
  resolved: T,
  submittedTierSource: AskRequest["tier_source"]
): Omit<T, "tierSource"> & { readonly tierSource: TierSource } {
  return {
    ...resolved,
    tierSource: resolved.tierSource === "DEPLOYMENT_POLICY"
      ? "DEPLOYMENT_POLICY"
      : submittedTierSource
  };
}

/** Pre-flight ruling F17: 1 when any seat of the assignment has a runner-up — the only runs a backup can serve. */
function backupSequencesFor(assignment: RoleAssignment): 0 | 1 {
  return Object.values(assignment.roles).some((seats) => seats.some((seat) => seat.runnerUp !== null)) ? 1 : 0;
}

function makerAvailabilityFor(panel: readonly DiscoveredPanelMember[]) {
  const makers = Object.freeze([...new Set(panel.map((member) => member.maker))]);
  return Object.freeze({
    deploymentMakerCapability: makers.length > 0,
    runMakerReachability: makers.length >= 2,
    classification: makers.length >= 2 ? "CAPABLE" as const : "TRANSIENT_OUTAGE" as const,
    configuredMakers: makers,
    reachedMakers: makers,
    registerRef: panel.map((member) => member.probe_evidence_ref).join(",") || "provider_probe:empty"
  });
}

/**
 * Carry 15 m1 / carry 16 m3–m4. `askModelPickerSettings` refuses a HOSTED boot
 * with no usable per-run ceiling, but the settings are a plain interface: ones
 * built any other way would switch the picker's step-down and its
 * BUDGET_TOO_SMALL refusal off without a word. Admission refuses them as an
 * engine fault (a 500), through the same test the boot guard asks.
 */
function assertHostedPickerCeiling(picker: AskModelPickerSettings): void {
  if (picker.mode === "HOSTED" && !isUsablePerRunCeiling(picker.perRunCeilingMicros)) {
    throw new TypedDomainError(
      ASK_MODEL_ASSIGNMENT_INVALID,
      "Hosted admission needs a positive safe-integer per-run money ceiling"
    );
  }
}

/**
 * A20 — ADMISSION WITH A MODEL SCORECARD (spec 2026-09-26 §2.4–2.6).
 *
 * Replaces ONLY the roster filter. The day's money (asked first), the risk
 * resolution, the plan vocabulary and discovery ran before this, unchanged.
 * The debaters the picker seats become the run's pinned `discovered_panel`, in
 * seat order, so `agent_count`, the envelope's panel size and the runner's
 * legacy panel all keep meaning "the debaters". The whole assignment is pinned
 * beside the run by `submit` (core.run_role_assignment); core.run is never
 * updated. A picker refusal reaches the asker as a constant sentence.
 */
async function admitWithScorecard(input: Readonly<{
  settings: RunCreationSettings;
  ask: AskRequest;
  risk: ReturnType<RunCreationSettings["resolveRisk"]>;
  discoveredPanel: readonly DiscoveredPanelMember[];
  rosterModelIds: readonly string[];
  picker: AskModelPickerSettings;
  scorecard: Scorecard;
  /** S2: the person the room's preview measured; null for no person scope (local, billing off, legacy asker). */
  personRoom: PersonRoomInput | null;
  /** Debate shape (spec 2026-10-12 §3.1): the plan key the ask was normalised for. */
  shapePlan: DebateShapePlanKey;
}>): Promise<AskAdmission> {
  const { settings, ask, risk, discoveredPanel, picker } = input;
  // Carry 15 (A20.2 review m1): first, as an engine fault. `evaluateAskAdmission`
  // already asked it before discovery (carry 16 m3); this keeps the promise local.
  assertHostedPickerCeiling(picker);
  // Paid plans S4b (final review P3-I2; the owner's ruling of 3 October 2026): on a
  // site that sells plans a Free ask is seated, backed up and fallen back from the
  // Free roster only, and its ECONOMY pick reads Free's own caps (the picker's
  // `plansSold`). With no Free-roster model reachable it takes the path of a role
  // with no eligible model below; no premium-roster model ever takes a Free seat.
  // S4b fix round 1: its answer writer and answer checker never fall back, since a
  // FALLBACK answer seat is served by the register's sealed refs (F18), which no
  // roster bounds. With no scored Free-roster model for one of them the picker
  // leaves the role empty and refuses NO_REACHABLE_CANDIDATE, which the asker reads
  // as ASK_MODEL_CANDIDATE_UNAVAILABLE.
  // B8 already rewrote `ask.plan_tier` to the person's plan's tier with billing on.
  const plansSold = picker.mode === "HOSTED" && picker.plansSold === true;
  const freeRosterOnly = plansSold && ask.plan_tier === "free";
  const reachable = reachableInTodaysOrder(discoveredPanel, input.rosterModelIds, picker.targetFacts, freeRosterOnly);
  const plannedDebaters = debaterSeatCount(reachable, input.rosterModelIds.length);
  // Carry 10: zero reachable makers (an empty discovery, or — S4b — a Free ask on a
  // site that sells plans with no Free-roster model discovered) is refused HERE,
  // before the basis and before the picker, so neither ever sees the incoherent
  // demand "no debaters, but a writer and a checker". Makers are counted by
  // exact string, as the roster filter counts them.
  if (plannedDebaters === 0) {
    markAskRefusal(new TypedDomainError(
      ASK_MODEL_REFUSALS.NO_REACHABLE_CANDIDATE.code, ASK_MODEL_REFUSALS.NO_REACHABLE_CANDIDATE.message
    ));
  }
  const resolveBasis = async (
    panelSize: number,
    backupSequencesProvisioned: 0 | 1,
    makers: number
  ): Promise<Readonly<Record<string, unknown>>> => {
    try {
      // Debate shape (spec 2026-10-12 §3.6): on this path each debater is a distinct maker (debaterSeatCount).
      // V4 start step, Task 34: never a path debate here. A VALID scorecard keeps the start step off (`startStepWidthsFor`),
      // since receipt v2 pins backup 0 and this picker may seat a runner-up; so no start is read on this path.
      const { shape, shapeV2 } = askShapesForPanel(settings.debateShapePolicy, ask.depth_params, input.shapePlan, makers, null);
      // Length guidance (spec 2026-10-15 §3.1): the plan's numbers at the asked length, frozen on the receipt.
      const length = lengthGuidanceForAsk(settings.lengthGuidancePolicy, ask.depth_params, input.shapePlan);
      const engine = engineForAsk({ policy: settings.engineVersionPolicy, length, makers, mapOpening: shape !== null });
      return await settings.resolveEnvelopeBasis({
        depthParams: ask.depth_params,
        riskTier: risk.effectiveRiskTier,
        panelSize,
        backupSequencesProvisioned,
        shape,
        shapeV2,
        length,
        // Engine redesign (R1d; INTERFACE §1.4): engine 2's settings for this panel's makers, frozen on the receipt; without
        // the row in force the ask is refused (`engineForAsk`). The answer check is a site only when the map opens the debate.
        engine,
        web: webOfAsk(settings, ask, shape, shapeV2)
      });
    } catch (error) {
      return markAskRefusal(error);
    }
  };
  // The planned basis sizes the picker's expected calls only. Its call-site
  // counts do not depend on the backup provision, so it is asked without one.
  const plannedBasis = await resolveBasis(plannedDebaters, 0, plannedDebaters);
  // S2: a hosted plan cap is read by the plan's TIER. With billing on, B8 already
  // rewrote `ask.plan_tier` to the person's plan's tier (R-28).
  const hostedPlanTier = picker.mode === "HOSTED" ? ask.plan_tier : null;
  const money = hostedMoneyOf(picker);
  const pickerInput = Object.freeze({
    scorecard: input.scorecard,
    mode: picker.mode,
    strength: ask.model_strength ?? null,
    planTier: hostedPlanTier,
    reachable,
    seatDemand: seatDemandForDebaters(plannedDebaters),
    expectedCallsByRole: expectedCallsByRoleFromBasis(plannedBasis),
    perRunCeilingMicros: picker.perRunCeilingMicros,
    plansSold,
    prices: targetPricesOf(picker.targetFacts),
    // Final review I3: the gateway's window wall adds each call's sealed answer bound. Debate shape (spec
    // 2026-10-12 §3.3): a shaped run's answer writer and map steps use its receipt's longer bounds.
    answerTokenCeilingByRole: answerTokenCeilingsForBasis(picker.answerTokenCeilings, plannedBasis)
  });
  /** S2: the pick for the person's room at `at` (null: no person scope). */
  const pickAt = (at: Date | null): PersonRoomPick => pickWithinPersonRoom({
    picker: pickerInput,
    moneyPolicy: money?.moneyPolicy ?? null,
    runMaximumMicros: money?.runMaximumMicros ?? null,
    personRoomMicros: input.personRoom === null || at === null ? null : personRoomMicrosAt(input.personRoom.uses, at)
  });
  /** Everything the scorecard's admission did after its pick, for ONE plan. */
  const admitPicked = async (picked: PersonRoomPick): Promise<PlannedAskAdmission> => {
    if (picked.state === "REFUSED") {
      picker.log?.(`MODEL_PICKER refused reason=${picked.outcome.reason} detail=${picked.outcome.detail}`);
      const refusal = ASK_MODEL_REFUSALS[picked.outcome.reason];
      markAskRefusal(new TypedDomainError(refusal.code, refusal.message));
    }
    const outcome = picked.outcome;
    // Pre-flight fix F19: the assignment is pinned append-only, and the runner and
    // the answer index read it back through RoleAssignmentSchema. One the schema
    // refuses must never be pinned: it is an engine fault (a 500), not an ask refusal.
    const checked = RoleAssignmentSchema.safeParse(outcome.assignment);
    if (!checked.success) {
      throw new TypedDomainError(
        ASK_MODEL_ASSIGNMENT_INVALID,
        `The picker produced an assignment the pinned-assignment schema refuses: ${checked.error.issues[0]?.message ?? "invalid"}`
      );
    }
    // Carry 4 (pre-flight I8): migration 0090 CHECKs strength = assignment->>'strength',
    // but only at the pin, after startRun has created the run; a mismatch there
    // would leave a run with no work item. Admission runs before startRun, so the
    // same law is refused here, as the same engine fault.
    if (outcome.assignment.strength !== outcome.appliedStrength) {
      throw new TypedDomainError(
        ASK_MODEL_ASSIGNMENT_INVALID,
        `The picker applied ${outcome.appliedStrength} but built its assignment at ${outcome.assignment.strength}`
      );
    }
    const byProviderRef = new Map(discoveredPanel.map((member) => [member.provider_ref, member] as const));
    const discovered = (seated: Readonly<{ providerRef: string }>): DiscoveredPanelMember => {
      const member = byProviderRef.get(seated.providerRef);
      if (member === undefined) {
        throw new TypedDomainError(
          ASK_MODEL_ASSIGNMENT_INVALID,
          `The picker seated ${seated.providerRef}, which discovery did not return`
        );
      }
      return member;
    };
    // Carry 15 (A20.2 review m2): every seat of every role, mains and runner-ups
    // alike, sits on a route discovery returned, and the picker seats no more
    // debaters than the estimate counted. The real picker draws only from the
    // reachable targets and stops at the demand; these catch a picker defect, as
    // the same engine fault.
    for (const seats of Object.values(outcome.assignment.roles)) {
      for (const seat of seats) {
        discovered(seat.main);
        if (seat.runnerUp !== null) discovered(seat.runnerUp);
      }
    }
    if (outcome.assignment.roles.POSITION.length > plannedDebaters) {
      throw new TypedDomainError(
        ASK_MODEL_ASSIGNMENT_INVALID,
        `The picker seated ${String(outcome.assignment.roles.POSITION.length)} debaters where ${String(plannedDebaters)} were planned`
      );
    }
    const debaters = outcome.assignment.roles.POSITION.map((seat) => discovered(seat.main));
    // One debater (one company reachable, or the scorecard scores only one company's models to debate) would end as that one AI's
    // answer. The start step never runs beside a scorecard, so there is no one-company notice to show: refused as on the roster path
    // without a start step, as the plan's AIs that are not available right now.
    if (debaters.length === 1) {
      markAskRefusal(new TypedDomainError(
        "ASK_PLAN_TIER_MODEL_UNAVAILABLE",
        `The ${ask.plan_tier} plan needs AIs of two companies or more, and they are not available right now`
      ));
    }
    const makerAvailability = makerAvailabilityFor(debaters);
    try {
      assertMakerAdmission(risk.effectiveRiskTier, makerAvailability);
    } catch (error) {
      markAskRefusal(error);
    }
    // Pre-flight ruling F17: a backup sequence is provisioned only when some seat
    // has a runner-up; any other run keeps DR-184-v4 exactly (no padding, V's
    // 2026-09-05 ruling). The receipt names the formula it was minted with.
    const backupSequencesProvisioned = backupSequencesFor(outcome.assignment);
    // The seated debaters' own makers size the receipt: the comparing judges (min(judges.count, makers)) and the shape, so the
    // basis is always minted again for them.
    const envelopeBasis = await resolveBasis(debaters.length, backupSequencesProvisioned, new Set(debaters.map((seat) => seat.maker)).size);
    // Carry 15 (A20.2 review m3): a required input field does not force a
    // composition to read it. One that drops the provision would mint DR-184-v4
    // for a run whose runner-ups need v5's backup allowance, and that run could
    // exhaust its ceiling part-way. The receipt names its formula, so it is checked.
    // Debate shape: a shape receipt says so itself (`shape.backup_sequences`), so the check reads the receipt, not a name.
    if (backupSequencesProvisioned === 1 && !structuralBasisProvisionsBackup(envelopeBasis)) {
      throw new TypedDomainError(
        ASK_MODEL_ASSIGNMENT_INVALID,
        "The attempt ceiling was minted without the backup sequence a runner-up needs"
      );
    }
    // Carry 16 (A20.3 review m2): "assigned" means ADMITTED. It is written only
    // now, after every check above has passed, so an engine fault (m2, m3) or a
    // maker refusal never reads in the operator's log as an assignment.
    for (const note of outcome.notes) picker.log?.(`MODEL_PICKER note ${note}`);
    picker.log?.(`MODEL_PICKER assigned strength=${outcome.appliedStrength} stepped_down=${String(outcome.steppedDown)}`
      + ` estimate_money_micros=${String(outcome.estimate.moneyMicros)} estimate_seconds=${String(outcome.estimate.seconds)}`);
    return Object.freeze({
      risk,
      envelopeBasis,
      discoveredPanel: Object.freeze(debaters),
      criticUnavailableCap: applyCriticUnavailableCap(makerAvailability),
      modelAssignment: Object.freeze({
        assignment: outcome.assignment,
        appliedStrength: outcome.appliedStrength,
        steppedDown: outcome.steppedDown
      }),
      ...(picked.holdMicros === null ? {} : { pickedHoldMicros: picked.holdMicros }),
      personRoomTight: picked.personRoomTight
    });
  };
  const planned = await admitPicked(pickAt(input.personRoom?.at ?? null));
  const nowAt = input.personRoom?.ifStartsNowAt;
  if (nowAt === undefined) return planned;
  // S2: a WAIT preview — the same ask planned for NOW, from the same discovery. A
  // refusal here is the SITE's: A5 starts every person-tight ask on the cheapest
  // strength that fits the site's ceiling (P3-I1), and refuses only when no strength
  // up to the ask's own fits it — exactly when the site alone would refuse the ask,
  // so it refuses the ask exactly as the wake plan's would.
  return Object.freeze({ ...planned, ifStartsNow: await admitPicked(pickAt(nowAt)) });
}

/**
 * On the preview, a plan model that did not pass its health check this round sits out the debate instead of refusing
 * the ask when ALL of these hold; otherwise the ask refuses exactly as before.
 *  · the panel came from the preview's own probe round (it reports its busy models), so every plan model was checked
 *    just now, once, with no resend;
 *  · the models that did answer are of at least two different makers (the company that made the model, not the one
 *    that serves it) and pass the existing maker admission. Two makers is what keeps a checker of another maker than
 *    its writer, and a path debate's two makers;
 *  · a role rotation pin will be written (the register row is ON). The pin is picked from the models that answered,
 *    so no role is ever pinned to a model that sits out, and the runner never calls or probes it in that debate. Without
 *    a pin the sealed answer roles stay in force, and a sealed role naming the missing model would refuse the run when
 *    it is picked up, so the ask keeps its refusal.
 * Why a model is missing does not change this: busy, a failed or wrong answer, or a model its gate no longer serves all
 * sit out the same way. The run's frozen panel is the models that answered, so every seat is filled from them and the
 * gate estimate prices exactly them.
 */
function missingModelsSitOut(
  settings: RunCreationSettings,
  previewConfig: PreviewProviderTestConfig | undefined,
  busyModelIds: readonly string[] | undefined,
  remaining: readonly DiscoveredPanelMember[],
  riskTier: RiskTier
): boolean {
  if (previewConfig === undefined || settings.roleRotation === undefined || busyModelIds === undefined) return false;
  if (new Set(remaining.map((member) => member.maker)).size < 2) return false;
  try {
    assertMakerAdmission(riskTier, makerAvailabilityFor(remaining));
  } catch {
    return false;
  }
  return true;
}

/**
 * The refusal of a path debate whose admitted panel is one company, asked without the person's sign that they saw the notice
 * (`one_company_notice`): HTTP 409 (`askRefusalStatus`). Nothing was started, held or charged; the page shows the notice and sends
 * the same ask again with the sign.
 */
export const ASK_ONE_COMPANY_NOTICE_REQUIRED = "ASK_ONE_COMPANY_NOTICE_REQUIRED" as const;

/**
 * Whether an ask is a one-company debate: the start step runs for it (`start`, a path debate) and every model of its admitted panel
 * (the plan's models that answered) comes from one company. Companies are counted, not models: two models of one company are one.
 * An empty panel is no company at all (today's refusal); an ask without a start on one company is refused (`evaluateAskAdmission`).
 */
export function oneCompanyPanelOf(panel: readonly Pick<DiscoveredPanelMember, "maker">[], start: AskStartShape | null): boolean {
  return start !== null && panel.length > 0 && new Set(panel.map((member) => member.maker)).size === 1;
}

/** Role rotation: how long a refused ask whose counts could not be read is asked to wait (spec: one minute). */
const ROLE_ROTATION_UNAVAILABLE_RETRY_MS = 60_000;

/**
 * V4 start step, Task 34: `start` is the ask's start shape (`askStartShapeOf` over `startStepWidthsFor`), null when the start
 * step does not run for it. With a start and two makers or more on the admitted panel, the receipt is shape receipt v2
 * (`askShapesForPanel`); otherwise today's. The picker's path (a VALID scorecard) never reads it.
 * `waitingPanel`: the plan's AIs with no health check, for a debate that waits for them in the line. Nothing is asked of any AI or gate.
 * `digReadsOwnExamples`: the dig's stored ask says it works for its debate's answer (`digAskContractMember`), so the pots count what it is charged.
 */
export async function evaluateAskAdmission(
  settings: RunCreationSettings,
  ask: AskRequest,
  personRoom: PersonRoomInput | null = null,
  previewAdmissionLock?: PreviewAdmissionLock,
  shapePlanKey: DebateShapePlanKey | null = null,
  start: AskStartShape | null = null,
  waitingPanel: readonly DiscoveredPanelMember[] | null = null,
  digReadsOwnExamples = false
): Promise<AskAdmission> {
  const previewConfig=validatePreviewProviderTestConfig(settings.previewProviderTestConfig);
  if(previewConfig!==undefined&&settings.modelPicker?.scorecard.state==="VALID")
    markAskRefusal(new TypedDomainError("PREVIEW_SCORECARD_CONFLICT","Preview roster cannot override a valid scorecard"));
  /**
   * V-28(2) — FIRST, before anything is discovered or probed.
   *
   * On the preview, panel discovery probes the models this ask may seat; hosted
   * and local probe every declared vendor. A probe is itself a request to a paid
   * gateway. Taking the money decision after it would spend
   * money to find out that no money may be spent, so the day's ceiling is the
   * first question this function asks.
   *
   * It is marked as an ask REFUSAL, like every other decision taken at this
   * stage: the boundary answers 422 with the typed code for an `AskRefusal` and
   * 500 INTERNAL_ERROR for anything else, so an unwrapped budget-reached ask
   * would read to the caller — and in the operator's logs — as the engine having
   * broken, when in fact it worked exactly as ruled.
   */
  try {
    await settings.assertDailyCostEnvelope?.();
  } catch (error) {
    markAskRefusal(error);
  }
  const risk = settings.resolveRisk(ask.risk_tier, ask.tier_source, ask.tier_provenance_ref);
  const planTier = ask.plan_tier as string;
  if (!Object.hasOwn(PLAN_TIER_ROSTERS, planTier)) {
    markAskRefusal(new TypedDomainError(
      "ASK_PLAN_TIER_INVALID",
      "The plan tier must be free or premium"
    ));
  }
  // Debate shape (spec 2026-10-12 §3.1): the plan id submit resolved with billing on, else the tier's key.
  const shapePlan = shapePlanKey ?? debateShapePlanKeyOf(null, ask.plan_tier);
  // A20: a VALID scorecard replaces the roster filter below; anything else
  // (no picker, ABSENT, REFUSED) keeps it byte for byte.
  const modelPicker = settings.modelPicker;
  // Carry 16 (A20.3 review m3): in HOSTED mode discovery probes paid vendors, so
  // a picker with no usable per-run ceiling is refused BEFORE it, not after a
  // paid probe round. Only a picker that will be asked is checked.
  if (modelPicker !== undefined && modelPicker.scorecard.state === "VALID") {
    assertHostedPickerCeiling(modelPicker);
  }
  const roster = previewPlanTierRosters(previewConfig,PLAN_TIER_ROSTERS)[planTier as keyof typeof PLAN_TIER_ROSTERS];
  // The roster path seats only the roster's models, so only those are probed (a declared model no line-up seats is sent
  // nothing). A VALID scorecard may seat any discovered model, so its path discovers every target.
  const discoveredPanel: Awaited<ReturnType<RunCreationSettings["resolveDiscoveredPanel"]>> = waitingPanel ?? await settings.resolveDiscoveredPanel(
    modelPicker !== undefined && modelPicker.scorecard.state === "VALID" ? undefined : roster
  );
  if (modelPicker !== undefined && modelPicker.scorecard.state === "VALID") {
    return admitWithScorecard({
      settings, ask, risk, discoveredPanel, rosterModelIds: roster,
      picker: modelPicker, scorecard: modelPicker.scorecard.scorecard, personRoom, shapePlan
    });
  }
  const filteredPanel = roster
    .map((modelId) => discoveredPanel.find((member) => member.model_id === modelId))
    .filter((member): member is typeof discoveredPanel[number] => member !== undefined);
  const missing = roster.filter((modelId) =>
    !filteredPanel.some((member) => member.model_id === modelId)
  );
  const planModelsUnavailable = (): never => markAskRefusal(new TypedDomainError(
    "ASK_PLAN_TIER_MODEL_UNAVAILABLE",
    `The ${ask.plan_tier} plan needs ${missing.length === 0 ? "AIs of two companies or more" : missing.join(", ")}, and ${
      missing.length === 1 ? "it is" : "they are"
    } not available right now`
  ));
  // One company: a path debate (the start step runs for this ask) whose panel, the plan's models that answered, comes from one
  // company (two models of one company are one). It is admitted only when the person was told so before Start and chose to start
  // (`one_company_notice`); without that sign it is refused here, before anything is written, held or charged, and the page shows
  // the notice and sends the same ask again with the sign. No AI was answered: today's refusal, below, as before.
  const oneCompany = oneCompanyPanelOf(filteredPanel, start);
  if (oneCompany && ask.one_company_notice !== true) {
    markAskRefusal(new TypedDomainError(ASK_ONE_COMPANY_NOTICE_REQUIRED, ASK_ONE_COMPANY_NOTICE_REQUIRED));
  }
  // One company and no start step (switched off, or an ask it does not run for): no debate starts on one company's AIs without its
  // person told, and only a path debate has that notice, so it is refused as the plan's AIs that are not available right now.
  if (start === null && filteredPanel.length > 0 && new Set(filteredPanel.map((member) => member.maker)).size === 1) planModelsUnavailable();
  if (missing.length > 0 && !oneCompany
    && !missingModelsSitOut(settings, previewConfig, discoveredPanel.busyModelIds, filteredPanel, risk.effectiveRiskTier)) {
    planModelsUnavailable();
  }
  const makerAvailability = makerAvailabilityFor(filteredPanel);
  try {
    assertMakerAdmission(risk.effectiveRiskTier, makerAvailability);
  } catch (error) {
    markAskRefusal(error);
  }
  // Role rotation (spec 2026-10-11 Part 4): picked here, before the estimate, from this debate's own
  // panel. Only on this path (no scorecard assignment), only with the row ON and two or more makers.
  // The seed and the question stay in memory: never logged, stored or sent.
  let roleRotation: RotatedRoles | null = null;
  if (settings.roleRotation !== undefined && new Set(filteredPanel.map((entry) => entry.maker)).size >= 2) {
    let counts: RoleRotationCounts;
    try {
      counts = await settings.roleRotation.readCounts();
    } catch (error) {
      // Ruling H (connection budget, #129): a busy pool or a full server is the API's one
      // SERVICE_BUSY 503, as everywhere else; still never admitted with unpinned roles.
      if (isDatabasePoolBusy(error)) throw error;
      // Never admitted with unpinned roles: the existing "cannot be reached right now" refusal,
      // with its one-minute retry. The operator's line names no question (ids and codes only).
      console.error(JSON.stringify(Object.freeze({
        event: "api.ask.role_rotation_counts_unavailable",
        diagnostic: apiOperationalErrorDiagnostic(error)
      })));
      return markAskRefusal(new PreviewGateUnavailableRefusal(new Date(Date.now() + ROLE_ROTATION_UNAVAILABLE_RETRY_MS)));
    }
    roleRotation = pickRotatedRoles({ panel: filteredPanel, counts, seed: roleRotationSeed(ask) });
  }
  // A model sits out only on a debate whose roles are pinned from the models that answered (`missingModelsSitOut`), or on a
  // one-company debate the person chose to start (its seats are that company's models that answered; it has no rotation).
  if (missing.length > 0 && roleRotation === null && !oneCompany) planModelsUnavailable();
  let envelopeBasis: Readonly<Record<string, unknown>>;
  try {
    envelopeBasis = await rosterReceiptOf({ settings, ask, shapePlan, start, panel: filteredPanel,
      effectiveRiskTier: risk.effectiveRiskTier, oneCompany });
  } catch (error) {
    markAskRefusal(error);
  }
  // On the preview, a debate none of whose seats is on the structure-repair model's gate, while that gate is shut, is
  // admitted with no structure repair for its whole life: its receipt says so, so the estimate below and every holding of
  // it count no repair call, and the runner never asks that gate for one (`previewStructureRepairShut`).
  // A one-company debate never asks the structure-repair model (a fixed model of one company, structure-repair-choice.ts in the
  // runner), so its receipt always says so: no repair copy is counted for it, whatever that model's gate does.
  if (oneCompany || (previewConfig !== undefined && waitingPanel === null && await previewStructureRepairShut(settings.previewBudgetGate,
    { basis: envelopeBasis, panel: filteredPanel, rotated: roleRotation !== null }))) {
    envelopeBasis = Object.freeze({ ...envelopeBasis, [NO_STRUCTURE_REPAIR_RECEIPT_MEMBER]: true });
  }
  // Owner's rule (never stop a debate half-way): on the preview, the debate's estimated calls and
  // money must fit what the gate has left today, BEFORE any run exists. The panel is known and the
  // basis resolved; the only model calls so far are discovery's. A refusal is the daily code (429).
  // A debate that waits for AIs starts none of its calls today: the waker asks the gates when it would start it.
  if (previewConfig !== undefined && waitingPanel === null) {
    try {
      // Review finding 2: with the submit's lock, taken here and held until the debate is queued.
      await assertPreviewBudgetAdmits(settings.previewBudgetGate, {
        basis: envelopeBasis,
        panel: filteredPanel,
        storyTier: ask.composition_budget_tier,
        rotated: roleRotation !== null,
        ...(digReadsOwnExamples ? { digReadsOwnExamples: true as const } : {})
      }, undefined, previewAdmissionLock);
    } catch (error) {
      markAskRefusal(error);
    }
  }
  if (missing.length > 0) logPlanModelsSatOut(ask.plan_tier, settings.registerVersion, missing, discoveredPanel, filteredPanel);
  return {
    risk,
    envelopeBasis,
    discoveredPanel: filteredPanel,
    criticUnavailableCap: applyCriticUnavailableCap(makerAvailability),
    ...(roleRotation === null ? {} : { roleRotation })
  };
}

/** The receipt of an ask admitted on its plan's roster (no scorecard assignment), for the panel it runs on. Asks no AI. */
async function rosterReceiptOf(input: Readonly<{
  settings: RunCreationSettings; ask: AskRequest; shapePlan: DebateShapePlanKey; start: AskStartShape | null;
  panel: readonly DiscoveredPanelMember[]; effectiveRiskTier: RiskTier; oneCompany: boolean;
}>): Promise<Readonly<Record<string, unknown>>> {
  const { settings, ask, shapePlan, start, panel, effectiveRiskTier, oneCompany } = input;
  const makers = new Set(panel.map((entry) => entry.maker)).size;
  // V4 start step, Task 34: with a start and two makers or more, shape receipt v2 (no v1 shape, so engine 2's answer
  // check is 0: the map no longer opens the debate); otherwise today's shape.
  const { shape, shapeV2 } = askShapesForPanel(settings.debateShapePolicy, ask.depth_params, shapePlan, makers, start, oneCompany);
  // Length guidance (spec 2026-10-15 §3.1): the plan's numbers at the asked length, frozen on the receipt.
  const length = lengthGuidanceForAsk(settings.lengthGuidancePolicy, ask.depth_params, shapePlan);
  const engine = engineForAsk({ policy: settings.engineVersionPolicy, length, makers, mapOpening: shape !== null });
  return settings.resolveEnvelopeBasis({
    // A one-company debate's receipt carries the member, written here, before the structure-repair and money checks read it.
    ...(oneCompany ? { oneCompany: true as const } : {}),
    depthParams: ask.depth_params,
    riskTier: effectiveRiskTier,
    panelSize: panel.length,
    // F17: no pinned assignment, so no runner-up: DR-184-v4 exactly, as today (and receipt v2's backup 0).
    backupSequencesProvisioned: 0,
    shape,
    shapeV2,
    length,
    // Engine redesign (R1d; INTERFACE §1.4): as admitWithScorecard's resolveBasis.
    engine,
    web: webOfAsk(settings, ask, shape, shapeV2)
  });
}

/**
 * Migration 0279: a waiting run's ask, asked of this version over the AIs the run keeps, so that a choice this version refuses for good is
 * found before the run is started here. No discovery and no probe, no day's envelope and no gate budget: a run that waited through no upload
 * is asked none of them at its start either, and the run keeps the receipt it was admitted with (this one is thrown away).
 */
function evaluateCarriedRun(
  settings: RunCreationSettings, panel: readonly DiscoveredPanelMember[], oneCompany: boolean
): (ask: AskRequest, shapePlan: DebateShapePlanKey, start?: AskStartShape) => Promise<PlannedAskAdmission | AskRefusal> {
  return async (ask, shapePlan, start) => {
    try {
      const risk = settings.resolveRisk(ask.risk_tier, ask.tier_source, ask.tier_provenance_ref);
      const envelopeBasis = await rosterReceiptOf({ settings, ask, shapePlan, start: start ?? null, panel,
        effectiveRiskTier: risk.effectiveRiskTier, oneCompany });
      return Object.freeze({ risk, envelopeBasis, discoveredPanel: panel, criticUnavailableCap: applyCriticUnavailableCap(makerAvailabilityFor(panel)) });
    } catch (error) {
      if (error instanceof AskRefusal) return error;
      if (error instanceof TypedDomainError) return new AskRefusal(error);
      throw error;
    }
  };
}

/**
 * The operator's line for an ask admitted while plan models sat out (`missingModelsSitOut`), written once the admission
 * has passed every check, so the team can count such debates and why each model was missing. Each model comes with the
 * failure code its health check recorded this round (the code its probe row keeps; null when the round recorded none),
 * and the line says how many models and makers were left. Ids and codes only: never the question or the person.
 */
function logPlanModelsSatOut(
  planTier: string,
  registerVersion: number,
  missing: readonly string[],
  discovered: Readonly<{ absentFailureCodes?: Readonly<Record<string, string>> }>,
  remaining: readonly DiscoveredPanelMember[]
): void {
  const codes = discovered.absentFailureCodes;
  console.error(JSON.stringify(Object.freeze({
    event: "api.ask.plan_model_sat_out",
    code: "PLAN_MODEL_SAT_OUT",
    planTier,
    registerVersion,
    satOut: missing.map((modelId) => Object.freeze({
      modelId,
      failureCode: codes !== undefined && Object.hasOwn(codes, modelId) ? codes[modelId] : null
    })),
    modelsLeft: remaining.length,
    makersLeft: new Set(remaining.map((member) => member.maker)).size
  })));
}

/**
 * The run's question language for the run read (spec 2026-09-26 §14.3). A
 * stored value the contract cannot carry (the column's CHECK allows longer tags
 * than BCP-47's practical 35 characters) reads as none, so the run read itself
 * never fails over it.
 */
function runArgumentLanguage(language: Readonly<{ tag: string; name: string }> | null): ArgumentLanguage | null {
  if (language === null) return null;
  const parsed = ArgumentLanguageSchema.safeParse({ tag: language.tag, name: language.name });
  return parsed.success ? parsed.data : null;
}

/**
 * The step of `submit` after the run row exists; its failure reason is
 * `RUN_SETUP_FAILED:<step>`. With a room (B6b) two more: the place in line with
 * why it waits (`WAITING_LINE`, and its commit) and the hold with the run's
 * charge scope (`ROOM_HOLD`). There the first job is the decision's LAST write,
 * so `WORK_QUEUE` covers the job and the decision's commit: a failed commit
 * rolls the READY job back with everything else. And one the waker records
 * (B7b): `PLAN_CHANGED`, a waiting premium question whose owner's plan dropped
 * to Free before room freed up. And one with billing on (B8): `COST_RECORD`,
 * the owner's record of the interim roster swap, written before the run's first
 * job on either path; no run spends on the swapped roster without it. And the
 * pinned model assignment (A20, paid plans S1a): `MODEL_ASSIGNMENT`, on either
 * path after `COST_RECORD` and before the memory question. And the role rotation pin
 * (spec 2026-10-11 Part 4): `ROLE_ROTATION`, on either path next to `MODEL_ASSIGNMENT`
 * (a debate has one or the other, never both) and before the memory question. And the
 * chosen paths (V4 start step, Task 35): `START_PATHS`, on either path after the pins
 * and before the memory question, only for a debate admitted with shape receipt v2.
 */
type RunSetupStep =
  | "ADMISSION_RELEASE" | "MEMORY_QUESTION" | "WORK_QUEUE" | "DISPATCH" | "WAITING_LINE" | "ROOM_HOLD" | "PLAN_CHANGED"
  | "COST_RECORD" | "MODEL_ASSIGNMENT" | "ROLE_ROTATION" | "START_PATHS";

/** What a waiting dig is closed with when its place went while it waited (0279's `read_waiting_dig`). */
const DIG_PLACE_GONE_CODES = Object.freeze({
  UNDER_REVIEW: "PUBLIC_DIG_UNDER_REVIEW", NOT_PUBLIC: "PUBLIC_DIG_NOT_PUBLIC", PARENT_GONE: "PUBLIC_DIG_PARENT_GONE"
} as const);

/**
 * Every code `#recordRunSetupFailure` writes, each classified in ./run-continue.ts (whether the support mailbox is told of it): a step
 * added above and not classified there does not compile here.
 */
type RecordedSetupCode = RunSetupStep | "FUNDING_ENDED" | "CHOICE_UNAVAILABLE" | "READMISSION" | typeof PREVIEW_TEAM_ONLY
  | (typeof DIG_PLACE_GONE_CODES)[keyof typeof DIG_PLACE_GONE_CODES];
const SETUP_CODES_CLASSIFIED: Readonly<Record<RecordedSetupCode, unknown>> = RUN_SETUP_CODES;
void SETUP_CODES_CLASSIFIED;

/**
 * What `evaluateAskAdmission` admits an ask with. B8 keeps two inside
 * `#submitWithRoom` when the interim coarse fit swapped the roster: the swapped
 * ask's (a START runs on it) and the plan's own (a WAIT keeps it).
 */
type AskEvaluation = Awaited<ReturnType<typeof evaluateAskAdmission>>;

/**
 * An ask's admission with its refusal kept as a value, not thrown (B8); any other failure still throws. Side-by-side C10:
 * exported as the re-admission plan's `evaluate` (apps/api/src/readmission.ts), which the waker passes in C11.
 * V4 start step, Task 34: `start` as `evaluateAskAdmission`'s (null: today's receipt), and `digReadsOwnExamples` too.
 */
export async function evaluationOrRefusal(
  settings: RunCreationSettings,
  ask: AskRequest,
  personRoom: PersonRoomInput | null = null,
  shapePlan: DebateShapePlanKey | null = null,
  start: AskStartShape | null = null,
  waitingPanel: readonly DiscoveredPanelMember[] | null = null,
  digReadsOwnExamples = false
): Promise<AskEvaluation | AskRefusal> {
  try {
    return await evaluateAskAdmission(settings, ask, personRoom, undefined, shapePlan, start, waitingPanel, digReadsOwnExamples);
  } catch (error) {
    if (error instanceof AskRefusal) return error;
    throw error;
  }
}

/**
 * An ask's admission on its plan's AIs with none of them asked and no gate read, for a debate that waits for AIs in the line: `null` where
 * nothing can wait for AIs (`waitingAis` not composed, or no preview gates), or where the plan's AIs are not of two companies here.
 */
async function evaluationAskingNoAi(
  settings: RunCreationSettings, ask: AskRequest, shapePlan: DebateShapePlanKey | null, start: AskStartShape | null
): Promise<AskEvaluation | AskRefusal | null> {
  const config = validatePreviewProviderTestConfig(settings.previewProviderTestConfig);
  if (settings.waitingAis === undefined || config === undefined || settings.modelPicker?.scorecard.state === "VALID") return null;
  const panel = settings.waitingAis.lineUp(previewPlanTierRosters(config, PLAN_TIER_ROSTERS)[ask.plan_tier]);
  if (new Set(panel.map((member) => member.maker)).size < 2) return null;
  return evaluationOrRefusal(settings, ask, null, shapePlan, start, panel);
}

/**
 * The refusals of a Start that only say its AIs cannot be reached now: the plan's AIs did not answer, no gate has room for the debate today,
 * or no gate answers. With `may_wait` the debate waits for them instead (migration 0294). One company's AIs answering is not one of them:
 * its person is shown the notice, and may choose (`wait_for_others`).
 */
const WAITS_FOR_AIS_REFUSALS: ReadonlySet<string> = new Set(["ASK_PLAN_TIER_MODEL_UNAVAILABLE", PREVIEW_UNAVAILABLE_CODE, "DAILY_COST_ENVELOPE_REACHED"]);

/** What an ask refused this way waits for, or null when it is refused: the page must have said that it can show the wait. */
function aisWaitOfRefusal(refusal: AskRefusal, ask: AskRequest): AisWait | null {
  if (refusal.code === ASK_ONE_COMPANY_NOTICE_REQUIRED) return ask.wait_for_others === true ? "ONE_COMPANY" : null;
  return ask.may_wait === true && WAITS_FOR_AIS_REFUSALS.has(refusal.code) ? "BUSY" : null;
}

/** What the room's locked decision produced inside the lease. */
/**
 * What the room's decision came to for one ask. A WAIT's `cause` (final fix wave S8b) is the hold that ALONE decided the
 * wait (decideAdmission's `cause`: SWITCHING, SITE_BUSY or PERSON_BUSY), else null; the journal line names it instead
 * of the scope.
 */
type RoomOutcome =
  | Readonly<{ kind: "START"; runId: string; workItemId: string }>
  | Readonly<{ kind: "WAIT"; runId: string; waitsUntil: Date; scope: SpendScope; waitsFor: WaitsFor | null; cause: AdmissionHold | null;
      waitsForAis?: AisWait }>;

/**
 * A run's first job, named once: `submit` queues it, and a failed setup records
 * this same job FAILED. Two spellings could leave a READY job beside the
 * FAILED one, and start-up recovery would run a debate its owner sees failed.
 */
function firstRunJob(runId: string): Readonly<{ batteryRowId: "Q1"; commandKey: string }> {
  return Object.freeze({ batteryRowId: "Q1", commandKey: `S00:${runId}:Q1` });
}

/** Side-by-side C4: the waker's line for a start or re-send its run's release no longer serves (ids we mint only). */
function logReleaseNotServed(error: ReleaseNotServedError): void {
  console.error(JSON.stringify(Object.freeze({
    event: "api.wait.release_not_served", runId: error.runId, releaseKey: error.releaseKey, closed: error.closed
  })));
}

/** Side-by-side C11: the typed refusals that leave a waiting run as it was, for the waker to skip (named in its line). */
const READMISSION_SKIPS: ReadonlySet<string> = new Set([
  "RUN_READMISSION_TAKEN", "RUN_READMISSION_INVALID", "RUN_READMISSION_OWNER_GONE", "RUN_SUPERSEDED"
]);

/**
 * Side-by-side C11: how far one re-admission got, so the waker handles a later throw for what it left behind. `runId`
 * is set the moment the new run's row commits (`#readmit`): a throw after it is the orphan path. `startedRunId` (C11
 * review) is set the moment the START that supersedes the old run committed — its edge, its hold and its first job — so
 * only the owner lease's release can still throw, and that run must never be recorded FAILED.
 */
type ReadmissionProgress = { runId?: string; startedRunId?: string };

/**
 * Side-by-side C11: whose new run a re-admission writes — the owner's, encrypted (content-provision pool), when the old
 * run's content was; otherwise the legacy asker's, in the clear, under the old run's own asker id.
 */
function readmissionPrincipalOf(run: WaitingRun, stored: StoredAsk): ReadmissionPrincipal {
  if (!stored.contentEncrypted) return Object.freeze({ kind: "legacy" as const, legacyAskerId: stored.askerId });
  if (run.ownerRef === null) throw new TypeError("READMISSION_OWNER_MISSING");
  return Object.freeze({ kind: "readmitted-owner" as const, ownerRef: run.ownerRef });
}

/** B7b: what one tick of the waiting line did — counts only, for the operator's log. */
export type WaitingLineTick = Readonly<{
  /** The runs the tick looked at (only those worth trying: never a person-blocked run that is not due). */
  waiting: number;
  started: number;
  skipped: number;
  failed: number;
  stopped: boolean;
  /** Final review Part 1b, Important 4: started runs' first jobs handed to the job system again this tick. */
  redispatched: number;
}>;

/**
 * Final review Part 1b, Important 4: how long a started run's first job may
 * stay READY before the waker hands it to the job system again, and how long
 * this process waits before handing the same job over once more. A dispatch
 * takes well under a second; a job that waits in the job system's queue for a
 * free runner is READY too, so it is dispatched again at most once per bound.
 */
const STALLED_START_SECONDS = 300;

/** Step 1: the preview runs with no team listed; the waiting line starts and hands over nothing. */
const PREVIEW_TEAM_UNSET = Symbol("PREVIEW_TEAM_UNSET");

/** Private SSE snapshot reads have only a local peer/revocation cancellation seam.
 * Destroy the dedicated client on abort, including a blocked PostgreSQL query;
 * do not change pool/global settings or impose the authority-check deadline on content reads. */
async function queryPrivateSnapshot<T extends QueryResultRow>(pool:Pool,sql:string,values:readonly unknown[],signal?:AbortSignal):Promise<QueryResult<T>> {
  return queryPrivateStream<T>(pool,sql,values,signal);
}

export class PostgresAskApplication implements AskApplication {
  readonly #runs: RunRepository;
  readonly #work: WorkItemRepository;
  readonly #serve: ServeRepository;
  readonly #splitLifecycle: Pick<SplitLifecycleProjection, "read">;
  readonly #liveness: LivenessRepository;
  readonly #substitutions: RunCostSubstitutionRepository;
  readonly #serverAskAdmissionPool: Pool;
  readonly #legacyAskAdmissionPool: Pool;
  /** B7b: set once a tick of this process has read the whole line with every person-recorded run in it. */
  #wakeSweptEveryPerson = false;
  /**
   * Side-by-side spec §13 (C14, Task S13): the active settings version the waker last observed (null before its first
   * tick, or without the reader). A new one clears `#wakeSweptEveryPerson`, so the next tick sweeps every person once,
   * as a restart does: a version's own estimates may let a run recorded as its person's wait fit now.
   */
  #wakeObservedSettingsVersion: number | null = null;
  /** Important 4: when this process last handed each stalled first job over again (epoch ms), by work item id. */
  readonly #redispatchedAt = new Map<string, number>();

  constructor(
    private readonly pool: Pool,
    private readonly dispatcher: Dispatcher,
    private readonly settings: RunCreationSettings,
    splitLifecycle:Pick<SplitLifecycleProjection, "read">|undefined,
    runProvisionPool:Pool,
    askAdmissionPools:Readonly<{ server:Pool;legacy:Pool }>
  ) {
    // Side-by-side spec §1: an API never admits under a key no runner could serve (RELEASE_KEY_INVALID), nor under a
    // key whose number is not the register version it admits with (RELEASE_KEY_REGISTER_MISMATCH, as
    // assertReleaseKeyForRegister refuses at boot), so no run is stamped with one release while carrying another's
    // settings version.
    if (parseReleaseKey(settings.releaseKey).siteVersion !== settings.registerVersion) {
      throw new TypedDomainError("RELEASE_KEY_REGISTER_MISMATCH", "The release key's number is not this application's register version");
    }
    validatePreviewProviderTestConfig(settings.previewProviderTestConfig);
    if(settings.previewProviderTestConfig!==undefined&&settings.modelPicker?.scorecard.state==="VALID")throw new TypedDomainError("PREVIEW_SCORECARD_CONFLICT","Preview roster cannot override a valid scorecard");
    if (askAdmissionPools.server===pool || askAdmissionPools.legacy===pool
      || askAdmissionPools.server===runProvisionPool
      || askAdmissionPools.legacy===runProvisionPool
      || askAdmissionPools.server===askAdmissionPools.legacy) {
      throw new TypeError("ASK_ADMISSION_DATABASE_POOLS_MUST_BE_SEPARATE");
    }
    this.#runs = new RunRepository(pool,runProvisionPool);
    this.#work = new WorkItemRepository(pool);
    // Side-by-side spec §5 (plan C15): the answer read shows another release's judges recount only under its own rule.
    this.#serve = new ServeRepository(pool, { releaseKey: settings.releaseKey });
    this.#splitLifecycle = splitLifecycle ?? new SplitLifecycleProjection(pool);
    this.#liveness = new LivenessRepository(pool);
    this.#substitutions = new RunCostSubstitutionRepository(pool);
    this.#serverAskAdmissionPool=askAdmissionPools.server;
    this.#legacyAskAdmissionPool=askAdmissionPools.legacy;
  }

  withContentLease<T>(runId: string, use: () => Promise<T>): Promise<T> {
    return withRunContentLease(this.pool,[runId],async () => use());
  }

  /** V4 start step, Task 56: the carry-on's read of a debate's stored ask (its own lease; null: no such run). */
  readStoredAsk(runId: string): Promise<StoredAsk | null> {
    return this.#runs.readStoredAsk(runId);
  }

  async submit(
    requestedAsk: AskRequest,
    session: Session,
    principal: AskPrincipal,
    startHandOver?: AskStartHandOver,
    admitted?: Readonly<{ digLevel?: number; runId?: string; rootResult?: true; onPage?: true; openPoint?: DugOpenPoint; languageBill?: CheckBill }>
  ): Promise<AskAccepted> {
    // Side-by-side spec §13 (S10): the active settings version, read ONCE, first, before anything is decided; every
    // step of this ask, and everything frozen at its admission, reads `settings` (that version over the process members).
    // S11 (ruling R47): a version this API cannot load waits in the room's line (SWITCHING), else is refused plainly.
    const { settings, settingsUnavailable } = await askSettingsOf(this.settings);
    if (settingsUnavailable && settings.room === undefined) settingsUnavailableRefusal();
    // Side-by-side spec §13 "The API re-checks at admission" (Task S11, ruling R47; final fix wave S3): the direct path
    // has no room and so no waiting line (P7). Right beside the cannot-load refusal, before any provider probe, admission
    // step or reservation, one query asks whether this release has passed the version the ask is admitted on; not passed,
    // the ask is refused plainly (nothing written, nothing charged, no paid probe) with one content-free line and ruling
    // R77's alarm. Without the reader (`admissionSettings` absent) the ask is admitted on the site version, which its own
    // release always passes (D1; RELEASE_KEY's number is REGISTER_VERSION), so nothing is asked. The room path asks the
    // same question inside its locked decision instead (its gate: SWITCHING, the ask waits in line).
    if (settings.room === undefined && settings.admissionSettings !== undefined
      && !(await settingsVersionPassed(this.pool, settings.releaseKey, settings.registerVersion))) {
      console.error(JSON.stringify({ kind: "DEBATEAI_ADMISSION_SETTINGS", code: ADMISSION_SETTINGS_NOT_PASSED, version: settings.registerVersion }));
      (settings.activeVersionAlarm ?? activeVersionAlarm)(settings.registerVersion, "NOT_PASSED");
      settingsUnavailableRefusal();
    }
    if (principal.kind === "server") {
      if (session.ownership_provenance !== "server_session" || session.asker_id !== `owner:${principal.ownerRef}`) {
        throw new TypedDomainError("RUN_PRINCIPAL_SESSION_MISMATCH", "The server session and opaque run owner must match");
      }
    } else if (session.ownership_provenance === "server_session" || session.asker_id !== principal.legacyAskerId) {
      throw new TypedDomainError("RUN_PRINCIPAL_SESSION_MISMATCH", "Legacy scope is valid only for an exact legacy session");
    }
    // Step 1, defense in depth: the route refuses a person outside the preview's team first;
    // any other caller of submit is refused here, before billing, admission or any probe.
    if (!previewAskAdmits(validatePreviewProviderTestConfig(settings.previewProviderTestConfig),
      settings.previewTeamUserIds, settings.previewAsksOpen, principal.kind === "server" ? principal.userId : undefined)) {
      markAskRefusal(new TypedDomainError(PREVIEW_TEAM_ONLY, PREVIEW_TEAM_ONLY));
    }
    // Side-by-side spec §13 (Task S12): "please choose again" — before the question-language decider (which may make a
    // fast AI call), billing, admission and any lock, so a refused ask has written, charged and queued nothing. A version
    // this API cannot load (`settingsUnavailable`) has no rows to compare with: the ask waits or is refused as S11 says.
    if (!settingsUnavailable && await askSettingsChangedUnderPage(requestedAsk, settings, principal)) {
      markAskRefusal(new TypedDomainError(ASK_SETTINGS_CHANGED, ASK_SETTINGS_CHANGED));
    }
    // Paid plans (spec 2026-09-29 §2.3.4, §2.6 item 7; R1 A5; ruling R-28).
    // With billing on, the SERVER decides the ask. Every later step reads `ask`
    // — B6b's room branch and B6a's `runSettingsClassOfAsk` included — so each
    // sees the decided one. `plannedAsk` is the plan-decided ask before the
    // interim swap: B6b's room creates a question that WAITs from it, so only a
    // START runs on the Free roster (A5). Without a swap the two are the same.
    // Debate shape (spec 2026-10-12 §3.2): every ask is normalised for its plan key before anything reads it, so the
    // stored depth_params is `{ depth }` exactly (no row), `{ depth, answerLength }` (the length row alone, spec
    // 2026-10-15 §3.1) or all four settings (the shape row), never anything in between.
    const shapePolicy = settings.debateShapePolicy ?? null;
    const lengthPolicy = settings.lengthGuidancePolicy ?? null;
    // Question language (spec 2026-10-13, ruling L8): with the shape row, the language is decided first — after the
    // route's crisis, consent, team, admission and country checks, before billing, admission and any lock. A refusal
    // of the person's choice is a 409 the page answers by checking again; an offer ends the request with a 409.
    // Ruling L-NOCONSENT (pre-flight PF-L30): the route records consent only for signed-in people, so a legacy
    // principal never reaches the fast AI (eld + site language, no offer). The step stays before billing (CR-1).
    // An unknown tier with billing off (a direct caller; the route's schema admits only free and premium) can never
    // start: today's typed check refuses it further on (`#submitWithRoom`'s first line, or `evaluateAskAdmission`
    // after the daily guard), in today's order. So the decider is not asked for it (no fast call, no offer). With
    // billing on the server decides the tier from the person's plan, so the decider is asked as for any ask.
    const tierRefusedLater = settings.billing === undefined && !Object.hasOwn(PLAN_TIER_ROSTERS, requestedAsk.plan_tier as string);
    // V4 start step, Task 35: the lock the line checked at Next carried (the route's hand-over) is this ask's; the decider
    // is not asked again. Its binding to the plan is checked with the paths' (`startOfAsk`, below); under another settings
    // version it is still this ask's lock (Task 35b, owner answer Q8).
    const handOverLock = startHandOver?.lock ?? null;
    const questionLanguageLock: QuestionLanguageLock | null = handOverLock !== null ? handOverLock
      : shapePolicy === null || settings.questionLanguage === undefined || tierRefusedLater
      ? null
      : await settings.questionLanguage.decide({ ask: requestedAsk, ownerScope: ownerScopeOf(principal),
        fastCheckAllowed: principal.kind === "server", ...(admitted?.languageBill === undefined ? {} : { bill: admitted.languageBill }) })
        .catch((error: unknown) => {
          if (error instanceof TypedDomainError) markAskRefusal(error);
          throw error;
        });
    // An unknown tier (a direct caller; the route's schema admits only free and premium) is refused by today's typed
    // check further on — `#submitWithRoom`'s first line, or `evaluateAskAdmission` after the daily guard — so until
    // then it is keyed as Free, the narrowest plan, instead of `debateShapePlanKeyOf` throwing a raw TypeError first.
    // With billing on, the key is re-derived below from the plan the server resolved.
    let shapePlan: DebateShapePlanKey = Object.hasOwn(PLAN_TIER_ROSTERS, requestedAsk.plan_tier as string)
      ? debateShapePlanKeyOf(null, requestedAsk.plan_tier) : "free";
    let ask: AskRequest = normaliseAskForDebateShape(requestedAsk, shapePolicy, shapePlan, lengthPolicy);
    let plannedAsk: AskRequest = ask;
    let applied: AskApplied | null = null;
    let substitutedAt: Date | null = null;
    let fundingBasis: FundingBasis | undefined;
    const billing = settings.billing;
    if (billing !== undefined) {
      if (principal.kind !== "server") {
        markAskRefusal(new TypedDomainError(ASK_SIGN_IN_REQUIRED, "Sign in to ask a question"));
      }
      const now = billing.clock();
      const resolved = await resolveBillingAsk(requestedAsk, principal.ownerRef, billing, now);
      fundingBasis = resolved.fundingBasis;
      // Debate shape: with billing on the plan id decides the key (PLUS, PRO and MAX each their own), not the tier.
      shapePlan = debateShapePlanKeyOf(resolved.planId, resolved.ask.plan_tier);
      ask = normaliseAskForDebateShape(resolved.ask, shapePolicy, shapePlan, lengthPolicy);
      plannedAsk = ask;
      applied = appliedAskOf(ask);
      // Paid plans S2 (spec §2.6 item 7, "until the picker is live"): with a VALID
      // model scorecard the picker plans inside the person's room (the third argument
      // of `evaluateAskAdmission`), so the interim roster swap — which would also put a
      // paid person under the Free cap — never runs on the picker path.
      const pickerPlans = settings.modelPicker?.scorecard.state === "VALID";
      if (!pickerPlans && await coarseFitFor(ask, principal.ownerRef, billing, now, settings.previewProviderTestConfig, shapePlan, settings.registerVersion) === "FREE_ROSTER") {
        ask = Object.freeze({ ...ask, plan_tier: "free" as const });
        substitutedAt = now;
      }
    }
    // V4 start step, Task 35 (spec 2026-11-03 §4.2): the ask's start, once its plan key is final: the chosen paths handed
    // over by the route (or none: the run builds its own list) when the start step runs for this ask (`startStepWidthsFor`,
    // the one v2 predicate); paths signed for another plan, or carried where the step is off, are STALE, before anything is
    // written. Task 35b (owner answer Q8): paths signed under another settings version start as chosen, unless the active
    // version allows fewer (START_PATHS_NARROWED, also before anything is written). Null: today's ask. Admission prices it
    // as receipt v2 only on a panel of two makers or more.
    let start: AskStart | null;
    try {
      start = startOfAsk({
        widths: startStepWidthsFor({ policy: shapePolicy, scorecardInForce: settings.modelPicker?.scorecard.state === "VALID",
          serverPrincipal: principal.kind === "server" }, shapePlan),
        plan: shapePlan, registerVersion: settings.registerVersion, ask, handOver: startHandOver ?? null, policy: shapePolicy
      });
    } catch (error) {
      markAskRefusal(error);
    }
    const appliedField = applied === null ? {} : { applied };
    // Security review F2 (0171): an owner's ask with a parent or a public parent is a dig, marked by the statement that creates its run (0123's
    // core.create_encrypted_run writes identity.dig_run with the run), on this path and the room's alike, so nothing between the start and the
    // route's joins can leave it unmarked. A legacy asker owns no account to mark it under, and its run is never published.
    const digRun = principal.kind === "server" && (requestedAsk.parent !== undefined || requestedAsk.public_parent !== undefined);
    const ownership: RunOwnershipAccess = principal.kind === "legacy"
      ? Object.freeze({ ownerRef: null, legacyAskerId: principal.legacyAskerId })
      : Object.freeze({ ownerRef: principal.ownerRef, legacyAskerId: null });
    // Budget spec §2.7 (B6b): hosted with the band, the room decides. B8: the
    // room creates the run from `ask` on a START, recording the interim swap
    // inside its decision (`substitutedAt`), and from `plannedAsk` on a WAIT;
    // the reply carries what the server applied (QUEUED or WAITING).
    if (settings.room !== undefined) {
      const accepted = await this.#submitWithRoom(
        settings, ask, plannedAsk, session, principal, ownership, settings.room, substitutedAt, shapePlan, questionLanguageLock,
        settingsUnavailable, digRun, start, fundingBasis, admitted?.digLevel, admitted?.runId, admitted?.rootResult, admitted?.onPage, admitted?.openPoint
      );
      return Object.freeze({ ...accepted, ...appliedField });
    }
    // Review finding 2 (preview only): one ask at a time is estimated and started. The lock is taken
    // inside admission just before the estimate, and released once this debate's first job is queued
    // (or on any refusal or failure), so the next ask's estimate already holds this debate.
    const previewAdmissionLock = validatePreviewProviderTestConfig(settings.previewProviderTestConfig) === undefined
      ? undefined : settings.previewBudgetGate?.openAdmissionLock?.();
    try {
    // Intent first, part 2: a dig's run says it is one, so its runner keeps today's wording (never a result debate's); and, stage 2,
    // whether it works for its debate's answer: made before admission, so the pots count exactly the dig that is charged for its examples.
    const digMember = digAskContractMember(ask, { rootHasEndGame: admitted?.rootResult === true, onPage: admitted?.onPage === true, policy: shapePolicy, openPoint: admitted?.openPoint });
    const { risk, envelopeBasis, discoveredPanel, criticUnavailableCap, modelAssignment, roleRotation } = await evaluateAskAdmission(settings, ask, null, previewAdmissionLock, shapePlan, start?.shape ?? null, null, "dig_end_game" in digMember);
    // Ruling L-SHAPED-ONLY (final review I2): the lock is the run's only when admission minted a shape receipt, the
    // receipt the runner locks by. A run with no shape (one maker) stores today's guess and today's ask contract.
    const storedLanguageLock = (envelopeBasis.shape ?? null) === null ? null : questionLanguageLock;
    const argumentLanguage = runLanguageOf(storedLanguageLock, ask.question_line);
    // (The direct path's "has this release passed the version?" re-check runs first of all, beside the cannot-load
    // refusal: final fix wave S3.)
    let runId:string;
    // Set the moment startRun commits: the lease's release can still throw
    // after that, and the run then exists with nothing to start it.
    let createdRunId:string|undefined;
    try {
      const admissionPool=principal.kind === "server"
        ? this.#serverAskAdmissionPool : this.#legacyAskAdmissionPool;
      runId=await withOwnerAskAdmissionLease(admissionPool,ownership,async (lease) => {
        await this.#liveness.recordQuery(
          ask.question_line,ownership,new Date(ask.as_of)
        );
        createdRunId=await this.#runs.startRun({
          questionLine: ask.question_line,
          argumentLanguageTag: argumentLanguage.tag,
          argumentLanguageName: argumentLanguage.nameEn,
          principal,
          sessionId: session.session_id,
          callerScope: session.caller_scope,
          asOf: new Date(ask.as_of),
          askerRiskTier: ask.risk_tier,
          effectiveRiskTier: risk.effectiveRiskTier,
          tierSource: risk.tierSource,
          tierProvenanceRef: risk.tierProvenanceRef,
          compositionBudgetTier: ask.composition_budget_tier,
          planTier: ask.plan_tier,
          depthParams: ask.depth_params,
          discoveredPanel,
          strangerSampleRate: settings.strangerSampleRate,
          envelopeBasis,
          registerVersion: settings.registerVersion,
          releaseKey: settings.releaseKey,
          ...(digRun ? { digRun: true as const } : {}),
          ...(digRun && admitted?.runId !== undefined ? { runId: admitted.runId } : {}),
          batteryVersion: settings.batteryVersion,
          askContract: {
            decision_scope: ask.decision_scope,
            steering_presets: ask.steering_presets,
            steering_annotations: ask.steering_annotations,
            critic_unavailable_cap: criticUnavailableCap,
            ...questionLanguageAskContractMember(storedLanguageLock),
            // V4 start step, Task 35: the carry-on box, on receipt v2 only, when asked (never on a dig).
            ...startAskContractMember(start, envelopeBasis),
            ...digMember,
            ...ownExamplesAskContractMember(envelopeBasis, "dig_end_game" in digMember)
          },
          batteryRows: createInitialBatteryRows({ settlementWatchHandle: settings.settlementWatchHandle })
        },lease.client);
        return createdRunId;
      });
    } catch (error) {
      if (createdRunId !== undefined) await this.#recordRunSetupFailure(createdRunId, "ADMISSION_RELEASE");
      if (error instanceof TypedDomainError
        && error.code === "OWNER_PRIVATE_HISTORY_SCAN_SATURATED") {
        throw startFailedWithRun(new AskRefusal(error), createdRunId);
      }
      throw startFailedWithRun(error, createdRunId);
    }
    // The run row now exists, and only this method ever queues its first job:
    // start-up recovery re-sends existing jobs and no sweep looks at runs. So a
    // throw from here on records the run FAILED, naming the step, before the
    // asker's 500 — otherwise the owner's list shows it generating forever.
    let setupStep: RunSetupStep = substitutedAt === null ? "MEMORY_QUESTION" : "COST_RECORD";
    try {
      // B8 (budget spec §2.9): the interim swap's owner record comes BEFORE the
      // run's first job is queued, so a run on the swapped roster never runs
      // without it. `startRun` committed its own transaction on the lease
      // client (the content-provision role for a server principal, which holds
      // no grant on the table), so the record goes on the runtime pool. A
      // failure records the run FAILED (RUN_SETUP_FAILED:COST_RECORD) and
      // reaches the asker as their error, exactly like every other setup step.
      if (substitutedAt !== null) {
        await this.#recordRosterSubstitution(runId, substitutedAt);
        setupStep = "MEMORY_QUESTION";
      }
      // A20: the role assignment is pinned beside the run (core.run_role_assignment,
      // append-only) the moment the run exists and BEFORE its work is queued, so no
      // runner can claim a scorecard-admitted run without it. core.run is never
      // updated. No scorecard: nothing is pinned and the runner keeps today's seats.
      // Paid plans S1a: a setup step after B8's swap record, so a failed pin
      // records the run FAILED (RUN_SETUP_FAILED:MODEL_ASSIGNMENT).
      if (modelAssignment !== undefined) {
        setupStep = "MODEL_ASSIGNMENT";
        await insertRunRoleAssignment(this.pool, {
          runId,
          // A plain copy: the writer takes a JSON object, and a copy of the
          // assignment is assignable to it whether RoleAssignment is a type or
          // an interface.
          assignment: { ...modelAssignment.assignment },
          strength: modelAssignment.appliedStrength,
          steppedDown: modelAssignment.steppedDown
        });
        setupStep = "MEMORY_QUESTION";
      }
      // Role rotation (spec 2026-10-11): the four roles are pinned beside the run (core.run_role_rotation,
      // append-only) BEFORE its work is queued, so no runner can claim a rotated debate without them. A failed
      // pin records the run FAILED (RUN_SETUP_FAILED:ROLE_ROTATION). No rotation: nothing is pinned.
      // Opener rotation (spec 2026-10-11 Part 2, option B): the opener is the pin's first eligible entry.
      if (roleRotation !== undefined) {
        setupStep = "ROLE_ROTATION";
        await insertRunRoleRotation(this.pool, { runId, ...rotationPinFields(roleRotation) });
        setupStep = "MEMORY_QUESTION";
      }
      // V4 start step, Task 35 (spec 2026-11-03 §4.2): a debate admitted with shape receipt v2 seals the paths the person
      // chose BEFORE its work is queued, so no runner claims it without them (a failure records the run FAILED:
      // RUN_SETUP_FAILED:START_PATHS), then keeps its purpose lines (logged, never failing it). Otherwise nothing here.
      if (start !== null && principal.kind === "server" && isShapeReceiptV2(envelopeBasis)) {
        setupStep = "START_PATHS";
        await sealStartPathsAtSetup({ runId, ownerRef: principal.ownerRef, start, store: settings.startPaths,
          purposeLines: settings.purposeLines, pool: this.pool });
        setupStep = "MEMORY_QUESTION";
      }
      await this.#serve.recordMemoryQuestion({
        runId,
        questionLine: ask.question_line,
        callerScope: session.caller_scope,
        askerScope: session.asker_id,
        asOf: ask.as_of,
        policyVersion: settings.registerVersion,
        ...(settings.memoryPullPolicy === undefined ? {} : { pullPolicy: settings.memoryPullPolicy })
      }, ownership);
      setupStep = "WORK_QUEUE";
      const workItemId=await this.#work.enqueue({
        runId,
        ...firstRunJob(runId),
        nodeSet: []
      });
      // The job is READY: the next ask's estimate holds this debate from here on.
      await previewAdmissionLock?.release();
      setupStep = "DISPATCH";
      try {
        await this.dispatcher.dispatch({ runId, workItemId });
      } catch (error) {
        // Side-by-side C4: the routed dispatcher already closed the job (RELEASE_NOT_SERVED) and wrote the waiver; the
        // asker reads QUEUED, the debate page says it did not start, and no DISPATCH failure is recorded over it.
        if (!(error instanceof ReleaseNotServedError)) throw error;
      }
    } catch (error) {
      await this.#recordRunSetupFailure(runId, setupStep);
      throw startFailedWithRun(error, runId);
    }
    return modelAssignment === undefined
      ? { run_ref: runId, status: "QUEUED", ...appliedField }
      : {
          run_ref: runId,
          status: "QUEUED",
          model_strength_applied: modelAssignment.appliedStrength,
          model_strength_stepped_down: modelAssignment.steppedDown,
          ...appliedField
        };
    } finally {
      await previewAdmissionLock?.release();
    }
  }

  /**
   * Never masks the asker's error. If the failure cannot be recorded either —
   * most likely the same outage — the run keeps reading QUEUED, so the one
   * line that names it goes to the operator's log (ids and codes only).
   */
  async #recordRunSetupFailure(
    runId: string, step: RecordedSetupCode
  ): Promise<void> {
    const reason = `RUN_SETUP_FAILED:${step}`;
    try {
      const closed = await this.#work.recordSetupFailure({ runId, ...firstRunJob(runId), reason });
      // 0254: its failure row, once the FAILED write has committed (never throws).
      if (closed !== null) await recordSetupFailureRow(this.pool, { runId, workItemId: closed, reason });
    } catch (recordError) {
      console.error(JSON.stringify(Object.freeze({
        event: "api.run.setup_failure_unrecorded",
        runId,
        reason,
        diagnostic: apiOperationalErrorDiagnostic(recordError)
      })));
    }
  }

  /**
   * The interim coarse fit's owner record (reason PERSON; R-2's one writer).
   * Every cost substitution is a row (budget spec §2.9), so a failure is NOT
   * swallowed: the caller records the run FAILED before its first job exists.
   * `executor` is the room decision's transaction when a room decides.
   */
  async #recordRosterSubstitution(runId: string, recordedAt: Date, executor?: PoolClient): Promise<void> {
    const swap = Object.freeze({
      runId,
      callSiteKey: "ASK:roster",
      plannedProviderRef: "roster:premium",
      usedProviderRef: "roster:free",
      reason: "PERSON" as const,
      recordedAt
    });
    if (executor === undefined) await this.#substitutions.record(swap);
    else await this.#substitutions.record(swap, executor);
  }

  async unlinkMemoryLink(answerId: string, session: Session, ownership: RunOwnershipAccess): Promise<{ readonly memory_link_id: string; readonly state: "UNLINKED" } | null> {
    const result = await this.#serve.unlinkMemoryForAnswer(answerId, ownership, `asker:${session.asker_id}`);
    return result === null ? null : Object.freeze({ memory_link_id: result.memoryLinkId, state: "UNLINKED" });
  }

  /**
   * Budget spec 2026-09-28 §2.7 with the paid-plans spec §2.4.2 (B6b) — THE ASK
   * WITH A ROOM. The owner's lease is taken FIRST and covers the whole decision,
   * so one person's two tabs can never both see "nothing waiting". Inside it:
   *  1. the plan tier's own check, then the room without locks — a question that
   *     may not even wait is refused before any vendor is probed;
   *  2. the ask's own checks and panel discovery, exactly as today;
   *  3. under the site's day lock and the person's lock, the room again, and in
   *     that SAME transaction the run's place in line and why it waits (WAIT), or
   *     its hold and charge scope and THEN its first job (START) — the job queued
   *     on the decision's transaction as its last statement (`enqueueOn`: the one
   *     shared sequence row it takes is held until COMMIT, so nothing may follow
   *     it), so the job commits with what counts it or not at all.
   * The run input is the one `submit` builds, kept apart so today's path stays
   * byte-for-byte what it is for every composition without a room.
   * Side-by-side spec §13 (S10): `settings` is the ask's own (`submit` read the active version once; this method never
   * reads it again), so the room's question, both evaluations and the run all come from that one version.
   * B8 (spec 2026-09-29 §2.3.4, §2.6 item 7; A5): `ask` may carry the interim
   * cheaper roster (`substitutedAt` set), and `plannedAsk` is the plan's own
   * ask. Only a START runs on the swapped roster, with its owner record in the
   * decision's transaction. A question that WAITs is created from `plannedAsk`
   * and the plan's own admission, so it waits on its plan's roster and
   * settings: B7b's PLAN_CHANGED guard sees it as premium, and the waker starts
   * it on that roster (Q-11: the waker does not re-pick).
   * Final review Part 1b, Important 2: a refused cheaper roster never stops a
   * question its plan's own roster can run. When the swapped ask is refused
   * (a Free-roster model is unavailable) and the plan's own is not, the swap is
   * dropped: no substitution is recorded, and the precheck is taken again and
   * the decision made for the plan's own ask and settings class, so the
   * question starts (CLOSE) or waits on its own roster (A5).
   * Paid plans S2 (spec §2.6; A5): with a VALID scorecard the picker plans the
   * debate inside the person's room as the precheck measured it, at the instant
   * the debate would start; a question previewed to WAIT is also planned for NOW,
   * and a locked START pins that plan. A START's hold opens with the pinned
   * plan's figure.
   * V4 start step, Task 35: `start` is `submit`'s (`startOfAsk`); both evaluations price it, and a run admitted with shape
   * receipt v2 seals its paths and lines (START_PATHS) on START and WAIT alike, before the memory question.
   */
  async #submitWithRoom(
    settings: RunCreationSettings,
    ask: AskRequest,
    plannedAsk: AskRequest,
    session: Session,
    principal: AskPrincipal,
    ownership: RunOwnershipAccess,
    room: AskRoomPort,
    substitutedAt: Date | null,
    shapePlan: DebateShapePlanKey,
    questionLanguageLock: QuestionLanguageLock | null,
    settingsUnavailable: boolean,
    digRun: boolean,
    start: AskStart | null,
    fundingBasis?: FundingBasis,
    digLevel?: number,
    chosenRunId?: string,
    rootResult?: true,
    onPage?: true,
    openPoint?: DugOpenPoint
  ): Promise<AskAccepted> {
    if (!Object.hasOwn(PLAN_TIER_ROSTERS, ask.plan_tier as string)) {
      throw new AskRefusal(new TypedDomainError("ASK_PLAN_TIER_INVALID", "The plan tier must be free or premium"));
    }
    // Side-by-side spec §13 (S10): the room estimates the question with its version's estimator (`estimatorFor`). S11: the
    // locked decision re-checks that this release has passed that version (SWITCHING if not); a version this API could
    // not load (`settingsUnavailable`, ruling R47) is held SWITCHING, so the ask waits in line on the site version.
    const unavailable = settingsUnavailable ? { settingsUnavailable: true as const } : {};
    // As on the direct path (`submit`): the dig's stored member, made before admission. A swap to the Free AIs changes neither it nor the dig's parent.
    const digMember = digAskContractMember(ask, { rootHasEndGame: rootResult === true, onPage: onPage === true, policy: settings.debateShapePolicy ?? null, openPoint });
    const digReadsOwnExamples = "dig_end_game" in digMember;
    // The expected figure's choices for this ask, as GET /v1/asks/room derives them for the same choices: a debate's start or a dig,
    // the web depth its receipt would read at (`webSitesForAsk`, this site's search gate), and where its paths come from.
    const expectedChoices = start === null ? {} : { expected: expectedChoicesOfAsk(settings, ask, shapePlan, start, digRun, digLevel, rootResult) };
    // V4 start step, Task 37: the room estimates a path debate for the start's paths (the person's, or the default width).
    const question = Object.freeze({ access: ownership, registerVersion: settings.registerVersion, settingsClass: runSettingsClassOfAsk(ask,settings.previewProviderTestConfig,shapePlan,start?.shape.paths), ...unavailable, ...expectedChoices, ...(fundingBasis === undefined ? {} : {fundingBasis}) });
    const admissionPool = principal.kind === "server"
      ? this.#serverAskAdmissionPool : this.#legacyAskAdmissionPool;
    let createdRunId: string | undefined;
    let setupStep: RunSetupStep = "ADMISSION_RELEASE";
    let outcome: RoomOutcome;
    // A20 (S1a): the assignment the decision pinned, read after the lease; a holder, so
    // the closure's assignment is never narrowed away by the compiler.
    // S2: it is the plan the decision actually pinned — the wake plan, or the plan for NOW.
    // 0243 (`storedExpected`): the expected figure as stored with the hold or the place in line. A room read before Start and this ask can
    // measure a kind differently (it reached five finished runs in between, or a run of it ended); the stored figure is the one that holds
    // from Start on, so the ask answers it, and the page shows it from then on (here, then GET /v1/runs/:id `quota_expected`).
    const pinned: { assignment?: AdmittedModelAssignment; personRoomTight?: boolean; storedExpected?: RunQuotaExpected | null } = {};
    try {
      outcome = await withOwnerAskAdmissionLease(admissionPool, ownership, async (lease) => {
        // S2: the room's unlocked first look measured the person's windows; the
        // picker plans for the room at the instant this debate would start.
        const preview = await room.precheck(question);
        // B8 (A5): the locked decision may still say WAIT (the site's day, the
        // line, or a person window that turned FULL after the coarse fit's
        // unlocked read), and a waiting question keeps its plan's ask. So when
        // the roster was swapped, the plan's own admission is taken here too,
        // still outside the decision's locks (the provider probe is cached
        // within probeFreshnessMs). Both refusals are kept as values, not
        // thrown: the plan's matters only if the decision says WAIT, and the
        // swapped one only if the plan's own roster cannot run either. Without
        // a swap `plannedAsk` is `ask`, and so is its evaluation. (S2: a swap
        // happens only on the roster path, which reads no person room.)
        let startAsk = ask;
        let swappedAt = substitutedAt;
        let decisionQuestion = question;
        let swappedEvaluation = await evaluationOrRefusal(settings, ask, personRoomOf(preview), shapePlan, start?.shape ?? null, null, digReadsOwnExamples);
        let plannedEvaluation = substitutedAt === null
          ? swappedEvaluation
          : await evaluationOrRefusal(settings, plannedAsk, null, shapePlan, start?.shape ?? null, null, digReadsOwnExamples);
        if (swappedAt !== null && swappedEvaluation instanceof AskRefusal && !(plannedEvaluation instanceof AskRefusal)) {
          // Important 2: the cheaper roster cannot run, the plan's own can. Drop the swap.
          startAsk = plannedAsk;
          swappedAt = null;
          swappedEvaluation = plannedEvaluation;
          decisionQuestion = Object.freeze({ access: ownership, registerVersion: settings.registerVersion, settingsClass: runSettingsClassOfAsk(plannedAsk,settings.previewProviderTestConfig,shapePlan,start?.shape.paths), ...unavailable, ...expectedChoices, ...(fundingBasis === undefined ? {} : {fundingBasis}) });
          await room.precheck(decisionQuestion);
        }
        if (swappedEvaluation instanceof AskRefusal) {
          // Migration 0294: its AIs cannot be reached, and the page can show the wait: the question waits for them, on its plan's own ask
          // and AIs, as every question that waits. Anything else this ask is refused for, it is refused for now.
          const wanted = principal.kind === "server" && !settingsUnavailable ? aisWaitOfRefusal(swappedEvaluation, ask) : null;
          const waitsForAis = wanted !== null && await settings.waitingAis?.offered() === true ? wanted : null;
          // Asked to wait on the notice, where waiting is not offered: the notice again would lead nowhere.
          if (wanted === "ONE_COMPANY" && waitsForAis === null) {
            throw new AskRefusal(new TypedDomainError("ASK_PLAN_TIER_MODEL_UNAVAILABLE", "ASK_PLAN_TIER_MODEL_UNAVAILABLE"));
          }
          const waiting = waitsForAis === null ? null : await evaluationAskingNoAi(settings, plannedAsk, shapePlan, start?.shape ?? null);
          if (waitsForAis === null || waiting === null || waiting instanceof AskRefusal) throw swappedEvaluation;
          startAsk = plannedAsk;
          swappedAt = null;
          swappedEvaluation = waiting;
          decisionQuestion = Object.freeze({ access: ownership, registerVersion: settings.registerVersion, settingsClass: runSettingsClassOfAsk(plannedAsk,settings.previewProviderTestConfig,shapePlan,start?.shape.paths), ...expectedChoices, ...(fundingBasis === undefined ? {} : {fundingBasis}), waitsForAis });
        }
        if (swappedAt !== null && plannedEvaluation instanceof AskRefusal && principal.kind === "server" && aisWaitOfRefusal(plannedEvaluation, ask) !== null
          && await settings.waitingAis?.offered() === true) {
          // Only the lighter AIs answer: a wait for the person's quota or the site's day is taken on the plan's own, which the waker looks at.
          plannedEvaluation = await evaluationAskingNoAi(settings, plannedAsk, shapePlan, start?.shape ?? null) ?? plannedEvaluation;
        }
        const startEvaluation = swappedEvaluation;
        const decided = await room.decide(decisionQuestion, async ({ admission, estimateMicros, expected, now, tx, waitsForAis }): Promise<RoomOutcome> => {
          // B8 (A5, spec §2.3.4): only a START runs on the swapped roster. A
          // question that WAITs is stored on its plan's roster and settings.
          // Nothing is written yet, so a refusal of the plan's own admission
          // rolls the decision back and no run exists.
          const keepsPlan = swappedAt !== null && admission.kind === "WAIT";
          const runAsk = keepsPlan ? plannedAsk : startAsk;
          // S2: the preview said WAIT and the LOCKED decision starts it after all: the plan
          // made for NOW, never one sized for a window that has not reset yet.
          const chosen: PlannedAskAdmission = admission.kind === "START" && startEvaluation.ifStartsNow !== undefined
            ? startEvaluation.ifStartsNow
            : startEvaluation;
          const evaluated: PlannedAskAdmission | AskRefusal = keepsPlan ? plannedEvaluation : chosen;
          if (evaluated instanceof AskRefusal) throw evaluated;
          // Ruling L-SHAPED-ONLY (final review I2): the lock is stored only when the admission this run is created
          // from minted a shape receipt; a run with no shape stores today's guess and today's ask contract.
          const storedLanguageLock = (evaluated.envelopeBasis.shape ?? null) === null ? null : questionLanguageLock;
          const argumentLanguage = runLanguageOf(storedLanguageLock, ask.question_line);
          await this.#liveness.recordQuery(ask.question_line, ownership, new Date(ask.as_of));
          const runId = await this.#runs.startRun({
            questionLine: runAsk.question_line,
            argumentLanguageTag: argumentLanguage.tag,
            argumentLanguageName: argumentLanguage.nameEn,
            principal,
            sessionId: session.session_id,
            callerScope: session.caller_scope,
            asOf: new Date(runAsk.as_of),
            askerRiskTier: runAsk.risk_tier,
            effectiveRiskTier: evaluated.risk.effectiveRiskTier,
            tierSource: evaluated.risk.tierSource,
            tierProvenanceRef: evaluated.risk.tierProvenanceRef,
            compositionBudgetTier: runAsk.composition_budget_tier,
            planTier: runAsk.plan_tier,
            depthParams: runAsk.depth_params,
            discoveredPanel: evaluated.discoveredPanel,
            strangerSampleRate: settings.strangerSampleRate,
            envelopeBasis: evaluated.envelopeBasis,
            registerVersion: settings.registerVersion,
            releaseKey: settings.releaseKey,
            // Security review F2 (0171): a dig's run is marked in the statement that creates it, START or WAIT alike.
            ...(digRun ? { digRun: true as const } : {}),
            ...(digRun && chosenRunId !== undefined ? { runId: chosenRunId } : {}),
            batteryVersion: settings.batteryVersion,
            askContract: {
              decision_scope: runAsk.decision_scope,
              steering_presets: runAsk.steering_presets,
              steering_annotations: runAsk.steering_annotations,
              critic_unavailable_cap: evaluated.criticUnavailableCap,
              ...questionLanguageAskContractMember(storedLanguageLock),
              // V4 start step, Task 35: the carry-on box, on receipt v2 only, when asked (never on a dig).
              ...startAskContractMember(start, evaluated.envelopeBasis),
              ...digMember,
              ...ownExamplesAskContractMember(evaluated.envelopeBasis, "dig_end_game" in digMember)
            },
            batteryRows: createInitialBatteryRows({ settlementWatchHandle: settings.settlementWatchHandle })
          }, lease.client);
          createdRunId = runId;
          // Preview incident 2026-10-22 — NO WRITE ON `tx` THAT NAMES THE NEW RUN BEFORE THE MEMORY QUESTION. Any
          // row on `tx` referencing core.run (a foreign key) holds the new run's row FOR KEY SHARE until the decision
          // commits, and the memory question below runs in its OWN transaction on another connection, locking that
          // row FOR UPDATE (core.lock_owned_live_runs). Written in the other order, the request waits for itself until
          // statement_timeout cancels it (RUN_SETUP_FAILED:MEMORY_QUESTION). So every `tx` write about the run — B8's
          // swap record, the place in line, the hold, the charge scope, the first job — comes after it.
          // A20 x PR #33 (S1a): the pin is a setup step here too, for START and WAIT
          // alike and before the first job, so no runner can claim or wake a
          // scorecard-admitted run without its assignment, and a failed pin records
          // MODEL_ASSIGNMENT. B8's swap record (COST_RECORD, on `tx`, START only) comes
          // after the memory question (see above). The assignment is `evaluated`'s, the admission the run was created
          // from: after an interim swap a WAIT keeps the plan's own (B8, A5), so a
          // waiting question keeps its plan's roster, settings and models together.
          if (evaluated.modelAssignment !== undefined) {
            setupStep = "MODEL_ASSIGNMENT";
            await insertRunRoleAssignment(this.pool, {
              runId,
              assignment: { ...evaluated.modelAssignment.assignment },
              strength: evaluated.modelAssignment.appliedStrength,
              steppedDown: evaluated.modelAssignment.steppedDown
            });
            pinned.assignment = evaluated.modelAssignment;
          }
          // Role rotation (spec 2026-10-11 Part 4): the same setup step for START and WAIT alike, before the
          // hold, the place in line and the first job. The pick is `evaluated`'s, the admission the run was
          // created from; a WAIT keeps it, and the waker starts the run on it without picking again.
          if (evaluated.roleRotation !== undefined) {
            setupStep = "ROLE_ROTATION";
            await insertRunRoleRotation(this.pool, { runId, ...rotationPinFields(evaluated.roleRotation) });
          }
          // V4 start step, Task 35: the chosen paths and the purpose lines, for START and WAIT alike, as on today's path
          // (`sealStartPathsAtSetup`). Never on `tx`: the run committed on the lease client and the seal writes through its
          // own pool, so nothing here holds the run's row before the memory question (preview incident 2026-10-22, above).
          if (start !== null && principal.kind === "server" && isShapeReceiptV2(evaluated.envelopeBasis)) {
            setupStep = "START_PATHS";
            await sealStartPathsAtSetup({ runId, ownerRef: principal.ownerRef, start, store: settings.startPaths,
              purposeLines: settings.purposeLines, pool: this.pool });
          }
          pinned.personRoomTight = admission.kind === "START" && evaluated.personRoomTight === true;
          setupStep = "MEMORY_QUESTION";
          await this.#serve.recordMemoryQuestion({
            runId,
            questionLine: ask.question_line,
            callerScope: session.caller_scope,
            askerScope: session.asker_id,
            asOf: ask.as_of,
            policyVersion: settings.registerVersion,
            ...(settings.memoryPullPolicy === undefined ? {} : { pullPolicy: settings.memoryPullPolicy })
          }, ownership);
          if (admission.kind === "WAIT") {
            setupStep = "WAITING_LINE";
            await room.enterWait(tx, runId, now);
            // 0243: what the person was shown, stored with the run's place in line (its start holds the same high member).
            if (expected !== undefined) pinned.storedExpected = await room.recordExpected?.(tx, runId, expected) ?? null;
            return Object.freeze({
              kind: "WAIT" as const, runId, waitsUntil: admission.waitsUntil, scope: admission.worstScope,
              waitsFor: admission.waitsFor ?? null, cause: admission.cause ?? null, ...(waitsForAis === undefined ? {} : { waitsForAis })
            });
          }
          if (swappedAt !== null) {
            // B8 (budget spec §2.9): the interim swap's owner record, in the room
            // decision's own transaction, after the memory question (preview
            // incident 2026-10-22, above). It commits with the run's hold (START),
            // or not at all; a failure rolls the decision back and records the
            // run FAILED (RUN_SETUP_FAILED:COST_RECORD). A WAIT, or a swap
            // dropped because the cheaper roster cannot run, swapped nothing.
            setupStep = "COST_RECORD";
            await this.#recordRosterSubstitution(runId, swappedAt, tx);
          }
          setupStep = "ROOM_HOLD";
          // S2: the chosen plan's figure when the picker planned the run (its estimate, or
          // the run maximum when it could not make one); B6b's settings-class estimate otherwise.
          // A START never keeps the plan's ask, so `evaluated` is S2's `chosen` here.
          await room.openStart(tx, { runId, access: ownership, heldMicros: evaluated.pickedHoldMicros ?? estimateMicros, now });
          // 0243: what the person was shown before Start, stored with the hold, so the page shows this figure from now on.
          if (expected !== undefined) pinned.storedExpected = await room.recordExpected?.(tx, runId, expected) ?? null;
          // LAST: nothing may follow the first job inside the decision (see RunSetupStep).
          setupStep = "WORK_QUEUE";
          const workItemId = await this.#work.enqueueOn(tx, { runId, ...firstRunJob(runId), nodeSet: [] });
          return Object.freeze({ kind: "START" as const, runId, workItemId });
        });
        // The decision committed: what can still fail inside the lease is its release.
        setupStep = "ADMISSION_RELEASE";
        return decided;
      });
    } catch (error) {
      if (createdRunId !== undefined) await this.#recordRunSetupFailure(createdRunId, setupStep);
      if (error instanceof AskAlreadyWaitingError) throw startFailedWithRun(new AskAlreadyWaitingRefusal(error), createdRunId);
      if (error instanceof AskWaitingLimitError) throw startFailedWithRun(new AskRefusal(error), createdRunId);
      if (error instanceof TypedDomainError && error.code === "OWNER_PRIVATE_HISTORY_SCAN_SATURATED") {
        throw startFailedWithRun(new AskRefusal(error), createdRunId);
      }
      throw startFailedWithRun(error, createdRunId);
    }
    const decidedFields = {
      ...(pinned.assignment === undefined ? {} : {
        model_strength_applied: pinned.assignment.appliedStrength,
        model_strength_stepped_down: pinned.assignment.steppedDown
      }),
      ...(pinned.storedExpected === undefined || pinned.storedExpected === null ? {} : { quota_expected: pinned.storedExpected })
    };
    if (outcome.kind === "WAIT") {
      // Final fix wave S8b: a wait the hold alone decided (a switch, or the version not passed: SWITCHING; the site's cap:
      // SITE_BUSY; the person's share of its places: PERSON_BUSY) names that cause, not the day's scope it never
      // measured; any other wait names its scope, as before.
      // A wait for AIs names that (AIS_BUSY, AIS_ONE_COMPANY).
      console.info(JSON.stringify(Object.freeze(outcome.waitsForAis !== undefined
        ? { event: "api.ask.waiting", runId: outcome.runId, cause: `AIS_${outcome.waitsForAis}` } : outcome.cause === null
        ? { event: "api.ask.waiting", runId: outcome.runId, scope: outcome.scope }
        : { event: "api.ask.waiting", runId: outcome.runId, cause: outcome.cause })));
      return Object.freeze({
        run_ref: outcome.runId,
        status: "WAITING" as const,
        waits_until: outcome.waitsUntil.toISOString(),
        waiting_scope: outcome.scope,
        ...(outcome.waitsFor === null ? {} : { waits_for: outcome.waitsFor }),
        ...(outcome.waitsForAis === undefined ? {} : { waits_for_ais: outcome.waitsForAis }),
        ...decidedFields
      });
    }
    try {
      await this.dispatcher.dispatch({ runId: outcome.runId, workItemId: outcome.workItemId });
    } catch (error) {
      // Side-by-side C4: a send the run's release no longer serves already closed the job and wrote the waiver: QUEUED.
      if (!(error instanceof ReleaseNotServedError)) {
        await this.#recordRunSetupFailure(outcome.runId, "DISPATCH");
        throw startFailedWithRun(error, outcome.runId);
      }
    }
    // A5: nothing fitted the person's room at any strength, and it started on the cheapest choice (content-free: ids only).
    if (pinned.personRoomTight === true) {
      console.info(JSON.stringify(Object.freeze({ event: "api.ask.person_room_tight", runId: outcome.runId })));
    }
    return Object.freeze({ run_ref: outcome.runId, status: "QUEUED" as const, ...decidedFields });
  }

  /**
   * Budget spec 2026-09-28 §2.7 (B7b) — ONE TICK OF THE WAITING LINE. Only the
   * runs worth trying, oldest first, page after page from a cursor; every
   * person-recorded run too until one tick of this process has read the whole
   * line. At most one run per person per tick. A run that now fits is started
   * as `submit` starts one — its first job (`firstRunJob`) queued on the start's
   * own transaction, then dispatch — and a dispatch that fails records it FAILED
   * (`RUN_SETUP_FAILED:DISPATCH`, PR #33). A premium question whose owner is now
   * on Free is recorded FAILED (`RUN_SETUP_FAILED:PLAN_CHANGED`) and leaves the
   * line. The tick stops at the first run the site's day cannot hold, because
   * nobody after it fits the day (side-by-side C8: likewise at a busy site or on
   * a release that is not current); a run whose own person is full is skipped. A
   * start that throws wrote nothing and stays in line for the next tick. Then
   * (final review Part 1b, Important 4) the started runs whose first job was
   * never handed to a runner are handed over again (`#redispatchStalledStarts`).
   * On the private preview (Step 1) both start or hand over only the team's runs, or with
   * asks open any account's (`#previewTeamRuns`): an outsider's is recorded FAILED
   * (`RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY`) and counted failed; with no team listed
   * nothing is started, handed over or failed. Ids and counts only.
   * Side-by-side spec §4, O3 (plan C task C11): a run another release admitted is never started on its own row. The
   * room answers NEEDS_READMISSION, writing nothing; `#startReadmitted` plans it under this release and asks again
   * under the owner's lease, and a START writes a NEW run that supersedes it (dispatched as `outcome.runId`). A plan
   * that is NOT_NOW, or made for a billing plan no longer in force, skips it (it keeps its place); a choice this release
   * no longer offers records it FAILED (`RUN_SETUP_FAILED:CHOICE_UNAVAILABLE`: "please ask again"); a START that fails
   * after the new row committed records the new run FAILED (`RUN_SETUP_FAILED:READMISSION`) and the old run waits on.
   * C11 review: a new row whose START never committed and was never recorded FAILED (the process died in between) is
   * recorded FAILED by a later tick, under the owner's lease (`#closeUnstartedReadmissions`), so the debate is never
   * stranded; and a START that committed is never recorded FAILED when only the lease's release fails afterwards.
   * Side-by-side spec §13 (C14, Task S13): a run stamped with a version that is not the active one is re-admitted the
   * same way, onto the active version, decided inside its START only (the room reads the pointer on the START's own
   * transaction; nothing is re-admitted at a tick whose room stays closed). Each tick first asks the reader for the
   * active version (`#observeSettingsVersion`); a new one makes this tick sweep every person once (`everyPerson`).
   */
  async wakeWaitingRuns(): Promise<WaitingLineTick> {
    const line = this.settings.waitingLine;
    if (line === undefined) {
      return Object.freeze({ waiting: 0, started: 0, skipped: 0, failed: 0, stopped: false, redispatched: 0 });
    }
    await this.#observeSettingsVersion();
    const everyPerson = !this.#wakeSweptEveryPerson;
    const persons = new Set<string>();
    let waiting = 0;
    let started = 0;
    let skipped = 0;
    let failed = 0;
    let stopped = false;
    let after: WaitingRunCursor | null = null;
    // Migration 0294: after the line itself, the runs that wait for AIs, which hold nobody back. `ais` is this tick's one look at the gates;
    // null: nobody looks, and those runs are started as the others are.
    const ais = await this.#aisPass();
    const everyWait = ais === null && this.settings.waitingAis !== undefined;
    let waitForAis = false;
    /** `out`: a start that is only a try is out, so until the next look every other try waits. */
    const tries = { out: false };
    const looked = new Set<string>();
    while (!stopped) {
      const page: ReadonlyArray<WaitingRun> = waitForAis ? await line.aisCandidates?.({ after }) ?? [] : await line.wakeCandidates({ after, everyPerson, ...(everyWait ? { waitsForAis: true } : {}) });
      if (page.length === 0) {
        if (waitForAis || ais === null) break;
        this.#wakeSweptEveryPerson = true;
        waitForAis = true;
        after = null;
        continue;
      }
      const team = await this.#previewTeamRuns(page.map((run) => run.runId));
      for (const run of page) {
        after = Object.freeze({ waitingSince: run.waitingSince, runId: run.runId });
        // Found in this tick to wait for AIs: looked at already.
        if (looked.has(run.runId)) continue;
        looked.add(run.runId);
        waiting += 1;
        // Step 1: on the preview only the team's runs start; an outsider's leaves the line FAILED.
        if (team === PREVIEW_TEAM_UNSET) {
          skipped += 1;
          continue;
        }
        if (team !== null && !team.has(run.runId)) {
          failed += 1;
          await this.#refusePreviewOutsider(run.runId);
          continue;
        }
        const person = run.ownerRef === null ? `legacy:${run.legacyAskerId ?? ""}` : `owner:${run.ownerRef}`;
        if (persons.has(person)) {
          skipped += 1;
          continue;
        }
        // Side-by-side C11: the first job of the run that starts — the waiting run, or the new run re-admitting it.
        const enqueue = (tx: PoolClient, runId: string) => this.#work.enqueueOn(tx, { runId, ...firstRunJob(runId), nodeSet: [] });
        // How far a re-admission got: its new row committed (the orphan path), its START committed (C11 review).
        const readmitted: ReadmissionProgress = {};
        let outcome: WaitingStart<string>;
        const standingOf = async (look: WaitingAisPass): Promise<AisStanding> => {
          const standing = await this.#aisStanding(run, look);
          return standing === "TRY" && tries.out ? "BUSY" : standing;
        };
        try {
          // A run that still waits for AIs is only asked whether they are back; now and then the room looks at it whole, so a plan that changed,
          // a month that filled or a public debate that went is found while the AIs are away too.
          let standing: AisStanding = waitForAis && ais !== null ? await standingOf(ais) : "NOT_LOOKED";
          if (standing === "BUSY" && ais?.wholeLookDue(run.reasonAt) === false) {
            skipped += 1;
            continue;
          }
          persons.add(person);
          outcome = ais === null ? await line.startWaiting(run, enqueue) : await line.startWaiting(run, enqueue, undefined, standing);
          if (outcome.kind === "LOOK_AT_AIS" && ais !== null) {
            standing = await standingOf(ais);
            outcome = await line.startWaiting(run, enqueue, undefined, standing);
          }
          // It started as a try, or another one is still out.
          if (standing === "TRY" && (outcome.kind === "STARTED" || outcome.kind === "WAITS_FOR_AIS")) tries.out = true;
          if (outcome.kind === "NEEDS_READMISSION") {
            const second = await this.#startReadmitted(run, outcome, line, enqueue, readmitted, ais, standing, tries);
            // NOT_NOW, or a plan made for another billing plan (S13: or settings version) than the one now in force: the
            // run keeps its place.
            if (second === null || second.kind === "NEEDS_READMISSION") {
              skipped += 1;
              continue;
            }
            outcome = second;
          }
        } catch (error) {
          if (readmitted.startedRunId !== undefined) {
            // C11 review, Minor 3: the START committed — the new run supersedes the old one, with its hold and its
            // READY first job — and only the owner lease's release failed (as `#submitWithRoom`'s ADMISSION_RELEASE
            // step: the decision committed, what can still fail inside the lease is its release). Recording it FAILED
            // would end the debate, since the old run no longer waits; #redispatchStalledStarts hands its job over
            // once it stalls.
            failed += 1;
            console.error(JSON.stringify(Object.freeze({
              event: "api.wait.readmission_release_failed", runId: run.runId, newRunId: readmitted.startedRunId,
              diagnostic: apiOperationalErrorDiagnostic(error)
            })));
            continue;
          }
          if (readmitted.runId !== undefined) {
            // Side-by-side C11, the orphan path: the new row committed and the START did not. It never runs (FAILED;
            // 0123 frees the old run for the next tick), and the old run, untouched, keeps its place in line.
            failed += 1;
            await this.#recordRunSetupFailure(readmitted.runId, "READMISSION");
            console.error(JSON.stringify(Object.freeze({
              event: "api.wait.readmission_failed", runId: run.runId, newRunId: readmitted.runId,
              diagnostic: apiOperationalErrorDiagnostic(error)
            })));
            continue;
          }
          // Side-by-side C11: 0123 refused the re-admission before anything was written — another one of this run is
          // pending or alive (TAKEN; one whose START never committed was just recorded FAILED under the lease, so the
          // next tick re-admits), the run no longer waits (INVALID), its owner's account is no longer active
          // (OWNER_GONE) — or the run was superseded while this start waited for its lock. Not this tick's to start.
          if (error instanceof TypedDomainError && READMISSION_SKIPS.has(error.code)) {
            skipped += 1;
            console.info(JSON.stringify(Object.freeze({ event: "api.wait.readmission_skipped", runId: run.runId, code: error.code })));
            continue;
          }
          failed += 1;
          console.error(JSON.stringify(Object.freeze({
            event: "api.wait.start_failed", runId: run.runId, diagnostic: apiOperationalErrorDiagnostic(error)
          })));
          continue;
        }
        // Side-by-side C8: a busy site (its cap of debates) or a release that is not current holds back every run
        // after this one too, so the pass ends here, as for a full site's day. Side-by-side spec §13 (S11, ruling R11):
        // so does a start on a version this release has not passed (SWITCHING too).
        if (outcome.kind === "SITE_FULL" || outcome.kind === "SITE_BUSY" || outcome.kind === "SWITCHING") {
          stopped = true;
          break;
        }
        if (outcome.kind === "FUNDING_FAILED") {
          failed+=1;await this.#recordRunSetupFailure(run.runId,"FUNDING_ENDED");continue;
        }
        if (outcome.kind === "PLAN_CHANGED") {
          failed += 1;
          await this.#recordRunSetupFailure(run.runId, "PLAN_CHANGED");
          continue;
        }
        // Side-by-side C11: one of its choices is no longer offered, or (0279) the settings a dig was asked with. It never started and used none of the person's
        // allowance; the debate page says so and asks them to ask again (CHOICE_GONE).
        if (outcome.kind === "ASK_AGAIN") {
          failed += 1;
          await this.#recordRunSetupFailure(run.runId, "CHOICE_UNAVAILABLE");
          continue;
        }
        // 0279: the public debate, or the person's private copy of it, that this dig was pressed on is not there for it any more.
        // It never started and used none of the person's allowance.
        if (outcome.kind === "DIG_PLACE_GONE") {
          failed += 1;
          await this.#recordRunSetupFailure(run.runId, DIG_PLACE_GONE_CODES[outcome.place]);
          continue;
        }
        if (outcome.kind !== "STARTED") {
          skipped += 1;
          continue;
        }
        if (outcome.runId !== run.runId) {
          console.info(JSON.stringify(Object.freeze({ event: "api.wait.readmitted", runId: run.runId, newRunId: outcome.runId })));
        } else if (readmitted.startedRunId !== undefined) {
          console.info(JSON.stringify(Object.freeze({ event: "api.wait.handed_over", runId: run.runId })));
        }
        try {
          await this.dispatcher.dispatch({ runId: outcome.runId, workItemId: outcome.value });
          started += 1;
          console.info(JSON.stringify(Object.freeze({ event: "api.wait.started", runId: outcome.runId })));
        } catch (error) {
          failed += 1;
          // Side-by-side C4: the job already carries RELEASE_NOT_SERVED (and the run its waiver); no DISPATCH over it.
          if (error instanceof ReleaseNotServedError) {
            logReleaseNotServed(error);
            continue;
          }
          await this.#recordRunSetupFailure(outcome.runId, "DISPATCH");
        }
      }
    }
    if (!stopped) this.#wakeSweptEveryPerson = true;
    const redispatched = await this.#redispatchStalledStarts();
    const tick: WaitingLineTick = Object.freeze({ waiting, started, skipped, failed, stopped, redispatched });
    if (waiting > 0 || redispatched > 0) console.info(JSON.stringify(Object.freeze({ event: "api.wait.tick", ...tick })));
    return tick;
  }

  /** Migration 0294: this tick's look at the gates, on the active settings; null where nothing can wait for AIs, or a gate does not clear its own count. */
  async #aisPass(): Promise<WaitingAisPass | null> {
    if (this.settings.waitingAis === undefined) return null;
    const { settings } = await askSettingsOf(this.settings);
    if (validatePreviewProviderTestConfig(settings.previewProviderTestConfig) === undefined) return null;
    const pass = this.settings.waitingAis.pass(settings.previewBudgetGate);
    return await pass.inUse() ? pass : null;
  }

  /**
   * Whether the AIs of a waiting run can be reached, on the panel and the receipt it was admitted with. When this release has them no more, a
   * debate can only start as a new one on the plan's own AIs, so those are looked at before anything is planned; a dig, and a run that is back in line, are closed either way.
   */
  async #aisStanding(run: WaitingRun, ais: WaitingAisPass): Promise<AisStanding> {
    const admission = await readWaitingRunAdmission(this.pool, run.runId);
    if (admission === null) return "READY";
    const standing = await ais.standing(admission);
    if (standing !== "GONE" || admission.dig || run.backInLine === true) return standing;
    const { settings } = await askSettingsOf(this.settings);
    const roster = previewPlanTierRosters(validatePreviewProviderTestConfig(settings.previewProviderTestConfig), PLAN_TIER_ROSTERS)[run.planTier ?? "premium"];
    return await ais.reachable(this.settings.waitingAis?.lineUp(roster) ?? []) ? "GONE" : "BUSY";
  }

  /**
   * Side-by-side spec §13 (C14, Task S13) — THE WAKER OBSERVES AN ACTIVATION. The reader's answer (cached for a second;
   * the site version while the pointer is empty) is compared with the last one this waker saw; a change clears the
   * full-sweep mark, once per observed change. Advisory only: which version a run starts on is decided by its START,
   * on its own transaction. A failed read changes nothing (the reader keeps and logs its last good value; only a first
   * read can fail, and the boot made it). Without the reader nothing is observed: one version, as before.
   */
  async #observeSettingsVersion(): Promise<void> {
    const source = this.settings.admissionSettings;
    if (source === undefined) return;
    let version: number;
    try {
      version = await source.activeSettingsVersion();
    } catch {
      return;
    }
    if (version === this.#wakeObservedSettingsVersion) return;
    this.#wakeObservedSettingsVersion = version;
    this.#wakeSweptEveryPerson = false;
  }

  /**
   * Side-by-side spec §4, O3 (Q1 → a; plan C task C11) — PHASE TWO OF A RE-ADMISSION, for a run another release admitted
   * that the room would start (`NEEDS_READMISSION`, nothing written). Outside every lock, the old run's stored ask is
   * read and planned under this release (`planReadmission`; its evaluation is the only place a probe may run, and only
   * here, after the room said START), inside the person's room exactly as `#submitWithRoom` plans an ask
   * (`personRoomOf(preview)`, the room phase one measured under the lock: C11 review), so the picker can step down to
   * fit it. NOT_NOW, or a run with no stored ask any more, answers null: the run keeps its place. Otherwise the owner's
   * lease is taken FIRST, as `#submitWithRoom` takes it (then the room's spend lock), and the room is asked again with
   * the plan; `#readmit` writes the new run only if the room still says START.
   * C11 review (controller ruling 2026-10-22): under that lease no START of this person is in flight, so a re-admission
   * of this run whose START never committed is an orphan, closed FAILED (`#closeUnstartedReadmissions`) — a legacy
   * asker's before the room is asked (it provisions no key, so nothing refuses it), an owner's when 0123 refuses TAKEN
   * because of it (the run is then skipped; the next tick re-admits it).
   */
  async #startReadmitted(
    run: WaitingRun,
    first: Extract<WaitingStart<string>, { kind: "NEEDS_READMISSION" }>,
    line: AskWaitingLinePort,
    enqueue: (tx: PoolClient, runId: string) => Promise<string>,
    readmitted: ReadmissionProgress,
    ais: WaitingAisPass | null,
    looked: AisStanding,
    tries: { out: boolean }
  ): Promise<WaitingStart<string> | null> {
    const stored = await this.#runs.readStoredAsk(run.runId);
    if (stored === null) return null;
    const personRoom = first.preview === undefined ? null : personRoomOf(first.preview);
    // Side-by-side spec §13 (S10, S13): a re-admission is planned, and its new run stamped, on the settings of ONE
    // version read through the ask's own per-version path (`askSettingsOf` = `admissionSettingsFor(active)`), the version
    // `#readmit` stamps and the room's START re-checks and estimates with (`registerVersion` below). While the pointer is
    // empty that is this release's site version: today's re-admission, byte for byte. Should the START read another
    // active version on its own transaction (an activation in between), it plans again (NEEDS_READMISSION: skipped).
    // S11 (ruling R47): a version this API cannot load starts nothing; the run keeps its place, as for NOT_NOW — so a
    // run stamped with the site version is never started on it while the active version cannot be loaded (R49).
    const { settings, settingsUnavailable } = await askSettingsOf(this.settings);
    if (settingsUnavailable) {
      console.info(JSON.stringify(Object.freeze({ event: "api.wait.readmission_not_now", runId: run.runId, code: ADMISSION_SETTINGS_UNSUPPORTED })));
      return null;
    }
    // V4 start step, Task 39 (spec 2026-11-03 §4.2): the paths the waiting run's person chose (null: none, or no store
    // composed) are planned with it, the start priced only where the start step runs for that person on this version
    // (`startStepWidthsFor`, submit's one v2 predicate; an owner's encrypted run is the signed-in person's).
    const startPaths = settings.startPaths === undefined ? null : await settings.startPaths.readStartPaths(run.runId);
    // What only the waiting run's own receipt carries: the sign its person gave to start on one company, and the count of attackers it
    // started with. Whichever way it starts, the thing its person asked for is never dropped silently (`planReadmission`).
    const { oneCompanySigned, startedAttackers } = await readWaitingReceiptFacts(this.pool, run.runId);
    const choices = {
      stored, planId: first.planId, settings, startPaths, startedAttackers,
      startWidths: (shapePlan: DebateShapePlanKey) => startStepWidthsFor({ policy: settings.debateShapePolicy ?? null,
        scorecardInForce: settings.modelPicker?.scorecard.state === "VALID", serverPrincipal: stored.contentEncrypted && run.ownerRef !== null }, shapePlan),
      // Intent first, part 3a, Task 7: the waiting run's lines (the ones the new run is given), so its end game's attackers are priced again.
      ...(stored.contentEncrypted && run.ownerRef !== null && settings.purposeLines !== undefined
        ? { readPurposeLines: () => openPurposeLinesOf(this.pool, run.ownerRef!, run.runId) } : {})
    };
    const handover = await this.#planHandover(run, settings, choices, first.sameRun === true);
    const plan = handover.kind !== "NOT_CARRIED" ? handover : await planReadmission({
      ...choices,
      // Migration 0294: where the waker looks at the gates itself, it asks no AI here either (each look would send every AI one more call).
      evaluate: async (ask, shapePlan, start) => (ais === null ? null : await evaluationAskingNoAi(settings, ask, shapePlan, start ?? null))
        ?? evaluationOrRefusal(settings, ask, personRoom, shapePlan, start ?? null),
      ...(oneCompanySigned ? { oneCompanySigned: true } : {})
    });
    if (plan.kind === "NOT_NOW") {
      console.info(JSON.stringify(Object.freeze({ event: "api.wait.readmission_not_now", runId: run.runId, code: plan.code })));
      return null;
    }
    // A debate handed over runs on the panel it was looked at on; one admitted again may have other AIs, so those are looked at now.
    let standing = ais === null ? undefined : looked;
    if (plan.kind === "READMIT" && ais !== null) {
      standing = await ais.standing(Object.freeze({ panel: plan.evaluation.discoveredPanel, receipt: plan.evaluation.envelopeBasis,
        storyTier: plan.ask.composition_budget_tier, rotated: plan.evaluation.roleRotation !== undefined }));
      if (standing === "BUSY" || standing === "GONE" || (standing === "TRY" && tries.out)) {
        console.info(JSON.stringify(Object.freeze({ event: "api.wait.readmission_not_now", runId: run.runId, code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" })));
        return null;
      }
    }
    const principal = readmissionPrincipalOf(run, stored);
    const admissionPool = principal.kind === "readmitted-owner" ? this.#serverAskAdmissionPool : this.#legacyAskAdmissionPool;
    return withOwnerAskAdmissionLease(admissionPool, accessOfWaitingRun(run), async (lease) => {
      // Before a hand-over too: once the run itself has started, nothing else would ever close a re-admission of it left by a crash.
      if (principal.kind === "legacy" || plan.kind === "HAND_OVER") await this.#closeUnstartedReadmissions(run.runId);
      try {
        const outcome = await line.startWaiting(run, enqueue, {
          plan,
          // S11, S13: the START re-checks that this release has passed the version the new run is stamped with, that it
          // is still the active one, and estimates the new run's hold at it.
          registerVersion: settings.registerVersion,
          // The room never asks an ASK_AGAIN plan for a run.
          createRun: plan.kind === "READMIT"
            ? () => this.#readmit(settings, run, plan, principal, lease, readmitted)
            : () => Promise.reject(new TypeError("ASK_ROOM_READMISSION_WITHOUT_PLAN"))
        }, standing);
        if (standing === "TRY" && (outcome.kind === "STARTED" || outcome.kind === "WAITS_FOR_AIS")) tries.out = true;
        // The START committed (edge, hold, first job): from here only the lease's release can throw.
        if (outcome.kind === "STARTED") readmitted.startedRunId = outcome.runId;
        // Said only when the room closes the run on it, not at each tick a full room keeps it waiting.
        if (outcome.kind === "ASK_AGAIN" && plan.kind === "ASK_AGAIN" && plan.code !== undefined) {
          console.info(JSON.stringify(Object.freeze({ event: "api.wait.readmission_ask_again", runId: run.runId, code: plan.code })));
        }
        return outcome;
      } catch (error) {
        if (error instanceof TypedDomainError && error.code === "RUN_READMISSION_TAKEN") {
          await this.#closeUnstartedReadmissions(run.runId);
        }
        throw error;
      }
    });
  }

  /**
   * Migration 0279: whether the waiting run itself starts in this release (`planWaitingHandover`), asked before a re-admission is planned.
   * Only a signed-in person's run another release admitted, under a release 0143's record can name; NOT_CARRIED for every other, which is
   * re-admitted as before. A debate is also not carried while a scorecard picks the seats: a new admission picks them. `sameRun`: a dig, or a
   * run that is back in line, that cannot be carried is closed, never re-admitted.
   */
  async #planHandover(
    run: WaitingRun, settings: RunCreationSettings,
    choices: Omit<Parameters<typeof planWaitingHandover>[0], "admission" | "offered" | "evaluate">, sameRun: boolean
  ): Promise<WaitingHandoverPlan> {
    // No new run may take the place of one that is back in line, whatever keeps it from being carried.
    const notCarried: WaitingHandoverPlan = Object.freeze({ kind: run.backInLine === true ? "ASK_AGAIN" : "NOT_CARRIED" });
    if (!choices.stored.contentEncrypted || run.ownerRef === null || run.releaseKey === settings.releaseKey || !releaseTakesHandovers(settings.releaseKey)) {
      return notCarried;
    }
    if (!sameRun && settings.modelPicker?.scorecard.state === "VALID") return notCarried;
    const admission = await readWaitingRunAdmission(this.pool, run.runId);
    const tier = choices.stored.planTier;
    if (admission === null || tier === null) return notCarried;
    const roster = previewPlanTierRosters(validatePreviewProviderTestConfig(settings.previewProviderTestConfig), PLAN_TIER_ROSTERS)[tier];
    const plan = await planWaitingHandover({
      ...choices, admission,
      offered: settings.waitingAis?.lineUp(roster) ?? roster.map((model_id) => ({ model_id })),
      evaluate: (panel, oneCompany) => evaluateCarriedRun(settings, panel, oneCompany)
    });
    return sameRun && plan.kind === "NOT_CARRIED" ? Object.freeze({ kind: "ASK_AGAIN" }) : plan;
  }

  /**
   * Side-by-side C11 review (controller ruling 2026-10-22) — A WAITING RUN'S RE-ADMISSIONS WHOSE START NEVER
   * COMMITTED, recorded FAILED (RUN_SETUP_FAILED:READMISSION). Called only under the old run's owner ask-admission lease, where no
   * START of that person is in flight, so every run 0123 lists (`listUnstartedReadmissions`: no edge, no work item) is
   * one the process left when it died between the new row and its START, or whose FAILED record never landed. Recording
   * it frees the old run (0123's prepare then no longer refuses TAKEN). Never throws: a failed read is logged and read
   * again under a later tick's lease; a failed record is logged by `#recordRunSetupFailure`. Ids only.
   */
  async #closeUnstartedReadmissions(oldRunId: string): Promise<void> {
    let orphans: readonly string[];
    try {
      orphans = await this.#runs.listUnstartedReadmissions(oldRunId);
    } catch (error) {
      console.error(JSON.stringify(Object.freeze({
        event: "api.wait.readmission_orphans_unread", runId: oldRunId, diagnostic: apiOperationalErrorDiagnostic(error)
      })));
      return;
    }
    for (const orphan of orphans) {
      console.info(JSON.stringify(Object.freeze({
        event: "api.wait.readmission_orphan", runId: oldRunId, newRunId: orphan
      })));
      await this.#recordRunSetupFailure(orphan, "READMISSION");
    }
  }

  /**
   * Side-by-side C11 — THE NEW RUN of a re-admission, written as `#submitWithRoom` writes a new run, on the same pools:
   * the row under this release (`startReadmittedRun` on the owner's lease client: the content-provision login for an
   * owner's encrypted run), then the model assignment and the role rotation the plan's evaluation pinned, then the
   * memory question under the old run's asker and caller scope. No liveness query is recorded: this is not a new ask.
   * `readmitted.runId` is set the moment the row commits, so a failure after it — a failed pin included — records the
   * new run FAILED (RUN_SETUP_FAILED:READMISSION) in the waker's catch, and the error is rethrown.
   * Side-by-side spec §13 (S10): `settings` is the one version `#startReadmitted` planned on; the row's register version
   * and the memory question's policy version are that version's.
   */
  async #readmit(
    settings: RunCreationSettings,
    run: WaitingRun,
    plan: Extract<ReadmissionPlan, { kind: "READMIT" }>,
    principal: ReadmissionPrincipal,
    lease: OwnerAskAdmissionLease,
    readmitted: ReadmissionProgress
  ): Promise<string> {
    const evaluation = plan.evaluation;
    const language = readmittedArgumentLanguage(plan);
    const runId = await this.#runs.startReadmittedRun({
      fromRunId: run.runId,
      principal,
      questionLine: plan.ask.question_line,
      argumentLanguageTag: language.tag,
      argumentLanguageName: language.nameEn,
      asOf: new Date(plan.ask.as_of),
      askerRiskTier: plan.ask.risk_tier,
      effectiveRiskTier: evaluation.risk.effectiveRiskTier,
      tierSource: evaluation.risk.tierSource,
      tierProvenanceRef: evaluation.risk.tierProvenanceRef,
      compositionBudgetTier: plan.ask.composition_budget_tier,
      planTier: plan.ask.plan_tier,
      depthParams: plan.ask.depth_params,
      discoveredPanel: evaluation.discoveredPanel,
      strangerSampleRate: settings.strangerSampleRate,
      envelopeBasis: evaluation.envelopeBasis,
      registerVersion: settings.registerVersion,
      releaseKey: settings.releaseKey,
      batteryVersion: settings.batteryVersion,
      askContract: readmittedAskContract(plan),
      batteryRows: createInitialBatteryRows({ settlementWatchHandle: settings.settlementWatchHandle })
    }, lease.client);
    readmitted.runId = runId;
    if (evaluation.modelAssignment !== undefined) {
      await insertRunRoleAssignment(this.pool, {
        runId,
        assignment: { ...evaluation.modelAssignment.assignment },
        strength: evaluation.modelAssignment.appliedStrength,
        steppedDown: evaluation.modelAssignment.steppedDown
      });
    }
    if (evaluation.roleRotation !== undefined) {
      await insertRunRoleRotation(this.pool, { runId, ...rotationPinFields(evaluation.roleRotation) });
    }
    // V4 start step, Task 39: a path debate (receipt v2) keeps the waiting run's chosen paths, sealed again under the new
    // run's key, then its purpose lines, both before the memory question, through the store's and the API's own pools
    // (never the room's transaction). A copy that does not find what the plan read throws: the new run FAILED (READMISSION).
    if (plan.start !== null && principal.kind === "readmitted-owner" && isShapeReceiptV2(evaluation.envelopeBasis)) {
      await keepStartForReadmission({ plan, fromRunId: run.runId, toRunId: runId, ownerRef: principal.ownerRef,
        store: settings.startPaths, purposeLines: settings.purposeLines, pool: this.pool });
    }
    await this.#serve.recordMemoryQuestion({
      runId,
      questionLine: plan.ask.question_line,
      callerScope: plan.stored.callerScope,
      askerScope: plan.stored.askerId,
      asOf: plan.ask.as_of,
      policyVersion: settings.registerVersion,
      ...(settings.memoryPullPolicy === undefined ? {} : { pullPolicy: settings.memoryPullPolicy })
    }, accessOfWaitingRun(run));
    return runId;
  }

  /**
   * Final review Part 1b, Important 4 — A STARTED RUN NOBODY HANDED TO A
   * RUNNER. A started run's hold counts while its first job is READY or
   * CLAIMED (budget spec §2.6), so a job committed with its hold but never
   * dispatched — the API stopped between the decision's commit and the
   * dispatch, or the dispatch failed and so did its FAILED write — would keep
   * the hold counting on every later day and window until some runner
   * restarted. Each tick hands such a job (READY past `STALLED_START_SECONDS`,
   * `listStalledStarts`) to the job system again, as the runner's start-up
   * reconciliation re-dispatches READY work. A second dispatch runs the debate
   * ONCE: a runner claims the job by its id only while it is READY or its claim
   * has lapsed, FOR UPDATE SKIP LOCKED (`WorkItemRepository.claimById`), so the
   * dispatch that loses finds nothing to run. This process hands the same job
   * over at most once per bound, so a job that only waits in the job system's
   * queue is not dispatched again every minute. A failed dispatch is logged and
   * tried on a later tick; it never records the run FAILED, since the job may
   * already be on its way. Ids, codes and counts only.
   */
  async #redispatchStalledStarts(): Promise<number> {
    const stalled = await this.#work.listStalledStarts({ olderThanSeconds: STALLED_START_SECONDS, limit: 100 });
    const listed = new Set(stalled.map((job) => job.workItemId));
    for (const workItemId of [...this.#redispatchedAt.keys()]) {
      if (!listed.has(workItemId)) this.#redispatchedAt.delete(workItemId);
    }
    let redispatched = 0;
    const team = stalled.length === 0 ? null : await this.#previewTeamRuns(stalled.map((job) => job.runId));
    for (const job of stalled) {
      // Step 1: on the preview an outsider's job is never handed over; it is recorded FAILED.
      if (team === PREVIEW_TEAM_UNSET) continue;
      if (team !== null && !team.has(job.runId)) {
        await this.#refusePreviewOutsider(job.runId);
        continue;
      }
      const nowMs = Date.now();
      const last = this.#redispatchedAt.get(job.workItemId);
      if (last !== undefined && nowMs - last < STALLED_START_SECONDS * 1_000) continue;
      try {
        await this.dispatcher.dispatch({ runId: job.runId, workItemId: job.workItemId });
      } catch (error) {
        // Side-by-side C4: the run's release no longer serves it; the dispatcher closed what it could. Counted nowhere.
        if (error instanceof ReleaseNotServedError) {
          logReleaseNotServed(error);
          continue;
        }
        console.error(JSON.stringify(Object.freeze({
          event: "api.wait.redispatch_failed", runId: job.runId, diagnostic: apiOperationalErrorDiagnostic(error)
        })));
        continue;
      }
      this.#redispatchedAt.set(job.workItemId, nowMs);
      redispatched += 1;
      console.info(JSON.stringify(Object.freeze({ event: "api.wait.redispatched", runId: job.runId })));
    }
    return redispatched;
  }

  /**
   * Step 1 review fix (2026-10-08) — THE TEAM RULE FOR RUNS ALREADY IN THE SYSTEM. The
   * waker and the stalled-start re-dispatch start or hand over existing runs without
   * passing POST /v1/asks, so on the private preview each asks this first. Off the
   * preview: `null`, no rule and no read (nothing changes). An empty team: UNSET, and the
   * callers start and hand over nothing but fail nothing either, so a team list the
   * operator forgot never destroys the team's own runs. Otherwise the ids of the runs a
   * team member owns: the owner is the run's latest ownership event, else its `owner:`
   * asker id (core.run_waiting_v's rule); a legacy asker's run has none and is never the
   * team's. One read per call, on the runtime pool, which already resolves owner refs.
   * With asks open (PREVIEW_ASKS_OPEN_TO) the ids of the runs any account owns, by the same owner rule.
   */
  async #previewTeamRuns(runIds: readonly string[]): Promise<ReadonlySet<string> | typeof PREVIEW_TEAM_UNSET | null> {
    if (validatePreviewProviderTestConfig(this.settings.previewProviderTestConfig) === undefined) return null;
    // Asks open to every signed-in account: the runs any account owns start, and a legacy asker's run, which no
    // account owns, is still recorded FAILED, as the routes still refuse a session without a user id.
    if (this.settings.previewAsksOpen === true) {
      if (runIds.length === 0) return new Set();
      const accountRuns = await this.pool.query<{ run_id: string }>(PREVIEW_ACCOUNT_RUNS_SQL, [[...runIds]]);
      return new Set(accountRuns.rows.map((row) => row.run_id));
    }
    const teamUserIds = this.settings.previewTeamUserIds ?? [];
    if (teamUserIds.length === 0) return PREVIEW_TEAM_UNSET;
    if (runIds.length === 0) return new Set();
    const result = await this.pool.query<{ run_id: string }>(
      PREVIEW_TEAM_RUNS_SQL,
      [[...runIds], [...teamUserIds]]
    );
    return new Set(result.rows.map((row) => row.run_id));
  }

  /** Step 1: an outsider's existing run on the preview is recorded FAILED and never dispatched (ids and codes only). */
  async #refusePreviewOutsider(runId: string): Promise<void> {
    console.info(JSON.stringify(Object.freeze({ event: "api.wait.preview_team_only", runId })));
    await this.#recordRunSetupFailure(runId, PREVIEW_TEAM_ONLY);
  }

  async readAnswer(answerId: string, _session: Session, version: number | undefined, ownership: RunOwnershipAccess): Promise<Answer | null> {
    const answer = await this.#serve.readAnswerProjection(answerId, ownership, version);
    return answer === null ? null : withOwnChangesOnly(answer);
  }

  readRunFound(runId: string): Promise<readonly RunFoundPage[]> {
    return this.#serve.readRunFound(runId);
  }

  /** V4 start step, Task 57c (0165): the person's own debate only (its latest owner); a legacy asker's: none. */
  /** How many AI calls the person's own debate made, and what for (packages/serve run-calls.ts). */
  readRunCalls(runId: string, ownership: RunOwnershipAccess): Promise<RunCalls | null> {
    return this.#serve.readRunCallsProjection(runId, ownership);
  }

  /** What the person's own list knows of a page of their runs (packages/serve run-totals.ts readOwnRunListFacts). */
  readOwnRunListFacts(runIds: readonly string[], ownership: RunOwnershipAccess): Promise<ReadonlyMap<string, OwnRunListFacts>> {
    return this.#serve.readOwnRunListFactsProjection(runIds, ownership);
  }

  async readRunQuotaUsed(runId: string, ownership: RunOwnershipAccess): Promise<RunQuotaUsed | null> {
    return ownership.ownerRef === null ? null : readRunQuotaUsed(this.pool, { ownerRef: ownership.ownerRef, runId });
  }

  async readRunAnswer(runId: string, _session: Session, ownership: RunOwnershipAccess): Promise<Answer | null> {
    const answer = await withRewriteCompanies(this.pool,
      await withMainAnswerCompanies(this.pool, runId, ownership, await this.#serve.readRunAnswerProjection(runId, ownership)));
    // V4 start step, Task 58 (item wait-f16): the part a ticked carry-on debate is running once its answer is served (the digs, then the
    // report), so the line under the question stays on the map until the report is ready. Never on an R22 answer (no branches).
    if (answer === null || answer.branches?.carry_on_to_report !== true) return answer;
    const part = await this.#carryOnPartOf(answer.run_ref, true, ownership.ownerRef);
    return part === null ? answer : { ...answer, carry_on_part: part };
  }

  async readRun(runId: string, _session: Session, ownership: RunOwnershipAccess, read?: Readonly<{ withOneCompany?: false }>): Promise<RunProjection | null> {
    const stored = await this.#runs.readLoadingProjection(runId, ownership);
    if (stored === null) return null;
    const run = stored.state === "QUEUED" && (await this.#backInLine([runId])).has(runId) ? { ...stored, state: "WAITING" as const } : stored;
    // Budget spec §2.7: a waiting run's expected start. The room keeps it per run for a short window (thirty
    // seconds, or until the waker's next tick) so a page polling this read does not recompute it every poll (P4-G).
    let waitsUntil: Date | null = null;
    let waitsFor: WaitsFor | null = null;
    let waitsForAis: AisWait | null = null;
    if (run.state === "WAITING") {
      // With no room composed nothing would ever start it. B6b's boot refuses a
      // hosted register without the band while any run waits, so this is a
      // bypassed rule, said by name — never a start time that keeps moving.
      const room = this.settings.room;
      if (room === undefined) {
        throw new TypedDomainError("WAITING_LINE_REQUIRES_BAND", "A run waits but no room is composed to start it");
      }
      // A run the line no longer lists (its owner's account is not active: suspended or
      // age-frozen) keeps the next tick.
      const expected = await room.expectedStart(runId);
      waitsUntil = expected?.waitsUntil ?? nextWholeMinute(new Date());
      // Final review Part 1b, Important 1: the person's own running debates are all it waits for.
      waitsFor = expected?.waitsFor ?? null;
      waitsForAis = expected?.waitsForAis ?? null;
    }
    return RunProjectionSchema.parse({
      run_ref: run.runRef,
      question_line: run.questionLine,
      state: run.state,
      terminal_reason: run.terminalReason,
      hold_until: run.holdUntil?.toISOString() ?? null,
      argument_language: runArgumentLanguage(run.argumentLanguage),
      ...(waitsUntil === null ? {} : { waits_until: waitsUntil.toISOString() }),
      ...(waitsFor === null ? {} : { waits_for: waitsFor }),
      ...(waitsForAis === null ? {} : { waits_for_ais: waitsForAis }),
      // V4 start step, Task 58: a path debate's paths, each path's progress and the part a carry-on debate is running; none on R22.
      ...await this.#runPaths(runId, run.state, ownership),
      // V4 start step, Task 75c (owner answer Q15, 5 Nov): the level the debate was asked at, which its map page shows; none when it
      // was asked without one (the page reads the default, as today).
      ...await this.#readingLevelOf(runId),
      // Only AIs from one company take part, as the page shows it (the owner's rule for later digs, `readOneCompanyShown`): a first
      // debate's from its receipt and its digs that served, a dig's from its own receipt; read at each read, never stored.
      ...(read?.withOneCompany === false ? {} : await readCompaniesShown(this.pool, runId))
    });
  }

  /** What AIs of another company checked in a run one company's AIs wrote; the caller has made its own check of the reader. */
  readRunOtherCompanyChecked(runId: string): Promise<OtherCompanyChecked | null> {
    return readOtherCompanyChecked(this.pool, runId);
  }

  /** Whether a run's own receipt says one company (its `one_company` member); false for a run with no such member, or no row. */
  readRunOneCompany(runId: string): Promise<boolean> {
    return readRunReceiptOneCompany(this.pool, runId);
  }

  /** The one-company fact as the run's page shows it (`readOneCompanyShown`): a first debate's notes drop once a several-company dig served. */
  readRunOneCompanyShown(runId: string): Promise<boolean> {
    return readOneCompanyShown(this.pool, runId);
  }

  /**
   * Task 75c: the run's own reading level, as its stored depth_params keep it (read after the owner check above; the level is no
   * content, so no lease). A stored value that is not a level reads as none.
   */
  async #readingLevelOf(runId: string): Promise<Pick<RunProjection, "reading_level">> {
    const result = await this.pool.query<{ reading_level: unknown }>(
      "SELECT depth_params->>'readingLevel' AS reading_level FROM core.run WHERE run_id = $1", [runId]);
    const level = ReadingLevelSchema.safeParse(result.rows[0]?.reading_level);
    return level.success ? { reading_level: level.data } : {};
  }

  /**
   * V4 start step, Task 58 (spec 2026-11-03 §2 items 7 and 8; items map-d2, wait-d1, journey-f1, wait-f16; owner card "Carry-on", "Show it
   * from the start"): what the owner's run read of a path debate adds, after the read's own owner check. The paths are read before their
   * progress, so a set the runner records between the two reads shows for one read as paths still being chosen, never as paths without
   * their progress; while the paths are not named, their progress is [] whatever was read after. A ticked debate whose paths are not named
   * yet is on its answer from the first read, from its own stored ask contract (Task 35's member, opened only then; Task 57b). A debate
   * that failed carries nothing on. An R22 debate gets none of these members.
   */
  async #runPaths(runId: string, state: RunLoadingProjection["state"], ownership: RunOwnershipAccess):
    Promise<Pick<RunProjection, "branches" | "path_progress" | "carry_on_part" | "answer_step">> {
    const branches = await this.#serve.readRunBranches(runId, ownership);
    const progress = await this.#serve.readRunPathProgress(runId, ownership);
    if (progress === null) return {};
    const runSettled = state === "SETTLED";
    if (branches === null) {
      const asked = state !== "FAILED" && !runSettled && ownership.ownerRef !== null && await this.#askedCarryOn(runId);
      const part = carryOnPartOf({ carryOnToReport: asked, runSettled, mark: "NONE", report: "NONE" });
      return { path_progress: [], ...(part === "ANSWER" ? { carry_on_part: part } : {}) };
    }
    const part = state === "FAILED" || !branches.carry_on_to_report ? null : await this.#carryOnPartOf(runId, runSettled, ownership.ownerRef);
    // The end game, stage 1: every path done and the debate still running, its answer is being written, then checked.
    const answering = state !== "FAILED" && !runSettled && branches.paths.every((path) => path.state !== "LOOKING");
    const step = answering ? await this.#serve.readRunAnswerStep(runId, ownership) : null;
    return { branches, path_progress: [...progress], ...(part === null ? {} : { carry_on_part: part }), ...(step === null ? {} : { answer_step: step }) };
  }

  /** Task 57b: whether the person ticked the carry-on box at Start, from the run's own stored ask contract (`startAskContractMember`). */
  async #askedCarryOn(runId: string): Promise<boolean> {
    try {
      return (await this.#runs.readStoredAsk(runId))?.askContract.carry_on_to_report === true;
    } catch (error) {
      if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return false;
      throw error;
    }
  }

  /**
   * Task 58: the part a ticked carry-on debate is running (`carryOnPartOf`). While it runs, its answer, with nothing more read; once it
   * settled, from Task 53a's carry-on mark and the person's newest report version. A legacy asker's debate never carries on.
   */
  async #carryOnPartOf(runId: string, runSettled: boolean, ownerRef: string | null): Promise<CarryOnPart | null> {
    if (ownerRef === null) return null;
    if (!runSettled) return carryOnPartOf({ carryOnToReport: true, runSettled, mark: "NONE", report: "NONE" });
    const mark = await new PostgresPathProgressRepository(this.pool).readCarryOnMark(runId);
    return carryOnPartOf({ carryOnToReport: true, runSettled, mark, report: await this.#carryOnReportOf(ownerRef, runId) });
  }

  /**
   * Task 58: the person's newest report version, codes and counts only (no content opened). A public debate's from its report versions
   * (decision 13: the author's press is the debate's public report; Task 53a's counts and the page's copies), a private one's from the
   * person's investigation read, as GET /v1/runs/{id}/investigation reads it.
   */
  async #carryOnReportOf(ownerRef: string, runId: string): Promise<CarryOnReportState> {
    const tree = await new PublicTreeOfRunReader(this.pool).readTreeOfRun(runId);
    if (tree !== null && tree.dig_update_id === null) {
      const counts = await new PostgresOwnClosingsReader(this.pool).countPublicReports(ownerRef, tree.publication_ref);
      const onPage = (await new PostgresPublicPageRepository(this.pool).readReports(tree.publication_ref)).length;
      return carryOnReportOfPublic({ counts, onPage });
    }
    return carryOnReportOfInvestigation(await new PostgresInvestigationReportRepository(this.pool).read(ownerRef, runId));
  }

  async readAnswerIndex(_session: Session, limit: number, offset: number, ownership: RunOwnershipAccess): Promise<AnswerIndex> {
    const index = await this.#serve.readAnswerIndex(ownership, limit, offset);
    const back = await this.#backInLine(index.open_runs.filter((run) => run.state === "QUEUED").map((run) => run.run_ref));
    if (back.size === 0) return index;
    return { ...index, open_runs: index.open_runs.map((run) => back.has(run.run_ref) ? { ...run, state: "WAITING" as const } : run) };
  }

  /** 0294: of these runs, none of which has a job, those that started once and are back in line: they wait, like any other in it. */
  async #backInLine(runIds: readonly string[]): Promise<ReadonlySet<string>> {
    return this.settings.waitingAis === undefined ? new Set() : new RunWaitRepository(this.pool).backInLine(runIds);
  }

  async readSynthesisChecks(answerId: string, _session: Session, ownership: RunOwnershipAccess): Promise<readonly {
    answer_version: number; verdict: SynthesisVerdict; categories: readonly SynthesisCheckCategory[]; checked_at: string
  }[]> {
    const answer = await this.#serve.readAnswerProjection(answerId, ownership);
    if (answer === null) return [];
    const repository = new SynthesisCheckRepository(this.pool);
    if (await repository.runRemovedByCheck(answer.run_ref)) return [];
    const records = await repository.readRecords({
      runId: answer.run_ref, answerId, maxVersion: answer.answer_version
    });
    const texts = await readSynthesisTexts(answer.answer_version, async (version) => version === answer.answer_version
      ? answer : this.#serve.readAnswerProjection(answerId, ownership, version)) ?? new Map<number, string | null>();
    return [...texts.keys()].flatMap((version) => {
      const text = texts.get(version);
      const selected = verdictOfRecord(records, (origin) => texts.get(origin) === text);
      return selected === null ? [] : [{
        answer_version: version, verdict: selected.verdict,
        categories: selected.categories, checked_at: selected.checkedAt.toISOString()
      }];
    });
  }

  readExportableVersions(runId: string, ownership: RunOwnershipAccess): Promise<ReadonlySet<string>> {
    return this.#serve.readExportableVersions(runId, ownership);
  }

  /**
   * Side-by-side C9: `core.resolve_run_ref` (0123 §4; EXECUTE for the API's runtime role) on the runtime pool, through
   * @debateai/db's `resolveRunRef` (`SELECT core.resolve_run_ref($1::uuid)::text`, typed refusals) — the newest run of a
   * re-admitted debate, the id itself when nothing superseded it. It reads no ownership: every caller hands the result
   * to an owner-gated read, and a re-admission keeps the debate's owner.
   */
  resolveRunRef(runId: string): Promise<string> {
    return resolveRunRef(this.pool, runId);
  }

  /**
   * Side-by-side C14: `core.run.release_key` (0123 §1) on the runtime pool. Called only after an owner-gated read of the
   * same run failed its contract parse; the key names a release, never the debate's content, so it reads no ownership.
   */
  async readRunReleaseKey(runId: string): Promise<string | null> {
    const result = await this.pool.query<{ release_key: string }>(
      "SELECT identity.run_release_now(run_id) AS release_key FROM core.run WHERE run_id = $1::uuid", [runId]
    );
    return result.rows[0]?.release_key ?? null;
  }

  /** Side-by-side C14: the release of the run that answered (`serve.answer.run_id`), every version alike. */
  async readAnswerReleaseKey(answerId: string): Promise<string | null> {
    const result = await this.pool.query<{ release_key: string }>(
      `SELECT identity.run_release_now(run.run_id) AS release_key FROM serve.answer AS answer JOIN core.run AS run ON run.run_id = answer.run_id
        WHERE answer.answer_id = $1::uuid LIMIT 1`, [answerId]
    );
    return result.rows[0]?.release_key ?? null;
  }

  readInspection(answerId: string, _session: Session, version: number | undefined, ownership: RunOwnershipAccess): Promise<Inspection | null> {
    return this.#serve.readInspectionProjection(answerId, ownership, version);
  }

  readLedgerDigest(answerId: string, _session: Session, ownership: RunOwnershipAccess): Promise<ExecutionLedgerDigest | null> {
    return this.#serve.readExecutionLedgerDigest(answerId, ownership);
  }

  readNode(answerId: string, nodeId: string, _session: Session, ownership: RunOwnershipAccess): Promise<Node | null> {
    return this.#serve.readNodeProjection(answerId, nodeId, ownership);
  }

  recordInvestigation(answerId: string, gapRef: string, userInput: string | null, _session: Session, ownership: RunOwnershipAccess): Promise<InvestigationAccepted | null> {
    return this.#serve.recordInvestigationRequest({ answerId, gapRef, ownership, userInput });
  }

  async readDeployment(session: Session): Promise<Deployment> {
    const registerVersion = this.settings.registerVersion;
    if (!Number.isSafeInteger(registerVersion) || registerVersion < 1) {
      throw new TypedDomainError("DEPLOYMENT_REGISTER_UNAVAILABLE", "No sealed V3 deployment register exists");
    }
    const [rows, scorecards, ledger] = await Promise.all([
      this.pool.query<{ row_key: string; value_json: unknown; source_ref: string }>(
        `SELECT row_key, value_json, source_ref FROM register.register_row
         WHERE register_version=$1 ORDER BY row_key`, [registerVersion]
      ),
      this.pool.query<{
        model_id: string; model_version: string; provider: string; task_class: string; metric: string;
        value: number | null; basis: Deployment["scorecards"][number]["basis"];
        derivation_hash: string; strategy_source_ref: string; as_of: Date;
      }>(
        `SELECT DISTINCT ON (model_id, model_version, provider, task_class, metric)
                model_id, model_version, provider, task_class, metric, value, basis,
                derivation_hash, strategy_source_ref, as_of
         FROM scorecard.scorecard_cell
         ORDER BY model_id, model_version, provider, task_class, metric, derivation_version DESC`
      ),
      this.pool.query<{
        task_class: string; model_id: string; model_version: string; provider: string; routing_decision_id: string;
      }>(
        `SELECT assignment.task_class,assignment.model_id,assignment.model_version,
                assignment.provider,assignment.routing_decision_id
         FROM identity.run_execution_binding AS execution
         JOIN scorecard.session_assignment AS assignment
           ON assignment.session_id=execution.execution_ref::text
         WHERE execution.identity_session_id=$1
         ORDER BY assignment.at_seq`, [session.session_id]
      )
    ]);
    return DeploymentSchema.parse({
      register: {
        register_version: registerVersion,
        rows: rows.rows.map((row) => ({ row_key: row.row_key, value: row.value_json, source_ref: row.source_ref }))
      },
      scorecards: scorecards.rows.map((row) => ({
        model_id: row.model_id, model_version: row.model_version, provider: row.provider,
        task_class: row.task_class, metric: row.metric,
        value: row.value === null ? null : Number(row.value), basis: row.basis,
        derivation_hash: row.derivation_hash, source_ref: row.strategy_source_ref,
        as_of: row.as_of.toISOString()
      })),
      model_ledger: ledger.rows.map((row) => ({
        task_class: row.task_class, model_id: row.model_id, model_version: row.model_version,
        provider: row.provider, routing_decision_ref: row.routing_decision_id
      })),
      fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" }
    });
  }

  async *events(runId: string, _session: Session, ownership: RunOwnershipAccess, signal?: AbortSignal): AsyncIterable<unknown> {
    if (signal?.aborted) return;
    const access = ownership;
    const [result, failedWork] = await Promise.all([queryPrivateSnapshot<{
      event_id: string;
      kind: string;
      at_seq: string;
      value_json: unknown;
      content_ciphertext: CryptoEnvelope | null;
    }>(this.pool,
      `SELECT event.event_id, event.kind, event.at_seq, event.value_json, event.content_ciphertext
       FROM core.run_progress_event AS event
       JOIN core.run AS run ON run.run_id = event.run_id
      WHERE event.run_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3) ORDER BY event.at_seq`,
      [runId, access.ownerRef, access.legacyAskerId],signal
    ), queryPrivateSnapshot<{
      work_item_id: string;
      created_at_seq: string;
      terminal_reason: string;
    }>(this.pool,
      `SELECT work.work_item_id, work.created_at_seq, work.terminal_reason
       FROM core.work_item AS work
       JOIN core.run AS run ON run.run_id = work.run_id
       WHERE work.run_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3) AND work.state = 'FAILED'
       ORDER BY work.created_at_seq`,
      [runId, access.ownerRef, access.legacyAskerId],signal
    )]);
    if (signal?.aborted || (result.rows.length === 0 && failedWork.rows.length === 0)) return;
    const projected = await this.#splitLifecycle.read(runId, signal);
    // Lifecycle projection performs additional ungated reads. Revalidate after
    // every source snapshot and before yielding any bytes so a claim committed
    // between the stored-event query and projection cannot disclose data to the
    // superseded owner.
    const stillOwned = await queryPrivateSnapshot<{ owned: boolean }>(this.pool,
      `SELECT core.run_is_owned_by($1,$2,$3) AS owned`,
      [runId, access.ownerRef, access.legacyAskerId],signal
    );
    if (signal?.aborted || stillOwned.rows[0]?.owned !== true) return;
    // V-6 (0069): only an encrypted run's investigation-gap rows carry an
    // envelope; every other row is read as stored, with no key work at all.
    // Fix round 1 / 4: the run's key is prepared ONCE per read (one lease, one
    // key load), however many gap rows the stream holds.
    let decryptedRows = result.rows;
    if (result.rows.some((row) => (row.content_ciphertext ?? null) !== null)) {
      const leased = await prepareLeasedContentEncryptionForRun(this.pool, runId, signal);
      try {
        decryptedRows = result.rows.map((row) => (row.content_ciphertext ?? null) === null
          ? row
          : {
            ...row,
            value_json: decryptLeasedContentForRun<{ value: unknown }>(
              leased, "core.run_progress_event", row.event_id, row.content_ciphertext ?? null,
              { value: row.value_json }
            ).value
          });
        await leased.assertLive();
      } finally {
        await leased.close();
      }
    }
    const storedEvents = decryptedRows.flatMap((row) => {
      const direct = EventTypeSchema.safeParse(row.kind);
      const eventType = direct.success
        ? direct.data
        : row.kind === "PHASE" ? "run.running"
        : row.kind === "TERMINAL" ? "run.terminal"
        : row.kind === "ENVELOPE_STATE" && row.value_json !== "WITHIN" ? "honesty.budget_skip_marked"
        : null;
      if (eventType === null) return [];
      return [{
        event_id: row.event_id,
        event_type: eventType,
        run_ref: runId,
        at_sequence: Number(row.at_seq),
        payload: row.kind === "PHASE" ? { phase: row.value_json }
          : row.kind === "TERMINAL" ? { terminal: row.value_json }
          : row.kind === "ENVELOPE_STATE" ? { state: row.value_json }
          : typeof row.value_json === "object" && row.value_json !== null ? row.value_json as Record<string, unknown>
          : { value: row.value_json }
      }];
    });
    const events = [
      ...storedEvents,
      ...failedWork.rows.map((work) => ({
        event_id: work.work_item_id,
        event_type: "run.terminal" as const,
        run_ref: runId,
        at_sequence: Number(work.created_at_seq),
        payload: { state: "FAILED", reason: work.terminal_reason }
      })),
      ...projected.map((event) => ({
        event_id: event.eventId,
        event_type: event.eventType,
        run_ref: event.runRef,
        subject_ref: event.subjectRef,
        at_sequence: event.atSequence,
        payload: event.payload
      }))
    ].sort((left, right) => left.at_sequence - right.at_sequence);
    for (const event of events) { if (signal?.aborted) return; yield event; }
  }

  /**
   * Live run events (2026-10-11): ONE owner-gated statement over every source the events snapshot
   * reads — stored progress events, failed (and unfinished) work items, spawned nodes and their
   * edges, judgement ledger entries, propagation runs. Its mark moves whenever the snapshot could
   * hold a new event; the stream reads the snapshot again only then. No content, no key work.
   * Side-by-side C9: a superseded run has no mark, so a stream still open on it ends with the clean
   * close the page treats as "reconnect", and the reconnect follows `resolveRunRef` to the newest run.
   */
  async eventMark(runId: string, _session: Session, ownership: RunOwnershipAccess, signal?: AbortSignal): Promise<RunEventMark | null> {
    if (signal?.aborted) return null;
    const result = await queryPrivateSnapshot<{
      progress: string; failed: string; settled: boolean; nodes: string; pending: string;
      edges: string; judged: string; propagated: string;
    }>(this.pool,
      `SELECT
         COALESCE((SELECT max(event.at_seq) FROM core.run_progress_event AS event WHERE event.run_id = run.run_id), 0)::text AS progress,
         (SELECT count(*) FROM core.work_item AS work WHERE work.run_id = run.run_id AND work.state = 'FAILED')::text AS failed,
         COALESCE((SELECT bool_and(work.state IN ('DONE','FAILED')) FROM core.work_item AS work WHERE work.run_id = run.run_id), false) AS settled,
         COALESCE((SELECT max(node.created_at_seq) FROM core.node AS node WHERE node.run_id = run.run_id), 0)::text AS nodes,
         (SELECT count(*) FROM core.node AS node WHERE node.run_id = run.run_id AND node.generation_status = 'pending')::text AS pending,
         COALESCE((SELECT max(edge.created_at_seq) FROM core.edge AS edge WHERE edge.run_id = run.run_id), 0)::text AS edges,
         COALESCE((SELECT max(entry.sequence) FROM ledger.ledger_entry AS entry
                   WHERE entry.run_id = run.run_id AND entry.action_kind = 'JUDGEMENT_SCHEDULED'), 0)::text AS judged,
         COALESCE((SELECT max(propagation.at_seq) FROM ledger.propagation_run AS propagation
                   WHERE propagation.run_id = run.run_id), 0)::text AS propagated
       FROM core.run AS run
       WHERE run.run_id = $1 AND core.run_is_owned_by(run.run_id,$2,$3)
         AND NOT EXISTS (SELECT 1 FROM core.run_supersession AS s WHERE s.old_run_id = run.run_id)`,
      [runId, ownership.ownerRef, ownership.legacyAskerId], signal
    );
    const row = result.rows[0];
    if (row === undefined) return null;
    return Object.freeze({
      mark: [row.progress, row.failed, row.nodes, row.pending, row.edges, row.judged, row.propagated].join(":"),
      settled: row.settled === true
    });
  }
}

/**
 * The expected figure's choices for an ask with a start (ask-room.ts `RoomQuestion.expected`): a dig or a debate's start, the web depth
 * its receipt would read at (`webSitesForAsk` for its plan and paths, this site's search gate), where its paths come from, and a dig's
 * level (absent: a dig of the first debate). The room read derives the same from its `start` or `dig` member, so a read and an ask with
 * the same choices are expected alike.
 */
export function expectedChoicesOfAsk(settings: Pick<RunCreationSettings, "previewProviderTestConfig">,
  ask: Pick<AskRequest, "depth_params" | "parent" | "public_parent">, shapePlan: DebateShapePlanKey, start: Pick<AskStart, "shape">,
  digRun: boolean, digLevel?: number, rootResult?: true): NonNullable<RoomQuestion["expected"]> {
  const config = settings.previewProviderTestConfig;
  const web = webSitesForAsk({ searchGate: config !== undefined && previewGateSocket(config, "perplexity") !== undefined, shape: null,
    shapeV2: { plan: shapePlan, paths: start.shape.paths, pathsSource: start.shape.pathsSource },
    depth: Number(ask.depth_params.depth), parent: digParentOfAsk(ask) });
  return Object.freeze({ origin: digRun ? "DIG" as const : "START" as const, web: web?.depth ?? null, pathsSource: start.shape.pathsSource,
    digLevel: digRun ? digLevel ?? 1 : 1,
    // An ask that asked for a thing is expected with its end game's calls (never a dig: `startOfAsk`).
    ...(start.shape.result === true && !digRun ? { result: true as const } : {}),
    // Task 8 review, fix 1: a dig of a debate that has a result (the route's read of its root) plans the result built again.
    ...(digRun && rootResult === true ? { rootResult: true as const } : {}) });
}

/**
 * W2-2 (R22): the web part an ask's receipt carries (`webSitesForAsk`): the search gate is this site's own, the rest the ask's.
 * V4 start step, Task 34: a path debate's (`shapeV2`) is a pack per chosen path (PATHS, receipt v2).
 * A dig on a public debate names its debate by `public_parent`, with the same mode and picks as a private dig's `parent`: it is
 * priced in the person's own mode, with the origin the runner really searches its paths with (`pathsWebOriginOfAsk`).
 */
function webOfAsk(settings: Pick<RunCreationSettings, "previewProviderTestConfig">, ask: Pick<AskRequest, "depth_params" | "parent" | "public_parent">,
  shape: Readonly<{ plan: string; answers: number }> | null,
  shapeV2: Readonly<{ plan: string; paths: number; pathsSource: "MENU" | "RUN_BUILT" | "DIG_PICKS" }> | null): WebSites | null {
  const config = settings.previewProviderTestConfig;
  return webSitesForAsk({ searchGate: config !== undefined && previewGateSocket(config, "perplexity") !== undefined, shape, shapeV2,
    depth: Number(ask.depth_params.depth), parent: digParentOfAsk(ask) });
}

/**
 * How long a dig's own rewrite and check may take before its line says it is delayed: longer than either takes when nothing fails, and the runner's sweeps take a
 * contribution that stood still this long.
 */
export const CONTRIBUTION_DELAYED_AFTER_MS = 20 * 60_000;
/** 0196: the most attempts a dig's last step has, and how far back the runner's release sweep opens another (public-contribution.ts DIG_ATTEMPTS). */
const DIG_ATTEMPTS_MOST = 3;
const DIG_ATTEMPTS_LOOK_BACK_MS = 14 * 24 * 60 * 60_000;

/**
 * Decision 13's line for the digger, true in each case (0157, gap 5): a review that kept it private or holds it off the page says so; its check is not blamed.
 * `own` (the dig's own turn on the path, public-tree.ts `ownDigStandingOf`): a contribution still unsettled whose rewrite or check stood still past
 * CONTRIBUTION_DELAYED_AFTER_MS is DELAYED (the runner keeps it for a later try); one that ended UNAVAILABLE (no rewrite stored, or no check could run, for
 * good) is NOT_FINISHED, never "did not pass the check". Absent: read as before.
 */
export function contributionStateOf(contribution: PublicContributionRead, own?: Readonly<{ state: "NONE" | "WRITING" | "READY" | "FAILED"; since: string | null;
  failureCode?: string | null; attempts?: number; attemptOpen?: boolean }>, now: Date = new Date()): import("@debateai/contract").AnswerContribution["state"] {
  if (contribution.removed_after_review === true) return "REMOVED_AFTER_REVIEW";
  if (contribution.kept_private_after_review === true) return "KEPT_PRIVATE_BY_REVIEW";
  if (contribution.outcome === null) {
    // 0196: a later attempt runs: what failed before is being done again.
    if (own?.attemptOpen === true) return "DELAYED";
    const since = own?.since === null || own?.since === undefined ? Number.NaN : Date.parse(own.since);
    return (own?.state === "WRITING" || own?.state === "READY") && Number.isFinite(since) && now.getTime() - since >= CONTRIBUTION_DELAYED_AFTER_MS ? "DELAYED" : "CHECKING";
  }
  // UNAVAILABLE: no check could run, for good (a refusal is REFUSED): ours, never "did not pass the check". 0196: while another attempt may
  // still come (an attempt left, in the 14 days the release sweep looks back, a failure a later attempt can get past) it is DELAYED.
  // DIG_ROUND_UNWRITTEN (0250: a version settled before anything was written from it) and DIG_ROUND_UNREAD (a stored version that is not a
  // valid one) are failures the sweep never tries again; only the team can.
  if (contribution.outcome === "UNAVAILABLE" && own !== undefined) {
    const checkedAt = contribution.checked_at === null ? Number.NaN : Date.parse(contribution.checked_at);
    const another = own.state !== "NONE" && (own.attempts ?? DIG_ATTEMPTS_MOST) < DIG_ATTEMPTS_MOST && Number.isFinite(checkedAt) && now.getTime() - checkedAt < DIG_ATTEMPTS_LOOK_BACK_MS
      && !/(?:_ENVELOPE_EXHAUSTED|_MATERIAL_TOO_LARGE|_DOSSIER_TOO_LARGE|_INPUT_EMPTY|^DIG_ROUND_UN(?:WRITTEN|READ))$/u.test(own.failureCode ?? "");
    return another ? "DELAYED" : "NOT_FINISHED";
  }
  if (contribution.outcome !== "ALLOWED") return "KEPT_PRIVATE";
  return contribution.off_for_review === true ? "OFF_THE_PAGE_FOR_REVIEW" : "ON_THE_PAGE";
}
