// tests/integration/run-ready-minutes-0270.test.ts
// Migration 0270 on real PostgreSQL: how long the finished debates of one kind took until their answer was ready, the read the room's
// estimator makes (UX review finding 22, design C). Runs are the legacy asker's settled runs 0243's suite makes; each AI call's ledger row
// is set on its row as the product's ledger writer would write it, its checks set aside for those rows, as 0243's suite sets them. The read
// is called on the API's system login through the product's own source. Data is made up.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, RunRepository, type Pool } from "@debateai/db";
import { WorkItemRepository } from "@debateai/battery";
import { PostgresExpectedReadySampleSource, readyMinutesOf, type ExpectedKindFamily } from "@debateai/budget";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { provisionRlsLogins, type RlsLogins } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const READY = "ledger.read_expected_ready_samples(text,text,integer,text,text,text,boolean,boolean,timestamptz,integer,integer,text[],text[])";
const ROLES = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
  "debateai_data_export_worker", "debateai_staff_security_owner", "debateai_rls_all_accounts"] as const;
const HOUR = 3_600_000;
/** The family every case below asks about, each case its own scrutiny or depth, so the cases never read each other's runs. */
const FAMILY: ExpectedKindFamily = Object.freeze({ planTier: "premium", panel: "plus", depth: 1, depthMode: "adaptive", scrutiny: "deep",
  answerLength: "detailed", web: false, origin: "START" });

let database: TestDatabase;
let logins: RlsLogins;
/** The API's system login (the room's decision pool). */
let system: Pool;

/** Rows the product writes elsewhere, written as the superuser with their checks set aside for them alone. */
async function seeded(statements: ReadonlyArray<readonly [string, readonly unknown[]]>): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    for (const [sql, values] of statements) await seed.query(sql, [...values]);
    await seed.query("COMMIT");
  } finally {
    seed.release();
  }
}

/** A legacy asker's settled run of the family at `paths` paths, under its own asker (so the per-owner limit never trims a case). */
async function settledRun(input: Readonly<{ paths: number; scrutiny: string; depth?: number; asker?: string }>): Promise<string> {
  const runId = await new RunRepository(database.pool).startRun({
    questionLine: "How long does a debate take?", principal: { kind: "legacy", legacyAskerId: input.asker ?? `ready:${randomUUID()}` },
    sessionId: randomUUID(), callerScope: "ASKER", asOf: new Date(), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
    tierProvenanceRef: "asker:test", compositionBudgetTier: "low", planTier: "premium",
    depthParams: { depth: input.depth ?? 1, depthMode: "adaptive", scrutiny: input.scrutiny, answerLength: "detailed" },
    discoveredPanel: fixtureDiscoveredPanel(2), strangerSampleRate: 0,
    envelopeBasis: { ...fixtureStructuralCeiling(4), shape: { plan: "plus", paths: input.paths, paths_source: "MENU" } },
    registerVersion: 1, batteryVersion: "test", askContract: {}, batteryRows: []
  });
  const work = new WorkItemRepository(database.pool);
  const workItemId = await work.enqueue({ runId, batteryRowId: "Q1", commandKey: `S00:${runId}:Q1`, nodeSet: [] });
  await work.settle({ workItemId, attemptId: randomUUID(), artifactRef: randomUUID() });
  return runId;
}

/** One AI call of `runId` from `startSeconds` to `endSeconds` after `base`, with its charge (what makes the run a recent one). */
async function call(runId: string, callSite: string, base: Date, startSeconds: number, endSeconds: number): Promise<void> {
  const attemptId = randomUUID();
  const started = new Date(base.getTime() + startSeconds * 1000);
  const finished = new Date(base.getTime() + endSeconds * 1000);
  await seeded([[`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome,
      actor_ref, input_hash, contract_hash, started_at, finished_at)
    VALUES ((SELECT COALESCE(max(sequence), 0) + 1000 FROM ledger.ledger_entry), $1, $2, 'MODEL_CALL', $3, 'subject', 'UNASSIGNED', 'OK', 'actor', 'h', 'c',
      $4, $5)`, [runId, attemptId, callSite, started, finished]]]);
  await database.pool.query(`INSERT INTO ledger.model_spend
      (spend_id, spend_source, run_id, provider_ref, charged_on, charge_micros, input_tokens, output_tokens, recorded_at, attempt_id)
    VALUES ($1,$2,$3,'provider:ready',$4::date,100,1,1,$5,$6)`,
    [randomUUID(), callSite.startsWith("STORY:") ? "STORY" : "RUN", runId, finished.toISOString().slice(0, 10), finished, attemptId]);
}

const samples = (scrutiny: ExpectedKindFamily["scrutiny"], sizes: Readonly<{ perPaths: number; perOwner: number }> = { perPaths: 20, perOwner: 3 }, depth = 1) =>
  new PostgresExpectedReadySampleSource(system).readExpectedReadySamples({ family: { ...FAMILY, scrutiny, depth },
    since: new Date(Date.now() - 24 * HOUR), ...sizes });

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  system = createPool(logins.url("API_SYSTEM_DATABASE_URL"));
}, 600_000);

afterAll(async () => {
  await system?.end();
  await logins?.end();
  await database?.stop();
});

describe("0270 how long a debate takes until its answer is ready", () => {
  it("a run's time runs from its first AI call to the end of its last one before its story, every width in one read", async () => {
    const base = new Date(Date.now() - 2 * HOUR);
    const three = await settledRun({ paths: 3, scrutiny: "deep" });
    await call(three, "JUDGE:defender:a:r0", base, 0, 40);
    await call(three, "JUDGE:defender:b:r0", base, 30, 250);
    // The story is written after the answer is shown: its calls never lengthen the wait.
    await call(three, "STORY:main", base, 260, 900);
    const one = await settledRun({ paths: 1, scrutiny: "deep" });
    await call(one, "JUDGE:defender:a:r0", base, 10, 70);
    // Another scrutiny is another kind.
    const other = await settledRun({ paths: 1, scrutiny: "standard" });
    await call(other, "JUDGE:defender:a:r0", base, 0, 999);
    expect(Object.fromEntries(await samples("deep"))).toEqual({ 1: [60], 3: [250] });
  }, 120_000);

  it("a run with no call on record, or one past six hours, says nothing of a usual wait", async () => {
    const base = new Date(Date.now() - 8 * HOUR);
    const silent = await settledRun({ paths: 2, scrutiny: "exhaustive" });
    await database.pool.query(`INSERT INTO ledger.model_spend
        (spend_id, spend_source, run_id, provider_ref, charged_on, charge_micros, input_tokens, output_tokens, recorded_at, attempt_id)
      VALUES ($1,'RUN',$2,'provider:ready',$3::date,100,1,1,$4,NULL)`, [randomUUID(), silent, new Date().toISOString().slice(0, 10), new Date()]);
    const paused = await settledRun({ paths: 2, scrutiny: "exhaustive" });
    await call(paused, "JUDGE:defender:a:r0", base, 0, 60);
    await call(paused, "JUDGE:defender:b:r0", base, 7 * 3600, 7 * 3600 + 30);
    const usual = await settledRun({ paths: 2, scrutiny: "exhaustive" });
    await call(usual, "JUDGE:defender:a:r0", base, 0, 301);
    expect(Object.fromEntries(await samples("exhaustive"))).toEqual({ 2: [301] });
  }, 120_000);

  it("five runs of a width make a figure in whole minutes, fewer none; the limits of one owner and one width hold", async () => {
    const base = new Date(Date.now() - 3 * HOUR);
    const asker = `ready:${randomUUID()}`;
    for (const [index, seconds] of [100, 200, 300, 400, 500, 600, 700].entries()) {
      const runId = await settledRun({ paths: 4, scrutiny: "deep", depth: 2, ...(index < 4 ? { asker } : {}) });
      await call(runId, "JUDGE:defender:a:r0", new Date(base.getTime() + index * 60_000), 0, seconds);
    }
    // The four of one asker count as three (the newest three); the other three count each.
    const read = (await samples("deep", { perPaths: 20, perOwner: 3 }, 2)).get(4) ?? [];
    expect(read).toHaveLength(6);
    expect(read).not.toContain(100);
    expect(readyMinutesOf(read)).toEqual({ lowMinutes: 3, highMinutes: 12, measuredRuns: 6 });
    expect(readyMinutesOf(read.slice(0, 4))).toBeNull();
    expect(((await samples("deep", { perPaths: 2, perOwner: 1 }, 2)).get(4) ?? []).length).toBe(2);
  }, 120_000);

  it("the read checks its sizes itself; the source refuses them before it asks", async () => {
    const direct = (perPaths: number, perOwner: number) => system.query(
      "SELECT paths, ready_seconds FROM ledger.read_expected_ready_samples('premium','plus',1,'adaptive','deep','detailed',false,false,$1,$2,$3,'{}'::text[],'{}'::text[])",
      [new Date(Date.now() - 24 * HOUR), perPaths, perOwner]);
    for (const [perPaths, perOwner] of [[0, 3], [21, 3], [20, 0], [20, 6]] as const) {
      await expect(direct(perPaths, perOwner), `${String(perPaths)} ${String(perOwner)}`)
        .rejects.toMatchObject({ code: "22023", message: "EXPECTED_READY_SAMPLES_INPUT_INVALID" });
    }
    await expect(samples("deep", { perPaths: 21, perOwner: 3 })).rejects.toThrow("EXPECTED_ESTIMATE_SAMPLE_SIZE_INVALID");
  }, 120_000);

  it("only the cross-account marker may call the read", async () => {
    for (const role of ROLES) {
      const may = (await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok", [role, READY])).rows[0]!.ok;
      expect(may, role).toBe(role === "debateai_rls_all_accounts");
    }
    expect((await database.pool.query<{ ok: boolean }>("SELECT has_function_privilege('public',$1,'EXECUTE') AS ok", [READY])).rows[0]!.ok).toBe(false);
  }, 120_000);

  it("applies a second time over itself", async () => {
    await database.pool.query(await readFile(new URL("../../migrations/0270_run_ready_minutes.sql", import.meta.url), "utf8"));
    expect(Object.fromEntries(await samples("deep"))).toEqual({ 1: [60], 3: [250] });
  }, 120_000);
});
