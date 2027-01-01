// tests/unit/paths-main-answer.test.ts
// V4 start step, Task 50 (spec 2026-11-03 §4.3): THE MAIN ANSWER OF A PATH RUN weighs every path. Its material is the approved
// "overall view" writer's dossier (investigation-dossier.ts), built from the paths: each path's answer so far (its outcome; the
// path's question and SET_ASIDE when it FAILED), its points and pages, and the person's own words in `views`, never beside the
// path. The length line is the receipt's words. The writer (Haiku) and the checker (GLM) run report.answer.v4 and
// report.answer-check.v3 byte for byte through `writeOverallAnswer`, at the first debate's own answer keys on the served lane, 2
// rounds on a paid plan and 1 on Free, every round under one fence. The material stays under the 100K line (the byte ladder, then
// the real count near the line). The answer's segments map back to the run's nodes. R22's dossier keeps its bytes. Data made up.
// Task 50b (owner, 4 Nov, "Goal in answer": "Always say it"): when the person said what they care about (the purpose lines' marked
// answer), the writer and the checker are the next versions (sealed 17 Nov, the owner's "Approve both"); otherwise v4 and v3, as before.
// Task 50c (the same answer, "Always say it"): the main answer's later versions (the update after a dig) and the person's report say it
// too: report.answer.later.v5 for a later version, checked by report.answer-check.v4; the seven-path byte line holds for both.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PurposeLinesSchema, type PathOutcome } from "@debateai/contract";
import {
  TEXT_NOT_IN_QUESTION_LANGUAGE, TypedDomainError, questionLanguageField, questionLanguageFromRun, questionLanguageSentence, type PathId
} from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, PREVIEW_V2_FINAL_SEATS, ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type PromptPacket,
  type ProviderCallRequest,
  type ProviderCallResult, type ProviderGateway, type TokenCounter
} from "@debateai/providers";
import type { MainAnswerUpdateRead, MainAnswerUpdateRecord } from "@debateai/db";
import {
  REPORT_ANSWER_CHECK_V3_PROMPT_CONTRACT, REPORT_ANSWER_CHECK_V4_PROMPT_CONTRACT, REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT,
  REPORT_ANSWER_LATER_V4_PROMPT_CONTRACT, REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT, REPORT_ANSWER_LATER_V6_PROMPT_CONTRACT,
  REPORT_ANSWER_V4_PROMPT_CONTRACT, REPORT_ANSWER_V5_PROMPT_CONTRACT, REPORT_ANSWER_V6_PROMPT_CONTRACT, REPORT_CHECKER_GOAL_AND_PURPOSE_CRITERION,
  REPORT_GOAL_SEALED_CONTRACTS, REPORT_WRITER_GOAL_AND_PURPOSE_SENTENCE, writeOverallAnswer, type ReportAnswerDraft
} from "@debateai/story";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
import { closeInvestigation, type InvestigationCloseSettings } from "../../apps/runner/src/investigation-close.js";
import { advanceTree, type TreeUpdatePorts, type TreeUpdateSettings } from "../../apps/runner/src/path-climb.js";
import {
  INVESTIGATION_REPORT_ROUND_TWO_ROOM_BYTES, buildInvestigationDossier, digsInTreeOrder, dossierFieldsOf, dossierRefsOf, investigationReportGuard,
  withThisDig, type Dossier, type DossierInput
} from "../../apps/runner/src/investigation-dossier.js";
import { PATH_REWRITE_BODY_MAX_BYTES, pathRewriteBodyBytes, type PathRewriteQuestion } from "../../apps/runner/src/path-rewrite-material.js";
import {
  boundedBackupWriters, pathsComposedSegments, pathsDossierInput, pathsGoalStated, pathsMainAnswerCallSiteOf, runPathsMainAnswer, type PathsDossierPath,
  type PathsMainAnswerInput
} from "../../apps/runner/src/paths-main-answer.js";
import { fitDossierToTokenLine } from "../../apps/runner/src/token-line.js";
import { passageRecordedPacket } from "../../apps/runner/src/passage-record.js";
import { createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { askedFirstThenCheapest } from "../../apps/runner/src/cheapest-first.js";
import { awayGateway, refusedUnsent } from "../../apps/runner/src/recorded-places.js";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  DIG_FAILED, DIG_NESTED, DIG_READY, PATH_NO, PATH_YES, closingOf, investigationInput, memoryReports, settingsOver, team as closingTeam
} from "../support/investigation-close-world.js";

/* ----------------------------------------------------------------- the world */

const RUN = "33333333-3333-4333-8333-333333333333";
const Q = "Should the town build a second ferry pier before next summer?";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: Q, place: null, time: null, purpose: null, readingLevel: null, language: null });
const HAIKU = Object.freeze({ providerRef: "ref-haiku", model: PREVIEW_V2_FINAL_SEATS.writer, maker: "Anthropic" });
const GLM = Object.freeze({ providerRef: "ref-glm", model: PREVIEW_V2_FINAL_SEATS.checker, maker: "Z.AI" });
const LINE = PATH_REWRITE_BODY_MAX_BYTES;
const OWN = "I think tourists keep the ferries full all year.";

const point = (id: string, text: string, trust: string | null, over: Partial<PathsDossierPath["points"][number]> = {}) =>
  Object.freeze({ id, text, onId: null, side: "for" as const, trust, disputed: false, ...over });
const ready = (line: string, fate: "HELD_UP" | "PARTLY_HELD" | "FELL" | "SET_ASIDE", over: Partial<PathOutcome> = {}): PathOutcome => Object.freeze({
  state: "READY", text: { line, summary: `${line} The arguing showed why.`, fate }, what_changed: ["The arguing changed it."], view: null,
  trust: "SURE", rests_on: [], ...over
}) as PathOutcome;
const FAILED: PathOutcome = Object.freeze({ state: "FAILED", text: null, what_changed: [], view: null, trust: null, rests_on: [] }) as PathOutcome;

const B1_LINE = "The second pier pays for itself within ten years.";
const B2_LINE = "Winter use is low, so the pier helps in summer only.";
const B3_QUESTION = "Would more boats on the one pier do the same job?";
function pathOf(no: number, over: Partial<PathsDossierPath> = {}): PathsDossierPath {
  return Object.freeze({
    pathId: `b${String(no)}` as PathId, rootNodeId: `root-${String(no)}`, title: `Path ${String(no)}`, question: `What does path ${String(no)} ask?`,
    ownWords: [], outcome: null,
    points: [point(`n${String(no)}-1`, `Queues at the pier run long at rush hour (${String(no)}).`, "SURE"),
      point(`n${String(no)}-2`, `Winter ridership falls by half (${String(no)}).`, "STILL_ARGUED", { side: "against", disputed: true })],
    sources: [{ pointId: `n${String(no)}-1`, site: "harbour.example", link: null, title: "Pier queues",
      quote: `Queues reach ${String(no * 10)} minutes at eight.`, line: null }],
    ...over
  });
}
/** b2's answer so far's verdict on the person's own words, as the material carries it beside them (Task 55e). */
const B2_VIEW = Object.freeze({ outcome: "DID_NOT_HELP", scope: "PATH", reason: "The ferries run half empty in winter." });
const PATHS: readonly PathsDossierPath[] = Object.freeze([
  pathOf(1, { outcome: ready(B1_LINE, "HELD_UP") }),
  pathOf(2, { ownWords: [OWN], outcome: ready(B2_LINE, "PARTLY_HELD", { view: { outcome: "DID_NOT_HELP", scope: "PATH",
    reason: "The ferries run half empty in winter.", own_words: [OWN] } }) }),
  pathOf(3, { rootNodeId: null, question: B3_QUESTION, outcome: FAILED, points: [], sources: [] })
]);

const dossierOf = (input: DossierInput): Dossier => {
  const built = buildInvestigationDossier(input);
  if (built.kind !== "BUILT") throw new Error("the dossier did not fit");
  return built;
};
const fieldOf = (fields: readonly Readonly<{ name: string; content: string }>[], name: string): string | undefined =>
  fields.find((entry) => entry.name === name)?.content;
const pathsInput = (over: Partial<Parameters<typeof pathsDossierInput>[0]> = {}): DossierInput =>
  pathsDossierInput({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 300, ...over });

/* ----------------------------------------------------------------- a scripted gateway (as path-outcome-step's) */

type Answer = (request: ProviderCallRequest, attempt: number) => string;
const sentOf = async (request: ProviderCallRequest, packet: PromptPacket): Promise<PromptPacket> =>
  request.vendorPacketOf === undefined ? packet : request.vendorPacketOf(packet);
function resultOf(request: ProviderCallRequest, content: string): ProviderCallResult {
  const seat = request.providerRef === HAIKU.providerRef ? HAIKU : request.providerRef === "ref-deepseek"
    ? { model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", maker: "DeepSeek" } : GLM;
  return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: `ledger:${request.callSiteKey}`, content, provider: "openai-compatible-http",
    model: seat.model, maker: seat.maker, modelVersion: "test" };
}
function scripted(answer: Answer) {
  const requests: ProviderCallRequest[] = [];
  const sent: Array<Readonly<{ key: string; packet: PromptPacket }>> = [];
  const gateway: ProviderGateway = {
    async call(request) {
      requests.push(request);
      let packet = await sentOf(request, request.packet);
      for (let attempt = 1; ; attempt += 1) {
        sent.push(Object.freeze({ key: request.callSiteKey, packet }));
        const content = answer(request, attempt);
        const read = request.classifyContent?.(content, { finishReason: "stop" }) ?? { parseStatus: "PARSED" as const, parseError: null };
        if (read.parseStatus === "PARSED") return resultOf(request, content);
        if (attempt >= 2) throw new ProviderContentUnacceptedError(attempt, read.parseStatus, read.parseError, "raw:refused", "ledger:refused");
        packet = await sentOf(request, request.buildRepairPacket!({ rawText: content, parseStatus: read.parseStatus, parseError: read.parseError }));
      }
    }
  };
  return { gateway, requests, sent };
}
const isWriter = (request: ProviderCallRequest): boolean => request.role === "SYNTHESIZER";
const ANSWER: ReportAnswerDraft = Object.freeze({ segments: [
  { text: "Build the second pier for the summer months: it pays for itself within ten years.", rests_on: ["A1", "P2", "W1"] },
  { text: "Winter use stays low; a count of winter crossings would settle whether more boats would do.", rests_on: ["A2", "A3", "P3"] }] });
const SATISFIED = JSON.stringify({ satisfied: true, problem: null, part: null });
const OBJECTION = JSON.stringify({ satisfied: false, problem: "It leaves out that the third path ended without an answer.", part: "segments" });
const team = (writer: Answer = () => JSON.stringify(ANSWER), checker: Answer = () => SATISFIED) =>
  scripted((request, attempt) => (isWriter(request) ? writer(request, attempt) : checker(request, attempt)));

const frameOf = (packet: PromptPacket) => readPromptFrame({ messages: packet.messages.slice(0, 2) });
const callsOf = (requests: readonly ProviderCallRequest[]) =>
  requests.map((request) => [request.callSiteKey, request.providerRef, frameOf(request.packet).contractId]);
function inputOf(over: Partial<PathsMainAnswerInput> & Pick<PathsMainAnswerInput, "gateway">): PathsMainAnswerInput {
  return Object.freeze({ runId: RUN, free: false, answerWords: 300, question: QUESTION, paths: PATHS, seats: { writer: HAIKU, checker: GLM },
    goalStated: false, tokenCount: undefined, log: () => undefined, ...over });
}

/* ----------------------------------------------------------------- the dossier */

describe("pathsDossierInput: a path run's dossier", () => {
  it("gives each path its answer so far, the question and SET_ASIDE when it failed, its points and pages; the first debate has no answer", () => {
    const input = pathsInput();
    expect(input).toMatchObject({ first: { runId: RUN, answer: null }, digs: [], earlier: null, answerWords: 300 });
    expect(input.first.paths.map((path) => [path.ref, path.storyFate])).toEqual([["b1", "HELD_UP"], ["b2", "PARTLY_HELD"], ["b3", "SET_ASIDE"]]);
    const dossier = dossierOf(input);
    const first = JSON.parse(fieldOf(dossierFieldsOf(dossier), "first_debate")!) as Record<string, unknown> & { paths: Array<Record<string, unknown>> };
    expect(first).not.toHaveProperty("answer");
    expect(first.paths.map((path) => [path.ref, path.line, path.fate])).toEqual([
      ["A1", B1_LINE, "HELD_UP"], ["A2", B2_LINE, "PARTLY_HELD"], ["A3", B3_QUESTION, "SET_ASIDE"]]);
    expect(first.paths[0]).toEqual({ ref: "A1", line: B1_LINE, summary: `${B1_LINE} The arguing showed why.`, fate: "HELD_UP",
      points: [{ ref: "P1", text: "Queues at the pier run long at rush hour (1).", on: "A1", side: "for", trust: "SURE" },
        { ref: "P2", text: "Winter ridership falls by half (1).", on: "A1", side: "against", trust: "STILL_ARGUED", disputed: true }],
      sources: ["W1"] });
    // A failed path keeps its question as its line, with no summary and nothing beside it.
    expect(first.paths[2]).toEqual({ ref: "A3", line: B3_QUESTION, fate: "SET_ASIDE", points: [], sources: [] });
    expect(dossier.material.index.refs).toEqual(new Set(["A1", "A2", "A3", "P1", "P2", "P3", "P4", "W1", "W2"]));
  });

  it("puts the person's own words in views, marked as theirs, by their path, and nowhere beside the path", () => {
    const dossier = dossierOf(pathsInput());
    const fields = dossierFieldsOf(dossier);
    // Task 55e: the outcome's verdict on those words sits beside them, as a report's and an answer update's do (Task 55b).
    expect(JSON.parse(fieldOf(fields, "views")!)).toEqual([{ path: "A2", words: [OWN], marked: "PERSON", verdict: B2_VIEW }]);
    // A path whose answer so far keeps no verdict: the words alone.
    const unweighed = dossierFieldsOf(dossierOf(pathsInput({ paths: PATHS.map((path) => path.pathId !== "b2" ? path
      : { ...path, outcome: ready(B2_LINE, "PARTLY_HELD") }) })));
    expect(JSON.parse(fieldOf(unweighed, "views")!)).toEqual([{ path: "A2", words: [OWN], marked: "PERSON" }]);
    expect(fields.filter((entry) => entry.content.includes(OWN)).map((entry) => entry.name)).toEqual(["views"]);
    expect(dossier.material.answerWriter.map((entry) => entry.name)).toEqual(["question", "first_debate", "follow_ups", "views", "sources", "answer_length"]);
    // A path run with no own words has no views field at all.
    const none = dossierFieldsOf(dossierOf(pathsInput({ paths: PATHS.map((path) => ({ ...path, ownWords: [] })) })));
    expect(none.map((entry) => entry.name)).not.toContain("views");
  });

  it("the length line is the receipt's words (300, and a made-up 220), on the byte fit and on the token-counter path", async () => {
    const counted: number[] = [];
    const count: TokenCounter = async () => { counted.push(1); return 1_000; };
    for (const words of [300, 220]) {
      const input = pathsInput({ answerWords: words });
      const length = `about ${String(words)} words`;
      expect(fieldOf(dossierOf(input).material.answerWriter, "answer_length")).toBe(length);
      const fitted = await fitDossierToTokenLine(input, count, () => undefined) as Dossier;
      expect(fieldOf(fitted.material.answerWriter, "answer_length")).toBe(length);
    }
    // investigationReportAnswerLength would say "about 300 words" for three paths: 220 is the receipt's alone.
    const { answerWords: _receiptWords, ...withoutWords } = pathsInput({ answerWords: 220 });
    expect(fieldOf(dossierOf(withoutWords).material.answerWriter, "answer_length")).toBe("about 300 words");
    for (const bad of [0, 1.5, -300]) expect(() => buildInvestigationDossier(pathsInput({ answerWords: bad }))).toThrow(expect.objectContaining({ code: "INVESTIGATION_REPORT_ANSWER_WORDS_INVALID" }));
  });
});

describe("R22's dossier keeps its bytes", () => {
  it("the R22 fixture's fingerprint and length line are today's", () => {
    // Pinned before Task 50 changed investigation-dossier.ts (the fingerprint is sha256 over the dossier's fields).
    const r22 = dossierOf(investigationInput());
    expect(r22.fingerprint).toBe("109e523f2d7489eb8029678c4fddf6f632a9aebb92e323a457a09570ee0dc703");
    expect(dossierOf(investigationInput({ digs: [] })).fingerprint).toBe("278ed22400ef2f836d98379194a04f13724606d017f371b850e150724c954790");
    expect(fieldOf(r22.material.answerWriter, "answer_length")).toBe("about 300 words");
    expect(JSON.parse(fieldOf(dossierFieldsOf(r22), "views")!)).toEqual([expect.objectContaining({ card: "G1", marked: "PERSON" })]);
  });

  it("dossierRefsOf on the R22 fixture gives today's refs", () => {
    const input = investigationInput();
    const refs = dossierRefsOf(input, digsInTreeOrder(input));
    expect([...refs.pathRef]).toEqual([[PATH_YES, "A1"], [PATH_NO, "A2"]]);
    expect([...refs.cardRef]).toEqual([[DIG_READY, "G1"], [DIG_NESTED, "G2"], [DIG_FAILED, "G3"]]);
    expect([...refs.pointRef]).toEqual([
      ["bbbb0000-0000-4000-8000-000000000000", "P1"], ["bbbb0001-0000-4000-8000-000000000000", "P2"], ["bbbb0002-0000-4000-8000-000000000000", "P3"],
      ["cccc0000-0000-4000-8000-000000000000", "P4"], ["cccc0001-0000-4000-8000-000000000000", "P5"], ["cccc0002-0000-4000-8000-000000000000", "P6"],
      ["eeeeeeee-0000-4000-8000-0000000000a1", "P7"]]);
    expect([...refs.sourceRef.values()]).toEqual(["W1"]);
    expect(refs.sources.map(({ source }) => [source.site, Array.from(source.quote).length <= 120])).toEqual([["city.example.org", true]]);
  });
});

/* ----------------------------------------------------------------- the calls */

describe("pathsMainAnswerCallSiteOf: the first debate's own answer keys", () => {
  it("the writer at COMPOSER:SYNTHESIZER:INITIAL|RETRY:<r>, the checker at POST_COMPOSE_R9:EVALUATOR:<r>; no story, no other round", () => {
    expect(pathsMainAnswerCallSiteOf("ANSWER", 1)).toBe("COMPOSER:SYNTHESIZER:INITIAL:1");
    expect(pathsMainAnswerCallSiteOf("ANSWER", 2)).toBe("COMPOSER:SYNTHESIZER:RETRY:2");
    expect(pathsMainAnswerCallSiteOf("ANSWER_CHECK", 1)).toBe("POST_COMPOSE_R9:EVALUATOR:1");
    expect(pathsMainAnswerCallSiteOf("ANSWER_CHECK", 2)).toBe("POST_COMPOSE_R9:EVALUATOR:2");
    for (const site of ["ANSWER_ASKED", "STORY", "STORY_CHECK"] as const) {
      expect(() => pathsMainAnswerCallSiteOf(site, 1)).toThrow(expect.objectContaining({ code: "PATHS_MAIN_ANSWER_SITE_INVALID" }));
    }
    for (const round of [0, 5, 1.5]) {
      expect(() => pathsMainAnswerCallSiteOf("ANSWER", round)).toThrow(expect.objectContaining({ code: "INVESTIGATION_REPORT_ROUND_INVALID" }));
    }
  });
});

describe("runPathsMainAnswer", () => {
  it("Haiku writes report.answer.v6 (one debate: no follow-up debates' line) and GLM checks report.answer-check.v5, on the served lane", async () => {
    const { gateway, requests } = team();
    const { written } = await runPathsMainAnswer(inputOf({ gateway }));
    expect(callsOf(requests)).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU.providerRef, "report.answer.v6"],
      ["POST_COMPOSE_R9:EVALUATOR:1", GLM.providerRef, "report.answer-check.v5"]]);
    expect(requests.map((request) => [request.role, request.lane])).toEqual([["SYNTHESIZER", "served"], ["EVALUATOR", "served"]]);
    expect(requests[0]!.packet.messages[0]!.content.startsWith(REPORT_ANSWER_V6_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(requests[1]!.packet.messages[0]!.content.startsWith(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction)).toBe(true);
    // The first debate has no follow-up debate, so the writer is never told to say what they changed.
    expect(requests[0]!.packet.messages[0]!.content).not.toContain("Say what the follow-up debates changed");
    expect(written.outcome).toMatchObject({ outcome: "READY", body: ANSWER });
    // The writer reads the path run's dossier, its length line the receipt's.
    const fields = new Map(frameOf(requests[0]!.packet).fields.map((entry) => [entry.name, entry.content] as const));
    expect(fields.get("question")).toBe(Q);
    expect(fields.get("answer_length")).toBe("about 300 words");
    expect(JSON.parse(fields.get("views")!)).toEqual([{ path: "A2", words: [OWN], marked: "PERSON", verdict: B2_VIEW }]);
  });

  it("maps the segments back: s1.., the first alone load-bearing, A-refs to the path's root, P-refs to the point, the rest dropped", async () => {
    const { gateway } = team();
    const { segments } = await runPathsMainAnswer(inputOf({ gateway }));
    expect(segments).toEqual([
      { segmentId: "s1", text: ANSWER.segments[0]!.text, loadBearing: true, assertedNodeRefs: ["root-1", "n1-2"], servedNumberRefs: [] },
      { segmentId: "s2", text: ANSWER.segments[1]!.text, loadBearing: false, assertedNodeRefs: ["root-2", "n2-1"], servedNumberRefs: [] }]);
    const refToNode = new Map([["A1", "root-1"], ["P1", "n1-1"]]);
    expect(pathsComposedSegments({ segments: [{ text: "One.", rests_on: ["P1", "A1", "P1", "X9", "W1"] }, { text: "Two.", rests_on: [] }] }, refToNode))
      .toEqual([{ segmentId: "s1", text: "One.", loadBearing: true, assertedNodeRefs: ["n1-1", "root-1"], servedNumberRefs: [] },
        { segmentId: "s2", text: "Two.", loadBearing: false, assertedNodeRefs: [], servedNumberRefs: [] }]);
  });

  it("a paid plan runs a second round when the checker objects, under the same fence as the first; Free makes 2 calls only", async () => {
    let checked = 0;
    const paid = team(undefined, () => { checked += 1; return checked === 1 ? OBJECTION : SATISFIED; });
    const { written } = await runPathsMainAnswer(inputOf({ gateway: paid.gateway }));
    expect(paid.requests.map((request) => request.callSiteKey)).toEqual([
      "COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "COMPOSER:SYNTHESIZER:RETRY:2", "POST_COMPOSE_R9:EVALUATOR:2"]);
    expect(written.outcome.outcome).toBe("READY");
    const fences = paid.requests.map((request) => frameOf(request.packet).fence);
    expect(new Set(fences).size).toBe(1);
    // Round 2's writer answers round 1's packet with its own draft and the problem (the cache reads round 1's bytes).
    expect(paid.requests[2]!.packet.messages.slice(0, 2)).toEqual(paid.requests[0]!.packet.messages);

    const free = team(undefined, () => OBJECTION);
    const freeWritten = await runPathsMainAnswer(inputOf({ gateway: free.gateway, free: true }));
    expect(free.requests.map((request) => request.callSiteKey)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]);
    expect(freeWritten.written.outcome.outcome).toBe("READY_WITH_RESERVATION");
    expect(freeWritten.segments).toHaveLength(2);
  });

  // Review Focus 5 (independent review of Task 50): a Romanian question carries the question-language field everywhere, the main
  // answer included, and the writer's and the checker's prose are held to it.
  it("a Romanian question: the Romanian field ends both calls' material, and an English answer or problem is the wrong language", async () => {
    const lock = questionLanguageFromRun("ro", "Romanian")!;
    const question = { ...QUESTION, line: "Ar trebui orașul să construiască un al doilea debarcader înainte de vara viitoare?", language: lock };
    const romanian = JSON.stringify({ segments: [{ text: "Construiți al doilea debarcader pentru lunile de vară: costul lui se recuperează în zece ani, "
      + "dar iarna numărul pasagerilor scade la jumătate.", rests_on: ["A1", "P2"] }] });
    const english = JSON.stringify({ segments: [{ text: "Build the second pier for the summer months: it pays for itself within ten years, "
      + "although winter use stays low and the ferries run half empty.", rests_on: ["A1", "P2"] }] });
    const objection = (problem: string) => JSON.stringify({ satisfied: false, problem, part: "segments" });
    const { gateway, requests } = team(() => romanian);
    const { written } = await runPathsMainAnswer(inputOf({ gateway, question, free: true }));
    expect(written.outcome.outcome).toBe("READY");
    const [writer, checker] = requests;
    // The sealed report.answer.v4 / report.answer-check.v3 are sent byte for byte (no language sentence added, as R22's report): the
    // field names the language, and code holds each reply to it.
    for (const request of [writer!, checker!]) {
      expect(frameOf(request.packet).fields.at(-1)).toEqual(questionLanguageField(lock));
      expect(request.packet.messages[0]!.content).not.toContain(questionLanguageSentence(lock));
    }
    expect(writer!.classifyContent!(english, { finishReason: "stop" }))
      .toMatchObject({ parseStatus: "SCHEMA_FAILED", parseError: expect.stringContaining(TEXT_NOT_IN_QUESTION_LANGUAGE) });
    expect(writer!.classifyContent!(romanian, { finishReason: "stop" })).toMatchObject({ parseStatus: "PARSED" });
    expect(checker!.classifyContent!(objection("The answer leaves out that the third path ended without any answer, so the person "
      + "cannot see that one of the questions they chose is still open."), { finishReason: "stop" }))
      .toMatchObject({ parseStatus: "SCHEMA_FAILED", parseError: expect.stringContaining(TEXT_NOT_IN_QUESTION_LANGUAGE) });
    expect(checker!.classifyContent!(objection("Răspunsul lasă deoparte faptul că a treia cale s-a încheiat fără niciun răspuns, așa că "
      + "persoana nu vede că una dintre întrebările alese este încă deschisă."), { finishReason: "stop" })).toMatchObject({ parseStatus: "PARSED" });
  });

  it("a writer that never answers: FAILED, no segments", async () => {
    const { gateway, requests } = team(() => "not json");
    const { written, segments } = await runPathsMainAnswer(inputOf({ gateway, free: true }));
    expect(requests.map((request) => request.callSiteKey)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1"]);
    expect(written.outcome.outcome).toBe("FAILED");
    expect(segments).toEqual([]);
  });

  it("material over the line on every ladder place: FAILED with no call, logged as too large", async () => {
    const { gateway, requests } = team();
    const logged: Array<[string, Record<string, unknown>]> = [];
    const { written, segments } = await runPathsMainAnswer(inputOf({ gateway, question: { ...QUESTION, line: "q".repeat(200_000) },
      log: (event, detail) => { logged.push([event, detail]); } }));
    expect(requests).toEqual([]);
    expect(written.outcome).toMatchObject({ outcome: "FAILED", failureCode: "PATHS_MAIN_ANSWER_DOSSIER_TOO_LARGE", rounds: [] });
    expect(segments).toEqual([]);
    expect(logged.map(([event]) => event)).toEqual(["PATHS_MAIN_ANSWER_DOSSIER_TOO_LARGE"]);
    expect(logged[0]![1]).toMatchObject({ runId: RUN });
  });
});

/* ----------------------------------------------------------------- Task 50b: the person's stated goal */

// Task 50b (owner, 4 Nov, "Goal in answer": "Always say it"; owner answer Q4): when the person said what they care about, the main
// answer says, in one or two plain sentences, how that goal fares across the paths. The run knows it from the purpose lines' marked
// answer (the page marks the answer to "What do you care about most?"), never from the words. The writer and the checker are then the
// next versions, report.answer.v5 and report.answer-check.v4: each the version before's words byte for byte with one sentence at its
// end. The owner approved both sentences as written (17 Nov, "Approve both"), and the three goal contracts are sealed: a group of their
// own in the engine's seal, right after the v4 writers. Without a stated goal: report.answer.v4 and report.answer-check.v3, as before.
const GOAL_WRITER_SENTENCE = "If the question says what the person cares about, say in one or two plain sentences how that goal fares across the paths.";
const GOAL_CHECKER_SENTENCE = "If the question says what the person cares about, the answer must say how that goal fares across the paths.";
const CARES = Object.freeze({ question: "What do you care about most?", answer: "Keeping bills low" });
const instructionOf = (request: ProviderCallRequest): string => request.packet.messages[0]!.content;

describe("Task 50b: the person's stated goal", () => {
  it("the goal versions: v4's writer and v3's check byte for byte, each with its one sentence last; the forms as they were; sealed", () => {
    // Task 50c adds the later version's writer between them, so the list reads as the other sealed groups do (writer, later writer, check).
    expect(REPORT_GOAL_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(["report.answer.v5", "report.answer.later.v5", "report.answer-check.v4"]);
    expect(REPORT_GOAL_SEALED_CONTRACTS).toEqual([REPORT_ANSWER_V5_PROMPT_CONTRACT, REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT, REPORT_ANSWER_CHECK_V4_PROMPT_CONTRACT]);
    expect(Object.isFrozen(REPORT_GOAL_SEALED_CONTRACTS)).toBe(true);
    expect(REPORT_ANSWER_V5_PROMPT_CONTRACT.instruction).toBe(`${REPORT_ANSWER_V4_PROMPT_CONTRACT.instruction}\n\n${GOAL_WRITER_SENTENCE}`);
    expect(REPORT_ANSWER_CHECK_V4_PROMPT_CONTRACT.instruction).toBe(`${REPORT_ANSWER_CHECK_V3_PROMPT_CONTRACT.instruction}\n\n${GOAL_CHECKER_SENTENCE}`);
    expect(REPORT_ANSWER_V5_PROMPT_CONTRACT.answerForm).toBe(REPORT_ANSWER_V4_PROMPT_CONTRACT.answerForm);
    expect(REPORT_ANSWER_CHECK_V4_PROMPT_CONTRACT.answerForm).toBe(REPORT_ANSWER_CHECK_V3_PROMPT_CONTRACT.answerForm);
    // Sealed: the three follow the v4 writers in the engine's seal, in the group's order, each once.
    const engine = engineSealedContracts();
    const at = engine.indexOf(REPORT_ANSWER_LATER_V4_PROMPT_CONTRACT);
    expect(at).toBeGreaterThan(-1);
    expect(engine.slice(at + 1, at + 4)).toEqual([REPORT_ANSWER_V5_PROMPT_CONTRACT, REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT, REPORT_ANSWER_CHECK_V4_PROMPT_CONTRACT]);
    for (const contract of REPORT_GOAL_SEALED_CONTRACTS) expect(engine.filter((sealed) => sealed.contractId === contract.contractId), contract.contractId).toHaveLength(1);
    // Each sentence is marked as the owner's, approved as written, and names no field, no snake_case word and no id a model could copy.
    const source = readFileSync(join(process.cwd(), "packages/story/src/investigation-report.ts"), "utf8");
    for (const name of ["REPORT_WRITER_GOAL_SENTENCE", "REPORT_CHECKER_GOAL_CRITERION"]) {
      expect(source, name).toMatch(new RegExp(`// OWNER WORDING — approved as written, 17 Nov[^\\n]*\\nexport const ${name} =`, "u"));
      expect(source, name).not.toMatch(new RegExp(`approve before switch-on[^\\n]*\\nexport const ${name} =`, "u"));
    }
    for (const sentence of [GOAL_WRITER_SENTENCE, GOAL_CHECKER_SENTENCE]) {
      expect(sentence).not.toMatch(/[A-Za-z]+_[A-Za-z]+/u);
      expect(sentence).not.toMatch(/\b(A[1-9][0-9]*|P[1-9][0-9]*|W[1-9][0-9]*|b[1-8]|pt[1-9][1-6]|kp\d{2})\b/u);
    }
  });

  it("a run whose person stated a goal: Haiku writes report.answer.v6 and GLM checks report.answer-check.v5, the same bytes as without one", async () => {
    const plain = team();
    await runPathsMainAnswer(inputOf({ gateway: plain.gateway }));
    const { gateway, requests } = team();
    const { written, segments } = await runPathsMainAnswer(inputOf({ gateway, goalStated: true }));
    expect(callsOf(requests)).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU.providerRef, "report.answer.v6"],
      ["POST_COMPOSE_R9:EVALUATOR:1", GLM.providerRef, "report.answer-check.v5"]]);
    expect(requests.map((request) => [request.role, request.lane])).toEqual([["SYNTHESIZER", "served"], ["EVALUATOR", "served"]]);
    expect(instructionOf(requests[0]!).startsWith(REPORT_ANSWER_V6_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(requests[0]!)).toContain(GOAL_WRITER_SENTENCE);
    expect(instructionOf(requests[1]!).startsWith(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(requests[1]!)).toContain(GOAL_CHECKER_SENTENCE);
    expect(written.outcome).toMatchObject({ outcome: "READY", body: ANSWER });
    expect(segments.map((segment) => segment.segmentId)).toEqual(["s1", "s2"]);
    // The goal and purpose lines speak only when the question says so, so a stated goal changes nothing sent.
    const fieldsOf = (request: ProviderCallRequest) => frameOf(request.packet).fields.map((entry) => [entry.name, entry.content]);
    expect(fieldsOf(requests[0]!)).toEqual(fieldsOf(plain.requests[0]!));
    expect(fieldsOf(requests[1]!)).toEqual(fieldsOf(plain.requests[1]!));
    expect(callsOf(plain.requests).map(([, , contractId]) => contractId)).toEqual(["report.answer.v6", "report.answer-check.v5"]);
  });

  it("a run without one asks the same report.answer.v6 and report.answer-check.v5, with the goal and purpose lines", async () => {
    const { gateway, requests } = team();
    await runPathsMainAnswer(inputOf({ gateway, goalStated: false }));
    expect(callsOf(requests).map(([, , contractId]) => contractId)).toEqual(["report.answer.v6", "report.answer-check.v5"]);
    expect(instructionOf(requests[0]!)).toContain(REPORT_WRITER_GOAL_AND_PURPOSE_SENTENCE);
    expect(instructionOf(requests[1]!)).toContain(REPORT_CHECKER_GOAL_AND_PURPOSE_CRITERION);
  });

  it("the run knows a goal was stated from the purpose lines' mark alone, never from the words", () => {
    expect(pathsGoalStated(null)).toBe(false);
    expect(pathsGoalStated({ place: "Cluj, Romania" })).toBe(false);
    expect(pathsGoalStated({ answers: [{ question: "Which region?", answer: "The north" }] })).toBe(false);
    // The care question's own words, or a line that says what the person cares about, unmarked: code reads nothing into them.
    expect(pathsGoalStated({ answers: [CARES], matters: "What I care about is: keeping bills low." })).toBe(false);
    expect(pathsGoalStated({ answers: [{ question: "Which region?", answer: "The north" }, { ...CARES, cares: true }] })).toBe(true);
    // An answer typed under "Other…" is a stated goal too, in any language.
    expect(pathsGoalStated({ answers: [{ question: "Ce contează cel mai mult pentru tine?", answer: "Facturi mai mici", cares: true }] })).toBe(true);
  });

  it("the mark rides the purpose lines: `cares: true` on an answer, nothing else; today's lines parse as before", () => {
    expect(PurposeLinesSchema.safeParse({ answers: [{ ...CARES, cares: true }] }).success).toBe(true);
    for (const bad of [false, "yes", 1, null]) {
      expect(PurposeLinesSchema.safeParse({ answers: [{ ...CARES, cares: bad }] }).success, String(bad)).toBe(false);
    }
    expect(PurposeLinesSchema.safeParse({ cares: true, answers: [CARES] }).success).toBe(false);
    expect(PurposeLinesSchema.parse({ answers: [CARES] })).toEqual({ answers: [CARES] });
  });

  // Task 50c lifts Task 50b's refusal of a later version with a stated goal: it now asks the later draft.
  it("a later version asks report.answer.later.v6 and report.answer-check.v5, goal or not, over the very same material", async () => {
    const earlier = Object.freeze({ version: 1, segments: Object.freeze(["Build the second pier for the summer months."]) });
    const material = dossierOf({ ...pathsInput(), earlier }).material;
    const write = async (goalStated: boolean) => {
      const { gateway, requests } = team();
      const maker = (providerRef: string) => Object.freeze({ provider: gateway, providerRef });
      const written = await writeOverallAnswer({ runId: RUN, subjectItemId: "s", contractHash: "h", maxRounds: 1, later: true, goalStated,
        writer: maker(HAIKU.providerRef), checker: maker(GLM.providerRef), backupCandidates: [], material,
        send: (author, request) => author.provider.call(request), guard: investigationReportGuard, log: () => undefined });
      return { written, requests };
    };
    const goal = await write(true);
    expect(goal.written.outcome).toMatchObject({ outcome: "READY", body: ANSWER });
    expect(callsOf(goal.requests).map(([, , contractId]) => contractId)).toEqual(["report.answer.later.v6", "report.answer-check.v5"]);
    expect(instructionOf(goal.requests[0]!).startsWith(REPORT_ANSWER_LATER_V6_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(goal.requests[0]!)).toContain(GOAL_WRITER_SENTENCE);
    expect(instructionOf(goal.requests[1]!).startsWith(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(goal.requests[1]!)).toContain(GOAL_CHECKER_SENTENCE);
    const plain = await write(false);
    expect(callsOf(plain.requests).map(([, , contractId]) => contractId)).toEqual(["report.answer.later.v6", "report.answer-check.v5"]);
    expect(instructionOf(plain.requests[0]!).startsWith(REPORT_ANSWER_LATER_V6_PROMPT_CONTRACT.instruction)).toBe(true);
    // The same material, the earlier answer included, field for field.
    const fieldsOf = (request: ProviderCallRequest) => frameOf(request.packet).fields.map((entry) => [entry.name, entry.content]);
    expect(fieldsOf(goal.requests[0]!)).toEqual(fieldsOf(plain.requests[0]!));
    expect(fieldsOf(goal.requests[1]!)).toEqual(fieldsOf(plain.requests[1]!));
    expect(fieldsOf(goal.requests[0]!).map(([name]) => name)).toContain("earlier_report");
  });

  it("the runner tells the main answer whether the person stated a goal, from the run's own purpose lines", () => {
    const runner = readFileSync(join(process.cwd(), "apps/runner/src/index.ts"), "utf8");
    const at = runner.indexOf("main = await runPathsMainAnswer({");
    expect(at).toBeGreaterThan(0);
    expect(runner.slice(at, runner.indexOf("});", at))).toContain("goalStated: pathsGoalStated(pathsPurposeLines)");
  });
});

/* ----------------------------------------------------------------- Task 50c: the later answers say it too */

// Task 50c (follow-up to Task 50b's review; the owner's "the main answer always says … how a stated goal fares" and Q4 "the final answer
// says how the person's goal fares"): the main answer's later versions (the update after a dig) and the person's report say it too. One
// more version, report.answer.later.v5: the sealed report.answer.later.v4 byte for byte with Task 50b's one marked sentence last, the form
// unchanged, checked by Task 50b's report.answer-check.v4; sealed with Task 50b's two (17 Nov). The update and the report learn of the
// goal from the ROOT debate's purpose lines (a dig's own are copies, Task 35).
describe("Task 50c: the later answers say how the goal fares too", () => {
  it("the later version: report.answer.later.v4 byte for byte with Task 50b's one sentence last; the form as it was; sealed", () => {
    expect(REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT.contractId).toBe("report.answer.later.v5");
    expect(REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT.instruction).toBe(`${REPORT_ANSWER_LATER_V4_PROMPT_CONTRACT.instruction}\n\n${GOAL_WRITER_SENTENCE}`);
    expect(REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT.answerForm).toBe(REPORT_ANSWER_LATER_V4_PROMPT_CONTRACT.answerForm);
    expect(Object.isFrozen(REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT)).toBe(true);
    expect(engineSealedContracts()).toContain(REPORT_ANSWER_LATER_V5_PROMPT_CONTRACT);
    // The new sentence is Task 50b's marked one, the same constant, never a second copy of its words.
    const source = readFileSync(join(process.cwd(), "packages/story/src/investigation-report.ts"), "utf8");
    expect(source).toContain("[REPORT_ANSWER_LATER_V4_PROMPT_CONTRACT.instruction, REPORT_WRITER_GOAL_SENTENCE].join(\"\\n\\n\"), REPORT_ANSWER_V3_FORM)");
    expect(source.split(GOAL_WRITER_SENTENCE)).toHaveLength(2);
  });

  it("the update and the report learn of a stated goal from the ROOT's purpose lines, read once with the rest of the question", () => {
    const sources = readFileSync(join(process.cwd(), "apps/runner/src/investigation-close-sources.ts"), "utf8");
    // One read for both: the closing's and the update's material are read by the investigation's root (path-climb-sources.ts hands
    // the tree the closing's own reader).
    expect(sources).toContain("const purpose = await purposeLinesOf(pool, root, ask.questionLine);");
    expect(sources).toContain("goalStated: pathsGoalStated(lines.data)");
    expect(sources).toContain("...(purpose.goalStated ? { goalStated: true } : {})");
    // The question the AIs read takes the place, time and purpose lines by name: the mark itself never reaches the material.
    expect(sources).toContain("question: Object.freeze({ line: ask.questionLine, place: purpose.place, time: purpose.time, purpose: purpose.purpose,");
    expect(readFileSync(join(process.cwd(), "apps/runner/src/path-climb-sources.ts"), "utf8")).toContain("answerInputOf: closing.investigationInputOf,");
  });
});

/* ----------------------------------------------------------------- seven full paths, in a 3-byte script */

const CJK = "中";
const CJK_QUESTION: PathRewriteQuestion = Object.freeze({ ...QUESTION, line: CJK.repeat(200) });
/** A full path: a long answer so far, the person's own 1000-character path, 30 long points (a third disputed), each citing a page. */
function fullPath(no: number): PathsDossierPath {
  return pathOf(no, {
    title: CJK.repeat(30), question: CJK.repeat(1000), ownWords: [CJK.repeat(1000)],
    outcome: ready(CJK.repeat(200), "PARTLY_HELD", { text: { line: CJK.repeat(200), summary: CJK.repeat(3000), fate: "PARTLY_HELD" } }),
    points: Array.from({ length: 30 }, (_, at) => point(`c${String(no)}-${String(at)}`, CJK.repeat(300), "STILL_ARGUED", { disputed: at % 3 === 0 })),
    sources: Array.from({ length: 30 }, (_, at) => ({ pointId: `c${String(no)}-${String(at)}`, site: `site${String(no)}.example`, link: null,
      title: CJK.repeat(20), quote: `${String(at)}${CJK.repeat(200)}`, line: CJK.repeat(100) }))
  });
}
const SEVEN: readonly PathsDossierPath[] = Object.freeze([1, 2, 3, 4, 5, 6, 7].map(fullPath));
const BIG_ANSWER = JSON.stringify({ segments: [{ text: CJK.repeat(3000), rests_on: ["A1"] }, { text: CJK.repeat(3000), rests_on: ["A7"] }] });
const BIG_OBJECTION = JSON.stringify({ satisfied: false, problem: CJK.repeat(2000), part: "segments" });
/** The update writer's reply (answer-update v1): the big answer, with what moved, at its longest. */
const BIG_UPDATE = JSON.stringify({ ...(JSON.parse(BIG_ANSWER) as object), moved: `${CJK.repeat(300)}。`, settled: "", still_open: null });

/* Task 50c: the later answers over the same seven paths. */
const SEVEN_INPUT: DossierInput = pathsDossierInput({ runId: RUN, question: CJK_QUESTION, paths: SEVEN, answerWords: 300 });
const BIG_STORY = JSON.stringify({ short_answer: CJK.repeat(3000), what_would_change: CJK.repeat(3000), how_it_went: [],
  still_open: [CJK.repeat(1000), CJK.repeat(1000)] });
const BIG_STORY_OBJECTION = JSON.stringify({ satisfied: false, problem: CJK.repeat(2000), part: "short_answer", misleading: true });
const SATISFIED_STORY = JSON.stringify({ satisfied: true, problem: null, part: null, misleading: false });
const MORE_DIG = "66666666-6666-4666-8666-666666666666";
/** A main-answer version already stored, so the next one is a later version (made up). */
const STORED_VERSION: MainAnswerUpdateRead = Object.freeze({ update_id: "77777777-7777-4777-8777-777777777777", answer_seq: 1,
  based_on_update_id: null, trigger_kind: "PATH_ADDED", trigger_id: "88888888-8888-4888-8888-888888888888",
  trigger_run_id: "88888888-8888-4888-8888-888888888888", paid_by_owner_ref: null, outcome: "READY", failure_code: null,
  recorded_at: "2026-11-05T10:00:00.000Z", content: null });
const rolesOver = (gateway: ProviderGateway) => Object.freeze({
  resolveProvider: (roleRef: string) => (roleRef === HAIKU.providerRef || roleRef === GLM.providerRef ? { provider: gateway, providerRef: roleRef } : null),
  backupCandidates: [], backupMakers: []
});

/**
 * The tree's runner (path-climb.ts) for one '+ N more' dig of this run, with a version already stored (so the update is a later version,
 * its earlier answer a big one), the read's `goalStated` as the ROOT's purpose lines would say; both members are this file's gateway.
 */
function updateTreeOf(gateway: ProviderGateway, input: DossierInput, goalStated: boolean) {
  const recorded: MainAnswerUpdateRecord[] = [];
  const refused = async (): Promise<never> => { throw new Error("test: not read here"); };
  const ports: TreeUpdatePorts = {
    tree: {
      takeTurn: refused, readTurn: refused, record: refused, readLine: async () => [], readClimbNext: async () => null,
      recordMainAnswer: async (record: MainAnswerUpdateRecord) => { recorded.push(record); return Object.freeze({ outcome: "RECORDED" as const, answerSeq: 2 }); },
      readMainAnswers: async () => [STORED_VERSION], markDigSettled: async () => undefined
    },
    digOf: async () => null, ownRewriteOf: async () => null, parentPathOf: refused, childOf: refused, sealUpdate: refused,
    sealMainAnswer: async (_rootRunId: string, updateId: string) => Object.freeze({ envelope: { sealed: updateId } as never, attestation: Buffer.from("made-up") }),
    openMainAnswer: async () => [CJK.repeat(3000), CJK.repeat(3000)],
    answerInputOf: async (_rootRunId, earlier) => Object.freeze({ input: { ...input, earlier }, free: false, questionLine: input.question.line,
      endGame: null, ...(goalStated ? { goalStated: true } : {}) }),
    payerOf: async () => null, answerSpentMicros: async () => 0,
    addedPathOf: async (runId: string) => (runId === MORE_DIG ? Object.freeze({ rootRunId: RUN, positionRef: "more-kp07", free: false }) : null)
  };
  const settings: TreeUpdateSettings = { ports, writerRoleRef: HAIKU.providerRef, checkerRoleRef: GLM.providerRef, roles: rolesOver(gateway) };
  return { settings, recorded };
}

/** The closing's world (investigation-close-world.ts) over the seven paths; both members are this file's gateway; `goalStated` as the root says. */
function reportSettingsOf(gateway: ProviderGateway, store: ReturnType<typeof memoryReports>, goalStated: boolean): InvestigationCloseSettings {
  const base = settingsOver({ store, vendors: closingTeam(), dossier: SEVEN_INPUT });
  return { ...base, roles: rolesOver(gateway), sources: { inputOf: async (closing, earlier) => {
    const read = await base.sources.inputOf(closing, earlier);
    return read === null || !goalStated ? read : { ...read, goalStated: true };
  } } };
}

describe("seven full paths in \"中\"", () => {
  it("every body sent, round 2's included, stays at or under 195,904 bytes; every path keeps its line and fate", async () => {
    const byBytes = dossierOf(pathsDossierInput({ runId: RUN, question: CJK_QUESTION, paths: SEVEN, answerWords: 300 }));
    expect(byBytes.ladderStep).toBeGreaterThan(1);
    expect(byBytes.leftOut).toBeGreaterThan(0);
    let checked = 0;
    const { gateway, requests, sent } = team(() => BIG_ANSWER, () => { checked += 1; return checked === 1 ? BIG_OBJECTION : SATISFIED; });
    const { written } = await runPathsMainAnswer(inputOf({ gateway, question: CJK_QUESTION, paths: SEVEN }));
    expect(requests).toHaveLength(4);
    expect(written.outcome.outcome).toBe("READY");
    for (const one of sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
    const first = JSON.parse(frameOf(requests[0]!.packet).fields.find((entry) => entry.name === "first_debate")!.content) as { paths: Array<{ ref: string; fate: string }> };
    expect(first.paths.map((path) => [path.ref, path.fate])).toEqual([1, 2, 3, 4, 5, 6, 7].map((no) => [`A${String(no)}`, "PARTLY_HELD"]));
  });

  // Review of Task 50b (plan Review Focus 5): the goal versions' longer instructions ride the same largest material, so their bodies,
  // round 2's included, stay at or under the line too.
  it("with a stated goal (report.answer.v6, report.answer-check.v5), every body sent, round 2's included, stays at or under 195,904 bytes", async () => {
    let checked = 0;
    const { gateway, requests, sent } = team(() => BIG_ANSWER, () => { checked += 1; return checked === 1 ? BIG_OBJECTION : SATISFIED; });
    const { written } = await runPathsMainAnswer(inputOf({ gateway, question: CJK_QUESTION, paths: SEVEN, goalStated: true }));
    expect(callsOf(requests).map(([, , contractId]) => contractId))
      .toEqual(["report.answer.v6", "report.answer-check.v5", "report.answer.v6", "report.answer-check.v5"]);
    expect(written.outcome.outcome).toBe("READY");
    expect(sent.length).toBeGreaterThanOrEqual(4);
    for (const one of sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
  });

  // Task 50c (plan Review Focus 5): the later answers with a stated goal read the same largest material and an earlier answer of their
  // own beside it. The main-answer update after a dig (a later version, report.answer.later.v5) and the person's report (version 1 with
  // report.answer.v5, version 2 with report.answer.later.v5, each with its story and the story's check), every check objecting once:
  // every body sent, round 2's and any repair's included, stays at or under the line.
  it("Task 50c: the update after a dig, a later version with a stated goal, sends every body at or under 195,904 bytes", async () => {
    let checked = 0;
    const { gateway, requests, sent } = team(() => BIG_UPDATE, () => { checked += 1; return checked === 1 ? BIG_OBJECTION : SATISFIED; });
    const update = updateTreeOf(gateway, SEVEN_INPUT, true);
    expect(await advanceTree(update.settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    // The update's own writer: the v6 later writer's words and what moved.
    expect(callsOf(requests).map(([key, , contractId]) => [key, contractId])).toEqual([
      ["ANSWER_UPDATE:ANSWER:1", "answer-update.later.v1"], ["ANSWER_UPDATE:ANSWER_CHECK:1", "answer-update-check.v1"],
      ["ANSWER_UPDATE:ANSWER:2", "answer-update.later.v1"], ["ANSWER_UPDATE:ANSWER_CHECK:2", "answer-update-check.v1"]]);
    expect(update.recorded.map((record) => [record.outcome, record.rounds])).toEqual([["READY", 2]]);
    const writer = new Map(frameOf(requests[0]!.packet).fields.map((entry) => [entry.name, entry.content] as const));
    expect(JSON.parse(writer.get("earlier_report")!)).toMatchObject({ version: 1 });
    // Review of Task 50c: the goal versions rode the largest material the line allows: the dossier, its earlier answer beside it, was cut
    // down the ladder to fit, and the writer read exactly that.
    const largest = dossierOf({ ...SEVEN_INPUT, earlier: Object.freeze({ version: 1, segments: Object.freeze([CJK.repeat(3000), CJK.repeat(3000)]) }) });
    expect(largest.ladderStep).toBeGreaterThan(1);
    expect(largest.leftOut).toBeGreaterThan(0);
    // The update's writer reads `this_dig` too, before the length line: the dig added a path, whose card this fixture does not name.
    expect([...writer]).toEqual(withThisDig(largest.material, { ref: null, addsPath: true, dug: null }).answerWriter.map((entry) => [entry.name, entry.content]));
    expect(sent.length).toBeGreaterThanOrEqual(4);
    for (const one of sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
  });

  it("Task 50c: the report with a stated goal, version 1 and version 2, its story and the story's check, sends every body at or under 195,904 bytes", async () => {
    const store = memoryReports();
    const checks = new Map<string, number>();
    const { gateway, requests, sent } = team(
      (request) => (frameOf(request.packet).contractId.startsWith("report.story") ? BIG_STORY : BIG_ANSWER),
      (request) => {
        const contractId = frameOf(request.packet).contractId;
        const at = (checks.get(contractId) ?? 0) + 1;
        checks.set(contractId, at);
        const story = contractId === "report.story-check.v3";
        return at % 2 === 1 ? (story ? BIG_STORY_OBJECTION : BIG_OBJECTION) : (story ? SATISFIED_STORY : SATISFIED);
      });
    for (const version of [1, 2]) expect(await closeInvestigation(reportSettingsOf(gateway, store, true), closingOf(version))).toBe("RECORDED");
    const step = (writer: string) => [writer, "report.answer-check.v5", writer, "report.answer-check.v5",
      "report.story.v4", "report.story-check.v3", "report.story.v4", "report.story-check.v3", "report.graphic.v1"];
    expect(callsOf(requests).map(([, , contractId]) => contractId)).toEqual([...step("report.answer.v6"), ...step("report.answer.later.v6")]);
    expect(store.records.map((record) => [record.reportVersion, record.outcome, record.storyOutcome, record.answerRounds, record.storyRounds]))
      .toEqual([[1, "READY", "READY", 2, 2], [2, "READY", "READY", 2, 2]]);
    // Review of Task 50c: each version's goal writer read the largest material the line allows (the dossier cut down the ladder to fit).
    const v1Writer = frameOf(requests[0]!.packet).fields.map((entry) => [entry.name, entry.content]);
    expect(v1Writer).toEqual(dossierOf(SEVEN_INPUT).material.answerWriter.map((entry) => [entry.name, entry.content]));
    for (const at of [0, 9]) expect(frameOf(requests[at]!.packet).fields.map((entry) => entry.name), String(at)).toContain("left_out");
    expect(sent.length).toBeGreaterThanOrEqual(18);
    for (const one of sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
  });

  it("a real count of 99,000 moves the dossier one ladder place down, logged with its place", async () => {
    const input = pathsDossierInput({ runId: RUN, question: CJK_QUESTION, paths: SEVEN, answerWords: 300 });
    const byBytes = dossierOf(input);
    // Close to the line by the bytes, so the real count is asked.
    expect((byBytes.bodyBytes + INVESTIGATION_REPORT_ROUND_TWO_ROOM_BYTES) / 2).toBeGreaterThanOrEqual(ANTHROPIC_TOKEN_COUNT.fromEstimate);
    const countOnce = (): TokenCounter => {
      let asked = 0;
      return async () => { asked += 1; return asked === 1 ? 99_000 : 50_000; };
    };
    const logged: Array<[string, Record<string, unknown>]> = [];
    const fitted = await fitDossierToTokenLine(input, countOnce(), (event, detail) => { logged.push([event, detail]); }) as Dossier;
    expect(fitted.ladderAt).toBe(byBytes.ladderAt + 1);
    expect(logged).toEqual([["INVESTIGATION_REPORT_OVER_THE_TOKEN_LINE", { ladderAt: byBytes.ladderAt }]]);
    // The main answer fits its material the same way: its writer reads the place below.
    const lower = buildInvestigationDossier(input, { fromLadderAt: byBytes.ladderAt + 1 }) as Dossier;
    // Not vacuous: the place below holds less (some of the ladder's places repeat one another on a dossier without digs).
    expect(lower.fingerprint).not.toBe(byBytes.fingerprint);
    const runLog: Array<[string, Record<string, unknown>]> = [];
    const { gateway, requests } = team(() => BIG_ANSWER);
    await runPathsMainAnswer(inputOf({ gateway, question: CJK_QUESTION, paths: SEVEN, tokenCount: countOnce(),
      log: (event, detail) => { runLog.push([event, detail]); } }));
    const writerFields = frameOf(requests[0]!.packet).fields.map((entry) => [entry.name, entry.content]);
    expect(writerFields).toEqual(lower.material.answerWriter.map((entry) => [entry.name, entry.content]));
    expect(runLog).toContainEqual(["INVESTIGATION_REPORT_OVER_THE_TOKEN_LINE", { runId: RUN, ladderAt: byBytes.ladderAt }]);
  });
});

/* ----------------------------------------------------------------- the backup checker */

describe("a path run's main answer whose checker cannot be reached", () => {
  const DEEPSEEK = Object.freeze({ providerRef: "ref-deepseek", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", maker: "DeepSeek" });
  const unreachable: Answer = (request) => {
    if (request.providerRef === GLM.providerRef) throw new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:dead");
    return SATISFIED;
  };
  /** The run's members as the runner hands them over: each called through the paths' one gateway. */
  const backupsOver = (gateway: ProviderGateway) => Object.freeze({
    candidates: [HAIKU, GLM, DEEPSEEK].map((member) => Object.freeze({ provider: gateway, providerRef: member.providerRef, maker: member.maker }))
  });

  it("a third company checks it at POST_COMPOSE_R9:EVALUATOR:1:BACKUP, on the served lane, with the very same packet; the segments are served", async () => {
    const { gateway, requests } = team(() => JSON.stringify(ANSWER), unreachable);
    const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
    const { written, segments } = await runPathsMainAnswer(inputOf({ gateway, checkerBackups: backupsOver(gateway),
      log: (event, detail) => { logged.push({ event, detail }); } }));
    expect(requests.map((request) => [request.callSiteKey, request.providerRef, request.role, request.lane])).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU.providerRef, "SYNTHESIZER", "served"],
      ["POST_COMPOSE_R9:EVALUATOR:1", GLM.providerRef, "EVALUATOR", "served"],
      ["POST_COMPOSE_R9:EVALUATOR:1:BACKUP", DEEPSEEK.providerRef, "EVALUATOR", "served"]]);
    expect(requests[2]!.packet).toEqual(requests[1]!.packet);
    expect([requests[2]!.contractHash, requests[2]!.bound]).toEqual([requests[1]!.contractHash, requests[1]!.bound]);
    expect(written.outcome).toMatchObject({ outcome: "READY", body: ANSWER });
    expect(written.rounds[0]!.checker?.callSiteKey).toBe("POST_COMPOSE_R9:EVALUATOR:1:BACKUP");
    expect(segments.length).toBeGreaterThan(0);
    expect(logged.find((entry) => entry.event === "STORY_CHECKER_BACKUP_USED")?.detail).toMatchObject({
      step: "INVESTIGATION_REPORT_ANSWER_CHECK", signal: "UNREACHABLE", firstModel: GLM.providerRef, backupModel: DEEPSEEK.providerRef });
  });

  it("at most two backup checkers per check: when both fail too, a third company is never asked and the check ends unchecked", async () => {
    const MIMO = Object.freeze({ providerRef: "ref-mimo", model: "XiaomiMiMo/MiMo-V2.6-Pro", maker: "Xiaomi" });
    const QWEN = Object.freeze({ providerRef: "ref-qwen", model: "Qwen/Qwen3.8-Flash", maker: "Alibaba" });
    const dead = new Set<string>([GLM.providerRef, DEEPSEEK.providerRef, MIMO.providerRef]);
    const failing: Answer = (request) => {
      if (dead.has(request.providerRef)) throw new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:dead");
      return SATISFIED;
    };
    const { gateway, requests } = team(() => JSON.stringify(ANSWER), failing);
    const wide = Object.freeze({ candidates: [HAIKU, GLM, DEEPSEEK, MIMO, QWEN]
      .map((member) => Object.freeze({ provider: gateway, providerRef: member.providerRef, maker: member.maker })) });
    const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
    await runPathsMainAnswer(inputOf({ gateway, free: true, checkerBackups: wide,
      log: (event, detail) => { logged.push({ event, detail }); } }));
    expect(requests.filter((request) => request.callSiteKey === "POST_COMPOSE_R9:EVALUATOR:1:BACKUP").map((request) => request.providerRef))
      .toEqual([DEEPSEEK.providerRef, MIMO.providerRef]);
    expect(requests.some((request) => request.providerRef === QWEN.providerRef)).toBe(false);
    expect(logged.filter((entry) => entry.event === "STORY_CHECKER_BACKUP_UNAVAILABLE").map((entry) => entry.detail.reason)).toEqual(["LIMIT_REACHED"]);
  });

  // Before the main answer had backup writers this read "still no backup writer … whatever lists are handed over": the checkers'
  // list alone still asks no writer; the writers' own list does (below).
  it("with the checkers' list alone, no backup writer: a writer that cannot answer is FAILED", async () => {
    const { gateway, requests } = team(() => "not json");
    const { written } = await runPathsMainAnswer(inputOf({ gateway, free: true, checkerBackups: backupsOver(gateway) }));
    expect(requests.map((request) => request.callSiteKey)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1"]);
    expect(written.outcome.outcome).toBe("FAILED");
  });

  it("without the lists, today's main answer: FAILED with no backup asked", async () => {
    const { gateway, requests } = team(() => JSON.stringify(ANSWER), unreachable);
    const { written } = await runPathsMainAnswer(inputOf({ gateway }));
    expect(requests.map((request) => request.callSiteKey)).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1"]);
    expect(written.outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_TRANSPORT_DEATH" });
  });

  it("the runner hands the paths' members to every answer so far and to the main answer, each called through the paths' gateway", () => {
    const runner = readFileSync(join(process.cwd(), "apps/runner/src/index.ts"), "utf8");
    const main = runner.indexOf("main = await runPathsMainAnswer({");
    // The main answer's backup checkers and writers are the same members, in the run's panel order, each called through the paths'
    // gateway behind the main answer's own replay (what an earlier copy's calls got answered comes back from the record).
    expect(runner.slice(main, runner.indexOf("});", main))).toContain("checkerBackups: mainAnswerCheckerBackups");
    expect(runner.slice(main, runner.indexOf("});", main))).toContain("writerBackups: mainAnswerWriterBackups");
    expect(runner).toContain("readReplayBook(this.pool, run.runId, PATHS_MAIN_ANSWER_SUBJECT);");
    expect(runner).toContain("const mainAnswerBook = await mainAnswerBookOnce();");
    // The members' own list, or, for who has an answer on record there and is away now, that list with them on it.
    expect(runner).toContain("const answerBackups = members === pathsFinalMembers ? pathsCheckerBackups : pathsCheckerBackupsOf(members);");
    expect(runner).toContain("const mainAnswerBackupsOf = (answered: readonly string[], askedFirst = answered): StoryCheckerBackups => Object.freeze({ ...answerBackups,");
    const base = runner.indexOf("const pathOutcomesBase");
    expect(runner.slice(base, runner.indexOf("});", base))).toContain("checkerBackups: pathsCheckerBackups");
  });
});

describe("a path run's main answer whose writer used up its tries at the correction, then went away", () => {
  const DEEPSEEK = Object.freeze({ providerRef: "ref-deepseek", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", maker: "DeepSeek" });
  const CORRECTION = "COMPOSER:SYNTHESIZER:RETRY:2";

  it("whoever corrects it has tries of its own: the writer's, counted at the same call site, do not stop it", async () => {
    const { gateway: answers, requests } = team(() => JSON.stringify(ANSWER), (request) => (request.callSiteKey.endsWith(":1") ? OBJECTION : SATISFIED));
    // As the runner's own count: a request's tries are those of the whole call site, or, in the scope "actor", its AI's alone.
    const spentThere = [HAIKU.providerRef, HAIKU.providerRef, HAIKU.providerRef];
    const gateway: ProviderGateway = { async call(request) {
      if (request.callSiteKey !== CORRECTION) return answers.call(request);
      if (request.providerRef === HAIKU.providerRef) return awayGateway(HAIKU.providerRef, "ledger:last").call(request);
      const spent = spentThere.filter((ref) => request.attemptScope !== "actor" || ref === request.providerRef).length;
      if (spent >= request.bound.maxAttempts) throw new TypedDomainError("CALL_BUDGET_EXHAUSTED", request.subjectItemId);
      return answers.call(request);
    } };
    const candidates = [HAIKU, GLM, DEEPSEEK].map((member) => Object.freeze({ provider: gateway, providerRef: member.providerRef, maker: member.maker }));
    const { written } = await runPathsMainAnswer(inputOf({ gateway, revisionStandIns: { candidates, neverAsked: refusedUnsent, correctedBy: () => null } }));
    expect(requests.map((request) => [request.callSiteKey, request.providerRef])).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU.providerRef], ["POST_COMPOSE_R9:EVALUATOR:1", GLM.providerRef],
      [CORRECTION, DEEPSEEK.providerRef], ["POST_COMPOSE_R9:EVALUATOR:2", GLM.providerRef]]);
    expect(requests[2]!.bound.maxAttempts).toBeLessThanOrEqual(spentThere.length);
    expect(written.outcome.outcome).toBe("READY");
  });
});

/* ----------------------------------------------------------------- the backup writer */

describe("a path run's main answer whose writer gives no draft", () => {
  const DEEPSEEK = Object.freeze({ providerRef: "ref-deepseek", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", maker: "DeepSeek" });
  const MIMO = Object.freeze({ providerRef: "ref-mimo", model: "XiaomiMiMo/MiMo-V2.6-Pro", maker: "Xiaomi" });
  /** The run's members in panel order, each called through the paths' one gateway: Haiku's and GLM's companies never write in Haiku's place. */
  const membersOver = (gateway: ProviderGateway) => Object.freeze({
    candidates: [HAIKU, GLM, DEEPSEEK, MIMO].map((entry) => Object.freeze({ provider: gateway, providerRef: entry.providerRef, maker: entry.maker }))
  });
  /** Haiku's draft as `haiku` says; every other writer answers. */
  const writers = (haiku: Answer): Answer => (request, attempt) =>
    request.providerRef === HAIKU.providerRef ? haiku(request, attempt) : JSON.stringify(ANSWER);

  it("Haiku's reply refused after every repair: a writer of a third company writes it on the round after Haiku's, GLM checks it, the segments are served", async () => {
    const { gateway, requests } = team(writers(() => "not json"));
    const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
    const { written, segments } = await runPathsMainAnswer(inputOf({ gateway, free: true, checkerBackups: membersOver(gateway),
      writerBackups: membersOver(gateway), log: (event, detail) => { logged.push({ event, detail }); } }));
    expect(requests.map((request) => [request.callSiteKey, request.providerRef, request.role, request.lane])).toEqual([
      ["COMPOSER:SYNTHESIZER:INITIAL:1", HAIKU.providerRef, "SYNTHESIZER", "served"],
      ["COMPOSER:SYNTHESIZER:RETRY:2", DEEPSEEK.providerRef, "SYNTHESIZER", "served"],
      ["POST_COMPOSE_R9:EVALUATOR:2", GLM.providerRef, "EVALUATOR", "served"]]);
    // The same material: the backup writer is asked exactly what Haiku was.
    expect(frameOf(requests[1]!.packet).fields).toEqual(frameOf(requests[0]!.packet).fields);
    expect(written.outcome).toMatchObject({ outcome: "READY", body: ANSWER, servedRound: 2 });
    expect(written.backup).toEqual({ code: "STORY_BACKUP_USED", signal: "UNUSABLE", firstModel: HAIKU.providerRef });
    expect(segments.length).toBeGreaterThan(0);
    expect(logged.find((entry) => entry.event === "STORY_BACKUP_USED")?.detail).toMatchObject({
      runId: RUN, step: "INVESTIGATION_REPORT_ANSWER", signal: "UNUSABLE", firstModel: HAIKU.providerRef, backupModel: DEEPSEEK.providerRef });
  });

  it("Haiku cut off at its limit with no room left: the backup writes on a paid plan's rounds 3 and 4", async () => {
    const cutOff = () => { throw new ProviderContentUnacceptedError(2, "LENGTH_EXCEEDED", "LENGTH_EXCEEDED", "raw:cut", "ledger:cut",
      { cutOffs: 2, lastAtLowestLevel: true }); };
    const gateway: ProviderGateway = { async call(request) {
      if (request.providerRef === HAIKU.providerRef) cutOff();
      return resultOf(request, isWriter(request) ? JSON.stringify(ANSWER) : SATISFIED);
    } };
    const asked: string[] = [];
    const watched: ProviderGateway = { call: (request) => { asked.push(`${request.callSiteKey} ${request.providerRef}`); return gateway.call(request); } };
    const { written } = await runPathsMainAnswer(inputOf({ gateway: watched, writerBackups: membersOver(watched) }));
    expect(asked).toEqual([`COMPOSER:SYNTHESIZER:INITIAL:1 ${HAIKU.providerRef}`, `COMPOSER:SYNTHESIZER:RETRY:3 ${DEEPSEEK.providerRef}`,
      `POST_COMPOSE_R9:EVALUATOR:3 ${GLM.providerRef}`]);
    expect(written.outcome).toMatchObject({ outcome: "READY", servedRound: 3 });
    expect(written.backup).toMatchObject({ signal: "OUT_OF_ROOM", firstModel: HAIKU.providerRef });
  });

  it("each company in turn: a backup refused too hands the answer to the next; none left, FAILED (the paths' own lines are served)", async () => {
    const both = team((request) => (request.providerRef === MIMO.providerRef ? JSON.stringify(ANSWER) : "not json"));
    const answered = await runPathsMainAnswer(inputOf({ gateway: both.gateway, free: true, writerBackups: membersOver(both.gateway) }));
    expect(both.requests.filter(isWriter).map((request) => request.providerRef)).toEqual([HAIKU.providerRef, DEEPSEEK.providerRef, MIMO.providerRef]);
    expect(answered.written.outcome.outcome).toBe("READY");
    const none = team(() => "not json");
    const failed = await runPathsMainAnswer(inputOf({ gateway: none.gateway, free: true, writerBackups: membersOver(none.gateway) }));
    expect(none.requests.map((request) => request.providerRef)).toEqual([HAIKU.providerRef, DEEPSEEK.providerRef, MIMO.providerRef]);
    expect(failed.written.outcome.outcome).toBe("FAILED");
    expect(failed.segments).toEqual([]);
  });

  it("at most two backup writers, each of another company: a third is never asked, even when the run has more", async () => {
    const QWEN = Object.freeze({ providerRef: "ref-qwen", model: "Qwen/Qwen3.8-Flash", maker: "Alibaba" });
    const TWIN = Object.freeze({ providerRef: "ref-deepseek-twin", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", maker: "DeepSeek" });
    const refusedAll = team(() => "not json");
    const wide = (gateway: ProviderGateway) => Object.freeze({ candidates: [HAIKU, GLM, DEEPSEEK, TWIN, MIMO, QWEN]
      .map((entry) => Object.freeze({ provider: gateway, providerRef: entry.providerRef, maker: entry.maker })) });
    const { written } = await runPathsMainAnswer(inputOf({ gateway: refusedAll.gateway, free: true, writerBackups: wide(refusedAll.gateway) }));
    // DeepSeek's second model is its company again, so the two are DeepSeek and MiMo; Qwen is never asked.
    expect(refusedAll.requests.map((request) => request.providerRef)).toEqual([HAIKU.providerRef, DEEPSEEK.providerRef, MIMO.providerRef]);
    expect(written.outcome.outcome).toBe("FAILED");
  });

  /**
   * A RESUMED COPY. The main answer's attempts are counted per AI and call site under one subject across copies, and its calls are
   * replayed from that subject's record (the runner's `mainAnswerBook`). Haiku's allowance spent by the lost copy is SPENT_EARLIER,
   * as the classic answer's backups read it: the backup writer it is owed is asked, and what the lost copy got from it is handed back.
   */
  const spentEarlier = () => new TypedDomainError("CALL_BUDGET_EXHAUSTED", "the call site's attempts are spent");

  it("a resumed copy whose Haiku allowance the lost copy spent: the backup writer is asked (SPENT_EARLIER), not lost", async () => {
    const asked: string[] = [];
    const gateway: ProviderGateway = { async call(request) {
      asked.push(`${request.callSiteKey} ${request.providerRef}`);
      if (request.providerRef === HAIKU.providerRef) throw spentEarlier();
      return resultOf(request, isWriter(request) ? JSON.stringify(ANSWER) : SATISFIED);
    } };
    const { written } = await runPathsMainAnswer(inputOf({ gateway, free: true, writerBackups: membersOver(gateway) }));
    expect(asked).toEqual([`COMPOSER:SYNTHESIZER:INITIAL:1 ${HAIKU.providerRef}`, `COMPOSER:SYNTHESIZER:RETRY:2 ${DEEPSEEK.providerRef}`,
      `POST_COMPOSE_R9:EVALUATOR:2 ${GLM.providerRef}`]);
    expect(written.outcome).toMatchObject({ outcome: "READY", servedRound: 2 });
    expect(written.backup).toEqual({ code: "STORY_BACKUP_USED", signal: "SPENT_EARLIER", firstModel: HAIKU.providerRef });
  });

  it("replay: the lost copy's backup writer answered; the resumed copy gets the same answer and check from the record, buying neither again", async () => {
    // The lost copy: Haiku's reply refused after every repair, DeepSeek writes, GLM checks; each answered call is recorded.
    const recorded: RecordedAttempt[] = [];
    const recording = (inner: ProviderGateway): ProviderGateway => ({ async call(request) {
      const at = recorded.length + 1;
      const attempt = (outcome: string, content: string | null): RecordedAttempt => Object.freeze({ callSiteKey: request.callSiteKey,
        actorRef: request.providerRef, outcome, ledgerEntryRef: `ledger-${String(at)}`, rawArtifactRef: content === null ? null : `raw-${String(at)}`,
        thinkingLevel: null, contractHash: request.contractHash,
        promptFingerprint: canonicalPromptFingerprint(passageRecordedPacket(request.runId, request.packet).messages),
        // The vendor's own reply bytes, as the gateway keeps them (`raw_artifact.raw_text`).
        artifact: content === null ? null : { rawText: JSON.stringify({ id: `reply-${String(at)}`, model: "test",
          choices: [{ message: { content }, finish_reason: "stop" }] }), provider: "openai-compatible-http", modelId: "test", maker: "test",
        modelVersion: null, thinkingTokens: null, attempt: 1 } });
      try {
        const result = await inner.call(request);
        recorded.push(attempt("OK", result.content));
        return result;
      } catch (error) {
        recorded.push(attempt("FAILED", null));
        throw error;
      }
    } });
    const lost = team(writers(() => "not json"));
    const first = recording(lost.gateway);
    const before = await runPathsMainAnswer(inputOf({ gateway: first, free: true, writerBackups: membersOver(first) }));
    expect(before.written.outcome).toMatchObject({ outcome: "READY", servedRound: 2 });
    // The resumed copy: Haiku's allowance is spent (the counting gateway refuses it); nothing else may be sent.
    const sent: string[] = [];
    const fresh: ProviderGateway = { async call(request) {
      sent.push(`${request.callSiteKey} ${request.providerRef}`);
      if (request.providerRef === HAIKU.providerRef) throw spentEarlier();
      return resultOf(request, isWriter(request) ? JSON.stringify(ANSWER) : SATISFIED);
    } };
    const book = createReplayBook({ calls: recordedCalls(recorded), earlierNodes: [] });
    const again = replayingGateway(book, fresh);
    const after = await runPathsMainAnswer(inputOf({ gateway: again, free: true, writerBackups: membersOver(again) }));
    expect(sent).toEqual([`COMPOSER:SYNTHESIZER:INITIAL:1 ${HAIKU.providerRef}`]);
    expect(after.written.outcome).toMatchObject({ outcome: "READY", body: ANSWER, servedRound: 2 });
    expect(after.written.backup).toMatchObject({ signal: "SPENT_EARLIER", firstModel: HAIKU.providerRef });
  });

  it("replay after an upload that sorts another backup first: the lost copy's backup keeps its place, so nothing is bought twice", async () => {
    // The lost copy: its release's rows put DeepSeek before MiMo; Haiku's reply is refused, DeepSeek writes, GLM checks.
    const recorded: RecordedAttempt[] = [];
    const recording = (inner: ProviderGateway): ProviderGateway => ({ async call(request) {
      const at = recorded.length + 1;
      const attempt = (outcome: string, content: string | null): RecordedAttempt => Object.freeze({ callSiteKey: request.callSiteKey,
        actorRef: request.providerRef, outcome, ledgerEntryRef: `ledger-${String(at)}`, rawArtifactRef: content === null ? null : `raw-${String(at)}`,
        thinkingLevel: null, contractHash: request.contractHash,
        promptFingerprint: canonicalPromptFingerprint(passageRecordedPacket(request.runId, request.packet).messages),
        artifact: content === null ? null : { rawText: JSON.stringify({ id: `reply-${String(at)}`, model: "test",
          choices: [{ message: { content }, finish_reason: "stop" }] }), provider: "openai-compatible-http", modelId: "test", maker: "test",
        modelVersion: null, thinkingTokens: null, attempt: 1 } });
      try {
        const result = await inner.call(request);
        recorded.push(attempt("OK", result.content));
        return result;
      } catch (error) {
        recorded.push(attempt("FAILED", null));
        throw error;
      }
    } });
    const lost = recording(team(writers(() => "not json")).gateway);
    const before = await runPathsMainAnswer(inputOf({ gateway: lost, free: true, writerBackups: membersOver(lost) }));
    expect(before.written.outcome).toMatchObject({ outcome: "READY", servedRound: 2 });
    expect(recorded.filter((entry) => entry.outcome === "OK" && entry.callSiteKey === "COMPOSER:SYNTHESIZER:RETRY:2").map((entry) => entry.actorRef))
      .toEqual([DEEPSEEK.providerRef]);
    /** The resumed copy, after an upload whose rows put MiMo first: the members as cheapest first would now give them. */
    const resumed = async (keepTheEarlierChoice: boolean) => {
      const sent: string[] = [];
      const fresh: ProviderGateway = { async call(request) {
        sent.push(`${request.callSiteKey} ${request.providerRef}`);
        if (request.providerRef === HAIKU.providerRef) throw new TypedDomainError("CALL_BUDGET_EXHAUSTED", "spent by the lost copy");
        return resultOf(request, isWriter(request) ? JSON.stringify(ANSWER) : SATISFIED);
      } };
      const book = createReplayBook({ calls: recordedCalls(recorded), earlierNodes: [] });
      const gateway = replayingGateway(book, fresh);
      const newOrder = [HAIKU, GLM, MIMO, DEEPSEEK].map((entry) => Object.freeze({ provider: gateway, providerRef: entry.providerRef, maker: entry.maker }));
      const candidates = keepTheEarlierChoice
        ? askedFirstThenCheapest(newOrder, (entry) => entry.providerRef, () => undefined, book.answeredBy((key) => key.startsWith("COMPOSER:SYNTHESIZER:")))
        : newOrder;
      const { written } = await runPathsMainAnswer(inputOf({ gateway, free: true, writerBackups: { candidates } }));
      return { sent, written };
    };
    const kept = await resumed(true);
    expect(kept.sent).toEqual([`COMPOSER:SYNTHESIZER:INITIAL:1 ${HAIKU.providerRef}`]);
    expect(kept.written.outcome).toMatchObject({ outcome: "READY", body: ANSWER, servedRound: 2 });
    // Without keeping it, the new order buys MiMo's draft beside the one the lost copy already paid for.
    const bought = await resumed(false);
    expect(bought.sent).toContain(`COMPOSER:SYNTHESIZER:RETRY:2 ${MIMO.providerRef}`);
  });

  it("a writer stopped for money, or a copy that must stop, asks no backup", async () => {
    for (const stop of [new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "money"), new TypedDomainError("RUNNER_CLAIM_LOST", "lost")]) {
      const asked: string[] = [];
      const gateway: ProviderGateway = { async call(request) {
        asked.push(request.providerRef);
        if (request.providerRef === HAIKU.providerRef) throw stop;
        return resultOf(request, JSON.stringify(ANSWER));
      } };
      const { written } = await runPathsMainAnswer(inputOf({ gateway, writerBackups: membersOver(gateway) }));
      expect(asked).toEqual([HAIKU.providerRef]);
      expect(written.outcome.outcome).toBe("FAILED");
    }
  });
});

/* ----------------------------------------------------------------- intent first, part 3a, Task 5: the result */

/** A framed packet with its random fence and canary named in their place: the bytes the AI reads, as one hash. */
function packetHash(packet: PromptPacket): string {
  const frame = frameOf(packet);
  const text = JSON.stringify(packet.messages).split(frame.fence).join("<FENCE>").split(frame.canary).join("<CANARY>");
  return createHash("sha256").update(text, "utf8").digest("hex");
}

describe("Task 5: no result, today's packets (decision 9, Review Focus 2)", () => {
  // Captured on f153ba54f, before Task 5 changed anything: the writer's and the check's packets of a paid answer in two rounds
  // (a first check that objects), and of Free's one round.
  const TODAY_PAID = ["825c2586e6171319ad7745a42e35351d5f960b5f81ec49cff56abad54d5e10c0",
    "b8d43faaed68714d2eae366b3b2115ecb4f5c2612acb91a4f7fbb5bc04656d18", "ba42894bf8728141c874888a5f067d8b8d4f1ac329b214de113fb87e27d281de",
    "b8d43faaed68714d2eae366b3b2115ecb4f5c2612acb91a4f7fbb5bc04656d18"];
  const TODAY_FREE = ["475514c139b46e27529887c356f9433daa2c53a83494dc4ee42fc5b68585532d",
    "b8d43faaed68714d2eae366b3b2115ecb4f5c2612acb91a4f7fbb5bc04656d18"];

  it("a debate with no result sends the writer's and the check's packets byte for byte as before", async () => {
    let checked = 0;
    const paid = team(undefined, () => { checked += 1; return checked === 1 ? OBJECTION : SATISFIED; });
    await runPathsMainAnswer(inputOf({ gateway: paid.gateway }));
    expect(paid.requests.map((request) => packetHash(request.packet))).toEqual(TODAY_PAID);
    const free = team();
    await runPathsMainAnswer(inputOf({ gateway: free.gateway, free: true, answerWords: 200 }));
    expect(free.requests.map((request) => packetHash(request.packet))).toEqual(TODAY_FREE);
  });
});

/**
 * The main answer's backup writers: at most two, each of another company than the writer's, the checker's and every one before it; in a
 * one-company debate (`sameCompany`), any of the company's models but the writer and the checker themselves, still at most two.
 */
describe("boundedBackupWriters", () => {
  const member = (providerRef: string, maker: string) => Object.freeze({ provider: {} as never, providerRef, maker });
  const refs = (backups: ReturnType<typeof boundedBackupWriters>) => backups.candidates.map((candidate) => candidate.providerRef);
  it("several companies: one per other company; one company: the other models, the flag kept", () => {
    const several = [member("w", "A"), member("c", "B"), member("a2", "A"), member("d", "D"), member("d2", "D"), member("e", "E")];
    expect(refs(boundedBackupWriters({ candidates: several }, "w", "c"))).toEqual(["d", "e"]);
    const one = [member("w", "A"), member("c", "A"), member("a3", "A"), member("a4", "A"), member("a5", "A")];
    expect(refs(boundedBackupWriters({ candidates: one }, "w", "c"))).toEqual([]);
    const same = boundedBackupWriters({ candidates: one, sameCompany: true }, "w", "c");
    expect([refs(same), same.sameCompany]).toEqual([["a3", "a4"], true]);
  });
});
