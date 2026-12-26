// A stop someone asks the runner for (apps/runner/src/asked-stop.ts), around the REAL recording gateway on real PostgreSQL: a call between two
// tries records the answer it has, sends no second try, writes no failure, and leaves the gateway with every connection given back.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withRunContentLease } from "@debateai/db";
import { buildFramedPrompt, type ProviderCallRequest } from "@debateai/providers";
import { createRunnerAskedStop, RUNNER_ASKED_STOP_TIMING } from "../../apps/runner/src/asked-stop.js";
import { createPostgresProviderGateway } from "../../apps/runner/src/index.js";
import { countModelCalls, createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";

let fixture: ContentRunFixture;
beforeAll(async () => { fixture = await startContentRunFixture("runner-asked-stop"); }, 600_000);
afterAll(async () => { await fixture?.stop(); });

describe("a stop between two tries of one call", () => {
  it("keeps the first reply's record, sends nothing more, and holds no connection", async () => {
    const pool = fixture.database.pool;
    const runId = await fixture.createEncryptedRun("Should benches be free?");
    const calls = createModelCallCounter();
    let ended: () => void = () => undefined;
    const end = new Promise<void>((resolve) => { ended = resolve; });
    const lines: string[] = [];
    const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls, executions: createTaskExecutionCounter(),
      timing: { ...RUNNER_ASKED_STOP_TIMING, checkMs: 20, quietMs: 100 }, log: (line) => { lines.push(String(line.event)); }, end: () => { ended(); } });
    let sent = 0;
    const gateway = countModelCalls(createPostgresProviderGateway(pool, {
      endpoint: "http://127.0.0.1:9/v1", model: "vendor/model-1", maker: "vendor",
      fetchImplementation: async () => {
        sent += 1;
        stop.ask();
        await new Promise((done) => { setTimeout(done, 300); });
        return new Response(JSON.stringify({ id: "c", model: "vendor/model-1", usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
          choices: [{ message: { role: "assistant", content: "bad" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
      }
    }), calls, stop);
    const request: ProviderCallRequest = { runId, subjectItemId: "work-item:stop", callSiteKey: "JUDGE:seat:main", role: "JUDGE", lane: "served",
      bound: { maxAttempts: 3, tokenCeiling: 400, deadlineMs: 5_000 }, contractHash: "contract:stop", providerRef: "vendor:ref",
      packet: buildFramedPrompt({ contract: { contractId: "test.stop.v1", instruction: "Judge it.", answerForm: "Return JSON." }, material: [{ name: "question_line", content: "Q?" }] }).packet,
      classifyContent: () => ({ parseStatus: "PARSE_FAILED", parseError: "not good" }) };
    let settled = false;
    // Outside any lease of a debate, as late work is: the call takes a lease of its own, and must give it back.
    void gateway.call(request).then(() => { settled = true; }, () => { settled = true; });
    await end;
    expect(lines).toEqual(["RUNNER_STOPPING", "RUNNER_STOP_CALLS_RECORDED"]);
    expect([sent, settled, calls.count()]).toEqual([1, false, 0]);
    expect(pool.totalCount).toBe(pool.idleCount);
    const written = await pool.query<{ records: number; prompts: number; replies: number }>(`SELECT
      (SELECT count(*)::int FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL') AS records,
      (SELECT count(*)::int FROM ledger.call_prompt WHERE run_id=$1) AS prompts,
      (SELECT count(*)::int FROM ledger.raw_artifact WHERE run_id=$1) AS replies`, [runId]);
    expect(written.rows).toEqual([{ records: 1, prompts: 1, replies: 1 }]);
    // Nothing of the debate is held: an erasure's exclusive hold would not wait on it.
    await withRunContentLease(pool, [runId], async () => undefined);
  }, 60_000);
});
