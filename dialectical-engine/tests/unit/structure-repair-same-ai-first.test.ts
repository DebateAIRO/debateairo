/**
 * The owner's order for an AI reply whose form is broken: code mends the form for free; then the SAME AI is asked again, its
 * second send starting with the first send's bytes so the vendor's cache is read; only when that AI's last reply is still broken
 * in form (or the call has no second send to give) does another AI, the cheap word-for-word copy, get it. A reply refused for what
 * it says never goes to the copy, which cannot change it. Through the real gateway, on the preview's own wire, with scripted replies.
 */
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import {
  AnthropicMessagesProviderGateway, OpenAICompatibleProviderGateway, ProviderContentUnacceptedError, buildFramedPrompt, buildFramedRepairPrompt,
  createPreviewGuardedFetch, parsePreviewProviderTestConfig, previewTargetGatewayControls, readPromptFrame, schemaFailureLocator,
  withPreviewProviderCallPolicy, withStructureRepair, type PreviewBudgetExecution, type ProviderCallRequest, type ProviderCostEnvelopeSeam,
  type ProviderGateway, type ProviderLedgerInput, type RawArtifactInput
} from "@debateai/providers";
import { storyBackupSignalOf, storyCheckerBackupSignalOf } from "@debateai/story";
import { seatFailureCause } from "../../apps/runner/src/run-seats.js";
import { HAIKU_REF, scriptedRepairGateway } from "../support/lg-a-harness.js";
import {
  BASE, SCORE_BROKEN, SCORE_COPY, WRAPPED, WRAPPED_QUALITY, panelRequest, scoreRequest
} from "../support/structure-salvage-shapes.js";

const GLM = "zai-org/GLM-5.3-Flash";
const HAIKU = "claude-haiku-5-5";
const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", scope_id: "same-ai-first-fixture",
  anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  free_model_ids: [GLM, HAIKU], premium_model_ids: [GLM, HAIKU]
}))!;
const ROUTE_BOUND = { tokenCeiling: 32_768, deadlineMs: 1_260_000 };

type Step = Readonly<{ content: string; finishReason?: string }>;
type Body = Readonly<{ messages: readonly { role: string; content: string }[] }>;

/** GLM on the preview's own DeepInfra wire, scripted (as tests/support/lg-a-harness.ts builds it), with the money seam when given. */
function glmHarness(script: Step[], costEnvelope?: ProviderCostEnvelopeSeam) {
  const executions: PreviewBudgetExecution[] = [];
  const artifacts: RawArtifactInput[] = [];
  const ledger: ProviderLedgerInput[] = [];
  const fetcher = createPreviewGuardedFetch({ execute: async (input) => {
    executions.push(input);
    const next = script.shift();
    if (next === undefined) return { status: 599, body: JSON.stringify({ error: "script_exhausted" }) };
    return { status: 200, body: JSON.stringify({ id: `fixture-${String(executions.length)}`, model: GLM,
      choices: [{ message: { content: next.content }, finish_reason: next.finishReason ?? "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } }) };
  } });
  const native = new OpenAICompatibleProviderGateway({
    endpoint: "https://api.deepinfra.com/v1/openai", model: GLM, maker: "Z.AI",
    thinking: { parameter: "reasoning_effort", levels: ["high"] }, fetchImplementation: fetcher,
    assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined,
    persistRawArtifact: async (artifact) => { artifacts.push(artifact); return artifact.artifactId; },
    appendLedgerEntry: async (entry) => { ledger.push(entry); return entry.attemptId; },
    supportsJsonObjectResponse: true, ...previewTargetGatewayControls(CONFIG, { model: GLM })
  });
  const seamed: ProviderGateway = costEnvelope === undefined ? native : { call: (request) => native.call({ ...request, costEnvelope }) };
  const preview = withPreviewProviderCallPolicy(seamed, CONFIG, { model: GLM }, { sleep: async () => undefined });
  /** As the runner wires every member: the structure-repair route around the preview-wrapped gateway. */
  const routed = (repair: ProviderGateway, inner: ProviderGateway = preview) =>
    withStructureRepair(inner, { providerRef: HAIKU_REF, gateway: repair, bound: ROUTE_BOUND });
  return { native, preview, routed, executions, artifacts, ledger,
    bodies: () => executions.map((execution) => JSON.parse(execution.requestBody) as Body) };
}
/** The repair model, scripted with the request's own check, that must not be asked. */
const untouched = () => scriptedRepairGateway(new Error("the copy must not be asked"));
const brokenReplyOf = (request: ProviderCallRequest) => readPromptFrame(request.packet).fields.find((field) => field.name === "broken_reply")!.content;
const startsWithFirst = (bodies: readonly Body[]) => {
  const [first, second] = bodies as [Body, Body];
  expect(second.messages.slice(0, first.messages.length)).toEqual(first.messages);
};

/** A step that may send twice and is neither a judge call nor the answer writer or checker: the map. */
const map = (extra: Partial<ProviderCallRequest> = {}): ProviderCallRequest => scoreRequest({ callSiteKey: "MAP:angles", ...extra });
/** A second broken reply that differs from the first only in its number, so a test can tell which one was copied. */
const SCORE_BROKEN_AGAIN = SCORE_BROKEN.replace("0.5", "0.6");
const SCORE_COPY_AGAIN = SCORE_COPY.replace("0.5", "0.6");
/** A short follow-up's answer that merges into the panel's object still wrapped where a number is asked. */
const STILL_WRAPPED = "{\"evidence.quality\": {\"value\": 0.5}}";

describe("broken form, then a good second reply from the same AI", () => {
  it("a reply no code can read: the step's own full re-ask answers; the copy is never asked; the second send starts with the first's bytes", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_COPY }]);
    const result = await glm.routed(untouched().gateway).call(map());
    expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "FULL", repairAttempts: 1, model: GLM,
      rawArtifactRef: glm.artifacts[1]!.artifactId, ledgerEntryRef: glm.ledger[1]!.attemptId });
    startsWithFirst(glm.bodies());
    expect(glm.artifacts.map((artifact) => [artifact.replyForm, artifact.replyFailureClass])).toEqual([["ORIGINAL", "STRUCTURE"], ["FULL", null]]);
    expect(glm.ledger.map((entry) => [entry.callSiteKey, entry.outcome])).toEqual([["MAP:angles", "FAILED"], ["MAP:angles", "OK"]]);
  });

  it("a reply code reads, refused at a named member: the short follow-up answers; the copy is never asked", async () => {
    const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: "{\"evidence.quality\": 0.5}" }]);
    const result = await glm.routed(untouched().gateway).call(panelRequest(scoreRequest()));
    expect(result).toMatchObject({ content: JSON.stringify(BASE), repairForm: "PATCH", repairAttempts: 1 });
    startsWithFirst(glm.bodies());
    expect(glm.bodies()[1]!.messages.at(-2)).toEqual({ role: "assistant", content: WRAPPED_QUALITY });
  });
});

describe("broken form twice, then the copy", () => {
  it("a good copy: it copies the same AI's second reply, and the answer is named after that reply", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_BROKEN_AGAIN }]);
    const repair = scriptedRepairGateway(SCORE_COPY_AGAIN);
    const result = await glm.routed(repair.gateway).call(map());
    expect(glm.executions).toHaveLength(2);
    expect(repair.requests.map((request) => [request.callSiteKey, request.maxAttemptsThisCall])).toEqual([["REPAIR:STRUCTURE:MAP:angles", 1]]);
    expect(brokenReplyOf(repair.requests[0]!)).toBe(SCORE_BROKEN_AGAIN);
    // The last try at the key is the one the copy answers: its artifact and its row (`structureRepairAnsweredSql`).
    expect(result).toMatchObject({ content: SCORE_COPY_AGAIN, repairForm: "STRUCTURE", repairAttempts: 2, maker: "Z.AI", model: GLM,
      rawArtifactRef: glm.artifacts[1]!.artifactId, ledgerEntryRef: glm.ledger[1]!.attemptId });
    expect(glm.ledger.map((entry) => entry.outcome)).toEqual(["FAILED", "FAILED"]);
  });

  it("after a merged short follow-up still broken in form: the copy copies the merged object, named after the follow-up", async () => {
    const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: STILL_WRAPPED }]);
    const repair = scriptedRepairGateway(JSON.stringify(BASE));
    // A step that reads the panel's form and may send twice (no judge's third send): the native gateway behind the policy.
    const twoSends: ProviderGateway = { call: (request) => glm.native.call({ ...request, thinkingLevel: "high", maxAttemptsThisCall: 2 }) };
    const result = await glm.routed(repair.gateway, twoSends).call(panelRequest(scoreRequest()));
    expect(glm.artifacts.map((artifact) => [artifact.replyForm, artifact.replyFailureClass])).toEqual([["ORIGINAL", "STRUCTURE"], ["PATCH", "STRUCTURE"]]);
    expect(brokenReplyOf(repair.requests[0]!)).toBe(JSON.stringify(WRAPPED));
    expect(result).toMatchObject({ content: JSON.stringify(BASE), repairForm: "STRUCTURE", repairAttempts: 2, rawArtifactRef: glm.artifacts[1]!.artifactId });
  });

  it("a refused copy: the call ends refused with the second reply's facts, which every backup rule reads as unusable", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_BROKEN_AGAIN }]);
    // The copy changes a number: the word check refuses it.
    const repair = scriptedRepairGateway(SCORE_COPY_AGAIN.replace("0.6", "0.9"));
    const error = await glm.routed(repair.gateway).call(map()).catch((caught: unknown) => caught);
    expect(repair.requests).toHaveLength(1);
    expect(error).toBeInstanceOf(ProviderContentUnacceptedError);
    expect(error).toMatchObject({ attempts: 2, lastParseStatus: "PARSE_FAILED", lastRawArtifactRef: glm.artifacts[1]!.artifactId,
      lastLedgerEntryRef: glm.ledger[1]!.attemptId, outOfRoom: null });
    expect(storyBackupSignalOf(error)).toBe("UNUSABLE");
    expect(storyCheckerBackupSignalOf(error)).toBe("UNUSABLE");
    expect(seatFailureCause(error)).toBeNull();
  });

  it("a second reply refused for what it says never goes to the copy", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: "{\"answer\": \"It is so, by the city's own figures\"}" }]);
    const repair = untouched();
    const error = await glm.routed(repair.gateway).call(map()).catch((caught: unknown) => caught);
    expect(repair.requests).toEqual([]);
    expect(glm.artifacts[1]).toMatchObject({ replyForm: "FULL", replyFailureClass: "CONTENT" });
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 2, lastRawArtifactRef: glm.artifacts[1]!.artifactId });
  });
});

describe("a call that may send once", () => {
  const once = () => map({ bound: { maxAttempts: 1, tokenCeiling: 8192, deadlineMs: 600_000 } });

  it("has no second send to give: its broken reply goes straight to the copy", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_COPY }]);
    const repair = scriptedRepairGateway(SCORE_COPY);
    const result = await glm.routed(repair.gateway).call(once());
    expect(glm.executions).toHaveLength(1);
    expect(brokenReplyOf(repair.requests[0]!)).toBe(SCORE_BROKEN);
    expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "STRUCTURE", repairAttempts: 1, rawArtifactRef: glm.artifacts[0]!.artifactId });
  });

  it("a refused copy ends the call refused after its one send", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }]);
    const error = await glm.routed(scriptedRepairGateway(SCORE_COPY.replace("0.5", "0.9")).gateway).call(once()).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 1, lastRawArtifactRef: glm.artifacts[0]!.artifactId });
  });
});

describe("a judge call, which may send three times", () => {
  it("the short follow-up, then its one full re-ask, then the copy of the third reply", async () => {
    const third = WRAPPED_QUALITY.replace("\"relevance\": 0.7", "\"relevance\": 0.7 ");
    const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: STILL_WRAPPED }, { content: third }]);
    const repair = scriptedRepairGateway(JSON.stringify(BASE));
    const result = await glm.routed(repair.gateway).call(panelRequest(scoreRequest()));
    expect(glm.artifacts.map((artifact) => [artifact.replyForm, artifact.replyFailureClass]))
      .toEqual([["ORIGINAL", "STRUCTURE"], ["PATCH", "STRUCTURE"], ["FULL", "STRUCTURE"]]);
    // The full re-ask describes the first reply's refusal, as after any short follow-up that did not do.
    const reAsk = readPromptFrame({ messages: [glm.bodies()[0]!.messages[0]! as never, glm.bodies()[2]!.messages.at(-1)! as never] }).fields;
    expect(reAsk).toContainEqual({ name: "machine_rejection_path", content: "evidence.quality" });
    expect(brokenReplyOf(repair.requests[0]!)).toBe(third);
    expect(result).toMatchObject({ repairForm: "STRUCTURE", repairAttempts: 3, rawArtifactRef: glm.artifacts[2]!.artifactId,
      ledgerEntryRef: glm.ledger[2]!.attemptId });
  });

  it("an unreadable reply has nothing to patch: one full re-ask, then the copy; never a third send", async () => {
    const glm = glmHarness([{ content: "I rate it fair." }, { content: "I rate it fair, still." }, { content: JSON.stringify(BASE) }]);
    const repair = scriptedRepairGateway(new Error("the copy model is down"));
    const error = await glm.routed(repair.gateway).call(panelRequest(scoreRequest())).catch((caught: unknown) => caught);
    expect(glm.executions).toHaveLength(2);
    expect(brokenReplyOf(repair.requests[0]!)).toBe("I rate it fair, still.");
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 2 });
  });
});

describe("a cut-off keeps its own path", () => {
  const CUT = { content: "{\"answer\": \"It is so, by the", finishReason: "length" } as const;

  it("cut off, then answered with more room: nobody else is asked", async () => {
    const glm = glmHarness([CUT, { content: SCORE_COPY }]);
    const result = await glm.routed(untouched().gateway).call(map());
    expect(result).toMatchObject({ content: SCORE_COPY });
    expect(result.repairForm).toBeUndefined();
    expect(glm.artifacts.map((artifact) => artifact.replyForm)).toEqual(["ORIGINAL", "LENGTH_RETRY"]);
  });

  it("cut off, then broken in form with no send left: the copy copies the retry's reply", async () => {
    const glm = glmHarness([CUT, { content: SCORE_BROKEN }]);
    const repair = scriptedRepairGateway(SCORE_COPY);
    const result = await glm.routed(repair.gateway).call(map());
    expect(brokenReplyOf(repair.requests[0]!)).toBe(SCORE_BROKEN);
    // A retry with more room sends the original question again: no follow-up was sent, so the copy is the one repair.
    expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "STRUCTURE", repairAttempts: 1, rawArtifactRef: glm.artifacts[1]!.artifactId });
  });

  it("broken in form, then the same AI's re-ask cut off: the call ends cut off, read as unusable after repair; no copy", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, CUT]);
    const repair = untouched();
    const error = await glm.routed(repair.gateway).call(map()).catch((caught: unknown) => caught);
    expect(repair.requests).toEqual([]);
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 2, lastParseStatus: "LENGTH_EXCEEDED", outOfRoom: { cutOffs: 1 } });
    expect(storyBackupSignalOf(error)).toBe("UNUSABLE");
  });
});

describe("every send is admitted and charged", () => {
  /** Haiku on the Anthropic wire as the repair model, through the preview policy, with its own money seam and ledger. */
  function haikuRepairModel(reply: string, costEnvelope: ProviderCostEnvelopeSeam) {
    const ledger: ProviderLedgerInput[] = [];
    const fetchImplementation = (async () => new Response(JSON.stringify({ id: "msg", type: "message", role: "assistant", model: HAIKU,
      content: [{ type: "text", text: reply }], stop_reason: "end_turn", usage: { input_tokens: 11, output_tokens: 22 } }),
    { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const native = new AnthropicMessagesProviderGateway({ endpoint: "https://api.anthropic.com/v1", model: HAIKU, maker: "Anthropic",
      fetchImplementation, persistRawArtifact: async (artifact) => artifact.artifactId,
      appendLedgerEntry: async (entry) => { ledger.push(entry); return entry.attemptId; },
      assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined,
      thinking: { parameter: "reasoning_effort", levels: ["high", "medium", "low"] }, ...previewTargetGatewayControls(CONFIG, { model: HAIKU }) });
    const gateway = withPreviewProviderCallPolicy({ call: (request) => native.call({ ...request, costEnvelope }) }, CONFIG, { model: HAIKU },
      { sleep: async () => undefined });
    return { gateway, ledger };
  }
  const seam = () => {
    const asked: string[] = [];
    const charged: string[] = [];
    const envelope: ProviderCostEnvelopeSeam = {
      assertCallAllowed: () => { asked.push("asked"); },
      recordCall: (observed) => { charged.push(observed.attemptId!); },
      assertUsageReported: () => undefined
    };
    return { asked, charged, envelope };
  };

  it("both of the same AI's sends and the copy: each admitted before it leaves and charged once, the copy on the repair model", async () => {
    const glmMoney = seam();
    const haikuMoney = seam();
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_BROKEN_AGAIN }], glmMoney.envelope);
    const haiku = haikuRepairModel(SCORE_COPY_AGAIN, haikuMoney.envelope);
    const result = await glm.routed(haiku.gateway).call(map());
    expect(result).toMatchObject({ content: SCORE_COPY_AGAIN, repairForm: "STRUCTURE" });
    expect(glmMoney.asked).toHaveLength(2);
    expect(glmMoney.charged).toEqual(glm.ledger.map((entry) => entry.attemptId));
    expect(new Set(glmMoney.charged).size).toBe(2);
    expect(haikuMoney.asked).toHaveLength(1);
    expect(haikuMoney.charged).toEqual(haiku.ledger.map((entry) => entry.attemptId));
    expect(haiku.ledger.map((entry) => [entry.callSiteKey, entry.outcome])).toEqual([["REPAIR:STRUCTURE:MAP:angles", "OK"]]);
  });

  it("a money stop before the same AI's second send keeps its name: nothing more is sent, the copy is not asked", async () => {
    let asked = 0;
    const stopping: ProviderCostEnvelopeSeam = {
      assertCallAllowed: () => { asked += 1; if (asked === 2) throw new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "spent"); },
      recordCall: () => undefined, assertUsageReported: () => undefined
    };
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_COPY }], stopping);
    const repair = untouched();
    await expect(glm.routed(repair.gateway).call(map())).rejects.toMatchObject({ code: "RUN_COST_ENVELOPE_MONEY_REACHED" });
    expect(glm.executions).toHaveLength(1);
    expect(repair.requests).toEqual([]);
  });
});

describe("the vendor's cache on the same AI's second send", () => {
  it("Haiku as the AI whose reply was unreadable: its full re-ask opens with the same marked material block", async () => {
    const sent: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
    const replies = ["Here it is, in prose.", "{\"answer\": \"It is so\", \"score\": 0.5}"];
    const fetchImplementation = (async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as (typeof sent)[number]);
      return new Response(JSON.stringify({ id: "msg", type: "message", role: "assistant", model: HAIKU,
        content: [{ type: "text", text: replies.shift() ?? "{}" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }),
        { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const native = new AnthropicMessagesProviderGateway({ endpoint: "https://api.anthropic.com/v1", model: HAIKU, maker: "Anthropic",
      fetchImplementation, persistRawArtifact: async (artifact) => artifact.artifactId, appendLedgerEntry: async (entry) => entry.attemptId,
      assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined,
      thinking: { parameter: "reasoning_effort", levels: ["high", "medium", "low"] }, ...previewTargetGatewayControls(CONFIG, { model: HAIKU }) });
    const preview = withPreviewProviderCallPolicy(native, CONFIG, { model: HAIKU }, { sleep: async () => undefined });
    const framed = buildFramedPrompt({ contract: { contractId: "fixture.cache.v1", instruction: "Answer.",
      answerForm: "Return only JSON {\"answer\": string, \"score\": number}." }, material: [{ name: "question", content: "Is it so?" }] });
    const result = await withStructureRepair(preview, { providerRef: HAIKU_REF, gateway: untouched().gateway, bound: ROUTE_BOUND })
      .call(map({ providerRef: HAIKU_REF, packet: framed.packet,
        buildRepairPacket: (rejected) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)) }));
    expect(result).toMatchObject({ repairForm: "FULL" });
    const [first, second] = sent.map((body) => body.messages[0]!.content as Array<{ text: string; cache_control?: unknown }>);
    expect(first).toHaveLength(1);
    expect(first![0]!.cache_control).toEqual({ type: "ephemeral" });
    // The first send's marked block, byte for byte, then the re-ask's block, unmarked, in the same turn (the wire joins them).
    expect(second![0]).toEqual(first![0]);
    expect(second).toHaveLength(2);
    expect(second![1]).not.toHaveProperty("cache_control");
  });
});
