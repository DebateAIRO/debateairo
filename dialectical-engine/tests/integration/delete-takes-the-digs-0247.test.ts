import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool as PgPool, type PoolClient } from "pg";
import { buildApi, type AskApplication } from "@debateai/api";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, generateDek, hashToken, loadKek,
  type AuditContextHasher, type RunContentKeyStore
} from "@debateai/crypto";
import {
  PostgresAccountErasureRepository, PostgresPrivateRunErasureRepository, PrivateRunErasureCoordinator, RunRepository,
  RunWaitRepository, configureContentEncryption, migrate, recordRunSupersession, resolveRunRef,
  type ReadmissionPrincipal, type StartRunInput
} from "@debateai/db";
import { PostgresAccountErasureApplication } from "../../apps/api/src/account-erasure.js";
import { assertAccountErasureDatabaseRole } from "../../packages/db/src/account-erasure.js";
import { PostgresSynthesisCheckErasureRepository, SynthesisCheckErasureCoordinator } from "../../packages/db/src/synthesis-check-erasure.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { TEST_APP_ORIGIN, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { apiTestPools, provisionRlsLogins, type ApiTestPools } from "../support/rls-logins.js";

/**
 * 0247 — DELETING A PRIVATE DEBATE ALSO DELETES EVERY DIG MADE FROM IT. A dig is its own run with its own key, tied to its debate
 * only by account-side records (0131's link, 0133's place in the investigation, 0135's picks, 0163's carry-on binding); the forget
 * functions remove those records when the debate is finished. So the deletion must find the digs first, mark them in the same
 * transaction as the debate under the same one-time confirmation, and finish each one as a run of the debate is finished. Over
 * embedded Postgres and the whole migration chain, through the real route, the real account-erasure application and coordinator (on
 * a connection acting as debateai_erasure_runtime), a real file key store, and the end-of-debate check's real coordinator.
 */
type Person = Readonly<{ userId: string; ownerRef: string; sessionId: string; identity: TestHttpIdentity }>;

let database: TestDatabase;
let pools: ApiTestPools | undefined;
let secretRoot: string;
let keys: FileRunContentKeyStore;
let erasurePool: PgPool;
let readerPool: PgPool;
let owner: Person;
let other: Person;
/** One key destroy that fails, for the resumability cases (the coordinator's key store is `flakyKeys`). */
let failDestroyOnce: string | null = null;
/** Called at each step a delete makes on a run's key, so that a case can let another delete come in just there. */
let atKeyStep: ((step: "OWNER_READ" | "DESTROY" | "DESTROYED", runId: string) => Promise<void>) | null = null;

const OLD_RELEASE = ["r16", "0123456789ab"].join("-");
const NEW_RELEASE = ["r17", "0123456789ab"].join("-");
const hasher = {} as AuditContextHasher;
const SOURCE = { ip: "192.0.2.47", userAgent: "delete-takes-the-digs", requestId: "delete-takes-the-digs" };

async function person(label: string, users: FileUserDekStore): Promise<Person> {
  const userId = randomUUID(), ownerRef = randomUUID(), sessionId = randomUUID();
  const rawSessionToken = randomBytes(32).toString("base64url");
  const rawCsrfToken = randomBytes(32).toString("base64url");
  await database.pool.query(
    `INSERT INTO identity."user" (
       user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
       phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,
       adult_affirmed_at,created_at
     ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [userId, randomBytes(32), `delete-digs-${label}-${randomUUID()}`, randomUUID(), ownerRef]
  );
  await database.pool.query(
    `INSERT INTO identity.session(
       session_id,user_id,token_hash,csrf_token_hash,binding_context,
       created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at
     ) VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`,
    [sessionId, userId, hashToken("session", rawSessionToken), hashToken("csrf", rawCsrfToken)]
  );
  await users.store(userId, generateDek());
  const identity: TestHttpIdentity = Object.freeze({
    rawSessionToken, rawCsrfToken,
    authenticated: Object.freeze({
      session: Object.freeze({
        asker_id: `owner:${ownerRef}`, session_id: sessionId, caller_scope: "ASKER" as const,
        ownership_provenance: "server_session" as const, provisional_identity_model: false as const
      }),
      userId, ownerRef, tokenHash: hashToken("session", rawSessionToken), csrfTokenHash: hashToken("csrf", rawCsrfToken),
      authKind: "cookie" as const
    })
  });
  return Object.freeze({ userId, ownerRef, sessionId, identity });
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-delete-digs-"));
  const users = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  const resolver = new Map<string, string>();
  keys = new FileRunContentKeyStore(secretRoot, users, async (candidate) => {
    const userId = resolver.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  owner = await person("owner", users);
  other = await person("other", users);
  resolver.set(owner.ownerRef, owner.userId).set(other.ownerRef, other.userId);
  configureContentEncryption(database.pool, new ContentCipher(keys));
  pools = await apiTestPools(database, import.meta.url);
  erasurePool = pools.erasure !== database.pool ? pools.erasure
    : new PgPool({ connectionString: database.connectionString, max: 2, options: "-c role=debateai_erasure_runtime" });
  const acting = (await erasurePool.query<{ role: string; erasure: boolean; superuser: boolean }>(
    `SELECT current_user AS role, pg_has_role(current_user, 'debateai_erasure_runtime', 'USAGE') AS erasure,
            (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser`)).rows[0]!;
  if (!acting.erasure || acting.superuser) throw new Error(`erasure pool acts as ${acting.role}`);
  readerPool = new PgPool({ connectionString: database.connectionString, max: 2 });
  configureContentEncryption(readerPool, new ContentCipher(keys));
}, 600_000);

afterAll(async () => {
  if (erasurePool !== undefined && erasurePool !== pools?.erasure) await erasurePool.end();
  await readerPool?.end();
  if (database !== undefined && pools !== undefined && pools.runtime !== database.pool) await (await provisionRlsLogins(database)).end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

async function inTransaction<T>(use: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    const result = await use(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const runShape = (questionLine: string) => ({
  questionLine, asOf: new Date("2026-12-10T00:00:00.000Z"),
  askerRiskTier: "casual" as const, effectiveRiskTier: "casual" as const, tierSource: "ASKER" as const,
  tierProvenanceRef: "asker:delete-digs", compositionBudgetTier: "low" as const, planTier: "free" as const,
  depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(2), strangerSampleRate: 0,
  envelopeBasis: fixtureStructuralCeiling(4), batteryVersion: "delete-digs",
  askContract: { decision_scope: "delete-digs integration test", steering_presets: [], steering_annotations: [] },
  batteryRows: []
});

/**
 * An encrypted run of `who`, placed in line as a waiting debate (so an upload can re-admit it). A dig is started the way the site
 * starts one (`digRun`): the statement that creates its run writes its own mark, identity.dig_run (0171).
 */
async function debate(questionLine: string, who: Person = owner, dig = false): Promise<string> {
  const principal: StartRunInput["principal"] = { kind: "server", userId: who.userId, ownerRef: who.ownerRef };
  const runId = await new RunRepository(database.pool).startRun({
    ...runShape(questionLine), principal, sessionId: who.sessionId, callerScope: "ASKER", registerVersion: 16, releaseKey: OLD_RELEASE,
    ...(dig ? { digRun: true as const } : {})
  });
  const line = new RunWaitRepository(database.pool);
  await inTransaction(async (client) => {
    await line.enterWait(client, runId, new Date());
    await line.recordReason(client, runId, { waitsFor: "SWITCHING", personRecheckAt: null, at: new Date() });
  });
  return runId;
}

/** `old`'s re-admission as the waker writes it: a new run of the same person, then the edge. */
async function readmit(old: string, questionLine: string): Promise<string> {
  const principal: ReadmissionPrincipal = { kind: "readmitted-owner", ownerRef: owner.ownerRef };
  const created = await new RunRepository(database.pool).startReadmittedRun({
    ...runShape(questionLine), fromRunId: old, principal, registerVersion: 17, releaseKey: NEW_RELEASE
  });
  await inTransaction((client) => recordRunSupersession(client, { oldRunId: old, newRunId: created }));
  return created;
}

/** A dig run of the owner, marked as the site marks one. */
const digOf = (questionLine: string): Promise<string> => debate(questionLine, owner, true);
/** Whether the run carries a dig's own mark. */
async function marked(runId: string): Promise<boolean> {
  return (await database.pool.query("SELECT 1 FROM identity.dig_run WHERE run_id = $1", [runId])).rowCount === 1;
}

/** A dig of `parent` joined the way the API joins one at start (0134: the investigation, its level and 0131's link). */
async function joinDig(parent: string, child: string): Promise<void> {
  const joined = (await database.pool.query<{ outcome: string }>(
    "SELECT outcome FROM identity.join_investigation_nested($1,$2,$3,'{}'::text[],'quick')", [owner.ownerRef, parent, child])).rows[0]!;
  expect(joined.outcome).toBe("JOINED");
}

/** A record only the definers write, put in place by the harness's superuser with triggers and keys off for this one row. */
async function asSuperuser(sql: string, values: unknown[]): Promise<void> {
  await inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(sql, values);
  });
}

async function deletionGrant(who: Person, targetRunId: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(
    `INSERT INTO identity.step_up_grant(
       step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,
       target_account_id,issued_at,expires_at,consumed_at
     ) VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`,
    [randomUUID(), hashToken("step-up-grant", raw), who.sessionId, who.userId, targetRunId]
  );
  return raw;
}

async function grantConsumed(raw: string): Promise<boolean> {
  return (await database.pool.query<{ consumed: boolean }>(
    "SELECT consumed_at IS NOT NULL AS consumed FROM identity.step_up_grant WHERE token_hash = $1",
    [hashToken("step-up-grant", raw)]
  )).rows[0]!.consumed;
}

function askApplication(): AskApplication {
  return {
    withContentLease: async (_runId, use) => use(),
    submit: async () => { throw new Error("UNEXPECTED_SUBMIT"); },
    readAnswer: async () => null,
    readRunAnswer: async () => null,
    readRun: async () => null,
    readAnswerIndex: async (_session, limit, offset) => ({ items: [], open_runs: [], limit, offset, total: 0 }),
    readInspection: async () => null,
    readLedgerDigest: async () => null,
    readNode: async () => null,
    recordInvestigation: async () => null,
    unlinkMemoryLink: async () => null,
    readDeployment: async () => ({
      register: { register_version: 1, rows: [] }, scorecards: [], model_ledger: [],
      fleet: { state: "UNAVAILABLE", reason: "NO_TYPED_FLEET_SOURCE" }
    }),
    events: async function* () { /* no events */ },
    resolveRunRef: (runId: string) => {
      if (pools === undefined) throw new Error("DELETE_DIGS_POOLS_UNBUILT");
      return resolveRunRef(pools.runtime, runId);
    }
  };
}

const flakyKeys = (): RunContentKeyStore => ({
  store: (runId, identity, key) => keys.store(runId, identity, key),
  load: (runId) => keys.load(runId),
  exists: (runId) => keys.exists(runId),
  ownerRef: async (runId) => {
    await atKeyStep?.("OWNER_READ", runId);
    return keys.ownerRef(runId);
  },
  listByOwner: (ownerRef) => keys.listByOwner(ownerRef),
  destroy: async (runId) => {
    await atKeyStep?.("DESTROY", runId);
    if (failDestroyOnce === runId) {
      failDestroyOnce = null;
      throw new Error("KEY_STORE_UNAVAILABLE");
    }
    const destroyed = await keys.destroy(runId);
    await atKeyStep?.("DESTROYED", runId);
    return destroyed;
  }
});

const privateRepository = () => new PostgresPrivateRunErasureRepository(erasurePool, hasher);
/** 0247's own prepare, called on the erasure login as the release before 0248 called it: no rule for a dig deleted alone. */
async function deletedAloneBefore0248(runId: string, grant: string): Promise<string> {
  return (await erasurePool.query<{ outcome: string }>("SELECT outcome FROM erasure_digs.prepare_private_run_erasure_with_digs($1,$2,$3,$4,$5)",
    [runId, owner.userId, owner.ownerRef, owner.sessionId, hashToken("step-up-grant", grant)])).rows[0]!.outcome;
}
const coordinator = () => new PrivateRunErasureCoordinator(privateRepository(), flakyKeys());

async function deleteDebate(who: Person, pathId: string, grant: string) {
  const api = buildApi({
    application: askApplication(),
    sessions: testSessionApplication([owner.identity, other.identity]),
    accountErasure: new PostgresAccountErasureApplication(new PostgresAccountErasureRepository(erasurePool, hasher), coordinator()),
    allowedOrigin: TEST_APP_ORIGIN
  });
  try {
    const response = await api.inject({
      method: "DELETE", url: `/v1/debates/${pathId}`, headers: testSessionHeaders(who.identity, true),
      payload: { step_up_grant: grant }
    });
    return { status: response.statusCode, body: response.body };
  } finally {
    await api.close();
  }
}

/** What is left of a run: its key, its readable question (a fresh read through the cipher), its erasure records. */
async function remains(runId: string) {
  const row = (await database.pool.query<{ tombstone: boolean; intent: boolean; secret: boolean; live: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone WHERE run_id = $1) AS tombstone,
            EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent WHERE run_id = $1) AS intent,
            EXISTS (SELECT 1 FROM core.run_content_attestation_secret WHERE run_id = $1) AS secret,
            core.run_private_content_is_live($1) AS live`, [runId]
  )).rows[0]!;
  let question: string | null;
  try {
    question = (await new RunRepository(readerPool).readFrozenHead(runId)).questionLine;
  } catch (error) {
    if ((error as { code?: unknown }).code !== "PRIVATE_CONTENT_ERASED") throw error;
    question = null;
  }
  return { key: await keys.exists(runId), question, ...row };
}

const ERASED = { key: false, question: null, tombstone: true, intent: false, secret: false, live: false };
const untouched = (question: string) => ({ key: true, question, tombstone: false, intent: false, secret: true, live: true });
/** Marked: nothing readable any more, its key not yet destroyed or its tombstone not yet written. */
const MARKED = { question: null, secret: false, live: false };

async function audits(eventType: string): Promise<number> {
  return (await database.pool.query<{ n: number }>(
    "SELECT count(*)::integer AS n FROM identity.audit_event WHERE event_type = $1", [eventType])).rows[0]!.n;
}

/** Every 0131 link and 0133 place that still names one of `runs`. */
async function linksNaming(runs: readonly string[]): Promise<number> {
  return (await database.pool.query<{ n: number }>(
    `SELECT ((SELECT count(*) FROM identity.dig_link WHERE parent_run_id = ANY($1::uuid[]) OR child_run_id = ANY($1::uuid[]))
      + (SELECT count(*) FROM identity.investigation_member WHERE run_id = ANY($1::uuid[]) OR parent_run_id = ANY($1::uuid[])))::integer AS n`,
    [runs])).rows[0]!.n;
}

/**
 * The family the cases share: a debate re-admitted once (`oldest`, `newest`); a dig of its first run (`dig`) with a dig of its own
 * (`digOfDig`) and a re-admitted copy (`digCopy`); a dig of its newest run (`second`); a carry-on dig of its newest run (`carryOn`,
 * known by its binding alone); and a dig known only by its picks (`picked`).
 */
async function family(label: string) {
  const question = `${label}: should deleting the debate take every dig made from it?`;
  const oldest = await debate(question);
  const newest = await readmit(oldest, question);
  const dig = await digOf(`${label}: dig of the first run`);
  await joinDig(oldest, dig);
  const digCopy = await readmit(dig, `${label}: dig of the first run`);
  const digOfDig = await digOf(`${label}: dig of the dig`);
  await joinDig(dig, digOfDig);
  const second = await digOf(`${label}: dig of the newest run`);
  expect((await database.pool.query<{ outcome: string }>(
    "SELECT identity.record_dig_link($1,$2,$3,'{}'::text[],'thorough') AS outcome", [owner.ownerRef, newest, second])).rows[0]!.outcome).toBe("RECORDED");
  const carryOn = await digOf(`${label}: carry-on dig`);
  await asSuperuser("UPDATE identity.run_execution_binding SET carry_on_parent_run_id = $1, carry_on_path_id = 'b1' WHERE run_id = $2",
    [newest, carryOn]);
  const picked = await digOf(`${label}: dig known by its picks`);
  await asSuperuser(`INSERT INTO identity.dig_pick_set (run_id, owner_ref, parent_run_id, position_ref, pick_count) VALUES ($1, $2, $3, NULL, 0)`,
    [picked, owner.ownerRef, oldest]);
  for (const run of [dig, digCopy, digOfDig, second, carryOn, picked]) expect(await marked(run), run).toBe(true);
  return { question, oldest, newest, dig, digCopy, digOfDig, second, carryOn, picked,
    digs: [dig, digCopy, digOfDig, second, carryOn, picked], all: [oldest, newest, dig, digCopy, digOfDig, second, carryOn, picked] };
}

describe("0247: deleting a private debate also deletes every dig made from it", () => {
  it("the erasure login attests the new entry points by catalog OID with 0178's, and nothing else gained a right", async () => {
    const suffix = randomBytes(5).toString("hex");
    const runtime = `delete_digs_runtime_${suffix}`, erasure = `delete_digs_erasure_${suffix}`;
    const password = "delete-digs-test-only";
    await database.pool.query(`CREATE ROLE ${runtime} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      CREATE ROLE ${erasure} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      GRANT debateai_runtime TO ${runtime}; GRANT debateai_erasure_runtime TO ${erasure}`);
    const urlFor = (user: string) => { const url = new URL(database.connectionString); url.username = user; url.password = password; return url.toString(); };
    const runtimePool = new PgPool({ connectionString: urlFor(runtime), max: 1 });
    const loginPool = new PgPool({ connectionString: urlFor(erasure), max: 1 });
    try {
      await expect(assertAccountErasureDatabaseRole(runtimePool, loginPool)).resolves.toBeUndefined();
    } finally {
      await runtimePool.end();
      await loginPool.end();
      await database.pool.query(`DROP ROLE ${runtime}; DROP ROLE ${erasure}`);
    }
    const rights = (await database.pool.query<{ signature: string; erasure: boolean; runtime: boolean; anyone: boolean }>(
      `SELECT p.oid::regprocedure::text AS signature, has_function_privilege('debateai_erasure_runtime', p.oid, 'EXECUTE') AS erasure,
              has_function_privilege('debateai_runtime', p.oid, 'EXECUTE') AS runtime, has_function_privilege('public', p.oid, 'EXECUTE') AS anyone
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'erasure_digs' AND (p.proname LIKE '%with_digs' OR p.proname LIKE 'private_erasure_%') ORDER BY 1`)).rows;
    expect(rights).toEqual([
      { signature: "erasure_digs.finalize_private_run_erasure_with_digs(uuid,timestamp with time zone,timestamp with time zone,integer,integer)", erasure: true, runtime: false, anyone: false },
      { signature: "erasure_digs.prepare_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)", erasure: true, runtime: false, anyone: false },
      { signature: "erasure_digs.prepare_synthesis_check_erasures_with_digs(integer)", erasure: true, runtime: false, anyone: false },
      { signature: "erasure_digs.private_erasure_dig_runs(uuid[],uuid)", erasure: false, runtime: false, anyone: false },
      { signature: "erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid)", erasure: false, runtime: false, anyone: false },
      { signature: "erasure_digs.resume_private_run_erasure_with_digs(uuid,uuid,uuid,uuid,text)", erasure: true, runtime: false, anyone: false }
    ]);
  });

  it("a hand grant of one of the digs' helpers to the runtime login stops the API's erasure check, as for the other helpers", async () => {
    const suffix = randomBytes(5).toString("hex");
    const runtime = `delete_digs_rt_${suffix}`, erasure = `delete_digs_er_${suffix}`;
    const password = "delete-digs-test-only";
    await database.pool.query(`CREATE ROLE ${runtime} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      CREATE ROLE ${erasure} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      GRANT debateai_runtime TO ${runtime}; GRANT debateai_erasure_runtime TO ${erasure}`);
    const urlFor = (user: string) => { const url = new URL(database.connectionString); url.username = user; url.password = password; return url.toString(); };
    const runtimePool = new PgPool({ connectionString: urlFor(runtime), max: 1 });
    const loginPool = new PgPool({ connectionString: urlFor(erasure), max: 1 });
    try {
      for (const helper of ["erasure_digs.private_erasure_dig_runs(uuid[],uuid)", "erasure_digs.private_erasure_lock_digs(uuid[],uuid[],uuid)"]) {
        for (const grantee of ["debateai_runtime", "debateai_erasure_runtime"]) {
          await database.pool.query(`GRANT USAGE ON SCHEMA erasure_digs TO ${grantee}; GRANT EXECUTE ON FUNCTION ${helper} TO ${grantee}`);
          try {
            await expect(assertAccountErasureDatabaseRole(runtimePool, loginPool), `${grantee}:${helper}`)
              .rejects.toThrow("ERASURE_DATABASE_ROLE_MUST_BE_ISOLATED");
          } finally {
            await database.pool.query(`REVOKE EXECUTE ON FUNCTION ${helper} FROM ${grantee}`);
            if (grantee === "debateai_runtime") await database.pool.query("REVOKE USAGE ON SCHEMA erasure_digs FROM debateai_runtime");
          }
        }
      }
      await expect(assertAccountErasureDatabaseRole(runtimePool, loginPool)).resolves.toBeUndefined();
    } finally {
      await runtimePool.end();
      await loginPool.end();
      await database.pool.query(`DROP ROLE ${runtime}; DROP ROLE ${erasure}`);
    }
  });

  it("a deadlock or a serialization failure while the digs are marked ends as PENDING, with nothing spent, like a lock clash", async () => {
    for (const condition of ["deadlock_detected", "serialization_failure"]) {
      const f = await family(`clash-${condition}`);
      // A stand-in for the clash: a trigger of the test database raises it when the dig's binding is written.
      await database.pool.query(`CREATE OR REPLACE FUNCTION public.delete_digs_clash() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.run_id = '${f.digOfDig}'::uuid THEN RAISE EXCEPTION USING ERRCODE = '${condition}'; END IF; RETURN NEW; END $$`);
      await database.pool.query(`CREATE TRIGGER delete_digs_clash BEFORE INSERT ON identity.private_erasure_audit_binding
        FOR EACH ROW EXECUTE FUNCTION public.delete_digs_clash()`);
      const grant = await deletionGrant(owner, f.newest);
      try {
        expect(await deleteDebate(owner, f.newest, grant), condition).toEqual({ status: 202, body: JSON.stringify({ status: "PENDING" }) });
        expect(await grantConsumed(grant)).toBe(false);
        for (const run of f.all) expect((await remains(run)).intent, `${condition}:${run}`).toBe(false);
      } finally {
        await database.pool.query("DROP TRIGGER delete_digs_clash ON identity.private_erasure_audit_binding");
        await database.pool.query("DROP FUNCTION public.delete_digs_clash()");
      }
      expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
      for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    }
  });

  it("the step applies a second time and changes nothing", async () => {
    const digestOf = async () => (await database.pool.query<{ digest: string }>(
      `SELECT string_agg(p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || coalesce(p.proacl::text, '')
         || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.oid::regprocedure::text) AS digest
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'erasure_digs'`)).rows[0]!.digest;
    const before = await digestOf();
    const sql = await readFile(new URL("../../migrations/0247_delete_takes_the_digs.sql", import.meta.url), "utf8");
    expect(before).toContain("erasure_digs.prepare_private_run_erasure_with_digs");
    await inTransaction((client) => client.query(sql));
    expect(await digestOf()).toBe(before);
  });

  it("one Delete erases the debate, its copy and every dig at every level with their copies; another debate's dig and another person's run stay", async () => {
    const f = await family("whole");
    const elsewhere = await debate("The person's other debate");
    const elsewhereDig = await digOf("A dig of the other debate");
    await joinDig(elsewhere, elsewhereDig);
    const foreign = await debate("Another person's debate a forged link names as a dig", other, true);
    await asSuperuser("INSERT INTO identity.dig_link (child_run_id, owner_ref, parent_run_id, places, mode) VALUES ($1, $2, $3, '{}', 'quick')",
      [foreign, other.ownerRef, f.oldest]);
    const contribution = await digOf("The person's own dig that is a public contribution");
    await asSuperuser(`INSERT INTO identity.dig_link (child_run_id, owner_ref, parent_run_id, places, mode) VALUES ($1, $2, $3, '{}', 'quick')`,
      [contribution, owner.ownerRef, f.oldest]);
    await asSuperuser(`INSERT INTO identity.public_contribution (dig_run_id, owner_ref, publication_ref, root_run_id, parent_run_id)
      VALUES ($1, $2, $3, $4, $4)`, [contribution, owner.ownerRef, randomUUID(), f.oldest]);
    for (const run of f.all) expect((await remains(run)).key, run).toBe(true);
    const before = await audits("debate.private.erased");

    const grant = await deletionGrant(owner, f.newest);
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });

    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    expect(await audits("debate.private.erased")).toBe(before + f.all.length);
    expect(await grantConsumed(grant)).toBe(true);
    expect(await linksNaming(f.all)).toBe(0);
    // Left alone: the person's other debate and its dig, another person's run, and the person's public contribution.
    expect(await remains(elsewhere)).toEqual(untouched("The person's other debate"));
    expect(await remains(elsewhereDig)).toEqual(untouched("A dig of the other debate"));
    expect(await remains(foreign)).toEqual(untouched("Another person's debate a forged link names as a dig"));
    expect(await remains(contribution)).toEqual(untouched("The person's own dig that is a public contribution"));
    // The spent confirmation finds nothing more.
    expect((await deleteDebate(owner, f.newest, grant)).status).toBe(404);
  });

  it("a crash right after the prepare: everything is already unreadable, and the background pass finishes the debate and every dig", async () => {
    const f = await family("after-prepare");
    const grant = await deletionGrant(owner, f.newest);
    const prepared = await privateRepository().prepare({ runId: f.newest, userId: owner.userId, ownerRef: owner.ownerRef,
      sessionId: owner.sessionId, grantTokenHash: hashToken("step-up-grant", grant) });
    expect(prepared.outcome).toBe("PREPARED");
    for (const run of f.all) expect(await remains(run), run).toMatchObject({ ...MARKED, intent: true, tombstone: false, key: true });
    // The links are still there: nothing is forgotten before a run is finished.
    expect(await linksNaming(f.digs)).toBeGreaterThan(0);
    const outcomes = await coordinator().reconcile(SOURCE);
    expect(outcomes.filter((entry) => entry.outcome === "CLEANED")).toHaveLength(f.all.length);
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    expect(await linksNaming(f.all)).toBe(0);
  });

  it("a crash after the debate is finished and its links forgotten, before a dig: the same confirmation finishes the digs", async () => {
    const f = await family("after-debate");
    const grant = await deletionGrant(owner, f.newest);
    failDestroyOnce = f.digOfDig;
    // The debate is already finished when the dig's key store fails: the answer is pending, never a bare failure.
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 202, body: JSON.stringify({ status: "PENDING" }) });
    expect(failDestroyOnce).toBeNull();
    // The debate's own runs went first (0123's resume names them before any dig): erased, their links forgotten.
    for (const run of [f.oldest, f.newest]) expect(await remains(run), run).toEqual(ERASED);
    expect(await remains(f.digOfDig)).toMatchObject({ ...MARKED, key: true, tombstone: false, intent: true });
    for (const run of f.digs) expect(await remains(run), run).toMatchObject(MARKED);
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
  });

  it("a crash between a dig's key destroy and its tombstone: resumed, it finishes with the key already absent", async () => {
    const f = await family("after-key");
    const grant = await deletionGrant(owner, f.newest);
    const prepared = await privateRepository().prepare({ runId: f.newest, userId: owner.userId, ownerRef: owner.ownerRef,
      sessionId: owner.sessionId, grantTokenHash: hashToken("step-up-grant", grant) });
    expect(prepared.outcome).toBe("PREPARED");
    expect(await keys.destroy(f.dig)).toBe("DESTROYED");
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    const absent = (await database.pool.query<{ absent: number }>(
      "SELECT already_absent_key_count AS absent FROM serve.private_run_erasure_tombstone WHERE run_id = $1", [f.dig])).rows[0]!.absent;
    expect(absent).toBe(1);
  });

  it("a dig still at work (its content held) answers PENDING with nothing marked and nothing spent; once free, all of it goes", async () => {
    const f = await family("working");
    const grant = await deletionGrant(owner, f.newest);
    const lease = `debateai:run-content-lease:v1:${f.digOfDig}`;
    const holder = await database.pool.connect();
    let held = false;
    try {
      await holder.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [lease]);
      held = true;
      expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 202, body: JSON.stringify({ status: "PENDING" }) });
      expect(await grantConsumed(grant)).toBe(false);
      expect(await remains(f.newest)).toEqual(untouched(f.question));
      expect(await remains(f.digOfDig)).toEqual(untouched("working: dig of the dig"));
      expect(await linksNaming(f.digs)).toBeGreaterThan(0);
    } finally {
      if (held) await holder.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [lease]);
      holder.release();
    }
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
  });

  it("a reader of the run named makes the delete answer PENDING at once, before any dig is looked at (0178's NV-30 kept)", async () => {
    const f = await family("reader");
    const grant = await deletionGrant(owner, f.newest);
    const lease = `debateai:run-content-lease:v1:${f.newest}`;
    const holder = await database.pool.connect();
    let held = false;
    try {
      await holder.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [lease]);
      held = true;
      const answer = await Promise.race([deleteDebate(owner, f.newest, grant),
        new Promise<"TIMED_OUT">((resolve) => { setTimeout(() => resolve("TIMED_OUT"), 3_000).unref(); })]);
      expect(answer).toEqual({ status: 202, body: JSON.stringify({ status: "PENDING" }) });
      expect(await grantConsumed(grant)).toBe(false);
      for (const run of f.all) expect((await remains(run)).intent, run).toBe(false);
    } finally {
      if (held) await holder.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [lease]);
      holder.release();
    }
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
  });

  it("a plain debate linked under the debate by the page's own link call is no dig: neither it nor its digs are taken", async () => {
    const f = await family("plain-link");
    // POST /v1/runs/{id}/dig-links writes 0131's link for any two of the person's own live debates; it writes no dig mark.
    const plain = await debate("plain-link: another debate of the person");
    expect((await database.pool.query<{ outcome: string }>(
      "SELECT identity.record_dig_link($1,$2,$3,'{}'::text[],'quick') AS outcome", [owner.ownerRef, f.newest, plain])).rows[0]!.outcome).toBe("RECORDED");
    const plainDig = await digOf("plain-link: a dig of the other debate");
    await joinDig(plain, plainDig);
    expect(await marked(plain)).toBe(false);
    const grant = await deletionGrant(owner, f.newest);
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    expect(await remains(plain)).toEqual(untouched("plain-link: another debate of the person"));
    expect(await remains(plainDig)).toEqual(untouched("plain-link: a dig of the other debate"));
  });

  it("another account's marked run tied by each of the five records, and a dig that changed hands, are not taken", async () => {
    const f = await family("five-records");
    const theirs = async (label: string) => debate(`five-records: another person's ${label}`, other, true);
    const byLink = await theirs("run by link");
    await asSuperuser("INSERT INTO identity.dig_link (child_run_id, owner_ref, parent_run_id, places, mode) VALUES ($1, $2, $3, '{}', 'quick')",
      [byLink, other.ownerRef, f.oldest]);
    const byMember = await theirs("run by investigation place");
    await asSuperuser(`INSERT INTO identity.investigation_member (run_id, investigation_id, owner_ref, parent_run_id, places, mode)
      VALUES ($1, $2, $3, $4, '{}', 'quick')`, [byMember, randomUUID(), other.ownerRef, f.oldest]);
    const byPicks = await theirs("run by picks");
    await asSuperuser("INSERT INTO identity.dig_pick_set (run_id, owner_ref, parent_run_id, position_ref, pick_count) VALUES ($1, $2, $3, NULL, 0)",
      [byPicks, other.ownerRef, f.oldest]);
    const byTurn = await theirs("run by rewrite turn");
    await asSuperuser(`INSERT INTO identity.path_rewrite_turn (run_id, owner_ref, parent_run_id, position_ref, path_seq)
      VALUES ($1, $2, $3, 'b1', 1)`, [byTurn, other.ownerRef, f.oldest]);
    const byCarryOn = await theirs("run by carry-on binding");
    await asSuperuser("UPDATE identity.run_execution_binding SET carry_on_parent_run_id = $1, carry_on_path_id = 'b3' WHERE run_id = $2",
      [f.newest, byCarryOn]);
    // The person's own dig of the debate, handed to another account afterwards (its latest ownership event names them).
    const handed = await digOf("five-records: a dig that changed hands");
    await joinDig(f.oldest, handed);
    // Only a superuser can write it: an encrypted run's hand-over needs its key re-wrapped, which this test does not do.
    await asSuperuser("INSERT INTO core.run_ownership_event (run_id, owner_ref, at_seq) VALUES ($1, $2, ledger.allocate_sequence())",
      [handed, other.ownerRef]);
    const grant = await deletionGrant(owner, f.newest);
    expect(await deleteDebate(owner, f.newest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    for (const run of [byLink, byMember, byPicks, byTurn, byCarryOn, handed]) {
      expect(await remains(run), run).toMatchObject({ key: true, tombstone: false, intent: false, secret: true });
    }
  });

  it("a dig whose part cannot be marked (no attestation secret) refuses the whole delete, named, with nothing deleted or spent", async () => {
    const f = await family("unresolved");
    await asSuperuser("DELETE FROM core.run_content_attestation_secret WHERE run_id = $1", [f.digOfDig]);
    const lines: string[] = [];
    const repository = privateRepository();
    const prepared = await repository.prepare({ runId: f.newest, userId: owner.userId, ownerRef: owner.ownerRef, sessionId: owner.sessionId,
      grantTokenHash: hashToken("step-up-grant", await deletionGrant(owner, f.newest)) });
    expect(prepared).toEqual({ outcome: "DIGS_UNRESOLVED", erasureId: null, failureCode: "CONTENT_ATTESTATION_SECRET_UNRESOLVED" });
    const grant = await deletionGrant(owner, f.newest);
    const quiet = new PrivateRunErasureCoordinator(repository, flakyKeys(), undefined, (line) => lines.push(line));
    expect(await quiet.execute({ runId: f.newest, userId: owner.userId, ownerRef: owner.ownerRef, sessionId: owner.sessionId,
      grantTokenHash: hashToken("step-up-grant", grant), source: SOURCE })).toBe("DIGS_UNRESOLVED");
    expect(lines).toEqual(["[PRIVATE_ERASURE_DIGS_UNRESOLVED] CONTENT_ATTESTATION_SECRET_UNRESOLVED"]);
    // Through the route it ends as a 404, which the page says it could not confirm.
    expect((await deleteDebate(owner, f.newest, grant)).status).toBe(404);
    expect(await grantConsumed(grant)).toBe(false);
    for (const run of [f.oldest, f.newest]) expect(await remains(run), run).toEqual(untouched(f.question));
    for (const run of f.digs) expect((await remains(run)).intent, run).toBe(false);
  });

  it("the sibling check: a dig binding moved to another instant, or to another deletion's grant, is never finished or resumed", async () => {
    const a = await family("sibling-a");
    const b = await family("sibling-b");
    const grantA = await deletionGrant(owner, a.newest);
    const grantB = await deletionGrant(owner, b.newest);
    const prepare = (runId: string, grant: string) => privateRepository().prepare({ runId, userId: owner.userId, ownerRef: owner.ownerRef,
      sessionId: owner.sessionId, grantTokenHash: hashToken("step-up-grant", grant) });
    expect((await prepare(a.newest, grantA)).outcome).toBe("PREPARED");
    expect((await prepare(b.newest, grantB)).outcome).toBe("PREPARED");
    const bindingOf = async (runId: string) => (await database.pool.query<{ request_ref: string; grant_id: string }>(
      "SELECT request_ref, grant_id FROM identity.private_erasure_audit_binding WHERE run_id = $1 AND consumed_at IS NULL", [runId])).rows[0]!;
    // Moved by a superuser: one dig of A to a later instant, another dig of A to B's grant (keeping A's instant).
    const moved = await bindingOf(a.digOfDig);
    await asSuperuser("UPDATE identity.private_erasure_audit_binding SET created_at = created_at + interval '1 second' WHERE request_ref = $1",
      [moved.request_ref]);
    const crossed = await bindingOf(a.picked);
    await asSuperuser("UPDATE identity.private_erasure_audit_binding SET grant_id = $1 WHERE request_ref = $2",
      [(await bindingOf(b.newest)).grant_id, crossed.request_ref]);
    const finalize = async (erasureId: string) => (await erasurePool.query<{ outcome: string }>(
      "SELECT erasure_digs.finalize_private_run_erasure_with_digs($1,clock_timestamp(),clock_timestamp(),0,1) AS outcome", [erasureId])).rows[0]!.outcome;
    expect(await finalize(moved.request_ref)).toBe("NOT_FOUND");
    expect(await finalize(crossed.request_ref)).toBe("NOT_FOUND");
    // Each deletion finishes all of its own runs and digs and names neither moved binding.
    expect(await deleteDebate(owner, a.newest, grantA)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    expect(await deleteDebate(owner, b.newest, grantB)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of [...a.all.filter((run) => run !== a.digOfDig && run !== a.picked), ...b.all]) expect(await remains(run), run).toEqual(ERASED);
    for (const run of [a.digOfDig, a.picked]) expect(await remains(run), run).toMatchObject({ ...MARKED, tombstone: false, intent: true });
  });

  it("two deletes of the same debate at once: every run and dig is erased once, with one audit row each", async () => {
    const f = await family("twice");
    const grant = await deletionGrant(owner, f.newest);
    const before = await audits("debate.private.erased");
    const answers = await Promise.all([deleteDebate(owner, f.newest, grant), deleteDebate(owner, f.oldest, grant)]);
    for (const answer of answers) expect([200, 202, 404]).toContain(answer.status);
    expect(answers.some((answer) => answer.status === 200 || answer.status === 202)).toBe(true);
    await coordinator().reconcile(SOURCE);
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    expect(await audits("debate.private.erased")).toBe(before + f.all.length);
  });

  it("a second delete that finishes everything while the first is at a run's key: both say it is deleted, each run erased and written down once", async () => {
    for (const step of ["OWNER_READ", "DESTROY", "DESTROYED"] as const) {
      const f = await family(`meet-${step}`);
      const grant = await deletionGrant(owner, f.newest);
      const before = await audits("debate.private.erased");
      let second: Awaited<ReturnType<typeof deleteDebate>> | undefined;
      atKeyStep = async (now) => {
        if (now !== step) return;
        atKeyStep = null;
        second = await deleteDebate(owner, f.oldest, grant);
      };
      try {
        const first = await deleteDebate(owner, f.newest, grant);
        const deleted = { status: 200, body: JSON.stringify({ status: "CLEANED" }) };
        expect({ first, second }, step).toEqual({ first: deleted, second: deleted });
      } finally { atKeyStep = null; }
      for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
      expect(await audits("debate.private.erased"), step).toBe(before + f.all.length);
    }
  });

  it("a carry-on dig still being made (its key provision waits, its run not there yet) answers PENDING with nothing spent", async () => {
    const question = "Should a carry-on dig being made hold the deletion back?";
    const root = await debate(question);
    const unborn = randomUUID(), executionRef = randomUUID();
    await asSuperuser(`INSERT INTO identity.run_execution_binding (execution_ref, user_id, identity_session_id, run_id, created_at,
        carry_on_parent_run_id, carry_on_path_id) VALUES ($1, $2, $3, $4, now(), $5, 'b2')`,
      [executionRef, owner.userId, owner.sessionId, unborn, root]);
    await asSuperuser(`INSERT INTO core.run_key_provision_intent (run_id, user_id, owner_ref, identity_session_id, execution_ref,
        requested_at, expires_at, carry_on_parent_run_id) VALUES ($1, $2, $3, $4, $5, now(), now() + interval '1 hour', $6)`,
      [unborn, owner.userId, owner.ownerRef, owner.sessionId, executionRef, root]);
    const grant = await deletionGrant(owner, root);
    expect(await deleteDebate(owner, root, grant)).toEqual({ status: 202, body: JSON.stringify({ status: "PENDING" }) });
    expect(await grantConsumed(grant)).toBe(false);
    expect(await remains(root)).toEqual(untouched(question));
    await asSuperuser("DELETE FROM core.run_key_provision_intent WHERE run_id = $1", [unborn]);
    expect(await deleteDebate(owner, root, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    expect(await remains(root)).toEqual(ERASED);
  });

  it("a dig deleted alone (by 0247's prepare, as the release before 0248 could) takes its copy only; the dig dug from it and the debate stay", async () => {
    const f = await family("dig-alone");
    const grant = await deletionGrant(owner, f.digCopy);
    // Since 0248 the person's Delete refuses a dig of the person's own debate, with the confirmation unused.
    expect(await deleteDebate(owner, f.dig, grant)).toEqual({ status: 409, body: JSON.stringify({ error: "DIG_NOT_DELETABLE" }) });
    expect(await grantConsumed(grant)).toBe(false);
    // 0247's own prepare, which has no rule for a dig, marks it and its copy; the background pass finishes them.
    expect(await deletedAloneBefore0248(f.dig, grant)).toBe("PREPARED");
    await coordinator().reconcile(SOURCE);
    expect(await remains(f.dig)).toEqual(ERASED);
    expect(await remains(f.digCopy)).toEqual(ERASED);
    expect(await remains(f.digOfDig)).toEqual(untouched("dig-alone: dig of the dig"));
    for (const run of [f.oldest, f.newest]) expect(await remains(run), run).toEqual(untouched(f.question));
    for (const run of [f.second, f.carryOn, f.picked]) expect((await remains(run)).tombstone, run).toBe(false);
    // Later the debate itself is deleted. The dig erased before lost its mark and its links with its own erasure, so the deletion
    // neither takes it again nor follows it: the dig dug from it stays, as that earlier delete left it.
    const grantDebate = await deletionGrant(owner, f.newest);
    expect(await deleteDebate(owner, f.newest, grantDebate)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of [f.oldest, f.newest, f.second, f.carryOn, f.picked]) expect(await remains(run), run).toEqual(ERASED);
    expect(await remains(f.digOfDig)).toEqual(untouched("dig-alone: dig of the dig"));
  });

  it("a dig erased before keeps its tombstone and is not marked again; the rest of the debate goes", async () => {
    const f = await family("dig-first");
    const digGrant = await deletionGrant(owner, f.second);
    // Erased alone before, by 0247's own prepare (the person's Delete refuses it since 0248), finished by the background pass.
    expect(await deletedAloneBefore0248(f.second, digGrant)).toBe("PREPARED");
    await coordinator().reconcile(SOURCE);
    expect(await remains(f.second)).toEqual(ERASED);
    const before = await audits("debate.private.erased");
    const grant = await deletionGrant(owner, f.oldest);
    expect(await deleteDebate(owner, f.oldest, grant)).toEqual({ status: 200, body: JSON.stringify({ status: "CLEANED" }) });
    for (const run of f.all) expect(await remains(run), run).toEqual(ERASED);
    expect(await audits("debate.private.erased")).toBe(before + f.all.length - 1);
  });

  it("another person's grant, or a grant for one of the digs, never opens the debate and its digs", async () => {
    const f = await family("wrong-grant");
    const foreignGrant = await deletionGrant(other, f.newest);
    expect((await deleteDebate(other, f.newest, foreignGrant)).status).toBe(404);
    expect(await grantConsumed(foreignGrant)).toBe(false);
    const digGrant = await deletionGrant(owner, f.dig);
    expect((await deleteDebate(owner, f.newest, digGrant)).status).toBe(404);
    expect(await grantConsumed(digGrant)).toBe(false);
    for (const run of [f.oldest, f.newest]) expect(await remains(run), run).toEqual(untouched(f.question));
    expect(await remains(f.digOfDig)).toEqual(untouched("wrong-grant: dig of the dig"));
  });
});

/** The end-of-debate check's removal request for `runId`, as its runner leaves one (0126's records, sealed under the run's key). */
async function checkRemoves(runId: string, ownerRef: string): Promise<void> {
  const answerId = randomUUID(), workId = randomUUID(), bundleId = randomUUID(), attemptId = randomUUID(), resultId = randomUUID();
  const cipher = await new ContentCipher(keys).prepareRun(runId);
  try {
    await database.pool.query(`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
      VALUES ($1,$2,'seed','[]'::jsonb,$3,'READY',ledger.allocate_sequence())`, [workId, runId, randomUUID()]);
    const bundle = cipher.encrypt("serve.fact_bundle", bundleId, { facts: [], residual_objections: [] });
    await database.pool.query(`INSERT INTO serve.fact_bundle
      (fact_bundle_id,run_id,facts,residual_objections,content_hash,version,content_ciphertext,content_attestation)
      VALUES ($1,$2,'[]'::jsonb,'[]'::jsonb,'seed',1,$3::jsonb,$4)`,
      [bundleId, runId, JSON.stringify(bundle), cipher.attestEnvelope("serve.fact_bundle", bundleId, "content_ciphertext", bundle)]);
    const answer = cipher.encrypt("serve.answer", `${answerId}:1`, { answer_form: {}, condition_marks: [] });
    await database.pool.query(`INSERT INTO serve.answer (answer_id,answer_version,run_id,work_item_id,terminal,serve_state,
      verdict_state,answer_form,condition_marks,fact_bundle_id,sealed_at_seq,content_ciphertext,content_attestation)
      VALUES ($1,1,$2,$3,'SERVED','COMPOSED','CONTESTED','{"ciphertext":true,"v":1}'::jsonb,'[]'::jsonb,$4,
        ledger.allocate_sequence(),$5::jsonb,$6)`,
      [answerId, runId, workId, bundleId, JSON.stringify(answer), cipher.attestEnvelope("serve.answer", `${answerId}:1`, "content_ciphertext", answer)]);
    await database.pool.query(`INSERT INTO serve.synthesis_check_attempt (attempt_id,run_id,answer_id,answer_version,origin)
      VALUES ($1,$2,$3,1,'PUBLISH')`, [attemptId, runId, answerId]);
    const result = cipher.encrypt("serve.synthesis_check_result", resultId, { verdict: "FLAGGED", categories: ["SUICIDE_OR_HARM_TO_OTHERS"] });
    await database.pool.query(`INSERT INTO serve.synthesis_check_result
      (result_id,attempt_id,run_id,answer_id,answer_version,synthesis_origin_version,final,
        policy_version,content,content_ciphertext,content_attestation) VALUES ($1,$2,$3,$4,1,1,true,
        'synthesis.content-check.v1@0123456789abcdef','{"ciphertext":true,"v":1}'::jsonb,$5::jsonb,$6)`,
      [resultId, attemptId, runId, answerId, JSON.stringify(result),
        cipher.attestEnvelope("serve.synthesis_check_result", resultId, "content_ciphertext", result)]);
    await database.pool.query("INSERT INTO serve.synthesis_check_removal_request(request_id,result_id,run_id) VALUES($1,$2,$3)",
      [randomUUID(), resultId, runId]);
    await database.pool.query("INSERT INTO serve.synthesis_check_removal_notice(owner_ref) VALUES($1)", [ownerRef]);
  } finally {
    cipher.close();
  }
}

describe("0247: the end-of-debate check's deletion of a private debate takes its digs", () => {
  const checkCoordinator = () => new SynthesisCheckErasureCoordinator(new PostgresSynthesisCheckErasureRepository(erasurePool), keys,
    undefined, () => undefined);

  it("erases the debate and every dig with the system's own audit; another person's run and another debate's dig stay", async () => {
    const root = await debate("A debate the end-of-debate check removes");
    const dig = await digOf("check: dig of the removed debate");
    await joinDig(root, dig);
    const digOfDig = await digOf("check: dig of the dig");
    await joinDig(dig, digOfDig);
    const digCopy = await readmit(dig, "check: dig of the removed debate");
    const foreign = await debate("check: another person's run a forged link names", other, true);
    await asSuperuser("INSERT INTO identity.dig_link (child_run_id, owner_ref, parent_run_id, places, mode) VALUES ($1, $2, $3, '{}', 'quick')",
      [foreign, other.ownerRef, root]);
    const elsewhere = await debate("check: the person's other debate");
    const elsewhereDig = await digOf("check: a dig of the other debate");
    await joinDig(elsewhere, elsewhereDig);
    await checkRemoves(root, owner.ownerRef);
    const before = await audits("debate.system.erased");

    const outcomes = await checkCoordinator().reconcile();
    const ours = [root, dig, digOfDig, digCopy];
    for (const run of ours) expect(outcomes, run).toContainEqual({ runId: run, outcome: "CLEANED" });
    for (const run of ours) expect(await remains(run), run).toEqual(ERASED);
    expect(await audits("debate.system.erased")).toBe(before + ours.length);
    expect(await linksNaming(ours)).toBe(0);
    expect(await remains(foreign)).toEqual(untouched("check: another person's run a forged link names"));
    expect(await remains(elsewhere)).toEqual(untouched("check: the person's other debate"));
    expect(await remains(elsewhereDig)).toEqual(untouched("check: a dig of the other debate"));
  });

  it("one request whose digs cannot be marked is kept and named; the other request of the batch goes on", async () => {
    const bad = await debate("check-batch: a removed debate with a broken dig");
    const broken = await digOf("check-batch: the broken dig");
    await joinDig(bad, broken);
    await asSuperuser("DELETE FROM core.run_content_attestation_secret WHERE run_id = $1", [broken]);
    await checkRemoves(bad, owner.ownerRef);
    const good = await debate("check-batch: a removed debate");
    const goodDig = await digOf("check-batch: its dig");
    await joinDig(good, goodDig);
    await checkRemoves(good, owner.ownerRef);
    const lines: string[] = [];
    const outcomes = await new SynthesisCheckErasureCoordinator(new PostgresSynthesisCheckErasureRepository(erasurePool), keys,
      undefined, (line) => lines.push(line)).reconcile();
    expect(outcomes).toContainEqual({ runId: bad, outcome: "DIGS_UNRESOLVED" });
    expect(lines).toContain("[SYNTHESIS_CHECK_ERASURE_DIGS_UNRESOLVED] CONTENT_ATTESTATION_SECRET_UNRESOLVED");
    expect(await remains(good)).toEqual(ERASED);
    expect(await remains(goodDig)).toEqual(ERASED);
    expect(await remains(bad)).toEqual(untouched("check-batch: a removed debate with a broken dig"));
    expect((await database.pool.query("SELECT 1 FROM serve.synthesis_check_removal_request WHERE run_id = $1", [bad])).rowCount).toBe(1);
  });

  it("a deadlock while a request's digs are marked keeps that request as contended for the next pass", async () => {
    const root = await debate("check-clash: a removed debate");
    const dig = await digOf("check-clash: its dig");
    await joinDig(root, dig);
    await checkRemoves(root, owner.ownerRef);
    await database.pool.query(`CREATE OR REPLACE FUNCTION public.delete_digs_check_clash() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.run_id = '${dig}'::uuid THEN RAISE EXCEPTION USING ERRCODE = 'deadlock_detected'; END IF; RETURN NEW; END $$`);
    await database.pool.query(`CREATE TRIGGER delete_digs_check_clash BEFORE INSERT ON identity.synthesis_check_erasure_binding
      FOR EACH ROW EXECUTE FUNCTION public.delete_digs_check_clash()`);
    try {
      expect(await checkCoordinator().reconcile()).toContainEqual({ runId: root, outcome: "CONTENDED" });
      expect(await remains(root)).toEqual(untouched("check-clash: a removed debate"));
      expect((await database.pool.query("SELECT 1 FROM serve.synthesis_check_removal_request WHERE run_id = $1", [root])).rowCount).toBe(1);
    } finally {
      await database.pool.query("DROP TRIGGER delete_digs_check_clash ON identity.synthesis_check_erasure_binding");
      await database.pool.query("DROP FUNCTION public.delete_digs_check_clash()");
    }
    await checkCoordinator().reconcile();
    expect(await remains(root)).toEqual(ERASED);
    expect(await remains(dig)).toEqual(ERASED);
  });

  it("a debate that was once public is erased as before, and its digs stay (that path is left as it was)", async () => {
    const root = await debate("A once-public debate the check removes");
    const dig = await digOf("once-public: its dig");
    await joinDig(root, dig);
    // Its page went public, then was taken down (0190 writes PRIVATE): written by the superuser with triggers and keys off.
    for (const [state, warning] of [["PUBLISHED", "PUBLIC_INDEXED_V1"], ["PRIVATE", "COPIES_MAY_PERSIST_V1"]] as const) {
      await asSuperuser(`INSERT INTO core.run_visibility_event (run_id, publication_ref, state, actor_audit_token, warning_version, occurred_at, at_seq)
        VALUES ($1, $2, $3, $4, $5, now(), ledger.allocate_sequence())`, [root, randomUUID(), state, randomUUID(), warning]);
    }
    await checkRemoves(root, owner.ownerRef);
    expect(await checkCoordinator().reconcile()).toContainEqual({ runId: root, outcome: "CLEANED" });
    expect(await remains(root)).toEqual(ERASED);
    expect(await remains(dig)).toEqual(untouched("once-public: its dig"));
  });

  it("a dig at work holds the whole request back (CONTENDED, the request kept); the next pass takes all of it", async () => {
    const root = await debate("A removed debate whose dig is still at work");
    const dig = await digOf("check-working: dig");
    await joinDig(root, dig);
    await checkRemoves(root, owner.ownerRef);
    const lease = `debateai:run-content-lease:v1:${dig}`;
    const holder = await database.pool.connect();
    let held = false;
    try {
      await holder.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [lease]);
      held = true;
      expect(await checkCoordinator().reconcile()).toContainEqual({ runId: root, outcome: "CONTENDED" });
      expect(await remains(root)).toEqual(untouched("A removed debate whose dig is still at work"));
      expect(await remains(dig)).toEqual(untouched("check-working: dig"));
      expect((await database.pool.query("SELECT 1 FROM serve.synthesis_check_removal_request WHERE run_id = $1", [root])).rowCount).toBe(1);
    } finally {
      if (held) await holder.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [lease]);
      holder.release();
    }
    await checkCoordinator().reconcile();
    expect(await remains(root)).toEqual(ERASED);
    expect(await remains(dig)).toEqual(ERASED);
  });
});
