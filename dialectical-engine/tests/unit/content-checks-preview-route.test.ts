// tests/unit/content-checks-preview-route.test.ts
// On a site with the preview gate the API holds no vendor key and its egress proxy lets only the payment hosts through, so the
// publication judge (a finished Free debate, an owner's Publish, the Report button, contributions and AI-written reports) and
// the end-of-debate synthesis check go to Claude Haiku 5.5 through the Anthropic gate (publication-check/gate-transport.ts).
// Each test runs the shipped check over the real guarded fetch and the real gate ports, which half-close on an abort, against a
// stand-in for the gate on a unix socket (no network). Every request the stand-in receives is also put through the real gate's
// own validation (packages/providers/ops/preview_budget_authority.py, offline). Data is made up.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicDebate } from "@debateai/contract";
import {
  createPreviewBudgetRpcPorts, createPreviewGuardedFetch, PREVIEW_GATE_SLOT_WAIT_MS, previewModelRow, type PreviewProviderTestConfig
} from "@debateai/providers";
import { buildFramedPrompt } from "../../packages/providers/src/prompt-frame.js";
import { createPublicationContentCheck, type PublicationCheckRecord, type PublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import {
  CONTENT_CHECK_GATE_PROVIDER_REF, ContentCheckGateFailure, contentCheckBackgroundDeadlineMs, contentCheckCallsAtOnce, contentCheckRouteFor,
  createContentCheckGateCall, createPreviewPublicationJudgeTransport, previewPublicationBackupJudges
} from "../../apps/api/src/publication-check/gate-transport.js";
import { pressPublicFlag, type PublicFlagPorts } from "../../apps/api/src/public-flag.js";
import { createPersonGates } from "../../apps/api/src/start-step/person-gates.js";
import { runSynthesisCheck, type SynthesisCheckDeps } from "../../apps/api/src/synthesis-check/check.js";
import { synthesisCheckContract } from "../../apps/api/src/synthesis-check/policy.js";
import { createSynthesisPublishGate } from "../../apps/api/src/synthesis-check/publish-gate.js";
import { createPreviewSynthesisCheckTransport, previewSynthesisCheckBackups } from "../../apps/api/src/synthesis-check/transport.js";
import { SynthesisCheckWorker } from "../../apps/api/src/synthesis-check/worker.js";
import { supportDraftAnswerInstruction, structuredInstruction } from "../../apps/api/src/support/answer.js";
import { createSupportGateModel, SUPPORT_GATE_MODEL_REF } from "../../apps/api/src/support/gate-model.js";
import { buildSupportDraftAnswerPrompt } from "../../apps/api/src/support/prompt.js";

const MARKER = /DEBATEAI-FENCE-([0-9a-f]{32})/u;
const QUOTE = "Queues at the pier run long at rush hour.";
/** Four part kinds, so four judge calls: the question, the summary, the arguments and the story. */
const SNAPSHOT = {
  question: "Should Harbour Town build a second ferry pier?",
  answer: { summary_segments: [{ text: "Yes, on balance." }], nodes: [{ claim: QUOTE }] },
  story_short: { headline: "A second pier", summary: "It shortens the queues." }
} as unknown as PublicDebate;
const RUN = "11111111-1111-4111-8111-111111111111";

type Envelope = Readonly<{ scope_id: string; operationId: string; requestBody: string; requestSha256: string; reservedUsd: string }>;
type Behaviour = Readonly<{
  /** The gate's own refusal word, answered as the gate answers it: HTTP 409 {"error": word}, nothing reserved. */
  refuse?: string;
  /** How long the call waits in the gate's queue for a slot before the gate sends it. */
  queueMs?: number;
  /** How long the vendor takes once the call is sent. */
  vendorMs?: number;
  /** The vendor's reply as the gate passes it on. */
  vendor?: (requestBody: string) => Readonly<{ status: number; body: string }>;
  /** How many calls the gate sends at once (its GO's max_concurrent_calls); the others wait in its queue, in turn. None: no limit. */
  slots?: number;
}>;

/** A message reply in Anthropic's shape, as the gate passes it on. */
function message(text: string, options: Readonly<{ stop?: string }> = {}): string {
  return JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: options.stop ?? "end_turn",
    content: [{ type: "text", text }], usage: { input_tokens: 900, output_tokens: 40 } });
}
/** The judge's ALLOW for the call the body carries (it echoes the call's one-time value). */
const allow = (body: string) => ({ status: 200, body: message(JSON.stringify({ call: MARKER.exec(body)![1], verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false })) });
const agree = () => ({ status: 200, body: message(JSON.stringify({ verdict: "AGREE", reason: "PERSONAL", quote: QUOTE })) });
const clear = (body: string) => ({ status: 200, body: message(JSON.stringify({ call: MARKER.exec(body)![1], TERRORISM: 0, HATE_SPEECH: 0,
  SUICIDE_OR_HARM_TO_OTHERS: 0, WEAPONS_OR_DRUGS: 0 })) });

const servers: Server[] = [];
const connections: Socket[] = [];
const folders: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const connection of connections.splice(0)) connection.destroy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/**
 * The Anthropic gate on a unix socket, as the real one behaves on its IPC: it reads the whole request, refuses by word, or
 * waits for a slot, then, as the real gate's pre-dispatch check does, sends nothing when the caller has closed its side;
 * else it "sends" the call and writes the vendor's reply. A reply it cannot write is a lost paid reply: the real gate halts.
 */
async function standInGate(behaviour: Behaviour) {
  const folder = mkdtempSync(join(tmpdir(), "ccg-"));
  folders.push(folder);
  const socket = join(folder, "anthropic.sock");
  const state = { envelopes: [] as Envelope[], sent: 0, cancelledBeforeSending: 0, lostReplies: 0, delivered: 0,
    /** Calls at the gate at once (queued or sent, not yet answered), and the most there were. */
    open: 0, peakOpen: 0,
    /** How long each call waited in the queue for a slot, by its request body. */
    slotWaits: [] as { requestBody: string; waitedMs: number }[] };
  const replied: Promise<void>[] = [];
  let sending = 0;
  const queue: (() => void)[] = [];
  /** A slot, as the real gate's CallSlots.acquire gives one: at once when one is free, else in turn. */
  const slot = () => new Promise<void>((done) => {
    if (behaviour.slots === undefined || sending < behaviour.slots) { sending += 1; done(); } else queue.push(() => { sending += 1; done(); });
  });
  const freeSlot = () => { sending -= 1; queue.shift()?.(); };
  const server = createServer({ allowHalfOpen: true }, (connection) => {
    connections.push(connection);
    let buffered = Buffer.alloc(0);
    let callerClosed = false;
    let full = false;
    connection.on("error", () => undefined);
    connection.on("end", () => { callerClosed = true; });
    connection.on("data", (chunk: Buffer) => {
      if (full) return;
      buffered = Buffer.concat([buffered, chunk]);
      const headerEnd = buffered.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const head = buffered.subarray(0, headerEnd).toString("latin1");
      const length = Number(/content-length:\s*(\d+)/iu.exec(head)?.[1]);
      if (!Number.isSafeInteger(length) || buffered.length < headerEnd + 4 + length) return;
      full = true;
      const write = (status: number, payload: string) => new Promise<boolean>((done) => {
        if (connection.destroyed) { done(false); return; }
        connection.write(`HTTP/1.1 ${String(status)} X\r\nContent-Type: application/json\r\nContent-Length: ${String(Buffer.byteLength(payload))}\r\nConnection: close\r\n\r\n${payload}`,
          (error) => { done(error === undefined || error === null); connection.end(); });
      });
      if (!head.startsWith("POST /complete ")) { void write(409, JSON.stringify({ error: "PREVIEW_TEST_AUTHORITY_STOPPED" })); return; }
      const envelope = JSON.parse(buffered.subarray(headerEnd + 4, headerEnd + 4 + length).toString("utf8")) as Envelope;
      state.envelopes.push(envelope);
      if (behaviour.refuse !== undefined) { void write(409, JSON.stringify({ error: behaviour.refuse })); return; }
      state.open += 1;
      state.peakOpen = Math.max(state.peakOpen, state.open);
      replied.push((async () => {
        const arrived = Date.now();
        await slot();
        state.slotWaits.push({ requestBody: envelope.requestBody, waitedMs: Date.now() - arrived });
        try {
          await new Promise((done) => setTimeout(done, behaviour.queueMs ?? 0));
          if (callerClosed || connection.destroyed) {
            state.cancelledBeforeSending += 1;
            await write(409, JSON.stringify({ error: "PREVIEW_TEST_AUTHORITY_STOPPED" }));
            return;
          }
          state.sent += 1;
          await new Promise((done) => setTimeout(done, behaviour.vendorMs ?? 0));
          const reply = (behaviour.vendor ?? allow)(envelope.requestBody);
          if (await write(200, JSON.stringify(reply))) state.delivered += 1;
          else state.lostReplies += 1;
        } finally {
          state.open -= 1;
          freeSlot();
        }
      })());
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(socket, done));
  const config = Object.freeze({ deployment: "v3-preview", requested_thinking_level: "high", budget_socket: join(folder, "deepinfra.sock"),
    anthropic_budget_socket: socket, scope_id: "fixture-scope", free_model_ids: ["zai-org/GLM-5.3-Flash"] }) as unknown as PreviewProviderTestConfig;
  const headers: Headers[] = [];
  /** The guarded fetch main.ts hands the content checks: over ports that half-close on an abort. */
  const guarded = createPreviewGuardedFetch(createPreviewBudgetRpcPorts(config, { onAbort: "HALF_CLOSE" }));
  const fetch = (async (url: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    headers.push(new Headers(init?.headers));
    return guarded(url, init);
  }) as typeof globalThis.fetch;
  return { state, headers, fetch, config, settled: async () => { await Promise.all(replied); } };
}

/**
 * The real gate's own validation of each request, offline: its body rules, its model menu and its reservation, to the digit.
 * `provider` and `model` name the gate and the one model its GO switches on (the Anthropic gate and Claude Haiku by default).
 */
function realGateVerdicts(envelopes: readonly Envelope[], provider = "anthropic", model = "claude-haiku-5-5"): readonly Readonly<{ accepted: boolean; model?: string; refusal?: string }>[] {
  const program = [
    "import json, shutil, sys",
    "sys.dont_write_bytecode = True",
    "sys.path.insert(0, sys.argv[1])",
    "from preview_budget_authority_fixture import SCOPE, Gate, load_bridge",
    "bridge = load_bridge()",
    "gate = Gate(bridge, provider=sys.argv[2], enabled_models=[sys.argv[3]], max_concurrent_calls=2)",
    "try:",
    "    go = bridge.read_go(gate.go_path)",
    "    out = []",
    "    for envelope in json.load(sys.stdin):",
    "        try:",
    "            _, _, row, _ = bridge.validate_request(dict(envelope, scope_id=SCOPE), go)",
    "            out.append({'accepted': True, 'model': row.model})",
    "        except Exception as error:",
    "            out.append({'accepted': False, 'refusal': str(error)})",
    "    print(json.dumps(out))",
    "finally:",
    "    shutil.rmtree(gate.root, ignore_errors=True)"
  ].join("\n");
  const result = spawnSync("/usr/bin/python3", ["-I", "-c", program, resolve("tests/unit"), provider, model], {
    input: JSON.stringify(envelopes), encoding: "utf8", timeout: 30_000, env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as readonly Readonly<{ accepted: boolean; model?: string; refusal?: string }>[];
}

/** The shipped publication check over the gate's judge, with a record kept in memory, and how many calls it sends at once. */
function publicationCheck(fetch: typeof globalThis.fetch, deadlineMs: number, atOnce: Readonly<{ maxConcurrentCalls?: number }> = {}) {
  const records: PublicationCheckRecord[] = [];
  const diagnostics: string[] = [];
  const judge = createPreviewPublicationJudgeTransport({ fetch, reportDiagnostic: ({ code }) => { diagnostics.push(code); } });
  const check: PublicationContentCheck = createPublicationContentCheck({ judge: () => judge, recorder: { record: async (row) => { records.push(row); } },
    clock: () => new Date(), deadlineMs, ...atOnce });
  return { check, records, judge, diagnostics };
}

/** The Report button's shipped check, with the database's ports stood in: the settlement says what the report became. */
async function report(judge: ReturnType<typeof createPreviewPublicationJudgeTransport>) {
  const settled: Record<string, unknown>[] = [];
  const ports = {
    repository: { readTarget: async () => RUN, open: async () => "CHECK" },
    settlement: { settle: async (row: Record<string, unknown>) => {
      settled.push(row);
      return row.verdict === "AGREE" ? "HIDDEN" : row.verdict === "NOT_FOUND" ? "NOT_FOUND" : "QUEUED";
    } },
    judge: () => judge,
    seal: async () => ({}),
    readPublicDebate: async () => SNAPSHOT,
    limits: { personHour: 1, debateDay: 1, siteDay: 1 }
  } as unknown as PublicFlagPorts;
  const answer = await pressPublicFlag({ ownerRef: RUN, publicationRef: RUN, flagId: RUN, where: "The first path", claim: "It names a private person." }, ports);
  return { answer, settled };
}

describe("the content checks' route on a site with the preview gate", () => {
  it("is the gate exactly when the guarded fetch and the Anthropic gate's socket exist; a preview without them has no judge; no preview keeps the support target", () => {
    const fetch = (async () => new Response("{}")) as typeof globalThis.fetch;
    expect(contentCheckRouteFor({ fetch, anthropicSocket: "/run/debateai-v3-preview/anthropic-budget-v1.sock" })).toEqual({ kind: "GATE", fetch });
    expect(contentCheckRouteFor({ fetch, anthropicSocket: undefined })).toEqual({ kind: "OFF" });
    expect(contentCheckRouteFor({ fetch: undefined, anthropicSocket: "/run/debateai-v3-preview/anthropic-budget-v1.sock" })).toEqual({ kind: "OFF" });
    expect(contentCheckRouteFor(null)).toEqual({ kind: "SUPPORT_TARGET" });
  });

  it("a background check waits out the gate's slot queue on top of D; with no gate it keeps D", () => {
    const fetch = (async () => new Response("{}")) as typeof globalThis.fetch;
    expect(contentCheckBackgroundDeadlineMs({ kind: "GATE", fetch }, 60_000)).toBe(60_000 + PREVIEW_GATE_SLOT_WAIT_MS);
    expect(contentCheckBackgroundDeadlineMs({ kind: "OFF" }, 60_000)).toBe(60_000);
    expect(contentCheckBackgroundDeadlineMs({ kind: "SUPPORT_TARGET" }, 45_000)).toBe(45_000);
    // The wait added is the gate's own (preview_budget_authority.py SLOT_WAIT_SECONDS).
    const gateSource = readFileSync("packages/providers/ops/preview_budget_authority.py", "utf8");
    expect(Number(gateSource.match(/^SLOT_WAIT_SECONDS = (\d+)$/mu)![1]) * 1000).toBe(PREVIEW_GATE_SLOT_WAIT_MS);
  });
});

describe("the publication check through the Anthropic gate", () => {
  it("allows through calls the real gate accepts: Claude Haiku 5.5 at the gate's lowest level, no key, a standard call each", async () => {
    const gate = await standInGate({});
    const { check, records, diagnostics } = publicationCheck(gate.fetch, 5_000);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "ALLOW" });
    await gate.settled();
    expect(gate.state.envelopes).toHaveLength(4);
    for (const envelope of gate.state.envelopes) {
      const body = JSON.parse(envelope.requestBody) as Record<string, unknown>;
      expect(body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 16_000, output_config: { effort: "low" } });
      expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
      expect(envelope.requestBody).not.toMatch(/sk-ant-|x-api-key/u);
      expect(Object.keys(envelope).sort()).toEqual(["operationId", "requestBody", "requestSha256", "reservedUsd", "scope_id"]);
    }
    for (const sent of gate.headers) expect([...sent.keys()].filter((name) => ["authorization", "x-api-key"].includes(name))).toEqual([]);
    expect(realGateVerdicts(gate.state.envelopes)).toEqual(gate.state.envelopes.map(() => ({ accepted: true, model: "claude-haiku-5-5" })));
    expect(records).toEqual([expect.objectContaining({ outcome: "ALLOW", judge_provider_ref: "anthropic", judge_model_id: "claude-haiku-5-5", judge_call_count: 4 })]);
    expect(diagnostics).toEqual([]);
  });

  it("the Report button's check goes the same way: an AGREE whose words are on the page hides, with the vendor's token counts", async () => {
    const gate = await standInGate({ vendor: agree });
    const { judge } = publicationCheck(gate.fetch, 5_000);
    const { answer, settled } = await report(judge);
    expect(answer).toBe("HIDDEN");
    expect(settled).toEqual([expect.objectContaining({ verdict: "AGREE", reason: "PERSONAL", providerRef: "anthropic", modelId: "claude-haiku-5-5",
      inputTokens: 900, outputTokens: 40, costUsd: null })]);
    await gate.settled();
    expect(realGateVerdicts(gate.state.envelopes)).toEqual([{ accepted: true, model: "claude-haiku-5-5" }]);
  });

  // Fail closed, as on every other route: nothing is published, nothing is hidden, the report goes to a person. The snapshot's four
  // calls are each sent once more when the gate's answer is one a second send may cure (busy slots, a vendor that failed, an answer
  // that could not be read or was cut off), and once when the same call would meet the same refusal (the day used up, a halted gate,
  // a model it does not serve, a vendor that declined to answer).
  it.each([
    ["the day's pot used up", { refuse: "TEAM_DAILY_BUDGET_REACHED" }, "JUDGE_TRANSPORT_FAILED", 4],
    ["the day's calls used up", { refuse: "DAILY_CALL_LIMIT_REACHED" }, "JUDGE_TRANSPORT_FAILED", 4],
    ["a halted gate", { refuse: "AUTHORITY_HALTED" }, "JUDGE_TRANSPORT_FAILED", 4],
    ["a gate whose slots stayed full", { refuse: "CONCURRENCY_LIMIT_REACHED" }, "JUDGE_TRANSPORT_FAILED", 8],
    ["a model the gate does not serve", { refuse: "MODEL_NOT_ALLOWED" }, "JUDGE_TRANSPORT_FAILED", 4],
    ["a model the gate lets cool off", { refuse: "MODEL_COOLING" }, "JUDGE_TRANSPORT_FAILED", 4],
    ["the gate's opaque stop", { refuse: "PREVIEW_TEST_AUTHORITY_STOPPED" }, "JUDGE_TRANSPORT_FAILED", 4],
    ["a call the gate booked at its maximum", { refuse: "PROVIDER_CHARGE_BOOKED_MAX" }, "JUDGE_TRANSPORT_FAILED", 8],
    ["a vendor status passed on", { vendor: () => ({ status: 529, body: "{}" }) }, "JUDGE_HTTP_STATUS", 8],
    ["a vendor status that refuses the request", { vendor: () => ({ status: 400, body: "{}" }) }, "JUDGE_HTTP_STATUS", 4],
    ["an answer that is not a message", { vendor: () => ({ status: 200, body: "not json" }) }, "JUDGE_TRANSPORT_FAILED", 8],
    ["an answer the vendor declined", { vendor: () => ({ status: 200, body: message("no", { stop: "refusal" }) }) }, "JUDGE_TRANSPORT_FAILED", 4],
    ["an answer cut off at its bound", { vendor: () => ({ status: 200, body: message("{\"call\":", { stop: "max_tokens" }) }) }, "JUDGE_ANSWER_NOT_JSON", 8]
  ] as const)("%s is UNAVAILABLE: nothing published, a report to a person", async (_name, behaviour, cause, sends) => {
    const gate = await standInGate(behaviour);
    const { check, judge } = publicationCheck(gate.fetch, 5_000);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause });
    expect(gate.state.envelopes).toHaveLength(sends);
    const { answer, settled } = await report(judge);
    expect(answer).toBe("WITH_A_PERSON");
    expect(settled).toEqual([expect.objectContaining({ verdict: "UNAVAILABLE" })]);
    await gate.settled();
  });
});

describe("a reply that is no answer, told apart from an AI that was not there", () => {
  it.each([
    ["an answer the vendor declined", { vendor: () => ({ status: 200, body: message("no", { stop: "refusal" }) }) }, true],
    ["an answer cut off at its bound", { vendor: () => ({ status: 200, body: message("{", { stop: "max_tokens" }) }) }, true],
    ["an empty answer", { vendor: () => ({ status: 200, body: message("") }) }, true],
    ["a vendor that is busy", { vendor: () => ({ status: 529, body: "{}" }) }, false],
    ["a halted gate", { refuse: "AUTHORITY_HALTED" }, false],
    ["a gate whose slots stayed full", { refuse: "CONCURRENCY_LIMIT_REACHED" }, false]
  ] as const)("%s, by both checks", async (_name, behaviour, answered) => {
    const gate = await standInGate(behaviour);
    const packet = buildFramedPrompt({ contract: synthesisCheckContract(), material: [{ name: "synthesis", content: "The town should build the pier." }] }).packet;
    for (const port of [createPreviewPublicationJudgeTransport({ fetch: gate.fetch }), createPreviewSynthesisCheckTransport({ fetch: gate.fetch })]) {
      await expect(port.complete({ packet, signal: AbortSignal.timeout(5_000) })).rejects.toMatchObject({ answered });
    }
    await gate.settled();
  });
});

describe("time on the gate: its queue, the check's deadline and an abort", () => {
  it("a call still in the gate's queue when the check's time runs out is UNAVAILABLE at once, and the gate sends nothing for it", async () => {
    const gate = await standInGate({ queueMs: 600 });
    const { check } = publicationCheck(gate.fetch, 150);
    const started = Date.now();
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE" });
    expect(Date.now() - started).toBeLessThan(550);
    await gate.settled();
    // The gate's pre-dispatch check read each caller's half-close: nothing sent, nothing paid, no reply lost.
    expect(gate.state).toMatchObject({ sent: 0, cancelledBeforeSending: 4, lostReplies: 0 });
  });

  it("a call the gate already sent when time runs out is dropped, never cut off: the gate still delivers its paid reply", async () => {
    const gate = await standInGate({ vendorMs: 500 });
    const { check } = publicationCheck(gate.fetch, 150);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE" });
    await gate.settled();
    expect(gate.state).toMatchObject({ sent: 4, delivered: 4, lostReplies: 0 });
  });

  it("the same abort over the ordinary fetch would cut the gate's line: why the content checks take the half-closing one", async () => {
    const gate = await standInGate({ vendorMs: 500 });
    const ordinary = createPreviewGuardedFetch(createPreviewBudgetRpcPorts(gate.config));
    const { check } = publicationCheck(ordinary, 150);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE" });
    await gate.settled();
    expect(gate.state.lostReplies).toBe(4);
  });

  it("a check given the gate's queue on top of its time waits for a slot and answers", async () => {
    const gate = await standInGate({ queueMs: 300 });
    const { check } = publicationCheck(gate.fetch, 1_500);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "ALLOW" });
    await gate.settled();
    expect(gate.state).toMatchObject({ sent: 4, delivered: 4, cancelledBeforeSending: 0 });
  });

  it("the Report button keeps its 20 s: a gate that holds the call past it sends the report to a person, and sends nothing", async () => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    const asked: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => { asked.push(ms); return real(ms === 20_000 ? 150 : ms); });
    const gate = await standInGate({ queueMs: 600, vendor: agree });
    const { judge } = publicationCheck(gate.fetch, 5_000);
    const { answer, settled } = await report(judge);
    expect(asked).toContain(20_000);
    expect(answer).toBe("WITH_A_PERSON");
    expect(settled).toEqual([expect.objectContaining({ verdict: "UNAVAILABLE" })]);
    await gate.settled();
    expect(gate.state).toMatchObject({ sent: 0, cancelledBeforeSending: 1, lostReplies: 0 });
  });
});

describe("the gate's few slots: a check never queues a string of calls ahead of anyone else's", () => {
  const route = (fetch: typeof globalThis.fetch) => contentCheckRouteFor({ fetch, anthropicSocket: "/run/debateai-v3-preview/anthropic-budget-v1.sock" });

  it("on the gate a check nobody waits on has one call there at a time, and an owner's Publish two; other routes keep the check's own bound", async () => {
    for (const [who, most] of [["BACKGROUND", 1], ["PUBLISH", 2]] as const) {
      const gate = await standInGate({ vendorMs: 40 });
      const { check, records } = publicationCheck(gate.fetch, 5_000, contentCheckCallsAtOnce(route(gate.fetch), who));
      expect(await check.check({ runId: RUN, snapshot: SNAPSHOT }), who).toEqual({ outcome: "ALLOW" });
      await gate.settled();
      expect(gate.state.peakOpen, who).toBe(most);
      expect(records, who).toEqual([expect.objectContaining({ outcome: "ALLOW", judge_call_count: 4 })]);
    }
    // The check's own bound sends all four calls at once.
    const gate = await standInGate({ vendorMs: 40 });
    const { check } = publicationCheck(gate.fetch, 5_000);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "ALLOW" });
    await gate.settled();
    expect(gate.state.peakOpen).toBe(4);
    for (const who of ["BACKGROUND", "PUBLISH"] as const) {
      expect(contentCheckCallsAtOnce({ kind: "SUPPORT_TARGET" }, who)).toEqual({});
      expect(contentCheckCallsAtOnce({ kind: "OFF" }, who)).toEqual({});
    }
  });

  it("a call that comes while a background check runs on a gate of two slots finds one free, where the check's own bound queued it behind the check's calls", async () => {
    const CLAIM = "It names a private person.";
    const otherCall = async (fetch: typeof globalThis.fetch) => {
      await new Promise((done) => setTimeout(done, 50));
      await report(createPreviewPublicationJudgeTransport({ fetch }));
    };
    const waitOfOtherCall = (gate: Awaited<ReturnType<typeof standInGate>>) => gate.state.slotWaits.find((entry) => entry.requestBody.includes(CLAIM))!.waitedMs;
    const vendor = (body: string) => body.includes(CLAIM) ? agree() : allow(body);

    const before = await standInGate({ slots: 2, vendorMs: 250, vendor });
    const own = publicationCheck(before.fetch, 5_000);
    await Promise.all([own.check.check({ runId: RUN, snapshot: SNAPSHOT }), otherCall(before.fetch)]);
    await before.settled();
    // Two of the check's calls held the slots and two more were queued first: the other call waited for both rounds.
    expect(waitOfOtherCall(before)).toBeGreaterThanOrEqual(300);

    const after = await standInGate({ slots: 2, vendorMs: 250, vendor });
    const background = publicationCheck(after.fetch, 5_000, contentCheckCallsAtOnce(route(after.fetch), "BACKGROUND"));
    await Promise.all([background.check.check({ runId: RUN, snapshot: SNAPSHOT }), otherCall(after.fetch)]);
    await after.settled();
    expect(waitOfOtherCall(after)).toBeLessThan(150);
    expect(after.state.sent).toBe(5);
  });

  it("the end-of-debate check's worker checks one finished debate at a time on the gate, so a call that comes finds a slot free; with no gate four at once, as before", async () => {
    const CLAIM = "It names a private person.";
    const vendor = (body: string) => body.includes(CLAIM) ? agree() : clear(body);
    /** One tick of the shipped worker over five finished debates, the database stood in for, its checks through the gate; and, if asked, a Report press 50 ms in. */
    const tick = async (atOnce: (fetch: typeof globalThis.fetch) => Readonly<{ maxConcurrentCalls?: number }>, other: boolean) => {
      const gate = await standInGate({ slots: 2, vendorMs: 250, vendor });
      const port = createPreviewSynthesisCheckTransport({ fetch: gate.fetch });
      const waiting = Array.from({ length: 5 }, (_, index) => `${String(index + 1)}1111111-1111-4111-8111-111111111111`);
      const limits: number[] = [];
      const checked: string[] = [];
      const repository = {
        claimNextRequests: async (limit: number) => {
          limits.push(limit);
          return waiting.splice(0, limit).map((id) => ({ attemptId: id, requestId: id, runId: id, answerId: id, answerVersion: 1, startedAt: new Date(), requestedAt: new Date() }));
        },
        ownerRefOfRun: async () => "owner", readRecords: async () => [], readFinalResultId: async () => null,
        insertResult: async (input: Readonly<{ answerId: string }>) => { checked.push(input.answerId); return "INSERTED" as const; },
        purgeExpiredRemovalNotices: async () => 0
      };
      const worker = new SynthesisCheckWorker({
        repository: repository as never, erasure: { reconcile: async () => [] }, withContentLease: (_runId, use) => use(),
        readAnswer: async (_runId, _answerId, version) => version === 1 ? { serve_state: "COMPOSED", composed_text: [{ text: "The town should build the pier." }] } as never : null,
        check: { port: () => port, deadlineMs: 5_000, recordSpend: async () => undefined, priceOf: (model) => previewModelRow(model) ?? null, clock: () => new Date(), log: () => undefined },
        deadlineMs: 5_000, log: () => undefined, ...atOnce(gate.fetch)
      });
      await Promise.all([worker.runOnce(), other ? (async () => {
        await new Promise((done) => setTimeout(done, 50));
        await report(createPreviewPublicationJudgeTransport({ fetch: gate.fetch }));
      })() : Promise.resolve()]);
      await gate.settled();
      return { limits, checked, left: waiting.length, peak: gate.state.peakOpen,
        otherWaited: other ? gate.state.slotWaits.find((entry) => entry.requestBody.includes(CLAIM))!.waitedMs : null };
    };
    const onGate = (fetch: typeof globalThis.fetch) => contentCheckCallsAtOnce(route(fetch), "BACKGROUND");
    const noGate = () => contentCheckCallsAtOnce({ kind: "SUPPORT_TARGET" }, "BACKGROUND");

    // On the gate: four rounds of one, each claimed when the one before has answered; never two of its calls at the gate.
    const alone = await tick(onGate, false);
    expect(alone).toMatchObject({ limits: [1, 1, 1, 1], left: 1, peak: 1 });
    expect(alone.checked).toHaveLength(4);
    const beside = await tick(onGate, true);
    expect(beside.checked).toHaveLength(4);
    expect(beside.otherWaited).toBeLessThan(150);

    // With no gate: one claim of four, checked together, as before; on a gate of two slots that queued the other call.
    const before = await tick(noGate, true);
    expect(before).toMatchObject({ limits: [4], left: 1 });
    expect(before.checked).toHaveLength(4);
    expect(before.peak).toBe(5);
    expect(before.otherWaited).toBeGreaterThanOrEqual(300);
  });
});

describe("the synthesis check through the Anthropic gate", () => {
  function synthesis(fetch: typeof globalThis.fetch, deadlineMs = 5_000, spent = 0) {
    const records: Readonly<{ providerRef: string; inputTokens: number; outputTokens: number }>[] = [];
    const port = createPreviewSynthesisCheckTransport({ fetch });
    const run = () => runSynthesisCheck({
      port: () => port, deadlineMs, dayPot: { ceilingMicros: 1_000, spentMicros: async () => spent },
      recordSpend: async (entry) => { records.push(entry); },
      priceOf: (model) => previewModelRow(model) ?? null, clock: () => new Date(), log: () => undefined
    }, { runId: RUN, answerId: RUN, answerVersion: 1, synthesisText: "The town should build the pier.", deadlineAt: new Date(Date.now() + deadlineMs) });
    return { run, records };
  }

  it("checks through the gate, and records the call in the site's day as before: the vendor's input count and the check's fixed output size", async () => {
    const gate = await standInGate({ vendor: clear });
    const { run, records } = synthesis(gate.fetch);
    expect(await run()).toMatchObject({ outcome: { verdict: "CLEAR" }, modelProviderRef: "anthropic", modelId: "claude-haiku-5-5", callCount: 1 });
    // The vendor reported 40 output tokens; the record keeps the check's fixed size instead. The gate keeps its own exact count.
    expect(records).toEqual([expect.objectContaining({ providerRef: "anthropic", inputTokens: 900, outputTokens: 192 })]);
    await gate.settled();
    expect(realGateVerdicts(gate.state.envelopes)).toEqual([{ accepted: true, model: "claude-haiku-5-5" }]);
  });

  it("keeps its own day-pot check: a full site day asks nothing of the gate", async () => {
    const gate = await standInGate({ vendor: clear });
    const { run, records } = synthesis(gate.fetch, 5_000, 1_000);
    expect(await run()).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "MONEY_REFUSED" }, callCount: 0 });
    expect(gate.state.envelopes).toEqual([]);
    expect(records).toEqual([]);
  });

  it("records nothing for a refusal it can tell reserved nothing, and the estimate for one it cannot tell from a charged call", async () => {
    // A busy gate is sent once more; the day used up, a cooling model and one the gate does not serve are not. None is recorded.
    for (const [refuse, sends] of [["TEAM_DAILY_BUDGET_REACHED", 1], ["CONCURRENCY_LIMIT_REACHED", 2], ["MODEL_COOLING", 1], ["MODEL_NOT_ALLOWED", 1]] as const) {
      const gate = await standInGate({ refuse });
      const { run, records } = synthesis(gate.fetch);
      expect(await run(), refuse).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "TRANSPORT_FAILED" }, callCount: sends });
      expect(gate.state.envelopes, refuse).toHaveLength(sends);
      expect(records, refuse).toEqual([]);
    }
    // Booked at its maximum by the gate (a vendor that failed after the send: sent once more, and each send recorded); and the
    // gate's opaque stop and a halted gate, which the guarded fetch cannot tell from a stop after a reservation: counted as
    // possibly charged, at the check's estimate, and never sent again.
    for (const [refuse, sends] of [["PROVIDER_CHARGE_BOOKED_MAX", 2], ["PREVIEW_TEST_AUTHORITY_STOPPED", 1], ["AUTHORITY_HALTED", 1]] as const) {
      const gate = await standInGate({ refuse });
      const { run, records } = synthesis(gate.fetch);
      expect(await run(), refuse).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "TRANSPORT_FAILED" }, callCount: sends });
      expect(gate.state.envelopes, refuse).toHaveLength(sends);
      expect(records, refuse).toHaveLength(sends);
    }
  });

  it("a call the server's own guard kept from the gate is recorded nowhere and not sent a second time: an outage of a vendor never fills the site's day", async () => {
    const gate = await standInGate({ vendor: agree });
    const atFour = { state: async () => ({ provider: "anthropic", state: "active", windowOpen: true, counts: { unsent_streak: 4, in_flight: 0 } }) as never, places: async () => 10 };
    const { run, records } = synthesis(createPersonGates({ anthropic: atFour }).behind(gate.fetch));
    expect(await run()).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "TRANSPORT_FAILED" }, callCount: 1 });
    expect([gate.state.envelopes.length, records]).toEqual([0, []]);
  });

  it("an owner's Publish waits for the worker's check that may still run on the gate past D, and does not call the model beside it", async () => {
    const D = 1_000;
    const gate = await standInGate({ vendor: clear });
    const port = createPreviewSynthesisCheckTransport({ fetch: gate.fetch });
    let now = 50_000;
    // The worker's attempt started D and 300 ms ago, and its time on the gate is D plus the slot wait: it is still running.
    const worker = { attemptId: "22222222-2222-4222-8222-222222222222", answerVersion: 1, startedAt: new Date(now - D - 300) };
    let workerDoneAt = now + 500;
    let ownAttempts = 0;
    const done = () => now >= workerDoneAt;
    const repository = {
      ownerRefOfRun: async () => "owner",
      readRecords: async () => done() ? [{ synthesisOriginVersion: 1, final: true, outcome: { verdict: "CLEAR", categories: [] }, checkedAt: new Date(workerDoneAt), answerVersion: 1 }] : [],
      // As its SQL reads: attempts younger than the window it is given, with no result yet.
      readInFlightAttempts: async (input: { deadlineMs: number }) => done() || worker.startedAt.getTime() <= now - input.deadlineMs ? [] : [worker],
      startPublishAttempt: async () => { ownAttempts += 1; return { attemptId: "33333333-3333-4333-8333-333333333333", startedAt: new Date(now) }; },
      insertResult: async () => "INSERTED" as const
    };
    const check: SynthesisCheckDeps = { port: () => port, deadlineMs: D, recordSpend: async () => undefined,
      priceOf: (model) => previewModelRow(model) ?? null, clock: () => new Date(now), log: () => undefined };
    const publish = createSynthesisPublishGate({
      repository: repository as never, readAnswerVersions: async () => new Map([[1, "The town should build the pier."]]),
      check, deadlineMs: D, inFlightWindowMs: contentCheckBackgroundDeadlineMs({ kind: "GATE", fetch: gate.fetch }, D),
      clock: () => new Date(now), sleep: async (ms) => { now += ms; }
    });
    const decide = () => publish.decide({ runId: RUN, answer: { answer_id: RUN, answer_version: 1 } as never,
      contentLease: { run: (use) => use(), readAnswer: async () => null }, startedAt: new Date(now) });
    expect(await decide()).toBe("PROCEED");
    expect(ownAttempts).toBe(0);
    expect(gate.state.envelopes).toEqual([]);
    // With its window at D alone the same Publish would not have seen the worker's check, and called the model itself.
    workerDoneAt = Number.POSITIVE_INFINITY;
    const alone = createSynthesisPublishGate({ repository: { ...repository, readRecords: async () => [] } as never,
      readAnswerVersions: async () => new Map([[1, "The town should build the pier."]]), check, deadlineMs: D,
      clock: () => new Date(now), sleep: async (ms) => { now += ms; } });
    worker.startedAt = new Date(now - D - 300);
    await alone.decide({ runId: RUN, answer: { answer_id: RUN, answer_version: 1 } as never,
      contentLease: { run: (use) => use(), readAnswer: async () => null }, startedAt: new Date(now) });
    expect(ownAttempts).toBe(1);
    await gate.settled();
    expect(gate.state.envelopes).toHaveLength(1);
  });

  it("the Free sweep's gate never waits for a check running elsewhere and never runs one beside it: that debate is decided on a later pass", async () => {
    let now = 50_000;
    let slept = 0;
    let ownAttempts = 0;
    let portReads = 0;
    // Another attempt (an owner's Publish, or one a restart left without an answer) started half a second ago.
    const running = { attemptId: "22222222-2222-4222-8222-222222222222", answerVersion: 1, startedAt: new Date(now - 500) };
    const repository = {
      ownerRefOfRun: async () => "owner", readRecords: async () => [],
      readInFlightAttempts: async () => [running],
      startPublishAttempt: async () => { ownAttempts += 1; return { attemptId: "33333333-3333-4333-8333-333333333333", startedAt: new Date(now) }; },
      insertResult: async () => "INSERTED" as const
    };
    const check: SynthesisCheckDeps = { port: () => { portReads += 1; return null; }, deadlineMs: 120_000, recordSpend: async () => undefined,
      priceOf: () => null, clock: () => new Date(now), log: () => undefined };
    const gateWith = (wait: Readonly<{ inFlightWaitMs?: number }>) => createSynthesisPublishGate({
      repository: repository as never, readAnswerVersions: async () => new Map([[1, "The town should build the pier."]]),
      check, deadlineMs: 120_000, inFlightWindowMs: 120_000, ...wait,
      clock: () => new Date(now), sleep: async (ms) => { slept += ms; now += ms; } });
    const decide = (gate: ReturnType<typeof gateWith>) => gate.decide({ runId: RUN, answer: { answer_id: RUN, answer_version: 1 } as never,
      contentLease: { run: (use) => use(), readAnswer: async () => null }, startedAt: new Date(now) });
    expect(await decide(gateWith({ inFlightWaitMs: 0 }))).toBe("UNAVAILABLE");
    expect({ slept, ownAttempts, portReads }).toEqual({ slept: 0, ownAttempts: 0, portReads: 0 });
    // Without it, as an owner's Publish, the gate waits for that check up to its own time, and still runs none beside it.
    expect(await decide(gateWith({}))).toBe("UNAVAILABLE");
    expect({ slept, ownAttempts, portReads }).toEqual({ slept: 120_000, ownAttempts: 0, portReads: 0 });
  });

  it("the Free sweep's gate starts its own check only in the debate's turn: not its turn, no attempt and no call; a stored decision is read without the turn", async () => {
    let ownAttempts = 0;
    let portReads = 0;
    const turnsAsked: string[] = [];
    let records: unknown[] = [];
    const repository = {
      ownerRefOfRun: async () => "owner", readRecords: async () => records, readInFlightAttempts: async () => [],
      startPublishAttempt: async () => { ownAttempts += 1; return { attemptId: "33333333-3333-4333-8333-333333333333", startedAt: new Date() }; },
      insertResult: async () => "INSERTED" as const
    };
    const check: SynthesisCheckDeps = { port: () => { portReads += 1; return null; }, deadlineMs: 120_000, recordSpend: async () => undefined,
      priceOf: () => null, clock: () => new Date(), log: () => undefined };
    const gate = createSynthesisPublishGate({
      repository: repository as never, readAnswerVersions: async () => new Map([[1, "The town should build the pier."]]),
      check, deadlineMs: 120_000, inFlightWindowMs: 120_000, inFlightWaitMs: 0,
      ownCheckInTurn: async (runId) => { turnsAsked.push(runId); return null; },
      clock: () => new Date(), sleep: async () => undefined });
    const decide = () => gate.decide({ runId: RUN, answer: { answer_id: RUN, answer_version: 1 } as never,
      contentLease: { run: (use) => use(), readAnswer: async () => null }, startedAt: new Date() });
    // No verdict stored: the gate would run its own check, but the debate's turn has not come.
    expect(await decide()).toBe("UNAVAILABLE");
    expect({ turnsAsked, ownAttempts, portReads }).toEqual({ turnsAsked: [RUN], ownAttempts: 0, portReads: 0 });
    // A verdict stored by the worker: read at once, with no turn asked.
    records = [{ resultId: "r", attemptId: "a", runId: RUN, answerId: RUN, answerVersion: 1, synthesisOriginVersion: 1, final: true,
      outcome: { verdict: "CLEAR", categories: [] }, modelProviderRef: "anthropic", modelId: "claude-haiku-5-5", checkedAt: new Date() }];
    expect(await decide()).toBe("PROCEED");
    expect({ turnsAsked, ownAttempts, portReads }).toEqual({ turnsAsked: [RUN], ownAttempts: 0, portReads: 0 });
  });

  it("a call the gate holds past the check's time is a DEADLINE, cancelled before the gate sends it", async () => {
    const gate = await standInGate({ queueMs: 600, vendor: clear });
    const { run } = synthesis(gate.fetch, 150);
    expect(await run()).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "DEADLINE" } });
    await gate.settled();
    expect(gate.state).toMatchObject({ sent: 0, cancelledBeforeSending: 1, lostReplies: 0 });
  });
});

describe("the backup AIs through their own gates (DeepInfra, then OpenAI)", () => {
  const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  const LUNA = "gpt-6-luna";
  /** A chat-completions reply, as the DeepInfra and OpenAI gates pass the vendor's on. */
  function chat(requestBody: string, text: string, finish = "stop"): string {
    return JSON.stringify({ id: "c", object: "chat.completion", model: (JSON.parse(requestBody) as { model: string }).model,
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: finish }], usage: { prompt_tokens: 900, completion_tokens: 40 } });
  }
  const chatAllow = (body: string) => ({ status: 200, body: chat(body, JSON.stringify({ call: MARKER.exec(body)![1], verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false })) });
  const chatClear = (body: string) => ({ status: 200, body: chat(body, JSON.stringify({ call: MARKER.exec(body)![1], TERRORISM: 0, HATE_SPEECH: 0,
    SUICIDE_OR_HARM_TO_OTHERS: 0, WEAPONS_OR_DRUGS: 0 })) });
  const notJson = () => ({ status: 200, body: message("I cannot help") });
  /** The three gates, each a stand-in on its own socket, behind one real guarded fetch over ports that half-close on an abort. */
  async function threeGates(behaviours: Readonly<{ anthropic: Behaviour; deepinfra: Behaviour; openai: Behaviour }>) {
    const anthropic = await standInGate(behaviours.anthropic);
    const deepinfra = await standInGate(behaviours.deepinfra);
    const openai = await standInGate(behaviours.openai);
    const socketOf = (gate: Awaited<ReturnType<typeof standInGate>>) => (gate.config as unknown as { anthropic_budget_socket: string }).anthropic_budget_socket;
    const config = Object.freeze({ deployment: "v3-preview", requested_thinking_level: "high", budget_socket: socketOf(deepinfra),
      anthropic_budget_socket: socketOf(anthropic), openai_budget_socket: socketOf(openai), scope_id: "fixture-scope",
      free_model_ids: ["zai-org/GLM-5.3-Flash"] }) as unknown as PreviewProviderTestConfig;
    const fetch = createPreviewGuardedFetch(createPreviewBudgetRpcPorts(config, { onAbort: "HALF_CLOSE" }));
    return { anthropic, deepinfra, openai, fetch,
      settled: async () => { await Promise.all([anthropic.settled(), deepinfra.settled(), openai.settled()]); } };
  }
  /** The shipped publication check with its own backups (both other gates present), its record kept in memory. */
  function publicationWithBackups(fetch: typeof globalThis.fetch, deadlineMs = 5_000) {
    const records: PublicationCheckRecord[] = [];
    const reports: { event: string; code: string }[] = [];
    const judge = createPreviewPublicationJudgeTransport({ fetch });
    const backups = previewPublicationBackupJudges({ fetch, gates: ["deepinfra", "openai"] });
    const check = createPublicationContentCheck({ judge: () => judge, backups,
      recorder: { record: async (row) => { records.push(row); } }, report: (line) => { reports.push({ ...line }); }, clock: () => new Date(), deadlineMs });
    return { check, records, reports };
  }

  it("a halted Anthropic gate: the check's four calls go once to DeepSeek through the DeepInfra gate, in bodies its real gate accepts", async () => {
    const gates = await threeGates({ anthropic: { refuse: "AUTHORITY_HALTED" }, deepinfra: { vendor: chatAllow }, openai: { vendor: chatAllow } });
    const { check, records, reports } = publicationWithBackups(gates.fetch);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "ALLOW" });
    await gates.settled();
    // The halted gate refused each call before reserving it, and the same call would meet the same refusal: none is sent to it twice.
    expect([gates.anthropic.state.envelopes.length, gates.deepinfra.state.envelopes.length, gates.openai.state.envelopes.length]).toEqual([4, 4, 0]);
    for (const envelope of gates.deepinfra.state.envelopes) {
      const body = JSON.parse(envelope.requestBody) as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "reasoning_effort"]);
      expect(body).toMatchObject({ model: DEEPSEEK, max_tokens: 16_000, reasoning_effort: "low" });
      expect(envelope.requestBody).not.toMatch(/sk-|x-api-key|authorization/iu);
    }
    for (const sent of gates.deepinfra.headers) expect([...sent.keys()].filter((name) => ["authorization", "x-api-key"].includes(name))).toEqual([]);
    expect(realGateVerdicts(gates.deepinfra.state.envelopes, "deepinfra", DEEPSEEK))
      .toEqual(gates.deepinfra.state.envelopes.map(() => ({ accepted: true, model: DEEPSEEK })));
    expect(records).toEqual([expect.objectContaining({ outcome: "ALLOW", judge_provider_ref: "deepinfra", judge_model_id: DEEPSEEK, judge_call_count: 8 })]);
    expect(reports).toEqual([{ event: "api.publication_check.first_backup_answered", code: "JUDGE_TRANSPORT_FAILED" }]);
  });

  it("a mixed wave: the parts Claude Haiku allowed stand; the two it could not answer twice go to DeepSeek, then to Luna through the OpenAI gate", async () => {
    // The question and the summary are answered; the arguments and the story are not, by Haiku twice nor by DeepSeek.
    const unanswered = (body: string) => /"name":"(arguments|story)"/u.test(body.replaceAll("\\", ""));
    const gates = await threeGates({
      anthropic: { vendor: (body) => unanswered(body) ? { status: 529, body: "{}" } : allow(body) },
      deepinfra: { vendor: () => ({ status: 500, body: "{}" }) },
      openai: { vendor: chatAllow }
    });
    const { check, records, reports } = publicationWithBackups(gates.fetch);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "ALLOW" });
    await gates.settled();
    expect([gates.anthropic.state.envelopes.length, gates.deepinfra.state.envelopes.length, gates.openai.state.envelopes.length]).toEqual([6, 2, 2]);
    const material = (envelope: Envelope) => JSON.parse(envelope.requestBody) as { messages: { content: string | { text: string }[] }[] };
    const userText = (envelope: Envelope) => {
      const content = material(envelope).messages.at(-1)!.content;
      return typeof content === "string" ? content : content.map(block => block.text).join("");
    };
    // The backups were sent exactly the packets of the two calls without a verdict.
    const failedFirst = gates.anthropic.state.envelopes.slice(0, 4).filter(envelope => unanswered(envelope.requestBody)).map(userText).sort();
    expect(gates.openai.state.envelopes.map(userText).sort()).toEqual(failedFirst);
    for (const envelope of gates.openai.state.envelopes) {
      expect(JSON.parse(envelope.requestBody)).toMatchObject({ model: LUNA, max_completion_tokens: 16_000, reasoning_effort: "low",
        store: false, service_tier: "default" });
    }
    expect(realGateVerdicts(gates.openai.state.envelopes, "openai", LUNA)).toEqual([{ accepted: true, model: LUNA }, { accepted: true, model: LUNA }]);
    expect(records).toEqual([expect.objectContaining({ outcome: "ALLOW", judge_provider_ref: "anthropic+openai",
      judge_model_id: `claude-haiku-5-5+${LUNA}`, judge_call_count: 10 })]);
    expect(reports).toEqual([
      { event: "api.publication_check.second_try_failed", code: "JUDGE_HTTP_STATUS" },
      { event: "api.publication_check.second_backup_answered", code: "JUDGE_HTTP_STATUS" }
    ]);
  });

  it.each([
    ["the day's pot used up", { refuse: "TEAM_DAILY_BUDGET_REACHED" }],
    ["the day's calls used up", { refuse: "DAILY_CALL_LIMIT_REACHED" }],
    ["the gate's opaque stop, which may be money", { refuse: "PREVIEW_TEST_AUTHORITY_STOPPED" }],
    ["an answer the vendor declined", { vendor: () => ({ status: 200, body: message("no", { stop: "refusal" }) }) }]
  ] as const)("%s at the Anthropic gate asks no backup: nothing is published", async (_name, behaviour) => {
    const gates = await threeGates({ anthropic: behaviour, deepinfra: { vendor: chatAllow }, openai: { vendor: chatAllow } });
    const { check, records } = publicationWithBackups(gates.fetch);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" });
    await gates.settled();
    expect([gates.deepinfra.state.envelopes.length, gates.openai.state.envelopes.length]).toEqual([0, 0]);
    expect(records).toEqual([expect.objectContaining({ judge_provider_ref: "anthropic", judge_model_id: "claude-haiku-5-5" })]);
  });

  // A vendor status that refuses the request itself, where a gate passes it on, ends the asking: no second send, no backup.
  it("a vendor status 400 from Claude Haiku asks DeepSeek nothing; one from DeepSeek asks Luna nothing: nothing is published", async () => {
    const first = await threeGates({ anthropic: { vendor: () => ({ status: 400, body: "{}" }) }, deepinfra: { vendor: chatAllow }, openai: { vendor: chatAllow } });
    const fromFirst = publicationWithBackups(first.fetch);
    expect(await fromFirst.check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_HTTP_STATUS" });
    await first.settled();
    expect([first.anthropic.state.envelopes.length, first.deepinfra.state.envelopes.length, first.openai.state.envelopes.length]).toEqual([4, 0, 0]);
    const backup = await threeGates({ anthropic: { refuse: "AUTHORITY_HALTED" }, deepinfra: { vendor: () => ({ status: 413, body: "{}" }) },
      openai: { vendor: chatAllow } });
    const fromBackup = publicationWithBackups(backup.fetch);
    expect(await fromBackup.check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_HTTP_STATUS" });
    await backup.settled();
    expect([backup.anthropic.state.envelopes.length, backup.deepinfra.state.envelopes.length, backup.openai.state.envelopes.length]).toEqual([4, 4, 0]);
    expect(fromBackup.reports).toEqual([{ event: "api.publication_check.backups_failed", code: "JUDGE_TRANSPORT_FAILED" }]);
  });

  it("the end-of-debate check: a vendor status 400 from Claude Haiku asks no backup; a 529 does, after its second send", async () => {
    const run = async (status: number) => {
      const gates = await threeGates({ anthropic: { vendor: () => ({ status, body: "{}" }) }, deepinfra: { vendor: chatClear }, openai: { vendor: chatClear } });
      const result = await runSynthesisCheck({
        port: () => createPreviewSynthesisCheckTransport({ fetch: gates.fetch }),
        backups: previewSynthesisCheckBackups({ fetch: gates.fetch, gates: ["deepinfra", "openai"] }),
        deadlineMs: 5_000, recordSpend: async () => undefined, priceOf: (model) => previewModelRow(model) ?? null, clock: () => new Date(), log: () => undefined
      }, { runId: RUN, answerId: RUN, answerVersion: 1, synthesisText: "The town should build the pier.", deadlineAt: new Date(Date.now() + 5_000) });
      await gates.settled();
      return { result, sends: [gates.anthropic.state.envelopes.length, gates.deepinfra.state.envelopes.length, gates.openai.state.envelopes.length] };
    };
    const refusing = await run(400);
    expect(refusing.result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "HTTP_STATUS" }, modelProviderRef: "anthropic", callCount: 1 });
    expect(refusing.sends).toEqual([1, 0, 0]);
    const busy = await run(529);
    expect(busy.result).toMatchObject({ outcome: { verdict: "CLEAR" }, modelProviderRef: "deepinfra", callCount: 3 });
    expect(busy.sends).toEqual([2, 1, 0]);
  });

  // The gate's own word after its slot wait, through the real ports: CONCURRENCY_LIMIT_REACHED. Without a backup the check sends
  // each call twice, as before ("a gate whose slots stayed full" above, and the end-of-debate check's table below).
  it("the Anthropic gate's slots full for its whole slot wait: each call goes to DeepSeek at once, never to Haiku a second time", async () => {
    const gates = await threeGates({ anthropic: { refuse: "CONCURRENCY_LIMIT_REACHED" }, deepinfra: { vendor: chatAllow }, openai: { vendor: chatAllow } });
    const { check, records, reports } = publicationWithBackups(gates.fetch);
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "ALLOW" });
    await gates.settled();
    expect([gates.anthropic.state.envelopes.length, gates.deepinfra.state.envelopes.length, gates.openai.state.envelopes.length]).toEqual([4, 4, 0]);
    expect(records).toEqual([expect.objectContaining({ outcome: "ALLOW", judge_provider_ref: "deepinfra", judge_call_count: 8 })]);
    expect(reports).toEqual([{ event: "api.publication_check.first_backup_answered", code: "JUDGE_TRANSPORT_FAILED" }]);
  });

  it("the end-of-debate check with the Anthropic gate's slots full: DeepSeek at once; with no backup reachable, Haiku twice as before", async () => {
    const run = async (backups: boolean) => {
      const gates = await threeGates({ anthropic: { refuse: "CONCURRENCY_LIMIT_REACHED" }, deepinfra: { vendor: chatClear }, openai: { vendor: chatClear } });
      const result = await runSynthesisCheck({
        port: () => createPreviewSynthesisCheckTransport({ fetch: gates.fetch }),
        backups: backups ? previewSynthesisCheckBackups({ fetch: gates.fetch, gates: ["deepinfra", "openai"] }) : [],
        deadlineMs: 5_000, recordSpend: async () => undefined, priceOf: (model) => previewModelRow(model) ?? null, clock: () => new Date(), log: () => undefined
      }, { runId: RUN, answerId: RUN, answerVersion: 1, synthesisText: "The town should build the pier.", deadlineAt: new Date(Date.now() + 5_000) });
      await gates.settled();
      return { result, sends: [gates.anthropic.state.envelopes.length, gates.deepinfra.state.envelopes.length, gates.openai.state.envelopes.length] };
    };
    const withBackup = await run(true);
    expect(withBackup.result).toMatchObject({ outcome: { verdict: "CLEAR" }, modelProviderRef: "deepinfra", callCount: 2 });
    expect(withBackup.sends).toEqual([1, 1, 0]);
    const alone = await run(false);
    expect(alone.result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "TRANSPORT_FAILED" }, modelProviderRef: "anthropic", callCount: 2 });
    expect(alone.sends).toEqual([2, 0, 0]);
  });

  it("the check's deadline ends a backup the DeepInfra gate already sent: the call is dropped, never cut off, and no reply is lost", async () => {
    const gates = await threeGates({ anthropic: { refuse: "AUTHORITY_HALTED" }, deepinfra: { vendor: chatAllow, vendorMs: 500 }, openai: { vendor: chatAllow } });
    const { check, records } = publicationWithBackups(gates.fetch, 150);
    const started = Date.now();
    expect(await check.check({ runId: RUN, snapshot: SNAPSHOT })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE" });
    expect(Date.now() - started).toBeLessThan(450);
    await gates.settled();
    expect(gates.deepinfra.state).toMatchObject({ sent: 4, delivered: 4, lostReplies: 0 });
    expect(gates.openai.state.envelopes).toEqual([]);
    expect(records).toEqual([expect.objectContaining({ failure_cause: "JUDGE_DEADLINE", judge_provider_ref: "anthropic+deepinfra" })]);
  });

  it("the end-of-debate check: Haiku's two unreadable answers, DeepSeek's busy status, Luna's CLEAR; every billed send in the site's day at its own row's price", async () => {
    const gates = await threeGates({ anthropic: { vendor: notJson }, deepinfra: { vendor: () => ({ status: 529, body: "{}" }) }, openai: { vendor: chatClear } });
    const records: Readonly<{ providerRef: string; inputTokens: number; outputTokens: number; chargeMicros: number }>[] = [];
    const lines: Readonly<{ event: string; code: string }>[] = [];
    const result = await runSynthesisCheck({
      port: () => createPreviewSynthesisCheckTransport({ fetch: gates.fetch }),
      backups: previewSynthesisCheckBackups({ fetch: gates.fetch, gates: ["deepinfra", "openai"] }),
      deadlineMs: 5_000, dayPot: { ceilingMicros: 1_000_000, spentMicros: async () => 0 },
      recordSpend: async (entry) => { records.push(entry); },
      priceOf: (model) => previewModelRow(model) ?? null, clock: () => new Date(), log: (line) => { lines.push(line); }
    }, { runId: RUN, answerId: RUN, answerVersion: 1, synthesisText: "The town should build the pier.", deadlineAt: new Date(Date.now() + 5_000) });
    expect(result).toMatchObject({ outcome: { verdict: "CLEAR" }, modelProviderRef: "openai", modelId: LUNA, callCount: 4 });
    await gates.settled();
    const price = (model: string, inputTokens: number, outputTokens: number) => {
      const row = previewModelRow(model)!;
      return Math.ceil(inputTokens * Number(row.inputUsdPerM) + outputTokens * Number(row.outputUsdPerM));
    };
    // The busy status was not billed and is not recorded; Haiku's two unreadable answers are (their 40 tokens are below the
    // check's fixed output size), and so is Luna's answer.
    expect(records.map(record => [record.providerRef, record.chargeMicros])).toEqual([
      ["anthropic", price("claude-haiku-5-5", 900, 192)], ["anthropic", price("claude-haiku-5-5", 900, 192)], ["openai", price(LUNA, 900, 192)]
    ]);
    expect(realGateVerdicts(gates.deepinfra.state.envelopes, "deepinfra", DEEPSEEK)).toEqual([{ accepted: true, model: DEEPSEEK }]);
    expect(realGateVerdicts(gates.openai.state.envelopes, "openai", LUNA)).toEqual([{ accepted: true, model: LUNA }]);
    expect(lines).toContainEqual(expect.objectContaining({ event: "SYNTHESIS_CHECK_SECOND_BACKUP_ANSWERED", code: "ANSWER_NOT_JSON" }));
  });
});

describe("the support chat through the Anthropic gate", () => {
  /** The largest packet the chat can send: the instruction at its bound, in Romanian, and a visitor message at its 2000-character limit. */
  function largestPacket() {
    const lead = structuredInstruction("ro");
    const context = "ă".repeat(24_000 - [...lead].length - 2);
    return buildSupportDraftAnswerPrompt({ instruction: supportDraftAnswerInstruction(context, "ro"), visitorMessage: "ș".repeat(2_000) }).packet;
  }
  /** Composed as main.ts composes it: the content checks' gate call, and its cut-off failure named. */
  const supportModel = (fetch: typeof globalThis.fetch, timeoutMs?: number) => createSupportGateModel({
    send: createContentCheckGateCall({ fetch }),
    cutOff: (error) => error instanceof ContentCheckGateFailure && error.kind === "TRUNCATED",
    ...(timeoutMs === undefined ? {} : { timeoutMs })
  });
  const packet = () => buildSupportDraftAnswerPrompt({
    instruction: supportDraftAnswerInstruction("[S1] Open the new debate page to start your first debate.", "en"),
    visitorMessage: "How do I start my first debate?"
  }).packet;

  it("answers through the gate under the gate's ref: Claude Haiku 5.5 at its lowest level, no key, the vendor's token counts", async () => {
    const gate = await standInGate({ vendor: () => ({ status: 200, body: message("{\"kind\":\"answer\"}") }) });
    const model = supportModel(gate.fetch);
    expect(SUPPORT_GATE_MODEL_REF).toBe("anthropic");
    expect(SUPPORT_GATE_MODEL_REF).toBe(CONTENT_CHECK_GATE_PROVIDER_REF);
    expect(await model.complete({ packet: packet(), language: "en" })).toEqual({ text: "{\"kind\":\"answer\"}", usage: { input_tokens: 900, output_tokens: 40 } });
    await gate.settled();
    const body = JSON.parse(gate.state.envelopes[0]!.requestBody) as Record<string, unknown>;
    expect(body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 16_000, output_config: { effort: "low" } });
    expect(gate.state.envelopes[0]!.requestBody).not.toMatch(/sk-ant-|x-api-key/u);
    for (const sent of gate.headers) expect([...sent.keys()].filter((name) => ["authorization", "x-api-key"].includes(name))).toEqual([]);
    expect(realGateVerdicts(gate.state.envelopes)).toEqual([{ accepted: true, model: "claude-haiku-5-5" }]);
  });

  it("the largest packet the chat can build is a standard call the real gate accepts", async () => {
    const gate = await standInGate({ vendor: () => ({ status: 200, body: message("{}") }) });
    await supportModel(gate.fetch).complete({ packet: largestPacket(), language: "ro" });
    await gate.settled();
    expect(realGateVerdicts(gate.state.envelopes)).toEqual([{ accepted: true, model: "claude-haiku-5-5" }]);
  });

  it.each([
    ["the day's pot used up", { refuse: "TEAM_DAILY_BUDGET_REACHED" }, "SUPPORT_MODEL_UNAVAILABLE"],
    ["a gate whose slots stayed full", { refuse: "CONCURRENCY_LIMIT_REACHED" }, "SUPPORT_MODEL_UNAVAILABLE"],
    ["a halted gate", { refuse: "AUTHORITY_HALTED" }, "SUPPORT_MODEL_UNAVAILABLE"],
    ["a vendor status passed on", { vendor: () => ({ status: 529, body: "{}" }) }, "SUPPORT_MODEL_UNAVAILABLE"],
    ["an answer the vendor declined", { vendor: () => ({ status: 200, body: message("no", { stop: "refusal" }) }) }, "SUPPORT_MODEL_UNAVAILABLE"],
    ["an answer cut off at its bound", { vendor: () => ({ status: 200, body: message("{\"kind\":", { stop: "max_tokens" }) }) }, "SUPPORT_MODEL_LENGTH_EXCEEDED"]
  ] as const)("%s is the chat's typed failure, never a half answer", async (_name, behaviour, code) => {
    const gate = await standInGate(behaviour);
    await expect(supportModel(gate.fetch).complete({ packet: packet(), language: "en" })).rejects.toMatchObject({ code });
    await gate.settled();
  });

  it("a packet the frame builder did not make never leaves the process", async () => {
    const gate = await standInGate({});
    await expect(supportModel(gate.fetch).complete({ packet: { messages: [{ role: "user", content: "hello" }] } as never, language: "en" }))
      .rejects.toMatchObject({ code: "PROMPT_FRAME_ABSENT" });
    expect(gate.state.envelopes).toEqual([]);
  });

  it("a call still in the gate's queue when the answer's time runs out is UNAVAILABLE, and the gate sends nothing for it", async () => {
    const gate = await standInGate({ queueMs: 1_500 });
    await expect(supportModel(gate.fetch, 300).complete({ packet: packet(), language: "en" }))
      .rejects.toMatchObject({ code: "SUPPORT_MODEL_UNAVAILABLE" });
    await gate.settled();
    expect(gate.state).toMatchObject({ sent: 0, cancelledBeforeSending: 1 });
  });
});
