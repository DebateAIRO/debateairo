// tests/unit/path-outcome-result.test.ts
// Intent first, part 2, Task 4 (spec 2026-12-21 §6 part 3, §7 wording H; plan decision 5): in a result debate, one where the person asked
// to be given a thing, the call that writes each path's answer so far also writes what the path settles for the result. The writer is
// asked with path.outcome.result.v1: the instruction of today's writer (path.outcome.v2, version 1's paragraphs) with wording H as its own
// paragraph right before the paragraph "Use only what the material shows", and version 2's form with one more member, settled. The
// checker is asked with path.outcome-check.result.v1: today's instruction, and a form whose part may also be settled. Both are sealed as
// new versions in their own frozen list. Without the flag both contracts are today's, byte for byte.
// The end game, stage 2, Task 24: a result debate is asked with path.outcome.end-game.v1 and its check instead (wordings H′, L21 and L22);
// the two above stay sealed, asked by nobody. Data is made up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { READER_SENTENCE_ANSWER_CHECKER, READER_SENTENCE_WRITING, questionLanguageFromRun, questionLanguageSentence } from "@debateai/kernel";
import {
  PATH_OUTCOME_CHECKER_ANSWER_FORM, PATH_OUTCOME_CHECKER_CONTRACT_ID, PATH_OUTCOME_CHECKER_INSTRUCTION, PATH_OUTCOME_CHECKER_PROMPT_CONTRACT,
  PATH_OUTCOME_PARTS, PATH_OUTCOME_RESULT_CHECKER_CONTRACT_ID, PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT, PATH_OUTCOME_RESULT_PARTS,
  PATH_OUTCOME_RESULT_SEALED_CONTRACTS, PATH_OUTCOME_RESULT_WRITER_CONTRACT_ID, PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT, PATH_OUTCOME_SEALED_CONTRACTS,
  PATH_OUTCOME_SETTLED_PARAGRAPH, PATH_OUTCOME_V2_SEALED_CONTRACTS, PATH_OUTCOME_WRITER_INSTRUCTION, PATH_OUTCOME_WRITER_V2_ANSWER_FORM,
  PATH_OUTCOME_END_GAME_CHECKER_PROMPT_CONTRACT, PATH_OUTCOME_END_GAME_PARTS, PATH_OUTCOME_END_GAME_SEALED_CONTRACTS, PATH_OUTCOME_END_GAME_WRITER_PROMPT_CONTRACT,
  PATH_OUTCOME_WRITER_V2_CONTRACT_ID, PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT, PathOutcomeCheckerReplySchema, PathOutcomeEndGameCheckerReplySchema,
  objectionLeftOutProblem, pathOutcomeContractsFor, withPathSettles, withPathSettlesCheck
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

});

/** Wording H′ (spec 2026-12-22, "What a path settles"), approved 22 December 2026, its quoted lines joined by single spaces. */
const WORDING_H_PRIME = "Then write what this path settles for what the person asked for: the choice, the amounts and the steps as they stand after the "
  + "arguing, one item to a line, and for each item the points it rests on. Keep every amount as it was written unless a point that held up changes it. "
  + "Where a point left something disputed, give both and say which is disputed. For every objection or fix you did not take, say in one line why, or "
  + "which other path it belongs to. If the arguing settled nothing the answer can use, say so in one line.";
/** Wording L21: the form's three members and what they mean. */
const L21_MEMBERS = [
  "  \"items\": [{ \"item\": one line, \"rests_on\": [<the ref of a point>, ...], \"disputed\": true | false, \"other\": string | null }, ...],",
  "  \"not_taken\": [{ \"point\": <the ref of a point>, \"what\": one line, \"why\": non-empty string, \"path\": <the id of another path> | null }, ...],",
  "  \"nothing_settled\": string | null,"];
const L21_TEXT = "items is what this path settles, one entry for each item, an item with an amount written \"name: amount\"; its rests_on names the points it "
  + "rests on, and is empty when it stands as the path's own answer gave it. disputed is true when a point left the item disputed, and other is then the "
  + "other side's version, or null when it gives none; otherwise disputed is false and other is null. not_taken has one entry for every objection or fix "
  + "in the points field that speaks directly against the path's answer and that no item rests on: what names the objection or fix in a few words, as the "
  + "person would say it; why is one plain sentence; path is the id, copied from other_paths, of the path it belongs to, or null when it belongs to this "
  + "one or there is no other_paths. When an item took a fix, name that objection in the item's rests_on, not here. nothing_settled is null when items has "
  + "an entry; when items is empty, it is the one line that says the arguing settled nothing the answer can use. An item and its other side stay under 400 "
  + "characters each, what under 200 and why under 600; all items with their other sides stay under 6,000 together.";
const L22 = "- every item it says the path settles is said no more firmly than its points allow, keeps its amounts, and is marked as disputed where a point "
  + "left it disputed, with the other side's version where there is one; and every objection or fix not taken has a reason that nothing in the points contradicts;";

describe("the end game's writer and checker of a path's answer so far", () => {
  it("the writer is today's with H′ before \"Use only what the material shows\", L21's members after the summary and its text after the summary's", () => {
    const writer = PATH_OUTCOME_END_GAME_WRITER_PROMPT_CONTRACT;
    expect(writer.contractId).toBe("path.outcome.end-game.v1");
    const today = PATH_OUTCOME_WRITER_INSTRUCTION.split("\n\n");
    expect(writer.instruction).toBe([...today.slice(0, -1), WORDING_H_PRIME, today.at(-1)!].join("\n\n"));
    expect(writer.instruction).not.toContain("for the result the person asked for");
    const summary = "  \"summary\": non-empty string,\n";
    const said = "line is the path's answer so far in one line and summary its short text.";
    expect(writer.answerForm).toBe(PATH_OUTCOME_WRITER_V2_ANSWER_FORM.replace(summary, `${summary}${L21_MEMBERS.join("\n")}\n`).replace(said, `${said} ${L21_TEXT}`));
    expect(PATH_OUTCOME_WRITER_V2_ANSWER_FORM.split(said)).toHaveLength(2);
  });

  it("the checker is today's with L22 as one more line of its list, its last line still last, and may name each of the three members", () => {
    const checker = PATH_OUTCOME_END_GAME_CHECKER_PROMPT_CONTRACT;
    expect(checker.contractId).toBe("path.outcome-check.end-game.v1");
    const before = "- what became of the path matches its points;";
    expect(checker.instruction).toBe(PATH_OUTCOME_CHECKER_INSTRUCTION.replace(before, `${L22}\n${before}`));
    expect(checker.instruction.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.at(-1))).toEqual([";", ";", ";", ";", ";", ";", "."]);
    expect(PATH_OUTCOME_END_GAME_PARTS).toEqual([...PATH_OUTCOME_PARTS, "items", "not_taken", "nothing_settled"]);
    expect(checker.answerForm).toBe(PATH_OUTCOME_CHECKER_ANSWER_FORM.replace("| \"view\" | null", "| \"view\" | \"items\" | \"not_taken\" | \"nothing_settled\" | null"));
    const named = { satisfied: false, problem: "It drops the butter amount the opening gave.", part: "items" };
    for (const part of PATH_OUTCOME_END_GAME_PARTS) expect(PathOutcomeEndGameCheckerReplySchema.safeParse({ ...named, part }).success, part).toBe(true);
    expect(PathOutcomeEndGameCheckerReplySchema.safeParse({ ...named, part: "settled" }).success).toBe(false);
    expect(PathOutcomeEndGameCheckerReplySchema.safeParse({ satisfied: true, problem: null, part: null }).success).toBe(true);
    expect(PathOutcomeEndGameCheckerReplySchema.safeParse({ ...named, problem: null }).success).toBe(false);
    expect(PathOutcomeCheckerReplySchema.safeParse(named).success).toBe(false);
  });

  it("they are one frozen list of their own, no earlier contract among them; a wording whose anchor is gone is refused", () => {
    expect(PATH_OUTCOME_END_GAME_SEALED_CONTRACTS).toEqual([PATH_OUTCOME_END_GAME_WRITER_PROMPT_CONTRACT, PATH_OUTCOME_END_GAME_CHECKER_PROMPT_CONTRACT]);
    for (const one of [PATH_OUTCOME_END_GAME_SEALED_CONTRACTS, ...PATH_OUTCOME_END_GAME_SEALED_CONTRACTS]) expect(Object.isFrozen(one)).toBe(true);
    const anchor = { before: "Use only what the material shows", member: "  \"summary\": non-empty string,", after: "summary its short text." };
    for (const moved of [{ before: "Nowhere" }, { member: "  \"nowhere\"," }, { after: "Nowhere." }]) {
      expect(() => withPathSettles(PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT, "path.outcome.test.v1", { ...anchor, ...moved }))
        .toThrowError(expect.objectContaining({ code: "PATH_OUTCOME_RESULT_ANCHOR_MOVED" }));
    }
    expect(() => withPathSettlesCheck(PATH_OUTCOME_CHECKER_INSTRUCTION, "- nowhere")).toThrowError(expect.objectContaining({ code: "PATH_OUTCOME_RESULT_ANCHOR_MOVED" }));
  });

  it("L23, the sentence a skipped objection is sent back with", () => {
    expect(objectionLeftOutProblem(["P2", "P5"])).toBe("The earlier answer leaves out an objection or fix: every point in the points field that speaks directly "
      + "against the path's answer is named either in the rests_on of an item or in not_taken, with one line saying why. Left out: P2, P5.");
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
  it("result: the end game's two, told the reader sentence and the language line as today's are", () => {
    const told = pathOutcomeContractsFor("plain", RO, "Romanian", true);
    expect(told.writer.contractId).toBe("path.outcome.end-game.v1");
    expect(told.checker.contractId).toBe("path.outcome-check.end-game.v1");
    expect(told.writer.instruction).toBe(`${PATH_OUTCOME_END_GAME_WRITER_PROMPT_CONTRACT.instruction}\n\n${READER_SENTENCE_WRITING}\n\n${questionLanguageSentence(RO)}`);
    expect(told.checker.instruction)
      .toBe(`${PATH_OUTCOME_END_GAME_CHECKER_PROMPT_CONTRACT.instruction}\n\n${READER_SENTENCE_ANSWER_CHECKER}\n\n${questionLanguageSentence(RO)}`);
    expect(told.writer.answerForm).toBe(PATH_OUTCOME_END_GAME_WRITER_PROMPT_CONTRACT.answerForm);
    expect(told.checker.answerForm).toBe(PATH_OUTCOME_END_GAME_CHECKER_PROMPT_CONTRACT.answerForm);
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
