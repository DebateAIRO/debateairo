// A stop someone asks the runner for, where the site really stands: every AI call goes through a spending gate's own socket. The gateway, the
// guarded fetch, the gate's client, the money guard and PostgreSQL are the real ones; the gate behind the socket is a pretend one.
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAiCostDebate, CostEnvelopeGuard, PostgresModelSpendStore, type AiCostDebateAnswer } from "@debateai/budget";
import { buildFramedPrompt, createPreviewBudgetRpcPorts, createPreviewGuardedFetch, learnPreviewKeepsUntaken, parsePreviewProviderTestConfig, previewModelRow,
  previewTargetGatewayControls, type PreviewGateSettings, type ProviderCallRequest, type ProviderGateway } from "@debateai/providers";
import { createRunnerAskedStop, RUNNER_ASKED_STOP_TIMING, type RunnerAskedStopTiming } from "../../apps/runner/src/asked-stop.js";
import { createPostgresProviderGateway } from "../../apps/runner/src/index.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { readReplayBook, replayingGateway } from "../../apps/runner/src/run-replay.js";
import { countModelCalls, createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import { seedSessionAccount } from "../support/rls-logins.js";

let fixture: ContentRunFixture;
const servers: Server[] = [];
beforeAll(async () => { fixture = await startContentRunFixture("runner-asked-stop-gate"); }, 600_000);
afterAll(async () => { for (const server of servers) { server.closeAllConnections(); server.close(); } await fixture?.stop(); });

const MODEL = "zai-org/GLM-5.3-Flash";
const ROW = previewModelRow(MODEL)!;
const ITEM = "work-item:stop";
const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({ deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/provider-budget.sock", scope_id: "preview-fixture", cache_member_gates: ["deepinfra"], free_model_ids: [MODEL], premium_model_ids: [MODEL] }))!;
const REMAINING = { state: "active", window_open: true, remaining_usd: "1", remaining_calls: 5, max_concurrent_calls: 2, largest_reservation_usd: "0.1", enabled_models: [MODEL] };
const REPLY = JSON.stringify({ id: "c", model: MODEL, usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }, choices: [{ message: { role: "assistant", content: "good" }, finish_reason: "stop" }] });
const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

/**
 * HANG: the AI answers only after the caller has gone. REFUSED: the gate does not take one of the request's members, and stays active.
 * REFUSED_SLOWLY: the same, and how the gate stands, which its client then reads, does not come back.
 */
type Step = "HANG" | "REFUSED" | "REFUSED_SLOWLY" | "ANSWER";
type Sent = Readonly<{ requestSha256: string; requestBody: string; keepUntaken?: true }>;
async function gate(steps: Step[], keeps: boolean, arrived: (requests: number) => void = () => undefined) {
  const socket = join(mkdtempSync(join(tmpdir(), "stop-gate-")), "g.sock");
  const sent: Sent[] = [], kept = new Set<string>();
  let bought = 0, silent = false;
  const server = createServer((incoming, outgoing) => {
    let data = "";
    incoming.on("data", (chunk: Buffer) => { data += chunk.toString("utf8"); });
    incoming.on("end", () => {
      const input = JSON.parse(data) as Sent & { keeps_untaken?: true };
      const say = (status: number, value: unknown) => { outgoing.writeHead(status, { "content-type": "application/json" }); outgoing.end(JSON.stringify(value)); };
      if (incoming.url === "/remaining") { if (!silent) say(200, input.keeps_untaken === true ? { ...REMAINING, keeps_untaken_answers: keeps } : REMAINING); return; }
      sent.push(input);
      arrived(sent.length);
      if (kept.delete(input.requestSha256)) { say(200, { status: 200, body: REPLY }); return; }
      const step = steps.shift() ?? "ANSWER";
      silent = step === "REFUSED_SLOWLY";
      if (step === "REFUSED" || silent) { setTimeout(() => { say(409, { error: "PREVIEW_TEST_AUTHORITY_STOPPED" }); }, 50); return; }
      bought += 1;
      if (step === "HANG") { outgoing.on("close", () => { if (keeps && input.keepUntaken === true) kept.add(input.requestSha256); }); return; }
      setTimeout(() => { say(200, { status: 200, body: REPLY }); }, 50);
    });
  });
  servers.push(server);
  await new Promise<void>((done) => { server.listen(socket, done); });
  return { socket, sent, kept, bought: () => bought };
}

/**
 * One runner, put together as main.ts does, its AI behind the gate at `socket`. `STORY`: its calls are a story's, under a story's ceiling, at a
 * price that makes one call's highest possible bill nearly half of what the story's guard against runaways lets through.
 */
type Lane = "DEBATE" | "STORY";
const STORY_CEILING = 50_000, STORY_GUARD = 2 * 60_000;
async function runner(socket: string, timing: Partial<RunnerAskedStopTiming> = {}, lane: Lane = "DEBATE") {
  const calls = createModelCallCounter(), lines: Readonly<Record<string, string | number>>[] = [];
  let over: () => void = () => undefined;
  const ended = new Promise<void>((done) => { over = done; });
  const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls, executions: createTaskExecutionCounter(),
    timing: { ...RUNNER_ASKED_STOP_TIMING, checkMs: 10, quietMs: 200, ...timing }, log: (line) => { lines.push(line); }, end: () => { over(); } });
  const ports = createPreviewBudgetRpcPorts({ ...CONFIG, budget_socket: socket } as PreviewGateSettings);
  await learnPreviewKeepsUntaken(ports);
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(fixture.database.pool), policy: { perRunCeilingMicros: 1_000_000_000, perStoryCeilingMicros: STORY_CEILING, perStoryOverrunBasisPoints: 2_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER,
    serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
  const gateway = countModelCalls(createPostgresProviderGateway(fixture.database.pool, { endpoint: ROW.baseUrl, model: MODEL, maker: ROW.maker, ...previewTargetGatewayControls(CONFIG, { model: MODEL }),
    fetchImplementation: stop.heldFetch(createPreviewGuardedFetch(ports, { refusedBy: new Set(), notice: () => undefined })),
    buildCostEnvelopeSeam: (id: string, phase: never, sharedWall: never) => {
      const micros = lane === "STORY" ? 16_950_000 : 1_000_000, common = { runId: id, price: { inputMicrosPerMillionTokens: micros, outputMicrosPerMillionTokens: micros }, requireReportedUsage: true };
      return lane === "STORY" ? guard.storySeam(common) : guard.providerSeam({ ...common, phase, sharedWall });
    } } as never), calls, stop);
  const ask = (runId: string, through: ProviderGateway = gateway, deadlineMs = 60_000) => through.call({ runId, subjectItemId: ITEM, callSiteKey: "JUDGE:seat:main", role: "JUDGE", lane: "served",
    // Unless a test names one, longer than any wait here: what ends an open call is the cut, never its own time limit.
    bound: { maxAttempts: 1, tokenCeiling: 512, deadlineMs }, contractHash: "contract:stop", providerRef: "preview:fixture-a", thinkingLevel: ROW.defaultEffort,
    packet: buildFramedPrompt({ contract: { contractId: "test.stop.v1", instruction: "Judge it.", answerForm: "Return JSON." }, material: [{ name: "question_line", content: "Q?" }] }).packet,
    classifyContent: (content: string) => content === "good" ? { parseStatus: "PARSED", parseError: null } : { parseStatus: "PARSE_FAILED", parseError: "not good" } } as ProviderCallRequest);
  return { stop, calls, ended, gateway, ask, last: () => lines.at(-1) };
}
const books = async (runId: string) => (await fixture.database.pool.query<{ records: number; prompts: number; charges: number; unanswered: number }>(`SELECT
  (SELECT count(*)::int FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL') AS records,
  (SELECT count(*)::int FROM ledger.call_prompt WHERE run_id=$1) AS prompts,
  (SELECT count(*)::int FROM ledger.model_spend WHERE run_id=$1 AND spend_source='RUN') AS charges,
  (SELECT count(*)::int FROM ledger.model_spend WHERE run_id=$1 AND spend_source='RUN_UNANSWERED') AS unanswered`, [runId])).rows[0];
const costPage = async (runId: string) =>
  buildAiCostDebate((await fixture.database.pool.query("SELECT ledger.read_ai_cost_debate_v2($1) AS cost", [runId])).rows[0]!.cost as AiCostDebateAnswer);

/** A debate of a person on a paid plan, and what her month counts. */
async function anasDebate(question: string) {
  const pool = fixture.database.pool;
  const ana = await seedSessionAccount(pool, `stop-gate-${randomUUID()}`);
  const runId = await fixture.createLegacyRun(question);
  const seed = await pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    await seed.query(`INSERT INTO billing.run_charge_scope (run_id, owner_ref, plan_id, entitlement_event_id, admitted_at, funding_kind)
      VALUES ($1,$2,'PLUS',$3,clock_timestamp() - interval '2 hours','SUBSCRIPTION')`, [runId, ana.ownerRef, randomUUID()]);
    await seed.query("COMMIT");
  } finally { seed.release(); }
  return { runId, month: () => new PostgresModelSpendStore(pool).readOwnerSpentMicros(ana.ownerRef, new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000)) };
}

/** The first copy's call hangs at the gate and is cut. */
async function cutBehindTheGate(pretend: Awaited<ReturnType<typeof gate>>, runId: string, how: "at the limit" | "by a second ask", lane: Lane = "DEBATE") {
  const first = await runner(pretend.socket, how === "at the limit" ? { limitMs: 300 } : { secondSignalMs: 0 }, lane);
  let heard = false;
  void first.ask(runId).then(() => { heard = true; }, () => { heard = true; });
  while (pretend.sent.length === 0) await wait(10);
  first.stop.ask();
  if (how === "by a second ask") { await wait(50); first.stop.ask(); }
  await first.ended;
  expect(heard).toBe(false);
  return first;
}

describe("a call that is cut behind a spending gate", () => {
  for (const how of ["at the limit", "by a second ask"] as const) {
    it(`${how}: its possible bill is on the owner's cost page, no person pays it, and the step stays unanswered`, async () => {
      const { runId, month } = await anasDebate(`Cut behind the gate ${how}`);
      const pretend = await gate(["HANG"], false);
      const first = await cutBehindTheGate(pretend, runId, how);
      expect(first.last()).toEqual({ kind: "DEBATEAI_RUNNER_STOP", event: "RUNNER_STOP_CALLS_CUT", calls: 1, recorded: 0, notWritten: 0, onCostPage: 1 });
      expect(await books(runId)).toEqual({ records: 0, prompts: 1, charges: 0, unanswered: 1 });
      const { unanswered } = await costPage(runId);
      expect(unanswered.charges).toBe(1);
      expect(unanswered.charge_micros).toBeGreaterThan(0);
      expect(await month()).toBe(0);
      // Handed to the site: not a debate's own spending either.
      expect(await new PostgresModelSpendStore(fixture.database.pool).readRunSpentMicros(runId)).toBe(0);
    }, 60_000);
  }

  for (const [spent, cuts] of [[0, 1], [20_000, 1], [0, 2]] as const) {
    it(`a story with ${spent} really spent and ${cuts} call(s) cut: its next call goes, and what was cut stays on the owner's cost page and in the site's day`, async () => {
      const { runId, month } = await anasDebate(`Story ${spent} ${cuts}`);
      const store = new PostgresModelSpendStore(fixture.database.pool), today = new Date().toISOString().slice(0, 10);
      // Two days, for a test that runs over midnight.
      const siteDays = async () => await store.readDaySpentMicros(today) + await store.readDaySpentMicros(new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10));
      if (spent > 0) await store.recordSpend({ spendId: randomUUID(), spendSource: "STORY", runId, providerRef: "preview:fixture-a", chargedOn: today, chargeMicros: spent, inputTokens: 1, outputTokens: 1, attemptId: randomUUID() });
      const before = await siteDays();
      for (let cut = 0; cut < cuts; cut += 1) {
        const first = await cutBehindTheGate(await gate(["HANG"], false), runId, "at the limit", "STORY");
        expect(first.last()).toMatchObject({ event: "RUNNER_STOP_CALLS_CUT", calls: 1, onCostPage: 1 });
      }
      const { unanswered } = await costPage(runId);
      expect(unanswered.charges).toBe(cuts);
      // The figures of a refusal: with the cut calls counted, the next one's highest bill does not fit under the guard.
      if (spent > 0 || cuts > 1) expect(spent + unanswered.charge_micros * (cuts + 1) / cuts).toBeGreaterThan(STORY_GUARD);
      expect(await siteDays() - before).toBe(unanswered.charge_micros);
      const pretend = await gate(["ANSWER"], false);
      const next = await runner(pretend.socket, {}, "STORY");
      await expect(next.ask(runId)).resolves.toMatchObject({ content: "good" });
      expect(pretend.sent).toHaveLength(1);
      // 20 tokens at the story's price, and nothing of what was cut.
      expect(await month()).toBe(spent + 340);
      expect((await costPage(runId)).unanswered).toEqual(unanswered);
    }, 60_000);
  }

  it("a call the gate never answers, with no stop, ends at its own time limit and is written as no bill: the gate's own book has it", async () => {
    const { runId, month } = await anasDebate("Late, not cut");
    const pretend = await gate(["HANG"], false);
    const it = await runner(pretend.socket);
    await expect(it.ask(runId, it.gateway, 500)).rejects.toThrow();
    expect([pretend.sent.length, it.calls.count()]).toEqual([1, 0]);
    expect(await books(runId)).toEqual({ records: 1, prompts: 1, charges: 0, unanswered: 0 });
    expect((await costPage(runId)).total.charges).toBe(0);
    expect(await month()).toBe(0);
  }, 60_000);

  it("a call the gate had refused when it was cut is written as no bill", async () => {
    const { runId } = await anasDebate("Refused, then cut");
    const pretend = await gate(["REFUSED_SLOWLY"], false);
    const first = await runner(pretend.socket, { limitMs: 400 });
    void first.ask(runId).catch(() => undefined);
    while (pretend.sent.length === 0) await wait(5);
    first.stop.ask();
    await first.ended;
    expect(first.last()).toMatchObject({ event: "RUNNER_STOP_CALLS_CUT", calls: 1, onCostPage: 0 });
    expect(await books(runId)).toEqual({ records: 0, prompts: 1, charges: 0, unanswered: 0 });
  }, 60_000);

  it("a gate that kept the answer hands it to the next copy: the person pays it once, and the owner's page shows it beside the possible bill of the cut call", async () => {
    const { runId, month } = await anasDebate("The gate kept the answer");
    const pretend = await gate(["HANG"], true);
    await cutBehindTheGate(pretend, runId, "at the limit");
    while (pretend.kept.size === 0) await wait(10);
    const second = await runner(pretend.socket);
    const book = await readReplayBook(fixture.database.pool, runId, ITEM);
    expect(book.lostSends).toBe(1);
    await expect(second.ask(runId, replayingGateway(book, second.gateway))).resolves.toMatchObject({ content: "good" });
    // The same bytes, so the AI answered once.
    expect([pretend.sent.length, new Set(pretend.sent.map((one) => one.requestSha256)).size, pretend.bought()]).toEqual([2, 1, 1]);
    expect(await books(runId)).toEqual({ records: 1, prompts: 2, charges: 1, unanswered: 1 });
    // 12 tokens in and 8 out: the answer's own figure, once.
    expect(await month()).toBe(20);
    const page = await costPage(runId);
    // One question to the AI, two charges on the owner's page: the answer, and the cut call's highest possible bill under "never answered".
    expect([page.total.charges, page.unanswered.charges]).toEqual([2, 1]);
    expect(page.total.charge_micros - page.unanswered.charge_micros).toBe(20);
  }, 60_000);
});

describe("a gate that refuses a member of the request, so the same send goes once more without it", () => {
  for (const [member, keeps] of [["the mark of an answer to keep", true], ["the prompt-cache member", false]] as const) {
    it(`${member}: asked to stop in between, the second does not leave, and the call is no failure and no charge`, async () => {
      const { runId, month } = await anasDebate(`Sent again without ${member}`);
      let asked: () => void = () => undefined;
      const pretend = await gate(["REFUSED"], keeps, () => { asked(); });
      const it = await runner(pretend.socket);
      asked = () => { it.stop.ask(); };
      let heard = false;
      void it.ask(runId).then(() => { heard = true; }, () => { heard = true; });
      await it.ended;
      expect(pretend.sent.map((one) => [one.keepUntaken === true, one.requestBody.includes("prompt_cache_key")])).toEqual([[keeps, true]]);
      expect([heard, it.calls.count()]).toEqual([false, 0]);
      expect(it.last()).toEqual({ kind: "DEBATEAI_RUNNER_STOP", event: "RUNNER_STOP_CALLS_RECORDED", calls: 0, recorded: 0, notWritten: 0, onCostPage: 0 });
      expect(await books(runId)).toEqual({ records: 0, prompts: 1, charges: 0, unanswered: 0 });
      expect(await month()).toBe(0);
    }, 60_000);

    it(`${member}: with no stop it does, and the answer is charged once`, async () => {
      const { runId, month } = await anasDebate(`Sent again, no stop, without ${member}`);
      const pretend = await gate(["REFUSED"], keeps);
      const it = await runner(pretend.socket);
      await expect(it.ask(runId)).resolves.toMatchObject({ content: "good" });
      expect(pretend.sent.map((one) => [one.keepUntaken === true, one.requestBody.includes("prompt_cache_key")])).toEqual([[keeps, true], keeps ? [false, true] : [false, false]]);
      expect(await books(runId)).toEqual({ records: 1, prompts: 1, charges: 1, unanswered: 0 });
      expect(await month()).toBe(20);
    }, 60_000);
  }
});
