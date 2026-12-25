// tests/integration/one-check-0250.test.ts
// Migration 0250 on real PostgreSQL, on the product's own logins: the one check on a dig of a public debate and its rounds. A refused dig
// stays private and frees its path at once; only its owner's version re-opens it, inside their own request, on a new turn at the end of
// the path's line; each round's verdict and reason stay as the record of the version it judged; an earlier round's text is never a base
// and never reaches the page; a version waits for room and is opened later; a dig with nothing new to check goes public with no check,
// and each text above it is recorded as such. Debates and digs are made up; a dig's own rows on the path are written past their triggers,
// as the database's own fixtures do. The runner's and the API's code over these functions is in tests/integration/public-tree-flow.test.ts.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublicDebateSchema } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek
} from "../../packages/crypto/src/index.js";
import {
  configureContentEncryption, contentCipherFor, createPool, migrate, outsideRequestScope, PostgresDigCheckRepository, PostgresDigCheckRunnerRepository, PostgresPublicDebateRepository,
  PostgresPublicDebateRunnerRepository,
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
let erasure: Pool;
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
async function verdict(run: string, round: number, row: string, kind: "ALLOWED" | "REFUSED" | "NOTHING_NEW" | "OFFER_CHECKED",
  reason: "PERSONAL" | "CONTENT" | "OFF_TOPIC" | null = null, proposal = kind === "REFUSED" && reason !== "OFF_TOPIC", possiblyIllegal = false) {
  return checks().recordVerdict({ runId: run, round, verdict: kind, reason, checkRef: randomUUID(), judgedUpdateId: row,
    problem: kind === "REFUSED" ? ["dig_paths/0/points/1"] : [], proposal: proposal ? sealed : null, possiblyIllegal, settingsVersion: 7 });
}
/**
 * The dig's picks as the join stores them: `authors`, one pick each (none: a set with no picks), and Start's decision that nothing was
 * typed (0255), stored with the set.
 */
async function picked(digger: StoryEncryptedOwner, debate: Debate, run: string, authors: readonly ("AI_SUGGESTION" | "PERSON_EDITED")[],
  nothingTyped = false): Promise<void> {
  await seeded([["INSERT INTO identity.dig_pick_set (run_id,owner_ref,parent_run_id,position_ref,pick_count,nothing_typed) VALUES ($1,$2,$3,$4,$5,$6)",
    [run, digger.ownerRef, debate.root, PATH, authors.length, nothingTyped]],
  ...authors.map((author, at) => [`INSERT INTO identity.dig_pick (run_id,pick_no,owner_ref,kind,suggestion_id,place,author,content_ciphertext)
    VALUES ($1,$2,$3,'CONTRADICTING','s${String(at)}','b1',$4,'{}'::jsonb)`, [run, at + 1, digger.ownerRef, author]] as const)]);
}
/** The owner's version for round `round`, inside their own request; opened at once unless `open` is false. */
const send = (who: StoryEncryptedOwner, run: string, round: number, open = true, edited: readonly string[] = ["dig_paths/0/points/1"]) =>
  asOwner(who, () => own(who).submit({ ownerRef: who.ownerRef, runId: run, round, content: sealed, edited, open }));
/**
 * Round `round`'s row on the base the line gives it. Its turn was taken when the round opened, under the runner's own id for it: the
 * runner's ask finds it there.
 */
async function roundRow(digger: StoryEncryptedOwner, debate: Debate, run: string, round: number, tryNo = 0): Promise<string> {
  const row = roundUpdateIdOf(run, round, tryNo);
  expect(await checks().takeRoundTurn(row, run, round, tryNo)).toBe(tryNo === 0 ? "ALREADY" : "TAKEN");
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
  erasure = createPool(logins.url("ERASURE_DATABASE_URL"));
  opened.push(runner, sweep, erasure);
}, 300_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

describe("0250: one check for a dig of a public debate, and a refused dig re-opened only by its owner's version", () => {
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
    // No login opens a waiting version but the owner's own read; a retry of the verdict changes nothing.
    for (const pool of [sweep, runner]) await expect(pool.query("SELECT dig_check.open_waiting($1,2::smallint)", [run])).rejects.toMatchObject({ code: "42501" });
    expect(await verdict(run, 1, first, "ALLOWED")).toBe("ALREADY");
    // Another account's version, in their own request: not theirs.
    expect(await asOwner(eve, () => own(eve).submit({ ownerRef: eve.ownerRef, runId: run, round: 2, content: sealed, edited: [], open: true }))).toBe("NOT_FOUND");
    // The owner's reference outside the owner's own request: refused as not theirs.
    expect(await asOwner(eve, () => own(eve).submit({ ownerRef: bo.ownerRef, runId: run, round: 2, content: sealed, edited: [], open: true }))).toBe("NOT_FOUND");
    // The API's own logins outside any request, which hold the cross-account marker, send no version for anyone and read no rounds.
    expect((await sweep.query("SELECT dig_check.submit($1,$2,2::smallint,$3::jsonb,$4,'{}'::text[],true) AS outcome",
      [bo.ownerRef, run, JSON.stringify(ENVELOPE), sealed.attestation])).rows).toEqual([{ outcome: "NOT_FOUND" }]);
    expect((await sweep.query("SELECT dig_check.read_own_rounds($1,$2) AS rounds", [bo.ownerRef, run])).rows).toEqual([{ rounds: null }]);
    expect((await sweep.query("SELECT dig_check.open_own_waiting($1,$2) AS outcome", [bo.ownerRef, run])).rows).toEqual([{ outcome: "NOT_FOUND" }]);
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

  it("a version and the person's checked Delete of the dig (0248) never cross; a waiting dig may be deleted, an open round or a round its check could not finish may not", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    /** The person's Delete of one dig, as DELETE /v1/debates/{id} asks it, on the erasure login, inside `client`'s transaction when given. */
    const remove = async (run: string, client: Pick<Pool, "query"> = erasure) => {
      const raw = randomBytes(32).toString("base64url");
      await database.pool.query(`INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
        VALUES ($1,$2,$3,$4,'DELETE_PRIVATE_DEBATE',$5,NULL,now(),now()+interval '10 minutes',NULL)`, [randomUUID(), hashToken("step-up-grant", raw), bo.sessionId, bo.userId, run]);
      return (await client.query<{ outcome: string }>("SELECT outcome FROM erasure_dig_rule.prepare_private_run_erasure_checked($1,$2,$3,$4,$5)",
        [run, bo.userId, bo.ownerRef, bo.sessionId, hashToken("step-up-grant", raw)])).rows[0]!.outcome;
    };
    // The Delete first: it holds the dig's private-content lease until its transaction ends; the version sent meanwhile waits, then finds
    // the dig marked for deletion and takes nothing.
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    const deletion = await erasure.connect();
    try {
      await deletion.query("BEGIN");
      expect(await remove(run, deletion)).toBe("PREPARED");
      const sent = send(bo, run, 2);
      expect(await Promise.race([sent.then(() => "SETTLED"), new Promise((resolve) => setTimeout(() => resolve("WAITING"), 500))])).toBe("WAITING");
      await deletion.query("COMMIT");
      expect(await sent).toBe("NOT_OPEN");
      expect(await outcomeOf(run)).toBe("REFUSED");
    } finally {
      deletion.release();
    }
    // A refused dig whose version waits for room is still a refused dig: it may be deleted, and its version goes with it.
    const waiting = await joinedDig(bo, debate);
    expect(await verdict(waiting, 1, await firstRow(bo, debate, waiting), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, waiting, 2, false)).toBe("WAITING");
    expect(await remove(waiting)).toBe("PREPARED");
    expect(await asOwner(bo, () => own(bo).openOwnWaiting(bo.ownerRef, waiting))).toBe("NOT_OPEN");
    // The version first: while its transaction holds the lease the Delete is CONTENDED; once it is open, the round is being judged and
    // the dig is not deleted alone.
    const other = await joinedDig(bo, debate);
    expect(await verdict(other, 1, await firstRow(bo, debate, other), "REFUSED", "PERSONAL")).toBe("RECORDED");
    await inAccountRequest(tokens.get(bo.ownerRef)!, async () => {
      const opening = await request.connect();
      try {
        await opening.query("BEGIN");
        expect((await opening.query("SELECT dig_check.submit($1,$2,2::smallint,$3::jsonb,$4,'{}'::text[],true) AS outcome",
          [bo.ownerRef, other, JSON.stringify(ENVELOPE), sealed.attestation])).rows).toEqual([{ outcome: "OPENED" }]);
        expect(await outsideRequestScope(() => remove(other))).toBe("CONTENDED");
        await opening.query("COMMIT");
      } finally {
        opening.release();
      }
    });
    expect(await outcomeOf(other)).toBeNull();
    expect(await remove(other)).toBe("DIG_NOT_DELETABLE");
    // A round whose check could not finish (settled UNAVAILABLE, waiting for its retry) is not deleted alone either.
    expect(await new PostgresPublicDebateRunnerRepository(runner).settleCheck(other, "UNAVAILABLE", null)).toBe("RECORDED");
    expect(await remove(other)).toBe("DIG_NOT_DELETABLE");
  }, 300_000);

  it("a version sent while the owner's month has no room waits, the dig private, and is opened once there is room", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const first = await firstRow(bo, debate, run);
    expect(await verdict(run, 1, first, "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2, false)).toBe("WAITING");
    expect(await outcomeOf(run)).toBe("REFUSED");
    expect((await database.pool.query("SELECT round FROM dig_check.submission WHERE dig_run_id=$1 AND opened_at IS NULL", [run])).rows).toEqual([{ round: 2 }]);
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
    await picked(bo, debate, quiet, ["AI_SUGGESTION"], true);
    const row = await firstRow(bo, debate, quiet);
    expect(await verdict(quiet, 1, row, "NOTHING_NEW")).toBe("RECORDED");
    expect(await outcomeOf(quiet)).toBe("ALLOWED");
    const checked = await joinedDig(bo, debate);
    const checkedRow = await firstRow(bo, debate, checked);
    expect(await verdict(checked, 1, checkedRow, "ALLOWED")).toBe("RECORDED");
    const store = new PostgresDigCheckRunnerRepository(sweep);
    expect([...await store.readNothingNew([quiet, checked])]).toEqual([quiet]);
    // Only a text of the dig's own: a path its climb wrote (a step above its own).
    expect(await store.recordPageUnchecked(randomUUID(), quiet, "PATH")).toBe("NOT_NOTHING_NEW");
    expect(await store.recordPageUnchecked(row, quiet, "PATH")).toBe("NOT_NOTHING_NEW");
    const climb = randomUUID();
    await seeded([[`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,'a1','CLIMB',1,'PATH_UPDATE',$5,clock_timestamp())`, [climb, quiet, bo.ownerRef, debate.root, row]]]);
    expect(await store.recordPageUnchecked(climb, quiet, "PATH")).toBe("RECORDED");
    expect(await store.recordPageUnchecked(climb, quiet, "PATH")).toBe("ALREADY");
    expect(await store.recordPageUnchecked(randomUUID(), checked, "MAIN_ANSWER")).toBe("NOT_NOTHING_NEW");
    expect((await database.pool.query("SELECT kind, basis FROM dig_check.page_unchecked WHERE dig_run_id=$1", [quiet])).rows).toEqual([{ kind: "PATH", basis: "NOTHING_NEW" }]);
    // Only a first round may be "nothing new".
    await expect(verdict(checked, 2, checkedRow, "NOTHING_NEW")).rejects.toThrow("DIG_CHECK_INVALID");
    // The database refuses "nothing new" when what it stored says otherwise: a pick the person wrote (a forged "AI suggestion" claim from
    // the page is stored as the person's), no picks stored at all, or a web page the dig read.
    const typed = await joinedDig(bo, debate);
    // Start's decision stored beside it does not save it: the pick authors are re-checked too.
    await picked(bo, debate, typed, ["AI_SUGGESTION", "PERSON_EDITED"], true);
    const typedRow = await firstRow(bo, debate, typed);
    expect(await verdict(typed, 1, typedRow, "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
    expect(await verdict(typed, 1, typedRow, "ALLOWED")).toBe("RECORDED");
    const unread = await joinedDig(bo, debate);
    const unreadRow = await firstRow(bo, debate, unread);
    expect(await verdict(unread, 1, unreadRow, "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
    expect(await verdict(unread, 1, unreadRow, "ALLOWED")).toBe("RECORDED");
    const browsed = await joinedDig(bo, debate);
    await picked(bo, debate, browsed, [], true);
    await seeded([[`INSERT INTO identity.web_search (search_id,run_id,owner_ref,path_ref,side,language_kind,language,look_back,outcome,charge_micros,result_count,content_ciphertext)
      VALUES ($1,$2,$3,'b1','dig','english','en','none','EMPTY',0,0,'{}'::jsonb)`, [randomUUID(), browsed, bo.ownerRef]]]);
    expect(await verdict(browsed, 1, await firstRow(bo, debate, browsed), "NOTHING_NEW")).toBe("NOT_NOTHING_NEW");
    expect(await outcomeOf(browsed)).toBeNull();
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
    expect(await grantees("dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)")).toEqual(["debateai_rls_all_accounts"]);
    expect(await grantees("dig_check.open_waiting(uuid,smallint)")).toEqual([]);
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

  it("a round whose check could not run is tried again as a first check is: the sweep's attempt and the team's re-open it, a failed turn gets the next try's, the same version is judged again", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2)).toBe("OPENED");
    // Round 2's turn ends FAILED (its version could not be written), and the runner settles the round UNAVAILABLE.
    const failed = roundUpdateIdOf(run, 2);
    const turn = await new PostgresPublicTreeRunnerRepository(runner).readTurn(failed);
    await seeded([[`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,based_on_kind,based_on_id,outcome,changed,fate_before,fate_after,
        writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext,failure_code)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'FAILED',NULL,'SET_ASIDE',NULL,NULL,NULL,0,'[]'::jsonb,NULL,'DIG_ROUND_UNREAD')`,
    [failed, run, bo.ownerRef, debate.root, PATH, turn!.base_kind, turn!.base_id]]]);
    expect(await new PostgresPublicDebateRunnerRepository(runner).settleCheck(run, "UNAVAILABLE", null)).toBe("RECORDED");
    // A try of its own is not taken before an attempt opens.
    expect(await checks().takeRoundTurn(roundUpdateIdOf(run, 2, 1), run, 2, 1)).toBe("NO_ROUND");
    // The release sweep's attempt opens it, as it opens a first check that could not run.
    expect((await runner.query("SELECT identity.open_dig_attempt($1,'CONTRIBUTION','SWEEP','r9-0123456789ab',NULL,NULL,NULL,NULL) AS opened", [run])).rows[0].opened)
      .toEqual({ outcome: "OPENED", attempt: 2 });
    expect(await outcomeOf(run)).toBeNull();
    // Still round 2: the same version, judged on a turn of the next try's.
    expect((await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run)))?.round).toBe(2);
    const retried = await roundRow(bo, debate, run, 2, 1);
    expect((await database.pool.query("SELECT attempt FROM identity.path_update_turn WHERE update_id=$1", [retried])).rows).toEqual([{ attempt: 103 }]);
    expect(await verdict(run, 2, retried, "REFUSED", "CONTENT")).toBe("RECORDED");
    // A round whose row was written and whose check could not run keeps its row: the team's attempt re-opens it on the same turn.
    expect(await send(bo, run, 3, true, [])).toBe("OPENED");
    const third = await roundRow(bo, debate, run, 3);
    expect(await new PostgresPublicDebateRunnerRepository(runner).settleCheck(run, "UNAVAILABLE", null)).toBe("RECORDED");
    expect((await database.pool.query("SELECT identity.open_dig_attempt($1,'CONTRIBUTION','STAFF',NULL,$2,$3,NULL,NULL) AS opened", [run, randomUUID(), randomUUID()])).rows[0].opened)
      .toEqual({ outcome: "OPENED", attempt: 3 });
    expect(await checks().takeRoundTurn(roundUpdateIdOf(run, 3, 1), run, 3, 1)).toBe("NO_ROUND");
    expect(await verdict(run, 3, third, "ALLOWED")).toBe("RECORDED");
    // Allowed after a version: its climb may be tried again too (0196's CLIMB attempt), once its attempts allow.
    expect((await runner.query("SELECT identity.open_dig_attempt($1,'CLIMB','SWEEP','r9-0123456789ac',NULL,NULL,NULL,NULL) AS opened", [run])).rows[0].opened)
      .toEqual({ outcome: "NO_ATTEMPT_LEFT", attempt: null });
    const climbing = await joinedDig(bo, debate);
    expect(await verdict(climbing, 1, await firstRow(bo, debate, climbing), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, climbing, 2, true, [])).toBe("OPENED");
    expect(await verdict(climbing, 2, await roundRow(bo, debate, climbing, 2), "ALLOWED")).toBe("RECORDED");
    expect((await runner.query("SELECT identity.open_dig_attempt($1,'CLIMB','SWEEP','r9-0123456789ad',NULL,NULL,NULL,NULL) AS opened", [climbing])).rows[0].opened)
      .toEqual({ outcome: "OPENED", attempt: 2 });
  }, 300_000);

  it("three versions in the person's own words may be refused; then only the offer as it was, which never counts", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    for (const round of [2, 3, 4]) {
      expect((await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run)))?.own_edits_left).toBe(5 - round);
      expect(await send(bo, run, round)).toBe("OPENED");
      expect(await verdict(run, round, await roundRow(bo, debate, run, round), "REFUSED", "PERSONAL")).toBe("RECORDED");
    }
    expect((await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run)))?.own_edits_left).toBe(0);
    expect(await send(bo, run, 5)).toBe("NO_OWN_EDITS_LEFT");
    // The offer as it was: taken, and refused or not, it never counts.
    expect(await send(bo, run, 5, true, [])).toBe("OPENED");
    expect(await verdict(run, 5, await roundRow(bo, debate, run, 5), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect((await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run)))?.own_edits_left).toBe(0);
    expect(await send(bo, run, 6, true, [])).toBe("OPENED");
  }, 300_000);

  it("the offer as it was is allowed by the small check (OFFER_CHECKED) only when the round before refused with an offer, nothing is the person's own, and the path did not move; the base stored is the row's own", async () => {
    const [ana, bo, dan] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    // Edited: no.
    const edited = await joinedDig(bo, debate);
    expect(await verdict(edited, 1, await firstRow(bo, debate, edited), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, edited, 2)).toBe("OPENED");
    const editedRow = await roundRow(bo, debate, edited, 2);
    expect(await verdict(edited, 2, editedRow, "OFFER_CHECKED")).toBe("NOT_AS_OFFERED");
    expect(await verdict(edited, 2, editedRow, "ALLOWED")).toBe("RECORDED");
    // As it was, the path unmoved: public, recorded as such with the round whose offer it was.
    const asIs = await joinedDig(bo, debate);
    expect(await verdict(asIs, 1, await firstRow(bo, debate, asIs), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect((await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, asIs)))?.path_moved).toBe(false);
    expect(await send(bo, asIs, 2, true, [])).toBe("OPENED");
    expect(await verdict(asIs, 2, await roundRow(bo, debate, asIs, 2), "OFFER_CHECKED")).toBe("RECORDED");
    expect(await outcomeOf(asIs)).toBe("ALLOWED");
    expect((await database.pool.query("SELECT verdict, taken_from_round FROM dig_check.verdict WHERE dig_run_id=$1 AND round=2", [asIs])).rows)
      .toEqual([{ verdict: "OFFER_CHECKED", taken_from_round: 1 }]);
    // As it was, but the path moved since (Dan landed): written again, so checked.
    const moved = await joinedDig(dan, debate);
    expect(await verdict(moved, 1, await firstRow(dan, debate, moved), "REFUSED", "PERSONAL")).toBe("RECORDED");
    const other = await joinedDig(ana, debate);
    expect(await verdict(other, 1, await firstRow(ana, debate, other), "ALLOWED")).toBe("RECORDED");
    expect((await asOwner(dan, () => own(dan).readOwnRounds(dan.ownerRef, moved)))?.path_moved).toBe(true);
    expect(await send(dan, moved, 2, true, [])).toBe("OPENED");
    const movedRow = await roundRow(dan, debate, moved, 2);
    expect(await verdict(moved, 2, movedRow, "OFFER_CHECKED")).toBe("NOT_AS_OFFERED");
    expect(await verdict(moved, 2, movedRow, "ALLOWED")).toBe("RECORDED");
    // Never on a first round.
    const first = await joinedDig(bo, debate);
    await expect(verdict(first, 1, await firstRow(bo, debate, first), "OFFER_CHECKED")).rejects.toThrow("DIG_CHECK_INVALID");
  }, 300_000);

  it("no version opens while the dig's debate is not public, or its deletion started; a waiting one then says so instead of waiting forever", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2, false)).toBe("WAITING");
    await seeded([[`INSERT INTO core.run_visibility_event (run_visibility_event_id,run_id,publication_ref,state,actor_audit_token,actor_ref_version,warning_version,occurred_at,at_seq)
      VALUES ($1,$2,$3,'PRIVATE',$4,2,'COPIES_MAY_PERSIST_V1',now(),ledger.allocate_sequence())`, [randomUUID(), debate.root, debate.ref, randomUUID()]]]);
    const read = await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run));
    expect(read?.may_send).toBe(false);
    expect(await asOwner(bo, () => own(bo).openOwnWaiting(bo.ownerRef, run))).toBe("NOT_OPEN");
    expect(await outcomeOf(run)).toBe("REFUSED");
  }, 300_000);

  it("one re-check of a person's opens at a time: a second sent meanwhile waits, and opens once the first is judged", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const [one, two] = [await joinedDig(bo, debate), await joinedDig(bo, debate)];
    expect(await verdict(one, 1, await firstRow(bo, debate, one), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await verdict(two, 1, await firstRow(bo, debate, two), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, one, 2)).toBe("OPENED");
    expect(await send(bo, two, 2)).toBe("WAITING");
    expect(await asOwner(bo, () => own(bo).openOwnWaiting(bo.ownerRef, two))).toBe("ANOTHER_OPEN");
    expect(await verdict(one, 2, await roundRow(bo, debate, one, 2), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await asOwner(bo, () => own(bo).openOwnWaiting(bo.ownerRef, two))).toBe("OPENED");
  }, 300_000);

  it("the person is told the newest round's reason by every reader; every round's stays readable", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2)).toBe("OPENED");
    expect(await verdict(run, 2, await roundRow(bo, debate, run, 2), "REFUSED", "CONTENT", true, true)).toBe("RECORDED");
    const refusals = await asOwner(bo, () => new PostgresPublicDebateRepository(request).readOwnRefusals(bo.ownerRef, run));
    expect(refusals.filter((row) => row.part === "CONTRIBUTION").map((row) => row.reason)).toEqual(["CONTENT"]);
    expect((await asOwner(bo, () => own(bo).readOwnRounds(bo.ownerRef, run)))?.verdicts.map((row) => [row.reason, row.possibly_illegal]))
      .toEqual([["PERSONAL", false], ["CONTENT", true]]);
    // "Possibly illegal" only beside a refusal under the content rules.
    const other = await joinedDig(bo, debate);
    await expect(verdict(other, 1, await firstRow(bo, debate, other), "REFUSED", "PERSONAL", true, true)).rejects.toThrow("DIG_CHECK_INVALID");
  }, 300_000);

  it("when the contribution's name goes, the owner's reference goes from its versions; a contribution or an account deleted takes them", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2, true, [])).toBe("OPENED");
    expect(await verdict(run, 2, await roundRow(bo, debate, run, 2), "ALLOWED")).toBe("RECORDED");
    // A direct clearing of the reference, while the contribution keeps its name, is refused.
    await expect(database.pool.query("UPDATE dig_check.submission SET owner_ref=NULL WHERE dig_run_id=$1", [run])).rejects.toThrow("DIG_CHECK_APPEND_ONLY");
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,now(),1,0)", [run]]]);
    await database.pool.query("SELECT identity.forget_erased_debate_public($1)", [run]);
    expect((await database.pool.query("SELECT owner_ref FROM dig_check.submission WHERE dig_run_id=$1", [run])).rows).toEqual([{ owner_ref: null }]);
    // A refused one goes with its contribution.
    const refused = await joinedDig(bo, debate);
    expect(await verdict(refused, 1, await firstRow(bo, debate, refused), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, refused, 2, false)).toBe("WAITING");
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,now(),1,0)", [refused]]]);
    await database.pool.query("SELECT identity.forget_erased_debate_public($1)", [refused]);
    expect((await database.pool.query("SELECT count(*)::int AS left FROM dig_check.submission WHERE dig_run_id=$1", [refused])).rows).toEqual([{ left: 0 }]);
    expect((await database.pool.query("SELECT count(*)::int AS left FROM dig_check.verdict WHERE dig_run_id=$1", [refused])).rows).toEqual([{ left: 0 }]);
    // An account deleted takes its versions: the reference cascades from the account itself.
    const [cy, dee] = [await account(), await account()];
    const other = await publishedDebate(cy);
    const theirs = await joinedDig(dee, other);
    expect(await verdict(theirs, 1, await firstRow(dee, other, theirs), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(dee, theirs, 2, false)).toBe("WAITING");
    await database.pool.query("SET session_replication_role = 'origin'");
    await database.pool.query(`DELETE FROM identity."user" WHERE user_id = $1`, [dee.userId]);
    expect((await database.pool.query("SELECT count(*)::int AS left FROM dig_check.submission WHERE dig_run_id=$1", [theirs])).rows).toEqual([{ left: 0 }]);
  }, 300_000);

  it("a round settled with no row of its own never holds its path: its turn ends FAILED in the same step, and Dan after Bo is at the front", async () => {
    const [ana, bo, dan] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2, true, [])).toBe("OPENED");
    // The runner leaves before writing (its public material gone): it settles the round UNAVAILABLE with no row.
    expect(await new PostgresPublicDebateRunnerRepository(runner).settleCheck(run, "UNAVAILABLE", null)).toBe("RECORDED");
    expect((await database.pool.query("SELECT outcome, failure_code FROM identity.path_update WHERE update_id=$1", [roundUpdateIdOf(run, 2)])).rows)
      .toEqual([{ outcome: "FAILED", failure_code: "DIG_ROUND_UNWRITTEN" }]);
    const danRun = await joinedDig(dan, debate);
    // Dan's turn is at the front (firstRow writes only a turn at the front).
    const danRow = await firstRow(dan, debate, danRun);
    expect(await verdict(danRun, 1, danRow, "ALLOWED")).toBe("RECORDED");
    // The line's own rule too: a public dig's turn with no row whose contribution is settled reads FAILED, even with its row never written.
    const lost = await joinedDig(bo, debate);
    expect(await verdict(lost, 1, await firstRow(bo, debate, lost), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, lost, 2, true, [])).toBe("OPENED");
    await seeded([["UPDATE identity.public_contribution SET outcome='UNAVAILABLE', checked_at=now() WHERE dig_run_id=$1", [lost]]]);
    expect((await lineOf(debate)).find((entry) => entry.entry_id === roundUpdateIdOf(lost, 2))).toMatchObject({ state: "FAILED", held: false });
  }, 300_000);

  it("one re-check of a person's at a time, even sent at the same moment on digs under two debates; none while another of theirs is open by an attempt", async () => {
    const [ana, bo] = [await account(), await account()];
    const [one, two] = [await publishedDebate(ana), await publishedDebate(ana)];
    const [first, second] = [await joinedDig(bo, one), await joinedDig(bo, two)];
    expect(await verdict(first, 1, await firstRow(bo, one, first), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await verdict(second, 1, await firstRow(bo, two, second), "REFUSED", "PERSONAL")).toBe("RECORDED");
    const outcomes = await Promise.all([send(bo, first, 2, true, []), send(bo, second, 2, true, [])]);
    expect([...outcomes].sort()).toEqual(["OPENED", "WAITING"]);
    // The open one's check cannot finish; its retry (0196's attempt) opens it again: the other still waits.
    const opened = outcomes[0] === "OPENED" ? first : second;
    const waiting = opened === first ? second : first;
    expect(await new PostgresPublicDebateRunnerRepository(runner).settleCheck(opened, "UNAVAILABLE", null)).toBe("RECORDED");
    expect((await runner.query("SELECT identity.open_dig_attempt($1,'CONTRIBUTION','SWEEP','r9-0123456789ae',NULL,NULL,NULL,NULL) AS opened", [opened])).rows[0].opened)
      .toMatchObject({ outcome: "OPENED" });
    expect(await asOwner(bo, () => own(bo).openOwnWaiting(bo.ownerRef, waiting))).toBe("ANOTHER_OPEN");
  }, 300_000);

  it("the round's trigger never makes a settle, a take-down or a hide fail: a row written at the same moment wins, a dig no longer live keeps none", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    // The runner writes the round's row while the settle runs: the settle waits, then goes on, and the runner's row stands.
    const run = await joinedDig(bo, debate);
    expect(await verdict(run, 1, await firstRow(bo, debate, run), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, run, 2, true, [])).toBe("OPENED");
    const writer = await database.pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query("SET LOCAL session_replication_role = 'replica'");
      const turn = await new PostgresPublicTreeRunnerRepository(runner).readTurn(roundUpdateIdOf(run, 2));
      await writer.query(`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,based_on_kind,based_on_id,outcome,changed,fate_before,fate_after,
          writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'READY',true,'SET_ASIDE','HELD_UP','{}'::jsonb,'{}'::jsonb,1,'[]'::jsonb,'{}'::jsonb)`,
      [roundUpdateIdOf(run, 2), run, bo.ownerRef, debate.root, PATH, turn!.base_kind, turn!.base_id]);
      const settling = new PostgresPublicDebateRunnerRepository(runner).settleCheck(run, "UNAVAILABLE", null);
      expect(await Promise.race([settling.then(() => "SETTLED"), new Promise((resolve) => setTimeout(() => resolve("WAITING"), 300))])).toBe("WAITING");
      await writer.query("COMMIT");
      expect(await settling).toBe("RECORDED");
    } finally {
      writer.release();
    }
    expect((await database.pool.query("SELECT outcome FROM identity.path_update WHERE update_id=$1", [roundUpdateIdOf(run, 2)])).rows).toEqual([{ outcome: "READY" }]);
    // The check's take-down of the page (0190) settles an open round on it, with a round turn unwritten, and writes it FAILED.
    // A dig whose deletion has started is no longer live: its turn keeps no row, and nothing fails.
    const [taken, gone] = [await joinedDig(bo, debate), await joinedDig(ana, debate)];
    expect(await verdict(taken, 1, await firstRow(bo, debate, taken), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await verdict(gone, 1, await firstRow(ana, debate, gone), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, taken, 2, true, [])).toBe("OPENED");
    expect(await send(ana, gone, 2, true, [])).toBe("OPENED");
    await seeded([["INSERT INTO serve.private_run_key_cleanup_intent (request_ref,user_id,run_id,requested_at,cleanup_publication_refs) VALUES ($1,$2,$3,now(),'{}')",
      [randomUUID(), ana.userId, gone]]]);
    await database.pool.query("SELECT identity.close_public_page_of_deleted_debate($1)", [debate.ref]);
    expect(await outcomeOf(taken)).toBe("UNAVAILABLE");
    expect(await outcomeOf(gone)).toBe("UNAVAILABLE");
    expect((await database.pool.query("SELECT outcome FROM identity.path_update WHERE update_id=$1", [roundUpdateIdOf(taken, 2)])).rows).toEqual([{ outcome: "FAILED" }]);
    expect((await database.pool.query("SELECT 1 FROM identity.path_update WHERE update_id=$1", [roundUpdateIdOf(gone, 2)])).rows).toEqual([]);
    expect((await lineOf(debate)).find((entry) => entry.entry_id === roundUpdateIdOf(gone, 2))).toMatchObject({ state: "FAILED", held: false });
  }, 300_000);

  it("a first-round dig settled with no row is re-opened by its attempt and written then: its turn holds nobody while settled", async () => {
    const [ana, bo, dan] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const row = randomUUID();
    await seeded([[`INSERT INTO identity.path_update_turn (update_id,run_id,owner_ref,parent_run_id,position_ref,kind,climb_step,cause_kind,cause_id,taken_at)
      VALUES ($1,$2,$3,$4,$5,'PUBLIC_DIG',0,'DIG_SETTLED',NULL,clock_timestamp())`, [row, run, bo.ownerRef, debate.root, PATH]]]);
    expect(await new PostgresPublicDebateRunnerRepository(runner).settleCheck(run, "UNAVAILABLE", null)).toBe("RECORDED");
    expect((await lineOf(debate)).find((entry) => entry.entry_id === row)).toMatchObject({ state: "FAILED", held: false });
    expect((await runner.query("SELECT identity.open_dig_attempt($1,'CONTRIBUTION','SWEEP','r9-0123456789af',NULL,NULL,NULL,NULL) AS opened", [run])).rows[0].opened)
      .toEqual({ outcome: "OPENED", attempt: 2 });
    expect((await lineOf(debate)).find((entry) => entry.entry_id === row)).toMatchObject({ state: "WRITING", held: true });
    await writtenRow(bo, debate, run, row);
    expect(await verdict(run, 1, row, "ALLOWED")).toBe("RECORDED");
    const danRun = await joinedDig(dan, debate);
    expect((await firstRow(dan, debate, danRun)).length).toBe(36);
  }, 300_000);

  it("0150's hide with a round open: in either order with the runner's row, the hide succeeds and the line is left clear", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const hide = async (debate: Debate) => {
      const operation = randomUUID();
      const client = await database.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT identity.public_review_apply($1::uuid,'HIDE',$2::uuid,NULL,NULL,NULL,NULL,NULL,0,$3::uuid,$4)",
          [randomUUID(), debate.ref, operation, createHash("sha256").update(operation).digest("hex")]);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    };
    // The hide first: the round's turn has no row, the hide settles it and the trigger closes it FAILED.
    const first = await publishedDebate(ana);
    const unwritten = await joinedDig(bo, first);
    expect(await verdict(unwritten, 1, await firstRow(bo, first, unwritten), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(bo, unwritten, 2, true, [])).toBe("OPENED");
    await hide(first);
    expect(await outcomeOf(unwritten)).toBe("UNAVAILABLE");
    expect((await database.pool.query("SELECT outcome FROM identity.path_update WHERE update_id=$1", [roundUpdateIdOf(unwritten, 2)])).rows).toEqual([{ outcome: "FAILED" }]);
    // The runner's row first: the hide settles the round and leaves the row as written.
    const second = await publishedDebate(ana);
    const written = await joinedDig(cy, second);
    expect(await verdict(written, 1, await firstRow(cy, second, written), "REFUSED", "PERSONAL")).toBe("RECORDED");
    expect(await send(cy, written, 2, true, [])).toBe("OPENED");
    await roundRow(cy, second, written, 2);
    await hide(second);
    expect(await outcomeOf(written)).toBe("UNAVAILABLE");
    expect((await database.pool.query("SELECT outcome FROM identity.path_update WHERE update_id=$1", [roundUpdateIdOf(written, 2)])).rows).toEqual([{ outcome: "READY" }]);
    // A verdict that lands after the hide (the check's last call was on its way) is not taken: nothing goes on the page on it.
    expect(await verdict(written, 2, roundUpdateIdOf(written, 2), "ALLOWED")).toBe("ALREADY");
    expect(await outcomeOf(written)).toBe("UNAVAILABLE");
  }, 300_000);

  it("each part's kept answer: only for the round open, rounds kept apart, never changed, nobody else's to read, and gone with its contribution", async () => {
    const [ana, bo] = [await account(), await account()];
    const debate = await publishedDebate(ana);
    const run = await joinedDig(bo, debate);
    const row = await firstRow(bo, debate, run);
    const key = (n: number) => String(n).repeat(64).slice(0, 64);
    expect(await checks().recordPartAnswer(run, 1, key(1), sealed)).toBe("RECORDED");
    expect(await checks().recordPartAnswer(run, 1, key(1), sealed)).toBe("ALREADY");
    // Not the round open: refused.
    expect(await checks().recordPartAnswer(run, 2, key(2), sealed)).toBe("NOT_CURRENT");
    expect((await checks().readPartAnswers(run, 1)).map((kept) => kept.part_key)).toEqual([key(1)]);
    // Never changed, never deleted on its own.
    await expect(database.pool.query("UPDATE dig_check.part_answer SET part_key=$2 WHERE dig_run_id=$1", [run, key(3)])).rejects.toThrow("DIG_CHECK_APPEND_ONLY");
    await expect(database.pool.query("DELETE FROM dig_check.part_answer WHERE dig_run_id=$1", [run])).rejects.toThrow("DIG_CHECK_APPEND_ONLY");
    // Round 2's answers are its own: round 1's are not read for it.
    expect(await verdict(run, 1, row, "REFUSED", "PERSONAL")).toBe("RECORDED");
    // Settled: nothing more is kept for it.
    expect(await checks().recordPartAnswer(run, 1, key(4), sealed)).toBe("NOT_CURRENT");
    expect(await send(bo, run, 2, true, [])).toBe("OPENED");
    expect(await checks().readPartAnswers(run, 2)).toEqual([]);
    expect(await checks().recordPartAnswer(run, 2, key(5), sealed)).toBe("RECORDED");
    expect((await checks().readPartAnswers(run, 1)).map((kept) => kept.part_key)).toEqual([key(1)]);
    expect((await checks().readPartAnswers(run, 2)).map((kept) => kept.part_key)).toEqual([key(5)]);
    // Only the runner's login: no other reads or writes them.
    for (const url of ["ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "AUTHORIZATION_DATABASE_URL"] as const) {
      const pool = createPool(logins!.url(url), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT dig_check.read_part_answers($1,1::smallint)", [run]), url).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT * FROM dig_check.part_answer"), url).rejects.toMatchObject({ code: "42501" });
    }
    await expect(asOwner(bo, () => request.query("SELECT dig_check.read_part_answers($1,1::smallint)", [run]))).rejects.toMatchObject({ code: "42501" });
    // Gone with its contribution.
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,now(),1,0)", [run]]]);
    await database.pool.query("SELECT identity.forget_erased_debate_public($1)", [run]);
    expect((await database.pool.query("SELECT count(*)::int AS left FROM dig_check.part_answer WHERE dig_run_id=$1", [run])).rows).toEqual([{ left: 0 }]);
  }, 300_000);

  it("the step applied again changes nothing", async () => {
    await migrate(database.pool);
    expect((await database.pool.query("SELECT count(*)::int AS steps FROM public.debateai_schema_migration WHERE name='0250_one_check_with_a_proposed_version.sql'")).rows).toEqual([{ steps: 1 }]);
  }, 300_000);
});
