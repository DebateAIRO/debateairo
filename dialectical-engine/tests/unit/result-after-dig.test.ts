// tests/unit/result-after-dig.test.ts (intent first, part 3a, Task 8; design 2026-12-21 decisions 7, 9, 10, 12).
// After a dig, the result is built again from the updated material, and the final report keeps the result it was written over. For a
// debate with no result nothing changes: the main-answer update's packets, the report's packets and what each stores are pinned byte for
// byte as they were before Task 8 (captured on ea1a7085a, before any Task 8 change). Then, for a root that has a result: the rebuild's
// one call (its key, lane, subject, contract and material), the update told of the result, what the version stores (`builds_on` per
// decision 12, capped at twelve), a refused rebuild, the repair after the check names the result, a resumed copy that buys nothing twice,
// the report told of the result with today's check, the version that keeps it, and the call sites, thinking steps, estimate and cost
// words of the two new calls. Every id, question and text here is made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  COST_STEP_NAMES, COST_STEP_WORDS, EXPECTED_PLAN_FAMILIES, callSiteFamily, plannedCallsOfPathDebate, type PlannedDebate
} from "@debateai/budget";
import { DebateResultSchema, InvestigationReportsSchema, debateResultText, type DebateResult } from "@debateai/contract";
import type { MainAnswerUpdateRead, MainAnswerUpdateRecord, WebSealed } from "@debateai/db";
import { previewThinkingStepOf, readPromptFrame, type PromptPacket, type ProviderCallRequest, type ProviderCallResult } from "@debateai/providers";
import type { DebateShapeV2Input } from "@debateai/register";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  ANSWER_RESULT_FIELD, INVESTIGATION_REPORT_THINKING_STEPS, answerUpdateCallSiteKey, answerUpdateCallSiteRole, investigationReportCallSiteKey,
  publicReportCallSiteKey
} from "@debateai/story";
import { readInvestigationReports, type InvestigationReportPorts } from "../../apps/api/src/investigation-report.js";
import * as wayBack from "../fixtures/way-back-835a6d892/strict-shapes.js";
import { publicReportCopyOf } from "../../apps/api/src/public-tree.js";
import {
  closeInvestigation, fittedReportContent, type InvestigationCloseInput, type InvestigationReportContent
} from "../../apps/runner/src/investigation-close.js";
import {
  advanceTree, mainAnswerSubjectOf, mainAnswerUpdateIdOf, type MainAnswerContent, type TreeUpdatePorts, type TreeUpdateSettings
} from "../../apps/runner/src/path-climb.js";
import { createReplayBook, recordedCalls, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { serveMainAnswer } from "../../packages/serve/src/path-rewrites.js";
import {
  PATH_YES, ROOT, closingOf, contractOf, fieldsOf, fittingAnswer, fittingStory, fittingUpdate, investigationInput, memoryReports,
  satisfiedCheck, settingsOver, team, type Script
} from "../support/investigation-close-world.js";

const MORE_DIG = "66666666-6666-4666-8666-666666666666";
const QUESTION = "Should the city build a second ferry pier?";
const AT = "2026-11-05T10:00:00.000Z";
const UPDATE_ID = mainAnswerUpdateIdOf(ROOT, "PATH_ADDED", MORE_DIG);

/** A framed packet with its random fence and canary named in their place: the bytes the AI reads, as one hash. */
function packetHash(packet: PromptPacket): string {
  const frame = readPromptFrame({ messages: packet.messages.slice(0, 2) });
  const text = JSON.stringify(packet.messages).split(frame.fence).join("<FENCE>").split(frame.canary).join("<CANARY>");
  return createHash("sha256").update(text, "utf8").digest("hex");
}
const hashOf = (value: unknown): string => createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");

/** What the tree's runner is handed about the root: today's input, plus what Task 8 adds when a test gives it. */
type AnswerInputExtra = Partial<Omit<InvestigationCloseInput, "input" | "free" | "questionLine">>;
type Sent = Readonly<{ request: ProviderCallRequest; content: string }>;

/**
 * A tree in memory for one '+ N more' dig under the question (main-answer-path-added.test.ts's, cut down). `sent`: every call each
 * member was asked and what it answered, in order; `book`: a replay book the tree's runner reads (a copy run again).
 */
function treeOf(input: Readonly<{ extra?: AnswerInputExtra; vendors?: ReturnType<typeof team>; stored?: readonly MainAnswerUpdateRead[];
  book?: ReturnType<typeof createReplayBook> }> = {}) {
  const recorded: MainAnswerUpdateRecord[] = [];
  const sealed: Array<Readonly<{ rootRunId: string; updateId: string; content: MainAnswerContent }>> = [];
  const logged: Array<Readonly<{ event: string; detail: unknown }>> = [];
  const sent: Sent[] = [];
  const vendors = input.vendors ?? team();
  const recording = (provider: { call: (request: ProviderCallRequest) => Promise<ProviderCallResult> }) => ({
    call: async (request: ProviderCallRequest) => {
      const result = await provider.call(request);
      sent.push(Object.freeze({ request, content: result.content }));
      return result;
    }
  });
  const readOf = (record: MainAnswerUpdateRecord, at: number): MainAnswerUpdateRead => ({ update_id: record.updateId, answer_seq: at + 1,
    based_on_update_id: record.basedOnUpdateId, trigger_kind: record.triggerKind, trigger_id: record.triggerId, trigger_run_id: record.triggerRunId,
    paid_by_owner_ref: record.paidByOwnerRef, outcome: record.outcome, failure_code: record.failureCode, recorded_at: AT,
    content: record.content?.envelope ?? null });
  const refused = (what: string) => async (): Promise<never> => { throw new Error(`test: ${what} is not read here`); };
  const ports: TreeUpdatePorts = {
    tree: {
      takeTurn: refused("takeTurn"), readTurn: refused("readTurn"), record: refused("record"), readLine: async () => [],
      readClimbNext: async () => null,
      recordMainAnswer: async (record: MainAnswerUpdateRecord) => {
        if (recorded.some((entry) => entry.triggerKind === record.triggerKind && entry.triggerId === record.triggerId)) {
          return Object.freeze({ outcome: "ALREADY" as const, answerSeq: 1 });
        }
        recorded.push(record);
        return Object.freeze({ outcome: "RECORDED" as const, answerSeq: recorded.length });
      },
      readMainAnswers: async () => [...(input.stored ?? []), ...recorded.map(readOf)],
      markDigSettled: async () => undefined
    },
    digOf: async () => null,
    ownRewriteOf: async () => null,
    parentPathOf: refused("parentPathOf"),
    childOf: refused("childOf"),
    sealUpdate: refused("sealUpdate"),
    sealMainAnswer: async (rootRunId: string, updateId: string, content: MainAnswerContent): Promise<WebSealed> => {
      sealed.push(Object.freeze({ rootRunId, updateId, content }));
      return Object.freeze({ envelope: { sealed: updateId } as never, attestation: Buffer.from("made-up") });
    },
    openMainAnswer: async () => ["The answer before."],
    answerInputOf: async (_rootRunId, earlier) => Object.freeze({ input: investigationInput({ earlier }), free: false, questionLine: QUESTION,
      result: null, resultBasis: null, ...(input.extra ?? {}) }),
    payerOf: async () => "owner-ref",
    answerSpentMicros: async () => 0,
    addedPathOf: async (runId: string) => (runId === MORE_DIG ? Object.freeze({ rootRunId: ROOT, positionRef: "more-kp07", free: false }) : null),
    ...(input.book === undefined ? {} : { replayBookOf: async () => input.book! })
  };
  const settings: TreeUpdateSettings = {
    ports, writerRoleRef: "ref-haiku", checkerRoleRef: "ref-glm",
    roles: Object.freeze({
      resolveProvider: (roleRef: string) => roleRef === "ref-haiku" ? { provider: recording(vendors.haiku.provider), providerRef: "ref-haiku" }
        : roleRef === "ref-glm" ? { provider: recording(vendors.glm.provider), providerRef: "ref-glm" } : null,
      backupCandidates: [], backupMakers: []
    }),
    log: (event, detail) => { logged.push(Object.freeze({ event, detail })); }
  };
  return { settings, recorded, sealed, logged, vendors, sent };
}

/* ----------------------------------------------------------------- no result: today's bytes (decision 9) */

describe("Task 8: a debate with no result keeps today's bytes", () => {
  // Captured on ea1a7085a, before Task 8 changed anything.
  const TODAY_UPDATE_WRITER = ["ead1bc02b7593d4572b1730a3811399b8a2e0b02d82aead7ba4f00f470419498"];
  const TODAY_UPDATE_CHECK = ["9a995bd168a8f3244f7274d1f2eaf2248da7c2d93228c19ae60bcf8956fd55e6"];
  const TODAY_UPDATE_SEALED = "5b3c87335ec7130d59b91c1f16f22b72cd84c11ed27cc47c1e44dff2568f4c3b";
  const TODAY_REPORT_WRITER = ["56c056ace8a84ef80bf45d5a77f5f826f49a571b516c8f221f3446edcc230a04",
    "ef187533afd815bcb2d4e80effd250d1423d6a2980eb8a3196717208bc097a48"];
  const TODAY_REPORT_CHECK = ["e1d979f2cf536bf67a72a09989f59c184be2a7a34653ddd0c5304140e1c9c6dd",
    "e0005d01285870fb8477feea40766395562d3511d9d663cf1af1d284073fec3f"];
  const TODAY_REPORT_STORED = "94315eca191e369ab276c151ab798f82876e4bef5ac1b0923c6b19f95fac28e1";

  it("the update after a dig: the writer's and the check's packets and the sealed version, byte for byte as before; no result call", async () => {
    const tree = treeOf();
    expect(await advanceTree(tree.settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    expect({ writer: tree.vendors.haiku.requests.map((request) => packetHash(request.packet)),
      check: tree.vendors.glm.requests.map((request) => packetHash(request.packet)), sealed: hashOf(tree.sealed) })
      .toEqual({ writer: TODAY_UPDATE_WRITER, check: TODAY_UPDATE_CHECK, sealed: TODAY_UPDATE_SEALED });
    expect(tree.sent.map((call) => call.request.callSiteKey)).toEqual(["ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"]);
  });

  it("the final report: the writers' and the checks' packets and the stored content, byte for byte as before", async () => {
    const store = memoryReports();
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("RECORDED");
    expect({ writer: vendors.haiku.requests.map((request) => packetHash(request.packet)),
      check: vendors.glm.requests.map((request) => packetHash(request.packet)), stored: hashOf([...store.contents.values()]) })
      .toEqual({ writer: TODAY_REPORT_WRITER, check: TODAY_REPORT_CHECK, stored: TODAY_REPORT_STORED });
  });
});

/* ----------------------------------------------------------------- a root with a result: the rebuild after a dig */

const PANETTONE_PAGE = Object.freeze({ title: "Panettone at home", site: "bake.example.org", link: "https://bake.example.org/panettone" });
const FERRY_PAGE = Object.freeze({ title: "Ferry ridership 2025", site: "city.example.org", link: "https://city.example.org/ferry-ridership" });

/** The result the root served before this dig: one part, one page it built on. */
function earlierResult(over: Partial<DebateResult> = {}): DebateResult {
  return DebateResultSchema.parse({ parts: [{ heading: null, lines: ["Plan the pier for rush hour only."] }], still_argued: [], not_argued: [],
    testing_changed: "A tester found a missing step; it was added.", unargued_amount_lines: [], builds_on: [PANETTONE_PAGE], harm: false, ...over });
}
const BASIS = Object.freeze({ brief: "A plan the council can vote on.", settled: Object.freeze([Object.freeze({ ref: PATH_YES, settled: "Rush hour needs a second pier." })]),
  roots: Object.freeze([] as string[]) });

/** The rebuild's reply: the result again, resting on the dossier's first source (W1, the city's ridership page). */
const REBUILT = JSON.stringify({ parts: [{ heading: "The plan", lines: ["Build the second pier for the 8:00 rush hour.", "Leave winter service as it is."] }],
  not_argued: ["The pier's cost."], still_argued: [], rests_on: ["A1", "W1"] });
const REPAIRED = JSON.stringify({ parts: [{ heading: "The plan", lines: ["Build the second pier for the 8:00 rush hour.", "Review winter service in a year."] }],
  not_argued: ["The pier's cost."], still_argued: [], rests_on: ["W1"], testing_changed: "The plan now says when winter service is looked at again." });
const RESULT_OBJECTION = JSON.stringify({ satisfied: false, problem: "The result leaves winter service with no review.", part: "result" });

/** Haiku writes as the world's default, and answers the rebuild and its repair as given. */
function writing(build: () => string = () => REBUILT, repair: () => string = () => REPAIRED): Script {
  return (packet) => {
    const contract = contractOf(packet);
    if (contract === "result.build.v1") return build();
    if (contract === "result.repair.v1") return repair();
    return contract.startsWith("report.story") ? fittingStory(packet) : contract.startsWith("answer-update.") ? fittingUpdate() : fittingAnswer();
  };
}
const resultTree = (over: Readonly<{ result?: DebateResult; build?: () => string; glm?: Script; book?: ReturnType<typeof createReplayBook>;
  vendors?: ReturnType<typeof team>; basis?: typeof BASIS }> = {}) =>
  treeOf({ extra: { result: over.result ?? earlierResult(), resultBasis: over.basis ?? BASIS },
    vendors: over.vendors ?? team({ haiku: writing(over.build), ...(over.glm === undefined ? {} : { glm: over.glm }) }),
    ...(over.book === undefined ? {} : { book: over.book }) });
const callOf = (tree: ReturnType<typeof treeOf>, key: string) => tree.sent.find((call) => call.request.callSiteKey === key);

describe("Task 8: a dig on a root with a result builds the result again", () => {
  it("one call at ANSWER_UPDATE:RESULT:1 on the dig's run, the story lane, the update's own subject: result.build.v1 over the update's dossier, wanted and settled, no pages", async () => {
    const tree = resultTree();
    expect(await advanceTree(tree.settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    expect(tree.sent.map((call) => call.request.callSiteKey)).toEqual(["ANSWER_UPDATE:RESULT:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"]);
    const rebuild = callOf(tree, "ANSWER_UPDATE:RESULT:1")!.request;
    expect([rebuild.runId, rebuild.lane, rebuild.subjectItemId, rebuild.role, rebuild.providerRef, contractOf(rebuild.packet)])
      .toEqual([MORE_DIG, "story", mainAnswerSubjectOf(UPDATE_ID), "SYNTHESIZER", "ref-haiku", "result.build.v1"]);
    const fields = fieldsOf(rebuild.packet);
    expect(fields.has("pages")).toBe(false);
    expect(fields.has(ANSWER_RESULT_FIELD)).toBe(false);
    expect(fields.get("wanted")).toBe(BASIS.brief);
    expect(JSON.parse(fields.get("settled")!)).toEqual([{ ref: "A1", settled: "Rush hour needs a second pier." }]);
    // The update's own dossier fields lead it, as they lead the update's writer.
    const writer = callOf(tree, "ANSWER_UPDATE:ANSWER:1")!.request;
    const names = [...fieldsOf(rebuild.packet).keys()];
    expect([...fieldsOf(writer.packet).keys()].slice(0, names.indexOf("wanted"))).toEqual(names.slice(0, names.indexOf("wanted")));
  });

  it("the update is asked told of the rebuilt result (answer-update.*.result.v1), checked by answer-update-check.result.v1, and the version holds it", async () => {
    const tree = resultTree();
    await advanceTree(tree.settings, MORE_DIG);
    const writer = callOf(tree, "ANSWER_UPDATE:ANSWER:1")!.request;
    expect(contractOf(writer.packet)).toMatch(/^answer-update\.(?:follow-ups\.)?result\.v1$/u);
    expect(contractOf(callOf(tree, "ANSWER_UPDATE:ANSWER_CHECK:1")!.request.packet)).toBe("answer-update-check.result.v1");
    const stored = tree.sealed[0]!.content.result!;
    expect(stored.parts).toEqual([{ heading: "The plan", lines: ["Build the second pier for the 8:00 rush hour.", "Leave winter service as it is."] }]);
    expect(fieldsOf(writer.packet).get(ANSWER_RESULT_FIELD)).toBe(debateResultText(stored));
    // Decision 12: the first result's page first, then the rebuild's own; harm is the earlier result's; no testers after a dig.
    expect(stored.builds_on).toEqual([PANETTONE_PAGE, FERRY_PAGE]);
    expect([stored.harm, stored.testing_changed]).toEqual([false, null]);
    // Decision 7: 8 is the rush hour the material never names; 00 neither.
    expect(stored.unargued_amount_lines).toEqual(["Build the second pier for the 8:00 rush hour."]);
    expect(tree.sent.some((call) => call.request.callSiteKey.startsWith("RESULT:"))).toBe(false);
  });

  it("decision 12: a page both results name is listed once; twelve earlier pages and one new keep the earlier twelve", async () => {
    const same = resultTree({ result: earlierResult({ builds_on: [FERRY_PAGE] }) });
    await advanceTree(same.settings, MORE_DIG);
    expect(same.sealed[0]!.content.result!.builds_on).toEqual([FERRY_PAGE]);
    const twelve = Array.from({ length: 12 }, (_, at) => Object.freeze({ title: `Page ${String(at + 1)}`, site: `site${String(at + 1)}.example.org`, link: null }));
    const full = resultTree({ result: earlierResult({ builds_on: twelve }) });
    await advanceTree(full.settings, MORE_DIG);
    expect(full.sealed[0]!.content.result!.builds_on).toEqual(twelve);
    // Own knowledge before, a page now: the page.
    const own = resultTree({ result: earlierResult({ builds_on: null }) });
    await advanceTree(own.settings, MORE_DIG);
    expect(own.sealed[0]!.content.result!.builds_on).toEqual([FERRY_PAGE]);
  });

  it("a rebuild refused: the version has no result, and the update was told of the earlier one", async () => {
    const tree = resultTree({ build: () => "not a result" });
    expect(await advanceTree(tree.settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    expect(tree.sealed[0]!.content.result).toBeUndefined();
    expect("result" in tree.sealed[0]!.content).toBe(false);
    const writer = callOf(tree, "ANSWER_UPDATE:ANSWER:1")!.request;
    expect(fieldsOf(writer.packet).get(ANSWER_RESULT_FIELD)).toBe(debateResultText(earlierResult()));
    expect(tree.recorded[0]!.outcome).toBe("READY");
  });

  it("the check names the result: one repair at ANSWER_UPDATE:RESULT_REPAIR:1 through the update's own send, and the version holds the repaired result", async () => {
    let checks = 0;
    const tree = resultTree({ glm: (packet) => { checks += 1; return checks === 1 ? RESULT_OBJECTION : satisfiedCheck(packet, checks); } });
    await advanceTree(tree.settings, MORE_DIG);
    expect(tree.sent.map((call) => call.request.callSiteKey))
      .toEqual(["ANSWER_UPDATE:RESULT:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1", "ANSWER_UPDATE:RESULT_REPAIR:1"]);
    const repair = callOf(tree, "ANSWER_UPDATE:RESULT_REPAIR:1")!.request;
    expect([repair.runId, repair.lane, repair.subjectItemId, repair.role, repair.providerRef, contractOf(repair.packet)])
      .toEqual([MORE_DIG, "story", mainAnswerSubjectOf(UPDATE_ID), "SYNTHESIZER", "ref-haiku", "result.repair.v1"]);
    expect(JSON.parse(fieldsOf(repair.packet).get("findings")!)).toEqual([{ found: "The result leaves winter service with no review.", why: null, fix: null }]);
    const stored = tree.sealed[0]!.content.result!;
    expect(stored.parts[0]!.lines).toEqual(["Build the second pier for the 8:00 rush hour.", "Review winter service in a year."]);
    expect(stored.testing_changed).toBe("The plan now says when winter service is looked at again.");
    expect(stored.builds_on).toEqual([PANETTONE_PAGE, FERRY_PAGE]);
  });

  it("a copy run again replays the rebuild (and the repair) from the record: nothing is bought twice, the same result is stored", async () => {
    let checks = 0;
    const objecting: Script = (packet) => { checks += 1; return checks === 1 ? RESULT_OBJECTION : satisfiedCheck(packet, checks); };
    const first = resultTree({ glm: objecting });
    await advanceTree(first.settings, MORE_DIG);
    expect(first.sent.map((call) => call.request.callSiteKey)).toEqual(["ANSWER_UPDATE:RESULT:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1",
      "ANSWER_UPDATE:RESULT_REPAIR:1"]);
    const attempts = (keys: readonly string[]): RecordedAttempt[] => first.sent.filter((call) => keys.includes(call.request.callSiteKey))
      .map((call, at) => ({ callSiteKey: call.request.callSiteKey, actorRef: call.request.providerRef, outcome: "OK", ledgerEntryRef: `ledger-${String(at)}`,
        rawArtifactRef: `artifact-${String(at)}`, thinkingLevel: null, promptFingerprint: canonicalPromptFingerprint(call.request.packet.messages),
        artifact: { rawText: JSON.stringify({ id: "x", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          choices: [{ message: { content: call.content }, finish_reason: "stop" }] }), provider: "openai-compatible-http", modelId: "m", maker: "x",
        modelVersion: "1", thinkingTokens: null, attempt: 1 } }));
    // The copy stopped right after the rebuild: only the update's own calls are made again.
    const book = createReplayBook({ calls: recordedCalls(attempts(["ANSWER_UPDATE:RESULT:1"])), earlierNodes: [] });
    const again = resultTree({ book });
    await advanceTree(again.settings, MORE_DIG);
    expect(again.vendors.haiku.requests.map((request) => request.callSiteKey)).toEqual(["ANSWER_UPDATE:ANSWER:1"]);
    expect(book.pending).toBe(0);
    // Every call answered before: none is sent, and the version is the first copy's.
    const whole = createReplayBook({ calls: recordedCalls(attempts(first.sent.map((call) => call.request.callSiteKey))), earlierNodes: [] });
    const replayed = resultTree({ book: whole, glm: () => { throw new Error("test: the check is replayed"); } });
    await advanceTree(replayed.settings, MORE_DIG);
    expect([replayed.vendors.haiku.requests, replayed.vendors.glm.requests]).toEqual([[], []]);
    expect(replayed.sealed[0]!.content.result).toEqual(first.sealed[0]!.content.result);
    expect(replayed.sealed[0]!.content.result?.testing_changed).toBe("The plan now says when winter service is looked at again.");
  });

  // Integration step 4 (the one-company runner joined): a dig run on the AIs of one company (its own receipt, `oneCompanyOf`) rebuilds
  // and repairs the result with that company's writer, its update is checked by the company's checker, and no AI of another company is
  // asked, though the runner's fixed writer and checker (Haiku, GLM) are configured.
  it("a dig on one company: the rebuild, the update, its check and the result's repair go to the company's two models only", async () => {
    let checks = 0;
    const vendors = team({ deepseek: writing(),
      deepseekReplaced: (packet) => { checks += 1; return checks === 1 ? RESULT_OBJECTION : satisfiedCheck(packet, checks); } });
    const tree = resultTree({ vendors });
    const member = (provider: { call: (request: ProviderCallRequest) => Promise<ProviderCallResult> }, providerRef: string) =>
      Object.freeze({ provider, providerRef, maker: "DeepSeek" });
    const writer = member(vendors.deepseek!.provider, "ref-deepseek");
    const checker = member(vendors.deepseekReplaced!.provider, "ref-deepseek-replaced");
    const asked: string[] = [];
    const settings: TreeUpdateSettings = { ...tree.settings, roles: Object.freeze({ ...tree.settings.roles,
      oneCompanyOf: async (runId: string) => { asked.push(runId); return Object.freeze({ writer, checker, members: Object.freeze([writer, checker]) }); } }) };
    expect(await advanceTree(settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    expect(new Set(asked)).toEqual(new Set([MORE_DIG]));
    expect([vendors.haiku.requests, vendors.glm.requests]).toEqual([[], []]);
    expect(vendors.deepseek!.requests.map((request) => [request.callSiteKey, request.providerRef])).toEqual([
      ["ANSWER_UPDATE:RESULT:1", "ref-deepseek"], ["ANSWER_UPDATE:ANSWER:1", "ref-deepseek"], ["ANSWER_UPDATE:RESULT_REPAIR:1", "ref-deepseek"]]);
    expect(vendors.deepseekReplaced!.requests.map((request) => [request.callSiteKey, request.providerRef]))
      .toEqual([["ANSWER_UPDATE:ANSWER_CHECK:1", "ref-deepseek-replaced"]]);
    const stored = tree.sealed[0]!.content.result!;
    expect(stored.parts[0]!.lines).toEqual(["Build the second pier for the 8:00 rush hour.", "Review winter service in a year."]);
    expect(stored.testing_changed).toBe("The plan now says when winter service is looked at again.");
    // No tester after a dig, on one company as on several.
    expect([...vendors.deepseek!.requests, ...vendors.deepseekReplaced!.requests].some((request) => request.callSiteKey.includes("TEST"))).toBe(false);
  });

  // Task 8 review, fix 4 (decision 7): the roots' own statements are a source of the rebuild's amounts check, as of the first build's.
  it("an amount argued only in a root's statement is not listed as unargued after the rebuild", async () => {
    const tree = resultTree({ basis: { ...BASIS, roots: Object.freeze(["Ferries leave at 8:00 and need room."]) } });
    await advanceTree(tree.settings, MORE_DIG);
    expect(tree.sealed[0]!.content.result!.unargued_amount_lines).toEqual([]);
    // Without that root, the same line is listed (the test above).
  });

  // Final review B-M1: an amount the first build took from a page (the root's pack extracts, which the update's material does not hold)
  // stays argued when the rebuild writes it again; an amount the earlier result already listed as unargued stays listed.
  it("an amount the earlier result had argued (from a page the update does not hold) is not listed again after the rebuild", async () => {
    const argued = resultTree({ result: earlierResult({ parts: [{ heading: null, lines: ["Build the second pier for the 8:00 rush hour."] }] }) });
    await advanceTree(argued.settings, MORE_DIG);
    expect(argued.sealed[0]!.content.result!.unargued_amount_lines).toEqual([]);
    const listed = resultTree({ result: earlierResult({ parts: [{ heading: null, lines: ["Build the second pier for the 8:00 rush hour."] }],
      unargued_amount_lines: ["Build the second pier for the 8:00 rush hour."] }) });
    await advanceTree(listed.settings, MORE_DIG);
    expect(listed.sealed[0]!.content.result!.unargued_amount_lines).toEqual(["Build the second pier for the 8:00 rush hour."]);
  });

  // Task 8 review, fix 6.
  it("the check names the result but the rebuild failed: no repair call, the version has no result, the update is READY", async () => {
    let checks = 0;
    const tree = resultTree({ build: () => "not a result",
      glm: (packet) => { checks += 1; return checks === 1 ? RESULT_OBJECTION : satisfiedCheck(packet, checks); } });
    expect(await advanceTree(tree.settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    expect(tree.sent.map((call) => call.request.callSiteKey)).toEqual(["ANSWER_UPDATE:RESULT:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"]);
    expect("result" in tree.sealed[0]!.content).toBe(false);
    expect(tree.recorded[0]!.outcome).toBe("READY");
  });

  it("a rebuilt result too large for the row is dropped before the writer: the update is told of the earlier one, and the version holds none", async () => {
    const line = (part: number, at: number) => `Part ${String(part + 1)}, step ${String(at + 1)}: ` + "walk the pier from end to end and note what you see. ".repeat(7);
    const huge = JSON.stringify({ parts: Array.from({ length: 12 }, (_, part) => ({ heading: `Part ${String(part + 1)}`,
      lines: Array.from({ length: 60 }, (_, at) => line(part, at).trim().slice(0, 400)) })), not_argued: [], still_argued: [], rests_on: ["A1"] });
    const tree = resultTree({ build: () => huge });
    expect(await advanceTree(tree.settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    expect(tree.logged.map((entry) => entry.event)).toContain("RESULT_REBUILD_TOO_LARGE");
    expect(fieldsOf(callOf(tree, "ANSWER_UPDATE:ANSWER:1")!.request.packet).get(ANSWER_RESULT_FIELD)).toBe(debateResultText(earlierResult()));
    expect("result" in tree.sealed[0]!.content).toBe(false);
    expect(tree.recorded[0]!.outcome).toBe("READY");
  });

  it("a version written before this change (no result member) is served as before, and one with a result serves the same answer", () => {
    const row = (seq: number): MainAnswerUpdateRead => ({ update_id: `00000000-0000-4000-8000-00000000000${String(seq)}`, answer_seq: seq,
      based_on_update_id: null, trigger_kind: "PATH_ADDED", trigger_id: MORE_DIG, trigger_run_id: MORE_DIG, paid_by_owner_ref: null, outcome: "READY",
      failure_code: null, recorded_at: AT, content: null });
    const plain = { v: 1, segments: ["The answer."], position_ref: "more-kp07", trigger: "PATH_ADDED" };
    const served = serveMainAnswer([{ row: row(1), opened: plain }, { row: row(2), opened: { ...plain, result: earlierResult() } }], false);
    expect(served?.history.map((entry) => entry.segments)).toEqual([[{ text: "The answer." }], [{ text: "The answer." }]]);
  });
});

/* ----------------------------------------------------------------- the report keeps the result it was written over (decision 10) */

describe("Task 8: the final report of a result debate", () => {
  it("its answer is asked told of the result (report.answer.*.result.v1) and checked by today's report.answer-check.v5 over today's material", async () => {
    const store = memoryReports();
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors, result: earlierResult() }), closingOf())).toBe("RECORDED");
    const writer = vendors.haiku.requests.find((request) => request.callSiteKey === "INVESTIGATION_REPORT:ANSWER:1")!;
    expect(contractOf(writer.packet)).toMatch(/^report\.answer\.(?:follow-ups\.)?result\.v1$/u);
    expect(fieldsOf(writer.packet).get(ANSWER_RESULT_FIELD)).toBe(debateResultText(earlierResult()));
    const check = vendors.glm.requests.find((request) => request.callSiteKey === "INVESTIGATION_REPORT:ANSWER_CHECK:1")!;
    expect(contractOf(check.packet)).toBe("report.answer-check.v5");
    expect(fieldsOf(check.packet).has(ANSWER_RESULT_FIELD)).toBe(false);
    // The story is told as today: no result in its material.
    const story = vendors.haiku.requests.find((request) => request.callSiteKey === "INVESTIGATION_REPORT:STORY:1")!;
    expect(fieldsOf(story.packet).has(ANSWER_RESULT_FIELD)).toBe(false);
  });

  // Task 8 review, fix 6, as the final review's C-I1 moved it: a report too large for its row is shortened, and the result it was written
  // over is never what is cut, for it is kept beside the report, never in what is shortened.
  it("fittedReportContent shrinks the report; the result it was told of is kept whole beside it", async () => {
    const paths = Array.from({ length: 300 }, (_, at) => ({ line: `Path ${String(at)}`, summary: null, fate: "HELD_UP" as const, level: at % 5,
      points: [{ text: "p".repeat(3000), trust: "SURE" as const, side: "for" as const, sources: [] }],
      dig: { picks: ["what"], own_words: [], view: null, changed: ["c".repeat(500)] } }));
    const content: InvestigationReportContent = { v: 1, answer: { segments: ["A."] }, story: null, sources: [], paths, shortened: false };
    const fitted = fittedReportContent(content);
    expect(fitted.shortened).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(fitted), "utf8")).toBeLessThanOrEqual(700 * 1024);
    expect(fittedReportContent(content, 50 * 1024)).not.toHaveProperty("result");
    const store = memoryReports();
    await closeInvestigation(settingsOver({ store, vendors: team(), result: earlierResult() }), closingOf());
    expect([...store.results.values()]).toEqual([earlierResult()]);
  });

  // Final review C-I1: the release before (835a6d892) reads a report's content strictly, so the result is never in it.
  it("the version keeps that result beside its content, which the release before reads; the page's copy of a public report never holds it", async () => {
    const store = memoryReports();
    await closeInvestigation(settingsOver({ store, vendors: team(), result: earlierResult() }), closingOf());
    const [reportId] = [...store.contents.keys()];
    const content = store.contents.get(reportId!) as Record<string, unknown>;
    expect(content).not.toHaveProperty("result");
    expect(wayBack.InvestigationReportContentSchema.safeParse(content).success).toBe(true);
    expect(store.results.get(reportId!)).toEqual(earlierResult());
    expect(Object.isFrozen(store.results.get(reportId!))).toBe(true);
    expect(publicReportCopyOf(content)).not.toHaveProperty("result");
    // A debate with no result keeps none.
    const plain = memoryReports();
    await closeInvestigation(settingsOver({ store: plain, vendors: team() }), closingOf());
    expect(plain.results.size).toBe(0);
  });

  it("a result that could not be kept costs the version its result, never the report", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const settings = { ...settingsOver({ store, vendors: team(), result: earlierResult(), logged }),
      recordReportResult: async () => { throw new Error("test: the part's write fails"); } };
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(store.records).toHaveLength(1);
    expect(logged.map((entry) => entry.event)).toContain("INVESTIGATION_REPORT_RESULT_NOT_KEPT");
  });

  // Final review, completion round: a copy that stored the report but not its result (it stopped, or the write failed) is made whole by
  // the next run of the same closing (the report ALREADY stored); a run after that writes nothing more and logs nothing.
  it("a run again after the result was not kept keeps it then, once; the report stays the first copy's", async () => {
    const store = memoryReports();
    const failing = { ...settingsOver({ store, vendors: team(), result: earlierResult() }),
      recordReportResult: async () => { throw new Error("test: the copy stops before the part"); } };
    expect(await closeInvestigation(failing, closingOf())).toBe("RECORDED");
    expect(store.results.size).toBe(0);
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    let writes = 0;
    const again = settingsOver({ store, vendors: team(), result: earlierResult(), logged });
    const counted = { ...again, recordReportResult: async (root: string, reportId: string, result: DebateResult) => {
      writes += 1;
      return await again.recordReportResult!(root, reportId, result);
    } };
    expect(await closeInvestigation(counted, closingOf())).toBe("ALREADY");
    expect(store.records).toHaveLength(1);
    expect([...store.results.entries()]).toEqual([[store.records[0]!.reportId, earlierResult()]]);
    expect(await closeInvestigation(counted, closingOf())).toBe("ALREADY");
    expect(writes).toBe(2);
    expect(store.results.size).toBe(1);
    expect(logged.map((entry) => entry.event)).not.toContain("INVESTIGATION_REPORT_RESULT_NOT_KEPT");
  });
});

describe("Task 8: the owner's report read serves the result each version was written over", () => {
  const RUN = "c1000000-0000-4000-8000-000000000001";
  const ids = ["c4000000-0000-4000-8000-000000000004", "c5000000-0000-4000-8000-000000000005", "c6000000-0000-4000-8000-000000000006"];
  const contentOf = () => ({ v: 1, answer: { segments: ["Plan the pier for rush hour."] }, story: null, sources: [], shortened: false });
  const portsOf = (results: readonly unknown[]): InvestigationReportPorts => ({
    reports: {
      read: async () => ({ investigation: { investigation_id: "c2000000-0000-4000-8000-000000000002", root_run_id: RUN, state: "closed", members: [],
        closings: results.map((_, at) => ({ report_version: at + 1, closed_at: "2026-12-10T10:00:00Z", reopened_at: null })) },
        reports: results.map((_, at) => ({ report_version: at + 1, report_id: ids[at]!, outcome: "READY", story_outcome: "READY", failure_code: null,
          recorded_at: "2026-12-10T10:10:00Z", content: { sealed: ids[at]! } })), waiting: 0 }) as never
    },
    investigations: {} as never,
    owns: async () => true,
    openRootContent: async () => results.map(contentOf),
    // Final review C-I1: kept beside each report by its id (the store hands them back lower-case), never in its content.
    readReportResults: async () => new Map(results.flatMap((result, at) => (result === undefined ? [] : [[ids[at]!, result as DebateResult] as const])))
  });

  it("a version with a result serves it; one written before (none) and one whose result does not read are served without, never FAILED", async () => {
    const read = await readInvestigationReports({ ownerRef: "c3000000-0000-4000-8000-000000000003", runId: RUN },
      portsOf([earlierResult(), undefined, { parts: "not a result" }]));
    expect(read!.versions.map((version) => version.state)).toEqual(["READY", "READY", "READY"]);
    expect(read!.versions[0]).toMatchObject({ result: earlierResult() });
    expect(read!.versions[1]).not.toHaveProperty("result");
    expect(read!.versions[2]).not.toHaveProperty("result");
    expect(InvestigationReportsSchema.parse(read)).toEqual(read);
  });

  it("a read of the kept results that fails serves every version without one, never FAILED", async () => {
    const ports = { ...portsOf([earlierResult()]), readReportResults: async () => { throw new Error("test: the parts do not read"); } };
    const read = await readInvestigationReports({ ownerRef: "c3000000-0000-4000-8000-000000000003", runId: RUN }, ports);
    expect(read!.versions.map((version) => version.state)).toEqual(["READY"]);
    expect(read!.versions[0]).not.toHaveProperty("result");
  });
});

/* ----------------------------------------------------------------- the two new calls: sites, steps, estimate, cost words */

describe("Task 8: the rebuild's and its repair's call sites", () => {
  it("ANSWER_UPDATE:RESULT:1 and ANSWER_UPDATE:RESULT_REPAIR:1 write (SYNTHESIZER), round 1 only, and only under the update's prefix", () => {
    expect([answerUpdateCallSiteKey("RESULT", 1), answerUpdateCallSiteKey("RESULT_REPAIR", 1)]).toEqual(["ANSWER_UPDATE:RESULT:1", "ANSWER_UPDATE:RESULT_REPAIR:1"]);
    expect([answerUpdateCallSiteRole("ANSWER_UPDATE:RESULT:1"), answerUpdateCallSiteRole("ANSWER_UPDATE:RESULT_REPAIR:1")]).toEqual(["SYNTHESIZER", "SYNTHESIZER"]);
    expect(answerUpdateCallSiteRole("ANSWER_UPDATE:RESULT:2")).toBeNull();
    expect(answerUpdateCallSiteRole("ANSWER_UPDATE:RESULT_REPAIR:2")).toBeNull();
    expect(answerUpdateCallSiteRole("ANSWER_UPDATE:ANSWER_CHECK:2")).toBe("EVALUATOR");
    expect(() => answerUpdateCallSiteKey("RESULT", 2)).toThrow();
    expect(() => investigationReportCallSiteKey("RESULT", 1)).toThrow();
    expect(() => publicReportCallSiteKey("RESULT_REPAIR", 1)).toThrow();
    expect([INVESTIGATION_REPORT_THINKING_STEPS.RESULT, INVESTIGATION_REPORT_THINKING_STEPS.RESULT_REPAIR]).toEqual(["answer_writer", "answer_writer"]);
  });

  it("both run at the owner's answer-writer thinking step, on the story lane", () => {
    expect(previewThinkingStepOf({ callSiteKey: "ANSWER_UPDATE:RESULT:1", lane: "story" })).toBe("answer_writer");
    expect(previewThinkingStepOf({ callSiteKey: "ANSWER_UPDATE:RESULT_REPAIR:1", lane: "story" })).toBe("answer_writer");
  });

  it("the estimate: a dig of a result debate plans the rebuild once; the repair is left to the high figure; both have plain cost words", () => {
    const shape = Object.freeze({ plan: "plus", depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths: 1, pathsSource: "DIG_PICKS",
      runListWriters: 0, graders: 1, pointsPerPath: 2, deeperTopPoints: 1, gapRounds: 0, closeCallExtraGraders: 0, scrutinyRoundsPerPoint: 0,
      scrutinyPointsPerDebate: 0, scrutinyLeverageMin: 0.5, scrutinyWeakBelow: 0.5, answerWords: 300, writerBound: 4_096, mapMergeBound: 4_096 }) as DebateShapeV2Input;
    const dig = (over: Partial<PlannedDebate> = {}): PlannedDebate => Object.freeze({ shape, depth: 1, panelModels: ["ai-one", "ai-two"], comparingJudges: 0,
      investigations: 0, web: null, origin: "DIG" as const, digLevel: 1, ...over });
    const kinds = (debate: PlannedDebate) => Object.fromEntries(plannedCallsOfPathDebate(debate).map((call) => [call.kind, call.calls]));
    expect(kinds(dig({ resultUpdate: true }))["ANSWER_UPDATE:RESULT"]).toBe(1);
    expect(kinds(dig())["ANSWER_UPDATE:RESULT"]).toBeUndefined();
    expect(kinds(dig({ resultUpdate: true }))["ANSWER_UPDATE:RESULT_REPAIR"]).toBeUndefined();
    expect(callSiteFamily("ANSWER_UPDATE:RESULT:1")).toBe("ANSWER_UPDATE:RESULT");
    expect(callSiteFamily("ANSWER_UPDATE:RESULT_REPAIR:1")).toBe("ANSWER_UPDATE:RESULT_REPAIR");
    expect(EXPECTED_PLAN_FAMILIES["ANSWER_UPDATE:RESULT"]).toEqual({ counted: "ANSWER_UPDATE:RESULT" });
    expect(EXPECTED_PLAN_FAMILIES["ANSWER_UPDATE:RESULT_REPAIR"]).toHaveProperty("leftOut");
    expect(COST_STEP_WORDS["ANSWER_UPDATE:RESULT"]).toBe("a dig: writing the result you asked for again");
    expect(COST_STEP_WORDS["ANSWER_UPDATE:RESULT_REPAIR"]).toBe("a dig: repairing the result written again");
    expect(COST_STEP_NAMES["ANSWER_UPDATE:RESULT"]).toBe("Dig: result again");
    expect(COST_STEP_NAMES["ANSWER_UPDATE:RESULT_REPAIR"]).toBe("Dig: result repair");
  });
});

