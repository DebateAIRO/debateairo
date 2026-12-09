/**
 * A refusal we cause ourselves: code refuses a reply for a rule the prompt never stated. The writers whose replies code holds to
 * such rules now say them in their answer form (code's text; the owners' instructions are kept word for word), as new sealed
 * versions: a path's answer so far v2, a dig's own rewrite v5 and the climb's writer v1. No check is loosened.
 */
import { describe, expect, it } from "vitest";
import {
  PATH_OUTCOME_REPLY_ISSUES, PATH_OUTCOME_SEALED_CONTRACTS, PATH_OUTCOME_WRITER_ANSWER_FORM, PATH_OUTCOME_WRITER_INSTRUCTION,
  PATH_OUTCOME_WRITER_V2_ANSWER_FORM, PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT, PATH_REWRITE_CLIMB_WRITER_PROMPT_CONTRACT, PATH_REWRITE_PLAIN_TEXT_RULE,
  PATH_REWRITE_REPLY_ISSUES, PATH_REWRITE_RESTS_ON_RULE, PATH_REWRITE_V3_SEALED_CONTRACTS, PATH_REWRITE_V4_SEALED_CONTRACTS,
  PATH_REWRITE_WRITER_ANSWER_FORM, PATH_REWRITE_WRITER_V3_INSTRUCTION, PATH_REWRITE_WRITER_V4_ANSWER_FORM, PATH_REWRITE_WRITER_V4_INSTRUCTION,
  PATH_REWRITE_WRITER_V5_PROMPT_CONTRACT, classifyPathOutcomeContent, classifyPathRewriteContent, pathOutcomeContractsFor
} from "@debateai/story";
import { ENGINE_SEALED_CONTRACT_IDS } from "../../apps/runner/src/engine-contracts.js";
import { pathRewriteWriterContractOf } from "../../apps/runner/src/path-rewrite-material.js";

const codeOf = (classification: ReturnType<typeof classifyPathOutcomeContent>): readonly string[] =>
  classification.parseStatus === "PARSED" ? [] : (JSON.parse(classification.parseError) as { message: string }[]).map((issue) => issue.message);

describe("a path's answer so far: the writer v2 says which refs stand where, and to translate", () => {
  const form = PATH_OUTCOME_WRITER_V2_ANSWER_FORM;

  it("states each rule code holds the reply to, in the form the AI reads", () => {
    expect(form).toContain("Only those point refs stand in rests_on: never the ref of a page in the sources field, never the word path");
    expect(form).toContain("one such entry refuses the whole answer");
    expect(form).toContain("No text names the ref of a point or of a page (such as P3 or W2)");
    expect(form).toContain("a source in another language is said in a faithful translation, never quoted in its own words");
    // v1's form did not say them.
    expect(PATH_OUTCOME_WRITER_ANSWER_FORM).not.toContain("never the ref of a page");
  });

  it("keeps the owners' instruction word for word, and the runner asks v2; v1 stays sealed", () => {
    expect(PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT.instruction).toBe(PATH_OUTCOME_WRITER_INSTRUCTION);
    expect(pathOutcomeContractsFor(null, null, "English").writer.contractId).toBe("path.outcome.v2");
    expect(PATH_OUTCOME_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(["path.outcome.v1", "path.outcome-check.v1"]);
    for (const id of ["path.outcome.v1", "path.outcome-check.v1", "path.outcome.v2"]) expect(ENGINE_SEALED_CONTRACT_IDS).toContain(id);
  });

  it("the rules it states are the code's own: a page's ref in rests_on and a ref in a text are refused, as before", () => {
    const index = { refs: new Set(["P1"]), hasOwnWords: false, sourceRefs: new Set(["W1"]) };
    const reply = (restsOn: string, line: string) => JSON.stringify({ line, summary: "It holds.", fate: "HELD_UP",
      what_changed: [{ text: "Fares fall.", rests_on: [restsOn] }], view: null });
    expect(codeOf(classifyPathOutcomeContent(reply("W1", "It holds."), index))).toEqual([PATH_OUTCOME_REPLY_ISSUES.unknownRef]);
    expect(codeOf(classifyPathOutcomeContent(reply("path", "It holds."), index))).toEqual([PATH_OUTCOME_REPLY_ISSUES.unknownRef]);
    expect(codeOf(classifyPathOutcomeContent(reply("P1", "As W1 shows, it holds."), index))).toEqual([PATH_OUTCOME_REPLY_ISSUES.refInProse]);
    expect(codeOf(classifyPathOutcomeContent(reply("P1", "It holds."), index))).toEqual([]);
  });
});

describe("a dig's rewrite and a climb's: the writers say a ref per sentence, no ref in a text, and to translate", () => {
  it("v5 is v4's form with the rules, the climb's writer v3's form with them; each keeps its instruction word for word", () => {
    for (const [contract, before, instruction] of [
      [PATH_REWRITE_WRITER_V5_PROMPT_CONTRACT, PATH_REWRITE_WRITER_V4_ANSWER_FORM, PATH_REWRITE_WRITER_V4_INSTRUCTION],
      [PATH_REWRITE_CLIMB_WRITER_PROMPT_CONTRACT, PATH_REWRITE_WRITER_ANSWER_FORM, PATH_REWRITE_WRITER_V3_INSTRUCTION]
    ] as const) {
      expect(contract.instruction).toBe(instruction);
      expect(contract.answerForm).toContain(PATH_REWRITE_RESTS_ON_RULE);
      expect(contract.answerForm).toContain(PATH_REWRITE_PLAIN_TEXT_RULE);
      expect(contract.answerForm).not.toContain("rests_on names every point it rests on, by its ref.");
      expect(before).not.toContain(PATH_REWRITE_RESTS_ON_RULE);
    }
    expect(PATH_REWRITE_RESTS_ON_RULE).toContain("at least one point");
    expect(PATH_REWRITE_PLAIN_TEXT_RULE).toContain("No text names a ref (such as P1 or D2)");
  });

  it("the runner asks them; v3 and v4 stay sealed", () => {
    expect(pathRewriteWriterContractOf("v4").contractId).toBe("path-rewrite.writer.v5");
    expect(pathRewriteWriterContractOf("v3").contractId).toBe("path-rewrite.climb-writer.v1");
    expect(pathRewriteWriterContractOf(undefined).contractId).toBe("path-rewrite.climb-writer.v1");
    for (const contract of [...PATH_REWRITE_V3_SEALED_CONTRACTS, ...PATH_REWRITE_V4_SEALED_CONTRACTS]) {
      expect(ENGINE_SEALED_CONTRACT_IDS).toContain(contract.contractId);
    }
    for (const id of ["path-rewrite.writer.v5", "path-rewrite.climb-writer.v1"]) expect(ENGINE_SEALED_CONTRACT_IDS).toContain(id);
  });

  it("the rules they state are the code's own: a ref in a text is refused, a sentence resting on no given ref leaves nothing", () => {
    const index = { pointRefs: new Set(["P1"]), digPathRefs: ["D1"], personWords: false };
    const reply = (restsOn: string, line: string) => JSON.stringify({ line, summary: "It holds.",
      what_changed: [{ text: "Fares fall.", rests_on: [restsOn] }], fate: "HELD_UP", view: null,
      dig_paths: [{ position_ref: "D1", line: "It held.", fate: "HELD_UP" }] });
    const codes = (content: string) => { const read = classifyPathRewriteContent(content, index);
      return read.parseStatus === "PARSED" ? [] : (JSON.parse(read.parseError) as { message: string }[]).map((issue) => issue.message); };
    expect(codes(reply("P1", "As P1 shows, it holds."))).toEqual([PATH_REWRITE_REPLY_ISSUES.refInProse]);
    expect(codes(reply("P9", "It holds."))).toEqual([PATH_REWRITE_REPLY_ISSUES.noSentenceLeft]);
    expect(codes(reply("P1", "It holds."))).toEqual([]);
  });
});
