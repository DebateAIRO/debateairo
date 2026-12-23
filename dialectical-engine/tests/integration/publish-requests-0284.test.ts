// tests/integration/publish-requests-0284.test.ts
// Migration 0284 on real PostgreSQL: Make public is a request the site keeps and finishes by itself. Every row is written by the code that
// writes it in the product: the press by its own function on the request login inside the owner's request (with a live step-up grant and the
// digest of the copy it would publish), each try by the shipped sweep, the shipped composition of its two checks and the shipped publish
// path, on the system login. The judge's answers and the end-of-debate check's stored verdict are scripted; a next try is made due by hand
// instead of waiting for it. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool as PgPool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Answer } from "@debateai/contract";
import { MemoryPublicationKeyStore, PublicationCipher, hashToken, loadKek, type AuditContextHasher } from "../../packages/crypto/src/index.js";
import {
  migrate, PostgresPublicationCheckRecordRepository, PostgresPublicationRepository, PostgresPublishRequestRepository, PostgresPublishWaitRepository,
  PUBLISH_REQUEST_LIVE_MARKS, type Pool, type PublishRequestPress
} from "@debateai/db";
import { assertAccountErasureDatabaseRole } from "../../packages/db/src/account-erasure.js";
import { PostgresLiveMarksRepository } from "../../apps/api/src/live/marks.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { createPublicationContentCheck, PublicationJudgeFailure } from "../../apps/api/src/publication-check/check.js";
import { createPublishRequestSweep, publishRequestsOf } from "../../apps/api/src/publish-request.js";
import { createPublishRequestTry, type PublishRequestTryDeps } from "../../apps/api/src/publish-request-try.js";
import type { AuthenticatedSession } from "../../apps/api/src/sessions.js";
import { createPartJudgeStub, type JudgeStubStep } from "../support/hs-s02-judge-stub.js";
import { watchMarks } from "../support/live-mark-watch.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const HASHER = Object.freeze({ hashSourceIp: async () => "33".repeat(32), hashUserAgent: async () => "44".repeat(32) }) as unknown as AuditContextHasher;
const CIPHER = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xb9))));
const SOURCE = Object.freeze({ ip: "", userAgent: "", requestId: "publish-request-test" });
const AUDIT_SOURCE = JSON.stringify({ ipArgon2id: `argon2id-audit:v1:${"1".repeat(64)}`, userAgentArgon2id: `argon2id-audit:v1:${"2".repeat(64)}` });
const ALLOW: Readonly<Record<string, JudgeStubStep>> = {};
const BLOCK: Readonly<Record<string, JudgeStubStep>> = { question: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["question"], possibly_illegal: false }) };
/** A gate that would refuse the same call again at once: no second send. */
const DOWN = new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true);
/** The fixture answer publishes a question, a summary, claims and review reasons: four parts, one call each. */
const PARTS = 4;

let database: TestDatabase;
let logins: RlsLogins;
/** The API's request login (api-runtime: debateai_billing_runtime), with its system twin as target, as main.ts builds `pool`. */
let request: Pool;
let owner: StoryEncryptedOwner;
let ownerToken: string;
let other: RlsTestAccount;

type Run = Readonly<{ runId: string; answer: Answer; sessionId: string }>;
const runs = new Map<string, Run>();

function sessionOf(sessionId: string): AuthenticatedSession {
  return Object.freeze({
    session: Object.freeze({ asker_id: `owner:${owner.ownerRef}`, session_id: sessionId, caller_scope: "ASKER" as const,
      ownership_provenance: "server_session" as const, provisional_identity_model: false as const }),
    userId: owner.userId, ownerRef: owner.ownerRef, tokenHash: "sha256:fixture", csrfTokenHash: "sha256:fixture", authKind: "cookie" as const
  });
}

async function seeded(statements: readonly (readonly [string, readonly unknown[]])[]): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

/** An account change the API makes with its audit: the request's audit attempt, then the statement, in one transaction. */
async function audited(sql: string, values: readonly unknown[]): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT identity.begin_runtime_audit_attempt()");
    await client.query(sql, [...values]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
/** The account's pen name never changes (IDENTITY_PSEUDONYM_IMMUTABLE): forced past that guard, to show the publish compares it. */
const forcePenName = (name: string) => seeded([['UPDATE identity."user" SET pseudonym=$2 WHERE user_id=$1', [owner.userId, name]]]);

/** A live session of the owner's, as a sign-in makes one, for one press: its id. */
async function freshSession(): Promise<string> {
  const sessionId = randomUUID();
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,
      idle_expires_at,absolute_expires_at,last_mfa_at) VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`,
  [sessionId, owner.userId, `sha256:${randomBytes(32).toString("hex")}`, `sha256:${randomBytes(32).toString("hex")}`]);
  return sessionId;
}

/** Whether the session is still signed in (not revoked). */
async function liveSession(sessionId: string): Promise<boolean> {
  return (await database.pool.query<{ live: boolean }>("SELECT revoked_at IS NULL AS live FROM identity.session WHERE session_id=$1", [sessionId])).rows[0]!.live;
}

/** A passkey of the owner's, added now as Settings adds one: its id. */
async function addPasskey(): Promise<string> {
  const passkey = randomUUID();
  await seeded([
    ["INSERT INTO identity.consumer_passkey_subject(user_id,user_handle) VALUES ($1,$2) ON CONFLICT (user_id) DO NOTHING",
      [owner.userId, randomBytes(32).toString("base64url")]],
    [`INSERT INTO identity.consumer_passkey_credential(consumer_credential_id,user_id,credential_id,public_key,signature_counter,device_type,backed_up,rp_id,origin)
      VALUES ($1,$2,$3,'cHVibGlj',0,'singleDevice',false,'debateai.test','https://debateai.test')`, [passkey, owner.userId, randomBytes(16).toString("base64url")]]
  ]);
  return passkey;
}
/** What a passkey's removal does to its row (0100's identity.remove_consumer_auth_method, 0201's): stamped, never cleared. */
const removePasskey = (passkey: string) => database.pool.query(
  "UPDATE identity.consumer_passkey_credential SET revoked_at=clock_timestamp() WHERE consumer_credential_id=$1", [passkey]).then(() => undefined);

/** A finished debate of the owner's, asked on `planTier`, with its settled work, the answer the press and the sweep read, and a session. */
async function finishedRun(label: string, planTier: "free" | "premium" = "premium", digRun = false): Promise<Run> {
  const marker = `${label}-${randomUUID()}`;
  const runId = await createEncryptedStoryRun(database.pool, owner, `publish-request ${marker}`, undefined, { planTier, ...(digRun ? { digRun: true } : {}) });
  const { answerId } = await persistTerminalRun({
    pool: database.pool, runId, fixtureKey: marker,
    factBundle: { facts: [`publish-request-fact-${marker}`], residualObjections: [], badges: [], conditionMarks: ["DEFECT"],
      reversalPoint: `publish-request-reversal-${marker}`, buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null }
  });
  return { runId, answer: buildFairShapedAnswer({ run_ref: runId, answer_id: answerId, question_line: `Should the ferry run at dawn? ${marker}` }),
    sessionId: await freshSession() };
}

/** A live PUBLISH step-up grant for `run` on its session, as the security check issues one; its raw token. */
async function grantFor(run: Run): Promise<string> {
  const grant = `publish-request-grant-${randomUUID()}`;
  await database.pool.query(`INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'PUBLISH',$5,$6,$7,NULL)`,
  [randomUUID(), hashToken("step-up-grant", grant), run.sessionId, owner.userId, run.runId, new Date(Date.now() - 1_000), new Date(Date.now() + 120_000)]);
  return grant;
}
const grantConsumed = async (grant: string): Promise<boolean> => (await database.pool.query<{ consumed: boolean }>(
  "SELECT consumed_at IS NOT NULL AS consumed FROM identity.step_up_grant WHERE token_hash=$1", [hashToken("step-up-grant", grant)])).rows[0]!.consumed;

const applicationOn = (pool: Pool) => new PostgresPublicationApplication(new PostgresPublicationRepository(pool, HASHER), CIPHER);
const requestsOn = (pool: Pool) => publishRequestsOf(new PostgresPublishRequestRepository(pool), () => undefined);
const askOf = (run: Run) => ({ runId: run.runId, authenticated: sessionOf(run.sessionId) });

async function askedRun(label: string, planTier: "free" | "premium" = "premium", digRun = false): Promise<Run> {
  const run = await finishedRun(label, planTier, digRun);
  runs.set(run.runId, run);
  return run;
}
/** The press as the route makes it: the copy as it is now, then the request. */
async function press(run: Run, grant?: string): Promise<PublishRequestPress | "NO_COPY"> {
  const token = grant ?? await grantFor(run);
  return inAccountRequest(ownerToken, async () => {
    const copy = await applicationOn(request).publicCopyOf({ ...askOf(run), answer: run.answer, source: SOURCE });
    return copy === null ? "NO_COPY" : requestsOn(request).open({ ...askOf(run), grantToken: token, answer: run.answer, copy });
  });
}
/** What the owner's page reads. */
const told = (run: Run) => inAccountRequest(ownerToken, () => requestsOn(request).readOwn(askOf(run)));
const seen = (run: Run) => inAccountRequest(ownerToken, () => requestsOn(request).markSeen(askOf(run)));
const marksOf = (list: readonly Run[]) => inAccountRequest(ownerToken, () => requestsOn(request).readOwnList({ runIds: list.map((run) => run.runId), authenticated: sessionOf(list[0]!.sessionId) }));
const due = (runId: string) => database.pool.query(`UPDATE identity.publish_request SET next_try_at = clock_timestamp() - interval '1 second',
  claimed_until = CASE WHEN claim_id IS NULL THEN NULL ELSE clock_timestamp() - interval '1 second' END WHERE run_id=$1`, [runId]);
const rowOf = async (runId: string) => (await database.pool.query(`SELECT stage, tries, ended_reason, passed_copy_digest IS NOT NULL AS passed,
  cardinality(passed_calls) AS calls, round(extract(epoch FROM next_try_at - clock_timestamp())/60)::int AS minutes, claim_id IS NOT NULL AS claimed
  FROM identity.publish_request WHERE run_id=$1`, [runId])).rows[0] as Record<string, unknown> | undefined;
/** What is public of `runId`: its snapshots and its visibility events (the list and the sitemap read these). */
const publicOf = async (runId: string) => ({
  snapshots: (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM serve.publication_snapshot WHERE run_id=$1", [runId])).rows[0]!.n,
  events: (await database.pool.query<{ state: string }>("SELECT state FROM core.run_visibility_event WHERE run_id=$1 ORDER BY at_seq", [runId])).rows.map((row) => row.state)
});


type SweepInput = Readonly<{
  /** The end-of-debate check's stored verdict; none: it has none and its AIs are down. */
  end?: "CLEAR" | "FLAGGED" | "NONE"; approved?: () => boolean; removed?: boolean; held?: boolean;
  answers?: ReadonlyMap<string, Answer | null>;
  beforePublish?: () => Promise<void>;
  /** The server dies here: the try never records anything. */
  dies?: boolean;
  gates?: PublishRequestTryDeps["gates"];
  /** What this pass may try; by default whatever is due. */
  only?: string;
}>;
/** One pass over the due requests, by the shipped sweep. */
async function sweep(steps: Readonly<Record<string, JudgeStubStep>>, input: SweepInput = {}) {
  const judge = createPartJudgeStub(steps);
  const outcomes: string[] = [];
  const requests = new PostgresPublishRequestRepository(request);
  const publications = applicationOn(request);
  const publishOne = createPublishRequestTry({
    publications, gates: input.gates ?? null, judge: () => judge, backupJudges: [],
    requests: { prepare: (...asked) => requests.prepare(...asked), publish: async (publishing) => { await input.beforePublish?.(); return requests.publish(publishing); } },
    contentCheck: (over) => createPublicationContentCheck({ ...over, recorder: new PostgresPublicationCheckRecordRepository(request), clock: () => new Date(), deadlineMs: 60_000 }),
    endGate: {
      repository: {
        ownerRefOfRun: async () => owner.ownerRef, readInFlightAttempts: async () => [],
        readRecords: async () => input.end === "NONE" ? [] : [{ final: true, synthesisOriginVersion: 1, answerVersion: 1, checkedAt: new Date(),
          outcome: input.end === "FLAGGED" ? { verdict: "FLAGGED", categories: ["HATE"] } : { verdict: "CLEAR", categories: [] } }],
        startPublishAttempt: async () => ({ attemptId: randomUUID() }), insertResult: async () => undefined
      } as unknown as PublishRequestTryDeps["endGate"]["repository"],
      readAnswerVersions: async () => new Map([[1, "The synthesis."]]), approvalCovers: async () => input.approved?.() ?? false,
      check: { port: () => null, deadlineMs: 60_000, recordSpend: async () => undefined, priceOf: () => null, clock: () => new Date(), log: () => undefined },
      deadlineMs: 60_000, inFlightWaitMs: 0, clock: () => new Date(), sleep: async () => undefined
    },
    stateOf: async () => input.removed === true ? "REMOVED" : input.held === true ? "HELD" : "SHOW",
    withContentLease: (_runId, use) => use(),
    readAnswer: async (asked) => input.answers?.has(asked.runId) === true ? input.answers.get(asked.runId)! : runs.get(asked.runId)?.answer ?? null
  });
  const swept = createPublishRequestSweep({
    requests: {
      settle: (limit) => requests.settle(limit), keepChecks: (...kept) => requests.keepChecks(...kept), holdTry: (...held) => requests.holdTry(...held),
      readDue: async (limit) => (await requests.readDue(limit)).filter((runId) => input.only === undefined || runId === input.only),
      takeTry: (...taken) => requests.takeTry(...taken),
      record: async (...recorded) => { if (input.dies === true) throw new Error("the server went down"); return requests.record(...recorded); }
    },
    publishOne: async (...asked) => { const outcome = await publishOne(...asked); outcomes.push(outcome.kind === "ENDED" ? `ENDED ${outcome.reason}` : outcome.kind); return outcome; }
  });
  swept.wake();
  await swept.idle();
  return { outcomes, judgeCalls: judge.calls.length };
}
const settle = () => new PostgresPublishRequestRepository(request).settle(100);
const review = (run: Run, ordinal: 1 | 2, outcome: "APPROVE" | "REFUSE" | null, since = "0 seconds") => {
  const reviewRef = randomUUID();
  return seeded([
    [`INSERT INTO serve.publication_review_request(review_ref,run_id,answer_id,synthesis_origin_version,ask_ordinal,asked_at) VALUES ($1,$2,$3,1,$4,clock_timestamp()+$5::interval)`,
      [reviewRef, run.runId, run.answer.answer_id, ordinal, since]],
    ...(outcome === null ? [] : [[`INSERT INTO serve.publication_review_decision(review_ref,run_id,outcome,reviewer_staff_id,decided_at,content)
      VALUES ($1,$2,$3,gen_random_uuid(),clock_timestamp()+$4::interval,'{}'::jsonb)`, [reviewRef, run.runId, outcome, since]] as const])
  ]).then(() => reviewRef);
};
const signOut = (sessionId: string) => audited("SELECT identity.revoke_session_with_audit($1,$2,clock_timestamp(),$3::jsonb)", [owner.userId, sessionId, AUDIT_SOURCE]);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  request = logins.apiPools().runtime;
  owner = await provisionStoryEncryptedOwner(database.pool);
  ownerToken = await seedLiveSession(database.pool, owner.userId);
  other = await seedSessionAccount(database.pool, "publish-request-other");
}, 600_000);

// Each test's own requests end with it, so a later test's sweep tries only its own.
afterEach(async () => {
  await database?.pool.query(`UPDATE identity.publish_request SET stage='STOPPED', ended_at=clock_timestamp(), next_try_at=NULL, claim_id=NULL, claimed_until=NULL
    WHERE ended_at IS NULL`);
});

afterAll(async () => {
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0284: the press is kept, and the site finishes it", () => {
  it("is asked once: its confirmation is spent, nothing is public, and a second press or a lost answer sent again finds the same request", async () => {
    const run = await askedRun("asked");
    const grant = await grantFor(run);
    expect(await press(run, grant)).toBe("ASKED");
    expect(await grantConsumed(grant)).toBe(true);
    expect(await told(run)).toEqual({ state: "CHECKING" });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    // The same press again (its answer was lost): the confirmation is spent, and the answer is that the request is there.
    expect(await press(run, grant)).toBe("ALREADY");
    const second = await grantFor(run);
    expect(await press(run, second)).toBe("ALREADY");
    expect(await grantConsumed(second)).toBe(false);
    expect(await sweep(ALLOW)).toEqual({ outcomes: ["PUBLISHED"], judgeCalls: PARTS });
    expect(await press(run, grant)).toBe("NO_COPY");
    // The database answers it by itself too, for a press whose copy was built the moment before.
    expect(await inAccountRequest(ownerToken, () => requestsOn(request).open({ ...askOf(run), grantToken: grant, answer: run.answer,
      copy: { digest: "0".repeat(64), pseudonym: "anyone" } }))).toBe("ALREADY_PUBLIC");
  }, 180_000);

  it("a page closed, a sign-out and AIs that are down for a day only take time: it goes public by itself, on the pressing session's name", async () => {
    const run = await askedRun("a-day");
    expect(await press(run)).toBe("ASKED");
    await signOut(run.sessionId);
    const everywhere = await freshSession();
    await audited("SELECT identity.revoke_all_sessions_with_audit($1,$2,clock_timestamp(),$3::jsonb)", [owner.userId, everywhere, AUDIT_SOURCE]);
    try {
      const pauses: unknown[] = [];
      for (let tries = 1; tries <= 7; tries += 1) {
        await due(run.runId);
        expect((await sweep({ question: DOWN, summary: DOWN, arguments: DOWN, reviews: DOWN })).outcomes).toEqual(["WAITING_FOR_AIS"]);
        const row = await rowOf(run.runId);
        expect(row).toMatchObject({ stage: "WAITING_FOR_AIS", tries, claimed: false });
        pauses.push(row!.minutes);
      }
      expect(pauses).toEqual([1, 2, 4, 8, 15, 15, 15]);
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
      await due(run.runId);
      expect(await sweep(ALLOW)).toEqual({ outcomes: ["PUBLISHED"], judgeCalls: PARTS });
      expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
      expect((await database.pool.query("SELECT session_id FROM identity.publication_event_binding WHERE run_id=$1", [run.runId])).rows).toEqual([{ session_id: run.sessionId }]);
    } finally {
      ownerToken = await seedLiveSession(database.pool, owner.userId);
      await seeded([["UPDATE identity.session SET revoked_at=NULL WHERE session_id=$1", [owner.sessionId]]]);
    }
    expect(await told(run)).toEqual({ state: "PUBLIC", public_ref: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
  }, 300_000);

  it("keeps each answer an AI gave: the next try asks only what is open, and a passed check is never asked again", async () => {
    const run = await askedRun("kept");
    expect(await press(run)).toBe("ASKED");
    expect(await sweep({ reviews: DOWN })).toEqual({ outcomes: ["WAITING_FOR_AIS"], judgeCalls: PARTS });
    expect(await rowOf(run.runId)).toMatchObject({ calls: PARTS - 1, passed: false });
    await due(run.runId);
    // The passing check is kept before the debate is published: the publish that fails here buys nothing twice.
    expect(await sweep(ALLOW, { beforePublish: async () => { throw new Error("the database went away"); } })).toEqual({ outcomes: [], judgeCalls: 1 });
    expect(await rowOf(run.runId)).toMatchObject({ passed: true, stage: "WAITING_FOR_AIS" });
    await due(run.runId);
    expect(await sweep(ALLOW)).toEqual({ outcomes: ["PUBLISHED"], judgeCalls: 0 });
  }, 180_000);

  it("a server that goes down in the middle leaves a claim that runs out, and another finishes it; two servers never try one request together", async () => {
    const run = await askedRun("restart");
    expect(await press(run)).toBe("ASKED");
    expect((await sweep({ question: DOWN }, { dies: true })).judgeCalls).toBe(PARTS);
    expect(await rowOf(run.runId)).toMatchObject({ claimed: true, stage: "CHECKING" });
    const requests = new PostgresPublishRequestRepository(request);
    await database.pool.query("UPDATE identity.publish_request SET next_try_at=clock_timestamp() WHERE run_id=$1", [run.runId]);
    expect(await requests.readDue(10)).toEqual([]);
    expect(await requests.takeTry(run.runId, 60)).toBeNull();
    await due(run.runId);
    const [one, two] = await Promise.all([requests.takeTry(run.runId, 60), new PostgresPublishRequestRepository(request).takeTry(run.runId, 60)]);
    expect([one, two].filter((taken) => taken !== null)).toHaveLength(1);
    // The claim that is not its own writes nothing.
    const stranger = randomUUID();
    expect(await requests.holdTry(run.runId, stranger, 60)).toBe(false);
    expect(await requests.keepChecks(run.runId, stranger, { passedCopyDigest: "a".repeat(64), passedCalls: [] })).toBe(false);
    expect(await requests.record(run.runId, stranger, { stage: "ENDED", reason: "NOT_ALLOWED" })).toBe("NOT_TAKEN");
    expect(await requests.prepare(run.runId, stranger, randomUUID())).toEqual({ outcome: "NOT_TAKEN", grantTokenHash: null });
    await due(run.runId);
    expect((await sweep(ALLOW)).outcomes).toEqual(["PUBLISHED"]);
  }, 180_000);

  it("a refusal ends it with the check's statement; the list marks it until the owner's page has told it, and a new press starts afresh", async () => {
    const run = await askedRun("refused");
    expect(await press(run)).toBe("ASKED");
    expect(await marksOf([run])).toEqual(new Map([[run.runId, "WAITING"]]));
    expect((await sweep(BLOCK)).outcomes).toEqual(["ENDED REFUSED"]);
    expect(await told(run)).toEqual({ state: "ENDED", reason: "REFUSED", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" } });
    expect(await marksOf([run])).toEqual(new Map([[run.runId, "NOT_PUBLISHED"]]));
    await seen(run);
    expect(await marksOf([run])).toEqual(new Map());
    expect(await press(run)).toBe("ASKED");
    expect(await rowOf(run.runId)).toMatchObject({ stage: "CHECKING", tries: 0, calls: 0, ended_reason: null });
  }, 180_000);

  it("the person stops it, even while a try works; only its owner can", async () => {
    const run = await askedRun("stopped");
    expect(await press(run)).toBe("ASKED");
    const theirs = new PostgresPublishRequestRepository(request);
    expect(await inAccountRequest(other.token, () => theirs.cancel(other.ownerRef, run.runId))).toBe("NOT_OPEN");
    await expect(inAccountRequest(other.token, () => theirs.cancel(owner.ownerRef, run.runId))).rejects.toMatchObject({ code: "42501" });
    expect(await inAccountRequest(other.token, () => theirs.readOwn(owner.ownerRef, run.runId))).toBeNull();
    const stop = () => inAccountRequest(ownerToken, () => requestsOn(request).cancel(askOf(run)));
    expect((await sweep(ALLOW, { beforePublish: async () => { expect(await stop()).toBe("STOPPED"); } })).outcomes).toEqual(["NOT_TAKEN"]);
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    expect(await told(run)).toEqual({ state: "NONE" });
    expect(await stop()).toBe("NOT_OPEN");
  }, 180_000);
});

describe("0284: what stops it, each with its own reason", () => {
  const passkeys: string[] = [];
  const bump = (table: "account_security_hold", column: "security_epoch") => database.pool.query(`INSERT INTO identity.${table}(user_id,${column}) VALUES ($1,1)
    ON CONFLICT (user_id) DO UPDATE SET ${column}=identity.${table}.${column}+1`, [owner.userId]).then(() => undefined);
  const recovered = () => database.pool.query(`INSERT INTO identity.consumer_recovery_gate(user_id,epoch) VALUES ($1,1)
    ON CONFLICT (user_id) DO UPDATE SET epoch=identity.consumer_recovery_gate.epoch+1`, [owner.userId]).then(() => undefined);
  const erasureId = randomUUID();
  const cases: readonly (readonly [string, string, () => Promise<unknown>, (() => Promise<unknown>)?])[] = [
    ["a password reset", "ACCOUNT_RECOVERED", () => bump("account_security_hold", "security_epoch")],
    ["a recovered account", "ACCOUNT_RECOVERED", recovered],
    ["a recovered account, which removes its passkeys too", "ACCOUNT_RECOVERED", async () => { await recovered(); await removePasskey(passkeys[0]!); }],
    ["a removed passkey", "PASSKEY_REMOVED", () => removePasskey(passkeys[1]!)],
    ["an account that is closing", "ACCOUNT_CLOSING", () => database.pool.query(`INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at)
      VALUES($1,$2,clock_timestamp(),clock_timestamp()+interval '1 day')`, [erasureId, owner.userId]),
    () => database.pool.query("UPDATE identity.account_erasure_request SET cancelled_at=clock_timestamp() WHERE erasure_id=$1", [erasureId])],
    ["a locked account", "ACCOUNT_LOCKED", () => database.pool.query(`INSERT INTO identity.account_security_hold(user_id,held) VALUES ($1,true)
      ON CONFLICT (user_id) DO UPDATE SET held=true`, [owner.userId]), () => database.pool.query("UPDATE identity.account_security_hold SET held=false WHERE user_id=$1", [owner.userId])]
  ];
  beforeAll(async () => { for (let at = 0; at < 6; at += 1) passkeys.push(await addPasskey()); });

  for (const [what, reason, happens, after] of cases) {
    it(`${what}: ${reason}, whether it comes while the request waits or between the checks and the publish`, async () => {
      const [waiting, late] = [await askedRun("waits"), await askedRun("late")];
      expect(await press(waiting)).toBe("ASKED");
      expect(await press(late)).toBe("ASKED");
      try {
        expect((await sweep(ALLOW, { only: late.runId, beforePublish: async () => { await happens(); } })).outcomes).toEqual(["NOT_TAKEN"]);
        expect((await sweep(ALLOW)).judgeCalls).toBe(0);
        for (const run of [waiting, late]) {
          expect(await told(run)).toEqual({ state: "ENDED", reason });
          expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
        }
      } finally { await after?.(); }
    }, 180_000);
  }

  it("a backup email the person confirmed raises the account's number and stops nothing; a reset beside it does", async () => {
    const [run, both] = [await askedRun("backup"), await askedRun("backup-and-reset")];
    expect(await press(run)).toBe("ASKED");
    expect(await press(both)).toBe("ASKED");
    await bump("account_security_hold", "security_epoch");
    await seeded([[`INSERT INTO identity.backup_email_control(challenge_id,user_id,channel_id,backup_snapshot,primary_snapshot,password_snapshot,security_epoch,factor_id,factor_snapshot,
      factor_verified_at,register_version,link_hash,expires_at,stage,verified_at) VALUES (gen_random_uuid(),$1,gen_random_uuid(),'{}','{}','x',1,gen_random_uuid(),'{}',now(),1,$2,now(),'VERIFIED',clock_timestamp())`,
    [owner.userId, `sha256:${randomBytes(32).toString("hex")}`]]]);
    expect((await sweep(ALLOW, { only: run.runId })).outcomes).toEqual(["PUBLISHED"]);
    await bump("account_security_hold", "security_epoch");
    await settle();
    expect(await told(both)).toEqual({ state: "ENDED", reason: "ACCOUNT_RECOVERED" });
  }, 180_000);

  it("passkeys added after the press, or removed before it, stop nothing", async () => {
    await removePasskey(passkeys[2]!);
    const run = await askedRun("passkeys");
    expect(await press(run)).toBe("ASKED");
    await addPasskey();
    expect((await sweep(ALLOW)).outcomes).toEqual(["PUBLISHED"]);
  }, 180_000);

  it("another answer, another copy and a removed debate end it before any AI is asked; an erased one and one that changed hands too", async () => {
    const [version, copy, removed, erased, hands] = [await askedRun("version"), await askedRun("copy"), await askedRun("removed"), await askedRun("erased"), await askedRun("hands")];
    for (const run of [version, copy, removed, erased, hands]) expect(await press(run)).toBe("ASKED");
    const answers = new Map([[version.runId, { ...version.answer, answer_version: 2 }], [copy.runId, { ...copy.answer, question_line: "Another question?" }]]);
    expect(await sweep(ALLOW, { only: version.runId, answers })).toEqual({ outcomes: ["ENDED ANSWER_CHANGED"], judgeCalls: 0 });
    expect(await sweep(ALLOW, { only: copy.runId, answers })).toEqual({ outcomes: ["ENDED ANSWER_CHANGED"], judgeCalls: 0 });
    expect(await sweep(ALLOW, { only: removed.runId, answers: new Map([[removed.runId, null]]), removed: true })).toEqual({ outcomes: ["ENDED REMOVED"], judgeCalls: 0 });
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [erased.runId]],
      ["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [hands.runId, other.ownerRef]]]);
    await settle();
    expect([(await rowOf(erased.runId))!.ended_reason, (await rowOf(hands.runId))!.ended_reason]).toEqual(["DELETED", "NOT_ALLOWED"]);
    // Whoever has the debate now reads nothing of the person who pressed.
    expect(await inAccountRequest(other.token, () => new PostgresPublishRequestRepository(request).readOwn(other.ownerRef, hands.runId))).toBeNull();
  }, 240_000);

  it("a name changed between the checks and the publish ends it; one changed before it too", async () => {
    const [early, late] = [await askedRun("name-early"), await askedRun("name-late")];
    expect(await press(late)).toBe("ASKED");
    expect(await press(early)).toBe("ASKED");
    expect((await sweep(ALLOW, { only: late.runId, beforePublish: () => forcePenName(`renamed-${randomUUID()}`) })).outcomes).toEqual(["NOT_TAKEN"]);
    await settle();
    for (const run of [early, late]) expect(await told(run)).toEqual({ state: "ENDED", reason: "PEN_NAME_CHANGED" });
  }, 180_000);

  it("a Free debate and a dig are never asked for, and a confirmation that ran out says so", async () => {
    expect(await press(await askedRun("free", "free"))).toBe("NOT_ALLOWED");
    expect(await press(await askedRun("dig", "premium", true))).toBe("NO_COPY");
    const run = await askedRun("expired-grant");
    const grant = await grantFor(run);
    await database.pool.query("UPDATE identity.step_up_grant SET issued_at=now()-interval '10 minutes', expires_at=now()-interval '5 minutes' WHERE token_hash=$1", [hashToken("step-up-grant", grant)]);
    expect(await press(run, grant)).toBe("CONFIRMATION_EXPIRED");
    expect(await told(run)).toEqual({ state: "NONE" });
  }, 180_000);
});

describe("0284: a debate the end-of-debate check marked", () => {
  const FLAGGED = { end: "FLAGGED" } as const;
  it("is refused by the other check first, so nobody on the team reads a debate that could not go public anyway", async () => {
    const run = await askedRun("marked-refused");
    expect(await press(run)).toBe("ASKED");
    expect((await sweep(BLOCK, FLAGGED)).outcomes).toEqual(["ENDED REFUSED"]);
  }, 180_000);

  it("waits for its owner, then for the team, and goes public by itself when they approve, with the paid check asked once", async () => {
    const run = await askedRun("approved");
    expect(await press(run)).toBe("ASKED");
    expect(await sweep(ALLOW, FLAGGED)).toEqual({ outcomes: ["NEEDS_TEAM"], judgeCalls: PARTS });
    expect(await told(run)).toEqual({ state: "NEEDS_TEAM" });
    // The person is not hurried: nothing is due, and nothing is tried.
    expect(await sweep(ALLOW, FLAGGED)).toEqual({ outcomes: [], judgeCalls: 0 });
    const asked = await review(run, 1, null);
    expect(await told(run)).toEqual({ state: "WITH_TEAM" });
    await settle();
    expect(await rowOf(run.runId)).toMatchObject({ stage: "WITH_TEAM" });
    await seeded([[`INSERT INTO serve.publication_review_decision(review_ref,run_id,outcome,reviewer_staff_id,decided_at,content)
      VALUES ($1,$2,'APPROVE',gen_random_uuid(),clock_timestamp(),'{}'::jsonb)`, [asked, run.runId]]]);
    expect(await sweep(ALLOW, { ...FLAGGED, approved: () => true })).toEqual({ outcomes: ["PUBLISHED"], judgeCalls: 0 });
  }, 180_000);

  it("ends when the team refuses it; a refusal from before the press leaves the second asking open", async () => {
    const [run, again] = [await askedRun("team-refused"), await askedRun("team-again")];
    await review(again, 1, "REFUSE", "-1 hour");
    for (const each of [run, again]) expect(await press(each)).toBe("ASKED");
    expect((await sweep(ALLOW, FLAGGED)).outcomes).toEqual(["NEEDS_TEAM", "NEEDS_TEAM"]);
    await review(run, 1, "REFUSE");
    await settle();
    expect(await told(run)).toEqual({ state: "ENDED", reason: "TEAM_REFUSED" });
    expect(await told(again)).toEqual({ state: "NEEDS_TEAM" });
  }, 180_000);
});

describe("0284: beside the release before, the deletion, the pages and the logins", () => {
  it("a wait the release before opened takes no request beside it and is finished by its own sweep; a debate it published ends the request", async () => {
    const run = await askedRun("older-wait");
    const waits = new PostgresPublishWaitRepository(request);
    const [older, newer] = [await grantFor(run), await grantFor(run)];
    expect(await inAccountRequest(ownerToken, async () => waits.open({ runId: run.runId, userId: owner.userId, ownerRef: owner.ownerRef, sessionId: run.sessionId,
      grantTokenHash: hashToken("step-up-grant", older), answerId: run.answer.answer_id, answerVersion: 1,
      publicCopyDigest: (await applicationOn(request).publicCopyDigest({ ...askOf(run), answer: run.answer, source: SOURCE }))! }))).toBe("WAITING");
    expect(await press(run)).toBe("ALREADY");
    expect(await told(run)).toEqual({ state: "NONE" });
    expect(await rowOf(run.runId)).toBeUndefined();
    await database.pool.query("UPDATE identity.publish_wait SET outcome='CANCELLED', ended_at=clock_timestamp() WHERE run_id=$1", [run.runId]);
    // The release before publishes a debate whose request this one holds: the request is over, not tried again.
    expect(await press(run)).toBe("ASKED");
    const published = await inAccountRequest(ownerToken, async () => applicationOn(request).publish({ ...askOf(run), answer: run.answer, grantToken: newer, source: SOURCE,
      contentCheck: { check: async () => ({ outcome: "ALLOW" }) } }));
    expect(published?.state).toBe("PUBLISHED");
    expect(await sweep(ALLOW)).toEqual({ outcomes: [], judgeCalls: 0 });
    expect(await told(run)).toMatchObject({ state: "PUBLIC" });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
  }, 180_000);

  for (const first of ["publish", "deletion"] as const) {
    it(`a deletion and the publish at the same moment (the ${first} first) never cross: the second waits for the first and finds what it did`, async () => {
      const run = await askedRun(`race-${first}`);
      expect(await press(run)).toBe("ASKED");
      const requests = new PostgresPublishRequestRepository(request);
      const taken = (await requests.takeTry(run.runId, 60))!;
      const ref = randomUUID();
      const prepared = await requests.prepare(run.runId, taken.claimId, ref);
      expect(prepared.outcome).toBe("PREPARED");
      const pseudonym = (await database.pool.query<{ pseudonym: string }>('SELECT pseudonym FROM identity."user" WHERE user_id=$1', [owner.userId])).rows[0]!.pseudonym;
      const envelope = { v: 1, keyId: `publication-snapshot:${ref}:v1`, nonce: "AAAA", tag: "AAAA", ct: "YQ==" };
      const holder = await database.pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query("SET LOCAL lock_timeout = '20s'");
        const publish = "SELECT core.publish_requested_debate($1,$2,$3,$4,$5::jsonb,clock_timestamp(),$6) AS outcome";
        const values = [run.runId, taken.claimId, ref, prepared.grantTokenHash, JSON.stringify(envelope), pseudonym];
        // A deletion takes the debate's row before it marks it, and refuses one that is public.
        const lock = "SELECT core.current_publication_of_run(run_id) IS NOT NULL AS public FROM core.run WHERE run_id=$1 FOR UPDATE";
        let second: Promise<unknown>;
        if (first === "publish") {
          expect((await holder.query(publish, values)).rows).toEqual([{ outcome: "PUBLISHED" }]);
          second = database.pool.query(lock, [run.runId]).then((read) => read.rows[0].public);
        } else {
          expect((await holder.query(lock, [run.runId])).rows).toEqual([{ public: false }]);
          await holder.query("SET LOCAL session_replication_role = 'replica'");
          await holder.query("INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [run.runId]);
          second = database.pool.query(publish, values).then((read) => read.rows[0].outcome);
        }
        let settled = false;
        void second.then(() => { settled = true; }, () => { settled = true; });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(settled).toBe(false);
        await holder.query("COMMIT");
        if (first === "deletion") expect(await second).toBe("NOT_TAKEN");
        else await second;
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
      }
      expect(await publicOf(run.runId)).toEqual(first === "publish" ? { snapshots: 1, events: ["PUBLISHED"] } : { snapshots: 0, events: [] });
    }, 120_000);
  }

  it("moves an open page's mark exactly when what the page reads changes, and the list's when a row's mark does", async () => {
    const run = await askedRun("marks");
    // The step's own two marks, alone: the marks they stand beside move for reasons of their own.
    const markOf = async (sql: string, values: readonly unknown[]): Promise<string> => (await request.query<{ mark: string }>(sql, [...values])).rows[0]?.mark ?? "GONE";
    const beside = new PostgresLiveMarksRepository(request, { list: [PUBLISH_REQUEST_LIVE_MARKS.list], debate: [PUBLISH_REQUEST_LIVE_MARKS.debate] });
    const joined = async () => [(await beside.debateMarks([{ ownerRef: owner.ownerRef, runId: run.runId }]))[0]!.mark, (await beside.ownMarks([owner.ownerRef])).get(owner.ownerRef)];
    const before = await joined();
    const page = watchMarks<unknown>({
      mark: (ref) => markOf(`SELECT mark FROM ${PUBLISH_REQUEST_LIVE_MARKS.debate}($1::uuid[],$2::uuid[])`, [[owner.ownerRef], [ref]]),
      read: async () => { const state = await told(run); return { value: state, text: JSON.stringify(state) }; } });
    const list = watchMarks<unknown>({
      mark: () => markOf(`SELECT mark FROM ${PUBLISH_REQUEST_LIVE_MARKS.list}($1::uuid[])`, [[owner.ownerRef]]),
      read: async () => { const read = Object.fromEntries(await marksOf([...runs.values()])); return { value: read, text: JSON.stringify(read) }; } });
    const look = async (state: unknown) => { expect((await page.look(run.runId)).value).toMatchObject(state as object); await list.look(owner.ownerRef); };
    await look({ state: "NONE" });
    await press(run);
    await look({ state: "CHECKING" });
    // And the open pages' own read carries both.
    expect((await joined()).map((mark, at) => mark !== before[at])).toEqual([true, true]);
    const requests = new PostgresPublishRequestRepository(request);
    const taken = (await requests.takeTry(run.runId, 60))!;
    await look({ state: "CHECKING" });
    await requests.record(run.runId, taken.claimId, { stage: "WAITING_FOR_AIS" });
    await look({ state: "WAITING_FOR_AIS", next_try_at: expect.any(String) });
    await due(run.runId);
    const again = (await requests.takeTry(run.runId, 60))!;
    await look({ state: "WAITING_FOR_AIS", next_try_at: null });
    await requests.record(run.runId, again.claimId, { stage: "NEEDS_TEAM", reviewOrigin: 1 });
    await look({ state: "NEEDS_TEAM" });
    await review(run, 1, null);
    await look({ state: "WITH_TEAM" });
    await settle();
    await look({ state: "WITH_TEAM" });
    await seeded([["UPDATE identity.publish_request SET stage='CHECKING', next_try_at=clock_timestamp() WHERE run_id=$1", [run.runId]]]);
    await look({ state: "CHECKING" });
    expect((await sweep(BLOCK)).outcomes).toEqual(["ENDED REFUSED"]);
    await look({ state: "ENDED", reason: "REFUSED" });
    await seen(run);
    await look({ state: "ENDED", reason: "REFUSED" });
    expect(page.moves.length).toBe(7);
    expect(list.moves.length).toBe(3);
  }, 180_000);

  it("tells the team's alarm of the requests that wait for the AIs, and only of those", async () => {
    const requests = new PostgresPublishRequestRepository(request);
    expect(await requests.readWaiting()).toEqual({ items: 0, oldestSince: null, runId: null });
    const [waits, marked] = [await askedRun("alarm"), await askedRun("alarm-marked")];
    for (const run of [waits, marked]) await press(run);
    await sweep({ question: DOWN }, { only: waits.runId });
    await sweep(ALLOW, { only: marked.runId, end: "FLAGGED" });
    const first = await requests.readWaiting();
    expect(first).toEqual({ items: 1, oldestSince: expect.any(Date), runId: waits.runId });
    // Since when it waits is since its first unanswered try, not its last one.
    await due(waits.runId);
    await sweep({ question: DOWN }, { only: waits.runId });
    expect(await requests.readWaiting()).toEqual(first);
  }, 180_000);

  it("goes with the erased debate, and only then", async () => {
    const run = await askedRun("forget");
    await press(run);
    const forget = "SELECT erasure_publish_request.forget_erased_debate($1) AS rows";
    await expect(database.pool.query(forget, [run.runId])).rejects.toMatchObject({ code: "55000" });
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [run.runId]]]);
    expect((await database.pool.query(forget, [run.runId])).rows).toEqual([{ rows: 1 }]);
    expect(await rowOf(run.runId)).toBeUndefined();
  }, 120_000);

  it("lets the release before start beside it: the erasure login gains nothing in the schemas that release counts, and this release counts the new one", async () => {
    const seen = "SELECT n.nspname || '.' || p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ANY($1::text[]) "
      + "AND has_function_privilege('debateai_erasure_runtime', p.oid, 'EXECUTE') AND p.proname LIKE $2 ORDER BY 1";
    const counted = ["identity", "core", "serve", "erasure_reconcile", "erasure_digs", "erasure_dig_rule", "erasure_held_copy"];
    expect((await database.pool.query(seen, [counted, "%publish\\_wait%"])).rows).toEqual([{ name: "identity.forget_erased_debate_publish_wait" }]);
    expect((await database.pool.query(seen, [counted, "%publish\\_request%"])).rows).toEqual([]);
    expect((await database.pool.query(seen, [["erasure_publish_request"], "%"])).rows).toEqual([{ name: "erasure_publish_request.forget_erased_debate" }]);
    const suffix = randomBytes(5).toString("hex"), password = "publish-request-test-only";
    const login = { runtime: `publish_request_runtime_${suffix}`, erasure: `publish_request_erasure_${suffix}` };
    const poolOf = (user: string) => {
      const url = new URL(database.connectionString);
      url.username = user; url.password = password;
      return new PgPool({ connectionString: url.toString(), max: 1 });
    };
    await database.pool.query(`CREATE ROLE ${login.runtime} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      CREATE ROLE ${login.erasure} LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}';
      GRANT debateai_runtime TO ${login.runtime}; GRANT debateai_erasure_runtime TO ${login.erasure}`);
    const [runtimePool, erasurePool] = [poolOf(login.runtime), poolOf(login.erasure)];
    try {
      await expect(assertAccountErasureDatabaseRole(runtimePool, erasurePool)).resolves.toBeUndefined();
    } finally {
      await runtimePool.end();
      await erasurePool.end();
      await database.pool.query(`DROP ROLE ${login.runtime}; DROP ROLE ${login.erasure}`);
    }
  }, 120_000);

  it("runs only on the logins it is for: the sweep never inside a person's request; and the step applies twice", async () => {
    const run = await askedRun("logins");
    const sweeps: readonly ((on: PostgresPublishRequestRepository) => Promise<unknown>)[] = [(on) => on.settle(1), (on) => on.readDue(1), (on) => on.takeTry(run.runId, 60)];
    for (const call of sweeps) {
      await expect(inAccountRequest(ownerToken, () => call(new PostgresPublishRequestRepository(request)))).rejects.toMatchObject({ code: "42501" });
    }
    await press(run);
    await database.pool.query(await readFile(new URL("../../migrations/0284_publish_requests.sql", import.meta.url), "utf8"));
    expect(await told(run)).toEqual({ state: "CHECKING" });
  }, 120_000);
});
