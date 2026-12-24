// tests/integration/waiting-run-cancel-0293.test.ts
// Migration 0293 on real PostgreSQL, on the product's own logins: a person takes back a debate or a dig that waits for its turn. It never
// starts, nothing is held or charged for it, its card on a public debate is free again and open pages are told; the question it was started
// from is back among the ones not started, with its place among the twenty kept, and the calls made before Start stay counted and go with
// the question to the next debate started from it. Cancel and start at the same moment, from two connections, in both orders: one of them
// happens and the other is told so. People, debates and digs are made up; no AI is asked anything.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PostgresAskApplication } from "@debateai/api";
import {
  BEFORE_START_RULE, costEnvelopeDay, linkBeforeStartCalls, preStartSpendRef, readRunQuotaUsed, recordPreStartCharge, withSpendDecisionLock, type PersonWindow
} from "@debateai/budget";
import { beforeStartSpentSql } from "../../packages/budget/src/before-start-rule.js";
import { PublicDebateSchema, type AskRequest, type Session } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, MemorySavedQuestionKeyStore, PublicationCipher, generateDek, loadKek
} from "../../packages/crypto/src/index.js";
import {
  configureContentEncryption, contentCipherFor, EntitlementRepository, migrate, PostgresDigModelRepository, PostgresInvestigationRepository,
  PostgresPublicTreeRepository, RunWaitRepository, type Pool
} from "@debateai/db";
import { ASK_CLARIFY_SPEND_REF } from "../../apps/api/src/ask-clarify.js";
import { stopIsOurs } from "../../apps/api/src/run-continue.js";
import { PostgresLiveMarksRepository } from "../../apps/api/src/live/marks.js";
import { createSavedQuestionService, type SavedQuestionGate } from "../../apps/api/src/saved-questions/service.js";
import { readActiveAccountOf, savedQuestionStoreFrom } from "../../apps/api/src/saved-questions/store.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type ApiTestPools, type RlsLogins } from "../support/rls-logins.js";
import { MemoryUserDekStore, newStartStepKey, savedDocOf, savedScopeOf, savedSigner } from "../support/saved-questions.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { waitingLineApi, type WaitingLineApiInput } from "../support/waitingLineApi.js";

// Built from pieces, so no line pairs a *_KEY name with a literal (gitleaks).
const OLD = ["r16", "0123456789ab"].join("-");
const NEW = ["r17", "0123456789ab"].join("-");
/** The month's credit in these cases, which the person's earlier debate used up. */
const MONTH = 100_000;
const FACTS = { facts: [], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
  buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } as const;

let database: TestDatabase;
let logins: RlsLogins | undefined;
let pools: ApiTestPools;
let secretRoot: string;
let runKeys: FileRunContentKeyStore;
let userDeks: FileUserDekStore;
let now = new Date("2034-05-01T10:00:00.000Z");
/** Whether the clock is still in the month every person here has used up; else in the next one, which begins now. */
let monthSpent = true;
const users = new Map<string, string>();
const tokens = new Map<string, string>();
const publicationCipher = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())));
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
  const owner = Object.freeze({ userId, ownerRef, sessionId, secretRoot, runKeys });
  // What the person has used this month: one earlier debate, pinned to their plan and charged.
  const entitlements = new EntitlementRepository(database.pool);
  const earlier = await createEncryptedStoryRun(database.pool, owner, "An earlier debate?");
  const { planId, eventId } = await entitlements.current(ownerRef, now);
  const client = await database.pool.connect();
  try { await entitlements.recordRunChargeScope(client, { runId: earlier, ownerRef, planId, entitlementEventId: eventId, admittedAt: now }); } finally { client.release(); }
  await seeded([[`INSERT INTO ledger.model_spend (spend_id,spend_source,run_id,provider_ref,charged_on,charge_micros,input_tokens,output_tokens,recorded_at)
    VALUES ($1,'RUN',$2,'provider-1',$3::date,$4,1,1,$3)`, [randomUUID(), earlier, now, MONTH]]]);
  return owner;
}
const inside = <T>(who: StoryEncryptedOwner, use: () => Promise<T>) => inAccountRequest(tokens.get(who.ownerRef)!, use);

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
      residual_objections: ["Winter storms close the pier."], reversal_point: "none", as_of: at.toISOString(), nodes: [], edges: [], tree_included: false } });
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
const month = (): readonly PersonWindow[] => [Object.freeze({ scope: "PERSON_MONTH" as const, limitMicros: MONTH,
  periodStart: monthSpent ? new Date(now.getTime() - 86_400_000) : now, resetsAt: new Date(now.getTime() + 86_400_000), closeBasisPoints: 9_500, finishBasisPoints: 11_500 })];

/** One release's API on this file's logins, clock and month (tests/support/waitingLineApi.ts). */
const api = (release: string, input: WaitingLineApiInput = {}): PostgresAskApplication => waitingLineApi(pools, { release, now: () => now, month }, input);

const ASK: AskRequest = {
  question_line: "Would winter ridership fill the second pier?", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker-declaration:handover",
  composition_budget_tier: "low", depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" },
  decision_scope: "waiting hand-over test", as_of: "2026-10-22T00:00:00.000Z", steering_presets: [], plan_tier: "free", steering_annotations: []
};
const sessionOf = (who: StoryEncryptedOwner): Session => ({ asker_id: `owner:${who.ownerRef}`, session_id: who.sessionId, caller_scope: "ASKER",
  ownership_provenance: "server_session", provisional_identity_model: false } as unknown as Session);

/** What the person presses Start on: a debate, a dig on their own debate, on a public one, or on their private copy of it. */
async function pressed(release: string, who: StoryEncryptedOwner, parent: Pick<AskRequest, "parent" | "public_parent"> = {}, runId?: string): Promise<string> {
  const accepted = await inside(who, () => api(release).submit({ ...ASK, ...parent }, sessionOf(who),
    { kind: "server", userId: who.userId, ownerRef: who.ownerRef }, undefined, runId === undefined ? undefined : { runId }));
  expect(accepted.status).toBe("WAITING");
  return accepted.run_ref;
}
const pick = { kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:b1", text: "Storms close it for days." };
async function privateDig(release: string, who: StoryEncryptedOwner): Promise<string> {
  const parent = await createEncryptedStoryRun(database.pool, who, "Should Harbour Town build a second ferry pier?");
  await persistTerminalRun({ pool: database.pool, runId: parent, fixtureKey: randomUUID(), factBundle: FACTS });
  const run = await pressed(release, who, { parent: { run_ref: parent, places: ["path:b1"], mode: "quick", picks: [pick] } } as never);
  await inside(who, async () => {
    expect((await new PostgresInvestigationRepository(pools.runtime).join({ ownerRef: who.ownerRef, parentRunId: parent, childRunId: run, places: ["path:b1"], mode: "quick" })).outcome).toBe("JOINED");
  });
  return run;
}
async function publicDig(release: string, who: StoryEncryptedOwner, debate: Debate, position: string): Promise<string> {
  const run = await pressed(release, who, { public_parent: { public_ref: debate.ref, places: [`path:${position}`], mode: "quick", picks: [pick] } } as never);
  await inside(who, async () => {
    expect(await new PostgresPublicTreeRepository(pools.runtime).join({ ownerRef: who.ownerRef, publicationRef: debate.ref, parentRunId: debate.root, childRunId: run,
      positionRef: position })).toEqual({ outcome: "JOINED", digLevel: 1 });
  });
  return run;
}
const one = async <T>(sql: string, values: readonly unknown[] = []): Promise<T> => (await database.pool.query<{ value: T }>(sql, [...values])).rows[0]!.value;
const waits = (run: string) => one<boolean>("SELECT EXISTS (SELECT 1 FROM core.run_waiting_v WHERE run_id=$1) AS value", [run]);
const jobs = async (run: string) => (await database.pool.query<{ state: string; terminal_reason: string | null }>(
  "SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1 ORDER BY created_at_seq", [run])).rows;
const rows = (relation: string, column: string, run: string) => one<number>(`SELECT count(*)::int AS value FROM ${relation} WHERE ${column}=$1`, [run]);
const switchTo = async (release: string, from: string | null) => {
  // A way back stages the older release again first, as the upload tool does.
  if (await one<string | null>("SELECT (SELECT state FROM core.read_release_state($1)) AS value", [release]) !== "STAGED") {
    await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  }
  await database.pool.query("SELECT core.record_release_switch($1,$2,now(),'test',NULL)", [release, from]);
};
const minuteLater = (): void => { now = new Date(now.getTime() + 60_000); };

const CANCELLED = "RUN_SETUP_FAILED:CANCELLED_BY_PERSON";
/** The person's press of Cancel, as the API sends it: in their own request, on the API's login. */
const cancelled = (who: StoryEncryptedOwner, run: string) => inside(who, () => new RunWaitRepository(pools.runtime).cancel(who.ownerRef, run));
/** What nobody may find about a run that never started. */
const nothingStarted = async (run: string) => [await rows("core.run_wait_start", "run_id", run), await rows("ledger.model_spend_hold", "run_id", run),
  await rows("ledger.model_spend", "run_id", run), await rows("core.run_supersession", "old_run_id", run), await rows("identity.run_handover", "run_id", run)];
/** This file's own clock moves on, and the month every person here had used up is over: the line may start whatever still waits. */
const newMonth = (): void => { monthSpent = false; minuteLater(); };

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-waiting-cancel-"));
  userDeks = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  runKeys = new FileRunContentKeyStore(secretRoot, userDeks, async (candidate) => {
    const userId = users.get(candidate);
    if (userId === undefined) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  configureContentEncryption(database.pool, new ContentCipher(runKeys));
  logins = await provisionRlsLogins(database);
  pools = logins.apiPools();
  for (const pool of new Set(Object.values(pools))) if (contentCipherFor(pool) === undefined) configureContentEncryption(pool, contentCipherFor(database.pool)!);
  for (const release of [OLD, NEW]) await database.pool.query("SELECT core.record_release_event($1,'STAGED','test',NULL)", [release]);
  await switchTo(OLD, null);
}, 600_000);

afterAll(async () => {
  await logins?.end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

/** Each case begins on r16, current, with nobody else's work in line or running. */
beforeEach(async () => {
  vi.restoreAllMocks();
  if (await one<string>("SELECT release_key AS value FROM core.read_current_release()") !== OLD) await switchTo(OLD, NEW);
  await seeded([["UPDATE core.work_item SET state='DONE', claimed_by=NULL, claim_deadline=NULL WHERE state IN ('READY','CLAIMED')", []],
    ["INSERT INTO core.run_wait_start (run_id, started_at) SELECT run_id, clock_timestamp() FROM core.run_waiting_v", []]]);
  minuteLater();
  monthSpent = true;
});

/** Waits until so many connections of the API wait for a lock. */
const lockWaits = (count: number) => vi.waitFor(async () => expect(await one<number>(
  "SELECT count(*)::int AS value FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND state='active'")).toBeGreaterThanOrEqual(count),
{ timeout: 60_000, interval: 20 });

describe("0293: a person takes back what waits", () => {
  it("a debate, a dig on their own debate and a dig on a public one: closed with their own code, never started, nothing held or charged, by this release or the next", async () => {
    const [ana, bo, cy, di] = [await account(), await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const work = [[bo, await pressed(OLD, bo)], [cy, await privateDig(OLD, cy)], [di, await publicDig(OLD, di, debate, "added:w")]] as const;
    for (const [who, run] of work) expect(await cancelled(who, run)).toEqual({ outcome: "CANCELLED", questionKept: false });
    const dispatched: string[] = [];
    newMonth();
    await expect(api(OLD, { dispatched }).wakeWaitingRuns()).resolves.toMatchObject({ waiting: 0, started: 0, failed: 0 });
    await switchTo(NEW, OLD);
    minuteLater();
    await expect(api(NEW, { dispatched }).wakeWaitingRuns()).resolves.toMatchObject({ waiting: 0, started: 0, failed: 0 });
    expect(dispatched).toEqual([]);
    for (const [, run] of work) {
      expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: CANCELLED }]);
      expect(await nothingStarted(run)).toEqual([0, 0, 0, 0, 0]);
      expect(await rows("identity.dig_run", "run_id", run)).toBe(run === work[0][1] ? 0 : 1);
    }
  }, 300_000);

  it("pressed twice, and twice at the same moment: the same answer, one row", async () => {
    const bo = await account();
    const run = await pressed(OLD, bo);
    expect(await Promise.all([cancelled(bo, run), cancelled(bo, run)])).toEqual([{ outcome: "CANCELLED", questionKept: false }, { outcome: "CANCELLED", questionKept: false }]);
    expect(await cancelled(bo, run)).toEqual({ outcome: "CANCELLED", questionKept: false });
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: CANCELLED }]);
  }, 300_000);

  it("another account, whichever id it names, a missing run, and a debate deleted while it waited: NOT_FOUND, nothing written", async () => {
    const [bo, eve] = [await account(), await account()];
    const run = await pressed(OLD, bo);
    const notFound = { outcome: "NOT_FOUND", questionKept: false };
    expect(await cancelled(eve, run)).toEqual(notFound);
    // Her own request, naming his account.
    expect(await inside(eve, () => new RunWaitRepository(pools.runtime).cancel(bo.ownerRef, run))).toEqual(notFound);
    expect(await cancelled(bo, randomUUID())).toEqual(notFound);
    expect([await waits(run), await jobs(run)]).toEqual([true, []]);
    // Deleted by its person while it waited: there is no such debate any more.
    await seeded([["INSERT INTO serve.private_run_key_cleanup_intent (request_ref,user_id,run_id,requested_at,cleanup_publication_refs) VALUES ($1,$2,$3,clock_timestamp(),'{}')",
      [randomUUID(), bo.userId, run]]]);
    expect(await cancelled(bo, run)).toEqual(notFound);
    expect(await jobs(run)).toEqual([]);
  }, 300_000);

  it("already started, or closed for another reason: told which, nothing written, and what we gave back stays as it is", async () => {
    const [bo, cy] = [await account(), await account()];
    const [started, closed] = [await pressed(OLD, bo), await pressed(OLD, cy)];
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,command_key,state,terminal_reason,created_at_seq,node_set,failed_at)
      VALUES ($1,$2,'Q1',$3,'FAILED','RUN_SETUP_FAILED:PLAN_CHANGED',ledger.allocate_sequence(),'[]'::jsonb,now())`, [randomUUID(), closed, `S00:${closed}:Q1`]]]);
    newMonth();
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1 });
    expect(await cancelled(bo, started)).toEqual({ outcome: "STARTED", questionKept: false });
    expect(await jobs(started)).toEqual([{ state: "READY", terminal_reason: null }]);
    expect(await cancelled(cy, closed)).toEqual({ outcome: "CLOSED", questionKept: false });
    expect(await jobs(closed)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PLAN_CHANGED" }]);
    // A debate that never waited is running or finished, never waiting.
    const never = await createEncryptedStoryRun(database.pool, bo, "A debate that never waited?");
    expect((await cancelled(bo, never)).outcome).toBe("STARTED");
  }, 300_000);

  it("we close it at that very moment, before the cancel can write: it is told as closed, no error, and our closing stands", async () => {
    const [bo, cy] = [await account(), await account()];
    const run = await pressed(OLD, bo);
    const holder = await database.pool.connect();
    let cancel: Promise<unknown>;
    try {
      await holder.query("BEGIN");
      await holder.query(`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq,failed_at)
        VALUES ($1,'Q1','[]'::jsonb,$2,'FAILED','RUN_SETUP_FAILED:PLAN_CHANGED',ledger.allocate_sequence(),clock_timestamp())`, [run, `S00:${run}:Q1`]);
      cancel = cancelled(bo, run);
      await lockWaits(1);
      await holder.query("COMMIT");
    } finally { holder.release(); }
    expect(await cancel).toEqual({ outcome: "CLOSED", questionKept: false });
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PLAN_CHANGED" }]);
    // Its first job is there and nothing says that it failed: it has started.
    const going = await pressed(OLD, cy);
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,command_key,state,created_at_seq,node_set)
      VALUES ($1,$2,'Q1',$3,'READY',ledger.allocate_sequence(),'[]'::jsonb)`, [randomUUID(), going, `S00:${going}:Q1`]]]);
    expect(await cancelled(cy, going)).toEqual({ outcome: "STARTED", questionKept: false });
    expect(await jobs(going)).toEqual([{ state: "READY", terminal_reason: null }]);
  }, 300_000);

  it("admitted again under another address while it waited: the old address answers started, and nothing is written on either", async () => {
    const bo = await account();
    const [old, again] = [await pressed(OLD, bo), await createEncryptedStoryRun(database.pool, bo, "The same debate, admitted again?")];
    await seeded([["INSERT INTO core.run_supersession (old_run_id,new_run_id,reason) VALUES ($1,$2,'READMITTED')", [old, again]]]);
    expect(await cancelled(bo, old)).toEqual({ outcome: "STARTED", questionKept: false });
    expect([await jobs(old), await jobs(again)]).toEqual([[], []]);
  }, 300_000);

  it("Continue refuses it, and it is no stop of ours", async () => {
    const bo = await account();
    const run = await pressed(OLD, bo);
    await cancelled(bo, run);
    expect(await inside(bo, () => new PostgresDigModelRepository(pools.runtime).continueFailedRun(bo.ownerRef, run, OLD, 16))).toBe("NOT_CONTINUABLE");
    expect(stopIsOurs(CANCELLED)).toBe(false);
    expect(await jobs(run)).toEqual([{ state: "FAILED", terminal_reason: CANCELLED }]);
  }, 300_000);
});

describe("0293: cancel and start at the same moment", () => {
  const outcomeOf = async (run: string) => ({ started: await rows("core.run_wait_start", "run_id", run), jobs: (await jobs(run)).map((job) => job.terminal_reason ?? job.state) });

  it.each([["this release starts it", false], ["the next release starts it after an upload", true]] as const)("the cancel first in line, then the start: it never starts (%s)", async (_, upload) => {
    const bo = await account();
    const run = await pressed(OLD, bo);
    if (upload) await switchTo(NEW, OLD);
    newMonth();
    const dispatched: string[] = [];
    let cancel!: Promise<unknown>;
    let start!: Promise<unknown>;
    await withSpendDecisionLock(pools.roomDecision, { day: costEnvelopeDay(now), ownerRef: bo.ownerRef }, async () => {
      cancel = cancelled(bo, run);
      await lockWaits(1);
      start = api(upload ? NEW : OLD, { dispatched }).wakeWaitingRuns();
      await lockWaits(2);
    });
    expect(await cancel).toEqual({ outcome: "CANCELLED", questionKept: false });
    await expect(start).resolves.toMatchObject({ started: 0, failed: 0 });
    expect(await outcomeOf(run)).toEqual({ started: 0, jobs: [CANCELLED] });
    expect([dispatched, await nothingStarted(run)]).toEqual([[], [0, 0, 0, 0, 0]]);
  }, 300_000);

  it.each([["this release starts it", false], ["the next release starts it after an upload", true]] as const)("the start first, the cancel while it is being written: it starts, and the person is told so (%s)", async (_, upload) => {
    const bo = await account();
    const run = await pressed(OLD, bo);
    if (upload) await switchTo(NEW, OLD);
    newMonth();
    const { WorkItemRepository } = await import("@debateai/battery");
    const queue = WorkItemRepository.prototype.enqueueOn;
    let cancel: Promise<unknown> | undefined;
    vi.spyOn(WorkItemRepository.prototype, "enqueueOn").mockImplementation(async function (this: InstanceType<typeof WorkItemRepository>, ...args) {
      // The start is decided and not yet committed; the press comes now and must wait for it.
      cancel ??= cancelled(bo, run);
      await lockWaits(1);
      return queue.apply(this, args);
    });
    await expect(api(upload ? NEW : OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1, failed: 0 });
    expect(await cancel).toEqual({ outcome: "STARTED", questionKept: false });
    expect(await outcomeOf(run)).toEqual({ started: 1, jobs: ["READY"] });
  }, 300_000);

  it("the run's own row in line is held by whoever moves the run: the cancel waits for it, then takes effect", async () => {
    const bo = await account();
    const run = await pressed(OLD, bo);
    const holder = await database.pool.connect();
    let cancel: Promise<unknown>;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM core.run_wait WHERE run_id=$1 FOR UPDATE", [run]);
      cancel = cancelled(bo, run);
      await lockWaits(1);
      expect(await jobs(run)).toEqual([]);
      await holder.query("COMMIT");
    } finally { holder.release(); }
    expect(await cancel).toEqual({ outcome: "CANCELLED", questionKept: false });
  }, 300_000);

  it("twenty debates, each cancelled as the line starts them, with nothing arranged: every one is started or cancelled, never both, never neither", async () => {
    const people = await Promise.all(Array.from({ length: 20 }, () => account()));
    const work: Array<readonly [StoryEncryptedOwner, string]> = [];
    for (const who of people) work.push([who, await pressed(OLD, who)]);
    newMonth();
    const [answers] = await Promise.all([Promise.all(work.map(([who, run]) => cancelled(who, run))), api(OLD).wakeWaitingRuns()]);
    // Whatever one pass left in line, the next takes.
    for (let left = 5; left > 0; left -= 1) { minuteLater(); await api(OLD).wakeWaitingRuns(); }
    for (const [at, [, run]] of work.entries()) {
      const outcome = await outcomeOf(run);
      expect(outcome, answers[at]!.outcome).toEqual(answers[at]!.outcome === "CANCELLED" ? { started: 0, jobs: [CANCELLED] } : { started: 1, jobs: ["READY"] });
      expect(["CANCELLED", "STARTED"]).toContain(answers[at]!.outcome);
    }
  }, 600_000);
});

describe("0293: what open pages show of it", () => {
  const listMark = async (who: StoryEncryptedOwner) => (await new PostgresLiveMarksRepository(pools.system).ownMarks([who.ownerRef])).get(who.ownerRef);
  const ownMark = async (who: StoryEncryptedOwner, run: string) => (await new PostgresLiveMarksRepository(pools.system).debateMarks([{ ownerRef: who.ownerRef, runId: run }]))[0]!.mark;
  const publicMark = async (debate: Debate) => (await new PostgresLiveMarksRepository(pools.system).publicMarks([debate.ref])).map((each) => `${each.state} ${each.mark}`);

  it("a dig on a public debate: its card is free again for everyone, the person's list and the dig's page are told; a second press tells nobody again", async () => {
    const [ana, bo, cy] = [await account(), await account(), await account()];
    const debate = await publishedDebate(ana);
    const card = (who: StoryEncryptedOwner) => inside(who, async () => (await new PostgresPublicTreeRepository(pools.runtime).readCards(debate.ref))!.taken.get("added:w") ?? "FREE");
    const cards = async () => (await new PostgresLiveMarksRepository(pools.system).publicMarks([debate.ref])).map((each) => each.cards);
    const free = await cards();
    const run = await publicDig(OLD, bo, debate, "added:w");
    expect([await card(ana), await card(cy)]).toEqual(["DIGGING", "DIGGING"]);
    expect(await cards()).not.toEqual(free);
    const before = [await listMark(bo), await ownMark(bo, run)];
    const page = await publicMark(debate);
    await cancelled(bo, run);
    expect([await card(ana), await card(cy)]).toEqual(["FREE", "FREE"]);
    const after = [await listMark(bo), await ownMark(bo, run)];
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    // Of a dig that runs or waits the page draws its cards alone, which have a mark of their own; the page's other mark stays.
    expect(await cards()).toEqual(free);
    expect(await publicMark(debate)).toEqual(page);
    await cancelled(bo, run);
    expect([await listMark(bo), await ownMark(bo, run)]).toEqual(after);
    // One dig of several linked cards holds each of them, and gives each back.
    const linked = await pressed(OLD, bo, { public_parent: { public_ref: debate.ref, places: ["path:added:w", "path:added:o:0"], mode: "quick", picks: [pick] } } as never);
    const taken = (who: StoryEncryptedOwner) => inside(who, async () => Object.fromEntries((await new PostgresPublicTreeRepository(pools.runtime).readCards(debate.ref))!.taken));
    await inside(bo, async () => {
      expect((await new PostgresPublicTreeRepository(pools.runtime).joinCards({ ownerRef: bo.ownerRef, publicationRef: debate.ref, parentRunId: debate.root,
        childRunId: linked, positionRefs: ["added:w", "added:o:0"] })).outcome).toBe("JOINED");
    });
    expect(await taken(cy)).toEqual({ "added:w": "DIGGING", "added:o:0": "DIGGING" });
    expect(await cancelled(bo, linked)).toEqual({ outcome: "CANCELLED", questionKept: false });
    expect(await taken(cy)).toEqual({});
    // Somebody else digs the same card.
    await publicDig(OLD, cy, debate, "added:w");
    expect(await card(ana)).toBe("DIGGING");
  }, 300_000);
});

describe("0293: the question the debate was started from", () => {
  const signing = newStartStepKey();
  /** The API's own service over the real store and rows, with one person's kept question; the keys are the test's. */
  async function kept(who: StoryEncryptedOwner, count = 1, page: Readonly<Record<string, unknown>> = {}) {
    const deks = new MemoryUserDekStore();
    await deks.store(who.userId, generateDek());
    const keys = new MemorySavedQuestionKeyStore(deks);
    const reported: string[] = [];
    const service = createSavedQuestionService({ store: savedQuestionStoreFrom((sql, values) => pools.runtime.query(sql, values)), keys, key: signing, waiting: new RunWaitRepository(pools.runtime),
      report: (code) => { reported.push(code); } });
    const caller = Object.freeze({ ownerRef: who.ownerRef, userId: who.userId });
    const gate: SavedQuestionGate = { teamAdmits: true, consentGiven: async () => true, bindingOf: async () => ({ ownerScope: savedScopeOf(caller), planKey: "premium" }) };
    const ids: string[] = [];
    for (let made = 0; made < count; made += 1) ids.push((await inside(who, () => service.create(caller, { doc: savedDocOf(savedSigner(signing, caller), { page }) }, gate))).id);
    const listed = () => inside(who, async () => (await service.list(caller, gate)).questions.map((question) => question.id));
    const read = (id: string) => inside(who, () => service.read(caller, id, gate));
    const sweep = () => new RunWaitRepository(pools.system).servedQuestions(100).then(async (due) => {
      const pass = createSavedQuestionService({ store: savedQuestionStoreFrom((sql, values) => pools.system.query(sql, values)), keys, key: signing, waiting: { ...waitingRows, servedQuestions: async () => due }, report: (code) => { reported.push(code); } });
      return pass.removeServed!((ownerRef) => readActiveAccountOf(pools.system, ownerRef));
    });
    const waitingRows = { holdQuestion: () => Promise.reject(new Error("unused")), questionsAway: () => Promise.reject(new Error("unused")) };
    const hold = (id: string, run: string) => inside(who, () => service.hold!(caller, id, run));
    const create = () => inside(who, () => service.create(caller, { doc: savedDocOf(savedSigner(signing, caller)) }, gate));
    return { ids, listed, read, sweep, hold, create, keys, reported };
  }

  it("away while the debate waits, back with its answers when it is taken back, and started again from there", async () => {
    const bo = await account();
    const world = await kept(bo);
    const id = world.ids[0]!;
    const before = await world.read(id);
    const run = await pressed(OLD, bo);
    await world.hold(id, run);
    expect(await world.listed()).toEqual([]);
    expect(await world.sweep()).toBe(0);
    expect(await cancelled(bo, run)).toEqual({ outcome: "CANCELLED", questionKept: true });
    expect(await world.listed()).toEqual([id]);
    expect(await world.read(id)).toEqual(before);
    // Pressed again: the same words, the question still there.
    expect(await cancelled(bo, run)).toEqual({ outcome: "CANCELLED", questionKept: true });
    // Started from there: it waits again, and it is away again.
    const next = await pressed(OLD, bo);
    await world.hold(id, next);
    expect(await world.listed()).toEqual([]);
    // The first debate's Cancel, pressed on an old page, says nothing of a question that is with another debate now.
    expect(await cancelled(bo, run)).toEqual({ outcome: "CANCELLED", questionKept: false });
    newMonth();
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1 });
    expect(await world.listed()).toEqual([]);
    expect(await cancelled(bo, next)).toEqual({ outcome: "STARTED", questionKept: false });
    // The debate may still find its AIs away and go back in line; once an AI was asked for it, the question and its key go.
    expect(await world.sweep()).toBe(0);
    await seeded([["INSERT INTO ledger.call_prompt (attempt_id, run_id, prompt_text) VALUES (gen_random_uuid(), $1, 'a prompt sent')", [next]]]);
    expect(await world.sweep()).toBe(1);
    expect([await world.read(id), await world.keys.exists(id), await rows("identity.waiting_question", "saved_question_id", id)]).toEqual([null, false, 0]);
    expect(await world.sweep()).toBe(0);
    expect(world.reported).toEqual([]);
  }, 300_000);

  it("started from the step that asks before the paths: what was asked there and what was answered come back with it, also after a second debate", async () => {
    const bo = await account();
    const answers = [{ question: "Until when?", answer: "Up to 2050", other: false }, { question: "What should the answer give you?", answer: "A plan for the harbour board", other: true }];
    const kept_clarify = { source: "AI", questions: [{ text: "Until when?", answers: ["Up to 2030", "Up to 2050"] }],
      purpose: { text: "What do you want the answer for?", answers: ["To vote on it", "To write to the council"] },
      outcome: { text: "What should the answer give you?", answers: ["A complete plan", "A judgement with its reasons"],
        sentences: ["What I want to get is: a complete plan.", "What I want to get is: a judgement with its reasons."], briefs: ["The plan names every step, in order.", null] } };
    const world = await kept(bo, 1, { sent_goal: { answers }, kept_clarify, lists_asked: true });
    const id = world.ids[0]!;
    const before = await world.read(id);
    expect((before!.doc as Readonly<{ page: unknown }>).page).toMatchObject({ sent_goal: { answers }, kept_clarify, lists_asked: true });
    for (let time = 0; time < 2; time += 1) {
      const run = await pressed(OLD, bo);
      await world.hold(id, run);
      expect(await world.listed()).toEqual([]);
      expect(await cancelled(bo, run)).toEqual({ outcome: "CANCELLED", questionKept: true });
      expect(await world.listed()).toEqual([id]);
      expect(await world.read(id)).toEqual(before);
    }
  }, 300_000);

  it("twenty kept: the one that waits keeps its place, so no other takes it and it always comes back", async () => {
    const bo = await account();
    const world = await kept(bo, 20);
    const id = world.ids[7]!;
    const run = await pressed(OLD, bo);
    await world.hold(id, run);
    expect(await world.listed()).toHaveLength(19);
    await expect(world.create()).rejects.toMatchObject({ code: "SAVED_QUESTIONS_FULL" });
    expect(await cancelled(bo, run)).toEqual({ outcome: "CANCELLED", questionKept: true });
    const listed = await world.listed();
    expect(listed).toHaveLength(20);
    expect(listed).toContain(id);
  }, 300_000);

  it("closed for another reason before it started: the question comes back as well; deleted by its person meanwhile: the cancel says it is not kept", async () => {
    const [bo, cy] = [await account(), await account()];
    const [his, hers] = [await kept(bo), await kept(cy)];
    const [closed, taken] = [await pressed(OLD, bo), await pressed(OLD, cy)];
    await his.hold(his.ids[0]!, closed);
    await hers.hold(hers.ids[0]!, taken);
    await seeded([[`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,command_key,state,terminal_reason,created_at_seq,node_set,failed_at)
      VALUES ($1,$2,'Q1',$3,'FAILED','RUN_SETUP_FAILED:PLAN_CHANGED',ledger.allocate_sequence(),'[]'::jsonb,now())`, [randomUUID(), closed, `S00:${closed}:Q1`]]]);
    expect(await his.listed()).toEqual(his.ids);
    await inside(cy, () => pools.runtime.query("SELECT identity.delete_saved_question($1,$2)", [cy.ownerRef, hers.ids[0]]));
    expect(await cancelled(cy, taken)).toEqual({ outcome: "CANCELLED", questionKept: false });
  }, 300_000);

  it("nobody holds another person's question or names another person's debate", async () => {
    const [bo, eve] = [await account(), await account()];
    const [his, hers] = [await kept(bo), await kept(eve)];
    const [run, own] = [await pressed(OLD, bo), await pressed(OLD, eve)];
    const line = new RunWaitRepository(pools.runtime);
    expect(await inside(eve, () => line.holdQuestion(eve.ownerRef, his.ids[0]!, own))).toBe("GONE");
    expect(await inside(eve, () => line.holdQuestion(eve.ownerRef, hers.ids[0]!, run))).toBe("GONE");
    expect(await inside(eve, () => line.holdQuestion(bo.ownerRef, his.ids[0]!, run))).toBe("GONE");
    expect([...await inside(eve, () => line.questionsAway(bo.ownerRef))]).toEqual([]);
    expect([await his.listed(), await hers.listed()]).toEqual([his.ids, hers.ids]);
  }, 300_000);
});

/** One question's calls before Start, by the product's own writers: a clarifying question or a dig's brief, and a path list. */
const [SMALL_CALL, PATH_LIST] = [22, 33];
async function askedBeforeStart(who: StoryEncryptedOwner): Promise<string> {
  const tryRef = randomBytes(32).toString("hex");
  const chargedOn = new Date().toISOString().slice(0, 10);
  expect((await pools.system.query<{ outcome: string }>("SELECT identity.record_ask_clarify_try_charge($1,$2,NULL,NULL,$3,$4::date,$5,7,9,$6) AS outcome",
    [randomUUID(), who.ownerRef, ASK_CLARIFY_SPEND_REF, chargedOn, SMALL_CALL, tryRef])).rows[0]!.outcome).toBe("RECORDED");
  await recordPreStartCharge(pools.system, { spendId: randomUUID(), ownerRef: who.ownerRef, grant: null, kind: "LIST",
    providerRef: preStartSpendRef("LIST", "deepinfra", "zai-org/GLM-5.3-Flash"), chargedOn, chargeMicros: PATH_LIST, inputTokens: 7, outputTokens: 9, tryRef });
  return tryRef;
}
const given = (who: StoryEncryptedOwner, tryRef: string, run: string) => inside(who, () => linkBeforeStartCalls(pools.runtime, { ownerRef: who.ownerRef, tryRef, runId: run }));
/** What the person is told, by the rule in force: how much of their quota the calls before Start took, and whether this run took any. */
const beforeStart = (who: StoryEncryptedOwner, run: string) => inside(who, async () => {
  const spent = (await pools.runtime.query<{ spent: string }>(`SELECT ${beforeStartSpentSql(BEFORE_START_RULE, "$1::uuid", "now()-interval '1 hour'", "now()+interval '1 hour'")}::text AS spent`,
    [who.ownerRef])).rows[0]!.spent;
  return [Number(spent), await readRunQuotaUsed(pools.runtime, { ownerRef: who.ownerRef, runId: run })];
});
const [COUNTED, GIVEN_BACK] = [[SMALL_CALL + PATH_LIST, "SOME"], [0, "NONE"]];

describe("0293: the calls made before Start", () => {
  it("stay counted when the person takes the debate back, are not made again for the same question, and count once when it is started again", async () => {
    const bo = await account();
    const tryRef = await askedBeforeStart(bo);
    const run = await pressed(OLD, bo);
    expect(await given(bo, tryRef, run)).toBe(2);
    expect(await beforeStart(bo, run)).toEqual(COUNTED);
    await cancelled(bo, run);
    expect(await beforeStart(bo, run)).toEqual(COUNTED);
    const next = await pressed(OLD, bo);
    // The question's own reference is on the kept question, so the calls go with it: the same two, counted once.
    expect(await given(bo, tryRef, next)).toBe(2);
    expect(await beforeStart(bo, next)).toEqual(COUNTED);
    expect(await given(bo, tryRef, next)).toBe(0);
    newMonth();
    await expect(api(OLD).wakeWaitingRuns()).resolves.toMatchObject({ started: 1 });
    expect(await beforeStart(bo, next)).toEqual(COUNTED);
  }, 300_000);

  it("the same for a dig taken back, and for the next dig from its question", async () => {
    const cy = await account();
    const tryRef = await askedBeforeStart(cy);
    const dig = await privateDig(OLD, cy);
    expect(await given(cy, tryRef, dig)).toBe(2);
    await cancelled(cy, dig);
    expect(await beforeStart(cy, dig)).toEqual(COUNTED);
    const next = await privateDig(OLD, cy);
    expect(await given(cy, tryRef, next)).toBe(2);
    expect(await beforeStart(cy, next)).toEqual(COUNTED);
  }, 300_000);

  it("closed by us before it started: they come back, and a Cancel pressed after that changes nothing", async () => {
    const bo = await account();
    const tryRef = await askedBeforeStart(bo);
    const run = await pressed(OLD, bo);
    await given(bo, tryRef, run);
    expect(await beforeStart(bo, run)).toEqual(COUNTED);
    const { WorkItemRepository } = await import("@debateai/battery");
    expect(await inside(bo, () => new WorkItemRepository(pools.runtime).recordSetupFailure({ runId: run, batteryRowId: "Q1", commandKey: `S00:${run}:Q1`,
      reason: "RUN_SETUP_FAILED:RELEASE_NOT_SERVED" }))).not.toBeNull();
    expect(await beforeStart(bo, run)).toEqual(GIVEN_BACK);
    expect((await cancelled(bo, run)).outcome).toBe("CLOSED");
    expect(await beforeStart(bo, run)).toEqual(GIVEN_BACK);
  }, 300_000);

  it("read by a release that counts as 0168 did, a path list looks given back while the person took the debate back; nothing is written for it, "
    + "so the readers in force say the whole at every moment, also after that release has served in between", async () => {
    const bo = await account();
    const tryRef = await askedBeforeStart(bo);
    const run = await pressed(OLD, bo);
    await given(bo, tryRef, run);
    const lists = () => one<string>("SELECT identity.read_pre_start_spent($1,now()-interval '1 hour',now()+interval '1 hour')::text AS value", [bo.ownerRef]).then(Number);
    expect(await lists()).toBe(PATH_LIST);
    await cancelled(bo, run);
    expect([await lists(), await beforeStart(bo, run)]).toEqual([0, COUNTED]);
    // Started again through that release's own link, which gives a list to a debate once and names no other for it.
    const next = await pressed(OLD, bo);
    await inside(bo, () => pools.runtime.query("SELECT identity.link_pre_start_try($1,$2,$3)", [bo.ownerRef, tryRef, next]));
    expect(await lists()).toBe(0);
    expect((await beforeStart(bo, next))[0]).toBe(COUNTED[0]);
  }, 300_000);
});

describe("0293's functions", () => {
  it("are the API's login's alone, and the pass over every account's questions its own login's outside a request", async () => {
    for (const role of ["public", "debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay", "debateai_data_export_worker", "debateai_rls_all_accounts"]) {
      const may = async (name: string) => one<boolean>("SELECT has_function_privilege($1,$2,'EXECUTE') AS value", [role, name]);
      const billing = role === "debateai_billing_runtime";
      expect([role, await may("identity.cancel_waiting_run(uuid,uuid)"), await may("identity.hold_waiting_question(uuid,uuid,uuid)"), await may("identity.read_waiting_questions(uuid)"),
        await may("identity.read_started_questions(integer)"), await may("identity.waiting_question_state(uuid)")]).toEqual([role, billing, billing, billing, role === "debateai_rls_all_accounts", false]);
    }
    const bo = await account();
    await expect(inside(bo, () => new RunWaitRepository(pools.runtime).servedQuestions(10))).rejects.toMatchObject({ code: "42501" });
  });

  it("applies a second time over itself", async () => {
    await database.pool.query(await readFile(new URL("../../migrations/0293_waiting_run_cancel.sql", import.meta.url), "utf8"));
  });
});
