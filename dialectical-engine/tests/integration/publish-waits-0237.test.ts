// tests/integration/publish-waits-0237.test.ts
// Migration 0237 on real PostgreSQL: a Publish whose check could not run is kept as a wait, the sweep tries it again and publishes it
// when its checks pass, and nothing is public while it waits. Unless a test says otherwise every row is written by the code that writes
// it in the product: the wait by the press's own function on the request login inside the owner's request (with a live step-up grant),
// each try by the shipped sweep and the shipped publish path with the real publication check and its recorder (only the judge's answers
// are scripted), and the publish by the sweep's own two steps on the system login. Timing alone is moved by hand: a wait's next try is
// made due instead of waiting a minute. Data is made up.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { RunVisibilitySchema, type Answer } from "@debateai/contract";
import {
  MemoryPublicationKeyStore, PublicationCipher, hashToken, loadKek, type AuditContextHasher
} from "../../packages/crypto/src/index.js";
import {
  createPool, migrate, PostgresPublicationCheckRecordRepository, PostgresPublicationRepository, PostgresPublishWaitRepository, type Pool
} from "@debateai/db";
import { PostgresPublicationApplication, type FreeEndCheck } from "../../apps/api/src/publications.js";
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
import { inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const HASHER = Object.freeze({ hashSourceIp: async () => "33".repeat(32), hashUserAgent: async () => "44".repeat(32) }) as unknown as AuditContextHasher;
const CIPHER = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xb9))));
const DEADLINE_MS = PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW.value.deadline_ms;
const SOURCE = Object.freeze({ ip: "", userAgent: "", requestId: "publish-wait-sweep" });
const ALLOW: Readonly<Record<string, JudgeStubStep>> = {};
const BLOCK: Readonly<Record<string, JudgeStubStep>> = { question: JSON.stringify({ verdict: "BLOCK", rules: [1], parts: ["question"], possibly_illegal: false }) };
const UNAVAILABLE: Readonly<Record<string, JudgeStubStep>> = { question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED") };
/** A money stop at the gate: refused again at once, and no other AI is asked (gate-transport.ts moneyStop). */
const MONEY_STOP: Readonly<Record<string, JudgeStubStep>> = { question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true, true) };
/** The fixture answer publishes a question, a summary, claims and review reasons: four parts, one call each. */
const PARTS = 4;
const END_CHECK_ALLOWS: FreeEndCheck = Object.freeze({ stateOf: async () => "SHOW" as const, decide: async () => "PROCEED" as const });
const PRIVATE = Object.freeze({ state: "PRIVATE", public_ref: null, may_publish: true });
const FUNCTIONS = ["identity.publish_wait_holds(uuid)", "identity.publish_wait_open_internal(uuid,uuid,text,integer)", "identity.claim_publish_wait(uuid)",
  "identity.mark_publish_wait_published(uuid,uuid)", "identity.read_own_publish_wait(uuid,uuid)", "identity.cancel_publish_wait(uuid,uuid)",
  "identity.read_publish_waits_due(integer)", "identity.take_publish_wait_try(uuid,integer)", "identity.end_publish_wait(uuid,text,jsonb)",
  "core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer)", "core.prepare_waiting_publication(uuid,uuid)",
  "core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz)"] as const;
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

type Run = Readonly<{ runId: string; answer: Answer }>;

/** The owner's request as the publish route sees it: the session the grant was issued to. */
function ownSession(): AuthenticatedSession {
  return Object.freeze({
    session: Object.freeze({ asker_id: `owner:${owner.ownerRef}`, session_id: owner.sessionId, caller_scope: "ASKER" as const,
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

/** A finished debate of the owner's, asked on `planTier`, with its settled work and the answer the press and the sweep read. */
async function finishedRun(label: string, planTier: "free" | "premium" = "premium", digRun = false): Promise<Run> {
  const marker = `${label}-${randomUUID()}`;
  const runId = await createEncryptedStoryRun(database.pool, owner, `publish-wait ${marker}`, undefined, { planTier, ...(digRun ? { digRun: true } : {}) });
  const { answerId } = await persistTerminalRun({
    pool: database.pool, runId, fixtureKey: marker,
    factBundle: { facts: [`publish-wait-fact-${marker}`], residualObjections: [], badges: [], conditionMarks: ["DEFECT"],
      reversalPoint: `publish-wait-reversal-${marker}`, buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null }
  });
  return { runId, answer: buildFairShapedAnswer({ run_ref: runId, answer_id: answerId, question_line: `Should the ferry run at dawn? ${marker}` }) };
}

/** A live PUBLISH step-up grant for `runId` on the owner's session, as the security check issues one; its raw token. */
async function grantFor(runId: string): Promise<string> {
  const grant = `publish-wait-grant-${randomUUID()}`;
  await database.pool.query(`INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,'PUBLISH',$5,$6,$7,NULL)`,
  [randomUUID(), hashToken("step-up-grant", grant), owner.sessionId, owner.userId, runId, new Date(Date.now() - 1_000), new Date(Date.now() + 120_000)]);
  return grant;
}
const grantConsumed = async (grant: string): Promise<boolean> => (await database.pool.query<{ consumed: boolean }>(
  "SELECT consumed_at IS NOT NULL AS consumed FROM identity.step_up_grant WHERE token_hash=$1", [hashToken("step-up-grant", grant)])).rows[0]!.consumed;

/** The press after a check could not run, as the publish route calls it: on the request login inside the owner's own request. */
async function press(run: Run, grant?: string): Promise<boolean> {
  const token = grant ?? await grantFor(run.runId);
  return inAccountRequest(ownerToken, () => publishWaitsOf(new PostgresPublishWaitRepository(request))
    .open({ runId: run.runId, authenticated: ownSession(), grantToken: token, answer: run.answer }));
}

/** The visibility route's answer for the owner: the visibility read and the wait, as index.ts merges them, parsed by the contract. */
async function ownersRead(runId: string): Promise<unknown> {
  return inAccountRequest(ownerToken, async () => {
    const visibility = await new PostgresPublicationApplication(new PostgresPublicationRepository(request, HASHER), CIPHER)
      .readOwnedVisibility({ runId, authenticated: ownSession() });
    if (visibility === null) return null;
    const wait = visibility.state === "PRIVATE" ? await publishWaitsOf(new PostgresPublishWaitRepository(request)).readOwn({ runId, authenticated: ownSession() }) : null;
    return RunVisibilitySchema.parse(wait === null ? visibility : { ...visibility, publish_wait: wait });
  });
}

const due = (runId: string) => database.pool.query("UPDATE identity.publish_wait SET next_try_at = clock_timestamp() - interval '1 second' WHERE run_id=$1", [runId]);
const waitRow = async (runId: string) => (await database.pool.query<{ outcome: string | null; tries: number; refusal: unknown; publication_ref: string | null }>(
  "SELECT outcome, tries, refusal, publication_ref FROM identity.publish_wait WHERE run_id=$1", [runId])).rows[0];
/** What is public of `runId`: its snapshots and its visibility events (the list and the sitemap read these). */
const publicOf = async (runId: string) => ({
  snapshots: (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM serve.publication_snapshot WHERE run_id=$1", [runId])).rows[0]!.n,
  events: (await database.pool.query<{ state: string }>("SELECT state FROM core.run_visibility_event WHERE run_id=$1 ORDER BY at_seq", [runId])).rows.map((row) => row.state)
});

/** One pass of the sweep over the due waits: the shipped sweep, publish path and check; the judge answering `steps` per part. */
async function sweep(steps: Readonly<Record<string, JudgeStubStep>>, input: Readonly<{ endCheck?: FreeEndCheck; answers?: ReadonlyMap<string, Answer | null> }> = {}) {
  const judge = createPartJudgeStub(steps);
  const contentCheck = createPublicationContentCheck({
    judge: () => judge, recorder: new PostgresPublicationCheckRecordRepository(database.pool), clock: () => new Date(), deadlineMs: DEADLINE_MS
  });
  const waits = new PostgresPublishWaitRepository(request);
  const sweeper = new PostgresPublicationApplication(new PostgresPublicationRepository(database.pool, HASHER), CIPHER);
  const outcomes: string[] = [];
  const result = await sweepPublishWaits({ waits, publishOne: async (wait) => {
    const answer = input.answers?.has(wait.run_id) === true ? input.answers.get(wait.run_id)! : runs.get(wait.run_id)?.answer ?? null;
    const outcome = await sweeper.publishWaitingDebate({ runId: wait.run_id, answerId: wait.answer_id, answerVersion: wait.answer_version,
      owner: { userId: wait.user_id, ownerRef: wait.owner_ref }, source: SOURCE, contentCheck, endCheck: input.endCheck ?? END_CHECK_ALLOWS,
      lease: { run: (use) => use(), readAnswer: async () => answer },
      store: { prepare: (runId, ref) => waits.prepare(runId, ref), publish: (publishing) => waits.publish(publishing) } });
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
    const grant = await grantFor(run.runId);
    expect(await press(run, grant)).toBe(true);
    expect(await grantConsumed(grant)).toBe(true);
    expect(await ownersRead(run.runId)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "WAITING" } });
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
    const second = await grantFor(run.runId);
    expect(await press(run, second)).toBe(true);
    expect(await grantConsumed(second)).toBe(false);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait WHERE run_id=$1", [run.runId])).rows[0]!.n).toBe(1);
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null, tries: 0 });
  }, 120_000);

  it("a try whose checks pass publishes it by the same snapshot an owner's Publish builds; the wait is PUBLISHED", async () => {
    const run = await waitingRun("passes");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ listed: 1, published: 1, outcomes: ["PUBLISHED"], judgeCalls: PARTS });
    const read = await ownersRead(run.runId) as { state: string; public_ref: string };
    expect(read).toStrictEqual({ state: "PUBLISHED", public_ref: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "PUBLISHED", tries: 1, publication_ref: read.public_ref });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 1, events: ["PUBLISHED"] });
    const page = await new PostgresPublicationApplication(new PostgresPublicationRepository(database.pool, HASHER), CIPHER).readPublicDebate(read.public_ref);
    expect(page?.question).toBe(run.answer.question_line);
    // The publication check's record names the debate, as an owner's Publish's does.
    expect((await database.pool.query<{ outcome: string }>("SELECT outcome FROM serve.publication_check_record WHERE run_id=$1", [run.runId])).rows
      .map((row) => row.outcome)).toEqual(["ALLOW"]);
  }, 120_000);

  it("a try whose check refuses ends the wait REFUSED with the statement, and the owner's page reads it", async () => {
    const run = await waitingRun("refused");
    expect(await press(run)).toBe(true);
    await due(run.runId);
    expect(await sweep(BLOCK)).toMatchObject({ outcomes: ["REFUSED"], ended: 1 });
    const statement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "REFUSED", refusal: statement });
    expect(await ownersRead(run.runId)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "REFUSED", statement } });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    // Pressing again starts a new wait in its place.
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
    expect(await ownersRead(run.runId)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "WAITING" } });
    await due(run.runId);
    const flagged: FreeEndCheck = { stateOf: async () => "SHOW", decide: async () => "APPROVAL_REQUIRED" };
    expect(await sweep(ALLOW, { endCheck: flagged })).toMatchObject({ outcomes: ["APPROVAL_REQUIRED"], judgeCalls: 0 });
    expect(await ownersRead(run.runId)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "APPROVAL_REQUIRED" } });
  }, 120_000);

  it("the person stops it: nothing is tried or published, the page says nothing more, and only the owner can stop it", async () => {
    const run = await waitingRun("cancel");
    expect(await press(run)).toBe(true);
    // Another account's request, asking of its own debate list: not theirs, nothing stopped.
    expect(await inAccountRequest(other.token, () => new PostgresPublishWaitRepository(request).cancel(other.ownerRef, run.runId))).toBe("NOT_WAITING");
    // Another account's request naming the owner: refused outright.
    await expect(inAccountRequest(other.token, () => new PostgresPublishWaitRepository(request).cancel(owner.ownerRef, run.runId)))
      .rejects.toMatchObject({ code: "42501" });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: null });
    expect(await inAccountRequest(ownerToken, () => publishWaitsOf(new PostgresPublishWaitRepository(request))
      .cancel({ runId: run.runId, authenticated: ownSession() }))).toBe("CANCELLED");
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ listed: 0, outcomes: [], judgeCalls: 0 });
    expect(await ownersRead(run.runId)).toStrictEqual(PRIVATE);
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
    expect(await inAccountRequest(ownerToken, () => publishWaitsOf(new PostgresPublishWaitRepository(request))
      .cancel({ runId: run.runId, authenticated: ownSession() }))).toBe("NOT_WAITING");
  }, 120_000);

  it("ends without publishing when the debate changed, was erased, its account is closing, or it was asked on Free", async () => {
    // The answer changed after the press: a new version is not what the person pressed Publish on.
    const changed = await waitingRun("changed");
    expect(await press(changed)).toBe(true);
    await due(changed.runId);
    const moved = { ...changed.answer, answer_version: changed.answer.answer_version + 1 };
    expect(await sweep(ALLOW, { answers: new Map([[changed.runId, moved]]) })).toMatchObject({ outcomes: ["ENDED"], judgeCalls: 0 });
    expect(await ownersRead(changed.runId)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "ENDED" } });
    // The debate was erased: its next try ends it before any check.
    const erased = await waitingRun("erased");
    expect(await press(erased)).toBe(true);
    await seeded([["INSERT INTO serve.private_run_erasure_tombstone (run_id,completed_at,destroyed_key_count,already_absent_key_count) VALUES ($1,clock_timestamp(),1,0)", [erased.runId]]]);
    await due(erased.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    expect(await waitRow(erased.runId)).toMatchObject({ outcome: "ENDED", tries: 0 });
    expect(await publicOf(erased.runId)).toEqual({ snapshots: 0, events: [] });
    // The account asked for its closing meanwhile.
    const closing = await waitingRun("closing");
    expect(await press(closing)).toBe(true);
    const erasureId = randomUUID();
    await database.pool.query("INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at) VALUES($1,$2,clock_timestamp(),clock_timestamp()+interval '1 day')",
      [erasureId, owner.userId]);
    try {
      await due(closing.runId);
      expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
      expect(await waitRow(closing.runId)).toMatchObject({ outcome: "ENDED" });
    } finally {
      await database.pool.query("UPDATE identity.account_erasure_request SET cancelled_at=clock_timestamp() WHERE erasure_id=$1", [erasureId]);
    }
    // A debate whose plan no longer allows Publish (asked on Free, as the page offers Publish by) ends at its next try too.
    const plan = await waitingRun("plan");
    expect(await press(plan)).toBe(true);
    await seeded([["UPDATE core.run SET plan_tier='free' WHERE run_id=$1", [plan.runId]]]);
    await due(plan.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    // A Free debate, a dig and a debate already public never start a wait, and their grants stay unconsumed.
    const free = await finishedRun("free", "free");
    const freeGrant = await grantFor(free.runId);
    expect(await press(free, freeGrant)).toBe(false);
    expect(await grantConsumed(freeGrant)).toBe(false);
    const dig = await finishedRun("dig", "premium", true);
    expect(await press(dig)).toBe(false);
  }, 240_000);

  it("ends when the debate changed hands: the next try finds another owner and publishes nothing", async () => {
    const run = await waitingRun("changed-hands");
    expect(await press(run)).toBe(true);
    await seeded([["INSERT INTO core.run_ownership_event(run_id,owner_ref,at_seq) VALUES ($1,$2,ledger.allocate_sequence())", [run.runId, other.ownerRef]]]);
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ outcomes: [], ended: 1, judgeCalls: 0 });
    expect(await waitRow(run.runId)).toMatchObject({ outcome: "ENDED" });
    expect(await publicOf(run.runId)).toEqual({ snapshots: 0, events: [] });
  }, 120_000);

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
    expect(await ownersRead(run.runId)).toStrictEqual({ ...PRIVATE, publish_wait: { state: "NOT_CHECKED" } });
    await due(run.runId);
    expect(await sweep(ALLOW)).toMatchObject({ listed: 0, judgeCalls: 0 });
    // The database itself refuses more: a try asked of an ended wait is NOT_WAITING, and the bound is capped in the table.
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

  it("only the press's role may keep, read and stop a wait, and only the marker may sweep and publish one", async () => {
    for (const signature of FUNCTIONS) {
      const allowed = (await database.pool.query<{ role: string }>("SELECT role FROM unnest($1::text[]) AS role WHERE has_function_privilege(role,$2,'EXECUTE') ORDER BY role",
        [ROLES, signature])).rows.map((row) => row.role);
      const expected = ["core.open_publish_wait(uuid,uuid,uuid,uuid,text,text,integer)", "identity.read_own_publish_wait(uuid,uuid)", "identity.cancel_publish_wait(uuid,uuid)"]
        .includes(signature) ? ["debateai_billing_runtime"]
        : ["identity.read_publish_waits_due(integer)", "identity.take_publish_wait_try(uuid,integer)", "identity.end_publish_wait(uuid,text,jsonb)",
          "core.prepare_waiting_publication(uuid,uuid)", "core.publish_waiting_debate(uuid,uuid,text,jsonb,timestamptz)"].includes(signature)
          ? ["debateai_rls_all_accounts"] : [];
      expect(allowed, signature).toEqual(expected);
    }
    for (const role of ROLES) {
      expect((await database.pool.query<{ readable: boolean }>("SELECT has_table_privilege($1,'identity.publish_wait','SELECT,INSERT,UPDATE,DELETE') AS readable",
        [role])).rows[0]!.readable, role).toBe(false);
    }
    // The request login on a connection of its own may not sweep.
    const bare = createPool(logins.url("DATABASE_URL"), { max: 1 });
    opened.push(bare);
    await expect(bare.query("SELECT identity.read_publish_waits_due(10)")).rejects.toMatchObject({ code: "42501" });
    // The owner's page reads nothing for another account's request or a request with no session.
    const run = await waitingRun("readers");
    expect(await press(run)).toBe(true);
    const readAs = (token: string | null, ownerRef: string) => inAccountRequest(token, async () => (await request.query<{ wait: unknown }>(
      "SELECT identity.read_own_publish_wait($1,$2) AS wait", [ownerRef, run.runId])).rows[0]!.wait);
    expect(await readAs(ownerToken, owner.ownerRef)).toMatchObject({ state: "WAITING" });
    expect(await readAs(other.token, owner.ownerRef)).toBeNull();
    expect(await readAs(other.token, other.ownerRef)).toBeNull();
    expect(await readAs(null, owner.ownerRef)).toBeNull();
  }, 120_000);

  it("the account's deletion takes its waits", async () => {
    const leaving = { userId: randomUUID(), ownerRef: randomUUID() };
    await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,
        password_hash,pseudonym,audit_token,owner_ref,state,adult_affirmed_at,created_at)
      VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [leaving.userId, randomBytes(32), `leaving-${randomUUID()}`, randomUUID(), leaving.ownerRef]);
    await database.pool.query(`INSERT INTO identity.publish_wait(run_id,owner_ref,answer_id,answer_version,asked_at,tries,next_try_at)
      VALUES($1,$2,'answer-1',1,now(),0,now() + interval '1 hour')`, [randomUUID(), leaving.ownerRef]);
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [leaving.userId]);
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait WHERE owner_ref=$1", [leaving.ownerRef])).rows[0]!.n).toBe(0);
  }, 120_000);

  it("applies a second time over itself and keeps its rows", async () => {
    const before = (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait")).rows[0]!.n;
    await database.pool.query(await readFile(new URL("../../migrations/0237_publish_waits.sql", import.meta.url), "utf8"));
    expect((await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM identity.publish_wait")).rows[0]!.n).toBe(before);
  }, 120_000);
});
