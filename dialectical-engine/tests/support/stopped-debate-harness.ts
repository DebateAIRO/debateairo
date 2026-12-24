// tests/support/stopped-debate-harness.ts
// A path debate that loses its copy partway and then its other companies, over the paths harness (tests/support/paths-run-harness.ts), as
// a person's debate meets it: a first copy with every company up is lost after some calls (`lostAfterSomeCalls`); the next copies, run
// through the runner's own task as Hatchet runs it, park for the one automatic retry or fail (`dispatchedUntilEnded`); and the person's
// Continue re-opens it (`pressedContinue`). Every figure read is a count or a code, never content.
import { WorkItemRepository } from "@debateai/battery";
import { readRunQuotaUsed } from "@debateai/budget";
import { PostgresDigModelRepository, type Pool } from "@debateai/db";
import { declareHatchetWalkingSkeletonTask } from "@debateai/runner";
import { expect } from "vitest";
import { continueFailedRun, failedRunContinueStoreOf, readFailedRunMark } from "../../apps/api/src/run-continue.js";
import { runHasRecordedAiCall } from "../../apps/runner/src/run-replay.js";
import { composedPathsRunner, type PathsDebateOptions } from "./paths-run-harness.js";
import type { AdmittedRun, previewDebateHarness } from "./preview-debate-harness.js";
import type { GateRequest } from "./preview-gate-stubs.js";

/** A model's claim probes all refused unbilled, for two copies' claims (each asks twice): gone. */
export const GONE = ["UNBILLED", "UNBILLED", "UNBILLED", "UNBILLED"] as const;

export type StoppedDebateWorld = Readonly<{
  harness: ReturnType<typeof previewDebateHarness>;
  /** The migrated database, past every rule. */
  pool: () => Pool;
  /** The API's login inside the person's own request, as main.ts's Continue store reads. */
  personal: () => Pool;
}>;

/** The work item's claim lapsed now: a lost copy's, or a parked debate's as the retry's few minutes would. */
export const lapse = (world: StoppedDebateWorld, workItemId: string) =>
  world.pool().query("UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1", [workItemId]);

/**
 * A first copy, every company up, lost (its time limit) once `after` AI calls were asked, or at the first call of the kind `after` names
 * (its `nth` one, when given); the work item's claim then lapses.
 */
export async function lostAfterSomeCalls(world: StoppedDebateWorld, debate: AdmittedRun, options: PathsDebateOptions,
  after: number | GateRequest["kind"] | Readonly<{ kind: GateRequest["kind"]; nth: number }> = 6): Promise<void> {
  const abort = new AbortController();
  let asked = 0;
  const first = await composedPathsRunner(world.harness, debate, { ...options, before: (request, chat) => {
    if (typeof after === "number" ? request.kind !== "PROBE" && (asked += 1) > after
      : typeof after === "string" ? request.kind === after : request.kind === after.kind && (asked += 1) >= after.nth) abort.abort();
    return options.before?.(request, chat) ?? null;
  } });
  const lost = await first.composed.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal })
    .then((result) => result, (error: unknown) => error);
  expect(lost, "the first copy was lost").toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
  for (const until = Date.now() + 30_000; !first.gates.arrivals.every((arrival) => arrival.answeredAt !== null);) {
    if (Date.now() > until) throw new Error("test: the lost copy's calls did not settle within 30 s");
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  await new Promise((resolve) => { setTimeout(resolve, 1_000); });
  await lapse(world, debate.workItemId);
  expect((await world.harness.modelCalls(debate.runId)).length).toBeGreaterThan(0);
  expect(await runHasRecordedAiCall(world.pool(), debate.runId)).toBe(true);
}

/** The person's own read of a failed debate: CONTINUABLE, KEEPS_FAILING, ENDED or null. */
export const markOf = (world: StoppedDebateWorld, input: Readonly<{ ownerRef: string; runId: string }>) =>
  readFailedRunMark(input, { store: failedRunContinueStoreOf(new PostgresDigModelRepository(world.personal())) });

/** The person presses Continue on a failed debate, through the store as main.ts wires it. */
export const pressedContinue = (world: StoppedDebateWorld, input: Readonly<{ ownerRef: string; runId: string }>) =>
  continueFailedRun({ ...input, now: new Date() }, { store: failedRunContinueStoreOf(new PostgresDigModelRepository(world.personal())) });

/** The debate dispatched once through the runner's own task, as Hatchet runs it: what it answered, and the AI calls the gates saw. */
export async function dispatchedOnce(world: StoppedDebateWorld, debate: AdmittedRun, options: PathsDebateOptions) {
  const work = new WorkItemRepository(world.pool(), { releaseKey: "legacy", workerId: "runner:preview-busy-model" });
  const { composed, gates } = await composedPathsRunner(world.harness, debate, options);
  let fn: ((dispatch: unknown) => Promise<unknown>) | null = null;
  declareHatchetWalkingSkeletonTask({
    client: { task: (definition: { fn: (dispatch: unknown) => Promise<unknown> }) => { fn = definition.fn; return definition as never; } } as never,
    runner: composed.runner, failures: work, workflowName: "runner:stopped-debate", engineRetries: 0
  });
  const answer = await fn!({ runId: debate.runId, workItemId: debate.workItemId })
    .then((ok) => (ok as { kind: string }).kind, (error: { code?: string }) => `FAILED ${String(error.code)}`);
  return { answer, asked: gates.requests.filter((request) => request.kind !== "PROBE").length };
}

/**
 * The debate dispatched through the runner's own task until its work item is no longer held, the claim of a parked one lapsed in between as
 * the retry's few minutes would: what each dispatch answered, and what the debate reads like at its end. `asked`: the AI calls the gates saw.
 */
export async function dispatchedUntilEnded(world: StoppedDebateWorld, debate: AdmittedRun, options: PathsDebateOptions) {
  const pool = world.pool();
  const answers: unknown[] = [];
  let asked = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const dispatched = await dispatchedOnce(world, debate, options);
    answers.push(dispatched.answer);
    asked += dispatched.asked;
    const state = (await pool.query<{ state: string }>("SELECT state FROM core.work_item WHERE work_item_id=$1", [debate.workItemId])).rows[0]!.state;
    if (state !== "CLAIMED") break;
    await lapse(world, debate.workItemId);
  }
  const input = { ownerRef: options.owner.ownerRef, runId: debate.runId };
  const rows = async (sql: string, id: string) => (await pool.query(sql, [id])).rows;
  return {
    answers, asked,
    item: (await rows("SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", debate.workItemId))[0],
    failures: await rows("SELECT code, outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", debate.runId),
    waivers: await rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", debate.runId),
    quota: await readRunQuotaUsed(pool, input),
    mark: await markOf(world, input),
    served: await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", debate.runId),
    paths: await rows("SELECT path_id FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id", debate.runId)
  };
}

/** What a stop must leave as it was: the points in force, every review and dispute, the answered calls and the charges. */
export async function savedWork(world: StoppedDebateWorld, runId: string) {
  const one = async (sql: string) => (await world.pool().query(sql, [runId])).rows[0]!;
  return {
    points: await one("SELECT count(*)::int AS n, count(*) FILTER (WHERE generation_status = 'stale')::int AS set_aside FROM core.node WHERE run_id=$1"),
    reviews: await one("SELECT count(*)::int AS n, count(*) FILTER (WHERE outcome = 'dispute')::int AS disputes FROM ledger.node_review WHERE run_id=$1"),
    calls: await one("SELECT count(*)::int AS n FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'"),
    charges: await one("SELECT count(*)::int AS n, coalesce(sum(charge_micros),0)::text AS micros FROM ledger.model_spend WHERE run_id=$1")
  };
}
