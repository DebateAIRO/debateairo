// tests/unit/web-reader-room-policy.test.ts
// Reader 1 through the real call policy of its model. The owner's live thinking table gives Claude Haiku "medium" as its
// usual level and names no web step, so reader 1 ran at "medium" and its thinking alone filled its old output room of
// 8,192 tokens. The call policy now sets reader 1 and its pick low unless the table names their step, and a reading call
// asks its own output room. The requests below are the ones the web step really sends (the made-up world of
// tests/support/web-step-world.ts), each passed through Haiku's gateway built as the runner builds a preview target: the
// body the gate receives says the room (max_tokens) and the level (output_config.effort).
import { describe, expect, it } from "vitest";
import {
  OpenAICompatibleProviderGateway, PREVIEW_REVIEWED_PROVIDER_REFS, createPreviewGuardedFetch, parsePreviewProviderTestConfig,
  parseProviderDiscoveryTargets, previewModelRow, previewTargetGatewayControls, previewTargetJsonRow, providerTargetGatewayControls,
  withPreviewProviderCallPolicy, type PreviewBudgetExecution, type ProviderCallRequest, type ProviderDiscoveryTarget
} from "@debateai/providers";
import { runWebStep } from "../../apps/runner/src/web-step.js";
import { memoryStore, membersOf, perplexity, stepInput, team } from "../support/web-step-world.js";

const HAIKU = "claude-haiku-5-5";
/** The owner's live thinking table, as tests/unit/preview-line-up.test.ts pins it. */
const OWNER_LIVE_TABLE = JSON.parse(`{"zai-org/GLM-5.3-Flash":{"level":"high"},"deepseek-ai/DeepSeek-V4.1-Flash-1017":{"level":"none"},"Qwen/Qwen3.8-Flash":{"level":"medium"},"XiaomiMiMo/MiMo-V2.6-Pro":{"level":"default","steps":{"pros_cons":"none","cross_exchange":"none"}},"claude-haiku-5-5":{"level":"medium","steps":{"judge_panel":"high","reviewer":"high","answer_checker":"high","story_checker":"high","answer_writer":"high","story_writer":"high","slip_fix":"medium"}}}`) as Record<string, unknown>;
const BASE = { deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", scope_id: "web-reader-room-fixture",
  anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  free_model_ids: ["zai-org/GLM-5.3-Flash", HAIKU], premium_model_ids: ["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017", HAIKU] };

const configured = (providerRef: string) => { const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
  return { providerRef, maker: row.maker, adapterKind: row.adapterKind }; };
const TARGETS: readonly ProviderDiscoveryTarget[] = parseProviderDiscoveryTargets(
  JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow)), PREVIEW_REVIEWED_PROVIDER_REFS.map(configured));

/** Haiku's preview gateway as the runner builds it, the gate answering each body with `reply(body)`. */
function haikuGateway(table: unknown, reply: (sent: Record<string, unknown>) => string) {
  const config = parsePreviewProviderTestConfig(JSON.stringify({ ...BASE, thinking_levels: table }))!;
  const target = TARGETS.find((candidate) => candidate.model === HAIKU)!;
  const sent: Record<string, unknown>[] = [];
  const anthropic = { execute: async (input: PreviewBudgetExecution) => {
    const body = JSON.parse(input.requestBody) as Record<string, unknown>;
    sent.push(body);
    return { status: 200, body: JSON.stringify({ id: `msg_${String(sent.length)}`, type: "message", role: "assistant", model: HAIKU,
      content: [{ type: "text", text: reply(body) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 20 } }) };
  } };
  const unused = { execute: async (): Promise<never> => { throw new Error("only the Anthropic gate is used here"); } };
  const native = new OpenAICompatibleProviderGateway({ endpoint: target.baseUrl, model: target.model, maker: target.maker,
    ...providerTargetGatewayControls(target), ...previewTargetGatewayControls(config, target),
    fetchImplementation: createPreviewGuardedFetch({ deepinfra: unused, anthropic }),
    persistRawArtifact: async (artifact) => artifact.artifactId,
    appendLedgerEntry: async (entry) => entry.attemptId,
    assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined });
  return { gateway: withPreviewProviderCallPolicy(native, config, target, { sleep: async () => undefined }), target, sent };
}

/** A reply the reader's own check accepts: one whole entry for the first page sent (code salvages the rest). */
const readReply = () => JSON.stringify({ pages: [{ page_id: "p1", grade: 2, adds: "It counts ferry riders.", extracts: [] }] });

/** The calls the web step sends to Haiku in the made-up world: the planner, reader 1 and the pick of each path. */
async function webStepRequests(): Promise<readonly ProviderCallRequest[]> {
  const ais = team();
  await runWebStep(stepInput({ members: membersOf(ais.all), search: perplexity().port, prepare: memoryStore().prepare }));
  return ais.haiku.requests;
}

describe("reader 1 through the real call policy of its model", () => {
  it("with the owner's live table, a reading call goes out at low thinking with an output room of 32,768", async () => {
    const reading = (await webStepRequests()).find((request) => request.callSiteKey === "WEB:read1:0:0")!;
    expect(reading.bound.tokenCeiling).toBe(32_768);
    const haiku = haikuGateway(OWNER_LIVE_TABLE, readReply);
    const result = await haiku.gateway.call({ ...reading, providerRef: haiku.target.providerRef });
    expect(haiku.sent).toHaveLength(1);
    expect(haiku.sent[0]).toMatchObject({ model: HAIKU, max_tokens: 32_768, output_config: { effort: "low" } });
    expect(result.content).toBe(readReply());
  });

  it("the pick goes out low with the run's bound lifted to the preview's floor; the planner keeps Haiku's usual level", async () => {
    const requests = await webStepRequests();
    const pick = requests.find((request) => request.callSiteKey === "WEB:pick:0")!;
    const planner = requests.find((request) => request.callSiteKey.startsWith("WEB:plan"))!;
    const picked = haikuGateway(OWNER_LIVE_TABLE, () => JSON.stringify({ top: ["p1", "p2", "p3"] }));
    await picked.gateway.call({ ...pick, providerRef: picked.target.providerRef });
    expect(picked.sent[0]).toMatchObject({ max_tokens: 8_192, output_config: { effort: "low" } });
    const planned = haikuGateway(OWNER_LIVE_TABLE, () => JSON.stringify({ country: null, answers: [] }));
    await planned.gateway.call({ ...planner, providerRef: planned.target.providerRef }).catch(() => undefined);
    expect(planned.sent[0]).toMatchObject({ max_tokens: 8_192, output_config: { effort: "medium" } });
  });

  it("a table that names the reader's step still decides it", async () => {
    const reading = (await webStepRequests()).find((request) => request.callSiteKey === "WEB:read1:1:0")!;
    const table = { ...OWNER_LIVE_TABLE, [HAIKU]: { level: "medium", steps: { web_reader: "high" } } };
    const haiku = haikuGateway(table, readReply);
    await haiku.gateway.call({ ...reading, providerRef: haiku.target.providerRef });
    expect(haiku.sent[0]).toMatchObject({ max_tokens: 32_768, output_config: { effort: "high" } });
  });
});
