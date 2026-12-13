// tests/integration/private-copy-review-revision-0266.test.ts
// Migration 0266 on real PostgreSQL, on the product's own logins: a private copy's material is out of date by the page's review revision.
// A material read before a review step is out of date however the moments fall; a check that read the page before a step committed late
// still sees it; a row kept with no revision is judged by its moment; 0256's five-argument record_material is the API's no more; a turn one
// round left with no row and the next round failed for a reason of ours is ended with that round's own code. Debates and digs are made up.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek
} from "../../packages/crypto/src/index.js";
import { configureContentEncryption, contentCipherFor, createPool, encryptAttestedContentForRun, migrate, type Pool } from "@debateai/db";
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

describe("0266: out of date by revision, not by clock", () => {
  it("a material read before a review step is out of date however the moments fall; a row with no revision falls back to its moment; 0256's door is the API's no more", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    // The revision of the person's own dig's page, inside their own request only.
    expect(await asOwner(bo, () => api().readOwnTextRevision(bo.ownerRef, run))).toBe(0);
    expect(await asOwner(cy, () => api().readOwnTextRevision(cy.ownerRef, run))).toBeNull();
    await expect(api().readOwnTextRevision(bo.ownerRef, run)).rejects.toMatchObject({ code: "42501" });
    // The page is read at revision 0; a hidden report (revision 1) commits before the material is written, though its moment is taken late.
    const read = 0;
    await HIDE_REPORT(debate, 1);
    const materialId = randomUUID();
    const sealed = await seal(run, "held_copy.material", materialId, { page: "read before the review step" });
    expect(await asOwner(bo, () => api().recordMaterial(bo.ownerRef, materialId, run, sealed, read))).toBe("RECORDED");
    expect((await database.pool.query("SELECT read_at_revision FROM held_copy.material WHERE run_id=$1", [run])).rows).toEqual([{ read_at_revision: 0 }]);
    // By moment the material came after the review step; by revision it misses it: out of date.
    expect(await store().readNewestMaterial(run)).toMatchObject({ material_id: materialId, reviewed: true });
    // A review step whose moment is earlier than the check that read the page before it (it committed late) still counts.
    expect(await asOwner(bo, () => api().confirmMaterial(bo.ownerRef, run, materialId, 1))).toBe("CONFIRMED");
    expect(await store().readNewestMaterial(run)).toMatchObject({ reviewed: false });
    await seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,piece_kind,piece_id,actor_staff_id,operation_id,request_sha256,recorded_at)
      VALUES ($1,2,'HIDE_REPORT','REPORT',$2,$3,$4,$5, now() - interval '1 hour')`, [debate.ref, randomUUID(), randomUUID(), randomUUID(), "d".repeat(64)]]]);
    expect(await store().readNewestMaterial(run)).toMatchObject({ reviewed: true });
    // A row kept with no revision (none on any server) is judged by its moment, as before.
    const { run: older } = await reservedDig(bo, debate, debate.root, "c2");
    const olderId = randomUUID();
    const olderSealed = await seal(older, "held_copy.material", olderId, { page: "no revision" });
    await database.pool.query(`INSERT INTO held_copy.material (material_id, run_id, copy_id, owner_ref, content_ciphertext, content_attestation)
      SELECT $1, $2, dig.copy_id, dig.owner_ref, $3::jsonb, $4 FROM held_copy.dig AS dig WHERE dig.dig_run_id = $2`,
      [olderId, older, JSON.stringify(olderSealed.envelope), olderSealed.attestation]);
    expect(await store().readNewestMaterial(older)).toMatchObject({ material_id: olderId, reviewed: false });
    await HIDE_REPORT(debate, 3);
    expect(await store().readNewestMaterial(older)).toMatchObject({ material_id: olderId, reviewed: true });
    // 0256's five-argument door is no longer the request login's, and the new one wants the revision.
    await expect(asOwner(bo, () => request.query("SELECT held_copy.record_material($1,$2,$3,'{}'::jsonb,'\\x00'::bytea)", [bo.ownerRef, randomUUID(), older])))
      .rejects.toMatchObject({ code: "42501" });
    await expect(asOwner(bo, () => api().recordMaterial(bo.ownerRef, randomUUID(), older, olderSealed, null as never))).rejects.toMatchObject({ message: "HELD_COPY_INVALID" });
  }, 300_000);
});

describe("0266: a row belongs to the round it was written in", () => {
  it("a turn the first round left with no row, failed in the next round for a reason of ours: the close ends that round with our code, not WRITTEN or the page's", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const own = await ownRewrite(run, debate.root);
    // Round 0 takes the climb's turn and gives up with no row for it.
    const climb = randomUUID();
    expect(await store().takeTurn({ updateId: climb, runId: run, parentRunId: debate.root, positionRef: "a1", kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE",
      causeId: own, attempt: 1 })).toBe("TAKEN");
    expect(await store().recordEnd(run, "PARTLY", "HELD_COPY_DIG_GAVE_UP")).toBe("RECORDED");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("REOPENED");
    // Round 1 takes the same turn up again and fails it for a reason of ours.
    const turn = (await store().readTurn(climb))!;
    expect(await store().recordUpdate({ updateId: climb, basedOnKind: turn.base_kind, basedOnId: turn.base_id, outcome: "FAILED", failureCode: "PATH_REWRITE_TRANSPORT_DEATH",
      changed: null, fateBefore: "SET_ASIDE", fateAfter: null, writerLineage: null, checkerLineage: null, rounds: 0, artifactRefs: [], content: null })).toBe("RECORDED");
    const [{ taken, opened }] = (await database.pool.query<{ taken: boolean; opened: boolean }>(`SELECT turn.taken_at < reopen.reopened_at AS taken, written.recorded_at >= reopen.reopened_at AS opened
      FROM held_copy.turn AS turn JOIN held_copy.line_update AS written USING (update_id) JOIN held_copy.reopen AS reopen ON reopen.run_id = turn.run_id
      WHERE turn.update_id = $1`, [climb])).rows as [{ taken: boolean; opened: boolean }];
    expect({ taken, opened }).toEqual({ taken: true, opened: true });
    await TAKE_DOWN(debate);
    expect(await store().closeDig(run)).toEqual({ outcome: "CLOSED", failureCode: "PATH_REWRITE_TRANSPORT_DEATH", ended: "PARTLY" });
  }, 300_000);
});

describe("0266: what the step promises", () => {
  it("its two new doors are the person's own request's alone, and the step applied again changes nothing", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    for (const pool of [runner, exporter, erasure, sweep]) {
      await expect(pool.query("SELECT held_copy.read_own_text_revision($1,$2)", [bo.ownerRef, run])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT held_copy.record_material($1,$2,$3,'{}'::jsonb,'\\x00'::bytea,0)", [bo.ownerRef, randomUUID(), run])).rejects.toMatchObject({ code: "42501" });
    }
    await expect(runner.query("SELECT held_copy.dig_material_reviewed($1)", [run])).rejects.toMatchObject({ code: "42501" });
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0266_private_copy_review_revision.sql'")).rows).toEqual([{ steps: 1 }]);
    expect(await asOwner(bo, () => api().readOwnTextRevision(bo.ownerRef, run))).toBe(0);
  }, 300_000);
});
