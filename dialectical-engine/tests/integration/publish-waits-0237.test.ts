// tests/integration/publish-waits-0237.test.ts
// Migration 0237 on real PostgreSQL: a Publish whose check could not run is kept as a wait, the sweep tries it again and publishes it
// when its checks pass, and nothing is public while it waits. Unless a test says otherwise every row is written by the code that writes
// it in the product: the wait by the press's own function on the request login inside the owner's request (with a live step-up grant
// and the digest of the copy the press would publish), each try by the shipped sweep and the shipped publish path with the real
// publication check and its recorder (only the judge's answers are scripted), and the publish by the sweep's own two steps on the system
// login. Timing alone is moved by hand: a wait's next try is made due instead of waiting a minute. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { RunVisibilitySchema, type Answer, type PublicStoryShort } from "@debateai/contract";
import {
  MemoryPublicationKeyStore, PublicationCipher, hashToken, loadKek, type AuditContextHasher
} from "../../packages/crypto/src/index.js";
import {
  createPool, migrate, PostgresPublicationCheckRecordRepository, PostgresPublicationRepository, PostgresPublishWaitRepository, type Pool
} from "@debateai/db";
import { PostgresPublicationApplication, type FreeEndCheck, type PublicationStoryReader, type WaitingPublicationStore } from "../../apps/api/src/publications.js";
import { publishWaitsOf, sweepPublishWaits, PUBLISH_WAIT_DEFAULTS } from "../../apps/api/src/publish-wait.js";
import type { AuthenticatedSession } from "../../apps/api/src/sessions.js";
import { createPublicationContentCheck, PublicationJudgeFailure } from "../../apps/api/src/publication-check/check.js";
import { PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW } from "../../packages/register/src/publication-check-policy.js";
import { createPartJudgeStub, type JudgeStubStep } from "../support/hs-s02-judge-stub.js";
import { persistTerminalRun } from "../support/settledRun.js";
import {
  createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner
} from "../support/storyEncryptedOwner.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import { STORY_TEST_BODY } from "../support/storyApiFixtures.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const HASHER = Object.freeze({ hashSourceIp: async () => "33".repeat(32), hashUserAgent: async () => "44".repeat(32) }) as unknown as AuditContextHasher;
const CIPHER = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xb9))));
const DEADLINE_MS = PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW.value.deadline_ms;
const SOURCE = Object.freeze({ ip: "", userAgent: "", requestId: "publish-wait-sweep" });
const AUDIT_SOURCE = JSON.stringify({ ipArgon2id: `argon2id-audit:v1:${"1".repeat(64)}`, userAgentArgon2id: `argon2id-audit:v1:${"2".repeat(64)}` });
const ALLOW: Readonly<Record<string, JudgeStubStep>> = {};
const BLOCK: Readonly<Record<string, JudgeStubStep>> = { question: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["question"], possibly_illegal: false }) };
const UNAVAILABLE: Readonly<Record<string, JudgeStubStep>> = { question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED") };
/** A money stop at the gate: refused again at once, and no other AI is asked (gate-transport.ts moneyStop). */
const MONEY_STOP: Readonly<Record<string, JudgeStubStep>> = { question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true, true) };
/** The fixture answer publishes a question, a summary, claims and review reasons: four parts, one call each. */
const PARTS = 4;
const END_CHECK_ALLOWS: FreeEndCheck = Object.freeze({ stateOf: async () => "SHOW" as const, decide: async () => "PROCEED" as const });
const PRIVATE = Object.freeze({ state: "PRIVATE", public_ref: null, may_publish: true });
/** A story the debate's page would show, written after the press. */
const STORY: PublicStoryShort = { headline: STORY_TEST_BODY.short.headline, summary: STORY_TEST_BODY.short.summary,
  confidence: STORY_TEST_BODY.short.confidence, paths: [...STORY_TEST_BODY.short.paths], change: STORY_TEST_BODY.short.change, reviewer_note: null };
const FUNCTIONS = ["identity.publish_wait_holds(uuid)", "identity.publish_wait_open_internal(uuid,uuid,uuid,text,integer,text)",
  "identity.publish_wait_subject_internal(uuid)", "identity.claim_publish_wait(uuid)", "identity.mark_publish_wait_published(uuid,uuid)",
  "identity.read_own_publish_wait(uuid,uuid)", "identity.mark_publish_wait_seen(uuid,uuid)", "identity.read_own_publish_waits(uuid,uuid[])",
  "identity.cancel_publish_wait(uuid,uuid)", "identity.read_publish_waits_due(integer)", "identity.take_publish_wait_try(uuid,integer)",
  "identity.end_publish_wait(uuid,text,jsonb)", "identity.forget_erased_debate_publish_wait(uuid)",
  "core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer,text)", "core.prepare_waiting_publication(uuid,uuid)",
  "core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz,text)"] as const;
const REQUEST_ONES = ["core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer,text)", "identity.read_own_publish_wait(uuid,uuid)",
  "identity.mark_publish_wait_seen(uuid,uuid)", "identity.read_own_publish_waits(uuid,uuid[])", "identity.cancel_publish_wait(uuid,uuid)"];
const SWEEP_ONES = ["identity.read_publish_waits_due(integer)", "identity.take_publish_wait_try(uuid,integer)", "identity.end_publish_wait(uuid,text,jsonb)",
  "core.prepare_waiting_publication(uuid,uuid)", "core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz,text)"];
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_staff_security_owner", "debateai_content_provision", "debateai_rls_all_accounts"] as const;

let database: TestDatabase;
let logins: RlsLogins;
/** The API's request login (api-runtime: debateai_billing_runtime), with its system twin as target, as main.ts builds `pool`. */
let request: Pool;
let owner: StoryEncryptedOwner;
let ownerToken: string;
let other: RlsTestAccount;
const opened: Pool[] = [];

type Run = Readonly<{ runId: string; answer: Answer; sessionId: string }>;

/** The owner's request as the publish route sees it, on `sessionId`: the session the grant was issued to. */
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
  const runId = await createEncryptedStoryRun(database.pool, owner, `publish-wait ${marker}`, undefined, { planTier, ...(digRun ? { digRun: true } : {}) });
  const { answerId } = await persistTerminalRun({
    pool: database.pool, runId, fixtureKey: marker,
    factBundle: { facts: [`publish-wait-fact-${marker}`], residualObjections: [], badges: [], conditionMarks: ["DEFECT"],
      reversalPoint: `publish-wait-reversal-${marker}`, buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null }
  });
  return { runId, answer: buildFairShapedAnswer({ run_ref: runId, answer_id: answerId, question_line: `Should the ferry run at dawn? ${marker}` }),
    sessionId: await freshSession() };
}

/** A live PUBLISH step-up grant for `run` on its session, as the security check issues one; its raw token. */
async function grantFor(run: Run): Promise<string> {
  const grant = `publish-wait-grant-${randomUUID()}`;
  await database.pool.query(`INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'PUBLISH',$5,$6,$7,NULL)`,
  [randomUUID(), hashToken("step-up-grant", grant), run.sessionId, owner.userId, run.runId, new Date(Date.now() - 1_000), new Date(Date.now() + 120_000)]);
  return grant;
}
const grantConsumed = async (grant: string): Promise<boolean> => (await database.pool.query<{ consumed: boolean }>(
  "SELECT consumed_at IS NOT NULL AS consumed FROM identity.step_up_grant WHERE token_hash=$1", [hashToken("step-up-grant", grant)])).rows[0]!.consumed;

/** The application as the API builds it on the request pool, reading stories with `stories` (none by default). */
const applicationOn = (pool: Pool, stories?: PublicationStoryReader) =>
  new PostgresPublicationApplication(new PostgresPublicationRepository(pool, HASHER), CIPHER, undefined, undefined, stories);

/**
 * The press after a check could not run, as the publish route makes it: the digest of the copy this Publish would put out, then the
 * wait, both on the request login inside the owner's own request.
 */
async function press(run: Run, grant?: string, answer: Answer = run.answer): Promise<boolean> {
  const token = grant ?? await grantFor(run);
  return inAccountRequest(ownerToken, async () => {
    const digest = await applicationOn(request).publicCopyDigest({ runId: run.runId, answer, authenticated: sessionOf(run.sessionId), source: SOURCE });
    if (digest === null) return false;
    return publishWaitsOf(new PostgresPublishWaitRepository(request), toldNobody)
      .open({ runId: run.runId, authenticated: sessionOf(run.sessionId), grantToken: token, answer, publicCopyDigest: digest });
  });
}

/** The visibility route's answer for the owner: the visibility read and the wait, as index.ts merges them and marks an ending seen. */
async function ownersRead(run: Run): Promise<unknown> {
  return inAccountRequest(ownerToken, async () => {
    const visibility = await applicationOn(request).readOwnedVisibility({ runId: run.runId, authenticated: sessionOf(run.sessionId) });
    if (visibility === null) return null;
    const waits = publishWaitsOf(new PostgresPublishWaitRepository(request), toldNobody);
    const wait = visibility.state === "PRIVATE" ? await waits.readOwn({ runId: run.runId, authenticated: sessionOf(run.sessionId) }) : null;
    if (wait !== null && wait.state !== "WAITING") await waits.markSeen({ runId: run.runId, authenticated: sessionOf(run.sessionId) });
    return RunVisibilitySchema.parse(wait === null ? visibility : { ...visibility, publish_wait: wait });
  });
}

/** The owner's list's marks for these debates, as the answer index route reads them. */
/** What the publishing is told of a press kept as a wait (publications.ts publishWaitOpened): these cases ask the database's rules, not that. */
function toldNobody(): void { /* nobody to tell here */ }

const listMarks = (runs: readonly Run[]) => inAccountRequest(ownerToken, () => publishWaitsOf(new PostgresPublishWaitRepository(request), toldNobody)
  .readOwnList({ runIds: runs.map((run) => run.runId), authenticated: sessionOf(runs[0]!.sessionId) }));

const due = (runId: string) => database.pool.query("UPDATE identity.publish_wait SET next_try_at = clock_timestamp() - interval '1 second' WHERE run_id=$1", [runId]);
const waitRow = async (runId: string) => (await database.pool.query<{ outcome: string | null; tries: number; refusal: unknown; publication_ref: string | null }>(
  "SELECT outcome, tries, refusal, publication_ref FROM identity.publish_wait WHERE run_id=$1", [runId])).rows[0];
/** What is public of `runId`: its snapshots and its visibility events (the list and the sitemap read these). */
const publicOf = async (runId: string) => ({
  snapshots: (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM serve.publication_snapshot WHERE run_id=$1", [runId])).rows[0]!.n,
  events: (await database.pool.query<{ state: string }>("SELECT state FROM core.run_visibility_event WHERE run_id=$1 ORDER BY at_seq", [runId])).rows.map((row) => row.state)
});

type SweepInput = Readonly<{
  endCheck?: FreeEndCheck; answers?: ReadonlyMap<string, Answer | null>; stories?: PublicationStoryReader;
  /** Runs between the sweep's prepare and its publish, inside the try: what happens then is asked inside the publishing transaction. */
  beforePublish?: () => Promise<void>;
}>;
/** One pass of the sweep over the due waits: the shipped sweep, publish path and check; the judge answering `steps` per part. */
async function sweep(steps: Readonly<Record<string, JudgeStubStep>>, input: SweepInput = {}) {
  const judge = createPartJudgeStub(steps);
  const contentCheck = createPublicationContentCheck({
    judge: () => judge, recorder: new PostgresPublicationCheckRecordRepository(database.pool), clock: () => new Date(), deadlineMs: DEADLINE_MS
  });
  const waits = new PostgresPublishWaitRepository(request);
  const sweeper = applicationOn(database.pool, input.stories);
  const store: WaitingPublicationStore = { prepare: (runId, ref) => waits.prepare(runId, ref),
    publish: async (publishing) => { await input.beforePublish?.(); return waits.publish(publishing); } };
  const outcomes: string[] = [];
  const result = await sweepPublishWaits({ waits, publishOne: async (wait) => {
    const answer = input.answers?.has(wait.run_id) === true ? input.answers.get(wait.run_id)! : runs.get(wait.run_id)?.answer ?? null;
    const outcome = await sweeper.publishWaitingDebate({ runId: wait.run_id, answerId: wait.answer_id, answerVersion: wait.answer_version,
      publicCopyDigest: wait.public_copy_digest, owner: { userId: wait.user_id, ownerRef: wait.owner_ref }, source: SOURCE, contentCheck,
      endCheck: input.endCheck ?? END_CHECK_ALLOWS, lease: { run: (use) => use(), readAnswer: async () => answer }, store });
    outcomes.push(outcome.kind);
    return outcome;
  } });
  return { ...result, outcomes, judgeCalls: judge.calls.length };
}

const runs = new Map<string, Run>();
async function waitingRun(label: string): Promise<Run> {
  const run = await finishedRun(label);
  runs.set(run.runId, run);
  return run;
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  request = logins.apiPools().runtime;
  owner = await provisionStoryEncryptedOwner(database.pool);
  ownerToken = await seedLiveSession(database.pool, owner.userId);
  other = await seedSessionAccount(database.pool, "publish-wait-other");
}, 600_000);

// Each test's own waits end with it, so a later test's sweep tries only its own.
afterEach(async () => {
  await database?.pool.query("UPDATE identity.publish_wait SET outcome='CANCELLED', ended_at=clock_timestamp() WHERE outcome IS NULL");
});

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0237: a Publish whose check could not run waits for its checks", () => {
  it("could not run: the press is kept as a wait with its grant consumed, and nothing is public anywhere", async () => {
    const run = await waitingRun("waiting");
    const grant = await grantFor(run);
    expect(await press(run, grant)).toBe(true);
    expect(await grantConsumed(grant)).toBe(true);
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "WAITING" } });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null, tries: 0 });
    // No snapshot, no visibility event: no page, no listing, no sitemap entry.
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    // Its first try waits a minute: a pass now tries nothing.
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], judgeCalls: 0 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 120_000);

  it("a second press while it waits starts no second wait and leaves its own grant unconsumed", async () => {
    const run = await waitingRun("second-press");
    expect(await press(run)).toBe(true);
    const second = await grantFor(run);
    expect(await press(run, second)).toBe(true);
    expect(await grantConsumed(second)).toBe(false);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait WHERE run_id=$1", [run.runId])).rows[0]!.n).toBe(1);
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null, tries: 0 });
  }, 120_000);

  it("a try whose checks pass publishes the copy pressed on, by the same snapshot an owner's Publish builds; the wait is PUBLISHED", async () => {
    const run = await waitingRun("passes");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ listed: 1, published: 1, outcomes: ["PUBLISHED"], judgeCalls: PARTS });
    const read = await ownersRead(run) as { state: string; public_ref: string };
    expect(read).toStrictEqual({ state: "PUBLISHED", public_ref: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "PUBLISHED", tries: 1, publication_ref: read.public_ref });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
    const page = await applicationOn(database.pool).readPublicDebate(read.public_ref);
    expect(page?.question).toBe(run.answer.question_line);
    // The publication check's record names the debate, as an owner's Publish's does.
    expect((await database.pool.query<{ outcome: string }>("SELECT outcome FROM serve.publication_check_record WHERE run_id=$1", [run.runId])).rows
      .map((row) => row.outcome)).toEqual(["ALLOW"]);
    // The binding of the publish names the session that pressed.
    expect((await database.pool.query<{ session_id: string }>("SELECT session_id FROM identity.publication_event_binding WHERE run_id=$1", [run.runId])).rows)
      .toEqual([{ session_id: run.sessionId }]);
  }, 120_000);

  it("a try whose check refuses ends the wait REFUSED with the statement; the owner's page reads it, and the list marks it until then", async () => {
    const run = await waitingRun("refused");
    const quiet = await waitingRun("refused-neighbour");
    expect(await press(run)).toBe(true);
    expect(await listMarks([run, quiet])).toEqual(new Map([[run.runId.toLowerCase(), "WAITING"]]));
    await due(run.runId);
    expect(await sweep(BLOCK)).toMatchObject({ outcomes: ["REFUSED"], ended: 1 });
    const statement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "REFUSED", refusal: statement });
    expect(await listMarks([run, quiet])).toEqual(new Map([[run.runId.toLowerCase(), "NOT_PUBLISHED"]]));
    // Opening the debate's page tells why, and the list's mark goes.
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "REFUSED", statement } });
    expect(await listMarks([run, quiet])).toEqual(new Map());
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "REFUSED", statement } });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    // Pressing again starts a new wait in its place, the refusal's codes gone with the old one.
    expect(await press(run)).toBe(true);
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null, tries: 0, refusal: null });
  }, 120_000);

  it("a try whose check still cannot run keeps it waiting, and the flagged end-of-debate check ends it APPROVAL_REQUIRED", async () => {
    const run = await waitingRun("still-down");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    // The failed part is sent once more (the same AI, the same packet): five calls, and the wait goes on.
    expect(await sweep(UNAVAILABLE)).toMatchObject({ outcomes: ["CHECK_UNAVAILABLE"], ended: 0, judgeCalls: PARTS + 1 });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null, tries: 1 });
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "WAITING" } });
    await due(run.runId);
    const flagged: FreeEndCheck = { stateOf: async () => "SHOW", decide: async () => "APPROVAL_REQUIRED" };
    expect(await sweep(ALLOW, { endCheck: flagged })).toMatchObject({ outcomes: ["APPROVAL_REQUIRED"], judgeCalls: 0 });
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "APPROVAL_REQUIRED" } });
  }, 120_000);

  it("the person stops it: nothing is tried or published, the page says nothing more, and only the owner can stop it", async () => {
    const run = await waitingRun("cancel");
    expect(await press(run)).toBe(true);
    expect(await inAccountRequest(other.token, () => new PostgresPublishWaitRepository(request).cancel(other.ownerRef, run.runId))).toBe("NOT_WAITING");
    await expect(inAccountRequest(other.token, () => new PostgresPublishWaitRepository(request).cancel(owner.ownerRef, run.runId)))
      .rejects.toMatchObject({ code: "42501" });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null });
    expect(await inAccountRequest(ownerToken, () => publishWaitsOf(new PostgresPublishWaitRepository(request), toldNobody)
      .cancel({ runId: run.runId, authenticated: sessionOf(run.sessionId) }))).toBe("CANCELLED");
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ listed: 0, outcomes: [], judgeCalls: 0 });
    expect(await ownersRead(run)).toStrictEqual(PRIVATE);
    expect(await listMarks([run])).toEqual(new Map());
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    expect(await inAccountRequest(ownerToken, () => publishWaitsOf(new PostgresPublishWaitRepository(request), toldNobody)
      .cancel({ runId: run.runId, authenticated: sessionOf(run.sessionId) }))).toBe("NOT_WAITING");
  }, 120_000);
});

describe("0237: the wait is bound to the session that pressed", () => {
  it("a sign-out of that session ends the wait at its next try; one asked inside the publishing transaction publishes nothing", async () => {
    const run = await waitingRun("signed-out");
    expect(await press(run)).toBe(true);
    await audited("SELECT identity.revoke_session_with_audit($1,$2,clock_timestamp(),$3::jsonb)", [owner.userId, run.sessionId, AUDIT_SOURCE]);
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "ENDED" });
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "ENDED" } });
    // The sign-out comes after the checks passed, between the key's intent and the publish: the publishing transaction refuses it.
    const late = await waitingRun("signed-out-late");
    expect(await press(late)).toBe(true);
    await due(late.runId);
    const revoke = () => audited("SELECT identity.revoke_session_with_audit($1,$2,clock_timestamp(),$3::jsonb)", [owner.userId, late.sessionId, AUDIT_SOURCE]);
    expect(await sweep(ALLOW, { beforePublish: revoke })).toMatchObject({ outcomes: ["ENDED"], ended: 1, judgeCalls: PARTS });
    expect(await publicOf(late.runId)).toEqual({ snapshots: 0, events: [] });
    expect(await waitRow(late.runId)).toMatchObject({ outcome: "ENDED" });
  }, 180_000);

  it("a sign-out everywhere ends it inside the publishing transaction", async () => {
    const run = await waitingRun("everywhere");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    const elsewhere = await freshSession();
    const everywhere = () => audited("SELECT identity.revoke_all_sessions_with_audit($1,$2,clock_timestamp(),$3::jsonb)", [owner.userId, elsewhere, AUDIT_SOURCE]);
    try {
      expect(await sweep(ALLOW, { beforePublish: everywhere })).toMatchObject({ outcomes: ["ENDED"], ended: 1 });
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    } finally {
      // Every session of the account went: the file's later requests use a new one, and the fixture's own
      // session, which creates the later debates, is opened again past the guard that keeps a sign-out.
      ownerToken = await seedLiveSession(database.pool, owner.userId);
      await seeded([["UPDATE identity.session SET revoked_at=NULL WHERE session_id=$1", [owner.sessionId]]]);
    }
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "ENDED" });
  }, 180_000);

  it("a removed passkey that signed the pressing session in ends the wait inside the publishing transaction", async () => {
    const run = await waitingRun("passkey");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    const passkey = await addPasskey();
    await seeded([["INSERT INTO identity.session_sign_in_step(session_id,user_id,first_step,second_step,passkey_id) VALUES ($1,$2,'PASSKEY','PASSKEY',$3)",
      [run.sessionId, owner.userId, passkey]]]);
    // What removing a new passkey does (0201): the key revoked, and the sessions it signed in ended.
    const remove = async () => {
      await removePasskey(passkey);
      await database.pool.query("SELECT identity.end_new_passkey_sessions_internal($1,$2)", [owner.userId, passkey]);
    };
    expect(await sweep(ALLOW, { beforePublish: remove })).toMatchObject({ outcomes: ["ENDED"], ended: 1 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 180_000);

  it("an older passkey removed after the press ends the wait at its next try, and inside the publishing transaction too", async () => {
    // A key the account had before the press, which signed no session in: its removal ends no session, only the wait.
    const older = await addPasskey();
    const run = await waitingRun("older-key");
    expect(await press(run)).toBe(true);
    await removePasskey(older);
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "ENDED" });
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "ENDED" } });
    expect(await liveSession(run.sessionId)).toBe(true);
    // The removal comes after the checks passed, between the key's intent and the publish: the publishing transaction refuses it.
    const another = await addPasskey();
    const late = await waitingRun("older-key-late");
    expect(await press(late)).toBe(true);
    await due(late.runId);
    expect(await sweep(ALLOW, { beforePublish: () => removePasskey(another) })).toMatchObject({ outcomes: ["ENDED"], ended: 1, judgeCalls: PARTS });
    expect(await publicOf(late.runId)).toEqual({ snapshots: 0, events: [] });
    expect(await waitRow(late.runId)).toMatchObject({ outcome: "ENDED" });
  }, 180_000);

  it("a passkey removed before the press leaves the wait standing: the debate goes public", async () => {
    const before = await addPasskey();
    await removePasskey(before);
    const run = await waitingRun("key-gone-before");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: ["PUBLISHED"], published: 1 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
  }, 180_000);

  it("a passkey added after the press leaves the wait standing: the debate goes public", async () => {
    const run = await waitingRun("key-added-after");
    expect(await press(run)).toBe(true);
    await addPasskey();
    await due(run.runId);
    expect(await sweep(ALLOW, { beforePublish: () => addPasskey().then(() => undefined) })).toMatchObject({ outcomes: ["PUBLISHED"], published: 1 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
  }, 180_000);

  it("a session that merely ran out by time keeps the wait, and the debate still goes public", async () => {
    const run = await waitingRun("expired");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    const expire = () => database.pool.query(`UPDATE identity.session SET idle_expires_at=created_at+interval '1 second',
      absolute_expires_at=created_at+interval '1 second' WHERE session_id=$1`, [run.sessionId]).then(() => undefined);
    await expire();
    expect(await sweep(ALLOW, { beforePublish: expire })).toMatchObject({ outcomes: ["PUBLISHED"], published: 1 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
  }, 180_000);
});

describe("0237: what goes public is what the person pressed on", () => {
  for (const [name, change] of [
    ["the answer's points changed without a new version (as a dig's climb writes them)", async (run: Run) => ({
      answers: new Map([[run.runId, { ...run.answer, nodes: [...run.answer.nodes, { ...run.answer.nodes[0]!, node_id: `added-${randomUUID()}`,
        claim: "A point a later dig added." }] } as Answer]]) })],
    ["a new story was written", async () => ({ stories: { readStoryShort: async () => STORY } satisfies PublicationStoryReader })],
    ["the title was edited", async (run: Run) => ({ answers: new Map([[run.runId, { ...run.answer, question_line: `${run.answer.question_line} (edited)` }]]) })],
    ["the public name changed (forced past the guard that keeps it)", async () => {
      await forcePenName(`renamed-${randomUUID()}`);
      return {};
    }]
  ] as const) {
    it(`ends the wait CHANGED, before any check and with nothing published, when ${name} between the press and the try`, async () => {
      const run = await waitingRun(`changed-${name.length}`);
      expect(await press(run)).toBe(true);
      await due(run.runId);
      const input = await change(run);
      // No verdict of the end-of-debate check is stored: asking it would call its AI. A changed copy never reaches it.
      const asked: string[] = [];
      const endCheck: FreeEndCheck = { stateOf: async () => { asked.push("state"); return "SHOW"; },
        decide: async () => { asked.push("decide"); return "PROCEED"; } };
      expect(await sweep(ALLOW, { ...input, endCheck })).toMatchObject({ outcomes: ["CHANGED"], ended: 1, judgeCalls: 0 });
      expect(asked).toEqual([]);
      expect(await waitRow(run.runId)).toMatchObject({ outcome: "CHANGED" });
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
      expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "CHANGED" } });
    }, 120_000);
  }

  it("a story written while the press's own checks were tried is not in the wait's copy: its first try ends it CHANGED", async () => {
    const run = await waitingRun("written-during-press");
    const grant = await grantFor(run);
    let written = false;
    const stories: PublicationStoryReader = { readStoryShort: async () => (written ? STORY : null) };
    const failing = createPublicationContentCheck({ judge: () => createPartJudgeStub(UNAVAILABLE),
      recorder: new PostgresPublicationCheckRecordRepository(database.pool), clock: () => new Date(), deadlineMs: DEADLINE_MS });
    // The press as the route makes it: Publish builds its copy, its check cannot run (the story is written meanwhile), and the wait is
    // bound to the copy that Publish built and checked.
    const kept = await inAccountRequest(ownerToken, async () => {
      const published = await applicationOn(request, stories).publish({ runId: run.runId, answer: run.answer, authenticated: sessionOf(run.sessionId),
        grantToken: grant, source: SOURCE, contentCheck: { check: async (input) => { written = true; return failing.check(input); } } });
      if (published?.state !== "CHECK_UNAVAILABLE" || published.public_copy_digest === undefined) return false;
      return publishWaitsOf(new PostgresPublishWaitRepository(request), toldNobody).open({ runId: run.runId, authenticated: sessionOf(run.sessionId),
        grantToken: grant, answer: run.answer, publicCopyDigest: published.public_copy_digest });
    });
    expect(kept).toBe(true);
    expect(written).toBe(true);
    await due(run.runId);
    expect(await sweep(ALLOW, { stories })).toMatchObject({ outcomes: ["CHANGED"], ended: 1, judgeCalls: 0 });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 180_000);

  it("a new answer version ends it CHANGED; a public name changed inside the publishing transaction too", async () => {
    const run = await waitingRun("new-version");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    const moved = { ...run.answer, answer_version: run.answer.answer_version + 1 };
    expect(await sweep(ALLOW, { answers: new Map([[run.runId, moved]]) })).toMatchObject({ outcomes: ["CHANGED"], judgeCalls: 0 });
    // After the checks passed and the copy was built, the pen name changes: the transaction compares it, as 0085's transition does.
    const late = await waitingRun("renamed-late");
    expect(await press(late)).toBe(true);
    await due(late.runId);
    const rename = () => forcePenName(`late-${randomUUID()}`);
    expect(await sweep(ALLOW, { beforePublish: rename })).toMatchObject({ outcomes: ["CHANGED"], ended: 1, judgeCalls: PARTS });
    expect(await publicOf(late.runId)).toEqual({ snapshots: 0, events: [] });
  }, 180_000);

  it("the liveness of the answer's points, which moves by itself, does not end a wait", async () => {
    const run = await waitingRun("liveness");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    const stale = { ...run.answer, nodes: run.answer.nodes.map((node) => ({ ...node, staleness_state: "STALE", relevant_as_of: "2026-12-08T10:00:00.000Z" })) } as Answer;
    expect(await sweep(ALLOW, { answers: new Map([[run.runId, stale]]) })).toMatchObject({ outcomes: ["PUBLISHED"] });
  }, 120_000);
});

describe("0237: the publishing transaction keeps every condition of an owner's Publish", () => {
  it("ends without publishing when the debate was erased, its account is closing, it was asked on Free, or it changed hands", async () => {
    const erased = await waitingRun("erased");
    expect(await press(erased)).toBe(true);
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [erased.runId]]]);
    await due(erased.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    expect(await waitRow(erased.runId)).toMatchObject({ outcome: "ENDED", tries: 0 });
    const closing = await waitingRun("closing");
    expect(await press(closing)).toBe(true);
    const erasureId = randomUUID();
    await database.pool.query("INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at) VALUES($1,$2,clock_timestamp(),clock_timestamp()+interval '1 day')",
      [erasureId, owner.userId]);
    try {
      await due(closing.runId);
      expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    } finally {
      await database.pool.query("UPDATE identity.account_erasure_request SET cancelled_at=clock_timestamp() WHERE erasure_id=$1", [erasureId]);
    }
    const plan = await waitingRun("plan");
    expect(await press(plan)).toBe(true);
    await seeded([["UPDATE core.run SET plan_tier='free' WHERE run_id=$1", [plan.runId]]]);
    await due(plan.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    const hands = await waitingRun("changed-hands");
    expect(await press(hands)).toBe(true);
    await seeded([["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [hands.runId, other.ownerRef]]]);
    await due(hands.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    for (const run of [erased, plan, hands]) expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    // A Free debate and a dig never start a wait, and their grants stay unconsumed.
    const free = await finishedRun("free", "free");
    const freeGrant = await grantFor(free);
    expect(await press(free, freeGrant)).toBe(false);
    expect(await grantConsumed(freeGrant)).toBe(false);
    const dig = await finishedRun("dig", "premium", true);
    expect(await press(dig)).toBe(false);
  }, 240_000);

  it("a security hold on the account, set inside the try, publishes nothing", async () => {
    const run = await waitingRun("held");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    const hold = () => database.pool.query(`INSERT INTO identity.account_security_hold(user_id,held) VALUES ($1,true)
      ON CONFLICT (user_id) DO UPDATE SET held=true`, [owner.userId]).then(() => undefined);
    try {
      expect(await sweep(ALLOW, { beforePublish: hold })).toMatchObject({ outcomes: ["ENDED"] });
      expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    } finally {
      await database.pool.query("UPDATE identity.account_security_hold SET held=false WHERE user_id=$1", [owner.userId]);
    }
  }, 120_000);

  for (const first of ["publish", "press"] as const) {
    it(`a second press racing a publishing try (the ${first} first) waits for it and never deadlocks: they take the same locks in the same order`, async () => {
      const run = await waitingRun(`race-${first}`);
      expect(await press(run)).toBe(true);
      const waits = new PostgresPublishWaitRepository(request);
      const ref = randomUUID();
      const prepared = await waits.prepare(run.runId, ref);
      expect(prepared.outcome).toBe("PREPARED");
      const pseudonym = (await database.pool.query<{ pseudonym: string }>('SELECT pseudonym FROM identity."user" WHERE user_id=$1', [owner.userId])).rows[0]!.pseudonym;
      const envelope = JSON.stringify({ v: 1, keyId: `publication-snapshot:${ref}:v1`, nonce: "AAAA", tag: "AAAA", ct: "YQ==" });
      const holder = await database.pool.connect();
      const grant = await grantFor(run);
      try {
        await holder.query("BEGIN");
        await holder.query("SET LOCAL lock_timeout = '20s'");
        let racer: Promise<boolean>;
        if (first === "publish") {
          expect((await holder.query<{ outcome: string }>("SELECT core.publish_waiting_debate($1,$2,$3,$4::jsonb,clock_timestamp(),$5) AS outcome",
            [run.runId, ref, prepared.grantTokenHash, envelope, pseudonym])).rows[0]!.outcome).toBe("PUBLISHED");
          racer = press(run, grant);
        } else {
          expect((await holder.query<{ outcome: string }>("SELECT core.open_publish_wait($1,$2,$3,$4,$5,'answer',1,$6) AS outcome",
            [run.runId, owner.userId, owner.ownerRef, run.sessionId, hashToken("step-up-grant", grant), "0".repeat(64)])).rows[0]!.outcome).toBe("ALREADY_WAITING");
          racer = waits.publish({ runId: run.runId, publicationRef: ref, grantTokenHash: prepared.grantTokenHash!, presentedAt: new Date(),
            content: JSON.parse(envelope), expectedPseudonym: pseudonym }).then((outcome) => outcome === "PUBLISHED");
        }
        let settled = false;
        void racer.then(() => { settled = true; }, () => { settled = true; });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(settled).toBe(false);
        await holder.query("COMMIT");
        // The press that came second finds the debate public and keeps nothing; the publish that came second publishes.
        expect(await racer).toBe(first === "press");
      } finally {
        await holder.query("ROLLBACK").catch(() => undefined);
        holder.release();
      }
      expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
    }, 120_000);
  }
});

describe("0237: the bound, a money stop, the erasure, who may call what", () => {
  it("the bound: after the last try the wait ends NOT_CHECKED, and no try is ever made after it", async () => {
    const run = await waitingRun("bound");
    expect(await press(run)).toBe(true);
    let calls = 0;
    for (let tries = 1; tries <= PUBLISH_WAIT_DEFAULTS.maxTries; tries++) {
      await due(run.runId);
      const pass = await sweep(UNAVAILABLE);
      calls += pass.judgeCalls;
      expect(pass.outcomes).toEqual(["CHECK_UNAVAILABLE"]);
      expect(await waitRow(run.runId)).toMatchObject({ tries, outcome: tries === PUBLISH_WAIT_DEFAULTS.maxTries ? "NOT_CHECKED" : null });
    }
    // Each try: the four parts, then the failed one once more; no backup is configured here.
    expect(calls).toBe(PUBLISH_WAIT_DEFAULTS.maxTries * (PARTS + 1));
    expect(await ownersRead(run)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "NOT_CHECKED" } });
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ listed: 0, judgeCalls: 0 });
    expect(await new PostgresPublishWaitRepository(request).takeTry(run.runId, PUBLISH_WAIT_DEFAULTS.maxTries)).toMatchObject({ outcome: "NOT_WAITING" });
    await expect(database.pool.query("UPDATE identity.publish_wait SET tries=13 WHERE run_id=$1", [run.runId])).rejects.toMatchObject({ code: "23514" });
  }, 600_000);

  it("a money stop is a check that could not run: one call per part, no second send, no other AI, and each try counts", async () => {
    const run = await waitingRun("money");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    expect(await sweep(MONEY_STOP)).toMatchObject({ outcomes: ["CHECK_UNAVAILABLE"], judgeCalls: PARTS });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null, tries: 1 });
  }, 120_000);

  it("an erased debate's wait and its refusal codes go in the erasure's own call, on the erasure login, and only once it is erased", async () => {
    const run = await waitingRun("forgotten");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    expect(await sweep(BLOCK)).toMatchObject({ outcomes: ["REFUSED"] });
    const erasure = createPool(logins.url("ERASURE_DATABASE_URL"), { max: 1 });
    opened.push(erasure);
    await expect(erasure.query("SELECT identity.forget_erased_debate_publish_wait($1)", [run.runId])).rejects.toMatchObject({ code: "55000" });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "REFUSED" });
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [run.runId]]]);
    expect((await erasure.query<{ n: number }>("SELECT identity.forget_erased_debate_publish_wait($1) AS n", [run.runId])).rows[0]!.n).toBe(1);
    expect(await waitRow(run.runId)).toBeUndefined();
  }, 120_000);

  it("only the press's role may keep, read, mark and stop a wait, only the marker may sweep and publish one, only the erasure login forget one", async () => {
    for (const signature of FUNCTIONS) {
      const allowed = (await database.pool.query<{ role: string }>("SELECT role FROM unnest($1::text[]) AS role WHERE has_function_privilege(role,$2,'EXECUTE') ORDER BY role",
        [ROLES, signature])).rows.map((row) => row.role);
      const expected = REQUEST_ONES.includes(signature) ? ["debateai_billing_runtime"] : SWEEP_ONES.includes(signature) ? ["debateai_rls_all_accounts"]
        : signature === "identity.forget_erased_debate_publish_wait(uuid)" ? ["debateai_erasure_runtime"] : [];
      expect(allowed, signature).toEqual(expected);
    }
    for (const role of ROLES) {
      expect((await database.pool.query<{ readable: boolean }>("SELECT has_table_privilege($1,'identity.publish_wait','SELECT,INSERT,UPDATE,DELETE') AS readable",
        [role])).rows[0]!.readable, role).toBe(false);
    }
    const bare = createPool(logins.url("DATABASE_URL"), { max: 1 });
    opened.push(bare);
    await expect(bare.query("SELECT identity.read_publish_waits_due(10)")).rejects.toMatchObject({ code: "42501" });
    const run = await waitingRun("readers");
    expect(await press(run)).toBe(true);
    const readAs = (token: string | null, ownerRef: string) => inAccountRequest(token, async () => (await request.query<{ wait: unknown }>(
      "SELECT identity.read_own_publish_wait($1,$2) AS wait", [ownerRef, run.runId])).rows[0]!.wait);
    expect(await readAs(ownerToken, owner.ownerRef)).toMatchObject({ state: "WAITING" });
    expect(await readAs(other.token, owner.ownerRef)).toBeNull();
    expect(await readAs(other.token, other.ownerRef)).toBeNull();
    expect(await readAs(null, owner.ownerRef)).toBeNull();
    // The list's read: another account's request learns nothing of the owner's debates.
    expect(await inAccountRequest(other.token, async () => (await request.query<{ marks: unknown }>(
      "SELECT identity.read_own_publish_waits($1,$2::uuid[]) AS marks", [owner.ownerRef, [run.runId]])).rows[0]!.marks)).toBeNull();
    expect(await inAccountRequest(other.token, async () => (await request.query<{ marks: unknown }>(
      "SELECT identity.read_own_publish_waits($1,$2::uuid[]) AS marks", [other.ownerRef, [run.runId]])).rows[0]!.marks)).toEqual([]);
  }, 120_000);

  it("the account's deletion takes its waits", async () => {
    const leaving = { userId: randomUUID(), ownerRef: randomUUID() };
    await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
        password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
      VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [leaving.userId, randomBytes(32), `leaving-${randomUUID()}`, randomUUID(), leaving.ownerRef]);
    await database.pool.query(`INSERT INTO identity.publish_wait(run_id,owner_ref,session_id,answer_id,answer_version,public_copy_digest,asked_at,tries,next_try_at)
      VALUES($1,$2,$3,'answer-1',1,$4,now(),0,now() + interval '1 hour')`, [randomUUID(), leaving.ownerRef, randomUUID(), "0".repeat(64)]);
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait WHERE owner_ref=$1", [leaving.ownerRef])).rows[0]!.n).toBe(0);
  }, 120_000);

  it("applies a second time over itself and keeps its rows", async () => {
    const before = (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait")).rows[0]!.n;
    await database.pool.query(await readFile(new URL("../../migrations/0237_publish_waits.sql", import.meta.url), "utf8"));
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait")).rows[0]!.n).toBe(before);
  }, 120_000);
});
