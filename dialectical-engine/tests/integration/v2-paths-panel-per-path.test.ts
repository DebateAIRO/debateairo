// Grouped panel scoring (panelScoringPolicy PER_PATH) on a path debate and a dig, end to end: the REAL runner composed as main.ts
// composes it on the preview, scripted gates, a migrated embedded PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts).
// Each path's root with its first round is scored by ONE call per grading model (PANEL:path:<path>:r1:<model>); every node still gets
// its reduced judgement; an argument a grouped reply leaves out is asked alone (its own PANEL:<node>:<model> call); a run whose lane
// takes one call at a time does not wait for ever; a spend stop met by a grouped call ends the arguing and the run still answers; and
// PER_ARGUMENT asks no grouped call at all. Integration suites are skipped by the CI gate: run this file by hand, alone. Made-up data.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { migrate, type Pool } from "@debateai/db";
import { previewDebateHarness } from "../support/preview-debate-harness.js";
import { mapPromptContractHash } from "@debateai/map";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { OWNER_CALL_CONCURRENCY } from "../support/preview-debate-harness.js";
import { admittedPathsRun, runPathsDebate } from "../support/paths-run-harness.js";
import { scriptedShapeAnswers } from "../support/debate-shape-harness.js";
import { groupedNodesOf } from "../support/scripted-answers.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import type { GateRequest } from "../support/preview-gate-stubs.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); vi.restoreAllMocks(); });
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

const own = (): StoryEncryptedOwner => owner!;
const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);
const isGrouped = (key: string): boolean => key.startsWith("PANEL:path:");
const isSingle = (key: string): boolean => key.startsWith("PANEL:") && !isGrouped(key);
/** Every saved node of the run and whether it has its reduced judgement (its panel's selection). */
const judgedNodes = async (runId: string) => q(database.pool,
  `SELECT n.node_id::text AS id, EXISTS (SELECT 1 FROM ledger.reduced_judgement r WHERE r.run_id=n.run_id AND r.node_id=n.node_id
     AND r.selected_judgement_ref IS NOT NULL) AS judged
     FROM core.node n WHERE n.run_id=$1`, runId);
/** A grouped panel reply that leaves out the last node it was shown (that node is then asked alone). */
const dropLast = (request: GateRequest, chat: string) => {
  if (request.kind !== "PANEL") return null;
  const nodes = groupedNodesOf(chat);
  if (nodes === null || nodes.length < 2) return null;
  const assessment = { steelman: { summary: "Fair to it.", fidelity: 0.6 }, critic: { summary: "One counter.", counterargumentStrength: 0.4,
    basis: "PLAUSIBLE_COUNTER" }, evidence: { quality: 0.5, relevance: 0.5 }, context: { fit: 0.5, ambiguityFlags: [] }, fallacy: { severity: 0.2, fatalFlags: [] } };
  return { content: JSON.stringify({ assessments: nodes.slice(0, -1).map((node) => ({ node: node.id, ...assessment })) }) };
};

describe("grouped panel scoring on a path debate (PER_PATH)", () => {
  it("each path's root and first round are scored by one call per grading model; every node is judged; fewer panel calls than per argument", async () => {
    const grouped = await runPathsDebate(harness, database.pool, { label: "per-path-three", owner: own(), paths: 3, panelScoring: "PER_PATH" });
    const perArgument = await runPathsDebate(harness, database.pool, { label: "per-argument-three", owner: own(), paths: 3 });
    const groupedKeys = grouped.calls.map((call) => call.call_site_key);
    const perArgumentKeys = perArgument.calls.map((call) => call.call_site_key);
    // Grouped calls, keyed by path, round and model; the panel of one call per argument and model asks none.
    expect(groupedKeys.filter(isGrouped).length).toBeGreaterThan(0);
    for (const key of groupedKeys.filter(isGrouped)) expect(key).toMatch(/^PANEL:path:b[1-3]:r1:/u);
    expect(perArgumentKeys.filter(isGrouped)).toEqual([]);
    const panelCalls = (keys: readonly string[]) => keys.filter((key) => key.startsWith("PANEL:")).length;
    expect(panelCalls(groupedKeys)).toBeLessThan(panelCalls(perArgumentKeys));
    // Every reply whole: no argument was asked alone, and at most one grouped call per path and model (3 paths, 4 models here).
    expect(groupedKeys.filter(isSingle)).toEqual([]);
    expect(new Set(groupedKeys.filter(isGrouped)).size).toBe(groupedKeys.filter(isGrouped).length);
    expect(groupedKeys.filter(isGrouped).length).toBeLessThanOrEqual(3 * 4);
    // Every node has its panel's selection, both ways, and as many nodes either way.
    const nodes = await judgedNodes(grouped.debate.runId);
    expect(nodes.length).toBeGreaterThan(3);
    expect(nodes.every((node) => node.judged === true)).toBe(true);
    expect((await judgedNodes(perArgument.debate.runId)).length).toBe(nodes.length);
    // The grouped calls carry engine 2's seal, which holds the grouped prompts.
    const seals = await q(database.pool, `SELECT DISTINCT contract_hash FROM ledger.ledger_entry WHERE run_id=$1 AND call_site_key LIKE 'PANEL:path:%'`,
      grouped.debate.runId);
    expect(seals).toHaveLength(1);
  }, 600_000);

  it("an argument a grouped reply leaves out is asked alone, with its own record; the rest are not", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "per-path-fallback", owner: own(), paths: 2, panelScoring: "PER_PATH",
      before: dropLast });
    const keys = run.calls.map((call) => call.call_site_key);
    const groupedCount = keys.filter(isGrouped).length;
    expect(groupedCount).toBeGreaterThan(0);
    // One single call per grouped reply's missing node (at least), never a single call for every node and model.
    const singles = keys.filter(isSingle).length;
    expect(singles).toBeGreaterThanOrEqual(groupedCount);
    const perArgument = await runPathsDebate(harness, database.pool, { label: "per-argument-fallback", owner: own(), paths: 2 });
    expect(singles).toBeLessThan(perArgument.calls.filter((call) => call.call_site_key.startsWith("PANEL:")).length);
    expect((await judgedNodes(run.debate.runId)).every((node) => node.judged === true)).toBe(true);
  }, 600_000);

  it("a lane that takes one call at a time does not wait for ever: the rounds are still grouped and the run answers", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "per-path-serial", owner: own(), paths: 2, panelScoring: "PER_PATH",
      callConcurrency: null });
    expect(run.result.kind).toBe("COMPLETED");
    expect(run.calls.filter((call) => isGrouped(call.call_site_key)).length).toBeGreaterThan(0);
  }, 600_000);

  it("a dig (its picks as paths) is grouped the same way", async () => {
    const run = await runPathsDebate(harness, database.pool, { label: "per-path-dig", owner: own(), paths: 2, source: "DIG_PICKS",
      panelScoring: "PER_PATH" });
    expect(run.result.kind).toBe("COMPLETED");
    expect(run.calls.filter((call) => isGrouped(call.call_site_key)).length).toBeGreaterThan(0);
    expect((await judgedNodes(run.debate.runId)).every((node) => node.judged === true)).toBe(true);
  }, 600_000);

  it("a spend stop met by a grouped call ends the arguing; the run still answers with what it has", async () => {
    let refused = 0;
    const run = await runPathsDebate(harness, database.pool, { label: "per-path-stop", owner: own(), paths: 2, panelScoring: "PER_PATH",
      before: (request, chat) => {
        if (request.kind !== "PANEL" || groupedNodesOf(chat) === null || refused > 0) return null;
        refused += 1;
        return { gateRefuses: "PREVIEW_TEST_AUTHORITY_STOPPED" };
      } });
    expect(refused).toBe(1);
    expect(run.result.kind).toBe("COMPLETED");
  }, 600_000);

  it("a run lost after some grouped calls were answered resumes: those grouped calls are replayed, never bought again", async () => {
    const { debate } = await admittedPathsRun(harness, database.pool, { label: "per-path-resume", owner: own(), paths: 2 });
    const scripted = scriptedShapeAnswers(debate.question);
    const abort = new AbortController();
    let groupedSeen = 0;
    const gates = await harness.startGates({}, undefined, (request, chat) => {
      // The first copy is lost right after its first grouped call is answered (the keep-alive refuses its next call).
      if (!abort.signal.aborted && request.kind === "PANEL" && groupedNodesOf(chat) !== null && ++groupedSeen === 1) abort.abort();
      return scripted(request, chat);
    });
    const options = { callConcurrency: OWNER_CALL_CONCURRENCY, debateShape: { mapContractHash: mapPromptContractHash() },
      engine: { engineContractHash: engineContractHash() }, panelScoring: "PER_PATH" as const };
    const first = await harness.previewRunner(gates, "resend", options);
    await expect(first.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal }))
      .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    // The lost copy's calls already sent still land; wait until they have, as a crashed copy writes nothing more.
    for (const settleBy = Date.now() + 30_000; gates.arrivals.some((arrival) => arrival.answeredAt === null);) {
      if (Date.now() > settleBy) throw new Error("test: the lost copy's calls did not settle within 30 s");
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    const lostAt = Number((await q(database.pool, `SELECT coalesce(max(sequence), 0)::text AS s FROM ledger.ledger_entry WHERE run_id=$1`,
      debate.runId))[0]!.s);
    const answeredBefore = (await q(database.pool, `SELECT call_site_key AS key FROM ledger.ledger_entry WHERE run_id=$1
      AND action_kind='MODEL_CALL' AND outcome='OK' AND call_site_key LIKE 'PANEL:path:%'`, debate.runId)).map((row) => String(row.key));
    expect(answeredBefore.length).toBeGreaterThan(0);
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const second = await harness.previewRunner(gates, "resend", options);
    expect((await harness.completedRun(second, debate, gates)).kind).toBe("COMPLETED");
    const askedAgain = (await q(database.pool, `SELECT call_site_key AS key FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL'
      AND outcome='OK' AND sequence > $2 AND call_site_key LIKE 'PANEL:path:%'`.replace("$2", String(lostAt)), debate.runId))
      .map((row) => String(row.key));
    expect(askedAgain.filter((key) => answeredBefore.includes(key))).toEqual([]);
    expect((await judgedNodes(debate.runId)).filter((node) => node.judged !== true)).toEqual([]);
  }, 600_000);
});
