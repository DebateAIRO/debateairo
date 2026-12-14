// tests/integration/private-copy-after-a-review-0269.test.ts
// Migration 0269 on real PostgreSQL, on the product's own logins: a private copy after a team review. The page text a copy keeps is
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
async function publicDig(who: StoryEncryptedOwner, debate: Debate, position = PATH): Promise<Readonly<{ run: string; pageRow: string; publicRef: string }>> {
  const run = await createEncryptedStoryRun(database.pool, who, "Would a night ferry pay?");
  const pageRow = randomUUID();
  const publicRef = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$4,$5,'ALLOWED',$6,clock_timestamp())`, [run, who.ownerRef, debate.ref, debate.root, PATH, randomUUID()]],
    [`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [pageRow, run, who.ownerRef, debate.root, position]],
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, pageRow, position, run, JSON.stringify(envelope)]],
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

/**
 * One pass of the mail loop over the notices of `debate`'s page, as the API's sender settles them: SENT for each notice to be sent (or the
 * outcome `send` names), WAIT or DROPPED as the read says. Other pages' notices claimed meanwhile are released with no try used.
 */
async function mailPass(debate: Debate, send: (kind: string) => "SENT" | "RETRY" = () => "SENT"): Promise<Record<string, string>> {
  const done: Record<string, string> = {};
  for (const claim of (await sweep.query<{ notice_id: string; claim_token: string }>("SELECT * FROM held_copy.claim_notices(100)")).rows) {
    const row = (await database.pool.query<{ kind: string; publication_ref: string }>("SELECT kind, publication_ref FROM held_copy.notice WHERE notice_id=$1",
      [claim.notice_id])).rows[0]!;
    const read = (await sweep.query<{ value: { wait?: true } | null }>("SELECT held_copy.read_notice($1::uuid,$2::uuid) AS value", [claim.notice_id, claim.claim_token])).rows[0]!.value;
    const outcome = row.publication_ref !== debate.ref || read?.wait === true ? "WAIT" : read === null ? "DROPPED" : send(row.kind);
    const settled = (await sweep.query<{ value: string | null }>("SELECT held_copy.complete_notice($1::uuid,$2::uuid,$3) AS value", [claim.notice_id, claim.claim_token, outcome])).rows[0]!.value;
    if (row.publication_ref === debate.ref) done[row.kind] = settled === "GAVE_UP" ? "GAVE_UP" : outcome;
  }
  return done;
}
/** The page's notices as they stand: kind, whether delivered, and why not sent. */
const sentOf = async (debate: Debate) => (await database.pool.query<{ kind: string; delivered: boolean; dropped_reason: string | null; attempts: number }>(
  "SELECT kind, delivered_at IS NOT NULL AS delivered, dropped_reason, attempts FROM held_copy.notice WHERE publication_ref=$1 ORDER BY created_at, kind", [debate.ref])).rows;
/** Every claimable notice of the page made due now (as if its wait were over). */
const dueNow = (debate: Debate) => seeded([["UPDATE held_copy.notice SET next_try_at = NULL WHERE publication_ref=$1", [debate.ref]]]);
const rowOff = async (debate: Debate, row: string, dig: string) => (await database.pool.query<{ off: boolean }>(
  "SELECT identity.public_review_row_off($1,$2,$3,(SELECT update_seq FROM identity.public_debate_update WHERE update_id=$2)) AS off", [debate.ref, row, dig])).rows[0]!.off;

describe("0269: the page text a copy keeps", () => {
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
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0, failures: [] });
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
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0, failures: [] });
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
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0, failures: [] });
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
    const told = (await database.pool.query<{ created_at: Date }>("SELECT created_at FROM held_copy.notice WHERE publication_ref=$1 AND kind='COPY_CLOSED'", [debate.ref])).rows[0]!.created_at;
    const due = new Date(told.getTime() + 30 * 24 * 60 * 60_000 + 12 * 60 * 60_000).toISOString().slice(0, 10);
    expect(await noticesOf(debate)).toEqual([{ owner_ref: bo.ownerRef, kind: "COPY_CLOSED", delete_on: due, hidden_count: null }]);
    const copy = (await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))!;
    expect(copy).toMatchObject({ state: "TAKEN_DOWN", delete_on: due, hidden_by_review: 0 });
    expect(new Date(copy.closed_at!).getTime()).toBe(seen!.closed_since.getTime());
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))!.copies[0]).toMatchObject({ delete_on: due });
    // Rows stay until the deletion: the copy, its dig, its line.
    expect(await count("held_copy.copy", "owner_ref=$1 AND deleted_at IS NULL", [bo.ownerRef])).toBe(1);
    expect(await settle()).toEqual({ pages: 0, dropped: 0, queued: 0, failures: [] });
    expect(await noticesOf(debate)).toHaveLength(1);
    // The closed notice is mailed. Public again before its deletion: nothing was deleted, its owner (told it was closed) is told it is open
    // again, and no day stands.
    expect(await mailPass(debate)).toEqual({ COPY_CLOSED: "SENT" });
    await PUBLISH_AGAIN(debate);
    expect(await settle()).toMatchObject({ pages: 1, queued: 1 });
    expect((await noticesOf(debate)).map((notice) => notice.kind)).toEqual(["COPY_CLOSED", "COPY_OPEN_AGAIN"]);
    expect(await mailPass(debate)).toEqual({ COPY_OPEN_AGAIN: "SENT" });
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).not.toHaveProperty("delete_on");
    expect(await count("held_copy.copy", "owner_ref=$1 AND deleted_at IS NULL", [bo.ownerRef])).toBe(1);
  }, 300_000);
});

describe("0269: a dig made on a part a review removed", () => {
  it("is hidden with everything it wrote and everything built on it; the copy shows the newest version not so built; it comes back when its row is put back", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    // Two public digs on the page before Bo's copy: P, then Q (a row after P's, which the rule takes off with P), both on another path of
    // the debate than the one Bo's own rows are built on, so only the digs made on them are hidden by being made there.
    const p = await publicDig(cy, debate, "b8");
    const q = await publicDig(cy, debate, "b8");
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
/** One pass of the site's deletion as the API runs it: calls until no candidate is left, each from the last candidate looked at. */
type SiteRow = { outcome: string; copy_id: string | null; failure_code: string | null; notice_id: string | null; notice_at: string | null };
async function siteDeletes(look = 200): Promise<SiteRow[]> {
  const all: SiteRow[] = [];
  let after: { at: string; id: string } | null = null;
  for (let call = 0; call < 50; call += 1) {
    const rows: SiteRow[] = (await erasure.query<SiteRow>(
      "SELECT * FROM erasure_held_copy.prepare_closed_copy_erasures($1,$2,$3)", [look, after?.at ?? null, after?.id ?? null])).rows;
    all.push(...rows);
    const looked: SiteRow[] = rows.filter((row: SiteRow) => row.notice_id !== null);
    if (looked.length === 0) break;
    after = { at: looked[looked.length - 1]!.notice_at!, id: looked[looked.length - 1]!.notice_id! };
  }
  return all;
}
/** The page's closed notices queued `days` ago: she was told then. */
const toldAgo = (debate: Debate, days: number) => seeded([["UPDATE held_copy.notice SET created_at = now() - make_interval(days => $2::integer) WHERE publication_ref=$1 AND kind='COPY_CLOSED'",
  [debate.ref, days]]]);
/** The page taken down `days` ago, its people told by the sweep, and that told moment moved back as far. */
const closedFor = async (debate: Debate, days: number) => { await visibilityAgo(debate, "PRIVATE", days); await settle(); await toldAgo(debate, days); };
/** D for a person told `days` ago: the UTC day of that moment plus 30 days and 12 hours. */
const dayFor = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000 + 30 * 24 * 60 * 60_000 + 12 * 60 * 60_000).toISOString().slice(0, 10);
const copyOf = async (who: StoryEncryptedOwner, debate: Debate) => (await database.pool.query<{ copy_id: string }>(
  "SELECT copy_id FROM held_copy.copy WHERE owner_ref=$1 AND publication_ref=$2 AND deleted_at IS NULL", [who.ownerRef, debate.ref])).rows[0]?.copy_id ?? null;
/** A run of the person's kept as a stray of the page: reserved, then the page closed before its join. */
async function strayOf(who: StoryEncryptedOwner, debate: Debate): Promise<string> {
  const reserved = await reserve(who, debate, debate.root, "c9");
  expect(reserved.outcome).toBe("RESERVED");
  return reserved.runId;
}

describe("0269: the site deletes a copy closed for good for 30 days", () => {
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
    await closedFor(early, 29);
    await closedFor(due, 31);
    const stray = await madeRun(bo, strayRun);
    const reservation = (await database.pool.query<{ reservation_id: string }>("SELECT reservation_id FROM held_copy.reservation WHERE run_id=$1", [strayRun])).rows[0]!.reservation_id;
    expect((await joinReserved(bo, reservation, stray)).outcome).toBe("STRAYED");
    await finished(stray);
    // The copy's read gives the deletion day from the moment she was told.
    expect((await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, due.ref)))?.delete_on).toBe(dayFor(31));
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

  it("a page opened again and closed again: its 30 days count from when she was told of the new closure, and none before she was told", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await visibilityAgo(debate, "PRIVATE", 40);
    await visibilityAgo(debate, "PUBLISHED", 30);
    await visibilityAgo(debate, "PRIVATE", 20);
    // Never told: no deletion day, never due, however long it has been closed.
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).not.toHaveProperty("delete_on");
    const liveCopy = await copyOf(bo, debate);
    expect((await siteDeletes()).filter((row) => row.copy_id === liveCopy)).toEqual([]);
    await settle();
    const copy = (await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))!;
    expect(copy.delete_on).toBe(dayFor(0));
    expect((await siteDeletes()).filter((row) => row.copy_id === copy.copy_id)).toEqual([]);
    expect(await copyOf(bo, debate)).toBe(copy.copy_id);
  }, 300_000);

  it("the person's own Delete on day 5 goes as today, and the site's pass later finds nothing; a busy run makes the site wait and try again", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await closedFor(debate, 35);
    const grant = await deletionGrant(bo, run);
    expect((await eraseCopy(bo, debate, run, grant)).outcome).toBe("PREPARED");
    expect(await copyOf(bo, debate)).toBeNull();
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toEqual([]);
    expect(await count("held_copy.site_deletion", "owner_ref=$1", [bo.ownerRef])).toBe(0);
    // Cy's copy of another closed page: its dig's run is held by other work, so the site's pass answers CONTENDED and changes nothing.
    const other = await publishedDebate(ana);
    const { run: busy } = await reservedDig(cy, other);
    await finished(busy);
    await closedFor(other, 35);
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

describe("0269: the site's deletion beside everything else", () => {
  it("a finish that stops half-way is picked up by the next pass, and nothing is shown of the copy meanwhile", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await closedFor(debate, 31);
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toHaveLength(1);
    // Marked, its key not yet destroyed: the copy is gone from every read, the run is not removed by the check.
    expect(await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref))).toBeNull();
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))!.copies).toEqual([]);
    expect(await count("serve.private_run_erasure_tombstone", "run_id=$1", [run])).toBe(0);
    // The first finish fails at the key; the next one ends it, and a third finds nothing.
    let failed = false;
    const flaky = new Proxy(runKeys, { get(target, name) {
      const value = Reflect.get(target, name) as unknown;
      if (name === "destroy" && typeof value === "function") {
        return async (runId: string, ...rest: unknown[]) => {
          if (runId === run && !failed) { failed = true; throw new Error("down"); }
          return (value as (...args: unknown[]) => unknown).call(target, runId, ...rest);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    } });
    await new SynthesisCheckErasureCoordinator(new PostgresSynthesisCheckErasureRepository(erasure), flaky, publicationCipher, () => undefined).reconcile(100).catch(() => undefined);
    expect(failed).toBe(true);
    expect(await count("serve.private_run_erasure_tombstone", "run_id=$1", [run])).toBe(0);
    const coordinator = new SynthesisCheckErasureCoordinator(new PostgresSynthesisCheckErasureRepository(erasure), runKeys, publicationCipher, () => undefined);
    await coordinator.reconcile(100);
    expect(await count("serve.private_run_erasure_tombstone", "run_id=$1", [run])).toBe(1);
    expect(await runKeys.exists(run)).toBe(false);
    await coordinator.reconcile(100);
    expect(await count("serve.private_run_erasure_tombstone", "run_id=$1", [run])).toBe(1);
  }, 300_000);

  it("the person's Delete and the site's pass at once: the site waits for nothing, leaves the copy to her Delete, and finds nothing after", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await closedFor(debate, 31);
    const copyId = (await copyOf(bo, debate))!;
    const grant = await deletionGrant(bo, run);
    const hers = await erasure.connect();
    try {
      await hers.query("BEGIN");
      expect((await hers.query<{ outcome: string }>("SELECT * FROM erasure_held_copy.prepare_copy_erasure($1,$2,$3,$4,$5,$6)",
        [debate.ref, run, bo.userId, bo.ownerRef, bo.sessionId, hashToken("step-up-grant", grant)])).rows[0]!.outcome).toBe("PREPARED");
      expect((await siteDeletes()).find((row) => row.copy_id === copyId)).toMatchObject({ outcome: "CONTENDED" });
      await hers.query("COMMIT");
      expect((await siteDeletes()).filter((row) => row.copy_id === copyId)).toEqual([]);

    } finally {
      await hers.query("ROLLBACK").catch(() => undefined);
      hers.release();
    }
    expect(await count("held_copy.site_deletion", "copy_id=$1", [copyId])).toBe(0);
    expect(await count("identity.synthesis_check_erasure_binding", "run_id=$1", [run])).toBe(0);
  }, 300_000);

  it("a publish of the debate under way when the site's pass looks: the copy is not touched (CONTENDED), and a page public again is not due", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await closedFor(debate, 31);
    const copyId = (await copyOf(bo, debate))!;
    const publishing = await database.pool.connect();
    try {
      await publishing.query("BEGIN");
      // What the author's Publish holds before it writes its visibility event.
      await publishing.query("SELECT 1 FROM core.run WHERE run_id=$1 FOR UPDATE", [debate.root]);
      expect((await siteDeletes()).find((row) => row.copy_id === copyId)).toMatchObject({ outcome: "CONTENDED" });
      expect(await count("identity.synthesis_check_erasure_binding", "run_id=$1", [run])).toBe(0);
    } finally {
      await publishing.query("ROLLBACK");
      publishing.release();
    }
    // The Publish lands: the page is public again, and the copy is no longer due.
    await PUBLISH_AGAIN(debate);
    // Its closed notice is history now: marked ended once, never looked at again.
    expect((await siteDeletes()).filter((row) => row.copy_id === copyId).map((row) => row.outcome)).toEqual(["ENDED"]);
    expect((await siteDeletes()).filter((row) => row.copy_id === copyId)).toEqual([]);
    expect(await copyOf(bo, debate)).toBe(copyId);
  }, 300_000);

  it("an account being closed is left to its own erasure; a closed notice never delivered does not hold the deletion back, and no mail is queued by it", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const { run: other } = await reservedDig(cy, debate);
    await finished(other);
    await settle();
    await visibilityAgo(debate, "PRIVATE", 31);
    await settle();
    await toldAgo(debate, 31);
    // Cy's closed notice failed twenty times.
    await seeded([["UPDATE held_copy.notice SET attempts = 20, failed_at = now(), dropped_reason = 'MAIL_FAILED' WHERE owner_ref=$1", [cy.ownerRef]]]);
    await seeded([["UPDATE identity.\"user\" SET state = 'suspended' WHERE owner_ref=$1", [bo.ownerRef]]]);
    try {
      const answered = await siteDeletes();
      expect(answered.find((row) => row.outcome === "ACCOUNT_CLOSING")).toBeTruthy();
      expect(await copyOf(bo, debate)).not.toBeNull();
      expect(answered.find((row) => row.outcome === "PREPARED")).toBeTruthy();
      expect(await copyOf(cy, debate)).toBeNull();
    } finally {
      await seeded([["UPDATE identity.\"user\" SET state = 'active' WHERE owner_ref=$1", [bo.ownerRef]]]);
    }
    // Her notices of the page are gone but the closed one, which stays marked done: no mail is queued by the deletion.
    expect(await count("held_copy.notice", "owner_ref=$1 AND (kind <> 'COPY_CLOSED' OR site_deleted_at IS NULL)", [cy.ownerRef])).toBe(0);
  }, 300_000);
});

describe("0269: notices, hiding and the sweep, rule by rule", () => {
  it("open again is never mailed to a person who was not told the copy was closed: both notices are dropped, each with its reason", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    await settle();
    await TAKE_DOWN(debate);
    await settle();
    await PUBLISH_AGAIN(debate);
    await settle();
    // The closed notice is no longer true and goes (it comes first); then the open-again, whose closed notice was never delivered, goes too.
    expect(await mailPass(debate)).toEqual({ COPY_CLOSED: "DROPPED", COPY_OPEN_AGAIN: "DROPPED" });
    expect(await sentOf(debate)).toEqual([{ kind: "COPY_CLOSED", delivered: false, dropped_reason: "OVERTAKEN", attempts: 0 },
      { kind: "COPY_OPEN_AGAIN", delivered: false, dropped_reason: "CLOSED_NOT_TOLD", attempts: 0 }]);
  }, 300_000);

  it("a public dig only held back while a review ran hides nothing; a dig on a removed part is refused by every writing door, ends as reviewed with no retry used, and can be tried again once put back", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const p = await publicDig(cy, debate);
    const q = await publicDig(cy, debate);
    const { run } = await reservedDig(bo, debate, q.run, PATH, q.publicRef);
    await material(bo, run);
    await settle();
    // A HIDE as 0150 writes it for an allowed public dig still climbing: detached, then the page public again with nothing changed.
    await HIDE(debate, 1);
    await seeded([["INSERT INTO identity.public_review_detached (dig_run_id, publication_ref, revision) VALUES ($1,$2,1)", [q.run, debate.ref]]]);
    await REPUBLISH(debate, 2);
    expect(await rowOff(debate, q.pageRow, q.run)).toBe(false);
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 0, changed_by_review: false });
    expect(await settle()).toMatchObject({ dropped: 0, queued: 0 });
    expect(await store().readNewestMaterial(run)).toMatchObject({ reviewed: false });
    // P is taken out by a review, and with it Q's row after it: Bo's dig on Q is hidden, and nothing it would write is taken.
    await reviewStep(debate, 3, "REMOVE_DIG", "DIG", p.run);
    expect(await rowOff(debate, q.pageRow, q.run)).toBe(true);
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 1 });
    expect(await store().takeTurn({ ...turnOf(run), parentRunId: q.run })).toBe("REVIEWED");
    expect((await store().recordAnswer({ updateId: randomUUID(), runId: run, basedOnUpdateId: null, triggerId: randomUUID(), outcome: "READY", failureCode: null,
      writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: await seal(run, "held_copy.answer", randomUUID(), { answer: "An answer." }) })).outcome)
      .toBe("REVIEWED");
    expect(await store().closeDig(run)).toMatchObject({ outcome: "CLOSED", failureCode: "HELD_COPY_PAGE_REVIEWED" });
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("HIDDEN_BY_REVIEW");
    // The runner's and the API's read of the dig says it is hidden (no direct read of its run serves it meanwhile).
    expect(await store().readDig(run)).toMatchObject({ hidden_by_review: true });
    // Put back: no longer hidden, and Try again is offered (its old material is out of date, so it is read again).
    await reviewStep(debate, 4, "PUT_BACK", "UPDATE", q.pageRow);
    expect(await store().readDig(run)).toMatchObject({ hidden_by_review: false });
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).not.toBe("HIDDEN_BY_REVIEW");
  }, 300_000);

  it("Start refuses a public row the page's rule took off before anything is reserved", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const p = await publicDig(cy, debate);
    const q = await publicDig(cy, debate);
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", p.run);
    expect(await rowOff(debate, q.pageRow, q.run)).toBe(true);
    expect((await reserve(bo, debate, q.run, PATH, q.publicRef)).outcome).toBe("PARENT_UNKNOWN");
    expect(await count("held_copy.reservation", "owner_ref=$1", [bo.ownerRef])).toBe(0);
  }, 300_000);

  it("the copy's notices go with it, by the person's Delete as by any other", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await material(bo, run);
    await settle();
    await TAKE_DOWN(debate);
    await settle();
    expect(await count("held_copy.notice", "owner_ref=$1", [bo.ownerRef])).toBe(1);
    const grant = await deletionGrant(bo, run);
    expect((await eraseCopy(bo, debate, run, grant)).outcome).toBe("PREPARED");
    expect(await count("held_copy.notice", "owner_ref=$1", [bo.ownerRef])).toBe(0);
  }, 300_000);

  it("the sweep's owed read skips settled pages, and a page that throws is rolled back alone while the pages after it settle", async () => {
    const [ana, bo] = [await account(), await account()];
    const [first, second] = [await publishedDebate(ana), await publishedDebate(ana)];
    await reservedDig(bo, first);
    await reservedDig(bo, second);
    await settle();
    expect((await database.pool.query<{ owed: boolean }>("SELECT bool_or(held_copy.page_owed(publication_ref)) AS owed FROM held_copy.copy WHERE deleted_at IS NULL")).rows[0]!.owed).toBe(false);
    await TAKE_DOWN(first);
    await TAKE_DOWN(second);
    const [failing] = [first, second].sort((a, b) => a.ref.localeCompare(b.ref));
    await database.pool.query(`CREATE OR REPLACE FUNCTION public.refuse_0269() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.publication_ref = '${failing!.ref}'::uuid THEN RAISE EXCEPTION USING MESSAGE = 'SETTLE_PROBE_0269'; END IF; RETURN NEW; END $$`);
    await database.pool.query("CREATE TRIGGER refuse_0269 BEFORE INSERT ON held_copy.page_seen FOR EACH ROW EXECUTE FUNCTION public.refuse_0269()");
    try {
      const settled = await settle() as unknown as { failures: string[] };
      expect(settled.failures).toEqual(["SETTLE_PROBE_0269"]);
    } finally {
      await database.pool.query("DROP TRIGGER refuse_0269 ON held_copy.page_seen");
      await database.pool.query("DROP FUNCTION public.refuse_0269()");
    }
    const other = failing === first ? second : first;
    expect(await count("held_copy.page_seen", "publication_ref=$1 AND closed", [other.ref])).toBe(1);
    expect(await count("held_copy.page_seen", "publication_ref=$1 AND closed", [failing!.ref])).toBe(0);
    expect(await settle()).toMatchObject({ pages: 1, failures: [] });
  }, 300_000);

  it("a notice waits with no try used while a new review is open, is sent when it ends still due and dropped when overtaken; a failed send waits longer each time and its last try is logged", async () => {
    const [ana, bo] = [await account(), await account()];
    const [kept, closed] = [await publishedDebate(ana), await publishedDebate(ana)];
    for (const debate of [kept, closed]) {
      const { run } = await reservedDig(bo, debate);
      await material(bo, run);
      await settle();
      await HIDE(debate, 1);
      await HIDE_REPORT(debate, 2);
      await REPUBLISH(debate, 3);
      await settle();
      // A new review opens before the mail is sent: the notice is not even claimed until it ends.
      await HIDE(debate, 4);
      expect(await mailPass(debate)).toEqual({});
      expect(await sentOf(debate)).toEqual([{ kind: "COPY_PART_CHANGED", delivered: false, dropped_reason: null, attempts: 0 }]);
    }
    await dueNow(kept);
    await dueNow(closed);
    // One review ends with the page public: still due, sent. The other ends closed for good: overtaken by the closed notice.
    await REPUBLISH(kept, 5);
    await DECIDE(closed, 5);
    await settle();
    expect(await mailPass(kept, () => "RETRY")).toEqual({ COPY_PART_CHANGED: "RETRY" });
    expect((await database.pool.query<{ wait: boolean }>("SELECT next_try_at > now() + interval '50 seconds' AS wait FROM held_copy.notice WHERE publication_ref=$1", [kept.ref])).rows[0]!.wait).toBe(true);
    await seeded([["UPDATE held_copy.notice SET attempts = 19, next_try_at = NULL WHERE publication_ref=$1", [kept.ref]]]);
    expect(await mailPass(kept, () => "RETRY")).toEqual({ COPY_PART_CHANGED: "GAVE_UP" });
    expect(await sentOf(kept)).toEqual([{ kind: "COPY_PART_CHANGED", delivered: false, dropped_reason: "MAIL_FAILED", attempts: 20 }]);
    await dueNow(closed);
    expect(await mailPass(closed)).toEqual({ COPY_PART_CHANGED: "DROPPED", COPY_CLOSED: "SENT" });
    expect((await sentOf(closed)).find((notice) => notice.kind === "COPY_PART_CHANGED")).toMatchObject({ dropped_reason: "OVERTAKEN" });
  }, 300_000);

  it("text stale against an ended review goes even while a later review is open; nobody is told until that one ends", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    await settle();
    await HIDE(debate, 1);
    await HIDE_REPORT(debate, 2);
    await REPUBLISH(debate, 3);
    await HIDE(debate, 4);
    expect(await settle()).toMatchObject({ pages: 1, dropped: 1, queued: 0 });
    expect(await count("held_copy.material", "run_id=$1", [run])).toBe(0);
    await REPUBLISH(debate, 5);
    expect(await settle()).toMatchObject({ pages: 1, dropped: 0, queued: 1 });
    expect((await noticesOf(debate)).map((notice) => notice.kind)).toEqual(["COPY_PART_CHANGED"]);
  }, 300_000);

  it("closed, opened and closed again between two passes: one closed notice, for the newest closure, its 30 days from when she is told", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    await reservedDig(bo, debate);
    await settle();
    await visibilityAgo(debate, "PRIVATE", 20);
    await visibilityAgo(debate, "PUBLISHED", 15);
    await visibilityAgo(debate, "PRIVATE", 10);
    await settle();
    // Its deletion day counts from now, when she is told.
    expect(await noticesOf(debate)).toEqual([{ owner_ref: bo.ownerRef, kind: "COPY_CLOSED", delete_on: dayFor(0), hidden_count: null }]);
  }, 300_000);

  it("a review that changed text and closed the page, then a reopen: the person is told it is open again and that part changed", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    await settle();
    await HIDE(debate, 1);
    await HIDE_REPORT(debate, 2);
    await DECIDE(debate, 3);
    await settle();
    expect(await mailPass(debate)).toEqual({ COPY_CLOSED: "SENT" });
    await REPUBLISH(debate, 4);
    expect(await stateOf(debate)).toBe("OPEN");
    await settle();
    expect((await noticesOf(debate)).map((notice) => notice.kind)).toEqual(["COPY_CLOSED", "COPY_OPEN_AGAIN", "COPY_PART_CHANGED"]);
    expect(await mailPass(debate)).toEqual({ COPY_OPEN_AGAIN: "SENT", COPY_PART_CHANGED: "SENT" });
  }, 300_000);

  it("a dig whose own rewrite was built on a row a review hid is hidden itself, and its climb caused by that rewrite goes with it", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const p = await publicDig(cy, debate);
    // Bo's dig on P climbs onto the debate's line; Bo's dig on the debate itself writes its row on that climb.
    const { run: d1 } = await reservedDig(bo, debate, p.run, PATH, p.publicRef);
    const r1 = await ownRewrite(d1, p.run);
    await climbRow(d1, debate.root, r1);
    const { run: d2 } = await reservedDig(bo, debate);
    const r2 = await ownRewrite(d2, debate.root);
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", p.run);
    // d2's own rewrite was built on d1's climb: d2 is a hidden dig too, counted, refused by the doors and by Try again, not served.
    const copy = (await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))!;
    expect(copy.hidden_by_review).toBe(2);
    expect(JSON.stringify(copy.line)).not.toContain(r2);
    expect(await store().readDig(d2)).toMatchObject({ hidden_by_review: true });
    expect(await store().takeTurn({ updateId: randomUUID(), runId: d2, parentRunId: debate.root, positionRef: PATH, kind: "CLIMB", climbStep: 1,
      causeKind: "PATH_UPDATE", causeId: r2, attempt: 1 })).toBe("REVIEWED");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, d2))).toBe("HIDDEN_BY_REVIEW");
  }, 300_000);
});

/** A public main-answer row written by the public dig `run` on `debate`'s page (the next update). */
async function publicAnswer(run: string, debate: Debate): Promise<string> {
  const updateId = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([[`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
    VALUES ($1,$2,$3,'MAIN_ANSWER',NULL,$4,$5::jsonb)`, [debate.ref, seq, updateId, run, JSON.stringify(envelope)]]]);
  return updateId;
}
const shownOf = async (who: StoryEncryptedOwner, debate: Debate) => JSON.stringify(await asOwner(who, () => api().readOwnCopy(who.ownerRef, debate.ref)));

describe("0269: a row of hers built on a public row a review took off", () => {
  it("Dan's dig changed the path Ana dug on: once it is removed her dig is hidden with what grew from it; her dig on another path, and a new dig after the removal, stay shown", async () => {
    const [author, dan, ana] = [await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    // Dan's public dig rewrote the debate's path at PATH ("Air quality") and wrote the public main answer.
    const danDig = await publicDig(dan, debate);
    await publicAnswer(danDig.run, debate);
    // Ana's copy: a dig on that path, built on Dan's version, and a climb caused by it; a dig on another path, which writes no answer.
    const { run: onAir } = await reservedDig(ana, debate);
    const rewrite = await ownRewrite(onAir, debate.root);
    const { run: elsewhere } = await reservedDig(ana, debate, debate.root, "b2");
    const other = await ownRewrite(elsewhere, debate.root, "b2");
    expect((await database.pool.query("SELECT page_base_id FROM held_copy.line_update WHERE update_id = ANY($1::uuid[]) ORDER BY update_id = $2 DESC", [[rewrite, other], rewrite])).rows)
      .toEqual([{ page_base_id: danDig.pageRow }, { page_base_id: null }]);
    expect(await asOwner(ana, () => api().readOwnCopy(ana.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 0 });
    // The team removes Dan's dig.
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", danDig.run);
    expect(await asOwner(ana, () => api().readOwnCopy(ana.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 1 });
    expect(await shownOf(ana, debate)).not.toContain(rewrite);
    expect(await shownOf(ana, debate)).toContain(other);
    expect(await store().readDig(onAir)).toMatchObject({ hidden_by_review: true });
    expect(await store().readDig(elsewhere)).toMatchObject({ hidden_by_review: false });
    // A new dig on the same path after the removal is built on the page as it is now (no public row of Dan's), and stays shown.
    const { run: later } = await reservedDig(ana, debate);
    const fresh = await ownRewrite(later, debate.root);
    expect((await database.pool.query("SELECT page_base_id FROM held_copy.line_update WHERE update_id=$1", [fresh])).rows).toEqual([{ page_base_id: null }]);
    expect(await shownOf(ana, debate)).toContain(fresh);
    expect(await asOwner(ana, () => api().readOwnCopy(ana.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 1 });
  }, 300_000);

  it("a main-answer version built on the public answer a removed dig wrote hides its dig, and a version built on it goes too", async () => {
    const [author, dan, ana] = [await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const danDig = await publicDig(dan, debate);
    const danAnswer = await publicAnswer(danDig.run, debate);
    const { run } = await reservedDig(ana, debate, debate.root, "b2");
    const row = await ownRewrite(run, debate.root, "b2");
    const first = await answerOf(run, row, null);
    expect((await database.pool.query("SELECT page_base_id FROM held_copy.answer WHERE update_id=$1", [first])).rows).toEqual([{ page_base_id: danAnswer }]);
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", danDig.run);
    expect(await asOwner(ana, () => api().readOwnCopy(ana.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 1, answers: [] });
  }, 300_000);

  it("a row the rule took off after a removed dig hides the dig built on it, and putting that row back shows it again", async () => {
    const [author, dan, cy, ana] = [await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const p = await publicDig(dan, debate);
    const q = await publicDig(cy, debate);
    const { run } = await reservedDig(ana, debate);
    const rewrite = await ownRewrite(run, debate.root);
    expect((await database.pool.query("SELECT page_base_id FROM held_copy.line_update WHERE update_id=$1", [rewrite])).rows).toEqual([{ page_base_id: q.pageRow }]);
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", p.run);
    expect(await asOwner(ana, () => api().readOwnCopy(ana.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 1 });
    await reviewStep(debate, 2, "PUT_BACK", "UPDATE", q.pageRow);
    expect(await asOwner(ana, () => api().readOwnCopy(ana.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 0 });
    expect(await shownOf(ana, debate)).toContain(rewrite);
  }, 300_000);
});

/** A public row of `dig` on `debate`'s page at `position`, its turn written on `parent`'s path there (a rewrite of that path). */
async function publicRewrite(who: StoryEncryptedOwner, debate: Debate, dig: string, parent: string, position: string, withTurn = true): Promise<string> {
  const row = randomUUID();
  const envelope = { v: "1", keyId: `publication-snapshot:${debate.ref}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" };
  const seq = Number((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.public_debate_update WHERE publication_ref=$1", [debate.ref])).rows[0]!.n) + 1;
  await seeded([
    [`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,check_ref,checked_at)
      VALUES ($1,$2,$3,$4,$5,$6,'ALLOWED',$7,clock_timestamp()) ON CONFLICT DO NOTHING`, [dig, who.ownerRef, debate.ref, debate.root, parent, position, randomUUID()]],
    ...(withTurn ? [[`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [row, dig, who.ownerRef, parent, position]] as const] : []),
    [`INSERT INTO identity.public_debate_update (publication_ref,update_seq,update_id,kind,position_ref,dig_run_id,content_ciphertext)
      VALUES ($1,$2,$3,'PATH',$4,$5,$6::jsonb)`, [debate.ref, seq, row, position, dig, JSON.stringify(envelope)]],
    ["INSERT INTO identity.public_update_ref (update_id, public_ref) VALUES ($1,$2)", [row, randomUUID()]]]);
  return row;
}
const baseOf = async (update: string) => (await database.pool.query<{ page_base_id: string | null }>("SELECT page_base_id FROM held_copy.line_update WHERE update_id=$1", [update])).rows[0]!.page_base_id;
const decisionAgo = (debate: Debate, revision: number, days: number) => seeded([[`INSERT INTO identity.moderation_decision (publication_ref,revision,grounds,source,facts_sha256,facts_ciphertext,
  facts_deleted_at,actor_staff_id,operation_id,request_sha256,recorded_at) VALUES ($1,$2,ARRAY['PERSONAL_DATA'],'OWN_INITIATIVE',$3,NULL,now(),$4,$5,$3,now() - make_interval(days => $6::integer))`,
  [debate.ref, revision, "c".repeat(64), randomUUID(), randomUUID(), days]]]);
const hideAgo = (debate: Debate, revision: number, action: string, days: number) => seeded([[`INSERT INTO identity.public_review_event (publication_ref,revision,action,actor_staff_id,operation_id,request_sha256,recorded_at)
  VALUES ($1,$2,$3,$4,$5,$6,now() - make_interval(days => $7::integer))`, [debate.ref, revision, action, randomUUID(), randomUUID(), "a".repeat(64), days]]]);

describe("0269: which public row a copy row was built on, path by path", () => {
  it("a dig's own path, a sub-dig's rewrite of it (hidden once that sub-dig is removed), and a public row newer than the copy, which never counts", async () => {
    const [author, dan, eve, bo, cy] = [await account(), await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const d = await publicDig(dan, debate, "d0");
    // Dan's own row on his own new path d1; then Eve's dig rewrites that path.
    // (Its own new path's row, which the page holds under Dan's dig.)
    const dOwn = await publicRewrite(dan, debate, d.run, debate.root, "d1", false);
    const e = await createEncryptedStoryRun(database.pool, eve, "Would a night ferry pay at d1?");
    const eRow = await publicRewrite(eve, debate, e, d.run, "d1");
    // Bo's dig on Dan's path d1 is built on Eve's rewrite (what the page shows there); Cy's dig on Dan's path d2, which nobody rewrote, on nothing public.
    const { run: onD1 } = await reservedDig(bo, debate, d.run, "d1", d.publicRef);
    const r1 = await ownRewrite(onD1, d.run, "d1");
    expect(await baseOf(r1)).toBe(eRow);
    const { run: onOwn } = await reservedDig(cy, debate, d.run, "d1", d.publicRef);
    // A public row written after Cy's copy was made never counts: Cy's row is still built on Eve's.
    await publicRewrite(eve, debate, await createEncryptedStoryRun(database.pool, eve, "Would a later ferry pay at d1?"), d.run, "d1");
    expect(await baseOf(await ownRewrite(onOwn, d.run, "d1"))).toBe(eRow);
    expect(dOwn).not.toBe(eRow);
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", e);
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 1 });
    expect(JSON.stringify((await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))!.line)).not.toContain(r1);
  }, 300_000);

  it("two public rows on one path: the newer removed hides a row built on it; a row built on the older, before the newer existed, stays", async () => {
    const [author, dan, eve, bo, cy] = [await account(), await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const older = await publicDig(dan, debate);
    const { run: early } = await reservedDig(cy, debate);
    const onOlder = await ownRewrite(early, debate.root);
    expect(await baseOf(onOlder)).toBe(older.pageRow);
    const newer = await publicDig(eve, debate);
    const { run: late } = await reservedDig(bo, debate);
    const onNewer = await ownRewrite(late, debate.root);
    expect(await baseOf(onNewer)).toBe(newer.pageRow);
    await reviewStep(debate, 1, "REMOVE_DIG", "DIG", newer.run);
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 1 });
    expect(await asOwner(cy, () => api().readOwnCopy(cy.ownerRef, debate.ref))).toMatchObject({ hidden_by_review: 0 });
  }, 300_000);
});

describe("0269: the site deletes only what it told the person about, 30 days after", () => {
  it("the due moment: D is the UTC day of the told moment plus 30 days and 12 hours, due at 12:00 UTC on D, in any session time zone", async () => {
    const client = await database.pool.connect();
    try {
      await client.query("SET TIME ZONE 'Pacific/Kiritimati'");
      const edge = (await client.query<{ d1: string; due1: Date; d2: string; due2: Date }>(`SELECT held_copy.copy_delete_on('2026-01-01T11:59:59Z') AS d1,
        held_copy.copy_due_at('2026-01-01T11:59:59Z') AS due1, held_copy.copy_delete_on('2026-01-01T12:00:00Z') AS d2, held_copy.copy_due_at('2026-01-01T12:00:00Z') AS due2`)).rows[0]!;
      expect(edge).toMatchObject({ d1: "2026-01-31", d2: "2026-02-01" });
      expect(edge.due1.toISOString()).toBe("2026-01-31T12:00:00.000Z");
      expect(edge.due2.toISOString()).toBe("2026-02-01T12:00:00.000Z");
    } finally {
      await client.query("RESET TIME ZONE");
      client.release();
    }
    // One second before the due moment nothing; at it, gone.
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await visibilityAgo(debate, "PRIVATE", 40);
    await settle();
    const toldFor = (offsetMs: number) => seeded([[`UPDATE held_copy.notice SET created_at = (SELECT t FROM (SELECT now() + make_interval(secs => $2::double precision / 1000)
      - interval '30 days 12 hours' AS base) AS b, LATERAL (SELECT (((date_trunc('day', b.base AT TIME ZONE 'UTC') + interval '12 hours') AT TIME ZONE 'UTC')) AS t) AS x)
      WHERE publication_ref=$1 AND kind='COPY_CLOSED'`, [debate.ref, offsetMs]]]);
    await toldFor(2_000);
    const told = (await database.pool.query<{ due: Date }>("SELECT held_copy.copy_due_at(created_at) AS due FROM held_copy.notice WHERE publication_ref=$1 AND kind='COPY_CLOSED'", [debate.ref])).rows[0]!.due;
    expect(told.getTime()).toBeGreaterThan(Date.now());
    expect(told.getTime() - Date.now()).toBeLessThan(25 * 60 * 60_000);
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED" && row.copy_id === null)).toEqual([]);
    expect(await copyOf(bo, debate)).not.toBeNull();
    await seeded([["UPDATE held_copy.notice SET created_at = created_at - interval '1 day' WHERE publication_ref=$1 AND kind='COPY_CLOSED'", [debate.ref]]]);
    expect((await siteDeletes()).some((row) => row.outcome === "PREPARED")).toBe(true);
    expect(await copyOf(bo, debate)).toBeNull();
  }, 300_000);

  it("a closure by the team's decision: deleted 30 days after she was told; a take-down inside the same stretch moves nothing and sends no second mail", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await settle();
    await hideAgo(debate, 1, "HIDE", 40);
    await decisionAgo(debate, 1, 35);
    await settle();
    await visibilityAgo(debate, "PRIVATE", 1);
    await settle();
    expect((await noticesOf(debate)).map((notice) => notice.kind)).toEqual(["COPY_CLOSED"]);
    await toldAgo(debate, 31);
    expect((await siteDeletes()).some((row) => row.outcome === "PREPARED")).toBe(true);
    expect(await copyOf(bo, debate)).toBeNull();
  }, 300_000);

  it("a person with only a stray, or only a reserved run that never joined, is told and deleted like a copy owner", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const strayRun = await strayOf(bo, debate);
    const waiting = await reserve(cy, debate, debate.root, "c8");
    expect(waiting.outcome).toBe("RESERVED");
    await visibilityAgo(debate, "PRIVATE", 60);
    const stray = await madeRun(bo, strayRun);
    const reservation = (await database.pool.query<{ reservation_id: string }>("SELECT reservation_id FROM held_copy.reservation WHERE run_id=$1", [strayRun])).rows[0]!.reservation_id;
    expect((await joinReserved(bo, reservation, stray)).outcome).toBe("STRAYED");
    await finished(stray);
    const reserved = await madeRun(cy, waiting.runId);
    await finished(reserved);
    // Reserved over an hour ago (a younger reservation may still be joining, and holds its deletion back).
    await seeded([["UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE run_id=$1", [waiting.runId]]]);
    expect(await count("held_copy.copy", "publication_ref=$1", [debate.ref])).toBe(0);
    await settle();
    expect((await noticesOf(debate)).map((notice) => [notice.owner_ref, notice.kind]).sort()).toEqual([[bo.ownerRef, "COPY_CLOSED"], [cy.ownerRef, "COPY_CLOSED"]].sort());
    await toldAgo(debate, 31);
    // Her page and her list give the closing day and the deletion day, by person and page, though she keeps no copy there.
    const page = (await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))! as unknown as { closed_at?: string; delete_on?: string; copy: unknown };
    expect(page.copy).toBeNull();
    expect(page).toMatchObject({ delete_on: dayFor(31) });
    expect(page.closed_at).toBeTruthy();
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))!.copies.find((entry) => entry.publication_ref === debate.ref)).toMatchObject({ delete_on: dayFor(31) });
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toHaveLength(2);
    expect(await count("core.run_content_attestation_secret", "run_id = ANY($1::uuid[])", [[stray, reserved]])).toBe(0);
    // Their closed notices stay, marked done: neither is told of this closure again.
    expect(await count("held_copy.notice", "publication_ref=$1 AND site_deleted_at IS NULL", [debate.ref])).toBe(0);
    expect((await database.pool.query("SELECT copy_id, run_count FROM held_copy.site_deletion WHERE publication_ref=$1 ORDER BY owner_ref", [debate.ref])).rows)
      .toEqual([{ copy_id: null, run_count: 1 }, { copy_id: null, run_count: 1 }]);
  }, 300_000);

  it("after the site's deletion she is never told of the same closure again: a run of hers that turns up later is taken at once, with no new mail and no new 30 days; one the run set cannot take is refused with its code, not deleted over and over", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const later = await reserve(bo, debate, debate.root, "c6");
    expect(later.outcome).toBe("RESERVED");
    const { run: cyRun } = await reservedDig(cy, debate);
    await finished(cyRun);
    await closedFor(debate, 31);
    // (Reserved over an hour ago: a younger reservation may still be joining, and holds its deletion back.)
    await seeded([["UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE owner_ref=$1", [bo.ownerRef]]]);
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toHaveLength(2);
    expect(await copyOf(bo, debate)).toBeNull();
    // Her reserved run is made only now, after the deletion, and kept as a stray.
    const stray = await madeRun(bo, later.runId);
    expect((await joinReserved(bo, later.reservationId!, stray)).outcome).toBe("STRAYED");
    await finished(stray);
    await seeded([["UPDATE held_copy.reservation SET reserved_at = now() - interval '2 hours' WHERE owner_ref=$1", [bo.ownerRef]]]);
    await settle();
    const closedOf = async (who: StoryEncryptedOwner) => count("held_copy.notice", "owner_ref=$1 AND kind='COPY_CLOSED'", [who.ownerRef]);
    expect(await closedOf(bo)).toBe(1);
    expect((await siteDeletes()).filter((row) => row.outcome === "PREPARED")).toHaveLength(1);
    expect(await count("core.run_content_attestation_secret", "run_id=$1", [stray])).toBe(0);
    await settle();
    expect(await closedOf(bo)).toBe(1);
    // Cy's next run on the page changes hands, so the run set cannot take it: refused with its code, nothing deleted, and no loop.
    const kept = await createEncryptedStoryRun(database.pool, cy, "Would a ferry pay later?", undefined, { digRun: true });
    await seeded([[`INSERT INTO held_copy.stray (run_id, owner_ref, publication_ref, reason, recorded_at) VALUES ($1,$2,$3,'PAGE_TAKEN_DOWN',now())`, [kept, cy.ownerRef, debate.ref]],
      ["INSERT INTO core.run_ownership_event (run_id, owner_ref, at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [kept, randomUUID()]]]);
    await settle();
    expect(await closedOf(cy)).toBe(1);
    // Since 0271 a run the deletion cannot take is noted the first time it is found (the pass then takes nothing and writes no record),
    // and brings her notice back no more.
    const cyCopy = (await database.pool.query<{ notice_id: string }>("SELECT notice_id FROM held_copy.notice WHERE owner_ref=$1 AND kind='COPY_CLOSED'", [cy.ownerRef])).rows;
    const mine = (rows: SiteRow[]) => rows.filter((row) => cyCopy.some((notice) => notice.notice_id === row.notice_id) && row.outcome !== "NOT_DUE");
    expect(mine(await siteDeletes()).map((row) => row.outcome)).toEqual(["GONE"]);
    await settle();
    expect(mine(await siteDeletes())).toEqual([]);
    expect(await count("held_copy.stray", "run_id=$1", [kept])).toBe(1);
    expect(await count("held_copy.site_deletion", "owner_ref=$1", [cy.ownerRef])).toBe(1);
  }, 300_000);

  it("a team decision lifted while a take-down holds keeps the first start: one closure, one mail, one day; a page that throws goes behind the others", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await settle();
    await hideAgo(debate, 1, "HIDE", 40);
    await decisionAgo(debate, 1, 35);
    await settle();
    const first = (await noticesOf(debate)).filter((notice) => notice.kind === "COPY_CLOSED");
    expect(first).toHaveLength(1);
    await visibilityAgo(debate, "PRIVATE", 20);
    await hideAgo(debate, 2, "REPUBLISH", 10);
    expect(await stateOf(debate)).toBe("TAKEN_DOWN");
    await settle();
    expect((await noticesOf(debate)).filter((notice) => notice.kind === "COPY_CLOSED")).toEqual(first);
    expect(await count("held_copy.notice", "publication_ref=$1 AND kind='COPY_CLOSED' AND ended_at IS NULL", [debate.ref])).toBe(1);
  }, 300_000);

  it("the runner's sweep takes the page looked at longest ago first, so a page that throws every time keeps no other waiting", async () => {
    const [ana, bo] = [await account(), await account()];
    const [first, second] = [await publishedDebate(ana), await publishedDebate(ana)];
    await reservedDig(bo, first);
    await reservedDig(bo, second);
    await settle();
    await TAKE_DOWN(first);
    await TAKE_DOWN(second);
    await database.pool.query(`CREATE OR REPLACE FUNCTION public.refuse_page_0269() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.publication_ref = '${first.ref}'::uuid THEN RAISE EXCEPTION USING MESSAGE = 'SETTLE_PROBE_0269'; END IF; RETURN NEW; END $$`);
    await database.pool.query("CREATE TRIGGER refuse_page_0269 BEFORE INSERT ON held_copy.page_seen FOR EACH ROW EXECUTE FUNCTION public.refuse_page_0269()");
    try {
      // Settle everything else first, so only these two are owed.
      await settle();
      await seeded([["UPDATE held_copy.page_attempt SET attempted_at = now() - interval '1 hour' WHERE publication_ref=$1", [first.ref]],
        ["UPDATE held_copy.page_attempt SET attempted_at = now() - interval '1 minute' WHERE publication_ref=$1", [second.ref]]]);
      const one = async () => (await runner.query<{ settled: { failures: string[]; pages: number } }>("SELECT held_copy.settle_copy_pages(1) AS settled")).rows[0]!.settled;
      expect(await one()).toMatchObject({ failures: ["SETTLE_PROBE_0269"] });
      // The page that threw was looked at last: the next pass of one page takes the other, owed again.
      await PUBLISH_AGAIN(second);
      await seeded([["UPDATE held_copy.page_attempt SET attempted_at = now() - interval '1 minute' WHERE publication_ref=$1", [second.ref]]]);
      expect((await one()).failures).toEqual([]);
    } finally {
      await database.pool.query("DROP TRIGGER refuse_page_0269 ON held_copy.page_seen");
      await database.pool.query("DROP FUNCTION public.refuse_page_0269()");
    }
  }, 300_000);

  it("copies it cannot act on never fill a pass: a closing account is left out and named once, a running copy is passed by, and the one after is deleted", async () => {
    const [ana, bo, cy, dee] = [await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: closing } = await reservedDig(bo, debate);
    await finished(closing);
    const { run: cyDig } = await reservedDig(cy, debate);
    await finished(cyDig);
    // Cy's second dig was reserved a moment ago and may still be joining: her copy is running.
    expect((await reserve(cy, debate, debate.root, "c7")).outcome).toBe("RESERVED");
    const { run: last } = await reservedDig(dee, debate);
    await finished(last);
    await closedFor(debate, 31);
    await seeded([["UPDATE identity.\"user\" SET state = 'suspended' WHERE owner_ref=$1", [bo.ownerRef]]]);
    try {
      const first = await erasure.query<{ outcome: string; copy_id: string | null; failure_code: string | null }>("SELECT * FROM erasure_held_copy.prepare_closed_copy_erasures(1, NULL, NULL)");
      expect(first.rows[0]).toMatchObject({ outcome: "ACCOUNT_CLOSING", copy_id: null });
      const answered = await siteDeletes(1);
      expect(answered.filter((row) => row.outcome === "ACCOUNT_CLOSING")).toHaveLength(1);
      expect(answered.find((row) => row.copy_id === (null as unknown) && row.outcome === "RUNNING") ?? answered.find((row) => row.outcome === "RUNNING")).toBeTruthy();
      expect(await copyOf(dee, debate)).toBeNull();
      expect(await copyOf(cy, debate)).not.toBeNull();
      expect(await copyOf(bo, debate)).not.toBeNull();
    } finally {
      await seeded([["UPDATE identity.\"user\" SET state = 'active' WHERE owner_ref=$1", [bo.ownerRef]]]);
    }
  }, 300_000);

  it("a deletion that fails is logged with its code, changes nothing, and is finished by the next pass; a skipped copy keeps no lock", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await closedFor(debate, 31);
    await database.pool.query(`CREATE OR REPLACE FUNCTION public.refuse_deletion_0269() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION USING MESSAGE = 'DELETION_PROBE_0269'; END $$`);
    await database.pool.query("CREATE TRIGGER refuse_deletion_0269 BEFORE INSERT ON held_copy.site_deletion FOR EACH ROW EXECUTE FUNCTION public.refuse_deletion_0269()");
    try {
      const mine = await copyOf(bo, debate);
      expect((await siteDeletes()).find((row) => row.outcome === "FAILED" && row.copy_id === mine)).toMatchObject({ failure_code: "DELETION_PROBE_0269" });
      expect(await copyOf(bo, debate)).not.toBeNull();
      expect(await count("identity.synthesis_check_erasure_binding", "run_id=$1", [run])).toBe(0);
    } finally {
      await database.pool.query("DROP TRIGGER refuse_deletion_0269 ON held_copy.site_deletion");
      await database.pool.query("DROP FUNCTION public.refuse_deletion_0269()");
    }
    expect((await siteDeletes()).some((row) => row.outcome === "PREPARED")).toBe(true);
    expect(await copyOf(bo, debate)).toBeNull();
    // A lock taken inside a part rolled back is given back at once (what lets one call pass by a copy it cannot act on).
    const holder = await database.pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SAVEPOINT part");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('probe-0269', 0))");
      await holder.query("ROLLBACK TO SAVEPOINT part");
      expect((await database.pool.query<{ got: boolean }>("SELECT pg_try_advisory_lock(hashtextextended('probe-0269', 0)) AS got")).rows[0]!.got).toBe(true);
      await database.pool.query("SELECT pg_advisory_unlock_all()");
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
  }, 300_000);
});

describe("0269: what the step promises", () => {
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
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0269_private_copy_after_a_review.sql'")).rows).toEqual([{ steps: 1 }]);
  }, 300_000);
});
