// tests/integration/private-copy-dig-check-0272.test.ts
// Migration 0272 on real PostgreSQL, on the product's own logins: held_copy.check_dig, 0262's reservation's checks read only, for a dig's
// brief inside a person's private copy. For each place it gives the answer reserve_dig gives for the same place (ALLOWED where reserve_dig
// reserves, with the same level): the debate itself and a public dig before the copy's moment, a public dig and a rewritten path after it,
// a public dig nobody made, one of the person's own digs, a dig of another copy, one a review hid, one at the deepest level, a debate under
// review and one taken down. It writes nothing (no reservation, copy or dig), answers only inside the person's own request, and only the
// API's billing role may call it; the step applied again changes nothing. Debates and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, migrate, type Pool } from "@debateai/db";
import { PostgresHeldCopyRepository, PostgresHeldCopyRunnerRepository } from "../../packages/db/src/held-copy.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const PATH = "b1";

let database: TestDatabase;
let logins: RlsLogins | undefined;
let request: Pool;
let runner: Pool;
let sweep: Pool;
let erasure: Pool;
let exporter: Pool;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));
const opened: Pool[] = [];
type Debate = Readonly<{ root: string; ref: string }>;

async function account(): Promise<StoryEncryptedOwner> {
  const userId = randomUUID();
  const ownerRef = randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
    VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`, [userId, randomBytes(32), `name-${userId.slice(0, 8)}`, randomUUID(), ownerRef]);
  const sessionId = randomUUID();
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, `sha256:${randomBytes(32).toString("hex")}`, `sha256:${randomBytes(32).toString("hex")}`]);
  await userDeks.store(userId, generateDek());
  users.set(ownerRef, userId);
  tokens.set(ownerRef, await seedLiveSession(database.pool, userId));
  return Object.freeze({ userId, ownerRef, sessionId, secretRoot, runKeys });
}

async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

/** A finished debate of `author`'s, published as the transition publishes it. */
async function publishedDebate(author: StoryEncryptedOwner): Promise<Debate> {
  const root = await createEncryptedStoryRun(database.pool, author, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: root, fixtureKey: randomUUID(), factBundle: FACTS });
  const ref = randomUUID();
  const at = new Date();
  const snapshot = PublicDebateSchema.parse({ public_ref: ref, author_pseudonym: `name-${author.userId.slice(0, 8)}`, published_at: at.toISOString(),
    question: "Should Harbour Town build a second ferry pier?",
    answer: { terminal: "COMPONENTS_ONLY", verdict: null, verdict_available: false, confidence_band: null, summary_segments: [{ text: "The first answer." }], badges: [],
      residual_objections: [], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false } });
  const prepared = await publicationCipher.create(ref, root);
  const content = prepared.encrypt(snapshot);
  prepared.close();
  await seeded([
    ["INSERT INTO core.publication_ref_tombstone (ref,ref_kind,created_at) VALUES ($1,'publication_ref',now())", [ref]],
    ["INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,$4)", [ref, root, JSON.stringify(content), at]],
    [`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), root, ref, randomUUID()]]]);
  return { root, ref };
}

/** An allowed public dig of `who`'s on the page at `position`, with its page row and the row's public reference. */
async function publicDig(who: StoryEncryptedOwner, debate: Debate, position = PATH): Promise<Readonly<{ run: string; pageRow: string; publicRef: string }>> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would a night ferry pay?");
  const pageRow = randomUUID();
  const publicRef = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,$5,'ALLOWED',$6,clock_timestamp())`, [run, who.ownerRef, debate.ref, debate.root, position, randomUUID()]],
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [pageRow, run, who.ownerRef, debate.root, position]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, pageRow, position, run, JSON.stringify(envelope)]],
    ["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [pageRow, publicRef]]]);
  return { run, pageRow, publicRef };
}

const asOwner = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
const api = () => new PostgresHeldCopyRepository(request);
const store = () => new PostgresHeldCopyRunnerRepository(runner);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(joinPath(tmpdir(), "debateai-private-copy-dig-check-"));
  userDeks = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  runKeys = new FileRunContentKeyStore(secretRoot, userDeks, async (candidate) => {
    const userId = users.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  logins = await provisionRlsLogins(database);
  request = logins.apiPools().runtime;
  if (contentCipherFor(request) === undefined) configureContentEncryption(request, contentCipherFor(database.pool)!);
  runner = createPool(logins.url("RUNNER_DATABASE_URL"));
  sweep = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
  exporter = createPool(logins.url("DATA_EXPORT_DATABASE_URL"));
  opened.push(runner, sweep, erasure, exporter);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

type Place = Readonly<{ parentRunId: string; parentRef?: string | null; positionRef?: string }>;
const placeOf = (who: StoryEncryptedOwner, debate: Debate, place: Place) => ({ ownerRef: who.ownerRef, publicationRef: debate.ref, parentRunId: place.parentRunId,
  parentRef: place.parentRef ?? null, positionRef: place.positionRef ?? PATH });
const check = (who: StoryEncryptedOwner, debate: Debate, place: Place) => asOwner(who, () => api().checkDig(placeOf(who, debate, place)));
/** 0262's reservation for the same place, as Start makes it; given back at once when it reserves, so the next place is decided alike. */
async function reserved(who: StoryEncryptedOwner, debate: Debate, place: Place): Promise<Readonly<{ outcome: string; digLevel: number | null }>> {
  const answer = await asOwner(who, () => api().reserveDig({ ...placeOf(who, debate, place), runId: randomUUID() }));
  if (answer.reservationId !== null) expect(await asOwner(who, () => api().releaseReservation(who.ownerRef, answer.reservationId!))).toBe("RELEASED");
  return { outcome: answer.outcome, digLevel: answer.digLevel };
}
/** The check's answer for a place, after showing it is reserve_dig's for the same place (ALLOWED where reserve_dig reserves, same level). */
async function sameAsReserve(who: StoryEncryptedOwner, debate: Debate, place: Place): Promise<Readonly<{ outcome: string; digLevel: number | null }>> {
  const checked = await check(who, debate, place);
  const answer = await reserved(who, debate, place);
  expect({ outcome: checked.outcome === "ALLOWED" ? "RESERVED" : checked.outcome, digLevel: checked.digLevel }).toEqual(answer);
  return checked;
}
/** A dig of the person's joined to their copy by 0262's reservation, as Start and its join make it. */
async function joinedDig(who: StoryEncryptedOwner, debate: Debate, place: Place): Promise<string> {
  const runId = randomUUID();
  const answer = await asOwner(who, () => api().reserveDig({ ...placeOf(who, debate, place), runId }));
  expect(answer.outcome).toBe("RESERVED");
  const run = await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?", undefined, { digRun: true, runId });
  expect((await asOwner(who, () => api().joinReserved(who.ownerRef, answer.reservationId!, run))).outcome).toBe("JOINED");
  return run;
}
const held = async (who: StoryEncryptedOwner) => (await database.pool.query<{ reservations: number; copies: number; digs: number }>(
  `SELECT (SELECT count(*)::int FROM held_copy.reservation WHERE owner_ref=$1) AS reservations, (SELECT count(*)::int FROM held_copy.copy WHERE owner_ref=$1) AS copies,
     (SELECT count(*)::int FROM held_copy.dig WHERE owner_ref=$1) AS digs`, [who.ownerRef])).rows[0]!;
const hide = (debate: Debate) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,1,'HIDE',$2,$3,$4)`, [debate.ref, randomUUID(), randomUUID(), "a".repeat(64)]]]);
const takeDown = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
const removeDig = (debate: Debate, run: string) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,1,'REMOVE_DIG','DIG',$2,$3,$4,$5)`, [debate.ref, run, randomUUID(), randomUUID(), "e".repeat(64)]]]);

describe("0272: a dig's place on a private copy, checked as 0262's reservation checks it, read only", () => {
  it("before and after the copy's moment: the debate and an older public dig allowed, a public dig or a path rewrite after it newer than the copy", async () => {
    const [author, dan, ana] = [await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const before = await publicDig(dan, debate);
    // No copy yet: the debate's own path and the public dig, each at its level.
    expect(await sameAsReserve(ana, debate, { parentRunId: debate.root })).toEqual({ outcome: "ALLOWED", digLevel: 1 });
    expect(await sameAsReserve(ana, debate, { parentRunId: before.run, parentRef: before.publicRef, positionRef: "x1" })).toEqual({ outcome: "ALLOWED", digLevel: 2 });
    // Ana's copy is made now: what reached the page after it is newer than the copy, on the dig it names and on the path it rewrote.
    await joinedDig(ana, debate, { parentRunId: debate.root, positionRef: "c9" });
    const after = await publicDig(dan, debate);
    expect(await sameAsReserve(ana, debate, { parentRunId: after.run, parentRef: after.publicRef, positionRef: "x1" })).toEqual({ outcome: "NEWER_THAN_COPY", digLevel: null });
    expect(await sameAsReserve(ana, debate, { parentRunId: debate.root })).toEqual({ outcome: "NEWER_THAN_COPY", digLevel: null });
    // Another path of the debate, and the older public dig, are as the copy has them.
    expect(await sameAsReserve(ana, debate, { parentRunId: debate.root, positionRef: "c2" })).toEqual({ outcome: "ALLOWED", digLevel: 1 });
    expect(await sameAsReserve(ana, debate, { parentRunId: before.run, parentRef: before.publicRef, positionRef: "x1" })).toEqual({ outcome: "ALLOWED", digLevel: 2 });
    // A public dig nobody made on this page, or named by a reference of another dig: unknown.
    expect(await sameAsReserve(ana, debate, { parentRunId: before.run, parentRef: randomUUID(), positionRef: "x1" })).toEqual({ outcome: "PARENT_UNKNOWN", digLevel: null });
    expect(await sameAsReserve(ana, debate, { parentRunId: after.run, parentRef: before.publicRef, positionRef: "x1" })).toEqual({ outcome: "PARENT_UNKNOWN", digLevel: null });
  }, 300_000);

  it("under the person's own digs: allowed at the next level, unknown on another copy, refused once a review hid it, too deep at the deepest level", async () => {
    const [author, dan, ana, bo] = [await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    // Dan's public dig is on the page before Ana's copy is made, so it is in her copy.
    const danDig = await publicDig(dan, debate, "c3");
    const own = await joinedDig(ana, debate, { parentRunId: debate.root, positionRef: "c2" });
    expect(await sameAsReserve(ana, debate, { parentRunId: own, positionRef: "x1" })).toEqual({ outcome: "ALLOWED", digLevel: 2 });
    // Bo's dig of his own copy is no place on Ana's.
    const his = await joinedDig(bo, debate, { parentRunId: debate.root, positionRef: "c2" });
    expect(await sameAsReserve(ana, debate, { parentRunId: his, positionRef: "x1" })).toEqual({ outcome: "PARENT_UNKNOWN", digLevel: null });
    // Ana's dig made on Dan's public dig, which the team then removes: hidden by the review, nothing under it.
    const onDan = await joinedDig(ana, debate, { parentRunId: danDig.run, parentRef: danDig.publicRef, positionRef: "x1" });
    expect(await sameAsReserve(ana, debate, { parentRunId: onDan, positionRef: "y1" })).toEqual({ outcome: "ALLOWED", digLevel: 3 });
    await removeDig(debate, danDig.run);
    expect(await store().readDig(onDan)).toMatchObject({ hidden_by_review: true });
    expect(await sameAsReserve(ana, debate, { parentRunId: onDan, positionRef: "y1" })).toEqual({ outcome: "HIDDEN_BY_REVIEW", digLevel: null });
    // A dig of hers at the deepest level: nothing deeper.
    await seeded([["UPDATE held_copy.dig SET dig_level = 10 WHERE dig_run_id = $1", [own]]]);
    expect(await sameAsReserve(ana, debate, { parentRunId: own, positionRef: "x1" })).toEqual({ outcome: "TOO_DEEP", digLevel: null });
  }, 300_000);

  it("a debate under review is HIDDEN, one taken down NOT_PUBLIC, as reserve_dig says them", async () => {
    const [author, ana] = [await account(), await account()];
    const [reviewed, gone] = [await publishedDebate(author), await publishedDebate(author)];
    await joinedDig(ana, reviewed, { parentRunId: reviewed.root });
    await hide(reviewed);
    expect(await sameAsReserve(ana, reviewed, { parentRunId: reviewed.root, positionRef: "c2" })).toEqual({ outcome: "HIDDEN", digLevel: null });
    await takeDown(gone);
    expect(await sameAsReserve(ana, gone, { parentRunId: gone.root })).toEqual({ outcome: "NOT_PUBLIC", digLevel: null });
  }, 300_000);

  it("writes nothing: no reservation, copy or dig, and a waiting reservation's moment is read, not taken", async () => {
    const [author, dan, ana] = [await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const before = await held(ana);
    for (let at = 0; at < 20; at += 1) expect((await check(ana, debate, { parentRunId: debate.root })).outcome).toBe("ALLOWED");
    expect(await held(ana)).toEqual(before);
    // A dig just starting (its reservation waiting, no copy yet) fixes the moment the copy will rest on: the check reads that moment too.
    const waiting = await asOwner(ana, () => api().reserveDig({ ...placeOf(ana, debate, { parentRunId: debate.root, positionRef: "c2" }), runId: randomUUID() }));
    expect(waiting.outcome).toBe("RESERVED");
    await publicDig(dan, debate);
    const counted = await held(ana);
    expect((await check(ana, debate, { parentRunId: debate.root })).outcome).toBe("NEWER_THAN_COPY");
    expect(await held(ana)).toEqual(counted);
    // Past the sixteen reservations an hour reserve_dig keeps waiting (BUSY), the check still answers for the place: it counts none.
    for (let at = 0; at < 16; at += 1) {
      await asOwner(ana, () => api().reserveDig({ ...placeOf(ana, debate, { parentRunId: debate.root, positionRef: `d${String(at)}` }), runId: randomUUID() }));
    }
    expect((await asOwner(ana, () => api().reserveDig({ ...placeOf(ana, debate, { parentRunId: debate.root, positionRef: "e1" }), runId: randomUUID() }))).outcome).toBe("BUSY");
    expect((await check(ana, debate, { parentRunId: debate.root, positionRef: "e1" })).outcome).toBe("ALLOWED");
  }, 300_000);
});

describe("0272: who may call it", () => {
  it("only the API's billing role, inside the person's own request: outside one, or for someone else, it refuses", async () => {
    const [author, ana, bo] = [await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const sql = "SELECT * FROM held_copy.check_dig($1,$2,$3,$4,$5)";
    const values = [ana.ownerRef, debate.ref, debate.root, null, PATH];
    await expect(request.query(sql, values)).rejects.toMatchObject({ code: "42501" });
    await expect(sweep.query(sql, values)).rejects.toMatchObject({ code: "42501" });
    await expect(asOwner(bo, () => request.query(sql, values))).rejects.toMatchObject({ code: "42501" });
    expect((await asOwner(ana, () => request.query(sql, values))).rows).toEqual([{ outcome: "ALLOWED", dig_level: 1 }]);
    for (const pool of [runner, erasure, exporter]) await expect(pool.query(sql, values)).rejects.toMatchObject({ code: "42501" });
    for (const [role, may] of [["debateai_billing_runtime", true], ["public", false], ["debateai_runtime", false], ["debateai_authorization_runtime", false],
      ["debateai_erasure_runtime", false], ["debateai_replay", false], ["debateai_data_export_worker", false], ["debateai_rls_all_accounts", false],
      ["debateai_staff_security_owner", false]] as const) {
      expect((await database.pool.query<{ may: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS may",
        [role, "held_copy.check_dig(uuid,uuid,uuid,uuid,text)"])).rows[0]!.may, role).toBe(may);
    }
    // A place the database could never name is refused as reserve_dig refuses it.
    await expect(asOwner(ana, () => request.query(sql, [ana.ownerRef, debate.ref, debate.root, null, "no spaces allowed"]))).rejects.toMatchObject({ code: "22023" });
  }, 300_000);
});

describe("0272 applied again", () => {
  // As 0264's suite does: migrate() again replays each applied step by its receipt and postcondition; the SQL never runs twice.
  it("changes nothing", async () => {
    const [author, ana] = [await account(), await account()];
    const debate = await publishedDebate(author);
    const before = await check(ana, debate, { parentRunId: debate.root });
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name=$1", ["0272_private_copy_dig_check.sql"])).rows)
      .toEqual([{ steps: 1 }]);
    expect(await check(ana, debate, { parentRunId: debate.root })).toEqual(before);
  }, 300_000);
});
