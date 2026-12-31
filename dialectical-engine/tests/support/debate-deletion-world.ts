import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { Pool as PgPool, type PoolClient } from "pg";
import { ContentCipher, FileRunContentKeyStore, FileUserDekStore, generateDek, hashToken, loadKek, type AuditContextHasher, type RunContentKeyStore } from "@debateai/crypto";
import {
  DebateDeletionCoordinator, PostgresDebateDeletionRepository, PostgresPrivateRunErasureRepository, PrivateRunErasureCoordinator, RunRepository,
  RunWaitRepository, configureContentEncryption, migrate, recordRunSupersession, type StartRunInput
} from "@debateai/db";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "./discoveredPanel.js";
import type { TestHttpIdentity } from "./httpSession.js";
import { startTestDatabase, type TestDatabase } from "./testDatabase.js";
import { apiTestPools, provisionRlsLogins, type ApiTestPools } from "./rls-logins.js";

/**
 * People with encrypted debates and digs on a real database and a real key store, and the pieces that delete them (0295), for the
 * suites that press Delete. Everything the site writes is written by its own code; a row only a definer may write is put in place by the
 * harness's superuser with triggers and keys off for that row alone.
 */
export type Person = Readonly<{ userId: string; ownerRef: string; sessionId: string; identity: TestHttpIdentity }>;
export const SOURCE = { ip: "192.0.2.85", userAgent: "debate-deletion", requestId: "debate-deletion" };
export const OLD_RELEASE = ["r16", "0123456789ab"].join("-");
const NEW_RELEASE = ["r17", "0123456789ab"].join("-");
const runShape = (questionLine: string) => ({
  questionLine, asOf: new Date("2026-12-10T00:00:00.000Z"),
  askerRiskTier: "casual" as const, effectiveRiskTier: "casual" as const, tierSource: "ASKER" as const,
  tierProvenanceRef: "asker:debate-deletion", compositionBudgetTier: "low" as const, planTier: "free" as const,
  depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(2), strangerSampleRate: 0,
  envelopeBasis: fixtureStructuralCeiling(4), batteryVersion: "debate-deletion",
  askContract: { decision_scope: "debate-deletion integration test", steering_presets: [], steering_annotations: [] },
  batteryRows: []
});

export class DeletionWorld {
  /** The runs whose key cannot be destroyed while they are named here. */
  readonly stuckKeys = new Set<string>();
  /** Called when a deletion is about to look at a run's key, so that a case can let another one come in just there. */
  atKey: ((runId: string) => Promise<void>) | null = null;
  readonly journal: string[] = [];
  private constructor(readonly database: TestDatabase, readonly pools: ApiTestPools, readonly keys: FileRunContentKeyStore, readonly users: FileUserDekStore,
    readonly erasurePool: PgPool, private readonly readerPool: PgPool, private readonly owners: Map<string, string>, private readonly secretRoot: string) {}

  static async start(suite: string): Promise<DeletionWorld> {
    const database = await startTestDatabase();
    await migrate(database.pool);
    const secretRoot = await mkdtemp(join(tmpdir(), "debateai-debate-deletion-"));
    const users = new FileUserDekStore(secretRoot, loadKek(generateDek()));
    const owners = new Map<string, string>();
    const keys = new FileRunContentKeyStore(secretRoot, users, async (candidate) => {
      const userId = owners.get(candidate);
      if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
      return userId;
    });
    configureContentEncryption(database.pool, new ContentCipher(keys));
    const pools = await apiTestPools(database, suite);
    const erasurePool = pools.erasure !== database.pool ? pools.erasure
      : new PgPool({ connectionString: database.connectionString, max: 4, options: "-c role=debateai_erasure_runtime" });
    const readerPool = new PgPool({ connectionString: database.connectionString, max: 2 });
    configureContentEncryption(readerPool, new ContentCipher(keys));
    return new DeletionWorld(database, pools, keys, users, erasurePool, readerPool, owners, secretRoot);
  }

  async stop(): Promise<void> {
    if (this.erasurePool !== this.pools.erasure) await this.erasurePool.end();
    await this.readerPool.end();
    if (this.pools.runtime !== this.database.pool) await (await provisionRlsLogins(this.database)).end();
    await this.database.stop();
    await rm(this.secretRoot, { recursive: true, force: true });
  }

  async person(label: string): Promise<Person> {
    const userId = randomUUID(), ownerRef = randomUUID(), sessionId = randomUUID();
    const rawSessionToken = randomBytes(32).toString("base64url"), rawCsrfToken = randomBytes(32).toString("base64url");
    await this.database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
        password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
      VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [userId, randomBytes(32), `deletion-${label}-${randomUUID()}`, randomUUID(), ownerRef]);
    await this.database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,
        idle_expires_at,absolute_expires_at,last_mfa_at)
      VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`,
    [sessionId, userId, hashToken("session", rawSessionToken), hashToken("csrf", rawCsrfToken)]);
    await this.users.store(userId, generateDek());
    this.owners.set(ownerRef, userId);
    return Object.freeze({ userId, ownerRef, sessionId, identity: Object.freeze({ rawSessionToken, rawCsrfToken, authenticated: Object.freeze({
      session: Object.freeze({ asker_id: `owner:${ownerRef}`, session_id: sessionId, caller_scope: "ASKER" as const,
        ownership_provenance: "server_session" as const, provisional_identity_model: false as const }),
      userId, ownerRef, tokenHash: hashToken("session", rawSessionToken), csrfTokenHash: hashToken("csrf", rawCsrfToken), authKind: "cookie" as const }) }) });
  }

  async inTransaction<T>(use: (client: PoolClient) => Promise<T>, pool: PgPool = this.database.pool): Promise<T> {
    const client = await pool.connect();
    try { await client.query("BEGIN"); const result = await use(client); await client.query("COMMIT"); return result; }
    catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }
  asSuperuser(sql: string, values: readonly unknown[]): Promise<void> {
    return this.inTransaction(async (client) => { await client.query("SET LOCAL session_replication_role = replica"); await client.query(sql, [...values]); });
  }

  /** A debate with no work yet, as the site leaves it a moment after Start. */
  debate(question: string, who: Person, dig = false): Promise<string> {
    const principal: StartRunInput["principal"] = { kind: "server", userId: who.userId, ownerRef: who.ownerRef };
    return new RunRepository(this.database.pool).startRun({ ...runShape(question), principal, sessionId: who.sessionId, callerScope: "ASKER",
      registerVersion: 16, releaseKey: OLD_RELEASE, ...(dig ? { digRun: true as const } : {}) });
  }
  async waiting(question: string, who: Person, dig = false): Promise<string> {
    const runId = await this.debate(question, who, dig);
    const line = new RunWaitRepository(this.database.pool);
    await this.inTransaction(async (client) => {
      await line.enterWait(client, runId, new Date());
      await line.recordReason(client, runId, { waitsFor: "SWITCHING", personRecheckAt: null, at: new Date() });
    });
    return runId;
  }
  /** `old`'s new run, as an upload makes it for a debate that waits. */
  async readmit(old: string, question: string, who: Person): Promise<string> {
    const created = await new RunRepository(this.database.pool).startReadmittedRun({ ...runShape(question), fromRunId: old,
      principal: { kind: "readmitted-owner", ownerRef: who.ownerRef }, registerVersion: 17, releaseKey: NEW_RELEASE });
    await this.inTransaction((client) => recordRunSupersession(client, { oldRunId: old, newRunId: created }));
    return created;
  }
  async job(runId: string, state: "READY" | "CLAIMED" | "DONE" | "FAILED", reason = "MADE_UP"): Promise<void> {
    await this.asSuperuser(`INSERT INTO core.work_item(run_id,battery_row_id,node_set,command_key,state,claimed_by,claim_deadline,terminal_reason,created_at_seq,failed_at)
      VALUES ($1,'Q1','[]',$2,$3,CASE WHEN $3='CLAIMED' THEN 'worker' END,CASE WHEN $3='CLAIMED' THEN now()+interval '1 minute' END,
        CASE WHEN $3='FAILED' THEN $4 END,ledger.allocate_sequence(),CASE WHEN $3='FAILED' THEN now() END)`, [runId, `S00:${runId}:Q1`, state, reason]);
  }
  /** An answer of a debate, with no more in it than its place. */
  async answer(answerId: string, runId: string): Promise<void> {
    await this.asSuperuser(`INSERT INTO serve.answer (answer_id,answer_version,run_id,work_item_id,terminal,serve_state,verdict_state,answer_form,condition_marks,
        fact_bundle_id,sealed_at_seq,content_ciphertext,content_attestation)
      VALUES ($1,1,$2,$3,'SERVED','COMPOSED','CONTESTED','{"ciphertext":true,"v":1}'::jsonb,'[]'::jsonb,$4,ledger.allocate_sequence(),$5::jsonb,$6)`,
    [answerId, runId, randomUUID(), randomUUID(), JSON.stringify({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" }), Buffer.alloc(32, 7)]);
  }
  /** A dig of `parent`, joined as the API joins one at its start. */
  async dig(parent: string, question: string, who: Person): Promise<string> {
    const child = await this.debate(question, who, true);
    const joined = (await this.database.pool.query<{ outcome: string }>(
      "SELECT outcome FROM identity.join_investigation_nested($1,$2,$3,'{}'::text[],'quick')", [who.ownerRef, parent, child])).rows[0]!;
    expect(joined.outcome).toBe("JOINED");
    return child;
  }

  /** The person's confirmation for one debate, hashed as the API hands it on. */
  async confirmation(who: Person, runId: string): Promise<{ raw: string; hash: string }> {
    const raw = randomBytes(32).toString("base64url"), hash = hashToken("step-up-grant", raw);
    await this.database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
      VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`, [randomUUID(), hash, who.sessionId, who.userId, runId]);
    return { raw, hash };
  }
  async used(hash: string): Promise<boolean> {
    return (await this.database.pool.query<{ used: boolean }>("SELECT consumed_at IS NOT NULL AS used FROM identity.step_up_grant WHERE token_hash=$1", [hash])).rows[0]!.used;
  }
  readonly keyStore = (): RunContentKeyStore => ({
    store: (runId, identity, key) => this.keys.store(runId, identity, key), load: (runId) => this.keys.load(runId), exists: (runId) => this.keys.exists(runId),
    ownerRef: async (runId) => { await this.atKey?.(runId); return this.keys.ownerRef(runId); }, listByOwner: (ownerRef) => this.keys.listByOwner(ownerRef),
    destroy: async (runId) => { if (this.stuckKeys.has(runId)) throw new Error("KEY_STORE_UNAVAILABLE"); return this.keys.destroy(runId); }
  });
  repository = () => new PostgresDebateDeletionRepository(this.erasurePool);
  erasure = () => new PrivateRunErasureCoordinator(new PostgresPrivateRunErasureRepository(this.erasurePool, {} as AuditContextHasher), this.keyStore(), undefined, (line) => { this.journal.push(line); });
  coordinator = () => new DebateDeletionCoordinator(this.repository(), this.erasure(), (line) => { this.journal.push(line); });
  pressed(who: Person, runId: string, grantTokenHash: string) {
    return { runId, userId: who.userId, ownerRef: who.ownerRef, sessionId: who.sessionId, grantTokenHash };
  }
  async press(who: Person, runId: string): Promise<string> {
    return this.coordinator().press(this.pressed(who, runId, (await this.confirmation(who, runId)).hash));
  }
  /** A Make public the site keeps (0296), open on this debate, with no more in it than its place. */
  async keepPublishRequest(who: Person, runId: string): Promise<void> {
    await this.asSuperuser(`INSERT INTO identity.publish_request (run_id,owner_ref,session_id,answer_id,answer_version,public_copy_digest,pen_name_digest,security_epoch,recovery_epoch,
        asked_at,stage,stage_since,next_try_at) VALUES ($1,$2,$3,'answer',1,$4,$4,0,0,now(),'CHECKING',now(),now())`, [runId, who.ownerRef, who.sessionId, "0".repeat(64)]);
  }
  /** Brings a request's next pass forward to now. */
  async makeDue(runId: string): Promise<void> {
    await this.asSuperuser("UPDATE debate_deletion.request SET next_try_at=now() WHERE run_id=$1", [runId]);
  }
  async holdContent(runId: string): Promise<() => Promise<void>> {
    const holder = await this.database.pool.connect();
    const lease = `debateai:run-content-lease:v1:${runId}`;
    await holder.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [lease]);
    return async () => { await holder.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [lease]); holder.release(); };
  }

  /** ERASED: key gone and written down. MARKED: nobody can read it. LEAVING: only its request knows. LIVE: untouched. */
  async stateOf(runId: string): Promise<"ERASED" | "MARKED" | "LEAVING" | "LIVE"> {
    const row = (await this.database.pool.query<{ tombstone: boolean; intent: boolean; live: boolean; leaving: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone WHERE run_id=$1) AS tombstone,
         EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent WHERE run_id=$1) AS intent,
         core.run_private_content_is_live($1) AS live, debate_deletion.is_leaving($1) AS leaving`, [runId])).rows[0]!;
    const key = await this.keys.exists(runId);
    let readable = true;
    try { await new RunRepository(this.readerPool).readFrozenHead(runId); }
    catch (error) { if ((error as { code?: unknown }).code !== "PRIVATE_CONTENT_ERASED") throw error; readable = false; }
    if (row.tombstone) { expect({ key, readable, intent: row.intent, live: row.live }, runId).toEqual({ key: false, readable: false, intent: false, live: false }); return "ERASED"; }
    if (row.intent) { expect({ readable, live: row.live }, runId).toEqual({ readable: false, live: false }); return "MARKED"; }
    expect({ key, readable, live: row.live }, runId).toEqual({ key: true, readable: true, live: true });
    return row.leaving ? "LEAVING" : "LIVE";
  }
  async jobs(runId: string): Promise<readonly string[]> {
    return (await this.database.pool.query<{ said: string }>("SELECT state||COALESCE(':'||terminal_reason,'') AS said FROM core.work_item WHERE run_id=$1 ORDER BY created_at_seq", [runId])).rows.map((row) => row.said);
  }
}
