// The older grading is retired: no debate runs or continues without the new grading's engine member on its receipt, and a
// finished debate without it stays readable. On real PostgreSQL, with the REAL runner composed as main.ts composes it on
// the preview and scripted gates:
//  1. the claim: a claimed run whose receipt has no engine member is set aside before any call, FAILED with
//     RUN_SET_ASIDE:ENGINE_ONE_RETIRED, the run's SETTINGS_VERSION_UNSUPPORTED waiver and its failure row on one
//     transaction; the site reads it as SET_ASIDE's plain sentence;
//  2. Continue: the person's own failed debate graded the older way is never continued (read inside the person's own
//     request, as main.ts reads it); the same debate with the engine member is;
//  3. a finished debate whose receipt has no engine member (as the six debates graded the older way have none) still
//     opens: its answer and its story read as before.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question is made up.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PostgresDigModelRepository, createPool, migrate, type Pool } from "@debateai/db";
import { ServeRepository } from "@debateai/serve";
import { StoryRepository } from "@debateai/story";
import { continueFailedRun, failedRunContinueStoreOf, readFailedRunMark, type FailedRunContinuePort } from "../../apps/api/src/run-continue.js";
import { runFailureKind } from "../../apps/ui/lib/v3/runFailure.js";
import { OWNER_CALL_CONCURRENCY, PANEL_REFS, previewDebateHarness } from "../support/preview-debate-harness.js";
import { newGradingReceiptMembers } from "../support/newGradingSettings.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { scriptedAnswers } from "../support/scripted-answers.js";
import { shapeForTest } from "../support/debate-shape-harness.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
/** The API's login inside the person's own request, as main.ts's Continue store reads (0261's test builds it the same way). */
let personal: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
/** A shape's settings, as the debate-shape suites admit a shaped debate. */
const STANDARD_SHAPE = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  const token = await seedLiveSession(database.pool, owner.userId);
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), token);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  await personal?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

/** Writes a run's receipt past core.run's insert-only rule, as the database's own fixtures write a row. */
async function rewriteReceipt(runId: string, sql: string, values: readonly unknown[] = []): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query(`UPDATE core.run SET envelope_basis = ${sql} WHERE run_id = $1`, [runId, ...values]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
/** The receipt as the six debates graded the older way have it: no engine member. */
const withoutEngine = (runId: string) => rewriteReceipt(runId, "envelope_basis - 'engine'");
const hasEngine = async (runId: string) => (await database.pool.query<{ has: boolean }>(
  "SELECT envelope_basis ? 'engine' AS has FROM core.run WHERE run_id=$1", [runId])).rows[0]!.has;

describe("the claim: a receipt without the engine member is set aside before any call", () => {
  it("FAILED RUN_SET_ASIDE:ENGINE_ONE_RETIRED, the SETTINGS_VERSION_UNSUPPORTED waiver and its failure row; no AI is asked", async () => {
    const debate = await harness.admittedRun("door-claim", { panelRefs: PANEL_REFS, depth: 1 });
    expect(await hasEngine(debate.runId)).toBe(true);
    await withoutEngine(debate.runId);
    expect(await hasEngine(debate.runId)).toBe(false);
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY });
    const outcome = await composed.runner.executeWorkItem(debate.workItemId)
      .then((result) => ({ result, code: null as string | null }), (error: unknown) => ({ result: null, code: String((error as { code?: unknown }).code) }));
    // The task ends as a version this release cannot run ends: nothing written over the set-aside.
    expect(outcome).toEqual({ result: null, code: "SETTINGS_VERSION_UNSUPPORTED" });
    const item = (await database.pool.query<{ state: string; terminal_reason: string | null; claimed_by: string | null }>(
      "SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1", [debate.workItemId])).rows[0];
    expect(item).toEqual({ state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ENGINE_ONE_RETIRED", claimed_by: null });
    const waiver = await database.pool.query<{ reason: string }>("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", [debate.runId]);
    expect(waiver.rows).toEqual([{ reason: "SETTINGS_VERSION_UNSUPPORTED" }]);
    const failures = await database.pool.query<{ code: string; outcome: string }>(
      "SELECT code, outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", [debate.runId]);
    expect(failures.rows).toEqual([{ code: "RUN_SET_ASIDE:ENGINE_ONE_RETIRED", outcome: "FAILED" }]);
    // No model call: the gates saw nothing (not even a probe) and the ledger holds no call.
    expect(gates.requests).toEqual([]);
    expect(await harness.modelCalls(debate.runId)).toEqual([]);
    // The page reads it as an update's set-aside: the same plain sentence, none of the person's quota used.
    expect(runFailureKind(item!.terminal_reason)).toBe("SET_ASIDE");
  }, 900_000);

  /**
   * A receipt graded the older way that also carries a shape, claimed by a runner without the shape settings: set aside
   * like every other one (the engine is read before the shape's own refusal), never FAILED for the shape and retried. The
   * same shaped debate WITH its engine member on that runner still meets the shape's refusal: the order changed for the
   * older receipts only.
   */
  it("a shaped receipt without the engine member is set aside on a runner without shape settings; with it, the shape's refusal", async () => {
    const shape = shapeForTest({ plan: "free", makers: PANEL_REFS.length, settings: STANDARD_SHAPE });
    const outcomeOf = async (label: string, older: boolean) => {
      const debate = await harness.admittedRun(label, { panelRefs: PANEL_REFS, depth: 1, shape, settings: STANDARD_SHAPE });
      expect(await database.pool.query<{ has: boolean }>("SELECT envelope_basis ? 'shape' AS has FROM core.run WHERE run_id=$1",
        [debate.runId]).then((read) => read.rows[0]!.has)).toBe(true);
      if (older) await withoutEngine(debate.runId);
      const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
      // No `debateShape`: this runner has no shape settings.
      const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY });
      const code = await composed.runner.executeWorkItem(debate.workItemId)
        .then(() => null, (error: unknown) => String((error as { code?: unknown }).code));
      const item = (await database.pool.query<{ state: string; terminal_reason: string | null }>(
        "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [debate.workItemId])).rows[0];
      return { code, item, requests: gates.requests.length, calls: (await harness.modelCalls(debate.runId)).length };
    };
    const older = await outcomeOf("door-shaped-older", true);
    expect(older).toEqual({ code: "SETTINGS_VERSION_UNSUPPORTED",
      item: { state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ENGINE_ONE_RETIRED" }, requests: 0, calls: 0 });
    const newer = await outcomeOf("door-shaped-newer", false);
    expect(newer.code).toBe("DEBATE_SHAPE_RUNNER_UNCONFIGURED");
    expect(newer.item?.terminal_reason).not.toBe("RUN_SET_ASIDE:ENGINE_ONE_RETIRED");
    expect([newer.requests, newer.calls]).toEqual([0, 0]);
  }, 900_000);

  it("control: the same debate with its engine member runs to its answer", async () => {
    const debate = await harness.admittedRun("door-claim-control", { panelRefs: PANEL_REFS, depth: 1 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY });
    expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
  }, 900_000);
});

describe("Continue: a failed debate graded the older way is never continued", () => {
  const STOP = "RUNNER_EXECUTION_FAILED:PROVIDER_CALL_FAILED";
  /** The person's own debate (its hand-written receipt has no engine member), FAILED on our side. */
  async function failedRun(): Promise<Readonly<{ runId: string; workItemId: string }>> {
    const runId = await createEncryptedStoryRun(database.pool, owner!, "Should Harbour Town build a second ferry pier?");
    const seed = await database.pool.connect();
    try {
      await seed.query("BEGIN");
      await seed.query("SET LOCAL session_replication_role = 'replica'");
      const workItemId = (await seed.query<{ work_item_id: string }>(`INSERT INTO core.work_item (run_id,battery_row_id,node_set,command_key,state,terminal_reason,created_at_seq)
        VALUES ($1,'Q1','[]'::jsonb,$2,'FAILED',$3,ledger.allocate_sequence()) RETURNING work_item_id::text`, [runId, `door:${randomUUID()}`, STOP])).rows[0]!.work_item_id;
      await seed.query("COMMIT");
      return Object.freeze({ runId, workItemId });
    } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
  }
  /** The API's port exactly as main.ts builds it, on the person's own request. */
  const store = (): FailedRunContinuePort => failedRunContinueStoreOf(new PostgresDigModelRepository(personal));
  const itemOf = async (workItemId: string) => (await database.pool.query<{ state: string; terminal_reason: string | null }>(
    "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [workItemId])).rows[0];

  it("the read says so inside the person's own request: older for a receipt without the member, not for one with it", async () => {
    const older = await failedRun();
    const newer = await failedRun();
    await rewriteReceipt(newer.runId, "envelope_basis || $2::jsonb",
      [JSON.stringify(newGradingReceiptMembers({ makers: 1, panelMemberAttempts: 1 }))]);
    const repository = new PostgresDigModelRepository(personal);
    expect(await repository.readRunGradedOlderWay(older.runId)).toBe(true);
    expect(await repository.readRunGradedOlderWay(newer.runId)).toBe(false);
    // A run that is not there reads as nothing.
    expect(await repository.readRunGradedOlderWay(randomUUID())).toBeNull();
  });

  it("not offered and refused, nothing re-opened; the same stop on a receipt with the engine member continues", async () => {
    const older = await failedRun();
    const ownerRef = owner!.ownerRef;
    expect(await readFailedRunMark({ ownerRef, runId: older.runId }, { store: store() })).toBeNull();
    await expect(continueFailedRun({ ownerRef, runId: older.runId, now: new Date() }, { store: store() }))
      .resolves.toEqual({ kind: "NOT_CONTINUABLE" });
    expect(await itemOf(older.workItemId)).toEqual({ state: "FAILED", terminal_reason: STOP });
    // Control: the engine member is the only difference.
    const newer = await failedRun();
    await rewriteReceipt(newer.runId, "envelope_basis || $2::jsonb",
      [JSON.stringify(newGradingReceiptMembers({ makers: 1, panelMemberAttempts: 1 }))]);
    expect(await readFailedRunMark({ ownerRef, runId: newer.runId }, { store: store() })).toBe("CONTINUABLE");
    await expect(continueFailedRun({ ownerRef, runId: newer.runId, now: new Date() }, { store: store() }))
      .resolves.toEqual({ kind: "CONTINUING" });
    expect(await itemOf(newer.workItemId)).toMatchObject({ state: "CLAIMED", terminal_reason: null });
  });
});

describe("a finished debate whose receipt has no engine member stays readable", () => {
  it("its answer and its story open as before; only running and continuing are refused", async () => {
    const debate = await harness.admittedRun("door-readable", { panelRefs: PANEL_REFS, depth: 1 });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY });
    const result = await harness.completedRun(composed, debate, gates);
    const before = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, debate.askerId);
    const storyBefore = await new StoryRepository(database.pool).readForAnswer({
      answerId: result.answerId, answerVersion: null, ownership: { legacyAskerId: debate.askerId } });
    expect(before).not.toBeNull();
    expect(storyBefore).toMatchObject({ outcome: "READY" });
    await withoutEngine(debate.runId);
    const after = await new ServeRepository(database.pool).readAnswerProjection(result.answerId, debate.askerId);
    const storyAfter = await new StoryRepository(database.pool).readForAnswer({
      answerId: result.answerId, answerVersion: null, ownership: { legacyAskerId: debate.askerId } });
    // The receipt's engine member is never part of what the page shows, so the page reads exactly as before.
    expect(after).toEqual(before);
    expect(storyAfter).toEqual(storyBefore);
  }, 900_000);
});
