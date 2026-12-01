import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WorkItemRepository } from "@debateai/battery";
import { PostgresTypicalRunSampleSource, type TypicalRunClass } from "@debateai/budget";
import { RunRepository, migrate } from "@debateai/db";
import { fixtureDiscoveredPanel, fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * The typical figure's SAMPLE in real SQL (packages/budget/src/typical-estimate.ts, PostgresTypicalRunSampleSource): the
 * newest settled runs of one class (plan tier, depth, web search on or off, a debate's start or a dig), any number of paths,
 * at most three per owner, each with what its own work was really charged and the paths it argued. It follows the room's
 * sample (tests/integration/b2-recent-runs-estimator.test.ts) for what "settled" and "a wall stopped it" mean. Each case uses
 * a class no other case seeds. Every figure is made up.
 */
let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
}, 600_000);

afterAll(async () => {
  await database?.stop();
});

const HOUR = 3_600_000;

type RunShape = Readonly<{
  planTier: "free" | "premium";
  depth: number;
  /** The receipt's paths; null: a receipt that names none. */
  paths: number | null;
  dig?: boolean;
  web?: boolean;
}>;

async function run(shape: RunShape): Promise<string> {
  const receipt = {
    ...fixtureStructuralCeiling(4),
    shape: { plan: "plus", ...(shape.paths === null ? {} : { paths: shape.paths, paths_source: shape.dig === true ? "DIG_PICKS" : "MENU" }) },
    ...(shape.web === true ? { web: { kind: "PATHS", depth: "QUICK", packs: shape.paths ?? 1, searches: 4 } } : {})
  };
  return new RunRepository(database.pool).startRun({
    questionLine: "Does the typical figure read what runs were really charged?",
    principal: { kind: "legacy", legacyAskerId: `typical:${randomUUID()}` },
    sessionId: randomUUID(),
    callerScope: "ASKER",
    asOf: new Date(),
    askerRiskTier: "casual",
    effectiveRiskTier: "casual",
    tierSource: "ASKER",
    tierProvenanceRef: "asker:test",
    compositionBudgetTier: "low",
    planTier: shape.planTier,
    depthParams: { depth: shape.depth },
    discoveredPanel: fixtureDiscoveredPanel(2),
    strangerSampleRate: 0,
    envelopeBasis: receipt,
    registerVersion: 1,
    batteryVersion: "test",
    askContract: {},
    batteryRows: []
  });
}

async function job(runId: string, finish: "DONE" | "READY"): Promise<void> {
  const work = new WorkItemRepository(database.pool);
  const workItemId = await work.enqueue({ runId, batteryRowId: "Q1", commandKey: `S00:${runId}:Q1`, nodeSet: [] });
  if (finish === "DONE") await work.settle({ workItemId, attemptId: randomUUID(), artifactRef: randomUUID() });
}

async function charge(runId: string, source: string, chargeMicros: number, recordedAt: Date): Promise<void> {
  await database.pool.query(
    `INSERT INTO ledger.model_spend
       (spend_id, spend_source, run_id, provider_ref, charged_on, charge_micros, input_tokens, output_tokens, recorded_at)
     VALUES ($1,$2,$3,'provider:cheap',$4::date,$5,1,1,$6)`,
    [randomUUID(), source, runId, recordedAt.toISOString().slice(0, 10), chargeMicros, recordedAt]
  );
}

/** A settled run with one RUN charge of `chargeMicros`, recorded `hoursAgo`. */
async function settled(shape: RunShape, chargeMicros: number, hoursAgo: number, now: Date): Promise<string> {
  const runId = await run(shape);
  await job(runId, "DONE");
  await charge(runId, "RUN", chargeMicros, new Date(now.getTime() - hoursAgo * HOUR));
  return runId;
}

const read = (runClass: TypicalRunClass, now: Date, limit = 20, maxPerOwner = 3) =>
  new PostgresTypicalRunSampleSource(database.pool).readTypicalRunSamples({
    runClass, since: new Date(now.getTime() - 60 * 24 * HOUR), limit, maxPerOwner
  });

describe("the typical figure's sample", () => {
  it("sums a run's own work (calls, story, what follows a dig), never a report or a site check, with its paths", async () => {
    const now = new Date();
    const at = new Date(now.getTime() - HOUR);
    const runId = await run({ planTier: "premium", depth: 1, paths: 4, dig: true, web: true });
    await job(runId, "DONE");
    for (const [source, micros] of [["RUN", 1_000], ["STORY", 200], ["PATH_REWRITE", 30], ["PATH_CLIMB", 4], ["ANSWER_UPDATE", 5],
      ["CONTRIBUTION_CHECK", 6], ["INVESTIGATION_REPORT", 70_000], ["SYNTHESIS_CHECK", 80_000]] as const) {
      await charge(runId, source, micros, at);
    }
    await expect(read({ planTier: "premium", depth: 1, web: true, origin: "DIG" }, now)).resolves.toEqual([{ costMicros: 1_245, paths: 4 }]);
  });

  it("samples only its own class, any number of paths, settled, inside the window, newest first", async () => {
    const now = new Date();
    const own: RunShape = { planTier: "premium", depth: 2, paths: 3 };
    const older = await settled({ ...own, paths: 7 }, 700, 30, now);
    const newer = await settled(own, 300, 20, now);
    expect(older).not.toBe(newer);
    // Noise: another plan, depth, web, origin; no paths; not settled; outside the 60 days.
    await settled({ ...own, planTier: "free" }, 1, 1, now);
    await settled({ ...own, depth: 3 }, 1, 1, now);
    await settled({ ...own, web: true }, 1, 1, now);
    await settled({ ...own, dig: true }, 1, 1, now);
    await settled({ ...own, paths: null }, 1, 1, now);
    await settled(own, 1, 61 * 24, now);
    const waiting = await run(own);
    await job(waiting, "READY");
    await charge(waiting, "RUN", 1, new Date(now.getTime() - HOUR));
    await expect(read({ planTier: "premium", depth: 2, web: false, origin: "START" }, now))
      .resolves.toEqual([{ costMicros: 300, paths: 3 }, { costMicros: 700, paths: 7 }]);
    await expect(read({ planTier: "premium", depth: 2, web: false, origin: "START" }, now, 1, 1)).resolves.toEqual([{ costMicros: 300, paths: 3 }]);
  });

  it("holds at most three runs of one owner, each owner's newest", async () => {
    const now = new Date();
    const shape: RunShape = { planTier: "free", depth: 3, paths: 3 };
    const ownerRef = randomUUID();
    await database.pool.query(
      `INSERT INTO identity."user" (
         user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,
         phone_ciphertext,password_hash,pseudonym,audit_token,owner_ref,state,
         adult_affirmed_at,created_at
       ) VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
      [randomUUID(), randomBytes(32), `typical-${randomUUID()}`, randomUUID(), ownerRef]
    );
    for (let hoursAgo = 5; hoursAgo >= 1; hoursAgo -= 1) {
      const runId = await settled(shape, hoursAgo * 100, hoursAgo, now);
      await database.pool.query("SELECT core.append_run_ownership_event($1,$2)", [runId, ownerRef]);
    }
    const other = await settled(shape, 9_000, 10, now);
    expect(other).toBeTypeOf("string");
    await expect(read({ planTier: "free", depth: 3, web: false, origin: "START" }, now))
      .resolves.toEqual([{ costMicros: 100, paths: 3 }, { costMicros: 200, paths: 3 }, { costMicros: 300, paths: 3 }, { costMicros: 9_000, paths: 3 }]);
  });

  it("leaves out a run a DAILY or ALLOWANCE wall stopped, as the room's sample does; a MONEY stop stays", async () => {
    const now = new Date();
    const shape: RunShape = { planTier: "free", depth: 4, paths: 2 };
    const kept = await settled(shape, 400, 2, now);
    const money = await settled(shape, 500, 1, now);
    const daily = await settled(shape, 1, 1, now);
    const allowance = await settled(shape, 1, 1, now);
    await markStopped(money, "RUN_COST_ENVELOPE_MONEY_REACHED");
    await markStopped(daily, "DAILY_COST_ENVELOPE_REACHED");
    await markStopped(allowance, "PERSON_ALLOWANCE_REACHED");
    expect(kept).toBeTypeOf("string");
    await expect(read({ planTier: "free", depth: 4, web: false, origin: "START" }, now))
      .resolves.toEqual([{ costMicros: 500, paths: 2 }, { costMicros: 400, paths: 2 }]);
  });
});

/** The run's answer with an ENVELOPE_EXHAUSTED condition mark of `reason`, as the runner records a wall stop. */
async function markStopped(runId: string, reason: string): Promise<void> {
  const work = await database.pool.query<{ work_item_id: string }>("SELECT work_item_id FROM core.work_item WHERE run_id=$1", [runId]);
  const bundle = await database.pool.query<{ fact_bundle_id: string }>(
    `INSERT INTO serve.fact_bundle (run_id, facts, residual_objections, content_hash, version)
     VALUES ($1,'[]'::jsonb,'[]'::jsonb,$2,1) RETURNING fact_bundle_id`,
    [runId, `hash:typical:${randomUUID()}`]
  );
  const answer = await database.pool.query<{ answer_id: string }>(
    `INSERT INTO serve.answer (
       answer_version, run_id, work_item_id, terminal, serve_state, verdict_state, answer_form,
       condition_marks, fact_bundle_id, sealed_at_seq
     ) VALUES (1,$1,$2,'SERVED','COMPOSED','SUPPORTED',$3::jsonb,$4::jsonb,$5,ledger.allocate_sequence())
     RETURNING answer_id`,
    [runId, work.rows[0]!.work_item_id, JSON.stringify({ kind: "test-layer" }), JSON.stringify(["ENVELOPE_EXHAUSTED"]),
      bundle.rows[0]!.fact_bundle_id]
  );
  await database.pool.query(
    `INSERT INTO serve.condition_mark (answer_id, answer_version, mark, scope, subject_ref, reason, at_seq)
     VALUES ($1,1,'ENVELOPE_EXHAUSTED','answer',$2,$3,ledger.allocate_sequence())`,
    [answer.rows[0]!.answer_id, runId, reason]
  );
}
