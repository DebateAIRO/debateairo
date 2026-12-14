// tests/integration/private-copy-closed-pages-0265.test.ts
// Migration 0265 on real PostgreSQL, on the product's own logins: a person's private copy of a public debate while the debate is hidden for
// a review and once it is closed for good. The team's decision to keep a hidden debate hidden closes the copy for good (and a later
// REPUBLISH opens it again); while the debate is under review no runner door writes on the copy and the copy's Delete answers UNDER_REVIEW
// with nothing spent, while closing the whole account still takes the copy; a dig on a page closed for good is closed cleanly, so its
// copy's Delete is never held up; a review that changed the page makes a dig's material out of date until it is sealed again; one runner
// holds a dig at a time; a dig's own rewrite may be kept marked not checked. Debates and digs are made up.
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

describe("0265: closed for good includes the team's decision to keep a debate hidden", () => {
  it("hidden, then decided: every door reads the copy as closed for good; a REPUBLISH opens it again; a later hide is a review again", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    await ownRewrite(run, debate.root);
    await HIDE(debate, 1);
    expect(await stateOf(debate)).toBe("UNDER_REVIEW");
    await DECIDE(debate, 1);
    // Before 0265 this stayed UNDER_REVIEW for ever: DECIDE writes no review row.
    expect(await stateOf(debate)).toBe("TAKEN_DOWN");
    expect((await store().readDig(run))?.state).toBe("TAKEN_DOWN");
    expect(await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref))).toMatchObject({ state: "TAKEN_DOWN", line: [], answers: [] });
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.page_state).toBe("TAKEN_DOWN");
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))?.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, page_state: "TAKEN_DOWN" })]);
    expect((await reserve(bo, debate, debate.root, "c2")).outcome).toBe("NOT_PUBLIC");
    expect((await joinCopy(bo, debate, await digRun(bo), debate.root, "c3")).outcome).toBe("NOT_PUBLIC");
    expect(await store().takeTurn({ ...turnOf(run), parentRunId: debate.root, climbStep: 0 })).toBe("TAKEN_DOWN");
    expect(await store().readMaterial(run)).toBeNull();
    expect(await store().readNewestMaterial(run)).toBeNull();
    expect(await store().readLine(run)).toBeNull();
    // A REPUBLISH after the decision: the copy is open again.
    await REPUBLISH(debate, 2);
    expect(await stateOf(debate)).toBe("OPEN");
    expect((await asOwner(bo, () => api().readOwnCopy(bo.ownerRef, debate.ref)))?.line).toHaveLength(1);
    // A later hide is a review again: the earlier decision belongs to the earlier hide.
    await HIDE(debate, 3);
    expect(await stateOf(debate)).toBe("UNDER_REVIEW");
    await DECIDE(debate, 3);
    expect(await stateOf(debate)).toBe("TAKEN_DOWN");
    // The copy's Delete works on a page closed for good.
    expect((await eraseCopy(bo, debate, run, await deletionGrant(bo, run))).outcome).toBe("PREPARED");
  }, 300_000);
});

describe("0265: a dig on a page closed for good is closed cleanly", () => {
  it("a turn taken just before the take-down: closed with a FAILED row and the round's end, so the Delete goes through and nothing is running", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await material(bo, run);
    const waiting = randomUUID();
    expect(await store().takeTurn({ ...turnOf(run, waiting), parentRunId: debate.root })).toBe("TAKEN");
    await TAKE_DOWN(debate);
    // The row can no longer be written; until the close, the turn holds the copy "running" (before 0265's close, for good).
    expect(await store().recordUpdate({ updateId: waiting, basedOnKind: "PAGE", basedOnId: null, outcome: "READY", failureCode: null, changed: true,
      fateBefore: "SET_ASIDE", fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [],
      content: await seal(run, "held_copy.line_update", waiting, { line: "x" }) })).toBe("TAKEN_DOWN");
    expect(await runningOf(run)).toBe(true);
    expect((await eraseCopy(bo, debate, run, await deletionGrant(bo, run))).outcome).toBe("RUNNING");
    // The sweep's list names it; the close writes the FAILED row, the round's end and its end mark, once.
    expect(await store().readClosedOwed(500)).toContain(run);
    expect(await store().closeDig(run)).toEqual({ outcome: "CLOSED", failureCode: "HELD_COPY_PAGE_CLOSED", ended: "UNWRITTEN" });
    expect(await store().closeDig(run)).toEqual({ outcome: "ALREADY", failureCode: "HELD_COPY_PAGE_CLOSED", ended: "UNWRITTEN" });
    expect(await store().readClosedOwed(500)).not.toContain(run);
    expect((await database.pool.query("SELECT outcome, failure_code, fate_before, content_ciphertext FROM held_copy.line_update WHERE update_id=$1", [waiting])).rows)
      .toEqual([{ outcome: "FAILED", failure_code: "HELD_COPY_PAGE_CLOSED", fate_before: "SET_ASIDE", content_ciphertext: null }]);
    expect(await count("held_copy.finished", "run_id=$1", [run])).toBe(1);
    expect(await runningOf(run)).toBe(false);
    // The owner reads it as not written, with the code; the list does not say "running". It uses up no retry, and it is not tried again
    // while the page is closed: the door asks for an open page.
    const page = await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref));
    expect(page?.ends).toEqual([{ run_id: run, round: 0, ended: true, outcome: "UNWRITTEN", failure_code: "HELD_COPY_PAGE_CLOSED", hidden_by_review: false,
      reopenable: true }]);
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("NOT_FOUND");
    expect((await asOwner(bo, () => api().listOwnCopies(bo.ownerRef)))?.copies).toEqual([expect.objectContaining({ publication_ref: debate.ref, running: false })]);
    // And the Delete goes through.
    expect((await eraseCopy(bo, debate, run, await deletionGrant(bo, run))).outcome).toBe("PREPARED");
  }, 300_000);

  it("a dig marked finished with no end before this step is listed and closed: PARTLY while a step above is owed, WRITTEN once its work is whole", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    const own = await ownRewrite(run, debate.root);
    // A second dig whose own rewrite and main answer are both on the copy: its work is whole.
    const { run: whole } = await reservedDig(bo, debate, debate.root, "c2");
    const wholeRow = await ownRewrite(whole, debate.root, "c2");
    const answerId = randomUUID();
    expect((await store().recordAnswer({ updateId: answerId, runId: whole, basedOnUpdateId: null, triggerId: wholeRow, outcome: "READY", failureCode: null,
      writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: await seal(whole, "held_copy.answer", answerId, { answer: "x" }) })).outcome)
      .toBe("RECORDED");
    await TAKE_DOWN(debate);
    // As 0256's runner left it: its end mark and no end.
    expect(await store().markFinished(run)).toBe("RECORDED");
    expect(await store().readClosedOwed(500)).toContain(run);
    // Its own rewrite changed its path and nothing above it is on the copy: the climb and the main answer are owed, so the page's close
    // ends it PARTLY with the page's code (re-openable once the page is back, no retry used), never WRITTEN half-way.
    expect(await store().closeDig(run)).toEqual({ outcome: "CLOSED", failureCode: "HELD_COPY_PAGE_CLOSED", ended: "PARTLY" });
    expect(own).toBeTruthy();
    expect(await store().closeDig(whole)).toEqual({ outcome: "CLOSED", failureCode: null, ended: "WRITTEN" });
    // On an open page whose material is up to date the close writes nothing.
    const other = await publishedDebate(ana);
    const { run: open } = await reservedDig(bo, other);
    await material(bo, open);
    expect((await store().closeDig(open)).outcome).toBe("OPEN");
  }, 300_000);

  it("the close keeps what happened: the round's own earlier failure's code, and the fate of the text a turn was written on", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    // A dig whose own rewrite is on the copy and whose climb above failed for a reason of its own.
    const { run: first } = await reservedDig(bo, debate);
    const own = await ownRewrite(first, debate.root);
    const climb = randomUUID();
    expect(await store().takeTurn({ updateId: climb, runId: first, parentRunId: debate.root, positionRef: "a1", kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE",
      causeId: own, attempt: 1 })).toBe("TAKEN");
    expect(await store().recordUpdate({ updateId: climb, basedOnKind: "PAGE", basedOnId: null, outcome: "FAILED", failureCode: "PATH_REWRITE_TRANSPORT_DEATH",
      changed: null, fateBefore: "HELD_UP", fateAfter: null, writerLineage: null, checkerLineage: null, rounds: 0, artifactRefs: [], content: null })).toBe("RECORDED");
    // A second dig on the same path, whose turn waits on the first's row (written HELD_UP) when the page is taken down.
    const { run: second } = await reservedDig(bo, debate);
    const waiting = randomUUID();
    expect(await store().takeTurn({ ...turnOf(second, waiting), parentRunId: debate.root })).toBe("TAKEN");
    await TAKE_DOWN(debate);
    expect(await store().closeDig(first)).toEqual({ outcome: "CLOSED", failureCode: "PATH_REWRITE_TRANSPORT_DEATH", ended: "PARTLY" });
    expect(await store().closeDig(second)).toEqual({ outcome: "CLOSED", failureCode: "HELD_COPY_PAGE_CLOSED", ended: "UNWRITTEN" });
    expect((await database.pool.query("SELECT based_on_kind, based_on_id, fate_before FROM held_copy.line_update WHERE update_id=$1", [waiting])).rows)
      .toEqual([{ based_on_kind: "HELD", based_on_id: own, fate_before: "HELD_UP" }]);
  }, 300_000);

  it("a decision later undone: the dig closed while the page was closed is tried again once it is open, and uses up no retry", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    expect(await store().takeTurn({ ...turnOf(run), parentRunId: debate.root })).toBe("TAKEN");
    await HIDE(debate, 1);
    await DECIDE(debate, 1);
    expect(await store().closeDig(run)).toMatchObject({ outcome: "CLOSED", failureCode: "HELD_COPY_PAGE_CLOSED", ended: "UNWRITTEN" });
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("NOT_FOUND");
    await REPUBLISH(debate, 2);
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run))).toBe("REOPENED");
    expect((await database.pool.query<{ used: number }>("SELECT held_copy.retries_used($1, 1::smallint) AS used", [run])).rows[0]!.used).toBe(0);
  }, 300_000);
});

describe("0265: a round the page ended uses up none of the person's retries", () => {
  it("two reviews in a row, then a real failure: both retries are still there; seven rounds at most", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const reopen = () => asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, run));
    const endsWith = async (code: string) => { expect(await store().recordEnd(run, "UNWRITTEN", code)).toBe("RECORDED"); };
    await endsWith("HELD_COPY_PAGE_REVIEWED");
    expect(await reopen()).toBe("REOPENED");
    await endsWith("HELD_COPY_PAGE_REVIEWED");
    expect(await reopen()).toBe("REOPENED");
    // Now the dig's own failures: the two retries.
    await endsWith("PATH_REWRITE_TRANSPORT_DEATH");
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.ends[0]).toMatchObject({ round: 2, reopenable: true });
    expect(await reopen()).toBe("REOPENED");
    await endsWith("PATH_REWRITE_TRANSPORT_DEATH");
    expect(await reopen()).toBe("REOPENED");
    await endsWith("PATH_REWRITE_TRANSPORT_DEATH");
    expect((await asOwner(bo, () => api().readOwnPage(bo.ownerRef, debate.ref)))?.ends[0]).toMatchObject({ round: 4, reopenable: false });
    expect(await reopen()).toBe("NO_MORE");
    // Page-ended rounds still stop at the seventh round.
    const { run: many } = await reservedDig(bo, debate, debate.root, "c2");
    for (let round = 0; round < 6; round += 1) {
      expect(await store().recordEnd(many, "UNWRITTEN", "HELD_COPY_PAGE_REVIEWED")).toBe("RECORDED");
      expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, many))).toBe("REOPENED");
    }
    expect(await store().recordEnd(many, "UNWRITTEN", "HELD_COPY_PAGE_REVIEWED")).toBe("RECORDED");
    expect(await asOwner(bo, () => api().reopenDig(bo.ownerRef, debate.ref, many))).toBe("NO_MORE");
  }, 300_000);
});

describe("0265: the time a review takes never counts toward giving up", () => {
  it("a round's give-up clock answers no earlier than the page's newest REPUBLISH, and the round read names that moment", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const copyId = (await store().readDig(run))!.copy_id;
    // A clock started two days ago, before a hide and its put-back.
    await database.pool.query(`INSERT INTO held_copy.trouble (run_id, round, copy_id, owner_ref, first_failed_at) VALUES ($1, 0, $2, $3, now() - interval '2 days')`,
      [run, copyId, bo.ownerRef]);
    const old = (await store().noteTrouble(run))!;
    expect(Date.now() - old.getTime()).toBeGreaterThan(24 * 60 * 60_000);
    expect((await store().readRound(run))?.review_ended_at).toBeNull();
    await HIDE(debate, 1);
    await REPUBLISH(debate, 2);
    const restarted = (await store().noteTrouble(run))!;
    expect(Date.now() - restarted.getTime()).toBeLessThan(60_000);
    expect(Date.parse((await store().readRound(run))!.review_ended_at!)).toBe(restarted.getTime());
  }, 300_000);
});

describe("0265: a write built from material a review made out of date is refused at the door", () => {
  it("take_turn, the row and the main answer answer REVIEWED; once the page is found to say the same, they write again", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const materialId = await material(bo, run);
    const taken = randomUUID();
    expect(await store().takeTurn({ ...turnOf(run, taken), parentRunId: debate.root })).toBe("TAKEN");
    // A hide, a change and the put-back while the row was being written.
    await HIDE(debate, 1);
    await HIDE_REPORT(debate, 2);
    await REPUBLISH(debate, 3);
    const row = { updateId: taken, basedOnKind: "PAGE" as const, basedOnId: null, outcome: "READY" as const, failureCode: null, changed: true, fateBefore: "SET_ASIDE",
      fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: await seal(run, "held_copy.line_update", taken, { line: "x" }) };
    expect(await store().recordUpdate(row)).toBe("REVIEWED");
    expect(await store().takeTurn({ ...turnOf(run), parentRunId: debate.root })).toBe("REVIEWED");
    expect((await store().recordAnswer({ updateId: randomUUID(), runId: run, basedOnUpdateId: null, triggerId: taken, outcome: "READY", failureCode: null,
      writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: null })).outcome).toBe("REVIEWED");
    expect(await count("held_copy.line_update", "run_id=$1", [run])).toBe(0);
    // The owner's check finds the page says the same: the material counts as read now, and the row is written.
    const newest = await asOwner(bo, () => api().readOwnNewestMaterial(bo.ownerRef, run));
    expect(newest).toMatchObject({ material_id: materialId, fresh: false, reviewed: true, text_revision: 2 });
    const [cy] = [await account()];
    expect(await asOwner(cy, () => api().confirmMaterial(cy.ownerRef, run, materialId, 2))).toBe("NOT_A_DIG");
    expect(await asOwner(bo, () => api().confirmMaterial(bo.ownerRef, run, randomUUID(), 2))).toBe("NOT_NEWEST");
    // A review step that can change text lands after the page was read at revision 2: the confirmation is refused, read again.
    await HIDE_REPORT(debate, 4);
    expect(await asOwner(bo, () => api().confirmMaterial(bo.ownerRef, run, materialId, 2))).toBe("READ_AGAIN");
    expect(await asOwner(bo, () => api().confirmMaterial(bo.ownerRef, run, materialId, 4))).toBe("CONFIRMED");
    expect(await asOwner(bo, () => api().confirmMaterial(bo.ownerRef, run, materialId, 4))).toBe("NOT_REVIEWED");
    expect(await asOwner(bo, () => api().readOwnNewestMaterial(bo.ownerRef, run))).toMatchObject({ material_id: materialId, reviewed: false });
    expect(await api().readOwnNewestMaterial(bo.ownerRef, run)).toBeNull();
    expect(await store().recordUpdate(row)).toBe("RECORDED");
  }, 300_000);
});

describe("0265: while the debate is hidden for a review nothing is written on a copy, and its Delete waits", () => {
  it("every runner door answers HIDDEN and writes nothing; the copy's Delete answers UNDER_REVIEW with nothing spent; after the review both go on", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await finished(run);
    await material(bo, run);
    const before = randomUUID();
    expect(await store().takeTurn({ ...turnOf(run, before), parentRunId: debate.root })).toBe("TAKEN");
    await HIDE(debate, 1);
    // A turn taken before the hide is answered HIDDEN, not ALREADY, so nothing is composed for it; its row is not written.
    expect(await store().takeTurn({ ...turnOf(run, before), parentRunId: debate.root })).toBe("HIDDEN");
    const row = { updateId: before, basedOnKind: "PAGE" as const, basedOnId: null, outcome: "READY" as const, failureCode: null, changed: true, fateBefore: "SET_ASIDE",
      fateAfter: "HELD_UP", writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], content: await seal(run, "held_copy.line_update", before, { line: "x" }) };
    expect(await store().recordUpdate(row)).toBe("HIDDEN");
    expect((await store().recordAnswer({ updateId: randomUUID(), runId: run, basedOnUpdateId: null, triggerId: before, outcome: "READY", failureCode: null,
      writerLineage: {}, checkerLineage: {}, rounds: 1, artifactRefs: [], spentMicros: 0, content: null })).outcome).toBe("HIDDEN");
    expect(await store().recordInput(run, "work-1", await seal(run, "held_copy.input", run, { paths: [] }))).toBe("HIDDEN");
    expect((await store().closeDig(run)).outcome).toBe("HIDDEN");
    expect(await count("held_copy.line_update", "run_id=$1", [run])).toBe(0);
    expect(await count("held_copy.input", "run_id=$1", [run])).toBe(0);
    // The copy's Delete: refused while under review, after the confirmation is checked and before it is spent.
    const grant = await deletionGrant(bo, run);
    expect(await eraseCopy(bo, debate, run, grant)).toEqual({ outcome: "UNDER_REVIEW", erasure_id: null, failure_code: null });
    expect((await database.pool.query("SELECT consumed_at FROM identity.step_up_grant WHERE token_hash=$1", [hashToken("step-up-grant", grant)])).rows[0]!.consumed_at).toBeNull();
    // A stranger's confirmation still finds nothing (the refusal says nothing of the page to them).
    const [cy] = [await account()];
    const cyRun = await digRun(cy);
    expect((await eraseCopy(cy, debate, cyRun, await deletionGrant(cy, cyRun))).outcome).toBe("NOT_FOUND");
    // The review ends: the row is written, and the Delete goes through with the same confirmation.
    await REPUBLISH(debate, 2);
    expect(await store().recordUpdate(row)).toBe("RECORDED");
    expect((await eraseCopy(bo, debate, run, grant)).outcome).toBe("PREPARED");
  }, 300_000);

  it("closing the account takes the copy whatever the page's state: under review or not, nothing of it is left", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    await material(bo, run);
    await ownRewrite(run, debate.root);
    await HIDE(debate, 1);
    expect(await stateOf(debate)).toBe("UNDER_REVIEW");
    await database.pool.query('DELETE FROM identity."user" WHERE owner_ref=$1', [bo.ownerRef]);
    expect(await leftOf(bo, [])).toEqual(NOTHING_LEFT);
    for (const table of ["held_copy.material", "held_copy.fresh_material", "held_copy.dig_hold", "held_copy.input"]) {
      expect(await count(table, "owner_ref=$1", [bo.ownerRef]), table).toBe(0);
    }
    // The account's own erasure never asks the copy's Delete, so its refusal under review cannot stand in its way.
    const naming = (await database.pool.query<{ name: string }>(`SELECT n.nspname || '.' || p.proname AS name FROM pg_proc AS p
      JOIN pg_namespace AS n ON n.oid = p.pronamespace WHERE n.nspname = 'erasure_reconcile' AND p.prosrc ILIKE '%held\\_copy%'`)).rows;
    expect(naming).toEqual([]);
  }, 300_000);
});

describe("0265: material sealed again after a review", () => {
  it("a review that changed the page makes the material out of date; a hide alone does not; new material is kept beside the old only then", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const first = await material(bo, run);
    expect(await store().readNewestMaterial(run)).toMatchObject({ material_id: first, fresh: false, reviewed: false });
    const fresh = randomUUID();
    const sealedFresh = await seal(run, "held_copy.fresh_material" as never, fresh, { page: "as it reads now" });
    // Nothing changed yet: nothing is written.
    expect(await asOwner(bo, () => api().recordFreshMaterial(bo.ownerRef, fresh, run, sealedFresh, 0))).toBe("NOT_REVIEWED");
    // A hide and its REPUBLISH change nothing a dig's AI reads.
    await HIDE(debate, 1);
    expect(await asOwner(bo, () => api().recordFreshMaterial(bo.ownerRef, fresh, run, sealedFresh, 0))).toBe("HIDDEN");
    await REPUBLISH(debate, 2);
    expect(await store().readNewestMaterial(run)).toMatchObject({ material_id: first, reviewed: false });
    // A report hidden by the review changes what the page shows.
    await HIDE_REPORT(debate, 3);
    expect(await store().readNewestMaterial(run)).toMatchObject({ material_id: first, reviewed: true });
    expect((await store().closeDig(run))).toEqual({ outcome: "CLOSED", failureCode: "HELD_COPY_PAGE_REVIEWED", ended: "UNWRITTEN" });
    expect((await database.pool.query<{ open: boolean }>("SELECT held_copy.end_reopenable('UNWRITTEN','HELD_COPY_PAGE_REVIEWED',0::smallint) AS open")).rows[0]!.open).toBe(true);
    // Another person cannot keep material for it; a used id is refused; the owner's new material is kept beside the first, which stays.
    const [cy] = [await account()];
    expect(await asOwner(cy, () => api().recordFreshMaterial(cy.ownerRef, fresh, run, sealedFresh, 3))).toBe("NOT_A_DIG");
    expect(await asOwner(bo, () => api().recordFreshMaterial(bo.ownerRef, first, run, sealedFresh, 3))).toBe("ALREADY");
    // Read at an older text revision than the page's newest: refused, read again.
    expect(await asOwner(bo, () => api().recordFreshMaterial(bo.ownerRef, fresh, run, sealedFresh, 2))).toBe("READ_AGAIN");
    expect(await asOwner(bo, () => api().recordFreshMaterial(bo.ownerRef, fresh, run, sealedFresh, 3))).toBe("RECORDED");
    expect(await store().readNewestMaterial(run)).toMatchObject({ material_id: fresh, fresh: true, reviewed: false });
    expect(await count("held_copy.material", "run_id=$1", [run])).toBe(1);
    // A second one is refused until the page changes again.
    const again = randomUUID();
    const sealedAgain = await seal(run, "held_copy.fresh_material" as never, again, { page: "x" });
    expect(await asOwner(bo, () => api().recordFreshMaterial(bo.ownerRef, again, run, sealedAgain, 3))).toBe("NOT_REVIEWED");
    // Insert only, as the first material.
    await expect(database.pool.query("UPDATE held_copy.fresh_material SET recorded_at = now() WHERE material_id=$1", [fresh])).rejects.toMatchObject({ message: "HELD_COPY_APPEND_ONLY" });
    await expect(database.pool.query("DELETE FROM held_copy.fresh_material WHERE material_id=$1", [fresh])).rejects.toMatchObject({ message: "HELD_COPY_APPEND_ONLY" });
    // Outside the person's own request the door refuses.
    await expect(api().recordFreshMaterial(bo.ownerRef, randomUUID(), run, sealedFresh, 3)).rejects.toMatchObject({ message: "REQUEST_OWNER_MISMATCH" });
    // The copy's Delete takes it with the rest.
    expect((await eraseCopy(bo, debate, run, await deletionGrant(bo, run))).outcome).toBe("PREPARED");
    expect(await count("held_copy.fresh_material", "run_id=$1", [run])).toBe(0);
  }, 300_000);
});

describe("0265: one runner holds a dig at a time", () => {
  it("two runners on two connections: one takes the hold, the other is refused until it is given back or its time ends", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const other = createPool(logins!.url("RUNNER_DATABASE_URL"));
    opened.push(other);
    const [one, two] = [store(), new PostgresHeldCopyRunnerRepository(other)];
    const [a, b] = [randomUUID(), randomUUID()];
    const taken = await Promise.all([one.takeDigHold(run, a), two.takeDigHold(run, b)]);
    expect([...taken].sort()).toEqual(["HELD", "TAKEN"]);
    const holder = taken[0] === "TAKEN" ? a : b;
    const loser = holder === a ? b : a;
    expect(await two.takeDigHold(run, loser)).toBe("HELD");
    // Its own holder takes it again; the other cannot give it back.
    expect(await one.takeDigHold(run, holder)).toBe("TAKEN");
    expect(await two.releaseDigHold(run, loser)).toBe(false);
    expect(await one.releaseDigHold(run, holder)).toBe(true);
    expect(await two.takeDigHold(run, loser)).toBe("TAKEN");
    // A hold left by a runner that stopped ends by itself: here its time is moved back by hand.
    await database.pool.query("ALTER TABLE held_copy.dig_hold DISABLE TRIGGER guard_record");
    await database.pool.query("UPDATE held_copy.dig_hold SET taken_at = now() - interval '3 hours', held_until = now() - interval '1 hour' WHERE run_id=$1", [run]);
    await database.pool.query("ALTER TABLE held_copy.dig_hold ENABLE TRIGGER guard_record");
    expect(await one.takeDigHold(run, holder)).toBe("TAKEN");
    // A hold is never changed in place, at most two hours long, no login's to touch, and gone with the dig.
    await expect(database.pool.query("UPDATE held_copy.dig_hold SET holder = $2 WHERE run_id=$1", [run, randomUUID()])).rejects.toMatchObject({ message: "HELD_COPY_APPEND_ONLY" });
    // The request login inside a person's request (outside one the API's pool hands a call to its system login, which holds the marker), the
    // export worker and the erasure login may not take it or read it.
    for (const [label, pool] of [["request", request], ["export", exporter], ["erasure", erasure]] as const) {
      const call = (sql: string, values: readonly unknown[]) => () => pool.query(sql, [...values]).then(() => "RAN", (error: { code?: string }) => error.code);
      for (const ask of [call("SELECT held_copy.take_dig_hold($1,$2)", [run, randomUUID()]), call("SELECT 1 FROM held_copy.dig_hold", [])]) {
        expect(label === "request" ? await asOwner(bo, ask) : await ask(), label).toBe("42501");
      }
    }
    expect(await one.takeDigHold(randomUUID(), holder)).toBe("NOT_A_DIG");
  }, 300_000);
});

describe("0265: a dig's own rewrite kept unchecked on a copy", () => {
  it("only its own turn may carry the mark, with no checker, kept with a reservation; a climb's row may not", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    const own = randomUUID();
    expect(await store().takeTurn({ ...turnOf(run, own), parentRunId: debate.root })).toBe("TAKEN");
    const row = async (updateId: string, change: Partial<Parameters<PostgresHeldCopyRunnerRepository["recordUpdate"]>[0]>) => store().recordUpdate({ updateId,
      basedOnKind: "PAGE", basedOnId: null, outcome: "READY_WITH_RESERVATION", failureCode: null, changed: true, fateBefore: "SET_ASIDE", fateAfter: "HELD_UP",
      writerLineage: {}, checkerLineage: null, rounds: 1, artifactRefs: [], content: await seal(run, "held_copy.line_update", updateId, { line: "Not checked." }),
      notChecked: "PATH_REWRITE_INPUT_OVER_LIMIT", ...change });
    // Beside a checker, on a READY row, or of the wrong shape: refused before anything is written.
    await expect(row(own, { checkerLineage: {} })).rejects.toMatchObject({ message: "HELD_COPY_INVALID" });
    await expect(row(own, { outcome: "READY" })).rejects.toMatchObject({ message: "HELD_COPY_INVALID" });
    await expect(row(own, { notChecked: "not a code" })).rejects.toMatchObject({ message: "HELD_COPY_INVALID" });
    // With no mark, a row without a checker is still refused by the rule.
    await expect(row(own, { notChecked: null })).rejects.toMatchObject({ code: "23514", constraint: "line_update_outcome_shape" });
    expect(await row(own, {})).toBe("RECORDED");
    expect((await database.pool.query("SELECT not_checked, checker_lineage FROM held_copy.line_update WHERE update_id=$1", [own])).rows)
      .toEqual([{ not_checked: "PATH_REWRITE_INPUT_OVER_LIMIT", checker_lineage: null }]);
    const climb = randomUUID();
    expect(await store().takeTurn({ updateId: climb, runId: run, parentRunId: debate.root, positionRef: "a1", kind: "CLIMB", climbStep: 1, causeKind: "PATH_UPDATE",
      causeId: own, attempt: 1 })).toBe("TAKEN");
    await expect(row(climb, {})).rejects.toMatchObject({ message: "HELD_COPY_INVALID" });
  }, 300_000);
});

describe("0265: the person's list tells the digs of their copies apart", () => {
  it("names the public debate of a copy's dig and of a reserved run; not a stray, an ordinary run or another person's run; only in the person's own request", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run: dig } = await reservedDig(bo, debate);
    const waiting = await reserve(bo, debate, debate.root, "c2");
    const reservedRun = await madeRun(bo, waiting.runId);
    // A stray: its page was taken down between its reservation and its join; it stays the person's own debate.
    const other = await publishedDebate(ana);
    const strayReservation = await reserve(bo, other);
    await TAKE_DOWN(other);
    const strayRun = await madeRun(bo, strayReservation.runId);
    expect((await joinReserved(bo, strayReservation.reservationId!, strayRun)).outcome).toBe("STRAYED");
    const ordinary = await digRun(bo);
    const { run: cyDig } = await reservedDig(cy, debate);
    const runs = [dig, reservedRun, strayRun, ordinary, cyDig, randomUUID()];
    const read = (who: StoryEncryptedOwner) => asOwner(who, () => api().readOwnCopyDigs(who.ownerRef, runs));
    expect(await read(bo)).toEqual(new Map([[dig, debate.ref], [reservedRun, debate.ref]]));
    expect(await read(cy)).toEqual(new Map([[cyDig, debate.ref]]));
    // Outside the person's own request, or for another person, nothing.
    expect(await api().readOwnCopyDigs(bo.ownerRef, runs)).toBeNull();
    expect(await asOwner(cy, () => api().readOwnCopyDigs(bo.ownerRef, runs))).toBeNull();
    // A copy marked deleted whose dig's run still waits for its deletion still has that dig: it is never a debate of its own.
    expect(await asOwner(bo, () => api().deleteCopy(bo.ownerRef, debate.ref))).toMatchObject({ outcome: "DELETED" });
    expect((await read(bo))?.get(dig)).toBe(debate.ref);
    // At most 1,000 runs at once; the request login outside a request, the runner and the other logins may not call it.
    await expect(asOwner(bo, () => api().readOwnCopyDigs(bo.ownerRef, Array.from({ length: 1001 }, () => randomUUID())))).rejects.toMatchObject({ message: "HELD_COPY_INVALID" });
    for (const pool of [runner, exporter, erasure]) {
      await expect(pool.query("SELECT held_copy.read_own_copy_digs($1,$2::uuid[])", [bo.ownerRef, runs])).rejects.toMatchObject({ code: "42501" });
    }
  }, 300_000);
});

describe("0265: what the step promises", () => {
  it("each new door is its own login's alone, and the step applied again changes nothing", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const { run } = await reservedDig(bo, debate);
    for (const [label, pool] of [["request", request], ["export", exporter], ["erasure", erasure]] as const) {
      const call = (sql: string, values: readonly unknown[]) => () => pool.query(sql, [...values]).then(() => "RAN", (error: { code?: string }) => error.code);
      for (const ask of [call("SELECT * FROM held_copy.close_dig($1)", [run]), call("SELECT held_copy.read_newest_material($1)", [run]),
        call("SELECT held_copy.read_closed_owed(10)", []), call("SELECT held_copy.release_dig_hold($1,$2)", [run, randomUUID()]),
        call("SELECT 1 FROM held_copy.fresh_material", [])]) {
        expect(label === "request" ? await asOwner(bo, ask) : await ask(), label).toBe("42501");
      }
    }
    for (const pool of [runner, exporter, erasure]) {
      await expect(pool.query("SELECT held_copy.record_fresh_material($1,$2,$3,'{}'::jsonb,'\\x00'::bytea,0)", [bo.ownerRef, randomUUID(), run])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT held_copy.read_own_newest_material($1,$2)", [bo.ownerRef, run])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT held_copy.confirm_material($1,$2,$3,0)", [bo.ownerRef, run, randomUUID()])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT held_copy.take_down($1)", [randomUUID()])).rejects.toMatchObject({ code: "42501" });
    }
    await expect(database.pool.query("SELECT held_copy.material_reviewed($1, now())", [debate.ref]).then(() => runner.query("SELECT held_copy.material_reviewed($1, now())", [debate.ref])))
      .rejects.toMatchObject({ code: "42501" });
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0265_private_copy_closed_pages.sql'")).rows).toEqual([{ steps: 1 }]);
    expect((await store().readDig(run))?.state).toBe("OPEN");
  }, 300_000);
});
