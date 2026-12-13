// tests/integration/private-copy-after-a-review-0267.test.ts
// Migration 0267 on real PostgreSQL, on the product's own logins: a private copy after a team review. The page text a copy keeps is
// deleted once a review that changed text has ended or the page is closed for good, never while the review is open, and never without its
// drop record; a dig made on a part a review removed is hidden at every read, with what it wrote and what was built on it, and comes back
// when the part is put back; the copy's reads carry its review facts; each person who keeps a copy is told once per event. Debates and
// digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, migrate, PostgresSynthesisCheckErasureRepository, SynthesisCheckErasureCoordinator,
  type Pool } from "@debateai/db";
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

/** A run of the person's just made as a dig (its mark, as the run's creation writes it for a dig), with no work ended yet. */
async function digRun(who: StoryEncryptedOwner): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?");
  await seeded([["INSERT INTO identity.dig_run (run_id,owner_ref) VALUES ($1,$2)", [run, who.ownerRef]]]);
  return run;
}
/** The dig's own debate finished (its work done). */
const finished = (run: string) => persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
const asOwner = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
const api = () => new PostgresHeldCopyRepository(request);
const store = () => new PostgresHeldCopyRunnerRepository(runner);
const joinCopy = (who: StoryEncryptedOwner, debate: Debate, run: string, parentRunId = debate.root, positionRef = PATH, parentUpdateId: string | null = null) =>
  asOwner(who, () => api().joinDig({ ownerRef: who.ownerRef, publicationRef: debate.ref, digRunId: run, parentRunId, parentUpdateId, positionRef }));
const seal = (run: string, carrier: "held_copy.line_update" | "held_copy.answer" | "held_copy.input" | "held_copy.material" | "identity.dig_pick", id: string, value: unknown) =>
  encryptAttestedContentForRun(database.pool, run, carrier as never, id, value).then((sealed) => sealed!);
const count = async (table: string, where: string, values: readonly unknown[]) =>
  (await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, [...values])).rows[0]!.n;

/** The dig's own rewrite on the copy (step 0), written on the text the line gives it now. */
async function ownRewrite(run: string, parentRunId: string, positionRef = PATH): Promise<string> {
  const updateId = randomUUID();
  expect(await store().takeTurn({ updateId, runId: run, parentRunId, positionRef, kind: "DIG", climbStep: 0, causeKind: "DIG_SETTLED", causeId: null, attempt: 1 })).toBe("TAKEN");
  const turn = await store().readTurn(updateId);
  expect(turn?.state).toBe("FRONT");
  expect(await store().recordUpdate({ updateId, basedOnKind: turn!.base_kind, basedOnId: turn!.base_id, outcome: "READY", failureCode: null, changed: true,
    fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [],
    content: await seal(run, "held_copy.line_update", updateId, { line: "A second pier would carry the summer queue." }) })).toBe("RECORDED");
  return updateId;
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(joinPath(tmpdir(), "debateai-private-copy-"));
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

/** 0262's reservation and its join, inside the person's own request, as Start makes them: the run's id chosen first, then reserved. */
const reserve = async (who: StoryEncryptedOwner, debate: Debate, parentRunId = debate.root, positionRef = PATH, parentRef: string | null = null) => {
  const runId = randomUUID();
  return { ...await asOwner(who, () => api().reserveDig({ ownerRef: who.ownerRef, publicationRef: debate.ref, parentRunId, parentRef, positionRef, runId })), runId };
};
const joinReserved = (who: StoryEncryptedOwner, reservationId: string, run: string) => asOwner(who, () => api().joinReserved(who.ownerRef, reservationId, run));
/** The run a reservation was made for, made as Start's submit makes it (marked a dig in the statement that creates it). */
const madeRun = (who: StoryEncryptedOwner, runId: string, mark: Readonly<{ digRun?: true }> = { digRun: true }) =>
  createEncryptedStoryRun(database.pool, who, "Would winter ridership fill it?", undefined, { ...mark, runId });
/** The run made for a reservation, then joined by it. */
async function reservedDig(who: StoryEncryptedOwner, debate: Debate, parentRunId = debate.root, positionRef = PATH, parentRef: string | null = null) {
  const reserved = await reserve(who, debate, parentRunId, positionRef, parentRef);
  expect(reserved.outcome).toBe("RESERVED");
  const run = await madeRun(who, reserved.runId);
  return { run, joined: await joinReserved(who, reserved.reservationId!, run) };
}
/** Every row the copy's tables and 0262's hold of a person, and every run's attestation secret: what a Delete leaves. */
async function leftOf(who: StoryEncryptedOwner, runs: readonly string[]): Promise<Record<string, number>> {
  const left: Record<string, number> = {};
  for (const table of ["held_copy.copy", "held_copy.dig", "held_copy.turn", "held_copy.line_update", "held_copy.answer", "held_copy.reservation",
    "held_copy.stray", "held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"]) {
    left[table] = await count(table, "owner_ref=$1", [who.ownerRef]);
  }
  left.secrets = await count("core.run_content_attestation_secret", "run_id = ANY($1::uuid[])", [runs]);
  return left;
}
const NOTHING_LEFT = { "held_copy.copy": 0, "held_copy.dig": 0, "held_copy.turn": 0, "held_copy.line_update": 0, "held_copy.answer": 0,
  "held_copy.reservation": 0, "held_copy.stray": 0, "held_copy.dig_end": 0, "held_copy.reopen": 0, "held_copy.trouble": 0, secrets: 0 };
/** The person's one-time confirmation for deleting a private debate, as the step-up writes it. */
async function deletionGrant(who: StoryEncryptedOwner, target: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`, [randomUUID(), hashToken("step-up-grant", raw), who.sessionId, who.userId, target]);
  return raw;
}
const eraseCopy = async (who: StoryEncryptedOwner, debate: Debate, target: string, grant: string) => (await erasure.query<{ outcome: string; erasure_id: string | null; failure_code: string | null }>(
  "SELECT * FROM erasure_held_copy.prepare_copy_erasure($1,$2,$3,$4,$5,$6)", [debate.ref, target, who.userId, who.ownerRef, who.sessionId, hashToken("step-up-grant", grant)])).rows[0]!;

const HIDE = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,$2,'HIDE',$3,$4,$5)`, [debate.ref, revision, randomUUID(), randomUUID(), "a".repeat(64)]]]);
const REPUBLISH = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,$2,'REPUBLISH',$3,$4,$5)`, [debate.ref, revision, randomUUID(), randomUUID(), "b".repeat(64)]]]);
/** The team's decision that the hidden debate stays hidden (0157's DECIDE), at the review's revision then: no review row is written. */
const DECIDE = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.moderation_decision (publication_ref,revision,grounds,source,facts_sha256,facts_ciphertext,
  facts_deleted_at,actor_staff_id,operation_id,request_sha256) VALUES ($1,$2,ARRAY['PERSONAL_DATA'],'OWN_INITIATIVE',$3,NULL,now(),$4,$5,$3)`,
  [debate.ref, revision, "c".repeat(64), randomUUID(), randomUUID()]]]);
/** A review step that changes what the page shows: a report hidden. */
const HIDE_REPORT = (debate: Debate, revision: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
  VALUES ($1,$2,'HIDE_REPORT','REPORT',$3,$4,$5,$6)`, [debate.ref, revision, randomUUID(), randomUUID(), randomUUID(), "d".repeat(64)]]]);
const TAKE_DOWN = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
const stateOf = async (debate: Debate) => (await database.pool.query<{ state: string }>("SELECT held_copy.page_state($1) AS state", [debate.ref])).rows[0]!.state;
const runningOf = async (run: string) => (await database.pool.query<{ running: boolean }>(
  "SELECT held_copy.copy_running((SELECT copy_id FROM held_copy.dig WHERE dig_run_id=$1)) AS running", [run])).rows[0]!.running;
const turnOf = (run: string, updateId = randomUUID()) => ({ updateId, runId: run, parentRunId: "", positionRef: PATH, kind: "DIG" as const, climbStep: 0,
  causeKind: "DIG_SETTLED" as const, causeId: null, attempt: 1 });
/** The dig's material, as Start keeps it. */
async function material(who: StoryEncryptedOwner, run: string): Promise<string> {
  const materialId = randomUUID();
  const sealed = await seal(run, "held_copy.material", materialId, { page: "as of the copy" });
  const revision = (await asOwner(who, () => api().readOwnTextRevision(who.ownerRef, run)))!;
  expect(await asOwner(who, () => api().recordMaterial(who.ownerRef, materialId, run, sealed, revision))).toBe("RECORDED");
  return materialId;
}


const settle = async () => (await runner.query<{ settled: { pages: number; dropped: number; queued: number } }>("SELECT held_copy.settle_copy_pages(100) AS settled")).rows[0]!.settled;
const noticesOf = async (debate: Debate) => (await database.pool.query<{ owner_ref: string; kind: string; delete_on: string | null; hidden_count: number | null }>(
  "SELECT owner_ref, kind, to_char(delete_on, 'YYYY-MM-DD') AS delete_on, hidden_count FROM held_copy.notice WHERE publication_ref=$1 ORDER BY created_at, kind", [debate.ref])).rows;
const PUBLISH_AGAIN = (debate: Debate) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,'PUBLISHED',$4,2,'PUBLIC_INDEXED_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
const reviewStep = (debate: Debate, revision: number, action: "REMOVE_DIG" | "PUT_BACK", pieceKind: "DIG" | "UPDATE", pieceId: string) => seeded([[
  `INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [debate.ref, revision, action, pieceKind, pieceId, randomUUID(), randomUUID(), "e".repeat(64)]]]);
/** An allowed public dig of `who`'s on the page at PATH, with its page row and the row's public reference. */
async function publicDig(who: StoryEncryptedOwner, debate: Debate): Promise<Readonly<{ run: string; pageRow: string; publicRef: string }>> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would a night ferry pay?");
  const pageRow = randomUUID();
  const publicRef = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,$5,'ALLOWED',$6,clock_timestamp())`, [run, who.ownerRef, debate.ref, debate.root, PATH, randomUUID()]],
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [pageRow, run, who.ownerRef, debate.root, PATH]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, pageRow, PATH, run, JSON.stringify(envelope)]],
    ["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [pageRow, publicRef]]]);
  return { run, pageRow, publicRef };
}
/** A climb row of `run` on the debate's own line at PATH, built on whatever the line's front is now. */
async function climbRow(run: string, root: string, cause: string, position = PATH): Promise<string> {
  const updateId = randomUUID();
  expect(await store().takeTurn({ updateId, runId: run, parentRunId: root, positionRef: position, kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE",
    causeId: cause, attempt: 1 })).toBe("TAKEN");
  const turn = (await store().readTurn(updateId))!;
  expect(await store().recordUpdate({ updateId, basedOnKind: turn.base_kind, basedOnId: turn.base_id, outcome: "READY", failureCode: null, changed: true,
    fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [],
    content: await seal(run, "held_copy.line_update", updateId, { line: "A climb's line." }) })).toBe("RECORDED");
  return updateId;
}
/** A main-answer version of `run`'s, caused by its row `trigger`, built on `basedOn` (null: the public answer). */
async function answerOf(run: string, trigger: string, basedOn: string | null): Promise<string> {
  const updateId = randomUUID();
  expect((await store().recordAnswer({ updateId, runId: run, basedOnUpdateId: basedOn, triggerId: trigger, outcome: "READY", failureCode: null,
    writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: await seal(run, "held_copy.answer", updateId, { answer: "An answer." }) })).outcome)
    .toBe("RECORDED");
  return updateId;
}

describe("0267: the page text a copy keeps", () => {
  it("is deleted once a review that changed text has ended, never while it is open, and never without its drop record; then the dig reads as reviewed", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    // Its first settle only records the page as it is: nothing to drop, nobody to tell.
    expect(await settle()).toMatchObject({ dropped: 0, queued: 0 });
    // A delete with no drop record is refused, even by the database's owner.
    await expect(database.pool.query("DELETE FROM held_copy.material WHERE run_id=$1", [run])).rejects.toMatchObject({ message: "HELD_COPY_APPEND_ONLY" });
    // The review is open: nothing is deleted.
    await HIDE(debate, 1);
    await HIDE_REPORT(debate, 2);
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0 });
    expect(await count("held_copy.material", "run_id=$1", [run])).toBe(1);
    // The review ended: the old text goes, with its record (which dig, why), and nothing else of the copy.
    await REPUBLISH(debate, 3);
    expect(await settle()).toMatchObject({ pages: 1, dropped: 1 });
    expect(await count("held_copy.material", "run_id=$1", [run])).toBe(0);
    expect((await database.pool.query("SELECT run_id, kind, reason FROM held_copy.material_drop WHERE run_id=$1", [run])).rows)
      .toEqual([{ run_id: run, kind: "FIRST", reason: "PAGE_REVIEWED" }]);
    expect(await count("held_copy.dig", "dig_run_id=$1", [run])).toBe(1);
    expect(await store().readNewestMaterial(run)).toEqual({ material_id: null, dropped: true, reviewed: true });
    // Its round ends as reviewed (no retry used), and a first material may be kept again, read at the page's revision now.
    expect(await store().closeDig(run)).toMatchObject({ outcome: "CLOSED", failureCode: "HELD_COPY_PAGE_REVIEWED" });
    await material(bo, run);
    expect(await store().readNewestMaterial(run)).toMatchObject({ reviewed: false });
    // Twice is the same as once.
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0 });
    expect(await count("held_copy.material", "run_id=$1", [run])).toBe(1);
  }, 300_000);

  it("a review that changed nothing drops nothing and tells nobody", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    await settle();
    await HIDE(debate, 1);
    await REPUBLISH(debate, 2);
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0 });
    expect(await count("held_copy.material", "run_id=$1", [run])).toBe(1);
    expect(await noticesOf(debate)).toEqual([]);
  }, 300_000);

  it("closed for good: the page text goes, the copy stays with its closing day and deletion day, its owner is told once, and told again if it opens", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    await settle();
    await TAKE_DOWN(debate);
    expect(await settle()).toMatchObject({ pages: 1, dropped: 1, queued: 1 });
    expect((await database.pool.query("SELECT reason FROM held_copy.material_drop WHERE run_id=$1", [run])).rows).toEqual([{ reason: "PAGE_CLOSED" }]);
    const [seen] = (await database.pool.query<{ closed_since: Date }>("SELECT closed_since FROM held_copy.page_seen WHERE publication_ref=$1 AND closed", [debate.ref])).rows;
    const due = new Date(seen!.closed_since.getTime() + 30 * 24 * 60 * 60_000).toISOString().slice(0, 10);
    expect(await noticesOf(debate)).toEqual([{ owner_ref: bo.ownerRef, kind: "COPY_CLOSED", delete_on: due, hidden_count: null }]);
    const copy = (await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))!;
    expect(copy).toMatchObject({ state: "TAKEN_DOWN", delete_on: due, hidden_by_review: 0 });
    expect(new Date(copy.closed_at!).getTime()).toBe(seen!.closed_since.getTime());
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))!.copies[0]).toMatchObject({ delete_on: due });
    // Rows stay until the deletion: the copy, its dig, its line.
    expect(await count("held_copy.copy", "owner_ref=$1 AND deleted_at IS NULL", [bo.ownerRef])).toBe(1);
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0 });
    expect(await noticesOf(debate)).toHaveLength(1);
    // Public again before its deletion: nothing was deleted, its owner (told it was closed) is told it is open again, and no day stands.
    await PUBLISH_AGAIN(debate);
    expect(await settle()).toMatchObject({ pages: 1, queued: 1 });
    expect((await noticesOf(debate)).map((notice) => notice.kind)).toEqual(["COPY_CLOSED", "COPY_OPEN_AGAIN"]);
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).not.toHaveProperty("delete_on");
    expect(await count("held_copy.copy", "owner_ref=$1 AND deleted_at IS NULL", [bo.ownerRef])).toBe(1);
  }, 300_000);
});

describe("0267: a dig made on a part a review removed", () => {
  it("is hidden with everything it wrote and everything built on it; the copy shows the newest version not so built; it comes back when its row is put back", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    // Two public digs on the page before Bo's copy: P, then Q (a row after P's, which the rule takes off with P).
    const p = await publicDig(cy, debate);
    const q = await publicDig(cy, debate);
    // Bo's dig on the debate's own path: its rewrite, the first main-answer version.
    const { run: d3 } = await reservedDig(bo, debate);
    const r3 = await ownRewrite(d3, debate.root);
    const a1 = await answerOf(d3, r3, null);
    // Bo's dig on P: its rewrite, a climb on the debate's line built on d3's row, the second version built on the first.
    const { run: d1 } = await reservedDig(bo, debate, p.run, PATH, p.publicRef);
    const r1 = await ownRewrite(d1, p.run);
    const r1c = await climbRow(d1, debate.root, r1);
    const a2 = await answerOf(d1, r1c, a1);
    // Bo's dig under d1, and one on Q.
    const { run: d2 } = await reservedDig(bo, debate, d1, PATH);
    const r2 = await ownRewrite(d2, d1);
    const { run: d6 } = await reservedDig(bo, debate, q.run, PATH, q.publicRef);
    await ownRewrite(d6, q.run);
    // Another dig of hers, on another path of the debate, whose version is built on d1's.
    const { run: d4 } = await reservedDig(bo, debate, debate.root, "c2");
    const r4 = await ownRewrite(d4, debate.root, "c2");
    const a4 = await answerOf(d4, r4, a2);
    const shown = async () => {
      const copy = (await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))!;
      return { hidden: copy.digs.filter((dig) => dig.hidden_by_review).map((dig) => dig.dig_run_id).sort(), line: copy.line.map((entry) => entry.update_id).sort(),
        answers: copy.answers.map((answer) => answer.update_id), count: copy.hidden_by_review };
    };
    expect((await shown()).hidden).toEqual([]);
    // The team removes P (Q is off with it by the rule).
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", p.run);
    expect(await shown()).toEqual({ hidden: [d1, d2, d6].sort(), line: [r3, r4].sort(), answers: [a1], count: 3 });
    // The line's front for a new turn is d3's row, never d1's climb; a new version is built on a1, never on the hidden ones.
    const { run: d5 } = await reservedDig(bo, debate, debate.root, "c3");
    const r5 = await ownRewrite(d5, debate.root, "c3");
    const front = randomUUID();
    expect(await store().takeTurn({ updateId: front, runId: d5, parentRunId: debate.root, positionRef: PATH, kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE",
      causeId: r5, attempt: 1 })).toBe("TAKEN");
    expect(await store().readTurn(front)).toMatchObject({ base_kind: "HELD", base_id: r3 });
    expect(r1c).not.toBe(r3);
    const a5 = await answerOf(d5, r5, a1);
    expect((await shown()).answers).toEqual([a1, a5]);
    // No new dig under a hidden one; a hidden dig is not tried again, and reads as not re-openable.
    expect((await reserve(bo, debate, d1, PATH)).outcome).toBe("HIDDEN_BY_REVIEW");
    expect(await store().recordEnd(d1, "PARTLY", "PATH_REWRITE_TRANSPORT_DEATH")).toBe("RECORDED");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, d1))).toBe("HIDDEN_BY_REVIEW");
    const ends = (await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))!.ends;
    expect(ends.find((end) => end.run_id === d1)).toMatchObject({ hidden_by_review: true, reopenable: false });
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))!.copies[0]).toMatchObject({ dig_count: 3, hidden_by_review: 3, changed_by_review: true });
    // Q's row put back: d6 is shown again by itself; d1 and d2 stay hidden (a removed dig is never put back).
    await reviewStep(debate, 2, "PUT_BACK", "UPDATE", q.pageRow);
    expect((await shown()).hidden).toEqual([d1, d2].sort());
    expect(r2).toBeTruthy();
    expect(a4).toBeTruthy();
  }, 300_000);
});

/** The page's visibility moved `days` ago (a take-down, or published again), as its event's own moment. */
const visibilityAgo = (debate: Debate, state: "PRIVATE" | "PUBLISHED", days: number) => seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
  VALUES ($1,$2,$3,$4,$5,2,$6,now() - make_interval(days => $7::integer),ledger.allocate_sequence())`,
  [randomUUID(), debate.root, debate.ref, state, randomUUID(), state === "PRIVATE" ? "COPIES_MAY_PERSIST_V1" : "PUBLIC_INDEXED_V1", days]]]);
const siteDeletes = async () => (await erasure.query<{ outcome: string; copy_id: string; failure_code: string | null }>(
  "SELECT * FROM erasure_held_copy.prepare_closed_copy_erasures(100)")).rows;
const copyOf = async (who: StoryEncryptedOwner, debate: Debate) => (await database.pool.query<{ copy_id: string }>(
  "SELECT copy_id FROM held_copy.copy WHERE owner_ref=$1 AND publication_ref=$2 AND deleted_at IS NULL", [who.ownerRef, debate.ref])).rows[0]?.copy_id ?? null;
/** A run of the person's kept as a stray of the page: reserved, then the page closed before its join. */
async function strayOf(who: StoryEncryptedOwner, debate: Debate): Promise<string> {
  const reserved = await reserve(who, debate, debate.root, "c9");
  expect(reserved.outcome).toBe("RESERVED");
  return reserved.runId;
}

describe("0267: the site deletes a copy closed for good for 30 days", () => {
  it("day 29 nothing; day 30 the copy, its digs, its strays and their keys are gone, through the site's own deletion, with no word of the check", async () => {
    const [ana, bo] = [await account(), await account()];
    const early = await publishedDebate(ana);
    const due = await publishedDebate(ana);
    const { run: earlyDig } = await reservedDig(bo, early);
    await finished(earlyDig);
    const { run: dig } = await reservedDig(bo, due);
    await finished(dig);
    await material(bo, dig);
    const strayRun = await strayOf(bo, due);
    await visibilityAgo(early, "PRIVATE", 29);
    await visibilityAgo(due, "PRIVATE", 31);
    const stray = await madeRun(bo, strayRun);
    const reservation = (await database.pool.query<{ reservation_id: string }>("SELECT reservation_id FROM held_copy.reservation WHERE run_id=$1", [strayRun])).rows[0]!.reservation_id;
    expect((await joinReserved(bo, reservation, stray)).outcome).toBe("STRAYED");
    await finished(stray);
    // The copy's read gives the closing day and the deletion day from the take-down's own moment.
    const closed = new Date(Date.now() - 31 * 24 * 60 * 60_000);
    expect((await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, due.ref)))?.delete_on)
      .toBe(new Date(closed.getTime() + 30 * 24 * 60 * 60_000).toISOString().slice(0, 10));
    // Day 29: nothing. Day 31: the copy goes, its rows by cascade at once, its runs marked as the site's.
    const earlyCopy = await copyOf(bo, early);
    const answered = await siteDeletes();
    expect(answered.filter((row) => row.copy_id === earlyCopy)).toEqual([]);
    expect(await copyOf(bo, early)).not.toBeNull();
    const dueCopy = answered.find((row) => row.outcome === "PREPARED");
    expect(dueCopy).toBeTruthy();
    expect(await copyOf(bo, due)).toBeNull();
    for (const table of ["held_copy.dig", "held_copy.stray", "held_copy.material", "held_copy.turn"]) {
      expect(await count(table, "owner_ref=$1 AND " + (table === "held_copy.stray" ? "publication_ref=$2" : "copy_id=$2"), [bo.ownerRef, table === "held_copy.stray" ? due.ref : dueCopy!.copy_id]), table).toBe(0);
    }
    expect((await database.pool.query("SELECT reason FROM identity.synthesis_check_erasure_binding WHERE run_id = ANY($1::uuid[]) ORDER BY run_id", [[dig, stray]])).rows)
      .toEqual([{ reason: "CLOSED_COPY" }, { reason: "CLOSED_COPY" }]);
    expect((await database.pool.query("SELECT reason, run_count FROM held_copy.site_deletion WHERE copy_id=$1", [dueCopy!.copy_id])).rows)
      .toEqual([{ reason: "SITE_CLOSED_FOR_GOOD", run_count: 2 }]);
    // Nothing of the check: neither run reads as removed by it, no removal notice and no statement of reasons for the person.
    for (const run of [dig, stray]) {
      expect((await database.pool.query<{ removed: boolean }>("SELECT serve.run_removed_by_synthesis_check($1) AS removed", [run])).rows[0]!.removed).toBe(false);
    }
    expect(await count("serve.synthesis_check_removal_notice", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    expect(await count("identity.moderation_statement", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    // The site's erasure loop finishes each run: its key destroyed, a tombstone, the site's audit row.
    const coordinator = new SynthesisCheckErasureCoordinator(new PostgresSynthesisCheckErasureRepository(erasure), runKeys, publicationCipher, () => undefined);
    await coordinator.reconcile(100);
    expect(await count("serve.private_run_erasure_tombstone", "run_id = ANY($1::uuid[])", [[dig, stray]])).toBe(2);
    expect(await runKeys.exists(dig)).toBe(false);
    expect(await runKeys.exists(stray)).toBe(false);
    for (const run of [dig, stray]) {
      expect((await database.pool.query<{ removed: boolean }>("SELECT serve.run_removed_by_synthesis_check($1) AS removed", [run])).rows[0]!.removed).toBe(false);
    }
    // The page and the list show nothing of it; a second pass finds nothing.
    expect(await asOwner(bo, () => api().readOwnPage(bo.ownerRef, due.ref))).toBeNull();
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))!.copies.map((line) => line.publication_ref)).toEqual([early.ref]);
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toEqual([]);
  }, 300_000);

  it("a page opened again on day 10 and closed again on day 20 counts its 30 days from the new closure", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await visibilityAgo(debate, "PRIVATE", 40);
    await visibilityAgo(debate, "PUBLISHED", 30);
    await visibilityAgo(debate, "PRIVATE", 20);
    const copy = (await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))!;
    expect(copy.delete_on).toBe(new Date(Date.now() + 10 * 24 * 60 * 60_000).toISOString().slice(0, 10));
    expect((await siteDeletes()).filter((row) => row.copy_id === copy.copy_id)).toEqual([]);
    expect(await copyOf(bo, debate)).toBe(copy.copy_id);
  }, 300_000);

  it("the person's own Delete on day 5 goes as today, and the site's pass later finds nothing; a busy run makes the site wait and try again", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await visibilityAgo(debate, "PRIVATE", 35);
    const grant = await deletionGrant(bo, run);
    expect((await eraseCopy(bo, debate, run, grant)).outcome).toBe("PREPARED");
    expect(await copyOf(bo, debate)).toBeNull();
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toEqual([]);
    expect(await count("held_copy.site_deletion", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    // Cy's copy of another closed page: its dig's run is held by other work, so the site's pass answers CONTENDED and changes nothing.
    const other = await publishedDebate(ana);
    const { run: busy } = await reservedDig(cy, other);
    await finished(busy);
    await visibilityAgo(other, "PRIVATE", 35);
    const holder = await database.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", [busy]);
      const copyId = (await copyOf(cy, other))!;
      expect((await siteDeletes()).find((row) => row.copy_id === copyId)).toMatchObject({ outcome: "CONTENDED" });
      expect(await copyOf(cy, other)).toBe(copyId);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect((await siteDeletes()).find((row) => row.outcome === "PREPARED")).toBeTruthy();
    expect(await copyOf(cy, other)).toBeNull();
  }, 300_000);

  it("the person's own Delete takes a stray whose run was taken up again by a new run, with both runs", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const strayRun = await strayOf(bo, debate);
    await TAKE_DOWN(debate);
    const stray = await madeRun(bo, strayRun);
    const reservation = (await database.pool.query<{ reservation_id: string }>("SELECT reservation_id FROM held_copy.reservation WHERE run_id=$1", [strayRun])).rows[0]!.reservation_id;
    expect((await joinReserved(bo, reservation, stray)).outcome).toBe("STRAYED");
    await finished(stray);
    // The stray's run was re-admitted: a new run of the person's takes its place.
    const again = await createEncryptedStoryRun(database.pool, bo, "Would winter ridership fill it?", undefined, { digRun: true });
    await seeded([["UPDATE identity.run_execution_binding SET readmitted_from_run_id=$2 WHERE run_id=$1", [again, stray]],
      ["INSERT INTO core.run_supersession (old_run_id, new_run_id, reason) VALUES ($1,$2,'READMITTED')", [stray, again]]]);
    await finished(again);
    const grant = await deletionGrant(bo, run);
    expect((await eraseCopy(bo, debate, run, grant)).outcome).toBe("PREPARED");
    expect(await count("core.run_content_attestation_secret", "run_id = ANY($1::uuid[])", [[run, stray, again]])).toBe(0);
    expect(await count("held_copy.stray", "owner_ref=$1", [bo.ownerRef])).toBe(0);
  }, 300_000);
});

describe("0267: what the step promises", () => {
  it("its sweep and its notice doors are the cross-account marker's alone, and the step applied again changes nothing", async () => {
    // (The API's system login carries the cross-account marker the runner's has, as for 0265's runner doors.)
    const bo = await account();
    await expect(asOwner(bo, () => request.query("SELECT held_copy.settle_copy_pages(1)"))).rejects.toMatchObject({ code: "42501" });
    for (const pool of [exporter, erasure]) {
      await expect(pool.query("SELECT held_copy.settle_copy_pages(1)")).rejects.toMatchObject({ code: "42501" });
    }
    expect((await runner.query("SELECT held_copy.settle_copy_pages(1) AS settled")).rows).toHaveLength(1);
    // The notice doors are the cross-account marker's too: no request login may claim or read a notice, nor the export and erasure logins;
    // no login may ask a helper.
    await expect(asOwner(bo, () => request.query("SELECT * FROM held_copy.claim_notices(1)"))).rejects.toMatchObject({ code: "42501" });
    for (const pool of [exporter, erasure]) {
      await expect(pool.query("SELECT * FROM held_copy.claim_notices(1)")).rejects.toMatchObject({ code: "42501" });
    }
    // The API's system login may: one claim at most here (the notices the cases above queued).
    expect((await sweep.query("SELECT * FROM held_copy.claim_notices(1)")).rows.length).toBeLessThanOrEqual(1);
    for (const pool of [runner, exporter, erasure]) {
      await expect(pool.query("SELECT held_copy.hidden_digs($1)", [randomUUID()])).rejects.toMatchObject({ code: "42501" });
    }
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0267_private_copy_after_a_review.sql'")).rows).toEqual([{ steps: 1 }]);
  }, 300_000);
});
