// A site that only the team may ask on, and the people outside the team whose debates stopped while they still could ask: Continue asks
// the same question as a new one. The REAL API and the REAL runner of tests/support/r22-world.ts on a migrated embedded PostgreSQL, with
// stand-in AIs and a stand-in search. A debate that met the month's limit, a debate that failed, and a dig that failed (its Continue is the
// same route) are kept as they are, with nothing bought, until the site is open to the person again; then they run to their end. A team
// member's goes on throughout. Integration suites are skipped by the CI gate: run this file by hand, alone. Everything is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { postgresRunnerPreviewTeamGateStore, refusePreviewOutsiderWork } from "../../apps/runner/src/runner-preview-team-gate.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { loadV4 } from "../../apps/ui/lib/v4/load.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { askParentOf, ownViewPick } from "../../apps/ui/lib/v4/suggestions.js";
import type { DigTarget } from "../../apps/ui/lib/v4/types.js";
import { ask, panelAgrees, v4Catalog } from "../support/r22-pages.js";
import { startR22World, type R22Account, type R22World } from "../support/r22-world.js";

let world: R22World;
beforeAll(async () => { world = await startR22World({ startStep: "OFF" }); world.setScript(panelAgrees); }, 900_000);
afterAll(async () => { await world?.stop(); });

const AMPLE = Object.freeze({ usd: "100000.000000000", calls: 1_000_000 });
const REFUSED = Object.freeze({ status: 403, body: { error: "PREVIEW_TEAM_ONLY", message: "PREVIEW_TEAM_ONLY" } });
const CONTINUING = Object.freeze({ status: 200, body: { state: "CONTINUING" } });
const FAULT = "RUNNER_EXECUTION_FAILED:UNRECOGNIZED_DOMAIN_ERROR";

/** Rows as the past would have left them: written past the tables' own rules. */
async function planted(sql: string, values: unknown[]): Promise<void> {
  const seed = await world.database.pool.connect();
  try {
    await seed.query("BEGIN"); await seed.query("SET LOCAL session_replication_role = 'replica'");
    await seed.query(sql, values); await seed.query("COMMIT");
  } finally { seed.release(); }
}
const started = async (who: R22Account, question: string, options?: Parameters<typeof ask>[2]): Promise<string> => {
  for (const gate of ["deepinfra", "anthropic"] as const) world.stubs.setRemainingToday(gate, AMPLE);
  return (await ask(who, question, options)).id;
};
/** Stopped by a fault of the site before its first call. */
async function failed(runId: string): Promise<string> {
  world.queue.splice(0);
  await planted("UPDATE core.work_item SET state='FAILED', terminal_reason=$2, failed_at=clock_timestamp() WHERE run_id=$1", [runId, FAULT]);
  return runId;
}
/** Paused by the runner at the month's limit; then the month has room again. */
async function paused(who: R22Account, question: string, earlier: string): Promise<string> {
  const runId = await started(who, question);
  const spendId = randomUUID();
  await world.database.pool.query(`INSERT INTO ledger.model_spend (spend_id, spend_source, run_id, provider_ref, charged_on, charge_micros, input_tokens, output_tokens, spend_phase, recorded_at)
    VALUES ($1,'RUN',$2,'provider-1',(now() AT TIME ZONE 'UTC')::date,7700000,1,1,'BODY',now())`, [spendId, earlier]);
  expect((await world.settle(1)).map((job) => job.result)).toEqual([{ kind: "MONTH_PAUSED" }]);
  await planted("DELETE FROM ledger.model_spend WHERE spend_id=$1", [spendId]);
  await planted("UPDATE identity.run_pause_event SET resumable_at = now() - interval '1 minute' WHERE run_id=$1", [runId]);
  return runId;
}
async function person(label: string, place: string): Promise<Readonly<{ who: R22Account; pausedRun: string; failedRun: string }>> {
  const who = await world.account(label, "PLUS");
  const failedRun = await failed(await started(who, `Should Harbour Town repaint the ${place}?`));
  return Object.freeze({ who, failedRun, pausedRun: await paused(who, `Should Harbour Town rebuild the ${place}?`, failedRun) });
}
const press = async (who: R22Account, runId: string) => {
  const response = await who.send(`${world.base}/v1/runs/${runId}/continue`, { method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": who.identity.rawCsrfToken }, body: "{}" });
  return { status: response.status, body: await response.json() as unknown };
};
/** The debate's work, its pauses and re-opens, and every AI call bought for it. */
async function kept(runId: string) {
  const { pool } = world.database;
  const [job, pauses, calls] = await Promise.all([
    pool.query<{ state: string; terminal_reason: string | null }>("SELECT state, terminal_reason FROM core.work_item WHERE run_id=$1", [runId]),
    pool.query<{ row: unknown }>("SELECT to_jsonb(event) AS row FROM identity.run_pause_event AS event WHERE run_id=$1 ORDER BY 1::text", [runId]),
    pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ledger.model_spend WHERE run_id=$1", [runId])]);
  return { job: job.rows, pauses: pauses.rows, calls: calls.rows[0]!.n };
}
/** The runner started again, as its main.ts starts it. */
const runnerStarts = () => refusePreviewOutsiderWork({ previewConfigured: true, teamUserIds: [...world.previewTeamUserIds],
  ...postgresRunnerPreviewTeamGateStore(world.runnerPool, world.environment.RELEASE_KEY), log: () => undefined });
/** Pressed by its owner while refused: nothing of the debate changes and no AI is asked, whatever the runner does after. */
async function staysAsItIs(who: R22Account, runId: string): Promise<void> {
  const before = await kept(runId);
  const answer = await press(who, runId);
  const ran = (await world.settle(1)).map((job) => job.result);
  // Soft: each stopped debate says for itself what a press did to it.
  expect.soft({ answer, ran, after: await kept(runId) }).toEqual({ answer: REFUSED, ran: [], after: before });
}
async function runsToItsEnd(who: R22Account, runId: string): Promise<void> {
  const before = await kept(runId);
  expect(await press(who, runId)).toEqual(CONTINUING);
  expect((await world.settle(1)).map((job) => [job.runId, (job.result as { kind: string }).kind])).toEqual([[runId, "COMPLETED"]]);
  const after = await kept(runId);
  expect(after.job).toEqual([{ state: "DONE", terminal_reason: null }]);
  expect(after.calls).toBeGreaterThan(before.calls);
}

it("closed to people outside the team: a new question and Continue are refused alike, the stopped debates wait, and go on when the site opens", async () => {
  const boss = await person("closed-boss", "slipway");
  const eva = await person("closed-eva", "ferry pier");
  // Eva's dig on a finished debate of hers, stopped by a fault of the site.
  const root = await started(eva.who, "Should Harbour Town plant plane trees by the quay?");
  expect((await world.settle(1)).map((job) => (job.result as { kind: string }).kind)).toEqual(["COMPLETED"]);
  const page = await loadV4(root, eva.who.client);
  if (page.kind !== "SERVED") throw new Error("the finished debate is not served");
  const path = buildV4Map({ runId: root, answer: page.answer, story: page.story }).paths[0]!;
  const target: DigTarget = { kind: "picks", path, picks: [ownViewPick(path.id, "The quay has no shade at noon.", 0)] };
  const digRun = await failed(await started(eva.who, digQuestion(target, page.answer.question_line, v4Catalog, "en"),
    { parent: askParentOf(root, target, "quick")! }));

  world.previewTeamUserIds.splice(0, world.previewTeamUserIds.length, boss.who.userId);
  await expect(started(eva.who, "Should Harbour Town light the harbour wall?")).rejects.toMatchObject({ status: 403, serverCode: "PREVIEW_TEAM_ONLY" });

  // The runner's start leaves the stopped debates where they are: the paused ones keep their work, and take nobody's place.
  const whatWaits = () => Promise.all([boss.pausedRun, eva.pausedRun, eva.failedRun, digRun].map(kept));
  const waiting = await whatWaits();
  await runnerStarts();
  expect(await whatWaits()).toEqual(waiting);
  expect(waiting[1]!.job).toEqual([{ state: "CLAIMED", terminal_reason: null }]);

  await staysAsItIs(eva.who, eva.pausedRun);
  await staysAsItIs(eva.who, eva.failedRun);
  await staysAsItIs(eva.who, digRun);
  // The team's own go on.
  await runsToItsEnd(boss.who, boss.pausedRun);
  await runsToItsEnd(boss.who, boss.failedRun);

  // Open to her again: each of hers runs to its end.
  world.previewTeamUserIds.push(eva.who.userId);
  await runsToItsEnd(eva.who, eva.pausedRun);
  await runsToItsEnd(eva.who, eva.failedRun);
  await runsToItsEnd(eva.who, digRun);
}, 1_800_000);
