// The preview debate harness: the REAL WalkingSkeletonRunner composed as apps/runner/src/main.ts composes it on the
// preview, over the two preview gates' unix-socket doubles (tests/support/preview-gate-stubs.ts), on a migrated embedded
// PostgreSQL the caller owns. Factored out of tests/integration/preview-busy-model-run.test.ts (spec
// docs/superpowers/specs/2026-10-11-preview-busy-model-design.md; run resilience 2026-10-12) so the parallel-calls
// proof (tests/integration/parallel-calls-debate.test.ts, spec docs/superpowers/specs/2026-10-12-parallel-calls-design.md)
// drives the SAME composition.
//
// What main.ts composes and this harness mirrors: the six reviewed targets, the topology's first target as primary;
// each gateway = withPreviewProviderCallPolicy(createPostgresProviderGateway(… over createPreviewGuardedFetch …), …,
// { busy }) with ONE busy coordinator shared by every gateway of the runner (spec §3.3, owner ruling O4); the attempt
// counter on every gateway (spec §3.5); and the runner's call scheduler, built from the register's
// `callConcurrencyPolicy` row (absent: one call at a time per debate) with each gate's own slots read once from its
// `/remaining` at boot (applyPreviewGateCapacities). Only the 60-second waits and the cooldown holds are injected.
import { randomUUID } from "node:crypto";
import { createInitialBatteryRows, WorkItemRepository } from "@debateai/battery";
import { NO_STRUCTURE_REPAIR_RECEIPT_MEMBER } from "@debateai/budget";
import {
  PostgresPathProgressRepository, PostgresPathResultsRepository, PostgresStartPathsStore, RunRepository, insertRunRoleRotation,
  type DiscoveredPanelMember, type PathProgressStore, type PathResultsStore, type Pool
} from "@debateai/db";
import {
  assertPreviewProviderTargets,
  assertPreviewRoleTargets,
  createPreviewBudgetRpcPort,
  createPreviewBusyCoordinator,
  createPreviewGuardedFetch,
  createPreviewRemainingRpcPort,
  observeClaimTimeTarget,
  observeProviderTarget,
  parsePreviewProviderTestConfig,
  parseProviderDiscoveryTargets,
  PREVIEW_GLM_DEADLINE_MS,
  previewModelRow,
  previewProbeControls,
  previewStructureRepairCeiling,
  previewStructureRepairRoute,
  previewRunnerPolicy,
  previewRunResilience,
  previewSealedRoleFallbackCovered,
  previewTargetChargePrice,
  previewTargetGatewayControls,
  previewTargetJsonRow,
  providerTargetGatewayControls,
  providerTargetPrice,
  PREVIEW_PROVIDER_REF_MODELS,
  PREVIEW_REVIEWED_PROVIDER_REFS,
  withPreviewProviderCallPolicy,
  withStructureRepair,
  type PreviewGateRemaining,
  readPromptFrame,
  type PreviewProviderTestConfig,
  type ProviderCallRequest,
  type ProviderDiscoveryTarget,
  type ProviderGateway
} from "@debateai/providers";
import {
  CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY,
  buildStoryRegisterRows,
  computeStructuralCeilingBasis,
  effectiveCallConcurrency,
  readStoryPolicy,
  type CallConcurrencyPolicy,
  type DebateShapeCeilingInput,
  type DebateShapeV2Input,
  type EngineSettings,
  type LengthGuidance
} from "@debateai/register";
import type { DebateShapeSettings } from "@debateai/contract";
import {
  buildProviderPriceMap, createPostgresProviderGateway, WalkingSkeletonRunner, type ProviderPriceMap, type WalkingSkeletonSettings
} from "@debateai/runner";
import {
  pickRotatedRoles,
  ROLE_ROTATION_RULE,
  roleRotationSeed,
  rotationPinFields,
  type RotatedRoles,
  type RotationPick
} from "@debateai/scorecard";
import { ServeRepository } from "@debateai/serve";
import {
  StoryRepository,
  StoryWriter,
  loadStoryPack,
  resolveStoryPackDir
} from "@debateai/story";
import { DEVELOPMENT_ORGAN_COST_BOUNDS, DEVELOPMENT_RUN_DEATH_POLICY, DEVELOPMENT_SYNTHESIS_CALL_BOUNDS } from "../../apps/runner/src/dev-deployment-register.js";
import { createRunnerProviderTopology } from "../../apps/runner/src/provider-topology.js";
import { createCallScheduler, type CallPriority, type CallScheduler, type DebateCallLane } from "../../apps/runner/src/call-scheduler.js";
import { applyPreviewGateCapacities, previewCallSubjects, structureRepairThroughLane } from "../../apps/runner/src/call-lane-gateway.js";
import { runReceiptRefusesStructureRepair, runStructureRepairChoice } from "../../apps/runner/src/structure-repair-choice.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import type { DebateShapeRunnerSettings } from "../../apps/runner/src/debate-shape-boot.js";
import type { EngineRunnerSettings } from "../../apps/runner/src/engine-boot.js";
import type { RunnerRetirementSignal } from "../../apps/runner/src/runner-retirement.js";
import type { WebStepRunnerSettings } from "../../apps/runner/src/web-step.js";
import { composePathRewrite } from "../../apps/runner/src/path-rewrite-composition.js";
import {
  createRunFinalWriterTerms,
  finalWriterTermsResolver,
  runCostEnvelopeGuardOf,
  runnerSettingsOfVersion,
  runPreviewThinkingLevelsOf,
  type RunnerSettingsCache,
  type RunnerSiteContext,
  type RunSettingsVersions
} from "../../apps/runner/src/run-settings.js";
import type { OtherCompanyCheckers } from "../../apps/runner/src/other-company-checkers.js";
import type { ChecksSpareGates } from "../../apps/runner/src/checks-spare-gates.js";
import type { BackInLine } from "../../apps/runner/src/back-in-line.js";
import { createOwnCompanyChecks, type OwnCompanyChecks } from "../../apps/runner/src/own-company-checks.js";
import type { ReturningCompanies } from "../../apps/runner/src/returning-companies.js";
import {
  startPreviewGateStubs,
  type GateDebateScripts,
  type GateOverride,
  type GateProvider,
  type GateRequest,
  type StubUsage
} from "./preview-gate-stubs.js";
import { clearPendingRunId, fixedRunIdTaken, nextRandomUUIDIs } from "./fixed-run-id.js";
import { NEW_GRADING_RUNNER, newGradingReceipt } from "./newGradingSettings.js";
import { runnerPoolOrSuperuser, shareContentCipher } from "./rls-logins.js";
import type { TestDatabase } from "./testDatabase.js";

export const GLM = "zai-org/GLM-5.3-Flash";
export const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
export const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
export const QWEN = "Qwen/Qwen3.8-Flash";
export const HAIKU = "claude-haiku-5-5";
/** Owner ruling 5 / R4: the one wait before the one resend of a gate-proven unbilled refusal. */
export const UNBILLED_RESEND_MS = 60_000;

/**
 * A path debate's shape as the door admits it on one company (`oneCompany`; otherwise the shape as given): the same sizes with no
 * grader and no close-call extra, what `resolveDebateShapeV2` gives for one company. The receipt is then minted by the door's own
 * call (`computeStructuralCeilingBasis` with `oneCompany`), which adds the `one_company` member last.
 */
export function oneCompanyShape(oneCompany: boolean, shapeV2: DebateShapeV2Input | undefined): DebateShapeV2Input | undefined {
  return !oneCompany || shapeV2 === undefined ? shapeV2 : Object.freeze({ ...shapeV2, graders: 0, closeCallExtraGraders: 0 });
}
/** The frozen panel the ask admitted with GLM busy (spec §3): the four makers that answered, in register order. */
export const PANEL_REFS = Object.freeze([
  "preview:deepseek-v4-1-flash-1017", "preview:mimo-v2-6-pro", "preview:qwen-3-8-flash", "preview:claude-haiku-5-5"
]);
export const PREVIEW = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, DEEPSEEK, MIMO, QWEN, HAIKU],
  requested_thinking_level: "high", budget_socket: "/run/debateai-v3-preview/provider-budget.sock",
  anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget.sock", scope_id: "preview-busy-model-run"
}))! as PreviewProviderTestConfig;
/** The register's configured provider for a reviewed ref (its row's maker and adapter kind). */
export const configured = (providerRef: string) => {
  const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
  return { providerRef, maker: row.maker, adapterKind: row.adapterKind };
};
/** All SIX reviewed targets, GLM's two refs included: GLM is configured, only the run's panel leaves it out. */
export const TARGETS = parseProviderDiscoveryTargets(
  JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow)), PREVIEW_REVIEWED_PROVIDER_REFS.map(configured)
);
/** The sealed organ bounds, seen through the preview's runner policy exactly as main.ts reads them. */
export const POLICY = previewRunnerPolicy({
  bounds: DEVELOPMENT_ORGAN_COST_BOUNDS.organs,
  synthesisRolePolicy: {
    synthesizerBound: DEVELOPMENT_SYNTHESIS_CALL_BOUNDS.synthesizerBound,
    evaluatorBound: DEVELOPMENT_SYNTHESIS_CALL_BOUNDS.evaluatorBound
  }
}, PREVIEW);
/** Register v11's sealed answer roles: GLM writes, DeepSeek checks (deploy/preview-auth-dev/v1/publish-register-v2.ts). */
export const SEALED_WRITER_REF = "preview:fixture-a";
export const SEALED_CHECKER_REF = "preview:deepseek-v4-1-flash-1017";
/** The v11 story rows: the storyteller follows the sealed writer, the story checker the sealed checker. */
export const STORY_POLICY = readStoryPolicy(buildStoryRegisterRows({
  synthesizerRoleRef: SEALED_WRITER_REF, evaluatorRoleRef: SEALED_CHECKER_REF,
  sourceRef: "test-layer:preview-busy-model", hosted: false
}), 11)!;
/** The sealed envelope-formula terms the ask path sizes a run with (as tests/integration/preview-busy-model-ask.test.ts). */
export const CEILING_TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 2,
  finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
/** Run b53b9a9e's panel (spec 2026-10-12 "Incident"): all five makers, in register order, GLM by its writer ref. */
export const FIVE_MAKER_REFS = Object.freeze([SEALED_WRITER_REF, ...PANEL_REFS]);
export const rotationPick = (providerRef: string): RotationPick => Object.freeze({
  providerRef, modelId: PREVIEW_PROVIDER_REF_MODELS[providerRef]!, maker: configured(providerRef).maker
});
/**
 * The incident's rotation pin, written by hand (spec 2026-10-12 "Incident"): GLM writes and tells the story, DeepSeek
 * checks the answer, Haiku checks the story. The runner seats the debaters in `eligibleModelIds` order, opener first
 * (apps/runner/src/run-seats.ts pinnedPositionOrder), so GLM is the last root (root index 4, key JUDGE:root:4), as in
 * the incident.
 */
export const INCIDENT_PIN: RotatedRoles = Object.freeze({
  rule: ROLE_ROTATION_RULE,
  answerWriter: rotationPick(SEALED_WRITER_REF), answerChecker: rotationPick(SEALED_CHECKER_REF),
  storyteller: rotationPick(SEALED_WRITER_REF), storyChecker: rotationPick("preview:claude-haiku-5-5"),
  opener: rotationPick(SEALED_CHECKER_REF),
  eligibleModelIds: Object.freeze([DEEPSEEK, MIMO, QWEN, HAIKU, GLM])
});
/**
 * Spec 2026-10-12 fixes (a)-(d): the runner's one new preview setting, which gate serves a ref and which model it is
 * (so a busy model sits out on all of its refs, and a halted gate takes every member behind it). The same helper
 * apps/runner/src/main.ts composes it with on the preview (`previewRunResilience`).
 */
export const RUN_RESILIENCE = previewRunResilience(PREVIEW)!;
export const PACK = loadStoryPack(resolveStoryPackDir({ env: {}, moduleUrl: import.meta.url }));
const batteryRows = createInitialBatteryRows({ settlementWatchHandle: "settlement-watch:preview-busy-model-run" });

/**
 * The owner's start values for the `callConcurrencyPolicy` row (spec 2026-10-12 parallel calls §3.1; global
 * constraints): 12 calls at once per debate, 3 per model per debate, and per model across the runner 50 by default,
 * 150 on DeepInfra, 50 on Anthropic.
 */
export const OWNER_CALL_CONCURRENCY: CallConcurrencyPolicy = Object.freeze({
  perDebate: 12, perModelPerDebate: 3, perModelPerRunner: Object.freeze({ default: 50, deepinfra: 150, anthropic: 50 })
});

/** The claim probe of one target: main.ts's (one 60-second resend after an unbilled refusal) or the pre-fix single probe. */
export type ClaimComposition = "resend" | "single";

export type PreviewGates = Awaited<ReturnType<ReturnType<typeof previewDebateHarness>["startGates"]>>;
/** One lane call as the runner's scheduler saw it (ruling R33), in the order it happened. */
export type LaneEvent = Readonly<
  | { kind: "STARTED"; priority: CallPriority; model: string }
  | { kind: "FAILED"; priority: CallPriority; model: string; error: unknown }
>;

/**
 * Debate shape (plan Task 15, ruling T12-R0): a HOSTED runner's money, on this preview composition — the run's money
 * seam built per call (`buildCostEnvelopeSeam`, as main.ts builds it from its CostEnvelopeGuard), the story's own seam,
 * and the price of every target (`providerPrices`, as main.ts's `buildProviderPriceMap` in hosted mode).
 */
export type PreviewRunnerMoney = Readonly<{
  /** The seam builder of one target's gateway (main.ts builds it with that target's own price). */
  buildCostEnvelopeSeam: (providerRef: string) => NonNullable<Parameters<typeof createPostgresProviderGateway>[1]["buildCostEnvelopeSeam"]>;
  buildStoryCostEnvelopeSeam?: (providerRef: string) => NonNullable<Parameters<typeof createPostgresProviderGateway>[1]["buildStoryCostEnvelopeSeam"]>;
  /** The seam of a settled dig's own later steps (its path rewrite, the climb, the main answer's update), one for the three; absent, those steps are refused. */
  buildDigStepsCostEnvelopeSeam?: () => NonNullable<Parameters<typeof createPostgresProviderGateway>[1]["buildPathRewriteCostEnvelopeSeam"]>;
  providerPrices: ProviderPriceMap;
  /** LG-A (Task 14 carry): the runner's `structureRepairCeiling`, as main.ts passes it when the route is wired; absent: none. */
  structureRepairCeiling?: Readonly<{ providerRef: string; requestBytes: number; completionTokenCeiling: number }>;
}>;

export type ComposedPreviewRunner = ReturnType<ReturnType<typeof previewDebateHarness>["previewRunner"]>;
export type AdmittedRun = Awaited<ReturnType<ReturnType<typeof previewDebateHarness>["admittedRun"]>>;

/**
 * The harness over the caller's migrated database pool (read when called, so a `beforeAll` may start it) and the
 * caller's list of stub closers (closed by the caller's `afterEach`).
 */
/** Decision 12: what another release's sealed wording sent: other bytes, under another contract hash. */
export const OLDER_RELEASE_HASH = "older-release-sealed-contracts";
export const olderReleaseWording = (request: ProviderCallRequest): ProviderCallRequest => {
  const messages = request.packet.messages.map((message, index) => index === 0
    ? { ...message, content: `Older wording of this instruction.\n${message.content}` } : message);
  return { ...request, contractHash: OLDER_RELEASE_HASH, packet: Object.assign({}, request.packet, { messages }) };
};

/** The same, beside another notebook: the box `notebook` of the older request is not today's, so an end game's older answer cannot stand. */
export const olderReleaseNotebook = (request: ProviderCallRequest): ProviderCallRequest => {
  const older = olderReleaseWording(request);
  const notebook = readPromptFrame(request.packet).fields.find((field) => field.name === "notebook")?.content;
  if (notebook === undefined) return older;
  // In a message the box stands as a JSON string.
  const [now, then] = [notebook, notebook.replace("{", "{ ")].map((text) => JSON.stringify(text)) as [string, string];
  const messages = older.packet.messages.map((message) => ({ ...message, content: message.content.replace(now, () => then) }));
  if (readPromptFrame({ messages }).fields.find((field) => field.name === "notebook")?.content === notebook) throw new Error("the older request must hold another notebook");
  return { ...older, packet: Object.assign({}, older.packet, { messages }) };
};

export function previewDebateHarness(input: Readonly<{
  pool: () => Pool;
  stubClosers: (() => Promise<void>)[];
  /**
   * Upload check Task 7 (R21): the database `pool` belongs to. With it, the runner, its gateways and its story writer
   * run on the production runner login in login mode (tests/support/rls-logins.ts, runnerPoolOrSuperuser), with the
   * content cipher `pool` carries; admission, seeding and the read-backs stay on `pool`. Without it (a per-variant
   * copy of the database), everything runs on `pool`, as before.
   */
  database?: () => TestDatabase;
}>) {
  const pool = input.pool;
  let runnerLogin: Promise<Pool> | undefined;
  /** The runner's pool: one per harness, made on the first runner (so a `beforeAll` may start the database first). */
  async function runnerPool(): Promise<Pool> {
    if (input.database === undefined) return pool();
    runnerLogin ??= runnerPoolOrSuperuser(input.database(), pool());
    const own = await runnerLogin;
    // A cipher `pool` was given after the first runner still reaches the runner's login.
    return own === pool() ? own : shareContentCipher(pool(), own);
  }

  /**
   * Both preview gates over real unix sockets, speaking the gate's RPC protocol (startPreviewGateStubs). Without
   * `debate` scripts a GLM request is answered as a billed vendor 500 (and fails the test by the record). `delayMs`
   * holds each /complete request that long before it is answered, so calls can overlap.
   */
  async function startGates(
    probeScripts: Readonly<Record<string, readonly ("OK" | "UNBILLED")[]>>, debate?: GateDebateScripts,
    override?: (request: GateRequest, chat: string) => GateOverride | null,
    delayMs?: (request: GateRequest) => number,
    /** Side-by-side spec §13 (Task S19): the tokens each answered request reports (default 100 in, 50 out). */
    usage?: (request: GateRequest, chat: string) => StubUsage | null,
    /** What each gate says it serves (the stubs' default: the five reviewed models by their gate). */
    enabledModels?: Parameters<typeof startPreviewGateStubs>[0]["enabledModels"]
  ) {
    const stubs = await startPreviewGateStubs({
      storyDefaultShape: PACK.defaultShape, probeScripts,
      ...(enabledModels === undefined ? {} : { enabledModels }),
      ...(debate === undefined ? { refuseModels: [GLM] } : { debate }),
      ...(override === undefined ? {} : { override }),
      ...(delayMs === undefined ? {} : { delayMs }),
      ...(usage === undefined ? {} : { usage })
    });
    input.stubClosers.push(stubs.close);
    // The /remaining reads arrive on the same socket as /complete, as on the preview (createPreviewRemainingRpcPort).
    const deepinfra = createPreviewBudgetRpcPort(PREVIEW, stubs.sockets.deepinfra);
    const anthropic = createPreviewBudgetRpcPort(PREVIEW, stubs.sockets.anthropic);
    return {
      requests: stubs.requests, arrivals: stubs.arrivals, remainingReads: stubs.remainingReads, halt: stubs.halt,
      cooling: stubs.cooling, concurrency: stubs.concurrency, sockets: stubs.sockets,
      deepinfraPort: deepinfra, guardedFetch: createPreviewGuardedFetch({ deepinfra, anthropic })
    };
  }

  /** Test-layer serving vocabulary (story-end-to-end.test.ts's), with one provider family per maker of the six refs. */
  function fixtureSettings(): Omit<WalkingSkeletonSettings, "providerRef" | "maker" | "synthesisRolePolicy"> {
    const families = new Map<string, string[]>();
    for (const target of TARGETS) families.set(target.maker, [...(families.get(target.maker) ?? []), target.providerRef]);
    return {
      workerId: "runner:preview-busy-model", claimMarginMs: 60_000,
      // The new grading's seal (a debate's own option may hand another below).
      engine: NEW_GRADING_RUNNER,
      // assertClaimCoversCall: two holds of (cooldown + the preview's 600 s deadline), one more deadline, the margin.
      claimMs: 2 * (DEVELOPMENT_RUN_DEATH_POLICY.cooldown_ms + PREVIEW_GLM_DEADLINE_MS) + PREVIEW_GLM_DEADLINE_MS + 60_000,
      judgeBound: POLICY.bounds.JUDGE,
      judgeContractHash: "contract:judge:busy-model", composerContractHash: "contract:composer:busy-model",
      conformanceContractHash: "contract:conformance:busy-model", propagationContractHash: "contract:propagation:busy-model",
      serveContractHash: "contract:serve:busy-model", maxRecompose: 1, factBundleVersion: 1,
      judgementNumberKind: "base-probability", judgementProducer: "judgement:busy-model",
      propagationNumberKind: "propagated-probability", propagationProducer: "propagation:busy-model",
      compositionRow: {
        rowKey: CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY, registerVersion: 1, sourceRef: "test-layer:S04",
        value: { kind: "CLAIM_TYPE_COMPOSITION_MAP", entries: { unknown: {
          branch: "EVIDENCE_AWARE", clarityDecayPerAmbiguity: 0.1, terms: [{ metric: "steelman_fidelity", coefficient: 1 }],
          caps: [], uncertaintyLadder: [{ atMost: 1, label: "TEST_LAYER" }]
        } } }
      },
      servePolicy: {
        compositionBudgets: {
          low: { tier: "low", bound: 10_000, registerRowKey: "compositionBundleBudget.low", registerVersion: 1, sourceRef: "test-layer:DR-078" },
          medium: { tier: "medium", bound: 20_000, registerRowKey: "compositionBundleBudget.medium", registerVersion: 1, sourceRef: "test-layer:DR-078" },
          high: { tier: "high", bound: 30_000, registerRowKey: "compositionBundleBudget.high", registerVersion: 1, sourceRef: "test-layer:DR-078" }
        },
        candidateConfidenceBand: "TEST_TOP_BAND",
        bandCeiling: { rowKey: "wayOfKnowingCeiling", registerVersion: 1, sourceRef: "test-layer:DR-086", value: {
          bandOrder: ["TEST_CAPPED_BAND", "TEST_TOP_BAND"],
          ceilingLabels: ["TEST_DEFAULT_CEILING", "TEST_LOOKED_UP_CEILING", "TEST_EMPTY_BASIS_FLOOR"],
          defaultCeiling: { label: "TEST_DEFAULT_CEILING", ceilingBand: "TEST_TOP_BAND", liftPath: "test-layer:retain-band" },
          cuts: [{ minimumShares: { LOOKED_UP: 0.5 }, label: "TEST_LOOKED_UP_CEILING", ceilingBand: "TEST_CAPPED_BAND",
            liftPath: "test-layer:improve-way-of-knowing" }],
          emptyBasisFloor: { label: "TEST_EMPTY_BASIS_FLOOR", ceilingBand: "TEST_CAPPED_BAND",
            liftPath: "test-layer:gather-any-verified-evidence-to-lift" }
        } }
      },
      judgementPolicy: {
        selectionRule: { kind: "MAXIMIZE_WEIGHTED_TAU", rowKey: "test-layer:selection-rule", registerVersion: 1, sourceRef: "test-layer:DR-077" },
        earnedWeight: 1, judgeWeightVersion: "test-layer:weight-v1", reducerVersion: "test-layer:reducer-v1"
      },
      panelPolicy: {
        registerVersion: 1, dispersionScale: 1, repeatedFamilyMultiplier: 0.5, disagreementThreshold: 0.25,
        oneStepDown: { TEST_CAPPED_BAND: "TEST_CAPPED_BAND", TEST_TOP_BAND: "TEST_CAPPED_BAND" },
        providerFamilies: [...families].map(([maker, providerRefs]) => ({ familyRef: `test-layer:family:${maker}`, providerRefs })),
        unmappedReason: "PROVIDER_FAMILY_UNMAPPED",
        sourceRefs: { dispersionScale: "test-layer:J1", repeatedFamilyMultiplier: "test-layer:J1", disagreementThreshold: "test-layer:J1",
          downgradeBands: "test-layer:J1", providerFamilyMap: "test-layer:J1" }
      },
      // δ and ε of 0: no branch freezes and the run never stops early, so the requested depth is expanded in full.
      stoppingPolicy: { registerVersion: 1, delta: 0, epsilon: 0,
        sourceRefs: { globalStopDelta: "test-layer:T7", branchFreezeEpsilon: "test-layer:T7" } },
      verdictLabelPolicy: {
        registerVersion: 1, gamma: 0.05, highCut: 0.7, lowCut: 0.35, disagreementThreshold: 0.25,
        sourceRefs: { verdictMarginGamma: "test-layer:goal-v4:80-96", verdictHighCut: "test-layer:goal-v4:80-96",
          verdictLowCut: "test-layer:goal-v4:80-96", disagreementThreshold: "test-layer:J1",
          disagreementQuantity: "test-layer:goal-v4:80-96" }
      },
      scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
      runDeathPolicy: { cooldownMs: DEVELOPMENT_RUN_DEATH_POLICY.cooldown_ms, finalRetryAttempts: DEVELOPMENT_RUN_DEATH_POLICY.final_retry_attempts,
        maxCooldownHoldsPerRun: DEVELOPMENT_RUN_DEATH_POLICY.max_cooldown_holds_per_run },
      resolveTerminalActivations: async ({ waitingRows }) => waitingRows.map((batteryRowId) => ({
        batteryRowId, state: "INACTIVE" as const,
        predicateInputs: { kind: "PRESENT" as const, values: { fixture: "BUSY-MODEL", predicateResult: false, terminalEvaluation: true } },
        skipEvidence: { kind: "PRESENT" as const, evidenceType: "TEST_LAYER_TERMINAL_PREDICATE_RESULT", result: "FALSE_AT_COMPLETION" }
      }))
    };
  }

  /**
   * apps/runner/src/main.ts's preview runner, over these gates; the waits are recorded, never slept. `resilience` is the
   * run-resilience setting (RUN_RESILIENCE). `callConcurrency` is the register's `callConcurrencyPolicy` row: absent
   * (the default) one call at a time per debate, as on a register that never published it.
   *
   * Parallel AI calls (Task 9's review carry, Task 10): as main.ts, ONE busy coordinator is handed to every gateway's
   * preview policy, and the call scheduler reads each gate's own slots once, at boot, from its /remaining. Those boot
   * reads are main.ts's, not the run's: they are taken off the gates' record before the runner exists, so a test that
   * counts the run's /remaining reads counts what the RUN asked.
   */
  async function previewRunner(
    gates: Awaited<ReturnType<typeof startGates>>, claim: ClaimComposition,
    options: Readonly<{
      resilience?: typeof RUN_RESILIENCE; callConcurrency?: CallConcurrencyPolicy;
      /** The adaptive stopping row (δ, ε); absent, δ = ε = 0: nothing freezes, the requested depth is expanded in full. */
      stoppingPolicy?: Readonly<{ delta: number; epsilon: number }>;
      /** Debate shape (plan Task 15): the runner's shape settings (the sealed map hash), passed as main.ts passes them. */
      debateShape?: DebateShapeRunnerSettings;
      /** Plan Task 15 (T12-R0): a hosted runner's money seam and prices; absent, no money bound (local mode). */
      money?: PreviewRunnerMoney;
      /**
       * LG-A (final review I-1): wire the structure-repair route exactly as main.ts wires it on the preview — every
       * target's gateway first, the route named from Haiku's own, through the debate's lane, and every target's gateway
       * wrapped by withStructureRepair (with the route's ceiling for root 0's room). Absent: no route, today's composition.
       */
      structureRepair?: boolean;
      /**
       * The runner's engine settings (the seal its engine-2 calls carry), passed as main.ts passes
       * `readEngineRunnerSettings`' answer. Absent: this code's own engine seal, as a runner booted on settings with the
       * engine row (a runner's settings always have it: its loader refuses a version without the row).
       */
      engine?: EngineRunnerSettings;
      /** R2 (B12): every composition budget's bound at one byte, so no digest can exist and the answer ends at its floor. */
      noDigest?: boolean;
      /** Side-by-side spec §3 (B6): the release this runner runs as, as main.ts passes RELEASE_KEY; absent, `legacy`. */
      releaseKey?: string;
      /**
       * Decision 12 (the hand-over): each call as another release's sealed wording would have sent it, recorded so.
       * Absent: the wording of this code.
       */
      reword?: (request: ProviderCallRequest) => ProviderCallRequest;
      /** Side-by-side spec §4 (B8): the retirement signal, as main.ts passes it; absent, the runner never retires. */
      retirement?: Pick<RunnerRetirementSignal, "claimsStopped" | "callsStopped">;
      /** The AIs of other companies that head a one-company debate's list of checkers (`otherCompanyCheckersOf`); absent, none. */
      oneCompanyOtherCheckers?: OtherCompanyCheckers;
      /** What notices that a missing company is back (returning-companies.ts), told of each pickup; absent, nobody is looked for. */
      returningCompanies?: Pick<ReturningCompanies, "pickup">;
      /** One runner's own-company checks between several runners; absent, each runner its own, over gates that are always open. */
      oneCompanyOwnChecks?: OwnCompanyChecks;
      /** The runner's rule that no check closes a gate, as main.ts wires it on the preview; absent, checks are made as any other call. */
      checksSpareGates?: ChecksSpareGates;
      /** The way back in line, as main.ts wires it on the preview; absent, too few companies at the first pickup stop the debate. */
      backInLine?: BackInLine;
      /** Runs before each AI is asked at the pickup whether it answers. */
      atPickup?: (providerRef: string) => Promise<void>;
      /**
       * Side-by-side spec §13 (Task S19): the runner composed PER SETTINGS VERSION, as apps/runner/src/main.ts composes it
       * from the loader's cache (apps/runner/src/run-settings.ts): the site version's debate members spread once
       * (`runnerSettingsOfVersion`), every debate on its OWN stamped version (`settingsForVersion` over the same cache and
       * the run → version map), each preview call at its own debate's thinking table (`runPreviewThinkingLevelsOf`), and,
       * hosted, every call charged to its own run's version's guard (`runCostEnvelopeGuardOf`, each target's own price),
       * with the targets' price map and the band's body fallback; the story writer gets no boot policy (ruling R36: each
       * write carries its debate's). The preview's roster, role and scorecard checks are the loader's, per version, so
       * this harness's fixed-roster boot checks are skipped. The site version must already be loaded (main.ts requires
       * it before it composes anything). Not with `money` (the money is the versions').
       */
      perVersion?: Readonly<{ cache: RunnerSettingsCache; versions: RunSettingsVersions; site: RunnerSiteContext }>;
      /** V4 start step, Task 53: the web step's settings (its plan read, its search port), as main.ts passes them; absent, no web step. */
      webSearch?: WebStepRunnerSettings;
      /** V4 start step, Task 53: a path debate's progress store; absent, 0161's on the runner's pool, as main.ts composes it. */
      pathProgress?: PathProgressStore;
      /** Intent first, part 3a: a path debate's answers-so-far and result store; absent, the runner's pool's, as main.ts composes it. */
      pathResults?: PathResultsStore;
      /**
       * V4 start step, Task 53 (Review Focus 2): each gate's read-only `/remaining`, as main.ts passes `previewGateRemaining` to the
       * call policy, so a final writer may get the FINAL_WRITER tier; absent, none (a final writer asks at the row's own bound).
       */
      gateRemaining?: Readonly<Partial<Record<GateProvider, () => Promise<PreviewGateRemaining>>>>;
      /**
       * V4 start step, Task 55: the path rewrite switched on, composed as main.ts composes it (`composePathRewrite` over the six targets
       * and the topology's members, on the runner's pool), so a settled dig is rewritten in its story's place; absent, none (every
       * settled run gets its story).
       */
      pathRewrite?: boolean;
      /** What the path rewrite and the tree's updates log; absent, nothing is kept. */
      treeLog?: (event: string, detail: Record<string, unknown>) => void;
      /**
       * V4 start step, Task 54d: the story writer's charts and tables call (one call after every accepted story), switched on as
       * main.ts and the practice runner switch it on; absent, off, as this harness has always composed its story writer.
       */
      charts?: boolean;
      /** Grouped panel scoring: the panelScoringPolicy row's mode, as main.ts passes the version's; absent, PER_ARGUMENT. */
      panelScoring?: "PER_ARGUMENT" | "PER_PATH";
    }> = {}
  ) {
    const own = await runnerPool();
    const perVersion = options.perVersion;
    const siteVersionSettings = perVersion === undefined ? undefined : perVersion.cache.loaded(perVersion.site.siteVersion);
    if (perVersion !== undefined && siteVersionSettings === undefined) {
      throw new Error("test: load the site version (requireSettings) before composing a per-version runner, as main.ts does");
    }
    if (perVersion !== undefined && options.money !== undefined) throw new Error("test: a per-version runner brings its own money");
    // Side-by-side spec §13 (S6): hosted, each call's seam is its own run's version's guard (main.ts's runCostEnvelopeGuard).
    const runGuard = perVersion === undefined || perVersion.site.money === null
      ? null : runCostEnvelopeGuardOf(perVersion.cache, perVersion.versions);
    // V4 start step, Task 53, as main.ts: each claimed run's final-writer terms by run id (a v2 run's plan), read by the call policy.
    const runFinalWriterTerms = createRunFinalWriterTerms();
    const probeSleeps: number[] = [];
    const callSleeps: number[] = [];
    const holdWaits: number[] = [];
    /** Every hold and halt record the run made (COOLDOWN_HOLD / COOLDOWN_RETRY / *_HALTED), in the order made. */
    const holdRecords: Parameters<NonNullable<WalkingSkeletonSettings["holdRecorder"]>["record"]>[0][] = [];
    const gatewayInFlight = createRunInFlight();
    const scheduler = createCallScheduler({
      policy: effectiveCallConcurrency(options.callConcurrency === undefined
        ? { state: "ABSENT" } : { state: "SET", policy: options.callConcurrency })
    });
    /** Every debate lane the runner opened, in opening order (Task 12: a test reads a stopped run's lane stats). */
    const lanes: DebateCallLane[] = [];
    /** Side-by-side spec §13 (Task S19): each opened lane's debate (run id), in the same order as `lanes`. */
    const laneDebateIds: string[] = [];
    /**
     * Ruling R33: every lane's calls in the RUNNER's own order, never the gates' clocks. STARTED is pushed when the
     * scheduler starts a call (after the lane's start guard let it through); FAILED when that call's failure reaches
     * the lane, which is AFTER the runner's lane hook (`onFailed`, inside the call) has seen it and BEFORE its slot
     * frees. So a call STARTED after a FAILED entry was started by a lane whose guard already knew of that failure.
     */
    const laneEvents: LaneEvent[] = [];
    const callScheduler: CallScheduler = Object.freeze({
      ...scheduler,
      // Side-by-side spec §13 (S6): the runner opens each lane with its debate's own limits; they are passed through.
      openLane: (debateId: string, limits?: Parameters<CallScheduler["openLane"]>[1]) => {
        const lane = scheduler.openLane(debateId, limits);
        lanes.push(lane);
        laneDebateIds.push(debateId);
        return Object.freeze({
          ...lane,
          run: <T>(ticket: Parameters<DebateCallLane["run"]>[0], call: () => Promise<T>): Promise<T> => lane.run(ticket, () => {
            laneEvents.push(Object.freeze({ kind: "STARTED", priority: ticket.priority, model: ticket.model }));
            let settled: Promise<T>;
            try { settled = Promise.resolve(call()); } catch (error) { settled = Promise.reject(error); }
            return settled.catch((error: unknown) => {
              laneEvents.push(Object.freeze({ kind: "FAILED", priority: ticket.priority, model: ticket.model, error }));
              throw error;
            });
          })
        });
      }
    });
    const bootReads = gates.remainingReads.length;
    await applyPreviewGateCapacities({
      scheduler: callScheduler,
      gates: (["deepinfra", "anthropic"] as const satisfies readonly GateProvider[]).map((gate) => ({
        gate,
        remaining: () => createPreviewRemainingRpcPort({ budget_socket: gates.sockets[gate], scope_id: PREVIEW.scope_id }).remaining()
      })),
      log: () => undefined
    });
    gates.remainingReads.splice(bootReads);
    const busy = createPreviewBusyCoordinator();
    const versionSeams = (target: ProviderDiscoveryTarget) => {
      // F4 (W2-2), as the runner: a reviewed Anthropic row's calls at the vendor's real prices.
      const price = previewTargetChargePrice(true, target, providerTargetPrice(target));
      return runGuard === null || price === null ? {} : {
        buildCostEnvelopeSeam: (runId: string, phase: Parameters<NonNullable<Parameters<typeof createPostgresProviderGateway>[1]["buildCostEnvelopeSeam"]>>[1],
          sharedWall: Parameters<NonNullable<Parameters<typeof createPostgresProviderGateway>[1]["buildCostEnvelopeSeam"]>>[2]) =>
          runGuard(runId).providerSeam({ runId, price, requireReportedUsage: true, phase, sharedWall }),
        buildStoryCostEnvelopeSeam: (runId: string) => runGuard(runId).storySeam({ runId, price, requireReportedUsage: true })
      };
    };
    const reworded = (gateway: ProviderGateway): ProviderGateway => options.reword === undefined ? gateway
      : Object.freeze({ call: (request: ProviderCallRequest) => gateway.call(options.reword!(request)) });
    const targetGateway = (target: ProviderDiscoveryTarget) => reworded(withPreviewProviderCallPolicy(
      createPostgresProviderGateway(own, {
        fetchImplementation: gates.guardedFetch, endpoint: target.baseUrl, model: target.model, maker: target.maker,
        ...providerTargetGatewayControls(target), ...previewTargetGatewayControls(PREVIEW, target), inFlight: gatewayInFlight,
        ...(options.money === undefined ? {} : {
          buildCostEnvelopeSeam: options.money.buildCostEnvelopeSeam(target.providerRef),
          ...(options.money.buildStoryCostEnvelopeSeam === undefined ? {} : { buildStoryCostEnvelopeSeam: options.money.buildStoryCostEnvelopeSeam(target.providerRef) }),
          ...(options.money.buildDigStepsCostEnvelopeSeam === undefined ? {} : {
            buildPathRewriteCostEnvelopeSeam: options.money.buildDigStepsCostEnvelopeSeam(),
            buildPathClimbCostEnvelopeSeam: options.money.buildDigStepsCostEnvelopeSeam(),
            buildAnswerUpdateCostEnvelopeSeam: options.money.buildDigStepsCostEnvelopeSeam()
          })
        }),
        ...versionSeams(target)
      }),
      PREVIEW, target, {
        sleep: async (milliseconds) => { callSleeps.push(milliseconds); }, busy,
        // Addition D17 (SA5): each call at its own debate's table, by its run id (a call of no debate: the site's).
        ...(perVersion === undefined ? {} : {
          thinkingLevelsOf: runPreviewThinkingLevelsOf(perVersion.cache, perVersion.versions, perVersion.site.siteVersion)
        }),
        // V4 start step, Task 53, as main.ts: a v2 run's terms (its plan); a v1 run and a call of no run, none.
        finalWriterTermsOf: finalWriterTermsResolver(runFinalWriterTerms),
        ...(options.gateRemaining === undefined ? {} : { gateRemaining: options.gateRemaining })
      }
    ));
    // As main.ts, when given: every check of the debate holds to its gate's count.
    const sparing = (target: ProviderDiscoveryTarget): ProviderGateway =>
      options.checksSpareGates === undefined ? targetGateway(target) : options.checksSpareGates.gateway(target.providerRef, targetGateway(target));
    // LG-A (final review I-1): main.ts's order when the route is asked for; otherwise each target's gateway as before.
    const targetGateways = options.structureRepair === true
      ? new Map(TARGETS.map((target) => [target.providerRef, sparing(target)] as const)) : null;
    // As main.ts: a run admitted with no structure repair (its receipt says so) never reaches the route.
    const structureRepairRoute = targetGateways === null ? null : runStructureRepairChoice(structureRepairThroughLane(
      previewStructureRepairRoute(TARGETS, (providerRef) => targetGateways.get(providerRef)), previewCallSubjects(PREVIEW)),
      runReceiptRefusesStructureRepair(own));
    const topology = createRunnerProviderTopology(TARGETS, (target) => targetGateways === null ? sparing(target)
      : withStructureRepair(targetGateways.get(target.providerRef)!, structureRepairRoute));
    const story = new StoryWriter({
      pool: own, pack: PACK,
      // Ruling R36 (per version): no boot policy; every write carries its own debate's version's story policy.
      ...(perVersion === undefined ? { policy: STORY_POLICY } : {}),
      hosted: perVersion?.site.deploymentMode === "hosted", log: () => undefined,
      resolveProvider: (roleRef) => {
        const member = [topology.primary, ...(topology.critique === undefined ? [] : [topology.critique]), ...topology.additionalMakers]
          .find((candidate) => candidate.providerRef === roleRef);
        return member === undefined ? null : { provider: member.provider, providerRef: member.providerRef };
      },
      // Task 54d, as main.ts: one chart call after every accepted story, only when asked.
      ...(options.charts === true ? { charts: true } : {})
    });
    const observe = (target: ProviderDiscoveryTarget) => claim === "resend"
      ? observeClaimTimeTarget({
        preview: true, sleep: async (milliseconds) => { probeSleeps.push(milliseconds); }, target,
        timeoutMs: PREVIEW_GLM_DEADLINE_MS, ...previewProbeControls(target), fetchImplementation: gates.guardedFetch,
        clock: () => new Date()
      })
      : observeProviderTarget({
        target, timeoutMs: PREVIEW_GLM_DEADLINE_MS, ...previewProbeControls(target), fetchImplementation: gates.guardedFetch,
        clock: () => new Date()
      });
    const probe = async (providerRef: string) => {
      const target = TARGETS.find((candidate) => candidate.providerRef === providerRef);
      if (target === undefined) return { state: "ABSENT" as const, modelId: null, failureCode: "CLAIM_GATEWAY_UNRESOLVED" };
      await options.atPickup?.(providerRef);
      const observation = await observe(target);
      return { state: observation.state, modelId: observation.modelId, failureCode: observation.failureCode };
    };
    const synthesisRolePolicy = {
      registerVersion: 11, synthesizerRoleRef: SEALED_WRITER_REF, evaluatorRoleRef: SEALED_CHECKER_REF,
      evaluatorLoopMaxRounds: 3, identicalRoleRefs: false,
      synthesizerBound: POLICY.synthesisRolePolicy.synthesizerBound, evaluatorBound: POLICY.synthesisRolePolicy.evaluatorBound,
      sourceRefs: { synthesizerRoleRef: "test-layer:v11", evaluatorRoleRef: "test-layer:v11", evaluatorLoopMaxRounds: "test-layer:v11" }
    };
    // main.ts's boot checks: the six reviewed targets, and every role the register names is one of them (per version,
    // the loader's own checks of each version's rosters and roles).
    if (perVersion === undefined) {
      assertPreviewProviderTargets(PREVIEW, TARGETS);
      assertPreviewRoleTargets(PREVIEW, TARGETS, [SEALED_WRITER_REF, SEALED_CHECKER_REF, STORY_POLICY.storytellerRoleRef, STORY_POLICY.storyCheckerRoleRef]);
    }
    const fixture = fixtureSettings();
    // V4 start step, Task 55, as main.ts: the path rewrite over the configured members, on the runner's own pool.
    const pathRewrite = options.pathRewrite !== true ? undefined : composePathRewrite({ pool: own, targets: TARGETS,
      members: [topology.primary, ...(topology.critique === undefined ? [] : [topology.critique]), ...topology.additionalMakers], log: options.treeLog ?? (() => undefined),
      // As main.ts: the steps after a one-company dig look for the companies missing at its Start too.
      ...(options.oneCompanyOtherCheckers === undefined || options.returningCompanies === undefined ? {}
        : { returned: { companies: options.returningCompanies, checkers: options.oneCompanyOtherCheckers } }) });
    if (options.pathRewrite === true && pathRewrite === undefined) throw new Error("test: the targets hold no Haiku or no GLM for the path rewrite");
    const runner = new WalkingSkeletonRunner(own, topology.primary.provider, {
      ...fixture,
      ...(options.stoppingPolicy === undefined ? {} : {
        stoppingPolicy: { ...fixture.stoppingPolicy!, delta: options.stoppingPolicy.delta, epsilon: options.stoppingPolicy.epsilon }
      }),
      providerRef: topology.primary.providerRef, maker: topology.primary.maker,
      ...(topology.critique === undefined ? {} : { critique: topology.critique }),
      additionalMakers: topology.additionalMakers,
      synthesisRolePolicy,
      story,
      claimTimeProbe: (member) => probe(member.provider_ref),
      claimTimeSynthesisRoleProbe: probe,
      answerRoleFallbackCovered: ({ roleRef, panel }) => previewSealedRoleFallbackCovered(roleRef, panel),
      ...(options.resilience === undefined ? {} : { runResilience: options.resilience }),
      callScheduler,
      ...(options.debateShape === undefined ? {} : { debateShape: options.debateShape }),
      engine: options.engine ?? NEW_GRADING_RUNNER,
      // Grouped panel scoring: the debate's settings version's choice, as the loader reads it (absent: PER_ARGUMENT).
      ...(options.panelScoring === undefined ? {} : { panelScoring: options.panelScoring }),
      ...(options.noDigest === true ? { servePolicy: { ...fixture.servePolicy!, compositionBudgets: {
        low: { ...fixture.servePolicy!.compositionBudgets.low, bound: 1 },
        medium: { ...fixture.servePolicy!.compositionBudgets.medium, bound: 1 },
        high: { ...fixture.servePolicy!.compositionBudgets.high, bound: 1 }
      } } } : {}),
      ...(options.money === undefined ? {} : { providerPrices: options.money.providerPrices }),
      ...(options.money?.structureRepairCeiling === undefined ? {} : { structureRepairCeiling: options.money.structureRepairCeiling }),
      ...(options.structureRepair !== true || options.money?.structureRepairCeiling !== undefined ? {}
        : { structureRepairCeiling: previewStructureRepairCeiling(structureRepairRoute) }),
      callSubjects: previewCallSubjects(PREVIEW),
      ...(options.releaseKey === undefined ? {} : { releaseKey: options.releaseKey }),
      ...(options.retirement === undefined ? {} : { retirement: options.retirement }),
      // As main.ts, over gates that are always open.
      oneCompanyOwnChecks: options.oneCompanyOwnChecks ?? createOwnCompanyChecks({ subjects: previewCallSubjects(PREVIEW),
        readGate: async () => { throw new Error("test: no gate state is given"); }, sleep: async (milliseconds) => { callSleeps.push(milliseconds); } }),
      ...(options.checksSpareGates === undefined ? {} : { checksSpareTheirGates: true as const }),
      ...(options.backInLine === undefined ? {} : { backInLine: options.backInLine }),
      ...(options.oneCompanyOtherCheckers === undefined ? {} : { oneCompanyOtherCheckers: options.oneCompanyOtherCheckers }),
      ...(options.returningCompanies === undefined ? {} : { returningCompanies: options.returningCompanies }),
      // Side-by-side spec §13 (Task S19), as main.ts's literal: the site version's debate members, then every debate on its
      // own stamped version through the cache and the run → version map; hosted, the targets' prices and the band's fallback.
      ...(perVersion === undefined ? {} : {
        ...runnerSettingsOfVersion(siteVersionSettings!),
        settingsForVersion: (version: number) => perVersion.cache.settingsFor(version),
        runSettingsVersions: perVersion.versions,
        providerPrices: buildProviderPriceMap(TARGETS, perVersion.site.deploymentMode),
        bodyCostFallback: perVersion.site.envelopeBand !== null
      }),
      // V4 start step, Task 53, as main.ts: the run → final-writer terms map, and a path debate's stores on the runner's pool.
      runFinalWriterTerms,
      startPaths: new PostgresStartPathsStore(own),
      pathResults: options.pathResults ?? new PostgresPathResultsRepository(own),
      pathProgress: options.pathProgress ?? new PostgresPathProgressRepository(own),
      ...(options.webSearch === undefined ? {} : { webSearch: options.webSearch }),
      ...(pathRewrite === undefined ? {} : { pathRewrite: pathRewrite.settings }),
      holdRecorder: {
        countCooldownHolds: async () => holdWaits.length,
        record: async (event) => { holdRecords.push(event); },
        wait: async (cooldownMs) => { holdWaits.push(cooldownMs); }
      }
    });
    return { runner, treeSweep: pathRewrite?.treeSweep ?? null, topology, probeSleeps, callSleeps, holdWaits, holdRecords, callScheduler, lanes, laneDebateIds, laneEvents };
  }

  const panelMember = (providerRef: string, asOf: string): DiscoveredPanelMember => Object.freeze({
    provider_ref: providerRef, maker: configured(providerRef).maker, model_id: PREVIEW_PROVIDER_REF_MODELS[providerRef]!,
    probe_evidence_ref: randomUUID(), probed_at: asOf
  });

  /**
   * The grading a run is admitted with: the new grading, which always carries the length numbers it reads its word targets
   * from, at the plan the shape was sized for (Free without a shape), as the API resolves them for the ask's plan.
   */
  function gradingOf(admission: Readonly<{
    panelRefs: readonly string[]; shape?: DebateShapeCeilingInput; shapeV2?: DebateShapeV2Input; settings?: DebateShapeSettings;
    length?: LengthGuidance;
    engine?: EngineSettings;
  }>): Readonly<{ length: LengthGuidance; engine: EngineSettings }> {
    const start = newGradingReceipt({
      makers: new Set(admission.panelRefs.map((ref) => configured(ref).maker)).size,
      mapOpening: admission.shape !== undefined, plan: admission.shape?.plan ?? admission.shapeV2?.plan ?? "free",
      answerLength: admission.settings?.answerLength ?? "standard"
    });
    return { length: admission.length ?? start.length, engine: admission.engine ?? start.engine };
  }

  /**
   * A run on `panelRefs` (default: the four-member panel) at `depth` (default 2), with the rotation pin admission
   * writes (counts empty: the first rotated debate), or with `pin` written by hand (the incident's, INCIDENT_PIN).
   * `question` (default: a fresh label) is the run's question line.
   *
   * Debate shape (plan Task 15): with `shape` (the sizes P2a freezes on the receipt) and `settings`, the run is admitted
   * shaped — `depthParams` carries the settings and the receipt the shape — and its argument language is passed to
   * `startRun` EXPLICITLY (`language`, default English), never through the question guesser (amendment 2026-10-13).
   */
  async function admittedRun(label: string, admission: Readonly<{
    panelRefs: readonly string[]; pin?: RotatedRoles; depth?: number; question?: string;
    shape?: DebateShapeCeilingInput; settings?: DebateShapeSettings; language?: Readonly<{ tag: string; name: string }>;
    /** V4 start step, Task 53: a path debate's sizes (shape receipt v2, `envelope_basis.shapeV2`), in place of `shape`. */
    shapeV2?: DebateShapeV2Input;
    /**
     * The length row's numbers frozen on the receipt (`envelope_basis.length`). Absent: the start values at the shape's
     * plan (Free without a shape) and the run's answer length (`standard` without settings), which the new grading needs.
     */
    length?: LengthGuidance;
    /**
     * The grading frozen on the receipt (`envelope_basis.engine`). Absent: the new grading at the start values, sized for
     * the panel's distinct makers, with the answer check only when the shape's map opens the debate, as the API admits it.
     */
    engine?: EngineSettings;
    /**
     * R2a final wave W2: an encrypted run's owner (the pool's content cipher must already name it, as
     * tests/support/storyEncryptedOwner.ts provisions it); absent, today's legacy asker.
     */
    owner?: Readonly<{ userId: string; ownerRef: string; sessionId: string }>;
    /**
     * R3 Task 17 fix round 1 (ruling R3-T17.1): the run's id, fixed, so everything the engine seeds by it (the map's item
     * order, the grading, review and attack seats) is the same on every run. Needs the test file's node:crypto mock
     * (tests/support/fixed-run-id.ts); absent, startRun mints a random id as today.
     */
    runId?: string;
    /** Side-by-side spec §1 (B6): the release the run is stamped with (startRun's `releaseKey`); absent, `legacy`. */
    releaseKey?: string;
    /** Side-by-side spec §13 (Task S19): the settings version the run is stamped with (`core.run.register_version`); absent, 1. */
    registerVersion?: number;
    /** The receipt member of a run admitted with no structure repair (`NO_STRUCTURE_REPAIR_RECEIPT_MEMBER`); absent, today's receipt. */
    noStructureRepair?: true;
    /**
     * A path debate admitted on the AIs of one company (its panel's): the receipt minted as the door mints it: no grader, no close-call
     * extra, no panel leg, the panel's own size, and the `one_company` member. No rotation pin
     * is written (the database forbids a same-company pin; `rotated` is then never read).
     */
    oneCompany?: true;
    /** No rotation pin written (a debate admission did not rotate: its answer roles are the register's own refs). */
    noRotation?: true;
    /** The run's stored ask, as submit writes one (a dig's marks); absent, none is stored. */
    askContract?: Readonly<Record<string, unknown>>;
  }> = { panelRefs: PANEL_REFS }): Promise<{ runId: string; workItemId: string; askerId: string; rotated: RotatedRoles; question: string }> {
    const asOf = "2026-10-11T19:30:00.000Z";
    const depth = admission.depth ?? 2;
    const { length, engine } = gradingOf(admission);
    // A plain label, not a "should" question: the fixture composition map rates only the `unknown` claim type.
    // Reply language (#154): the scripted replies are English, checked against the question's language. A UUID's hex
    // letters made about 1 label in 6 read as Portuguese (lone "e", "a"), so the replies were refused at random; the
    // label's fresh part is digits only, so the label always reads as no named language ("und", Latin script) and the
    // English replies pass.
    const question = admission.question ?? `preview-busy-model-${label}-${randomUUID().replace(/[a-f]/gu, (hex) => String(hex.charCodeAt(0) - 87))}`;
    const askerId = `asker:${question}:${randomUUID()}`;
    const panel = admission.panelRefs.map((ref) => panelMember(ref, asOf));
    const rotated = admission.oneCompany === true || admission.noRotation === true ? null
      : admission.pin ?? pickRotatedRoles({ panel, counts: {}, seed: roleRotationSeed({ as_of: asOf, question_line: question }) });
    if (rotated === null && admission.oneCompany !== true && admission.noRotation !== true) throw new Error("test: four makers always rotate");
    if (admission.runId !== undefined) nextRandomUUIDIs(admission.runId);
    // R3 final wave P17 (Task 17 Minor 2): a start that throws never leaves the fixed id pending for a later randomUUID().
    let runId: string;
    try {
      runId = await new RunRepository(pool()).startRun({
        questionLine: question,
        ...(admission.owner === undefined
          ? { principal: { kind: "legacy" as const, legacyAskerId: askerId }, sessionId: `session:${askerId}` }
          : { principal: { kind: "server" as const, userId: admission.owner.userId, ownerRef: admission.owner.ownerRef },
            sessionId: admission.owner.sessionId }),
        callerScope: "ASKER", asOf: new Date(asOf), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
        tierProvenanceRef: `asker-declaration:${askerId}`, compositionBudgetTier: "high",
        depthParams: { depth, ...(admission.settings ?? {}) }, discoveredPanel: panel, strangerSampleRate: 1,
        envelopeBasis: { ...computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize: panel.length, depth,
          ...(admission.shape === undefined ? {} : { shape: admission.shape }),
          // One company: the shape and the receipt as the door mints them (no grader, the `one_company` member).
          ...(admission.shapeV2 === undefined ? {} : { shapeV2: oneCompanyShape(admission.oneCompany === true, admission.shapeV2)! }),
          ...(admission.oneCompany === true ? { oneCompany: true as const } : {}),
          length, engine }),
          // The door always writes it for one company (the runner never asks the repair model of such a debate).
          ...(admission.noStructureRepair === undefined && admission.oneCompany !== true ? {} : { [NO_STRUCTURE_REPAIR_RECEIPT_MEMBER]: true }) },
        ...(admission.shape === undefined && admission.shapeV2 === undefined ? {} : {
          argumentLanguageTag: (admission.language ?? { tag: "en" }).tag,
          argumentLanguageName: (admission.language ?? { name: "English" }).name
        }),
        registerVersion: admission.registerVersion ?? 1, batteryVersion: "s00", batteryRows,
        ...(admission.askContract === undefined ? {} : { askContract: admission.askContract }),
        ...(admission.releaseKey === undefined ? {} : { releaseKey: admission.releaseKey })
      });
    } finally {
      if (admission.runId !== undefined) clearPendingRunId();
    }
    if (admission.runId !== undefined) fixedRunIdTaken(admission.runId, runId);
    if (rotated !== null) await insertRunRoleRotation(pool(), { runId, ...rotationPinFields(rotated) });
    const workItemId = await new WorkItemRepository(pool()).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `preview-busy-model-run:${runId}`
    });
    // A run with no rotation pin (one company, or `noRotation`): its `rotated` is never read.
    return { runId, workItemId, askerId, rotated: rotated as RotatedRoles, question };
  }

  async function modelCalls(runId: string) {
    return (await pool().query<{ call_site_key: string; actor_ref: string; outcome: string }>(
      `SELECT call_site_key, actor_ref, outcome FROM ledger.ledger_entry
        WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY sequence`, [runId]
    )).rows;
  }

  /**
   * Runs the work item to its end. A run that does not complete fails the test with what the run left behind: the
   * error, the work item's terminal reason, every model call that did not answer OK, the waits and the gates' answers.
   */
  async function completedRun(
    composed: Awaited<ReturnType<typeof previewRunner>>, debate: Awaited<ReturnType<typeof admittedRun>>,
    gates: Awaited<ReturnType<typeof startGates>>
  ): Promise<{ kind: "COMPLETED"; answerId: string }> {
    let failure: string;
    try {
      const result = await composed.runner.executeWorkItem(debate.workItemId);
      if (result.kind === "COMPLETED") return result;
      failure = `result ${JSON.stringify(result)}`;
    } catch (error) {
      failure = `error ${String((error as { code?: unknown }).code)}: ${error instanceof Error ? error.message : String(error)}`;
    }
    const workItem = (await pool().query<{ state: string; terminal_reason: string | null }>(
      `SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1`, [debate.workItemId])).rows[0];
    const notOk = (await modelCalls(debate.runId)).filter((call) => call.outcome !== "OK")
      .map((call) => `${call.call_site_key} ${call.actor_ref} ${call.outcome}`);
    const answers = new Map<string, number>();
    for (const request of gates.requests) {
      const key = `${request.provider} ${request.model} ${request.kind} ${request.answer}`;
      answers.set(key, (answers.get(key) ?? 0) + 1);
    }
    throw new Error([
      `expected a completed run; got ${failure}`,
      `work item ${workItem?.state ?? "?"} terminal_reason=${String(workItem?.terminal_reason)}`,
      `model calls not OK (${String(notOk.length)}): ${notOk.join(" | ")}`,
      `holdWaits=${JSON.stringify(composed.holdWaits)} callSleeps=${JSON.stringify(composed.callSleeps)}`,
      `deepinfra halt=${JSON.stringify(gates.halt)} remaining reads=${JSON.stringify(gates.remainingReads)}`,
      `gate answers: ${[...answers].map(([key, count]) => `${key} x${String(count)}`).join(" | ")}`
    ].join("\n"));
  }

  /** The answer's owner-side disclosure row (migrations 0076 and 0114): who wrote and checked it, and why it moved. */
  async function disclosureOf(answerId: string) {
    return (await pool().query<{
      fallback_reason: string | null; writer_fallback_reason: string | null; checker_fallback_reason: string | null;
    }>(`SELECT fallback_reason, writer_fallback_reason, checker_fallback_reason FROM serve.serve_disclosure
         WHERE answer_id=$1 ORDER BY answer_version DESC LIMIT 1`, [answerId])).rows[0];
  }

  /** The owner-side row's body facts (migration 0076): the spend stop that ended the arguing, and the points it left unreviewed. */
  async function bodyFactsOf(answerId: string) {
    return (await pool().query<{ body_stop: string | null; points_without_review: number | null }>(
      `SELECT body_stop, points_without_review FROM serve.serve_disclosure WHERE answer_id=$1 ORDER BY answer_version DESC LIMIT 1`,
      [answerId])).rows[0];
  }

  /** The served answer and its story, read as the asker reads them; with the work item's settled state. */
  async function servedAnswer(debate: Awaited<ReturnType<typeof admittedRun>>, answerId: string) {
    const answer = await new ServeRepository(pool()).readAnswerProjection(answerId, debate.askerId);
    const story = await new StoryRepository(pool()).readForAnswer({
      answerId, answerVersion: null, ownership: { legacyAskerId: debate.askerId }
    });
    const workItem = (await pool().query<{ state: string; terminal_reason: string | null }>(
      `SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1`, [debate.workItemId])).rows[0];
    return { answer, story, workItem };
  }

  return {
    startGates, fixtureSettings, previewRunner, panelMember, admittedRun, modelCalls, completedRun, disclosureOf, bodyFactsOf, servedAnswer
  };
}
