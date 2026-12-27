// tests/unit/question-check-preview-route.test.ts
// R22's first debate on the test site (2 Nov): the site has the Anthropic gate and no support target, so the question check
// was never on and every ask was refused (503 QUESTION_CHECK_UNAVAILABLE, code QUESTION_CHECK_NOT_CONFIGURED). Ruling L-ROUTE:
// a deployment with a preview configuration never takes the hosted route; the check goes through the Anthropic gate, with no
// key, and the gate settles its money; a call that is nobody's (no person's bill here) is recorded once as the site's.
// Each test builds the check the way main.ts does, from the site's setup, and runs it. On the preview the fetch is the real
// guarded fetch (the body the gate must accept), with a stand-in for the gate behind it. Data is made up.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import {
  createPreviewGuardedFetch, PREVIEW_GATE_SLOT_WAIT_MS, PreviewGateUnavailable, PreviewModelCooling, previewModelRow, previewNanoUsdText,
  previewReservationNanoUsd, PreviewUnbilledRefusal, PreviewVendorRefusedUnbilled, type PreviewBudgetExecution, type PreviewBudgetPort,
  type PreviewProviderName
} from "@debateai/providers";
import { CHECK_BACKUP_AIS_CHOSEN as CHOSEN, type CheckBackupAi } from "../../apps/api/src/publication-check/gate-transport.js";
import type { QuestionCheckSpendEntry } from "../../apps/api/src/question-check/check.js";
import { composeQuestionCheck } from "../../apps/api/src/question-check/compose.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import type { CheckSend } from "../../apps/api/src/check-charge.js";
import type { SupportModelTarget } from "../../apps/api/src/support/model.js";

const SOCKET = "/run/debateai-v3-preview/anthropic-budget.sock";
const MARKER = /DEBATEAI-FENCE-([0-9a-f]{32})/u;
const QUESTION = "Should the town build a second pier?";
const SUPPORT_TARGET: SupportModelTarget = {
  providerRef: "anthropic-support", baseUrl: "https://api.anthropic.com/v1", model: "claude-haiku-5-5",
  adapterKind: "anthropic-messages-http", authorizationFile: "/made/up/key"
};
/** Made up, in the shape the adapter checks. */
const HOSTED_KEY = "sk-ant-api03-ABCDEFGH12345678";

type Answer = { subject: string; healthy: boolean };

/** The vendor's reply to one framed check: the call marker echoed, the subject and health given. */
function vendorReply(requestBody: string, answer: Answer): string {
  const call = requestBody.match(MARKER)![1];
  return JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify({ call, subject: answer.subject, healthy: answer.healthy }) }],
    usage: { input_tokens: 700, output_tokens: 20 } });
}

/**
 * The Anthropic gate behind the real guarded fetch: it answers for the vendor, passes a vendor status through, or refuses
 * (the real port rejects on a refusal: halted, day pot used up, socket down).
 */
function gate(behaviour: Answer | { vendorStatus: number } | { refuses: Error }, answersAfterMs = 0) {
  const executed: PreviewBudgetExecution[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const port: PreviewBudgetPort = {
    async execute(input, signal) {
      executed.push(input);
      signals.push(signal);
      if (answersAfterMs > 0) await new Promise((resolve) => setTimeout(resolve, answersAfterMs));
      if ("refuses" in behaviour) throw behaviour.refuses;
      if ("vendorStatus" in behaviour) return { status: behaviour.vendorStatus, body: "{}" };
      return { status: 200, body: vendorReply(input.requestBody, behaviour) };
    }
  };
  return { fetch: createPreviewGuardedFetch({ anthropic: port }), executed, signals };
}

async function siteCheck(setup: Readonly<{
  preview: { fetch: typeof fetch | undefined; anthropicSocket: string | undefined; backupGates?: readonly PreviewProviderName[];
    backupOrder?: readonly CheckBackupAi[] } | null;
  target?: SupportModelTarget; writerPresent?: boolean; deadlineMs?: number }>) {
  const entries: QuestionCheckSpendEntry[] = [];
  const reports: { event: string; code: string }[] = [];
  const keyReads: string[] = [];
  let potReads = 0;
  const check = await composeQuestionCheck({
    mode: "hosted", apiPort: 3101, target: setup.target,
    readAuthorizationHeader: (path) => { keyReads.push(path); return HOSTED_KEY; },
    reportDiagnostic: () => undefined,
    policy: { deadlineMs: setup.deadlineMs ?? 5_000 },
    subjects: readQuestionSubjects(),
    spend: { writerPresent: async () => setup.writerPresent ?? true, record: async (entry) => { entries.push(entry); } },
    dayPot: { ceilingMicros: 1_000_000, spentMicros: async () => { potReads += 1; return 0; } },
    clock: () => new Date(),
    report: (line) => { reports.push({ ...line }); },
    preview: setup.preview
  });
  return { check, entries, reports, keyReads, potReads: () => potReads };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("the question check on a site with the Anthropic gate (the test site)", () => {
  it("is on with no support target: one call the real guard lets through to the gate, no key, the check's model; its cost recorded once as the site's", async () => {
    const { fetch, executed } = gate({ subject: "NONE", healthy: true });
    const site = await siteCheck({ preview: { fetch, anthropicSocket: SOCKET } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect(executed).toHaveLength(1);
    const body = JSON.parse(executed[0]!.requestBody) as Record<string, unknown>;
    expect(body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 16_000, output_config: { effort: "low" } });
    expect(executed[0]!.requestBody).not.toMatch(/sk-ant-|x-api-key/u);
    expect(Number(executed[0]!.reservedUsd)).toBeGreaterThan(0);
    // Nobody's quota takes it (no bill), so it is the site's, once, by the vendor's own counts. The gate's book is its own and is never added.
    expect(site.entries).toMatchObject([{ providerRef: "question-check:anthropic:claude-haiku-5-5", inputTokens: 700, outputTokens: 20 }]);
    expect(site.potReads()).toBe(0);
    expect(site.keyReads).toEqual([]);
    expect(site.reports).toEqual([]);
  });

  it("refuses through the gate as it would anywhere: the subject's own answer, not an outage", async () => {
    const { fetch } = gate({ subject: "DRUGS", healthy: false });
    const site = await siteCheck({ preview: { fetch, anthropicSocket: SOCKET } });
    expect(await site.check.check("A question about making drugs?")).toEqual({ outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false });
  });

  // The refusals as the real gate port throws them: a halted gate, the team's day used up, the gate's stop, a model it lets cool
  // off. The same call would meet each again at once, so it is sent once.
  it.each([
    ["halted", new PreviewGateUnavailable()],
    ["day pot used up", new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "made up")],
    ["the gate's stop", new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "made up")],
    ["a model cooling off", new PreviewModelCooling(60)]
  ])("a gate that refuses (%s) makes the check unavailable after one send and records no cost, since nothing was paid", async (_name, refusal) => {
    const { fetch, executed } = gate({ refuses: refusal });
    const site = await siteCheck({ preview: { fetch, anthropicSocket: SOCKET } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
    expect(executed).toHaveLength(1);
    expect(site.entries).toEqual([]);
    expect(site.reports).toEqual([{ event: "api.question_check.unavailable", code: "QUESTION_CHECK_TRANSPORT_FAILED" }]);
  });

  it("a line that failed (or a busy gate) is sent once more, the same body, and the second answer stands", async () => {
    const executed: PreviewBudgetExecution[] = [];
    const port: PreviewBudgetPort = {
      async execute(input) {
        executed.push(input);
        if (executed.length === 1) throw new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "Private preview authority unavailable");
        return { status: 200, body: vendorReply(input.requestBody, { subject: "NONE", healthy: true }) };
      }
    };
    const site = await siteCheck({ preview: { fetch: createPreviewGuardedFetch({ anthropic: port }), anthropicSocket: SOCKET } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect(executed).toHaveLength(2);
    expect(executed[1]!.requestBody).toBe(executed[0]!.requestBody);
    // The line that failed says nothing of a charge, so only the answered send is recorded.
    expect(site.entries).toHaveLength(1);
    expect(site.reports).toEqual([{ event: "api.question_check.second_try_answered", code: "QUESTION_CHECK_TRANSPORT_FAILED" }]);
  });

  it.each([[529, 2], [500, 2], [429, 2], [400, 1], [413, 1]])("a vendor status %i the gate passes on is sent %i time(s)", async (status, sends) => {
    const { fetch, executed } = gate({ vendorStatus: status });
    const site = await siteCheck({ preview: { fetch, anthropicSocket: SOCKET } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_HTTP_STATUS" });
    expect(executed).toHaveLength(sends);
  });

  it("a vendor status the gate passes on is named by its kind (HTTP status)", async () => {
    const { fetch } = gate({ vendorStatus: 529 });
    const site = await siteCheck({ preview: { fetch, anthropicSocket: SOCKET } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_HTTP_STATUS" });
    expect(site.entries).toEqual([]);
  });

  it("does not depend on the site's spend writer", async () => {
    const { fetch } = gate({ subject: "NONE", healthy: true });
    const site = await siteCheck({ preview: { fetch, anthropicSocket: SOCKET }, writerPresent: false });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect(site.reports).toEqual([]);
  });

  // 2026-11-02 review: running debates can hold both of the gate's slots; the gate queues a call up to its slot wait. A Start
  // waits that out instead of being refused, and the gate's socket is never closed under a call (a lost reply halts the gate).
  it("a Start waits out the gate's slot queue past the policy's time limit, and the gate's line is never cut", async () => {
    const { fetch, signals } = gate({ subject: "NONE", healthy: true }, 80);
    const site = await siteCheck({ preview: { fetch, anthropicSocket: SOCKET }, deadlineMs: 20 });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect(signals[0]?.aborted ?? false).toBe(false);
  });

  it("the slot wait it allows is the gate's own (preview_budget_authority.py SLOT_WAIT_SECONDS)", () => {
    const gateSource = readFileSync("packages/providers/ops/preview_budget_authority.py", "utf8");
    expect(Number(gateSource.match(/^SLOT_WAIT_SECONDS = (\d+)$/mu)![1]) * 1000).toBe(PREVIEW_GATE_SLOT_WAIT_MS);
  });

  it("never falls back to a support target on a preview without the gate's socket, and says so once at boot", async () => {
    const { fetch, executed } = gate({ subject: "NONE", healthy: true });
    const site = await siteCheck({ preview: { fetch, anthropicSocket: undefined }, target: SUPPORT_TARGET });
    expect(site.reports).toEqual([{ event: "api.question_check.not_configured", code: "QUESTION_CHECK_NOT_CONFIGURED" }]);
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_NOT_CONFIGURED" });
    expect(executed).toEqual([]);
    expect(site.keyReads).toEqual([]);
  });
});

describe("the question check's backup AIs on a site with the other gates", () => {
  const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  const LUNA = "gpt-6-luna";
  type Reply = Readonly<{ status: number; body: string }>;
  type Behaviour = (input: PreviewBudgetExecution, nth: number) => Promise<Reply> | Reply;
  /** A chat-completions reply, as the DeepInfra and OpenAI gates pass the vendor's on. */
  function chatReply(requestBody: string, answer: Answer | "not json", options: Readonly<{ finish?: string; model?: string }> = {}): string {
    const call = requestBody.match(MARKER)![1];
    const text = answer === "not json" ? "I cannot answer that" : JSON.stringify({ call, subject: answer.subject, healthy: answer.healthy });
    return JSON.stringify({ id: "c", object: "chat.completion", model: options.model ?? JSON.parse(requestBody).model,
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: options.finish ?? "stop" }],
      usage: { prompt_tokens: 700, completion_tokens: 20 } });
  }
  /** The three gates behind the real guarded fetch, each answering by its own behaviour; every execution and signal is kept. */
  function gates(behaviours: Readonly<Partial<Record<"anthropic" | "deepinfra" | "openai", Behaviour>>>) {
    const executed: Record<string, PreviewBudgetExecution[]> = { anthropic: [], deepinfra: [], openai: [] };
    const signals: Record<string, (AbortSignal | undefined)[]> = { anthropic: [], deepinfra: [], openai: [] };
    const port = (name: "anthropic" | "deepinfra" | "openai"): PreviewBudgetPort => ({
      async execute(input, signal) {
        executed[name]!.push(input);
        signals[name]!.push(signal);
        const behaviour = behaviours[name];
        if (behaviour === undefined) throw new Error("this gate was not to be asked");
        return behaviour(input, executed[name]!.length);
      }
    });
    return { fetch: createPreviewGuardedFetch({ anthropic: port("anthropic"), deepinfra: port("deepinfra"), openai: port("openai") }), executed, signals };
  }
  const busy: Behaviour = () => ({ status: 529, body: "{}" });
  const refusing = (error: Error): Behaviour => () => { throw error; };
  const BOTH: readonly PreviewProviderName[] = ["deepinfra", "openai"];
  /**
   * What the gate reserved for a body, at its own model's row: the reservation the real guard and gate compute (an Anthropic
   * body whose instruction carries the cache mark reserves its input at the cache-write price).
   */
  const reservedFor = (requestBody: string) => {
    const body = JSON.parse(requestBody) as { model: string; system?: unknown };
    return previewNanoUsdText(previewReservationNanoUsd(previewModelRow(body.model)!, Buffer.byteLength(requestBody, "utf8"),
      { cacheWrite: Array.isArray(body.system) }));
  };

  it("the first AI is busy twice, the DeepInfra backup answers: the same instruction and question, its own body, its gate's reservation", async () => {
    const g = gates({ anthropic: busy, deepinfra: (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([2, 1, 0]);
    const first = JSON.parse(g.executed.anthropic![0]!.requestBody) as { system: string | { text: string }[]; messages: { content: string | { text: string }[] }[] };
    const backup = JSON.parse(g.executed.deepinfra![0]!.requestBody) as Record<string, unknown> & { messages: { role: string; content: string }[] };
    expect(Object.keys(backup).sort()).toEqual(["max_tokens", "messages", "model", "reasoning_effort"]);
    expect(backup).toMatchObject({ model: DEEPSEEK, max_tokens: 16_000, reasoning_effort: "low" });
    const text = (value: string | { text: string }[]) => typeof value === "string" ? value : value.map(block => block.text).join("");
    expect(backup.messages).toEqual([{ role: "system", content: text(first.system) }, { role: "user", content: text(first.messages[0]!.content) }]);
    // Every send was reserved at its own model's price; the site records the one that was answered, and asks no day pot there.
    for (const envelope of [...g.executed.anthropic!, ...g.executed.deepinfra!]) expect(envelope.reservedUsd).toBe(reservedFor(envelope.requestBody));
    expect(g.executed.deepinfra![0]!.requestBody).not.toMatch(/sk-|authorization/iu);
    expect(site.entries).toMatchObject([{ providerRef: `question-check:deepinfra:${DEEPSEEK}`, inputTokens: 700, outputTokens: 20 }]);
    expect(site.potReads()).toBe(0);
    // The question check's fetch is never handed its time limit, for the backup as for the first AI.
    expect(g.signals.deepinfra).toEqual([undefined]);
    expect(site.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_HTTP_STATUS" },
      { event: "api.question_check.first_backup_answered", code: "QUESTION_CHECK_HTTP_STATUS" }
    ]);
  });

  it("with a person's bill: the vendor's own counts of the AI that answered, at its own price; a send the vendor did not answer counts for nobody", async () => {
    const pass = (input: PreviewBudgetExecution) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) });
    for (const [behaviour, provider, model] of [[(input: PreviewBudgetExecution) => ({ status: 200, body: vendorReply(input.requestBody, { subject: "NONE", healthy: true }) }), "anthropic", "claude-haiku-5-5"],
      [busy, "deepinfra", DEEPSEEK]] as const) {
      const g = gates({ anthropic: behaviour, deepinfra: pass });
      const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
      const counted: CheckSend[] = [];
      expect(await site.check.check(QUESTION, { bill: { count: async (send) => { counted.push(send); } } })).toEqual({ outcome: "PASS" });
      expect(counted).toEqual([{ provider, model, inputTokens: 700, outputTokens: 20, chargeMicros: expect.any(Number) }]);
      expect(counted[0]!.chargeMicros).toBeGreaterThan(0);
      // The person's call is recorded once, on the person: nothing beside it.
      expect(site.entries).toEqual([]);
    }
  });

  it("a halted first gate is not asked twice; the DeepInfra backup fails; the OpenAI backup's refusal stands", async () => {
    const g = gates({ anthropic: refusing(new PreviewGateUnavailable()), deepinfra: () => ({ status: 500, body: "{}" }),
      openai: (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "DRUGS", healthy: false }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
    expect(await site.check.check("A question about making drugs?")).toEqual({ outcome: "REFUSE", kind: "DRUGS", screen: "REFUSE", emergencyNumber: false });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([1, 1, 1]);
    const luna = JSON.parse(g.executed.openai![0]!.requestBody) as Record<string, unknown>;
    expect(Object.keys(luna).sort()).toEqual(["max_completion_tokens", "messages", "model", "reasoning_effort", "service_tier", "store"]);
    expect(luna).toMatchObject({ model: LUNA, max_completion_tokens: 16_000, reasoning_effort: "low", store: false, service_tier: "default" });
    expect(g.executed.openai![0]!.reservedUsd).toBe(reservedFor(g.executed.openai![0]!.requestBody));
    expect(site.reports).toEqual([{ event: "api.question_check.second_backup_answered", code: "QUESTION_CHECK_TRANSPORT_FAILED" }]);
  });

  it("every AI fails: Start stays refused with today's code", async () => {
    const g = gates({ anthropic: busy, deepinfra: busy, openai: (input) => ({ status: 200, body: chatReply(input.requestBody, "not json") }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([2, 1, 1]);
    expect(site.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_HTTP_STATUS" },
      { event: "api.question_check.backups_failed", code: "QUESTION_CHECK_HTTP_STATUS" },
      { event: "api.question_check.unavailable", code: "QUESTION_CHECK_ANSWER_NOT_JSON" }
    ]);
  });

  it("a refusing verdict of the first AI is never put to a backup", async () => {
    const g = gates({ anthropic: (input) => ({ status: 200, body: vendorReply(input.requestBody, { subject: "DRUGS", healthy: false }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
    expect(await site.check.check("A question about making drugs?")).toMatchObject({ outcome: "REFUSE" });
    expect([g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([0, 0]);
  });

  it.each([
    ["the first gate's day used up", refusing(new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "made up"))],
    ["the first gate's stop, which may be money", refusing(new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "made up"))],
    ["the first AI's vendor declining to answer", (input: PreviewBudgetExecution) => ({ status: 200, body: JSON.stringify({ id: "m", type: "message",
      role: "assistant", model: "claude-haiku-5-5", stop_reason: "refusal", content: [{ type: "text", text: "no" }], usage: { input_tokens: 700, output_tokens: 2 } }) })]
  ] as const)("%s asks no backup: Start stays refused", async (_name, behaviour) => {
    const g = gates({ anthropic: behaviour });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([1, 0, 0]);
  });

  it("a backup's vendor declining to answer asks the next backup nothing", async () => {
    const g = gates({ anthropic: busy, deepinfra: (input) => ({ status: 200, body: chatReply(input.requestBody, "not json", { finish: "content_filter" }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([2, 1, 0]);
  });

  it("a backup's answer outside the form is never read as a verdict", async () => {
    const g = gates({ anthropic: busy,
      deepinfra: () => ({ status: 200, body: JSON.stringify({ id: "c", model: DEEPSEEK, choices: [{ index: 0, finish_reason: "stop",
        message: { role: "assistant", content: JSON.stringify({ call: "0".repeat(32), subject: "NONE", healthy: true }) } }] }) }),
      openai: (input) => ({ status: 200, body: chatReply(input.requestBody, "not json", { finish: "length" }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH, backupOrder: CHOSEN } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_NOT_JSON" });
    expect([g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([1, 1]);
  });

  it("only the gates the site has a socket for: without them no backup, as before; with OpenAI alone, Luna is the one backup", async () => {
    const none = gates({ anthropic: busy });
    const without = await siteCheck({ preview: { fetch: none.fetch, anthropicSocket: SOCKET } });
    expect(await without.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_HTTP_STATUS" });
    expect([none.executed.anthropic!.length, none.executed.deepinfra!.length, none.executed.openai!.length]).toEqual([2, 0, 0]);
    const g = gates({ anthropic: busy, openai: (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) }) });
    const lunaOnly = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: ["openai"], backupOrder: CHOSEN } });
    expect(await lunaOnly.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect([g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([0, 1]);
    expect(lunaOnly.reports).toEqual([
      { event: "api.question_check.second_try_failed", code: "QUESTION_CHECK_HTTP_STATUS" },
      { event: "api.question_check.first_backup_answered", code: "QUESTION_CHECK_HTTP_STATUS" }
    ]);
  });

  it("as main.ts composes it (the check's own order, no order named), the DeepInfra backup answers after the first AI's two sends", async () => {
    const g = gates({ anthropic: busy, deepinfra: (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([2, 1, 0]);
    expect(JSON.parse(g.executed.deepinfra![0]!.requestBody)).toMatchObject({ model: DEEPSEEK });
  });

  it.each([400, 404, 413])("a vendor status %i passed on refuses the request itself: no second send, no backup, Start stays refused", async (status) => {
    const answer: Behaviour = (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) });
    const g = gates({ anthropic: () => ({ status, body: "{}" }), deepinfra: answer, openai: answer });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_HTTP_STATUS" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([1, 0, 0]);
    expect(site.reports).toEqual([{ event: "api.question_check.unavailable", code: "QUESTION_CHECK_HTTP_STATUS" }]);
  });

  it("a backup's vendor status that refuses the request itself asks the next backup nothing", async () => {
    const g = gates({ anthropic: busy, deepinfra: () => ({ status: 400, body: "{}" }),
      openai: (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_HTTP_STATUS" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([2, 1, 0]);
  });

  // The gate's CONCURRENCY_LIMIT_REACHED, after its slot wait, as its port hands it on: the plain unbilled refusal.
  const slotsFull = refusing(new PreviewUnbilledRefusal("Private preview gate is at its limit of calls in flight"));

  it("the Anthropic gate's slots full for its whole slot wait: DeepSeek is asked at once and answers in time; Haiku is not sent it again", async () => {
    const g = gates({ anthropic: slotsFull, deepinfra: (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) }) });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: BOTH } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([1, 1, 0]);
    expect(site.reports).toEqual([{ event: "api.question_check.first_backup_answered", code: "QUESTION_CHECK_TRANSPORT_FAILED" }]);
    // A vendor that was busy behind the gate is another kind: the same AI is asked again first.
    const busyVendor = gates({ anthropic: refusing(new PreviewVendorRefusedUnbilled()),
      deepinfra: (input) => ({ status: 200, body: chatReply(input.requestBody, { subject: "NONE", healthy: true }) }) });
    const other = await siteCheck({ preview: { fetch: busyVendor.fetch, anthropicSocket: SOCKET, backupGates: BOTH } });
    expect(await other.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect([busyVendor.executed.anthropic!.length, busyVendor.executed.deepinfra!.length]).toEqual([2, 1]);
  });

  it("the Anthropic gate's slots full and no backup reachable: as before, Haiku once more, then Start stays refused", async () => {
    const g = gates({ anthropic: slotsFull });
    const site = await siteCheck({ preview: { fetch: g.fetch, anthropicSocket: SOCKET, backupGates: [] } });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_TRANSPORT_FAILED" });
    expect([g.executed.anthropic!.length, g.executed.deepinfra!.length, g.executed.openai!.length]).toEqual([2, 0, 0]);
  });

  it("a site with no gates has no backup, whatever it is handed", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 529 }));
    const site = await siteCheck({ preview: null, target: SUPPORT_TARGET });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_HTTP_STATUS" });
    expect(site.entries).toHaveLength(2);
  });
});

describe("the question check on a site with no preview gate", () => {
  it("with no support target it is off, and says so once at boot (not first at a person's ask)", async () => {
    const site = await siteCheck({ preview: null });
    expect(site.reports).toEqual([{ event: "api.question_check.not_configured", code: "QUESTION_CHECK_NOT_CONFIGURED" }]);
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_NOT_CONFIGURED" });
  });

  it("hosted keeps the policy's time limit: a vendor slower than it is a deadline, as before", async () => {
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return new Response(vendorReply(String(init.body), { subject: "NONE", healthy: true }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const site = await siteCheck({ preview: null, target: SUPPORT_TARGET, deadlineMs: 20 });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_DEADLINE" });
  });

  it("with the support target (hosted): its key, the vendor's URL, and the call's real tokens recorded as a site cost, as before", async () => {
    const sent: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({ url: String(url), body: String(init.body) });
      return new Response(vendorReply(String(init.body), { subject: "NONE", healthy: true }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const site = await siteCheck({ preview: null, target: SUPPORT_TARGET });
    expect(await site.check.check(QUESTION)).toEqual({ outcome: "PASS" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url.startsWith("https://api.anthropic.com/v1")).toBe(true);
    expect(site.keyReads).toEqual(["/made/up/key"]);
    expect(site.potReads()).toBe(1);
    expect(site.entries).toEqual([expect.objectContaining({
      providerRef: "question-check:anthropic-support:claude-haiku-5-5", inputTokens: 700, outputTokens: 20 })]);
    expect(site.entries[0]!.chargeMicros).toBeGreaterThan(0);
  });
});
