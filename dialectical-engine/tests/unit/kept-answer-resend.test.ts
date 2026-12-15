/**
 * An answer the preview gate kept (its caller had gone) is handed to a later send of exactly the same bytes, once.
 *
 * The app's half: a debate's call (its prompt on record) carries the mark to its gate's port, which sends the gate's
 * `keepUntaken` member only to a gate that says it keeps answers; a call of the runner that fails after its send leaves a lost
 * send, and the next ask of the same prompt sends that send's exact recorded messages again, so the bytes, and the request's
 * SHA-256, are the same; and a taken answer is charged once, at the vendor's own figure.
 */
import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  OpenAICompatibleProviderGateway, PreviewAuthorityStoppedWhileActive, ProviderCallFailedError, buildFramedPrompt, createPreviewBudgetRpcPort, createPreviewGuardedFetch,
  keepUntakenMarked, parsePreviewGateRemaining, parsePreviewProviderTestConfig, learnPreviewKeepsUntaken, previewModelRow,
  previewTargetGatewayControls, withKeepUntakenMark,
  type CallPromptRecordInput, type PreviewBudgetExecuteOptions, type PreviewBudgetExecution, type PreviewGateSettings,
  type ProviderCallRequest
} from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { createReplayBook, lostSendOf, readLostSendRows, replayingGateway, type LostSend } from "../../apps/runner/src/run-replay.js";

const GLM = "zai-org/GLM-5.3-Flash";
/** The preview's settings, GLM's gate taking the prompt-cache members: the body carries the cache key as on the site. */
const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({ deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/provider-budget.sock", scope_id: "preview-fixture", cache_member_gates: ["deepinfra"],
  free_model_ids: [GLM], premium_model_ids: [GLM] }))!;
const STATEMENT = "{\"statement\":\"A synthetic answer.\"}";
const USAGE = Object.freeze({ prompt_tokens: 11, completion_tokens: 22 });
const CONTRACT = { contractId: "fixture.kept-answer.v1", instruction: "Answer the synthetic question in one JSON object.",
  answerForm: "Return {statement}." };
/** The same step's prompt, framed afresh: a new random fence and marker every time. */
const framed = () => buildFramedPrompt({ contract: CONTRACT, material: [{ name: "question_line", content: "Synthetic question." }] });

function request(change: Partial<ProviderCallRequest> = {}): ProviderCallRequest {
  return { runId: "11111111-1111-4111-8111-111111111111", subjectItemId: "node:synthetic", callSiteKey: "JUDGE:critic:node-1",
    role: "JUDGE", lane: "served", bound: { maxAttempts: 1, tokenCeiling: 512, deadlineMs: 5_000 }, contractHash: "contract:synthetic",
    providerRef: "preview:fixture-a", packet: framed().packet, thinkingLevel: previewModelRow(GLM)!.defaultEffort,
    classifyContent: (content) => content === STATEMENT ? { parseStatus: "PARSED", parseError: null }
      : { parseStatus: "PARSE_FAILED", parseError: "synthetic" }, ...change };
}

type Step = "LOST" | "ANSWER";
/** The runner's gateway behind the preview's guarded fetch: every prompt recorded, every send and its port options kept. */
function runnerGateway(steps: Step[], options: Readonly<{ recordPrompts?: boolean }> = {}) {
  const row = previewModelRow(GLM)!;
  const sends: { execution: PreviewBudgetExecution; options: PreviewBudgetExecuteOptions | undefined }[] = [];
  const prompts = new Map<string, CallPromptRecordInput>();
  const charged: unknown[] = [];
  const unanswered: unknown[] = [];
  const port = { execute: async (execution: PreviewBudgetExecution, _signal?: AbortSignal, executeOptions?: PreviewBudgetExecuteOptions) => {
    sends.push({ execution, options: executeOptions });
    // LOST: the reply never reached the app (its socket closed after the send); ANSWER: the vendor's reply, or the gate's kept one.
    if ((steps.shift() ?? "ANSWER") === "LOST") throw new Error("synthetic: the gate's reply was cut off");
    return { status: 200, body: JSON.stringify({ id: "synthetic", model: GLM, choices: [{ message: { content: STATEMENT }, finish_reason: "stop" }],
      usage: USAGE }), ...(sends.length > 1 ? { kept: true } : {}) };
  } };
  const gateway = new OpenAICompatibleProviderGateway({ endpoint: row.baseUrl, model: GLM, maker: row.maker,
    ...previewTargetGatewayControls(CONFIG, { model: GLM }), fetchImplementation: createPreviewGuardedFetch({ deepinfra: port }),
    persistRawArtifact: async (artifact) => artifact.artifactId,
    ...(options.recordPrompts === false ? {} : { persistCallPrompt: async (prompt: CallPromptRecordInput) => { prompts.set(prompt.attemptId, prompt); } }),
    // The ledger row's id is its attempt's, so a failed call's last row names the attempt whose prompt is on record.
    appendLedgerEntry: async (entry) => entry.attemptId, assertNoOpenWriteTransaction: () => undefined,
    sleepImplementation: async () => undefined });
  const costEnvelope = { assertCallAllowed: () => undefined, assertUsageReported: () => undefined,
    recordCall: (observed: Readonly<{ usage: unknown }>) => { charged.push(observed.usage); },
    recordUnanswered: (observed: Readonly<{ attemptId: string }>) => { unanswered.push(observed.attemptId); } };
  /** What readLostSend reads for the runner: the failed attempt's recorded prompt (its fingerprint as the runner records it). */
  const readLost = async (ledgerEntryRef: string): Promise<LostSend | null> => {
    const prompt = prompts.get(ledgerEntryRef);
    return prompt === undefined ? null : lostSendOf(ledgerEntryRef, { promptText: prompt.promptText,
      promptFingerprint: canonicalPromptFingerprint(prompt.messages) });
  };
  return { sends, prompts, charged, unanswered, gateway, costEnvelope, readLost };
}

describe("a debate's call carries the mark, and only such a call", () => {
  it("a call whose prompt the runner recorded tells its port; a call with no run, or no record, does not", async () => {
    const recorded = runnerGateway(["ANSWER"]);
    await recorded.gateway.call(request({ costEnvelope: recorded.costEnvelope }));
    expect(recorded.sends.map((send) => send.options)).toEqual([{ keepUntaken: true }]);
    const noRun = runnerGateway(["ANSWER"]);
    await noRun.gateway.call(request({ runId: null, costEnvelope: noRun.costEnvelope }));
    expect(noRun.sends.map((send) => send.options)).toEqual([undefined]);
    const apiGateway = runnerGateway(["ANSWER"], { recordPrompts: false });
    await apiGateway.gateway.call(request({ costEnvelope: apiGateway.costEnvelope }));
    expect(apiGateway.sends.map((send) => send.options)).toEqual([undefined]);
    // The execution itself keeps its four members: the mark never reaches the request a vendor sees.
    expect(Object.keys(recorded.sends[0]!.execution).sort()).toEqual(["operationId", "requestBody", "requestSha256", "reservedUsd"]);
  });

  it("the mark is a symbol on the fetch options, so nothing of it is ever sent", () => {
    const init = withKeepUntakenMark({ method: "POST", body: "{}" });
    expect(keepUntakenMarked(init)).toBe(true);
    expect(keepUntakenMarked({ method: "POST", body: "{}" })).toBe(false);
    expect(keepUntakenMarked(undefined)).toBe(false);
    expect(Object.keys(init)).toEqual(["method", "body"]);
    expect(JSON.stringify(init)).toBe("{\"method\":\"POST\",\"body\":\"{}\"}");
  });
});

describe("a lost send is sent again with the same bytes, once, and its answer is charged once", () => {
  it("the next ask of the same prompt, framed afresh, sends the lost send's exact bytes and takes the kept answer", async () => {
    const runner = runnerGateway(["LOST", "ANSWER", "ANSWER"]);
    const book = createReplayBook({ calls: [], earlierNodes: [], readLostSend: runner.readLost });
    const gateway = replayingGateway(book, runner.gateway);
    const first = request({ costEnvelope: runner.costEnvelope });
    await expect(gateway.call(first)).rejects.toBeInstanceOf(ProviderCallFailedError);
    expect(book.lostSends).toBe(1);
    // The cooldown retry, or a resumed copy, frames the same step afresh: other markers, so other bytes, the same fingerprint.
    const retry = request({ costEnvelope: runner.costEnvelope });
    expect(retry.packet.messages[0]!.content).not.toBe(first.packet.messages[0]!.content);
    expect(canonicalPromptFingerprint(retry.packet.messages)).toBe(canonicalPromptFingerprint(first.packet.messages));
    const answered = await gateway.call(retry);
    expect(answered.content).toBe(STATEMENT);
    const [lost, again] = runner.sends;
    expect(again!.execution.requestBody).toBe(lost!.execution.requestBody);
    expect(again!.execution.requestSha256).toBe(lost!.execution.requestSha256);
    expect(again!.options).toEqual({ keepUntaken: true });
    // Charged once at the vendor's own figure. The lost send was charged as unanswered (the site's, never the person's): the
    // site's own books count that one bill twice, which is accepted.
    expect(runner.charged).toEqual([USAGE]);
    expect(runner.unanswered).toHaveLength(1);
    // Once: the next ask of the same prompt is framed afresh again.
    expect(book.lostSends).toBe(0);
    await gateway.call(request({ costEnvelope: runner.costEnvelope }));
    expect(runner.sends[2]!.execution.requestBody).not.toBe(lost!.execution.requestBody);
  });

  it("another prompt is never sent with a lost send's messages", async () => {
    const runner = runnerGateway(["LOST", "ANSWER"]);
    const book = createReplayBook({ calls: [], earlierNodes: [], readLostSend: runner.readLost });
    const gateway = replayingGateway(book, runner.gateway);
    await expect(gateway.call(request({ costEnvelope: runner.costEnvelope }))).rejects.toBeInstanceOf(ProviderCallFailedError);
    const other = buildFramedPrompt({ contract: CONTRACT, material: [{ name: "question_line", content: "Another question." }] });
    await gateway.call(request({ costEnvelope: runner.costEnvelope, packet: other.packet }));
    expect(runner.sends[1]!.execution.requestBody).not.toBe(runner.sends[0]!.execution.requestBody);
    expect(book.lostSends).toBe(1);
  });

  it("the book takes the newest lost send of a fingerprint, each once, and a reader that fails is no lost send", async () => {
    const sends: Record<string, LostSend> = {
      a: { attemptId: "a", fingerprint: "f".repeat(64), messages: [{ role: "user", content: "older" }] },
      b: { attemptId: "b", fingerprint: "f".repeat(64), messages: [{ role: "user", content: "newer" }] }
    };
    const book = createReplayBook({ calls: [], earlierNodes: [], readLostSend: async (ref) => {
      if (ref === "boom") throw new Error("synthetic");
      return sends[ref] ?? null;
    } });
    await book.noteFailedSend!("a");
    await book.noteFailedSend!("b");
    await book.noteFailedSend!("a");
    await book.noteFailedSend!("boom");
    await book.noteFailedSend!("none");
    expect(book.lostSends).toBe(2);
    expect(book.takeLostSend!("f".repeat(64))?.attemptId).toBe("b");
    expect(book.takeLostSend!("e".repeat(64))).toBeNull();
    expect(book.takeLostSend!("f".repeat(64))?.attemptId).toBe("a");
    expect(book.takeLostSend!("f".repeat(64))).toBeNull();
    book.close();
    expect(book.lostSends).toBe(0);
  });

  it("the lost sends found at claim are in the book, each once, and a failed or slow read at claim is none", async () => {
    const found: LostSend = { attemptId: "a", fingerprint: "f".repeat(64), messages: [{ role: "user", content: "lost" }] };
    const book = createReplayBook({ calls: [], earlierNodes: [], lostSends: [found], readLostSend: async () => found });
    await book.noteFailedSend!("a");
    expect(book.lostSends).toBe(1);
    expect(book.takeLostSend!("f".repeat(64))).toBe(found);
    expect(book.lostSends).toBe(0);
    const failing = { query: async () => { throw new Error("synthetic: the database is away"); } };
    expect(await readLostSendRows(failing as never, "11111111-1111-4111-8111-111111111111")).toEqual([]);
    const stuck = { query: () => new Promise<never>(() => undefined) };
    const started = Date.now();
    expect(await readLostSendRows(stuck as never, "11111111-1111-4111-8111-111111111111", { waitMs: 20 })).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("only a recorded prompt of the recorded shape is a lost send", () => {
    const fingerprint = "0".repeat(64);
    const messages = JSON.stringify([{ role: "system", content: "s" }, { role: "user", content: "u" }]);
    expect(lostSendOf("x", { promptFingerprint: fingerprint, promptText: messages })?.messages).toEqual(JSON.parse(messages));
    expect(lostSendOf("x", null)).toBeNull();
    expect(lostSendOf("x", { promptFingerprint: "short", promptText: messages })).toBeNull();
    expect(lostSendOf("x", { promptFingerprint: fingerprint, promptText: "not json" })).toBeNull();
    expect(lostSendOf("x", { promptFingerprint: fingerprint, promptText: "[]" })).toBeNull();
    expect(lostSendOf("x", { promptFingerprint: fingerprint, promptText: JSON.stringify([{ role: "tool", content: "u" }]) })).toBeNull();
    expect(lostSendOf("x", { promptFingerprint: fingerprint, promptText: JSON.stringify([{ role: "user", content: 1 }]) })).toBeNull();
  });
});

describe("the gate is asked whether it keeps answers, and only a gate that says so gets the member", () => {
  const remainingReply = { state: "active", window_open: true, remaining_usd: "1", remaining_calls: 5, max_concurrent_calls: 2,
    largest_reservation_usd: "0.1", enabled_models: [GLM] };

  it("the reply says it only when asked", () => {
    expect(parsePreviewGateRemaining(remainingReply)?.keepsUntakenAnswers).toBeUndefined();
    expect(parsePreviewGateRemaining({ ...remainingReply, keeps_untaken_answers: true })).toBeUndefined();
    expect(parsePreviewGateRemaining({ ...remainingReply, keeps_untaken_answers: true }, { keepsUntaken: true })?.keepsUntakenAnswers).toBe(true);
    expect(parsePreviewGateRemaining({ ...remainingReply, keeps_untaken_answers: false }, { keepsUntaken: true })?.keepsUntakenAnswers).toBe(false);
    expect(parsePreviewGateRemaining(remainingReply, { keepsUntaken: true })).toBeUndefined();
    expect(parsePreviewGateRemaining({ ...remainingReply, keeps_untaken_answers: "yes" }, { keepsUntaken: true })).toBeUndefined();
  });

  const servers: Server[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  /** A stand-in gate on a unix socket: its /remaining answers keeps (or refuses the ask), its /complete follows `completes`. */
  async function standIn(keeps: () => boolean | "REFUSED", completes: Array<"OK" | "STOPPED"> = []) {
    const directory = await mkdtemp(join(tmpdir(), "kept-"));
    directories.push(directory);
    const socket = join(directory, "gate.sock");
    const seen = { remaining: [] as unknown[], complete: [] as Record<string, unknown>[] };
    const server = createServer((incoming, outgoing) => {
      let data = "";
      incoming.on("data", (chunk: Buffer) => { data += chunk.toString("utf8"); });
      incoming.on("end", () => {
        const input = JSON.parse(data) as Record<string, unknown>;
        const answer = (status: number, value: unknown) => { outgoing.writeHead(status, { "content-type": "application/json" }); outgoing.end(JSON.stringify(value)); };
        if (incoming.url === "/remaining") {
          seen.remaining.push(input);
          if (input.keeps_untaken !== true) return answer(200, remainingReply);
          const value = keeps();
          return value === "REFUSED" ? answer(409, { error: "PREVIEW_TEST_AUTHORITY_STOPPED" }) : answer(200, { ...remainingReply, keeps_untaken_answers: value });
        }
        seen.complete.push(input);
        if ((completes.shift() ?? "OK") === "STOPPED") return answer(409, { error: "PREVIEW_TEST_AUTHORITY_STOPPED" });
        return answer(200, { status: 200, body: "{}" });
      });
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(socket, () => done()));
    return { socket, seen };
  }
  const execution: PreviewBudgetExecution = Object.freeze({ operationId: "op-1", requestBody: "{}", requestSha256: "0".repeat(64), reservedUsd: "0.01" });
  const portOf = (socket: string) => createPreviewBudgetRpcPort({ scope_id: "s", budget_socket: socket } as PreviewGateSettings, socket);

  it("the question is asked once, when the runner starts, and a call never asks it", async () => {
    const gate = await standIn(() => true);
    const port = portOf(gate.socket);
    // Before the runner's start asked: no question during a call, and no member.
    await port.execute(execution, undefined, { keepUntaken: true });
    expect(gate.seen.remaining).toEqual([]);
    expect(await port.learnKeepsUntaken!()).toBe(true);
    expect(gate.seen.remaining).toEqual([{ scope_id: "s", keeps_untaken: true }]);
    await port.execute(execution, undefined, { keepUntaken: true });
    await port.execute(execution);
    expect(gate.seen.remaining).toHaveLength(1);
    expect(gate.seen.complete).toEqual([{ scope_id: "s", ...execution }, { scope_id: "s", ...execution, keepUntaken: true },
      { scope_id: "s", ...execution }]);
  });

  it("a gate that says no, or that refuses the question (a gate from before), never gets the member", async () => {
    for (const keeps of [false, "REFUSED"] as const) {
      const gate = await standIn(() => keeps);
      const port = portOf(gate.socket);
      expect(await port.learnKeepsUntaken!()).toBe(false);
      await port.execute(execution, undefined, { keepUntaken: true });
      expect(gate.seen.complete).toEqual([{ scope_id: "s", ...execution }]);
    }
  });

  it("the runner's start asks every model gate once and never the web search gate", async () => {
    const asked: string[] = [];
    const port = (gate: string) => ({ execute: async () => ({ status: 200, body: "{}" }), learnKeepsUntaken: async () => { asked.push(gate); return true; } });
    await learnPreviewKeepsUntaken({ deepinfra: port("deepinfra"), anthropic: port("anthropic"), nanogpt: port("nanogpt"), perplexity: port("perplexity") });
    expect(asked.sort()).toEqual(["anthropic", "deepinfra", "nanogpt"]);
    // A gate's port without the question is passed over, never a failure.
    asked.length = 0;
    await learnPreviewKeepsUntaken({ deepinfra: port("deepinfra"), nanogpt: { execute: async () => ({ status: 200, body: "{}" }) } });
    expect(asked).toEqual(["deepinfra"]);
  });

  it("a gate rolled back under a running runner refuses the member and gets the same send without it", async () => {
    // Still keeping: a refusal that is not about the member is refused again without it and goes on as it is; the member stays.
    const keeping = await standIn(() => true, ["STOPPED", "STOPPED", "OK"]);
    const still = portOf(keeping.socket);
    await still.learnKeepsUntaken!();
    await expect(still.execute(execution, undefined, { keepUntaken: true })).rejects.toBeInstanceOf(PreviewAuthorityStoppedWhileActive);
    await still.execute(execution, undefined, { keepUntaken: true });
    expect(keeping.seen.complete).toEqual([{ scope_id: "s", ...execution, keepUntaken: true }, { scope_id: "s", ...execution },
      { scope_id: "s", ...execution, keepUntaken: true }]);
    // Rolled back after the runner asked: the older gate refuses the member before it reserves anything; the same send without it
    // is answered, and the member is not sent to that gate again.
    const rolledBack = await standIn(() => true, ["STOPPED", "OK", "OK"]);
    const port = portOf(rolledBack.socket);
    await port.learnKeepsUntaken!();
    expect(await port.execute(execution, undefined, { keepUntaken: true })).toEqual({ status: 200, body: "{}" });
    await port.execute(execution, undefined, { keepUntaken: true });
    expect(rolledBack.seen.complete).toEqual([{ scope_id: "s", ...execution, keepUntaken: true }, { scope_id: "s", ...execution },
      { scope_id: "s", ...execution }]);
  });
});
