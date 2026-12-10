// tests/integration/one-check-0249.test.ts
// Migration 0249 on real PostgreSQL, on the product's own logins: the one check on a dig of a public debate and its rounds. A refused dig
// stays private and frees its path at once; only its owner's version re-opens it, inside their own request, on a new turn at the end of
// the path's line; each round's verdict and reason stay as the record of the version it judged; an earlier round's text is never a base
// and never reaches the page; a version waits for room and is opened later; a dig with nothing new to check goes public with no check,
// and each text above it is recorded as such. Debates and digs are made up; a dig's own rows on the path are written past their triggers,
// as the database's own fixtures do. The runner's and the API's code over these functions is in tests/integration/public-tree-flow.test.ts.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import {
  configureContentEncryption, contentCipherFor, createPool, migrate, outsideRequestScope, PostgresDigCheckRepository, PostgresDigCheckRunnerRepository, PostgresPublicDebateRepository,
  PostgresPublicPageRepository, PostgresPublicTreeRepository, PostgresPublicTreeRunnerRepository, type Pool
} from "@debateai/db";
import { roundUpdateIdOf } from "../../apps/runner/src/path-climb.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;
const PATH = "b1";
/** A sealed value's shape; its bytes are never opened here. */
const ENVELOPE = Object.freeze({ v: "1", keyId: "run-content:fixture", nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
const sealed = Object.freeze({ envelope: ENVELOPE as never, attestation: Buffer.alloc(32, 7) });

let database: TestDatabase;
let logins: RlsLogins | undefined;
let request: Pool;
let runner: Pool;
let sweep: Pool;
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

/** A dig of `digger`'s joined on the path, its own debate finished, as the asks route joins every public dig. */
async function joinedDig(digger: StoryEncryptedOwner, debate: Debate): Promise<string> {
  const run = await createEncryptedStoryRun(database.pool, digger, "Would winter ridership fill it?");
  await persistTerminalRun({ pool: database.pool, runId: run, fixtureKey: randomUUID(), factBundle: FACTS });
  expect(await inAccountRequest(tokens.get(digger.ownerRef)!, () => new PostgresPublicTreeRepository(request).join({ ownerRef: digger.ownerRef,
    publicationRef: debate.ref, parentRunId: debate.root, childRunId: run, positionRef: PATH }))).toEqual({ outcome: "JOINED", digLevel: 1 });
  return run;
}

/** A dig's step-0 turn at the end of the path's line (its first: attempt 1), as the runner takes it, and the row it writes on its base. */
async function firstRow(digger: StoryEncryptedOwner, debate: Debate, run: string): Promise<string> {
  const row = randomUUID();
  await seeded([[`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
    VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [row, run, digger.ownerRef, debate.root, PATH]]]);
  await writtenRow(digger, debate, run, row);
  return row;
}
/** The row of a turn already taken, on the base the line gives it now. */
async function writtenRow(digger: StoryEncryptedOwner, debate: Debate, run: string, row: string): Promise<void> {
  const turn = await new PostgresPublicTreeRunnerRepository(runner).readTurn(row);
  expect(turn?.state).toBe("FRONT");
  await seeded([[`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,based_on_kind,based_on_id,outcome,changed,fate_before,fate_after,
      writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'READY',true,'SET_ASIDE','HELD_UP','{}'::jsonb,'{}'::jsonb,1,'[]'::jsonb,'{}'::jsonb)`,
  [row, run, digger.ownerRef, debate.root, PATH, turn!.base_kind, turn!.base_id]]]);
}
const outcomeOf = async (run: string): Promise<string | null> =>
  (await database.pool.query<{ outcome: string | null }>("SELECT outcome FROM identity.public_contribution WHERE dig_run_id=$1", [run])).rows[0]!.outcome;
const checks = () => new PostgresDigCheckRunnerRepository(runner);
const own = (who: StoryEncryptedOwner) => new PostgresDigCheckRepository(request);
const asOwner = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);
/** The runner's verdict on round `round`, judging `row`, on the base the line gave it. */
async function verdict(run: string, round: number, row: string, kind: "ALLOWED" | "REFUSED" | "NOTHING_NEW", reason: "PERSONAL" | "CONTENT" | "OFF_TOPIC" | null = null,
  proposal = kind === "REFUSED" && reason !== "OFF_TOPIC") {
  const turn = await new PostgresPublicTreeRunnerRepository(runner).readTurn(row);
  return checks().recordVerdict({ runId: run, round, verdict: kind, reason, checkRef: randomUUID(), judgedUpdateId: row,
    base: turn?.base_kind === null || turn?.base_id === null || turn === null ? null : { kind: turn.base_kind, id: turn.base_id },
    problem: kind === "REFUSED" ? ["dig_paths/0/points/1"] : [], proposal: proposal ? sealed : null, settingsVersion: 7 });
}
/** The owner's version for round `round`, inside their own request; opened at once unless `open` is false. */
const send = (who: StoryEncryptedOwner, run: string, round: number, open = true) => asOwner(who, () => own(who).submit({ ownerRef: who.ownerRef, runId: run, round,
  content: sealed, edited: ["dig_paths/0/points/1"], open }));
/**
 * Round `round`'s row on the base the line gives it. Its turn was taken when the round opened, under the runner's own id for it: the
 * runner's ask finds it there.
 */
async function roundRow(digger: StoryEncryptedOwner, debate: Debate, run: string, round: number): Promise<string> {
  const row = roundUpdateIdOf(run, round);
  expect(await checks().takeRoundTurn(row, run, round)).toBe("ALREADY");
  await writtenRow(digger, debate, run, row);
  return row;
}
const lineOf = async (debate: Debate) => (await new PostgresPublicTreeRunnerRepository(runner).readLine(debate.root)) ?? [];

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-one-check-"));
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
  opened.push(runner, sweep);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

describe("0249: one check for a dig of a public debate, and a refused dig re-opened only by its owner's version", () => {
  it("a refusal frees the path at once and keeps its reason; each round's refusal stays readable; three rounds, then allowed, and only the newest round's row is owed to the page", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const first = await firstRow(bo, debate, run);
    // While the check runs the dig holds the path.
    expect((await lineOf(debate)).find((entry) => entry.entry_id === first)).toMatchObject({ held: true, hidden: true });
    expect(await verdict(run, 1, first, "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await outcomeOf(run)).toBe("REFUSED");
    // Refused: private, and the path is free for anyone at once.
    expect((await lineOf(debate)).find((entry) => entry.entry_id === first)).toMatchObject({ held: false, hidden: true });
    // 0206's reason row, as the runner's refusal always kept it.
    expect((await database.pool.query("SELECT reason FROM identity.public_contribution_refusal WHERE dig_run_id=$1", [run])).rows).toEqual([{ reason: "PERSONAL" }]);
    expect(await send(bo, run, 2)).toBe("OPENED");
    expect(await outcomeOf(run)).toBeNull();
    // The round opened with its new turn at the end of the line: the first round's turn holds nothing from that instant.
    expect((await lineOf(debate)).find((entry) => entry.entry_id === first)).toMatchObject({ held: false, hidden: true });
    const second = await roundRow(bo, debate, run, 2);
    expect((await database.pool.query("SELECT attempt FROM identity.path_update_turn WHERE update_id=$1", [second])).rows).toEqual([{ attempt: 102 }]);
    expect(await verdict(run, 2, second, "REFUSED", "CONTENT")).toBe("RECORDED");
    expect(await send(bo, run, 3)).toBe("OPENED");
    const third = await roundRow(bo, debate, run, 3);
    expect(await verdict(run, 3, third, "ALLOWED")).toBe("RECORDED");
    expect(await outcomeOf(run)).toBe("ALLOWED");
    // Every round's verdict and reason stay, the record of the version each judged; 0206's row keeps the first refusal.
    const rounds = await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run));
    expect(rounds?.verdicts.map((row) => [row.round, row.verdict, row.reason])).toEqual([[1, "REFUSED", "PERSONAL"], [2, "REFUSED", "CONTENT"], [3, "ALLOWED", null]]);
    expect(rounds?.submissions.map((row) => row.round)).toEqual([2, 3]);
    expect((await database.pool.query("SELECT reason FROM identity.public_contribution_refusal WHERE dig_run_id=$1", [run])).rows).toEqual([{ reason: "PERSONAL" }]);
    // Only the newest round's row goes on the page; the earlier rounds' rows stay hidden, never a base.
    const owed = (await new PostgresPublicPageRepository(sweep).readPageOwed(200)).filter((row) => row.dig_run_id === run);
    expect(owed.map((row) => row.source_id)).toEqual([third]);
    const line = await lineOf(debate);
    expect(line.filter((entry) => entry.run_id === run).map((entry) => [entry.entry_id, entry.hidden])).toEqual([[first, true], [second, true], [third, false]]);
  }, 300_000);

  it("Ana refused, Dan lands on the same path meanwhile: Ana's next round takes a turn after Dan's and is written on Dan's text; her refused row is never his base", async () => {
    const [author, ana, dan] = [await account(), await account(), await account()];
    const debate = await publishedDebate(author);
    const anaRun = await joinedDig(ana, debate);
    const anaFirst = await firstRow(ana, debate, anaRun);
    expect(await verdict(anaRun, 1, anaFirst, "REFUSED", "PERSONAL")).toBe("RECORDED");
    const danRun = await joinedDig(dan, debate);
    const danRow = await firstRow(dan, debate, danRun);
    // Dan's base is the debate's own text, never Ana's refused row.
    expect(await new PostgresPublicTreeRunnerRepository(runner).readTurn(danRow)).toMatchObject({ base_id: null });
    expect(await verdict(danRun, 1, danRow, "ALLOWED")).toBe("RECORDED");
    expect(await send(ana, anaRun, 2)).toBe("OPENED");
    const anaSecond = await roundRow(ana, debate, anaRun, 2);
    // Her new turn is after Dan's, and the text it is written on is Dan's.
    expect(await new PostgresPublicTreeRunnerRepository(runner).readTurn(anaSecond)).toMatchObject({ base_kind: "PATH_UPDATE", base_id: danRow });
    expect((await database.pool.query("SELECT based_on_id FROM identity.path_update WHERE update_id=$1", [anaSecond])).rows).toEqual([{ based_on_id: danRow }]);
  }, 300_000);

  it("nothing but the owner's version re-opens a refused dig: not the sweep, not a retry, not the team's attempt, not another account, not a direct write", async () => {
    const [ana, bo, eve] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const first = await firstRow(bo, debate, run);
    expect(await verdict(run, 1, first, "REFUSED", "PERSONAL")).toBe("RECORDED");
    // The release sweep's attempt and the team's attempt (0196) open nothing on a refusal.
    expect((await runner.query("SELECT identity.open_dig_attempt($1,'CONTRIBUTION','SWEEP','r9-0123456789ab',NULL,NULL,NULL,NULL) AS opened", [run])).rows[0].opened)
      .toEqual({ outcome: "NOT_FAILED", attempt: null });
    // The sweep has nothing waiting to open; a retry of the verdict changes nothing.
    expect(await new PostgresDigCheckRunnerRepository(sweep).openWaiting(run, 2)).toBe("NOT_WAITING");
    expect(await verdict(run, 1, first, "ALLOWED")).toBe("ALREADY");
    // Another account's version, in their own request: not theirs.
    expect(await asOwner(eve, () => own(eve).submit({ ownerRef: eve.ownerRef, runId: run, round: 2, content: sealed, edited: [], open: true }))).toBe("NOT_FOUND");
    // The owner's reference outside the owner's own request: refused as not theirs.
    expect(await asOwner(eve, () => own(eve).submit({ ownerRef: bo.ownerRef, runId: run, round: 2, content: sealed, edited: [], open: true }))).toBe("NOT_FOUND");
    // A login that is not the request's cannot send a version at all, and nobody can write the outcome back by hand.
    await expect(runner.query("SELECT dig_check.submit($1,$2,2::smallint,'{}'::jsonb,'\\x00'::bytea,'{}'::text[],true)", [bo.ownerRef, run])).rejects.toMatchObject({ code: "42501" });
    await expect(database.pool.query("UPDATE identity.public_contribution SET outcome=NULL, check_ref=NULL, checked_at=NULL WHERE dig_run_id=$1", [run]))
      .rejects.toThrow("PUBLIC_DEBATE_APPEND_ONLY");
    expect(await outcomeOf(run)).toBe("REFUSED");
    // A version for a round that is not the next one, or a second one for the same round, is refused.
    expect(await send(bo, run, 3)).toBe("NOT_OPEN");
    expect(await send(bo, run, 2)).toBe("OPENED");
    expect(await send(bo, run, 2)).toBe("ALREADY");
    // Its round, being judged, holds the path as any dig being judged does; refused again, it frees it.
    expect(await verdict(run, 2, await roundRow(bo, debate, run, 2), "REFUSED", "PERSONAL")).toBe("RECORDED");
    // An off-topic refusal offers no proposal: no version may follow it.
    const offTopic = await joinedDig(bo, debate);
    const offRow = await firstRow(bo, debate, offTopic);
    await expect(verdict(offTopic, 1, offRow, "REFUSED", "OFF_TOPIC", true)).rejects.toThrow("DIG_CHECK_INVALID");
    expect(await verdict(offTopic, 1, offRow, "REFUSED", "OFF_TOPIC")).toBe("RECORDED");
    expect(await send(bo, offTopic, 2)).toBe("NOT_OPEN");
  }, 300_000);

  it("a version and the dig's deletion never cross: a deletion under way holds the version until it is marked, and then the dig takes none; a deletion after it finds the dig no longer refused", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const first = await firstRow(bo, debate, run);
    expect(await verdict(run, 1, first, "REFUSED", "PERSONAL")).toBe("RECORDED");
    // The deletion's prepare (0123's, 0247's for a dig): the dig's private-content lease, alone and without waiting, then its mark.
    const deletion = await database.pool.connect();
    try {
      await deletion.query("BEGIN");
      expect((await deletion.query("SELECT pg_try_advisory_xact_lock(hashtextextended('debateai:run-content-lease:v1:'||$1::text,0)) AS taken", [run])).rows)
        .toEqual([{ taken: true }]);
      // The version is sent meanwhile: it waits for the lease.
      const sent = send(bo, run, 2);
      const settled = await Promise.race([sent.then(() => "SETTLED"), new Promise((resolve) => setTimeout(() => resolve("WAITING"), 500))]);
      expect(settled).toBe("WAITING");
      await deletion.query("SET LOCAL session_replication_role = 'replica'");
      await deletion.query("INSERT INTO serve.private_run_key_cleanup_intent (request_ref,user_id,run_id,requested_at,cleanup_publication_refs) VALUES ($1,$2,$3,now(),'{}')",
        [randomUUID(), bo.userId, run]);
      await deletion.query("COMMIT");
      // Marked for deletion by the time the version goes on: it is refused, and the dig stays refused, private, for the deletion to finish.
      expect(await sent).toBe("NOT_OPEN");
      expect(await outcomeOf(run)).toBe("REFUSED");
    } finally {
      deletion.release();
    }
    // The other order: a version opened first holds the lease until its transaction ends; a deletion then finds the dig no longer refused.
    const other = await joinedDig(bo, debate);
    const otherRow = await firstRow(bo, debate, other);
    expect(await verdict(other, 1, otherRow, "REFUSED", "PERSONAL")).toBe("RECORDED");
    const opening = await request.connect();
    try {
      await inAccountRequest(tokens.get(bo.ownerRef)!, async () => {
        await opening.query("BEGIN");
        expect((await opening.query("SELECT dig_check.submit($1,$2,2::smallint,$3::jsonb,$4,'{}'::text[],true) AS outcome",
          [bo.ownerRef, other, JSON.stringify(ENVELOPE), sealed.attestation])).rows).toEqual([{ outcome: "OPENED" }]);
        // The deletion's try for the lease, from outside the person's request, fails while the version's transaction holds it.
        expect((await outsideRequestScope(() => database.pool.query("SELECT pg_try_advisory_xact_lock(hashtextextended('debateai:run-content-lease:v1:'||$1::text,0)) AS taken",
          [other]))).rows).toEqual([{ taken: false }]);
        await opening.query("COMMIT");
      });
    } finally {
      opening.release();
    }
    expect(await outcomeOf(other)).toBeNull();
  }, 300_000);

  it("a version sent while the owner's month has no room waits, the dig private, and is opened once there is room", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const first = await firstRow(bo, debate, run);
    expect(await verdict(run, 1, first, "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2, false)).toBe("WAITING");
    expect(await outcomeOf(run)).toBe("REFUSED");
    expect((await new PostgresDigCheckRunnerRepository(sweep).readWaiting(200)).filter((row) => row.dig_run_id === run).map((row) => row.round)).toEqual([2]);
    // Nobody else opens it; its owner does, once there is room.
    const eve = await account();
    expect(await asOwner(eve, () => own(eve).openOwnWaiting(eve.ownerRef, run))).toBe("NOT_FOUND");
    expect(await asOwner(bo, () => own(bo).openOwnWaiting(bo.ownerRef, run))).toBe("OPENED");
    expect(await outcomeOf(run)).toBeNull();
    expect(await asOwner(bo, () => own(bo).openOwnWaiting(bo.ownerRef, run))).toBe("NOT_WAITING");
    expect((await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run)))?.round).toBe(2);
  }, 300_000);

  it("a dig with nothing new to check is allowed with no check, and each text above it is recorded as copied unchecked; a checked dig's are not", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const quiet = await joinedDig(bo, debate);
    const row = await firstRow(bo, debate, quiet);
    expect(await verdict(quiet, 1, row, "NOTHING_NEW")).toBe("RECORDED");
    expect(await outcomeOf(quiet)).toBe("ALLOWED");
    const checked = await joinedDig(bo, debate);
    const checkedRow = await firstRow(bo, debate, checked);
    expect(await verdict(checked, 1, checkedRow, "ALLOWED")).toBe("RECORDED");
    const store = new PostgresDigCheckRunnerRepository(sweep);
    expect([...await store.readNothingNew([quiet, checked])]).toEqual([quiet]);
    const climb = randomUUID();
    expect(await store.recordPageUnchecked(climb, quiet, "PATH")).toBe("RECORDED");
    expect(await store.recordPageUnchecked(climb, quiet, "PATH")).toBe("ALREADY");
    expect(await store.recordPageUnchecked(randomUUID(), checked, "MAIN_ANSWER")).toBe("NOT_NOTHING_NEW");
    expect((await database.pool.query("SELECT kind, basis FROM dig_check.page_unchecked WHERE dig_run_id=$1", [quiet])).rows).toEqual([{ kind: "PATH", basis: "NOTHING_NEW" }]);
    // Only a first round may be "nothing new".
    await expect(verdict(checked, 2, checkedRow, "NOTHING_NEW")).rejects.toThrow("DIG_CHECK_INVALID");
  }, 300_000);

  it("the records never change and go only with their contribution; who may call what", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const first = await firstRow(bo, debate, run);
    expect(await verdict(run, 1, first, "REFUSED", "PERSONAL")).toBe("RECORDED");
    await expect(database.pool.query("UPDATE dig_check.verdict SET reason='CONTENT' WHERE dig_run_id=$1", [run])).rejects.toThrow("DIG_CHECK_APPEND_ONLY");
    await expect(database.pool.query("DELETE FROM dig_check.verdict WHERE dig_run_id=$1", [run])).rejects.toThrow("DIG_CHECK_APPEND_ONLY");
    const grantees = async (signature: string) => (await database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
      FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
      WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [signature])).rows.map((row) => row.grantee);
    expect(await grantees("dig_check.submit(uuid,uuid,smallint,jsonb,bytea,text[],boolean)")).toEqual(["debateai_billing_runtime"]);
    expect(await grantees("dig_check.read_own_rounds(uuid,uuid)")).toEqual(["debateai_billing_runtime"]);
    expect(await grantees("dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text,uuid,text[],jsonb,bytea,bigint)")).toEqual(["debateai_rls_all_accounts"]);
    expect(await grantees("dig_check.current_round(uuid)")).toEqual([]);
    for (const key of ["AUTHORIZATION_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins!.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT dig_check.read_rounds($1)", [run]), key).rejects.toMatchObject({ code: "42501" });
    }
    // Another person reads nothing of the dig's rounds in their own request.
    const eve = await account();
    expect(await asOwner(eve, () => own(eve).readOwnRounds(eve.ownerRef, run))).toBeNull();
    expect(await asOwner(eve, () => own(eve).readOwnRounds(bo.ownerRef, run))).toBeNull();
    // The contribution's reader is untouched: the digger still reads their refused contribution as before.
    expect(await asOwner(bo, () => new PostgresPublicDebateRepository(request).readOwn(bo.ownerRef, run))).toEqual([expect.objectContaining({ outcome: "REFUSED" })]);
  }, 300_000);

  it("the step applied again changes nothing", async () => {
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0249_one_check_with_a_proposed_version.sql'")).rows).toEqual([{ steps: 1 }]);
  }, 300_000);
});
