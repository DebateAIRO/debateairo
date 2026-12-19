// Length guidance, plan LG-C Task 17 (spec 2026-10-15 §6 "Integration"): a whole debate admitted with the length row tells
// every debate AI its target (its `.length.v1` contract and the `length` field; the answer writer its current length
// variant `serve.synthesizer.length.v3`) and records the guided words on every such attempt. Every debate is graded the new
// way, which always carries the length row. Scripted gates, embedded Postgres.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "@debateai/db";
import { MAP_ENGINE_CONTRACT_IDS } from "@debateai/map";
import { lengthGuidancePolicyStartValues, resolveLengthGuidance } from "@debateai/register";
import { SYNTHESIZER_LENGTH_CONTRACT_ID } from "@debateai/serve";
import { readFramedMaterial, wirePacket } from "../support/framed-packet.js";
import { OWNER_CALL_CONCURRENCY, PANEL_REFS, previewDebateHarness } from "../support/preview-debate-harness.js";
import { stubChatBody, type GateRecord } from "../support/preview-gate-stubs.js";
import { scriptedAnswers } from "../support/scripted-answers.js";
import { runShapeDebate } from "../support/debate-shape-harness.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { readEngineRunnerSettings } from "../../apps/runner/src/engine-boot.js";

let database: TestDatabase;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
const GUIDANCE = resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "free", answerLength: "standard" });

beforeAll(async () => { database = await startTestDatabase(); await migrate(database.pool); }, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => { await database?.stop(); });

const contractOf = (request: GateRecord): string => readFramedMaterial(wirePacket(stubChatBody(request.provider, request.body))).contractId;
const fieldsOf = (request: GateRecord) => readFramedMaterial(wirePacket(stubChatBody(request.provider, request.body))).fields;
const DEBATE_KINDS = new Set(["JUDGE", "PANEL", "REVIEW", "COMPOSE", "EVALUATOR"]);
// pre-flight PF-C6.1: every told debate step's variant ends `.length.v1`; the answer writer's current length variant is
// `serve.synthesizer.length.v3` (owner 17 Oct #5, 2026-10-29; `.length.v2` is v4's and `.length.v1` v3's shipped history).
const LENGTHED = /\.length\.v1$/u;
const WRITER_LENGTHED = SYNTHESIZER_LENGTH_CONTRACT_ID;

async function guidedByKey(runId: string): Promise<readonly { key: string; guided: number | null }[]> {
  return (await database.pool.query<{ key: string; guided: number | null }>(
    `SELECT entry.call_site_key AS key, artifact.guided_words AS guided FROM ledger.ledger_entry AS entry
       JOIN ledger.raw_artifact AS artifact ON entry.raw_artifact_ref = artifact.raw_artifact_id
      WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, [runId])).rows;
}

describe("a debate with the length row (spec 2026-10-15 §6)", () => {
  it("today's shape: every debate AI is told its target and its guided words are recorded", async () => {
    const debate = await harness.admittedRun("length-today", { panelRefs: PANEL_REFS, depth: 1, length: GUIDANCE });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY });
    await harness.completedRun(composed, debate, gates);
    const debateRequests = gates.requests.filter((request) => DEBATE_KINDS.has(request.kind) && request.answer === "OK");
    expect(debateRequests.length).toBeGreaterThan(0);
    for (const request of debateRequests) {
      if (request.kind === "COMPOSE") expect(contractOf(request), request.kind).toBe(WRITER_LENGTHED);
      else expect(contractOf(request), request.kind).toMatch(LENGTHED);
      expect(fieldsOf(request).some((field) => field.name === "length" || field.name === "answer_length"), request.kind).toBe(true);
    }
    const rows = await guidedByKey(debate.runId);
    const told = rows.filter((row) => !row.key.startsWith("STORY:") && !row.key.startsWith("REPAIR:STRUCTURE:"));
    expect(told.length).toBeGreaterThan(0);
    for (const row of told) expect(row.guided, row.key).not.toBeNull();
    // pre-flight PF-C6.2: OVERVIEW C-1, the writer's Standard words are 350 (`standardWords.answer_writer`).
    expect(rows.find((row) => row.key.startsWith("COMPOSER:SYNTHESIZER:"))?.guided).toBe(350);
    expect(rows.find((row) => row.key.startsWith("POST_COMPOSE_R9:EVALUATOR:"))?.guided).toBe(150);
    // On the new grading the story is told its target too, so every story call records its guided words.
    const storyRows = rows.filter((entry) => entry.key.startsWith("STORY:"));
    expect(storyRows.length).toBeGreaterThan(0);
    for (const row of storyRows) expect(row.guided, row.key).not.toBeNull();
    // The comparing judges are told their target in the `length` field as well.
    const judges = gates.requests.filter((request) => request.kind === "VERDICT_JUDGE" && request.answer === "OK");
    expect(judges.length).toBeGreaterThan(0);
    for (const request of judges) expect(fieldsOf(request).some((field) => field.name === "length"), request.kind).toBe(true);
  }, 900_000);

  // The older grading is retired, so a runner is never without its engine settings: its one boot read refuses a settings
  // version without the engine row (ENGINE_ROW_REQUIRED) before it reads the length row or the seal, and no runner is
  // composed on it. A debate admitted with the new grading's receipt is left as it was: nothing claims it, no AI is asked.
  it("a runner's settings without the engine row are refused at its boot (ENGINE_ROW_REQUIRED): nothing is claimed, no AI is asked", async () => {
    const debate = await harness.admittedRun("engine-row-absent", { panelRefs: PANEL_REFS, depth: 1, length: GUIDANCE });
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    // The migrated database seals no engine row in any version: version 1 is a version without it.
    const rows = await database.pool.query("SELECT 1 FROM register.register_row WHERE register_version=1 AND row_key='engineVersionPolicy'");
    expect(rows.rowCount).toBe(0);
    await expect(readEngineRunnerSettings(database.pool, 1)).rejects.toMatchObject({ code: "ENGINE_ROW_REQUIRED" });
    const workItem = (await database.pool.query<{ state: string; terminal_reason: string | null }>(
      "SELECT state, terminal_reason FROM core.work_item WHERE work_item_id=$1", [debate.workItemId])).rows[0];
    expect(workItem).toEqual({ state: "READY", terminal_reason: null });
    expect(gates.requests).toEqual([]);
    expect(await guidedByKey(debate.runId)).toEqual([]);
  }, 900_000);

  // The new shape on the new grading: the map is sent the new grading's own map contracts, its text is never trimmed with the
  // length row (the runaway limits, no trims), and the debate ends with an answer.
  it("the new shape: the map never trims, and the debate ends with an answer", async () => {
    const run = await runShapeDebate(harness, { label: "length-shape", length: GUIDANCE });
    const mapRequests = run.gates.requests.filter((request) => request.kind === "MAP" && request.answer === "OK");
    expect(mapRequests.length).toBeGreaterThan(0);
    const engineMapContracts = new Set(Object.values(MAP_ENGINE_CONTRACT_IDS));
    for (const request of mapRequests) expect(engineMapContracts.has(contractOf(request)), contractOf(request)).toBe(true);
    expect(run.result.kind).toBe("COMPLETED");
    const marks = await database.pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ledger.raw_artifact AS artifact JOIN ledger.ledger_entry AS entry
          ON entry.raw_artifact_ref = artifact.raw_artifact_id
        WHERE entry.run_id=$1 AND 'MAP_TEXT_TRIMMED' = ANY(coalesce(artifact.reply_repairs, '{}'))`, [run.debate.runId]);
    expect(marks.rows[0]!.n).toBe(0);
  }, 900_000);
});
