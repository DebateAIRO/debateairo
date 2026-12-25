import { describe, expect, it } from "vitest";
import { PathOutcomeSchema, type PathOutcome } from "@debateai/contract";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { webReplyTextRef } from "@debateai/db";
import {
  ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND,
  STRUCTURE_REPAIR_PROMPT_CONTRACT,
  buildFramedPrompt,
  mergePatchReply,
  planPatchFollowUp,
  readRecordedProviderReply,
  rebuildRecordedCallContent,
  structureReplayReaders,
  type ContentClassification,
  type PromptContract,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import { backupCheckerCallSiteKey } from "@debateai/kernel";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  copiedReplyOf,
  createReplayBook,
  notebookHashOf,
  callCreditsOf,
  panelPathCallSiteKey,
  recordedCallWordsOf,
  recordedWordsOf,
  recordedCalls,
  replayOf,
  replayHolds, replayingGateway,
  type RecordedAttempt
} from "../../apps/runner/src/run-replay.js";
import { outcomeWithIdsHere } from "../../apps/runner/src/path-outcomes.js";
import {
  BASE, KEYLESS, PANEL_KEY, PATCH_REPLY, WRAPPED_ECHO, WRAPPED_QUALITY, classifyPanel, panelFramed, panelRequest
} from "../support/structure-salvage-shapes.js";

/**
 * RECLAIM RESUME (docs/superpowers/specs/2026-10-14-reclaim-resume-design.md): a copy that claims a run an earlier
 * copy argued part of replays every call that copy got answered — the same artifact and ledger entry, no vendor
 * contact — instead of buying it again. These are the pure parts: reading a recorded reply as the gateway read it,
 * rebuilding the content the call handed back (a patch merged again), grouping recorded attempts into calls, and the
 * book's match (member, call site with node ids translated, and the prompt's fingerprint).
 */
const STOP = Object.freeze({ finishReason: "stop" });
const openAiReply = (content: string, finishReason = "stop"): string => JSON.stringify({
  id: "chatcmpl-1", model: "vendor/model-1",
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  choices: [{ message: { role: "assistant", content }, finish_reason: finishReason }]
});
/** Verdict yes/no and value_laden boolean, with zod-shaped issues naming the failing members. */
const classify = (content: string): ContentClassification => {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return { parseStatus: "PARSE_FAILED", parseError: "not JSON" };
  }
  const issues: { path: string[]; message: string }[] = [];
  if (value.verdict !== "yes" && value.verdict !== "no") issues.push({ path: ["verdict"], message: "Invalid enum value" });
  if (typeof value.value_laden !== "boolean") issues.push({ path: ["value_laden"], message: "Expected boolean" });
  return issues.length === 0 ? { parseStatus: "PARSED", parseError: null } : { parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) };
};

describe("a recorded reply is read back as the gateway read it", () => {
  it("an OpenAI-shaped body gives its message content and finish reason", () => {
    expect(readRecordedProviderReply(openAiReply('{"verdict":"yes"}'), "openai-compatible-http"))
      .toEqual({ content: '{"verdict":"yes"}', reply: { finishReason: "stop" } });
  });

  it("an Anthropic body is normalised first", () => {
    const raw = JSON.stringify({
      id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5",
      content: [{ type: "text", text: '{"verdict":' }, { type: "text", text: '"no"}' }],
      stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 }
    });
    expect(readRecordedProviderReply(raw, ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND).content).toBe('{"verdict":"no"}');
  });

  it("a body that is not a vendor reply has no content", () => {
    expect(readRecordedProviderReply("<html>bad gateway</html>", "openai-compatible-http").content).toBeNull();
    expect(readRecordedProviderReply(JSON.stringify({ id: "x" }), "openai-compatible-http").content).toBeNull();
  });
});

describe("the content a recorded call handed back", () => {
  const reply = (content: string | null, finishReason: string | null = "stop") => ({ content, reply: { finishReason } });
  const whole = '{"verdict":"yes","value_laden":false}';

  it("a call without a classifier hands back its reply as it is", () => {
    expect(rebuildRecordedCallContent({ accepted: reply("anything"), answered: null })).toBe("anything");
  });

  it("an accepted whole answer is the content, and the classifier last read it", () => {
    const seen: string[] = [];
    const content = rebuildRecordedCallContent({
      accepted: reply(whole), answered: null, classifyContent: (text) => { seen.push(text); return classify(text); }
    });
    expect(content).toBe(whole);
    expect(seen.at(-1)).toBe(whole);
  });

  it("a patch is merged into the reply it repaired, as the gateway merged it", () => {
    const first = '{"verdict":"maybe","value_laden":false}';
    const seen: string[] = [];
    const content = rebuildRecordedCallContent({
      accepted: reply('{"verdict":"no"}'), answered: reply(first),
      classifyContent: (text) => { seen.push(text); return classify(text); }
    });
    expect(content).toBe('{"verdict":"no","value_laden":false}');
    expect(seen.at(-1)).toBe(content);
  });

  it("a full re-ask's whole answer is the content even when the reply before it could have been patched", () => {
    const first = '{"verdict":"maybe","value_laden":false}';
    expect(rebuildRecordedCallContent({ accepted: reply(whole), answered: reply(first), classifyContent: classify })).toBe(whole);
  });

  // Task 6 review Minor 3: as the gateway reads it live, a class that cannot be read is no class: never STRUCTURE, so the
  // first reply gets today's patch rebuild and B's plan is never asked.
  it("a class read that throws is not STRUCTURE: today's patch is merged, as the gateway merged it", () => {
    const first = '{"verdict":"maybe","value_laden":false}';
    const unreadClass = (text: string): ContentClassification => {
      const classified = classify(text);
      if (classified.parseStatus === "PARSED") return classified;
      return Object.defineProperty({ ...classified }, "failureClass", { enumerable: true, get: () => { throw new Error("class unread"); } });
    };
    expect(rebuildRecordedCallContent({ accepted: reply('{"verdict":"no"}'), answered: reply(first), classifyContent: unreadClass,
      structureFollowUpPlan: () => { throw new Error("B's plan is never asked for a reply of no class"); } }))
      .toBe('{"verdict":"no","value_laden":false}');
  });

  it("nothing is rebuilt from a reply the step would refuse, from a cut-off first reply, or from no content", () => {
    expect(rebuildRecordedCallContent({ accepted: reply('{"verdict":"maybe"}'), answered: null, classifyContent: classify })).toBeNull();
    expect(rebuildRecordedCallContent({
      accepted: reply('{"verdict":"no"}'), answered: reply('{"verdict":"maybe","value_laden":false}', "length"), classifyContent: classify
    })).toBeNull();
    expect(rebuildRecordedCallContent({ accepted: reply(null), answered: null, classifyContent: classify })).toBeNull();
  });
});

/** A recorded reply; `attempt` is its place in its gateway call (`raw_artifact.metadata_json.attempt`). */
const artifact = (content: string, attempt = 1) => Object.freeze({
  rawText: openAiReply(content), provider: "openai-compatible-http", modelId: "vendor/model-1", maker: "vendor",
  modelVersion: "vendor/model-1", thinkingTokens: null, attempt
});
let sequence = 0;
const attempt = (input: Partial<RecordedAttempt> & Pick<RecordedAttempt, "callSiteKey" | "outcome" | "promptFingerprint">): RecordedAttempt => {
  sequence += 1;
  return Object.freeze({
    actorRef: "preview:vendor", ledgerEntryRef: `entry-${String(sequence)}`, rawArtifactRef: `artifact-${String(sequence)}`,
    thinkingLevel: null, artifact: null, ...input
  });
};

describe("recorded attempts grouped into answered calls", () => {
  it("each answer ends a call at its site and member; attempts after a site's last answer are not a call", () => {
    const calls = recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "FAILED", promptFingerprint: "a" }),
      attempt({ callSiteKey: "JUDGE:root:secondary", outcome: "OK", promptFingerprint: "b" }),
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: "a2" }),
      attempt({ callSiteKey: "JUDGE", outcome: "TIMED_OUT", promptFingerprint: "c" })
    ]);
    expect(calls.map((call) => [call.callSiteKey, call.attempts.map((entry) => entry.promptFingerprint)]))
      .toEqual([["JUDGE:root:secondary", ["b"]], ["JUDGE", ["a", "a2"]]]);
  });

  it("a call answers a request for its original packet only; a repaired answer names the last reply to that packet", () => {
    // One gateway call: the original refused, the patch lost in transport (no reply), the patch answered.
    const [call] = recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "FAILED", promptFingerprint: "orig", artifact: artifact("{}", 1) }),
      attempt({ callSiteKey: "JUDGE", outcome: "TIMED_OUT", promptFingerprint: "patch" }),
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: "patch", artifact: artifact("{}", 3) })
    ]);
    const replay = replayOf(call!, "orig");
    expect(replay?.answered?.promptFingerprint).toBe("orig");
    expect(replay?.repairAttempts).toBe(2);
    expect(replayOf(call!, "patch")).toBeNull();
    expect(replayOf(call!, "another prompt")).toBeNull();
  });

  it("an earlier gateway call at the site that failed in full and asked something else is never the answered call", () => {
    // Prompt A failed in full (a call of its own); later prompt B was answered at its first attempt.
    const [call] = recordedCalls([
      attempt({ callSiteKey: "JUDGE:defender:root0:r1:p0", outcome: "FAILED", promptFingerprint: "A", artifact: artifact("{}", 1) }),
      attempt({ callSiteKey: "JUDGE:defender:root0:r1:p0", outcome: "FAILED", promptFingerprint: "A", artifact: artifact("{}", 2) }),
      attempt({ callSiteKey: "JUDGE:defender:root0:r1:p0", outcome: "OK", promptFingerprint: "B", artifact: artifact("{}", 1) })
    ]);
    expect(replayOf(call!, "A")).toBeNull();
    expect(replayOf(call!, "B")).toMatchObject({ answered: null, repairAttempts: 0 });
  });

  it("a length retry re-sends the original packet: the answer is its own, nothing repaired", () => {
    const [call] = recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "FAILED", promptFingerprint: "orig", artifact: artifact("{}", 1) }),
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: "orig", artifact: artifact("{}", 2) })
    ]);
    expect(replayOf(call!, "orig")).toMatchObject({ answered: null, repairAttempts: 0 });
  });

  it("a reply whose place in its call was not recorded is never replayed", () => {
    const [call] = recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: "orig", artifact: { ...artifact("{}"), attempt: null } })
    ]);
    expect(replayOf(call!, "orig")).toBeNull();
  });
});

describe("the replay book and the replaying gateway", () => {
  const CONTRACT: PromptContract = Object.freeze({
    contractId: "test.reclaim.v1",
    instruction: "Judge the statement on its merits.",
    answerForm: 'Return only one JSON object {"verdict": "yes" | "no", "value_laden": boolean}.'
  });
  // Every call frames its packet afresh (its own fence and canary), as a later copy's call does.
  const packetOf = (text: string) => buildFramedPrompt({ contract: CONTRACT, material: [{ name: "question_line", content: text }] }).packet;
  const request = (callSiteKey: string, text: string, providerRef = "preview:vendor"): ProviderCallRequest => ({
    runId: "00000000-0000-4000-8000-000000000001", subjectItemId: "item", callSiteKey, role: "JUDGE", lane: "served",
    bound: { maxAttempts: 3, deadlineMs: 1000, tokenCeiling: 100 }, contractHash: "contract", providerRef,
    packet: packetOf(text), classifyContent: classify
  });
  const fp = (text: string): string => canonicalPromptFingerprint(packetOf(text).messages);
  const vendor = () => {
    const sent: string[] = [];
    const inner: ProviderGateway = {
      call: async (call: ProviderCallRequest): Promise<ProviderCallResult> => {
        sent.push(call.callSiteKey);
        return { rawArtifactRef: "fresh", ledgerEntryRef: "fresh", content: '{"verdict":"no","value_laden":true}',
          provider: "openai-compatible-http", model: "vendor/model-1", maker: "vendor", modelVersion: "vendor/model-1" };
      }
    };
    return { sent, inner };
  };
  const answer = '{"verdict":"yes","value_laden":false}';

  it("a recorded answer is handed back once, with its own artifact and ledger entry, and the vendor is not asked", async () => {
    const recorded = attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: fp("question"), artifact: artifact(answer) });
    const book = createReplayBook({ calls: recordedCalls([recorded]), earlierNodes: [] });
    const { sent, inner } = vendor();
    const gateway = replayingGateway(book, inner);
    const replayed = await gateway.call(request("JUDGE", "question"));
    expect(replayed).toMatchObject({ rawArtifactRef: recorded.rawArtifactRef, ledgerEntryRef: recorded.ledgerEntryRef, content: answer,
      maker: "vendor", model: "vendor/model-1", repairAttempts: 0 });
    expect(sent).toEqual([]);
    expect(book.pending).toBe(0);
    await gateway.call(request("JUDGE", "question"));
    expect(sent).toEqual(["JUDGE"]);
  });

  it("another member, another site or another prompt goes to the vendor", async () => {
    const book = createReplayBook({ calls: recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: fp("question"), artifact: artifact(answer) })
    ]), earlierNodes: [] });
    const { sent, inner } = vendor();
    const gateway = replayingGateway(book, inner);
    await gateway.call(request("JUDGE", "question", "preview:other"));
    await gateway.call(request("JUDGE:root:secondary", "question"));
    await gateway.call(request("JUDGE", "a different question"));
    expect(sent).toEqual(["JUDGE", "JUDGE:root:secondary", "JUDGE"]);
    expect(book.pending).toBe(1);
  });

  it("a backup checker's answer is replayed at its own site only: never for its first checker's site, never for another member", async () => {
    const backupKey = backupCheckerCallSiteKey("PATH_REWRITE:CHECKER:1");
    const book = createReplayBook({ calls: recordedCalls([
      attempt({ callSiteKey: backupKey, actorRef: "preview:backup", outcome: "OK", promptFingerprint: fp("question"), artifact: artifact(answer) })
    ]), earlierNodes: [] });
    const { sent, inner } = vendor();
    const gateway = replayingGateway(book, inner);
    await gateway.call(request("PATH_REWRITE:CHECKER:1", "question", "preview:backup"));
    await gateway.call(request(backupKey, "question", "preview:checker"));
    expect(sent).toEqual(["PATH_REWRITE:CHECKER:1", backupKey]);
    expect(book.pending).toBe(1);
    expect((await gateway.call(request(backupKey, "question", "preview:backup"))).content).toBe(answer);
    expect(sent).toHaveLength(2);
    expect(book.pending).toBe(0);
  });

  it("says whether it holds the answer to exactly this request, and hands nothing out by saying so", async () => {
    const book = createReplayBook({ calls: recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: fp("question"), artifact: artifact(answer) })
    ]), earlierNodes: [] });
    expect([request("JUDGE", "question", "preview:other"), request("JUDGE:root:secondary", "question"), request("JUDGE", "a different question")]
      .map((call) => replayHolds(book, call))).toEqual([false, false, false]);
    expect([replayHolds(book, request("JUDGE", "question")), replayHolds(book, request("JUDGE", "question")), book.pending]).toEqual([true, true, 1]);
    const { sent, inner } = vendor();
    expect((await replayingGateway(book, inner).call(request("JUDGE", "question"))).content).toBe(answer);
    expect([sent, replayHolds(book, request("JUDGE", "question"))]).toEqual([[], false]);
  });

  it("a recorded answer the step would refuse is asked again", async () => {
    const book = createReplayBook({ calls: recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: fp("question"), artifact: artifact('{"verdict":"maybe"}') })
    ]), earlierNodes: [] });
    const { sent, inner } = vendor();
    expect((await replayingGateway(book, inner).call(request("JUDGE", "question"))).rawArtifactRef).toBe("fresh");
    expect(sent).toEqual(["JUDGE"]);
  });

  it("a node saved from the reply an earlier copy's node had keeps the EARLIEST copy's review site; any other node keeps its own", async () => {
    const first = "11111111-1111-4111-8111-111111111111";
    const second = "33333333-3333-4333-8333-333333333333";
    const now = "22222222-2222-4222-8222-222222222222";
    const book = createReplayBook({
      calls: recordedCalls([attempt({ callSiteKey: `JUDGE:review:${first}:seat:main`, outcome: "OK",
        promptFingerprint: fp("review"), artifact: artifact(answer) })]),
      // Two earlier copies saved the node (the second replayed the first's reply), in save order.
      earlierNodes: [{ nodeId: first, provenanceRef: "author-reply" }, { nodeId: second, provenanceRef: "AUTHOR-REPLY" }]
    });
    expect(book.siteNodeId(now)).toBe(now);
    expect(book.nodeIdHere(first)).toBe(first);
    book.adopt(now, "author-reply");
    expect(book.siteNodeId(now)).toBe(first);
    // What either copy stored names the point by its own id: here it is this copy's.
    expect([first, second.toUpperCase(), now, "44444444-4444-4444-8444-444444444444"].map((id) => book.nodeIdHere(id)))
      .toEqual([now, now, now, "44444444-4444-4444-8444-444444444444"]);
    expect(book.siteNodeId("44444444-4444-4444-8444-444444444444")).toBe("44444444-4444-4444-8444-444444444444");
    const { sent, inner } = vendor();
    expect((await replayingGateway(book, inner).call(request(`JUDGE:review:${book.siteNodeId(now)}:seat:main`, "review"))).content).toBe(answer);
    expect(sent).toEqual([]);
  });

  it("a path's stored answer names its points by this copy's ids; one this copy did not save again keeps the id it was stored under, and nothing else of the answer changes", () => {
    const [saved, notSaved, now] = ["11111111-1111-4111-8111-111111111111", "55555555-5555-4555-8555-555555555555", "22222222-2222-4222-8222-222222222222"];
    const book = createReplayBook({ calls: [], earlierNodes: [{ nodeId: saved!, provenanceRef: "author-reply" }, { nodeId: notSaved!, provenanceRef: "another-reply" }] });
    book.adopt(now!, "author-reply");
    const outcome = (one: string): PathOutcome => PathOutcomeSchema.parse({ state: "READY", text: { line: "Butter it is.", summary: "Butter keeps the crumb soft.", fate: "HELD_UP" },
      what_changed: ["The butter was settled."], view: null, trust: null, rests_on: [one, notSaved], settled: "Butter: 180 g",
      settles: { items: [{ item: "Butter: 180 g", rests_on: [one, notSaved], disputed: false, other: null }],
        not_taken: [{ point: one, what: "Oil", why: "It dries.", path_id: null }, { point: notSaved, what: "Lard", why: "It is heavy.", path_id: null }], nothing_settled: null } });
    expect(outcomeWithIdsHere(outcome(saved!), (id) => book.nodeIdHere(id))).toEqual(outcome(now!));
    // An answer from before items names points in one place alone.
    const { settles: _items, ...before } = outcome(saved!);
    expect(outcomeWithIdsHere(before, (id) => book.nodeIdHere(id))).toEqual({ ...before, rests_on: [now, notSaved] });
  });

  it("the keep-alive is asked before an answer is replayed: a copy that lost the run replays nothing", async () => {
    const book = createReplayBook({ calls: recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: fp("question"), artifact: artifact(answer) })
    ]), earlierNodes: [] });
    const { sent, inner } = vendor();
    const lost = Object.assign(new Error("RUNNER_CLAIM_LOST"), { code: "RUNNER_CLAIM_LOST" });
    await expect(replayingGateway(book, inner, () => { throw lost; }).call(request("JUDGE", "question")))
      .rejects.toMatchObject({ code: "RUNNER_CLAIM_LOST" });
    expect(sent).toEqual([]);
    expect(book.pending).toBe(1);
  });

  it("a closed book replays nothing", async () => {
    const book = createReplayBook({ calls: recordedCalls([
      attempt({ callSiteKey: "JUDGE", outcome: "OK", promptFingerprint: fp("question"), artifact: artifact(answer) })
    ]), earlierNodes: [] });
    book.close();
    const { sent, inner } = vendor();
    await replayingGateway(book, inner).call(request("JUDGE", "question"));
    expect(sent).toEqual(["JUDGE"]);
  });
});

describe("structure salvage on replay", () => {
  const PANEL_FP = canonicalPromptFingerprint(panelFramed.packet.messages);
  /** The panel request as the runner makes it (member "preview:vendor", the file's actor). */
  const panelCall = (): ProviderCallRequest => panelRequest({ runId: "00000000-0000-4000-8000-000000000001", subjectItemId: "item",
    callSiteKey: PANEL_KEY, role: "JUDGE", lane: "served", bound: { maxAttempts: 3, deadlineMs: 1000, tokenCeiling: 100 },
    contractHash: "contract", providerRef: "preview:vendor", packet: panelFramed.packet });
  const okAttempt = (key: string, content: string, place: number, fingerprint = PANEL_FP) =>
    attempt({ callSiteKey: key, outcome: "OK", promptFingerprint: fingerprint, artifact: artifact(content, place) });
  const failedAttempt = (key: string, content: string, place: number, fingerprint = PANEL_FP) =>
    attempt({ callSiteKey: key, outcome: "FAILED", promptFingerprint: fingerprint, artifact: artifact(content, place) });
  const bookOf = (attempts: readonly RecordedAttempt[]) => createReplayBook({ calls: recordedCalls(attempts), earlierNodes: [] });
  const recorded = (content: string) => readRecordedProviderReply(openAiReply(content), "openai-compatible-http");
  const noPost = (): ProviderGateway & { sent: number } => {
    const gateway = { sent: 0, call: async (): Promise<ProviderCallResult> => { gateway.sent += 1; throw new Error("no POST on a replay"); } };
    return gateway;
  };

  it("replays an A1-rescued call from its OK row without a POST", async () => {
    // One recorded OK attempt at PANEL_KEY whose raw content is KEYLESS (Task 2's shape), attempt 1.
    const inner = noPost();
    const result = await replayingGateway(bookOf([okAttempt(PANEL_KEY, KEYLESS, 1)]), inner, () => undefined, true).call(panelCall());
    expect(result.content).toBe(JSON.stringify(BASE)); // the bytes the first copy's gateway accepted
    expect(inner.sent).toBe(0);
    // A run with no route (structureReplay false, the default): today's rebuild, the call is bought again.
    const hosted = noPost();
    await expect(replayingGateway(bookOf([okAttempt(PANEL_KEY, KEYLESS, 1)]), hosted).call(panelCall())).rejects.toThrow("no POST on a replay");
    expect(hosted.sent).toBe(1);
  });

  it("replays a B-answered call from the first reply and the follow-up", async () => {
    // The shape this test needs (pre-flight PF-S2): today's patch plan for the first reply is NOT null (it names
    // evidence.quality and fallacy), but merging B's reply into it is refused (the echo stays), so today's rebuild is null.
    const first = classifyPanel(WRAPPED_ECHO, STOP);
    expect(first.parseStatus).toBe("SCHEMA_FAILED");
    expect(planPatchFollowUp({ content: WRAPPED_ECHO, reply: STOP, parseStatus: first.parseStatus,
      parseError: (first as { parseError: string }).parseError })).not.toBeNull();
    expect(rebuildRecordedCallContent({ accepted: recorded(PATCH_REPLY), answered: recorded(WRAPPED_ECHO), classifyContent: classifyPanel }))
      .toBeNull();
    // FAILED attempt 1 with WRAPPED_ECHO at the request's own fingerprint, then B's OK attempt 2 at the patch packet's
    // (a different fingerprint: else `answered` is null and `repairAttempts` 0).
    const inner = noPost();
    const result = await replayingGateway(bookOf([failedAttempt(PANEL_KEY, WRAPPED_ECHO, 1), okAttempt(PANEL_KEY, PATCH_REPLY, 2, "patch")]),
      inner, () => undefined, true).call(panelCall());
    expect(result.content).toBe(JSON.stringify(BASE)); // merged into A's base, as the live B was: the echo A dropped stays dropped
    expect(result.repairAttempts).toBe(1);
    expect(inner.sent).toBe(0);
  });

  // Final review Minor 1: the preview's one unbilled resend of B is sent at the same place in its call (attempt 2), so its
  // REFUSED row holds no place: the call's start is found without it, and the call is replayed from the recorded rows.
  it("replays a B resent after an unbilled refusal from the first reply and the resent follow-up, with no POST", async () => {
    const refused = attempt({ callSiteKey: PANEL_KEY, outcome: "REFUSED", promptFingerprint: "patch", rawArtifactRef: null });
    const rows = [failedAttempt(PANEL_KEY, WRAPPED_ECHO, 1), refused, okAttempt(PANEL_KEY, PATCH_REPLY, 2, "patch")];
    const replay = replayOf(recordedCalls(rows)[0]!, PANEL_FP);
    expect(replay).toMatchObject({ accepted: rows[2], answered: rows[0], repairAttempts: 1 });
    // The same rows without the REFUSED one replay exactly as today.
    expect(replayOf(recordedCalls([rows[0]!, rows[2]!])[0]!, PANEL_FP)).toEqual(replay);
    const inner = noPost();
    const result = await replayingGateway(bookOf(rows), inner, () => undefined, true).call(panelCall());
    expect(result.content).toBe(JSON.stringify(BASE)); // the bytes the first copy's gateway accepted
    expect(result).toMatchObject({ rawArtifactRef: rows[2]!.rawArtifactRef, ledgerEntryRef: rows[2]!.ledgerEntryRef, repairAttempts: 1 });
    expect(inner.sent).toBe(0);
  });

  // Task 6 review Minor 4: what the readers must NOT rebuild.
  it("a STRUCTURE-class record whose follow-up does not merge is not rebuilt", () => {
    const readers = structureReplayReaders(panelCall())!;
    // B's reply rewrites a member A kept (`steelman.fidelity` was never asked): the merge is refused, and the reply alone
    // is no answer, so the call is made again.
    const rewritten = "{\"evidence.quality\": 0.5, \"steelman.fidelity\": 0.1}";
    expect(rebuildRecordedCallContent({ accepted: recorded(rewritten), answered: recorded(WRAPPED_ECHO), classifyContent: classifyPanel,
      ...readers })).toBeNull();
    // The control: B's own follow-up merges.
    expect(rebuildRecordedCallContent({ accepted: recorded(PATCH_REPLY), answered: recorded(WRAPPED_ECHO), classifyContent: classifyPanel,
      ...readers })).toBe(JSON.stringify(BASE));
  });

  it("an OK reply A1 refuses on a step that keeps every text is not rebuilt", () => {
    // The keyless sentence A1 drops on a judge step is kept on the answer writer's (owner answer 3): no rescue to replay.
    const writer = structureReplayReaders({ ...panelCall(), callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1" })!;
    expect(rebuildRecordedCallContent({ accepted: recorded(KEYLESS), answered: null, classifyContent: classifyPanel, ...writer })).toBeNull();
    const judge = structureReplayReaders(panelCall())!;
    expect(rebuildRecordedCallContent({ accepted: recorded(KEYLESS), answered: null, classifyContent: classifyPanel, ...judge }))
      .toBe(JSON.stringify(BASE));
  });

  it("the readers: null for a request that is not routable; without them today's rebuild stands, with them A's", () => {
    const { classifyContent: _none, ...unchecked } = panelCall();
    expect(structureReplayReaders(unchecked)).toBeNull();
    const readers = structureReplayReaders(panelCall())!;
    expect(rebuildRecordedCallContent({ accepted: recorded(KEYLESS), answered: null, classifyContent: classifyPanel })).toBeNull();
    expect(rebuildRecordedCallContent({ accepted: recorded(KEYLESS), answered: null, classifyContent: classifyPanel, ...readers }))
      .toBe(JSON.stringify(BASE));
  });
});

/**
 * A call the structure-repair call answered: no send of its own ended OK, and the repair model's copy of one of its replies is its
 * answer. A copy that claims the run again replays it, named after the try the copy copied, instead of asking again a site whose
 * sends the call already spent.
 */
describe("a call the structure-repair call answered, on replay", () => {
  const PANEL_FP = canonicalPromptFingerprint(panelFramed.packet.messages);
  const panelCall = (): ProviderCallRequest => panelRequest({ runId: "00000000-0000-4000-8000-000000000001", subjectItemId: "item",
    callSiteKey: PANEL_KEY, role: "JUDGE", lane: "served", bound: { maxAttempts: 3, deadlineMs: 1000, tokenCeiling: 100 },
    contractHash: "contract", providerRef: "preview:vendor", packet: panelFramed.packet });
  const tried = (content: string, place: number, fingerprint: string, extra: Partial<RecordedAttempt> = {}) =>
    attempt({ callSiteKey: PANEL_KEY, outcome: "FAILED", promptFingerprint: fingerprint, artifact: artifact(content, place), ...extra });
  const noReply = (fingerprint: string, outcome = "TIMED_OUT") =>
    attempt({ callSiteKey: PANEL_KEY, outcome, promptFingerprint: fingerprint, rawArtifactRef: null });
  const copyOf = (copiedReply: string | null, answer = JSON.stringify(BASE)) => attempt({ callSiteKey: `REPAIR:STRUCTURE:${PANEL_KEY}`,
    outcome: "OK", promptFingerprint: "copy", actorRef: "preview:claude-haiku-5-5", artifact: artifact(answer, 1), copiedReply });
  const noPost = (): ProviderGateway & { sent: number } => {
    const gateway = { sent: 0, call: async (): Promise<ProviderCallResult> => { gateway.sent += 1; throw new Error("no POST on a replay"); } };
    return gateway;
  };
  const SECOND = WRAPPED_QUALITY.replace("\"relevance\": 0.7", "\"relevance\": 0.7 ");

  it("the first reply copied after the follow-up's send got no reply: the copy's answer, named after the first reply, no POST", async () => {
    for (const outcome of ["TIMED_OUT", "FAILED", "REFUSED"]) {
      const rows = [tried(WRAPPED_QUALITY, 1, PANEL_FP), noReply("re-ask", outcome), copyOf(WRAPPED_QUALITY)];
      const calls = recordedCalls(rows);
      expect(calls.map((call) => [call.callSiteKey, call.actorRef, call.attempts.length, call.copy === rows[2]])).toEqual([
        [PANEL_KEY, "preview:vendor", 2, true]]);
      const inner = noPost();
      const result = await replayingGateway(createReplayBook({ calls, earlierNodes: [] }), inner, () => undefined, true).call(panelCall());
      expect(result).toMatchObject({ content: JSON.stringify(BASE), rawArtifactRef: rows[0]!.rawArtifactRef, ledgerEntryRef: rows[0]!.ledgerEntryRef,
        repairAttempts: outcome === "REFUSED" ? 1 : 2 });
      expect(inner.sent).toBe(0);
    }
  });

  it("the latest reply copied (the same AI's second reply still broken): named after that reply", () => {
    const rows = [tried(WRAPPED_QUALITY, 1, PANEL_FP), tried(SECOND, 2, "re-ask"), copyOf(SECOND)];
    expect(replayOf(recordedCalls(rows)[0]!, PANEL_FP)).toMatchObject({ accepted: rows[1], copy: rows[2], answered: null, repairAttempts: 2 });
  });

  it("a merged short follow-up copied, which no reply holds whole: replayed, named after the follow-up's try, as the merge made again is the copied text", async () => {
    const STILL_WRAPPED_PATCH = "{\"evidence.quality\": {\"value\": 0.5}}";
    const plan = structureReplayReaders(panelCall())!.structureFollowUpPlan(WRAPPED_QUALITY, STOP);
    const merged = plan === null ? null : mergePatchReply(plan, STILL_WRAPPED_PATCH, STOP);
    if (merged === null || !merged.ok) throw new Error("the fixture's short follow-up must merge into the first reply's object");
    const rows = [tried(WRAPPED_QUALITY, 1, PANEL_FP), tried(STILL_WRAPPED_PATCH, 2, "patch"), copyOf(merged.content)];
    expect(replayOf(recordedCalls(rows)[0]!, PANEL_FP)).toMatchObject({ accepted: rows[1], copied: { text: merged.content, mergedInto: rows[0] } });
    const inner = noPost();
    const result = await replayingGateway(createReplayBook({ calls: recordedCalls(rows), earlierNodes: [] }), inner, () => undefined, true)
      .call(panelCall());
    expect(result).toMatchObject({ content: JSON.stringify(BASE), rawArtifactRef: rows[1]!.rawArtifactRef, ledgerEntryRef: rows[1]!.ledgerEntryRef,
      repairAttempts: 2 });
    expect(inner.sent).toBe(0);
  });

  it("a copied text no readable reply holds, and no merge of the two replies makes: the call is made again, never named after another try", async () => {
    // The copy took the first reply, whose stored reply cannot be read now, while the follow-up's can: the follow-up's reply and
    // row would be an answer the live call never used.
    const unreadableFirst = tried(WRAPPED_QUALITY, 1, PANEL_FP, { artifact: { ...artifact(WRAPPED_QUALITY, 1), rawText: "not a vendor body" } });
    const cases = [
      [unreadableFirst, tried(SECOND, 2, "re-ask"), copyOf(WRAPPED_QUALITY)],
      // Both replies read, and the follow-up's whole answer merges into nothing that is the copied text.
      [tried(WRAPPED_QUALITY, 1, PANEL_FP), tried(SECOND, 2, "re-ask"), copyOf(KEYLESS)]
    ];
    for (const rows of cases) {
      const inner = noPost();
      await expect(replayingGateway(createReplayBook({ calls: recordedCalls(rows), earlierNodes: [] }), inner, () => undefined, true)
        .call(panelCall())).rejects.toThrow("no POST on a replay");
      expect(inner.sent).toBe(1);
    }
  });

  it("a recorded copy that changed a word of the reply it copied is not replayed: the live copy's own check refuses it", async () => {
    const changed = JSON.stringify({ ...BASE, steelman: { ...BASE.steelman, summary: BASE.steelman.summary.replace("strongest", "best") } });
    // The step's own check accepts it: only the copy's word-for-word check refuses it.
    expect(classifyPanel(changed).parseStatus).toBe("PARSED");
    const rows = [tried(WRAPPED_QUALITY, 1, PANEL_FP), noReply("re-ask"), copyOf(WRAPPED_QUALITY, changed)];
    const inner = noPost();
    await expect(replayingGateway(createReplayBook({ calls: recordedCalls(rows), earlierNodes: [] }), inner, () => undefined, true)
      .call(panelCall())).rejects.toThrow("no POST on a replay");
    expect(inner.sent).toBe(1);
    // The same copy with every word kept is replayed.
    const kept = noPost();
    await replayingGateway(createReplayBook({ calls: recordedCalls([rows[0]!, rows[1]!, copyOf(WRAPPED_QUALITY)]), earlierNodes: [] }), kept,
      () => undefined, true).call(panelCall());
    expect(kept.sent).toBe(0);
  });

  it("a stored reply's name in the copy's prompt names the try it copied", () => {
    const first = tried(WRAPPED_QUALITY, 1, PANEL_FP, { rawArtifactRef: "11111111-1111-4111-8111-111111111111" });
    const rows = [first, tried(SECOND, 2, "re-ask"), copyOf(webReplyTextRef("11111111-1111-4111-8111-111111111111"))];
    expect(replayOf(recordedCalls(rows)[0]!, PANEL_FP)).toMatchObject({ accepted: first });
  });

  it("no answer to another question, and none when the copy's prompt or its answer cannot be read: the call is made again", async () => {
    const rows = [tried(WRAPPED_QUALITY, 1, PANEL_FP), noReply("re-ask"), copyOf(WRAPPED_QUALITY)];
    expect(replayOf(recordedCalls(rows)[0]!, "another question")).toBeNull();
    expect(replayOf(recordedCalls([rows[0]!, rows[1]!, copyOf(null)])[0]!, PANEL_FP)).toBeNull();
    // A copy the step's own check refuses now is no answer to replay.
    const inner = noPost();
    await expect(replayingGateway(createReplayBook({ calls: recordedCalls([rows[0]!, rows[1]!, copyOf(WRAPPED_QUALITY, "{}")]), earlierNodes: [] }),
      inner, () => undefined, true).call(panelCall())).rejects.toThrow("no POST on a replay");
    expect(inner.sent).toBe(1);
  });

  it("another call's tries before the copied call are not its own: only the latest open tries at the key are answered", () => {
    const earlier = tried(WRAPPED_QUALITY, 1, PANEL_FP);
    const rows = [earlier, tried(WRAPPED_QUALITY, 1, PANEL_FP), noReply("re-ask"), copyOf(WRAPPED_QUALITY)];
    // The earlier, unanswered call's try sits in the same open run of tries; the copied call starts at its own first send.
    expect(replayOf(recordedCalls(rows)[0]!, PANEL_FP)).toMatchObject({ accepted: rows[1] });
  });

  it("reads the copied reply from the copy's recorded prompt", () => {
    const packet = buildFramedPrompt({ contract: STRUCTURE_REPAIR_PROMPT_CONTRACT, material: [{ name: "answer_form", content: "the form" },
      { name: "broken_reply", content: WRAPPED_QUALITY }, { name: "machine_rejection_code", content: "SCHEMA_FAILED" },
      { name: "machine_rejection_path", content: "evidence.quality" }] }).packet;
    expect(copiedReplyOf(JSON.stringify(packet.messages))).toBe(WRAPPED_QUALITY);
    expect(copiedReplyOf("not a prompt")).toBeNull();
    expect(copiedReplyOf(null)).toBeNull();
  });
});

/* The end game, stage 2, Task 23b: what the record tells of a debate's words (tests/unit/run-words.test.ts says what is made of it). */
describe("the words a debate's calls were asked in", () => {
  const promptOf = (contractId: string, material: readonly { name: string; content: string }[] = []) =>
    JSON.stringify(buildFramedPrompt({ contract: { contractId, instruction: "Read the material.", answerForm: "Return JSON." }, material }).packet.messages);
  let at = 0;
  const attempt = (callSiteKey: string, contractId: string | null, over: Partial<RecordedAttempt> = {}): RecordedAttempt => {
    at += 1;
    return { callSiteKey, actorRef: "a", outcome: "OK", ledgerEntryRef: `ledger-${String(at)}`, rawArtifactRef: `artifact-${String(at)}`, thinkingLevel: null, promptFingerprint: "fp",
      contractId, artifact: { rawText: openAiReply("{}"), provider: "openai-compatible-http", modelId: "m", maker: "m", modelVersion: null, thinkingTokens: null, attempt: 1 }, ...over };
  };

  it("every answered call that argues, judges or looks for gaps, in ledger order; the wish is read once, on the oldest judging call", () => {
    const asked: string[] = [];
    const words = recordedWordsOf(recordedCalls([attempt("MAP:gap-paths:1", "map.gap-paths.v1"), attempt("JUDGE", "judge.path-root.result.unknown.v1"), attempt("WEB:read1:0:0", "web.read-all.v1"),
      attempt("JUDGE:defender:root0:r1:p2", null), attempt("PANEL:JUDGE:b", "judge.panel.answer.v1"), attempt("JUDGE:review:n1", "judge.review.answer.v1"),
      attempt("COMPOSER:SYNTHESIZER:INITIAL:1", "end-game.write.v1"), attempt("JUDGE:critic:root0:r1:p3", "judge.attack.answer.unknown.length.v1", { outcome: "TIMED_OUT", artifact: null })]),
    (call) => { asked.push(call.callSiteKey); return "A recipe."; });
    expect(words).toEqual([{ callSiteKey: "MAP:gap-paths:1", contractId: "map.gap-paths.v1", wanted: null }, { callSiteKey: "JUDGE", contractId: "judge.path-root.result.unknown.v1", wanted: null },
      { callSiteKey: "PANEL:JUDGE:b", contractId: "judge.panel.answer.v1", wanted: "A recipe." }, { callSiteKey: "JUDGE:review:n1", contractId: "judge.review.answer.v1", wanted: null }]);
    expect(asked).toEqual(["PANEL:JUDGE:b"]);
    const book = createReplayBook({ calls: [], earlierNodes: [], recordedWords: words });
    expect(book.recordedWords).toEqual(words);
    book.close();
    expect(book.recordedWords).toEqual([]);
  });

  it("a recorded prompt gives its instruction, and an end game's its notebook's hash; any other call gives nothing", () => {
    const material = [{ name: "notebook", content: "N1: butter" }];
    const read = recordedCallWordsOf("COMPOSER:SYNTHESIZER:INITIAL:1", promptOf("end-game.write.v1", material));
    // The frame's random marks are not in it: two calls beside one notebook agree.
    expect(read).toEqual(recordedCallWordsOf("ENDGAME:ATTACK:1", promptOf("end-game.write.v1", [...material, { name: "answer", content: "Bake it." }])));
    expect(read).toEqual({ contractId: "end-game.write.v1", notebookHash: expect.stringMatching(/^[0-9a-f]{64}$/u) as string });
    expect(recordedCallWordsOf("COMPOSER:SYNTHESIZER:INITIAL:1", promptOf("end-game.write.v1", [{ name: "notebook", content: "N1: sugar" }])).notebookHash).not.toBe(read.notebookHash);
    expect(recordedCallWordsOf("COMPOSER:SYNTHESIZER:INITIAL:1", promptOf("end-game.write.v1"))).toEqual({ contractId: "end-game.write.v1", notebookHash: null });
    expect(recordedCallWordsOf("COMPOSER:SYNTHESIZER:INITIAL:1", promptOf("report.answer.v6", material))).toEqual({ contractId: "report.answer.v6" });
    expect(recordedCallWordsOf("JUDGE:review:n1", promptOf("judge.review.answer.v1"))).toEqual({ contractId: "judge.review.answer.v1" });
    expect(recordedCallWordsOf("WEB:read1:0:0", promptOf("web.read-all.v1"))).toEqual({});
    for (const unread of [null, "not json", "[]"]) expect(recordedCallWordsOf("JUDGE", unread)).toEqual({ contractId: null });
    // Task 28c: an arguing call that held its path's own examples says so, and never what they said.
    const box = [{ name: "sources", content: "[]" }, { name: "sources_of_this_path", content: "Flour 500 g" }];
    expect(recordedCallWordsOf("JUDGE", promptOf("judge.path-root.unknown.v2", box))).toEqual({ contractId: "judge.path-root.unknown.v2", ownExamples: true });
    expect(recordedCallWordsOf("JUDGE", promptOf("judge.path-root.unknown.v2", box.slice(0, 1)))).toEqual({ contractId: "judge.path-root.unknown.v2" });
    expect(recordedWordsOf(recordedCalls([attempt("JUDGE", "judge.path-root.unknown.v2", { ownExamples: true }), attempt("JUDGE:root:secondary", "judge.path-root.unknown.v2")]), () => null))
      .toEqual([{ callSiteKey: "JUDGE", contractId: "judge.path-root.unknown.v2", wanted: null, ownExamples: true }, { callSiteKey: "JUDGE:root:secondary", contractId: "judge.path-root.unknown.v2", wanted: null }]);
    expect(notebookHashOf([])).toBeNull();
  });
});

/** The end game, stage 2, Task 28c: a path's grouped scoring asked in parts. */
describe("the charges of a path's scoring follow the group, however it was cut", () => {
  const WHOLE = panelPathCallSiteKey("b1:r1", "preview:m");
  const partNamed = (no: number): string => panelPathCallSiteKey("b1:r1", "preview:m", no);
  const paid = (callSiteKey: string, no: number, over: Partial<RecordedAttempt> = {}): RecordedAttempt => ({ callSiteKey, actorRef: "preview:m", outcome: "OK", ledgerEntryRef: `l${String(no)}`, rawArtifactRef: `r${String(no)}`,
    thinkingLevel: null, promptFingerprint: "fp", attemptId: `a${String(no)}`, charged: true, artifact: null, ...over });
  const takenBy = (attempts: readonly RecordedAttempt[], ...asked: readonly string[]) => {
    const book = createReplayBook({ calls: [], earlierNodes: [], credits: callCreditsOf(attempts) });
    return asked.map((callSiteKey) => [...book.takeRedo!({ callSiteKey, providerRef: "preview:m" }, null) ?? []].sort());
  };
  it("a whole group keeps today's name, and every part has its own, the first too; none is a seat of another", () => {
    expect([WHOLE, partNamed(1), partNamed(2)]).toEqual(["PANEL:path:b1:r1:preview:m", "PANEL:path:b1:r1:preview:m:part1", "PANEL:path:b1:r1:preview:m:part2"]);
    for (const name of [WHOLE, partNamed(1), partNamed(2)]) expect(seatBaseCallSiteKey(name)).toBe(name);
  });
  it("one call on record and parts now: the first part bought takes the whole call over, once", () => {
    expect(takenBy([paid(WHOLE, 1)], partNamed(1), partNamed(2))).toEqual([["a1"], []]);
  });
  it("parts on record and one call now: it takes every part over, not only the first", () => {
    expect(takenBy([paid(partNamed(1), 1), paid(partNamed(2), 2), paid(partNamed(3), 3)], WHOLE)).toEqual([["a1", "a2", "a3"]]);
  });
  it("the same parts again: the first one bought takes the whole group over, once; another path, round or AI is never touched", () => {
    expect(takenBy([paid(partNamed(1), 1), paid(partNamed(2), 2)], partNamed(2), partNamed(1))).toEqual([["a1", "a2"], []]);
    expect(takenBy([paid("PANEL:path:b2:r1:preview:m:part1", 1), paid("PANEL:path:b1:r2:preview:m:part1", 2), paid("PANEL:path:b1:r1:preview:n:part1", 3, { actorRef: "preview:n" })], WHOLE)).toEqual([[]]);
  });
  // Final review of stage 2, F Minor 1. A part of a group goes back with its group; a group of which nothing is asked anew goes nowhere.
  it("a group of which nothing is asked anew: every unchanged part is handed back, none bought and none given back, also while another group is graded anew", async () => {
    const packetOf = (points: string) => buildFramedPrompt({ contract: { contractId: "test.grades.v1", instruction: "Grade the points.", answerForm: "Return JSON." },
      material: [{ name: "points", content: points }] }).packet;
    const recorded = (callSiteKey: string, no: number, points: string) => paid(callSiteKey, no, { contractHash: "contract", promptFingerprint: canonicalPromptFingerprint(packetOf(points).messages),
      artifact: { rawText: openAiReply("{}"), provider: "openai-compatible-http", modelId: "m", maker: "m", modelVersion: null, thinkingTokens: null, attempt: 1 } });
    const others = ["PANEL:path:b1:r2:preview:m:part1", "PANEL:path:b1:r2:preview:m:part2", "PANEL:path:b2:r1:preview:m:part1"] as const;
    const attempts = [...[1, 2, 3].map((no) => recorded(partNamed(no), no, `part ${String(no)}`)), ...others.map((name, at) => recorded(name, at + 4, name))];
    const book = createReplayBook({ calls: recordedCalls(attempts), earlierNodes: [], credits: callCreditsOf(attempts) });
    const [bought, given]: [string[], string[]] = [[], []];
    const gateway = replayingGateway(book, { call: async (asked): Promise<ProviderCallResult> => {
      bought.push(asked.callSiteKey);
      return { rawArtifactRef: "fresh", ledgerEntryRef: "fresh", content: "{}", provider: "openai-compatible-http", model: "m", maker: "m", modelVersion: "m" };
    } }, undefined, false, async (_runId, ids) => { given.push(...ids); });
    const ask = async (callSiteKey: string, points: string): Promise<string> => (await gateway.call({ runId: "00000000-0000-4000-8000-000000000001", subjectItemId: "item", callSiteKey,
      role: "JUDGE", lane: "served", bound: { maxAttempts: 1, deadlineMs: 1000, tokenCeiling: 100 }, contractHash: "contract", providerRef: "preview:m", packet: packetOf(points) })).ledgerEntryRef;
    expect([await ask(partNamed(1), "part 1"), bought, given]).toEqual(["l1", [], []]);
    // The same path's second round reads other points now: that group is asked anew and its two older parts go to the site.
    expect([await ask(others[0], "other points"), bought, [...given].sort()]).toEqual(["fresh", [others[0]], ["a4", "a5"]]);
    expect([await ask(partNamed(2), "part 2"), await ask(partNamed(3), "part 3"), await ask(others[2], others[2])]).toEqual(["l2", "l3", "l6"]);
    expect([bought, [...given].sort(), book.redoCredits]).toEqual([[others[0]], ["a4", "a5"], 0]);
  });
});
