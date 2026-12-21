// A path debate admitted with several companies (a v2 receipt without the one-company member) that has only ONE company's AIs left
// when the runner first picks it up is stopped before any AI is asked: FAILED RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP, with the
// OWNER_STOPPED waiver, so none of the person's quota is counted, the charges before Start included. It is never continued, not even
// where Continue would move it to a newer release: the person asks again. On real PostgreSQL, with the REAL runner composed as main.ts
// composes it on the preview and scripted gates, for one encrypted owner:
//  1. one member left, and two models of one company left (companies counted): set aside, no AI asked, the waiver and the whole quota;
//  2. never Continue, on its own release or where the hand-over would move it;
//  3. a debate with an AI call already on its record is not stopped this way: a debate of several companies that loses its other
//     companies later ends exactly as before (two models of one company left: a failure of ours, parked once, then FAILED with
//     today's code and Continue; one member left: today's single-position answer), its recorded reviews and disputes all kept;
//  4. every member absent: unchanged (RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM).
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question is made up.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { linkPreStartTry, preStartSpendRef, readRunQuotaUsed, recordPreStartCharge } from "@debateai/budget";
import { WorkItemRepository } from "@debateai/battery";
import { PostgresDigModelRepository, createPool, migrate, type Pool } from "@debateai/db";
import { declareHatchetWalkingSkeletonTask } from "@debateai/runner";
import { continueFailedRun, failedRunContinueStoreOf, readFailedRunMark, type FailedRunContinuePort } from "../../apps/api/src/run-continue.js";
import { DEEPSEEK, GLM, HAIKU, MIMO, QWEN, previewDebateHarness, type AdmittedRun } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { runHasRecordedAiCall } from "../../apps/runner/src/run-replay.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
/** The API's login inside the person's own request, as main.ts's Continue store reads. */
let personal: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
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

const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const MIMO_REF = "preview:mimo-v2-6-pro";
const WITH_OLDER_DEEPSEEK = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
/** MiMo's claim probes all refused unbilled: absent at the claim. */
const MIMO_ABSENT = Object.freeze({ [MIMO]: ["UNBILLED", "UNBILLED", "UNBILLED", "UNBILLED"] as const });

const rows = async (sql: string, id: string) => (await database.pool.query(sql, [id])).rows;
const options = (label: string, extra: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label, owner: owner!, question: `preview-one-company-pickup-${label}`, panelRefs: [DS, MIMO_REF], noRotation: true, ...extra });

/** A charge before Start (a path list), linked to the debate as Start links it. */
async function chargedBeforeStart(runId: string): Promise<void> {
  const tryRef = createHash("sha256").update(`try:${randomUUID()}`).digest("hex");
  await recordPreStartCharge(database.pool, { spendId: randomUUID(), ownerRef: owner!.ownerRef, grant: null, kind: "LIST",
    providerRef: preStartSpendRef("LIST", "deepinfra", MIMO), chargedOn: new Date().toISOString().slice(0, 10), chargeMicros: 44,
    inputTokens: 770, outputTokens: 99, tryRef });
  expect(await linkPreStartTry(database.pool, { ownerRef: owner!.ownerRef, tryRef, runId })).toBe(1);
}

/** The runner claims the work item once: the code it ended with, the work item, the waiver, the failure rows and every call. */
async function claimedOnce(debate: AdmittedRun, opts: PathsDebateOptions) {
  const { gates, composed } = await composedPathsRunner(harness, debate, opts);
  const code = await composed.runner.executeWorkItem(debate.workItemId).then(() => null, (error: unknown) => String((error as { code?: unknown }).code));
  const [item] = await rows("SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1", debate.workItemId);
  return {
    code, item,
    waivers: await rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", debate.runId),
    failures: await rows("SELECT code, outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", debate.runId),
    asked: gates.requests.filter((request) => request.kind !== "PROBE").length,
    calls: (await harness.modelCalls(debate.runId)).length
  };
}

const STOPPED = { state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", claimed_by: null };

describe("one company left at the first pickup: stopped before any AI is asked, its whole quota not counted", () => {
  it("one member left: set aside with the owner's-stop waiver, no AI asked, the charge before Start given back", async () => {
    const opts = options("one-left", { probeScripts: MIMO_ABSENT });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await chargedBeforeStart(debate.runId);
    expect(await readRunQuotaUsed(database.pool, { ownerRef: owner!.ownerRef, runId: debate.runId })).toBe("SOME");
    const claimed = await claimedOnce(debate, opts);
    // The task ends as a set-aside ends: nothing written over it, never retried.
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item).toEqual(STOPPED);
    expect(claimed.waivers).toEqual([{ reason: "OWNER_STOPPED" }]);
    expect(claimed.failures).toEqual([{ code: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", outcome: "FAILED" }]);
    // No AI was asked: the gates saw probes only, and the ledger holds no call.
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
    // None of the person's quota is counted for it, the path list before Start included.
    expect(await readRunQuotaUsed(database.pool, { ownerRef: owner!.ownerRef, runId: debate.runId })).toBe("NONE");
  }, 900_000);

  it("two models of one company left (one company, counted in companies): set aside the same way", async () => {
    const opts = options("two-models-left", { panelRefs: [DS, DS_OLDER, MIMO_REF], probeScripts: MIMO_ABSENT, enabledModels: WITH_OLDER_DEEPSEEK });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const claimed = await claimedOnce(debate, opts);
    expect(claimed.item).toEqual(STOPPED);
    expect(claimed.waivers).toEqual([{ reason: "OWNER_STOPPED" }]);
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
  }, 900_000);

  it("never continued: not on its own release, not where Continue would move it to a newer one", async () => {
    const opts = options("never-continue", { probeScripts: MIMO_ABSENT });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    expect((await claimedOnce(debate, opts)).item).toEqual(STOPPED);
    const store = (): FailedRunContinuePort => failedRunContinueStoreOf(new PostgresDigModelRepository(personal));
    const input = { ownerRef: owner!.ownerRef, runId: debate.runId };
    const moving = { destinationOf: async () => Object.freeze({ releaseKey: "r99-cccccccccccc", registerVersion: 99 }),
      resumeInRelease: async () => "RECORDED" as const };
    expect(await readFailedRunMark(input, { store: store() })).toBeNull();
    expect(await readFailedRunMark(input, { store: store(), handover: moving })).toBeNull();
    expect(await continueFailedRun({ ...input, now: new Date() }, { store: store(), handover: moving })).toEqual({ kind: "NOT_CONTINUABLE" });
    expect((await rows("SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1", debate.workItemId))[0]).toEqual(STOPPED);
  }, 900_000);
});

/** A first copy, every company up, lost (its time limit) once a few AI calls were answered; the work item's claim then lapses. */
async function lostAfterSomeCalls(debate: AdmittedRun, opts: PathsDebateOptions, after = 6): Promise<void> {
  const abort = new AbortController();
  let asked = 0;
  const first = await composedPathsRunner(harness, debate, { ...opts, before: (request) => {
    if (request.kind !== "PROBE" && (asked += 1) > after) abort.abort();
    return null;
  } });
  const lost = await first.composed.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal })
    .then((result) => result, (error: unknown) => error);
  expect(lost, "the first copy was lost").toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
  for (const until = Date.now() + 30_000; !first.gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
    if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  await new Promise((resolve) => { setTimeout(resolve, 1_000); });
  await database.pool.query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1",
    [debate.workItemId]);
  expect((await harness.modelCalls(debate.runId)).length).toBeGreaterThan(0);
  expect(await runHasRecordedAiCall(database.pool, debate.runId)).toBe(true);
}

const GONE = ["UNBILLED", "UNBILLED", "UNBILLED", "UNBILLED"] as const;

describe("only at the first pickup, and only one company", () => {
  it("a debate with an AI call on its record keeps today's rules when it is left with one company: never stopped this way", async () => {
    // The four-company panel, its answer roles rotated among its own members (as admission picks them).
    const opts: PathsDebateOptions = { label: "after-a-call", owner: owner!, question: "preview-one-company-pickup-after-a-call" };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(debate, opts);
    // The next copy finds every other company gone: one company left, but not at the first pickup.
    const claimed = await claimedOnce(debate, { ...opts, probeScripts: { [MIMO]: GONE, [QWEN]: GONE, [HAIKU]: GONE } });
    expect(String(claimed.item!.terminal_reason ?? "")).not.toContain("ONE_COMPANY_AT_PICKUP");
    expect(claimed.waivers).toEqual([]);
  }, 900_000);

  /**
   * A path debate of several companies (no receipt member) left with ONE company at a later pickup ends exactly as before this piece:
   *  · two models of one company: off the preview it reaches a review by its own company (DIFFERENT_MAKER_REVIEWER_UNAVAILABLE); on the
   *    preview it stops arguing with its points on the reviewed footing and nothing to serve (NO_SERVABLE_MAKER_POSITION_AFTER_REVIEW).
   *    Either is a failure of ours: parked for its one retry, then FAILED with that code; no waiver; the path list it was charged for
   *    before Start is kept for its Continue (0165's rule for a path debate built from its menu), so that part of the quota counts;
   *    the page offers Continue;
   *  · one member: argued as today's single position (no paths), its answer served DOWNGRADED; the work item DONE.
   * Every review and dispute an earlier copy recorded is kept. Run through the runner's own task, as Hatchet runs it.
   */
  const keptReviews = async (runId: string) => (await rows(`SELECT count(*)::int AS n, count(*) FILTER (WHERE outcome = 'dispute')::int AS disputes
    FROM ledger.node_review WHERE run_id=$1`, runId))[0]!;
  async function dispatchedUntilEnded(debate: AdmittedRun, opts: PathsDebateOptions) {
    const work = new WorkItemRepository(database.pool, { releaseKey: "legacy", workerId: "runner:preview-busy-model" });
    const answers: unknown[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { composed } = await composedPathsRunner(harness, debate, opts);
      let fn: ((dispatch: unknown) => Promise<unknown>) | null = null;
      declareHatchetWalkingSkeletonTask({
        client: { task: (definition: { fn: (dispatch: unknown) => Promise<unknown> }) => { fn = definition.fn; return definition as never; } } as never,
        runner: composed.runner, failures: work, workflowName: "runner:one-company-pickup", engineRetries: 0
      });
      answers.push(await fn!({ runId: debate.runId, workItemId: debate.workItemId })
        .then((ok) => (ok as { kind: string }).kind, (error: { code?: string }) => `FAILED ${String(error.code)}`));
      const [item] = await rows("SELECT state FROM core.work_item WHERE work_item_id=$1", debate.workItemId);
      if (item!.state !== "CLAIMED") break;
      await database.pool.query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1", [debate.workItemId]);
    }
    const input = { ownerRef: owner!.ownerRef, runId: debate.runId };
    return {
      answers,
      item: (await rows("SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", debate.workItemId))[0],
      failures: await rows("SELECT code, outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", debate.runId),
      waivers: await rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", debate.runId),
      quota: await readRunQuotaUsed(database.pool, input),
      mark: await readFailedRunMark(input, { store: failedRunContinueStoreOf(new PostgresDigModelRepository(personal)) }),
      served: await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", debate.runId),
      paths: await rows("SELECT path_id FROM core.path_outcome WHERE run_id=$1", debate.runId)
    };
  }
  for (const [variant, resilience, after, code] of [
    ["off the preview, lost early", false, 6, "DIFFERENT_MAKER_REVIEWER_UNAVAILABLE"],
    ["on the preview, lost early", true, 6, "NO_SERVABLE_MAKER_POSITION_AFTER_REVIEW"],
    ["off the preview, lost after reviews", false, 60, "DIFFERENT_MAKER_REVIEWER_UNAVAILABLE"],
    ["on the preview, lost after reviews", true, 60, "NO_SERVABLE_MAKER_POSITION_AFTER_REVIEW"]] as const) {
    it(`several companies, left later with two models of one company (${variant}): a failure of ours as before, ${code}, with Continue`, async () => {
      const opts: PathsDebateOptions = { label: `two-of-one-later-${String(after)}-${String(resilience)}`, owner: owner!,
        question: `preview-one-company-pickup-two-of-one-later-${String(after)}-${String(resilience)}`,
        panelRefs: [DS, DS_OLDER, MIMO_REF, "preview:qwen-3-8-flash"], enabledModels: WITH_OLDER_DEEPSEEK, ...(resilience ? { resilience: true } : {}) };
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await chargedBeforeStart(debate.runId);
      await lostAfterSomeCalls(debate, opts, after);
      const before = await keptReviews(debate.runId);
      if (after > 6) expect(before.n, "reviews recorded before the loss").toBeGreaterThan(0);
      const ended = await dispatchedUntilEnded(debate, { ...opts, probeScripts: { [MIMO]: GONE, [QWEN]: GONE } });
      expect(ended.answers).toEqual(["RETRY_PARKED", `FAILED ${code}`]);
      expect(ended.item).toEqual({ state: "FAILED", terminal_reason: `RUNNER_EXECUTION_FAILED:${code}` });
      expect(ended.failures).toEqual([{ code, outcome: "PARKED" }, { code, outcome: "FAILED" }]);
      // A failure of ours: no waiver of its own; the path list's charge kept for the Continue; Continue offered. Nothing is served.
      expect(ended.waivers).toEqual([]);
      expect(ended.quota).toBe("SOME");
      expect(ended.mark).toBe("CONTINUABLE");
      expect(ended.served).toEqual([]);
      // Nothing an earlier copy recorded is dropped: every review and dispute is kept.
      expect(await keptReviews(debate.runId)).toEqual(before);
    }, 900_000);
  }

  it("several companies, left later with one member: argued as today's single position, its answer served, as before", async () => {
    const opts: PathsDebateOptions = { label: "one-left-later", owner: owner!, question: "preview-one-company-pickup-one-left-later",
      panelRefs: [DS, MIMO_REF, "preview:qwen-3-8-flash"] };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await chargedBeforeStart(debate.runId);
    await lostAfterSomeCalls(debate, opts, 60);
    const before = await keptReviews(debate.runId);
    expect(before.n).toBeGreaterThan(0);
    const ended = await dispatchedUntilEnded(debate, { ...opts, probeScripts: { [MIMO]: GONE, [QWEN]: GONE } });
    expect(ended.answers).toEqual(["COMPLETED"]);
    expect(ended.item).toEqual({ state: "DONE", terminal_reason: null });
    expect(ended.served).toEqual([{ terminal: "DOWNGRADED" }]);
    // Not argued as paths: no path outcome is written by this copy (the single position answers).
    expect(ended.paths).toEqual([]);
    expect([ended.waivers, ended.failures, ended.mark, ended.quota]).toEqual([[], [], null, "SOME"]);
    expect(await keptReviews(debate.runId)).toEqual(before);
  }, 900_000);

  it("a classic debate (no paths) left with one company at its first pickup is never stopped this way", async () => {
    const debate = await harness.admittedRun("classic-one-left", { panelRefs: [DS, MIMO_REF], owner: owner!, depth: 1, noRotation: true });
    const claimed = await claimedOnce(debate, { ...options("classic-one-left"), probeScripts: MIMO_ABSENT });
    expect(String(claimed.item!.terminal_reason ?? "")).not.toContain("ONE_COMPANY_AT_PICKUP");
    expect(claimed.waivers).toEqual([]);
  }, 900_000);

  it("a debate whose only record is a prompt sent and never answered (a lost copy) is never stopped this way", async () => {
    const opts = options("prompt-only", { probeScripts: MIMO_ABSENT });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query("INSERT INTO ledger.call_prompt (attempt_id, run_id, prompt_text) VALUES (gen_random_uuid(), $1, 'a prompt sent')", [debate.runId]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    expect(await harness.modelCalls(debate.runId)).toEqual([]);
    expect(await runHasRecordedAiCall(database.pool, debate.runId)).toBe(true);
    const claimed = await claimedOnce(debate, opts);
    expect(String(claimed.item!.terminal_reason ?? "")).not.toContain("ONE_COMPANY_AT_PICKUP");
    expect(claimed.waivers).toEqual([]);
  }, 900_000);

  it("a receipt that says one company and that this release cannot read is set aside, never a stop of ours", async () => {
    const opts = options("one-company-unread");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    // The member beside the graders as minted: a receipt of several companies cannot also say one company, so the parse refuses it.
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query(`UPDATE core.run SET envelope_basis = envelope_basis || '{"one_company": true}'::jsonb WHERE run_id = $1`, [debate.runId]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    const claimed = await claimedOnce(debate, opts);
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item).toEqual({ state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", claimed_by: null });
    expect(claimed.waivers).toEqual([{ reason: "SETTINGS_VERSION_UNSUPPORTED" }]);
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
  }, 900_000);

  it("every member absent: unchanged, RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM, no waiver", async () => {
    const opts = options("all-absent", { probeScripts: { ...MIMO_ABSENT, [DEEPSEEK]: ["UNBILLED", "UNBILLED", "UNBILLED", "UNBILLED"] } });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const claimed = await claimedOnce(debate, opts);
    expect(String(claimed.item!.terminal_reason)).toMatch(/RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM$/u);
    expect(claimed.waivers).toEqual([]);
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
  }, 900_000);

  it("a receipt that says one company is never stopped this way: one member is its whole panel, and it runs", async () => {
    const opts = options("one-company-receipt", { panelRefs: [DS], oneCompany: true });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const { gates, composed } = await composedPathsRunner(harness, debate, opts);
    const result = await harness.completedRun(composed, debate, gates);
    expect(result.kind).toBe("COMPLETED");
    expect(await rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", debate.runId)).toEqual([]);
  }, 900_000);
});
