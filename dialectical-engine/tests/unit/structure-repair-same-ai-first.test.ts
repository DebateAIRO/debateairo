/**
 * The order of repairs for an AI reply whose form is broken: code mends the form for free; then the SAME AI is asked again, its
 * second send starting with the first send's bytes so the vendor's cache is read; only when that AI's last reply is still broken
 * in form (or the call has no second send to give) does another AI, the cheap word-for-word copy, get it. A reply refused for what
 * it says never goes to the copy, which cannot change it. Through the real gateway, on the preview's own wire, with scripted replies.
 */
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { webReplyTextRef } from "@debateai/db";
import {
  AnthropicMessagesProviderGateway, OpenAICompatibleProviderGateway, PreviewVendorRefusedUnbilled, ProviderCallFailedError,
  ProviderContentUnacceptedError, buildFramedPrompt, buildFramedRepairPrompt, createPreviewGuardedFetch, parsePreviewProviderTestConfig,
  previewTargetGatewayControls, readPromptFrame, schemaFailureLocator, withPreviewProviderCallPolicy, withStructureRepair,
  type PreviewBudgetExecution, type ProviderCallRequest, type ProviderCostEnvelopeSeam, type ProviderGateway, type ProviderLedgerInput,
  type RawArtifactInput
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

/** A reply; or the gate's proof that the vendor refused the send unbilled (it was busy); or a billed vendor error. */
type Step = Readonly<{ content: string; finishReason?: string }> | Readonly<{ refuse: true }> | Readonly<{ status: number }>;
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
    if ("refuse" in next) throw new PreviewVendorRefusedUnbilled();
    if ("status" in next) return { status: next.status, body: JSON.stringify({ error: "vendor_error" }) };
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

  // The start estimate counts no copy for such a call (a web reader's, a step down to its last send), so it gets none: it
  // ends refused after its one send, as it always did, and the caller's own backups take over.
  it("keeps its old ending: its broken reply ends the call refused, and the copy is not asked", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_COPY }]);
    const repair = untouched();
    const error = await glm.routed(repair.gateway).call(once()).catch((caught: unknown) => caught);
    expect(glm.executions).toHaveLength(1);
    expect(repair.requests).toEqual([]);
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 1, lastRawArtifactRef: glm.artifacts[0]!.artifactId });
    expect(storyBackupSignalOf(error)).toBe("UNUSABLE");
  });
});

describe("the same AI's short follow-up answered with something other than the asked parts", () => {
  /** The panel's form on a step that may send twice (no judge's third send): the native gateway behind the policy. */
  const twoSendsOf = (glm: ReturnType<typeof glmHarness>): ProviderGateway =>
    ({ call: (request) => glm.native.call({ ...request, thinkingLevel: "high", maxAttemptsThisCall: 2 }) });
  const panel = () => panelRequest(scoreRequest());

  it("the whole correct answer: the step's own check reads it as a whole answer and accepts it; the copy is never asked", async () => {
    const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: JSON.stringify(BASE) }]);
    const repair = untouched();
    const result = await glm.routed(repair.gateway, twoSendsOf(glm)).call(panel());
    expect(result).toMatchObject({ content: JSON.stringify(BASE), repairForm: "PATCH", rawArtifactRef: glm.artifacts[1]!.artifactId });
    expect(repair.requests).toEqual([]);
    expect(glm.ledger.map((entry) => entry.outcome)).toEqual(["FAILED", "OK"]);
  });

  it("prose, or an empty object: the form is still broken, so the copy copies the first reply, named after it", async () => {
    for (const answer of ["I keep my earlier answer.", "{}"]) {
      const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: answer }]);
      const repair = scriptedRepairGateway(JSON.stringify(BASE));
      const result = await glm.routed(repair.gateway, twoSendsOf(glm)).call(panel());
      expect(brokenReplyOf(repair.requests[0]!)).toBe(WRAPPED_QUALITY);
      expect(result).toMatchObject({ content: JSON.stringify(BASE), repairForm: "STRUCTURE", repairAttempts: 2,
        rawArtifactRef: glm.artifacts[0]!.artifactId, ledgerEntryRef: glm.ledger[0]!.attemptId });
    }
  });

  it("a whole answer itself broken in form: the copy copies that whole answer, named after it", async () => {
    const whole = JSON.stringify(WRAPPED);
    const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: whole }]);
    const repair = scriptedRepairGateway(JSON.stringify(BASE));
    const result = await glm.routed(repair.gateway, twoSendsOf(glm)).call(panel());
    expect(brokenReplyOf(repair.requests[0]!)).toBe(whole);
    expect(result).toMatchObject({ content: JSON.stringify(BASE), repairForm: "STRUCTURE", rawArtifactRef: glm.artifacts[1]!.artifactId });
  });

  it("a whole answer refused for what it says: the copy copies the first reply, never the refused content", async () => {
    const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: JSON.stringify({ ...BASE, evidence: { quality: 0.5 } }) }]);
    const repair = scriptedRepairGateway(JSON.stringify(BASE));
    const result = await glm.routed(repair.gateway, twoSendsOf(glm)).call(panel());
    expect(brokenReplyOf(repair.requests[0]!)).toBe(WRAPPED_QUALITY);
    expect(result).toMatchObject({ content: JSON.stringify(BASE), rawArtifactRef: glm.artifacts[0]!.artifactId });
  });

  it("a merged object on a call that keeps replies out of its records: the copy copies the first reply, its record naming that reply", async () => {
    const glm = glmHarness([{ content: WRAPPED_QUALITY }, { content: STILL_WRAPPED }]);
    const repair = scriptedRepairGateway(JSON.stringify(BASE));
    const replyRecord = { store: async (artifactId: string) => webReplyTextRef(artifactId), refOf: webReplyTextRef };
    await glm.routed(repair.gateway, twoSendsOf(glm)).call({ ...panel(), replyRecord });
    const sent = repair.requests[0]!;
    // The record names the first reply's own stored text; the vendor is sent that text.
    expect(brokenReplyOf(sent)).toBe(webReplyTextRef(glm.artifacts[0]!.artifactId));
    expect(brokenReplyOf({ ...sent, packet: await sent.vendorPacketOf!(sent.packet) })).toBe(WRAPPED_QUALITY);
  });
});

describe("the same AI's follow-up that could not be sent or answered", () => {
  it("a vendor error on the follow-up: the copy copies the first reply, and the call is answered", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { status: 502 }]);
    const repair = scriptedRepairGateway(SCORE_COPY);
    const result = await glm.routed(repair.gateway).call(map());
    expect(glm.executions).toHaveLength(2);
    expect(brokenReplyOf(repair.requests[0]!)).toBe(SCORE_BROKEN);
    expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "STRUCTURE", rawArtifactRef: glm.artifacts[0]!.artifactId,
      ledgerEntryRef: glm.ledger[0]!.attemptId });
  });

  it("and the copy refused too: the call ends as an unusable reply, the follow-up's failure beside it, so the backups are asked", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }]); // the script runs out: a vendor error on the follow-up
    const error = await glm.routed(scriptedRepairGateway(SCORE_COPY.replace("0.5", "0.9")).gateway).call(map()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderContentUnacceptedError);
    expect(error).toMatchObject({ attempts: 2, lastParseStatus: "PARSE_FAILED", lastRawArtifactRef: glm.artifacts[0]!.artifactId,
      lastLedgerEntryRef: glm.ledger[0]!.attemptId, followUpFailure: { outcome: "FAILED", ledgerEntryRef: glm.ledger[1]!.attemptId } });
    // The story's backup reads the unusable reply; the seat moves to its backup AI for the vendor's failure.
    expect(storyBackupSignalOf(error)).toBe("UNUSABLE");
    expect(seatFailureCause(error)).toBe("TRANSPORT_FAILURE");
  });

  // What can never be a follow-up's failure: the run's own stops. Each keeps its name and ends the call, with no copy.
  it("a money stop or the attempt allowance before or on the follow-up's send is never a follow-up's failure", async () => {
    type Stop = Readonly<{ name: string; extra: (glm: ReturnType<typeof glmHarness>) => Partial<ProviderCallRequest>; seam?: ProviderCostEnvelopeSeam }>;
    const onSecond = (stop: () => never) => { let count = 0; return () => { count += 1; if (count === 2) stop(); }; };
    const stops: Stop[] = [
      { name: "CALL_BUDGET_EXHAUSTED", extra: () => ({ assertAttemptAllowed: onSecond(() => { throw new TypedDomainError("CALL_BUDGET_EXHAUSTED", "spent"); }) }) },
      { name: "RUN_COST_ENVELOPE_EXHAUSTED", extra: () => ({ assertAttemptAllowed: onSecond(() => { throw new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "spent"); }) }) },
      { name: "RUN_COST_ENVELOPE_MONEY_REACHED", extra: () => ({}), seam: { assertCallAllowed: onSecond(() => {
        throw new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "spent"); }), recordCall: () => undefined, assertUsageReported: () => undefined } },
      { name: "PROVIDER_USAGE_UNREPORTED", extra: () => ({}), seam: { assertCallAllowed: () => undefined, recordCall: () => undefined,
        assertUsageReported: onSecond(() => { throw new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "no usage"); }) } }
    ];
    for (const stop of stops) {
      const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_COPY }], stop.seam);
      const repair = untouched();
      const error = await glm.routed(repair.gateway).call({ ...map(), ...stop.extra(glm) }).catch((caught: unknown) => caught);
      expect(error, stop.name).toMatchObject({ code: stop.name });
      expect(error, stop.name).not.toBeInstanceOf(ProviderContentUnacceptedError);
      expect(repair.requests, stop.name).toEqual([]);
      expect(seatFailureCause(error), stop.name).toBeNull();
    }
    // A send whose money could not be recorded ends the call as a failed call: never a copy, never a follow-up's failure.
    let charges = 0;
    const unrecorded: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, assertUsageReported: () => undefined,
      recordCall: () => { charges += 1; if (charges === 2) throw new Error("the charge's store write failed"); } };
    const glm = glmHarness([{ content: SCORE_BROKEN }, { content: SCORE_COPY }], unrecorded);
    const repair = untouched();
    const error = await glm.routed(repair.gateway).call(map()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderCallFailedError);
    expect(repair.requests).toEqual([]);
  });

  it("a follow-up refused unbilled is resent once inside the call: the first send is never sent again", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { refuse: true }, { content: SCORE_COPY }]);
    const result = await glm.routed(untouched().gateway).call(map());
    expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "FULL" });
    const bodies = glm.bodies();
    expect(bodies).toHaveLength(3);
    expect(bodies[2]).toEqual(bodies[1]);
    expect(bodies[1]!.messages.length).toBeGreaterThan(bodies[0]!.messages.length);
    expect(glm.ledger.map((entry) => entry.outcome)).toEqual(["FAILED", "REFUSED", "OK"]);
  });

  it("refused unbilled twice: then the copy of the first reply; never a third send to the same AI", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, { refuse: true }, { refuse: true }, { content: SCORE_COPY }]);
    const repair = scriptedRepairGateway(SCORE_COPY);
    const result = await glm.routed(repair.gateway).call(map());
    expect(glm.executions).toHaveLength(3);
    expect(brokenReplyOf(repair.requests[0]!)).toBe(SCORE_BROKEN);
    expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "STRUCTURE", rawArtifactRef: glm.artifacts[0]!.artifactId });
  });

  it("a follow-up to a content refusal refused unbilled: resent inside the call too, never the whole call", async () => {
    const glm = glmHarness([{ content: "{\"answer\": \"It is so, by the city's own figures\"}" }, { refuse: true }, { content: "{\"score\": 0.5}" }]);
    const result = await glm.routed(untouched().gateway).call(map());
    expect(result.repairForm).toBe("PATCH");
    expect(JSON.parse(result.content)).toEqual(JSON.parse(SCORE_COPY));
    const bodies = glm.bodies();
    expect(bodies).toHaveLength(3);
    expect(bodies[2]).toEqual(bodies[1]);
  });

  it("a follow-up to a content refusal refused unbilled twice: the call ends as the follow-up's failure, never sent from its start again", async () => {
    const glm = glmHarness([{ content: "{\"answer\": \"It is so, by the city's own figures\"}" }, { refuse: true }, { refuse: true }, { content: SCORE_COPY }]);
    const error = await glm.routed(untouched().gateway).call(map()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ProviderCallFailedError);
    const bodies = glm.bodies();
    expect(bodies).toHaveLength(3);
    // The third send is the follow-up again, never the first question again.
    expect(bodies[2]).toEqual(bodies[1]);
  });
});

/**
 * A judge call (three sends) straight on a native relay gateway, scripted, with the money seam when given: its policy facts set
 * as the preview sets them. Replies are a content, or a status with its body.
 */
function relayJudge(replies: Array<Readonly<{ content: string }> | Readonly<{ status: number; body: unknown }>>, costEnvelope?: ProviderCostEnvelopeSeam) {
  const bodies: Body[] = [];
  const fetchImplementation = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Body);
    const next = replies.shift() ?? { status: 599, body: { error: "script_exhausted" } };
    const headers = { "content-type": "application/json" };
    if ("content" in next) {
      return new Response(JSON.stringify({ id: `fixture-${String(bodies.length)}`, model: GLM, choices: [{ message: { content: next.content },
        finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } }), { status: 200, headers });
    }
    return new Response(JSON.stringify(next.body), { status: next.status, headers });
  }) as typeof fetch;
  const native = new OpenAICompatibleProviderGateway({ endpoint: "https://relay.example/v1", model: GLM, maker: "Z.AI", fetchImplementation,
    persistRawArtifact: async (artifact) => artifact.artifactId, appendLedgerEntry: async (entry) => entry.attemptId,
    assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined });
  const judge: ProviderGateway = { call: (request) => native.call({ ...request, maxAttemptsThisCall: 2, fullReAskAfterPatch: true,
    retryOnlyAfterContentRejection: true, ...(costEnvelope === undefined ? {} : { costEnvelope }) }) };
  return { judge, bodies };
}

describe("a stop on the judge call's third send after a follow-up that gave nothing: the call ends, the copy is never sent", () => {
  const routed = (judge: ProviderGateway, repair: ReturnType<typeof scriptedRepairGateway>) =>
    withStructureRepair(judge, { providerRef: HAIKU_REF, gateway: repair.gateway, bound: ROUTE_BOUND });
  // The first reply is read and patched, the short follow-up's answer is no object, so the full re-ask is the third send.
  const FIRST_TWO = [{ content: WRAPPED_QUALITY }, { content: "not json" }] as const;

  it("the third send's money could not be recorded: no paid copy is sent while it is unrecorded", async () => {
    let charges = 0;
    const seam: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, assertUsageReported: () => undefined,
      recordCall: () => { charges += 1; if (charges === 3) throw new Error("the charge's store write failed"); } };
    const { judge, bodies } = relayJudge([...FIRST_TWO, { content: JSON.stringify(BASE) }], seam);
    const repair = untouched();
    const error = await routed(judge, repair).call(panelRequest(scoreRequest())).catch((caught: unknown) => caught);
    expect(bodies).toHaveLength(3);
    expect(repair.requests).toEqual([]);
    expect(error).toBeInstanceOf(ProviderCallFailedError);
  });

  it("the third send met the subscription's usage cap: the cap reaches the seat caller, which switches at once", async () => {
    const { judge, bodies } = relayJudge([...FIRST_TWO, { status: 429, body: { x_cli_relay_error: "CLI_RELAY_USAGE_CAP" } }]);
    const repair = untouched();
    const error = await routed(judge, repair).call(panelRequest(scoreRequest())).catch((caught: unknown) => caught);
    expect(bodies).toHaveLength(3);
    expect(repair.requests).toEqual([]);
    expect(error).toBeInstanceOf(ProviderCallFailedError);
    expect(seatFailureCause(error)).toBe("USAGE_CAP");
  });

});

describe("a judge call's third send that would not fit the packet cap", () => {
  it("is never sent: no stop of the run's, so the copy copies the best earlier reply, as for a reply whose form is broken", async () => {
    const huge = buildFramedPrompt({ contract: { contractId: "test.oversized.v1", instruction: "Answer.", answerForm: "Return {}." },
      material: [{ name: "padding", content: "x".repeat(300 * 1024) }] }).packet;
    // The first reply is read and patched, the short follow-up's answer is no object, so the full re-ask would be the third send.
    const { judge, bodies } = relayJudge([{ content: WRAPPED_QUALITY }, { content: "not json" }, { content: JSON.stringify(BASE) }]);
    const repair = scriptedRepairGateway(JSON.stringify(BASE));
    const result = await withStructureRepair(judge, { providerRef: HAIKU_REF, gateway: repair.gateway, bound: ROUTE_BOUND })
      .call({ ...panelRequest(scoreRequest()), buildRepairPacket: () => huge });
    expect(bodies).toHaveLength(2);
    expect(repair.requests).toHaveLength(1);
    // The short follow-up wrote no whole answer, so the best earlier reply is the first one.
    expect(brokenReplyOf(repair.requests[0]!)).toBe(WRAPPED_QUALITY);
    // The patch and the copy: the re-ask that would not fit was not sent.
    expect(result).toMatchObject({ repairForm: "STRUCTURE", repairAttempts: 2 });
    expect(JSON.parse(result.content)).toEqual(BASE);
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

  it("broken in form, then the same AI's re-ask cut off with no send left: the copy copies the first reply", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, CUT]);
    const repair = scriptedRepairGateway(SCORE_COPY);
    const result = await glm.routed(repair.gateway).call(map());
    expect(brokenReplyOf(repair.requests[0]!)).toBe(SCORE_BROKEN);
    expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "STRUCTURE", rawArtifactRef: glm.artifacts[0]!.artifactId });
  });

  it("and its copy refused too: the call ends as an unusable reply, never as out of room", async () => {
    const glm = glmHarness([{ content: SCORE_BROKEN }, CUT]);
    const error = await glm.routed(scriptedRepairGateway(SCORE_COPY.replace("0.5", "0.9")).gateway).call(map()).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 2, lastParseStatus: "PARSE_FAILED", lastRawArtifactRef: glm.artifacts[0]!.artifactId });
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
    // The first send's marked turn, byte for byte; then the AI's own unreadable reply as its own turn, then the re-ask's block,
    // unmarked, in a turn of its own.
    expect(second).toEqual(first);
    expect(sent[1]!.messages.map((turn) => turn.role)).toEqual(["user", "assistant", "user"]);
    expect(sent[1]!.messages[1]!.content).toBe("Here it is, in prose.");
    expect(typeof sent[1]!.messages[2]!.content).toBe("string");
  });
});
