/**
 * The prompt-cache members (packages/providers/src/prompt-cache.ts): GLM's cache key on DeepInfra, and OpenAI's explicit
 * cache mode, with or without a breakpoint after the instruction and safety frame, for GPT-6 Luna on NanoGPT. A member
 * goes out only for a row whose switch is on and only once the preview setting says that row's gate takes
 * the members; without that, every body is today's byte for byte, so the app works with the gate installed before. The
 * member never changes the prompt's record, the request's fingerprint, the model's words or the call's charge.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chargeableUsage, settledChargeForUsage } from "@debateai/budget";
import {
  ANTHROPIC_DOSSIER_FIRST_SYSTEM, AnthropicMessagesProviderGateway, OpenAICompatibleProviderGateway, PREVIEW_MODEL_ROWS, PREVIEW_PROMPT_CACHE_FORMS, PROMPT_CACHE_KEY_HEX_CHARS,
  PreviewAuthorityStoppedWhileActive, buildFramedPrompt, buildFramedRepairPrompt, createPreviewBudgetRpcPort, createPreviewGuardedFetch,
  parsePreviewEnvironmentConfig, parsePreviewProviderTestConfig, previewCacheMembersRefusedLine,
  previewModelRow, previewNanoUsdText, previewPromptCacheFormFits, previewReservationNanoUsd, previewTargetGatewayControls,
  promptCacheKeyOf, promptCacheMarkedMessages, promptCacheMembersRemoved, promptCacheVariants, reportedCacheWriteTokens, schemaFailureLocator,
  sharedFirstChatMessages, type CallPromptRecordInput, type PreviewBudgetExecution, type PreviewGateRemaining, type PreviewPromptCacheForm,
  type PreviewProviderName, type PromptPacket, type ProviderCallRequest
} from "@debateai/providers";

// The bodies of every reviewed row, whoever the Provider Register lists (tests/unit/register-at-the-call.test.ts).
vi.mock("../../packages/providers/src/register-companies.js", async (original) => ({ ...await original<object>(), previewRowMayBeAsked: () => true }));

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const LUNA = "openai/gpt-6-luna";
/**
 * The shared file's bodies by gate address. Its Amazon Bedrock bodies are the gate program's alone (the gate still holds that
 * profile); the app has no Amazon route, so its guarded fetch refuses them.
 */
const URLS: Readonly<Record<string, string>> = Object.freeze({
  deepinfra: "https://api.deepinfra.com/v1/openai/chat/completions",
  nanogpt: "https://api.nano-gpt.com/api/v1/chat/completions",
  bedrock: "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/chat/completions"
});
const SOCKETS = { deployment: "v3-preview", requested_thinking_level: "high", budget_socket: "/run/debateai-v3-preview/provider-budget.sock",
  scope_id: "preview-fixture", nanogpt_budget_socket: "/run/debateai-v3-preview/nanogpt-budget-v1.sock" };
const ROSTERS = { free_model_ids: [GLM, LUNA], premium_model_ids: [GLM, DEEPSEEK, LUNA] };
const parse = (value: unknown) => parsePreviewProviderTestConfig(JSON.stringify(value))!;

const fixture = JSON.parse(readFileSync(new URL("./fixtures/prompt-cache-bodies.json", import.meta.url), "utf8")) as {
  schema: string; sent: { name: string; provider: string; body: string; reservedUsd: string }[];
  refused: { name: string; provider: string; body: string }[] };

const CONTRACT = { contractId: "fixture.prompt-cache.v1", instruction: "Answer the synthetic question in one JSON object.",
  answerForm: "Return {statement}." };
function framed(question = "Synthetic question; no personal data.", contract = CONTRACT) {
  return buildFramedPrompt({ contract, material: [{ name: "question_line", content: question }] });
}
const STATEMENT = "{\"statement\":\"A synthetic answer.\"}";

function request(change: Partial<ProviderCallRequest> = {}): ProviderCallRequest {
  const prompt = framed();
  return { runId: "run:synthetic", subjectItemId: "node:synthetic", callSiteKey: "JUDGE:critic:node-1", role: "JUDGE", lane: "served",
    bound: { maxAttempts: 2, tokenCeiling: 512, deadlineMs: 5_000 }, contractHash: "contract:synthetic", providerRef: "preview:fixture-a",
    packet: prompt.packet,
    classifyContent: (content) => content === STATEMENT ? { parseStatus: "PARSED", parseError: null }
      : { parseStatus: "PARSE_FAILED", parseError: "synthetic" },
    buildRepairPacket: (rejected) => buildFramedRepairPrompt(prompt, schemaFailureLocator(rejected)), ...change };
}

type Reply = Readonly<{ content: string; usage?: Readonly<Record<string, unknown>> }>;
/** One reviewed row's gateway behind the guarded fetch, with the preview's own controls for `config`. */
function gateway(model: string, config: ReturnType<typeof parse> | undefined, replies: readonly Reply[] = [{ content: STATEMENT }],
  extra: Readonly<{ promptCache?: PreviewPromptCacheForm }> = {}) {
  const row = previewModelRow(model)!;
  const executions: PreviewBudgetExecution[] = [];
  const prompts: CallPromptRecordInput[] = [];
  const artifacts: { inputHash: string; cacheWriteTokens?: number | null; cacheWriteOneHourTokens?: number | null }[] = [];
  const charged: unknown[] = [];
  const script = [...replies];
  const port = { execute: async (input: PreviewBudgetExecution) => {
    executions.push(input);
    const reply = script.shift() ?? { content: STATEMENT };
    return { status: 200, body: JSON.stringify({ id: "synthetic", model, choices: [{ message: { content: reply.content }, finish_reason: "stop" }],
      usage: reply.usage ?? { prompt_tokens: 10, completion_tokens: 20 } }) };
  } };
  const fetchImplementation = createPreviewGuardedFetch({ deepinfra: port, nanogpt: port });
  const instance = new OpenAICompatibleProviderGateway({ endpoint: row.baseUrl, model, maker: row.maker,
    ...previewTargetGatewayControls(config, { model }), ...extra, fetchImplementation,
    persistRawArtifact: async (artifact) => { artifacts.push(artifact); return artifact.artifactId; },
    persistCallPrompt: async (prompt) => { prompts.push(prompt); },
    appendLedgerEntry: async (entry) => entry.attemptId, assertNoOpenWriteTransaction: () => undefined,
    sleepImplementation: async () => undefined });
  const costEnvelope = { assertCallAllowed: () => undefined, assertUsageReported: () => undefined,
    recordCall: (observed: Readonly<{ usage: unknown }>) => { charged.push(observed.usage); } };
  return { executions, prompts, artifacts, charged, gateway: instance,
    // At the row's own level, as the preview's call policy sends it (the gates take no call without one on these rows).
    call: (change: Partial<ProviderCallRequest> = {}) => instance.call(request({ costEnvelope, thinkingLevel: row.defaultEffort, ...change })) };
}
const bodyOf = (execution: PreviewBudgetExecution) => JSON.parse(execution.requestBody) as Record<string, unknown> & { messages: { role: string; content: unknown }[] };

describe("the switches and the setting", () => {
  it("only GLM's row carries a switch, the cache key; every other row, GPT-6 Luna's included, is off until measured", () => {
    expect(PREVIEW_MODEL_ROWS.filter(row => row.promptCache !== undefined).map(row => [row.model, row.promptCache])).toEqual([[GLM, "key"]]);
    expect(PREVIEW_PROMPT_CACHE_FORMS).toEqual(["key", "explicit", "explicit-after-frame"]);
    expect(PREVIEW_MODEL_ROWS.flatMap(row => PREVIEW_PROMPT_CACHE_FORMS.filter(form => previewPromptCacheFormFits(row.provider, form))
      .map(form => `${row.provider}:${form}`)).filter((item, index, all) => all.indexOf(item) === index))
      .toEqual(["deepinfra:key", "nanogpt:explicit", "nanogpt:explicit-after-frame", "openai:explicit", "openai:explicit-after-frame"]);
    expect(previewPromptCacheFormFits("anthropic", "key")).toBe(false);
  });

  it("reads cache_member_gates in every form of the setting, strictly, and refuses any other shape", () => {
    expect(parse({ ...SOCKETS, ...ROSTERS }).cache_member_gates).toBeUndefined();
    expect(parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["deepinfra", "nanogpt"] }).cache_member_gates).toEqual(["deepinfra", "nanogpt"]);
    const { nanogpt_budget_socket: _n, ...deepinfraOnly } = SOCKETS;
    expect(parse({ ...deepinfraOnly, free_model_ids: [GLM], cache_member_gates: ["deepinfra"] }).cache_member_gates).toEqual(["deepinfra"]);
    // The sockets-only form keeps it in the gate part, as every gate setting.
    expect(parsePreviewEnvironmentConfig(JSON.stringify({ ...SOCKETS, cache_member_gates: ["nanogpt"] }))!.gate.cache_member_gates).toEqual(["nanogpt"]);
    for (const bad of [[], ["anthropic"], ["perplexity"], ["bedrock"], ["deepinfra", "bedrock", "nanogpt"], ["deepinfra", "deepinfra"],
      ["nanogpt", "deepinfra"], "deepinfra", null, [["deepinfra"]], ["DeepInfra"], ["deepinfra", "nanogpt", "nanogpt"]]) {
      expect(() => parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: bad }), JSON.stringify(bad)).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    // A gate with no socket in the setting cannot be said to take anything.
    expect(() => parse({ ...deepinfraOnly, free_model_ids: [GLM], cache_member_gates: ["nanogpt"] })).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
  });

  it("sends a member only for a switched-on row whose gate the setting names", () => {
    const without = parse({ ...SOCKETS, ...ROSTERS });
    const all = parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["deepinfra", "nanogpt"] });
    expect(previewTargetGatewayControls(without, { model: GLM })).not.toHaveProperty("promptCache");
    expect(previewTargetGatewayControls(undefined, { model: GLM })).toEqual({});
    expect(previewTargetGatewayControls(all, { model: GLM })).toMatchObject({ promptCache: "key" });
    expect(previewTargetGatewayControls(parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["nanogpt"] }), { model: GLM })).not.toHaveProperty("promptCache");
    for (const model of [DEEPSEEK, LUNA, "claude-haiku-5-5"]) {
      expect(previewTargetGatewayControls(all, { model }), model).not.toHaveProperty("promptCache");
    }
  });

  it("a gateway takes a form only on a reviewed OpenAI-compatible row whose gate checks it", () => {
    const base = { maker: "Synthetic", persistRawArtifact: async () => "a", appendLedgerEntry: async () => "l", assertNoOpenWriteTransaction: () => undefined };
    const build = (endpoint: string, model: string, promptCache: PreviewPromptCacheForm) =>
      () => new OpenAICompatibleProviderGateway({ ...base, endpoint, model, promptCache });
    expect(build("https://api.deepinfra.com/v1/openai", GLM, "key")).not.toThrow();
    expect(build("https://api.nano-gpt.com/api/v1", LUNA, "explicit-after-frame")).not.toThrow();
    expect(build("https://api.deepinfra.com/v1/openai", GLM, "explicit")).toThrow("PROVIDER_GATEWAY_PROMPT_CACHE_INVALID");
    expect(build("https://api.nano-gpt.com/api/v1", LUNA, "key")).toThrow("PROVIDER_GATEWAY_PROMPT_CACHE_INVALID");
    expect(build("https://relay.example/v1", "synthetic/model", "key")).toThrow("PROVIDER_GATEWAY_PROMPT_CACHE_INVALID");
    expect(() => new OpenAICompatibleProviderGateway({ ...base, endpoint: "https://api.anthropic.com/v1", model: "claude-haiku-5-5",
      adapterKind: "anthropic-messages-http", promptCache: "explicit" })).toThrow("PROVIDER_GATEWAY_PROMPT_CACHE_INVALID");
  });
});

describe("the cache key", () => {
  it("is 32 lowercase hex digits of the instruction and frame: the same for every call of one step, new for a new instruction", () => {
    const one = promptCacheKeyOf(framed("First synthetic question.").packet.messages)!;
    const two = promptCacheKeyOf(framed("A different synthetic question with other words.").packet.messages)!;
    expect(one).toMatch(new RegExp(`^[0-9a-f]{${String(PROMPT_CACHE_KEY_HEX_CHARS)}}$`, "u"));
    // A new fence, canary and material every call: the key does not move.
    expect(two).toBe(one);
    expect(promptCacheKeyOf(framed("x", { ...CONTRACT, instruction: `${CONTRACT.instruction} Be brief.` }).packet.messages)).not.toBe(one);
    expect(promptCacheKeyOf(framed("x", { ...CONTRACT, contractId: "fixture.prompt-cache.v2" }).packet.messages)).not.toBe(one);
    // No framed start, no key.
    expect(promptCacheKeyOf([{ role: "user", content: "x" }])).toBeNull();
    expect(promptCacheKeyOf([{ role: "system", content: "A fixed sentence." }, { role: "user", content: "x" }])).toBeNull();
  });

  it("a debate's words, the run and the person are never in the key", () => {
    const question = "Should the synthetic town close its old bridge?";
    const prompt = framed(question).packet;
    const key = promptCacheKeyOf(prompt.messages)!;
    const sent = promptCacheVariants("key", prompt.messages, prompt.messages)[0]!;
    expect(Object.keys(sent.members)).toEqual(["prompt_cache_key"]);
    expect(sent.messages).toBe(prompt.messages);
    expect(key).not.toContain("bridge");
    expect(JSON.stringify(sent.members)).toBe(JSON.stringify({ prompt_cache_key: key }));
  });
});

describe("the marked system message", () => {
  it("cuts the system text after the instruction and frame: the parts joined are the text byte for byte, the rest unchanged", () => {
    const packet = framed().packet;
    const marked = promptCacheMarkedMessages(packet.messages)!;
    const parts = marked[0]!.content as readonly { type: string; text: string; prompt_cache_breakpoint?: unknown }[];
    expect(parts.map(part => part.text).join("")).toBe(packet.messages[0]!.content);
    expect(parts[0]!.prompt_cache_breakpoint).toEqual({ mode: "explicit" });
    expect(parts[1]).toEqual({ type: "text", text: expect.stringMatching(/^--- PER-CALL MARKERS \(engine\) ---\n/u) });
    expect(marked.slice(1)).toEqual(packet.messages.slice(1));
  });

  it("a call that puts a fixed sentence first sends explicit mode without a mark", () => {
    const packet = buildFramedPrompt({ contract: CONTRACT, material: [{ name: "sources", content: "Synthetic shared sources." },
      { name: "question_line", content: "Synthetic question." }] }).packet;
    const shared = sharedFirstChatMessages(packet.messages, "sources", ANTHROPIC_DOSSIER_FIRST_SYSTEM);
    expect(shared[0]!.content).toBe(ANTHROPIC_DOSSIER_FIRST_SYSTEM);
    expect(promptCacheMarkedMessages(shared)).toBeNull();
    expect(promptCacheVariants("explicit-after-frame", shared, packet.messages).map(variant => variant.members))
      .toEqual([{ prompt_cache_options: { mode: "explicit" } }]);
  });
});

describe("the shared bodies (the gate checks the same file)", () => {
  it("the guarded fetch takes every sent body at exactly its reservation and refuses every near miss", async () => {
    expect(fixture.schema).toBe("prompt-cache-bodies-v1");
    expect(fixture.sent.length).toBeGreaterThanOrEqual(9);
    expect(fixture.refused.length).toBeGreaterThanOrEqual(40);
    const executions: PreviewBudgetExecution[] = [];
    const port = { execute: async (input: PreviewBudgetExecution) => { executions.push(input); return { status: 200, body: "{}" }; } };
    const fetcher = createPreviewGuardedFetch({ deepinfra: port, nanogpt: port });
    const appSent = fixture.sent.filter(sent => sent.provider !== "bedrock");
    for (const sent of appSent) await fetcher(URLS[sent.provider]!, { method: "POST", body: sent.body });
    expect(executions.map(execution => [execution.requestBody, execution.reservedUsd])).toEqual(appSent.map(sent => [sent.body, sent.reservedUsd]));
    // The gate's Amazon Bedrock bodies: the app has no route to that gate, so it refuses each before any reservation.
    const amazonSent = fixture.sent.filter(sent => sent.provider === "bedrock");
    expect(amazonSent.length).toBeGreaterThanOrEqual(2);
    for (const sent of amazonSent) {
      await expect(fetcher(URLS.bedrock!, { method: "POST", body: sent.body }), sent.name).rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    for (const refused of fixture.refused) {
      await expect(fetcher(URLS[refused.provider]!, { method: "POST", body: refused.body }), refused.name)
        .rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    expect(executions).toHaveLength(appSent.length);
  });

  it("the gateway's own bodies have the shared file's key order and reserve as the file says", async () => {
    const config = parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["deepinfra", "nanogpt"] });
    const glm = gateway(GLM, config);
    await glm.call();
    const sentKeys = Object.keys(JSON.parse(fixture.sent[0]!.body));
    expect(Object.keys(bodyOf(glm.executions[0]!))).toEqual(sentKeys);
    const text = glm.executions[0]!.requestBody;
    expect(glm.executions[0]!.reservedUsd).toBe(previewNanoUsdText(previewReservationNanoUsd(previewModelRow(GLM)!, Buffer.byteLength(text))));
    for (const [form, name] of [["explicit", "NanoGPT Luna: explicit mode, no breakpoint"],
      ["explicit-after-frame", "NanoGPT Luna: explicit mode, the system message in two parts, the first marked"]] as const) {
      const luna = gateway(LUNA, config, undefined, { promptCache: form });
      await luna.call({ providerRef: "preview:gpt-6-luna-nanogpt" });
      const expected = JSON.parse(fixture.sent.find(sent => sent.name === name)!.body) as Record<string, unknown> & { messages: { content: unknown }[] };
      const sent = bodyOf(luna.executions[0]!);
      expect(Object.keys(sent), form).toEqual(Object.keys(expected));
      expect(typeof sent.messages[0]!.content, form).toBe(typeof expected.messages[0]!.content);
    }
  });
});

describe("old gate and new app, new gate and old app", () => {
  it("with no gate named in the setting, every body is today's byte for byte", async () => {
    const today = gateway(GLM, parse({ ...SOCKETS, ...ROSTERS }));
    await today.call();
    const sent = bodyOf(today.executions[0]!);
    expect(Object.keys(sent)).toEqual(["model", "max_tokens", "reasoning_effort", "messages"]);
    expect(today.executions[0]!.requestBody).toBe(JSON.stringify({ model: GLM, max_tokens: sent.max_tokens, reasoning_effort: "high", messages: sent.messages }));
    for (const model of [LUNA, DEEPSEEK]) {
      const other = gateway(model, parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["deepinfra", "nanogpt"] }));
      await other.call();
      expect(Object.keys(bodyOf(other.executions[0]!)), model).not.toEqual(expect.arrayContaining(["prompt_cache_key"]));
      expect(Object.keys(bodyOf(other.executions[0]!)), model).not.toEqual(expect.arrayContaining(["prompt_cache_options"]));
    }
  });

  it("the key changes neither the prompt's record nor the request's fingerprint, and every send of a call carries the same key", async () => {
    const config = parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["deepinfra"] });
    const withKey = gateway(GLM, config, [{ content: "not json" }, { content: STATEMENT }]);
    const without = gateway(GLM, parse({ ...SOCKETS, ...ROSTERS }), [{ content: "not json" }, { content: STATEMENT }]);
    const prompt = framed();
    const packet = prompt.packet;
    const buildRepairPacket: ProviderCallRequest["buildRepairPacket"] = (rejected) => buildFramedRepairPrompt(prompt, schemaFailureLocator(rejected));
    await withKey.call({ packet, buildRepairPacket, maxAttemptsThisCall: 2 });
    await without.call({ packet, buildRepairPacket, maxAttemptsThisCall: 2 });
    expect(withKey.executions.length).toBe(2);
    const keys = withKey.executions.map(execution => bodyOf(execution).prompt_cache_key);
    expect(keys).toEqual([promptCacheKeyOf(packet.messages), promptCacheKeyOf(packet.messages)]);
    expect(withKey.prompts.map(prompt => prompt.promptText)).toEqual(without.prompts.map(prompt => prompt.promptText));
    expect(withKey.artifacts.map(artifact => artifact.inputHash)).toEqual(without.artifacts.map(artifact => artifact.inputHash));
    // The bodies differ only by the key.
    expect(withKey.executions.map(execution => { const { prompt_cache_key: _key, ...rest } = bodyOf(execution); return rest; }))
      .toEqual(without.executions.map(bodyOf));
  });

  it("the marked form sends the model the same words in the same order", async () => {
    const config = parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["nanogpt"] });
    const marked = gateway(LUNA, config, undefined, { promptCache: "explicit-after-frame" });
    const plain = gateway(LUNA, parse({ ...SOCKETS, ...ROSTERS }));
    const packet = framed().packet;
    await marked.call({ packet, providerRef: "preview:gpt-6-luna-nanogpt" });
    await plain.call({ packet, providerRef: "preview:gpt-6-luna-nanogpt" });
    const words = (body: ReturnType<typeof bodyOf>) => body.messages.map(message => ({ role: message.role,
      text: typeof message.content === "string" ? message.content : (message.content as { text: string }[]).map(part => part.text).join("") }));
    expect(words(bodyOf(marked.executions[0]!))).toEqual(words(bodyOf(plain.executions[0]!)));
    expect(marked.prompts.map(prompt => prompt.promptText)).toEqual(plain.prompts.map(prompt => prompt.promptText));
  });

  it("a member that would pass the packet cap is left off: the call goes as today rather than being refused", async () => {
    const config = parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["deepinfra"] });
    const packet = framed().packet;
    const probe = gateway(GLM, parse({ ...SOCKETS, ...ROSTERS }));
    await probe.call({ packet });
    const plainBytes = Buffer.byteLength(probe.executions[0]!.requestBody, "utf8");
    // A cap that fits today's body but not the key's 54 more bytes.
    const tight = gateway(GLM, config);
    await tight.call({ packet, packetByteCap: plainBytes + 10 });
    expect(tight.executions[0]!.requestBody).toBe(probe.executions[0]!.requestBody);
    const roomy = gateway(GLM, config);
    await roomy.call({ packet, packetByteCap: plainBytes + 100 });
    expect(Buffer.byteLength(roomy.executions[0]!.requestBody, "utf8") - plainBytes).toBe(54);
    expect(bodyOf(roomy.executions[0]!)).toHaveProperty("prompt_cache_key");
  });
});

describe("the vendor's prompt-cache writes are recorded and the charge is unchanged", () => {
  const nanoWrite = (JSON.parse(String.raw`{"usage": {"prompt_tokens": 5210, "completion_tokens": 5, "total_tokens": 5215, "reasoning_tokens": 0, "completion_tokens_details": {"reasoning_tokens": 0, "audio_tokens": 0, "accepted_prediction_tokens": 0, "rejected_prediction_tokens": 0}, "cache_creation_input_tokens": 5207, "cache_read_input_tokens": 0, "prompt_tokens_details": {"cache_write_tokens": 5207, "cached_tokens": 0, "audio_tokens": 0}, "citation_tokens": 0, "num_search_queries": 0, "input_tokens": 3, "cost": 0.0006536749999999999, "currency": "USD"}}`) as { usage: Record<string, unknown> }).usage;
  const nanoRead = (JSON.parse(String.raw`{"usage": {"prompt_tokens": 5210, "completion_tokens": 5, "total_tokens": 5215, "reasoning_tokens": 0, "completion_tokens_details": {"reasoning_tokens": 0, "audio_tokens": 0, "accepted_prediction_tokens": 0, "rejected_prediction_tokens": 0}, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 5207, "prompt_tokens_details": {"cache_write_tokens": 0, "cached_tokens": 5207, "audio_tokens": 0}, "citation_tokens": 0, "num_search_queries": 0, "input_tokens": 3, "cost": 5.487e-05, "currency": "USD"}}`) as { usage: Record<string, unknown> }).usage;

  it("the gateway records NanoGPT's write and read counts, and hands the charge the vendor's block untouched", async () => {
    const luna = gateway(LUNA, parse({ ...SOCKETS, ...ROSTERS }), [{ content: "not json", usage: nanoWrite }, { content: STATEMENT, usage: nanoRead }]);
    await luna.call({ providerRef: "preview:gpt-6-luna-nanogpt", maxAttemptsThisCall: 2 });
    expect(luna.artifacts.map(artifact => [artifact.cacheWriteTokens, artifact.cacheWriteOneHourTokens])).toEqual([[5207, null], [0, null]]);
    expect(luna.charged).toEqual([nanoWrite, nanoRead]);
  });

  it("reads each vendor's spelling of the write, and its 1-hour part only where the vendor splits it", () => {
    // NanoGPT: both copies (the gate requires them equal), the top one alone, the inner one alone.
    expect(reportedCacheWriteTokens(nanoWrite)).toEqual({ total: 5207, oneHour: null });
    expect(reportedCacheWriteTokens(nanoRead)).toEqual({ total: 0, oneHour: null });
    expect(reportedCacheWriteTokens({ prompt_tokens: 10, cache_creation_input_tokens: 7 })).toEqual({ total: 7, oneHour: null });
    // The OpenAI-shape details alone.
    expect(reportedCacheWriteTokens({ prompt_tokens: 3000, prompt_tokens_details: { cache_write_tokens: 2048, cached_tokens: 0 } }))
      .toEqual({ total: 2048, oneHour: null });
    // Two copies that differ: the larger, as the reasoning count is read.
    expect(reportedCacheWriteTokens({ cache_creation_input_tokens: 5, prompt_tokens_details: { cache_write_tokens: 9 } })).toEqual({ total: 9, oneHour: null });
    // Anthropic's raw block, with its split by lifetime.
    expect(reportedCacheWriteTokens({ input_tokens: 40, output_tokens: 300, cache_creation_input_tokens: 2200, cache_read_input_tokens: 0,
      cache_creation: { ephemeral_5m_input_tokens: 2200, ephemeral_1h_input_tokens: 0 }, service_tier: "standard" })).toEqual({ total: 2200, oneHour: 0 });
    expect(reportedCacheWriteTokens({ cache_creation_input_tokens: 2200, cache_creation: { ephemeral_5m_input_tokens: 1200, ephemeral_1h_input_tokens: 1000 } }))
      .toEqual({ total: 2200, oneHour: 1000 });
    // A split that does not add up to the total says nothing about the hour.
    expect(reportedCacheWriteTokens({ cache_creation_input_tokens: 2200, cache_creation: { ephemeral_5m_input_tokens: 5, ephemeral_1h_input_tokens: 5 } }))
      .toEqual({ total: 2200, oneHour: null });
    // Not reported, or not readable: null, never zero.
    for (const usage of [undefined, null, [], {}, { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 40 } },
      { cache_creation_input_tokens: -1 }, { cache_creation_input_tokens: 1.5 }, { cache_creation_input_tokens: "7" },
      { prompt_tokens_details: { cache_write_tokens: null } }, { cache_creation_input_tokens: 2 ** 31 }]) {
      expect(reportedCacheWriteTokens(usage), JSON.stringify(usage)).toEqual({ total: null, oneHour: null });
    }
  });

  it("the charge on each recorded block is what the vendor's block alone gives, to the micro-unit", async () => {
    const price = { inputMicrosPerMillionTokens: 125_000, outputMicrosPerMillionTokens: 500_000, reportedCostMember: "cost" as const };
    const projection = { requestBytes: 1000, completionTokenCeiling: 32_768 };
    const luna = gateway(LUNA, parse({ ...SOCKETS, ...ROSTERS }), [{ content: "not json", usage: nanoWrite }, { content: STATEMENT, usage: nanoRead }]);
    await luna.call({ providerRef: "preview:gpt-6-luna-nanogpt", maxAttemptsThisCall: 2 });
    const charge = (usage: unknown) => settledChargeForUsage(price, chargeableUsage(usage, projection)!, usage);
    // What the gateway handed the charge, against a fresh read of the recorded replies: the same figure.
    expect(luna.charged.map(charge)).toEqual([nanoWrite, nanoRead].map((usage) => charge(JSON.parse(JSON.stringify(usage)))));
    // NanoGPT's own figure, rounded up to a whole micro-unit, as before.
    expect(luna.charged.map((usage) => charge(usage).chargeMicros)).toEqual([654, 55]);
    expect(luna.charged.map((usage) => charge(usage).basis)).toEqual(["VENDOR_FIGURE", "VENDOR_FIGURE"]);
  });

  it("the Anthropic wire records its write and its 1-hour part from the raw block, and charges the reshaped block as before", async () => {
    const artifacts: { cacheWriteTokens?: number | null; cacheWriteOneHourTokens?: number | null }[] = [];
    const charged: unknown[] = [];
    const raw = { input_tokens: 40, output_tokens: 300, cache_creation_input_tokens: 2200, cache_read_input_tokens: 1000,
      cache_creation: { ephemeral_5m_input_tokens: 2200, ephemeral_1h_input_tokens: 0 }, service_tier: "standard" };
    const fetchImplementation = (async () => new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant",
      model: "claude-haiku-5-5", content: [{ type: "text", text: STATEMENT }], stop_reason: "end_turn", usage: raw }),
    { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const anthropic = new AnthropicMessagesProviderGateway({ endpoint: "https://api.anthropic.com/v1", model: "claude-haiku-5-5",
      maker: "Anthropic", fetchImplementation, persistRawArtifact: async (artifact) => { artifacts.push(artifact); return artifact.artifactId; },
      appendLedgerEntry: async (entry) => entry.attemptId, assertNoOpenWriteTransaction: () => undefined });
    await anthropic.call(request({ providerRef: "preview:claude-haiku-5-5", costEnvelope: { assertCallAllowed: () => undefined,
      assertUsageReported: () => undefined, recordCall: (observed) => { charged.push(observed.usage); } } }));
    expect(artifacts.map((artifact) => [artifact.cacheWriteTokens, artifact.cacheWriteOneHourTokens])).toEqual([[2200, 0]]);
    // The charge reads the engine's shape of the block, exactly as before this record existed.
    expect(charged).toEqual([{ prompt_tokens: 3240, completion_tokens: 300, total_tokens: 3540, cache_creation_input_tokens: 2200,
      cache_creation_1h_input_tokens: 0, cache_read_input_tokens: 1000 }]);
  });

  it("a DeepInfra reply that names no write records none, never a zero", async () => {
    const glm = gateway(GLM, parse({ ...SOCKETS, ...ROSTERS }), [{ content: STATEMENT,
      usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 }, estimated_cost: 0.0000231 } }]);
    await glm.call();
    expect(glm.artifacts.map(artifact => [artifact.cacheWriteTokens, artifact.cacheWriteOneHourTokens])).toEqual([[null, null]]);
  });
});

describe("the packets the steps build", () => {
  it("a repair packet built from the call keeps the first send's start, so its key and mark are the call's", () => {
    const prompt = framed();
    const repair = buildFramedRepairPrompt(prompt, schemaFailureLocator({ parseStatus: "PARSE_FAILED", parseError: "synthetic", content: "x" } as never));
    expect(promptCacheKeyOf(repair.messages)).toBe(promptCacheKeyOf(prompt.packet.messages));
    const marked = promptCacheMarkedMessages(repair.messages as PromptPacket["messages"])!;
    expect((marked[0]!.content as readonly { text: string }[]).map(part => part.text).join("")).toBe(repair.messages[0]!.content);
  });
});

describe("a gate named in the setting before its new program is installed", () => {
  const servers: Server[] = [];
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });
  /** The gate's rule before the cache members: no member, and every message's content a text (preview_budget_helper.py, the body_valid before). */
  const oldGateTakes = (body: Record<string, unknown>) => !Object.hasOwn(body, "prompt_cache_key") && !Object.hasOwn(body, "prompt_cache_options")
    && Array.isArray(body.messages) && (body.messages as { content: unknown }[]).every((message) => typeof message.content === "string");
  /**
   * A gate on a local socket that refuses as the gate does what it does not take (409, STOPPED: the refusal it gives a
   * REQUEST_PARAMETERS_INVALID before anything is reserved) and answers the rest; its `/remaining` says it is active.
   */
  async function oldGate(takes: (body: Record<string, unknown>) => boolean) {
    const directory = await mkdtemp(join(tmpdir(), "pcg-"));
    directories.push(directory);
    const socket = join(directory, "gate.sock");
    const bodies: Record<string, unknown>[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const sent = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { requestBody: string };
        const body = JSON.parse(sent.requestBody) as Record<string, unknown>;
        bodies.push(body);
        response.writeHead(takes(body) ? 200 : 409, { "content-type": "application/json" });
        response.end(takes(body)
          ? JSON.stringify({ status: 200, body: JSON.stringify({ id: "synthetic", model: GLM, choices: [{ message: { content: STATEMENT }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 20 } }) })
          : JSON.stringify({ error: "PREVIEW_TEST_AUTHORITY_STOPPED" }));
      });
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(socket, done));
    const active = { state: "active", windowOpen: true } as unknown as PreviewGateRemaining;
    // A local socket is not the server's socket folder, so the setting is written out rather than parsed.
    const config = { ...parse({ ...SOCKETS, ...ROSTERS }), budget_socket: socket };
    const port = createPreviewBudgetRpcPort(config, socket, { remaining: async () => active });
    return { port, bodies };
  }
  function glmGateway(port: ReturnType<typeof createPreviewBudgetRpcPort>, refusedBy: Set<PreviewProviderName>, notices: string[]) {
    const prompts: CallPromptRecordInput[] = [];
    const artifacts: { inputHash: string }[] = [];
    const fetchImplementation = createPreviewGuardedFetch({ deepinfra: port },
      { refusedBy, notice: (gate) => { notices.push(previewCacheMembersRefusedLine(gate)); } });
    const row = previewModelRow(GLM)!;
    const instance = new OpenAICompatibleProviderGateway({ endpoint: row.baseUrl, model: GLM, maker: row.maker,
      ...previewTargetGatewayControls(parse({ ...SOCKETS, ...ROSTERS, cache_member_gates: ["deepinfra"] }), { model: GLM }), fetchImplementation,
      persistRawArtifact: async (artifact) => { artifacts.push(artifact); return artifact.artifactId; },
      persistCallPrompt: async (prompt) => { prompts.push(prompt); },
      appendLedgerEntry: async (entry) => entry.attemptId, assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined });
    return { instance, prompts, artifacts, call: (change: Partial<ProviderCallRequest> = {}) => instance.call(request({ thinkingLevel: "high", ...change })) };
  }

  it("the gate's STOPPED while it is active reads as before, under its own class", async () => {
    const { port } = await oldGate(() => false);
    const refusal = await port.execute({ operationId: "op-1", requestBody: "{}", requestSha256: "0".repeat(64), reservedUsd: "0.000000001" }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(PreviewAuthorityStoppedWhileActive);
    expect(refusal).toMatchObject({ code: "RUN_COST_ENVELOPE_MONEY_REACHED", message: "Private preview authority stopped or refused the request" });
  });

  it("the call is answered without the member, one operator line is written, and the process sends that gate no member again", async () => {
    const { port, bodies } = await oldGate(oldGateTakes);
    const refusedBy = new Set<PreviewProviderName>();
    const notices: string[] = [];
    const glm = glmGateway(port, refusedBy, notices);
    const packet = framed().packet;
    const result = await glm.call({ packet });
    expect(result.content).toBe(STATEMENT);
    // The refused send carried the key; the same send went once more without it, inside the one attempt.
    expect(bodies.map((body) => Object.hasOwn(body, "prompt_cache_key"))).toEqual([true, false]);
    expect(bodies[1]).toEqual(promptCacheMembersRemoved(bodies[0]!));
    expect(glm.artifacts).toHaveLength(1);
    expect(notices).toEqual(['{"kind":"DEBATEAI_PREVIEW_GATE","event":"PREVIEW_GATE_TAKES_NO_CACHE_MEMBERS","gate":"deepinfra"}']);
    expect([...refusedBy]).toEqual(["deepinfra"]);
    // A later call, its follow-up included, goes without the member from the start; no second line.
    await glm.call({ packet: framed().packet, maxAttemptsThisCall: 2, classifyContent: (() => {
      let seen = 0;
      return (content: string) => (seen++ === 0 ? { parseStatus: "PARSE_FAILED" as const, parseError: "synthetic" }
        : content === STATEMENT ? { parseStatus: "PARSED" as const, parseError: null } : { parseStatus: "PARSE_FAILED" as const, parseError: "synthetic" });
    })() }).catch(() => undefined);
    expect(bodies.slice(2).every((body) => !Object.hasOwn(body, "prompt_cache_key"))).toBe(true);
    expect(bodies.length).toBeGreaterThanOrEqual(4);
    expect(notices).toHaveLength(1);
  });

  it("the prompt's record and the request's fingerprint are the ones a call without the member has", async () => {
    const fallback = await oldGate(oldGateTakes);
    const today = await oldGate(oldGateTakes);
    const packet = framed().packet;
    const withMember = glmGateway(fallback.port, new Set(), []);
    await withMember.call({ packet });
    const rowToday = previewModelRow(GLM)!;
    const prompts: CallPromptRecordInput[] = [];
    const artifacts: { inputHash: string }[] = [];
    const plain = new OpenAICompatibleProviderGateway({ endpoint: rowToday.baseUrl, model: GLM, maker: rowToday.maker,
      ...previewTargetGatewayControls(parse({ ...SOCKETS, ...ROSTERS }), { model: GLM }),
      fetchImplementation: createPreviewGuardedFetch({ deepinfra: today.port }, { refusedBy: new Set(), notice: () => undefined }),
      persistRawArtifact: async (artifact) => { artifacts.push(artifact); return artifact.artifactId; },
      persistCallPrompt: async (prompt) => { prompts.push(prompt); },
      appendLedgerEntry: async (entry) => entry.attemptId, assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined });
    await plain.call(request({ packet, thinkingLevel: "high" }));
    expect(withMember.prompts.map((prompt) => prompt.promptText)).toEqual(prompts.map((prompt) => prompt.promptText));
    expect(withMember.artifacts.map((artifact) => artifact.inputHash)).toEqual(artifacts.map((artifact) => artifact.inputHash));
    // What the old gate answered is today's body, byte for byte.
    expect(fallback.bodies[1]).toEqual(today.bodies[0]);
  });

  it("a true money stop stays a money stop after the one extra try, and nothing is remembered", async () => {
    const { port, bodies } = await oldGate(() => false);
    const refusedBy = new Set<PreviewProviderName>();
    const notices: string[] = [];
    const glm = glmGateway(port, refusedBy, notices);
    await expect(glm.call()).rejects.toMatchObject({ code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    expect(bodies.map((body) => Object.hasOwn(body, "prompt_cache_key"))).toEqual([true, false]);
    expect([refusedBy.size, notices.length]).toEqual([0, 0]);
  });

  it("a body without a member, and every other refusal, take no extra try", async () => {
    const { port, bodies } = await oldGate(() => false);
    const notices: string[] = [];
    const fetcher = createPreviewGuardedFetch({ deepinfra: port }, { refusedBy: new Set(), notice: (gate) => { notices.push(gate); } });
    const plainBody = JSON.stringify({ model: GLM, max_tokens: 8192, reasoning_effort: "high", messages: [{ role: "user", content: "x" }] });
    await expect(fetcher(URLS.deepinfra!, { method: "POST", body: plainBody })).rejects.toMatchObject({ code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    expect(bodies).toHaveLength(1);
    expect(notices).toEqual([]);
  });
});
