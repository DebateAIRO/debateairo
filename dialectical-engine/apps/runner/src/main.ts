import "@debateai/obs-capture/install/runner";
import { Hatchet } from "@hatchet-dev/typescript-sdk";
import {
  configureCustodyGroup,
  ContentCipher,
  FileRunContentKeyStore,
  FileUserDekStore,
  loadKekRing,
  readCustodyAuthorizationHeader
} from "@debateai/crypto";
import {
  configureContentEncryption, createPool, PostgresDigModelRunnerRepository, PostgresPathProgressRepository, PostgresPathResultsRepository,
  PostgresStartPathsStore, RUNNER_CAPACITY, RUNNER_DATABASE_POOLS, RunRepository
} from "@debateai/db";
import { createTeamAlarmRowWriter, RunWaitRepository, startTeamAlarmRetirement } from "@debateai/db";
import { MemoryRepository } from "@debateai/memory";
import { MonthPause, monthPaused } from "./month-pause.js";
import { createChecksSpareGates } from "./checks-spare-gates.js";
import { createGateBook } from "./gate-book.js";
import { mayStillBeAsked } from "./leaving-stop.js";
import { createOwnCompanyChecks } from "./own-company-checks.js";
import { createOtherCompanyCheckers } from "./other-company-checkers.js";
import { withOneMoreTry } from "./other-company-once-more.js";
import { composeReturningCompanies } from "./returning-companies.js";
import { composePathRewrite, PATH_REWRITE_WRITER_MODEL } from "./path-rewrite-composition.js";
import { composeInvestigationClose } from "./investigation-close-sources.js";
import { runSeatedModelsOf } from "./final-step-backups.js";
import { targetCountsTokens, targetTokenCounter } from "./token-line.js";
import { closingRandomBytes, pokeInvestigationClosing, startInvestigationCloseSweep } from "./investigation-close.js";
import { lateStoryHold, startLateStorySweep } from "./late-work.js";
import { lateStoryPortsOf, settleLateSiteShare } from "./late-work-sources.js";
import { readReplayBook, readTrySubjects } from "./run-replay.js";
import { startPathRewriteSweep } from "./path-rewrite-sweep.js";
import { startEmptyDigSweep } from "./empty-dig.js";
import { startTreeSweep } from "./path-climb.js";
import { composePublicReport, startPublicTreeSweep } from "./public-contribution.js";
import { startPassageSweep, wipeInvestigationPassages } from "./passage-sweep.js";
import { composeWebResearched, startWebResearchedSweep } from "./web-researched.js";
import { createTerminalActivationEvaluator, WorkItemRepository } from "@debateai/battery";
import { releaseTaskName, setTeamAlarmSink, teamAlarm, TypedDomainError } from "@debateai/kernel";
import {
  assertHostedCostEnvelopesSealed,
  closingReservesOf,
  loadRunnerEnvironment,
  readBillingPlans,
  effectiveCallConcurrency,
  readCallConcurrencyPolicy
} from "@debateai/register";
import {
  type CostEnvelopePhase,
  type SharedWallApplication
} from "@debateai/budget";
// ONE line on purpose: `tests/architecture/dev-runner-provider-set.test.ts` pins this
// import line so `probeTarget` — the persisting probe — cannot enter this module under
// any local name (codex r2 B1). A multi-line import hides the specifiers from that pin.
import { personGatePortsOf, createPreviewGuardedFetch, createRegisterOnlyFetch, createPreviewBudgetRpcPorts, createPreviewBusyCoordinator, learnPreviewKeepsUntaken, previewRunResilience, withPreviewProviderCallPolicy, previewProbeControls, previewSealedRoleFallbackCovered, previewTargetGatewayControls, PREVIEW_GLM_DEADLINE_MS, observeClaimTimeTarget, providerTargetGatewayControls, providerTargetPrice, previewTargetChargePrice, resolveProviderTargetCredentials, previewStructureRepairRoute, previewStructureRepairCeiling, withStructureRepair, previewFinalWriterTierUnreadLine, type PreviewFinalWriterTierUnread, gateMayBeAsked, type ProviderGateway } from "@debateai/providers";
import {
  STORY_SHAPES_DIR_ENV_KEY,
  StoryWriter,
  loadStoryPack,
  resolveStoryPackDir,
  type StoryPack
} from "@debateai/story";
import { buildProviderPriceMap, createPostgresProviderGateway as composeProviderGateway, declareHatchetWalkingSkeletonTask, logBodyCostFallback, logServeDisclosure, WalkingSkeletonRunner } from "./index.js";
import { createCallScheduler, type CallSubject } from "./call-scheduler.js";
import { answerRecordReader } from "./orphan-charges.js";
import { applyPreviewGateCapacities, previewCallSubjects, previewGateNames, previewGateRemainingReaders, previewGateStateReader, structureRepairThroughLane, targetCallSubjects } from "./call-lane-gateway.js";
import { runReceiptRefusesStructureRepair, runStructureRepairChoice } from "./structure-repair-choice.js";
import { createPickupChecks } from "./pickup-checks.js";
import { createBackInLine } from "./back-in-line.js";
import { createLateWorkRoom } from "./late-work-room.js";
import { createRunInFlight } from "./run-in-flight.js";
import { createRunFinalWriterTerms, createRunnerSettingsCache, createRunSettingsVersions, finalWriterTermsResolver, loadRunnerVersionSettings, preloadRunnerSettings, readRunnerSiteContext, readRunSettingsVersionNow, createSwitchedOnSettingsReader, runCostEnvelopeGuardOf, runnerSettingsLine, runnerWebSearchSettings as composeWebSearchSettings, runnerSettingsOfVersion, runPreviewThinkingLevelsOf, runVersionMapper, staleReadyDayAdmission } from "./run-settings.js";
import {
  assertRunnerPrimaryProviderConfiguration,
  createRunnerProviderTopology
} from "./provider-topology.js";
import { reconcileRunnerStartupWork } from "./runner-startup-reconciliation.js";
import { startLapsedClaimResend, startStaleReadyResend } from "./runner-lapsed-resend.js";
import { postgresRunnerPreviewTeamGateStore, refusePreviewOutsiderWork } from "./runner-preview-team-gate.js";
import { announceRunnerReady } from "./runner-ready.js";
import { createRunnerAskedStop, withCountedSearches } from "./asked-stop.js";
import {
  countModelCalls,
  createModelCallCounter,
  createReleaseDrainReading,
  createRunnerRetirementSignal,
  createTaskExecutionCounter,
  honourStandingRetireRequest,
  postgresRunnerRetirementStore,
  RUNNER_RETIRED_PROCESS_EVENT,
  startRunnerRetirement
} from "./runner-retirement.js";

const environment = loadRunnerEnvironment();
/**
 * Addition D14-D16 (side-by-side spec §13): "is this the preview?" keys on the env's GATE part, present for every accepted
 * form (the sockets-only one too), never on a composed config: the line-up is each settings version's own
 * (`siteVersionSettings.previewConfig` below; run-settings.ts). Every gate-only helper takes this part.
 */
const previewGate = environment.PREVIEW_GATE_SETTINGS;
// V-9(c) / V-28: a hosted deployment spends money on paid vendor APIs, so it may
// not claim work until the per-run and daily cost envelopes are sealed. The seam
// is `readSealedCostEnvelopeStatus` in @debateai/register — task 11 publishes the
// rows behind it; until then hosted refuses here, before anything is opened.
// Local mode spends nothing this control could bound and is untouched.
assertHostedCostEnvelopesSealed(environment.DEPLOYMENT_MODE);
// V-19: this principal owns nothing in the user-DEK store it reads, so without
// the custody group every load below refuses. Configured before the first open
// so an unresolvable group is a boot failure, not a mid-run one.
configureCustodyGroup(environment.DEBATEAI_CUSTODY_GROUP);
// V-3 (fix wave A-C2): the runner reads the store the API writes, so it must
// hold the same ring for the length of a KEK changeover — its own copy of the
// current key and, while `KEK_PREVIOUS_PATH` is set, of the previous one.
// Absent, this is the single key it has always loaded. The runner only ever
// READS this store, so no write ever chooses between the two.
const kek = loadKekRing(environment.KEK_PATH, environment.KEK_PREVIOUS_PATH);
const pool = createPool(environment.DATABASE_URL, RUNNER_DATABASE_POOLS.runtime);
// Parallel AI calls (spec 2026-10-12 §3.6): claim renewals only, on their own two connections, so a burst of a
// debate's writes on the pool above never keeps a renewal waiting and never costs a debate its claim.
const keepAlivePool = createPool(environment.DATABASE_URL, RUNNER_DATABASE_POOLS.keepAlive);
// Team alarms as rows (0258): each team alarm line the runner writes is also kept as a row the Team page lists, by a background queue
// on the runner's login (the cross-account marker that may run core.record_team_alarm), installed before any work can raise one. It
// never slows or fails the work that raised the alarm: a full queue or a refused write drops the row and counts it in one journal
// line. The rows older than 90 days go once an hour.
const teamAlarmRows = createTeamAlarmRowWriter({ pool, source: "RUNNER" });
setTeamAlarmSink(teamAlarmRows.sink);
const teamAlarmRetirement = startTeamAlarmRetirement(pool);
/**
 * On a retirement, once the work has stopped and before the pools close: no more rows taken, and those still waiting written for two
 * seconds at most, so a retirement never waits on the database for them. A stop that leaves the exit to the worker keeps the writer to
 * the end, as it keeps the pools, so the alarms of tasks still finishing are kept too.
 */
let teamAlarmRowsClosed: Promise<void> | undefined;
const closeTeamAlarmRows = (): Promise<void> => teamAlarmRowsClosed ??= (async () => {
  teamAlarmRetirement.stop();
  setTeamAlarmSink(null);
  await teamAlarmRows.close(2_000);
})();
if (environment.CONTENT_ENCRYPTION_ENABLED === "true") {
  const users = new FileUserDekStore(environment.USER_DEK_STORE_PATH!, kek);
  configureContentEncryption(pool, new ContentCipher(
    new FileRunContentKeyStore(
      environment.USER_DEK_STORE_PATH!,
      users,
      async (ownerRef) => {
        const resolved = await pool.query<{ user_id: string }>(
          `SELECT user_id FROM identity."user"
           WHERE owner_ref=$1 AND state='active'`,
          [ownerRef]
        );
        const userId = resolved.rows[0]?.user_id;
        if (userId === undefined) throw new TypeError("OWNER_REF_UNRESOLVED");
        return userId;
      }
    )
  ));
}
/**
 * Codes and ids only: a story log line never carries story or debate text. The
 * detail goes FIRST, so no detail key can overwrite the line's kind or event.
 */
const storyLog = (event: string, detail: Record<string, unknown>): void => {
  console.warn(JSON.stringify({ ...detail, kind: "DEBATEAI_STORY", event }));
};
/**
 * The shape pack is loaded ONCE, here (spec §5.1). An invalid pack never stops
 * the runner: every story is then FAILED/STORY_PACK_INVALID, and this line says
 * exactly which rule failed. ANY error counts — a typed pack refusal, an
 * unresolvable directory, or a raw file-system or URL error — so the story can
 * never stop this runner from booting. The directory comes from the runner's
 * environment shape, never from the process environment directly (the source
 * audit's law).
 */
let storyPack: StoryPack | { readonly error: string };
try {
  storyPack = loadStoryPack(resolveStoryPackDir({
    env: { [STORY_SHAPES_DIR_ENV_KEY]: environment.DEBATEAI_STORY_SHAPES_DIR },
    moduleUrl: import.meta.url
  }));
} catch (error) {
  // The rule the pack broke (a typed refusal names it), or, for a raw failure,
  // the error's own code or class name — never a file's text.
  const rawCode = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  const cause = typeof rawCode === "string" && /^[A-Z][A-Z0-9_]{0,63}$/u.test(rawCode)
    ? rawCode
    : error instanceof Error ? error.name : "UNKNOWN";
  storyPack = Object.freeze({
    error: error instanceof TypedDomainError ? `${error.code}: ${error.message}` : `STORY_PACK_UNREADABLE: ${cause}`
  });
  storyLog("STORY_PACK_INVALID", { reason: storyPack.error });
}
/**
 * Parallel AI calls (spec 2026-10-12 §3.5; ruling R15) — the calls in flight, TWO counters, never one shared: the
 * counting gateway's (each call's attempt, for the run-wide attempt ceiling) and the money guard's (each call's
 * projected micros, for the run's envelope and the shared wall). One shared counter would count a paid call's attempt
 * twice against the ceiling (run-in-flight.ts).
 */
const gatewayInFlight = createRunInFlight();
// The money rule (owner, 31 Oct; W3-2, durable since W3-8): at the month wall a debate pauses until the person continues.
const monthPause = new MonthPause({ store: new PostgresDigModelRunnerRepository(pool) });
const moneyInFlight = createRunInFlight();
/**
 * R1 (final review): EVERY model call of this process in flight — the debate's, the story's, a structure repair, a
 * claim-time probe — from the ask until it settles (`countModelCalls`). The two counters above see only the calls
 * their check binds (the story's calls are under neither), so the backstop reads this one before this release ends.
 */
const modelCalls = createModelCallCounter();
// The calls on their way to an AI, each from just before its send until it is recorded, and the web searches: what a stop waits for. Not
// `modelCalls`, which also counts a call that only waits (for a slot, for a busy AI, for its repair).
const sentCalls = createModelCallCounter();
// Side-by-side spec §4 (D1): this process's running tasks (each whole task, the verdict story included) and its two
// retirement stops (claims, then new model calls), both off until this release retires or this process is asked to end.
const executions = createTaskExecutionCounter();
const retirementSignal = createRunnerRetirementSignal();
/** Whether the ready line went out: from then on the launcher hears how this process ends; before it, the process ends itself. */
let readyAnnounced = false;
/**
 * A stop someone asks for (asked-stop.ts): nothing more is sent, and this process ends once every call already sent is recorded. The launcher
 * ends it as soon as main returns; on a server without one, the connections still open would keep it up, so it ends itself a second later.
 */
const askedStop = createRunnerAskedStop({
  signal: retirementSignal, calls: sentCalls, executions,
  log: (line) => { console.warn(JSON.stringify(line)); },
  beforeEnd: () => closeTeamAlarmRows(),
  end: () => {
    if (!readyAnnounced) process.exit(0);
    setTimeout(() => process.exit(0), 1_000).unref();
  }
});
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { askedStop.ask(); });
/** Every recording gateway of this process, counted and held by the stop. Around the gateway itself: every wait above it is a call that is not on its way. */
const createPostgresProviderGateway = (...input: Parameters<typeof composeProviderGateway>) => countModelCalls(composeProviderGateway(...input), sentCalls, askedStop);
/** Every web search of this process, counted and held by the stop, whoever asks for one. */
const runnerWebSearchSettings = (...input: Parameters<typeof composeWebSearchSettings>) => withCountedSearches(composeWebSearchSettings(...input), askedStop);
/**
 * Side-by-side spec §13 (S14) — THE SITE READS, read once by `readRunnerSiteContext` (run-settings.ts), the one
 * function this boot, the preview practice and `check-version`'s runner half share: the declared provider targets with
 * the mode decision (V-9(c)), a hosted target's price (V-28) and, on the preview, the reviewed provider set (addition
 * D16), all taken on what the operator DECLARED, before any credential file is read; and, hosted only, the site's money
 * row and band, the billingPlans row (one PLANS_UNRESOLVED line when it is missing) and the money every version's guard
 * shares — one spend store, the money counter above and the B9 shared wall with the funding admission (never
 * billingPolicy, amendment A20). The release's site members, handed to the per-version loader below.
 */
const { site: runnerSite } = await readRunnerSiteContext({ pool, environment, moneyInFlight });
const { declaredProviderTargets, envelopeBand } = runnerSite;
const previewPorts = previewGate === undefined ? undefined : createPreviewBudgetRpcPorts(previewGate);
// A hosted site without the gates sends to its addresses itself: that fetch holds the same rule on whom text may go to as the gates' does.
const wireFetch = previewPorts !== undefined ? createPreviewGuardedFetch(previewPorts)
  : environment.DEPLOYMENT_MODE === "hosted" ? createRegisterOnlyFetch(fetch) : fetch;
// Every request to an AI or a search company leaves this process here, whoever makes it, and none does once it was asked to end.
const previewFetch = askedStop.heldFetch(wireFetch);
const hatchet = new Hatchet({
  token: environment.HATCHET_CLIENT_TOKEN, host_port: environment.HATCHET_HOST_PORT,
  api_url: environment.HATCHET_API_URL, tenant_id: environment.HATCHET_TENANT_ID,
  tls_config: { tls_strategy: environment.HATCHET_TLS_STRATEGY }
});
/**
 * Side-by-side spec §13 (runner points 1, 2, 7) — ONE PER-VERSION SETTINGS LOADER. Every read of this boot that belongs
 * to a settings version (the runner policy and its prompt fingerprints, the story's rows, the preview line-up, the
 * debate shape, the engine, the preview's roster, role and scorecard checks, the run ceiling against one call, the
 * debate's call lanes) is made by `loadRunnerVersionSettings` (run-settings.ts), for the version asked, and kept in one
 * cache for the life of this process. The release's site members are read here, once, and handed in. The boot loads
 * the site version and refuses with the loader's own typed code, as before; from S6 every debate then runs on its own
 * stamped version through the same cache (`settingsForVersion` in the runner's settings below).
 */
const runnerSettings = createRunnerSettingsCache({
  load: (version) => loadRunnerVersionSettings(pool, version, runnerSite),
  log: (line) => { console.warn(JSON.stringify(line)); }
});
const siteVersionSettings = await runnerSettings.requireSettings(environment.REGISTER_VERSION);
/**
 * Side-by-side spec §13 (S6): each claimed run's version, by run id, set by the runner right after the claim; every
 * money seam below charges a call to its own run's version's guard through it (RUN_SETTINGS_VERSION_UNKNOWN otherwise).
 */
const runSettingsVersions = createRunSettingsVersions();
const runCostEnvelopeGuard = runCostEnvelopeGuardOf(runnerSettings, runSettingsVersions);
/**
 * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): each piece's record notes the settings version of
 * the run its calls were charged to, read from this same map (a claim's version, or a lane's mapping: its own, or today's, Task 57o). A run
 * this process holds no version for notes none (NULL): local mode's background lanes, which map nothing.
 */
const pieceSettingsVersionOf = (runId: string): number | undefined => runSettingsVersions.versionOf(runId);
/**
 * The models each run's own settings version seats on its plan side, read through the same map and cache: a backup writer or checker
 * at a run's final steps (the report, a public report, the sweep's rewrite, a climb, a main-answer update, a contribution check) is
 * one of them (final-step-backups.ts). Off the preview no version has a line-up, so every configured member may stand in, as before.
 */
const runSeatedModels = runSeatedModelsOf(runnerSettings, runSettingsVersions, environment.REGISTER_VERSION);
/**
 * V4 start step, Task 53 (plan Review Focus 2): each claimed run's final-writer terms, by run id, set by the runner at the claim from
 * the run's own receipt, before any call: a v2 run's plan (Free or paid), a v1 run none. The preview call policy below reads it, so a
 * v2 run's four final writers ask the shared rule (Task 3), and a v1 run's R22's asks.
 */
const runFinalWriterTerms = createRunFinalWriterTerms();
// V-9(2): each vendor's credential file, read once under the custody contract: after the settings checks above, so a
// boot they refuse (the preview's scorecard conflict among them) never reads a credential.
const providerTargets = resolveProviderTargetCredentials(
  declaredProviderTargets, readCustodyAuthorizationHeader
);
/**
 * Parallel AI calls (spec 2026-10-12 §3.2-§3.4) — THE RUNNER'S CALL SCHEDULER. One for this process: every debate opens
 * a lane in it, and every model call waits there for a slot under the register's `callConcurrencyPolicy` row (absent:
 * one call at a time per debate, today's order). On the preview each gate's own slots are read once here, from its
 * `/remaining`, so the runner never sends a gate more calls at once than it holds: the rest wait their turn instead of
 * being refused. A gate that cannot be read gets one slot and one content-free line.
 */
const runnerCallScheduler = createCallScheduler({
  policy: effectiveCallConcurrency(await readCallConcurrencyPolicy(pool, environment.REGISTER_VERSION))
});
if (previewGate !== undefined) {
  await applyPreviewGateCapacities({ scheduler: runnerCallScheduler, gates: previewGateRemainingReaders(previewGate) });
}
// Whether each gate keeps a debate's answer it could not hand over, asked once here and never by a debate's call: a gate that
// does not say so (or cannot be read, or refuses the question) is never sent the keepUntaken member by this runner.
if (previewPorts !== undefined) await learnPreviewKeepsUntaken(previewPorts);
/**
 * Pre-flight PF-B2.3 (LG-B): each preview gate's read-only `/remaining`, by gate, for the call policy: a final writer's
 * call asks its gate once and gets the final-writer tier only when the gate serves it (a gate older than LG-B: STANDARD).
 */
const previewGateRemaining = previewGate === undefined ? {} : Object.freeze(Object.fromEntries(
  previewGateRemainingReaders(previewGate).map(({ gate, remaining }) => [gate, remaining] as const)));
/**
 * Task 4 review fix 1: ONE notice for every target's policy, so a final writer sent as STANDARD (its gate offers no
 * final-writer slots, or could not be read) is one warn line per gate and reason for this runner. Codes only.
 */
const previewFinalWriterTierUnread = (event: PreviewFinalWriterTierUnread): void => {
  console.warn(previewFinalWriterTierUnreadLine(event));
};
/** Spec §3.3 (owner ruling O4): ONE busy coordinator for every preview call of this runner, so one call probes a busy model. */
const previewBusy = createPreviewBusyCoordinator();
/**
 * V-28 (DL4-F2) — THE PER-RUN MONEY ENVELOPE, wired per target.
 *
 * HOSTED only, and the mode decided it once, in the site reads (`runnerSite.money` is null in local mode): local mode
 * is the relays and loopback model servers, which report no usage and cost no money, and V-28(3) leaves it untouched
 * with the attempt ceiling it has always had. In hosted mode `assertPricedProviderTargets` (the site reads) has already
 * refused any target with no declared price, so `providerTargetPrice` below cannot be null there — the refusal is kept
 * anyway, because a control that depends on another control having run is one edit away from being none.
 */
function targetGateway(target: (typeof providerTargets)[number]): ProviderGateway {
  // Owner answer F4 (2026-10-30): on the preview, a reviewed Anthropic row's calls are charged at the vendor's real
  // prices (cache writes and reads, the 100,000-token step), the same steps its gate settles at.
  const price = previewTargetChargePrice(previewGate !== undefined, target, providerTargetPrice(target));
  if (runnerSite.money !== null && price === null) {
    throw new TypeError(`PROVIDER_TARGET_PRICE_REQUIRED:${target.providerRef}`);
  }
  // R22 decision 28: Anthropic's free token count, near the 100K line. A count that fails is logged and the byte guard stands.
  const tokenCount = askedStop.heldCount(targetTokenCounter(target, previewFetch, storyLog), "INSIDE_A_CALL");
  const gateway = createPostgresProviderGateway(pool, {
    answerRecordOf: answerRecordReader(pool),
    fetchImplementation: previewFetch,
    endpoint: target.baseUrl,
    model: target.model,
    maker: target.maker,
    ...(tokenCount === undefined ? {} : { countInputTokens: tokenCount }),
    // Model scorecard §2.2/§2.10: the levels this target can set and its window.
    ...providerTargetGatewayControls(target),
    // Contract A §2: on the preview only, max_tokens never exceeds the target's reviewed row bound.
    ...previewTargetGatewayControls(previewGate, target),
    ...(target.authorizationHeader === undefined
      ? {} : { authorizationHeader: target.authorizationHeader }),
    // Spec §3.5: this process's calls in flight count toward each run's attempt ceiling.
    inFlight: gatewayInFlight,
    ...(runnerSite.money === null || price === null ? {} : {
      // The run is not known until a work item is claimed, so the seam is built
      // per call from the run the gateway was handed. Hosted requires the vendor
      // to report usage: a call that cannot be billed cannot be bounded.
      // Task M1: the gateway also names the call's phase, so an answer-writing
      // call is held to the answer's ceiling and every other call to the body's.
      // B9: and whether the call is walled (`providerCallSharedWall`).
      // Side-by-side spec §13 (S6): every call is charged to its OWN run's version's guard (`runCostEnvelopeGuard`).
      // W3-2 (the money rule): a walled call (BODY, not the first position's) pauses the debate at the month wall
      // (`monthPaused`); W3-8: the pause records the run's body room left as the planned work's estimate.
      buildCostEnvelopeSeam: (runId: string, phase: CostEnvelopePhase, sharedWall: SharedWallApplication, options?: Readonly<{ sitePaid?: boolean }>) => monthPaused(runCostEnvelopeGuard(runId).providerSeam({ runId, price, requireReportedUsage: true, phase, sharedWall, ...(options?.sitePaid === true ? { sitePaid: true } : {}) }), { runId, phase, sharedWall, pause: monthPause, plannedMicros: () => runCostEnvelopeGuard(runId).bodyMicrosLeft(runId) }),
      // Verdict story (spec §8): the story's calls spend its OWN envelope, its run's version's story ceiling. A
      // version that sealed no story ceiling refuses inside the guard (STORY_ENVELOPE_MISSING), the code the gateway
      // used to raise without a seam; the story writer refuses before that anyway (no story rows, no story).
      buildStoryCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).storySeam({ runId, price, requireReportedUsage: true }),
      // W3-2: a dig's path rewrite (the story lane's PATH_REWRITE: sites) spends its own seam, never walled.
      buildPathRewriteCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).pathRewriteSeam({ runId, price, requireReportedUsage: true }),
      // W5-1: "Write my report"'s calls (the INVESTIGATION_REPORT: sites, the root run) spend the report seam, never walled.
      buildInvestigationReportCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).investigationReportSeam({ runId, price, requireReportedUsage: true }),
      // R22 decisions 2 and 3: the climb's and the main-answer update's calls, each on its own never-walled seam, on the dig's run.
      buildPathClimbCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).pathClimbSeam({ runId, price, requireReportedUsage: true }),
      buildAnswerUpdateCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).answerUpdateSeam({ runId, price, requireReportedUsage: true }),
      // Decision 13: the AI check on a contribution and a report on a public debate, each on its own never-walled seam.
      buildContributionCheckCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).contributionCheckSeam({ runId, price, requireReportedUsage: true }),
      buildPublicReportCostEnvelopeSeam: (runId: string) => runCostEnvelopeGuard(runId).publicReportSeam({ runId, price, requireReportedUsage: true })
    })
  });
  // Spec §3.4: the policy marks the gate unhealthy on its FIRST unsent refusal, before the minute's resend wait.
  // Addition D16-D18 (SA5): each call runs at its OWN debate's thinking table, read per call by its run id through the
  // run → version map (`runPreviewThinkingLevelsOf`; a call of no debate: the site version's), so a debate keeps its
  // levels through re-claims and its story (O1). The site version's composed config gives only the gate part here (its
  // table is replaced by the resolver's); it exists whenever the gate part does: the loader refuses a preview version it
  // cannot compose.
  return previewGate === undefined ? gateway : withPreviewProviderCallPolicy(gateway, siteVersionSettings.previewConfig!, target, {
    busy: previewBusy,
    onGateUnsent: (gate) => { runnerCallScheduler.markGateUnhealthy(gate); },
    gateRemaining: previewGateRemaining,
    onFinalWriterTierUnread: previewFinalWriterTierUnread,
    thinkingLevelsOf: runPreviewThinkingLevelsOf(runnerSettings, runSettingsVersions, environment.REGISTER_VERSION),
    // V4 start step, Task 53: a v2 run's terms (its plan); a v1 run and a call of no run, none (R22's asks).
    finalWriterTermsOf: finalWriterTermsResolver(runFinalWriterTerms)
  });
}
// Preview only: ONE count of each gate for the whole process, and every check of every debate and of the work after it held to it.
const gateBook = previewGate === undefined ? null : createGateBook({ readGate: previewGateStateReader(previewGate) });
const checksSpareGates = previewGate === undefined || gateBook === null ? null
  : createChecksSpareGates({ subjects: previewCallSubjects(previewGate), book: gateBook, stays: (runId) => mayStillBeAsked(pool, runId) });
/** Whether this release is on its way out, as its last read said: the release in front then has the gates' last tries. */
const releaseDrains = createReleaseDrainReading();
/**
 * LG-A (spec 2026-10-15, L32; controller ruling 1, ruling R10): every target's gateway first, so the structure-repair
 * route can name the repair model's own (Haiku's, through its own gate); then every target's gateway is wrapped by
 * withStructureRepair. The route follows the preview provider config, whatever the deployment mode (the practice runs
 * hosted with it). Without that config (hosted production, local without the preview) the route is null and each
 * wrapped gateway is the gateway itself, byte for byte: today's follow-ups. The route's repair calls ask the debate's lane
 * for the repair model's slots the original call does not hold (`structureRepairThroughLane`): the owner's limits hold.
 */
const targetGateways = new Map(providerTargets.map((target) => [target.providerRef,
  checksSpareGates === null ? targetGateway(target) : checksSpareGates.gateway(target.providerRef, targetGateway(target))] as const));
// A run admitted with no structure repair (its receipt says so) never reaches the route, before any lane slot is asked.
const structureRepairRoute = previewGate === undefined ? null : runStructureRepairChoice(structureRepairThroughLane(
  previewStructureRepairRoute(providerTargets, (providerRef) => targetGateways.get(providerRef)), previewCallSubjects(previewGate)),
  runReceiptRefusesStructureRepair(pool));
// R1: every model call the runner and the story make goes through one of these members, so each is counted here, from
// the ask until it settles: the preview's one 60-second unbilled resend and a structure repair's call (the route's
// gateway is only ever called inside the call it repairs) included.
const providerTopology = createRunnerProviderTopology(providerTargets,
  (target) => countModelCalls(
    withStructureRepair(targetGateways.get(target.providerRef)!, structureRepairRoute), modelCalls));
const runRepository = new RunRepository(pool);
// V-20: taken on the DECLARED targets, because the three optional keys describe
// what the operator wrote, credential included — a credential resolved from a
// file was never in this environment to compare against.
assertRunnerPrimaryProviderConfiguration({
  primary: providerTopology.primary,
  firstTarget: declaredProviderTargets[0],
  declared: environment
});
/**
 * Late, not lost (0242): a first debate's story whose writers all failed on our side is kept as late, its material sealed under the
 * debate's key, instead of being stored FAILED (the story writer's own hold, below); the late-story sweep writes it again.
 */
const lateStories = lateStoryPortsOf(pool, storyLog);
/** 0242: whether a late try has room at the gates now (late-work-room.ts). Off the preview there are no gates: always. */
const lateWorkRoomFor: (providerRefs?: readonly string[]) => Promise<boolean> = previewGate === undefined ? async () => true
  : createLateWorkRoom({ subjects: previewCallSubjects(previewGate), remaining: previewGateRemaining });
/**
 * VERDICT STORY: one writer for this runner, on the runner's OWN pool (the
 * content lease is borrowed by pool identity). Its boot resolver covers every
 * configured provider, but the runner hands every run's story that run's own
 * claim-eligible providers, and that resolver REPLACES the boot one for the
 * run: a story role outside them is STORY_ROLE_UNAVAILABLE, never a fallback
 * to a provider the run's claim did not probe.
 */
const storyWriter = new StoryWriter({
  pool,
  pack: storyPack,
  // Side-by-side spec §13 (ruling R36): no boot policy. Every write carries its own debate's version's story policy
  // (WalkingSkeletonRunner's `settings.storyPolicy`, null included).
  hosted: environment.DEPLOYMENT_MODE === "hosted",
  resolveProvider: (roleRef) => {
    const member = [
      providerTopology.primary,
      ...(providerTopology.critique === undefined ? [] : [providerTopology.critique]),
      ...providerTopology.additionalMakers
    ].find((candidate) => candidate.providerRef === roleRef);
    return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef };
  },
  log: storyLog,
  // Charts in the verdict PDF (design 2026-10-28): one chart call after every accepted story.
  charts: true,
  // 0242: a FAILED story whose failure is ours is kept late rather than stored (late-work.ts).
  holdFailure: lateStoryHold(lateStories)
});
/**
 * Dig-model revision W3-7: THE PATH REWRITE, switched on. A settled dig writes no story; the path it was dug from is
 * rewritten in the story's place (apps/runner/src/path-rewrite-composition.ts, the same call as the preview practice's),
 * its calls charged on the never-walled PATH_REWRITE seam above. Undefined when no Haiku or no GLM target is configured.
 */
const writerTokenCount = (() => {
  const haiku = providerTargets.find((target) => target.model === PATH_REWRITE_WRITER_MODEL);
  return haiku === undefined ? undefined : askedStop.heldCount(targetTokenCounter(haiku, previewFetch, storyLog), "BY_ITSELF");
})();
/**
 * Whether a company that was missing at the Start of a one-company debate can be reached again (returning-companies.ts). The
 * preview's alone: only there does a settings version name a plan's line-up, and nobody outside it is ever asked. A look is a model
 * call through the gate too: counted among the calls, and none starts once this release stops claiming (it ends right after).
 */
const returningCompanies = previewGate === undefined ? undefined : composeReturningCompanies({
  pool, targets: providerTargets, previewGate, seatedModelsOf: runSeatedModels, scheduler: runnerCallScheduler, fetch: previewFetch,
  modelCalls, look: askedStop.look,
  mayAsk: () => !retirementSignal.claimsStopped()
});
/**
 * How the AIs of a returned company are asked, by every debate and every later step: one book, so no step piles calls on their gate. The
 * steps done after a debate or a dig ended (its rewrite, what follows it, its report) look for them too (final-step-backups.ts).
 */
const oneCompanyOtherCheckers = previewGate === undefined || returningCompanies === undefined ? undefined
  : withOneMoreTry(createOtherCompanyCheckers({ back: returningCompanies, subjects: previewCallSubjects(previewGate), readGate: previewGateStateReader(previewGate) }),
    { back: returningCompanies, stays: (runId) => mayStillBeAsked(pool, runId) });
const returnedForLater = returningCompanies === undefined || oneCompanyOtherCheckers === undefined ? {}
  : { returned: Object.freeze({ companies: returningCompanies, checkers: oneCompanyOtherCheckers }) };
// A person's private copy of a public debate (0256): PRIVATE_COPY_OFFERED, off by default, and then no copy is read anywhere.
const pathRewrite = composePathRewrite({ pool, targets: providerTargets, ...(writerTokenCount === undefined ? {} : { tokenCount: writerTokenCount }),
  members: [providerTopology.primary, ...(providerTopology.critique === undefined ? [] : [providerTopology.critique]), ...providerTopology.additionalMakers],
  settingsVersionOf: pieceSettingsVersionOf, seatedModelsOf: runSeatedModels, ...returnedForLater, log: storyLog, releaseKey: environment.RELEASE_KEY,
  privateCopyOffered: environment.PRIVATE_COPY_OFFERED === "true" });
/**
 * W5-1: "WRITE MY REPORT", switched on: the closing (apps/runner/src/investigation-close.ts) on the runner's own pool,
 * Haiku writing and GLM checking, each call admitted against its plan's reserve at its target's price (hosted; local mode
 * counts its free models at zero), and charged on the never-walled report seam above. Undefined without Haiku or GLM.
 */
const closingPrices = buildProviderPriceMap(providerTargets, environment.DEPLOYMENT_MODE);
// R22 decision 18: the reserves are the plans row's, on the server. A version with none refuses every closing's call, so that is
// said at start, never left a silent zero: one startup line, and on a hosted runner a team alarm.
const closingReservesRead = closingReservesOf(await readBillingPlans(pool, environment.REGISTER_VERSION));
if (closingReservesRead === null) {
  console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_STARTUP", event: "CLOSING_RESERVES_MISSING", registerVersion: environment.REGISTER_VERSION }));
  if (environment.DEPLOYMENT_MODE === "hosted") {
    teamAlarm("CLOSING_RESERVES_MISSING", { code: "BILLING_PLANS_RESERVE_MISSING", registerVersion: environment.REGISTER_VERSION });
  }
}
const closingReserves = closingReservesRead ?? { paid: 0, free: 0 };
/**
 * V4 start step, Task 57l (S6): only a claim fills the run → version map, so a background lane charging a run this process never claimed (after a
 * restart, or another process's claim) maps it first (`runVersionMapper`): "Write my report" (sweep and poke), the path-rewrite, tree and
 * public tree sweeps, a public report's carrier (Task 56h) and "Add to researched". Today's rule (owner, 8 Nov; Task 57o-fix): the version the
 * run owns now (after a Continue moved it, the one it was moved to); if this runner refuses that, the owners' switched-on version (0124's
 * pointer, which 0169 lets the runner read, at most once a second); if that is refused too, this release's own (REGISTER_VERSION); with one
 * DEBATEAI_RUNNER_RUN_SETTINGS_TODAY line. Hosted (the money seams) and on the preview (each call's thinking table) only; local mode reads no
 * map, and maps nothing, as before.
 */
const runVersionMap = runnerSite.money === null && previewGate === undefined ? undefined
  : runVersionMapper({ readVersion: (runId) => readRunSettingsVersionNow(pool, runId), requireSettings: (version) => runnerSettings.requireSettings(version),
    versions: runSettingsVersions, switchedOnVersion: createSwitchedOnSettingsReader({ pool, siteVersion: environment.REGISTER_VERSION }),
    siteVersion: environment.REGISTER_VERSION, log: (line) => { console.warn(JSON.stringify(line)); } });
const mapRunOf = runVersionMap === undefined ? {} : { mapRun: runVersionMap };
const investigationCloseComposed = composeInvestigationClose({ pool, targets: providerTargets, reserveMicros: closingReserves, ...(writerTokenCount === undefined ? {} : { tokenCount: writerTokenCount }),
  members: [providerTopology.primary, ...(providerTopology.critique === undefined ? [] : [providerTopology.critique]), ...providerTopology.additionalMakers],
  priceOf: (providerRef) => closingPrices.get(providerRef) ?? null,
  // R22 decision 7: a written report takes its investigation's page texts and passages with it. A FAILED one may be written
  // again; the sweep takes them once nothing runs either way.
  onReportSettled: (settled) => settled.outcome === "FAILED" ? undefined : wipeInvestigationPassages(pool, settled.rootRunId),
  settingsVersionOf: pieceSettingsVersionOf, seatedModelsOf: runSeatedModels, ...returnedForLater, roomFor: () => lateWorkRoomFor(), log: storyLog });
// Task 57l: the sweep's and the poke's closings map their root first.
const investigationClose = investigationCloseComposed === undefined ? undefined : Object.freeze({ ...investigationCloseComposed, ...mapRunOf });
/**
 * The claim-time probe of one target (both claim probes below). Spec 2026-10-11 busy model §2: on the
 * preview, a gate-proven unbilled refusal gets the one 60-second resend, as at ask time, and the claim
 * keeps the LAST observation (the runner records it). Off the preview: one probe, exactly as before.
 * `through`: one sending alone, through that fetch; whoever asks decides on the resend (pickup-checks.ts).
 */
function observeClaimTarget(target: (typeof providerTargets)[number], through?: typeof fetch) {
  // R1: a probe is a model call through the gate too (its 60-second resend included): counted until it settles.
  const leave = modelCalls.enter();
  const leaveSent = sentCalls.enter();
  const looking = observeClaimTimeTarget({
    preview: previewGate !== undefined && through === undefined,
    target,
    timeoutMs: previewGate === undefined ? environment.PROVIDER_PROBE_TIMEOUT_MS : PREVIEW_GLM_DEADLINE_MS,
    ...(previewGate === undefined ? {} : previewProbeControls(target)),
    // Neither the probe nor its resend leaves once this process was asked to end: one cut on its way counts against the company's gate.
    ...askedStop.holdingFetch({ fetchImplementation: through ?? previewFetch }, leaveSent),
    clock: () => new Date()
  }).finally(leave);
  return looking.finally(leaveSent);
}
// Preview only: a picked-up debate's checks read each gate's count before they leave, from the same book as every other check.
const pickupChecks = previewGate === undefined || gateBook === null ? null : createPickupChecks({
  subjects: previewCallSubjects(previewGate), book: gateBook, fetch: previewFetch, gates: personGatePortsOf(previewGate),
  mayTryLast: () => !releaseDrains.known(),
  observe: (providerRef, through) => observeClaimTarget(providerTargets.find((candidate) => candidate.providerRef === providerRef)!, through)
});
// Side-by-side spec §3: every work repository this process builds serves only this release's work items (claims,
// renewals, the start-up re-send, failure writes), and its failure writes land only under this worker's live claim.
const workFence = Object.freeze({ releaseKey: environment.RELEASE_KEY, workerId: environment.RUNNER_WORKER_ID });
/**
 * Side-by-side spec §13 runner point 3 (S8) — THE BOOT PRELOAD: "a bad version still fails loudly at start". After the
 * site version (whose refusal refuses the boot, above), every version this release may meet is loaded through the same
 * cache before anything is claimed: its open debates' versions and every version it has a PASS verdict for — never the
 * activation pointer, which is the API's alone. Another version this release cannot run prints its one loud
 * DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED line and the boot goes on (its debates are set aside at claim, S7). A database
 * failure refuses the boot (S8 ruling: at boot the database must work). Before the team gate and the worker: nothing is
 * claimed until it has run. Summed up after the ready line (DEBATEAI_RUNNER_SETTINGS).
 */
const runnerSettingsPreload = await preloadRunnerSettings({
  cache: runnerSettings, pool, work: new WorkItemRepository(pool, workFence),
  releaseKey: environment.RELEASE_KEY, siteVersion: environment.REGISTER_VERSION
});
// V4 start step, Tasks 53 and 56: the one chosen paths store on the runner's pool, read by a path debate and marking a ticked first
// debate DUE for the API's carry-on tick.
const startPaths = new PostgresStartPathsStore(pool);
const runner = new WalkingSkeletonRunner(pool, providerTopology.primary.provider, {
  workerId: environment.RUNNER_WORKER_ID, claimMs: environment.CLAIM_MS, claimMarginMs: environment.CLAIM_MARGIN_MS,
  // Side-by-side spec §3: the runner runs only this release's debates; another release's is NO_WORK.
  releaseKey: environment.RELEASE_KEY,
  // Side-by-side spec §4: a retiring release stops claiming and starts no new model call (RUNNER_RETIRING).
  retirement: retirementSignal,
  // Side-by-side spec §13 runner point 7: every debate member of the site version, written once (run-settings.ts).
  ...runnerSettingsOfVersion(siteVersionSettings),
  // Side-by-side spec §13 (S6): and every debate runs on its OWN stamped version, through the loader's cache, with
  // its run → version map (the money seams above read it).
  settingsForVersion: (version) => runnerSettings.settingsFor(version),
  runSettingsVersions,
  // V4 start step, Task 53: the run → final-writer terms map the call policy reads, set at each claim.
  runFinalWriterTerms,
  // V4 start step, Task 53: a path debate's stores on the runner's pool: the paths sealed at Start (0159), each path's root and the gap
  // round (0160), each path's step and points (0161).
  startPaths,
  pathResults: new PostgresPathResultsRepository(pool),
  pathProgress: new PostgresPathProgressRepository(pool),
  // V4 start step, Task 56: the same store marks a ticked first debate DUE at its story stage ("Let the AIs carry on to the report").
  carryOn: startPaths,
  providerRef: providerTopology.primary.providerRef, maker: providerTopology.primary.maker,
  ...(providerTopology.critique === undefined
    ? {} : { critique: providerTopology.critique }),
  additionalMakers: providerTopology.additionalMakers,
  maxRecompose: environment.MAX_RECOMPOSE,
  judgementNumberKind: environment.JUDGEMENT_NUMBER_KIND, judgementProducer: environment.JUDGEMENT_PRODUCER,
  propagationNumberKind: environment.PROPAGATION_NUMBER_KIND,
  propagationProducer: environment.PROPAGATION_PRODUCER,
  resolveTerminalActivations: createTerminalActivationEvaluator(pool),
  // T3C / F34 (ruling J20): DR-182 VROW-5's claim-time health re-probe. Without
  // this the runner's probe block is skipped entirely — a member pinned at ask
  // time that has since gone absent is trusted, the panel is never revised, and
  // no CLAIM_PANEL_REVISED disclosure is emitted. That is a SILENT degradation,
  // which the Scope law forbids.
  //
  // It is the SAME probe the API runs at ask time (moved to @debateai/providers
  // by J21 so there is exactly one implementation), and it is immediate: VROW-5
  // asks for one no-hold check at claim, so no freshness window is consulted.
  // A member with no configured target is ABSENT with the reason the runner
  // already understands, never a silent pass.
  claimTimeProbe: async (member) => {
    const target = providerTargets.find((candidate) => candidate.providerRef === member.provider_ref);
    if (target === undefined) {
      return { state: "ABSENT" as const, modelId: null, failureCode: "CLAIM_GATEWAY_UNRESOLVED" };
    }
    // OBSERVE only. The runner persists the claim-time verdict itself in both
    // arms (DR-182), so a persisting probe here would write the same re-probe
    // twice under two evidence refs — codex r1 B1.
    const observation = await observeClaimTarget(target);
    return {
      state: observation.state,
      modelId: observation.modelId,
      failureCode: observation.failureCode
    };
  },
  ...(pickupChecks === null ? {} : { pickupChecks }),
  ...(previewGate === undefined ? {} : { backInLine: createBackInLine({ gates: previewGateNames(previewGate).filter(gateMayBeAsked),
    readGate: previewGateStateReader(previewGate), line: new RunWaitRepository(pool) }) }),
  // Verdict story (spec §3): written after each settled debate; never inside it.
  story: storyWriter,
  // Dig-model revision W3-7: a dig's path rewrite in its story's place (above).
  ...(pathRewrite === undefined ? {} : { pathRewrite: pathRewrite.settings }),
  // W5-1: the closing, poked from the story stage when a member of a closing investigation settles.
  ...(investigationClose === undefined ? {} : { investigationClose }),
  // Engine money rule, Task M3 (spec §14.4.2): each target's price, so an
  // answer-writing call refused for money tries the cheaper claim-eligible
  // makers first. Hosted only (local mode's map is empty); never sealed.
  providerPrices: buildProviderPriceMap(providerTargets, environment.DEPLOYMENT_MODE),
  // LG-A (Task 14 carry): when the route is wired, root 0's room adds the structure-repair call to its first attempt
  // and its retry (the sum: refused-repair salvage B is root 0's own second POST after the repair call).
  structureRepairCeiling: previewStructureRepairCeiling(structureRepairRoute),
  // B9 (budget spec §2.9, §2.4): a call while arguing refused for money moves
  // to a cheaper claim-eligible maker — hosted, and only with the
  // costEnvelopePolicy row's three band members: the same `envelopeBand` that
  // builds the shared wall's site-day half. (The wall's person half is on
  // whenever hosted; without the band nothing moves.)
  bodyCostFallback: envelopeBand !== null,
  // Engine money rule, Task M3 (spec §14.4.5): the row goes to the runner's own
  // pool (the default store); a failure to write it is the runner's one
  // code-only DEBATEAI_SERVE_DISCLOSURE line, named here so the shipped wiring
  // says where it goes.
  serveDisclosure: { log: logServeDisclosure },
  // B9 (budget spec §2.9, §2.12): each moved call's owner record goes to the
  // runner's own pool (the default store, B8's RunCostSubstitutionRepository);
  // the moved call and a failed write are the runner's content-free
  // DEBATEAI_BODY_COST_FALLBACK lines, named here so the shipped wiring says
  // where they go.
  costSubstitutions: { log: logBodyCostFallback },
  claimTimeSynthesisRoleProbe: async (providerRef, stays) => {
    const target = providerTargets.find((candidate) => candidate.providerRef === providerRef);
    if (target === undefined) {
      return { state: "ABSENT" as const, modelId: null, failureCode: "CLAIM_GATEWAY_UNRESOLVED" };
    }
    if (pickupChecks !== null) return pickupChecks.one(providerRef, stays);
    // The same target probe validates the configured model identity. The runner
    // persists this observation separately from the selected debate panel.
    const observation = await observeClaimTarget(target);
    return { state: observation.state, modelId: observation.modelId, failureCode: observation.failureCode };
  },
  // Role rotation, Task 11: a sealed answer role stands in for an unavailable pinned member only when the debate's
  // estimate covers it. On the preview the rotated estimate prices only the panel's members; off the preview the
  // estimate prices the sealed roles as for any debate (no setting: always covered). Everywhere (Task 12) the runner
  // also requires the stand-in to be one of the debate's panel refs.
  // Run resilience (spec docs/superpowers/specs/2026-10-12-preview-run-resilience-design.md; ruling R-c): on the
  // preview only, each maker's own attempt allowance at re-claim, a busy member or an unavailable gate sitting out
  // the rest of the run, and the answer and story roles moving on from it (ROLE_UNAVAILABLE). Off the preview the
  // setting is absent and the runner is today's.
  ...(previewGate === undefined ? {} : { runResilience: previewRunResilience(previewGate)! }),
  // Parallel AI calls (spec 2026-10-12 §3.2, §3.6): every debate's calls through its lane of the one scheduler above,
  // each provider ref's model, vendor and (preview) gate, and the claim renewals on their own pool.
  callScheduler: runnerCallScheduler,
  // Perplexity plan W3-1: the web step after the map's answer check, where this server has a search gate (else every
  // path is SWITCHED_OFF, no call). Searches are charged to their run's own version's guard, hosted only, and pause at
  // the month wall as the AI calls do (W4-2, the same month pause).
  webSearch: runnerWebSearchSettings({ pool, previewGate, fetch: previewFetch,
    guardOf: runnerSite.money === null ? null : runCostEnvelopeGuard, pause: monthPause }),
  callSubjects: previewGate === undefined ? targetCallSubjects(providerTargets) : previewCallSubjects(previewGate),
  // Preview only: a one-company debate's checks by its own AIs never close the gate it stands on (own-company-checks.ts).
  ...(previewGate === undefined || gateBook === null ? {} : {
    checksSpareTheirGates: true as const,
    oneCompanyOwnChecks: createOwnCompanyChecks({ subjects: previewCallSubjects(previewGate), book: gateBook })
  }),
  // Preview only: the AIs of a company that can be reached again take over a one-company debate's checks still to come.
  ...(returningCompanies === undefined || oneCompanyOtherCheckers === undefined ? {} : { returningCompanies, oneCompanyOtherCheckers }),
  // The targets whose calls have the vendor's own count (Anthropic's wire): a path story's checker the 100K line kept from its draft asks
  // a backup checker among these before the draft is served not checked.
  countedProviderRefs: Object.freeze(providerTargets.filter(targetCountsTokens).map((target) => target.providerRef)),
  // Ruling R31 (preview only): a call to a busy model waits on the busy coordinator BEFORE it takes any slot.
  ...(previewGate === undefined ? {} : { callBeforeSlot: (subject: CallSubject) => previewBusy.admit(subject.model) }),
  renewals: new WorkItemRepository(keepAlivePool, workFence),
  ...(previewGate === undefined ? {} : {
    answerRoleFallbackCovered: ({ roleRef, panel }: Readonly<{ roleRef: string; panel: readonly Readonly<{ provider_ref: string; model_id: string }>[] }>) =>
      previewSealedRoleFallbackCovered(roleRef, panel)
  }),
  holdRecorder: {
    countCooldownHolds: (runId) => runRepository.countCooldownHolds(runId),
    record: (event) => runRepository.recordRunLifecycleEvent({
      runId: event.runId,
      kind: event.kind,
      value: {
        state: event.state,
        call_site_key: event.callSiteKey,
        parent_node_ref: event.parentNodeId,
        hold_ms: event.holdMs,
        hold_until: event.holdUntil,
        attempts_spent: event.attemptsSpent,
        transport_outcome: event.transportOutcome,
        planned_leg_count: event.plannedLegCount
      }
    }),
    wait: (cooldownMs) => new Promise((resolve) => setTimeout(resolve, cooldownMs))
  }
});
// Side-by-side spec §2: each release listens, and re-sends its own open work, under its own Hatchet task
// (`<base>-<release key>`). One shared name would let two live releases take each other's debates and flip each
// other's retries between two codes; the `legacy` key keeps the bare base name (today's single task).
const taskName = releaseTaskName(environment.HATCHET_WORKFLOW_NAME, environment.RELEASE_KEY);
const task = declareHatchetWalkingSkeletonTask({ client: hatchet, runner,
  ...(previewGate === undefined ? {} : { previewExecutionTimeout: "3600s" as const }),
  // Side-by-side spec §3: a failed task records FAILED only on this release's item, under this worker's own live claim.
  failures: new WorkItemRepository(pool, workFence),
  // Side-by-side spec §4: every task counted while it runs, the story included.
  executions,
  workflowName: taskName, engineRetries: environment.HATCHET_ENGINE_RETRIES });
// Step 1 (GAP-RUNNER): on the private preview, every open job no team member owns is recorded
// FAILED (RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY) BEFORE this worker exists, so neither the start-up
// re-dispatch below nor an older job-system dispatch can run it. Off the preview: no read. With
// PREVIEW_ASKS_OPEN_TO set the rule is the API's open one: only a job no account owns (a legacy
// asker's) is recorded FAILED, and no team is needed.
if (environment.PREVIEW_ASKS_OPEN !== undefined) {
  console.warn(JSON.stringify({ kind: "DEBATEAI_RUNNER_STARTUP", event: "PREVIEW_ASKS_OPEN", to: environment.PREVIEW_ASKS_OPEN }));
}
await refusePreviewOutsiderWork({
  previewConfigured: previewGate !== undefined,
  ...(environment.PREVIEW_ASKS_OPEN === undefined ? {} : { asksOpen: true as const }),
  teamUserIds: environment.PREVIEW_TEAM_USER_IDS,
  // Side-by-side spec §3: this release's jobs only (its live-outsider refusal and its 100 cap included).
  ...postgresRunnerPreviewTeamGateStore(pool, environment.RELEASE_KEY),
  log: (line) => console.warn(JSON.stringify(line))
});
// Connection budget: at most RUNNER_CAPACITY.concurrentRuns debates at once, each
// holding its share of the pool's connections; the rest wait in Hatchet's queue
// (packages/db/src/pool-budget.ts). Unset, Hatchet hands one worker 100.
// `handleKill: false`: on a signal the worker takes no further task and lets its own listener go, but it never ends the process:
// it knows its tasks only, not the calls of the work after a debate. This process ends through `askedStop`.
const worker = await hatchet.worker(environment.HATCHET_WORKER_NAME, { slots: RUNNER_CAPACITY.concurrentRuns, handleKill: false });
await worker.registerWorkflows([task]);
const retirementStore = releaseDrains.reading(postgresRunnerRetirementStore(pool, workFence));
// X2 (final review): one read of this release's facts BEFORE the worker starts. Under a standing retire request on a
// DRAINING release (a restart mid-drain) both stops are on before the first claim, so nothing is claimed or paid for
// before the backstop's first pass, and the start-up re-send is skipped (it would only hand back work to refuse).
const retireRequestStanding = await honourStandingRetireRequest({
  releaseKey: environment.RELEASE_KEY,
  store: retirementStore,
  signal: retirementSignal,
  log: (line) => console.warn(JSON.stringify(line))
});
const started = askedStop.untilEnded(worker.start());
await askedStop.untilEnded(worker.waitUntilReady(30_000));
const startupReconciliation = retireRequestStanding
  ? Object.freeze({ dispatched: 0 })
  : await reconcileRunnerStartupWork({
    work: new WorkItemRepository(pool, workFence),
    dispatcher: {
      dispatch: async ({ runId, workItemId }) => {
        await hatchet.runNoWait(taskName, { runId, workItemId }, {
          additionalMetadata: {
            v3RunId: runId,
            v3WorkItemId: workItemId,
            sourceOfRecord: "core.work_item",
            dispatchSource: "runner-startup-reconciliation"
          }
        });
      }
    },
    // NV-25: more open work than one start hands over is said in one content-free line; the start goes on.
    log: (line) => console.warn(JSON.stringify(line))
    // It failed after this process was asked to end: the calls on their way are still waited for, and no failure is reported.
  }).catch(async (error: unknown) => await askedStop.untilEnded(Promise.reject(error)) ?? Object.freeze({ dispatched: 0 }));
// Dig-model revision W3-7: a dig whose runner stopped mid-rewrite is rewritten again from the store (0135), at boot and
// every five minutes, its answered calls replayed free; none while this release retires (claims stopped, §4).
const pathRewriteSweep = pathRewrite === undefined || retireRequestStanding ? null
  : startPathRewriteSweep({ ...pathRewrite.sweep, ...mapRunOf, paused: () => retirementSignal.claimsStopped() });
// W5-1: an unreported closing ("Write my report" pressed) is written at boot and every minute, once its running digs and
// their rewrites have settled (owner F7 A); none while this release retires.
// R22 decisions 2 and 3: a climb or an answer update whose runner stopped goes on from the rows already there.
const treeSweep = pathRewrite === undefined || retireRequestStanding ? null
  : startTreeSweep({ ...pathRewrite.treeSweep, ...mapRunOf, paused: () => retirementSignal.claimsStopped() });
// Decision 13: a contribution to a public debate that stopped goes on, an allowed one climbs, and a report on a public debate is written. None while retiring.
const publicReports = composePublicReport({ pool, targets: providerTargets, reserveMicros: closingReserves, ...(writerTokenCount === undefined ? {} : { tokenCount: writerTokenCount }),
  members: [providerTopology.primary, ...(providerTopology.critique === undefined ? [] : [providerTopology.critique]), ...providerTopology.additionalMakers],
  priceOf: (providerRef) => closingPrices.get(providerRef) ?? null, log: storyLog, settingsVersionOf: pieceSettingsVersionOf, seatedModelsOf: runSeatedModels, ...returnedForLater,
  roomFor: () => lateWorkRoomFor(),
  // Task 56h: a report's carrier is charged to its own run's version's guard, as a claimed run is (S6); Task 57l: the one mapper above.
  ...(runVersionMap === undefined ? {} : { mapCarrier: runVersionMap }) });
const publicTreeSweep = pathRewrite === undefined || retireRequestStanding ? null
  : startPublicTreeSweep({ ...pathRewrite.publicTree, reports: publicReports, ...mapRunOf, paused: () => retirementSignal.claimsStopped() });
// A dig in which its person received nothing (no path with an answer, no text written) gives back what it took from their quota, at boot and
// every five minutes, about twenty minutes after its last AI call. None while this release retires.
const emptyDigSweep = pathRewrite === undefined || retireRequestStanding ? null
  : startEmptyDigSweep({ ...pathRewrite.emptyDigs, ...mapRunOf, paused: () => retirementSignal.claimsStopped() });
const investigationCloseSweep = investigationClose === undefined || retireRequestStanding ? null
  : startInvestigationCloseSweep({ ...investigationClose, paused: () => retirementSignal.claimsStopped() });
// 0242: a late story is written again at boot and every minute once its next try is due, from its sealed material, by the members its
// first write could ask (the material names them; any other configured member is never asked), under the first write's own lease (the
// debate and its memory-linked earlier debate), each try replaying what an earlier one was answered; once written, a closing waiting on
// it may start. None while this release retires.
const lateStoryMemory = new MemoryRepository(pool);
const lateStorySweep = retireRequestStanding ? null : startLateStorySweep({
  ...lateStories, writer: storyWriter, fenceOf: closingRandomBytes,
  members: [providerTopology.primary, ...(providerTopology.critique === undefined ? [] : [providerTopology.critique]), ...providerTopology.additionalMakers],
  stepLease: (runId: string) => (use) => lateStoryMemory.withDisclosureContentLease([runId], use),
  // Who pays (late-work.ts `lateSiteShareOf`): a later try's calls at a step the first write already paid for are the site's.
  settleSiteShare: (runId: string, base: string) => settleLateSiteShare(pool, runId, base),
  roomFor: (providerRefs: readonly string[]) => lateWorkRoomFor(providerRefs),
  trySubjectsOf: (runId: string, base: string) => readTrySubjects(pool, runId, base),
  replayBookOf: (runId: string, subjects: readonly string[]) => readReplayBook(pool, runId, subjects),
  ...mapRunOf,
  afterWritten: (runId: string) => pokeInvestigationClosing(investigationClose, runId),
  paused: () => retirementSignal.claimsStopped() });
// R22 decision 7: whole page texts and passages go when nothing runs on a debate; other pages 30 days after last activity.
const passageSweep = retireRequestStanding ? null : startPassageSweep(pool, { paused: () => retirementSignal.claimsStopped() });
// W4-4: "Add to researched": the pages people added are read every few seconds, and after a stop; its calls are charged on the climb's
// never-walled seam, its one search (a page whose text has gone) on the search's. No month pause here: this is not a debate.
const webResearchedSearch = runnerWebSearchSettings({ pool, previewGate, fetch: previewFetch, guardOf: runnerSite.money === null ? null : runCostEnvelopeGuard });
const webResearched = composeWebResearched({ pool, targets: providerTargets,
  members: [providerTopology.primary, ...(providerTopology.critique === undefined ? [] : [providerTopology.critique]), ...providerTopology.additionalMakers],
  search: webResearchedSearch.search, searchSeamOf: webResearchedSearch.searchSeamOf, settingsVersionOf: pieceSettingsVersionOf });
const webResearchedSweep = webResearched === undefined || retireRequestStanding ? null
  : startWebResearchedSweep({ ...webResearched, ...mapRunOf, paused: () => retirementSignal.claimsStopped() });
readyAnnounced = true;
announceRunnerReady({
  kind: "DEBATEAI_RUNNER_READY",
  worker: environment.HATCHET_WORKER_NAME,
  registerVersion: String(environment.REGISTER_VERSION),
  // Side-by-side spec §1: the ready line names the release this runner runs as.
  releaseKey: environment.RELEASE_KEY,
  startupDispatched: startupReconciliation.dispatched
});
// Side-by-side spec §13 runner point 3 (S8): what the boot preloaded, content-free, right after the unchanged ready line.
process.stdout.write(runnerSettingsLine(runnerSettingsPreload));
// Side-by-side spec §2 (plan B D4): every five minutes this release re-sends its own lapsed CLAIMED items (a copy that
// died mid-debate) under its own task name, not only at a fresh start; none while it retires (claims stopped, §4).
const lapsedResend = startLapsedClaimResend({
  work: new WorkItemRepository(pool, workFence),
  dispatch: async ({ runId, workItemId }) => {
    await hatchet.runNoWait(taskName, { runId, workItemId }, {
      additionalMetadata: {
        v3RunId: runId,
        v3WorkItemId: workItemId,
        sourceOfRecord: "core.work_item",
        dispatchSource: "runner-lapsed-resend"
      }
    });
  },
  paused: () => retirementSignal.claimsStopped(),
  // R2 (final review): never an item a task of this process still runs (it would come back here as a second copy).
  running: (workItemId) => executions.isWorkingOn(workItemId),
  log: (line) => console.warn(JSON.stringify(line))
});
// NV-25 (security audit run 3): a READY job Hatchet gave up after its 30-minute queue wait is handed over again by this
// release's runner, once the run's own daily guard has admitted it again and only into this worker's free places (the
// lapsed re-send above takes lapsed claims only). Not started on the private preview, whose start-up gate is the only
// team check the runner makes.
const staleReadyResend = previewGate === undefined
  ? startStaleReadyResend({
    work: new WorkItemRepository(pool, workFence),
    admit: staleReadyDayAdmission({ cache: runnerSettings, hosted: environment.DEPLOYMENT_MODE === "hosted" }),
    capacity: () => RUNNER_CAPACITY.concurrentRuns - executions.count(),
    dispatch: async ({ runId, workItemId }) => {
      await hatchet.runNoWait(taskName, { runId, workItemId }, {
        additionalMetadata: {
          v3RunId: runId,
          v3WorkItemId: workItemId,
          sourceOfRecord: "core.work_item",
          dispatchSource: "runner-stale-ready-resend"
        }
      });
    },
    paused: () => retirementSignal.claimsStopped(),
    running: (workItemId) => executions.isWorkingOn(workItemId),
    log: (line) => console.warn(JSON.stringify(line))
  })
  : undefined;
// Side-by-side spec §4: every 60 s this runner reads its release's facts in one snapshot; once it is DRAINING, its
// front pair stopped, none of its work is READY or CLAIMED and no task of it runs, it says DEBATEAI_RUNNER_RETIRED
// (stdout and the in-process event the preview launcher hears) BEFORE it stops the worker, so main ends as asked.
const retirement = startRunnerRetirement({
  releaseKey: environment.RELEASE_KEY,
  store: retirementStore,
  executions,
  // R1: the backstop never retires under a model call still in flight.
  calls: modelCalls,
  signal: retirementSignal,
  // R4 (final review): worker.stop() resolves once Hatchet has waited for every task, so both pools end then and no
  // database connection keeps a retired runner's process up: on the public server, which has no launcher, it exits by
  // itself, without process.exit. Never after `await started` below: Hatchet ends that listener BEFORE its running
  // tasks finish, and a planned stop (SIGTERM) leaves the exit to Hatchet itself once they have. allSettled: a pool
  // that fails to end never turns a clean retirement into RETIREMENT_STOP_FAILED. The Hatchet client's own connections
  // are the SDK's; a live-handle check needs Hatchet and Postgres running, so the unit test pins this wiring instead.
  stopWorker: async () => {
    lapsedResend.stop();
    staleReadyResend?.stop();
    pathRewriteSweep?.stop();
    treeSweep?.stop();
    publicTreeSweep?.stop();
    emptyDigSweep?.stop();
    investigationCloseSweep?.stop();
    lateStorySweep?.stop();
    passageSweep?.stop();
    webResearchedSweep?.stop();
    await worker.stop();
    await closeTeamAlarmRows();
    await Promise.allSettled([pool.end(), keepAlivePool.end()]);
  },
  log: (line) => console.warn(JSON.stringify(line)),
  announce: (line) => process.stdout.write(line),
  emit: (payload) => (process as NodeJS.EventEmitter).emit(RUNNER_RETIRED_PROCESS_EVENT, payload)
});
await started;
// This process ends (retired, or stopped by a signal, with no call left on its way): no further re-send pass, rewrite sweep or retirement read.
lapsedResend.stop();
pathRewriteSweep?.stop();
treeSweep?.stop();
publicTreeSweep?.stop();
emptyDigSweep?.stop();
investigationCloseSweep?.stop();
lateStorySweep?.stop();
passageSweep?.stop();
webResearchedSweep?.stop();
retirement.stop();
staleReadyResend?.stop();
