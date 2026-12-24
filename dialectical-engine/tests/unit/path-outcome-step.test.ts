// tests/unit/path-outcome-step.test.ts
// V4 start step, Task 49 (spec 2026-11-03 §4.3): each path's answer so far, as soon as that path's own checks end. One path's writer
// (Haiku) and checker (GLM) rounds on the served lane, 2 on a paid plan and 1 on Free (its backup writer: path-outcome-backup-writer.test.ts); satisfied → READY, still
// objected after the last round → READY_WITH_RESERVATION, no draft or no root → FAILED. The trust word is code's (FELL → DIDNT_HOLD,
// else the weakest word of the points the changes rest on, or of every point under the root), the person's own words are quoted in
// order, and the outcome is stored at once and read back on a re-run. The material keeps whole points only (all, 40, 20, 10, none),
// every round-2 body stays under the 100K line, and the real count near the line moves it one step down. A scripted gateway answers
// TEXT read by each request's own classifier (two tries, as the gateway's first try and repair). Data is made up.
import { describe, expect, it } from "vitest";
import { PathOutcomeSchema, oneCompanyTrustWord, settlesBytesOf, type PathOutcome, type TrustWord } from "@debateai/contract";
import {
  READER_SENTENCE_ANSWER_CHECKER, READER_SENTENCE_WRITING, TypedDomainError, TEXT_NOT_IN_QUESTION_LANGUAGE, questionLanguageField, questionLanguageFromRun,
  questionLanguageSentence, readerField, type PathId
} from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, CONTENT_FOLLOW_UP_SENTENCES, contentFollowUpReasonOf, PREVIEW_V2_FINAL_SEATS, ProviderCallFailedError, ProviderContentUnacceptedError, buildFramedRevisionPrompt, readPromptFrame,
  type PromptPacket,
  type ProviderCallRequest, type ProviderCallResult, type ProviderGateway, type TokenCounter
} from "@debateai/providers";
import {
  PATH_OUTCOME_CHECKER_CONTRACT_ID, PATH_OUTCOME_REPLY_ISSUES, PATH_OUTCOME_WRITER_V2_CONTRACT_ID, withOneSendBack, writePathOutcome
} from "@debateai/story";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { endsThisCopy } from "../../apps/runner/src/engine-judging.js";
import {
  oneCompanyFinalSeatsOf, pathCopyStops, pathOutcomeMaterial, pathsFinalSeatsOf, runPathOutcomeFor, runPathOutcomes, type PathOutcomesJob
} from "../../apps/runner/src/path-outcomes.js";
import {
  PATH_REWRITE_BODY_MAX_BYTES, PATH_REWRITE_ROUND_TWO_ROOM_BYTES, pathRewriteBodyBytes, pathRewriteDigPathsOf, pathRewriteDigPathsOfRoots, pathRewriteGuard,
  type PathRewritePoint, type PathRewriteQuestion
} from "../../apps/runner/src/path-rewrite-material.js";
import { fitPathOutcomeToTokenLine } from "../../apps/runner/src/token-line.js";
import { closingRandomBytes } from "../../apps/runner/src/investigation-close.js";
import { DIG_NODES, digSnapshot } from "../support/path-rewrite-world.js";

/* ----------------------------------------------------------------- the world */

const RUN = "33333333-3333-4333-8333-333333333333";
const Q = "Should the town build a second ferry pier before next summer?";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: Q, place: null, time: null, purpose: null, readingLevel: null, language: null });
const ENGLISH = Object.freeze({ name: "English", tag: "en" });
const HAIKU = Object.freeze({ providerRef: "ref-haiku", model: PREVIEW_V2_FINAL_SEATS.writer, maker: "Anthropic" });
const GLM = Object.freeze({ providerRef: "ref-glm", model: PREVIEW_V2_FINAL_SEATS.checker, maker: "Z.AI" });
const DEEPSEEK = Object.freeze({ providerRef: "ref-deepseek", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", maker: "DeepSeek" });
const SHARED = ["question", "path", "viewpoints", "points", "sources"];
const LINE = PATH_REWRITE_BODY_MAX_BYTES;
const ROOM = PATH_REWRITE_ROUND_TWO_ROOM_BYTES;

const point = (id: string, text: string, trust: TrustWord | null, over: Partial<PathRewritePoint> = {}): PathRewritePoint =>
  Object.freeze({ id, text, onId: null, side: "for" as const, trust, disputed: false, ...over });

type JobPath = PathOutcomesJob["paths"][number];
const TITLES = ["Whole-system costs", "Winter use", "Using less power first"];
function pathOf(no: number, over: Partial<JobPath> = {}): JobPath {
  return Object.freeze({
    pathId: `b${String(no)}` as PathId, pathNo: no, title: TITLES[(no - 1) % TITLES.length]!,
    question: "What would the second pier cost to build and run each year?",
    statement: "Counting upkeep, a second pier costs more than it saves before the town grows.",
    viewpoints: ["Building costs: what would it cost to build?", "Upkeep: what would it cost each year?"],
    ownWords: [], rootNodeId: `root-${String(no)}`,
    points: [point(`n${String(no)}-1`, "Queues at the pier run long at rush hour.", "SURE"),
      point(`n${String(no)}-2`, "Winter ridership falls by half.", "SURE_FOR_CASE", { side: "against" })],
    sources: [{ pointId: `n${String(no)}-1`, site: "harbour.example", link: null, title: "Pier queues", quote: "Queues reach forty minutes at eight.", line: null }],
    ...over
  });
}

const WRITTEN_TEXT = Object.freeze({
  line: "The second pier helps at rush hour, but not all year.",
  summary: "The queues at rush hour are real, but winter ridership falls by half, so the pier earns its keep in the busy months only.",
  sentence: "The arguing showed that winter ridership falls by half, which weakens the case for building the pier now."
});
const written = (over: Record<string, unknown> = {}): string => JSON.stringify({
  line: WRITTEN_TEXT.line, summary: WRITTEN_TEXT.summary, fate: "PARTLY_HELD",
  what_changed: [{ text: WRITTEN_TEXT.sentence, rests_on: ["P1", "P2"] }], view: null, ...over
});
const SATISFIED = JSON.stringify({ satisfied: true, problem: null, part: null });
const OBJECTION = JSON.stringify({ satisfied: false, problem: "The summary calls the winter figure settled, but a point still disputes it.", part: "summary" });
const VIEW = Object.freeze({ outcome: "DID_NOT_HELP" as const, scope: "PATH" as const,
  reason: "The points showed that the ferries run half empty in the winter months." });
const FAILED: PathOutcome = Object.freeze({ state: "FAILED", text: null, what_changed: [], view: null, trust: null, rests_on: [] }) as PathOutcome;

type Answer = (request: ProviderCallRequest, attempt: number) => string;
const sentOf = async (request: ProviderCallRequest, packet: PromptPacket): Promise<PromptPacket> =>
  request.vendorPacketOf === undefined ? packet : request.vendorPacketOf(packet);
function resultOf(request: ProviderCallRequest, content: string): ProviderCallResult {
  const seat = [HAIKU, DEEPSEEK].find((member) => member.providerRef === request.providerRef) ?? GLM;
  return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: `ledger:${request.callSiteKey}`, content, provider: "openai-compatible-http",
    model: seat.model, maker: seat.maker, modelVersion: "test" };
}
/** The gateway's first try and its one repair, each read by the request's own classifier; every packet as it leaves is kept. */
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
const team = (writer: Answer = () => written(), checker: Answer = () => SATISFIED) =>
  scripted((request, attempt) => (isWriter(request) ? writer(request, attempt) : checker(request, attempt)));

function memoryStore(initial: ReadonlyMap<PathId, PathOutcome> = new Map()) {
  const rows = new Map(initial);
  const recorded: PathId[] = [];
  let reads = 0;
  const store: PathOutcomesJob["store"] = {
    readPathOutcomes: async (runId: string) => { reads += 1; expect(runId).toBe(RUN); return new Map(rows); },
    recordPathOutcome: async (input) => {
      expect(input.runId).toBe(RUN);
      recorded.push(input.pathId);
      if (rows.has(input.pathId)) return "ALREADY" as const;
      rows.set(input.pathId, input.outcome);
      return "RECORDED" as const;
    }
  };
  return { rows, recorded, store, reads: () => reads };
}

function jobOf(over: Partial<PathOutcomesJob> & Pick<PathOutcomesJob, "gateway" | "store">): PathOutcomesJob {
  return Object.freeze({
    runId: RUN, free: false, question: QUESTION, readingLevel: null, language: ENGLISH, paths: [pathOf(1), pathOf(2), pathOf(3)],
    seats: pathsFinalSeatsOf([DEEPSEEK, HAIKU, GLM])!, tokenCount: undefined, log: () => undefined, ...over
  });
}
const fieldsOf = (packet: PromptPacket): Map<string, string> => new Map(readPromptFrame(packet).fields.map((entry) => [entry.name, entry.content] as const));
const fenceOf = (packet: PromptPacket): string => readPromptFrame(packet).fence;
const systemOf = (packet: PromptPacket): string => packet.messages[0]!.content;

/* ----------------------------------------------------------------- the seats */

describe("pathsFinalSeatsOf", () => {
  it("Haiku writes and GLM checks, two makers; any other line-up has none (the run's answer seats then)", () => {
    expect(pathsFinalSeatsOf([DEEPSEEK, HAIKU, GLM])).toEqual({ writer: HAIKU, checker: GLM });
    expect(pathsFinalSeatsOf([DEEPSEEK, HAIKU, GLM])!.writer).toBe(HAIKU);
    expect(pathsFinalSeatsOf([HAIKU, DEEPSEEK])).toBeNull();
    expect(pathsFinalSeatsOf([GLM, DEEPSEEK])).toBeNull();
    expect(pathsFinalSeatsOf([HAIKU, { ...GLM, maker: HAIKU.maker }])).toBeNull();
    expect(pathsFinalSeatsOf([])).toBeNull();
  });
});

/**
 * A one-company debate's final seats: every member is the company's. The writer holds the final writer's model where the members have it,
 * else the first; the checker is another model of the company (the final checker's model first), else the writer itself.
 */
describe("oneCompanyFinalSeatsOf", () => {
  const OLDER = Object.freeze({ providerRef: "ref-deepseek-older", model: "deepseek-ai/DeepSeek-V4.1-Flash", maker: "DeepSeek" });
  const GLM_B = Object.freeze({ ...GLM, providerRef: "ref-glm-b" });
  it("one model: it writes and checks; two models: the first writes and the other checks; one model in two seats: the same model", () => {
    expect(oneCompanyFinalSeatsOf([DEEPSEEK])).toEqual({ writer: DEEPSEEK, checker: DEEPSEEK });
    expect(oneCompanyFinalSeatsOf([DEEPSEEK, OLDER])).toEqual({ writer: DEEPSEEK, checker: OLDER });
    expect(oneCompanyFinalSeatsOf([OLDER, DEEPSEEK])).toEqual({ writer: OLDER, checker: DEEPSEEK });
    expect(oneCompanyFinalSeatsOf([GLM, GLM_B])).toEqual({ writer: GLM, checker: GLM });
    expect(oneCompanyFinalSeatsOf([])).toBeNull();
  });
  it("the final seats' own models first, where the company has them", () => {
    expect(oneCompanyFinalSeatsOf([DEEPSEEK, HAIKU, GLM])).toEqual({ writer: HAIKU, checker: GLM });
    expect(oneCompanyFinalSeatsOf([GLM, DEEPSEEK])).toEqual({ writer: GLM, checker: DEEPSEEK });
  });
});

describe("oneCompanyTrustWord", () => {
  it("a one-company word is never Sure nor Sure for the case named: such a word is withheld; every other word, and every word of several companies, as it is", () => {
    const words = ["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD", null] as const;
    expect(words.map((word) => oneCompanyTrustWord(word, true))).toEqual([null, null, "STILL_ARGUED", "DIDNT_HOLD", null]);
    expect(words.map((word) => oneCompanyTrustWord(word, false))).toEqual([...words]);
  });
});

/* ----------------------------------------------------------------- the rounds */

describe("one path's answer so far", () => {
  it("paid: the writer on Haiku, then the checker on GLM, on the served lane; satisfied → READY, the trust word from the points it rests on", async () => {
    const { gateway, requests } = team();
    const store = memoryStore();
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: store.store }), "b1");

    expect(requests.map((request) => [request.callSiteKey, request.role, request.lane, request.providerRef])).toEqual([
      ["PATH_OUTCOME:WRITER:1:1", "SYNTHESIZER", "served", HAIKU.providerRef], ["PATH_OUTCOME:CHECKER:1:1", "EVALUATOR", "served", GLM.providerRef]]);
    expect(outcome).toEqual({ state: "READY", text: { line: WRITTEN_TEXT.line, summary: WRITTEN_TEXT.summary, fate: "PARTLY_HELD" },
      what_changed: [WRITTEN_TEXT.sentence], view: null, trust: "SURE_FOR_CASE", rests_on: ["n1-1", "n1-2"] });
    expect(PathOutcomeSchema.parse(outcome)).toEqual(outcome);
    expect(store.rows.get("b1")).toEqual(outcome);
    expect(store.recorded).toEqual(["b1"]);
    expect(requests.map((request) => readPromptFrame(request.packet).contractId)).toEqual([PATH_OUTCOME_WRITER_V2_CONTRACT_ID, PATH_OUTCOME_CHECKER_CONTRACT_ID]);
    expect(requests.map((request) => request.bound.tokenCeiling)).toEqual([8192, 16_384]);
    expect(requests.every((request) => request.contractHash === engineContractHash())).toBe(true);
    expect(requests.every((request) => request.sentInputTokensBelow === ANTHROPIC_TOKEN_COUNT.line)).toBe(true);
    // Shared fields first, the same bytes for both, so the checker reads them from the cache.
    expect(requests.map((request) => request.sharedFirstFieldCount)).toEqual([SHARED.length, SHARED.length]);
    const writer = fieldsOf(requests[0]!.packet);
    const checker = fieldsOf(requests[1]!.packet);
    expect([...writer.keys()]).toEqual([...SHARED, "question_language"]);
    expect([...checker.keys()]).toEqual([...SHARED, "answer_so_far", "question_language"]);
    for (const name of SHARED) expect(checker.get(name), name).toBe(writer.get(name));
    expect(writer.get("question")).toBe(Q);
    expect(JSON.parse(writer.get("path")!)).toEqual({ title: "Whole-system costs", question: pathOf(1).question, statement: pathOf(1).statement });
    expect(JSON.parse(writer.get("viewpoints")!)).toEqual(pathOf(1).viewpoints);
    expect(JSON.parse(writer.get("points")!)).toEqual([{ ref: "P1", text: "Queues at the pier run long at rush hour.", on: "path", side: "for" },
      { ref: "P2", text: "Winter ridership falls by half.", on: "path", side: "against" }]);
    expect(JSON.parse(writer.get("sources")!)).toEqual([{ ref: "W1", point: "P1", site: "harbour.example", title: "Pier queues",
      quote: "Queues reach forty minutes at eight." }]);
    expect(JSON.parse(checker.get("answer_so_far")!)).toMatchObject({ line: WRITTEN_TEXT.line, fate: "PARTLY_HELD" });
    // No ids reach a model: the run, the root and the points are named by refs only.
    for (const request of requests) {
      const body = JSON.stringify(request.packet.messages);
      // Whole words only: the random fence and canary are hex, and may hold "b1" inside them.
      for (const id of [RUN, "root-1", "n1-1", "n1-2", "b1"]) expect(body, id).not.toMatch(new RegExp(`(?<![0-9A-Za-z])${id}(?![0-9A-Za-z])`, "u"));
    }
  });

  it("a one-company debate: written and checked by its own model, its word sealed under the limit (never Sure)", async () => {
    const { gateway, requests } = team();
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, seats: oneCompanyFinalSeatsOf([DEEPSEEK])!, oneCompany: true }), "b1");
    expect(requests.map((request) => [request.callSiteKey, request.providerRef])).toEqual([
      ["PATH_OUTCOME:WRITER:1:1", DEEPSEEK.providerRef], ["PATH_OUTCOME:CHECKER:1:1", DEEPSEEK.providerRef]]);
    // The same draft of several companies reads SURE_FOR_CASE (above); one company, whoever checked its points: no word, never "Still argued".
    expect(outcome).toMatchObject({ state: "READY", trust: null, rests_on: ["n1-1", "n1-2"] });
    // A point somebody argued against still makes the path "Still argued".
    const argued = { ...pathOf(1), points: pathOf(1).points.map((point, at) => at === 0 ? { ...point, trust: "STILL_ARGUED" } : { ...point, trust: null }) };
    expect((await runPathOutcomeFor(jobOf({ gateway: team().gateway, store: memoryStore().store, paths: [argued],
      seats: oneCompanyFinalSeatsOf([DEEPSEEK])!, oneCompany: true }), "b1")).trust).toBe("STILL_ARGUED");
    // A path that fell keeps its own word.
    const fell = await runPathOutcomeFor(jobOf({ gateway: team(() => written({ fate: "FELL" })).gateway, store: memoryStore().store,
      seats: oneCompanyFinalSeatsOf([DEEPSEEK])!, oneCompany: true }), "b1");
    expect(fell.trust).toBe("DIDNT_HOLD");
  });

  it("two unsatisfied rounds: 4 calls, READY_WITH_RESERVATION; round 2 revises the writer's own draft under the same fence", async () => {
    const { gateway, requests, sent } = team(undefined, () => OBJECTION);
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store }), "b1");
    expect(requests.map((request) => request.callSiteKey)).toEqual([
      "PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:WRITER:1:2", "PATH_OUTCOME:CHECKER:1:2"]);
    expect(outcome.state).toBe("READY_WITH_RESERVATION");
    expect(outcome.text?.line).toBe(WRITTEN_TEXT.line);
    const second = requests[2]!.packet.messages;
    expect(second.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(second[2]!.content).toContain(WRITTEN_TEXT.line);
    expect(second[3]!.content).toContain("revision_problems");
    expect(second[3]!.content).toContain("still disputes it");
    expect(new Set(sent.map((one) => fenceOf(one.packet))).size).toBe(1);
  });

  it("Free: one round only (2 calls), even when the checker objects", async () => {
    const { gateway, requests } = team(undefined, () => OBJECTION);
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, free: true }), "b1");
    expect(requests.map((request) => request.callSiteKey)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1"]);
    expect(outcome.state).toBe("READY_WITH_RESERVATION");
  });

  it("a writer refused twice: no checker call, the FAILED shape stored", async () => {
    const { gateway, requests, sent } = team(() => "Here is the answer so far, in plain words.");
    const store = memoryStore();
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: store.store }), "b1");
    expect(outcome).toEqual(FAILED);
    expect(PathOutcomeSchema.parse(outcome)).toEqual(FAILED);
    expect(requests.map((request) => request.callSiteKey)).toEqual(["PATH_OUTCOME:WRITER:1:1"]);
    expect(sent).toHaveLength(2);
    expect(store.rows.get("b1")).toEqual(FAILED);
  });

  it("a path whose root dropped: FAILED with no call, stored", async () => {
    const { gateway, requests } = team();
    const store = memoryStore();
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: store.store, paths: [pathOf(1, { rootNodeId: null })] }), "b1");
    expect(outcome).toEqual(FAILED);
    expect(requests).toEqual([]);
    expect(store.rows.get("b1")).toEqual(FAILED);
  });

  it("the person's own words: in the material, a verdict on them is required, and it quotes them in order", async () => {
    const own = ["I think tourists keep the ferries full all year.", "The ferries are packed in August."];
    // The first try leaves the verdict out: code refuses it (view missing) and the repair gives it.
    const { gateway, requests, sent } = team((_request, attempt) => written({ view: attempt === 1 ? null : VIEW }));
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, paths: [pathOf(1, { ownWords: own })] }), "b1");
    const writer = fieldsOf(requests[0]!.packet);
    expect([...writer.keys()]).toEqual(["question", "path", "viewpoints", "own_words", "points", "sources", "question_language"]);
    expect(JSON.parse(writer.get("own_words")!)).toEqual(own);
    expect(sent.filter((one) => one.key === "PATH_OUTCOME:WRITER:1:1")).toHaveLength(2);
    expect(requests[0]!.classifyContent!(written(), { finishReason: "stop" }))
      .toMatchObject({ parseStatus: "SCHEMA_FAILED", parseError: expect.stringContaining("PATH_OUTCOME_VIEW_MISSING") });
    // The repair names the place that failed, under the same fence.
    expect(JSON.stringify(sent[1]!.packet.messages.at(-1))).toContain("view");
    expect(fenceOf(sent[1]!.packet)).toBe(fenceOf(sent[0]!.packet));
    expect(outcome.view).toEqual({ ...VIEW, own_words: own });
    expect(PathOutcomeSchema.parse(outcome)).toEqual(outcome);
  });

  it("a verdict without own words is refused, then FAILED when the repair keeps it", async () => {
    const { gateway, requests } = team(() => written({ view: VIEW }));
    expect(await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store }), "b1")).toEqual(FAILED);
    expect(requests[0]!.classifyContent!(written({ view: VIEW }), { finishReason: "stop" })).toMatchObject({ parseStatus: "SCHEMA_FAILED" });
    expect(requests[0]!.classifyContent!(written({ what_changed: [{ text: WRITTEN_TEXT.sentence, rests_on: ["P1", "P3"] }] }), { finishReason: "stop" }))
      .toMatchObject({ parseStatus: "SCHEMA_FAILED", parseError: expect.stringContaining("PATH_OUTCOME_REF_NOT_IN_THE_MATERIAL") });
  });

  // Task 49 review: as the dig rewrite's (owner 2026-09-26: no point or page ref in a text the person reads).
  it("a point's or a page's ref in a text the person reads is refused and asked again; a word the material itself uses is not", async () => {
    const { gateway, requests, sent } = team((_request, attempt) =>
      written(attempt === 1 ? { summary: "As P2 shows, winter ridership falls by half." } : {}));
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store }), "b1");
    expect(sent.filter((one) => one.key === "PATH_OUTCOME:WRITER:1:1")).toHaveLength(2);
    expect(outcome).toMatchObject({ state: "READY", text: { summary: WRITTEN_TEXT.summary } });
    const read = requests[0]!.classifyContent!;
    for (const over of [{ line: "P1 holds up so far." }, { summary: "As P2 shows, winter ridership falls by half." },
      { what_changed: [{ text: "The page W1 weakened the year-round case.", rests_on: ["P1"] }] }]) {
      expect(read(written(over), { finishReason: "stop" }), JSON.stringify(over))
        .toMatchObject({ parseStatus: "SCHEMA_FAILED", parseError: expect.stringContaining(PATH_OUTCOME_REPLY_ISSUES.refInProse) });
    }
    // The material's own words: a point about tax form W1 (the ref its page is given too) may be named as the point names it.
    const form = team();
    await runPathOutcomeFor(jobOf({ gateway: form.gateway, store: memoryStore().store, paths: [pathOf(1, {
      points: [point("n1-1", "Form W1 is filed late every winter.", "SURE"), point("n1-2", "Winter ridership falls by half.", "SURE_FOR_CASE")] })] }), "b1");
    expect(form.requests[0]!.classifyContent!(written({ summary: "Form W1 is filed late, and winter ridership falls by half." }), { finishReason: "stop" }))
      .toMatchObject({ parseStatus: "PARSED" });
  });

  it("FELL → DIDNT_HOLD, whatever the points' words", async () => {
    const { gateway } = team(() => written({ fate: "FELL" }));
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store }), "b1");
    expect(outcome).toMatchObject({ state: "READY", trust: "DIDNT_HOLD", rests_on: ["n1-1", "n1-2"] });
  });

  it("changes resting on no point: the trust word of every point under the root", async () => {
    const { gateway } = team(() => written({ what_changed: [{ text: WRITTEN_TEXT.sentence, rests_on: [] }] }));
    const paths = [pathOf(1, { points: [point("n1-1", "Queues at the pier run long at rush hour.", "SURE"),
      point("n1-2", "Winter ridership falls by half.", "STILL_ARGUED", { disputed: true }), point("n1-3", "A bus line would cost less.", null)] })];
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, paths }), "b1");
    expect(outcome).toMatchObject({ state: "READY", trust: "STILL_ARGUED", rests_on: [] });
  });

  it("a stored outcome is read back: 0 calls, nothing written again", async () => {
    const stored: PathOutcome = { state: "READY", text: { line: "Stored.", summary: "Stored before the runner stopped.", fate: "HELD_UP" },
      what_changed: ["It was stored."], view: null, trust: "SURE", rests_on: ["n1-1"] } as PathOutcome;
    const { gateway, requests } = team();
    const store = memoryStore(new Map([["b1", stored]]));
    expect(await runPathOutcomeFor(jobOf({ gateway, store: store.store }), "b1")).toEqual(stored);
    expect(requests).toEqual([]);
    expect(store.recorded).toEqual([]);
  });

  it("the step-2 place, time and purpose ride in their own fields after the question, as the rewrite's do", async () => {
    const { gateway, requests } = team();
    const question = { ...QUESTION, place: "Harbour Town", purpose: "A council vote next spring." };
    await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, question }), "b1");
    const writer = fieldsOf(requests[0]!.packet);
    expect([...writer.keys()]).toEqual(["question", "place", "purpose", ...SHARED.slice(1), "question_language"]);
    expect(writer.get("place")).toBe("Harbour Town");
    expect(requests[1]!.sharedFirstFieldCount).toBe(SHARED.length + 2);
  });

  it("the reading level: the reader field and the reader sentences only with a level, the language line last", async () => {
    const plain = team();
    await runPathOutcomeFor(jobOf({ gateway: plain.gateway, store: memoryStore().store, readingLevel: "plain" }), "b1");
    const [writer, checker] = plain.requests;
    expect([...fieldsOf(writer!.packet).keys()].slice(-2)).toEqual(["reader", "question_language"]);
    expect(fieldsOf(writer!.packet).get("reader")).toBe(readerField("plain").content);
    const english = questionLanguageSentence(questionLanguageFromRun("en", "English")!);
    expect(systemOf(writer!.packet)).toContain(`\n\n${READER_SENTENCE_WRITING}\n\n${english}`);
    expect(systemOf(checker!.packet)).toContain(`\n\n${READER_SENTENCE_ANSWER_CHECKER}\n\n${english}`);
    const none = team();
    await runPathOutcomeFor(jobOf({ gateway: none.gateway, store: memoryStore().store }), "b1");
    expect([...fieldsOf(none.requests[0]!.packet).keys()]).not.toContain("reader");
    for (const request of none.requests) {
      expect(systemOf(request.packet)).not.toContain(READER_SENTENCE_WRITING);
      expect(systemOf(request.packet)).not.toContain(READER_SENTENCE_ANSWER_CHECKER);
      expect(systemOf(request.packet)).toContain(english);
    }
  });

  it("a Romanian question: the Romanian field last, and an English reply is classified as the wrong language", async () => {
    const ro = "Ar trebui orașul să construiască un al doilea debarcader înainte de vara viitoare?";
    const romanian = written({ line: "Al doilea debarcader ajută la ora de vârf, dar nu tot anul.",
      summary: "Cozile de la ora de vârf sunt reale, dar iarna numărul pasagerilor scade la jumătate, așa că debarcaderul își merită costul doar vara.",
      what_changed: [{ text: "Dezbaterea a arătat că iarna numărul pasagerilor scade la jumătate, ceea ce slăbește argumentul pentru a construi acum.",
        rests_on: ["P1"] }] });
    const { gateway, requests } = team();
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, question: { ...QUESTION, line: ro },
      language: { name: "Romanian", tag: "ro" } }), "b1");
    const writer = requests[0]!;
    const last = readPromptFrame(writer.packet).fields.at(-1)!;
    expect(last).toEqual(questionLanguageField(questionLanguageFromRun("ro", "Romanian")!));
    expect(systemOf(writer.packet)).toContain(questionLanguageSentence(questionLanguageFromRun("ro", "Romanian")!));
    const english = writer.classifyContent!(written(), { finishReason: "stop" });
    expect(english).toMatchObject({ parseStatus: "SCHEMA_FAILED", parseError: expect.stringContaining(TEXT_NOT_IN_QUESTION_LANGUAGE) });
    expect(writer.classifyContent!(romanian, { finishReason: "stop" })).toMatchObject({ parseStatus: "PARSED" });
    // The team answers in English: refused twice, the path FAILED.
    expect(outcome).toEqual(FAILED);
  });
});

/* ----------------------------------------------------------------- per path, and every path at once */

describe("runPathOutcomeFor and runPathOutcomes", () => {
  it("one path's chain sends only that path's keys and records only that path; called again it reads it back with 0 calls", async () => {
    const { gateway, requests } = team(undefined, (_request) => OBJECTION);
    const store = memoryStore();
    const job = jobOf({ gateway, store: store.store });
    const first = await runPathOutcomeFor(job, "b2");
    expect(requests.map((request) => request.callSiteKey)).toEqual([
      "PATH_OUTCOME:WRITER:2:1", "PATH_OUTCOME:CHECKER:2:1", "PATH_OUTCOME:WRITER:2:2", "PATH_OUTCOME:CHECKER:2:2"]);
    expect([...store.rows.keys()]).toEqual(["b2"]);
    expect(first.rests_on).toEqual(["n2-1", "n2-2"]);
    expect(await runPathOutcomeFor(job, "b2")).toEqual(first);
    expect(requests).toHaveLength(4);
    expect(store.recorded).toEqual(["b2"]);
    await expect(runPathOutcomeFor(job, "b7")).rejects.toMatchObject({ code: "PATH_OUTCOME_PATH_UNKNOWN" });
  });

  it("the rounds of one path share one fence; two paths have different ones", async () => {
    const { gateway, sent } = team(undefined, () => OBJECTION);
    const job = jobOf({ gateway, store: memoryStore().store });
    await runPathOutcomeFor(job, "b1");
    await runPathOutcomeFor(job, "b2");
    const fences = (pathNo: number) => new Set(sent.filter((one) => one.key.split(":")[2] === String(pathNo)).map((one) => fenceOf(one.packet)));
    expect(sent.filter((one) => one.key.startsWith("PATH_OUTCOME:WRITER:1:"))).toHaveLength(2);
    expect(fences(1).size).toBe(1);
    expect(fences(2).size).toBe(1);
    expect([...fences(1)][0]).not.toBe([...fences(2)][0]);
  });

  it("every path at once gives the same outcomes, keys and per-path fences as one call per path", async () => {
    const one = team(undefined, (request) => (request.callSiteKey.split(":")[2] === "2" ? OBJECTION : SATISFIED));
    const each = new Map<PathId, PathOutcome>();
    const eachJob = jobOf({ gateway: one.gateway, store: memoryStore().store });
    for (const pathId of ["b1", "b2", "b3"] as const) each.set(pathId, await runPathOutcomeFor(eachJob, pathId));
    const all = team(undefined, (request) => (request.callSiteKey.split(":")[2] === "2" ? OBJECTION : SATISFIED));
    const store = memoryStore();
    const together = await runPathOutcomes(jobOf({ gateway: all.gateway, store: store.store }));
    expect(together).toEqual(each);
    expect([...together.keys()]).toEqual(["b1", "b2", "b3"]);
    expect([...store.rows.keys()].sort()).toEqual(["b1", "b2", "b3"]);
    expect(all.requests.map((request) => request.callSiteKey).sort()).toEqual(one.requests.map((request) => request.callSiteKey).sort());
    for (const run of [one, all]) {
      const byPath = [1, 2, 3].map((pathNo) => new Set(run.sent.filter((sent) => sent.key.split(":")[2] === String(pathNo)).map((sent) => fenceOf(sent.packet))));
      expect(byPath.map((fences) => fences.size)).toEqual([1, 1, 1]);
      expect(new Set(byPath.map((fences) => [...fences][0])).size).toBe(3);
    }
  });
});

/* ----------------------------------------------------------------- the material's size */

const long = (sentence: string, chars: number): string => {
  let text = "";
  while (text.length + sentence.length + 1 <= chars) text += (text === "" ? "" : " ") + sentence;
  return text;
};
/** The largest legal path: 200 long points, a third disputed, each citing a page, four long viewpoints and long own words. */
const HUGE: JobPath = pathOf(1, {
  title: long("Whole-system costs", 120), question: long("What would the pier cost to build and run each year?", 1000),
  statement: long("Counting upkeep, a second pier costs more than it saves before the town grows.", 2000),
  viewpoints: [1, 2, 3, 4].map((at) => long(`Viewpoint ${String(at)}: what would it cost to build and to run?`, 1000)),
  ownWords: [long("I think tourists keep the ferries full all year.", 1000)],
  points: Array.from({ length: 200 }, (_, at) => point(`h${String(at)}`, long(`Point ${String(at)}: the winter ferry runs half empty most days.`, 3000),
    (["SURE", "SURE_FOR_CASE", "STILL_ARGUED"] as const)[at % 3]!, { disputed: at % 3 === 2, ...(at % 4 === 3 ? { onId: `h${String(at - 1)}` } : {}) })),
  sources: Array.from({ length: 200 }, (_, at) => ({ pointId: `h${String(at)}`, site: "harbour.example", link: null, title: "Ferry counts",
    quote: long("The harbour office counted the winter crossings by hand.", 400), line: null }))
});
const HUGE_INPUT = Object.freeze({ question: QUESTION, path: HUGE, readingLevel: "plain" as const, language: ENGLISH });
const charactersOf = (packet: PromptPacket): number => packet.messages.reduce((sum, message) => sum + Array.from(message.content).length, 0);

describe("the material", () => {
  it("is the same bytes every time; refs name the points, kept whole, disputed first, on the ladder all → 40 → 20 → 10 → none", () => {
    const small = pathOutcomeMaterial({ question: QUESTION, path: pathOf(1), readingLevel: null, language: ENGLISH });
    expect(JSON.stringify(pathOutcomeMaterial({ question: QUESTION, path: pathOf(1), readingLevel: null, language: ENGLISH }).fields))
      .toBe(JSON.stringify(small.fields));
    expect(small).toMatchObject({ ladderStep: 1, pointsKept: 2, fits: true });
    expect([...small.refs]).toEqual([["P1", "n1-1"], ["P2", "n1-2"]]);
    const huge = pathOutcomeMaterial(HUGE_INPUT);
    expect(huge.ladderStep).toBeGreaterThan(1);
    expect(huge.pointsKept).toBeLessThan(120);
    expect(huge.pointsKept).toBe([Infinity, 40, 20, 10, 0][huge.ladderStep - 1]);
    const points = JSON.parse(new Map(huge.fields.map((entry) => [entry.name, entry.content])).get("points")!) as Array<{ ref: string; disputed?: boolean }>;
    // Disputed points are kept first (a third of 200 is more than 40): every point kept is a disputed one, written in its own order.
    expect(points.every((one) => one.disputed === true)).toBe(true);
    expect(points.map((one) => Number(one.ref.slice(1)))).toEqual([...points.map((one) => Number(one.ref.slice(1)))].sort((a, b) => a - b));
    // Refs are given over the whole path, so a point keeps its ref on every step; only the kept points' pages ride along.
    expect(points[0]!.ref).toBe("P3");
    const sources = JSON.parse(new Map(huge.fields.map((entry) => [entry.name, entry.content])).get("sources")!) as Array<{ point: string; quote: string }>;
    expect(sources.map((one) => one.point)).toEqual(points.map((one) => one.ref));
    expect(sources.every((one) => one.quote.length <= 120)).toBe(true);
    expect(huge.bodyBytes + ROOM).toBeLessThanOrEqual(LINE);
    expect(pathOutcomeMaterial(HUGE_INPUT, { fromStep: 5 })).toMatchObject({ ladderStep: 5, pointsKept: 0 });
  });

  it("on the largest path, every body sent, round 2's included, stays at or under 195,904 bytes", async () => {
    // The largest draft the form allows near its limits: a long line, a 3,900-character summary, three 950-character sentences, a verdict.
    const big = { line: long("The second pier helps at rush hour.", 300), fate: "PARTLY_HELD",
      summary: long("The queues at rush hour are real, but winter ridership falls by half.", 3900),
      what_changed: [1, 2, 3].map(() => ({ text: long("The arguing showed that winter ridership falls by half in the town.", 950), rests_on: ["P3", "P6"] })),
      view: VIEW };
    const problem = JSON.stringify({ satisfied: false, problem: long("The summary calls the winter figure settled, but a point still disputes it.", 3900),
      part: "summary" });
    const { gateway, sent, requests } = team(() => JSON.stringify(big), () => problem);
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, paths: [HUGE], readingLevel: "plain" }), "b1");
    expect(requests[0]!.classifyContent!(JSON.stringify(big), { finishReason: "stop" })).toMatchObject({ parseStatus: "PARSED" });
    expect(requests.map((request) => request.callSiteKey)).toEqual([
      "PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:WRITER:1:2", "PATH_OUTCOME:CHECKER:1:2"]);
    expect(outcome.state).toBe("READY_WITH_RESERVATION");
    expect(sent.length).toBe(4);
    for (const one of sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
    // P3 and P6 are h2 and h5, two of the disputed points the step kept.
    expect(outcome.rests_on).toEqual(["h2", "h5"]);
  });

  it("a path of 50 viewpoints and 4 own words in a 3-byte script stays within the end-of-debate body limit", async () => {
    // Task 92a (a merged path of any size): the largest path above, holding 50 of the menu's viewpoints at their limits and the
    // person's 4 own words of 1000 characters, all in "中"; every body sent, the writer's and the checker's, stays at or under the line.
    const CJK = "中";
    const merged = pathOf(1, { ...HUGE, viewpoints: Array.from({ length: 50 }, () => `${CJK.repeat(80)}: ${CJK.repeat(240)}`),
      ownWords: Array.from({ length: 4 }, () => CJK.repeat(1000)) });
    const big = { line: long("The second pier helps at rush hour.", 300), fate: "PARTLY_HELD",
      summary: long("The queues at rush hour are real, but winter ridership falls by half.", 3900),
      what_changed: [1, 2, 3].map(() => ({ text: long("The arguing showed that winter ridership falls by half in the town.", 950), rests_on: ["P3", "P6"] })),
      view: VIEW };
    const problem = JSON.stringify({ satisfied: false, problem: long("The summary calls the winter figure settled, but a point still disputes it.", 3900),
      part: "summary" });
    const { gateway, sent, requests } = team(() => JSON.stringify(big), () => problem);
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, paths: [merged], readingLevel: "plain" }), "b1");
    expect(requests.map((request) => request.callSiteKey)).toEqual([
      "PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:WRITER:1:2", "PATH_OUTCOME:CHECKER:1:2"]);
    expect(outcome.state).toBe("READY_WITH_RESERVATION");
    expect(JSON.parse(fieldsOf(requests[0]!.packet).get("viewpoints")!)).toHaveLength(50);
    for (const one of sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
  });

  // Task 49 review (Review Focus 5): the 100K line is kept by code, not only by the ladder's room. Neither case below was exercised:
  // with the guard and the too-large refusal both taken out, every test above still passed.
  it("a path over the line on every step: FAILED with no call, stored, and logged as too large", async () => {
    const { gateway, requests } = team();
    const store = memoryStore();
    const logged: string[] = [];
    const over = pathOf(1, { viewpoints: [long("Viewpoint: what would the second pier cost to build and to run each year?", 220_000)] });
    expect(pathOutcomeMaterial({ question: QUESTION, path: over, readingLevel: null, language: ENGLISH })).toMatchObject({ ladderStep: 5, fits: false });
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: store.store, paths: [over], log: (event) => { logged.push(event); } }), "b1");
    expect(outcome).toEqual(FAILED);
    expect(requests).toEqual([]);
    expect(store.rows.get("b1")).toEqual(FAILED);
    expect(logged).toEqual(["PATH_OUTCOME_MATERIAL_TOO_LARGE", "PATH_OUTCOME_STORED"]);
  });

  it("a round-2 revision over the line is refused before it is sent: round 1's objected draft is kept, with a reservation", async () => {
    // The largest draft and problem the forms allow, in a 3-byte script, outgrow round 2's room; the material is padded to just under
    // the line with that room, so only the guard on every packet can stop the revision.
    const CJK = "中";
    const ZH = Object.freeze({ name: "Chinese", tag: "zh" });
    const question = { ...QUESTION, line: CJK.repeat(100) };
    const padded = (chars: number): JobPath => pathOf(1, { title: CJK.repeat(20), question: CJK.repeat(100), statement: CJK.repeat(100),
      viewpoints: [CJK.repeat(chars)], ownWords: [CJK.repeat(200)], sources: [], points: [point("n1-1", CJK.repeat(300), "SURE")] });
    const fitsWhole = (chars: number): boolean => {
      const built = pathOutcomeMaterial({ question, path: padded(chars), readingLevel: null, language: ZH });
      return built.fits && built.ladderStep === 1;
    };
    let low = 0;
    let high = 70_000;
    while (high - low > 1) { const mid = Math.floor((low + high) / 2); if (fitsWhole(mid)) low = mid; else high = mid; }
    const path = padded(low);
    const material = pathOutcomeMaterial({ question, path, readingLevel: null, language: ZH });
    expect(LINE - (material.bodyBytes + ROOM)).toBeLessThan(16);
    const draft = { line: CJK.repeat(2000), summary: CJK.repeat(4000), fate: "PARTLY_HELD",
      what_changed: [1, 2, 3].map(() => ({ text: CJK.repeat(1000), rests_on: ["P1"] })),
      view: { outcome: "NOT_SETTLED", scope: "PATH", reason: CJK.repeat(1000) } };
    const problem = CJK.repeat(4000);
    const { gateway, requests, sent } = team(() => JSON.stringify(draft), () => JSON.stringify({ satisfied: false, problem, part: "summary" }));
    const outcome = await runPathOutcomeFor(jobOf({ gateway, store: memoryStore().store, question, language: ZH, paths: [path] }), "b1");
    // The revision is refused as it leaves (the guard is the gateway's `vendorPacketOf`, with no count to be had here): asked, never sent.
    expect(requests.map((request) => request.callSiteKey)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:WRITER:1:2"]);
    expect(sent.map((one) => one.key)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1"]);
    for (const one of sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
    expect(outcome).toMatchObject({ state: "READY_WITH_RESERVATION", text: { line: draft.line, fate: "PARTLY_HELD" } });
    // Not vacuous: the revision round 2 would have sent is over the line.
    const revision = buildFramedRevisionPrompt(requests[0]!.packet, JSON.stringify(draft), JSON.stringify({ part: "summary", problem }));
    expect(pathRewriteBodyBytes(revision)).toBeGreaterThan(LINE);
  });
});

describe("fitPathOutcomeToTokenLine", () => {
  it("on the largest path, a count of 99,000 moves the material one step down, logged by step only", async () => {
    const start = pathOutcomeMaterial(HUGE_INPUT);
    const logged: Array<[string, Record<string, unknown>]> = [];
    const asked: number[] = [];
    const count: TokenCounter = async ({ sharedFirstFieldCount }) => {
      asked.push(sharedFirstFieldCount ?? -1);
      return asked.length === 1 ? 99_000 : 50_000;
    };
    const fitted = await fitPathOutcomeToTokenLine(HUGE_INPUT, count, (event, detail) => { logged.push([event, detail]); });
    expect(fitted.ladderStep).toBe(start.ladderStep + 1);
    expect(logged).toEqual([["PATH_OUTCOME_OVER_THE_TOKEN_LINE", { ladderStep: start.ladderStep }]]);
    // Counted with its shared fields first, as sent; the step below is counted again only when it still looks close to the line.
    expect(asked.length).toBeGreaterThanOrEqual(1);
    expect(new Set(asked)).toEqual(new Set([start.sharedFieldCount]));
    expect(fitted.fields).toEqual(pathOutcomeMaterial(HUGE_INPUT, { fromStep: start.ladderStep + 1 }).fields);
  });

  it("no counter, or a failed count: the byte ladder alone", async () => {
    const bytesOnly = pathOutcomeMaterial(HUGE_INPUT);
    for (const fitted of [await fitPathOutcomeToTokenLine(HUGE_INPUT, undefined, () => undefined),
      await fitPathOutcomeToTokenLine(HUGE_INPUT, async () => null, () => undefined)]) {
      expect(fitted.ladderStep).toBe(bytesOnly.ladderStep);
      expect(fitted.fields).toEqual(bytesOnly.fields);
    }
  });

  it("seven paths in \"中\", one token per character: every path's fitted material stays below the line with the round-two room", async () => {
    const CJK = "中";
    const answers: number[] = [];
    const logged: string[] = [];
    const count: TokenCounter = async ({ packet }) => { const real = charactersOf(packet); answers.push(real); return real; };
    for (const no of [1, 2, 3, 4, 5, 6, 7]) {
      const path = pathOf(no, { title: CJK.repeat(30), question: CJK.repeat(1000), statement: CJK.repeat(1000), viewpoints: [CJK.repeat(1000), CJK.repeat(1000)],
        ownWords: [CJK.repeat(1000)], sources: [],
        points: Array.from({ length: 120 }, (_, at) => point(`c${String(no)}-${String(at)}`, CJK.repeat(300), "STILL_ARGUED", { disputed: at % 5 === 0 })) });
      const before = answers.length;
      const fitted = await fitPathOutcomeToTokenLine({ question: { ...QUESTION, line: CJK.repeat(200) }, path, readingLevel: null,
        language: { name: "Chinese", tag: "zh" } }, count, (event) => { logged.push(event); });
      expect(answers.length, `b${String(no)}`).toBeGreaterThan(before);
      expect(answers.at(-1)! + Math.ceil(ROOM / 2), `b${String(no)}`).toBeLessThan(ANTHROPIC_TOKEN_COUNT.line);
      expect(fitted.fits).toBe(true);
      expect(fitted.bodyBytes + ROOM).toBeLessThanOrEqual(LINE);
    }
    expect(logged).toEqual([]);
  });
});

/* ----------------------------------------------------------------- the paths of a settled run, by their roots */

describe("pathRewriteDigPathsOfRoots", () => {
  const snapshot = digSnapshot("55555555-5555-4555-8555-555555555555", { resolve: () => null, backups: [] });
  const enrichment = new Map([[DIG_NODES.bridge, { reviewOutcome: "dispute" as const }]]);

  it("pathRewriteDigPathsOf is unchanged: the judges' order, each point once after the one it argues", () => {
    expect(pathRewriteDigPathsOf(snapshot, enrichment)).toEqual([
      { positionRef: DIG_NODES.no, statement: "No: winter ridership falls by half.", extracts: [], points: [
        { id: DIG_NODES.queues, text: "Winter queues are short.", onId: null, side: "for", trust: null, disputed: false },
        { id: DIG_NODES.bridge, text: "The bridge takes winter traffic.", onId: null, side: "for", trust: null, disputed: true }] },
      { positionRef: DIG_NODES.yes, statement: "Yes: winter crowds fill both piers.", extracts: [], points: [
        { id: DIG_NODES.buses, text: "Buses carry the winter commuters.", onId: null, side: "against", trust: null, disputed: false }] }
    ]);
  });

  it("by the roots given, in their order, each named by its path's ref; a root the snapshot does not hold is left out", () => {
    const paths = pathRewriteDigPathsOfRoots(snapshot, enrichment, new Map(), [{ ref: "b1", rootNodeId: DIG_NODES.yes },
      { ref: "b2", rootNodeId: DIG_NODES.no }, { ref: "b3", rootNodeId: "aaaaaaaa-0000-4000-8000-0000000000ff" }]);
    expect(paths.map((path) => [path.positionRef, path.statement, path.points.map((one) => one.id)])).toEqual([
      ["b1", "Yes: winter crowds fill both piers.", [DIG_NODES.buses]],
      ["b2", "No: winter ridership falls by half.", [DIG_NODES.queues, DIG_NODES.bridge]]]);
    // Given the judges' order, it is pathRewriteDigPathsOf exactly.
    expect(pathRewriteDigPathsOfRoots(snapshot, enrichment, new Map(), [{ ref: DIG_NODES.no, rootNodeId: DIG_NODES.no },
      { ref: DIG_NODES.yes, rootNodeId: DIG_NODES.yes }])).toEqual(pathRewriteDigPathsOf(snapshot, enrichment));
  });

  it.each([["HIDDEN-LOW-SCORE", "Recorded strength 0.3117 is at or below the ruled hidden-node threshold"],
    ["UNAUTHORED-BRANCH-HALTED", "Expansion halted after transport exhaustion; no node was authored to hide or reveal"]])
  ("a root in force that %s set aside still gives its path; a set-aside point under it is left out", (_mark, halted) => {
    const marked = { ...snapshot, nodes: snapshot.nodes.map((node) => node.nodeId === DIG_NODES.no || node.nodeId === DIG_NODES.bridge ? { ...node, excludedReason: halted } : node) };
    const paths = pathRewriteDigPathsOfRoots(marked, enrichment, new Map(), [{ ref: "b1", rootNodeId: DIG_NODES.no }]);
    expect(paths.map((path) => [path.positionRef, path.statement, path.points.map((one) => one.id)])).toEqual([
      ["b1", "No: winter ridership falls by half.", [DIG_NODES.queues]]]);
    // An R22 dig's set-aside position is still left out, as before.
    expect(pathRewriteDigPathsOf(marked, enrichment).map((path) => path.positionRef)).toEqual([DIG_NODES.yes]);
  });
});

/* ----------------------------------------------------------------- the backup checker */

describe("an answer so far whose checker cannot be reached", () => {
  const unreachable: Answer = (request) => {
    if (request.providerRef === GLM.providerRef) throw new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:dead");
    return SATISFIED;
  };
  const member = (seat: Readonly<{ providerRef: string; maker: string }>) => Object.freeze({ provider: { call: async () => { throw new Error("unused"); } }, providerRef: seat.providerRef, maker: seat.maker });
  const callOf = (gateway: ProviderGateway, logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>>,
    over: Partial<Parameters<typeof writePathOutcome>[0]> = {}): Parameters<typeof writePathOutcome>[0] => ({
    runId: RUN, subjectItemId: "path-outcome:b1", contractHash: engineContractHash(), pathNo: 1, maxRounds: 2,
    writerRef: HAIKU.providerRef, checkerRef: GLM.providerRef,
    material: pathOutcomeMaterial({ question: QUESTION, path: pathOf(1), readingLevel: null, language: ENGLISH }),
    randomBytes: closingRandomBytes(Buffer.from("one seed for one path, made up")), send: (request) => gateway.call(request), guard: pathRewriteGuard,
    log: (event, detail) => { logged.push({ event, detail }); }, ...over
  });

  it("a third company runs the same check at PATH_OUTCOME:CHECKER:1:1:BACKUP, with the very same packet", async () => {
    const { gateway, requests, sent } = team(() => written(), unreachable);
    const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
    const outcome = await writePathOutcome(callOf(gateway, logged, {
      checkerBackups: { candidates: [member(HAIKU), member(GLM), member(DEEPSEEK)] }
    }));
    expect(outcome).toMatchObject({ outcome: "READY", servedRound: 1 });
    expect(requests.map((request) => [request.callSiteKey, request.role, request.lane, request.providerRef])).toEqual([
      ["PATH_OUTCOME:WRITER:1:1", "SYNTHESIZER", "served", HAIKU.providerRef], ["PATH_OUTCOME:CHECKER:1:1", "EVALUATOR", "served", GLM.providerRef],
      ["PATH_OUTCOME:CHECKER:1:1:BACKUP", "EVALUATOR", "served", DEEPSEEK.providerRef]]);
    const [, planned, backup] = requests as [ProviderCallRequest, ProviderCallRequest, ProviderCallRequest];
    expect(backup.packet).toEqual(planned.packet);
    expect([backup.contractHash, backup.bound, backup.sharedFirstFieldCount]).toEqual([planned.contractHash, planned.bound, planned.sharedFirstFieldCount]);
    // As each left, through the guard: the backup's packet is the failed check's, byte for byte.
    expect(sent.map((entry) => entry.key)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:CHECKER:1:1:BACKUP"]);
    expect(sent[2]!.packet).toEqual(sent[1]!.packet);
    expect(outcome.rounds[0]!.checker?.lineage).toMatchObject({ maker: DEEPSEEK.maker, provider_ref: DEEPSEEK.providerRef });
    expect(logged.find((entry) => entry.event === "STORY_CHECKER_BACKUP_USED")?.detail).toEqual({ step: "PATH_OUTCOME", round: 1,
      signal: "UNREACHABLE", firstModel: GLM.providerRef, backupModel: DEEPSEEK.providerRef });
  });

  it("with no lists handed over, nothing changes: FAILED as before, and no backup is asked", async () => {
    const { gateway, requests } = team(() => written(), unreachable);
    const outcome = await writePathOutcome(callOf(gateway, []));
    expect(outcome).toMatchObject({ outcome: "FAILED", failureCode: "STORY_TRANSPORT_DEATH" });
    expect(requests.map((request) => request.callSiteKey)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1"]);
  });
});

describe("the runner's answer so far, with the run's members handed over", () => {
  it("a checker that cannot be reached: the backup's check is stored as the path's answer so far; without the lists, FAILED as before", async () => {
    const unreachable: Answer = (request) => {
      if (request.providerRef === GLM.providerRef) throw new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:dead");
      return SATISFIED;
    };
    const backed = team(() => written(), unreachable);
    const store = memoryStore();
    const candidates = [HAIKU, GLM, DEEPSEEK].map((seat) => Object.freeze({ provider: backed.gateway, providerRef: seat.providerRef, maker: seat.maker }));
    const outcome = await runPathOutcomeFor(jobOf({ gateway: backed.gateway, store: store.store, checkerBackups: { candidates } }), "b1");
    expect(outcome.state).toBe("READY");
    expect(store.rows.get("b1")).toEqual(outcome);
    expect(backed.requests.map((request) => [request.callSiteKey, request.providerRef])).toEqual([
      ["PATH_OUTCOME:WRITER:1:1", HAIKU.providerRef], ["PATH_OUTCOME:CHECKER:1:1", GLM.providerRef],
      ["PATH_OUTCOME:CHECKER:1:1:BACKUP", DEEPSEEK.providerRef]]);
    const today = team(() => written(), unreachable);
    const todayStore = memoryStore();
    expect(await runPathOutcomeFor(jobOf({ gateway: today.gateway, store: todayStore.store }), "b1")).toEqual(FAILED);
    expect(today.requests.map((request) => request.callSiteKey)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1"]);
  });
});

/* ----------------------------------------------------------------- a result debate (the end game, stage 2, Task 24: H′ and L21 to L23) */

describe("a result debate: the answer so far also says what the path settles, item by item, and why it did not take the rest", () => {
  const L23 = "The earlier answer leaves out an objection or fix: every point in the points field that speaks directly against the path's answer is named "
    + "either in the rests_on of an item or in not_taken, with one line saying why. Left out: {refs}.";
  const BUTTER = Object.freeze({ item: "Butter: 180 g", rests_on: ["P1"], disputed: true, other: "200 g" });
  const SALT = Object.freeze({ item: "Salt: 8 g", rests_on: [], disputed: false, other: null });
  const refusing = (ref: string, over: Record<string, unknown> = {}) => ({ point: ref, what: "Baking with steam", why: "A home oven has no steam.", path: null, ...over });
  /** A reply that settles butter and salt and refuses the points named; P2 is the one point that stands on path 1 against its answer. */
  const replyNaming = (...refs: string[]): string => written({ items: [BUTTER, SALT], not_taken: refs.map((ref) => refusing(ref)), nothing_settled: null });
  const SKIPPING = replyNaming();
  const settlesNaming = (...nodeIds: string[]) => ({ items: [{ ...BUTTER, rests_on: ["n1-1"] }, SALT],
    not_taken: nodeIds.map((point) => ({ point, what: "Baking with steam", why: "A home oven has no steam.", path_id: null })), nothing_settled: null });
  const OTHERS = [1, 2, 3].map((no) => { const { pathId, title, question } = pathOf(no); return { pathId, title, question }; });
  const deepseekOf = (gateway: ProviderGateway) => ({ candidates: [{ provider: gateway, providerRef: DEEPSEEK.providerRef, maker: DEEPSEEK.maker }] });
  /** One path's answer so far; each write gets the next reply (an error is thrown), the last one again when they run out. */
  async function outcomeWith(replies: ReadonlyArray<string | Error>, over: Partial<PathOutcomesJob> = {}, checker: Answer = () => SATISFIED) {
    let writes = 0;
    const at = new Map<ProviderCallRequest, number>();
    const run = team((request) => {
      if (!at.has(request)) at.set(request, writes++);
      const reply = replies[Math.min(at.get(request)!, replies.length - 1)]!;
      if (reply instanceof Error) throw reply;
      return reply;
    }, checker);
    const store = memoryStore();
    const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
    const outcome = await runPathOutcomeFor(jobOf({ gateway: run.gateway, store: store.store, result: true, otherPaths: OTHERS,
      writerBackups: deepseekOf(run.gateway), log: (event, detail) => { logged.push({ event, detail }); }, ...over }), "b1");
    const writer = run.requests.filter(isWriter);
    return { ...run, outcome, writer, calls: writer.length, stored: store.rows.get("b1"),
      sentBack: logged.filter((entry) => entry.event === "PATH_OUTCOME_SENT_BACK").map((entry) => entry.detail),
      putBack: logged.filter((entry) => /^PATH_OUTCOME_ITEMS?_(?:NOT_)?PUT_BACK$/u.test(entry.event)).map((entry) => entry.detail) };
  }
  /** The draft handed back to its writer, the packet's assistant message: the whole of what it wrote, letter for letter, with what it said the path settles. */
  const draftSaying = (members: Readonly<{ items: unknown; not_taken: unknown; nothing_settled: unknown }>) => {
    const { line, summary, fate, what_changed, view } = JSON.parse(written()) as Record<string, unknown>;
    return { role: "assistant", content: JSON.stringify({ line, summary, ...members, fate, what_changed, view }) };
  };
  const codesOf = (read: Readonly<{ parseStatus: string; parseError?: string | null }>): readonly string[] =>
    read.parseStatus === "PARSED" ? [] : (JSON.parse(read.parseError!) as { message: string }[]).map((issue) => issue.message);

  it("asked with the end game's two contracts; stored by the points' ids, its text written by code; the checker reads the members", async () => {
    const run = await outcomeWith([replyNaming("P2")]);
    expect(run.requests.map((request) => readPromptFrame(request.packet).contractId)).toEqual(["path.outcome.end-game.v1", "path.outcome-check.end-game.v1"]);
    expect(run.outcome).toEqual({ state: "READY", text: { line: WRITTEN_TEXT.line, summary: WRITTEN_TEXT.summary, fate: "PARTLY_HELD" },
      what_changed: [WRITTEN_TEXT.sentence], view: null, trust: "SURE_FOR_CASE", rests_on: ["n1-1", "n1-2"],
      settled: "Butter: 180 g (200 g)\nSalt: 8 g", settles: settlesNaming("n1-2") });
    expect(PathOutcomeSchema.parse(run.outcome)).toEqual(run.outcome);
    expect(run.stored).toEqual(run.outcome);
    expect(run.sentBack).toEqual([]);
    const candidate = JSON.parse(fieldsOf(run.requests[1]!.packet).get("answer_so_far")!) as Record<string, unknown>;
    expect(Object.keys(candidate)).toEqual(["line", "summary", "items", "not_taken", "nothing_settled", "fate", "what_changed", "view"]);
    expect(candidate).toMatchObject({ items: [BUTTER, SALT], not_taken: [refusing("P2")], nothing_settled: null });
  });

  it("a reply in today's form, without the members, is asked again; refused twice with no backup writer, FAILED is stored", async () => {
    const never = team(() => written());
    const store = memoryStore();
    expect(await runPathOutcomeFor(jobOf({ gateway: never.gateway, store: store.store, result: true }), "b1")).toEqual(FAILED);
    expect(never.sent.map((one) => one.key)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:WRITER:1:1"]);
    expect(store.rows.get("b1")).toEqual(FAILED);
  });

  it("nothing settled: the one line is the path's text", async () => {
    const run = await outcomeWith([written({ items: [], not_taken: [refusing("P2", { path: "b3" })], nothing_settled: "The arguing settled no amount." })]);
    expect(run.outcome).toMatchObject({ settled: "The arguing settled no amount.", settles: { items: [], nothing_settled: "The arguing settled no amount.",
      not_taken: [{ point: "n1-2", path_id: "b3" }] } });
  });

  it("the other paths are in the material by id, title and question, never its own; none when it is the only path, or no such debate", async () => {
    const fields = fieldsOf((await outcomeWith([replyNaming("P2")])).writer[0]!.packet);
    expect([...fields.keys()]).toEqual(["question", "path", "viewpoints", "other_paths", "points", "sources", "question_language"]);
    expect(JSON.parse(fields.get("other_paths")!)).toEqual(OTHERS.slice(1).map(({ pathId, title, question }) => ({ id: pathId, title, question })));
    const today = pathOutcomeMaterial({ question: QUESTION, path: pathOf(1), readingLevel: null, language: ENGLISH });
    for (const otherPaths of [undefined, [], OTHERS.slice(0, 1)]) {
      const alone = pathOutcomeMaterial({ question: QUESTION, path: pathOf(1), readingLevel: null, language: ENGLISH, result: true, ...(otherPaths === undefined ? {} : { otherPaths }) });
      expect(JSON.stringify(alone.fields)).toBe(JSON.stringify(today.fields));
    }
    // A debate that asks for a judgement: today's fields, contracts, size and index, byte for byte, whatever paths it has.
    for (const result of [undefined, false]) {
      const judged = pathOutcomeMaterial({ question: QUESTION, path: pathOf(1), readingLevel: null, language: ENGLISH, otherPaths: OTHERS, ...(result === undefined ? {} : { result }) });
      expect(JSON.stringify([judged.fields, judged.contracts, judged.bodyBytes, judged.sharedFieldCount])).toBe(JSON.stringify([today.fields, today.contracts, today.bodyBytes, today.sharedFieldCount]));
      expect(judged.index).toEqual(today.index);
      expect(judged.index).not.toHaveProperty("settles");
    }
  });

  it("a first write that skips an objection to the path is sent back once, by the same member at the same key; the better reply stands", async () => {
    const better = await outcomeWith([SKIPPING, replyNaming("P2")]);
    expect(better.calls).toBe(2);
    expect(better.writer.map((request) => [request.callSiteKey, request.providerRef, request.attemptScope])).toEqual(
      [1, 2].map(() => ["PATH_OUTCOME:WRITER:1:1", HAIKU.providerRef, undefined]));
    const sent = better.writer[1]!.packet.messages;
    expect(sent.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(sent.slice(0, 2)).toEqual(better.writer[0]!.packet.messages);
    // The member reads its own draft again, with what it said the path settles.
    expect(sent[2]).toEqual(draftSaying({ items: [BUTTER, SALT], not_taken: [], nothing_settled: null }));
    expect(sent[3]!.content).toContain(L23.replace("{refs}", "P2"));
    expect(better.outcome).toMatchObject({ state: "READY", settles: settlesNaming("n1-2") });
    expect(better.sentBack).toEqual([{ runId: RUN, pathId: "b1", round: 1, before: 1, after: 0 }]);
    // An objection an item took is named too, and needs no reason beside it.
    const took = await outcomeWith([written({ items: [{ ...BUTTER, rests_on: ["P1", "P2"] }], not_taken: [], nothing_settled: null })]);
    expect(took.calls).toBe(1);
  });

  // Final review of stage 2, F Important 1: an AI asked again deals with the steam and forgets the salt.
  describe("what a later reply forgets of an earlier one is put back by code, as after a dig: disputed, with no other side", () => {
    const SALT_P1 = { ...SALT, rests_on: ["P1"] };
    const naming = (items: readonly unknown[], ...refused: unknown[]): string => written({ items, not_taken: refused, nothing_settled: items.length === 0 ? "Nothing the answer can use." : null });
    const candidateOf = (run: Awaited<ReturnType<typeof outcomeWith>>, at: number) => JSON.parse(fieldsOf(run.requests.filter((request) => !isWriter(request))[at]!.packet).get("answer_so_far")!) as Record<string, unknown>;
    const settled = (run: Awaited<ReturnType<typeof outcomeWith>>) => [run.outcome.settled, run.outcome.settles!.items.map((one) => [one.item, one.rests_on])];

    it("in the reply it is sent back for: right after the item it followed, resting on what it rested on, and the checker reads it so", async () => {
      const run = await outcomeWith([naming([BUTTER, SALT_P1]), naming([BUTTER], refusing("P2"))]);
      expect(run.sentBack).toMatchObject([{ before: 1, after: 0 }]);
      expect(settled(run)).toEqual(["Butter: 180 g (200 g)\nSalt: 8 g (?)", [["Butter: 180 g", ["n1-1"]], ["Salt: 8 g", ["n1-1"]]]]);
      expect(run.outcome.settles!.items[1]).toMatchObject({ disputed: true, other: null });
      expect(run.outcome.settles!.not_taken.map((one) => one.point)).toEqual(["n1-2"]);
      expect(candidateOf(run, 0).items).toEqual([BUTTER, { ...SALT_P1, disputed: true }]);
      expect(run.putBack).toEqual([{ runId: RUN, pathId: "b1", round: 1, item: 2 }]);
      // A reply that settles nothing any more still holds both, and its line that nothing was settled goes.
      const none = await outcomeWith([naming([BUTTER, SALT]), naming([], refusing("P2"))]);
      expect([settled(none)[0], none.outcome.settles!.nothing_settled]).toEqual(["Butter: 180 g (200 g)\nSalt: 8 g (?)", null]);
    }, 20_000);

    it("not what the later reply changed, or gives the reason of; and never on a point the later reply refuses", async () => {
      const changed = await outcomeWith([naming([BUTTER, SALT]), naming([BUTTER, { ...SALT, item: "Salt: 9 g", rests_on: ["P2"] }])]);
      expect([settled(changed)[0], changed.putBack]).toEqual(["Butter: 180 g (200 g)\nSalt: 9 g", []]);
      const refused = await outcomeWith([naming([BUTTER, SALT]), naming([BUTTER], refusing("P2", { what: "Salt: 8 g" }))]);
      expect([settled(refused)[0], refused.putBack]).toEqual(["Butter: 180 g (200 g)", []]);
      const point = await outcomeWith([naming([BUTTER, SALT_P1]), naming([{ ...BUTTER, rests_on: [] }], refusing("P2"), refusing("P1"))]);
      expect(settled(point)[1]).toEqual([["Butter: 180 g", []], ["Salt: 8 g", []]]);
    }, 20_000);

    it("in the round after the checker's remarks too", async () => {
      const objection = JSON.stringify({ satisfied: false, problem: "It says the flour too firmly.", part: "items" });
      const run = await outcomeWith([replyNaming("P2"), naming([SALT], refusing("P2"))], {}, () => objection);
      expect([run.outcome.state, settled(run)[0]]).toEqual(["READY_WITH_RESERVATION", "Butter: 180 g (200 g)\nSalt: 8 g"]);
      expect(run.putBack).toEqual([{ runId: RUN, pathId: "b1", round: 2, item: 1 }]);
      expect(candidateOf(run, 1).items).toEqual([BUTTER, SALT]);
    }, 20_000);
  });

  it("a second reply that is no better, broken or missing never costs the path its first, and never asks a backup writer", async () => {
    const otherSkipping = written({ line: "Another answer.", items: [SALT], not_taken: [], nothing_settled: null });
    const died = new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:dead");
    const spent = new TypedDomainError("CALL_BUDGET_EXHAUSTED", "path-outcome:b1");
    for (const [second, after] of [[SKIPPING, 1], [otherSkipping, 1], ["This is not an answer so far.", null], [died, null], [spent, null]] as const) {
      const run = await outcomeWith([SKIPPING, second], { free: true });
      expect(run.outcome).toMatchObject({ state: "READY", text: { line: WRITTEN_TEXT.line }, settles: settlesNaming() });
      expect(run.calls).toBe(2);
      expect(run.requests.filter((request) => request.providerRef === DEEPSEEK.providerRef)).toEqual([]);
      expect(run.sentBack).toEqual([{ runId: RUN, pathId: "b1", round: 1, before: 1, after }]);
    }
  });

  it("only what stands on the path itself must be named: not a reply to an attack, a point the material left out, or a reply whose parent it left out", async () => {
    const attacked = pathOf(1, { points: [...pathOf(1).points, point("n1-3", "The winter count is ten years old.", "SURE", { side: "against", onId: "n1-2" })] });
    expect((await outcomeWith([replyNaming("P2")], { paths: [attacked] })).calls).toBe(1);
    // The largest path: its disputed points alone are kept. Those that answer another point are against it; every direct one is for the path.
    const cut = pathOf(1, { ...HUGE, ownWords: [], points: HUGE.points.map((one) => ({ ...one, side: one.disputed && one.onId === null ? "for" as const : "against" as const })) });
    const run = await outcomeWith([written({ items: [SALT], not_taken: [], nothing_settled: null, what_changed: [{ text: WRITTEN_TEXT.sentence, rests_on: [] }] })], { paths: [cut] });
    const shown = JSON.parse(fieldsOf(run.writer[0]!.packet).get("points")!) as Array<{ on: string; side: string }>;
    expect(shown.length).toBeLessThan(cut.points.length);
    expect(cut.points.some((one) => one.onId === null && one.side === "against")).toBe(true);
    expect(shown.some((one) => one.on === "path" && one.side === "against"), "a kept reply whose parent was cut reads as standing on the path").toBe(true);
    expect(run.outcome.state).toBe("READY");
    expect(run.calls).toBe(1);
  });

  it("a checker's revision is not sent back again; the checker may name items", async () => {
    const objection = JSON.stringify({ satisfied: false, problem: "It drops the sugar amount the opening gave.", part: "items" });
    const run = await outcomeWith([replyNaming("P2"), SKIPPING], {}, () => objection);
    expect(run.requests.map((request) => request.callSiteKey)).toEqual([
      "PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:WRITER:1:2", "PATH_OUTCOME:CHECKER:1:2"]);
    expect(run.writer[1]!.packet.messages[2]).toEqual(draftSaying({ items: [BUTTER, SALT], not_taken: [refusing("P2")], nothing_settled: null }));
    expect(run.writer[1]!.packet.messages[3]!.content).toContain("It drops the sugar amount the opening gave.");
    expect(run.outcome).toMatchObject({ state: "READY_WITH_RESERVATION", settles: settlesNaming() });
    expect(run.sentBack).toEqual([]);
  });

  it("a stop that ends this copy while the reply is sent back goes on: no check is asked, nothing is stored", async () => {
    for (const code of ["RUNNER_CLAIM_LOST", "RUNNER_RETIRING", "RUN_MONTH_PAUSED"]) {
      let writes = 0;
      const run = team(() => { if ((writes += 1) === 2) throw new TypedDomainError(code, "stopped"); return SKIPPING; });
      const store = memoryStore();
      const copy = pathCopyStops(run.gateway, store.store, endsThisCopy);
      await expect(runPathOutcomeFor(jobOf({ gateway: copy.gateway, store: copy.store, result: true }), "b1")).rejects.toMatchObject({ code });
      expect(store.rows.size).toBe(0);
      // The store would refuse the write after such a stop in any case: what shows that the stop went on is that nobody was asked after it.
      expect(run.requests.map((request) => request.callSiteKey), code).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:WRITER:1:1"]);
    }
  });

  it("withOneSendBack: the first when nothing is left out; the second only when it leaves out fewer; an error keeps the first, a stop goes on", async () => {
    const stop = new Error("this copy must stop");
    const asked: string[] = [];
    const sentBack = (first: string, again: string | Error) => withOneSendBack(first, (draft) => draft.length, async () => {
      asked.push(first);
      if (again instanceof Error) throw again;
      return again;
    }, (error) => error === stop);
    expect(await sentBack("", "never asked")).toBe("");
    expect(asked).toEqual([]);
    expect(await sentBack("ab", "c")).toBe("c");
    expect(await sentBack("ab", "")).toBe("");
    expect(await sentBack("ab", "cd")).toBe("ab");
    expect(await sentBack("ab", "cde")).toBe("ab");
    expect(await sentBack("ab", new Error("no answer"))).toBe("ab");
    expect(asked).toHaveLength(5);
    await expect(sentBack("ab", stop)).rejects.toBe(stop);
    expect(asked).toHaveLength(6);
  });

  it("each way the members can be wrong is refused under its own code and told in its own sentence; a judgement path keeps today's", async () => {
    const run = await outcomeWith([replyNaming("P2")]);
    const read = (over: Record<string, unknown>) => run.writer[0]!.classifyContent!(written({ items: [BUTTER, SALT], not_taken: [refusing("P2")], nothing_settled: null, ...over }), { finishReason: "stop" });
    const S = CONTENT_FOLLOW_UP_SENTENCES;
    for (const [over, code] of [
      [{ not_taken: [refusing("P2"), refusing("P1")] }, "PATH_SETTLES_POINT_NAMED_TWICE"], [{ not_taken: [refusing("P2", { path: "b9" })] }, "PATH_SETTLES_PATH_UNKNOWN"],
      [{ not_taken: [refusing("P2", { path: "b1" })] }, "PATH_SETTLES_PATH_UNKNOWN"], [{ nothing_settled: "Nothing." }, "PATH_SETTLES_NOTHING_SETTLED_PAIRING"],
      [{ items: [] }, "PATH_SETTLES_NOTHING_SETTLED_PAIRING"], [{ items: [{ ...SALT, other: "9 g" }] }, "PATH_SETTLES_OTHER_WITHOUT_DISPUTE"],
      [{ items: [{ ...SALT, rests_on: ["P14"] }] }, "PATH_SETTLES_REF_UNKNOWN"], [{ not_taken: [refusing("W1")] }, "PATH_SETTLES_REF_UNKNOWN"],
      [{ items: [{ ...SALT, item: "Salt: 8 g, because of P1" }] }, "PATH_SETTLES_REF_IN_TEXT"], [{ items: [{ ...BUTTER, other: "200 g (W1)" }] }, "PATH_SETTLES_REF_IN_TEXT"],
      [{ not_taken: [refusing("P2", { what: "The fix of P2" })] }, "PATH_SETTLES_REF_IN_TEXT"], [{ not_taken: [refusing("P2", { why: "P1 says no." })] }, "PATH_SETTLES_REF_IN_TEXT"],
      [{ items: [], nothing_settled: "P1 settled nothing." }, "PATH_SETTLES_REF_IN_TEXT"], [{ summary: "As P2 shows, it falls by half." }, "PATH_SETTLES_REF_IN_TEXT"],
      [{ what_changed: [{ text: WRITTEN_TEXT.sentence, rests_on: ["P9"] }] }, "PATH_OUTCOME_REF_NOT_IN_THE_MATERIAL"],
      // What is written afresh never says how the answer was made.
      [{ not_taken: [refusing("P2", { what: "Steam, as in the earlier answer" })] }, "TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE"],
      [{ not_taken: [refusing("P2", { why: "The material does not say how much." })] }, "TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE"],
      [{ items: [], nothing_settled: "Like the earlier answer, nothing." }, "TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE"]
    ] as const) {
      const refused = read(over);
      expect(codesOf(refused), JSON.stringify(over)).toEqual([code]);
      expect(contentFollowUpReasonOf(refused.parseError!, "SCHEMA_FAILED", "CONTENT")).toBe(S[code]);
    }
    // The path's own texts are held to what they were: an item, and the line, may say it.
    expect(read({ line: "The material does not say.", items: [{ ...SALT, item: "Salt: 8 g, not the earlier answer's" }] })).toMatchObject({ parseStatus: "PARSED" });
    // A disputed item may give no other version. A member too many, or missing, is refused as today's form refuses one.
    expect(read({ items: [{ ...BUTTER, other: null }] })).toMatchObject({ parseStatus: "PARSED" });
    for (const over of [{ settled: "Butter 180 g" }, { items: undefined }, { nothing_settled: undefined }, { items: [{ ...SALT, item: "Salt: 8 g\nSugar: 2 g" }] }]) {
      expect(read(over), JSON.stringify(over)).toMatchObject({ parseStatus: "SCHEMA_FAILED" });
    }
    const today = team();
    await runPathOutcomeFor(jobOf({ gateway: today.gateway, store: memoryStore().store }), "b1");
    const judged = today.requests[0]!.classifyContent!;
    const named = judged(written({ summary: "As P2 shows, it falls by half." }), { finishReason: "stop" });
    expect(contentFollowUpReasonOf(named.parseError!, "SCHEMA_FAILED", "CONTENT")).toBe(S.PATH_OUTCOME_REF_IN_PROSE);
    expect(judged(replyNaming("P2"), { finishReason: "stop" })).toMatchObject({ parseStatus: "SCHEMA_FAILED" });
    expect(today.requests[1]!.classifyContent!(JSON.stringify({ satisfied: false, problem: "It drops the sugar.", part: "items" }), { finishReason: "stop" }))
      .toMatchObject({ parseStatus: "SCHEMA_FAILED" });
  });

  /** Items of `chars` characters together with their other sides as the AI counts them, `count` of them, each disputed or none. */
  const itemsOf = (count: number, chars: number, disputed: boolean) => Array.from({ length: count }, (_, at) => {
    const each = Math.floor(chars / count) + (at < chars % count ? 1 : 0);
    return { item: "x".repeat(disputed ? each - 1 : each), rests_on: [], disputed, other: disputed ? "y" : null };
  });

  it("6,000 characters are measured on the text code writes: what it adds (a line end between items, the brackets of a disputed one) counts against the AI", async () => {
    const tooLong = await outcomeWith([written({ items: itemsOf(15, 6001 - 14, false), not_taken: [refusing("P2")], nothing_settled: null }), replyNaming("P2")]);
    // Refused on both its tries: as for any reply its form refuses, the backup writes its own.
    expect(tooLong.writer.map((request) => request.providerRef)).toEqual([HAIKU.providerRef, DEEPSEEK.providerRef]);
    expect(tooLong.outcome).toMatchObject({ state: "READY", settles: settlesNaming("n1-2") });
    const read = (items: unknown) => tooLong.writer[0]!.classifyContent!(written({ items, not_taken: [refusing("P2")], nothing_settled: null }), { finishReason: "stop" });
    expect(read(itemsOf(15, 6000 - 14, false))).toMatchObject({ parseStatus: "PARSED" });
    const refused = read(itemsOf(15, 6001 - 14, false));
    // Told what a member that is too long is told today: the form's sentence, and the member's place.
    expect(contentFollowUpReasonOf(refused.parseError!, "SCHEMA_FAILED", "CONTENT")).toBe(CONTENT_FOLLOW_UP_SENTENCES.SCHEMA_FAILED);
    expect(JSON.parse(refused.parseError!)).toMatchObject([{ path: ["items"] }]);
    // Sixty disputed items: 59 line ends and 60 pairs of brackets, 239 characters the AI did not write.
    expect(read(itemsOf(60, 6000 - 239, true))).toMatchObject({ parseStatus: "PARSED" });
    expect(read(itemsOf(60, 6000 - 238, true))).toMatchObject({ parseStatus: "SCHEMA_FAILED" });
    expect(read(itemsOf(61, 600, false))).toMatchObject({ parseStatus: "SCHEMA_FAILED" });
  });

  it("a reply at a limit is stored, one over it is asked again and its next reply stands: 6,001 characters, 180,001 stored bytes", async () => {
    const ZH: PathRewriteQuestion = { ...QUESTION, line: "镇上应该在明年夏天之前建第二个渡轮码头吗？" };
    const zh = (over: Record<string, unknown>): string => written({ line: "第二个码头在高峰时段有用。", summary: "高峰时段排队很长，但冬季乘客减少一半。",
      what_changed: [{ text: "争论表明冬季乘客减少一半。", rests_on: ["P1"] }], items: [{ ...SALT, item: "盐：8 克" }], nothing_settled: null, ...over });
    const stored = (not_taken: ReturnType<typeof refusing>[]) => settlesBytesOf({ items: [{ ...SALT, item: "盐：8 克" }], nothing_settled: null,
      not_taken: not_taken.map((one) => ({ point: "n1-2", what: one.what as string, why: one.why as string, path_id: null })) });
    /** Refusals that make the stored part exactly `bytes`: long ones in a three-byte script, then the last one filled up. */
    const refusalsOf = (bytes: number) => {
      const long = refusing("P2", { what: "蒸".repeat(200), why: "汽".repeat(600) });
      const list = [refusing("P2", { what: "蒸", why: "汽" })];
      while (stored([long, ...list]) <= bytes) list.unshift(long);
      let left = bytes - stored(list);
      const fill = (most: number) => { const some = Math.min(most, Math.floor(left / 3)); left -= some * 3; return some; };
      const what = fill(199); const why = fill(590);
      list[list.length - 1] = refusing("P2", { what: "蒸".repeat(1 + what), why: `${"汽".repeat(1 + why)}${"x".repeat(left)}` });
      expect(stored(list)).toBe(bytes);
      return list;
    };
    const job = { question: ZH, language: { name: "Chinese", tag: "zh" } };
    const NEXT = zh({ not_taken: [refusing("P2", { what: "用蒸汽烤", why: "家用烤箱没有蒸汽。" })] });
    const over = zh({ not_taken: refusalsOf(180_001) });
    /** The gateway's first try and its repair, answered in turn. */
    const repaired = async (first: string, next: string, more: Partial<PathOutcomesJob>) => {
      const run = team((_request, attempt) => (attempt === 1 ? first : next));
      const outcome = await runPathOutcomeFor(jobOf({ gateway: run.gateway, store: memoryStore().store, result: true, ...more }), "b1");
      return { outcome, tries: run.sent.filter((one) => one.key === "PATH_OUTCOME:WRITER:1:1").length };
    };
    expect(await repaired(over, NEXT, job)).toMatchObject({ tries: 2, outcome: { state: "READY", settles: { not_taken: [{ what: "用蒸汽烤" }] } } });
    const edge = await repaired(zh({ not_taken: refusalsOf(180_000) }), "never asked", job);
    expect(edge).toMatchObject({ tries: 1, outcome: { state: "READY" } });
    expect(settlesBytesOf(edge.outcome.settles!)).toBe(180_000);
    const longItems = written({ items: itemsOf(15, 6001 - 14, false), not_taken: [refusing("P2")], nothing_settled: null });
    expect(await repaired(longItems, replyNaming("P2"), {})).toMatchObject({ tries: 2, outcome: { state: "READY", settles: settlesNaming("n1-2") } });
  });

  it("fitPathOutcomeToTokenLine counts the end game writer's packet, the other paths in it", async () => {
    const counted: Array<readonly [string, boolean]> = [];
    const count: TokenCounter = async ({ packet }) => { counted.push([readPromptFrame(packet).contractId, fieldsOf(packet).has("other_paths")]); return 50_000; };
    await fitPathOutcomeToTokenLine({ ...HUGE_INPUT, result: true, otherPaths: OTHERS }, count, () => undefined);
    await fitPathOutcomeToTokenLine({ ...HUGE_INPUT, otherPaths: OTHERS }, count, () => undefined);
    expect(counted).toEqual([["path.outcome.end-game.v1", true], [PATH_OUTCOME_WRITER_V2_CONTRACT_ID, false]]);
  });

  it("on the largest path, items near their limit keep every body sent, the send-back and round 2 included, at or under the line", async () => {
    // Every kept point that stands on the path is against it, so the first write leaves them all out and is sent back.
    const against = pathOf(1, { ...HUGE, points: HUGE.points.map((one) => ({ ...one, side: "against" as const })) });
    const big = { line: long("The second pier helps at rush hour.", 300), fate: "PARTLY_HELD",
      summary: long("The queues at rush hour are real, but winter ridership falls by half.", 3900),
      items: Array.from({ length: 15 }, () => ({ item: long("Pier length 120 m, two berths, built in eight weeks.", 380), rests_on: ["P3"], disputed: false, other: null })),
      not_taken: [], nothing_settled: null,
      what_changed: [1, 2, 3].map(() => ({ text: long("The arguing showed that winter ridership falls by half in the town.", 950), rests_on: ["P3", "P6"] })), view: VIEW };
    const problem = JSON.stringify({ satisfied: false, problem: long("The items drop the second berth the opening gave.", 3900), part: "items" });
    const run = await outcomeWith([JSON.stringify(big)], { paths: [against], readingLevel: "plain" }, () => problem);
    expect(run.outcome.state).toBe("READY_WITH_RESERVATION");
    expect(run.outcome.settled).toBe(big.items.map((one) => one.item).join("\n"));
    expect(run.sent.map((one) => one.key)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:WRITER:1:2", "PATH_OUTCOME:CHECKER:1:2"]);
    for (const one of run.sent) expect(pathRewriteBodyBytes(one.packet), one.key).toBeLessThanOrEqual(LINE);
  });
});
