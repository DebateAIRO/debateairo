// tests/unit/path-outcome-result.test.ts
// Intent first, part 2, Task 4 (spec 2026-12-21 §6 part 3, §7 wording H; plan decision 5): in a result debate, one where the person asked
// to be given a thing, the call that writes each path's answer so far also writes what the path settles for the result. The writer is
// asked with path.outcome.result.v1: the instruction of today's writer (path.outcome.v2, version 1's paragraphs) with wording H as its own
// paragraph right before the paragraph "Use only what the material shows", and version 2's form with one more member, settled. The
// checker is asked with path.outcome-check.result.v1: today's instruction, and a form whose part may also be settled. Both are sealed as
// new versions in their own frozen list. Without the flag both contracts are today's, byte for byte. Data is made up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { READER_SENTENCE_ANSWER_CHECKER, READER_SENTENCE_WRITING, questionLanguageFromRun, questionLanguageSentence } from "@debateai/kernel";
import {
  PATH_OUTCOME_CHECKER_ANSWER_FORM, PATH_OUTCOME_CHECKER_CONTRACT_ID, PATH_OUTCOME_CHECKER_INSTRUCTION, PATH_OUTCOME_CHECKER_PROMPT_CONTRACT,
  PATH_OUTCOME_PARTS, PATH_OUTCOME_RESULT_CHECKER_CONTRACT_ID, PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT, PATH_OUTCOME_RESULT_PARTS,
  PATH_OUTCOME_RESULT_SEALED_CONTRACTS, PATH_OUTCOME_RESULT_WRITER_CONTRACT_ID, PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT, PATH_OUTCOME_SEALED_CONTRACTS,
  PATH_OUTCOME_SETTLED_PARAGRAPH, PATH_OUTCOME_V2_SEALED_CONTRACTS, PATH_OUTCOME_WRITER_INSTRUCTION, PATH_OUTCOME_WRITER_V2_ANSWER_FORM,
  PATH_OUTCOME_WRITER_V2_CONTRACT_ID, PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT, PathOutcomeCheckerReplySchema, PathOutcomeResultCheckerReplySchema,
  pathOutcomeContractsFor
} from "@debateai/story";

/** Wording H of the spec's section 7, its quoted lines joined by single spaces. */
const WORDING_H = "Then write what this path settles for the result the person asked for: the choice, the amounts and the steps as they stand "
  + "after the arguing, one item to a line. Keep every amount as it was written unless a point that held up changes it. Where a point left "
  + "something disputed, give both and say which is disputed. If the arguing settled nothing the result can use, say so in one line.";
const SETTLED_MEMBER = "  \"settled\": \"<what this path settles for the result, one item to a line>\",";
const SRC = join(process.cwd(), "packages/story/src");
const RO = questionLanguageFromRun("ro", "Romanian")!;

describe("the result writer, path.outcome.result.v1", () => {
  it("is today's writer instruction with wording H, character for character, as its own paragraph before \"Use only what the material shows\"", () => {
    expect(PATH_OUTCOME_SETTLED_PARAGRAPH).toBe(WORDING_H);
    expect(PATH_OUTCOME_RESULT_WRITER_CONTRACT_ID).toBe("path.outcome.result.v1");
    expect(PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT.contractId).toBe(PATH_OUTCOME_RESULT_WRITER_CONTRACT_ID);
    // Today's writer (path.outcome.v2) asks version 1's instruction: the variant is built from what is asked today.
    expect(PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT.instruction).toBe(PATH_OUTCOME_WRITER_INSTRUCTION);
    const today = PATH_OUTCOME_WRITER_INSTRUCTION.split("\n\n");
    const at = today.findIndex((paragraph) => paragraph.startsWith("Use only what the material shows"));
    expect(at).toBe(today.length - 1);
    expect(PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT.instruction.split("\n\n"))
      .toEqual([...today.slice(0, at), WORDING_H, ...today.slice(at)]);
    expect(PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT.instruction).toBe([...today.slice(0, at), WORDING_H, ...today.slice(at)].join("\n\n"));
  });

  it("asks version 2's form with one more member, settled, right after the summary", () => {
    const today = PATH_OUTCOME_WRITER_V2_ANSWER_FORM.split("\n");
    const summary = today.indexOf("  \"summary\": non-empty string,");
    expect(summary).toBeGreaterThan(0);
    expect(PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT.answerForm.split("\n"))
      .toEqual([...today.slice(0, summary + 1), SETTLED_MEMBER, ...today.slice(summary + 1)]);
    expect(PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT.answerForm.startsWith("Return only one JSON object with exactly this schema and no additional keys:"))
      .toBe(true);
  });
});

describe("the result checker, path.outcome-check.result.v1", () => {
  it("is today's checker instruction, word for word, with a form whose part may also be settled", () => {
    expect(PATH_OUTCOME_RESULT_CHECKER_CONTRACT_ID).toBe("path.outcome-check.result.v1");
    expect(PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT.contractId).toBe(PATH_OUTCOME_RESULT_CHECKER_CONTRACT_ID);
    expect(PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT.instruction).toBe(PATH_OUTCOME_CHECKER_INSTRUCTION);
    expect(PATH_OUTCOME_RESULT_PARTS).toEqual([...PATH_OUTCOME_PARTS, "settled"]);
    const todayPart = "  \"part\": \"line\" | \"summary\" | \"fate\" | \"what_changed\" | \"view\" | null";
    expect(PATH_OUTCOME_CHECKER_ANSWER_FORM.split("\n")).toContain(todayPart);
    expect(PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT.answerForm).toBe(PATH_OUTCOME_CHECKER_ANSWER_FORM.replace(todayPart,
      "  \"part\": \"line\" | \"summary\" | \"fate\" | \"what_changed\" | \"view\" | \"settled\" | null"));
  });

  it("a result checker may name settled; today's checker still may not", () => {
    const named = { satisfied: false, problem: "It drops the butter amount the opening gave.", part: "settled" };
    expect(PathOutcomeResultCheckerReplySchema.safeParse(named).success).toBe(true);
    expect(PathOutcomeCheckerReplySchema.safeParse(named).success).toBe(false);
    for (const part of PATH_OUTCOME_PARTS) {
      expect(PathOutcomeResultCheckerReplySchema.safeParse({ ...named, part }).success, part).toBe(true);
    }
    expect(PathOutcomeResultCheckerReplySchema.safeParse({ satisfied: true, problem: null, part: null }).success).toBe(true);
    expect(PathOutcomeResultCheckerReplySchema.safeParse({ satisfied: false, problem: null, part: "settled" }).success).toBe(false);
  });
});

describe("the two, sealed as new versions", () => {
  it("sit in their own frozen list, writer then checker; no earlier list holds them; the file carries the drafted-wording mark once", () => {
    expect(PATH_OUTCOME_RESULT_SEALED_CONTRACTS.map((contract) => contract.contractId))
      .toEqual(["path.outcome.result.v1", "path.outcome-check.result.v1"]);
    expect(PATH_OUTCOME_RESULT_SEALED_CONTRACTS).toEqual([PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT, PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT]);
    expect(Object.isFrozen(PATH_OUTCOME_RESULT_SEALED_CONTRACTS)).toBe(true);
    expect(Object.isFrozen(PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT)).toBe(true);
    expect(Object.isFrozen(PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT)).toBe(true);
    const earlier = [...PATH_OUTCOME_SEALED_CONTRACTS, ...PATH_OUTCOME_V2_SEALED_CONTRACTS].map((contract) => contract.contractId);
    expect(earlier).toEqual(["path.outcome.v1", "path.outcome-check.v1", "path.outcome.v2"]);
    const source = readFileSync(join(SRC, "path-outcome-result.ts"), "utf8");
    expect(source.split("// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.").length - 1).toBe(1);
    expect(source).not.toContain("OWNER WORDING — approved; sealed");
    // No instruction names a field or an id; a form shows no id beyond today's (v2's "such as P3 or W2", said as refs never to write).
    // The reader and language lines are code's, per call.
    const ids = /\b(P[1-9][0-9]*|W[1-9][0-9]*|b[1-8]|pt[1-9][1-6]|kp\d{2}|cd[1-3]|n\d+)\b/gu;
    const todayForms = [PATH_OUTCOME_WRITER_V2_ANSWER_FORM, PATH_OUTCOME_CHECKER_ANSWER_FORM];
    PATH_OUTCOME_RESULT_SEALED_CONTRACTS.forEach((contract, at) => {
      expect(contract.instruction, contract.contractId).not.toMatch(/[A-Za-z]+_[A-Za-z]+/u);
      expect(contract.instruction.match(ids), contract.contractId).toBeNull();
      expect(contract.answerForm.match(ids), contract.contractId).toEqual(todayForms[at]!.match(ids));
      expect(contract.instruction, contract.contractId).not.toContain("Write for the reader described in reader.");
    });
  });
});

describe("pathOutcomeContractsFor", () => {
  it("result: the two variants, told the reader sentence and the language line as today's are", () => {
    const told = pathOutcomeContractsFor("plain", RO, "Romanian", true);
    expect(told.writer.contractId).toBe(PATH_OUTCOME_RESULT_WRITER_CONTRACT_ID);
    expect(told.checker.contractId).toBe(PATH_OUTCOME_RESULT_CHECKER_CONTRACT_ID);
    expect(told.writer.instruction).toBe(`${PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT.instruction}\n\n${READER_SENTENCE_WRITING}\n\n${questionLanguageSentence(RO)}`);
    expect(told.checker.instruction)
      .toBe(`${PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT.instruction}\n\n${READER_SENTENCE_ANSWER_CHECKER}\n\n${questionLanguageSentence(RO)}`);
    expect(told.writer.answerForm).toBe(PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT.answerForm);
    expect(told.checker.answerForm).toBe(PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT.answerForm);
  });

  it("without the flag, or false: today's two contracts, byte for byte", () => {
    for (const [level, lock, name] of [[null, null, "English"], ["plain", RO, "Romanian"]] as const) {
      const today = pathOutcomeContractsFor(level, lock, name);
      expect(today.writer.contractId).toBe(PATH_OUTCOME_WRITER_V2_CONTRACT_ID);
      expect(today.checker.contractId).toBe(PATH_OUTCOME_CHECKER_CONTRACT_ID);
      expect(today.writer.answerForm).toBe(PATH_OUTCOME_WRITER_V2_ANSWER_FORM);
      expect(today.checker.answerForm).toBe(PATH_OUTCOME_CHECKER_PROMPT_CONTRACT.answerForm);
      expect(JSON.stringify(pathOutcomeContractsFor(level, lock, name, false))).toBe(JSON.stringify(today));
    }
  });
});
