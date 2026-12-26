/**
 * Preview practice: the ask path, composed exactly as apps/api/src/main.ts composes it on the preview.
 *
 * Plain words: a practice debate starts the way a person's debate starts on the preview: the same health check of
 * each model (one probe per model, a busy model sits out), the same start-of-debate estimate against what each gate
 * says is left today, the same role rotation, the same admission and the same `submit` that creates the run, pins
 * the roles and queues the first job. The API's process (mail, sign-in, billing, Hatchet) is not booted; its preview
 * wiring is mirrored here, and tests/unit/preview-practice-wiring-drift.test.ts fails when the settings main.ts hands
 * PostgresAskApplication gain a key this file does not hand it (hosted-only keys excepted).
 *
 * Side-by-side spec §13: every per-version admission read (the preview's line-up and gate terms, the per-run money and
 * the story's reserve, the shape, length, engine and question-language rows, the picker, the run ceiling against one
 * call, the risk tier, the role rotation) is made by main.ts's ONE loader (apps/api/src/admission-settings.ts), over the
 * same site context, and kept in the same per-version cache beside the same activation-pointer reader.
 *
 * HOSTED mode (owner rulings 2026-10-13) adds main.ts's hosted ask wiring, in `composePracticeAskMoney` (before the
 * loader) and `composePracticeAskRoom` (after it) below: the sealed-envelope and support-scope boot refusals, the
 * site's day and band, the daily guard over both money rows (the loader's), and, with the band, THE ROOM (the site's
 * day at its close edge, the waiting line, the estimate from recent runs). The boot questions are asked of the register
 * exactly as the server's API asks them, billing included (assertBillingReady with the register's own billingPolicy),
 * so a version the hosted API would refuse to start on is refused here too.
 *
 * BILLING IS KEPT OFF in the practice's ask, whatever the register says (the server's own "hosted, billing off"
 * composition, H6 of deploy/preview-release/v1/README.md): no `billing` member (the server-decided plan tier, the
 * person's plan windows and the run's charge scope), and the room built with no person allowance, no entitlements and
 * no plans. Why: with billing on, a person's ask is held to the plan that person bought through NETOPIA's sandbox; the
 * practice's throwaway person has bought nothing (a real purchase needs NETOPIA, Quaderno and the server's key files,
 * which the practice must never touch), so it would run as an unpaid Free account and its walls would measure a
 * fabricated person, not the release. Billing's own flows (checkout, NETOPIA's notify message, invoices, mail) are
 * tested on the server with the sandbox cards (H7/H8). Everything the debate path spends is still held to the hosted
 * rules: the per-run ceiling, the story's own ceiling, the site's day, the priced targets.
 *
 * Differences from main.ts, all on purpose:
 *  - The gate ports (paid calls and the read-only "what is left" answer) are the forwarded sockets, watched by the
 *    practice's gate watcher, not the configuration's server paths.
 *  - The team is the practice's one throwaway person; the dispatcher is the practice's own (no Hatchet).
 *  - All pools are the throwaway database's (its superuser): a missing grant on the live roles would not show here.
 *  - Hosted: billing kept off (above); the room's money ledger and waiting line are the throwaway database's, so the
 *    site's day holds only this practice's spend; no waker is started (a practice ask that would WAIT is reported as
 *    not admitted, ASK_WAITING_IN_LINE); the staff settings are not exported, and with billing off no funding source is
 *    built, so an internal-funding selection is neither read nor refused (side-by-side spec §9, C17, as main.ts).
 *  - V4 start step (Task 91b): the step before Start signs with a per-process key and reads a question check that passes
 *    every line (the practice's fixed questions; POST /v1/asks's own check is not run by the practice either).
 */
import type { Pool } from "pg";
import { PostgresAskApplication, type Dispatcher, type RunCreationSettings } from "@debateai/api";
import { PostgresStartPathsStore, ProviderProbeRepository, RunWaitRepository } from "@debateai/db";
import { readDeploymentMakerCapability } from "@debateai/critique";
import { TypedDomainError } from "@debateai/kernel";
import {
  NO_PERSON_ALLOWANCE,
  PostgresModelSpendStore,
  askClarifyChargeWriterPresent,
  preStartChargeWriterPresent,
  recordAskClarifyCharge,
  recordLanguageCheckSpend,
  recordPreStartCharge,
  type CostEstimator,
  type TypicalCostEstimator
} from "@debateai/budget";
import {
  createPreviewGateStateRpcPort,
  createPreviewGuardedFetch,
  createPreviewRemainingRpcPort,
  PREVIEW_GLM_DEADLINE_MS,
  previewProbeControls,
  previewTargetChargePrice,
  providerTargetPrice,
  resolveProviderTargetCredentials,
  type PreviewBudgetPorts,
  type PreviewGateRemaining
} from "@debateai/providers";
import {
  assertHostedCostEnvelopesSealed,
  assertHostedSupportAdmissionSealed,
  readAdmissionPolicy,
  readBillingPlans,
  readBillingPolicy,
  readCostEnvelopePolicy,
  readCostEstimateStartPolicy,
  readPanelDiscoveryPolicy,
  ownerDayShareMicrosOf,
  type CostEnvelopePolicy,
  type CostEstimateStartPolicy,
  type DeploymentMode
} from "@debateai/register";
import { AskRoom, type ExpectedRoomEstimator } from "../../apps/api/src/ask-room.js";
import { PostgresAskAdmissionGate } from "../../apps/api/src/release-state.js";
import { createProviderDiscoveryResolver, parseDeclaredProviderTargets } from "../../apps/api/src/provider-discovery.js";
import {
  admissionSettingsOfVersion,
  admissionViewOf,
  buildAdmissionSiteContext,
  createAdmissionSettingsCache,
  decideAskRoomReadiness,
  loadAdmissionSettings,
  type AdmissionRunMembers,
  type AdmissionSiteContext
} from "../../apps/api/src/admission-settings.js";
import { createActiveSettingsVersionReader } from "../../apps/api/src/active-settings-version.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { questionLanguageRouteFor } from "../../apps/api/src/question-language/boot.js";
import type { QuestionLanguageChoiceNeeded, QuestionLanguageLock } from "../../apps/api/src/question-language/decider.js";
import { newQuestionLanguageReferenceKey } from "../../apps/api/src/question-language/reference.js";
import type { AskQuestionCheck } from "../../apps/api/src/question-check/ask-gate.js";
import { createCheckCharges } from "../../apps/api/src/check-charge.js";
import { createStartCharges } from "../../apps/api/src/start-step/charge.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { createStartStep, startStepRouteOf } from "../../apps/api/src/start-step/step.js";
import { createStartTransport } from "../../apps/api/src/start-step/transport.js";
import { createWaitingAis } from "../../apps/api/src/waiting-for-ais.js";
import { practicePinsRequireRotation, practiceRotationCountsWithPins, type PracticeWriterPins } from "./practice-pins.js";
import type { PracticeSettings, PracticeSockets } from "./practice-settings.js";

/** One gate's read-only "what is left today". */
export type PracticeRemainingRead = (signal?: AbortSignal) => Promise<PreviewGateRemaining>;
/** Each forwarded gate's read: DeepInfra's and Anthropic's always, NanoGPT's and OpenAI's when the run forwards them. */
export type PracticeRemainingPorts = Readonly<{ deepinfra: PracticeRemainingRead; anthropic: PracticeRemainingRead;
  nanogpt?: PracticeRemainingRead; openai?: PracticeRemainingRead }>;

/**
 * The read-only "what is left today" answer of each gate, over the forwarded sockets (the gate part's scope): one read
 * for every model gate `sockets` holds.
 */
export function practiceRemainingPorts(settings: PracticeSettings, sockets: PracticeSockets): PracticeRemainingPorts {
  const scope = settings.runner.PREVIEW_GATE_SETTINGS.scope_id;
  const read = (socket: string): PracticeRemainingRead => {
    const port = createPreviewRemainingRpcPort({ budget_socket: socket, scope_id: scope });
    return (signal?: AbortSignal): Promise<PreviewGateRemaining> => port.remaining(signal);
  };
  return Object.freeze({
    deepinfra: read(sockets.deepinfra),
    anthropic: read(sockets.anthropic),
    ...(sockets.nanogpt === undefined ? {} : { nanogpt: read(sockets.nanogpt) }),
    ...(sockets.openai === undefined ? {} : { openai: read(sockets.openai) })
  });
}

/** Each forwarded gate's read-only count and state, for the debates that wait for AIs. */
export function practiceGateStatePorts(settings: PracticeSettings, sockets: PracticeSockets) {
  const scope = settings.runner.PREVIEW_GATE_SETTINGS.scope_id;
  const port = (socket: string) => createPreviewGateStateRpcPort({ budget_socket: socket, scope_id: scope });
  return Object.freeze({
    deepinfra: port(sockets.deepinfra),
    anthropic: port(sockets.anthropic),
    ...(sockets.nanogpt === undefined ? {} : { nanogpt: port(sockets.nanogpt) }),
    ...(sockets.openai === undefined ? {} : { openai: port(sockets.openai) })
  });
}

/**
 * V4 start step, Task 91f: the web-search gate's read-only "what is left today", over its forwarded socket (the same scope), for a
 * debate that searches (practice.ts checks it is open before anything paid is sent, as the other two).
 */
export function practiceSearchRemainingPort(settings: PracticeSettings, socket: string) {
  const search = createPreviewRemainingRpcPort({ budget_socket: socket, scope_id: settings.runner.PREVIEW_GATE_SETTINGS.scope_id });
  return (signal?: AbortSignal): Promise<PreviewGateRemaining> => search.remaining(signal);
}

/**
 * HOSTED only (null in local mode, where main.ts builds none of it): apps/api/src/main.ts's site money stages, in its
 * order and with its statements, BEFORE the admission loader: the sealed-envelope and support-scope boot refusals,
 * "site-cost-envelope-policy" (the site's day and band), then "ask-room"'s boot questions with the register's own
 * billingPolicy (refuses exactly as the hosted API's boot does). The per-version money (the run's ceiling, the story's
 * reserve, the daily guard and the room's estimator) is the loader's; the room is built after it
 * (`composePracticeAskRoom`), with billing kept off (see the file's head).
 */
export async function composePracticeAskMoney(input: Readonly<{
  pool: Pool;
  registerVersion: number;
  deploymentMode: DeploymentMode;
}>) {
  const { pool } = input;
  const environment = Object.freeze({ DEPLOYMENT_MODE: input.deploymentMode, REGISTER_VERSION: input.registerVersion });
  if (environment.DEPLOYMENT_MODE !== "hosted") return null;
  assertHostedCostEnvelopesSealed(environment.DEPLOYMENT_MODE);
  const admissionPolicy = await readAdmissionPolicy(pool, environment.REGISTER_VERSION);
  assertHostedSupportAdmissionSealed(environment.DEPLOYMENT_MODE, admissionPolicy);
  const siteCostEnvelopePolicy: CostEnvelopePolicy = await readCostEnvelopePolicy(pool, environment.REGISTER_VERSION);
  // main.ts's "ask-room" stage: the readiness question with the register's OWN billingPolicy (refuses exactly as the
  // hosted API's boot does). Its answer (the plans when billing is on) is kept for the report and, as main.ts's
  // `billingEnabled`, for the loader's picker and run-ceiling stages: the practice's room is built with billing off.
  // Side-by-side spec §13 (S14, ruling R57): main.ts's one decision (admission-settings.ts), check-version's too.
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
  }
  // main.ts's "cost-estimate-start-policy" stage (fresh-site estimate, owner rulings 2026-10-22): the sealed starting
  // figures, a SITE row read from the site version (null without the row: today's estimate); every version's estimator
  // starts from it through the site context.
  const costEstimateStartPolicy: CostEstimateStartPolicy | null = await readCostEstimateStartPolicy(pool, environment.REGISTER_VERSION);
  // Billing on needs the band (B4a refuses it otherwise), so no answer means billing off.
  const registerBillingPlans = readiness?.billingPlans ?? null;
  const band = readiness?.band ?? null;
  return Object.freeze({
    siteCostEnvelopePolicy, costEstimateStartPolicy, band,
    /** The room's readiness answer, as main.ts's (null when no room is built): the site context's billing switch. */
    readiness,
    /** What the register says (the practice runs billing off either way). */
    billingInRegister: registerBillingPlans === null ? "off" as const : "on" as const
  });
}

/**
 * main.ts's "ask-room-composition" (hosted, with the band), after the admission loader: THE ROOM over the site
 * version's estimator and each version's own (`estimatorFor`), with billing kept off (no person allowance, no
 * entitlements, no plans, no funding).
 */
export function composePracticeAskRoom(input: Readonly<{
  pool: Pool;
  /** The room's own decision pool (main.ts: API_DATABASE_POOLS.roomDecision), distinct from `pool`; hosted only. */
  roomDecisionPool?: Pool;
  /** Side-by-side spec §1, §3: the practice's one release key is read from here, as its runner reads it. */
  settings: Readonly<{ runner: Pick<PracticeSettings["runner"], "RELEASE_KEY"> }>;
  money: NonNullable<Awaited<ReturnType<typeof composePracticeAskMoney>>>;
  estimator: CostEstimator | null;
  estimatorFor: (registerVersion: number) => Promise<CostEstimator>;
  /** As main.ts: the typical shares' estimator of a version (undefined: the site version's); left out, none. */
  typicalEstimatorFor?: (registerVersion: number | undefined) => Promise<TypicalCostEstimator | null>;
  /** As main.ts: the expected figure's estimator of a version (undefined: the site version's); left out, none. */
  expectedEstimatorFor?: (registerVersion: number | undefined) => Promise<ExpectedRoomEstimator | null>;
  /** Side-by-side spec §13 (C14, Task S13), as main.ts: the gate reads the activation pointer, NULL = this version. */
  siteVersion: number;
}>): AskRoom | undefined {
  const { pool, settings, money } = input;
  const band = money.band;
  if (band === null) return undefined;
  const spend = new PostgresModelSpendStore(pool);
  const billingPlans = null;
  const entitlements = null;
  // Side-by-side spec §9 (C17), as main.ts: no funding read and no funding refusal at boot. main.ts builds the funding
  // source only with billing on; billing is kept off here, so there is none (the room gets no `funding`).
  const personAllowance = NO_PERSON_ALLOWANCE;
  const estimator = input.estimator;
  if (estimator === null) throw new TypeError("ASK_ROOM_ESTIMATOR_REQUIRED");
  if (input.roomDecisionPool === undefined) throw new TypeError("PRACTICE_ROOM_POOL_REQUIRED");
  const room = new AskRoom({
    lockPool: input.roomDecisionPool,
    spend,
    line: new RunWaitRepository(pool),
    estimator,
    estimatorFor: input.estimatorFor,
    ...(input.typicalEstimatorFor === undefined ? {} : { typicalEstimatorFor: input.typicalEstimatorFor }),
    ...(input.expectedEstimatorFor === undefined ? {} : { expectedEstimatorFor: input.expectedEstimatorFor }),
    personAllowance,
    entitlements,
    billingPlans,
    dailyCeilingMicros: money.siteCostEnvelopePolicy.dailyCeilingMicros,
    closeBasisPoints: band.closeBasisPoints,
    waitingLinePerPerson: band.waitingLinePerPerson,
    // NV-43, as main.ts: billing is off here, so every owner is measured against their share of the practice's day.
    ownerDayShareMicros: ownerDayShareMicrosOf(money.siteCostEnvelopePolicy),
    // Side-by-side C8, as main.ts: the site's cap of debates and the release re-check, in the decision's lock. The
    // practice's throwaway database records no release and its runner lives in this process, so it is the only
    // release there is: read as not hosted ("no row, not hosted" is current), under the key its runs are stamped with
    // and its runner claims under (settings.runner.RELEASE_KEY, practice-settings.ts practiceReleaseKey).
    // Side-by-side spec §13 (C14, Task S13), as main.ts: a waiting debate's START reads the pointer on its own transaction.
    gate: new PostgresAskAdmissionGate({ releaseKey: settings.runner.RELEASE_KEY, hosted: false, siteVersion: input.siteVersion })
  });
  return room;
}

export async function composePracticeAsk(input: Readonly<{
  pool: Pool;
  /** Pools that must be distinct objects (the API's content-provision and the two admission pools). */
  provisionPool: Pool;
  serverAdmissionPool: Pool;
  legacyAdmissionPool: Pool;
  settings: PracticeSettings;
  sockets: PracticeSockets;
  /** The two gate ports (forwarded and watched). */
  budgetPorts: PreviewBudgetPorts;
  dispatcher: Dispatcher;
  teamUserIds: readonly string[];
  /** What main.ts hands when PREVIEW_ASKS_OPEN_TO is set: any signed-in account may ask. Absent: the team rule. */
  asksOpen?: true;
  /** Hosted only: the room's own decision pool (distinct from the others). Absent in local mode, where no room exists. */
  roomDecisionPool?: Pool;
  log?: (line: string) => void;
  /** Question language (P2d's report): each lock or offer the decider makes. Never wired to a logger. */
  onQuestionLanguage?: (outcome: QuestionLanguageLock | QuestionLanguageChoiceNeeded) => void;
  /** Pinned final writers (R1d, `--answer-writer-model`, `--storyteller-model`): steer the rotation's counts, never the pin table. */
  pins?: PracticeWriterPins;
}>) {
  const { pool, settings } = input;
  const environment = settings.runner;
  // Addition D14-D16 / ruling R25, as main.ts: "is this the preview?" keys on the gate part; each settings version's
  // line-up is the admission loader's, composed over it.
  const previewGate = environment.PREVIEW_GATE_SETTINGS;
  const deploymentMakers = await readDeploymentMakerCapability(pool, environment.REGISTER_VERSION);
  const discoveryPolicy = await readPanelDiscoveryPolicy(pool, environment.REGISTER_VERSION);
  const probes = new ProviderProbeRepository(pool);
  // As main.ts (S14, ruling R57): the one decision over the declared targets (provider-discovery.ts).
  const declaredProviderTargets = parseDeclaredProviderTargets({
    targetsJson: environment.PROVIDER_DISCOVERY_TARGETS_JSON, configuredProviders: deploymentMakers.configuredProviders,
    mode: environment.DEPLOYMENT_MODE, nodeEnv: environment.NODE_ENV
  });
  const previewFetch = createPreviewGuardedFetch(input.budgetPorts);
  const providerDiscoveryTargets = resolveProviderTargetCredentials(declaredProviderTargets, () => {
    throw new TypeError("PRACTICE_TARGET_DECLARES_A_CREDENTIAL");
  });
  const resolveProviderPanel = createProviderDiscoveryResolver({
    configuredProviders: deploymentMakers.configuredProviders,
    targets: providerDiscoveryTargets,
    probes,
    probeFreshnessMs: discoveryPolicy.probeFreshnessMs,
    probeTimeoutMs: PREVIEW_GLM_DEADLINE_MS,
    probeControlsFor: previewProbeControls, fetchImplementation: previewFetch, previewRound: true
  });
  // Hosted only: main.ts's site money stages, before the loader (null in local mode, which builds none of them).
  const money = await composePracticeAskMoney({ pool, registerVersion: environment.REGISTER_VERSION, deploymentMode: environment.DEPLOYMENT_MODE });
  /**
   * Side-by-side spec §13, as main.ts: THE SITE CONTEXT of the one per-version admission loader. Differences, on purpose:
   * the gates' "what is left" answer comes over the forwarded sockets; the question-language route is the practice's
   * guarded fetch when it has the Anthropic gate (ruling L-ROUTE), else no fast check, and its reference key is per
   * process (one process, no blind-index key). The same in hosted mode: the hosted preview still has its preview
   * configuration, so main.ts takes this preview route there too (never its hosted route, L-ROUTE).
   */
  const admissionSite: AdmissionSiteContext = buildAdmissionSiteContext({
    pool,
    environment,
    declaredProviderTargets,
    siteCostEnvelopePolicy: money === null ? null : money.siteCostEnvelopePolicy,
    // As main.ts: the site's costEstimateStartPolicy row (hosted; null without it), every estimator's start.
    costEstimateStartPolicy: money === null ? null : money.costEstimateStartPolicy,
    // As main.ts: the room's readiness answer (present exactly when the room is built; its plans say billing is on).
    askRoomReadiness: money === null ? null : money.readiness,
    questionLanguage: Object.freeze({
      routeFor: async () => questionLanguageRouteFor({
        previewConfigured: true,
        previewFetch,
        // The forwarded Anthropic gate socket, when the practice has a port on it (the seam main.ts reads from the config).
        anthropicSocket: input.budgetPorts.anthropic === undefined ? undefined : input.sockets.anthropic,
        hosted: () => { throw new TypeError("PRACTICE_QUESTION_LANGUAGE_HOSTED_ROUTE"); }
      }),
      referenceKey: newQuestionLanguageReferenceKey(),
      ...(input.onQuestionLanguage === undefined ? {} : { onDecided: input.onQuestionLanguage })
    }),
    // The one seam: the read-only answer comes over the forwarded sockets, not the configuration's server paths.
    previewRemaining: practiceRemainingPorts(settings, input.sockets),
    log: (line: string) => input.log?.(line)
  });
  // As main.ts: the site version, loaded by the one loader (its refusals refuse the practice with the same codes).
  const siteAdmission = await loadAdmissionSettings(pool, environment.REGISTER_VERSION, admissionSite);
  const admissionCache = createAdmissionSettingsCache({
    load: (version) => loadAdmissionSettings(pool, version, admissionSite),
    seed: siteAdmission
  });
  // As main.ts: the activation pointer's one reader, read once (a database that cannot answer it refuses the practice).
  const activeSettings = createActiveSettingsVersionReader({
    pool, siteVersion: environment.REGISTER_VERSION, ...(input.log === undefined ? {} : { log: (line) => input.log?.(JSON.stringify(line)) })
  });
  await activeSettings.current();
  const askRoom = money === null ? undefined : composePracticeAskRoom({
    pool, settings, money, estimator: siteAdmission.estimator, siteVersion: environment.REGISTER_VERSION,
    estimatorFor: async (version) => (await admissionCache.admissionSettingsFor(version)).estimator!,
    typicalEstimatorFor: async (version) => (version === undefined ? siteAdmission : await admissionCache.admissionSettingsFor(version))
      .typicalEstimator ?? null,
    expectedEstimatorFor: async (version) => (version === undefined ? siteAdmission : await admissionCache.admissionSettingsFor(version))
      .expectedEstimator ?? null,
    ...(input.roomDecisionPool === undefined ? {} : { roomDecisionPool: input.roomDecisionPool })
  });
  // Pinned final writers (R1d): they work through the rotation; refused with the rotation off, before any AI is asked.
  if (input.pins !== undefined) practicePinsRequireRotation(input.pins, siteAdmission.roleRotation !== null);
  /**
   * Pinned final writers (R1d, INTERFACE §15.2, counts mechanism): the counts the rotation reads give the pinned model
   * share 0 in its role and every other preview model share 1, so the rotation's own rule picks it when it is on the
   * panel; the checkers still come from another maker. Without a pin: main.ts's own members, unchanged. Applied to every
   * version's members (the defaults and S10's per-ask read alike).
   */
  const practiceMembersOf = (members: AdmissionRunMembers): AdmissionRunMembers => {
    const pins = input.pins;
    const rotation = members.roleRotation;
    const premium = members.previewProviderTestConfig?.premium_model_ids ?? [];
    return pins === undefined || rotation === undefined ? members : Object.freeze({
      ...members,
      roleRotation: { readCounts: async () => practiceRotationCountsWithPins(await rotation.readCounts(), pins, premium) }
    });
  };
  const runSettings: RunCreationSettings = {
    // Side-by-side spec §13, as main.ts: the site version's members by the one mapping (the defaults).
    ...practiceMembersOf(admissionSettingsOfVersion(siteAdmission)),
    previewTeamUserIds: [...input.teamUserIds],
    ...(input.asksOpen === true ? { previewAsksOpen: true as const } : {}),
    strangerSampleRate: settings.strangerSampleRate,
    // Side-by-side spec §1, §3, as main.ts: every practice run is stamped, with the one key its runner claims under
    // (practice-runner-composition.ts reads the same settings.runner.RELEASE_KEY); a run stamped with another key would
    // be NO_WORK for that runner.
    releaseKey: settings.runner.RELEASE_KEY,
    batteryVersion: settings.batteryVersion,
    settlementWatchHandle: settings.settlementWatchHandle,
    // Hosted, as main.ts: the room when it is composed (the band); else the mapping's daily guard; neither locally. No `billing`.
    ...(askRoom === undefined ? {} : { room: askRoom, waitingLine: askRoom }),
    // As main.ts: a debate waits for AIs in that line; the gates' own counts are read over the forwarded sockets, no AI asked.
    ...(askRoom === undefined || previewGate === undefined ? {} : { waitingAis: createWaitingAis({
      addresses: declaredProviderTargets, gates: practiceGateStatePorts(settings, input.sockets),
      readLatest: (providerRefs) => probes.readLatest(providerRefs), readAbsentSince: (providerRef) => new RunWaitRepository(pool).absentSince(providerRef)
    }) }),
    resolveDiscoveredPanel: resolveProviderPanel,
    // Side-by-side spec §13, as main.ts: the active version and each version's members (S10 reads them per ask).
    admissionSettings: {
      activeSettingsVersion: () => activeSettings.current(),
      admissionSettingsFor: async (version: number) =>
        practiceMembersOf(admissionSettingsOfVersion(await admissionCache.admissionSettingsFor(version)))
    },
    // V4 start step, Task 36, as main.ts: the chosen paths store and the purpose lines the START_PATHS setup step records.
    startPaths: new PostgresStartPathsStore(pool),
    purposeLines: postgresPurposeLines(pool)
  } as RunCreationSettings;
  const application = new PostgresAskApplication(pool, input.dispatcher, runSettings, undefined, input.provisionPool,
    Object.freeze({ server: input.serverAdmissionPool, legacy: input.legacyAdmissionPool }));
  /**
   * V4 start step, Task 91b, as main.ts (Task 31): THE STEP BEFORE START and the key it signs with, for `--start-step`
   * (practice-start-step.ts). The route is the preview's only with a gate part AND 0158's writer (the throwaway database's own); each
   * call goes through the practice's guarded fetch, so the gates settle it, and is the person's charge through 0158's writer at the
   * price the runner charges the same target at. Differences, on purpose: the key is per process (`newStartStepKey`: one process, no
   * blind-index key); the question check passes every line (`PRACTICE_QUESTION_CHECK`); the step's content-free lines go to the log;
   * and no call is told of a Start (`making`), for the practice's debate is nobody's month.
   */
  // As main.ts: the calls of the question's checks are the person's charge. Here only the language check asks an AI.
  const checkCharges = !await askClarifyChargeWriterPresent(pool) ? undefined : createCheckCharges({
    record: (entry) => recordAskClarifyCharge(pool, entry),
    clock: () => new Date(),
    report: (line) => input.log?.(JSON.stringify(line))
  });
  const preStartWriter = await preStartChargeWriterPresent(pool);
  const startStepKey = newStartStepKey();
  const startStepRoute = startStepRouteOf({ previewGate, writerPresent: preStartWriter });
  const startStep = createStartStep({
    route: startStepRoute,
    key: startStepKey,
    settingsFor: (version) => admissionCache.admissionSettingsFor(version),
    questionCheck: PRACTICE_QUESTION_CHECK,
    transport: startStepRoute === "PREVIEW"
      ? createStartTransport({ fetch: previewFetch, targets: declaredProviderTargets }) : null,
    ...(checkCharges === undefined ? {} : { checkCharges }),
    charges: createStartCharges({
      record: (entry) => recordPreStartCharge(pool, entry),
      recordSite: (entry) => recordLanguageCheckSpend(pool, entry),
      priceOf: (providerRef) => {
        const target = declaredProviderTargets.find((declared) => declared.providerRef === providerRef);
        return target === undefined ? null : previewTargetChargePrice(previewGate !== undefined, target, providerTargetPrice(target));
      },
      clock: () => new Date(),
      report: (line) => input.log?.(JSON.stringify(line))
    }),
    report: (line) => input.log?.(JSON.stringify(line))
  });
  return Object.freeze({ application, rotationOn: siteAdmission.roleRotation !== null, declaredProviderTargets,
    configuredProviders: deploymentMakers.configuredProviders,
    hosted: money === null ? null : Object.freeze({ room: askRoom !== undefined, billingInRegister: money.billingInRegister,
      billingInPractice: "off" as const }),
    // V4 start step, Task 91b: the step, its key, and the site version's view the hand-over reads (its switch and engine row).
    startStep, startStepKey, startView: admissionViewOf(siteAdmission) });
}

/**
 * V4 start step, Task 91b: the question check the step before Start reads at Next, in the practice. The practice asks only its own
 * fixed questions and never runs POST /v1/asks's check (it hands the ask to `submit` itself). On the site that check is one more call on
 * the person's quota, which the month's lines here do not hold.
 */
export const PRACTICE_QUESTION_CHECK: AskQuestionCheck = Object.freeze({ check: async () => Object.freeze({ outcome: "PASS" as const }) });
