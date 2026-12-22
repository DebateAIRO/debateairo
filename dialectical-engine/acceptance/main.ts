import { pathToFileURL } from "node:url";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Pool } from "pg";
import {
  askModelPickerSettings,buildApi,PostgresAskApplication,type Dispatcher
} from "@debateai/api";
import type { AuthenticatedSession, SessionApplication } from "../apps/api/src/sessions.js";
import {
  createTerminalActivationEvaluator,
  WorkItemRepository,
  type TerminalCompletionDeclaration
} from "@debateai/battery";
import {
  contentCipherFor,
  createPool,
  configureContentEncryption,
  crossAccount,
  PostgresSessionRepository,
  ProviderProbeRepository,
  RunRepository,
  type AuthSourceContext,
  type CompletionActivationResolution
} from "@debateai/db";
import {
  ContentCipher,
  generateDek,
  hashToken,
  MemoryRunContentKeyStore,
  type AuditContextHasher,
  type KeyDestroyResult,
  type ReadableUserDekStore
} from "@debateai/crypto";
import { TypedDomainError, type RiskTier } from "@debateai/kernel";
import {
  engineSettingsOf,
  engineVersionPolicyStartValues,
  lengthGuidancePolicyStartValues,
  readBundledModelScorecard,
  readEngineVersion,
  resolveEffectiveRiskTier,
  resolveLengthGuidance,
  type ModelScorecardReadResult
} from "@debateai/register";
import {
  RUNNER_MAX_RECOMPOSE,
  createPostgresProviderGateway,
  WalkingSkeletonRunner,
  type RunnerExecutionResult
} from "@debateai/runner";
import { engineContractHash } from "../apps/runner/src/engine-contracts.js";
import { announceAbsentMakers, type AbsentMaker } from "./absent-makers.js";
import { startClaudeRelay, type ClaudeRelayHandle } from "./claude-relay.js";
import {
  probeRelay,
  resolveFreshDiscovery,
  toDiscoveredPanel,
  type DiscoveredProvider
} from "./discovery.js";
import { startGrokRelay, type GrokRelayHandle } from "./grok-relay.js";
import type { CommandSpec } from "./relay-core.js";
import { assertRelayRuntime } from "./relay-deployment-guard.js";
import {
  ACCEPTANCE_REGISTER_SOURCE_REF, ACCEPTANCE_REGISTER_VERSION, ACCEPTANCE_RELEASE_KEY
} from "./seed-register.js";
import {
  computeAcceptanceStructuralCeiling,
  readAcceptanceRuntimePolicy,
  readOptionalScoringOperator,
  type AcceptanceRuntimePolicy
} from "./runtime-policy.js";

const environmentSchema = z.object({
  DATABASE_URL: z.string().url(),
  API_HOST: z.string().min(1),
  API_PORT: z.coerce.number().int().positive().max(65_535),
  STRANGER_SAMPLE_RATE: z.coerce.number().min(0).max(1),
  BATTERY_VERSION: z.string().min(1),
  SETTLEMENT_WATCH_HANDLE: z.string().min(1),
  MODEL_BASE_URL: z.string().url()
}).strict();

const ceremonyEnvironmentSchema = z.object({
  ACCEPTANCE_DB_PORT: z.coerce.number().int().positive().max(65_535),
  ACCEPTANCE_API_HOST: z.string().min(1),
  ACCEPTANCE_API_PORT: z.coerce.number().int().positive().max(65_535),
  ACCEPTANCE_SHIM_PORT: z.coerce.number().int().positive().max(65_535),
  ACCEPTANCE_GROK_RELAY_PORT: z.coerce.number().int().positive().max(65_535),
  ACCEPTANCE_STRANGER_SAMPLE_RATE: z.coerce.number().min(0).max(1),
  ACCEPTANCE_BATTERY_VERSION: z.string().min(1),
  ACCEPTANCE_SETTLEMENT_WATCH_HANDLE: z.string().min(1)
}).strict();

export type AcceptanceEnvironment = z.infer<typeof environmentSchema>;
export type AcceptanceCeremonyEnvironment = z.infer<typeof ceremonyEnvironmentSchema>;

const environmentKeys = Object.keys(environmentSchema.shape);

export function loadAcceptanceEnvironment(source: NodeJS.ProcessEnv = process.env): AcceptanceEnvironment {
  return environmentSchema.parse(Object.fromEntries(environmentKeys.map((key) => [key, source[key]])));
}

export function loadAcceptanceCeremonyEnvironment(
  source: NodeJS.ProcessEnv = process.env
): AcceptanceCeremonyEnvironment {
  const keys = Object.keys(ceremonyEnvironmentSchema.shape);
  return ceremonyEnvironmentSchema.parse(Object.fromEntries(keys.map((key) => [key, source[key]])));
}

export interface AcceptanceWorkExecutor {
  executeWorkItem(workItemId: string): Promise<RunnerExecutionResult>;
}

export interface AcceptanceFailureRecorder {
  recordTerminalFailure(input: {
    readonly runId: string;
    readonly workItemId: string;
    readonly reason: string;
  }): Promise<boolean>;
}

function acceptanceFailureReason(error: unknown): string {
  return error instanceof TypedDomainError
    ? `ACCEPTANCE_EXECUTION_FAILED:${error.code}`
    : "ACCEPTANCE_EXECUTION_FAILED:UNEXPECTED_ERROR";
}

/** The acceptance runner's worker id: the runner claims under it, and its failure recorder writes under that claim. */
export const ACCEPTANCE_WORKER_ID = "acceptance:walking-skeleton";

/** The engine row the acceptance asks are admitted on: the code's own start values, as the local seeder seals them. */
const ACCEPTANCE_ENGINE_ROW = engineVersionPolicyStartValues();

/**
 * Side-by-side spec §3 (plan B D2): the acceptance runner's failures are recorded while it still holds its own live
 * claim, so the recorder's repository is told the runner's worker id, and the release key the runner claims under and
 * the ask stamps every acceptance run with (ACCEPTANCE_RELEASE_KEY, B16).
 */
export function acceptanceFailureRecorder(pool: Pool): AcceptanceFailureRecorder {
  return new WorkItemRepository(pool, { releaseKey: ACCEPTANCE_RELEASE_KEY, workerId: ACCEPTANCE_WORKER_ID });
}

export class AcceptanceDispatcher implements Dispatcher {
  constructor(
    private readonly runner: AcceptanceWorkExecutor,
    private readonly failures: AcceptanceFailureRecorder
  ) {}

  async dispatch(input: { readonly runId: string; readonly workItemId: string }): Promise<void> {
    // The acceptance API keeps the same non-blocking 202 contract as Hatchet's
    // runNoWait adapter. The database queue remains the source of record (P11).
    setImmediate(() => {
      void this.runner.executeWorkItem(input.workItemId).catch(async (error: unknown) => {
        const recorded = await this.failures.recordTerminalFailure({
          ...input,
          reason: acceptanceFailureReason(error)
        });
        if (!recorded) {
          process.stderr.write("ACCEPTANCE_FAILURE_STATE_NOT_RECORDED\n");
        }
      }).catch(() => {
          process.stderr.write("ACCEPTANCE_FAILURE_STATE_PERSIST_FAILED\n");
      });
    });
  }
}

export interface AcceptanceRuntime {
  readonly api: ReturnType<typeof buildApi>;
  readonly runner: WalkingSkeletonRunner;
  readonly serviceSession: AcceptanceServiceSession;
}

export interface AcceptanceServiceSession {
  readonly sessionToken: string;
  readonly csrfToken: string;
  readonly userAgent: string;
}

export function acceptanceServiceRequestHeaders(
  serviceSession: AcceptanceServiceSession,
  origin: string,
  mutating: boolean
): Readonly<Record<string, string>> {
  return Object.freeze({
    cookie: `__Host-debateai-session=${serviceSession.sessionToken}; __Host-debateai-csrf=${serviceSession.csrfToken}`,
    "user-agent": serviceSession.userAgent,
    ...(mutating ? { origin, "x-csrf-token": serviceSession.csrfToken } : {})
  });
}

const SERVICE_CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const ACCEPTANCE_SERVICE_USER_AGENT = "DebateAI-Acceptance-Service/1";

export class AcceptanceUserDekStore implements ReadableUserDekStore {
  readonly #keys = new Map<string, Buffer>();

  async store(userId: string, dek: Uint8Array): Promise<void> {
    if (this.#keys.has(userId)) throw new TypeError("ACCEPTANCE_USER_DEK_EXISTS");
    this.#keys.set(userId, Buffer.from(dek));
  }

  async load(userId: string): Promise<Buffer> {
    const key = this.#keys.get(userId);
    if (key === undefined) throw new TypeError("ACCEPTANCE_USER_DEK_UNRESOLVED");
    return Buffer.from(key);
  }

  async exists(userId: string): Promise<boolean> {
    return this.#keys.has(userId);
  }

  async destroy(userId: string): Promise<KeyDestroyResult> {
    const key = this.#keys.get(userId);
    if (key === undefined) return "ALREADY_ABSENT";
    key.fill(0);
    this.#keys.delete(userId);
    return "DESTROYED";
  }
}

const acceptanceContentStores = new WeakMap<Pool, AcceptanceUserDekStore>();

/**
 * The user key store behind `pool`'s content cipher, configured on the first call for `pool`. A debate's owner is
 * resolved as apps/api/src/main.ts's run key store resolves it (X18h): on a pool with a cross-account target (the API's
 * runtime login) through that target, the system login; on any other pool on the pool itself.
 */
export function acceptanceContentStore(pool: Pool): AcceptanceUserDekStore {
  const existing = acceptanceContentStores.get(pool);
  if (existing !== undefined) return existing;
  const users = new AcceptanceUserDekStore();
  const runs = new MemoryRunContentKeyStore(users, async (ownerRef) => {
    const resolved = await crossAccount("X18h", () => pool.query<{ user_id: string }>(
      `SELECT user_id FROM identity."user"
       WHERE owner_ref=$1 AND state='active'`,
      [ownerRef]
    ));
    const userId = resolved.rows[0]?.user_id;
    if (userId === undefined) throw new TypeError("ACCEPTANCE_OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(pool, new ContentCipher(runs));
  acceptanceContentStores.set(pool, users);
  return users;
}

/** Gives `to` the content cipher `from` carries, unless `to` already has one, so both read the same encrypted debates. */
function shareAcceptanceContentCipher(from: Pool, to: Pool): void {
  const cipher = contentCipherFor(from);
  if (cipher !== undefined && contentCipherFor(to) === undefined) configureContentEncryption(to, cipher);
}

/**
 * Upload check Task 8: the API's own pools, the fields of apps/api/src/main.ts's pools that the acceptance API uses (a
 * test hands them from tests/support/rls-logins.ts's apiTestPools, which builds them as main.ts does, with the T1 pools'
 * cross-account targets).
 */
export interface AcceptanceApiPools {
  /** main.ts:338 `pool`: the ask application, its probes, its content cipher (main.ts:536, :959, :1113). */
  readonly runtime: Pool;
  /** main.ts:339 `authorizationPool`: the session repository (main.ts:998). */
  readonly authorization: Pool;
  /** main.ts:345 `contentProvisionPool`: the ask application's run provision pool (main.ts:1139). */
  readonly contentProvision: Pool;
  /** main.ts:349-350: the two ask admission pools (main.ts:1139-1141). */
  readonly serverAskAdmission: Pool;
  readonly legacyAskAdmission: Pool;
}

/**
 * The given ask admission pools when they are separate from each other and from the runtime and provision pools, as
 * PostgresAskApplication requires (ASK_ADMISSION_DATABASE_POOLS_MUST_BE_SEPARATE); otherwise (no pools given, or a test
 * with DEBATEAI_TEST_API_LOGINS=0, whose every field is the superuser pool) undefined, and the runtime makes its own.
 */
function separateAskAdmissionPools(pools: AcceptanceApiPools | undefined): Readonly<{ server: Pool; legacy: Pool }> | undefined {
  if (pools === undefined) return undefined;
  const { runtime, contentProvision, serverAskAdmission: server, legacyAskAdmission: legacy } = pools;
  return [server, legacy].some((admission) => admission === runtime || admission === contentProvision) || server === legacy
    ? undefined : Object.freeze({ server, legacy });
}

function acceptanceBindingHash(bindingKey: Uint8Array, source: AuthSourceContext): string {
  const userAgent = typeof source?.userAgent === "string" && source.userAgent.trim() !== ""
    ? source.userAgent.trim().slice(0, 256) : "unknown";
  return `sha256:${createHmac("sha256", bindingKey)
    .update("debateai:session-user-agent:v1\0", "utf8")
    .update(userAgent, "utf8").digest("hex")}`;
}

function exactHashEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.byteLength === rightBytes.byteLength && timingSafeEqual(leftBytes, rightBytes);
}

function derivedServiceToken(serviceCredential: string, purpose: string): string {
  return createHmac("sha256", serviceCredential)
    .update(`debateai:acceptance-service:${purpose}:v1\0`, "utf8")
    .update(randomUUID(), "utf8")
    .digest("base64url");
}

/**
 * Seeds the service account and its session on `pool` (outside any request) and returns the session application the
 * API authenticates with, whose repository reads on `sessionPool`: the API's authorization pool when a test hands one
 * (apps/api/src/main.ts:998), `pool` otherwise.
 */
export async function createAcceptanceServiceSession(
  pool: Pool,
  serviceCredential: string,
  userDeks: AcceptanceUserDekStore,
  sessionPool: Pool = pool
): Promise<Readonly<{
  application: SessionApplication;
  credentials: AcceptanceServiceSession;
  principal: Readonly<{ userId:string;ownerRef:string;sessionId:string }>;
  close(): Promise<void>;
}>> {
  if (!SERVICE_CREDENTIAL_PATTERN.test(serviceCredential)) {
    throw new TypeError("ACCEPTANCE_SERVICE_CREDENTIAL_INVALID");
  }
  const bindingKey = createHmac("sha256", serviceCredential)
    .update("debateai:acceptance-service:binding-key:v1", "utf8").digest();
  const sessionToken = derivedServiceToken(serviceCredential, "session");
  const csrfToken = derivedServiceToken(serviceCredential, "csrf");
  const userId = randomUUID();
  const ownerRef = randomUUID();
  const auditToken = randomUUID();
  const sessionId = randomUUID();
  const now = new Date();
  const bindingHash = acceptanceBindingHash(bindingKey, {
    ip: "127.0.0.1",
    userAgent: ACCEPTANCE_SERVICE_USER_AGENT,
    requestId: "acceptance-service-bootstrap"
  });
  await pool.query(`
    INSERT INTO identity."user" (
      user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
      phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,
      adult_affirmed_at,created_at
    ) VALUES ($1,$2,$3::jsonb,$3::jsonb,NULL,$4,$5,$6,$7,'active',$8,$8)
  `, [
    userId,
    createHash("sha256").update(`acceptance-service:${userId}`, "utf8").digest(),
    JSON.stringify({ kind: "acceptance-service-non-address" }),
    "acceptance-service-credential-not-login-capable",
    `acceptance-service-${userId}`,
    auditToken,
    ownerRef,
    now
  ]);
  await pool.query(`
    INSERT INTO identity.session (
      session_id,user_id,token_hash,csrf_token_hash,binding_context,
      created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at,revoked_at
    ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$6,$7,$8,$6,NULL)
  `, [
    sessionId,userId,hashToken("session", sessionToken),hashToken("csrf", csrfToken),
    JSON.stringify({ user_agent_hash: bindingHash }),now,
    new Date(now.getTime() + 14 * 24 * 60 * 60 * 1_000),
    new Date(now.getTime() + 30 * 24 * 60 * 60 * 1_000)
  ]);
  const userDek = generateDek();
  try {
    await userDeks.store(userId, userDek);
  } finally {
    userDek.fill(0);
  }
  const unavailableAuditContext = Object.freeze({
    hashSourceIp: async () => { throw new Error("ACCEPTANCE_SERVICE_AUDIT_PATH_UNAVAILABLE"); },
    hashUserAgent: async () => { throw new Error("ACCEPTANCE_SERVICE_AUDIT_PATH_UNAVAILABLE"); }
  }) as unknown as AuditContextHasher;
  const repository = new PostgresSessionRepository(sessionPool, unavailableAuditContext);
  const unsupported = (): never => { throw new Error("ACCEPTANCE_SERVICE_SESSION_OPERATION_UNSUPPORTED"); };
  const application: SessionApplication = Object.freeze({
    async authenticate(presented: string, _source: AuthSourceContext): Promise<AuthenticatedSession | null> {
      if (!SERVICE_CREDENTIAL_PATTERN.test(presented)) return null;
      const tokenHash = hashToken("session", presented);
      const record = await repository.authenticateSession({
        tokenHash,
        occurredAt: new Date(),
        idleExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1_000)
      });
      return record === null ? null : Object.freeze({
        session: Object.freeze({
          asker_id: `owner:${record.ownerRef}`,
          session_id: record.sessionId,
          caller_scope: "ASKER" as const,
          ownership_provenance: "server_session" as const,
          provisional_identity_model: false as const
        }),
        userId: record.userId,
        ownerRef: record.ownerRef,
        tokenHash,
        csrfTokenHash: record.csrfTokenHash,
        authKind: "cookie" as const
      });
    },
    verifyCsrf(authenticated: AuthenticatedSession, suppliedToken: string): boolean {
      if (!SERVICE_CREDENTIAL_PATTERN.test(suppliedToken)) return false;
      return exactHashEqual(hashToken("csrf", suppliedToken), authenticated.csrfTokenHash);
    },
    beginLogin: async () => unsupported(),
    completeLogin: async () => unsupported(),
    logout: async () => unsupported(),
    listSessions: async () => unsupported(),
    revokeSession: async () => unsupported(),
    revokeAllSessions: async () => unsupported(),
    stepUp: async () => unsupported()
  });
  return Object.freeze({
    application,
    credentials: Object.freeze({ sessionToken, csrfToken, userAgent: ACCEPTANCE_SERVICE_USER_AGENT }),
    principal:Object.freeze({ userId,ownerRef,sessionId }),
    close: async () => { await userDeks.destroy(userId); }
  });
}

/**
 * A non-primary maker's live relay endpoint after its startup handshake. The
 * model id is the one the CLI itself reported (DR-143(2)). DR-143 clause 1
 * makes the more-than-one-maker requirement run-level fair-debate law,
 * enforced on the acceptance debate at this composition root.
 */
export interface AcceptanceMakerRelay {
  readonly providerRef: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly authorizationHeader: string;
}

/**
 * The DR-135 refusing evaluator — the OUTERMOST fallback (DR-139 ruling 2).
 * The live acceptance path now wires the real DR-139 terminal evaluator
 * (createTerminalActivationEvaluator); this function resolves NOTHING and
 * stays available for any wiring that must fail closed instead.
 */
export async function resolveAcceptanceTerminalActivations(input: {
  readonly runId: string;
  readonly waitingRows: readonly string[];
  readonly completion?: TerminalCompletionDeclaration;
}): Promise<readonly CompletionActivationResolution[]> {
  if (input.waitingRows.length > 0) {
    throw new TypedDomainError(
      "ACCEPTANCE_TERMINAL_WAIT_ROWS_UNRESOLVED",
      `DR-135 refusing evaluator: run ${input.runId} retains terminal WAIT rows ${input.waitingRows.join(",")}`
    );
  }
  return Object.freeze([]);
}

export function resolveAcceptanceRisk(
  askerRiskTier: RiskTier,
  askerProvenanceRef: string,
  deploymentRiskTier: RiskTier
): ReturnType<typeof resolveEffectiveRiskTier> {
  return resolveEffectiveRiskTier({
    askerTier: askerRiskTier,
    askerProvenanceRef,
    policyLevels: {
      parent: {},
      run: {},
      deployment: { riskTier: deploymentRiskTier }
    }
  });
}

export async function createAcceptanceRuntime(input: {
  readonly pool: Pool;
  /**
   * Upload check Task 6: the runner's own pool, when a test gives it one (tests/support/rls-logins.ts, runnerTestPool:
   * the production runner login in login mode). The runner, its model gateways, its hold and failure records and its
   * closing evaluator use it, as on the server, where the runner has its own login. Absent: `pool`, as before.
   */
  readonly runnerPool?: Pool | undefined;
  /**
   * Upload check Task 8: the API's own pools, when a test gives them (tests/support/rls-logins.ts, apiTestPools: the
   * product's API logins in login mode). Every piece the API's requests reach uses the pool apps/api/src/main.ts gives
   * it (AcceptanceApiPools). `pool` keeps the boot reads, the seeding and the boot probe records, outside any request.
   * Absent: every piece on `pool`, as before.
   */
  readonly apiPools?: AcceptanceApiPools | undefined;
  readonly environment: AcceptanceEnvironment;
  readonly makerRelays: readonly AcceptanceMakerRelay[];
  readonly serviceCredential:string;
  /**
   * A20: the scorecard this runtime's admission runs under. Default: the bundled
   * public file, exactly as the local API reads it. A test that must not depend
   * on the checked-in file injects one (or `{ state: "ABSENT" }`).
   */
  readonly modelScorecard?: ModelScorecardReadResult;
  readonly testOnlyTerminalEvaluator?: (input: {
    readonly runId: string;
    readonly waitingRows: readonly string[];
    readonly completion: TerminalCompletionDeclaration;
  }) => Promise<readonly CompletionActivationResolution[]>;
}): Promise<AcceptanceRuntime> {
  if (input.testOnlyTerminalEvaluator !== undefined && process.env.NODE_ENV !== "test") {
    throw new Error("TEST_ONLY_TERMINAL_EVALUATOR_FORBIDDEN");
  }
  const policy = await readAcceptanceRuntimePolicy(input.pool);
  const modelScorecard = input.modelScorecard ?? await readBundledModelScorecard(await readEngineVersion());
  const scoringOperator = await readOptionalScoringOperator(input.pool);
  const runnerPool = input.runnerPool ?? input.pool;
  // The API's runtime pool (main.ts:338) carries the content cipher (main.ts:959); the runner and `pool`'s read-backs
  // read and write the same encrypted debates, so they get the same cipher.
  const apiPool = input.apiPools?.runtime ?? input.pool;
  const userDeks = acceptanceContentStore(apiPool);
  for (const other of [runnerPool, input.pool]) shareAcceptanceContentCipher(apiPool, other);
  const runRepository = new RunRepository(runnerPool);
  const relaysByProviderRef = new Map(input.makerRelays.map((relay) => [relay.providerRef, relay]));
  const discoveredProviders = policy.providers.flatMap((configured) => {
    const relay = relaysByProviderRef.get(configured.providerRef);
    return relay === undefined ? [] : [{ configured, relay }];
  });
  const primary = discoveredProviders[0];
  if (primary === undefined) throw new Error("ACCEPTANCE_PRIMARY_PROVIDER_UNRESOLVED");
  const primaryProviderPolicy = primary.configured;
  const additionalProviders = discoveredProviders.slice(1).map(({ configured, relay }) => {
    return Object.freeze({
      gateway: createPostgresProviderGateway(runnerPool, {
        endpoint: `${relay.baseUrl}/v1`,
        model: relay.model,
        maker: configured.maker,
        authorizationHeader: relay.authorizationHeader
      }),
      providerRef: configured.providerRef,
      maker: configured.maker
    });
  });
  // The walking-skeleton judge/composer/conformance chain stays on the OpenAI
  // (codex) provider; FAIR-01 (DR-140(b)) adds the Anthropic relay as the
  // debate's SECOND maker — it runs the critic leg, so the counter-position
  // in the answer graph is genuinely independent of the position's maker.
  const provider = createPostgresProviderGateway(runnerPool, {
    endpoint: `${primary.relay.baseUrl}/v1`,
    model: primary.relay.model,
    maker: primaryProviderPolicy.maker,
    authorizationHeader: primary.relay.authorizationHeader
  });
  const longestDeadline = Math.max(
    policy.bounds.JUDGE.deadlineMs,
    policy.bounds.COMPOSER.deadlineMs,
    policy.bounds.CONFORMANCE.deadlineMs
  );
  // The engine's added calls are part of every run's attempts: priced for every configured maker, the most there can be.
  // The engine member rides only beside the length member (its numbers do not change the attempts).
  const maximumRunAttempts = computeAcceptanceStructuralCeiling(policy, policy.providers.length, 5, 1, {
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "free", answerLength: "standard" }),
    engine: engineSettingsOf(ACCEPTANCE_ENGINE_ROW, { makers: policy.providers.length, mapOpening: false })
  }).max_model_attempts;
  // The ask's discovery reads and records probes inside the request, on the API's runtime pool (main.ts:536).
  const probes = new ProviderProbeRepository(apiPool);
  const runner = new WalkingSkeletonRunner(runnerPool, provider, {
    workerId: ACCEPTANCE_WORKER_ID,
    // Side-by-side spec §3 (B16): it claims only runs stamped with the key the ask below stamps them with.
    releaseKey: ACCEPTANCE_RELEASE_KEY,
    claimMs: longestDeadline * maximumRunAttempts
      + policy.runDeathPolicy.cooldownMs * policy.runDeathPolicy.maxCooldownHoldsPerRun,
    claimMarginMs: 0,
    judgeBound: policy.bounds.JUDGE,
    runDeathPolicy: policy.runDeathPolicy,
    hiddenNodeScoreThreshold: policy.hiddenNodeScoreThreshold,
    holdRecorder: {
      countCooldownHolds: (runId) => runRepository.countCooldownHolds(runId),
      record: (event) => runRepository.recordRunLifecycleEvent({
        runId: event.runId,
        kind: event.kind,
        value: {
          // The DB repository persists this payload as JSON; its legacy union is
          // intentionally narrower than the runner's DR-184 halt vocabulary.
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
    },
    providerRef: primaryProviderPolicy.providerRef,
    maker: primaryProviderPolicy.maker,
    // The new grading's seal: this code's own engine contracts, as the runner's boot reads them from a version's rows.
    engine: Object.freeze({ engineContractHash: engineContractHash() }),
    judgeContractHash: policy.hashes.judge,
    composerContractHash: policy.hashes.composer,
    conformanceContractHash: policy.hashes.conformance,
    propagationContractHash: policy.hashes.propagation,
    serveContractHash: policy.hashes.serve,
    maxRecompose: RUNNER_MAX_RECOMPOSE,
    factBundleVersion: ACCEPTANCE_REGISTER_VERSION,
    judgementNumberKind: "base-probability",
    judgementProducer: "judgement:acceptance",
    propagationNumberKind: "propagated-probability",
    propagationProducer: "propagation:acceptance",
    compositionRow: policy.compositionRow,
    servePolicy: {
      compositionBudgets: policy.compositionBudgets,
      candidateConfidenceBand: "FULL",
      bandCeiling: policy.bandCeiling
    },
    judgementPolicy: {
      selectionRule: {
        kind: "MAXIMIZE_WEIGHTED_TAU",
        rowKey: "claimTypeCompositionMap",
        registerVersion: ACCEPTANCE_REGISTER_VERSION,
        sourceRef: ACCEPTANCE_REGISTER_SOURCE_REF
      },
      earnedWeight: 1,
      judgeWeightVersion: "acceptance:single-judge:v1",
      reducerVersion: "acceptance:DR-133:v1"
    },
    // S2-2 / T3, S3-2/S5-1 / T7, S6-1 / T11, S6-2 / T9 (board F33 class): every
    // sealed T16 family the run reads is LOADED by `readAcceptanceRuntimePolicy`
    // — which checks all five against this deployment's own provenance — and
    // PASSED here whole. Nothing is read a second time and no value is restated
    // at this call site, exactly as the shipped dev entry point does it.
    //
    // Without the last of these lines the claim-time gate refuses every work
    // item and no statement is ever synthesized, which is what every acceptance
    // path that reached synthesis did before this lane.
    panelPolicy: policy.panelPolicy,
    stoppingPolicy: policy.stoppingPolicy,
    verdictLabelPolicy: policy.verdictLabelPolicy,
    synthesisRolePolicy: policy.synthesisRolePolicy,
    // FAIR-01 (DR-140(b)): the first non-primary maker retains the critique
    // leg for M=2 compatibility. Every further configured maker is carried by
    // additionalMakers; each artifact persists its maker/provider lineage.
    ...(additionalProviders[0] === undefined ? {} : { critique: {
      provider: additionalProviders[0].gateway,
      providerRef: additionalProviders[0].providerRef,
      maker: additionalProviders[0].maker
    } }),
    additionalMakers: additionalProviders.slice(1).map((configured) => ({
      provider: configured.gateway,
      providerRef: configured.providerRef,
      maker: configured.maker
    })),
    claimTimeProbe: async (member) => {
      const relay = relaysByProviderRef.get(member.provider_ref);
      if (relay === undefined) {
        return { state: "ABSENT", modelId: null, failureCode: "CLAIM_GATEWAY_UNRESOLVED" };
      }
      try {
        const healthy = await probeRelay({ ...relay, maker: member.maker });
        return { state: "HEALTHY", modelId: healthy.modelId, failureCode: null };
      } catch (error) {
        return {
          state: "ABSENT",
          modelId: null,
          failureCode: error instanceof TypedDomainError ? error.code : "CLAIM_PROVIDER_PROBE_FAILED"
        };
      }
    },
    // DR-074: the raw deployment row when V has ruled it; absent ⇒ the runner
    // stops loudly before any claim or model call (AC-76 — never invented).
    ...(scoringOperator === undefined ? {} : { scoringOperator }),
    // TERM-01 (DR-139): the REAL recorded-facts terminal evaluator replaces
    // the DR-135 refusing evaluator on the live path. The refusing evaluator
    // (resolveAcceptanceTerminalActivations) remains the outermost fallback.
    resolveTerminalActivations: input.testOnlyTerminalEvaluator ?? createTerminalActivationEvaluator(runnerPool)
  });
  const dispatcher = new AcceptanceDispatcher(runner, acceptanceFailureRecorder(runnerPool));
  // The boot's own probe records are seeding, outside any request, on `pool`.
  const bootProbes = new ProviderProbeRepository(input.pool);
  for (const { configured, relay } of discoveredProviders) {
    await bootProbes.record({
      probeEvidenceRef: randomUUID(),
      providerRef: configured.providerRef,
      maker: configured.maker,
      state: "HEALTHY",
      modelId: relay.model,
      failureCode: null,
      probedAt: new Date()
    });
  }
  // The ask admission pools a test hands are the test's to end (tests/support/rls-logins.ts, endProvisionedRlsLogins);
  // the two made here, on `pool`'s own login, end with the API.
  const givenAskAdmissionPools = separateAskAdmissionPools(input.apiPools);
  const serverAskAdmissionPool=givenAskAdmissionPools?.server ?? createPool(input.environment.DATABASE_URL);
  const legacyAskAdmissionPool=givenAskAdmissionPools?.legacy ?? createPool(input.environment.DATABASE_URL);
  const endAskAdmissionPools = async (): Promise<void> => {
    if (givenAskAdmissionPools !== undefined) return;
    await Promise.allSettled([serverAskAdmissionPool.end(),legacyAskAdmissionPool.end()]);
  };
  if (givenAskAdmissionPools === undefined) {
    try {
      const principals=await Promise.all([
        input.pool,serverAskAdmissionPool,legacyAskAdmissionPool
      ].map(async (candidate) => (await candidate.query<{ principal:string }>(
        "SELECT current_user AS principal"
      )).rows[0]?.principal));
      if (principals.some((principal)=>principal===undefined)
        || new Set(principals).size!==1) {
        throw new TypeError("ACCEPTANCE_ASK_ADMISSION_DATABASE_ROLE_MISMATCH");
      }
    } catch (error) {
      await endAskAdmissionPools();
      throw error;
    }
  }
  let serviceSession: Awaited<ReturnType<typeof createAcceptanceServiceSession>> | null = null;
  try {
  // Seeded on `pool`; the API authenticates on its authorization pool (main.ts:998).
  const initializedSession=await createAcceptanceServiceSession(
    input.pool,input.serviceCredential,userDeks,input.apiPools?.authorization ?? input.pool
  );
  serviceSession=initializedSession;
  const application = acceptanceAskApplication({
    // main.ts:1113-1141: the runtime pool, the content provision pool and the two ask admission pools.
    pool: apiPool,
    runProvisionPool: input.apiPools?.contentProvision ?? input.pool,
    askAdmissionPools: Object.freeze({ server:serverAskAdmissionPool,legacy:legacyAskAdmissionPool }),
    dispatcher,
    environment: input.environment,
    policy,
    modelScorecard,
    probes,
    discoveredProviders
  });
  const api=buildApi({
    application,
    // A21 (owner decision O4): /new's yes/no, from the scorecard this runtime's picker runs on.
    modelScorecardInForce:modelScorecard.state==="VALID",
    sessions:initializedSession.application,
    allowedOrigin:`http://${input.environment.API_HOST}:${input.environment.API_PORT}`
  });
  api.addHook("onClose",async () => {
    await Promise.allSettled([endAskAdmissionPools(),initializedSession.close()]);
  });
  return Object.freeze({ api,runner,serviceSession:initializedSession.credentials });
  } catch (error) {
    await Promise.allSettled([
      endAskAdmissionPools(),
      ...(serviceSession === null ? [] : [serviceSession.close()])
    ]);
    throw error;
  }
}

/**
 * The ask application, wired as apps/api/src/main.ts:1113-1141 wires it: on `pool`, the API's runtime pool, with
 * `runProvisionPool` (main.ts's content provision pool) and the two ask admission pools.
 */
function acceptanceAskApplication(input: Readonly<{
  pool: Pool;
  runProvisionPool: Pool;
  askAdmissionPools: Readonly<{ server: Pool; legacy: Pool }>;
  dispatcher: Dispatcher;
  environment: AcceptanceEnvironment;
  policy: AcceptanceRuntimePolicy;
  modelScorecard: ModelScorecardReadResult;
  probes: ProviderProbeRepository;
  discoveredProviders: ReadonlyArray<Readonly<{
    configured: AcceptanceRuntimePolicy["providers"][number];
    relay: AcceptanceMakerRelay;
  }>>;
}>): PostgresAskApplication {
  const { dispatcher, policy, modelScorecard, probes, discoveredProviders } = input;
  return new PostgresAskApplication(input.pool, dispatcher, {
    strangerSampleRate: input.environment.STRANGER_SAMPLE_RATE,
    registerVersion: ACCEPTANCE_REGISTER_VERSION,
    // Side-by-side spec §1: every run is stamped, with the one acceptance key its runner above claims under (B16).
    releaseKey: ACCEPTANCE_RELEASE_KEY,
    // The new grading: the engine row in force and the length row it needs beside it, at the code's own start values (what
    // the local seeder seals). Without them every ask is refused (ENGINE_ROW_REQUIRED).
    engineVersionPolicy: ACCEPTANCE_ENGINE_ROW,
    lengthGuidancePolicy: lengthGuidancePolicyStartValues(),
    batteryVersion: input.environment.BATTERY_VERSION,
    settlementWatchHandle: input.environment.SETTLEMENT_WATCH_HANDLE,
    // A20: the same picker as the local API. The acceptance relays declare no
    // thinking levels, windows or prices, so only DEFAULT_ONLY candidates reach it.
    modelPicker: askModelPickerSettings({
      scorecard: modelScorecard,
      deploymentMode: "local",
      targets: [],
      perRunCeilingMicros: null,
      // Final review I3: the acceptance register's own sealed answer bounds.
      callTokenCeilings: {
        judge: policy.bounds.JUDGE.tokenCeiling,
        synthesizer: policy.synthesisRolePolicy.synthesizerBound.tokenCeiling,
        evaluator: policy.synthesisRolePolicy.evaluatorBound.tokenCeiling
      }
    }),
    resolveDiscoveredPanel: async () => {
      const latest = await probes.readLatest(policy.providers.map((provider) => provider.providerRef));
      const latestRecords: DiscoveredProvider[] = latest.map((record) => {
        if (record.state === "HEALTHY" && record.modelId !== null) return {
          probeEvidenceRef: record.probeEvidenceRef,
          providerRef: record.providerRef,
          maker: record.maker,
          state: "HEALTHY",
          modelId: record.modelId,
          probedAt: record.probedAt
        };
        if (record.state === "ABSENT" && record.failureCode !== null) return {
          probeEvidenceRef: record.probeEvidenceRef,
          providerRef: record.providerRef,
          maker: record.maker,
          state: "ABSENT",
          failureCode: record.failureCode,
          probedAt: record.probedAt
        };
        throw new TypedDomainError("PROVIDER_PROBE_RECORD_INVALID", record.providerRef);
      });
      const resolved = await resolveFreshDiscovery({
        targets: discoveredProviders.map(({ configured, relay }) => ({
          providerRef: configured.providerRef,
          maker: configured.maker,
          relay
        })),
        latestRecords,
        probeFreshnessMs: policy.panelDiscoveryPolicy.probeFreshnessMs,
        now: new Date(),
        probe: async (target): Promise<DiscoveredProvider> => {
          let observation: DiscoveredProvider;
          try {
            observation = await probeRelay({ ...target.relay, maker: target.maker });
          } catch (error) {
            observation = {
              probeEvidenceRef: randomUUID(),
              providerRef: target.providerRef,
              maker: target.maker,
              state: "ABSENT",
              failureCode: error instanceof TypedDomainError ? error.code : "PROVIDER_PROBE_FAILED",
              probedAt: new Date()
            };
          }
          await probes.record({
            probeEvidenceRef: observation.probeEvidenceRef,
            providerRef: observation.providerRef,
            maker: observation.maker,
            state: observation.state,
            modelId: observation.state === "HEALTHY" ? observation.modelId : null,
            failureCode: observation.state === "ABSENT" ? observation.failureCode : null,
            probedAt: observation.probedAt
          });
          return observation;
        }
      });
      return toDiscoveredPanel(resolved.panel);
    },
    // Every receipt carries the length numbers and the engine admission resolved for this ask (the API's own resolver's rule).
    resolveEnvelopeBasis: async (basis) =>
      computeAcceptanceStructuralCeiling(policy, basis.panelSize, Number(basis.depthParams.depth), basis.backupSequencesProvisioned,
        { length: basis.length, engine: basis.engine }),
    resolveRisk: (askerRiskTier, askerProvenanceRef) => resolveAcceptanceRisk(
      askerRiskTier,
      askerProvenanceRef,
      policy.riskTier
    )
  },undefined,input.runProvisionPool,input.askAdmissionPools);
}

export interface BootRelayOptions {
  readonly grokRelayPort: number;
  readonly timeoutMs: number;
  /** Test-only process seams, under the relays' own DR-115 law. */
  readonly testOnlyClaudeCommand?: CommandSpec;
  readonly testOnlyGrokCommand?: CommandSpec;
  /** Defaults to the process's stdout; injected only so a test can read the lines. */
  readonly emit?: (line: string) => void;
}

export interface BootRelays {
  readonly claudeRelay: ClaudeRelayHandle | null;
  readonly grokRelay: GrokRelayHandle | null;
  readonly absent: readonly AbsentMaker[];
}

/**
 * F-GROK-SANDBOX-PROFILE fix round 1 / F1. The standalone boot is the SECOND
 * entry path that starts the relays, and it used to map a rejected start to
 * `null` with no probe and no line — the maker simply vanished from
 * `makerRelays` and the API served without it. It now announces through the
 * same one announcer the ceremony uses, before anything is served.
 *
 * The refs are named here, never indexed out of the provider list: this path
 * starts TWO relays against a THREE-row configured provider set, so a
 * positional lookup would name `providers[0]` — OpenAI — for a failed claude.
 */
export async function startBootRelays(
  configuredProviders: readonly { readonly providerRef: string; readonly maker: string }[],
  options: BootRelayOptions
): Promise<BootRelays> {
  const relayStarts = await Promise.allSettled([
    startClaudeRelay({
      port: 0,
      timeoutMs: options.timeoutMs,
      ...(options.testOnlyClaudeCommand === undefined
        ? {}
        : { testOnlyCommand: options.testOnlyClaudeCommand })
    }),
    startGrokRelay({
      port: options.grokRelayPort,
      timeoutMs: options.timeoutMs,
      ...(options.testOnlyGrokCommand === undefined
        ? {}
        : { testOnlyCommand: options.testOnlyGrokCommand })
    })
  ]);
  const namedStarts = (["acceptance:claude-cli", "acceptance:grok-cli"] as const)
    .flatMap((providerRef, index) => {
      const start = relayStarts[index];
      return start === undefined ? [] : [{ providerRef, start }];
    });
  const absent = options.emit === undefined
    ? announceAbsentMakers(namedStarts, configuredProviders)
    : announceAbsentMakers(namedStarts, configuredProviders, options.emit);
  return Object.freeze({
    claudeRelay: relayStarts[0]?.status === "fulfilled" ? relayStarts[0].value : null,
    grokRelay: relayStarts[1]?.status === "fulfilled" ? relayStarts[1].value : null,
    absent
  });
}

/**
 * The standalone boot. V-9(c): it starts the local mode's relays, so it refuses
 * the hosted deployment (relay-deployment-guard.ts) before it reads its settings,
 * opens the database or starts a CLI.
 */
export async function main(processEnvironment: NodeJS.ProcessEnv = process.env): Promise<void> {
  assertRelayRuntime(processEnvironment);
  const environment = loadAcceptanceEnvironment(processEnvironment);
  const pool = createPool(environment.DATABASE_URL);
  // FAIR-01: the standalone boot starts the REAL Anthropic relay itself — the
  // startup handshake proves the claude CLI is alive and captures its honest
  // model id before the API accepts any ask (DR-143(3)).
  const policy = await readAcceptanceRuntimePolicy(pool);
  const grokRelayPort = z.coerce.number().int().positive().max(65_535).parse(processEnvironment.GROK_RELAY_PORT);
  const { claudeRelay, grokRelay } = await startBootRelays(policy.providers, {
    grokRelayPort,
    timeoutMs: policy.bounds.JUDGE.deadlineMs
  });
  const runtime = await createAcceptanceRuntime({
    pool,
    environment,
    serviceCredential:z.string().regex(SERVICE_CREDENTIAL_PATTERN)
      .parse(processEnvironment.ACCEPTANCE_SERVICE_CREDENTIAL),
    makerRelays: [
      ...(claudeRelay === null ? [] : [{
        providerRef: "acceptance:claude-cli",baseUrl: claudeRelay.baseUrl,model: claudeRelay.model,
        authorizationHeader:claudeRelay.authorizationHeader
      }]),
      ...(grokRelay === null ? [] : [{
        providerRef: "acceptance:grok-cli",baseUrl: grokRelay.baseUrl,model: grokRelay.model,
        authorizationHeader:grokRelay.authorizationHeader
      }])
    ]
  });
  runtime.api.addHook("onClose",async () => pool.end());
  await runtime.api.listen({ host: environment.API_HOST, port: environment.API_PORT });
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
