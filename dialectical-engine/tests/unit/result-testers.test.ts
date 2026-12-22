// tests/unit/result-testers.test.ts
// Intent first, part 3a, Task 6 (plan decisions 3, 4 and 11): OTHER COMPANIES TEST THE RESULT. On a paid plan the debate's receipt names how
// many testers there are (`end_game_attackers`); each is an AI of a company other than the builder's and than every tester chosen before it
// (the checker's company may test). Fix round 1 of Task 6's review: a tester's call key is its SEAT, decided before any call: seat n keeps
// the AI an earlier copy's record holds at RESULT:TEST:<n> while it is still a candidate of a free company; the empty seats are filled in
// the order given (the runner orders them asked-first-then-cheapest); each tester is asked at its own seat's key, all at once, contract
// result.test.v1 over the question, what the person wanted and the result's text (then the reader and language fields), at the first debate's checker bound. A tester that fails or is refused gives no finding. Their
// money is the debate's attempts (BODY), never walled. Data made up.
import { describe, expect, it } from "vitest";
import { debateResultText, type DebateResult } from "@debateai/contract";
import { TypedDomainError, questionLanguageOf } from "@debateai/kernel";
import {
  ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type PromptPacket, type ProviderCallRequest, type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import { RESULT_TEST_CONTRACT_ID, type StoryCheckerBackups, type StoryRoleMaker } from "@debateai/story";
import { providerCallCostEnvelopePhase, providerCallSharedWall } from "@debateai/runner";
import { askedFirstThenCheapest } from "../../apps/runner/src/cheapest-first.js";
import type { PathRewriteQuestion } from "../../apps/runner/src/path-rewrite-material.js";
import { PATHS_RESULT_SUBJECT, resultTesterSeats, testPathsResult } from "../../apps/runner/src/paths-result.js";

/* ----------------------------------------------------------------- the world */

const RUN = "66666666-6666-4666-8666-666666666666";
const Q = "Give me a panettone recipe I can bake at home this weekend.";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: Q, place: null, time: null, purpose: null, readingLevel: null, language: null });
const BRIEF = "A full panettone recipe with amounts, steps and times.";
const RESULT: DebateResult = Object.freeze({
  parts: [{ heading: "Dough", lines: ["Flour: 500 g", "Butter: 180 g"] }, { heading: "Steps", lines: ["Rise it for 12 hours."] }],
  still_argued: [], not_argued: ["Candied orange: 120 g"], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false
});

const unused: ProviderGateway = { call: async () => { throw new Error("test: not this gateway"); } };
const member = (providerRef: string, maker: string) => Object.freeze({ provider: unused, providerRef, maker });
const HAIKU = member("ref-haiku", "Anthropic");
const SONNET = member("ref-sonnet", "Anthropic");
const GLM = member("ref-glm", "Z.AI");
const DEEPSEEK = member("ref-deepseek", "DeepSeek");
const DEEPSEEK_2 = member("ref-deepseek-2", "DeepSeek");
const MIMO = member("ref-mimo", "Xiaomi");
const QWEN = member("ref-qwen", "Alibaba");

/* ----------------------------------------------------------------- who tests */

const refsOf = (seats: ReturnType<typeof resultTesterSeats>): string[] => seats.map((entry) => entry.seat.providerRef);

describe("resultTesterSeats: at most the receipt's count, each of another company than the builder's and every one before it", () => {
  const backups: StoryCheckerBackups = Object.freeze({ candidates: [HAIKU, SONNET, GLM, DEEPSEEK, DEEPSEEK_2, MIMO, QWEN] });

  it("Plus with four other companies and two testers: the first two in order, two companies, never the builder's (the checker's may test)", () => {
    const seats = resultTesterSeats(backups, HAIKU.providerRef, 2);
    expect(seats.map((entry) => entry.n)).toEqual([1, 2]);
    expect(refsOf(seats)).toEqual([GLM.providerRef, DEEPSEEK.providerRef]);
    expect(new Set(seats.map((entry) => entry.seat.maker)).size).toBe(2);
    expect(seats.map((entry) => entry.seat.maker)).not.toContain("Anthropic");
  });

  it("three testers skip a company already chosen; never more than the companies there are", () => {
    expect(refsOf(resultTesterSeats(backups, HAIKU.providerRef, 3))).toEqual(["ref-glm", "ref-deepseek", "ref-mimo"]);
    const two = Object.freeze({ candidates: [HAIKU, SONNET, DEEPSEEK, DEEPSEEK_2, GLM] });
    expect(resultTesterSeats(two, HAIKU.providerRef, 3).map((entry) => [entry.n, entry.seat.providerRef])).toEqual([[1, "ref-deepseek"], [2, "ref-glm"]]);
  });

  it("Free (a count of 0): none; a builder's company known only from the makers list is still left out", () => {
    expect(resultTesterSeats(backups, HAIKU.providerRef, 0)).toEqual([]);
    expect(resultTesterSeats(backups, HAIKU.providerRef, 0, () => ["ref-glm"])).toEqual([]);
    const benched = Object.freeze({ candidates: [SONNET, GLM], makers: [{ providerRef: "ref-haiku", maker: "Anthropic" }] });
    expect(refsOf(resultTesterSeats(benched, "ref-haiku", 2))).toEqual(["ref-glm"]);
  });

  it("a recorded seat keeps its AI at its own n: B at seat 2 and nothing at seat 1 → seat 1 the first other company that is not B, seat 2 B", () => {
    const recorded = (n: number): readonly string[] => (n === 2 ? ["ref-glm"] : []);
    expect(resultTesterSeats(backups, HAIKU.providerRef, 2, recorded).map((entry) => [entry.n, entry.seat.providerRef]))
      .toEqual([[1, "ref-deepseek"], [2, "ref-glm"]]);
  });

  it("a seat whose recorded AI is no longer a candidate (or is the builder) is filled again in order", () => {
    const gone = (n: number): readonly string[] => (n === 1 ? ["ref-gone"] : n === 2 ? ["ref-haiku"] : []);
    expect(resultTesterSeats(backups, HAIKU.providerRef, 2, gone).map((entry) => [entry.n, entry.seat.providerRef]))
      .toEqual([[1, "ref-glm"], [2, "ref-deepseek"]]);
  });

  it("two recorded seats of the same company: only the first keeps its AI; the second is filled with a new company", () => {
    const same = (n: number): readonly string[] => (n === 1 ? ["ref-deepseek"] : n === 2 ? ["ref-deepseek-2"] : []);
    expect(resultTesterSeats(backups, HAIKU.providerRef, 2, same).map((entry) => [entry.n, entry.seat.providerRef]))
      .toEqual([[1, "ref-deepseek"], [2, "ref-glm"]]);
  });

  it("a recorded seat beyond the receipt's count is never a seat", () => {
    const beyond = (n: number): readonly string[] => (n === 3 ? ["ref-mimo"] : []);
    expect(refsOf(resultTesterSeats(backups, HAIKU.providerRef, 2, beyond))).toEqual(["ref-glm", "ref-deepseek"]);
  });

  it("asked first, then cheapest: the empty seats are filled in the order given", () => {
    const ordered = askedFirstThenCheapest(backups.candidates, (candidate) => candidate.providerRef, () => undefined, ["ref-mimo"]);
    expect(refsOf(resultTesterSeats({ candidates: ordered }, HAIKU.providerRef, 2))).toEqual(["ref-mimo", "ref-glm"]);
  });
});

/* ----------------------------------------------------------------- the testers' calls */

type Answer = (request: ProviderCallRequest, attempt: number) => string;
const resultOf = (request: ProviderCallRequest, content: string): ProviderCallResult => ({ rawArtifactRef: `raw:${request.callSiteKey}`,
  ledgerEntryRef: `ledger:${request.callSiteKey}`, content, provider: "openai-compatible-http", model: "unit/model", maker: "unit", modelVersion: "test" });
/** A gateway that answers as `answer` says: a refused reply is sent back once with its repair packet, then refused for good. */
function scripted(answer: Answer) {
  const requests: ProviderCallRequest[] = [];
  const sent: PromptPacket[] = [];
  const gateway: ProviderGateway = {
    async call(request) {
      requests.push(request);
      let packet = request.vendorPacketOf === undefined ? request.packet : await request.vendorPacketOf(request.packet);
      for (let attempt = 1; ; attempt += 1) {
        sent.push(packet);
        const content = answer(request, attempt);
        const read = request.classifyContent?.(content, { finishReason: "stop" }) ?? { parseStatus: "PARSED" as const, parseError: null };
        if (read.parseStatus === "PARSED") return resultOf(request, content);
        if (attempt >= 2) throw new ProviderContentUnacceptedError(attempt, read.parseStatus, read.parseError, "raw:refused", "ledger:refused");
        packet = request.buildRepairPacket!({ rawText: content, parseStatus: read.parseStatus, parseError: read.parseError, failureClass: "CONTENT" });
      }
    }
  };
  return { gateway, requests, sent };
}
const finding = (n: number) => Object.freeze({ found: `The oven heat is missing (${String(n)}).`, why: "The person cannot bake it.",
  fix: "Bake at 170 °C for 50 minutes." });
const frameOf = (packet: PromptPacket) => readPromptFrame({ messages: packet.messages.slice(0, 2) });
const testersOf = (gateway: ProviderGateway, refs: readonly string[]): { n: number; seat: StoryRoleMaker }[] =>
  refs.map((providerRef, at) => Object.freeze({ n: at + 1, seat: Object.freeze({ provider: gateway, providerRef }) }));
const run = (gateway: ProviderGateway, refs: readonly string[], over: Partial<Parameters<typeof testPathsResult>[0]> = {}) =>
  testPathsResult({ runId: RUN, question: QUESTION, brief: BRIEF, result: RESULT, testers: testersOf(gateway, refs),
    send: (maker, request) => maker.provider.call(request), log: () => undefined, ...over });

describe("testPathsResult: each tester once, at RESULT:TEST:<n>, result.test.v1 over the question, the wish and the result", () => {
  it("asks tester n at RESULT:TEST:<n> as an EVALUATOR on the served lane, at the first debate's checker bound; its findings in tester order", async () => {
    const team = scripted((request) => JSON.stringify(finding(Number(request.callSiteKey.split(":")[2]))));
    const findings = await run(team.gateway, ["ref-glm", "ref-deepseek"]);
    expect(team.requests.map((request) => [request.callSiteKey, request.providerRef])).toEqual([["RESULT:TEST:1", "ref-glm"], ["RESULT:TEST:2", "ref-deepseek"]]);
    for (const request of team.requests) {
      expect(request).toMatchObject({ runId: RUN, subjectItemId: PATHS_RESULT_SUBJECT, role: "EVALUATOR", lane: "served", preferredResponseFormat: "json_object",
        bound: INVESTIGATION_REPORT_POLICY.firstDebateCheckerBound });
      const frame = frameOf(request.packet);
      expect(frame.contractId).toBe(RESULT_TEST_CONTRACT_ID);
      expect(frame.fields).toEqual([{ name: "question", content: Q }, { name: "wanted", content: BRIEF }, { name: "result", content: debateResultText(RESULT) }]);
      // Decision 3: the debate's attempts, never walled (the RESULT: prefix), as the build's.
      expect(providerCallCostEnvelopePhase(request)).toBe("BODY");
      expect(providerCallSharedWall(request)).toBe("EXEMPT");
    }
    expect(findings).toEqual([finding(1), finding(2)]);
  });

  it("the reader and the locked language close the material, as every step's", async () => {
    const team = scripted(() => JSON.stringify(finding(1)));
    await run(team.gateway, ["ref-glm"], { question: { ...QUESTION, readingLevel: "plain", language: questionLanguageOf("en", Q) } });
    expect(frameOf(team.requests[0]!.packet).fields.map((entry) => entry.name)).toEqual(["question", "wanted", "result", "reader", "question_language"]);
  });

  it("all at once: every tester is asked before any answers", async () => {
    const asked: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const gateway: ProviderGateway = {
      async call(request) {
        asked.push(request.callSiteKey);
        if (asked.length === 3) release();
        await held;
        return resultOf(request, JSON.stringify(finding(1)));
      }
    };
    expect(await run(gateway, ["ref-glm", "ref-deepseek", "ref-mimo"])).toHaveLength(3);
    expect(asked.sort()).toEqual(["RESULT:TEST:1", "RESULT:TEST:2", "RESULT:TEST:3"]);
  });

  it("a tester refused after its repair, or whose call fails, gives no finding; the others' stand; all refused: none", async () => {
    const team = scripted((request) => (request.providerRef === "ref-glm" ? "not a finding" : JSON.stringify(finding(2))));
    expect(await run(team.gateway, ["ref-glm", "ref-deepseek"])).toEqual([finding(2)]);
    // The refused reply was sent back once with its repair packet.
    expect(team.requests).toHaveLength(2);
    expect(team.sent).toHaveLength(3);
    const failing: ProviderGateway = { call: async (request) => {
      if (request.providerRef === "ref-deepseek") throw new ProviderCallFailedError(new Error("down"), 1, "FAILED", "ledger:failed");
      return resultOf(request, JSON.stringify(finding(1)));
    } };
    expect(await run(failing, ["ref-glm", "ref-deepseek"])).toEqual([finding(1)]);
    expect(await run(scripted(() => JSON.stringify({ found: "x" })).gateway, ["ref-glm", "ref-deepseek"])).toEqual([]);
  });

  it("each tester is asked at its own seat's key, and the findings come in seat order", async () => {
    const team = scripted((request) => JSON.stringify(finding(Number(request.callSiteKey.split(":")[2]))));
    const seats = [{ n: 2, seat: { provider: team.gateway, providerRef: "ref-glm" } }, { n: 1, seat: { provider: team.gateway, providerRef: "ref-deepseek" } }];
    const findings = await run(team.gateway, [], { testers: seats });
    expect(team.requests.map((request) => [request.callSiteKey, request.providerRef]).sort()).toEqual([["RESULT:TEST:1", "ref-deepseek"], ["RESULT:TEST:2", "ref-glm"]]);
    expect(findings).toEqual([finding(1), finding(2)]);
  });

  it("no tester: no call, no finding", async () => {
    const team = scripted(() => JSON.stringify(finding(1)));
    expect(await run(team.gateway, [])).toEqual([]);
    expect(team.requests).toEqual([]);
  });

  it("a stop that ends this copy leaves as it came", async () => {
    const stop = new TypedDomainError("RUNNER_CLAIM_LOST", "test-layer");
    await expect(run({ call: async () => { throw stop; } }, ["ref-glm"])).rejects.toBe(stop);
  });
});
