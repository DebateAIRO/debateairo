// Intent first, part 3a, Task 1: every new sealed wording of the result (I, J, K, and the L, M and N variants), the reply forms, the reply
// checks, and the result's block at the end of the engine's seal. Each wording is the spec's (§7), pasted here character for character.
// Data is made up.
import { describe, expect, it } from "vitest";
import {
  ANSWER_UPDATE_CHECK_FORM, ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT, ANSWER_UPDATE_FORM, ANSWER_UPDATE_FOLLOW_UPS_V1_PROMPT_CONTRACT,
  ANSWER_UPDATE_LATER_FOLLOW_UPS_V1_PROMPT_CONTRACT, ANSWER_UPDATE_LATER_V1_PROMPT_CONTRACT, ANSWER_UPDATE_V1_PROMPT_CONTRACT,
  REPORT_ANSWER_CHECK_FORM, REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT, REPORT_ANSWER_FOLLOW_UPS_V6_PROMPT_CONTRACT,
  REPORT_ANSWER_LATER_FOLLOW_UPS_V6_PROMPT_CONTRACT, REPORT_ANSWER_LATER_V6_PROMPT_CONTRACT, REPORT_ANSWER_V3_FORM, REPORT_ANSWER_V6_PROMPT_CONTRACT,
  END_GAME_SEALED_CONTRACTS, REPORT_REPLY_ISSUES, RESULT_BUILD_FORM, RESULT_PROSE, RESULT_REPAIR_FORM, RESULT_SEALED_CONTRACTS, RESULT_TEST_FORM, ResultBuildReplySchema,
  ResultRepairReplySchema, ResultTestReplySchema, STORY_PATHS_V5_ANSWER_FORM, STORY_PATHS_V7_INSTRUCTION, answerUpdateResultContract,
  reportAnswerResultContract, resultReplyIssues, type ReportIndex
} from "@debateai/story";
import { TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE } from "@debateai/kernel";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";

const I = "Write the result the person asked for, from the material below. The material holds the person's question, what they said the "
  + "answer should give them, what each path of the debate settled, the points argued and the pages read. Write the result out in full, "
  + "complete enough for the person to use as it stands, one item to a line, with short plain headings where it has parts. Use what the "
  + "paths settled, and make the parts fit each other: where two paths pull against each other, choose, and say in one line what you chose "
  + "and why. Where the result needs an amount or a step that no path settled, give the best you can support and name those under a last "
  + "line, \"Not argued in this debate\". Where a path left something disputed, use the better supported side and name it under \"Still "
  + "argued\". Give the best version the debate supports; never call it the best there is unless the paths show that. If the paths show "
  + "that no single version fits and the choice turns on something only the person can weigh, say that plainly and set out the versions. "
  + "Write in your own words and never copy a page's wording. Never mention the material, the paths or how the debate works. Write in the "
  + "question's language, to the person as \"you\".";
const J = "Below is a result written for a person, with their question and what they said the answer should give them. Find the one thing "
  + "most likely to make this result fail for this person when they use it, or the one place where its parts do not fit each other. Say "
  + "why, and give the exact change that fixes it, with its amounts. Do not write a different result.";
const K = "Below are the result you wrote and what other AIs found when they tested it. Apply each fix that names a real failure and fits "
  + "the rest of the result, and adjust anything that depends on it. Where you do not apply a fix, leave the result as it is and name the "
  + "objection under \"Still argued\". Return the whole result, and say in one or two sentences what testing changed.";
const L = "The material holds the result the person asked for. The person sees it above your answer. Do not repeat it and do not change "
  + "anything in it. Say why it is this version, what still stands against it, and what the person should do next. If it is not proven to "
  + "be the best, say so plainly and say what would show it.";
const M = "When the material holds a result the person asked for, the headline names that result, and the summary says in two or three "
  + "sentences why it is this version and which of its parts are still argued.";
const N = "When the material holds a result, the result must be complete enough for the person to use without looking anything else up, "
  + "its parts must fit each other, and it must claim no more than the paths support.";

const IDS = ["result.build.v1", "result.test.v1", "result.repair.v1",
  "report.answer.result.v1", "report.answer.follow-ups.result.v1", "report.answer.later.result.v1", "report.answer.later.follow-ups.result.v1",
  "report.answer-check.result.v1",
  "answer-update.result.v1", "answer-update.follow-ups.result.v1", "answer-update.later.result.v1", "answer-update.later.follow-ups.result.v1",
  "answer-update-check.result.v1",
  "story.paths.result.v1"];
const byId = (id: string) => RESULT_SEALED_CONTRACTS.find((contract) => contract.contractId === id)!;
const CASES = [{ followUps: false, later: false }, { followUps: true, later: false }, { followUps: false, later: true }, { followUps: true, later: true }];

describe("the result's three calls", () => {
  it("each instruction is its wording, word for word, with its own form", () => {
    expect(byId("result.build.v1")).toEqual({ contractId: "result.build.v1", instruction: I, answerForm: RESULT_BUILD_FORM });
    expect(byId("result.test.v1")).toEqual({ contractId: "result.test.v1", instruction: J, answerForm: RESULT_TEST_FORM });
    expect(byId("result.repair.v1")).toEqual({ contractId: "result.repair.v1", instruction: K, answerForm: RESULT_REPAIR_FORM });
    expect(byId("result.build.v1").instruction).toBe(I);
    expect(byId("result.test.v1").instruction).toBe(J);
    expect(byId("result.repair.v1").instruction).toBe(K);
  });

  it("the forms say only what their members are", () => {
    expect(RESULT_BUILD_FORM).toBe([
      "Return only one JSON object with exactly this schema and no additional keys:",
      "{",
      "  \"parts\": [{ \"heading\": string | null, \"lines\": [string, ...] }, ...],",
      "  \"not_argued\": [string, ...],",
      "  \"still_argued\": [string, ...],",
      "  \"rests_on\": [a ref given in the material, ...]",
      "}",
      "One item to a line; an item with an amount is written `name: amount`. The items the instruction names under \"Not argued in this "
        + "debate\" go in not_argued and those under \"Still argued\" in still_argued, never in a part."
    ].join("\n"));
    // Integration step 1, fix B: the repair's form names only what its instruction (K) names: "Still argued", never "Not argued in this
    // debate", which K does not name. The sentence is the build's with that clause taken out, no new word.
    expect(RESULT_REPAIR_FORM).toBe([
      "Return only one JSON object with exactly this schema and no additional keys:",
      "{",
      "  \"parts\": [{ \"heading\": string | null, \"lines\": [string, ...] }, ...],",
      "  \"not_argued\": [string, ...],",
      "  \"still_argued\": [string, ...],",
      "  \"rests_on\": [a ref given in the material, ...],",
      "  \"testing_changed\": non-empty string",
      "}",
      "One item to a line; an item with an amount is written `name: amount`. The items the instruction names under \"Still argued\" go in "
        + "still_argued, never in a part."
    ].join("\n"));
    expect(K).not.toContain("Not argued in this debate");
    expect(K).toContain("\"Still argued\"");
    expect(RESULT_TEST_FORM).toBe([
      "Return only one JSON object with exactly this schema and no additional keys:",
      "{",
      "  \"found\": non-empty string,",
      "  \"why\": non-empty string,",
      "  \"fix\": non-empty string",
      "}"
    ].join("\n"));
  });
});

describe("the variants that are told of the result", () => {
  it("the report's answer: each v6 writer's words, then L; its form; the base contracts as they were", () => {
    const bases = [REPORT_ANSWER_V6_PROMPT_CONTRACT, REPORT_ANSWER_FOLLOW_UPS_V6_PROMPT_CONTRACT, REPORT_ANSWER_LATER_V6_PROMPT_CONTRACT,
      REPORT_ANSWER_LATER_FOLLOW_UPS_V6_PROMPT_CONTRACT];
    expect(bases.map((contract) => contract.contractId)).toEqual(["report.answer.v6", "report.answer.follow-ups.v6", "report.answer.later.v6",
      "report.answer.later.follow-ups.v6"]);
    CASES.forEach((input, at) => {
      const variant = reportAnswerResultContract(input);
      expect(variant.contractId).toBe(IDS[3 + at]);
      expect(variant.instruction).toBe(`${bases[at]!.instruction}\n\n${L}`);
      expect(variant.answerForm).toBe(REPORT_ANSWER_V3_FORM);
      expect(bases[at]!.answerForm).toBe(REPORT_ANSWER_V3_FORM);
    });
  });

  it("the report's check: v5's words, then N; its form names the result last", () => {
    const check = byId("report.answer-check.result.v1");
    expect(check.instruction).toBe(`${REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction}\n\n${N}`);
    expect(check.answerForm).toBe(REPORT_ANSWER_CHECK_FORM.replace("\"segments\" | null", "\"segments\" | \"result\" | null"));
    expect(check.answerForm).toContain("  \"part\": \"segments\" | \"result\" | null");
    expect(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.answerForm).toBe(REPORT_ANSWER_CHECK_FORM);
    expect(REPORT_ANSWER_CHECK_FORM).toContain("  \"part\": \"segments\" | null");
  });

  it("the update: each v1 writer's words, then L; its check v1's words, then N, its form naming the result last", () => {
    const bases = [ANSWER_UPDATE_V1_PROMPT_CONTRACT, ANSWER_UPDATE_FOLLOW_UPS_V1_PROMPT_CONTRACT, ANSWER_UPDATE_LATER_V1_PROMPT_CONTRACT,
      ANSWER_UPDATE_LATER_FOLLOW_UPS_V1_PROMPT_CONTRACT];
    CASES.forEach((input, at) => {
      const variant = answerUpdateResultContract(input);
      expect(variant.contractId).toBe(IDS[8 + at]);
      expect(variant.instruction).toBe(`${bases[at]!.instruction}\n\n${L}`);
      expect(variant.answerForm).toBe(ANSWER_UPDATE_FORM);
      expect(bases[at]!.answerForm).toBe(ANSWER_UPDATE_FORM);
    });
    const check = byId("answer-update-check.result.v1");
    expect(check.instruction).toBe(`${ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT.instruction}\n\n${N}`);
    expect(check.answerForm).toContain("  \"part\": \"segments\" | \"moved\" | \"settled\" | \"still_open\" | \"result\" | null");
    expect(check.answerForm).toBe(ANSWER_UPDATE_CHECK_FORM.replace("\"still_open\" | null", "\"still_open\" | \"result\" | null"));
    expect(ANSWER_UPDATE_CHECK_V1_PROMPT_CONTRACT.answerForm).toBe(ANSWER_UPDATE_CHECK_FORM);
  });

  it("the story: v7's words, then M as its own last paragraph; v5's form", () => {
    const story = byId("story.paths.result.v1");
    expect(story.instruction).toBe(`${STORY_PATHS_V7_INSTRUCTION}\n\n${M}`);
    expect(story.instruction.split("\n\n").at(-1)).toBe(M);
    expect(story.answerForm).toBe(STORY_PATHS_V5_ANSWER_FORM);
  });
});

describe("the result's sealed block", () => {
  it("holds the fourteen in order, frozen, and is the engine seal's block right before the end game's twelve", () => {
    expect(RESULT_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(IDS);
    expect(Object.isFrozen(RESULT_SEALED_CONTRACTS)).toBe(true);
    for (const contract of RESULT_SEALED_CONTRACTS) expect(Object.isFrozen(contract), contract.contractId).toBe(true);
    const after = END_GAME_SEALED_CONTRACTS.length;
    expect(engineSealedContracts().slice(-IDS.length - after, -after)).toEqual(RESULT_SEALED_CONTRACTS);
    const sealed = engineSealedContracts().map((contract) => contract.contractId);
    for (const id of IDS) expect(sealed.filter((one) => one === id), id).toHaveLength(1);
  });
});

const INDEX: ReportIndex = Object.freeze({ refs: new Set(["W1", "W2", "A1"]), cardRefs: [] });
const BUILD = { parts: [{ heading: "Dough", lines: ["Flour: 500 g", "Water: 300 g"] }], not_argued: ["the salt"], still_argued: [],
  rests_on: ["W1"] };

describe("the replies and code's checks on them", () => {
  it("each reply is read strictly, within the limits", () => {
    expect(ResultBuildReplySchema.parse(BUILD)).toEqual(BUILD);
    expect(ResultRepairReplySchema.parse({ ...BUILD, testing_changed: "The water was lowered." })).toEqual({ ...BUILD, testing_changed: "The water was lowered." });
    expect(ResultTestReplySchema.parse({ found: "The dough is too wet.", why: "It will not hold.", fix: "Use 250 g water." }))
      .toEqual({ found: "The dough is too wet.", why: "It will not hold.", fix: "Use 250 g water." });
    for (const bad of [{ ...BUILD, parts: [] }, { ...BUILD, extra: 1 }, { ...BUILD, rests_on: Array.from({ length: 41 }, () => "W1") },
      { ...BUILD, parts: [{ heading: null, lines: ["Flour\n500 g"] }] }, { ...BUILD, testing_changed: "x" }]) {
      expect(ResultBuildReplySchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 80)).toBe(false);
    }
    expect(ResultRepairReplySchema.safeParse(BUILD).success).toBe(false);
    expect(ResultRepairReplySchema.safeParse({ ...BUILD, testing_changed: "" }).success).toBe(false);
    expect(ResultTestReplySchema.safeParse({ found: "x", why: "y" }).success).toBe(false);
    expect(ResultTestReplySchema.safeParse({ found: "x", why: "y", fix: "" }).success).toBe(false);
    expect(RESULT_PROSE).toEqual(["parts.*.heading", "parts.*.lines.*", "not_argued.*", "still_argued.*", "testing_changed"]);
  });

  it("an unknown ref, a ref inside a line, and a line that talks of the material each give their code; an amount gives none", () => {
    const codes = (reply: unknown) => resultReplyIssues(reply as typeof BUILD, INDEX).map((issue) => issue.message);
    expect(codes(BUILD)).toEqual([]);
    expect(codes({ ...BUILD, parts: [{ heading: null, lines: ["Flour: 500 g"] }] })).toEqual([]);
    expect(codes({ ...BUILD, rests_on: ["W9"] })).toEqual([REPORT_REPLY_ISSUES.unknownRef]);
    expect(codes({ ...BUILD, parts: [{ heading: null, lines: ["Use the flour W2 names: 500 g"] }] })).toEqual([REPORT_REPLY_ISSUES.refInProse]);
    expect(codes({ ...BUILD, parts: [{ heading: "A1 dough", lines: ["Flour: 500 g"] }] })).toEqual([REPORT_REPLY_ISSUES.refInProse]);
    expect(codes({ ...BUILD, still_argued: ["The yolks, as W1 says"] })).toEqual([REPORT_REPLY_ISSUES.refInProse]);
    expect(codes({ ...BUILD, parts: [{ heading: null, lines: ["As the material provided says, flour: 500 g"] }] }))
      .toEqual([TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE]);
    expect(codes({ ...BUILD, testing_changed: "Nothing changed in how the debate works." })).toEqual([TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE]);
    // A ref-shaped word the material uses as an ordinary word is no ref.
    expect(resultReplyIssues({ ...BUILD, parts: [{ heading: null, lines: ["Type W2 flour: 500 g"] }] },
      { ...INDEX, ordinaryRefWords: new Set(["W2"]) })).toEqual([]);
    // Where the issue is: the reply's own path.
    expect(resultReplyIssues({ ...BUILD, parts: [{ heading: null, lines: ["Flour: 500 g", "W2: 300 g"] }] }, INDEX).map((issue) => issue.path))
      .toEqual([["parts", 0, "lines", 1]]);
  });
});
