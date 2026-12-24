// tests/integration/publish-requests-0296.test.ts
// Migration 0296 on real PostgreSQL: Make public is a request the site keeps and finishes by itself. Every row is written by the code that
// writes it in the product: the press by its own function on the request login inside the owner's request (with a live step-up grant and the
// digest of the copy it would publish), each try by the shipped sweep, the shipped composition of its two checks and the shipped publish
// path, on the system login. The judge's answers and the end-of-debate check's stored verdict are scripted; a next try is made due by hand
// instead of waiting for it. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool as PgPool } from "pg";
import { buildApi, CSRF_COOKIE_NAME, SESSION_COOKIE_NAME, type AskApplication } from "@debateai/api";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { RunVisibilitySchema, type Answer, type EndGame, type PublicDebate } from "@debateai/contract";
import { setTeamAlarmSink, teamAlarm } from "@debateai/kernel";
import { readRunTotals } from "@debateai/serve";
import { MemoryPublicationKeyStore, PublicationCipher, hashToken, loadKek, type AuditContextHasher } from "../../packages/crypto/src/index.js";
import {
  configureContentEncryption, contentCipherFor, createTeamAlarmRowWriter, migrate, PostgresAccountErasureRepository, PostgresPathResultsRepository, PostgresPrivateRunErasureRepository, privateContentStays, PrivateRunErasureCoordinator, PostgresPublicationCheckRecordRepository, PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicationRepository, PostgresPublishRequestRepository, PostgresPublishWaitRepository, PostgresWorkAlarmRepository,
  PUBLISH_REQUEST_LIVE_MARKS, type Pool, type PublishRequestPress
} from "@debateai/db";
import { assertAccountErasureDatabaseRole } from "../../packages/db/src/account-erasure.js";
import { PostgresDebateDeletionRepository } from "../../packages/db/src/debate-deletion.js";
import { PostgresAccountErasureApplication } from "../../apps/api/src/account-erasure.js";
import { PostgresLiveMarksRepository } from "../../apps/api/src/live/marks.js";
import { PostgresPublicationApplication, type PublicEndGameReader } from "../../apps/api/src/publications.js";
import { createPublicationContentCheck, PublicationJudgeFailure } from "../../apps/api/src/publication-check/check.js";
import { WorkAlarms, workAlarmSource } from "../../apps/api/src/work-alarms.js";
import { createPublishRequestSweep, publishRequestsOf } from "../../apps/api/src/publish-request.js";
import { publishWaitsOf } from "../../apps/api/src/publish-wait.js";
import { createPublishRequestTry, type PublishRequestTryDeps } from "../../apps/api/src/publish-request-try.js";
import type { AuthenticatedSession } from "../../apps/api/src/sessions.js";
import { createPartJudgeStub, fieldsOf, type JudgeStubStep } from "../support/hs-s02-judge-stub.js";
import { watchMarks } from "../support/live-mark-watch.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { PUBLIC_SETTLED, endGameAnswer, publicEndGame, textsOfEndGame } from "../support/public-end-game-fixture.js";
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
/** An AI that replies, and is paid, and will not read the text. */
const DECLINED = new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true, true, false, false, true);
/** A reply that is no answer in the check's form. */
const USELESS = "I cannot help with that.";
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
async function grantFor(run: Run, action: "PUBLISH" | "DELETE_PRIVATE_DEBATE" = "PUBLISH"): Promise<string> {
  const grant = `publish-request-grant-${randomUUID()}`;
  await database.pool.query(`INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,$8,$5,$6,$7,NULL)`,
  [randomUUID(), hashToken("step-up-grant", grant), run.sessionId, owner.userId, run.runId, new Date(Date.now() - 1_000), new Date(Date.now() + 120_000), action]);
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
async function press(run: Run, grant?: string, application = applicationOn(request)): Promise<PublishRequestPress | "NO_COPY"> {
  const token = grant ?? await grantFor(run);
  return inAccountRequest(ownerToken, async () => {
    const copy = await application.publicCopyOf({ ...askOf(run), answer: run.answer, source: SOURCE });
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
  application?: PostgresPublicationApplication;
  /** Runs as each AI call of the pass is answered, with the text that AI read. */
  whileRead?: (read: string) => void;
  /** What happens while the AI calls of the pass are out: none is answered before it is over. */
  whileAsked?: () => Promise<unknown>;
}>;
/** What the latest refusal of a pass named, as a version of the text would be prepared from. */
let refusedNow: unknown;
/** One pass over the due requests, by the shipped sweep. */
async function sweep(steps: Readonly<Record<string, JudgeStubStep>>, input: SweepInput = {}) {
  const stub = createPartJudgeStub(steps);
  const judge = { ...stub, complete: async (asked: Parameters<typeof stub.complete>[0]) => { const answering = stub.complete(asked).then((given) => ({ given }), (failure: unknown) => ({ failure })); await input.whileAsked?.();
    const ended = await answering; if ("failure" in ended) throw ended.failure; const answer = ended.given; input.whileRead?.(fieldsOf(asked.packet).map((field) => field.content).join("\n")); return answer; } };
  const outcomes: string[] = [];
  const alarms: unknown[] = [];
  const requests = new PostgresPublishRequestRepository(request);
  const publications = input.application ?? applicationOn(request);
  const publishOne = createPublishRequestTry({
    publications, gates: input.gates ?? null, judge: () => judge, backupJudges: [],
    requests: { prepare: (...asked) => requests.prepare(...asked), publish: async (publishing) => { await input.beforePublish?.(); return requests.publish(publishing); } },
    contentCheck: (over) => createPublicationContentCheck({ ...over, recorder: new PostgresPublicationCheckRecordRepository(request), clock: () => new Date(), deadlineMs: 60_000,
      mayStillSend: (runId) => privateContentStays(request, runId) }),
    endGate: {
      repository: {
        ownerRefOfRun: async () => owner.ownerRef, readInFlightAttempts: async () => [],
        readRecords: async () => input.end === "NONE" ? [] : [{ final: true, synthesisOriginVersion: 1, answerVersion: 1, checkedAt: new Date(),
          outcome: input.end === "FLAGGED" ? { verdict: "FLAGGED", categories: ["HATE"] } : { verdict: "CLEAR", categories: [] } }],
        startPublishAttempt: async () => ({ attemptId: randomUUID() }), insertResult: async () => undefined
      } as unknown as PublishRequestTryDeps["endGate"]["repository"],
      readAnswerVersions: async () => new Map([[1, "The synthesis."]]), approvalCovers: async () => input.approved?.() ?? false,
      check: { port: () => null, deadlineMs: 60_000, recordSpend: async () => undefined, priceOf: () => null, clock: () => new Date(), log: () => undefined, mayStillSend: (runId) => privateContentStays(request, runId) },
      deadlineMs: 60_000, inFlightWaitMs: 0, clock: () => new Date(), sleep: async () => undefined
    },
    stateOf: async () => input.removed === true ? "REMOVED" : input.held === true ? "HELD" : "SHOW",
    withContentLease: (_runId, use) => use(),
    readAnswer: async (asked) => input.answers?.has(asked.runId) === true ? input.answers.get(asked.runId)! : runs.get(asked.runId)?.answer ?? null
  });
  const swept = createPublishRequestSweep({
    tellTeam: (alarm, facts) => { alarms.push([alarm, facts]); teamAlarm(alarm, facts); },
    requests: {
      settle: (limit) => requests.settle(limit), keepChecks: (...kept) => requests.keepChecks(...kept), holdTry: (...held) => requests.holdTry(...held),
      readDue: async (limit) => (await requests.readDue(limit)).filter((runId) => input.only === undefined || runId === input.only),
      takeTry: (...taken) => requests.takeTry(...taken),
      record: async (...recorded) => { if (input.dies === true) throw new Error("the server went down"); return requests.record(...recorded); }
    },
    publishOne: async (...asked) => { const outcome = await publishOne(...asked); if (outcome.kind === "ENDED" && outcome.reason === "REFUSED") refusedNow = outcome.refused; outcomes.push(outcome.kind === "ENDED" ? `ENDED ${outcome.reason}` : outcome.kind); return outcome; }
  });
  swept.wake();
  await swept.idle();
  return { outcomes, judgeCalls: stub.calls.length, ...(alarms.length === 0 ? {} : { alarms }) };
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
  configureContentEncryption(request, contentCipherFor(database.pool)!);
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

describe("0296: the press is kept, and the site finishes it", () => {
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

describe("0296: a copy the check said no to is not asked about again", () => {
  /** The same debate with one word more in its question: another copy. */
  const reworded = (run: Run, word: string): Run => {
    const changed = { ...run, answer: { ...run.answer, question_line: `${run.answer.question_line} ${word}` } };
    runs.set(run.runId, changed);
    return changed;
  };
  const refusalsOf = async (run: Run): Promise<number> => (await database.pool.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM identity.publish_refusal WHERE run_id=$1", [run.runId])).rows[0]!.n;
  /** Presses and lets the sweep try once, with AIs that would answer so. */
  const pressed = async (run: Run, steps: Readonly<Record<string, JudgeStubStep>>, input: SweepInput = {}) => {
    runs.set(run.runId, run);
    expect(await press(run)).toBe("ASKED");
    return sweep(steps, { only: run.runId, ...input });
  };
  const REFUSED_AT_ONCE = { outcomes: ["ENDED REFUSED"], judgeCalls: 0 };

  it("the same text pressed again is refused at once with the same reasons, however often, though every AI would allow it now or none answers", async () => {
    const run = await askedRun("same-text");
    expect(await pressed(run, BLOCK)).toEqual({ outcomes: ["ENDED REFUSED"], judgeCalls: PARTS });
    const first = await told(run);
    const kept = async () => (await database.pool.query("SELECT * FROM identity.publish_refusal WHERE run_id=$1", [run.runId])).rows;
    const [once, named] = [await kept(), refusedNow];
    refusedNow = undefined;
    expect(await pressed(run, ALLOW)).toEqual(REFUSED_AT_ONCE);
    expect(refusedNow).toEqual(named);
    // The page is told that this very text was refused before, which the first refusal was not.
    expect(first).not.toHaveProperty("same_text");
    expect(await told(run)).toEqual({ ...first, same_text: true });
    // The end-of-debate check is not asked either: with none of its answers and no AI, a press would otherwise wait.
    expect(await pressed(run, ALLOW, { end: "NONE" })).toEqual(REFUSED_AT_ONCE);
    // Nor after a press that was stopped before its try.
    expect(await press(run)).toBe("ASKED");
    expect(await inAccountRequest(ownerToken, () => requestsOn(request).cancel(askOf(run)))).toBe("STOPPED");
    expect(await pressed(run, ALLOW)).toEqual(REFUSED_AT_ONCE);
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    // What is kept is a digest, codes and two times; a refusal told again changes none of it.
    expect(await kept()).toEqual(once);
    expect(once).toEqual([{ run_id: run.runId,
      owner_ref: owner.ownerRef, copy_digest: expect.stringMatching(/^[0-9a-f]{64}$/u), statement: (first as { statement: unknown }).statement,
      refused: [{ kind: "QUESTION", refusedFor: [expect.stringMatching(/^(PERSONAL|CONTENT)$/u)] }], asked_at: expect.any(Date), refused_at: expect.any(Date) }]);
  }, 180_000);

  it("a no that comes after the person stopped the request is kept: the same text pressed again is refused at once", async () => {
    const run = await askedRun("no-after-stop");
    const stop = () => inAccountRequest(ownerToken, () => requestsOn(request).cancel(askOf(run)));
    expect(await pressed(run, BLOCK, { whileAsked: stop })).toMatchObject({ outcomes: ["ENDED REFUSED"] });
    expect(await told(run)).toEqual({ state: "NONE" });
    expect(await pressed(run, ALLOW)).toEqual(REFUSED_AT_ONCE);
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 180_000);

  it("a no that comes after a new press of the same text ends that press too; one of another text goes on", async () => {
    const run = await askedRun("no-after-new-press");
    /** The person stops it and presses again, on `next`, while the AIs of the first press still read. */
    const stopAndPress = (first: Run, next: Run) => {
      let once: Promise<unknown> | null = null;
      return () => once ??= inAccountRequest(ownerToken, () => requestsOn(request).cancel(askOf(first))).then(() => { runs.set(next.runId, next); return press(next); });
    };
    expect(await pressed(run, BLOCK, { whileAsked: stopAndPress(run, run) })).toEqual({ outcomes: ["ENDED REFUSED"], judgeCalls: PARTS });
    expect(await told(run)).toMatchObject({ state: "ENDED", reason: "REFUSED" });
    // The other text is read for itself.
    const older = await askedRun("no-after-other-press");
    const other = { ...older, answer: { ...older.answer, question_line: `${older.answer.question_line} Truly` } };
    expect(await pressed(older, BLOCK, { whileAsked: stopAndPress(older, other) })).toEqual({ outcomes: ["ENDED REFUSED", "ENDED REFUSED"], judgeCalls: 2 * PARTS });
    expect(await refusalsOf(older)).toBe(2);
  }, 180_000);

  it("one word more is another text and is checked; each refused text stays refused, and one that is allowed goes public", async () => {
    const run = await askedRun("reworded");
    expect(await pressed(run, BLOCK)).toEqual({ outcomes: ["ENDED REFUSED"], judgeCalls: PARTS });
    const second = reworded(run, "Truly");
    expect(await pressed(second, BLOCK)).toEqual({ outcomes: ["ENDED REFUSED"], judgeCalls: PARTS });
    expect(await pressed(run, ALLOW)).toEqual(REFUSED_AT_ONCE);
    expect(await pressed(second, ALLOW)).toEqual(REFUSED_AT_ONCE);
    expect(await refusalsOf(run)).toBe(2);
    expect(await pressed(reworded(run, "Now"), ALLOW)).toEqual({ outcomes: ["PUBLISHED"], judgeCalls: PARTS });
  }, 180_000);

  it("the person's download lists every refused press whose text is still kept, each once, with its codes and never the digest", async () => {
    const run = await askedRun("in-the-download");
    await pressed(run, BLOCK);
    expect(await pressed(reworded(run, "Twice"), ALLOW)).toMatchObject({ outcomes: ["PUBLISHED"] });
    const [exportId, lease] = [randomUUID(), randomUUID()];
    await database.pool.query(`INSERT INTO identity.data_export(export_id,user_id,session_id,locale,status,requested_at,attempts,lease_owner,lease_until)
      VALUES ($1,$2,$3,'en','PREPARING',clock_timestamp(),1,$4,clock_timestamp()+interval '1 minute')`, [exportId, owner.userId, randomUUID(), lease]);
    const listed = async () => (await database.pool.query<{ rows: Record<string, unknown>[] }>("SELECT identity.read_data_export_publish_requests($1,$2) AS rows", [exportId, lease])).rows[0]!.rows
      .filter((row) => row["run_id"] === run.runId);
    const statement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
    const REFUSED = { run_id: run.runId, asked_at: expect.any(String), state: "REFUSED", ended_at: expect.any(String), refusal: statement };
    expect(await listed()).toEqual([REFUSED, { ...REFUSED, state: "PUBLIC", ended_at: expect.any(String), refusal: null }]);
    const alone = await askedRun("in-the-download-once");
    await pressed(alone, BLOCK);
    expect((await database.pool.query<{ rows: Record<string, unknown>[] }>("SELECT identity.read_data_export_publish_requests($1,$2) AS rows", [exportId, lease])).rows[0]!.rows
      .filter((row) => row["run_id"] === alone.runId)).toEqual([{ ...REFUSED, run_id: alone.runId, ended_at: expect.any(String) }]);
  }, 180_000);

  it("a failure of ours is no refusal: after answers no AI gave usably, or none at all, the same text is asked about again", async () => {
    const run = await askedRun("our-failure");
    expect((await pressed(run, { question: DOWN })).outcomes).toEqual(["WAITING_FOR_AIS"]);
    expect(await inAccountRequest(ownerToken, () => requestsOn(request).cancel(askOf(run)))).toBe("STOPPED");
    expect(await press(run)).toBe("ASKED");
    await seeded([["UPDATE identity.publish_request SET useless_answers=7 WHERE run_id=$1", [run.runId]]]);
    await sweep({ question: USELESS, summary: USELESS, arguments: USELESS, reviews: USELESS }, { only: run.runId });
    expect(await told(run)).toEqual({ state: "ENDED", reason: "NOT_CHECKED" });
    expect(await refusalsOf(run)).toBe(0);
    expect(await pressed(run, ALLOW)).toEqual({ outcomes: ["PUBLISHED"], judgeCalls: PARTS });
  }, 180_000);

  it("a team member's approval of the answer after the refused press lifts it once; an approval from before the check said no, or the team's no, does not", async () => {
    const run = await askedRun("approved-later");
    await review(run, 1, "APPROVE", "-1 hour");
    expect((await pressed(run, BLOCK)).judgeCalls).toBe(PARTS);
    expect(await pressed(run, ALLOW)).toEqual(REFUSED_AT_ONCE);
    // Approved after the press and before the check said no.
    const between = await askedRun("approved-between");
    let approved: Promise<unknown> | null = null;
    expect(await pressed(between, BLOCK, { whileAsked: () => approved ??= review(between, 1, "APPROVE") })).toMatchObject({ outcomes: ["ENDED REFUSED"] });
    expect(await pressed(between, ALLOW)).toEqual(REFUSED_AT_ONCE);
    await review(run, 2, "APPROVE");
    expect(await pressed(run, BLOCK)).toEqual({ outcomes: ["ENDED REFUSED"], judgeCalls: PARTS });
    expect(await told(run)).not.toHaveProperty("same_text");
    expect(await pressed(run, ALLOW)).toEqual(REFUSED_AT_ONCE);
    const declined = await askedRun("declined-later");
    expect((await pressed(declined, BLOCK)).judgeCalls).toBe(PARTS);
    await review(declined, 1, "REFUSE");
    expect(await pressed(declined, ALLOW)).toEqual(REFUSED_AT_ONCE);
  }, 180_000);

  it("a kept refusal whose reasons no longer read is still a no, told without them; it goes with its debate and with the account", async () => {
    const run = await askedRun("unreadable");
    await pressed(run, BLOCK);
    await seeded([["UPDATE identity.publish_refusal SET statement='{\"older\":true}' WHERE run_id=$1", [run.runId]]]);
    expect(await pressed(run, ALLOW)).toEqual({ outcomes: ["ENDED NOT_ALLOWED"], judgeCalls: 0 });
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [run.runId]]]);
    await database.pool.query("SELECT erasure_publish_request.forget_erased_debate($1)", [run.runId]);
    expect(await refusalsOf(run)).toBe(0);
    // And with the account.
    expect((await database.pool.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='identity.publish_refusal'::regclass AND contype='f'")).rows)
      .toEqual([{ def: expect.stringMatching(/^FOREIGN KEY \(owner_ref\) REFERENCES identity\."user"\(owner_ref\) ON DELETE CASCADE$/u) }]);
  }, 180_000);
});

describe("0296: what stops it, each with its own reason", () => {
  const passkeys: string[] = [];
  const bump = (table: "account_security_hold", column: "security_epoch") => database.pool.query(`INSERT INTO identity.${table}(user_id,${column}) VALUES ($1,1)
    ON CONFLICT (user_id) DO UPDATE SET ${column}=identity.${table}.${column}+1`, [owner.userId]).then(() => undefined);
  const recovered = () => database.pool.query(`INSERT INTO identity.consumer_recovery_gate(user_id,epoch) VALUES ($1,1)
    ON CONFLICT (user_id) DO UPDATE SET epoch=identity.consumer_recovery_gate.epoch+1`, [owner.userId]).then(() => undefined);
  const revokeFactor = (usedBefore: boolean) => seeded([[`INSERT INTO identity.mfa_factor(user_id,factor_type,secret_ciphertext,state,created_at,verified_at,revoked_at)
    VALUES ($1,'totp','{}','revoked',clock_timestamp()-interval '1 day',CASE WHEN $2::boolean THEN clock_timestamp()-interval '1 day' END,clock_timestamp())`, [owner.userId, usedBefore]]]);
  const erasureId = randomUUID();
  const cases: readonly (readonly [string, string, () => Promise<unknown>, (() => Promise<unknown>)?])[] = [
    ["a password reset", "PASSWORD_RESET", () => bump("account_security_hold", "security_epoch")],
    ["a second factor replaced by a recovery, which keeps the password", "ACCOUNT_RECOVERED", async () => { await bump("account_security_hold", "security_epoch"); await revokeFactor(true); }],
    ["a password reset after a recovery begun and given up", "PASSWORD_RESET", async () => { await bump("account_security_hold", "security_epoch"); await revokeFactor(false); }],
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
    expect(await told(both)).toEqual({ state: "ENDED", reason: "PASSWORD_RESET" });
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

describe("0296: a debate the end-of-debate check marked", () => {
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

describe("0296: what the person agreed to, and nothing that moves by itself", () => {
  /** A debate argued by paths: only such a debate's copy carries its counts of AI calls. */
  const byPaths = async (label: string): Promise<Run> => {
    const run = await askedRun(label);
    const path = { path_id: "b1", order: 1, title: "At dawn", question: "At dawn?", author: "AI_SUGGESTION", viewpoints: [], state: "ARGUED", root_node_id: null,
      outcome: { state: "READY", text: { line: "It can.", summary: "It can.", fate: "PARTLY_HELD" }, what_changed: [], trust: "STILL_ARGUED" } };
    const argued: Run = { ...run, answer: { ...run.answer, branches: { source: "MENU", width: 1, paths: [path], also_raised: [], main_trust: "STILL_ARGUED" } } as unknown as Answer };
    runs.set(run.runId, argued);
    return argued;
  };
  const aiCall = (runId: string, key: string) => seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome,
      actor_ref, input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, model_role)
    VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,'subject','UNASSIGNED','OK','provider:a','input','contract',NULL,clock_timestamp(),clock_timestamp(),NULL)`,
  [runId, randomUUID(), key]]]);

  it("a private dig made while it waits, and its AI calls, change nothing: it goes public, with the counts of that moment", async () => {
    const run = await byPaths("private-dig");
    await aiCall(run.runId, "JUDGE");
    expect(await press(run)).toBe("ASKED");
    expect((await sweep({ reviews: DOWN })).outcomes).toEqual(["WAITING_FOR_AIS"]);
    const before = await readRunTotals(database.pool, run.runId);
    const dig = await createEncryptedStoryRun(database.pool, owner, `publish-request private dig ${randomUUID()}`, undefined, { planTier: "premium", digRun: true });
    const investigation = randomUUID();
    await seeded([
      ["INSERT INTO identity.investigation (investigation_id,owner_ref,root_run_id,state) VALUES ($1,$2,$3,'open')", [investigation, owner.ownerRef, run.runId]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref) VALUES ($1,$2,$3)", [run.runId, investigation, owner.ownerRef]],
      ["INSERT INTO identity.investigation_member (run_id,investigation_id,owner_ref,parent_run_id,places,mode) VALUES ($1,$2,$3,$4,'{b1}','quick')",
        [dig, investigation, owner.ownerRef, run.runId]]
    ]);
    for (const key of ["WEB:plan:1", "JUDGE", "PANEL:root"]) await aiCall(dig, key);
    const now = await readRunTotals(database.pool, run.runId);
    expect([before.digs, now.digs, now.calls - before.calls]).toEqual([0, 1, 3]);
    await due(run.runId);
    expect((await sweep(ALLOW)).outcomes).toEqual(["PUBLISHED"]);
    const state = await told(run);
    const page = await applicationOn(request).readPublicDebate(state.state === "PUBLIC" ? state.public_ref : "");
    expect(page!.calls!.totals).toMatchObject({ calls: now.calls, digs: 1 });
  }, 240_000);

  it("one character changed in any text of it ends it, before any AI is asked", async () => {
    const run = await byPaths("one-character");
    const { answer } = run;
    const branches = answer.branches!;
    const changed: readonly (readonly [string, Answer])[] = [
      ["a point", { ...answer, nodes: answer.nodes.map((node, at) => at === 0 ? { ...node, claim: `${node.claim}.` } : node) }],
      ["the summary", { ...answer, composed_text: answer.composed_text.map((segment, at) => at === 0 ? { ...segment, text: `${segment.text} ` } : segment) }],
      ["an objection", { ...answer, residual_objections: [...answer.residual_objections, "x"] }],
      ["a path", { ...answer, branches: { ...branches, paths: branches.paths.map((path) => ({ ...path, title: `${path.title}.` })) } }]
    ];
    for (const [what, now] of changed) {
      expect([what, await press(run)]).toEqual([what, "ASKED"]);
      expect([what, await sweep(ALLOW, { answers: new Map([[run.runId, now]]) })]).toEqual([what, { outcomes: ["ENDED ANSWER_CHANGED"], judgeCalls: 0 }]);
    }
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 240_000);

  it("a part that cannot be read for a moment is no change: the press reads again, and a try comes back later", async () => {
    const run = await askedRun("unread");
    let failing = 0;
    const story = { headline: "Yes, at dawn.", summary: "It can run.", confidence: "Fairly sure.", paths: [{ position_ref: "p1", fate: "HELD_UP", line: "It stands.", node_refs: [] }],
      change: { text: "A storm.", node_refs: [] }, reviewer_note: null, double_checked: true };
    const application = new PostgresPublicationApplication(new PostgresPublicationRepository(request, HASHER), CIPHER, undefined, undefined, {
      readStoryShort: async () => { if (failing > 0) { failing -= 1; throw new Error("connection reset"); } return story as never; } });
    const copyOf = (on: PostgresPublicationApplication) => inAccountRequest(ownerToken, () => on.publicCopyOf({ ...askOf(run), answer: run.answer, source: SOURCE }));
    const copy = (await copyOf(application))!;
    expect(copy.digest).not.toBe((await copyOf(applicationOn(request)))!.digest);
    failing = 1;
    expect(await copyOf(application)).toEqual(copy);
    failing = 2;
    await expect(copyOf(application)).rejects.toThrow("PUBLICATION_COPY_UNREAD");
    const grant = await grantFor(run);
    expect(await inAccountRequest(ownerToken, () => requestsOn(request).open({ ...askOf(run), grantToken: grant, answer: run.answer, copy }))).toBe("ASKED");
    failing = 1;
    expect(await sweep(ALLOW, { application })).toEqual({ outcomes: ["LATER"], judgeCalls: 0 });
    expect(await told(run)).toEqual({ state: "CHECKING" });
    await due(run.runId);
    expect((await sweep(ALLOW, { application })).outcomes).toEqual(["PUBLISHED"]);
  }, 180_000);
});

describe("0296: a debate that asked for a thing: its composed answer goes public with the page", () => {
  /** With the line that the answer is no professional advice, so the page's second piece shows too. */
  const GAME = publicEndGame({ harm: true });
  /** The version in force, from the owner's private dig: nothing of it goes public. */
  const IN_FORCE = publicEndGame({ harm: true, title: "Three-day panettone" });
  const parts = (): PublicEndGameReader => ({
    readEndGame: (runId, version) => new PostgresPathResultsRepository(request).readEndGame(runId, version),
    runHasEndGame: (runId) => new PostgresPublicPageRepository(request).runHasEndGame(runId)
  });
  /** The application as the server builds it, over the shipped readers; each call: a server that started again. */
  const server = (endGames: PublicEndGameReader = parts()) => {
    const [updates, page] = [new PostgresPublicDebateRunnerRepository(request), new PostgresPublicPageRepository(request)];
    return new PostgresPublicationApplication(new PostgresPublicationRepository(request, HASHER), CIPHER, undefined, undefined, undefined, undefined, null, {
      readUpdates: (ref) => updates.readPageUpdates(ref), readReports: (ref) => page.readReports(ref), readReportOutcomes: (ref) => page.readReportOutcomes(ref),
      readResult: (ref) => page.readResult(ref), recordResult: (...given) => page.recordResult(...given), runHasEndGame: (runId) => page.runHasEndGame(runId)
    }, undefined, endGames);
  };
  const composed = async (label: string, game: EndGame = GAME): Promise<Run> => {
    const run = await askedRun(label);
    expect(await new PostgresPathResultsRepository(database.pool).recordEndGame({ runId: run.runId, version: "first", endGame: game,
      notebook: { v: 1, entries: [], rests_on: [], written: null } })).toBe("RECORDED");
    const answer: Answer = { ...endGameAnswer({ runId: run.runId, text: game, inForce: IN_FORCE }), answer_id: run.answer.answer_id, question_line: "How do I bake a panettone at home?" };
    const whole: Run = { ...run, answer };
    runs.set(run.runId, whole);
    return whole;
  };
  const refOf = async (run: Run): Promise<string> => { const state = await told(run); return state.state === "PUBLIC" ? state.public_ref : `not public: ${JSON.stringify(state)}`; };
  /** What a reader gets, without what is new at each publish. */
  const pageAt = async (ref: string): Promise<Partial<PublicDebate> | null> => {
    const page = await server().readPublicDebate(ref);
    if (page === null) return null;
    const { public_ref: _ref, published_at: _at, ...rest } = page;
    return rest;
  };
  const piecesOf = async (ref: string) => (await database.pool.query<{ piece: string }>(
    "SELECT piece FROM identity.public_debate_result WHERE publication_ref=$1 ORDER BY piece", [ref])).rows.map((row) => row.piece);

  it("the same page as the direct road's, its end game, what each path settled and the advice line included", async () => {
    const [direct, kept] = [await composed("direct"), await composed("kept-end-game")];
    const grant = await grantFor(direct);
    const pressed = await inAccountRequest(ownerToken, () => server().publish({ ...askOf(direct), answer: direct.answer, grantToken: grant, source: SOURCE,
      contentCheck: { check: async () => ({ outcome: "ALLOW" }) } }));
    if (pressed?.state !== "PUBLISHED") throw new Error(`the direct road did not publish: ${JSON.stringify(pressed)}`);
    expect(await press(kept, undefined, server())).toBe("ASKED");
    expect((await sweep(ALLOW, { application: server() })).outcomes).toEqual(["PUBLISHED"]);
    const ref = await refOf(kept);
    const [one, other] = [await pageAt(pressed.public_ref), await pageAt(ref)];
    expect(other).toEqual(one);
    expect(other).toMatchObject({ end_game: GAME });
    expect(other!.branches!.paths.map((path) => path.settled)).toEqual([PUBLIC_SETTLED.b1, PUBLIC_SETTLED.b2]);
    expect(JSON.stringify(other)).not.toContain(IN_FORCE.title);
    expect([await piecesOf(pressed.public_ref), await piecesOf(ref)]).toEqual([["advice", "first"], ["advice", "first"]]);
  }, 240_000);

  it("a check that runs out of time and a server that starts again in the middle: it goes on with the whole text, and all of the end game was allowed before it is public", async () => {
    const run = await composed("restart-in-the-check");
    const allowed: string[] = [];
    const reading = { whileRead: (read: string) => { allowed.push(read); } };
    expect(await press(run, undefined, server())).toBe("ASKED");
    for (const failure of [new PublicationJudgeFailure("JUDGE_DEADLINE"), DOWN]) {
      expect((await sweep({ arguments: failure }, { application: server(), ...reading })).outcomes).toEqual(["WAITING_FOR_AIS"]);
      expect(await rowOf(run.runId)).toMatchObject({ passed: false });
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
      await due(run.runId);
    }
    // What was asked for stands in the end game alone, in neither plain text: nobody has allowed it yet.
    expect(allowed.some((read) => read.includes(GAME.asked_for))).toBe(false);
    expect((await sweep(ALLOW, { application: server(), ...reading })).outcomes).toEqual(["PUBLISHED"]);
    for (const text of [...textsOfEndGame(GAME), ...Object.values(PUBLIC_SETTLED).flatMap((lines) => lines.split("\n"))]) {
      expect(allowed.some((read) => read.includes(text)), text).toBe(true);
    }
    expect(await pageAt(await refOf(run))).toMatchObject({ end_game: GAME });
  }, 240_000);

  it("a server that goes down between the check and the publish: what passed is what is sealed, and nothing is asked again", async () => {
    const run = await composed("restart-before-publish");
    expect(await press(run, undefined, server())).toBe("ASKED");
    await sweep(ALLOW, { application: server(), beforePublish: async () => { throw new Error("the server went down"); } });
    expect(await rowOf(run.runId)).toMatchObject({ passed: true });
    // The end game cannot be read for a moment: nothing goes public without it.
    await due(run.runId);
    const unread: PublicEndGameReader = { ...parts(), readEndGame: async () => { throw new Error("connection reset"); } };
    expect(await sweep(ALLOW, { application: server(unread) })).toEqual({ outcomes: ["LATER"], judgeCalls: 0 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    await due(run.runId);
    expect(await sweep(ALLOW, { application: server() })).toEqual({ outcomes: ["PUBLISHED"], judgeCalls: 0 });
    const ref = await refOf(run);
    expect([await piecesOf(ref), (await pageAt(ref))!.end_game]).toEqual([["advice", "first"], GAME]);
  }, 240_000);

  it("another end game than the one that passed is another copy: it ends the request, and none of it is public", async () => {
    const run = await composed("another-end-game");
    expect(await press(run, undefined, server())).toBe("ASKED");
    await sweep(ALLOW, { application: server(), beforePublish: async () => { throw new Error("the server went down"); } });
    await due(run.runId);
    // The same two plain texts, so it is a structure of this very answer, with one text nobody read.
    const swapped: EndGame = { ...GAME, asked_for: "A line no AI has read." };
    const other = server({ ...parts(), readEndGame: async () => swapped });
    const outcome = await sweep(ALLOW, { application: other });
    expect(outcome).toEqual({ outcomes: ["ENDED ANSWER_CHANGED"], judgeCalls: 0 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 240_000);
});

describe("0296: a check that never comes to an end", () => {
  it("an AI that replies and never usably is asked eight times and no more: it ends as not checked, the team finds it once on its page, and nothing is public", async () => {
    // As the API installs it at its start: each alarm also becomes a row the Team page lists.
    const rows = createTeamAlarmRowWriter({ pool: request, source: "API" });
    setTeamAlarmSink(rows.sink);
    try {
      const run = await askedRun("useless");
      await press(run);
      // Three parts pass in the first try, so it is no useless one.
      expect(await sweep({ question: USELESS })).toEqual({ outcomes: ["WAITING_FOR_AIS"], judgeCalls: PARTS + 1 });
      for (let tries = 1; tries <= 7; tries += 1) {
        await due(run.runId);
        expect(await sweep({ question: tries % 2 === 0 ? DECLINED : USELESS })).toEqual({ outcomes: ["NO_USABLE_ANSWER"], judgeCalls: tries % 2 === 0 ? 1 : 2 });
        expect(await told(run)).toEqual({ state: "CHECKING" });
        // An evening without AIs between two of them counts for nothing.
        await due(run.runId);
        expect((await sweep({ question: DOWN })).outcomes).toEqual(["WAITING_FOR_AIS"]);
      }
      await due(run.runId);
      expect(await sweep({ question: USELESS })).toEqual({ outcomes: ["NO_USABLE_ANSWER"], judgeCalls: 2, alarms: [["PUBLISH_REQUEST_NOT_CHECKED", { runId: run.runId, tries: 8 }]] });
      await rows.drained();
      expect((await database.pool.query("SELECT alarm,source,facts FROM core.team_alarm WHERE run_id=$1", [run.runId])).rows)
        .toEqual([{ alarm: "PUBLISH_REQUEST_NOT_CHECKED", source: "API", facts: { runId: run.runId, tries: 8 } }]);
      expect(await told(run)).toEqual({ state: "ENDED", reason: "NOT_CHECKED" });
      expect(await marksOf([run])).toEqual(new Map([[run.runId, "NOT_PUBLISHED"]]));
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
      // A new press is a new request, with its own count.
      expect(await press(run)).toBe("ASKED");
      expect((await sweep(ALLOW)).outcomes).toEqual(["PUBLISHED"]);
    } finally { setTeamAlarmSink(null); await rows.close(); }
  }, 300_000);

  it("our own failure that lasts is told as ours and to the team, not as busy AIs, and it goes on by itself once mended", async () => {
    const run = await askedRun("our-fault");
    await press(run);
    const requests = new PostgresPublishRequestRepository(request);
    const alarms: unknown[] = [];
    let broken = true;
    const swept = createPublishRequestSweep({ requests, tellTeam: (...told) => { alarms.push(told); }, publishOne: async () => {
      if (broken) throw new Error("the answer cannot be read");
      return { kind: "WAITING_FOR_AIS" };
    } });
    const pass = async () => { await due(run.runId); swept.wake(); await swept.idle(); };
    for (let tries = 0; tries < 2; tries += 1) { await pass(); expect(await told(run)).toEqual({ state: "CHECKING" }); }
    for (let tries = 0; tries < 3; tries += 1) { await pass(); expect(await told(run)).toEqual({ state: "WAITING_FOR_SITE" }); }
    expect(alarms).toEqual([["PUBLISH_REQUEST_STUCK", { runId: run.runId, tries: 3 }]]);
    expect(await requests.readWaiting()).toMatchObject({ items: 0 });
    broken = false;
    await pass();
    expect(await told(run)).toMatchObject({ state: "WAITING_FOR_AIS" });
  }, 180_000);
});

describe("0296: Make public that waits too long is told to the team", () => {
  it("a check that runs out of time at every try raises one alarm with its debate, and the site's own list of what it watches holds it", async () => {
    const run = await askedRun("times-out");
    await press(run);
    const LATE = new PublicationJudgeFailure("JUDGE_DEADLINE");
    for (let tries = 0; tries < 2; tries += 1) {
      await due(run.runId);
      expect((await sweep({ question: LATE, summary: LATE, arguments: LATE, reviews: LATE }, { only: run.runId })).outcomes).toEqual(["WAITING_FOR_AIS"]);
      // Its first try was long ago; the later ones do not begin its wait again.
      if (tries === 0) await seeded([["UPDATE identity.publish_request SET waiting_since=waiting_since - interval '11 minutes' WHERE run_id=$1", [run.runId]]]);
    }
    const requests = new PostgresPublishRequestRepository(request);
    expect(await requests.readWaiting()).toMatchObject({ runId: run.runId });
    const raised: unknown[] = [];
    const alarms = new WorkAlarms({ repository: new PostgresWorkAlarmRepository(request), diagnosticOf: String, log: () => undefined,
      raise: (...told) => { raised.push(told); }, sources: [workAlarmSource({ kind: "PUBLISH_WAITING", waiting: () => requests.readWaiting() })] });
    await alarms.pass();
    await alarms.pass();
    expect(raised).toEqual([["WORK_WAITS_TOO_LONG", expect.objectContaining({ code: "PUBLISH_WAITING", level: "TEN_MINUTES", runId: run.runId })]]);
    expect(await readFile(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8"))
      .toContain('workAlarmSource({ kind: "PUBLISH_WAITING", waiting: () => publishRequestRows.readWaiting() })');
  }, 180_000);
});

describe("0296: what the debate must still be when the AIs have read it", () => {
  it("no result from the end-of-debate check: it waits, private, and the other check is not begun", async () => {
    const run = await askedRun("no-end-check");
    await press(run);
    expect(await sweep(ALLOW, { end: "NONE" })).toEqual({ outcomes: ["WAITING_FOR_AIS"], judgeCalls: 0 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 180_000);

  it("another answer, a hold or a removal that came while the AIs read it: nothing goes public", async () => {
    for (const [what, outcome] of [["answer", "ENDED ANSWER_CHANGED"], ["held", "LATER"], ["removed", "ENDED REMOVED"]] as const) {
      const run = await askedRun(`meanwhile-${what}`);
      await press(run);
      let now = false;
      const answers = new Map<string, Answer | null>([[run.runId, run.answer]]);
      const swept = await sweep(ALLOW, { answers, get held() { return what === "held" && now; }, get removed() { return what === "removed" && now; },
        whileRead: () => { now = true; if (what === "answer") answers.set(run.runId, { ...run.answer, answer_version: run.answer.answer_version + 1 }); } });
      expect([what, swept]).toEqual([what, { outcomes: [outcome], judgeCalls: PARTS }]);
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
      await inAccountRequest(ownerToken, () => requestsOn(request).cancel(askOf(run)));
    }
  }, 240_000);

  it("a copy that passed under other rules is asked about again, and a refusal then stands", async () => {
    const run = await askedRun("other-rules");
    await press(run);
    expect((await sweep(ALLOW, { end: "FLAGGED" })).outcomes).toEqual(["NEEDS_TEAM"]);
    await database.pool.query("UPDATE identity.publish_request SET passed_copy_digest=$2 WHERE run_id=$1", [run.runId, "a".repeat(64)]);
    await review(run, 1, "APPROVE");
    expect((await sweep(BLOCK, { end: "FLAGGED", approved: () => true })).outcomes).toEqual(["ENDED REFUSED"]);
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 180_000);
});

describe("0296: a request here and a wait of the release before, both open", () => {
  const ORIGIN = "https://app.debateai.test", CSRF = "c".repeat(43);
  /** The owner's own requests through the routes, over the shipped stores. */
  const site = (run: Run) => {
    const application = { withContentLease: async (_run: string, use: () => Promise<unknown>) => use(), readRunAnswer: async () => run.answer } as unknown as AskApplication;
    const api = buildApi({ application, sessions: { authenticate: async () => sessionOf(run.sessionId), verifyCsrf: () => true } as never, publications: applicationOn(request),
      publishRequests: requestsOn(request), publishWaits: publishWaitsOf(new PostgresPublishWaitRepository(request), () => undefined), allowedOrigin: ORIGIN });
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}; ${CSRF_COOKIE_NAME}=${CSRF}`, origin: ORIGIN, "x-csrf-token": CSRF };
    const call = (method: "GET" | "POST", what: string) => inAccountRequest(ownerToken, () => api.inject({ method, url: `/v1/runs/${run.runId}/${what}`, headers, ...(method === "POST" ? { payload: {} } : {}) }));
    return { stop: async () => (await call("POST", "publish-wait/cancel")).json(), visibility: async () => RunVisibilitySchema.parse((await call("GET", "visibility")).json()).publish_wait };
  };
  /** The press as the release before keeps it: it knows nothing of a request here. */
  const pressBefore = async (run: Run) => {
    const grant = await grantFor(run);
    const publicCopyDigest = (await inAccountRequest(ownerToken, () => applicationOn(request).publicCopyDigest({ ...askOf(run), answer: run.answer, source: SOURCE })))!;
    return inAccountRequest(ownerToken, () => new PostgresPublishWaitRepository(request).open({ runId: run.runId, userId: owner.userId, ownerRef: owner.ownerRef,
      sessionId: run.sessionId, grantTokenHash: hashToken("step-up-grant", grant), answerId: run.answer.answer_id, answerVersion: 1, publicCopyDigest }));
  };
  const waitOf = async (run: Run) => (await database.pool.query("SELECT outcome FROM identity.publish_wait WHERE run_id=$1", [run.runId])).rows[0]?.outcome as string | null | undefined;

  it("Stop stops both", async () => {
    const run = await askedRun("both-open");
    expect(await press(run)).toBe("ASKED");
    expect(await pressBefore(run)).toBe("WAITING");
    expect(await site(run).stop()).toEqual({ state: "CANCELLED" });
    expect([(await rowOf(run.runId))!.stage, await waitOf(run)]).toEqual(["STOPPED", "CANCELLED"]);
    expect(await site(run).stop()).toEqual({ state: "NOT_WAITING" });
  }, 180_000);

  it("the request here gives way to the newer press there, so a Stop there stops everything", async () => {
    const [stopped, open] = [await askedRun("stopped-there"), await askedRun("open-there")];
    for (const run of [stopped, open]) { expect(await press(run)).toBe("ASKED"); expect(await pressBefore(run)).toBe("WAITING"); }
    await inAccountRequest(ownerToken, () => new PostgresPublishWaitRepository(request).cancel(owner.ownerRef, stopped.runId));
    expect(await sweep(ALLOW)).toEqual({ outcomes: [], judgeCalls: 0 });
    for (const run of [stopped, open]) {
      expect(await told(run)).toEqual({ state: "NONE" });
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    }
    expect([await waitOf(stopped), await waitOf(open), await site(open).visibility()]).toEqual(["CANCELLED", null, { state: "WAITING" }]);
    await site(open).stop();
  }, 180_000);

  it("a press there between this one's checks and its publish holds it back", async () => {
    const run = await askedRun("pressed-meanwhile");
    await press(run);
    expect((await sweep(ALLOW, { beforePublish: async () => { await pressBefore(run); } })).outcomes).toEqual(["NOT_TAKEN"]);
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    await site(run).stop();
  }, 180_000);

  it("an open wait is told beside a request that ended before it", async () => {
    const run = await askedRun("ended-here");
    await press(run);
    expect((await sweep(BLOCK)).outcomes).toEqual(["ENDED REFUSED"]);
    expect(await pressBefore(run)).toBe("WAITING");
    expect(await site(run).visibility()).toEqual({ state: "WAITING" });
    expect(await site(run).stop()).toEqual({ state: "CANCELLED" });
  }, 180_000);
});

describe("0296: beside the release before, the deletion, the pages and the logins", () => {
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

  it("a debate its person deletes while it is being checked: no further call takes its text, nothing of it is kept or public, and no later pass asks", async () => {
    const [deleted, left] = [await askedRun("deleted-in-the-check"), await askedRun("left-in-the-check")];
    // Failures that a second send may cure, so without the question every one of them is sent again.
    const lostLine = () => new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED");
    const lost = { question: lostLine(), summary: lostLine(), arguments: lostLine(), reviews: lostLine() };
    const erasure = logins.apiPools().erasure;
    const deletion = new PostgresAccountErasureApplication(new PostgresAccountErasureRepository(erasure, HASHER),
      new PrivateRunErasureCoordinator(new PostgresPrivateRunErasureRepository(erasure, HASHER), owner.runKeys));
    let deleting: ReturnType<typeof deletion.deletePrivateDebate> | undefined;
    const grant = await grantFor(deleted, "DELETE_PRIVATE_DEBATE");
    for (const run of [deleted, left]) expect(await press(run)).toBe("ASKED");
    const swept = await sweep(lost, { only: deleted.runId, whileAsked: () => (deleting ??= deletion.deletePrivateDebate({ ...askOf(deleted), grantToken: grant, source: SOURCE })) });
    expect(await deleting).toBe("CLEANED");
    expect(swept).toEqual({ outcomes: ["LATER"], judgeCalls: PARTS });
    expect(await sweep(lost, { only: left.runId })).toEqual({ outcomes: ["WAITING_FOR_AIS"], judgeCalls: 2 * PARTS });
    expect(await rowOf(deleted.runId)).toBeUndefined();
    expect(await publicOf(deleted.runId)).toEqual({ snapshots: 0, events: [] });
    expect((await database.pool.query("SELECT 1 FROM serve.publication_check_record WHERE run_id=$1", [deleted.runId])).rows).toEqual([]);
    expect(await sweep(ALLOW, { only: deleted.runId })).toEqual({ outcomes: [], judgeCalls: 0 });
  }, 240_000);

  it("a debate its person asked to delete never goes public: the open request ends as deleted, a publish under way is refused, and a new press keeps nothing", async () => {
    const [open, publishing] = [await askedRun("deleted-while-open"), await askedRun("deleted-at-the-publish")];
    const askDelete = async (run: Run) => new PostgresDebateDeletionRepository(logins.apiPools().erasure).press({ runId: run.runId, userId: owner.userId, ownerRef: owner.ownerRef,
      sessionId: run.sessionId, grantTokenHash: hashToken("step-up-grant", await grantFor(run, "DELETE_PRIVATE_DEBATE")) }, 2_000);
    const reopen = (run: Run) => seeded([[`UPDATE identity.publish_request SET stage='CHECKING', ended_at=NULL, ended_reason=NULL, next_try_at=clock_timestamp(),
      claim_id=NULL, claimed_until=NULL WHERE run_id=$1`, [run.runId]]]);
    for (const run of [open, publishing]) expect(await press(run)).toBe("ASKED");
    expect(await askDelete(open)).toBe("KEPT");
    expect(await rowOf(open.runId)).toMatchObject({ stage: "ENDED", ended_reason: "DELETED" });
    // Were a request ever open on such a debate, the site's own look ends it with the same reason.
    await reopen(open);
    await settle();
    expect(await rowOf(open.runId)).toMatchObject({ stage: "ENDED", ended_reason: "DELETED" });
    const grant = await grantFor(open);
    expect(await inAccountRequest(ownerToken, () => requestsOn(request).open({ ...askOf(open), grantToken: grant, answer: open.answer,
      copy: { digest: "0".repeat(64), pseudonym: "anyone" } }))).toBe("NOT_ALLOWED");
    expect(await grantConsumed(grant)).toBe(false);
    // Deleted between the checks and the publish: the publish is not taken.
    await sweep(ALLOW, { only: publishing.runId, beforePublish: async () => { expect(await askDelete(publishing)).toBe("KEPT"); } });
    for (const run of [open, publishing]) expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    expect(await rowOf(publishing.runId)).toMatchObject({ stage: "ENDED", ended_reason: "DELETED" });
  }, 240_000);

  it("a no written after the person asked to delete the debate: the request stays ended as deleted, and the erasure takes the kept no with it", async () => {
    const run = await askedRun("no-after-delete");
    const requests = new PostgresPublishRequestRepository(request);
    const kept = () => database.pool.query("SELECT statement->>'outcome' AS outcome FROM identity.publish_refusal WHERE run_id=$1", [run.runId]).then(({ rows }) => rows);
    const grant = await grantFor(run, "DELETE_PRIVATE_DEBATE");
    expect(await press(run)).toBe("ASKED");
    const taken = (await requests.takeTry(run.runId, 60))!;
    // The check has said no, and the Delete comes before that no is written.
    expect(await new PostgresDebateDeletionRepository(logins.apiPools().erasure).press({ runId: run.runId, userId: owner.userId, ownerRef: owner.ownerRef,
      sessionId: run.sessionId, grantTokenHash: hashToken("step-up-grant", grant) }, 2_000)).toBe("KEPT");
    expect(await requests.record(run.runId, taken.claimId, { stage: "ENDED", reason: "REFUSED",
      statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" },
      refusal: { refused: [{ kind: "QUESTION", refusedFor: ["CONTENT"] }], copyDigest: taken.publicCopyDigest, askedAt: taken.askedAt } })).toBe("NOT_TAKEN");
    expect(await rowOf(run.runId)).toMatchObject({ stage: "ENDED", ended_reason: "DELETED" });
    expect(await kept()).toEqual([{ outcome: "BLOCK" }]);
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [run.runId]]]);
    await database.pool.query("SELECT erasure_publish_request.forget_erased_debate($1)", [run.runId]);
    expect([await rowOf(run.runId), await kept()]).toEqual([undefined, []]);
  }, 240_000);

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
    await database.pool.query(await readFile(new URL("../../migrations/0296_publish_requests.sql", import.meta.url), "utf8"));
    expect(await told(run)).toEqual({ state: "CHECKING" });
  }, 120_000);
});
