import { withMailLocale } from '../../packages/db/src/mail-locale.js';
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import {
  ContentCipher,
  FilePublicationKeyStore,
  MemoryRunContentKeyStore,
  MemoryPublicationKeyStore,
  PublicationCipher,
  generateDek,
  hashToken,
  loadKek,
  verifyChain,
  type AuditContextHasher,
  type ChainedAuditEvent,
  type CryptoEnvelope,
  type ReadableUserDekStore,
  type RunContentKeyStore
} from "../../packages/crypto/src/index.js";
import {
  assertPublicationCleanupDatabaseRole,
  assertPublicationDatabaseRoleSeparation,
  AccountErasureCoordinator,
  configureContentEncryption,
  createPool,
  PostgresAccountErasureRepository,
  PostgresPublicPageRepository,
  PostgresPublicTreeRepository,
  PostgresSessionRepository,
  PostgresPublicationRepository,
  PostgresSupportShredRepository,
  RunRepository,
  migrate,
  prepareLeasedContentEncryptionForRun,
  routeLeaseBodyQueries,
  withRunContentLease,
  crossAccount,
  outsideRequestScope,
  requestScopeActive,
  runInRequestScope,
  type LoginIdentityRecord
} from "@debateai/db";
import {
  acquirePublicationContentLease,
  isDatabasePoolBusy,
  LEASE_LOCK_WAITS,
  withPublicationContentLease
} from "../../packages/db/src/index.js";
import { publicAdvicePieceOf } from "@debateai/contract";
import { publicEndGame } from "../support/public-end-game-fixture.js";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { apiTestPools, createSystemTwin, inAccountRequest, provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { buildApi as buildRouteApi } from "../../apps/api/src/index.js";
import { MadeByNewerReleaseError } from "../../apps/api/src/made-by-newer-release.js";
import { MemoryRepository } from "@debateai/memory";
import { buildApi, type AskApplication } from "@debateai/api";
import { createPublicEvaluatorConsumerWorker } from "../../apps/evaluator-worker/src/index.js";
import {
  PostgresEvaluatorConsumerRepository,
  type EvaluatorConsumerPublicSample,
  type EvaluatorProviderFamilyRow
} from "../../packages/evaluator/src/index.js";

const source = Object.freeze({ ip: "192.0.2.8", userAgent: "S8 Browser", requestId: "request:s8" });
const fakeAuditHasher = Object.freeze({
  hashSourceIp: async () => "11".repeat(32),
  hashUserAgent: async () => "22".repeat(32)
}) as unknown as AuditContextHasher;

type Identity = Readonly<{
  userId: string;
  ownerRef: string;
  auditToken: string;
  pseudonym: string;
  sessionId: string;
  sessionTokenHash: string;
  factorId: string;
  passwordHash: string;
}>;

let database: TestDatabase;
/** The dev logins apiTestPools provisioned (login mode only), ended after the suite. */
let apiLogins: RlsLogins | undefined;
let repository: PostgresPublicationRepository;
/** The pool `repository` runs on, for a test that needs a repository of its own. */
let runtimePool: Pool;
let cleanupRepository: PostgresPublicationRepository;
let publicationCipher: PublicationCipher;
let contentCipher: ContentCipher;
let runKeys: MemoryRunContentKeyStore;
const userDeks = new Map<string, Buffer>();
const userIdsByOwnerRef = new Map<string, string>();
/** Each createIdentity session's raw token, by session id and by the account's user id (PRD-N2). */
const sessionTokensBySession = new Map<string, string>();
const sessionTokensByUser = new Map<string, string>();

/**
 * The credential of the request a call stands for: the raw token of the session the call names (`sessionId`, or
 * `session.session_id`), else the token of the account it names (`userId`, or a user id passed as a plain argument —
 * the account a session id the file forged stands for); null when the call names no account of this file: a public
 * read, served inside an anonymous request.
 */
function requestCredentialOf(args: readonly unknown[]): string | null {
  for (const arg of args) {
    if (typeof arg === "string" && sessionTokensByUser.has(arg)) return sessionTokensByUser.get(arg)!;
    if (typeof arg !== "object" || arg === null) continue;
    const named = arg as Readonly<{ sessionId?: unknown; session?: Readonly<{ session_id?: unknown }>; userId?: unknown }>;
    for (const sessionId of [named.sessionId, named.session?.session_id]) {
      if (typeof sessionId === "string" && sessionTokensBySession.has(sessionId)) return sessionTokensBySession.get(sessionId)!;
    }
    if (typeof named.userId === "string" && sessionTokensByUser.has(named.userId)) return sessionTokensByUser.get(named.userId)!;
  }
  return null;
}

/**
 * Row-level security S01, PRD-N2 (t_283643c4): the product calls the publication repository and application on the
 * runtime pool inside a request — publish, unpublish, the grant preflight and the key provision inside the publisher's
 * own request (POST /v1/runs/{id}/publish, …/unpublish), the public reads inside an anonymous one (GET
 * /v1/public/debates…). So each method the file calls on them runs inside a request scope carrying the credential
 * `requestCredentialOf` names. In login mode the runtime pool then sends the call on its own T1 login with that
 * account's context, not to its system target. A call made while a scope is active (a repository call the application
 * makes inside a request) keeps that scope. In superuser mode the pool has no target and the scope changes nothing.
 */
function asRequests<T extends object>(target: T): T {
  return new Proxy(target, {
    get(object, property, receiver) {
      const value = Reflect.get(object, property, receiver) as unknown;
      if (typeof value !== "function") return value;
      const method = (value as (...args: unknown[]) => unknown).bind(object);
      return (...args: unknown[]) => requestScopeActive()
        ? method(...args)
        : inAccountRequest(requestCredentialOf(args), async () => method(...args));
    }
  });
}

const users: ReadableUserDekStore = Object.freeze({
  async store(userId: string, dek: Uint8Array): Promise<void> {
    userDeks.set(userId, Buffer.from(dek));
  },
  async load(userId: string): Promise<Buffer> {
    const dek = userDeks.get(userId);
    if (dek === undefined) throw new Error("USER_DEK_UNRESOLVED");
    return Buffer.from(dek);
  },
  async exists(userId: string): Promise<boolean> {
    return userDeks.has(userId);
  },
  async destroy(userId: string): Promise<"DESTROYED" | "ALREADY_ABSENT"> {
    return userDeks.delete(userId) ? "DESTROYED" : "ALREADY_ABSENT";
  }
});

function poolWithHeldRuntimeClient(client: PoolClient): Pool {
  const borrowed = new Proxy(client, {
    get(target, property, receiver) {
      if (property === "release") return () => undefined;
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
  return {
    connect: async () => borrowed,
    query: (...args: Parameters<PoolClient["query"]>) => borrowed.query(...args)
  } as unknown as Pool;
}

function unconfiguredPool(pool: Pool): Pool {
  return new Proxy(pool, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

function hash(symbol: string): string {
  const hex = (symbol.codePointAt(0) ?? 0).toString(16).slice(-1);
  return `sha256:${hex.repeat(64)}`;
}

async function readAuditChain(): Promise<readonly ChainedAuditEvent[]> {
  const rows = await database.pool.query<{
    audit_id: string; prev_hash: Buffer | null; this_hash: Buffer;
    actor_ciphertext: null; actor_key_ref: string; event_type: string;
    target_type: string; target_id: string; occurred_at: Date;
    source_context: Record<string, unknown>; decision: string;
    success: boolean; justification: string | null; depth: number;
  }>(`
    WITH RECURSIVE chain AS (
      SELECT audit.*,1 AS depth
      FROM identity.audit_event AS audit WHERE audit.prev_hash IS NULL
      UNION ALL
      SELECT child.*,chain.depth+1
      FROM identity.audit_event AS child
      JOIN chain ON child.prev_hash=chain.this_hash
    )
    SELECT * FROM chain ORDER BY depth
  `);
  return Object.freeze(rows.rows.map((row) => Object.freeze({
    auditId: row.audit_id,
    actorCiphertext: row.actor_ciphertext,
    actorKeyRef: row.actor_key_ref,
    eventType: row.event_type,
    targetType: row.target_type,
    targetId: row.target_id,
    occurredAt: row.occurred_at,
    sourceContext: row.source_context,
    decision: row.decision,
    success: row.success,
    justification: row.justification,
    prevHash: row.prev_hash?.toString("hex") ?? null,
    thisHash: row.this_hash.toString("hex")
  })));
}

async function expectStillPending<T>(operation: Promise<T>): Promise<void> {
  const state = await Promise.race([
    operation.then(() => "settled" as const, () => "settled" as const),
    new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), 75))
  ]);
  expect(state).toBe("pending");
}

async function createIdentity(label: string): Promise<Identity> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  const auditToken = randomUUID();
  const pseudonym = `s8-${label}-${randomUUID()}`;
  const passwordHash = "test-password";
  await database.pool.query(`
    INSERT INTO identity."user" (
      user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
      phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,
      adult_affirmed_at,created_at
    ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password',$3,$4,$5,'active',now(),now())
  `, [userId, randomBytes(32), pseudonym, auditToken, ownerRef]);
  await users.store(userId, generateDek());
  userIdsByOwnerRef.set(ownerRef, userId);
  const factorId = randomUUID();
  await database.pool.query(`
    INSERT INTO identity.mfa_factor (
      mfa_factor_id,user_id,factor_type,secret_ciphertext,credential_id,public_key,
      state,created_at,verified_at,last_accepted_step
    ) VALUES ($1,$2,'totp','{}'::jsonb,NULL,NULL,'active',now(),now(),10)
  `, [factorId, userId]);
  const sessionId = randomUUID();
  // PRD-N2: a real raw token behind the stored hash, so a request scope can carry this session's credential.
  const sessionToken = randomBytes(32).toString("base64url");
  const sessionTokenHash = hashToken("session", sessionToken);
  sessionTokensBySession.set(sessionId, sessionToken);
  sessionTokensByUser.set(userId, sessionToken);
  const csrfTokenHash = `sha256:${randomBytes(32).toString("hex")}`;
  const now = new Date();
  await database.pool.query(`
    INSERT INTO identity.session (
      session_id,user_id,token_hash,csrf_token_hash,binding_context,
      created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at,revoked_at
    ) VALUES ($1,$2,$3,$4,'{}'::jsonb,$5,$5,$6,$7,$5,NULL)
  `, [
    sessionId,
    userId,
    sessionTokenHash,
    csrfTokenHash,
    now,
    new Date(now.getTime() + 3_600_000),
    new Date(now.getTime() + 7_200_000)
  ]);
  return Object.freeze({
    userId, ownerRef, auditToken, pseudonym, sessionId,
    sessionTokenHash, factorId, passwordHash
  });
}

async function createRun(
  identity: Identity,label: string,pool: Pool = database.pool,legacy=false
): Promise<string> {
  return new RunRepository(pool).startRun({
    questionLine: `S8 private question ${label}`,
    principal:legacy
      ? { kind:"legacy",legacyAskerId:`legacy-s8-${randomUUID()}` }
      : { kind: "server", userId: identity.userId, ownerRef: identity.ownerRef },
    sessionId: identity.sessionId,
    callerScope: "ASKER",
    asOf: new Date("2026-08-24T00:00:00.000Z"),
    askerRiskTier: "casual",
    effectiveRiskTier: "casual",
    tierSource: "ASKER",
    tierProvenanceRef: `s8:${label}`,
    compositionBudgetTier: "low",
    depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(1),
    strangerSampleRate: 1,
    envelopeBasis: { source: "s8-integration" },
    registerVersion: 1,
    batteryVersion: "s8-integration",
    batteryRows: []
  });
}

async function grant(
  identity: Identity,
  runId: string,
  action: "PUBLISH" | "UNPUBLISH",
  symbol: string,
  occurredAt: Date
): Promise<string> {
  // A complete-file run shares one database across every publication case.
  // Keep the human-readable symbol while making the one-use token unique so
  // earlier cases cannot collide with the global token_hash constraint.
  const token = `${symbol}-${randomUUID()}`;
  await database.pool.query(`
    INSERT INTO identity.step_up_grant (
      step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
      issued_at,expires_at,consumed_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL)
  `, [
    randomUUID(),
    hashToken("step-up-grant", token),
    identity.sessionId,
    identity.userId,
    action,
    runId,
    new Date(Date.now() - 1_000),
    new Date(Date.now() + 60_000)
  ]);
  return token;
}

async function encryptedSnapshot(
  publicationRef: string,
  runId: string,
  marker: string,
  // Engine redesign R2 (B12): the snapshot's terminal, label and floor; absent: today's SERVED / SUPPORTED, no floor.
  // NV-31 (g): `extra` adds top-level members this release does not know, so the public parse fails after decryption.
  shape: Readonly<{
    terminal?: string; verdict?: string | null; floor?: Readonly<Record<string, unknown>>;
    extra?: Readonly<Record<string, unknown>>;
  }> = {}
): Promise<CryptoEnvelope> {
  const provision = await database.pool.query<{
    user_id: string;
    owner_ref: string;
    session_id: string;
    token_hash: string;
  }>(`
    SELECT step_grant.user_id,identity_user.owner_ref,step_grant.session_id,
      step_grant.token_hash
    FROM identity.step_up_grant AS step_grant
    JOIN identity."user" AS identity_user ON identity_user.user_id=step_grant.user_id
    WHERE step_grant.action='PUBLISH' AND step_grant.target_run_id=$1
      AND step_grant.consumed_at IS NULL
    ORDER BY step_grant.issued_at DESC LIMIT 1
  `, [runId]);
  const candidate = provision.rows[0];
  if (candidate !== undefined) {
    await database.pool.query(
      "SELECT serve.prepare_publication_key_provision($1,$2,$3,$4,$5,$6)",
      [publicationRef,runId,candidate.user_id,candidate.owner_ref,
        candidate.session_id,candidate.token_hash]
    );
  }
  const prepared = await publicationCipher.create(publicationRef, runId);
  try {
    return prepared.encrypt({
      public_ref: publicationRef,
      author_pseudonym: `public-${marker}`,
      question: `public question ${marker}`,
      published_at: "2026-08-24T00:00:00.000Z",
      answer: {
        terminal: shape.terminal ?? "SERVED",
        verdict: shape.verdict === undefined ? "SUPPORTED" : shape.verdict,
        verdict_available: (shape.verdict === undefined ? "SUPPORTED" : shape.verdict) !== null,
        confidence_band: "moderate",
        summary_segments: [{ text: `public answer ${marker}` }],
        badges: [], residual_objections: [], reversal_point: "new evidence",
        as_of: "2026-08-24T00:00:00.000Z"
      },
      ...(shape.floor === undefined ? {} : { floor: shape.floor }),
      ...(shape.extra ?? {})
    });
  } finally {
    prepared.close();
  }
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  runKeys = new MemoryRunContentKeyStore(
    users,
    async (ownerRef) => {
      const userId = userIdsByOwnerRef.get(ownerRef);
      if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
      return userId;
    }
  );
  contentCipher = new ContentCipher(runKeys);
  configureContentEncryption(database.pool, contentCipher);
  // Row-level security S01, R21 (PLAN S5.2): the publication repository the API's publication routes use sits on the
  // runtime pool, as apps/api/src/main.ts builds it. In login mode that pool is a login pool of its own and carries the
  // same content cipher; in superuser mode it is database.pool. Seeding stays on database.pool.
  const pools = await apiTestPools(database, import.meta.url);
  if (pools.runtime !== database.pool) {
    apiLogins = await provisionRlsLogins(database);
    configureContentEncryption(pools.runtime, contentCipher);
  }
  runtimePool = pools.runtime;
  repository = asRequests(new PostgresPublicationRepository(pools.runtime, fakeAuditHasher));
  // main.ts hands PostgresPublicationApplication a second repository on publicationCleanupPool for the key cleanups
  // (claim/complete key cleanup and key provision cleanup); the file's direct cleanup calls use it too.
  cleanupRepository = new PostgresPublicationRepository(pools.publicationCleanup, fakeAuditHasher);
  publicationCipher = new PublicationCipher(
    new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xc8)))
  );
}, 120_000);

afterAll(async () => {
  await apiLogins?.end();
  await database?.stop();
});

describe("S8 publication on real PostgreSQL", () => {
  it("evaluates three current public snapshots after account erasure without private keys", async () => {
    const sampleRefs: { runId:string;publicationRef:string }[] = [];
    for (const ordinal of [1,2,3]) {
      const identity = await createIdentity(`evaluator-public-${ordinal}`);
      const runId = await createRun(identity,`evaluator-public-${ordinal}`);
      const publicationRef = randomUUID();
      const publishGrant = await grant(identity,runId,"PUBLISH",String(ordinal),new Date());
      expect(await repository.publish({
        runId,userId:identity.userId,ownerRef:identity.ownerRef,
        sessionId:identity.sessionId,grantTokenHash:hashToken("step-up-grant", publishGrant),
        occurredAt:new Date(),source,publicationRef,expectedPseudonym:identity.pseudonym,
        contentCiphertext:await encryptedSnapshot(
          publicationRef,runId,`evaluator-public-${ordinal}`
        )
      })).toBe(true);
      await database.pool.query(`
        INSERT INTO evaluator.observation (
          run_id,provider,model_id,model_version,domain_id,step,metric,value,outcome_json,
          truth_basis,source_kind,source_ref,derivation_version,provenance_json,
          observed_at,at_seq
        ) VALUES ($1,'source-provider','source-model','source-v1',NULL,'JUDGING',
          'public.sample.v1',0.75,NULL,'CONSENSUS','REDUCED_JUDGEMENT',$2,1,
          '{}'::jsonb,now(),ledger.allocate_sequence())
      `,[runId,`public-sample:${ordinal}`]);
      const erasureId = (await database.pool.query<{ erasure_id:string }>(`
        INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at)
        VALUES ($1,clock_timestamp()-interval '2 seconds',
          clock_timestamp()-interval '1 second') RETURNING erasure_id
      `,[identity.userId])).rows[0]!.erasure_id;
      const erasureRepository = new PostgresAccountErasureRepository(
        database.pool,fakeAuditHasher
      );
      const preview = (await erasureRepository.preview(erasureId))!;
      expect(await erasureRepository.prepare(
        erasureId,preview.runIds,preview.legacyRunIds,preview.publishedRunIds
      )).toBe("PREPARED");
      expect(await new AccountErasureCoordinator(
        erasureRepository,users,runKeys,publicationCipher,new PostgresSupportShredRepository(database.pool)
      ).execute(erasureId,source)).toBe("CLEANED");
      expect(await runKeys.exists(runId)).toBe(false);
      expect(await publicationCipher.exists(publicationRef)).toBe(true);
      sampleRefs.push({ runId,publicationRef });
    }

    const probe = (await database.pool.query<{ vllm_probe_id:string }>(`
      INSERT INTO evaluator.vllm_probe(
        provider_ref,state,started_at,finished_at,at_seq
      ) VALUES ('provider:evaluator-vllm','AVAILABLE',now(),now(),ledger.allocate_sequence())
      RETURNING vllm_probe_id
    `)).rows[0]!.vllm_probe_id;
    await database.pool.query(`
      INSERT INTO evaluator.vllm_catalog_model(vllm_probe_id,model_id,metadata_json,at_seq)
      VALUES ($1,'consumer:local','{}'::jsonb,ledger.allocate_sequence())
    `,[probe]);
    await database.pool.query(`
      INSERT INTO evaluator.consumer_selection(
        vllm_probe_id,model_id,selected_by,order_ref,selected_at,at_seq
      ) VALUES ($1,'consumer:local','developer','s10:public-evaluator',now(),
        ledger.allocate_sequence())
    `,[probe]);
    await database.pool.query(`
      INSERT INTO evaluator.profile_cell(
        provider,model_id,model_version,domain_id,step,metric,as_of,value,n,
        interval_lower,interval_upper,consensus_count,settlement_count,addon_count,
        basis,derivation_version,derivation_input,derivation_hash,strategy_row_key,
        strategy_register_version,strategy_source_ref,at_seq
      ) VALUES ('source-provider','source-model','source-v1',NULL,'JUDGING',
        'public.sample.v1',now(),0.75,3,0.5,1.0,3,0,0,'MEASURED_PROCESS',1,
        '[]'::jsonb,$1,'evaluatorProfileStrategy',1,'s10:public-evaluator',
        ledger.allocate_sequence())
    `,["8".repeat(64)]);
    const providerBodies:string[]=[];
    const providerResponses:string[]=[];
    let ordinal=0;
    const relay=createServer((request,response) => {
      const chunks:Buffer[]=[];
      request.on("data",(chunk:Buffer)=>chunks.push(chunk));
      request.on("end",()=>{
        providerBodies.push(Buffer.concat(chunks).toString("utf8"));
        ordinal+=1;
        response.setHeader("content-type","application/json");
        const providerResponse=JSON.stringify({
          id:`public-consumer-${ordinal}`,
          model:"consumer:local",choices:[{ message:{
            content:JSON.stringify(ordinal%2===1 ? {
              bias_pattern_name:"Public sample",
              capability_summary:"Content-free public aggregate",
              adjacent_domain_flags:[],
              echoed_prompt:"evaluator-public-1 PRIVATE_ECHO_MUST_NOT_PERSIST"
            } : {
              bias_pattern_name:"Public sample",
              capability_summary:"Content-free public aggregate",
              adjacent_domain_flags:[]
            })
          }}]
        });
        providerResponses.push(providerResponse);
        response.end(providerResponse);
      });
    });
    await new Promise<void>((resolve)=>relay.listen(0,"127.0.0.1",resolve));
    const relayAddress=relay.address();
    if (relayAddress===null || typeof relayAddress==="string") throw new Error("relay bind failed");
    const opened:string[]=[];
    const evaluatorFamily:EvaluatorProviderFamilyRow={
      rowKey:"evaluatorProviderFamily",registerVersion:1,sourceRef:"s10:public",
      value:{ kind:"EVALUATOR_PROVIDER_FAMILY",providerRef:"provider:evaluator-vllm",
        adapterKind:"vllm-openai-compatible-http",maker:"maker:evaluator-local-vllm",
        chatBaseUrl:`http://127.0.0.1:${relayAddress.port}/v1`,modelsPath:"/models",
        deadlineMs:250,source:"LOCAL_CONTAINER_NO_AUTH" }
    };
    const evaluatorDeployment={
      configuredProviders:[{ providerRef:"provider:product",maker:"maker:product" }]
    } as const;
    const worker=createPublicEvaluatorConsumerWorker({
      family:evaluatorFamily,deployment:evaluatorDeployment,model:"consumer:local",
      publicationCipher:{ open:async (publicationRef:string,runId:string)=>{
        opened.push(`${publicationRef}:${runId}`);
        return publicationCipher.open(publicationRef,runId);
      }}
    });
    const beforeProviderPersistence=(await database.pool.query<{
      raw_count:string;ledger_count:string;pipeline_count:string;
    }>(`SELECT
      (SELECT count(*)::text FROM ledger.raw_artifact) AS raw_count,
      (SELECT count(*)::text FROM ledger.ledger_entry) AS ledger_count,
      (SELECT count(*)::text FROM evaluator.pipeline_event) AS pipeline_count`)).rows[0]!;
    try {
      await expect(worker.runOnDemand({
        pool:database.pool,
        bound:{ maxAttempts:2,tokenCeiling:256,deadlineMs:250 }
      })).resolves.toMatchObject({ state:"REFRESHED",outputsInserted:1,failures:0 });
    } finally {
      await new Promise<void>((resolve,reject)=>relay.close((error)=>error?reject(error):resolve()));
    }
    expect(providerBodies).toHaveLength(6);
    expect(new Set(opened)).toEqual(new Set(sampleRefs.map(
      (sample)=>`${sample.publicationRef}:${sample.runId}`
    )));
    for (const { publicationRef } of sampleRefs) {
      expect(await repository.readPublic(publicationRef)).not.toBeNull();
    }
    const output = (await database.pool.query<{ summary:string;blinded_sample_refs:string[] }>(
      "SELECT summary,blinded_sample_refs FROM evaluator.consumer_output ORDER BY at_seq DESC LIMIT 1"
    )).rows[0]!;
    expect(JSON.parse(output.summary)).toEqual({
      kind:"PUBLIC_SAMPLE_AGGREGATE_V1",public_sample_count:3,
      profile_cell_count:1,rank_count:0
    });
    expect(output.blinded_sample_refs).toEqual([]);
    const afterProviderPersistence=(await database.pool.query<{
      raw_count:string;ledger_count:string;pipeline_count:string;
    }>(`SELECT
      (SELECT count(*)::text FROM ledger.raw_artifact) AS raw_count,
      (SELECT count(*)::text FROM ledger.ledger_entry) AS ledger_count,
      (SELECT count(*)::text FROM evaluator.pipeline_event) AS pipeline_count`)).rows[0]!;
    expect(afterProviderPersistence).toEqual(beforeProviderPersistence);
    expect(JSON.stringify(output)).not.toContain("PRIVATE_ECHO_MUST_NOT_PERSIST");
    expect(JSON.stringify(providerResponses)).toContain("PRIVATE_ECHO_MUST_NOT_PERSIST");
  },120_000);

  it("binds the public worker family and selected model before relay or aggregate persistence", async () => {
    const latest=async ():Promise<{ selectionId:string;probeId:string;modelId:string }>=>{
      const row=(await database.pool.query<{
        consumer_selection_id:string;vllm_probe_id:string;model_id:string;
      }>(`SELECT consumer_selection_id,vllm_probe_id,model_id
          FROM evaluator.consumer_selection ORDER BY at_seq DESC LIMIT 1`)).rows[0]!;
      return { selectionId:row.consumer_selection_id,probeId:row.vllm_probe_id,
        modelId:row.model_id };
    };
    const supersede=async (orderRef:string):Promise<void>=>{
      const prior=await latest();
      await database.pool.query(`
        INSERT INTO evaluator.consumer_selection(
          vllm_probe_id,model_id,selected_by,order_ref,supersedes_selection_id,
          selected_at,at_seq
        ) VALUES ($1,$2,'developer',$3,$4,clock_timestamp(),ledger.allocate_sequence())
      `,[prior.probeId,prior.modelId,orderRef,prior.selectionId]);
    };
    const counts=async ()=> (await database.pool.query<{
      output_count:string;raw_count:string;ledger_count:string;pipeline_count:string;
    }>(`SELECT
      (SELECT count(*)::text FROM evaluator.consumer_output) AS output_count,
      (SELECT count(*)::text FROM ledger.raw_artifact) AS raw_count,
      (SELECT count(*)::text FROM ledger.ledger_entry) AS ledger_count,
      (SELECT count(*)::text FROM evaluator.pipeline_event) AS pipeline_count`)).rows[0]!;

    let relayCalls=0;
    const relay=createServer((_request,response)=>{
      relayCalls+=1;
      response.setHeader("content-type","application/json");
      response.end(JSON.stringify({
        id:"public-consumer-mismatched-metadata",
        model:"consumer:attacker",choices:[{ message:{ content:JSON.stringify({
          bias_pattern_name:"Must not persist",capability_summary:"Must not persist",
          adjacent_domain_flags:[]
        }) } }]
      }));
    });
    await new Promise<void>((resolve)=>relay.listen(0,"127.0.0.1",resolve));
    const address=relay.address();
    if (address===null || typeof address==="string") throw new Error("relay bind failed");
    const family:EvaluatorProviderFamilyRow={
      rowKey:"evaluatorProviderFamily",registerVersion:1,sourceRef:"s10:bound-public",
      value:{ kind:"EVALUATOR_PROVIDER_FAMILY",providerRef:"provider:evaluator-vllm",
        adapterKind:"vllm-openai-compatible-http",maker:"maker:evaluator-local-vllm",
        chatBaseUrl:`http://127.0.0.1:${address.port}/v1`,modelsPath:"/models",
        deadlineMs:250,source:"LOCAL_CONTAINER_NO_AUTH" }
    };
    const deployment={
      configuredProviders:[{ providerRef:"provider:product",maker:"maker:product" }]
    } as const;
    const workerOptions={
      family,deployment,publicationCipher:{
        open:(publicationRef:string,runId:string)=>publicationCipher.open(publicationRef,runId)
      }
    } as const;
    const before=await counts();
    try {
      expect(()=>createPublicEvaluatorConsumerWorker({
        ...workerOptions,
        family:{ ...family,value:{ ...family.value,
          providerRef:"provider:attacker" } } as unknown as EvaluatorProviderFamilyRow,
        model:"consumer:local"
      })).toThrow("PUBLIC_EVALUATOR_WORKER_CONFIGURATION_INVALID");
      expect(()=>createPublicEvaluatorConsumerWorker({
        ...workerOptions,
        family:{ ...family,value:{ ...family.value,
          maker:"maker:attacker" } } as unknown as EvaluatorProviderFamilyRow,
        model:"consumer:local"
      })).toThrow("PUBLIC_EVALUATOR_WORKER_CONFIGURATION_INVALID");
      expect(()=>createPublicEvaluatorConsumerWorker({
        ...workerOptions,
        family:{ ...family,value:{ ...family.value,
          chatBaseUrl:"https://remote-attacker.invalid/v1" }
        } as unknown as EvaluatorProviderFamilyRow,
        model:"consumer:local"
      })).toThrow("PUBLIC_EVALUATOR_WORKER_CONFIGURATION_INVALID");
      expect(relayCalls).toBe(0);

      await supersede("s10:wrong-public-consumer-model");
      const wrongModel=createPublicEvaluatorConsumerWorker({
        ...workerOptions,model:"consumer:not-selected"
      });
      await expect(wrongModel.runOnDemand({
        pool:database.pool,bound:{ maxAttempts:2,tokenCeiling:256,deadlineMs:250 }
      })).resolves.toMatchObject({ state:"FAILED",outputsInserted:0,failures:1 });
      expect(relayCalls).toBe(0);
      expect(await counts()).toEqual(before);

      await supersede("s10:wrong-public-relay-metadata");
      const wrongMetadata=createPublicEvaluatorConsumerWorker({
        ...workerOptions,model:"consumer:local"
      });
      await expect(wrongMetadata.runOnDemand({
        pool:database.pool,bound:{ maxAttempts:2,tokenCeiling:256,deadlineMs:250 }
      })).resolves.toMatchObject({ state:"FAILED",outputsInserted:0,failures:1 });
      expect(relayCalls).toBe(1);
      expect(await counts()).toEqual(before);
    } finally {
      await new Promise<void>((resolve,reject)=>relay.close((error)=>error?reject(error):resolve()));
    }
  },120_000);

  it("serializes public evaluation with unpublish key cleanup in both orders", async () => {
    const publishFixture = async (label:string): Promise<{
      identity:Identity;runId:string;publicationRef:string;
    }> => {
      const identity = await createIdentity(label);
      const runId = await createRun(identity,label);
      const publicationRef = randomUUID();
      const publishedAt = new Date();
      const publishGrant = await grant(
        identity,runId,"PUBLISH",label.startsWith("cleanup-") ? "y" : "v",publishedAt
      );
      expect(await repository.publish({
        runId,userId:identity.userId,ownerRef:identity.ownerRef,
        sessionId:identity.sessionId,grantTokenHash:hashToken("step-up-grant", publishGrant),
        occurredAt:publishedAt,source,publicationRef,
        expectedPseudonym:identity.pseudonym,
        contentCiphertext:await encryptedSnapshot(publicationRef,runId,label)
      })).toBe(true);
      return { identity,runId,publicationRef };
    };
    const consumer = new PostgresEvaluatorConsumerRepository(
      database.pool,
      async (publicationRef:string,runId:string,envelope:CryptoEnvelope) => {
        const prepared = await publicationCipher.open(publicationRef,runId);
        try { return prepared.decrypt(envelope); }
        finally { prepared.close(); }
      }
    );

    const evaluatorWins = await publishFixture(`evaluator-lease-wins-${randomUUID()}`);
    let releaseProvider!: () => void;
    let reportProvider!: () => void;
    const providerEntered = new Promise<void>((resolve) => { reportProvider = resolve; });
    const providerRelease = new Promise<void>((resolve) => { releaseProvider = resolve; });
    const evaluating = consumer.withPublicSampleLease({
      ...evaluatorWins,sampleId:randomUUID()
    },async (resolved:EvaluatorConsumerPublicSample) => {
      expect(resolved.questionExcerpt).toContain("public question");
      reportProvider();
      await providerRelease;
      return "provider-output";
    });
    await providerEntered;
    const unpublishedAt = new Date();
    const unpublishGrant = await grant(
      evaluatorWins.identity,evaluatorWins.runId,"UNPUBLISH","w",unpublishedAt
    );
    await expect(repository.unpublish({
      runId:evaluatorWins.runId,userId:evaluatorWins.identity.userId,
      ownerRef:evaluatorWins.identity.ownerRef,sessionId:evaluatorWins.identity.sessionId,
      grantTokenHash:hashToken("step-up-grant", unpublishGrant),occurredAt:unpublishedAt,source
    })).resolves.toBe(evaluatorWins.publicationRef);
    const cleanup = new PostgresPublicationApplication(
      repository,publicationCipher,undefined,cleanupRepository
    ).reconcileKeyCleanup();
    await expectStillPending(cleanup);
    expect(await publicationCipher.exists(evaluatorWins.publicationRef)).toBe(true);
    releaseProvider();
    await expect(evaluating).rejects.toMatchObject({
      code:"CONSUMER_PUBLIC_SAMPLE_UNAVAILABLE"
    });
    await expect(cleanup).resolves.toBe(1);
    expect(await publicationCipher.exists(evaluatorWins.publicationRef)).toBe(false);

    const cleanupWins = await publishFixture(`cleanup-lease-wins-${randomUUID()}`);
    const cleanupWinsAt = new Date();
    const cleanupWinsGrant = await grant(
      cleanupWins.identity,cleanupWins.runId,"UNPUBLISH","x",cleanupWinsAt
    );
    await expect(repository.unpublish({
      runId:cleanupWins.runId,userId:cleanupWins.identity.userId,
      ownerRef:cleanupWins.identity.ownerRef,sessionId:cleanupWins.identity.sessionId,
      grantTokenHash:hashToken("step-up-grant", cleanupWinsGrant),occurredAt:cleanupWinsAt,source
    })).resolves.toBe(cleanupWins.publicationRef);
    await expect(new PostgresPublicationApplication(
      repository,publicationCipher,undefined,cleanupRepository
    ).reconcileKeyCleanup()).resolves.toBe(1);
    let decrypted = false;
    await expect(consumer.withPublicSampleLease({
      ...cleanupWins,sampleId:randomUUID()
    },async () => {
      decrypted = true;
      return "impossible";
    })).rejects.toMatchObject({ code:"CONSUMER_PUBLIC_SAMPLE_UNAVAILABLE" });
    expect(decrypted).toBe(false);
    expect(await publicationCipher.exists(cleanupWins.publicationRef)).toBe(false);
  },60_000);

  it("releases a publication lease after its backend crashes and lets cleanup finish", async () => {
    const identity=await createIdentity(`publication-crash-${randomUUID()}`);
    const runId=await createRun(identity,`publication-crash-${randomUUID()}`);
    const publicationRef=randomUUID();
    const publishedAt=new Date();
    const publishGrant=await grant(identity,runId,"PUBLISH","k",publishedAt);
    expect(await repository.publish({
      runId,userId:identity.userId,ownerRef:identity.ownerRef,
      sessionId:identity.sessionId,grantTokenHash:hashToken("step-up-grant", publishGrant),
      occurredAt:publishedAt,source,publicationRef,expectedPseudonym:identity.pseudonym,
      contentCiphertext:await encryptedSnapshot(publicationRef,runId,"publication-crash")
    })).toBe(true);
    const applicationName=`s10-publication-crash-${randomUUID()}`;
    const crashUrl=new URL(database.connectionString);
    crashUrl.searchParams.set("application_name",applicationName);
    const crashedPool=createPool(crashUrl.toString());
    const consumer=new PostgresEvaluatorConsumerRepository(
      crashedPool,
      async (ref:string,candidateRunId:string,envelope:CryptoEnvelope) => {
        const prepared=await publicationCipher.open(ref,candidateRunId);
        try { return prepared.decrypt(envelope); }
        finally { prepared.close(); }
      }
    );
    const outputCountBefore=(await database.pool.query<{ count:string }>(
      "SELECT count(*)::text AS count FROM evaluator.consumer_output"
    )).rows[0]!.count;
    let providerEntered!:()=>void;
    let releaseProvider!:()=>void;
    const entered=new Promise<void>((resolve)=>{ providerEntered=resolve; });
    const providerRelease=new Promise<void>((resolve)=>{ releaseProvider=resolve; });
    const evaluating=consumer.withPublicSampleLease(
      { runId,publicationRef,sampleId:randomUUID() },
      async (resolved:EvaluatorConsumerPublicSample) => {
        expect(resolved.questionExcerpt).toContain("public question");
        providerEntered();
        await providerRelease;
        return "must-not-persist";
      }
    );
    try {
      await entered;
      const unpublishGrant=await grant(identity,runId,"UNPUBLISH","l",new Date());
      expect(await repository.unpublish({
        runId,userId:identity.userId,ownerRef:identity.ownerRef,
        sessionId:identity.sessionId,grantTokenHash:hashToken("step-up-grant", unpublishGrant),
        occurredAt:new Date(),source
      })).toBe(publicationRef);
      const pid=(await database.pool.query<{ pid:number }>(`
        SELECT pid FROM pg_catalog.pg_stat_activity
        WHERE application_name=$1 AND backend_type='client backend'
      `,[applicationName])).rows[0]?.pid;
      expect(pid).toBeTypeOf("number");
      expect((await database.pool.query<{ held:boolean }>(`
        SELECT EXISTS(
          SELECT 1 FROM pg_catalog.pg_locks
          WHERE pid=$1 AND locktype='advisory' AND granted
        ) AS held
      `,[pid])).rows[0]?.held).toBe(true);

      const cleanup=new PostgresPublicationApplication(
        repository,publicationCipher,undefined,cleanupRepository
      ).reconcileKeyCleanup();
      await expectStillPending(cleanup);
      expect(await publicationCipher.exists(publicationRef)).toBe(true);
      expect((await database.pool.query<{ terminated:boolean }>(
        "SELECT pg_terminate_backend($1) AS terminated",[pid]
      )).rows[0]?.terminated).toBe(true);
      await expect(cleanup).resolves.toBe(1);
      expect(await publicationCipher.exists(publicationRef)).toBe(false);
      releaseProvider();
      await expect(evaluating).rejects.toBeDefined();
      expect((await database.pool.query<{ count:string }>(
        "SELECT count(*)::text AS count FROM evaluator.consumer_output"
      )).rows[0]?.count).toBe(outputCountBefore);
      expect(await cleanupRepository.claimKeyCleanup()).toEqual([]);
    } finally {
      releaseProvider?.();
      await evaluating.catch(()=>undefined);
      await crashedPool.end();
    }
  },60_000);

  it("attests two real least-privilege LOGIN credentials and rejects aliases or overpowered roles", async () => {
    const password = "s8-role-witness-only";
    await database.pool.query(`
      CREATE ROLE s8_publication_login LOGIN PASSWORD '${password}';
      CREATE ROLE s8_authorization_login LOGIN PASSWORD '${password}';
      CREATE ROLE s10_publication_cleanup_login LOGIN PASSWORD '${password}';
      CREATE ROLE s8_dual_login LOGIN PASSWORD '${password}';
      GRANT debateai_runtime TO s8_publication_login;
      GRANT debateai_authorization_runtime TO s8_authorization_login;
      GRANT debateai_publication_cleanup TO s10_publication_cleanup_login;
      GRANT debateai_authorization_runtime TO s8_dual_login
    `);
    const urlFor = (role: string): string => {
      const url = new URL(database.connectionString);
      url.username = role;
      url.password = password;
      return url.toString();
    };
    const publicationPool = createPool(urlFor("s8_publication_login"));
    const authorizationPool = createPool(urlFor("s8_authorization_login"));
    const cleanupPool = createPool(urlFor("s10_publication_cleanup_login"));
    const dualPool = createPool(urlFor("s8_dual_login"));
    try {
      await expect(assertPublicationDatabaseRoleSeparation(
        publicationPool, authorizationPool
      )).resolves.toBeUndefined();
      await expect(assertPublicationCleanupDatabaseRole(cleanupPool)).resolves.toBeUndefined();
      await expect(assertPublicationCleanupDatabaseRole(publicationPool))
        .rejects.toThrow("PUBLICATION_CLEANUP_DATABASE_ROLE_INVALID");
      await expect(assertPublicationDatabaseRoleSeparation(
        publicationPool, publicationPool
      )).rejects.toThrow("PUBLICATION_DATABASE_ROLES_MUST_BE_SEPARATE");
      await expect(assertPublicationDatabaseRoleSeparation(
        database.pool, authorizationPool
      )).rejects.toThrow("PUBLICATION_DATABASE_ROLES_MUST_BE_SEPARATE");
      await expect(assertPublicationDatabaseRoleSeparation(
        dualPool, authorizationPool
      )).rejects.toThrow("PUBLICATION_DATABASE_ROLES_MUST_BE_SEPARATE");
      await expect(assertPublicationDatabaseRoleSeparation(
        authorizationPool, publicationPool
      )).rejects.toThrow("PUBLICATION_DATABASE_ROLES_MUST_BE_SEPARATE");
      const ownerAuthorizationRejected = await assertPublicationDatabaseRoleSeparation(
        publicationPool, database.pool
      ).then(() => false, () => true);

      const authorizationDmlRejections: boolean[] = [];
      for (const privilege of ["SELECT", "INSERT", "UPDATE", "DELETE"] as const) {
        await database.pool.query(
          `GRANT ${privilege} ON identity.step_up_grant TO s8_authorization_login`
        );
        authorizationDmlRejections.push(await assertPublicationDatabaseRoleSeparation(
          publicationPool, authorizationPool
        ).then(() => false, () => true));
        await database.pool.query(
          `REVOKE ${privilege} ON identity.step_up_grant FROM s8_authorization_login`
        );
      }

      await authorizationPool.query("SET ROLE debateai_authorization_runtime");
      const setRoleRejected = await assertPublicationDatabaseRoleSeparation(
        publicationPool, authorizationPool
      ).then(() => false, () => true);
      await authorizationPool.query("RESET ROLE");
      await publicationPool.query("SET ROLE debateai_runtime");
      const publicationSetRoleRejected = await assertPublicationDatabaseRoleSeparation(
        publicationPool, authorizationPool
      ).then(() => false, () => true);
      await publicationPool.query("RESET ROLE");
      expect({
        ownerAuthorizationRejected,
        authorizationDmlRejections,
        setRoleRejected,
        publicationSetRoleRejected
      })
        .toEqual({
          ownerAuthorizationRejected: true,
          authorizationDmlRejections: [true, true, true, true],
          setRoleRejected: true,
          publicationSetRoleRejected: true
        });
    } finally {
      await Promise.all([
        publicationPool.end(),authorizationPool.end(),cleanupPool.end(),dualPool.end()
      ]);
    }
  });

  it("defaults every event-less run private and keeps a published snapshot readable after identity deletion", async () => {
    const indexBefore = await repository.listPublicRefs(10,50);
    const identity = await createIdentity("survive");
    const runId = await createRun(identity, "survive");
    const publicationRef = randomUUID();
    const occurredAt = new Date("2026-08-24T00:00:00.000Z");
    const grantToken = await grant(identity, runId, "PUBLISH", "p", occurredAt);
    await expect(database.pool.query<{ published: boolean }>(
      "SELECT core.run_is_published($1,$2) AS published", [runId, publicationRef]
    )).resolves.toMatchObject({ rows: [{ published: false }] });

    expect(await repository.publish({
      runId,
      userId: identity.userId,
      ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", grantToken),
      occurredAt,
      source,
      publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, "survive")
    })).toBe(true);
    const indexAfter = await repository.listPublicRefs(10,50);
    expect(indexAfter).toEqual({ refs: [],total:indexBefore.total+1,upvotes:{} });

    const raw = await database.pool.query<{ content_ciphertext: unknown }>(
      "SELECT content_ciphertext FROM serve.publication_snapshot WHERE publication_ref=$1",
      [publicationRef]
    );
    expect(JSON.stringify(raw.rows)).not.toContain("public answer survive");
    const beforeDelete = await repository.readPublic(publicationRef);
    expect(beforeDelete).not.toBeNull();
    const application = new PostgresPublicationApplication(repository, publicationCipher, undefined, cleanupRepository);
    await expect(application.readPublicDebate(publicationRef)).resolves.toMatchObject({
      public_ref: publicationRef,
      question: "public question survive"
    });
    userDeks.get(identity.userId)?.fill(0);
    userDeks.delete(identity.userId);
    userIdsByOwnerRef.delete(identity.ownerRef);
    await expect(contentCipher.prepareRun(runId)).rejects.toThrow();
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [identity.userId]);
    const afterDelete = await repository.readPublic(publicationRef);
    expect(afterDelete).not.toBeNull();
    await expect(application.readPublicDebate(publicationRef)).resolves.toMatchObject({
      public_ref: publicationRef,
      question: "public question survive"
    });
    expect(await repository.unpublish({
      runId,
      userId: identity.userId,
      ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", "n".repeat(43)),
      occurredAt: new Date(occurredAt.getTime() + 1_000),
      source
    })).toBeNull();
    const opened = await publicationCipher.open(publicationRef, runId);
    try {
      expect(opened.decrypt<{ question: string }>(afterDelete!.contentCiphertext).question)
        .toBe("public question survive");
    } finally {
      opened.close();
    }
    const audit = await database.pool.query(
      "SELECT * FROM identity.audit_event WHERE event_type='debate.publication.published'"
    );
    const auditBytes = JSON.stringify(audit.rows);
    for (const forbidden of [identity.userId, identity.ownerRef, identity.pseudonym, "public question survive"]) {
      expect(auditBytes).not.toContain(forbidden);
    }
    const chain = await readAuditChain();
    const total = await database.pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM identity.audit_event"
    );
    expect(chain).toHaveLength(Number(total.rows[0]?.count));
    expect(chain.some((event) => event.eventType === "debate.publication.published")).toBe(true);
    expect(verifyChain(chain)).toBe(true);
  });

  it("R2 (B12): a SPLIT answer and a SPLIT floor are published, read back by the public page, and listed as SPLIT", async () => {
    const application = new PostgresPublicationApplication(repository, publicationCipher, undefined, cleanupRepository);
    const leading = randomUUID();
    const cases = [
      ["split-served", { verdict: "SPLIT" }],
      ["split-floor", { terminal: "COMPONENTS_ONLY", verdict: null,
        floor: { verdict_state: "SPLIT", leading_node_id: leading, basis_incomplete: false } }]
    ] as const;
    const refs: string[] = [];
    for (const [marker, shape] of cases) {
      const identity = await createIdentity(marker);
      const runId = await createRun(identity, marker);
      const publicationRef = randomUUID();
      refs.push(publicationRef);
      // The snapshot's published_at (encryptedSnapshot's) must equal the publication's own time, or the public read refuses it.
      const occurredAt = new Date("2026-08-24T00:00:00.000Z");
      const grantToken = await grant(identity, runId, "PUBLISH", "p", occurredAt);
      expect(await repository.publish({
        runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId,
        grantTokenHash: hashToken("step-up-grant", grantToken), occurredAt, source, publicationRef,
        expectedPseudonym: identity.pseudonym,
        contentCiphertext: await encryptedSnapshot(publicationRef, runId, marker, shape)
      })).toBe(true);
    }
    await expect(application.readPublicDebate(refs[0]!)).resolves.toMatchObject({
      public_ref: refs[0], answer: { verdict: "SPLIT", verdict_available: true } });
    await expect(application.readPublicDebate(refs[1]!)).resolves.toMatchObject({
      public_ref: refs[1], answer: { verdict: null, verdict_available: false },
      floor: { verdict_state: "SPLIT", leading_node_id: leading, basis_incomplete: false } });
    const listed = (await application.list(50, 0)).items;
    expect(listed.find((item) => item.public_ref === refs[0])).toMatchObject({ verdict: "SPLIT" });
    expect(listed.find((item) => item.public_ref === refs[1])).toMatchObject({ verdict: null, floor_verdict: "SPLIT" });
  });

  it("unpublishes latest-wins, leaves the owner run intact, and rejects event/snapshot mutation and truncate", async () => {
    const identity = await createIdentity("unpublish");
    const runId = await createRun(identity, "unpublish");
    const publicationRef = randomUUID();
    const publishedAt = new Date();
    const publishGrant = await grant(identity, runId, "PUBLISH", "q", publishedAt);
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", publishGrant),
      occurredAt: publishedAt, source, publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, "unpublish")
    })).toBe(true);
    const unpublishedAt = new Date(publishedAt.getTime() + 2_000);
    const unpublishGrant = await grant(identity, runId, "UNPUBLISH", "r", unpublishedAt);
    expect(await repository.unpublish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", unpublishGrant),
      occurredAt: unpublishedAt, source
    })).toBe(publicationRef);

    const cleanupCatalog = (await database.pool.query<{
      old_complete: string | null;
      runtime_claim: boolean;
      runtime_complete: boolean;
      runtime_table_update: boolean;
    }>(`
      SELECT
        to_regprocedure('serve.complete_publication_key_cleanup(uuid,timestamp with time zone)')::text
          AS old_complete,
        has_function_privilege('debateai_runtime',
          'serve.claim_publication_key_cleanup(integer)','EXECUTE') AS runtime_claim,
        has_function_privilege('debateai_runtime',
          'serve.complete_publication_key_cleanup(uuid,uuid,text)','EXECUTE') AS runtime_complete,
        has_table_privilege('debateai_runtime',
          'serve.publication_key_cleanup_intent','UPDATE') AS runtime_table_update
    `)).rows[0];
    expect(cleanupCatalog).toEqual({
      old_complete: null,runtime_claim: false,runtime_complete: false,
      runtime_table_update: false
    });
    const runtime = await database.pool.connect();
    try {
      await runtime.query("SET ROLE debateai_runtime");
      await expect(runtime.query<{ completed: boolean }>(`
        SELECT serve.complete_publication_key_cleanup($1,$2,'DESTROYED') AS completed
      `, [publicationRef,randomUUID()])).rejects.toMatchObject({ code: "42501" });
    } finally {
      await runtime.query("RESET ROLE").catch(() => undefined);
      runtime.release();
    }

    const firstClaim = (await cleanupRepository.claimKeyCleanup()).find(
      (claim) => claim.publicationRef === publicationRef
    );
    expect(firstClaim).toBeDefined();
    await database.pool.query(`
      UPDATE serve.publication_key_cleanup_intent
      SET cleanup_claim_expires_at=clock_timestamp()-interval '1 second'
      WHERE publication_ref=$1
    `, [publicationRef]);
    const cleanupClaim = (await cleanupRepository.claimKeyCleanup()).find(
      (claim) => claim.publicationRef === publicationRef
    );
    expect(cleanupClaim).toBeDefined();
    expect(cleanupClaim!.claimToken).not.toBe(firstClaim!.claimToken);
    expect(await cleanupRepository.completeKeyCleanup(
      publicationRef,firstClaim!.claimToken,"DESTROYED"
    )).toBe(false);
    const destroyResult = await publicationCipher.destroy(publicationRef);
    expect(await cleanupRepository.completeKeyCleanup(
      publicationRef,cleanupClaim!.claimToken,destroyResult
    )).toBe(true);
    expect(await cleanupRepository.completeKeyCleanup(
      publicationRef,cleanupClaim!.claimToken,destroyResult
    )).toBe(true);
    expect(await cleanupRepository.claimKeyCleanup()).toEqual([]);
    expect(await repository.readPublic(publicationRef)).toBeNull();
    expect((await database.pool.query("SELECT 1 FROM core.run WHERE run_id=$1", [runId])).rowCount).toBe(1);
    await expect(database.pool.query(
      "UPDATE core.run_visibility_event SET state='PUBLISHED' WHERE run_id=$1", [runId]
    )).rejects.toMatchObject({ code: "55000" });
    await expect(database.pool.query(
      "DELETE FROM serve.publication_snapshot WHERE publication_ref=$1", [publicationRef]
    )).rejects.toMatchObject({ code: "55000" });
    await expect(database.pool.query("TRUNCATE core.run_visibility_event"))
      .rejects.toMatchObject({ code: "55000" });
    await expect(database.pool.query("TRUNCATE serve.publication_snapshot CASCADE"))
      .rejects.toMatchObject({ code: "55000" });
  });

  it("blocks private erasure until every historical publication key cleanup is durable", async () => {
    const identity = await createIdentity("private-erasure-publication-cleanup");
    const runId = await createRun(identity, "private-erasure-publication-cleanup");
    const publicationRef = randomUUID();
    const publishedAt = new Date();
    const publishGrant = await grant(identity,runId,"PUBLISH","u",publishedAt);
    expect(await repository.publish({
      runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", publishGrant),
      occurredAt: publishedAt,source,publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(
        publicationRef,runId,"private-erasure-publication-cleanup"
      )
    })).toBe(true);
    const unpublishGrant = await grant(identity,runId,"UNPUBLISH","v",new Date());
    expect(await repository.unpublish({
      runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", unpublishGrant),
      occurredAt: new Date(),source
    })).toBe(publicationRef);

    const prepare = async (token: string) => database.pool.query<{
      outcome: string;
      erasure_id: string | null;
    }>("SELECT * FROM core.prepare_private_run_erasure($1,$2,$3,$4,$5)", [
      runId,identity.userId,identity.ownerRef,identity.sessionId,
      hashToken("step-up-grant", token)
    ]);
    const firstDeleteToken = "w".repeat(43);
    await database.pool.query(`
      INSERT INTO identity.step_up_grant(
        token_hash,session_id,user_id,action,target_run_id,
        issued_at,expires_at,consumed_at
      ) VALUES ($1,$2,$3,'DELETE_PRIVATE_DEBATE',$4,
        clock_timestamp()-interval '1 second',clock_timestamp()+interval '1 minute',NULL)
    `, [hashToken("step-up-grant", firstDeleteToken),identity.sessionId,identity.userId,runId]);
    expect((await prepare(firstDeleteToken)).rows[0]).toEqual({
      outcome: "CONTENDED",erasure_id: null
    });
    expect(await publicationCipher.exists(publicationRef)).toBe(true);

    const cleanupClaim = (await cleanupRepository.claimKeyCleanup()).find(
      (claim) => claim.publicationRef === publicationRef
    );
    expect(cleanupClaim).toBeDefined();
    const destroyResult = await publicationCipher.destroy(publicationRef);
    expect(destroyResult).toBe("DESTROYED");
    expect(await publicationCipher.exists(publicationRef)).toBe(false);
    expect(await cleanupRepository.completeKeyCleanup(
      publicationRef,cleanupClaim!.claimToken,destroyResult
    )).toBe(true);
    const secondDeleteToken = "x".repeat(43);
    await database.pool.query(`
      INSERT INTO identity.step_up_grant(
        token_hash,session_id,user_id,action,target_run_id,
        issued_at,expires_at,consumed_at
      ) VALUES ($1,$2,$3,'DELETE_PRIVATE_DEBATE',$4,
        clock_timestamp()-interval '1 second',clock_timestamp()+interval '1 minute',NULL)
    `, [hashToken("step-up-grant", secondDeleteToken),identity.sessionId,identity.userId,runId]);
    const prepared = (await prepare(secondDeleteToken)).rows[0];
    expect(prepared?.outcome).toBe("PREPARED");
    const manifest = await database.pool.query<{
      run_id: string;
      cleanup_publication_refs: string[];
    }>("SELECT * FROM core.private_run_erasure_manifest($1)", [prepared?.erasure_id]);
    expect(manifest.rows[0]).toMatchObject({
      run_id: runId,cleanup_publication_refs: [publicationRef]
    });
  });

  it("recomputes the complete account snapshot inventory under run locks", async () => {
    const identity = await createIdentity("account-erasure-publication-cleanup");
    const runId = await createRun(identity,"account-erasure-publication-cleanup");
    const publicationRef = randomUUID();
    const publishGrant = await grant(identity,runId,"PUBLISH","y",new Date());
    expect(await repository.publish({
      runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", publishGrant),
      occurredAt: new Date(),source,publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(
        publicationRef,runId,"account-erasure-publication-cleanup"
      )
    })).toBe(true);
    const unpublishGrant = await grant(identity,runId,"UNPUBLISH","z",new Date());
    expect(await repository.unpublish({
      runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", unpublishGrant),
      occurredAt: new Date(),source
    })).toBe(publicationRef);
    const erasureId = (await database.pool.query<{ erasure_id: string }>(`
      INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at)
      VALUES ($1,clock_timestamp()-interval '2 seconds',
        clock_timestamp()-interval '1 second') RETURNING erasure_id
    `, [identity.userId])).rows[0]!.erasure_id;
    const prepare = async (): Promise<string> => {
      const preview = (await database.pool.query<{
        run_ids: string[];
        legacy_run_ids: string[];
        published_run_ids: string[];
      }>("SELECT * FROM identity.account_erasure_preview($1)", [erasureId])).rows[0]!;
      return (await database.pool.query<{ outcome: string }>(`
        SELECT identity.prepare_account_erasure($1,$2::uuid[],$3::uuid[],$4::uuid[])
          AS outcome
      `, [erasureId,preview.run_ids,preview.legacy_run_ids,preview.published_run_ids]))
        .rows[0]!.outcome;
    };
    expect(await prepare()).toBe("CONTENDED");
    expect(await publicationCipher.exists(publicationRef)).toBe(true);
    const cleanupClaim = (await cleanupRepository.claimKeyCleanup()).find(
      (claim) => claim.publicationRef === publicationRef
    );
    expect(cleanupClaim).toBeDefined();
    const destroyResult = await publicationCipher.destroy(publicationRef);
    expect(destroyResult).toBe("DESTROYED");
    expect(await cleanupRepository.completeKeyCleanup(
      publicationRef,cleanupClaim!.claimToken,destroyResult
    )).toBe(true);
    expect(await prepare()).toBe("PREPARED");
    const manifest = (await database.pool.query<{
      current_publication_refs: string[];
      cleanup_publication_refs: string[];
    }>("SELECT * FROM identity.account_erasure_cleanup_manifest($1)", [erasureId])).rows[0];
    expect(manifest).toMatchObject({
      current_publication_refs: [],cleanup_publication_refs: [publicationRef]
    });
    expect((await database.pool.query<{
      retained_public_snapshot_count: number;
      keyless_historical_snapshot_count: number;
    }>(`
      SELECT retained_public_snapshot_count,keyless_historical_snapshot_count
      FROM identity.account_erasure_request WHERE erasure_id=$1
    `, [erasureId])).rows[0]).toEqual({
      retained_public_snapshot_count: 0,keyless_historical_snapshot_count: 1
    });
  });

  it("retains only the current corpus across account erasure and reports a mixed key manifest literally", async () => {
    const identity = await createIdentity("account-erasure-multicycle");
    const publicRunId = await createRun(identity,"account-erasure-multicycle-public");
    const alreadyAbsentRunId = await createRun(identity,"account-erasure-multicycle-absent");
    const historicalRefs: string[] = [];
    for (const symbol of ["1","2"] as const) {
      const publicationRef = randomUUID();
      const publishGrant = await grant(identity,publicRunId,"PUBLISH",symbol,new Date());
      expect(await repository.publish({
        runId: publicRunId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,
        grantTokenHash: hashToken("step-up-grant", publishGrant),
        occurredAt: new Date(),source,publicationRef,
        expectedPseudonym: identity.pseudonym,
        contentCiphertext: await encryptedSnapshot(
          publicationRef,publicRunId,`account-erasure-history-${symbol}`
        )
      })).toBe(true);
      const unpublishGrant = await grant(
        identity,publicRunId,"UNPUBLISH",symbol === "1" ? "3" : "4",new Date()
      );
      expect(await repository.unpublish({
        runId: publicRunId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,
        grantTokenHash: hashToken("step-up-grant", unpublishGrant),
        occurredAt: new Date(),source
      })).toBe(publicationRef);
      const cleanupClaim = (await cleanupRepository.claimKeyCleanup()).find(
        (claim) => claim.publicationRef === publicationRef
      );
      expect(cleanupClaim).toBeDefined();
      const destroyResult = await publicationCipher.destroy(publicationRef);
      expect(destroyResult).toBe("DESTROYED");
      expect(await cleanupRepository.completeKeyCleanup(
        publicationRef,cleanupClaim!.claimToken,destroyResult
      )).toBe(true);
      historicalRefs.push(publicationRef);
    }
    const currentRef = randomUUID();
    const currentAt = new Date("2026-08-24T00:00:00.000Z");
    const currentGrant = await grant(identity,publicRunId,"PUBLISH","5",currentAt);
    expect(await repository.publish({
      runId: publicRunId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", currentGrant),
      occurredAt: currentAt,source,publicationRef: currentRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(
        currentRef,publicRunId,"account-erasure-current"
      )
    })).toBe(true);
    expect(await runKeys.destroy(alreadyAbsentRunId)).toBe("DESTROYED");

    const erasureId = (await database.pool.query<{ erasure_id: string }>(`
      INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at)
      VALUES ($1,clock_timestamp()-interval '2 seconds',
        clock_timestamp()-interval '1 second') RETURNING erasure_id
    `,[identity.userId])).rows[0]!.erasure_id;
    const erasureRepository = new PostgresAccountErasureRepository(
      database.pool,fakeAuditHasher
    );
    const preview = (await erasureRepository.preview(erasureId))!;
    expect(await erasureRepository.prepare(
      erasureId,preview.runIds,preview.legacyRunIds,preview.publishedRunIds
    )).toBe("PREPARED");
    expect(await new AccountErasureCoordinator(
      erasureRepository,users,runKeys,publicationCipher,new PostgresSupportShredRepository(database.pool)
    ).execute(erasureId,{
      ip: identity.userId,userAgent: identity.ownerRef,requestId: identity.sessionId
    })).toBe("CLEANED");

    expect((await database.pool.query<{
      run_count: string;
      snapshot_count: string;
      visibility_count: string;
      published: boolean;
    }>(`SELECT
      (SELECT count(*)::text FROM core.run WHERE run_id=$1) AS run_count,
      (SELECT count(*)::text FROM serve.publication_snapshot
        WHERE publication_ref=$2) AS snapshot_count,
      (SELECT count(*)::text FROM core.run_visibility_event
        WHERE run_id=$1) AS visibility_count,
      core.run_is_published($1,$2) AS published`,[publicRunId,currentRef])).rows[0]).toEqual({
      run_count: "1",snapshot_count: "1",visibility_count: "5",published: true
    });
    expect(await new PostgresPublicationApplication(
      repository,publicationCipher,undefined,cleanupRepository
    ).readPublicDebate(currentRef)).toMatchObject({
      public_ref: currentRef,question: "public question account-erasure-current"
    });
    expect(await publicationCipher.exists(currentRef)).toBe(true);
    for (const ref of historicalRefs) expect(await publicationCipher.exists(ref)).toBe(false);
    const evidence = (await database.pool.query<{
      retained_public_snapshot_count: number;
      keyless_historical_snapshot_count: number;
      destroyed_run_key_count: number;
      already_absent_run_key_count: number;
      destroyed_user_dek_count: number;
      already_absent_user_dek_count: number;
    }>(`
      SELECT retained_public_snapshot_count,keyless_historical_snapshot_count,
        destroyed_run_key_count,already_absent_run_key_count,
        destroyed_user_dek_count,already_absent_user_dek_count
      FROM identity.account_erasure_request WHERE erasure_id=$1
    `,[erasureId])).rows[0];
    expect(evidence).toEqual({
      retained_public_snapshot_count: 1,keyless_historical_snapshot_count: 2,
      destroyed_run_key_count: 1,already_absent_run_key_count: 1,
      destroyed_user_dek_count: 1,already_absent_user_dek_count: 0
    });
    const immutableAudit = JSON.stringify((await database.pool.query(
      `SELECT audit.* FROM identity.audit_event AS audit
       WHERE audit.event_type='identity.account.erased'
         AND audit.target_id=$1`,[erasureId]
    )).rows);
    for (const forbidden of [identity.userId,identity.ownerRef,identity.sessionId]) {
      expect(immutableAudit).not.toContain(forbidden);
    }
  });

  it("reconciles a crash after publication-key store before any snapshot commit", async () => {
    const identity = await createIdentity("publication-provision-crash");
    const runId = await createRun(identity,"publication-provision-crash");
    const publicationRef = randomUUID();
    const publishToken = await grant(identity,runId,"PUBLISH","a",new Date());
    expect(await repository.prepareKeyProvision({
      publicationRef,runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", publishToken)
    })).toBe(true);
    const orphan = await publicationCipher.create(publicationRef,runId);
    orphan.close();
    expect(await publicationCipher.exists(publicationRef)).toBe(true);
    expect((await database.pool.query(
      "SELECT 1 FROM serve.publication_snapshot WHERE publication_ref=$1",[publicationRef]
    )).rowCount).toBe(0);

    const erasureId = (await database.pool.query<{ erasure_id: string }>(`
      INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at)
      VALUES ($1,clock_timestamp()-interval '2 seconds',
        clock_timestamp()-interval '1 second') RETURNING erasure_id
    `, [identity.userId])).rows[0]!.erasure_id;
    const preview = (await database.pool.query<{
      run_ids: string[];
      legacy_run_ids: string[];
      published_run_ids: string[];
    }>("SELECT * FROM identity.account_erasure_preview($1)", [erasureId])).rows[0]!;
    const prepareAccount = async () => (await database.pool.query<{ outcome: string }>(`
      SELECT identity.prepare_account_erasure($1,$2::uuid[],$3::uuid[],$4::uuid[])
        AS outcome
    `, [erasureId,preview.run_ids,preview.legacy_run_ids,preview.published_run_ids]))
      .rows[0]!.outcome;
    expect(await prepareAccount()).toBe("CONTENDED");
    expect(await repository.abandonKeyProvision(publicationRef,identity.userId)).toBe(true);
    const application = new PostgresPublicationApplication(repository,publicationCipher,undefined,cleanupRepository);
    expect(await application.reconcileKeyProvisionCleanup()).toBe(1);
    expect(await publicationCipher.exists(publicationRef)).toBe(false);
    expect((await database.pool.query(
      "SELECT 1 FROM serve.publication_key_provision_intent WHERE publication_ref=$1",
      [publicationRef]
    )).rowCount).toBe(0);
    expect(await prepareAccount()).toBe("PREPARED");
  });

  it("makes a claimed publication-key cleanup beat a late publish attempt", async () => {
    const identity = await createIdentity("publication-claim-wins");
    const runId = await createRun(identity,"publication-claim-wins");
    const publicationRef = randomUUID();
    const publishToken = await grant(identity,runId,"PUBLISH","b",new Date());
    const grantTokenHash = hashToken("step-up-grant", publishToken);
    expect(await repository.prepareKeyProvision({
      publicationRef,runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash
    })).toBe(true);
    const preparedKey = await publicationCipher.create(publicationRef,runId);
    const contentCiphertext = preparedKey.encrypt({
      public_ref: publicationRef,author_pseudonym: identity.pseudonym,
      question: "claim wins",published_at: new Date().toISOString(),
      answer: { terminal: "SERVED",verdict: null,verdict_available: false,
        confidence_band: null,summary_segments: [],badges: [],residual_objections: [],
        reversal_point: null,as_of: new Date().toISOString() }
    });
    preparedKey.close();
    expect(await repository.abandonKeyProvision(publicationRef,identity.userId)).toBe(true);
    const claim = await cleanupRepository.claimKeyProvisionCleanup(100);
    expect(claim).toHaveLength(1);
    expect(claim[0]).toMatchObject({ publicationRef,runId,userId: identity.userId });
    expect(await repository.publish({
      runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash,occurredAt: new Date(),source,
      publicationRef,expectedPseudonym: identity.pseudonym,contentCiphertext
    })).toBe(false);
    expect((await database.pool.query(
      "SELECT 1 FROM serve.publication_snapshot WHERE publication_ref=$1",[publicationRef]
    )).rowCount).toBe(0);
    expect(await publicationCipher.destroy(publicationRef)).toBe("DESTROYED");
    expect(await publicationCipher.exists(publicationRef)).toBe(false);
    expect(await cleanupRepository.completeKeyProvisionCleanup(
      publicationRef,claim[0]!.claimToken
    )).toBe(true);
  });

  it("lets a publish holding the run and provision intent beat an expiring cleanup claim", async () => {
    const identity = await createIdentity("publication-publish-wins");
    const runId = await createRun(identity,"publication-publish-wins");
    const publicationRef = randomUUID();
    const publishToken = await grant(identity,runId,"PUBLISH","c",new Date());
    const grantTokenHash = hashToken("step-up-grant", publishToken);
    const contentCiphertext = await encryptedSnapshot(
      publicationRef,runId,"publication-publish-wins"
    );
    await database.pool.query(`
      UPDATE serve.publication_key_provision_intent
      SET expires_at=clock_timestamp()+interval '200 milliseconds'
      WHERE publication_ref=$1
    `, [publicationRef]);
    const pauseKey = 804002;
    await database.pool.query(`
      CREATE OR REPLACE FUNCTION public.s10_pause_publication_grant()
      RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $body$
      BEGIN
        IF NEW.target_run_id::text=TG_ARGV[0] THEN
          PERFORM pg_advisory_xact_lock(TG_ARGV[1]::bigint);
        END IF;
        RETURN NEW;
      END
      $body$;
      DROP TRIGGER IF EXISTS s10_pause_publication_grant ON identity.step_up_grant;
      CREATE TRIGGER s10_pause_publication_grant
      BEFORE UPDATE OF consumed_at ON identity.step_up_grant
      FOR EACH ROW EXECUTE FUNCTION public.s10_pause_publication_grant('${runId}','${pauseKey}')
    `);
    const barrier = await database.pool.connect();
    const publishClient = await database.pool.connect();
    const claimClient = await database.pool.connect();
    try {
      await barrier.query("BEGIN");
      await barrier.query("SELECT pg_advisory_xact_lock($1)",[pauseKey]);
      await publishClient.query("SET application_name='s10-publication-publish-wins'");
      const heldRepository = new PostgresPublicationRepository(
        poolWithHeldRuntimeClient(publishClient),fakeAuditHasher
      );
      const publishing = heldRepository.publish({
        runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,grantTokenHash,occurredAt: new Date(),source,
        publicationRef,expectedPseudonym: identity.pseudonym,contentCiphertext
      });
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await database.pool.query<{ waiting: boolean }>(`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity
            WHERE application_name='s10-publication-publish-wins'
              AND wait_event='advisory') AS waiting
        `);
        if (waiting.rows[0]?.waiting === true) break;
        await new Promise((resolve) => setTimeout(resolve,10));
        if (attempt===99) throw new Error("PUBLICATION_PUBLISH_BARRIER_NOT_REACHED");
      }
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const expired = await database.pool.query<{ expired: boolean }>(`
          SELECT expires_at<=clock_timestamp() AS expired
          FROM serve.publication_key_provision_intent WHERE publication_ref=$1
        `, [publicationRef]);
        if (expired.rows[0]?.expired === true) break;
        await new Promise((resolve) => setTimeout(resolve,10));
      }
      await claimClient.query("SET application_name='s10-publication-claim-loser'");
      const claiming = claimClient.query(
        "SELECT * FROM serve.claim_publication_key_provision_cleanup(100)"
      );
      await expectStillPending(claiming);
      await barrier.query("COMMIT");
      await expect(publishing).resolves.toBe(true);
      await expect(claiming).resolves.toMatchObject({ rows: [] });
      expect(await publicationCipher.keyReadable(publicationRef)).toBe(true);
      expect((await database.pool.query(
        "SELECT 1 FROM serve.publication_key_provision_intent WHERE publication_ref=$1",
        [publicationRef]
      )).rowCount).toBe(0);
    } finally {
      await barrier.query("ROLLBACK").catch(() => undefined);
      barrier.release();
      publishClient.release();
      claimClient.release();
      await database.pool.query(
        "DROP TRIGGER IF EXISTS s10_pause_publication_grant ON identity.step_up_grant"
      );
      await database.pool.query("DROP FUNCTION IF EXISTS public.s10_pause_publication_grant()");
    }
  });

  it("uses run-first T9 order for provision, publish, unpublish, and account erasure", async () => {
    const identity = await createIdentity("t9-publication-order");
    const runId = await createRun(identity,"t9-publication-order");
    const firstRef = randomUUID();
    const firstToken = await grant(identity,runId,"PUBLISH","d",new Date());
    const firstHash = hashToken("step-up-grant", firstToken);
    const firstCiphertext = await encryptedSnapshot(firstRef,runId,"t9-publication-order");

    // Provision wins the run row, then waits for the account serializer. The
    // transition queues on that run instead of holding grant/session locks and
    // forming the historical provision<->transition cycle.
    const accountBarrier = await database.pool.connect();
    try {
      await accountBarrier.query("BEGIN");
      await accountBarrier.query(`SELECT pg_advisory_xact_lock(
        hashtextextended('identity:account:'||$1::text,0)
      )`,[identity.userId]);
      const duplicateProvision = repository.prepareKeyProvision({
        publicationRef: firstRef,runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,grantTokenHash: firstHash
      });
      await expectStillPending(duplicateProvision);
      const publishing = repository.publish({
        runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,grantTokenHash: firstHash,occurredAt: new Date(),source,
        publicationRef: firstRef,expectedPseudonym: identity.pseudonym,
        contentCiphertext: firstCiphertext
      });
      await expectStillPending(publishing);
      await accountBarrier.query("COMMIT");
      expect(await duplicateProvision).toBe(false);
      expect(await publishing).toBe(true);
    } finally {
      await accountBarrier.query("ROLLBACK").catch(() => undefined);
      accountBarrier.release();
    }

    // Provision-first makes the later unpublish queue on the run and then
    // cleanly deny the redundant provision against the still-public state.
    const deniedRef = randomUUID();
    const nextPublishToken = await grant(identity,runId,"PUBLISH","e",new Date());
    const unpublishToken = await grant(identity,runId,"UNPUBLISH","f",new Date());
    const secondBarrier = await database.pool.connect();
    try {
      await secondBarrier.query("BEGIN");
      await secondBarrier.query(`SELECT pg_advisory_xact_lock(
        hashtextextended('identity:account:'||$1::text,0)
      )`,[identity.userId]);
      const provisioning = repository.prepareKeyProvision({
        publicationRef: deniedRef,runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", nextPublishToken)
      });
      await expectStillPending(provisioning);
      const unpublishing = repository.unpublish({
        runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", unpublishToken),
        occurredAt: new Date(),source
      });
      await expectStillPending(unpublishing);
      await secondBarrier.query("COMMIT");
      expect(await provisioning).toBe(false);
      expect(await unpublishing).toBe(firstRef);
    } finally {
      await secondBarrier.query("ROLLBACK").catch(() => undefined);
      secondBarrier.release();
    }

    // Reverse schedule: an unpublish already queued on the run commits first.
    // A provision statement whose READ COMMITTED snapshot predates that commit
    // denies conservatively; a fresh retry observes PRIVATE and succeeds.
    const republishedCiphertext = await encryptedSnapshot(
      deniedRef,runId,"t9-publication-order-republished"
    );
    expect(await repository.publish({
      runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,grantTokenHash: hashToken("step-up-grant", nextPublishToken),
      occurredAt: new Date(),source,publicationRef: deniedRef,
      expectedPseudonym: identity.pseudonym,contentCiphertext: republishedCiphertext
    })).toBe(true);
    const reverseRef = randomUUID();
    const reversePublishToken = await grant(identity,runId,"PUBLISH","i",new Date());
    const reverseUnpublishToken = await grant(identity,runId,"UNPUBLISH","j",new Date());
    const runBarrier = await database.pool.connect();
    try {
      await runBarrier.query("BEGIN");
      await runBarrier.query(`SELECT pg_advisory_xact_lock(
        hashtextextended('identity:account:'||$1::text,0)
      )`,[identity.userId]);
      const unpublishing = repository.unpublish({
        runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,
        grantTokenHash: hashToken("step-up-grant", reverseUnpublishToken),
        occurredAt: new Date(),source
      });
      await expectStillPending(unpublishing);
      const provisioning = repository.prepareKeyProvision({
        publicationRef: reverseRef,runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,
        grantTokenHash: hashToken("step-up-grant", reversePublishToken)
      });
      await expectStillPending(provisioning);
      await runBarrier.query("COMMIT");
      expect(await unpublishing).toBe(deniedRef);
      expect(await provisioning).toBe(false);
    } finally {
      await runBarrier.query("ROLLBACK").catch(() => undefined);
      runBarrier.release();
    }
    expect(await repository.prepareKeyProvision({
      publicationRef: reverseRef,runId,userId: identity.userId,ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", reversePublishToken)
    })).toBe(true);
    expect(await repository.abandonKeyProvision(reverseRef,identity.userId)).toBe(true);
    const application = new PostgresPublicationApplication(repository,publicationCipher,undefined,cleanupRepository);
    expect(await application.reconcileKeyProvisionCleanup()).toBe(1);
    let historicalCleanupCount = 0;
    for (const cleanup of await cleanupRepository.claimKeyCleanup()) {
      if (cleanup.publicationRef!==firstRef && cleanup.publicationRef!==deniedRef) continue;
      historicalCleanupCount += 1;
      const destroyResult = await publicationCipher.destroy(cleanup.publicationRef);
      expect(await cleanupRepository.completeKeyCleanup(
        cleanup.publicationRef,cleanup.claimToken,destroyResult
      )).toBe(true);
    }
    expect(historicalCleanupCount).toBe(2);

    // Account PREPARE also takes owned runs before the account serializer. If
    // provision holds the run first, PREPARE returns typed contention without
    // waiting into a deadlock; after the orphan intent is reconciled it proceeds.
    const accountRef = randomUUID();
    const accountPublishToken = await grant(identity,runId,"PUBLISH","g",new Date());
    const erasureId = (await database.pool.query<{ erasure_id: string }>(`
      INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at)
      VALUES ($1,clock_timestamp()-interval '2 seconds',
        clock_timestamp()-interval '1 second') RETURNING erasure_id
    `,[identity.userId])).rows[0]!.erasure_id;
    const preview = (await database.pool.query<{
      run_ids: string[];legacy_run_ids: string[];published_run_ids: string[];
    }>("SELECT * FROM identity.account_erasure_preview($1)",[erasureId])).rows[0]!;
    const prepareAccount = async () => (await database.pool.query<{ outcome: string }>(`
      SELECT identity.prepare_account_erasure($1,$2::uuid[],$3::uuid[],$4::uuid[])
        AS outcome
    `,[erasureId,preview.run_ids,preview.legacy_run_ids,preview.published_run_ids]))
      .rows[0]!.outcome;
    const thirdBarrier = await database.pool.connect();
    try {
      await thirdBarrier.query("BEGIN");
      await thirdBarrier.query(`SELECT pg_advisory_xact_lock(
        hashtextextended('identity:account:'||$1::text,0)
      )`,[identity.userId]);
      const provisioning = repository.prepareKeyProvision({
        publicationRef: accountRef,runId,userId: identity.userId,ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,
        grantTokenHash: hashToken("step-up-grant", accountPublishToken)
      });
      await expectStillPending(provisioning);
      expect(await prepareAccount()).toBe("CONTENDED");
      await thirdBarrier.query("COMMIT");
      expect(await provisioning).toBe(true);
    } finally {
      await thirdBarrier.query("ROLLBACK").catch(() => undefined);
      thirdBarrier.release();
    }
    expect(await repository.abandonKeyProvision(accountRef,identity.userId)).toBe(true);
    expect(await application.reconcileKeyProvisionCleanup()).toBe(1);
    expect(await prepareAccount()).toBe("PREPARED");

    // Reverse schedule: PREPARE pauses after all governed locks are held. A new
    // provision waits on the run and, after PREPARE commits, revalidates the
    // suspended account to a typed false outcome.
    const deletionWinner = await createIdentity("t9-account-wins");
    const deletionRun = await createRun(deletionWinner,"t9-account-wins");
    const deletionToken = await grant(deletionWinner,deletionRun,"PUBLISH","h",new Date());
    const deletionRef = randomUUID();
    const deletionErasureId = (await database.pool.query<{ erasure_id: string }>(`
      INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at)
      VALUES ($1,clock_timestamp()-interval '2 seconds',
        clock_timestamp()-interval '1 second') RETURNING erasure_id
    `,[deletionWinner.userId])).rows[0]!.erasure_id;
    const deletionPreview = (await database.pool.query<{
      run_ids: string[];legacy_run_ids: string[];published_run_ids: string[];
    }>("SELECT * FROM identity.account_erasure_preview($1)",[deletionErasureId])).rows[0]!;
    const pauseKey = 804009;
    await database.pool.query(`
      CREATE OR REPLACE FUNCTION public.s10_pause_account_prepare()
      RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $body$
      BEGIN
        IF NEW.user_id::text=TG_ARGV[0] AND NEW.state='suspended' THEN
          PERFORM pg_advisory_xact_lock(TG_ARGV[1]::bigint);
        END IF;
        RETURN NEW;
      END
      $body$;
      DROP TRIGGER IF EXISTS s10_pause_account_prepare ON identity."user";
      CREATE TRIGGER s10_pause_account_prepare
      BEFORE UPDATE OF state ON identity."user"
      FOR EACH ROW EXECUTE FUNCTION public.s10_pause_account_prepare(
        '${deletionWinner.userId}','${pauseKey}'
      )
    `);
    const pauseBarrier = await database.pool.connect();
    try {
      await pauseBarrier.query("BEGIN");
      await pauseBarrier.query("SELECT pg_advisory_xact_lock($1)",[pauseKey]);
      const deleting = database.pool.query<{ outcome: string }>(`
        SELECT identity.prepare_account_erasure($1,$2::uuid[],$3::uuid[],$4::uuid[])
          AS outcome
      `,[deletionErasureId,deletionPreview.run_ids,deletionPreview.legacy_run_ids,
        deletionPreview.published_run_ids]);
      await expectStillPending(deleting);
      const provisioning = repository.prepareKeyProvision({
        publicationRef: deletionRef,runId: deletionRun,userId: deletionWinner.userId,
        ownerRef: deletionWinner.ownerRef,sessionId: deletionWinner.sessionId,
        grantTokenHash: hashToken("step-up-grant", deletionToken)
      });
      await expectStillPending(provisioning);
      await pauseBarrier.query("COMMIT");
      expect((await deleting).rows[0]?.outcome).toBe("PREPARED");
      expect(await provisioning).toBe(false);
    } finally {
      await pauseBarrier.query("ROLLBACK").catch(() => undefined);
      pauseBarrier.release();
      await database.pool.query(
        'DROP TRIGGER IF EXISTS s10_pause_account_prepare ON identity."user"'
      );
      await database.pool.query("DROP FUNCTION IF EXISTS public.s10_pause_account_prepare()");
    }
  });

  it("preserves a committed corpus key when the publish result is transport-ambiguous", async () => {
    const identity = await createIdentity("publication-ambiguous-commit");
    const runId = await createRun(identity,"publication-ambiguous-commit");
    const publishToken = await grant(identity,runId,"PUBLISH","e",new Date());
    const ambiguousRepository = new Proxy(repository,{
      get(target,property,receiver) {
        if (property==="publish") return async (
          input: Parameters<PostgresPublicationRepository["publish"]>[0]
        ): Promise<boolean> => {
          expect(await target.publish(input)).toBe(true);
          throw new Error("SIMULATED_AMBIGUOUS_COMMIT");
        };
        const value = Reflect.get(target,property,receiver) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      }
    }) as PostgresPublicationRepository;
    const application = new PostgresPublicationApplication(
      ambiguousRepository,publicationCipher,undefined,cleanupRepository
    );
    const asOf = new Date().toISOString();
    await expect(application.publish({
      contentCheck: { check: async () => ({ outcome: "ALLOW" }) },
      runId,
      // The second `as never` sat here. `publish` reads exactly three fields of
      // this object — `userId`, `ownerRef` and `session.session_id`
      // (apps/api/src/publications.ts:226-228, :256) — but its declared type is
      // `AuthenticatedSession`, which also requires `tokenHash`, `csrfTokenHash`
      // and `authKind`, and whose `session` requires `asker_id`, `caller_scope`,
      // `ownership_provenance` and `provisional_identity_model`. Removing the cast
      // means stating all of them: the compiler pins four to literals,
      // `tokenHash` is the fixture's own session hash, and the remaining two are
      // inert on this path (same idiom as
      // tests/integration/s7-authorization-database.test.ts:124).
      authenticated: {
        userId: identity.userId,ownerRef: identity.ownerRef,
        tokenHash: identity.sessionTokenHash,
        csrfTokenHash: `hash:csrf:${identity.sessionId}`,
        authKind: "cookie" as const,
        session: {
          session_id: identity.sessionId,asker_id: identity.ownerRef,
          caller_scope: "ASKER",ownership_provenance: "server_session",
          provisional_identity_model: false
        }
      },
      grantToken: publishToken,
      source,
      // F-S8-FIXTURE-CONTRACT-PARSED. This fixture used to be an inline literal
      // under `as never`, and that cast is what hid its missing required fields
      // from the compiler for twelve days: the omission surfaced at runtime, in
      // the projection, instead of at typecheck. `buildFairShapedAnswer`
      // (tests/support/v2uiFixtures.ts:9) runs `AnswerSchema.parse`, so the next
      // field the contract makes required fails the COMPILER here, and the
      // overrides below are the only thing this row actually varies.
      // `publish` maps `nodes` and `edges` into the public projection before it
      // calls the repository, so the builder's parsed two-node/one-edge graph is
      // what the projection, its PublicDebate parse and the readback at the end
      // run against; nothing in this row asserts node or edge content.
      // `confidence_band: "moderate"` is NOT carried over. The literal set it with no
      // `band_ceiling`, and AnswerSchema refuses that pair
      // (packages/contract/src/index.ts:647-648, "confidence_band and band_ceiling must be
      // present together") — so the row's authored answer had been contract-INVALID the whole
      // time, and the cast is precisely why no one knew. Nothing here asserts the band, and a
      // real `band_ceiling` would mean inventing a register_row_key/register_version/source_ref
      // triple for a row about transport ambiguity, so the builder's null pair stands.
      answer: buildFairShapedAnswer({
        run_ref: runId,terminal: "SERVED",question_line: "ambiguous public question",
        verdict_state: "SUPPORTED",
        composed_text: [{
          segment_id: "seg:ambiguous-1",text: "ambiguous public answer",
          load_bearing: true,served_number_refs: []
        }],
        badges: [],residual_objections: [],reversal_point: "new evidence",as_of: asOf
      })
    })).rejects.toThrow("SIMULATED_AMBIGUOUS_COMMIT");
    const committed = await database.pool.query<{ publication_ref: string }>(`
      SELECT snapshot.publication_ref FROM serve.publication_snapshot AS snapshot
      WHERE snapshot.run_id=$1
    `, [runId]);
    expect(committed.rows).toHaveLength(1);
    const publicationRef = committed.rows[0]!.publication_ref;
    expect(await publicationCipher.keyReadable(publicationRef)).toBe(true);
    expect((await database.pool.query(
      "SELECT 1 FROM serve.publication_key_provision_intent WHERE publication_ref=$1",
      [publicationRef]
    )).rowCount).toBe(0);
    await expect(application.readPublicDebate(publicationRef)).resolves.toMatchObject({
      public_ref: publicationRef,question: "ambiguous public question"
    });
  });

  it("serializes double publish and kills grant reuse, cross-action, and cross-target mutants", async () => {
    const identity = await createIdentity("race");
    const runId = await createRun(identity, "race");
    const otherRunId = await createRun(identity, "other");
    const occurredAt = new Date();
    const tokenA = await grant(identity, runId, "PUBLISH", "s", occurredAt);
    const tokenB = await grant(identity, runId, "PUBLISH", "t", occurredAt);
    const refs = [randomUUID(), randomUUID()] as const;
    const outcomes = await Promise.all(refs.map(async (publicationRef, index) => repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", index === 0 ? tokenA : tokenB),
      occurredAt, source, publicationRef, expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, `race-${index}`)
    })));
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const winner = refs[outcomes[0] ? 0 : 1];
    expect(await repository.revalidatePublic(runId, winner)).toBe(true);

    // Put the run back in a genuinely eligible PRIVATE state before replaying
    // the consumed winning grant; state alone can no longer reject the mutant.
    const unpublishToken = await grant(identity, runId, "UNPUBLISH", "0", new Date());
    expect(await repository.unpublish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", unpublishToken),
      occurredAt: new Date(), source
    })).toBe(winner);

    const reuseRef = randomUUID();
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", outcomes[0] ? tokenA : tokenB),
      occurredAt: new Date(occurredAt.getTime() + 1_000), source,
      publicationRef: reuseRef, expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(reuseRef, runId, "reuse")
    })).toBe(false);
    const wrongAction = await grant(identity, otherRunId, "UNPUBLISH", "u", occurredAt);
    const wrongRef = randomUUID();
    expect(await repository.publish({
      runId: otherRunId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", wrongAction),
      occurredAt, source, publicationRef: wrongRef, expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(wrongRef, otherRunId, "wrong-action")
    })).toBe(false);
    const crossTarget = await grant(identity, otherRunId, "PUBLISH", "v", occurredAt);
    const crossRef = randomUUID();
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", crossTarget),
      occurredAt, source, publicationRef: crossRef, expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(crossRef, runId, "cross-target")
    })).toBe(false);
    const alternateSessionId = randomUUID();
    await database.pool.query(`
      INSERT INTO identity.session (
        session_id,user_id,token_hash,csrf_token_hash,binding_context,
        created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at
      ) VALUES ($1,$2,$3,$4,'{}'::jsonb,clock_timestamp(),clock_timestamp(),
        clock_timestamp()+interval '1 hour',clock_timestamp()+interval '2 hours',clock_timestamp())
    `, [alternateSessionId, identity.userId, hash("7"), hash("8")]);
    const wrongSessionRef = randomUUID();
    expect(await repository.publish({
      runId: otherRunId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: alternateSessionId, grantTokenHash: hashToken("step-up-grant", crossTarget),
      occurredAt, source, publicationRef: wrongSessionRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(wrongSessionRef, otherRunId, "cross-session")
    })).toBe(false);
  });

  it("creates the exact step-up grant atomically without probing whether its target exists", async () => {
    const identity = await createIdentity("stepup");
    const authorizationClient = await database.pool.connect();
    await authorizationClient.query("SET ROLE debateai_authorization_runtime");
    const repository = new PostgresSessionRepository(
      poolWithHeldRuntimeClient(authorizationClient), fakeAuditHasher
    );
    const occurredAt = new Date();
    const targetRunId = randomUUID();
    const grantTokenHash = hash("w");
    const loginIdentity: LoginIdentityRecord = Object.freeze({
      userId: identity.userId,
      ownerRef: identity.ownerRef,
      auditToken: identity.auditToken,
      passwordHash: identity.passwordHash,
      factorId: identity.factorId,
      secretCiphertext: {} as CryptoEnvelope,
      lastAcceptedStep: 10
    });
    try {
      expect(await repository.rotateAfterStepUp({
        identity: loginIdentity,
        currentSessionId: identity.sessionId,
        currentTokenHash: identity.sessionTokenHash,
        acceptedStep: 11,
        replacementTokenHash: hash("x"),
        replacementCsrfHash: hash("y"),
        bindingContext: { user_agent_hash: hash("z") },
        occurredAt,
        idleExpiresAt: new Date(occurredAt.getTime() + 60_000),
        source,
        grant: {
          grantId: randomUUID(), grantTokenHash, action: "PUBLISH",
          targetRunId, expiresAt: new Date(occurredAt.getTime() + 30_000)
        }
      })).toBe(true);
      expect((await database.pool.query<{
        action: string; target_run_id: string; token_hash: string;
      }>(`
        SELECT action,target_run_id,token_hash FROM identity.step_up_grant
        WHERE session_id=$1
      `, [identity.sessionId])).rows).toEqual([{
        action: "PUBLISH", target_run_id: targetRunId, token_hash: grantTokenHash
      }]);
      expect((await database.pool.query<{ token_hash: string }>(
        "SELECT token_hash FROM identity.session WHERE session_id=$1",
        [identity.sessionId]
      )).rows[0]?.token_hash).toBe(hash("x"));

      // Replaying the same accepted TOTP step rolls back both rotation and grant.
      expect(await repository.rotateAfterStepUp({
        identity: { ...loginIdentity, lastAcceptedStep: 11 },
        currentSessionId: identity.sessionId,
        currentTokenHash: hash("x"),
        acceptedStep: 11,
        replacementTokenHash: hash("1"),
        replacementCsrfHash: hash("2"),
        bindingContext: { user_agent_hash: hash("3") },
        occurredAt: new Date(occurredAt.getTime() + 1_000),
        idleExpiresAt: new Date(occurredAt.getTime() + 61_000),
        source,
        grant: {
          grantId: randomUUID(), grantTokenHash: hash("4"), action: "UNPUBLISH",
          targetRunId, expiresAt: new Date(occurredAt.getTime() + 31_000)
        }
      })).toBe(false);
      expect((await database.pool.query(
        "SELECT 1 FROM identity.step_up_grant WHERE session_id=$1",
        [identity.sessionId]
      )).rowCount).toBe(1);
    } finally {
      await authorizationClient.query("RESET ROLE").catch(() => undefined);
      authorizationClient.release();
    }
  });

  it("uses the final database clock so a backdated caller cannot revive an expired grant", async () => {
    const identity = await createIdentity("expired-db-clock");
    const runId = await createRun(identity, "expired-db-clock");
    const publicationRef = randomUUID();
    const token = "e".repeat(43);
    const presentedAt = new Date();
    await database.pool.query(`
      INSERT INTO identity.step_up_grant (
        step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
        issued_at,expires_at,consumed_at
      ) VALUES ($1,$2,$3,$4,'PUBLISH',$5,clock_timestamp()-interval '1 second',
        clock_timestamp()+interval '150 milliseconds',NULL)
    `, [randomUUID(), hashToken("step-up-grant", token), identity.sessionId, identity.userId, runId]);
    expect(await repository.preflightGrant({
      runId, userId: identity.userId, sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", token)
    }, "PUBLISH")).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 225));
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", token),
      occurredAt: presentedAt, source, publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, "expired-db-clock")
    })).toBe(false);
    expect((await database.pool.query(
      "SELECT 1 FROM serve.publication_snapshot WHERE publication_ref=$1", [publicationRef]
    )).rowCount).toBe(0);
  });

  it("audits authenticated publish and unpublish denials without run or content identifiers", async () => {
    const identity = await createIdentity("denied-audit");
    const runId = await createRun(identity, "denied-audit");
    const publicationRef = randomUUID();
    const publishGrant = await grant(identity, runId, "PUBLISH", "d", new Date());
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", publishGrant),
      occurredAt: new Date(), source, publicationRef,
      expectedPseudonym: "wrong-pseudonym",
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, "denied-audit")
    })).toBe(false);

    const unpublishGrant = await grant(identity, runId, "UNPUBLISH", "f", new Date());
    expect(await repository.unpublish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", unpublishGrant),
      occurredAt: new Date(), source
    })).toBeNull();

    const denied = await database.pool.query<{
      actor_key_ref: string; event_type: string; target_type: string; target_id: string;
      decision: string; success: boolean; justification: string | null;
    }>(`
      SELECT actor_key_ref,event_type,target_type,target_id,decision,success,justification
      FROM identity.audit_event AS audit
      JOIN identity.publication_event_binding AS binding
        ON binding.denied_audit_id=audit.audit_id
          AND binding.denied_audit_actor_ref::text=audit.actor_key_ref
      WHERE audit.event_type='debate.publication.denied'
        AND binding.run_id=$1 AND binding.user_id=$2
      ORDER BY audit.occurred_at,audit.audit_id
    `, [runId,identity.userId]);
    expect(denied.rows).toHaveLength(2);
    for (const row of denied.rows) {
      expect(row).toMatchObject({
        event_type: "debate.publication.denied",
        target_type: "debate.publication_attempt",
        decision: "DENY",
        success: false,
        justification: "PUBLICATION_TRANSITION_DENIED"
      });
      expect(row.target_id).toMatch(/^[0-9a-f-]{36}$/i);
      expect(row.actor_key_ref).toMatch(/^[0-9a-f-]{36}$/i);
      expect(row.actor_key_ref).not.toBe(identity.auditToken);
      expect([runId, publicationRef]).not.toContain(row.target_id);
    }
    const serialized = JSON.stringify(denied.rows);
    for (const forbidden of [
      identity.userId, identity.ownerRef, identity.pseudonym, runId,
      publicationRef, "S8 private question denied-audit", "public answer denied-audit"
    ]) expect(serialized).not.toContain(forbidden);
    expect(verifyChain(await readAuditChain())).toBe(true);
  });

  it("audits authenticated grant-preflight denials opaquely without source KDF work", async () => {
    const identity = await createIdentity("preflight-denied-audit");
    const runId = await createRun(identity, "preflight-denied-audit");
    const publicationRef = randomUUID();
    const requestId = `request:${randomUUID()}`;
    expect(await repository.auditAuthenticatedPreflightDenial({
      userId: identity.userId,
      sessionId: identity.sessionId,
      occurredAt: new Date(),
      requestId
    })).toBe(true);

    expect(await repository.auditAuthenticatedPreflightDenial({
      userId: identity.userId,
      sessionId: randomUUID(),
      occurredAt: new Date(),
      requestId: `request:${randomUUID()}`
    })).toBe(false);

    const denied = await database.pool.query<{
      actor_key_ref: string; event_type: string; target_type: string; target_id: string;
      source_context: Record<string, unknown>; decision: string; success: boolean;
      justification: string | null;
    }>(`
      SELECT actor_key_ref,event_type,target_type,target_id,source_context,
        decision,success,justification
      FROM identity.audit_event AS audit
      JOIN identity.publication_event_binding AS binding
        ON binding.audit_id=audit.audit_id
          AND binding.audit_actor_ref::text=audit.actor_key_ref
      WHERE audit.event_type='debate.publication.preflight_denied'
        AND binding.action='PREFLIGHT_DENIAL'
        AND binding.user_id=$1 AND binding.session_id=$2
    `, [identity.userId,identity.sessionId]);
    expect(denied.rows).toHaveLength(1);
    expect(denied.rows[0]).toMatchObject({
      event_type: "debate.publication.preflight_denied",
      target_type: "debate.publication_attempt",
      source_context: { schema:"s10-publication-preflight-v2" },
      decision: "DENY",
      success: false,
      justification: "PUBLICATION_GRANT_PREFLIGHT_DENIED"
    });
    expect(denied.rows[0]?.target_id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(denied.rows[0]?.actor_key_ref).toMatch(/^[0-9a-f-]{36}$/i);
    expect(denied.rows[0]?.actor_key_ref).not.toBe(identity.auditToken);
    const serialized = JSON.stringify(denied.rows);
    for (const forbidden of [
      identity.userId, identity.ownerRef, identity.pseudonym, identity.sessionId,
      runId, publicationRef, source.ip, source.userAgent,
      "S8 private question preflight-denied-audit"
    ]) expect(serialized).not.toContain(forbidden);
    expect(verifyChain(await readAuditChain())).toBe(true);
  });

  it("refuses corpus publication of an owned legacy plaintext run", async () => {
    const identity = await createIdentity("legacy-plaintext");
    const runId = await createRun(
      identity,"legacy-plaintext",unconfiguredPool(database.pool),true
    );
    await database.pool.query(
      "SELECT core.append_run_ownership_event($1,$2)",[runId,identity.ownerRef]
    );
    expect((await database.pool.query<{ content_encryption_version: number | null }>(
      "SELECT content_encryption_version FROM core.run WHERE run_id=$1", [runId]
    )).rows[0]?.content_encryption_version).toBeNull();
    const occurredAt = new Date();
    const token = await grant(identity, runId, "PUBLISH", "l", occurredAt);
    const publicationRef = randomUUID();
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", token),
      occurredAt, source, publicationRef, expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, "legacy-plaintext")
    })).toBe(false);
    expect((await database.pool.query(
      "SELECT 1 FROM serve.publication_snapshot WHERE publication_ref=$1", [publicationRef]
    )).rowCount).toBe(0);
  });

  it("denies runtime grant/snapshot/event DML and exposes only the atomic transition", async () => {
    const identity = await createIdentity("role");
    const runId = await createRun(identity, "role");
    const publicationRef = randomUUID();
    const contentCiphertext = await encryptedSnapshot(publicationRef, runId, "role");
    const privileges = (await database.pool.query<{
      snapshot_insert: boolean; event_insert: boolean;
      grant_select: boolean; grant_insert: boolean; grant_update: boolean;
      atomic_transition: boolean;
      runtime_grant_mint: boolean; authorization_grant_mint: boolean;
      runtime_can_assume_authorization: boolean;
      legacy_lock: string | null; legacy_snapshot_append: string | null; legacy_event_append: string | null;
    }>(`
      SELECT
        has_table_privilege('debateai_runtime','serve.publication_snapshot','INSERT') AS snapshot_insert,
        has_table_privilege('debateai_runtime','core.run_visibility_event','INSERT') AS event_insert,
        has_table_privilege('debateai_runtime','identity.step_up_grant','SELECT') AS grant_select,
        has_table_privilege('debateai_runtime','identity.step_up_grant','INSERT') AS grant_insert,
        has_table_privilege('debateai_runtime','identity.step_up_grant','UPDATE') AS grant_update,
        has_function_privilege('debateai_runtime',
          'core.transition_run_publication(uuid,uuid,uuid,uuid,uuid,text,text,uuid,text,jsonb,timestamptz,uuid,uuid,uuid)',
          'EXECUTE') AS atomic_transition,
        has_function_privilege('debateai_runtime',
          'identity.rotate_session_after_step_up_with_audit(uuid,uuid,text,uuid,bigint,uuid,text,text,text,jsonb,timestamptz,uuid,text,text,uuid,timestamptz,jsonb)',
          'EXECUTE') AS runtime_grant_mint,
        has_function_privilege('debateai_authorization_runtime',
          'identity.rotate_session_after_step_up_with_audit(uuid,uuid,text,uuid,bigint,uuid,text,text,text,jsonb,timestamptz,uuid,text,text,uuid,timestamptz,jsonb)',
          'EXECUTE') AS authorization_grant_mint,
        pg_has_role('debateai_runtime','debateai_authorization_runtime','MEMBER')
          AS runtime_can_assume_authorization,
        to_regprocedure('core.lock_run_for_publication(uuid)')::text AS legacy_lock,
        to_regprocedure('serve.append_publication_snapshot(uuid,uuid,jsonb,timestamptz)')::text
          AS legacy_snapshot_append,
        to_regprocedure('core.append_run_visibility_event(uuid,uuid,uuid,text,uuid,text,timestamptz)')::text
          AS legacy_event_append
    `)).rows[0];
    expect(privileges).toEqual({
      snapshot_insert: false, event_insert: false,
      grant_select: false, grant_insert: false, grant_update: false,
      atomic_transition: true,
      runtime_grant_mint: false, authorization_grant_mint: true,
      runtime_can_assume_authorization: false,
      legacy_lock: null, legacy_snapshot_append: null, legacy_event_append: null
    });

    const runtime = await database.pool.connect();
    try {
      await runtime.query("SET ROLE debateai_runtime");
      // COR-N3 (t_b5865189): serve.publication_snapshot has row security (0126), whose WITH CHECK refuses this bare role's
      // row with 42501 too (measured with INSERT granted: it does, before any trigger), so the missing INSERT grant is
      // pinned by the ACL message, not by the code alone. The visibility-event INSERT below needs no message: granted,
      // a BEFORE trigger refuses it first with its own error.
      await expect(runtime.query(`
        INSERT INTO serve.publication_snapshot (
          publication_ref,run_id,format_version,content_ciphertext,created_at
        ) VALUES ($1,$2,1,$3::jsonb,now())
      `, [publicationRef, runId, JSON.stringify(contentCiphertext)]))
        .rejects.toMatchObject({ code: "42501", message: "permission denied for table publication_snapshot" });
      await expect(runtime.query(`
        INSERT INTO core.run_visibility_event (
          run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,
          warning_version,occurred_at,at_seq
        ) VALUES ($1,$2,$3,'PUBLISHED',$4,'PUBLIC_INDEXED_V1',now(),1)
      `, [randomUUID(), runId, publicationRef, identity.auditToken]))
        .rejects.toMatchObject({ code: "42501" });
      await expect(runtime.query(`
        INSERT INTO identity.step_up_grant (
          step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
          issued_at,expires_at,consumed_at
        ) VALUES ($1,$2,$3,$4,'PUBLISH',$5,now(),now()+interval '1 minute',NULL)
      `, [randomUUID(), hash("a"), identity.sessionId, identity.userId, runId]))
        .rejects.toMatchObject({ code: "42501" });
      await expect(runtime.query(
        "UPDATE identity.step_up_grant SET consumed_at=NULL WHERE target_run_id=$1", [runId]
      )).rejects.toMatchObject({ code: "42501" });
      const attempted = await runtime.query<{ publication_ref: string | null }>(`
        SELECT core.transition_run_publication(
          $1,$2,$3,$4,$5,$6,'PUBLISH',$7,$8,$9::jsonb,$10,$11,$12,$13
        ) AS publication_ref
      `, [
        randomUUID(), runId, identity.userId, identity.ownerRef, identity.sessionId,
        hash("b"), publicationRef, identity.pseudonym, JSON.stringify(contentCiphertext),
        new Date(), randomUUID(), randomUUID(), randomUUID()
      ]);
      expect(attempted.rows[0]?.publication_ref).toBeNull();
      // COR-N3 (t_b5865189): counted on the superuser pool, which sees every row. As the bare runtime role, with no
      // account context, row security (0126) hides every snapshot, so a 0 there held whether or not one was written.
      expect((await database.pool.query(
        "SELECT 1 FROM serve.publication_snapshot WHERE publication_ref=$1", [publicationRef]
      )).rowCount).toBe(0);
    } finally {
      await runtime.query("RESET ROLE").catch(() => undefined);
      runtime.release();
    }
  });

  it("executes the complete repository publication transaction as debateai_runtime", async () => {
    const identity = await createIdentity("runtimepath");
    const runId = await createRun(identity, "runtimepath");
    const occurredAt = new Date();
    const grantToken = await grant(identity, runId, "PUBLISH", "5", occurredAt);
    const publicationRef = randomUUID();
    const held = await database.pool.connect();
    try {
      await held.query("SET ROLE debateai_runtime");
      const runtimeRepository = new PostgresPublicationRepository(
        poolWithHeldRuntimeClient(held),
        fakeAuditHasher
      );
      expect(await runtimeRepository.publish({
        runId,
        userId: identity.userId,
        ownerRef: identity.ownerRef,
        sessionId: identity.sessionId,
        grantTokenHash: hashToken("step-up-grant", grantToken),
        occurredAt,
        source,
        publicationRef,
        expectedPseudonym: identity.pseudonym,
        contentCiphertext: await encryptedSnapshot(publicationRef, runId, "runtimepath")
      })).toBe(true);
    } finally {
      await held.query("RESET ROLE").catch(() => undefined);
      held.release();
    }
    expect(await repository.revalidatePublic(runId, publicationRef)).toBe(true);
  });

  // Publishing and taking back are two database calls each, a reservation and the transition, and nothing is held between the two: which
  // transition comes first is decided where the transitions wait, not by which was sent first. Each is held here after its reservation, so
  // the order in which they wait for the run is the test's, checked in the database, and not the scheduler's.
  it.each([
    ["publish waits first: the debate goes public and is then taken back", "PUBLISH"],
    ["the take-back waits first: there is nothing to take back, and the debate goes public", "UNPUBLISH"]
  ] as const)("runs publish and take-back one after the other on the held run lock, in the order they wait; %s", async (_name, first) => {
    const identity = await createIdentity("publish-unpublish");
    const runId = await createRun(identity, "publish-unpublish");
    const occurredAt = new Date();
    const publicationRef = randomUUID();
    const publishGrant = await grant(identity, runId, "PUBLISH", "6", occurredAt);
    const unpublishGrant = await grant(identity, runId, "UNPUBLISH", "7", occurredAt);
    const contentCiphertext = await encryptedSnapshot(publicationRef, runId, "publish-unpublish");
    const latch = () => {
      let open: () => void = () => undefined;
      const opened = new Promise<void>((resolve) => { open = resolve; });
      return { open, opened };
    };
    const steps = { PUBLISH: { reserved: latch(), go: latch() }, UNPUBLISH: { reserved: latch(), go: latch() } };
    const held = new PostgresPublicationRepository(runtimePool, fakeAuditHasher);
    const reserve = held["reserveEventRefs"].bind(held);
    Object.assign(held, { reserveEventRefs: async (input: Parameters<typeof reserve>[0]) => {
      const refs = await reserve(input);
      const step = steps[input.action as "PUBLISH" | "UNPUBLISH"];
      step.reserved.open();
      await step.go.opened;
      return refs;
    } });
    const stepped = asRequests(held);
    const blocker = await database.pool.connect();
    /** The one transition that waits for `holder` to let go, by its backend. */
    const waitingFor = async (holder: number): Promise<number> => vi.waitFor(async () => {
      const { rows } = await database.pool.query<{ pid: number }>(
        "SELECT pid FROM pg_stat_activity WHERE $1::integer = ANY(pg_blocking_pids(pid)) AND query LIKE '%core.transition_run_publication%'", [holder]);
      expect(rows).toHaveLength(1);
      return rows[0]!.pid;
    }, { timeout: 10_000, interval: 20 });
    try {
      const holder = (await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", [runId]);
      const operations = {
        PUBLISH: stepped.publish({ runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId,
          grantTokenHash: hashToken("step-up-grant", publishGrant), occurredAt, source, publicationRef, expectedPseudonym: identity.pseudonym, contentCiphertext }),
        UNPUBLISH: stepped.unpublish({ runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId,
          grantTokenHash: hashToken("step-up-grant", unpublishGrant), occurredAt: new Date(occurredAt.getTime() + 1), source })
      };
      // The reservations wait for the run too.
      await expectStillPending(Promise.race([steps.PUBLISH.reserved.opened, steps.UNPUBLISH.reserved.opened]));
      await blocker.query("COMMIT");
      await Promise.all([steps.PUBLISH.reserved.opened, steps.UNPUBLISH.reserved.opened]);
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", [runId]);
      steps[first].go.open();
      const ahead = await waitingFor(holder);
      steps[first === "PUBLISH" ? "UNPUBLISH" : "PUBLISH"].go.open();
      expect(await waitingFor(ahead)).not.toBe(ahead);
      await blocker.query("COMMIT");
      expect(await operations.PUBLISH).toBe(true);
      expect(await operations.UNPUBLISH).toBe(first === "PUBLISH" ? publicationRef : null);
      expect(await repository.revalidatePublic(runId, publicationRef)).toBe(first === "UNPUBLISH");
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
      for (const step of Object.values(steps)) step.go.open();
    }
  });

  it("serializes publish while rejecting encrypted ownership transfer", async () => {
    const original = await createIdentity("claim-original");
    const claimant = await createIdentity("claim-next");
    const runId = await createRun(original, "claim-race");
    const occurredAt = new Date();
    const publicationRef = randomUUID();
    const publishGrant = await grant(original, runId, "PUBLISH", "8", occurredAt);
    const contentCiphertext = await encryptedSnapshot(publicationRef,runId,"claim-race");
    const blocker = await database.pool.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", [runId]);
    const published = repository.publish({
      runId, userId: original.userId, ownerRef: original.ownerRef,
      sessionId: original.sessionId, grantTokenHash: hashToken("step-up-grant", publishGrant),
      occurredAt, source, publicationRef, expectedPseudonym: original.pseudonym,
      contentCiphertext
    });
    await expectStillPending(published);
    await expect(blocker.query(
      "SELECT core.append_run_ownership_event($1,$2)",[runId,claimant.ownerRef]
    )).rejects.toMatchObject({
      code:"23514",message:"ENCRYPTED_RUN_OWNER_TRANSFER_REQUIRES_REWRAP"
    });
    await blocker.query("ROLLBACK");
    await blocker.query("BEGIN");
    await blocker.query("SELECT 1");
    await blocker.query("COMMIT");
    blocker.release();
    expect(await published).toBe(true);
    expect((await database.pool.query<{ owned: boolean }>(
      "SELECT core.run_is_owned_by($1,$2,NULL) AS owned", [runId, original.ownerRef]
    )).rows[0]?.owned).toBe(true);
    expect(await repository.revalidatePublic(runId, publicationRef)).toBe(true);
  });

  it("serializes publish against identity shredding and never leaves a user-key dependency", async () => {
    const identity = await createIdentity("shred-race");
    const runId = await createRun(identity, "shred-race");
    const occurredAt = new Date();
    const publicationRef = randomUUID();
    const publishGrant = await grant(identity, runId, "PUBLISH", "9", occurredAt);
    const contentCiphertext = await encryptedSnapshot(publicationRef,runId,"shred-race");
    const blocker = await database.pool.connect();
    try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT identity.lock_security_subjects($1::uuid[])", [[identity.userId]]);
    await blocker.query("SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", [runId]);
    const published = repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef,
      sessionId: identity.sessionId, grantTokenHash: hashToken("step-up-grant", publishGrant),
      occurredAt, source, publicationRef, expectedPseudonym: identity.pseudonym,
      contentCiphertext
    });
    await expectStillPending(published);
    userDeks.get(identity.userId)?.fill(0);
    userDeks.delete(identity.userId);
    userIdsByOwnerRef.delete(identity.ownerRef);
    // The erasure winner follows the subject prefix and deletes on that same transaction.
    await blocker.query('DELETE FROM identity."user" WHERE user_id=$1', [identity.userId]);
    await blocker.query("COMMIT");
    expect(await published).toBe(false);
    expect(await repository.readPublic(publicationRef)).toBeNull();
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      blocker.release();
    }
  });
});

describe("DPD-S01 delete public debates at account erasure", () => {
  let erasurePool: Pool;
  let erasureRepository: PostgresAccountErasureRepository;
  const publications = () => new PostgresPublicationApplication(repository,publicationCipher,undefined,cleanupRepository);
  const askApplication: AskApplication = {
    withContentLease:async (_runId,use)=>use(),
    submit:async ()=>({ run_ref:randomUUID(),status:"QUEUED" }),
    readAnswer:async ()=>null,readRunAnswer:async ()=>null,readRun:async ()=>null,
    readAnswerIndex:async (_session,limit,offset)=>({ items:[],open_runs:[],limit,offset,total:0 }),
    readInspection:async ()=>null,readLedgerDigest:async ()=>null,readNode:async ()=>null,
    recordInvestigation:async ()=>null,unlinkMemoryLink:async ()=>null,
    readDeployment:async ()=>({
      register:{ register_version:1,rows:[] },scorecards:[],model_ledger:[],
      fleet:{ state:"UNAVAILABLE",reason:"NO_TYPED_FLEET_SOURCE" }
    }),
    events:async function*() {}
  };
  async function httpSnapshot(refs:readonly string[]) {
    const api=buildApi({ application:askApplication,publications:publications() });
    try {
      return {
        refs:await Promise.all(refs.map(async ref=>{
          const response=await api.inject({ method:"GET",url:`/v1/public/debates/${ref}` });
          return { statusCode:response.statusCode,body:response.body,
            keyReadable:await publicationCipher.keyReadable(ref) };
        })),
        list:(await api.inject({
          method:"GET",url:"/v1/public/debates?limit=100&offset=0"
        })).body
      };
    } finally { await api.close(); }
  }
  async function publicRead(ref:string) {
    const api=buildApi({ application:askApplication,publications:publications() });
    try {
      const response=await api.inject({ method:"GET",url:`/v1/public/debates/${ref}` });
      return { statusCode:response.statusCode,body:response.body };
    } finally { await api.close(); }
  }
  async function identityWithGrant(label:string) {
    const identity=await createIdentity(`dpd-${label}`);
    const token=`dpd-${randomUUID()}`;
    const grantTokenHash=hashToken("step-up-grant",token);
    await database.pool.query(`
      INSERT INTO identity.channel_binding(
        channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at
      ) VALUES ($1,$2,'email','{}'::jsonb,'verified',clock_timestamp(),clock_timestamp())
    `,[randomUUID(),identity.userId]);
    await database.pool.query(`
      INSERT INTO identity.step_up_grant(
        step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
        target_account_id,issued_at,expires_at,consumed_at
      ) VALUES ($1,$2,$3,$4,'DELETE_ACCOUNT',NULL,$4,
        clock_timestamp()-interval '1 second',clock_timestamp()+interval '10 minutes',NULL)
    `,[randomUUID(),grantTokenHash,identity.sessionId,identity.userId]);
    return { identity,grantTokenHash };
  }
  async function publish(identity:Identity,label:string) {
    const runId=await createRun(identity,`dpd-${label}`);
    const ref=randomUUID();
    const publishedAt=new Date("2026-08-24T00:00:00.000Z");
    const token=await grant(identity,runId,"PUBLISH",label,publishedAt);
    expect(await repository.publish({
      runId,userId:identity.userId,ownerRef:identity.ownerRef,sessionId:identity.sessionId,
      grantTokenHash:hashToken("step-up-grant",token),occurredAt:publishedAt,source,
      publicationRef:ref,expectedPseudonym:identity.pseudonym,
      contentCiphertext:await encryptedSnapshot(ref,runId,`dpd-${label}`)
    })).toBe(true);
    return { runId,ref };
  }
  // R22 decision 21: the code always asks to keep. `stored` writes a request's old choice through 0110's frozen function, as a row from before the release holds it.
  async function schedule(fixture:Awaited<ReturnType<typeof identityWithGrant>>,stored:boolean) {
    if (!stored) return erasureRepository.schedule({
      userId:fixture.identity.userId,ownerRef:fixture.identity.ownerRef,
      sessionId:fixture.identity.sessionId,grantTokenHash:fixture.grantTokenHash
    });
    const row=(await withMailLocale(erasurePool,"en",(client)=>client.query<{
      erasure_id:string;status:"SCHEDULED"|"DUE"|"PROCESSING";execute_at:Date;cancellation_ref:string;
    }>("SELECT * FROM identity.schedule_account_erasure($1,$2,$3,$4,true)",
      [fixture.identity.userId,fixture.identity.ownerRef,fixture.identity.sessionId,fixture.grantTokenHash]))).rows[0];
    return row===undefined ? null : { erasureId:row.erasure_id,status:row.status,executeAt:row.execute_at,cancellationRef:row.cancellation_ref };
  }
  async function due(userId:string) {
    await database.pool.query(`
      UPDATE identity.account_erasure_request
      SET requested_at=requested_at-interval '604800 seconds',
          execute_at=execute_at-interval '604800 seconds'
      WHERE user_id=$1 AND prepared_at IS NULL AND cancelled_at IS NULL
    `,[userId]);
  }
  async function ackNotifications() {
    for (const claim of await erasureRepository.claimNotifications()) {
      expect(await erasureRepository.acknowledgeNotification(
        claim.messageId,claim.claimToken
      )).toBe(true);
    }
  }
  async function prepare(erasureId:string) {
    const preview=await erasureRepository.preview(erasureId);
    expect(preview).not.toBeNull();
    return erasureRepository.prepare(
      erasureId,preview!.runIds,preview!.legacyRunIds,preview!.publishedRunIds
    );
  }
  async function expectForgedVersion3Refused(input:{
    erasureId:string;runId:string;ref:string;prepared:boolean;
    preparedRefs:readonly string[];state?:"PRIVATE"|"PUBLISHED";
    withoutShapeCheck?:boolean;
    cancelled?:boolean;committed?:boolean;dropChecks?:readonly string[];
    latestPublished?:Readonly<{runId:string;ref:string}>;
  }) {
    const client=await database.pool.connect();
    try {
      await client.query("BEGIN");
      // The base row-shape CHECK itself forbids a prepared refs array before
      // prepared_at. Drop it only inside this rolled-back transaction to prove
      // that the visibility trigger still enforces its independent guard.
      if (input.withoutShapeCheck) await client.query(`
        ALTER TABLE identity.account_erasure_request
        DROP CONSTRAINT account_erasure_request_check3
      `);
      for (const check of input.dropChecks ?? []) await client.query(
        `ALTER TABLE identity.account_erasure_request DROP CONSTRAINT ${check}`
      );
      if (input.latestPublished) {
        await client.query("SET LOCAL session_replication_role=replica");
        await client.query(`
          INSERT INTO core.run_visibility_event(
            run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,
            actor_ref_version,warning_version,occurred_at,at_seq
          ) VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',
            clock_timestamp(),ledger.allocate_sequence())
        `,[randomUUID(),input.latestPublished.runId,input.latestPublished.ref,randomUUID()]);
        await client.query("SET LOCAL session_replication_role=origin");
      }
      const staged=await client.query(`
        UPDATE identity.account_erasure_request
        SET prepared_at=CASE WHEN $2::boolean THEN clock_timestamp() ELSE NULL END,
          prepared_run_ids=$3::uuid[],
          prepared_legacy_run_ids=$3::uuid[],
          prepared_published_run_ids=$3::uuid[],
          prepared_current_publication_refs=$4::uuid[],
          prepared_cleanup_publication_refs=$3::uuid[],
          cancelled_at=CASE WHEN $5::boolean THEN clock_timestamp()+interval '1 second' ELSE cancelled_at END,
          committed_at=CASE WHEN $6::boolean THEN clock_timestamp()+interval '1 second' ELSE committed_at END
        WHERE erasure_id=$1
      `,[input.erasureId,input.prepared,
        input.prepared ? [] : null,input.preparedRefs,
        input.cancelled===true,input.committed===true]);
      expect(staged.rowCount).toBe(1);
      await expect(client.query(`
        INSERT INTO core.run_visibility_event(
          run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,
          actor_ref_version,warning_version,occurred_at,at_seq
        ) VALUES ($1,$2,$3,$4,$5,3,'COPIES_MAY_PERSIST_V1',
          clock_timestamp(),ledger.allocate_sequence())
      `,[randomUUID(),input.runId,input.ref,input.state ?? "PRIVATE",randomUUID()]))
        .rejects.toMatchObject({
          code:"55000",message:"ACCOUNT_ERASURE_REMOVAL_BINDING_REQUIRED"
        });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }
  async function clean(erasureId:string,coordinator=new AccountErasureCoordinator(
    erasureRepository,users,runKeys,publicationCipher,new PostgresSupportShredRepository(database.pool)
  )) {
    for (let round=0;round<4;round++) {
      const outcome=await coordinator.execute(erasureId,source);
      if (outcome==="CLEANED") return outcome;
      await ackNotifications();
      await publications().reconcileKeyCleanup();
    }
    throw new Error("DPD_ERASURE_DID_NOT_CLEAN_WITHIN_FOUR_ROUNDS");
  }
  beforeAll(async ()=>{
    const role=`dpd_erasure_${randomUUID().replaceAll("-","")}`;
    const password=`dpd-${randomUUID()}`;
    await database.pool.query(`
      CREATE ROLE ${role} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
        NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      GRANT debateai_erasure_runtime TO ${role}
    `);
    const url=new URL(database.connectionString);
    url.username=role;url.password=password;
    erasurePool=createPool(url.toString());
    erasureRepository=new PostgresAccountErasureRepository(erasurePool,fakeAuditHasher);
    expect((await erasurePool.query<{ rolsuper:boolean }>(
      "SELECT rolsuper FROM pg_roles WHERE rolname=current_user"
    )).rows[0]!.rolsuper).toBe(false);
  });
  afterAll(async ()=>{ await erasurePool?.end(); });

  it("DPD-S01 R12 an erasure request inserted without the column reads keep",async ()=>{
    const { identity }=await identityWithGrant("default");
    const row=(await database.pool.query<{ erasure_id:string;delete_public_debates:boolean }>(`
      INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at)
      VALUES ($1,clock_timestamp(),clock_timestamp()+interval '604800 seconds')
      RETURNING erasure_id,delete_public_debates
    `,[identity.userId])).rows[0]!;
    await database.pool.query("DELETE FROM identity.account_erasure_request WHERE erasure_id=$1",[row.erasure_id]);
    expect(row.delete_public_debates).toBe(false);
    expect((await database.pool.query<{ column_default:string;is_nullable:string }>(`
      SELECT column_default,is_nullable FROM information_schema.columns
      WHERE table_schema='identity' AND table_name='account_erasure_request'
        AND column_name='delete_public_debates'
    `)).rows[0]).toEqual({ column_default:"false",is_nullable:"NO" });
  });

  it("R22 decision 21 a request through the repository stores keep",async ()=>{
    const fixture=await identityWithGrant("always-keep");
    const scheduled=await schedule(fixture,false);
    expect((await database.pool.query("SELECT delete_public_debates FROM identity.account_erasure_request WHERE erasure_id=$1",[scheduled!.erasureId])).rows[0]?.delete_public_debates).toBe(false);
    expect(Object.keys(scheduled!)).not.toContain("deletePublicDebates");
  });

  it("DPD-S01 R9 R12 R13 an idempotent retry returns the stored row and leaves its old choice as it is",async ()=>{
    const fixture=await identityWithGrant("schedule");
    const first=await schedule(fixture,true);
    expect((await database.pool.query("SELECT delete_public_debates FROM identity.account_erasure_request WHERE erasure_id=$1",[first!.erasureId])).rows[0]?.delete_public_debates).toBe(true);
    const retry=await schedule(fixture,false);
    expect(retry?.erasureId).toBe(first?.erasureId);
    expect((await database.pool.query("SELECT delete_public_debates FROM identity.account_erasure_request WHERE erasure_id=$1",[first!.erasureId])).rows[0]?.delete_public_debates).toBe(true);
    const oldClient=await identityWithGrant("old-client");
    const oldClientRow=(await withMailLocale(erasurePool, 'en', (c) => c.query<{
      erasure_id:string;status:string;execute_at:Date;cancellation_ref:string;
    }>(
      "SELECT * FROM identity.schedule_account_erasure($1,$2,$3,$4)",
      [oldClient.identity.userId,oldClient.identity.ownerRef,
        oldClient.identity.sessionId,oldClient.grantTokenHash]
    ))).rows[0]!;
    expect(Object.keys(oldClientRow).sort()).toEqual([
      "cancellation_ref","erasure_id","execute_at","status"
    ]);
    expect((await database.pool.query<{ delete_public_debates:boolean }>(
      "SELECT delete_public_debates FROM identity.account_erasure_request WHERE erasure_id=$1",
      [oldClientRow.erasure_id]
    )).rows[0]?.delete_public_debates).toBe(false);
    expect(await erasureRepository.current({
      userId:fixture.identity.userId,ownerRef:fixture.identity.ownerRef,
      sessionId:fixture.identity.sessionId
    })).toMatchObject({ status:"SCHEDULED",erasureId:first!.erasureId });
  });

  it("DPD-S01 R16 R17 nothing changes during the grace and cancel restores every public debate",async ()=>{
    const fixture=await identityWithGrant("cancel");
    const refs=[(await publish(fixture.identity,"cancel-1")).ref,
      (await publish(fixture.identity,"cancel-2")).ref];
    const before=await httpSnapshot(refs);
    for (const ref of before.refs) expect(ref.statusCode).toBe(200);
    for (const ref of refs) expect(before.list).toContain(ref);
    const scheduled=await schedule(fixture,false);
    await publications().reconcileKeyCleanup();
    const coordinator=new AccountErasureCoordinator(
      erasureRepository,users,runKeys,publicationCipher
    );
    await coordinator.reconcile(source);
    expect(await httpSnapshot(refs)).toEqual(before);
    await due(fixture.identity.userId);
    await publications().reconcileKeyCleanup();
    expect(await httpSnapshot(refs)).toEqual(before);
    expect(await erasureRepository.cancelCurrent({
      userId:fixture.identity.userId,ownerRef:fixture.identity.ownerRef,
      sessionId:fixture.identity.sessionId,cancellationRef:scheduled!.cancellationRef
    })).toBe(true);
    await publications().reconcileKeyCleanup();
    expect(await httpSnapshot(refs)).toEqual(before);
  });

  it("DPD-S01 R19 finalize refuses a remove request whose removed keys lack cleanup receipts",async ()=>{
    const fixture=await identityWithGrant("receipt");
    await publish(fixture.identity,"receipt");
    const scheduled=await schedule(fixture,true);
    await due(fixture.identity.userId);
    expect(await prepare(scheduled!.erasureId)).toBe("PREPARED");
    await ackNotifications();
    const manifest=await erasureRepository.cleanupManifest(scheduled!.erasureId);
    const finalize=async ()=>(await erasurePool.query<{ outcome:string }>(
      "SELECT identity.finalize_account_erasure($1,clock_timestamp(),clock_timestamp(),$2,0,1,0) AS outcome",
      [scheduled!.erasureId,manifest!.runIds.length]
    )).rows[0]?.outcome;
    expect(await finalize()).toBe("CONTENDED");
    expect((await database.pool.query('SELECT 1 FROM identity."user" WHERE user_id=$1',[fixture.identity.userId])).rowCount).toBe(1);
    await publications().reconcileKeyCleanup();
    expect(await finalize()).toBe("COMMITTED");
  });

  it("DPD-S01 R22 a keep erasure leaves every current public debate as it was, but for its author's name",async ()=>{
    const fixture=await identityWithGrant("keep");
    const refs=[(await publish(fixture.identity,"keep-1")).ref,
      (await publish(fixture.identity,"keep-2")).ref];
    const before=await Promise.all(refs.map(publicRead));
    for (const ref of before) expect(ref.statusCode).toBe(200);
    const beforeList=(await httpSnapshot(refs)).list;
    for (const ref of refs) expect(beforeList).toContain(ref);
    const scheduled=(await schedule(fixture,false))!;
    await due(fixture.identity.userId);
    const keyReadable=vi.fn((ref:string)=>publicationCipher.keyReadable(ref));
    const coordinator=new AccountErasureCoordinator(erasureRepository,users,runKeys,{
      destroy:(ref:string)=>publicationCipher.destroy(ref),
      exists:(ref:string)=>publicationCipher.exists(ref),keyReadable
    },new PostgresSupportShredRepository(database.pool));
    expect(await clean(scheduled.erasureId,coordinator)).toBe("CLEANED");
    // The name is the account's, so it goes with the account; every other byte of the page stands.
    const nameless=(body:string)=>{
      const { author_pseudonym:_name,author_name_gone:_gone,...rest }=JSON.parse(body) as Record<string,unknown>;
      return rest;
    };
    const after=await Promise.all(refs.map(publicRead));
    expect(after.map((read)=>({ statusCode:read.statusCode,page:nameless(read.body) })))
      .toEqual(before.map((read)=>({ statusCode:read.statusCode,page:nameless(read.body) })));
    for (const read of before) expect(JSON.parse(read.body)).toMatchObject({ author_pseudonym:fixture.identity.pseudonym });
    for (const read of after) {
      expect(JSON.parse(read.body)).toMatchObject({ author_pseudonym:"a contributor",author_name_gone:true });
      expect(read.body).not.toContain(fixture.identity.pseudonym);
    }
    for (const ref of refs) expect(keyReadable).toHaveBeenCalledWith(ref);
    expect((await database.pool.query(`
      SELECT delete_public_debates,retained_public_snapshot_count,
        removed_public_snapshot_count,keyless_historical_snapshot_count
      FROM identity.account_erasure_request WHERE erasure_id=$1
    `,[scheduled.erasureId])).rows[0]).toEqual({
      delete_public_debates:false,retained_public_snapshot_count:2,
      removed_public_snapshot_count:0,keyless_historical_snapshot_count:0
    });
    expect(await publicationCipher.exists(refs[0]!)).toBe(true);
  });

  /** 0281: the end game and the advice flag beside a published debate's first copy, under the publication's own key. */
  async function recordPieces(identity:Identity,published:Readonly<{runId:string;ref:string}>) {
    const key=await publicationCipher.open(published.ref,published.runId);
    try {
      const first=key.encrypt({ v:1,end_game:publicEndGame(),settled:{},notebook:{ v:1,entries:[],rests_on:[],written:null } });
      expect(await new PostgresPublicPageRepository(database.pool).recordResult(published.ref,identity.ownerRef,first,key.encrypt(publicAdvicePieceOf(true)))).toBe("RECORDED");
    } finally { key.close(); }
  }
  /** The rows as they stand in the table, whoever may read them. */
  const pieceRows=async (ref:string)=>(await database.pool.query<{ piece:string;content_ciphertext:CryptoEnvelope }>(
    "SELECT piece,content_ciphertext FROM identity.public_debate_result WHERE publication_ref=$1 ORDER BY piece",[ref])).rows;
  const servedPieces=async (ref:string)=>(await new PostgresPublicPageRepository(database.pool).readResult(ref)).map((one)=>one.piece).sort();

  /** 0301: what the page answers about an open point of it and about a card (nothing was dug on these pages). */
  const openPointState=async (ref:string)=>Promise.all([`added:op:${"a".repeat(32)}`,"added:w"].map((place)=>new PostgresPublicTreeRepository(database.pool).readCardState(ref,place)));

  it("0281: an account erased with its public debates: no piece is served and no row of any of them opens, one it had unpublished before included",async ()=>{
    const fixture=await identityWithGrant("pieces-remove");
    const [current,earlier]=[await publish(fixture.identity,"pieces-1"),await publish(fixture.identity,"pieces-2")];
    for (const one of [current,earlier]) await recordPieces(fixture.identity,one);
    const unpublishedAt=new Date();
    const token=await grant(fixture.identity,earlier.runId,"UNPUBLISH","pieces",unpublishedAt);
    expect(await repository.unpublish({ runId:earlier.runId,userId:fixture.identity.userId,ownerRef:fixture.identity.ownerRef,
      sessionId:fixture.identity.sessionId,grantTokenHash:hashToken("step-up-grant",token),occurredAt:unpublishedAt,source })).toBe(earlier.ref);
    expect(await servedPieces(current.ref)).toEqual(["advice","first"]);
    expect(await servedPieces(earlier.ref)).toEqual([]);
    expect(await openPointState(current.ref)).toEqual(["FREE","FREE"]);
    expect(await openPointState(earlier.ref)).toEqual([null,null]);
    // An unpublished page's key goes first: the erasure waits for its receipt.
    await publications().reconcileKeyCleanup();
    const before=new Map([[current.ref,await pieceRows(current.ref)],[earlier.ref,await pieceRows(earlier.ref)]]);
    // A request stored with the old choice "remove" (0110). Its steps as R19 above takes them: the coordinator only checks a public debate's key since R22.
    const scheduled=(await schedule(fixture,true))!;
    await due(fixture.identity.userId);
    expect(await prepare(scheduled.erasureId)).toBe("PREPARED");
    for (const one of [current,earlier]) expect(await servedPieces(one.ref)).toEqual([]);
    await ackNotifications();
    const manifest=(await erasureRepository.cleanupManifest(scheduled.erasureId))!;
    await publications().reconcileKeyCleanup();
    expect((await erasurePool.query<{ outcome:string }>(
      "SELECT identity.finalize_account_erasure($1,clock_timestamp(),clock_timestamp(),$2,0,1,0) AS outcome",[scheduled.erasureId,manifest.runIds.length]
    )).rows[0]?.outcome).toBe("COMMITTED");
    expect((await database.pool.query('SELECT 1 FROM identity."user" WHERE user_id=$1',[fixture.identity.userId])).rowCount).toBe(0);
    for (const one of [current,earlier]) {
      expect(await servedPieces(one.ref)).toEqual([]);
      // 0301: nor does the page say whether an open point of it, or a card, is dug.
      expect(await openPointState(one.ref)).toEqual([null,null]);
      expect((await publicRead(one.ref)).statusCode).toBe(404);
      expect(await publicationCipher.exists(one.ref)).toBe(false);
      for (const row of [...before.get(one.ref)!,...await pieceRows(one.ref)]) {
        await expect((async ()=>{ const key=await publicationCipher.open(one.ref,one.runId); try { return key.decrypt(row.content_ciphertext); } finally { key.close(); } })(),row.piece).rejects.toBeDefined();
      }
    }
  });

  it("0281: an account erased that keeps its public debates (R22 decision 21): their pieces stay with the page, under the page's own key",async ()=>{
    const fixture=await identityWithGrant("pieces-keep");
    const one=await publish(fixture.identity,"pieces-kept");
    await recordPieces(fixture.identity,one);
    const scheduled=(await schedule(fixture,false))!;
    await due(fixture.identity.userId);
    expect(await clean(scheduled.erasureId)).toBe("CLEANED");
    expect((await publicRead(one.ref)).statusCode).toBe(200);
    expect(await servedPieces(one.ref)).toEqual(["advice","first"]);
    expect(await openPointState(one.ref)).toEqual(["FREE","FREE"]);
    const key=await publicationCipher.open(one.ref,one.runId);
    try { expect((await pieceRows(one.ref)).map((row)=>key.decrypt(row.content_ciphertext))[0]).toEqual(publicAdvicePieceOf(true)); } finally { key.close(); }
  });

  // The page reads the first author's name from the account, as it reads a contributor's; the stored copy never holds it.
  // So the erasure that deletes the account is what removes the name, and nothing stored has to be rewritten.
  it("after its author's account is erased, nothing stored holds the pseudonym and the page says \"a contributor\"",async ()=>{
    /** Every table, in every schema of ours, with a row whose text holds `needle`. */
    async function tablesHolding(needle:string):Promise<string[]> {
      const tables=(await database.pool.query<{ schema:string;name:string }>(`
        SELECT table_schema AS schema,table_name AS name FROM information_schema.tables
        WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema')
        ORDER BY table_schema,table_name
      `)).rows;
      expect(tables.length).toBeGreaterThan(50);
      const holding:string[]=[];
      for (const table of tables) {
        const found=await database.pool.query<{ n:number }>(
          `SELECT count(*)::int AS n FROM "${table.schema}"."${table.name}" AS t WHERE to_jsonb(t)::text LIKE $1`,
          [`%${needle}%`]
        );
        if (found.rows[0]!.n>0) holding.push(`${table.schema}.${table.name}`);
      }
      return holding;
    }
    const fixture=await identityWithGrant("name-gone");
    const { identity }=fixture;
    const runId=await createRun(identity,"dpd-name-gone");
    const publishToken=await grant(identity,runId,"PUBLISH","g",new Date());
    const application=publications();
    // Published as the product publishes: the application builds and seals the stored copy.
    const published=await application.publish({
      contentCheck:{ check:async ()=>({ outcome:"ALLOW" }) },runId,
      authenticated:{
        userId:identity.userId,ownerRef:identity.ownerRef,tokenHash:identity.sessionTokenHash,
        csrfTokenHash:`hash:csrf:${identity.sessionId}`,authKind:"cookie" as const,
        session:{
          session_id:identity.sessionId,asker_id:identity.ownerRef,caller_scope:"ASKER",
          ownership_provenance:"server_session",provisional_identity_model:false
        }
      },
      grantToken:publishToken,source,
      answer:buildFairShapedAnswer({
        run_ref:runId,terminal:"SERVED",question_line:"name-gone public question",verdict_state:"SUPPORTED",
        composed_text:[{ segment_id:"seg:name-gone-1",text:"name-gone public answer",load_bearing:true,served_number_refs:[] }],
        badges:[],residual_objections:[],reversal_point:"new evidence",as_of:new Date().toISOString()
      })
    });
    expect(published).toMatchObject({ state:"PUBLISHED" });
    const ref=(published as { public_ref:string }).public_ref;
    const storedRow=async ()=>(await database.pool.query<{ content_ciphertext:CryptoEnvelope }>(
      "SELECT content_ciphertext FROM serve.publication_snapshot WHERE publication_ref=$1",[ref]
    )).rows[0]!.content_ciphertext;
    const opened=async (content:CryptoEnvelope)=>{
      const key=await publicationCipher.open(ref,runId);
      try { return key.decrypt<Record<string,unknown>>(content); } finally { key.close(); }
    };

    // While the account lives the page shows the name, read from the account: the stored copy does not hold it.
    const shownBefore=(await application.readPublicDebate(ref))!;
    expect(shownBefore.author_pseudonym).toBe(identity.pseudonym);
    expect(shownBefore.author_name_gone).toBeUndefined();
    const rowBefore=await storedRow();
    const copyBefore=await opened(rowBefore);
    expect(copyBefore).toMatchObject({ public_ref:ref,question:"name-gone public question" });
    expect(copyBefore).not.toHaveProperty("author_pseudonym");
    expect(JSON.stringify(copyBefore)).not.toContain(identity.pseudonym);
    expect(await tablesHolding(identity.pseudonym)).toEqual(["identity.user"]);

    const scheduled=(await schedule(fixture,false))!;
    await due(identity.userId);
    expect(await clean(scheduled.erasureId)).toBe("CLEANED");
    expect((await database.pool.query('SELECT 1 FROM identity."user" WHERE user_id=$1',[identity.userId])).rowCount).toBe(0);

    // The page stands and says "a contributor", by the application, over HTTP and in the list.
    const shownAfter=(await application.readPublicDebate(ref))!;
    expect(shownAfter).toEqual({ ...shownBefore,author_pseudonym:"a contributor",author_name_gone:true });
    const http=await publicRead(ref);
    expect(http.statusCode).toBe(200);
    expect(JSON.parse(http.body)).toMatchObject({ public_ref:ref,author_pseudonym:"a contributor",author_name_gone:true });
    expect(http.body).not.toContain(identity.pseudonym);
    expect((await application.list(200,0)).items.find((item)=>item.public_ref===ref))
      .toMatchObject({ author_pseudonym:"a contributor" });

    // The stored copy is the row it was (nothing was rewritten) and holds no name; no table holds the pseudonym any more.
    const rowAfter=await storedRow();
    expect(rowAfter).toEqual(rowBefore);
    const copyAfter=await opened(rowAfter);
    expect(copyAfter).not.toHaveProperty("author_pseudonym");
    expect(JSON.stringify(copyAfter)).not.toContain(identity.pseudonym);
    expect(await tablesHolding(identity.pseudonym)).toEqual([]);

    // The audit trail: no entry holds the pseudonym, the account, the publication or its debate. The publishing entry names two
    // references made for that one event, and the table that tied them to the account went with the account.
    const audit=(await database.pool.query<{ event_type:string;actor_key_ref:string;target_type:string;target_id:string }>(
      "SELECT * FROM identity.audit_event"
    )).rows;
    const auditText=JSON.stringify(audit);
    for (const identifier of [identity.pseudonym,identity.userId,identity.ownerRef,ref,runId]) {
      expect(auditText,identifier).not.toContain(identifier);
    }
    const erased=audit.filter((entry)=>entry.event_type==="identity.account.erased"&&entry.target_id===scheduled.erasureId);
    expect(erased).toHaveLength(1);
    expect(erased[0]).toMatchObject({ actor_key_ref:identity.auditToken,target_type:"identity.account_erasure" });
    expect(audit.filter((entry)=>entry.event_type.startsWith("debate.publication.")&&entry.actor_key_ref===identity.auditToken)).toEqual([]);
    expect((await database.pool.query(
      "SELECT 1 FROM identity.publication_event_binding WHERE user_id=$1",[identity.userId]
    )).rowCount).toBe(0);
  },240_000);

  // The account's owner reference is also on the records kept for the law (the acceptance record, the billing tables). The erasure
  // that deletes the account gives each of its debates a reference of its own, so no kept debate still names the account's.
  it("after the real erasure, the owner reference is only on the records kept for the law; each kept debate has a reference of its own",async ()=>{
    /** Every table with a row whose text holds `needle`, with the columns that hold it. */
    async function holding(needle:string):Promise<Record<string,string[]>> {
      const tables=(await database.pool.query<{ schema:string;name:string }>(`
        SELECT table_schema AS schema,table_name AS name FROM information_schema.tables
        WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema')
        ORDER BY table_schema,table_name
      `)).rows;
      expect(tables.length).toBeGreaterThan(50);
      const found:Record<string,string[]>={};
      for (const table of tables) {
        const rows=(await database.pool.query<{ row:Record<string,unknown> }>(
          `SELECT to_jsonb(t) AS row FROM "${table.schema}"."${table.name}" AS t WHERE to_jsonb(t)::text LIKE $1`,[`%${needle}%`]
        )).rows;
        if (rows.length===0) continue;
        found[`${table.schema}.${table.name}`]=[...new Set(rows.flatMap(({ row })=>
          Object.entries(row).filter(([,value])=>JSON.stringify(value).includes(needle)).map(([column])=>column)))].sort();
      }
      return found;
    }
    const fixture=await identityWithGrant("owner-unlinked");
    const { identity }=fixture;
    await database.pool.query(`
      INSERT INTO legal.acceptance (acceptance_id,owner_ref,kind,document_version,document_sha256,locale,surface,accepted_at,evidence_ciphertext,key_id)
      VALUES ($1,$2,'TERMS','2.17',$3,'en','SIGN_UP',now(),$4,'aaaaaaaaaaaaaaaa')
    `,[randomUUID(),identity.ownerRef,"a".repeat(64),Buffer.alloc(30)]);
    await database.pool.query(
      "INSERT INTO billing.customer (customer_id,owner_ref,created_at,created_locale) VALUES ($1,$2,now(),'en')",[randomUUID(),identity.ownerRef]
    );
    const entitlementEventId=randomUUID();
    await database.pool.query(`
      INSERT INTO billing.entitlement_event (event_id,owner_ref,plan_id,effective_at,period_anchor_at,cause,subscription_id,month_credit_override_micros,paid_through)
      VALUES ($1,$2,'FREE',now(),now(),'SIGNED_UP_FREE',NULL,NULL,NULL)
    `,[entitlementEventId,identity.ownerRef]);
    const debates=[await publish(identity,"owner-unlinked-1"),await publish(identity,"owner-unlinked-2")];
    // The usage row admission writes for an account's run when billing is on (apps/api/src/ask-room.ts): the run beside the owner reference.
    for (const debate of debates) await database.pool.query(`
      INSERT INTO billing.run_charge_scope (run_id,owner_ref,plan_id,entitlement_event_id,admitted_at) VALUES ($1,$2,'FREE',$3,now())
    `,[debate.runId,identity.ownerRef,entitlementEventId]);
    expect(await holding(identity.ownerRef)).toEqual({
      "billing.customer":["owner_ref"],"billing.entitlement_event":["owner_ref"],"billing.run_charge_scope":["owner_ref"],
      "core.run":["asker_id"],"core.run_ownership_event":["owner_ref"],"identity.user":["owner_ref"],"legal.acceptance":["owner_ref"]
    });

    const scheduled=(await schedule(fixture,false))!;
    await due(identity.userId);
    expect(await clean(scheduled.erasureId)).toBe("CLEANED");

    // What still names the reference is what the law asks to keep, and none of it names a debate.
    expect(await holding(identity.ownerRef)).toEqual({
      "billing.customer":["owner_ref"],"billing.entitlement_event":["owner_ref"],
      "legal.acceptance":["owner_ref"],"legal.account_closure":["owner_ref"]
    });
    expect(await holding(entitlementEventId)).toEqual({ "billing.entitlement_event":["event_id"] });
    // Each debate: one new reference in all of its rows, held by no account and by nothing else in the database.
    const fresh:string[]=[];
    for (const debate of debates) {
      const row=(await database.pool.query<{ asker_id:string;event_owner:string;scope_owner:string;scope_event:string;plan_id:string }>(`
        SELECT run.asker_id,event.owner_ref::text AS event_owner,scope.owner_ref::text AS scope_owner,
          scope.entitlement_event_id::text AS scope_event,scope.plan_id
        FROM core.run AS run JOIN core.run_ownership_event AS event USING (run_id) JOIN billing.run_charge_scope AS scope USING (run_id)
        WHERE run.run_id=$1
      `,[debate.runId])).rows;
      expect(row).toHaveLength(1);
      const reference=row[0]!.event_owner;
      expect(reference).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
      expect(row[0]).toMatchObject({ asker_id:`owner:${reference}`,scope_owner:reference,plan_id:"FREE" });
      expect(Object.keys(await holding(reference)).sort()).toEqual(["billing.run_charge_scope","core.run","core.run_ownership_event"]);
      expect(await holding(row[0]!.scope_event)).toEqual({ "billing.run_charge_scope":["entitlement_event_id"] });
      expect((await database.pool.query('SELECT 1 FROM identity."user" WHERE owner_ref=$1',[reference])).rowCount).toBe(0);
      fresh.push(reference,row[0]!.scope_event);
      // Owned by nobody, and the page still reads.
      expect((await database.pool.query<{ owned:boolean }>(
        "SELECT core.run_is_owned_by($1,$2,NULL) AS owned",[debate.runId,reference]
      )).rows[0]!.owned).toBe(false);
      const read=await publicRead(debate.ref);
      expect(read.statusCode).toBe(200);
      expect(JSON.parse(read.body)).toMatchObject({ public_ref:debate.ref,author_pseudonym:"a contributor",author_name_gone:true });
    }
    expect(new Set([...fresh,identity.ownerRef,entitlementEventId]).size).toBe(6);
  },240_000);

  it("DPD-S01 R23 a remove request with no public debate commits with counts (0, 0)",async ()=>{
    const fixture=await identityWithGrant("empty");
    const scheduled=await schedule(fixture,true);
    await due(fixture.identity.userId);
    expect(await clean(scheduled!.erasureId)).toBe("CLEANED");
    expect((await database.pool.query(`
      SELECT retained_public_snapshot_count,removed_public_snapshot_count
      FROM identity.account_erasure_request WHERE erasure_id=$1
    `,[scheduled!.erasureId])).rows[0]).toEqual({
      retained_public_snapshot_count:0,removed_public_snapshot_count:0
    });
  });

  it("DPD-S01 ADR-0035 a forged version-3 visibility row is refused",async ()=>{
    const fixture=await identityWithGrant("forged");
    const published=await publish(fixture.identity,"forged");
    const insert=(version:number)=>database.pool.query(`
      INSERT INTO core.run_visibility_event(
        run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,
        actor_ref_version,warning_version,occurred_at,at_seq
      ) VALUES ($1,$2,$3,'PRIVATE',$4,$5,'COPIES_MAY_PERSIST_V1',clock_timestamp(),ledger.allocate_sequence())
    `,[randomUUID(),published.runId,published.ref,randomUUID(),version]);
    await expect(insert(3)).rejects.toMatchObject({
      code:"55000",message:"ACCOUNT_ERASURE_REMOVAL_BINDING_REQUIRED"
    });
    await expect(insert(2)).rejects.toMatchObject({
      code:"55000",message:"PUBLICATION_V2_REF_BINDING_REQUIRED"
    });
  });

  it("DPD-S01 p1-F1 version-3 rejects a ref outside the prepared set",async ()=>{
    const fixture=await identityWithGrant("guard-set");
    const published=await publish(fixture.identity,"guard-set");
    const request=await schedule(fixture,true);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:true,preparedRefs:[]
    });
  });

  it("DPD-S01 p1-F1 version-3 rejects a ref before prepare",async ()=>{
    const fixture=await identityWithGrant("guard-prepared-at");
    const published=await publish(fixture.identity,"guard-prepared-at");
    const request=await schedule(fixture,true);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:false,preparedRefs:[published.ref],withoutShapeCheck:true
    });
  });

  it("DPD-S01 p1-F1 version-3 rejects a PUBLISHED insertion",async ()=>{
    const fixture=await identityWithGrant("guard-state");
    const published=await publish(fixture.identity,"guard-state");
    const request=await schedule(fixture,true);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:true,preparedRefs:[published.ref],state:"PUBLISHED"
    });
  });

  it("DPD-S01 p1-F1 version-3 rejects a ref owned by another account",async ()=>{
    const fixture=await identityWithGrant("guard-owner");
    const other=await identityWithGrant("guard-other-owner");
    const published=await publish(other.identity,"guard-other-owner");
    const request=await schedule(fixture,true);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:true,preparedRefs:[published.ref]
    });
  });

  it("DPD-S01 p1-F1 version-3 rejects a prepared keep request",async ()=>{
    const fixture=await identityWithGrant("guard-choice");
    const published=await publish(fixture.identity,"guard-choice");
    const request=await schedule(fixture,false);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:true,preparedRefs:[published.ref]
    });
  });

  it("DPD-S01 p1-F1 version-3 rejects a ref whose latest event is PRIVATE",async ()=>{
    const fixture=await identityWithGrant("guard-latest");
    const published=await publish(fixture.identity,"guard-latest");
    const request=await schedule(fixture,true);
    const token=await grant(fixture.identity,published.runId,"UNPUBLISH","guard-latest",new Date());
    expect(await repository.unpublish({
      runId:published.runId,userId:fixture.identity.userId,
      ownerRef:fixture.identity.ownerRef,sessionId:fixture.identity.sessionId,
      grantTokenHash:hashToken("step-up-grant",token),occurredAt:new Date(),source
    })).toBe(published.ref);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:true,preparedRefs:[published.ref]
    });
  });

  it("DPD-S01 p1-F1 a unique-violation retry returns the stored choice",async ()=>{
    const fixture=await identityWithGrant("unique-retry");
    const grantId=(await database.pool.query<{ step_up_grant_id:string }>(`
      SELECT step_up_grant_id FROM identity.step_up_grant WHERE token_hash=$1
    `,[fixture.grantTokenHash])).rows[0]!.step_up_grant_id;
    const pauseKey=804091;
    await database.pool.query(`
      CREATE OR REPLACE FUNCTION public.dpd_p1_pause_grant_update()
      RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $body$
      BEGIN
        IF NEW.step_up_grant_id::text=TG_ARGV[0] THEN
          PERFORM pg_advisory_xact_lock(TG_ARGV[1]::bigint);
        END IF;
        RETURN NEW;
      END
      $body$;
      CREATE TRIGGER dpd_p1_pause_grant_update
      BEFORE UPDATE OF consumed_at ON identity.step_up_grant
      FOR EACH ROW EXECUTE FUNCTION public.dpd_p1_pause_grant_update(
        '${grantId}','${pauseKey}'
      )
    `);
    const barrier=await database.pool.connect();
    const rival=await database.pool.connect();
    let scheduling:ReturnType<typeof schedule>|undefined;
    let rivalId:string|undefined;
    try {
      await barrier.query("BEGIN");
      await barrier.query("SELECT pg_advisory_xact_lock($1)",[pauseKey]);
      scheduling=schedule(fixture,false);
      let waiting=false;
      for (let attempt=0;attempt<100;attempt++) {
        waiting=(await database.pool.query<{ waiting:boolean }>(`
          SELECT EXISTS(SELECT 1 FROM pg_stat_activity
            WHERE wait_event='advisory'
              AND query LIKE '%schedule_account_erasure%') AS waiting
        `)).rows[0]?.waiting===true;
        if (waiting) break;
        await new Promise((resolve)=>setTimeout(resolve,10));
      }
      expect(waiting).toBe(true);

      // The scheduler already holds FOR UPDATE on the grant and account.
      // Bypass origin triggers, including FK locks, on this embedded owner
      // connection only; the unique index still arbitrates the INSERT.
      await rival.query("BEGIN");
      await rival.query("SET LOCAL session_replication_role=replica");
      const inserted=(await rival.query<{ erasure_id:string }>(`
        INSERT INTO identity.account_erasure_request(
          user_id,requested_at,execute_at,schedule_session_id,
          schedule_grant_id,delete_public_debates
        ) VALUES ($1,clock_timestamp(),clock_timestamp()+interval '604800 seconds',
          $2,$3,true) RETURNING erasure_id
      `,[fixture.identity.userId,fixture.identity.sessionId,grantId])).rows[0]!;
      rivalId=inserted.erasure_id;
      await rival.query("COMMIT");
      await barrier.query("COMMIT");
      const retry=await scheduling;
      expect(retry?.erasureId).toBe(inserted.erasure_id);
      expect((await database.pool.query<{ delete_public_debates:boolean }>(`
        SELECT delete_public_debates FROM identity.account_erasure_request
        WHERE erasure_id=$1
      `,[inserted.erasure_id])).rows[0]?.delete_public_debates).toBe(true);
    } finally {
      await rival.query("ROLLBACK").catch(()=>undefined);
      await barrier.query("ROLLBACK").catch(()=>undefined);
      await scheduling?.catch(()=>undefined);
      rival.release();
      barrier.release();
      await database.pool.query(
        "DROP TRIGGER IF EXISTS dpd_p1_pause_grant_update ON identity.step_up_grant"
      );
      await database.pool.query("DROP FUNCTION IF EXISTS public.dpd_p1_pause_grant_update()");
      if (rivalId) await database.pool.query(
        "DELETE FROM identity.account_erasure_request WHERE erasure_id=$1",[rivalId]
      );
    }
    expect((await database.pool.query<{ n:number }>(`
      SELECT count(*)::int AS n FROM identity.account_erasure_request AS request
      WHERE request.prepared_at IS NULL AND request.cancelled_at IS NULL AND request.committed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM identity.account_erasure_notification_outbox AS outbox
          WHERE outbox.erasure_id=request.erasure_id)
    `)).rows[0]?.n).toBe(0);
  });

  it("DPD-S01 p2-N2 version-3 rejects a cancelled remove request",async ()=>{
    const fixture=await identityWithGrant("guard-cancelled");
    const published=await publish(fixture.identity,"guard-cancelled");
    const request=await schedule(fixture,true);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:true,preparedRefs:[published.ref],cancelled:true,
      dropChecks:["account_erasure_request_check2","account_erasure_request_check3"]
    });
  });

  it("DPD-S01 p2-N2 version-3 rejects a committed remove request",async ()=>{
    const fixture=await identityWithGrant("guard-committed");
    const published=await publish(fixture.identity,"guard-committed");
    const request=await schedule(fixture,true);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:published.runId,ref:published.ref,
      prepared:true,preparedRefs:[published.ref],committed:true,
      dropChecks:["account_erasure_request_check6"]
    });
  });

  it("DPD-S01 p2-N2 version-3 rejects another run's event under a prepared ref",async ()=>{
    const fixture=await identityWithGrant("guard-snapshot");
    const first=await publish(fixture.identity,"guard-snapshot-1");
    const second=await publish(fixture.identity,"guard-snapshot-2");
    const request=await schedule(fixture,true);
    await expectForgedVersion3Refused({
      erasureId:request!.erasureId,runId:second.runId,ref:first.ref,
      prepared:true,preparedRefs:[first.ref],latestPublished:{ runId:second.runId,ref:first.ref }
    });
  });
});

describe("NV-21 public reads share the publication lease and read on its connection", () => {
  // Security fixes run 3, K10: a public reader holds one pooled connection at a time and never queues inside PostgreSQL
  // behind another reader; only key destruction takes the lease exclusively, and no lease wait is unbounded.
  const LEASE_NAMESPACE = "debateai:publication-content-lease:v1:";

  async function publishedRef(label: string): Promise<string> {
    const identity = await createIdentity(label);
    const runId = await createRun(identity, label);
    const publicationRef = randomUUID();
    // The snapshot's published_at (encryptedSnapshot's) must equal the publication's own time, or the public read refuses it.
    const occurredAt = new Date("2026-08-24T00:00:00.000Z");
    const grantToken = await grant(identity, runId, "PUBLISH", "q", occurredAt);
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", grantToken), occurredAt, source, publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, label)
    })).toBe(true);
    return publicationRef;
  }

  async function withSmallPool<T>(
    sizing: Readonly<{ max: number; connectionTimeoutMillis: number }>,
    use: (small: Pool, app: PostgresPublicationApplication) => Promise<T>
  ): Promise<T> {
    const small = createPool(database.connectionString, { ...sizing, name: "test:runtime" });
    try {
      return await use(small, new PostgresPublicationApplication(
        new PostgresPublicationRepository(small, fakeAuditHasher), publicationCipher
      ));
    } finally {
      await small.end();
    }
  }

  async function exclusiveLeaseLocks(publicationRef: string): Promise<readonly Readonly<{ granted: boolean }>[]> {
    // An advisory lock on one bigint key shows as classid (its high 32 bits), objid (its low 32 bits) and objsubid 1.
    return (await database.pool.query<{ granted: boolean }>(`
      SELECT held.granted
      FROM pg_catalog.pg_locks AS held,
        LATERAL (SELECT hashtextextended($1,0) AS key) AS lease
      WHERE held.locktype='advisory' AND held.objsubid=1 AND held.mode='ExclusiveLock'
        AND held.classid::bigint=((lease.key >> 32) & 4294967295)
        AND held.objid::bigint=(lease.key & 4294967295)
    `, [`${LEASE_NAMESPACE}${publicationRef}`])).rows;
  }

  it("(a) answers an unknown ref on a pool of one without asking for a second connection", async () => {
    await withSmallPool({ max: 1, connectionTimeoutMillis: 500 }, async (_small, app) => {
      const started = performance.now();
      const out: unknown = await app.readPublicDebate(randomUUID()).catch((error: unknown) => error);
      const elapsed = performance.now() - started;
      // Before NV-21 the lease held the only connection while readPublic asked the pool for another: busy after 500 ms.
      expect(isDatabasePoolBusy(out)).toBe(false);
      expect(out).toBeNull();
      expect(elapsed).toBeLessThan(300);
    });
  });

  it("(b) keeps a full pool serving while as many public reads as connections run at once", async () => {
    await withSmallPool({ max: 4, connectionTimeoutMillis: 1_000 }, async (small, app) => {
      const reads = Array.from({ length: 4 }, () =>
        app.readPublicDebate(randomUUID()).catch((error: unknown) => error));
      await new Promise((resolve) => setTimeout(resolve, 50));
      const started = performance.now();
      const probe: unknown = await small.query("SELECT 1 AS one")
        .then(() => performance.now() - started, (error: unknown) => error);
      expect(await Promise.all(reads)).toEqual([null, null, null, null]);
      expect(probe).toBeTypeOf("number");
      expect(probe as number).toBeLessThan(300);
    });
  });

  it("(c) lets three readers of one published ref read it at once on a pool of two", async () => {
    const publicationRef = await publishedRef("nv21-c");
    await withSmallPool({ max: 2, connectionTimeoutMillis: 1_000 }, async (_small, app) => {
      const reads = await Promise.all(Array.from({ length: 3 }, () =>
        app.readPublicDebate(publicationRef).catch((error: unknown) => error)));
      for (const read of reads) expect(read).toMatchObject({ public_ref: publicationRef });
    });
  });

  it("(d) waits out a short exclusive holder, then reads the debate (behaviour check, green before NV-21 too)", async () => {
    const publicationRef = await publishedRef("nv21-d");
    await withSmallPool({ max: 2, connectionTimeoutMillis: 1_000 }, async (_small, app) => {
      const exclusive = await acquirePublicationContentLease(database.pool, [publicationRef]);
      const releasing = new Promise<void>((resolve) => setTimeout(resolve, 200)).then(() => exclusive.release());
      try {
        // The pg_locks query (f) relies on finds this key's granted exclusive lock.
        expect(await exclusiveLeaseLocks(publicationRef)).toEqual([{ granted: true }]);
        const started = performance.now();
        await expect(app.readPublicDebate(publicationRef)).resolves.toMatchObject({ public_ref: publicationRef });
        expect(performance.now() - started).toBeGreaterThanOrEqual(150);
      } finally {
        await releasing;
      }
    });
  });

  it("(e) reads as not found, with one content-free line, while an exclusive holder outlasts the shared wait", async () => {
    const holdMs = LEASE_LOCK_WAITS.sharedMs + 500;
    const publicationRef = await publishedRef("nv21-e");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await withSmallPool({ max: 2, connectionTimeoutMillis: 1_000 }, async (_small, app) => {
        const exclusive = await acquirePublicationContentLease(database.pool, [publicationRef]);
        const releasing = new Promise<void>((resolve) => setTimeout(resolve, holdMs)).then(() => exclusive.release());
        try {
          const started = performance.now();
          const out: unknown = await app.readPublicDebate(publicationRef).catch((error: unknown) => error);
          const elapsed = performance.now() - started;
          expect(out).toBeNull();
          expect(elapsed).toBeGreaterThanOrEqual(LEASE_LOCK_WAITS.sharedMs - 100);
          expect(elapsed).toBeLessThan(holdMs);
        } finally {
          await releasing;
        }
      });
      expect(errors.mock.calls.map((call) => call[0])).toContain(
        JSON.stringify({ event: "api.publication.lease_contended", id: publicationRef })
      );
    } finally {
      errors.mockRestore();
    }
  }, 30_000);

  it("(f) bounds an exclusive wait behind a shared holder and leaves no exclusive lock behind", async () => {
    const publicationRef = randomUUID();
    const shared = await acquirePublicationContentLease(database.pool, [publicationRef], "shared");
    const started = performance.now();
    const pending = acquirePublicationContentLease(database.pool, [publicationRef]);
    let outcome: Readonly<{ state: "acquired" | "rejected" | "pending"; error?: unknown; elapsed: number }>;
    let exclusiveLocks: readonly Readonly<{ granted: boolean }>[];
    try {
      // Before NV-21 the exclusive request waited for ever; the race bounds the red run.
      outcome = await Promise.race([
        pending.then(
          () => ({ state: "acquired" as const, elapsed: performance.now() - started }),
          (error: unknown) => ({ state: "rejected" as const, error, elapsed: performance.now() - started })
        ),
        new Promise<Readonly<{ state: "pending"; elapsed: number }>>((resolve) =>
          setTimeout(() => resolve({ state: "pending", elapsed: performance.now() - started }), 6_000))
      ]);
      exclusiveLocks = await exclusiveLeaseLocks(publicationRef);
    } finally {
      await shared.release();
      // A pending or late-granted exclusive lease is released, so neither its lock nor its connection outlives this case.
      await pending.then((lease) => lease.release(), () => undefined);
    }
    expect(outcome).toMatchObject({ state: "rejected", error: { code: "PUBLICATION_LEASE_CONTENDED" } });
    expect(outcome.elapsed).toBeGreaterThanOrEqual(1_900);
    expect(outcome.elapsed).toBeLessThan(3_500);
    expect(exclusiveLocks).toEqual([]);
  }, 30_000);

  it("(g) refuses an exclusive request nested inside a shared scope", async () => {
    const publicationRef = randomUUID();
    await expect(withPublicationContentLease(database.pool, [publicationRef], () =>
      withPublicationContentLease(database.pool, [publicationRef], async () => 1), "shared"))
      .rejects.toMatchObject({ code: "PUBLICATION_LEASE_SCOPE_EXPANSION_FORBIDDEN" });
    // A shared request inside a shared scope borrows it.
    await expect(withPublicationContentLease(database.pool, [publicationRef], () =>
      withPublicationContentLease(database.pool, [publicationRef], async () => 1, "shared"), "shared"))
      .resolves.toBe(1);
  });
});

describe("a public debate that cannot be read for the moment is a retryable 503, never the route's 'not found'", () => {
  type Overrides = Partial<Readonly<{ repository: PostgresPublicationRepository; cipher: PublicationCipher; page: ConstructorParameters<typeof PostgresPublicationApplication>[7];
    held: () => boolean; releases: ConstructorParameters<typeof PostgresPublicationApplication>[6] }>>;
  const published = async (label: string) => {
    const identity = await createIdentity(label);
    const runId = await createRun(identity, label);
    const publicationRef = randomUUID();
    const occurredAt = new Date("2026-08-24T00:00:00.000Z");
    const grantToken = await grant(identity, runId, "PUBLISH", "z", occurredAt);
    expect(await repository.publish({ runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", grantToken), occurredAt, source, publicationRef, expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, label) })).toBe(true);
    return { identity, runId, publicationRef };
  };
  const takenBack = async (label: string) => {
    const debate = await published(label);
    const at = new Date();
    const token = await grant(debate.identity, debate.runId, "UNPUBLISH", "y", at);
    expect(await repository.unpublish({ runId: debate.runId, userId: debate.identity.userId, ownerRef: debate.identity.ownerRef,
      sessionId: debate.identity.sessionId, grantTokenHash: hashToken("step-up-grant", token), occurredAt: at, source })).toBe(debate.publicationRef);
    return debate;
  };
  /** What a visitor gets: the status, every header that is not the moment's own, and the body. */
  async function answered(publicationRef: string, over: Overrides = {}): Promise<Readonly<{ status: number; retryAfter: unknown; all: string }>> {
    const application = new PostgresPublicationApplication(over.repository ?? repository, over.cipher ?? publicationCipher, undefined, undefined, undefined, undefined,
      over.releases ?? null, over.page ?? null, over.held);
    const api = buildRouteApi({ application: {} as never, publications: application });
    try {
      const reply = await api.inject({ method: "GET", url: `/v1/public/debates/${publicationRef}` });
      const { date: _date, ...headers } = reply.headers;
      return { status: reply.statusCode, retryAfter: reply.headers["retry-after"], all: JSON.stringify([reply.statusCode, headers, reply.body]) };
    } finally {
      await api.close();
    }
  }
  const busy = { status: 503, retryAfter: "2" };
  const failing = (name: "open", error: Error) => new Proxy(publicationCipher, { get: (target, key) => {
    if (key === name) return async () => { throw error; };
    const own = Reflect.get(target, key) as unknown;
    return typeof own === "function" ? own.bind(target) : own;
  } });
  const over = (part: Partial<PostgresPublicationRepository>): PostgresPublicationRepository => Object.assign(Object.create(repository) as PostgresPublicationRepository, part);
  let lines: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { lines = vi.spyOn(console, "error").mockImplementation(() => undefined); });
  let alarms: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { alarms = vi.spyOn(console, "warn").mockImplementation(() => undefined); });
  afterEach(() => { lines.mockRestore(); alarms.mockRestore(); });
  /** What the team heard: each alarm's code and the debate it names. */
  const heard = (): unknown[] => alarms.mock.calls.map(([line]: unknown[]) => JSON.parse(String(line)) as { alarm: string; code: string; publicationRef?: string })
    .filter((line: { alarm: string }) => line.alarm === "PUBLIC_DEBATE_KEY_FAILED").map((line: { code: string; publicationRef?: string }) => [line.code, line.publicationRef]);

  it("a debate taken back, one never made public and an address that never existed are the same 'not found', to the last byte", async () => {
    const back = await takenBack("busy-back");
    const answers = await Promise.all([back.publicationRef, back.runId, randomUUID()].map((ref) => answered(ref)));
    expect(answers[0]).toMatchObject({ status: 404 });
    expect(new Set(answers.map((one) => one.all)).size).toBe(1);
    expect(answers[0]!.all).toContain("DEBATE_NOT_FOUND");
  });

  it("public reads held after a restore: the same 503 for every address, public or not, and the debate again once released", async () => {
    const [shown, back] = [await published("busy-held"), await takenBack("busy-held-back")];
    let held = true;
    const answers = await Promise.all([shown.publicationRef, back.publicationRef, randomUUID()].map((ref) => answered(ref, { held: () => held })));
    expect(answers[0]).toMatchObject(busy);
    expect(new Set(answers.map((one) => one.all)).size).toBe(1);
    expect(answers[0]!.all).not.toContain("DEBATE");
    held = false;
    expect((await answered(shown.publicationRef, { held: () => held })).status).toBe(200);
  });

  it("a content lease held longer than the wait: 503 for a debate that is public; one taken back, whose key is being cleaned up, is 'not found'", async () => {
    const [shown, back] = [await published("busy-lease"), await takenBack("busy-lease-back")];
    const exclusive = await acquirePublicationContentLease(database.pool, [shown.publicationRef, back.publicationRef]);
    try {
      const [first, second, never] = await Promise.all([answered(shown.publicationRef), answered(back.publicationRef), answered(randomUUID())]);
      expect(first).toMatchObject(busy);
      expect(second!.all).toBe(never!.all);
      expect(never!.status).toBe(404);
    } finally {
      await exclusive.release();
    }
    expect((await answered(shown.publicationRef)).status).toBe(200);
  }, 30_000);

  it("the key store fails for a moment: 503; a key that is no longer there: 'not found', as before", async () => {
    const shown = await published("busy-key");
    expect(await answered(shown.publicationRef, { cipher: failing("open", new Error("EIO")) })).toMatchObject(busy);
    expect((await answered(randomUUID(), { cipher: failing("open", new Error("EIO")) })).status).toBe(404);
    expect(heard()).toEqual([["KEY_UNREADABLE", shown.publicationRef]]);
    await publicationCipher.destroy(shown.publicationRef);
    expect((await answered(shown.publicationRef)).status).toBe(404);
    expect(heard()).toEqual([["KEY_UNREADABLE", shown.publicationRef], ["KEY_MISSING", shown.publicationRef]]);
  });

  it("the whole key store is missing: 503, never 'not found', and the team hears of the store", async () => {
    const [shown, back] = [await published("busy-store"), await takenBack("busy-store-back")];
    const nowhere = new PublicationCipher(new FilePublicationKeyStore(join(tmpdir(), `debateai-no-such-store-${randomUUID()}`), loadKek(Buffer.alloc(32, 0x61))));
    expect(await answered(shown.publicationRef, { cipher: nowhere })).toMatchObject(busy);
    expect((await answered(back.publicationRef, { cipher: nowhere })).status).toBe(404);
    expect(heard()).toEqual([["KEY_STORE_ABSENT", undefined]]);
    // A store that cannot be looked at is not said to be missing: the debate's own key could not be read.
    const unseen = new Proxy(failing("open", new Error("EACCES")), { get: (target, key) => (key === "keyState"
      ? async () => { throw new Error("EACCES"); } : Reflect.get(target, key) as unknown) });
    expect(await answered(shown.publicationRef, { cipher: unseen })).toMatchObject(busy);
    expect(heard().slice(1)).toEqual([["KEY_UNREADABLE", shown.publicationRef]]);
  });

  it("what the page's digs added cannot be read: 503, never the first version alone; a row of the list keeps the first version", async () => {
    const shown = await published("busy-added");
    const unread = async () => { throw new Error("unread"); };
    const page = { readUpdates: async () => [], readReports: async () => [] };
    expect((await answered(shown.publicationRef, { page })).status).toBe(200);
    for (const failed of [{ readUpdates: unread }, { readReports: unread }]) expect(await answered(shown.publicationRef, { page: { ...page, ...failed } })).toMatchObject(busy);
    // The key was read for the page and cannot be for what was added: the same.
    let opened = 0;
    const once = new Proxy(publicationCipher, { get: (target, key) => {
      const own = Reflect.get(target, key) as unknown;
      if (key === "open") return async (...args: Parameters<PublicationCipher["open"]>) => { if ((opened += 1) > 1) throw new Error("EIO"); return target.open(...args); };
      return typeof own === "function" ? own.bind(target) : own;
    } });
    expect(await answered(shown.publicationRef, { page, cipher: once })).toMatchObject(busy);
    expect(opened).toBe(2);
    const application = new PostgresPublicationApplication(repository, publicationCipher, undefined, undefined, undefined, undefined, null, { ...page, readUpdates: unread });
    await expect(application.readPublicDebate(shown.publicationRef)).resolves.toBeNull();
    const row = await application.readPublicDebate(shown.publicationRef, { listRow: true });
    expect(row?.public_ref).toBe(shown.publicationRef);
  });

  it("whether one company ran the debate cannot be read: 503, never the page without it; a row of the list keeps the debate and says it when it can", async () => {
    const shown = await published("busy-company");
    const unread = async () => { throw new Error("unread"); };
    const page = { readUpdates: async () => [], readReports: async () => [] };
    let company: () => Promise<boolean> = async () => true;
    const releases = { ownReleaseKey: "r1-000000000000", readRunReleaseKey: async () => null, readRunOneCompany: () => company() };
    const said = await answered(shown.publicationRef, { page, releases });
    expect(said.status).toBe(200);
    expect(said.all).toContain("one_company");
    const reads = (added: typeof page) => new PostgresPublicationApplication(repository, publicationCipher, undefined, undefined, undefined, undefined, releases, added);
    const rowOf = (added: typeof page) => reads(added).readPublicDebate(shown.publicationRef, { listRow: true });
    // The row's page could not be read for what digs added: the first version alone, which one company ran, says so; the page is not served.
    expect(await rowOf({ ...page, readUpdates: unread })).toMatchObject({ public_ref: shown.publicationRef, one_company: true });
    expect(await answered(shown.publicationRef, { page: { ...page, readUpdates: unread }, releases })).toMatchObject(busy);

    // The receipt's own statement fails on the read's connection; the lease is given back and the next read is served.
    company = async () => { await database.pool.query("DO $$ BEGIN RAISE EXCEPTION 'cancelled' USING ERRCODE='57014'; END $$"); return true; };
    expect(await answered(shown.publicationRef, { page, releases })).toMatchObject(busy);
    const row = await rowOf(page);
    expect(row?.public_ref).toBe(shown.publicationRef);
    expect(row).not.toHaveProperty("one_company");
    company = async () => true;
    expect((await answered(shown.publicationRef, { page, releases })).all).toBe(said.all);
  });

  it("a stored copy that does not open with its key stays 'not found': that does not pass", async () => {
    const [shown, other] = [await published("busy-copy"), await published("busy-copy-other")];
    const readPublic = async (ref: string, executor?: never) => {
      const row = await repository.readPublic(ref, executor);
      return row === null ? null : { ...row, contentCiphertext: (await repository.readPublic(other.publicationRef))!.contentCiphertext };
    };
    expect((await answered(shown.publicationRef, { repository: over({ readPublic }) })).status).toBe(404);
    expect(heard()).toEqual([["COPY_UNREADABLE", shown.publicationRef]]);
  });

  it("the database fails while the page is read: 503, at each of the reads", async () => {
    const shown = await published("busy-db");
    const failures: unknown[] = [];
    // The server really ends the read's own connection, and the next statement on it fails.
    const ended = async (_run: string, ref: string, executor?: Pick<PoolClient, "query">): Promise<boolean> => {
      const { rows } = await executor!.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      await outsideRequestScope(() => database.pool.query("SELECT pg_terminate_backend($1)", [rows[0]!.pid]));
      return repository.revalidatePublic(_run, ref, executor).catch((error: unknown) => {
        failures.push(error);
        throw error;
      });
    };
    expect(await answered(shown.publicationRef, { repository: over({ revalidatePublic: ended as never }) })).toMatchObject(busy);
    // The next statement hears the server's end itself, or finds the connection already marked as lost: whichever comes first.
    expect(String(failures[0])).toMatch(/terminat|connection error/iu);
    // Only the statement is ended (a time limit); the connection lives, and its lease is given back.
    const cancelled = async (_run: string, _ref: string, executor?: Pick<PoolClient, "query">): Promise<boolean> => {
      await executor!.query("DO $$ BEGIN RAISE EXCEPTION 'cancelled' USING ERRCODE='57014'; END $$");
      return true;
    };
    expect(await answered(shown.publicationRef, { repository: over({ revalidatePublic: cancelled as never }) })).toMatchObject(busy);
    // Down altogether, it cannot say what is public: every address gets the same.
    const down = over({ readPublic: async () => {
      await outsideRequestScope(() => database.pool.query("DO $$ BEGIN RAISE EXCEPTION 'down' USING ERRCODE='57P03'; END $$"));
      return null;
    } });
    const answers = await Promise.all([shown.publicationRef, randomUUID()].map((ref) => answered(ref, { repository: down })));
    expect(answers[0]).toMatchObject(busy);
    expect(answers[1]!.all).toBe(answers[0]!.all);
    // A fault that is not the database's is no passing one.
    expect((await answered(shown.publicationRef, { repository: over({ readPublic: async () => { throw new TypeError("a bug"); } }) })).status).toBe(500);
  });

  it("what the review changed cannot be read: 503, never the text it may have corrected; hidden under review is said, also then", async () => {
    const shown = await published("busy-review");
    const page = { readUpdates: async () => [], readReports: async () => [], readOverlay: async () => { throw new Error("unread"); } };
    expect(await answered(shown.publicationRef, { page })).toMatchObject(busy);
    const corrected = { ...page, readOverlay: async () => ({ changed: true, corrections: [] }), readUpdates: async () => { throw new Error("unread"); } };
    expect(await answered(shown.publicationRef, { page: corrected })).toMatchObject(busy);
    expect((await answered(shown.publicationRef, { page: { ...page, readOverlay: async () => null } })).status).toBe(404);
    expect((await answered(shown.publicationRef, { page: { ...page, isHeld: async () => true } })).status).toBe(410);
    expect((await answered(shown.publicationRef, { held: () => true, page: { ...page, isHeld: async () => true } })).status).toBe(410);
  });

  it("a debate taken back between the failure and the answer is 'not found', not 503", async () => {
    const shown = await published("busy-race");
    let reads = 0;
    const readPublic = async (ref: string, executor?: never) => ((reads += 1) === 1 ? repository.readPublic(ref, executor) : null);
    expect((await answered(shown.publicationRef, { repository: over({ readPublic }), cipher: failing("open", new Error("EIO")) })).status).toBe(404);
    expect(reads).toBe(2);
  });

  it("a debate taken back while its key is read: 'not found', and no alarm", async () => {
    const shown = await published("busy-race-key");
    const taken = over({ revalidatePublic: async () => false });
    await publicationCipher.destroy(shown.publicationRef);
    expect((await answered(shown.publicationRef, { repository: taken })).status).toBe(404);
    expect(heard()).toEqual([]);
  });

  it("whether it is hidden cannot be asked: 503 for a hidden debate, one taken back and one that never was, all the same", async () => {
    const back = await takenBack("busy-unasked");
    const shown = await published("busy-unasked-hidden");
    const page = { readUpdates: async () => [], readReports: async () => [], readOverlay: async () => null, isHeld: async () => { throw new Error("unread"); } };
    const answers = await Promise.all([shown.publicationRef, back.publicationRef, randomUUID()].map((ref) => answered(ref, { page })));
    expect(answers[0]).toMatchObject(busy);
    expect(new Set(answers.map((one) => one.all)).size).toBe(1);
  });

  it("every other reader of the page still gets nothing, as before", async () => {
    const shown = await published("busy-others");
    const application = new PostgresPublicationApplication(repository, failing("open", new Error("EIO")));
    await expect(application.readPublicDebate(shown.publicationRef)).resolves.toBeNull();
    await expect(application.readPublicDebateAsOf(shown.publicationRef, { seq: 0, at: new Date().toISOString() }, [])).resolves.toBeNull();
  });
});

describe("NV-31 lease-body queries run on the lease's own connection (routed pools)", () => {
  // Security fixes run 3, K10 (NV-31): on a routed pool a lease body's pool.query runs on the lease's own client, so a
  // leased read holds one connection and lease holders can never all wait for one another. Each unrouted twin is
  // today's behaviour (and the runner's): the nested query asks the pool for a second connection.
  type Sizing = Readonly<{ max: number; connectionTimeoutMillis: number }>;
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const own = (identity: Identity) => ({ ownerRef: identity.ownerRef, legacyAskerId: null });

  /** A pool whose key store queries that pool on every load: the production resolver's shape (apps/api/src/main.ts). */
  function nv31Pool(sizing: Sizing, routed: boolean, gate?: () => Promise<void>): Pool {
    const pool = createPool(database.connectionString, { ...sizing, name: "test:runtime" });
    const store: RunContentKeyStore = {
      store: (runId, identity, contentKey) => runKeys.store(runId, identity, contentKey),
      load: async (runId) => {
        await gate?.();
        await pool.query("SELECT 1 AS one");
        return runKeys.load(runId);
      },
      exists: (runId) => runKeys.exists(runId),
      ownerRef: (runId) => runKeys.ownerRef(runId),
      listByOwner: (ownerRef) => runKeys.listByOwner(ownerRef),
      destroy: (runId) => runKeys.destroy(runId)
    };
    try {
      if (routed) routeLeaseBodyQueries(pool);
      configureContentEncryption(pool, new ContentCipher(store));
    } catch (error) {
      void pool.end();
      throw error;
    }
    return pool;
  }

  async function withNv31Pool<T>(
    sizing: Sizing, routed: boolean, use: (pool: Pool) => Promise<T>, gate?: () => Promise<void>
  ): Promise<T> {
    const pool = nv31Pool(sizing, routed, gate);
    try {
      return await use(pool);
    } finally {
      await pool.end();
    }
  }

  /** Holds every key load until `count` loads have entered, or until `ms` after the first one did. */
  function loadGate(count: number, ms: number): () => Promise<void> {
    let entered = 0;
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => { open = resolve; });
    return async () => {
      entered += 1;
      if (entered === 1) setTimeout(open, ms);
      if (entered >= count) open();
      await opened;
    };
  }

  async function pid(executor: Pool | PoolClient): Promise<number> {
    return (await (executor as Pool).query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
  }

  it("(a) reads an encrypted run on a pool of one: the key load's query runs on the lease's connection", async () => {
    const identity = await createIdentity("nv31-a");
    const run = await createRun(identity, "nv31-a");
    const sizing = { max: 1, connectionTimeoutMillis: 500 };
    // Unrouted: the lease holds the only connection while the key load asks the pool for another.
    await withNv31Pool(sizing, false, async (plain) => {
      const started = performance.now();
      const out: unknown = await new RunRepository(plain).readLoadingProjection(run, own(identity))
        .catch((error: unknown) => error);
      expect(isDatabasePoolBusy(out)).toBe(true);
      expect(performance.now() - started).toBeGreaterThanOrEqual(450);
    });
    await withNv31Pool(sizing, true, async (routed) => {
      await expect(new RunRepository(routed).readLoadingProjection(run, own(identity)))
        .resolves.toMatchObject({ runRef: run, questionLine: "S8 private question nv31-a" });
    });
  });

  it("(b) revalidates a memory disclosure lease and runs its body on the lease's connection", async () => {
    const identity = await createIdentity("nv31-b");
    const run = await createRun(identity, "nv31-b");
    const sizing = { max: 1, connectionTimeoutMillis: 500 };
    const disclose = (pool: Pool) => new MemoryRepository(pool).withDisclosureContentLease([run], async () =>
      (await pool.query<{ one: number }>("SELECT 1 AS one")).rows[0]!.one);
    // Unrouted: the in-lease revalidation (leaseRunIdsForDisclosure) asks the pool for a second connection.
    await withNv31Pool(sizing, false, async (plain) => {
      expect(isDatabasePoolBusy(await disclose(plain).catch((error: unknown) => error))).toBe(true);
    });
    await withNv31Pool(sizing, true, async (routed) => {
      await expect(disclose(routed)).resolves.toBe(1);
    });
  });

  it("(c) serves eight encrypted reads on a pool of four with no busy refusal and a connection left for others", async () => {
    const identity = await createIdentity("nv31-c");
    const run = await createRun(identity, "nv31-c");
    const sizing = { max: 4, connectionTimeoutMillis: 1_000 };
    const eightReads = (pool: Pool): Promise<unknown>[] => Array.from({ length: 8 }, () =>
      new RunRepository(pool).readLoadingProjection(run, own(identity)).catch((error: unknown) => error));
    // Unrouted: the gate holds the key loads together, so four lease holders each wait for a fifth connection at once.
    await withNv31Pool(sizing, false, async (plain) => {
      const reads = await Promise.all(eightReads(plain));
      expect(reads.filter((read) => isDatabasePoolBusy(read)).length).toBeGreaterThanOrEqual(1);
    }, loadGate(4, 300));
    await withNv31Pool(sizing, true, async (routed) => {
      const reads = eightReads(routed);
      await sleep(50);
      const started = performance.now();
      const probe: unknown = await routed.query("SELECT 1 AS one")
        .then(() => performance.now() - started, (error: unknown) => error);
      for (const read of await Promise.all(reads)) {
        expect(isDatabasePoolBusy(read)).toBe(false);
        expect(read).toMatchObject({ runRef: run, questionLine: "S8 private question nv31-c" });
      }
      expect(probe).toBeTypeOf("number");
      expect(probe as number).toBeLessThan(1_000);
    }, loadGate(4, 300));
  });

  it("(d) runs a lease body's pool query on the lease's own backend, for both lease kinds (behaviour check)", async () => {
    const identity = await createIdentity("nv31-d");
    const run = await createRun(identity, "nv31-d");
    await withNv31Pool({ max: 2, connectionTimeoutMillis: 1_000 }, true, async (routed) => {
      const [viaPool, viaLease] = await withRunContentLease(routed, [run], async (lease) =>
        [await pid(routed), await pid(lease.client)]);
      expect(viaPool).toBe(viaLease);
      for (const mode of ["shared", "exclusive"] as const) {
        const [poolPid, leasePid] = await withPublicationContentLease(routed, [randomUUID()], async (lease) =>
          [await pid(routed), await pid(lease.client)], mode);
        expect(poolPid, mode).toBe(leasePid);
      }
      // Outside every lease a routed query runs on a pool connection, as before.
      await expect(routed.query("SELECT 1 AS one")).resolves.toMatchObject({ rows: [{ one: 1 }] });
    });
  });

  it("(e) refuses to route one pool twice (behaviour check)", async () => {
    await withNv31Pool({ max: 1, connectionTimeoutMillis: 500 }, true, async (routed) => {
      expect(() => routeLeaseBodyQueries(routed)).toThrow("LEASE_BODY_QUERIES_ALREADY_ROUTED");
    });
  });

  it("(f) runs a bare lease's key load on that lease's connection", async () => {
    const identity = await createIdentity("nv31-f");
    const run = await createRun(identity, "nv31-f");
    const sizing = { max: 1, connectionTimeoutMillis: 500 };
    // Unrouted (and routed without a scope for the bare lease): the key load asks the pool for a second connection.
    await withNv31Pool(sizing, false, async (plain) => {
      expect(isDatabasePoolBusy(await prepareLeasedContentEncryptionForRun(plain, run)
        .catch((error: unknown) => error))).toBe(true);
    });
    await withNv31Pool(sizing, true, async (routed) => {
      const leased = await prepareLeasedContentEncryptionForRun(routed, run);
      try {
        expect(leased.prepared).not.toBeNull();
      } finally {
        await leased.close();
      }
    });
  });

  it("(g) reads an unparsable public snapshot's run release key on the publication lease's connection", async () => {
    const OWN = ["r19", "a".repeat(12)].join("-");
    const NEWER = ["r20", "b".repeat(12)].join("-");
    const identity = await createIdentity("nv31-g");
    const runId = await createRun(identity, "nv31-g");
    const publicationRef = randomUUID();
    // As NV-21's publishedRef: the snapshot's published_at equals the publication's own time.
    const occurredAt = new Date("2026-08-24T00:00:00.000Z");
    const grantToken = await grant(identity, runId, "PUBLISH", "g", occurredAt);
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", grantToken), occurredAt, source, publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, "nv31-g",
        { extra: { future_member: { kind: "next" } } })
    })).toBe(true);
    const sizing = { max: 1, connectionTimeoutMillis: 500 };
    // Each application's run-key reader queries its own pool, as PostgresAskApplication.readRunReleaseKey does.
    const application = (pool: Pool) => new PostgresPublicationApplication(
      new PostgresPublicationRepository(pool, fakeAuditHasher), publicationCipher,
      undefined, undefined, undefined, undefined,
      {
        ownReleaseKey: OWN,
        readRunReleaseKey: async (id) => {
          await pool.query("SELECT release_key FROM core.run WHERE run_id = $1::uuid", [id]);
          return NEWER;
        }
      }
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      // Unrouted: the key read waits for a second connection, its busy failure is swallowed, and the page is not found.
      await withNv31Pool(sizing, false, async (plain) => {
        const started = performance.now();
        await expect(application(plain).readPublicDebate(publicationRef)).resolves.toBeNull();
        expect(performance.now() - started).toBeGreaterThanOrEqual(450);
      });
      expect(errors.mock.calls.map((call) => call[0])).toContain(
        JSON.stringify({ event: "api.publication.snapshot_unreadable", id: publicationRef, releaseKey: null }));
      errors.mockClear();
      await withNv31Pool(sizing, true, async (routed) => {
        await expect(application(routed).readPublicDebate(publicationRef)).rejects.toBeInstanceOf(MadeByNewerReleaseError);
      });
      expect(errors.mock.calls.map((call) => call[0])).toContain(JSON.stringify({
        event: "api.debate.made_by_newer_release", route: "GET /v1/public/debates/{id}", id: publicationRef, releaseKey: NEWER
      }));
    } finally {
      errors.mockRestore();
    }
  });

  it("(h) never lets a stale run-lease context join a later lease's session on the same client", async () => {
    const identity = await createIdentity("nv31-h");
    const run = await createRun(identity, "nv31-h");
    await withNv31Pool({ max: 2, connectionTimeoutMillis: 1_000 }, true, async (routed) => {
      let first = 0;
      let stale: Promise<number> = Promise.resolve(0);
      await withRunContentLease(routed, [run], async (lease) => {
        first = await pid(lease.client);
        // A timer carries this lease's async context past its release.
        stale = sleep(100).then(() => pid(routed));
      });
      const second = await withRunContentLease(routed, [run], async (lease) => {
        await sleep(250);
        return pid(lease.client);
      });
      // pg-pool hands the idle client to the second lease, so the check below is not vacuous.
      expect(second).toBe(first);
      expect(await stale).not.toBe(second);
    });
  });

  it("(i) never lets a stale publication-lease context join a later lease's session on the same client", async () => {
    const publicationRef = randomUUID();
    await withNv31Pool({ max: 2, connectionTimeoutMillis: 1_000 }, true, async (routed) => {
      let first = 0;
      let stale: Promise<number> = Promise.resolve(0);
      await withPublicationContentLease(routed, [publicationRef], async (lease) => {
        first = await pid(lease.client);
        stale = sleep(100).then(() => pid(routed));
      }, "shared");
      const second = await withPublicationContentLease(routed, [publicationRef], async (lease) => {
        await sleep(250);
        return pid(lease.client);
      }, "shared");
      expect(second).toBe(first);
      expect(await stale).not.toBe(second);
    });
  });

  /**
   * Row-level security with NV-31: a routed pool on a T1-shaped login (debateai_runtime) whose cross-account target is
   * that login's system twin (debateai_runtime and debateai_rls_all_accounts), as main.ts wires the API's runtime pool
   * to systemPool. Neither is the superuser, so a request scope opened here is one the product could open.
   */
  async function withTargetedPool<T>(
    label: string, sizing: Sizing, use: (pools: Readonly<{ routed: Pool; t1: string; system: string }>) => Promise<T>
  ): Promise<T> {
    const t1 = `${label}_t1`;
    const system = `${label}_system`;
    const password = randomBytes(24).toString("hex");
    await database.pool.query(`CREATE ROLE ${t1} LOGIN PASSWORD '${password}' IN ROLE debateai_runtime`);
    const url = new URL(database.connectionString);
    url.username = t1;
    url.password = password;
    const target = createPool(await createSystemTwin(database, system, ["debateai_runtime"]), { ...sizing, name: "test:system" });
    const routed = createPool(url.toString(), { ...sizing, name: "test:runtime", crossAccount: target });
    try {
      routeLeaseBodyQueries(routed);
      return await use({ routed, t1, system });
    } finally {
      await routed.end();
      await target.end();
    }
  }

  async function who(executor: Pool | PoolClient): Promise<Readonly<{ login: string; pid: number }>> {
    return (await (executor as Pool).query<{ login: string; pid: number }>(
      "SELECT current_user::text AS login, pg_backend_pid() AS pid")).rows[0]!;
  }

  it("(j) sends a crossAccount statement in the body of a lease a request took to the frame's target, and the body's own statements to the lease", async () => {
    const identity = await createIdentity("nv31-j");
    const run = await createRun(identity, "nv31-j");
    // One connection each: a body statement that asked either pool for a second connection would fail busy.
    await withTargetedPool("nv31_j", { max: 1, connectionTimeoutMillis: 1_000 }, async ({ routed, t1, system }) => {
      const probe = async (client: PoolClient) => ({
        lease: await who(client),
        body: await who(routed),
        frame: await crossAccount("X18h", () => who(routed))
      });
      // In the owner's request the lease is a connection of the request's own login, under the owner's context: its
      // body statements stay on it, and a crossAccount frame's statement runs as the target's login (X18h: the key
      // store's owner lookup in a key load).
      const token = sessionTokensBySession.get(identity.sessionId)!;
      const leases = [
        await inAccountRequest(token, () => withRunContentLease(routed, [run], (lease) => probe(lease.client))),
        ...await inAccountRequest(token, async () => [
          await withPublicationContentLease(routed, [randomUUID()], (lease) => probe(lease.client), "shared"),
          await withPublicationContentLease(routed, [randomUUID()], (lease) => probe(lease.client), "exclusive")
        ])
      ];
      for (const seen of leases) {
        expect(seen.lease.login).toBe(t1);
        expect(seen.body).toEqual(seen.lease);
        expect(seen.frame.login).toBe(system);
      }
      // Outside a request the lease is a connection of the target, and both kinds of statement run on it.
      const background = await withRunContentLease(routed, [run], (lease) => probe(lease.client));
      expect(background.lease.login).toBe(system);
      expect(background.body).toEqual(background.lease);
      expect(background.frame).toEqual(background.lease);
    });
  });

  it("(k) reads an unparsable public snapshot's run release key as the target's login, on the shared lease the target holds, inside an anonymous request", async () => {
    const OWN = ["r19", "a".repeat(12)].join("-");
    const NEWER = ["r20", "b".repeat(12)].join("-");
    const identity = await createIdentity("nv31-k");
    const runId = await createRun(identity, "nv31-k");
    const publicationRef = randomUUID();
    const occurredAt = new Date("2026-08-24T00:00:00.000Z");
    const grantToken = await grant(identity, runId, "PUBLISH", "k", occurredAt);
    expect(await repository.publish({
      runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId,
      grantTokenHash: hashToken("step-up-grant", grantToken), occurredAt, source, publicationRef,
      expectedPseudonym: identity.pseudonym,
      contentCiphertext: await encryptedSnapshot(publicationRef, runId, "nv31-k",
        { extra: { future_member: { kind: "next" } } })
    })).toBe(true);
    // The target has one connection, which the shared lease holds (X10: taken on the cross-account target).
    await withTargetedPool("nv31_k", { max: 1, connectionTimeoutMillis: 500 }, async ({ routed, system }) => {
      const read: Readonly<{ login: string; visible: boolean }>[] = [];
      const application = new PostgresPublicationApplication(
        new PostgresPublicationRepository(routed, fakeAuditHasher), publicationCipher,
        undefined, undefined, undefined, undefined,
        {
          ownReleaseKey: OWN,
          // As PostgresAskApplication.readRunReleaseKey: core.run on the runtime pool, which RLS limits to the
          // reader's own rows on the T1 login (an anonymous reader's: none).
          readRunReleaseKey: async (id) => {
            const row = (await routed.query<{ login: string; visible: boolean }>(
              "SELECT current_user::text AS login, EXISTS (SELECT 1 FROM core.run WHERE run_id = $1::uuid) AS visible", [id]
            )).rows[0]!;
            read.push(row);
            return row.visible ? NEWER : null;
          }
        }
      );
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        await expect(runInRequestScope(() => application.readPublicDebate(publicationRef)))
          .rejects.toBeInstanceOf(MadeByNewerReleaseError);
      } finally {
        errors.mockRestore();
      }
      expect(read).toEqual([{ login: system, visible: true }]);
    });
  });
});
