import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { persistTerminalAnswer, persistTerminalRun } from "../support/settledRun.js";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import {
  BATTERY_EXECUTION_CONTRACTS,
  createInitialBatteryRows,
  readTerminalRecordedFacts,
  SplitStageRunner,
  WorkItemRepository
} from "@debateai/battery";
import { LedgerRepository } from "@debateai/ledger";
import {
  BudgetRepository,
  CostEnvelopeGuard,
  projectedCallCeilingMicros,
  type CostEnvelopePhase,
  type PersonAllowanceSource,
  type ProviderTargetPrice,
  type SharedWallApplication
} from "@debateai/budget";
import {
  ProviderProbeRepository,
  RunCostSubstitutionRepository,
  RunRepository,
  ServeDisclosureRepository,
  createPool,
  insertRunRoleRotation,
  migrate,
  readCallPrompt,
  type Pool,
  type RunRoleRotationInput,
  type StoredServeDisclosure
} from "@debateai/db";
import { GraphRepository } from "@debateai/graph";
import {
  COMPARING_JUDGE_CONTRACT_ID, JUDGE_LEG_KINDS, JudgementRepository, POINT_INVESTIGATION_CONTRACT_ID, honestGrade, type JudgeAssessment
} from "@debateai/judgement";
import {
  DIGEST_LADDER,
  EVALUATOR_INSTRUCTIONS,
  SYNTHESIZER_LENGTH_CONTRACT_ID,
  buildSynthesisDigest,
  type DigestSourceNode,
  type SynthesisDigest
} from "@debateai/serve";
import { framedField, framedFixturePacket, readFramedMaterial, wirePacket } from "../support/framed-packet.js";
import { requestedReviewEdges, type RequestedReviewEdge } from "../support/reviewBearings.js";
import {
  ALGORITHM_REGISTER_ROW_FAMILIES,
  CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY,
  assertBootstrapEquality,
  buildAlgorithmRegisterRows,
  loadBootstrapRegister,
  parseRegisterVersionText,
  persistBootstrapRegister,
  readClaimTypeCompositionMap,
  engineOfRun,
  registerVersionToSafeLegacyNumber,
  type StoryPolicy
} from "@debateai/register";
import {
  STORY_CHECKER_CONTRACT_ID,
  STORY_CHECKER_V4_CONTRACT_ID,
  STORYTELLER_CONTRACT_ID,
  STORYTELLER_V4_CONTRACT_ID,
  STORY_BACKUP_USED,
  STORY_CHECKER_BACKUP_USED,
  StoryRepository,
  StoryWriter,
  loadStoryPack,
  resolveStoryPackDir,
  type StoryRecordInput,
  type StoryWriteInput
} from "@debateai/story";
import {
  createTestAskAdmissionPoolFacades,startTestDatabase,type TestDatabase
} from "../support/testDatabase.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import {
  applySingleLineageBandCap,
  BACKUP_MODEL_USED_WORDING,
  catchUpFloorWouldMove,
  createPostgresProviderGateway,
  createPostgresReviewCatchUpDependencies,
  EVALUATOR_CONTRACT_TEXT,
  EVALUATOR_LENGTH_CONTRACT_ID,
  FIRST_POSITION_CALL_SITE_KEY,
  guidedCallBound,
  projectJudgedStanding,
  reviewCatchUpCallSiteKey,
  reviewerTurnOrder,
  rotateSeats,
  rotatedSeatSelection,
  runnerTerminalFailureReason,
  seatRotationOffset,
  seatSiteOrdinal,
  WalkingSkeletonRunner,
  type HoldProgressEvent,
  type WalkingSkeletonSettings
} from "@debateai/runner";
import type { ProviderCallRequest, ProviderCostEnvelopeSeam, ProviderGateway } from "@debateai/providers";
import { evaluate } from "@debateai/propagation";
import { agg, σ } from "@debateai/published-arithmetic";
import { recordNodeReviewAlone } from "../support/unsafeReviewWrites.js";
import {
  ServeRepository,
  seatBaseCallSiteKey,
  type ConditionMarkRecord,
  type PreservedConditionMarkRecord,
  type ServeGateResult
} from "@debateai/serve";
import {
  AnswerDisclosureSchema,
  AnswerSchema,
  PLAN_TIER_ROSTERS,
  type AskRequest
} from "@debateai/contract";
import {
  argumentLanguageDirective,
  DEBATE_ROLES,
  debateRoleFromCallSiteKey,
  LEGACY_RELEASE_KEY,
  LENGTH_ALLOWANCE_LIMITS,
  SERVED_ROOT_SELECTION_RULE_JUDGES,
  TypedDomainError,
  type DebateRole,
  type ServedRootRuleHistory
} from "@debateai/kernel";
import { canonicalPromptFingerprint, selectSeatCandidate, type RoleSeat } from "@debateai/scorecard";
import { createPostgresMomentSource, exportRunMoments, momentFileNameFor } from "../../acceptance/export-moment.js";
import { captureMomentPacket, parseMomentBuilder, writePrivateJsonFile } from "../../acceptance/moment-tools.js";
import { readMomentFile, replayMoment } from "../../acceptance/replay-moment.js";
import { LivenessRepository } from "@debateai/liveness";
import {
  buildApi,
  PostgresAskApplication,
  type AskApplication,
  type RunCreationSettings
} from "@debateai/api";
import { buildAnswerDisclosure } from "../../apps/api/src/disclosures.js";
import { openServeDisclosureReader, runServeDisclosureCli } from "../../apps/runner/src/serve-disclosure-cli.js";
import { persistCatchUpVersion } from "../support/catchUpVersion.js";
import { HOME_PAGE_SIZE } from "../../apps/ui/lib/serverApi.js";
import { projectCanvasCensus } from "../../apps/ui/lib/v3/census.js";
import {
  persistLiveSession,TEST_APP_ORIGIN,testHttpIdentity,testSessionApplication,testSessionHeaders,
  type TestHttpIdentity
} from "../support/httpSession.js";
import {
  publishReplacementRegisterFixture,
  registerFixtureRow
} from "../support/registerFixtures.js";
import { TEST_RELEASE_KEY } from "../support/releaseKey.js";
import {
  apiTestPools, provisionRlsLogins, runnerPoolOrSuperuser, shareContentCipher, type ApiTestPools
} from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import {
  NEW_GRADING_RUNNER, OLDER_GRADING, newGradingReceipt, newGradingReceiptMembers, type OlderGrading
} from "../support/newGradingSettings.js";
import { engineLinkedGraph, engineOwnReplyEdgeIdsOf, type EngineLinkedGraph } from "../../apps/runner/src/engine-links.js";
import { stubComparingJudgeVote, stubPointInvestigation } from "../support/preview-gate-stubs.js";

let database: TestDatabase;
/**
 * Row-level security S01 (PLAN S5.1, SPEC-v4 R21): every pool this file hands to buildApi or to an API repository,
 * field for field as apps/api/src/main.ts builds it — the product's own logins in login mode (the default), the
 * harness superuser pool in every field with DEBATEAI_TEST_API_LOGINS=0. Seeding and read-back stay on database.pool.
 */
let apiPools: ApiTestPools;
/** Upload check Task 7 (R21): the runner's own pool, its production login in login mode (rls-logins.ts). */
let runnerPool: Pool;
const batteryRows = createInitialBatteryRows({ settlementWatchHandle: "settlement-watch:test-layer" });

async function persistHttpIdentity(identity:TestHttpIdentity,label:string):Promise<void> {
  await database.pool.query(`
    INSERT INTO identity."user" (
      user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
      phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,
      adult_affirmed_at,created_at
    ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,$3,$4,$5,$6,'active',now(),now())
  `,[
    identity.authenticated.userId,
    createHash("sha256").update(`database-http-identity:${label}:${identity.authenticated.userId}`).digest(),
    "integration-password-not-login-capable",
    `database-http-${label}-${identity.authenticated.userId}`,
    randomUUID(),identity.authenticated.ownerRef
  ]);
  // Row-level security S01 (PLAN S5.1 (2), DECISIONS D55): the identity's live identity.session row, so the database's
  // rls.* functions accept the token testSessionApplication accepts and a request carries this account's context.
  await persistLiveSession(database.pool, identity);
}

/**
 * T9: the EVALUATOR's wire shape. One EVALUATOR call replaced BOTH retired
 * serve-path organs — per-segment CONFORMANCE and post-compose R9 — so the two
 * conformance responses plus the r9 response that every served-run fixture used
 * to script are now ONE satisfied verdict, and a satisfied evaluator ends the
 * loop in round 1. Fixture provisioning only: no fixture's own subject
 * assertions change.
 */
const evaluatorSatisfied = (): string => JSON.stringify({
  satisfied: true,
  objection: null,
  criteria: {
    fairness_to_losers: true,
    statement_label_agreement: true,
    no_overstatement: true,
    restatement: true,
    citation_tracing: true
  }
});

/**
 * The runner every debate of this file runs on. It carries this code's engine seal, as main.ts reads it from the settings,
 * so a debate admitted on the new grading (`fixtureReceipt`) is graded the new way; a receipt without the engine member is
 * graded the older way on the same runner.
 */
const runnerSettings = (): WalkingSkeletonSettings => ({
  workerId: "runner:test-layer", claimMs: 10_000, claimMarginMs: 1_000, engine: NEW_GRADING_RUNNER,
  judgeBound: { maxAttempts: 1, tokenCeiling: 256, deadlineMs: 1_000 },
  providerRef: "provider:test-layer", maker: "test-layer", judgeContractHash: "contract:judge:test-layer",
  composerContractHash: "contract:composer:test-layer", conformanceContractHash: "contract:conformance:test-layer",
  propagationContractHash: "contract:propagation:test-layer", serveContractHash: "contract:serve:test-layer",
  maxRecompose: 2, factBundleVersion: 1, judgementNumberKind: "base-probability",
  judgementProducer: "judgement:test-layer", propagationNumberKind: "propagated-probability",
  propagationProducer: "propagation:test-layer",
  compositionRow: {
    rowKey: CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY, registerVersion: 1, sourceRef: "test-layer:S04",
    value: { kind: "CLAIM_TYPE_COMPOSITION_MAP", entries: {
      unknown: {
        branch: "EVIDENCE_AWARE", clarityDecayPerAmbiguity: 0.1,
        terms: [{ metric: "steelman_fidelity", coefficient: 1 }], caps: [],
        uncertaintyLadder: [{ atMost: 1, label: "TEST_LAYER" }]
      }
    } }
  },
  servePolicy: {
    compositionBudgets: {
      low: { tier: "low", bound: 10_000, registerRowKey: "compositionBundleBudget.low", registerVersion: 1, sourceRef: "test-layer:DR-078" },
      medium: { tier: "medium", bound: 20_000, registerRowKey: "compositionBundleBudget.medium", registerVersion: 1, sourceRef: "test-layer:DR-078" },
      high: { tier: "high", bound: 30_000, registerRowKey: "compositionBundleBudget.high", registerVersion: 1, sourceRef: "test-layer:DR-078" }
    },
    candidateConfidenceBand: "TEST_TOP_BAND",
    bandCeiling: {
      rowKey: "wayOfKnowingCeiling",
      registerVersion: 1,
      sourceRef: "test-layer:DR-086",
      value: {
        bandOrder: ["TEST_CAPPED_BAND", "TEST_TOP_BAND"],
        ceilingLabels: ["TEST_DEFAULT_CEILING", "TEST_LOOKED_UP_CEILING", "TEST_EMPTY_BASIS_FLOOR"],
        defaultCeiling: {
          label: "TEST_DEFAULT_CEILING", ceilingBand: "TEST_TOP_BAND",
          liftPath: "test-layer:retain-band"
        },
        cuts: [{
          minimumShares: { LOOKED_UP: 0.5 },
          label: "TEST_LOOKED_UP_CEILING", ceilingBand: "TEST_CAPPED_BAND",
          liftPath: "test-layer:improve-way-of-knowing"
        }],
        // F-T9B-3 / codex r2: every row describes its own floor. The
        // LOOKED_UP cut names the same band but its share trigger cannot
        // fire on an empty basis, so it cannot describe this case.
        emptyBasisFloor: {
          label: "TEST_EMPTY_BASIS_FLOOR", ceilingBand: "TEST_CAPPED_BAND",
          liftPath: "test-layer:gather-any-verified-evidence-to-lift"
        }
      }
    }
  },
  judgementPolicy: {
    selectionRule: {
      kind: "MAXIMIZE_WEIGHTED_TAU", rowKey: "test-layer:selection-rule",
      registerVersion: 1, sourceRef: "test-layer:DR-077"
    },
    earnedWeight: 1,
    judgeWeightVersion: "test-layer:weight-v1",
    reducerVersion: "test-layer:reducer-v1"
  },
  // J12 coherence consequence (J5/J10a class): every M>=2 fixture below now needs the
  // sealed panel inputs, because an unsealed multi-maker run stops loudly. Provisioning
  // only — no fixture's own subject assertions change. The band map is stated over THIS
  // fixture's own band vocabulary (servePolicy.bandCeiling above), not the deployment's.
  panelPolicy: {
    registerVersion: 1,
    dispersionScale: 1,
    repeatedFamilyMultiplier: 0.5,
    disagreementThreshold: 0.25,
    oneStepDown: { TEST_CAPPED_BAND: "TEST_CAPPED_BAND", TEST_TOP_BAND: "TEST_CAPPED_BAND" },
    providerFamilies: [
      { familyRef: "test-layer:family:primary", providerRefs: ["provider:test-layer"] },
      { familyRef: "test-layer:family:secondary", providerRefs: ["provider:test-layer:secondary"] }
    ],
    unmappedReason: "PROVIDER_FAMILY_UNMAPPED",
    sourceRefs: {
      dispersionScale: "test-layer:J1",
      repeatedFamilyMultiplier: "test-layer:J1",
      disagreementThreshold: "test-layer:J1",
      downgradeBands: "test-layer:J1",
      providerFamilyMap: "test-layer:J1"
    }
  },
  // T7 coherence consequence (same J12 class as panelPolicy directly above): a
  // multi-maker run needs the sealed adaptive-stopping rows or it stops loudly.
  // Provisioning only. δ and ε are set WIDE OF the fixtures' arithmetic so no
  // existing fixture's expansion is truncated by this addition; the stopping
  // rule's own numbers are pinned in tests/unit/t07-adaptive-stopping.test.ts.
  stoppingPolicy: {
    registerVersion: 1,
    delta: 0,
    epsilon: 0,
    sourceRefs: {
      globalStopDelta: "test-layer:T7",
      branchFreezeEpsilon: "test-layer:T7"
    }
  },
  // T11 coherence consequence: every served answer now carries a code-derived
  // three-state label, so every fixture that reaches a served answer needs the
  // sealed verdict-label family. Provisioning only — no fixture's own subject
  // assertions change. These are the fixture's controls, not the deployment's.
  verdictLabelPolicy: {
    registerVersion: 1,
    gamma: 0.05,
    highCut: 0.7,
    lowCut: 0.35,
    disagreementThreshold: 0.25,
    sourceRefs: {
      verdictMarginGamma: "test-layer:goal-v4:80-96",
      verdictHighCut: "test-layer:goal-v4:80-96",
      verdictLowCut: "test-layer:goal-v4:80-96",
      disagreementThreshold: "test-layer:J1",
      disagreementQuantity: "test-layer:goal-v4:80-96"
    }
  },
  // T9 coherence consequence: every served statement now comes out of the
  // synthesizer/evaluator loop, so every fixture that reaches a served answer
  // needs the sealed synthesis-role family. Both refs name THIS fixture's one
  // configured provider — the fixture has a single maker, so the loop's two
  // roles are held by the same identity, which stays lawful (goal 84-85) and is
  // exactly the case T16's identical-refs warning describes. Provisioning only:
  // no fixture's own subject assertions change.
  synthesisRolePolicy: {
    registerVersion: 1,
    synthesizerRoleRef: "provider:test-layer",
    evaluatorRoleRef: "provider:test-layer",
    evaluatorLoopMaxRounds: 3,
    identicalRoleRefs: true,
    // W10/F3: the two roles' OWN sealed bounds. Deliberately DISTINCT from
    // `judgeBound` above (the values the retired steps' bounds had here too)
    // and from each other, so the recorded-bound assertion can tell which one
    // the call site actually used.
    //
    // They differ in `tokenCeiling` and NOT in `deadlineMs`, and that is
    // measured, not stylistic: the synthesis deadlines now enter the claim
    // guard (`assertClaimCoversCall`, apps/runner/src/index.ts execute), whose
    // requirement is `holds * (cooldown + deadline) + deadline + margin`. With
    // this file's `maxCooldownHoldsPerRun: 2` and `cooldownMs: 600_000`, every
    // extra second of deadline costs three against the claim, and a 4_000ms
    // synthesizer deadline put 25 scenarios over CLAIM_BOUND_MISMATCH. The
    // deadline's participation in that arithmetic is pinned on its own, below.
    synthesizerBound: { maxAttempts: 1, tokenCeiling: 512, deadlineMs: 1_000 },
    evaluatorBound: { maxAttempts: 1, tokenCeiling: 768, deadlineMs: 1_000 },
    sourceRefs: {
      synthesizerRoleRef: "test-layer:J8",
      evaluatorRoleRef: "test-layer:J8",
      evaluatorLoopMaxRounds: "test-layer:goal-v4:80-96"
    }
  },
  resolveTerminalActivations: async ({ waitingRows }) => waitingRows.map((batteryRowId) => ({
    batteryRowId,
    state: "INACTIVE" as const,
    predicateInputs: {
      kind: "PRESENT", values: { fixture: "S07", predicateResult: false, terminalEvaluation: true }
    },
    skipEvidence: {
      kind: "PRESENT", evidenceType: "TEST_LAYER_TERMINAL_PREDICATE_RESULT", result: "FALSE_AT_COMPLETION"
    }
  }))
});

/**
 * Reply language (#154): the scripted replies are English, checked against the question's language. A UUID's hex
 * letters made about 1 label in 6 read as Portuguese (lone "e", "a"), so the replies were refused at random; a
 * label's fresh part is digits only, so the label always reads as no named language ("und", Latin script).
 */
const digitsOnlyId = (): string => randomUUID().replace(/[a-f]/gu, (hex) => String(hex.charCodeAt(0) - 87));

/**
 * The receipt a debate of this file is admitted with: the structural ceiling, and the new grading's length and engine
 * members as an API resolves them for `agentCount` makers on settings with the engine row (the engine's added calls at
 * the ceiling's one attempt per panel-member site). `OLDER_GRADING` leaves both members out: only the tests about the
 * older grading itself ask for it.
 */
function fixtureReceipt(
  maxModelAttempts: number,
  agentCount = 1,
  depth = 1,
  grading: "NEW" | OlderGrading = "NEW"
): Readonly<Record<string, unknown>> {
  const ceiling = fixtureStructuralCeiling(maxModelAttempts, agentCount, depth);
  return grading === OLDER_GRADING ? ceiling : Object.freeze({
    ...ceiling, ...newGradingReceiptMembers({ makers: agentCount, panelMemberAttempts: ceiling.per_site_attempts.panel_member })
  });
}

async function createRun(
  questionLine: string,
  maxModelAttempts = 10,
  agentCount = 1,
  depth = 1,
  askerId = `asker:${questionLine}`,
  envelopeBasis: Readonly<Record<string, unknown>> = fixtureReceipt(maxModelAttempts, agentCount, Math.min(depth, 5)),
  // Paid plans S1a: the question's language as `submit` pins it (dev's RunRepository.startRun takes both).
  language: Readonly<{ tag: string; name: string }> | null = null
): Promise<string> {
  return new RunRepository(database.pool).startRun({
    questionLine, principal: { kind: "legacy", legacyAskerId: askerId },
    sessionId: `session:${questionLine}`, callerScope: "ASKER",
    asOf: new Date("2026-08-07T00:00:00.000Z"), askerRiskTier: "casual", effectiveRiskTier: "casual",
    tierSource: "ASKER", tierProvenanceRef: `asker-declaration:${questionLine}`, compositionBudgetTier: "low",
    depthParams: { depth }, discoveredPanel: fixtureDiscoveredPanel(agentCount), strangerSampleRate: 1,
    envelopeBasis,
    ...(language === null ? {} : { argumentLanguageTag: language.tag, argumentLanguageName: language.name }),
    registerVersion: 1, batteryVersion: "s00", batteryRows
  });
}

/** The new grading's engine values as this file's receipts carry them (its scoring and link rules do not depend on the makers). */
const NEW_GRADING_ENGINE = newGradingReceipt({ makers: 1 }).engine;

/**
 * A scripted judge's or panel member's assessment, graded as the new grading grades every voice: the seven measures at
 * the engine row's weights, then its fatal cap and fidelity floor (packages/judgement/src/honest-score.ts). A point's
 * score is the median of the other makers' grades, or its author's grade when no other maker graded it.
 */
function honestGradeOf(content: string): number {
  return honestGrade(JSON.parse(content) as JudgeAssessment, NEW_GRADING_ENGINE.scoring).grade;
}

/**
 * The graph the new grading serves from, rebuilt from the stored graph and the run's own review outcomes: engine 2's link
 * rules (`engineLinkedGraph`) under the run's own receipt, as the runner applies them before its serve decision. Only for
 * a debate in which no review came back "cannot assess": an investigation's outcome is not read here, so such a review
 * stops it loudly rather than leaving a point at the wrong weight.
 */
async function newGradingServeGraph(
  runId: string,
  snapshot: Parameters<typeof engineLinkedGraph>[0]["snapshot"]
): Promise<EngineLinkedGraph> {
  const engine = engineOfRun(await new BudgetRepository(database.pool).readPinnedBasis(runId));
  if (engine.engine !== 2) throw new Error("TEST_EXPECTED_NEW_GRADING_RECEIPT");
  const judgements = new JudgementRepository(database.pool);
  const cannotAssessNodeIds = await judgements.readCannotAssessNodeIds(runId);
  if (cannotAssessNodeIds.length > 0) throw new Error("TEST_SERVE_GRAPH_NEEDS_INVESTIGATIONS");
  const linked = engineLinkedGraph({
    engine, snapshot,
    reviewedNodeIds: await judgements.readReviewedNodeIds(runId),
    disputedNodeIds: await judgements.readDisputedNodeIds(runId),
    cannotAssessNodeIds,
    ownReplyEdgeIds: engineOwnReplyEdgeIdsOf(snapshot)
  });
  if (linked === null) throw new Error("TEST_EXPECTED_NEW_GRADING_RECEIPT");
  return linked;
}

/**
 * Every scripted judgement of this file, by its statement. A panel member that mirrors (`MIRROR_PANEL`) grades a point
 * as the point's own judge did, so on the new grading (where the other makers' grades are the point's score) a fixture
 * still sets each point's strength through the judgement it scripts for it.
 */
const SCRIPTED_JUDGEMENTS = new Map<string, string>();

function judgementDouble(statement: string, fidelity = 0.72): string {
  const content = scriptedJudgement(statement, fidelity);
  SCRIPTED_JUDGEMENTS.set(statement, content);
  return content;
}

/** A judgement that flags one serious fatal flaw (severity at the engine row's fatal-cap severity, or above). */
function fatallyFlaggedJudgementDouble(statement: string): string {
  const content = JSON.stringify({
    ...JSON.parse(scriptedJudgement(statement, 0.72)) as Record<string, unknown>,
    fallacy: { severity: 0.28, fatalFlags: [{
      type: "circular_reasoning", severity: NEW_GRADING_ENGINE.scoring.fatalCap.minFlagSeverity, description: "The point assumes what it argues."
    }] }
  });
  SCRIPTED_JUDGEMENTS.set(statement, content);
  return content;
}

function scriptedJudgement(statement: string, fidelity: number): string {
  return JSON.stringify({
    statement,
    way_of_knowing: "REASONING",
    locator: null,
    restatement_text: statement,
    restatement_status: "PASS",
    value_laden: false,
    claim_type: "unknown",
    steelman: { summary: statement, fidelity },
    critic: { summary: "Plausible counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
    evidence: { quality: 0.72, relevance: 0.72 },
    context: { fit: 0.72, ambiguityFlags: [] },
    fallacy: { severity: 0.28, fatalFlags: [] }
  });
}

/**
 * S2-3 / T4: a judge artifact that CLAIMS a lookup it cannot pin. Normalization
 * must resolve it to REASONING and disclose the downgrade.
 */
function unpinnedLookupJudgementDouble(statement: string): string {
  return JSON.stringify({
    ...JSON.parse(judgementDouble(statement)),
    way_of_knowing: "LOOKED_UP",
    locator: null
  });
}

/**
 * T5 / S3-1 — the review artifact now also carries one bearing per edge the
 * reviewed node sources, and the count is pinned to the edges the CALL actually
 * offered. A scripted string cannot know that count, so a fixture declares a
 * POLICY here and `startProviderDouble` turns it into an array whose cardinality
 * and per-edge polarity come from the real request.
 *
 * The default is `cannot-assess`: this double does not assess bearings, and it
 * says so in the goal's own vocabulary rather than claiming to have measured
 * zero edges. Those edges stay UNKNOWN, contribute nothing to propagation, and
 * every fixture below keeps the numbers it had before T5. A fixture that wants
 * the graph to go numerically live passes explicit per-polarity bearings.
 */
type ReviewBearingPolicy = "cannot-assess" | { readonly support: number; readonly attack: number };

function reviewDouble(
  outcome: "agree" | "dispute" | "cannot-assess",
  reason: string,
  bearings: ReviewBearingPolicy = "cannot-assess"
): string {
  return JSON.stringify({ outcome, reasons: [reason], edge_bearings: { __policy: bearings } });
}

/**
 * RUN1 round 4: this file carried its own copy of `requestedReviewEdges`, and
 * the copy `JSON.parse(message.content)`-ed the user message and swallowed the
 * throw. Once the user message became a fenced block the parse ALWAYS threw,
 * the copy returned `[]` silently, and every `reviewDouble(...)` fixture below
 * answered with `edge_bearings: []` — which the strict `.length(edgeCount)`
 * schema rejects for any node that sources an edge. The copy is gone; the one
 * shared helper reads the frame the door reads, and an absent field is a loud
 * failure rather than an empty default.
 */
function withRequestDerivedBearings(content: string, edges: readonly RequestedReviewEdge[]): string {
  let value: { edge_bearings?: { __policy?: ReviewBearingPolicy } | unknown };
  try {
    value = JSON.parse(content) as typeof value;
  } catch {
    return content;
  }
  const declared = value.edge_bearings as { __policy?: ReviewBearingPolicy } | undefined;
  const policy = declared?.__policy;
  // A fixture that scripted a literal array means it; only a policy is expanded.
  if (policy === undefined) return content;
  return JSON.stringify({
    ...value,
    edge_bearings: edges.map((edge) => policy === "cannot-assess" ? null : policy[edge.relation])
  });
}

/** A one-maker debate's run and its work item; `OLDER_GRADING` admits it without the new grading's receipt members. */
async function createRunnerWork(
  questionLine: string,
  grading: "NEW" | OlderGrading = "NEW"
): Promise<{ runId: string; workItemId: string }> {
  const runId = await createRun(questionLine, 10, 1, 1, `asker:${questionLine}`, fixtureReceipt(10, 1, 1, grading));
  const workItemId = await new WorkItemRepository(database.pool).enqueue({
    runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${questionLine}`
  });
  return { runId, workItemId };
}

type ProviderDoubleResponse = string | Readonly<{ status: number; body?: string }>;

/**
 * T3/S2-2: the content this double returns for a PANEL assessment call. The default
 * scores fidelity 0 (tau 0), which can never displace an author's voice under the
 * strictly-greater selection, so every pre-existing fixture keeps its own tau. A test
 * that is ABOUT the panel passes its own content — including non-JSON prose, which the
 * panel must classify as a typed PARSE_FAILURE.
 */
const DEFAULT_PANEL_ASSESSMENT = JSON.stringify({
  steelman: { summary: "Panel member assessment.", fidelity: 0 },
  critic: { summary: "Panel member counter.", counterargumentStrength: 1, basis: "PLAUSIBLE_COUNTER" },
  evidence: { quality: 0, relevance: 0 },
  context: { fit: 0, ambiguityFlags: [] },
  fallacy: { severity: 1, fatalFlags: [] }
});

/**
 * What a double answers a panel member's call with: one fixed assessment, or one chosen by the statement the member is
 * asked to grade (the `statement` field of its material).
 */
type PanelAnswer = string | ((statement: string) => string);

/**
 * A panel member that grades each point as its author's judge did: the same seven measures as the scripted judgement of
 * that statement. A point no judgement of this file scripted gets the default member's assessment.
 */
const MIRROR_PANEL: PanelAnswer = (statement) => {
  const judged = SCRIPTED_JUDGEMENTS.get(statement);
  if (judged === undefined) return DEFAULT_PANEL_ASSESSMENT;
  const { steelman, critic, evidence, context, fallacy } = JSON.parse(judged) as Record<string, unknown>;
  return JSON.stringify({ steelman, critic, evidence, context, fallacy });
};

function panelAssessmentDouble(fidelity: number): string {
  return JSON.stringify({
    steelman: { summary: "Panel member assessment.", fidelity },
    critic: { summary: "Panel member counter.", counterargumentStrength: 0, basis: "PLAUSIBLE_COUNTER" },
    evidence: { quality: fidelity, relevance: fidelity },
    context: { fit: fidelity, ambiguityFlags: [] },
    fallacy: { severity: 0, fatalFlags: [] }
  });
}

/**
 * L4-F10 (SYNC3-B): the model an OpenAI-compatible request asks for. The gateway
 * sends its target's PIN as `model`; an answer asserting any other model is the
 * vendor's failure (the same model under a stamped name aside), so the double below — an HONEST vendor —
 * answers with the model it was asked for. It used to assert a placeholder
 * ("test-layer/model", "model:test-layer") whatever the target was pinned to,
 * which only a gateway without the check could accept. A body naming no model is
 * answered without one, which the gateway refuses as malformed: the double never
 * guesses a model. How a relabelled answer is read is proved where the check
 * lives, `tests/unit/provider-gateway-model-identity.test.ts`.
 */
function requestedModel(body: string): string | undefined {
  try {
    const model = (JSON.parse(body) as { readonly model?: unknown }).model;
    return typeof model === "string" ? model : undefined;
  } catch {
    return undefined;
  }
}

/** One answer as a comparing judge is shown it: its fixed letter, and its words and case as one text. */
type AnswerShown = Readonly<{ letter: string; text: string }>;

/**
 * How a double answers the new grading's two calls. A comparing judge names one letter of those it was shown (in its own
 * rotated order); the default names the answer lettered A whenever it is shown, so every judge of a debate names the same
 * answer and the count is the verdict's rules, never the rotation. A test about the judges' decision names its own
 * choice (`voteFor`). An investigation reports one outcome.
 */
type NewGradingAnswers = Readonly<{
  vote: (answersShown: readonly AnswerShown[]) => string;
  investigation: "holds" | "fails" | "dead_end";
}>;
const NEW_GRADING_ANSWERS: NewGradingAnswers = Object.freeze({
  vote: (answersShown: readonly AnswerShown[]) =>
    answersShown.some((answer) => answer.letter === "A") ? "A" : answersShown[0]!.letter,
  investigation: "holds"
});

/** A judge that names the answer whose words carry `statement` (the root's own statement, which the answer states). */
function voteFor(statement: string): NewGradingAnswers {
  return Object.freeze({
    ...NEW_GRADING_ANSWERS,
    vote: (answersShown: readonly AnswerShown[]) => {
      const named = answersShown.filter((answer) => answer.text.includes(statement));
      if (named.length !== 1) throw new Error(`TEST_JUDGE_CANNOT_FIND_ONE_ANSWER: ${statement}`);
      return named[0]!.letter;
    }
  });
}

/** The answers a comparing judge's request shows, in its order (the `answers` field of its material). */
function answersShownIn(body: string): readonly AnswerShown[] {
  const field = readFramedMaterial(wirePacket(body)).fields.find((entry) => entry.name === "answers")?.content ?? "[]";
  return (JSON.parse(field) as { letter: string; answer?: unknown; case?: unknown }[])
    .map((entry) => Object.freeze({ letter: entry.letter, text: `${String(entry.answer ?? "")}\n${String(entry.case ?? "")}` }));
}

/** A v3 storyteller answer in the v4 form: no shape_id (code sets it), the reviewer's note before the long story. */
function storyV4Of(storyV3: string): string {
  const { short, why, long, reviewer_note } = JSON.parse(storyV3) as Record<string, unknown>;
  return JSON.stringify({ short, why, reviewer_note: reviewer_note ?? null, long });
}

/** A v3 checker verdict in the v4 form: the same verdict, with `misleading` false. */
function storyCheckerV4Of(checkerV3: string): string {
  const { satisfied, objection, criteria } = JSON.parse(checkerV3) as Record<string, unknown>;
  return JSON.stringify({ satisfied, misleading: false, objection, criteria });
}

async function startProviderDouble(
  contents: readonly ProviderDoubleResponse[],
  panelAssessment: PanelAnswer = DEFAULT_PANEL_ASSESSMENT,
  // A16a fix round 1: the first N panel calls this route answers fail at the transport (503).
  panelFailures = 0,
  // Part 4, P4-D: the verdict story's two answers, handed out by the request's story contract (never the queue).
  storyAnswers?: Readonly<{ storyteller: string; checker: string }>,
  // The new grading's two calls, answered by their contract like the panel (never from the queue).
  newGrading: NewGradingAnswers = NEW_GRADING_ANSWERS
): Promise<{
  endpoint: string; calls(): number; bodies(): readonly string[]; stop(): Promise<void>;
}> {
  // T9: the EVALUATOR is a class of its own. The retired CONFORMANCE and R9
  // classes stay in the vocabulary so a fixture that still scripts one is
  // dispatched rather than silently served a judgement.
  type ResponseClass = "JUDGE" | "REVIEW" | "COMPOSE" | "CONFORMANCE" | "R9" | "EVALUATOR" | "GENERAL";
  const ARGUMENT_LANGUAGE_DIRECTIVE_PATTERN = new RegExp(
    argumentLanguageDirective("\u0000")
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      // Reply language (2026-10-12): a named language is followed by ", the language of the question"; the fallback is not.
      .replace("\u0000, the language of the question", "[^.]+?"),
    "gu"
  );
  const classifyContent = (content: ProviderDoubleResponse): ResponseClass => {
    if (typeof content !== "string") return "GENERAL";
    try {
      const value = JSON.parse(content) as Record<string, unknown>;
      if ("statement" in value) return "JUDGE";
      if ("outcome" in value) return "REVIEW";
      if ("segments" in value) return "COMPOSE";
      if ("satisfied" in value) return "EVALUATOR";
      if ("conforms" in value) return "CONFORMANCE";
      if ("pass" in value) return "R9";
    } catch { /* malformed fixtures retain FIFO semantics */ }
    return "GENERAL";
  };
  const classified = contents.map((content, index) => {
    let kind = classifyContent(content);
    if (kind === "GENERAL" && typeof content !== "string") {
      for (let cursor = index + 1; cursor < contents.length && kind === "GENERAL"; cursor += 1) {
        kind = classifyContent(contents[cursor]!);
      }
      if (kind === "GENERAL" && index > 0) kind = classifyContent(contents[index - 1]!);
    }
    return { content, kind };
  });
  const pending = [...classified];
  let calls = 0;
  // codex r5 B1: EVERY inbound /chat/completions body is retained. The gateway
  // builds a content-repair packet INSIDE itself
  // (packages/providers OpenAICompatibleProviderGateway: `attemptPacket =
  // request.buildRepairPacket(...)`), so a wrapper around `ProviderGateway.call`
  // sees the FIRST attempt only. The wire is the one place every attempt —
  // initial and repaired — is visible.
  const bodies: string[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      bodies.push(body);
      const askedModel = requestedModel(body);
      let contractId: string | null = null;
      try { contractId = readFramedMaterial(wirePacket(body)).contractId; } catch { /* not a framed request */ }
      // The new grading: a comparing judge's vote and a point's investigation, by the request's contract.
      const gradingContent = contractId === COMPARING_JUDGE_CONTRACT_ID
        ? stubComparingJudgeVote(newGrading.vote(answersShownIn(body)))
        : contractId === POINT_INVESTIGATION_CONTRACT_ID ? stubPointInvestigation(newGrading.investigation) : null;
      if (gradingContent !== null) {
        calls += 1;
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          id: `new-grading-${calls}`, model: askedModel, choices: [{ message: { content: gradingContent } }]
        }));
        return;
      }
      if (storyAnswers !== undefined) {
        // A debate on the new grading tells its story with the v4 contracts: the same answers in the v4 forms.
        const storyContent = contractId === STORYTELLER_CONTRACT_ID ? storyAnswers.storyteller
          : contractId === STORY_CHECKER_CONTRACT_ID ? storyAnswers.checker
            : contractId === STORYTELLER_V4_CONTRACT_ID ? storyV4Of(storyAnswers.storyteller)
              : contractId === STORY_CHECKER_V4_CONTRACT_ID ? storyCheckerV4Of(storyAnswers.checker) : null;
        if (storyContent !== null) {
          calls += 1;
          response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
            id: `story-${calls}`, model: askedModel, choices: [{ message: { content: storyContent } }]
          }));
          return;
        }
      }
      // S-LANG: every packet's instruction now ends with the argument-language
      // directive, which NAMES the machine-consumed identifiers it protects
      // (`fatalFlags[].type`, `served_number_refs`, …). Those bare identifiers are
      // exactly what the discriminators below key on, so the directive is
      // removed from the text under test before any branch reads it — the
      // discriminators keep measuring the CONTRACT, never the directive.
      const primaryContract = ((JSON.parse(body) as {
        messages: readonly { role: string; content: string }[];
      }).messages[0]?.content ?? "").replace(ARGUMENT_LANGUAGE_DIRECTIVE_PATTERN, "");
      // J12 coherence (T3/S2-2): every M>=2 fixture below now runs a judge panel, so
      // each authored node draws one assess call per non-author maker. Those legs are
      // answered FROM THE CONTRACT and never consume `pending`, so every fixture's
      // scripted queue keeps its exact positions and its own assertions stand unchanged.
      // The member scores fidelity 0, i.e. tau 0: selection is strictly greater-than, so
      // a panel voice can never displace the author's and no fixture's tau moves.
      // W7 / V-BLIND-CONTEXT: a STRUCTURAL key, never prose. The sentence this
      // replaces was prompt text, and the ruling changed it — the branch stopped
      // matching and 23 of this file's fixtures died on a misrouted response.
      // Measured on the shipped prompts: every assessment key (`fatalFlags`,
      // `counterargumentStrength`, …) is in the JUDGE prompt too, because judge
      // embeds the whole assessment schema, so the panel is the assessment
      // WITHOUT the judge's `restatement_text` — a negative pinned by
      // `tests/unit/t03-judge-panel.test.ts`. Bare identifiers survive the JSON
      // encoding that defeats a quoted fragment (T3 N4, below).
      if (primaryContract.includes("fatalFlags") && !primaryContract.includes("restatement_text")) {
        calls += 1;
        if (panelFailures > 0) {
          panelFailures -= 1;
          response.writeHead(503, { "content-type": "application/json" })
            .end(JSON.stringify({ error: "test-layer panel transport failure" }));
          return;
        }
        const panelContent = typeof panelAssessment === "string" ? panelAssessment
          : panelAssessment(readFramedMaterial(wirePacket(body)).fields.find((field) => field.name === "statement")?.content ?? "");
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          id: `panel-assess-${calls}`,
          model: askedModel,
          choices: [{ message: { content: panelContent } }]
        }));
        return;
      }
      // T3 N4 (same defect as acceptance/ceremony.test.ts): the JUDGE discriminator must
      // be ESCAPE-SAFE — the packet reaches the wire JSON-encoded, so `"statement":`
      // arrives as \"statement\" and the old check never matched.
      // T9: `fairness_to_losers` appears in the EVALUATOR system prompt and
      // nowhere else, and it is checked BEFORE the composer discriminator
      // because an evaluator request carries the candidate statement, not the
      // segment contract. Without this the evaluator was handed whatever sat at
      // the head of the queue — a judgement — and failed its own schema.
      const requestKind: ResponseClass = primaryContract.includes("edge_bearings") ? "REVIEW"
        : primaryContract.includes("restatement_text") ? "JUDGE"
          : primaryContract.includes("fairness_to_losers") ? "EVALUATOR"
            : primaryContract.includes("conforms,findings") ? "CONFORMANCE"
              : primaryContract.includes("{pass}") ? "R9"
                : primaryContract.includes("served_number_refs") ? "COMPOSE" : "GENERAL";
      const matching = requestKind === "GENERAL" ? -1 : pending.findIndex((entry) => entry.kind === requestKind);
      const selected = pending.splice(matching < 0 ? 0 : matching, 1)[0];
      // T5/S3-1: a review response must measure exactly the edges THIS call
      // offered, so the declared policy is resolved against the live request.
      const content = selected !== undefined && requestKind === "REVIEW" && typeof selected.content === "string"
        ? withRequestDerivedBearings(selected.content, requestedReviewEdges(body))
        : selected?.content;
      calls += 1;
      if (content === undefined) {
        response.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "unexpected test call" }));
        return;
      }
      if (typeof content !== "string") {
        response.writeHead(content.status, { "content-type": "application/json" })
          .end(content.body ?? JSON.stringify({ error: "test-layer transport failure" }));
        return;
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        id: `completion-test-${calls}`, model: askedModel,
        choices: [{ message: { content } }]
      }));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("TEST_PROVIDER_ADDRESS_FAILED");
  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    calls: () => calls,
    bodies: () => bodies,
    async stop() { server.close(); await once(server, "close"); }
  };
}

const resil01Composition = JSON.stringify({ segments: [
  { segment_id: "segment:verdict", text: "The judged position survives.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
  { segment_id: "segment:research", text: "Check an independent source.", node_refs: [], served_number_refs: [] }
] });

async function executeResil01Scenario(input: {
  readonly label: string;
  readonly primary: readonly ProviderDoubleResponse[];
  readonly secondary: readonly ProviderDoubleResponse[];
  readonly depth?: number;
  readonly beforeExecute?: (context: { runId: string; workItemId: string }) => Promise<void>;
  /** Engine money rule, Task M2: the run's receipt, when a test pins its own. */
  readonly envelopeBasis?: Readonly<Record<string, unknown>>;
  /** Engine money rule, Task M2: each maker's money seam, as a hosted runner builds one per call (B9: with the wall's application). */
  readonly primaryCostEnvelope?: (runId: string, phase: CostEnvelopePhase, sharedWall: SharedWallApplication) => ProviderCostEnvelopeSeam;
  readonly secondaryCostEnvelope?: (runId: string, phase: CostEnvelopePhase, sharedWall: SharedWallApplication) => ProviderCostEnvelopeSeam;
  /** Engine money rule, Task M3: settings a test adds on top of the scenario's own. */
  readonly settings?: Partial<WalkingSkeletonSettings>;
  /** Engine money rule, Task M3: every request each maker's gateway is handed, before the seam. */
  readonly observe?: (maker: "primary" | "secondary", request: ProviderCallRequest) => void;
  /** How both makers answer a panel member's call (the default member's assessment unless a test chooses). */
  readonly panel?: PanelAnswer;
  /** `OLDER_GRADING`: admitted without the new grading's receipt members (a test about that grading itself). */
  readonly grading?: OlderGrading;
  /** How each maker's double answers the new grading's calls (its comparing judge's vote above all). */
  readonly primaryGrading?: NewGradingAnswers;
  readonly secondaryGrading?: NewGradingAnswers;
}) {
  const primary = await startProviderDouble(input.primary, input.panel, 0, undefined, input.primaryGrading);
  const secondary = await startProviderDouble(input.secondary, input.panel, 0, undefined, input.secondaryGrading);
  const observed = (maker: "primary" | "secondary", gateway: ProviderGateway): ProviderGateway => input.observe === undefined
    ? gateway
    : { call: (request) => { input.observe!(maker, request); return gateway.call(request); } };
  try {
    const question = `${input.label}-${digitsOnlyId()}`;
    const depth = input.depth ?? 1;
    const runId = await createRun(question, 100, 2, depth, `asker:${question}`,
      input.envelopeBasis ?? fixtureReceipt(100, 2, Math.min(depth, 5), input.grading === OLDER_GRADING ? OLDER_GRADING : "NEW"));
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `${input.label}:${runId}`
    });
    await input.beforeExecute?.({ runId, workItemId });
    const runRepository = new RunRepository(database.pool);
    const runner = new WalkingSkeletonRunner(runnerPool, observed("primary", createPostgresProviderGateway(runnerPool, {
      endpoint: primary.endpoint, model: "test-layer/primary-model", maker: "primary-test-maker",
      ...(input.primaryCostEnvelope === undefined ? {} : { buildCostEnvelopeSeam: input.primaryCostEnvelope })
    })), {
      ...runnerSettings(),
      // The runner's maker is its primary gateway's, as main.ts builds both from one provider target.
      maker: "primary-test-maker",
      claimMs: 1_204_000,
      runDeathPolicy: { cooldownMs: 600_000, finalRetryAttempts: 1, maxCooldownHoldsPerRun: 2 },
      hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
      holdRecorder: {
        countCooldownHolds: (candidateRunId) => runRepository.countCooldownHolds(candidateRunId),
        record: (event) => runRepository.recordRunLifecycleEvent({
          runId: event.runId,
          kind: event.kind,
          value: {
            state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
            hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
            transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
          }
        }),
        wait: async () => undefined
      },
      critique: {
        provider: observed("secondary", createPostgresProviderGateway(runnerPool, {
          endpoint: secondary.endpoint, model: "test-layer/secondary-model", maker: "secondary-test-maker",
          ...(input.secondaryCostEnvelope === undefined ? {} : { buildCostEnvelopeSeam: input.secondaryCostEnvelope })
        })),
        providerRef: "provider:test-layer:secondary",
        maker: "secondary-test-maker"
      },
      scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
      ...input.settings
    });
    let result: Awaited<ReturnType<WalkingSkeletonRunner["executeWorkItem"]>> | null = null;
    let error: unknown = null;
    try {
      result = await runner.executeWorkItem(workItemId);
    } catch (candidate) {
      error = candidate;
    }
    const answer = result?.kind === "COMPLETED"
      ? await new ServeRepository(database.pool).readAnswerProjection(result.answerId, `asker:${question}`)
      : null;
    const lifecycle = await database.pool.query<{
      kind: string;
      state: string;
      call_site_key: string;
      attempts_spent: number;
      planned_leg_count: number;
    }>(
      `SELECT kind, value_json->>'state' AS state,
              value_json->>'call_site_key' AS call_site_key,
              (value_json->>'attempts_spent')::integer AS attempts_spent,
              (value_json->>'planned_leg_count')::integer AS planned_leg_count
       FROM core.run_progress_event
       WHERE run_id=$1 AND kind IN ('node.retrying', 'ledger.could_not_do')
       ORDER BY at_seq`,
      [runId]
    );
    return {
      runId, workItemId, result, error, answer, lifecycle: lifecycle.rows,
      snapshot: await new GraphRepository(database.pool).materialiseSnapshot(runId),
      primaryCalls: primary.calls(), secondaryCalls: secondary.calls(),
      // Every request body the planned maker received, a repair's included (codex r5 B1: only the wire shows them).
      primaryBodies: primary.bodies()
    };
  } finally {
    await secondary.stop();
    await primary.stop();
  }
}

/**
 * codex r4 B1 · THE PROVIDER BOUNDARY, RETAINED.
 *
 * `ProviderGateway` is a one-method interface and the runner takes it in its
 * constructor, so wrapping it observes the EXACT `ProviderCallRequest` the
 * runner hands over — `packet.messages` before any encoding. Nothing here reads
 * source text, which is the whole point: the four previous guards inspected the
 * code that BUILDS the request instead of watching the request, and each one
 * was satisfiable by code that sends something else.
 */
function recordingRunner(endpoint: string, settings = runnerSettings()): {
  readonly runner: WalkingSkeletonRunner;
  readonly evaluatorCalls: readonly ProviderCallRequest[];
  /** W10/F3: the SYNTHESIZER half of the same boundary, recorded the same way. */
  readonly synthesizerCalls: readonly ProviderCallRequest[];
  /**
   * Patch follow-up (2026-10-12): each time the gateway called an EVALUATOR request's own repair builder (the full
   * re-ask). The patch request is built inside the gateway, so it never appears here.
   */
  readonly evaluatorRepairBuilds: readonly Readonly<{ parseStatus: string; parseError: string }>[];
} {
  const evaluatorCalls: ProviderCallRequest[] = [];
  const synthesizerCalls: ProviderCallRequest[] = [];
  const evaluatorRepairBuilds: Readonly<{ parseStatus: string; parseError: string }>[] = [];
  const inner = createPostgresProviderGateway(runnerPool, {
    endpoint, model: "test-layer/model", maker: "test-layer"
  });
  const gateway: ProviderGateway = {
    call: async (request) => {
      if (request.role === "EVALUATOR") evaluatorCalls.push(request);
      if (request.role === "SYNTHESIZER") synthesizerCalls.push(request);
      const build = request.buildRepairPacket;
      return inner.call(request.role !== "EVALUATOR" || build === undefined ? request : {
        ...request,
        buildRepairPacket: (rejected) => {
          evaluatorRepairBuilds.push(rejected);
          return build(rejected);
        }
      });
    }
  };
  return {
    runner: new WalkingSkeletonRunner(runnerPool, gateway, settings),
    evaluatorCalls,
    synthesizerCalls,
    evaluatorRepairBuilds
  };
}

function runnerWithEndpoint(endpoint: string, settings = runnerSettings()): WalkingSkeletonRunner {
  return new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
    endpoint, model: "test-layer/model", maker: "test-layer"
  }), settings);
}

/**
 * The two ask-admission pools main.ts passes to PostgresAskApplication (`serverAskAdmissionPool`,
 * `legacyAskAdmissionPool`). In superuser mode every field is the one harness pool, which the application's
 * separate-pools check refuses, so there the harness facades stand in for them, as at base.
 */
function askAdmissionPools(pools: ApiTestPools): Readonly<{ server: Pool; legacy: Pool }> {
  return pools.serverAskAdmission === pools.contentProvision || pools.legacyAskAdmission === pools.runtime
    ? createTestAskAdmissionPoolFacades(pools.runtime)
    : Object.freeze({ server: pools.serverAskAdmission, legacy: pools.legacyAskAdmission });
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  apiPools = await apiTestPools(database, import.meta.url);
  runnerPool = await runnerPoolOrSuperuser(database);
});

afterAll(async () => {
  // Login mode only: the dev logins' pools (provisioned once by apiTestPools) end before the cluster stops.
  if (database !== undefined && apiPools !== undefined && apiPools.runtime !== database.pool) {
    await (await provisionRlsLogins(database)).end();
  }
  await database?.stop();
});

describe("S-LANG argument language persistence", () => {
  it("stores Romanian detected from question_line through PostgresAskApplication.submit", async () => {
    // Upload check Task 7: a signed-in person's ask, the path the site serves. A legacy ask's admission inserts
    // core.run on the API's runtime login, which migration 0040 no longer allows, so on the product's own logins it
    // cannot admit. A person's run is encrypted, so the API's runtime pool carries the person's content cipher: a
    // pool of this test's own (main.ts's wiring in login mode, a second superuser pool otherwise), so the file's
    // shared pools stay as they are.
    // Everything after the seed pool is made sits inside the try, so a failing setup still ends it and releases the owner.
    const seed = createPool(database.connectionString, { max: 4 });
    let owner: Awaited<ReturnType<typeof provisionStoryEncryptedOwner>> | undefined;
    let runId: string | undefined;
    try {
      owner = await provisionStoryEncryptedOwner(seed);
      const loginMode = apiPools.runtime !== database.pool;
      const runtime = loginMode
        ? shareContentCipher(seed, (await apiTestPools(database, import.meta.url, {
          runtime: (await provisionRlsLogins(database)).url("DATABASE_URL")
        })).runtime)
        : seed;
      const { userId, ownerRef } = owner;
      const session = Object.freeze({
        asker_id: `owner:${ownerRef}`, session_id: owner.sessionId, caller_scope: "ASKER" as const,
        ownership_provenance: "server_session" as const, provisional_identity_model: false as const
      });
      const panel = PLAN_TIER_ROSTERS.free.map((modelId, index) => Object.freeze({
        provider_ref: `provider:slang:${String(index + 1)}`,
        maker: `maker:slang:${String(index + 1)}`,
        model_id: modelId,
        probe_evidence_ref: randomUUID(),
        probed_at: "2026-09-22T00:00:00.000Z"
      }));
      const settings: RunCreationSettings = {
        strangerSampleRate: 0,
        registerVersion: 1,
        releaseKey: TEST_RELEASE_KEY,
        batteryVersion: "slang-test",
        settlementWatchHandle: "slang-test",
        resolveDiscoveredPanel: async () => panel,
        resolveEnvelopeBasis: async ({ panelSize }) => fixtureStructuralCeiling(12, panelSize, 1),
        resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({
          effectiveRiskTier,
          tierSource: tierSource as "ASKER" | "MACHINE_DEFAULT" | "DEPLOYMENT_POLICY",
          tierProvenanceRef
        })
      };
      const application = new PostgresAskApplication(
        runtime,
        { dispatch: async () => undefined },
        settings,
        undefined,
        apiPools.contentProvision,
        askAdmissionPools(apiPools)
      );
      const ask: AskRequest = {
        question_line: "Ar trebui ca România să investească mai mult în transportul public, deoarece orașele au nevoie de aer mai curat.",
        risk_tier: "casual",
        tier_source: "ASKER",
        tier_provenance_ref: "asker-declaration:slang",
        composition_budget_tier: "low",
        depth_params: { depth: 1 },
        decision_scope: "S-LANG integration test",
        as_of: "2026-09-22T00:00:00.000Z",
        steering_presets: [],
        plan_tier: "free",
        steering_annotations: []
      };
      const accepted = await application.submit(ask, session, { kind: "server", userId, ownerRef });
      runId = accepted.run_ref;
      const stored = await database.pool.query<{
        argument_language_tag: string;
        argument_language_name: string;
      }>(
        `SELECT argument_language_tag,argument_language_name
         FROM core.run WHERE run_id=$1`,
        [accepted.run_ref]
      );
      expect(stored.rows[0]).toEqual({
        argument_language_tag: "ro",
        argument_language_name: "Romanian"
      });
    } finally {
      if (runId !== undefined) await database.pool.query("DELETE FROM core.work_item WHERE run_id=$1", [runId]);
      await seed.end();
      if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
    }
  });
});

describe("BUG-01 content-rejection retry accounting", () => {
  it("DR-184 C-2 crosses the real provider boundary after the in-run review key is exhausted", async () => {
    const question = `dr184-c2-real-boundary-${digitsOnlyId()}`;
    const { runId, workItemId } = await createRunnerWork(question);
    const contractHash = "contract:dr184-c2-real-boundary";
    const nodeId = "node:dr184-c2-real-boundary";
    const invocationId = "invocation:dr184-c2-real-boundary";
    const inRunKey = `JUDGE:review:${nodeId}`;
    const expectedCatchUpKey = `JUDGE:review:catch-up:${invocationId}:${nodeId}`;
    const provider = await startProviderDouble([
      { status: 503 }, { status: 503 }, { status: 503 },
      reviewDouble("agree", "The catch-up crossed the real relay boundary.")
    ]);
    try {
      const gateway = createPostgresProviderGateway(runnerPool, {
        endpoint: provider.endpoint, model: "test-layer/model", maker: "test-layer:reviewer"
      });
      const request = {
        runId, subjectItemId: workItemId, role: "JUDGE" as const, lane: "served" as const,
        bound: { maxAttempts: 3, tokenCeiling: 256, deadlineMs: 5_000 },
        contractHash, providerRef: "provider:test-layer:reviewer",
        // RUN1 round 4: a packet the shipped frame builder made — the door
        // refuses a hand-built one PROMPT_FRAME_ABSENT before any attempt, and
        // this case counts attempts that REACH the provider.
        packet: framedFixturePacket("Review an existing debate node")
      };

      await expect(gateway.call({ ...request, callSiteKey: inRunKey }))
        .rejects.toMatchObject({ attempts: 3 });
      expect(provider.calls()).toBe(3);
      await expect(gateway.call({ ...request, callSiteKey: inRunKey }))
        .rejects.toMatchObject({ code: "CALL_BUDGET_EXHAUSTED" });
      expect(provider.calls()).toBe(3);

      const catchUpKey = reviewCatchUpCallSiteKey(invocationId, nodeId);
      await expect(gateway.call({ ...request, callSiteKey: catchUpKey })).resolves.toMatchObject({
        content: expect.stringContaining("catch-up crossed")
      });
      expect(provider.calls()).toBe(4);
      expect(await new LedgerRepository(database.pool).countModelAttempts({
        runId, workItemId, contractHash, callSiteKey: inRunKey
      })).toBe(3);
      expect(await new LedgerRepository(database.pool).countModelAttempts({
        runId, workItemId, contractHash, callSiteKey: expectedCatchUpKey
      })).toBe(1);
      expect(await new BudgetRepository(database.pool).countRunModelAttempts(runId)).toBe(4);
    } finally {
      await provider.stop();
      await new WorkItemRepository(database.pool).recordTerminalFailure({
        runId, workItemId, reason: "TEST_LAYER:DR184_C2_COMPLETE"
      });
    }

    const ceilingQuestion = `dr184-c2-pinned-ceiling-${digitsOnlyId()}`;
    const ceilingRunId = await createRun(ceilingQuestion, 2);
    const ceilingWorkItemId = await new WorkItemRepository(database.pool).enqueue({
      runId: ceilingRunId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${ceilingQuestion}`
    });
    const ceilingProvider = await startProviderDouble([{ status: 503 }, { status: 503 }]);
    try {
      const ceilingGateway = createPostgresProviderGateway(runnerPool, {
        endpoint: ceilingProvider.endpoint, model: "test-layer/model", maker: "test-layer:reviewer"
      });
      const ceilingRequest = {
        runId: ceilingRunId, subjectItemId: ceilingWorkItemId,
        callSiteKey: "JUDGE:review:ceiling-seed", role: "JUDGE" as const, lane: "served" as const,
        bound: { maxAttempts: 2, tokenCeiling: 256, deadlineMs: 5_000 },
        contractHash, providerRef: "provider:test-layer:reviewer",
        packet: framedFixturePacket("Review an existing debate node")
      };
      await expect(ceilingGateway.call(ceilingRequest)).rejects.toMatchObject({ attempts: 2 });
      expect(ceilingProvider.calls()).toBe(2);
      await expect(ceilingGateway.call({
        ...ceilingRequest,
        callSiteKey: `JUDGE:review:catch-up:${invocationId}:ceiling-node`
      })).rejects.toMatchObject({ code: "RUN_COST_ENVELOPE_EXHAUSTED" });
      expect(ceilingProvider.calls()).toBe(2);
    } finally {
      await ceilingProvider.stop();
      await new WorkItemRepository(database.pool).recordTerminalFailure({
        runId: ceilingRunId, workItemId: ceilingWorkItemId, reason: "TEST_LAYER:DR184_C2_CEILING_COMPLETE"
      });
    }
  });

  // DL4-F3 (delta audit, closes L4-F8's residual): the run-wide ceiling is re-checked before
  // EVERY attempt of the gateway's own retry loop, not once per call. A run pinned to one
  // model attempt, asked with a per-call bound of three against a provider that always
  // fails, must stop after the first attempt with the run's refusal - never spend two more.
  it("DL4-F3 re-checks the pinned run ceiling before every retry inside one gateway call", async () => {
    const question = `dl4-f3-per-attempt-ceiling-${digitsOnlyId()}`;
    const runId = await createRun(question, 1);
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
    });
    const provider = await startProviderDouble([{ status: 503 }, { status: 503 }, { status: 503 }]);
    try {
      const gateway = createPostgresProviderGateway(runnerPool, {
        endpoint: provider.endpoint, model: "test-layer/model", maker: "test-layer:reviewer",
        sleepImplementation: async () => undefined
      });
      await expect(gateway.call({
        runId, subjectItemId: workItemId,
        callSiteKey: "JUDGE:review:dl4-f3", role: "JUDGE" as const, lane: "served" as const,
        bound: { maxAttempts: 3, tokenCeiling: 256, deadlineMs: 5_000 },
        contractHash: "contract:dl4-f3", providerRef: "provider:test-layer:reviewer",
        packet: framedFixturePacket("Review an existing debate node")
      })).rejects.toMatchObject({ code: "RUN_COST_ENVELOPE_EXHAUSTED" });
      expect(provider.calls()).toBe(1);
      expect(await new BudgetRepository(database.pool).countRunModelAttempts(runId)).toBe(1);
    } finally {
      await provider.stop();
      await new WorkItemRepository(database.pool).recordTerminalFailure({
        runId, workItemId, reason: "TEST_LAYER:DL4_F3_COMPLETE"
      });
    }
  });

  it("T11/T13 charges every rejected attempt while terminal execution counts only the accepted attempt", async () => {
    const question = `bug01-accounting-${digitsOnlyId()}`;
    const { runId, workItemId } = await createRunnerWork(question);
    const provider = await startProviderDouble(["rejected-one", "rejected-two", "accepted-three"]);
    try {
      const gateway = createPostgresProviderGateway(runnerPool, {
        endpoint: provider.endpoint, model: "test-layer/model", maker: "test-layer"
      });
      const result = await gateway.call({
        runId, subjectItemId: workItemId, callSiteKey: "JUDGE", role: "JUDGE", lane: "served",
        bound: { maxAttempts: 3, tokenCeiling: 64, deadlineMs: 5_000 },
        contractHash: "contract:bug01-accounting", providerRef: "provider:test-layer",
        packet: framedFixturePacket("test-layer accounting fixture"),
        classifyContent: (content) => content === "accepted-three"
          ? { parseStatus: "PARSED", parseError: null }
          : { parseStatus: "SCHEMA_FAILED", parseError: `schema:${content}` }
      });
      expect(result.content).toBe("accepted-three");
      expect(await new BudgetRepository(database.pool).countRunModelAttempts(runId)).toBe(3);
      expect(await new LedgerRepository(database.pool).countModelAttempts({
        runId, workItemId, contractHash: "contract:bug01-accounting", callSiteKey: "JUDGE"
      })).toBe(3);
      const facts = await readTerminalRecordedFacts(database.pool, runId);
      expect(facts.ledger.judgeCallCount).toBe(1);
      const outcomes = await database.pool.query<{ outcome: string; parse_status: string }>(
        `SELECT entry.outcome, artifact.parse_status
         FROM ledger.ledger_entry AS entry
         JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
         WHERE entry.run_id = $1 AND entry.call_site_key = 'JUDGE'
         ORDER BY entry.sequence`,
        [runId]
      );
      expect(outcomes.rows).toEqual([
        { outcome: "FAILED", parse_status: "SCHEMA_FAILED" },
        { outcome: "FAILED", parse_status: "SCHEMA_FAILED" },
        { outcome: "OK", parse_status: "PARSED" }
      ]);
    } finally {
      await provider.stop();
      await new WorkItemRepository(database.pool).recordTerminalFailure({
        runId, workItemId, reason: "TEST_LAYER:BUG01_ACCOUNTING_COMPLETE"
      });
    }
  });

  it("T12 exposes the last rejected artifact to the redelivery exhaustion check", async () => {
    const question = `bug01-exhaustion-${digitsOnlyId()}`;
    const { runId, workItemId } = await createRunnerWork(question);
    const provider = await startProviderDouble(["rejected-one", "rejected-two", "rejected-three"]);
    const ledger = new LedgerRepository(database.pool);
    try {
      const gateway = createPostgresProviderGateway(runnerPool, {
        endpoint: provider.endpoint, model: "test-layer/model", maker: "test-layer"
      });
      await expect(gateway.call({
        runId, subjectItemId: workItemId, callSiteKey: "JUDGE:retry", role: "JUDGE", lane: "served",
        bound: { maxAttempts: 3, tokenCeiling: 64, deadlineMs: 5_000 },
        contractHash: "contract:bug01-exhaustion", providerRef: "provider:test-layer",
        packet: framedFixturePacket("test-layer exhaustion fixture"),
        classifyContent: (content) => ({ parseStatus: "SCHEMA_FAILED", parseError: `schema:${content}` })
      })).rejects.toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 3 });
      const exhausted = await ledger.findExhaustedModelAttempt({
        runId, workItemId, contractHash: "contract:bug01-exhaustion", maxAttempts: 3
      });
      expect(exhausted).toEqual(expect.objectContaining({ artifactRef: expect.any(String) }));
      const last = await database.pool.query<{ raw_artifact_ref: string }>(
        `SELECT raw_artifact_ref FROM ledger.ledger_entry
         WHERE run_id = $1 AND subject_item_id = $2 AND call_site_key = 'JUDGE:retry'
         ORDER BY sequence DESC LIMIT 1`,
        [runId, workItemId]
      );
      expect(exhausted?.artifactRef).toBe(last.rows[0]!.raw_artifact_ref);
    } finally {
      await provider.stop();
      await new WorkItemRepository(database.pool).recordTerminalFailure({
        runId, workItemId, reason: "TEST_LAYER:BUG01_EXHAUSTION_COMPLETE"
      });
    }
  });
});

describe("LOAD-01 run projection ownership boundary", () => {
  it("projects a freshly accepted zero-work-item run as QUEUED", async () => {
    const askerId = `asker:bug02-zero:${randomUUID()}`;
    const runId = await createRun("bug02-zero-work-items", 10, 1, 1, askerId);
    await expect(new RunRepository(database.pool).readLoadingProjection(runId, askerId)).resolves.toMatchObject({
      state: "QUEUED"
    }); // MUT-BUG02-B8-ZERO-WORK-ELSE: report a fresh run as RUNNING -> RED.
  });

  it("projects a claimed work item as RUNNING and an all-DONE run as SETTLED", async () => {
    const askerId = `asker:bug02:${randomUUID()}`;
    const runId = await createRun("bug02-honest-loading-state", 10, 1, 1, askerId);
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId,
      batteryRowId: "Q1",
      nodeSet: [],
      commandKey: `bug02:${runId}:Q1`
    });
    const repository = new RunRepository(database.pool);

    await database.pool.query(
      `UPDATE core.work_item
       SET state = 'CLAIMED', claimed_by = 'worker:bug02', claim_deadline = clock_timestamp() + interval '1 hour'
       WHERE work_item_id = $1`,
      [workItemId]
    );
    await expect(repository.readLoadingProjection(runId, askerId)).resolves.toMatchObject({
      state: "RUNNING"
    }); // MUT-BUG02-CLAIMED-CASE: return CLAIMED for an executing item -> RED.

    await database.pool.query(
      `UPDATE core.work_item
       SET state = 'DONE', claimed_by = NULL, claim_deadline = NULL
       WHERE work_item_id = $1`,
      [workItemId]
    );
    await expect(repository.readLoadingProjection(runId, askerId)).resolves.toMatchObject({
      state: "SETTLED"
    }); // MUT-BUG02-SETTLED-INTEGRATION: fall through to eternal RUNNING -> RED.
  });

  it("T17/T18 persists typed hold events in order and self-expires HOLDING on real PostgreSQL", async () => {
    const identity=testHttpIdentity(`resil01-${randomUUID()}`);
    await persistHttpIdentity(identity,"resil01");
    const askerId = `asker:historical:${randomUUID()}`;
    const runId = await createRun(`resil01-holding-${digitsOnlyId()}`, 10, 1, 1, askerId);
    await database.pool.query("SELECT core.append_run_ownership_event($1,$2)",[
      runId,identity.authenticated.ownerRef
    ]);
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `resil01:${runId}:Q1`
    });
    await database.pool.query(
      `UPDATE core.work_item SET state='CLAIMED', claimed_by='worker:resil01',
       claim_deadline=clock_timestamp() + interval '1 hour' WHERE work_item_id=$1`,
      [workItemId]
    );
    const repository = new RunRepository(database.pool);
    const future = new Date(Date.now() + 600_000).toISOString();
    const common = {
      call_site_key: "JUDGE:critic:root0:r1:p0", parent_node_ref: randomUUID(), hold_ms: 600_000,
      attempts_spent: 3, transport_outcome: "FAILED", planned_leg_count: 3
    } as const;
    await repository.recordRunLifecycleEvent({
      runId, kind: "node.retrying", value: { ...common, state: "COOLDOWN_HOLD", hold_until: future }
    });
    await expect(repository.readLoadingProjection(runId, {
      ownerRef:identity.authenticated.ownerRef,legacyAskerId:null
    })).resolves.toMatchObject({
      state: "HOLDING", holdUntil: new Date(future)
    });

    const application = new PostgresAskApplication(
      apiPools.runtime,{} as never,{ releaseKey: TEST_RELEASE_KEY, registerVersion: 1 } as never,undefined,
      apiPools.contentProvision,askAdmissionPools(apiPools)
    );
    const api = buildApi({
      application,
      sessions:testSessionApplication([identity]),allowedOrigin:TEST_APP_ORIGIN,
      // Live run events (2026-10-11): this run is still RUNNING, so the stream would follow it; a
      // zero life ends it right after the replay this test reads.
      runEventTail:{ maxLifeMs:0 }
    });
    try {
      const response = await api.inject({
        method: "GET", url: `/v1/runs/${encodeURIComponent(runId)}/events`,
        headers:testSessionHeaders(identity)
      });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("event: node.retrying");
      expect(response.body).toContain('"state":"COOLDOWN_HOLD"');
      expect(response.body).toContain(`"hold_until":"${future}"`);
    } finally {
      await api.close();
    }

    await repository.recordRunLifecycleEvent({
      runId, kind: "node.retrying", value: {
        ...common, state: "COOLDOWN_HOLD", hold_until: new Date(Date.now() - 1_000).toISOString()
      }
    });
    await expect(repository.readLoadingProjection(runId, {
      ownerRef:identity.authenticated.ownerRef,legacyAskerId:null
    })).resolves.toMatchObject({
      state: "RUNNING", holdUntil: null
    });
    expect(await repository.countCooldownHolds(runId)).toBe(2);
  });

  it("prioritizes FAILED, CLAIMED and READY behavior before the all-DONE terminal arm", async () => {
    const askerId = `asker:bug02-priority:${randomUUID()}`;
    const runId = await createRun("bug02-projection-priority", 10, 1, 1, askerId);
    const work = new WorkItemRepository(database.pool);
    const first = await work.enqueue({
      runId,
      batteryRowId: "Q1",
      nodeSet: [],
      commandKey: `bug02:${runId}:priority:1`
    });
    const second = await work.enqueue({
      runId,
      batteryRowId: "Q2",
      nodeSet: [],
      commandKey: `bug02:${runId}:priority:2`
    });
    const repository = new RunRepository(database.pool);

    await expect(repository.readLoadingProjection(runId, askerId)).resolves.toMatchObject({ state: "QUEUED" });
    await database.pool.query(
      `UPDATE core.work_item
       SET state = 'CLAIMED', claimed_by = 'worker:bug02', claim_deadline = clock_timestamp() + interval '1 hour'
       WHERE work_item_id = $1`,
      [first]
    );
    await expect(repository.readLoadingProjection(runId, askerId)).resolves.toMatchObject({ state: "RUNNING" });
    await work.recordTerminalFailure({ runId, workItemId: second, reason: "TEST_LAYER:BUG02_FAILED_PRIORITY" });
    await expect(repository.readLoadingProjection(runId, askerId)).resolves.toMatchObject({ state: "FAILED" });
    // MUT-BUG02-PROJECTION-ARM-ORDER: weaken any earlier arm or settle mixed states -> RED.
  });

  it("returns 401 to anonymous callers and 404 to a foreign asker", async () => {
    const ownerIdentity=testHttpIdentity(`load01-owner-${randomUUID()}`);
    const foreignIdentity=testHttpIdentity(`load01-foreign-${randomUUID()}`);
    await persistHttpIdentity(ownerIdentity,"load01-owner");
    await persistHttpIdentity(foreignIdentity,"load01-foreign");
    const ownerAskerId = `asker:historical:${randomUUID()}`;
    const runId = await createRun("load01-owned-loading-run", 10, 1, 1, ownerAskerId);
    await database.pool.query("SELECT core.append_run_ownership_event($1,$2)",[
      runId,ownerIdentity.authenticated.ownerRef
    ]);
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId,
      batteryRowId: "Q1",
      nodeSet: [],
      commandKey: `load01:${runId}:Q1`
    });
    // R21: the repository the readRun fake reads through, inside the request, is the API's runtime pool.
    const repository = new RunRepository(apiPools.runtime);
    const readRun: AskApplication["readRun"] = async (candidateRunId, _session, ownership) => {
      const run = await repository.readLoadingProjection(candidateRunId, ownership);
      return run === null ? null : {
        run_ref: run.runRef,
        question_line: run.questionLine,
        state: run.state,
        terminal_reason: run.terminalReason,
        hold_until: run.holdUntil?.toISOString() ?? null
      };
    };
    const application = {
      readRun
    } as unknown as AskApplication;
    const api = buildApi({
      application,
      sessions:testSessionApplication([ownerIdentity]),allowedOrigin:TEST_APP_ORIGIN
    });
    const foreignApi = buildApi({
      application,
      sessions:testSessionApplication([foreignIdentity]),allowedOrigin:TEST_APP_ORIGIN
    });
    try {
      const anonymous = await api.inject({ method: "GET", url: `/v1/runs/${encodeURIComponent(runId)}` });
      expect(anonymous.statusCode).toBe(401);

      const foreign = await foreignApi.inject({
        method: "GET",
        url: `/v1/runs/${encodeURIComponent(runId)}`,
        headers:testSessionHeaders(foreignIdentity)
      });
      expect(foreign.statusCode).toBe(404);

      const owner = await api.inject({
        method: "GET",
        url: `/v1/runs/${encodeURIComponent(runId)}`,
        headers:testSessionHeaders(ownerIdentity)
      });
      expect(owner.statusCode).toBe(200);
      expect(owner.json()).toMatchObject({ run_ref: runId, state: "QUEUED" });
    } finally {
      await new WorkItemRepository(database.pool).recordTerminalFailure({
        runId,
        workItemId,
        reason: "TEST_FIXTURE_CLEANUP"
      });
      await foreignApi.close();
      await api.close();
    }
  });
});

describe("BUG-03 asker-scoped debates index", () => {
  it("lists open owner runs honestly and excludes foreign or already-served runs", async () => {
    const servedQuestion = `bug03-served-${digitsOnlyId()}`;
    const ownerAskerId = `asker:${servedQuestion}`;
    const servedWork = await createRunnerWork(servedQuestion);
    const provider = await startProviderDouble([
      JSON.stringify({ statement: "A served test-layer answer.", way_of_knowing: "REASONING",
        locator: null, restatement_text: "A served test-layer answer.", restatement_status: "PASS", value_laden: false,
        steelman: { summary: "A served test-layer answer.", fidelity: 0.72 }, critic: { summary: "A test-layer counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
        evidence: { quality: 0.72, relevance: 0.72 }, context: { fit: 0.72, ambiguityFlags: [] }, fallacy: { severity: 0.28, fatalFlags: [] } }),
      JSON.stringify({ segments: [
        { segment_id: "segment:verdict", text: "A served test-layer answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
        { segment_id: "segment:research", text: "Check a test-layer source.", node_refs: [], served_number_refs: [] }
      ] }),
      evaluatorSatisfied()
    ]);
    try {
      const served = await runnerWithEndpoint(provider.endpoint).executeWorkItem(servedWork.workItemId);
      if (served.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      const runningRunId = await createRun(`bug03-running-${digitsOnlyId()}`, 10, 1, 1, ownerAskerId);
      const runningWorkItemId = await new WorkItemRepository(database.pool).enqueue({
        runId: runningRunId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: `bug03:${runningRunId}:running`
      });
      await database.pool.query(
        `UPDATE core.work_item
         SET state = 'CLAIMED', claimed_by = 'worker:bug03', claim_deadline = clock_timestamp() + interval '1 hour'
         WHERE work_item_id = $1`,
        [runningWorkItemId]
      );

      const failedRunId = await createRun(`bug03-failed-${digitsOnlyId()}`, 10, 1, 1, ownerAskerId);
      const failedWork = new WorkItemRepository(database.pool);
      const failedWorkItemId = await failedWork.enqueue({
        runId: failedRunId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: `bug03:${failedRunId}:failed`
      });
      await failedWork.recordTerminalFailure({
        runId: failedRunId,
        workItemId: failedWorkItemId,
        reason: "TEST_LAYER:BUG03_TERMINAL_FAILURE"
      });

      const foreignRunId = await createRun(`bug03-foreign-${digitsOnlyId()}`, 10, 1, 1, `asker:foreign:${randomUUID()}`);
      const index = await new ServeRepository(database.pool).readAnswerIndex(ownerAskerId, 10, 0);

      expect(index.total).toBe(3);
      expect(index.items).toEqual([
        expect.objectContaining({ answer_id: served.answerId, run_ref: servedWork.runId })
      ]);
      expect(index.open_runs).toEqual([
        expect.objectContaining({
          run_ref: failedRunId,
          state: "FAILED",
          terminal_reason: "TEST_LAYER:BUG03_TERMINAL_FAILURE"
        }),
        expect.objectContaining({ run_ref: runningRunId, state: "RUNNING", terminal_reason: null })
      ]);
      expect(index.open_runs.map((run) => run.run_ref)).not.toContain(foreignRunId);
      expect(index.open_runs.map((run) => run.run_ref)).not.toContain(servedWork.runId);
      expect(index.items.length + index.open_runs.length).toBeLessThanOrEqual(index.limit);
      // MUT-BUG03-DROP-OPEN-READ: remove the open-run projection -> RED.
      // MUT-BUG03-FOREIGN-LEAK-BOTH-GUARDS: remove both asker guards -> RED.
      // MUT-BUG03-SERVED-DUPLICATE: remove NOT EXISTS serve.answer -> RED.
      // MUT-BUG03-FAILED-REASON: erase terminal_reason -> RED.
    } finally {
      await provider.stop();
    }
  });

  it("keeps a newer in-flight run on page one when served answers exceed HOME_PAGE_SIZE", async () => {
    const ownerAskerId = `asker:bug04-ordering:${randomUUID()}`;
    const servedFixtureCount = HOME_PAGE_SIZE + 1;

    for (let fixtureIndex = 0; fixtureIndex < servedFixtureCount; fixtureIndex += 1) {
      const label = `bug04-served-${fixtureIndex}-${digitsOnlyId()}`;
      const runId = await createRun(label, 10, 1, 1, ownerAskerId);
      const carriers = await database.pool.query<{ work_item_id: string; fact_bundle_id: string }>(
        `WITH work AS (
           INSERT INTO core.work_item (
             run_id, battery_row_id, node_set, command_key, state, created_at_seq
           ) VALUES ($1,'Q1','[]'::jsonb,$2,'READY',ledger.allocate_sequence())
           RETURNING work_item_id
         ), bundle AS (
           INSERT INTO serve.fact_bundle (run_id, facts, residual_objections, content_hash, version)
           VALUES ($1,'[]'::jsonb,'[]'::jsonb,$3,1)
           RETURNING fact_bundle_id
         ) SELECT work_item_id, fact_bundle_id FROM work CROSS JOIN bundle`,
        [runId, `bug04:${label}`, `hash:${label}`]
      );
      const answer = await database.pool.query<{ answer_id: string }>(
        `INSERT INTO serve.answer (
           answer_version, run_id, work_item_id, terminal, serve_state, verdict_state,
           answer_form, condition_marks, fact_bundle_id, sealed_at_seq,
           reversal_point, builds_on_previous, badges
         ) VALUES (
           1,$1,$2,'SERVED','COMPOSED','SUPPORTED','{}'::jsonb,'[]'::jsonb,$3,
           ledger.allocate_sequence(),$4,'{"value":false,"answer_ref":null}'::jsonb,'[]'::jsonb
         ) RETURNING answer_id`,
        [runId, carriers.rows[0]!.work_item_id, carriers.rows[0]!.fact_bundle_id, `test-layer:${label}`]
      );
      await database.pool.query(
        `UPDATE core.work_item
         SET state='DONE', settled_attempt_id=gen_random_uuid(), settled_artifact_ref=$2
         WHERE work_item_id=$1`,
        [carriers.rows[0]!.work_item_id, answer.rows[0]!.answer_id]
      );
    }

    const runningRunId = await createRun(`bug04-running-${digitsOnlyId()}`, 10, 1, 1, ownerAskerId);
    const runningWorkItemId = await new WorkItemRepository(database.pool).enqueue({
      runId: runningRunId,
      batteryRowId: "Q1",
      nodeSet: [],
      commandKey: `bug04:${runningRunId}:running`
    });
    await database.pool.query(
      `UPDATE core.work_item
       SET state = 'CLAIMED', claimed_by = 'worker:bug04', claim_deadline = clock_timestamp() + interval '1 hour'
       WHERE work_item_id = $1`,
      [runningWorkItemId]
    );

    const firstPage = await new ServeRepository(database.pool)
      .readAnswerIndex(ownerAskerId, HOME_PAGE_SIZE, 0);

    expect(firstPage.total).toBe(servedFixtureCount + 1);
    expect(firstPage.open_runs).toEqual([
      expect.objectContaining({ run_ref: runningRunId, state: "RUNNING" })
    ]);
    expect(firstPage.items).toHaveLength(HOME_PAGE_SIZE - 1);
    // MUT-BUG04-SERVED-FIRST: order ANSWER rows before OPEN_RUN rows -> RED.
  });
});

describe("S07 / FX-LED-06 / FX-LG-17 / FX-LG-18 — SPLIT persistence and terminality", () => {
  it("records replay identity exclusions and only lets a categorical decision spawn an atomic placeholder", async () => {
    const runId = await createRun("s07-categorical-spawn");
    const graph = new GraphRepository(database.pool);
    const parentNodeId = await graph.withGraphWrite(runId, (writer) => writer.addNode({
      runId, statementText: "Parent claim", claimType: "empirical", parentNodeId: null,
      childKind: null, siblingOrdinal: 0, generationStatus: "complete", pathStatus: "active",
      explorationDecision: "continue", provenanceRef: null, wayOfKnowing: "REASONING",
      locator: null, valueLaden: false
    }));
    const signals = [{
      kind: "score" as const, availability: "PRESENT" as const, freshness: "FRESH" as const,
      scoreInputHash: "score-input:s07", scoringContractHash: "score-contract:s07",
      scoreRecordId: "score-record:s07", scoreRunId: runId, scoreRunSequence: 1,
      reasonCodes: [],
      firingReasons: [{ code: "fatal contradiction", action: "challenge" as const, grounding: "categorical" as const }],
      blockers: []
    }, {
      kind: "evidence" as const, availability: "PRESENT" as const, freshness: "FRESH" as const,
      evidenceSnapshotId: "evidence-snapshot:s07", reasonCodes: [], firingReasons: [], blockers: []
    }] as const;
    const stage = new SplitStageRunner(database.pool);
    const spawned = await stage.execute({
      runId, parentNodeId, idempotencyKey: "decision:s07:categorical",
      decisionInput: { signals, pathState: { status: "ACTIVE", priorAction: "continue", stoppingStatus: "active" } },
      child: {
        statementText: "Pending defeater", claimType: "empirical", childKind: "defeater",
        siblingOrdinal: 1, provenanceRef: null, wayOfKnowing: "REASONING", locator: null,
        valueLaden: false, edgeProvenanceRef: "decision:s07:categorical"
      }
    });
    expect(spawned.decision).toMatchObject({ classification: "categorical", spawnCount: 1 });
    expect(spawned.spawn).toMatchObject({ nodeId: expect.any(String), placeholderEdgeId: expect.any(String) });

    const graphRows = await database.pool.query(
      `SELECT node.generation_status, edge.target_node_id
       FROM core.node AS node JOIN core.edge AS edge ON edge.source_node_id=node.node_id
       WHERE node.node_id=$1`, [spawned.spawn?.nodeId]
    );
    expect(graphRows.rows[0]).toMatchObject({ generation_status: "pending", target_node_id: parentNodeId });

    const ledger = new LedgerRepository(database.pool);
    const attemptId = randomUUID();
    const rawArtifactRef = randomUUID();
    await ledger.append({
      runId, attemptId, actionKind: "JUDGEMENT_SCHEDULED", subjectItemId: spawned.spawn!.nodeId,
      stanceAtAction: "ATTACKS", outcome: "OK", actorRef: "runner:s07-test",
      inputHash: "input:s07-judgement", contractHash: "contract:s07-judgement",
      startedAt: new Date("2026-08-08T00:00:00.000Z"), finishedAt: new Date("2026-08-08T00:00:01.000Z")
    });
    await ledger.appendRawArtifact({
      artifactId: rawArtifactRef, attemptId, runId, providerRef: "provider:s07-test",
      provider: "test", model: "model:s07-test", maker: "maker:s07-test", modelVersion: "v1",
      rawText: "test-layer judgement", metadata: { fixture: "S07" }, parseStatus: "PARSED",
      inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64)
    });
    await ledger.append({
      runId, attemptId, actionKind: "MODEL_CALL", callSiteKey: "S07_DEFEATER_JUDGE",
      subjectItemId: spawned.spawn!.nodeId, stanceAtAction: "ATTACKS", outcome: "OK",
      actorRef: "provider:s07-test", inputHash: "input:s07-judgement",
      contractHash: "contract:s07-judgement", rawArtifactRef,
      startedAt: new Date("2026-08-08T00:00:01.000Z"), finishedAt: new Date("2026-08-08T00:00:02.000Z")
    });
    await ledger.recordPropagation({
      runId, inputHash: "input:s07-propagation", contractHash: "contract:s07-propagation",
      graphFingerprint: "graph:s07", arrowOrder: [spawned.spawn!.placeholderEdgeId],
      clusterRecords: [], operatorResolutions: [], transmissionReductions: [], liftRecords: [],
      judgementSelectionRule: {
        kind: "MAXIMIZE_WEIGHTED_TAU", rowKey: "judgementSelectionRule",
        registerVersion: 1, sourceRef: "test-layer:S07"
      },
      strengths: [{
        nodeId: spawned.spawn!.nodeId, strength: 0.4, numberKind: "propagated-probability",
        sourceRef: "S07 test", producer: "propagation:test", replayHandle: "replay:s07",
        wayOfKnowing: "REASONING"
      }]
    });
    const events = await graph.readNodeLifecycleEvents(runId);
    expect(events.map((event) => event.eventType)).toEqual([
      "node.spawned", "node.generating", "node.being_judged", "node.scored"
    ]);
    expect(events[0]?.payload).toEqual({
      node_ref: spawned.spawn!.nodeId, parent_ref: parentNodeId,
      placeholder_edge_ref: spawned.spawn!.placeholderEdgeId
    });
    expect(events.every((event) => event.subjectRef === spawned.spawn!.nodeId)).toBe(true);

    const sameIdentity = {
      signals, pathState: { status: "ACTIVE", priorAction: "continue", stoppingStatus: "active" },
      action: "challenge", firingReasons: ["FATAL_CONTRADICTION"], blockers: [],
      nextPathState: { status: "ACTIVE", stoppingStatus: "active" }
    };
    const first = await ledger.recordDecision({
      runId, parentNodeId, idempotencyKey: "hash-exclusion:a", replayIdentity: sameIdentity,
      classification: "categorical", spawnCount: 1
    });
    const second = await ledger.recordDecision({
      runId, parentNodeId, idempotencyKey: "hash-exclusion:b", replayIdentity: sameIdentity,
      classification: "scalar", spawnCount: 0
    });
    expect(second.replayIdentityHash).toBe(first.replayIdentityHash);
  });

  it("rejects TERMINAL over a latest WAIT, then accepts it after real ledgered drain transitions", async () => {
    const runId = await new RunRepository(database.pool).startRun({
      questionLine: "s07-wait-drain", principal: { kind: "legacy", legacyAskerId: "asker:s07-wait-drain" },
      sessionId: "session:s07-wait-drain",
      callerScope: "ASKER", asOf: new Date("2026-08-08T00:00:00.000Z"), askerRiskTier: "casual",
      effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker-declaration:s07-wait-drain",
      compositionBudgetTier: "low", depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1,
      envelopeBasis: { source: "test-layer" }, registerVersion: 1, batteryVersion: "s07",
      batteryRows: [{
        batteryRowId: "Q30", predicateRef: "docs/architecture/10-row-contracts.md §6.6 Q30",
        openingState: "WAIT", predicateInputs: {
          kind: "PARTIAL", values: { "Q10.split": true },
          absentInputs: ["Q45_operator", "child_values"]
        }, skipEvidence: null
      }]
    });
    await expect(database.pool.query(
      `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
       VALUES ($1, ledger.allocate_sequence(), 'TERMINAL', '"SERVED"'::jsonb)`, [runId]
    )).rejects.toThrow(/WAIT_DRAIN_REQUIRED/);

    const before = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM core.run_row_activation_event WHERE run_id=$1", [runId]
    );
    await new RunRepository(database.pool).drainWaitsForCompletion(
      runId,
      [{
        batteryRowId: "Q30",
        state: "ACTIVE",
        predicateInputs: {
          kind: "PRESENT",
          values: {
            "Q10.split": true,
            Q45_operator: { operator: "accumulate", sourceRef: "register:operator:s07" },
            child_values: [{ nodeRef: "child:s07", strengthRef: "strength:s07" }]
          }
        },
        skipEvidence: null
      }]
    );
    await expect(database.pool.query(
      `INSERT INTO core.run_progress_event (run_id, at_seq, kind, value_json)
       VALUES ($1, ledger.allocate_sequence(), 'TERMINAL', '"SERVED"'::jsonb)`, [runId]
    )).resolves.toMatchObject({ rowCount: 1 });
    const after = await database.pool.query<{ count: string; waiting: string }>(
      `SELECT count(*)::text AS count,
        count(*) FILTER (WHERE latest.state='WAIT')::text AS waiting
       FROM (
         SELECT DISTINCT ON (battery_row_id) battery_row_id, state
         FROM core.run_row_activation_event WHERE run_id=$1
         ORDER BY battery_row_id, at_seq DESC
       ) AS latest`, [runId]
    );
    expect(Number(after.rows[0]!.count)).toBe(1);
    expect(after.rows[0]!.waiting).toBe("0");
    const transitionCount = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM core.run_row_activation_event WHERE run_id=$1", [runId]
    );
    expect(Number(transitionCount.rows[0]!.count)).toBeGreaterThan(Number(before.rows[0]!.count));
  });
});

describe("NQ-2 — real PostgreSQL provisioning seam", () => {
  it("runs real embedded PostgreSQL and records Testcontainers as deferred by DR-121", async () => {
    const result = await database.pool.query<{ server_version: string }>("show server_version");
    expect(result.rows[0]?.server_version.split(".")[0]).toBe(database.expectedPostgresMajor);
    expect(database.mechanism).toBe("embedded-postgres");
    expect(database.testcontainersStatus).toBe("DEFERRED BY DR-121");
  });
});

describe("P5 / FX-DB-02 / FX-DB-07 — run initialization is atomic and event-derived", () => {
  it("transcribes the execution labels and proves every MACHINE row allows zero model calls", () => {
    expect(BATTERY_EXECUTION_CONTRACTS.filter((row) => row.executionKind === "MACHINE")).toHaveLength(13);
    expect(BATTERY_EXECUTION_CONTRACTS.filter((row) => row.executionKind === "MACHINE").every((row) => row.modelCallsAllowed === 0)).toBe(true);
    expect(BATTERY_EXECUTION_CONTRACTS.find((row) => row.batteryRowId === "Q27")?.executionKind).toBe("LLM");
  });

  it("writes the frozen head, three progress events, 71 activation rows, and 71 opening events in one transaction", async () => {
    const repository = new RunRepository(database.pool);
    const runId = await repository.startRun({
      questionLine: "Test-layer question",
      principal: { kind: "legacy", legacyAskerId: "asker:test" },
      sessionId: "session:test",
      callerScope: "ASKER",
      asOf: new Date("2026-08-07T00:00:00.000Z"),
      askerRiskTier: "casual",
      effectiveRiskTier: "casual",
      tierSource: "ASKER",
      tierProvenanceRef: "asker-declaration:test",
      compositionBudgetTier: "low",
      depthParams: { depth: 1 },
      discoveredPanel: fixtureDiscoveredPanel(1),
      strangerSampleRate: 1,
      envelopeBasis: { key: "test-envelope" },
      registerVersion: 1,
      batteryVersion: "s00",
      batteryRows
    });
    const state = await repository.readCurrentState(runId);
    expect(state.phase).toBe("EMPIRICAL");
    expect(state.envelopeState).toBe("WITHIN");
    expect(state.envelopeConsumed).toBe(0);
    expect(state.activations).toHaveLength(71);
    expect(state.activations.find((row) => row.batteryRowId === "Q1")?.state).toBe("ACTIVE");
    expect(state.activations.find((row) => row.batteryRowId === "Q14")?.state).toBe("POLICY_BLOCKED");
    expect(state.activations.find((row) => row.batteryRowId === "Q61")?.state).toBe("INACTIVE");
    expect(state.activations.find((row) => row.batteryRowId === "Q2")?.state).toBe("WAIT");
  });

  it("DR-181 T4 derives agent_count from the frozen panel and enforces append-only probe evidence", async () => {
    const runId = await createRun("dr181-panel-identity", 10, 3);
    const head = await database.pool.query<{ agent_count: number; panel_count: number }>(
      `SELECT agent_count, jsonb_array_length(discovered_panel) AS panel_count
       FROM core.run WHERE run_id=$1`, [runId]
    );
    expect(head.rows[0]).toEqual({ agent_count: 3, panel_count: 3 });

    await expect(database.pool.query(
      `INSERT INTO core.run (
         question_line, asker_id, session_id, caller_scope, as_of,
         asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
         composition_budget_tier, depth_params, agent_count, discovered_panel,
         stranger_sample_rate, envelope_basis, register_version,
         battery_version, created_at_seq
       ) VALUES (
         'bad panel identity', 'asker:bad-panel', 'session:bad-panel', 'ASKER', now(),
         'casual', 'casual', 'ASKER', 'asker-declaration:bad-panel',
         'low', '{"depth":1}', 2, '[]', 1, '{}', 1, 's00', ledger.allocate_sequence()
       )`
    )).rejects.toThrow(/run_panel_count_identity/);

    const probeId = randomUUID();
    const probes = new ProviderProbeRepository(database.pool);
    await probes.record({
      probeEvidenceRef: probeId,
      providerRef: "provider:dr181",
      maker: "maker:dr181",
      state: "HEALTHY",
      modelId: "model:dr181",
      failureCode: null,
      probedAt: new Date()
    });
    await expect(database.pool.query(
      "UPDATE core.provider_probe SET model_id='model:mutated' WHERE probe_id=$1", [probeId]
    )).rejects.toThrow();
    await expect(database.pool.query(
      `INSERT INTO core.provider_probe
         (probe_id, provider_ref, maker, state, model_id, failure_code, probed_at)
       VALUES ($1, 'provider:bad', 'maker:bad', 'ABSENT', 'forbidden-model', NULL, now())`,
      [randomUUID()]
    )).rejects.toThrow();
  });

  it("returns a typed error instead of defaulting an empty progress stream", async () => {
    const result = await database.pool.query<{ run_id: string }>(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES (
        'raw fixture', 'asker:raw', 'session:raw', 'ASKER', now(),
        'casual', 'casual', 'ASKER', 'asker-declaration:raw',
        'low', '{}', 1,
        '[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',
        1, '{}', 1, 's00', 9999
      ) RETURNING run_id
    `);
    const repository = new RunRepository(database.pool);
    await expect(repository.readCurrentState(result.rows[0]!.run_id)).rejects.toMatchObject({
      code: "EMPTY_EVENT_STREAM"
    });
  });

  it("FX-DB-01a/01b rejects UPDATE and DELETE against the frozen run head", async () => {
    const runId = await createRun("immutable-run-head");
    await expect(database.pool.query(
      "UPDATE core.run SET battery_version='mutated' WHERE run_id=$1", [runId]
    )).rejects.toThrow();
    await expect(database.pool.query(
      "DELETE FROM core.run WHERE run_id=$1", [runId]
    )).rejects.toThrow();
  });

  /**
   * T6 r3 · F-T6-6 — these rows once hard-coded `created_at_seq` in the 10 000s.
   * `ledger.allocate_sequence()` is a monotonic counter shared by the whole
   * file, so those literals were a LANDMINE: the moment the file's own
   * allocations reached 10 001, every later `startRun` in this file died on
   * `run_created_at_seq_key`, at setup, in a test that had nothing to do with
   * this one. The headroom was small enough that adding a single production
   * scenario tripped it (23 tests, all at setup). Nothing here asserts on the
   * numbers — they only had to be unique — so they now come from the allocator
   * like every other row, and the cliff is gone rather than moved.
   */
  it("round-trips ASK ER and policy-raise carriers and rejects a policy lowering", async () => {
    const asker = await database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('a','a','s','ASKER',now(),'casual','casual','ASKER','asker:a','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
      RETURNING tier_source, tier_provenance_ref
    `);
    expect(asker.rows[0]).toEqual({ tier_source: "ASKER", tier_provenance_ref: "asker:a" });
    const machineDefault = await database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('machine','machine','s','ASKER',now(),'standard','standard','MACHINE_DEFAULT','machine:deployment-floor','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
      RETURNING tier_source, tier_provenance_ref
    `);
    expect(machineDefault.rows[0]).toEqual({
      tier_source: "MACHINE_DEFAULT",
      tier_provenance_ref: "machine:deployment-floor"
    });
    await expect(database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('asker-raised','asker-raised','s','ASKER',now(),'casual','high-stakes','ASKER','asker:raised','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
    `)).rejects.toThrow();
    await expect(database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('machine-raised','machine-raised','s','ASKER',now(),'casual','high-stakes','MACHINE_DEFAULT','machine:deployment-floor','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
    `)).rejects.toThrow();
    await expect(database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('machine-lowered','machine-lowered','s','ASKER',now(),'high-stakes','casual','MACHINE_DEFAULT','machine:deployment-floor','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
    `)).rejects.toThrow();
    const raised = await database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('b','b','s','ASKER',now(),'casual','standard','DEPLOYMENT_POLICY','asker:b','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
      RETURNING tier_source, tier_provenance_ref
    `);
    expect(raised.rows[0]).toEqual({ tier_source: "DEPLOYMENT_POLICY", tier_provenance_ref: "asker:b" });
    await expect(database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('c','c','s','ASKER',now(),'standard','casual','DEPLOYMENT_POLICY','asker:c','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
    `)).rejects.toThrow();
    await expect(database.pool.query(`
      INSERT INTO core.run (
        question_line, asker_id, session_id, caller_scope, as_of,
        asker_risk_tier, risk_tier, tier_source, tier_provenance_ref,
        composition_budget_tier, depth_params, agent_count, discovered_panel,
        stranger_sample_rate, envelope_basis, register_version,
        battery_version, created_at_seq
      ) VALUES ('d','d','s','ASKER',now(),'casual','standard','DERIVED','asker:d','low','{}',1,'[{"provider_ref":"provider:raw","maker":"maker:raw","model_id":"model:raw","probe_evidence_ref":"00000000-0000-4000-8000-000000000001","probed_at":"2026-08-14T12:00:00.000Z"}]',1,'{}',1,'s00',ledger.allocate_sequence())
    `)).rejects.toThrow();
  });
});

describe("P11 / ADR-0017 — claim discipline", () => {
  it("commits a SKIP LOCKED claim before the provider callback", async () => {
    const work = new WorkItemRepository(database.pool);
    const itemId = await work.enqueue({
      runId: null,
      batteryRowId: "Q1",
      nodeSet: ["node:test"],
      commandKey: "command:test"
    });
    const claimed = await work.claimNext({ workerId: "worker:test", claimSeconds: 30 });
    expect(claimed?.workItemId).toBe(itemId);
    const visibleFromAnotherConnection = await database.pool.query<{ state: string }>(
      "SELECT state FROM core.work_item WHERE work_item_id = $1",
      [itemId]
    );
    expect(visibleFromAnotherConnection.rows[0]?.state).toBe("CLAIMED");
  });
});

/**
 * L4-F9 repair (owner ruling 2026-10-11) — the database-backed race the finding
 * asked for (tests/unit/runner-claim-window.test.ts). A debate is one work item
 * claimed for a window sized to ONE model call, and a debate makes many, so the
 * claim used to lapse while the debate was still running: a Hatchet retry (or
 * the start-up sweep) then claimed the same item and ran the debate a second
 * time, re-authoring every node and paying for every call again. The running
 * copy now renews its claim, fenced on the deadline it last saw.
 */
describe("L4-F9 / ADR-0017 §3(c) — a running debate keeps its claim", () => {
  const SHORT_CLAIM_MS = 2_400;
  const servedAnswer = (): readonly string[] => [
    JSON.stringify({ statement: "A kept-claim test-layer answer.", way_of_knowing: "REASONING",
      locator: null, restatement_text: "A kept-claim test-layer answer.", restatement_status: "PASS", value_laden: false,
      steelman: { summary: "A kept-claim test-layer answer.", fidelity: 0.72 }, critic: { summary: "A test-layer counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
      evidence: { quality: 0.72, relevance: 0.72 }, context: { fit: 0.72, ambiguityFlags: [] }, fallacy: { severity: 0.28, fatalFlags: [] } }),
    JSON.stringify({ segments: [
      { segment_id: "segment:verdict", text: "A kept-claim test-layer answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
      { segment_id: "segment:research", text: "Check a test-layer source.", node_refs: [], served_number_refs: [] }
    ] }),
    evaluatorSatisfied()
  ];

  /** A gateway whose FIRST call waits until the test releases it: a long model call. */
  function heldFirstCall(endpoint: string) {
    const inner = createPostgresProviderGateway(runnerPool, { endpoint, model: "test-layer/model", maker: "test-layer" });
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    let entered!: () => void;
    const firstCallSent = new Promise<void>((resolve) => { entered = resolve; });
    let held = false;
    const gateway: ProviderGateway = {
      call: async (request) => {
        if (!held) {
          held = true;
          entered();
          await released;
        }
        return inner.call(request);
      }
    };
    return { gateway, inner, firstCallSent, release };
  }

  const settled = <T>(promise: Promise<T>) => promise.then(
    (value) => ({ value }) as const,
    (error: unknown) => ({ error }) as const
  );

  it("renews only the claim it holds, and says when the job is already settled", async () => {
    const workerId = "worker:l4f9";
    // Side-by-side D2: the failure below is written under this worker's own live claim, so the repository knows it.
    const work = new WorkItemRepository(database.pool, { releaseKey: LEGACY_RELEASE_KEY, workerId });
    const { runId, workItemId } = await createRunnerWork(`l4f9-renew-${digitsOnlyId()}`);
    const claimed = await work.claimById({ workItemId, workerId, claimSeconds: 30 });
    if (claimed === null) throw new Error("TEST_EXPECTED_CLAIM");

    const renewed = await work.renewClaim({ workItemId, workerId, claimSeconds: 60, heldUntil: claimed.claimDeadline });
    if (renewed.kind !== "RENEWED") throw new Error(`TEST_EXPECTED_RENEWAL:${renewed.kind}`);
    expect(renewed.claimDeadline.getTime()).toBeGreaterThan(claimed.claimDeadline.getTime());
    // The deadline seen before the renewal is no longer the claim: a stale fence renews nothing.
    await expect(work.renewClaim({ workItemId, workerId, claimSeconds: 60, heldUntil: claimed.claimDeadline }))
      .resolves.toEqual({ kind: "LOST" });

    // The claim lapses and a second copy takes the item — under the SAME worker id,
    // which is what a Hatchet retry in the same process looks like.
    await database.pool.query(
      "UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1",
      [workItemId]
    );
    const second = await work.claimById({ workItemId, workerId, claimSeconds: 30 });
    if (second === null) throw new Error("TEST_EXPECTED_RECLAIM");
    await expect(work.renewClaim({ workItemId, workerId, claimSeconds: 60, heldUntil: renewed.claimDeadline }))
      .resolves.toEqual({ kind: "LOST" });
    await expect(work.renewClaim({ workItemId, workerId, claimSeconds: 60, heldUntil: second.claimDeadline }))
      .resolves.toMatchObject({ kind: "RENEWED" });

    await work.recordTerminalFailure({ runId, workItemId, reason: "TEST_LAYER_SETTLED" });
    await expect(work.renewClaim({ workItemId, workerId, claimSeconds: 60, heldUntil: second.claimDeadline }))
      .resolves.toEqual({ kind: "FINISHED" });
  });

  it("makes a second dispatch stand down while the debate outlives its first claim", async () => {
    const { workItemId } = await createRunnerWork(`l4f9-race-${digitsOnlyId()}`);
    const provider = await startProviderDouble(servedAnswer());
    const held = heldFirstCall(provider.endpoint);
    const settings = { ...runnerSettings(), claimMs: SHORT_CLAIM_MS };
    const secondCopyCalls: ProviderCallRequest[] = [];
    const secondCopy = new WalkingSkeletonRunner(runnerPool, {
      call: async (request) => {
        secondCopyCalls.push(request);
        return held.inner.call(request);
      }
    }, settings);
    try {
      const first = settled(new WalkingSkeletonRunner(runnerPool, held.gateway, settings).executeWorkItem(workItemId));
      await held.firstCallSent;
      // Well past the first claim's whole length: before the repair it had lapsed here.
      await new Promise((resolve) => setTimeout(resolve, SHORT_CLAIM_MS + 1_200));
      await expect(secondCopy.executeWorkItem(workItemId)).resolves.toEqual({ kind: "NO_WORK" });
      held.release();
      expect(await first).toMatchObject({ value: { kind: "COMPLETED" } });
      expect(secondCopyCalls).toEqual([]);
    } finally {
      held.release();
      await provider.stop();
    }
  });

  it("makes no further model call once another copy holds the claim", async () => {
    const { workItemId } = await createRunnerWork(`l4f9-lost-${digitsOnlyId()}`);
    const provider = await startProviderDouble(servedAnswer());
    const held = heldFirstCall(provider.endpoint);
    try {
      const first = settled(new WalkingSkeletonRunner(runnerPool, held.gateway, {
        ...runnerSettings(), claimMs: SHORT_CLAIM_MS
      }).executeWorkItem(workItemId));
      await held.firstCallSent;
      // Another copy's claim: the deadline the running copy last saw is gone.
      await database.pool.query(
        "UPDATE core.work_item SET claim_deadline = clock_timestamp() + interval '1 hour' WHERE work_item_id = $1",
        [workItemId]
      );
      // One renewal beat (a third of the claim) and a margin.
      await new Promise((resolve) => setTimeout(resolve, SHORT_CLAIM_MS / 3 + 600));
      held.release();
      expect(await first).toMatchObject({ error: { code: "RUNNER_CLAIM_LOST" } });
      // Only the call already in flight reached the vendor.
      expect(provider.calls()).toBe(1);
      const item = await database.pool.query<{ state: string }>(
        "SELECT state FROM core.work_item WHERE work_item_id = $1", [workItemId]
      );
      expect(item.rows[0]?.state).toBe("CLAIMED");
    } finally {
      held.release();
      await provider.stop();
    }
  });
});

describe("P7 — graph aggregate write seam", () => {
  it("serializes graph writes with an advisory lock and materialises an immutable one-node snapshot", async () => {
    const run = new RunRepository(database.pool);
    const runId = await run.startRun({
      questionLine: "Graph aggregate fixture",
      principal: { kind: "legacy", legacyAskerId: "asker:graph" },
      sessionId: "session:graph",
      callerScope: "ASKER",
      asOf: new Date("2026-08-07T00:00:00.000Z"),
      askerRiskTier: "casual",
      effectiveRiskTier: "casual",
      tierSource: "ASKER",
      tierProvenanceRef: "asker-declaration:graph",
      compositionBudgetTier: "low",
      depthParams: { depth: 1 },
      discoveredPanel: fixtureDiscoveredPanel(1),
      strangerSampleRate: 1,
      envelopeBasis: { key: "graph-envelope" },
      registerVersion: 1,
      batteryVersion: "s00",
      batteryRows
    });
    const graph = new GraphRepository(database.pool);
    await new LedgerRepository(database.pool).appendRawArtifact({
      artifactId: "00000000-0000-4000-8000-000000000001",
      attemptId: "00000000-0000-4000-8000-000000000002",
      runId,
      providerRef: "provider:test",
      provider: "test-layer-http",
      model: "fixture/model",
      maker: "fixture",
      modelVersion: "fixture-version",
      rawText: "test-layer artifact",
      metadata: {},
      parseStatus: "UNPARSED",
      inputHash: "1".repeat(64),
      contractHash: "2".repeat(64),
      contentHash: "0".repeat(64)
    });
    const nodeId = await graph.withGraphWrite(runId, (writer) => writer.addNode({
      runId,
      statementText: "One judged statement",
      claimType: "unknown",
      parentNodeId: null,
      childKind: null,
      siblingOrdinal: 0,
      generationStatus: "complete",
      pathStatus: "active",
      explorationDecision: "continue",
      provenanceRef: "00000000-0000-4000-8000-000000000001",
      wayOfKnowing: "REASONING",
      locator: null,
      valueLaden: false
    }));
    await new JudgementRepository(database.pool).record({
      runId,
      nodeId,
      rawArtifactRef: "00000000-0000-4000-8000-000000000001",
      tau: 0.72,
      numberKind: "probability",
      producer: "judgement:test-layer",
      wayOfKnowing: "REASONING"
    });
    const snapshot = await graph.materialiseSnapshot(runId);
    expect(snapshot.nodes).toEqual([expect.objectContaining({ nodeId, baseStrength: 0.72 })]);
    expect(snapshot.arrows).toEqual([]);
    expect(Object.isFrozen(snapshot)).toBe(true);
  });
});

describe("FX-LG-02 / FX-LED-04 — append-only ordered ledger", () => {
  it("allocates a database total order and carries both action stamps", async () => {
    const ledger = new LedgerRepository(database.pool);
    const first = await ledger.append({
      runId: null,
      actionKind: "MODEL_CALL",
      callSiteKey: "TEST:LEDGER",
      subjectItemId: "node:test",
      stanceAtAction: "UNASSIGNED",
      outcome: "OK",
      actorRef: "provider:test",
      inputHash: "input:test",
      contractHash: "contract:test",
      startedAt: new Date("2026-08-07T00:00:00.000Z"),
      finishedAt: new Date("2026-08-07T00:00:01.000Z")
    });
    const second = await ledger.append({
      runId: null,
      actionKind: "PROPAGATION",
      subjectItemId: "node:test",
      stanceAtAction: "NEUTRAL",
      outcome: "OK",
      actorRef: "propagation",
      inputHash: "input:propagation",
      contractHash: "contract:propagation",
      startedAt: new Date("2026-08-07T00:00:01.000Z"),
      finishedAt: new Date("2026-08-07T00:00:02.000Z")
    });
    expect(second.sequence).toBeGreaterThan(first.sequence);
    expect(first).toMatchObject({ subjectItemId: "node:test", stanceAtAction: "UNASSIGNED" });
    await expect(database.pool.query("UPDATE ledger.ledger_entry SET outcome = 'FAILED' WHERE sequence = $1", [first.sequence])).rejects.toThrow();
    await expect(database.pool.query("DELETE FROM ledger.ledger_entry WHERE sequence = $1", [first.sequence])).rejects.toThrow();
    const correction = await ledger.append({
      runId: null,
      actionKind: "MODEL_CALL",
      callSiteKey: "TEST:LEDGER:CORRECTION",
      subjectItemId: "node:test",
      stanceAtAction: "UNASSIGNED",
      outcome: "FAILED",
      actorRef: "provider:test",
      inputHash: "input:test",
      contractHash: "contract:test",
      startedAt: new Date("2026-08-07T00:00:02.000Z"),
      finishedAt: new Date("2026-08-07T00:00:03.000Z")
    });
    const outcomes = await database.pool.query<{ sequence: string; outcome: string }>(
      `SELECT sequence::text, outcome FROM ledger.ledger_entry
       WHERE sequence = ANY($1::bigint[]) ORDER BY sequence`,
      [[first.sequence, correction.sequence]]
    );
    expect(outcomes.rows).toEqual([
      { sequence: String(first.sequence), outcome: "OK" },
      { sequence: String(correction.sequence), outcome: "FAILED" }
    ]);
    expect(correction.sequence).toBeGreaterThan(first.sequence);
  });

  it("FX-LED-04 carries both stamps across the full S01 action vocabulary", async () => {
    const ledger = new LedgerRepository(database.pool);
    for (const [index, actionKind] of [
      "MODEL_CALL", "JUDGEMENT_SCHEDULED", "PROPAGATION", "SERVE", "provider-specific-check"
    ].entries()) {
      const now = new Date();
      const row = await ledger.append({
        runId: null, actionKind, ...(actionKind === "MODEL_CALL" ? { callSiteKey: `TEST:${index}` } : {}),
        subjectItemId: `item:${index}`, stanceAtAction: "UNASSIGNED", outcome: "OK",
        actorRef: "fixture:S01", inputHash: `input:${index}`, contractHash: `contract:${index}`,
        startedAt: now, finishedAt: now
      });
      expect(row).toMatchObject({ subjectItemId: `item:${index}`, stanceAtAction: "UNASSIGNED" });
    }
    const unclassified = await database.pool.query<{ action_kind: string; call_site_key: string }>(
      "SELECT action_kind, call_site_key FROM ledger.ledger_entry WHERE call_site_key='provider-specific-check'"
    );
    expect(unclassified.rows[0]).toEqual({
      action_kind: "UNCLASSIFIED_ACTION", call_site_key: "provider-specific-check"
    });
  });
});

describe("S01 ledger hardening", () => {
  it("FX-LED-05 persists the input/contract/content hash triple on a raw artifact", async () => {
    const runId = await createRun(`fx-led-05-${digitsOnlyId()}`);
    const artifactId = randomUUID();
    const supersedingArtifactId = randomUUID();
    await new LedgerRepository(database.pool).appendRawArtifact({
      artifactId, attemptId: randomUUID(), runId, providerRef: "provider:test",
      provider: "test-layer-http", model: "fixture/model", maker: "fixture", modelVersion: null,
      rawText: "labeled test-layer artifact", metadata: {}, parseStatus: "UNPARSED",
      inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64)
    });
    await new LedgerRepository(database.pool).appendRawArtifact({
      artifactId: supersedingArtifactId, attemptId: randomUUID(), runId, providerRef: "provider:test",
      provider: "test-layer-http", model: "fixture/model", maker: "fixture", modelVersion: null,
      rawText: "labeled test-layer artifact", metadata: {}, parseStatus: "UNPARSED",
      inputHash: "a".repeat(64), contractHash: "d".repeat(64), contentHash: "c".repeat(64)
    });
    const result = await database.pool.query(
      `SELECT input_hash, contract_hash, content_hash FROM ledger.raw_artifact
       WHERE raw_artifact_id = ANY($1::uuid[]) ORDER BY contract_hash`,
      [[artifactId, supersedingArtifactId]]
    );
    expect(result.rows).toEqual([
      { input_hash: "a".repeat(64), contract_hash: "b".repeat(64), content_hash: "c".repeat(64) },
      { input_hash: "a".repeat(64), contract_hash: "d".repeat(64), content_hash: "c".repeat(64) }
    ]);
    await expect(database.pool.query(
      "UPDATE ledger.raw_artifact SET contract_hash=$2 WHERE raw_artifact_id=$1",
      [artifactId, "e".repeat(64)]
    )).rejects.toThrow();
    await expect(database.pool.query(
      "DELETE FROM ledger.raw_artifact WHERE raw_artifact_id=$1", [artifactId]
    )).rejects.toThrow();
  });

  it("FX-LED-01a refuses propagation for a scheduled item with no artifact", async () => {
    const work = await createRunnerWork("missing-required-artifact");
    const ledger = new LedgerRepository(database.pool);
    const now = new Date();
    await ledger.append({
      runId: work.runId, actionKind: "JUDGEMENT_SCHEDULED", subjectItemId: work.workItemId,
      stanceAtAction: "UNASSIGNED", outcome: "OK", actorRef: "runner:test",
      inputHash: "input:scheduled", contractHash: "contract:scheduled", startedAt: now, finishedAt: now
    });
    await expect(ledger.recordPropagation({
      runId: work.runId, inputHash: "input:propagation", contractHash: "contract:propagation",
      graphFingerprint: "graph:fingerprint", arrowOrder: [], clusterRecords: [], operatorResolutions: [],
      transmissionReductions: [], liftRecords: [], judgementSelectionRule: { kind: "ONLY_PERSISTED_JUDGEMENT" }, strengths: []
    })).rejects.toMatchObject({ code: "COMPLETENESS_GATE_FAILED" });
    const count = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM ledger.propagation_run WHERE run_id=$1", [work.runId]
    );
    expect(count.rows[0]?.count).toBe("0");
  });

  it("FX-LED-01b accepts an unparseable-but-persisted artifact", async () => {
    const work = await createRunnerWork("unparseable-required-artifact");
    const ledger = new LedgerRepository(database.pool);
    const attemptId = randomUUID();
    const artifactId = randomUUID();
    await ledger.appendRawArtifact({
      artifactId, attemptId, runId: work.runId, providerRef: "provider:test", provider: "test-layer-http",
      model: "fixture/model", maker: "fixture", modelVersion: null, rawText: "not-json", metadata: {},
      parseStatus: "UNPARSED", inputHash: "d".repeat(64), contractHash: "e".repeat(64), contentHash: "f".repeat(64)
    });
    const now = new Date();
    await ledger.append({
      runId: work.runId, actionKind: "JUDGEMENT_SCHEDULED", subjectItemId: work.workItemId,
      stanceAtAction: "UNASSIGNED", outcome: "OK", actorRef: "runner:test",
      inputHash: "input:scheduled", contractHash: "contract:scheduled", startedAt: now, finishedAt: now
    });
    await ledger.append({
      runId: work.runId, attemptId, actionKind: "MODEL_CALL", callSiteKey: "JUDGE",
      subjectItemId: work.workItemId, stanceAtAction: "UNASSIGNED", outcome: "FAILED", actorRef: "provider:test",
      inputHash: "input:model", contractHash: "contract:model", rawArtifactRef: artifactId,
      startedAt: now, finishedAt: now
    });
    const propagationRunId = await ledger.recordPropagation({
      runId: work.runId, inputHash: "input:propagation", contractHash: "contract:propagation",
      graphFingerprint: "graph:fingerprint", arrowOrder: [], clusterRecords: [], operatorResolutions: [],
      transmissionReductions: [], liftRecords: [], judgementSelectionRule: { kind: "ONLY_PERSISTED_JUDGEMENT" }, strengths: []
    });
    expect(propagationRunId).toMatch(/[0-9a-f-]{36}/);
  });

  it("FX-LED-02 exposes four reconstruction paths and none invents a score", async () => {
    const work = await createRunnerWork("reconstruction-refusal");
    const ledger = new LedgerRepository(database.pool);
    const now = new Date();
    await ledger.append({
      runId: work.runId, actionKind: "JUDGEMENT_SCHEDULED", subjectItemId: work.workItemId,
      stanceAtAction: "UNASSIGNED", outcome: "OK", actorRef: "runner:test",
      inputHash: "input:scheduled", contractHash: "contract:scheduled", startedAt: now, finishedAt: now
    });
    await expect(ledger.rebuildFromArtifacts(work.runId)).rejects.toMatchObject({ code: "RECONSTRUCTION_INPUT_MISSING" });
    await expect(ledger.readStoredResultVerbatim(work.runId)).rejects.toMatchObject({ code: "STORED_RESULT_MISSING" });
    await expect(ledger.assertComplete(work.runId)).rejects.toMatchObject({ code: "COMPLETENESS_GATE_FAILED" });
    expect(await ledger.resumePartial(work.runId)).toEqual({ ready: [], missingSubjectItemIds: [work.workItemId] });
  });
});

describe("FX-REG-01 — database/file equality over all five pins", () => {
  it("loads the same five values from the bootstrap file and register version 1", async () => {
    const bootstrap = await loadBootstrapRegister();
    await persistBootstrapRegister(database.pool, bootstrap);
    await assertBootstrapEquality(database.pool, bootstrap);
  });
});

describe("FX-LG-16 / DR-128 — claim-type composition register carrier", () => {
  it("rejects the wrong member shape and reads a test-layer row through the canonical reader", async () => {
    await persistBootstrapRegister(database.pool, await loadBootstrapRegister());
    await expect(publishReplacementRegisterFixture(database.pool, parseRegisterVersionText("1"), [
      registerFixtureRow(
        CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY,
        { kind: "CLAIM_TYPE_COMPOSITION_MAP", entries: { unknown: { branch: "EVIDENCE_AWARE" } } },
        "test-layer:DR-128:invalid"
      )
    ], "test-layer:DR-128:invalid-publication")).rejects.toThrow();

    const testLayerValue = runnerSettings().compositionRow!.value;
    const valid = await publishReplacementRegisterFixture(database.pool, parseRegisterVersionText("1"), [
      registerFixtureRow(
        CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY,
        testLayerValue,
        "test-layer:DR-128:valid"
      )
    ], "test-layer:DR-128:valid-publication");
    const registerVersion = registerVersionToSafeLegacyNumber(valid.registerVersion);
    await expect(readClaimTypeCompositionMap(database.pool, registerVersion)).resolves.toMatchObject({
      rowKey: CLAIM_TYPE_COMPOSITION_MAP_ROW_KEY,
      registerVersion,
      sourceRef: "test-layer:DR-128:valid",
      value: { kind: "CLAIM_TYPE_COMPOSITION_MAP" }
    });
  });
});

describe("apps/runner — legal command lifecycle", () => {
  it("uses the first healthy handshake when the first configured CLI is absent", async () => {
    const absentPrimary = await startProviderDouble([]);
    const healthySecondary = await startProviderDouble([
      judgementDouble("The surviving real CLI authors the primary position", 0.4),
      resil01Composition,
      evaluatorSatisfied()
    ]);
    try {
      const question = `claim-primary-reselection-${digitsOnlyId()}`;
      const secondaryMember = fixtureDiscoveredPanel(2)[1]!;
      const runId = await new RunRepository(database.pool).startRun({
        questionLine: question,
        principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
        sessionId: `session:${question}`,
        callerScope: "ASKER",
        asOf: new Date("2026-08-07T00:00:00.000Z"),
        askerRiskTier: "casual",
        effectiveRiskTier: "casual",
        tierSource: "ASKER",
        tierProvenanceRef: `asker-declaration:${question}`,
        compositionBudgetTier: "low",
        depthParams: { depth: 1 },
        discoveredPanel: [secondaryMember],
        strangerSampleRate: 1,
        envelopeBasis: fixtureReceipt(10, 1, 1),
        registerVersion: 1,
        batteryVersion: "s00",
        batteryRows
      });
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: `runner-test:${question}`
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: absentPrimary.endpoint,
        model: "test-layer/primary-model",
        maker: "primary-test-maker"
      }), {
        ...runnerSettings(),
        maker: "primary-test-maker",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: healthySecondary.endpoint,
            model: "test-layer/secondary-model",
            maker: "secondary-test-maker"
          }),
          providerRef: secondaryMember.provider_ref,
          maker: secondaryMember.maker
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
        // T9/J8: the sealed role refs name a CONFIGURED PROVIDER IDENTITY and are
        // resolved by lookup, never by health — so on a deployment whose primary
        // is absent, the rows must name the provider that actually holds the
        // roles. Substituting a healthy provider for the sealed one is exactly
        // what the sealed row exists to prevent, so the fixture states the
        // identity rather than expecting the runner to guess it.
        synthesisRolePolicy: {
          ...runnerSettings().synthesisRolePolicy!,
          synthesizerRoleRef: secondaryMember.provider_ref,
          evaluatorRoleRef: secondaryMember.provider_ref
        }
      });

      await expect(runner.executeWorkItem(workItemId)).resolves.toMatchObject({ kind: "COMPLETED" });
      expect(absentPrimary.calls()).toBe(0);
      // T9: a served run makes THREE model calls now — judge, SYNTHESIZER,
      // EVALUATOR — where it used to make five (judge, composer, two
      // conformance segments, post-compose R9). The two retired organs are
      // one evaluator call, and a satisfied evaluator ends the loop in round 1.
      expect(healthySecondary.calls()).toBe(3);
    } finally {
      await healthySecondary.stop();
      await absentPrimary.stop();
    }
  });

  it("re-probes once at claim, records a missing pinned member, shrinks, discloses, and serves", async () => {
    const provider = await startProviderDouble([judgementDouble("Claim-time surviving position", 0.4)]);
    try {
      const runId = await createRun("claim-panel-revision", 1, 2);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: "runner-test:claim-panel-revision"
      });
      let claimProbeCalls = 0;
      const runner = runnerWithEndpoint(provider.endpoint, {
        ...runnerSettings(),
        claimTimeProbe: async (member) => {
          claimProbeCalls += 1;
          return { state: "HEALTHY", modelId: member.model_id, failureCode: null };
        }
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      expect(claimProbeCalls).toBe(1);
      expect(provider.calls()).toBe(1);
      const absent = await database.pool.query<{ state: string; failure_code: string }>(
        `SELECT state, failure_code FROM core.provider_probe
         WHERE provider_ref='provider:test-layer:secondary' ORDER BY probed_at DESC LIMIT 1`
      );
      expect(absent.rows[0]).toEqual({ state: "ABSENT", failure_code: "CLAIM_GATEWAY_UNRESOLVED" });
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const projection = await new ServeRepository(database.pool).readAnswerProjection(
        result.answerId, "asker:claim-panel-revision"
      );
      expect(projection?.condition_mark_records).toContainEqual(expect.objectContaining({
        mark: "CRITIQUE-UNAVAILABLE",
        reason: expect.stringContaining("CLAIM_PANEL_REVISED:provider:test-layer:secondary=CLAIM_GATEWAY_UNRESOLVED")
      }));
      expect(projection?.condition_marks.filter((mark) => mark === "CRITIQUE-UNAVAILABLE")).toHaveLength(1);
    } finally { await provider.stop(); }
  });

  it("a claim probe that met the pinned model under the vendor's stamped name keeps the seat, recorded under the vendor's name", async () => {
    const provider = await startProviderDouble([judgementDouble("Claim-time stamped name", 0.4)]);
    try {
      const runId = await createRun("claim-stamped-name", 1, 2);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: "runner-test:claim-stamped-name"
      });
      const runner = runnerWithEndpoint(provider.endpoint, {
        ...runnerSettings(),
        claimTimeProbe: async (member) => ({ state: "HEALTHY", modelId: `${member.model_id}-20261201`, failureCode: null })
      });

      await expect(runner.executeWorkItem(workItemId)).resolves.toMatchObject({ kind: "COMPLETED" });
      expect(provider.calls()).toBe(1);
      const healthy = await database.pool.query<{ state: string; model_id: string | null; failure_code: string | null }>(
        `SELECT state, model_id, failure_code FROM core.provider_probe
         WHERE provider_ref='provider:test-layer' ORDER BY probed_at DESC LIMIT 1`
      );
      expect(healthy.rows[0]).toEqual({ state: "HEALTHY", model_id: "model:1-20261201", failure_code: null });
    } finally { await provider.stop(); }
  });

  it("a claim probe that met another model drops the seat (CLAIM_MODEL_IDENTITY_CHANGED)", async () => {
    const provider = await startProviderDouble([]);
    try {
      const runId = await createRun("claim-other-model", 10, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: "runner-test:claim-other-model"
      });
      const runner = runnerWithEndpoint(provider.endpoint, {
        ...runnerSettings(),
        claimTimeProbe: async () => ({ state: "HEALTHY", modelId: "model:2", failureCode: null })
      });

      await expect(runner.executeWorkItem(workItemId)).rejects.toMatchObject({ code: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM" });
      expect(provider.calls()).toBe(0);
      const absent = await database.pool.query<{ state: string; model_id: string | null; failure_code: string }>(
        `SELECT state, model_id, failure_code FROM core.provider_probe
         WHERE provider_ref='provider:test-layer' ORDER BY probed_at DESC LIMIT 1`
      );
      expect(absent.rows[0]).toEqual({ state: "ABSENT", model_id: null, failure_code: "CLAIM_MODEL_IDENTITY_CHANGED" });
    } finally { await provider.stop(); }
  });

  it("records a failed claim-time re-probe and stops loudly only when the effective panel is empty", async () => {
    const provider = await startProviderDouble([]);
    try {
      const runId = await createRun("claim-panel-empty", 10, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: "runner-test:claim-panel-empty"
      });
      let claimProbeCalls = 0;
      const runner = runnerWithEndpoint(provider.endpoint, {
        ...runnerSettings(),
        claimTimeProbe: async () => {
          claimProbeCalls += 1;
          return { state: "ABSENT", modelId: null, failureCode: "CLAIM_PROBE_TRANSPORT_FAILED" };
        }
      });

      await expect(runner.executeWorkItem(workItemId)).rejects.toMatchObject({
        code: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM"
      });
      expect(claimProbeCalls).toBe(1);
      expect(provider.calls()).toBe(0);
      const absent = await database.pool.query<{ state: string; failure_code: string }>(
        `SELECT state, failure_code FROM core.provider_probe
         WHERE provider_ref='provider:test-layer' ORDER BY probed_at DESC LIMIT 1`
      );
      expect(absent.rows[0]).toEqual({ state: "ABSENT", failure_code: "CLAIM_PROBE_TRANSPORT_FAILED" });
    } finally { await provider.stop(); }
  });

  it("refuses beyond-max depth-6 M=2 with RUN_DEPTH_PARAMS_INVALID before persisting any model call", async () => {
    // DR-172 ratifies coverage for depths 1..5, so DR-157's depth bound is
    // now the first guard a beyond-table depth meets; the load-bearing
    // property stays: typed refusal, zero spend.
    const primary = await startProviderDouble([]);
    const secondary = await startProviderDouble([]);
    try {
      const runId = await createRun("xrev-01-depth-6-envelope-refusal", 204, 2, 6);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: "runner-test:xrev-01-depth-6-envelope-refusal"
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint,
        model: "test-layer/primary-model",
        maker: "primary-test-maker"
      }), {
        ...runnerSettings(),
        maker: "primary-test-maker",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint,
            model: "test-layer/secondary-model",
            maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      await expect(runner.executeWorkItem(workItemId)).rejects.toMatchObject({
        code: "RUN_DEPTH_PARAMS_INVALID"
      });
      expect(primary.calls()).toBe(0);
      expect(secondary.calls()).toBe(0);
      const calls = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'",
        [runId]
      );
      expect(calls.rows[0]?.count).toBe("0");
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  });

  it("calls the depth guard for a mono-maker run before persisting any model call", async () => {
    const provider = await startProviderDouble([]);
    try {
      const runId = await createRun("xrev-01-depth-6-mono-envelope-refusal", 780, 1, 6);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: "runner-test:xrev-01-depth-6-mono-envelope-refusal"
      });

      await expect(runnerWithEndpoint(provider.endpoint).executeWorkItem(workItemId)).rejects.toMatchObject({
        code: "RUN_DEPTH_PARAMS_INVALID"
      });
      expect(provider.calls()).toBe(0);
      const calls = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'",
        [runId]
      );
      expect(calls.rows[0]?.count).toBe("0");
    } finally {
      await provider.stop();
    }
  });

  it("runs a depth-2 two-maker tree and preserves the single-root disclosure at envelope terminal", async () => {
    // T10 / codex r2 B1: the provider double is CLASS-KEYED, so each queue's first
    // JUDGE entry is that maker's ROOT. The two roots MUST end up strictly
    // unequal, with the FIRST-CONFIGURED one WEAKER — otherwise the served-root
    // oracle below cannot tell the live max-strength selector from the retired
    // provider-order rule (a tied first root satisfies both), and the lawful
    // lexicographic tiebreak makes the winner depend on which random UUID sorts
    // first. Both defects were live in the r2 version of this fixture.
    // On the new grading a point's score is the other maker's grade, so each panel member mirrors the point's own
    // judgement (MIRROR_PANEL): the roots' judgements still set their strengths.
    const WEAK_FIRST_CONFIGURED_ROOT = 0.3;
    const STRONG_SECOND_CONFIGURED_ROOT = 0.9;
    const primary = await startProviderDouble(
      [
        judgementDouble("Primary maker position 1", WEAK_FIRST_CONFIGURED_ROOT),
        ...Array.from({ length: 7 }, (_, index) => judgementDouble(`Primary maker position ${index + 2}`)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary review ${index + 1}`))
      ],
      MIRROR_PANEL
    );
    const secondary = await startProviderDouble(
      [
        judgementDouble("Secondary maker position 1", STRONG_SECOND_CONFIGURED_ROOT),
        ...Array.from({ length: 7 }, (_, index) => judgementDouble(`Secondary maker position ${index + 2}`)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("dispute", `Secondary review ${index + 1}`))
      ],
      MIRROR_PANEL
    );
    try {
      // Sixteen authored calls plus one cross-maker review per authored node
      // plus — since T3/S2-2 — one PANEL assessment per authored node from the
      // single non-author maker (M=2 ⇒ M−1 = 1) exactly fill this test-layer
      // envelope: 16 + 16 + 16 = 48.
      // The serve gate therefore takes its real envelope-terminal path with
      // zero composer/conformance calls and zero external model calls.
      // J12 coherence: the pinned ceiling is provisioning; every assertion in
      // this fixture — including ENVELOPE_EXHAUSTED — is unchanged.
      const runId = await createRun("hyg-01-depth-2-two-maker", 48, 2, 2);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: "runner-test:hyg-01-depth-2-two-maker"
      });
      const primaryGateway = createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint,
        model: "test-layer/primary-model",
        maker: "primary-test-maker"
      });
      const secondaryGateway = createPostgresProviderGateway(runnerPool, {
        endpoint: secondary.endpoint,
        model: "test-layer/secondary-model",
        maker: "secondary-test-maker"
      });
      const runner = new WalkingSkeletonRunner(runnerPool, primaryGateway, {
        ...runnerSettings(),
        maker: "primary-test-maker",
        critique: {
          provider: secondaryGateway,
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        },
        scoringOperator: {
          deploymentRowValue: "accumulate",
          registerRef: "test-layer:DR-144"
        }
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      // T3/S2-2 + J12 — DISCLOSED DEVIATION from "assertions unchanged", and the only
      // one in this file. These two numbers are per-provider CALL COUNTS, and a new
      // lawful call class necessarily moves them: across 16 nodes split 8/8 between the
      // two makers, each provider now serves its 16 original legs plus 8 panel
      // assessments of the OTHER maker's nodes (M−1 = 1 per authored node) = 24.
      // The fixture's SUBJECT is untouched: still 16 nodes, still the real
      // envelope-terminal path, still the single-root disclosure — all asserted below.
      expect(primary.calls()).toBe(24);
      expect(secondary.calls()).toBe(24);

      const nodes = await database.pool.query<{ node_id: string }>(
        "SELECT node_id FROM core.node WHERE run_id=$1 ORDER BY created_at_seq",
        [runId]
      );
      // Kills both `if (leg.round > 1) break` and hard-coded depth 1: each
      // mutation leaves only eight nodes and removes every r2 call site.
      expect(nodes.rows).toHaveLength(16);
      const expansionCalls = await database.pool.query<{ call_site_key: string }>(
        `SELECT call_site_key FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='MODEL_CALL' AND call_site_key LIKE 'JUDGE:%:root%:r%'
         ORDER BY call_site_key`,
        [runId]
      );
      expect(expansionCalls.rows.filter((row) => row.call_site_key.includes(":r1:"))).toHaveLength(4);
      expect(expansionCalls.rows.filter((row) => row.call_site_key.includes(":r2:"))).toHaveLength(8);

      // T7 / J15(a) + J15(d): the stopping rule is LIVE in this loop, evaluated at
      // the DERIVED global round boundary — round k completes when every root has
      // finished round k, which in this root-major plan is the last leg carrying
      // round k. Two rounds, two boundaries, and every one of them PROPAGATION:
      // the boundary reaches no provider, so it cannot spend the envelope this
      // fixture exhausts exactly.
      const stoppingRounds = await database.pool.query<{ call_site_key: string; action_kind: string }>(
        `SELECT call_site_key, action_kind FROM ledger.ledger_entry
         WHERE run_id=$1 AND call_site_key LIKE 'STOPPING:round:%' ORDER BY sequence`,
        [runId]
      );
      expect(stoppingRounds.rows.map((row) => row.call_site_key))
        .toEqual(["STOPPING:round:1", "STOPPING:round:2"]);
      expect(new Set(stoppingRounds.rows.map((row) => row.action_kind))).toEqual(new Set(["PROPAGATION"]));
      const stoppingModelCalls = await database.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ledger.ledger_entry
         WHERE run_id=$1 AND call_site_key LIKE 'STOPPING:round:%' AND action_kind='MODEL_CALL'`,
        [runId]
      );
      expect(stoppingModelCalls.rows[0]?.count).toBe("0");

      const reviews = await database.pool.query<{
        node_id: string;
        author_maker: string;
        reviewer_maker: string;
        outcome: string;
      }>(
        `SELECT review.node_id, author.maker AS author_maker,
                reviewer.maker AS reviewer_maker, review.outcome
         FROM ledger.node_review AS review
         JOIN ledger.raw_artifact AS author ON author.raw_artifact_id=review.author_raw_artifact_ref
         JOIN ledger.raw_artifact AS reviewer ON reviewer.raw_artifact_id=review.review_raw_artifact_ref
         WHERE review.run_id=$1 ORDER BY review.at_seq`,
        [runId]
      );
      // Kills removal of the review loop, hard-coded partial coverage, or a
      // selector mutation from `!==` to `===`.
      expect(reviews.rows).toHaveLength(16);
      expect(reviews.rows.every((row) => row.author_maker !== row.reviewer_maker)).toBe(true);
      expect(new Set(reviews.rows.map((row) => row.outcome))).toEqual(new Set(["agree", "dispute"]));
      expect(await new JudgementRepository(database.pool).readLatestReviewerMaker(
        runId,
        reviews.rows[0]!.author_maker
      )).toBe(reviews.rows.filter((row) => row.author_maker === reviews.rows[0]!.author_maker).at(-1)!.reviewer_maker);

      const firstNode = await database.pool.query<{ node_id: string; provenance_ref: string }>(
        `SELECT node_id, provenance_ref::text FROM core.node WHERE run_id=$1 ORDER BY created_at_seq LIMIT 1`,
        [runId]
      );
      await expect(recordNodeReviewAlone(database.pool, {
        runId,
        nodeId: firstNode.rows[0]!.node_id,
        authorRawArtifactRef: firstNode.rows[0]!.provenance_ref,
        reviewRawArtifactRef: firstNode.rows[0]!.provenance_ref,
        outcome: "agree",
        reasons: ["mutation probe"]
      })).rejects.toThrow(/PRODUCER_GRADING_FORBIDDEN/);

      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const projection = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:hyg-01-depth-2-two-maker");
      // Kills the PANEL-01 call-site regression that replaces rather than
      // appends envelope-terminal records.
      expect(projection?.condition_marks).toEqual(expect.arrayContaining([
        "UNSERVED-MAKER-POSITION",
        "ENVELOPE_EXHAUSTED"
      ]));
      const unservedRecord = projection?.condition_mark_records.find(
        (record) => record.mark === "UNSERVED-MAKER-POSITION"
      );
      // T10 (codex r1 B2, corrected per codex r2 B1): the record carries the LIVE
      // rule AND its subject is the STRICTLY strongest root, read from the run's
      // own node_strength_record. Roots are ordered by creation, so the first row
      // is the FIRST-CONFIGURED maker's root. On the new grading the live rule is
      // the comparing judges', and the envelope this fixture exhausts leaves no
      // judge asked (the doubles' call counts above), so no vote counts and the
      // honest final strength decides, as that rule says.
      expect(unservedRecord).toMatchObject({
        served_root_rule: SERVED_ROOT_SELECTION_RULE_JUDGES
      });
      const rootStrengthRows = await database.pool.query<{ node_id: string; strength: string }>(
        `SELECT strength.node_id, strength.strength::text
           FROM ledger.node_strength_record AS strength
           JOIN ledger.propagation_run AS propagation
             ON propagation.propagation_run_id = strength.propagation_run_id
           JOIN core.node AS node ON node.node_id = strength.node_id
          WHERE propagation.run_id = $1 AND node.parent_node_id IS NULL
          ORDER BY node.created_at_seq`,
        [runId]
      );
      expect(rootStrengthRows.rowCount).toBe(2);
      const firstConfiguredRoot = {
        nodeId: rootStrengthRows.rows[0]!.node_id,
        strength: Number(rootStrengthRows.rows[0]!.strength)
      };
      const secondConfiguredRoot = {
        nodeId: rootStrengthRows.rows[1]!.node_id,
        strength: Number(rootStrengthRows.rows[1]!.strength)
      };

      // (1) THE PIN, asserted BEFORE the winner assertion. If a fixture change
      //     ever re-ties the roots, this fails here — loudly — instead of
      //     silently disarming everything below it, which is exactly what the r2
      //     version of this oracle did.
      expect(secondConfiguredRoot.strength).toBeGreaterThan(firstConfiguredRoot.strength);

      // (2) The served root is the STRICT winner, which is NOT the first
      //     configured one. A selector that went back to provider order serves
      //     `firstConfiguredRoot` and fails here; the lexicographic tiebreak
      //     cannot decide this run, because there is no tie to break.
      expect(unservedRecord?.subject_ref).toBe(secondConfiguredRoot.nodeId);
      expect(unservedRecord?.subject_ref).not.toBe(firstConfiguredRoot.nodeId);

      // (3) The disclosure names BOTH roots by the ids the strengths gave us —
      //     never by a hard-coded maker name, which under the lawful tiebreak
      //     depended on which random UUID happened to sort first.
      expect(unservedRecord?.reason).toContain(secondConfiguredRoot.nodeId);
      expect(unservedRecord?.reason).toContain(firstConfiguredRoot.nodeId);
      expect(unservedRecord?.affected_node_ids).toEqual(
        expect.arrayContaining([firstConfiguredRoot.nodeId, secondConfiguredRoot.nodeId])
      );
      expect(projection?.nodes).toHaveLength(16);
      expect(projection?.nodes.every((node) => node.review !== null)).toBe(true);
      // If the shipped served-node set is widened to both roots, the same
      // fixture fails typed-loud at FIXED_SINGLE_ROOT_SERVE_VIOLATED.
      expect(projection?.number_slots.filter((slot) => slot.status === "PRESENT")).toHaveLength(0);
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  });

  it("wires the latest persisted reviewer into three-maker rotation on real PostgreSQL", async () => {
    const makerA = await startProviderDouble([
      ...Array.from({ length: 5 }, (_, index) => judgementDouble(`Rotation A position ${index + 1}`)),
      ...Array.from({ length: 15 }, (_, index) => reviewDouble("agree", `Rotation A review ${index + 1}`))
    ]);
    const makerB = await startProviderDouble([
      ...Array.from({ length: 5 }, (_, index) => judgementDouble(`Rotation B position ${index + 1}`)),
      ...Array.from({ length: 15 }, (_, index) => reviewDouble("dispute", `Rotation B review ${index + 1}`))
    ]);
    const makerC = await startProviderDouble([
      ...Array.from({ length: 5 }, (_, index) => judgementDouble(`Rotation C position ${index + 1}`)),
      ...Array.from({ length: 15 }, (_, index) => reviewDouble("cannot-assess", `Rotation C review ${index + 1}`))
    ]);
    try {
      // J12 coherence: at M=3 each authored node draws two PANEL assessments
      // (M−1). The envelope is provisioning here, not this fixture's subject —
      // the subject is reviewer ROTATION — so the ceiling is raised to keep the
      // rotation reachable. Assertions unchanged.
      const runId = await createRun("grok-01-three-maker-review-rotation", 60, 3, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: "runner-test:grok-01-three-maker-review-rotation"
      });
      const gatewayA = createPostgresProviderGateway(runnerPool, {
        endpoint: makerA.endpoint, model: "test-layer/rotation-a", maker: "rotation-maker-a"
      });
      const gatewayB = createPostgresProviderGateway(runnerPool, {
        endpoint: makerB.endpoint, model: "test-layer/rotation-b", maker: "rotation-maker-b"
      });
      const gatewayC = createPostgresProviderGateway(runnerPool, {
        endpoint: makerC.endpoint, model: "test-layer/rotation-c", maker: "rotation-maker-c"
      });
      const runner = new WalkingSkeletonRunner(runnerPool, gatewayA, {
        ...runnerSettings(),
          providerRef: "provider:test-layer",
        maker: "rotation-maker-a",
        critique: {
          provider: gatewayB,
          providerRef: "provider:test-layer:secondary",
          maker: "rotation-maker-b"
        },
        additionalMakers: [{
          provider: gatewayC,
          providerRef: "provider:test-layer:third",
          maker: "rotation-maker-c"
        }],
        scoringOperator: {
          deploymentRowValue: "accumulate",
          registerRef: "test-layer:DR-144"
        },
      });

      await expect(runner.executeWorkItem(workItemId)).resolves.toMatchObject({ kind: "COMPLETED" });
      const reviews = await database.pool.query<{ author_maker: string; reviewer_maker: string }>(
        `SELECT author.maker AS author_maker, reviewer.maker AS reviewer_maker
         FROM ledger.node_review AS review
         JOIN ledger.raw_artifact AS author ON author.raw_artifact_id=review.author_raw_artifact_ref
         JOIN ledger.raw_artifact AS reviewer ON reviewer.raw_artifact_id=review.review_raw_artifact_ref
         WHERE review.run_id=$1 ORDER BY review.at_seq`,
        [runId]
      );
      const reviewersFor = (author: string): readonly string[] => reviews.rows
        .filter((row) => row.author_maker === author)
        .map((row) => row.reviewer_maker);
      // Owner ruling 2026-10-10 (PR #131): the turn goes round THIS debate's seeded circle, not panel order. An
      // author's first review goes to the maker after it round the circle; each later one moves on from the latest
      // PERSISTED reviewer, which with three makers alternates the other two. A runner that ignored the latest
      // reviewer would give every author its first pick five times.
      const makers = ["rotation-maker-a", "rotation-maker-b", "rotation-maker-c"] as const;
      const circle = reviewerTurnOrder(runId, makers);
      expect([...circle].sort()).toEqual([...makers]);
      for (const author of makers) {
        const at = circle.indexOf(author);
        const first = circle[(at + 1) % 3]!;
        const second = circle[(at + 2) % 3]!;
        expect(reviewersFor(author)).toEqual([first, second, first, second, first]);
      }
    } finally {
      await makerC.stop();
      await makerB.stop();
      await makerA.stop();
    }
  });

  it("leaves a failed review honestly absent and makes the authored opinions unservable", async () => {
    const primary = await startProviderDouble([
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary depth-1 position ${index + 1}`)),
      ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary review ${index + 1}`))
    ]);
    const secondary = await startProviderDouble([
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary depth-1 position ${index + 1}`)),
      JSON.stringify({ outcome: "fabricated-pass", reasons: ["outside the closed vocabulary"] }),
      ...Array.from({ length: 3 }, (_, index) => reviewDouble("cannot-assess", `Secondary review ${index + 2}`))
    ]);
    try {
      const runId = await createRun("xrev-01-failed-review-absence", 16, 2, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: "runner-test:xrev-01-failed-review-absence"
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint,
        model: "test-layer/primary-model",
        maker: "primary-test-maker"
      }), {
        ...runnerSettings(),
        maker: "primary-test-maker",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint,
            model: "test-layer/secondary-model",
            maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      await expect(runner.executeWorkItem(workItemId)).rejects.toMatchObject({
        code: "NODE_REVIEW_UNAVAILABLE"
      });
      const reviews = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM ledger.node_review WHERE run_id=$1",
        [runId]
      );
      const answers = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM serve.answer WHERE run_id=$1",
        [runId]
      );
      // Kills fabricating cannot-assess in the catch path and kills continuing
      // into a served answer with incomplete coverage.
      expect(reviews.rows[0]?.count).toBe("0");
      expect(answers.rows[0]?.count).toBe("0");
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  });

  it("T33 serves over the judged graph while retaining a class-H subtree as disclosed unjudged material", async () => {
    const composition = JSON.stringify({ segments: [
      { segment_id: "segment:verdict", text: "The judged position survives.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
      { segment_id: "segment:research", text: "Check an independent source.", node_refs: [], served_number_refs: [] }
    ] });
    const primary = await startProviderDouble([
      judgementDouble("Primary hidden-frame position 1"),
      reviewDouble("agree", "Primary review 1"),
      judgementDouble("Primary hidden-frame position 2"),
      judgementDouble("Primary hidden-frame position 3"),
      { status: 503 }, { status: 503 },
      reviewDouble("agree", "Primary review 3"),
      judgementDouble("Primary hidden-frame position 4"),
      reviewDouble("agree", "Primary review 4"),
      composition,
      evaluatorSatisfied()
    ]);
    const secondary = await startProviderDouble([
      judgementDouble("Secondary hidden-frame position 1"),
      reviewDouble("dispute", "Secondary review 1"),
      judgementDouble("Secondary hidden-frame position 2"),
      judgementDouble("Secondary hidden-frame position 3"),
      reviewDouble("dispute", "Secondary review 2"),
      reviewDouble("dispute", "Secondary review 3"),
      judgementDouble("Secondary hidden-frame position 4"),
      reviewDouble("dispute", "Secondary review 4")
    ]);
    try {
      const question = `resil01-class-h-${digitsOnlyId()}`;
      const runId = await createRun(question, 40, 2, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `resil01-class-h:${runId}`
      });
      const runRepository = new RunRepository(database.pool);
      const record = (event: HoldProgressEvent) => runRepository.recordRunLifecycleEvent({
        runId: event.runId,
        kind: event.kind,
        value: {
          state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
          hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
          transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
        }
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "test-layer/primary-model", maker: "primary-test-maker"
      }), {
        ...runnerSettings(),
        maker: "primary-test-maker",
        claimMs: 1_204_000,
        runDeathPolicy: { cooldownMs: 600_000, finalRetryAttempts: 1, maxCooldownHoldsPerRun: 2 },
        hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
        holdRecorder: {
          countCooldownHolds: (candidateRunId) => runRepository.countCooldownHolds(candidateRunId),
          record,
          wait: async () => undefined
        },
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "test-layer/secondary-model", maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const answer = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, `asker:${question}`);
      expect(answer?.condition_marks).toContain("HIDDEN-UNJUDGEABLE");
      const hiddenRecord = answer?.condition_mark_records.find((candidate) => candidate.mark === "HIDDEN-UNJUDGEABLE");
      expect(hiddenRecord).toMatchObject({
        call_site_key: expect.stringMatching(/^JUDGE:review:/),
        terminal_transport_outcome: "FAILED",
        excluded_from_served_number: true
      });
      const hiddenNodeId = hiddenRecord?.affected_node_ids[0];
      if (hiddenNodeId === undefined) throw new Error("TEST_EXPECTED_HIDDEN_NODE");
      expect(answer?.nodes.find((node) => node.node_id === hiddenNodeId)).toMatchObject({
        final_strength: null,
        condition_marks: expect.arrayContaining(["HIDDEN-UNJUDGEABLE"])
      });
      // DR-184 C-3/T16/T17: a superseding write keeps v1 byte-identical and
      // threads the computed version through answer, marks and served number.
      const serveRepository = new ServeRepository(database.pool);
      const source = await serveRepository.readReviewCatchUpSource(runId);
      const v1Before = await database.pool.query<{ payload: unknown }>(
        `SELECT jsonb_build_object(
           'answer', (SELECT to_jsonb(a) FROM serve.answer a WHERE a.answer_id=$1 AND a.answer_version=1),
           'marks', (SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.at_seq),'[]'::jsonb)
                     FROM serve.condition_mark m WHERE m.answer_id=$1 AND m.answer_version=1),
           'numbers', (SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.served_number_id),'[]'::jsonb)
                       FROM serve.served_number n WHERE n.answer_id=$1 AND n.answer_version=1)
         ) AS payload`, [source.answerId]
      );
      const records = source.answer.condition_mark_records.map((record): PreservedConditionMarkRecord => ({
        mark: record.mark as ConditionMarkRecord["mark"], scope: record.scope, subjectRef: record.subject_ref,
        reason: record.reason, liftPath: record.lift_path, servedRootRule: record.served_root_rule,
        affectedNodeIds: record.affected_node_ids, callSiteKey: record.call_site_key,
        plannedLegCount: record.planned_leg_count,
        terminalTransportOutcome: record.terminal_transport_outcome,
        hiddenStrength: record.hidden_strength, hiddenScoreThreshold: record.hidden_score_threshold,
        hiddenScoreThresholdSourceRef: record.hidden_score_threshold_source_ref,
        excludedFromServedNumber: record.excluded_from_served_number,
        judgedBasisCount: record.judged_basis_count
      }));
      const v2 = await serveRepository.persist({
        runId, workItemId, factBundleVersion: source.factBundleVersion,
        factBundleContentHash: createHash("sha256").update(JSON.stringify(source.factBundle)).digest("hex"),
        factBundle: source.factBundle,
        result: {
          terminal: source.answer.terminal, answerForm: source.answer.answer_form,
          factBundle: source.factBundle, gateTrace: [], conditionMarks: source.answer.condition_marks,
          conformance: [], coverageMode: "NOT_RUN", segments: [],
          compositionBudget: { tier: "low", bound: 1, registerRowKey: "test", registerVersion: 1, sourceRef: "test" },
          confidenceBand: source.answer.confidence_band,
          bandCeiling: source.answer.band_ceiling === null ? null : {
            label: source.answer.band_ceiling.label, basis: source.answer.band_ceiling.basis,
            registerRowKey: source.answer.band_ceiling.register_row_key,
            registerVersion: source.answer.band_ceiling.register_version,
            sourceRef: source.answer.band_ceiling.source_ref,
            liftPath: source.answer.band_ceiling.lift_path
          },
          projections: { reversalPoint: source.answer.reversal_point,
            buildsOnPrevious: source.factBundle.buildsOnPrevious,
            memoryDisclosure: source.factBundle.memoryDisclosure }
        } as never,
        segments: source.answer.composed_text.map((segment) => ({
          segmentId: segment.segment_id, text: segment.text, loadBearing: segment.load_bearing,
          assertedNodeRefs: [], servedNumberRefs: segment.served_number_refs
        })),
        compositionRawArtifactRef: null, compositionAttempt: 0, conformanceRawArtifactRefs: [],
        conditionMarkRecords: records,
        servedNumber: source.servedNumber === null ? null : {
          numberRef: source.servedNumber.numberRef, value: source.servedNumber.value,
          numberKind: source.servedNumber.numberKind, sourceRef: source.servedNumber.sourceRef,
          producer: source.servedNumber.producer, replayHandle: source.servedNumber.replayHandle,
          propagationRunId: source.servedNumber.propagationRunId
        },
        supersedes: { answerId: source.answerId }
      });
      expect(v2).toMatchObject({ answerId: source.answerId, answerVersion: 2 });
      const versionRows = await database.pool.query<{ table_name: string; answer_version: number }>(
        `SELECT 'answer' AS table_name, answer_version FROM serve.answer WHERE answer_id=$1 AND answer_version=2
         UNION ALL SELECT 'mark', answer_version FROM serve.condition_mark WHERE answer_id=$1 AND answer_version=2
         UNION ALL SELECT 'number', answer_version FROM serve.served_number WHERE answer_id=$1 AND answer_version=2`,
        [source.answerId]
      );
      expect(new Set(versionRows.rows.map((row) => row.answer_version))).toEqual(new Set([2]));
      expect(new Set(versionRows.rows.map((row) => row.table_name))).toEqual(new Set(["answer", "mark", "number"]));
      const referencedRows = await database.pool.query<{
        answer_version: number; composed_text_id: string | null; conformance_record_id: string | null;
      }>(
        `SELECT answer_version, composed_text_id, conformance_record_id
         FROM serve.answer WHERE answer_id=$1 AND answer_version IN (1,2)
         ORDER BY answer_version`,
        [source.answerId]
      );
      expect(referencedRows.rows[1]?.composed_text_id).toBe(referencedRows.rows[0]?.composed_text_id);
      expect(referencedRows.rows[1]?.conformance_record_id).toBe(referencedRows.rows[0]?.conformance_record_id);
      const v1After = await database.pool.query<{ payload: unknown }>(
        `SELECT jsonb_build_object(
           'answer', (SELECT to_jsonb(a) FROM serve.answer a WHERE a.answer_id=$1 AND a.answer_version=1),
           'marks', (SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.at_seq),'[]'::jsonb)
                     FROM serve.condition_mark m WHERE m.answer_id=$1 AND m.answer_version=1),
           'numbers', (SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.served_number_id),'[]'::jsonb)
                       FROM serve.served_number n WHERE n.answer_id=$1 AND n.answer_version=1)
         ) AS payload`, [source.answerId]
      );
      expect(v1After.rows[0]?.payload).toEqual(v1Before.rows[0]?.payload);
      expect((await serveRepository.readAnswerProjection(source.answerId, `asker:${question}`))?.answer_version).toBe(2);
      expect((await serveRepository.readAnswerProjection(source.answerId, `asker:${question}`, 1))?.answer_version).toBe(1);
      const ddlClient = await database.pool.connect();
      try {
        await ddlClient.query("BEGIN");
        await expect(ddlClient.query(
          `INSERT INTO serve.condition_mark (
             answer_id, answer_version, mark, scope, subject_ref, reason,
             call_site_key, terminal_transport_outcome, excluded_from_served_number,
             judged_basis_count, at_seq
           ) VALUES ($1,2,'DERIVED-STANDING-UNREVIEWED','node',$2,'ddl-positive',
             'JUDGE:review:test','FAILED',false,1,ledger.allocate_sequence())`,
          [source.answerId, hiddenNodeId]
        )).resolves.toBeDefined();
        await ddlClient.query("SAVEPOINT invalid_d_missing_count");
        await expect(ddlClient.query(
          `INSERT INTO serve.condition_mark (
             answer_id, answer_version, mark, scope, subject_ref, reason,
             call_site_key, terminal_transport_outcome, excluded_from_served_number,
             judged_basis_count, at_seq
           ) VALUES ($1,2,'DERIVED-STANDING-UNREVIEWED','node',$2,'ddl-negative',
             'JUDGE:review:test','FAILED',false,NULL,ledger.allocate_sequence())`,
          [source.answerId, hiddenNodeId]
        )).rejects.toThrow();
        await ddlClient.query("ROLLBACK TO SAVEPOINT invalid_d_missing_count");
        await ddlClient.query("SAVEPOINT invalid_non_d_count");
        await expect(ddlClient.query(
          `INSERT INTO serve.condition_mark (
             answer_id, answer_version, mark, scope, subject_ref, reason,
             judged_basis_count, at_seq
           ) VALUES ($1,2,'UNAUTHORED-BRANCH-HALTED','node',$2,'ddl-negative',
             1,ledger.allocate_sequence())`,
          [source.answerId, hiddenNodeId]
        )).rejects.toThrow();
        await ddlClient.query("ROLLBACK TO SAVEPOINT invalid_non_d_count");
      } finally {
        await ddlClient.query("ROLLBACK");
        ddlClient.release();
      }
      const storedNodes = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM core.node WHERE run_id=$1", [runId]
      );
      expect(storedNodes.rows[0]?.count).toBe("8");
      // The served number is the judged standing's propagation over the graph the new grading serves from: the stored
      // graph under engine 2's link rules (a disputed point at the disputed weight), seeded with the reviewed points.
      // `newGradingServeGraph` applies those rules with the code's own `engineLinkedGraph`, so this check proves the
      // runner serves from that graph, not the rules' values; the number worked by hand below pins those.
      const servedGraph = await newGradingServeGraph(runId, await new GraphRepository(database.pool).materialiseSnapshot(runId));
      const targetNodeIds = [...new Set(servedGraph.snapshot.arrows
        .filter((arrow) => arrow.targetKind === "NODE")
        .map((arrow) => arrow.targetNodeId!))];
      const judged = evaluate(projectJudgedStanding({
        ...servedGraph.snapshot,
        operatorResolutions: targetNodeIds.map((parentNodeId) => ({
          parentNodeId, operator: "accumulate" as const, suppliedBy: "deployment" as const
        }))
      }, servedGraph.reviewedNodeIds).snapshot);
      const servedNode = answer?.nodes.find((node) => node.node_id !== hiddenNodeId && node.final_strength !== null);
      expect(servedNode?.final_strength?.value).toBe(
        judged.strengths.find((row) => row.nodeId === servedNode?.node_id)?.strength
      );
      // One number worked by hand, independent of the code above. Every point here is graded by the default panel member:
      // clarity 1 and the six other measures 0, each weighted 0.142857, so its grade is 0.142857. The secondary disputed
      // every primary point, and a disputed point counts at the disputed weight 0.7. A primary leaf (no arrow into it)
      // keeps its own strength, so it serves at 0.142857 x 0.7.
      const primaryLeaf = answer?.nodes.find((node) => node.maker_lineage?.maker === "primary-test-maker"
        && node.final_strength !== null
        && !servedGraph.snapshot.arrows.some((arrow) => arrow.targetKind === "NODE" && arrow.targetNodeId === node.node_id));
      expect(primaryLeaf).toBeDefined();
      expect(primaryLeaf?.final_strength?.value).toBeCloseTo(0.142857 * 0.7, 12);
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  });

  /**
   * T6 r2 / J14 — the SECOND route into hidden-unjudgeable gets its disclosure.
   *
   * This is T33's fixture with one byte-level change: the review that T33 kills
   * with transport failures (`{status:503}` twice) instead comes back as an
   * honest `cannot-assess`. The reviewer was reached, answered, and said it
   * could not judge. Under T6's outcome filter that node has no judged basis
   * and lands in exactly the same class — but the class-H record schema demands
   * a transport outcome that truthfully does not exist here, so before J14 the
   * node left the served graph with NO record and NO mark: a silent skip, which
   * goal 26 forbids.
   *
   * The two assertions are the two halves of the consequence: the answer
   * discloses the route (naming the review outcome instead of a transport
   * outcome), and the review-catch-up lane can still READ that disclosure —
   * `transportFields` threw CATCH_UP_DISCLOSURE_MISMATCH for any hidden node
   * whose record was missing, so the silent route did not merely under-disclose,
   * it stopped the catch-up lane on every run containing one.
   */
  const runCannotAssessClassHScenario = async () => {
    const composition = JSON.stringify({ segments: [
      { segment_id: "segment:verdict", text: "The judged position survives.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
      { segment_id: "segment:research", text: "Check an independent source.", node_refs: [], served_number_refs: [] }
    ] });
    const primary = await startProviderDouble([
      judgementDouble("Primary unassessable-frame position 1"),
      reviewDouble("agree", "Primary review 1"),
      judgementDouble("Primary unassessable-frame position 2"),
      judgementDouble("Primary unassessable-frame position 3"),
      reviewDouble("cannot-assess", "Primary cannot assess position 2"),
      reviewDouble("agree", "Primary review 3"),
      judgementDouble("Primary unassessable-frame position 4"),
      reviewDouble("agree", "Primary review 4"),
      composition,
      evaluatorSatisfied()
    ]);
    const secondary = await startProviderDouble([
      judgementDouble("Secondary unassessable-frame position 1"),
      reviewDouble("agree", "Secondary review 1"),
      judgementDouble("Secondary unassessable-frame position 2"),
      judgementDouble("Secondary unassessable-frame position 3"),
      reviewDouble("agree", "Secondary review 2"),
      reviewDouble("agree", "Secondary review 3"),
      judgementDouble("Secondary unassessable-frame position 4"),
      reviewDouble("agree", "Secondary review 4")
    ]);
    try {
      const question = `t06-cannot-assess-class-h-${digitsOnlyId()}`;
      // The older grading's own rule: a cannot-assess review hides the point. The new grading has the point investigated by
      // a maker that is neither its author nor its reviewer; in this two-maker debate there is none, so the investigation
      // is skipped and the point stands at a reduced weight (UNASSESSED-AT-REDUCED-WEIGHT): no HIDDEN-UNJUDGEABLE, and
      // nothing left set aside for the catch-up lane to read.
      const runId = await createRun(question, 40, 2, 1, `asker:${question}`, fixtureReceipt(40, 2, 1, OLDER_GRADING));
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `t06-cannot-assess-class-h:${runId}`
      });
      const runRepository = new RunRepository(database.pool);
      const scoringOperator = { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" } as const;
      const settings = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "test-layer/primary-model", maker: "primary-test-maker"
      }), {
        ...settings,
        maker: "primary-test-maker",
        claimMs: 1_204_000,
        runDeathPolicy: { cooldownMs: 600_000, finalRetryAttempts: 1, maxCooldownHoldsPerRun: 2 },
        hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
        holdRecorder: {
          countCooldownHolds: (candidateRunId) => runRepository.countCooldownHolds(candidateRunId),
          record: (event: HoldProgressEvent) => runRepository.recordRunLifecycleEvent({
            runId: event.runId,
            kind: event.kind,
            value: {
              state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
              hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
              transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
            }
          }),
          wait: async () => undefined
        },
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "test-layer/secondary-model", maker: "secondary-test-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "secondary-test-maker"
        },
        scoringOperator
      });

      const result = await runner.executeWorkItem(workItemId);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      // The run really did take the honest-cannot-assess route, not a transport
      // death: exactly one stored review says so, and no review call was lost.
      const outcomes = await database.pool.query<{ outcome: string; count: string }>(
        "SELECT outcome, count(*)::text AS count FROM ledger.node_review WHERE run_id=$1 GROUP BY outcome ORDER BY outcome",
        [runId]
      );
      expect(outcomes.rows).toEqual([
        { outcome: "agree", count: "7" },
        { outcome: "cannot-assess", count: "1" }
      ]);

      return {
        runId,
        settings,
        scoringOperator,
        answer: await new ServeRepository(database.pool)
          .readAnswerProjection(result.answerId, `asker:${question}`)
      };
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  };

  it("T6/J14 discloses the cannot-assess hidden route with the review outcome in place of a transport outcome", async () => {
    const scenario = await runCannotAssessClassHScenario();

    // The mark is raised and its typed record names the REAL reason — the
    // review outcome — where the transport route names a transport outcome.
    // Neither route may name both, and neither may name none.
    expect(scenario.answer?.condition_marks).toContain("HIDDEN-UNJUDGEABLE");
    const hiddenRecord = scenario.answer?.condition_mark_records.find(
      (candidate) => candidate.mark === "HIDDEN-UNJUDGEABLE"
    );
    expect(hiddenRecord).toMatchObject({
      call_site_key: expect.stringMatching(/^JUDGE:review:/),
      terminal_transport_outcome: null,
      review_outcome: "cannot-assess",
      excluded_from_served_number: true
    });
    const hiddenNodeId = hiddenRecord?.affected_node_ids[0];
    if (hiddenNodeId === undefined) throw new Error("TEST_EXPECTED_HIDDEN_NODE");
    expect(scenario.answer?.nodes.find((node) => node.node_id === hiddenNodeId)).toMatchObject({
      final_strength: null,
      condition_marks: expect.arrayContaining(["HIDDEN-UNJUDGEABLE"])
    });

    const answerId = scenario.answer?.answer_id;
    const answerVersion = scenario.answer?.answer_version;
    if (answerId === undefined || answerVersion === undefined) throw new Error("TEST_EXPECTED_ANSWER");

    // T6 r3 / J14 ADDENDUM (2) — the stored row's PROVENANCE is the review row
    // itself. The writer did not take the caller's word for which review it
    // meant: it looked the node's own `cannot-assess` review up in the ledger,
    // and the answer row carries that `node_review_id` under a composite
    // foreign key. So the disclosure cannot drift from the fact it reports.
    const reviews = await database.pool.query<{ node_review_id: string; node_id: string; outcome: string }>(
      `SELECT node_review_id::text, node_id::text, outcome FROM ledger.node_review
        WHERE run_id=$1 ORDER BY outcome, at_seq`,
      [scenario.runId]
    );
    const unassessedReview = reviews.rows.find((row) => row.outcome === "cannot-assess")!;
    const agreedReview = reviews.rows.find((row) => row.outcome === "agree")!;
    expect(unassessedReview.node_id).toBe(hiddenNodeId);
    const storedHidden = await database.pool.query<{
      review_ref: string | null; review_node_ref: string | null; terminal_transport_outcome: string | null;
    }>(
      `SELECT review_ref::text AS review_ref, review_node_ref::text AS review_node_ref,
              terminal_transport_outcome
         FROM serve.condition_mark
        WHERE answer_id=$1 AND answer_version=$2 AND mark='HIDDEN-UNJUDGEABLE'`,
      [answerId, answerVersion]
    );
    expect(storedHidden.rows).toEqual([{
      review_ref: unassessedReview.node_review_id,
      review_node_ref: hiddenNodeId,
      terminal_transport_outcome: null
    }]);

    // What the DATABASE itself refuses, probed against the real constraints in
    // a rolled-back transaction and named one by one — a probe that only shows
    // "something threw" cannot tell a vocabulary rule from a foreign key.
    //
    // The one shape the DDL still ACCEPTS is called out rather than blessed:
    // a transport reason on a node whose review landed is cross-table truth,
    // which no CHECK can express and which J14's addendum (3) explicitly
    // declines to mandate a trigger for. That row is refused by the atomic
    // writer guard instead — proved in `t06-review-teeth-database.test.ts`.
    const ddlClient = await database.pool.connect();
    const probe = (input: {
      readonly transport?: "TIMED_OUT" | "FAILED";
      readonly review?: string;
      readonly reviewRef?: string;
      readonly reviewNodeRef?: string;
      readonly subject?: string;
    }) => ddlClient.query(
      `INSERT INTO serve.condition_mark (
         answer_id, answer_version, mark, scope, subject_ref, reason,
         call_site_key, terminal_transport_outcome, review_outcome,
         review_ref, review_node_ref, excluded_from_served_number, at_seq
       ) VALUES ($1,$2,'HIDDEN-UNJUDGEABLE','node',$3,'ddl-probe',
         'JUDGE:review:test',$4,$5,$6::uuid,$7::uuid,true,ledger.allocate_sequence())`,
      [answerId, answerVersion, input.subject ?? hiddenNodeId,
        input.transport ?? null, input.review ?? null,
        input.reviewRef ?? null, input.reviewNodeRef ?? null]
    );
    const rolledBack = async (name: string, run: () => Promise<unknown>) => {
      await ddlClient.query(`SAVEPOINT ${name}`);
      await run();
      await ddlClient.query(`ROLLBACK TO SAVEPOINT ${name}`);
    };
    try {
      await ddlClient.query("BEGIN");
      // ACCEPTED by DDL, refused by the writer: the transport arm for a node
      // whose review landed. Named as the DDL's honest limit, not as a
      // correct row.
      await rolledBack("transport_arm_ddl_limit", async () => {
        await expect(probe({ transport: "FAILED" })).resolves.toBeDefined();
      });
      // ACCEPTED, and true: the review arm naming this node's own review row.
      await rolledBack("review_arm_true", async () => {
        await expect(probe({
          review: "cannot-assess",
          reviewRef: unassessedReview.node_review_id,
          reviewNodeRef: hiddenNodeId
        })).resolves.toBeDefined();
      });
      // Cardinality (r2's rule, kept): never both, never neither.
      await rolledBack("both_reasons", async () => {
        await expect(probe({
          transport: "FAILED",
          review: "cannot-assess",
          reviewRef: unassessedReview.node_review_id,
          reviewNodeRef: hiddenNodeId
        })).rejects.toThrow(/condition_mark_unjudged_reason_check/);
      });
      await rolledBack("no_reason", async () => {
        await expect(probe({})).rejects.toThrow(/condition_mark_unjudged_reason_check/);
      });
      // J14 addendum (1) at the SQL layer: `agree` and `dispute` both SEED
      // judged standing, so the review arm admits neither.
      for (const [name, outcome] of [["agree_arm", "agree"], ["dispute_arm", "dispute"]] as const) {
        await rolledBack(name, async () => {
          await expect(probe({
            review: outcome,
            reviewRef: agreedReview.node_review_id,
            reviewNodeRef: agreedReview.node_id,
            subject: agreedReview.node_id
          })).rejects.toThrow(/condition_mark_review_outcome_check/);
        });
      }
      // J14 addendum (2) at the SQL layer: the review arm without provenance,
      // with provenance for the WRONG node, and with provenance for a review
      // that reached a judgement — codex's LIE 1 made unspellable.
      await rolledBack("review_arm_no_ref", async () => {
        await expect(probe({ review: "cannot-assess" }))
          .rejects.toThrow(/condition_mark_review_provenance_check/);
      });
      await rolledBack("review_arm_other_subject", async () => {
        await expect(probe({
          review: "cannot-assess",
          reviewRef: unassessedReview.node_review_id,
          reviewNodeRef: agreedReview.node_id
        })).rejects.toThrow(/condition_mark_review_subject_check/);
      });
      await rolledBack("review_arm_judged_row", async () => {
        await expect(probe({
          review: "cannot-assess",
          reviewRef: agreedReview.node_review_id,
          reviewNodeRef: agreedReview.node_id,
          subject: agreedReview.node_id
        })).rejects.toThrow(/condition_mark_review_row_fk/);
      });
    } finally {
      await ddlClient.query("ROLLBACK");
      ddlClient.release();
    }
  });

  /**
   * The consequence T6 r1 could only READ, executed. `prepareVersion` rebuilds
   * every class-H/class-D record from the PREVIOUS answer's records, and a
   * hidden node with no record there is a typed loud stop. So the silent route
   * did not merely under-disclose: it stopped the review-catch-up lane on every
   * run that contained a cannot-assess review, including runs where catch-up
   * had no work to do at all.
   */
  it("T6/J14 the review-catch-up lane reads the cannot-assess disclosure instead of stopping on it", async () => {
    const scenario = await runCannotAssessClassHScenario();
    const source = await new ServeRepository(database.pool).readReviewCatchUpSource(scenario.runId);
    const dependencies = createPostgresReviewCatchUpDependencies({
      pool: database.pool,
      reviewers: [],
      scoringOperator: scenario.scoringOperator,
      propagationContractHash: scenario.settings.propagationContractHash,
      propagationNumberKind: scenario.settings.propagationNumberKind,
      propagationProducer: scenario.settings.propagationProducer,
      judgementSelectionRule: { ...scenario.settings.judgementPolicy!.selectionRule },
      compositionBudget: scenario.settings.servePolicy!.compositionBudgets.low
    });

    const candidate = await dependencies.prepareVersion({
      runId: scenario.runId, answerId: source.answerId, fromVersion: source.answerVersion
    });
    // The set-aside node is still set aside — catch-up cannot repair it
    // (`UNIQUE (node_id)` refuses a second review) — but the lane now READS
    // that state instead of stopping on it.
    expect(candidate.stillSetAside).toBeGreaterThan(0);
  });

  /**
   * T6 r3 / codex r1 N1 — the class-D twin gets its own PRODUCTION arm.
   *
   * r2 proved the cannot-assess route at the production seam for class H only,
   * and proved class D for cannot-assess only at the standing projection. So a
   * mutant that filtered review-outcome disclosures out of `classDReviewRecords`
   * left every J14 production assertion green while restoring, for class D,
   * exactly the silence F-T6-4 says was fixed.
   *
   * This is DR-184 C-5's own fixture with one change: the review that C-5 kills
   * with two transport failures instead comes back as an honest
   * `cannot-assess`. The node keeps its judged arguments, so it still SERVES —
   * it is included in the served number, unlike the class-H route — and the
   * record must name the review outcome, carry the ledger review row, count a
   * positive judged basis, and stay readable by the catch-up lane.
   */
  it("T6/J14 discloses the cannot-assess class-D route, served and counted, with the review outcome as its reason", async () => {
    const scenario = await executeResil01Scenario({
      label: "t06-cannot-assess-class-d",
      // The older grading's own rule: a cannot-assess review leaves the node to stand on its judged arguments. The new
      // grading has it investigated by a maker that is neither its author nor its reviewer; in this two-maker debate there
      // is none, so the investigation is skipped and the node stands at a reduced weight (UNASSESSED-AT-REDUCED-WEIGHT),
      // never as DERIVED-STANDING-UNREVIEWED.
      grading: OLDER_GRADING,
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary D position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary D review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary D position ${index + 1}`)),
        reviewDouble("cannot-assess", "Secondary D cannot assess review 1"),
        ...Array.from({ length: 3 }, (_, index) => reviewDouble("dispute", `Secondary D review ${index + 2}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");

    // The run really took the honest cannot-assess route: one stored review
    // says so, and no review call was lost to transport.
    const outcomes = await database.pool.query<{ outcome: string; count: string }>(
      `SELECT outcome, count(*)::text AS count FROM ledger.node_review
        WHERE run_id=$1 GROUP BY outcome ORDER BY outcome`,
      [scenario.runId]
    );
    expect(outcomes.rows.find((row) => row.outcome === "cannot-assess")).toEqual({
      outcome: "cannot-assess", count: "1"
    });

    // The class-D record names the REVIEW outcome, not a transport outcome,
    // and keeps class D's own presentation contract: a positive judged basis
    // and INCLUSION in the served number.
    expect(scenario.answer?.condition_marks).toContain("DERIVED-STANDING-UNREVIEWED");
    const derivedRecords = (scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "DERIVED-STANDING-UNREVIEWED");
    const unassessedDerived = derivedRecords.find((record) => record.review_outcome !== null);
    expect(unassessedDerived).toMatchObject({
      call_site_key: expect.stringMatching(/^JUDGE:review:/),
      terminal_transport_outcome: null,
      review_outcome: "cannot-assess",
      excluded_from_served_number: false
    });
    expect(unassessedDerived?.judged_basis_count ?? 0).toBeGreaterThan(0);
    const derivedNodeId = unassessedDerived?.subject_ref;
    if (derivedNodeId === undefined) throw new Error("TEST_EXPECTED_DERIVED_NODE");

    // The disclosure is bound to the ledger row it reports, and the node it
    // reports on is the node whose review actually came back cannot-assess.
    const unassessedReview = await database.pool.query<{ node_review_id: string; node_id: string }>(
      `SELECT node_review_id::text, node_id::text FROM ledger.node_review
        WHERE run_id=$1 AND outcome='cannot-assess'`,
      [scenario.runId]
    );
    expect(unassessedReview.rows[0]?.node_id).toBe(derivedNodeId);
    const storedDerived = await database.pool.query<{ review_ref: string; review_node_ref: string }>(
      `SELECT review_ref::text AS review_ref, review_node_ref::text AS review_node_ref
         FROM serve.condition_mark
        WHERE answer_id=$1 AND answer_version=$2
          AND mark='DERIVED-STANDING-UNREVIEWED' AND review_outcome='cannot-assess'`,
      [scenario.answer?.answer_id, scenario.answer?.answer_version]
    );
    expect(storedDerived.rows).toEqual([{
      review_ref: unassessedReview.rows[0]!.node_review_id,
      review_node_ref: derivedNodeId
    }]);

    // T6 r4 / codex r2 B1 — the node projection reports the LEDGER's own
    // review vocabulary, not the narrowed disclosure one. This run stores
    // `agree`, `dispute` AND `cannot-assess` reviews, so a served node must be
    // able to carry a live judged verdict. r3 typed that column as
    // `"cannot-assess" | null` at the serve boundary while runtime kept putting
    // `agree` through it; this asserts the value the type was lying about.
    const projectedReviewOutcomes = new Set(
      (scenario.answer?.nodes ?? [])
        .map((node) => node.review?.outcome)
        .filter((outcome): outcome is NonNullable<typeof outcome> => outcome !== undefined)
    );
    expect(projectedReviewOutcomes.size).toBeGreaterThan(0);
    for (const outcome of projectedReviewOutcomes) {
      expect(["agree", "dispute", "cannot-assess"]).toContain(outcome);
    }
    expect([...projectedReviewOutcomes].some((outcome) => outcome !== "cannot-assess")).toBe(true);

    // Class D SERVES — that is the whole difference from class H. The node
    // still carries a final strength and is not excluded from the number.
    expect(scenario.answer?.nodes.find((node) => node.node_id === derivedNodeId)?.final_strength)
      .not.toBeNull();

    // ... and the catch-up lane reads the disclosure instead of stopping on it.
    const source = await new ServeRepository(database.pool).readReviewCatchUpSource(scenario.runId);
    const settings = runnerSettings();
    const dependencies = createPostgresReviewCatchUpDependencies({
      pool: database.pool,
      reviewers: [],
      scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
      propagationContractHash: settings.propagationContractHash,
      propagationNumberKind: settings.propagationNumberKind,
      propagationProducer: settings.propagationProducer,
      judgementSelectionRule: { ...settings.judgementPolicy!.selectionRule },
      compositionBudget: settings.servePolicy!.compositionBudgets.low
    });
    await expect(dependencies.prepareVersion({
      runId: scenario.runId, answerId: source.answerId, fromVersion: source.answerVersion
    })).resolves.toBeDefined();
  });

  it("DR-184 C-5 serves a class-D root when its own review dies but judged arguments remain", async () => {
    const scenario = await executeResil01Scenario({
      label: "resil01-r1-served-review-dead",
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary R1 position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary R1 review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary R1 position ${index + 1}`)),
        { status: 503 }, { status: 503 },
        ...Array.from({ length: 3 }, (_, index) => reviewDouble("dispute", `Secondary R1 review ${index + 2}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const derived = scenario.answer?.condition_mark_records.find((record) => record.mark === "DERIVED-STANDING-UNREVIEWED");
    const selection = scenario.answer?.condition_mark_records.find((record) => record.mark === "UNSERVED-MAKER-POSITION");
    expect(derived).toMatchObject({ excluded_from_served_number: false, judged_basis_count: expect.any(Number) });
    expect(derived?.affected_node_ids).toHaveLength(1);
    expect(scenario.answer?.nodes.find((node) => node.node_id === selection?.subject_ref)?.final_strength)
      .not.toBeNull();
    expect(scenario.answer?.condition_marks).toContain("DERIVED-STANDING-UNREVIEWED");
  });

  it("DR-184 C-5 replaces the old all-roots review death when both roots have judged arguments", async () => {
    const scenario = await executeResil01Scenario({
      label: "resil01-r1-no-served-root",
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary no-root position ${index + 1}`)),
        { status: 503 }, { status: 503 },
        ...Array.from({ length: 3 }, (_, index) => reviewDouble("agree", `Primary no-root review ${index + 2}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary no-root position ${index + 1}`)),
        { status: 503 }, { status: 503 },
        ...Array.from({ length: 3 }, (_, index) => reviewDouble("dispute", `Secondary no-root review ${index + 2}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.answer?.condition_marks).toContain("DERIVED-STANDING-UNREVIEWED");
    expect(scenario.answer?.condition_mark_records.filter(
      (record) => record.mark === "DERIVED-STANDING-UNREVIEWED"
    ).length).toBeGreaterThanOrEqual(2);
  });

  /**
   * T5 / S3-1 — the PRODUCTION seam, not a hand-composed chain.
   *
   * This drives the real `WalkingSkeletonRunner` through
   * `executeResil01Scenario`, with doubles only at the provider boundary. It
   * therefore pins the two production wires a component-level test cannot see:
   * `edges: authoredNode.sourcedEdges` on the review call, and the runner's
   * `recordEdgeMeasurements` writeback. Removing either turns this RED.
   *
   * Every node is scored by the same judgement (fidelity 0.5, the fixture's
   * other measures as `judgementDouble` gives them), and on the new grading each
   * panel member mirrors it (MIRROR_PANEL), so every point's honest score, its
   * tau, is that judgement's grade: (0.5 + 0.72 x 4 + 1 + 0.72) x 0.142857 =
   * 0.7285707 (asserted below). The σ oracle reads the run's own taus and the
   * scripted bearings, 0.5 attack and 0.25 support, as the constructed run in
   * `t05-measured-edges-database.test.ts` does.
   */
  it("T5 the production runner writes the reviewer's magnitudes and the graph goes numerically live", async () => {
    const bearings = { support: 0.25, attack: 0.5 } as const;
    const scenario = await executeResil01Scenario({
      label: "t05-production-seam",
      panel: MIRROR_PANEL,
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary T5 position ${index + 1}`, 0.5)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary T5 review ${index + 1}`, bearings)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary T5 position ${index + 1}`, 0.5)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Secondary T5 review ${index + 1}`, bearings))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");

    // (1) The post-run graph holds MEASURED magnitudes, stamped REVIEWER, and
    //     each one is the bearing scripted for THAT edge's own polarity — the
    //     transport carried the real relation, not a uniform label.
    const measured = await database.pool.query<{
      polarity: "support" | "attack"; strength: number; strength_source: string;
    }>(
      `SELECT polarity, strength, strength_source FROM core.edge
        WHERE run_id=$1 AND magnitude_status='MEASURED' ORDER BY created_at_seq`,
      [scenario.runId]
    );
    expect(measured.rowCount).toBeGreaterThan(0);
    for (const row of measured.rows) {
      expect(row.strength_source).toBe("REVIEWER");
      expect(Number(row.strength)).toBe(bearings[row.polarity]);
    }
    expect(new Set(measured.rows.map((row) => row.polarity))).toEqual(new Set(["support", "attack"]));

    // (2) The ledger: one model call per reviewed node, no measurement-only site.
    const reviewCalls = await database.pool.query<{ call_site_key: string; attempts: string }>(
      `SELECT call_site_key, count(*)::text AS attempts FROM ledger.ledger_entry
        WHERE run_id=$1 AND action_kind='MODEL_CALL' AND call_site_key LIKE 'JUDGE:review:%'
        GROUP BY call_site_key`,
      [scenario.runId]
    );
    expect(reviewCalls.rowCount).toBeGreaterThan(0);
    expect(reviewCalls.rows.every((row) => Number(row.attempts) === 1)).toBe(true);
    const anyMeasurementSite = await database.pool.query(
      `SELECT 1 FROM ledger.ledger_entry
        WHERE run_id=$1 AND action_kind='MODEL_CALL'
          AND (call_site_key ILIKE '%measur%' OR call_site_key ILIKE '%bearing%'
               OR call_site_key ILIKE '%magnitude%')`,
      [scenario.runId]
    );
    expect(anyMeasurementSite.rowCount).toBe(0);

    // (3) FINAL ≠ τ through the production graph, checked against an oracle
    //     computed from the run's OWN taus and bearings with the published
    //     arithmetic — never against propagation's own answer.
    const targetNodeIds = [...new Set(scenario.snapshot.arrows
      .filter((arrow) => arrow.targetKind === "NODE")
      .map((arrow) => arrow.targetNodeId!))];
    const propagated = evaluate({
      ...scenario.snapshot,
      operatorResolutions: targetNodeIds.map((parentNodeId) => ({
        parentNodeId, operator: "accumulate" as const, suppliedBy: "deployment" as const
      }))
    });
    const strengthOf = (nodeId: string): number =>
      propagated.strengths.find((record) => record.nodeId === nodeId)!.strength;
    const tauOf = (nodeId: string): number =>
      scenario.snapshot.nodes.find((candidate) => candidate.nodeId === nodeId)!.baseStrength!;
    const taus = new Set(scenario.snapshot.nodes.map((node) => node.baseStrength));
    expect(taus.size).toBe(1);
    expect([...taus][0]).toBeCloseTo(0.7285707, 12);

    // A parent all of whose measured incoming arrows come from LEAVES: its
    // children's values are their own taus, so σ can be recomputed by hand.
    const sourcesOf = (nodeId: string) => scenario.snapshot.arrows
      .filter((arrow) => arrow.targetKind === "NODE" && arrow.targetNodeId === nodeId);
    const isLeaf = (nodeId: string): boolean => sourcesOf(nodeId).length === 0;
    const subject = targetNodeIds.find((nodeId) =>
      sourcesOf(nodeId).some((arrow) => arrow.magnitudeStatus === "MEASURED")
      && sourcesOf(nodeId).every((arrow) => isLeaf(arrow.sourceNodeId)));
    if (subject === undefined) throw new Error("TEST_EXPECTED_A_MEASURED_LEAF_PARENT");

    const contributions = (polarity: "support" | "attack"): number[] => sourcesOf(subject)
      .filter((arrow) => arrow.polarity === polarity && arrow.magnitudeStatus === "MEASURED")
      .map((arrow) => arrow.strength! * tauOf(arrow.sourceNodeId));
    const attack = agg(contributions("attack"));
    const support = agg(contributions("support"));
    const oracle = σ(tauOf(subject), attack, support);

    expect(strengthOf(subject)).toBeCloseTo(oracle, 12);
    // The headline: the tree moved the number off tau.
    expect(strengthOf(subject)).not.toBe(tauOf(subject));
  });

  /**
   * T6 / S4-2 — the PRODUCTION seam for the second half of "review outcomes get
   * teeth": a `dispute` returned by the cross-maker reviewer feeds
   * `applyDeclaredDisagreement`, so the served answer's certainty band is the
   * SEALED one-step-down band rather than the candidate.
   *
   * The two arms differ in exactly one byte-level thing — the outcome string
   * the secondary maker returns on its reviews. Everything else (question
   * shape, judgement doubles, composition, conformance) is identical, so a band
   * difference between them can come from nothing but the review outcome.
   *
   * The expectation is DERIVED from the sealed rows the fixture itself seals
   * (`servePolicy.candidateConfidenceBand` and `panelPolicy.oneStepDown`),
   * never from a band literal: a downgrade that is computed here instead of
   * read from the register would be exactly the undeclared arithmetic S4-2
   * outlaws.
   */
  it("T6 a disputed cross-maker review steps the served band down and an all-agree run leaves it", async () => {
    const t06BandScenario = (label: string, secondaryOutcome: "agree" | "dispute") =>
      executeResil01Scenario({
        label,
        primary: [
          ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary T6 position ${index + 1}`)),
          ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary T6 review ${index + 1}`)),
          resil01Composition,
          evaluatorSatisfied()
        ],
        secondary: [
          ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary T6 position ${index + 1}`)),
          ...Array.from({ length: 4 }, (_, index) => reviewDouble(secondaryOutcome, `Secondary T6 review ${index + 1}`))
        ]
      });

    const settings = runnerSettings();
    const candidateBand = settings.servePolicy!.candidateConfidenceBand;
    const steppedDownBand = settings.panelPolicy!.oneStepDown[candidateBand]!;
    // Without this the fixture could pass while showing no step at all.
    expect(steppedDownBand).not.toBe(candidateBand);

    const agreed = await t06BandScenario("t06-band-agree", "agree");
    expect(agreed.error).toBeNull();
    expect(agreed.result?.kind).toBe("COMPLETED");

    const disputed = await t06BandScenario("t06-band-dispute", "dispute");
    expect(disputed.error).toBeNull();
    expect(disputed.result?.kind).toBe("COMPLETED");

    const outcomesOf = async (runId: string): Promise<ReadonlySet<string>> => new Set(
      (await database.pool.query<{ outcome: string }>(
        "SELECT DISTINCT outcome FROM ledger.node_review WHERE run_id=$1", [runId]
      )).rows.map((row) => row.outcome)
    );
    // The arms really are the two review populations they claim to be.
    expect(await outcomesOf(agreed.runId)).toEqual(new Set(["agree"]));
    expect(await outcomesOf(disputed.runId)).toEqual(new Set(["agree", "dispute"]));

    expect(agreed.answer?.confidence_band).toBe(candidateBand);
    expect(disputed.answer?.confidence_band).toBe(steppedDownBand);
  });

  it("RESIL-01 rev2 R2 keeps a healthy tau-0.30 graph servable and makes class L presentation-only", async () => {
    // On the new grading a point's score is the other maker's grade, so each panel member mirrors the point's own
    // judgement (MIRROR_PANEL). Every judgement flags a serious fatal flaw, so every point grades at the engine row's
    // fatal cap, 0.3 (a fidelity of 0.30 alone would be raised to the fidelity floor, 0.5); the secondary's disputes
    // lower the primary's points further, to 0.3 x 0.7.
    const fatalCap = NEW_GRADING_ENGINE.scoring.fatalCap.to;
    const scenario = await executeResil01Scenario({
      label: "resil01-r2-tau-030",
      panel: MIRROR_PANEL,
      primary: [
        ...Array.from({ length: 4 }, (_, index) => fatallyFlaggedJudgementDouble(`Primary low position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary low review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => fatallyFlaggedJudgementDouble(`Secondary low position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("dispute", `Secondary low review ${index + 1}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(honestGradeOf(fatallyFlaggedJudgementDouble("Primary low position 1"))).toBe(fatalCap);
    const lowRecords = scenario.answer?.condition_mark_records.filter((record) => record.mark === "HIDDEN-LOW-SCORE") ?? [];
    expect(lowRecords.length).toBeGreaterThan(0);
    // The low scores are the judgements' own: the secondary's points at the cap, the disputed primary's below it.
    expect(lowRecords.some((record) => record.hidden_strength === fatalCap)).toBe(true);
    expect(lowRecords.every((record) => record.hidden_strength !== null && record.hidden_strength <= fatalCap)).toBe(true);
    expect(lowRecords.every((record) => record.excluded_from_served_number === false)).toBe(true);
    expect(scenario.answer?.nodes.some((node) => node.final_strength !== null)).toBe(true);
    if (scenario.answer === null) throw new Error("TEST_EXPECTED_REAL_ANSWER_PROJECTION");
    const census = projectCanvasCensus(scenario.answer);
    expect(census).toEqual({ claims: 8, judged: 8, derivedStanding: 0, setAside: 0 });
    expect(census.judged + census.derivedStanding + census.setAside).toBe(census.claims);
  });

  it("RESIL-01 rev2 R2 keeps a hidden low-scoring attack in the served-number evaluation", async () => {
    // On the new grading a point's score is the other maker's grade, so each panel member mirrors the point's own
    // judgement (MIRROR_PANEL). The low attack's judgement flags a serious fatal flaw, so its grade is the engine row's
    // fatal cap (0.3), under the ruled hidden-node threshold. The primary's reviews of the secondary's points measure
    // every link they offer (a bearing of 0.5 either way), so the low attack's link into the served root carries weight:
    // with an UNKNOWN magnitude it would add nothing, and the served number could not show the node is in it.
    const lowAttack = fatallyFlaggedJudgementDouble("Low scoring attack");
    const lowAttackGrade = honestGradeOf(lowAttack);
    expect(lowAttackGrade).toBe(NEW_GRADING_ENGINE.scoring.fatalCap.to);
    const scenario = await executeResil01Scenario({
      label: "resil01-r2-low-attack",
      panel: MIRROR_PANEL,
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary attack-control ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary attack review ${index + 1}`, { support: 0.5, attack: 0.5 })),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        judgementDouble("Secondary attack-control root"),
        judgementDouble("Healthy support"),
        lowAttack,
        judgementDouble("Healthy cross-root response"),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("dispute", `Secondary attack review ${index + 1}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const lowRecord = scenario.answer?.condition_mark_records.find((record) =>
      record.mark === "HIDDEN-LOW-SCORE" && record.hidden_strength === lowAttackGrade
    );
    expect(lowRecord).toMatchObject({ excluded_from_served_number: false });
    const selection = scenario.answer?.condition_mark_records.find((record) => record.mark === "UNSERVED-MAKER-POSITION");
    const servedNodeId = selection?.subject_ref;
    if (servedNodeId === undefined) throw new Error("TEST_EXPECTED_SERVED_ROOT");
    const lowNodeId = lowRecord?.subject_ref;
    if (lowNodeId === undefined) throw new Error("TEST_EXPECTED_LOW_RECORD");
    // The runner stored the low attack's link into the served root with the reviewer's measured magnitude.
    expect(scenario.snapshot.arrows.filter((arrow) => arrow.sourceNodeId === lowNodeId)
      .map((arrow) => [arrow.targetNodeId, arrow.polarity, arrow.magnitudeStatus])).toEqual([[servedNodeId, "attack", "MEASURED"]]);
    // The whole graph the new grading serves from (engine 2's link rules over the stored graph), with and without the
    // low attack. The number the runner served is the one WITH it, and it differs from the one without it.
    const servedGraph = await newGradingServeGraph(scenario.runId, scenario.snapshot);
    const propagate = (graph: typeof servedGraph.snapshot) => evaluate({
      ...graph,
      operatorResolutions: [...new Set(graph.arrows.filter((arrow) => arrow.targetKind === "NODE").map((arrow) => arrow.targetNodeId!))]
        .map((parentNodeId) => ({ parentNodeId, operator: "accumulate" as const, suppliedBy: "deployment" as const }))
    }).strengths.find((row) => row.nodeId === servedNodeId)?.strength;
    const keptArrows = servedGraph.snapshot.arrows.filter((arrow) => arrow.sourceNodeId !== lowNodeId && arrow.targetNodeId !== lowNodeId);
    const keptArrowIds = new Set(keptArrows.map((arrow) => arrow.arrowId));
    const withLowAttack = propagate(servedGraph.snapshot);
    const withoutLowAttack = propagate({
      ...servedGraph.snapshot,
      nodes: servedGraph.snapshot.nodes.filter((node) => node.nodeId !== lowNodeId),
      arrows: keptArrows,
      arrowOrder: servedGraph.snapshot.arrowOrder.filter((arrowId) => keptArrowIds.has(arrowId))
    });
    const served = scenario.answer?.nodes.find((node) => node.node_id === servedNodeId)?.final_strength?.value;
    expect(served).toBe(withLowAttack);
    expect(withoutLowAttack).toBeDefined();
    expect(served).not.toBe(withoutLowAttack);
  });

  it("RESIL-01 rev2 H6 classifies the exact <= 0.35 runner boundary as presentation-only class L", async () => {
    // On the new grading a point's score is the other maker's grade, so each panel member mirrors the point's own
    // judgement (MIRROR_PANEL). A 0.35 fidelity is under the engine row's fidelity floor, so the grade is the floor's
    // value; the secondary disputes every primary point, and a disputed point counts at the disputed weight: floor x
    // weight is the threshold exactly.
    const boundary = NEW_GRADING_ENGINE.scoring.fidelityFloor.to * NEW_GRADING_ENGINE.scoring.disputedWeight;
    expect(honestGradeOf(judgementDouble("Primary boundary 1", 0.35))).toBe(NEW_GRADING_ENGINE.scoring.fidelityFloor.to);
    expect(boundary).toBe(0.35);
    const scenario = await executeResil01Scenario({
      label: "resil01-h6-boundary",
      panel: MIRROR_PANEL,
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary boundary ${index + 1}`, 0.35)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary boundary review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary boundary ${index + 1}`, 0.35)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("dispute", `Secondary boundary review ${index + 1}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "HIDDEN-LOW-SCORE",
      hidden_strength: 0.35,
      hidden_score_threshold: 0.35,
      excluded_from_served_number: false
    }));
  });

  it("RESIL-01 rev2 H1 routes primary maker-position death through cooldown without an expansion event", async () => {
    const scenario = await executeResil01Scenario({
      label: "resil01-h1-primary-wrap",
      primary: [{ status: 503 }, { status: 503 }],
      secondary: []
    });
    expect(scenario.error).toMatchObject({ code: "MAKER_POSITION_UNAVAILABLE" });
    expect(scenario.lifecycle).toContainEqual(expect.objectContaining({
      kind: "node.retrying", state: "COOLDOWN_HOLD", call_site_key: "JUDGE"
    }));
    expect(scenario.lifecycle.some((event) => event.state === "EXPANSION_HALTED")).toBe(false);
  });

  it("RESIL-01 rev2 H2 routes secondary maker-position death through cooldown without an expansion event", async () => {
    const scenario = await executeResil01Scenario({
      label: "resil01-h2-secondary-wrap",
      primary: [judgementDouble("Healthy primary maker position")],
      secondary: [{ status: 503 }, { status: 503 }]
    });
    expect(scenario.error).toMatchObject({ code: "MAKER_POSITION_UNAVAILABLE" });
    expect(scenario.lifecycle).toContainEqual(expect.objectContaining({
      kind: "node.retrying", state: "COOLDOWN_HOLD", call_site_key: "JUDGE:root:secondary"
    }));
    expect(scenario.lifecycle.some((event) => event.state === "EXPANSION_HALTED")).toBe(false);
  });

  it("RESIL-01 rev2 H10 skips a halted expansion subtree and reports cumulative attempts spent", async () => {
    const scenario = await executeResil01Scenario({
      label: "resil01-h10-halted-expansion",
      depth: 2,
      primary: [
        ...Array.from({ length: 6 }, (_, index) => judgementDouble(`Primary depth-2 surviving ${index + 1}`)),
        ...Array.from({ length: 7 }, (_, index) => reviewDouble("agree", `Primary depth-2 review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        judgementDouble("Secondary depth-2 root"),
        { status: 503 }, { status: 503 },
        ...Array.from({ length: 6 }, (_, index) => judgementDouble(`Secondary depth-2 surviving ${index + 1}`)),
        ...Array.from({ length: 6 }, (_, index) => reviewDouble("dispute", `Secondary depth-2 review ${index + 1}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.lifecycle).toContainEqual(expect.objectContaining({
      kind: "ledger.could_not_do",
      state: "EXPANSION_HALTED",
      call_site_key: "JUDGE:defender:root0:r1:p0",
      attempts_spent: 2,
      planned_leg_count: 3
    }));
    const skippedDescendants = await database.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ledger.ledger_entry
       WHERE run_id=$1 AND action_kind='MODEL_CALL'
         AND call_site_key IN ('JUDGE:defender:root0:r2:p2', 'JUDGE:critic:root0:r2:p2')`,
      [scenario.runId]
    );
    expect(skippedDescendants.rows[0]?.count).toBe("0");
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED",
      planned_leg_count: 3
    }));
  });

  it("RESIL-01 rev2 T11 keeps an effective-bound site whose last attempt succeeded out of preflight terminal failure", async () => {
    const callSiteKey = "JUDGE:defender:root0:r1:p0";
    const scenario = await executeResil01Scenario({
      label: "resil01-t11-successful-last-attempt",
      primary: [judgementDouble("Primary T11 root")],
      secondary: [judgementDouble("Secondary T11 root")],
      beforeExecute: async ({ runId, workItemId }) => {
        const ledger = new LedgerRepository(database.pool);
        for (const outcome of ["FAILED", "OK"] as const) {
          const now = new Date();
          await ledger.append({
            runId, attemptId: randomUUID(), actionKind: "MODEL_CALL", callSiteKey,
            subjectItemId: workItemId, stanceAtAction: "UNASSIGNED", outcome,
            actorRef: "provider:test-layer:secondary", inputHash: `input:${outcome}`,
            contractHash: "contract:judge:test-layer", rawArtifactRef: null,
            startedAt: now, finishedAt: now
          });
        }
      }
    });

    expect(scenario.result).toBeNull();
    expect(scenario.error).toMatchObject({ code: "CALL_BUDGET_EXHAUSTED" });
    const state = await database.pool.query<{ state: string }>(
      "SELECT state FROM core.work_item WHERE work_item_id=$1", [scenario.workItemId]
    );
    expect(state.rows[0]?.state).toBe("CLAIMED");
  });

  it("RESIL-01 rev2 T12 hands an effective-bound failed non-root site to the halt path", async () => {
    const callSiteKey = "JUDGE:defender:root0:r1:p0";
    const scenario = await executeResil01Scenario({
      label: "resil01-t12-failed-site-pruned",
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary T12 ${index + 1}`)),
        ...Array.from({ length: 3 }, (_, index) => reviewDouble("agree", `Primary T12 review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Secondary T12 ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("dispute", `Secondary T12 review ${index + 1}`))
      ],
      beforeExecute: async ({ runId, workItemId }) => {
        const ledger = new LedgerRepository(database.pool);
        for (let index = 0; index < 2; index += 1) {
          const now = new Date();
          await ledger.append({
            runId, attemptId: randomUUID(), actionKind: "MODEL_CALL", callSiteKey,
            subjectItemId: workItemId, stanceAtAction: "UNASSIGNED", outcome: "FAILED",
            actorRef: "provider:test-layer:secondary", inputHash: `input:failed:${index}`,
            contractHash: "contract:judge:test-layer", rawArtifactRef: null,
            startedAt: now, finishedAt: now
          });
        }
      }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.lifecycle).toContainEqual(expect.objectContaining({
      state: "EXPANSION_HALTED", call_site_key: callSiteKey, attempts_spent: 2
    }));
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: callSiteKey
    }));
  });

  it("S2-3 T4 projects WAY-OF-KNOWING-DOWNGRADED on the real node when a judge claims a lookup it cannot pin", async () => {
    const downgraded = "Primary T4 position claiming a lookup it cannot pin";
    const scenario = await executeResil01Scenario({
      label: "t4-way-of-knowing-downgraded",
      primary: [
        unpinnedLookupJudgementDouble(downgraded),
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Primary T4 position ${index + 2}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary T4 review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary T4 position ${index + 1}`)),
        { status: 503 }, { status: 503 },
        ...Array.from({ length: 3 }, (_, index) => reviewDouble("dispute", `Secondary T4 review ${index + 2}`))
      ]
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");

    // The node id comes from the REAL producer — the persisted, served graph —
    // never from a node-shaped literal handed in by the test (codex T4-r1 B2).
    expect(scenario.answer?.nodes.map((node) => node.claim)).toContain(downgraded);
    const producedNode = scenario.answer?.nodes.find((node) => node.claim === downgraded);
    expect(producedNode?.way_of_knowing).toBe("REASONING");
    expect(producedNode?.locator).toBeNull();

    // Projected on the affected NODE, which is what makes the mark visible.
    expect(producedNode?.condition_marks).toContain("WAY-OF-KNOWING-DOWNGRADED");
    expect(scenario.answer?.condition_marks).toContain("WAY-OF-KNOWING-DOWNGRADED");

    const record = scenario.answer?.condition_mark_records
      .find((candidate) => candidate.mark === "WAY-OF-KNOWING-DOWNGRADED");
    expect(record).toMatchObject({ scope: "node", subject_ref: producedNode?.node_id });
    // "naming node + claimed value" — the node is the subject_ref above, the
    // claimed value survives in the persisted reason.
    expect(record?.reason).toContain("LOOKED_UP");

    // A node that claimed nothing it could not keep carries no such mark.
    const honest = scenario.answer?.nodes.find((node) => node.claim === "Primary T4 position 2");
    expect(honest).toBeDefined();
    expect(honest?.condition_marks).not.toContain("WAY-OF-KNOWING-DOWNGRADED");
  });

  it("preserves the database producer-grading refusal instead of laundering it", async () => {
    const primary = await startProviderDouble(
      Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary shared-maker position ${index + 1}`))
    );
    const secondary = await startProviderDouble([
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary shared-maker position ${index + 1}`)),
      reviewDouble("agree", "The recorded maker is intentionally shared for this integrity probe.")
    ]);
    try {
      const runId = await createRun("xrev-01-producer-grading-preserved", 42, 2, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId,
        batteryRowId: "Q1",
        nodeSet: [],
        commandKey: "runner-test:xrev-01-producer-grading-preserved"
      });
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint,
        model: "test-layer/primary-model",
        maker: "recorded-shared-maker"
      }), {
        ...runnerSettings(),
        maker: "declared-primary-maker",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint,
            model: "test-layer/secondary-model",
            maker: "recorded-shared-maker"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "declared-secondary-maker"
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      await expect(runner.executeWorkItem(workItemId)).rejects.toMatchObject({
        code: "PRODUCER_GRADING_FORBIDDEN"
      });
      const answers = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM serve.answer WHERE run_id=$1",
        [runId]
      );
      expect(answers.rows[0]?.count).toBe("0");
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  });

  it("finding 14 — refuses unresolved judgement policy before claiming the work item", async () => {
    const provider = await startProviderDouble([]);
    try {
      const work = await createRunnerWork("policy-before-claim");
      const { judgementPolicy: _omitted, ...settingsWithoutPolicy } = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: provider.endpoint, model: "model:test-layer", maker: "maker:test-layer"
      }), settingsWithoutPolicy);

      await expect(runner.executeWorkItem(work.workItemId)).rejects.toMatchObject({
        code: "JUDGEMENT_POLICY_UNRESOLVED"
      });
      const state = await database.pool.query<{ state: string; claimed_by: string | null }>(
        "SELECT state, claimed_by FROM core.work_item WHERE work_item_id=$1",
        [work.workItemId]
      );
      expect(state.rows[0]).toEqual({ state: "READY", claimed_by: null });
      expect(provider.calls()).toBe(0);
    } finally { await provider.stop(); }
  });

  // J12 (T3 F6): an M>=2 run whose deployment never sealed the T16 panel rows STOPS
  // LOUDLY. Recording a reason and proceeding is the silent-degradation shape the goal
  // repeals; this follows the scoringOperator precedent exactly — the stop lands BEFORE
  // the work item is claimed and BEFORE a single token of model spend.
  it("J12 — refuses unsealed panel weighting on a multi-maker run before claiming or spending", async () => {
    const primary = await startProviderDouble([]);
    const secondary = await startProviderDouble([]);
    try {
      const work = await createRunnerWork("panel-policy-before-claim");
      const { panelPolicy: _omitted, ...settingsWithoutPanelPolicy } = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "model:test-layer", maker: "maker:test-layer"
      }), {
        ...settingsWithoutPanelPolicy,
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "model:test-layer:secondary", maker: "maker:test-layer:secondary"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "maker:test-layer:secondary"
        },
        // Supplied so the DR-074 multi-maker guard is satisfied and the PANEL guard is
        // demonstrably the one that fires.
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      await expect(runner.executeWorkItem(work.workItemId)).rejects.toMatchObject({
        code: "PANEL_WEIGHTING_UNRESOLVED"
      });
      const state = await database.pool.query<{ state: string; claimed_by: string | null }>(
        "SELECT state, claimed_by FROM core.work_item WHERE work_item_id=$1",
        [work.workItemId]
      );
      expect(state.rows[0]).toEqual({ state: "READY", claimed_by: null });
      // Zero model-call spend: the missing row can never become a degraded self-grade
      // paid for with real tokens.
      expect(primary.calls()).toBe(0);
      expect(secondary.calls()).toBe(0);
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  });

  // T7 (S3-2/S5-1), same J12 shape and same place: a multi-maker run is the only run
  // that expands, and expansion is what δ and ε govern. Running the ceiling with the
  // stopping rule quietly absent — or with a δ/ε invented in the runner — is the same
  // silent-degradation shape. The stop lands BEFORE the claim and BEFORE any spend.
  it("T7 — refuses unsealed adaptive stopping on a multi-maker run before claiming or spending", async () => {
    const primary = await startProviderDouble([]);
    const secondary = await startProviderDouble([]);
    try {
      const work = await createRunnerWork("stopping-policy-before-claim");
      const { stoppingPolicy: _omitted, ...settingsWithoutStoppingPolicy } = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: primary.endpoint, model: "model:test-layer", maker: "maker:test-layer"
      }), {
        ...settingsWithoutStoppingPolicy,
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: secondary.endpoint, model: "model:test-layer:secondary", maker: "maker:test-layer:secondary"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "maker:test-layer:secondary"
        },
        // Supplied so the DR-074 guard is satisfied; panelPolicy is left in place so the
        // STOPPING guard is demonstrably the one that fires, not its predecessor.
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      await expect(runner.executeWorkItem(work.workItemId)).rejects.toMatchObject({
        code: "ADAPTIVE_STOPPING_UNRESOLVED"
      });
      const state = await database.pool.query<{ state: string; claimed_by: string | null }>(
        "SELECT state, claimed_by FROM core.work_item WHERE work_item_id=$1",
        [work.workItemId]
      );
      expect(state.rows[0]).toEqual({ state: "READY", claimed_by: null });
      expect(primary.calls()).toBe(0);
      expect(secondary.calls()).toBe(0);
    } finally {
      await secondary.stop();
      await primary.stop();
    }
  });

  /**
   * T3 r2 · B4 + B5 — the repeated-family MULTIPLIER and the PARTIAL mark, on one
   * M=3 real-database fixture.
   *
   * Topology: makers A and B share ONE sealed provider family; C is its own. The
   * register's family map groups by maker, so two provider refs sharing a family is a
   * lawful deployment (two endpoints of one maker) — not a contrivance.
   *
   * On the node A authors:
   *   - B assesses successfully. B is the SECOND appearance of the shared family, so
   *     `applyCorrelatedErrorDiscount` gives it ordinal 2 and multiplies its weight.
   *   - C returns prose, so the panel records a typed PARSE_FAILURE and PROCEEDS on the
   *     voices that parsed — confirm-item 5's middle arm, marked PANEL-PARTIAL.
   *
   * The discount is made LOAD-BEARING FOR THE OUTCOME, not merely recorded: B scores a
   * HIGHER tau than A (0.9 vs 0.5). Undiscounted, B would win selection outright
   * (0.9 > 0.5). Discounted, B scores 0.9 × 0.5 = 0.45 and A's 0.5 survives. Asserting
   * the selected tau is therefore an assertion about the multiplier arithmetic itself.
   */
  it("B4/B5 — discounts a repeated provider family and marks a partial panel (M=3)", async () => {
    const authorFidelity = 0.5;
    const repeatedFamilyFidelity = 0.9;
    const makerA = await startProviderDouble([
      ...Array.from({ length: 6 }, (_, index) => judgementDouble(`Family A position ${index + 1}`, authorFidelity)),
      ...Array.from({ length: 12 }, (_, index) => reviewDouble("agree", `Family A review ${index + 1}`)),
      // The primary maker also carries the composer/conformance chain, so this run
      // reaches a real serve instead of an envelope terminal.
      JSON.stringify({ segments: [
        { segment_id: "segment:verdict", text: "Family A position 1", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
        { segment_id: "segment:research", text: "Check a test-layer source.", node_refs: [], served_number_refs: [] }
      ] }),
      evaluatorSatisfied()
    ]);
    // B parses, and scores ABOVE the author — only the discount keeps it from winning.
    const makerB = await startProviderDouble([
      ...Array.from({ length: 6 }, (_, index) => judgementDouble(`Family B position ${index + 1}`, authorFidelity)),
      ...Array.from({ length: 12 }, (_, index) => reviewDouble("agree", `Family B review ${index + 1}`))
    ], panelAssessmentDouble(repeatedFamilyFidelity));
    // C refuses in prose: a typed PARSE_FAILURE member, never a silent drop.
    const makerC = await startProviderDouble([
      ...Array.from({ length: 6 }, (_, index) => judgementDouble(`Family C position ${index + 1}`, authorFidelity)),
      ...Array.from({ length: 12 }, (_, index) => reviewDouble("agree", `Family C review ${index + 1}`))
    ], "I decline to assess another maker's node.");
    try {
      // Same envelope shape as the three-maker rotation fixture above: the run reaches
      // its envelope terminal and serves without a composer leg. The root A authors is
      // judged FIRST, so its panel receipt is persisted long before that terminal.
      // The older grading's own rule: the panel's taus are selected by weight, so the family discount decides the
      // selection (the new grading scores a point by the median of the other makers' grades and only records the weights).
      const runId = await createRun("t3-repeated-family-and-partial", 90, 3, 1, "asker:t3-repeated-family-and-partial",
        fixtureReceipt(90, 3, 1, OLDER_GRADING));
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [],
        commandKey: "runner-test:t3-repeated-family-and-partial"
      });
      const settings = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: makerA.endpoint, model: "test-layer/family-a", maker: "family-maker-a"
      }), {
        ...settings,
        providerRef: "provider:test-layer",
        maker: "family-maker-a",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerB.endpoint, model: "test-layer/family-b", maker: "family-maker-b"
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "family-maker-b"
        },
        additionalMakers: [{
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerC.endpoint, model: "test-layer/family-c", maker: "family-maker-c"
          }),
          providerRef: "provider:test-layer:third",
          maker: "family-maker-c"
        }],
        panelPolicy: {
          ...settings.panelPolicy!,
          // A and B share one sealed family; C stands alone.
          providerFamilies: [
            {
              familyRef: "test-layer:family:shared",
              providerRefs: ["provider:test-layer", "provider:test-layer:secondary"]
            },
            { familyRef: "test-layer:family:solo", providerRefs: ["provider:test-layer:third"] }
          ]
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      const receipt = await database.pool.query<{
        tau: string;
        dispersion: number | null;
        disagreement: {
          readonly marks: readonly string[];
          readonly panel: {
            readonly authorProviderRef: string;
            readonly nonAuthorVoiceCount: number;
            readonly members: readonly {
              readonly memberRole: string;
              readonly familyRef: string | null;
              readonly familyOrdinal: number | null;
              readonly earnedWeight: number;
              readonly effectiveWeight: number;
            }[];
            readonly notes: readonly { readonly memberRole: string; readonly failureKind: string }[];
          };
        };
      }>(
        `SELECT tau::text AS tau, dispersion, disagreement FROM ledger.reduced_judgement
         WHERE run_id=$1 AND disagreement->'panel'->>'authorProviderRef' = 'provider:test-layer'
         ORDER BY at_seq LIMIT 1`,
        [runId]
      );
      const row = receipt.rows[0];
      if (row === undefined) throw new Error("T3_PANEL_RECEIPT_MISSING_FOR_AUTHOR");

      // B5 — confirm-item 5's middle arm: proceed on the parsed voices, and SAY SO.
      expect(row.disagreement.marks).toContain("PANEL-PARTIAL");
      expect(row.disagreement.marks).not.toContain("PANEL-DEGRADED-SINGLE-VOICE");
      expect(row.disagreement.panel.nonAuthorVoiceCount).toBe(1);
      // Two notes, and both matter: C's typed parse failure (the partial arm), and the
      // author's own refused seat — author != judge is enforced on THIS node, not
      // merely in the abstract.
      expect(row.disagreement.panel.notes).toEqual(expect.arrayContaining([
        expect.objectContaining({ memberRole: "family-maker-c", failureKind: "PARSE_FAILURE" }),
        expect.objectContaining({ memberRole: "family-maker-a", failureKind: "PRODUCER_GRADING_FORBIDDEN" })
      ]));
      expect(row.disagreement.panel.notes).toHaveLength(2);

      // B4 — the repeated family is DISCOUNTED, with the sealed multiplier.
      const members = row.disagreement.panel.members;
      expect(members).toHaveLength(2);
      const [first, second] = members;
      expect(first).toMatchObject({ familyRef: "test-layer:family:shared", familyOrdinal: 1 });
      expect(first!.effectiveWeight).toBe(first!.earnedWeight);
      expect(second).toMatchObject({ familyRef: "test-layer:family:shared", familyOrdinal: 2 });
      expect(second!.effectiveWeight)
        .toBe(second!.earnedWeight * settings.panelPolicy!.repeatedFamilyMultiplier);
      // Not merely recorded — DECISIVE. B's higher tau loses only because its repeated
      // family was discounted; drop the multiplier and the selected tau becomes 0.9.
      expect(Number(row.tau)).toBeCloseTo(authorFidelity, 10);
      expect(row.dispersion).toBeCloseTo(repeatedFamilyFidelity - authorFidelity, 10);

      // J13(b) / B6 — the disclosure must survive the CANONICAL machinery, not only the
      // untyped receipt JSON above. This reads the served answer back through
      // `ServeRepository.readAnswerProjection`, whose every mark goes through
      // `ConditionMarkSchema.parse` — a mark absent from the kernel vocabulary is
      // REJECTED there rather than disclosed, so this assertion is the production seam.
      const projection = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:t3-repeated-family-and-partial");
      expect(projection?.condition_marks).toEqual(expect.arrayContaining(["PANEL-PARTIAL"]));
      // Node scope, bound to the node whose panel was partial — the disclosure is
      // visible where the degradation happened, not only on the answer (T4 discipline).
      const partialRecord = projection?.condition_mark_records
        .find((record) => record.mark === "PANEL-PARTIAL");
      expect(partialRecord).toMatchObject({ scope: "node" });
      expect(partialRecord?.affected_node_ids ?? []).not.toHaveLength(0);
      expect(partialRecord?.reason).toContain("family-maker-c");
    } finally {
      await makerC.stop();
      await makerB.stop();
      await makerA.stop();
    }
  });

  // J12 coherence: a MONO-maker run is untouched by the panel guard — the walking
  // skeleton keeps working on a deployment that never needed panel rows at all.
  it("J12 — leaves a single-maker run free of any panel-weighting requirement", async () => {
    const provider = await startProviderDouble([]);
    try {
      const work = await createRunnerWork("panel-policy-mono-exempt");
      const { panelPolicy: _omitted, ...settingsWithoutPanelPolicy } = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: provider.endpoint, model: "model:test-layer", maker: "maker:test-layer"
      }), settingsWithoutPanelPolicy);

      // It must NOT stop on panel weighting. It stops later, on the empty double.
      await expect(runner.executeWorkItem(work.workItemId)).rejects.not.toMatchObject({
        code: "PANEL_WEIGHTING_UNRESOLVED"
      });
    } finally { await provider.stop(); }
  });

  it("claims, judges through the HTTP gateway, propagates, serves, and settles", async () => {
    const judged = JSON.stringify({ statement: "A provisional answer.", way_of_knowing: "REASONING",
      locator: null, restatement_text: "A provisional answer.", restatement_status: "PASS", value_laden: false,
      steelman: { summary: "A provisional answer.", fidelity: 0.72 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
      evidence: { quality: 0.72, relevance: 0.72 }, context: { fit: 0.72, ambiguityFlags: [] }, fallacy: { severity: 0.28, fatalFlags: [] } });
    const provider = await startProviderDouble([
      judged,
      JSON.stringify({ segments: [
        { segment_id: "segment:verdict", text: "A provisional answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
        { segment_id: "segment:research", text: "Check an independent source.", node_refs: [], served_number_refs: [] }
      ] }),
      evaluatorSatisfied()
    ]);
    try {
      const work = await createRunnerWork("happy-path");
      const result = await runnerWithEndpoint(provider.endpoint).executeWorkItem(work.workItemId);
      expect(result.kind).toBe("COMPLETED");
      // T9: a served run makes THREE model calls now — judge, SYNTHESIZER,
      // EVALUATOR — where it used to make five (judge, composer, two
      // conformance segments, post-compose R9). The two retired organs are
      // one evaluator call, and a satisfied evaluator ends the loop in round 1.
      expect(provider.calls()).toBe(3);
      const row = await database.pool.query<{ state: string; terminal: string; base_kind: string; final_kind: string; base_producer: string; final_producer: string; reduced_judgement_id: string; walked_reduced_judgement_ref: string; disagreement: unknown }>(
        `SELECT work.state, answer.terminal, judgement.number_kind AS base_kind, strength.number_kind AS final_kind,
                judgement.producer AS base_producer, strength.producer AS final_producer,
                judgement.reduced_judgement_id, strength.reduced_judgement_ref AS walked_reduced_judgement_ref,
                judgement.disagreement
         FROM core.work_item AS work JOIN serve.answer AS answer ON answer.answer_id = work.settled_artifact_ref
         JOIN core.node AS node ON node.run_id = work.run_id
         JOIN ledger.node_strength_record AS strength ON strength.node_id = node.node_id
         JOIN ledger.reduced_judgement AS judgement
           ON judgement.reduced_judgement_id = strength.reduced_judgement_ref
         WHERE work.work_item_id = $1`, [work.workItemId]
      );
      expect(row.rows[0]).toMatchObject({ state: "DONE", terminal: "DOWNGRADED",
        base_kind: "base-probability", final_kind: "propagated-probability",
        base_producer: "judgement:test-layer", final_producer: "propagation:test-layer" });
      expect(row.rows[0]?.walked_reduced_judgement_ref).toBe(row.rows[0]?.reduced_judgement_id);
      // The new grading records its honest score beside it: one voice, the author's (no other maker graded the point),
      // its grade the seven measures at the engine row's weights, uncapped.
      const authorGrade = honestGradeOf(judged);
      expect(row.rows[0]?.disagreement).toEqual({
        kind: "NOT_MEASURED",
        reason: "SINGLE_JUDGE_WALKING_SKELETON",
        predicateRef: null,
        observationRef: null,
        certaintyEffect: "UNCHANGED",
        abstention: false,
        honest: {
          voices: [{ memberRole: "test-layer", grade: authorGrade, weighted: authorGrade, caps: [] }],
          median: authorGrade,
          source: "AUTHOR_LAST_RESORT"
        }
      });
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const projection = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, "asker:happy-path");
      // This fixture is agentCount=1, depth=1: ONE maker, so one servable answer. On the new grading
      // the label is the comparing judges' count, and a debate with fewer than two answers is never
      // judged: no judge sits, the label is at most a close call (CONTESTED), and the answer says no
      // judge was available (VERDICT-JUDGES-UNAVAILABLE). A solo voice can never print SUPPORTED. The
      // older grading's ladder (rung 0, LABEL-BASIS-INCOMPLETE) is pinned on that grading by T11 below.
      // That a label is derived at all is still pinned by `verdict_unavailable: null` on the next line.
      expect(projection).toMatchObject({
        verdict_state: "CONTESTED",
        verdict_unavailable: null,
        confidence_band: "TEST_CAPPED_BAND",
        band_ceiling: { label: "TEST_DEFAULT_CEILING" },
        // W2 / F-VS11-1 (V-S11-1, V-S11-GRADER): this fixture seals BOTH synthesis
        // refs to `provider:test-layer` (`:238-239`, with `identicalRoleRefs: true`)
        // — deliberately, as the comment there says, "exactly the case T16's
        // identical-refs warning describes". Same-identity operation is lawful, and
        // the served answer must now SAY SO, so `DEGRADED-DIVERSITY` joins this list.
        // Its position is measured, not chosen: the chain appends it after the fact
        // bundle's marks, which carry the judges' VERDICT-JUDGES-UNAVAILABLE.
        condition_marks: ["SINGLE-LINEAGE", "CRITIQUE-UNAVAILABLE", "VERDICT-JUDGES-UNAVAILABLE", "DEGRADED-DIVERSITY"]
      });
      expect(projection?.condition_mark_records).toEqual(expect.arrayContaining([
        expect.objectContaining({
          mark: "SINGLE-LINEAGE",
          reason: "MONO_MAKER_RUN",
          lift_path: "RUN_DIFFERENT_MAKER_CRITIQUE"
        }),
        expect.objectContaining({
          mark: "CRITIQUE-UNAVAILABLE",
          reason: "MONO_LINEAGE_DEPTH_NOT_EXPANDED:requested_depth=1",
          lift_path: "RUN_DIFFERENT_MAKER_CRITIQUE"
        })
      ]));
      expect(projection?.nodes[0]?.base_score).toMatchObject({
        kind: "base-probability", producer: "judgement:test-layer"
      });
      expect(projection?.nodes[0]?.base_score.replay_handle).toMatch(/^judgement:/);
      expect(projection?.nodes[0]?.final_strength).toMatchObject({
        kind: "propagated-probability", producer: "propagation:test-layer"
      });
      expect(projection?.nodes[0]?.maker_lineage).toEqual({
        maker: "test-layer",
        model_id: "test-layer/model",
        transport: "openai-compatible-http",
        provider_ref: "provider:test-layer"
      });

      // The person's list says this debate's row as its own page does, models included, without opening the debate.
      const listRowOf = async (page: NonNullable<typeof projection>) => {
        const row = (await new ServeRepository(database.pool).readAnswerIndex("asker:happy-path", 128, 0)).items
          .find((item) => item.answer_id === page.answer_id);
        expect(row).toEqual(expect.objectContaining({
          run_ref: page.run_ref, answer_version: page.answer_version, question_line: page.question_line,
          verdict_state: page.verdict_state, abstention: page.abstention, serve_state: page.serve_state,
          staleness_state: page.staleness_state, builds_on_previous: page.builds_on_previous.value,
          models: [...new Set(page.nodes.flatMap((node) => node.maker_lineage === null ? [] : [node.maker_lineage.model_id]))]
        }));
        return row;
      };
      expect((await listRowOf(projection!))?.models).toEqual(["test-layer/model"]);

      const nodeId = projection?.nodes[0]?.node_id;
      if (nodeId === undefined) throw new Error("TEST_EXPECTED_NODE");
      expect(projection).toMatchObject({ staleness_state: "FRESH" });
      expect(projection?.relevant_as_of).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      const liveness = new LivenessRepository(database.pool);
      await liveness.recordTriggerFired({
        runId: work.runId,
        triggerKey: "test-layer:q58-condition",
        triggerKind: "WATCHED_CONDITION",
        affectedSubjects: [
          { kind: "ANSWER", ref: result.answerId },
          { kind: "NODE", ref: nodeId }
        ],
        reason: "TEST_LAYER_RECORDED_CONDITION_CHANGED"
      });
      const staleFirstRead = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:happy-path");
      const staleSecondRead = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:happy-path");
      expect(staleFirstRead).toMatchObject({ staleness_state: "STALE" });
      expect(staleFirstRead?.badges).toContain("STALE");
      expect((await listRowOf(staleFirstRead!))?.staleness_state).toBe("STALE");
      expect(staleSecondRead).toMatchObject({ staleness_state: "STALE" });
      const streamEvent = await database.pool.query<{ kind: string; value_json: unknown }>(
        `SELECT kind, value_json FROM core.run_progress_event
         WHERE run_id=$1 AND kind='honesty.staleness_trigger_fired' ORDER BY at_seq DESC LIMIT 1`,
        [work.runId]
      );
      expect(streamEvent.rows[0]).toMatchObject({
        kind: "honesty.staleness_trigger_fired",
        value_json: { trigger_key: "test-layer:q58-condition" }
      });

      await liveness.resolveRevisionTrigger(work.runId, "test-layer:q58-condition", "TEST_LAYER_REVIEW_COMPLETE");
      const graphCountBefore = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM core.node WHERE run_id=$1",
        [work.runId]
      );
      const archivedRuns = await liveness.sweep(new Date("2030-01-01T00:00:00Z"), {
        rowKey: "livenessPolicy",
        registerVersion: 1,
        sourceRef: "test-layer:DR-015-016",
        questionClass: "standard",
        reviewAfterMs: 86_400_000,
        retireAfterMs: 180 * 86_400_000
      });
      expect(archivedRuns).toContain(work.runId);
      await liveness.recordQuery("happy-path", "asker:happy-path", new Date("2030-01-02T00:00:00Z"));
      const revived = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:happy-path");
      expect(revived).toMatchObject({ staleness_state: "ARCHIVED_REVIVED" });
      expect(revived?.badges).toContain("UNDER-REVIEW");
      const graphCountAfter = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM core.node WHERE run_id=$1",
        [work.runId]
      );
      expect(graphCountAfter.rows[0]?.count).toBe(graphCountBefore.rows[0]?.count);
      await expect(database.pool.query(
        "DELETE FROM core.staleness_state WHERE run_id=$1",
        [work.runId]
      )).rejects.toThrow();

      const frozenConformanceBefore = await database.pool.query<{ segment_results: unknown }>(
        `SELECT conformance.segment_results
         FROM serve.answer AS answer
         JOIN serve.conformance_record AS conformance
           ON conformance.conformance_record_id = answer.conformance_record_id
         WHERE answer.answer_id=$1 AND answer.answer_version=1`,
        [result.answerId]
      );
      const servedNumber = await database.pool.query<{ served_number_id: string }>(
        "SELECT served_number_id FROM serve.served_number WHERE answer_id=$1 AND answer_version=1",
        [result.answerId]
      );
      await new ServeRepository(database.pool).recordReplayEviction(servedNumber.rows[0]!.served_number_id);

      const currentProjection = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:happy-path");
      const sealedProjection = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:happy-path", 1);
      expect(currentProjection).toMatchObject({
        terminal: "COMPONENTS_ONLY",
        serve_state: "COMPONENTS_ONLY",
        composed_text: [],
        number_slots: [{ status: "EVICTED", mark: "MISSING-NUMBER" }]
      });
      expect(currentProjection?.condition_marks).toContain("DEFECT");
      expect(sealedProjection).toMatchObject({
        terminal: "DOWNGRADED",
        serve_state: "COMPOSED",
        number_slots: [{ status: "PRESENT" }]
      });
      expect(sealedProjection?.composed_text).toHaveLength(2);
      const frozenConformanceAfter = await database.pool.query<{ segment_results: unknown }>(
        `SELECT conformance.segment_results
         FROM serve.answer AS answer
         JOIN serve.conformance_record AS conformance
           ON conformance.conformance_record_id = answer.conformance_record_id
         WHERE answer.answer_id=$1 AND answer.answer_version=1`,
        [result.answerId]
      );
      expect(frozenConformanceAfter.rows[0]?.segment_results)
        .toEqual(frozenConformanceBefore.rows[0]?.segment_results);
      const suppression = await database.pool.query<{ segment_id: string }>(
        "SELECT segment_id FROM serve.segment_suppression WHERE answer_id=$1 AND answer_version=1",
        [result.answerId]
      );
      expect(suppression.rows.map((row) => row.segment_id)).toEqual(["segment:verdict"]);
      await expect(new ServeRepository(database.pool).readInspectionProjection(
        result.answerId, "asker:happy-path", 1
      ))
        .resolves.toMatchObject({
          answer_id: result.answerId,
          answer_version: 1,
          conformance: { outcome: "PASS", coverage_mode: "EXHAUSTIVE" },
          segment_suppressions: [{
            segment_id: "segment:verdict",
            evicted_number_ref: "number:final-strength"
          }]
        });
      await expect(new ServeRepository(database.pool).readInspectionProjection(
        result.answerId, "asker:not-owner", 1
      )).resolves.toBeNull();
    } finally { await provider.stop(); }
  });

  /**
   * F-SEALEDROWS-A · what the runner SENDS for the EVALUATOR role is the
   * exported contract value — observed, not inferred from source.
   *
   * Four guards died here before this one. Each read the runner's source to
   * decide whether the right thing would be sent: a text search that a comment
   * could redirect, a first-`criteria` match an earlier schema could capture, a
   * brace balancer a `}` in a string could miscount, and finally a whitelist of
   * one spelling that codex defeated by putting the expected fragments in a
   * COMMENT while pointing the real packet at another identifier — keeping the
   * value pin, the schema agreement and both seeder dataflow tests green while
   * the provider received different text.
   *
   * This one watches the wire instead. The gateway is the runner's own provider
   * boundary, so the assertion is about the request that was actually made. A
   * comment cannot enter it, an alias cannot disguise it, and reformatting or
   * reordering the object literal cannot break it — only sending something else
   * can, which is the single thing that must fail.
   *
   * Patch follow-up (owner design, 2026-10-12): a refused first answer that CAN
   * be patched now gets the short patch request as its second POST, built inside
   * the gateway, and only a patch that did not do reaches the step's repair
   * builder — so within the shipped bound of 3 the builder runs TWICE only when
   * the first answer cannot be patched. Both orders happen in production, so
   * both are driven: the first is the case this test was written for (the
   * builder's second call, codex r6 B1); the second puts the patch request on
   * the wire. (Until this split the one script was the second, and it no longer
   * drove the builder twice.)
   */
  it.each([
    {
      script: "an unpatchable first answer, so the repair builder runs twice",
      questionLine: "evaluator-send-at-the-gateway",
      // A member the contract does not have is an issue at the ROOT, which no
      // patch can replace (`schemaFailurePaths`): this answer is re-asked in full.
      firstAnswer: JSON.stringify({ satisfied: true, summary: "The answer is fair to every side." }),
      repairBuilds: 2
    },
    {
      script: "a patchable first answer, so the patch request goes out before the repair builder",
      // Its own run: the work item's command key is the question line.
      questionLine: "evaluator-send-at-the-gateway-patch",
      // Two members missing, each one a patch can supply.
      firstAnswer: JSON.stringify({ satisfied: true }),
      repairBuilds: 1
    }
  ])("SENDS the exported evaluator contract to the provider, observed at the gateway boundary — $script", async ({ questionLine, firstAnswer, repairBuilds }) => {
    const provider = await startProviderDouble([
      JSON.stringify({ statement: "A looked-up answer.", way_of_knowing: "LOOKED_UP",
        locator: "https://example.invalid/test-layer", restatement_text: "A looked-up answer.", restatement_status: "PASS", value_laden: false,
        steelman: { summary: "A looked-up answer.", fidelity: 0.72 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
        evidence: { quality: 0.72, relevance: 0.72 }, context: { fit: 0.72, ambiguityFlags: [] }, fallacy: { severity: 0.28, fatalFlags: [] } }),
      JSON.stringify({ segments: [
        { segment_id: "segment:verdict", text: "A looked-up answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
        { segment_id: "segment:research", text: "Check another source.", node_refs: [], served_number_refs: [] }
      ] }),
      firstAnswer,
      JSON.stringify({ satisfied: true }),
      evaluatorSatisfied()
    ]);
    try {
      // codex r6 B1 · THE SEALED BOUND IS 3, NOT 2. Both deployments seal
      // CONFORMANCE.maxAttempts: 3 (acceptance `acceptanceOrganCostBounds`,
      // development DEVELOPMENT_ORGAN_COST_BOUNDS), so production permits TWO
      // repairs — the second being the callback applied to an ALREADY-REPAIRED
      // packet. The previous fixture capped attempts at 2, so that second
      // callback and the third wire attempt did not exist, and a helper that
      // preserved the contract on its first call but not its second passed.
      // The bound is now the shipped one and the fixture drives all three.
      // The EVALUATOR's attempt budget is its OWN sealed row, so that
      // is the bound raised here: at `evaluatorBound.maxAttempts` (1) the run
      // died on the first schema failure, so the second repair callback and
      // the third wire attempt this fixture exists to drive never happened.
      // Patch follow-up (2026-10-12): the second callback now happens only
      // after an unpatchable first answer — the first script above.
      const settings = {
        ...runnerSettings(),
        synthesisRolePolicy: {
          ...runnerSettings().synthesisRolePolicy,
          evaluatorBound: { ...runnerSettings().synthesisRolePolicy.evaluatorBound, maxAttempts: 3 }
        }
      };
      const { runner, evaluatorCalls, evaluatorRepairBuilds } = recordingRunner(provider.endpoint, settings);
      // NB: the question line feeds the code-first claim classifier
      // (packages/judgement/src/s04.ts). Words like "observed" resolve to
      // `empirical`, which this file's composition row does not ratify, so the
      // run would die at COMPOSITION_UNRESOLVED before reaching the evaluator.
      const work = await createRunnerWork(questionLine);
      const result = await runner.executeWorkItem(work.workItemId);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      /**
       * codex r5 B1 · EVERY EVALUATOR ATTEMPT ON THE WIRE, not just the first.
       *
       * A wrapper around `ProviderGateway.call` sees the OUTER request once.
       * When a reply fails the schema the gateway builds a content-repair packet
       * INSIDE itself and sends THAT on the next HTTP request, so the wrapper
       * never sees it. Measured here: the recorder holds 1 outer call while the
       * wire carries 2 evaluator attempts. The wire is the only place the
       * invariant can be checked for every attempt.
       *
       * Evaluator attempts are identified by the `role` field of the request
       * payload the runner serialises into the user message — deliberately NOT
       * by the system prompt, which is the thing under test. Selecting them by
       * their system text would make a dropped constant vanish from the
       * selection and pass vacuously.
       */
      const attempts = provider.bodies()
        .map((body) => wirePacket(body))
        .filter((packet) => {
          // RUN1 (V-11 addendum): `role` left the model-visible payload — the
          // routing identity is withheld — and every user message is now a
          // FENCED block, so neither a bare parse of a message nor a
          // `.role === "EVALUATOR"` test can find anything. The selector reads
          // the frame instead, which is what the packet actually is; the
          // EVALUATOR is identified by its own prompt contract id: on the new
          // grading, which always tells the length, `serve.evaluator.length.v1`
          // (v2's instruction and answer form, plus the checker's length
          // sentence), so the exported text below still leads every attempt.
          //
          // EVERY message is still scanned, never just the first, for the
          // reason the old comment gave: a repair appends a second block, and
          // assuming a position would drop that attempt out of the selection —
          // a vacuous pass wearing a filter.
          //
          // Round 4: through the one reader, and WITHOUT the `catch` that
          // round 3 wrapped around it. Every body on this wire passed the
          // gateway's door, so an unframed one is a defect to see, not a row
          // to drop from the selection.
          return readFramedMaterial(packet).contractId === EVALUATOR_LENGTH_CONTRACT_ID;
        });

      /**
       * THE COUNT IS THE VACUITY GUARD, and it is the only one (codex r6 B2).
       * Three attempts are expected because the sealed bound permits three and
       * the fixture's first two answers fail the schema; a run that stopped
       * early cannot satisfy this, so the loop below cannot pass over an empty
       * or short set. The builder count beside it is not a shape pin either: it
       * says which PATH each script reached (two full re-asks, or the patch
       * request then one), never what a packet looks like.
       *
       * NOTHING HERE PINS REPAIR SHAPE. The previous version required the
       * second packet to carry exactly one more message than the first, which
       * asserts the current helper's implementation rather than the invariant:
       * a repair that appended two context messages, or reordered later ones,
       * would keep the contract leading and still fail. AMENDMENT 6 said not to
       * add shape constraints and that one slipped in anyway.
       */
      expect(attempts).toHaveLength(3);
      expect(evaluatorCalls).toHaveLength(1);   // the wrapper saw ONE of the three
      expect(evaluatorRepairBuilds).toHaveLength(repairBuilds);

      // THE INVARIANT, and the whole of it: every attempt LEADS with the
      // exported contract.
      //
      // RUN1 changed WHERE it leads. The system message is now the owners'
      // instruction slot followed by the code-owned safety frame, and
      // `EVALUATOR_CONTRACT_TEXT` is the contract's ANSWER FORM inside that
      // frame. Byte-equality with the whole message is therefore no longer the
      // right assertion; CONTAINMENT of the exported constant in the leading
      // system message is, and it still fails the moment the runner sends
      // different text — which is the property this case was written for.
      for (const [index, packet] of attempts.entries()) {
        expect(packet.messages[0]?.role, `attempt ${index}`).toBe("system");
        expect(packet.messages[0]?.content, `attempt ${index}`).toContain(EVALUATOR_CONTRACT_TEXT);
        expect(packet.messages[0]?.content, `attempt ${index}`).toContain(EVALUATOR_INSTRUCTIONS);
        expect(packet.messages[0]?.content, `attempt ${index}`)
          .toContain(argumentLanguageDirective("the same language as the question"));
      }

      const messages = evaluatorCalls[0]!.packet.messages;
      const system = messages.filter((message) => message.role === "system");
      expect(system).toHaveLength(1);
      // RUN1: the exported constant is the contract's answer form, carried
      // inside the one system message. Containment, not byte-equality — see the
      // note on the invariant above.
      expect(system[0]!.content).toContain(EVALUATOR_CONTRACT_TEXT);
      expect(system[0]!.content).toContain(EVALUATOR_INSTRUCTIONS);
      expect(system[0]!.content)
        .toContain(argumentLanguageDirective("the same language as the question"));
      // and it leads the packet, so no earlier instruction can displace it
      expect(messages[0]?.role).toBe("system");
      expect(messages[0]?.content).toContain(EVALUATOR_CONTRACT_TEXT);
      // the fingerprinted contract and the sent contract are the same value
      expect(evaluatorCalls[0]!.contractHash).toBe(runnerSettings().conformanceContractHash);
    } finally { await provider.stop(); }
  });

  /**
   * W10/F3 · THE COST BOUND EACH SYNTHESIS ROLE IS ACTUALLY HANDED, observed at
   * the same provider boundary and for the same reason: a source read of the
   * call site can be redirected by a comment or an alias, and the only thing
   * that must fail is sending the wrong bound.
   *
   * The SYNTHESIZER was once handed the composer's bound and the EVALUATOR
   * the conformance check's — two retired steps, whose bounds are no longer
   * settings at all. In this fixture those bounds were `{1, 256, 1_000}`, the
   * judge's, which is why the fixture seals two DISTINCT bounds: the assertion
   * has to be able to tell which object arrived.
   */
  it("hands the SYNTHESIZER and EVALUATOR their own sealed bounds, not the retired organs'", async () => {
    const provider = await startProviderDouble([
      JSON.stringify({ statement: "A looked-up answer.", way_of_knowing: "LOOKED_UP",
        locator: "https://example.invalid/test-layer", restatement_text: "A looked-up answer.", restatement_status: "PASS", value_laden: false,
        steelman: { summary: "A looked-up answer.", fidelity: 0.72 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
        evidence: { quality: 0.72, relevance: 0.72 }, context: { fit: 0.72, ambiguityFlags: [] }, fallacy: { severity: 0.28, fatalFlags: [] } }),
      JSON.stringify({ segments: [
        { segment_id: "segment:verdict", text: "A looked-up answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
        { segment_id: "segment:research", text: "Check another source.", node_refs: [], served_number_refs: [] }
      ] }),
      evaluatorSatisfied()
    ]);
    try {
      // On the new grading the run's receipt carries the length numbers, and every call's bound is sized from them for
      // its step (`guidedCallBound`): a token ceiling below the step's allowance is raised to it, whoever's bound it
      // was. So the two roles' sealed token ceilings sit above the allowance's cap here, where only a role's OWN bound
      // can put them, and each stays distinct from the other and from the judge's.
      const base = runnerSettings();
      const settings: typeof base = { ...base, synthesisRolePolicy: {
        ...base.synthesisRolePolicy,
        synthesizerBound: { ...base.synthesisRolePolicy.synthesizerBound, tokenCeiling: LENGTH_ALLOWANCE_LIMITS.capTokens + 512 },
        evaluatorBound: { ...base.synthesisRolePolicy.evaluatorBound, tokenCeiling: LENGTH_ALLOWANCE_LIMITS.capTokens + 768 }
      } };
      const { runner, evaluatorCalls, synthesizerCalls } = recordingRunner(provider.endpoint, settings);
      const work = await createRunnerWork("synthesis-bounds-at-the-gateway");
      const result = await runner.executeWorkItem(work.workItemId);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      // The vacuity guard: an empty recorder cannot satisfy a `for` loop, so the
      // count is asserted before anything is read out of it.
      expect(synthesizerCalls.length).toBeGreaterThanOrEqual(1);
      expect(evaluatorCalls.length).toBeGreaterThanOrEqual(1);

      // Each role's sealed bound, sized for its own step from the receipt's length numbers, which leaves it as it is.
      const length = (await new BudgetRepository(database.pool).readPinnedBasis(work.runId)).length;
      if (length === undefined) throw new Error("TEST_EXPECTED_NEW_GRADING_RECEIPT");
      expect(guidedCallBound(settings.synthesisRolePolicy.synthesizerBound, "answer_writer", length))
        .toEqual(settings.synthesisRolePolicy.synthesizerBound);
      expect(guidedCallBound(settings.synthesisRolePolicy.evaluatorBound, "answer_checker", length))
        .toEqual(settings.synthesisRolePolicy.evaluatorBound);
      for (const [index, call] of synthesizerCalls.entries()) {
        expect(call.bound, `synthesizer attempt ${index}`)
          .toEqual(settings.synthesisRolePolicy.synthesizerBound);
        expect(call.bound, `synthesizer attempt ${index}`).not.toEqual(settings.judgeBound);
        expect(call.bound, `synthesizer attempt ${index}`).not.toEqual(guidedCallBound(settings.judgeBound, "answer_writer", length));
      }
      for (const [index, call] of evaluatorCalls.entries()) {
        expect(call.bound, `evaluator attempt ${index}`)
          .toEqual(settings.synthesisRolePolicy.evaluatorBound);
        expect(call.bound, `evaluator attempt ${index}`).not.toEqual(settings.judgeBound);
        expect(call.bound, `evaluator attempt ${index}`).not.toEqual(guidedCallBound(settings.judgeBound, "answer_checker", length));
      }

      // The contract hash names the OUTPUT contract (the composition and verdict
      // schemas), not the cost row, so it is unchanged by this fix and pinned
      // here so a future edit cannot quietly move it with the bound.
      expect(synthesizerCalls[0]!.contractHash).toBe(settings.composerContractHash);
      expect(evaluatorCalls[0]!.contractHash).toBe(settings.conformanceContractHash);
    } finally { await provider.stop(); }
  });

  /**
   * W10/F3 · the SYNTHESIS deadlines are inside the claim arithmetic.
   *
   * `execute` refuses a claim that cannot cover the longest call it may make.
   * Before this fix that maximum was taken over the judge and the two retired
   * organs only, so a synthesis leg could outlive the claim that authorised it
   * and nothing would say so. This is the one assertion that fails if the
   * synthesis deadlines are dropped back out of that maximum.
   */
  it("refuses a claim that cannot cover the SYNTHESIZER's sealed deadline", async () => {
    const base = runnerSettings();
    const runner = runnerWithEndpoint("http://provider.invalid/v1", {
      ...base,
      synthesisRolePolicy: {
        ...base.synthesisRolePolicy,
        // 20_000ms against a 10_000ms claim: required is at least
        // deadline + margin = 21_000, so the guard must refuse. Nothing else
        // in these settings moves.
        synthesizerBound: { ...base.synthesisRolePolicy.synthesizerBound, deadlineMs: 20_000 }
      }
    });
    const work = await createRunnerWork("synthesis-deadline-outruns-the-claim");
    await expect(runner.executeWorkItem(work.workItemId)).rejects.toThrow("CLAIM_BOUND_MISMATCH");
  });

  it("derives and persists a firing WOK band ceiling from the register cut matrix", async () => {
    const provider = await startProviderDouble([
      JSON.stringify({ statement: "A looked-up answer.", way_of_knowing: "LOOKED_UP",
        locator: "https://example.invalid/test-layer", restatement_text: "A looked-up answer.", restatement_status: "PASS", value_laden: false,
        steelman: { summary: "A looked-up answer.", fidelity: 0.72 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
        evidence: { quality: 0.72, relevance: 0.72 }, context: { fit: 0.72, ambiguityFlags: [] }, fallacy: { severity: 0.28, fatalFlags: [] } }),
      JSON.stringify({ segments: [
        { segment_id: "segment:verdict", text: "A looked-up answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
        { segment_id: "segment:research", text: "Check another source.", node_refs: [], served_number_refs: [] }
      ] }),
      evaluatorSatisfied()
    ]);
    try {
      const work = await createRunnerWork("band-ceiling-capped");
      const result = await runnerWithEndpoint(provider.endpoint).executeWorkItem(work.workItemId);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      await expect(new ServeRepository(database.pool).readAnswerProjection(
        result.answerId, "asker:band-ceiling-capped"
      )).resolves.toMatchObject({
        terminal: "SERVED",
        confidence_band: "TEST_CAPPED_BAND",
        band_ceiling: {
          label: "TEST_LOOKED_UP_CEILING",
          basis: { LOOKED_UP: 1, RAN: 0, REASONING: 0 },
          register_row_key: "wayOfKnowingCeiling"
        }
      });
      // T9: a served run makes THREE model calls now — judge, SYNTHESIZER,
      // EVALUATOR — where it used to make five (judge, composer, two
      // conformance segments, post-compose R9). The two retired organs are
      // one evaluator call, and a satisfied evaluator ends the loop in round 1.
      expect(provider.calls()).toBe(3);
    } finally { await provider.stop(); }
  });

  /**
   * T9 (goal 248-251), at RUN level. This fixture used to prove the pre-compose
   * R9 GATE: a load-bearing node whose restatement FAILED ended the run in
   * COMPONENTS_ONLY + DEFECT after exactly one model call. That gate is retired
   * — R9 is an EVALUATOR OBJECTION CRITERION now — so the same input must reach
   * the synthesizer, earn the objection, and SERVE on the round that answers it.
   */
  it("serves a failed-restatement run through the evaluator instead of blocking it (former pre-compose R9 gate)", async () => {
    const objection = "A stranger could not restate this claim from the digest alone.";
    const reasoningSegments = JSON.stringify({ segments: [
      { segment_id: "segment:hypothesis", text: "Hypothesis: the answer holds provisionally.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
      { segment_id: "segment:research", text: "Research plan: find a source a stranger could restate.", node_refs: [], served_number_refs: [] }
    ] });
    const provider = await startProviderDouble([
      JSON.stringify({
        statement: "A blocked answer.", way_of_knowing: "REASONING", locator: null,
        restatement_text: "Different meaning.", restatement_status: "FAIL", value_laden: false,
        steelman: { summary: "A blocked answer.", fidelity: 0.4 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.6, basis: "PLAUSIBLE_COUNTER" },
        evidence: { quality: 0.4, relevance: 0.4 }, context: { fit: 0.4, ambiguityFlags: [] }, fallacy: { severity: 0.6, fatalFlags: [] }
      }),
      // round 1: the synthesizer writes, the evaluator objects ON RESTATEMENT —
      // the very predicate the retired gate used to terminate on.
      reasoningSegments,
      JSON.stringify({
        satisfied: false,
        objection,
        criteria: {
          fairness_to_losers: true, statement_label_agreement: true,
          no_overstatement: true, restatement: false, citation_tracing: true
        }
      }),
      // round 2: the feedback is answered and the run serves.
      reasoningSegments,
      evaluatorSatisfied()
    ]);
    try {
      const work = await createRunnerWork("pre-compose-block");
      const result = await runnerWithEndpoint(provider.endpoint).executeWorkItem(work.workItemId);
      expect(result.kind).toBe("COMPLETED");
      const row = await database.pool.query<{ state: string; terminal: string; serve_state: string; composed_text_id: string | null }>(
        `SELECT work.state, answer.terminal, answer.serve_state, answer.composed_text_id
         FROM core.work_item AS work JOIN serve.answer AS answer ON answer.answer_id = work.settled_artifact_ref
         WHERE work.work_item_id = $1`, [work.workItemId]
      );
      // NOT components-only, and the second round is recorded as the recompose.
      expect(row.rows[0]).toMatchObject({
        state: "DONE", terminal: "DOWNGRADED", serve_state: "RECOMPOSED_ONCE"
      });
      expect(row.rows[0]?.composed_text_id).not.toBeNull();
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const projection = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, "asker:pre-compose-block");
      expect(projection).toMatchObject({
        terminal: "DOWNGRADED",
        serve_state: "RECOMPOSED_ONCE",
        verdict_unavailable: null
      });
      expect(projection?.condition_marks).not.toContain("DEFECT");
      // judge + (synthesizer, evaluator) x 2 rounds.
      expect(provider.calls()).toBe(5);

      // ---- J25 + J29 (+ ADDENDUM): the ROUNDS, read back and RESOLVED ----
      // The verbatim-objection claim is asserted on the RECORDED REQUEST at the
      // provider seam (tests/unit/t09-synthesis.test.ts), which is where the
      // frozen SPEC puts it. This table holds no request body: the same
      // in-memory object fed the packet and the row, so a stored copy could
      // never have evidenced "as sent".
      const rounds = await new ServeRepository(database.pool).readSynthesisRounds(
        result.answerId, "asker:pre-compose-block", 1
      );
      expect(rounds.map((round) => round.round)).toEqual([1, 2]);
      expect(rounds.map((round) => round.synthesizerStage)).toEqual(["INITIAL", "RETRY"]);
      expect(rounds.map((round) => round.evaluatorSatisfied)).toEqual([false, true]);
      const [first, second] = rounds;
      // Each round names its OWN producer call sites, round number included.
      expect(first!.candidateCallSiteKey).toBe("COMPOSER:SYNTHESIZER:INITIAL:1");
      expect(second!.candidateCallSiteKey).toBe("COMPOSER:SYNTHESIZER:RETRY:2");
      expect(first!.evaluatorCallSiteKey).toBe("POST_COMPOSE_R9:EVALUATOR:1");
      expect(second!.evaluatorCallSiteKey).toBe("POST_COMPOSE_R9:EVALUATOR:2");
      expect(first!.candidateArtifactRef).not.toBe(second!.candidateArtifactRef);

      // codex r3 B2: resolve each reference through the LEDGER ENTRY that
      // recorded it — this run, this work item, a successful MODEL_CALL, at the
      // stored call site. "Belongs to the run" was not a producer binding.
      const bound = await database.pool.query<{ round: number; role: string }>(
        `SELECT synthesis_round.round,
                CASE WHEN entry.raw_artifact_ref = synthesis_round.candidate_artifact_ref
                     THEN 'SYNTHESIZER' ELSE 'EVALUATOR' END AS role
           FROM serve.synthesis_round AS synthesis_round
           JOIN serve.answer AS answer
             ON answer.answer_id = synthesis_round.answer_id
            AND answer.answer_version = synthesis_round.answer_version
           JOIN ledger.ledger_entry AS entry
             ON entry.run_id = answer.run_id
            AND entry.subject_item_id = $2
            AND entry.action_kind = 'MODEL_CALL'
            AND entry.outcome = 'OK'
            AND ((entry.raw_artifact_ref = synthesis_round.candidate_artifact_ref
                  AND entry.call_site_key = synthesis_round.candidate_call_site_key)
              OR (entry.raw_artifact_ref = synthesis_round.evaluator_artifact_ref
                  AND entry.call_site_key = synthesis_round.evaluator_call_site_key))
          WHERE synthesis_round.answer_id=$1 AND synthesis_round.answer_version=1
          ORDER BY synthesis_round.round, role`,
        [result.answerId, work.workItemId]
      );
      // Two rounds x two producers, each resolving to the call the ledger recorded.
      expect(bound.rows.map((row) => `${String(row.round)}:${row.role}`))
        .toEqual(["1:EVALUATOR", "1:SYNTHESIZER", "2:EVALUATOR", "2:SYNTHESIZER"]);

      // A reader who is not the owner gets nothing.
      await expect(new ServeRepository(database.pool).readSynthesisRounds(
        result.answerId, "asker:someone-else", 1
      )).resolves.toEqual([]);

      // No content column exists on this table at all.
      const columns = await database.pool.query<{ columns: string[] }>(
        `SELECT array_agg(column_name::text) AS columns
           FROM information_schema.columns
          WHERE table_schema='serve' AND table_name='synthesis_round'`
      );
      for (const banned of ["synthesizer_request", "candidate_statement", "evaluator_request",
        "evaluator_verdict", "round_objection", "content_ciphertext", "content_attestation"]) {
        expect(columns.rows[0]?.columns).not.toContain(banned);
      }

      const terminal = await database.pool.query("SELECT 1 FROM core.run_progress_event WHERE run_id=$1 AND kind='TERMINAL'", [work.runId]);
      expect(terminal.rowCount).toBe(1);
    } finally { await provider.stop(); }
  });

  /**
   * F4 / codex r1 B3 / J25 — the RETIRED GUARD's disclosure, through persistence.
   *
   * Before T9 this run could not exist: the envelope terminal threw
   * `PROTECTED_CORE_NOT_VERIFIED` whenever the served root's restatement had
   * failed, because the guard was keyed on R9's gate-hood. R9 is an evaluator
   * criterion now, so the terminal fires anyway — and the failing status must
   * still reach a READER. The first filing put it in the gate trace, which
   * persistence discards except for its last token, so nobody could see it.
   */
  it("F4 persists the retired-guard disclosure as a visible mark when the envelope stops a FAILED restatement", async () => {
    const provider = await startProviderDouble([JSON.stringify({
      statement: "A budget-bounded component.", way_of_knowing: "REASONING", locator: null,
      restatement_text: "A different meaning.", restatement_status: "FAIL", value_laden: false,
      steelman: { summary: "A budget-bounded component.", fidelity: 0.6 },
      critic: { summary: "Plausible counter.", counterargumentStrength: 0.4, basis: "PLAUSIBLE_COUNTER" },
      evidence: { quality: 0.6, relevance: 0.6 }, context: { fit: 0.6, ambiguityFlags: [] },
      fallacy: { severity: 0.4, fatalFlags: [] }
    })]);
    try {
      const runId = await createRun("cost-envelope-retired-guard", 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: "runner-test:cost-envelope-retired-guard"
      });
      const result = await runnerWithEndpoint(provider.endpoint).executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      // The mark is on the SERVED ANSWER a reader projects, not in a returned array.
      const projection = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:cost-envelope-retired-guard");
      expect(projection?.terminal).toBe("COMPONENTS_ONLY");
      expect(projection?.condition_marks).toContain("PROTECTED-CORE-GUARD-RETIRED");
      expect(projection?.condition_marks).toContain("ENVELOPE_EXHAUSTED");

      // ...and it has a paired RECORD naming the node and saying what happened.
      const record = projection?.condition_mark_records
        .find((entry) => entry.mark === "PROTECTED-CORE-GUARD-RETIRED");
      expect(record).toBeDefined();
      expect(record?.reason).toContain("FAIL");
      expect(record?.reason).toContain("no longer decides");

      // The row itself carries it, so this is not a projection-only artifact.
      const stored = await database.pool.query<{ condition_marks: string[] }>(
        "SELECT condition_marks FROM serve.answer WHERE answer_id=$1 AND answer_version=1",
        [result.answerId]
      );
      expect(stored.rows[0]?.condition_marks).toContain("PROTECTED-CORE-GUARD-RETIRED");
    } finally { await provider.stop(); }
  });

  it("FX-C52-06/07 · FX-LG-05 · FX-SRV-16 hard-stops visibly after typed enrichment skips", async () => {
    const provider = await startProviderDouble([JSON.stringify({
      statement: "A verified budget-bounded component.", way_of_knowing: "REASONING", locator: null,
      restatement_text: "A verified budget-bounded component.", restatement_status: "PASS", value_laden: false,
      steelman: { summary: "A verified budget-bounded component.", fidelity: 0.6 },
      critic: { summary: "Plausible counter.", counterargumentStrength: 0.4, basis: "PLAUSIBLE_COUNTER" },
      evidence: { quality: 0.6, relevance: 0.6 }, context: { fit: 0.6, ambiguityFlags: [] },
      fallacy: { severity: 0.4, fatalFlags: [] }
    })]);
    try {
      const runId = await createRun("cost-envelope-hard-stop", 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: "runner-test:cost-envelope-hard-stop"
      });
      const result = await runnerWithEndpoint(provider.endpoint).executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      expect(provider.calls()).toBe(1);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      const projection = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:cost-envelope-hard-stop");
      expect(projection).toMatchObject({
        terminal: "COMPONENTS_ONLY",
        serve_state: "COMPONENTS_ONLY",
        // The new grading says no comparing judge sat: a one-answer debate is never judged (VERDICT-JUDGES-UNAVAILABLE).
        condition_marks: [
          "SINGLE-LINEAGE",
          "CRITIQUE-UNAVAILABLE",
          "VERDICT-JUDGES-UNAVAILABLE",
          "SKIPPED-BY-BUDGET",
          "ENVELOPE_EXHAUSTED"
        ],
        verdict_state: null,
        verdict_unavailable: { reason_ref: "serve-gate:COMPONENTS_ONLY_ENVELOPE" },
        risk_tier: "casual",
        tier_source: "ASKER",
        tier_provenance_ref: "asker-declaration:cost-envelope-hard-stop",
        cost_envelope: {
          state: "EXHAUSTED",
          consumed_model_attempts: 1,
          protected_core: "NEVER_SKIPPABLE",
          basis: {
            max_model_attempts: 1,
            kind: "COMPUTED_STRUCTURAL_CEILING",
            formula_version: "test-v1",
            bounds_source_ref: "test:engine+register"
          }
        }
      });
      expect(projection?.condition_marks).not.toContain("DEFECT");
      expect(projection?.nodes).toHaveLength(1);
      expect(projection?.nodes[0]?.condition_marks).toEqual([
        "SINGLE-LINEAGE",
        "CRITIQUE-UNAVAILABLE",
        "VERDICT-JUDGES-UNAVAILABLE",
        "SKIPPED-BY-BUDGET",
        "ENVELOPE_EXHAUSTED"
      ]);

      const budgetActions = await database.pool.query<{ action_kind: string; outcome: string; input_hash: string; sequence: string }>(
        `SELECT action_kind, outcome, input_hash, sequence::text
         FROM ledger.ledger_entry
         WHERE run_id=$1 AND action_kind='BUDGET_SKIP'
         ORDER BY sequence`,
        [runId]
      );
      expect(budgetActions.rows.map(({ action_kind, outcome }) => ({ action_kind, outcome })))
        .toEqual([
          { action_kind: "BUDGET_SKIP", outcome: "SKIPPED_BY_BUDGET" },
          { action_kind: "BUDGET_SKIP", outcome: "SKIPPED_BY_BUDGET" },
          { action_kind: "BUDGET_SKIP", outcome: "REFUSED" }
        ]);
      expect(budgetActions.rows.every((row) => /^[a-f0-9]{64}$/.test(row.input_hash))).toBe(true);
      const states = await database.pool.query<{ value_json: string; at_seq: string }>(
        `SELECT value_json #>> '{}' AS value_json, at_seq::text
         FROM core.run_progress_event
         WHERE run_id=$1 AND kind='ENVELOPE_STATE'
         ORDER BY at_seq`,
        [runId]
      );
      expect(states.rows.map((row) => row.value_json)).toEqual([
        "WITHIN", "ENRICHMENT_SKIPPED", "EXHAUSTED"
      ]);
    } finally { await provider.stop(); }
  });

  /**
   * T9 (goal 252-254, 263-266): the composition byte budget stopped being a
   * quality GATE and became a code PRECONDITION on the digest. A bound of 1 is
   * below the digest's size at MAXIMUM compression, so no digest can exist —
   * the DIGEST_CANNOT_EXIST crash class, which carries its OWN named mark
   * rather than the generic DEFECT, and never a silently truncated node set.
   */
  it("persists and settles the digest-cannot-exist crash class as components-only with its own mark", async () => {
    const provider = await startProviderDouble([JSON.stringify({
      statement: "A budget-bounded answer.", way_of_knowing: "REASONING", locator: null,
      restatement_text: "A budget-bounded answer.", restatement_status: "PASS", value_laden: false,
      steelman: { summary: "A budget-bounded answer.", fidelity: 0.6 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.4, basis: "PLAUSIBLE_COUNTER" },
      evidence: { quality: 0.6, relevance: 0.6 }, context: { fit: 0.6, ambiguityFlags: [] }, fallacy: { severity: 0.4, fatalFlags: [] }
    })]);
    const settings = runnerSettings();
    const servePolicy = settings.servePolicy!;
    const lowBudgetSettings: WalkingSkeletonSettings = {
      ...settings,
      servePolicy: {
        ...servePolicy,
        compositionBudgets: {
          ...servePolicy.compositionBudgets,
          low: { ...servePolicy.compositionBudgets.low, bound: 1 }
        }
      }
    };
    try {
      const work = await createRunnerWork("composition-budget-components-only");
      const result = await runnerWithEndpoint(provider.endpoint, lowBudgetSettings).executeWorkItem(work.workItemId);
      expect(result.kind).toBe("COMPLETED");
      const row = await database.pool.query<{
        state: string; settled_artifact_ref: string; terminal: string; serve_state: string;
        composed_text_id: string | null; conformance_record_id: string | null;
        condition_marks: string[]; fact_bundle_id: string;
      }>(
        `SELECT work.state, work.settled_artifact_ref, answer.terminal, answer.serve_state,
                answer.composed_text_id, answer.conformance_record_id, answer.condition_marks,
                answer.fact_bundle_id
         FROM core.work_item AS work JOIN serve.answer AS answer ON answer.answer_id = work.settled_artifact_ref
         WHERE work.work_item_id = $1`, [work.workItemId]
      );
      expect(row.rows[0]).toMatchObject({
        state: "DONE", terminal: "COMPONENTS_ONLY", serve_state: "COMPONENTS_ONLY",
        composed_text_id: null, conformance_record_id: null,
        // The new grading says no comparing judge sat: a one-answer debate is never judged (VERDICT-JUDGES-UNAVAILABLE).
        condition_marks: ["SINGLE-LINEAGE", "CRITIQUE-UNAVAILABLE", "VERDICT-JUDGES-UNAVAILABLE", "DIGEST-CANNOT-EXIST"],
        fact_bundle_id: expect.any(String)
      });
      expect(row.rows[0]?.settled_artifact_ref).toBe(result.kind === "COMPLETED" ? result.answerId : null);
      expect(provider.calls()).toBe(1);
      const projection = result.kind === "COMPLETED"
        ? await new ServeRepository(database.pool).readAnswerProjection(result.answerId, "asker:composition-budget-components-only")
        : null;
      expect(projection).toMatchObject({
        terminal: "COMPONENTS_ONLY", serve_state: "COMPONENTS_ONLY",
        verdict_state: null,
        verdict_unavailable: { reason_ref: "serve-gate:COMPONENTS_ONLY_DIGEST" },
        confidence_band: null, band_ceiling: null,
        composed_text: [],
        condition_marks: ["SINGLE-LINEAGE", "CRITIQUE-UNAVAILABLE", "VERDICT-JUDGES-UNAVAILABLE", "DIGEST-CANNOT-EXIST"],
        conformance_outcome: "NOT_RUN"
      });
      const terminal = await database.pool.query(
        "SELECT 1 FROM core.run_progress_event WHERE run_id=$1 AND kind='TERMINAL'", [work.runId]
      );
      expect(terminal.rowCount).toBe(1);
    } finally { await provider.stop(); }
  });

  /**
   * ENGINE MONEY RULE (spec §14.4.3), TASK M4 — the compact rung through the
   * REAL runner. The writer is handed a digest whose node is named `n1`, cites
   * `n1`, and the runner's one mapping point turns that back into the node's
   * real id before the sealed chain checks it (an unmapped `n1` is not in the
   * serve set: the chain would refuse it and the run would fail). The owner's
   * row records the rung.
   *
   * The bound is MEASURED, never guessed: a first run of the same one-node
   * debate at the default budget shows the node exactly as the writer is
   * handed it (rung 0, every field verbatim); the shipped builder then gives
   * the compact rung's size for that node, and the second run gets exactly
   * that many bytes. One node has nothing a spine could leave out, so the
   * compact rung is the ladder's last.
   */
  it("answers at the compact rung, maps the writer's short ref back before the sealed checks, and records the rung on the owner's row (Task M4)", async () => {
    const judge = JSON.stringify({
      statement: "A compact answer.", way_of_knowing: "REASONING", locator: null,
      restatement_text: "A compact answer.", restatement_status: "PASS", value_laden: false,
      steelman: { summary: "A compact answer.", fidelity: 0.6 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.4, basis: "PLAUSIBLE_COUNTER" },
      evidence: { quality: 0.6, relevance: 0.6 }, context: { fit: 0.6, ambiguityFlags: [] }, fallacy: { severity: 0.4, fatalFlags: [] }
    });
    // The writer's requests: on the new grading, which always tells the length, under `serve.synthesizer.length.v3`.
    const writerDigestIn = (bodies: readonly string[]): { readonly digest: SynthesisDigest; readonly codeLabel: string; readonly material: string } => {
      const material = bodies.map((body) => readFramedMaterial(wirePacket(body)))
        .find((candidate) => candidate.contractId === SYNTHESIZER_LENGTH_CONTRACT_ID);
      if (material === undefined) throw new Error("the writer was never called");
      return {
        digest: JSON.parse(framedField(material, "digest")) as SynthesisDigest,
        codeLabel: framedField(material, "code_label"),
        material: material.fields.map((field) => field.content).join("\n")
      };
    };
    const compositionCiting = (ref: string, text = "A compact answer."): string => JSON.stringify({ segments: [
      { segment_id: "segment:verdict", text, node_refs: [ref], served_number_refs: ["number:final-strength"] },
      { segment_id: "segment:research", text: "Measure it before relying on it.", node_refs: [], served_number_refs: [] }
    ] });

    let compactBound = 0;
    const calibration = await startProviderDouble([judge, compositionCiting("primary"), evaluatorSatisfied()]);
    try {
      const work = await createRunnerWork("m4-compact-calibration");
      expect((await runnerWithEndpoint(calibration.endpoint).executeWorkItem(work.workItemId)).kind).toBe("COMPLETED");
      const seen = writerDigestIn(calibration.bodies()).digest;
      expect(seen.compressionLevel).toBe(0);
      const nodes: DigestSourceNode[] = seen.nodes.map((entry) => ({
        nodeId: entry.nodeId,
        statement: entry.statementSummary,
        finalStrength: entry.finalStrength,
        wayOfKnowing: entry.wayOfKnowing,
        marks: entry.marks,
        polarityRelations: entry.polarityRelations,
        isPosition: true,
        isSurvivingObjection: false
      }));
      const smallest = buildSynthesisDigest({ nodes, servedRootNodeId: nodes[0]!.nodeId, budgetBound: 0 });
      if (smallest.kind !== "DIGEST_CANNOT_EXIST") throw new Error("unreachable");
      compactBound = smallest.byteSizeAtMaxCompression;
    } finally { await calibration.stop(); }

    // Review fix I-1: the writer's first draft names the node in its prose; the
    // classifier refuses it and the provider's repair re-asks the same call —
    // since the patch follow-up (owner design, 2026-10-12) with the short patch
    // first, which the writer answers with only the refused member.
    const provider = await startProviderDouble([
      judge, compositionCiting("n1", "A compact answer (n1)."), JSON.stringify({ "segments.0.text": "A compact answer." }), evaluatorSatisfied()
    ]);
    const settings = runnerSettings();
    const servePolicy = settings.servePolicy!;
    const compactSettings: WalkingSkeletonSettings = {
      ...settings,
      synthesisRolePolicy: {
        ...settings.synthesisRolePolicy,
        synthesizerBound: { ...settings.synthesisRolePolicy.synthesizerBound, maxAttempts: 2 }
      },
      servePolicy: {
        ...servePolicy,
        compositionBudgets: { ...servePolicy.compositionBudgets, low: { ...servePolicy.compositionBudgets.low, bound: compactBound } }
      }
    };
    try {
      const work = await createRunnerWork("m4-compact-rung");
      const result = await runnerWithEndpoint(provider.endpoint, compactSettings).executeWorkItem(work.workItemId);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      // The writer saw refs, never a real id — in the digest or in the code label.
      const handed = writerDigestIn(provider.bodies());
      expect(handed.digest.compressionLevel).toBe(DIGEST_LADDER.compactRung);
      expect(handed.digest.byteSize).toBeLessThanOrEqual(compactBound);
      expect(handed.digest.nodes.map((entry) => entry.nodeId)).toEqual(["n1"]);
      expect(JSON.parse(handed.codeLabel)).toMatchObject({ servedNodeId: "n1" });
      expect(handed.material).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/u);

      // Served — the cited `n1` reached the sealed checks as the real node: the
      // band's basis counts it (an empty cited set would have been refused).
      const projection = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, "asker:m4-compact-rung");
      expect(SERVED_TERMINALS).toContain(projection?.terminal);
      expect(projection?.condition_marks).toContain("DIGEST-COMPRESSED");
      expect(projection?.band_ceiling).toMatchObject({ basis: { LOOKED_UP: 0, RAN: 0, REASONING: 1 } });
      // I-1: two writer attempts on the wire — the second is the repair turn,
      // naming what to fix and where (the patch: only that member) — and the
      // served prose is the model's own clean words, never an edited copy of the
      // first draft: the engine only puts the model's rewrite in its place.
      const writerAttempts = provider.bodies().map((body) => readFramedMaterial(wirePacket(body)))
        .filter((material) => material.contractId === SYNTHESIZER_LENGTH_CONTRACT_ID);
      expect(writerAttempts).toHaveLength(2);
      expect(framedField(writerAttempts[1]!, "machine_rejection_code")).toBe("COMPOSED_TEXT_NAMES_A_NODE");
      expect(framedField(writerAttempts[1]!, "machine_rejection_paths")).toBe("segments.0.text");
      expect(framedField(writerAttempts[1]!, "machine_reply_form")).toBe("PATCH");
      expect(projection?.composed_text.map((segment) => segment.text)).toContain("A compact answer.");
      expect(JSON.stringify(projection?.composed_text)).not.toContain("(n1)");
      expect(provider.calls()).toBe(4);

      expect(await disclosureRowOf(result.answerId)).toMatchObject({
        runId: work.runId,
        digestRung: DIGEST_LADDER.compactRung,
        digestPointsOmitted: 0
      });
    } finally { await provider.stop(); }

    // Review round 2 — THE PERSON'S OWN TOKENS. The same compact rung, but the
    // question itself states "n1 = 120": the writer repeating the person's
    // figure is served on its FIRST draft, although `n1` is also the digest's ref.
    const personal = await startProviderDouble([
      judge, compositionCiting("n1", "In the trial, n1 = 120 patients; a compact answer."), evaluatorSatisfied()
    ]);
    try {
      const work = await createRunnerWork("m4 compact trial arm n1 = 120 patients");
      const result = await runnerWithEndpoint(personal.endpoint, compactSettings).executeWorkItem(work.workItemId);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      expect(writerDigestIn(personal.bodies()).digest.compressionLevel).toBe(DIGEST_LADDER.compactRung);
      const writerAttempts = personal.bodies().map((body) => readFramedMaterial(wirePacket(body)))
        .filter((material) => material.contractId === SYNTHESIZER_LENGTH_CONTRACT_ID);
      expect(writerAttempts).toHaveLength(1);
      const projection = await new ServeRepository(database.pool)
        .readAnswerProjection(result.answerId, "asker:m4 compact trial arm n1 = 120 patients");
      expect(SERVED_TERMINALS).toContain(projection?.terminal);
      expect(projection?.composed_text.map((segment) => segment.text)).toContain("In the trial, n1 = 120 patients; a compact answer.");
    } finally { await personal.stop(); }
  });

  it("completes redelivery from an existing serve artifact without another provider call", async () => {
    const provider = await startProviderDouble([
      JSON.stringify({ statement: "Replayable answer.", way_of_knowing: "REASONING", locator: null,
        restatement_text: "Replayable answer.", restatement_status: "PASS", value_laden: false,
        steelman: { summary: "Replayable answer.", fidelity: 0.6 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.4, basis: "PLAUSIBLE_COUNTER" },
        evidence: { quality: 0.6, relevance: 0.6 }, context: { fit: 0.6, ambiguityFlags: [] }, fallacy: { severity: 0.4, fatalFlags: [] } }),
      JSON.stringify({ segments: [
        { segment_id: "segment:verdict", text: "Replayable answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
        { segment_id: "segment:research", text: "Verify it independently.", node_refs: [], served_number_refs: [] }
      ] }),
      evaluatorSatisfied()
    ]);
    try {
      const work = await createRunnerWork("redelivery-completion");
      const runner = runnerWithEndpoint(provider.endpoint);
      const first = await runner.executeWorkItem(work.workItemId);
      if (first.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      await database.pool.query(
        "UPDATE core.work_item SET state='READY', settled_attempt_id=NULL, settled_artifact_ref=NULL WHERE work_item_id=$1",
        [work.workItemId]
      );
      const redelivery = await runner.executeWorkItem(work.workItemId);
      expect(redelivery).toEqual({ kind: "COMPLETED", answerId: first.answerId });
      // T9: a served run makes THREE model calls now — judge, SYNTHESIZER,
      // EVALUATOR — where it used to make five (judge, composer, two
      // conformance segments, post-compose R9). The two retired organs are
      // one evaluator call, and a satisfied evaluator ends the loop in round 1.
      expect(provider.calls()).toBe(3);
    } finally { await provider.stop(); }
  });

  /**
   * T9: the artifact this fixture redelivers from is no longer a pre-compose
   * GATE block — that gate is retired. The scripted double answers the judge and
   * nothing else, so the SYNTHESIZER's transport dies, which is one of the four
   * enumerated crash classes (TRANSPORT_DEATH) and lands components-only + DEFECT.
   * The fixture's SUBJECT is unchanged and is what the counts pin: redelivery
   * reuses the sealed artifact and makes NO further provider call.
   */
  it("completes redelivery from a components-only artifact without another provider call", async () => {
    const provider = await startProviderDouble([JSON.stringify({
      statement: "Durably blocked answer.", way_of_knowing: "REASONING", locator: null,
      restatement_text: "Different meaning.", restatement_status: "FAIL", value_laden: false,
      steelman: { summary: "Durably blocked answer.", fidelity: 0.4 }, critic: { summary: "Plausible counter.", counterargumentStrength: 0.6, basis: "PLAUSIBLE_COUNTER" },
      evidence: { quality: 0.4, relevance: 0.4 }, context: { fit: 0.4, ambiguityFlags: [] }, fallacy: { severity: 0.6, fatalFlags: [] }
    })]);
    try {
      const work = await createRunnerWork("blocked-redelivery-completion");
      const runner = runnerWithEndpoint(provider.endpoint);
      const first = await runner.executeWorkItem(work.workItemId);
      if (first.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      // judge + the synthesizer call whose transport died.
      const callsAfterFirstRun = provider.calls();
      expect(callsAfterFirstRun).toBe(2);
      const sealed = await new ServeRepository(database.pool)
        .readAnswerProjection(first.answerId, "asker:blocked-redelivery-completion");
      expect(sealed).toMatchObject({
        terminal: "COMPONENTS_ONLY",
        verdict_unavailable: { reason_ref: "serve-gate:COMPONENTS_ONLY_DEFECT" }
      });
      await database.pool.query(
        "UPDATE core.work_item SET state='READY', settled_attempt_id=NULL, settled_artifact_ref=NULL WHERE work_item_id=$1",
        [work.workItemId]
      );
      const redelivery = await runner.executeWorkItem(work.workItemId);
      expect(redelivery).toEqual({ kind: "COMPLETED", answerId: first.answerId });
      // THE SUBJECT: redelivery added nothing.
      expect(provider.calls()).toBe(callsAfterFirstRun);
    } finally { await provider.stop(); }
  });

  it("fails an exhausted attempt without reaching the provider", async () => {
    const provider = await startProviderDouble([]);
    try {
      const work = await createRunnerWork("exhausted-attempt");
      const now = new Date();
      await new LedgerRepository(database.pool).append({
        runId: work.runId, attemptId: randomUUID(), actionKind: "MODEL_CALL", callSiteKey: "JUDGE",
        subjectItemId: work.workItemId, stanceAtAction: "UNASSIGNED", outcome: "FAILED",
        actorRef: "provider:test-layer", inputHash: "input:test-layer", contractHash: runnerSettings().judgeContractHash,
        startedAt: now, finishedAt: now
      });
      const result = await runnerWithEndpoint(provider.endpoint).executeWorkItem(work.workItemId);
      expect(result.kind).toBe("TERMINAL_FAILED");
      expect(provider.calls()).toBe(0);
      const state = await database.pool.query<{ state: string; terminal_reason: string }>(
        "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [work.workItemId]
      );
      expect(state.rows[0]).toEqual({ state: "FAILED", terminal_reason: "CALL_BUDGET_EXHAUSTED" });
    } finally { await provider.stop(); }
  });
});

describe("a review refused for its content (production runner, plain gateways)", () => {
  it("guard: ends a refused review as NODE_REVIEW_UNAVAILABLE when the next reviewer's call has no allowance of its own, never CALL_BUDGET_EXHAUSTED", async () => {
    // Three makers on plain gateways (no per-maker count): every reviewer of a point shares that point's one call-site
    // allowance of one attempt. Maker B's first review reply is refused for its content and spends it, so the next
    // reviewer's call would be refused before it is sent: the point cannot be offered to another reviewer. A guard: the
    // review ends here the same way with or without the hand-off to another reviewer, which must never turn this ending
    // into CALL_BUDGET_EXHAUSTED.
    const makerA = await startProviderDouble([
      ...Array.from({ length: 5 }, (_, index) => judgementDouble(`Shared allowance A position ${index + 1}`)),
      ...Array.from({ length: 15 }, (_, index) => reviewDouble("agree", `Shared allowance A review ${index + 1}`))
    ]);
    const makerB = await startProviderDouble([
      ...Array.from({ length: 5 }, (_, index) => judgementDouble(`Shared allowance B position ${index + 1}`)),
      JSON.stringify({ outcome: "agree" }),
      ...Array.from({ length: 14 }, (_, index) => reviewDouble("dispute", `Shared allowance B review ${index + 2}`))
    ]);
    const makerC = await startProviderDouble([
      ...Array.from({ length: 5 }, (_, index) => judgementDouble(`Shared allowance C position ${index + 1}`)),
      ...Array.from({ length: 15 }, (_, index) => reviewDouble("cannot-assess", `Shared allowance C review ${index + 1}`))
    ]);
    try {
      const runId = await createRun("review-refused-shared-allowance", 60, 3, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: "runner-test:review-refused-shared-allowance"
      });
      const gateway = (endpoint: string, model: string, maker: string) => createPostgresProviderGateway(runnerPool, { endpoint, model, maker });
      const runner = new WalkingSkeletonRunner(runnerPool, gateway(makerA.endpoint, "test-layer/shared-a", "shared-allowance-maker-a"), {
        ...runnerSettings(),
        providerRef: "provider:test-layer",
        maker: "shared-allowance-maker-a",
        critique: {
          provider: gateway(makerB.endpoint, "test-layer/shared-b", "shared-allowance-maker-b"),
          providerRef: "provider:test-layer:secondary",
          maker: "shared-allowance-maker-b"
        },
        additionalMakers: [{
          provider: gateway(makerC.endpoint, "test-layer/shared-c", "shared-allowance-maker-c"),
          providerRef: "provider:test-layer:third",
          maker: "shared-allowance-maker-c"
        }],
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      const failure = await runner.executeWorkItem(workItemId).then(() => null, (error: unknown) => error);
      expect(failure).toMatchObject({ code: "NODE_REVIEW_UNAVAILABLE" });
      const nodeId = /^No valid cross-maker review was recorded for node (\S+)$/u.exec((failure as Error).message)?.[1];
      expect(nodeId).toBeDefined();
      // The point's one review call is B's refused one: no other reviewer's call was sent, and no review was recorded.
      const calls = await database.pool.query<{ actor_ref: string; outcome: string }>(
        `SELECT actor_ref, outcome FROM ledger.ledger_entry
          WHERE run_id=$1 AND action_kind='MODEL_CALL' AND call_site_key LIKE $2 ORDER BY sequence`,
        [runId, `JUDGE:review:${nodeId!}%`]
      );
      expect(calls.rows).toEqual([{ actor_ref: "provider:test-layer:secondary", outcome: "FAILED" }]);
      const reviews = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM ledger.node_review WHERE run_id=$1 AND node_id=$2::uuid", [runId, nodeId]);
      expect(reviews.rows[0]?.count).toBe("0");
    } finally {
      await makerC.stop();
      await makerB.stop();
      await makerA.stop();
    }
  });
});

/**
 * ENGINE MONEY RULE (spec §14.4.1), TASK M2 — A STOP WHILE ARGUING NEVER SKIPS
 * THE ANSWER, through the PRODUCTION runner on the embedded Postgres.
 *
 * The owner's rule: "No debate ends without a final verdict unless there is a
 * technical problem; money is never the reason." Before M2 every case below
 * ended without an answer: a stop while the debate was argued forced the
 * components-only envelope terminal at the serve gate (the answer-writer was
 * never called), an attempt-ceiling stop FAILED the run, and a stop on the first
 * root's panel escaped the work item and FAILED it too. Now the stop ends the
 * ARGUING only: the run goes on to write its answer with the tree as it stands,
 * and the stop stays on the answer's record.
 *
 * Doubles only at the provider boundary. A money or usage stop is raised the way
 * a hosted deployment raises one — by the per-call money seam the gateway builds
 * for the call's phase (`buildCostEnvelopeSeam`) — and the attempt stop by the
 * run's own pinned receipt, through the real `BudgetRepository` hook. The seam
 * refuses ONE chosen BODY call of one maker's gateway and allows every other,
 * the SERVE calls included, and it records the phase of every call it was built
 * for, so each case can show that the answer was written through the SERVE
 * ceiling and that nothing more was argued after the stop.
 *
 * The call order these ordinals rely on (M = 2, depth 1): the primary authors
 * root 0 (primary BODY 1); the secondary assesses it on the root panel
 * (secondary BODY 1; the primary's own panel voice is the FX-HR-H6 bulkhead and
 * makes no call); the secondary authors root 1 (secondary BODY 2); the primary
 * assesses root 1 (primary BODY 2); the roots are reviewed across makers
 * (secondary BODY 3, primary BODY 3); expansion follows.
 */
function stopOnBodyCall(input: Readonly<{
  /** Which BODY call of this gateway is refused (1-based); 0 refuses none. */
  ordinal: number;
  code: "RUN_COST_ENVELOPE_MONEY_REACHED" | "PROVIDER_USAGE_UNREPORTED";
}>): Readonly<{
  build: (runId: string, phase: CostEnvelopePhase) => ProviderCostEnvelopeSeam;
  phases(): readonly CostEnvelopePhase[];
}> {
  let bodyCalls = 0;
  const phases: CostEnvelopePhase[] = [];
  return Object.freeze({
    phases: () => Object.freeze([...phases]),
    build: (_runId: string, phase: CostEnvelopePhase): ProviderCostEnvelopeSeam => {
      phases.push(phase);
      if (phase === "BODY") bodyCalls += 1;
      const refused = phase === "BODY" && bodyCalls === input.ordinal;
      return {
        // A money refusal is raised BEFORE sending: the call is never made.
        assertCallAllowed: () => {
          if (refused && input.code === "RUN_COST_ENVELOPE_MONEY_REACHED") {
            throw new TypedDomainError(input.code, "test-layer: the run's ceiling for arguing is reached");
          }
        },
        recordCall: () => undefined,
        // A usage refusal is raised AFTER the vendor answered without usage.
        assertUsageReported: () => {
          if (refused && input.code === "PROVIDER_USAGE_UNREPORTED") {
            throw new TypedDomainError(input.code, "test-layer: the vendor answered without usage");
          }
        }
      };
    }
  });
}

const SERVED_TERMINALS: readonly string[] = Object.freeze(["SERVED", "DOWNGRADED"]);

async function reviewCount(runId: string): Promise<number> {
  const reviews = await database.pool.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM ledger.node_review WHERE run_id=$1",
    [runId]
  );
  return Number(reviews.rows[0]?.count);
}

describe("Engine money rule M2 — a stop while arguing never skips the answer (production runner)", () => {
  it("serves root 0 after a money stop on root 1, saying it rests on one lineage and was cut short", async () => {
    const primarySeam = stopOnBodyCall({ ordinal: 0, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const secondarySeam = stopOnBodyCall({ ordinal: 2, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: "m2-root-1-money",
      primary: [judgementDouble("Primary M2 money position"), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble("Secondary M2 money position")],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: secondarySeam.build
    });

    // The run is ANSWERED — before M2 it ended components-only, answer unwritten.
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    expect(scenario.answer?.composed_text.length).toBeGreaterThan(0);
    // Root 1 was refused before it was sent, and nothing more was argued: the
    // only other calls are the answer-writer's, on the SERVE ceiling.
    expect(scenario.snapshot.nodes).toHaveLength(1);
    expect(secondarySeam.phases()).toEqual(["BODY", "BODY"]);
    expect(scenario.secondaryCalls).toBe(1);
    expect(primarySeam.phases()).toEqual(["BODY", "SERVE", "SERVE"]);
    expect(await reviewCount(scenario.runId)).toBe(0);
    // The stop stays on the record: one lineage, and the envelope record naming
    // the money ceiling, which the honesty drawer shows as "Run envelope exhausted".
    expect(scenario.answer?.condition_marks).toEqual(expect.arrayContaining(["SINGLE-LINEAGE", "ENVELOPE_EXHAUSTED"]));
    expect(scenario.answer?.condition_marks).not.toContain("UNSERVED-MAKER-POSITION");
    const reasonsOf = (mark: string) => (scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === mark).map((record) => record.reason);
    expect(reasonsOf("SINGLE-LINEAGE")).toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    expect(reasonsOf("ENVELOPE_EXHAUSTED")).toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
  });

  it("serves root 0 after a usage stop on root 1, under the vendor's own reason", async () => {
    const primarySeam = stopOnBodyCall({ ordinal: 0, code: "PROVIDER_USAGE_UNREPORTED" });
    const secondarySeam = stopOnBodyCall({ ordinal: 2, code: "PROVIDER_USAGE_UNREPORTED" });
    const scenario = await executeResil01Scenario({
      label: "m2-root-1-usage",
      primary: [judgementDouble("Primary M2 usage position"), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble("Secondary M2 usage position")],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: secondarySeam.build
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    // A usage stop is raised AFTER the vendor answered, so root 1's call WAS
    // made — and its node is still not minted: the arguing stopped there.
    expect(scenario.secondaryCalls).toBe(2);
    expect(scenario.snapshot.nodes).toHaveLength(1);
    expect(primarySeam.phases()).toEqual(["BODY", "SERVE", "SERVE"]);
    const reasonsOf = (mark: string) => (scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === mark).map((record) => record.reason);
    // Never the money reason: an operator told "raise the ceiling" would lift
    // the wrong thing (rulings R2, R-C).
    expect(reasonsOf("SINGLE-LINEAGE")).toEqual(["PROVIDER_USAGE_UNREPORTED"]);
    expect(reasonsOf("ENVELOPE_EXHAUSTED")).toEqual(["PROVIDER_USAGE_UNREPORTED"]);
  });

  it("serves an answer after the attempt ceiling stops a review, where it used to FAIL the run", async () => {
    // A receipt that holds the answer's reserve (Task M1): the serve leg's six
    // sites at one attempt each. The arguing may spend ten less six = four:
    // root 0, its panel, root 1, its panel. The FIRST review is the fifth.
    const scenario = await executeResil01Scenario({
      label: "m2-review-attempts",
      primary: [
        judgementDouble("Primary M2 attempts position"),
        reviewDouble("agree", "never reached"),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [judgementDouble("Secondary M2 attempts position"), reviewDouble("dispute", "never reached")],
      envelopeBasis: { ...fixtureReceipt(10, 2, 1), serve_reserve_attempts: 6 }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    // Measured on the ledger: four calls argued, no review landed, and the
    // answer was written with the reserve the arguing could not touch.
    const calls = await database.pool.query<{ serve: string; total: string }>(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE call_site_key LIKE 'COMPOSER:%'
                            OR call_site_key LIKE 'POST_COMPOSE_R9:%')::text AS serve
         FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'`,
      [scenario.runId]
    );
    expect(Number(calls.rows[0]!.total) - Number(calls.rows[0]!.serve)).toBe(4);
    expect(Number(calls.rows[0]!.serve)).toBeGreaterThan(0);
    expect(await reviewCount(scenario.runId)).toBe(0);
    // Both roots exist, so the answer names the one it did not serve, and the
    // envelope record names the ATTEMPT ceiling, not money.
    expect(scenario.snapshot.nodes).toHaveLength(2);
    expect(scenario.answer?.condition_marks).toEqual(expect.arrayContaining(["UNSERVED-MAKER-POSITION", "ENVELOPE_EXHAUSTED"]));
    expect((scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "ENVELOPE_EXHAUSTED").map((record) => record.reason))
      .toEqual(["RUN_COST_ENVELOPE_EXHAUSTED"]);
  });

  it("serves an answer after a money stop during expansion, keeping the reviews that landed", async () => {
    // The primary's fourth BODY call is its first in the expansion phase: both
    // roots are authored, panelled and reviewed before it.
    const primarySeam = stopOnBodyCall({ ordinal: 4, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: "m2-expansion-money",
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary M2 expansion position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary M2 expansion review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary M2 expansion position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Secondary M2 expansion review ${index + 1}`))
      ],
      primaryCostEnvelope: primarySeam.build
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    expect(await reviewCount(scenario.runId)).toBe(2);
    expect(primarySeam.phases().filter((phase) => phase === "BODY")).toHaveLength(4);
    expect(primarySeam.phases().slice(-2)).toEqual(["SERVE", "SERVE"]);
    expect(scenario.answer?.condition_marks).toEqual(expect.arrayContaining(["UNSERVED-MAKER-POSITION", "ENVELOPE_EXHAUSTED"]));
    expect((scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "ENVELOPE_EXHAUSTED").map((record) => record.reason))
      .toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
  });

  it("serves root 0 on its author's judgement when the first root's panel is refused, instead of failing the run", async () => {
    const primarySeam = stopOnBodyCall({ ordinal: 0, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const secondarySeam = stopOnBodyCall({ ordinal: 1, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: "m2-root-panel-money",
      primary: [judgementDouble("Primary M2 panel position"), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble("Secondary M2 panel position")],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: secondarySeam.build
    });

    // Before M2 the refusal escaped the work item: FAILED, nothing served.
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    // The panel call was refused before it was sent, and the run went straight
    // to its answer: no secondary root, no review, only the SERVE calls after.
    expect(scenario.secondaryCalls).toBe(0);
    expect(secondarySeam.phases()).toEqual(["BODY"]);
    expect(primarySeam.phases()).toEqual(["BODY", "SERVE", "SERVE"]);
    expect(scenario.snapshot.nodes).toHaveLength(1);
    expect(await reviewCount(scenario.runId)).toBe(0);
    // Root 0 carries the existing single-voice disclosure, whose reason is the
    // stop, and the answer says it rests on one lineage and was cut short.
    const rootNodeId = scenario.snapshot.nodes[0]!.nodeId;
    expect(scenario.answer?.condition_marks).toEqual(expect.arrayContaining([
      "PANEL-DEGRADED-SINGLE-VOICE", "SINGLE-LINEAGE", "ENVELOPE_EXHAUSTED"
    ]));
    const singleVoice = (scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "PANEL-DEGRADED-SINGLE-VOICE");
    expect(singleVoice).toHaveLength(1);
    expect(singleVoice[0]).toMatchObject({ subject_ref: rootNodeId, reason: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    expect((scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "ENVELOPE_EXHAUSTED").map((record) => record.reason))
      .toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    // No voice was heard before the stop, so — unlike the M = 3 case where one
    // was — the single-voice disclosure steps the served band down one place.
    const bandSettings = runnerSettings();
    expect(scenario.answer?.confidence_band)
      .toBe(bandSettings.panelPolicy!.oneStepDown[bandSettings.servePolicy!.candidateConfidenceBand]);
    // The node's receipt is the author-only selection: its own judgement, one
    // voice, and the stop that cut the panel short.
    const receipt = await database.pool.query<{
      selected: string; raw: string; voices: string; stop: string | null;
    }>(
      `SELECT selected_judgement_ref::text AS selected, raw_artifact_ref::text AS raw,
              disagreement #>> '{panel,voiceCount}' AS voices,
              disagreement #>> '{panel,spendStop}' AS stop
         FROM ledger.reduced_judgement WHERE run_id=$1 AND node_id=$2`,
      [scenario.runId, rootNodeId]
    );
    expect(receipt.rows).toHaveLength(1);
    expect(receipt.rows[0]!.selected).toBe(receipt.rows[0]!.raw);
    expect(receipt.rows[0]!.voices).toBe("1");
    expect(receipt.rows[0]!.stop).toBe("RUN_COST_ENVELOPE_MONEY_REACHED");
  });

  /**
   * M2 review polish, round 2 — THE VOICES ALREADY HEARD ARE KEPT. At M = 3 the
   * first root's panel asks two members in turn. Here the second member's model
   * answers and the third's call is refused for money before it is sent. That
   * paid-for voice used to be thrown away with the panel (single voice, one
   * band step down). It is now kept: the node is selected over the author and
   * that voice, and the panel is disclosed PANEL-PARTIAL, exactly as when a
   * member fails, with no single-voice step-down. The voice is made DECISIVE —
   * it scores above the author — so "kept" cannot mean merely "recorded".
   */
  it("keeps a panel voice heard before a stop on the first root's panel, as PANEL-PARTIAL (M=3)", async () => {
    const authorFidelity = 0.72;
    const heardFidelity = 0.9;
    const makerA = await startProviderDouble([
      judgementDouble("Maker A M2 partial position", authorFidelity), resil01Composition, evaluatorSatisfied()
    ]);
    const makerB = await startProviderDouble(
      [judgementDouble("Maker B M2 partial position")], panelAssessmentDouble(heardFidelity)
    );
    const makerC = await startProviderDouble([judgementDouble("Maker C M2 partial position")]);
    const seamA = stopOnBodyCall({ ordinal: 0, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const seamB = stopOnBodyCall({ ordinal: 0, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const seamC = stopOnBodyCall({ ordinal: 1, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    try {
      const question = `m2-root-panel-partial-${digitsOnlyId()}`;
      const runId = await createRun(question, 90, 3, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
      });
      const settings = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: makerA.endpoint, model: "test-layer/maker-a", maker: "maker-a",
        buildCostEnvelopeSeam: seamA.build
      }), {
        ...settings,
        providerRef: "provider:test-layer",
        maker: "maker-a",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerB.endpoint, model: "test-layer/maker-b", maker: "maker-b",
            buildCostEnvelopeSeam: seamB.build
          }),
          providerRef: "provider:test-layer:secondary",
          maker: "maker-b"
        },
        additionalMakers: [{
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerC.endpoint, model: "test-layer/maker-c", maker: "maker-c",
            buildCostEnvelopeSeam: seamC.build
          }),
          providerRef: "provider:test-layer:third",
          maker: "maker-c"
        }],
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const answer = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, `asker:${question}`);

      // Served, and nothing more was argued after the stop.
      expect(SERVED_TERMINALS).toContain(answer?.terminal);
      expect(answer?.verdict_state).not.toBeNull();
      expect(makerB.calls()).toBe(1);
      expect(seamB.phases()).toEqual(["BODY"]);
      expect(makerC.calls()).toBe(0);
      expect(seamC.phases()).toEqual(["BODY"]);
      expect(seamA.phases()).toEqual(["BODY", "SERVE", "SERVE"]);
      const snapshot = await new GraphRepository(database.pool).materialiseSnapshot(runId);
      expect(snapshot.nodes).toHaveLength(1);
      const rootNodeId = snapshot.nodes[0]!.nodeId;

      // PANEL-PARTIAL, naming the stop; never the single-voice disclosure, and
      // so no single-voice step-down of the served band.
      expect(answer?.condition_marks).toEqual(expect.arrayContaining(["PANEL-PARTIAL", "SINGLE-LINEAGE", "ENVELOPE_EXHAUSTED"]));
      expect(answer?.condition_marks).not.toContain("PANEL-DEGRADED-SINGLE-VOICE");
      const partial = (answer?.condition_mark_records ?? []).filter((record) => record.mark === "PANEL-PARTIAL");
      expect(partial).toHaveLength(1);
      expect(partial[0]).toMatchObject({ subject_ref: rootNodeId, reason: "RUN_COST_ENVELOPE_MONEY_REACHED" });
      expect(answer?.confidence_band).toBe(settings.servePolicy!.candidateConfidenceBand);

      // The heard voice is IN the selection. On the new grading a point's score is the median of the OTHER makers'
      // grades, so the one heard voice is the score and the selected judgement (the author's grade counts only when no
      // other maker graded it), and the spread between the two grades was measured.
      const receipt = await database.pool.query<{
        tau: string; selected: string; author: string; dispersion: number | null;
        voices: string; nonAuthor: string; stop: string | null; notes: string;
      }>(
        `SELECT tau::text AS tau, selected_judgement_ref::text AS selected, raw_artifact_ref::text AS author,
                dispersion, disagreement #>> '{panel,voiceCount}' AS voices,
                disagreement #>> '{panel,nonAuthorVoiceCount}' AS "nonAuthor",
                disagreement #>> '{panel,spendStop}' AS stop,
                disagreement #>> '{panel,notes}' AS notes
           FROM ledger.reduced_judgement WHERE run_id=$1 AND node_id=$2`,
        [runId, rootNodeId]
      );
      expect(receipt.rows).toHaveLength(1);
      const row = receipt.rows[0]!;
      expect(row.voices).toBe("2");
      expect(row.nonAuthor).toBe("1");
      expect(row.stop).toBe("RUN_COST_ENVELOPE_MONEY_REACHED");
      expect(row.selected).not.toBe(row.author);
      const heardGrade = honestGradeOf(panelAssessmentDouble(heardFidelity));
      const authorGrade = honestGradeOf(judgementDouble("Maker A M2 partial position", authorFidelity));
      expect(heardGrade).toBeGreaterThan(authorGrade);
      expect(Number(row.tau)).toBeCloseTo(heardGrade, 10);
      expect(row.dispersion).toBeCloseTo(heardGrade - authorGrade, 10);
      // The notes gathered before the stop are kept too: the author's own seat.
      expect(JSON.parse(row.notes)).toEqual([expect.objectContaining({ kind: "PRODUCER_GRADING_FORBIDDEN" })]);
    } finally {
      await makerC.stop();
      await makerB.stop();
      await makerA.stop();
    }
  });

  it("fails typed, as a ceiling below one call, when the author's own first call is refused", async () => {
    const primarySeam = stopOnBodyCall({ ordinal: 1, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: "m2-first-call-money",
      primary: [judgementDouble("Primary M2 never-authored position")],
      secondary: [judgementDouble("Secondary M2 never-authored position")],
      primaryCostEnvelope: primarySeam.build
    });

    // Nothing exists to answer from: the one stop that still ends without an
    // answer, and it says so under its own code rather than as a money stop.
    expect(scenario.result).toBeNull();
    expect(scenario.error).toBeInstanceOf(TypedDomainError);
    expect((scenario.error as TypedDomainError).code).toBe("RUN_CEILING_BELOW_FIRST_CALL");
    expect(runnerTerminalFailureReason(scenario.error)).toBe("RUNNER_EXECUTION_FAILED:RUN_CEILING_BELOW_FIRST_CALL");
    // M2 review polish: the refusal's own evidence survives the runner, verbatim
    // and as the cause, so a ceiling set too low can be told from a re-claim.
    expect((scenario.error as Error).message).toContain("test-layer: the run's ceiling for arguing is reached");
    expect((scenario.error as Error).cause).toMatchObject({ code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    expect(scenario.primaryCalls).toBe(0);
    expect(scenario.secondaryCalls).toBe(0);
    expect(scenario.snapshot.nodes).toHaveLength(0);
    const answers = await database.pool.query("SELECT 1 FROM serve.answer WHERE run_id=$1", [scenario.runId]);
    expect(answers.rowCount).toBe(0);
  });
});

/**
 * ENGINE MONEY RULE (spec §14.4.2 and §14.4.5), TASK M3 — A CHEAPER MAKER WHEN
 * THE PLANNED ONE CANNOT BE PAID, DRAFTS KEPT, AND THE OWNER-SIDE RECORD,
 * through the PRODUCTION runner on the embedded Postgres.
 *
 * Before M3 an answer-writing call refused for money took the components-only
 * envelope terminal at once, and a round-2 failure threw away the round the
 * checker had already read. Now the SAME call site and the SAME framed prompt
 * are offered to the run's other claim-eligible makers (cheapest first by the
 * runner's price map; the seam decides what fits), a later failure keeps the
 * last complete round, and every answer gets one content-free disclosure row.
 *
 * Doubles only at the provider boundary. Money is refused the way a hosted
 * deployment refuses it — by the per-call seam each maker's gateway builds for
 * the call's phase — so a refused try is made BEFORE sending and leaves no
 * ledger row, exactly as in production.
 */
function moneySeam(input: Readonly<{
  /** Which BODY call of this gateway is refused (1-based). */
  refuseBody?: number;
  /** Which SERVE calls of this gateway are refused (1-based), or all of them. */
  refuseServe?: "ALL" | readonly number[];
}> = {}): Readonly<{
  build: (runId: string, phase: CostEnvelopePhase) => ProviderCostEnvelopeSeam;
  phases(): readonly CostEnvelopePhase[];
}> {
  let bodyCalls = 0;
  let serveCalls = 0;
  const phases: CostEnvelopePhase[] = [];
  return Object.freeze({
    phases: () => Object.freeze([...phases]),
    build: (_runId: string, phase: CostEnvelopePhase): ProviderCostEnvelopeSeam => {
      phases.push(phase);
      const ordinal = phase === "BODY" ? (bodyCalls += 1) : (serveCalls += 1);
      const refused = phase === "BODY"
        ? ordinal === input.refuseBody
        : input.refuseServe === "ALL" || (input.refuseServe ?? []).includes(ordinal);
      return {
        assertCallAllowed: () => {
          if (refused) {
            throw new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", `test-layer: ${phase} call ${String(ordinal)} does not fit`);
          }
        },
        recordCall: () => undefined,
        assertUsageReported: () => undefined
      };
    }
  });
}

const evaluatorObjecting = (objection: string): string => JSON.stringify({
  satisfied: false,
  objection,
  criteria: {
    fairness_to_losers: false,
    statement_label_agreement: true,
    no_overstatement: true,
    restatement: true,
    citation_tracing: true
  }
});

const m3RoundTwoComposition = JSON.stringify({ segments: [
  { segment_id: "segment:verdict", text: "A round-two rewrite nobody checked.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
  { segment_id: "segment:research", text: "Check a second independent source.", node_refs: [], served_number_refs: [] }
] });

/** Task M4 review fix I-1: a writer draft with the given prose and citations. */
const m4Composition = (text: string, nodeRefs: readonly string[] = ["primary"]): string => JSON.stringify({ segments: [
  { segment_id: "segment:verdict", text, node_refs: nodeRefs, served_number_refs: ["number:final-strength"] },
  { segment_id: "segment:research", text: "Check an independent source.", node_refs: [], served_number_refs: [] }
] });

/** The writer's attempt bound raised so its repair can re-ask (the fixture's sealed bound allows one attempt). */
function m4WriterAttempts(maxAttempts: number): Partial<WalkingSkeletonSettings> {
  const policy = runnerSettings().synthesisRolePolicy;
  return { synthesisRolePolicy: { ...policy, synthesizerBound: { ...policy.synthesizerBound, maxAttempts } } };
}

/** A full two-maker debate at depth 1, every review agreeing (T6's C-5 shape). */
function fullDebate(label: string): Readonly<{ judgements: readonly string[]; reviews: readonly string[] }> {
  return Object.freeze({
    judgements: Array.from({ length: 4 }, (_, index) => judgementDouble(`${label} position ${index + 1}`)),
    reviews: Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `${label} review ${index + 1}`))
  });
}

const PRIMARY_REF = "provider:test-layer";
const SECONDARY_REF = "provider:test-layer:secondary";
const THIRD_REF = "provider:test-layer:third";

/** Which maker's recorded artifact each persisted round's draft and verdict resolve to. */
async function servedRoundMakers(answerId: string): Promise<readonly Readonly<{
  round: number; writer: string; checker: string; candidate_call_site_key: string; evaluator_call_site_key: string;
}>[]> {
  const rows = await database.pool.query<{
    round: number; writer: string; checker: string; candidate_call_site_key: string; evaluator_call_site_key: string;
  }>(
    `SELECT synthesis.round, writer.provider_ref AS writer, checker.provider_ref AS checker,
            synthesis.candidate_call_site_key, synthesis.evaluator_call_site_key
       FROM serve.synthesis_round AS synthesis
       JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = synthesis.candidate_artifact_ref
       JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = synthesis.evaluator_artifact_ref
      WHERE synthesis.answer_id = $1
      ORDER BY synthesis.round`,
    [answerId]
  );
  return rows.rows;
}

/** Every answer-writing MODEL_CALL the ledger holds for the run, and who made it. */
async function serveLedger(runId: string): Promise<readonly Readonly<{ call_site_key: string; actor_ref: string; outcome: string }>[]> {
  const rows = await database.pool.query<{ call_site_key: string; actor_ref: string; outcome: string }>(
    `SELECT call_site_key, actor_ref, outcome FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL'
        AND (call_site_key LIKE 'COMPOSER:%' OR call_site_key LIKE 'POST_COMPOSE_R9:%')
      ORDER BY sequence`,
    [runId]
  );
  return rows.rows;
}

/**
 * How the Owner's AI problems read (migration 0234, `ledger.read_ai_problems`) says each failed answer send of the run ended:
 * [site, AI, ended], oldest first. A send is failed when its row is FAILED, TIMED_OUT or REFUSED.
 */
async function answerProblemEndings(runId: string): Promise<readonly (readonly [string, string, string])[]> {
  const read = await database.pool.query<{ result: { latest: readonly { run_id: string | null; site: string; model: string; ended: string }[] } }>(
    "SELECT ledger.read_ai_problems(1) AS result"
  );
  return read.rows[0]!.result.latest
    .filter((send) => send.run_id === runId && /^(?:COMPOSER|POST_COMPOSE_R9):/u.test(send.site))
    .map((send) => [send.site, send.model, send.ended] as const)
    .reverse();
}

/**
 * The answer's disclosure row, through the repository's own read (the operator
 * report's: the latest version that has a row, no ownership). Every runner case
 * here writes one answer version, so that is version 1's row.
 */
async function disclosureRowOf(answerId: string): Promise<StoredServeDisclosure | null> {
  return (await new ServeDisclosureRepository(database.pool).readLatestForOperator(answerId))?.row ?? null;
}

function answerIdOf(scenario: Readonly<{ result: Awaited<ReturnType<WalkingSkeletonRunner["executeWorkItem"]>> | null }>): string {
  if (scenario.result?.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
  return scenario.result.answerId;
}

/**
 * Task M4: every M3 debate below is small, and in each the writer was called
 * (paid or refused), so the row records the digest it was handed — whole, at
 * rung 0, nothing left out. A SERVED answer carries its own label, so it has no
 * floor (Task M5); the components-only cases assert theirs with `expectFloor`.
 */
const WHOLE_DIGEST_NO_FLOOR = Object.freeze({
  digestRung: 0,
  digestPointsOmitted: 0,
  floorVerdictState: null,
  floorLeadingNodeId: null,
  floorReason: null
});

describe("Engine money rule M3 — a cheaper maker when the planned one cannot be paid, drafts kept, disclosed (production runner)", () => {
  it("substitutes the healthy maker for MONEY at the same call site with the same framed prompt, persists it through the sealed chain, and discloses it", async () => {
    const primaryDebate = fullDebate("Primary M3 fallback");
    const secondaryDebate = fullDebate("Secondary M3 fallback");
    // The planned maker's writer call cannot be paid (its first SERVE call); its checker call can, and it checks the healthy
    // maker's draft (a draft is never checked by its own writer's maker).
    const primarySeam = moneySeam({ refuseServe: [1] });
    const secondarySeam = moneySeam();
    const seen: { maker: "primary" | "secondary"; request: ProviderCallRequest }[] = [];
    const scenario = await executeResil01Scenario({
      label: "m3-money-fallback",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews, evaluatorSatisfied()],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, resil01Composition],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: secondarySeam.build,
      observe: (maker, request) => {
        if (request.lane === "served" && (request.role === "SYNTHESIZER" || request.role === "EVALUATOR")) {
          seen.push({ maker, request });
        }
      }
    });

    // Answered — before M3 this ended components-only, the answer unwritten.
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    expect(scenario.answer?.composed_text.map((segment) => segment.text)).toContain("The judged position survives.");
    // The fallback FIT, so nothing was stopped: no envelope record.
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");

    // The planned maker was asked first for the writer and refused for money;
    // the healthy maker then answered the SAME request. The planned checker checked.
    expect(primarySeam.phases().filter((phase) => phase === "SERVE")).toHaveLength(2);
    expect(secondarySeam.phases().filter((phase) => phase === "SERVE")).toHaveLength(1);
    expect(seen.map((entry) => `${entry.maker}:${entry.request.role}`)).toEqual([
      "primary:SYNTHESIZER", "secondary:SYNTHESIZER", "primary:EVALUATOR"
    ]);
    const [planned, fallback] = [seen[0]!, seen[1]!];
    expect(planned.request.providerRef).toBe(PRIMARY_REF);
    expect(fallback.request.providerRef).toBe(SECONDARY_REF);
    expect(fallback.request.callSiteKey).toBe(planned.request.callSiteKey);
    expect(fallback.request.contractHash).toBe(planned.request.contractHash);
    expect(fallback.request.bound).toEqual(planned.request.bound);
    // The framed request BYTES are the planned call's, unchanged.
    expect(JSON.stringify(fallback.request.packet)).toBe(JSON.stringify(planned.request.packet));
    expect(seen[0]!.request.callSiteKey).toBe("COMPOSER:SYNTHESIZER:INITIAL:1");
    expect(seen[2]!.request.callSiteKey).toBe("POST_COMPOSE_R9:EVALUATOR:1");

    // The refused try left nothing in the ledger; the fallback's call is
    // there under the SAME call-site key, and the sealed persist took it.
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: SECONDARY_REF, outcome: "OK" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: PRIMARY_REF, outcome: "OK" }
    ]);
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: SECONDARY_REF, checker: PRIMARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }]);

    // Disclosed on the owner-side row — never in the verdict text.
    expect(await disclosureRowOf(answerId)).toMatchObject({
      answerId,
      answerVersion: 1,
      runId: scenario.runId,
      writerPlannedRef: PRIMARY_REF,
      checkerPlannedRef: PRIMARY_REF,
      writerServedRef: SECONDARY_REF,
      checkerServedRef: PRIMARY_REF,
      writerFallback: true,
      checkerFallback: false,
      fallbackReason: "MONEY",
      checkerSameAsWriter: false,
      bodyStop: null,
      pointsWithoutReview: null,
      // The fallback FIT: the loop was never cut short.
      serveStop: null,
      ...WHOLE_DIGEST_NO_FLOOR
    });
  });

  /*
   * The marked last resort on the shape the backups cannot reach: two makers, the planned writer (the primary) cannot be paid, so
   * the checker's maker (the secondary) writes the draft for money. No AI of another company could check it: the primary is the
   * writer the round asked first, which a checker backup never is. So the secondary checks its own draft, as before the backups
   * existed, one call, and the owner's row says the checker was the writer.
   */
  it("two makers, the writer's call moved to the checker's maker for money: that maker checks its own draft, once, and the row says so", async () => {
    const primaryDebate = fullDebate("Primary M3 last resort");
    const secondaryDebate = fullDebate("Secondary M3 last resort");
    const seen: string[] = [];
    const scenario = await executeResil01Scenario({
      label: "m3-money-last-resort",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, resil01Composition, evaluatorSatisfied()],
      // The writer's first serve call cannot be paid; the primary is never asked to check.
      primaryCostEnvelope: moneySeam({ refuseServe: [1] }).build,
      secondaryCostEnvelope: moneySeam().build,
      settings: {
        synthesisRolePolicy: { ...runnerSettings().synthesisRolePolicy, evaluatorRoleRef: SECONDARY_REF, identicalRoleRefs: false }
      },
      observe: (maker, request) => {
        if (request.lane === "served" && (request.role === "SYNTHESIZER" || request.role === "EVALUATOR")) seen.push(`${maker}:${request.role}`);
      }
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(seen).toEqual(["primary:SYNTHESIZER", "secondary:SYNTHESIZER", "secondary:EVALUATOR"]);
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: SECONDARY_REF, outcome: "OK" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: SECONDARY_REF, outcome: "OK" }
    ]);
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: SECONDARY_REF, checker: SECONDARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerPlannedRef: PRIMARY_REF, checkerPlannedRef: SECONDARY_REF, writerServedRef: SECONDARY_REF, checkerServedRef: SECONDARY_REF,
      writerFallback: true, checkerFallback: false, fallbackReason: "MONEY", checkerSameAsWriter: true, serveStop: null
    });
  });

  it("a checker that cannot be paid never moves to the maker that wrote the draft: with no other maker, the money stop travels and nobody checks", async () => {
    const primaryDebate = fullDebate("Primary M3 no checker");
    const secondaryDebate = fullDebate("Secondary M3 no checker");
    const seen: string[] = [];
    const scenario = await executeResil01Scenario({
      label: "m3-money-no-checker",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews],
      // The healthy maker could give a verdict, but it wrote the draft.
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, resil01Composition, evaluatorSatisfied()],
      primaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build,
      secondaryCostEnvelope: moneySeam().build,
      observe: (maker, request) => {
        if (request.lane === "served" && (request.role === "SYNTHESIZER" || request.role === "EVALUATOR")) seen.push(`${maker}:${request.role}`);
      }
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    // The writer moved to the healthy maker for money; the checker's money fallback passed over it.
    expect(seen).toEqual(["primary:SYNTHESIZER", "secondary:SYNTHESIZER", "primary:EVALUATOR"]);
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: SECONDARY_REF, outcome: "OK" }
    ]);
    expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
    expect(await servedRoundMakers(answerId)).toEqual([]);
    expect(await disclosureRowOf(answerId)).toMatchObject({ checkerServedRef: null, checkerSameAsWriter: false, serveStop: "MONEY" });
  });

  it("tries the cheapest maker first by the price map, and lets the checker prefer a maker other than the writer (M=3)", async () => {
    const makerA = await startProviderDouble([judgementDouble("Maker A M3 price-order position")]);
    const makerB = await startProviderDouble([judgementDouble("Maker B M3 price-order position"), evaluatorSatisfied()]);
    const makerC = await startProviderDouble([judgementDouble("Maker C M3 price-order position"), resil01Composition]);
    // A's answer-writing calls cannot be paid. C's panel voice is refused too,
    // so the arguing stops after the first root (M2) and the test is the serve leg.
    const seamA = moneySeam({ refuseServe: "ALL" });
    const seamB = moneySeam();
    const seamC = moneySeam({ refuseBody: 1 });
    try {
      const question = `m3-price-order-${digitsOnlyId()}`;
      const runId = await createRun(question, 90, 3, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
      });
      const settings = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: makerA.endpoint, model: "test-layer/maker-a", maker: "maker-a", buildCostEnvelopeSeam: seamA.build
      }), {
        ...settings,
        providerRef: PRIMARY_REF,
        maker: "maker-a",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerB.endpoint, model: "test-layer/maker-b", maker: "maker-b", buildCostEnvelopeSeam: seamB.build
          }),
          providerRef: SECONDARY_REF,
          maker: "maker-b"
        },
        additionalMakers: [{
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerC.endpoint, model: "test-layer/maker-c", maker: "maker-c", buildCostEnvelopeSeam: seamC.build
          }),
          providerRef: THIRD_REF,
          maker: "maker-c"
        }],
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
        // C is the cheapest and B the dearest: the roster order (B before C) is
        // NOT the order a money refusal tries them in.
        providerPrices: new Map([
          [PRIMARY_REF, { inputMicrosPerMillionTokens: 3_000_000, outputMicrosPerMillionTokens: 3_000_000 }],
          [SECONDARY_REF, { inputMicrosPerMillionTokens: 9_000_000, outputMicrosPerMillionTokens: 9_000_000 }],
          [THIRD_REF, { inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 }]
        ])
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const answer = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, `asker:${question}`);
      expect(SERVED_TERMINALS).toContain(answer?.terminal);

      // The writer: A refused, then C — the cheapest — wrote; B was never asked.
      // The checker: A refused, then B, because C wrote the draft; C, though
      // cheaper, was never asked to check its own draft.
      expect(seamA.phases()).toEqual(["BODY", "SERVE", "SERVE"]);
      expect(seamC.phases()).toEqual(["BODY", "SERVE"]);
      expect(seamB.phases()).toEqual(["BODY", "SERVE"]);
      expect(await servedRoundMakers(result.answerId)).toEqual([{
        round: 1, writer: THIRD_REF, checker: SECONDARY_REF,
        candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
      }]);
      expect(await disclosureRowOf(result.answerId)).toMatchObject({
        writerPlannedRef: PRIMARY_REF,
        checkerPlannedRef: PRIMARY_REF,
        writerServedRef: THIRD_REF,
        checkerServedRef: SECONDARY_REF,
        writerFallback: true,
        checkerFallback: true,
        fallbackReason: "MONEY",
        checkerSameAsWriter: false,
        // The arguing stopped on the first root's panel: one point, never cross-reviewed.
        bodyStop: "MONEY",
        pointsWithoutReview: 1,
        serveStop: null
      });
    } finally {
      await makerC.stop();
      await makerB.stop();
      await makerA.stop();
    }
  });

  it("keeps the writer's cheapest fallback off the planned checker's maker whenever another maker fits (M=3)", async () => {
    const makerA = await startProviderDouble([judgementDouble("Maker A M3 writer-avoids-checker position")]);
    const makerB = await startProviderDouble([judgementDouble("Maker B M3 writer-avoids-checker position"), resil01Composition]);
    const makerC = await startProviderDouble([judgementDouble("Maker C M3 writer-avoids-checker position"), evaluatorSatisfied()]);
    // A, the planned writer, cannot be paid. C — the planned CHECKER — is the
    // cheapest maker; B is the dearest. C's panel voice is refused so the
    // arguing stops after the first root (M2) and the test is the serve leg.
    const seamA = moneySeam({ refuseServe: "ALL" });
    const seamB = moneySeam();
    const seamC = moneySeam({ refuseBody: 1 });
    try {
      const question = `m3-writer-avoids-checker-${digitsOnlyId()}`;
      const runId = await createRun(question, 90, 3, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
      });
      const settings = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: makerA.endpoint, model: "test-layer/maker-a", maker: "maker-a", buildCostEnvelopeSeam: seamA.build
      }), {
        ...settings,
        providerRef: PRIMARY_REF,
        maker: "maker-a",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerB.endpoint, model: "test-layer/maker-b", maker: "maker-b", buildCostEnvelopeSeam: seamB.build
          }),
          providerRef: SECONDARY_REF,
          maker: "maker-b"
        },
        additionalMakers: [{
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: makerC.endpoint, model: "test-layer/maker-c", maker: "maker-c", buildCostEnvelopeSeam: seamC.build
          }),
          providerRef: THIRD_REF,
          maker: "maker-c"
        }],
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
        // The sealed pair names two DIFFERENT makers: A writes, C checks.
        synthesisRolePolicy: {
          ...settings.synthesisRolePolicy,
          synthesizerRoleRef: PRIMARY_REF,
          evaluatorRoleRef: THIRD_REF,
          identicalRoleRefs: false
        },
        providerPrices: new Map([
          [PRIMARY_REF, { inputMicrosPerMillionTokens: 3_000_000, outputMicrosPerMillionTokens: 3_000_000 }],
          [SECONDARY_REF, { inputMicrosPerMillionTokens: 9_000_000, outputMicrosPerMillionTokens: 9_000_000 }],
          [THIRD_REF, { inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 }]
        ])
      });

      const result = await runner.executeWorkItem(workItemId);
      expect(result.kind).toBe("COMPLETED");
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const answer = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, `asker:${question}`);
      expect(SERVED_TERMINALS).toContain(answer?.terminal);

      // The writer's fallback skipped C, the cheapest, because C will check the
      // draft; B, dearer, fitted and wrote it. C then checked as planned, so the
      // two roles stayed on two makers.
      expect(seamA.phases()).toEqual(["BODY", "SERVE"]);
      expect(seamB.phases()).toEqual(["BODY", "SERVE"]);
      expect(seamC.phases()).toEqual(["BODY", "SERVE"]);
      expect(await servedRoundMakers(result.answerId)).toEqual([{
        round: 1, writer: SECONDARY_REF, checker: THIRD_REF,
        candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
      }]);
      expect(await disclosureRowOf(result.answerId)).toMatchObject({
        writerPlannedRef: PRIMARY_REF,
        checkerPlannedRef: THIRD_REF,
        writerServedRef: SECONDARY_REF,
        checkerServedRef: THIRD_REF,
        writerFallback: true,
        checkerFallback: false,
        fallbackReason: "MONEY",
        checkerSameAsWriter: false,
        serveStop: null
      });
      expect(answer?.condition_marks).not.toContain("DEGRADED-DIVERSITY");
    } finally {
      await makerC.stop();
      await makerB.stop();
      await makerA.stop();
    }
  });

  it("keeps a serve-leg money stop on the owner's record when the answer's one envelope record already names the stop while arguing", async () => {
    // The arguing is stopped on root 1 (money), and round 2's writer can then be
    // paid by no maker. The answer carries ONE envelope record, the body stop's
    // (`servePhaseStopDisclosure` adds none beside it); the row keeps both.
    const primarySeam = moneySeam({ refuseServe: [3] });
    const secondarySeam = moneySeam({ refuseBody: 2, refuseServe: "ALL" });
    const scenario = await executeResil01Scenario({
      label: "m3-row-body-and-serve-stop",
      primary: [
        judgementDouble("Primary M3 two-stop position"),
        resil01Composition, evaluatorObjecting("Round one leaves out the losing side."), m3RoundTwoComposition
      ],
      secondary: [judgementDouble("Secondary M3 two-stop position")],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: secondarySeam.build
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.composed_text.map((segment) => segment.text)).toContain("The judged position survives.");
    expect((scenario.answer?.condition_mark_records ?? []).filter((record) => record.mark === "ENVELOPE_EXHAUSTED"))
      .toHaveLength(1);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerServedRef: PRIMARY_REF, checkerServedRef: PRIMARY_REF,
      bodyStop: "MONEY", pointsWithoutReview: 1, serveStop: "MONEY"
    });
  });

  it("keeps round 1 when round 2's writer cannot be paid by any maker, and serves it with the stop on its record", async () => {
    const primaryDebate = fullDebate("Primary M3 keep-best money");
    const secondaryDebate = fullDebate("Secondary M3 keep-best money");
    // SERVE call 3 of the planned maker is round 2's writer; no other maker fits.
    const primarySeam = moneySeam({ refuseServe: [3] });
    const secondarySeam = moneySeam({ refuseServe: "ALL" });
    const scenario = await executeResil01Scenario({
      label: "m3-keep-best-money",
      primary: [
        ...primaryDebate.judgements, ...primaryDebate.reviews,
        resil01Composition, evaluatorObjecting("Round one is unfair to the losing side."), m3RoundTwoComposition
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: secondarySeam.build
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    // Served — before M3 this discarded round 1 and ended components-only.
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.serve_state).toBe("COMPOSED");
    const texts = scenario.answer?.composed_text.map((segment) => segment.text) ?? [];
    expect(texts).toContain("The judged position survives.");
    expect(texts).not.toContain("A round-two rewrite nobody checked.");
    expect(primarySeam.phases().filter((phase) => phase === "SERVE")).toHaveLength(3);
    expect(secondarySeam.phases().filter((phase) => phase === "SERVE")).toHaveLength(1);
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: PRIMARY_REF, checker: PRIMARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }]);
    // Round 1's own objection stands, and the stop rides the answer.
    expect(scenario.answer?.condition_marks).toEqual(expect.arrayContaining(["SYNTHESIS-OBJECTION-STANDING", "ENVELOPE_EXHAUSTED"]));
    expect((scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "ENVELOPE_EXHAUSTED").map((record) => record.reason))
      .toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerServedRef: PRIMARY_REF, checkerServedRef: PRIMARY_REF,
      writerFallback: false, checkerFallback: false, fallbackReason: null, checkerSameAsWriter: true,
      bodyStop: null, pointsWithoutReview: null,
      // Round 2's writer could not be paid by any maker: the loop was cut short.
      serveStop: "MONEY"
    });
  });

  it("keeps round 1 when round 2's writer transport dies, and serves it without inventing a verdict", async () => {
    const primaryDebate = fullDebate("Primary M3 keep-best death");
    const secondaryDebate = fullDebate("Secondary M3 keep-best death");
    const seen: string[] = [];
    const scenario = await executeResil01Scenario({
      label: "m3-keep-best-death",
      primary: [
        ...primaryDebate.judgements, ...primaryDebate.reviews,
        resil01Composition, evaluatorObjecting("Round one overstates the margin."),
        // Round 2's writer: a dead transport (the sealed bound allows one attempt).
        { status: 500 }, m3RoundTwoComposition
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      observe: (maker, request) => {
        if (request.lane === "served" && request.role === "SYNTHESIZER") seen.push(`${maker}:${request.callSiteKey}`);
      }
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.serve_state).toBe("COMPOSED");
    expect(scenario.answer?.composed_text.map((segment) => segment.text)).toContain("The judged position survives.");
    // A dead transport is not money, but it is an AI that could not be reached: an AI of another company is asked in its place,
    // at the same key. It has no draft to give here, so round 2 ends with nothing new and round 1 is kept.
    expect(seen).toEqual([
      "primary:COMPOSER:SYNTHESIZER:INITIAL:1", "primary:COMPOSER:SYNTHESIZER:RETRY:2", "secondary:COMPOSER:SYNTHESIZER:RETRY:2"
    ]);
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: PRIMARY_REF, checker: PRIMARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }]);
    expect(scenario.answer?.condition_marks).toContain("SYNTHESIS-OBJECTION-STANDING");
    expect(scenario.answer?.condition_marks).not.toContain("DEFECT");
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
    // The death leaves no mark on the answer; the owner's record keeps it.
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerServedRef: PRIMARY_REF, checkerServedRef: PRIMARY_REF, writerFallback: false, checkerFallback: false,
      serveStop: "TRANSPORT_DEATH"
    });
  });

  it("an unreachable round 2 writer: an AI of another company writes round 2 at the same key, the planned checker checks it, and round 2 is served", async () => {
    const primaryDebate = fullDebate("Primary M3 unreachable writer");
    const secondaryDebate = fullDebate("Secondary M3 unreachable writer");
    const scenario = await executeResil01Scenario({
      label: "m3-unreachable-writer-backup",
      primary: [
        ...primaryDebate.judgements, ...primaryDebate.reviews,
        resil01Composition, evaluatorObjecting("Round one overstates the margin."),
        // Round 2's writer: a dead transport (the sealed bound allows one attempt); the entry after it only types it.
        { status: 500 }, m3RoundTwoComposition,
        evaluatorSatisfied()
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, m4Composition("A round-two rewrite by another company.")]
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.composed_text.map((segment) => segment.text)).toContain("A round-two rewrite by another company.");
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: PRIMARY_REF, checker: PRIMARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }, {
      round: 2, writer: SECONDARY_REF, checker: PRIMARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:RETRY:2", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:2"
    }]);
    // The owner's row names the backup as round 2's planned writer: never a money fallback.
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerPlannedRef: SECONDARY_REF, writerServedRef: SECONDARY_REF, checkerServedRef: PRIMARY_REF,
      writerFallback: false, checkerFallback: false, fallbackReason: null, checkerSameAsWriter: false, serveStop: null
    });
    // The Owner's AI problems read: the dead send ended by a backup.
    expect(await answerProblemEndings(scenario.runId)).toEqual([["COMPOSER:SYNTHESIZER:RETRY:2", PRIMARY_REF, "BACKUP"]]);
  });

  /**
   * Task M4 review fix I-1 — THE WRITER'S CITATIONS, CHECKED AS CONTENT. A
   * draft whose prose names an internal id, or that cites a node the digest
   * does not carry, is refused by the writer's classifier and re-asked by the
   * provider's own repair on the SAME call. Before, the unknown ref ended the
   * run FAILED and the leaked id reached the person.
   *
   * Patch follow-up (owner design, 2026-10-12): a refused first draft now gets
   * the short patch request as its second POST, and the full re-ask comes only
   * after a patch that did not do. The script reaches the full re-ask so the
   * unknown-node draft is the reply to a FULL re-ask, checked by the writer's
   * classifier and named by its own code in the re-ask that follows it,
   * whatever the patch step does with a whole answer. (Before this script the middle draft, citing
   * node:nowhere, was the patch request's reply: refused as not-a-patch, so the
   * unknown-node refusal was never exercised here.) The writer's sealed bound is
   * 3; this fixture raises it to 4 so the clean draft can follow both re-asks.
   */
  it("re-asks a draft that names a UUID in its prose, then one citing an unknown node, and serves the clean draft after them (Task M4 I-1)", async () => {
    const debate = fullDebate("Primary M4 citation repair");
    const secondaryDebate = fullDebate("Secondary M4 citation repair");
    const scenario = await executeResil01Scenario({
      label: "m4-citation-repair",
      primary: [
        ...debate.judgements, ...debate.reviews,
        m4Composition("The judged position survives (00000000-0000-4000-8000-00000000abcd)."),
        // The patch request's reply: a whole draft again, still naming the id, so it is refused however it is read.
        m4Composition("The judged position survives, per 00000000-0000-4000-8000-00000000abcd."),
        // The full re-ask's reply.
        m4Composition("The judged position survives.", ["node:nowhere"]),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      settings: m4WriterAttempts(4)
    });
    expect(scenario.error).toBeNull();
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.composed_text.map((segment) => segment.text)).toContain("The judged position survives.");
    expect(JSON.stringify(scenario.answer?.composed_text)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
    // One writer call, four attempts: the three refused drafts are on the ledger, the fourth served.
    expect((await serveLedger(scenario.runId)).filter((entry) => entry.call_site_key.startsWith("COMPOSER:"))
      .map((entry) => entry.outcome)).toEqual(["FAILED", "FAILED", "FAILED", "OK"]);
    // Each draft refused for its own reason, read off the wire: every follow-up names why the draft before it was
    // refused (the artifact keeps only CONTENT_SCHEMA_FAILED readable). The first POST is the plain ask; the patch
    // request names the prose refusal; the re-ask after the unknown-node draft names that one. What the re-ask
    // after the patch names is the patch step's business, not this test's. The writer asks under its length variant
    // (`serve.synthesizer.length.v3`): the new grading always tells the length.
    expect(scenario.primaryBodies.map((body) => readFramedMaterial(wirePacket(body)))
      .filter((material) => material.contractId === SYNTHESIZER_LENGTH_CONTRACT_ID)
      .map((material) => material.fields.find((field) => field.name === "machine_rejection_code")?.content ?? null))
      .toEqual([null, "COMPOSED_TEXT_NAMES_A_NODE", expect.anything(), "COMPOSED_REF_NOT_IN_DIGEST"]);
    expect(await disclosureRowOf(answerIdOf(scenario)))
      .toMatchObject({ serveStop: null, writerServedRef: PRIMARY_REF });
  });

  it("serves, on its first draft, a writer that quotes a UUID-shaped order number a debater's statement states (Task M4 review round 2)", async () => {
    const order = "3f2a9c1e-7b4d-4e8f-9a01-5c6d7e8f9a0b";
    const debate = fullDebate(`Primary M4 order ${order} arrived late`);
    const secondaryDebate = fullDebate("Secondary M4 order quoted");
    const scenario = await executeResil01Scenario({
      label: "m4-order-quoted",
      primary: [
        ...debate.judgements, ...debate.reviews,
        m4Composition(`Order ${order} arrived late, and the position survives.`),
        evaluatorSatisfied()
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      settings: m4WriterAttempts(2)
    });
    expect(scenario.error).toBeNull();
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.composed_text.map((segment) => segment.text))
      .toContain(`Order ${order} arrived late, and the position survives.`);
    expect((await serveLedger(scenario.runId)).filter((entry) => entry.call_site_key.startsWith("COMPOSER:"))
      .map((entry) => entry.outcome)).toEqual(["OK"]);
  });

  it("ends a first round that never stops naming an id components-only, never FAILED, and records NO_ARTIFACT (Task M4 I-1)", async () => {
    const debate = fullDebate("Primary M4 citation exhausted round one");
    const secondaryDebate = fullDebate("Secondary M4 citation exhausted round one");
    const scenario = await executeResil01Scenario({
      label: "m4-citation-exhausted-one",
      primary: [
        ...debate.judgements, ...debate.reviews,
        m4Composition("The judged position survives (00000000-0000-4000-8000-00000000abcd)."),
        // The patch follow-up (owner design, 2026-10-12): the writer rewrites only the refused member, and the merged
        // draft still names the id.
        JSON.stringify({ "segments.0.text": "The judged position survives, per 00000000-0000-4000-8000-00000000abcd." })
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      settings: m4WriterAttempts(2)
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
    expect(scenario.answer?.composed_text).toEqual([]);
    expect(scenario.answer?.condition_marks).toContain("DEFECT");
    expect(await servedRoundMakers(answerIdOf(scenario))).toEqual([]);
    // Task M5: the label derived before the writer was asked is the floor.
    expect(await expectFloor(scenario, "NO_ARTIFACT")).toMatchObject({
      writerServedRef: null, checkerServedRef: null, serveStop: "NO_ARTIFACT", digestRung: 0, digestPointsOmitted: 0
    });
  });

  it("keeps round 1 when every round-2 draft names an id, and serves it with its objection (Task M4 I-1)", async () => {
    const debate = fullDebate("Primary M4 citation exhausted round two");
    const secondaryDebate = fullDebate("Secondary M4 citation exhausted round two");
    const scenario = await executeResil01Scenario({
      label: "m4-citation-exhausted-two",
      primary: [
        ...debate.judgements, ...debate.reviews,
        resil01Composition, evaluatorObjecting("Round one overstates the margin."),
        m4Composition("A rewrite citing 00000000-0000-4000-8000-00000000abcd."),
        // Asked for the patch follow-up, the writer sends a whole draft again: it is not merged, so the first draft and
        // its refusal stand, and the round still ends with no draft rather than a FAILED run.
        m4Composition("Another rewrite citing 00000000-0000-4000-8000-00000000abcd.")
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      settings: m4WriterAttempts(2)
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.composed_text.map((segment) => segment.text)).toContain("The judged position survives.");
    expect(scenario.answer?.condition_marks).toContain("SYNTHESIS-OBJECTION-STANDING");
    expect(scenario.answer?.condition_marks).not.toContain("DEFECT");
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: PRIMARY_REF, checker: PRIMARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }]);
    expect(await disclosureRowOf(answerId))
      .toMatchObject({ serveStop: "NO_ARTIFACT", writerServedRef: PRIMARY_REF });
  });

  it("keeps today's components-only outcome when round 1's checker cannot be paid by any maker, and still writes the row", async () => {
    const primaryDebate = fullDebate("Primary M3 round-one refusal");
    const secondaryDebate = fullDebate("Secondary M3 round-one refusal");
    const primarySeam = moneySeam({ refuseServe: [2] });
    const secondarySeam = moneySeam({ refuseServe: "ALL" });
    const scenario = await executeResil01Scenario({
      label: "m3-round-one-refusal",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews, resil01Composition, evaluatorSatisfied()],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: secondarySeam.build
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    // No checked round exists, so no verdict is invented: components-only, as
    // before; Task M5's floor keeps the label on the owner's row instead.
    expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
    expect(scenario.answer?.composed_text).toEqual([]);
    expect(secondarySeam.phases().filter((phase) => phase === "SERVE")).toHaveLength(1);
    expect(await servedRoundMakers(answerId)).toEqual([]);
    expect((scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "ENVELOPE_EXHAUSTED").map((record) => record.reason))
      .toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    expect(await expectFloor(scenario, "ENVELOPE_EXHAUSTED")).toMatchObject({
      writerPlannedRef: PRIMARY_REF, checkerPlannedRef: PRIMARY_REF,
      writerServedRef: null, checkerServedRef: null,
      writerFallback: false, checkerFallback: false, fallbackReason: null, checkerSameAsWriter: false,
      bodyStop: null, pointsWithoutReview: null, serveStop: "MONEY", digestRung: 0, digestPointsOmitted: 0
    });
  });

  /**
   * Found while proving the kept round (Task M3): once round 1's DRAFT was
   * written, a crash class the sealed chain returns afterwards (here round 1's
   * checker transport dying) was persisted with that draft's composition
   * evidence still attached. With a composition artifact present the sealed
   * persist writes the composed text and then a conformance record whose
   * coverage mode is the crash result's `NOT_RUN`, which the database refuses
   * (`serve.conformance_record.coverage_mode IN ('EXHAUSTIVE','SAMPLED')`,
   * migrations/0000_s00.sql, SQLSTATE 23514). That surfaced as
   * ANSWER_PERSIST_FAILED, so the run FAILED instead of ending
   * components-only / DEFECT — and a failed run could never get Task M5's
   * floor. The persist now takes the evidence of the round the result serves,
   * and of none when it serves none.
   */
  it("ends components-only / DEFECT, not a failed run, when round 1's checker transport dies after its draft was written", async () => {
    const primaryDebate = fullDebate("Primary M3 round-one checker death");
    const secondaryDebate = fullDebate("Secondary M3 round-one checker death");
    const scenario = await executeResil01Scenario({
      label: "m3-round-one-checker-death",
      primary: [
        ...primaryDebate.judgements, ...primaryDebate.reviews,
        resil01Composition, { status: 500 }, evaluatorSatisfied()
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews]
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
    expect(scenario.answer?.condition_marks).toContain("DEFECT");
    expect(scenario.answer?.composed_text).toEqual([]);
    expect(await servedRoundMakers(answerId)).toEqual([]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerServedRef: null, checkerServedRef: null, writerFallback: false, checkerFallback: false,
      serveStop: "TRANSPORT_DEATH"
    });
    // Task M5: round 1's checker died after its draft was written; the floor keeps the label.
    await expectFloor(scenario, "TRANSPORT_DEATH");
  });

  /**
   * FINAL REVIEW, Important 1 (spec §14.4.2, §14.4.9) — A CHEAPER MAKER'S
   * CONTENT FAILURE IS "NO ARTIFACT", NEVER A FAILED RUN. The planned maker is
   * refused for money, the cheaper one answers, and its draft or verdict is
   * refused for its content after its repairs (the fixture's bound allows one
   * attempt). Before, that contract error travelled as itself and the run
   * FAILED — in round 2 losing the complete round 1 as well. Now round 1 ends
   * components-only and the floor answers; round 2 keeps round 1. The PLANNED
   * maker's own contract failure still fails the run ("writes no floor, and no
   * row, for a run that FAILED on a contract error …", Task M5 below).
   */
  it.each([
    {
      role: "writer",
      primarySeam: () => moneySeam({ refuseServe: "ALL" }),
      primaryServe: [] as readonly string[],
      secondaryServe: ["this is not a composition"],
      ledger: [{ call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: SECONDARY_REF, outcome: "FAILED" }]
    },
    {
      role: "checker",
      primarySeam: () => moneySeam({ refuseServe: [2] }),
      primaryServe: [resil01Composition],
      secondaryServe: ["this is not a verdict"],
      ledger: [
        { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: PRIMARY_REF, outcome: "OK" },
        { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: SECONDARY_REF, outcome: "FAILED" }
      ]
    }
  ])("ends round 1 components-only with the floor, never FAILED, when the cheaper $role's content fails after a money refusal (final review I-1)", async (input) => {
    const debate = fullDebate(`Primary final I-1 round-one ${input.role}`);
    const secondaryDebate = fullDebate(`Secondary final I-1 round-one ${input.role}`);
    const primarySeam = input.primarySeam();
    const scenario = await executeResil01Scenario({
      label: `final-i1-round-one-${input.role}`,
      primary: [...debate.judgements, ...debate.reviews, ...input.primaryServe],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, ...input.secondaryServe],
      primaryCostEnvelope: primarySeam.build
    });

    // Not FAILED: the sealed answer is components-only and the floor keeps the label.
    const row = await expectFloor(scenario, "NO_ARTIFACT");
    expect(scenario.answer?.condition_marks).toContain("DEFECT");
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
    // The planned maker was refused before sending; the cheaper one answered and was refused for its content.
    expect(await serveLedger(scenario.runId)).toEqual(input.ledger);
    expect(row).toMatchObject({
      writerPlannedRef: PRIMARY_REF, checkerPlannedRef: PRIMARY_REF,
      writerServedRef: null, checkerServedRef: null,
      writerFallback: false, checkerFallback: false, fallbackReason: null,
      serveStop: "NO_ARTIFACT", digestRung: 0, digestPointsOmitted: 0
    });
  });

  it.each([
    {
      role: "writer",
      refused: 3,
      primaryServe: [resil01Composition, evaluatorObjecting("Round one is unfair to the losing side.")],
      secondaryServe: ["this is not a composition"],
      roundTwo: [{ call_site_key: "COMPOSER:SYNTHESIZER:RETRY:2", actor_ref: SECONDARY_REF, outcome: "FAILED" }]
    },
    {
      role: "checker",
      refused: 4,
      primaryServe: [resil01Composition, evaluatorObjecting("Round one is unfair to the losing side."), m3RoundTwoComposition],
      secondaryServe: ["this is not a verdict"],
      roundTwo: [
        { call_site_key: "COMPOSER:SYNTHESIZER:RETRY:2", actor_ref: PRIMARY_REF, outcome: "OK" },
        { call_site_key: "POST_COMPOSE_R9:EVALUATOR:2", actor_ref: SECONDARY_REF, outcome: "FAILED" }
      ]
    }
  ])("keeps the complete round 1 when round 2's cheaper $role fails its content after a money refusal (final review I-1)", async (input) => {
    const debate = fullDebate(`Primary final I-1 round-two ${input.role}`);
    const secondaryDebate = fullDebate(`Secondary final I-1 round-two ${input.role}`);
    const scenario = await executeResil01Scenario({
      label: `final-i1-round-two-${input.role}`,
      primary: [...debate.judgements, ...debate.reviews, ...input.primaryServe],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, ...input.secondaryServe],
      primaryCostEnvelope: moneySeam({ refuseServe: [input.refused] }).build
    });

    // Served — before, the round-2 contract error failed the run and round 1 was lost.
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.serve_state).toBe("COMPOSED");
    const texts = scenario.answer?.composed_text.map((segment) => segment.text) ?? [];
    expect(texts).toContain("The judged position survives.");
    expect(texts).not.toContain("A round-two rewrite nobody checked.");
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: PRIMARY_REF, checker: PRIMARY_REF,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }]);
    // Round 1's own objection stands; no draft is invented and no spend stop is claimed.
    expect(scenario.answer?.condition_marks).toContain("SYNTHESIS-OBJECTION-STANDING");
    expect(scenario.answer?.condition_marks).not.toContain("DEFECT");
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: PRIMARY_REF, outcome: "OK" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: PRIMARY_REF, outcome: "OK" },
      ...input.roundTwo
    ]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerServedRef: PRIMARY_REF, checkerServedRef: PRIMARY_REF,
      writerFallback: false, checkerFallback: false, fallbackReason: null,
      serveStop: "NO_ARTIFACT",
      ...WHOLE_DIGEST_NO_FLOOR
    });
  });

  it("records the stop while arguing and the points it left unreviewed, for a served answer with no fallback", async () => {
    const secondarySeam = stopOnBodyCall({ ordinal: 2, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: "m3-row-body-stop",
      primary: [judgementDouble("Primary M3 row position"), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble("Secondary M3 row position")],
      secondaryCostEnvelope: secondarySeam.build
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    const row = await disclosureRowOf(answerId);
    expect(row).toMatchObject({
      answerId, answerVersion: 1, runId: scenario.runId,
      writerPlannedRef: PRIMARY_REF, checkerPlannedRef: PRIMARY_REF,
      writerServedRef: PRIMARY_REF, checkerServedRef: PRIMARY_REF,
      writerFallback: false, checkerFallback: false, fallbackReason: null, checkerSameAsWriter: true,
      // Root 1 was refused: root 0 is the one point, and nobody cross-reviewed it.
      bodyStop: "MONEY", pointsWithoutReview: 1,
      serveStop: null,
      ...WHOLE_DIGEST_NO_FLOOR
    });
    expect(row?.createdAt).toBeInstanceOf(Date);
  });

  it("keeps the stop while arguing on the row of a DEFECT answer, which carries no envelope record (M2 review carry)", async () => {
    const secondarySeam = stopOnBodyCall({ ordinal: 2, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: "m3-row-defect-body-stop",
      // Round 1's writer transport dies: no checked round, a DEFECT answer.
      primary: [judgementDouble("Primary M3 defect position"), { status: 500 }, resil01Composition],
      secondary: [judgementDouble("Secondary M3 defect position")],
      secondaryCostEnvelope: secondarySeam.build
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
    expect(scenario.answer?.condition_marks).toContain("DEFECT");
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerServedRef: null, checkerServedRef: null, bodyStop: "MONEY", pointsWithoutReview: 1,
      serveStop: "TRANSPORT_DEATH"
    });
    // Task M5: stopped while arguing AND no answer written: the floor still keeps the label.
    await expectFloor(scenario, "TRANSPORT_DEATH");
  });

  it.each([
    ["a typed refusal", "SERVE_DISCLOSURE_RECORD_INVALID", null],
    ["the database's own refusal", "UNTYPED", "23503"]
  ] as const)("never lets %s to write the row change the answer", async (_name, code, sqlState) => {
    const logs: Record<string, unknown>[] = [];
    const repository = new ServeDisclosureRepository(database.pool);
    const otherRunId = await createRun(`m3-row-other-run-${digitsOnlyId()}`);
    const secondarySeam = stopOnBodyCall({ ordinal: 2, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: `m3-row-failure-${code.toLowerCase()}`,
      primary: [judgementDouble("Primary M3 row-failure position"), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble("Secondary M3 row-failure position")],
      secondaryCostEnvelope: secondarySeam.build,
      settings: {
        serveDisclosure: {
          store: {
            insert: code === "UNTYPED"
              // The real table's own guard: a row filed under another run.
              ? (record) => repository.insert({ ...record, runId: otherRunId })
              : async () => { throw new TypedDomainError("SERVE_DISCLOSURE_RECORD_INVALID", "test-layer: refused"); }
          },
          log: (event, detail) => { logs.push({ event, ...detail }); }
        }
      }
    });

    // The answer is served and the work item is settled, exactly as without the row.
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    const item = await database.pool.query<{ state: string; settled_artifact_ref: string | null }>(
      "SELECT state, settled_artifact_ref::text AS settled_artifact_ref FROM core.work_item WHERE work_item_id=$1",
      [scenario.workItemId]
    );
    expect(item.rows[0]).toEqual({ state: "DONE", settled_artifact_ref: answerId });
    // The failure is logged by code, with ids only.
    expect(logs).toEqual([{
      event: "SERVE_DISCLOSURE_WRITE_FAILED", code, sqlState, runId: scenario.runId, answerId
    }]);
    const rows = await database.pool.query("SELECT 1 FROM serve.serve_disclosure WHERE answer_id=$1", [answerId]);
    expect(rows.rowCount).toBe(0);
  });

  it("migration 0076: insert-once, closed to UPDATE and DELETE, coherent by CHECK, bound to its answer's run, replay-safe", async () => {
    const secondarySeam = stopOnBodyCall({ ordinal: 2, code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    const scenario = await executeResil01Scenario({
      label: "m3-row-table",
      primary: [judgementDouble("Primary M3 table position"), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble("Secondary M3 table position")],
      secondaryCostEnvelope: secondarySeam.build
    });
    const answerId = answerIdOf(scenario);
    const repository = new ServeDisclosureRepository(database.pool);
    const written = await disclosureRowOf(answerId);
    expect(written).not.toBeNull();
    const { createdAt: _createdAt, ...record } = written!;

    // Insert-once: a second write for the same answer version changes nothing.
    await expect(repository.insert({ ...record, bodyStop: null })).resolves.toBe("ALREADY_PRESENT");
    expect((await disclosureRowOf(answerId))?.bodyStop).toBe("MONEY");
    // UPDATE and DELETE are closed for every role, the owner included.
    await expect(database.pool.query("UPDATE serve.serve_disclosure SET body_stop=NULL WHERE answer_id=$1", [answerId]))
      .rejects.toMatchObject({ code: "55000" });
    await expect(database.pool.query("DELETE FROM serve.serve_disclosure WHERE answer_id=$1", [answerId]))
      .rejects.toMatchObject({ code: "55000" });
    // The repository refuses an incoherent record, typed, before the database…
    await expect(repository.insert({ ...record, writerServedRef: SECONDARY_REF }))
      .rejects.toMatchObject({ code: "SERVE_DISCLOSURE_RECORD_INVALID" });
    // …and the table refuses it too, for a writer that bypasses the repository.
    const rawInsert = (overrides: Readonly<{ runId?: string; writerFallback?: boolean; fallbackReason?: string | null }>) =>
      database.pool.query(
        `INSERT INTO serve.serve_disclosure (
           answer_id, answer_version, run_id, writer_planned_ref, checker_planned_ref,
           writer_served_ref, checker_served_ref, writer_fallback, checker_fallback,
           fallback_reason, checker_same_as_writer
         ) VALUES ($1, 1, $2, $3, $3, $4, $3, $5, false, $6, false)`,
        [answerId, overrides.runId ?? scenario.runId, PRIMARY_REF, SECONDARY_REF,
          overrides.writerFallback ?? true, overrides.fallbackReason === undefined ? "MONEY" : overrides.fallbackReason]
      );
    await expect(rawInsert({ writerFallback: false })).rejects.toMatchObject({ code: "23514" });
    await expect(rawInsert({ fallbackReason: null })).rejects.toMatchObject({ code: "23514" });
    // M3 polish: the repository's ref and code rules are the table's too, so a
    // raw-inserted row can never pass the database and then fail the typed read.
    const rawRow = (answer: string, overrides: Readonly<{ writerRef?: string; serveStop?: string | null }>) =>
      database.pool.query(
        `INSERT INTO serve.serve_disclosure (
           answer_id, answer_version, run_id, writer_planned_ref, checker_planned_ref,
           writer_served_ref, checker_served_ref, writer_fallback, checker_fallback,
           fallback_reason, checker_same_as_writer, serve_stop
         ) VALUES ($1, 1, $2, $3, $3, $3, $3, false, false, NULL, true, $4)`,
        [answer, answer === answerId ? scenario.runId : unwritten.runId,
          overrides.writerRef ?? PRIMARY_REF, overrides.serveStop ?? null]
      );
    const unwritten = await executeResil01Scenario({
      label: "m3-row-table-unwritten",
      primary: [judgementDouble("Primary M3 unwritten-row position"), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble("Secondary M3 unwritten-row position")],
      secondaryCostEnvelope: stopOnBodyCall({ ordinal: 2, code: "RUN_COST_ENVELOPE_MONEY_REACHED" }).build,
      // The runner's own write is swallowed, so this answer has no row yet.
      settings: { serveDisclosure: { store: { insert: async () => "INSERTED" as const }, log: () => undefined } }
    });
    const unwrittenAnswerId = answerIdOf(unwritten);
    await expect(rawRow(unwrittenAnswerId, { writerRef: "p".repeat(257) })).rejects.toMatchObject({ code: "23514" });
    await expect(rawRow(unwrittenAnswerId, { writerRef: ` ${PRIMARY_REF}` })).rejects.toMatchObject({ code: "23514" });
    await expect(rawRow(unwrittenAnswerId, { writerRef: `${PRIMARY_REF}\t` })).rejects.toMatchObject({ code: "23514" });
    await expect(rawRow(unwrittenAnswerId, { serveStop: "BUDGET" })).rejects.toMatchObject({ code: "23514" });
    // 256 characters counted as the database counts them (code points), not as
    // UTF-16 units: passes the table AND the typed read.
    const astralRef = "\u{1F4B0}".repeat(256);
    await expect(repository.insert({ ...record, answerId: unwrittenAnswerId, runId: unwritten.runId,
      writerPlannedRef: "\u{1F4B0}".repeat(257) })).rejects.toMatchObject({ code: "SERVE_DISCLOSURE_RECORD_INVALID" });
    await rawRow(unwrittenAnswerId, { writerRef: astralRef, serveStop: "NO_ARTIFACT" });
    expect(await disclosureRowOf(unwrittenAnswerId)).toMatchObject({
      writerPlannedRef: astralRef, writerServedRef: astralRef, checkerSameAsWriter: true, serveStop: "NO_ARTIFACT"
    });
    const otherRunId = await createRun(`m3-row-table-other-${digitsOnlyId()}`);
    await expect(rawInsert({ runId: otherRunId })).rejects.toMatchObject({
      code: "23503", message: "SERVE_DISCLOSURE_RUN_MISMATCH"
    });
    // Replay-safe: the file applies again on a migrated database, its closing
    // contract still holds, and the row is untouched.
    const migration = await readFile(new URL("../../migrations/0076_serve_disclosure.sql", import.meta.url), "utf8");
    await database.pool.query(migration);
    const guards = await database.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pg_catalog.pg_trigger
        WHERE tgrelid = 'serve.serve_disclosure'::regclass AND NOT tgisinternal AND tgenabled IN ('O','A')`
    );
    expect(guards.rows[0]?.count).toBe("3");
    expect(await disclosureRowOf(answerId)).toEqual(written);
  });
});

/**
 * ENGINE MONEY RULE (spec §14.4.4), TASK M5 — THE FLOOR, through the PRODUCTION
 * runner on the embedded Postgres.
 *
 * The runner derives the arithmetic label BEFORE the answer-writing step. When
 * the run still ends COMPONENTS_ONLY — for any cause — that label, the position
 * it rests on and the sealed cause land on the owner's row. The sealed answer is
 * untouched: COMPONENTS_ONLY, no label, no prose, no checked round.
 */
async function labelledRoot(runId: string): Promise<Readonly<{ servedNodeId: string; label: string; basisIncomplete: boolean }>> {
  const receipt = await database.pool.query<{ served_node_id: string | null; label: string | null; basis_absence: unknown }>(
    `SELECT propagation.served_root_selection ->> 'servedNodeId' AS served_node_id,
            propagation.served_root_selection #>> '{verdictLabel,label}' AS label,
            propagation.served_root_selection #> '{verdictLabel,basisAbsence}' AS basis_absence
       FROM ledger.propagation_run AS propagation
      WHERE propagation.run_id = $1 AND propagation.served_root_selection IS NOT NULL
      ORDER BY propagation.at_seq DESC
      LIMIT 1`,
    [runId]
  );
  const row = receipt.rows[0];
  if (row?.served_node_id == null || row.label == null || !Array.isArray(row.basis_absence)) {
    throw new Error("TEST_LABEL_RECEIPT_ABSENT");
  }
  return Object.freeze({ servedNodeId: row.served_node_id, label: row.label, basisIncomplete: row.basis_absence.length > 0 });
}

/** The floor on the row IS the label on the receipt; the sealed answer invents nothing. */
async function expectFloor(
  scenario: Readonly<{ runId: string; result: Awaited<ReturnType<WalkingSkeletonRunner["executeWorkItem"]>> | null;
    answer: Awaited<ReturnType<ServeRepository["readAnswerProjection"]>> | null; error: unknown }>,
  reason: string
): Promise<StoredServeDisclosure> {
  expect(scenario.error).toBeNull();
  const answerId = answerIdOf(scenario);
  // The sealed answer stays components-only: no label, no prose, no checked round.
  expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
  expect(scenario.answer?.verdict_state).toBeNull();
  expect(scenario.answer?.composed_text).toEqual([]);
  expect(await servedRoundMakers(answerId)).toEqual([]);
  const receipt = await labelledRoot(scenario.runId);
  const row = await disclosureRowOf(answerId);
  expect(row).toMatchObject({
    writerServedRef: null, checkerServedRef: null,
    floorVerdictState: receipt.label, floorLeadingNodeId: receipt.servedNodeId, floorReason: reason,
    // M5 review, I2: the floor's thin basis is the receipt's.
    floorBasisIncomplete: receipt.basisIncomplete
  });
  // The leading position is a node of the answer the person reads.
  expect(scenario.answer?.nodes.map((node) => node.node_id)).toContain(receipt.servedNodeId);
  return row!;
}

describe("Engine money rule M5 — the floor: the label and the leading position when no answer could be written (production runner)", () => {
  it("records a floor when round 1's writer cannot be paid by any maker", async () => {
    const primaryDebate = fullDebate("Primary M5 writer refusal");
    const secondaryDebate = fullDebate("Secondary M5 writer refusal");
    const scenario = await executeResil01Scenario({
      label: "m5-writer-refusal",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      primaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build,
      secondaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build
    });
    const row = await expectFloor(scenario, "ENVELOPE_EXHAUSTED");
    expect(scenario.answer?.condition_marks).toContain("ENVELOPE_EXHAUSTED");
    expect(row).toMatchObject({ serveStop: "MONEY", digestRung: 0, digestPointsOmitted: 0 });
    // Nothing was written for the answer: the ledger holds no answer-writing call.
    expect(await serveLedger(scenario.runId)).toEqual([]);
  });

  it("records a floor when no digest can exist, before any answer-writing call", async () => {
    const policy = runnerSettings().servePolicy!;
    const tiny = (tier: "low" | "medium" | "high") => ({ ...policy.compositionBudgets[tier], bound: 1 });
    const debate = fullDebate("Primary M5 digest cannot exist");
    const secondaryDebate = fullDebate("Secondary M5 digest cannot exist");
    const scenario = await executeResil01Scenario({
      label: "m5-digest-cannot-exist",
      primary: [...debate.judgements, ...debate.reviews],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      settings: {
        servePolicy: { ...policy, compositionBudgets: { low: tiny("low"), medium: tiny("medium"), high: tiny("high") } }
      }
    });
    const row = await expectFloor(scenario, "DIGEST_CANNOT_EXIST");
    expect(scenario.answer?.condition_marks).toContain("DIGEST-CANNOT-EXIST");
    // No digest was handed to a writer, and none was called.
    expect(row).toMatchObject({ serveStop: null, digestRung: null, digestPointsOmitted: null });
    expect(await serveLedger(scenario.runId)).toEqual([]);
  });

  /**
   * FINAL REVIEW, Minor 2 — A FLOOR ANSWER'S STORY ONLY WHEN ITS ROW EXISTS.
   * The owner's page and the public page learn a floor from its row alone. If
   * the best-effort write of that row failed, a story told from the in-memory
   * floor would state an answer beside a page that says the verdict is
   * unavailable. So the floor's story waits for the row; a served answer's
   * story does not need it (its label is the sealed answer's own).
   */
  it.each([
    { name: "a floor answer whose row was written gets its story", served: false, failWrite: false, stories: 1 },
    { name: "a floor answer whose row could not be written gets no story", served: false, failWrite: true, stories: 0 },
    { name: "a served answer gets its story even when its row could not be written", served: true, failWrite: true, stories: 1 }
  ])("$name", async (input) => {
    const logs: Record<string, unknown>[] = [];
    const written: { answerId: string; answerVersion: number }[] = [];
    const snapshotFailures: unknown[] = [];
    const label = `final-minor2-${input.served ? "served" : "floor"}-${input.failWrite ? "unwritten" : "written"}`;
    const debate = fullDebate(`Primary ${label}`);
    const secondaryDebate = fullDebate(`Secondary ${label}`);
    const scenario = await executeResil01Scenario({
      label,
      primary: [...debate.judgements, ...debate.reviews, ...(input.served ? [resil01Composition, evaluatorSatisfied()] : [])],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      // The floor: no maker can pay for the answer-writer.
      ...(input.served ? {} : {
        primaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build,
        secondaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build
      }),
      settings: {
        story: {
          writeAfterSettle: async (story) => { written.push({ answerId: story.answerId, answerVersion: story.answerVersion }); },
          reportSnapshotFailure: (failure) => { snapshotFailures.push(failure); }
        },
        ...(input.failWrite ? {
          serveDisclosure: {
            store: { insert: async () => { throw new TypedDomainError("SERVE_DISCLOSURE_RECORD_INVALID", "test-layer: refused"); } },
            log: (event: string, detail: Readonly<Record<string, unknown>>) => { logs.push({ event, ...detail }); }
          }
        } : {})
      }
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    if (input.served) expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    else expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
    expect(snapshotFailures).toEqual([]);
    expect(written).toEqual(Array.from({ length: input.stories }, () => ({ answerId, answerVersion: 1 })));
    if (input.failWrite) {
      // The write failure is logged by its typed code, as before; no row exists.
      expect(logs).toEqual([{
        event: "SERVE_DISCLOSURE_WRITE_FAILED", code: "SERVE_DISCLOSURE_RECORD_INVALID", sqlState: null,
        runId: scenario.runId, answerId
      }]);
      expect(await disclosureRowOf(answerId)).toBeNull();
    } else {
      await expectFloor(scenario, "ENVELOPE_EXHAUSTED");
    }
  });

  it("records a floor when round 1's writer transport dies", async () => {
    const debate = fullDebate("Primary M5 writer death");
    const secondaryDebate = fullDebate("Secondary M5 writer death");
    const scenario = await executeResil01Scenario({
      label: "m5-writer-death",
      primary: [...debate.judgements, ...debate.reviews, { status: 500 }, resil01Composition],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews]
    });
    const row = await expectFloor(scenario, "TRANSPORT_DEATH");
    expect(scenario.answer?.condition_marks).toContain("DEFECT");
    expect(row).toMatchObject({ serveStop: "TRANSPORT_DEATH" });
  });

  /*
   * A planned writer's draft refused for its content used to fail the run here ("writes no floor, and no row, for a run that FAILED
   * on a contract error after its label was derived"). It no longer does: a writer of another company writes the answer in its place,
   * at the same call site with its own attempts; with none able to, the round ends with nothing to serve and the floor answers.
   */
  it("a planned writer refused for its content: the other company's writer writes the answer, the planned checker checks it, and the debate answers", async () => {
    const debate = fullDebate("Primary contract refusal backed");
    const secondaryDebate = fullDebate("Secondary contract refusal backed");
    const scenario = await executeResil01Scenario({
      label: "backup-writer-after-contract",
      primary: [...debate.judgements, ...debate.reviews, "this is not a composition", evaluatorSatisfied()],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, resil01Composition]
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.composed_text.map((segment) => segment.text)).toContain("The judged position survives.");
    expect(scenario.answer?.condition_marks).not.toContain("DEFECT");
    // The planned writer's one attempt was spent and refused; the backup's attempt at the same site is its own.
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: PRIMARY_REF, outcome: "FAILED" },
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: SECONDARY_REF, outcome: "OK" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: PRIMARY_REF, outcome: "OK" }
    ]);
    // The backup is the round's planned writer on the owner's row: never read as a money fallback.
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerPlannedRef: SECONDARY_REF, writerServedRef: SECONDARY_REF, checkerPlannedRef: PRIMARY_REF, checkerServedRef: PRIMARY_REF,
      writerFallback: false, checkerFallback: false, fallbackReason: null, serveStop: null, checkerSameAsWriter: false
    });
  });

  it("a planned writer refused for its content and no other company able to write: components-only with its floor, never FAILED", async () => {
    const debate = fullDebate("Primary M5 contract failure");
    const secondaryDebate = fullDebate("Secondary M5 contract failure");
    const scenario = await executeResil01Scenario({
      label: "m5-contract-failure",
      primary: [...debate.judgements, ...debate.reviews, "this is not a composition"],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews]
    });
    const row = await expectFloor(scenario, "NO_ARTIFACT");
    expect(scenario.answer?.condition_marks).toContain("DEFECT");
    expect(row).toMatchObject({ serveStop: "NO_ARTIFACT" });
    const ledger = await serveLedger(scenario.runId);
    expect(ledger[0]).toEqual({ call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: PRIMARY_REF, outcome: "FAILED" });
    expect(ledger.slice(1).every((entry) => entry.call_site_key === "COMPOSER:SYNTHESIZER:INITIAL:1" && entry.actor_ref === SECONDARY_REF
      && entry.outcome !== "OK")).toBe(true);
  });

  it("a planned checker refused for its verdict: the other company's checker checks the draft, never the writer's company, and the debate answers", async () => {
    const debate = fullDebate("Primary checker refusal backed");
    const secondaryDebate = fullDebate("Secondary checker refusal backed");
    const scenario = await executeResil01Scenario({
      label: "backup-checker-after-contract",
      primary: [...debate.judgements, ...debate.reviews, resil01Composition, "this is not a verdict"],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: PRIMARY_REF, outcome: "OK" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: PRIMARY_REF, outcome: "FAILED" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: SECONDARY_REF, outcome: "OK" }
    ]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerPlannedRef: PRIMARY_REF, writerServedRef: PRIMARY_REF, checkerPlannedRef: SECONDARY_REF, checkerServedRef: SECONDARY_REF,
      writerFallback: false, checkerFallback: false, fallbackReason: null, serveStop: null, checkerSameAsWriter: false
    });
  });

  /*
   * Resumed after a copy lost right after its planned writer's refusal: the writer's site holds that copy's spent attempt. The claim
   * check used to end the work item on it (CALL_BUDGET_EXHAUSTED) before any call; the site is now reached, the planned writer's call
   * is refused for its spent allowance before anything is sent, and the same backup the lost copy would have asked writes the answer.
   */
  it("resumed after the planned writer's refusal spent its site: the planned writer is not asked again, the other company's writer writes, the debate answers", async () => {
    const debate = fullDebate("Primary resumed refusal");
    const secondaryDebate = fullDebate("Secondary resumed refusal");
    const scenario = await executeResil01Scenario({
      label: "backup-writer-resumed",
      beforeExecute: (context) => appendEarlierPassCall(context, "COMPOSER:SYNTHESIZER:INITIAL:1", "FAILED", PRIMARY_REF,
        "contract:composer:test-layer"),
      primary: [...debate.judgements, ...debate.reviews, evaluatorSatisfied()],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, resil01Composition]
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    // The earlier copy's refused attempt, then only the backup's: nothing more was sent to the planned writer.
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: PRIMARY_REF, outcome: "FAILED" },
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: SECONDARY_REF, outcome: "OK" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1", actor_ref: PRIMARY_REF, outcome: "OK" }
    ]);
    expect(await disclosureRowOf(answerId)).toMatchObject({ writerPlannedRef: SECONDARY_REF, writerServedRef: SECONDARY_REF,
      writerFallback: false, serveStop: null });
  });

  it("writes no floor, and no row, for a run that FAILED before any label existed", async () => {
    const scenario = await executeResil01Scenario({
      label: "m5-first-call-money",
      primary: [judgementDouble("Primary M5 never-authored position")],
      secondary: [judgementDouble("Secondary M5 never-authored position")],
      primaryCostEnvelope: stopOnBodyCall({ ordinal: 1, code: "RUN_COST_ENVELOPE_MONEY_REACHED" }).build
    });
    expect(scenario.result).toBeNull();
    expect((scenario.error as TypedDomainError).code).toBe("RUN_CEILING_BELOW_FIRST_CALL");
    const rows = await database.pool.query("SELECT 1 FROM serve.serve_disclosure WHERE run_id=$1", [scenario.runId]);
    expect(rows.rowCount).toBe(0);
  });
});

/**
 * ENGINE MONEY RULE (spec §14.4.5), TASK M5 — the owner's and the operator's
 * READ of the record, over rows the production runner wrote. The route itself
 * (session, answer gate, closed 404) is proven over the real database in
 * tests/integration/story-api.test.ts.
 */
describe("Engine money rule M5 — the disclosure read over the runner's own rows", () => {
  async function askerOf(runId: string): Promise<string> {
    const asker = await database.pool.query<{ asker_id: string }>("SELECT asker_id FROM core.run WHERE run_id=$1", [runId]);
    return asker.rows[0]!.asker_id;
  }

  /** A DR-184 review catch-up version: what `prepareVersion` persists, and it runs no answer-writing step. */
  const catchUpVersion = (runId: string): Promise<number> => persistCatchUpVersion(database.pool, runId);

  const PRIMARY_MODEL = { maker: "primary-test-maker", model_id: "test-layer/primary-model", transport: "openai-compatible-http", provider_ref: PRIMARY_REF };
  const SECONDARY_MODEL = { maker: "secondary-test-maker", model_id: "test-layer/secondary-model", transport: "openai-compatible-http", provider_ref: SECONDARY_REF };

  it("reads the latest version that HAS a record — a catch-up version newer than it reads the one before — with each model named from its own calls", async () => {
    const primaryDebate = fullDebate("Primary M5 read fallback");
    const secondaryDebate = fullDebate("Secondary M5 read fallback");
    const scenario = await executeResil01Scenario({
      label: "m5-read-fallback",
      // The planned maker's writer call cannot be paid; it checks the healthy maker's draft.
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews, evaluatorSatisfied()],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews, resil01Composition],
      primaryCostEnvelope: moneySeam({ refuseServe: [1] }).build,
      secondaryCostEnvelope: moneySeam().build
    });
    const answerId = answerIdOf(scenario);
    const ownership = { ownerRef: null, legacyAskerId: await askerOf(scenario.runId) };
    const repository = new ServeDisclosureRepository(database.pool);
    const read = await repository.readLatestForAnswer({ answerId, ownership });
    expect(read?.row).toMatchObject({ answerId, answerVersion: 1, writerServedRef: SECONDARY_REF, writerFallback: true });
    // The planned maker never wrote the answer, but it judged points in this
    // run: its model is read from those calls; the served one from the round.
    const disclosure = AnswerDisclosureSchema.parse(buildAnswerDisclosure(read!));
    expect(disclosure).toEqual({
      answer_id: answerId,
      answer_version: 1,
      floor: null,
      floor_reason: null,
      writer: { planned_model: PRIMARY_MODEL, served_model: SECONDARY_MODEL, lower_cost: true },
      checker: { planned_model: PRIMARY_MODEL, served_model: PRIMARY_MODEL, lower_cost: false },
      checker_same_as_writer: false,
      digest: { compacted: false, points_left_out: 0 },
      cut_short: { arguing: null, answer_writing: null }
    });

    // DR-184: a review catch-up appends version 2, which runs no answer-writing
    // step and so has no record. The read returns version 1's.
    expect(await catchUpVersion(scenario.runId)).toBe(2);
    const latest = await database.pool.query<{ version: number }>(
      "SELECT max(answer_version) AS version FROM serve.answer WHERE answer_id=$1", [answerId]
    );
    expect(latest.rows[0]?.version).toBe(2);
    const versionTwo = await database.pool.query(
      "SELECT 1 FROM serve.serve_disclosure WHERE answer_id=$1 AND answer_version=2", [answerId]
    );
    expect(versionTwo.rowCount).toBe(0);
    expect(await repository.readLatestForAnswer({ answerId, ownership })).toEqual(read);

    // Anyone else reads nothing: another asker, an unknown owner, a doubled or
    // missing key, a malformed id.
    for (const foreign of [
      { ownerRef: null, legacyAskerId: `asker:someone-else-${randomUUID()}` },
      { ownerRef: randomUUID(), legacyAskerId: null },
      { ownerRef: randomUUID(), legacyAskerId: ownership.legacyAskerId },
      { ownerRef: null, legacyAskerId: null }
    ]) expect(await repository.readLatestForAnswer({ answerId, ownership: foreign })).toBeNull();
    expect(await repository.readLatestForAnswer({ answerId: "not-a-uuid", ownership })).toBeNull();

    // The operator reads the same record by the answer or by the run.
    expect(await repository.readLatestForOperator(answerId)).toEqual(read);
    expect(await repository.readLatestForOperator(scenario.runId)).toEqual(read);
    expect(await repository.readLatestForOperator(randomUUID())).toBeNull();
  });

  it("reads a floor answer's record: its floor, no roles, and what cut it short", async () => {
    const primaryDebate = fullDebate("Primary M5 read floor");
    const secondaryDebate = fullDebate("Secondary M5 read floor");
    const scenario = await executeResil01Scenario({
      label: "m5-read-floor",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      primaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build,
      secondaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build
    });
    const answerId = answerIdOf(scenario);
    const receipt = await labelledRoot(scenario.runId);
    const read = await new ServeDisclosureRepository(database.pool).readLatestForAnswer({
      answerId, ownership: { ownerRef: null, legacyAskerId: await askerOf(scenario.runId) }
    });
    expect(AnswerDisclosureSchema.parse(buildAnswerDisclosure(read!))).toEqual({
      answer_id: answerId,
      answer_version: 1,
      floor: { verdict_state: receipt.label, leading_node_id: receipt.servedNodeId, basis_incomplete: receipt.basisIncomplete },
      floor_reason: "ENVELOPE_EXHAUSTED",
      writer: null,
      checker: null,
      checker_same_as_writer: false,
      digest: { compacted: false, points_left_out: 0 },
      cut_short: { arguing: null, answer_writing: "MONEY" }
    });
    // Both planned makers judged points, so the record can still name them.
    expect(read?.models).toMatchObject({
      writerPlanned: { providerRef: PRIMARY_REF, maker: "primary-test-maker" }, writerServed: null, checkerServed: null
    });

    // The operator's command prints the same record, by the run's id, one fact per line.
    const printed: string[] = [];
    const refused: string[] = [];
    const repository = new ServeDisclosureRepository(database.pool);
    expect(await runServeDisclosureCli([scenario.runId], {
      stdout: (text) => printed.push(text), stderr: (text) => refused.push(text)
    }, async () => ({ read: (id) => repository.readLatestForOperator(id), close: async () => undefined }))).toBe(0);
    expect(refused).toEqual([]);
    const lines = printed.join("").split("\n");
    expect(lines).toEqual(expect.arrayContaining([
      `answer: ${answerId} (version 1)`,
      `run: ${scenario.runId}`,
      "answer: not written by a model; the floor stands in for it",
      `floor: ${receipt.label}, on the leading position ${receipt.servedNodeId}`,
      "floor reason: ENVELOPE_EXHAUSTED",
      `floor label basis: ${receipt.basisIncomplete
        ? "incomplete (derived without a margin or a disagreement measure)" : "complete"}`,
      `answer writer planned: primary-test-maker · test-layer/primary-model (${PRIMARY_REF})`,
      "answer writer used: none (no checked round was served)",
      "answer-writing cut short by: money",
      "digest the answer-writer read: rung 0, whole"
    ]));
  });
});

/**
 * M5 review (M1) — a DR-184 catch-up version may not move a floor. A floor
 * answer has no served number, so the number guard cannot see its label move;
 * `prepareVersion` re-derives the floor from its own propagation and the label
 * controls of the register version the floor's receipt names, and the catch-up
 * refuses a version that would move it. The guard, the re-derivation's move
 * cases and the refusal before persisting are unit rows
 * (tests/unit/dr184-catch-up.test.ts, tests/unit/m5-serve-floor.test.ts); here
 * the re-derivation reproduces the runner's own floor over real rows.
 */
describe("Engine money rule M5 review — a catch-up version re-derives the floor it would carry", () => {
  /** A register version holding the sealed algorithm rows — the verdict-label family among them — as a deployment publishes them. */
  async function labelRegisterVersion(): Promise<number> {
    await persistBootstrapRegister(database.pool, await loadBootstrapRegister());
    const rows = buildAlgorithmRegisterRows({
      deploymentSourceRef: "test-layer:M5-review",
      synthesizerRoleRef: PRIMARY_REF,
      evaluatorRoleRef: PRIMARY_REF,
      providerFamilies: [{ familyRef: "test-layer:family", providerRefs: [PRIMARY_REF, SECONDARY_REF] }]
    }).map((row) => registerFixtureRow(row.rowKey, row.value, row.sourceRef));
    const keys = new Set(rows.map((row) => row.rowKey));
    for (const key of ALGORITHM_REGISTER_ROW_FAMILIES.verdictLabel) expect(keys.has(key)).toBe(true);
    const receipt = await publishReplacementRegisterFixture(
      database.pool, parseRegisterVersionText("1"), rows, `test-layer:M5-review:${randomUUID()}`
    );
    return registerVersionToSafeLegacyNumber(receipt.registerVersion);
  }

  function catchUpDependencies() {
    const settings = runnerSettings();
    return createPostgresReviewCatchUpDependencies({
      pool: database.pool,
      reviewers: [],
      scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
      propagationContractHash: settings.propagationContractHash,
      propagationNumberKind: settings.propagationNumberKind,
      propagationProducer: settings.propagationProducer,
      judgementSelectionRule: { ...settings.judgementPolicy!.selectionRule },
      compositionBudget: settings.servePolicy!.compositionBudgets.low
    });
  }

  it("re-derives the same floor — the same leading position and label — when nothing it rests on moved", async () => {
    const registerVersion = await labelRegisterVersion();
    const primaryDebate = fullDebate("Primary M5 review floor stays");
    const secondaryDebate = fullDebate("Secondary M5 review floor stays");
    const scenario = await executeResil01Scenario({
      label: "m5-review-floor-stays",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      primaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build,
      secondaryCostEnvelope: moneySeam({ refuseServe: "ALL" }).build,
      settings: { verdictLabelPolicy: { ...runnerSettings().verdictLabelPolicy!, registerVersion } }
    });
    const answerId = answerIdOf(scenario);
    const receipt = await labelledRoot(scenario.runId);
    const candidate = await catchUpDependencies().prepareVersion({ runId: scenario.runId, answerId, fromVersion: 1 });
    expect(candidate.floorBefore).toEqual({ leadingNodeId: receipt.servedNodeId, verdictState: receipt.label });
    expect(candidate.floorAfter).toEqual(candidate.floorBefore);
    expect(catchUpFloorWouldMove(candidate.floorBefore, candidate.floorAfter)).toBe(false);
  });

  it("leaves a served answer's catch-up to the number guard: it has no floor to re-derive", async () => {
    const primaryDebate = fullDebate("Primary M5 review served");
    const secondaryDebate = fullDebate("Secondary M5 review served");
    const scenario = await executeResil01Scenario({
      label: "m5-review-served-no-floor",
      primary: [...primaryDebate.judgements, ...primaryDebate.reviews, resil01Composition, evaluatorSatisfied()],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews]
    });
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    const candidate = await catchUpDependencies().prepareVersion({
      runId: scenario.runId, answerId: answerIdOf(scenario), fromVersion: 1
    });
    expect(candidate).toMatchObject({ floorBefore: null, floorAfter: null });
  });
});

/**
 * M5 review (M3) — the operator's report reads through a READ-ONLY connection
 * and, in production, only as the runner's own principal. Over the embedded
 * database's own connection (not the runner principal).
 */
describe("Engine money rule M5 review — the operator report's connection", () => {
  it("opens read-only: a write through the report's connection is refused by the database", async () => {
    const reader = await openServeDisclosureReader(database.connectionString, false);
    try {
      await expect(reader.read(randomUUID())).resolves.toBeNull();
    } finally {
      await reader.close();
    }
    // The same opening, with its pool in hand, refuses a write.
    const { createPool } = await import("@debateai/db");
    const pool = createPool(database.connectionString, { max: 1 });
    pool.on("connect", (client) => { client.query("SET default_transaction_read_only = on").catch(() => undefined); });
    try {
      await expect(pool.query("CREATE TEMP TABLE m5_review_write_probe (x int)"))
        .rejects.toMatchObject({ code: "25006" });
    } finally {
      await pool.end();
    }
  });

  it("refuses, in production, a connection that is not the runner's principal", async () => {
    await expect(openServeDisclosureReader(database.connectionString, true))
      .rejects.toThrowError(/^SERVE_DISCLOSURE_PRINCIPAL_INVALID$/u);
  });
});

describe("TERM-01 micro-round — run-scoped instrument-certification facts (Grok advisory 1)", () => {
  it("never attributes another run's instrument certifications to the completing run", async () => {
    const targetRunId = await createRun("term01-instrument-scope-target");
    const leakSourceRunId = await createRun("term01-instrument-scope-leak-source");
    const ledger = new LedgerRepository(database.pool);
    await ledger.appendRawArtifact({
      artifactId: "00000000-0000-4000-8000-0000000000a1",
      attemptId: "00000000-0000-4000-8000-0000000000a2",
      runId: leakSourceRunId,
      providerRef: "provider:test",
      provider: "test-layer-http",
      model: "fixture/model",
      maker: "fixture",
      modelVersion: "fixture-version",
      rawText: "instrument fixture artifact",
      metadata: {},
      parseStatus: "UNPARSED",
      inputHash: "1".repeat(64),
      contractHash: "2".repeat(64),
      contentHash: "3".repeat(64)
    });
    const nodeId = await new GraphRepository(database.pool).withGraphWrite(leakSourceRunId, (writer) => writer.addNode({
      runId: leakSourceRunId,
      statementText: "An instrumented statement",
      claimType: "unknown",
      parentNodeId: null,
      childKind: null,
      siblingOrdinal: 0,
      generationStatus: "complete",
      pathStatus: "active",
      explorationDecision: "continue",
      provenanceRef: "00000000-0000-4000-8000-0000000000a1",
      wayOfKnowing: "RAN",
      locator: null,
      valueLaden: false
    }));
    const gateway = await ledger.append({
      runId: leakSourceRunId,
      attemptId: "00000000-0000-4000-8000-0000000000a3",
      actionKind: "MODEL_CALL",
      callSiteKey: "INSTRUMENT:fixture",
      subjectItemId: nodeId,
      stanceAtAction: "UNASSIGNED",
      outcome: "OK",
      actorRef: "test-layer:instrument",
      inputHash: "4".repeat(64),
      contractHash: "5".repeat(64),
      rawArtifactRef: "00000000-0000-4000-8000-0000000000a1",
      startedAt: new Date(),
      finishedAt: new Date()
    });
    const probeIds = {
      positive: "00000000-0000-4000-8000-0000000000b1",
      negative: "00000000-0000-4000-8000-0000000000b2"
    } as const;
    for (const [polarity, observed, probeId] of [
      ["POSITIVE", "POSITIVE", probeIds.positive],
      ["NEGATIVE", "NEGATIVE", probeIds.negative]
    ] as const) {
      await database.pool.query(
        `INSERT INTO evidence.probe_capture (
           probe_capture_id, run_id, node_id, gateway_ledger_entry_ref, raw_artifact_ref,
           instrument_ref, expected_polarity, observed_outcome, observation, at_seq
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb, ledger.allocate_sequence())`,
        [
          probeId, leakSourceRunId, nodeId, gateway.ledgerEntryId,
          "00000000-0000-4000-8000-0000000000a1", "fixture:instrument",
          polarity, observed, JSON.stringify({ fixture: true })
        ]
      );
    }
    await database.pool.query(
      `INSERT INTO evidence.instrument_certification (
         run_id, instrument_ref, positive_probe_capture_ref, negative_probe_capture_ref, outcome, at_seq
       ) VALUES ($1,$2,$3,$4,'CERTIFIED', ledger.allocate_sequence())`,
      [leakSourceRunId, "fixture:instrument", probeIds.positive, probeIds.negative]
    );
    const leakSourceFacts = await readTerminalRecordedFacts(database.pool, leakSourceRunId);
    expect(leakSourceFacts.research.instrumentCertificationCount).toBe(1);
    const targetFacts = await readTerminalRecordedFacts(database.pool, targetRunId);
    expect(targetFacts.research.instrumentCertificationCount).toBe(0);
  });
});

describe("TERM-01 rework 2 — the composer organ is told the ruled reasoning-answer segment contract", () => {
  // The S04 judge-prompt defect class on the COMPOSER organ (live ceremony 4):
  // the serve gate (packages/serve/src/index.ts:502) is byte-strict — a
  // reasoning-only answer MUST arrive as segments[0]=hypothesis and
  // segments[1]=research plan — but the composer system prompt never declared
  // that contract, so the live model returned fewer segments. The double below
  // behaves exactly like the live model: it returns the observed
  // under-segmented shape UNLESS the system prompt declares the contract.
  const reasoningContractFragments = [
    // T9/J23: the prompt now names the DIGEST nodes a segment cites, because
    // the citable set follows the digest. The fragment tracks the stable
    // clause so the test keeps proving that the contract is DECLARED.
    // Answer writer v3 (serve.synthesizer.v3, register 12): the clause now asks
    // for the provisional answer, said to be not yet settled, then what evidence
    // would settle it; v1's "hypothesis" and "research plan" words are history.
    // Answer writer v4 (serve.synthesizer.v4, owner-approved wording, 2026-10-15):
    // the first segment says, in natural words of the question's language, that the
    // answer may still change, and the second what evidence would decide it; v3's
    // "not yet settled" / "would settle it" are history.
    "rest on reasoning alone",
    "return two segments in order",
    "the first gives the provisional answer and says plainly, in natural words of the question's language, that it may still change",
    "the second says what evidence would decide it",
    "Write both as ordinary sentences in that language, never as a translation of these instructions."
  ] as const;

  async function startContractAwareProviderDouble(): Promise<{
    readonly endpoint: string;
    composerSystemPrompt(): string;
    composerCalls(): number;
    stop(): Promise<void>;
  }> {
    let composerSystemPrompt = "";
    let composerCalls = 0;
    const server: Server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = wirePacket(Buffer.concat(chunks).toString("utf8"));
        const system = body.messages.find((message) => message.role === "system")?.content ?? "";
        // RUN1 round 4: every packet on this wire carries the frame, and the
        // frame names its prompt CONTRACT. The double dispatches on that id —
        // never on the opening words of the system message, which is the
        // owners' editable instruction slot. Round 3 had repaired the judge
        // branch that way and left the composer branch on
        // `system.startsWith("Return only JSON with a segments array")`: the
        // synthesizer's system message opens with SYNTHESIZER_INSTRUCTIONS
        // now, so that branch routed nothing, `composerCalls` stayed 0 and the
        // case below could never pass.
        // The new grading always tells the length, so the writer and the checker ask under their length variants
        // (`serve.synthesizer.length.v3`, `serve.evaluator.length.v1`): today's instructions plus one length sentence.
        const { contractId } = readFramedMaterial(body);
        let content: string;
        // A judge LEG is `judge.<leg>.<claimType>[.length].v1`; the review and the panel
        // carry their own ids and neither occurs in this one-maker, depth-1 run.
        if (JUDGE_LEG_KINDS.some((leg) => contractId.startsWith(`judge.${leg}.`))) {
          content = JSON.stringify({
            statement: "A reasoning-only provisional answer.", way_of_knowing: "REASONING",
            locator: null, restatement_text: "A reasoning-only provisional answer.",
            restatement_status: "PASS", value_laden: false,
            steelman: { summary: "Strongest version.", fidelity: 0.72 },
            critic: { summary: "Plausible counter.", counterargumentStrength: 0.28, basis: "PLAUSIBLE_COUNTER" },
            evidence: { quality: 0.72, relevance: 0.72 },
            context: { fit: 0.72, ambiguityFlags: [] },
            fallacy: { severity: 0.28, fatalFlags: [] }
          });
        } else if (contractId === SYNTHESIZER_LENGTH_CONTRACT_ID) {
          composerSystemPrompt = system;
          const contractDeclared = reasoningContractFragments.every((fragment) => system.includes(fragment));
          composerCalls += 1;
          content = composerCalls === 1
            ? JSON.stringify({ segments: "test-layer schema rejection" })
            : contractDeclared
            ? JSON.stringify({ segments: [
                { segment_id: "segment:hypothesis", text: "Hypothesis: the reasoning answer holds provisionally.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
                { segment_id: "segment:research-plan", text: "Research plan: gather independent evidence that could lift or defeat the hypothesis.", node_refs: [], served_number_refs: [] }
              ] })
            // The live ceremony-4 observation: one verdict segment only.
            : JSON.stringify({ segments: [
                { segment_id: "segment:verdict", text: "A reasoning-only provisional answer.", node_refs: ["primary"], served_number_refs: ["number:final-strength"] }
              ] });
        } else if (contractId === EVALUATOR_LENGTH_CONTRACT_ID) {
          // T9: the CONFORMANCE and post-compose-R9 prompts no longer exist on
          // the serve path; the EVALUATOR's is the only non-composer prompt a
          // served run can produce, and it is matched by its own contract id
          // rather than by falling through to a retired organ's shape.
          content = evaluatorSatisfied();
        } else {
          // Any other contract is a call this double was not written for: a
          // loud 500 with a typed code, never a misrouted answer.
          response.writeHead(500, { "content-type": "application/json" })
            .end(JSON.stringify({ error: "COMPOSER_CONTRACT_DOUBLE_UNCLASSIFIED_CALL" }));
          return;
        }
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          id: "composer-contract-double", model: "test-layer/model",
          choices: [{ message: { content } }]
        }));
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("TEST_PROVIDER_ADDRESS_FAILED");
    return {
      endpoint: `http://127.0.0.1:${address.port}`,
      composerSystemPrompt: () => composerSystemPrompt,
      composerCalls: () => composerCalls,
      async stop() {
        server.close();
        await once(server, "close");
      }
    };
  }

  it("declares the reasoning-only segment contract and settles the answer as hypothesis + research plan", async () => {
    const provider = await startContractAwareProviderDouble();
    try {
      const work = await createRunnerWork("term01-composer-reasoning-contract");
      const settings = runnerSettings();
      const result = await runnerWithEndpoint(provider.endpoint, {
        ...settings,
        // The SYNTHESIZER's attempt budget is its own sealed row.
        synthesisRolePolicy: {
          ...settings.synthesisRolePolicy,
          synthesizerBound: { ...settings.synthesisRolePolicy.synthesizerBound, maxAttempts: 2 }
        }
      }).executeWorkItem(work.workItemId);
      expect(result.kind).toBe("COMPLETED");
      expect(provider.composerCalls()).toBe(2);
      expect(reasoningContractFragments.every((fragment) => provider.composerSystemPrompt().includes(fragment)))
        .toBe(true);
      /**
       * T13 (S08) / J25 — the WHOLE tuple, on the PERSISTED row.
       *
       * The goal's T13 asks for an all-reasoned run that yields DOWNGRADED,
       * the hypothesis form, both synthesizer-written segments, AND the label
       * and band still shown. A unit assertion on `runServeGateChain`'s return
       * value cannot see the last of those: the gate result carries no verdict
       * state, so the label only exists once the runner attaches
       * `verdictLabelBasis` and `ServeRepository.persist` derives
       * `answer.verdict_state` from it. This query is the only place the full
       * co-occurrence is observable, and J25 says a disclosure is proved where
       * a reader of the served answer can see it.
       *
       * `verdict_state` is the LABEL. `band_ceiling.label` is the ceiling's
       * name and is a different thing (codex r2 B2) - both are asserted.
       */
      const answer = await database.pool.query<{
        terminal: string;
        answer_form: { kind: string; hypothesis: string; researchPlan: string };
        verdict_state: string | null;
        verdict_unavailable: unknown;
        confidence_band: string | null;
        band_ceiling: { basis: Record<string, number> } | null;
      }>(
        `SELECT answer.terminal, answer.answer_form, answer.verdict_state,
                answer.verdict_unavailable, answer.confidence_band, answer.band_ceiling
         FROM serve.answer AS answer
         JOIN core.work_item AS work ON work.settled_artifact_ref = answer.answer_id
         WHERE work.work_item_id = $1`,
        [work.workItemId]
      );
      expect(answer.rows[0]?.terminal).toBe("DOWNGRADED");
      expect(answer.rows[0]?.answer_form).toEqual({
        kind: "HYPOTHESIS_WITH_RESEARCH_PLAN",
        hypothesis: "Hypothesis: the reasoning answer holds provisionally.",
        researchPlan: "Research plan: gather independent evidence that could lift or defeat the hypothesis."
      });
      // The LABEL is still shown on a downgraded answer. A regression at the
      // attachment or persistence boundary lands here as a null verdict_state
      // with a populated verdict_unavailable, which the gate-result assertions
      // above cannot see.
      expect(answer.rows[0]?.verdict_state).toBe("CONTESTED");
      expect(answer.rows[0]?.verdict_unavailable).toBeNull();
      // The BAND is still shown, and it is the mono-lineage cap of the sealed
      // candidate band - read from the same sealed rows the run used, never a
      // band literal.
      const cappedBand = applySingleLineageBandCap(
        settings.servePolicy!.candidateConfidenceBand,
        settings.servePolicy!.bandCeiling
      );
      expect(cappedBand).not.toBe(settings.servePolicy!.candidateConfidenceBand);
      expect(answer.rows[0]?.confidence_band).toBe(cappedBand);
      // T12: the basis the band was decided on is the CITED set - one reasoned
      // node, the only node the two segments cite.
      expect(answer.rows[0]?.band_ceiling?.basis).toEqual({ LOOKED_UP: 0, RAN: 0, REASONING: 1 });
      const composerAttempts = await database.pool.query<{ outcome: string; parse_status: string }>(
        `SELECT entry.outcome, artifact.parse_status
         FROM ledger.ledger_entry AS entry
         JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref
         WHERE entry.run_id = $1 AND entry.call_site_key LIKE 'COMPOSER:%'
         ORDER BY entry.sequence`,
        [work.runId]
      );
      expect(composerAttempts.rows).toEqual([
        { outcome: "FAILED", parse_status: "SCHEMA_FAILED" },
        { outcome: "OK", parse_status: "PARSED" }
      ]);
    } finally { await provider.stop(); }
  });
});

/**
 * T10 + T11 (goal 188-221; rulings S6-1, S6-3, S7-1 + confirm-items 4/6) — the
 * PRODUCTION seam, not a hand-composed chain.
 *
 * Both cases below drive the real `WalkingSkeletonRunner` with doubles only at
 * the provider boundary, so they pin the wires a component test cannot see: the
 * runner's served-root selection, the margin it writes to the propagation
 * receipt, the label it derives from those numbers before composition, and the
 * disclosure the served answer carries.
 */
describe("T10/T11 · the served root and its label, through the production runner", () => {
  const servedRunResponses = (statement: string, fidelity: number): readonly string[] => [
    judgementDouble(statement, fidelity),
    JSON.stringify({ segments: [
      { segment_id: "segment:verdict", text: statement, node_refs: ["primary"], served_number_refs: ["number:final-strength"] },
      { segment_id: "segment:research", text: "Check an independent source.", node_refs: [], served_number_refs: [] }
    ] }),
    // T9: the two retired organs (per-segment CONFORMANCE, post-compose R9)
    // are one EVALUATOR call now, and a satisfied evaluator ends the loop in
    // round 1 — so the serve path is exactly two model calls, not four.
    JSON.stringify({
      satisfied: true,
      objection: null,
      criteria: {
        fairness_to_losers: true,
        statement_label_agreement: true,
        no_overstatement: true,
        restatement: true,
        citation_tracing: true
      }
    })
  ];

  /**
   * confirm-item 6, goal 200-203. A mono-maker run has ONE root, so no margin
   * exists, and its panel is a single voice, so no dispersion exists. The label
   * is CONTESTED and the answer SAYS SO — a solo voice can never print
   * SUPPORTED, however confident the judgement it produced.
   */
  it("T11 the mono-maker path serves CONTESTED with the LABEL-BASIS-INCOMPLETE disclosure", async () => {
    const question = `t11-mono-maker-label-${digitsOnlyId()}`;
    // The older grading's own rule: its label ladder (the new grading's label is the comparing judges' count).
    const work = await createRunnerWork(question, OLDER_GRADING);
    // Fidelity 0.95 — the most confident judgement the double can give. If the
    // ladder consulted confidence instead of BASIS, this would print SUPPORTED.
    const provider = await startProviderDouble([...servedRunResponses("A solo maker's confident position.", 0.95)]);
    try {
      const result = await runnerWithEndpoint(provider.endpoint).executeWorkItem(work.workItemId);
      expect(result.kind).toBe("COMPLETED");
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");

      const projection = await new ServeRepository(database.pool).readAnswerProjection(
        result.answerId, `asker:${question}`
      );
      // A served number exists — so a label was really derived, not skipped.
      expect(projection?.number_slots.some((slot) => slot.status === "PRESENT")).toBe(true);
      expect(projection?.verdict_state).toBe("CONTESTED");
      expect(projection?.verdict_unavailable).toBeNull();
      expect(projection?.condition_marks).toContain("LABEL-BASIS-INCOMPLETE");
      expect(projection?.condition_mark_records).toContainEqual(expect.objectContaining({
        mark: "LABEL-BASIS-INCOMPLETE",
        scope: "answer",
        served_root_rule: null
      }));
      const disclosure = projection?.condition_mark_records
        .find((record) => record.mark === "LABEL-BASIS-INCOMPLETE");
      // The disclosure names BOTH absent limbs: one root, one voice.
      expect(disclosure?.reason).toContain("no runner-up root exists");
      expect(disclosure?.reason).toContain("fewer than two parseable judgements");

      // The receipt carries the same decision the answer was labelled from.
      const receipt = await database.pool.query<{ served_root_selection: Record<string, unknown> | null }>(
        `SELECT propagation.served_root_selection
           FROM ledger.propagation_run AS propagation
          WHERE propagation.run_id = $1
          ORDER BY propagation.at_seq DESC
          LIMIT 1`,
        [work.runId]
      );
      const selection = receipt.rows[0]?.served_root_selection;
      expect(selection).toMatchObject({
        rule: "max-propagated-strength-lexicographic-tiebreak",
        runnerUp: null,
        margin: { kind: "ABSENT", reason: "SINGLE_SERVABLE_ROOT" },
        tiebreak: "NOT_APPLIED",
        candidateCount: 1,
        verdictLabel: { label: "CONTESTED", rung: 0, trigger: "BASIS_INCOMPLETE" }
      });
    } finally { await provider.stop(); }
  });

  /**
   * Global DoD, goal 39-40: "every new policy value lives in sealed register
   * rows; missing rows fail loudly". The label reads gamma, the two cuts and the
   * disagreement threshold from T16's rows, so a deployment that never sealed
   * the family must STOP — not fall back to a value this code chose. The stop is
   * BEFORE any answer is written, on the same footing as J12's panel stop.
   */
  it("T11 stops loudly instead of labelling when the sealed verdict-label family is missing", async () => {
    const question = `t11-unsealed-verdict-family-${digitsOnlyId()}`;
    const work = await createRunnerWork(question);
    const provider = await startProviderDouble([...servedRunResponses("An unlabellable position.", 0.8)]);
    const { verdictLabelPolicy: _omitted, ...settingsWithoutVerdictLabelPolicy } = runnerSettings();
    try {
      await expect(
        runnerWithEndpoint(provider.endpoint, settingsWithoutVerdictLabelPolicy).executeWorkItem(work.workItemId)
      ).rejects.toMatchObject({ code: "VERDICT_LABEL_CONTROLS_UNRESOLVED" });

      // Nothing was served: the run refused rather than serving an unlabelled
      // or default-labelled answer.
      const answers = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM serve.answer WHERE run_id=$1", [work.runId]
      );
      expect(answers.rows[0]?.count).toBe("0");
      // S06 B1 (codex r1): the refusal must land BEFORE the run spends anything.
      // Stopping after judgement and propagation still refuses honestly, but it
      // bills a deployment for a run it was always going to reject — so the gate
      // sits at claim time, on the same footing as J12's panel-weighting stop.
      expect(provider.calls()).toBe(0);
      const modelCalls = await database.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ledger.ledger_entry
          WHERE run_id=$1 AND action_kind='MODEL_CALL'`, [work.runId]
      );
      expect(modelCalls.rows[0]?.count).toBe("0");
    } finally { await provider.stop(); }
  });

  /**
   * J24 discriminator (2) / codex r1 B1 — a sealed ref naming a provider this
   * deployment never configured is refused BEFORE the work item is claimed.
   * The family being syntactically present is not the same as its refs being
   * resolvable, and the r1 filing only checked the former.
   */
  it("T9/J24 refuses an unconfigured sealed role ref before claiming, and names the role", async () => {
    const question = `t09-role-ref-unconfigured-${digitsOnlyId()}`;
    const work = await createRunnerWork(question);
    const provider = await startProviderDouble([...servedRunResponses("Never synthesized.", 0.8)]);
    const settings = runnerSettings();
    const unconfigured: WalkingSkeletonSettings = {
      ...settings,
      synthesisRolePolicy: {
        ...settings.synthesisRolePolicy!,
        evaluatorRoleRef: "provider:never-configured-on-this-deployment"
      }
    };
    try {
      await expect(
        runnerWithEndpoint(provider.endpoint, unconfigured).executeWorkItem(work.workItemId)
      ).rejects.toMatchObject({ code: "SYNTHESIS_ROLE_PROVIDER_UNRESOLVED" });

      // Nothing claimed, nothing spent: the work item is untouched.
      const state = await database.pool.query<{ state: string; settled_artifact_ref: string | null }>(
        "SELECT state, settled_artifact_ref FROM core.work_item WHERE work_item_id=$1", [work.workItemId]
      );
      expect(state.rows[0]).toMatchObject({ state: "READY", settled_artifact_ref: null });
      expect(provider.calls()).toBe(0);
      const answers = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM serve.answer WHERE run_id=$1", [work.runId]
      );
      expect(answers.rows[0]?.count).toBe("0");
    } finally { await provider.stop(); }
  });

  /**
   * J24 discriminator (3) / codex r1 B1 — the sealed ref IS configured, but
   * claim-time probing found its provider absent. The r1 filing dropped it from
   * the healthy set and then looked the role up in the UNFILTERED set, so the
   * run called an already-absent provider and recorded the result as an
   * ordinary transport death. It must refuse instead, without substituting the
   * still-healthy maker, and leave a durable event naming the ROLE (J25).
   *
   * ENGINE MONEY RULE, TASK M3 (spec §14.4.2): J24 now has ONE exception — a
   * disclosed substitution for COST, when the planned maker's answer-writing
   * call is refused for money ("Engine money rule M3 …" below). This case pins
   * that the exception is exactly that wide: an absent role provider is not a
   * money refusal, so the run still refuses at claim, even with the price map
   * wired and a cheaper healthy maker right there, and nothing is served,
   * spent or disclosed.
   */
  it("T9/J24 refuses when a configured sealed role provider is absent at claim, and never substitutes the healthy maker for absence, even with the cost fallback wired (its money half: \"Engine money rule M3\")", async () => {
    const absentRolePrimary = await startProviderDouble([]);
    const healthySecondary = await startProviderDouble([
      judgementDouble("The healthy maker would have authored this", 0.4),
      resil01Composition,
      evaluatorSatisfied()
    ]);
    try {
      const question = `t09-role-absent-at-claim-${digitsOnlyId()}`;
      const panel = fixtureDiscoveredPanel(2);
      const primaryMember = panel[0]!;
      const secondaryMember = panel[1]!;
      const runId = await new RunRepository(database.pool).startRun({
        questionLine: question,
        principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
        sessionId: `session:${question}`,
        callerScope: "ASKER",
        asOf: new Date("2026-08-07T00:00:00.000Z"),
        askerRiskTier: "casual",
        effectiveRiskTier: "casual",
        tierSource: "ASKER",
        tierProvenanceRef: `asker-declaration:${question}`,
        compositionBudgetTier: "low",
        depthParams: { depth: 1 },
        discoveredPanel: panel,
        strangerSampleRate: 1,
        envelopeBasis: fixtureReceipt(10, 2, 1),
        registerVersion: 1,
        batteryVersion: "s00",
        batteryRows
      });
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
      });
      const settings = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: absentRolePrimary.endpoint, model: "test-layer/primary-model", maker: "primary-test-maker"
      }), {
        ...settings,
        maker: "primary-test-maker",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: healthySecondary.endpoint,
            model: "test-layer/secondary-model",
            maker: "secondary-test-maker"
          }),
          providerRef: secondaryMember.provider_ref,
          maker: secondaryMember.maker
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
        // Only the ROLE's provider is absent; the other maker stays healthy, so
        // the run could have continued — which is exactly the substitution J24
        // forbids.
        claimTimeProbe: async (member) => member.provider_ref === primaryMember.provider_ref
          ? { state: "ABSENT", modelId: null, failureCode: "CLAIM_PROVIDER_ABSENT" }
          : { state: "HEALTHY", modelId: member.model_id, failureCode: null },
        // Task M3: the cost fallback is wired, with the healthy maker the
        // cheaper one. It still may not stand in for an ABSENT provider.
        providerPrices: new Map([
          [primaryMember.provider_ref, { inputMicrosPerMillionTokens: 9_000_000, outputMicrosPerMillionTokens: 9_000_000 }],
          [secondaryMember.provider_ref, { inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 }]
        ])
      });

      await expect(runner.executeWorkItem(workItemId))
        .rejects.toMatchObject({ code: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM" });

      // NO substitution: the healthy secondary was never asked to synthesize.
      expect(healthySecondary.calls()).toBe(0);
      expect(absentRolePrimary.calls()).toBe(0);
      const answers = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM serve.answer WHERE run_id=$1", [runId]
      );
      expect(answers.rows[0]?.count).toBe("0");
      // Task M3: and nothing to disclose — no answer, so no owner-side row.
      const disclosures = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM serve.serve_disclosure WHERE run_id=$1", [runId]
      );
      expect(disclosures.rows[0]?.count).toBe("0");

      // J25: the disclosure is DURABLE and names the role, so a reader of the
      // run sees why it stopped. Both live-event surfaces render this kind.
      const events = await database.pool.query<{ value_json: { state: string; call_site_key: string } }>(
        `SELECT value_json FROM core.run_progress_event
          WHERE run_id=$1 AND kind='ledger.could_not_do'`, [runId]
      );
      expect(events.rows).toHaveLength(1);
      expect(events.rows[0]?.value_json.state).toBe("SYNTHESIS_ROLE_PROVIDER_ABSENT");
      expect(events.rows[0]?.value_json.call_site_key)
        .toBe(`SYNTHESIZER:${primaryMember.provider_ref}`);
      // J26(c): the refusal's OWN shape. It states the role and why the provider
      // was not claim-eligible, and it states NO measurement it did not take —
      // there is no hold_ms/attempts_spent/planned_leg_count to read as zero.
      expect(events.rows[0]?.value_json).toEqual({
        state: "SYNTHESIS_ROLE_PROVIDER_ABSENT",
        call_site_key: `SYNTHESIZER:${primaryMember.provider_ref}`,
        role_ref: primaryMember.provider_ref,
        role: "SYNTHESIZER",
        absent_failure_code: "CLAIM_PROVIDER_ABSENT"
      });

      // J26(b) / J25: the PERSISTED terminal state, not the thrown error. The
      // item is never released or re-queued — only a deployment change can fix
      // a sealed identity that is absent.
      const item = await database.pool.query<{
        state: string; terminal_reason: string | null; claimed_by: string | null;
      }>(
        "SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1",
        [workItemId]
      );
      expect(item.rows[0]).toEqual({
        state: "FAILED",
        terminal_reason: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:SYNTHESIZER",
        claimed_by: null
      });
    } finally {
      await healthySecondary.stop();
      await absentRolePrimary.stop();
    }
  });

  it.each(["HEALTHY", "ABSENT", "MISSING_PROBE"] as const)(
    "keeps a sealed synthesis provider outside the debate panel separate: %s",
    async (state) => {
      const work = await createRunnerWork(`separate-synthesis-${state}-${digitsOnlyId()}`);
      const author = await startProviderDouble([judgementDouble("A single panel author's position", 0.4)]);
      const synthesis = await startProviderDouble([resil01Composition, evaluatorSatisfied()]);
      const roleRef = "provider:test-layer:secondary";
      const probes: string[] = [];
      try {
        const settings = runnerSettings();
        const runner = runnerWithEndpoint(author.endpoint, {
          ...settings,
          scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
          additionalMakers: [{
            provider: createPostgresProviderGateway(runnerPool, {
              endpoint: synthesis.endpoint, model: "test-layer/synthesis-model", maker: "synthesis-only"
            }),
            providerRef: roleRef, maker: "synthesis-only"
          }],
          synthesisRolePolicy: {
            ...settings.synthesisRolePolicy,
            synthesizerRoleRef: roleRef, evaluatorRoleRef: roleRef
          },
          ...(state === "MISSING_PROBE" ? {} : {
            claimTimeSynthesisRoleProbe: async (providerRef: string) => {
              probes.push(providerRef);
              return state === "HEALTHY"
                ? { state: "HEALTHY" as const, modelId: "test-layer/synthesis-model", failureCode: null }
                : { state: "ABSENT" as const, modelId: null, failureCode: "CLAIM_PROVIDER_ABSENT" };
            }
          })
        });
        if (state === "HEALTHY") {
          await expect(runner.executeWorkItem(work.workItemId)).resolves.toMatchObject({ kind: "COMPLETED" });
          expect(author.calls()).toBe(1);
          expect(synthesis.calls()).toBe(2);
          // The shared synthesis/evaluator identity is probed once; it authors no panel roots.
          expect(probes).toEqual([roleRef]);
          const frozen = await new RunRepository(database.pool).readFrozenHead(work.runId);
          expect(frozen.discoveredPanel.map((member) => member.provider_ref)).toEqual([settings.providerRef]);
        } else {
          await expect(runner.executeWorkItem(work.workItemId))
            .rejects.toMatchObject({ code: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM" });
          expect(author.calls()).toBe(0);
          expect(synthesis.calls()).toBe(0);
          expect(probes).toEqual(state === "MISSING_PROBE" ? [] : [roleRef]);
          const item = await database.pool.query("SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [work.workItemId]);
          expect(item.rows[0]).toEqual({ state: "FAILED", terminal_reason: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:SYNTHESIZER" });
        }
      } finally {
        await author.stop();
        await synthesis.stop();
      }
    }
  );

  /**
   * codex r2 B2 / J29 — a round reference must RESOLVE, and resolve INSIDE THIS
   * RUN. The foreign key already refuses `artifact:ghost` (it resolves to
   * nothing); what a foreign key cannot see is a reference to a real artifact
   * belonging to a DIFFERENT run, which is why `persist` proves run membership
   * before the answer transaction commits.
   */
  it("T9/J29 refuses a round reference that is not the producer's artifact", async () => {
    // A run with a JUDGE artifact and NO answer yet, so the same-run
    // wrong-producer case can be persisted without colliding with an existing
    // answer. codex r3 B2: run identity alone let exactly this artifact through
    // as both the candidate and the verdict reference.
    const question = `t09-wrong-producer-${digitsOnlyId()}`;
    // Activation-free, for the reason codex r4 B2 gave: with `createRun`'s full
    // battery, removing the guard under a mutant lets `persist` reach its
    // TERMINAL progress event and die on `core.reject_terminal_with_wait`
    // (23514 WAIT_DRAIN_REQUIRED) instead of on the assertion below. That is
    // how R5M1/R5M2 were miscredited, and rebuilding the arms without also
    // rebuilding this fixture reproduced it exactly (mutants B1M2/B1M3, first
    // pass).
    const runId = await new RunRepository(database.pool).startRun({
      questionLine: question, principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
      sessionId: `session:${question}`, callerScope: "ASKER",
      asOf: new Date("2026-08-07T00:00:00.000Z"), askerRiskTier: "casual",
      effectiveRiskTier: "casual", tierSource: "ASKER",
      tierProvenanceRef: `asker-declaration:${question}`, compositionBudgetTier: "low",
      depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1,
      envelopeBasis: fixtureReceipt(90, 1, 1),
      registerVersion: 1, batteryVersion: "s00", batteryRows: []
    });
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
    });
    const ledger = new LedgerRepository(database.pool);
    const judgeArtifactId = randomUUID();
    const attemptId = randomUUID();
    await ledger.appendRawArtifact({
      artifactId: judgeArtifactId, attemptId, runId,
      providerRef: "provider:test-layer", provider: "test", model: "model/test-layer",
      maker: "test-layer", modelVersion: "v1",
      rawText: JSON.stringify({ judge: question }), metadata: {}, parseStatus: "PARSED",
      inputHash: "8".repeat(64), contractHash: "9".repeat(64), contentHash: "a".repeat(64)
    });
    const now = new Date();
    await ledger.append({
      runId, attemptId, actionKind: "MODEL_CALL", callSiteKey: "JUDGE",
      subjectItemId: workItemId, stanceAtAction: "UNASSIGNED", outcome: "OK",
      actorRef: "provider:test-layer", inputHash: "input:test-layer",
      contractHash: "9".repeat(64), rawArtifactRef: judgeArtifactId,
      startedAt: now, finishedAt: now
    });

    const emptyDigest = { nodes: [], emphasis: { topSurvivingObjectionNodeIds: [], runnerUpPositionNodeIds: [] }, compressionLevel: 0, summaryCharacterCap: null, byteSize: 0 };
    const codeLabel = { verdictLabel: "CONTESTED", servedNodeId: "n", servedStrength: 0.5, margin: null, registerVersion: 1 };
    const round = {
      round: 1,
      synthesizerRequest: { role: "SYNTHESIZER", stage: "INITIAL", roleRef: "provider:test-layer", round: 1, instructions: "i", digest: emptyDigest, codeLabel },
      candidateRef: judgeArtifactId,
      candidateCallSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1",
      candidateStatement: "A statement.",
      evaluatorRequest: { role: "EVALUATOR", roleRef: "provider:test-layer", round: 1, instructions: "i", digest: emptyDigest, codeLabel, candidateStatement: "A statement." },
      verdict: { satisfied: true, objection: null, criteria: { fairnessToLosers: true, statementLabelAgreement: true, noOverstatement: true, restatement: true, citationTracing: true } },
      verdictRef: judgeArtifactId,
      verdictCallSiteKey: "POST_COMPOSE_R9:EVALUATOR:1"
    } as unknown as NonNullable<ServeGateResult["loopRounds"]>[number];
    const factBundle = {
      facts: ["A fact."], residualObjections: [], badges: [], conditionMarks: [],
      reversalPoint: "A contrary observation would reverse this.",
      buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null
    };

    // SAME RUN, real artifact, WRONG PRODUCER: the judge's call site is not a
    // synthesis call site, so the ledger has no such pairing.
    await expect(persistTerminalAnswer({
      pool: database.pool, runId, workItemId, fixtureKey: question, factBundle, loopRounds: [round]
    })).rejects.toMatchObject({ code: "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED" });

    // WRONG ROUND: a genuine round-1 synthesis pairing, filed as round 2. The
    // ledger lookup would succeed — the pairing is real — so the round binding
    // on the call site is the only thing that can refuse it.
    const synthesisArtifactId = randomUUID();
    const synthesisAttemptId = randomUUID();
    await ledger.appendRawArtifact({
      artifactId: synthesisArtifactId, attemptId: synthesisAttemptId, runId,
      providerRef: "provider:test-layer", provider: "test", model: "model/test-layer",
      maker: "test-layer", modelVersion: "v1",
      rawText: JSON.stringify({ synthesizer: question }), metadata: {}, parseStatus: "PARSED",
      inputHash: "8".repeat(64), contractHash: "9".repeat(64), contentHash: "b".repeat(64)
    });
    for (const callSiteKey of ["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]) {
      await ledger.append({
        runId, attemptId: synthesisAttemptId, actionKind: "MODEL_CALL", callSiteKey,
        subjectItemId: workItemId, stanceAtAction: "UNASSIGNED", outcome: "OK",
        actorRef: "provider:test-layer", inputHash: "input:test-layer",
        contractHash: "9".repeat(64), rawArtifactRef: synthesisArtifactId,
        startedAt: now, finishedAt: now
      });
    }
    const roundTwoWithRoundOneSites = {
      ...round,
      round: 2,
      candidateRef: synthesisArtifactId,
      verdictRef: synthesisArtifactId
    } as unknown as NonNullable<ServeGateResult["loopRounds"]>[number];
    // The persist SHARES the work item the ledger entries name, so the pairing
    // resolves and ONLY the round binding can refuse this.
    await expect(persistTerminalAnswer({
      pool: database.pool, runId, workItemId, fixtureKey: `${question}-wrong-round`, factBundle,
      loopRounds: [roundTwoWithRoundOneSites]
    })).rejects.toMatchObject({ code: "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED" });

    // The whole answer rolled back with it.
    const rows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM serve.synthesis_round WHERE run_id=$1", [runId]
    );
    expect(rows.rows[0]?.count).toBe("0");
    const answers = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM serve.answer WHERE run_id=$1", [runId]
    );
    expect(answers.rows[0]?.count).toBe("0");
  });

  /**
   * codex r4 B1 — ROLE IS A PREDICATE, not error text.
   *
   * The arm above supplies a NONEXISTENT synthesis key, so it proves an
   * INVENTED pairing is rejected. It cannot see this defect: until the fix,
   * `bound.role` was only ever interpolated into an error message, so a REAL,
   * same-run, same-round pairing recorded under the OTHER role's call site
   * satisfied both the suffix check and the ledger lookup, and a synthesizer
   * response committed as the evaluator verdict.
   *
   * Three properties, one fixture. Both artifacts below are genuine: each is
   * recorded at its OWN real call site, so nothing here is a forgery — the only
   * thing wrong is WHICH ROLE each is offered as.
   *
   *  1. the CANDIDATE must be the artifact recorded at the SYNTHESIZER call
   *     site for this round and stage; a real EVALUATOR artifact is refused
   *  2. the VERDICT must be the artifact recorded at the EVALUATOR call site;
   *     a real SYNTHESIZER artifact is refused
   *  3. one artifact and key cannot hold BOTH roles in one round
   *
   * These call `persistTerminalAnswer`, the production writer with no work-item
   * settle after it (D43): removing the guard must make the call RESOLVE, so
   * the assertion here is the only thing that can go red.
   */
  it("T9/J29 refuses a REAL producer pair supplied for the WRONG ROLE", async () => {
    const question = `t09-wrong-role-${digitsOnlyId()}`;
    // NO battery rows, deliberately (codex r4 B2 / D43). `createRun` seeds the
    // full battery, whose undrained activations make `core.reject_terminal_with_wait`
    // raise 23514 WAIT_DRAIN_REQUIRED the moment `persist` writes its TERMINAL
    // progress event. That is precisely how R5M2 died and was miscredited: with
    // the guard removed the arm went RED on a work-item constraint rather than
    // on the binding assertion. An activation-free run lets `persist` RESOLVE
    // when the guard is absent, so only the assertion below can refuse.
    const runId = await new RunRepository(database.pool).startRun({
      questionLine: question, principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
      sessionId: `session:${question}`, callerScope: "ASKER",
      asOf: new Date("2026-08-07T00:00:00.000Z"), askerRiskTier: "casual",
      effectiveRiskTier: "casual", tierSource: "ASKER",
      tierProvenanceRef: `asker-declaration:${question}`, compositionBudgetTier: "low",
      depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1,
      envelopeBasis: fixtureReceipt(90, 1, 1),
      registerVersion: 1, batteryVersion: "s00", batteryRows: []
    });
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
    });
    const ledger = new LedgerRepository(database.pool);
    const now = new Date();

    // TWO genuine artifacts, each recorded at its own genuine call site.
    const synthesizerArtifactId = randomUUID();
    const evaluatorArtifactId = randomUUID();
    // A THIRD artifact, recorded at BOTH role call sites. This is not exotic:
    // the wrong-round fixture above records one artifact at both. It is the
    // ONLY shape in which the derived-key ledger lookup cannot tell the roles
    // apart, so it is the shape the equality predicate has to carry alone —
    // mutant B1M1 SURVIVED until this arm existed (D56: construct the input
    // that should make the check fail, or it is not a check).
    const ambidextrousArtifactId = randomUUID();
    const pairs = [
      { artifactId: synthesizerArtifactId, callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1", contentHash: "c".repeat(64) },
      { artifactId: evaluatorArtifactId, callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1", contentHash: "d".repeat(64) },
      { artifactId: ambidextrousArtifactId, callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1", contentHash: "e".repeat(64) },
      { artifactId: ambidextrousArtifactId, callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1", contentHash: "e".repeat(64) }
    ];
    const alreadyAppended = new Set<string>();
    for (const pair of pairs) {
      const attemptId = randomUUID();
      if (!alreadyAppended.has(pair.artifactId)) {
        alreadyAppended.add(pair.artifactId);
        await ledger.appendRawArtifact({
        artifactId: pair.artifactId, attemptId, runId,
        providerRef: "provider:test-layer", provider: "test", model: "model/test-layer",
        maker: "test-layer", modelVersion: "v1",
        rawText: JSON.stringify({ at: pair.callSiteKey }), metadata: {}, parseStatus: "PARSED",
        inputHash: "8".repeat(64), contractHash: "9".repeat(64), contentHash: pair.contentHash
        });
      }
      await ledger.append({
        runId, attemptId, actionKind: "MODEL_CALL", callSiteKey: pair.callSiteKey,
        subjectItemId: workItemId, stanceAtAction: "UNASSIGNED", outcome: "OK",
        actorRef: "provider:test-layer", inputHash: "input:test-layer",
        contractHash: "9".repeat(64), rawArtifactRef: pair.artifactId,
        startedAt: now, finishedAt: now
      });
    }

    const emptyDigest = { nodes: [], emphasis: { topSurvivingObjectionNodeIds: [], runnerUpPositionNodeIds: [] }, compressionLevel: 0, summaryCharacterCap: null, byteSize: 0 };
    const codeLabel = { verdictLabel: "CONTESTED", servedNodeId: "n", servedStrength: 0.5, margin: null, registerVersion: 1 };
    const correctRound = {
      round: 1,
      synthesizerRequest: { role: "SYNTHESIZER", stage: "INITIAL", roleRef: "provider:test-layer", round: 1, instructions: "i", digest: emptyDigest, codeLabel },
      candidateRef: synthesizerArtifactId,
      candidateCallSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1",
      candidateStatement: "A statement.",
      evaluatorRequest: { role: "EVALUATOR", roleRef: "provider:test-layer", round: 1, instructions: "i", digest: emptyDigest, codeLabel, candidateStatement: "A statement." },
      verdict: { satisfied: true, objection: null, criteria: { fairnessToLosers: true, statementLabelAgreement: true, noOverstatement: true, restatement: true, citationTracing: true } },
      verdictRef: evaluatorArtifactId,
      verdictCallSiteKey: "POST_COMPOSE_R9:EVALUATOR:1"
    } as unknown as NonNullable<ServeGateResult["loopRounds"]>[number];
    const factBundle = {
      facts: ["A fact."], residualObjections: [], badges: [], conditionMarks: [],
      reversalPoint: "A contrary observation would reverse this.",
      buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null
    };
    const persistRound = (round: NonNullable<ServeGateResult["loopRounds"]>[number]) =>
      persistTerminalAnswer({
        pool: database.pool, runId, workItemId, fixtureKey: question, factBundle, loopRounds: [round]
      });

    // 1. EVALUATOR-AS-CANDIDATE. A real evaluator artifact at its real
    //    evaluator call site, offered as the round's candidate.
    await expect(persistRound({
      ...correctRound,
      candidateRef: evaluatorArtifactId,
      candidateCallSiteKey: "POST_COMPOSE_R9:EVALUATOR:1"
    } as NonNullable<ServeGateResult["loopRounds"]>[number]))
      .rejects.toMatchObject({ code: "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED" });

    // 2. SYNTHESIZER-AS-VERDICT, the same swap in the other direction.
    await expect(persistRound({
      ...correctRound,
      verdictRef: synthesizerArtifactId,
      verdictCallSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1"
    } as NonNullable<ServeGateResult["loopRounds"]>[number]))
      .rejects.toMatchObject({ code: "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED" });

    // 3. ONE ARTIFACT AND KEY FOR BOTH ROLES — codex r4 B1's exact
    //    counterexample: a legitimate round-1 synthesizer artifact submitted as
    //    candidate AND verdict. Both suffix checks pass and both ledger lookups
    //    return the same valid row, so only a role predicate can refuse it.
    await expect(persistRound({
      ...correctRound,
      verdictRef: synthesizerArtifactId,
      verdictCallSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1",
      candidateRef: synthesizerArtifactId,
      candidateCallSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1"
    } as NonNullable<ServeGateResult["loopRounds"]>[number]))
      .rejects.toMatchObject({ code: "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED" });

    // 4. THE EQUALITY ARM. `ambidextrousArtifactId` is legitimately recorded at
    //    BOTH role call sites, so the ledger lookup by the DERIVED key finds a
    //    row whichever role it is offered as. Nothing but the supplied key
    //    disagreeing with the derived key can refuse this one.
    await expect(persistRound({
      ...correctRound,
      candidateRef: ambidextrousArtifactId,
      candidateCallSiteKey: "POST_COMPOSE_R9:EVALUATOR:1"
    } as NonNullable<ServeGateResult["loopRounds"]>[number]))
      .rejects.toMatchObject({ code: "SYNTHESIS_ROUND_ARTIFACT_UNRESOLVED" });

    // The CORRECT pairing still commits — the guard refuses a wrong role, not
    // every round. Without this the three arms above would pass against a
    // predicate that simply refused everything.
    await expect(persistRound(correctRound)).resolves.toMatchObject({
      answerId: expect.any(String)
    });

    // Nothing from the three refusals survived.
    const rows = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM serve.synthesis_round WHERE run_id=$1", [runId]
    );
    expect(rows.rows[0]?.count).toBe("1");
  });

  /**
   * J26(b) — the ALL-ABSENT claim path. Every pinned provider is gone, so the
   * pre-existing empty-panel refusal fires BEFORE the role check (it stands
   * earlier in the same loop) and the role never gets to be the reason. What
   * this arm pins is that the ordering does not cost the work item its terminal
   * state: a claim-time refusal that only a deployment change can fix must not
   * be left CLAIMED for the reaper to retry.
   */
  it("T9/J26 drives the all-absent claim path to a persisted terminal state", async () => {
    const absentPrimary = await startProviderDouble([]);
    const absentSecondary = await startProviderDouble([]);
    try {
      const question = `t09-all-absent-at-claim-${digitsOnlyId()}`;
      const panel = fixtureDiscoveredPanel(2);
      const secondaryMember = panel[1]!;
      const runId = await new RunRepository(database.pool).startRun({
        questionLine: question,
        principal: { kind: "legacy", legacyAskerId: `asker:${question}` },
        sessionId: `session:${question}`,
        callerScope: "ASKER",
        asOf: new Date("2026-08-07T00:00:00.000Z"),
        askerRiskTier: "casual",
        effectiveRiskTier: "casual",
        tierSource: "ASKER",
        tierProvenanceRef: `asker-declaration:${question}`,
        compositionBudgetTier: "low",
        depthParams: { depth: 1 },
        discoveredPanel: panel,
        strangerSampleRate: 1,
        envelopeBasis: fixtureReceipt(10, 2, 1),
        registerVersion: 1,
        batteryVersion: "s00",
        batteryRows
      });
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
      });
      const settings = runnerSettings();
      const runner = new WalkingSkeletonRunner(runnerPool, createPostgresProviderGateway(runnerPool, {
        endpoint: absentPrimary.endpoint, model: "test-layer/primary-model", maker: "primary-test-maker"
      }), {
        ...settings,
        maker: "primary-test-maker",
        critique: {
          provider: createPostgresProviderGateway(runnerPool, {
            endpoint: absentSecondary.endpoint,
            model: "test-layer/secondary-model",
            maker: "secondary-test-maker"
          }),
          providerRef: secondaryMember.provider_ref,
          maker: secondaryMember.maker
        },
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
        claimTimeProbe: async () => ({ state: "ABSENT", modelId: null, failureCode: "CLAIM_PROVIDER_ABSENT" })
      });

      await expect(runner.executeWorkItem(workItemId))
        .rejects.toMatchObject({ code: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM" });

      // THE ASSERTION THAT MATTERS: the persisted terminal state, read back.
      const item = await database.pool.query<{
        state: string; terminal_reason: string | null; claimed_by: string | null;
      }>(
        "SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1",
        [workItemId]
      );
      expect(item.rows[0]).toEqual({
        state: "FAILED",
        terminal_reason: "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM",
        claimed_by: null
      });
      expect(absentPrimary.calls()).toBe(0);
      expect(absentSecondary.calls()).toBe(0);
    } finally {
      await absentSecondary.stop();
      await absentPrimary.stop();
    }
  });

  /**
   * T9 × board F33 × J12, at run level. The synthesis-role family binds at
   * EVERY maker count — every served statement is written by the synthesizer
   * and graded by the evaluator — so a deployment that never handed the runner
   * the sealed rows must refuse at claim time, before it spends anything, the
   * same way T11's label family and J12's panel rows do.
   */
  it("T9 stops loudly instead of synthesizing when the sealed synthesis-role family is missing", async () => {
    const question = `t09-unsealed-synthesis-family-${digitsOnlyId()}`;
    const work = await createRunnerWork(question);
    const provider = await startProviderDouble([...servedRunResponses("An unsynthesizable position.", 0.8)]);
    // T9 x board F33: the field is now REQUIRED on WalkingSkeletonSettings, so
    // omitting it is a compile error and this deliberate omission needs a cast.
    // The cast is the point: the TYPE now stops a deployment from dropping the
    // family, and this test still pins the RUNTIME gate that catches a caller
    // who defeats the type — a JavaScript caller, a cast like this one, or a
    // settings object built from parsed data.
    const { synthesisRolePolicy: _omitted, ...omitted } = runnerSettings();
    const settingsWithoutSynthesisRolePolicy = omitted as unknown as WalkingSkeletonSettings;
    try {
      await expect(
        runnerWithEndpoint(provider.endpoint, settingsWithoutSynthesisRolePolicy).executeWorkItem(work.workItemId)
      ).rejects.toMatchObject({ code: "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED" });

      const answers = await database.pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM serve.answer WHERE run_id=$1", [work.runId]
      );
      expect(answers.rows[0]?.count).toBe("0");
      expect(provider.calls()).toBe(0);
      const modelCalls = await database.pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ledger.ledger_entry
          WHERE run_id=$1 AND action_kind='MODEL_CALL'`, [work.runId]
      );
      expect(modelCalls.rows[0]?.count).toBe("0");
    } finally { await provider.stop(); }
  });

  /**
   * F2, the same gate one step in. "Settings built from parsed data" is named by
   * the claim guard's own comment as a case it must survive, and a policy is
   * PRESENT-but-unresolved there just as easily as absent: the `=== undefined`
   * gate does not fire, and the guard's `Math.max` used to dereference a bound
   * that is not there — a raw `TypeError: Cannot read properties of undefined`
   * ~80 lines BEFORE the named refusal. Each bound is a member of one class, so
   * each is checked here.
   */
  it.each([
    ["synthesizerBound"],
    ["evaluatorBound"]
  ])("T9 refuses by NAME, not by TypeError, when the policy is present without its %s", async (bound) => {
    const question = `t09-unresolved-${bound}-${digitsOnlyId()}`;
    const work = await createRunnerWork(question);
    const provider = await startProviderDouble([...servedRunResponses("An unsynthesizable position.", 0.8)]);
    const settings = runnerSettings();
    // The cast is the point, exactly as in the case above: the TYPE forbids
    // this, and the RUNTIME gate is what catches a caller who defeats the type.
    const settingsWithUnresolvedBound = {
      ...settings,
      synthesisRolePolicy: { ...settings.synthesisRolePolicy, [bound]: undefined }
    } as unknown as WalkingSkeletonSettings;
    try {
      const rejection = await runnerWithEndpoint(provider.endpoint, settingsWithUnresolvedBound)
        .executeWorkItem(work.workItemId)
        .then(() => null, (error: unknown) => error);

      expect(rejection).toBeInstanceOf(Error);
      expect(
        (rejection as Error).constructor.name,
        "a TypeError here is the guard dying, not the deployment being refused"
      ).not.toBe("TypeError");
      expect(rejection).toMatchObject({ code: "SYNTHESIS_ROLE_CONTROLS_UNRESOLVED" });
      expect(String((rejection as Error).message)).toContain(bound);
      // Refused BEFORE the claim, so the run spends nothing.
      expect(provider.calls()).toBe(0);
    } finally { await provider.stop(); }
  });

  /**
   * THE T10 RED, at run level. The FIRST configured provider authors the WEAKER
   * root; the second authors the stronger one. The served number, the served
   * root's disclosure and the receipt must all name the STRONGER root — under
   * the retired first-configured-provider rule they would all name the weaker.
   */
  it("T10 the production runner serves the stronger root when the first-configured one is weaker", async () => {
    const weakerFirst = await executeResil01Scenario({
      label: "t10-reversed-config-order",
      // The older grading's own rule: the strongest root is served (the new grading's comparing judges choose it).
      grading: OLDER_GRADING,
      primary: [
        // The provider double is CLASS-KEYED, so the first JUDGE entry in each
        // queue is that maker's ROOT. The FIRST-CONFIGURED maker authors the
        // WEAKER root: under the retired rule its root would still be served.
        judgementDouble("The first-configured maker's weaker position.", 0.3),
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Primary child ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        // The SECOND-configured maker authors the STRONGER root.
        judgementDouble("The second-configured maker's stronger position.", 0.9),
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Secondary child ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Secondary review ${index + 1}`))
      ]
    });

    expect(weakerFirst.error).toBeNull();
    expect(weakerFirst.result?.kind).toBe("COMPLETED");

    // (1) The run's OWN recorded root strengths — the oracle. Never the
    //     selection's own claim about itself.
    const strengths = await database.pool.query<{ node_id: string; strength: string }>(
      `SELECT strength.node_id, strength.strength::text
         FROM ledger.node_strength_record AS strength
         JOIN ledger.propagation_run AS propagation
           ON propagation.propagation_run_id = strength.propagation_run_id
        WHERE propagation.run_id = $1`,
      [weakerFirst.runId]
    );
    const rootIds = new Set(weakerFirst.snapshot.nodes
      .filter((node) => node.parentNodeId === null || node.parentNodeId === undefined)
      .map((node) => node.nodeId));
    const rootStrengths = strengths.rows
      .filter((row) => rootIds.has(row.node_id))
      .map((row) => ({ nodeId: row.node_id, strength: Number(row.strength) }));
    expect(rootStrengths.length).toBeGreaterThanOrEqual(2);
    const strongest = rootStrengths.reduce((best, row) => row.strength > best.strength ? row : best);
    const runnerUpStrength = rootStrengths
      .filter((row) => row.nodeId !== strongest.nodeId)
      .reduce((best, row) => row.strength > best.strength ? row : best).strength;
    // The fixture really did make the roots differ, so "strongest" is a choice.
    expect(strongest.strength).toBeGreaterThan(runnerUpStrength);

    // (2) THE RED. The served answer's own disclosure names the STRONGEST root
    //     as the one that was served, under the live rule. On the baseline this
    //     names the first-configured (weaker) root and the retired rule.
    const unserved = weakerFirst.answer?.condition_mark_records
      .find((record) => record.mark === "UNSERVED-MAKER-POSITION");
    expect(unserved).toEqual(expect.objectContaining({
      subject_ref: strongest.nodeId,
      served_root_rule: "max-propagated-strength-lexicographic-tiebreak"
    }));
    // The served NUMBER is the served root's strength, not the first root's.
    const servedNumberValue = weakerFirst.answer?.number_slots
      .find((slot) => slot.status === "PRESENT");
    expect(servedNumberValue).toBeDefined();

    // (3) The receipt carries the same decision and the margin to the runner-up.
    const receipt = await database.pool.query<{ served_root_selection: {
      servedNodeId: string;
      servedStrength: number;
      runnerUp: { nodeId: string; strength: number } | null;
      margin: { kind: string; value?: number };
      rule: string;
      tiebreak: string;
    } | null }>(
      `SELECT propagation.served_root_selection
         FROM ledger.propagation_run AS propagation
        WHERE propagation.run_id = $1
        ORDER BY propagation.at_seq DESC
        LIMIT 1`,
      [weakerFirst.runId]
    );
    const selection = receipt.rows[0]?.served_root_selection;
    expect(selection).not.toBeNull();
    expect(selection).not.toBeUndefined();
    expect(selection!.rule).toBe("max-propagated-strength-lexicographic-tiebreak");
    expect(selection!.servedNodeId).toBe(strongest.nodeId);
    expect(selection!.servedStrength).toBeCloseTo(strongest.strength, 12);
    expect(selection!.runnerUp).not.toBeNull();
    expect(selection!.margin.kind).toBe("MEASURED");
    expect(selection!.margin.value).toBeCloseTo(strongest.strength - runnerUpStrength, 12);
    expect(selection!.tiebreak).toBe("NOT_APPLIED");

    // (4) Two roots and a two-voice panel: the basis is complete, so the
    //     incomplete-basis disclosure must NOT ride this answer.
    expect(weakerFirst.answer?.condition_marks).not.toContain("LABEL-BASIS-INCOMPLETE");
    expect(["SUPPORTED", "CONTESTED", "UNSUPPORTED"]).toContain(weakerFirst.answer?.verdict_state);
  });
});

/**
 * T10 / codex r1 B3 — migration 0055 preserved the pre-0055 rule VALUES, but
 * every reader was rewritten as if only the live vocabulary could exist.
 *
 * The three failure cases below are the ones a real deployment hits the day it
 * upgrades: it already holds answers sealed under the retired DR-161 rule.
 * Reading one through the public contract must not throw, catching one up must
 * not relabel it, and the database must be able to hold its own history.
 */
/**
 * The served root and its label on the new grading, through the production runner: the comparing judges decide, and
 * code only counts their votes (`deriveJudgesVerdict`, packages/serve/src/engine-verdict.ts). This is the new grading's
 * counterpart of T10 above, which pins the older grading's rule (the strongest root is served).
 *
 * Three makers each argue one answer, so three judges sit, one of each maker, and a judge's vote for its own maker's
 * answer is never counted. Each panel member mirrors the point's own judgement (MIRROR_PANEL), so the roots' judgements
 * set their strengths: A's root is graded at fidelity 0.9, B's at 0.3 (raised to the fidelity floor), C's at 0.72.
 */
describe("comparing judges · the served root and its label on the new grading (production runner)", () => {
  const ROOT_STATEMENT = { a: "Maker A judged-debate answer", b: "Maker B judged-debate answer", c: "Maker C judged-debate answer" } as const;
  const ROOT_FIDELITY = { a: 0.9, b: 0.3, c: 0.72 } as const;
  type Route = keyof typeof ROOT_STATEMENT;

  async function judgedDebate(label: string, votes: Readonly<Record<Route, Route>>) {
    const queue = (route: Route) => [
      judgementDouble(`${ROOT_STATEMENT[route]} (${label})`, ROOT_FIDELITY[route]),
      ...Array.from({ length: 5 }, (_, index) => judgementDouble(`Maker ${route.toUpperCase()} ${label} point ${index + 1}`)),
      ...Array.from({ length: 12 }, (_, index) => reviewDouble("agree", `Maker ${route.toUpperCase()} ${label} review ${index + 1}`))
    ];
    const double = (route: Route, extra: readonly string[]) => startProviderDouble([...queue(route), ...extra], MIRROR_PANEL, 0,
      undefined, voteFor(`${ROOT_STATEMENT[votes[route]]} (${label})`));
    // Maker A holds the sealed answer-writer and checker refs, so it also writes and checks the answer.
    const makerA = await double("a", [resil01Composition, evaluatorSatisfied()]);
    const makerB = await double("b", []);
    const makerC = await double("c", []);
    try {
      const question = `${label}-${digitsOnlyId()}`;
      const runId = await createRun(question, 300, 3, 1);
      const workItemId = await new WorkItemRepository(database.pool).enqueue({
        runId, batteryRowId: "Q1", nodeSet: [], commandKey: `${label}:${runId}`
      });
      const gateway = (endpoint: string, model: string, maker: string) =>
        createPostgresProviderGateway(runnerPool, { endpoint, model, maker });
      const result = await new WalkingSkeletonRunner(runnerPool, gateway(makerA.endpoint, "test-layer/maker-a", "maker-a"), {
        ...runnerSettings(),
        providerRef: "provider:test-layer",
        maker: "maker-a",
        critique: {
          provider: gateway(makerB.endpoint, "test-layer/maker-b", "maker-b"),
          providerRef: "provider:test-layer:secondary",
          maker: "maker-b"
        },
        additionalMakers: [{
          provider: gateway(makerC.endpoint, "test-layer/maker-c", "maker-c"),
          providerRef: "provider:test-layer:third",
          maker: "maker-c"
        }],
        scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" }
      }).executeWorkItem(workItemId);
      if (result.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
      const answer = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, `asker:${question}`);
      // Each maker's root and its honest final strength, from the run's last propagation.
      const roots = await database.pool.query<{ node_id: string; maker: string; strength: string }>(
        `SELECT node.node_id::text, artifact.maker, strength.strength::text
           FROM core.node AS node
           JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = node.provenance_ref
           JOIN ledger.node_strength_record AS strength ON strength.node_id = node.node_id
          WHERE node.run_id = $1 AND node.parent_node_id IS NULL
            AND strength.propagation_run_id = (SELECT propagation_run_id FROM ledger.propagation_run
              WHERE run_id = $1 ORDER BY at_seq DESC LIMIT 1)`,
        [runId]
      );
      const rootOf = (route: Route): Readonly<{ nodeId: string; strength: number }> => {
        const row = roots.rows.find((candidate) => candidate.maker === `maker-${route}`);
        if (row === undefined) throw new Error(`TEST_EXPECTED_ROOT_OF_${route}`);
        return { nodeId: row.node_id, strength: Number(row.strength) };
      };
      const ballots = await database.pool.query<{ maker: string; chosen_root_node_id: string; counted: boolean }>(
        `SELECT maker, chosen_root_node_id::text, counted FROM ledger.verdict_vote WHERE run_id=$1 ORDER BY judge_seat`, [runId]
      );
      const served = answer?.condition_mark_records.find((record) => record.mark === "UNSERVED-MAKER-POSITION");
      return { answer, roots: roots.rows, rootOf, ballots: ballots.rows, served };
    } finally {
      await makerC.stop();
      await makerB.stop();
      await makerA.stop();
    }
  }

  it("serves the answer a majority of the judges chose, though another root is the strength leader, as a close call", async () => {
    // Worked by hand: A's and C's judges name B, B's judge names A. No vote names its own maker's answer, so all three
    // count: B two votes, A one, C none. The winner is B. Two of three seated judges is a majority (2 >= the row's
    // close-call count 2, and 2 x 2 > 3), but not all three (the row's clear count is 3): a close call, CONTESTED.
    const debate = await judgedDebate("judges-majority", { a: "b", b: "a", c: "b" });
    expect(debate.roots).toHaveLength(3);
    const [a, b, c] = [debate.rootOf("a"), debate.rootOf("b"), debate.rootOf("c")];
    // The strength leader is A's root (fidelity 0.9 against 0.5 and 0.76), so strength alone would never serve B's.
    expect(a.strength).toBeGreaterThan(b.strength);
    expect(a.strength).toBeGreaterThan(c.strength);
    expect(debate.ballots.map((ballot) => [ballot.maker, ballot.chosen_root_node_id, ballot.counted]).sort())
      .toEqual([["maker-a", b.nodeId, true], ["maker-b", a.nodeId, true], ["maker-c", b.nodeId, true]].sort());
    expect(debate.served).toMatchObject({ subject_ref: b.nodeId, served_root_rule: SERVED_ROOT_SELECTION_RULE_JUDGES });
    expect(debate.answer?.verdict_state).toBe("CONTESTED");
  });

  it("with no majority, labels the debate SPLIT and serves the strength leader", async () => {
    // Worked by hand: A's judge names B, B's names C, C's names A. All three count, one vote each: no answer has a
    // majority (1 < the close-call count 2), so the label is SPLIT ("Contested"), and the tie between the three goes to
    // the higher honest final strength: A's root.
    const debate = await judgedDebate("judges-split", { a: "b", b: "c", c: "a" });
    expect(debate.roots).toHaveLength(3);
    const [a, b, c] = [debate.rootOf("a"), debate.rootOf("b"), debate.rootOf("c")];
    expect(a.strength).toBeGreaterThan(b.strength);
    expect(a.strength).toBeGreaterThan(c.strength);
    expect(debate.ballots.map((ballot) => [ballot.maker, ballot.chosen_root_node_id, ballot.counted]).sort())
      .toEqual([["maker-a", b.nodeId, true], ["maker-b", c.nodeId, true], ["maker-c", a.nodeId, true]].sort());
    expect(debate.served).toMatchObject({ subject_ref: a.nodeId, served_root_rule: SERVED_ROOT_SELECTION_RULE_JUDGES });
    expect(debate.answer?.verdict_state).toBe("SPLIT");
  });
});

describe("T10/B3 · a pre-0055 answer stays readable, parseable and catch-up-able", () => {
  const RETIRED_RULE = "first-configured-provider";

  /**
   * Produces a genuine pre-0055 answer: a real two-maker run, then a SUPERSEDING
   * version written through the PRODUCTION writer whose preserved unserved-maker
   * record carries the retired rule — which is exactly the row shape a database
   * sealed before this migration holds. `serve.condition_mark` is append-only,
   * so nothing is rewritten; the historical version is appended.
   *
   * The live CHECK is lifted for that one write and restored by RE-APPLYING THE
   * SHIPPED MIGRATION that last defines it (R2's 0121, which carries 0055's declared
   * history), never by re-typing its DDL here, so this helper cannot drift away
   * from what the chain actually ships.
   */
  async function sealedBeforeMigration0055(label: string): Promise<{
    readonly runId: string;
    readonly answerId: string;
    readonly askerId: string;
    readonly subjectRef: string;
  }> {
    const scenario = await executeResil01Scenario({
      label,
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`B3 primary position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `B3 primary review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`B3 secondary position ${index + 1}`)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `B3 secondary review ${index + 1}`))
      ]
    });
    expect(scenario.error).toBeNull();
    if (scenario.result?.kind !== "COMPLETED") throw new Error("TEST_EXPECTED_COMPLETION");
    const answerId = scenario.result.answerId;
    const serve = new ServeRepository(database.pool);
    const source = await serve.readReviewCatchUpSource(scenario.runId);

    await database.pool.query(
      "ALTER TABLE serve.condition_mark DROP CONSTRAINT IF EXISTS condition_mark_served_root_rule_rule_check"
    );
    try {
      await serve.persist(supersedingInput(source, scenario.runId, answerId, source.answer.condition_mark_records.map(
        (record) => ({ ...preservedRecord(record), ...(record.mark === "UNSERVED-MAKER-POSITION"
          ? { servedRootRule: RETIRED_RULE as never } : {}) })
      )));
    } finally {
      // R2's 0121 is the chain's last word on this CHECK (0055's declared history plus the judges' rule, replay-safe):
      // it restores the chain's version by itself. 0055 is not replayed first: its CHECK alone refuses the judges' rule
      // that this file's other debates, graded the new way, have already stored in this database.
      await database.pool.query(await readFile("migrations/0121_engine_verdict.sql", "utf8"));
    }
    const subject = source.answer.condition_mark_records
      .find((record) => record.mark === "UNSERVED-MAKER-POSITION")!.subject_ref;
    // The scenario derives its asker from a randomised question line, so read the
    // real one back rather than reconstructing it.
    const asker = await database.pool.query<{ asker_id: string }>(
      "SELECT asker_id FROM core.run WHERE run_id=$1", [scenario.runId]
    );
    return Object.freeze({
      runId: scenario.runId, answerId,
      askerId: asker.rows[0]!.asker_id, subjectRef: subject
    });
  }

  /** The record shape `prepareVersion` carries forward, field for field. */
  function preservedRecord(record: {
    mark: string; scope: "answer" | "node"; subject_ref: string; reason: string;
    lift_path: string | null; served_root_rule: string | null; affected_node_ids: readonly string[];
    call_site_key: string | null; planned_leg_count: number | null;
    terminal_transport_outcome: "TIMED_OUT" | "FAILED" | null; hidden_strength: number | null;
    hidden_score_threshold: number | null; hidden_score_threshold_source_ref: string | null;
    excluded_from_served_number: boolean | null; judged_basis_count: number | null;
  }): ConditionMarkRecord {
    return {
      mark: record.mark as ConditionMarkRecord["mark"], scope: record.scope,
      subjectRef: record.subject_ref, reason: record.reason, liftPath: record.lift_path,
      servedRootRule: record.served_root_rule as ConditionMarkRecord["servedRootRule"],
      affectedNodeIds: record.affected_node_ids, callSiteKey: record.call_site_key,
      plannedLegCount: record.planned_leg_count,
      terminalTransportOutcome: record.terminal_transport_outcome,
      hiddenStrength: record.hidden_strength,
      hiddenScoreThreshold: record.hidden_score_threshold,
      hiddenScoreThresholdSourceRef: record.hidden_score_threshold_source_ref,
      excludedFromServedNumber: record.excluded_from_served_number,
      judgedBasisCount: record.judged_basis_count
    };
  }

  /** A superseding persist over an existing answer — what catch-up performs. */
  function supersedingInput(
    source: Awaited<ReturnType<ServeRepository["readReviewCatchUpSource"]>>,
    runId: string,
    answerId: string,
    records: readonly ConditionMarkRecord[]
  ) {
    return {
      runId, workItemId: source.workItemId,
      factBundleVersion: source.factBundleVersion,
      factBundleContentHash: source.factBundleContentHash,
      factBundle: source.factBundle,
      result: {
        terminal: source.answer.terminal,
        answerForm: source.answer.answer_form as ServeGateResult["answerForm"],
        factBundle: source.factBundle, gateTrace: [],
        conditionMarks: source.answer.condition_marks, conformance: [],
        coverageMode: "NOT_RUN", segments: [],
        compositionBudget: {
          tier: "low" as const, bound: 10_000, registerRowKey: "compositionBundleBudget.low",
          registerVersion: 1, sourceRef: "test-layer:B3"
        },
        confidenceBand: source.answer.confidence_band,
        // The stored pair must stay paired (answer_band_ceiling_pair): carry the
        // source's ceiling forward exactly as the production catch-up path does.
        bandCeiling: source.answer.band_ceiling === null ? null : {
          label: source.answer.band_ceiling.label,
          basis: source.answer.band_ceiling.basis,
          registerRowKey: source.answer.band_ceiling.register_row_key,
          registerVersion: source.answer.band_ceiling.register_version,
          sourceRef: source.answer.band_ceiling.source_ref,
          liftPath: source.answer.band_ceiling.lift_path
        },
        projections: {
          reversalPoint: source.answer.reversal_point,
          buildsOnPrevious: source.factBundle.buildsOnPrevious,
          memoryDisclosure: source.factBundle.memoryDisclosure
        }
      } as unknown as ServeGateResult,
      segments: source.answer.composed_text.map((segment) => ({
        segmentId: segment.segment_id, text: segment.text,
        loadBearing: segment.load_bearing, assertedNodeRefs: [],
        servedNumberRefs: segment.served_number_refs
      })),
      compositionRawArtifactRef: null, compositionAttempt: 0,
      conformanceRawArtifactRefs: [], conditionMarkRecords: records,
      servedNumber: null, supersedes: { answerId }
    };
  }

  /** FAILURE CASE 3, at the DDL — the database must be able to hold its own history. */
  it("B3-a the shipped CHECK admits the declared rule history without being lifted", async () => {
    const legacy = await sealedBeforeMigration0055(`b3-check-${digitsOnlyId()}`);
    const latest = await database.pool.query<{ answer_version: number }>(
      "SELECT max(answer_version) AS answer_version FROM serve.answer WHERE answer_id=$1",
      [legacy.answerId]
    );
    const answerVersion = latest.rows[0]!.answer_version;
    const insertRule = async (rule: string): Promise<void> => {
      const client = await database.pool.connect();
      try {
        // condition_mark is append-only, so the probe INSERTS (never updates) and
        // the transaction is rolled back: this measures the CONSTRAINT, and
        // leaves no row behind.
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO serve.condition_mark
             (answer_id, answer_version, mark, scope, subject_ref, reason, lift_path,
              served_root_rule, at_seq)
           VALUES ($1, $4, 'UNSERVED-MAKER-POSITION', 'answer', $2, 'B3 constraint probe',
                   NULL, $3, ledger.allocate_sequence())`,
          [legacy.answerId, legacy.subjectRef, rule, answerVersion]
        );
      } finally {
        await client.query("ROLLBACK").catch(() => undefined);
        client.release();
      }
    };

    // N3 (codex r2): the constraint is VALIDATED, read from the catalogue rather
    // than from the migration's text — `NOT VALID` can be reformatted across a
    // newline, and a string check would pass on an unvalidated constraint while
    // every historical row stayed permanently unchecked. This is the assertion
    // that catches a NOT VALID regression.
    const constraint = await database.pool.query<{ convalidated: boolean; condef: string }>(
      `SELECT c.convalidated, pg_get_constraintdef(c.oid) AS condef
         FROM pg_constraint AS c
         JOIN pg_class AS t ON t.oid = c.conrelid
         JOIN pg_namespace AS n ON n.oid = t.relnamespace
        WHERE n.nspname='serve' AND t.relname='condition_mark'
          AND c.conname='condition_mark_served_root_rule_rule_check'`
    );
    expect(constraint.rowCount).toBe(1);
    expect(constraint.rows[0]!.convalidated).toBe(true);
    // ...and it really is the DECLARED HISTORY, both members present.
    expect(constraint.rows[0]!.condef).toContain("max-propagated-strength-lexicographic-tiebreak");
    expect(constraint.rows[0]!.condef).toContain("first-configured-provider");
    // R2 (0121): the comparing judges' rule joined the declared history.
    expect(constraint.rows[0]!.condef).toContain("comparing-judges-votes-honest-strength-tiebreak");

    // The live rule and the DECLARED retired rule are both storable — the second
    // is the write DR-184 catch-up performs when it carries an old record forward.
    await expect(insertRule("max-propagated-strength-lexicographic-tiebreak")).resolves.toBeUndefined();
    await expect(insertRule(RETIRED_RULE)).resolves.toBeUndefined();
    // ...and a value outside the declared history is still refused, so the
    // constraint admits HISTORY, not anything at all.
    await expect(insertRule("some-rule-nobody-ever-ruled")).rejects.toThrow(
      /condition_mark_served_root_rule_rule_check/u
    );
  });

  /** FAILURE CASES 1 and 2 — projection and both public API routes. */
  it("B3-b a pre-0055 answer projects and parses through the public contract and both routes", async () => {
    const legacy = await sealedBeforeMigration0055(`b3-read-${digitsOnlyId()}`);
    const projection = await new ServeRepository(database.pool)
      .readAnswerProjection(legacy.answerId, legacy.askerId);

    expect(projection?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNSERVED-MAKER-POSITION",
      served_root_rule: RETIRED_RULE
    }));
    // Compile-level pin on the PROJECTION type specifically (codex r1 B3 named
    // this read site): if it narrows back to the live rule alone, the projection
    // would again assert that a value it really returns cannot exist.
    const projectedRule: ServedRootRuleHistory | null | undefined = projection
      ?.condition_mark_records.find((record) => record.mark === "UNSERVED-MAKER-POSITION")
      ?.served_root_rule;
    expect(projectedRule).toBe(RETIRED_RULE);
    // The exact call both answer routes make. Today this throws, so a pre-0055
    // answer is a 500 rather than an answer.
    expect(() => AnswerSchema.parse(projection)).not.toThrow();

    const identity = testHttpIdentity(`b3-reader-${randomUUID()}`);
    await persistHttpIdentity(identity, "b3-reader");
    const api = buildApi({
      application: {
        readAnswer: async () => projection,
        readRunAnswer: async () => projection
      } as unknown as AskApplication,
      sessions: testSessionApplication([identity]), allowedOrigin: TEST_APP_ORIGIN
    });
    try {
      for (const url of [
        `/v1/answers/${encodeURIComponent(legacy.answerId)}`,
        `/v1/runs/${encodeURIComponent(legacy.runId)}/answer`
      ]) {
        const response = await api.inject({ method: "GET", url, headers: testSessionHeaders(identity) });
        expect({ url, statusCode: response.statusCode }).toEqual({ url, statusCode: 200 });
        const body = response.json() as { condition_mark_records: { served_root_rule: string | null }[] };
        // The route returns the PRESERVED value — it is not relabelled on the wire.
        expect(body.condition_mark_records.map((record) => record.served_root_rule))
          .toContain(RETIRED_RULE);
      }
    } finally { await api.close(); }
  });

  /** FAILURE CASE 3 — DR-184 catch-up re-persists the preserved record. */
  it("B3-c catch-up carries the historical rule forward without relabelling it", async () => {
    const legacy = await sealedBeforeMigration0055(`b3-catchup-${digitsOnlyId()}`);
    const serve = new ServeRepository(database.pool);
    const source = await serve.readReviewCatchUpSource(legacy.runId);
    expect(source.answerId).toBe(legacy.answerId);

    // Exactly what prepareVersion(...).persist() does: a new immutable version
    // of the same answer, carrying the preserved records forward verbatim.
    const preserved = source.answer.condition_mark_records.map(preservedRecord);
    expect(preserved.some((record) => String(record.servedRootRule) === RETIRED_RULE)).toBe(true);

    await serve.persist(supersedingInput(source, legacy.runId, legacy.answerId, preserved));

    // Three versions now exist, and NO version was rewritten: the original
    // fresh selection still says the live rule (the new grading's: the comparing
    // judges' rule this debate was graded under), and every version sealed under
    // the retired rule still says the retired rule. Catch-up neither relabels
    // history forward nor rewrites it backward.
    const versions = await database.pool.query<{ answer_version: number; served_root_rule: string | null }>(
      `SELECT mark.answer_version, mark.served_root_rule
         FROM serve.condition_mark AS mark
        WHERE mark.answer_id=$1 AND mark.mark='UNSERVED-MAKER-POSITION'
        ORDER BY mark.answer_version`,
      [legacy.answerId]
    );
    expect(versions.rows.length).toBeGreaterThanOrEqual(3);
    expect(versions.rows[0]!.served_root_rule).toBe(SERVED_ROOT_SELECTION_RULE_JUDGES);
    expect(versions.rows.at(-1)!.served_root_rule).toBe(RETIRED_RULE);
    expect(versions.rows.slice(1).every((row) => row.served_root_rule === RETIRED_RULE)).toBe(true);
  });

  /** The other half of the law: a FRESH selection may never record a retired rule. */
  it("B3-d refuses a retired rule on a fresh (non-superseding) answer", async () => {
    const legacy = await sealedBeforeMigration0055(`b3-fresh-${digitsOnlyId()}`);
    const serve = new ServeRepository(database.pool);
    const source = await serve.readReviewCatchUpSource(legacy.runId);

    const work = new WorkItemRepository(database.pool);
    const freshWorkItemId = await work.enqueue({
      runId: legacy.runId, batteryRowId: "Q1", nodeSet: [],
      commandKey: `b3-fresh-selection:${randomUUID()}`
    });
    const freshInput = {
      runId: legacy.runId, workItemId: freshWorkItemId,
      // A distinct fact-bundle version: this is a FRESH answer for the run, not
      // another version of the existing one.
      factBundleVersion: source.factBundleVersion + 5,
      factBundleContentHash: source.factBundleContentHash,
      factBundle: source.factBundle,
      result: {
        terminal: "COMPONENTS_ONLY", answerForm: null, factBundle: source.factBundle,
        gateTrace: ["COMPONENTS_ONLY_DEFECT"], conditionMarks: ["UNSERVED-MAKER-POSITION"],
        conformance: [], coverageMode: "NOT_RUN", segments: [],
        compositionBudget: {
          tier: "low" as const, bound: 10_000, registerRowKey: "compositionBundleBudget.low",
          registerVersion: 1, sourceRef: "test-layer:B3"
        },
        confidenceBand: null, bandCeiling: null,
        projections: {
          reversalPoint: source.answer.reversal_point,
          buildsOnPrevious: source.factBundle.buildsOnPrevious,
          memoryDisclosure: source.factBundle.memoryDisclosure
        }
      } as unknown as ServeGateResult,
      segments: [], compositionRawArtifactRef: null, compositionAttempt: 0,
      conformanceRawArtifactRefs: [],
      conditionMarkRecords: [{
        mark: "UNSERVED-MAKER-POSITION" as const, scope: "answer" as const,
        subjectRef: legacy.subjectRef,
        reason: "a fresh selection trying to claim the retired rule",
        liftPath: null, servedRootRule: RETIRED_RULE as never,
        affectedNodeIds: [legacy.subjectRef]
      }],
      servedNumber: null
    };

    await expect(
      serve.persist(freshInput as Parameters<ServeRepository["persist"]>[0])
    ).rejects.toMatchObject({ code: "RETIRED_SERVED_ROOT_RULE_NOT_WRITABLE" });
  });
});

/**
 * F-H-2 — the liveness refresh path with content encryption OFF.
 *
 * `core.run_private_content_is_live` is a v1-ENCRYPTED-run predicate: its body ends
 * `WHERE run.run_id=p_run_id AND run.content_encryption_version=1`, wrapped in
 * `COALESCE(...,false)`, so it answers FALSE for a run that has no private content at all.
 * Eleven of its twelve call sites guard it accordingly; `recordQuery`'s candidate filter did
 * not, so with encryption off — the default — every run was invisible to it.
 *
 * These two tests pin the BLAST RADIUS rather than the symptom. The lifecycle test proves the
 * ARCHIVED_REVIVED transition end to end; it does not prove that a query refreshes liveness at
 * all, and that refresh is what feeds `sweep`'s `HAVING max(query.occurred_at)` and
 * `decideRetirement`'s `lastQueriedAt`.
 */
describe("F-H-2 · liveness refresh with content encryption off", () => {
  const retirementPolicy = {
    rowKey: "livenessPolicy",
    registerVersion: 1,
    sourceRef: "test-layer:DR-015-016",
    questionClass: "standard",
    reviewAfterMs: 86_400_000,
    retireAfterMs: 180 * 86_400_000
  } as const;

  /**
   * PROPERTY: an owned, unencrypted, non-erased run IS a `recordQuery` candidate, and the query
   * is recorded against it at the instant it was asked. Mutant this catches: restoring the
   * unguarded `core.run_private_content_is_live(run.run_id)` in the candidate filter, which
   * makes the run invisible and the returned count 0.
   */
  it("F-H-2 counts an unencrypted run as a candidate and records its QUERY event", async () => {
    const question = `f-h-2-refresh-${digitsOnlyId()}`;
    const runId = await createRun(question);
    const askedAt = new Date("2030-01-01T00:00:00.000Z");

    const recorded = await new LivenessRepository(database.pool)
      .recordQuery(question, `asker:${question}`, askedAt);

    expect(recorded).toBe(1);
    const events = await database.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM core.question_liveness_event
        WHERE run_id=$1 AND kind='QUERY' AND occurred_at=$2`,
      [runId, askedAt]
    );
    expect(events.rows[0]?.count).toBe("1");
  });

  /**
   * PROPERTY: re-asking a question keeps it alive — the refreshed `lastQueriedAt` is what
   * `decideRetirement` reads, so a run queried one day ago is NOT retired under a 180-day
   * window, however old the run itself is. This is the user-visible half of the defect: without
   * the refresh, a question being actively re-asked is archived anyway.
   */
  it("F-H-2 keeps a re-asked run out of a later retirement sweep", async () => {
    const question = `f-h-2-not-retired-${digitsOnlyId()}`;
    const runId = await createRun(question);
    const liveness = new LivenessRepository(database.pool);

    // The run was created "now"; without a refresh it is years stale by 2030 and retires.
    await liveness.recordQuery(question, `asker:${question}`, new Date("2030-06-01T00:00:00.000Z"));
    const archived = await liveness.sweep(new Date("2030-06-02T00:00:00.000Z"), retirementPolicy);

    expect(archived).not.toContain(runId);
  });
});

/**
 * B9b (budget spec §2.9, paid-plans spec §2.4.1–2.4.2) — THE SHARED WALL WHILE ARGUING, over the production
 * runner and a REAL CostEnvelopeGuard. The wall is "fused": its reads report nothing spent before the
 * `fuseAt`-th counted walled read, and a crossed edge from then on, for every maker — the site's day (2 300 000
 * is 115% of 2 000 000) or the run owner's week (1 100 000 is 110% of 1 000 000). Each walled attempt makes
 * exactly ONE counted read in either scope (the day's in SITE_DAY; in PERSON the day reads nothing and the
 * owner's one window is the counted read), so the n-th read is the n-th walled attempt in both scopes. The
 * doubles report no usage, so the seam does not require it.
 *
 * With no `prices` (every B9b caller) both makers are priced at B9_TINY_PRICE, one micro-unit per million
 * tokens: the run's own ceiling never speaks, and no call can move, because every maker is refused alike.
 *
 * B9c's `prices` (each maker's own price) opens a MOVE WINDOW of `moveWindowReads` reads from the fuse. There a
 * read reports the edge less THIS attempt's projection at the cheaper of the two prices — the projection the
 * gateway hands the seam, recorded just before the guard reads — so the cheaper maker's attempt fits by exact
 * equality (equality at the edge is WITHIN) and the dearer maker's attempt (the same request at nine times the
 * price) crosses. Taking the attempt's own projection keeps the margin strictly between the two makers for
 * every leg's size without a guessed byte count. After the window the crossed edge returns for every maker.
 * With prices the run's own ceiling is 1 000 000 micro-units, far above any one call's projection, and every
 * refusal it makes is counted so a case can prove it never spoke.
 *
 * `observe` pairs with the scenario's own `observe` hook: the gateway is handed each request just before it
 * builds that call's seam, so every read and every refusal is filed under the call site that made it.
 */
const B9_TINY_PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1, outputMicrosPerMillionTokens: 1 });
const B9_OWNER = randomUUID();

type B9WallScope = "SITE_DAY" | "PERSON";
/**
 * Paid plans S4c: the seat harness (`b9SeatScenario`) adds the third route (the SUPPORT_ATTACK seat and the checker)
 * and the judge-only fourth (every JUDGE and REVIEWER seat). Neither is priced by the move window, so each pays the
 * tiny price: only the two debaters' prices decide who may move.
 */
type B9Maker = "primary" | "secondary" | "third" | "fourth";
type B9WallPrices = Readonly<Record<"primary" | "secondary", ProviderTargetPrice>>;
/**
 * B9c's options for the invariant: each maker's own price and the move window (see `b9WallGuard`), and
 * `cheaperModelsOn` — the runner under test moves calls and leaves money-refused seats out (the caller passes
 * `bodyCostFallback: true` in `settings`, a setting B9c adds, so this helper never reads it).
 */
type B9WallOptions = Readonly<{
  prices?: B9WallPrices;
  moveWindowReads?: number;
  cheaperModelsOn?: boolean;
  /** Paid plans S4c (final review P3-M3): run every debate on the seat harness, an ASSIGNED run (`b9SeatScenario`). */
  seats?: boolean;
}>;
type B9WallCase = Readonly<{ label: string; scope: B9WallScope; fuseAt: number; runId: string }>;

function b9WallGuard(input: Readonly<{
  scope: B9WallScope;
  fuseAt: number;
  prices?: B9WallPrices;
  moveWindowReads?: number;
}>) {
  const edge = input.scope === "SITE_DAY" ? 2_300_000 : 1_210_000;
  const moveWindowReads = input.prices === undefined ? 0 : input.moveWindowReads ?? 0;
  const builds: { maker: B9Maker; phase: CostEnvelopePhase; sharedWall: SharedWallApplication }[] = [];
  const reads: Readonly<{ callSiteKey: string; maker: B9Maker }>[] = [];
  const refusals: string[] = [];
  let runCeilingRefusals = 0;
  let lastRequest: Readonly<{ callSiteKey: string; maker: B9Maker }> = Object.freeze({ callSiteKey: "", maker: "primary" });
  let lastProjection: Readonly<{ requestBytes: number; completionTokenCeiling: number }> | null = null;
  const fusedSpend = (): number => {
    reads.push(lastRequest);
    if (reads.length < input.fuseAt) return 0;
    if (reads.length < input.fuseAt + moveWindowReads && input.prices !== undefined && lastProjection !== null) {
      return edge - Math.min(
        projectedCallCeilingMicros(input.prices.primary, lastProjection),
        projectedCallCeilingMicros(input.prices.secondary, lastProjection)
      );
    }
    return edge;
  };
  const persons: PersonAllowanceSource = {
    read: async () => (input.scope === "PERSON" ? [Object.freeze({
      scope: "PERSON_WEEK" as const,
      limitMicros: 1_000_000,
      periodStart: new Date(Date.now() - 86_400_000),
      resetsAt: new Date(Date.now() + 86_400_000),
      finishBasisPoints: 12_100,
      closeBasisPoints: 9_500
    })] : [])
  };
  const guard = new CostEnvelopeGuard({
    store: {
      recordSpend: async () => undefined,
      readRunSpentMicros: async () => 0,
      readRunStorySpentMicros: async () => 0,
      readDaySpentMicros: async () => (input.scope === "SITE_DAY" ? fusedSpend() : 0),
      admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
    },
    policy: { perRunCeilingMicros: input.prices === undefined ? 250_000 : 1_000_000, dailyCeilingMicros: 2_000_000 },
    sharedWall: {
      finishBasisPoints: 11_500,
      persons,
      owners: {
        readRunChargeOwnerRef: async () => (input.scope === "PERSON" ? B9_OWNER : null),
        readOwnerSpentMicros: async () => fusedSpend()
      }
    }
  });
  return Object.freeze({
    wallReads: () => reads.length,
    /** The call site and maker of every counted walled read, in order. */
    reads: () => Object.freeze([...reads]),
    /** Every call site whose try the wall refused, in order (a refused call that moves is tried again at the same site). */
    refusals: () => Object.freeze([...refusals]),
    runCeilingRefusals: () => runCeilingRefusals,
    builds: () => Object.freeze([...builds]),
    observe: (maker: B9Maker, request: ProviderCallRequest) => {
      lastRequest = Object.freeze({ callSiteKey: request.callSiteKey, maker });
    },
    buildFor: (maker: B9Maker) =>
      (runId: string, phase: CostEnvelopePhase, sharedWall: SharedWallApplication): ProviderCostEnvelopeSeam => {
        builds.push({ maker, phase, sharedWall });
        const site = lastRequest.callSiteKey;
        const seam = guard.providerSeam({
          runId,
          price: (maker === "primary" || maker === "secondary" ? input.prices?.[maker] : undefined) ?? B9_TINY_PRICE,
          requireReportedUsage: false,
          phase,
          sharedWall
        });
        return {
          ...seam,
          assertCallAllowed: async (projection) => {
            lastProjection = projection;
            try {
              await seam.assertCallAllowed(projection);
            } catch (error) {
              const code = error instanceof TypedDomainError ? error.code : null;
              if (code === "DAILY_COST_ENVELOPE_REACHED" || code === "PERSON_ALLOWANCE_REACHED") refusals.push(site);
              if (code === "RUN_COST_ENVELOPE_MONEY_REACHED") runCeilingRefusals += 1;
              throw error;
            }
          }
        };
      }
  });
}

function b9Debate(label: string) {
  const primary = fullDebate(`${label} primary`);
  const secondary = fullDebate(`${label} secondary`);
  // One spare judgement and review each, so no case can run a double dry.
  return Object.freeze({
    primary: [...primary.judgements, judgementDouble(`${label} primary spare`), ...primary.reviews,
      reviewDouble("agree", `${label} primary spare review`), resil01Composition, evaluatorSatisfied()],
    secondary: [...secondary.judgements, judgementDouble(`${label} secondary spare`), ...secondary.reviews,
      reviewDouble("agree", `${label} secondary spare review`)]
  });
}

/** Who made each recorded call at one call site (a try refused before sending leaves no row). */
async function b9Callers(runId: string, callSiteKey: string): Promise<readonly string[]> {
  const rows = await database.pool.query<{ actor_ref: string }>(
    `SELECT actor_ref FROM ledger.ledger_entry
      WHERE run_id=$1 AND action_kind='MODEL_CALL' AND call_site_key=$2 ORDER BY sequence`,
    [runId, callSiteKey]
  );
  return rows.rows.map((row) => row.actor_ref);
}

/** The places the invariant must wall first at least once (budget spec §2.9's list), by call-site family. */
const B9_WALL_FAMILIES: readonly (readonly [string, RegExp])[] = Object.freeze([
  ["the first root's panel", /^PANEL:root:/u],
  ["the secondary root", /^JUDGE:root:secondary$/u],
  ["the secondary root's panel", /^PANEL:JUDGE:root:secondary:/u],
  ["a review", /^JUDGE:review:/u],
  ["an expansion leg", /^JUDGE:(?:defender|critic):/u],
  ["a child's panel", /^PANEL:JUDGE:(?:defender|critic):/u],
  ["a cross-root exchange", /^JUDGE:cross-root:/u]
]);

/**
 * THE TESTED INVARIANT (budget spec §2.9): with the new settings no run ever ends FAILED with
 * DAILY_COST_ENVELOPE_REACHED or PERSON_ALLOWANCE_REACHED, wherever the wall falls.
 *
 * A PROBE debate, fused never, lists every counted walled read in order. The fuse points are chosen from it: a
 * few early ordinals, the first read of each of B9_WALL_FAMILIES and, with prices, the first expansion or
 * cross-root leg planned on the secondary (the dearer maker), so that a call can move. Before its fuse a case
 * runs exactly as the probe did, so each case must first meet the wall at the probe's call site for its
 * ordinal, and together the cases must meet the wall first at every family: a change of call order or depth
 * that stops walling one of them fails here instead of passing quietly.
 *
 * Every case is answered. Without the cheaper-models setting every refused call cuts the arguing short (a seat
 * on the first root's panel included, M2's AUTHOR_ONLY). With it (B9c, `cheaperModelsOn`) a refused panel seat is left out, as a
 * failed seat is, and a refused movable call moves when another maker fits, so the arguing is cut short only by
 * a movable call no maker could make: one the ledger holds no recorded call for. A case cut short says so on
 * the answer under the wall's own reason, and no work item is ever terminated with either code. The cases are
 * returned for B9c's own assertions.
 */
async function runB9WallInvariant(
  settings: Partial<WalkingSkeletonSettings>,
  wallOptions: B9WallOptions = {}
): Promise<readonly B9WallCase[]> {
  const scenarioFor = async (label: string, wall: ReturnType<typeof b9WallGuard>) => {
    if (wallOptions.seats === true) return b9SeatScenario(`b9-seat-invariant-${label}`, wall, settings);
    const debate = b9Debate(`B9 invariant ${label}`);
    return executeResil01Scenario({
      label: `b9-invariant-${label}`,
      primary: debate.primary,
      secondary: debate.secondary,
      primaryCostEnvelope: wall.buildFor("primary"),
      secondaryCostEnvelope: wall.buildFor("secondary"),
      observe: (maker, request) => wall.observe(maker, request),
      settings
    });
  };
  const probeWall = b9WallGuard({
    scope: "SITE_DAY", fuseAt: Number.POSITIVE_INFINITY,
    ...(wallOptions.prices === undefined ? {} : { prices: wallOptions.prices }),
    ...(wallOptions.moveWindowReads === undefined ? {} : { moveWindowReads: wallOptions.moveWindowReads })
  });
  const probe = await scenarioFor("probe", probeWall);
  expect(probe.error, "probe").toBeNull();
  expect(probeWall.refusals(), "probe").toEqual([]);
  const reads = probeWall.reads();
  // A review's call site names the reviewed node's id, which is minted afresh in every debate, so two
  // debates' sites are compared with each node id read as one placeholder (`JUDGE:review:<node>`).
  const siteOf = (callSiteKey: string | undefined): string | undefined =>
    callSiteKey?.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu, "<node>");
  // Paid plans S4c: an assigned run marks every key with its seat; a family is read on the key without it.
  const inFamily = (pattern: RegExp, callSiteKey: string): boolean => pattern.test(seatBaseCallSiteKey(callSiteKey));
  const firstReadAt = (matches: (read: typeof reads[number]) => boolean): number => reads.findIndex(matches) + 1;
  const familyOrdinals = B9_WALL_FAMILIES.map(([name, pattern]) => {
    const ordinal = firstReadAt((read) => inFamily(pattern, read.callSiteKey));
    expect(ordinal, `the debate reaches ${name}`).toBeGreaterThan(0);
    return ordinal;
  });
  const movableSecondaryLeg = wallOptions.prices === undefined
    ? []
    : [firstReadAt((read) => read.maker === "secondary" && /^JUDGE:(?:defender|critic|cross-root):/u.test(read.callSiteKey))]
      .filter((ordinal) => ordinal > 0);
  const fusePoints = (early: readonly number[]): readonly number[] =>
    [...new Set([...early, ...familyOrdinals, ...movableSecondaryLeg])].sort((left, right) => left - right);
  const plan = [
    ...fusePoints([1, 2, 3, 4]).map((fuseAt) => ({ scope: "SITE_DAY" as const, fuseAt })),
    ...fusePoints([1, 2]).map((fuseAt) => ({ scope: "PERSON" as const, fuseAt }))
  ];
  const firstMet = new Set<string>();
  const cases: B9WallCase[] = [];
  for (const walled of plan) {
    const label = `${walled.scope}-${String(walled.fuseAt)}`;
    const wall = b9WallGuard({
      ...walled,
      ...(wallOptions.prices === undefined ? {} : { prices: wallOptions.prices }),
      ...(wallOptions.moveWindowReads === undefined ? {} : { moveWindowReads: wallOptions.moveWindowReads })
    });
    const scenario = await scenarioFor(label, wall);
    expect(scenario.error, label).toBeNull();
    expect(scenario.result?.kind, label).toBe("COMPLETED");
    expect(SERVED_TERMINALS, label).toContain(scenario.answer?.terminal);
    expect(wall.runCeilingRefusals(), label).toBe(0);
    // Before its fuse the case ran as the probe did, so it first met the wall where the probe says.
    const met = wall.reads()[walled.fuseAt - 1]?.callSiteKey;
    expect(siteOf(met), label).toBe(siteOf(reads[walled.fuseAt - 1]?.callSiteKey));
    if (met !== undefined) firstMet.add(met);
    const expected = walled.scope === "SITE_DAY" ? "DAILY_COST_ENVELOPE_REACHED" : "PERSON_ALLOWANCE_REACHED";
    const refused = wall.refusals();
    const cutShort = wallOptions.cheaperModelsOn === true
      ? (await Promise.all(refused.filter((key) => !key.startsWith("PANEL:"))
        .map((key) => b9Callers(scenario.runId, key)))).some((callers) => callers.length === 0)
      : refused.length > 0;
    const stops = (scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === "ENVELOPE_EXHAUSTED").map((record) => record.reason);
    expect(stops, label).toEqual(cutShort ? [expected] : []);
    const reasons = await database.pool.query<{ terminal_reason: string }>(
      "SELECT terminal_reason FROM core.work_item WHERE run_id=$1 AND terminal_reason IS NOT NULL",
      [scenario.runId]
    );
    for (const row of reasons.rows) {
      expect(row.terminal_reason, label).not.toMatch(/DAILY_COST_ENVELOPE_REACHED|PERSON_ALLOWANCE_REACHED/u);
    }
    cases.push(Object.freeze({ label, scope: walled.scope, fuseAt: walled.fuseAt, runId: scenario.runId }));
  }
  for (const [name, pattern] of B9_WALL_FAMILIES) {
    expect([...firstMet].some((key) => inFamily(pattern, key)), `some case meets the wall first at ${name}`).toBe(true);
  }
  return Object.freeze(cases);
}

describe("B9b — the shared wall stops the arguing, never the debate (production runner)", () => {
  it("measures every call while arguing but the first position's own, and no answer-writing call", async () => {
    const wall = b9WallGuard({ scope: "SITE_DAY", fuseAt: Number.POSITIVE_INFINITY });
    const debate = b9Debate("B9 exemptions");
    const firstPrimaryCall: string[] = [];
    const scenario = await executeResil01Scenario({
      label: "b9-wall-exemptions",
      primary: debate.primary,
      secondary: debate.secondary,
      primaryCostEnvelope: wall.buildFor("primary"),
      secondaryCostEnvelope: wall.buildFor("secondary"),
      observe: (maker, request) => {
        if (maker === "primary" && firstPrimaryCall.length === 0) firstPrimaryCall.push(request.callSiteKey);
      }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(firstPrimaryCall).toEqual(["JUDGE"]);
    const builds = wall.builds();
    // The first position's own call: the primary's first seam, made while arguing and exempt.
    expect(builds.find((build) => build.maker === "primary")).toEqual({ maker: "primary", phase: "BODY", sharedWall: "EXEMPT" });
    const walled = builds.filter((build) => build.phase === "BODY" && build.sharedWall === "APPLY");
    expect(builds.filter((build) => build.phase === "BODY" && build.sharedWall === "EXEMPT")).toHaveLength(1);
    // Every other call while arguing read the day (once per attempt; a repair attempt reads again).
    expect(walled.length).toBeGreaterThan(10);
    expect(wall.wallReads()).toBeGreaterThanOrEqual(walled.length);
    const serve = builds.filter((build) => build.phase === "SERVE");
    expect(serve.length).toBeGreaterThan(0);
    expect(serve.every((build) => build.sharedWall === "EXEMPT")).toBe(true);
  });

  it("stops the arguing at the site day's finish edge, and the debate is still answered", async () => {
    const wall = b9WallGuard({ scope: "SITE_DAY", fuseAt: 1 });
    const debate = b9Debate("B9 site day");
    const scenario = await executeResil01Scenario({
      label: "b9-wall-site-day",
      primary: debate.primary,
      secondary: debate.secondary,
      primaryCostEnvelope: wall.buildFor("primary"),
      secondaryCostEnvelope: wall.buildFor("secondary")
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.answer?.verdict_state).not.toBeNull();
    // The first walled call is the first root's panel seat: root 0 stands on its author, and nothing more is argued.
    expect(scenario.snapshot.nodes).toHaveLength(1);
    const reasonsOf = (mark: string) => (scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === mark).map((record) => record.reason);
    expect(reasonsOf("PANEL-DEGRADED-SINGLE-VOICE")).toEqual(["DAILY_COST_ENVELOPE_REACHED"]);
    expect(reasonsOf("ENVELOPE_EXHAUSTED")).toEqual(["DAILY_COST_ENVELOPE_REACHED"]);
    expect(await disclosureRowOf(answerId)).toMatchObject({ bodyStop: "DAILY", serveStop: null });
  });

  it("stops the arguing at a person's window, under its own reason, and the owner's row records ALLOWANCE", async () => {
    const wall = b9WallGuard({ scope: "PERSON", fuseAt: 1 });
    const debate = b9Debate("B9 person week");
    const scenario = await executeResil01Scenario({
      label: "b9-wall-person",
      primary: debate.primary,
      secondary: debate.secondary,
      primaryCostEnvelope: wall.buildFor("primary"),
      secondaryCostEnvelope: wall.buildFor("secondary")
    });

    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(scenario.snapshot.nodes).toHaveLength(1);
    const reasonsOf = (mark: string) => (scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.mark === mark).map((record) => record.reason);
    expect(reasonsOf("ENVELOPE_EXHAUSTED")).toEqual(["PERSON_ALLOWANCE_REACHED"]);
    // 0076's CHECK knew four stop kinds; the row is written only because 0083 widened it (B3, ruling R-20).
    expect(await disclosureRowOf(answerId)).toMatchObject({ bodyStop: "ALLOWANCE" });
  });

  it("lets the owner's disclosure row name the person's allowance (0083 widened 0076's two stop CHECKs, R-20)", async () => {
    const definitions = await database.pool.query<{ conname: string; definition: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'serve.serve_disclosure'::regclass
          AND conname IN ('serve_disclosure_body_stop_check', 'serve_disclosure_serve_stop_check')
        ORDER BY conname`
    );
    expect(definitions.rows.map((row) => row.conname))
      .toEqual(["serve_disclosure_body_stop_check", "serve_disclosure_serve_stop_check"]);
    for (const row of definitions.rows) expect(row.definition, row.conname).toContain("'ALLOWANCE'");
  });

  it("never ends a run FAILED with the site's or a person's wall, wherever the wall falls (the tested invariant)", async () => {
    // Without the cheaper-models setting nothing moves: every case's rows are B9c's to read, none here.
    const cases = await runB9WallInvariant({});
    expect(cases.length).toBeGreaterThan(B9_WALL_FAMILIES.length);
  }, 1_200_000);
});

/** B9c: a money seam that refuses the BODY calls at these ordinals (1-based, per gateway). */
function refuseBodyOrdinals(ordinals: readonly number[]) {
  let bodyCalls = 0;
  const phases: CostEnvelopePhase[] = [];
  return Object.freeze({
    phases: () => Object.freeze([...phases]),
    build: (_runId: string, phase: CostEnvelopePhase): ProviderCostEnvelopeSeam => {
      phases.push(phase);
      const ordinal = phase === "BODY" ? (bodyCalls += 1) : 0;
      const refused = phase === "BODY" && ordinals.includes(ordinal);
      return {
        assertCallAllowed: () => {
          if (refused) throw new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", `test-layer: BODY call ${String(ordinal)} does not fit`);
        },
        recordCall: () => undefined,
        assertUsageReported: () => undefined
      };
    }
  });
}

/**
 * B9c: a money seam that refuses the BODY calls whose call site `refuse` names — the one its gateway was last handed.
 * `refuse` is also told the run, for a choice that depends on the debate (its seeded reviewer circle).
 */
function refuseBodyCallSites(refuse: (callSiteKey: string, runId: string) => boolean) {
  let lastCallSiteKey = "";
  return Object.freeze({
    observe: (request: ProviderCallRequest) => { lastCallSiteKey = request.callSiteKey; },
    build: (runId: string, phase: CostEnvelopePhase): ProviderCostEnvelopeSeam => {
      const refused = phase === "BODY" && refuse(lastCallSiteKey, runId);
      const site = lastCallSiteKey;
      return {
        assertCallAllowed: () => {
          if (refused) throw new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", `test-layer: ${site} does not fit`);
        },
        recordCall: () => undefined,
        assertUsageReported: () => undefined
      };
    }
  });
}

/**
 * B9c: the FIRST call at a site `pattern` matches is refused for money on whichever maker makes it — its planned
 * maker, since the planned maker is always asked first — and every other call is let through, the moved try at
 * that same site included. Both makers' seams share the one decision, so no test has to know who plans a leg.
 */
function refuseFirstCallAt(pattern: RegExp) {
  let moved: Readonly<{ callSiteKey: string; planned: "primary" | "secondary" }> | null = null;
  const seamFor = (maker: "primary" | "secondary") => refuseBodyCallSites((key) => {
    if (moved !== null || !pattern.test(key)) return false;
    moved = Object.freeze({ callSiteKey: key, planned: maker });
    return true;
  });
  const primary = seamFor("primary");
  const secondary = seamFor("secondary");
  return Object.freeze({
    primary,
    secondary,
    observe: (maker: "primary" | "secondary", request: ProviderCallRequest) =>
      (maker === "primary" ? primary : secondary).observe(request),
    moved: () => moved
  });
}

const b9Judgements = (label: string, count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => judgementDouble(`${label} position ${String(index + 1)}`));
const b9Reviews = (label: string, count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => reviewDouble("agree", `${label} review ${String(index + 1)}`));

/** Each root, in the order it was minted, and the provider whose recorded call wrote it. */
async function b9RootAuthors(runId: string): Promise<readonly Readonly<{ node_id: string; provider_ref: string }>[]> {
  const rows = await database.pool.query<{ node_id: string; provider_ref: string }>(
    `SELECT node.node_id::text AS node_id, artifact.provider_ref
       FROM core.node AS node
       JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id::text = node.provenance_ref::text
      WHERE node.run_id = $1 AND node.parent_node_id IS NULL
      ORDER BY node.created_at_seq`,
    [runId]
  );
  return rows.rows;
}

/**
 * The node minted from the recorded call at one call site, and the provider whose recorded call wrote it — the
 * same join as `b9RootAuthors` (the node's provenance is the call's raw artifact), found through the call's own
 * ledger row rather than by `parent_node_id IS NULL`. Null when no node came of that site.
 */
async function b9NodeAt(runId: string, callSiteKey: string): Promise<Readonly<{ node_id: string; provider_ref: string }> | null> {
  const rows = await database.pool.query<{ node_id: string; provider_ref: string }>(
    `SELECT node.node_id::text AS node_id, artifact.provider_ref
       FROM core.node AS node
       JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id::text = node.provenance_ref::text
       JOIN ledger.ledger_entry AS entry
         ON entry.attempt_id = artifact.attempt_id AND entry.action_kind = 'MODEL_CALL'
      WHERE node.run_id = $1 AND entry.call_site_key = $2`,
    [runId, callSiteKey]
  );
  expect(rows.rows.length, callSiteKey).toBeLessThanOrEqual(1);
  return rows.rows[0] ?? null;
}

/** The author a node's panel names (`disagreement.panel.authorProviderRef`). */
async function b9PanelAuthor(runId: string, nodeId: string): Promise<readonly string[]> {
  const rows = await database.pool.query<{ author: string }>(
    "SELECT disagreement #>> '{panel,authorProviderRef}' AS author FROM ledger.reduced_judgement WHERE run_id=$1 AND node_id=$2",
    [runId, nodeId]
  );
  return rows.rows.map((row) => row.author);
}

/** Every note the run's panels carry (`disagreement.panel.notes`): whose seat, how it fell over, and why. */
async function b9PanelNotes(runId: string): Promise<readonly Readonly<{
  nodeId: string; memberRole: string; failureKind: string; reason: string;
}>[]> {
  const rows = await database.pool.query<{
    node_id: string;
    notes: readonly Readonly<{ memberRole: string; failureKind: string; reason: string }>[] | null;
  }>(
    "SELECT node_id::text AS node_id, disagreement #> '{panel,notes}' AS notes FROM ledger.reduced_judgement WHERE run_id=$1",
    [runId]
  );
  return rows.rows.flatMap((row) => (row.notes ?? []).map((note) => Object.freeze({
    nodeId: row.node_id, memberRole: note.memberRole, failureKind: note.failureKind, reason: note.reason
  })));
}

/** The owner's record of the run's moved calls, through B8's one reader (R-2). */
async function b9Substitutions(runId: string) {
  return (await new RunCostSubstitutionRepository(database.pool).listForRun(runId))
    .map(({ callSiteKey, plannedProviderRef, usedProviderRef, reason }) => ({ callSiteKey, plannedProviderRef, usedProviderRef, reason }));
}

const B9_PRICES = new Map([
  [PRIMARY_REF, { inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 }],
  [SECONDARY_REF, { inputMicrosPerMillionTokens: 9_000_000, outputMicrosPerMillionTokens: 9_000_000 }]
]);

/** M=3: C (THIRD_REF) is the cheapest, B (SECONDARY_REF) the dearest. */
const B9_THREE_PRICES = new Map([
  [PRIMARY_REF, { inputMicrosPerMillionTokens: 3_000_000, outputMicrosPerMillionTokens: 3_000_000 }],
  [SECONDARY_REF, { inputMicrosPerMillionTokens: 9_000_000, outputMicrosPerMillionTokens: 9_000_000 }],
  [THIRD_REF, { inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 }]
]);

/**
 * B9c: a REAL CostEnvelopeGuard priced by B9_PRICES under which only the cheaper maker (the primary) can pay. Its
 * store reports the run as having spent the per-run ceiling less THIS attempt's projection at the primary's
 * price — each seam hands the store the projection it is asked about, just before the guard reads it — so the
 * primary's call fits by exact equality and the secondary's (the same request at nine times the price) never
 * does: its authoring calls and its panel seats alike. With no reserve and no overrun the answer-writer, the
 * primary, is held to the same arithmetic and fits too.
 */
function b9OnlyTheCheaperMakerPays() {
  const perRunCeilingMicros = 1_000_000;
  const cheaper = B9_PRICES.get(PRIMARY_REF)!;
  let asked: Readonly<{ requestBytes: number; completionTokenCeiling: number }> | null = null;
  const guard = new CostEnvelopeGuard({
    store: {
      recordSpend: async () => undefined,
      readRunSpentMicros: async () => (asked === null ? 0 : perRunCeilingMicros - projectedCallCeilingMicros(cheaper, asked)),
      readRunStorySpentMicros: async () => 0,
      readDaySpentMicros: async () => 0,
      admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
    },
    policy: { perRunCeilingMicros, dailyCeilingMicros: 2_000_000 }
  });
  return Object.freeze({
    buildFor: (maker: "primary" | "secondary") =>
      (runId: string, phase: CostEnvelopePhase): ProviderCostEnvelopeSeam => {
        const seam = guard.providerSeam({
          runId, price: B9_PRICES.get(maker === "primary" ? PRIMARY_REF : SECONDARY_REF)!, requireReportedUsage: false, phase
        });
        return {
          ...seam,
          assertCallAllowed: async (projection) => {
            asked = projection;
            await seam.assertCallAllowed(projection);
          }
        };
      }
  });
}

/**
 * B9c: an M=3 debate (Maker A = PRIMARY_REF, B = SECONDARY_REF, C = THIRD_REF, priced by B9_THREE_PRICES) over the
 * production runner with cheaper models on. Each maker's money seam refuses the BODY calls its `refuse` names;
 * `onCall` sees every request each maker's gateway is handed, before the seam.
 */
async function runB9ThreeMakers(input: Readonly<{
  label: string;
  responses: Readonly<Record<"a" | "b" | "c", readonly ProviderDoubleResponse[]>>;
  refuse: Readonly<Record<"a" | "b" | "c", (callSiteKey: string, runId: string) => boolean>>;
  onCall?: (maker: "a" | "b" | "c", request: ProviderCallRequest) => void;
}>): Promise<Readonly<{ runId: string; result: Awaited<ReturnType<WalkingSkeletonRunner["executeWorkItem"]>> }>> {
  const doubles = {
    a: await startProviderDouble(input.responses.a),
    b: await startProviderDouble(input.responses.b),
    c: await startProviderDouble(input.responses.c)
  };
  const seams = {
    a: refuseBodyCallSites(input.refuse.a),
    b: refuseBodyCallSites(input.refuse.b),
    c: refuseBodyCallSites(input.refuse.c)
  };
  const gateway = (maker: "a" | "b" | "c", model: string, makerName: string): ProviderGateway => {
    const inner = createPostgresProviderGateway(runnerPool, {
      endpoint: doubles[maker].endpoint, model, maker: makerName, buildCostEnvelopeSeam: seams[maker].build
    });
    return { call: (request) => { input.onCall?.(maker, request); seams[maker].observe(request); return inner.call(request); } };
  };
  try {
    const question = `${input.label}-${digitsOnlyId()}`;
    const runId = await createRun(question, 90, 3, 1);
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `runner-test:${question}`
    });
    const runner = new WalkingSkeletonRunner(runnerPool, gateway("a", "test-layer/maker-a", "maker-a"), {
      ...runnerSettings(),
      providerRef: PRIMARY_REF,
      maker: "maker-a",
      critique: { provider: gateway("b", "test-layer/maker-b", "maker-b"), providerRef: SECONDARY_REF, maker: "maker-b" },
      additionalMakers: [{ provider: gateway("c", "test-layer/maker-c", "maker-c"), providerRef: THIRD_REF, maker: "maker-c" }],
      scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
      bodyCostFallback: true,
      providerPrices: B9_THREE_PRICES
    });
    return Object.freeze({ runId, result: await runner.executeWorkItem(workItemId) });
  } finally {
    await doubles.c.stop();
    await doubles.b.stop();
    await doubles.a.stop();
  }
}

describe("B9c — a cheaper maker while arguing, the first call's try, the owner's record (production runner)", () => {
  it("moves the secondary root to the cheaper maker with the same framed prompt; its author is the model that wrote it", async () => {
    const seen: { maker: "primary" | "secondary"; request: ProviderCallRequest }[] = [];
    const scenario = await executeResil01Scenario({
      label: "b9c-secondary-root-moved",
      primary: [...b9Judgements("B9c primary", 6), ...b9Reviews("B9c primary", 6), resil01Composition, evaluatorSatisfied()],
      secondary: [...b9Judgements("B9c secondary", 6), ...b9Reviews("B9c secondary", 6)],
      primaryCostEnvelope: moneySeam().build,
      // The secondary's second call while arguing is its own root.
      secondaryCostEnvelope: refuseBodyOrdinals([2]).build,
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES },
      observe: (maker, request) => { if (request.callSiteKey === "JUDGE:root:secondary") seen.push({ maker, request }); }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    // Planned on the secondary, refused before sending, then the SAME request on the primary.
    expect(seen.map((entry) => entry.maker)).toEqual(["secondary", "primary"]);
    expect(seen[1]!.request.providerRef).toBe(PRIMARY_REF);
    expect(seen[1]!.request.callSiteKey).toBe(seen[0]!.request.callSiteKey);
    expect(seen[1]!.request.contractHash).toBe(seen[0]!.request.contractHash);
    expect(seen[1]!.request.bound).toEqual(seen[0]!.request.bound);
    expect(JSON.stringify(seen[1]!.request.packet)).toBe(JSON.stringify(seen[0]!.request.packet));
    expect(await b9Callers(scenario.runId, "JUDGE:root:secondary")).toEqual([PRIMARY_REF]);
    // Both roots were written by the primary, and the second one's panel names that author.
    const roots = await b9RootAuthors(scenario.runId);
    expect(roots.map((root) => root.provider_ref)).toEqual([PRIMARY_REF, PRIMARY_REF]);
    expect(await b9PanelAuthor(scenario.runId, roots[1]!.node_id)).toEqual([PRIMARY_REF]);
    // Its review is by a maker other than its actual author.
    expect(await b9Callers(scenario.runId, `JUDGE:review:${roots[1]!.node_id}`)).toEqual([SECONDARY_REF]);
    // The owner's record, and nothing on the answer: the move fitted, so nothing was cut short.
    expect(await b9Substitutions(scenario.runId)).toEqual([{
      callSiteKey: "JUDGE:root:secondary", plannedProviderRef: SECONDARY_REF, usedProviderRef: PRIMARY_REF, reason: "RUN_ARGUING"
    }]);
    // Budget spec §2.9: the move is "shown in the operator's run report". The SHIPPED command over the
    // SHIPPED reader, asked by the ANSWER's id, so the list is also proved to be read by the row's runId.
    const printed: string[] = [];
    const refused: string[] = [];
    expect(await runServeDisclosureCli(
      [answerIdOf(scenario)],
      { stdout: (text) => printed.push(text), stderr: (text) => refused.push(text) },
      () => openServeDisclosureReader(database.connectionString, false)
    )).toBe(0);
    expect(refused).toEqual([]);
    expect(printed.join("")).toContain(
      `models chosen for cost: 1\n  JUDGE:root:secondary: ${SECONDARY_REF} -> ${PRIMARY_REF}, because of the run's own money while arguing\n`
    );
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
    expect(JSON.stringify(scenario.answer?.composed_text ?? [])).not.toContain("lower-cost");
  });

  it("gives the first position's own call the same try (RUN_FIRST_CALL); its refused seat is left out and the arguing goes on", async () => {
    const seen: { maker: "primary" | "secondary"; callSiteKey: string }[] = [];
    const scenario = await executeResil01Scenario({
      label: "b9c-first-call-moved",
      primary: [...b9Judgements("B9c first-call primary", 7), ...b9Reviews("B9c first-call primary", 7), resil01Composition, evaluatorSatisfied()],
      secondary: [...b9Judgements("B9c first-call secondary", 7), ...b9Reviews("B9c first-call secondary", 7)],
      // The primary's first call (the first position) and its seat on that root's panel are refused.
      primaryCostEnvelope: refuseBodyOrdinals([1, 2]).build,
      secondaryCostEnvelope: moneySeam().build,
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES },
      observe: (maker, request) => { seen.push({ maker, callSiteKey: request.callSiteKey }); }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(await b9Callers(scenario.runId, "JUDGE")).toEqual([SECONDARY_REF]);
    // The secondary wrote the first position, and then its own root: the arguing went on past the refused seat.
    const roots = await b9RootAuthors(scenario.runId);
    expect(roots.map((root) => root.provider_ref)).toEqual([SECONDARY_REF, SECONDARY_REF]);
    expect(await b9Substitutions(scenario.runId)).toEqual([{
      callSiteKey: "JUDGE", plannedProviderRef: PRIMARY_REF, usedProviderRef: SECONDARY_REF, reason: "RUN_FIRST_CALL"
    }]);
    // The first position was asked of the primary, then of the secondary; the root's panel seat stayed with its own maker.
    expect(seen.filter((entry) => entry.callSiteKey === "JUDGE").map((entry) => entry.maker)).toEqual(["primary", "secondary"]);
    expect(seen.filter((entry) => entry.callSiteKey.startsWith("PANEL:root:")).map((entry) => entry.maker)).toEqual(["primary"]);
    // That refused seat is left out as a failed seat is: root 0 rests on its author, under the stop's own code, and
    // nothing was cut short.
    const records = scenario.answer?.condition_mark_records ?? [];
    expect(records.filter((record) => record.subject_ref === roots[0]!.node_id && record.mark === "PANEL-DEGRADED-SINGLE-VOICE")
      .map((record) => record.reason)).toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
    expect((await b9PanelNotes(scenario.runId)).map((note) => note.failureKind)).not.toContain("PROVIDER_ERROR");
  });

  it("raises RUN_CEILING_BELOW_FIRST_CALL only after every maker refused the first position's own call", async () => {
    const secondarySeam = refuseBodyOrdinals([1]);
    const scenario = await executeResil01Scenario({
      label: "b9c-first-call-nobody-fits",
      primary: [judgementDouble("B9c never-authored primary")],
      secondary: [judgementDouble("B9c never-authored secondary")],
      primaryCostEnvelope: refuseBodyOrdinals([1]).build,
      secondaryCostEnvelope: secondarySeam.build,
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES }
    });

    expect(scenario.result).toBeNull();
    expect((scenario.error as TypedDomainError).code).toBe("RUN_CEILING_BELOW_FIRST_CALL");
    expect(runnerTerminalFailureReason(scenario.error)).toBe("RUNNER_EXECUTION_FAILED:RUN_CEILING_BELOW_FIRST_CALL");
    // The other maker WAS tried, and refused before anything was sent.
    expect(secondarySeam.phases()).toEqual(["BODY"]);
    expect(scenario.primaryCalls).toBe(0);
    expect(scenario.secondaryCalls).toBe(0);
    expect(await b9Substitutions(scenario.runId)).toEqual([]);
  });

  // Budget spec §2.9 ("The first call"): a cheaper maker whose transport died did not refuse, so the first
  // position's own call is held and retried (root 0's MAKER_POSITION cooldown) instead of failing as a ceiling below
  // one call. The primary's seam refuses the first position on EVERY try, the cooldown's final attempt included
  // (refuseBodyOrdinals([1]) would let the retry through to the primary; [1, 2] would also do).
  it("holds and retries the first position when the one cheaper maker's transport died, instead of failing the ceiling", async () => {
    const primarySeam = refuseBodyCallSites((key) => key === FIRST_POSITION_CALL_SITE_KEY);
    const scenario = await executeResil01Scenario({
      label: "b9c-first-call-transport-then-cooldown",
      primary: [...b9Judgements("B9c first-call cooldown primary", 7), ...b9Reviews("B9c first-call cooldown primary", 7),
        resil01Composition, evaluatorSatisfied()],
      // One failing response per call, as in the "its transport died" case below: the first try's one attempt dies,
      // and the cooldown's final attempt is answered.
      secondary: [{ status: 503 }, judgementDouble("B9c first call after cooldown"),
        ...b9Judgements("B9c first-call cooldown secondary", 7), ...b9Reviews("B9c first-call cooldown secondary", 7)],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: moneySeam().build,
      observe: (maker, request) => { if (maker === "primary") primarySeam.observe(request); },
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    // Exactly one hold and one retry, both at the first position's own call site.
    expect(scenario.lifecycle.filter((row) => row.state === "COOLDOWN_HOLD" || row.state === "COOLDOWN_RETRY")
      .map((row) => [row.state, row.call_site_key])).toEqual([["COOLDOWN_HOLD", "JUDGE"], ["COOLDOWN_RETRY", "JUDGE"]]);
    // After the hold the secondary wrote the first position, and the owner's record names that one move.
    const roots = await b9RootAuthors(scenario.runId);
    expect(roots[0]?.provider_ref).toBe(SECONDARY_REF);
    expect(await b9Substitutions(scenario.runId)).toEqual([{
      callSiteKey: "JUDGE", plannedProviderRef: PRIMARY_REF, usedProviderRef: SECONDARY_REF, reason: "RUN_FIRST_CALL"
    }]);
  });

  it("halts the first position as MAKER_POSITION_UNAVAILABLE, never RUN_CEILING_BELOW_FIRST_CALL, when that transport dies again", async () => {
    const primarySeam = refuseBodyCallSites((key) => key === FIRST_POSITION_CALL_SITE_KEY);
    const scenario = await executeResil01Scenario({
      label: "b9c-first-call-transport-halted",
      primary: [],
      // The first try dies, and so does the cooldown's final attempt (its second attempt finds the double empty), the
      // same layout RESIL-01 H1 gives the primary when its own transport dies.
      secondary: [{ status: 503 }, { status: 503 }],
      primaryCostEnvelope: primarySeam.build,
      secondaryCostEnvelope: moneySeam().build,
      observe: (maker, request) => { if (maker === "primary") primarySeam.observe(request); },
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES }
    });

    expect(scenario.result).toBeNull();
    expect((scenario.error as TypedDomainError).code).toBe("MAKER_POSITION_UNAVAILABLE");
    expect(scenario.lifecycle).toContainEqual(expect.objectContaining({
      kind: "node.retrying", state: "COOLDOWN_HOLD", call_site_key: "JUDGE"
    }));
    expect(scenario.lifecycle).toContainEqual(expect.objectContaining({
      kind: "ledger.could_not_do", state: "MAKER_POSITION_HALTED", call_site_key: "JUDGE"
    }));
    // The primary was refused before sending on both tries, and nothing moved.
    expect(scenario.primaryCalls).toBe(0);
    expect(await b9Substitutions(scenario.runId)).toEqual([]);
  });

  it("leaves a seat refused for money out only with the setting; without it the stop travels, as today (M2)", async () => {
    const run = async (label: string, settings: Partial<WalkingSkeletonSettings>) => {
      // The primary cannot pay for its seat on the secondary root's panel; everything else fits.
      const seam = refuseBodyCallSites((key) => key.startsWith("PANEL:JUDGE:root:secondary:"));
      return executeResil01Scenario({
        label,
        primary: [...b9Judgements(`${label} primary`, 7), ...b9Reviews(`${label} primary`, 7), resil01Composition, evaluatorSatisfied()],
        secondary: [...b9Judgements(`${label} secondary`, 7), ...b9Reviews(`${label} secondary`, 7)],
        primaryCostEnvelope: seam.build,
        secondaryCostEnvelope: moneySeam().build,
        observe: (maker, request) => { if (maker === "primary") seam.observe(request); },
        settings
      });
    };
    const reasonsOf = (scenario: Awaited<ReturnType<typeof run>>, mark: string, subjectRef?: string): readonly string[] =>
      (scenario.answer?.condition_mark_records ?? [])
        .filter((record) => record.mark === mark && (subjectRef === undefined || record.subject_ref === subjectRef))
        .map((record) => record.reason);

    // Without the setting: the refused seat travels (TRAVEL), root 1 is never minted, and the arguing stops there.
    const today = await run("b9c-seat-travels", {});
    expect(today.error).toBeNull();
    expect((await b9RootAuthors(today.runId)).map((root) => root.provider_ref)).toEqual([PRIMARY_REF]);
    expect(reasonsOf(today, "ENVELOPE_EXHAUSTED")).toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    expect((await b9PanelNotes(today.runId)).map((note) => note.failureKind)).not.toContain("SPEND_REFUSED");

    // With it: the seat is left out as a failed seat is, root 1 stands on its author's voice, and the arguing goes on.
    const leftOut = await run("b9c-seat-left-out", { bodyCostFallback: true, providerPrices: B9_PRICES });
    expect(leftOut.error).toBeNull();
    expect(leftOut.result?.kind).toBe("COMPLETED");
    const roots = await b9RootAuthors(leftOut.runId);
    expect(roots.map((root) => root.provider_ref)).toEqual([PRIMARY_REF, SECONDARY_REF]);
    expect(reasonsOf(leftOut, "PANEL-DEGRADED-SINGLE-VOICE", roots[1]!.node_id)).toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    expect(leftOut.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
    expect((await b9PanelNotes(leftOut.runId))
      .filter((note) => note.nodeId === roots[1]!.node_id && note.failureKind !== "PRODUCER_GRADING_FORBIDDEN")
      .map((note) => [note.failureKind, note.reason])).toEqual([["SPEND_REFUSED", "RUN_COST_ENVELOPE_MONEY_REACHED"]]);
    expect(await b9Substitutions(leftOut.runId)).toEqual([]);
  });

  it("with a real guard: a maker that can pay neither its root nor its seat has its root moved and its seat left out", async () => {
    const guard = b9OnlyTheCheaperMakerPays();
    const scenario = await executeResil01Scenario({
      label: "b9c-real-guard-dear-pays-nothing",
      primary: [...b9Judgements("B9c real primary", 9), ...b9Reviews("B9c real primary", 2), resil01Composition, evaluatorSatisfied()],
      secondary: [...b9Judgements("B9c real secondary", 2), ...b9Reviews("B9c real secondary", 2)],
      primaryCostEnvelope: guard.buildFor("primary"),
      secondaryCostEnvelope: guard.buildFor("secondary"),
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    // Root 1 was planned on the secondary, which could not pay for it: the primary wrote it.
    const roots = await b9RootAuthors(scenario.runId);
    expect(roots.map((root) => root.provider_ref)).toEqual([PRIMARY_REF, PRIMARY_REF]);
    expect(await b9Callers(scenario.runId, "JUDGE:root:secondary")).toEqual([PRIMARY_REF]);
    expect(await b9Substitutions(scenario.runId)).toContainEqual({
      callSiteKey: "JUDGE:root:secondary", plannedProviderRef: SECONDARY_REF, usedProviderRef: PRIMARY_REF, reason: "RUN_ARGUING"
    });
    // Its panel: the secondary's seat, refused for the same money, is left out as a failed seat is, under the
    // stop's own code, and never as a vendor's fault.
    expect((scenario.answer?.condition_mark_records ?? [])
      .filter((record) => record.subject_ref === roots[1]!.node_id && record.mark === "PANEL-DEGRADED-SINGLE-VOICE")
      .map((record) => record.reason)).toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    const notes = await b9PanelNotes(scenario.runId);
    expect(notes.map((note) => note.failureKind)).not.toContain("PROVIDER_ERROR");
    expect(notes.filter((note) => note.nodeId === roots[1]!.node_id && note.failureKind === "SPEND_REFUSED")
      .map((note) => note.reason)).toEqual(["RUN_COST_ENVELOPE_MONEY_REACHED"]);
    // The arguing went on past both refused seats, until a call no maker could make: a review of a primary node,
    // which may never move onto its author.
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({ bodyStop: "MONEY" });
  });

  it.each([
    ["an expansion leg", "leg", /^JUDGE:(?:defender|critic):root0:r1:p0$/u, null],
    ["a cross-root exchange", "cross-root", /^JUDGE:cross-root:0->1$/u, "primary"]
  ] as const)("moves %s to the other maker: its node, panel and review follow the model that wrote it", async (_name, slug, pattern, plannedMaker) => {
    const refusal = refuseFirstCallAt(pattern);
    const scenario = await executeResil01Scenario({
      label: `b9c-moved-${slug}`,
      depth: 1,
      primary: [...b9Judgements(`B9c ${slug} primary`, 7), ...b9Reviews(`B9c ${slug} primary`, 7), resil01Composition, evaluatorSatisfied()],
      secondary: [...b9Judgements(`B9c ${slug} secondary`, 7), ...b9Reviews(`B9c ${slug} secondary`, 7)],
      primaryCostEnvelope: refusal.primary.build,
      secondaryCostEnvelope: refusal.secondary.build,
      observe: (maker, request) => refusal.observe(maker, request),
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    const moved = refusal.moved();
    expect(moved).not.toBeNull();
    // Root 0's cross-root exchange is authored by root 0's maker, the primary.
    if (plannedMaker !== null) expect(moved!.planned).toBe(plannedMaker);
    const planned = moved!.planned === "primary" ? PRIMARY_REF : SECONDARY_REF;
    const writer = moved!.planned === "primary" ? SECONDARY_REF : PRIMARY_REF;
    // (a) The planned try was refused before sending; the other maker made the call.
    expect(await b9Callers(scenario.runId, moved!.callSiteKey)).toEqual([writer]);
    // (c) The node minted at that site is recorded as the writer's...
    const node = await b9NodeAt(scenario.runId, moved!.callSiteKey);
    expect(node?.provider_ref).toBe(writer);
    // (b) ...its panel names the writer as its author...
    expect(await b9PanelAuthor(scenario.runId, node!.node_id)).toEqual([writer]);
    // (d) ...and its review is by a maker other than the writer.
    const reviewers = await b9Callers(scenario.runId, `JUDGE:review:${node!.node_id}`);
    expect(reviewers.length).toBeGreaterThan(0);
    expect(reviewers).not.toContain(writer);
    // (e) The owner's record, and (f) nothing cut short: the move fitted.
    expect(await b9Substitutions(scenario.runId)).toEqual([{
      callSiteKey: moved!.callSiteKey, plannedProviderRef: planned, usedProviderRef: writer, reason: "RUN_ARGUING"
    }]);
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
  });

  it.each([
    ["its transport died", "transport", { status: 503 }],
    ["its content was refused after its repairs", "content", JSON.stringify({ statement: "B9c a judgement with nothing else" })]
  ] as const)("keeps a clean money stop when the cheaper maker cannot serve because %s: no cooldown, no FAILED run", async (_name, slug, failing) => {
    const seen: ("primary" | "secondary")[] = [];
    const secondarySeam = refuseBodyCallSites((key) => key === "JUDGE:root:secondary");
    const scenario = await executeResil01Scenario({
      label: `b9c-fallback-cannot-serve-${slug}`,
      // Root 0, then the moved secondary root: the failing response, and a second one for the cooldown's final
      // attempt, which the fallback must never reach.
      primary: [judgementDouble(`B9c ${slug} root 0`), failing, failing, judgementDouble(`B9c ${slug} primary spare`),
        ...b9Reviews(`B9c ${slug} primary`, 2), resil01Composition, evaluatorSatisfied()],
      secondary: [judgementDouble(`B9c ${slug} secondary never sent`), ...b9Reviews(`B9c ${slug} secondary`, 2)],
      primaryCostEnvelope: moneySeam().build,
      secondaryCostEnvelope: secondarySeam.build,
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES },
      observe: (maker, request) => {
        if (maker === "secondary") secondarySeam.observe(request);
        if (request.callSiteKey === "JUDGE:root:secondary") seen.push(maker);
      }
    });

    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    // The cheaper maker WAS tried at the same site, once, and could not serve.
    expect(seen).toEqual(["secondary", "primary"]);
    // So the planned refusal travels: a clean MONEY stop, no cooldown hold, nothing moved, root 1 never minted.
    expect(scenario.lifecycle.filter((row) => row.state === "COOLDOWN_HOLD" || row.state === "COOLDOWN_RETRY")).toEqual([]);
    expect(await b9Substitutions(scenario.runId)).toEqual([]);
    expect((await b9RootAuthors(scenario.runId)).map((root) => root.provider_ref)).toEqual([PRIMARY_REF]);
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({ bodyStop: "MONEY" });
  });

  it("keeps a review off the node's ACTUAL author even when that author is the cheapest maker (M=3)", async () => {
    const EXPANSION = /^JUDGE:(defender|critic):/u;
    // Owner ruling 2026-10-10 (PR #131): reviewers go round each debate's own seeded circle. The moved root is C's
    // first node, so its review is planned on the maker right after C round THIS debate's circle — A in some debates,
    // B in others — and that is the planned maker's first review of the run: A never reviews its own root, and when
    // B follows C, A's root goes to C. So whichever maker is planned there is refused for money on that first review,
    // and the review must move to the other one, never to C.
    const plannedOnMoved = (runId: string): "a" | "b" => {
      const circle = reviewerTurnOrder(runId, ["maker-a", "maker-b", "maker-c"]);
      return circle[(circle.indexOf("maker-c") + 1) % 3] === "maker-a" ? "a" : "b";
    };
    const reviewsAsked = { a: 0, b: 0 };
    const refusedFirstReview = (maker: "a" | "b", key: string, runId: string): boolean =>
      key.startsWith("JUDGE:review:") && plannedOnMoved(runId) === maker && (reviewsAsked[maker] += 1) === 1;
    const { runId, result } = await runB9ThreeMakers({
      label: "b9c-review-actual-author",
      responses: {
        a: [judgementDouble("B9c Maker A root"), reviewDouble("agree", "B9c A review 1"),
          reviewDouble("agree", "B9c A review 2"), resil01Composition, evaluatorSatisfied()],
        b: [reviewDouble("agree", "B9c B review 1"), reviewDouble("agree", "B9c B review 2"),
          reviewDouble("agree", "B9c B review 3"), judgementDouble("B9c Maker B spare")],
        c: [judgementDouble("B9c Maker C root 1"), judgementDouble("B9c Maker C root 2"), reviewDouble("agree", "B9c C review 1")]
      },
      refuse: {
        a: (key, runId) => EXPANSION.test(key) || refusedFirstReview("a", key, runId),
        // B can pay neither its own root nor any panel seat: its seats are left out, as failed seats are.
        b: (key, runId) => key === "JUDGE:root:secondary" || EXPANSION.test(key) || key.startsWith("PANEL:")
          || refusedFirstReview("b", key, runId),
        c: (key) => EXPANSION.test(key)
      }
    });

    expect(result.kind).toBe("COMPLETED");
    // B could not pay for its own root: C, the cheapest, wrote it.
    const roots = await b9RootAuthors(runId);
    expect(roots.map((root) => root.provider_ref)).toEqual([PRIMARY_REF, THIRD_REF, THIRD_REF]);
    const moved = roots[1]!;
    // The planned reviewer of C's node could not pay either; the review went to the other maker, never to C.
    const [planned, standIn] = plannedOnMoved(runId) === "a" ? [PRIMARY_REF, SECONDARY_REF] : [SECONDARY_REF, PRIMARY_REF];
    expect(await b9Callers(runId, `JUDGE:review:${moved.node_id}`)).toEqual([standIn]);
    expect(await b9Substitutions(runId)).toEqual([
      { callSiteKey: "JUDGE:root:secondary", plannedProviderRef: SECONDARY_REF, usedProviderRef: THIRD_REF, reason: "RUN_ARGUING" },
      { callSiteKey: `JUDGE:review:${moved.node_id}`, plannedProviderRef: planned, usedProviderRef: standIn, reason: "RUN_ARGUING" }
    ]);
    // B's refused seats were left out, noted as refused for money and never as a vendor's fault.
    const notes = await b9PanelNotes(runId);
    expect(notes.filter((note) => note.memberRole === "maker-b").map((note) => note.failureKind)).toContain("SPEND_REFUSED");
    expect(notes.map((note) => note.failureKind)).not.toContain("PROVIDER_ERROR");
    // The first expansion leg fitted nowhere: the arguing stopped there, and the answer was still written.
    expect(await disclosureRowOf(result.kind === "COMPLETED" ? result.answerId : "")).toMatchObject({ bodyStop: "MONEY" });
  });

  it("keeps a clean money stop when the one cheaper reviewer's content is refused (M=3), never NODE_REVIEW_UNAVAILABLE", async () => {
    const first: { review: string | null } = { review: null };
    // The first review of the run is refused for money on whichever maker it was planned on.
    const refuseFirstReview = (key: string): boolean => {
      if (first.review !== null || !key.startsWith("JUDGE:review:")) return false;
      first.review = key;
      return true;
    };
    const asked: { maker: "a" | "b" | "c"; callSiteKey: string }[] = [];
    // A review with no reasons and no edge bearings: refused for its content after its repairs.
    const refusedReview = JSON.stringify({ outcome: "agree" });
    const { runId, result } = await runB9ThreeMakers({
      label: "b9c-review-fallback-content",
      responses: {
        a: [judgementDouble("B9c A root"), refusedReview, reviewDouble("agree", "B9c A spare review"), resil01Composition, evaluatorSatisfied()],
        b: [judgementDouble("B9c B root"), refusedReview, reviewDouble("agree", "B9c B spare review")],
        c: [judgementDouble("B9c C root"), refusedReview, reviewDouble("agree", "B9c C spare review")]
      },
      refuse: { a: refuseFirstReview, b: refuseFirstReview, c: refuseFirstReview },
      onCall: (maker, request) => { asked.push({ maker, callSiteKey: request.callSiteKey }); }
    });

    expect(result.kind).toBe("COMPLETED");
    expect(first.review).not.toBeNull();
    // The planned reviewer was refused for money, and the one other maker that may review the node was asked; its
    // refused content ended nothing but its own try.
    expect(asked.filter((entry) => entry.callSiteKey === first.review).map((entry) => entry.maker)).toHaveLength(2);
    expect(await b9Substitutions(runId)).toEqual([]);
    expect(await disclosureRowOf(result.kind === "COMPLETED" ? result.answerId : "")).toMatchObject({ bodyStop: "MONEY" });
  });

  it("keeps the tested invariant with cheaper models on, and records the calls the wall's window let move", async () => {
    // Every case's error, answer, terminal and stop reason are asserted inside the invariant itself.
    const cases = await runB9WallInvariant(
      { bodyCostFallback: true, providerPrices: B9_PRICES },
      {
        prices: { primary: B9_PRICES.get(PRIMARY_REF)!, secondary: B9_PRICES.get(SECONDARY_REF)! },
        moveWindowReads: 2,
        cheaperModelsOn: true
      }
    );
    const moved: { walled: B9WallCase; rows: Awaited<ReturnType<typeof b9Substitutions>> }[] = [];
    for (const walled of cases) {
      const rows = await b9Substitutions(walled.runId);
      if (rows.length > 0) moved.push({ walled, rows });
    }
    // Some fuse fell on a call planned on the dearer secondary, which the window let the primary make instead...
    expect(moved.length).toBeGreaterThan(0);
    // ...and every move is that one: secondary to primary, for the wall's own reason. The run's own ceiling never spoke.
    for (const { walled, rows } of moved) {
      for (const row of rows) {
        expect({ plannedProviderRef: row.plannedProviderRef, usedProviderRef: row.usedProviderRef, reason: row.reason }, walled.label)
          .toEqual({ plannedProviderRef: SECONDARY_REF, usedProviderRef: PRIMARY_REF, reason: walled.scope === "SITE_DAY" ? "SITE_DAY" : "PERSON" });
      }
    }
  }, 1_200_000);
});

describe("A13 · the ledger names the debate role of every model call", () => {
  it("writes model_role on every MODEL_CALL row, equal to the role its call site names, for all seven roles", async () => {
    const scenario = await executeResil01Scenario({
      label: "a13-model-role",
      primary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary A13 position ${index + 1}`, 0.5)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Primary A13 review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ],
      secondary: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary A13 position ${index + 1}`, 0.5)),
        ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Secondary A13 review ${index + 1}`))
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");

    const rows = await database.pool.query<{ call_site_key: string; model_role: string | null }>(
      `SELECT DISTINCT call_site_key, model_role FROM ledger.ledger_entry
        WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY call_site_key`,
      [scenario.runId]
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows) {
      expect({ key: row.call_site_key, role: row.model_role })
        .toEqual({ key: row.call_site_key, role: debateRoleFromCallSiteKey(row.call_site_key) });
    }
    // Every family the runner opens is in this one run: roots, legs, the
    // cross-exchange, the panel, the review, the writer and the checker.
    expect(new Set(rows.rows.map((row) => row.model_role))).toEqual(new Set(DEBATE_ROLES));
    // Non-debate rows (JUDGEMENT_SCHEDULED, PROPAGATION, SERVE) carry no role.
    const other = await database.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ledger.ledger_entry
        WHERE run_id=$1 AND action_kind <> 'MODEL_CALL' AND model_role IS NOT NULL`,
      [scenario.runId]
    );
    expect(other.rows[0]?.count).toBe("0");
  });
});

/**
 * Model scorecard A15/A16 — a two-debater run with a PINNED role assignment and
 * a third configured route (a judge, reviewer and runner-up that is not
 * debating), driven through the same provider doubles as every scenario above.
 * Gateway makers equal the configured makers, so the review rotation's
 * `raw_artifact.maker` reads and the seats' fairness rules name one identity.
 */
const SEAT_ROUTES = Object.freeze({
  primary: Object.freeze({ providerRef: "provider:test-layer", maker: "test-layer", model: "test-layer/primary-model" }),
  secondary: Object.freeze({
    providerRef: "provider:test-layer:secondary", maker: "secondary-test-maker", model: "test-layer/secondary-model"
  }),
  third: Object.freeze({ providerRef: "provider:test-layer:third", maker: "third-test-maker", model: "test-layer/third-model" })
});
type SeatRoute = keyof typeof SEAT_ROUTES;

/**
 * A15d carry 9: a SECOND route of the primary's maker (the one a deployment may
 * configure, or a picker may seat as a runner-up). It is served by the primary
 * double, so it answers panel calls from the contract like every other member.
 */
const SEAT_TWIN = Object.freeze({
  providerRef: "provider:test-layer:twin", maker: SEAT_ROUTES.primary.maker, model: SEAT_ROUTES.primary.model
});

/**
 * Final review I2: routes that only judge and review — they neither debate nor write a leg, so
 * every node's author differs from them and the panel cap is what decides who judges. Served by
 * the third double, which answers panel calls from the contract and reviews from its queue.
 * `fourthTwin` is a second route of the fourth route's maker: two reviewer seats of one maker.
 */
const SEAT_JUDGE_ONLY = Object.freeze({
  fourth: Object.freeze({ providerRef: "provider:test-layer:fourth", maker: "fourth-test-maker", model: "test-layer/fourth-model" }),
  fifth: Object.freeze({ providerRef: "provider:test-layer:fifth", maker: "fifth-test-maker", model: "test-layer/fifth-model" }),
  fourthTwin: Object.freeze({
    providerRef: "provider:test-layer:fourth-twin", maker: "fourth-test-maker", model: "test-layer/fourth-model"
  })
});
type JudgeOnlyRoute = keyof typeof SEAT_JUDGE_ONLY;

function judgeOnlySeat(seatIndex: number, route: JudgeOnlyRoute): RoleSeat {
  const target = SEAT_JUDGE_ONLY[route];
  return {
    seatIndex,
    main: {
      candidateId: `candidate:${route}`, providerRef: target.providerRef, maker: target.maker,
      modelId: target.model, thinkingLevel: "DEFAULT_ONLY"
    },
    runnerUp: null,
    diversityShare: 0,
    source: "SCORECARD"
  };
}

/**
 * Final review I2: the seats one node's panel calls — `rotatedSeatSelection` from the node's
 * site-pure `seatRotationOffset` — as indexes into the role's seats, in pinned order.
 */
function predictedSeats(runId: string, role: "JUDGE" | "REVIEWER", baseKey: string, eligible: readonly boolean[], cap: number): readonly number[] {
  return rotatedSeatSelection(eligible, cap, seatRotationOffset({ runId, role, callSiteKey: baseKey }))
    .flatMap((chosen, index) => (chosen ? [index] : []));
}

/** A panel row's node key: its call-site key without the member's route and seat marker. */
function panelBaseKey(call: { readonly call_site_key: string; readonly actor_ref: string }): string {
  const at = call.call_site_key.indexOf(`:${call.actor_ref}:seat:`);
  if (at < 0) throw new Error(`not a seat-marked panel key: ${call.call_site_key}`);
  return call.call_site_key.slice(0, at);
}

function seatCandidateOf(route: SeatRoute) {
  return {
    candidateId: `candidate:${route}`,
    providerRef: SEAT_ROUTES[route].providerRef,
    maker: SEAT_ROUTES[route].maker,
    modelId: SEAT_ROUTES[route].model,
    thinkingLevel: "DEFAULT_ONLY"
  };
}

function pinnedSeat(
  seatIndex: number,
  main: SeatRoute,
  runnerUp: SeatRoute | null = null,
  // RoleAssignmentSchema's law: no runner-up, no share (pre-flight fix F2). A
  // share of 0.2 on a seat without a runner-up is refused as
  // RUN_ROLE_ASSIGNMENT_INVALID before any seat is filled. A seat WITH a
  // runner-up may pass 0: the runner-up is then its backup only.
  diversityShare: number = runnerUp === null ? 0 : 0.2
) {
  return {
    seatIndex,
    main: seatCandidateOf(main),
    runnerUp: runnerUp === null ? null : seatCandidateOf(runnerUp),
    diversityShare,
    source: "SCORECARD" as const
  };
}

// A15d: the pinned shape itself, so a FALLBACK seat and the twin's seat can be
// pinned beside the scorecard seats `pinnedSeat` builds.
type PinnedSeat = RoleSeat;

function pinnedAssignment(roles: Readonly<Record<DebateRole, readonly PinnedSeat[]>>) {
  return { scorecardVersion: 7, strength: "BALANCED" as const, roles };
}

async function pinRoleAssignment(runId: string, assignment: ReturnType<typeof pinnedAssignment>): Promise<void> {
  await database.pool.query(
    `INSERT INTO core.run_role_assignment (run_id, assignment, strength, stepped_down, created_at)
     VALUES ($1, $2::jsonb, 'BALANCED', false, now())`,
    [runId, JSON.stringify(assignment)]
  );
}

/** Role rotation (spec 2026-10-11 Part 6): a rotation pin as admission writes it, without its run. */
type RunRoleRotationInputWithoutRun = Omit<RunRoleRotationInput, "runId">;

async function executeSeatScenario(input: {
  readonly label: string;
  /** Absent: no scorecard assignment is pinned (a legacy run, or a rotated one). */
  readonly assignment?: ReturnType<typeof pinnedAssignment>;
  /** Role rotation: the four roles admission picked, pinned beside the run before its work is queued. */
  readonly rotation?: RunRoleRotationInputWithoutRun;
  /** Role rotation: the frozen panel's size (default 2: the primary and the secondary debate). */
  readonly panelSize?: number;
  readonly primary: readonly ProviderDoubleResponse[];
  readonly secondary: readonly ProviderDoubleResponse[];
  readonly third: readonly ProviderDoubleResponse[];
  /** A15d carries: a judge bound above 1, so a site an earlier pass used still has an attempt. */
  readonly judgeMaxAttempts?: number;
  /** A15d carry 9: configure SEAT_TWIN beside the three routes. */
  readonly twin?: boolean;
  /** Final review I2: configure the judge-only routes (SEAT_JUDGE_ONLY) beside the three routes. */
  readonly judgeOnlyRoutes?: boolean;
  /** A15d carries: the ledger an earlier pass of this work item left behind. */
  readonly beforeExecute?: (context: { readonly runId: string; readonly workItemId: string }) => Promise<void>;
  readonly settings?: Partial<WalkingSkeletonSettings>;
  /** A16a fix round 1: how many of each route's first panel calls fail at the transport. */
  readonly panelFailures?: Partial<Record<SeatRoute, number>>;
  /** Paid plans S1a: the run's question language (dev's argument-language rule). */
  readonly language?: Readonly<{ tag: string; name: string }>;
  /** Paid plans S1a: every request a route's gateway is handed, before its seam (dev's `observe`). */
  readonly observe?: (route: string, request: ProviderCallRequest) => void;
  /** Paid plans S1a: a route's money seam, as a hosted runner builds one per call (dev's `moneySeam(…).build`). */
  readonly costEnvelopes?: Readonly<Partial<Record<
    SeatRoute | JudgeOnlyRoute,
    (runId: string, phase: CostEnvelopePhase, sharedWall: SharedWallApplication) => ProviderCostEnvelopeSeam
  >>>;
  /** Part 4, P4-D: a route's STORY money seam, as a hosted runner builds one per story call (`buildStoryCostEnvelopeSeam`). */
  readonly storyCostEnvelopes?: Readonly<Partial<Record<SeatRoute | JudgeOnlyRoute, (runId: string) => ProviderCostEnvelopeSeam>>>;
  /** Part 4, P4-D: the doubles that answer the verdict story (the third double also serves the judge-only routes). */
  readonly storyAnswers?: Readonly<Partial<Record<SeatRoute, Readonly<{ storyteller: string; checker: string }>>>>;
  /** `OLDER_GRADING`: admitted without the new grading's receipt members (a test that cannot run the new grading yet). */
  readonly grading?: OlderGrading;
}) {
  const doubles = {
    primary: await startProviderDouble(input.primary, DEFAULT_PANEL_ASSESSMENT, input.panelFailures?.primary ?? 0, input.storyAnswers?.primary),
    secondary: await startProviderDouble(
      input.secondary, DEFAULT_PANEL_ASSESSMENT, input.panelFailures?.secondary ?? 0, input.storyAnswers?.secondary
    ),
    third: await startProviderDouble(input.third, DEFAULT_PANEL_ASSESSMENT, input.panelFailures?.third ?? 0, input.storyAnswers?.third)
  };
  const observed = (route: string, gateway: ProviderGateway): ProviderGateway => input.observe === undefined
    ? gateway
    : { call: (request) => { input.observe!(route, request); return gateway.call(request); } };
  const seamOf = (route: SeatRoute | JudgeOnlyRoute) => {
    const build = input.costEnvelopes?.[route];
    const story = input.storyCostEnvelopes?.[route];
    return {
      ...(build === undefined ? {} : { buildCostEnvelopeSeam: build }),
      ...(story === undefined ? {} : { buildStoryCostEnvelopeSeam: story })
    };
  };
  const gatewayFor = (route: SeatRoute) => observed(route, createPostgresProviderGateway(runnerPool, {
    endpoint: doubles[route].endpoint, model: SEAT_ROUTES[route].model, maker: SEAT_ROUTES[route].maker, ...seamOf(route)
  }));
  try {
    const question = `${input.label}-${digitsOnlyId()}`;
    const runId = await createRun(question, 100, input.panelSize ?? 2, 1, `asker:${question}`,
      fixtureReceipt(100, input.panelSize ?? 2, 1, input.grading === OLDER_GRADING ? OLDER_GRADING : "NEW"), input.language ?? null);
    if (input.assignment !== undefined) await pinRoleAssignment(runId, input.assignment);
    if (input.rotation !== undefined) await insertRunRoleRotation(database.pool, { runId, ...input.rotation });
    const workItemId = await new WorkItemRepository(database.pool).enqueue({
      runId, batteryRowId: "Q1", nodeSet: [], commandKey: `${input.label}:${runId}`
    });
    await input.beforeExecute?.({ runId, workItemId });
    const runRepository = new RunRepository(database.pool);
    const baseSettings = runnerSettings();
    const runner = new WalkingSkeletonRunner(runnerPool, gatewayFor("primary"), {
      ...baseSettings,
      ...(input.judgeMaxAttempts === undefined ? {} : {
        judgeBound: { ...baseSettings.judgeBound, maxAttempts: input.judgeMaxAttempts }
      }),
      providerRef: SEAT_ROUTES.primary.providerRef,
      maker: SEAT_ROUTES.primary.maker,
      claimMs: 1_204_000,
      runDeathPolicy: { cooldownMs: 600_000, finalRetryAttempts: 1, maxCooldownHoldsPerRun: 2 },
      hiddenNodeScoreThreshold: { value: 0.35, sourceRef: "acceptance:DR-176:V-approved" },
      holdRecorder: {
        countCooldownHolds: (candidateRunId) => runRepository.countCooldownHolds(candidateRunId),
        record: (event) => runRepository.recordRunLifecycleEvent({
          runId: event.runId,
          kind: event.kind,
          value: {
            state: event.state, call_site_key: event.callSiteKey, parent_node_ref: event.parentNodeId,
            hold_ms: event.holdMs, hold_until: event.holdUntil, attempts_spent: event.attemptsSpent,
            transport_outcome: event.transportOutcome, planned_leg_count: event.plannedLegCount
          }
        }),
        wait: async () => undefined
      },
      critique: {
        provider: gatewayFor("secondary"), providerRef: SEAT_ROUTES.secondary.providerRef, maker: SEAT_ROUTES.secondary.maker
      },
      additionalMakers: [{
        provider: gatewayFor("third"), providerRef: SEAT_ROUTES.third.providerRef, maker: SEAT_ROUTES.third.maker
      }, ...(input.twin === true ? [{
        provider: createPostgresProviderGateway(runnerPool, {
          endpoint: doubles.primary.endpoint, model: SEAT_TWIN.model, maker: SEAT_TWIN.maker
        }),
        providerRef: SEAT_TWIN.providerRef,
        maker: SEAT_TWIN.maker
      }] : []), ...(input.judgeOnlyRoutes === true ? (Object.keys(SEAT_JUDGE_ONLY) as JudgeOnlyRoute[]).map((name) => ({
        provider: observed(name, createPostgresProviderGateway(runnerPool, {
          endpoint: doubles.third.endpoint, model: SEAT_JUDGE_ONLY[name].model, maker: SEAT_JUDGE_ONLY[name].maker, ...seamOf(name)
        })),
        providerRef: SEAT_JUDGE_ONLY[name].providerRef,
        maker: SEAT_JUDGE_ONLY[name].maker
      })) : [])],
      scoringOperator: { deploymentRowValue: "accumulate", registerRef: "test-layer:DR-144" },
      ...input.settings
    });
    let result: Awaited<ReturnType<WalkingSkeletonRunner["executeWorkItem"]>> | null = null;
    let error: unknown = null;
    try {
      result = await runner.executeWorkItem(workItemId);
    } catch (candidate) {
      error = candidate;
    }
    const answer = result?.kind === "COMPLETED"
      ? await new ServeRepository(database.pool).readAnswerProjection(result.answerId, `asker:${question}`)
      : null;
    const calls = await database.pool.query<{
      call_site_key: string; outcome: string; actor_ref: string;
      candidate_id: string | null; scorecard_version: number | null; thinking_level: string | null;
    }>(
      `SELECT call_site_key, outcome, actor_ref, candidate_id, scorecard_version, thinking_level
         FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' ORDER BY sequence`,
      [runId]
    );
    // A16c: the hold/halt/refusal stream every earlier scenario pins. A backup
    // switch rides the same `ledger.could_not_do` kind, so its events are read
    // on their own below (`switchEvents`) rather than joining this list.
    const lifecycle = await database.pool.query<{
      state: string; call_site_key: string; attempts_spent: number;
    }>(
      `SELECT value_json->>'state' AS state, value_json->>'call_site_key' AS call_site_key,
              (value_json->>'attempts_spent')::integer AS attempts_spent
         FROM core.run_progress_event
        WHERE run_id=$1 AND kind IN ('node.retrying', 'ledger.could_not_do')
          AND value_json->>'state' NOT IN ('BACKUP_MODEL_ENGAGED', 'ROLE_FELL_BACK_TO_DEBATERS')
        ORDER BY at_seq`,
      [runId]
    );
    const switchEvents = await database.pool.query<{ value_json: Record<string, unknown> }>(
      `SELECT value_json FROM core.run_progress_event
        WHERE run_id=$1 AND kind='ledger.could_not_do'
          AND value_json->>'state' IN ('BACKUP_MODEL_ENGAGED', 'ROLE_FELL_BACK_TO_DEBATERS')
        ORDER BY at_seq`,
      [runId]
    );
    return {
      runId, workItemId, result, error, answer, calls: calls.rows, lifecycle: lifecycle.rows,
      switchEvents: switchEvents.rows.map((row) => row.value_json)
    };
  } finally {
    await doubles.third.stop();
    await doubles.secondary.stop();
    await doubles.primary.stop();
  }
}

describe("A15 · a pinned role assignment seats the run", () => {
  it("routes every role to its seats, marks every key with its seat and keeps 0049's prefix counts", async () => {
    const scenario = await executeSeatScenario({
      label: "a15-seats",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A15 position ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A15 review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A15 position ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A15 leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A15 review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const actorOf = (key: string): readonly string[] =>
      scenario.calls.filter((call) => call.call_site_key === key).map((call) => call.actor_ref);

    // (1) Every key carries its seat; no seat has a runner-up, so every call is a main.
    expect(scenario.calls.length).toBeGreaterThan(0);
    expect(scenario.calls.filter((call) => !call.call_site_key.endsWith(":seat:main"))).toEqual([]);
    // (2) Roots from the POSITION seats, in pinned order.
    expect(actorOf("JUDGE:seat:main")).toEqual([SEAT_ROUTES.primary.providerRef]);
    expect(actorOf("JUDGE:root:secondary:seat:main")).toEqual([SEAT_ROUTES.secondary.providerRef]);
    // (3) Every support/attack leg from the one SUPPORT_ATTACK seat.
    const legs = scenario.calls.filter((call) => /^JUDGE:(?:defender|critic):root\d+:r\d+:p\d+:seat:main$/u.test(call.call_site_key));
    expect(legs).toHaveLength(4);
    expect(new Set(legs.map((call) => call.actor_ref))).toEqual(new Set([SEAT_ROUTES.third.providerRef]));
    // (4) A cross-exchange is written by the member that wrote its root (R5).
    expect(actorOf("JUDGE:cross-root:0->1:seat:main")).toEqual([SEAT_ROUTES.primary.providerRef]);
    expect(actorOf("JUDGE:cross-root:1->0:seat:main")).toEqual([SEAT_ROUTES.secondary.providerRef]);
    // (5) One judge per node — the ceiling's panel basis — and never the author. Final review
    //     I2: where both judge seats may judge a node (the secondary's root and exchange), the
    //     one called is the seat that node's site-pure rotation starts at, not always the first.
    const panel = scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:"));
    expect(panel).toHaveLength(8);
    expect(panel.every((call) => call.call_site_key.endsWith(`:${call.actor_ref}:seat:main`))).toBe(true);
    expect(new Set(panel.map(panelBaseKey)).size).toBe(8);
    const judgeSeats = [SEAT_ROUTES.third.providerRef, SEAT_ROUTES.primary.providerRef];
    const expectedJudge = (baseKey: string): string => {
      // The primary's nodes: only the third may judge them. The third's legs: only the primary.
      if (baseKey === "PANEL:root" || baseKey === "PANEL:JUDGE:cross-root:0->1") return SEAT_ROUTES.third.providerRef;
      if (/^PANEL:JUDGE:(?:defender|critic):/u.test(baseKey)) return SEAT_ROUTES.primary.providerRef;
      return judgeSeats[predictedSeats(scenario.runId, "JUDGE", baseKey, [true, true], 1)[0]!]!;
    };
    expect(panel.map((call) => [panelBaseKey(call), call.actor_ref]))
      .toEqual(panel.map((call) => [panelBaseKey(call), expectedJudge(panelBaseKey(call))]));
    // (6) One review per node, never by the author's maker (the database refuses
    //     that too); the secondary holds no REVIEWER seat and reviews nothing.
    const reviews = scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:review:"));
    expect(reviews).toHaveLength(8);
    expect(reviews.some((call) => call.actor_ref === SEAT_ROUTES.secondary.providerRef)).toBe(false);
    const sameMaker = await database.pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ledger.node_review AS review
         JOIN ledger.raw_artifact AS reviewer ON reviewer.raw_artifact_id = review.review_raw_artifact_ref
         JOIN ledger.raw_artifact AS author ON author.raw_artifact_id = review.author_raw_artifact_ref
        WHERE review.run_id = $1 AND reviewer.maker = author.maker`,
      [scenario.runId]
    );
    expect(sameMaker.rows[0]?.count).toBe("0");
    // (7) The two synthesis roles from their own seats.
    expect(actorOf("COMPOSER:SYNTHESIZER:INITIAL:1:seat:main")).toEqual([SEAT_ROUTES.secondary.providerRef]);
    expect(actorOf("POST_COMPOSE_R9:EVALUATOR:1:seat:main")).toEqual([SEAT_ROUTES.third.providerRef]);
    // (8) Every call names the candidate that answered it.
    for (const call of scenario.calls) {
      const route = (Object.keys(SEAT_ROUTES) as SeatRoute[]).find((key) => SEAT_ROUTES[key].providerRef === call.actor_ref)!;
      expect({ key: call.call_site_key, candidate: call.candidate_id, version: call.scorecard_version, level: call.thinking_level })
        .toEqual({ key: call.call_site_key, candidate: `candidate:${route}`, version: 7, level: "DEFAULT_ONLY" });
    }
    // (9) 0049's prefix counts still see the seat-marked synthesis calls; its
    //     exact `JUDGE` count does not (no predicate reads it — fragment note 3).
    const facts = await readTerminalRecordedFacts(database.pool, scenario.runId);
    expect(facts.ledger.composerCallCount).toBeGreaterThanOrEqual(1);
    expect(facts.ledger.postComposeR9CallCount).toBeGreaterThanOrEqual(1);
    expect(facts.ledger.judgeCallCount).toBe(0);
  });

  it("refuses an assignment that cannot seat a debate, terminally, before any model call", async () => {
    const scenario = await executeSeatScenario({
      label: "a15-unseatable",
      assignment: pinnedAssignment({
        POSITION: [], SUPPORT_ATTACK: [], CROSS_EXCHANGE: [], JUDGE: [], REVIEWER: [],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")], ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      primary: [], secondary: [], third: []
    });
    expect(scenario.error).toMatchObject({ code: "RUN_ROLE_ASSIGNMENT_INVALID" });
    expect(scenario.calls).toEqual([]);
    const work = await database.pool.query<{ state: string; terminal_reason: string | null }>(
      "SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1", [scenario.runId]
    );
    expect(work.rows).toEqual([{ state: "FAILED", terminal_reason: "RUN_ROLE_ASSIGNMENT_INVALID" }]);
  });
});

/**
 * Final review I2 — every judge seat the drawer lists can judge. Two NON-DEBATING judge seats
 * (fourth, fifth): neither debates nor writes a leg, so both may judge every one of the eight
 * nodes and the panel's cap of M - 1 = 1 binds at each. The old rule called the first seat at
 * every node, so the second — listed in the drawer under "Judging the arguments" — never judged.
 * The two reviewer seats share a maker (fourth, fourthTwin): the maker rotation alone would leave
 * the second idle all run, so its start is site-pure as well.
 *
 * The rotation hashes the run's own id, so a run is drawn until its four root and exchange nodes
 * already use both judge seats (seven runs in eight do); a redrawn run is failed before any call.
 */
class RotationRedraw extends Error {}

describe("final review I2 · every judge seat the drawer lists can judge", () => {
  const knownNodes = ["PANEL:root", "PANEL:JUDGE:root:secondary", "PANEL:JUDGE:cross-root:0->1", "PANEL:JUDGE:cross-root:1->0"];
  const judgeRoutes = [SEAT_JUDGE_ONLY.fourth.providerRef, SEAT_JUDGE_ONLY.fifth.providerRef];
  const assignment = () => {
    const position = [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")];
    return pinnedAssignment({
      POSITION: position,
      SUPPORT_ATTACK: [pinnedSeat(0, "third")],
      CROSS_EXCHANGE: position,
      JUDGE: [judgeOnlySeat(0, "fourth"), judgeOnlySeat(1, "fifth")],
      REVIEWER: [judgeOnlySeat(0, "fourth"), judgeOnlySeat(1, "fourthTwin")],
      ANSWER_WRITER: [pinnedSeat(0, "secondary")],
      ANSWER_CHECKER: [pinnedSeat(0, "third")]
    });
  };
  const doubles = (label: string) => ({
    primary: Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary ${label} ${index + 1}`, 0.5)),
    secondary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary ${label} ${index + 1}`, 0.5)),
      resil01Composition
    ],
    third: [
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third ${label} leg ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Judge-only ${label} review ${index + 1}`)),
      evaluatorSatisfied()
    ]
  });
  const drawRunUsingBothJudges = async (
    execute: (beforeExecute: (context: { readonly runId: string; readonly workItemId: string }) => Promise<void>) =>
      ReturnType<typeof executeSeatScenario>,
    seed: (context: { readonly runId: string; readonly workItemId: string }) => Promise<void> = async () => undefined
  ): ReturnType<typeof executeSeatScenario> => {
    for (let draw = 0; draw < 12; draw += 1) {
      try {
        return await execute(async (context) => {
          const seats = new Set(knownNodes.map((key) => predictedSeats(context.runId, "JUDGE", key, [true, true], 1)[0]));
          if (seats.size < 2) {
            await new WorkItemRepository(database.pool).recordTerminalFailure({
              runId: context.runId, workItemId: context.workItemId, reason: "TEST_ROTATION_REDRAW"
            });
            throw new RotationRedraw();
          }
          await seed(context);
        });
      } catch (error) {
        if (!(error instanceof RotationRedraw)) throw error;
      }
    }
    throw new Error("twelve runs in a row put all four root and exchange nodes on one judge seat");
  };

  it("calls each node's site-pure pick among the judge seats, so both seats judge across the run", async () => {
    const scenario = await drawRunUsingBothJudges((beforeExecute) => executeSeatScenario({
      label: "i2-every-judge-seat", judgeOnlyRoutes: true, assignment: assignment(), beforeExecute, ...doubles("I2 rotation")
    }));
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const panel = scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:"));
    // One judge per node (DR-184-v5's per-node count is unchanged) ...
    expect(panel).toHaveLength(8);
    expect(new Set(panel.map(panelBaseKey)).size).toBe(8);
    // ... and it is the seat the node's rotation starts at, never simply the first seat.
    expect(panel.map((call) => [panelBaseKey(call), call.actor_ref])).toEqual(panel.map((call) => [
      panelBaseKey(call), judgeRoutes[predictedSeats(scenario.runId, "JUDGE", panelBaseKey(call), [true, true], 1)[0]!]
    ]));
    // Across the run, every judge seat the drawer lists judged.
    expect(new Set(panel.map((call) => call.actor_ref))).toEqual(new Set(judgeRoutes));
  });

  it("reviews each node with the reviewer seat its site-pure rotation puts first, even where two seats share a maker", async () => {
    const scenario = await drawRunUsingBothJudges((beforeExecute) => executeSeatScenario({
      label: "i2-reviewer-rotation", judgeOnlyRoutes: true, assignment: assignment(), beforeExecute, ...doubles("I2 review")
    }));
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const reviewerRoutes = [SEAT_JUDGE_ONLY.fourth.providerRef, SEAT_JUDGE_ONLY.fourthTwin.providerRef];
    const reviews = scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:review:"));
    expect(reviews).toHaveLength(8);
    // Both seats are of one maker, so the maker rotation never moves off the first seat it is
    // handed: the reviewer is exactly the seat the review site's own offset puts first.
    expect(reviews.map((call) => call.actor_ref)).toEqual(reviews.map((call) => reviewerRoutes[
      rotateSeats([0, 1], seatRotationOffset({
        runId: scenario.runId, role: "REVIEWER", callSiteKey: call.call_site_key.replace(/:seat:main$/u, "")
      }))[0]!
    ]));
  });

  it("calls the same judge seat at every node on a resumed pass as the earlier pass did (restart determinism)", async () => {
    const predicted = (runId: string, key: string): string =>
      judgeRoutes[predictedSeats(runId, "JUDGE", key, [true, true], 1)[0]!]!;
    const scenario = await drawRunUsingBothJudges((beforeExecute) => executeSeatScenario({
      label: "i2-restart", judgeOnlyRoutes: true, judgeMaxAttempts: 2, assignment: assignment(), beforeExecute,
      ...doubles("I2 restart")
    }), async (context) => {
      // The earlier pass judged the four root and exchange nodes, each with its own pick.
      for (const key of knownNodes) {
        const route = predicted(context.runId, key);
        await appendEarlierPassCall(context, `${key}:${route}:seat:main`, "OK", route);
      }
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    for (const key of knownNodes) {
      const rows = scenario.calls.filter((call) => call.call_site_key.startsWith(`${key}:`));
      // The earlier pass's row and this pass's call: ONE seat at the node across both passes,
      // so the node never spends above the per-node count on a seat the earlier pass left idle.
      expect(rows.map((call) => call.actor_ref), key).toEqual([predicted(scenario.runId, key), predicted(scenario.runId, key)]);
    }
  });
});

/**
 * A15d — the controller's binding carries, measured on the real ledger. Each
 * scenario below seeds the ledger an EARLIER pass of the same work item left
 * behind (the way the RESIL-01 T11/T12 rows above do), then runs the resumed
 * pass: a resumed run re-authors every site, and the gateway counts attempts
 * per exact key off the ledger, so what the earlier pass spent is what the
 * resumed pass must respect (DR-184-v5, ruling A14).
 */
async function appendEarlierPassCall(context: {
  readonly runId: string; readonly workItemId: string;
}, callSiteKey: string, outcome: "OK" | "FAILED" | "TIMED_OUT", actorRef: string,
// A16a: a synthesis row names its own contract (runnerSettings' composer or conformance hash).
contractHash = "contract:judge:test-layer"): Promise<void> {
  const now = new Date();
  await new LedgerRepository(database.pool).append({
    runId: context.runId, attemptId: randomUUID(), actionKind: "MODEL_CALL", callSiteKey,
    subjectItemId: context.workItemId, stanceAtAction: "UNASSIGNED", outcome,
    actorRef, inputHash: `input:earlier-pass:${randomUUID()}`,
    contractHash, rawArtifactRef: null,
    startedAt: now, finishedAt: now
  });
}

/** POSITION seat 1 pins the third route as its runner-up (share 0: backup only). */
function runnerUpAssignment(overrides: Partial<Record<DebateRole, readonly PinnedSeat[]>> = {}) {
  const position = [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary", "third", 0)];
  return pinnedAssignment({
    POSITION: position,
    SUPPORT_ATTACK: [pinnedSeat(0, "third")],
    CROSS_EXCHANGE: position,
    JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    ANSWER_WRITER: [pinnedSeat(0, "secondary")],
    ANSWER_CHECKER: [pinnedSeat(0, "third")],
    ...overrides
  });
}

/** The doubles when root 1 is written by the third route (its runner-up). */
const THIRD_WRITES_ROOT_ONE = Object.freeze({
  primary: [
    ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A15d position ${index + 1}`, 0.5)),
    ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A15d review ${index + 1}`))
  ],
  secondary: [resil01Composition],
  third: [
    ...Array.from({ length: 6 }, (_, index) => judgementDouble(`Third A15d node ${index + 1}`, 0.5)),
    ...Array.from({ length: 4 }, (_, index) => reviewDouble("agree", `Third A15d review ${index + 1}`)),
    evaluatorSatisfied()
  ]
});

describe("A15d · controller carries — restart determinism, resume, fairness", () => {
  it("carries 1, 2, 8, 11: a resumed root is written again by the member the ledger says answered it, its cross-exchange follows, and its panel excludes that member", async () => {
    const scenario = await executeSeatScenario({
      label: "a15d-restored-root",
      judgeMaxAttempts: 2,
      assignment: runnerUpAssignment(),
      beforeExecute: async (context) => {
        // The earlier pass: root 1 was answered by its runner-up.
        await appendEarlierPassCall(context, "JUDGE:root:secondary:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef);
      },
      ...THIRD_WRITES_ROOT_ONE
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const actorOf = (key: string): readonly string[] =>
      scenario.calls.filter((call) => call.call_site_key === key).map((call) => call.actor_ref);
    // Root 1 stays with the runner-up (the earlier pass's row, then this pass's).
    expect(actorOf("JUDGE:root:secondary:seat:runnerUp")).toEqual([
      SEAT_ROUTES.third.providerRef, SEAT_ROUTES.third.providerRef
    ]);
    expect(actorOf("JUDGE:root:secondary:seat:main")).toEqual([]);
    // Its cross-exchange is written by that member, under that member's marker.
    expect(actorOf("JUDGE:cross-root:1->0:seat:runnerUp")).toEqual([SEAT_ROUTES.third.providerRef]);
    expect(actorOf("JUDGE:cross-root:1->0:seat:main")).toEqual([]);
    expect(actorOf("JUDGE:cross-root:0->1:seat:main")).toEqual([SEAT_ROUTES.primary.providerRef]);
    // Carry 8: the panel's author is the route that WROTE root 1 — the third
    // route never grades it, and the primary (never its writer) does.
    const rootOnePanel = scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:JUDGE:root:secondary:"));
    expect(rootOnePanel.map((call) => [call.call_site_key, call.actor_ref])).toEqual([[
      `PANEL:JUDGE:root:secondary:${SEAT_ROUTES.primary.providerRef}:seat:main`, SEAT_ROUTES.primary.providerRef
    ]]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("PANEL-DEGRADED-SINGLE-VOICE");
  });

  it("carry 2: a cross-exchange site keeps the ONE key the ledger already holds for it, whoever writes its root now", async () => {
    const scenario = await executeSeatScenario({
      label: "a15d-cross-exchange-key",
      judgeMaxAttempts: 2,
      assignment: runnerUpAssignment(),
      beforeExecute: async (context) => {
        // An earlier pass tried cross-exchange 1->0 under the main's key; a later
        // one answered root 1 with the runner-up.
        await appendEarlierPassCall(context, "JUDGE:cross-root:1->0:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef);
        await appendEarlierPassCall(context, "JUDGE:root:secondary:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef);
      },
      ...THIRD_WRITES_ROOT_ONE
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const crossExchange = scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:cross-root:1->0"));
    // One key for the site across passes; the row still names who answered.
    expect(crossExchange.map((call) => [call.call_site_key, call.actor_ref])).toEqual([
      ["JUDGE:cross-root:1->0:seat:main", SEAT_ROUTES.secondary.providerRef],
      ["JUDGE:cross-root:1->0:seat:main", SEAT_ROUTES.third.providerRef]
    ]);
  });

  it("carry 6: an exhausted root main whose runner-up was never tried is answered by the runner-up on resume, not failed terminally", async () => {
    const scenario = await executeSeatScenario({
      label: "a15d-resume-root-runner-up",
      assignment: runnerUpAssignment(),
      beforeExecute: async (context) => {
        // judge 1 + final retry 1: the main's key is at its site allowance.
        for (let index = 0; index < 2; index += 1) {
          await appendEarlierPassCall(context, "JUDGE:root:secondary:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef);
        }
      },
      ...THIRD_WRITES_ROOT_ONE
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const rootOne = scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:root:secondary:"));
    expect(rootOne.map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      ["JUDGE:root:secondary:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef],
      ["JUDGE:root:secondary:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef],
      ["JUDGE:root:secondary:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef]
    ]);
    const work = await database.pool.query<{ state: string }>(
      "SELECT state FROM core.work_item WHERE work_item_id=$1", [scenario.workItemId]
    );
    expect(work.rows[0]?.state).toBe("DONE");
  });

  it("carries 3 and 4: the resumed runner-up gets no final retry once the other seat key spent one, and the halt names the bare site", async () => {
    const scenario = await executeSeatScenario({
      label: "a15d-final-retry-withheld",
      assignment: runnerUpAssignment(),
      beforeExecute: async (context) => {
        for (let index = 0; index < 2; index += 1) {
          await appendEarlierPassCall(context, "JUDGE:root:secondary:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef);
        }
      },
      primary: THIRD_WRITES_ROOT_ONE.primary,
      secondary: THIRD_WRITES_ROOT_ONE.secondary,
      // The runner-up's first sequence dies; a final retry would have landed.
      third: [{ status: 503 }, ...THIRD_WRITES_ROOT_ONE.third]
    });
    expect(scenario.result).toBeNull();
    expect(scenario.error).toMatchObject({ code: "MAKER_POSITION_UNAVAILABLE" });
    // v5's cooldown site is 2j + f: j + f on the main's key, j on the runner-up's.
    expect(scenario.calls.filter((call) => call.call_site_key === "JUDGE:root:secondary:seat:runnerUp")).toHaveLength(1);
    // A16a (controller ruling): the halt reports the SITE's true attempts, both seat keys off the
    // ledger — the main's 2 from the earlier pass and the runner-up's 1 — not this sequence's 1.
    expect(scenario.lifecycle).toEqual([
      { state: "MAKER_POSITION_HALTED", call_site_key: "JUDGE:root:secondary", attempts_spent: 3 }
    ]);
  });

  it("carries 4, 5 and 6: an exhausted leg main with no runner-up halts as today, recorded under the bare site key", async () => {
    const callSiteKey = "JUDGE:defender:root0:r1:p0";
    const scenario = await executeSeatScenario({
      label: "a15d-leg-halted",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      beforeExecute: async (context) => {
        for (let index = 0; index < 2; index += 1) {
          await appendEarlierPassCall(context, `${callSiteKey}:seat:main`, "FAILED", SEAT_ROUTES.third.providerRef);
        }
      },
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A15d halt ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A15d halt review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A15d halt ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third A15d halt leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A15d halt review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(callSiteKey))).toHaveLength(2);
    expect(scenario.lifecycle).toContainEqual({ state: "EXPANSION_HALTED", call_site_key: callSiteKey, attempts_spent: 2 });
    expect(scenario.lifecycle.every((event) => !event.call_site_key.includes(":seat:"))).toBe(true);
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: callSiteKey
    }));
  });

  it("carry 9: a judge seat's member of the AUTHOR'S MAKER on another route is passed over for its runner-up", async () => {
    const twinSeat: PinnedSeat = {
      seatIndex: 0,
      main: {
        candidateId: "candidate:twin", providerRef: SEAT_TWIN.providerRef, maker: SEAT_TWIN.maker,
        modelId: SEAT_TWIN.model, thinkingLevel: "DEFAULT_ONLY"
      },
      runnerUp: seatCandidateOf("third"),
      diversityShare: 0,
      source: "SCORECARD"
    };
    const scenario = await executeSeatScenario({
      label: "a15d-twin-maker",
      twin: true,
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [twinSeat],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A15d twin ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A15d twin review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A15d twin ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A15d twin leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A15d twin review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const panel = scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:"));
    // Root 0 is the primary's: the twin shares its maker, so the runner-up judges.
    expect(panel.filter((call) => call.call_site_key.startsWith("PANEL:root:")).map((call) => [call.call_site_key, call.actor_ref]))
      .toEqual([[`PANEL:root:${SEAT_ROUTES.third.providerRef}:seat:runnerUp`, SEAT_ROUTES.third.providerRef]]);
    // The primary's two nodes go to the runner-up; the other six to the twin.
    expect(panel.filter((call) => call.actor_ref === SEAT_ROUTES.third.providerRef)).toHaveLength(2);
    expect(panel.filter((call) => call.actor_ref === SEAT_TWIN.providerRef)).toHaveLength(6);
    // No node lost its one non-author voice to the maker check.
    expect(scenario.answer?.condition_marks ?? []).not.toContain("PANEL-DEGRADED-SINGLE-VOICE");
  });

  it("keeps J24 for a FALLBACK synthesis seat: its sealed ref is probed at claim and refused without substitution", async () => {
    const baseSettings = runnerSettings();
    const fallbackChecker: PinnedSeat = {
      seatIndex: 0,
      main: {
        candidateId: null, providerRef: SEAT_ROUTES.primary.providerRef, maker: SEAT_ROUTES.primary.maker,
        modelId: SEAT_ROUTES.primary.model, thinkingLevel: "DEFAULT_ONLY"
      },
      runnerUp: null,
      diversityShare: 0,
      source: "FALLBACK"
    };
    const scenario = await executeSeatScenario({
      label: "a15d-fallback-synthesis-j24",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "primary")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        REVIEWER: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [fallbackChecker]
      }),
      settings: {
        // The sealed checker ref names a configured route OUTSIDE the debate panel.
        synthesisRolePolicy: {
          ...baseSettings.synthesisRolePolicy!,
          evaluatorRoleRef: SEAT_ROUTES.third.providerRef,
          identicalRoleRefs: false
        },
        claimTimeSynthesisRoleProbe: async (providerRef) => providerRef === SEAT_ROUTES.third.providerRef
          ? { state: "ABSENT", modelId: null, failureCode: "CLAIM_PROVIDER_ABSENT" }
          : { state: "HEALTHY", modelId: "model:healthy", failureCode: null }
      },
      primary: [], secondary: [], third: []
    });
    expect(scenario.error).toMatchObject({ code: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM" });
    expect(scenario.calls).toEqual([]);
    const work = await database.pool.query<{ state: string; terminal_reason: string | null }>(
      "SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1", [scenario.runId]
    );
    expect(work.rows).toEqual([{ state: "FAILED", terminal_reason: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:EVALUATOR" }]);
  });
});

/** A15d fix round 1: the SUPPORT_ATTACK seat pins the primary route as the third's runner-up (backup only). */
function legRunnerUpAssignment() {
  return pinnedAssignment({
    POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    SUPPORT_ATTACK: [pinnedSeat(0, "third", "primary", 0)],
    CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    ANSWER_WRITER: [pinnedSeat(0, "secondary")],
    ANSWER_CHECKER: [pinnedSeat(0, "third")]
  });
}

async function seedEarlierPass(
  context: { readonly runId: string; readonly workItemId: string },
  rows: readonly (readonly [key: string, outcome: "OK" | "FAILED" | "TIMED_OUT", count: number, actorRef: string])[]
): Promise<void> {
  for (const [key, outcome, count, actorRef] of rows) {
    for (let index = 0; index < count; index += 1) await appendEarlierPassCall(context, key, outcome, actorRef);
  }
}

describe("A15d fix round 1 · a rescued site stays rescued; both keys spent keeps today's rule", () => {
  // judge 2 + final 1: a key at 3 attempts has spent the site's final retry.
  const judgeMaxAttempts = 2;

  it("hands a spent root main to its runner-up AGAIN on the next resume, after the runner-up already answered", async () => {
    const scenario = await executeSeatScenario({
      label: "a15d-fx1-root-rescued-twice",
      judgeMaxAttempts,
      assignment: runnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        ["JUDGE:root:secondary:seat:main", "FAILED", 3, SEAT_ROUTES.secondary.providerRef],
        ["JUDGE:root:secondary:seat:runnerUp", "OK", 1, SEAT_ROUTES.third.providerRef]
      ]),
      ...THIRD_WRITES_ROOT_ONE
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const rootOne = scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:root:secondary:"));
    expect(rootOne.map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      ...Array.from({ length: 3 }, () => ["JUDGE:root:secondary:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef]),
      ["JUDGE:root:secondary:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef],
      ["JUDGE:root:secondary:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef]
    ]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:cross-root:1->0"))
      .map((call) => [call.call_site_key, call.actor_ref]))
      .toEqual([["JUDGE:cross-root:1->0:seat:runnerUp", SEAT_ROUTES.third.providerRef]]);
  });

  it("hands a spent LEG main to its runner-up again on the next resume, with no halt", async () => {
    const callSiteKey = "JUDGE:defender:root0:r1:p0";
    const scenario = await executeSeatScenario({
      label: "a15d-fx1-leg-rescued-twice",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 3, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "OK", 1, SEAT_ROUTES.primary.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Primary A15d fx1 node ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A15d fx1 review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A15d fx1 node ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third A15d fx1 leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A15d fx1 review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.lifecycle.filter((event) => event.state.endsWith("_HALTED"))).toEqual([]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${callSiteKey}:seat:runnerUp`))
      .map((call) => [call.outcome, call.actor_ref]))
      .toEqual([["OK", SEAT_ROUTES.primary.providerRef], ["OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("UNAUTHORED-BRANCH-HALTED");
  });

  it("fails a root terminally, as today, when BOTH of its seat keys are spent (carry 5: the exemption reads the bare site)", async () => {
    const scenario = await executeSeatScenario({
      label: "a15d-fx1-root-both-spent",
      judgeMaxAttempts,
      assignment: runnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        ["JUDGE:root:secondary:seat:main", "FAILED", 3, SEAT_ROUTES.secondary.providerRef],
        ["JUDGE:root:secondary:seat:runnerUp", "FAILED", 3, SEAT_ROUTES.third.providerRef]
      ]),
      primary: [], secondary: [], third: []
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("TERMINAL_FAILED");
    // Nothing beyond the earlier pass's six rows: the refusal spends nothing.
    expect(scenario.calls).toHaveLength(6);
    const work = await database.pool.query<{ state: string; terminal_reason: string | null }>(
      "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [scenario.workItemId]
    );
    expect(work.rows).toEqual([{ state: "FAILED", terminal_reason: "CALL_BUDGET_EXHAUSTED" }]);
  });

  it("halts a leg, as today and under its bare site key, when BOTH of its seat keys are spent (carry 5)", async () => {
    const callSiteKey = "JUDGE:defender:root0:r1:p0";
    const scenario = await executeSeatScenario({
      label: "a15d-fx1-leg-both-spent",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 3, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "FAILED", 3, SEAT_ROUTES.primary.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A15d fx1 halt ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A15d fx1 halt review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A15d fx1 halt ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third A15d fx1 halt leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A15d fx1 halt review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(callSiteKey))).toHaveLength(6);
    // A16a (controller ruling): the site's true attempts — both seat keys, as the ledger holds them.
    expect(scenario.lifecycle).toContainEqual({ state: "EXPANSION_HALTED", call_site_key: callSiteKey, attempts_spent: 6 });
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: callSiteKey
    }));
  });
});

describe("A15d fix round 1 · the panel's family discount and the claim's probes", () => {
  it("E9: discounts the member by the family of the ROUTE that answered, not of a debater sharing its maker", async () => {
    const baseSettings = runnerSettings();
    const twinSeat: PinnedSeat = {
      seatIndex: 0,
      main: {
        candidateId: "candidate:twin", providerRef: SEAT_TWIN.providerRef, maker: SEAT_TWIN.maker,
        modelId: SEAT_TWIN.model, thinkingLevel: "DEFAULT_ONLY"
      },
      runnerUp: seatCandidateOf("third"),
      diversityShare: 0,
      source: "SCORECARD"
    };
    const scenario = await executeSeatScenario({
      label: "a15d-fx1-family-by-route",
      twin: true,
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [twinSeat],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      settings: {
        // The twin shares the PRIMARY's maker but sits in the SECONDARY's family.
        panelPolicy: {
          ...baseSettings.panelPolicy!,
          providerFamilies: [
            { familyRef: "test-layer:family:primary", providerRefs: [SEAT_ROUTES.primary.providerRef] },
            { familyRef: "test-layer:family:secondary", providerRefs: [SEAT_ROUTES.secondary.providerRef, SEAT_TWIN.providerRef] }
          ]
        }
      },
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A15d family ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A15d family review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A15d family ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A15d family leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A15d family review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const receipts = await database.pool.query<{
      disagreement: { readonly panel: { readonly members: readonly Readonly<Record<string, unknown>>[] } };
    }>(
      `SELECT disagreement FROM ledger.reduced_judgement
        WHERE run_id=$1 AND disagreement->'panel'->>'authorProviderRef' = $2 ORDER BY at_seq`,
      [scenario.runId, SEAT_ROUTES.secondary.providerRef]
    );
    // Root 1 and cross-exchange 1->0: the author, then the twin — the SAME family,
    // so the twin's voice is discounted. Looked up by maker, the twin would have
    // been the primary's family and kept its full weight.
    expect(receipts.rows).toHaveLength(2);
    for (const row of receipts.rows) {
      expect(row.disagreement.panel.members.map((member) => [
        member.memberRole, member.familyRef, member.familyOrdinal, member.effectiveWeight
      ])).toEqual([
        [SEAT_ROUTES.secondary.maker, "test-layer:family:secondary", 1, 1],
        [SEAT_TWIN.maker, "test-layer:family:secondary", 2, 0.5]
      ]);
    }
  });

  it("probes a sealed ref the assignment also names ONCE per claim, and the claim keeps that one verdict", async () => {
    const baseSettings = runnerSettings();
    const fallbackChecker: PinnedSeat = {
      seatIndex: 0,
      main: {
        candidateId: null, providerRef: SEAT_ROUTES.primary.providerRef, maker: SEAT_ROUTES.primary.maker,
        modelId: SEAT_ROUTES.primary.model, thinkingLevel: "DEFAULT_ONLY"
      },
      runnerUp: null,
      diversityShare: 0,
      source: "FALLBACK"
    };
    const probed: string[] = [];
    const scenario = await executeSeatScenario({
      label: "a15d-fx1-one-probe",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "primary")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        // The judge seat names the sealed checker's route, outside the debate panel.
        JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        REVIEWER: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [fallbackChecker]
      }),
      settings: {
        synthesisRolePolicy: {
          ...baseSettings.synthesisRolePolicy!,
          evaluatorRoleRef: SEAT_ROUTES.third.providerRef,
          identicalRoleRefs: false
        },
        // A route that is absent on the first look and healthy on a second: a
        // claim that looked twice would disagree with itself.
        claimTimeSynthesisRoleProbe: async (providerRef) => {
          probed.push(providerRef);
          return probed.filter((ref) => ref === providerRef).length === 1
            ? { state: "ABSENT", modelId: null, failureCode: "CLAIM_PROVIDER_ABSENT" }
            : { state: "HEALTHY", modelId: SEAT_ROUTES.third.model, failureCode: null };
        }
      },
      primary: [], secondary: [], third: []
    });
    expect(probed).toEqual([SEAT_ROUTES.third.providerRef]);
    expect(scenario.error).toMatchObject({ code: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM" });
    expect(scenario.calls).toEqual([]);
    expect(scenario.lifecycle).toContainEqual(expect.objectContaining({
      state: "SYNTHESIS_ROLE_PROVIDER_ABSENT", call_site_key: `EVALUATOR:${SEAT_ROUTES.third.providerRef}`
    }));
  });
});

/**
 * Model scorecard A16a — the seat caller's backup (R4) on the real ledger, and
 * the resume boundary A15d argued for (controller carry 7).
 */
describe("A16a · carry 7 — a partner at EXACTLY judge attempts next to a spent main keeps today's rule", () => {
  // judge 2 + final 1: the main's key at 3 has spent the site's final retry; the
  // partner's at 2 has no first sequence left, so it can never answer the site.
  const judgeMaxAttempts = 2;

  it("fails a root terminally, as today, instead of crashing on CALL_BUDGET_EXHAUSTED", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-root-partner-at-judge",
      judgeMaxAttempts,
      assignment: runnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        ["JUDGE:root:secondary:seat:main", "FAILED", 3, SEAT_ROUTES.secondary.providerRef],
        ["JUDGE:root:secondary:seat:runnerUp", "FAILED", 2, SEAT_ROUTES.third.providerRef]
      ]),
      primary: [], secondary: [], third: []
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("TERMINAL_FAILED");
    // Nothing beyond the earlier pass's five rows: the refusal spends nothing.
    expect(scenario.calls).toHaveLength(5);
    const work = await database.pool.query<{ state: string; terminal_reason: string | null }>(
      "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [scenario.workItemId]
    );
    expect(work.rows).toEqual([{ state: "FAILED", terminal_reason: "CALL_BUDGET_EXHAUSTED" }]);
  });

  it("halts a leg, as today and under its bare site key, and the run goes on", async () => {
    const callSiteKey = "JUDGE:defender:root0:r1:p0";
    const scenario = await executeSeatScenario({
      label: "a16a-leg-partner-at-judge",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      // A16c (controller carry 14d): the main's LAST row is a timeout and the partner's rows are
      // failures recorded after it, so the halt's cited outcome is pinned to the exhausted key's own.
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:main`, "TIMED_OUT", 1, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "FAILED", 2, SEAT_ROUTES.primary.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16a boundary ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a boundary review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a boundary ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third A16a boundary leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a boundary review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(callSiteKey))).toHaveLength(5);
    // The site's true attempts: both seat keys, 3 + 2, as the ledger holds them.
    expect(scenario.lifecycle).toContainEqual({ state: "EXPANSION_HALTED", call_site_key: callSiteKey, attempts_spent: 5 });
    expect(scenario.lifecycle.every((event) => !event.call_site_key.includes(":seat:"))).toBe(true);
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: callSiteKey
    }));
    // A16c (carry 14d): the halt cites the exhausted main's own last outcome — TIMED_OUT — never
    // the partner's later FAILED rows and never a flattened FAILED.
    const halted = await database.pool.query<{ outcome: string }>(
      `SELECT value_json->>'transport_outcome' AS outcome FROM core.run_progress_event
        WHERE run_id=$1 AND value_json->>'state'='EXPANSION_HALTED' AND value_json->>'call_site_key'=$2`,
      [scenario.runId, callSiteKey]
    );
    expect(halted.rows.map((row) => row.outcome)).toEqual(["TIMED_OUT"]);
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: callSiteKey, terminal_transport_outcome: "TIMED_OUT"
    }));
  });
});

describe("A16a · the backup on the real ledger (R4; carries 5 and 6)", () => {
  const legs = (calls: readonly { readonly call_site_key: string }[]): readonly string[] => [...new Set(calls
    .map((call) => call.call_site_key.replace(/:seat:(?:main|runnerUp)$/u, ""))
    .filter((site) => /^JUDGE:(?:defender|critic):root\d+:r\d+:p\d+$/u.test(site)))];

  it("answers a leg from the runner-up in the same call after the main's transport failure, and keeps the main down", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-leg-backup",
      assignment: legRunnerUpAssignment(),
      primary: [
        judgementDouble("Primary A16a root", 0.5),
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary A16a backup leg ${index + 1}`, 0.5)),
        judgementDouble("Primary A16a cross-exchange", 0.5),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a node ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        { status: 503 },
        judgementDouble("Third A16a never", 0.5),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const sites = legs(scenario.calls);
    expect(sites).toHaveLength(4);
    const rowsAt = (site: string) => scenario.calls.filter((call) => call.call_site_key.startsWith(`${site}:seat:`)).map((call) => ({
      key: call.call_site_key, outcome: call.outcome, actor: call.actor_ref,
      candidate: call.candidate_id, version: call.scorecard_version, level: call.thinking_level
    }));
    const [first, ...later] = sites;
    // The main's sequence (judge 1) fails, and the runner-up answers the SAME site under its own key,
    // stamped as its own candidate (carry 6).
    expect(rowsAt(first!)).toEqual([
      {
        key: `${first!}:seat:main`, outcome: "FAILED", actor: SEAT_ROUTES.third.providerRef,
        candidate: "candidate:third", version: 7, level: "DEFAULT_ONLY"
      },
      {
        key: `${first!}:seat:runnerUp`, outcome: "OK", actor: SEAT_ROUTES.primary.providerRef,
        candidate: "candidate:primary", version: 7, level: "DEFAULT_ONLY"
      }
    ]);
    // The main stays down for the rest of the run: every later leg goes straight to the runner-up.
    for (const site of later) {
      expect(rowsAt(site).map((row) => [row.key, row.outcome, row.actor]))
        .toEqual([[`${site}:seat:runnerUp`, "OK", SEAT_ROUTES.primary.providerRef]]);
    }
    // No cooldown and no halt: the backup answered inside the first sequence.
    expect(scenario.lifecycle).toEqual([]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("UNAUTHORED-BRANCH-HALTED");
  });

  it("holds a leg whose main AND runner-up fail under its bare key, retries the main's own key once, and halts at 2j + f", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-leg-both-down",
      assignment: legRunnerUpAssignment(),
      primary: [
        judgementDouble("Primary A16a both-down root", 0.5),
        { status: 503 },
        judgementDouble("Primary A16a both-down cross-exchange", 0.5),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a both-down review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a both-down ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        { status: 503 },
        { status: 503 },
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third A16a both-down leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a both-down review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const [first, ...later] = legs(scenario.calls);
    // judge 1, final 1: the main's key j + f, the runner-up's j — v5's cooldown site, 2j + f = 3.
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${first!}:seat:`))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      [`${first!}:seat:main`, "FAILED", SEAT_ROUTES.third.providerRef],
      [`${first!}:seat:runnerUp`, "FAILED", SEAT_ROUTES.primary.providerRef],
      [`${first!}:seat:main`, "FAILED", SEAT_ROUTES.third.providerRef]
    ]);
    // Holds, the retry and the halt name the BARE site (carry 6; migration 0069), and each reports
    // the site's TRUE attempts at that moment — both seat keys, off the ledger: 2 at the hold, 3 at the halt.
    expect(scenario.lifecycle.filter((event) => event.call_site_key === first)
      .map((event) => [event.state, event.attempts_spent])).toEqual([
      ["COOLDOWN_HOLD", 2], ["COOLDOWN_RETRY", 2], ["EXPANSION_HALTED", 3]
    ]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${first!}:seat:`))).toHaveLength(3);
    expect(scenario.lifecycle.every((event) => !event.call_site_key.includes(":seat:"))).toBe(true);
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: first
    }));
    // Both members are down, so every later leg calls the preferred member again under its own key.
    for (const site of later) {
      expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${site}:seat:`))
        .map((call) => [call.call_site_key, call.outcome])).toEqual([[`${site}:seat:main`, "OK"]]);
    }
  });
});

describe("A16a · R3's 80-20 split on the real ledger (carry 1)", () => {
  it("sends every leg and every panel call to the member its SITE's ordinal names, with the run's own id", async () => {
    const legSeat = pinnedSeat(0, "third", "primary", 0.2);
    const judgeSeat = pinnedSeat(0, "third", "secondary", 0.2);
    const scenario = await executeSeatScenario({
      label: "a16a-live-split",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [legSeat],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [judgeSeat],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      // Either member may author any leg, so each holds a leg answer for every leg.
      primary: [
        ...Array.from({ length: 6 }, (_, index) => judgementDouble(`Primary A16a split ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a split review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a split ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16a split leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a split review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const routeOf = (slot: "MAIN" | "RUNNER_UP", seat: RoleSeat): string =>
      (slot === "MAIN" ? seat.main : seat.runnerUp!).providerRef;
    const via = (seat: RoleSeat, role: DebateRole, callSiteKey: string) =>
      selectSeatCandidate(seat, seatSiteOrdinal({ runId: scenario.runId, role, pinnedSeatIndex: 0, callSiteKey })).via;
    const makerOf = (providerRef: string): string =>
      Object.values(SEAT_ROUTES).find((route) => route.providerRef === providerRef)!.maker;
    // (1) Legs: no fairness rule narrows the SUPPORT_ATTACK seat, so its site's ordinal alone decides.
    const legRows = scenario.calls.filter((call) => /^JUDGE:(?:defender|critic):root\d+:r\d+:p\d+:seat:/u.test(call.call_site_key));
    expect(legRows).toHaveLength(4);
    const writerOf = new Map<string, string>([
      ["PANEL:root", SEAT_ROUTES.primary.providerRef],
      ["PANEL:JUDGE:root:secondary", SEAT_ROUTES.secondary.providerRef],
      ["PANEL:JUDGE:cross-root:0->1", SEAT_ROUTES.primary.providerRef],
      ["PANEL:JUDGE:cross-root:1->0", SEAT_ROUTES.secondary.providerRef]
    ]);
    for (const row of legRows) {
      const site = row.call_site_key.replace(/:seat:(?:main|runnerUp)$/u, "");
      const slot = via(legSeat, "SUPPORT_ATTACK", site);
      expect([row.call_site_key, row.outcome, row.actor_ref])
        .toEqual([`${site}:seat:${slot === "MAIN" ? "main" : "runnerUp"}`, "OK", routeOf(slot, legSeat)]);
      writerOf.set(`PANEL:${site}`, row.actor_ref);
    }
    // (2) Panel: the site's ordinal decides unless it names the author's own maker (FX-HR-H6), then the other.
    const panelRows = scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:"));
    expect(panelRows).toHaveLength(8);
    for (const row of panelRows) {
      const site = row.call_site_key.replace(/:seat:(?:main|runnerUp)$/u, "").replace(`:${row.actor_ref}`, "");
      const author = makerOf(writerOf.get(site)!);
      const named = via(judgeSeat, "JUDGE", site);
      const other = named === "MAIN" ? "RUNNER_UP" : "MAIN";
      const slot = makerOf(routeOf(named, judgeSeat)) === author ? other : named;
      expect([row.call_site_key, row.actor_ref])
        .toEqual([`${site}:${routeOf(slot, judgeSeat)}:seat:${slot === "MAIN" ? "main" : "runnerUp"}`, routeOf(slot, judgeSeat)]);
    }
    // A split is not a switch: nothing failed, so no hold, no halt.
    expect(scenario.lifecycle).toEqual([]);
  });
});

/**
 * A16a pre-review ruling on carry 1 — a resumed pass seats every judge seat
 * site the way the ledger says an earlier pass did. The seat caller's down
 * marks live in memory only, so without the ledger a resumed pass would try the
 * main first again after its runner-up had taken the site over.
 */
describe("A16a · carry 1 on resume — a site an earlier pass switched stays with the member the ledger names", () => {
  const judgeMaxAttempts = 2;
  const callSiteKey = "JUDGE:defender:root0:r1:p0";
  const legDoubles = (label: string) => ({
    primary: [
      ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Primary ${label} ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary ${label} review ${index + 1}`))
    ],
    secondary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary ${label} ${index + 1}`, 0.5)),
      resil01Composition
    ],
    third: [
      ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third ${label} leg ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third ${label} review ${index + 1}`)),
      evaluatorSatisfied()
    ]
  });

  it("plans a LEG the runner-up answered to the runner-up again: no CALL_BUDGET_EXHAUSTED, the run completes", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-resume-leg-answered",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      // The earlier pass: the main spent its first sequence (judge = 2), the runner-up answered.
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "OK", 1, SEAT_ROUTES.primary.providerRef]
      ]),
      ...legDoubles("A16a resume answered")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${callSiteKey}:seat:`))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      ...Array.from({ length: 2 }, () => [`${callSiteKey}:seat:main`, "FAILED", SEAT_ROUTES.third.providerRef]),
      [`${callSiteKey}:seat:runnerUp`, "OK", SEAT_ROUTES.primary.providerRef],
      [`${callSiteKey}:seat:runnerUp`, "OK", SEAT_ROUTES.primary.providerRef]
    ]);
    expect(scenario.lifecycle).toEqual([]);
  });

  it("never tries a spent slot again at a site whose switch finished without an answer", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-resume-leg-switched",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      // The earlier pass switched: the main spent its first sequence, the runner-up was tried once
      // (a usage cap, say) and the pass ended. The runner-up can still answer; the main cannot.
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "FAILED", 1, SEAT_ROUTES.primary.providerRef]
      ]),
      ...legDoubles("A16a resume switched")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${callSiteKey}:seat:`))
      .map((call) => [call.call_site_key, call.outcome])).toEqual([
      [`${callSiteKey}:seat:main`, "FAILED"], [`${callSiteKey}:seat:main`, "FAILED"],
      [`${callSiteKey}:seat:runnerUp`, "FAILED"],
      [`${callSiteKey}:seat:runnerUp`, "OK"]
    ]);
    expect(scenario.lifecycle).toEqual([]);
  });

  it("plans a PANEL site the runner-up answered to the runner-up again: the node keeps its voice", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-resume-panel-answered",
      judgeMaxAttempts,
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third", "secondary", 0)],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      // Root 0's panel on the earlier pass: the main spent its sequence, the runner-up judged.
      beforeExecute: (context) => seedEarlierPass(context, [
        [`PANEL:root:${SEAT_ROUTES.third.providerRef}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef],
        [`PANEL:root:${SEAT_ROUTES.secondary.providerRef}:seat:runnerUp`, "OK", 1, SEAT_ROUTES.secondary.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16a panel ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a panel review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a panel ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16a panel leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a panel review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:root:"))
      .map((call) => [call.call_site_key, call.outcome])).toEqual([
      [`PANEL:root:${SEAT_ROUTES.third.providerRef}:seat:main`, "FAILED"],
      [`PANEL:root:${SEAT_ROUTES.third.providerRef}:seat:main`, "FAILED"],
      [`PANEL:root:${SEAT_ROUTES.secondary.providerRef}:seat:runnerUp`, "OK"],
      [`PANEL:root:${SEAT_ROUTES.secondary.providerRef}:seat:runnerUp`, "OK"]
    ]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("PANEL-DEGRADED-SINGLE-VOICE");
    expect(scenario.answer?.condition_marks ?? []).not.toContain("PANEL-PARTIAL");
  });
});

/**
 * A16a controller rulings on the resume gaps — (1) a synthesis seat that
 * switched is answered again by a slot that can still be called, never failed
 * off its spent main alone; (2) a site whose every usable key is spent reaches
 * today's clean halt or terminal, never a CALL_BUDGET_EXHAUSTED crash.
 */
describe("A16a · resume gap 1 — a synthesis seat keeps a slot that can still answer", () => {
  const SYNTHESIZER_SITE = "COMPOSER:SYNTHESIZER:INITIAL:1";
  const COMPOSER_CONTRACT = "contract:composer:test-layer";
  // The synthesizer's sealed bound at 2, so a slot that answered once can be asked again.
  const synthesisSettings = (): Partial<WalkingSkeletonSettings> => {
    const base = runnerSettings();
    return {
      synthesisRolePolicy: {
        ...base.synthesisRolePolicy!,
        synthesizerBound: { ...base.synthesisRolePolicy!.synthesizerBound, maxAttempts: 2 }
      }
    };
  };
  const writerRunnerUpAssignment = () => pinnedAssignment({
    POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    SUPPORT_ATTACK: [pinnedSeat(0, "third")],
    CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    // The writer's runner-up is the third route (share 0: backup only).
    ANSWER_WRITER: [pinnedSeat(0, "secondary", "third", 0)],
    // The checker's runner-up is the primary (share 0): the third never checks a draft its own route wrote.
    ANSWER_CHECKER: [pinnedSeat(0, "third", "primary", 0)]
  });
  // The main (secondary) holds NO composition: were it asked, the run would fail on its answer.
  const doubles = (label: string) => ({
    primary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary ${label} ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary ${label} review ${index + 1}`)),
      evaluatorSatisfied()
    ],
    secondary: Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary ${label} ${index + 1}`, 0.5)),
    third: [
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third ${label} leg ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third ${label} review ${index + 1}`)),
      resil01Composition,
      evaluatorSatisfied()
    ]
  });
  const composerRows = (calls: readonly { readonly call_site_key: string; readonly outcome: string; readonly actor_ref: string }[]) =>
    calls.filter((call) => call.call_site_key.startsWith(`${SYNTHESIZER_SITE}:seat:`))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref]);
  const seedSynthesis = (rows: readonly (readonly [slot: "main" | "runnerUp", outcome: "OK" | "FAILED", count: number])[]) =>
    async (context: { readonly runId: string; readonly workItemId: string }): Promise<void> => {
      for (const [slot, outcome, count] of rows) {
        for (let index = 0; index < count; index += 1) {
          await appendEarlierPassCall(context, `${SYNTHESIZER_SITE}:seat:${slot}`, outcome,
            slot === "main" ? SEAT_ROUTES.secondary.providerRef : SEAT_ROUTES.third.providerRef, COMPOSER_CONTRACT);
        }
      }
    };
  const MAIN_FAILED = [`${SYNTHESIZER_SITE}:seat:main`, "FAILED", SEAT_ROUTES.secondary.providerRef];
  const BACKUP_OK = [`${SYNTHESIZER_SITE}:seat:runnerUp`, "OK", SEAT_ROUTES.third.providerRef];

  it("asks the backup that answered the synthesis on the earlier pass again, never the spent main, and completes", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-synthesis-backup-answered",
      assignment: writerRunnerUpAssignment(),
      settings: synthesisSettings(),
      beforeExecute: seedSynthesis([["main", "FAILED", 2], ["runnerUp", "OK", 1]]),
      ...doubles("A16a synth answered")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(composerRows(scenario.calls)).toEqual([MAIN_FAILED, MAIN_FAILED, BACKUP_OK, BACKUP_OK]);
  });

  it("hands a spent main's synthesis to its untried backup (carry 6's hand-off)", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-synthesis-backup-untried",
      assignment: writerRunnerUpAssignment(),
      settings: synthesisSettings(),
      beforeExecute: seedSynthesis([["main", "FAILED", 2]]),
      ...doubles("A16a synth untried")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(composerRows(scenario.calls)).toEqual([MAIN_FAILED, MAIN_FAILED, BACKUP_OK]);
  });

  /*
   * BOTH synthesis slots spent by an earlier pass used to fail the work item terminally before any call ("fails the work item
   * terminally, as today and before any call, when BOTH synthesis slots are spent"). The earlier pass may have had its writer's
   * replies refused and handed the round to an AI of another company before it was lost, so the site is now reached as on that
   * pass: the seat's call is refused for its spent allowance (nothing sent), and a writer of neither the seat's company nor the
   * checker's writes the answer, with its own attempts, at the key the seat's planned call used (its main's), so the Owner's AI
   * problems read ties the earlier pass's failures to it.
   */
  it("BOTH synthesis slots spent on an earlier pass: the site is reached, a writer of another company writes it, and the debate answers", async () => {
    const base = doubles("A16a synth both spent");
    const scenario = await executeSeatScenario({
      label: "a16a-synthesis-both-spent",
      assignment: writerRunnerUpAssignment(),
      settings: synthesisSettings(),
      beforeExecute: seedSynthesis([["main", "FAILED", 2], ["runnerUp", "FAILED", 2]]),
      ...base,
      primary: [...base.primary, resil01Composition]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // Neither slot was sent anything again. Neither the writer seat's company (secondary) nor the checker's (third): the primary
    // writes, at the seat's main key, never at the bare site key.
    const RUNNER_UP_FAILED = [`${SYNTHESIZER_SITE}:seat:runnerUp`, "FAILED", SEAT_ROUTES.third.providerRef];
    expect(composerRows(scenario.calls)).toEqual([MAIN_FAILED, MAIN_FAILED, RUNNER_UP_FAILED, RUNNER_UP_FAILED,
      [`${SYNTHESIZER_SITE}:seat:main`, "OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.calls.filter((call) => call.call_site_key === SYNTHESIZER_SITE)).toEqual([]);
    const work = await database.pool.query<{ state: string; terminal_reason: string | null }>(
      "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [scenario.workItemId]
    );
    expect(work.rows).toEqual([{ state: "DONE", terminal_reason: null }]);
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.primary.providerRef, writerServedRef: SEAT_ROUTES.primary.providerRef,
      checkerServedRef: SEAT_ROUTES.third.providerRef, writerFallback: false, fallbackReason: null, serveStop: null
    });
  });

  it("S1a: a resumed pass's hand-off to the slot the ledger prefers is disclosed as planned = served, never as money", async () => {
    const events: string[] = [];
    const scenario = await executeSeatScenario({
      label: "s1a-synthesis-resumed-disclosure",
      assignment: writerRunnerUpAssignment(),
      settings: { ...synthesisSettings(), serveDisclosure: { log: (event: string) => { events.push(event); } } },
      beforeExecute: seedSynthesis([["main", "FAILED", 2], ["runnerUp", "OK", 1]]),
      ...doubles("S1a resumed disclosure")
    });
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.third.providerRef, writerServedRef: SEAT_ROUTES.third.providerRef,
      writerFallback: false, fallbackReason: null
    });
    expect(events).toEqual([]);
  });
});

/**
 * Paid plans S1a — THE ANSWER'S SEATS INSIDE DEV'S MONEY FALLBACK AND DISCLOSURE
 * (silent conflicts 3 and 4). The seat caller chooses who answers (main, runner-up,
 * the backup on a cap now or an outage after retries); dev's money fallback takes
 * only a MONEY refusal to a cheaper claim-eligible maker; and the owner's disclosure
 * row calls only that a fallback. Every row reads serve.serve_disclosure itself: its
 * writer never throws, so the run's outcome alone proves nothing.
 */
describe("S1a · the answer's seats inside dev's money fallback and disclosure", () => {
  const debate = (label: string) => ({
    primary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary ${label} ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary ${label} review ${index + 1}`))
    ],
    secondary: Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary ${label} ${index + 1}`, 0.5)),
    third: [
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third ${label} leg ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third ${label} review ${index + 1}`))
    ]
  });
  // A15's debate; the two answer seats are the row's own.
  const seats = (writer: readonly PinnedSeat[], checker: readonly PinnedSeat[]) => pinnedAssignment({
    POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    SUPPORT_ATTACK: [pinnedSeat(0, "third")],
    CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    ANSWER_WRITER: [...writer],
    ANSWER_CHECKER: [...checker]
  });
  const USAGE_CAP = { status: 429, body: JSON.stringify({ x_cli_relay_error: "CLI_RELAY_USAGE_CAP" }) } as const;
  const logged = () => {
    const events: string[] = [];
    return { events, settings: { serveDisclosure: { log: (event: string) => { events.push(event); } } } };
  };
  const rowsAt = (calls: readonly { call_site_key: string; outcome: string; actor_ref: string }[], prefix: string) =>
    calls.filter((call) => call.call_site_key.startsWith(prefix))
      .map((call): readonly [string, string, string] => [call.call_site_key, call.outcome, call.actor_ref]);

  it("writes the answer with writer and checker seats OUTSIDE the debaters, and calls nothing a fallback", async () => {
    const log = logged();
    const base = debate("S1a outside");
    const scenario = await executeSeatScenario({
      label: "s1a-seats-outside-debaters",
      assignment: seats([pinnedSeat(0, "third")], [judgeOnlySeat(0, "fourth")]),
      judgeOnlyRoutes: true,
      settings: log.settings,
      ...base,
      // The fourth route is served by the third double: the writer's draft and the checker's verdict both queue there.
      third: [...base.third, resil01Composition, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(rowsAt(scenario.calls, "COMPOSER:SYNTHESIZER:")).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1:seat:main", "OK", SEAT_ROUTES.third.providerRef]
    ]);
    expect(rowsAt(scenario.calls, "POST_COMPOSE_R9:EVALUATOR:")).toEqual([
      ["POST_COMPOSE_R9:EVALUATOR:1:seat:main", "OK", SEAT_JUDGE_ONLY.fourth.providerRef]
    ]);
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.third.providerRef, writerServedRef: SEAT_ROUTES.third.providerRef,
      checkerPlannedRef: SEAT_JUDGE_ONLY.fourth.providerRef, checkerServedRef: SEAT_JUDGE_ONLY.fourth.providerRef,
      writerFallback: false, checkerFallback: false, fallbackReason: null, checkerSameAsWriter: false
    });
    expect(log.events).toEqual([]);
  });

  it("a usage cap hands the writer's round to its runner-up: planned = served = the runner-up, never MONEY", async () => {
    const log = logged();
    const base = debate("S1a writer cap");
    const scenario = await executeSeatScenario({
      label: "s1a-writer-usage-cap",
      // Share 0: the runner-up is the backup only, so the main is always asked first. The checker seat's main is the writer's
      // runner-up's own route, so its runner-up (the primary) checks whatever the third writes.
      assignment: seats([pinnedSeat(0, "secondary", "third", 0)], [pinnedSeat(0, "third", "primary", 0)]),
      settings: log.settings,
      ...base,
      primary: [...base.primary, evaluatorSatisfied()],
      // The main's draft is refused by a cap; the entry after it only types the failure.
      secondary: [...base.secondary, USAGE_CAP, resil01Composition],
      third: [...base.third, resil01Composition, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const composer = rowsAt(scenario.calls, "COMPOSER:SYNTHESIZER:INITIAL:1:");
    expect(composer.filter(([, outcome]) => outcome === "OK"))
      .toEqual([["COMPOSER:SYNTHESIZER:INITIAL:1:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef]]);
    expect(composer.some(([key, outcome, actor]) => key.endsWith(":seat:main") && outcome !== "OK" && actor === SEAT_ROUTES.secondary.providerRef)).toBe(true);
    expect(scenario.switchEvents).toContainEqual(expect.objectContaining({
      state: "BACKUP_MODEL_ENGAGED", role: "ANSWER_WRITER", cause: "USAGE_CAP",
      from_provider_ref: SEAT_ROUTES.secondary.providerRef, to_provider_ref: SEAT_ROUTES.third.providerRef
    }));
    expect(scenario.answer?.condition_marks).toContain("BACKUP-MODEL-USED");
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.third.providerRef, writerServedRef: SEAT_ROUTES.third.providerRef,
      checkerPlannedRef: SEAT_ROUTES.primary.providerRef, checkerServedRef: SEAT_ROUTES.primary.providerRef,
      writerFallback: false, checkerFallback: false, fallbackReason: null,
      // Computed from the members that ANSWERED: the runner-up wrote, the checker's runner-up checked.
      checkerSameAsWriter: false
    });
    expect(log.events).toEqual([]);
  });

  it("an outage hands the checker's round to its runner-up: planned = served = the runner-up, and the diversity flag reads who answered", async () => {
    const log = logged();
    const base = debate("S1a checker outage");
    const scenario = await executeSeatScenario({
      label: "s1a-checker-outage",
      assignment: seats([pinnedSeat(0, "secondary")], [pinnedSeat(0, "third", "primary", 0)]),
      settings: log.settings,
      ...base,
      primary: [...base.primary, evaluatorSatisfied()],
      secondary: [...base.secondary, resil01Composition],
      // The checker's main fails at the transport (one attempt: the sealed evaluator bound); the entry after it only types it.
      third: [...base.third, { status: 503 }, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(rowsAt(scenario.calls, "POST_COMPOSE_R9:EVALUATOR:1:").filter(([, outcome]) => outcome === "OK"))
      .toEqual([["POST_COMPOSE_R9:EVALUATOR:1:seat:runnerUp", "OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.answer?.condition_marks).toContain("BACKUP-MODEL-USED");
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.secondary.providerRef, writerServedRef: SEAT_ROUTES.secondary.providerRef,
      checkerPlannedRef: SEAT_ROUTES.primary.providerRef, checkerServedRef: SEAT_ROUTES.primary.providerRef,
      writerFallback: false, checkerFallback: false, fallbackReason: null, checkerSameAsWriter: false
    });
    expect(log.events).toEqual([]);
  });

  /*
   * The writer and the checker of one answer are never one company, by any route. The writer seat's main (the secondary) has its
   * draft refused, so a writer of neither its company nor the planned checker's writes it: the primary. The checker seat's main
   * (the third) cannot be reached, and its runner-up is the primary, which never checks the primary's draft; an AI of a third
   * company checks it instead: the secondary. Each backup answers at the key its planned call used, so the Owner's AI problems
   * read (0234) reads both failed sends as ended by a backup.
   */
  it("no route lets a draft's writer check it: the refused writer's backup is the checker seat's runner-up, so a third company checks", async () => {
    const log = logged();
    const base = debate("S1a never its own checker");
    const refusedDraft = m4Composition("A draft that cites a point nobody made.", ["node:nowhere"]);
    const scenario = await executeSeatScenario({
      label: "s1a-never-its-own-checker",
      assignment: seats([pinnedSeat(0, "secondary")], [pinnedSeat(0, "third", "primary", 0)]),
      settings: log.settings,
      ...base,
      // The backup writer's draft, and no verdict: asked to check, it would fail.
      primary: [...base.primary, resil01Composition],
      // The refused draft (twice, were it asked again), then the verdict it gives as the backup checker.
      secondary: [...base.secondary, refusedDraft, refusedDraft, evaluatorSatisfied()],
      // The checker's main fails at the transport (one attempt: the sealed evaluator bound); the entry after it only types it.
      third: [...base.third, { status: 503 }, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.answer?.serve_state).toBe("COMPOSED");
    expect(rowsAt(scenario.calls, "COMPOSER:SYNTHESIZER:INITIAL:1")).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef],
      ["COMPOSER:SYNTHESIZER:INITIAL:1:seat:main", "OK", SEAT_ROUTES.primary.providerRef]
    ]);
    expect(rowsAt(scenario.calls, "POST_COMPOSE_R9:EVALUATOR:1")).toEqual([
      ["POST_COMPOSE_R9:EVALUATOR:1:seat:main", "FAILED", SEAT_ROUTES.third.providerRef],
      ["POST_COMPOSE_R9:EVALUATOR:1:seat:main", "OK", SEAT_ROUTES.secondary.providerRef]
    ]);
    // The primary wrote the draft and was never asked to check it: another company could, so no lower-diversity mark.
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("POST_COMPOSE_R9:") && call.actor_ref === SEAT_ROUTES.primary.providerRef))
      .toEqual([]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("DEGRADED-DIVERSITY");
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.primary.providerRef, writerServedRef: SEAT_ROUTES.primary.providerRef,
      checkerPlannedRef: SEAT_ROUTES.secondary.providerRef, checkerServedRef: SEAT_ROUTES.secondary.providerRef,
      writerFallback: false, checkerFallback: false, fallbackReason: null, checkerSameAsWriter: false
    });
    expect(log.events).toEqual([STORY_BACKUP_USED, STORY_CHECKER_BACKUP_USED]);
    expect(await answerProblemEndings(scenario.runId)).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1:seat:main", SEAT_ROUTES.secondary.providerRef, "BACKUP"],
      ["POST_COMPOSE_R9:EVALUATOR:1:seat:main", SEAT_ROUTES.third.providerRef, "BACKUP"]
    ]);
  });

  it("a MONEY refusal of the seat's own call moves the SAME request to a claim-eligible debater, and says MONEY", async () => {
    const log = logged();
    const base = debate("S1a money");
    const thirdSeam = moneySeam({ refuseServe: [1] });
    const seen: { route: string; request: ProviderCallRequest }[] = [];
    const scenario = await executeSeatScenario({
      label: "s1a-writer-money",
      assignment: seats([pinnedSeat(0, "third")], [pinnedSeat(0, "third")]),
      settings: log.settings,
      costEnvelopes: { third: thirdSeam.build },
      observe: (route, request) => { if (request.role === "SYNTHESIZER") seen.push({ route, request }); },
      ...base,
      // The fallback order is the claim-eligible debaters, roster order with no prices: the primary first.
      primary: [...base.primary, resil01Composition],
      third: [...base.third, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // The seat member was asked first and refused before sending; the debater then answered the same framed prompt.
    expect(seen.map((entry) => [entry.route, entry.request.callSiteKey, entry.request.providerRef])).toEqual([
      ["third", "COMPOSER:SYNTHESIZER:INITIAL:1:seat:main", SEAT_ROUTES.third.providerRef],
      ["primary", "COMPOSER:SYNTHESIZER:INITIAL:1", SEAT_ROUTES.primary.providerRef]
    ]);
    expect(JSON.stringify(seen[1]!.request.packet)).toBe(JSON.stringify(seen[0]!.request.packet));
    expect(await serveLedger(scenario.runId)).toEqual([
      { call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", actor_ref: SEAT_ROUTES.primary.providerRef, outcome: "OK" },
      { call_site_key: "POST_COMPOSE_R9:EVALUATOR:1:seat:main", actor_ref: SEAT_ROUTES.third.providerRef, outcome: "OK" }
    ]);
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.third.providerRef, writerServedRef: SEAT_ROUTES.primary.providerRef,
      checkerPlannedRef: SEAT_ROUTES.third.providerRef, checkerServedRef: SEAT_ROUTES.third.providerRef,
      writerFallback: true, checkerFallback: false, fallbackReason: "MONEY", checkerSameAsWriter: false
    });
    expect(log.events).toEqual([]);
  });

  it("after a backup switch, the checker's money fallback avoids the member that REALLY wrote the draft", async () => {
    const log = logged();
    const base = debate("S1a prefer-not");
    const scenario = await executeSeatScenario({
      label: "s1a-checker-prefers-not-the-real-writer",
      // The writer's main (secondary) is capped, so its runner-up (primary) writes; the checker's seat (third) is refused for money.
      assignment: seats([pinnedSeat(0, "secondary", "primary", 0)], [pinnedSeat(0, "third")]),
      settings: log.settings,
      costEnvelopes: { third: moneySeam({ refuseServe: [1] }).build },
      ...base,
      primary: [...base.primary, resil01Composition],
      // The capped draft, the entry that only types it, and the verdict the fallback checker gives.
      secondary: [...base.secondary, USAGE_CAP, resil01Composition, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // Roster order with no prices would try the primary first; `preferNot` names the REAL writer (the
    // primary, after the switch), so the secondary checks. Naming the planned writer would pick the primary.
    expect(await disclosureRowOf(answerIdOf(scenario))).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.primary.providerRef, writerServedRef: SEAT_ROUTES.primary.providerRef,
      checkerPlannedRef: SEAT_ROUTES.third.providerRef, checkerServedRef: SEAT_ROUTES.secondary.providerRef,
      writerFallback: false, checkerFallback: true, fallbackReason: "MONEY", checkerSameAsWriter: false
    });
    expect(log.events).toEqual([]);
  });

  it("asks every seat-marked call in the question's language (Romanian), never the default", async () => {
    const seen: ProviderCallRequest[] = [];
    const scenario = await executeSeatScenario({
      label: "s1a-romanian-seats",
      language: { tag: "ro", name: "Romanian" },
      assignment: seats([pinnedSeat(0, "secondary")], [pinnedSeat(0, "third")]),
      observe: (_route, request) => { seen.push(request); },
      ...debate("S1a Romanian"),
      secondary: [...debate("S1a Romanian").secondary, resil01Composition],
      third: [...debate("S1a Romanian").third, evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const families: Readonly<Record<string, (key: string) => boolean>> = {
      judge: (key) => key.startsWith("JUDGE:") && !key.startsWith("JUDGE:review:"),
      review: (key) => key.startsWith("JUDGE:review:"),
      panel: (key) => key.startsWith("PANEL:"),
      writer: (key) => key.startsWith("COMPOSER:SYNTHESIZER:"),
      checker: (key) => key.startsWith("POST_COMPOSE_R9:EVALUATOR:")
    };
    for (const [family, inFamily] of Object.entries(families)) {
      const requests = seen.filter((request) => inFamily(request.callSiteKey));
      // Never vacuous: every family made at least one call in this debate.
      expect(requests.length, family).toBeGreaterThan(0);
      for (const request of requests) {
        const text = request.packet.messages.map((message) => message.content).join("\n");
        expect(text, `${family} ${request.callSiteKey}`).toContain(argumentLanguageDirective("Romanian"));
        expect(text, `${family} ${request.callSiteKey}`).not.toContain(argumentLanguageDirective("the same language as the question"));
      }
    }
  });

  it("exports a Romanian run's moments in Romanian, and replays every one as the recorded prompt", async () => {
    const scenario = await executeSeatScenario({
      label: "s1a-romanian-moments",
      language: { tag: "ro", name: "Romanian" },
      assignment: seats([pinnedSeat(0, "secondary")], [pinnedSeat(0, "third")]),
      ...debate("S1a Romanian moments"),
      secondary: [...debate("S1a Romanian moments").secondary, resil01Composition],
      third: [...debate("S1a Romanian moments").third, evaluatorSatisfied()]
    });
    expect(scenario.result?.kind).toBe("COMPLETED");
    const exported = await exportRunMoments(createPostgresMomentSource(database.pool), {
      runId: scenario.runId, exportedAt: new Date().toISOString(), engineCommit: null
    });
    // The debate is graded the new way: only its comparing judges' calls are passed over (no moment family builds them).
    expect(exported.skipped).toEqual(await callsWithoutAMomentFamily(scenario.runId));
    expect(new Set(exported.moments.map((moment) => moment.role))).toEqual(new Set(DEBATE_ROLES));
    expectEveryMomentLengthed(exported.moments);
    expect(exported.moments.filter((moment) =>
      (moment.builder.inputs as { argumentLanguageName?: unknown }).argumentLanguageName !== "Romanian"
    ).map((moment) => moment.source.callSiteKey)).toEqual([]);
    const wire: string[] = [];
    const refusing = (async (_input: unknown, init?: { readonly body?: unknown }) => {
      wire.push(String(init?.body));
      return new Response(JSON.stringify({ error: "CLI_RELAY_FAILED" }), { status: 502 });
    }) as typeof fetch;
    const momentDirectory = await mkdtemp(join(tmpdir(), "s1a-ro-moments-"));
    try {
      for (const exportedMoment of exported.moments) {
        const momentPath = join(momentDirectory, momentFileNameFor(exportedMoment));
        await writePrivateJsonFile(momentPath, exportedMoment);
        const moment = await readMomentFile(momentPath);
        const offline = await captureMomentPacket(parseMomentBuilder(moment.builder, moment.role));
        wire.length = 0;
        const replayed = await replayMoment({
          moment,
          thinkingLevel: "DEFAULT_ONLY",
          bound: { maxAttempts: 1, tokenCeiling: 512, deadlineMs: 5_000 },
          endpoint: {
            providerRef: "replay:refusing", maker: "refusing-relay", tool: "claude", modelId: "refusing-model",
            baseUrl: "http://127.0.0.1:9/v1", bearerToken: "r".repeat(43), thinkingLevels: [], contextWindowTokens: null
          },
          fetchImplementation: refusing,
          sleepImplementation: async () => undefined
        });
        const onWire = JSON.parse(wire[0] ?? "{}") as { readonly messages?: readonly { readonly role: string; readonly content: string }[] };
        // Fingerprints, never raw prompts: a framed prompt carries a random fence and canary. The prompt is
        // compared as it LEFT the gateway (one request, the relay's 502 is the FAILED), as the A18 row does.
        expect({
          key: moment.source.callSiteKey,
          requests: wire.length,
          onWire: canonicalPromptFingerprint(onWire.messages ?? []),
          offline: canonicalPromptFingerprint(offline.messages),
          sent: replayed.promptFingerprint,
          same: replayed.fingerprintMatchesRecorded,
          outcome: replayed.outcome
        }).toEqual({
          key: exportedMoment.source.callSiteKey,
          requests: 1,
          onWire: exportedMoment.recorded?.promptFingerprint,
          offline: exportedMoment.recorded?.promptFingerprint,
          sent: exportedMoment.recorded?.promptFingerprint,
          same: true,
          outcome: "FAILED"
        });
      }
    } finally {
      await rm(momentDirectory, { recursive: true, force: true });
    }
  });
});

/**
 * Part 4, P4-D (P3-N1; the controller's ruling and C3 of 3 October 2026) — on a
 * debate whose models the scorecard picked, the verdict story is written and
 * checked by that debate's OWN answer writer and answer checker: the seat member
 * that answered the served round (main or runner-up), or the seat's main when no
 * round answered. A FALLBACK answer seat keeps the register's ref, and a legacy
 * run does not change. Before the fix, the story resolved only the register's two
 * refs against the run's claim-eligible debaters, so every assigned run whose
 * debaters did not include them stored FAILED/STORY_ROLE_UNAVAILABLE.
 *
 * The register's synthesis refs (and the story rows built from them) name the
 * judge-only fifth route: configured, so the J24 pre-claim check passes, but
 * neither a debater nor a seat, so it can never answer a story by accident.
 * Only the doubles a row names in `storyAnswers` answer a story request, by its
 * story contract; any other double hands it the head of its debate queue, which
 * is never a story, so a story sent to the wrong route fails loudly.
 */
const SEAT_STORY_PACK = loadStoryPack(resolveStoryPackDir({ env: {}, moduleUrl: import.meta.url }));
const SEAT_STORY_SEALED_REF = SEAT_JUDGE_ONLY.fifth.providerRef;

/** A two-position story in short refs: the seat harness's debate has two roots, P1 and P2. */
const seatHarnessStory = (): string => {
  const paragraph = (text: string) => ({ text, node_refs: ["P1"] });
  return JSON.stringify({
    shape_id: SEAT_STORY_PACK.defaultShape,
    short: {
      headline: "Both positions were argued, and one held up better.",
      summary: "You asked a question with two answers on the table; the debate weighed both.",
      confidence: "Fairly sure, until a sourced objection turns up.",
      paths: [
        { position_ref: "P1", fate: "HELD_UP", line: "The first position held up.", node_refs: ["P1"] },
        { position_ref: "P2", fate: "HELD_UP", line: "The second position held up too.", node_refs: ["P2"] }
      ],
      change: paragraph("A stronger, sourced objection would change the answer.")
    },
    why: { reasons: [paragraph("The first position held up against its strongest objection.")] },
    long: {
      sections: ["What you are deciding", "The verdict", "What would change it"].map((title) => ({
        title, paragraphs: [paragraph(`${title}, in the debate's own terms.`)]
      }))
    },
    reviewer_note: null
  });
};

const SEAT_STORY_CHECKER_SATISFIED = JSON.stringify({
  satisfied: true, objection: null,
  criteria: {
    faithful_to_material: true, agrees_with_label: true, fair_to_losing_paths: true,
    no_overstatement: true, citations_correct: true, reviewer_note_separate: true,
    goal_marked_as_reading: true, speaks_to_the_person: true
  }
});
const SEAT_STORY_ANSWERS = Object.freeze({ storyteller: seatHarnessStory(), checker: SEAT_STORY_CHECKER_SATISFIED });

/** A real story writer over this database whose policy names `sealedRef` for both roles, as the register's rows do. */
function seatStoryWriter(sealedRef: string = SEAT_STORY_SEALED_REF) {
  const records: StoryRecordInput[] = [];
  const stored: string[] = [];
  const repository = new StoryRepository(database.pool);
  const policy: StoryPolicy = Object.freeze({
    storytellerRoleRef: sealedRef,
    storyCheckerRoleRef: sealedRef,
    loopMaxRounds: 1,
    storytellerBound: Object.freeze({ maxAttempts: 1, tokenCeiling: 4_096, deadlineMs: 5_000 }),
    checkerBound: Object.freeze({ maxAttempts: 1, tokenCeiling: 1_024, deadlineMs: 5_000 }),
    materialBudget: Object.freeze({ low: 40_000, medium: 80_000, high: 120_000 }),
    perStoryCeilingMicros: null,
    perStoryOverrunBasisPoints: 0,
    registerVersion: 1
  });
  // The boot resolver knows nobody: only what the runner hands the story can answer it.
  const writer = new StoryWriter({
    pool: runnerPool, pack: SEAT_STORY_PACK, policy, hosted: false, resolveProvider: () => null, log: () => undefined,
    repository: {
      insert: async (record) => {
        records.push(record);
        const outcome = await repository.insert(record);
        stored.push(outcome);
        return outcome;
      }
    }
  });
  return { writer, records, stored };
}

/** The register's synthesis refs on the judge-only fifth route (configured; neither a debater nor a seat). */
function sealedRefsOnFifth(): Partial<WalkingSkeletonSettings> {
  return {
    synthesisRolePolicy: {
      ...runnerSettings().synthesisRolePolicy!,
      synthesizerRoleRef: SEAT_STORY_SEALED_REF,
      evaluatorRoleRef: SEAT_STORY_SEALED_REF
    }
  };
}

/** A story seam that refuses every story call for money before it is sent: the seam's own STORY_COST_ENVELOPE_REACHED. */
const storyMoneyRefused = (): ProviderCostEnvelopeSeam => ({
  assertCallAllowed: () => {
    throw new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "test-layer: the story call does not fit");
  },
  recordCall: () => undefined,
  assertUsageReported: () => undefined
});

describe("P4-D · a scorecard-picked debate's story is written and checked by its own answer models (P3-N1)", () => {
  const debate = (label: string) => ({
    primary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary ${label} ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary ${label} review ${index + 1}`))
    ],
    secondary: Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary ${label} ${index + 1}`, 0.5)),
    third: [
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third ${label} leg ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third ${label} review ${index + 1}`))
    ]
  });
  // A15's debate: the debaters are the primary and the secondary; the row picks the two answer seats.
  const seats = (writer: readonly PinnedSeat[], checker: readonly PinnedSeat[]) => pinnedAssignment({
    POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    SUPPORT_ATTACK: [pinnedSeat(0, "third")],
    CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    ANSWER_WRITER: [...writer],
    ANSWER_CHECKER: [...checker]
  });
  const USAGE_CAP = { status: 429, body: JSON.stringify({ x_cli_relay_error: "CLI_RELAY_USAGE_CAP" }) } as const;
  const storyRows = (calls: readonly {
    call_site_key: string; outcome: string; actor_ref: string; candidate_id: string | null; scorecard_version: number | null;
  }[]) => calls.filter((call) => call.call_site_key.startsWith("STORY:"))
    .map((call) => [call.call_site_key, call.outcome, call.actor_ref, call.candidate_id, call.scorecard_version] as const);

  it("an assigned run whose SCORECARD answer seats are neither the register's refs nor debaters is READY, written and checked on the seats' routes", async () => {
    const story = seatStoryWriter();
    const base = debate("P4-D outside");
    const scenario = await executeSeatScenario({
      label: "p4d-story-seats-outside",
      assignment: seats([pinnedSeat(0, "third")], [judgeOnlySeat(0, "fourth")]),
      judgeOnlyRoutes: true,
      settings: { ...sealedRefsOnFifth(), story: story.writer },
      ...base,
      // The fourth route is served by the third double: the answer's draft and verdict, and the story.
      third: [...base.third, resil01Composition, evaluatorSatisfied()],
      storyAnswers: { third: SEAT_STORY_ANSWERS }
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY", failureCode: null, rounds: 1,
      // The stored story names who wrote it and who checked it.
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.third.providerRef, maker: SEAT_ROUTES.third.maker }),
      checkerLineage: expect.objectContaining({
        provider_ref: SEAT_JUDGE_ONLY.fourth.providerRef, maker: SEAT_JUDGE_ONLY.fourth.maker
      })
    })]);
    expect(story.stored).toEqual(["INSERTED"]);
    // On the seats' own gateways: each story row carries the seat's candidate and the scorecard's version.
    expect(storyRows(scenario.calls)).toEqual([
      ["STORY:STORYTELLER:1", "OK", SEAT_ROUTES.third.providerRef, "candidate:third", 7],
      ["STORY:CHECKER:1", "OK", SEAT_JUDGE_ONLY.fourth.providerRef, "candidate:fourth", 7]
    ]);
  });

  it("a backup switch: the story is written by the member that answered the served round, the runner-up", async () => {
    const story = seatStoryWriter();
    const base = debate("P4-D writer cap");
    const scenario = await executeSeatScenario({
      label: "p4d-story-writer-runner-up",
      // Share 0: the main is always asked first; a usage cap hands the round to the runner-up. The checker seat's main is that
      // runner-up's own route, so the checker seat's runner-up (the primary) checks the round.
      assignment: seats([pinnedSeat(0, "secondary", "third", 0)], [pinnedSeat(0, "third", "primary", 0)]),
      judgeOnlyRoutes: true,
      settings: { ...sealedRefsOnFifth(), story: story.writer },
      ...base,
      primary: [...base.primary, evaluatorSatisfied()],
      // The main's draft is refused by a cap; the entry after it only types the failure (and is never served).
      secondary: [...base.secondary, USAGE_CAP, resil01Composition],
      third: [...base.third, resil01Composition, evaluatorSatisfied()],
      storyAnswers: { third: SEAT_STORY_ANSWERS, primary: SEAT_STORY_ANSWERS }
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.switchEvents).toContainEqual(expect.objectContaining({
      state: "BACKUP_MODEL_ENGAGED", role: "ANSWER_WRITER", to_provider_ref: SEAT_ROUTES.third.providerRef
    }));
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY",
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.third.providerRef }),
      checkerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.primary.providerRef })
    })]);
    // Each runner-up answers as itself: its own candidate, never the main's.
    expect(storyRows(scenario.calls)).toEqual([
      ["STORY:STORYTELLER:1", "OK", SEAT_ROUTES.third.providerRef, "candidate:third", 7],
      ["STORY:CHECKER:1", "OK", SEAT_ROUTES.primary.providerRef, "candidate:primary", 7]
    ]);
  });

  it("a Free-shaped run (the two debaters are the answer seats): story calls go only to those two routes, and its cost fallback stays among them", async () => {
    const story = seatStoryWriter();
    const storyRequests: string[] = [];
    const base = debate("P4-D free-shaped");
    const scenario = await executeSeatScenario({
      label: "p4d-story-free-shaped",
      assignment: seats([pinnedSeat(0, "primary")], [pinnedSeat(0, "secondary")]),
      judgeOnlyRoutes: true,
      settings: { ...sealedRefsOnFifth(), story: story.writer },
      // The planned storyteller (the primary) cannot pay for the story: the cost fallback must move it.
      storyCostEnvelopes: { primary: storyMoneyRefused },
      observe: (route, request) => { if (request.lane === "story") storyRequests.push(`${route}:${request.callSiteKey}`); },
      ...base,
      primary: [...base.primary, resil01Composition],
      secondary: [...base.secondary, evaluatorSatisfied()],
      // Both of the run's models could write the story: only the primary's money seam keeps it from doing so.
      storyAnswers: { primary: SEAT_STORY_ANSWERS, secondary: SEAT_STORY_ANSWERS }
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // Every story request went to one of the run's two models: the planned seat first, then the other debater.
    expect(storyRequests).toEqual(["primary:STORY:STORYTELLER:1", "secondary:STORY:STORYTELLER:1", "secondary:STORY:CHECKER:1"]);
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY",
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.secondary.providerRef }),
      checkerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.secondary.providerRef })
    })]);
    // The refused try was never sent; the fallback writer answers on the debater's own route (no candidate),
    // and the checker on its seat.
    expect(storyRows(scenario.calls)).toEqual([
      ["STORY:STORYTELLER:1", "OK", SEAT_ROUTES.secondary.providerRef, null, null],
      ["STORY:CHECKER:1", "OK", SEAT_ROUTES.secondary.providerRef, "candidate:secondary", 7]
    ]);
  });

  it("a FALLBACK answer seat keeps the register's ref: the story's storyteller is the sealed ref, its checker the SCORECARD seat", async () => {
    const story = seatStoryWriter(SEAT_ROUTES.primary.providerRef);
    const fallbackWriter: PinnedSeat = {
      seatIndex: 0,
      main: {
        candidateId: null, providerRef: SEAT_ROUTES.primary.providerRef, maker: SEAT_ROUTES.primary.maker,
        modelId: SEAT_ROUTES.primary.model, thinkingLevel: "DEFAULT_ONLY"
      },
      runnerUp: null,
      diversityShare: 0,
      source: "FALLBACK"
    };
    const base = debate("P4-D fallback writer");
    const scenario = await executeSeatScenario({
      label: "p4d-story-fallback-writer",
      assignment: seats([fallbackWriter], [judgeOnlySeat(0, "fourth")]),
      judgeOnlyRoutes: true,
      // The register's refs are this harness's own: the primary, a debater, so it is claim-eligible.
      settings: { story: story.writer },
      ...base,
      primary: [...base.primary, resil01Composition],
      third: [...base.third, evaluatorSatisfied()],
      // Either double could answer either story call: the ledger says who was asked.
      storyAnswers: { primary: SEAT_STORY_ANSWERS, third: SEAT_STORY_ANSWERS }
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY",
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.primary.providerRef }),
      checkerLineage: expect.objectContaining({ provider_ref: SEAT_JUDGE_ONLY.fourth.providerRef })
    })]);
    expect(storyRows(scenario.calls)).toEqual([
      ["STORY:STORYTELLER:1", "OK", SEAT_ROUTES.primary.providerRef, null, null],
      ["STORY:CHECKER:1", "OK", SEAT_JUDGE_ONLY.fourth.providerRef, "candidate:fourth", 7]
    ]);
  });

  it("a floor answer with no answered round hands the story each SCORECARD seat's main", async () => {
    const handed: StoryWriteInput[] = [];
    const base = debate("P4-D floor");
    const refuseServe = () => moneySeam({ refuseServe: "ALL" }).build;
    const scenario = await executeSeatScenario({
      label: "p4d-story-floor-main",
      assignment: seats([pinnedSeat(0, "third", "secondary", 0)], [judgeOnlySeat(0, "fourth")]),
      judgeOnlyRoutes: true,
      settings: {
        ...sealedRefsOnFifth(),
        story: { writeAfterSettle: async (input) => { handed.push(input); }, reportSnapshotFailure: () => undefined }
      },
      // No model can pay for the answer: round 1's writer is refused on every route, so the answer is a floor.
      costEnvelopes: { primary: refuseServe(), secondary: refuseServe(), third: refuseServe(), fourth: refuseServe() },
      ...base
    });
    expect(scenario.error).toBeNull();
    expect(scenario.answer?.terminal).toBe("COMPONENTS_ONLY");
    expect(handed).toHaveLength(1);
    expect(handed[0]?.roleMakers?.storyteller?.providerRef).toBe(SEAT_ROUTES.third.providerRef);
    expect(handed[0]?.roleMakers?.checker?.providerRef).toBe(SEAT_JUDGE_ONLY.fourth.providerRef);
  });
});

describe("P4-D · control: a legacy run's story keeps the register's refs", () => {
  it("writes the story on the register's ref, with no role makers and no candidate on its rows", async () => {
    const story = seatStoryWriter(PRIMARY_REF);
    const handed: (StoryWriteInput["roleMakers"])[] = [];
    const primaryDebate = fullDebate("Primary P4-D legacy");
    const secondaryDebate = fullDebate("Secondary P4-D legacy");
    const scenario = await executeResil01Scenario({
      label: "p4d-story-legacy",
      primary: [
        ...primaryDebate.judgements, ...primaryDebate.reviews, resil01Composition, evaluatorSatisfied(),
        // A debate on the new grading tells its story with the v4 contracts: the same story and verdict, in v4's forms.
        storyV4Of(seatHarnessStory()), storyCheckerV4Of(SEAT_STORY_CHECKER_SATISFIED)
      ],
      secondary: [...secondaryDebate.judgements, ...secondaryDebate.reviews],
      settings: {
        story: {
          writeAfterSettle: async (input) => { handed.push(input.roleMakers); await story.writer.writeAfterSettle(input); },
          reportSnapshotFailure: () => undefined
        }
      }
    });
    expect(scenario.error).toBeNull();
    expect(handed).toEqual([undefined]);
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY",
      storytellerLineage: expect.objectContaining({ provider_ref: PRIMARY_REF }),
      checkerLineage: expect.objectContaining({ provider_ref: PRIMARY_REF })
    })]);
    const rows = await database.pool.query<{ call_site_key: string; actor_ref: string; candidate_id: string | null }>(
      `SELECT call_site_key, actor_ref, candidate_id FROM ledger.ledger_entry
        WHERE run_id=$1 AND action_kind='MODEL_CALL' AND call_site_key LIKE 'STORY:%' ORDER BY sequence`,
      [scenario.runId]
    );
    expect(rows.rows).toEqual([
      { call_site_key: "STORY:STORYTELLER:1", actor_ref: PRIMARY_REF, candidate_id: null },
      { call_site_key: "STORY:CHECKER:1", actor_ref: PRIMARY_REF, candidate_id: null }
    ]);
  });
});

/**
 * Role rotation (spec 2026-10-11 Part 6) — a debate admission rotated carries a pin beside its run: the
 * answer's writer and checker and the story's teller and checker. The runner swaps the two sealed answer
 * refs for the pinned ones for that run only, and hands the story the pinned pair; everything else is
 * today's legacy path. The three seat routes all debate here (`panelSize: 3`, the fixture panel's three
 * refs), because admission picks only among the debate's own panel. The sealed refs of `runnerSettings()`
 * name the primary for both answer roles, so a rotated answer on the secondary and the third is the pin's.
 * Every route is handed spare judgements and reviews (the doubles serve by kind), so the legacy book's
 * three-debater run never runs dry; only the routes a row names may write or check the answer.
 */
describe("role rotation (spec 2026-10-11 Part 6): a pinned debate's roles come from its pin", () => {
  const pick = (route: SeatRoute) => ({
    providerRef: SEAT_ROUTES[route].providerRef, modelId: SEAT_ROUTES[route].model, maker: SEAT_ROUTES[route].maker
  });
  const ROTATION: RunRoleRotationInputWithoutRun = Object.freeze({
    rule: "LEAST_SHARE_SEEDED_TIE_V1" as const,
    answerWriter: pick("secondary"), answerChecker: pick("third"), storyteller: pick("third"), storyChecker: pick("primary"),
    eligibleModelIds: Object.freeze([SEAT_ROUTES.primary.model, SEAT_ROUTES.secondary.model, SEAT_ROUTES.third.model])
  });
  /** A three-debater debate's doubles: spares of every kind on every route; the writer drafts, the checker checks. */
  const rotationDoubles = (label: string, writer: SeatRoute, checker: SeatRoute) => {
    const route = (name: SeatRoute) => [
      ...Array.from({ length: 16 }, (_, index) => judgementDouble(`${name} ${label} node ${index + 1}`, 0.5)),
      ...Array.from({ length: 16 }, (_, index) => reviewDouble("agree", `${name} ${label} review ${index + 1}`)),
      ...(name === writer ? [resil01Composition] : []),
      ...(name === checker ? [evaluatorSatisfied()] : [])
    ];
    return { primary: route("primary"), secondary: route("secondary"), third: route("third") };
  };
  /** The seat harness's story with one path per position of a debate with `count` debaters (P1-Pcount). */
  const positionStory = (count: number): string => {
    const story = JSON.parse(seatHarnessStory()) as { short: { paths: unknown[] } };
    story.short.paths = Array.from({ length: count }, (_, offset) => offset + 1).map((index) => ({
      position_ref: `P${String(index)}`, fate: "HELD_UP", line: "This position held up.", node_refs: [`P${String(index)}`]
    }));
    return JSON.stringify(story);
  };
  const threePositionStory = (): string => positionStory(3);
  /** A claim-time probe: each of `refs` is ABSENT, every other member HEALTHY with its pinned model (T9/J24's probe). */
  const absentFor = (...refs: string[]): NonNullable<WalkingSkeletonSettings["claimTimeProbe"]> => async (member) =>
    refs.includes(member.provider_ref)
      ? { state: "ABSENT", modelId: null, failureCode: "CLAIM_PROVIDER_ABSENT" }
      : { state: "HEALTHY", modelId: member.model_id, failureCode: null };
  /** The sealed refs of every scenario below: the primary holds both answer roles (`runnerSettings`). */
  const SEALED_REF = SEAT_ROUTES.primary.providerRef;
  const j24Events = async (runId: string) => (await database.pool.query<{ value_json: Record<string, unknown> }>(
    `SELECT value_json FROM core.run_progress_event
      WHERE run_id=$1 AND kind='ledger.could_not_do' AND value_json->>'state'='SYNTHESIS_ROLE_PROVIDER_ABSENT'`,
    [runId]
  )).rows.map((row) => row.value_json);
  /** Task 11's money rule, recorded: which sealed refs the runner asked about, with the debate's frozen panel. */
  const coverage = (answer: boolean) => {
    const asked: Array<Readonly<{ roleRef: string; panel: readonly string[] }>> = [];
    const answerRoleFallbackCovered: NonNullable<WalkingSkeletonSettings["answerRoleFallbackCovered"]> = (input) => {
      asked.push({ roleRef: input.roleRef, panel: input.panel.map((member) => member.provider_ref) });
      return answer;
    };
    return { asked, answerRoleFallbackCovered };
  };
  const PANEL_REFS = [SEAT_ROUTES.primary.providerRef, SEAT_ROUTES.secondary.providerRef, SEAT_ROUTES.third.providerRef];
  const workItemOf = async (runId: string) => (await database.pool.query<{ state: string; terminal_reason: string | null }>(
    "SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1", [runId]
  )).rows;

  it("the secondary writes the answer and the third checks it, recorded as planned (no false fallback)", async () => {
    const scenario = await executeSeatScenario({
      label: "rotation-answer", rotation: ROTATION, panelSize: 3, ...rotationDoubles("rotation-answer", "secondary", "third")
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(await servedRoundMakers(answerId)).toEqual([{
      round: 1, writer: SEAT_ROUTES.secondary.providerRef, checker: SEAT_ROUTES.third.providerRef,
      candidate_call_site_key: "COMPOSER:SYNTHESIZER:INITIAL:1", evaluator_call_site_key: "POST_COMPOSE_R9:EVALUATOR:1"
    }]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.secondary.providerRef,
      checkerPlannedRef: SEAT_ROUTES.third.providerRef,
      writerServedRef: SEAT_ROUTES.secondary.providerRef,
      checkerServedRef: SEAT_ROUTES.third.providerRef,
      writerFallback: false,
      checkerFallback: false,
      fallbackReason: null,
      checkerSameAsWriter: false
    });
    // The legacy book: bare keys (no seat marker), no candidate, and the sealed primary never wrote or checked.
    expect(scenario.calls.filter((call) => call.call_site_key.includes(":seat:"))).toEqual([]);
    expect(scenario.calls.filter((call) => call.candidate_id !== null)).toEqual([]);
    expect(scenario.calls.filter((call) => /^(?:COMPOSER|POST_COMPOSE_R9):/u.test(call.call_site_key))
      .map((call) => [call.call_site_key, call.actor_ref])).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", SEAT_ROUTES.secondary.providerRef],
      ["POST_COMPOSE_R9:EVALUATOR:1", SEAT_ROUTES.third.providerRef]
    ]);
  });

  // Opener rotation (spec 2026-10-11 Part 2, option B; owner rulings R2, R5): the pin's eligible list is the
  // debate's position order, opener first, in the frozen panel's own model ids (`fixtureDiscoveredPanel`).
  const panelPick = (route: SeatRoute, index: number) => ({ ...pick(route), modelId: `model:${String(index)}` });
  const OPENER_THIRD: RunRoleRotationInputWithoutRun = Object.freeze({
    ...ROTATION,
    answerWriter: panelPick("secondary", 2), answerChecker: panelPick("third", 3),
    storyteller: panelPick("third", 3), storyChecker: panelPick("primary", 1),
    eligibleModelIds: Object.freeze(["model:3", "model:1", "model:2"])
  });
  const rootActors = (scenario: Readonly<{ calls: readonly Readonly<{ call_site_key: string; actor_ref: string }>[] }>) =>
    ["JUDGE", "JUDGE:root:secondary"].map((key) => scenario.calls.find((call) => call.call_site_key === key)?.actor_ref);

  it("opener rotation: the pin's first entry opens root position 0, and the rest follow in turn", async () => {
    const scenario = await executeSeatScenario({
      label: "rotation-opener", rotation: OPENER_THIRD, panelSize: 3, ...rotationDoubles("rotation-opener", "secondary", "third")
    });
    expect(scenario.error).toBeNull();
    expect(rootActors(scenario)).toEqual([SEAT_ROUTES.third.providerRef, SEAT_ROUTES.primary.providerRef]);
  });

  it("opener rotation: an opener absent at claim hands root position 0 to the next member in the turned order", async () => {
    // The pin opens with the secondary, then the third, then the primary; the secondary is absent at claim, so
    // the third opens (panel order would have put the primary first). The four pinned roles avoid the absent
    // secondary, so the claim is not refused for an absent pinned role.
    const scenario = await executeSeatScenario({
      label: "rotation-opener-absent", panelSize: 3, rotation: {
        ...OPENER_THIRD, eligibleModelIds: Object.freeze(["model:2", "model:3", "model:1"]),
        answerWriter: panelPick("third", 3), answerChecker: panelPick("primary", 1),
        storyteller: panelPick("primary", 1), storyChecker: panelPick("third", 3)
      },
      ...rotationDoubles("rotation-opener-absent", "third", "primary"),
      settings: { claimTimeProbe: absentFor(SEAT_ROUTES.secondary.providerRef) }
    });
    expect(scenario.error).toBeNull();
    expect(rootActors(scenario)).toEqual([SEAT_ROUTES.third.providerRef, SEAT_ROUTES.primary.providerRef]);
  });

  it("opener rotation: a pin in panel order (written before the opener rotated) keeps today's order", async () => {
    const scenario = await executeSeatScenario({
      label: "rotation-opener-panel-order", rotation: { ...OPENER_THIRD, eligibleModelIds: Object.freeze(["model:1", "model:2", "model:3"]) },
      panelSize: 3, ...rotationDoubles("rotation-opener-panel-order", "secondary", "third")
    });
    expect(scenario.error).toBeNull();
    expect(rootActors(scenario)).toEqual([SEAT_ROUTES.primary.providerRef, SEAT_ROUTES.secondary.providerRef]);
  });

  it("the story is written by the pinned storyteller and checked by the pinned story checker", async () => {
    // The register's story refs name the secondary, a claim-eligible debater with no story answers: a story
    // sent there instead of to the pin would be handed a debate double and fail loudly.
    const story = seatStoryWriter(SEAT_ROUTES.secondary.providerRef);
    const answers = Object.freeze({ storyteller: threePositionStory(), checker: SEAT_STORY_CHECKER_SATISFIED });
    const scenario = await executeSeatScenario({
      label: "rotation-story", rotation: ROTATION, panelSize: 3, ...rotationDoubles("rotation-story", "secondary", "third"),
      settings: { story: story.writer },
      storyAnswers: { third: answers, primary: answers }
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY", failureCode: null,
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.third.providerRef }),
      checkerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.primary.providerRef })
    })]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("STORY:"))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      ["STORY:STORYTELLER:1", "OK", SEAT_ROUTES.third.providerRef],
      ["STORY:CHECKER:1", "OK", SEAT_ROUTES.primary.providerRef]
    ]);
  });

  /**
   * Task 12 ("always an answer"): a pinned story member not claim-eligible hands its role to another claim-eligible
   * member of the run's stored panel, in panel order — the storyteller to one of another maker than the pinned story
   * checker, the story checker to one of another maker than the storyteller serving; only when there is none, to the
   * register's story ref if that is a panel ref; else today's STORY_ROLE_UNAVAILABLE. The lineage names who served.
   */
  it("a pinned story checker not claim-eligible: the next claim-eligible panel member of another maker checks the story", async () => {
    // The primary, the pinned story checker, is absent at claim; the answer's pinned pair is not touched. The register's
    // story refs name the absent primary too, so a story handed to the register's ref would fail STORY_ROLE_UNAVAILABLE.
    const story = seatStoryWriter(SEAT_ROUTES.primary.providerRef);
    const answers = Object.freeze({ storyteller: seatHarnessStory(), checker: SEAT_STORY_CHECKER_SATISFIED });
    const scenario = await executeSeatScenario({
      label: "rotation-story-checker-stand-in", rotation: ROTATION, panelSize: 3,
      ...rotationDoubles("rotation-story-checker-stand-in", "secondary", "third"),
      settings: { story: story.writer, claimTimeProbe: absentFor(SEAT_ROUTES.primary.providerRef) },
      storyAnswers: { third: answers, secondary: answers }
    });
    expect(scenario.error).toBeNull();
    expect(await servedRoundMakers(answerIdOf(scenario))).toEqual([expect.objectContaining({
      writer: SEAT_ROUTES.secondary.providerRef, checker: SEAT_ROUTES.third.providerRef
    })]);
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY", failureCode: null,
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.third.providerRef }),
      checkerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.secondary.providerRef })
    })]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("STORY:"))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      ["STORY:STORYTELLER:1", "OK", SEAT_ROUTES.third.providerRef],
      ["STORY:CHECKER:1", "OK", SEAT_ROUTES.secondary.providerRef]
    ]);
  });

  it("a pinned storyteller not claim-eligible: the next claim-eligible panel member writes the story, and the pinned checker still checks", async () => {
    // The third, the pinned storyteller, is absent. In panel order the primary comes first and is not of the pinned
    // story checker's (the secondary's) maker: it writes; the secondary still checks. The register's ref is the absent third.
    const rotation = { ...ROTATION, answerWriter: pick("secondary"), answerChecker: pick("primary"), storyteller: pick("third"), storyChecker: pick("secondary") };
    const story = seatStoryWriter(SEAT_ROUTES.third.providerRef);
    const answers = Object.freeze({ storyteller: seatHarnessStory(), checker: SEAT_STORY_CHECKER_SATISFIED });
    const scenario = await executeSeatScenario({
      label: "rotation-storyteller-stand-in", rotation, panelSize: 3,
      ...rotationDoubles("rotation-storyteller-stand-in", "secondary", "primary"),
      settings: { story: story.writer, claimTimeProbe: absentFor(SEAT_ROUTES.third.providerRef) },
      storyAnswers: { primary: answers, secondary: answers }
    });
    expect(scenario.error).toBeNull();
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY", failureCode: null,
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.primary.providerRef }),
      checkerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.secondary.providerRef })
    })]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("STORY:"))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      ["STORY:STORYTELLER:1", "OK", SEAT_ROUTES.primary.providerRef],
      ["STORY:CHECKER:1", "OK", SEAT_ROUTES.secondary.providerRef]
    ]);
  });

  /** A two-member panel (primary, secondary) whose pinned checkers are both the secondary, absent at claim. */
  const TWO_MAKER_ROTATION: RunRoleRotationInputWithoutRun = Object.freeze({
    ...ROTATION,
    answerWriter: pick("primary"), answerChecker: pick("secondary"), storyteller: pick("primary"), storyChecker: pick("secondary"),
    eligibleModelIds: Object.freeze([SEAT_ROUTES.primary.model, SEAT_ROUTES.secondary.model])
  });

  it("no claim-eligible panel member of another maker: the register's story ref checks the story when it is a panel ref", async () => {
    // The secondary is absent: the answer's checker stands in as the sealed primary (a panel ref), and no other maker
    // is left for the story checker, so the register's story ref (the primary, a claim-eligible panel ref) checks.
    const story = seatStoryWriter(SEAT_ROUTES.primary.providerRef);
    const answers = Object.freeze({ storyteller: positionStory(1), checker: SEAT_STORY_CHECKER_SATISFIED });
    const scenario = await executeSeatScenario({
      label: "rotation-story-register-ref", rotation: TWO_MAKER_ROTATION, panelSize: 2,
      ...rotationDoubles("rotation-story-register-ref", "primary", "primary"),
      settings: { story: story.writer, claimTimeProbe: absentFor(SEAT_ROUTES.secondary.providerRef) },
      storyAnswers: { primary: answers }
    });
    expect(scenario.error).toBeNull();
    expect(story.records).toEqual([expect.objectContaining({
      outcome: "READY", failureCode: null,
      storytellerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.primary.providerRef }),
      checkerLineage: expect.objectContaining({ provider_ref: SEAT_ROUTES.primary.providerRef })
    })]);
  });

  it("no claim-eligible panel member of another maker and a register story ref off the panel: today's STORY_ROLE_UNAVAILABLE", async () => {
    // The register's story refs name the twin route: configured, healthy, of the primary's model, but not on the panel.
    const story = seatStoryWriter(SEAT_TWIN.providerRef);
    const answers = Object.freeze({ storyteller: seatHarnessStory(), checker: SEAT_STORY_CHECKER_SATISFIED });
    const scenario = await executeSeatScenario({
      label: "rotation-story-unavailable", rotation: TWO_MAKER_ROTATION, panelSize: 2, twin: true,
      ...rotationDoubles("rotation-story-unavailable", "primary", "primary"),
      settings: { story: story.writer, claimTimeProbe: absentFor(SEAT_ROUTES.secondary.providerRef) },
      storyAnswers: { primary: answers }
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(story.records).toEqual([expect.objectContaining({ outcome: "FAILED", failureCode: "STORY_ROLE_UNAVAILABLE" })]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("STORY:"))).toEqual([]);
  });

  /**
   * "Always an answer": a pinned answer member not claim-eligible hands its role to the SEALED register ref when that is
   * a claim-eligible panel ref the debate's estimate covers, else to another claim-eligible panel member by the answer
   * backups' rules; only with nobody left does the claim refuse (J24). The disclosure keeps the pin as planned and names
   * the reason ROLE_UNAVAILABLE for that role.
   */
  it("a pinned writer absent at claim: the sealed writer serves, disclosed as a fallback for ROLE_UNAVAILABLE", async () => {
    const covered = coverage(true);
    const scenario = await executeSeatScenario({
      label: "rotation-writer-stand-in", rotation: ROTATION, panelSize: 3,
      ...rotationDoubles("rotation-writer-stand-in", "primary", "third"),
      settings: { claimTimeProbe: absentFor(SEAT_ROUTES.secondary.providerRef), answerRoleFallbackCovered: covered.answerRoleFallbackCovered }
    });
    expect(scenario.error).toBeNull();
    expect(covered.asked).toEqual([{ roleRef: SEALED_REF, panel: PANEL_REFS }]);
    const answerId = answerIdOf(scenario);
    expect(await servedRoundMakers(answerId)).toEqual([expect.objectContaining({
      writer: SEALED_REF, checker: SEAT_ROUTES.third.providerRef
    })]);
    const row = await disclosureRowOf(answerId);
    expect(row).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.secondary.providerRef, writerServedRef: SEALED_REF,
      checkerPlannedRef: SEAT_ROUTES.third.providerRef, checkerServedRef: SEAT_ROUTES.third.providerRef,
      writerFallback: true, checkerFallback: false,
      writerFallbackReason: "ROLE_UNAVAILABLE", fallbackReason: null, checkerSameAsWriter: false
    });
    expect(row).not.toHaveProperty("checkerFallbackReason");
    expect(await j24Events(scenario.runId)).toEqual([]);
  });

  it("a pinned checker absent at claim: the sealed checker serves, disclosed as a fallback for ROLE_UNAVAILABLE", async () => {
    const probed: string[] = [];
    const scenario = await executeSeatScenario({
      label: "rotation-checker-stand-in", rotation: ROTATION, panelSize: 3,
      ...rotationDoubles("rotation-checker-stand-in", "secondary", "primary"),
      settings: {
        claimTimeProbe: absentFor(SEAT_ROUTES.third.providerRef),
        // Task 12: the stand-in is a panel ref, already health-checked with the panel: no off-panel probe.
        claimTimeSynthesisRoleProbe: async (providerRef) => {
          probed.push(providerRef);
          return { state: "HEALTHY", modelId: SEAT_ROUTES.primary.model, failureCode: null };
        }
      }
    });
    expect(scenario.error).toBeNull();
    expect(probed).toEqual([]);
    const answerId = answerIdOf(scenario);
    expect(await servedRoundMakers(answerId)).toEqual([expect.objectContaining({
      writer: SEAT_ROUTES.secondary.providerRef, checker: SEALED_REF
    })]);
    const row = await disclosureRowOf(answerId);
    expect(row).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.secondary.providerRef, writerServedRef: SEAT_ROUTES.secondary.providerRef,
      checkerPlannedRef: SEAT_ROUTES.third.providerRef, checkerServedRef: SEALED_REF,
      writerFallback: false, checkerFallback: true,
      checkerFallbackReason: "ROLE_UNAVAILABLE", fallbackReason: null
    });
    expect(row).not.toHaveProperty("writerFallbackReason");
  });

  it("a sealed checker off the panel never stands in, even with its model on the panel: no off-panel probe; a panel member of another company checks", async () => {
    // The sealed checker is the twin route, whose MODEL is the primary's (on the frozen panel) but whose REF is not on the
    // panel. A stand-in must be a panel ref, so the estimate never meets a health check it did not count. The debate is not
    // refused for it: the pinned checker's role goes to the first claim-eligible panel member of neither the absent
    // checker's company nor the writer's, the primary, and that is disclosed as a fallback for ROLE_UNAVAILABLE.
    const probed: string[] = [];
    const covered = coverage(true);
    const scenario = await executeSeatScenario({
      label: "rotation-off-panel-stand-in", rotation: ROTATION, panelSize: 3, twin: true,
      ...rotationDoubles("rotation-off-panel-stand-in", "secondary", "primary"),
      settings: {
        claimTimeProbe: absentFor(SEAT_ROUTES.third.providerRef),
        answerRoleFallbackCovered: covered.answerRoleFallbackCovered,
        synthesisRolePolicy: { ...runnerSettings().synthesisRolePolicy, evaluatorRoleRef: SEAT_TWIN.providerRef, identicalRoleRefs: false },
        claimTimeSynthesisRoleProbe: async (providerRef) => {
          probed.push(providerRef);
          return { state: "HEALTHY", modelId: SEAT_TWIN.model, failureCode: null };
        }
      }
    });
    expect(scenario.error).toBeNull();
    expect(probed).toEqual([]);
    expect(covered.asked).toEqual([{ roleRef: SEAT_ROUTES.primary.providerRef, panel: PANEL_REFS }]);
    const answerId = answerIdOf(scenario);
    expect(await servedRoundMakers(answerId)).toEqual([expect.objectContaining({
      writer: SEAT_ROUTES.secondary.providerRef, checker: SEAT_ROUTES.primary.providerRef
    })]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      checkerPlannedRef: SEAT_ROUTES.third.providerRef, checkerServedRef: SEAT_ROUTES.primary.providerRef,
      checkerFallback: true, checkerFallbackReason: "ROLE_UNAVAILABLE", fallbackReason: null, checkerSameAsWriter: false
    });
    expect(await workItemOf(scenario.runId)).toEqual([{ state: "DONE", terminal_reason: null }]);
    expect(await j24Events(scenario.runId)).toEqual([]);
  });

  it("a pinned writer absent and the sealed writer absent too: the one member left writes and checks, told on the owner's row", async () => {
    // Before, this debate was refused at pickup. Only the third passed its check: it is the pinned checker, so it takes the
    // writer's role as the last resort (no company is left that is neither the failed writer's nor the checker's), and its
    // check of its own draft is marked on the owner's row (one ref for both roles).
    const scenario = await executeSeatScenario({
      label: "rotation-both-absent", rotation: ROTATION, panelSize: 3, ...rotationDoubles("rotation-both-absent", "third", "third"),
      settings: { claimTimeProbe: absentFor(SEAT_ROUTES.secondary.providerRef, SEALED_REF) }
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    expect(await servedRoundMakers(answerId)).toEqual([expect.objectContaining({
      writer: SEAT_ROUTES.third.providerRef, checker: SEAT_ROUTES.third.providerRef
    })]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerPlannedRef: SEAT_ROUTES.secondary.providerRef, writerServedRef: SEAT_ROUTES.third.providerRef,
      writerFallback: true, writerFallbackReason: "ROLE_UNAVAILABLE", checkerSameAsWriter: true
    });
    expect(await workItemOf(scenario.runId)).toEqual([{ state: "DONE", terminal_reason: null }]);
    expect(await j24Events(scenario.runId)).toEqual([]);
  });

  it("a pinned writer absent at claim and no member the estimate covers to stand in: J24, terminally, with today's event", async () => {
    const covered = coverage(false);
    const scenario = await executeSeatScenario({
      label: "rotation-absent", rotation: ROTATION, panelSize: 3, ...rotationDoubles("rotation-absent", "secondary", "third"),
      settings: { claimTimeProbe: absentFor(SEAT_ROUTES.secondary.providerRef), answerRoleFallbackCovered: covered.answerRoleFallbackCovered }
    });
    // Every claim-eligible panel member is asked about once, the sealed ref first; none is covered.
    expect(covered.asked).toEqual([{ roleRef: SEALED_REF, panel: PANEL_REFS }, { roleRef: SEAT_ROUTES.third.providerRef, panel: PANEL_REFS }]);
    expect(scenario.error).toMatchObject({ code: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM" });
    expect(scenario.calls).toEqual([]);
    expect(await workItemOf(scenario.runId))
      .toEqual([{ state: "FAILED", terminal_reason: "SYNTHESIS_ROLE_PROVIDER_ABSENT_AT_CLAIM:SYNTHESIZER" }]);
    const events = await database.pool.query<{ value_json: Record<string, unknown> }>(
      `SELECT value_json FROM core.run_progress_event
        WHERE run_id=$1 AND kind='ledger.could_not_do' AND value_json->>'state'='SYNTHESIS_ROLE_PROVIDER_ABSENT'`,
      [scenario.runId]
    );
    expect(events.rows.map((row) => row.value_json)).toEqual([{
      state: "SYNTHESIS_ROLE_PROVIDER_ABSENT",
      call_site_key: `SYNTHESIZER:${SEAT_ROUTES.secondary.providerRef}`,
      role_ref: SEAT_ROUTES.secondary.providerRef,
      role: "SYNTHESIZER",
      absent_failure_code: "CLAIM_PROVIDER_ABSENT"
    }]);
  });

  it("a run with both a scorecard assignment and a rotation pin is refused (RUN_ROLE_ROTATION_INVALID), terminally, before any call", async () => {
    const scenario = await executeSeatScenario({
      label: "rotation-both", assignment: runnerUpAssignment(), rotation: ROTATION, panelSize: 3,
      ...rotationDoubles("rotation-both", "secondary", "third")
    });
    expect(scenario.error).toMatchObject({ code: "RUN_ROLE_ROTATION_INVALID" });
    expect(scenario.calls).toEqual([]);
    expect(await workItemOf(scenario.runId)).toEqual([{ state: "FAILED", terminal_reason: "RUN_ROLE_ROTATION_INVALID" }]);
  });

  it("a pin naming a route outside the debate's panel is refused (RUN_ROLE_ROTATION_INVALID), terminally", async () => {
    // The twin route (the primary's maker) is not in the frozen panel: admission could never have picked it.
    const twin = { providerRef: SEAT_TWIN.providerRef, modelId: SEAT_TWIN.model, maker: SEAT_TWIN.maker };
    const scenario = await executeSeatScenario({
      label: "rotation-off-panel", rotation: { ...ROTATION, answerChecker: twin }, panelSize: 3, twin: true,
      ...rotationDoubles("rotation-off-panel", "secondary", "primary")
    });
    expect(scenario.error).toMatchObject({ code: "RUN_ROLE_ROTATION_INVALID" });
    expect(scenario.calls).toEqual([]);
    expect(await workItemOf(scenario.runId)).toEqual([{ state: "FAILED", terminal_reason: "RUN_ROLE_ROTATION_INVALID" }]);
  });

  it("an unreadable pin is refused (RUN_ROLE_ROTATION_INVALID), terminally, before any call", async () => {
    // A maker of only a tab passes 0114's btrim CHECK and fails the reader's stricter trim: the row exists, unreadable.
    const scenario = await executeSeatScenario({
      label: "rotation-unreadable", panelSize: 3, ...rotationDoubles("rotation-unreadable", "primary", "primary"),
      beforeExecute: async ({ runId }) => {
        const picks = [ROTATION.answerWriter, ROTATION.answerChecker, ROTATION.storyteller, { ...ROTATION.storyChecker, maker: "\t" }]
          .flatMap((role) => [role.providerRef, role.modelId, role.maker]);
        await database.pool.query(
          `INSERT INTO core.run_role_rotation (run_id, rule,
             writer_provider_ref, writer_model_id, writer_maker, checker_provider_ref, checker_model_id, checker_maker,
             storyteller_provider_ref, storyteller_model_id, storyteller_maker,
             story_checker_provider_ref, story_checker_model_id, story_checker_maker, eligible_model_ids)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::text[])`,
          [runId, ROTATION.rule, ...picks, [...ROTATION.eligibleModelIds]]
        );
      }
    });
    expect(scenario.error).toMatchObject({ code: "RUN_ROLE_ROTATION_INVALID" });
    expect(scenario.calls).toEqual([]);
    expect(await workItemOf(scenario.runId)).toEqual([{ state: "FAILED", terminal_reason: "RUN_ROLE_ROTATION_INVALID" }]);
  });

  it("a run without a pin is today's run (the sealed refs serve)", async () => {
    const scenario = await executeSeatScenario({
      label: "rotation-none", panelSize: 3, ...rotationDoubles("rotation-none", "primary", "primary")
    });
    expect(scenario.error).toBeNull();
    const answerId = answerIdOf(scenario);
    const sealed = runnerSettings().synthesisRolePolicy;
    expect(await servedRoundMakers(answerId)).toEqual([expect.objectContaining({
      writer: sealed.synthesizerRoleRef, checker: sealed.evaluatorRoleRef
    })]);
    expect(await disclosureRowOf(answerId)).toMatchObject({
      writerPlannedRef: sealed.synthesizerRoleRef, checkerPlannedRef: sealed.evaluatorRoleRef,
      writerFallback: false, checkerFallback: false
    });
  });
});

/**
 * Paid plans S4c (final review P3-M3) — B9's wall on an ASSIGNED run, for `runB9WallInvariant`'s seat harness.
 * A15's debate with every JUDGE and REVIEWER seat on the judge-only fourth route, so no panel or review rotation
 * (which is drawn from the run's id) can change who is read between the probe and a case, and with a runner-up on
 * the answer writer's seat. Each walled route builds its seam from `wall`, and every request it is handed is
 * observed first, so the wall files each read under the seat-marked call site that made it. Spares on every queue:
 * a moved call is answered by the maker it moved to.
 */
async function b9SeatScenario(
  label: string,
  wall: ReturnType<typeof b9WallGuard>,
  settings: Partial<WalkingSkeletonSettings>
) {
  const walled: readonly B9Maker[] = ["primary", "secondary", "third", "fourth"];
  return executeSeatScenario({
    label,
    assignment: pinnedAssignment({
      POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
      SUPPORT_ATTACK: [pinnedSeat(0, "third")],
      CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
      JUDGE: [judgeOnlySeat(0, "fourth")],
      REVIEWER: [judgeOnlySeat(0, "fourth")],
      // Share 0: the runner-up is the writer's backup only, so who is read never depends on the run's id.
      ANSWER_WRITER: [pinnedSeat(0, "secondary", "third", 0)],
      ANSWER_CHECKER: [pinnedSeat(0, "third")]
    }),
    judgeOnlyRoutes: true,
    primary: b9Judgements(`${label} primary`, 4),
    secondary: [...b9Judgements(`${label} secondary`, 4), resil01Composition],
    // The third double also serves the fourth route: its reviews queue here.
    third: [...b9Judgements(`${label} third`, 5), ...b9Reviews(`${label} fourth`, 9), resil01Composition, evaluatorSatisfied()],
    costEnvelopes: {
      primary: wall.buildFor("primary"),
      secondary: wall.buildFor("secondary"),
      third: wall.buildFor("third"),
      fourth: wall.buildFor("fourth")
    },
    observe: (route, request) => {
      const maker = walled.find((name) => name === route);
      if (maker !== undefined) wall.observe(maker, request);
    },
    settings
  });
}

describe("S4c · an assigned run's arguing moves for money, and no debate ends FAILED for it (final review P3-M3)", () => {
  it("keeps the tested invariant on an assigned run, and every move it lets through goes by the seat book", async () => {
    // Every case's error, answer, terminal and stop reason are asserted inside the invariant itself.
    const cases = await runB9WallInvariant(
      { bodyCostFallback: true, providerPrices: B9_PRICES },
      {
        prices: { primary: B9_PRICES.get(PRIMARY_REF)!, secondary: B9_PRICES.get(SECONDARY_REF)! },
        moveWindowReads: 2,
        cheaperModelsOn: true,
        seats: true
      }
    );
    expect(cases.length).toBeGreaterThan(B9_WALL_FAMILIES.length);
    expect(new Set(cases.map((walled) => walled.scope))).toEqual(new Set(["SITE_DAY", "PERSON"]));
    const moved: { walled: B9WallCase; rows: Awaited<ReturnType<typeof b9Substitutions>> }[] = [];
    for (const walled of cases) {
      const rows = await b9Substitutions(walled.runId);
      if (rows.length > 0) moved.push({ walled, rows });
    }
    // Some fuse fell on a call planned on the dearer secondary's seat, which the window let the primary make
    // instead. Without the seat book's cheaper-model gateway (`judgeGatewayFor`) no assigned call moves at all.
    expect(moved.length).toBeGreaterThan(0);
    for (const { walled, rows } of moved) {
      for (const row of rows) {
        expect({
          seatMarked: row.callSiteKey.endsWith(":seat:main"),
          plannedProviderRef: row.plannedProviderRef,
          usedProviderRef: row.usedProviderRef,
          reason: row.reason
        }, walled.label).toEqual({
          seatMarked: true,
          plannedProviderRef: SECONDARY_REF,
          usedProviderRef: PRIMARY_REF,
          reason: walled.scope === "SITE_DAY" ? "SITE_DAY" : "PERSON"
        });
      }
    }
  }, 1_200_000);

  it("moves a seat's judge call refused for money to the cheaper debater; the node's maker and its panel follow who wrote it", async () => {
    const LEG = /^JUDGE:(?:defender|critic):root\d+:r\d+:p\d+:seat:main$/u;
    let refusedAt: string | null = null;
    // The third's FIRST support/attack leg is refused for money before it is sent; nothing else is.
    const thirdSeam = refuseBodyCallSites((key) => {
      if (refusedAt !== null || !LEG.test(key)) return false;
      refusedAt = key;
      return true;
    });
    const scenario = await executeSeatScenario({
      label: "s4c-assigned-leg-moved",
      // A15's seats: the third holds SUPPORT_ATTACK, and judges and reviews beside the primary.
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      // B9_PRICES: the primary is the cheaper of the two claim-eligible debaters (the third is not one).
      settings: { bodyCostFallback: true, providerPrices: B9_PRICES },
      costEnvelopes: { third: thirdSeam.build },
      observe: (route, request) => { if (route === "third") thirdSeam.observe(request); },
      // The primary answers the moved leg from its spare judgement.
      primary: [...b9Judgements("S4c primary", 3), ...b9Reviews("S4c primary", 8)],
      secondary: [...b9Judgements("S4c secondary", 2), resil01Composition],
      third: [...b9Judgements("S4c third", 4), ...b9Reviews("S4c third", 8), evaluatorSatisfied()]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(SERVED_TERMINALS).toContain(scenario.answer?.terminal);
    expect(refusedAt).not.toBeNull();
    const key = refusedAt!;
    // The moved row keeps the seat-marked key; the cheaper debater wrote it over its own route, so it names no
    // candidate. The third's try was refused before sending and left no row.
    expect(scenario.calls.filter((call) => call.call_site_key === key)
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref, call.candidate_id]))
      .toEqual([[key, "OK", PRIMARY_REF, null]]);
    // The owner's record of the move (core.run_cost_substitution, through B8's one reader).
    expect(await b9Substitutions(scenario.runId)).toEqual([
      { callSiteKey: key, plannedProviderRef: THIRD_REF, usedProviderRef: PRIMARY_REF, reason: "RUN_ARGUING" }
    ]);
    // The node's maker is the model that wrote it, and its panel names that author...
    const node = await b9NodeAt(scenario.runId, key);
    expect(node?.provider_ref).toBe(PRIMARY_REF);
    expect(await b9PanelAuthor(scenario.runId, node!.node_id)).toEqual([PRIMARY_REF]);
    // ...so the panel refuses that maker: the leg is judged by the third alone (A15 has the primary judge the
    // third's legs), and the review goes to the third as well.
    const panel = scenario.calls.filter((call) => call.call_site_key.startsWith(`PANEL:${seatBaseCallSiteKey(key)}:`));
    expect(panel.map((call) => call.actor_ref)).toEqual([THIRD_REF]);
    const review = scenario.calls.filter((call) => call.call_site_key.startsWith(`JUDGE:review:${node!.node_id}`));
    expect(review.map((call) => call.actor_ref)).toEqual([THIRD_REF]);
    // The move fitted, so nothing was cut short.
    expect(scenario.answer?.condition_marks).not.toContain("ENVELOPE_EXHAUSTED");
  });
});

describe("A16a · resume gap 2 — a site with no slot left to call halts or ends cleanly, never CALL_BUDGET_EXHAUSTED", () => {
  const judgeMaxAttempts = 2;
  const callSiteKey = "JUDGE:defender:root0:r1:p0";

  it("halts a leg whose two slots both spent their first sequence (a pass that died in the cooldown)", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-leg-both-first-sequences",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "FAILED", 2, SEAT_ROUTES.primary.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16a gap2 ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a gap2 review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a gap2 ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third A16a gap2 leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a gap2 review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // No new call at the site; the halt names the bare site and the ledger's true count.
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(callSiteKey))).toHaveLength(4);
    expect(scenario.lifecycle).toContainEqual({ state: "EXPANSION_HALTED", call_site_key: callSiteKey, attempts_spent: 4 });
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: callSiteKey
    }));
  });

  it("fails root 1 terminally, as today and before any call, when its two slots both spent their first sequence", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-root-both-first-sequences",
      judgeMaxAttempts,
      assignment: runnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        ["JUDGE:root:secondary:seat:main", "FAILED", 2, SEAT_ROUTES.secondary.providerRef],
        ["JUDGE:root:secondary:seat:runnerUp", "FAILED", 2, SEAT_ROUTES.third.providerRef]
      ]),
      primary: [], secondary: [], third: []
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("TERMINAL_FAILED");
    expect(scenario.calls).toHaveLength(4);
    const work = await database.pool.query<{ state: string; terminal_reason: string | null }>(
      "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [scenario.workItemId]
    );
    expect(work.rows).toEqual([{ state: "FAILED", terminal_reason: "CALL_BUDGET_EXHAUSTED" }]);
  });

  it("hands a leg whose answering slot has no attempt left to the slot that still has one", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-leg-answered-at-bound",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      // The main answered on its last allowed attempt; the runner-up was never tried.
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 1, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:main`, "OK", 1, SEAT_ROUTES.third.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Primary A16a bound ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a bound review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a bound ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third A16a bound leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a bound review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${callSiteKey}:seat:`))
      .map((call) => [call.call_site_key, call.outcome])).toEqual([
      [`${callSiteKey}:seat:main`, "FAILED"], [`${callSiteKey}:seat:main`, "OK"], [`${callSiteKey}:seat:runnerUp`, "OK"]
    ]);
    expect(scenario.lifecycle).toEqual([]);
  });
});

/**
 * A16a fix round 1 — a slot a resumed pass restores is a PREFERENCE: the seat
 * keeps its backup, so an outage on the restored slot moves the site to the
 * other member (R4), on every kind of seat site. Each earlier pass below
 * switched on a usage cap (the main's one capped attempt), so both keys can
 * still be called.
 */
describe("A16a fix round 1 · a restored slot keeps its backup on resume", () => {
  const judgeMaxAttempts = 2;

  it("a LEG: the runner-up that answered fails with an outage, the main answers in the same call", async () => {
    const callSiteKey = "JUDGE:defender:root0:r1:p0";
    const scenario = await executeSeatScenario({
      label: "a16a-fx1-leg-restored-backup",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 1, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "OK", 1, SEAT_ROUTES.primary.providerRef]
      ]),
      primary: [
        judgementDouble("Primary A16a fx1 root", 0.5),
        { status: 503 },
        judgementDouble("Primary A16a fx1 cross-exchange", 0.5),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a fx1 review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a fx1 ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16a fx1 leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a fx1 review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${callSiteKey}:seat:`))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      [`${callSiteKey}:seat:main`, "FAILED", SEAT_ROUTES.third.providerRef],
      [`${callSiteKey}:seat:runnerUp`, "OK", SEAT_ROUTES.primary.providerRef],
      [`${callSiteKey}:seat:runnerUp`, "FAILED", SEAT_ROUTES.primary.providerRef],
      [`${callSiteKey}:seat:main`, "OK", SEAT_ROUTES.third.providerRef]
    ]);
    // Switched inside the first sequence: no cooldown, no halt.
    expect(scenario.lifecycle).toEqual([]);
  });

  it("ROOT 1: the runner-up that wrote it fails with an outage, the main writes it, and its cross-exchange follows", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-fx1-root-restored-backup",
      judgeMaxAttempts,
      assignment: runnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        ["JUDGE:root:secondary:seat:main", "FAILED", 1, SEAT_ROUTES.secondary.providerRef],
        ["JUDGE:root:secondary:seat:runnerUp", "OK", 1, SEAT_ROUTES.third.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16a fx1 root ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a fx1 root review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a fx1 root ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        { status: 503 },
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16a fx1 root leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a fx1 root review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:root:secondary:"))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      ["JUDGE:root:secondary:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef],
      ["JUDGE:root:secondary:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef],
      ["JUDGE:root:secondary:seat:runnerUp", "FAILED", SEAT_ROUTES.third.providerRef],
      ["JUDGE:root:secondary:seat:main", "OK", SEAT_ROUTES.secondary.providerRef]
    ]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:cross-root:1->0"))
      .map((call) => [call.call_site_key, call.actor_ref]))
      .toEqual([["JUDGE:cross-root:1->0:seat:main", SEAT_ROUTES.secondary.providerRef]]);
    expect(scenario.lifecycle).toEqual([]);
  });

  it("a PANEL member: the runner-up that judged fails with an outage, the main judges, the node keeps its voice", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-fx1-panel-restored-backup",
      judgeMaxAttempts,
      panelFailures: { secondary: 1 },
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third", "secondary", 0)],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      beforeExecute: (context) => seedEarlierPass(context, [
        [`PANEL:root:${SEAT_ROUTES.third.providerRef}:seat:main`, "FAILED", 1, SEAT_ROUTES.third.providerRef],
        [`PANEL:root:${SEAT_ROUTES.secondary.providerRef}:seat:runnerUp`, "OK", 1, SEAT_ROUTES.secondary.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16a fx1 panel ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a fx1 panel review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a fx1 panel ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16a fx1 panel leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a fx1 panel review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:root:"))
      .map((call) => [call.call_site_key, call.outcome])).toEqual([
      [`PANEL:root:${SEAT_ROUTES.third.providerRef}:seat:main`, "FAILED"],
      [`PANEL:root:${SEAT_ROUTES.secondary.providerRef}:seat:runnerUp`, "OK"],
      [`PANEL:root:${SEAT_ROUTES.secondary.providerRef}:seat:runnerUp`, "FAILED"],
      [`PANEL:root:${SEAT_ROUTES.third.providerRef}:seat:main`, "OK"]
    ]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("PANEL-DEGRADED-SINGLE-VOICE");
    expect(scenario.answer?.condition_marks ?? []).not.toContain("PANEL-PARTIAL");
  });

  it("a SYNTHESIS seat: the backup that answered fails with an outage, the main answers", async () => {
    const site = "COMPOSER:SYNTHESIZER:INITIAL:1";
    const base = runnerSettings();
    const scenario = await executeSeatScenario({
      label: "a16a-fx1-synthesis-restored-backup",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary", "third", 0)],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      settings: {
        synthesisRolePolicy: {
          ...base.synthesisRolePolicy!,
          synthesizerBound: { ...base.synthesisRolePolicy!.synthesizerBound, maxAttempts: 2 }
        }
      },
      beforeExecute: async (context) => {
        await appendEarlierPassCall(context, `${site}:seat:main`, "FAILED", SEAT_ROUTES.secondary.providerRef, "contract:composer:test-layer");
        await appendEarlierPassCall(context, `${site}:seat:runnerUp`, "OK", SEAT_ROUTES.third.providerRef, "contract:composer:test-layer");
      },
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16a fx1 synth ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16a fx1 synth review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16a fx1 synth ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16a fx1 synth leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16a fx1 synth review ${index + 1}`)),
        // The backup's composition fails at the transport; the entry after it only types the failure.
        { status: 503 },
        resil01Composition,
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(`${site}:seat:`))
      .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
      [`${site}:seat:main`, "FAILED", SEAT_ROUTES.secondary.providerRef],
      [`${site}:seat:runnerUp`, "OK", SEAT_ROUTES.third.providerRef],
      [`${site}:seat:runnerUp`, "FAILED", SEAT_ROUTES.third.providerRef],
      [`${site}:seat:main`, "OK", SEAT_ROUTES.secondary.providerRef]
    ]);
  });
});

describe("A16a fix round 1 · a spent site's halt cites its ledger truthfully", () => {
  const judgeMaxAttempts = 2;
  const callSiteKey = "JUDGE:defender:root0:r1:p0";
  const doubles = (label: string) => ({
    primary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary ${label} ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary ${label} review ${index + 1}`))
    ],
    secondary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary ${label} ${index + 1}`, 0.5)),
      resil01Composition
    ],
    third: [
      ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third ${label} leg ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third ${label} review ${index + 1}`)),
      evaluatorSatisfied()
    ]
  });
  const haltOutcome = async (runId: string) => (await database.pool.query<{ outcome: string }>(
    `SELECT value_json->>'transport_outcome' AS outcome FROM core.run_progress_event
      WHERE run_id=$1 AND value_json->>'state'='EXPANSION_HALTED' AND value_json->>'call_site_key'=$2`,
    [runId, callSiteKey]
  )).rows.map((row) => row.outcome);

  it("names the site's latest failure with its OWN outcome (a timeout stays a timeout)", async () => {
    const scenario = await executeSeatScenario({
      label: "a16a-fx1-halt-timed-out",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "FAILED", 1, SEAT_ROUTES.primary.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "TIMED_OUT", 1, SEAT_ROUTES.primary.providerRef]
      ]),
      ...doubles("A16a fx1 halt timeout")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(await haltOutcome(scenario.runId)).toEqual(["TIMED_OUT"]);
    expect(scenario.answer?.condition_mark_records).toContainEqual(expect.objectContaining({
      mark: "UNAUTHORED-BRANCH-HALTED", call_site_key: callSiteKey, terminal_transport_outcome: "TIMED_OUT"
    }));
  });

  it("never halts on a made-up outcome: a site whose spent keys only ever answered keeps the gateway's refusal", async () => {
    // Every attempt at the site answered, so there is no transport outcome to name, and the database
    // admits only TIMED_OUT or FAILED for a halt. The site is not halted as FAILED.
    const scenario = await executeSeatScenario({
      label: "a16a-fx1-halt-no-failure",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "OK", 2, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "OK", 2, SEAT_ROUTES.primary.providerRef]
      ]),
      ...doubles("A16a fx1 halt no failure")
    });
    expect(await haltOutcome(scenario.runId)).toEqual([]);
    expect(scenario.error).toMatchObject({ code: "CALL_BUDGET_EXHAUSTED" });
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith(callSiteKey))).toHaveLength(4);
  });
});

/**
 * Model scorecard A16c — every switch to a backup is DISCLOSED: on the answer, in
 * plain words (controller carry 15: the answer drawer shows a record's scope,
 * subject, reason and lift path to END USERS), and on the progress stream, where
 * the internals — role, seat, both routes, the cause, the failed key — live for
 * the owners. DEGRADED-DIVERSITY follows the writer and checker that ACTUALLY
 * answered, read off the ledger rows the answer's rounds cite.
 */
const A16C_INTERNALS = [
  /provider:/u, /candidate:/u, /seat/iu, /runner-?up/iu, /\bmain\b/iu, /\brole\b/iu,
  /POSITION|SUPPORT_ATTACK|CROSS_EXCHANGE|JUDGE|REVIEWER|ANSWER_WRITER|ANSWER_CHECKER/u,
  /TRANSPORT_FAILURE|USAGE_CAP|ABSENT_AT_CLAIM|SPENT_ON_EARLIER_PASS/u, /[A-Z]+_[A-Z_]+/u
] as const;

type A16cAnswer = Awaited<ReturnType<typeof executeSeatScenario>>["answer"];

/** The answer's BACKUP-MODEL-USED records, each checked for plain words and NULL internals columns. */
function plainBackupRecords(answer: A16cAnswer) {
  const records = (answer?.condition_mark_records ?? []).filter((record) => record.mark === "BACKUP-MODEL-USED");
  for (const record of records) {
    expect(record).toMatchObject({ scope: "answer", call_site_key: null, terminal_transport_outcome: null });
    for (const text of [record.scope, record.subject_ref, record.reason, record.lift_path ?? ""]) {
      for (const forbidden of A16C_INTERNALS) expect(text).not.toMatch(forbidden);
    }
  }
  return records.map((record) => [record.subject_ref, record.reason, record.lift_path]);
}

/** The two plain records the answer may carry (read lazily, so the file loads before the runner exports them). */
const standInRecord = () => [
  BACKUP_MODEL_USED_WORDING.STAND_IN.subject, BACKUP_MODEL_USED_WORDING.STAND_IN.reason, BACKUP_MODEL_USED_WORDING.STAND_IN.liftPath
];
const usualRecord = () => [
  BACKUP_MODEL_USED_WORDING.USUAL.subject, BACKUP_MODEL_USED_WORDING.USUAL.reason, BACKUP_MODEL_USED_WORDING.USUAL.liftPath
];

/** A route no deployment configures: absent at every claim (CLAIM_GATEWAY_UNRESOLVED). */
const SEAT_GHOST = Object.freeze({
  candidateId: "candidate:ghost", providerRef: "provider:test-layer:ghost", maker: "ghost-test-maker",
  modelId: "test-layer/ghost-model", thinkingLevel: "DEFAULT_ONLY"
});

/** A15's two-debater doubles: roots and cross-exchanges by the debaters, legs by the third route. */
const A15_DOUBLES = Object.freeze({
  primary: [
    ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16c position ${index + 1}`, 0.5)),
    ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16c review ${index + 1}`))
  ],
  secondary: [
    ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c position ${index + 1}`, 0.5)),
    resil01Composition
  ],
  third: [
    ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16c leg ${index + 1}`, 0.5)),
    ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c review ${index + 1}`)),
    evaluatorSatisfied()
  ]
});

describe("A16 · a seat whose main fails is answered by its runner-up, and the answer says so", () => {
  // Share 0 on POSITION seat 0 (and its aligned CROSS_EXCHANGE seat): the runner-up is the BACKUP only, so root 0
  // always tries the main first (carry 16: with a share, the site's own ordinal would start root 0 on the runner-up
  // in about one run in five, and a random run id would make these scenarios flaky).
  const assignment = pinnedAssignment({
    POSITION: [pinnedSeat(0, "primary", "third", 0), pinnedSeat(1, "secondary")],
    SUPPORT_ATTACK: [pinnedSeat(0, "third"), pinnedSeat(1, "secondary")],
    CROSS_EXCHANGE: [pinnedSeat(0, "primary", "third", 0), pinnedSeat(1, "secondary")],
    JUDGE: [pinnedSeat(0, "secondary"), pinnedSeat(1, "third")],
    REVIEWER: [pinnedSeat(0, "secondary"), pinnedSeat(1, "third")],
    ANSWER_WRITER: [pinnedSeat(0, "secondary")],
    ANSWER_CHECKER: [pinnedSeat(0, "third")]
  });
  const debaterDoubles = {
    secondary: [
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Secondary A16 node ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Secondary A16 review ${index + 1}`)),
      resil01Composition
    ],
    third: [
      ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16 node ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16 review ${index + 1}`)),
      evaluatorSatisfied()
    ]
  };

  it("8a: switches root 0 to its runner-up on a dead transport, marks the answer in plain words and tells the progress stream", async () => {
    const scenario = await executeSeatScenario({
      label: "a16-backup-engaged",
      assignment,
      primary: [{ status: 500 }],
      ...debaterDoubles
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const rowsAt = (key: string) => scenario.calls.filter((call) => call.call_site_key === key)
      .map((call) => [call.outcome, call.actor_ref, call.candidate_id]);
    // The main's one attempt failed under ITS key; the runner-up answered under its own.
    expect(rowsAt("JUDGE:seat:main")).toEqual([["FAILED", SEAT_ROUTES.primary.providerRef, "candidate:primary"]]);
    expect(rowsAt("JUDGE:seat:runnerUp")).toEqual([["OK", SEAT_ROUTES.third.providerRef, "candidate:third"]]);
    // R5: the root's cross-exchange is written by the member that wrote the root.
    expect(rowsAt("JUDGE:cross-root:0->1:seat:runnerUp")).toEqual([["OK", SEAT_ROUTES.third.providerRef, "candidate:third"]]);
    // R6 + carry 15: the mark, with exactly one record, in plain words.
    expect(scenario.answer?.condition_marks).toContain("BACKUP-MODEL-USED");
    expect(scenario.answer?.condition_marks).not.toContain("DEGRADED-DIVERSITY");
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
    // The internals ride the progress stream (this run is not content-encrypted).
    expect(scenario.switchEvents).toEqual([{
      state: "BACKUP_MODEL_ENGAGED", role: "POSITION", seat_index: 0,
      from_provider_ref: SEAT_ROUTES.primary.providerRef, to_provider_ref: SEAT_ROUTES.third.providerRef,
      cause: "TRANSPORT_FAILURE", call_site_key: "JUDGE:seat:main"
    }]);
  });

  it("keeps today's behaviour when the runner-up fails too: the retry goes back to the main's own key and the position halts", async () => {
    const scenario = await executeSeatScenario({
      label: "a16-backup-exhausted",
      assignment,
      // A16a: the post-cooldown retry never switches; it returns to the member that ran the site's
      // first sequence (the main), so the main's key holds j + f and the runner-up's j (2j + f).
      primary: [{ status: 500 }, { status: 500 }],
      secondary: [],
      third: [{ status: 500 }]
    });
    expect(scenario.error).toMatchObject({ code: "MAKER_POSITION_UNAVAILABLE" });
    const outcomesAt = (key: string) => scenario.calls.filter((call) => call.call_site_key === key).map((call) => call.outcome);
    expect(outcomesAt("JUDGE:seat:main")).toEqual(["FAILED", "FAILED"]);
    expect(outcomesAt("JUDGE:seat:runnerUp")).toEqual(["FAILED"]);
    const events = await database.pool.query<{ state: string; call_site_key: string | null }>(
      `SELECT value_json->>'state' AS state, value_json->>'call_site_key' AS call_site_key
         FROM core.run_progress_event WHERE run_id=$1 AND kind IN ('node.retrying','ledger.could_not_do') ORDER BY at_seq`,
      [scenario.runId]
    );
    // One switch, announced before the runner-up was called; the cooldown and the halt name the SITE by its bare key.
    expect(events.rows).toEqual([
      { state: "BACKUP_MODEL_ENGAGED", call_site_key: "JUDGE:seat:main" },
      { state: "COOLDOWN_HOLD", call_site_key: "JUDGE" },
      { state: "COOLDOWN_RETRY", call_site_key: "JUDGE" },
      { state: "MAKER_POSITION_HALTED", call_site_key: "JUDGE" }
    ]);
  });

  it("8b: a main absent at claim is replaced by its runner-up at claim — announced once, disclosed on the answer", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-claim-switch",
      assignment,
      settings: {
        claimTimeProbe: async (member) => member.provider_ref === SEAT_ROUTES.primary.providerRef
          ? { state: "ABSENT", modelId: null, failureCode: "CLAIM_PROVIDER_ABSENT" }
          : { state: "HEALTHY", modelId: member.model_id, failureCode: null }
      },
      primary: [],
      ...debaterDoubles
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.actor_ref === SEAT_ROUTES.primary.providerRef)).toEqual([]);
    expect(scenario.calls.filter((call) => call.call_site_key === "JUDGE:seat:runnerUp").map((call) => call.actor_ref))
      .toEqual([SEAT_ROUTES.third.providerRef]);
    expect(scenario.switchEvents).toEqual([{
      state: "BACKUP_MODEL_ENGAGED", role: "POSITION", seat_index: 0,
      from_provider_ref: SEAT_ROUTES.primary.providerRef, to_provider_ref: SEAT_ROUTES.third.providerRef,
      cause: "ABSENT_AT_CLAIM", call_site_key: null
    }]);
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
    // The runner-up SAVED the seat, so no maker position was lost at claim.
    expect(scenario.answer?.condition_marks).not.toContain("CRITIQUE-UNAVAILABLE");
  });

  it("8a: a usage cap moves a leg to its runner-up at once — the cap's own cause on the stream", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-leg-usage-cap",
      assignment: legRunnerUpAssignment(),
      primary: [
        judgementDouble("Primary A16c cap root", 0.5),
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Primary A16c cap leg ${index + 1}`, 0.5)),
        judgementDouble("Primary A16c cap cross-exchange", 0.5),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16c cap review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c cap ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        { status: 429, body: JSON.stringify({ x_cli_relay_error: "CLI_RELAY_USAGE_CAP" }) },
        judgementDouble("Third A16c never", 0.5),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c cap review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const capped = scenario.calls.find((call) => /^JUDGE:(?:defender|critic):root\d+:r\d+:p\d+:seat:main$/u.test(call.call_site_key));
    expect(capped).toMatchObject({ outcome: "FAILED", actor_ref: SEAT_ROUTES.third.providerRef });
    expect(scenario.switchEvents).toEqual([{
      state: "BACKUP_MODEL_ENGAGED", role: "SUPPORT_ATTACK", seat_index: 0,
      from_provider_ref: SEAT_ROUTES.third.providerRef, to_provider_ref: SEAT_ROUTES.primary.providerRef,
      cause: "USAGE_CAP", call_site_key: capped!.call_site_key
    }]);
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
  });
});

describe("A16c · switches a RESUMED pass makes or inherits (carries 8c, 9, 13)", () => {
  const judgeMaxAttempts = 2;
  const callSiteKey = "JUDGE:defender:root0:r1:p0";
  const legDoubles = (label: string) => ({
    primary: [
      ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Primary ${label} ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary ${label} review ${index + 1}`))
    ],
    secondary: [
      ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary ${label} ${index + 1}`, 0.5)),
      resil01Composition
    ],
    third: [
      ...Array.from({ length: 3 }, (_, index) => judgementDouble(`Third ${label} leg ${index + 1}`, 0.5)),
      ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third ${label} review ${index + 1}`)),
      evaluatorSatisfied()
    ]
  });

  it("8c/13: a leg whose answering main has no attempt left goes to its runner-up — a NEW switch, announced once, with the ledger's key", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-resume-new-switch",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      // The main answered on its last allowed attempt; the runner-up never ran at the site.
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 1, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:main`, "OK", 1, SEAT_ROUTES.third.providerRef]
      ]),
      ...legDoubles("A16c resume new")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key === `${callSiteKey}:seat:runnerUp`).map((call) => [call.outcome, call.actor_ref]))
      .toEqual([["OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.switchEvents).toEqual([{
      state: "BACKUP_MODEL_ENGAGED", role: "SUPPORT_ATTACK", seat_index: 0,
      from_provider_ref: SEAT_ROUTES.third.providerRef, to_provider_ref: SEAT_ROUTES.primary.providerRef,
      cause: "SPENT_ON_EARLIER_PASS", call_site_key: `${callSiteKey}:seat:main`
    }]);
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
  });

  it("fix round 1 (Minor 1): an outage switch whose pass died during the runner-up's first call is announced ONCE across the resume", async () => {
    const passOneEvent = {
      state: "BACKUP_MODEL_ENGAGED" as const, role: "SUPPORT_ATTACK", seat_index: 0,
      from_provider_ref: SEAT_ROUTES.third.providerRef, to_provider_ref: SEAT_ROUTES.primary.providerRef,
      cause: "TRANSPORT_FAILURE" as const, call_site_key: `${callSiteKey}:seat:main`
    };
    const scenario = await executeSeatScenario({
      label: "a16c-outage-announced-once",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      // Pass 1: the main failed its `judge` attempts, the switch was announced (TRANSPORT_FAILURE, the main's
      // key), and the pass died while the runner-up's first call was in flight — no runner-up row exists.
      beforeExecute: async (context) => {
        await seedEarlierPass(context, [[`${callSiteKey}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef]]);
        await expect(new RunRepository(database.pool).recordBackupSwitchEvent({ runId: context.runId, value: passOneEvent }))
          .resolves.toBe("RECORDED");
      },
      ...legDoubles("A16c outage once")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // Pass 2 hands the site to the runner-up through the ledger (the main is at its bound). That is the SAME
    // switch pass 1 already told — same run, role, seat and failed key; only the cause it would name differs.
    expect(scenario.calls.filter((call) => call.call_site_key === `${callSiteKey}:seat:runnerUp`).map((call) => [call.outcome, call.actor_ref]))
      .toEqual([["OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.switchEvents).toEqual([passOneEvent]);
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
  });

  it("9/13: a site an EARLIER pass switched is disclosed on the answer from the ledger — and never announced a second time", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-resume-carried-switch",
      judgeMaxAttempts,
      assignment: legRunnerUpAssignment(),
      // The earlier pass switched in-call (and told the stream then): the main spent its first sequence,
      // the runner-up answered. Nothing in THIS pass's memory says so.
      beforeExecute: (context) => seedEarlierPass(context, [
        [`${callSiteKey}:seat:main`, "FAILED", 2, SEAT_ROUTES.third.providerRef],
        [`${callSiteKey}:seat:runnerUp`, "OK", 1, SEAT_ROUTES.primary.providerRef]
      ]),
      ...legDoubles("A16c resume carried")
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(scenario.calls.filter((call) => call.call_site_key === `${callSiteKey}:seat:runnerUp`).map((call) => call.outcome))
      .toEqual(["OK", "OK"]);
    expect(scenario.switchEvents).toEqual([]);
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
  });

  it("14a: disclosure reads who ANSWERED, never the key's marker — a cross-exchange kept under the runner-up's marker but written by the main discloses nothing", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-actor-not-marker",
      judgeMaxAttempts,
      assignment: runnerUpAssignment(),
      // The earlier pass: root 1 and its cross-exchange were written by the runner-up (third).
      beforeExecute: (context) => seedEarlierPass(context, [
        ["JUDGE:root:secondary:seat:main", "FAILED", 1, SEAT_ROUTES.secondary.providerRef],
        ["JUDGE:root:secondary:seat:runnerUp", "OK", 1, SEAT_ROUTES.third.providerRef],
        ["JUDGE:cross-root:1->0:seat:runnerUp", "OK", 1, SEAT_ROUTES.third.providerRef]
      ]),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A16c marker ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A16c marker review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c marker ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        // The preferred runner-up has an outage on this pass; the main writes root 1.
        { status: 503 },
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16c marker leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c marker review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // The cross-exchange site keeps the ONE key it holds (DR-184-v5), so its marker still says runnerUp —
    // while the row's actor is the main's route, the member that wrote root 1 on this pass.
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("JUDGE:cross-root:1->0"))
      .map((call) => [call.call_site_key, call.actor_ref])).toEqual([
      ["JUDGE:cross-root:1->0:seat:runnerUp", SEAT_ROUTES.third.providerRef],
      ["JUDGE:cross-root:1->0:seat:runnerUp", SEAT_ROUTES.secondary.providerRef]
    ]);
    // Every node of this answer was written by the member planned for it, so the answer owes no disclosure.
    expect(scenario.answer?.condition_marks ?? []).not.toContain("BACKUP-MODEL-USED");
    // The call-level switch (runner-up -> main) is still announced, owner/admin side.
    expect(scenario.switchEvents).toEqual([{
      state: "BACKUP_MODEL_ENGAGED", role: "POSITION", seat_index: 1,
      from_provider_ref: SEAT_ROUTES.third.providerRef, to_provider_ref: SEAT_ROUTES.secondary.providerRef,
      cause: "TRANSPORT_FAILURE", call_site_key: "JUDGE:root:secondary:seat:runnerUp"
    }]);
  });
});

describe("A16c · roles and directions (carries 8d and 12)", () => {
  it("8d: a role whose planned models are all absent at claim falls back to the debaters — announced, and disclosed on the answer", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-fallback-role",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [{ seatIndex: 0, main: SEAT_GHOST, runnerUp: null, diversityShare: 0, source: "SCORECARD" }],
        // A role the assignment left EMPTY planned no model: the debaters sit in it as today, and
        // that is not a stand-in — it is neither announced nor disclosed.
        REVIEWER: [],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      primary: A15_DOUBLES.primary,
      secondary: [
        ...A15_DOUBLES.secondary,
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Secondary A16c fallback review ${index + 1}`))
      ],
      third: A15_DOUBLES.third
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // The debaters judge instead: every panel call is answered by a POSITION route.
    const panel = scenario.calls.filter((call) => call.call_site_key.startsWith("PANEL:"));
    expect(panel.length).toBeGreaterThan(0);
    expect(new Set(panel.map((call) => call.actor_ref))).toEqual(new Set([SEAT_ROUTES.primary.providerRef, SEAT_ROUTES.secondary.providerRef]));
    expect(scenario.switchEvents).toEqual([{
      state: "ROLE_FELL_BACK_TO_DEBATERS", role: "JUDGE",
      from_provider_refs: [SEAT_GHOST.providerRef],
      to_provider_refs: [SEAT_ROUTES.primary.providerRef, SEAT_ROUTES.secondary.providerRef],
      cause: "ABSENT_AT_CLAIM"
    }]);
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
  });

  it("12: a runner-up the split planned for a site is absent, so its main answers there — the answer's own wording for that direction", async () => {
    const legSeat: RoleSeat = {
      seatIndex: 0, main: seatCandidateOf("third"), runnerUp: SEAT_GHOST, diversityShare: 0.5, source: "SCORECARD"
    };
    // The run id is random, so which legs the split plans for the runner-up is too (share 0.5: each leg
    // one time in two). Every run is checked EXACTLY both ways, and runs repeat until one planned the
    // runner-up somewhere, so the USUAL path is always exercised (four runs all missing it: ~1.5e-5).
    const observed: boolean[] = [];
    for (let run = 0; run < 4 && !observed.includes(true); run += 1) {
      const scenario = await executeSeatScenario({
        label: `a16c-variety-absent-${String(run)}`,
        assignment: pinnedAssignment({
          POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
          SUPPORT_ATTACK: [legSeat],
          CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
          JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
          REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
          ANSWER_WRITER: [pinnedSeat(0, "secondary")],
          ANSWER_CHECKER: [pinnedSeat(0, "third")]
        }),
        ...A15_DOUBLES
      });
      expect(scenario.error).toBeNull();
      expect(scenario.result?.kind).toBe("COMPLETED");
      const legSites = scenario.calls
        .filter((call) => /^JUDGE:(?:defender|critic):root\d+:r\d+:p\d+:seat:main$/u.test(call.call_site_key))
        .map((call) => call.call_site_key.replace(/:seat:main$/u, ""));
      expect(legSites).toHaveLength(4);
      // Exact either way: the USUAL record appears iff some leg's own site ordinal planned the (absent) runner-up.
      const plannedRunnerUp = legSites.some((site) => selectSeatCandidate(legSeat, seatSiteOrdinal({
        runId: scenario.runId, role: "SUPPORT_ATTACK", pinnedSeatIndex: 0, callSiteKey: site
      })).via === "RUNNER_UP");
      expect(plainBackupRecords(scenario.answer)).toEqual(plannedRunnerUp ? [usualRecord()] : []);
      // Nothing moved during a call and no main was absent: the stream has no switch to tell.
      expect(scenario.switchEvents).toEqual([]);
      observed.push(plannedRunnerUp);
    }
    expect(observed).toContain(true);
  });
});

describe("A16c · DEGRADED-DIVERSITY follows the writer and checker that ACTUALLY answered (carry 9)", () => {
  const COMPOSER_SITE = "COMPOSER:SYNTHESIZER:INITIAL:1";
  const synthesisAssignment = (writer: PinnedSeat, checker: PinnedSeat) => pinnedAssignment({
    POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    SUPPORT_ATTACK: [pinnedSeat(0, "third")],
    CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
    JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
    ANSWER_WRITER: [writer],
    ANSWER_CHECKER: [checker]
  });
  const composerRows = (calls: readonly { readonly call_site_key: string; readonly outcome: string; readonly actor_ref: string }[]) =>
    calls.filter((call) => call.call_site_key.startsWith(`${COMPOSER_SITE}:seat:`)).map((call) => [call.call_site_key, call.outcome, call.actor_ref]);

  it("a writer's backup on the checker's route never meets that checker: the checker seat's runner-up checks, and no collapse is served", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-diversity-collapsed",
      assignment: synthesisAssignment(pinnedSeat(0, "secondary", "third", 0), pinnedSeat(0, "third", "primary", 0)),
      primary: [...A15_DOUBLES.primary, evaluatorSatisfied()],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c collapse ${index + 1}`, 0.5)),
        { status: 503 },
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16c collapse leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c collapse review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(composerRows(scenario.calls)).toEqual([
      [`${COMPOSER_SITE}:seat:main`, "FAILED", SEAT_ROUTES.secondary.providerRef],
      [`${COMPOSER_SITE}:seat:runnerUp`, "OK", SEAT_ROUTES.third.providerRef]
    ]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("POST_COMPOSE_R9:")).map((call) => [call.call_site_key, call.outcome, call.actor_ref]))
      .toEqual([["POST_COMPOSE_R9:EVALUATOR:1:seat:runnerUp", "OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("DEGRADED-DIVERSITY");
    expect(scenario.answer?.condition_marks).toContain("BACKUP-MODEL-USED");
    expect(scenario.switchEvents).toEqual([{
      state: "BACKUP_MODEL_ENGAGED", role: "ANSWER_WRITER", seat_index: 0,
      from_provider_ref: SEAT_ROUTES.secondary.providerRef, to_provider_ref: SEAT_ROUTES.third.providerRef,
      cause: "TRANSPORT_FAILURE", call_site_key: `${COMPOSER_SITE}:seat:main`
    }]);
  });

  it("removes a collapse the plan predicted when the writer's backup answered instead", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-diversity-restored",
      assignment: synthesisAssignment(pinnedSeat(0, "third", "secondary", 0), pinnedSeat(0, "third")),
      primary: A15_DOUBLES.primary,
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c restored ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16c restored leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c restored review ${index + 1}`)),
        { status: 503 },
        resil01Composition,
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    expect(composerRows(scenario.calls)).toEqual([
      [`${COMPOSER_SITE}:seat:main`, "FAILED", SEAT_ROUTES.third.providerRef],
      [`${COMPOSER_SITE}:seat:runnerUp`, "OK", SEAT_ROUTES.secondary.providerRef]
    ]);
    // The plan named the third route for both roles; the writer that answered was the secondary.
    expect(scenario.answer?.condition_marks ?? []).not.toContain("DEGRADED-DIVERSITY");
    expect(scenario.answer?.condition_marks).toContain("BACKUP-MODEL-USED");
  });

  it("9: a resumed pass that asks the earlier pass's backup writer again reads who wrote from the ledger's rows: that writer's route never checks", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-diversity-resumed",
      assignment: synthesisAssignment(pinnedSeat(0, "secondary", "third", 0), pinnedSeat(0, "third", "primary", 0)),
      settings: {
        synthesisRolePolicy: {
          ...runnerSettings().synthesisRolePolicy!,
          synthesizerBound: { ...runnerSettings().synthesisRolePolicy!.synthesizerBound, maxAttempts: 2 }
        }
      },
      beforeExecute: async (context) => {
        await appendEarlierPassCall(context, `${COMPOSER_SITE}:seat:main`, "FAILED", SEAT_ROUTES.secondary.providerRef, "contract:composer:test-layer");
        await appendEarlierPassCall(context, `${COMPOSER_SITE}:seat:runnerUp`, "OK", SEAT_ROUTES.third.providerRef, "contract:composer:test-layer");
      },
      primary: [...A15_DOUBLES.primary, evaluatorSatisfied()],
      secondary: Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c resumed ${index + 1}`, 0.5)),
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16c resumed leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c resumed review ${index + 1}`)),
        resil01Composition,
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // This pass made no switch (the backup was preferred from the ledger), yet the run knows who wrote it: the checker seat's runner-up
    // checks, and no collapse is served.
    expect(scenario.switchEvents).toEqual([]);
    expect(scenario.calls.filter((call) => call.call_site_key.startsWith("POST_COMPOSE_R9:")).map((call) => [call.outcome, call.actor_ref]))
      .toEqual([["OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.answer?.condition_marks ?? []).not.toContain("DEGRADED-DIVERSITY");
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
  });

  it("9/8c: a discarded earlier pass's writer never counts, and a spent main's synthesis handed to its backup is a new switch", async () => {
    const scenario = await executeSeatScenario({
      label: "a16c-diversity-discarded-pass",
      // The plan collapses the writer onto the checker's route (third/third)...
      assignment: synthesisAssignment(pinnedSeat(0, "third", "secondary", 0), pinnedSeat(0, "third")),
      beforeExecute: async (context) => {
        // ...and an earlier pass's writer (the third route, on the synthesizer's one allowed attempt)
        // answered round 1 before that pass died: its composition was never served.
        await appendEarlierPassArtifactCall(context, `${COMPOSER_SITE}:seat:main`, "OK", SEAT_ROUTES.third.providerRef, "contract:composer:test-layer");
      },
      primary: A15_DOUBLES.primary,
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c discarded ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16c discarded leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c discarded review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    // The main's key is at its allowance, so this pass hands the writer's site to the backup — a switch
    // THIS pass makes through the ledger (carry 8c), told once with the main's key.
    expect(composerRows(scenario.calls)).toEqual([
      [`${COMPOSER_SITE}:seat:main`, "OK", SEAT_ROUTES.third.providerRef],
      [`${COMPOSER_SITE}:seat:runnerUp`, "OK", SEAT_ROUTES.secondary.providerRef]
    ]);
    expect(scenario.switchEvents).toEqual([{
      state: "BACKUP_MODEL_ENGAGED", role: "ANSWER_WRITER", seat_index: 0,
      from_provider_ref: SEAT_ROUTES.third.providerRef, to_provider_ref: SEAT_ROUTES.secondary.providerRef,
      cause: "SPENT_ON_EARLIER_PASS", call_site_key: `${COMPOSER_SITE}:seat:main`
    }]);
    // The served rounds were written by the secondary and checked by the third: no collapse. The earlier
    // pass's third-route writer is in the ledger too, but no round of THIS answer cites it (carry 9).
    expect(scenario.answer?.condition_marks ?? []).not.toContain("DEGRADED-DIVERSITY");
    expect(plainBackupRecords(scenario.answer)).toEqual([standInRecord()]);
  });

  it("carry 16: a synthesis seat takes part in the split with ONE site-pure ordinal per run and role", async () => {
    // Share 0.5 (the schema's maximum): each run's writer is the runner-up one time in two. Every run is
    // checked EXACTLY against the formula, and runs repeat until one sent the writer to its runner-up,
    // so both members are always exercised (twelve runs all on the main: ~2.4e-4). The evaluator objects
    // once, so the writer is called in TWO rounds — under two different keys — and must be the same
    // member both times: one ordinal per run and role, never one per round (R3).
    const writer = pinnedSeat(0, "secondary", "third", 0.5);
    const evaluatorObjecting = JSON.stringify({
      satisfied: false,
      objection: "Restate the served position so a stranger could check it.",
      criteria: {
        fairness_to_losers: true, statement_label_agreement: true,
        no_overstatement: true, restatement: false, citation_tracing: true
      }
    });
    const observed: ("MAIN" | "RUNNER_UP")[] = [];
    for (let run = 0; run < 12 && !observed.includes("RUNNER_UP"); run += 1) {
      const scenario = await executeSeatScenario({
        label: `a16c-synthesis-split-${String(run)}`,
        assignment: synthesisAssignment(writer, pinnedSeat(0, "primary")),
        primary: [...A15_DOUBLES.primary, evaluatorObjecting, evaluatorSatisfied()],
        secondary: [
          ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A16c split ${index + 1}`, 0.5)),
          resil01Composition,
          resil01Composition
        ],
        third: [
          ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A16c split leg ${index + 1}`, 0.5)),
          ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A16c split review ${index + 1}`)),
          resil01Composition,
          resil01Composition
        ]
      });
      expect(scenario.error).toBeNull();
      expect(scenario.result?.kind).toBe("COMPLETED");
      const via = selectSeatCandidate(writer, seatSiteOrdinal({
        runId: scenario.runId, role: "ANSWER_WRITER", pinnedSeatIndex: 0, callSiteKey: "COMPOSER:SYNTHESIZER"
      })).via;
      const route = via === "MAIN" ? SEAT_ROUTES.secondary.providerRef : SEAT_ROUTES.third.providerRef;
      const marker = via === "MAIN" ? "main" : "runnerUp";
      expect(scenario.calls.filter((call) => call.call_site_key.startsWith("COMPOSER:SYNTHESIZER:"))
        .map((call) => [call.call_site_key, call.outcome, call.actor_ref])).toEqual([
        [`${COMPOSER_SITE}:seat:${marker}`, "OK", route],
        [`COMPOSER:SYNTHESIZER:RETRY:2:seat:${marker}`, "OK", route]
      ]);
      // A split is not a stand-in.
      expect(scenario.answer?.condition_marks ?? []).not.toContain("BACKUP-MODEL-USED");
      expect(scenario.switchEvents).toEqual([]);
      observed.push(via);
    }
    expect(observed).toContain("RUNNER_UP");
  });
});

/** An earlier pass's MODEL_CALL row WITH its raw artifact, so a terminal that cites it is observable. */
async function appendEarlierPassArtifactCall(
  context: { readonly runId: string; readonly workItemId: string },
  callSiteKey: string,
  outcome: "OK" | "FAILED" | "TIMED_OUT",
  actorRef: string,
  contractHash = "contract:judge:test-layer"
): Promise<{ readonly attemptId: string; readonly artifactRef: string }> {
  const ledger = new LedgerRepository(database.pool);
  const attemptId = randomUUID();
  const artifactRef = randomUUID();
  await ledger.appendRawArtifact({
    artifactId: artifactRef, attemptId, runId: context.runId, providerRef: actorRef,
    provider: "test", model: "model:a16c", maker: "maker:a16c", modelVersion: "v1",
    rawText: "a16c earlier pass", metadata: { fixture: "A16c" }, parseStatus: "PARSED",
    inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64)
  });
  const now = new Date();
  await ledger.append({
    runId: context.runId, attemptId, actionKind: "MODEL_CALL", callSiteKey,
    subjectItemId: context.workItemId, stanceAtAction: "UNASSIGNED", outcome,
    actorRef, inputHash: `input:earlier-pass:${randomUUID()}`, contractHash, rawArtifactRef: artifactRef,
    startedAt: now, finishedAt: now
  });
  return { attemptId, artifactRef };
}

describe("A16c · carry 14c — a site no slot can answer fails terminally citing its FAILURE, never an answer", () => {
  it("a root: the latest row is an OK answer, yet the work item cites the site's latest failure", async () => {
    let failure: { readonly attemptId: string; readonly artifactRef: string } | undefined;
    const scenario = await executeSeatScenario({
      label: "a16c-root-cites-failure",
      judgeMaxAttempts: 2,
      assignment: runnerUpAssignment(),
      beforeExecute: async (context) => {
        for (let index = 0; index < 2; index += 1) {
          await appendEarlierPassArtifactCall(context, "JUDGE:root:secondary:seat:main", "FAILED", SEAT_ROUTES.secondary.providerRef);
        }
        failure = await appendEarlierPassArtifactCall(context, "JUDGE:root:secondary:seat:runnerUp", "FAILED", SEAT_ROUTES.third.providerRef);
        await appendEarlierPassArtifactCall(context, "JUDGE:root:secondary:seat:runnerUp", "OK", SEAT_ROUTES.third.providerRef);
      },
      primary: [], secondary: [], third: []
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result).toEqual({ kind: "TERMINAL_FAILED", artifactRef: failure!.artifactRef });
    expect(scenario.calls).toHaveLength(4);
    const work = await database.pool.query<{ state: string; terminal_reason: string; settled_attempt_id: string; settled_artifact_ref: string }>(
      "SELECT state, terminal_reason, settled_attempt_id::text, settled_artifact_ref::text FROM core.work_item WHERE work_item_id=$1",
      [scenario.workItemId]
    );
    expect(work.rows).toEqual([{
      state: "FAILED", terminal_reason: "CALL_BUDGET_EXHAUSTED",
      settled_attempt_id: failure!.attemptId, settled_artifact_ref: failure!.artifactRef
    }]);
  });

  /*
   * A synthesis site whose every slot an earlier pass spent used to end the work item the same way, citing its latest failure ("a
   * synthesis site: the same rule"). It no longer ends it: the site is reached, its seat's call is refused for its spent allowance,
   * and a writer of another company writes the answer at the seat's main key, so the work item settles on that answer, never on the
   * earlier pass's attempts.
   */
  it("a synthesis site no slot can answer is no longer ended at claim: a writer of another company writes it, and the work item settles on the answer", async () => {
    const COMPOSER_CONTRACT = "contract:composer:test-layer";
    const site = "COMPOSER:SYNTHESIZER:INITIAL:1";
    let failure: { readonly attemptId: string; readonly artifactRef: string } | undefined;
    const base = runnerSettings();
    const scenario = await executeSeatScenario({
      label: "a16c-synthesis-reached",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary", "third", 0)],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      settings: {
        synthesisRolePolicy: {
          ...base.synthesisRolePolicy!,
          synthesizerBound: { ...base.synthesisRolePolicy!.synthesizerBound, maxAttempts: 2 }
        }
      },
      beforeExecute: async (context) => {
        for (let index = 0; index < 2; index += 1) {
          await appendEarlierPassArtifactCall(context, `${site}:seat:main`, "FAILED", SEAT_ROUTES.secondary.providerRef, COMPOSER_CONTRACT);
        }
        failure = await appendEarlierPassArtifactCall(context, `${site}:seat:runnerUp`, "FAILED", SEAT_ROUTES.third.providerRef, COMPOSER_CONTRACT);
        await appendEarlierPassArtifactCall(context, `${site}:seat:runnerUp`, "OK", SEAT_ROUTES.third.providerRef, COMPOSER_CONTRACT);
      },
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary a16c reached ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary a16c reached review ${index + 1}`)),
        resil01Composition
      ],
      secondary: Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary a16c reached ${index + 1}`, 0.5)),
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third a16c reached leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third a16c reached review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");
    const answerId = answerIdOf(scenario);
    expect(scenario.calls.filter((call) => call.call_site_key === `${site}:seat:main` && call.actor_ref === SEAT_ROUTES.primary.providerRef)
      .map((call) => [call.outcome, call.actor_ref])).toEqual([["OK", SEAT_ROUTES.primary.providerRef]]);
    expect(scenario.calls.filter((call) => call.call_site_key === site)).toEqual([]);
    const work = await database.pool.query<{ state: string; settled_attempt_id: string | null; settled_artifact_ref: string | null }>(
      "SELECT state, settled_attempt_id::text, settled_artifact_ref::text FROM core.work_item WHERE work_item_id=$1",
      [scenario.workItemId]
    );
    expect(work.rows[0]?.state).toBe("DONE");
    expect(work.rows[0]?.settled_artifact_ref).toBe(answerId);
    expect(work.rows[0]?.settled_attempt_id).not.toBe(failure!.attemptId);
  });
});

/**
 * The calls of a run that no moment family builds (the new grading's comparing judges and point investigations), as
 * `exportRunMoments` lists what it passed over: read from each call's own recorded prompt, never from its key.
 */
async function callsWithoutAMomentFamily(runId: string): Promise<readonly Readonly<{ callSiteKey: string; code: string }>[]> {
  // Each key's first recorded prompt, the keys in the order of their first call (the export's own order).
  const keys = await database.pool.query<{ call_site_key: string; attempt_id: string | null }>(
    `SELECT entry.call_site_key,
            (array_agg(entry.attempt_id::text ORDER BY entry.sequence) FILTER (WHERE EXISTS
              (SELECT 1 FROM ledger.call_prompt AS prompt WHERE prompt.attempt_id = entry.attempt_id)))[1] AS attempt_id
       FROM ledger.ledger_entry AS entry
      WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' AND entry.call_site_key IS NOT NULL
      GROUP BY entry.call_site_key ORDER BY min(entry.sequence)`,
    [runId]
  );
  const found: { callSiteKey: string; code: string }[] = [];
  for (const row of keys.rows) {
    if (row.attempt_id === null) continue;
    const record = await readCallPrompt(database.pool, row.attempt_id);
    const contractId = readFramedMaterial({ messages: JSON.parse(record!.promptText) } as Parameters<typeof readFramedMaterial>[0]).contractId;
    if (contractId === COMPARING_JUDGE_CONTRACT_ID || contractId === POINT_INVESTIGATION_CONTRACT_ID) {
      found.push({ callSiteKey: row.call_site_key, code: "MOMENT_FAMILY_UNSUPPORTED" });
    }
  }
  return found;
}

/** Every moment of a debate graded the new way was recorded under its length contract: its inputs carry the words told. */
function expectEveryMomentLengthed(moments: readonly Readonly<{ builder: Readonly<{ family: string; inputs: unknown }>; source: { callSiteKey: string } }>[]): void {
  const unlengthed = moments.filter((moment) => {
    const inputs = moment.builder.inputs as { lengthWords?: unknown; answerWords?: unknown; ownWords?: unknown };
    switch (moment.builder.family) {
      case "SYNTHESIS_WRITER": return typeof inputs.answerWords !== "number";
      case "SYNTHESIS_CHECKER": return typeof inputs.answerWords !== "number" || typeof inputs.ownWords !== "number";
      default: return typeof inputs.lengthWords !== "number";
    }
  }).map((moment) => moment.source.callSiteKey);
  expect(unlengthed).toEqual([]);
}

describe("A18 · every recorded call of a run is a moment, and replays as the same prompt", () => {
  it("exports all seven roles of a real run and sends each one's recorded prompt again", async () => {
    const scenario = await executeSeatScenario({
      label: "a18-moments",
      assignment: pinnedAssignment({
        POSITION: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        SUPPORT_ATTACK: [pinnedSeat(0, "third")],
        CROSS_EXCHANGE: [pinnedSeat(0, "primary"), pinnedSeat(1, "secondary")],
        JUDGE: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        REVIEWER: [pinnedSeat(0, "third"), pinnedSeat(1, "primary")],
        ANSWER_WRITER: [pinnedSeat(0, "secondary")],
        ANSWER_CHECKER: [pinnedSeat(0, "third")]
      }),
      primary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Primary A18 position ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Primary A18 review ${index + 1}`))
      ],
      secondary: [
        ...Array.from({ length: 2 }, (_, index) => judgementDouble(`Secondary A18 position ${index + 1}`, 0.5)),
        resil01Composition
      ],
      third: [
        ...Array.from({ length: 4 }, (_, index) => judgementDouble(`Third A18 leg ${index + 1}`, 0.5)),
        ...Array.from({ length: 8 }, (_, index) => reviewDouble("agree", `Third A18 review ${index + 1}`)),
        evaluatorSatisfied()
      ]
    });
    expect(scenario.error).toBeNull();
    expect(scenario.result?.kind).toBe("COMPLETED");

    const exported = await exportRunMoments(createPostgresMomentSource(database.pool), {
      runId: scenario.runId, exportedAt: new Date().toISOString(), engineCommit: null
    });
    // Every model call of this run is a debate role's call with a prompt record, and an answer, except the new grading's
    // comparing judges, whose prompts no moment family builds: those, and only those, are passed over, by name.
    const withoutAFamily = await callsWithoutAMomentFamily(scenario.runId);
    expect(withoutAFamily.length).toBeGreaterThan(0);
    expect(exported.skipped).toEqual(withoutAFamily);
    expect(new Set(exported.moments.map((moment) => moment.role))).toEqual(new Set(DEBATE_ROLES));
    // Graded the new way: every moment was recorded under its length contract, and carries the words it was told.
    expectEveryMomentLengthed(exported.moments);
    expect(exported.moments.filter((moment) => moment.recorded === null).map((moment) => moment.source.callSiteKey))
      .toEqual([]);

    // (1) Each moment carries the fingerprint the GATEWAY recorded for its key's first prompt record. That
    //     is carry 1's sequence (the one that holds the first answer) because every key answered on its
    //     first sequence: no call of this scenario failed. Pinned here, so a scenario that adds a failure
    //     says why check (1) no longer applies.
    expect(scenario.calls.filter((call) => call.outcome !== "OK").map((call) => [call.call_site_key, call.outcome]))
      .toEqual([]);
    const firstAttempts = await database.pool.query<{ call_site_key: string; attempt_id: string }>(
      `SELECT DISTINCT ON (entry.call_site_key) entry.call_site_key, entry.attempt_id::text AS attempt_id
         FROM ledger.ledger_entry AS entry
        WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL'
          AND EXISTS (SELECT 1 FROM ledger.call_prompt AS prompt WHERE prompt.attempt_id = entry.attempt_id)
        ORDER BY entry.call_site_key, entry.sequence`,
      [scenario.runId]
    );
    const gatewayRecorded: Record<string, string> = {};
    for (const row of firstAttempts.rows) {
      if (withoutAFamily.some((skip) => skip.callSiteKey === row.call_site_key)) continue;
      const record = await readCallPrompt(database.pool, row.attempt_id);
      expect(record, row.call_site_key).not.toBeNull();
      gatewayRecorded[row.call_site_key] = record!.promptFingerprint;
    }
    expect(Object.fromEntries(exported.moments.map((moment) => [moment.source.callSiteKey, moment.recorded?.promptFingerprint])))
      .toEqual(gatewayRecorded);

    // (2) Replay sends that same prompt, for every role, the way the evaluator reads it: from an
    //     owner-only moment file. The relay records each request it receives and refuses it with a
    //     502, so no model answers: what is compared is the prompt alone, as it LEFT the gateway, and
    //     FAILED is the relay's refusal, never a refusal before the wire.
    const wire: string[] = [];
    const refusing = (async (_input: unknown, init?: { readonly body?: unknown }) => {
      wire.push(String(init?.body));
      return new Response(JSON.stringify({ error: "CLI_RELAY_FAILED" }), { status: 502 });
    }) as typeof fetch;
    const momentDirectory = await mkdtemp(join(tmpdir(), "a18-moments-"));
    try {
      for (const exportedMoment of exported.moments) {
        const momentPath = join(momentDirectory, momentFileNameFor(exportedMoment));
        await writePrivateJsonFile(momentPath, exportedMoment);
        const moment = await readMomentFile(momentPath);
        const offline = await captureMomentPacket(parseMomentBuilder(moment.builder, moment.role));
        wire.length = 0;
        const replayed = await replayMoment({
          moment,
          thinkingLevel: "DEFAULT_ONLY",
          bound: { maxAttempts: 1, tokenCeiling: 512, deadlineMs: 5_000 },
          endpoint: {
            providerRef: "replay:refusing", maker: "refusing-relay", tool: "claude", modelId: "refusing-model",
            baseUrl: "http://127.0.0.1:9/v1", bearerToken: "r".repeat(43), thinkingLevels: [], contextWindowTokens: null
          },
          fetchImplementation: refusing,
          sleepImplementation: async () => undefined
        });
        const onWire = JSON.parse(wire[0] ?? "{}") as { readonly messages?: readonly { readonly role: string; readonly content: string }[] };
        expect({
          key: moment.source.callSiteKey,
          requests: wire.length,
          onWire: canonicalPromptFingerprint(onWire.messages ?? []),
          offline: canonicalPromptFingerprint(offline.messages),
          sent: replayed.promptFingerprint,
          same: replayed.fingerprintMatchesRecorded,
          outcome: replayed.outcome
        }).toEqual({
          key: exportedMoment.source.callSiteKey,
          requests: 1,
          onWire: exportedMoment.recorded?.promptFingerprint,
          offline: exportedMoment.recorded?.promptFingerprint,
          sent: exportedMoment.recorded?.promptFingerprint,
          same: true,
          outcome: "FAILED"
        });
      }
    } finally {
      await rm(momentDirectory, { recursive: true, force: true });
    }
  });
});
