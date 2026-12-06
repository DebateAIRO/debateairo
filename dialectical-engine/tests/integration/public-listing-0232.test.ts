// tests/integration/public-listing-0232.test.ts
// 0232 on real PostgreSQL: the list of public debates kept in serve.public_listing by two triggers, and its read. The statement the
// list used before the step stays here as the reference: after every publish, unpublish, HIDE, REPUBLISH, takedown and account
// erasure (each through the database's own functions) the table, its count and the read must say exactly what that statement says.
// Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import {
  ContentCipher, MemoryPublicationKeyStore, MemoryRunContentKeyStore, PublicationCipher, generateDek, hashToken, loadKek,
  type AuditContextHasher, type CryptoEnvelope, type ReadableUserDekStore
} from "../../packages/crypto/src/index.js";
import {
  AccountErasureCoordinator, PostgresAccountErasureRepository, PostgresPublicationRepository, PostgresSupportShredRepository, RunRepository, configureContentEncryption,
  createPool, migrate
} from "@debateai/db";
import { withMailLocale } from "../../packages/db/src/mail-locale.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const source = Object.freeze({ ip: "192.0.2.32", userAgent: "Listing Browser", requestId: "request:listing" });
const noAudit = Object.freeze({ hashSourceIp: async () => "11".repeat(32), hashUserAgent: async () => "22".repeat(32) }) as unknown as AuditContextHasher;

type Identity = Readonly<{ userId: string; ownerRef: string; pseudonym: string; sessionId: string }>;

let database: TestDatabase;
let repository: PostgresPublicationRepository;
let publicationCipher: PublicationCipher;
let runKeys: MemoryRunContentKeyStore;
let erasurePool: Pool;
let erasureRepository: PostgresAccountErasureRepository;
const userDeks = new Map<string, Buffer>();
const userIdsByOwnerRef = new Map<string, string>();
const users: ReadableUserDekStore = Object.freeze({
  async store(userId: string, dek: Uint8Array): Promise<void> { userDeks.set(userId, Buffer.from(dek)); },
  async load(userId: string): Promise<Buffer> {
    const dek = userDeks.get(userId);
    if (dek === undefined) throw new Error("USER_DEK_UNRESOLVED");
    return Buffer.from(dek);
  },
  async exists(userId: string): Promise<boolean> { return userDeks.has(userId); },
  async destroy(userId: string): Promise<"DESTROYED" | "ALREADY_ABSENT"> { return userDeks.delete(userId) ? "DESTROYED" : "ALREADY_ABSENT"; }
});
const publications = () => new PostgresPublicationApplication(repository, publicationCipher, undefined, repository);

/** The statement the list used before 0232, word for word: the reference every check compares with. */
const OLD_LIST = `
  WITH latest AS (
    SELECT DISTINCT ON (event.run_id)
      event.run_id,event.publication_ref,event.state,event.at_seq
    FROM core.run_visibility_event AS event
    ORDER BY event.run_id,event.at_seq DESC
  ), published AS (
    SELECT publication_ref,at_seq FROM latest WHERE state='PUBLISHED' AND NOT identity.public_review_held(publication_ref)
  ), page AS (
    SELECT publication_ref,at_seq FROM published
    ORDER BY at_seq DESC,publication_ref
    LIMIT $1 OFFSET $2
  )
  SELECT page.publication_ref,(SELECT count(*) FROM published)::text AS total
  FROM (SELECT 1) AS one
  LEFT JOIN page ON true
  ORDER BY page.at_seq DESC NULLS LAST,page.publication_ref
`;
const PAGES: readonly (readonly [number, number])[] = [[100, 0], [1, 0], [2, 0], [2, 1], [3, 2], [1, 5], [50, 100], [0, 0]];

async function oldPage(limit: number, offset: number): Promise<Readonly<{ refs: string[]; total: number }>> {
  const rows = (await database.pool.query<{ publication_ref: string | null; total: string }>(OLD_LIST, [limit, offset])).rows;
  return { refs: rows.flatMap((row) => row.publication_ref === null ? [] : [row.publication_ref]), total: Number(rows[0]!.total) };
}
async function newPage(limit: number, offset: number): Promise<Readonly<{ refs: string[]; total: number }>> {
  const rows = (await database.pool.query<{ publication_ref: string | null; total: string }>(
    "SELECT listing.publication_ref,listing.total::text AS total FROM serve.read_public_listing($1,$2) WITH ORDINALITY AS listing(publication_ref,total,place) ORDER BY listing.place",
    [limit, offset])).rows;
  return { refs: rows.flatMap((row) => row.publication_ref === null ? [] : [row.publication_ref]), total: Number(rows[0]!.total) };
}

/** Every debate whose newest visibility event is PUBLISHED, held or not, as the old statement's first part chose them. */
async function expectedRows() {
  return (await database.pool.query(`
    SELECT latest.publication_ref::text,latest.run_id::text,latest.at_seq::text AS listed_seq
    FROM (SELECT DISTINCT ON (event.run_id) event.run_id,event.publication_ref,event.state,event.at_seq
      FROM core.run_visibility_event AS event ORDER BY event.run_id,event.at_seq DESC) AS latest
    WHERE latest.state='PUBLISHED' ORDER BY latest.publication_ref`)).rows;
}
async function tableRows() {
  return (await database.pool.query(`SELECT publication_ref::text,run_id::text,listed_seq::text FROM serve.public_listing ORDER BY publication_ref`)).rows;
}
/** The table's number of rows as the read sees it: the stored number and the changes not folded in yet. */
async function storedCount(): Promise<number> {
  return Number((await database.pool.query<{ total: string }>(`
    SELECT (COALESCE((SELECT listed FROM serve.public_listing_count),0)+COALESCE((SELECT sum(delta) FROM serve.public_listing_change),0))::text AS total`)).rows[0]!.total);
}

/** The table, its count, the read for every page and the repository's list all say what the old statement says. */
async function expectInLine(label: string): Promise<void> {
  expect(await tableRows(), label).toEqual(await expectedRows());
  const rows = (await tableRows()).length;
  expect(await storedCount(), label).toBe(rows);
  for (const [limit, offset] of PAGES) expect(await newPage(limit, offset), `${label} ${limit}/${offset}`).toEqual(await oldPage(limit, offset));
  // A read folds the changes into the count, and the count still agrees afterwards.
  expect((await database.pool.query<{ n: string }>("SELECT count(*)::text AS n FROM serve.public_listing_change")).rows[0]!.n, label).toBe("0");
  expect(await storedCount(), label).toBe(rows);
  expect((await database.pool.query<{ listed: string }>("SELECT listed::text FROM serve.public_listing_count")).rows, label).toEqual([{ listed: String(rows) }]);
  const listed = await repository.listPublicRefs(100, 0);
  expect({ refs: [...listed.refs], total: listed.total }, label).toEqual(await oldPage(100, 0));
}

async function createIdentity(label: string): Promise<Identity> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  const pseudonym = `listing-${label}-${randomUUID().slice(0, 8)}`;
  await database.pool.query(`
    INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), pseudonym, randomUUID(), ownerRef]);
  await users.store(userId, generateDek());
  userIdsByOwnerRef.set(ownerRef, userId);
  await database.pool.query(`
    INSERT INTO identity.mfa_factor (mfa_factor_id,user_id,factor_type,secret_ciphertext,credential_id,public_key,state,created_at,verified_at,last_accepted_step)
    VALUES ($1,$2,'totp','{}'::jsonb,NULL,NULL,'active',now(),now(),10)`, [randomUUID(), userId]);
  const sessionId = randomUUID();
  await database.pool.query(`
    INSERT INTO identity.session (session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at,revoked_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now(),NULL)`,
  [sessionId, userId, hashToken("session", randomBytes(32).toString("base64url")), `sha256:${randomBytes(32).toString("hex")}`]);
  return Object.freeze({ userId, ownerRef, pseudonym, sessionId });
}

async function createRun(identity: Identity, label: string): Promise<string> {
  return new RunRepository(database.pool).startRun({
    questionLine: `Listing question ${label}`,
    principal: { kind: "server", userId: identity.userId, ownerRef: identity.ownerRef },
    sessionId: identity.sessionId, callerScope: "ASKER", asOf: new Date("2026-08-24T00:00:00.000Z"),
    askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: `listing:${label}`,
    compositionBudgetTier: "low", depthParams: { depth: 1 }, discoveredPanel: fixtureDiscoveredPanel(1), strangerSampleRate: 1,
    envelopeBasis: { source: "listing-integration" }, registerVersion: 1, batteryVersion: "listing-integration", batteryRows: []
  });
}

async function grant(identity: Identity, runId: string, action: "PUBLISH" | "UNPUBLISH"): Promise<string> {
  const token = `listing-${randomUUID()}`;
  await database.pool.query(`
    INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,$5,$6,now()-interval '1 second',now()+interval '1 minute',NULL)`,
  [randomUUID(), hashToken("step-up-grant", token), identity.sessionId, identity.userId, action, runId]);
  return hashToken("step-up-grant", token);
}

async function encryptedSnapshot(publicationRef: string, runId: string, marker: string): Promise<CryptoEnvelope> {
  const candidate = (await database.pool.query<{ user_id: string; owner_ref: string; session_id: string; token_hash: string }>(`
    SELECT step_grant.user_id,identity_user.owner_ref,step_grant.session_id,step_grant.token_hash
    FROM identity.step_up_grant AS step_grant JOIN identity."user" AS identity_user ON identity_user.user_id=step_grant.user_id
    WHERE step_grant.action='PUBLISH' AND step_grant.target_run_id=$1 AND step_grant.consumed_at IS NULL
    ORDER BY step_grant.issued_at DESC LIMIT 1`, [runId])).rows[0]!;
  await database.pool.query("SELECT serve.prepare_publication_key_provision($1,$2,$3,$4,$5,$6)",
    [publicationRef, runId, candidate.user_id, candidate.owner_ref, candidate.session_id, candidate.token_hash]);
  const prepared = await publicationCipher.create(publicationRef, runId);
  try {
    return prepared.encrypt({
      public_ref: publicationRef, author_pseudonym: `public-${marker}`, question: `public question ${marker}`,
      published_at: "2026-08-24T00:00:00.000Z",
      answer: {
        terminal: "SERVED", verdict: "SUPPORTED", verdict_available: true, confidence_band: "moderate",
        summary_segments: [{ text: `public answer ${marker}` }], badges: [], residual_objections: [], reversal_point: "new evidence",
        as_of: "2026-08-24T00:00:00.000Z"
      }
    });
  } finally {
    prepared.close();
  }
}

/** The owner's Publish, through 0085's transition: a new publication of the debate. */
async function publish(identity: Identity, runId: string, marker: string): Promise<string> {
  const publicationRef = randomUUID();
  const grantTokenHash = await grant(identity, runId, "PUBLISH");
  expect(await repository.publish({
    runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId, grantTokenHash,
    // The snapshot's own published_at: the page is served only when the two agree.
    occurredAt: new Date("2026-08-24T00:00:00.000Z"), source, publicationRef, expectedPseudonym: identity.pseudonym,
    contentCiphertext: await encryptedSnapshot(publicationRef, runId, marker)
  })).toBe(true);
  return publicationRef;
}
/** The owner's Unpublish, through 0085's transition: a PRIVATE event. */
async function unpublish(identity: Identity, runId: string): Promise<void> {
  const grantTokenHash = await grant(identity, runId, "UNPUBLISH");
  expect(await repository.unpublish({ runId, userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId, grantTokenHash, occurredAt: new Date(), source }))
    .not.toBeNull();
}
/** A moderation step through 0150's writer (HIDE or REPUBLISH), at the publication's next revision. */
async function review(publicationRef: string, step: "HIDE" | "REPUBLISH"): Promise<void> {
  const revision = Number((await database.pool.query<{ revision: string }>(
    "SELECT COALESCE(max(revision),0)::text AS revision FROM identity.public_review_event WHERE publication_ref=$1", [publicationRef])).rows[0]!.revision);
  await database.pool.query("SELECT identity.public_review_apply($1,$2,$3,NULL,NULL,NULL,NULL,NULL,$4,$5,$6)",
    [randomUUID(), step, publicationRef, revision, randomUUID(), randomBytes(32).toString("hex")]);
}
/** The end-of-debate check deleted the debate: 0190's takedown writes its PRIVATE event. */
async function takeDown(runId: string): Promise<void> {
  const client = await database.pool.connect();
  try {
    // The removal request's check result is not what is tested here, so its row is written without its foreign key.
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query("INSERT INTO serve.synthesis_check_removal_request (request_id,result_id,run_id) VALUES ($1,$2,$3)", [randomUUID(), randomUUID(), runId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  const outcomes = (await database.pool.query<{ outcome: string; run_id: string }>("SELECT outcome,run_id::text FROM core.take_down_check_deleted_debates(100)")).rows;
  expect(outcomes).toEqual([{ outcome: "TAKEN_DOWN", run_id: runId }]);
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  runKeys = new MemoryRunContentKeyStore(users, async (ownerRef) => {
    const userId = userIdsByOwnerRef.get(ownerRef);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  repository = new PostgresPublicationRepository(database.pool, noAudit);
  publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0x32))));
  // The erasure login, as the API's erasure pool: a login holding debateai_erasure_runtime alone.
  const role = `listing_erasure_${randomUUID().replaceAll("-", "")}`;
  const password = `listing-${randomUUID()}`;
  await database.pool.query(`CREATE ROLE ${role} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
    GRANT debateai_erasure_runtime TO ${role}`);
  const url = new URL(database.connectionString);
  url.username = role;
  url.password = password;
  erasurePool = createPool(url.toString());
  erasureRepository = new PostgresAccountErasureRepository(erasurePool, noAudit);
}, 300_000);

afterAll(async () => {
  await erasurePool?.end();
  await database?.stop();
});

describe("0232: the list of public debates kept in a table of its own", () => {
  it("follows publish, unpublish, publishing again, HIDE, REPUBLISH and several debates interleaved, as the old statement chooses", async () => {
    await expectInLine("empty");
    const first = await createIdentity("first");
    const second = await createIdentity("second");
    const a = await createRun(first, "a");
    const b = await createRun(first, "b");
    const c = await createRun(second, "c");
    const refA = await publish(first, a, "a");
    await expectInLine("publish a");
    await unpublish(first, a);
    await expectInLine("unpublish a");
    const refA2 = await publish(first, a, "a-again");
    expect(refA2).not.toBe(refA);
    await expectInLine("publish a again");
    const refB = await publish(first, b, "b");
    const refC = await publish(second, c, "c");
    await expectInLine("publish b and c");
    await review(refB, "HIDE");
    await expectInLine("hide b");
    await review(refC, "HIDE");
    await expectInLine("hide c");
    await unpublish(first, a);
    await expectInLine("unpublish a again");
    await review(refB, "REPUBLISH");
    await expectInLine("republish b");
    // A held debate unpublished and published again is a new publication, shown again.
    await unpublish(second, c);
    await expectInLine("unpublish held c");
    const refC2 = await publish(second, c, "c-again");
    await expectInLine("publish c again");
    expect((await oldPage(100, 0)).refs).toContain(refC2);
    // REPUBLISH of the publication no longer listed changes nothing.
    await review(refC, "REPUBLISH");
    await expectInLine("republish c's earlier publication");
    // The application's list reads the page's debates side by side and keeps the page's order.
    const listed = await publications().list(100, 0);
    expect(listed.items.map((item) => item.public_ref)).toEqual((await oldPage(100, 0)).refs);
    expect(listed.total).toBe((await oldPage(100, 0)).total);
  }, 300_000);

  it("follows the end-of-debate check's takedown", async () => {
    const owner = await createIdentity("takedown");
    const run = await createRun(owner, "takedown");
    const kept = await createRun(owner, "kept");
    await publish(owner, run, "takedown");
    await publish(owner, kept, "kept");
    await expectInLine("before takedown");
    await takeDown(run);
    await expectInLine("after takedown");
    expect((await database.pool.query("SELECT 1 FROM serve.public_listing WHERE run_id=$1", [run])).rowCount).toBe(0);
  }, 300_000);

  /** An account with two public debates, one of them held, and the grant its erasure request needs. */
  async function erasable(label: string) {
    const identity = await createIdentity(label);
    const grantTokenHash = hashToken("step-up-grant", `listing-${randomUUID()}`);
    await database.pool.query(`INSERT INTO identity.channel_binding (channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at)
      VALUES ($1,$2,'email','{}'::jsonb,'verified',clock_timestamp(),clock_timestamp())`, [randomUUID(), identity.userId]);
    await database.pool.query(`INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
      VALUES ($1,$2,$3,$4,'DELETE_ACCOUNT',NULL,$4,clock_timestamp()-interval '1 second',clock_timestamp()+interval '10 minutes',NULL)`,
    [randomUUID(), grantTokenHash, identity.sessionId, identity.userId]);
    const runs = [await createRun(identity, `${label}-1`), await createRun(identity, `${label}-2`)];
    const refs = [await publish(identity, runs[0]!, `${label}-1`), await publish(identity, runs[1]!, `${label}-2`)];
    await review(refs[1]!, "HIDE");
    await expectInLine(`${label}: before erasure`);
    return { identity, grantTokenHash, runs, refs };
  }
  /** The request made due at once, then the erasure run to its end, the list checked after every round. */
  async function erase(label: string, identity: Identity, erasureId: string): Promise<void> {
    await database.pool.query(`UPDATE identity.account_erasure_request SET requested_at=requested_at-interval '604800 seconds',
      execute_at=execute_at-interval '604800 seconds' WHERE user_id=$1 AND prepared_at IS NULL AND cancelled_at IS NULL`, [identity.userId]);
    const coordinator = new AccountErasureCoordinator(erasureRepository, users, runKeys, publicationCipher, new PostgresSupportShredRepository(database.pool));
    let outcome = "";
    for (let round = 0; round < 4 && outcome !== "CLEANED"; round += 1) {
      outcome = await coordinator.execute(erasureId, source);
      for (const claim of await erasureRepository.claimNotifications()) await erasureRepository.acknowledgeNotification(claim.messageId, claim.claimToken);
      await publications().reconcileKeyCleanup();
      await expectInLine(`${label}: erasure round ${round}`);
    }
    expect(outcome).toBe("CLEANED");
    expect((await database.pool.query('SELECT 1 FROM identity."user" WHERE user_id=$1', [identity.userId])).rowCount).toBe(0);
  }

  it("follows an account erasure whose request, as an older release stored it, removes its public debates: they leave the list", async () => {
    const { identity, grantTokenHash, runs } = await erasable("erasure-remove");
    // 0110's frozen function, asked to remove the account's public debates.
    const scheduled = (await withMailLocale(erasurePool, "en", (client) => client.query<{ erasure_id: string }>(
      "SELECT * FROM identity.schedule_account_erasure($1,$2,$3,$4,true)", [identity.userId, identity.ownerRef, identity.sessionId, grantTokenHash]))).rows[0]!;
    await database.pool.query(`UPDATE identity.account_erasure_request SET requested_at=requested_at-interval '604800 seconds',
      execute_at=execute_at-interval '604800 seconds' WHERE user_id=$1 AND prepared_at IS NULL AND cancelled_at IS NULL`, [identity.userId]);
    // The prepare writes each public debate's PRIVATE event (the old remove path), then the key cleanup and the finalize run, as
    // the DPD-S01 suite drives them (s8-publication-database.test.ts, R19).
    const preview = (await erasureRepository.preview(scheduled.erasure_id))!;
    expect(await erasureRepository.prepare(scheduled.erasure_id, preview.runIds, preview.legacyRunIds, preview.publishedRunIds)).toBe("PREPARED");
    for (const claim of await erasureRepository.claimNotifications()) await erasureRepository.acknowledgeNotification(claim.messageId, claim.claimToken);
    await expectInLine("erasure-remove: prepared");
    expect((await database.pool.query("SELECT 1 FROM serve.public_listing WHERE run_id = ANY($1::uuid[])", [runs])).rowCount).toBe(0);
    await publications().reconcileKeyCleanup();
    const manifest = (await erasureRepository.cleanupManifest(scheduled.erasure_id))!;
    expect((await erasurePool.query<{ outcome: string }>("SELECT identity.finalize_account_erasure($1,clock_timestamp(),clock_timestamp(),$2,0,1,0) AS outcome",
      [scheduled.erasure_id, manifest.runIds.length])).rows[0]!.outcome).toBe("COMMITTED");
    expect((await database.pool.query('SELECT 1 FROM identity."user" WHERE user_id=$1', [identity.userId])).rowCount).toBe(0);
    await expectInLine("erasure-remove: committed");
  }, 300_000);

  it("follows today's account erasure, which keeps its public debates: they stay in the table and the read matches the old statement", async () => {
    const { identity, grantTokenHash, runs, refs } = await erasable("erasure-keep");
    const scheduled = (await erasureRepository.schedule({ userId: identity.userId, ownerRef: identity.ownerRef, sessionId: identity.sessionId, grantTokenHash }))!;
    await erase("erasure-keep", identity, scheduled.erasureId);
    expect((await database.pool.query("SELECT 1 FROM serve.public_listing WHERE run_id = ANY($1::uuid[])", [runs])).rowCount).toBe(2);
    // The one not held is still shown; the held one is still left out.
    const shown = (await oldPage(100, 0)).refs;
    expect(shown).toContain(refs[0]);
    expect(shown).not.toContain(refs[1]);
  }, 300_000);

  it("fills the table for debates made before the step: the step's fill statements, run again on debates the triggers never saw", async () => {
    // A database cannot be stopped at 0231 here (the chain's outside-transaction index steps cannot be seeded in one transaction),
    // so the debates are made with the trigger switched off, as if the step were not there yet, and the step's own fill runs after.
    const sql = await readFile(new URL("../../migrations/0232_public_listing.sql", import.meta.url), "utf8");
    const fill = sql.slice(sql.indexOf("DELETE FROM serve.public_listing_change;"), sql.indexOf("-- The public list's read (site X10)"));
    expect(fill).toContain("INSERT INTO serve.public_listing (publication_ref, run_id, listed_seq)");
    const owner = await createIdentity("before");
    const other = await createIdentity("before-other");
    const runs = [await createRun(owner, "before-1"), await createRun(owner, "before-2"), await createRun(other, "before-3"), await createRun(other, "before-4")];
    await database.pool.query("ALTER TABLE core.run_visibility_event DISABLE TRIGGER public_listing_follow");
    try {
      await publish(owner, runs[0]!, "before-1");
      const held = await publish(owner, runs[1]!, "before-2");
      await publish(other, runs[2]!, "before-3");
      await publish(other, runs[3]!, "before-4");
      await unpublish(other, runs[2]!);
      await review(held, "HIDE");
      await publish(other, runs[2]!, "before-3-again");
      await unpublish(other, runs[3]!);
      // The trigger saw none of it: the table is behind the old statement.
      expect(await tableRows()).not.toEqual(await expectedRows());
      const client = await database.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(fill);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } finally {
      await database.pool.query("ALTER TABLE core.run_visibility_event ENABLE TRIGGER public_listing_follow");
    }
    await expectInLine("after the fill");
    // And the trigger carries on from there.
    await unpublish(owner, runs[0]!);
    await expectInLine("after the fill, unpublish");
  }, 300_000);

  it("holds identifiers and numbers only, one count row, and no login reads or writes the tables; the read is the marker's alone", async () => {
    const columns = (await database.pool.query<{ table_name: string; column_name: string; data_type: string }>(`
      SELECT table_name,column_name,data_type FROM information_schema.columns
      WHERE table_schema='serve' AND table_name IN ('public_listing','public_listing_count','public_listing_change') ORDER BY table_name,ordinal_position`)).rows;
    expect(columns).toEqual([
      { table_name: "public_listing", column_name: "publication_ref", data_type: "uuid" },
      { table_name: "public_listing", column_name: "run_id", data_type: "uuid" },
      { table_name: "public_listing", column_name: "listed_seq", data_type: "bigint" },
      { table_name: "public_listing_change", column_name: "change_id", data_type: "bigint" },
      { table_name: "public_listing_change", column_name: "delta", data_type: "smallint" },
      { table_name: "public_listing_count", column_name: "only_row", data_type: "boolean" },
      { table_name: "public_listing_count", column_name: "listed", data_type: "bigint" }
    ]);
    // The count holds one row: a second is refused by its key.
    await expect(database.pool.query("INSERT INTO serve.public_listing_count (only_row,listed) VALUES (false,0)")).rejects.toMatchObject({ code: "23514" });
    await expect(database.pool.query("INSERT INTO serve.public_listing_count (listed) VALUES (0)")).rejects.toMatchObject({ code: "23505" });
    const roles = (await database.pool.query<{ rolname: string }>(
      "SELECT rolname FROM pg_roles WHERE rolname LIKE 'debateai\\_%' AND NOT rolsuper ORDER BY rolname")).rows.map((row) => row.rolname);
    const owner = (await database.pool.query<{ owner: string }>("SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid='serve.public_listing'::regclass")).rows[0]!.owner;
    expect(roles).toContain("debateai_runtime");
    expect(roles).toContain("debateai_rls_all_accounts");
    for (const role of roles.filter((name) => name !== owner)) {
      for (const table of ["serve.public_listing", "serve.public_listing_count", "serve.public_listing_change"]) {
        const rights = (await database.pool.query<{ any: boolean }>(
          "SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any", [role, table])).rows[0]!.any;
        expect(rights, `${role} ${table}`).toBe(false);
      }
      for (const fn of ["serve.public_listing_follow_visibility()"]) {
        expect((await database.pool.query<{ run: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS run", [role, fn])).rows[0]!.run, `${role} ${fn}`).toBe(false);
      }
    }
    for (const role of ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay", "debateai_data_export_worker"]) {
      expect((await database.pool.query<{ run: boolean }>("SELECT has_function_privilege($1,'serve.read_public_listing(integer,integer)','EXECUTE') AS run", [role])).rows[0]!.run, role).toBe(false);
    }
    // The API's system login (the production principal's two direct roles, deploy's P3 principals file) runs the read and reads
    // no table directly.
    const system = `listing_system_${randomUUID().replaceAll("-", "")}`;
    await database.pool.query(`CREATE ROLE ${system} NOLOGIN INHERIT NOSUPERUSER NOBYPASSRLS; GRANT debateai_billing_runtime, debateai_rls_all_accounts TO ${system}`);
    const client = await database.pool.connect();
    try {
      await client.query(`SET ROLE ${system}`);
      const page = await client.query<{ publication_ref: string | null }>("SELECT publication_ref FROM serve.read_public_listing(100,0)");
      expect(page.rows.length).toBeGreaterThan(0);
      await expect(client.query("SELECT 1 FROM serve.public_listing")).rejects.toMatchObject({ code: "42501" });
      await client.query("RESET ROLE");
      await client.query("SET ROLE debateai_runtime");
      await expect(client.query("SELECT * FROM serve.read_public_listing(100,0)")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.query("RESET ROLE").catch(() => undefined);
      client.release();
    }
  }, 120_000);
});
