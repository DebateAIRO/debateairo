// tests/unit/result-known-to-writers.test.ts
// Intent first, part 3a, Task 5 (plan decisions 4, 5, 8, 9 and 11): THE ANSWER, ITS CHECK AND THE STORY KNOW THE RESULT. With a result
// the answer's material carries it as one field (`result`, right after the dossier's shared fields) for the writer and the check, and both
// ask the variant contracts (wordings L and N); the fit counts it. A check that names the part "result" ends the answer's loop as
// satisfied and hands its problem on (`resultObjection`), and the builder then repairs the result ONCE (`repairPathsResult`,
// result.repair.v1, at the key it is given). What testing changed is joined, the first then the second, and always fits. On Free the
// answer's words are lowered by the result's, never under 60. With no result every packet is today's (pinned in paths-main-answer and
// story-paths-v5 by hash). Data made up.
import { describe, expect, it } from "vitest";
import { DEBATE_RESULT_LIMITS, DebateResultSchema, debateResultText, type DebateResult, type PathOutcome } from "@debateai/contract";
import { TypedDomainError, proseWordCount, type PathId } from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, PREVIEW_V2_FINAL_SEATS, ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type PromptPacket,
  type ProviderCallRequest, type ProviderCallResult, type ProviderGateway, type TokenCounter
} from "@debateai/providers";
import {
  ANSWER_UPDATE_CHECK_RESULT_CONTRACT_ID, ANSWER_UPDATE_RESULT_CONTRACT_ID, REPORT_ANSWER_CHECK_RESULT_CONTRACT_ID, REPORT_ANSWER_RESULT_CONTRACT_ID,
  RESULT_REPAIR_CONTRACT_ID, RESULT_REPAIR_TESTING_CHANGED_MAX_CHARS, ResultRepairReplySchema, writeOverallAnswer, type OverallAnswerCall,
  type ReportAnswerDraft, type StoryRoleMaker
} from "@debateai/story";
import { buildInvestigationDossier, investigationReportGuard, type Dossier, type DossierInput } from "../../apps/runner/src/investigation-dossier.js";
import type { PathRewriteQuestion } from "../../apps/runner/src/path-rewrite-material.js";
import { pathsDossierInput, runPathsMainAnswer, type PathsDossierPath } from "../../apps/runner/src/paths-main-answer.js";
import {
  RESULT_FREE_ANSWER_WORDS_FLOOR, answerWordsWithResult, joinTestingChanged, pathsResultMaterial, repairPathsResult, type ResultMaterial
} from "../../apps/runner/src/paths-result.js";
import { fitDossierToTokenLine } from "../../apps/runner/src/token-line.js";

/* ----------------------------------------------------------------- the world */

const RUN = "55555555-5555-4555-8555-555555555555";
const Q = "Give me a panettone recipe I can bake at home this weekend.";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: Q, place: null, time: null, purpose: null, readingLevel: null, language: null });
const HAIKU = Object.freeze({ providerRef: "ref-haiku", model: PREVIEW_V2_FINAL_SEATS.writer, maker: "Anthropic" });
const GLM = Object.freeze({ providerRef: "ref-glm", model: PREVIEW_V2_FINAL_SEATS.checker, maker: "Z.AI" });

const ready = (line: string, settled?: string): PathOutcome => Object.freeze({
  state: "READY", text: { line, summary: `${line} The arguing showed why.`, fate: "HELD_UP" }, what_changed: ["The arguing changed it."], view: null,
  trust: "SURE", rests_on: [], ...(settled === undefined ? {} : { settled })
}) as PathOutcome;
const pathOf = (no: number): PathsDossierPath => Object.freeze({
  pathId: `b${String(no)}` as PathId, rootNodeId: `root-${String(no)}`, title: `Path ${String(no)}`, question: `What does path ${String(no)} ask?`,
  ownWords: [], outcome: ready(`Path ${String(no)} holds up.`, `Path ${String(no)} settled the butter in three stages.`),
  points: [Object.freeze({ id: `n${String(no)}-1`, text: `The dough needs butter in three additions (${String(no)}).`, onId: null, side: "for" as const,
    trust: "SURE", disputed: false })],
  sources: [{ pointId: `n${String(no)}-1`, site: "bakery.example", link: null, title: "Butter in stages", quote: `Add the butter in ${String(no + 2)} stages.`,
    line: null }]
});
const PATHS: readonly PathsDossierPath[] = Object.freeze([pathOf(1), pathOf(2)]);

const RESULT: DebateResult = Object.freeze({
  parts: [{ heading: "Dough", lines: ["Flour: 500 g", "Butter: 180 g, in three stages"] }, { heading: "Steps", lines: ["Rise it for 12 hours."] }],
  still_argued: ["How long the second rise takes"], not_argued: [], testing_changed: null, unargued_amount_lines: [],
  builds_on: [{ title: "Butter in stages", site: "bakery.example", link: null }], harm: false
});
const RESULT_TEXT = debateResultText(RESULT);

const ANSWER: ReportAnswerDraft = Object.freeze({ segments: [{ text: "This version keeps the cold rise the first path settled.", rests_on: ["A1"] }] });
const SATISFIED = JSON.stringify({ satisfied: true, problem: null, part: null });
const RESULT_PROBLEM = "The recipe gives no oven temperature, so the person cannot bake it as it stands.";
const ON_RESULT = JSON.stringify({ satisfied: false, problem: RESULT_PROBLEM, part: "result" });
const ON_SEGMENTS = JSON.stringify({ satisfied: false, problem: "It leaves out that the second path is still open.", part: "segments" });

type Answer = (request: ProviderCallRequest, attempt: number) => string;
const sentOf = async (request: ProviderCallRequest, packet: PromptPacket): Promise<PromptPacket> =>
  request.vendorPacketOf === undefined ? packet : request.vendorPacketOf(packet);
const resultOf = (request: ProviderCallRequest, content: string): ProviderCallResult => ({ rawArtifactRef: `raw:${request.callSiteKey}`,
  ledgerEntryRef: `ledger:${request.callSiteKey}`, content, provider: "openai-compatible-http", model: "unit/model", maker: "unit", modelVersion: "test" });
/** A gateway that answers as `answer` says: a refused reply is sent back once with its repair packet, then refused for good. */
function scripted(answer: Answer) {
  const requests: ProviderCallRequest[] = [];
  const gateway: ProviderGateway = {
    async call(request) {
      requests.push(request);
      let packet = await sentOf(request, request.packet);
      for (let attempt = 1; ; attempt += 1) {
        const content = answer(request, attempt);
        const read = request.classifyContent?.(content, { finishReason: "stop" }) ?? { parseStatus: "PARSED" as const, parseError: null };
        if (read.parseStatus === "PARSED") return resultOf(request, content);
        if (attempt >= 2) throw new ProviderContentUnacceptedError(attempt, read.parseStatus, read.parseError, "raw:refused", "ledger:refused");
        packet = await sentOf(request, request.buildRepairPacket!({ rawText: content, parseStatus: read.parseStatus, parseError: read.parseError,
          failureClass: "CONTENT" }));
      }
    }
  };
  return { gateway, requests };
}
const team = (checker: Answer = () => SATISFIED) =>
  scripted((request, attempt) => (request.role === "SYNTHESIZER" ? JSON.stringify(ANSWER) : checker(request, attempt)));
const frameOf = (packet: PromptPacket) => readPromptFrame({ messages: packet.messages.slice(0, 2) });
const namesOf = (request: ProviderCallRequest): string[] => frameOf(request.packet).fields.map((entry) => entry.name);
const fieldOf = (request: ProviderCallRequest, name: string): string | undefined =>
  frameOf(request.packet).fields.find((entry) => entry.name === name)?.content;

const dossierOf = (input: DossierInput): Dossier => {
  const built = buildInvestigationDossier(input);
  if (built.kind !== "BUILT") throw new Error("the dossier did not fit");
  return built;
};
/** The paths' dossier input with a result's text (null: none). */
const withResult = (text: string | null = RESULT_TEXT): DossierInput =>
  Object.freeze({ ...pathsDossierInput({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 200 }), ...(text === null ? {} : { result: text }) });

function overall(gateway: ProviderGateway, material: Dossier["material"], over: Partial<OverallAnswerCall> = {}): OverallAnswerCall {
  const writer: StoryRoleMaker = Object.freeze({ provider: gateway, providerRef: HAIKU.providerRef });
  const checker: StoryRoleMaker = Object.freeze({ provider: gateway, providerRef: GLM.providerRef });
  return Object.freeze({ runId: RUN, subjectItemId: "paths-main-answer", contractHash: "hash", maxRounds: 2, later: false, writer, checker,
    backupCandidates: [], material, send: (maker: StoryRoleMaker, request: ProviderCallRequest) => maker.provider.call(request),
    guard: investigationReportGuard, log: () => undefined, ...over });
}

/* ----------------------------------------------------------------- the material */

describe("the dossier with a result: one field, after the shared fields, for the writer and the check", () => {
  it("puts `result` right after the dossier's fields in the writer's and the check's material, never in the story's; the shared count stays", () => {
    const today = dossierOf(withResult(null));
    const built = dossierOf(withResult());
    const shared = today.material.sharedFieldCount!;
    expect(built.material.sharedFieldCount).toBe(shared);
    const writer = built.material.answerWriter.map((entry) => entry.name);
    expect(writer).toEqual([...today.material.answerWriter.slice(0, shared).map((entry) => entry.name), "result", "answer_length"]);
    expect(built.material.answerWriter[shared]).toEqual({ name: "result", content: RESULT_TEXT });
    expect(built.material.answerCheckerOf(ANSWER).map((entry) => entry.name))
      .toEqual([...today.material.answerWriter.slice(0, shared).map((entry) => entry.name), "result", "candidate_answer"]);
    // The shared fields are the same bytes as today's; the report's story is told nothing of it.
    expect(built.material.answerWriter.slice(0, shared)).toEqual(today.material.answerWriter.slice(0, shared));
    expect(built.material.storyWriterOf(ANSWER)).toEqual(today.material.storyWriterOf(ANSWER));
    expect(built.fingerprint).toBe(today.fingerprint);
  });

  it("no result: the material is today's, field for field", () => {
    const today = dossierOf(withResult(null));
    expect(today.material.answerWriter.map((entry) => entry.name)).not.toContain("result");
    expect(today.material.answerCheckerOf(ANSWER).map((entry) => entry.name)).not.toContain("result");
  });

  it("the byte fit counts the result: a large one costs the measured body its bytes", () => {
    const big = "Flour: 500 g\n".repeat(2_000);
    expect(dossierOf(withResult(big)).bodyBytes - dossierOf(withResult(null)).bodyBytes).toBeGreaterThanOrEqual(Buffer.byteLength(big, "utf8"));
  });

  it("the real count near the line counts the result too: the packet it counts carries the field", async () => {
    // Large enough that the largest call looks close to the line (its bytes and round two's room over twice 60,000 tokens).
    const big = "Butter: 180 g, in three stages\n".repeat(2_000);
    const counted: string[][] = [];
    const count: TokenCounter = async ({ packet }) => { counted.push(readPromptFrame(packet).fields.map((entry) => entry.name)); return 1_000; };
    const fitted = await fitDossierToTokenLine(withResult(big), count, () => undefined);
    expect(fitted.kind).toBe("BUILT");
    expect(counted.length).toBeGreaterThan(0);
    expect(counted[0]).toContain("result");
    expect(ANTHROPIC_TOKEN_COUNT.fromEstimate).toBe(60_000);
  });
});

/* ----------------------------------------------------------------- the answer's step */

describe("writeOverallAnswer with a result", () => {
  it("asks report.answer.result.v1 and report.answer-check.result.v1, each over the result; an update asks the update's variants", async () => {
    const material = dossierOf(withResult()).material;
    const first = team();
    const written = await writeOverallAnswer(overall(first.gateway, material, { result: true }));
    expect(first.requests.map((request) => frameOf(request.packet).contractId)).toEqual([REPORT_ANSWER_RESULT_CONTRACT_ID, REPORT_ANSWER_CHECK_RESULT_CONTRACT_ID]);
    for (const request of first.requests) expect(fieldOf(request, "result")).toBe(RESULT_TEXT);
    expect(written.outcome.outcome).toBe("READY");
    expect(written.resultObjection).toBeNull();
    const update = team();
    await writeOverallAnswer(overall(update.gateway, material, { result: true, update: true }));
    expect(update.requests.map((request) => frameOf(request.packet).contractId)).toEqual([ANSWER_UPDATE_RESULT_CONTRACT_ID, ANSWER_UPDATE_CHECK_RESULT_CONTRACT_ID]);
  });

  it("checkResult false (the report): the L writer, and today's check over today's material, without the result", async () => {
    const material = dossierOf(withResult()).material;
    const today = dossierOf(withResult(null)).material;
    const { gateway, requests } = team();
    await writeOverallAnswer(overall(gateway, material, { result: true, checkResult: false }));
    expect(requests.map((request) => frameOf(request.packet).contractId)).toEqual([REPORT_ANSWER_RESULT_CONTRACT_ID, "report.answer-check.v5"]);
    expect(frameOf(requests[1]!.packet).fields).toEqual(today.answerCheckerOf(ANSWER));
  });

  it("a check that names the part result, on one round: READY as written, no second writer call, its problem handed on", async () => {
    const material = dossierOf(withResult()).material;
    for (const maxRounds of [1, 2]) {
      const { gateway, requests } = team(() => ON_RESULT);
      const written = await writeOverallAnswer(overall(gateway, material, { result: true, maxRounds }));
      expect(requests.map((request) => request.role)).toEqual(["SYNTHESIZER", "EVALUATOR"]);
      expect(written.outcome).toMatchObject({ outcome: "READY", body: ANSWER });
      expect(written.resultObjection).toBe(RESULT_PROBLEM);
    }
  });

  it("a check that names the segments: today's rounds, and no objection to the result", async () => {
    const material = dossierOf(withResult()).material;
    let checked = 0;
    const { gateway, requests } = team(() => { checked += 1; return checked === 1 ? ON_SEGMENTS : SATISFIED; });
    const written = await writeOverallAnswer(overall(gateway, material, { result: true }));
    expect(requests.map((request) => request.role)).toEqual(["SYNTHESIZER", "EVALUATOR", "SYNTHESIZER", "EVALUATOR"]);
    expect(written.outcome.outcome).toBe("READY");
    expect(written.resultObjection).toBeNull();
    // Free's one round with an objection to the segments: kept with its reservation, as today.
    const free = team(() => ON_SEGMENTS);
    const once = await writeOverallAnswer(overall(free.gateway, material, { result: true, maxRounds: 1 }));
    expect(once.outcome.outcome).toBe("READY_WITH_RESERVATION");
    expect(once.resultObjection).toBeNull();
  });

  it("Task 5 fix round 1: paid, round 1 objects to the segments, round 2 names the part result: READY as round 2 wrote it, its problem handed on", async () => {
    const material = dossierOf(withResult()).material;
    let checked = 0;
    const { gateway, requests } = team(() => { checked += 1; return checked === 1 ? ON_SEGMENTS : ON_RESULT; });
    const written = await writeOverallAnswer(overall(gateway, material, { result: true, maxRounds: 2 }));
    expect(requests.map((request) => request.role)).toEqual(["SYNTHESIZER", "EVALUATOR", "SYNTHESIZER", "EVALUATOR"]);
    expect(written.outcome).toMatchObject({ outcome: "READY", body: ANSWER, servedRound: 2 });
    expect(written.resultObjection).toBe(RESULT_PROBLEM);
  });

  it("Task 5 fix round 1: a check naming the part result with no problem text never hands on an empty problem", async () => {
    const material = dossierOf(withResult()).material;
    const { gateway } = team(() => JSON.stringify({ satisfied: false, problem: "   ", part: "result" }));
    const written = await writeOverallAnswer(overall(gateway, material, { result: true, maxRounds: 1 }));
    expect(written.resultObjection).toBeNull();
  });

  it("with no result the check may not name the part result: its reply is refused as today", async () => {
    const { gateway, requests } = team(() => ON_RESULT);
    const written = await writeOverallAnswer(overall(gateway, dossierOf(withResult(null)).material, { maxRounds: 1 }));
    expect(requests.map((request) => frameOf(request.packet).contractId)).toEqual(["report.answer.v6", "report.answer-check.v5"]);
    expect(written.resultObjection).toBeNull();
    expect(written.outcome.outcome).not.toBe("READY");
  });
});

describe("runPathsMainAnswer with a result", () => {
  it("passes the result's text and asks the variants, and returns the check's objection to the result", async () => {
    const { gateway, requests } = team(() => ON_RESULT);
    const main = await runPathsMainAnswer({ runId: RUN, free: true, answerWords: 200, question: QUESTION, paths: PATHS, seats: { writer: HAIKU, checker: GLM },
      gateway, tokenCount: undefined, log: () => undefined, result: RESULT });
    expect(requests.map((request) => frameOf(request.packet).contractId)).toEqual([REPORT_ANSWER_RESULT_CONTRACT_ID, REPORT_ANSWER_CHECK_RESULT_CONTRACT_ID]);
    expect(requests.map((request) => fieldOf(request, "result"))).toEqual([RESULT_TEXT, RESULT_TEXT]);
    expect(main.resultObjection).toBe(RESULT_PROBLEM);
    expect(main.written.resultObjection).toBe(RESULT_PROBLEM);
    expect(main.segments).toHaveLength(1);
  });

  // Final review B-M4: as a main-answer update does, a dossier that cannot hold the result's text is fitted once more without it: the
  // answer is written and checked under today's contracts (the result still shows above it), never FAILED for the result's size.
  it("a result too large for the dossier: fitted again without it, today's contracts, logged, never FAILED", async () => {
    const huge = DebateResultSchema.parse({ ...RESULT, parts: Array.from({ length: DEBATE_RESULT_LIMITS.partsMax }, (_, part) => ({ heading: null,
      lines: Array.from({ length: DEBATE_RESULT_LIMITS.linesPerPartMax }, (_, line) => `${String(part)}-${String(line)} ${"x".repeat(DEBATE_RESULT_LIMITS.lineMaxChars - 12)}`) })) });
    expect(buildInvestigationDossier(withResult(debateResultText(huge))).kind).toBe("TOO_LARGE");
    const { gateway, requests } = team(() => SATISFIED);
    const logged: string[] = [];
    const main = await runPathsMainAnswer({ runId: RUN, free: true, answerWords: 200, question: QUESTION, paths: PATHS, seats: { writer: HAIKU, checker: GLM },
      gateway, tokenCount: undefined, log: (event) => { logged.push(event); }, result: huge });
    expect(logged).toContain("PATHS_MAIN_ANSWER_RESULT_LEFT_OUT");
    expect(requests.map((request) => frameOf(request.packet).contractId)).toEqual(["report.answer.v6", "report.answer-check.v5"]);
    expect(requests.some((request) => fieldOf(request, "result") !== undefined)).toBe(false);
    expect(main.written.outcome.outcome).toBe("READY");
    expect(main.segments).toHaveLength(1);
    expect(main.resultObjection).toBeNull();
  });

  // Final review B-M4 (completion round): the answer fitted again without the result is not told of it, so it gets today's full length,
  // not the figure shortened by the result's words; kept, the result's answer keeps the shortened one.
  it("on Free, the answer fitted again without the result gets today's full length; one told of the result keeps the shorter", async () => {
    const huge = DebateResultSchema.parse({ ...RESULT, parts: Array.from({ length: DEBATE_RESULT_LIMITS.partsMax }, (_, part) => ({ heading: null,
      lines: Array.from({ length: DEBATE_RESULT_LIMITS.linesPerPartMax }, (_, line) => `${String(part)}-${String(line)} ${"x".repeat(DEBATE_RESULT_LIMITS.lineMaxChars - 12)}`) })) });
    const left = team(() => SATISFIED);
    await runPathsMainAnswer({ runId: RUN, free: true, answerWords: answerWordsWithResult({ free: true, answerWords: 200, result: huge }),
      answerWordsWithoutResult: 200, question: QUESTION, paths: PATHS, seats: { writer: HAIKU, checker: GLM }, gateway: left.gateway,
      tokenCount: undefined, log: () => undefined, result: huge });
    expect(answerWordsWithResult({ free: true, answerWords: 200, result: huge })).toBe(60);
    expect(fieldOf(left.requests[0]!, "answer_length")).toBe("about 200 words");
    const kept = team(() => SATISFIED);
    await runPathsMainAnswer({ runId: RUN, free: true, answerWords: 170, answerWordsWithoutResult: 200, question: QUESTION, paths: PATHS,
      seats: { writer: HAIKU, checker: GLM }, gateway: kept.gateway, tokenCount: undefined, log: () => undefined, result: RESULT });
    expect(fieldOf(kept.requests[0]!, "answer_length")).toBe("about 170 words");
  });
});

/* ----------------------------------------------------------------- Free's words (decision 8) */

describe("answerWordsWithResult: Free's answer is shorter by the result's words, never under 60", () => {
  const ofWords = (count: number): DebateResult => Object.freeze({ ...RESULT, still_argued: [], builds_on: null,
    parts: [{ heading: null, lines: [Array.from({ length: count }, (_, at) => `word${String(at)}`).join(" ")] }] });

  it("Free with a 150-word result and 200 words: 60; with a 30-word result: 170; paid, or no result: unchanged", () => {
    expect(RESULT_FREE_ANSWER_WORDS_FLOOR).toBe(60);
    expect(proseWordCount(debateResultText(ofWords(150)))).toBe(150);
    expect(answerWordsWithResult({ free: true, answerWords: 200, result: ofWords(150) })).toBe(60);
    expect(answerWordsWithResult({ free: true, answerWords: 200, result: ofWords(30) })).toBe(170);
    expect(answerWordsWithResult({ free: false, answerWords: 200, result: ofWords(150) })).toBe(200);
    expect(answerWordsWithResult({ free: true, answerWords: 200, result: null })).toBe(200);
  });

  it("the main answer's length line then says 60 on Free; 200 on a paid plan", async () => {
    for (const [free, words] of [[true, "about 60 words"], [false, "about 200 words"]] as const) {
      const { gateway, requests } = team();
      await runPathsMainAnswer({ runId: RUN, free, answerWords: answerWordsWithResult({ free, answerWords: 200, result: ofWords(150) }), question: QUESTION,
        paths: PATHS, seats: { writer: HAIKU, checker: GLM }, gateway, tokenCount: undefined, log: () => undefined, result: ofWords(150) });
      expect(fieldOf(requests[0]!, "answer_length")).toBe(words);
    }
  });
});

/* ----------------------------------------------------------------- the repair (decisions 4 and 11) */

describe("joinTestingChanged: what testing changed, the first then the second", () => {
  it("one space between; the first alone when there is none before; two of the longest replies still fit", () => {
    expect(joinTestingChanged(null, "The oven is now 170 °C.")).toBe("The oven is now 170 °C.");
    expect(joinTestingChanged("The butter goes in three stages.", "The oven is now 170 °C."))
      .toBe("The butter goes in three stages. The oven is now 170 °C.");
    const longest = "a".repeat(RESULT_REPAIR_TESTING_CHANGED_MAX_CHARS);
    expect(joinTestingChanged(longest, longest).length).toBeLessThanOrEqual(DEBATE_RESULT_LIMITS.testingChangedMaxChars);
  });

  it("the repair's reply holds what testing changed to 590 characters", () => {
    expect(RESULT_REPAIR_TESTING_CHANGED_MAX_CHARS).toBe(590);
    const reply = { parts: RESULT.parts, not_argued: [], still_argued: [], rests_on: [] };
    expect(ResultRepairReplySchema.safeParse({ ...reply, testing_changed: "a".repeat(590) }).success).toBe(true);
    expect(ResultRepairReplySchema.safeParse({ ...reply, testing_changed: "a".repeat(591) }).success).toBe(false);
  });
});

describe("repairPathsResult: one call by the builder, result.repair.v1, at the key it is given", () => {
  const materialP = pathsResultMaterial({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 200, brief: "A full panettone recipe.", harm: false,
    packs: null, tokenCount: undefined, log: () => undefined });
  const REPAIRED = Object.freeze({ parts: [{ heading: "Dough", lines: ["Flour: 500 g", "Butter: 180 g, in three stages"] },
    { heading: "Steps", lines: ["Rise it for 12 hours.", "Bake at 170 °C for 50 minutes."] }], not_argued: [], still_argued: ["How long the second rise takes"],
    rests_on: ["A1"], testing_changed: "The recipe now says how hot the oven is and for how long." });
  const finding = Object.freeze({ found: RESULT_PROBLEM, why: null, fix: null });
  const repair = async (answer: Answer, over: Partial<Parameters<typeof repairPathsResult>[0]> = {}) => {
    const material = (await materialP) as ResultMaterial;
    const { gateway, requests } = scripted(answer);
    const events: string[] = [];
    const done = await repairPathsResult({ runId: RUN, callSiteKey: "RESULT:REPAIR:2", send: (maker, request) => maker.provider.call(request),
      material, result: RESULT, restsOn: ["A1"], pageLinkOf: async () => null, findings: [finding],
      builder: Object.freeze({ provider: gateway, providerRef: HAIKU.providerRef }), log: (event) => { events.push(event); }, ...over });
    return { repaired: done?.result ?? null, restsOn: done?.restsOn ?? null, requests, material, events };
  };

  it("asks the builder at the key, over the build's material then the result and the findings; the repaired result replaces it", async () => {
    const { repaired, restsOn, requests, material } = await repair(() => JSON.stringify(REPAIRED));
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request).toMatchObject({ runId: RUN, subjectItemId: "paths-result", callSiteKey: "RESULT:REPAIR:2", role: "SYNTHESIZER", lane: "served",
      providerRef: HAIKU.providerRef, preferredResponseFormat: "json_object", sharedFirstFieldCount: material.sharedFieldCount });
    expect(frameOf(request!.packet).contractId).toBe(RESULT_REPAIR_CONTRACT_ID);
    const fields = frameOf(request!.packet).fields;
    expect(fields.slice(0, material.fields.length)).toEqual(material.fields);
    expect(fields.slice(material.fields.length).map((entry) => entry.name)).toEqual(["result", "findings"]);
    // Fix round 1: the repair is shown what the result rested on (the reply's own refs).
    expect(JSON.parse(fieldOf(request!, "result")!)).toEqual({ parts: RESULT.parts, not_argued: RESULT.not_argued, still_argued: RESULT.still_argued,
      rests_on: ["A1"] });
    expect(JSON.parse(fieldOf(request!, "findings")!)).toEqual([{ found: RESULT_PROBLEM, why: null, fix: null }]);
    expect(repaired).toEqual({ parts: REPAIRED.parts, still_argued: REPAIRED.still_argued, not_argued: [], testing_changed: REPAIRED.testing_changed,
      // Fix round 1: no page was given to the build (no packs), so the repaired result builds on no page either.
      unargued_amount_lines: [], builds_on: null, harm: RESULT.harm });
    expect(restsOn).toEqual(REPAIRED.rests_on);
    expect(DebateResultSchema.safeParse(repaired).success).toBe(true);
  });

  it("joins what testing changed after an earlier repair's", async () => {
    const { repaired } = await repair(() => JSON.stringify(REPAIRED), { result: { ...RESULT, testing_changed: "The butter now goes in three stages." } });
    expect(repaired!.testing_changed).toBe(`The butter now goes in three stages. ${REPAIRED.testing_changed}`);
  });

  it("a reply refused after its repair, a provider failure or a result too large to store: null, the result stays as it was", async () => {
    expect((await repair(() => JSON.stringify({ ...REPAIRED, rests_on: ["W99"] }))).repaired).toBeNull();
    expect((await repair(() => JSON.stringify({ ...REPAIRED, testing_changed: "a".repeat(591) }))).repaired).toBeNull();
    expect((await repair(() => { throw new ProviderCallFailedError(new Error("down"), 1, "FAILED", "ledger:failed"); })).repaired).toBeNull();
    const huge = Array.from({ length: 12 }, () => ({ heading: null, lines: Array.from({ length: 60 }, () => "Mix the flour and the butter well. ".repeat(11).trim()) }));
    expect((await repair(() => JSON.stringify({ ...REPAIRED, parts: huge }))).repaired).toBeNull();
  });

  it("a stop that ends this copy leaves as it came", async () => {
    await expect(repair(() => { throw new TypedDomainError("RUNNER_CLAIM_LOST", "lost"); })).rejects.toMatchObject({ code: "RUNNER_CLAIM_LOST" });
  });
});
