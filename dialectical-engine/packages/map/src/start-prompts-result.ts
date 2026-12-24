import type { PromptContract } from "@debateai/providers";
import { START_STEP_CONTRACTS } from "./start-prompts.js";

/**
 * Intent first, part 2 (spec 2026-12-21 §6 part 2, §7 wording B): the list writers' wording for a result debate, one where the person asked
 * to be given a thing. The paths it asks for each settle one part of that thing, or one choice it depends on. Asked in place of
 * start.list.v1 only when the lists run is told `result: true`; its answer form is today's list form, so the reply is read as today's.
 * Sealed as a new version in its own frozen list, START_LIST_RESULT_SEALED_CONTRACTS; start.list.v1 and the other four keep their bytes.
 */
export const START_LIST_RESULT_CONTRACT_ID = "start.list.result.v1";

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
export const LIST_RESULT_INSTRUCTION = "The person has said what they want the answer to give them. Suggest what must be settled to give them "
  + "exactly that. You are given one to four angles to look from. For each angle, suggest paths that someone looking from that angle would "
  + "think of and others might miss. A path is a short title and one question that, once settled, fixes one part of what the person asked for "
  + "or one choice it depends on, with one short line on what it decides. Suggest three to six paths in all, each clearly different from the "
  + "others, and make sure the part the result cannot exist without is among them. Do not answer the main question and do not repeat it in "
  + "other words.";

/** The result list writers' contract: wording B with today's list form. */
export const START_LIST_RESULT_PROMPT_CONTRACT: PromptContract = Object.freeze({ contractId: START_LIST_RESULT_CONTRACT_ID,
  instruction: LIST_RESULT_INSTRUCTION, answerForm: START_STEP_CONTRACTS.list.answerForm });

/** The one contract, as the engine seal appends it (a new frozen list; START_STEP_SEALED_CONTRACTS never grows). */
export const START_LIST_RESULT_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([START_LIST_RESULT_PROMPT_CONTRACT]);
