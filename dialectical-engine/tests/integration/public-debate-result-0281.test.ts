// tests/integration/public-debate-result-0281.test.ts
// Stage 1 "one answer", Task 13 (migration 0281): the pieces beside a public page's copies, on real PostgreSQL through their definers and the
// API's repository, on the API's own logins. 'first' (the end game) and 'advice' (the advice flag) are written once, in one call, only by
// the debate's owner in their own request or by a login with the cross-account marker (the API's publishing sweeps); an update's piece only
// by that marker, only for a finished version an allowed contribution on this page caused; all only while the debate is public. They are
// read only while it is public, an update's by its public reference once the page shows it; never changed; removed only by decision 36's
// six-month purge once the copy each stands beside was purged (0151), 'advice' never; the table is read by no role. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryPublicationKeyStore, PublicationCipher, generateDek, generateVerificationToken, hashToken, loadKek, type CryptoEnvelope } from "../../packages/crypto/src/index.js";
import { PostgresPublicFlagRepository, PostgresPublicPageRepository, createPool, migrate, type Pool, type PublicResultPieceRead } from "@debateai/db";
import {
  ANSWER_BRANCH_LIMITS, PATH_RESULT_LIMITS, PathSettlesSchema, PublicEndGamePieceSchema, pathIdOf, publicAdvicePieceOf, settledItemsOf, settledTextOf, type PathSettles
} from "@debateai/contract";
import { inAccountRequest, provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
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

const RESULT = { v: 1, end_game: publicEndGame(), settled: { b1: "Boats every two hours." }, notebook: { v: 1, entries: [], rests_on: [], written: null } };
const ADVICE = publicAdvicePieceOf(false);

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
/** 0151's receipt that a main-answer version's copy was purged. */
async function updatePurged(ref: string, updateId: string): Promise<void> {
  await database.pool.query(`INSERT INTO identity.public_review_purged (publication_ref,piece_kind,piece_id,mode,up_to_revision,original_sha256)
    VALUES ($1,'UPDATE',$2,'EMPTIED',1,$3)`, [ref, updateId, "b".repeat(64)]);
}
/** The names of the pieces stored for a page, in the clear. */
const rowsOf = async (ref: string): Promise<readonly string[]> =>
  (await database.pool.query<{ piece: string }>("SELECT piece FROM identity.public_debate_result WHERE publication_ref = $1 ORDER BY piece", [ref])).rows.map((row) => row.piece);
/** 'first' and 'advice' of a page, sealed as the publish seals them. */
const both = async (one: Readonly<{ ref: string; run: string }>) => [await sealed(one.ref, one.run), await sealed(one.ref, one.run, ADVICE)] as const;
const namesOf = (pieces: readonly PublicResultPieceRead[]): readonly string[] => pieces.map((one) => one.piece).sort();
/** A main-answer version of `one`, by a dig whose contribution on `contribution.ref` has the outcome given. */
async function version(one: Readonly<{ run: string; ref: string }>, input: Readonly<{ contribution?: "ALLOWED" | "REFUSED" | null; outcome?: "READY" | "FAILED"; on?: string; ownerGone?: boolean }> = {}):
  Promise<Readonly<{ updateId: string; dig: string }>> {
  const [updateId, dig] = [randomUUID(), randomUUID()];
  const outcome = input.outcome ?? "READY";
  // A failed version has its code alone; a finished one its sealed text and who wrote and checked it (0138's and 0147's shape).
  const told = outcome === "FAILED" ? "'WRITER_FAILED',NULL,NULL,NULL" : "NULL,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb";
  const at = input.ownerGone === true
    ? [`INSERT INTO identity.public_answer_update (update_id,run_id,owner_ref,publication_ref,root_run_id,answer_seq,trigger_kind,trigger_id,outcome,rounds,artifact_refs,spent_micros,failure_code,content_ciphertext,writer_lineage,checker_lineage)
        VALUES ($1,$2,$3,$4,$5,$6,'PATH_UPDATE',$7,$8,1,'[]'::jsonb,1,${told})`, [updateId, dig, stranger.ownerRef, input.on ?? one.ref, one.run, seq += 1, randomUUID(), outcome]] as const
    : [`INSERT INTO identity.main_answer_update (update_id,run_id,owner_ref,answer_seq,trigger_kind,trigger_id,trigger_run_id,outcome,rounds,artifact_refs,spent_micros,failure_code,content_ciphertext,writer_lineage,checker_lineage)
        VALUES ($1,$2,$3,$4,'PATH_UPDATE',$5,$6,$7,1,'[]'::jsonb,1,${told})`, [updateId, one.run, owner.ownerRef, seq += 1, randomUUID(), dig, outcome]] as const;
  await seeded([at, ...(input.contribution === null ? [] : [[`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,checked_at)
    VALUES ($1,$2,$3,$4,$4,'b1',$5,now())`, [dig, stranger.ownerRef, input.on ?? one.ref, one.run, input.contribution ?? "ALLOWED"]] as const])]);
  return { updateId, dig };
}
let seq = 0;
/** The version's copy on the page and its public reference, as 0137's page writer and 0149 leave them. */
async function onPage(one: Readonly<{ run: string; ref: string }>, made: Readonly<{ updateId: string; dig: string }>): Promise<string> {
  const publicRef = randomUUID();
  await seeded([[`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext) VALUES ($1,$2,$3,'MAIN_ANSWER',NULL,$4,$5::jsonb)`,
    [one.ref, seq += 1, made.updateId, made.dig, JSON.stringify(await sealed(one.ref, one.run, { v: 1, segments: ["A", "B"] }))]],
  ["INSERT INTO identity.public_update_ref (update_id,public_ref) VALUES ($1,$2)", [made.updateId, publicRef]]]);
  return publicRef;
}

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

describe("0281: the pieces beside a public page's copies", () => {
  it("'first' and 'advice' are written once, in one call, by the debate's owner in their own request, and read while the debate is public, on the request login", async () => {
    const one = await published();
    const { run, ref } = one;
    const [first, advice] = await both(one);
    expect(await inAccountRequest(null, () => page(request).readResult(ref))).toEqual([]);
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, first, advice))).toBe("RECORDED");
    // The first stay: a second write, the owner's or a sweep's, changes nothing.
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, first, advice))).toBe("ALREADY");
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run, { ...RESULT, settled: {} }), await sealed(ref, run, { v: 1, harm: true }))).toBe("ALREADY");
    const read = await inAccountRequest(null, () => page(request).readResult(ref));
    expect(namesOf(read)).toEqual(["advice", "first"]);
    const contentOf = (piece: string) => read.find((entry) => entry.piece === piece)!.content;
    expect(contentOf("first")).toEqual(first);
    const opened = await cipher.open(ref, run);
    try { expect([opened.decrypt(contentOf("first")), opened.decrypt(contentOf("advice"))]).toEqual([RESULT, ADVICE]); } finally { opened.close(); }
  });

  it("a debate whose first end game cannot be kept has its flag alone; the end game may still follow, the flag never goes missing", async () => {
    const one = await published();
    const [first, advice] = await both(one);
    expect(await page(system).recordResult(one.ref, owner.ownerRef, null, advice)).toBe("RECORDED");
    expect(await rowsOf(one.ref)).toEqual(["advice"]);
    expect(await page(system).recordResult(one.ref, owner.ownerRef, null, advice)).toBe("ALREADY");
    expect(await page(system).recordResult(one.ref, owner.ownerRef, first, advice)).toBe("RECORDED");
    expect(await rowsOf(one.ref)).toEqual(["advice", "first"]);
    expect((await sqlError(() => system.query("SELECT identity.record_public_debate_result($1,$2,$3::jsonb,NULL)", [one.ref, owner.ownerRef, JSON.stringify(first)]))).message).toBe("PUBLIC_RESULT_INVALID");
  });

  it("no one else writes them: another person in their own request, a request with no session, or a wrong owner named; nothing is stored", async () => {
    const one = await published();
    const { ref } = one;
    const given = await both(one);
    const strangerToken = await sessionOf(stranger);
    expect(await inAccountRequest(strangerToken, () => page(request).recordResult(ref, stranger.ownerRef, ...given))).toBe("NOT_FOUND");
    expect(await inAccountRequest(strangerToken, () => page(request).recordResult(ref, owner.ownerRef, ...given))).toBe("NOT_FOUND");
    expect(await inAccountRequest(null, () => page(request).recordResult(ref, owner.ownerRef, ...given))).toBe("NOT_FOUND");
    expect(await page(system).recordResult(ref, stranger.ownerRef, ...given)).toBe("NOT_FOUND");
    expect(await rowsOf(ref)).toEqual([]);
    // The owner can still write the first ones.
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, ...given))).toBe("RECORDED");
  });

  it("are refused for a publication that is not public, and unreadable, the flag included, once the debate goes private", async () => {
    const one = await published();
    const { run, ref } = one;
    const given = await both(one);
    expect(await page(system).recordResult(randomUUID(), owner.ownerRef, ...given)).toBe("NOT_FOUND");
    expect(await page(system).recordResult(ref, owner.ownerRef, ...given)).toBe("RECORDED");
    await seeded([[visibility("PRIVATE"), [randomUUID(), run, ref, randomUUID()]]]);
    expect(await page(system).readResult(ref)).toEqual([]);
    expect(await inAccountRequest(null, () => page(request).readResult(ref))).toEqual([]);
    // Not public now: a write is refused before the rows are looked at, an update's too.
    const other = await published();
    const { updateId } = await version(other);
    await seeded([[visibility("PRIVATE"), [randomUUID(), other.run, other.ref, randomUUID()]]]);
    expect(await page(system).recordResult(other.ref, owner.ownerRef, ...await both(other))).toBe("NOT_FOUND");
    expect(await page(system).recordUpdateResult(other.ref, updateId, await sealed(other.ref, other.run))).toBe("NOT_FOUND");
    expect(await rowsOf(other.ref)).toEqual([]);
  });

  it("hold only an envelope under the publication's own key, up to 2 MiB, never change or go, and no role reads the table", async () => {
    const one = await published();
    const { run, ref } = one;
    const another = await published();
    const [first, advice] = await both(one);
    // An envelope under another publication's key is refused by the table's check, in either place, and nothing of the call stays.
    expect((await sqlError(() => page(system).recordResult(ref, owner.ownerRef, { ...RESULT } as never, advice))).code).toBe("23514");
    expect((await sqlError(async () => page(system).recordResult(ref, owner.ownerRef, await sealed(another.ref, another.run), advice))).code).toBe("23514");
    expect((await sqlError(async () => page(system).recordResult(ref, owner.ownerRef, first, await sealed(another.ref, another.run, ADVICE)))).code).toBe("23514");
    expect((await sqlError(async () => page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run, "x".repeat(1_600_000)), advice)))).toMatchObject({ code: "23514", constraint: "public_debate_result_content_check" });
    expect(await rowsOf(ref)).toEqual([]);
    expect(await page(system).recordResult(ref, owner.ownerRef, await sealed(ref, run, "x".repeat(1_500_000)), advice)).toBe("RECORDED");
    // A piece is 'first', 'advice' or an id: nothing else names a row.
    expect((await sqlError(() => database.pool.query("INSERT INTO identity.public_debate_result (publication_ref,piece,content_ciphertext) VALUES ($1,'a person''s words',$2::jsonb)", [ref, JSON.stringify(first)]))).code).toBe("23514");
    for (const statement of ["UPDATE identity.public_debate_result SET recorded_at = now() WHERE publication_ref = $1",
      "DELETE FROM identity.public_debate_result WHERE publication_ref = $1"]) {
      expect((await sqlError(() => database.pool.query(statement, [ref]))).code, statement).toBe("55000");
    }
    expect((await sqlError(() => database.pool.query("TRUNCATE identity.public_debate_result"))).code).toBe("55000");
    for (const pool of [system, request]) {
      expect((await sqlError(() => pool.query("SELECT * FROM identity.public_debate_result"))).code).toBe("42501");
      expect((await sqlError(() => pool.query("INSERT INTO identity.public_debate_result (publication_ref, piece, content_ciphertext) VALUES ($1, 'first', '{}'::jsonb)",
        [randomUUID()]))).code).toBe("42501");
    }
  });

  it("the end game, stage 2: a piece with the most a path can settle on every path, item by item, is stored; one without items reads as it did", async () => {
    const LIMIT = PATH_RESULT_LIMITS;
    // The longest items a path may hold, each with its other side, in letters of three bytes: one more is refused by the path's own limits.
    const settles = (count: number): PathSettles => ({ items: Array.from({ length: count }, (_, at) => ({ item: `${String(at)}${"パ".repeat(Math.floor(LIMIT.settledMaxChars / LIMIT.settlesItemsMax / 2) - 5)}`,
      rests_on: [], disputed: true, other: "ネ".repeat(Math.floor(LIMIT.settledMaxChars / LIMIT.settlesItemsMax / 2) - 5) })), not_taken: [], nothing_settled: null });
    let count: number = LIMIT.settlesItemsMax;
    while (!PathSettlesSchema.safeParse(settles(count)).success) count -= 1;
    expect(count).toBeGreaterThan(0);
    const fullest = settles(count);
    const paths = Array.from({ length: ANSWER_BRANCH_LIMITS.pathsMax }, (_, at) => pathIdOf(at + 1));
    const settled = settledTextOf(fullest);
    const entry = { kind: "SETTLED", status: "SETTLED", path: "A path", attack: null, page: null, reason: null, node_ids: [] };
    const piece = PublicEndGamePieceSchema.parse({ ...RESULT, settled: Object.fromEntries(paths.map((path) => [path, settled])),
      settled_items: Object.fromEntries(paths.map((path) => [path, settledItemsOf(fullest)])),
      notebook: { v: 1, rests_on: [], written: null, entries: paths.flatMap((path) => settled.split("\n").map((text) => ({ ...entry, path_id: path, text }))).map((one, at) => ({ ...one, ref: `N${String(at + 1)}` })) } });
    for (const value of [piece, RESULT]) {
      const one = await published();
      expect(await page(system).recordResult(one.ref, owner.ownerRef, await sealed(one.ref, one.run, value), await sealed(one.ref, one.run, ADVICE))).toBe("RECORDED");
      expect(await rowsOf(one.ref)).toEqual(["advice", "first"]);
    }
    expect(PublicEndGamePieceSchema.parse(RESULT)).toEqual(RESULT);
  });

  it("an update's piece: written once for a finished version an allowed contribution on this page caused, the first debate's owner there or gone; every other version reads NOT_FOUND", async () => {
    const one = await published();
    const other = await published();
    const envelope = await sealed(one.ref, one.run, { ...RESULT, settled: {} });
    const write = (updateId: string) => page(system).recordUpdateResult(one.ref, updateId, envelope);
    const allowed = await version(one);
    expect(await write(allowed.updateId)).toBe("RECORDED");
    expect(await write(allowed.updateId)).toBe("ALREADY");
    const gone = await version(one, { ownerGone: true });
    expect(await write(gone.updateId)).toBe("RECORDED");
    // A refused contribution's, a private dig's (no contribution at all), a failed one's, another page's, and an id that is none.
    for (const made of [await version(one, { contribution: "REFUSED" }), await version(one, { contribution: null }), await version(one, { outcome: "FAILED" }),
      await version(other), await version(one, { on: other.ref }), await version(one, { on: other.ref, ownerGone: true }), { updateId: randomUUID() }]) {
      expect(await write(made.updateId)).toBe("NOT_FOUND");
    }
    // A review of the page closes every version written before it (0150), the one whose piece is there included: `write` finds none.
    const closed = await version(one);
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256) VALUES ($1,1,'REPUBLISH',$2,$3,$4)`,
      [one.ref, randomUUID(), randomUUID(), "c".repeat(64)]]]);
    expect(await write(closed.updateId)).toBe("NOT_FOUND");
    expect((await sqlError(() => system.query("SELECT identity.record_public_debate_result_update($1,$2,NULL)", [one.ref, allowed.updateId]))).message).toBe("PUBLIC_RESULT_INVALID");
    // The page's sweep alone runs it: never a person's request, the debate's owner's included, nor the erasure login.
    const call = "SELECT identity.record_public_debate_result_update($1,$2,$3::jsonb)";
    const values = [one.ref, allowed.updateId, JSON.stringify(envelope)];
    expect((await sqlError(() => asOwner(() => request.query(call, values)))).code).toBe("42501");
    expect((await sqlError(() => erasure.query(call, values))).code).toBe("42501");
  });

  it("an update's piece is read by its public reference, only once the page shows that version, and never by its own id", async () => {
    const one = await published();
    const made = await version(one);
    expect(await page(system).recordUpdateResult(one.ref, made.updateId, await sealed(one.ref, one.run))).toBe("RECORDED");
    expect(await page(system).readResult(one.ref)).toEqual([]);
    const publicRef = await onPage(one, made);
    const read = await inAccountRequest(null, () => page(request).readResult(one.ref));
    expect(namesOf(read)).toEqual([publicRef]);
    expect(JSON.stringify(read)).not.toContain(made.updateId);
    expect(JSON.stringify(read)).not.toContain(made.dig);
    // Decision 36: its own copy's receipt takes it, the first copy's does not.
    expect(await page(system).recordResult(one.ref, owner.ownerRef, ...await both(one))).toBe("RECORDED");
    await updatePurged(one.ref, made.updateId);
    expect(namesOf(await page(system).readResult(one.ref))).toEqual(["advice", "first"]);
    expect(await flags(system).purgeResults(50)).toBe(1);
    expect(await rowsOf(one.ref)).toEqual(["advice", "first"]);
    // Purged, it never comes back.
    expect(await page(system).recordUpdateResult(one.ref, made.updateId, await sealed(one.ref, one.run))).toBe("NOT_FOUND");
  });

  it("decision 36: once the page's first copy is purged its end game is never shown, its row there or not; the purge takes the row, once, never the flag, and neither is written again", async () => {
    const one = await published();
    const { ref } = one;
    const other = await published();
    expect(await page(system).recordResult(ref, owner.ownerRef, ...await both(one))).toBe("RECORDED");
    expect(await page(system).recordResult(other.ref, owner.ownerRef, ...await both(other))).toBe("RECORDED");
    await snapshotPurged(ref);
    // The row is still there, and no reader shows it; the flag is shown for as long as the page is public.
    expect(await rowsOf(ref)).toEqual(["advice", "first"]);
    expect(namesOf(await page(system).readResult(ref))).toEqual(["advice"]);
    expect(namesOf(await inAccountRequest(null, () => page(request).readResult(ref)))).toEqual(["advice"]);
    // The sweep's purge takes it, and only it: another page's pieces stay and are still shown.
    expect(await flags(system).purgeResults(50)).toBe(1);
    expect(await rowsOf(ref)).toEqual(["advice"]);
    expect(namesOf(await page(system).readResult(ref))).toEqual(["advice"]);
    expect(namesOf(await page(system).readResult(other.ref))).toEqual(["advice", "first"]);
    // Idempotent, and the append-only guard is on: the flag's row is refused to the superuser too.
    expect(await flags(system).purgeResults(50)).toBe(0);
    for (const at of [other.ref, ref]) expect((await sqlError(() => database.pool.query("DELETE FROM identity.public_debate_result WHERE publication_ref = $1", [at]))).code).toBe("55000");
    // A purged page's pieces are never written again, by its owner or a sweep.
    const again = await both(one);
    expect(await asOwner(() => page(request).recordResult(ref, owner.ownerRef, ...again))).toBe("NOT_FOUND");
    expect(await page(system).recordResult(ref, owner.ownerRef, ...again)).toBe("NOT_FOUND");
    expect(await rowsOf(ref)).toEqual(["advice"]);
  });

  // The 0065 law (no definer switches a guard off): the table's own guard refuses every DELETE but that of a row whose own copy was purged;
  // UPDATE and TRUNCATE stay refused always; the purge deletes under the guard and switches nothing.
  it("its own guard: a DELETE of a row with no purge receipt, and of the flag always, is refused even to the superuser and the table's owner; UPDATE and TRUNCATE always", async () => {
    const one = await published();
    const { ref } = one;
    expect(await page(system).recordResult(ref, owner.ownerRef, ...await both(one))).toBe("RECORDED");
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
    const removeOf = (piece: string) => `DELETE FROM identity.public_debate_result WHERE publication_ref = $1 AND piece = '${piece}'`;
    const change = "UPDATE identity.public_debate_result SET recorded_at = now() WHERE publication_ref = $1";
    for (const piece of ["first", "advice"]) {
      for (const refusal of [await sqlError(() => database.pool.query(removeOf(piece), [ref])), await asTableOwner(removeOf(piece))]) {
        expect(refusal.code, piece).toBe("55000");
        expect(refusal.message, piece).toMatch(/rejects DELETE/u);
      }
    }
    expect(await rowsOf(ref)).toEqual(["advice", "first"]);
    await snapshotPurged(ref);
    // A receipted row: still never changed, the table never emptied, and no runtime login deletes it itself (it holds no DELETE).
    expect((await sqlError(() => database.pool.query(change, [ref]))).code).toBe("55000");
    expect((await asTableOwner(change)).code).toBe("55000");
    expect((await sqlError(() => database.pool.query("TRUNCATE identity.public_debate_result"))).code).toBe("55000");
    for (const pool of [system, request, erasure]) expect((await sqlError(() => pool.query(removeOf("first"), [ref]))).code).toBe("42501");
    // The guard lets its owner delete the receipted row, as the purge (the owner's definer) does: nothing to switch off. Never the flag.
    expect((await asTableOwner(removeOf("first"))).code).toBeUndefined();
    expect((await asTableOwner(removeOf("advice"))).code).toBe("55000");
    expect(await rowsOf(ref)).toEqual(["advice", "first"]);
    // Leave no receipted row for the tests below: the sweep takes it.
    expect(await flags(system).purgeResults(100)).toBeGreaterThanOrEqual(1);
    expect(await rowsOf(ref)).toEqual(["advice"]);
  });

  it("the purge deletes under the guard: the table's triggers are the same, all enabled, before and after, and no 0281 definer switches one", async () => {
    const triggers = async () => (await database.pool.query<{ name: string; enabled: string; definition: string }>(
      `SELECT t.tgname AS name, t.tgenabled::text AS enabled, pg_catalog.pg_get_triggerdef(t.oid) AS definition FROM pg_catalog.pg_trigger AS t
       WHERE t.tgrelid = 'identity.public_debate_result'::regclass AND NOT t.tgisinternal ORDER BY t.tgname`)).rows;
    const before = await triggers();
    expect(before.map((row) => [row.name, row.enabled])).toEqual([["reject_mutation", "O"], ["reject_truncate", "O"], ["reject_unpurged_delete", "O"]]);
    expect(before.find((row) => row.name === "reject_mutation")!.definition).toMatch(/BEFORE UPDATE ON identity\.public_debate_result FOR EACH STATEMENT/u);
    expect(before.find((row) => row.name === "reject_unpurged_delete")!.definition)
      .toMatch(/BEFORE DELETE ON identity\.public_debate_result FOR EACH ROW EXECUTE FUNCTION identity\.public_debate_result_delete_guard\(\)/u);
    const one = await published();
    const { ref } = one;
    expect(await page(system).recordResult(ref, owner.ownerRef, ...await both(one))).toBe("RECORDED");
    await snapshotPurged(ref);
    expect(await flags(system).purgeResults(100)).toBeGreaterThanOrEqual(1);
    expect(await rowsOf(ref)).toEqual(["advice"]);
    expect(await flags(system).purgeResults(100)).toBe(0);
    expect(await triggers()).toEqual(before);
    const switching = await database.pool.query(`SELECT p.oid::regprocedure::text FROM pg_catalog.pg_proc AS p
      JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = 'identity' AND p.proname LIKE '%public_debate_result%' AND p.prosrc ~* '(disable\\s+trigger|enable\\s+trigger|session_replication_role|\\mtruncate\\M)'`);
    expect(switching.rows).toEqual([]);
  });

  it("only the API's sweep logins (the cross-account marker) run the purge; a person's request and the erasure login are refused, and a bad limit is", async () => {
    const one = await published();
    const { ref } = one;
    expect(await page(system).recordResult(ref, owner.ownerRef, ...await both(one))).toBe("RECORDED");
    await snapshotPurged(ref);
    const token = await sessionOf(owner);
    const purge = "SELECT identity.purge_public_debate_results(50) AS n";
    expect((await sqlError(() => inAccountRequest(token, () => request.query(purge)))).code).toBe("42501");
    expect((await sqlError(() => erasure.query(purge))).code).toBe("42501");
    expect(await rowsOf(ref)).toEqual(["advice", "first"]);
    for (const limit of [0, 101]) expect((await sqlError(() => flags(system).purgeResults(limit))).message).toBe("PUBLIC_RESULT_INVALID");
    expect(await flags(system).purgeResults(50)).toBe(1);
  });
});
