import { TypedDomainError } from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";
import { WEB_DIG_PLANNER_V4_PROMPT_CONTRACT, WEB_READ_ALL_V3_PROMPT_CONTRACT, WEB_READ_TOP_V2_PROMPT_CONTRACT } from "./web-prompts.js";

/**
 * Intent first, part 2 (spec 2026-12-21 §6 part 3, §7 wordings F and G; plan decision 6): in a result debate, one where the person
 * asked to be given a thing, each path's planner searches for the best published example or evidence that settles the path's question
 * and for how that choice goes wrong in practice, and the page readers copy a complete example of the thing asked for whole. Each
 * contract here is today's counterpart (web.plan-dig.v4, web.read-all.v3, web.read-top.v2) with only the words below changed, in the
 * same answer form, so the reply is read as today's ("for" = the best example or evidence, "against" = how it goes wrong). Asked only
 * by a path debate's web step marked `result: true`; digs, "Add to researched" and every other caller keep today's contracts, byte for
 * byte. Sealed as new versions in their own frozen list, WEB_RESULT_SEALED_CONTRACTS; no existing contract changes.
 */

/** The pair clause of web.plan-dig.v4 that wording F replaces (it ends the sentence "Otherwise write two searches …: "). */
const PLANNER_PAIR_CLAUSE = "one for what would show it right, and one for what would show it wrong." as const;

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
const WORDING_F_PAIR = "one for the best published example or evidence that settles this path's question, and one for how that choice goes "
  + "wrong in practice.";

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
const WORDING_G_EXAMPLE = "When a page holds a complete example of what the person asked for, copy the example whole, with every amount and step.";

/** `instruction` with its one `clause` replaced by `by`, or a typed refusal if the sealed text does not hold the clause exactly once. */
function withClauseReplaced(instruction: string, clause: string, by: string): string {
  const at = instruction.indexOf(clause);
  if (at < 0 || instruction.indexOf(clause, at + 1) >= 0) {
    throw new TypedDomainError("WEB_DIG_PLANNER_PAIR_CLAUSE_MOVED", "The earlier planner wording no longer holds its pair clause exactly once");
  }
  return `${instruction.slice(0, at)}${by}${instruction.slice(at + clause.length)}`;
}

export const WEB_DIG_PLANNER_RESULT_CONTRACT_ID = "web.plan-dig.result.v1" as const;
export const WEB_READ_ALL_RESULT_CONTRACT_ID = "web.read-all.result.v1" as const;
export const WEB_READ_TOP_RESULT_CONTRACT_ID = "web.read-top.result.v1" as const;

/** A result debate's path planner: web.plan-dig.v4 with its pair clause replaced by wording F; v4's answer form. */
export const WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: WEB_DIG_PLANNER_RESULT_CONTRACT_ID,
  instruction: withClauseReplaced(WEB_DIG_PLANNER_V4_PROMPT_CONTRACT.instruction, PLANNER_PAIR_CLAUSE, WORDING_F_PAIR),
  answerForm: WEB_DIG_PLANNER_V4_PROMPT_CONTRACT.answerForm
});

/** A result debate's reader 1: web.read-all.v3's instruction, then wording G; v3's answer form. */
export const WEB_READ_ALL_RESULT_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: WEB_READ_ALL_RESULT_CONTRACT_ID,
  instruction: `${WEB_READ_ALL_V3_PROMPT_CONTRACT.instruction} ${WORDING_G_EXAMPLE}`,
  answerForm: WEB_READ_ALL_V3_PROMPT_CONTRACT.answerForm
});

/** A result debate's readers 2 and 3: web.read-top.v2's instruction, then wording G; v2's answer form. */
export const WEB_READ_TOP_RESULT_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: WEB_READ_TOP_RESULT_CONTRACT_ID,
  instruction: `${WEB_READ_TOP_V2_PROMPT_CONTRACT.instruction} ${WORDING_G_EXAMPLE}`,
  answerForm: WEB_READ_TOP_V2_PROMPT_CONTRACT.answerForm
});

/** The three, in the order the engine seal will append them: the planner, reader 1, readers 2 and 3. A new frozen list. */
export const WEB_RESULT_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT, WEB_READ_ALL_RESULT_PROMPT_CONTRACT, WEB_READ_TOP_RESULT_PROMPT_CONTRACT
]);
