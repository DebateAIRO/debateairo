/**
 * The report family's calls may send a second time on the shared gates. A report's check (and its writers, a dig's and a climb's
 * rewrite, the main-answer update, a public report, the contribution check) used to send once per call, so a reply its own check
 * refused, or one cut off at its limit, ended the call with the money already spent. Now such a call gets the repair order every
 * debate step has, through the real gateway:
 *  (a) a broken form: code's salvage, then the SAME AI asked again (the first request's bytes first, so the vendor's cache reads
 *      them), and only a reply still broken in form goes to the cheap word-for-word copy by the repair model;
 *  (b) a readable reply refused at named members: the short follow-up to the SAME AI (its first request, its own reply as its own
 *      turn, only the failing paths), at the call's own level, the first request's bytes first so the vendor's cache reads them;
 *  (c) a reply cut off at its limit: sent again with more room where the call has any left below the gates' cap, one level of
 *      thinking lower where thinking ate the room.
 * A transport failure still ends the call after one send. Each send is admitted against the closing's reserve before it leaves, and
 * charged by the money seam.
 */
import { describe, expect, it } from "vitest";
import { backupCheckerCallSiteKey, reportFamilyCallOf, type RefusalIssue } from "@debateai/kernel";
import {
  AnthropicMessagesProviderGateway, OpenAICompatibleProviderGateway, ProviderCallFailedError, ProviderContentUnacceptedError, buildFramedPrompt,
  buildFramedRepairPrompt, createPreviewGuardedFetch, parsePreviewProviderTestConfig, previewLengthRetryOf, previewModelRow,
  previewTargetGatewayControls, readPromptFrame, schemaFailureLocator, withPreviewProviderCallPolicy, withStructureRepair,
  type AttemptProjection, type PreviewBudgetExecution, type ProviderCallRequest, type ProviderCallResult, type ProviderCostEnvelopeSeam,
  type ProviderGateway, type ProviderLedgerInput, type RawArtifactInput
} from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY, PATH_REWRITE_POLICY } from "@debateai/register";
import {
  answerUpdateCallSiteRole, contributionCheckCallSiteRole, investigationReportCallSiteRole, pathClimbCallSiteRole, pathRewriteCallSiteRole,
  publicReportCallSiteRole, storyBackupSignalOf, storyCheckerBackupSignalOf, writeOverallAnswer, type StoryRoleMaker
} from "@debateai/story";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { closeInvestigation, closingRandomBytes, type InvestigationCloseSettings } from "../../apps/runner/src/investigation-close.js";
import { buildInvestigationDossier, investigationReportGuard } from "../../apps/runner/src/investigation-dossier.js";
import { investigationReportAttemptMicros } from "../../apps/runner/src/investigation-close-sources.js";
import {
  OBJECTION, PRICES, ROOT, SATISFIED, SATISFIED_STORY, closingOf, fittingAnswer, investigationInput, memoryReports, projectedMicrosOf, satisfiedCheck, settingsOver,
  team
} from "../support/investigation-close-world.js";
import { HAIKU_REF, scriptedRepairGateway } from "../support/lg-a-harness.js";

const GLM = "zai-org/GLM-5.3-Flash";
const HAIKU = "claude-haiku-5-5";
const GATES = {
  deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", scope_id: "report-second-send-fixture",
  anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  free_model_ids: [GLM, HAIKU], premium_model_ids: [GLM, HAIKU]
};
const CONFIG = parsePreviewProviderTestConfig(JSON.stringify(GATES))!;
/** The owner's table with a slip_fix level for GLM: only the copy call thinks at it, never a follow-up. */
const SLIP_FIX = parsePreviewProviderTestConfig(JSON.stringify({ ...GATES, thinking_levels: { [GLM]: { steps: { slip_fix: "low" } } } }))!;
/** The most an ordinary call may ask on the gates (packages/providers preview-models.ts PREVIEW_ANSWER_CAP_TOKENS): every row's bound. */
const GATE_CAP = 32_768;

/* ----------------------------------------------------------------- the policy */

/** Every report family key with the role its site carries, a backup checker's key with its checker's. */
const FAMILY: readonly (readonly [string, "SYNTHESIZER" | "EVALUATOR"])[] = [
  ["INVESTIGATION_REPORT:ANSWER:1", "SYNTHESIZER"], ["INVESTIGATION_REPORT:ANSWER_ASKED:2", "SYNTHESIZER"],
  ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR"], ["INVESTIGATION_REPORT:STORY:3", "SYNTHESIZER"],
  ["INVESTIGATION_REPORT:STORY_CHECK:4", "EVALUATOR"], ["ANSWER_UPDATE:ANSWER:1", "SYNTHESIZER"], ["ANSWER_UPDATE:ANSWER_CHECK:2", "EVALUATOR"],
  ["PUBLIC_REPORT:STORY:1", "SYNTHESIZER"], ["PUBLIC_REPORT:ANSWER_CHECK:3", "EVALUATOR"],
  ["PATH_REWRITE:WRITER:1", "SYNTHESIZER"], ["PATH_REWRITE:CHECKER:4", "EVALUATOR"], ["PATH_CLIMB:WRITER:2", "SYNTHESIZER"],
  ["PATH_CLIMB:CHECKER:1", "EVALUATOR"], ["CONTRIBUTION_CHECK:CHECKER:1", "EVALUATOR"], ["CONTRIBUTION_CHECK:CHECKER:2", "EVALUATOR"],
  ["INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", "EVALUATOR"], ["INVESTIGATION_REPORT:STORY_CHECK:2:BACKUP", "EVALUATOR"],
  ["ANSWER_UPDATE:ANSWER_CHECK:1:BACKUP", "EVALUATOR"], ["PUBLIC_REPORT:STORY_CHECK:1:BACKUP", "EVALUATOR"],
  ["PATH_REWRITE:CHECKER:1:BACKUP", "EVALUATOR"], ["PATH_CLIMB:CHECKER:3:BACKUP", "EVALUATOR"]
];
/** Keys of the same families that name no report family call, or not on these terms. */
const NOT_FAMILY: readonly (readonly [string, "SYNTHESIZER" | "EVALUATOR"])[] = [
  ["INVESTIGATION_REPORT:ANSWER:1:BACKUP", "SYNTHESIZER"], ["PATH_REWRITE:WRITER:1:BACKUP", "SYNTHESIZER"],
  ["CONTRIBUTION_CHECK:CHECKER:1:BACKUP", "EVALUATOR"], ["PATH_REWRITE:SUGGEST:1", "SYNTHESIZER"],
  ["INVESTIGATION_REPORT:ANSWER:5", "SYNTHESIZER"], ["REPAIR:STRUCTURE:INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR"],
  ["ANSWER_UPDATE:STORY:1", "SYNTHESIZER"], ["CONTRIBUTION_CHECK:CHECKER:3", "EVALUATOR"],
  // The result built again after a dig (part 3a) is not made any more: the dig writes the whole answer again at the update's own sites.
  ["ANSWER_UPDATE:RESULT:1", "SYNTHESIZER"], ["ANSWER_UPDATE:RESULT_REPAIR:1", "SYNTHESIZER"]
];

function familyRequest(callSiteKey: string, role: "SYNTHESIZER" | "EVALUATOR", change: Partial<ProviderCallRequest> = {}): ProviderCallRequest {
  const framed = buildFramedPrompt({
    contract: { contractId: "report.answer-check.v5", instruction: "Check the synthetic answer.", answerForm: "Return {\"satisfied\": true | false}." },
    material: [{ name: "candidate_answer", content: "One synthetic answer." }]
  });
  return { runId: "run:synthetic", subjectItemId: "report:synthetic", callSiteKey, role, lane: "story",
    bound: INVESTIGATION_REPORT_POLICY.checkerBound, contractHash: "contract:synthetic-report", providerRef: "preview:fixture-a",
    packet: framed.packet, preferredResponseFormat: "json_object", classifyContent: () => ({ parseStatus: "PARSED", parseError: null }),
    buildRepairPacket: (rejected) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)), ...change };
}
const RESULT: ProviderCallResult = { content: "{}", rawArtifactRef: "artifact:fixture", ledgerEntryRef: "ledger:fixture",
  provider: "openai-compatible-http", model: GLM, maker: "Z.AI", modelVersion: GLM };
async function forwarded(request: ProviderCallRequest, config = CONFIG): Promise<ProviderCallRequest> {
  let received: ProviderCallRequest | undefined;
  await withPreviewProviderCallPolicy({ call: async (effective) => { received = effective; return RESULT; } }, config, { model: GLM }).call(request);
  if (received === undefined) throw new Error("PREVIEW_REQUEST_NOT_FORWARDED");
  return received;
}

describe("the report family on the shared gates: the policy", () => {
  it("names the same calls the story package builds, each at its own role", () => {
    const roleOf = (key: string) => investigationReportCallSiteRole(key) ?? answerUpdateCallSiteRole(key) ?? publicReportCallSiteRole(key)
      ?? pathRewriteCallSiteRole(key) ?? pathClimbCallSiteRole(key) ?? contributionCheckCallSiteRole(key);
    for (const [key, role] of FAMILY) {
      expect(reportFamilyCallOf(key, "story"), key).not.toBeNull();
      expect(roleOf(key), key).toBe(role);
      expect(reportFamilyCallOf(key, "story")!.site, key).toBe(role === "SYNTHESIZER" ? "WRITER" : "CHECKER");
      // Only on the story lane: the first debate's main answer sends the report's steps on the served lane under its own keys.
      expect(reportFamilyCallOf(key, "served"), key).toBeNull();
    }
    for (const [key] of NOT_FAMILY) expect(reportFamilyCallOf(key, "story"), key).toBeNull();
  });

  it.each(FAMILY)("%s may send a second time, only after its own check refused the reply, with length-retry facts", async (callSiteKey, role) => {
    const effective = await forwarded(familyRequest(callSiteKey, role));
    expect(effective.maxAttemptsThisCall).toBe(2);
    expect(effective.retryOnlyAfterContentRejection).toBe(true);
    expect(effective.attemptScope).toBe("actor");
    // The report family keeps the patch and its one follow-up: no third send (that is the judge calls' alone).
    expect(effective.fullReAskAfterPatch).toBeUndefined();
    expect(effective.lengthRetry).toEqual(expect.objectContaining({ answerRoomTokens: expect.any(Number) }));
    expect(effective.lengthRetry!.answerRoomTokens).toBeGreaterThan(0);
  });

  it.each(NOT_FAMILY)("%s keeps one send", async (callSiteKey, role) => {
    expect((await forwarded(familyRequest(callSiteKey, role))).maxAttemptsThisCall).toBe(1);
  });

  it.each([
    ["the writer's role at a check's site", familyRequest("INVESTIGATION_REPORT:ANSWER_CHECK:1", "SYNTHESIZER")],
    ["the check's role at a writer's site", familyRequest("PATH_REWRITE:WRITER:1", "EVALUATOR")],
    ["a lifetime bound of one", familyRequest("INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR", { bound: { ...INVESTIGATION_REPORT_POLICY.checkerBound, maxAttempts: 1 } })],
    ["no check of its own", (({ classifyContent: _gone, ...rest }) => rest)(familyRequest("INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR"))],
    ["no repair packet", (({ buildRepairPacket: _gone, ...rest }) => rest)(familyRequest("INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR"))]
  ] as const)("keeps one send with %s, as a debate step would", async (_name, request) => {
    expect((await forwarded(request)).maxAttemptsThisCall).toBe(1);
  });

  it("sizes the room a cut-off reply needed as the step the key names, without giving the key a length step", () => {
    const glm = previewModelRow(GLM)!;
    const room = (callSiteKey: string) => previewLengthRetryOf({ callSiteKey, lane: "story" }, glm, "high");
    // 150, 250 and 350 words at Standard, by the runaway factor 4 and 3 tokens a word; the storyteller's own sum.
    expect(room("INVESTIGATION_REPORT:ANSWER_CHECK:1")).toEqual({ answerRoomTokens: 1_800, lowerThinkingLevel: "low" });
    expect(room("INVESTIGATION_REPORT:STORY_CHECK:1:BACKUP")).toEqual({ answerRoomTokens: 3_000, lowerThinkingLevel: "low" });
    expect(room("PATH_REWRITE:WRITER:1")).toEqual({ answerRoomTokens: 4_200, lowerThinkingLevel: "low" });
    expect(room("INVESTIGATION_REPORT:STORY:1")!.answerRoomTokens).toBe(previewLengthRetryOf({ callSiteKey: "STORY:STORYTELLER:1", lane: "story" }, glm, "high")!.answerRoomTokens);
    // The run's own guided words win where the request names them, as for a debate step.
    expect(previewLengthRetryOf({ callSiteKey: "ANSWER_UPDATE:ANSWER:1", lane: "story", guidedWords: 100 }, glm, "high")!.answerRoomTokens).toBe(1_200);
    // At the row's lowest level there is no lower one.
    expect(previewLengthRetryOf({ callSiteKey: "PATH_REWRITE:CHECKER:1", lane: "story" }, glm, "low")).toEqual({ answerRoomTokens: 1_800, lowerThinkingLevel: null });
    expect(previewLengthRetryOf({ callSiteKey: "INVESTIGATION_REPORT:ANSWER_CHECK:1", lane: "served" }, glm, "high")).toBeUndefined();
  });

  it("asks each check at the bound it states, never above the gates' cap: 32,768 for the report's and the rewrite's", async () => {
    expect(INVESTIGATION_REPORT_POLICY.checkerBound.tokenCeiling).toBe(GATE_CAP);
    expect(PATH_REWRITE_POLICY.checkerBound.tokenCeiling).toBe(GATE_CAP);
    expect(previewModelRow(GLM)!.outputBound).toBe(GATE_CAP);
    expect((await forwarded(familyRequest("INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR"))).bound.tokenCeiling).toBe(GATE_CAP);
    expect((await forwarded(familyRequest("PATH_REWRITE:CHECKER:1", "EVALUATOR", { bound: PATH_REWRITE_POLICY.checkerBound }))).bound.tokenCeiling).toBe(GATE_CAP);
    // The first debate's two checks keep theirs, 16,384 each: the path's answer so far and the main answer's check.
    expect(PATH_REWRITE_POLICY.outcomeCheckerBound.tokenCeiling).toBe(16_384);
    expect(INVESTIGATION_REPORT_POLICY.firstDebateCheckerBound.tokenCeiling).toBe(16_384);
  });

  it("runs the second send at the call's own level, even when the table has a slip_fix level", async () => {
    expect((await forwarded(familyRequest("INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR"), SLIP_FIX)).repairThinkingLevel).toBeUndefined();
    expect((await forwarded(familyRequest("INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR"))).repairThinkingLevel).toBeUndefined();
  });
});

/* ----------------------------------------------------------------- the real gateway */

type Step = Readonly<{ content: string; finishReason?: string; reasoningTokens?: number }> | Readonly<{ status: number }>;
type Body = Readonly<{ messages: readonly { role: string; content: string }[]; max_tokens?: number; max_completion_tokens?: number;
  reasoning_effort?: string; response_format?: unknown }>;

/** GLM on the preview's own DeepInfra wire (as tests/support/lg-a-harness.ts builds it), scripted; every body is one the gate takes. */
function glmHarness(script: Step[], config = CONFIG, costEnvelope?: ProviderCostEnvelopeSeam) {
  const executions: PreviewBudgetExecution[] = [];
  const artifacts: RawArtifactInput[] = [];
  const ledger: ProviderLedgerInput[] = [];
  const fetcher = createPreviewGuardedFetch({ execute: async (input) => {
    executions.push(input);
    const next = script.shift();
    if (next === undefined) return { status: 599, body: JSON.stringify({ error: "script_exhausted" }) };
    if ("status" in next) return { status: next.status, body: JSON.stringify({ error: "vendor_error" }) };
    return { status: 200, body: JSON.stringify({ id: `fixture-${String(executions.length)}`, model: GLM,
      choices: [{ message: { content: next.content }, finish_reason: next.finishReason ?? "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: next.reasoningTokens ?? 20,
        ...(next.reasoningTokens === undefined ? {} : { completion_tokens_details: { reasoning_tokens: next.reasoningTokens } }) } }) };
  } });
  const native = new OpenAICompatibleProviderGateway({
    endpoint: "https://api.deepinfra.com/v1/openai", model: GLM, maker: "Z.AI", fetchImplementation: fetcher,
    assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined,
    persistRawArtifact: async (artifact) => { artifacts.push(artifact); return artifact.artifactId; },
    appendLedgerEntry: async (entry) => { ledger.push(entry); return entry.attemptId; },
    supportsJsonObjectResponse: true, ...previewTargetGatewayControls(config, { model: GLM })
  });
  // The money seam the counting gateway hands down, when the test gives one.
  const seamed: ProviderGateway = costEnvelope === undefined ? native : { call: (request) => native.call({ ...request, costEnvelope }) };
  const preview = withPreviewProviderCallPolicy(seamed, config, { model: GLM }, { sleep: async () => undefined });
  const repair = scriptedRepairGateway(new Error("the repair model must not be asked"));
  return { preview, executions, artifacts, ledger, repair,
    /** As the runner wires every member: the structure-repair route around the preview-wrapped gateway (here a scripted repair model). */
    routed: (route = repair) => withStructureRepair(preview, { providerRef: HAIKU_REF, gateway: route.gateway, bound: { tokenCeiling: GATE_CAP, deadlineMs: 1_260_000 } }),
    bodies: () => executions.map((execution) => JSON.parse(execution.requestBody) as Body) };
}
const maxTokensOf = (body: Body) => body.max_tokens ?? body.max_completion_tokens;

/** The report's answer step with a scripted writer and `checker` as its check, the closing's own material, fence and guard. */
async function answerStep(checker: ProviderGateway, writer?: ProviderGateway, answerAskedFor?: string) {
  const dossier = buildInvestigationDossier({ ...investigationInput(), ...(answerAskedFor === undefined ? {} : { answerAskedFor }) });
  if (dossier.kind !== "BUILT") throw new Error("the dossier did not fit");
  const vendors = team();
  const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
  const maker = (provider: ProviderGateway, providerRef: string): StoryRoleMaker => ({ provider, providerRef });
  const written = await writeOverallAnswer({ runId: ROOT, subjectItemId: "investigation-report:fixture", contractHash: engineContractHash(),
    maxRounds: 1, later: false, writer: maker(writer ?? vendors.haiku.provider, "ref-haiku"), checker: maker(checker, "ref-glm"), backupCandidates: [],
    material: dossier.material, send: (chosen, request) => chosen.provider.call(request), guard: investigationReportGuard,
    randomBytes: closingRandomBytes(Buffer.alloc(32, 7)), log: (event, detail) => { logged.push({ event, detail }); },
    ...(answerAskedFor === undefined ? {} : { endGame: true as const }) });
  return { written, logged };
}
const VERDICT_REFUSED = "{\"satisfied\": \"yes\", \"problem\": null, \"part\": null}";

describe("(b) a report check refused at a named member: the short follow-up to the same AI", () => {
  it("asks only the failing member, with the first request's bytes first and its own reply as its own turn, at the call's level", async () => {
    const glm = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }], SLIP_FIX);
    const { written } = await answerStep(glm.routed());
    expect(written.outcome.outcome).toBe("READY");
    const [first, second] = glm.bodies() as [Body, Body];
    expect(glm.bodies()).toHaveLength(2);
    // The cache's prefix: the second request opens with the first request's messages, byte for byte, in the same order.
    expect(second.messages.slice(0, first.messages.length).map((message) => JSON.stringify(message)))
      .toEqual(first.messages.map((message) => JSON.stringify(message)));
    expect(JSON.stringify(second.messages).startsWith(JSON.stringify(first.messages).slice(0, -1))).toBe(true);
    // Then the AI's own reply as its own turn, word for word, and one block naming only the failing member.
    expect(second.messages.slice(first.messages.length).map((message) => message.role)).toEqual(["assistant", "user"]);
    expect(second.messages[first.messages.length]!.content).toBe(VERDICT_REFUSED);
    const fields = new Map(readPromptFrame({ messages: [first.messages[0]! as never, second.messages.at(-1)! as never] }).fields
      .map((field) => [field.name, field.content] as const));
    expect(fields.get("machine_rejection_paths")).toBe("satisfied");
    expect(fields.get("machine_reply_form")).toBe("PATCH");
    // The same response form, room and thinking level: the table's slip_fix is the copy call's, never a follow-up's.
    expect([first.reasoning_effort, second.reasoning_effort]).toEqual(["high", "high"]);
    expect(maxTokensOf(second)).toBe(maxTokensOf(first));
    expect(second.response_format).toEqual(first.response_format);
    expect(glm.artifacts.map((artifact) => [artifact.replyForm, artifact.replyFailureClass, artifact.parseStatus]))
      .toEqual([["ORIGINAL", "CONTENT", "SCHEMA_FAILED"], ["PATCH", null, "PARSED"]]);
    expect(glm.ledger.map((entry) => [entry.callSiteKey, entry.outcome])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "FAILED"], ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "OK"]]);
    // The refusal record: the broken rule's code and its place, never a word of the reply.
    expect(glm.artifacts[0]!.refusalIssues).toEqual([{ code: "invalid_type", path: "satisfied" }]);
    expect(glm.artifacts[1]!.refusalIssues).toBeUndefined();
  });

  it("so does the check of a report told of the end game: the end game stands in the first request alone, whose bytes come first again", async () => {
    const THING = "The timetable\nL1. Boats: 4 an hour";
    const glm = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }], SLIP_FIX);
    const { written } = await answerStep(glm.routed(), undefined, THING);
    expect(written.outcome.outcome).toBe("READY");
    const [first, second] = glm.bodies() as [Body, Body];
    expect(glm.bodies()).toHaveLength(2);
    const asked = readPromptFrame({ messages: first.messages.slice(0, 2) as never });
    expect([asked.contractId, asked.fields.find((field) => field.name === "answer_asked_for")?.content]).toEqual(["report.answer-check.end-game.v1", THING]);
    expect(JSON.stringify(second.messages).startsWith(JSON.stringify(first.messages).slice(0, -1))).toBe(true);
    expect(JSON.stringify(second.messages.slice(first.messages.length))).not.toContain("Boats: 4 an hour");
  });

  it("a follow-up that still does not do ends the call after its two sends, refused, so the loop asks the next company", async () => {
    const glm = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": \"no\"}" }]);
    let error: unknown = null;
    const failing: ProviderGateway = { call: (request) => glm.routed().call(request).catch((thrown: unknown) => { error = thrown; throw thrown; }) };
    const { written } = await answerStep(failing);
    expect(glm.bodies()).toHaveLength(2);
    expect(error).toBeInstanceOf(ProviderContentUnacceptedError);
    expect((error as ProviderContentUnacceptedError).attempts).toBe(2);
    expect(storyCheckerBackupSignalOf(error)).toBe("UNUSABLE");
    expect(written.outcome.outcome).toBe("FAILED");
  });
});

describe("(a) a report check whose reply's form is broken", () => {
  it("code's salvage: a stray note the form never asked for is left out, and the reply is the AI's own, with no second send", async () => {
    const glm = glmHarness([{ content: "{\"satisfied\": true, \"problem\": null, \"part\": null, \"note\": \"Looks fine to me.\"}" }]);
    const { written } = await answerStep(glm.routed());
    expect(written.outcome.outcome).toBe("READY");
    expect(glm.bodies()).toHaveLength(1);
    expect(glm.repair.requests).toEqual([]);
    expect(glm.ledger.map((entry) => entry.outcome)).toEqual(["OK"]);
    expect(glm.artifacts[0]!.parseStatus).toBe("PARSED");
  });

  it("the same AI first: a reply no code can read gets the check's own full re-ask, its first request's bytes first, and no copy", async () => {
    const broken = "{\"satisfied\": false \"problem\": \"It calls the winter question settled; the dig left it open.\", \"part\": \"segments\"}";
    const repair = scriptedRepairGateway(OBJECTION);
    const glm = glmHarness([{ content: broken }, { content: OBJECTION }]);
    const { written } = await answerStep(glm.routed(repair));
    const [first, second] = glm.bodies() as [Body, Body];
    expect(glm.bodies()).toHaveLength(2);
    expect(second.messages.slice(0, first.messages.length)).toEqual(first.messages);
    expect(repair.requests).toEqual([]);
    expect(glm.artifacts.map((artifact) => [artifact.replyForm, artifact.replyFailureClass])).toEqual([["ORIGINAL", "STRUCTURE"], ["FULL", null]]);
    expect(written.outcome.outcome).toBe("READY_WITH_RESERVATION");
  });

  it("the cheap word-for-word copy: a reply still broken after the same AI was asked again goes to the repair model, which copies it", async () => {
    const broken = "{\"satisfied\": false \"problem\": \"It calls the winter question settled; the dig left it open.\", \"part\": \"segments\"}";
    const repair = scriptedRepairGateway(OBJECTION);
    const glm = glmHarness([{ content: broken }, { content: broken }]);
    const { written, logged } = await answerStep(glm.routed(repair));
    expect(glm.bodies()).toHaveLength(2);
    expect(repair.requests.map((request) => [request.callSiteKey, request.maxAttemptsThisCall, request.lane])).toEqual([
      ["REPAIR:STRUCTURE:INVESTIGATION_REPORT:ANSWER_CHECK:1", 1, "story"]]);
    expect(fieldsOfPacket(repair.requests[0]!).get("broken_reply")).toBe(broken);
    expect(glm.artifacts.map((artifact) => [artifact.replyForm, artifact.replyFailureClass])).toEqual([["ORIGINAL", "STRUCTURE"], ["FULL", "STRUCTURE"]]);
    // The parser's own message quotes the reply, so the record keeps the refusal's status alone.
    expect(glm.artifacts[0]!.refusalIssues).toEqual([{ code: "PARSE_FAILED", path: null }]);
    // The copy's verdict is the check's: it objects, and one round leaves the draft with a reservation.
    expect(written.outcome.outcome).toBe("READY_WITH_RESERVATION");
    expect(logged.map((entry) => entry.event)).not.toContain("INVESTIGATION_REPORT_ANSWER_FAILED");
  });
});
const fieldsOfPacket = (request: ProviderCallRequest) => new Map(readPromptFrame(request.packet).fields.map((field) => [field.name, field.content] as const));

describe("(c) a report call cut off at its limit: sent again", () => {
  it("a check cut off while thinking: the same packet again, at the gates' cap (it has no more room) and one level less thinking", async () => {
    const glm = glmHarness([{ content: "{\"satisfied\": tr", finishReason: "length", reasoningTokens: 32_000 }, { content: SATISFIED }]);
    const { written } = await answerStep(glm.routed());
    expect(written.outcome.outcome).toBe("READY");
    const [first, second] = glm.bodies() as [Body, Body];
    expect([maxTokensOf(first), maxTokensOf(second)]).toEqual([GATE_CAP, GATE_CAP]);
    expect([first.reasoning_effort, second.reasoning_effort]).toEqual(["high", "low"]);
    expect(second.messages).toEqual(first.messages);
    expect(glm.artifacts.map((artifact) => artifact.replyForm)).toEqual(["ORIGINAL", "LENGTH_RETRY"]);
  });

  it("a report's answer cut off at 16,384: sent again with twice the room, held to the gates' cap", async () => {
    const glm = glmHarness([{ content: "{\"segments\": [{\"text\": \"Build the", finishReason: "length", reasoningTokens: 1_000 }, { content: fittingAnswer() }]);
    const vendors = team();
    const { written } = await answerStep(vendors.glm.provider, glm.routed());
    expect(written.outcome.outcome).toBe("READY");
    const [first, second] = glm.bodies() as [Body, Body];
    expect([maxTokensOf(first), maxTokensOf(second)]).toEqual([INVESTIGATION_REPORT_POLICY.answerBound.tokenCeiling, GATE_CAP]);
    // The thinking left the answer its room, so the retry thinks as much as the first send.
    expect([first.reasoning_effort, second.reasoning_effort]).toEqual(["high", "high"]);
  });

  it("cut off twice: the call ends out of room, and the checker's rule asks another company", async () => {
    const glm = glmHarness([{ content: "{\"satisfied\": tr", finishReason: "length", reasoningTokens: 32_000 },
      { content: "{\"satisfied\": tr", finishReason: "length", reasoningTokens: 32_000 }]);
    let error: unknown = null;
    const failing: ProviderGateway = { call: (request) => glm.routed().call(request).catch((thrown: unknown) => { error = thrown; throw thrown; }) };
    await answerStep(failing);
    expect(glm.bodies()).toHaveLength(2);
    const refused = error as ProviderContentUnacceptedError;
    expect({ attempts: refused.attempts, status: refused.lastParseStatus, outOfRoom: refused.outOfRoom }).toEqual({
      attempts: 2, status: "LENGTH_EXCEEDED", outOfRoom: { cutOffs: 2, lastAtLowestLevel: true } });
    expect(storyCheckerBackupSignalOf(refused)).toBe("OUT_OF_ROOM");
    expect(storyBackupSignalOf(refused)).toBe("OUT_OF_ROOM");
  });
});

/**
 * A report's answer writer whose call ended cut off: the call is over (the gateway sent the cut-off again while it had a send left),
 * so the step hands the answer to a writer of another company. A cut-off the call itself got past asks nobody else.
 */
describe("a report's writer whose call ended cut off", () => {
  const CUT = { content: "{\"segments\": [{\"text\": \"Build the", finishReason: "length", reasoningTokens: 1_000 } as const;
  /** The answer step with GLM (the scripted gate) writing, Haiku checking, and DeepSeek, a third company, as the backup writer. */
  async function answerWithBackup(writer: ProviderGateway) {
    const dossier = buildInvestigationDossier(investigationInput());
    if (dossier.kind !== "BUILT") throw new Error("the dossier did not fit");
    const vendors = team({ haiku: satisfiedCheck, deepseek: () => fittingAnswer() });
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const maker = (provider: ProviderGateway, providerRef: string): StoryRoleMaker => ({ provider, providerRef });
    const written = await writeOverallAnswer({ runId: ROOT, subjectItemId: "investigation-report:fixture", contractHash: engineContractHash(),
      maxRounds: 1, later: false, writer: maker(writer, "ref-glm"), checker: maker(vendors.haiku.provider, "ref-haiku"),
      backupCandidates: [{ provider: writer, providerRef: "ref-glm", maker: "Z.AI" }, { provider: vendors.haiku.provider, providerRef: "ref-haiku", maker: "Anthropic" },
        { provider: vendors.deepseek!.provider, providerRef: "ref-deepseek", maker: "DeepSeek" }],
      material: dossier.material, send: (chosen, request) => chosen.provider.call(request), guard: investigationReportGuard,
      randomBytes: closingRandomBytes(Buffer.alloc(32, 7)), log: (event, detail) => { logged.push({ event, detail }); } });
    return { written, logged, deepseek: vendors.deepseek! };
  }

  it("cut off on both sends, the thinking leaving the answer its room (so not lowered): a writer of another company writes the answer", async () => {
    const glm = glmHarness([CUT, CUT]);
    const { written, logged, deepseek } = await answerWithBackup(glm.routed());
    expect(glm.bodies()).toHaveLength(2);
    expect(glm.bodies().map((body) => body.reasoning_effort)).toEqual(["high", "high"]);
    expect(written.outcome.outcome).toBe("READY");
    expect(deepseek.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER:2"]);
    expect(written.backup).toEqual({ code: "STORY_BACKUP_USED", signal: "OUT_OF_ROOM", firstModel: "ref-glm" });
    expect(logged.find((entry) => entry.event === "STORY_BACKUP_USED")?.detail).toMatchObject({ signal: "OUT_OF_ROOM", backupModel: "ref-deepseek" });
  });

  it("cut off once, then answered on the call's second send: nobody else is asked", async () => {
    const glm = glmHarness([CUT, { content: fittingAnswer() }]);
    const { written, logged, deepseek } = await answerWithBackup(glm.routed());
    expect(glm.bodies()).toHaveLength(2);
    expect(written.outcome.outcome).toBe("READY");
    expect(written.backup).toBeNull();
    expect(deepseek.requests).toEqual([]);
    expect(logged.map((entry) => entry.event).filter((event) => event.startsWith("STORY_BACKUP"))).toEqual([]);
  });
});

describe("a transport failure is not a reason to send again", () => {
  it("a vendor error ends the call after its one send", async () => {
    const glm = glmHarness([{ status: 500 }, { content: SATISFIED }]);
    let error: unknown = null;
    const failing: ProviderGateway = { call: (request) => glm.routed().call(request).catch((thrown: unknown) => { error = thrown; throw thrown; }) };
    await answerStep(failing);
    expect(glm.bodies()).toHaveLength(1);
    expect(error).toBeInstanceOf(ProviderCallFailedError);
  });
});

describe("the vendor's cache on the second send", () => {
  /** Haiku on the Anthropic wire, as the preview builds it (`previewTargetGatewayControls`: the material's cache mark). */
  function haikuHarness(replies: string[]) {
    const sent: Array<{ system: unknown; messages: Array<{ role: string; content: unknown }>; output_config?: { effort: string } }> = [];
    const fetchImplementation = (async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as (typeof sent)[number]);
      return new Response(JSON.stringify({ id: "msg", type: "message", role: "assistant", model: HAIKU,
        content: [{ type: "text", text: replies.shift() ?? SATISFIED }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }),
        { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const native = new AnthropicMessagesProviderGateway({ endpoint: "https://api.anthropic.com/v1", model: HAIKU, maker: "Anthropic",
      fetchImplementation, persistRawArtifact: async (artifact) => artifact.artifactId, appendLedgerEntry: async (entry) => entry.attemptId,
      assertNoOpenWriteTransaction: () => undefined, sleepImplementation: async () => undefined,
      thinking: { parameter: "reasoning_effort", levels: ["high", "medium", "low"] }, ...previewTargetGatewayControls(CONFIG, { model: HAIKU }) });
    return { sent, gateway: withPreviewProviderCallPolicy(native, CONFIG, { model: HAIKU }, { sleep: async () => undefined }) };
  }

  it("a report check on Haiku: both sends open with the same system text and the same marked dossier block", async () => {
    const haiku = haikuHarness([VERDICT_REFUSED, "{\"satisfied\": true}"]);
    const { written } = await answerStep(haiku.gateway);
    expect(written.outcome.outcome).toBe("READY");
    const [first, second] = haiku.sent;
    expect(haiku.sent).toHaveLength(2);
    expect(second!.system).toEqual(first!.system);
    expect(JSON.stringify(second!.messages[0])).toBe(JSON.stringify(first!.messages[0]));
    const blocks = first!.messages[0]!.content as Array<{ text: string; cache_control?: unknown }>;
    expect(blocks[0]!.cache_control).toEqual({ type: "ephemeral" });
    expect(blocks.slice(1).every((block) => block.cache_control === undefined)).toBe(true);
    expect(second!.messages.map((turn) => turn.role)).toEqual(["user", "assistant", "user"]);
  });

  it("a rewrite's writer on Haiku, which shares no dossier: its first send now marks its material, so a second send can read it", async () => {
    const haiku = haikuHarness(["{}"]);
    const framed = buildFramedPrompt({ contract: { contractId: "path-rewrite.writer.v4", instruction: "Rewrite the synthetic path.",
      answerForm: "Return {\"line\": string}." }, material: [{ name: "path", content: "A synthetic path." }] });
    const request = (callSiteKey: string): ProviderCallRequest => ({ runId: "run:synthetic", subjectItemId: "rewrite:synthetic", callSiteKey,
      role: "SYNTHESIZER", lane: "story", bound: PATH_REWRITE_POLICY.writerBound, contractHash: "contract:synthetic", providerRef: HAIKU_REF,
      packet: framed.packet, classifyContent: () => ({ parseStatus: "PARSED", parseError: null }),
      buildRepairPacket: (rejected) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)) });
    await haiku.gateway.call(request("PATH_REWRITE:WRITER:1"));
    // The cost of it: one cache write on the first send of every such call (the mark), read back only when a second send happens.
    expect(Array.isArray(haiku.sent[0]!.messages[0]!.content)).toBe(true);
    expect((haiku.sent[0]!.messages[0]!.content as Array<{ cache_control?: unknown }>)[0]!.cache_control).toEqual({ type: "ephemeral" });
    // A key outside the family keeps one send and today's unmarked body.
    await haiku.gateway.call(request("PATH_REWRITE:SUGGEST:1"));
    expect(typeof haiku.sent[1]!.messages[0]!.content).toBe("string");
  });
});

/* ----------------------------------------------------------------- money and the allowance */

describe("each send is paid and admitted", () => {
  it("the money seam is asked before, and charged for, each of the call's two sends", async () => {
    const asked: number[] = [];
    const charged: string[] = [];
    const seam: ProviderCostEnvelopeSeam = {
      assertCallAllowed: (projection) => { asked.push(projection.completionTokenCeiling); },
      recordCall: (observed) => { charged.push(observed.attemptId!); },
      assertUsageReported: () => undefined
    };
    const glm = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }], CONFIG, seam);
    await answerStep(glm.routed());
    expect(asked).toEqual([GATE_CAP, GATE_CAP]);
    expect(charged).toEqual(glm.ledger.map((entry) => entry.attemptId));
    expect(new Set(charged).size).toBe(2);
  });

  /** The closing with GLM's real gateway as its checker, the test world's writer, and the production per-send admission. */
  function closingWith(glm: ReturnType<typeof glmHarness>, options: Readonly<{ reserve?: number; store?: ReturnType<typeof memoryReports> }> = {}) {
    const store = options.store ?? memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team();
    const base = settingsOver({ store, vendors, logged,
      ...(options.reserve === undefined ? {} : { reserveMicros: { paid: options.reserve, free: options.reserve } }) });
    const sends: number[] = [];
    // Each send the gateway makes is charged at its projection, as the seam's fallback charges it.
    const charging: ProviderCostEnvelopeSeam = {
      assertCallAllowed: () => undefined, assertUsageReported: () => undefined,
      recordCall: (observed) => {
        const micros = investigationReportAttemptMicros(observed.projection, PRICES["ref-glm"]!);
        store.charged += micros;
        sends.push(micros);
      }
    };
    const checker: ProviderGateway = { call: (request) => glm.routed().call({ ...request, costEnvelope: charging }) };
    const settings: InvestigationCloseSettings = { ...base,
      roles: { ...base.roles, resolveProvider: (roleRef: string) => roleRef === "ref-glm" ? { provider: checker, providerRef: "ref-glm" } : base.roles.resolveProvider!(roleRef) },
      admission: { ...base.admission, attemptMicros: (attempt: AttemptProjection) => investigationReportAttemptMicros(attempt, PRICES[attempt.providerRef] ?? null) } };
    return { settings, store, logged, sends, vendors };
  }

  it("the closing admits the second send against its reserve like a call: by the real-spend rule, refused before it is sent once the reserve is spent", async () => {
    // A closing that fits, to read what the writer's first call and the check's two sends cost.
    const measured = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }, { content: SATISFIED_STORY }]);
    const fits = closingWith(measured);
    expect(await closeInvestigation(fits.settings, closingOf())).toBe("RECORDED");
    expect(measured.bodies()).toHaveLength(3);
    expect(fits.store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY" });
    const writer = projectedMicrosOf(fits.vendors.haiku.requests[0]!);
    const [firstSend, secondSend] = fits.sends as [number, number];
    // Real spend still below the reserve when the second send is asked: it is admitted, though its worst case passes the reserve.
    const roomy = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }, { content: SATISFIED_STORY }]);
    const roomyClosing = closingWith(roomy, { reserve: writer + firstSend + Math.floor(secondSend / 2) });
    await closeInvestigation(roomyClosing.settings, closingOf());
    // Exactly the check's two sends; the answer is served; the story's writer comes next, once the reserve is really spent.
    expect(roomy.bodies()).toHaveLength(2);
    expect(roomyClosing.store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "FAILED" });
    expect(roomyClosing.logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_CEILING").map((entry) => entry.detail))
      .toEqual([expect.objectContaining({ callSiteKey: "INVESTIGATION_REPORT:STORY:1", spentMicros: writer + firstSend + secondSend,
        reason: "REAL_SPEND_REACHED" }),
      // The PDF's graphics, asked last, find the reserve spent too: none is drawn.
      expect.objectContaining({ callSiteKey: "INVESTIGATION_REPORT:GRAPHIC:1", reason: "REAL_SPEND_REACHED" })]);
    // The writer's answer and the check's first send spend the whole reserve: the second send is refused.
    const reserve = writer + firstSend;
    const tight = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }]);
    const closing = closingWith(tight, { reserve });
    await closeInvestigation(closing.settings, closingOf());
    expect(tight.bodies()).toHaveLength(1);
    expect(closing.logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_CEILING").map((entry) => entry.detail))
      .toEqual([expect.objectContaining({ callSiteKey: "INVESTIGATION_REPORT:ANSWER_CHECK:1", spentMicros: writer + firstSend, reserve,
        reason: "REAL_SPEND_REACHED" })]);
    expect(closing.store.charged).toBe(writer + firstSend);
  });

  it("a later version of the report asks under a subject of its own, so an earlier version's second sends never spend its allowance", async () => {
    const glm = glmHarness([{ content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }, { content: SATISFIED_STORY },
      { content: VERDICT_REFUSED }, { content: "{\"satisfied\": true}" }, { content: SATISFIED_STORY }]);
    const store = memoryReports();
    expect(await closeInvestigation(closingWith(glm, { store }).settings, closingOf(1))).toBe("RECORDED");
    expect(await closeInvestigation(closingWith(glm, { store }).settings, closingOf(2, "2026-10-31T15:00:00.000Z"))).toBe("RECORDED");
    expect(store.records.map((record) => [record.reportVersion, record.outcome])).toEqual([[1, "READY"], [2, "READY"]]);
    const subjects = glm.ledger.map((entry) => [entry.subjectItemId, entry.callSiteKey]);
    expect(new Set(subjects.slice(0, 3).map(([subject]) => subject)).size).toBe(1);
    expect(new Set(subjects.slice(3).map(([subject]) => subject)).size).toBe(1);
    expect(subjects[0]![0]).not.toBe(subjects[3]![0]);
    // Each version's check used its two sends at the same key, under its own subject: the counting gateway counts per subject.
    expect(subjects.map(([, key]) => key)).toEqual(["INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:ANSWER_CHECK:1",
      "INVESTIGATION_REPORT:STORY_CHECK:1", "INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:STORY_CHECK:1"]);
  });
});

/* ----------------------------------------------------------------- the refusal record on every lane */

describe("the refusal record, made by the gateway", () => {
  it("a debate step's refusal on the served lane gets it too; a reply no JSON reads gets its status alone", async () => {
    const glm = glmHarness([{ content: "not json at all, just prose about the pier" }, { content: "still prose" }]);
    const framed = buildFramedPrompt({ contract: { contractId: "test.refusal.v1", instruction: "Answer.", answerForm: "Return {\"answer\": string}." },
      material: [{ name: "question", content: "Is it so?" }] });
    await glm.preview.call({ runId: "run:synthetic", subjectItemId: "node", callSiteKey: "JUDGE:critic:n", role: "JUDGE", lane: "served",
      bound: { maxAttempts: 3, tokenCeiling: 8192, deadlineMs: 5000 }, contractHash: "c", providerRef: "preview:fixture-a", packet: framed.packet,
      classifyContent: (content) => { try { JSON.parse(content); return { parseStatus: "PARSED", parseError: null }; }
        catch (error) { return { parseStatus: "PARSE_FAILED", parseError: (error as Error).message }; } },
      buildRepairPacket: (rejected) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)) }).catch(() => undefined);
    const records = glm.artifacts.map((artifact) => artifact.refusalIssues);
    expect(records).toEqual([[{ code: "PARSE_FAILED", path: null }], [{ code: "PARSE_FAILED", path: null }]]);
    // The parser's own message quotes the reply: it never reaches the record.
    expect(JSON.stringify(records)).not.toMatch(/prose|pier/u);
  });

  it("a wrong type under the check's own field is recorded at that field; the reply's words are not", async () => {
    const glm = glmHarness([{ content: "{\"satisfied\": \"the pier is late\", \"problem\": null, \"part\": null}" }, { content: "{\"satisfied\": true}" }]);
    await answerStep(glm.routed());
    const record = glm.artifacts[0]!.refusalIssues as readonly RefusalIssue[];
    expect(record).toEqual([{ code: "invalid_type", path: "satisfied" }]);
    expect(JSON.stringify(record)).not.toMatch(/pier|late/u);
  });
});

describe("a backup checker's key", () => {
  it("gets exactly its first checker's terms", async () => {
    for (const key of ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "PATH_REWRITE:CHECKER:2", "ANSWER_UPDATE:ANSWER_CHECK:1"]) {
      const request = familyRequest(key, "EVALUATOR");
      const { callSiteKey: _first, ...first } = await forwarded(request);
      const { callSiteKey: _backup, ...backup } = await forwarded({ ...request, callSiteKey: backupCheckerCallSiteKey(key) });
      expect(backup).toEqual(first);
    }
  });
});
