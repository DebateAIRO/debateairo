import { READER_SENTENCE_ANSWER_CHECKER, READER_SENTENCE_WRITING, TypedDomainError, languageDirectiveFor, type QuestionLanguage, type ReadingLevel }
  from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";
import {
  PATH_OUTCOME_CHECKER_ANSWER_FORM, PATH_OUTCOME_CHECKER_INSTRUCTION, PATH_OUTCOME_CHECKER_PROMPT_CONTRACT, PATH_OUTCOME_PARTS, PATH_OUTCOME_RESULT_PARTS,
  PATH_OUTCOME_WRITER_INSTRUCTION, PATH_OUTCOME_WRITER_V2_ANSWER_FORM, PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT
} from "./path-outcome.js";

/**
 * Intent first, part 2 (spec 2026-12-21 §6 part 3, §7 wording H; plan decision 5): in a result debate, one where the person asked to be
 * given a thing, the call that writes each path's answer so far also writes what the path settles for the result, kept by code as the
 * outcome's `settled` (line breaks kept). The writer is today's (path.outcome.v2: version 1's instruction, version 2's form) with
 * wording H as its own paragraph right before the paragraph "Use only what the material shows", and the form's one more member,
 * settled, right after the summary. The checker is today's instruction, word for word; its form's part may also be settled. Asked only
 * when the answer-so-far material is told `result: true`; every other debate keeps today's two contracts, byte for byte. Sealed as new
 * versions in their own frozen list, PATH_OUTCOME_RESULT_SEALED_CONTRACTS; no existing contract changes.
 */
export const PATH_OUTCOME_RESULT_WRITER_CONTRACT_ID = "path.outcome.result.v1" as const;
export const PATH_OUTCOME_RESULT_CHECKER_CONTRACT_ID = "path.outcome-check.result.v1" as const;

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const PATH_OUTCOME_SETTLED_PARAGRAPH = "Then write what this path settles for the result the person asked for: the choice, the amounts and "
  + "the steps as they stand after the arguing, one item to a line. Keep every amount as it was written unless a point that held up changes "
  + "it. Where a point left something disputed, give both and say which is disputed. If the arguing settled nothing the result can use, say "
  + "so in one line.";

/** The paragraph of today's writer instruction that wording H goes right before. */
const BEFORE_PARAGRAPH = "Use only what the material shows" as const;
/** The member of today's writer form that settled goes right after, and the member itself (code's form). */
const SUMMARY_MEMBER = "  \"summary\": non-empty string," as const;
const SETTLED_MEMBER = "  \"settled\": \"<what this path settles for the result, one item to a line>\"," as const;

/** Where the one part `marks` picks stands in `parts`, or a typed refusal when the sealed text does not hold it exactly once. */
function onlyPartAt(parts: readonly string[], marks: (part: string) => boolean): number {
  const at = parts.findIndex(marks);
  if (at < 0 || parts.findIndex((part, index) => index > at && marks(part)) >= 0) {
    throw new TypedDomainError("PATH_OUTCOME_RESULT_ANCHOR_MOVED", "The sealed answer-so-far wording no longer holds its anchor exactly once");
  }
  return at;
}

const unionOf = (values: readonly string[]): string => values.map((value) => `"${value}"`).join(" | ");
const TODAY_PART_MEMBER = `  "part": ${unionOf(PATH_OUTCOME_PARTS)} | null`;
const RESULT_PART_MEMBER = `  "part": ${unionOf(PATH_OUTCOME_RESULT_PARTS)} | null`;

const writerParagraphs = PATH_OUTCOME_WRITER_INSTRUCTION.split("\n\n");
const writerH = onlyPartAt(writerParagraphs, (paragraph) => paragraph.startsWith(BEFORE_PARAGRAPH));
const writerLines = PATH_OUTCOME_WRITER_V2_ANSWER_FORM.split("\n");
const afterSummary = onlyPartAt(writerLines, (line) => line === SUMMARY_MEMBER) + 1;
const checkerLines = PATH_OUTCOME_CHECKER_ANSWER_FORM.split("\n");
const checkerPart = onlyPartAt(checkerLines, (line) => line === TODAY_PART_MEMBER);

/** The result writer: today's instruction with wording H before "Use only what the material shows"; v2's form with settled. */
export const PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: PATH_OUTCOME_RESULT_WRITER_CONTRACT_ID,
  instruction: [...writerParagraphs.slice(0, writerH), PATH_OUTCOME_SETTLED_PARAGRAPH, ...writerParagraphs.slice(writerH)].join("\n\n"),
  answerForm: [...writerLines.slice(0, afterSummary), SETTLED_MEMBER, ...writerLines.slice(afterSummary)].join("\n")
});

/** The result checker: today's instruction, word for word; today's form with the part that may also be settled. */
export const PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: PATH_OUTCOME_RESULT_CHECKER_CONTRACT_ID,
  instruction: PATH_OUTCOME_CHECKER_INSTRUCTION,
  answerForm: [...checkerLines.slice(0, checkerPart), RESULT_PART_MEMBER, ...checkerLines.slice(checkerPart + 1)].join("\n")
});

/** The two, in the order the engine seal will append them: the writer, then the checker. A new frozen list. */
export const PATH_OUTCOME_RESULT_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT, PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT
]);

/**
 * The two contracts a call sends: the draft, then the reader sentence (the writer's, or the answer checker's) after a blank line
 * only when the run has a reading level (the story's rule), then the locked language's one sentence last (today's directive for a
 * run without a lock). Code's sentences, never the owners'. `result` (intent first, part 2, Task 4): a result debate's two; absent or
 * false, today's two, byte for byte.
 */
export function pathOutcomeContractsFor(readingLevel: ReadingLevel | null, language: QuestionLanguage | null, languageName: string,
  result = false): Readonly<{ writer: PromptContract; checker: PromptContract }> {
  const told = (contract: PromptContract, readerSentence: string): PromptContract => Object.freeze({
    ...contract,
    instruction: `${contract.instruction}${readingLevel === null ? "" : `\n\n${readerSentence}`}\n\n${languageDirectiveFor(languageName, language)}`
  });
  return Object.freeze({
    // The writer v2: the rules code holds a reply to, said in its form.
    writer: told(result ? PATH_OUTCOME_RESULT_WRITER_PROMPT_CONTRACT : PATH_OUTCOME_WRITER_V2_PROMPT_CONTRACT, READER_SENTENCE_WRITING),
    checker: told(result ? PATH_OUTCOME_RESULT_CHECKER_PROMPT_CONTRACT : PATH_OUTCOME_CHECKER_PROMPT_CONTRACT, READER_SENTENCE_ANSWER_CHECKER)
  });
}
