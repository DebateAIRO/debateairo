// tests/unit/start-list-result-prompt.test.ts
// Intent first, part 2, Task 1 (spec 2026-12-21 §6 part 2, §7 wording B): when the person asked to be given a thing (a result debate), the
// list writers are asked with a new sealed wording, start.list.result.v1, that suggests what must be settled to give them that. Its answer
// form is today's list form. Without the flag every start-step packet is today's, byte for byte, and the merge, the late merge, the combine
// and the fit keep today's contracts in both cases. Data is made up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lockedReplyLanguageExpectation, questionLanguageFromRun, replyLanguageExpectation } from "@debateai/kernel";
import {
  LIST_RESULT_INSTRUCTION, START_LIST_RESULT_CONTRACT_ID, START_LIST_RESULT_PROMPT_CONTRACT, START_LIST_RESULT_SEALED_CONTRACTS, START_STEP_CONTRACTS,
  START_STEP_SEALED_CONTRACTS, startCombineSpec, startFitSpec, startListSpec, startMergeLateSpec, startMergeSpec, type MapAngle, type MapCallOutcome,
  type MapCallRequest, type MapCaller, type MapSeat, type MapStepSpec, type StartSpecContext
} from "@debateai/map";
import type { StartListViewpoint, StartMenu } from "@debateai/contract";
import { runBuiltMenu } from "../../apps/runner/src/paths-run.js";

/** Wording B of the spec's section 7, its quoted lines joined by single spaces. */
const WORDING_B = "The person has said what they want the answer to give them. Suggest what must be settled to give them exactly that. You "
  + "are given one to four angles to look from. For each angle, suggest paths that someone looking from that angle would think of and others "
  + "might miss. A path is a short title and one question that, once settled, fixes one part of what the person asked for or one choice it "
  + "depends on, with one short line on what it decides. Suggest three to six paths in all, each clearly different from the others, and make "
  + "sure the part the result cannot exist without is among them. Do not answer the main question and do not repeat it in other words.";

const Q_EN = "Give me a two-week plan for building a second ferry pier in Harbour Town.";
const Q_RO = "Dă-mi un plan de două săptămâni pentru al doilea debarcader din orașul Harbour.";
const RO = questionLanguageFromRun("ro", "Romanian")!;
const CTX_EN: StartSpecContext = { questionLine: Q_EN, languageName: "English", languageTag: "und", replyLanguage: replyLanguageExpectation(Q_EN), readingLevel: null };
const CTX_RO_LOCKED: StartSpecContext = { questionLine: Q_RO, languageName: "Romanian", languageTag: "ro",
  replyLanguage: lockedReplyLanguageExpectation(RO, Q_RO), readingLevel: "plain" };
const G1: MapAngle = { angleId: "g1", kind: "PRACTICAL", label: "What it takes", focus: "What building and running it would need." };
const G2: MapAngle = { angleId: "g2", kind: "OPPOSITE_CASE", label: "The case against", focus: "Why a second pier could be a mistake." };
const viewpoint = (id: string, title: string): StartListViewpoint => ({ viewpoint_id: id, title, question: `Does ${title.toLowerCase()} matter here?`,
  why: `${title} could change the plan.`, angle_id: "g1" });
const SIX: readonly StartListViewpoint[] = ["Queues", "Winter", "Costs", "Crews", "Dredging", "Tourists"].map((title, at) => viewpoint(`pt1${at + 1}`, title));
const PRIOR = {
  paths: [{ path_ref: "kp00", title: "Queues", question: "Does queues matter here?" }, { path_ref: "kp01", title: "Winter", question: "Does winter matter here?" }],
  viewpoints: SIX.slice(0, 2).map((one) => ({ ...one, repeat_ids: [] })), repeats: []
} as unknown as StartMenu;
const SRC = join(process.cwd(), "packages/map/src");

/** What a packet carries to the AI: the contract (id, instruction, form) and the material. */
const packetOf = (spec: MapStepSpec<unknown>) => ({ contract: spec.contract, material: spec.material });

describe("the list writers' result wording (start.list.result.v1)", () => {
  it("is wording B, character for character, with today's list form, in its own frozen list of one", () => {
    expect(LIST_RESULT_INSTRUCTION).toBe(WORDING_B);
    expect(START_LIST_RESULT_CONTRACT_ID).toBe("start.list.result.v1");
    expect(START_LIST_RESULT_PROMPT_CONTRACT).toEqual({ contractId: "start.list.result.v1", instruction: WORDING_B,
      answerForm: START_STEP_CONTRACTS.list.answerForm });
    expect(Object.isFrozen(START_LIST_RESULT_PROMPT_CONTRACT)).toBe(true);
    expect(START_LIST_RESULT_SEALED_CONTRACTS).toEqual([START_LIST_RESULT_PROMPT_CONTRACT]);
    expect(Object.isFrozen(START_LIST_RESULT_SEALED_CONTRACTS)).toBe(true);
  });

  it("lives in its own file, marked as the owners' drafted wording sealed as a new version; today's five are untouched", () => {
    const source = readFileSync(join(SRC, "start-prompts-result.ts"), "utf8");
    expect(source.split("// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.").length - 1).toBe(1);
    expect(source).not.toContain("OWNER WORDING — approved; sealed");
    expect(START_STEP_SEALED_CONTRACTS.map((contract) => contract.contractId))
      .toEqual(["start.list.v1", "start.merge.v1", "start.merge-late.v1", "start.combine.v1", "start.fit.v1"]);
    expect(START_STEP_CONTRACTS.list.instruction).not.toBe(WORDING_B);
  });
});

describe("a list writer's call in a result debate", () => {
  it("is asked with start.list.result.v1: wording B, then today's reader and language lines, and today's material", () => {
    for (const ctx of [CTX_EN, CTX_RO_LOCKED]) {
      const today = startListSpec(ctx, [G1, G2], 2);
      const result = startListSpec({ ...ctx, result: true }, [G1, G2], 2);
      expect(result.contract.contractId).toBe(START_LIST_RESULT_CONTRACT_ID);
      expect(today.contract.instruction.startsWith(START_STEP_CONTRACTS.list.instruction)).toBe(true);
      expect(result.contract.instruction).toBe(`${WORDING_B}${today.contract.instruction.slice(START_STEP_CONTRACTS.list.instruction.length)}`);
      expect(result.contract.answerForm).toBe(today.contract.answerForm);
      expect(result.material).toEqual(today.material);
      expect(result.step).toBe("START_LIST");
    }
  });

  it("without the flag, or with it false, the packet is today's, byte for byte", () => {
    for (const ctx of [CTX_EN, CTX_RO_LOCKED]) {
      const today = packetOf(startListSpec(ctx, [G1], 1));
      expect(today.contract.contractId).toBe("start.list.v1");
      expect(packetOf(startListSpec({ ...ctx, result: false }, [G1], 1))).toEqual(today);
      expect(JSON.stringify(packetOf(startListSpec({ ...ctx, result: false }, [G1], 1)))).toBe(JSON.stringify(today));
    }
  });

  it("the merge, the late merge, the combine and the fit keep today's contracts and material with the flag set", () => {
    for (const ctx of [CTX_EN, CTX_RO_LOCKED]) {
      const flagged = { ...ctx, result: true };
      const pairs = [
        [startMergeSpec(ctx, { said: [], viewpoints: SIX }), startMergeSpec(flagged, { said: [], viewpoints: SIX }), "start.merge.v1"],
        [startMergeLateSpec(ctx, { said: [], prior: PRIOR, viewpoints: [viewpoint("pt21", "Crews")] }),
          startMergeLateSpec(flagged, { said: [], prior: PRIOR, viewpoints: [viewpoint("pt21", "Crews")] }), "start.merge-late.v1"],
        [startCombineSpec(ctx, [{ title: "Queues", question: "Q1?" }, { title: "Costs", question: "Q2?" }]),
          startCombineSpec(flagged, [{ title: "Queues", question: "Q1?" }, { title: "Costs", question: "Q2?" }]), "start.combine.v1"],
        [startFitSpec(ctx, { ownText: "My view.", paths: [{ key: "a", title: "Queues", question: "Q1?" }] }),
          startFitSpec(flagged, { ownText: "My view.", paths: [{ key: "a", title: "Queues", question: "Q1?" }] }), "start.fit.v1"]
      ] as const;
      for (const [today, withFlag, id] of pairs) {
        expect(today.contract.contractId).toBe(id);
        expect(packetOf(withFlag as MapStepSpec<unknown>)).toEqual(packetOf(today as MapStepSpec<unknown>));
      }
    }
  });
});

describe("a run's own menu in a result debate", () => {
  const seat = (aiRef: string, maker: string): MapSeat => Object.freeze({ aiRef, maker });
  /** Records every request; the planner fails (the fixed angles), every list one viewpoint, the merge an empty one. */
  const scripted = (): MapCaller & { requests: MapCallRequest<unknown>[] } => {
    const requests: MapCallRequest<unknown>[] = [];
    return {
      requests,
      call: async <T>(request: MapCallRequest<T>): Promise<MapCallOutcome<T>> => {
        requests.push(request as MapCallRequest<unknown>);
        if (request.step === "ANGLES") return { kind: "FAILED", code: "SCRIPTED" };
        if (request.step === "START_LIST") {
          const angles = request.spec.material.find((entry) => entry.name === "angles")!.content;
          const ids = (JSON.parse(angles) as { angle_id: string }[]).map((one) => one.angle_id);
          return { kind: "OK", value: { paths: [{ angle_id: ids[0]!, title: `Title ${request.callSiteKey}`, question: "A question?", why: "Why." }] } as T };
        }
        return { kind: "OK", value: { repeats: [], paths: [], cards: [], suggestions: [] } as T };
      }
    };
  };
  const input = (caller: MapCaller) => ({ runId: "11111111-2222-4333-8444-555555555555", questionLine: Q_EN, languageName: "English",
    languageTag: "en", readingLevel: null, clarifyLines: [], seats: [seat("pA", "A"), seat("pB", "B")], haiku: seat("pH", "H"), caller });
  const idsOf = (caller: ReturnType<typeof scripted>) => caller.requests.map((request) => `${request.step}:${request.spec.contract.contractId}`);

  it("passes the flag to the list writers only: the planner and the merge are asked as today", async () => {
    const today = scripted();
    await runBuiltMenu(input(today));
    const unflagged = scripted();
    await runBuiltMenu({ ...input(unflagged), result: false });
    const flagged = scripted();
    await runBuiltMenu({ ...input(flagged), result: true });
    expect(idsOf(today)).toEqual(["ANGLES:map.angles.v2", "START_LIST:start.list.v1", "START_LIST:start.list.v1", "START_MERGE:start.merge.v1"]);
    expect(idsOf(unflagged)).toEqual(idsOf(today));
    expect(idsOf(flagged)).toEqual(["ANGLES:map.angles.v2", "START_LIST:start.list.result.v1", "START_LIST:start.list.result.v1",
      "START_MERGE:start.merge.v1"]);
    // Every packet but the lists' contract is today's; the lists' material is today's.
    flagged.requests.forEach((request, at) => {
      const was = today.requests[at]!;
      expect(request.spec.material, request.callSiteKey).toEqual(was.spec.material);
      if (request.step !== "START_LIST") expect(request.spec.contract, request.callSiteKey).toEqual(was.spec.contract);
    });
    unflagged.requests.forEach((request, at) => { expect(packetOf(request.spec), request.callSiteKey).toEqual(packetOf(today.requests[at]!.spec)); });
  });
});
