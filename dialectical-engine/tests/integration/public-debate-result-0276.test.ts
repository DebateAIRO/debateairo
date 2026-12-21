// tests/integration/public-debate-result-0276.test.ts
// Intent first, part 3b, Task 4 (migration 0276): the result a published debate shows, on real PostgreSQL through its two definers and the
// API's repository, on the API's own logins: written once per publication, only by the debate's owner in their own request or by a
// login with the cross-account marker (the API's publishing sweeps), only while the debate is public; read only while it is public;
// never changed; removed only by decision 36's six-month purge once the page's first copy was purged (0151), and never shown after
// that purge; the table read by no role. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DebateResultSchema } from "@debateai/contract";
import { MemoryPublicationKeyStore, PublicationCipher, generateDek, generateVerificationToken, hashToken, loadKek, type CryptoEnvelope } from "../../packages/crypto/src/index.js";
import { PostgresPublicFlagRepository, PostgresPublicPageRepository, createPool, migrate, type Pool } from "@debateai/db";
import { inAccountRequest, provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let logins: RlsLogins | undefined;
/** The API's system login, which holds the cross-account marker, as its sweeps use it outside a request. */
let system: Pool;
/** The API's request login, as a person's own request uses it (inAccountRequest). */
let request: Pool;
/** The erasure worker's login, which holds no cross-account marker. */
let erasure: Pool;
let owner: StoryEncryptedOwner;
/** Another person, who owns none of these debates. */
let stranger: Readonly<{ userId: string; ownerRef: string }>;
const cipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));

const RESULT = DebateResultSchema.parse({
  parts: [{ heading: "A winter timetable", lines: ["Boats every two hours from November", "The full timetable again from April"] }],
  still_argued: [], not_argued: ["What the fuel saves."], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false
});

type SqlError = { code?: string | undefined; message?: string | undefined };
async function sqlError(run: () => Promise<unknown>): Promise<SqlError> {
  try { await run(); return { code: undefined, message: undefined }; }
  catch (error) { return error as SqlError; }
}
/** A person with an active account and no debate here. */
async function person(): Promise<Readonly<{ userId: string; ownerRef: string }>> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
  return Object.freeze({ userId, ownerRef });
}
/** A live session of `who`, its raw token, as a signed-in request presents it. */
async function sessionOf(who: Readonly<{ userId: string }>): Promise<string> {
  const token = generateVerificationToken();
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`,
  [randomUUID(), who.userId, hashToken("session", token), hashToken("csrf", generateVerificationToken())]);
  return token;
}
/** A debate of the owner's, made public as 0039's transition leaves it: its sealed first copy and its PUBLISHED event. */
async function published(): Promise<Readonly<{ run: string; ref: string }>> {
  const run = await createEncryptedStoryRun(database.pool, owner, "Should the ferry keep running in winter?");
  const ref = randomUUID();
  const prepared = await cipher.create(ref, run);
  const content = prepared.encrypt({ public_ref: ref, question: "Should the ferry keep running in winter?" });
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())", [ref, run, JSON.stringify(content)]],
    [visibility("PUBLISHED"), [randomUUID(), run, ref, randomUUID()]]]);
  return { run, ref };
}
const visibility = (state: "PUBLISHED" | "PRIVATE"): string => `INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,
  actor_ref_version,warning_version,occurred_at,at_seq) VALUES ($1,$2,$3,'${state}',$4,2,'${state === "PUBLISHED" ? "PUBLIC_INDEXED_V1" : "COPIES_MAY_PERSIST_V1"}',now(),ledger.allocate_sequence())`;
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}
async function sealed(ref: string, run: string, value: unknown = RESULT): Promise<CryptoEnvelope> {
  const prepared = await cipher.open(ref, run);
  try { return prepared.encrypt(value); } finally { prepared.close(); }
}
const asOwner = async <T>(use: () => Promise<T>): Promise<T> => inAccountRequest(await sessionOf(owner), use);
const page = (pool: Pool) => new PostgresPublicPageRepository(pool);
/** Decision 36's sweep's repository, on the login main.ts builds it on. */
const flags = (pool: Pool) => new PostgresPublicFlagRepository(pool);
/** 0151's receipt that the page's first copy was purged, as identity.public_review_purge writes it for a SNAPSHOT (its piece is the page). */
async function snapshotPurged(ref: string): Promise<void> {
  await database.pool.query(`INSERT INTO identity.public_review_purged (publication_ref,piece_kind,piece_id,mode,up_to_revision,original_sha256)
    VALUES ($1,'SNAPSHOT',$1,'BAKED',1,$2)`, [ref, "a".repeat(64)]);
}
const rowsOf = async (ref: string): Promise<number> =>
  (await database.pool.query("SELECT 1 FROM identity.public_debate_result WHERE publication_ref = $1", [ref])).rowCount ?? 0;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  stranger = await person();
  logins = await provisionRlsLogins(database);
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  request = logins.apiPools().runtime;
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
}, 300_000);

afterAll(async () => {
  await system?.end();
  await erasure?.end();
  await logins?.end();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

describe("0276: the result beside a public page's first copy", () => {
  it("is written once, by the debate's owner in their own request, and read while the debate is public, on the request login", async () => {
    const { run, ref } = await published();
    const envelope = await sealed(ref, run);
    expect(await inAccountRequest(null, () => page(request).readResult(ref))).toBeNull();
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, envelope))).toBe("RECORDED");
    // The first stays: a second write, the owner's or a sweep's, changes nothing.
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, envelope))).toBe("ALREADY");
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run, { ...RESULT, harm: true }))).toBe("ALREADY");
    const read = await inAccountRequest(null, () => page(request).readResult(ref));
    expect(read).toEqual(envelope);
    const opened = await cipher.open(ref, run);
    try { expect(opened.decrypt(read!)).toEqual(RESULT); } finally { opened.close(); }
  });

  it("a publishing sweep (the marker) writes it for the owner it names", async () => {
    const { run, ref } = await published();
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run))).toBe("RECORDED");
    expect(await page(system).readResult(ref)).not.toBeNull();
  });

  it("no one else writes it: another person in their own request, a request with no session, or a wrong owner named; nothing is stored", async () => {
    const { run, ref } = await published();
    const envelope = await sealed(ref, run);
    const strangerToken = await sessionOf(stranger);
    expect(await inAccountRequest(strangerToken, () => page(request).recordResult(ref, stranger.ownerRef, envelope))).toBe("NOT_FOUND");
    expect(await inAccountRequest(strangerToken, () => page(request).recordResult(ref, owner.ownerRef, envelope))).toBe("NOT_FOUND");
    expect(await inAccountRequest(null, () => page(request).recordResult(ref, owner.ownerRef, envelope))).toBe("NOT_FOUND");
    expect(await page(system).recordResult(ref, stranger.ownerRef, envelope)).toBe("NOT_FOUND");
    expect(await page(system).readResult(ref)).toBeNull();
    // The owner can still write the first one.
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, envelope))).toBe("RECORDED");
  });

  it("is refused for a publication that is not public, and unreadable once the debate goes private", async () => {
    const { run, ref } = await published();
    const envelope = await sealed(ref, run);
    expect(await page(system).recordResult(randomUUID(), owner.ownerRef, envelope)).toBe("NOT_FOUND");
    expect(await page(system).recordResult(ref, owner.ownerRef, envelope)).toBe("RECORDED");
    await seeded([[visibility("PRIVATE"), [randomUUID(), run, ref, randomUUID()]]]);
    expect(await page(system).readResult(ref)).toBeNull();
    expect(await inAccountRequest(null, () => page(request).readResult(ref))).toBeNull();
    // Not public now: a write is refused before the row is looked at.
    const other = await published();
    await seeded([[visibility("PRIVATE"), [randomUUID(), other.run, other.ref, randomUUID()]]]);
    expect(await page(system).recordResult(other.ref, owner.ownerRef, await sealed(other.ref, other.run))).toBe("NOT_FOUND");
    expect((await database.pool.query("SELECT 1 FROM identity.public_debate_result WHERE publication_ref = $1", [other.ref])).rowCount).toBe(0);
  });

  it("holds only an envelope under the publication's own key, never changes or goes, and no role reads the table", async () => {
    const { run, ref } = await published();
    const another = await published();
    // An envelope under another publication's key is refused by the table's check.
    expect((await sqlError(() => page(system).recordResult(ref, owner.ownerRef, { ...RESULT } as never))).code).toBe("23514");
    const foreign = await sealed(another.ref, another.run);
    expect((await sqlError(() => page(system).recordResult(ref, owner.ownerRef, foreign))).code).toBe("23514");
    expect((await sqlError(() => system.query("SELECT identity.record_public_debate_result($1,$2,NULL)", [ref, owner.ownerRef]))).message).toBe("PUBLIC_RESULT_INVALID");
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run))).toBe("RECORDED");
    for (const statement of ["UPDATE identity.public_debate_result SET recorded_at = now() WHERE publication_ref = $1",
      "DELETE FROM identity.public_debate_result WHERE publication_ref = $1"]) {
      expect((await sqlError(() => database.pool.query(statement, [ref]))).code, statement).toBe("55000");
    }
    expect((await sqlError(() => database.pool.query("TRUNCATE identity.public_debate_result"))).code).toBe("55000");
    for (const pool of [system, request]) {
      expect((await sqlError(() => pool.query("SELECT * FROM identity.public_debate_result"))).code).toBe("42501");
      expect((await sqlError(() => pool.query("INSERT INTO identity.public_debate_result (publication_ref, content_ciphertext) VALUES ($1, '{}'::jsonb)",
        [randomUUID()]))).code).toBe("42501");
    }
  });

  it("decision 36: once the page's first copy is purged the result is never shown, its row there or not; the purge takes the row, once, and it never comes back", async () => {
    const { run, ref } = await published();
    const other = await published();
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run))).toBe("RECORDED");
    expect(await page(system).recordResult(other.ref, owner.ownerRef, await sealed(other.ref, other.run))).toBe("RECORDED");
    await snapshotPurged(ref);
    // The row is still there, and no reader shows it.
    expect(await rowsOf(ref)).toBe(1);
    expect(await page(system).readResult(ref)).toBeNull();
    expect(await inAccountRequest(null, () => page(request).readResult(ref))).toBeNull();
    // The sweep's purge takes it, and only it: another page's result stays and is still shown.
    expect(await flags(system).purgeResults(50)).toBe(1);
    expect(await rowsOf(ref)).toBe(0);
    expect(await rowsOf(other.ref)).toBe(1);
    expect(await page(system).readResult(other.ref)).not.toBeNull();
    // Idempotent, and the append-only guard is back on.
    expect(await flags(system).purgeResults(50)).toBe(0);
    expect((await sqlError(() => database.pool.query("DELETE FROM identity.public_debate_result WHERE publication_ref = $1", [other.ref]))).code).toBe("55000");
    // A purged page's result is never written again, by its owner or a sweep.
    const again = await sealed(ref, run);
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, again))).toBe("NOT_FOUND");
    expect(await page(system).recordResult(ref, owner.ownerRef, again)).toBe("NOT_FOUND");
    expect(await rowsOf(ref)).toBe(0);
  });

  // Task 5 fix round 1 (the 0065 law: no definer switches a guard off): the table's own guard refuses every DELETE but that of a row whose
  // page's first copy was purged; UPDATE and TRUNCATE stay refused always; the purge deletes under the guard and switches nothing.
  it("its own guard: a DELETE of a row with no purge receipt is refused even to the superuser and the table's owner; UPDATE and TRUNCATE always", async () => {
    const { run, ref } = await published();
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run))).toBe("RECORDED");
    const tableOwner = (await database.pool.query<{ owner: string }>(
      "SELECT pg_catalog.pg_get_userbyid(relowner) AS owner FROM pg_catalog.pg_class WHERE oid = 'identity.public_debate_result'::regclass")).rows[0]!.owner;
    const asTableOwner = async (statement: string): Promise<SqlError> => {
      const client = await database.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`SET LOCAL ROLE ${JSON.stringify(tableOwner)}`);
        return await sqlError(() => client.query(statement, [ref]));
      } finally { await client.query("ROLLBACK"); client.release(); }
    };
    const remove = "DELETE FROM identity.public_debate_result WHERE publication_ref = $1";
    const change = "UPDATE identity.public_debate_result SET recorded_at = now() WHERE publication_ref = $1";
    for (const refusal of [await sqlError(() => database.pool.query(remove, [ref])), await asTableOwner(remove)]) {
      expect(refusal.code).toBe("55000");
      expect(refusal.message).toMatch(/rejects DELETE/u);
    }
    expect(await rowsOf(ref)).toBe(1);
    await snapshotPurged(ref);
    // A receipted row: still never changed, the table never emptied, and no runtime login deletes it itself (it holds no DELETE).
    expect((await sqlError(() => database.pool.query(change, [ref]))).code).toBe("55000");
    expect((await asTableOwner(change)).code).toBe("55000");
    expect((await sqlError(() => database.pool.query("TRUNCATE identity.public_debate_result"))).code).toBe("55000");
    for (const pool of [system, request, erasure]) expect((await sqlError(() => pool.query(remove, [ref]))).code).toBe("42501");
    // The guard lets its owner delete it, as the purge (the owner's definer) does: nothing to switch off.
    expect((await asTableOwner(remove)).code).toBeUndefined();
    expect(await rowsOf(ref)).toBe(1);
    // Leave no receipted row for the tests below: the sweep takes it.
    expect(await flags(system).purgeResults(100)).toBeGreaterThanOrEqual(1);
    expect(await rowsOf(ref)).toBe(0);
  });

  it("the purge deletes under the guard: the table's triggers are the same, all enabled, before and after, and no 0276 definer switches one", async () => {
    const triggers = async () => (await database.pool.query<{ name: string; enabled: string; definition: string }>(
      `SELECT t.tgname AS name, t.tgenabled::text AS enabled, pg_catalog.pg_get_triggerdef(t.oid) AS definition FROM pg_catalog.pg_trigger AS t
       WHERE t.tgrelid = 'identity.public_debate_result'::regclass AND NOT t.tgisinternal ORDER BY t.tgname`)).rows;
    const before = await triggers();
    expect(before.map((row) => [row.name, row.enabled])).toEqual([["reject_mutation", "O"], ["reject_truncate", "O"], ["reject_unpurged_delete", "O"]]);
    expect(before.find((row) => row.name === "reject_mutation")!.definition).toMatch(/BEFORE UPDATE ON identity\.public_debate_result FOR EACH STATEMENT/u);
    expect(before.find((row) => row.name === "reject_unpurged_delete")!.definition)
      .toMatch(/BEFORE DELETE ON identity\.public_debate_result FOR EACH ROW EXECUTE FUNCTION identity\.public_debate_result_delete_guard\(\)/u);
    const { run, ref } = await published();
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run))).toBe("RECORDED");
    await snapshotPurged(ref);
    expect(await flags(system).purgeResults(100)).toBeGreaterThanOrEqual(1);
    expect(await rowsOf(ref)).toBe(0);
    expect(await flags(system).purgeResults(100)).toBe(0);
    expect(await triggers()).toEqual(before);
    const switching = await database.pool.query(`SELECT p.oid::regprocedure::text FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = 'identity' AND p.proname LIKE '%public_debate_result%' AND p.prosrc ~* '(disable\\s+trigger|enable\\s+trigger|session_replication_role|\\mtruncate\\M)'`);
    expect(switching.rows).toEqual([]);
  });

  it("only the API's sweep logins (the cross-account marker) run the purge; a person's request and the erasure login are refused, and a bad limit is", async () => {
    const { run, ref } = await published();
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run))).toBe("RECORDED");
    await snapshotPurged(ref);
    const token = await sessionOf(owner);
    const purge = "SELECT identity.purge_public_debate_results(50) AS n";
    expect((await sqlError(() => inAccountRequest(token, () => request.query(purge)))).code).toBe("42501");
    expect((await sqlError(() => erasure.query(purge))).code).toBe("42501");
    expect(await rowsOf(ref)).toBe(1);
    for (const limit of [0, 101]) expect((await sqlError(() => flags(system).purgeResults(limit))).message).toBe("PUBLIC_RESULT_INVALID");
    expect(await flags(system).purgeResults(50)).toBe(1);
  });
});
