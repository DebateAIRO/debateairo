import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool as PgPool, type PoolClient } from "pg";
import { buildApi, type AskApplication } from "@debateai/api";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, generateDek, hashToken, loadKek,
  type AuditContextHasher
} from "@debateai/crypto";
import {
  PostgresAccountErasureRepository, PostgresPrivateRunErasureRepository, PrivateRunErasureCoordinator, RunRepository,
  RunWaitRepository, configureContentEncryption, migrate, recordRunSupersession, resolveRunRef, type ReadmissionPrincipal, type StartRunInput
} from "@debateai/db";
import { PostgresAccountErasureApplication } from "../../apps/api/src/account-erasure.js";
import { assertAccountErasureDatabaseRole } from "../../packages/db/src/account-erasure.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { TEST_APP_ORIGIN, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { apiTestPools, provisionRlsLogins, type ApiTestPools } from "../support/rls-logins.js";

/**
 * 0248 — A DIG IS DELETED ALONE ONLY WHEN THE RULE ALLOWS IT. A dig is part of its debate: deleting the debate deletes its digs
 * (0247), and the person's Delete refuses one dig on its own (409 DIG_NOT_DELETABLE, nothing deleted, the confirmation unused)
 * unless the AI check refused its public contribution or its debate is certainly gone, and nothing was dug from it. "Is it a dig"
 * comes only from what the server writes (the mark, a contribution, a carry-on binding), never from the link a page may write.
 * A deletion already marked still finishes. Over embedded Postgres and the whole migration chain, through the real route, the real
 * account-erasure application and coordinator on a connection acting as debateai_erasure_runtime, and a real file key store.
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

const RELEASE = ["r17", "0123456789ab"].join("-");
const hasher = {} as AuditContextHasher;
const SOURCE = { ip: "192.0.2.48", userAgent: "dig-deleted-alone-rule", requestId: "dig-deleted-alone-rule" };
const REFUSED = { status: 409, body: JSON.stringify({ error: "DIG_NOT_DELETABLE" }) };
const NOT_CHECKED = { status: 409, body: JSON.stringify({ error: "DELETE_NOT_CHECKED" }) };
const PENDING = { status: 202, body: JSON.stringify({ status: "PENDING" }) };
const CLEANED = { status: 200, body: JSON.stringify({ status: "CLEANED" }) };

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
    [userId, randomBytes(32), `dig-rule-${label}-${randomUUID()}`, randomUUID(), ownerRef]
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
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-dig-rule-"));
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
  tierProvenanceRef: "asker:dig-rule", compositionBudgetTier: "low" as const, planTier: "free" as const,
  depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(2), strangerSampleRate: 0,
  envelopeBasis: fixtureStructuralCeiling(4), batteryVersion: "dig-rule",
  askContract: { decision_scope: "dig-rule integration test", steering_presets: [], steering_annotations: [] },
  batteryRows: []
});

/** An encrypted run of `who`; a dig is started the way the site starts one, whose run's creation writes the mark (0171). */
async function debate(questionLine: string, who: Person = owner, dig = false): Promise<string> {
  const principal: StartRunInput["principal"] = { kind: "server", userId: who.userId, ownerRef: who.ownerRef };
  const runId = await new RunRepository(database.pool).startRun({
    ...runShape(questionLine), principal, sessionId: who.sessionId, callerScope: "ASKER", registerVersion: 16, releaseKey: RELEASE,
    ...(dig ? { digRun: true as const } : {})
  });
  const line = new RunWaitRepository(database.pool);
  await inTransaction(async (client) => {
    await line.enterWait(client, runId, new Date());
    await line.recordReason(client, runId, { waitsFor: "SWITCHING", personRecheckAt: null, at: new Date() });
  });
  return runId;
}
const digOf = (questionLine: string): Promise<string> => debate(questionLine, owner, true);

/** `old`'s re-admission as the waker writes it: a new run of the same person, then the edge (a dig's copy gets the mark, 0171). */
async function readmit(old: string, questionLine: string): Promise<string> {
  const principal: ReadmissionPrincipal = { kind: "readmitted-owner", ownerRef: owner.ownerRef };
  const created = await new RunRepository(database.pool).startReadmittedRun({
    ...runShape(questionLine), fromRunId: old, principal, registerVersion: 17, releaseKey: RELEASE
  });
  await inTransaction((client) => recordRunSupersession(client, { oldRunId: old, newRunId: created }));
  return created;
}

/** 0247's own prepare on the erasure login, as the release before calls it: it marks a run (and its digs) under `grant`. */
async function markedBefore0248(runId: string, grant: string): Promise<string> {
  return (await erasurePool.query<{ outcome: string }>("SELECT outcome FROM erasure_digs.prepare_private_run_erasure_with_digs($1,$2,$3,$4,$5)",
    [runId, owner.userId, owner.ownerRef, owner.sessionId, hashToken("step-up-grant", grant)])).rows[0]!.outcome;
}

/** Another connection holds `use`'s lock while `during` runs, then lets it go. */
async function whileHeld(take: (client: PoolClient) => Promise<void>, release: (client: PoolClient) => Promise<void>, during: () => Promise<void>): Promise<void> {
  const holder = await database.pool.connect();
  let held = false;
  try {
    await take(holder);
    held = true;
    await during();
  } finally {
    if (held) await release(holder);
    holder.release();
  }
}

/** A record only the definers write, put in place by the harness's superuser with triggers and keys off for this one statement. */
async function asSuperuser(sql: string, values: unknown[]): Promise<void> {
  await inTransaction(async (client) => {
    await client.query("SET LOCAL session_replication_role = replica");
    await client.query(sql, values);
  });
}

/** A dig of `parent` joined the way the API joins one at start (the investigation, its level and 0131's link). */
async function joinDig(parent: string, child: string): Promise<void> {
  const joined = (await database.pool.query<{ outcome: string }>(
    "SELECT outcome FROM identity.join_investigation_nested($1,$2,$3,'{}'::text[],'quick')", [owner.ownerRef, parent, child])).rows[0]!;
  expect(joined.outcome).toBe("JOINED");
}

/** The link a signed-in page may write between any two of the person's own live debates (POST /v1/runs/{id}/dig-links). */
async function pageLink(parent: string, child: string): Promise<void> {
  expect((await database.pool.query<{ outcome: string }>(
    "SELECT identity.record_dig_link($1,$2,$3,'{}'::text[],'quick') AS outcome", [owner.ownerRef, parent, child])).rows[0]!.outcome).toBe("RECORDED");
}

/** `child` as a carry-on dig of `parent`, as 0163's key provision binds one. */
async function carryOn(parent: string, child: string, path = "b1"): Promise<void> {
  await asSuperuser("UPDATE identity.run_execution_binding SET carry_on_parent_run_id = $1, carry_on_path_id = $3 WHERE run_id = $2",
    [parent, child, path]);
}

/** `dig` joined to the public page of `root` with the check's outcome (null: still being checked), as 0137's join and settle write it. */
async function contribute(dig: string, root: string, outcome: "ALLOWED" | "REFUSED" | "UNAVAILABLE" | null, who: Person = owner): Promise<string> {
  const publicationRef = randomUUID();
  await asSuperuser(`INSERT INTO identity.public_contribution (dig_run_id, owner_ref, publication_ref, root_run_id, parent_run_id, outcome, checked_at)
    VALUES ($1, $2, $3, $4, $4, $5, CASE WHEN $5::text IS NULL THEN NULL ELSE now() END)`, [dig, who.ownerRef, publicationRef, root, outcome]);
  return publicationRef;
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
      if (pools === undefined) throw new Error("DIG_RULE_POOLS_UNBUILT");
      return resolveRunRef(pools.runtime, runId);
    }
  };
}

const privateRepository = () => new PostgresPrivateRunErasureRepository(erasurePool, hasher);
const coordinator = () => new PrivateRunErasureCoordinator(privateRepository(), keys);

async function deleteDebate(who: Person, runId: string, grant: string) {
  const api = buildApi({
    application: askApplication(),
    sessions: testSessionApplication([owner.identity, other.identity]),
    accountErasure: new PostgresAccountErasureApplication(new PostgresAccountErasureRepository(erasurePool, hasher), coordinator()),
    allowedOrigin: TEST_APP_ORIGIN
  });
  try {
    const response = await api.inject({
      method: "DELETE", url: `/v1/debates/${runId}`, headers: testSessionHeaders(who.identity, true),
      payload: { step_up_grant: grant }
    });
    return { status: response.statusCode, body: response.body };
  } finally {
    await api.close();
  }
}

/** The route's answer for deleting `runId` with a fresh confirmation, and whether that confirmation was used. */
async function deleteWithFreshGrant(runId: string) {
  const grant = await deletionGrant(owner, runId);
  const answer = await deleteDebate(owner, runId, grant);
  return { ...answer, consumed: await grantConsumed(grant) };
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

async function contributionOf(dig: string) {
  return (await database.pool.query<{ owner_ref: string | null; outcome: string | null }>(
    "SELECT owner_ref, outcome FROM identity.public_contribution WHERE dig_run_id = $1", [dig])).rows[0] ?? null;
}

describe("0248: the person's Delete refuses a dig alone, but a refused one or a certain orphan with nothing dug from it", () => {
  it("a dig on a public page whose check let it through is refused: nothing changes, its text and its author's name stay on the page", async () => {
    const root = await debate("allowed: a public debate");
    const dig = await digOf("allowed: a dig on its page");
    const publicationRef = await contribute(dig, root, "ALLOWED");
    // What it changed on the page, under the publication's key (a stand-in envelope: only its presence is read here).
    const updateId = randomUUID();
    await asSuperuser(`INSERT INTO identity.public_debate_update (publication_ref, update_seq, update_id, kind, position_ref, dig_run_id, content_ciphertext)
      VALUES ($1, 1, $2, 'MAIN_ANSWER', NULL, $3, jsonb_build_object('v', '1', 'keyId', $4::text, 'nonce', 'n', 'ct', 'c', 'tag', 't'))`,
    [publicationRef, updateId, dig, `publication-snapshot:${publicationRef}:v1`]);
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...REFUSED, consumed: false });
    expect(await remains(dig)).toEqual(untouched("allowed: a dig on its page"));
    expect(await contributionOf(dig)).toEqual({ owner_ref: owner.ownerRef, outcome: "ALLOWED" });
    expect((await database.pool.query("SELECT 1 FROM identity.public_debate_update WHERE update_id = $1", [updateId])).rowCount).toBe(1);
  });

  it("a dig still being checked, or whose check could not run, is refused", async () => {
    for (const outcome of [null, "UNAVAILABLE"] as const) {
      const root = await debate(`checking ${String(outcome)}: a public debate`);
      const dig = await digOf(`checking ${String(outcome)}: a dig`);
      await contribute(dig, root, outcome);
      expect(await deleteWithFreshGrant(dig), String(outcome)).toEqual({ ...REFUSED, consumed: false });
      expect(await remains(dig)).toEqual(untouched(`checking ${String(outcome)}: a dig`));
    }
  });

  it("a dig of the person's own private debate is refused, joined, carried on or known by its mark alone", async () => {
    const root = await debate("own: a private debate");
    const joined = await digOf("own: a joined dig");
    await joinDig(root, joined);
    const carried = await digOf("own: a carry-on dig");
    await carryOn(root, carried);
    const markOnly = await digOf("own: a dig known by its mark alone");
    for (const dig of [joined, carried, markOnly]) {
      expect(await deleteWithFreshGrant(dig), dig).toEqual({ ...REFUSED, consumed: false });
      expect((await remains(dig)).tombstone, dig).toBe(false);
    }
    expect(await remains(root)).toEqual(untouched("own: a private debate"));
  });

  it("a refused dig with nothing dug from it is deleted alone: its contribution record goes, its debate stays", async () => {
    const root = await debate("refused: a public debate");
    const dig = await digOf("refused: a dig the check kept private");
    await joinDig(root, dig);
    await contribute(dig, root, "REFUSED");
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...CLEANED, consumed: true });
    expect(await remains(dig)).toEqual(ERASED);
    expect(await contributionOf(dig)).toBeNull();
    expect(await remains(root)).toEqual(untouched("refused: a public debate"));
  });

  it("a refused dig another person contributed under the person's name is refused (the contribution must be the person's)", async () => {
    const root = await debate("someone else's: a public debate");
    const dig = await digOf("someone else's: a refused dig");
    await contribute(dig, root, "REFUSED", other);
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...REFUSED, consumed: false });
  });

  it("a refused dig with a dig made from it is refused: joined, carried on, still being made, or a public contribution under it", async () => {
    const cases: Array<[string, (refused: string) => Promise<void>]> = [
      ["joined", async (refused) => joinDig(refused, await digOf("child: joined"))],
      ["carried on", async (refused) => carryOn(refused, await digOf("child: carried on"))],
      ["being made", async (refused) => {
        const unborn = randomUUID(), executionRef = randomUUID();
        await asSuperuser(`INSERT INTO identity.run_execution_binding (execution_ref, user_id, identity_session_id, run_id, created_at,
            carry_on_parent_run_id, carry_on_path_id) VALUES ($1, $2, $3, $4, now(), $5, 'b2')`,
        [executionRef, owner.userId, owner.sessionId, unborn, refused]);
        await asSuperuser(`INSERT INTO core.run_key_provision_intent (run_id, user_id, owner_ref, identity_session_id, execution_ref,
            requested_at, expires_at, carry_on_parent_run_id) VALUES ($1, $2, $3, $4, $5, now(), now() + interval '1 hour', $6)`,
        [unborn, owner.userId, owner.ownerRef, owner.sessionId, executionRef, refused]);
      }],
      ["a contribution under it", async (refused) => {
        const below = await digOf("child: a public contribution under it");
        await asSuperuser(`INSERT INTO identity.public_contribution (dig_run_id, owner_ref, publication_ref, root_run_id, parent_run_id)
          VALUES ($1, $2, $3, $4, $5)`, [below, owner.ownerRef, randomUUID(), refused, refused]);
      }]
    ];
    for (const [label, digFrom] of cases) {
      const root = await debate(`with a child ${label}: a public debate`);
      const refused = await digOf(`with a child ${label}: a refused dig`);
      await contribute(refused, root, "REFUSED");
      await digFrom(refused);
      expect(await deleteWithFreshGrant(refused), label).toEqual({ ...REFUSED, consumed: false });
      expect(await remains(refused), label).toEqual(untouched(`with a child ${label}: a refused dig`));
      expect(await contributionOf(refused), label).toEqual({ owner_ref: owner.ownerRef, outcome: "REFUSED" });
    }
  });

  it("a refused dig whose only child was erased before is deleted: an erased child is nothing dug from it any more", async () => {
    const root = await debate("erased child: a public debate");
    const refused = await digOf("erased child: a refused dig");
    await contribute(refused, root, "REFUSED");
    const child = await digOf("erased child: its child");
    await carryOn(refused, child);
    await asSuperuser("INSERT INTO serve.private_run_erasure_tombstone (run_id, completed_at, destroyed_key_count, already_absent_key_count) VALUES ($1, now(), 1, 0)",
      [child]);
    expect(await deleteWithFreshGrant(refused)).toEqual({ ...CLEANED, consumed: true });
    expect(await remains(refused)).toEqual(ERASED);
  });

  it("a link a page wrote makes no plain debate a dig, and taking a dig's links away makes no dig a plain debate", async () => {
    const parent = await debate("forged: a debate");
    const plain = await debate("forged: a plain debate linked under it by the page");
    await pageLink(parent, plain);
    expect(await deleteWithFreshGrant(plain)).toEqual({ ...CLEANED, consumed: true });
    expect(await remains(plain)).toEqual(ERASED);
    expect(await remains(parent)).toEqual(untouched("forged: a debate"));
    // A dig whose link and place are gone (as a parent's earlier erasure or a forget leaves it) is still a dig by its mark.
    const dig = await digOf("forged: a dig without links");
    await joinDig(parent, dig);
    await asSuperuser("DELETE FROM identity.dig_link WHERE child_run_id = $1", [dig]);
    await asSuperuser("DELETE FROM identity.investigation_member WHERE run_id = $1", [dig]);
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...REFUSED, consumed: false });
  });

  it("a page's link on a refused dig hides no dig made from it, and makes no allowed dig look refused", async () => {
    const root = await debate("link games: a public debate");
    const refused = await digOf("link games: a refused dig");
    await contribute(refused, root, "REFUSED");
    // Its carry-on child, which the page then links under another debate: the binding still names the refused dig.
    const child = await digOf("link games: a dig carried on from the refused dig");
    await carryOn(refused, child);
    const elsewhere = await debate("link games: another debate");
    await pageLink(elsewhere, child);
    expect(await deleteWithFreshGrant(refused)).toEqual({ ...REFUSED, consumed: false });
    // An allowed dig the page links under the refused dig, and the refused dig the page links under it: still allowed, still refused.
    const allowed = await digOf("link games: an allowed dig");
    await contribute(allowed, root, "ALLOWED");
    await pageLink(refused, allowed);
    expect(await deleteWithFreshGrant(allowed)).toEqual({ ...REFUSED, consumed: false });
    const lone = await digOf("link games: a lone refused dig");
    await contribute(lone, root, "REFUSED");
    await pageLink(allowed, lone);
    expect(await deleteWithFreshGrant(allowed)).toEqual({ ...REFUSED, consumed: false });
    // A plain debate the page links under the lone refused dig is no dig made from it.
    const plain = await debate("link games: a plain debate linked under the lone refused dig");
    await pageLink(lone, plain);
    expect(await deleteWithFreshGrant(lone)).toEqual({ ...CLEANED, consumed: true });
    expect(await contributionOf(allowed)).toEqual({ owner_ref: owner.ownerRef, outcome: "ALLOWED" });
    expect(await remains(plain)).toEqual(untouched("link games: a plain debate linked under the lone refused dig"));
  });

  it("an orphan is deleted only when its carry-on parent is certainly gone; a dig known by its mark alone stays", async () => {
    // Its parent's run row is not there.
    const gone = await digOf("orphan: a carry-on dig whose debate is not there");
    await carryOn(randomUUID(), gone);
    expect(await deleteWithFreshGrant(gone)).toEqual({ ...CLEANED, consumed: true });
    expect(await remains(gone)).toEqual(ERASED);
    // Its parent was erased (its tombstone), the dig left behind by an earlier deletion.
    const parent = await debate("orphan: an erased debate");
    const left = await digOf("orphan: a carry-on dig left behind");
    await carryOn(parent, left);
    await asSuperuser("INSERT INTO serve.private_run_erasure_tombstone (run_id, completed_at, destroyed_key_count, already_absent_key_count) VALUES ($1, now(), 1, 0)",
      [parent]);
    expect(await deleteWithFreshGrant(left)).toEqual({ ...CLEANED, consumed: true });
    // Its parent still there: refused (a dig of a live debate).
    const live = await debate("orphan: a live debate");
    const notOrphan = await digOf("orphan: a carry-on dig of a live debate");
    await carryOn(live, notOrphan);
    expect(await deleteWithFreshGrant(notOrphan)).toEqual({ ...REFUSED, consumed: false });
    // An orphan with a dig made from it: refused.
    const busy = await digOf("orphan: an orphan with a child");
    await carryOn(randomUUID(), busy);
    await joinDig(busy, await digOf("orphan: the orphan's child"));
    expect(await deleteWithFreshGrant(busy)).toEqual({ ...REFUSED, consumed: false });
    // Known by its mark alone, its debate unknown: refused.
    const markOnly = await digOf("orphan: a dig known by its mark alone");
    expect(await deleteWithFreshGrant(markOnly)).toEqual({ ...REFUSED, consumed: false });
  });

  it("a plain private debate with digs is deleted with all of them, as before", async () => {
    const root = await debate("plain: a private debate with digs");
    const dig = await digOf("plain: its dig");
    await joinDig(root, dig);
    const carried = await digOf("plain: its carry-on dig");
    await carryOn(root, carried);
    const grandchild = await digOf("plain: a dig of its dig");
    await joinDig(dig, grandchild);
    expect(await deleteWithFreshGrant(root)).toEqual({ ...CLEANED, consumed: true });
    for (const run of [root, dig, carried, grandchild]) expect(await remains(run), run).toEqual(ERASED);
  });

  it("a deletion of a dig marked before the rule still finishes: by the same confirmation through the route, and by the background pass", async () => {
    const root = await debate("before the rule: a private debate");
    const viaRoute = await digOf("before the rule: a dig finished by the route");
    await joinDig(root, viaRoute);
    const viaPass = await digOf("before the rule: a dig finished by the background pass");
    await joinDig(root, viaPass);
    // As the release before marks one: 0247's prepare, which has no rule for a dig, then a crash before anything is finished.
    const marked = async (dig: string, grant: string) => (await erasurePool.query<{ outcome: string }>(
      "SELECT outcome FROM erasure_digs.prepare_private_run_erasure_with_digs($1,$2,$3,$4,$5)",
      [dig, owner.userId, owner.ownerRef, owner.sessionId, hashToken("step-up-grant", grant)])).rows[0]!.outcome;
    const grant = await deletionGrant(owner, viaRoute);
    expect(await marked(viaRoute, grant)).toBe("PREPARED");
    expect(await marked(viaPass, await deletionGrant(owner, viaPass))).toBe("PREPARED");
    expect(await deleteDebate(owner, viaRoute, grant)).toEqual(CLEANED);
    expect(await remains(viaRoute)).toEqual(ERASED);
    const outcomes = await coordinator().reconcile(SOURCE);
    expect(outcomes.map((entry) => entry.outcome)).toContain("CLEANED");
    expect(await remains(viaPass)).toEqual(ERASED);
    expect(await remains(root)).toEqual(untouched("before the rule: a private debate"));
  });

  it("a refused dig being read answers PENDING with nothing spent, and goes once it is free", async () => {
    const root = await debate("busy: a public debate");
    const dig = await digOf("busy: a refused dig");
    await contribute(dig, root, "REFUSED");
    const grant = await deletionGrant(owner, dig);
    const lease = `debateai:run-content-lease:v1:${dig}`;
    const holder = await database.pool.connect();
    let held = false;
    try {
      await holder.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [lease]);
      held = true;
      expect(await deleteDebate(owner, dig, grant)).toEqual({ status: 202, body: JSON.stringify({ status: "PENDING" }) });
      expect(await grantConsumed(grant)).toBe(false);
    } finally {
      if (held) await holder.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [lease]);
      holder.release();
    }
    expect(await deleteDebate(owner, dig, grant)).toEqual(CLEANED);
  });

  it("a read of the rule that fails refuses with its own answer, named by its code, with nothing deleted or spent", async () => {
    const root = await debate("unread: a public debate");
    const dig = await digOf("unread: a refused dig");
    await contribute(dig, root, "REFUSED");
    // The mark's table is out of reach for a moment (renamed by the harness's superuser): a stand-in for any read that fails.
    const plain = await debate("unread: a plain debate");
    const grant = await deletionGrant(owner, dig);
    const lines: string[] = [];
    await database.pool.query("ALTER TABLE identity.dig_run RENAME TO dig_run_out_of_reach");
    try {
      const outcome = await new PrivateRunErasureCoordinator(privateRepository(), keys, undefined, (line) => lines.push(line)).execute({
        runId: dig, userId: owner.userId, ownerRef: owner.ownerRef, sessionId: owner.sessionId,
        grantTokenHash: hashToken("step-up-grant", grant), source: SOURCE });
      expect(outcome).toBe("DIG_RULE_UNREAD");
      expect(await deleteDebate(owner, dig, grant)).toEqual(NOT_CHECKED);
      // A plain debate's failed read is said the same way: the rule could not be checked, never "cannot be deleted here".
      expect(await deleteWithFreshGrant(plain)).toEqual({ ...NOT_CHECKED, consumed: false });
    } finally {
      await database.pool.query("ALTER TABLE identity.dig_run_out_of_reach RENAME TO dig_run");
    }
    // 42P01: the relation is not there (the line of the coordinator called here; the route's own logs alike).
    expect(lines).toEqual(["[PRIVATE_ERASURE_DIG_RULE_UNREAD] 42P01"]);
    expect(await grantConsumed(grant)).toBe(false);
    expect(await remains(dig)).toEqual(untouched("unread: a refused dig"));
    // Readable again, the same confirmation deletes it.
    expect(await deleteDebate(owner, dig, grant)).toEqual(CLEANED);
  });

  it("a deletion already started under another confirmation goes on as before; a chain with a run still unmarked is judged", async () => {
    const root = await debate("started: a private debate");
    const dig = await digOf("started: a dig of it");
    await joinDig(root, dig);
    // Marked under an earlier confirmation (0247's prepare, as the release before ran it), not finished yet.
    expect(await markedBefore0248(dig, await deletionGrant(owner, dig))).toBe("PREPARED");
    // A fresh confirmation answers as before this step: deleted (0123's prepare finds nothing left to mark and uses the confirmation).
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...CLEANED, consumed: true });
    await coordinator().reconcile(SOURCE);
    expect(await remains(dig)).toEqual(ERASED);
    // Nobody can start one this way: a dig whose original is erased but whose copy is not marked is judged, and its copy stays.
    const other = await digOf("started: another dig of it");
    await joinDig(root, other);
    const copy = await readmit(other, "started: another dig of it");
    await asSuperuser("INSERT INTO serve.private_run_erasure_tombstone (run_id, completed_at, destroyed_key_count, already_absent_key_count) VALUES ($1, now(), 1, 0)",
      [other]);
    expect(await deleteWithFreshGrant(copy)).toEqual({ ...REFUSED, consumed: false });
    expect(await remains(copy)).toMatchObject({ key: true, tombstone: false, intent: false, secret: true });
    expect(await remains(root)).toEqual(untouched("started: a private debate"));
  });

  it("a marked original does not make its unmarked copy 'started': Delete naming the original of an allowed dig is judged and refused", async () => {
    const root = await debate("half started: a public debate");
    const allowed = await digOf("half started: an allowed dig");
    await contribute(allowed, root, "ALLOWED");
    const copy = await readmit(allowed, "half started: an allowed dig");
    // The original marked for deletion, as the end-of-debate check or an older Delete leaves it; its re-admitted copy unmarked.
    await asSuperuser(`INSERT INTO serve.private_run_key_cleanup_intent (request_ref, user_id, run_id, requested_at, cleanup_publication_refs)
      VALUES ($1, $2, $3, now(), ARRAY[]::uuid[])`, [randomUUID(), owner.userId, allowed]);
    // The route resolves a run to its newest copy, so the entry point is also asked with the original itself named.
    const grant = await deletionGrant(owner, allowed);
    expect(await privateRepository().prepare({ runId: allowed, userId: owner.userId, ownerRef: owner.ownerRef, sessionId: owner.sessionId,
      grantTokenHash: hashToken("step-up-grant", grant) })).toEqual({ outcome: "DIG_NOT_DELETABLE", erasureId: null });
    expect(await grantConsumed(grant)).toBe(false);
    expect(await deleteWithFreshGrant(allowed)).toEqual({ ...REFUSED, consumed: false });
    expect(await remains(copy)).toMatchObject({ key: true, tombstone: false, intent: false, secret: true });
    expect(await contributionOf(allowed)).toEqual({ owner_ref: owner.ownerRef, outcome: "ALLOWED" });
  });

  it("a dig that is not deletable is refused at once, even while the runner holds its content", async () => {
    const root = await debate("held: a public debate");
    const dig = await digOf("held: an allowed dig");
    await contribute(dig, root, "ALLOWED");
    const lease = `debateai:run-content-lease:v1:${dig}`;
    await whileHeld((client) => client.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [lease]).then(() => undefined),
      (client) => client.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [lease]).then(() => undefined),
      async () => { expect(await deleteWithFreshGrant(dig)).toEqual({ ...REFUSED, consumed: false }); });
  });

  it("each lock the rule reads under, held by other work, makes a deletable dig busy with nothing spent; once free it goes", async () => {
    const cases: Array<[string, (dig: string) => readonly [(client: PoolClient) => Promise<void>, (client: PoolClient) => Promise<void>]]> = [
      ["the person's security subject", () => {
        const key = `identity:security-subject:${owner.userId}`;
        return [async (client) => { await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [key]); },
          async (client) => { await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [key]); }];
      }],
      ["the run's row", (dig) => [async (client) => { await client.query("BEGIN"); await client.query("SELECT 1 FROM core.run WHERE run_id = $1 FOR UPDATE", [dig]); },
        async (client) => { await client.query("ROLLBACK"); }]],
      ["a join writer's page-memory lock", (dig) => {
        const key = `identity:page-memory:${dig}`;
        return [async (client) => { await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [key]); },
          async (client) => { await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [key]); }];
      }],
      ["a picks or rewrite writer's dig-model lock", (dig) => {
        const key = `identity:dig-model:${dig}`;
        return [async (client) => { await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [key]); },
          async (client) => { await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [key]); }];
      }]
    ];
    for (const [label, locks] of cases) {
      const root = await debate(`busy ${label}: a public debate`);
      const dig = await digOf(`busy ${label}: a refused dig`);
      await contribute(dig, root, "REFUSED");
      const grant = await deletionGrant(owner, dig);
      const [take, release] = locks(dig);
      await whileHeld(take, release, async () => {
        expect(await deleteDebate(owner, dig, grant), label).toEqual(PENDING);
        expect(await grantConsumed(grant), label).toBe(false);
        expect((await remains(dig)).intent, label).toBe(false);
      });
      expect(await deleteDebate(owner, dig, grant), label).toEqual(CLEANED);
    }
  });

  it("a carry-on dig whose debate's deletion has started but is not finished is refused: its debate is not gone yet", async () => {
    const parent = await debate("parent being deleted: a private debate");
    const dig = await digOf("parent being deleted: its carry-on dig");
    await carryOn(parent, dig);
    await asSuperuser(`INSERT INTO serve.private_run_key_cleanup_intent (request_ref, user_id, run_id, requested_at, cleanup_publication_refs)
      VALUES ($1, $2, $3, now(), ARRAY[]::uuid[])`, [randomUUID(), owner.userId, parent]);
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...REFUSED, consumed: false });
  });

  it("the rule reads the whole re-admission chain: a copy named while the contribution sits on the original; a parent whose copy lives", async () => {
    const root = await debate("chain: a public debate");
    const refused = await digOf("chain: a refused dig");
    await contribute(refused, root, "REFUSED");
    const copy = await readmit(refused, "chain: a refused dig");
    expect(await deleteWithFreshGrant(copy)).toEqual({ ...CLEANED, consumed: true });
    expect(await remains(copy)).toEqual(ERASED);
    expect(await remains(refused)).toEqual(ERASED);
    expect(await contributionOf(refused)).toBeNull();
    // A carry-on dig of a debate whose original is erased but whose re-admitted copy lives: its debate is not gone.
    const parent = await debate("chain: a debate taken up again");
    const dig = await digOf("chain: a carry-on dig of the original");
    await carryOn(parent, dig);
    await readmit(parent, "chain: a debate taken up again");
    await asSuperuser("INSERT INTO serve.private_run_erasure_tombstone (run_id, completed_at, destroyed_key_count, already_absent_key_count) VALUES ($1, now(), 1, 0)",
      [parent]);
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...REFUSED, consumed: false });
  });

  it("today: a plain debate the page linked under another as a 'child' is deleted without its digs, and those digs cannot then be deleted alone", async () => {
    // Pinned as it is now (0247 asks identity.run_is_dig, which counts the page's link); a later step changes 0247's prepare.
    const elsewhere = await debate("linked plain: another debate");
    const plain = await debate("linked plain: a plain debate with digs");
    await pageLink(elsewhere, plain);
    const dig = await digOf("linked plain: its dig");
    await joinDig(plain, dig);
    expect(await deleteWithFreshGrant(plain)).toEqual({ ...CLEANED, consumed: true });
    expect(await remains(plain)).toEqual(ERASED);
    expect(await remains(dig)).toEqual(untouched("linked plain: its dig"));
    expect(await deleteWithFreshGrant(dig)).toEqual({ ...REFUSED, consumed: false });
    expect(await remains(elsewhere)).toEqual(untouched("linked plain: another debate"));
    // Also pinned as it is now: a plain debate the page linked as a 'child' and that an upload then re-admits gets the server's mark on
    // its copy (0171's patch of core.create_encrypted_run asks identity.run_is_dig of the old run), so the copy counts as a dig here.
    const linked = await debate("linked plain: a plain debate taken up again");
    await pageLink(elsewhere, linked);
    const copy = await readmit(linked, "linked plain: a plain debate taken up again");
    expect((await database.pool.query("SELECT 1 FROM identity.dig_run WHERE run_id = $1", [copy])).rowCount).toBe(1);
    expect(await deleteWithFreshGrant(copy)).toEqual({ ...REFUSED, consumed: false });
  });

  it("another person's confirmation, or none that is live, answers 404 before the rule is read", async () => {
    const root = await debate("foreign: a public debate");
    const dig = await digOf("foreign: a refused dig");
    await contribute(dig, root, "REFUSED");
    const foreign = await deletionGrant(other, dig);
    expect((await deleteDebate(other, dig, foreign)).status).toBe(404);
    expect(await grantConsumed(foreign)).toBe(false);
    expect(await remains(dig)).toEqual(untouched("foreign: a refused dig"));
  });
});

describe("0248: who may call it, and the release before", () => {
  it("the erasure login attests the new entry point by catalog OID, and only it may run it", async () => {
    const suffix = randomBytes(5).toString("hex");
    const runtime = `dig_rule_runtime_${suffix}`, erasure = `dig_rule_erasure_${suffix}`;
    const password = "dig-rule-test-only";
    await database.pool.query(`CREATE ROLE ${runtime} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      CREATE ROLE ${erasure} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      GRANT debateai_runtime TO ${runtime}; GRANT debateai_erasure_runtime TO ${erasure}`);
    const urlFor = (user: string) => { const url = new URL(database.connectionString); url.username = user; url.password = password; return url.toString(); };
    const runtimePool = new PgPool({ connectionString: urlFor(runtime), max: 1 });
    const loginPool = new PgPool({ connectionString: urlFor(erasure), max: 1 });
    try {
      await expect(assertAccountErasureDatabaseRole(runtimePool, loginPool)).resolves.toBeUndefined();
      // A hand grant of the entry point to the runtime login stops the API's erasure check.
      await database.pool.query(`GRANT USAGE ON SCHEMA erasure_dig_rule TO debateai_runtime;
        GRANT EXECUTE ON FUNCTION erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text) TO debateai_runtime`);
      try {
        await expect(assertAccountErasureDatabaseRole(runtimePool, loginPool)).rejects.toThrow("ERASURE_DATABASE_ROLE_MUST_BE_ISOLATED");
      } finally {
        await database.pool.query(`REVOKE EXECUTE ON FUNCTION erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text) FROM debateai_runtime;
          REVOKE USAGE ON SCHEMA erasure_dig_rule FROM debateai_runtime`);
      }
      await expect(assertAccountErasureDatabaseRole(runtimePool, loginPool)).resolves.toBeUndefined();
    } finally {
      await runtimePool.end();
      await loginPool.end();
      await database.pool.query(`DROP ROLE ${runtime}; DROP ROLE ${erasure}`);
    }
    const everyone = ["public", "debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime",
      "debateai_publication_cleanup", "debateai_content_provision", "debateai_replay", "debateai_data_export_worker"];
    const rights = async (signature: string) => (await database.pool.query<{ role: string }>(`SELECT role FROM unnest($1::text[]) AS role
      WHERE has_function_privilege(role,$2::regprocedure,'EXECUTE')`, [everyone, signature])).rows;
    expect(await rights("erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)")).toEqual([{ role: "debateai_erasure_runtime" }]);
    // The rule itself is no login's: only the entry point calls it, as its owner.
    expect(await rights("erasure_dig_rule.private_erasure_dig_verdict(uuid[],uuid)")).toEqual([]);
  });

  it("the release before counts nothing new: the erasure login's functions in the schemas it counts are what they were before the step", async () => {
    // The release before counts every function the erasure login may run in these five schemas and refuses to start on any other
    // number (packages/db/src/account-erasure.ts, exact_function_count). The step adds its one function in a sixth schema only.
    const counted = async (schemas: readonly string[]) => (await database.pool.query<{ signature: string }>(
      `SELECT p.oid::regprocedure::text AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = ANY($1::text[]) AND has_function_privilege('debateai_erasure_runtime', p.oid, 'EXECUTE') ORDER BY 1`,
      [schemas])).rows.map(({ signature }) => signature);
    const before = ["identity", "core", "serve", "erasure_reconcile", "erasure_digs"];
    const withRule = await counted([...before, "erasure_dig_rule"]);
    expect(await counted(["erasure_dig_rule"])).toEqual(["erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)"]);
    expect((await counted(before)).length).toBe(withRule.length - 1);
    expect(await counted(before)).not.toContain("erasure_dig_rule.prepare_private_run_erasure_checked(uuid,uuid,uuid,uuid,text)");
    // The release before's runtime-login check (no USAGE on its two erasure schemas) still holds; the new schema is the erasure login's only.
    expect((await database.pool.query<{ usage: boolean }>(
      "SELECT has_schema_privilege('debateai_runtime','erasure_dig_rule','USAGE') AS usage")).rows[0]!.usage).toBe(false);
  });

  it("the step applies a second time and changes nothing", async () => {
    const digestOf = async () => (await database.pool.query<{ digest: string }>(
      `SELECT string_agg(p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || coalesce(p.proacl::text, '')
         || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.oid::regprocedure::text) AS digest
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'erasure_dig_rule'`)).rows[0]!.digest;
    const before = await digestOf();
    const sql = await readFile(new URL("../../migrations/0248_dig_deleted_alone_rule.sql", import.meta.url), "utf8");
    expect(before).toContain("erasure_dig_rule.prepare_private_run_erasure_checked");
    await inTransaction((client) => client.query(sql));
    expect(await digestOf()).toBe(before);
  });
});
