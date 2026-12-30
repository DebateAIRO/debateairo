import { createRegisterOnlyFetch, previewProbeControls, PREVIEW_GLM_DEADLINE_MS, previewModelRow, previewProviderSocket, previewTargetChargePrice, providerTargetPrice } from "@debateai/providers";
import { type QuestionLanguagePolicy } from "@debateai/register";
import { questionLanguageSiteRoute } from "./question-language/boot.js";
import { questionLanguageReferenceKeyFrom } from "./question-language/reference.js";
// Side-by-side spec §13: the per-version admission settings (loader and cache) and the activation pointer's one reader.
import {
  admissionSettingsOfVersion, buildAdmissionSiteContext, createAdmissionSettingsCache, decideAskRoomReadiness, createAdmissionView, loadAdmissionSettings, type AdmissionSiteContext
} from "./admission-settings.js";
import { createActiveSettingsVersionReader, readActiveSettingsVersionOn } from "./active-settings-version.js";
import { readRunReceiptOneCompany } from "./web-researched.js";
import { activeVersionAlarm, checkActiveSettingsVersionAtBoot } from "./admission-alarm.js";
import { PasswordResetService } from "./password-reset.js";
import { PasswordResetNotificationWorker, SendmailPasswordResetSender } from "./password-reset-mail.js";
import { BackupEmailService, MfaRecoveryService } from "./email-mfa-recovery.js";
import { RecoveryPermitService } from "./recovery-permit.js";
import { EmailRecoveryNotificationWorker, SendmailEmailRecoverySender, reconcileEachIndependently } from "./email-mfa-mail.js";
import { PostgresPasswordResetRepository } from "../../../packages/db/src/password-reset.js";
import { PostgresBackupEmailRepository, PostgresMfaRecoveryRepository } from "../../../packages/db/src/email-mfa-recovery.js";
import { PostgresRestoreFenceRepository } from "../../../packages/db/src/restore-fence.js";
import { FileRestoreFence, resolveRestoreFencePath, restoreFenceJournalLine } from "./restore-fence.js";
import { readPasswordResetPolicy, readBackupEmailPolicy, readMfaRecoveryPolicy } from "@debateai/register";
import { SocialStepUpService } from './social-step-up.js';
import { SocialAuthService } from './social-auth.js';
import { SocialProviders, UnixSocialTransport, socialConfigurations } from './social-providers/provider.js';
import { PostgresSocialIdentityRepository } from '@debateai/db';
import {ConsumerRecoveryService} from "./consumer-recovery.js";
import {OnboardingEvidenceService} from "./onboarding-evidence.js";
import {ConsumerSecurityNoticeReconciler} from "./consumer-security-notices.js";
import { EmailSignInMailWorker } from "./email-sign-in-mail.js";
import {PostgresConsumerRecoveryRepository,PostgresOnboardingEvidenceRepository,PostgresConsumerSecurityNoticeRepository,PostgresEmailSignInRepository,PostgresEmailSignInMailRepository,PostgresRememberedDeviceRepository} from "@debateai/db";
import { PostgresModerationStatementRepository, PostgresPublicFlagMailRepository } from "@debateai/db";
import { ModerationStatementReconciler, PublicFlagAnswerReconciler } from "./moderation-statements.js";
import { ReportMailReconciler } from "./report-mail.js";
import { readPageCounts } from "./public-page-counts.js";
import { reportPdfMaker } from "./report-pdf.js";
import {readConsumerRecoveryPolicy} from "@debateai/register";
import {SendmailConsumerAccountSender} from "./mail-channel.js";
import { ConsumerSecurityService } from "./consumer-security.js";
import { PostgresConsumerSecurityRepository } from "@debateai/db";
import { PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicTreeRepository, readPublicCards, PostgresWebResearchedRepository, PostgresDigModelRepository, PostgresDigPicksRepository, PostgresInvestigationReportRepository, PostgresInvestigationRepository } from "@debateai/db";
import { PostgresDigCheckRunnerRepository, PostgresPathResultsRepository } from "@debateai/db";
import { expireHelpChats, PostgresHelpChatReadRepository, PostgresHelpChatRepository } from "@debateai/db";
import { PostgresLateWorkMailRepository, PostgresLateWorkOwnerRepository, PostgresLateWorkRoomRepository, PostgresLateWorkStaffRepository, PostgresPublishRequestRepository, PostgresPublishWaitRepository, PostgresCleanedVersionRepository, CLEANED_VERSION_LIVE_MARKS, PUBLISH_REQUEST_LIVE_MARKS } from "@debateai/db";
import { PostgresFailedTasksStaffRepository, PostgresFinishedMailSweepRepository, PostgresFinishedMailWishRepository, PostgresRunFailureMailRepository,
  PostgresWaitingReopenRepository } from "@debateai/db";
import { publishWaitsOf, sweepPublishWaits } from "./publish-wait.js";
import { createPublishRequestSweep, PUBLISH_REQUEST_DEFAULTS, publishRequestsOf, type PublishRequestSweep } from "./publish-request.js";
import { createPublishRequestTry } from "./publish-request-try.js";
import { cleanedVersionsOf } from "./cleaned-version/own.js";
import { CLEANED_VERSION_DEFAULTS } from "./cleaned-version/prepare.js";
import { cleanedVersionForPublish, cleanedVersionSweepOf } from "./cleaned-version/wiring.js";
import { investigationReportContentOpener } from "./investigation-report.js";
import { postgresPurposeLines, readPurposeLinesOf } from "./purpose-lines.js";
import {
  ASK_CLARIFY_RESERVATION_SWEEP_EVERY_MS, ASK_CLARIFY_ROUTE_POLICY, askClarifyTransportFor, createAskClarify, sweepAskClarifyReservations
} from "./ask-clarify.js";
import { DIG_BRIEF_ROUTE_POLICY, createDigBrief, digBriefTransportFor } from "./dig-brief.js";
// V4 start step, Task 31: the step before Start (Tasks 26–30), composed below on the preview route.
import { createStartCharges } from "./start-step/charge.js";
import { createCheckCharges } from "./check-charge.js";
import { createBeforeStartLinks } from "./start-step/before-start.js";
import { startStepKeyFrom } from "./start-step/signing.js";
import { LiveLineEngine } from "./live/engine.js";
import { LiveLineSlots, liveLineLimitsFrom } from "./live/limits.js";
import { PostgresLiveMarksRepository, PostgresLiveSessionReader } from "./live/marks.js";
import { liveTokenKeyFrom } from "./live/token.js";
import { createStartStep, startStepRouteOf } from "./start-step/step.js";
// V4 start step, Task 36: the one chosen paths store, for the AskApplication and the API.
import { PostgresStartPathsStore } from "@debateai/db";
// V4 start step, Task 56b: Task 53a's counts of a public debate's report versions, for the person's own closings of it.
import { PostgresOwnClosingsReader } from "@debateai/db";
import { onePassAtATime } from "../../../packages/db/src/one-pass.js";
import { RunRepository as ReportRunRepository, withOwnerAskAdmissionLease as withReportRunAdmissionLease } from "@debateai/db";
import { createStartGates } from "./start-step/gates.js";
import { createStartTransport } from "./start-step/transport.js";
import { PERSON_GATE, createPersonGates, personGatePortsOf } from "@debateai/providers";
import { createGateCountLog } from "./start-step/gate-count-log.js";
import { continuedRunWake, runHandoverOf } from "./month-pause.js";
// V4 start step, Task 57f: Continue on a failed debate, and the room for the rest.
import { continueRoomOf, failedRunContinueStoreOf } from "./run-continue.js";
import { PostgresOutboundMailStore } from "../../../packages/db/src/outbound-mail.js";
import { PostgresUnfinishedSignupExpiryRepository } from "../../../packages/db/src/unfinished-signup-expiry.js";
import { ConsumerWebAuthnService } from "./consumer-webauthn.js";
import { PostgresConsumerAuthRepository } from "@debateai/db";
import { routeLeaseBodyQueries } from "@debateai/db";
import { UnixTurnstileVerifier } from "./turnstile.js";
import { loadUiApiProof } from "./ui-api-proof.js";
import { AccountProfileService } from "./account-profile.js";
import { RecoveryEmailService } from "./recovery-email.js";
import { PostgresAccountProfileRepository,PostgresRecoveryEmailRepository } from "@debateai/db";
import { Hatchet } from "@hatchet-dev/typescript-sdk";
import { randomUUID } from "node:crypto";
import { DataExportApplication } from "./data-export/service.js";
import { FileDataExportStore } from "./data-export/store.js";
import { collectSnapshot } from "./data-export/snapshot.js";
import { runContentOpener, runRecordsOpener } from "./data-export/run-content.js";
import { loadArchiveCatalog } from "./data-export/archive-catalog.js";
import { OwnerViewAdapter } from "./data-export/owner-view-adapter.js";
import { TemplatedDataExportMail } from "./data-export/mail.js";
import { PostgresDataExportRepository, PostgresDataExportSource } from "@debateai/db";
import { assertDataExportDatabaseRoles } from "../../../packages/db/src/data-export.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Argon2WorkerPool,
  AuditContextHasher,
  assertPublicationSecretDomains,
  configureCustodyGroup,
  ContentCipher,
  createEmailBlindIndex,
  decrypt,
  openRecord,
  FilePublicationKeyStore,
  FileRunContentKeyStore,
  FileSavedQuestionKeyStore,
  FileUserDekStore,
  loadKekRing,
  loadSecretKey,
  PublicationCipher,
  readCustodyAuthorizationHeader
} from "@debateai/crypto";
import type { PreparedPublicationCipher } from "@debateai/crypto";
import type { CryptoEnvelope } from "@debateai/crypto";
import { decryptContentForRun, PostgresAiWorkReadRepository, PostgresImproveSettingRepository, privateContentStays, withRunContentLease } from "@debateai/db";
import { PLAN_TIER_ROSTERS } from "@debateai/contract";
import { PostgresRightNowRepository, PostgresRightNowStaffRepository, SITE_CONCURRENT_DEBATES } from "@debateai/db";
import { previewPlanTierRosters } from "@debateai/providers";
import { RightNowWriter, gateOfEveryRef, rightNowGateReadsOf, rightNowLineUpOf } from "./right-now-writer.js";
import { createTeamAlarmRowWriter, decryptLeasedContentForRun, PostgresFailedTaskDoorRepository, PostgresTeamAlarmsStaffRepository, prepareLeasedContentEncryptionForRun } from "@debateai/db";
import { PostgresAiCostRepository, PostgresAiProblemsRepository, PostgresGateReopenRepository, PostgresToolsUnlockRepository, PostgresFailedDigStepsRepository, PostgresPublicFlagRepository, PostgresPublicReviewRepository, PostgresTeamLimitRepository, PostgresPreviewBuyerRepository, PostgresRecoveryPermitRepository, PostgresRecoveryPermitStaffRepository, AcceptanceRepository, AccountErasureCoordinator, API_DATABASE_POOLS, BillingJobQueries, BillingRepository, assertAccountErasureDatabaseRole, assertContentProvisionDatabaseRole, assertPublicationCleanupDatabaseRole, assertPublicationDatabaseRoleSeparation, assertSupportDatabaseRole, assertSupportKeyCoverage, configureContentEncryption, createPool, createSupportControlPlanePool, EntitlementRepository, PostgresInternalAllowanceRepository, PostgresAccountErasureRepository, PostgresAuthenticationRiskSignalRepository, PostgresEmailChangeRepository, PostgresIdentityRepository, PostgresPrivateRunErasureRepository, PostgresPublicationCheckRecordRepository, PostgresPublicationRepository, PostgresRecoveryStartRepository, PostgresSessionRepository, PostgresStaffPrerequisiteProducer, PostgresStaffRepository, PostgresSupportShredRepository, PrivateRunErasureCoordinator, ProviderProbeRepository, RunWaitRepository, ServeDisclosureRepository, PostgresThreatReportRepository, SynthesisCheckErasureCoordinator, PostgresSynthesisCheckErasureRepository, PostgresCheckDeletedPublicPageRepository } from "@debateai/db";
import { recordSpendWaiver } from "@debateai/db";
import { PostgresWorkAlarmRepository } from "@debateai/db";
import { crossAccount, crossAccountPool, outsideRequestScope, setCrossAccountTarget } from "@debateai/db";
import { PostgresRegistrationCountryReader } from "@debateai/db";
import { PostgresPublicDebateUpvoteRepository } from "@debateai/db";
import { PostgresPublicDebateUpvoteSweepRepository } from "@debateai/db";
import { PostgresReportMailSweepRepository, PostgresReportMailWishRepository } from "@debateai/db";
// FIX-S01-p1b (COR-B1): the boot attestations' routes, from the module itself (packages/db/src/index.ts is hash-pinned
// by tools/orphan-audit; the module's state is process-global, so this instance routes the same pools).
import { assertAccountContextLogins, attestEveryRoute, onOwnConnections } from "../../../packages/db/src/account-context.js";
import { WorkItemRepository } from "@debateai/battery";
import { setTeamAlarmSink, teamAlarm, TypedDomainError, type StaffContext } from "@debateai/kernel";
import { readDeploymentMakerCapability } from "@debateai/critique";
import {
  assertBillingReady,
  assertHostedCostEnvelopesSealed,
  assertHostedSupportAdmissionSealed,
  createBillingPlansInForce,
  readBillingPlans,
  readBillingPolicy,
  readBillingEnvironmentGroup,
  readNetopiaEnvironmentGroup,
  type BillingPolicy,
  loadApiEnvironment,
  publicationCustodyOf,
  loadRetiredBillingSettings,
  createSupportConfigurationPort,
  readPanelDiscoveryPolicy,
  readAdmissionPolicy,
  readCostEnvelopePolicy,
  readCostEstimateStartPolicy,
  ownerDayShareMicrosOf,
  readCountryPolicy,
  readAuthPolicy,
  readMfaPolicy,
  readProductRolePolicyAsConfigured,
  readOutboundMailPolicy,
  readPublicationCheckPolicy,
  readAbuseLimits,
  readQuestionCheckPolicy,
  readAskClarifyPolicy,
  askClarifyPolicyStartValues,
  readSupportNoSourceCheckPolicy,
  supportNoSourceCheckPolicyStartValues,
  readRecoveryPolicy,
  readSessionPolicy,
  readTaxAuthorities,
} from "@debateai/register";
// V-28 (DL4-F2): the application-wide daily spending ceiling, over the persisted
// model-spend ledger migration 0066 created.
import {
  NO_PERSON_ALLOWANCE,
  PostgresModelSpendStore,
  askClarifyChargeWriterPresent,
  askClarifyReservationPresent,
  deleteAskClarifyReservationsDue,
  languageCheckSpendWriterPresent,
  recordAskClarifyCharge,
  questionCheckSpendWriterPresent,
  recordLanguageCheckSpend,
  recordQuestionCheckSpend,
  reserveAskClarifyCharge,
  type LanguageCheckSpendEntry,
  preStartChargeWriterPresent,
  recordPreStartCharge,
  linkBeforeStartCalls,
  costEnvelopeDay,
  PostgresExpectedReadySampleSource,
  PostgresOwnRunReadyKindSource,
  RecentRunsReadyEstimator
} from "@debateai/budget";
import { BillingPersonAllowanceSource } from "@debateai/billing-core";
import { FundingAwarePersonAllowanceSource } from "@debateai/billing-core";
import { SELLER_COMPANY } from "@debateai/billing-core";
import { createHelpCorpusSnapshotLookup,loadHelpCorpus } from "@debateai/support-kb";
import {
  apiOperationalErrorDiagnostic,
  buildApi,
  createReleaseNotServedAlert,
  installPublicationJudgeSwitchSignal,
  PostgresAskApplication,
  PostgresRunReleaseLookup,
  recordSetupFailureRow,
  ReleaseRoutedDispatcher
} from "./index.js";
import { InProcessAuthRateLimiter, RegistrationService } from "./registration.js";
import { RepositoryLegalAcceptanceApplication } from "./legal.js";
import { AdmissionLimiter, SUPPORT_SWEPT_SCOPES } from "./admission.js";
import { openGeoLookup } from "@debateai/geo";
import { CountryGate, countryPolicyInForce } from "./country-gate.js";
import { composeGeoLookup } from "./italy-approval.js";
import { AskRoom, everyWholeMinute } from "./ask-room.js";
import type { AskBilling } from "./ask-billing.js";
import { PersonUsageReader, digRecheckShareOf, runOwnWorkShareOf, runQuotaShareOf } from "./billing/usage.js";
import type { BillingRouteOptions } from "./billing/index.js";
import { consoleBillingAudit } from "./billing/audit.js";
import { NetopiaNoticeIntake } from "./billing/netopia-intake.js";
import { assertNoticeSpoolDirectory, NoticeSpool } from "./billing/notice-spool.js";
import { createProviderOnlyJobs } from "./billing/provider-only-jobs.js";
import { createBillingRuntime } from "./billing/runtime.js";
import {
  assertLiveInvoicersAreLive,
  assertPreviewLivePayments,
  assertStageInvoicersAreSandboxes,
  billingClock
} from "./billing/stage-clock.js";
import { TimeShiftedCardPayments } from "./billing/time-shifted-payments.js";
import { createRetentionPurge } from "./retention-purge.js";
import { createUnfinishedSignupExpiry, UNFINISHED_SIGNUP_EXPIRY_EVERY_MS } from "./unfinished-signup-expiry.js";
import { sweepGonePublicDebateUpvotes } from "./public-vote-sweep.js";
import {
  assertNoRecordsDatedAhead, assertOtherSystemRecordsClosed, assertProviderOnlyNotifySealed, billingCustodyPaths,
  billingModeOf, incompleteNetopiaKey, loadBillingConnectors, loadNetopiaConnectors, type BillingConnectors, type BillingMode, type NetopiaConnectors
} from "./billing/connectors.js";
import { MfaEnrollmentService } from "./mfa.js";
import { SessionService } from "./sessions.js";
import { StaffWebAuthnService } from "./staff/webauthn.js";
import { StaffAccessService } from "./staff/access.js";
import { createStaffRuntime } from "./staff/runtime.js";
import { PostgresPublicationApplication, buildPublicDebateBody, type FreeEndCheck, type PublicEndGameReader } from "./publications.js";
import { PUBLIC_REVIEW_PURGE_EVERY_MS, sweepPublicReviewPurge } from "./public-flag.js";
import { FREE_PUBLICATION_STORY_WAIT_MS, PUBLIC_PAGE_SWEEP_DEFAULTS, backedOffContentCheck, checksInTurn, freeSweepCursor, publicPageSweepMemory, publicReportCarrierMaker, publicReportCheckRecorder, sweepFreePublications, sweepPublicPage } from "./public-tree.js";
import { closedCopyErasureOf, copyNoticeRepositoryOf, privateCopyEraseOf, privateCopyPortsOf } from "./private-copy.js";
import { CopyNoticeReconciler } from "./copy-notices.js";
import { createPublicationReviewStaffService } from "./publication-review/staff.js";
import { createPublicationContentCheck } from "./publication-check/check.js";
import { composeQuestionCheck } from "./question-check/compose.js";
import { readQuestionSubjects } from "./question-check/subjects.js";
import { startTeamLimitNotices } from "./staff/team-limit.js";
import { startLateWorkMail } from "./late-work-mail.js";
import { runReadyByOf } from "./run-ready-by.js";
import { FinishedMailReconciler, startFailedTaskSweeps, type FailedTaskReopenPorts, type FailedTaskRoom } from "./failed-tasks.js";
import { startLateWorkRoom } from "./late-work-room.js";
import { startThreatReportErasure } from "./staff/threat-report-closure.js";
import { accountEmailReader } from "./staff/account-email.js";
import { gateStatePortsOf } from "./staff/gates.js";
import { createWaitingAis } from "./waiting-for-ais.js";
import { createToolsUnlockSocketPoke } from "./staff/tools-unlock.js";
import { openedReplyOf } from "./staff/ai-work-read.js";
import type { FailedTaskSealedValue } from "./staff/failed-task-door.js";
import { PostgresOwnPageReader, PublicationReviewRefusal, PublicationReviewRepository, SynthesisCheckRepository, originVersionOf, postgresEndGameReadPorts, readAdviceLine, readSynthesisTexts, synthesisCheckWindowMs, synthesisTextOf, verdictOfRecord } from "@debateai/serve";
import { ownerSession, readOwnerAnswer } from "./owner-read.js";
import { SynthesisCheckWorker } from "./synthesis-check/worker.js";
import type { SynthesisCheckDeps } from "./synthesis-check/check.js";
import { createSynthesisPublishGate } from "./synthesis-check/publish-gate.js";
import { createSynthesisAnswerAccess } from "./synthesis-check/hold.js";
import {
  createPreviewSynthesisCheckTransport, createSynthesisCheckTransport, previewSynthesisCheckBackups, synthesisCheckOffFlagPath
} from "./synthesis-check/transport.js";
import { createLocalOffFlagSwitch } from "./publication-check/judge-transport.js";
import { createPublicationJudgeSwitch, createPublicationJudgeTransport, publicationJudgeOffFlagPath } from "./publication-check/judge-transport.js";
import {
  CHECK_BACKUP_AIS_CHOSEN, checkBackupGatesOf, CONTENT_CHECK_GATE_MODEL, CONTENT_CHECK_GATE_PROVIDER_REF, ContentCheckGateFailure,
  contentCheckBackgroundDeadlineMs, contentCheckCallsAtOnce, contentCheckRouteFor,
  createContentCheckGateCall, createPreviewPublicationJudgeTransport, previewPublicationBackupJudges, reachableCheckBackups
} from "./publication-check/gate-transport.js";
import { aiCompaniesOfSite } from "./public-ai-providers.js";
import { createPreviewGateFetches } from "./preview-gate-fetches.js";
import { RepositoryAnswerStoryApplication, RepositoryPublicationStoryReader } from "./stories.js";
import { RepositoryAnswerDisclosureApplication } from "./disclosures.js";
import { DEBATE_DELETION_DEFAULTS, DebateDeletionCoordinator, PostgresDebateDeletionRepository, PostgresDeletionPassRepository, PostgresOwnDeletionsRepository, runIsLeaving } from "@debateai/db";
import { PostgresDebateDeletionApplication, debateDeletionPass, withoutLeavingDebates } from "./debate-deletion.js";
import { MapChoiceRepository } from "@debateai/map";
import { RepositoryAnswerMapViewApplication, runOwnerCheckFrom } from "./map-views.js";
import { accountMemoryStoreFrom } from "./account-memory.js";
// V4 start step, Task 39e: the questions not started yet, 0162's store of rows and the service over it and the question keys.
import { readActiveAccountOf, savedQuestionStoreFrom } from "./saved-questions/store.js";
import { createSavedQuestionService, savedQuestionOpener } from "./saved-questions/service.js";
import { StoryRepository } from "@debateai/story";
import { SendmailRecoveryEmailMailSender, SendmailEmailChangeMailSender, SendmailMailSender, SendmailSecurityNotificationSender, TemplatedMailSender } from "./mail-channel.js";
import { systemMailDomainCheck } from "./mail-domain-check.js";
import { OutboundMailGate, outboundMailReport } from "./outbound-mail-gate.js";
import { EmailChangeService } from "./email-change.js";
import { billingMailAttachmentResolvers } from "./mail-attachments.js";
import {
  AccountErasureNotificationReconciler,
  createSingleFlightErasureReconciler,
  PostgresAccountErasureApplication
} from "./account-erasure.js";
import { runErasureReconcileChain } from "./erasure-reconcile-chain.js";
import { installBootCustody } from "./boot-custody.js";
import { assertPreviewAsksOpenBoot, previewAsksOpenBootLine, previewListedBuyersBootLine } from "./preview-asks-open.js";
import { installStartupResourceOwner } from "./startup-resource-owner.js";
import { PostgresAskAdmissionGate, PostgresReleaseStateReader, ReleaseWatcher, settingsVersionPassed, siteCapBootLine } from "./release-state.js";
import { gatedInterval, gatedTrigger } from "./release-loops.js";
import { WorkAlarms, waitingLineSources, workAlarmSource } from "./work-alarms.js";
import { alarmMailForAis, alarmMailForSite } from "./work-alarm-mail.js";
import { nextBucharestMidnight } from "./preview-budget-estimate.js";
import { PostgresEvaluatorDevMenuRepository } from "@debateai/evaluator";
import { RecoveryStartService } from "./recovery.js";
import {
  createProviderDiscoveryResolver,
  parseDeclaredProviderTargets,
  resolveProviderTargetCredentials,
  type ProviderDiscoveryProbeStore
} from "./provider-discovery.js";
import { riskSignalFailureIdentity } from "./risk-signal-identity.js";
import { previewMainOriginAdmitted } from "./preview-origin.js";
import { createUnattributedEntriesReporter } from "./run-key-store-report.js";
import { createSupportKeyPort } from "./support/keys.js";
import { createHelpChatConversations, openHelpChatTurns } from "./support/conversations.js";
import { createSupportAnswerService } from "./support/answer.js";
import { projectSupportDraftReport,type SupportDraftReport } from "./support/response-policy.js";
import {
  createSupportModelAdapter,parseSupportModelTargetJson,supportAnthropicMessagesKey,supportCompanyNotListedLine,type SupportModelPort
} from "./support/model.js";
import {
  SupportModelReservationLedger,createReservedSupportModelPort
} from "./support/model-reservation.js";
import { PostgresSupportIncidentRepository } from "./support/incidents.js";
import { readLimits } from "./support/limits.js";
import { SupportRelayQueue } from "./support/queue.js";
import { SupportDegradedState } from "./support/degraded.js";
import { SupportMessageLimiter } from "./support/memory-limits.js";
import { createMemorySupportCallRecords } from "./support/memory-call-records.js";
import { createSupportGateModel, SUPPORT_GATE_ANSWER_TIMEOUT_MS, SUPPORT_GATE_MODEL_REF } from "./support/gate-model.js";

const environment = loadApiEnvironment();
// NV-11: custody (keys, store, cleanup) is separate from serving; see publicationCustodyOf.
const publicationCustody = publicationCustodyOf(environment);
// NETOPIA spec 2026-10-05 §2.17.1: a removed card-processor setting still in api.env is named once, never its value.
for (const key of loadRetiredBillingSettings()) console.warn(JSON.stringify({ event: "billing.setting.retired", key }));
// Addition D14-D16 / ruling R25: "is this the preview?" keys on the env's gate part, present for every accepted form of
// the preview configuration (the sockets-only form leaves no line-up in the env). Each settings version's own line-up is
// composed over it by the admission loader (./admission-settings.ts).
const previewGate = environment.PREVIEW_GATE_SETTINGS;
if (previewGate !== undefined && environment.PUBLIC_APP_URL !== "https://v3-preview.dezbatere.ro") {
  // The preview setup may also answer as the main site, which is always hosted (./preview-origin.ts).
  if (!previewMainOriginAdmitted(environment)) throw new TypeError("PREVIEW_PROVIDER_ORIGIN_INVALID");
}
// V-9(c) / V-28: a hosted deployment may not admit an ask — nor probe a paid
// vendor, which is itself a model call — until the per-run and daily cost
// envelopes are sealed. The seam is `readSealedCostEnvelopeStatus` in
// @debateai/register, which task 11 replaces. Local mode is untouched.
assertHostedCostEnvelopesSealed(environment.DEPLOYMENT_MODE);
/**
 * The reviewed support knowledge base, its review manifest and its recovery
 * components (dev's SUP rework). Loading can refuse (SUPPORT_KB_*), and it is
 * SYNCHRONOUS: it stays here, before `installBootCustody()`, where no key or
 * secret has been loaded yet — a refusal at this line leaves nothing live to
 * zero, which is why it needs no ledger stage (DL7-F7).
 */
const supportKnowledge = loadHelpCorpus(resolve("packages/support-kb/content"),{
  reviewManifest: JSON.parse(readFileSync(
    resolve("packages/support-kb/reviews/manifest.json"),"utf8"
  )) as unknown,
  recoveryComponents: readFileSync(resolve("packages/support-kb/recovery/components.json")),
  requireReviewedRecovery: true
});
const supportKnowledgeSnapshots = createHelpCorpusSnapshotLookup(supportKnowledge);
// V-19: before the first key file is opened, so a group this host cannot
// resolve refuses at boot instead of at the first private debate.
configureCustodyGroup(environment.DEBATEAI_CUSTODY_GROUP);
/**
 * DL7-F7. Custody of the boot's own secrets, from the first key load until the
 * startup resource owner exists. Everything registered here is zeroed or closed
 * if a later stage fails, so a boot that stops at, say, an unresolved register
 * row no longer exits with three KEKs live in memory.
 */
const boot = installBootCustody();
/**
 * V-3 (fix wave A-C2). The KEK a service holds is a RING: the current key and,
 * for the length of a changeover, the previous one. Reads try current then
 * previous; every write uses the current key; verification is current-alone.
 * With no `*_KEK_PREVIOUS_PATH` set — the steady state — each ring is exactly
 * the single key this root has always built.
 *
 * Both handles are held by the boot ledger the moment they exist (DL7-F7), so a
 * stage that rejects mid-boot zeroes the previous key too — and the LOAD itself
 * runs under the ledger, because it can refuse between the two: a missing,
 * short or duplicate previous key file throws with the current key already
 * held, which is the residual A-I2 closes.
 */
const userKeks = boot.runSync("user-dek-kek", () => loadKekRing(environment.KEK_PATH, environment.KEK_PREVIOUS_PATH, (handle) => boot.holdKek(handle)));
const kek = userKeks.current;
const corpusKeks = publicationCustody.keys
  ? boot.runSync("corpus-kek", () => loadKekRing(environment.CORPUS_KEK_PATH!, environment.CORPUS_KEK_PREVIOUS_PATH, (handle) => boot.holdKek(handle)))
  : undefined;
const corpusKek = corpusKeks?.current;
const blindIndexKey = loadSecretKey(environment.BLIND_INDEX_KEY_PATH);
const sourceIpSalt = loadSecretKey(environment.AUDIT_SOURCE_IP_SALT_PATH);
// DL7-F7: two plain secret buffers, held the moment they exist. Each has an
// owner LATER in the boot — the salt is zeroed once the hasher has copied it,
// the blind-index key once the session service holds it — and every stage in
// between can reject. Zeroing twice is harmless; not zeroing once is the
// finding.
boot.hold({ end: async () => { blindIndexKey.fill(0); } });
boot.hold({ end: async () => { sourceIpSalt.fill(0); } });
// Paid plans L1 (spec §2.3.1): the records key. Loaded under the ledger AFTER the two plain
// secrets are held, so a missing or mis-permissioned file zeroes the KEKs, the blind-index key
// and the audit salt already held; it lives for the whole process (the acceptance writer and,
// later, the billing profile use it) and is zeroed by the startup owner.
const recordsKey = boot.runSync("records-key", () => loadSecretKey(environment.RECORDS_KEY_PATH));
boot.hold({ end: async () => { recordsKey.fill(0); } });
// NV-03: the UI-to-API proof, under the same ledger. A hosted API refuses to start without it (UI_API_PROOF_REQUIRED);
// without one, buildApi honours no forwarded client address. Zeroed by the startup owner.
const uiApiProof = boot.runSync("ui-api-proof", () => loadUiApiProof(environment));
if (uiApiProof !== null) boot.hold({ end: async () => { uiApiProof.fill(0); } });
// L2-F8: this guarded the whole check on publication being enabled, so a
// private-only deployment could point KEK_PATH and BLIND_INDEX_KEY_PATH at one
// file and boot. The private domains are always checked; the corpus KEK and
// publication store join the same check when publication custody is used
// (NV-11: serving, or the custody paths configured with serving off).
await boot.run("publication-secret-domains", async () => assertPublicationSecretDomains({
  privateKek: kek,
  ...(corpusKek === undefined ? {} : {
    corpusKek,
    corpusKekPath: environment.CORPUS_KEK_PATH!,
    publicationStorePath: environment.PUBLICATION_KEY_STORE_PATH!
  }),
  privateKekPath: environment.KEK_PATH,
  privateStorePath: environment.USER_DEK_STORE_PATH,
  // V-3 (fix round 1): a changeover's previous keys are this process's key
  // material too, so they join the same pairwise domain check.
  previousKeks: [
    ...(userKeks.previous === undefined
      ? [] : [{ handle: userKeks.previous, path: environment.KEK_PREVIOUS_PATH! }]),
    ...(corpusKeks?.previous === undefined
      ? [] : [{ handle: corpusKeks.previous, path: environment.CORPUS_KEK_PREVIOUS_PATH! }])
  ],
  additionalSecrets: [
    { path: environment.BLIND_INDEX_KEY_PATH, material: blindIndexKey },
    { path: environment.AUDIT_SOURCE_IP_SALT_PATH, material: sourceIpSalt },
    { path: environment.RECORDS_KEY_PATH, material: recordsKey }
  ],
  // Paid plans: the billing custody files are text, not 32-byte keys, so they cannot be pairwise compared
  // as key material — but they are refused here if they alias any key, store or each other by path or inode.
  additionalStorePaths: [environment.AUDIT_KEY_STORE_PATH, ...billingCustodyPaths(environment),
    ...(environment.DATA_EXPORT_STORE_PATH === undefined ? [] : [environment.DATA_EXPORT_STORE_PATH]),
    ...(environment.UI_API_PROOF_PATH === undefined ? [] : [environment.UI_API_PROOF_PATH])]
}));
// Row-level security S01 (DECISIONS D29, D50): the two system logins, the targets every statement made outside a
// request goes to (wired to the T1 pools after this block).
const systemPool = boot.hold(createPool(environment.API_SYSTEM_DATABASE_URL!, API_DATABASE_POOLS.system));
const authorizationSystemPool = boot.hold(createPool(environment.API_AUTHORIZATION_SYSTEM_DATABASE_URL!, API_DATABASE_POOLS.authorizationSystem));
const pool = boot.hold(createPool(environment.DATABASE_URL, API_DATABASE_POOLS.runtime));
// NV-31: a lease body's queries run on its lease's connection, so a leased read holds one connection, not two.
routeLeaseBodyQueries(pool);
const authorizationPool = boot.hold(createPool(environment.AUTHORIZATION_DATABASE_URL!, API_DATABASE_POOLS.authorization));
const publicationCleanupPool = publicationCustody.cleanup
  ? boot.hold(createPool(environment.PUBLICATION_CLEANUP_DATABASE_URL!, API_DATABASE_POOLS.publicationCleanup)) : pool;
if (publicationCleanupPool !== pool) routeLeaseBodyQueries(publicationCleanupPool);
// Cleanup remains necessary when new encrypted writes are disabled: an intent
// left by an earlier enabled process must not abort every erasure cycle under
// the ordinary runtime principal.
const contentProvisionPool = boot.hold(createPool(environment.CONTENT_PROVISION_DATABASE_URL, API_DATABASE_POOLS.contentProvision));
// Ask admission holds a session advisory lock while the count-changing run
// commit uses that same backend. Keep both principal paths on explicit pool
// instances so lock waiters cannot consume ordinary runtime/provision capacity.
const serverAskAdmissionPool=boot.hold(createPool(environment.CONTENT_PROVISION_DATABASE_URL, API_DATABASE_POOLS.serverAskAdmission));
const legacyAskAdmissionPool=boot.hold(createPool(environment.DATABASE_URL, API_DATABASE_POOLS.legacyAskAdmission));
// Budget spec §2.6 (B6b): the room decision holds the site's day lock while the
// run is created, so its transaction takes a connection from a pool of its own —
// a decision waiting for the lock must never hold a connection the decision it
// waits for needs (packages/budget/src/spend-lock.ts). The runtime principal's
// URL on purpose: the hold, the wait row and the run's charge scope are
// debateai_runtime's grants (0083, 0084), never the content-provision role's. Row-level security S01 (X19, D29): the
// system login, which holds the same roles and reads every account's debates in flight for the site cap.
const roomDecisionPool=boot.hold(createPool(environment.API_SYSTEM_DATABASE_URL!, API_DATABASE_POOLS.roomDecision));
await boot.run("ask-admission-pools", async () => {
  if (serverAskAdmissionPool === contentProvisionPool
    || serverAskAdmissionPool === pool
    || legacyAskAdmissionPool === pool
    || legacyAskAdmissionPool === contentProvisionPool
    || legacyAskAdmissionPool === serverAskAdmissionPool) {
    throw new TypeError("ASK_ADMISSION_DATABASE_POOLS_MUST_BE_SEPARATE");
  }
});
const erasurePool = boot.hold(createPool(environment.ERASURE_DATABASE_URL, API_DATABASE_POOLS.erasure));
const dataExportPool = environment.DATA_EXPORT_STORE_PATH === undefined ? undefined : boot.hold(createPool(environment.DATA_EXPORT_DATABASE_URL!, API_DATABASE_POOLS.dataExport));
// Side-by-side spec §4, §6 (plan C3): which release is current, read every second (debateai_runtime holds EXECUTE on
// 0123's readers). With no release recorded a local API is current, as before; a hosted one is not.
// Held from here so a failed boot stops it; started before the boot's first background pass; stopped first at close.
// Final fix wave P1: on a pool of its own (the runtime principal's URL), so a burst of page reads queued on the runtime
// pool never holds its read past the 5 s stale bound (/readyz DATABASE_UNREACHABLE, the front pair marked down).
const releaseWatchPool = boot.hold(createPool(environment.DATABASE_URL, API_DATABASE_POOLS.releaseWatch));
// Row-level security S01 (PLAN S4.3; DECISIONS D29, D68): every statement a T1 pool makes outside a request — boot,
// background loops, jobs — runs on its system login, before any of them uses the pool; inside a request it runs on
// the T1 login with that request's account context. releaseWatchPool keeps none (0123's readers are definers).
setCrossAccountTarget(pool, systemPool);
setCrossAccountTarget(legacyAskAdmissionPool, systemPool);
setCrossAccountTarget(authorizationPool, authorizationSystemPool);
// Team alarms as rows (0258): each team alarm line this process writes is also kept as a row the Team page lists, by a background
// queue on the system login (the cross-account marker that may run core.record_team_alarm). It never slows or fails the work that
// raised the alarm: a full queue or a refused write drops the row and counts it in one journal line.
const teamAlarmRows = createTeamAlarmRowWriter({ pool: systemPool, source: "API" });
setTeamAlarmSink(teamAlarmRows.sink);
const releaseWatcher = new ReleaseWatcher({
  releaseKey: environment.RELEASE_KEY,
  hosted: environment.DEPLOYMENT_MODE === "hosted",
  reader: new PostgresReleaseStateReader(releaseWatchPool)
});
boot.hold({ end: async () => { releaseWatcher.stop(); } });
// DL7-F7: the hand-rolled pool cleanup this stage carried is the ledger's job
// now, and it covers the KEKs the old one never reached.
// Row-level security S01, FIX-S01-p1b (COR-B1): outside a request a T1 pool runs on its system target, so each role check
// runs on BOTH logins its statements can run as — its own connections (the T1 login of a request), then the target — and
// a DATABASE_URL naming the superuser, the authorization, erasure or content-provision login refuses here as before.
await boot.run("database-roles", () => attestEveryRoute(() => Promise.all([
  assertAccountErasureDatabaseRole(pool,erasurePool),
  assertAccountErasureDatabaseRole(legacyAskAdmissionPool,erasurePool),
  assertPublicationDatabaseRoleSeparation(pool, authorizationPool),
  ...(publicationCustody.cleanup ? [
    assertPublicationCleanupDatabaseRole(publicationCleanupPool)
  ] : []),
  assertContentProvisionDatabaseRole(pool,contentProvisionPool),
  assertContentProvisionDatabaseRole(pool,serverAskAdmissionPool),
  ...(dataExportPool === undefined ? [] : [assertDataExportDatabaseRoles(authorizationPool, dataExportPool)])
])));
// COR-B1: and the logins themselves — no T1 login reaches every account (an alias of a system login passes the URL
// compare and every check above), and each system login reaches them through the marker role only.
await boot.run("account-context-logins", () => assertAccountContextLogins({
  requestPools: [pool, legacyAskAdmissionPool, authorizationPool, releaseWatchPool],
  systemPools: [systemPool, authorizationSystemPool, roomDecisionPool]
}));
// NV-07: the restore fence. Before any policy read, any background pass and listen: a database older than this
// host's fence file has every long-lived bearer revoked and public reads held before it answers anything.
const restoreFencePath = boot.runSync("restore-fence-path", () => resolveRestoreFencePath(environment, billingCustodyPaths(environment)));
const restoreFence = restoreFencePath === null ? undefined
  : new FileRestoreFence({ path: restoreFencePath, repository: new PostgresRestoreFenceRepository(authorizationPool) });
const reportRestoreFence = (settlement: Awaited<ReturnType<FileRestoreFence["settle"]>>): void => {
  const line = restoreFenceJournalLine(settlement);
  if (line === null) return;
  if (settlement.outcome === "RESTORE_REVOKED") console.error(line); else console.info(line);
};
await boot.run("restore-fence", async () => { if (restoreFence !== undefined) reportRestoreFence(await restoreFence.settle()); });
const authPolicy = await boot.run("auth-policy", () => readAuthPolicy(pool, environment.REGISTER_VERSION));
const mfaPolicy = await boot.run("mfa-policy", () => readMfaPolicy(pool, environment.REGISTER_VERSION));
const sessionPolicy = await boot.run("session-policy", () => readSessionPolicy(pool, environment.REGISTER_VERSION));
const passwordResetPolicy = await boot.run("password-reset-policy", () => readPasswordResetPolicy(pool, environment.REGISTER_VERSION));
const backupEmailPolicy = await boot.run("backup-email-policy", () => readBackupEmailPolicy(pool, environment.REGISTER_VERSION));
const mfaRecoveryPolicy = await boot.run("mfa-recovery-policy", () => readMfaRecoveryPolicy(pool, environment.REGISTER_VERSION));
const recoveryPolicy = await boot.run("recovery-policy", () => readRecoveryPolicy(pool, environment.REGISTER_VERSION));
const admissionPolicy = await boot.run("admission-policy", () => readAdmissionPolicy(pool, environment.REGISTER_VERSION));
// B10 and NV-47: one limiter per process, shared by the routes (buildApi) and the question-language owner budget.
const admissionLimiter = new AdmissionLimiter(admissionPolicy);
/**
 * Paid plans G3a (amendment A14): the country gate runs only in hosted mode AND when the register
 * version in force publishes `countryPolicy` — one decision, countryPolicyInForce, which never reads
 * the row in local mode. The row is read under the ledger; the data files are opened
 * (GEOIP_PATHS_REQUIRED already guaranteed their paths in hosted mode) and held. While the gate is
 * in force a missing file refuses the boot with its own code and zeroes nothing it should not;
 * without it a missing file only turns the Italy approval's IP leg off (geo-lookup below, ADR-0038).
 */
const countryPolicy = await boot.run("country-policy", () => countryPolicyInForce(
  environment.DEPLOYMENT_MODE,
  () => readCountryPolicy(pool, environment.REGISTER_VERSION)
));
await boot.run("country-gate-admission", async () => {
  if (countryPolicy !== null && admissionPolicy.geoAvailability === null) {
    throw new TypedDomainError("GEO_AVAILABILITY_ADMISSION_UNSEALED",
      "A hosted register with countryPolicy must also seal the geoAvailability admission scope");
  }
});
/**
 * Italy clause approval S01 (R14, R16, R17): the same one lookup also answers the sign-up's IP leg, so it is opened
 * whenever hosted, gate or not. With the gate composed a failed open still refuses the boot; without it the IP leg is
 * turned off with one `italy_approval.ip_leg_off` line and the boot goes on. Local mode opens nothing.
 */
const geoLookup = boot.runSync("geo-lookup", () => composeGeoLookup({
  mode: environment.DEPLOYMENT_MODE,
  gateComposed: countryPolicy !== null,
  open: () => openGeoLookup({
    countryDbPath: environment.GEOIP_COUNTRY_DB_PATH!,
    torListPath: environment.TOR_EXIT_LIST_PATH!,
    onReloadFailure: (code) => console.error(JSON.stringify({ event: "geo.reload.failed", code }))
  }),
  log: (line) => console.error(line)
}));
if (geoLookup !== undefined) boot.hold({ end: async () => { geoLookup.close(); } });
/**
 * TASK 11 AMENDMENT (V-28, from task 8's review). The support chat's three
 * admission budgets are OPTIONAL members of the row, so a host pinned to an
 * older `REGISTER_VERSION` runs unmetered support reads and an unshared model
 * cap and says nothing. Hosted refuses; local keeps today's fail-open path.
 *
 * It is taken HERE and not beside `assertHostedCostEnvelopesSealed` at the top
 * of this file, because the question is about the row IN FORCE at this
 * deployment's register version — which needs the pool that only exists by now.
 * It is still the earliest moment the question can be asked.
 */
await boot.run("support-admission-scopes", async () => {
  assertHostedSupportAdmissionSealed(environment.DEPLOYMENT_MODE, admissionPolicy);
});
/**
 * V-28(2) and side-by-side spec §13: the SITE's money row — the application-wide daily ceiling and the band, which
 * follow the release, not the debate. In local mode there is no money to bound and nothing is read. The per-run half,
 * the story's reserve and the daily guard over them are each settings version's own: the admission loader composes
 * them over this row ("cost-envelope-policy", ./admission-settings.ts).
 */
const siteCostEnvelopePolicy = environment.DEPLOYMENT_MODE === "hosted"
  ? await boot.run("site-cost-envelope-policy", () => readCostEnvelopePolicy(pool, environment.REGISTER_VERSION))
  : null;
// With team funding in this release's own settings the version holds the funded staff roles; without it, the first row.
await boot.run("product-role-policy", () => readProductRolePolicyAsConfigured(pool, environment.REGISTER_VERSION,
  environment.STAFF_ACCESS.policyVersion === 2 && environment.STAFF_ACCESS.internalAllowancePolicy !== undefined));
// Exactly ONE process-owned Argon2 worker pool. It is created before the
// repository and the registration service, both of which receive this same
// instance, and every worker completes its ready handshake before `listen`, so
// no request can arrive while a worker is still booting.
// L2-F9: the pool cannot end the process itself, and a latched breaker means
// every credential route fails closed forever. `shutdown` does not exist yet at
// this point in the boot order, so the handler is late-bound; before it is
// installed the fallback still marks the process for its supervisor.
let announceArgon2BreakerTrip = (): void => { process.exitCode = 75; };
const argon2Pool = new Argon2WorkerPool({
  onBreakerTripped: () => { announceArgon2BreakerTrip(); }
});
boot.hold({ end: () => argon2Pool.close() });
await boot.run("argon2-pool", () => argon2Pool.ready());
const auditContextHasher = new AuditContextHasher(
  argon2Pool, sourceIpSalt, authPolicy.auditSourceIpKdf
);
// The hasher holds the Argon2 salt copy; it closes with the rest of the boot.
boot.hold({ end: async () => auditContextHasher.close() });
const identityRepository = new PostgresIdentityRepository(pool, auditContextHasher);
const countryGate = countryPolicy === null || geoLookup === undefined ? undefined : new CountryGate({
  policy: countryPolicy,
  lookup: geoLookup,
  audit: identityRepository,
  onAuditFailure: (code) => console.error(JSON.stringify({ event: "api.country_gate.audit_failed", code }))
});
sourceIpSalt.fill(0);
const hatchet = new Hatchet({
  token: environment.HATCHET_CLIENT_TOKEN, host_port: environment.HATCHET_HOST_PORT,
  api_url: environment.HATCHET_API_URL, tenant_id: environment.HATCHET_TENANT_ID,
  tls_config: { tls_strategy: environment.HATCHET_TLS_STRATEGY }
});
// Side-by-side spec §2, §4 (plan C task C4): every send goes to the run's OWN release's task, read per send; a release
// that no longer serves the run is never sent to (its never-claimed job closed FAILED, its waiver written, one owner
// line per key per half hour). recordSetupFailure is not fenced by release, so the default repository can close it.
// 0254: the closed job's failure row on the request pool's system login (X42), as every setup failure's.
const dispatcher = new ReleaseRoutedDispatcher({
  client: hatchet,
  workflowName: environment.HATCHET_WORKFLOW_NAME,
  hosted: environment.DEPLOYMENT_MODE === "hosted",
  lookup: new PostgresRunReleaseLookup(pool),
  work: new WorkItemRepository(pool),
  failureRow: (failure) => recordSetupFailureRow(pool, failure),
  waive: async (runId) => { await recordSpendWaiver(pool, runId, "RELEASE_NOT_SERVED"); },
  alert: createReleaseNotServedAlert()
});
const deploymentMakers = await boot.run("deployment-makers", () => readDeploymentMakerCapability(pool, environment.REGISTER_VERSION));
const discoveryPolicy = await boot.run("discovery-policy", () => readPanelDiscoveryPolicy(pool, environment.REGISTER_VERSION));
/**
 * DL7-F7 (fix wave A-I2): a SYNCHRONOUS decision answers to the boot ledger
 * like every awaited one. A hosted first boot whose vendor credential file is
 * mis-permissioned refuses here — `PROVIDER_AUTHORIZATION_FILE_UNUSABLE` —
 * and used to end the process by top-level throw with three KEKs, the
 * blind-index key and the audit salt live in memory and no `api.boot.failed`
 * line. `boot.runSync` closes the ledger newest-first and names the stage.
 */
const providerTargetsJson = boot.runSync("provider-discovery-targets", () => {
  if (environment.PROVIDER_DISCOVERY_TARGETS_JSON === undefined) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGETS_REQUIRED");
  }
  return environment.PROVIDER_DISCOVERY_TARGETS_JSON;
});
// The security review's 0171: 0048's writer of a provider's probe is the cross-account marker's alone, as the discovery below takes a provider's
// latest probe for healthy while it is fresh and probes only the others. So each probe it makes, inside the asking request, is recorded on this
// pool's system login (the cross-account site X37); it reads the latest probes on the request login, as before.
const probeReader = new ProviderProbeRepository(pool);
const probeRecorder = new ProviderProbeRepository(crossAccountPool(pool, "X37"));
const probes: ProviderDiscoveryProbeStore = Object.freeze({
  readLatest: (providerRefs) => probeReader.readLatest(providerRefs),
  record: (observation) => probeRecorder.record(observation)
});
// V-9(c) and V-28, the one decision (parseDeclaredProviderTargets, provider-discovery.ts; side-by-side §13, S14, shared
// with the practice and check-version): the register's configured set, the runner's mode decision over the DECLARED
// targets (before any credential file is resolved), and a hosted debate target's price.
const declaredProviderTargets = boot.runSync("provider-targets", () => parseDeclaredProviderTargets({
  targetsJson: providerTargetsJson, configuredProviders: deploymentMakers.configuredProviders,
  mode: environment.DEPLOYMENT_MODE, nodeEnv: environment.NODE_ENV
}));
// Addition D16: the guarded fetch reaches the gates through the env's gate part (one per process); each settings
// version's rosters, roles and gate terms are the admission loader's (its stages "preview-line-up",
// "preview-scorecard-conflict" and "preview-budget-gate"). The pair is built in one shared place
// (preview-gate-fetches.ts), which the operator's trial of the two AI checks builds its own pair from too.
const previewGateFetches = previewGate === undefined ? undefined : createPreviewGateFetches(previewGate);
const previewFetch = previewGateFetches?.fetch;
// NV-58: the fast language check gives up at its own short limit (policy.fastCheck.timeoutMs, 1-15 s), far inside the
// gate's 1,200 s; its ports half-close on that abort, so a check the gate already sent is delivered and dropped,
// never a lost paid reply that halts the team's gate. The content checks (publication-check/gate-transport.ts) take
// it for the same reason: their limits too are far inside the gate's, and one still in the gate's queue is cancelled
// before it is sent. Probes and every other caller take the first one.
const previewLanguageCheckFetch = previewGateFetches?.halfCloseFetch;
// Every call of this server to an AI goes through one guard, which asks the call's gate for its count first: with a vendor out of reach, no
// press and no check made again and again may be what stops its gate for everybody. So the two fetches above are handed to the guard alone.
// A debate's own calls are the runner's, another process. A gate's last try is the current release's: during a switch two servers run.
const gateCountLog = createGateCountLog((line) => { console.error(JSON.stringify(line)); });
const personGates = previewGate === undefined ? undefined : createPersonGates(gateCountLog.over(personGatePortsOf(previewGate)), undefined, undefined,
  { mayTryLast: () => releaseWatcher.ownIsCurrent() });
const pressFetch = personGates === undefined || previewFetch === undefined ? undefined : personGates.behind(previewFetch);
const pressLanguageCheckFetch = personGates === undefined || previewLanguageCheckFetch === undefined ? undefined
  : personGates.behind(previewLanguageCheckFetch);
// The support chat and the Report button take the last one too: they are a person's own press as well, and with no backup AI they would
// otherwise stay off after an outage until somebody else's call is answered.
// The content checks': nobody pressed for each of them and they have their backups, so they leave a gate that has counted twice alone.
const contentCheckFetch = personGates === undefined || previewLanguageCheckFetch === undefined ? undefined
  : personGates.behind(previewLanguageCheckFetch, PERSON_GATE.othersUpTo);
// Fresh-site estimate (owner rulings 2026-10-22): the estimate's trusted minimum and per-depth starting figures, sealed as
// the optional costEstimateStartPolicy row. Hosted only (only the room estimates); absent = null = today's estimate (20
// samples, the run's maximum while short); a malformed row refuses this boot (COST_ESTIMATE_START_POLICY_INVALID).
// Side-by-side spec §13: a SITE row (settings-classification.ts), so it is read once from the site version and handed to
// the admission loader in its site context (every version's estimator starts from it), never read per version.
const costEstimateStartPolicy = environment.DEPLOYMENT_MODE === "hosted"
  ? await boot.run("cost-estimate-start-policy", () => readCostEstimateStartPolicy(pool, environment.REGISTER_VERSION))
  : null;
/**
 * Budget spec 2026-09-28 §2.4–§2.7 and the paid-plans spec §2.4 (B6b): THE ROOM's boot questions and its site parts.
 * Hosted, and only once the site's costEnvelopePolicy row carries the band; without it the API answers exactly as
 * today (the daily guard's 429 and its 30-minute reservation). B4a's one readiness check comes first (R-5): billing
 * switched on without a billingPlans row, or without the band, refuses this boot by name (BILLING_PLANS_UNRESOLVED /
 * BILLING_REQUIRES_ENVELOPE_MEMBERS, A22); it answers the plans when billing is on and null when it is off. Billing on
 * supplies each person's windows and pins every started run to its person (R-19); billing off leaves the room the
 * site's day alone and writes no charge scope. A version WITHOUT the band builds no room and no waker, so a run already
 * waiting would never start: that boot is refused (WAITING_LINE_REQUIRES_BAND) while the line lists any run — publish
 * such a version only once the line is empty. Side-by-side spec §13: asked BEFORE the admission loader, because billing
 * on or off is a site member the loader's picker and run-ceiling stages read; the room itself is built after it, over
 * the site version's estimator ("ask-room-composition").
 */
const askRoomReadiness = environment.DEPLOYMENT_MODE === "hosted" && siteCostEnvelopePolicy !== null
  ? await boot.run("ask-room", async () => {
      // Side-by-side spec §13 (S14, ruling R57): the one decision check-version and the practice ask too
      // (admission-settings.ts): billing ready, the band, then (with the band) the sealed askRoomReads budget (paid plans
      // P4-G, ruling C7, go-live row 31: ASK_ROOM_ADMISSION_UNSEALED; publish kit v3 asks the same question before sealing).
      const readiness = decideAskRoomReadiness({
        envelope: siteCostEnvelopePolicy,
        admission: admissionPolicy,
        policy: await readBillingPolicy(pool, environment.REGISTER_VERSION),
        plans: await readBillingPlans(pool, environment.REGISTER_VERSION)
      });
      if (readiness === null) {
        const stranded = await new RunWaitRepository(pool).countWaiting();
        if (stranded > 0) {
          throw new TypedDomainError(
            "WAITING_LINE_REQUIRES_BAND",
            "Questions are waiting in line, and a register version without the band has no waker to start them"
          );
        }
        return undefined;
      }
      const { band, billingPlans } = readiness;
      const spend = new PostgresModelSpendStore(pool);
      const entitlements = billingPlans === null ? null : new EntitlementRepository(pool);
      // Side-by-side spec §9 (C17), the runner's rule (B14): no funding read and no funding refusal at boot. The selection
      // is shared by every live release and moved by the newest; a grant is checked against the policy of the version it
      // was issued with, never the pointer, and a new ask reads the pointer only to know whether funding is switched on.
      // So a selection made by another release (another version or content, switched on or off) needs no restart here.
      // The team's funding tools are the staff runtime's (createStaffRuntime: one api.funding.selection_differs line).
      // A person's month keeps the plan numbers it started with (billing-core plans-in-force.ts): every reader of a
      // person's limits in this process, the refund and the upgrade credit included, asks this one reader.
      const plansInForce = billingPlans === null ? undefined
        : createBillingPlansInForce({ pool, ownVersion: environment.REGISTER_VERSION, ownPlans: billingPlans });
      const fundedAllowance = entitlements === null || billingPlans === null ? undefined
        : new FundingAwarePersonAllowanceSource({allowances:new PostgresInternalAllowanceRepository(pool),entitlements,plans:billingPlans,closeBasisPoints:band.closeBasisPoints,...(plansInForce === undefined ? {} : { plansInForce })});
      // Since C17 the `?? new BillingPersonAllowanceSource(...)` fallback is unreachable (billing on → always
      // funding-aware); kept until its wiring pins are retired with it.
      const personAllowance = entitlements === null || billingPlans === null
        ? NO_PERSON_ALLOWANCE
        : fundedAllowance ?? new BillingPersonAllowanceSource({
          entitlements, plans: billingPlans, closeBasisPoints: band.closeBasisPoints,
          ...(plansInForce === undefined ? {} : { plansInForce })
        });
      return Object.freeze({ runPolicy: siteCostEnvelopePolicy, band, spend, entitlements, fundedAllowance, personAllowance, billingPlans, plansInForce });
    })
  : undefined;
// V-30(1): the support chat's model is configuration, on the SAME mode decision
// the debate targets take above. Hosted refuses a relay target here exactly as
// it refuses one there; local keeps today's relay path. Parsed HERE, above the
// admission loader, whose question-language stage's hosted fast check borrows this target's key
// (P2L Task 19, pre-flight PF-L36); the support chat below receives this same target.
const supportModelTarget = boot.runSync("support-model-target", () =>
  (environment.SUPPORT_MODEL_TARGET_JSON === undefined
    ? undefined
    : parseSupportModelTargetJson(environment.SUPPORT_MODEL_TARGET_JSON,{
      mode: environment.DEPLOYMENT_MODE,nodeEnv: environment.NODE_ENV
    })));
const supportCompanyLine = supportCompanyNotListedLine(supportModelTarget);
if (supportCompanyLine !== null) console.error(supportCompanyLine);
// Task 19 fix round 2 (Minor 6): the support target's key file is read ONCE at boot, through the same custody loader,
// by whichever reader comes first (the hosted question-language route, else the support adapter); the other gets the
// same value. Both readers are at boot, so the adapter sees exactly what it read before. Cleared once the support
// adapter is built, so this process keeps no copy beyond the adapter's own.
const supportCredentialReads = new Map<string,string>();
const readSupportCredentialOnce = (path: string): string => {
  const known = supportCredentialReads.get(path);
  if (known !== undefined) return known;
  const value = readCustodyAuthorizationHeader(path);
  supportCredentialReads.set(path, value);
  return value;
};
/**
 * The site's own cost of a call no person pays for (0118's writer), built once for its users: the fast language check, a clarifying call
 * or a dig's brief nobody got an answer from, and a call of the start step that answered after its person was told that the time ran out. 0171: the writer is the cross-account marker's alone, so each record runs inside the ask's request on its site (X30),
 * the system login, and the probe asks that login.
 */
const siteCheckSpend = Object.freeze({
  writerPresent: () => languageCheckSpendWriterPresent(crossAccountPool(pool, "X30")),
  record: (entry: LanguageCheckSpendEntry) => recordLanguageCheckSpend(crossAccountPool(pool, "X30"), entry)
});
/**
 * Side-by-side spec §13 (settings changes without an upload), API points 1-3 — THE SITE CONTEXT of the one per-version
 * admission loader (./admission-settings.ts): what follows this release, not a debate (the mode, the declared targets
 * and their prices, the preview's gate part and the env's line-up, the site's money row and band, billing, the stores,
 * the question-language route and its reference key). Read once, here; every version is loaded over it.
 */
const admissionSite: AdmissionSiteContext = boot.runSync("admission-site", () => buildAdmissionSiteContext({
  pool,
  environment,
  declaredProviderTargets,
  siteCostEnvelopePolicy,
  // Fresh-site estimate: the site's costEstimateStartPolicy row (hosted; null without it), every estimator's start.
  costEstimateStartPolicy,
  // B6b: the room is built exactly when its readiness answered (hosted, the site's row carries the band); paid plans
  // S2/S4b: billing is on exactly when that answer carries the plans (the loader's picker and run ceiling read it).
  askRoomReadiness: askRoomReadiness ?? null,
  questionLanguage: Object.freeze({
    /**
     * Question language (spec 2026-10-13), Task 19: with no preview configured the hosted side decides. It probes for
     * 0118's one writer (absent = the fast check stays off, HOSTED_BEFORE_SPEND_RECORD: never spend unrecorded) and reads
     * the support target's Anthropic key once, through the same custody loader the support chat uses. Each check is then
     * one run-less cost in the day's pot: the person's when it counts on their quota (./check-charge.ts), else the site's; a failed record is one code-only line. Ruling L-ROUTE:
     * a configured preview is PREVIEW (the guarded fetch with the Anthropic gate socket) or NONE, never HOSTED. There the
     * gate reserves and settles the money, and each call it was paid for is recorded here once, as on HOSTED.
     */
    // Side-by-side spec §13 (S14, ruling R57): the one route decision (question-language/boot.ts), check-version's too.
    routeFor: async ({ policy, dayCeilingMicros }: Readonly<{ policy: QuestionLanguagePolicy | null; dayCeilingMicros: number | null }>) => questionLanguageSiteRoute({
      mode: environment.DEPLOYMENT_MODE,
      policy,
      dayCeilingMicros,
      previewGate,
      previewFetch: pressLanguageCheckFetch,
      readCredential: () => supportAnthropicMessagesKey(supportModelTarget, readSupportCredentialOnce),
      spend: siteCheckSpend,
      daySpentMicros: (day) => new PostgresModelSpendStore(pool).readDaySpentMicros(day),
      // NV-47: the SITE_DAY room's own measure (spend plus counted holds), and the person's count of paid checks.
      siteHeldMicros: (day) => new PostgresModelSpendStore(pool).readSiteCountedHoldsMicros(day),
      ownerBudget: (ownerScope) => admissionLimiter.decide("languageChecks", ownerScope, new Date()),
      report: (line) => console.error(JSON.stringify(line))
    }),
    // CR-5: one key for every API process of this deployment, derived from the blind-index key loaded above.
    referenceKey: questionLanguageReferenceKeyFrom(blindIndexKey)
  }),
  log: (line: string) => console.error(line)
}));
/**
 * Side-by-side spec §13 — THE SITE VERSION, LOADED. Every admission read of this boot that belongs to a settings
 * version (the per-run money and the story's reserve with the daily guard and the room's estimator, the structural and
 * formula inputs, the preview's line-up and gate terms, the token ceilings, the debate shape, the length guidance, the
 * engine, the question language, the model scorecard and picker, the run ceiling against one call, the risk tier and
 * the role rotation) is made by `loadAdmissionSettings`, for REGISTER_VERSION, in one block under the boot ledger, with
 * main.ts's own stage names; a refusal names its stage and refuses the boot with the loader's own typed code, as before.
 */
const siteAdmission = await loadAdmissionSettings(pool, environment.REGISTER_VERSION, admissionSite, (name, run) => boot.run(name, async () => run()));
/**
 * Decisions 29 and 31 (dynamic step 2): the small call before a debate exists takes the language check's one route decision (preview: the gate; hosted:
 * the support target's key; local: none, so no questions) and counts in the person's quota through 0144's writer: without the writer, or without 0171's
 * reservation that names the person before each call while the request's session is live, no call (never spend unrecorded). The reservation runs on
 * the request pool, so inside a request it carries its session, and is probed on that login; the writer is the cross-account marker's alone since
 * 0171, so the record after the call runs on its site (X32), the system login, and is probed there. Above the support adapter, which clears the key
 * this process keeps. A hosted site with no day ceiling makes no call: nothing here may stop a boot.
 */
const askClarifyDayCeiling = siteAdmission.costEnvelope?.guardPolicy.dailyCeilingMicros ?? null;
// Stage 1 repairs (2026-12-24): a clarifying call nobody got an answer from is the site's cost, so its writer is asked for too: without it, no call.
const askClarifySiteWriter = await boot.run("ask-clarify-site-writer", () => siteCheckSpend.writerPresent());
// The owner's setting for how long that call may run and after how long the person may go on; absent, 120 s and 15 s. A row that does not parse refuses the start.
const askClarifyPolicy = await boot.run("ask-clarify-policy", async () =>
  (await readAskClarifyPolicy(pool, environment.REGISTER_VERSION)) ?? askClarifyPolicyStartValues());
const askClarifyWriter = await boot.run("ask-clarify-writer", async () => await askClarifyChargeWriterPresent(crossAccountPool(pool, "X32"))
  && await onOwnConnections(() => askClarifyReservationPresent(pool)));
// R22 decision 18: the abuse limits are the register's, on the server's own row; a version without it refuses here (ABUSE_LIMITS_UNRESOLVED).
const abuseLimits = await boot.run("abuse-limits", () => readAbuseLimits(pool, environment.REGISTER_VERSION));
/**
 * The calls before Start and the Starts they were made for: given on the request's own connection at Start, and, for a call that ends after it,
 * on the site of the clarifying call's charge (X32), the system login, for its person may have signed out by then.
 */
const beforeStart = createBeforeStartLinks({
  give: (input) => linkBeforeStartCalls(pool, input),
  giveLate: (input) => linkBeforeStartCalls(crossAccountPool(pool, "X32"), input),
  report: (line) => console.error(JSON.stringify(line))
});
/**
 * The two checks of a question, at Next and at Start, on the person's quota: the clarifying call's writer and site (X32). Without the writer they
 * stay the site's own cost; the checks themselves run either way.
 */
const checkCharges = !askClarifyWriter ? undefined : createCheckCharges({
  record: (entry) => recordAskClarifyCharge(crossAccountPool(pool, "X32"), entry),
  making: beforeStart.making,
  clock: () => new Date(),
  report: (line) => console.error(JSON.stringify(line))
});
const askClarify = await boot.run("ask-clarify", async () => createAskClarify({
  limits: abuseLimits.askClarify,
  deadlineMs: askClarifyPolicy.call_limit_ms,
  goOnMs: askClarifyPolicy.go_on_ms,
  transportFor: !askClarifyWriter || !askClarifySiteWriter || (previewGate === undefined && askClarifyDayCeiling === null) ? null : askClarifyTransportFor(await questionLanguageSiteRoute({
    mode: environment.DEPLOYMENT_MODE,
    policy: ASK_CLARIFY_ROUTE_POLICY,
    dayCeilingMicros: askClarifyDayCeiling,
    previewGate,
    previewFetch: pressFetch,
    readCredential: () => supportAnthropicMessagesKey(supportModelTarget, readSupportCredentialOnce),
    // The route's own recorder goes unused: each call's charge is the person's or the site's (`record` and `recordSite`, below). The probes above stand for this one.
    spend: { writerPresent: async () => askClarifyWriter && askClarifySiteWriter, record: async () => undefined },
    daySpentMicros: (day) => new PostgresModelSpendStore(pool).readDaySpentMicros(day),
    // The clarify call's day pot stays what it was: the day's spend alone, without the site's counted holds that the
    // language check's pot adds. Its transport never asks the language check's per-person budget, so none is given.
    siteHeldMicros: async () => 0,
    ownerBudget: () => ({ allowed: false, reason: "LIMIT" }),
    report: (line) => console.error(JSON.stringify(line))
  })),
  record: (entry) => recordAskClarifyCharge(crossAccountPool(pool, "X32"), entry),
  recordSite: (entry) => siteCheckSpend.record(entry),
  reserve: (entry) => reserveAskClarifyCharge(pool, entry),
  making: beforeStart.making,
  clock: () => new Date(),
  report: (line) => console.error(JSON.stringify(line))
}));
/**
 * The dig brief: the clarifying call's route decision, writer, reservation and abuse limits (each person's brief calls counted apart from their
 * clarifying calls) and its limit (the setting's `call_limit_ms`, but at least 20 s), with its own model settings. Without either writer or the reservation, or on a hosted site with no day ceiling, no call: every
 * brief is NONE and the page offers the point's own words.
 */
const digBrief = await boot.run("dig-brief", async () => createDigBrief({
  limits: abuseLimits.askClarify,
  // Never below the 20 s a brief always had: the setting may be as low as 10 s for the clarifying call.
  deadlineMs: Math.max(20_000, askClarifyPolicy.call_limit_ms),
  transportFor: !askClarifyWriter || !askClarifySiteWriter || (previewGate === undefined && askClarifyDayCeiling === null) ? null : digBriefTransportFor(await questionLanguageSiteRoute({
    mode: environment.DEPLOYMENT_MODE,
    policy: DIG_BRIEF_ROUTE_POLICY,
    dayCeilingMicros: askClarifyDayCeiling,
    previewGate,
    previewFetch: pressFetch,
    readCredential: () => supportAnthropicMessagesKey(supportModelTarget, readSupportCredentialOnce),
    // The route's own recorder goes unused: each call's charge is the person's or the site's (`record` and `recordSite`, below).
    spend: { writerPresent: async () => askClarifyWriter && askClarifySiteWriter, record: async () => undefined },
    daySpentMicros: (day) => new PostgresModelSpendStore(pool).readDaySpentMicros(day),
    siteHeldMicros: async () => 0,
    ownerBudget: () => ({ allowed: false, reason: "LIMIT" }),
    report: (line) => console.error(JSON.stringify(line))
  })),
  record: (entry) => recordAskClarifyCharge(crossAccountPool(pool, "X32"), entry),
  recordSite: (entry) => siteCheckSpend.record(entry),
  reserve: (entry) => reserveAskClarifyCharge(pool, entry),
  making: beforeStart.making,
  reused: beforeStart.reused,
  clock: () => new Date(),
  report: (line) => console.error(JSON.stringify(line))
}));
/**
 * V4 start step, Task 31 (spec 2026-11-03 §3 and §4.1): the calls before Start go out only on the preview, and only where every
 * one of them can be charged to the person: a preview gate AND 0158's writer, asked of this login as step 2's writer is above
 * (never keyed on the deployment mode: the test site runs in hosted mode). The references are signed with a key derived from
 * the blind-index key, as the question-language key is, so every API process of this deployment verifies the others'.
 */
const preStartWriter = await boot.run("pre-start-writer", () => onOwnConnections(() => preStartChargeWriterPresent(pool)));
const startStepKey = startStepKeyFrom(blindIndexKey);
const startStepRoute = startStepRouteOf({ previewGate, writerPresent: preStartWriter });
// Side-by-side spec §13 API point 2: every other version is loaded once, on first use, and kept (sealed versions never
// change); the site version is served from the boot's load.
const admissionCache = createAdmissionSettingsCache({
  load: (version) => loadAdmissionSettings(pool, version, admissionSite),
  seed: siteAdmission
});
/**
 * Side-by-side spec §13 API point 1, plan D1 and D8: the activation pointer's one runtime reader (at most one read a
 * second, on this main pool; empty = the site version). Read once at boot, so a login that cannot call the reader
 * refuses the boot. The pointer's version itself is NOT loaded here: an API boots before its switch, while the pointer
 * may name the other release's version, which this release may not have passed; asks reach this API only once it is
 * current, and the switch guarantees the current release passed the active version. (A release that is ALREADY current
 * looks at it once after the release watcher's first read, below: "active-settings-version-check", ruling R77.)
 */
const activeSettings = createActiveSettingsVersionReader({
  pool, siteVersion: environment.REGISTER_VERSION, log: (line) => { console.error(JSON.stringify(line)); }
});
await boot.run("active-settings-version", () => activeSettings.current());
// V-9(2): the ask-time health probe needs the same credential the runner uses, so it resolves each vendor's file
// through the same custody-checked seam. Side-by-side spec §13: only once the site version has loaded, so a version the
// boot refuses (a VALID scorecard under the preview's roster, a line-up the env contradicts) refuses before any
// credential file is read, as before the loader (the runner's order too).
const providerDiscoveryTargets = boot.runSync("provider-credentials", () =>
  resolveProviderTargetCredentials(declaredProviderTargets, readCustodyAuthorizationHeader));
const resolveProviderPanel = createProviderDiscoveryResolver({
  configuredProviders: deploymentMakers.configuredProviders,
  targets: providerDiscoveryTargets,
  probes,
  probeFreshnessMs: discoveryPolicy.probeFreshnessMs,
  probeTimeoutMs: previewGate === undefined ? environment.PROVIDER_PROBE_TIMEOUT_MS : PREVIEW_GLM_DEADLINE_MS,
  // Spec 2026-10-11 busy model §1-§3 and §3a: on the preview, one probe per model and no resend at ask
  // time; the round's busy models (an unbilled refusal) may sit out an ask (evaluateAskAdmission).
  ...(previewGate !== undefined ? { probeControlsFor: previewProbeControls, fetchImplementation: pressFetch!, previewRound: true }
    : environment.DEPLOYMENT_MODE === "hosted" ? { fetchImplementation: createRegisterOnlyFetch(fetch) } : {})
});
// B6b: THE ROOM, over the readiness answer above and the site version's estimator (each version's own estimator is
// its cap: `estimatorFor`).
const askRoomComposition = askRoomReadiness === undefined ? undefined : boot.runSync("ask-room-composition", () => {
  const { runPolicy, band, spend, entitlements, fundedAllowance, personAllowance, billingPlans } = askRoomReadiness;
  const estimator = siteAdmission.estimator;
  if (estimator === null) throw new TypeError("ASK_ROOM_ESTIMATOR_REQUIRED");
  const room = new AskRoom({
    lockPool: roomDecisionPool,
    spend,
    line: new RunWaitRepository(pool),
    estimator,
    estimatorFor: async (version) => (await admissionCache.admissionSettingsFor(version)).estimator!,
    // The typical shares a room read shows (they decide nothing): the site version's, or the question's version's.
    typicalEstimatorFor: async (version) => (version === undefined ? siteAdmission : await admissionCache.admissionSettingsFor(version))
      .typicalEstimator ?? null,
    // The expected figure: where it answers, the room measures, shows and holds a question by it (the same versions as above).
    expectedEstimatorFor: async (version) => (version === undefined ? siteAdmission : await admissionCache.admissionSettingsFor(version))
      .expectedEstimator ?? null,
    personAllowance,
    entitlements,
    billingPlans,
    ...(fundedAllowance === undefined ? {} : {funding:fundedAllowance}),
    dailyCeilingMicros: runPolicy.dailyCeilingMicros,
    closeBasisPoints: band.closeBasisPoints,
    waitingLinePerPerson: band.waitingLinePerPerson,
    // NV-43 (security audit run 3): with billing off, one owner's share of the site's day (the row's member, or half).
    ownerDayShareMicros: ownerDayShareMicrosOf(runPolicy),
    // Side-by-side spec §9, §13 (plan C8): at most SITE_CONCURRENT_DEBATES debates across releases, and an ask
    // admitted while this release is not current waits in line; both read inside the room's spend-decision lock.
    // Side-by-side spec §13 (C14, Task S13): with the site version, the gate reads the activation pointer on a waiting
    // debate's START transaction (this pool's login is the API's system login, which may read the pointer, D8, and
    // holds the cross-account marker the site count's run_work_is_parked needs since 0171).
    gate: new PostgresAskAdmissionGate({
      releaseKey: environment.RELEASE_KEY, hosted: environment.DEPLOYMENT_MODE === "hosted", siteVersion: environment.REGISTER_VERSION
    })
  });
  // B7a (the usage read) and B8 (the server-decided ask and its coarse fit)
  // reuse these same instances and this one readiness answer.
  return Object.freeze({ room, spend, estimator, entitlements, personAllowance, billingPlans });
});
const askRoom = askRoomComposition?.room;
// Side-by-side final fix wave P7: hosted without the room, the site's cap of debates at once and the SWITCHING hold (both read
// in the room's decision) do not hold. One content-free boot line on stderr; never a refusal.
const noSiteCapLine = siteCapBootLine({
  hosted: environment.DEPLOYMENT_MODE === "hosted", roomComposed: askRoom !== undefined
});
if (noSiteCapLine !== null) console.warn(noSiteCapLine);
/**
 * Paid plans (spec 2026-09-29 §2.3.4, §2.6 item 7; R1 A5; rulings R-5, R-28):
 * the server decides the ask ONLY when the room's composition carries billing —
 * hosted, the band published, and a billingPolicy saying enabled: true with its
 * plans (B6b's `ask-room` step asked `assertBillingReady`). The coarse fit reads
 * the room's own person windows, spend store and estimator.
 */
// Since C17 the `instanceof FundingAwarePersonAllowanceSource` guard below is always true when billing is on (billing on →
// always funding-aware); its false branch is unreachable, kept for now.
const askBilling: AskBilling | undefined = askRoomComposition === undefined
  || askRoomComposition.entitlements === null || askRoomComposition.billingPlans === null
  ? undefined
  : Object.freeze({
      plans: askRoomComposition.billingPlans,
      ...(askRoomComposition.personAllowance instanceof FundingAwarePersonAllowanceSource ? {funding:askRoomComposition.personAllowance} : {}),
      entitlements: askRoomComposition.entitlements,
      coarseFit: Object.freeze({
        personAllowance: askRoomComposition.personAllowance,
        spend: askRoomComposition.spend,
        estimator: askRoomComposition.estimator,
        // Side-by-side spec §13: the room's per-version estimator (S10 asks it for an ask admitted on another version).
        estimatorFor: async (version: number) => (await admissionCache.admissionSettingsFor(version)).estimator!
      }),
      clock: () => new Date()
    });
/**
 * Paid plans (spec 2026-09-29 §2.2 rule 1, §2.11; amendments R1 A22/A23; rulings R-5, R-7). Billing exists only
 * when this is the hosted site AND the billingPolicy row in force says enabled; local mode never reads the row.
 * Billing on must pass B4a's one readiness question (plans row + the three budget members), and only then is the
 * billing group of the environment validated, by name (BILLING_CONFIGURATION_INCOMPLETE:<KEY>), and SmartBill's
 * code built from the legal notice's facts before any secret is read (BILLING_COMPANY_FACTS_UNVERIFIED:cui while the
 * CUI is still bracketed, and :vat in SMARTBILL_CIF_FORM's "ro" form while the RO VAT code is; RULINGS-R3 R3-4), and
 * the facts every email prints checked the same way (:legalName, :registeredOffice, :emails.general; P2-M35).
 */
const billingPolicy: BillingPolicy | null = environment.DEPLOYMENT_MODE === "hosted"
  ? await boot.run("billing-policy", () => readBillingPolicy(pool, environment.REGISTER_VERSION))
  : null;
if (billingPolicy?.enabled === true) {
  await boot.run("billing-readiness", async () => {
    assertBillingReady({
      policy: billingPolicy,
      plans: await readBillingPlans(pool, environment.REGISTER_VERSION),
      envelope: await readCostEnvelopePolicy(pool, environment.REGISTER_VERSION)
    });
  });
}
/**
 * NETOPIA (spec 2026-10-05 §2.7.3, ruling C-9): which billing exists. ON is the whole of it; PROVIDER_ONLY (hosted,
 * billing off, NETOPIA's four settings all set) builds the NETOPIA connector alone, over which N9 serves NETOPIA's
 * message for the owner's test tool's orders; OFF builds nothing. A NETOPIA group set only in part, with billing off,
 * is one content-free line naming the first missing key, never its value.
 */
const billingMode: BillingMode = billingModeOf({
  hosted: environment.DEPLOYMENT_MODE === "hosted", billingEnabled: billingPolicy?.enabled === true, environment
});
const billingConnectors: BillingConnectors | null = billingMode === "ON"
  ? boot.runSync("billing-connectors", () => loadBillingConnectors({
      environment: readBillingEnvironmentGroup(environment),
      // RULINGS-R3 R3-4: SmartBill's CIF is built from the legal notice's facts (COMPANY, mirrored), never a setting.
      company: SELLER_COMPANY,
      recordsKey
    }))
  : null;
const providerOnlyConnectors: NetopiaConnectors | null = billingMode === "PROVIDER_ONLY"
  ? boot.runSync("billing-netopia-connectors", () => {
      assertProviderOnlyNotifySealed(admissionPolicy);
      return loadNetopiaConnectors({ environment: readNetopiaEnvironmentGroup(environment), recordsKey });
    })
  : null;
if (environment.DEPLOYMENT_MODE === "hosted" && billingMode === "OFF") {
  const missing = incompleteNetopiaKey(environment);
  if (missing !== null) console.error(JSON.stringify({ event: "billing.provider_only.incomplete", missing }));
}
/**
 * B3a (NETOPIA answers 2026-10-21): NETOPIA sends the saved card only in its first message about a payment, so a
 * verified message the database could not take is kept, sealed under the records key, in BILLING_NOTICE_SPOOL_PATH's
 * folder and replayed at the start and every 10 minutes. Optional (absent: one `billing.notice.spool_off` line once
 * the API listens, and such a message is only answered 503, as before); set, it must be an existing folder this
 * process can write, or the API refuses to start (BILLING_NOTICE_SPOOL_PATH_INVALID).
 */
const billingNoticeSpool = environment.BILLING_NOTICE_SPOOL_PATH === undefined
  ? undefined
  : boot.runSync("billing-notice-spool", () => new NoticeSpool({
      directory: assertNoticeSpoolDirectory(environment.BILLING_NOTICE_SPOOL_PATH!), recordsKey
    }));
/**
 * N9 (spec 2026-10-05 §2.7.3, ruling C-9): in the provider-only mode NETOPIA's message is the one billing route served.
 * The intake keeps the owner's test-tool orders' cards; every other verified message is stored as BILLING_OFF, with no
 * card, no job and no email. Nothing drains an outbox here, so the kick does nothing.
 */
const providerOnlyIntake = providerOnlyConnectors === null ? undefined : new NetopiaNoticeIntake({
  repository: new BillingRepository(crossAccountPool(pool, "X11")), jobs: new BillingJobQueries(crossAccountPool(pool, "X11")), trust: providerOnlyConnectors.noticeTrust,
  recordsKey: providerOnlyConnectors.recordsKey, paymentEnvironment: providerOnlyConnectors.paymentEnvironment,
  mode: "PROVIDER_ONLY", audit: consoleBillingAudit, kick: () => undefined,
  ...(billingNoticeSpool === undefined ? {} : { spool: billingNoticeSpool })
});
/**
 * F7 (final review data-1): the intake above keeps the owner's test-tool cards and every message's raw bytes, so the
 * provider-only mode runs the daily owner job's card steps alone (the tool cards revoked once a day old and purged a
 * day later, raw messages and the quarantine purged after 14 days), started with the API like the billing runtime.
 */
const providerOnlyJobs = providerOnlyConnectors === null ? undefined : createProviderOnlyJobs({
  pool, paymentEnvironment: providerOnlyConnectors.paymentEnvironment,
  publicAppUrl: providerOnlyConnectors.publicAppUrl, audit: consoleBillingAudit, clock: () => new Date(),
  reportPending: (code) => console.error(`[${code}]`),
  // B3a: the spool's replay every 10 minutes, as the billing runtime's.
  ...(billingNoticeSpool === undefined || providerOnlyIntake === undefined ? {} : { notices: providerOnlyIntake })
});
// The hosted preview takes real payments only with the owner's switch, and the switch only with NETOPIA's live system
// and the site version's billing on (the preview launcher checks the same, with the addresses and the egress proxy).
boot.runSync("preview-live-payments", () => assertPreviewLivePayments({
  preview: previewGate !== undefined,
  paymentEnvironment: (billingConnectors ?? providerOnlyConnectors)?.paymentEnvironment ?? null,
  billingOn: billingMode === "ON",
  flag: environment.PREVIEW_LIVE_PAYMENTS ?? null
}));
// A live boot refuses while rows of another payment system (NETOPIA's sandbox, or the previous card processor) are
// open: the live renewal pass never renews them, so they would stay ACTIVE for ever. The runbook's switch-on step
// closes them first.
if (billingConnectors?.paymentEnvironment === "live") {
  await boot.run("billing-other-system-records", async () => {
    assertOtherSystemRecordsClosed(await new BillingRepository(pool).openOtherSystemRecordCounts({
      paymentProvider: "netopia", paymentEnvironment: "live"
    }));
  });
  // W14 (P2-I19): nor while billing rows or open jobs are dated more than a day ahead (a moved sandbox clock's leftovers).
  await boot.run("billing-records-dated-ahead", async () => {
    assertNoRecordsDatedAhead(await new BillingRepository(pool).recordsDatedAhead(new Date()));
  });
}
// F7 (final review data-2): the reverse direction, which the runbook never takes: a sandbox boot refuses while live
// NETOPIA plans are open, so a sandbox API never runs over live customers' plans and cards.
if (billingConnectors?.paymentEnvironment === "sandbox") {
  await boot.run("billing-live-records-on-sandbox", async () => {
    const live = new BillingRepository(pool);
    assertOtherSystemRecordsClosed({
      subscriptions: await live.openNetopiaSubscriptionCount("live"),
      // The hosted preview's way back from real payments also waits for the live charges' open work (a payment not yet
      // final, a refund not yet recorded, their jobs: the credit note among them), which a sandbox API would leave undone.
      ...(previewGate === undefined ? { charges: 0, jobs: 0 } : await live.openNetopiaChargeWork("live"))
    });
  });
}
// PREVIEW_ASKS_OPEN_TO: asks open to strangers only with the room built and on the payment system the value names
// (./preview-asks-open.ts). A refusal names its code; once open, one content-free line says which opening runs.
boot.runSync("preview-asks-open", () => assertPreviewAsksOpenBoot({
  asksOpen: environment.PREVIEW_ASKS_OPEN, roomComposed: askRoom !== undefined,
  paymentEnvironment: billingConnectors?.paymentEnvironment ?? null
}));
const previewAsksOpenLine = previewAsksOpenBootLine(environment.PREVIEW_ASKS_OPEN);
if (previewAsksOpenLine !== null) console.warn(previewAsksOpenLine);
// With the listed buyers' value, how many accounts the team line lets buy: a count, never an id. The Owner's list of
// approved buyers (0186) changes with no restart, so this line leaves it out; the morning check reads it in the database.
const previewListedBuyersLine = previewListedBuyersBootLine(environment.PREVIEW_ASKS_OPEN, environment.PREVIEW_TEAM_USER_IDS);
if (previewListedBuyersLine !== null) console.warn(previewListedBuyersLine);
// V-3: over the RING, so a record still wrapped by the previous key opens for
// the length of a changeover. Writes stay under the current key. Under the
// ledger (A-I2) because the construction refuses a store path that is not one
// and a ring whose two keys are the same key.
const dekStore = boot.runSync("user-dek-store", () =>
  new FileUserDekStore(environment.USER_DEK_STORE_PATH, userKeks));
const authenticationRiskSignals = new PostgresAuthenticationRiskSignalRepository(
  pool,auditContextHasher,dekStore,recoveryPolicy.riskSignals.rawSignalRetentionMs,
  recoveryPolicy.riskSignals.maximumEvaluatorSignals
);
const consumerRecoveryPolicy=await boot.run("consumer-recovery-policy",()=>readConsumerRecoveryPolicy(pool,environment.REGISTER_VERSION));
const recoveryStartRepository = new PostgresRecoveryStartRepository(pool,auditContextHasher,dekStore);
const recovery = new RecoveryStartService({
  consumerPrepare:(input,source)=>consumerRecovery.prepareStart(input,source),
  mailDispatch:{dispatchRecoveryMail:prepare=>registration.dispatchRecoveryMail(prepare)},
  enumerationFloorMs: authPolicy.verification.enumerationResponseFloorMs,
  publicResponsePolicy: recoveryPolicy.publicResponse
});
const runKeyStore = boot.runSync("run-content-key-store", () =>
  new FileRunContentKeyStore(
    environment.USER_DEK_STORE_PATH,
    dekStore,
    async (ownerRef) => {
      // Row-level security S01 (X18h, D36): a run's owner may be another account (a public debate's), so api-system.
      const resolved = await crossAccount("X18h", () => pool.query<{ user_id: string }>(
        `SELECT user_id FROM identity."user"
         WHERE owner_ref=$1 AND state='active'`,
        [ownerRef]
      ));
      const userId = resolved.rows[0]?.user_id;
      if (userId === undefined) throw new TypeError("OWNER_REF_UNRESOLVED");
      return userId;
    },
    undefined,
    // NV-10: record-less run directories are skipped, not fatal; their count is logged once per change.
    { onUnattributedEntries:createUnattributedEntriesReporter((line)=>console.error(line)) }
  ));
// V4 start step, Task 39e (saved questions spec 2026-11-04 §3.1; owner answer S4 A): each question not started yet has a key of its own,
// wrapped by the person's user key exactly as a debate's run key is, in its own saved-questions/ folder under the same root. It opens a
// key only with the caller's own { userId, ownerRef } (the session's, the export claim's, or the account startResumeTick finishes a stopped
// reading for), so it looks no owner up itself: no cross-account site. The account closing, the saved-question service and the data export
// all use this one store.
const savedQuestionKeys = boot.runSync("saved-question-key-store", () => new FileSavedQuestionKeyStore(environment.USER_DEK_STORE_PATH, dekStore));
if (environment.CONTENT_ENCRYPTION_ENABLED === "true") {
  configureContentEncryption(pool, new ContentCipher(runKeyStore));
}
const socialProviders = (()=>{try{return new SocialProviders(socialConfigurations(environment.SOCIAL_PROVIDERS_JSON,environment.PUBLIC_APP_URL,()=>console.error('[SOCIAL_CONFIGURATION_IGNORED]')),environment.SOCIAL_SOCKET_PATH===undefined?undefined:new UnixSocialTransport(environment.SOCIAL_SOCKET_PATH));}catch{console.error('[SOCIAL_CONFIGURATION_INVALID]');return new SocialProviders([]);}})();
const socialRepository = new PostgresSocialIdentityRepository(authorizationPool,auditContextHasher,pool);
// Open sign-up mail (owner decision G5, 2026-10-09): the DNS question at the three entry points, 2 s, fail open.
// Ruling 2026-10-09: outside local mode the special-use endings (.test .example .invalid .localhost) are refused.
const mailDomainCheck = systemMailDomainCheck(environment.DEPLOYMENT_MODE, abuseLimits.mailDomainChecksPerMinute);
// The daily outbound mail limit (owner's rulings of 2026-11-01): every account-mail sender below asks this one gate just
// before it starts MAIL_SENDMAIL_PATH (address rule, suppression, the day's count). The limits are the register's
// outboundMailPolicy row (a version without it refuses here, OUTBOUND_MAIL_POLICY_UNRESOLVED). The count is in the
// database (migration 0170), so it survives restarts and uploads and every API copy shares it.
const outboundMailPolicy = await boot.run("outbound-mail-policy", () => readOutboundMailPolicy(pool, environment.REGISTER_VERSION));
const outboundMailStore = new PostgresOutboundMailStore(pool);
// A login that cannot read the count would refuse every mail at run time; say so at the start instead.
await boot.run("outbound-mail-store", () => attestEveryRoute(() => outboundMailStore.today()));
const outboundMailGate: OutboundMailGate = new OutboundMailGate({
  policy: outboundMailPolicy,
  blindIndexKey,
  ledger: outboundMailStore,
  suppression: outboundMailStore,
  report: (event) => { reportOutboundMail(event); }
});
// The owner's alert goes to the billing owner's address when the site has one; otherwise the journal line is the alert.
const reportOutboundMail = outboundMailReport({
  ownerAddress: billingConnectors?.ownerReportEmail,
  mail: new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  })
});
const registration = new RegistrationService({
  repository: identityRepository,
  socialRepository,
  mail: new SendmailMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    publicAppUrl: environment.PUBLIC_APP_URL,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  dekStore,
  blindIndexKey,
  policy: authPolicy,
  limiter: new InProcessAuthRateLimiter(
    authPolicy.rateLimits,
    authPolicy.rateLimitBucketCapacity,
    authPolicy.rateLimitRefusalAuditIntervalMs
  ),
  argon2: argon2Pool,
  // Paid plans L3b: the acceptance record's evidence is sealed under the records key (L1).
  legalAcceptance: { recordsKey },
  mailDomainCheck,
  // At the limit, sign-up and resend answer MAIL_DAILY_LIMIT ("try later") before any account work.
  outboundMail: outboundMailGate
});
// Paid plans L4: re-acceptance of the Terms and the Privacy Policy, over the acceptance record.
// Hosted: an account with no record owes both documents (it must accept before it can pay).
// Local: only a manifest floor makes a document owed, so local mode keeps today's behaviour
// (spec §2.2 rule 1, §2.3.2) until the owners move a floor.
const legal = new RepositoryLegalAcceptanceApplication({
  acceptances: new AcceptanceRepository(pool),
  recordsKey,
  owedWithoutRecord: environment.DEPLOYMENT_MODE === "hosted"
});
// Sign in with an emailed code (0200): the database's steps on the authorization pool, and the wake-up of its mail worker,
// which is built below with the account mail sender; until then a wake-up does nothing and the timer sends.
const emailSignInRepository = new PostgresEmailSignInRepository(authorizationPool, auditContextHasher);
let wakeEmailSignInMail: () => void = () => undefined;
const sessions = await boot.run("session-service", () => SessionService.create({
  repository: new PostgresSessionRepository(authorizationPool, auditContextHasher),
  ...(environment.STAFF_ACCESS.policyVersion === 2 ? {staffPrerequisites: new PostgresStaffPrerequisiteProducer(pool, auditContextHasher)} : {}),
  riskSignals:authenticationRiskSignals,
  onRiskSignalFailure:(error)=>console.error(
    "[LOGIN_RISK_SIGNAL_PENDING]",riskSignalFailureIdentity(error)
  ),
  // NV-04: the best-effort clear of the durable login TOTP round after a committed sign-in.
  onTotpLockoutClearFailure:(error)=>console.error(
    "[TOTP_LOGIN_LOCKOUT_CLEAR_PENDING]",riskSignalFailureIdentity(error)
  ),
  dekStore,
  argon2: argon2Pool,
  authPolicy,
  mfaPolicy,
  sessionPolicy,
  socialProviderBindings:async()=>(await socialProviders.available()).map(p=>p.configuration),
  emailCodes: { repository: emailSignInRepository, onQueued: () => { wakeEmailSignInMail(); } },
  // An emailed code that confirms an everyday action (0201): the same repository, and the same mail worker.
  emailConfirmCodes: { repository: emailSignInRepository, onQueued: () => { wakeEmailSignInMail(); } },
  // Remember this device (0208): on a remembered browser the password alone signs in, for 30 days.
  rememberedDevices: new PostgresRememberedDeviceRepository(authorizationPool, auditContextHasher),
  blindIndexKey
}));
const socialAuth = new SocialAuthService(socialRepository,socialProviders,sessions.consumerProducer(),{registration,security:new PostgresConsumerSecurityRepository(authorizationPool,auditContextHasher),authPolicy,blindIndexKey});
const consumerAccountMail=new SendmailConsumerAccountSender({executable:environment.MAIL_SENDMAIL_PATH,from:environment.MAIL_FROM,timeoutMs:authPolicy.channel.transportTimeoutMs,publicAppUrl:environment.PUBLIC_APP_URL,gate:outboundMailGate});
const consumerRecovery=new ConsumerRecoveryService(new PostgresConsumerRecoveryRepository(authorizationPool,auditContextHasher),sessions.consumerProducer(),{publicAppUrl:environment.PUBLIC_APP_URL,users:dekStore,argon2:argon2Pool,mfaPolicy,authPolicy,policy:consumerRecoveryPolicy,blindIndexKey,mail:consumerAccountMail,onMailFailure:()=>console.error('[CONSUMER_RECOVERY_MAIL_FAILED]')});
const onboardingEvidence=new OnboardingEvidenceService(new PostgresOnboardingEvidenceRepository(authorizationPool,auditContextHasher),sessions.consumerProducer(),recordsKey);
const consumerSecurityNotices=new ConsumerSecurityNoticeReconciler(new PostgresConsumerSecurityNoticeRepository(authorizationPool),dekStore,consumerAccountMail);
// Outside a request the authorization pool reaches its system login, the cross-account marker the worker's functions are granted to.
const emailSignInMail=new EmailSignInMailWorker({repository:new PostgresEmailSignInMailRepository(authorizationPool),users:dekStore,
  codeSender:new TemplatedMailSender({executable:environment.MAIL_SENDMAIL_PATH,from:environment.MAIL_FROM,timeoutMs:authPolicy.channel.transportTimeoutMs,gate:outboundMailGate}),
  noticeSender:consumerAccountMail,
  leaseMs:Math.min(60000,Math.max(1000,authPolicy.channel.transportTimeoutMs+authPolicy.channel.mailDispatchPreTransportWorkBudgetMs)),
  reportDiagnostic:code=>console.error(`[${code}]`)});
const triggerEmailSignInMail=createSingleFlightErasureReconciler(()=>emailSignInMail.reconcile(50),()=>console.error("[EMAIL_SIGN_IN_MAIL_PENDING]"));
// A code asked for in a request goes out at once, from the release that answered it. The worker runs as background work, outside
// the request's scope, so its statements reach the system login its functions are granted to, as on the timer.
wakeEmailSignInMail=()=>{outsideRequestScope(()=>triggerEmailSignInMail());};
let emailSignInMailTimer:ReturnType<typeof setInterval>|undefined;
const passwordResetRepository=passwordResetPolicy?new PostgresPasswordResetRepository(pool,auditContextHasher,environment.REGISTER_VERSION):undefined;
// COR-B1, V-12: the request path runs on the T1 login, the notification worker on the target: both are attested.
if(passwordResetRepository)await boot.run("password-reset-role",()=>attestEveryRoute(()=>passwordResetRepository.assertRole()));
const passwordReset=passwordResetRepository&&passwordResetPolicy?new PasswordResetService({repository:passwordResetRepository,users:dekStore,argon2:argon2Pool,authPolicy,mfaPolicy,passwordResetPolicy,blindIndexKey,reportDiagnostic:code=>console.error(`[${code}]`)}):undefined;
const passwordResetNotices=passwordResetRepository&&passwordResetPolicy?new PasswordResetNotificationWorker({repository:passwordResetRepository,users:dekStore,sender:new SendmailPasswordResetSender({executable:environment.MAIL_SENDMAIL_PATH,from:environment.MAIL_FROM,publicAppUrl:environment.PUBLIC_APP_URL,timeoutMs:authPolicy.channel.transportTimeoutMs,gate:outboundMailGate}),authPolicy,passwordResetPolicy,dispatch:operation=>registration.dispatchNoticeMail(operation),reportDiagnostic:code=>console.error(`[${code}]`)}):undefined;
const triggerPasswordResetReconciliation=passwordResetNotices?createSingleFlightErasureReconciler(()=>passwordResetNotices.reconcile(100),()=>console.error("[PASSWORD_RESET_RECONCILIATION_PENDING]")):undefined;
let passwordResetTimer:ReturnType<typeof setInterval>|undefined;
const backupEmailRepository=backupEmailPolicy?new PostgresBackupEmailRepository(pool,auditContextHasher,environment.REGISTER_VERSION):undefined;
const mfaRecoveryRepository=mfaRecoveryPolicy?new PostgresMfaRecoveryRepository(pool,auditContextHasher,environment.REGISTER_VERSION):undefined;
if(backupEmailRepository)await boot.run("backup-email-role",()=>attestEveryRoute(()=>backupEmailRepository.assertRole()));
if(mfaRecoveryRepository)await boot.run("mfa-recovery-role",()=>attestEveryRoute(()=>mfaRecoveryRepository.assertRole()));
const backupEmail=backupEmailRepository&&backupEmailPolicy?new BackupEmailService({repository:backupEmailRepository,users:dekStore,argon2:argon2Pool,authPolicy,mfaPolicy,policy:backupEmailPolicy}):undefined;
const mfaRecovery=mfaRecoveryRepository&&mfaRecoveryPolicy?new MfaRecoveryService({repository:mfaRecoveryRepository,users:dekStore,argon2:argon2Pool,authPolicy,mfaPolicy,policy:mfaRecoveryPolicy,blindIndexKey}):undefined;
// 0188: the person's side of the Owner's permit for a locked-out account. It runs on the login the email route for a lost
// authenticator app runs on (0188 grants its steps to that route's role) and shares that route's per-source window, so
// it is built only where that route is.
const recoveryPermitRepository=mfaRecoveryRepository?new PostgresRecoveryPermitRepository(pool):undefined;
const recoveryPermit=recoveryPermitRepository&&mfaRecoveryRepository?new RecoveryPermitService({repository:recoveryPermitRepository,sources:mfaRecoveryRepository,users:dekStore,argon2:argon2Pool,authPolicy,blindIndexKey}):undefined;
const emailRecoverySender=new SendmailEmailRecoverySender({executable:environment.MAIL_SENDMAIL_PATH,from:environment.MAIL_FROM,publicAppUrl:environment.PUBLIC_APP_URL,timeoutMs:authPolicy.channel.transportTimeoutMs,gate:outboundMailGate});
const emailRecoveryWorkers=[...(backupEmailRepository?[new EmailRecoveryNotificationWorker({flow:"backup_email",repository:backupEmailRepository,users:dekStore,sender:emailRecoverySender,authPolicy,dispatch:operation=>registration.dispatchNoticeMail(operation),reportDiagnostic:code=>console.error(`[${code}]`)})]:[]),...(mfaRecoveryRepository?[new EmailRecoveryNotificationWorker({flow:"mfa_recovery",repository:mfaRecoveryRepository,users:dekStore,sender:emailRecoverySender,authPolicy,dispatch:operation=>registration.dispatchNoticeMail(operation),reportDiagnostic:code=>console.error(`[${code}]`)})]:[]),...(recoveryPermitRepository?[new EmailRecoveryNotificationWorker({flow:"recovery_permit",repository:recoveryPermitRepository,users:dekStore,sender:emailRecoverySender,authPolicy,dispatch:operation=>registration.dispatchNoticeMail(operation),reportDiagnostic:code=>console.error(`[${code}]`)})]:[])];
const triggerEmailRecoveryReconciliation=emailRecoveryWorkers.length?createSingleFlightErasureReconciler(()=>reconcileEachIndependently(emailRecoveryWorkers,100),()=>console.error("[EMAIL_RECOVERY_RECONCILIATION_PENDING]")):undefined;
let emailRecoveryTimer:ReturnType<typeof setInterval>|undefined;

boot.hold({end:async()=>{await passwordResetNotices?.close();for(const worker of emailRecoveryWorkers)await worker.close();}});

const mfa = new MfaEnrollmentService({
  repository: identityRepository,
  consumerRepository: new PostgresConsumerAuthRepository(authorizationPool,auditContextHasher),
  sessions: sessions.consumerProducer(),
  dekStore,
  argon2: argon2Pool,
  policy: mfaPolicy
});
// Explicit v2 composition retains current-state checks and refuses unavailable operator readiness.
const staffAccess = environment.STAFF_ACCESS.policyVersion === 2
  ? new StaffAccessService(new PostgresStaffRepository(crossAccountPool(pool, "X14")), sessions) : undefined;
// Explicit protected adapters, config custody, installation and policy are startup-only gates. A stale ACK
// proof or readiness publication never blocks boot: Team tools start locked (one api.staff.tools_locked line)
// and each staff action re-checks readiness, so an operator unlock needs no restart. A staff change's alert maps its
// key user on the system login (X14, 0171); the dispatcher drains on `pool`, outside any request, so on it too. A team
// invitation leaves as the site's own mail, like every other mail to an account.
const staffAlerts = environment.STAFF_ACCESS.policyVersion === 2
  ? await boot.run("staff-activation", () => createStaffRuntime({environment:environment.STAFF_ACCESS as Extract<typeof environment.STAFF_ACCESS,{policyVersion:2}>,registerVersion:environment.REGISTER_VERSION,publicAppUrl:environment.PUBLIC_APP_URL,pool,mappingPool:crossAccountPool(pool, "X14"),keys:dekStore,
    invitationMail:new TemplatedMailSender({executable:environment.MAIL_SENDMAIL_PATH,from:environment.MAIL_FROM,timeoutMs:authPolicy.channel.transportTimeoutMs,gate:outboundMailGate}),
    deploymentMode:environment.DEPLOYMENT_MODE,billingPlans:askRoomComposition?.billingPlans??null,providerTargets:declaredProviderTargets,toolsUnlockAlerts:environment.STAFF_TOOLS_UNLOCK_SOCKET_PATH!==undefined,log:code=>console.error('[STAFF_ALERT_FAILURE]',code)})) : undefined;
if (staffAlerts !== undefined) boot.hold({end:()=>staffAlerts.close()});
// Row-level security (X27, merge onto synthesis-flag S04): the staff notice loops read another account's address, another
// account's identity row, so the reader runs on the cross-account target.
const readAccountEmail = accountEmailReader(crossAccountPool(pool, "X27"), dekStore);
// Decision 24: 0142's definers only, and the notices open the named account's address through the same reader.
const teamLimitRepository = new PostgresTeamLimitRepository(pool);
const publicReviewRepository = new PostgresPublicReviewRepository(pool);
const publicFlagRepository = new PostgresPublicFlagRepository(pool);
// 0194: 0194's three request functions, on the request login under the caller's session.
const publicDebateUpvoteRepository = new PostgresPublicDebateUpvoteRepository(pool);
// 0186: the preview's approved buyers. The yes or no at the pay button and the Owner's list and changes run on the request
// login, whose billing role holds 0186's grants. The Owner's look-up of a typed address and the shortened addresses on the
// list read other accounts' rows, so they run on the system login (X39), and only after the Owner's authority is checked.
// The list counts only on the preview with billing on, the sandbox's payments or real ones; with billing off the routes
// answer 404 and the buyer rule never reads it. The page is told which payments the list buys with.
const previewBuyerAccounts = crossAccountPool(pool, "X39");
const previewBuyerRepository = previewGate === undefined ? undefined : new PostgresPreviewBuyerRepository(pool, previewBuyerAccounts);
const previewBuyerStaff = previewBuyerRepository === undefined || billingConnectors === null ? undefined : {
  repository: previewBuyerRepository, readEmail: accountEmailReader(previewBuyerAccounts, dekStore),
  blindIndex: (address: string) => createEmailBlindIndex(blindIndexKey, address),
  teamUserIds: environment.PREVIEW_TEAM_USER_IDS ?? [], applies: environment.PREVIEW_ASKS_OPEN === "everyone-with-listed-buyers",
  paymentEnvironment: billingConnectors.paymentEnvironment
};
// 0188: the Owner's list of asks to get back into an account, and the door that approves or refuses one, run on the
// request login, whose billing role holds 0188's grants. The shortened address of each asking account and whether it
// ever paid are other accounts' rows, so they are read on the system login (X40), only after the Owner's authority is
// checked. Without the person's side there is nothing to decide, and the routes answer 404.
const recoveryPermitAccounts = crossAccountPool(pool, "X40");
const recoveryPermitStaff = recoveryPermit === undefined ? undefined : {
  repository: new PostgresRecoveryPermitStaffRepository(pool, recoveryPermitAccounts), readEmail: accountEmailReader(recoveryPermitAccounts, dekStore)
};
// "Read this reply" (0235): an AI reply's debate is another account's, so its seal is opened on the request pool's system target
// (X41): the debate's own content lease and its key, as the staff publication review's readers do (X28), and nothing else. The
// route calls it only after 0235's door allowed the opening, wrote it down and handed the sealed reply back, and asks the door
// again before it shows anything.
const openProblemReply = ({ runId, artifactId, sealed }: Readonly<{ runId: string; artifactId: string; sealed: CryptoEnvelope }>) => crossAccount("X41", () =>
  withRunContentLease(pool, [runId], async () => openedReplyOf(await decryptContentForRun<unknown>(pool, runId, "ledger.raw_artifact", artifactId, sealed, null))));
// The door to a failed task's content (0258): the task's debate is another account's, so its sealed values (a prompt, a reply, a page's
// text and its quotes, a refused prompt) are opened on the request pool's system target (X45), under the debate's own content lease and
// key, and nothing else. The route calls it only after 0258's door allowed the opening, wrote it down and handed the sealed values
// back, and asks the door again before it shows anything.
const openFailedTaskItem = ({ runId, values }: Readonly<{ runId: string; values: readonly FailedTaskSealedValue[] }>) => crossAccount("X45", () =>
  withRunContentLease(pool, [runId], async () => {
    const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
    try {
      return values.map((value) => decryptLeasedContentForRun<unknown>(leased, value.carrier, value.key, value.sealed, null));
    } finally {
      await leased.close();
    }
  }));
// 0257: what the team's Reopen needs of a debate's own person and of its runner, exactly as the person's own Continue reads them (the
// ask room's pool and the site's day, the hand-over and the wake below): read across accounts (X44), since a staff member's request
// carries the staff member's account, and the debate is another person's. The ids it reads are never shown.
const failedTaskAcross = <T,>(read: () => Promise<T>): Promise<T> => crossAccount("X44", read);
const failedTaskHandover = runHandoverOf({
  ownReleaseKey: environment.RELEASE_KEY,
  readRunReleaseNow: (runId) => new PostgresDigModelRepository(pool).readRunReleaseNow(runId),
  versionPassed: (version) => settingsVersionPassed(pool, environment.RELEASE_KEY, version),
  activeVersion: () => readActiveSettingsVersionOn(pool, environment.REGISTER_VERSION),
  resumeInRelease: (ownerRef, runId, releaseKey, registerVersion) =>
    new PostgresDigModelRepository(pool).resumeInRelease(ownerRef, runId, releaseKey, registerVersion)
});
const failedTaskWake = continuedRunWake({
  claimableWorkItemOf: (runId) => new WorkItemRepository(pool).claimableWorkItemOfRun(runId),
  dispatch: (job) => dispatcher.dispatch(job)
});
const failedTaskRoom: FailedTaskRoom | undefined = askRoom === undefined || askRoomComposition === undefined || askRoomReadiness === undefined ? undefined : {
  personHasRoom: async (ownerRef, now) => !(await failedTaskAcross(() => askRoom.readPersonPool(ownerRef, now))).empty,
  personRoomBackAt: (ownerRef, now) => failedTaskAcross(() => askRoom.readPersonRoomBackAt(ownerRef, now)),
  siteDayHasRoom: async (now) => await askRoomComposition.spend.readDaySpentMicros(costEnvelopeDay(now)) < askRoomReadiness.runPolicy.dailyCeilingMicros
};
const failedTaskReopen: Omit<FailedTaskReopenPorts, "repository"> = {
  ...(failedTaskRoom === undefined ? {} : { room: failedTaskRoom }),
  handover: { destinationOf: (runId) => failedTaskAcross(() => failedTaskHandover.destinationOf(runId)), resumeInRelease: failedTaskHandover.resumeInRelease },
  wake: { wake: (runId) => failedTaskAcross(() => failedTaskWake.wake(runId)) }
};
// "What is going on right now" (0282): each gate's two reads, and the AIs of each plan by this release's settings. Off the preview: none.
const rightNowGates = previewGate === undefined ? undefined : rightNowGateReadsOf(previewGate);
const rightNowLineUp = rightNowGates === undefined ? undefined
  : rightNowLineUpOf(rightNowGates, previewPlanTierRosters(siteAdmission.previewConfig, PLAN_TIER_ROSTERS));
const staffHttp = staffAccess === undefined || staffAlerts === undefined ? undefined : {
  access: staffAccess, sessions, repository: new PostgresStaffRepository(crossAccountPool(pool, "X14")),
  webauthn: new StaffWebAuthnService(new PostgresStaffRepository(crossAccountPool(pool, "X14")), {publicAppUrl: environment.PUBLIC_APP_URL}),
  intents: staffAlerts.intents, readiness: staffAlerts.readiness,
  targetInvitationTransport: staffAlerts.targetInvitationTransport,
  teamLimit: { repository: teamLimitRepository },
  publicFlags: { repository: publicFlagRepository, withKey: async <T,>(publicationRef: string, runId: string, use: (cipher: PreparedPublicationCipher) => T): Promise<T> => {
    if (publications === undefined) throw new Error("STAFF_UNAVAILABLE");
    return publications.withReviewKey(publicationRef, runId, use);
  } },
  publicReview: { repository: publicReviewRepository, withKey: async <T,>(publicationRef: string, runId: string, use: (cipher: PreparedPublicationCipher) => T): Promise<T> => {
    if (publications === undefined) throw new Error("STAFF_UNAVAILABLE");
    return publications.withReviewKey(publicationRef, runId, use);
  } },
  ...(staffAlerts.funding === undefined ? {} : { funding: staffAlerts.funding }),
  emailBlindIndex: (address: string) => createEmailBlindIndex(blindIndexKey, address),
  ...(previewBuyerStaff === undefined ? {} : { previewBuyers: previewBuyerStaff }),
  ...(recoveryPermitStaff === undefined ? {} : { recoveryPermits: recoveryPermitStaff }),
  // 0196: a public dig's last steps that failed, and another try (the Owner's, on the API's billing role, as the buyers' list).
  failedSteps: { repository: new PostgresFailedDigStepsRepository(pool) },
  // The Owner's AI cost reads, on the API's billing role, as the failed steps' list.
  aiCost: { repository: new PostgresAiCostRepository(pool) },
  // The AI problems read (0234, through 0235's door for the Owner or a reader) and every AI call of one debate (0236, the same door
  // rule), on the API's billing role, as the AI cost reads.
  aiProblems: { repository: new PostgresAiProblemsRepository(pool), readingOffered: environment.IMPROVE_READING_OFFERED === "true",
    siteShare: (context: StaffContext, tokenHash: string, runIds: readonly string[]) => new PostgresLateWorkStaffRepository(pool).readSiteShare(context, tokenHash, runIds) },
  // Late, not lost (0242): the stories and reports that did not finish, behind the same door rule, and the Owner's "Try again".
  lateWork: { repository: new PostgresLateWorkStaffRepository(pool), readingOffered: environment.IMPROVE_READING_OFFERED === "true" },
  // 0257: the debates and digs that did not finish, behind the same door rule, and Reopen with the reads above.
  failedTasks: { repository: new PostgresFailedTasksStaffRepository(pool), readingOffered: environment.IMPROVE_READING_OFFERED === "true",
    reopen: failedTaskReopen },
  // Reading the AIs' work (0235): its doors on the API's billing role, as the AI problems read; the seal opened by openProblemReply.
  aiWork: { offered: environment.IMPROVE_READING_OFFERED === "true", repository: new PostgresAiWorkReadRepository(pool), openSealed: openProblemReply },
  // The help chat's saved conversations (0252): its doors on the API's billing role, as the AI work's; the turns opened under the
  // support master key (composed further down, before any request is served) only after the database wrote the opening down.
  // The door to a failed task's content (0258): its doors on the API's billing role, as the AI work's; the seal opened by
  // openFailedTaskItem. The team alarms' list (0258), under the late-work list's rule.
  failedTaskDoor: { offered: environment.IMPROVE_READING_OFFERED === "true", repository: new PostgresFailedTaskDoorRepository(pool), openSealed: openFailedTaskItem },
  teamAlarms: { repository: new PostgresTeamAlarmsStaffRepository(pool), readingOffered: environment.IMPROVE_READING_OFFERED === "true" },
  // The counts of each minute (0282), for any current member of the team, on the API's billing role; no gate is asked.
  ...(rightNowLineUp === undefined ? {} : { rightNow: { repository: new PostgresRightNowStaffRepository(pool), lineUp: rightNowLineUp, diagnosticOf: apiOperationalErrorDiagnostic } }),
  helpChats: { repository: new PostgresHelpChatReadRepository(pool),
    openTurns: (conversationId: string, wrappedKey: string, turns: Parameters<typeof openHelpChatTurns>[3]) => openHelpChatTurns(supportKeys, conversationId, wrappedKey, turns) },
  // The Owner's spending gates, on the preview only: each gate's socket in the gate settings, and 0209's door (the key proof
  // used and the audit row written before a gate is asked to re-open) on the API's billing role, as the recovery permits' door.
  ...(previewGate === undefined ? {} : { gates: { ports: gateStatePortsOf(previewGate, { details: true }), repository: new PostgresGateReopenRepository(pool) } }),
  // The key touch unlocks the team tools (0245), only where the server names root's request service: the member's note and read on
  // the API's billing role, as 0242's doors, and the socket that wakes root, which reads the note from the database itself.
  ...(environment.STAFF_TOOLS_UNLOCK_SOCKET_PATH === undefined ? {} : { toolsUnlock: { repository: new PostgresToolsUnlockRepository(pool),
    poke: createToolsUnlockSocketPoke(environment.STAFF_TOOLS_UNLOCK_SOCKET_PATH) } })
};
// Self-service profile/recovery capabilities use the existing authorization
// role and account DEK custody, beside purpose-bound TOTP grant rotation.
const accountProfile = new AccountProfileService({
  repository: new PostgresAccountProfileRepository(authorizationPool, auditContextHasher),
  users: dekStore
});
const recoveryEmail = new RecoveryEmailService({
  repository: new PostgresRecoveryEmailRepository(authorizationPool, auditContextHasher),
  users: dekStore,
  blindIndexKey,
  mail: new SendmailRecoveryEmailMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    publicAppUrl: environment.PUBLIC_APP_URL,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  mailDomainCheck
});
const emailChange = new EmailChangeService({
  repository: new PostgresEmailChangeRepository(authorizationPool, auditContextHasher),
  users: dekStore,
  blindIndexKey,
  mail: new SendmailEmailChangeMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    publicAppUrl: environment.PUBLIC_APP_URL,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  // NV-12: request and resend share one per-account budget of confirmation mails (the register's outbound limits).
  sendLimit: {
    maximumSends: authPolicy.verification.outboundSendMax,
    windowMs: authPolicy.verification.outboundSendWindowMs
  },
  mailDomainCheck
});
/**
 * V4 start step, Task 36: THE ONE chosen paths store, on the runtime pool (its login holds debateai_runtime, the only role granted
 * core.record_start_paths and core.read_start_paths, 0159): the AskApplication seals a run's chosen paths through it (the START_PATHS
 * setup step) and reads them when a waiting debate is let in again; buildApi gets the same object.
 */
const startPaths = new PostgresStartPathsStore(pool);
const application = new PostgresAskApplication(pool, dispatcher, {
  /**
   * Side-by-side spec §13: the members a settings version decides (its preview line-up and gate terms, the daily guard
   * without the room, the envelope basis, the risk tier, the picker, the role rotation, the shape, length, engine and
   * question-language rows), by the ONE mapping, for the site version: the defaults. `admissionSettings` below hands S10's
   * per-ask read the active version's, by the same mapping.
   */
  ...admissionSettingsOfVersion(siteAdmission),
  // Step 1: the preview's team; keyed on the env's gate part (ruling R25).
  ...(previewGate === undefined ? {} : { previewTeamUserIds: environment.PREVIEW_TEAM_USER_IDS ?? [] }),
  // PREVIEW_ASKS_OPEN_TO: any signed-in account may ask instead of the team; the waker then starts any account's runs.
  ...(previewGate === undefined || environment.PREVIEW_ASKS_OPEN === undefined ? {} : { previewAsksOpen: true as const }),
  strangerSampleRate: environment.STRANGER_SAMPLE_RATE,
  // Side-by-side spec §1: every run this API admits carries its own checked release key.
  releaseKey: environment.RELEASE_KEY,
  batteryVersion: environment.BATTERY_VERSION,
  settlementWatchHandle: environment.SETTLEMENT_WATCH_HANDLE,
  // V-28(2) / B6b: the room when it is composed, INSTEAD of the daily guard (the mapping hands the guard only without
  // the room: the site context gives the guard no store then); neither locally.
  ...(askRoom === undefined ? {} : { room: askRoom, waitingLine: askRoom }),
  // Migration 0294: a debate waits for AIs in that line, and the waker looks at the gates' own counts and the last health checks for them.
  ...(askRoom === undefined || previewGate === undefined ? {} : { waitingAis: createWaitingAis({
    addresses: declaredProviderTargets, gates: gateStatePortsOf(previewGate, { details: true }),
    readLatest: (providerRefs) => probeReader.readLatest(providerRefs), readAbsentSince: (providerRef) => new RunWaitRepository(pool).absentSince(providerRef)
  }) }),
  ...(askBilling === undefined ? {} : { billing: askBilling }),
  resolveDiscoveredPanel: resolveProviderPanel,
  // Side-by-side spec §13 API points 1-2: the active version (the pointer, or the site version while it is empty) and
  // each version's members, loaded once and kept.
  admissionSettings: {
    activeSettingsVersion: () => activeSettings.current(),
    admissionSettingsFor: async (version) => admissionSettingsOfVersion(await admissionCache.admissionSettingsFor(version))
  },
  // V4 start step, Task 36: the chosen paths (sealed at the START_PATHS setup step, read at re-admission) and a debate's purpose
  // lines, which the setup step records with them; without the store a v2 ask with chosen paths fails START_PATHS_STORE_UNAVAILABLE.
  startPaths,
  purposeLines: postgresPurposeLines(pool)
},undefined,contentProvisionPool,Object.freeze({
  server:serverAskAdmissionPool,legacy:legacyAskAdmissionPool
}));
// Verdict story (spec 2026-09-26 §10): the owner reads stories through the
// API's runtime pool; decryption uses the content encryption configured above.
const storyRepository = new StoryRepository(pool);
const publicationCipher = publicationCustody.keys
  ? boot.runSync("publication-key-store", () => new PublicationCipher(new FilePublicationKeyStore(
      environment.PUBLICATION_KEY_STORE_PATH!,corpusKeks!
    )))
  : undefined;
// Debate shape P2c (spec 2026-10-12 §3.3 step 8): the debate page's map view, for the
// owner's route and for the snapshot a publication takes, on the same runtime pool. P2b's
// reader checks no owner, so the view asks core.run_is_owned_by first (pre-flight PF-C16).
const mapViews = new RepositoryAnswerMapViewApplication(
  new MapChoiceRepository(pool),
  runOwnerCheckFrom((text, values) => pool.query<{ owned?: boolean; run_id?: string }>(text, values))
);
// Stage 1, Task 13: the end game a debate goes public with, its first version's (0280), and whether it asked for a thing at all.
const publicEndGames: PublicEndGameReader = Object.freeze({
  readEndGame: (runId: string, version: "first") => new PostgresPathResultsRepository(pool).readEndGame(runId, version),
  runHasEndGame: (runId: string) => new PostgresPublicPageRepository(pool).runHasEndGame(runId)
});
const publicationKeyCustody = publicationCipher === undefined || !publicationCustody.cleanup
  ? undefined
  : new PostgresPublicationApplication(
      new PostgresPublicationRepository(pool, auditContextHasher),
      publicationCipher,
      undefined,
      new PostgresPublicationRepository(publicationCleanupPool,auditContextHasher),
      new RepositoryPublicationStoryReader(storyRepository),
      mapViews,
      // Final fix wave P5: an unparsable public snapshot is a newer release's only when its run is stamped by one.
      { ownReleaseKey: environment.RELEASE_KEY, readRunReleaseKey: (runId) => application.readRunReleaseKey(runId),
        readRunOneCompany: (runId) => application.readRunOneCompany(runId),
        readRunOtherCompanyChecked: (runId) => application.readRunOtherCompanyChecked(runId) },
      // Decision 13: what contributions and reports added to the page since its first snapshot.
      {
        readUpdates: (publicationRef) => new PostgresPublicDebateRunnerRepository(pool).readPageUpdates(publicationRef),
        readReports: (publicationRef) => new PostgresPublicPageRepository(pool).readReports(publicationRef),
        readReportOutcomes: (publicationRef) => new PostgresPublicPageRepository(pool).readReportOutcomes(publicationRef),
        readCards: (publicationRef) => readPublicCards(pool, publicationRef),
        readOverlay: (publicationRef) => new PostgresPublicReviewRepository(pool).readOverlay(publicationRef),
        isHeld: (publicationRef) => new PostgresPublicReviewRepository(pool).isHeld(publicationRef),
        // Migration 0281: the pieces beside the page's copies, its end game and its advice flag (debateai_runtime's, as readReports).
        readResult: (publicationRef) => new PostgresPublicPageRepository(pool).readResult(publicationRef),
        recordResult: (publicationRef, ownerRef, first, advice) => new PostgresPublicPageRepository(pool).recordResult(publicationRef, ownerRef, first, advice),
        runHasEndGame: publicEndGames.runHasEndGame,
        runKeepsEndGame: (runId) => new PostgresPublicPageRepository(pool).runKeepsEndGame(runId)
      },
      // NV-07: a detected restore holds public reads until the owner releases the hold.
      () => restoreFence?.publicReadsHeld() ?? false,
      publicEndGames
    );
// Public routes only when publication is served (NV-11); custody alone never serves a debate.
const publications = environment.PUBLICATION_ENABLED === "true" ? publicationKeyCustody : undefined;
// Side-by-side spec §4 (plan C3): the first read is awaited (a failure is recorded, never thrown), then it polls.
await boot.run("release-watcher", () => releaseWatcher.start());
/**
 * Ruling R77 (final fix wave F2c): a release that is ALREADY current (a restart, not a staged boot) loads the active
 * version once and asks whether it passed it; either failing prints the loud ADMISSION_ACTIVE_VERSION_UNAVAILABLE line
 * (an env change after a restart, or a FAIL on the pair, would otherwise hold every new debate silently). It never
 * refuses the boot (never throws): a staged release boots before its switch, as the pointer's comment above says.
 */
await boot.run("active-settings-version-check", () => checkActiveSettingsVersionAtBoot({
  current: releaseWatcher.ownIsCurrent(),
  activeSettingsVersion: () => activeSettings.current(),
  admissionSettingsFor: (version) => admissionCache.admissionSettingsFor(version),
  passed: (version) => settingsVersionPassed(pool, environment.RELEASE_KEY, version),
  alarm: activeVersionAlarm,
  log: (line) => { console.error(line); }
}));
let publicationCleanupTimer: ReturnType<typeof setInterval> | undefined;
let publicPageTimer: ReturnType<typeof setInterval> | undefined;
let publishRequestTimer: ReturnType<typeof setInterval> | undefined;
let publishRequestSweep: PublishRequestSweep | undefined;
let cleanedVersionTimer: ReturnType<typeof setInterval> | undefined;
let publicReviewPurgeTimer: ReturnType<typeof setInterval> | undefined;
if (publicationKeyCustody !== undefined) {
  // Crash-orphan publication keys are claimed and removed before the process
  // can accept traffic. Both bounded outboxes continue reconciling while the
  // process is live; an item failure is reported only after later items in the
  // same batch were given a chance to complete.
  //
  // DL7-F7 (fix round 1): these two run DURING the boot and were the last
  // awaits outside the ledger — indented inside this block, which is exactly
  // what the old line-based scan could not see. A publication pool that refuses
  // here used to leave every key live and print no `api.boot.failed` line.
  //
  // Side-by-side spec §4 (plan C7): the boot pass runs only when the watcher's first read (awaited above) says this
  // release is current, and the 30-second pass is gated, so a release that becomes current later cleans within a tick.
  if (releaseWatcher.ownIsCurrent()) {
    await boot.run("publication-key-cleanup", async () => {
      await publicationKeyCustody.reconcileKeyProvisionCleanup();
      await publicationKeyCustody.reconcileKeyCleanup();
    });
  }
  publicationCleanupTimer = gatedInterval(releaseWatcher, () => {
    void Promise.all([
      publicationKeyCustody.reconcileKeyProvisionCleanup(),
      publicationKeyCustody.reconcileKeyCleanup()
    ]).catch(() => console.error("[PUBLICATION_KEY_CLEANUP_PENDING]"));
  },30_000);
}
if (environment.PUBLICATION_ENABLED !== "true") {
  // NV-11: without custody nothing can destroy a publication key, so IF this database ever held publications, an
  // erasure with publication history stalls (reported by the erasure attention line); say so once at boot.
  if (publicationCipher === undefined) console.error("[PUBLICATION_CUSTODY_NOT_CONFIGURED]");
  else if (!publicationCustody.cleanup) console.error("[PUBLICATION_KEY_CLEANUP_NOT_CONFIGURED]");
}
// C-1: before the erasure coordinator, which shreds an erased owner's support keys on this credential.
const supportPool = boot.hold(createPool(environment.SUPPORT_DATABASE_URL, API_DATABASE_POOLS.support));
const accountErasureRepository = new PostgresAccountErasureRepository(
  erasurePool,auditContextHasher,contentProvisionPool
);
const accountErasure = new AccountErasureCoordinator(
  accountErasureRepository,dekStore,runKeyStore,publicationCipher,
  new PostgresSupportShredRepository(supportPool),{
    // V4 start step, Task 39e (owner answer S4 A): closing the account destroys every question key it finds by the owner_ref, then the
    // account key (Task 39d's step); the same store the service and the export use.
    savedQuestionKeys
  }
);
const teamLimitNoticesTimer = startTeamLimitNotices({
  repository: teamLimitRepository,
  mail: new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  readEmail: readAccountEmail
}, releaseWatcher);
// Decision 32: the Owner's and the member's notices about an allowance, through the same loop and mail.
const allowanceNoticesTimer = startTeamLimitNotices({
  repository: new PostgresInternalAllowanceRepository(pool),
  mail: new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  readEmail: readAccountEmail
}, releaseWatcher);
// Decision 33: both accounts hear of every review step, content-free, through the same loop.
const publicReviewNoticesTimer = startTeamLimitNotices({
  repository: publicReviewRepository,
  mail: new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  readEmail: readAccountEmail
}, releaseWatcher);
// Decision 35: both accounts hear that a debate was hidden automatically or a report waits, content-free.
const publicFlagNoticesTimer = startTeamLimitNotices({
  repository: publicFlagRepository,
  mail: new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  readEmail: readAccountEmail
}, releaseWatcher);
// 0242: a story or a report whose automatic tries stopped, once for each round, to the team's support mailbox (LATE_WORK_NOTICE_TO):
// ids and codes only. With no mailbox set nothing is sent (one content-free line says so); the team page still lists the item.
if (environment.LATE_WORK_NOTICE_TO === undefined) console.warn("[LATE_WORK_NOTICE_TO_UNSET]");
const lateWorkMailTimer = environment.LATE_WORK_NOTICE_TO === undefined ? undefined : startLateWorkMail({
  repository: new PostgresLateWorkMailRepository(pool),
  mail: new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  publicAppUrl: environment.PUBLIC_APP_URL,
  to: environment.LATE_WORK_NOTICE_TO
}, releaseWatcher);
// 0242: room for a late story's next try, found by the same check a Start gets (every hold counted, the story's whole worst case as
// one write), on the Starts' own admission lock with the loop's short bounds; each gate's figure is read before the lock. The runner
// takes only tries granted in the last two minutes. No preview gate: no check.
const lateWorkRoomTimer = startLateWorkRoom({
  repository: new PostgresLateWorkRoomRepository(systemPool),
  gate: async () => (await admissionCache.admissionSettingsFor(environment.REGISTER_VERSION)).previewBudgetGate
}, releaseWatcher);
// 0157: every person a review step affects gets a statement of reasons (DSA Art 17). It replaces 0156's content-free notice: this release no longer
// claims 0156's queue, so nobody gets both from it; twelve months on, the typed facts and the quote go.
const moderationStatementRepository = new PostgresModerationStatementRepository(pool);
const moderationStatements = new ModerationStatementReconciler(moderationStatementRepository, dekStore, new TemplatedMailSender({
  executable: environment.MAIL_SENDMAIL_PATH,
  from: environment.MAIL_FROM,
  timeoutMs: authPolicy.channel.transportTimeoutMs,
  gate: outboundMailGate
}), environment.PUBLIC_APP_URL);
// 0157 (D4): the answers to people who report, and the sweep of a report left CHECKING (it goes to a person after five minutes).
const publicFlagMailRepository = new PostgresPublicFlagMailRepository(pool);
const publicFlagAnswers = new PublicFlagAnswerReconciler(publicFlagMailRepository, dekStore, new TemplatedMailSender({
  executable: environment.MAIL_SENDMAIL_PATH,
  from: environment.MAIL_FROM,
  timeoutMs: authPolicy.channel.transportTimeoutMs,
  gate: outboundMailGate
}), environment.PUBLIC_APP_URL);
// 0269: the notices to people who keep a private copy of a public debate, mailed only while the site offers copies (PRIVATE_COPY_OFFERED):
// with the switch off this loop asks nothing. Its doors are the cross-account marker's, so it asks them on the system login.
const copyNotices = environment.PRIVATE_COPY_OFFERED === "true" ? new CopyNoticeReconciler(copyNoticeRepositoryOf(systemPool), dekStore, new TemplatedMailSender({
  executable: environment.MAIL_SENDMAIL_PATH,
  from: environment.MAIL_FROM,
  timeoutMs: authPolicy.channel.transportTimeoutMs,
  gate: outboundMailGate
}), environment.PUBLIC_APP_URL) : null;
// M5 (owner, 10 Nov 2026): the statements and the reporters' answers each in their own try, so one failing (its claim, a settle) never skips the other.
const moderationNoticesTimer = gatedInterval(releaseWatcher, createSingleFlightErasureReconciler(async () => {
  try { await moderationStatements.reconcile(100); } catch { console.error("[MODERATION_STATEMENT_PENDING]"); }
  try { await publicFlagAnswers.reconcile(100); } catch { console.error("[PUBLIC_FLAG_ANSWER_PENDING]"); }
  if (copyNotices !== null) { try { await copyNotices.reconcile(100); } catch { console.error("[COPY_NOTICE_PENDING]"); } }
  await publicFlagMailRepository.settleStuck();
  await moderationStatementRepository.deleteWordsDue();
}, () => console.error("[MODERATION_STATEMENT_PENDING]")), 30_000);
// The staff threat reports were removed (2026-11-19); reports a database may still hold from before 0171 are still erased when due,
// until the migration that drops the schema. The sweep runs on the system login (the cross-account marker holds it since 0171).
const threatReportErasureTimer = startThreatReportErasure({ repository: new PostgresThreatReportRepository(pool) }, releaseWatcher);
const privateErasure = new PrivateRunErasureCoordinator(
  new PostgresPrivateRunErasureRepository(erasurePool,auditContextHasher),
  runKeyStore,publicationCipher
);
// 0190: a public debate the end-of-debate check deletes comes down first, on the system login outside any request (the
// erasure login stays as the release before attests it); the publication key cleanup above destroys its key, and the next
// pass erases it as a private debate.
const synthesisCheckErasure = new SynthesisCheckErasureCoordinator(
  new PostgresSynthesisCheckErasureRepository(erasurePool), runKeyStore, publicationCipher,
  (line) => console.error(line), new PostgresCheckDeletedPublicPageRepository(pool)
);
// 0269: the site's deletion of the private copies whose public debate stayed closed for good past their keep days, only while the site
// offers copies (PRIVATE_COPY_OFFERED): with the switch off nothing of it runs. The synthesis-check erasures below then finish each run.
const closedCopyErasure = environment.PRIVATE_COPY_OFFERED === "true" ? closedCopyErasureOf(erasurePool) : null;
// A person's Delete (0295): the press and the passes on the erasure login, the person's own reads on the API's pool inside their request.
const debateDeletions = new DebateDeletionCoordinator(new PostgresDebateDeletionRepository(erasurePool), privateErasure);
const ownDeletions = new PostgresOwnDeletionsRepository(pool);
const debateDeletion = new PostgresDebateDeletionApplication(debateDeletions, ownDeletions, pool);
// The debates as the API's own background work reads them: none that is being deleted, so no check is asked about one and none goes public.
const standingDebates = withoutLeavingDebates(application, debateDeletion);
const erasureApplication=new PostgresAccountErasureApplication(
  accountErasureRepository,privateErasure
);
const erasureNotifications = new AccountErasureNotificationReconciler(
  accountErasureRepository,dekStore,new SendmailSecurityNotificationSender({
    executable:environment.MAIL_SENDMAIL_PATH,
    from:environment.MAIL_FROM,
    timeoutMs:authPolicy.channel.transportTimeoutMs,
    gate:outboundMailGate
  })
);
const reconciliationSource = () => Object.freeze({
  ip:"background",userAgent:"debateai-account-erasure-reconciler",requestId:randomUUID()
});
const reconcileErasure = async ():Promise<void> => {
  // Completion notifications must be acknowledged while the user DEK still
  // exists. Account cleanup runs last, so a same-cycle ACK can open the
  // authoritative SQL gate before any key destruction begins.
  try { await consumerSecurityNotices.reconcile(100); } catch { console.error('[CONSUMER_SECURITY_NOTICE_PENDING]'); }
  // K02 (NV-08): each stage has its own catch, so one failing stage (or one owner the intent trigger refuses) never
  // skips the stages after it. The SQL gates (completion-notice readiness, PREPARE's intent and cleanup checks) are
  // what order the stages safely; this order only lets a same-cycle ACK open the gate. A failed stage still makes
  // the pass reject, so [ACCOUNT_ERASURE_RECONCILIATION_PENDING] keeps its meaning.
  await runErasureReconcileChain([
    { stage:"erasure-notice", work:()=>erasureNotifications.reconcile(100) },
    { stage:"run-key-provision", work:()=>accountErasure.reconcileRunKeyProvisionIntents(100) },
    // synthesis-flag S04: the synthesis-check erasures run first in this stage, under their own catch and line, so a
    // failing pass of theirs neither holds the private erasures back nor fails the stage; the stage reports the private
    // debates' outcomes, as before.
    { stage:"private-run-erasure", work:async()=>{
      let outcomes: Awaited<ReturnType<typeof privateErasure.reconcile>> = [];
      if (closedCopyErasure !== null) { try { await closedCopyErasure.run(); } catch { console.error('[CLOSED_COPY_ERASURE_PENDING]'); } }
      try { await synthesisCheckErasure.reconcile(100); } catch { console.error('[SYNTHESIS_CHECK_ERASURE_PENDING]'); } await privateErasure.reconcile(reconciliationSource(),100).then((found)=>{ outcomes = found; });
      return outcomes;
    } },
    { stage:"account-erasure", work:()=>accountErasure.reconcile(reconciliationSource(),100) }
  ],(line)=>console.error(line));
};
const triggerErasureReconciliation=createSingleFlightErasureReconciler(
  reconcileErasure,
  ()=>console.error("[ACCOUNT_ERASURE_RECONCILIATION_PENDING]")
);
// Side-by-side spec §4 (plan C7): this timer and every background timer below run their work only while this release
// is current (gatedInterval, unref'd); the post-listen one-shots run each time it becomes current (end of this file).
const erasureReconcileTimer=gatedInterval(releaseWatcher,triggerErasureReconciliation,30_000);
// NV-07: advance the restore fence every minute while current, so a copy taken now is caught at its restore.
const triggerRestoreFenceAdvance=createSingleFlightErasureReconciler(
  async ()=>{ if (restoreFence !== undefined) reportRestoreFence(await restoreFence.settle()); },
  ()=>console.error("[RESTORE_FENCE_ADVANCE_PENDING]")
);
const restoreFenceTimer=gatedInterval(releaseWatcher,triggerRestoreFenceAdvance,60_000);
const triggerAuthenticationRiskCleanup=createSingleFlightErasureReconciler(
  async ()=>{
    try{await recoveryStartRepository.expireStaleBindings(100,10);}catch{console.error("[RECOVERY_BINDING_EXPIRY_PENDING]");}
    await authenticationRiskSignals.purgeExpired(recoveryPolicy.riskSignals.cleanupBatchMax);
  },
  ()=>console.error("[AUTHENTICATION_RISK_SIGNAL_CLEANUP_PENDING]")
);
const authenticationRiskCleanupTimer=gatedInterval(
  releaseWatcher,triggerAuthenticationRiskCleanup,60_000
);
// A15 (P16c): the retention purge runs wherever the API runs, whatever DEPLOYMENT_MODE and billingPolicy say —
// acceptance records exist in every mode (A14). Asked once each time this release becomes current after listen (below;
// side-by-side C7), so a service restarted more often than daily still reaches a check (P2-M42), then daily (gated);
// it purges once per UTC year, from 2 January.
const retentionPurge = createRetentionPurge({ pool, clock: () => new Date(), log: (line) => console.error(line) });
const triggerRetentionPurge=createSingleFlightErasureReconciler(
  async ()=>{ await retentionPurge.runIfDue(); },
  ()=>console.error("[RETENTION_PURGE_PENDING]")
);
const retentionPurgeTimer=gatedInterval(releaseWatcher,triggerRetentionPurge,86_400_000);
// 0252: the help chat's saved conversations go 12 months after their last message. As the retention purge: once each time this
// release becomes current (below), then daily while it is current. On the support login, through 0252's expire_due, which holds the
// period itself; the line says only how many went.
const helpChats = new PostgresHelpChatRepository(supportPool);
const triggerHelpChatExpiry=createSingleFlightErasureReconciler(
  async ()=>{ await expireHelpChats(helpChats,(line)=>console.error(line)); },
  ()=>console.error("[HELP_CHAT_EXPIRY_PENDING]")
);
const helpChatExpiryTimer=gatedInterval(releaseWatcher,triggerHelpChatExpiry,86_400_000);
// The security review's 0171 (F5): the clarify reservations no charge took (a refused, skipped or abandoned call) go hourly, and once each time this
// release becomes current (below), whether or not anyone reserves again, so none outlives about two hours. Outside any request, so `pool` sends it to
// the API's system login, which holds the cross-account marker the sweep is granted to. Whatever the route: rows may predate a change of it.
// 0194: the upvotes of a public debate that is gone for good (made private again, or deleted by the end-of-debate check) go on the same hourly
// pass, in their own try, so neither sweep ever skips the other. Outside any request, so `pool` sends it to the API's system login, which holds the
// cross-account marker 0194's sweep is granted to. The database decides from the rows alone; a debate that is only held keeps its votes.
const publicDebateUpvoteSweep = new PostgresPublicDebateUpvoteSweepRepository(pool);
const triggerAskClarifyReservationSweep=createSingleFlightErasureReconciler(
  async ()=>{
    try{await sweepGonePublicDebateUpvotes({ repository: publicDebateUpvoteSweep, log: (line) => console.error(line) });}catch{console.error("[PUBLIC_DEBATE_UPVOTE_SWEEP_PENDING]");}
    await sweepAskClarifyReservations((limit)=>deleteAskClarifyReservationsDue(pool,limit));
  },
  ()=>console.error("[ASK_CLARIFY_RESERVATION_SWEEP_PENDING]")
);
const askClarifyReservationSweepTimer=gatedInterval(releaseWatcher,triggerAskClarifyReservationSweep,ASK_CLARIFY_RESERVATION_SWEEP_EVERY_MS);
// 0183: a sign-up not finished within 24 hours is deleted, so it no longer holds its address and its name for good. Every ten minutes, and once each
// time this release becomes current (below). Outside any request, so `pool` sends it to the API's system login, which holds the cross-account marker
// 0183's four functions are granted to; the pass then destroys each deleted account's key file. Never the erasure login: every release counts that
// role's functions exactly at boot, so a function added there would stop the release before from restarting beside the step.
const unfinishedSignupExpiry = createUnfinishedSignupExpiry({ repository: new PostgresUnfinishedSignupExpiryRepository(pool), users: dekStore, log: (line) => console.error(line) });
const triggerUnfinishedSignupExpiry=createSingleFlightErasureReconciler(
  async ()=>{ await unfinishedSignupExpiry.run(); },
  ()=>console.error("[UNFINISHED_SIGNUP_EXPIRY_PENDING]")
);
const unfinishedSignupExpiryTimer=gatedInterval(releaseWatcher,triggerUnfinishedSignupExpiry,UNFINISHED_SIGNUP_EXPIRY_EVERY_MS);
/**
 * Budget spec 2026-09-28 §2.7 (B7b) — THE WAKER. Single-flight like every timer
 * here; once right after listen (a raised site limit arrives as a restart, and
 * the line must not sleep through it), then on every whole minute — the very
 * instants `nextWholeMinute` tells a waiting question — unref'd and stopped on
 * close. Only when the room is composed; nothing can wait otherwise. Side-by-side
 * C7: the "once" runs each time this release becomes current, and a minute's
 * tick asks the waker only while it is current.
 */
const triggerAskWake = createSingleFlightErasureReconciler(
  async () => {
    await application.wakeWaitingRuns();
    // 0294: the kept questions of the debates that can go back in line no more. A pass that fails never stops the waker.
    await savedQuestions.removeServed?.((ownerRef) => readActiveAccountOf(pool, ownerRef))
      .catch(() => { console.error(JSON.stringify({ event: "api.saved_question.served_unread" })); });
  },
  () => console.error("[ASK_WAITING_LINE_WAKE_PENDING]")
);
let askWaker: Readonly<{ stop(): void }> | undefined;
/** Side-by-side (plan C7): the post-listen one-shots' subscription to the watcher, ended with the API. */
let endBecameCurrent: (() => void) | undefined;
const evaluatorDevMenuPool = environment.EVALUATOR_DEV_MENU_ENABLED === "true"
  ? boot.hold(createPool(environment.EVALUATOR_DEV_MENU_DATABASE_URL!, API_DATABASE_POOLS.evaluatorDevMenu))
  : undefined;
const evaluatorDevMenu = evaluatorDevMenuPool !== undefined
  ? new PostgresEvaluatorDevMenuRepository(evaluatorDevMenuPool)
  : undefined;
const supportKeys = await boot.run("support-keys", () => createSupportKeyPort({
  supportKekPath: environment.SUPPORT_KEK_PATH,
  // V-3: the support envelope carries no key label, so a row written before a
  // changeover is opened by trying the current key and then this one. Absent
  // outside a changeover, which is the steady state.
  previousSupportKekPath: environment.SUPPORT_KEK_PREVIOUS_PATH,
  protectedKeyPaths: [
    environment.KEK_PATH,
    environment.CORPUS_KEK_PATH,
    environment.BLIND_INDEX_KEY_PATH,
    environment.AUDIT_SOURCE_IP_SALT_PATH,
    environment.RECORDS_KEY_PATH
  ].filter((path): path is string => path !== undefined)
}));
// DL7-F7: the support KEK is the third key the boot holds; later composition
// stages may throw, so boot custody closes it on failure.
boot.hold({ end: () => supportKeys.close() });
const supportConfiguration = createSupportConfigurationPort(
  createSupportControlPlanePool(environment.DATABASE_URL)
);
const reportSupportDiagnostic = (diagnostic: Readonly<{ code: string }> | string): void => {
  console.error({ code: typeof diagnostic === "string" ? diagnostic : diagnostic.code });
};
const reportSupportDraftDiagnostic = (diagnostic: SupportDraftReport): void => {
  console.error(projectSupportDraftReport(diagnostic));
};
const supportRelayQueue = new SupportRelayQueue({
  readLimits: () => readLimits(supportConfiguration),
  reportCleanupFailure: reportSupportDiagnostic
});
const supportDegraded = new SupportDegradedState();
const supportLimiter = new SupportMessageLimiter();
// V-30(1): the support chat's model target is parsed above, before the question-language step (P2L Task 19,
// pre-flight PF-L36); the support chat receives that same target here.
const supportModels = new Map<string,SupportModelPort>(supportModelTarget === undefined ? [] : [[
  supportModelTarget.providerRef,
  // V-9(2): a declared credential FILE is resolved here, through the same
  // custody-checked loader the debate targets use — one seam, one contract.
  createSupportModelAdapter(supportModelTarget,{
    readAuthorizationHeader: readSupportCredentialOnce,
    timeoutMs: environment.PROVIDER_PROBE_TIMEOUT_MS,
    reportDiagnostic: reportSupportDiagnostic
  })
] as const]);
// Fix round 2 (Minor 6): the adapter holds its key now; the boot's one-read memo keeps no copy past this line.
supportCredentialReads.clear();
// The publish check's judge. With no preview gate it is the support chat's configured target, called through its own
// per-call adapter; absent, every publish answers UNAVAILABLE `JUDGE_NOT_CONFIGURED`. On a preview the judge and the
// synthesis check take the content checks' one route (publication-check/gate-transport.ts): Claude Haiku 5.5 through
// the Anthropic gate when the env names its socket, with no key and the support target never read, and no judge at all
// without that socket. The fetch there is the one whose gate ports half-close on an abort.
// Only a LOCAL deployment has the off switch: a flag file named by the API port (`touch` = off, `rm` = on, read per
// attempt, so it survives a restart) and SIGUSR2, which writes the file. It can only make publishing refuse, never skip
// the check. Hosted has neither. The transports prefix the judge's diagnostics `PUBLICATION_JUDGE:`.
// D, the check's deadline, is the register's publicationCheckPolicy row, read at start-up (a version without it refuses
// here, PUBLICATION_CHECK_POLICY_UNRESOLVED) and wired into the checks and the support transport's backstop (D + 10 s),
// never a literal. The checks that run in the background (the sweeps and the synthesis check's worker) may on the gate
// also wait out its slot queue on top of D; an owner's Publish keeps D, which the website's publish wait is sized for.
// On the gate a check also sends only a few of its calls at once (contentCheckCallsAtOnce), so it never queues a string
// of them ahead of the debates' own calls and the question check, which share the gate's slots.
const publicationCheckPolicy = await boot.run("publication-check-policy", () => readPublicationCheckPolicy(pool, environment.REGISTER_VERSION));
const contentCheckRoute = contentCheckRouteFor(previewGate === undefined ? null
  : { fetch: contentCheckFetch, anthropicSocket: previewProviderSocket(previewGate, "anthropic") });
const backgroundCheckDeadlineMs = contentCheckBackgroundDeadlineMs(contentCheckRoute, publicationCheckPolicy.deadlineMs);
// The support chat on the gate (support/gate-model.ts): with the preview gate the support target stays absent, so the
// chat answers through the same Anthropic gate as the content checks, under the gate's ref, which the support
// configuration's support_model_ref names. Its time is the gate's slot queue plus a minute for the answer. A question to it is a
// person's own press, so it has a press's tries at the gate (pressLanguageCheckFetch), not the checks'.
if (contentCheckRoute.kind === "GATE" && pressLanguageCheckFetch !== undefined) {
  supportModels.set(SUPPORT_GATE_MODEL_REF, createSupportGateModel({
    send: createContentCheckGateCall({ fetch: pressLanguageCheckFetch, reportDiagnostic: (code) => reportSupportDiagnostic({ code: `SUPPORT_${code}` }) }),
    cutOff: (error) => error instanceof ContentCheckGateFailure && error.kind === "TRUNCATED"
  }));
}
const publicationJudgeOffFlag = environment.DEPLOYMENT_MODE === "hosted" ? null : publicationJudgeOffFlagPath(environment.API_PORT);
const publicationJudgeSwitch = createPublicationJudgeSwitch(contentCheckRoute.kind === "GATE"
  ? createPreviewPublicationJudgeTransport({ fetch: contentCheckRoute.fetch, reportDiagnostic: reportSupportDiagnostic })
  : contentCheckRoute.kind === "OFF" || supportModelTarget === undefined
  ? null
  : createPublicationJudgeTransport(supportModelTarget, {
    readAuthorizationHeader: readCustodyAuthorizationHeader,
    reportDiagnostic: reportSupportDiagnostic,
    deadlineMs: publicationCheckPolicy.deadlineMs
  }), { offFlagPath: publicationJudgeOffFlag });
// The Report button's: the same AI and the same off switch. On the gate its calls have a press's tries, as the chat's do: it asks
// this one AI only, so a check held back for long would hide nothing by itself although its vendor answers again.
const reportButtonJudge = contentCheckRoute.kind === "GATE" && pressLanguageCheckFetch !== undefined
  ? createPreviewPublicationJudgeTransport({ fetch: pressLanguageCheckFetch, reportDiagnostic: reportSupportDiagnostic }) : null;
const currentReportButtonJudge = () => publicationJudgeSwitch.current() === null ? null : reportButtonJudge ?? publicationJudgeSwitch.current();
// The AI checks' backups (publication-check/gate-transport.ts reachableCheckBackups): on the gate route only, through the other
// gates this site's API has a socket for, over the same guarded fetch as the first AI. Without the gates each check asks its
// one AI, as before. An order the code got wrong refuses the boot here, by name.
const checkBackupGates = previewGate === undefined ? [] : checkBackupGatesOf(previewGate);
const publicationBackupJudges = boot.runSync("publication-check-backups", () => contentCheckRoute.kind === "GATE"
  ? previewPublicationBackupJudges({ fetch: contentCheckRoute.fetch, gates: checkBackupGates, reportDiagnostic: reportSupportDiagnostic })
  : []);
// The companies this site may send text to, once, for GET /v1/public/ai-providers (the Provider Register): the debates' targets, and the
// AI the support chat and the checks ask, which on the gate is the company of the gate's own ref.
const aiProviderCompanies = aiCompaniesOfSite({
  declared: declaredProviderTargets,
  support: supportModelTarget,
  gate: contentCheckRoute.kind === "GATE"
    ? { company: CONTENT_CHECK_GATE_PROVIDER_REF, backups: reachableCheckBackups(CONTENT_CHECK_GATE_MODEL, CHECK_BACKUP_AIS_CHOSEN, checkBackupGates) }
    : null
});
// The checks' own question before every call: a debate or dig its person has asked to delete, or that is gone, goes to no AI any more. The
// Delete is read last: one kept while the first answer was on its way is seen too.
const debateMayBeSent = async (runId: string): Promise<boolean> => await privateContentStays(pool, runId) && !await runIsLeaving(pool, runId);
// An owner's Publish: D.
const publicationContentCheck = createPublicationContentCheck({
  judge: publicationJudgeSwitch.current,
  backups: publicationBackupJudges,
  recordUsage: (row) => new PostgresPublicFlagRepository(pool).recordCheckUsage({ subjectKind: "RUN", subjectId: row.subject_id, attemptedAt: row.attempted_at, calls: row.judge_call_count, inputTokens: row.input_tokens, outputTokens: row.output_tokens, costUsd: row.cost_usd }),
  recorder: new PostgresPublicationCheckRecordRepository(pool),
  clock: () => new Date(),
  report: (line) => console.error(JSON.stringify(line)),
  deadlineMs: publicationCheckPolicy.deadlineMs,
  mayStillSend: debateMayBeSent,
  ...contentCheckCallsAtOnce(contentCheckRoute, "PUBLISH")
});
// The same check in the sweeps (a finished Free debate, a contribution): it runs in the background.
const sweepPublicationContentCheck = createPublicationContentCheck({
  judge: publicationJudgeSwitch.current,
  backups: publicationBackupJudges,
  recordUsage: (row) => new PostgresPublicFlagRepository(pool).recordCheckUsage({ subjectKind: "RUN", subjectId: row.subject_id, attemptedAt: row.attempted_at, calls: row.judge_call_count, inputTokens: row.input_tokens, outputTokens: row.output_tokens, costUsd: row.cost_usd }),
  recorder: new PostgresPublicationCheckRecordRepository(pool),
  clock: () => new Date(),
  report: (line) => console.error(JSON.stringify(line)),
  deadlineMs: backgroundCheckDeadlineMs,
  mayStillSend: debateMayBeSent,
  ...contentCheckCallsAtOnce(contentCheckRoute, "BACKGROUND")
});
// The same judge on a report on a public debate; its record names the report (0149). The sweep runs it.
const publicReportContentCheck = createPublicationContentCheck({
  judge: publicationJudgeSwitch.current,
  backups: publicationBackupJudges,
  recordUsage: (row) => new PostgresPublicFlagRepository(pool).recordCheckUsage({ subjectKind: "PUBLIC_REPORT", subjectId: row.subject_id, attemptedAt: row.attempted_at, calls: row.judge_call_count, inputTokens: row.input_tokens, outputTokens: row.output_tokens, costUsd: row.cost_usd }),
  recorder: publicReportCheckRecorder(new PostgresPublicPageRepository(pool)),
  clock: () => new Date(),
  report: (line) => console.error(JSON.stringify(line)),
  deadlineMs: backgroundCheckDeadlineMs,
  ...contentCheckCallsAtOnce(contentCheckRoute, "BACKGROUND")
});
const REPORT_CHECK_PREFIX = "report:";
const questionCheckPolicy = await boot.run("question-check-policy", () =>
  readQuestionCheckPolicy(pool, environment.REGISTER_VERSION));
// V, 2026-10-28: the question check's subjects come from one file; a bad file stops the boot.
const questionSubjects = await boot.run("question-subjects", async () => readQuestionSubjects());
const questionCheck = await boot.run("question-check", () => composeQuestionCheck({
  mode: environment.DEPLOYMENT_MODE,
  apiPort: environment.API_PORT,
  target: supportModelTarget,
  readAuthorizationHeader: readCustodyAuthorizationHeader,
  reportDiagnostic: reportSupportDiagnostic,
  policy: questionCheckPolicy,
  subjects: questionSubjects,
  // 0171: the writer is the cross-account marker's alone, so each check's record runs inside the ask's request on its site (X31), the
  // system login, and the probe asks that login.
  spend: {
    writerPresent: () => questionCheckSpendWriterPresent(crossAccountPool(pool, "X31")),
    record: entry => recordQuestionCheckSpend(crossAccountPool(pool, "X31"), entry)
  },
  dayPot: siteAdmission.costEnvelope === null ? null : {
    ceilingMicros: siteAdmission.costEnvelope.guardPolicy.dailyCeilingMicros,
    spentMicros: day => new PostgresModelSpendStore(pool).readDaySpentMicros(day)
  },
  clock: () => new Date(),
  report: line => console.error(JSON.stringify(line)),
  preview: previewGate === undefined ? null
    : { fetch: pressFetch, anthropicSocket: previewProviderSocket(previewGate, "anthropic"), backupGates: checkBackupGates }
}));
// The end-of-debate check's own local off flag, apart from the judge's. With it set, no check of that kind can answer, so a
// Free debate with no verdict stored stays private and waits (the Free sweep asks this check before it publishes), as an
// owner's Publish of such a debate answers unavailable.
const synthesisCheckOffFlag = environment.DEPLOYMENT_MODE === "hosted" ? null : synthesisCheckOffFlagPath(environment.API_PORT);
// The end-of-debate synthesis check takes the judge's route: the gate on a preview that names its socket, no check on a
// preview without it, and with no preview the support target when it is set.
const synthesisCheckSwitch = createLocalOffFlagSwitch(contentCheckRoute.kind === "GATE"
  ? createPreviewSynthesisCheckTransport({ fetch: contentCheckRoute.fetch, reportDiagnostic: reportSupportDiagnostic })
  : contentCheckRoute.kind === "OFF" || supportModelTarget === undefined ? null
  : createSynthesisCheckTransport(supportModelTarget, {
    readAuthorizationHeader: readCustodyAuthorizationHeader,
    reportDiagnostic: reportSupportDiagnostic,
    deadlineMs: publicationCheckPolicy.deadlineMs
  }), { offFlagPath: synthesisCheckOffFlag });
const synthesisCheckRepository = new SynthesisCheckRepository(pool);
const publicationReviewRepository = new PublicationReviewRepository(pool);
// The end-of-debate check's window, counted from the moment the debate finished: the background time less the seal margin,
// so the answer's hold, which adds that margin for a last answer to be stored, ends within the background time (two
// minutes on the gate, D without it) however late the worker reached the debate.
const synthesisCheckWindow = synthesisCheckWindowMs(backgroundCheckDeadlineMs);
// The answer is held while the worker's check may still run, so its hold follows the worker's window.
const synthesisAnswerAccess = createSynthesisAnswerAccess({ repository: synthesisCheckRepository, deadlineMs: synthesisCheckWindow });
const synthesisCheckDeps: SynthesisCheckDeps = {
  port: synthesisCheckSwitch.current,
  backups: boot.runSync("synthesis-check-backups", () => contentCheckRoute.kind === "GATE"
    ? previewSynthesisCheckBackups({ fetch: contentCheckRoute.fetch, gates: checkBackupGates, reportDiagnostic: reportSupportDiagnostic })
    : []),
  deadlineMs: publicationCheckPolicy.deadlineMs,
  ...(siteAdmission.costEnvelope === null ? {} : { dayPot: {
    ceilingMicros: siteAdmission.costEnvelope.guardPolicy.dailyCeilingMicros,
    spentMicros: (day: string) => new PostgresModelSpendStore(pool).readDaySpentMicros(day)
  } }),
  mayStillSend: debateMayBeSent,
  // 0171: a charge's INSERT is the cross-account marker's alone, so the check's record, inside the request that asked for it, runs on its
  // site (X33), the system login.
  recordSpend: (entry) =>
    new PostgresModelSpendStore(crossAccountPool(pool, "X33")).recordSpend({ ...entry, spendId: randomUUID() }),
  priceOf: (model: string) => {
    const row = previewModelRow(model);
    return row === undefined ? null : { inputUsdPerM: row.inputUsdPerM, outputUsdPerM: row.outputUsdPerM };
  },
  clock: () => new Date(),
  log: (line: { event: string; answer_id: string; answer_version: number; code: string }) => console.error(JSON.stringify(line))
};
const readSynthesisAnswer = (runId: string, answerId: string, version: number, ownerRef: string) =>
  standingDebates.readAnswer(answerId, ownerSession(ownerRef, "00000000-0000-0000-0000-000000000000"),
    version, { ownerRef, legacyAskerId: null });
const readSynthesisAnswerVersions = async (runId: string, answerId: string, maxVersion: number, ownerRef: string) => {
  const texts = await readSynthesisTexts(maxVersion,
    (version) => readSynthesisAnswer(runId, answerId, version, ownerRef));
  if (texts === null) throw new Error("SYNTHESIS_ANSWER_UNREADABLE");
  return texts;
};
const synthesisPublishGate = createSynthesisPublishGate({
  repository: synthesisCheckRepository,
  approvalCovers: input => publicationReviewRepository.approvalCovers(input),
  readAnswerVersions: readSynthesisAnswerVersions,
  check: synthesisCheckDeps, deadlineMs: publicationCheckPolicy.deadlineMs, inFlightWindowMs: synthesisCheckWindow,
  clock: () => new Date(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
});
// The worker checks each finished debate in the background: on the gate it may also wait out the gate's slot queue, and it
// checks one debate at a time there, so it holds at most one of the gate's slots. Its day-pot read and its spend record are
// the publish gate's own (synthesisCheckDeps); only the time differs.
const synthesisCheckWorker = new SynthesisCheckWorker({
  repository: synthesisCheckRepository, erasure: synthesisCheckErasure,
  withContentLease: (runId, use) => application.withContentLease(runId, use),
  readAnswer: readSynthesisAnswer, check: { ...synthesisCheckDeps, deadlineMs: synthesisCheckWindow },
  deadlineMs: synthesisCheckWindow,
  ...contentCheckCallsAtOnce(contentCheckRoute, "BACKGROUND"),
  log: (line) => console.error(`[${line}]`)
});
// Row-level security (X28, merge onto synthesis-flag S02): a staff review reads, leases and copies the debate of its
// owner, another account, so its repository and both readers run on the cross-account target.
const publicationReviewStaff = createPublicationReviewStaffService({
  repository: new PublicationReviewRepository(crossAccountPool(pool, "X28")),
  readVerdictCategories: ({ runId, answerId, originVersion }) => crossAccount("X28", () =>
    application.withContentLease(runId, async () => [
      ...(verdictOfRecord(await synthesisCheckRepository.readRecords({ runId, answerId, maxVersion: originVersion }),
        (version) => version === originVersion)?.categories ?? [])
    ])),
  readReviewBody: (opened) => crossAccount("X28", () => application.withContentLease(opened.runId, async () => {
    const session = ownerSession(opened.ownerRef, "00000000-0000-0000-0000-000000000000");
    const ownership = { ownerRef: opened.ownerRef, legacyAskerId: null };
    const reviewDeps = { application, synthesisAnswerAccess };
    const current = await application.readAnswer(opened.answerId, session, undefined, ownership);
    if (current === null) throw new PublicationReviewRefusal("PUBLICATION_REVIEW_NOT_FOUND");
    const bound = current.answer_version;
    const origin = await readSynthesisAnswer(opened.runId, opened.answerId, opened.originVersion, opened.ownerRef);
    if (origin === null) throw new PublicationReviewRefusal("PUBLICATION_REVIEW_NOT_FOUND");
    const originText = synthesisTextOf(origin);
    for (let version = bound; version >= opened.originVersion; version--) {
      const candidate = await readOwnerAnswer(reviewDeps, opened.answerId, version, session, ownership);
      if (candidate === null || synthesisTextOf(candidate) !== originText) continue;
      return {
        answerVersion: candidate.answer_version,
        body: await buildPublicDebateBody({
          runId: opened.runId, answer: candidate,
          owner: { userId: opened.ownerUserId, ownerRef: opened.ownerRef },
          readers: {
            stories: new RepositoryPublicationStoryReader(storyRepository),
            repository: new PostgresPublicationRepository(pool, auditContextHasher), mapViews, endGames: publicEndGames
          },
          source: { ip: "", userAgent: "", requestId: "staff-publication-review" }
        })
      };
    }
    throw new PublicationReviewRefusal("PUBLICATION_REVIEW_NOT_FOUND");
  }))
});
const SYNTHESIS_CHECK_TICK_MS = 5_000;
const triggerSynthesisCheckWork = createSingleFlightErasureReconciler(
  () => synthesisCheckWorker.runOnce(), () => console.error("[SYNTHESIS_CHECK_WORK_PENDING]")
);
// Side-by-side C7: the worker claims check requests, so its tick runs only while this release is current.
const synthesisCheckTimer = gatedInterval(releaseWatcher, triggerSynthesisCheckWork, SYNTHESIS_CHECK_TICK_MS);
if (publicationJudgeOffFlag !== null) installPublicationJudgeSwitchSignal(process, publicationJudgeSwitch);
const supportModelReservations = new SupportModelReservationLedger({
  processId: `support-api-${process.pid}`,
  processPid: process.pid,
  ordinaryPoolId: "support-runtime",
  controlPoolId: "support-control"
});
const supportAdmittedModel = createReservedSupportModelPort({
  configuration: supportConfiguration,
  ledger: supportModelReservations,
  durableCalls: createMemorySupportCallRecords(),
  modelFor: (modelRef) => supportModels.get(modelRef),
  // V-30: a configured model ref that names no composed model says so, once,
  // instead of degrading every visitor's answer with no reason recorded.
  reportDiagnostic: reportSupportDiagnostic
});
const supportIncidents = new PostgresSupportIncidentRepository(supportPool as never);
const supportNoSourceCheckPolicy = await boot.run("support-no-source-check-policy", async () =>
  (await readSupportNoSourceCheckPolicy(pool, environment.REGISTER_VERSION))
    ?? supportNoSourceCheckPolicyStartValues());
const supportAnswers = createSupportAnswerService({
  entries: supportKnowledge.entries,
  requireStructuredDraft: true,
  incidents: supportIncidents,
  reportDraftDiagnostic: reportSupportDraftDiagnostic,
  queue: supportRelayQueue,
  degraded: supportDegraded,
  noSourceCheck: { timeoutMs: supportNoSourceCheckPolicy.timeoutMs },
  // On the gate the probe that may close the degraded circuit is a real answer, so it gets an answer's time.
  ...(contentCheckRoute.kind === "GATE" ? { halfOpenProbeTimeoutMs: SUPPORT_GATE_ANSWER_TIMEOUT_MS } : {}),
  modelFor: () => supportAdmittedModel
});
/**
 * Paid plans P16c (R-35): where and when each tax is paid, read only while billing is on (the owner's O1 text);
 * billing on with no taxAuthorities row at REGISTER_VERSION is refused below by name.
 */
const taxAuthorities = billingConnectors === null
  ? null : await boot.run("tax-authorities", () => readTaxAuthorities(pool, environment.REGISTER_VERSION));
/**
 * Paid plans P7: the billing runtime (the durable outbox worker and, later, every billing job and route), composed
 * only while billing is on (P6a built the connectors). Billing on with no plans row, country policy or country lookup
 * is a configuration error, refused at boot by name.
 */
const billingRuntime = billingConnectors === null
  ? undefined
  : boot.runSync("billing-runtime", () => {
    const billingPlans = askBilling?.plans ?? null;
    if (
      billingPolicy === null || billingPlans === null || countryPolicy === null || geoLookup === undefined
      || taxAuthorities === null
    ) {
      throw new TypedDomainError(
        "BILLING_CONFIGURATION_INCOMPLETE",
        "billing needs billingPlans, countryPolicy, the country lookup and taxAuthorities"
      );
    }
    // Paid plans P8b: the quote route charges the owner's billingQuote budget (contract §2), so billing on with an
    // admission row that does not seal it is refused at boot by name.
    if (admissionPolicy.billingQuote === null) {
      throw new TypedDomainError("BILLING_ADMISSION_UNSEALED",
        "Billing is on, so the register must seal the billingQuote admission scope");
    }
    // Paid plans P8c: the checkout charges its own owner-keyed billingCheckout budget (spec §2.7).
    if (admissionPolicy.billingCheckout === null) {
      throw new TypedDomainError("BILLING_ADMISSION_UNSEALED",
        "Billing is on, so the register must seal the billingCheckout admission scope");
    }
    // Paid plans P9a, NETOPIA spec §2.7.1: an unverified payment message charges the source-keyed billingNotify budget
    // (contract §2: 120 a minute).
    if (admissionPolicy.billingNotify === null) {
      throw new TypedDomainError("BILLING_ADMISSION_UNSEALED",
        "Billing is on, so the register must seal the billingNotify admission scope");
    }
    // Paid plans P13 (A25): the public cancel link charges the source-keyed billingCancelLink budget (5 an hour).
    if (admissionPolicy.billingCancelLink === null) {
      throw new TypedDomainError("BILLING_ADMISSION_UNSEALED",
        "Billing is on, so the register must seal the billingCancelLink admission scope");
    }
    // A sandbox payment never reaches a live invoicing service (SmartBill has no sandbox), offset or not.
    assertStageInvoicersAreSandboxes({
      paymentEnvironment: billingConnectors.paymentEnvironment,
      quadernoApiBaseUrl: environment.QUADERNO_API_BASE_URL ?? null,
      smartbillApiBaseUrl: environment.SMARTBILL_API_BASE_URL ?? null
    });
    // ... and a live payment never meets a sandbox invoicer (exactly one legal invoice per charge).
    assertLiveInvoicersAreLive({
      paymentEnvironment: billingConnectors.paymentEnvironment,
      quadernoApiBaseUrl: environment.QUADERNO_API_BASE_URL ?? null,
      smartbillApiBaseUrl: environment.SMARTBILL_API_BASE_URL ?? null
    });
    const stageOffsetDays = environment.BILLING_STAGE_CLOCK_OFFSET_DAYS ?? null;
    const stageClock = billingClock({
      paymentEnvironment: billingConnectors.paymentEnvironment,
      offsetDays: stageOffsetDays
    });
    // One moved clock for everything the runtime records and decides; real time wherever it talks to NETOPIA.
    const runtimeConnectors = stageClock.offsetMs === 0 || stageOffsetDays === null
      ? billingConnectors
      : Object.freeze({
        ...billingConnectors,
        payments: new TimeShiftedCardPayments(billingConnectors.payments, stageOffsetDays)
      });
    return createBillingRuntime({
      cancelLinksPerDay: abuseLimits.cancelLinksPerDay,
      pool: crossAccountPool(pool, "X11"), connectors: runtimeConnectors, policy: billingPolicy, plans: billingPlans, countryPolicy,
      ...(askRoomReadiness?.plansInForce === undefined ? {} : { plansInForce: askRoomReadiness.plansInForce }),
      geo: geoLookup, legal, dekStore,
      // The sign-up country is read on `pool` itself, not the cross-account target given above: the database answers it only
      // inside the account's own request.
      accountCountry: new PostgresRegistrationCountryReader(pool),
      // P17 (spec §2.5.10): the EMAIL jobs send through the same sendmail path, sender and timeout as the mail above.
      mail: {
        sender: new TemplatedMailSender({
          executable: environment.MAIL_SENDMAIL_PATH,
          from: environment.MAIL_FROM,
          timeoutMs: authPolicy.channel.transportTimeoutMs,
          gate: outboundMailGate
        }),
        attachments: billingMailAttachmentResolvers({ audit: consoleBillingAudit })
      },
      // P12d: the owner's model spend, the credit-used share of a withdrawal (the same reader as B6a's room).
      ownerSpend: new PostgresModelSpendStore(pool),
      // P13 (R-35): the sign-up blind-index key (held by boot.hold above) and the identity lookup of the cancel link.
      blindIndexKey,
      identities: identityRepository,
      // P16c (R-35): the owner's quarterly tax summary (email O1) names where and when each tax is paid.
      taxAuthorities,
      audit: consoleBillingAudit, clock: stageClock.clock, clockOffsetMs: stageClock.offsetMs,
      reportPending: (code) => console.error(`[${code}]`),
      // B3a: the spool of verified NETOPIA messages the database could not take (BILLING_NOTICE_SPOOL_PATH).
      ...(billingNoticeSpool === undefined ? {} : { noticeSpool: billingNoticeSpool })
    });
  });
/**
 * Paid plans (B7a onward): the billing routes' dependencies, only while billing is
 * on. B7a's usage reader (the room composed with entitlements) and, from P8a, the
 * billing runtime's routes; later billing tasks add their members to
 * `billingRuntime.routes`. Absent, every billing route answers 404.
 */
// Since C17 the `instanceof FundingAwarePersonAllowanceSource` guard below is always true here (billing on → always
// funding-aware); its false branch is unreachable, kept for now.
const billingUsageReader = askRoomComposition === undefined || askRoomComposition.entitlements === null
  ? undefined
  : new PersonUsageReader({
      entitlements: askRoomComposition.entitlements,
      allowance: askRoomComposition.personAllowance,
      ...(askRoomComposition.personAllowance instanceof FundingAwarePersonAllowanceSource ? { funding: askRoomComposition.personAllowance } : {}),
      spend: askRoomComposition.spend
    });
const billingRouteOptions: BillingRouteOptions | undefined =
  billingUsageReader === undefined && billingRuntime === undefined && providerOnlyIntake === undefined
    ? undefined
    : Object.freeze({
        ...(billingUsageReader === undefined ? {} : { usage: billingUsageReader }),
        ...(billingRuntime === undefined ? {} : billingRuntime.routes),
        ...(providerOnlyIntake === undefined ? {} : { netopiaNotices: providerOnlyIntake })
      });
const DATA_EXPORT_TICK_MS = 15_000;
// 0242: a story kept as late reads as still being written, with the reason its page words it by.
const lateWorkOwner = new PostgresLateWorkOwnerRepository(pool);
const ownerStories = new RepositoryAnswerStoryApplication(storyRepository, lateWorkOwner);
const ownerDisclosures = new RepositoryAnswerDisclosureApplication(new ServeDisclosureRepository(pool));
let dataExport: DataExportApplication | undefined;
let dataExportTimer: ReturnType<typeof setInterval> | undefined;
let triggerDataExportWork = (): void => {};
if (environment.DATA_EXPORT_STORE_PATH !== undefined) {
  const repository = new PostgresDataExportRepository(authorizationPool, dataExportPool!, auditContextHasher);
  const source = new PostgresDataExportSource(dataExportPool!);
  const store = new FileDataExportStore({ directory: environment.DATA_EXPORT_STORE_PATH, users: dekStore });
  const mail = new TemplatedDataExportMail(new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }));
  const ownerDeps = { application, stories: ownerStories, disclosures: ownerDisclosures, synthesisAnswerAccess };
  dataExport = new DataExportApplication({
    repository, store, mail, archiveCatalog: loadArchiveCatalog,
    publicAppUrl: environment.PUBLIC_APP_URL, workerId: randomUUID(),
    collect: (claim, workerId) => collectSnapshot({
      claim, workerId, source,
      ownerView: new OwnerViewAdapter(ownerDeps, runKeyStore, publicationReviewRepository, claim.sessionId),
      decrypt: {
        openPublicFlag: async (publicationRef, runId, envelope) => {
          if (publications === undefined) throw new Error("DATA_EXPORT_PUBLICATION_KEY_UNAVAILABLE");
          return publications.withReviewKey(publicationRef, runId, (cipher) => cipher.decrypt(envelope as never));
        },
        openUserField: async (userId, field, envelope) => {
          const dek = await dekStore.load(userId);
          let plain: Buffer | undefined;
          try {
            plain = decrypt(dek, envelope as Parameters<typeof decrypt>[1],
              ["identity", field, userId, "run:none", userId, `user-dek:${userId}`, "1"] as const);
            return plain.toString("utf8");
          } finally { plain?.fill(0); dek.fill(0); }
        },
        // V4 start step, Task 39e: a question not started yet, opened with its own key under the claim's account (null: its key is gone).
        openSavedQuestion: savedQuestionOpener(savedQuestionKeys),
        openRecord: (aad, ciphertext) => {
          const plain = openRecord(recordsKey, aad, ciphertext);
          try { return plain.toString("utf8"); } finally { plain.fill(0); }
        },
        openSupport: async (handle, wrapped, context, ciphertext) => {
          const key = await supportKeys.unwrapDataKey(handle, wrapped);
          let plain: Buffer | undefined;
          try {
            plain = supportKeys.openContent(context as Parameters<typeof supportKeys.openContent>[0], key, ciphertext);
            return plain.toString("utf8");
          } finally { plain?.fill(0); key.fill(0); }
        },
        // 0132's web values, under each debate's run key on the pool that carries the content cipher.
        openRunContent: runContentOpener(pool),
        // A dig's sealed records, under the run that sealed each, record by record.
        openRunRecords: runRecordsOpener(pool)
      },
      now: () => new Date()
    })
  });
  const app = dataExport;
  triggerDataExportWork = createSingleFlightErasureReconciler(
    () => app.runOnce(), () => console.error("[DATA_EXPORT_WORK_PENDING]"));
  dataExportTimer = gatedInterval(releaseWatcher, triggerDataExportWork, DATA_EXPORT_TICK_MS);
}
// synthesis-flag S05's support sweep must sweep the routes' own limiter: the one limiter above (B10, NV-47), by the name
// the sweep reads. A second AdmissionLimiter here would sweep counters no route ever charges.
const admission = admissionLimiter;
// V4 account memory (owner rulings N7 and N11, migration 0131): 0131's functions on the API's runtime pool, whose
// principal holds debateai_billing_runtime (the only role granted them); each function checks run ownership itself.
const accountMemory = accountMemoryStoreFrom((text, values) => pool.query(text, values));
// V4 start step, Task 39e (saved questions spec 2026-11-04 §3.1; owner answers S3 A, S4 A): the questions not started yet, through 0162's
// five functions on the same runtime pool (EXECUTE for debateai_billing_runtime only), each sealed and opened with its own key from the
// one question-key store, and kept only for a reading the start step's key signed (Task 31's, the same the step signs with).
const savedQuestionStore = savedQuestionStoreFrom((text, values) => pool.query(text, values));
// 0294: the question of a debate stays kept until an AI was asked for the debate, on the line's own rows.
const waitingRuns = new RunWaitRepository(pool);
const savedQuestions = createSavedQuestionService({
  store: savedQuestionStore,
  waiting: waitingRuns,
  keys: savedQuestionKeys,
  key: startStepKey,
  deletions: { ask: (ownerRef, id, afterMs) => ownDeletions.askQuestion(ownerRef, id, afterMs), keep: (ownerRef, id) => ownDeletions.keepQuestion(ownerRef, id),
    leaving: (ownerRef) => ownDeletions.leavingQuestions(ownerRef) },
  report: (code, id) => { console.error(JSON.stringify({ event: code, ...(id === undefined ? {} : { saved_question_id: id }) })); }
});
// Every pressed Delete is brought to its end here, also after a restart: the debates with their digs, and the kept questions.
const debateDeletionTimer = gatedInterval(releaseWatcher, createSingleFlightErasureReconciler(debateDeletionPass({
  coordinator: debateDeletions, passes: new PostgresDeletionPassRepository(systemPool),
  accountOf: (ownerRef) => readActiveAccountOf(systemPool, ownerRef), removeQuestion: (caller, id) => savedQuestions.remove(caller, id),
  source: reconciliationSource, log: (line) => { console.error(line); }
}), () => console.error("[DEBATE_DELETION_PENDING]")), DEBATE_DELETION_DEFAULTS.everyMs);
const investigations = new PostgresInvestigationRepository(pool);
/**
 * V4 start step, Task 31 (spec 2026-11-03 §4.1; owner answers Q2 and Q8 of 4 Nov): THE STEP BEFORE START, behind POST
 * /v1/asks/paths/lists, …/merge, …/combine and …/fit. Each call runs on the settings of the version it is asked under, from the
 * one admission cache (the switch, the line-up, the language port); the question check is Start's own. On the preview route it
 * sends through the gate's guarded fetch, which settles the money there, and each call is the person's charge through 0158's
 * writer, at the price the runner charges the same target at (F4). Off the preview route there is no transport, and every
 * call answers none OFF. Nothing it logs carries the question, a list or a person.
 */
const startStep = createStartStep({
  route: startStepRoute,
  key: startStepKey,
  settingsFor: (version) => admissionCache.admissionSettingsFor(version),
  questionCheck,
  transport: startStepRoute === "PREVIEW" && pressFetch !== undefined
    ? createStartTransport({ fetch: pressFetch, targets: declaredProviderTargets }) : null,
  ...(checkCharges === undefined ? {} : { checkCharges }),
  charges: createStartCharges({
    record: (entry) => recordPreStartCharge(pool, entry),
    recordSite: (entry) => siteCheckSpend.record(entry),
    making: beforeStart.making,
    priceOf: (providerRef) => {
      const target = declaredProviderTargets.find((declared) => declared.providerRef === providerRef);
      return target === undefined ? null : previewTargetChargePrice(previewGate !== undefined, target, providerTargetPrice(target));
    },
    clock: () => new Date(),
    report: (line) => console.error(JSON.stringify(line))
  }),
  report: (line) => console.error(JSON.stringify(line))
});
// What an open page is told the moment it changes: the marks on the system login, which reads across accounts, and the sign-ins on the one
// that looks them up. Both hold a connection only for a look. The key is the same in every process and release that has this secret.
const liveMarks = new PostgresLiveMarksRepository(systemPool, { list: [PUBLISH_REQUEST_LIVE_MARKS.list, "debate_deletion.live_list_marks", CLEANED_VERSION_LIVE_MARKS.list],
  debate: [PUBLISH_REQUEST_LIVE_MARKS.debate, "debate_deletion.live_debate_marks", CLEANED_VERSION_LIVE_MARKS.debate] });
const liveSessions = new PostgresLiveSessionReader(authorizationSystemPool);
const liveLine = boot.runSync("live-line", () => ({
  engine: new LiveLineEngine({
    source: { publicMarks: (refs) => liveMarks.publicMarks(refs), ownMarks: (refs) => liveMarks.ownMarks(refs),
      debateMarks: (pairs) => liveMarks.debateMarks(pairs), sessions: (hashes) => liveSessions.read(hashes) },
    key: liveTokenKeyFrom(blindIndexKey), draining: () => releaseWatcher.draining(), publicReadsHeld: () => restoreFence?.publicReadsHeld() ?? false
  }),
  slots: new LiveLineSlots(liveLineLimitsFrom(environment.LIVE_LINE_LIMITS)),
  readSession: async (tokenHash: string) => (await liveSessions.read([tokenHash])).get(tokenHash) ?? null
}));
// The rules for every call this server makes by itself, one object for all of them: it is what keeps two of our own calls from one gate.
const startGates = previewGate === undefined ? null : createStartGates(gateCountLog.over(gateStatePortsOf(previewGate)));
const api = buildApi({
  questionCheck,
  // Addition D16 / ruling R25: keyed on the env's gate part; the configuration is the site version's composed one (its
  // line-up over the gate part). `admissionView` below carries the active version's: the room read's class counts it (SA6).
  ...(previewGate === undefined ? {} : { previewProviderTestConfig: siteAdmission.previewConfig!, previewTeamUserIds: environment.PREVIEW_TEAM_USER_IDS ?? [] }),
  ...(previewGate === undefined || environment.PREVIEW_ASKS_OPEN === undefined ? {} : { previewAsksOpen: true as const }),
  // The value itself, read by the buyer rule only: it says whether anyone beyond the team line may buy.
  ...(previewGate === undefined || environment.PREVIEW_ASKS_OPEN === undefined ? {} : { previewAsksOpenTo: environment.PREVIEW_ASKS_OPEN }),
  // 0186: the Owner's list of approved buyers, read by the buyer rule only where it counts (previewBuyerNeedsApproval).
  ...(previewBuyerRepository === undefined ? {} : { previewApprovedBuyers: previewBuyerRepository }),
  application,
  stories: ownerStories,
  // Engine money rule, Task M5 (spec 2026-09-26 §14.4.5): the owner's read of
  // the content-free disclosure record, on the same runtime pool.
  disclosures: ownerDisclosures,
  mapViews,
  accountMemory,
  // Plan 2026-10-30 dig-model revision W3-2 (0133, 0134): dig levels and the month pause, and the dig's join at start,
  // through 0134's and 0133's definers on the same runtime pool (debateai_billing_runtime); the month's room again after
  // a pause is the ask room's (with billing on).
  digModel: new PostgresDigModelRepository(pool),
  investigations,
  // R22 W5-1: the final report over an investigation, through 0136's and 0133's definers on the same runtime pool; a
  // debate in no investigation is told from another account's by 0131's ownership rule (the last-visit read answers null
  // only for a debate that is not this account's); what the runner sealed under the ROOT's run key opens on this pool.
  investigationReports: {
    reports: new PostgresInvestigationReportRepository(pool),
    investigations,
    owns: async (ownerRef, runId) => (await accountMemory.readLastVisit(ownerRef, runId)) !== null,
    openRootContent: investigationReportContentOpener(pool),
    // The end game each version was told of, beside the report under the ROOT's key (0280's part); a version without one may say the advice line.
    readReportEndGames: (rootRunId) => new PostgresPathResultsRepository(pool).readReportEndGames(rootRunId),
    readAdviceLine: (rootRunId) => readAdviceLine(postgresEndGameReadPorts(pool), rootRunId),
    // 0242: a version being tried again, or handed to the team after a day of tries, reads so on the person's page.
    readLate: (ownerRef, rootRunId) => lateWorkOwner.readOwn(ownerRef, rootRunId)
  },
  // The report by email (0198): a ticked press keeps its wish on the request login, inside the person's own request.
  reportMailWishes: new PostgresReportMailWishRepository(pool),
  // W4-4: "Add to researched" through 0132's and 0133's definers on the same runtime pool; adding counts as activity for the 30 days (owner F12).
  webResearched: {
    record: (ownerRef, runId, pageId) => new PostgresWebResearchedRepository(pool).record(ownerRef, runId, pageId),
    markActivity: async (ownerRef, runId) => {
      if (await investigations.open(ownerRef, runId) !== null) await investigations.touch(ownerRef, runId);
    },
    // A debate run on the AIs of one company (its receipt's member) offers no page to add.
    readOneCompany: (runId) => readRunReceiptOneCompany(pool, runId)
  },
  // W3-7 (0135): a dig's picks, kept at start for its path rewrite, each text sealed under the dig's run key on this pool.
  digPicks: new PostgresDigPicksRepository(pool),
  // Decision 5 of 31 Oct (0138): a debate's place, time and purpose lines, sealed under its run key on this pool.
  purposeLines: postgresPurposeLines(pool),
  // Decision 13 (0147): digs and reports on a public debate, by anyone with credit, read from the public copy.
  ...(publications === undefined ? {} : { publicFlags: {
    limits: abuseLimits.publicFlag,
    repository: publicFlagRepository, judge: currentReportButtonJudge,
    // Row-level security (X38, the security review's F5): the report's settlement, after the judge, on the API's system login: the cross-account
    // marker's alone since 0171, so no request login records a verdict of its own choosing or hides a debate.
    settlement: new PostgresPublicFlagRepository(crossAccountPool(pool, "X38")),
    seal: (publicationRef: string, runId: string, value: unknown) => publications.withReviewKey(publicationRef, runId, (cipher) => cipher.encrypt(value)),
    readPublicDebate: (publicationRef: string) => publications.readPublicDebate(publicationRef),
    log: (event: string, detail: Record<string, unknown>) => { console.error(JSON.stringify({ event, ...detail })); }
  } }),
  // 0157 (D1): the person's own statements of reasons, their facts opened under the debate's key as the two accounts' review opens them.
  ...(publications === undefined ? {} : { moderationStatements: { repository: moderationStatementRepository,
    withKey: <T,>(publicationRef: string, runId: string, use: (cipher: PreparedPublicationCipher) => T): Promise<T> => publications.withReviewKey(publicationRef, runId, use) } }),
  ...(publications === undefined ? {} : { publicVotes: { repository: publicDebateUpvoteRepository } }),
  // 0256: a person's private copy of a public debate. Its doors run on the request pool inside the person's own request; whether a run is a
  // dig on a copy (ids only) is the cross-account marker's read, on the pool's system target (X43). While PRIVATE_COPY_OFFERED is off (the
  // default) Start reads nothing of the copy: no dig may be kept, and no run can be on a copy, since nothing joins one.
  ...(publications === undefined ? {} : { privateCopy: privateCopyPortsOf({ offered: environment.PRIVATE_COPY_OFFERED === "true", pool,
    systemTarget: crossAccountPool(pool, "X43"),
    readPublicDebate: (publicationRef: string) => publications.readPublicDebate(publicationRef),
    readPublicDebateAsOf: (publicationRef, asOf, added) => publications.readPublicDebateAsOf(publicationRef, asOf, added),
    readPublicPageForDig: (publicationRef, view) => publications.readPublicPageForDig(publicationRef, view),
    isUnderReview: (publicationRef: string) => publications.isUnderReview(publicationRef),
    // 0262: the copy's one Delete, on the erasure login: the private debate's own erasure with the copy's prepare in its place.
    erase: privateCopyEraseOf({ erasurePool, auditContext: auditContextHasher, runKeys: runKeyStore, publications: publicationCipher }) }) }),
  ...(publications === undefined ? {} : { publicTree: {
    pool, tree: new PostgresPublicTreeRepository(pool), contributions: new PostgresPublicDebateRepository(pool),
    // Whether the author's own page holds a private dig of theirs, and so stands still and starts no public dig.
    ownPage: new PostgresOwnPageReader(pool),
    readPublicDebate: (publicationRef: string, read?: Readonly<{ sayUnavailable?: true }>) => publications.readPublicDebate(publicationRef, read),
    readPublicPageForDig: (publicationRef: string, read?: Readonly<{ sayUnavailable?: true }>) => publications.readPublicPageForDig(publicationRef, undefined, read),
    readPageMark: (publicationRef: string) => publicReviewRepository.readPageMark(publicationRef),
    // 0242: the person's own reports on a public page still late read so on their own read of the page.
    readOwnLateReports: (ownerRef: string, publicationRef: string) => lateWorkOwner.readOwnPublicReports(ownerRef, publicationRef),
    // Task 56h-port (owner, 7 Nov; coordinator, 8 Nov option A): a report nothing else can carry goes on a run of the presser's own, made for it as an
    // ask's run is made (the content provision login, under the owner's ask admission lease on the server ask admission login), never a debate of theirs.
    ownReportCarrier: publicReportCarrierMaker({
      readOwn: (ownerRef, publicationRef) => new PostgresPublicTreeRepository(pool).readOwnReportCarrier(ownerRef, publicationRef),
      startRun: (input, admissionClient) => new ReportRunRepository(pool, contentProvisionPool).startRun(input, admissionClient),
      withAdmissionLease: (ownerRef, use) => withReportRunAdmissionLease(serverAskAdmissionPool, { ownerRef, legacyAskerId: null }, (lease) => use(lease.client)),
      site: { releaseKey: environment.RELEASE_KEY, batteryVersion: environment.BATTERY_VERSION }
    })
  } }),
  askClarify,
  digBrief,
  // V4 start step, Task 31: the step and the key it signs with, together (Task 30: the merge verifies with this key before its
  // stream opens; without it the four calls answer none OFF). The streams keep START_STEP_TIMING's heartbeat and longest life.
  startStep,
  startStepKey,
  beforeStart,
  ...(checkCharges === undefined ? {} : { checkCharges }),
  // V4 start step, Task 36: the same chosen paths store the AskApplication holds.
  startPaths,
  // V4 start step, Task 56b (owner answer Q20 B): a public debate's report counts, on this pool (0161 grants them to its billing role),
  // so the owner's first report of their own public debate uses the kept reserve and a further one waits for the reset.
  ownClosings: new PostgresOwnClosingsReader(pool),
  // V4 start step, Task 39e: the questions not started yet, their five routes and the removal at Start.
  savedQuestions,
  // Read outside any request, for a kept question whose page has gone (startResumeTick below), so on the API's system login.
  activeAccountOf: (ownerRef) => readActiveAccountOf(pool, ownerRef),
  ...(startGates === null ? {} : { startGates }),
  ...(previewGate === undefined ? {} : { publicDigGates: createStartGates(gateCountLog.over(gateStatePortsOf(previewGate))) }),
  startPassesOneAtATime: (pass) => onePassAtATime(pool, "debateai.start-step.resume", pass),
  // V4 start step, Task 56 ("Let the AIs carry on to the report"): the carry-on marks on the same chosen paths store, and the one room
  // (the same object as `askRoom` below) for the look before each dig; the tick below drives them.
  carryOn: startPaths,
  ...(askRoom === undefined ? {} : { carryOnRoom: askRoom }),
  ...(askRoom === undefined ? {} : { monthRoom: askRoom }),
  // R22 W3-8: after Continue, the paused debate's released work item goes back to its own release's runner through the
  // routed dispatcher (a failed send is only logged: the runner's lapsed re-send takes it within five minutes anyway).
  continuedRunWake: continuedRunWake({
    claimableWorkItemOf: (runId) => new WorkItemRepository(pool).claimableWorkItemOfRun(runId),
    dispatch: (job) => dispatcher.dispatch(job)
  }),
  // Decision 12: Continue on a debate of an older release moves it here first (0143), keeping everything it found.
  runHandover: runHandoverOf({
    ownReleaseKey: environment.RELEASE_KEY,
    readRunReleaseNow: (runId) => new PostgresDigModelRepository(pool).readRunReleaseNow(runId),
    versionPassed: (version) => settingsVersionPassed(pool, environment.RELEASE_KEY, version),
    activeVersion: () => readActiveSettingsVersionOn(pool, environment.REGISTER_VERSION),
    resumeInRelease: (ownerRef, runId, releaseKey, registerVersion) =>
      new PostgresDigModelRepository(pool).resumeInRelease(ownerRef, runId, releaseKey, registerVersion)
  }),
  // V4 start step, Task 57f (the owner's 7 Nov answers): the same Continue on the person's own FAILED debate, through 0165's read and re-open on
  // this pool (the API's role); hosted, only while the person's pool (the ask room's) and the site's day have room for the rest. The wake and the
  // hand-over are the two above.
  // A finished debate's or dig's share of the owner's month: its counted charges over the monthly quota of the plan it ran on.
  ...(askRoomReadiness === undefined || askRoomReadiness.billingPlans === null ? {}
    : { runQuotaShare: runQuotaShareOf(new PostgresModelSpendStore(pool), askRoomReadiness.billingPlans),
      // 0243: what the person was shown before their debate started, read inside their own request, and its own work's share beside it.
      runQuotaExpected: (ownerRef: string, runId: string) => new PostgresModelSpendStore(pool).readOwnRunExpected(ownerRef, runId),
      runQuotaOwnWork: runOwnWorkShareOf(new PostgresModelSpendStore(pool), askRoomReadiness.billingPlans) }),
  // Finding 24 (design C at the foot of every page): when the person's running debate is usually ready, from 0274's read of its kind and first
  // call inside their own request and 0270's finished runs of that kind (one estimator for the API's life, so its kept samples are shared).
  runReadyBy: runReadyByOf(new PostgresOwnRunReadyKindSource(pool), new RecentRunsReadyEstimator({ samples: new PostgresExpectedReadySampleSource(pool) })),
  // 0257: the person's "Email me when it has finished" tick, on this pool inside the person's own request.
  finishedMail: { read: (ownerRef: string, runId: string) => new PostgresFinishedMailWishRepository(pool).read(ownerRef, runId),
    wish: (input: Readonly<{ ownerRef: string; runId: string; mailLocale: string; on: boolean }>) => new PostgresFinishedMailWishRepository(pool).wish(input),
    wishWaiting: (input: Readonly<{ ownerRef: string; runId: string; mailLocale: string; on: boolean }>) => new PostgresFinishedMailWishRepository(pool).wishWaiting(input) },
  // 0293: Cancel on a debate or a dig that waits, inside the person's own request.
  waitingRunCancel: waitingRuns,
  failedRunContinue: {
    // Every read inside the person's own request (./run-continue.ts `failedRunContinueStoreOf`, which says what an unseen run reads as).
    store: failedRunContinueStoreOf(new PostgresDigModelRepository(pool)),
    ...(askRoom === undefined || askRoomComposition === undefined || askRoomReadiness === undefined ? {} : { room: continueRoomOf({
      personPool: (ownerRef, now) => askRoom.readPersonPool(ownerRef, now),
      daySpentMicros: (day) => askRoomComposition.spend.readDaySpentMicros(day),
      dailyCeilingMicros: askRoomReadiness.runPolicy.dailyCeilingMicros
    }) })
  },
  ...(dataExport === undefined ? {} : { dataExport }),
  /**
   * Side-by-side spec §13 (S10): what the ACTIVE settings version says to the pages, per request — the room read's shape
   * and length rows and the version it estimates with, and A21's yes/no on GET /v1/session (owner decision O4: from the
   * very picker admission asks, the same test `evaluateAskAdmission` makes before it lets the scorecard choose). It
   * replaces the static shape, length and scorecard members, so /new advises on the version the next ask is admitted on.
   */
  admissionView: createAdmissionView({
    activeSettingsVersion: () => activeSettings.current(),
    admissionSettingsFor: (version) => admissionCache.admissionSettingsFor(version),
    fallback: siteAdmission,
    log: (line) => { console.error(line); }
  }),
  aiProviderCompanies,
  accountErasure:erasureApplication,
  debateDeletion,
  registration,
  socialAuth,
  socialStepUp:new SocialStepUpService(socialRepository,socialProviders,sessions.consumerProducer(),{publicAppUrl:environment.PUBLIC_APP_URL,users:dekStore,argon2:argon2Pool,mfaPolicy}),
  turnstile: new UnixTurnstileVerifier({ publicAppUrl: environment.PUBLIC_APP_URL, ...(environment.TURNSTILE_SOCKET_PATH === undefined ? {} : { socketPath: environment.TURNSTILE_SOCKET_PATH }) }),
  // Auth API hardening 2026-10-09: sign-in and recovery-start proofs, each off until its UI widget ships.
  turnstileLoginRequired: environment.TURNSTILE_LOGIN_REQUIRED === "true",
  turnstileRecoveryRequired: environment.TURNSTILE_RECOVERY_REQUIRED === "true",
  // NV-03: a loopback peer names the client only with this proof (ui-api-proof.ts).
  uiApiProof,
  recovery,
  ...(passwordReset?{passwordReset}:{}),
  ...(backupEmail?{backupEmail}:{}),
  ...(mfaRecovery?{mfaRecovery}:{}),
  ...(recoveryPermit?{recoveryPermit}:{}),
  consumerRecovery,
  onboardingEvidence,
  mfa,
  sessions,
  consumerSecurity:new ConsumerSecurityService(new PostgresConsumerSecurityRepository(authorizationPool,auditContextHasher),sessions.consumerProducer(),{publicAppUrl:environment.PUBLIC_APP_URL,argon2:argon2Pool,mfaPolicy,authPolicy,emailCodes:emailSignInRepository}),
  consumerWebAuthn: new ConsumerWebAuthnService(new PostgresConsumerAuthRepository(authorizationPool,auditContextHasher),sessions.consumerProducer(),{publicAppUrl:environment.PUBLIC_APP_URL}),
  // Settings' "Help us improve" (0235): the person's own switch on the authorization pool, as the emailed codes' switch; shown
  // only while IMPROVE_READING_OFFERED is on (default off).
  improveSetting: { offered: environment.IMPROVE_READING_OFFERED === "true",
    repository: new PostgresImproveSettingRepository(authorizationPool, auditContextHasher), sessions: sessions.consumerProducer() },
  ...(staffAccess === undefined ? {} : { staffAccess }),
  staffPolicyVersion: environment.STAFF_ACCESS.policyVersion,
  ...(staffHttp === undefined ? {} : { staff: { ...staffHttp, publicationReviews: publicationReviewStaff } }),
  legal,
  emailChange,
  accountProfile,
  recoveryEmail,
  // Side-by-side spec §6 (plan C5): the release header on every answer, and /readyz from the watcher's last read.
  releaseKey: environment.RELEASE_KEY,
  readiness: releaseWatcher,
  liveLine,
  // B10: the sealed admission budgets are always composed in production (the one limiter above; NV-47 shares it).
  admission: admissionLimiter,
  // B7a: the room read and, while billing is on, the usage read. Absent, the
  // room answers FITS and the usage route 404.
  ...(askRoom === undefined ? {} : { askRoom }),
  ...(askBilling === undefined ? {} : { askBilling }),
  ...(billingRouteOptions === undefined ? {} : { billing: billingRouteOptions }),
  // P15, W7: scheduling an account erasure stops the owner's renewal at once (the reconciler's sweep repeats it, and
  // ends the plan once the erasure commits).
  ...(billingRuntime === undefined ? {} : { billingErasure: billingRuntime.erasure }),
  ...(countryGate === undefined ? {} : { countryGate }),
  networkPseudonym: (value: string) => supportKeys.sourcePseudonym(value),
  // Italy clause approval S01: the IP leg asks the gate's own lookup; without one it is skipped and logged.
  italyApproval: { ...(geoLookup === undefined ? {} : { lookup: geoLookup }), log: (line) => console.error(line) },
  support: {
    configuration: supportConfiguration,
    sourcePseudonym: (value: string) => supportKeys.sourcePseudonym(value),
    // 0252: each exchange the chat admits is saved, sealed under its conversation's own key, on the support login; a failed
    // save is one line with its code.
    conversations: createHelpChatConversations({ keys: supportKeys, repository: helpChats }),
    report: (code: string) => reportSupportDiagnostic(code),
    limiter: supportLimiter,
    degraded: supportDegraded,
    answer: supportAnswers,
    incidents: supportIncidents,
    knowledge: {
      snapshot: (version) => supportKnowledgeSnapshots.get(version),
      status: async () => Object.freeze({
        kbVersion: supportKnowledge.kbVersion,
        shipped: supportKnowledge.shippedCount,
        ignored: supportKnowledge.ignoredCount
      })
    }
  },
  ...(publications === undefined ? {} : { publications }),
  publicationContentCheck,
  publicationReviews: {
    repository: publicationReviewRepository,
    readOwnedAnswer: async ({ runId, authenticated }) => {
      const live = await pool.query<{ live: boolean }>(
        "SELECT core.run_private_content_is_live($1) AND NOT serve.run_removed_by_synthesis_check($1) AS live",
        [runId]
      );
      if (!live.rows[0]?.live) return null;
      return application.withContentLease(runId, () => application.readRunAnswer(
        runId, authenticated.session, { ownerRef: authenticated.ownerRef, legacyAskerId: null }
      ));
    },
    readVerdictOfRecord: async ({ runId, authenticated, answer }) => {
      const texts = await application.withContentLease(runId, () => readSynthesisTexts(answer.answer_version,
        (version) => readSynthesisAnswer(runId, answer.answer_id, version, authenticated.ownerRef)));
      if (texts === null) return null;
      const origin = originVersionOf(texts, answer.answer_version);
      return verdictOfRecord(await synthesisCheckRepository.readRecords({
        runId, answerId: answer.answer_id, maxVersion: answer.answer_version
      }), candidate => candidate === origin);
    }
  },
  synthesisPublishGate,
  // Migration 0237: a Publish whose check could not run waits for its checks (./publish-wait.ts), on the request login inside the
  // owner's own request; only where publishing is served.
  ...(publications === undefined ? {} : { publishWaits: publishWaitsOf(new PostgresPublishWaitRepository(pool), (runId) => publications.publishWaitOpened(runId)) }),
  // Migration 0296: every press is kept as a request, on the request login inside the owner's own request; the sweep below finishes it.
  ...(publications === undefined ? {} : { publishRequests: publishRequestsOf(new PostgresPublishRequestRepository(pool), () => publishRequestSweep?.wake()) }),
  // Migration 0301: the version of a refused debate that can go public, on the request login inside the owner's own request.
  ...(publications === undefined ? {} : { cleanedVersions: cleanedVersionsOf(pool, new PostgresCleanedVersionRepository(pool)) }),
  // Migration 0250: the one check on a person's own dig of a public debate, on the request pool, with what one re-check takes of their month.
  ...(publications === undefined ? {} : { digCheck: { pool, ...(askRoomReadiness === undefined || askRoomReadiness.billingPlans === null ? {}
    : { recheckShare: digRecheckShareOf(new PostgresModelSpendStore(pool), askRoomReadiness.billingPlans) }) } }),
  synthesisAnswerAccess,
  allowedOrigin: environment.PUBLIC_APP_URL,
  ...(evaluatorDevMenu === undefined ? {} : {
    evaluatorDevMenu,
    evaluatorDevMenuRegisterVersion: environment.REGISTER_VERSION
  })
});
// V4 start step, Task 56 ("Let the AIs carry on to the report"): one carry-on pass at a time (single flight: an overlapping tick is
// only said, content-free), every whole minute while this release is current (below, beside the ask waker); stopped on close.
const triggerCarryOn = createSingleFlightErasureReconciler(async () => { await api.carryOnTick(); }, () => console.error("[CARRY_ON_TICK_PENDING]"));
// A reading before Start that stopped before its end is finished by this process (./start-step/resume.ts): one pass at a time, every whole
// minute while this release is current. A pass reads the marks beside the questions' keys, and nothing at all while there are none.
const triggerStartResume = createSingleFlightErasureReconciler(async () => { await api.startResumeTick(); }, () => console.error("[START_RESUME_TICK_PENDING]"));
let startResumeLoop: Readonly<{ stop(): void }> | undefined;
let carryOnLoop: Readonly<{ stop(): void }> | undefined;
// The report by email (0198): every minute while this release is current, one pass at a time, on the pool outside any request
// (the system login, which the sweep's functions are granted to). The report is read as the owner's own download reads it and the
// PDF is made by the website's report code in a worker thread (./report-pdf.ts); a failed send waits and is tried again.
const reportMail = new ReportMailReconciler({
  repository: new PostgresReportMailSweepRepository(pool),
  users: dekStore,
  channel: new TemplatedMailSender({
    executable: environment.MAIL_SENDMAIL_PATH,
    from: environment.MAIL_FROM,
    timeoutMs: authPolicy.channel.transportTimeoutMs,
    gate: outboundMailGate
  }),
  readReport: (ownerRef, runId) => api.readReportForMail(ownerRef, runId),
  makePdf: reportPdfMaker(),
  appUrl: environment.PUBLIC_APP_URL
});
const reportMailTimer = gatedInterval(releaseWatcher, createSingleFlightErasureReconciler(async () => { await reportMail.reconcile(); },
  () => console.error("[REPORT_MAIL_PENDING]")), 60_000);
api.addHook("onClose", async () => clearInterval(reportMailTimer));
// 0257, every minute while this release is current, on the pool outside any request (the system login): the team's Reopens waiting
// for room, the person's "it has finished" mail, one support email per failure of ours (to LATE_WORK_NOTICE_TO; none set, none sent)
// and, once an hour, the failure rows older than 12 months.
const failedTaskMail = new TemplatedMailSender({
  executable: environment.MAIL_SENDMAIL_PATH,
  from: environment.MAIL_FROM,
  timeoutMs: authPolicy.channel.transportTimeoutMs,
  gate: outboundMailGate
});
const failedTaskSweepTimer = startFailedTaskSweeps({
  waiting: { repository: new PostgresWaitingReopenRepository(pool), ...failedTaskReopen },
  finished: new FinishedMailReconciler({ repository: new PostgresFinishedMailSweepRepository(pool), users: dekStore, channel: failedTaskMail,
    appUrl: environment.PUBLIC_APP_URL }),
  // 0261: the waits that end by themselves (a fifth failed Reopen, failure records 12 months old), and the email that it cannot be continued.
  ends: { repository: new PostgresWaitingReopenRepository(pool) },
  endedMail: new FinishedMailReconciler({ repository: new PostgresFinishedMailSweepRepository(pool), users: dekStore, channel: failedTaskMail,
    appUrl: environment.PUBLIC_APP_URL }, "ENDED"),
  // 0300: the email that a debate or dig its person was waiting for could not start.
  unstartedMail: new FinishedMailReconciler({ repository: new PostgresFinishedMailSweepRepository(pool), users: dekStore, channel: failedTaskMail,
    appUrl: environment.PUBLIC_APP_URL }, "NOT_STARTED"),
  ...(environment.LATE_WORK_NOTICE_TO === undefined ? {} : { support: { repository: new PostgresRunFailureMailRepository(pool), mail: failedTaskMail,
    publicAppUrl: environment.PUBLIC_APP_URL, to: environment.LATE_WORK_NOTICE_TO } }),
  retire: new PostgresRunFailureMailRepository(pool)
}, releaseWatcher);
api.addHook("onClose", async () => clearInterval(failedTaskSweepTimer));
// The counts of each minute (0282) and the early email about a company's daily limit: one pass at a time, every whole minute while this
// release is current, on the pool outside any request (the system login). It reads the gates' own state and the database, and calls no AI.
const rightNowWriter = rightNowGates === undefined || rightNowLineUp === undefined ? undefined : new RightNowWriter({
  repository: new PostgresRightNowRepository(pool), gates: rightNowGates, gateOfRef: gateOfEveryRef(), releaseKey: environment.RELEASE_KEY,
  places: SITE_CONCURRENT_DEBATES, lineUp: rightNowLineUp, diagnosticOf: apiOperationalErrorDiagnostic,
  // The line's own view (0123) does not show a debate that is back in line, which waits for AIs too: 0294 counts them all.
  waitingForAis: async (minute) => {
    const { debates, digs, people, oldestSeconds } = await new RunWaitRepository(pool).countWaitingForAis(minute);
    return { debates, digs, people, oldest_seconds: oldestSeconds };
  },
  ...(environment.LATE_WORK_NOTICE_TO === undefined ? {} : { mail: { channel: failedTaskMail, to: environment.LATE_WORK_NOTICE_TO, publicAppUrl: environment.PUBLIC_APP_URL } })
});
const triggerRightNow = createSingleFlightErasureReconciler(async () => { await rightNowWriter?.pass(); }, () => console.error("[RIGHT_NOW_COUNTS_PENDING]"));
let rightNowLoop: Readonly<{ stop(): void }> | undefined;
api.addHook("onClose", async () => rightNowLoop?.stop());
// The team hears of work that waits too long (0298, ./work-alarms.ts): one look at each source, every whole minute while this release is
// current, on the pool outside any request (the system login). It reads counts, asks no AI and changes nothing that waits.
const alarmMailbox = environment.LATE_WORK_NOTICE_TO === undefined ? undefined : { channel: failedTaskMail, to: environment.LATE_WORK_NOTICE_TO, publicAppUrl: environment.PUBLIC_APP_URL };
const mailForAis = rightNowLineUp === undefined || alarmMailbox === undefined ? undefined : alarmMailForAis({
  ...alarmMailbox, repository: new PostgresRightNowRepository(pool), lineUp: rightNowLineUp, resetsAt: nextBucharestMidnight,
  notNoted: (error) => console.error(JSON.stringify({ event: "api.right_now.mail_note_failed", diagnostic: apiOperationalErrorDiagnostic(error) }))
});
const workAlarmRows = new PostgresWorkAlarmRepository(pool);
const publishRequestRows = new PostgresPublishRequestRepository(pool);
const workAlarms = new WorkAlarms({ repository: workAlarmRows, diagnosticOf: apiOperationalErrorDiagnostic,
  sources: [...waitingLineSources({ readLine: (now) => workAlarmRows.waitingLine(now), ...(mailForAis === undefined ? {} : { mailForAis }),
    ...(alarmMailbox === undefined ? {} : { mailForSite: alarmMailForSite(alarmMailbox) }) }),
    // Make public, kept waiting because no AI answers its checks, and a check that runs out of time at every try with it (0296).
    workAlarmSource({ kind: "PUBLISH_WAITING", waiting: () => publishRequestRows.readWaiting() })] });
const triggerWorkAlarms = createSingleFlightErasureReconciler(async () => { await workAlarms.pass(); }, () => console.error("[WORK_ALARMS_PENDING]"));
let workAlarmLoop: Readonly<{ stop(): void }> | undefined;
api.addHook("onClose", async () => workAlarmLoop?.stop());
// Side-by-side spec §4 (plan C7 review): the release listener unsubscribes FIRST on close. Fastify runs onClose hooks
// last-in-first-out, so an onClose here would run after every stop below; preClose runs before all of them, so no
// one-shot pass can start a runtime the hooks below have already stopped.
api.addHook("preClose",async () => endBecameCurrent?.());
// Assigned once listening; clearing an unset timer does nothing.
api.addHook("onClose",async () => clearInterval(publicPageTimer));
api.addHook("onClose",async () => clearInterval(publishRequestTimer));
api.addHook("onClose",async () => clearInterval(cleanedVersionTimer));
api.addHook("onClose",async () => clearInterval(publicReviewPurgeTimer));
if (publicationCleanupTimer !== undefined) {
  api.addHook("onClose",async () => clearInterval(publicationCleanupTimer));
}
// S05: the support counters live in API memory; one sweep a second drops the expired ones. Gated like every API loop
// (side-by-side C7): only the current release takes support requests, so only its counters move.
const SUPPORT_COUNTER_SWEEP_MS = 1_000;
const supportSweepTimer = gatedInterval(releaseWatcher, () => {
  admission.sweep(new Date(), SUPPORT_SWEPT_SCOPES);
  supportLimiter.sweep(Date.now());
}, SUPPORT_COUNTER_SWEEP_MS);
api.addHook("onClose", async () => clearInterval(supportSweepTimer));
api.addHook("onClose",async () => clearInterval(erasureReconcileTimer));
api.addHook("onClose", async () => clearInterval(debateDeletionTimer));
api.addHook("onClose",async () => clearInterval(restoreFenceTimer));
api.addHook("onClose",async () => clearInterval(teamLimitNoticesTimer));
api.addHook("onClose",async () => clearInterval(publicReviewNoticesTimer));
api.addHook("onClose",async () => clearInterval(publicFlagNoticesTimer));
api.addHook("onClose",async () => { if (lateWorkMailTimer !== undefined) clearInterval(lateWorkMailTimer); });
api.addHook("onClose",async () => clearInterval(lateWorkRoomTimer));
// Before the pools close (they close after the server, in the startup owner's order): no more alarm rows taken, and those still waiting
// written for two seconds at most.
api.addHook("onClose",async () => { setTeamAlarmSink(null); await teamAlarmRows.close(2_000); });
api.addHook("onClose",async () => clearInterval(moderationNoticesTimer));
api.addHook("onClose",async () => clearInterval(allowanceNoticesTimer));
api.addHook("onClose",async () => clearInterval(threatReportErasureTimer));
api.addHook("onClose",async () => clearInterval(synthesisCheckTimer));
api.addHook("onClose",async () => { if (dataExportTimer !== undefined) clearInterval(dataExportTimer); });
api.addHook("onClose",async () => billingRuntime?.stop());
api.addHook("onClose",async () => providerOnlyJobs?.stop());
api.addHook("onClose",async () => clearInterval(authenticationRiskCleanupTimer));
api.addHook("onClose",async () => clearInterval(retentionPurgeTimer));
api.addHook("onClose",async () => clearInterval(helpChatExpiryTimer));
api.addHook("onClose",async () => clearInterval(askClarifyReservationSweepTimer));
api.addHook("onClose",async () => clearInterval(unfinishedSignupExpiryTimer));
api.addHook("onClose",async () => askWaker?.stop());
api.addHook("onClose",async () => carryOnLoop?.stop());
api.addHook("onClose",async () => startResumeLoop?.stop());
api.addHook("onClose",async () => staffAlerts?.close());
api.addHook("onClose",async()=>{
 if(emailSignInMailTimer)clearInterval(emailSignInMailTimer);
 if(passwordResetTimer)clearInterval(passwordResetTimer);
 if(emailRecoveryTimer)clearInterval(emailRecoveryTimer);
 await passwordResetNotices?.close();
 for(const worker of emailRecoveryWorkers)await worker.close();
});
const startup = installStartupResourceOwner({
  api,
  // Side-by-side spec §6 (plan C6): SIGTERM drains first, so live run-event streams close cleanly before api.close().
  drain: { begin: () => releaseWatcher.beginDrain() },
  registration,
  auditContextHasher,
  argon2Pool,
  databasePools: [
    // Side-by-side (plan C3): the release watcher stops before its own pool (final fix wave P1) closes.
    { end: async () => { releaseWatcher.stop(); } },
    releaseWatchPool,
    pool,
    ...(authorizationPool === pool ? [] : [authorizationPool]),
    ...(publicationCleanupPool === pool || publicationCleanupPool === authorizationPool
      ? [] : [publicationCleanupPool]),
    ...(contentProvisionPool === pool
        || contentProvisionPool === authorizationPool
        || contentProvisionPool === publicationCleanupPool
      ? [] : [contentProvisionPool]),
    serverAskAdmissionPool,
    legacyAskAdmissionPool,
    roomDecisionPool,
    ...(erasurePool === pool
        || erasurePool === authorizationPool
        || erasurePool === publicationCleanupPool
        || erasurePool === contentProvisionPool
      ? [] : [erasurePool]),
    ...(evaluatorDevMenuPool === undefined ? [] : [evaluatorDevMenuPool]),
    ...(dataExportPool === undefined ? [] : [dataExportPool]),
    supportPool,
    // Row-level security S01: the two system pools close last among the pools, after every pool that routes to them as
    // its cross-account target (pool and legacyAskAdmissionPool to systemPool, authorizationPool to
    // authorizationSystemPool; setCrossAccountTarget above). Left open, their idle connections kept the process alive
    // after SIGTERM until a supervisor killed it (preview-auth-dev-startup, 2026-11-08).
    systemPool,
    ...(authorizationSystemPool === systemPool ? [] : [authorizationSystemPool]),
    { end: () => supportKeys.close() },
    { end: () => supportConfiguration.close() },
    // Paid plans G3a: the country lookup is closed with the process (close only sets a flag, so twice is harmless).
    { end: async () => { geoLookup?.close(); } },
    // L1: the records key outlives the boot ledger; it is zeroed after every pool has closed.
    { end: async () => { recordsKey.fill(0); } }
  ],
  // L2-F7: zeroed after every pool that borrows from them has closed. A
  // changeover's PREVIOUS keys are in this list for the same reason the current
  // ones are: the process holds them, so the process zeroes them (V-3).
  kekHandles: [
    kek,
    ...(userKeks.previous === undefined ? [] : [userKeks.previous]),
    ...(corpusKek === undefined ? [] : [corpusKek]),
    ...(corpusKeks?.previous === undefined ? [] : [corpusKeks.previous])
  ]
});
// DL7-F7: the boot ledger hands everything it held to the startup resource
// owner, which is the lifecycle from here on. Exactly one owner at a time:
// nothing can now be closed twice, and the ledger's own `run` becomes a
// pass-through so a later stage answers to `startup.run` alone.
boot.release();

// EX_TEMPFAIL (75): a transient, restartable failure. systemd's
// Restart=on-failure then replaces the process instead of leaving a latched
// 503 on every authentication route until a human notices.
announceArgon2BreakerTrip = (): void => {
  console.error(JSON.stringify({
    event: "argon2.breaker.tripped", action: "graceful-shutdown", exit_code: 75
  }));
  process.exitCode = 75;
  void startup.close("ARGON2_BREAKER_TRIPPED").catch(() => undefined);
};
await startup.run("support-attestation", async () => {
  // COR-B1: the runtime half (the ordinary principal reaches no support data) on both of `pool`'s logins.
  await attestEveryRoute(() => assertSupportDatabaseRole(pool, supportPool));
  await assertSupportKeyCoverage(supportPool);
});
await startup.run("listen", async () => {
  await api.listen({ host: environment.API_HOST, port: environment.API_PORT });
});
// Side-by-side spec §1; INTERFACE "Journal lines": once listening, the API names the release it is (checked at boot by
// assertReleaseKeyForRegister), exactly once, so a launcher or operator reads which release answered on which port.
console.info(`DEBATEAI_API_READY ${JSON.stringify({ releaseKey: environment.RELEASE_KEY, port: environment.API_PORT })}`);
// Side-by-side spec §4 (plan C7): the timers started here, like every timer above, run their work only while this
// release is current; the ask waker's whole-minute tick (with its stalled-start re-send) is gated the same way.
if (askRoom !== undefined) askWaker = everyWholeMinute(gatedTrigger(releaseWatcher, triggerAskWake));
// V4 start step, Task 56: the carry-on's whole-minute tick, gated the same way (its claims and DONE marks are single in the database).
carryOnLoop = everyWholeMinute(gatedTrigger(releaseWatcher, triggerCarryOn));
if (rightNowWriter !== undefined) rightNowLoop = everyWholeMinute(gatedTrigger(releaseWatcher, triggerRightNow));
startResumeLoop = everyWholeMinute(gatedTrigger(releaseWatcher, triggerStartResume));
workAlarmLoop = everyWholeMinute(gatedTrigger(releaseWatcher, triggerWorkAlarms));
// Decision 13: what allowed contributions wrote goes on the public page, and a finished Free debate goes public. Single-flight, gated: rows are claimed by what they already say, so an overlap at a
// switch copies nothing twice.
if (publications !== undefined) {
  const publicPage = new PostgresPublicPageRepository(pool);
  const publicContributions = new PostgresPublicDebateRunnerRepository(pool);
  const publicTreeRepository = new PostgresPublicTreeRepository(pool);
  // One wait for all three: they ask the same judge.
  const judgeGate = backedOffContentCheck({ check: async (request) => request.runId.startsWith(REPORT_CHECK_PREFIX)
    ? publicReportContentCheck.check({ runId: request.runId.slice(REPORT_CHECK_PREFIX.length), snapshot: request.snapshot }) : sweepPublicationContentCheck.check(request) });
  // Every check of a pass in turn, so one item whose own check keeps failing holds back no other in any list.
  const inTurn = checksInTurn(judgeGate);
  const sweepContentCheck = inTurn.check;
  const sweepReportCheck = { check: (request: Parameters<typeof judgeGate.check>[0]) => inTurn.check.check({ runId: `${REPORT_CHECK_PREFIX}${request.runId}`, snapshot: request.snapshot }) };
  // The gate an owner's Publish passes, for a finished Free debate, asked by the sweep before it publishes. It runs in the
  // background, so its own check takes the background time; it never waits for a check running elsewhere (an owner's
  // Publish, or an attempt a restart left without an answer): that debate is asked again on a later pass. A decision already
  // stored is read at once; only the gate's own check, which calls the model, is asked in the debate's turn, so one that
  // cannot be checked waits its own time, and a pass waits for at most one such check that fails.
  const sweepSynthesisPublishGate = createSynthesisPublishGate({
    repository: synthesisCheckRepository,
    approvalCovers: input => publicationReviewRepository.approvalCovers(input),
    readAnswerVersions: readSynthesisAnswerVersions,
    check: { ...synthesisCheckDeps, deadlineMs: backgroundCheckDeadlineMs }, deadlineMs: backgroundCheckDeadlineMs,
    inFlightWindowMs: backgroundCheckDeadlineMs, inFlightWaitMs: 0,
    ownCheckInTurn: (runId, check) => inTurn.checkBefore(runId, check, (decision) => decision === "UNAVAILABLE"),
    clock: () => new Date(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  });
  // A finished Free debate goes public only when the end-of-debate check allows it, as an owner's Publish does: the
  // answer's hold first, then the gate.
  const freeEndCheck: FreeEndCheck = {
    stateOf: (target) => synthesisAnswerAccess.stateOf(target),
    decide: (target) => sweepSynthesisPublishGate.decide(target)
  };
  // Where the Free sweep's next pass reads from, so it walks the whole list of waiting debates across its passes.
  const freePublicationCursor = freeSweepCursor();
  // What the page's sweep remembers of the versions still owed, so a failed write buys no check twice.
  const endGameMemory = publicPageSweepMemory();
  // Migration 0237: the Publishes that wait for their checks, on the API's pool outside any request (its system login).
  const publishWaitRepository = new PostgresPublishWaitRepository(pool);
  const triggerPublicPage = createSingleFlightErasureReconciler(() => inTurn.pass(async () => {
    await sweepPublicPage({ pool, page: publicPage, contributions: publicContributions, tree: publicTreeRepository, contentCheck: sweepContentCheck, reportContentCheck: sweepReportCheck,
      digChecks: new PostgresDigCheckRunnerRepository(pool),
      // A later version's end game goes on the page with it (0280's parts, 0281's piece).
      endGames: {
        readEndGame: (runId, version) => new PostgresPathResultsRepository(pool).readEndGame(runId, version),
        readEndGameVersions: (runId) => new PostgresPathResultsRepository(pool).readEndGameVersions(runId),
        readNotebook: (runId, version) => new PostgresPathResultsRepository(pool).readNotebook(runId, version),
        recordPiece: (publicationRef, updateId, content) => publicPage.recordUpdateResult(publicationRef, updateId, content),
        // Once staff changed the page no version's end game is served there. A page no longer public answers no overlay; nothing is copied to it.
        changedByReview: async (publicationRef) => (await new PostgresPublicReviewRepository(pool).readOverlay(publicationRef))?.changed === true,
        // Null: the page cannot be read now, and the version waits. A page that lists no point names none.
        nodeIdsOf: async (publicationRef) => {
          const page = await publications.readPublicDebate(publicationRef, { withOneCompany: false });
          return page === null ? null : (page.answer.nodes ?? []).map((node) => node.node_id);
        }
      },
      memory: endGameMemory,
      withPublicationKey: (publicationRef, use) => publications.withPublicationKey(publicationRef, use),
      // Each page copy keeps its dig's counts and the published debate's, read here outside any request (the system login).
      pageCounts: async ({ publicationRef, digRunId }) => {
        const publication = await publications.readPublicationRun(publicationRef);
        return publication === null ? null : readPageCounts(pool, { publicationRef, rootRunId: publication.runId, publishedAt: publication.publishedAt, digRunId });
      } });
    await sweepFreePublications({ contributions: publicContributions, cursor: freePublicationCursor, publishOne: async (waiting) => {
      const owner = await publicPage.readFreeOwner(waiting.run_id);
      if (owner === null) return "NOT_WAITING";
      const session = ownerSession(owner.owner_ref, "00000000-0000-0000-0000-000000000000");
      const ownership = { ownerRef: owner.owner_ref, legacyAskerId: null };
      const lease = { run: <T>(use: () => Promise<T>) => application.withContentLease(waiting.run_id, use),
        readAnswer: () => standingDebates.readRunAnswer(waiting.run_id, session, ownership) };
      const answer = await lease.run(lease.readAnswer);
      if (answer === null) return "NO_ANSWER_YET";
      // Wait a while for the story, so the page goes out with its short answer.
      const story = await lease.run(() => new RepositoryPublicationStoryReader(storyRepository).readStoryShort({ answerId: answer.answer_id, answerVersion: answer.answer_version, ownerRef: owner.owner_ref }));
      if (story === null && Date.now() - Date.parse(waiting.notice_at) < FREE_PUBLICATION_STORY_WAIT_MS) return "WAITING_FOR_STORY";
      const lines = await readPurposeLinesOf(pool, owner.owner_ref, waiting.run_id);
      return publications.publishFreeDebate({ runId: waiting.run_id, answer, owner: { userId: owner.user_id, ownerRef: owner.owner_ref }, purposeLines: lines, contentCheck: sweepContentCheck,
        endCheck: freeEndCheck, source: { ip: "", userAgent: "", requestId: "free-publication-sweep" }, lease,
        store: { prepare: (runId, ref) => publicContributions.prepareFreePublication(runId, ref),
          publish: (input) => publicContributions.publishFree({ runId: input.runId, publicationRef: input.publicationRef, grantTokenHash: input.grantTokenHash, content: input.content, presentedAt: input.presentedAt }),
          refuse: (runId) => publicContributions.refuseFree(runId) } });
    } });
    // Migration 0237: the Publishes that wait for their checks, in the same pass and the same turns as the Free debates, with the same two
    // checks. Each try is counted in the database before it calls any AI, and at most PUBLISH_WAIT_DEFAULTS.maxTries are made.
    await sweepPublishWaits({ waits: publishWaitRepository, resting: () => judgeGate.resting(),
      log: (event, detail) => { console.error(JSON.stringify({ event, ...detail })); },
      publishOne: async (wait) => {
        const session = ownerSession(wait.owner_ref, "00000000-0000-0000-0000-000000000000");
        const ownership = { ownerRef: wait.owner_ref, legacyAskerId: null };
        const lease = { run: <T>(use: () => Promise<T>) => application.withContentLease(wait.run_id, use),
          readAnswer: () => standingDebates.readRunAnswer(wait.run_id, session, ownership) };
        return publications.publishWaitingDebate({ runId: wait.run_id, answerId: wait.answer_id, answerVersion: wait.answer_version,
          publicCopyDigest: wait.public_copy_digest,
          owner: { userId: wait.user_id, ownerRef: wait.owner_ref }, source: { ip: "", userAgent: "", requestId: "publish-wait-sweep" },
          contentCheck: sweepContentCheck, endCheck: freeEndCheck, lease,
          store: { prepare: (runId, ref) => publishWaitRepository.prepare(runId, ref), publish: (input) => publishWaitRepository.publish(input) } });
      } });
  }, () => freePublicationCursor.after !== null), () => console.error("[PUBLIC_PAGE_WORK_PENDING]"));
  publicPageTimer = gatedInterval(releaseWatcher, triggerPublicPage, PUBLIC_PAGE_SWEEP_DEFAULTS.everyMs);
  // Migration 0296: Make public as a request the site keeps, on the API's pool outside any request (its system login). A sweep of its own:
  // a press is looked at at once, and a slow check of one debate holds back neither the public pages' work nor another person's press.
  const publishRequests = new PostgresPublishRequestRepository(pool);
  const backgroundPublicationCheck = (over: Pick<Parameters<typeof createPublicationContentCheck>[0], "judge" | "backups" | "allowedBefore" | "allowed">) => createPublicationContentCheck({
    ...over,
    recordUsage: (row) => new PostgresPublicFlagRepository(pool).recordCheckUsage({ subjectKind: "RUN", subjectId: row.subject_id, attemptedAt: row.attempted_at, calls: row.judge_call_count, inputTokens: row.input_tokens, outputTokens: row.output_tokens, costUsd: row.cost_usd }),
    recorder: new PostgresPublicationCheckRecordRepository(pool),
    clock: () => new Date(),
    report: (line) => console.error(JSON.stringify(line)),
    deadlineMs: backgroundCheckDeadlineMs,
    mayStillSend: debateMayBeSent,
    ...contentCheckCallsAtOnce(contentCheckRoute, "BACKGROUND")
  });
  const logEvent = (event: string, detail: Readonly<Record<string, unknown>>): void => { console.error(JSON.stringify({ event, ...detail })); };
  // Migration 0301: a debate the check refused gets a version that can go public, prepared by the site beside the request, with the check's own
  // AIs and by the rules of the calls the server makes by itself. One proposing answer and one check of it count in the owner's quota; the rest is the site's.
  const cleanedVersionSweep = cleanedVersionSweepOf({
    pool, publications, gates: startGates, judge: publicationJudgeSwitch.current, backupJudges: publicationBackupJudges, contentCheck: backgroundPublicationCheck,
    withContentLease: (runId, use) => application.withContentLease(runId, use),
    readAnswer: (runId, ownerRef) => standingDebates.readRunAnswer(runId, ownerSession(ownerRef, "00000000-0000-0000-0000-000000000000"), { ownerRef, legacyAskerId: null }),
    current: () => releaseWatcher.ownIsCurrent(), log: logEvent
  });
  cleanedVersionTimer = gatedInterval(releaseWatcher, cleanedVersionSweep.wake, CLEANED_VERSION_DEFAULTS.everyMs);
  publishRequestSweep = createPublishRequestSweep({
    requests: publishRequests, current: () => releaseWatcher.ownIsCurrent(),
    log: (event, detail) => { console.error(JSON.stringify({ event, ...detail })); }, tellTeam: teamAlarm,
    publishOne: createPublishRequestTry({
      publications, requests: publishRequests, gates: startGates,
      judge: publicationJudgeSwitch.current, backupJudges: publicationBackupJudges,
      contentCheck: backgroundPublicationCheck,
      cleanedVersion: cleanedVersionForPublish(pool, () => cleanedVersionSweep.wake(), logEvent),
      endGate: {
        repository: synthesisCheckRepository,
        approvalCovers: input => publicationReviewRepository.approvalCovers(input),
        readAnswerVersions: readSynthesisAnswerVersions,
        check: { ...synthesisCheckDeps, deadlineMs: backgroundCheckDeadlineMs }, deadlineMs: backgroundCheckDeadlineMs,
        inFlightWindowMs: backgroundCheckDeadlineMs, inFlightWaitMs: 0,
        clock: () => new Date(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      },
      stateOf: (target) => synthesisAnswerAccess.stateOf(target),
      withContentLease: (runId, use) => application.withContentLease(runId, use),
      readAnswer: (request) => standingDebates.readRunAnswer(request.runId, ownerSession(request.ownerRef, "00000000-0000-0000-0000-000000000000"),
        { ownerRef: request.ownerRef, legacyAskerId: null })
    })
  });
  publishRequestTimer = gatedInterval(releaseWatcher, publishRequestSweep.wake, PUBLISH_REQUEST_DEFAULTS.everyMs);
  // Decision 36: sealed originals and reports' words past their six months.
  publicReviewPurgeTimer = gatedInterval(releaseWatcher, () => { void sweepPublicReviewPurge({ repository: publicFlagRepository, withKey: (publicationRef, runId, use) => publications.withReviewKey(publicationRef, runId, use),
    log: (event, detail) => { console.error(JSON.stringify({ event, ...detail })); } }).catch(() => undefined); }, PUBLIC_REVIEW_PURGE_EVERY_MS);
}
if(triggerPasswordResetReconciliation)passwordResetTimer=gatedInterval(releaseWatcher,triggerPasswordResetReconciliation,30_000);
// The backstop of the emailed sign-in code's mails: every 10 seconds, so a missed wake-up costs a person seconds, not minutes.
emailSignInMailTimer=gatedInterval(releaseWatcher,triggerEmailSignInMail,10_000);
if(triggerEmailRecoveryReconciliation)emailRecoveryTimer=gatedInterval(releaseWatcher,triggerEmailRecoveryReconciliation,30_000);
// Side-by-side spec §4 (plan C7): the post-listen one-shots, in their order, run each time this release BECOMES current
// (at once when it already is, as on a single-release host; at the switch for a staged release; again after a database
// outage made the watcher's read stale), never on a release beside the current one. Each is single-flight and claims
// its rows in SQL, so a repeat is a restart's pass. The three runtimes' start() is idempotent and gates every one of
// their ticks on the same watcher, so a release that is never current starts no billing, card or staff-alert work.
endBecameCurrent = releaseWatcher.onBecameCurrent(() => {
  // NV-07: a release that becomes current advances (and re-reads the hold of) the restore fence first.
  triggerRestoreFenceAdvance();
  // Queue draining is deliberately background-only. A bounded sendmail timeout
  // can never hold readiness hostage, while the SQL ACK gate still prevents any
  // user-key destruction before completion delivery succeeds.
  triggerErasureReconciliation();
  triggerDataExportWork();
  triggerAuthenticationRiskCleanup();
  triggerRetentionPurge();
  triggerHelpChatExpiry();
  triggerAskClarifyReservationSweep();
  triggerUnfinishedSignupExpiry();
  billingRuntime?.start({ when: () => releaseWatcher.ownIsCurrent() });
  providerOnlyJobs?.start({ when: () => releaseWatcher.ownIsCurrent() });
  // N9 (spec 2026-10-05 §2.7.4 step 2): the trusted keys were read at this start, so every quarantined NETOPIA message
  // is verified again with them, and one that now verifies is stored as if it had just arrived. In the background: a
  // slow database never holds the listening API; a failure is one content-free line, and the next start tries again.
  const netopiaIntake = billingRuntime?.netopiaNotices ?? providerOnlyIntake;
  if (netopiaIntake !== undefined) {
    void netopiaIntake.recheckQuarantine(new Date()).catch(() => {
      consoleBillingAudit("billing.notice.recheck", { code: "BILLING_NOTICE_RECHECK_FAILED" });
    });
    // B3a: the spool's kept messages are verified again and stored the same way; the 10-minute tick replays them after.
    if (billingNoticeSpool === undefined) {
      consoleBillingAudit("billing.notice.spool_off", {});
    } else {
      void netopiaIntake.replaySpool(new Date()).catch(() => {
        consoleBillingAudit("billing.notice.spool_replay", { code: "BILLING_NOTICE_SPOOL_REPLAY_FAILED" });
      });
    }
  }
  if (askRoom !== undefined) triggerAskWake();
  staffAlerts?.start({ when: () => releaseWatcher.ownIsCurrent() });
  triggerPasswordResetReconciliation?.();
  triggerEmailRecoveryReconciliation?.();
});
// Side-by-side spec §6 (plan C3): boot finished, so BOOTING is no longer a readiness reason.
releaseWatcher.markBooted();
