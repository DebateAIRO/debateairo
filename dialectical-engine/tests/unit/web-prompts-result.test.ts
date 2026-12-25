// tests/unit/web-prompts-result.test.ts
// Intent first, part 2, Task 3 (spec 2026-12-21 §6 part 3, §7 wordings F and G; plan decision 6): in a result debate (the person asked
// to be given a thing) each path's planner asks for the best published example or evidence and for how that choice goes wrong, and the
// page readers copy a complete example whole. Each new contract is today's counterpart with only those words changed, in the same answer
// form; today's contracts keep their bytes. A dig's planner never asks the result planner. Data is made up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  WEB_DIG_METHOD_SEALED_CONTRACTS, WEB_DIG_PLANNER_RESULT_CONTRACT_ID, WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT, WEB_DIG_PLANNER_V3_ANSWER_FORM,
  WEB_DIG_PLANNER_V4_CONTRACT_ID, WEB_DIG_PLANNER_V4_INSTRUCTION, WEB_DIG_PLANNER_V4_PROMPT_CONTRACT, WEB_EXAMPLE_READER_SEALED_CONTRACTS,
  WEB_ON_SUBJECT_SEALED_CONTRACTS, WEB_READ_ALL_EXAMPLE_MATERIAL_FIELDS, WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT, WEB_READ_ALL_MATERIAL_FIELDS,
  WEB_READ_ALL_RESULT_CONTRACT_ID, WEB_READ_ALL_RESULT_PROMPT_CONTRACT, WEB_READ_ALL_V2_ANSWER_FORM, WEB_READ_ALL_V3_INSTRUCTION,
  WEB_READ_ALL_V3_PROMPT_CONTRACT, WEB_READ_TOP_ANSWER_FORM, WEB_READ_TOP_EXAMPLE_MATERIAL_FIELDS, WEB_READ_TOP_EXAMPLE_PROMPT_CONTRACT,
  WEB_READ_TOP_MATERIAL_FIELDS, WEB_READ_TOP_RESULT_CONTRACT_ID, WEB_READ_TOP_RESULT_PROMPT_CONTRACT, WEB_READ_TOP_V2_INSTRUCTION,
  WEB_READ_TOP_V2_PROMPT_CONTRACT, WEB_RESULT_SEALED_CONTRACTS, webReadAllExampleMaterialFields, webReadAllMaterialFields,
  webReadTopExampleMaterialFields, webReadTopReplySchema, webReadTopReplySchemaFor, webReadTopV2MaterialFields, webReaderCopiesExamples
} from "@debateai/judgement";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import { planDigWebSearches, webDigPlannerFramedPrompt, webPlannerSeats, type WebDigPlannerInput } from "../../apps/runner/src/web-planner.js";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
import { membersOf, team } from "../support/web-step-world.js";

/** Wordings F and G of the spec's section 7, their quoted lines joined by single spaces. */
const WORDING_F = "one for the best published example or evidence that settles this path's question, and one for how that choice goes wrong "
  + "in practice.";
const WORDING_G = "When a page holds a complete example of what the person asked for, copy the example whole, with every amount and step.";
/** The clause of web.plan-dig.v4 that wording F replaces. */
const OLD_PAIR = "one for what would show it right, and one for what would show it wrong.";

const occurrences = (text: string, part: string): number => text.split(part).length - 1;

describe("F: the result planner", () => {
  it("is v4 with the pair clause replaced by wording F, and differs from v4 nowhere else", () => {
    expect(occurrences(WEB_DIG_PLANNER_V4_INSTRUCTION, OLD_PAIR)).toBe(1);
    const instruction = WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT.instruction;
    expect(instruction).toBe(WEB_DIG_PLANNER_V4_INSTRUCTION.replace(OLD_PAIR, WORDING_F));
    expect(occurrences(instruction, WORDING_F)).toBe(1);
    expect(instruction).not.toContain(OLD_PAIR);
    expect(instruction).not.toContain("what would show it");
  });

  it("reads as one sentence: lower case after the colon, one full stop, then v4's next sentence", () => {
    expect(WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT.instruction).toContain(`Otherwise write two searches of 6 to 12 plain words: ${WORDING_F} Name the `
      + "thing to find, such as a report, a statistic, a law, a study or an event.");
    expect(WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT.instruction).not.toContain("..");
  });

  it("keeps v4's answer form and today's v4 contract keeps its bytes", () => {
    expect(WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT.contractId).toBe("web.plan-dig.result.v1");
    expect(WEB_DIG_PLANNER_RESULT_CONTRACT_ID).toBe("web.plan-dig.result.v1");
    expect(WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT.answerForm).toBe(WEB_DIG_PLANNER_V3_ANSWER_FORM);
    expect(WEB_DIG_PLANNER_V4_PROMPT_CONTRACT.contractId).toBe(WEB_DIG_PLANNER_V4_CONTRACT_ID);
    expect(WEB_DIG_PLANNER_V4_PROMPT_CONTRACT.instruction).toBe(WEB_DIG_PLANNER_V4_INSTRUCTION);
    expect(WEB_DIG_PLANNER_V4_INSTRUCTION).toContain(OLD_PAIR);
  });
});

describe("G: the result page readers", () => {
  it("reader 1 is today's v3 instruction, one space, then wording G, in v3's form", () => {
    expect(WEB_READ_ALL_RESULT_PROMPT_CONTRACT.contractId).toBe("web.read-all.result.v1");
    expect(WEB_READ_ALL_RESULT_CONTRACT_ID).toBe("web.read-all.result.v1");
    expect(WEB_READ_ALL_RESULT_PROMPT_CONTRACT.instruction).toBe(`${WEB_READ_ALL_V3_INSTRUCTION} ${WORDING_G}`);
    expect(WEB_READ_ALL_RESULT_PROMPT_CONTRACT.answerForm).toBe(WEB_READ_ALL_V2_ANSWER_FORM);
    expect(WEB_READ_ALL_V3_PROMPT_CONTRACT.instruction).toBe(WEB_READ_ALL_V3_INSTRUCTION);
  });

  it("readers 2 and 3 are today's v2 instruction, one space, then wording G, in v2's form", () => {
    expect(WEB_READ_TOP_RESULT_PROMPT_CONTRACT.contractId).toBe("web.read-top.result.v1");
    expect(WEB_READ_TOP_RESULT_CONTRACT_ID).toBe("web.read-top.result.v1");
    expect(WEB_READ_TOP_RESULT_PROMPT_CONTRACT.instruction).toBe(`${WEB_READ_TOP_V2_INSTRUCTION} ${WORDING_G}`);
    expect(WEB_READ_TOP_RESULT_PROMPT_CONTRACT.answerForm).toBe(WEB_READ_TOP_ANSWER_FORM);
    expect(WEB_READ_TOP_V2_PROMPT_CONTRACT.instruction).toBe(WEB_READ_TOP_V2_INSTRUCTION);
  });
});

describe("the three contracts", () => {
  it("are in their fixed order in a new frozen list, each frozen, none in an earlier list", () => {
    expect(WEB_RESULT_SEALED_CONTRACTS.map((contract) => contract.contractId))
      .toEqual(["web.plan-dig.result.v1", "web.read-all.result.v1", "web.read-top.result.v1"]);
    expect(Object.isFrozen(WEB_RESULT_SEALED_CONTRACTS)).toBe(true);
    for (const contract of WEB_RESULT_SEALED_CONTRACTS) expect(Object.isFrozen(contract)).toBe(true);
    const earlier = [...WEB_ON_SUBJECT_SEALED_CONTRACTS, ...WEB_DIG_METHOD_SEALED_CONTRACTS].map((contract) => contract.contractId);
    for (const contract of WEB_RESULT_SEALED_CONTRACTS) expect(earlier).not.toContain(contract.contractId);
  });

  it("live in their own file, marked as the owners' drafted wording sealed as a new version", () => {
    const source = readFileSync(join(process.cwd(), "packages/judgement/src/web-prompts-result.ts"), "utf8");
    expect(occurrences(source, "// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.")).toBe(2);
    expect(occurrences(source, "// OWNER WORDING — APPROVED 23 Dec 2026.")).toBe(1);
    expect(source).not.toContain("OWNER WORDING — approved; sealed");
  });
});

describe("the planner's framed prompt", () => {
  const INPUT = { question: "Give me a two-week plan for Harbour Town's second pier.", placeCountry: null, questionLanguage: null,
    chosen: "What would the pier cost to build?", alreadyInvestigated: "" };

  it("is today's v4 by default; the result contract when given, with the same material", () => {
    const today = readPromptFrame(webDigPlannerFramedPrompt(INPUT).packet);
    const result = readPromptFrame(webDigPlannerFramedPrompt({ ...INPUT, contract: WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT }).packet);
    expect(today.contractId).toBe(WEB_DIG_PLANNER_V4_CONTRACT_ID);
    expect(result.contractId).toBe(WEB_DIG_PLANNER_RESULT_CONTRACT_ID);
    expect(result.fields).toEqual(today.fields);
  });

  it("a dig's planners ask v4 even when the input carries a result planner (a dig of a result debate keeps today's wording)", async () => {
    const ais = team({ haiku: { planner: JSON.stringify({ country: null, needs_search: true, reason: null, pace: "normal", searches: [
      { side: "for", local: false, query: "harbour pier cost report" }, { side: "against", local: false, query: "harbour pier cost overrun" }] }) } });
    const stray = { plannerContract: WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT, result: true };
    const input: WebDigPlannerInput = { ...stray, planId: "PLUS", webSwitchedOn: true, mode: "quick", runId: "33333333-3333-4333-8333-333333333333",
      subjectItemId: "work-1", question: INPUT.question, questionLanguage: null, placeCountry: null, asOf: new Date("2026-10-31T09:00:00Z"),
      picks: [{ pickNo: 1, text: INPUT.chosen }, { pickNo: 2, text: "Who would ride it?" }], alreadyInvestigated: "[]",
      seats: webPlannerSeats(membersOf(ais.all)), contractHash: "seal-engine",
      bound: { maxAttempts: 2, tokenCeiling: 4_096, deadlineMs: 60_000 } };
    const outcome = await planDigWebSearches(input);
    expect(outcome.kind).toBe("PLANNED");
    const asked = ais.all.flatMap((vendor) => vendor.bodies).map((body) =>
      readPromptFrame({ messages: (JSON.parse(body) as { messages: PromptPacket["messages"] }).messages }).contractId);
    expect(asked).toHaveLength(2);
    expect(new Set(asked)).toEqual(new Set([WEB_DIG_PLANNER_V4_CONTRACT_ID]));
  });
});

/** Wording L25, approved 23 December 2026, character for character. */
const L25_FORM = "\"examples\": [non-empty string, ...]";
const L25_TEXT = "examples holds each complete example the page gives of what the person asked for (wanted says what that is), copied whole and "
  + "exactly, with every amount and step, its lines in their order; [] when the page holds none. A passage in examples is not repeated in "
  + "extracts.";

describe("L25 (the end game, stage 2, Task 27): the readers mark each complete example", () => {
  const PAIRS = [
    { v2: WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT, v1: WEB_READ_ALL_RESULT_PROMPT_CONTRACT, id: "web.read-all.result.v2" },
    { v2: WEB_READ_TOP_EXAMPLE_PROMPT_CONTRACT, v1: WEB_READ_TOP_RESULT_PROMPT_CONTRACT, id: "web.read-top.result.v2" }
  ];

  it("each is its v1 with the same instruction, one member more in the form and its text at the end, and nothing else changed", () => {
    for (const { v2, v1, id } of PAIRS) {
      expect(v2.contractId).toBe(id);
      expect(v2.instruction).toBe(v1.instruction);
      expect(v2.answerForm).toContain("\"examples\"");
      expect(occurrences(v2.answerForm, `"extracts": [non-empty string, ...], ${L25_FORM} }, ...]`)).toBe(1);
      expect(v2.answerForm.endsWith(` ${L25_TEXT}`)).toBe(true);
      expect(v2.answerForm.replace(`, ${L25_FORM}`, "").replace(` ${L25_TEXT}`, "")).toBe(v1.answerForm);
    }
  });

  it("the v1 contracts keep their bytes", () => {
    expect(WEB_READ_ALL_RESULT_PROMPT_CONTRACT.answerForm).toBe(WEB_READ_ALL_V2_ANSWER_FORM);
    expect(WEB_READ_TOP_RESULT_PROMPT_CONTRACT.answerForm).toBe(WEB_READ_TOP_ANSWER_FORM);
  });

  it("the two stand in their own frozen list, in the engine seal", () => {
    expect(WEB_EXAMPLE_READER_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(["web.read-all.result.v2", "web.read-top.result.v2"]);
    expect(Object.isFrozen(WEB_EXAMPLE_READER_SEALED_CONTRACTS)).toBe(true);
    for (const contract of WEB_EXAMPLE_READER_SEALED_CONTRACTS) expect(Object.isFrozen(contract)).toBe(true);
    const ids = PAIRS.map(({ id }) => id as string);
    expect(engineSealedContracts().filter((contract) => ids.includes(contract.contractId))).toEqual(WEB_EXAMPLE_READER_SEALED_CONTRACTS);
  });

  it("only these two copy examples", () => {
    for (const { v2, v1 } of PAIRS) expect([webReaderCopiesExamples(v2), webReaderCopiesExamples(v1)]).toEqual([true, false]);
    for (const contract of [WEB_READ_ALL_V3_PROMPT_CONTRACT, WEB_READ_TOP_V2_PROMPT_CONTRACT]) expect(webReaderCopiesExamples(contract)).toBe(false);
  });

  it("`wanted` stands right after the question, everything else as today's; today's boxes stay", () => {
    const wanted = "Both doughs, every amount, the schedule.";
    const pages = [{ pageId: "p1", title: "T", site: "a.example", date: null, text: "Butter 180 g" }];
    const all = { question: "Q?", answer: "Yes", pages, siteLanguage: "English" };
    const top = { question: "Q?", answer: "Yes", topCount: 3 as const, pages };
    for (const [fields, today, names, todaysNames] of [
      [webReadAllExampleMaterialFields({ ...all, wanted }), webReadAllMaterialFields(all), WEB_READ_ALL_EXAMPLE_MATERIAL_FIELDS, WEB_READ_ALL_MATERIAL_FIELDS],
      [webReadTopExampleMaterialFields({ ...top, wanted }), webReadTopV2MaterialFields(top), WEB_READ_TOP_EXAMPLE_MATERIAL_FIELDS, WEB_READ_TOP_MATERIAL_FIELDS]
    ] as const) {
      expect(fields.map((entry) => entry.name)).toEqual([...names]);
      expect(fields.slice(0, 2)).toEqual([{ name: "question", content: "Q?" }, { name: "wanted", content: wanted }]);
      expect(fields.filter((entry) => entry.name !== "wanted")).toEqual(today);
      expect(todaysNames).not.toContain("wanted");
    }
  });

  it("readers 2 and 3's reply is read by the form asked: with the member under v2, without it under today's", () => {
    const entry = { page_id: "p1", grade: 3, extracts: ["Bake it."] };
    const without = { pages: [entry], worth_looking_into: [] };
    const withIt = { pages: [{ ...entry, examples: ["Butter 180 g"] }], worth_looking_into: [] };
    const v2 = webReadTopReplySchemaFor(WEB_READ_TOP_EXAMPLE_PROMPT_CONTRACT);
    expect([v2.safeParse(withIt).success, v2.safeParse(without).success]).toEqual([true, false]);
    expect(v2.safeParse({ ...withIt, pages: [{ ...entry, examples: [""] }] }).success).toBe(false);
    expect(v2.safeParse({ ...withIt, pages: [{ ...entry, examples: [] }] }).success).toBe(true);
    for (const today of [WEB_READ_TOP_V2_PROMPT_CONTRACT, WEB_READ_TOP_RESULT_PROMPT_CONTRACT]) {
      expect(webReadTopReplySchemaFor(today)).toBe(webReadTopReplySchema);
      expect(webReadTopReplySchemaFor(today).safeParse(withIt).success).toBe(false);
    }
  });
});
