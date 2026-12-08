// tests/unit/check-backup-ais.test.ts
// The AI checks' backups (apps/api/src/publication-check/gate-transport.ts): what an entry of a check's backup order must be,
// which of them a site can reach, and the one call to a backup through its own gate on the chat-completions wire, with what each
// way it can fail says (a charge, the same AI's refusal again, and whether any other AI may still be asked). The checks' own
// behaviour with backups runs in hs-s02-check, sf-s04-question-check, synthesis-check-core and the gate-route tests. Data is
// made up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { PreviewGateUnavailable, PreviewModelCooling, previewModelRow, previewModelSeatable, type PreviewProviderName } from "@debateai/providers";
import { buildFramedPrompt } from "../../packages/providers/src/prompt-frame.js";
import {
  CHECK_BACKUP_AIS_CHOSEN, CONTENT_CHECK_GATE_MODEL, ContentCheckGateFailure, checkBackupGatesOf, createChatCompletionsCheckGateCall,
  createContentCheckGateCall, PUBLICATION_CHECK_BACKUP_AIS, reachableCheckBackups, watchForRefusal, type CheckBackupAi
} from "../../apps/api/src/publication-check/gate-transport.js";
import { QUESTION_CHECK_BACKUP_AIS, QUESTION_CHECK_MODEL } from "../../apps/api/src/question-check/transport.js";
import { SYNTHESIS_CHECK_BACKUP_AIS } from "../../apps/api/src/synthesis-check/transport.js";

const DEEPSEEK: CheckBackupAi = { provider: "deepinfra", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", effort: "low" };
const LUNA: CheckBackupAi = { provider: "nanogpt", model: "openai/gpt-6-luna", effort: "low" };
const BOTH: readonly PreviewProviderName[] = ["deepinfra", "nanogpt"];
const packet = () => buildFramedPrompt({ contract: { contractId: "check.test", instruction: "Judge the material.", answerForm: "JSON" },
  material: [{ name: "question", content: "Should the town build a second pier?" }] }).packet;

/** A fetch that answers every call with `reply` (or throws it), keeping each URL and init it was handed. */
function fetchAnswering(reply: Readonly<{ status: number; body: unknown }> | Error) {
  const seen: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    if (reply instanceof Error) throw reply;
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status });
  }) as typeof globalThis.fetch;
  return { fetch, seen };
}
const choice = (message: Record<string, unknown>, finish = "stop") =>
  ({ status: 200, body: { id: "c", model: DEEPSEEK.model, choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finish }],
    usage: { prompt_tokens: 11, completion_tokens: 22 } } });
async function failureOf(call: Promise<unknown>): Promise<ContentCheckGateFailure> {
  try { await call; } catch (error) { if (error instanceof ContentCheckGateFailure) return error; throw error; }
  throw new Error("the call did not fail");
}

describe("each check's backup order", () => {
  it.each([["the question check", QUESTION_CHECK_MODEL], ["the publication and end-of-debate checks", CONTENT_CHECK_GATE_MODEL]] as const)(
    "the chosen order, for %s: two seatable models the gates serve, each of another maker and gate than the AI before it, at a level on its menu",
    (_name, first) => {
      expect(reachableCheckBackups(first, CHECK_BACKUP_AIS_CHOSEN, BOTH)).toEqual([DEEPSEEK, LUNA]);
      const makers = [first, ...CHECK_BACKUP_AIS_CHOSEN.map(ai => ai.model)].map(model => previewModelRow(model)!.maker);
      expect(new Set(makers).size).toBe(3);
      const gates = ["anthropic", ...CHECK_BACKUP_AIS_CHOSEN.map(ai => ai.provider)];
      expect(new Set(gates).size).toBe(3);
      for (const ai of CHECK_BACKUP_AIS_CHOSEN) {
        expect(previewModelSeatable(ai.model)).toBe(true);
        expect(previewModelRow(ai.model)!.efforts).toContain(ai.effort);
      }
    });

  // The Privacy Policy (section 5) says each check's text goes to an AI model run by Anthropic, which "also runs the checks", and
  // names no other provider for them. A check may ask backups only once the policy names their providers for it: then this test
  // is changed with the policy, and the check's list with them.
  it("no check asks a backup while the Privacy Policy names Anthropic alone for the checks", () => {
    const policy = readFileSync("apps/ui/legal/en/privacy-policy.md", "utf8");
    expect(policy).toContain("It also runs the checks described above");
    expect([QUESTION_CHECK_BACKUP_AIS, PUBLICATION_CHECK_BACKUP_AIS, SYNTHESIS_CHECK_BACKUP_AIS]).toEqual([[], [], []]);
    for (const [first, order] of [[QUESTION_CHECK_MODEL, QUESTION_CHECK_BACKUP_AIS], [CONTENT_CHECK_GATE_MODEL, PUBLICATION_CHECK_BACKUP_AIS],
      [CONTENT_CHECK_GATE_MODEL, SYNTHESIS_CHECK_BACKUP_AIS]] as const) {
      expect(reachableCheckBackups(first, order, BOTH)).toEqual([]);
    }
  });

  it.each([
    ["a model replaced by a newer build", [{ ...DEEPSEEK, model: "deepseek-ai/DeepSeek-V4.1-Flash" }]],
    ["a model its provider passes on to an unnamed partner", [{ ...DEEPSEEK, model: "Qwen/Qwen3.8-Flash" }]],
    ["a model not served to the site's account", [{ provider: "bedrock", model: "us.openai.gpt-6-luna", effort: "low" }]],
    ["the first AI's model on a gate that does not serve it", [{ provider: "deepinfra", model: "claude-haiku-5-5", effort: "low" }]],
    ["two backups of one maker", [DEEPSEEK, { ...DEEPSEEK, model: "deepseek-ai/DeepSeek-V4.1-Flash-1017" }]],
    ["a level off the model's menu", [{ ...DEEPSEEK, effort: "medium" }]],
    ["a model on another gate than the one named", [{ ...DEEPSEEK, provider: "nanogpt" }]],
    ["a model no gate serves", [{ ...DEEPSEEK, model: "made-up/model-11" }]],
    ["more than two backups", [DEEPSEEK, LUNA, { provider: "deepinfra", model: "zai-org/GLM-5.3-Flash", effort: "low" }]]
  ] as const)("an order with %s refuses the boot by name", (_name, order) => {
    expect(() => reachableCheckBackups(CONTENT_CHECK_GATE_MODEL, order as readonly CheckBackupAi[], BOTH)).toThrow("CHECK_BACKUP_AI_INVALID");
  });

  it("a backup of the first AI's own maker refuses the boot too", () => {
    expect(() => reachableCheckBackups(DEEPSEEK.model, [DEEPSEEK], BOTH)).toThrow("CHECK_BACKUP_AI_INVALID");
    expect(() => reachableCheckBackups("made-up/model-11", [LUNA], BOTH)).toThrow("CHECK_BACKUP_AI_INVALID");
  });

  it("only the backups whose gate the site has a socket for: none without the others, Luna alone with NanoGPT alone", () => {
    expect(reachableCheckBackups(CONTENT_CHECK_GATE_MODEL, CHECK_BACKUP_AIS_CHOSEN, [])).toEqual([]);
    expect(reachableCheckBackups(CONTENT_CHECK_GATE_MODEL, CHECK_BACKUP_AIS_CHOSEN, ["nanogpt"])).toEqual([LUNA]);
    expect(reachableCheckBackups(CONTENT_CHECK_GATE_MODEL, [], BOTH)).toEqual([]);
  });

  it("the gates a site's backups can reach: every model gate with a socket but the Anthropic one; never the web search gate", () => {
    const gate = { deployment: "v3-preview", requested_thinking_level: "high", scope_id: "fixture-scope",
      budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
      nanogpt_budget_socket: "/run/debateai-v3-preview/nanogpt-budget-v1.sock", perplexity_budget_socket: "/run/debateai-v3-preview/perplexity-budget-v1.sock" } as const;
    expect(checkBackupGatesOf(gate)).toEqual(["deepinfra", "nanogpt"]);
    const { nanogpt_budget_socket: _nanogpt, ...withoutNanoGpt } = gate;
    expect(checkBackupGatesOf(withoutNanoGpt)).toEqual(["deepinfra"]);
    expect(checkBackupGatesOf(undefined)).toEqual([]);
  });
});

describe("one call to a backup through its own gate", () => {
  it("DeepInfra's body: the row's model, max_tokens, its level, the packet's messages as they are; no key; the exact URL", async () => {
    const sent = packet();
    const { fetch, seen } = fetchAnswering(choice({ content: " {\"ok\":1} " }));
    const answer = await createChatCompletionsCheckGateCall({ fetch, ai: DEEPSEEK })({ packet: sent, signal: new AbortController().signal });
    expect(answer).toEqual({ text: "{\"ok\":1}", usage: { input_tokens: 11, output_tokens: 22 } });
    expect(seen[0]!.url).toBe("https://api.deepinfra.com/v1/openai/chat/completions");
    expect(JSON.parse(String(seen[0]!.init.body))).toEqual({ model: DEEPSEEK.model, max_tokens: 16_000, reasoning_effort: "low",
      messages: sent.messages.map(({ role, content }) => ({ role, content })) });
    expect([...new Headers(seen[0]!.init.headers).keys()]).toEqual(["content-type"]);
    expect(seen[0]!.init.signal).toBeDefined();
  });

  it("NanoGPT's body names its answer bound as max_completion_tokens; the question check's call never hands its fetch the time limit", async () => {
    const { fetch, seen } = fetchAnswering(choice({ content: "{}" }));
    await createChatCompletionsCheckGateCall({ fetch, ai: LUNA, handSignalToFetch: false })({ packet: packet(), signal: new AbortController().signal });
    expect(seen[0]!.url).toBe("https://api.nano-gpt.com/api/v1/chat/completions");
    expect(Object.keys(JSON.parse(String(seen[0]!.init.body)))).toEqual(["model", "max_completion_tokens", "reasoning_effort", "messages"]);
    expect(seen[0]!.init.signal).toBeUndefined();
  });

  it.each([
    ["the vendor's filter stopped the answer", choice({ content: "" }, "content_filter"), "UNUSABLE", true, true],
    ["a refusal instead of an answer", choice({ content: null, refusal: "I can't help with that." }), "UNUSABLE", true, true],
    ["an answer cut off at its bound", choice({ content: "{\"call\":" }, "length"), "TRUNCATED", false, false],
    ["an empty answer", choice({ content: "   " }), "UNUSABLE", false, false],
    ["a reply with no choice", { status: 200, body: { error: "made up" } }, "UNUSABLE", false, false],
    ["a reply that is not JSON", { status: 200, body: "not json" }, "UNUSABLE", false, false],
    ["a vendor that was busy", { status: 529, body: "{}" }, "HTTP_STATUS", false, false],
    ["a status that refuses the request itself", { status: 400, body: "{}" }, "HTTP_STATUS", true, false]
  ] as const)("%s: %s, sent again to the same AI: %s; another AI asked: %s", async (_name, reply, kind, refused, noBackup) => {
    const { fetch } = fetchAnswering(reply);
    const failure = await failureOf(createChatCompletionsCheckGateCall({ fetch, ai: DEEPSEEK })({ packet: packet(), signal: new AbortController().signal }));
    expect([failure.kind, failure.billed, failure.refused, failure.noBackup]).toEqual([kind, true, refused, noBackup]);
  });

  it.each([
    ["the gate's day used up", new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "made up"), "REFUSED", false, true, true],
    ["the gate's stop, which may be money", new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "made up"), "SEND_FAILED", true, true, true],
    ["a halted gate", new PreviewGateUnavailable(), "SEND_FAILED", true, true, false],
    ["a model the gate lets cool off", new PreviewModelCooling(60), "REFUSED", false, true, false],
    ["a line that failed", new Error("socket closed"), "SEND_FAILED", true, false, false]
  ] as const)("the gate refusing (%s): a money stop asks no other AI; anything else may", async (_name, error, kind, billed, refused, noBackup) => {
    const { fetch } = fetchAnswering(error);
    const backup = await failureOf(createChatCompletionsCheckGateCall({ fetch, ai: DEEPSEEK })({ packet: packet(), signal: new AbortController().signal }));
    expect([backup.kind, backup.billed, backup.refused, backup.noBackup]).toEqual([kind, billed, refused, noBackup]);
    // The first AI's call on the Anthropic gate reads the same refusals the same way.
    const first = await failureOf(createContentCheckGateCall({ fetch })({ packet: packet(), signal: new AbortController().signal }));
    expect([first.kind, first.billed, first.refused, first.noBackup]).toEqual([kind, billed, refused, noBackup]);
  });

  it("the first AI's declined answer asks no other AI; one cut off at its bound may", async () => {
    const declined = { status: 200, body: { id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "refusal",
      content: [{ type: "text", text: "no" }], usage: { input_tokens: 9, output_tokens: 1 } } };
    const failure = await failureOf(createContentCheckGateCall({ fetch: fetchAnswering(declined).fetch })({ packet: packet(), signal: new AbortController().signal }));
    expect([failure.kind, failure.refused, failure.noBackup]).toEqual(["UNUSABLE", true, true]);
    const cut = { status: 200, body: { ...declined.body, stop_reason: "max_tokens" } };
    const truncated = await failureOf(createContentCheckGateCall({ fetch: fetchAnswering(cut).fetch })({ packet: packet(), signal: new AbortController().signal }));
    expect([truncated.kind, truncated.noBackup]).toEqual(["TRUNCATED", false]);
  });

  it("a passed deadline sends nothing", async () => {
    const { fetch, seen } = fetchAnswering(choice({ content: "{}" }));
    const send = createChatCompletionsCheckGateCall({ fetch, ai: DEEPSEEK });
    const late = await failureOf(send({ packet: packet(), signal: AbortSignal.abort() }));
    expect([late.kind, late.billed]).toEqual(["DEADLINE", false]);
    expect(seen).toEqual([]);
  });

  it("the question check's watched fetch tells a money stop from a refusal the same call meets again", async () => {
    for (const [error, refused, money] of [
      [new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "made up"), true, true],
      [new PreviewGateUnavailable(), true, false],
      [new Error("socket closed"), false, false]
    ] as const) {
      const watched = watchForRefusal(fetchAnswering(error).fetch);
      await expect(watched.fetch("https://example.invalid", {})).rejects.toBe(error);
      expect([watched.refused(), watched.moneyStop()]).toEqual([refused, money]);
    }
  });
});
