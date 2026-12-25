/**
 * The app side of the OpenAI gate. OpenAI's GPT-6 Luna, called at OpenAI itself under OpenAI's own model id, is a reviewed
 * row keyed by its provider (parity with the gate's own file); the config names the OpenAI gate's socket; the guarded fetch
 * routes by the exact URL to that gate only and sends only the body that gate accepts (the answer limit as
 * `max_completion_tokens`, and `store: false` with `service_tier: "default"` on every request); the gateway and the discovery
 * probe build that body and no other target's body changes; a call is charged from its token counts at OpenAI's own steps,
 * never above the list-price figure; and the providers page counts the host as OpenAI. NanoGPT's row, the earlier route to the
 * same model, stays reviewed but no new settings version may seat it.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { chargeMicrosForUsage, chargeableUsage, settledChargeForUsage } from "@debateai/budget";
import {
  OPENAI_BASE_URL, OPENAI_CHAT_COMPLETIONS_URL, OPENAI_REQUIRED_MEMBERS, openAiDatedName, OPENAI_SETTLEMENT_STEPS, OpenAICompatibleProviderGateway,
  PREVIEW_CACHE_MEMBER_GATES, PREVIEW_CALL_TIER_LIMITS, PREVIEW_GATE_SOCKET_KEYS, PREVIEW_LATER_PROVIDER_REFS, PREVIEW_MODEL_ROWS,
  PREVIEW_MODEL_ROWS_BY_PROVIDER, PREVIEW_NANOGPT_BASE_URL, PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, PREVIEW_PROVIDER_NAMES,
  PREVIEW_PROVIDER_SOCKET_KEYS, PREVIEW_REVIEWED_PROVIDER_REFS, ProviderCallFailedError, assertPreviewLineUpSeatable, assertPreviewProviderTargets,
  createPreviewGuardedFetch, observeProviderTarget, openAiRequiredMembers, parsePreviewEnvironmentConfig, parsePreviewLineUp,
  parsePreviewProviderTestConfig, parseProviderDiscoveryTargets, previewModelRow, previewModelRowForRef, previewModelSeatable,
  previewModelUnseatableReason, previewNanoUsdText, previewOutputTokensMember, previewProbeControls, previewProviderSocket,
  previewRefsAreReviewedSet, previewReservationNanoUsd, previewTargetChargePrice, previewTargetGatewayControls, previewTargetJsonRow,
  previewVendorPrices, providerCompaniesOfTargets, providerTargetGatewayControls, providerTargetPrice, withPreviewProviderCallPolicy,
  type OpenAICompatibleGatewayOptions, type PreviewBudgetExecution, type PreviewBudgetPort, type ProviderCallRequest,
  type ProviderCostEnvelopeSeam, type ProviderDiscoveryTarget
} from "@debateai/providers";
import { GATE_NAMES } from "@debateai/contract";
import { AI_COST_GATE_VENDORS } from "@debateai/budget";
import { previewGateKeyOf } from "../../apps/api/src/preview-budget-estimate.js";
import { createProviderDiscoveryResolver } from "../../apps/api/src/provider-discovery.js";
import { PREVIEW_MODEL_MAKERS } from "../../apps/ui/lib/previewPlanRoster.js";
import { PREVIEW_PROVIDER_REF_MODELS as UI_REF_MODELS } from "../../apps/ui/lib/modelCompany.js";
import { NANOGPT_PROVIDER, OPENAI_PROVIDER, providerRegister } from "../../apps/ui/lib/legal/pages.js";
import { framedFixturePacket } from "../support/framed-packet.js";

// The bodies each gate takes, and that no call crosses to another's, whoever the Provider Register lists (tests/unit/register-at-the-call.test.ts).
vi.mock("../../packages/providers/src/register-companies.js", async (original) => ({ ...await original<object>(), previewRowMayBeAsked: () => true }));

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const HAIKU = "claude-haiku-5-5";
const LUNA = "gpt-6-luna";
const LUNA_REF = "preview:gpt-6-luna-openai";
/** The same model through NanoGPT: reviewed, no longer seatable. */
const LUNA_NANOGPT = "openai/gpt-6-luna";
const LUNA_NANOGPT_REF = "preview:gpt-6-luna-nanogpt";
const DEEPINFRA_URL = "https://api.deepinfra.com/v1/openai/chat/completions";
const BASE = { deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", scope_id: "preview-fixture" };
const ANTHROPIC_SOCKET = "/run/debateai-v3-preview/anthropic-budget-v1.sock";
const NANOGPT_SOCKET = "/run/debateai-v3-preview/nanogpt-budget-v1.sock";
const OPENAI_SOCKET = "/run/debateai-v3-preview/openai-budget-v1.sock";
const FIVE = [GLM, DEEPSEEK, MIMO, HAIKU, LUNA];
const CONFIG = { ...BASE, anthropic_budget_socket: ANTHROPIC_SOCKET, openai_budget_socket: OPENAI_SOCKET,
  free_model_ids: FIVE, premium_model_ids: FIVE };
const parse = (value: unknown) => parsePreviewProviderTestConfig(JSON.stringify(value));
const messages = [{ role: "user", content: "synthetic" }];

const fixtureFile = JSON.parse(readFileSync(new URL("./fixtures/preview-model-rows-openai.json", import.meta.url), "utf8")) as {
  schema: string; provider: string;
  reservation: { overhead_bytes: number; step_tokens: number; upper_input_usd_per_m: string; upper_output_usd_per_m: string;
    worst_case_request_bytes: number; per_call_cap_usd: string };
  settlement_steps: Array<{ prompt_tokens_up_to: number | null; input_usd_per_m: string; cache_write_usd_per_m: string;
    cache_read_usd_per_m: string; output_usd_per_m: string }>;
  rows: Array<{ model: string; maker: string; input_usd_per_m: string; output_usd_per_m: string; input_nano_usd_per_token: number;
    output_nano_usd_per_token: number; output_bound: number; efforts: string[]; json_object: boolean; worst_case_reservation_usd: string;
    ceiling_reservation_usd: string }>;
  final_writer: { request_bytes: number; per_call_cap_usd: string; rows: Array<{ model: string; output_bound: number; worst_case_reservation_usd: string }> } };

const configured = (providerRef: string) => { const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
  return { providerRef, maker: row.maker, adapterKind: row.adapterKind }; };
function targets(refs: readonly string[], change: Record<string, unknown> = {}): readonly ProviderDiscoveryTarget[] {
  return parseProviderDiscoveryTargets(JSON.stringify(refs.map(ref => ({ ...previewTargetJsonRow(ref), ...(ref === LUNA_REF ? change : {}) }))),
    refs.map(configured));
}
const lunaTarget = () => targets(PREVIEW_REVIEWED_PROVIDER_REFS).find(candidate => candidate.providerRef === LUNA_REF)!;
function recordingPorts() {
  const executions: Record<string, PreviewBudgetExecution[]> = { deepinfra: [], anthropic: [], nanogpt: [], openai: [] };
  const port = (name: string, reply: (input: PreviewBudgetExecution) => string): PreviewBudgetPort =>
    ({ execute: async input => { executions[name]!.push(input); return { status: 200, body: reply(input) }; } });
  return { executions, port };
}
/** A Chat Completions answer in OpenAI's shape (API reference, read 15 December 2026), cut down to what the tests need; made up. */
const lunaReply = (text = "OK", usage: Record<string, unknown> = { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }) =>
  JSON.stringify({ id: "chatcmpl-synthetic", object: "chat.completion", created: 1, model: LUNA, service_tier: "default",
    choices: [{ index: 0, message: { role: "assistant", content: text, refusal: null, annotations: [] }, logprobs: null, finish_reason: "stop" }],
    usage, system_fingerprint: null });
const lunaBody = (change: Record<string, unknown> = {}) =>
  ({ model: LUNA, max_completion_tokens: 1024, reasoning_effort: "high", messages, store: false, service_tier: "default", ...change });

describe("the OpenAI row equals its parity file and keeps the per-call caps", () => {
  it("is a provider-keyed addition: the earlier rows first, then GPT-6 Luna under OpenAI's own id", () => {
    expect(PREVIEW_PROVIDER_NAMES).toEqual(["deepinfra", "anthropic", "nanogpt", "openai"]);
    expect(PREVIEW_MODEL_ROWS_BY_PROVIDER.openai.map(row => row.model)).toEqual([LUNA]);
    expect(PREVIEW_MODEL_ROWS.at(-1)?.model).toBe(LUNA);
    expect(PREVIEW_REVIEWED_PROVIDER_REFS.slice(-2)).toEqual([LUNA_NANOGPT_REF, LUNA_REF]);
    expect(previewModelRowForRef(LUNA_REF)?.model).toBe(LUNA);
    expect(previewGateKeyOf(LUNA)).toBe("openai");
    // The retired Amazon ref is never reused.
    expect(previewModelRowForRef("preview:gpt-6-luna")).toBeUndefined();
  });
  it("field for field, the row the gate reserves at", () => {
    expect([fixtureFile.schema, fixtureFile.provider]).toEqual(["preview-model-rows-v2", "openai"]);
    expect(PREVIEW_MODEL_ROWS_BY_PROVIDER.openai.map(row => ({ model: row.model, maker: row.maker, input_usd_per_m: row.inputUsdPerM,
      output_usd_per_m: row.outputUsdPerM, input_nano_usd_per_token: Number(row.inputNanoUsdPerToken),
      output_nano_usd_per_token: Number(row.outputNanoUsdPerToken), output_bound: row.outputBound, efforts: row.efforts,
      json_object: row.jsonObject,
      worst_case_reservation_usd: previewNanoUsdText(previewReservationNanoUsd(row, fixtureFile.reservation.worst_case_request_bytes)),
      ceiling_reservation_usd: previewNanoUsdText(BigInt(fixtureFile.reservation.worst_case_request_bytes + fixtureFile.reservation.overhead_bytes)
        * row.upperStep!.inputNanoUsdPerToken + BigInt(row.outputBound) * row.upperStep!.outputNanoUsdPerToken) })))
      .toEqual(fixtureFile.rows);
    const luna = previewModelRow(LUNA)!;
    expect([luna.provider, luna.baseUrl, luna.adapterKind, luna.contextWindowTokens, luna.maker])
      .toEqual(["openai", OPENAI_BASE_URL, "openai-compatible-http", 1_050_000, "OpenAI"]);
    expect(OPENAI_CHAT_COMPLETIONS_URL).toBe(`${OPENAI_BASE_URL}/chat/completions`);
    expect(new URL(OPENAI_BASE_URL).hostname).toBe("api.openai.com");
    expect(luna.upperStep).toEqual({ aboveChargedInputTokens: fixtureFile.reservation.step_tokens,
      inputUsdPerM: fixtureFile.reservation.upper_input_usd_per_m, outputUsdPerM: fixtureFile.reservation.upper_output_usd_per_m,
      inputNanoUsdPerToken: 250n, outputNanoUsdPerToken: 750n });
    expect([luna.cacheWriteInputUsdPerM, luna.sampling, luna.partnerServed, luna.notServedToUs, luna.replaced, luna.promptCache])
      .toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
    expect([luna.outputBound, luna.finalWriterOutputBound, luna.storytellerTokenCeiling, luna.storyCheckerTokenCeiling, [...luna.efforts],
      [...luna.effortsByStrength], luna.defaultEffort]).toEqual([32_768, 128_000, 16_384, 8192, ["high", "medium", "low", "none"],
      ["high", "medium", "low", "none"], "high"]);
  });
  it("the settlement steps are the parity file's, and the hold prices are the cache-write prices no input token passes", () => {
    expect(OPENAI_SETTLEMENT_STEPS.map(step => ({ prompt_tokens_up_to: step.promptTokensUpTo, input_usd_per_m: step.inputUsdPerM,
      cache_write_usd_per_m: step.cacheWriteUsdPerM, cache_read_usd_per_m: step.cacheReadUsdPerM, output_usd_per_m: step.outputUsdPerM })))
      .toEqual(fixtureFile.settlement_steps);
    const luna = previewModelRow(LUNA)!;
    const [lower, upper] = fixtureFile.settlement_steps;
    expect([luna.inputUsdPerM, luna.outputUsdPerM]).toEqual([lower!.cache_write_usd_per_m, lower!.output_usd_per_m]);
    expect([luna.upperStep!.inputUsdPerM, luna.upperStep!.outputUsdPerM]).toEqual([upper!.cache_write_usd_per_m, upper!.output_usd_per_m]);
    // One price list for one model, whichever route: the NanoGPT row's prices and bounds are the same.
    const nano = previewModelRow(LUNA_NANOGPT)!;
    expect([nano.inputUsdPerM, nano.outputUsdPerM, nano.upperStep, nano.outputBound, nano.finalWriterOutputBound, nano.efforts])
      .toEqual([luna.inputUsdPerM, luna.outputUsdPerM, luna.upperStep, luna.outputBound, luna.finalWriterOutputBound, luna.efforts]);
  });
  it("a full standard request holds at the row's prices, a full final writer's at the upper step's, both under their caps", () => {
    const luna = previewModelRow(LUNA)!;
    const standard = previewReservationNanoUsd(luna, 256 * 1024);
    expect(PREVIEW_CALL_TIER_LIMITS.STANDARD.perCallCapUsd.openai).toBe(fixtureFile.reservation.per_call_cap_usd);
    expect(standard < 250_000_000n).toBe(true);
    const finalWriter = previewReservationNanoUsd(luna, fixtureFile.final_writer.request_bytes, { tier: "FINAL_WRITER" });
    expect(previewNanoUsdText(finalWriter)).toBe(fixtureFile.final_writer.rows[0]!.worst_case_reservation_usd);
    expect(PREVIEW_CALL_TIER_LIMITS.FINAL_WRITER.perCallCapUsd.openai).toBe(fixtureFile.final_writer.per_call_cap_usd);
    expect(finalWriter < 750_000_000n).toBe(true);
    expect([luna.finalWriterOutputBound, fixtureFile.final_writer.rows[0]!.model]).toEqual([fixtureFile.final_writer.rows[0]!.output_bound, LUNA]);
  });
  it("the website's tables and the team's names know it", () => {
    expect(PREVIEW_MODEL_MAKERS).toEqual(Object.fromEntries(PREVIEW_MODEL_ROWS.map(row => [row.model, row.maker])));
    expect(UI_REF_MODELS[LUNA_REF]).toBe(LUNA);
    expect(GATE_NAMES).toEqual(["deepinfra", "anthropic", "perplexity", "nanogpt", "openai"]);
    expect(AI_COST_GATE_VENDORS.openai).toBe("OpenAI");
    expect(PREVIEW_CACHE_MEMBER_GATES).toEqual(["deepinfra", "nanogpt", "openai"]);
  });
});

describe("OpenAI's Luna replaces NanoGPT's: one model, never seated twice", () => {
  it("a new line-up may seat OpenAI's Luna, and not NanoGPT's, whose row stays reviewed", () => {
    expect([previewModelSeatable(LUNA), previewModelSeatable(LUNA_NANOGPT)]).toEqual([true, false]);
    expect(previewModelUnseatableReason(LUNA_NANOGPT)).toBe("not_served_to_us");
    expect(previewModelRow(LUNA_NANOGPT)?.provider).toBe("nanogpt");
    expect(() => assertPreviewLineUpSeatable({ free_model_ids: FIVE, premium_model_ids: FIVE })).not.toThrow();
    expect(() => assertPreviewLineUpSeatable({ free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [...FIVE, LUNA_NANOGPT] }))
      .toThrow("PREVIEW_LINE_UP_POLICY_INVALID:premium_model_ids:not_served_to_us");
    // A sealed line-up that seats NanoGPT's Luna is still READ, so a debate admitted on it finishes.
    expect(parsePreviewLineUp({ free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, HAIKU, LUNA_NANOGPT], thinking_levels: null })
      .premium_model_ids).toEqual([GLM, HAIKU, LUNA_NANOGPT]);
  });
  it("one maker either way: a list of the two Luna rows alone never counts as two makers", () => {
    expect(() => parsePreviewLineUp({ free_model_ids: [LUNA, LUNA_NANOGPT], premium_model_ids: FIVE, thinking_levels: null }))
      .toThrow("PREVIEW_LINE_UP_POLICY_INVALID:maker_rule");
  });
  it("the providers page names OpenAI for its address and leaves NanoGPT out, even when the server still declares it", () => {
    expect(providerCompaniesOfTargets(targets(PREVIEW_REVIEWED_PROVIDER_REFS))).toEqual(["anthropic", "deepinfra", "openai"]);
    expect(providerCompaniesOfTargets(targets(PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => ref !== LUNA_REF)))).toEqual(["anthropic", "deepinfra"]);
    expect(providerRegister(["openai"])[0]).toBe(OPENAI_PROVIDER);
    expect(providerRegister(null).map(entry => entry.key)).toEqual(["claude", "deepinfra", "openai", "perplexity", "support"]);
    // Named by an older API, NanoGPT still gets its checked row.
    expect(providerRegister(["nanogpt"])[0]).toBe(NANOGPT_PROVIDER);
  });
  it("the Register's OpenAI entry holds the facts read on 15 December 2026", () => {
    expect(OPENAI_PROVIDER).toMatchObject({ key: "openai", provider: "OpenAI", models: "GPT-6 Luna", entity: "OpenAI Ireland Ltd",
      homeCountryKey: "legal.providers.ireland", locationKey: "legal.providers.locationOpenAi", retentionKey: "legal.providers.retentionOpenAi",
      zeroRetention: "no", training: "no", basisKey: "legal.providers.basisOpenAi", checkedOn: "2026-12-15", purposesConfirmed: true });
    expect(OPENAI_PROVIDER.purposes).toEqual(["arguments", "judging", "story", "synthesisCheck", "publicationCheck", "questionCheck", "suggestPaths", "readPages"]);
    const english = JSON.parse(readFileSync(new URL("../../apps/ui/messages/en/legal.json", import.meta.url), "utf8")) as Record<string, string>;
    for (const key of [OPENAI_PROVIDER.locationKey, OPENAI_PROVIDER.retentionKey, OPENAI_PROVIDER.basisKey]) expect(english[key], key).toBeTruthy();
    expect(english["legal.providers.retentionOpenAi"]).toContain("30 days");
  });
});

describe("configuration names the OpenAI gate's socket", () => {
  it("accepts OpenAI's Luna on both plans with its socket, and keeps the sockets apart", () => {
    const config = parse(CONFIG)!;
    expect([config.free_model_ids, config.premium_model_ids]).toEqual([FIVE, FIVE]);
    expect(previewProviderSocket(config, "openai")).toBe(OPENAI_SOCKET);
    expect(PREVIEW_PROVIDER_SOCKET_KEYS.openai).toBe("openai_budget_socket");
    expect(PREVIEW_GATE_SOCKET_KEYS.openai).toBe("openai_budget_socket");
    // Both Luna gates may be installed side by side.
    expect(parse({ ...CONFIG, nanogpt_budget_socket: NANOGPT_SOCKET })).toMatchObject({ nanogpt_budget_socket: NANOGPT_SOCKET,
      openai_budget_socket: OPENAI_SOCKET });
    const sockets = { ...BASE, anthropic_budget_socket: ANTHROPIC_SOCKET, openai_budget_socket: OPENAI_SOCKET,
      cache_member_gates: ["deepinfra", "openai"] };
    expect(parsePreviewEnvironmentConfig(JSON.stringify(sockets))).toEqual({ gate: sockets, envLineUp: null });
  });
  it.each([
    ["OpenAI's Luna in a roster without the OpenAI socket", { ...CONFIG, openai_budget_socket: undefined }],
    ["the OpenAI socket equal to the NanoGPT socket", { ...CONFIG, nanogpt_budget_socket: OPENAI_SOCKET }],
    ["the OpenAI socket equal to the DeepInfra socket", { ...CONFIG, openai_budget_socket: BASE.budget_socket }],
    ["an OpenAI socket outside the preview folder", { ...CONFIG, openai_budget_socket: "/tmp/openai-budget-v1.sock" }],
    ["the cache members named for an OpenAI gate with no socket", { ...CONFIG, openai_budget_socket: undefined, free_model_ids: [GLM, HAIKU],
      premium_model_ids: [GLM, HAIKU], cache_member_gates: ["openai"] }]
  ])("refuses %s", (_name, value) => {
    expect(() => parse(JSON.parse(JSON.stringify(value)))).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
  });
});

describe("the OpenAI target is checked against its row, and older reviewed sets keep booting", () => {
  it("accepts the full reviewed set, and a register or a list of addresses from before OpenAI's ref", () => {
    expect(PREVIEW_LATER_PROVIDER_REFS).toContain(LUNA_REF);
    expect(() => assertPreviewProviderTargets(parse(CONFIG)!, targets(PREVIEW_REVIEWED_PROVIDER_REFS))).not.toThrow();
    const before = PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => ref !== LUNA_REF);
    for (const refs of [before, PREVIEW_REVIEWED_PROVIDER_REFS]) expect(previewRefsAreReviewedSet(refs), refs.join()).toBe(true);
    // A server whose register names OpenAI's ref but whose list of addresses does not have it yet still starts, the API's
    // ask-time resolver included; any other configured provider without its address is still a mismatch.
    const declared = parseProviderDiscoveryTargets(JSON.stringify(before.map(ref => previewTargetJsonRow(ref))),
      PREVIEW_REVIEWED_PROVIDER_REFS.map(configured));
    expect(declared.map(target => target.providerRef)).toEqual(before);
    const probes = { readLatest: async () => [], record: async () => undefined };
    expect(() => createProviderDiscoveryResolver({ configuredProviders: PREVIEW_REVIEWED_PROVIDER_REFS.map(configured), targets: declared,
      probes, probeFreshnessMs: 60_000, probeTimeoutMs: 1_000 })).not.toThrow();
    const withoutHaiku = declared.filter(target => target.providerRef !== "preview:claude-haiku-5-5");
    expect(() => createProviderDiscoveryResolver({ configuredProviders: PREVIEW_REVIEWED_PROVIDER_REFS.map(configured), targets: withoutHaiku,
      probes, probeFreshnessMs: 60_000, probeTimeoutMs: 1_000 })).toThrow("PROVIDER_DISCOVERY_TARGET_SET_MISMATCH");
    // Register order: OpenAI's ref last.
    expect(previewRefsAreReviewedSet([...before.slice(0, -1), LUNA_REF, before.at(-1)!])).toBe(false);
  });
  it("its declared row is the reviewed one: the address, the thinking switch, the hold price", () => {
    expect(previewTargetJsonRow(LUNA_REF)).toMatchObject({ provider_ref: LUNA_REF, base_url: OPENAI_BASE_URL, model: LUNA,
      thinking_parameter: "reasoning_effort", thinking_levels: ["high"], context_window_tokens: 1_050_000,
      input_price_micros_per_million: 125_000, output_price_micros_per_million: 500_000 });
  });
  it.each([
    ["another price", { input_price_micros_per_million: 100_000 }],
    ["NanoGPT's model id", { model: LUNA_NANOGPT }],
    ["NanoGPT's address", { base_url: PREVIEW_NANOGPT_BASE_URL }],
    ["another OpenAI address", { base_url: "https://eu.api.openai.com/v1" }],
    ["no thinking switch", { thinking_parameter: undefined, thinking_levels: undefined }],
    ["a credential header", { authorization_header: "synthetic-not-a-key" }]
  ])("refuses an OpenAI Luna target with %s", (_name, change) => {
    expect(() => assertPreviewProviderTargets(parse(CONFIG), targets(PREVIEW_REVIEWED_PROVIDER_REFS, change))).toThrow();
  });
});

describe("the guarded fetch routes by exact URL, each call only to its own provider's gate", () => {
  it("sends an OpenAI Luna body to the OpenAI gate only, never across", async () => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ deepinfra: port("deepinfra", () => "{}"), nanogpt: port("nanogpt", () => "{}"),
      openai: port("openai", () => lunaReply()) });
    await fetcher(OPENAI_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(lunaBody()) });
    expect(executions.openai!.map(execution => JSON.parse(execution.requestBody).model)).toEqual([LUNA]);
    for (const [url, model] of [[PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, LUNA], [OPENAI_CHAT_COMPLETIONS_URL, LUNA_NANOGPT],
      [DEEPINFRA_URL, LUNA], [OPENAI_CHAT_COMPLETIONS_URL, GLM]] as const) {
      await expect(fetcher(url, { method: "POST", body: JSON.stringify(lunaBody({ model })) }), `${model} at ${url}`)
        .rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    for (const url of [`${OPENAI_CHAT_COMPLETIONS_URL}?x=1`, `${OPENAI_CHAT_COMPLETIONS_URL}/`, "http://api.openai.com/v1/chat/completions",
      "https://api.openai.com/v1/responses", "https://api.openai.com/chat/completions", "https://eu.api.openai.com/v1/chat/completions"]) {
      await expect(fetcher(url, { method: "POST", body: JSON.stringify(lunaBody()) }), url).rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    expect([executions.openai!.length, executions.nanogpt!.length, executions.deepinfra!.length]).toEqual([1, 0, 0]);
  });
  it("reserves an OpenAI Luna call at its step's hold prices, with the exact body", async () => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ openai: port("openai", () => lunaReply()) });
    const small = JSON.stringify(lunaBody({ max_completion_tokens: 32_768 }));
    const large = JSON.stringify(lunaBody({ max_completion_tokens: 128_000, messages: [{ role: "user", content: "x".repeat(300_000) }] }));
    await fetcher(OPENAI_CHAT_COMPLETIONS_URL, { method: "POST", body: small });
    await fetcher(OPENAI_CHAT_COMPLETIONS_URL, { method: "POST", body: large });
    const [first, second] = executions.openai!;
    expect([first!.requestBody, second!.requestBody]).toEqual([small, large]);
    expect(first!.reservedUsd).toBe(previewNanoUsdText(BigInt(Buffer.byteLength(small) + 2048) * 125n + 32_768n * 500n));
    expect(first!.callTier).toBeUndefined();
    expect(second!.reservedUsd).toBe(previewNanoUsdText(BigInt(Buffer.byteLength(large) + 2048) * 250n + 128_000n * 750n));
    expect(second!.callTier).toBe("FINAL_WRITER");
  });
  it("accepts every level on the menu, explicit cache options, and the split system message", async () => {
    const marked = [{ role: "system", content: [{ type: "text", text: "Instruction.", prompt_cache_breakpoint: { mode: "explicit" } },
      { type: "text", text: "Fence." }] }, { role: "user", content: "synthetic" }];
    for (const change of [{ reasoning_effort: "medium" }, { reasoning_effort: "low" }, { reasoning_effort: "none" },
      { prompt_cache_options: { mode: "explicit" } }, { prompt_cache_options: { mode: "explicit" }, messages: marked }]) {
      const { executions, port } = recordingPorts();
      const fetcher = createPreviewGuardedFetch({ openai: port("openai", () => lunaReply()) });
      await fetcher(OPENAI_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(lunaBody(change)) });
      expect(executions.openai, JSON.stringify(change)).toHaveLength(1);
    }
  });
  it.each([
    ["no store", { store: undefined }],
    ["store true", { store: true }],
    ["store as text", { store: "false" }],
    ["no service tier", { service_tier: undefined }],
    ["the flex tier", { service_tier: "flex" }],
    ["the priority tier", { service_tier: "priority" }],
    ["the auto tier", { service_tier: "auto" }],
    ["max_tokens in place of the limit", { max_completion_tokens: undefined, max_tokens: 1024 }],
    ["a limit above the row's own maximum", { max_completion_tokens: 128_001 }],
    ["stream", { stream: false }],
    ["tools", { tools: [] }],
    ["temperature", { temperature: 1 }],
    ["top_p", { top_p: 1 }],
    ["n", { n: 1 }],
    ["JSON mode", { response_format: { type: "json_object" } }],
    ["a cache key", { prompt_cache_key: "0".repeat(32) }],
    ["cache options of another mode", { prompt_cache_options: { mode: "auto" } }],
    ["no reasoning_effort", { reasoning_effort: undefined }],
    ["effort xhigh", { reasoning_effort: "xhigh" }],
    ["effort default", { reasoning_effort: "default" }],
    ["NanoGPT's model id", { model: LUNA_NANOGPT }],
    ["a dated model name", { model: "gpt-6-luna-2026-12-01" }]
  ])("refuses an OpenAI Luna body with %s before any reservation", async (_name, change) => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ openai: port("openai", () => lunaReply()) });
    const body = JSON.parse(JSON.stringify(lunaBody(change)));
    await expect(fetcher(OPENAI_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(body) })).rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    expect(executions.openai).toHaveLength(0);
  });
  it("never carries a key, and a call with no OpenAI gate configured is a plain failed call", async () => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ openai: port("openai", () => lunaReply()) });
    // Made from parts so no test line looks like a key.
    const shaped = ["sk", "proj", "x".repeat(24)].join("-");
    for (const headers of [{ Authorization: `Bearer ${shaped}` }, { "x-api-key": "synthetic-not-a-key" }]) {
      await expect(fetcher(OPENAI_CHAT_COMPLETIONS_URL, { method: "POST", headers, body: JSON.stringify(lunaBody()) }))
        .rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    const withoutGate = createPreviewGuardedFetch({ deepinfra: port("deepinfra", () => "{}"), nanogpt: port("nanogpt", () => "{}") });
    await expect(withoutGate(OPENAI_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(lunaBody()) }))
      .rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect([executions.openai!.length, executions.nanogpt!.length]).toEqual([0, 0]);
  });
});

const REQUEST: ProviderCallRequest = {
  runId: null, subjectItemId: "synthetic:node", callSiteKey: "fixture:judge", role: "JUDGE", lane: "served",
  bound: { maxAttempts: 1, tokenCeiling: 200_000, deadlineMs: 5_000 }, contractHash: "contract:synthetic",
  providerRef: LUNA_REF, packet: framedFixturePacket("Synthetic school policy; no personal data.")
};
const AT_HIGH: ProviderCallRequest = { ...REQUEST, thinkingLevel: "high" };
type Artifact = Parameters<OpenAICompatibleGatewayOptions["persistRawArtifact"]>[0];
function lunaGateway(reply: string) {
  const target = lunaTarget();
  const { executions, port } = recordingPorts();
  const artifacts: Artifact[] = [];
  const gateway = new OpenAICompatibleProviderGateway({ endpoint: target.baseUrl, model: target.model, maker: target.maker,
    ...providerTargetGatewayControls(target), ...previewTargetGatewayControls(parse(CONFIG)!, target),
    fetchImplementation: createPreviewGuardedFetch({ openai: port("openai", () => reply) }),
    persistRawArtifact: async artifact => { artifacts.push(artifact); return artifact.artifactId; },
    appendLedgerEntry: async entry => entry.attemptId,
    assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined });
  return { target, gateway, executions, artifacts };
}
function recordingEnvelope() {
  const charged: Array<Parameters<ProviderCostEnvelopeSeam["recordCall"]>[0]> = [];
  const envelope: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: observed => { charged.push(observed); },
    assertUsageReported: () => undefined };
  return { charged, envelope };
}

describe("OpenAI's Luna gateway, through the guarded fetch, sends the body its gate accepts and no key", () => {
  it("only the reviewed OpenAI row carries store and service_tier; every other target's body is unchanged", () => {
    expect(openAiRequiredMembers(OPENAI_BASE_URL, LUNA)).toEqual({ store: false, service_tier: "default" });
    expect(OPENAI_REQUIRED_MEMBERS).toEqual({ store: false, service_tier: "default" });
    for (const row of PREVIEW_MODEL_ROWS.filter(candidate => candidate.model !== LUNA)) {
      expect(openAiRequiredMembers(row.baseUrl, row.model), row.model).toEqual({});
    }
    // The row follows the endpoint and the model together.
    expect(openAiRequiredMembers(PREVIEW_NANOGPT_BASE_URL, LUNA)).toEqual({});
    expect(openAiRequiredMembers(OPENAI_BASE_URL, LUNA_NANOGPT)).toEqual({});
    expect([previewOutputTokensMember(OPENAI_BASE_URL, LUNA), previewOutputTokensMember(PREVIEW_NANOGPT_BASE_URL, LUNA_NANOGPT),
      previewOutputTokensMember("https://api.deepinfra.com/v1/openai", GLM)]).toEqual(["max_completion_tokens", "max_completion_tokens", "max_tokens"]);
  });
  it("clamps the limit to 32,768, sends effort high with store false and the default tier, and reads the answer", async () => {
    const target = lunaTarget();
    const sent: Array<{ url: string; headers: Record<string, string> }> = [];
    const { executions, port } = recordingPorts();
    const guarded = createPreviewGuardedFetch({ openai: port("openai", () => lunaReply("{}")) });
    const fetchImplementation: typeof fetch = async (input, init) => {
      sent.push({ url: String(input), headers: Object.fromEntries(new Headers(init?.headers).entries()) });
      return guarded(input, init);
    };
    const config = parse(CONFIG)!;
    expect(previewTargetGatewayControls(config, target)).toEqual({ maxOutputTokens: 32_768,
      thinking: { parameter: "reasoning_effort", levels: ["high", "medium", "low", "none"] } });
    const native = new OpenAICompatibleProviderGateway({ endpoint: target.baseUrl, model: target.model, maker: target.maker,
      ...providerTargetGatewayControls(target), ...previewTargetGatewayControls(config, target), fetchImplementation,
      persistRawArtifact: async artifact => artifact.artifactId, appendLedgerEntry: async entry => entry.attemptId,
      assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined });
    await withPreviewProviderCallPolicy(native, config, target).call(REQUEST);
    expect(sent[0]!.url).toBe(OPENAI_CHAT_COMPLETIONS_URL);
    expect(Object.keys(sent[0]!.headers)).not.toContain("authorization");
    const body = JSON.parse(executions.openai![0]!.requestBody) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["model", "max_completion_tokens", "reasoning_effort", "messages", "store", "service_tier"]);
    expect(body).toMatchObject({ model: LUNA, max_completion_tokens: 32_768, reasoning_effort: "high", store: false, service_tier: "default" });
  });
  it("the discovery probe goes through the OpenAI gate with high, the generation floor and the two members", async () => {
    const target = lunaTarget();
    expect(previewProbeControls(target)).toEqual({ thinkingLevel: "high", tokenCeiling: 8192 });
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ openai: port("openai", () => lunaReply()) });
    const observed = await observeProviderTarget({ target, timeoutMs: 5_000, clock: () => new Date(), fetchImplementation: fetcher, ...previewProbeControls(target) });
    expect(observed.state).toBe("HEALTHY");
    expect(JSON.parse(executions.openai![0]!.requestBody)).toMatchObject({ model: LUNA, max_completion_tokens: 8192, reasoning_effort: "high",
      store: false, service_tier: "default" });
  });
  it("a reply that names NanoGPT's id or another model is the vendor's failure; a dated name is the same model", async () => {
    for (const model of [LUNA_NANOGPT, "gpt-6-luna-mini", "gpt 6 luna"]) {
      const { gateway } = lunaGateway(JSON.stringify({ ...JSON.parse(lunaReply("{}")), model }));
      const failure = await gateway.call(AT_HIGH).catch((error: unknown) => error);
      expect(failure, model).toBeInstanceOf(ProviderCallFailedError);
      expect((failure as ProviderCallFailedError).cause, model).toMatchObject({ code: "PROVIDER_MODEL_IDENTITY_CHANGED" });
    }
    // OpenAI's usual way to name the build that ran: every call would raise the same alarm, so none does.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { gateway } = lunaGateway(JSON.stringify({ ...JSON.parse(lunaReply("{}")), model: `${LUNA}-2026-12-01` }));
    await expect(gateway.call(AT_HIGH)).resolves.toMatchObject({ model: `${LUNA}-2026-12-01` });
    expect(warn.mock.calls.filter((call) => String(call[0]).includes("PROVIDER_MODEL"))).toEqual([]);
    warn.mockRestore();
    expect(openAiDatedName(OPENAI_BASE_URL, LUNA, `${LUNA}-2026-12-01`)).toBe(true);
    for (const named of [LUNA, `${LUNA}-mini`, `${LUNA}-20261201`, `${LUNA}-2026-12-01-x`]) expect(openAiDatedName(OPENAI_BASE_URL, LUNA, named), named).toBe(false);
    expect(openAiDatedName("https://api.deepinfra.com/v1/openai", "zai-org/GLM-5.3-Flash", "zai-org/GLM-5.3-Flash-2026-12-01")).toBe(false);
  });
});

/** OpenAI's usage block as its API reference names it (read 15 December 2026); the figures are made up. */
const usageOf = (input: Readonly<{ prompt: number; written: number; read: number; completion: number; reasoning: number }>) => ({
  prompt_tokens: input.prompt, completion_tokens: input.completion, total_tokens: input.prompt + input.completion,
  prompt_tokens_details: { cached_tokens: input.read, cache_write_tokens: input.written, audio_tokens: 0, image_tokens: 0,
    text_tokens: input.prompt },
  completion_tokens_details: { reasoning_tokens: input.reasoning, audio_tokens: 0, text_tokens: input.completion - input.reasoning,
    accepted_prediction_tokens: 0, rejected_prediction_tokens: 0 }
});

describe("OpenAI's replies are read, counted and charged at its own steps, never above the list price", () => {
  it("the charge price carries OpenAI's steps, capped at the list, and names no cost member", () => {
    const target = lunaTarget();
    const price = previewTargetChargePrice(true, target, providerTargetPrice(target))!;
    expect(price).toEqual({ inputMicrosPerMillionTokens: 125_000, outputMicrosPerMillionTokens: 500_000,
      vendorPrices: previewVendorPrices(previewModelRow(LUNA)!) });
    expect(price.vendorPrices).toEqual({
      lower: { cacheWriteMicrosPerMillionTokens: 125_000, cacheWriteOneHourMicrosPerMillionTokens: 125_000, cacheReadMicrosPerMillionTokens: 10_000,
        inputMicrosPerMillionTokens: 100_000, outputMicrosPerMillionTokens: 500_000 },
      upper: { abovePromptTokens: 272_000, inputMicrosPerMillionTokens: 200_000, outputMicrosPerMillionTokens: 750_000,
        cacheWriteMicrosPerMillionTokens: 250_000, cacheWriteOneHourMicrosPerMillionTokens: 250_000, cacheReadMicrosPerMillionTokens: 20_000 },
      capAtList: true });
    // NanoGPT's row keeps its own stated cost: no steps.
    expect(previewVendorPrices(previewModelRow(LUNA_NANOGPT)!)).toBeUndefined();
  });
  it.each([
    // [what, usage, the charge in micro-units at the steps, rounded up part by part]
    ["plain input with thinking inside the output", { prompt: 1000, written: 0, read: 0, completion: 87, reasoning: 67 }, 100 + 44],
    ["a cache write", { prompt: 5210, written: 5207, read: 0, completion: 5, reasoning: 0 }, 1 + 651 + 3],
    ["a cache read", { prompt: 5210, written: 0, read: 5207, completion: 5, reasoning: 0 }, 1 + 53 + 3],
    ["a write and a read", { prompt: 20_000, written: 4_000, read: 6_000, completion: 1000, reasoning: 400 }, 1000 + 500 + 60 + 500]
  ] as const)("%s: charged at the lower step's three input prices and its output price, below the list", (_name, counts, expected) => {
    const target = lunaTarget();
    const price = previewTargetChargePrice(true, target, providerTargetPrice(target))!;
    const usage = usageOf(counts);
    const counted = chargeableUsage(usage, { requestBytes: 1000, completionTokenCeiling: 32_768 })!;
    // The thinking is part of completion_tokens and is never added to it.
    expect([counted.promptTokens, counted.completionTokens]).toEqual([counts.prompt, counts.completion]);
    const listMicros = chargeMicrosForUsage({ inputMicrosPerMillionTokens: 125_000, outputMicrosPerMillionTokens: 500_000 }, counted);
    const settled = settledChargeForUsage(price, counted, usage);
    expect(settled).toEqual({ chargeMicros: expected, listMicros, basis: "VENDOR_PRICES" });
    expect(settled.chargeMicros).toBeLessThanOrEqual(listMicros);
  });
  it("a prompt above the step is priced at the upper step, and charged the list-price figure, marked, when that is less", () => {
    const target = lunaTarget();
    const price = previewTargetChargePrice(true, target, providerTargetPrice(target))!;
    const usage = usageOf({ prompt: 300_000, written: 0, read: 0, completion: 10_000, reasoning: 0 });
    const counted = chargeableUsage(usage, { requestBytes: 1000, completionTokenCeiling: 32_768 })!;
    // At the upper step: 300,000 x 0.20 + 10,000 x 0.75 = 67,500 micro-units; the list: 300,000 x 0.125 + 10,000 x 0.50 = 42,500.
    expect(settledChargeForUsage(price, counted, usage)).toEqual({ chargeMicros: 42_500, listMicros: 42_500, basis: "LIST_FALLBACK", fallback: "ABOVE_LIST" });
    // Mostly read from the cache, the upper step is below the list and is the charge.
    const cached = usageOf({ prompt: 300_000, written: 0, read: 290_000, completion: 1_000, reasoning: 0 });
    const read = chargeableUsage(cached, { requestBytes: 1000, completionTokenCeiling: 32_768 })!;
    expect(settledChargeForUsage(price, read, cached)).toEqual({ chargeMicros: 2_000 + 5_800 + 750, listMicros: 38_000, basis: "VENDOR_PRICES" });
  });
  it("cache parts that cannot be read, or more than the prompt holds, are charged as writes; a usage block with a bad count at the list", () => {
    const target = lunaTarget();
    const price = previewTargetChargePrice(true, target, providerTargetPrice(target))!;
    const over = { ...usageOf({ prompt: 1000, written: 0, read: 0, completion: 0, reasoning: 0 }),
      prompt_tokens_details: { cached_tokens: 900, cache_write_tokens: 900 } };
    const counted = chargeableUsage(over, { requestBytes: 1000, completionTokenCeiling: 32_768 })!;
    expect(settledChargeForUsage(price, counted, over)).toEqual({ chargeMicros: 125, listMicros: 125, basis: "VENDOR_PRICES" });
    const unreadable = { ...over, prompt_tokens_details: { cached_tokens: "many" } };
    expect(settledChargeForUsage(price, chargeableUsage(unreadable, { requestBytes: 1000, completionTokenCeiling: 32_768 })!, unreadable).chargeMicros).toBe(125);
    const noDetails = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 };
    expect(settledChargeForUsage(price, chargeableUsage(noDetails, { requestBytes: 1000, completionTokenCeiling: 32_768 })!, noDetails))
      .toEqual({ chargeMicros: 100 + 5, listMicros: 125 + 5, basis: "VENDOR_PRICES" });
    const bad = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: -1 };
    const read = chargeableUsage(bad, { requestBytes: 1000, completionTokenCeiling: 32_768 })!;
    expect(settledChargeForUsage(price, read, bad)).toMatchObject({ basis: "LIST_FALLBACK", fallback: "USAGE_MALFORMED" });
  });
  it("the gateway hands the charge the usage block exactly as it arrived, and reads the thinking and the cache counts", async () => {
    const usage = usageOf({ prompt: 5210, written: 5207, read: 0, completion: 87, reasoning: 67 });
    const { gateway, artifacts } = lunaGateway(lunaReply("{}", usage));
    const { charged, envelope } = recordingEnvelope();
    const result = await gateway.call({ ...AT_HIGH, costEnvelope: envelope });
    expect(result).toMatchObject({ content: "{}", model: LUNA, maker: "OpenAI", reasoningTokens: 67, answerTokens: 20, cachedInputTokens: 0 });
    expect(charged.map(observed => observed.usage)).toEqual([usage]);
    expect(artifacts[0]!.metadata).toMatchObject({ usage: { prompt_tokens: 5210, completion_tokens: 87, total_tokens: 5297 } });
  });
});
