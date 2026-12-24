import { LENGTH_SENTENCE_WRITING } from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";
import { PANEL_PATH_ANSWER_FORM, PANEL_PATH_INSTRUCTIONS, PANEL_PATH_LENGTH_SENTENCE } from "./panel-path-prompts.js";
import { PANEL_ANSWER_FORM, PANEL_INSTRUCTIONS, REVIEW_INSTRUCTIONS, reviewAnswerForm } from "./prompts.js";
import { WEB_PANEL_EXTRACT_SENTENCE, WEB_REVIEW_EXTRACT_SENTENCE, WEB_TRANSLATED_QUOTE_CHECK_SENTENCE } from "./web-prompts.js";

/**
 * The end game, stage 2 (spec 2026-12-22 §7, wording S; plan Rulings 45 and 46): in a debate that asks for a thing, the reviews and the
 * scoring panel are told what the person asked for, in the field `wanted` right after the question, which stays the bare question. Each
 * contract here is today's lengthed counterpart (judge.review.length.v1, judge.review.length.sources.v2, judge.panel.length.v1,
 * judge.panel.length.sources.v2, judge.panel.path.length.v1, judge.panel.path.length.sources.v1) with wording S right before its length
 * sentence, in the same answer form, so the reply is read and scored as today's. Asked only by a call that carries `wanted`; every other
 * call keeps today's contract, byte for byte. In their own frozen list, ANSWER_JUDGE_SEALED_CONTRACTS, never in the judge seal; no
 * existing contract changes.
 */

// OWNER WORDING — APPROVED 22 Dec 2026.
const WORDING_S_WANTED = "The person has said what they want the answer to give them. Judge relevance by how much a point bears on giving them "
  + "exactly that.";

/** The review: judge.review.length.v1 with wording S. Always lengthed. */
export function reviewAnswerPromptContract(edgeCount: number): PromptContract {
  return Object.freeze({
    contractId: "judge.review.answer.v1",
    instruction: [REVIEW_INSTRUCTIONS, WORDING_S_WANTED, LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: reviewAnswerForm(edgeCount)
  });
}

/** The review of a point that names an extract: judge.review.length.sources.v2 with wording S. */
export function reviewAnswerSourcesPromptContract(edgeCount: number): PromptContract {
  return Object.freeze({
    contractId: "judge.review.answer.sources.v1",
    instruction: [REVIEW_INSTRUCTIONS, WEB_REVIEW_EXTRACT_SENTENCE, WEB_TRANSLATED_QUOTE_CHECK_SENTENCE, WORDING_S_WANTED,
      LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: reviewAnswerForm(edgeCount)
  });
}

/** The single panel: judge.panel.length.v1 with wording S. */
export const PANEL_ANSWER_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: "judge.panel.answer.v1",
  instruction: [PANEL_INSTRUCTIONS, WORDING_S_WANTED, LENGTH_SENTENCE_WRITING].join(" "),
  answerForm: PANEL_ANSWER_FORM
});

/** The single panel on a point that names an extract: judge.panel.length.sources.v2 with wording S. */
export const PANEL_ANSWER_SOURCES_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: "judge.panel.answer.sources.v1",
  instruction: [PANEL_INSTRUCTIONS, WEB_PANEL_EXTRACT_SENTENCE, WEB_TRANSLATED_QUOTE_CHECK_SENTENCE, WORDING_S_WANTED,
    LENGTH_SENTENCE_WRITING].join(" "),
  answerForm: PANEL_ANSWER_FORM
});

/** The grouped panel: judge.panel.path.length.v1 with wording S before its own length sentence. */
export const PANEL_PATH_ANSWER_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: "judge.panel.path.answer.v1",
  instruction: [PANEL_PATH_INSTRUCTIONS, WORDING_S_WANTED, PANEL_PATH_LENGTH_SENTENCE].join(" "),
  answerForm: PANEL_PATH_ANSWER_FORM
});

/** The grouped panel with cited passages: judge.panel.path.length.sources.v1 with wording S before its own length sentence. */
export const PANEL_PATH_ANSWER_SOURCES_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: "judge.panel.path.answer.sources.v1",
  instruction: [PANEL_PATH_INSTRUCTIONS, WEB_PANEL_EXTRACT_SENTENCE, WORDING_S_WANTED, PANEL_PATH_LENGTH_SENTENCE].join(" "),
  answerForm: PANEL_PATH_ANSWER_FORM
});

/**
 * The six, in the order the engine seal will append them: the review, the single panel, the grouped panel, each plain then with sources
 * (the reviews with their number of edges pinned at zero, as every seal pins the review's). A new frozen list.
 */
export const ANSWER_JUDGE_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  reviewAnswerPromptContract(0), reviewAnswerSourcesPromptContract(0),
  PANEL_ANSWER_PROMPT_CONTRACT, PANEL_ANSWER_SOURCES_PROMPT_CONTRACT,
  PANEL_PATH_ANSWER_PROMPT_CONTRACT, PANEL_PATH_ANSWER_SOURCES_PROMPT_CONTRACT
]);
