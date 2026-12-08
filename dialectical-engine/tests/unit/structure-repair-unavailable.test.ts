// tests/unit/structure-repair-unavailable.test.ts
import { describe, expect, it } from "vitest";
import { RUN_LEVEL_SPEND_STOP_CODES, TypedDomainError } from "@debateai/kernel";
import { classifyStructuredArtifact } from "@debateai/judgement";
import {
  CONTENT_FOLLOW_UP_SENTENCES, PROVIDER_COST_ENVELOPE_REFUSAL_CODES, PreviewChargeBookedMax, PreviewGateUnavailable, PreviewGateUnsent,
  ProviderCallFailedError, ProviderContentUnacceptedError, STRUCTURE_REPAIR_PASSED_STOPS, readPromptFrame,
  salvageStructureReply, structureFollowUpFor, withStructureRepair, type ContentClassification, type ModelReplyFacts, type ProviderCallRequest,
  type ProviderGateway
} from "@debateai/providers";
import { storyBackupSignalOf } from "@debateai/story";
import { seatFailureCause } from "../../apps/runner/src/run-seats.js";
import { createRunSitOutBook } from "../../apps/runner/src/run-sit-out.js";
import { GLM, HAIKU_REF, previewGlmHarness, scriptedRepairGateway } from "../support/lg-a-harness.js";
import {
  BASE, PATCH_REPLY, SCORE_COPY, SCORE_FORM, SCORE_SCHEMA, WRAPPED, WRAPPED_QUALITY, classifyPanel, panelRequest, pretty, scoreRequest
} from "../support/structure-salvage-shapes.js";

/**
 * The order of repairs for a reply whose form is broken: code mends it for free; the SAME AI is asked again (in the same call,
 * the first send's bytes first, so the vendor's cache is read); only a reply still broken in form goes to the cheap copy (Haiku).
 * These are the ways each of those can fail, and what the call then ends as.
 */
const ROUTE_BOUND = { tokenCeiling: 32768, deadlineMs: 1_260_000 };
const panel = (): ProviderCallRequest => panelRequest(scoreRequest());
/** Haiku's call failing as the preview's own classes reach the wrapper (pre-flight PF-S22: the gate's real refusals as causes). */
const haikuFails = (cause: unknown) => scriptedRepairGateway(new ProviderCallFailedError(cause, 1, "FAILED", "ledger:haiku"));
const haikuDown = () => haikuFails(new PreviewGateUnavailable());
/** A reply the gateway refused as unreadable (class STRUCTURE), as the gateway hands it to `structureFollowUpFor`. */
const unreadable = (rawText: string) => ({ rawText, parseStatus: "PARSE_FAILED" as const, parseError: "PARSE_FAILED", failureClass: "STRUCTURE" as const });
const call = (glm: Readonly<{ gateway: ProviderGateway }>, haiku: ReturnType<typeof scriptedRepairGateway>, request: ProviderCallRequest = panel()) =>
  withStructureRepair(glm.gateway, { providerRef: HAIKU_REF, gateway: haiku.gateway, bound: ROUTE_BOUND }).call(request);
/**
 * The panel (a judge call: code's salvage, the short follow-up, then its one full re-ask as a third send) with every reply
 * broken in form: the follow-up's answer merges into an object still wrapped where a number is asked, and the full re-ask's
 * reply is the first one again. So the call ends for the copy, which copies the third reply.
 */
const STILL_WRAPPED = "{\"evidence.quality\": {\"value\": 0.5}}";
const allBroken = () => previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: STILL_WRAPPED }, { content: WRAPPED_QUALITY }]);

describe("the same AI first: the copy is never asked while the same AI can still answer", () => {
  it("the short follow-up answers: Haiku is not asked (it would have failed), the seat is not switched, the sit-out book is unchanged", async () => {
    const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: PATCH_REPLY }]);
    const book = createRunSitOutBook({ gateOf: () => "deepinfra", modelOf: () => GLM });
    const haiku = haikuFails(new Error("socket hang up"));
    const member = book.gateway("preview:fixture-a", withStructureRepair(glm.gateway, { providerRef: HAIKU_REF,
      gateway: haiku.gateway, bound: ROUTE_BOUND }));
    const result = await member.call(panel());
    expect(JSON.parse(result.content).evidence).toEqual({ quality: 0.5, relevance: 0.7 });
    expect(result).toMatchObject({ repairForm: "PATCH", model: GLM, ledgerEntryRef: glm.ledger[1]!.attemptId });
    expect(haiku.requests).toEqual([]);
    expect(book.reasonOf("preview:fixture-a")).toBeNull();
  });

  it("the copy is asked only after the same AI's last reply: a reply the follow-up answers never reaches it", async () => {
    const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: PATCH_REPLY }]);
    const haiku = scriptedRepairGateway(pretty({ ...BASE, evidence: { quality: 0.9, relevance: 0.7 } }));
    const result = await call(glm, haiku);
    expect(result).toMatchObject({ repairForm: "PATCH" });
    expect(haiku.requests).toEqual([]);
  });
});

describe("the copy that does not do: the call ends as the original AI's refused reply", () => {
  it("Haiku's gate unavailable, halted, a 5xx with no bill, a billed 5xx: the original AI's refusal; Haiku's own row is never cited", async () => {
    for (const cause of [new Error("socket hang up"), new PreviewGateUnavailable(), new PreviewGateUnsent(), new PreviewChargeBookedMax()]) {
      const glm = allBroken();
      const book = createRunSitOutBook({ gateOf: () => "deepinfra", modelOf: () => GLM });
      const member = book.gateway("preview:fixture-a", withStructureRepair(glm.gateway, { providerRef: HAIKU_REF,
        gateway: haikuFails(cause).gateway, bound: ROUTE_BOUND }));
      const error = await member.call(panel()).catch((caught: unknown) => caught);
      expect(glm.executions).toHaveLength(3);
      expect(error).toBeInstanceOf(ProviderContentUnacceptedError);
      expect(error).toMatchObject({ attempts: 3, lastRawArtifactRef: glm.artifacts[2]!.artifactId, lastLedgerEntryRef: glm.ledger[2]!.attemptId });
      expect(JSON.stringify(error)).not.toContain("ledger:haiku");
      // A reply that stayed unusable is no transport failure: the seat is not switched, the AI not benched.
      expect(seatFailureCause(error)).toBeNull();
      expect(book.reasonOf("preview:fixture-a")).toBeNull();
      expect(storyBackupSignalOf(error)).toBe("UNUSABLE");
    }
  });

  it("a refused copy: the same end, with the last reply's facts", async () => {
    const glm = allBroken();
    const haiku = scriptedRepairGateway(pretty({ ...BASE, evidence: { quality: 0.9, relevance: 0.7 } }));
    const error = await call(glm, haiku).catch((caught: unknown) => caught);
    expect(haiku.requests).toHaveLength(1);
    expect(readPromptFrame(haiku.requests[0]!.packet).fields.find((field) => field.name === "broken_reply")!.content).toBe(WRAPPED_QUALITY);
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 3, lastLedgerEntryRef: glm.ledger[2]!.attemptId });
  });

  it("a money stop, CALL_LANE_STOPPED and RUN_COST_ENVELOPE_ROOM_KEPT on the Haiku call keep their names; nothing more is sent", async () => {
    for (const code of [RUN_LEVEL_SPEND_STOP_CODES[0]!, ...STRUCTURE_REPAIR_PASSED_STOPS]) {
      const glm = allBroken();
      await expect(call(glm, scriptedRepairGateway(new TypedDomainError(code, code)))).rejects.toMatchObject({ code });
      expect(glm.executions).toHaveLength(3);
    }
  });

  // Task 5 review: a code ONLY the cost-envelope list names (not a run-level spend stop, not a passed stop) keeps its name too.
  it("a cost-envelope refusal on the Haiku call keeps its name", async () => {
    const code = "INTERNAL_PROVIDER_SETTLEMENT_UNCERTAIN";
    expect(PROVIDER_COST_ENVELOPE_REFUSAL_CODES).toContain(code);
    expect([...RUN_LEVEL_SPEND_STOP_CODES, ...STRUCTURE_REPAIR_PASSED_STOPS]).not.toContain(code);
    const glm = allBroken();
    await expect(call(glm, scriptedRepairGateway(new TypedDomainError(code, code)))).rejects.toMatchObject({ code });
    expect(glm.executions).toHaveLength(3);
  });
});

describe("the same AI's follow-up that does not do", () => {
  it("refused for what it says: the call ends refused, the copy is not asked, and seatFailureCause reads no switch", async () => {
    // The follow-up's answer is no object (refused as a follow-up), and the judge's full re-ask leaves out a number it must give.
    const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: "not json" }, { content: pretty({ ...BASE, evidence: { quality: 0.5 } }) }]);
    const haiku = haikuDown();
    const error = await call(glm, haiku).catch((caught: unknown) => caught);
    expect(glm.executions).toHaveLength(3);
    expect(glm.artifacts.map((artifact) => [artifact.replyForm, artifact.replyFailureClass])).toEqual([
      ["ORIGINAL", "STRUCTURE"], ["PATCH", "CONTENT"], ["FULL", "CONTENT"]]);
    expect(haiku.requests).toEqual([]);
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 3, lastLedgerEntryRef: glm.ledger[2]!.attemptId });
    expect(seatFailureCause(error)).toBeNull();
  });

  it("the original model's own transport death during its follow-up: the copy gets the first reply; Haiku down too, an unusable reply", async () => {
    const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }]); // the script runs out: 599 on the follow-up
    const haiku = haikuDown();
    const error = await call(glm, haiku).catch((caught: unknown) => caught);
    expect(haiku.requests).toHaveLength(1);
    expect(readPromptFrame(haiku.requests[0]!.packet).fields.find((field) => field.name === "broken_reply")!.content).toBe(WRAPPED_QUALITY);
    // The truth on both counts: the reply stayed unusable, and the vendor also failed the follow-up. The vendor's failure moves
    // the seat to its backup AI, as a transport failure always has; the story's backup reads the unusable reply.
    expect(error).toBeInstanceOf(ProviderContentUnacceptedError);
    expect(error).toMatchObject({ attempts: 2, lastLedgerEntryRef: glm.ledger[0]!.attemptId,
      followUpFailure: { outcome: "FAILED", ledgerEntryRef: glm.ledger.at(-1)!.attemptId } });
    expect(seatFailureCause(error)).toBe("TRANSPORT_FAILURE");
    expect(storyBackupSignalOf(error)).toBe("UNUSABLE");
  });

  // The follow-up is a send inside the call: its one resend after an unbilled refusal is made inside the call too, so the
  // call's first send is never sent, nor paid, again.
  it("an unbilled refusal of the follow-up: the follow-up alone is resent once; refused again, the copy gets the first reply", async () => {
    const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { refuse: true }, { refuse: true }]);
    const haiku = haikuDown();
    const error = await call(glm, haiku).catch((caught: unknown) => caught);
    expect(glm.executions).toHaveLength(3);
    expect(glm.executions[2]!.requestBody).toBe(glm.executions[1]!.requestBody);
    expect(glm.ledger.filter((row) => row.outcome !== "REFUSED")).toHaveLength(1);
    expect(haiku.requests).toHaveLength(1);
    expect(error).toBeInstanceOf(ProviderContentUnacceptedError);
    expect(error).toMatchObject({ lastLedgerEntryRef: glm.ledger[0]!.attemptId,
      followUpFailure: { outcome: "REFUSED", ledgerEntryRef: glm.ledger.at(-1)!.attemptId } });
    // An unbilled refusal that ended a call moved the seat on before this order existed: it still does.
    expect(seatFailureCause(error)).toBe("TRANSPORT_FAILURE");
  });

  it("a money stop or the attempt allowance before the follow-up's send keeps its name; nothing is sent, the copy is not asked", async () => {
    for (const code of [RUN_LEVEL_SPEND_STOP_CODES[0]!, "CALL_BUDGET_EXHAUSTED"]) {
      const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: PATCH_REPLY }]);
      const haiku = haikuDown();
      let asked = 0;
      const assertAttemptAllowed = () => { asked += 1; if (asked === 2) throw new TypedDomainError(code, code); };
      await expect(call(glm, haiku, { ...panel(), assertAttemptAllowed })).rejects.toMatchObject({ code });
      expect(glm.executions).toHaveLength(1);
      expect(haiku.requests).toEqual([]);
    }
  });
});

describe("a reply with nothing to patch: the step's own full re-ask", () => {
  it("a judge step whose reply could not be read: its own full re-ask, then the copy of the re-ask's reply", async () => {
    // The plan itself names no short follow-up and no re-ask of its own: the step's own asks.
    expect(structureFollowUpFor(panel(), unreadable("I rate it fair."))).toBeNull();
    const glm = previewGlmHarness([{ content: "I rate it fair." }, { content: "I rate it fair, again." }]);
    const haiku = haikuDown();
    await expect(call(glm, haiku)).rejects.toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 2 });
    expect(glm.executions).toHaveLength(2);
    expect(glm.artifacts[1]).toMatchObject({ replyForm: "FULL", replyFailureClass: "STRUCTURE" });
    const sent = (JSON.parse(glm.executions[1]!.requestBody) as { messages: { content: string }[] }).messages.at(-1)!.content;
    expect(sent).toContain(CONTENT_FOLLOW_UP_SENTENCES.DEFAULT);
    expect(readPromptFrame(haiku.requests[0]!.packet).fields.find((field) => field.name === "broken_reply")!.content).toBe("I rate it fair, again.");
  });

  // The story and the map have no re-ask with the could-not-be-read sentence for an unreadable reply.
  it("the map asks its own full re-ask; a story call with one send has none to give and keeps its old ending, with no copy", async () => {
    const map = scoreRequest({ callSiteKey: "MAP:angles" });
    expect(structureFollowUpFor(map, unreadable("I rate it fair."))).toBeNull();
    const mapGlm = previewGlmHarness([{ content: "I rate it fair." }, { content: SCORE_COPY }]);
    await expect(call(mapGlm, haikuDown(), map)).resolves.toMatchObject({ content: SCORE_COPY, repairForm: "FULL" });
    expect(mapGlm.executions).toHaveLength(2);
    const story = scoreRequest({ callSiteKey: "STORY:STORYTELLER:1", lane: "story" });
    expect(structureFollowUpFor(story, unreadable("I rate it fair."))).toBeNull();
    const storyGlm = previewGlmHarness([{ content: "I rate it fair." }, { content: SCORE_COPY }]);
    const haiku = haikuDown();
    const error = await call(storyGlm, haiku, story).catch((caught: unknown) => caught);
    expect(storyGlm.executions).toHaveLength(1);
    // The start estimate counts no copy for a call that may send once, so it gets none.
    expect(haiku.requests).toEqual([]);
    expect(error).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 1, lastLedgerEntryRef: storyGlm.ledger[0]!.attemptId });
  });

  // The re-ask with the could-not-be-read sentence goes only where code found NO object. A writer reply code refuses, or one code shapes but whose refusal names no member to ask for, is readable,
  // so the writer's own full re-ask asks instead.
  it("the answer writer: a reply code refuses, and one code shapes with no member to ask for, get the writer's own full re-ask", async () => {
    const writer = "COMPOSER:SYNTHESIZER:INITIAL:1";
    const keyless = "{\"answer\": \"It is so, by the city's own figures\", \"a sentence with no key\", \"score\": 0.5}";
    const refusedByA = scoreRequest({ callSiteKey: writer });
    // The step refuses the whole answer at its root: no member a patch could set.
    const rootRefusal = (content: string, reply?: ModelReplyFacts): ContentClassification => {
      const scored = classifyStructuredArtifact(content, SCORE_SCHEMA, reply, { fixer: {} });
      return scored.parseStatus !== "PARSED" ? scored : { parseStatus: "SCHEMA_FAILED", failureClass: "STRUCTURE",
        parseError: JSON.stringify([{ code: "custom", path: [], message: "ANSWER_NOT_USABLE" }]) };
    };
    const repeated = "{\"answer\": \"It is so\", \"answer\": \"It is so\", \"score\": 0.5}";
    const noPlan = scoreRequest({ callSiteKey: writer, classifyContent: rootRefusal });
    expect(salvageStructureReply({ content: keyless, reply: { finishReason: "stop" }, answerForm: SCORE_FORM, textsKept: "anywhere",
      classify: refusedByA.classifyContent! })).toEqual({ kind: "REFUSED", reason: "KEYLESS_KEPT" });
    expect(salvageStructureReply({ content: repeated, reply: { finishReason: "stop" }, answerForm: SCORE_FORM, textsKept: "anywhere",
      classify: rootRefusal })).toMatchObject({ kind: "PARTIAL" });
    for (const [content, request, answer] of [[keyless, refusedByA, SCORE_COPY], [repeated, noPlan, keyless]] as const) {
      expect(structureFollowUpFor(request, unreadable(content))).toBeNull();
      const glm = previewGlmHarness([{ content }, { content: answer }]);
      const haiku = haikuDown();
      const settled = await call(glm, haiku, request).then((result) => result, (caught: unknown) => caught);
      expect(glm.executions).toHaveLength(2);
      expect(glm.artifacts[1]).toMatchObject({ replyForm: "FULL" });
      const sent = (JSON.parse(glm.executions[1]!.requestBody) as { messages: { content: string }[] }).messages.at(-1)!.content;
      expect(sent).not.toContain(CONTENT_FOLLOW_UP_SENTENCES.STRUCTURE_UNREAD);
      if (request === refusedByA) expect(settled).toMatchObject({ content: SCORE_COPY, repairForm: "FULL" });
      else expect(settled).toMatchObject({ code: "PROVIDER_CONTENT_UNACCEPTED", attempts: 2 });
    }
  });

  // A step classifier that throws while the short follow-up is planned (on code's object) is no plan,
  // never a lost refusal: the step's own full re-ask asks instead.
  it("a step classifier that throws while the short follow-up is planned: the step's own full re-ask", async () => {
    const throwing = (content: string, reply?: ModelReplyFacts): ContentClassification => {
      if (content === JSON.stringify(WRAPPED)) throw new Error("the step's check broke");
      return classifyPanel(content, reply);
    };
    const glm = previewGlmHarness([{ content: WRAPPED_QUALITY }, { content: JSON.stringify(BASE) }]);
    const result = await call(glm, haikuDown(), { ...panel(), classifyContent: throwing });
    expect(result).toMatchObject({ repairForm: "FULL", content: JSON.stringify(BASE) });
    expect(glm.executions).toHaveLength(2);
  });

  it("the answer writer and checker, nothing readable: one full re-ask carrying the owner's sentence", async () => {
    for (const callSiteKey of ["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]) {
      const glm = previewGlmHarness([{ content: "Here is my answer, in prose." }, { content: SCORE_COPY }]);
      const result = await call(glm, haikuDown(), scoreRequest({ callSiteKey }));
      expect(result).toMatchObject({ content: SCORE_COPY, repairForm: "FULL" });
      const sent = (JSON.parse(glm.executions[1]!.requestBody) as { messages: { content: string }[] }).messages.at(-1)!.content;
      expect(sent).toContain(CONTENT_FOLLOW_UP_SENTENCES.STRUCTURE_UNREAD);
      // The re-ask is the same call's second POST, at the original key, recorded as a FULL re-ask, attempt 2.
      expect(glm.artifacts[1]).toMatchObject({ replyForm: "FULL", metadata: { attempt: 2 } });
      expect(glm.ledger.map((row) => [row.callSiteKey, row.outcome])).toEqual([[callSiteKey, "FAILED"], [callSiteKey, "OK"]]);
    }
  });
});
