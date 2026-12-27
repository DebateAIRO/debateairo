// A stop someone asks the runner for (apps/runner/src/asked-stop.ts), around the REAL recording gateway on real PostgreSQL: a call between two
// tries records the answer it has, sends no second try, writes no failure, and leaves the gateway with every connection given back.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAiCostDebate, CostEnvelopeGuard, PostgresModelSpendStore, type AiCostDebateAnswer } from "@debateai/budget";
import { withRunContentLease, type Pool } from "@debateai/db";
import { buildFramedPrompt, type ProviderCallRequest } from "@debateai/providers";
import { createRunnerAskedStop, RUNNER_ASKED_STOP_TIMING, type RunnerAskedStopTiming } from "../../apps/runner/src/asked-stop.js";
import { createPostgresProviderGateway } from "../../apps/runner/src/index.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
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

/** The gateway, the money guard, the counter and the stop as the runner puts them together; `wire` is the last fetch before the network. */
function world(pool: Pool, wire: typeof fetch, timing: Partial<RunnerAskedStopTiming> = {}) {
  const calls = createModelCallCounter(), lines: Readonly<Record<string, string | number>>[] = [];
  let over: () => void = () => undefined;
  const ended = new Promise<void>((done) => { over = done; });
  const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls, executions: createTaskExecutionCounter(),
    timing: { ...RUNNER_ASKED_STOP_TIMING, checkMs: 10, quietMs: 60, ...timing }, log: (line) => { lines.push(line); }, end: () => { over(); } });
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(pool), policy: { perRunCeilingMicros: 1_000_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER,
    serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
  const gateway = countModelCalls(createPostgresProviderGateway(pool, { endpoint: "http://127.0.0.1:9/v1", model: "vendor/model-1", maker: "vendor", fetchImplementation: stop.heldFetch(wire),
    buildCostEnvelopeSeam: (id: string, phase: never, sharedWall: never) => guard.providerSeam({ runId: id, price: { inputMicrosPerMillionTokens: 1_000_000,
      outputMicrosPerMillionTokens: 1_000_000 }, requireReportedUsage: true, phase, sharedWall }) } as never), calls, stop);
  const ask = (runId: string) => gateway.call({ runId, subjectItemId: "work-item:stop", callSiteKey: "JUDGE:seat:main", role: "JUDGE", lane: "served",
    // Longer than any wait here: what ends an open call is the cut, never its own time limit.
    bound: { maxAttempts: 2, tokenCeiling: 400, deadlineMs: 60_000 }, contractHash: "contract:stop", providerRef: "vendor:ref",
    packet: buildFramedPrompt({ contract: { contractId: "test.stop.v1", instruction: "Judge it.", answerForm: "Return JSON." }, material: [{ name: "question_line", content: "Q?" }] }).packet,
    classifyContent: (content) => content === "good" ? { parseStatus: "PARSED", parseError: null } : { parseStatus: "PARSE_FAILED", parseError: "not good" } });
  return { stop, calls, ended, ask, last: () => lines.at(-1) };
}
const reply = (content: string) => new Response(JSON.stringify({ id: "c", model: "vendor/model-1", usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
const books = async (runId: string) => (await fixture.database.pool.query<{ records: number; charges: number; unanswered: number }>(`SELECT
  (SELECT count(*)::int FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL') AS records,
  (SELECT count(*)::int FROM ledger.model_spend WHERE run_id=$1 AND spend_source='RUN') AS charges,
  (SELECT count(*)::int FROM ledger.model_spend WHERE run_id=$1 AND spend_source='RUN_UNANSWERED') AS unanswered`, [runId])).rows[0];

describe("a stop asked for at any database step of a paid call", () => {
  /** `pool` with every statement of the call counted, whichever connection makes it; the stop is asked for as the `at`th one starts. */
  const counting = (pool: Pool, onStatement: () => void): Pool => new Proxy(pool, { get(target, name) {
    const value = Reflect.get(target, name) as unknown;
    if (name === "query") return (...input: unknown[]) => { onStatement(); return (value as (...input: unknown[]) => unknown).apply(target, input); };
    if (name === "connect") return async () => {
      const client = await target.connect();
      return new Proxy(client, { get(inner, key) {
        const own = Reflect.get(inner, key) as unknown;
        if (key === "query") return (...input: unknown[]) => { onStatement(); return (own as (...input: unknown[]) => unknown).apply(inner, input); };
        return typeof own === "function" ? (own as (...input: unknown[]) => unknown).bind(inner) : own;
      } });
    };
    return typeof value === "function" ? (value as (...input: unknown[]) => unknown).bind(target) : value;
  } });

  it("nothing reaches the network after it, and every answer that came back is charged once and recorded", async () => {
    let statements = Number.POSITIVE_INFINITY;
    const seen = new Set<number>();
    for (let at = 1; at <= statements; at += 1) {
      const runId = await fixture.createLegacyRun(`Asked to stop at step ${at}`);
      let step = 0, sent = 0, late = 0;
      let asked: () => void = () => undefined;
      const it = world(counting(fixture.database.pool, () => { step += 1; if (step === at) asked(); }), async () => {
        sent += 1;
        if (it.stop.asked()) late += 1;
        await new Promise((done) => { setTimeout(done, 5); });
        return reply(sent === 1 ? "bad" : "good");
      });
      asked = () => { it.stop.ask(); };
      let answered = false;
      const call = it.ask(runId).then(() => { answered = true; });
      await Promise.race([call, it.ended]);
      if (!it.stop.asked()) { statements = step; expect([sent, answered]).toEqual([2, true]); break; }
      await it.ended;
      expect([at, late, it.calls.count()]).toEqual([at, 0, 0]);
      expect(await books(runId), `asked at step ${at}`).toEqual({ records: sent, charges: sent, unanswered: 0 });
      expect(it.last()).toMatchObject({ event: "RUNNER_STOP_CALLS_RECORDED", calls: 0, notWritten: 0 });
      seen.add(sent);
    }
    // The walk really crossed the whole call: a stop before its first send, between its two sends, and after the second.
    expect([...seen].sort()).toEqual([0, 1, 2]);
    expect(statements).toBeGreaterThan(10);
  }, 300_000);
});

describe("an answer whose record the database refuses while the stop waits", () => {
  for (const refusals of [1, Number.POSITIVE_INFINITY]) {
    it(`refused ${refusals === 1 ? "once" : "for good"}: the last line says recorded only of an answer that is in the books`, async () => {
      const runId = await fixture.createLegacyRun(`Refused ${refusals}`);
      let refused = 0;
      const refusing = new Proxy(fixture.database.pool, { get(target, name) {
        const value = Reflect.get(target, name) as unknown;
        if (name === "connect") return async () => {
          const client = await target.connect();
          return new Proxy(client, { get(inner, key) {
            const own = Reflect.get(inner, key) as unknown;
            if (key === "query") return (...input: unknown[]) => {
              const sql = typeof input[0] === "string" ? input[0] : (input[0] as { text?: string }).text ?? "";
              if (/INSERT INTO ledger\.ledger_entry/u.test(sql) && refused < refusals) { refused += 1; return Promise.reject(Object.assign(new Error("refused"), { code: "53300" })); }
              return (own as (...input: unknown[]) => unknown).apply(inner, input);
            };
            return typeof own === "function" ? (own as (...input: unknown[]) => unknown).bind(inner) : own;
          } });
        };
        return typeof value === "function" ? (value as (...input: unknown[]) => unknown).bind(target) : value;
      } });
      const it = world(refusing, async () => { it.stop.ask(); return reply("good"); });
      void it.ask(runId).catch(() => undefined);
      await it.ended;
      const answers = (await fixture.database.pool.query("SELECT 1 FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK'", [runId])).rowCount ?? 0;
      expect(refused).toBeGreaterThan(0);
      expect(it.last()).toMatchObject({ event: answers === 1 ? "RUNNER_STOP_CALLS_RECORDED" : "RUNNER_STOP_CALLS_NOT_WRITTEN", calls: 0, recorded: answers, notWritten: 1 - answers });
      expect((await books(runId))!.charges).toBe(1);
    }, 60_000);
  }
});

describe("a call that is cut", () => {
  const never: typeof fetch = async (_address, init) => new Promise((_done, reject) => { init!.signal!.addEventListener("abort", () => { reject(init!.signal!.reason as Error); }); });
  for (const how of ["at the limit", "by a second ask"] as const) {
    it(`${how}: its possible bill is on the owner's cost page, no person pays it, and the step stays unanswered for the next copy`, async () => {
      const runId = await fixture.createLegacyRun(`Cut ${how}`);
      let sent = 0;
      const it = world(fixture.database.pool, async (...request) => { sent += 1; return never(...request); }, how === "at the limit" ? { limitMs: 300 } : { secondSignalMs: 0 });
      let heard = false;
      void it.ask(runId).then(() => { heard = true; }, () => { heard = true; });
      while (sent === 0) await new Promise((done) => { setTimeout(done, 10); });
      it.stop.ask();
      if (how === "by a second ask") { await new Promise((done) => { setTimeout(done, 50); }); it.stop.ask(); }
      await it.ended;
      expect(it.last()).toEqual({ kind: "DEBATEAI_RUNNER_STOP", event: "RUNNER_STOP_CALLS_CUT", calls: 1, recorded: 0, notWritten: 0, onCostPage: 1 });
      expect([sent, heard]).toEqual([1, false]);
      expect(await books(runId)).toEqual({ records: 0, charges: 0, unanswered: 1 });
      const page = buildAiCostDebate((await fixture.database.pool.query("SELECT ledger.read_ai_cost_debate_v2($1) AS cost", [runId])).rows[0]!.cost as AiCostDebateAnswer);
      expect(page.unanswered.charges).toBe(1);
      expect(page.unanswered.charge_micros).toBeGreaterThan(0);
      expect(page.total.charge_micros).toBe(page.unanswered.charge_micros);
    }, 60_000);
  }
});

describe("the database really goes away while the stop waits", () => {
  it("the answer cannot be written, the process still ends, and its last line does not say it was recorded", async () => {
    // A cluster of its own, closed under the process.
    const own = await startContentRunFixture("runner-asked-stop-gone");
    let closed = false, requests = 0;
    const server = createServer((_request, response) => {
      requests += 1;
      setTimeout(() => {
        void reply("good").text().then((body) => { response.writeHead(200, { "content-type": "application/json" }); response.end(body); });
      }, 5_000);
    });
    await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
    try {
      const runId = await own.createLegacyRun("The database goes away");
      const child = spawn(process.execPath, ["--import", "tsx", resolve("tests/support/asked-stop-database-child.ts")], { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "",
        STOP_PLAN: JSON.stringify({ url: own.database.connectionString, run: runId, limitMs: 40_000, ai: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }) } });
      let err = "";
      child.stderr.on("data", (chunk: Buffer) => { err += chunk.toString(); });
      const ended = new Promise<unknown>((done) => { child.on("close", (code, signal) => { done({ code, signal }); }); });
      const by = Date.now() + 40_000;
      while (requests === 0) { if (Date.now() > by) { child.kill("SIGKILL"); throw new Error(`no call left: ${err}`); } await new Promise((done) => { setTimeout(done, 20); }); }
      child.kill("SIGTERM");
      await new Promise((done) => { setTimeout(done, 300); });
      closed = true;
      await own.stop();
      expect(await ended).toEqual({ code: 0, signal: null });
      expect(requests).toBe(1);
      expect(err).toContain('"event":"RUNNER_STOP_CALLS_NOT_WRITTEN","calls":0,"recorded":0,"notWritten":1,"onCostPage":0}');
      expect(err).not.toContain("RUNNER_STOP_CALLS_RECORDED");
    } finally {
      server.closeAllConnections(); server.close();
      if (!closed) await own.stop();
    }
  }, 180_000);
});
