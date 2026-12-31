import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { WorkItemRepository } from "@debateai/battery";
import { RunRepository, createPool, migrate } from "@debateai/db";
import {
  postgresRunnerPreviewTeamGateStore, refusePreviewOutsiderWork
} from "../../apps/runner/src/runner-preview-team-gate.js";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { createSystemTwin } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * GAP-RUNNER (2026-10-09): the runner's start-up team gate over embedded Postgres, connected as
 * the live runner's own login — debateai_runtime (measured on the preview) and, since row-level
 * security S01, the marker role debateai_rls_all_accounts (a system twin, as deploy/postgres/hardening.sql
 * and the dev runner login grant it) — so every read and write below is one the runner may really make.
 * The bare debateai_runtime login, with no account context, sees no job at all (the last case).
 * CI skips this directory; run it before merging. Side-by-side spec §3: every run carries a release key and the gate
 * reads, fails, refuses and counts only its own release's jobs.
 */
let database: TestDatabase;
let runner: Pool;
let bareRunner: Pool;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  runner = createPool(await createSystemTwin(database, "gate_runner_runtime", ["debateai_runtime"]));
  await database.pool.query("CREATE ROLE gate_bare_runtime LOGIN PASSWORD 'gate-bare-private-fixture-only' IN ROLE debateai_runtime");
  const url = new URL(database.connectionString);
  url.username = "gate_bare_runtime";
  url.password = "gate-bare-private-fixture-only";
  bareRunner = createPool(url.toString());
}, 600_000);

afterAll(async () => {
  await runner?.end();
  await bareRunner?.end();
  await database?.stop();
});

async function activeUser(): Promise<Readonly<{ userId: string; ownerRef: string }>> {
  const userId = randomUUID(), ownerRef = randomUUID();
  await database.pool.query(
    `INSERT INTO identity."user" (
       user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
       phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,
       adult_affirmed_at,created_at
     ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [userId, randomBytes(32), `gate-${randomUUID()}`, randomUUID(), ownerRef]
  );
  return { userId, ownerRef };
}

/** A run of `releaseKey` with its first job READY; owned by `ownerRef`, or a legacy asker's run when null. */
async function runWithJob(ownerRef: string | null, releaseKey = ["r1", "aaaaaaaaaaaa"].join("-")): Promise<Readonly<{ runId: string; workItemId: string }>> {
  const runId = await new RunRepository(database.pool).startRun({
    questionLine: "Does the runner refuse an outsider's queued debate on the preview?",
    principal: { kind: "legacy", legacyAskerId: `gate:${randomUUID()}` },
    sessionId: randomUUID(), callerScope: "ASKER", asOf: new Date(),
    askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER", tierProvenanceRef: "asker:test",
    compositionBudgetTier: "low", planTier: "free", depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(2), strangerSampleRate: 0,
    envelopeBasis: fixtureStructuralCeiling(4), registerVersion: 1, batteryVersion: "test",
    askContract: {}, batteryRows: [], releaseKey
  });
  if (ownerRef !== null) await database.pool.query("SELECT core.append_run_ownership_event($1,$2)", [runId, ownerRef]);
  const workItemId = await new WorkItemRepository(database.pool).enqueue({
    runId, batteryRowId: "Q1", nodeSet: [], commandKey: `S00:${runId}:Q1`
  });
  return { runId, workItemId };
}

async function jobRow(workItemId: string) {
  return (await database.pool.query<{ state: string; terminal_reason: string | null; claimed_by: string | null }>(
    "SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1", [workItemId]
  )).rows[0];
}

function gate(teamUserIds: readonly string[], lines: unknown[], releaseKey = ["r1", "aaaaaaaaaaaa"].join("-")) {
  return refusePreviewOutsiderWork({
    previewConfigured: true, teamUserIds, ...postgresRunnerPreviewTeamGateStore(runner, releaseKey), log: (line) => lines.push(line)
  });
}

describe("the runner's start-up team gate, as the runner principal", () => {
  // One database for every case, and the gate reads every open job of its release: each case starts with none open.
  beforeEach(async () => {
    await database.pool.query(
      "UPDATE core.work_item SET state='FAILED', claimed_by=NULL, claim_deadline=NULL, terminal_reason='TEST_CASE_CLOSED' WHERE state IN ('READY','CLAIMED')"
    );
  });

  it("refuses the start while an outsider holds a live claim, then fails only the outsiders' claimable jobs", async () => {
    const team = await activeUser(), outsider = await activeUser();
    const teamJob = await runWithJob(team.ownerRef);
    const teamLive = await runWithJob(team.ownerRef);
    const outsiderReady = await runWithJob(outsider.ownerRef);
    const outsiderClaimed = await runWithJob(outsider.ownerRef);
    const legacy = await runWithJob(null);
    await database.pool.query(
      "UPDATE core.work_item SET state='CLAIMED', claimed_by='old-runner', claim_deadline=clock_timestamp()+interval '10 minutes' WHERE work_item_id = ANY($1::uuid[])",
      [[outsiderClaimed.workItemId, teamLive.workItemId]]
    );

    // A live outsider claim: the start is refused and nothing is written.
    const refusedLines: unknown[] = [];
    await expect(gate([team.userId], refusedLines)).rejects.toMatchObject({ code: "RUNNER_PREVIEW_OUTSIDER_CLAIM_LIVE" });
    expect(await jobRow(outsiderReady.workItemId)).toMatchObject({ state: "READY", terminal_reason: null });
    expect(await jobRow(outsiderClaimed.workItemId)).toMatchObject({ state: "CLAIMED", claimed_by: "old-runner" });

    // Once that claim lapses, the next start fails every outsider job and leaves the team's alone.
    await database.pool.query(
      "UPDATE core.work_item SET claim_deadline=clock_timestamp()-interval '1 second' WHERE work_item_id=$1", [outsiderClaimed.workItemId]
    );
    const lines: unknown[] = [];
    expect(await gate([team.userId], lines)).toEqual({ checked: 5, refused: 3 });
    for (const job of [outsiderReady, outsiderClaimed, legacy]) {
      expect(await jobRow(job.workItemId)).toEqual({ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY", claimed_by: null });
    }
    expect(await jobRow(teamJob.workItemId)).toMatchObject({ state: "READY", terminal_reason: null });
    expect(await jobRow(teamLive.workItemId)).toMatchObject({ state: "CLAIMED", claimed_by: "old-runner" });
    expect(lines).toHaveLength(3);
    expect(JSON.stringify(lines)).not.toMatch(/question|asker|owner/i);

    // What the start-up re-dispatch then hands over: only the team's job.
    const dispatchable = await new WorkItemRepository(runner, { releaseKey: ["r1", "aaaaaaaaaaaa"].join("-") }).listDispatchable(1_000);
    expect(dispatchable.map((item) => item.workItemId)).toEqual([teamJob.workItemId]);

    // A second start finds nothing more to refuse.
    expect(await gate([team.userId], [])).toEqual({ checked: 2, refused: 0 });
  });

  it("never overwrites a job that is no longer claimable, nor the reason already recorded", async () => {
    const outsider = await activeUser();
    const job = await runWithJob(outsider.ownerRef);
    await database.pool.query(
      "UPDATE core.work_item SET state='FAILED', terminal_reason='RUN_SETUP_FAILED:DISPATCH' WHERE work_item_id=$1", [job.workItemId]
    );
    const store = postgresRunnerPreviewTeamGateStore(runner, ["r1", "aaaaaaaaaaaa"].join("-"));
    expect(await store.work.failClaimable({ ...job, reason: "RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY" })).toBe(false);
    expect(await jobRow(job.workItemId)).toMatchObject({ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:DISPATCH" });
  });

  it("an outsider's live claim on another release does not refuse this release's start", async () => {
    const team = await activeUser(), outsider = await activeUser();
    const other = await runWithJob(outsider.ownerRef, ["r2", "bbbbbbbbbbbb"].join("-"));
    await database.pool.query(
      "UPDATE core.work_item SET state='CLAIMED', claimed_by='worker:b', claim_deadline=clock_timestamp()+interval '10 minutes' WHERE work_item_id=$1",
      [other.workItemId]
    );
    const lines: unknown[] = [];
    expect(await gate([team.userId], lines, ["r1", "aaaaaaaaaaaa"].join("-"))).toEqual({ checked: 0, refused: 0 });
    expect(await jobRow(other.workItemId)).toMatchObject({ state: "CLAIMED", claimed_by: "worker:b" });
    expect(lines).toEqual([]);
    // Not vacuous: that release's own start is refused by the same claim.
    await expect(gate([team.userId], [], ["r2", "bbbbbbbbbbbb"].join("-"))).rejects.toMatchObject({ code: "RUNNER_PREVIEW_OUTSIDER_CLAIM_LIVE" });
  });

  it("an outsider's claimable job on another release is left to that release's runner", async () => {
    const team = await activeUser(), outsider = await activeUser();
    const other = await runWithJob(outsider.ownerRef, ["r2", "bbbbbbbbbbbb"].join("-"));
    expect(await gate([team.userId], [], ["r1", "aaaaaaaaaaaa"].join("-"))).toEqual({ checked: 0, refused: 0 });
    expect(await jobRow(other.workItemId)).toMatchObject({ state: "READY", terminal_reason: null });
    expect(await gate([team.userId], [], ["r2", "bbbbbbbbbbbb"].join("-"))).toEqual({ checked: 1, refused: 1 });
    expect(await jobRow(other.workItemId)).toMatchObject({ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY" });
  });

  it("the 100-job cap counts this release's jobs only", async () => {
    const team = await activeUser();
    const other = await runWithJob(team.ownerRef, ["r2", "bbbbbbbbbbbb"].join("-"));
    const work = new WorkItemRepository(database.pool);
    for (let i = 1; i <= 100; i += 1) {
      await work.enqueue({ runId: other.runId, batteryRowId: "Q1", nodeSet: [], commandKey: `S00:${other.runId}:Q1:${i}` });
    }
    expect(await gate([team.userId], [], ["r1", "aaaaaaaaaaaa"].join("-"))).toEqual({ checked: 0, refused: 0 });
    // Not vacuous: those 101 READY jobs saturate their own release's start.
    await expect(gate([team.userId], [], ["r2", "bbbbbbbbbbbb"].join("-"))).rejects.toMatchObject({ code: "RUNNER_STARTUP_BACKLOG_SATURATED" });
  });

  /** A debate of `ownerRef` stopped at the month's limit, as the runner leaves it: its job let go, or its claim still running out (`claimEnds`). */
  async function pausedAtTheMonth(ownerRef: string, claimEnds: string | null = null) {
    const job = await runWithJob(ownerRef);
    if (claimEnds !== null) {
      await database.pool.query(
        "UPDATE core.work_item SET state='CLAIMED', claimed_by='old-runner', claim_deadline=clock_timestamp()+$2::interval WHERE work_item_id=$1",
        [job.workItemId, claimEnds]
      );
    }
    await database.pool.query(
      `INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind,reason,resumable_at,planned_calls,planned_searches,planned_micros)
       VALUES ($1,1,$2,'PAUSED','MONTH_WALL',now()+interval '20 days',1,0,1)`, [job.runId, ownerRef]
    );
    return job;
  }

  it("debates paused at the month's limit fill no place under the 100-job cap, however many there are; open ones still do", async () => {
    const team = await activeUser();
    for (let no = 0; no < 100; no += 1) await pausedAtTheMonth(team.ownerRef, no % 2 === 0 ? null : "-1 day");
    expect(await gate([team.userId], [])).toMatchObject({ refused: 0 });
    await pausedAtTheMonth(team.ownerRef);
    expect(await gate([team.userId], [])).toEqual({ checked: 0, refused: 0 });
    // 100 open ones beside the 101 paused: the cap holds exactly those, and the 101st open one is refused.
    const open = await runWithJob(team.ownerRef);
    const work = new WorkItemRepository(database.pool);
    const another = (no: number) => work.enqueue({ runId: open.runId, batteryRowId: "Q1", nodeSet: [], commandKey: `S00:${open.runId}:Q1:${no}` });
    for (let no = 2; no <= 100; no += 1) await another(no);
    expect(await gate([team.userId], [])).toEqual({ checked: 100, refused: 0 });
    await another(101);
    await expect(gate([team.userId], [])).rejects.toMatchObject({ code: "RUNNER_STARTUP_BACKLOG_SATURATED" });
  }, 120_000);

  it("an outsider's paused debate is kept with its work; while a runner still holds it, and once it goes on, it is work of the start", async () => {
    const team = await activeUser(), outsider = await activeUser();
    const kept = await pausedAtTheMonth(outsider.ownerRef);
    const held = await pausedAtTheMonth(outsider.ownerRef, "10 minutes");
    // Its last calls are still out: that runner is found first, as for any live claim, and nothing is written.
    await expect(gate([team.userId], [])).rejects.toMatchObject({ code: "RUNNER_PREVIEW_OUTSIDER_CLAIM_LIVE" });
    await database.pool.query("UPDATE core.work_item SET claim_deadline=clock_timestamp()-interval '1 second' WHERE work_item_id=$1", [held.workItemId]);
    const lines: unknown[] = [];
    expect(await gate([team.userId], lines)).toEqual({ checked: 0, refused: 0 });
    expect(await jobRow(kept.workItemId)).toEqual({ state: "READY", terminal_reason: null, claimed_by: null });
    expect(await jobRow(held.workItemId)).toEqual({ state: "CLAIMED", terminal_reason: null, claimed_by: "old-runner" });
    expect(lines).toEqual([]);
    // Continued: any runner could take it now, so the rule on who may ask is asked of it again.
    await database.pool.query("INSERT INTO identity.run_pause_event (run_id,event_no,owner_ref,kind) VALUES ($1,2,$2,'RESUMED')", [kept.runId, outsider.ownerRef]);
    expect(await gate([team.userId], [])).toEqual({ checked: 1, refused: 1 });
    expect(await jobRow(kept.workItemId)).toMatchObject({ state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY" });
    expect(await jobRow(held.workItemId)).toMatchObject({ state: "CLAIMED", terminal_reason: null });
  });

  it("failClaimable never fails another release's job", async () => {
    const outsider = await activeUser();
    const other = await runWithJob(outsider.ownerRef, ["r2", "bbbbbbbbbbbb"].join("-"));
    const store = postgresRunnerPreviewTeamGateStore(runner, ["r1", "aaaaaaaaaaaa"].join("-"));
    expect(await store.work.failClaimable({ runId: other.runId, workItemId: other.workItemId, reason: "X" })).toBe(false);
    expect(await jobRow(other.workItemId)).toMatchObject({ state: "READY", terminal_reason: null });
    // Not vacuous: that release's own store fails the same job.
    const own = postgresRunnerPreviewTeamGateStore(runner, ["r2", "bbbbbbbbbbbb"].join("-"));
    expect(await own.work.failClaimable({ runId: other.runId, workItemId: other.workItemId, reason: "X" })).toBe(true);
    expect(await jobRow(other.workItemId)).toMatchObject({ state: "FAILED" });
  });

  it("the bare runtime login, with no account context, sees no job: it neither refuses the start nor fails a job (row-level security, 0126)", async () => {
    const team = await activeUser(), outsider = await activeUser();
    const ready = await runWithJob(outsider.ownerRef), live = await runWithJob(outsider.ownerRef);
    await database.pool.query(
      "UPDATE core.work_item SET state='CLAIMED', claimed_by='old-runner', claim_deadline=clock_timestamp()+interval '10 minutes' WHERE work_item_id=$1",
      [live.workItemId]
    );
    const bare = postgresRunnerPreviewTeamGateStore(bareRunner, ["r1", "aaaaaaaaaaaa"].join("-"));
    expect(await bare.work.listOpenRunWork(100)).toEqual([]);
    expect(await refusePreviewOutsiderWork({ previewConfigured: true, teamUserIds: [team.userId], ...bare, log: () => undefined }))
      .toEqual({ checked: 0, refused: 0 });
    expect(await bare.work.failClaimable({ ...ready, reason: "RUN_SETUP_FAILED:PREVIEW_TEAM_ONLY" })).toBe(false);
    expect(await jobRow(ready.workItemId)).toMatchObject({ state: "READY", terminal_reason: null });
    expect(await jobRow(live.workItemId)).toMatchObject({ state: "CLAIMED", claimed_by: "old-runner" });
    // Not vacuous: the runner's own login refuses the same start.
    await expect(gate([team.userId], [])).rejects.toMatchObject({ code: "RUNNER_PREVIEW_OUTSIDER_CLAIM_LIVE" });
  });
});
