// tests/unit/ask-clarify-v5-prompt.test.ts
// Intent first (plan 2026-12-21, Task 2): the clarifying call's version 5. Its instruction is version 4's, byte for byte, then the
// spec's wording A (section 7): one question, "What should the answer give you?", whose answers each carry the one sentence saying
// what must be written out for the thing to be complete (none for a judgement), and the mark that acting on a wrong answer could harm
// the person's health, legal position or money. Its answer form is version 3's with the outcome question and the harm mark added
// before the restatement, and {outcome} among the restatement's places. It is sealed last on the call's own list. Versions 1, 3 and 4
// keep their bytes: their fingerprints below were taken from the constants before version 5 was written. Data is made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_SEALED_CONTRACTS, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_PROMPT_CONTRACT,
  ASK_CLARIFY_V5_ANSWER_FORM, ASK_CLARIFY_V5_CONTRACT_ID, ASK_CLARIFY_V5_OUTCOME_INSTRUCTION, ASK_CLARIFY_V5_PROMPT_CONTRACT, framedAskClarify
} from "@debateai/judgement";
import { readPromptFrame } from "@debateai/providers";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";

// The spec's wording A, its quoted lines joined by single spaces.
const WORDING_A = "Also write one question, \"What should the answer give you?\", in the question's language, with 2 to 4 short answers that "
  + "fit this question: the different things a person asking it may want to hold in their hands at the end, such as a complete version of "
  + "the thing they ask about, a choice between named options, or a judgement with its reasons. Make the answers concrete for this "
  + "question; never offer a general kind of answer. One answer may have two halves, a judgement and then what to do if it comes out one "
  + "way. For those answers, each sentence says, in the question's language, \"What I want to get is: \" and the answer. For each answer "
  + "that would give the person a thing they can use as it stands, write one sentence saying what must be written out for it to be "
  + "complete. For an answer that is a judgement, write none. Say whether acting on a wrong answer to this question could harm the "
  + "person's health, legal position or money. Assume the answer closest to the question's own words; but where it could harm them, "
  + "assume the answer that weighs the options, never one that hands over a plan.";

const OUTCOME_LINE = '"outcome": { "text": "<the question about what the answer should give the person>", '
  + '"answers": ["<a short answer that fits this question>", 1 to 3 more], "sentences": [one for each answer, in the same order], '
  + '"briefs": [for each answer, in order: the one sentence saying what must be written out, or null for a judgement], '
  + '"phrases": [one for each answer], "assumed": <number, left out when you assume none> },';
const HARM_LINE = '"harm": true (only when acting on a wrong answer could harm health, legal position or money; left out otherwise),';

/** A contract's bytes, as one fingerprint: its id, instruction and answer form. */
const fingerprint = (contract: Readonly<{ contractId: string; instruction: string; answerForm: string }>): string =>
  createHash("sha256").update(JSON.stringify([contract.contractId, contract.instruction, contract.answerForm])).digest("hex");

describe("the clarifying call's version 5: what the answer should give the person", () => {
  it("is version 4's instruction byte for byte, then wording A", () => {
    expect(ASK_CLARIFY_V5_CONTRACT_ID).toBe("ask.clarify.v5");
    expect(ASK_CLARIFY_V5_PROMPT_CONTRACT.contractId).toBe(ASK_CLARIFY_V5_CONTRACT_ID);
    expect(ASK_CLARIFY_V5_OUTCOME_INSTRUCTION).toBe(WORDING_A);
    expect(ASK_CLARIFY_V5_PROMPT_CONTRACT.instruction.startsWith(`${ASK_CLARIFY_V4_PROMPT_CONTRACT.instruction} `)).toBe(true);
    expect(ASK_CLARIFY_V5_PROMPT_CONTRACT.instruction.endsWith(WORDING_A)).toBe(true);
    expect(ASK_CLARIFY_V5_PROMPT_CONTRACT.instruction).toBe(`${ASK_CLARIFY_V4_PROMPT_CONTRACT.instruction} ${WORDING_A}`);
    expect(Object.isFrozen(ASK_CLARIFY_V5_PROMPT_CONTRACT)).toBe(true);
  });

  it("asks for version 3's form with the outcome question and the harm mark before the restatement, and {outcome} among its places", () => {
    const form = ASK_CLARIFY_V5_ANSWER_FORM;
    expect(ASK_CLARIFY_V5_PROMPT_CONTRACT.answerForm).toBe(form);
    const lines = form.split("\n");
    const restatementAt = lines.findIndex((line) => line.startsWith('"restatement": '));
    expect(lines.slice(restatementAt - 2, restatementAt)).toEqual([OUTCOME_LINE, HARM_LINE]);
    expect(lines[restatementAt]).toContain("and {purpose}, {cares} or {outcome} where the words for the answer to one of those three questions go");
    // Take the two members out and put the places back as version 3 says them: version 3's form, byte for byte.
    const back = lines.filter((line) => line !== OUTCOME_LINE && line !== HARM_LINE).join("\n")
      .replace("and {purpose}, {cares} or {outcome} where the words for the answer to one of those three questions go",
        "and {purpose} or {cares} where the words for the answer to one of those two questions go");
    expect(back).toBe(ASK_CLARIFY_V3_PROMPT_CONTRACT.answerForm);
    for (const text of [ASK_CLARIFY_V5_PROMPT_CONTRACT.instruction, form]) {
      expect(text).not.toMatch(/\b(P[1-9][0-9]*|b[1-8]|pt[1-9][1-6]|kp\d{2}|cd[1-3]|sg[1-9]|g[1-7]|n\d+)\b/u);
    }
  });

  it("leaves versions 1, 3 and 4 as they were sealed", () => {
    expect([ASK_CLARIFY_PROMPT_CONTRACT, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_PROMPT_CONTRACT].map(fingerprint)).toEqual([
      "c42440397be5eaff868a0ae24d23b06b548996c126811f90cbd21d021c63efa6",
      "a18ee694ca6eca1d27f55554845f98566650ffc0df37f1f845dd56495eaf9be3",
      "64be8bc3697ddd3994e781a9d292efff72dbad8ac78497bab14d863c626d880d"
    ]);
    expect(ASK_CLARIFY_V4_PROMPT_CONTRACT.answerForm).toBe(ASK_CLARIFY_V3_PROMPT_CONTRACT.answerForm);
  });

  it("is sealed last on the call's own list, right after version 4 in the engine's seal", () => {
    expect(ASK_CLARIFY_SEALED_CONTRACTS.map((contract) => contract.contractId))
      .toEqual(["ask.clarify.v1", "ask.clarify.v3", "ask.clarify.v4", "ask.clarify.v5"]);
    expect(ASK_CLARIFY_SEALED_CONTRACTS[3]).toBe(ASK_CLARIFY_V5_PROMPT_CONTRACT);
    expect(Object.isFrozen(ASK_CLARIFY_SEALED_CONTRACTS)).toBe(true);
    const engine = engineSealedContracts();
    expect(engine[engine.indexOf(ASK_CLARIFY_V4_PROMPT_CONTRACT) + 1]).toBe(ASK_CLARIFY_V5_PROMPT_CONTRACT);
    expect(engine.filter((contract) => contract.contractId === ASK_CLARIFY_V5_CONTRACT_ID)).toHaveLength(1);
  });

  it("frames the questions of an earlier wording as version 4 does", () => {
    const earlier = { questions: [{ text: "Which town?", answers: ["Harbour Town", "Bay Town"] }],
      answers: [{ question: "Which town?", answer: "Bay Town" }] };
    const fields = readPromptFrame(framedAskClarify("Should the town build a second pier?",
      { contract: ASK_CLARIFY_V5_PROMPT_CONTRACT, earlier })).fields;
    expect(fields.map((field) => field.name)).toEqual(["question", "earlier"]);
    expect(JSON.parse(fields[1]!.content)).toEqual(earlier);
    expect(readPromptFrame(framedAskClarify("Should the town build a second pier?", { contract: ASK_CLARIFY_V5_PROMPT_CONTRACT })).contractId)
      .toBe(ASK_CLARIFY_V5_CONTRACT_ID);
  });
});
