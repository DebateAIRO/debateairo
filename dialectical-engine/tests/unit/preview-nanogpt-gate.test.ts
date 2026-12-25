/**
 * The app side of the NanoGPT gate. OpenAI's GPT-6 Luna, served through NanoGPT under NanoGPT's own model id, is a
 * reviewed row keyed by its provider (parity with the gate's own file); the config names the NanoGPT gate's socket; the
 * guarded fetch routes by the exact URL to that gate only and sends only the body that gate accepts (the answer limit as
 * `max_completion_tokens`); the gateway and the discovery probe build that body; the gateway reads
 * NanoGPT's real replies, with their extra members, and counts their tokens. The site now calls the same model at OpenAI
 * itself (tests/unit/openai-gate.test.ts), and the Provider Register does not list NanoGPT, so nothing is sent to it: every
 * call is refused before its gate. The row and the gate stay for the records already made, and so does what the code would
 * send: the body checks below put NanoGPT on the list for themselves, which also shows that one entry is all it takes.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chargeMicrosForUsage, chargeableUsage, settledChargeForUsage } from "@debateai/budget";
import {
  OpenAICompatibleProviderGateway, PREVIEW_CALL_TIER_LIMITS, PREVIEW_GATE_SOCKET_KEYS,
  PREVIEW_MODEL_ROWS, PREVIEW_MODEL_ROWS_BY_PROVIDER, PREVIEW_NANOGPT_BASE_URL, PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL,
  PREVIEW_PROVIDER_NAMES, PREVIEW_PROVIDER_SOCKET_KEYS, PREVIEW_REVIEWED_PROVIDER_REFS, PROVIDER_CONTENT_LENGTH_EXCEEDED,
  ProviderContentUnacceptedError, assertPreviewLineUpSeatable, assertPreviewProviderTargets, assertPreviewRoleTargets, createPreviewGuardedFetch,
  observeProviderTarget, parsePreviewEnvironmentConfig, parsePreviewLineUp, parsePreviewProviderTestConfig, parseProviderDiscoveryTargets,
  previewCallTierOfBody, previewModelRow, previewModelRowForRef, previewModelSeatable, previewNanoUsdText, previewOutputTokensMember, previewProbeControls,
  previewProviderSocket, previewRefsAreReviewedSet, previewReservationNanoUsd, previewRostersHonourMakerRule, previewTargetChargePrice,
  previewTargetGatewayControls, previewTargetJsonRow, previewVendorPrices, providerCompaniesOfTargets, providerTargetGatewayControls,
  ProviderCallFailedError, providerTargetPrice, readRecordedProviderReply, withPreviewProviderCallPolicy,
  type OpenAICompatibleGatewayOptions, type PreviewBudgetExecution, type PreviewBudgetPort, type ProviderCallRequest,
  type ProviderCostEnvelopeSeam, type ProviderDiscoveryTarget
} from "@debateai/providers";
import { previewGateKeyOf } from "../../apps/api/src/preview-budget-estimate.js";
import { PREVIEW_MODEL_MAKERS, parsePreviewRosterFlag, previewRostersOfRoomRead } from "../../apps/ui/lib/previewPlanRoster.js";
import { NANOGPT_PROVIDER, providerRegister } from "../../apps/ui/lib/legal/pages.js";
import { framedFixturePacket } from "../support/framed-packet.js";

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
/** DeepSeek's older build: a reviewed row no new version may seat (`replaced`). */
const DEEPSEEK_OLDER = "deepseek-ai/DeepSeek-V4.1-Flash";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const QWEN = "Qwen/Qwen3.8-Flash";
const HAIKU = "claude-haiku-5-5";
/** GPT-6 Luna's id on Amazon Bedrock, whose route was removed: no reviewed row, so refused wherever it appears. */
const LUNA_BEDROCK = "us.openai.gpt-6-luna";
/** Amazon Bedrock's old chat completions address: no gate behind it any more. */
const BEDROCK_URL = "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/chat/completions";
const LUNA = "openai/gpt-6-luna";
const LUNA_REF = "preview:gpt-6-luna-nanogpt";
/** The same model at OpenAI itself, the row that replaces this one. */
const LUNA_OPENAI = "gpt-6-luna";
const LUNA_OPENAI_REF = "preview:gpt-6-luna-openai";
const DEEPINFRA_URL = "https://api.deepinfra.com/v1/openai/chat/completions";
const BASE = { deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", scope_id: "preview-fixture" };
const ANTHROPIC_SOCKET = "/run/debateai-v3-preview/anthropic-budget-v1.sock";
const NANOGPT_SOCKET = "/run/debateai-v3-preview/nanogpt-budget-v1.sock";
/** Luna through NanoGPT beside the five earlier models, on both plans. */
const SIX = [GLM, DEEPSEEK, MIMO, QWEN, HAIKU, LUNA];
const CONFIG = { ...BASE, anthropic_budget_socket: ANTHROPIC_SOCKET, nanogpt_budget_socket: NANOGPT_SOCKET,
  free_model_ids: SIX, premium_model_ids: SIX };
const parse = (value: unknown) => parsePreviewProviderTestConfig(JSON.stringify(value));
const messages = [{ role: "user", content: "synthetic" }];

const fixtureFile = JSON.parse(readFileSync(new URL("./fixtures/preview-model-rows-nanogpt.json", import.meta.url), "utf8")) as {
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
  const executions: Record<string, PreviewBudgetExecution[]> = { deepinfra: [], anthropic: [], nanogpt: [] };
  const port = (name: string, reply: (input: PreviewBudgetExecution) => string): PreviewBudgetPort =>
    ({ execute: async input => { executions[name]!.push(input); return { status: 200, body: reply(input) }; } });
  return { executions, port };
}
/** A Chat Completions answer in NanoGPT's shape, cut down to the members the tests below need; made up. */
const lunaReply = (text = "OK", finish = "stop") => JSON.stringify({ id: "chatcmpl-synthetic", object: "chat.completion", model: LUNA,
  choices: [{ index: 0, message: { role: "assistant", content: text, refusal: null }, logprobs: null, finish_reason: finish }],
  usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } });
const lunaBody = (change: Record<string, unknown> = {}) =>
  ({ model: LUNA, max_completion_tokens: 1024, reasoning_effort: "high", messages, ...change });

/*
 * Four of the seven replies NanoGPT gave on 2026-11-28 to the body this connection sends, as they arrived except that the
 * long thinking text is shortened; every member name and number is real.
 */
/** Thinking set to high: the message carries `reasoning`; 67 of the 87 completion tokens are thinking. */
const REAL_THINKING = String.raw`{"id": "chatcmpl-b24aab62-1a7d-42e5-9a26-e136dc72e957", "object": "chat.completion", "created": 1795889421, "model": "openai/gpt-6-luna", "choices": [{"index": 0, "message": {"role": "assistant", "content": "$18.00, $36.00, $43.50", "refusal": null, "reasoning": "**Solving for amounts**\n\nI\u2019m working on finding the values for x in the equation... (298 characters)"}, "logprobs": null, "finish_reason": "stop"}], "usage": {"prompt_tokens": 49, "completion_tokens": 87, "total_tokens": 136, "reasoning_tokens": 67, "completion_tokens_details": {"reasoning_tokens": 67, "audio_tokens": 0, "accepted_prediction_tokens": 0, "rejected_prediction_tokens": 0}, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "prompt_tokens_details": {"cache_write_tokens": 0, "cached_tokens": 0, "audio_tokens": 0}, "citation_tokens": 0, "num_search_queries": 0, "input_tokens": 49, "cost": 4.84e-05, "currency": "USD"}, "service_tier": "default", "system_fingerprint": "fp_79b3ad72-8bc4-4aee-baa2-bf99933b9a91", "x_nanogpt_pricing": {"amount": 4.84e-05, "currency": "USD", "cost": 4.84e-05, "inputTokens": 49, "outputTokens": 87, "cacheCreationInputTokens": 0, "cacheReadInputTokens": 0, "cacheCost": 0, "requestId": "req_be6c3f97-3158-45bb-8675-477337a07983", "costUsd": 4.84e-05, "usdCost": 4.84e-05, "paymentSource": "USD", "billedToTeam": false, "billedTeamId": null, "billedTeamName": null, "usageSource": "provider", "cacheUsageReported": true}}`;
/** A long question, first time: NanoGPT wrote 5,207 of its 5,210 prompt tokens to its cache without being asked. */
const REAL_CACHE_WRITE = String.raw`{"id": "chatcmpl-dc1af2b1-5bc4-4a3d-931e-ef3cf02a6f0b", "object": "chat.completion", "created": 1795889425, "model": "openai/gpt-6-luna", "choices": [{"index": 0, "message": {"role": "assistant", "content": "OK", "refusal": null}, "logprobs": null, "finish_reason": "stop"}], "usage": {"prompt_tokens": 5210, "completion_tokens": 5, "total_tokens": 5215, "reasoning_tokens": 0, "completion_tokens_details": {"reasoning_tokens": 0, "audio_tokens": 0, "accepted_prediction_tokens": 0, "rejected_prediction_tokens": 0}, "cache_creation_input_tokens": 5207, "cache_read_input_tokens": 0, "prompt_tokens_details": {"cache_write_tokens": 5207, "cached_tokens": 0, "audio_tokens": 0}, "citation_tokens": 0, "num_search_queries": 0, "input_tokens": 3, "cost": 0.0006536749999999999, "currency": "USD"}, "service_tier": "default", "system_fingerprint": "fp_d08c81ed-4847-446d-9fca-b87640f585d2", "x_nanogpt_pricing": {"amount": 0.0006536749999999999, "currency": "USD", "cost": 0.0006536749999999999, "inputTokens": 5210, "outputTokens": 5, "cacheCreationInputTokens": 5207, "cacheReadInputTokens": 0, "cacheCost": 0.000650875, "requestId": "req_a0286207-91fe-4a70-9aa4-e3aecfad2de8", "costUsd": 0.0006536749999999999, "usdCost": 0.0006536749999999999, "paymentSource": "USD", "billedToTeam": false, "billedTeamId": null, "billedTeamName": null, "promptCacheOutcome": {"requested": false, "enabledForDispatch": false, "supported": true, "status": "write_only", "readTokens": 0, "writeTokens": 5207}, "usageSource": "provider", "cacheUsageReported": true}, "x_nanogpt_cache": {"requested": false, "enabledForDispatch": false, "supported": true, "status": "write_only", "readTokens": 0, "writeTokens": 5207}}`;
/** The same question again: the 5,207 tokens read back from the cache. */
const REAL_CACHE_READ = String.raw`{"id": "chatcmpl-bbc0f96d-f163-4f78-a564-dc5f568a24c1", "object": "chat.completion", "created": 1795889432, "model": "openai/gpt-6-luna", "choices": [{"index": 0, "message": {"role": "assistant", "content": "OK", "refusal": null}, "logprobs": null, "finish_reason": "stop"}], "usage": {"prompt_tokens": 5210, "completion_tokens": 5, "total_tokens": 5215, "reasoning_tokens": 0, "completion_tokens_details": {"reasoning_tokens": 0, "audio_tokens": 0, "accepted_prediction_tokens": 0, "rejected_prediction_tokens": 0}, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 5207, "prompt_tokens_details": {"cache_write_tokens": 0, "cached_tokens": 5207, "audio_tokens": 0}, "citation_tokens": 0, "num_search_queries": 0, "input_tokens": 3, "cost": 5.487e-05, "currency": "USD"}, "service_tier": "default", "system_fingerprint": "fp_e66c9c49-eb86-4100-9e17-6825c800f06e", "x_nanogpt_pricing": {"amount": 5.487e-05, "currency": "USD", "cost": 5.487e-05, "inputTokens": 5210, "outputTokens": 5, "cacheCreationInputTokens": 0, "cacheReadInputTokens": 5207, "cacheCost": 5.207e-05, "requestId": "req_0f6422c3-7d10-47f2-802a-3e1427bc08dd", "costUsd": 5.487e-05, "usdCost": 5.487e-05, "paymentSource": "USD", "billedToTeam": false, "billedTeamId": null, "billedTeamName": null, "promptCacheOutcome": {"requested": false, "enabledForDispatch": false, "supported": true, "status": "hit", "readTokens": 5207, "writeTokens": 0}, "usageSource": "provider", "cacheUsageReported": true}, "x_nanogpt_cache": {"requested": false, "enabledForDispatch": false, "supported": true, "status": "hit", "readTokens": 5207, "writeTokens": 0}}`;
/** An answer limit of 16, too small to finish: `finish_reason` "length". */
const REAL_CUT_OFF = String.raw`{"id": "chatcmpl-357c102d-04bf-4f0d-bc5e-c315c6805a84", "object": "chat.completion", "created": 1795889434, "model": "openai/gpt-6-luna", "choices": [{"index": 0, "message": {"role": "assistant", "content": "The sky appears blue because of the way sunlight interacts with Earth\u2019s", "refusal": null}, "logprobs": null, "finish_reason": "length"}], "usage": {"prompt_tokens": 18, "completion_tokens": 16, "total_tokens": 34, "reasoning_tokens": 0, "completion_tokens_details": {"reasoning_tokens": 0, "audio_tokens": 0, "accepted_prediction_tokens": 0, "rejected_prediction_tokens": 0}, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0, "prompt_tokens_details": {"cache_write_tokens": 0, "cached_tokens": 0, "audio_tokens": 0}, "citation_tokens": 0, "num_search_queries": 0, "input_tokens": 18, "cost": 9.8e-06, "currency": "USD"}, "service_tier": "default", "system_fingerprint": "fp_d8bf3d75-ef10-454a-a5bf-de6a8f07e268", "x_nanogpt_pricing": {"amount": 9.8e-06, "currency": "USD", "cost": 9.8e-06, "inputTokens": 18, "outputTokens": 16, "cacheCreationInputTokens": 0, "cacheReadInputTokens": 0, "cacheCost": 0, "requestId": "req_fd3ba86b-5746-4d0d-b95c-a5c73f61aaa9", "costUsd": 9.8e-06, "usdCost": 9.8e-06, "paymentSource": "USD", "billedToTeam": false, "billedTeamId": null, "billedTeamName": null, "usageSource": "provider", "cacheUsageReported": true}}`;
type RealUsage = Readonly<{ prompt_tokens: number; completion_tokens: number; total_tokens: number; reasoning_tokens: number;
  cache_creation_input_tokens: number; cache_read_input_tokens: number; input_tokens: number; cost: number }>;
const usageOf = (reply: string): RealUsage => (JSON.parse(reply) as { usage: RealUsage }).usage;

/** Whether NanoGPT is on the list of companies text may be sent to, for one test: never on the real list. */
const list = vi.hoisted(() => ({ nanogpt: false }));
vi.mock("../../packages/providers/src/register-companies.js", async (original) => {
  const real = await original<typeof import("../../packages/providers/src/register-companies.js")>();
  return { ...real, previewRowMayBeAsked: (row: { provider: string } | undefined) => (list.nanogpt && row?.provider === "nanogpt") || real.previewRowMayBeAsked(row as never) };
});
const nanogptListed = () => { beforeEach(() => { list.nanogpt = true; }); afterEach(() => { list.nanogpt = false; }); };

describe("the NanoGPT row equals its parity file and keeps the per-call caps", () => {
  it("is a provider-keyed addition: the six earlier rows first, then GPT-6 Luna under NanoGPT's id, then at OpenAI", () => {
    expect(PREVIEW_PROVIDER_NAMES).toEqual(["deepinfra", "anthropic", "nanogpt", "openai"]);
    expect(PREVIEW_MODEL_ROWS_BY_PROVIDER.nanogpt.map(row => row.model)).toEqual([LUNA]);
    expect(PREVIEW_MODEL_ROWS.map(row => row.model)).toEqual([GLM, DEEPSEEK_OLDER, DEEPSEEK, MIMO, QWEN, HAIKU, LUNA, LUNA_OPENAI]);
    expect(PREVIEW_REVIEWED_PROVIDER_REFS.slice(-3)).toEqual(["preview:claude-haiku-5-5", LUNA_REF, LUNA_OPENAI_REF]);
    expect(previewModelRowForRef(LUNA_REF)?.model).toBe(LUNA);
    expect(previewGateKeyOf(LUNA)).toBe("nanogpt");
    expect(previewGateKeyOf(LUNA_BEDROCK)).toBeUndefined();
  });
  it("field for field, the row the gate reserves at", () => {
    expect([fixtureFile.schema, fixtureFile.provider]).toEqual(["preview-model-rows-v2", "nanogpt"]);
    expect(PREVIEW_MODEL_ROWS_BY_PROVIDER.nanogpt.map(row => ({ model: row.model, maker: row.maker, input_usd_per_m: row.inputUsdPerM,
      output_usd_per_m: row.outputUsdPerM, input_nano_usd_per_token: Number(row.inputNanoUsdPerToken),
      output_nano_usd_per_token: Number(row.outputNanoUsdPerToken), output_bound: row.outputBound, efforts: row.efforts,
      json_object: row.jsonObject,
      worst_case_reservation_usd: previewNanoUsdText(previewReservationNanoUsd(row, fixtureFile.reservation.worst_case_request_bytes)),
      // The ceiling: the largest standard request at the upper step's hold prices.
      ceiling_reservation_usd: previewNanoUsdText(BigInt(fixtureFile.reservation.worst_case_request_bytes + fixtureFile.reservation.overhead_bytes)
        * row.upperStep!.inputNanoUsdPerToken + BigInt(row.outputBound) * row.upperStep!.outputNanoUsdPerToken) })))
      .toEqual(fixtureFile.rows);
    const luna = previewModelRow(LUNA)!;
    expect([luna.provider, luna.baseUrl, luna.adapterKind, luna.contextWindowTokens])
      .toEqual(["nanogpt", PREVIEW_NANOGPT_BASE_URL, "openai-compatible-http", 1_050_000]);
    expect(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL).toBe(`${PREVIEW_NANOGPT_BASE_URL}/chat/completions`);
    expect(new URL(PREVIEW_NANOGPT_BASE_URL).hostname).toBe("api.nano-gpt.com");
    expect(luna.upperStep).toEqual({ aboveChargedInputTokens: fixtureFile.reservation.step_tokens,
      inputUsdPerM: fixtureFile.reservation.upper_input_usd_per_m, outputUsdPerM: fixtureFile.reservation.upper_output_usd_per_m,
      inputNanoUsdPerToken: 250n, outputNanoUsdPerToken: 750n });
    // The hold price already covers a cache write, so the row has no separate cache-write price and no vendor price steps.
    // The site calls the model at OpenAI now, so no new settings version may seat this row (`notServedToUs`).
    expect([luna.cacheWriteInputUsdPerM, luna.sampling, luna.partnerServed, luna.notServedToUs, previewVendorPrices(luna)])
      .toEqual([undefined, undefined, undefined, true, undefined]);
    expect(() => previewReservationNanoUsd(luna, 100, { cacheWrite: true })).toThrow("PREVIEW_MODEL_ROW_CANNOT_CACHE");
    expect(luna.defaultEffort).toBe("high");
    expect([...luna.effortsByStrength]).toEqual(["high", "medium", "low", "none"]);
    // The answer bounds and thinking menu: the standard cap, the model's own maximum, the slow rows' story allowance.
    expect([luna.outputBound, luna.finalWriterOutputBound, luna.storytellerTokenCeiling, luna.storyCheckerTokenCeiling, [...luna.efforts]])
      .toEqual([32_768, 128_000, 16_384, 8192, ["high", "medium", "low", "none"]]);
  });
  it("the hold prices are NanoGPT's cache-write prices: no input token of either step can cost more", () => {
    const luna = previewModelRow(LUNA)!;
    const [lower, upper] = fixtureFile.settlement_steps;
    expect([lower!.prompt_tokens_up_to, upper!.prompt_tokens_up_to]).toEqual([fixtureFile.reservation.step_tokens, null]);
    expect([luna.inputUsdPerM, luna.outputUsdPerM]).toEqual([lower!.cache_write_usd_per_m, lower!.output_usd_per_m]);
    expect([luna.upperStep!.inputUsdPerM, luna.upperStep!.outputUsdPerM]).toEqual([upper!.cache_write_usd_per_m, upper!.output_usd_per_m]);
    const usd = (text: string) => Number(text);
    for (const step of [lower!, upper!]) {
      const hold = step === lower ? usd(luna.inputUsdPerM) : usd(luna.upperStep!.inputUsdPerM);
      for (const price of [step.input_usd_per_m, step.cache_write_usd_per_m, step.cache_read_usd_per_m]) expect(usd(price)).toBeLessThanOrEqual(hold);
    }
  });
  it("a full standard request holds at the row's prices, a full final writer's at the upper step's, both under their caps", () => {
    const luna = previewModelRow(LUNA)!;
    const overhead = BigInt(fixtureFile.reservation.overhead_bytes);
    const standard = previewReservationNanoUsd(luna, 256 * 1024);
    expect(standard).toBe((262_144n + overhead) * luna.inputNanoUsdPerToken + 32_768n * luna.outputNanoUsdPerToken);
    expect(PREVIEW_CALL_TIER_LIMITS.STANDARD.perCallCapUsd.nanogpt).toBe(fixtureFile.reservation.per_call_cap_usd);
    expect(standard < 250_000_000n).toBe(true);
    const finalWriter = previewReservationNanoUsd(luna, fixtureFile.final_writer.request_bytes, { tier: "FINAL_WRITER" });
    expect(previewNanoUsdText(finalWriter)).toBe(fixtureFile.final_writer.rows[0]!.worst_case_reservation_usd);
    expect(PREVIEW_CALL_TIER_LIMITS.FINAL_WRITER.perCallCapUsd.nanogpt).toBe(fixtureFile.final_writer.per_call_cap_usd);
    expect(finalWriter < 750_000_000n).toBe(true);
    expect(luna.finalWriterOutputBound).toBe(fixtureFile.final_writer.rows[0]!.output_bound);
    expect(fixtureFile.final_writer.rows[0]!.model).toBe(LUNA);
  });
  it("bytes + 2048 up to the step reserve at the row's prices; one byte more at the upper step (the gate's own rule)", () => {
    const luna = previewModelRow(LUNA)!;
    const step = fixtureFile.reservation.step_tokens;
    expect(previewReservationNanoUsd(luna, step - 2048)).toBe(BigInt(step) * 125n + 32_768n * 500n);
    expect(previewReservationNanoUsd(luna, step - 2047)).toBe(BigInt(step + 1) * 250n + 32_768n * 750n);
  });
  it("the UI's maker table mirrors every reviewed row, and reads Luna as OpenAI's", () => {
    expect(PREVIEW_MODEL_MAKERS).toEqual(Object.fromEntries(PREVIEW_MODEL_ROWS.map(row => [row.model, row.maker])));
    expect(PREVIEW_MODEL_MAKERS[LUNA]).toBe("OpenAI");
    expect(previewRostersOfRoomRead({ free: SIX, premium: SIX })).toEqual({ free: SIX, premium: SIX });
    expect(parsePreviewRosterFlag(JSON.stringify({ free: [LUNA], premium: [GLM, LUNA] }))).toBeUndefined();
  });
  it("Luna alone is one maker: a list of Luna only never counts as two makers", () => {
    expect(previewRostersHonourMakerRule([LUNA], [GLM, DEEPSEEK])).toBe(false);
    expect(previewRostersHonourMakerRule([LUNA, GLM], [GLM, DEEPSEEK])).toBe(true);
  });
  it("a new line-up may seat OpenAI's Luna and no longer NanoGPT's; a sealed one that seats it is still read; Amazon's id is no reviewed model", () => {
    expect([previewModelSeatable(LUNA), previewModelSeatable(LUNA_OPENAI), previewModelSeatable(LUNA_BEDROCK)]).toEqual([false, true, false]);
    // Qwen is left out: its own mark (partnerServed) keeps it out of new line-ups.
    const seatable = [GLM, DEEPSEEK, MIMO, HAIKU, LUNA_OPENAI];
    expect(() => assertPreviewLineUpSeatable({ free_model_ids: seatable, premium_model_ids: seatable })).not.toThrow();
    expect(() => assertPreviewLineUpSeatable({ free_model_ids: seatable, premium_model_ids: [GLM, LUNA] }))
      .toThrow("PREVIEW_LINE_UP_POLICY_INVALID:premium_model_ids:not_served_to_us");
    expect(parsePreviewLineUp({ free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, HAIKU, LUNA], thinking_levels: null }).premium_model_ids)
      .toEqual([GLM, HAIKU, LUNA]);
    expect(() => parsePreviewLineUp({ free_model_ids: seatable, premium_model_ids: [...seatable, LUNA_BEDROCK], thinking_levels: null }))
      .toThrow("PREVIEW_LINE_UP_POLICY_INVALID:premium_model_ids:unreviewed");
  });
});

describe("configuration names the NanoGPT gate's socket", () => {
  it("accepts NanoGPT's Luna on both plans with its socket, and keeps the sockets apart", () => {
    const config = parse(CONFIG)!;
    expect([config.free_model_ids, config.premium_model_ids]).toEqual([SIX, SIX]);
    expect(previewProviderSocket(config, "nanogpt")).toBe(NANOGPT_SOCKET);
    expect(previewProviderSocket(config, "anthropic")).toBe(ANTHROPIC_SOCKET);
    expect(previewProviderSocket(config, "deepinfra")).toBe(BASE.budget_socket);
    expect(PREVIEW_PROVIDER_SOCKET_KEYS).toEqual({ anthropic: "anthropic_budget_socket", nanogpt: "nanogpt_budget_socket",
      openai: "openai_budget_socket" });
    expect(PREVIEW_GATE_SOCKET_KEYS.nanogpt).toBe("nanogpt_budget_socket");
    // The socket may be set before Luna is in a roster (the gate is installed, not yet used).
    expect(parse({ ...CONFIG, free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, DEEPSEEK] }))
      .toMatchObject({ nanogpt_budget_socket: NANOGPT_SOCKET });
  });
  it("the sockets-only form (the server's) carries it, and a line-up with NanoGPT's Luna needs it", () => {
    const sockets = { ...BASE, anthropic_budget_socket: ANTHROPIC_SOCKET, nanogpt_budget_socket: NANOGPT_SOCKET };
    expect(parsePreviewEnvironmentConfig(JSON.stringify(sockets))).toEqual({ gate: sockets, envLineUp: null });
    expect(parsePreviewLineUp({ free_model_ids: SIX, premium_model_ids: SIX, thinking_levels: null }).free_model_ids).toEqual(SIX);
    expect(() => parsePreviewLineUp({ free_model_ids: [LUNA], premium_model_ids: SIX, thinking_levels: null })).toThrow("PREVIEW_LINE_UP_POLICY_INVALID:maker_rule");
    expect(() => parsePreviewLineUp({ free_model_ids: ["openai/gpt-6-luna:online", GLM], premium_model_ids: SIX, thinking_levels: null }))
      .toThrow("PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:unreviewed");
  });
  it.each([
    ["NanoGPT's Luna in a roster without the NanoGPT socket", { ...CONFIG, nanogpt_budget_socket: undefined }],
    ["Amazon's Luna id in a roster", { ...CONFIG, free_model_ids: [GLM, LUNA_BEDROCK] }],
    ["the NanoGPT socket equal to the Anthropic socket", { ...CONFIG, nanogpt_budget_socket: ANTHROPIC_SOCKET }],
    ["the NanoGPT socket equal to the DeepInfra socket", { ...CONFIG, nanogpt_budget_socket: BASE.budget_socket }],
    ["a NanoGPT socket outside the preview folder", { ...CONFIG, nanogpt_budget_socket: "/tmp/nanogpt-budget-v1.sock" }],
    ["a non-string NanoGPT socket", { ...CONFIG, nanogpt_budget_socket: 1 }],
    ["NanoGPT's web-search variant of the model", { ...CONFIG, free_model_ids: [GLM, "openai/gpt-6-luna:online"] }],
    ["a Free roster of Luna alone while several makers exist", { ...CONFIG, free_model_ids: [LUNA] }]
  ])("refuses %s", (_name, value) => {
    expect(() => parse(JSON.parse(JSON.stringify(value)))).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
  });
  it("boot refuses a register role on NanoGPT's Luna when the config names no NanoGPT gate", () => {
    const declared = targets(PREVIEW_REVIEWED_PROVIDER_REFS);
    const withoutSocket = parse({ ...BASE, anthropic_budget_socket: ANTHROPIC_SOCKET,
      free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, DEEPSEEK, HAIKU] })!;
    expect(() => assertPreviewRoleTargets(withoutSocket, declared, ["preview:fixture-a", LUNA_REF])).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    expect(() => assertPreviewRoleTargets(withoutSocket, declared, ["preview:fixture-a", "preview:claude-haiku-5-5"])).not.toThrow();
    expect(() => assertPreviewRoleTargets(parse(CONFIG)!, declared, ["preview:fixture-a", LUNA_REF])).not.toThrow();
  });
});

describe("the NanoGPT target is checked against its row, and older reviewed sets keep booting", () => {
  it("accepts the full reviewed set and the set from before this gate", () => {
    expect(() => assertPreviewProviderTargets(parse(CONFIG)!, targets(PREVIEW_REVIEWED_PROVIDER_REFS))).not.toThrow();
    const before = PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => ref !== LUNA_REF && ref !== LUNA_OPENAI_REF);
    for (const refs of [before, [...before, LUNA_REF], PREVIEW_REVIEWED_PROVIDER_REFS]) expect(previewRefsAreReviewedSet(refs), refs.join()).toBe(true);
    expect(() => assertPreviewProviderTargets(parse(CONFIG), targets(before))).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    expect(previewRefsAreReviewedSet([LUNA_REF])).toBe(false);
    // Register order: NanoGPT's ref after Haiku's, and before OpenAI's.
    expect(previewRefsAreReviewedSet([...before.slice(0, -1), LUNA_REF, before.at(-1)!])).toBe(false);
    expect(previewRefsAreReviewedSet([...before, LUNA_OPENAI_REF, LUNA_REF])).toBe(false);
  });
  it("its declared row is the reviewed one: the address, the thinking switch, the hold price", () => {
    expect(previewTargetJsonRow(LUNA_REF)).toMatchObject({ provider_ref: LUNA_REF, base_url: PREVIEW_NANOGPT_BASE_URL, model: LUNA,
      thinking_parameter: "reasoning_effort", thinking_levels: ["high"], context_window_tokens: 1_050_000,
      input_price_micros_per_million: 125_000, output_price_micros_per_million: 500_000 });
  });
  it.each([
    ["another window", { context_window_tokens: 1_048_576 }],
    ["another price", { input_price_micros_per_million: 100_000 }],
    ["Amazon's model id", { model: LUNA_BEDROCK }],
    ["the web-search variant's model id", { model: "openai/gpt-6-luna:online" }],
    ["NanoGPT's shorter address", { base_url: "https://api.nano-gpt.com/v1" }],
    ["Amazon's address", { base_url: "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1" }],
    ["no thinking switch", { thinking_parameter: undefined, thinking_levels: undefined }],
    ["a credential header", { authorization_header: "synthetic-not-a-key" }]
  ])("refuses a NanoGPT Luna target with %s", (_name, change) => {
    expect(() => assertPreviewProviderTargets(parse(CONFIG), targets(PREVIEW_REVIEWED_PROVIDER_REFS, change))).toThrow();
  });
  it("the providers page no longer counts NanoGPT's host: no new debate's text goes there", () => {
    expect(providerCompaniesOfTargets(targets(PREVIEW_REVIEWED_PROVIDER_REFS))).toEqual(["anthropic", "deepinfra", "openai"]);
    expect(providerCompaniesOfTargets(targets(PREVIEW_REVIEWED_PROVIDER_REFS.filter(ref => ref !== LUNA_OPENAI_REF))))
      .toEqual(["anthropic", "deepinfra"]);
  });
  it("the Register's NanoGPT entry holds the facts known so far, and says what is declared but not confirmed", () => {
    expect(providerRegister(["nanogpt"])[0]).toBe(NANOGPT_PROVIDER);
    expect(providerRegister(null).map(entry => entry.key)).toEqual(["claude", "deepinfra", "openai", "perplexity", "support"]);
    expect(providerRegister(["amazon", "nanogpt", "deepinfra"]).map(entry => entry.key).slice(0, 3)).toEqual(["deepinfra", "amazon", "nanogpt"]);
    expect(NANOGPT_PROVIDER).toMatchObject({ key: "nanogpt", provider: "NanoGPT (OpenAI models)", models: "GPT-6 Luna (OpenAI)",
      entity: "NanoGPT LLC", homeCountryKey: "legal.providers.unitedStates", locationKey: "legal.providers.locationNanoGpt",
      retentionKey: "legal.providers.retentionNanoGpt", zeroRetention: "unconfirmed", training: "unconfirmed",
      basisKey: "legal.providers.basisNanoGpt", contact: "support@nano-gpt.com", checkedOn: "2026-11-28", purposesConfirmed: true,
      purposes: ["arguments", "judging", "story", "suggestPaths", "readPages"] });
    const english = JSON.parse(readFileSync(new URL("../../apps/ui/messages/en/legal.json", import.meta.url), "utf8")) as Record<string, string>;
    expect(english["legal.providers.locationNanoGpt"]).toBe("NanoGPT is based in the United States. It passes the text to another company that runs the model, and has not told us which company or in which country; we have written to NanoGPT to confirm this. This model cannot be kept inside the European Union");
    expect(english["legal.providers.retentionNanoGpt"]).toBe("NanoGPT says it does not keep prompts or answers. Our key is set so that a request goes only to a route whose provider declares that it keeps none either, or the request fails. NanoGPT calls this best effort, because it cannot inspect that provider");
    expect(english["legal.providers.basisNanoGpt"]).toBe("Not confirmed. NanoGPT's published terms name no transfer mechanism; we have asked NanoGPT for its data processing agreement and the safeguard it rests on");
  });
});

describe("NanoGPT is not on the Provider Register", () => {
  it("a well-formed call is refused by a code of its own before its gate is asked, whether the gate is configured or not", async () => {
    const { executions, port } = recordingPorts();
    for (const ports of [{ nanogpt: port("nanogpt", () => lunaReply()) }, { deepinfra: port("deepinfra", () => "{}") }]) {
      await expect(createPreviewGuardedFetch(ports)(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(lunaBody()) }))
        .rejects.toMatchObject({ gateCode: "COMPANY_NOT_ON_REGISTER" });
    }
    expect(executions.nanogpt ?? []).toEqual([]);
    expect(executions.deepinfra ?? []).toEqual([]);
  });
  it("its gateway records one refused attempt that costs nothing, and its probe finds it absent", async () => {
    const { target, gateway, executions, artifacts, ledger } = lunaGateway(lunaReply("{}"));
    const { charged, envelope } = recordingEnvelope();
    await expect(gateway.call({ ...AT_HIGH, costEnvelope: envelope })).rejects.toBeInstanceOf(ProviderCallFailedError);
    expect([ledger.map(entry => entry.outcome), artifacts, charged]).toEqual([["REFUSED"], [], []]);
    const { port } = recordingPorts();
    const observed = await observeProviderTarget({ target, timeoutMs: 5_000, clock: () => new Date(),
      fetchImplementation: createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => lunaReply()) }), ...previewProbeControls(target) });
    expect(observed).toMatchObject({ state: "ABSENT", failureCode: "PROVIDER_PROBE_NOT_ON_REGISTER" });
    expect(executions.nanogpt ?? []).toEqual([]);
  });
});

describe("the guarded fetch routes by exact URL, each call only to its own provider's gate", () => {
  nanogptListed();
  it("sends a NanoGPT Luna body to the NanoGPT gate only, never across, and nothing to Amazon's old address", async () => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ deepinfra: port("deepinfra", () => "{}"),
      nanogpt: port("nanogpt", () => lunaReply()) });
    await fetcher(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(lunaBody()) });
    expect(executions.nanogpt!.map(execution => JSON.parse(execution.requestBody).model)).toEqual([LUNA]);
    for (const [url, model] of [[BEDROCK_URL, LUNA], [BEDROCK_URL, LUNA_BEDROCK], [PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, LUNA_BEDROCK],
      [DEEPINFRA_URL, LUNA], [PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, GLM]] as const) {
      await expect(fetcher(url, { method: "POST", body: JSON.stringify(lunaBody({ model })) }), `${model} at ${url}`)
        .rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    await expect(fetcher(DEEPINFRA_URL, { method: "POST", body: JSON.stringify({ model: LUNA, reasoning_effort: "high", max_tokens: 8, messages }) }))
      .rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    for (const url of [`${PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL}?x=1`, `${PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL}/`,
      "http://api.nano-gpt.com/api/v1/chat/completions",
      "https://api.nano-gpt.com/v1/chat/completions",
      "https://api.nano-gpt.com/api/v1/responses",
      "https://api.nano-gpt.com/api/v1legacy/chat/completions",
      "https://nano-gpt.com/api/v1/chat/completions"]) {
      await expect(fetcher(url, { method: "POST", body: JSON.stringify(lunaBody()) }), url).rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    expect([executions.nanogpt!.length, executions.deepinfra!.length]).toEqual([1, 0]);
  });
  it("reserves a NanoGPT Luna call at its step's hold prices, with the exact body", async () => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => lunaReply()) });
    const small = JSON.stringify(lunaBody({ max_completion_tokens: 32_768 }));
    // A final writer's body, above the price step: the upper step's hold prices and the row's own maximum.
    const large = JSON.stringify(lunaBody({ max_completion_tokens: 128_000, messages: [{ role: "user", content: "x".repeat(300_000) }] }));
    await fetcher(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", body: small });
    await fetcher(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", body: large });
    const [first, second] = executions.nanogpt!;
    expect([first!.requestBody, second!.requestBody]).toEqual([small, large]);
    expect(first!.reservedUsd).toBe(previewNanoUsdText(BigInt(Buffer.byteLength(small) + 2048) * 125n + 32_768n * 500n));
    expect(first!.callTier).toBeUndefined();
    expect(second!.reservedUsd).toBe(previewNanoUsdText(BigInt(Buffer.byteLength(large) + 2048) * 250n + 128_000n * 750n));
    expect(second!.callTier).toBe("FINAL_WRITER");
    expect(previewCallTierOfBody(previewModelRow(LUNA)!, 1000, 32_769)).toBe("FINAL_WRITER");
  });
  it("accepts every level on the reviewed menu", async () => {
    for (const effort of ["high", "medium", "low", "none"]) {
      const { executions, port } = recordingPorts();
      const fetcher = createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => lunaReply()) });
      await fetcher(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(lunaBody({ reasoning_effort: effort })) });
      expect(executions.nanogpt, effort).toHaveLength(1);
    }
  });
  it.each([
    ["max_tokens beside the limit", { max_tokens: 1024 }],
    ["max_tokens in place of the limit", { max_completion_tokens: undefined, max_tokens: 1024 }],
    ["no limit", { max_completion_tokens: undefined }],
    ["a limit of 0", { max_completion_tokens: 0 }],
    ["a limit above the row's own maximum", { max_completion_tokens: 128_001 }],
    ["a fractional limit", { max_completion_tokens: 1.5 }],
    ["stream", { stream: false }],
    ["tools", { tools: [] }],
    ["temperature", { temperature: 1 }],
    ["top_p", { top_p: 1 }],
    ["a routing preference", { provider: { order: ["openai"] } }],
    ["a caching setting", { prompt_caching: { enabled: false } }],
    ["JSON mode", { response_format: { type: "json_object" } }],
    ["no reasoning_effort", { reasoning_effort: undefined }],
    ["effort xhigh", { reasoning_effort: "xhigh" }],
    ["effort max", { reasoning_effort: "max" }],
    ["effort default", { reasoning_effort: "default" }],
    ["effort null", { reasoning_effort: null }],
    ["the bare model name", { model: "gpt-6-luna" }],
    ["the web-search variant's model id", { model: "openai/gpt-6-luna:online" }],
    ["Amazon's model id", { model: LUNA_BEDROCK }]
  ])("refuses a NanoGPT Luna body with %s before any reservation", async (_name, change) => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => lunaReply()) });
    const body = JSON.parse(JSON.stringify(lunaBody(change)));
    await expect(fetcher(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(body) })).rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    expect(executions.nanogpt).toHaveLength(0);
  });
  it("never carries a key, and a call with no NanoGPT gate configured is a plain failed call", async () => {
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => lunaReply()), deepinfra: port("deepinfra", () => "{}") });
    for (const headers of [{ Authorization: "Bearer synthetic" }, { "x-api-key": "synthetic-not-a-key" }]) {
      await expect(fetcher(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", headers, body: JSON.stringify(lunaBody()) }))
        .rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    }
    const withoutGate = createPreviewGuardedFetch({ deepinfra: port("deepinfra", () => "{}"), anthropic: port("anthropic", () => "{}") });
    await expect(withoutGate(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL, { method: "POST", body: JSON.stringify(lunaBody()) }))
      .rejects.toMatchObject({ code: "PROVIDER_CALL_FAILED" });
    expect([executions.nanogpt!.length, executions.deepinfra!.length, executions.anthropic!.length]).toEqual([0, 0, 0]);
  });
});

const REQUEST: ProviderCallRequest = {
  runId: null, subjectItemId: "synthetic:node", callSiteKey: "fixture:judge", role: "JUDGE", lane: "served",
  bound: { maxAttempts: 1, tokenCeiling: 200_000, deadlineMs: 5_000 }, contractHash: "contract:synthetic",
  providerRef: LUNA_REF, packet: framedFixturePacket("Synthetic school policy; no personal data.")
};
/** The same call as the preview's call policy sends it to the gateway: at the row's default level. */
const AT_HIGH: ProviderCallRequest = { ...REQUEST, thinkingLevel: "high" };
type Artifact = Parameters<OpenAICompatibleGatewayOptions["persistRawArtifact"]>[0];
/** NanoGPT's Luna behind the guarded fetch, as the runner builds it, its NanoGPT gate answering `reply`. */
function lunaGateway(reply: string) {
  const target = lunaTarget();
  const { executions, port } = recordingPorts();
  const artifacts: Artifact[] = [];
  const ledger: Array<{ outcome: string }> = [];
  const gateway = new OpenAICompatibleProviderGateway({ endpoint: target.baseUrl, model: target.model, maker: target.maker,
    ...providerTargetGatewayControls(target), ...previewTargetGatewayControls(parse(CONFIG)!, target),
    fetchImplementation: createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => reply) }),
    persistRawArtifact: async artifact => { artifacts.push(artifact); return artifact.artifactId; },
    appendLedgerEntry: async entry => { ledger.push(entry); return entry.attemptId; },
    assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined });
  return { target, gateway, executions, artifacts, ledger };
}
/** A money seam that admits every call and keeps what each charge was handed. */
function recordingEnvelope() {
  const charged: Array<Parameters<ProviderCostEnvelopeSeam["recordCall"]>[0]> = [];
  const envelope: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: observed => { charged.push(observed); },
    assertUsageReported: () => undefined };
  return { charged, envelope };
}

describe("NanoGPT's Luna gateway, through the guarded fetch, sends the body its gate accepts and no key", () => {
  nanogptListed();
  it("only the reviewed NanoGPT and OpenAI rows name the limit max_completion_tokens; every other target keeps max_tokens", () => {
    expect(previewOutputTokensMember(PREVIEW_NANOGPT_BASE_URL, LUNA)).toBe("max_completion_tokens");
    // Amazon's old address and id are no reviewed row any more.
    expect(previewOutputTokensMember("https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1", LUNA_BEDROCK)).toBe("max_tokens");
    for (const row of PREVIEW_MODEL_ROWS.filter(candidate => candidate.model !== LUNA && candidate.model !== LUNA_OPENAI)) {
      expect(previewOutputTokensMember(row.baseUrl, row.model), row.model).toBe("max_tokens");
    }
    // The row follows the endpoint and the model together.
    expect(previewOutputTokensMember(PREVIEW_NANOGPT_BASE_URL, LUNA_BEDROCK)).toBe("max_tokens");
    expect(previewOutputTokensMember("https://api.deepinfra.com/v1/openai", LUNA)).toBe("max_tokens");
  });
  it("clamps the limit to 32,768, sends effort high, and reads the answer", async () => {
    const target = lunaTarget();
    expect(target.adapterKind ?? "openai-compatible-http").toBe("openai-compatible-http");
    const sent: Array<{ url: string; headers: Record<string, string> }> = [];
    const { executions, port } = recordingPorts();
    const guarded = createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => lunaReply("{}")) });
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
    expect(sent[0]!.url).toBe(PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL);
    expect(Object.keys(sent[0]!.headers)).not.toContain("authorization");
    const body = JSON.parse(executions.nanogpt![0]!.requestBody);
    expect(body).toMatchObject({ model: LUNA, max_completion_tokens: 32_768, reasoning_effort: "high" });
    expect(Object.keys(body).sort()).toEqual(["max_completion_tokens", "messages", "model", "reasoning_effort"]);
  });
  it("a reply that names the model any other way, Amazon's id and a behaviour suffix included, is the vendor's failure; a dated name is the same model", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const model of [LUNA_BEDROCK, "gpt-6-luna", "openai/gpt-6-luna:online", "gpt 6 luna"]) {
      const { gateway, executions } = lunaGateway(JSON.stringify({ ...JSON.parse(lunaReply("{}")), model }));
      // The model check ends the call after the gate sent it, as the vendor's failure (the seat's backup is asked), with no retry.
      const failure = await gateway.call(AT_HIGH).catch((error: unknown) => error);
      expect(failure, model).toBeInstanceOf(ProviderCallFailedError);
      expect((failure as ProviderCallFailedError).cause, model).toMatchObject({ code: "PROVIDER_MODEL_IDENTITY_CHANGED" });
      expect(executions.nanogpt, model).toHaveLength(1);
    }
    const { gateway, executions } = lunaGateway(JSON.stringify({ ...JSON.parse(lunaReply("{}")), model: `${LUNA}-2026-12-01` }));
    await expect(gateway.call(AT_HIGH)).resolves.toMatchObject({ model: `${LUNA}-2026-12-01` });
    expect(executions.nanogpt).toHaveLength(1);
    warn.mockRestore();
  });
  it("the discovery probe goes through the NanoGPT gate with high and the generation floor", async () => {
    const target = lunaTarget();
    expect(previewProbeControls(target)).toEqual({ thinkingLevel: "high", tokenCeiling: 8192 });
    const { executions, port } = recordingPorts();
    const fetcher = createPreviewGuardedFetch({ nanogpt: port("nanogpt", () => lunaReply()) });
    const observed = await observeProviderTarget({ target, timeoutMs: 5_000, clock: () => new Date(), fetchImplementation: fetcher, ...previewProbeControls(target) });
    expect(observed.state).toBe("HEALTHY");
    const body = JSON.parse(executions.nanogpt![0]!.requestBody);
    expect(body).toMatchObject({ model: LUNA, max_completion_tokens: 8192, reasoning_effort: "high" });
    expect(Object.hasOwn(body, "max_tokens")).toBe(false);
  });
});

describe("NanoGPT's real replies are read, counted and charged right", () => {
  nanogptListed();
  it.each([
    ["thinking", REAL_THINKING, { content: "$18.00, $36.00, $43.50", reasoning: 67, answer: 20, cached: 0 }],
    ["a cache write", REAL_CACHE_WRITE, { content: "OK", reasoning: 0, answer: 5, cached: 0 }],
    ["a cache read", REAL_CACHE_READ, { content: "OK", reasoning: 0, answer: 5, cached: 5207 }]
  ] as const)("accepts the reply with %s, past its extra message, top-level and usage members", async (_name, reply, expected) => {
    const { gateway, artifacts, ledger } = lunaGateway(reply);
    const { charged, envelope } = recordingEnvelope();
    const result = await gateway.call({ ...AT_HIGH, costEnvelope: envelope });
    const usage = usageOf(reply);
    expect(result).toMatchObject({ content: expected.content, model: LUNA, modelVersion: LUNA, maker: "OpenAI",
      reasoningTokens: expected.reasoning, answerTokens: expected.answer, cachedInputTokens: expected.cached });
    expect(ledger.map(entry => entry.outcome)).toEqual(["OK"]);
    // The artifact keeps the vendor's bytes, and of its usage block only the three counters the engine vouches for.
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]!.rawText).toBe(reply);
    expect(artifacts[0]!.metadata).toMatchObject({ status: 200, finish_reason: "stop",
      usage: { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens, total_tokens: usage.total_tokens } });
    expect(Object.keys(artifacts[0]!.metadata.usage as object).sort()).toEqual(["completion_tokens", "prompt_tokens", "total_tokens"]);
    expect([artifacts[0]!.thinkingTokens, artifacts[0]!.cachedInputTokens]).toEqual([expected.reasoning, expected.cached]);
    // The charge is handed the usage block exactly as it arrived.
    expect(charged).toHaveLength(1);
    expect(charged[0]!.usage).toEqual(usage);
  });
  it("NanoGPT's own cost of each reply is the fixture's settlement prices, and the app charges at least that", () => {
    const [lower] = fixtureFile.settlement_steps;
    const nano = (usdPerM: string) => BigInt(Math.round(Number(usdPerM) * 1000));
    const target = lunaTarget();
    const price = previewTargetChargePrice(true, target, providerTargetPrice(target))!;
    // No vendor price steps: the list-price figure counts every prompt token at the hold price, which no input token
    // costs more than; the settled charge is NanoGPT's own `usage.cost`, never above that figure.
    expect(price).toEqual({ inputMicrosPerMillionTokens: 125_000, outputMicrosPerMillionTokens: 500_000, reportedCostMember: "cost" });
    const charges: number[] = [];
    for (const reply of [REAL_THINKING, REAL_CACHE_WRITE, REAL_CACHE_READ, REAL_CUT_OFF]) {
      const usage = usageOf(reply);
      // prompt_tokens counts the cached tokens too; input_tokens is only the uncached part.
      const plain = usage.prompt_tokens - usage.cache_creation_input_tokens - usage.cache_read_input_tokens;
      expect(plain).toBe(usage.input_tokens);
      const billedNanoUsd = BigInt(plain) * nano(lower!.input_usd_per_m) + BigInt(usage.cache_creation_input_tokens) * nano(lower!.cache_write_usd_per_m)
        + BigInt(usage.cache_read_input_tokens) * nano(lower!.cache_read_usd_per_m) + BigInt(usage.completion_tokens) * nano(lower!.output_usd_per_m);
      expect(billedNanoUsd).toBe(BigInt(Math.round(usage.cost * 1e9)));
      const counted = chargeableUsage(usage, { requestBytes: 1000, completionTokenCeiling: 32_768 })!;
      expect(counted).toMatchObject({ promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens,
        cacheWriteTokens: usage.cache_creation_input_tokens, cacheReadTokens: usage.cache_read_input_tokens });
      const micros = chargeMicrosForUsage(price, counted);
      expect(BigInt(micros) * 1000n >= billedNanoUsd).toBe(true);
      charges.push(micros);
      const settled = settledChargeForUsage(price, counted, usage);
      expect(settled).toMatchObject({ basis: "VENDOR_FIGURE", listMicros: micros });
      // NanoGPT's figure rounded up to a whole micro-unit.
      expect(BigInt(settled.chargeMicros)).toBe((billedNanoUsd + 999n) / 1000n);
    }
    expect(charges).toEqual([51, 655, 655, 11]);
  });
  it("accepts a reply that came without NanoGPT's usage.cost and usage.currency, and charges it at the list price", async () => {
    // As one real reply came on 2 December: every count, no cost and no currency. The gate prices such a reply from its
    // counts; the app must take it too, and charge it what the list price says, never nothing.
    const without = (value: Record<string, unknown>, names: readonly string[]) =>
      Object.fromEntries(Object.entries(value).filter(([name]) => !names.includes(name)));
    const real = JSON.parse(REAL_THINKING) as Record<string, unknown>;
    const usage = without(real["usage"] as Record<string, unknown>, ["cost", "currency"]);
    const reply = JSON.stringify({ ...without(real, ["x_nanogpt_pricing"]), usage });
    expect(reply).not.toMatch(/"(cost|currency)"/u);
    const { gateway, ledger } = lunaGateway(reply);
    const { charged, envelope } = recordingEnvelope();
    const result = await gateway.call({ ...AT_HIGH, costEnvelope: envelope });
    expect(result).toMatchObject({ content: "$18.00, $36.00, $43.50", model: LUNA, reasoningTokens: 67, answerTokens: 20 });
    expect(ledger.map(entry => entry.outcome)).toEqual(["OK"]);
    expect(charged.map(observed => observed.usage)).toEqual([usage]);
    const target = lunaTarget();
    const price = previewTargetChargePrice(true, target, providerTargetPrice(target))!;
    const counted = chargeableUsage(usage, { requestBytes: 1000, completionTokenCeiling: 32_768 })!;
    const listMicros = chargeMicrosForUsage(price, counted);
    // No vendor figure to take: the list-price figure, marked as the fallback for a missing figure.
    expect(settledChargeForUsage(price, counted, usage)).toEqual({ chargeMicros: listMicros, listMicros, basis: "LIST_FALLBACK", fallback: "MISSING" });
    // At least what the gate charges the same counts at NanoGPT's settlement prices (49 x 0.10 + 87 x 0.50 per million).
    expect(listMicros).toBe(51);
    expect(BigInt(listMicros) * 1000n >= 48_400n).toBe(true);
  });
  it("names the cut-off reply a truncation, and still records and charges it", async () => {
    const { gateway, artifacts, ledger } = lunaGateway(REAL_CUT_OFF);
    const { charged, envelope } = recordingEnvelope();
    const failure = await gateway.call({ ...AT_HIGH, costEnvelope: envelope,
      classifyContent: () => ({ parseStatus: "PARSE_FAILED" as const, parseError: "not a JSON object" }) }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderContentUnacceptedError);
    expect(failure).toMatchObject({ attempts: 1, lastParseStatus: PROVIDER_CONTENT_LENGTH_EXCEEDED });
    expect(ledger.map(entry => entry.outcome)).toEqual(["FAILED"]);
    expect(artifacts[0]!.metadata).toMatchObject({ finish_reason: "length", usage: { prompt_tokens: 18, completion_tokens: 16, total_tokens: 34 } });
    expect(charged.map(observed => observed.usage)).toEqual([usageOf(REAL_CUT_OFF)]);
    // Read back from its record (reclaim resume), the reply is the same: its text and why it stopped.
    expect(readRecordedProviderReply(REAL_CUT_OFF, "openai-compatible-http")).toEqual({
      content: "The sky appears blue because of the way sunlight interacts with Earth’s", reply: { finishReason: "length" } });
  });
});
