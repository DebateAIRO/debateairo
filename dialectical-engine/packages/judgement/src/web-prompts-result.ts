import { TypedDomainError } from "@debateai/kernel";
import type { FramedMaterialField, PromptContract } from "@debateai/providers";
import { z } from "zod";
import {
  WEB_DIG_PLANNER_V4_PROMPT_CONTRACT, WEB_READ_ALL_V3_PROMPT_CONTRACT, WEB_READ_TOP_V2_PROMPT_CONTRACT, webReadAllMaterialFields,
  webReadTopReplySchema, webReadTopV2MaterialFields, type WebReadTopReply
} from "./web-prompts.js";

/**
 * Intent first, part 2 (spec 2026-12-21 §6 part 3, §7 wordings F and G; plan decision 6): in a result debate, one where the person
 * asked to be given a thing, each path's planner searches for the best published example or evidence that settles the path's question
 * and for how that choice goes wrong in practice, and the page readers copy a complete example of the thing asked for whole. Each
 * contract here is today's counterpart (web.plan-dig.v4, web.read-all.v3, web.read-top.v2) with only the words below changed, in the
 * same answer form, so the reply is read as today's ("for" = the best example or evidence, "against" = how it goes wrong). Asked only
 * by a first path debate's web step marked `result: true`; "Add to researched" and every other caller keep today's contracts, byte for
 * byte. Sealed as new versions in their own frozen list, WEB_RESULT_SEALED_CONTRACTS; no existing contract changes. Since the end game's
 * stage 2 the page readers of every run with a role in the person's answer, a dig among them, ask the two wordings at the end of this file
 * instead; the planner stays the first debate's.
 */

/** The pair clause of web.plan-dig.v4 that wording F replaces (it ends the sentence "Otherwise write two searches …: "). */
const PLANNER_PAIR_CLAUSE = "one for what would show it right, and one for what would show it wrong." as const;

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
const WORDING_F_PAIR = "one for the best published example or evidence that settles this path's question, and one for how that choice goes "
  + "wrong in practice.";

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
const WORDING_G_EXAMPLE = "When a page holds a complete example of what the person asked for, copy the example whole, with every amount and step.";

/** `text` with its one `clause` replaced by `by`, or a refusal under `code` if the sealed text does not hold the clause exactly once. */
function withClauseReplaced(text: string, clause: string, by: string, code: string): string {
  const at = text.indexOf(clause);
  if (at < 0 || text.indexOf(clause, at + 1) >= 0) {
    throw new TypedDomainError(code, "An earlier wording no longer holds the clause a new one changes exactly once");
  }
  return `${text.slice(0, at)}${by}${text.slice(at + clause.length)}`;
}

export const WEB_DIG_PLANNER_RESULT_CONTRACT_ID = "web.plan-dig.result.v1" as const;
export const WEB_READ_ALL_RESULT_CONTRACT_ID = "web.read-all.result.v1" as const;
export const WEB_READ_TOP_RESULT_CONTRACT_ID = "web.read-top.result.v1" as const;

/** A result debate's path planner: web.plan-dig.v4 with its pair clause replaced by wording F; v4's answer form. */
export const WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: WEB_DIG_PLANNER_RESULT_CONTRACT_ID,
  instruction: withClauseReplaced(WEB_DIG_PLANNER_V4_PROMPT_CONTRACT.instruction, PLANNER_PAIR_CLAUSE, WORDING_F_PAIR,
    "WEB_DIG_PLANNER_PAIR_CLAUSE_MOVED"),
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

/* ----------------------------------------------------------------- complete examples (the end game, stage 2, Task 27) */

/**
 * Wording L25: both page readers mark each complete example the page gives of what the person asked for, in a form member of its own,
 * instead of code guessing one by counting amounts. The instruction is v1's, wording G with it; only the form gains the member and its
 * text. The text names `wanted`, a new box right after the question: what the person asked for, which a reader did not see before. So
 * these two are asked only together with it (`webReaderCopiesExamples`), and the boxes of every other wording stay as they are. Code
 * looks for each example on its page afterwards (`findExample`, @debateai/evidence).
 */

// OWNER WORDING — APPROVED 23 Dec 2026.
const WORDING_L25_EXAMPLES = "examples holds each complete example the page gives of what the person asked for (wanted says what that is), "
  + "copied whole and exactly, with every amount and step, its lines in their order; [] when the page holds none. A passage in examples is "
  + "not repeated in extracts.";
const EXTRACTS_MEMBER = "\"extracts\": [non-empty string, ...]" as const;
const EXAMPLES_MEMBER = "\"examples\": [non-empty string, ...]" as const;

/** v1's answer form with the member `examples` right after `extracts`, and wording L25 after its last sentence. */
const withExamples = (answerForm: string): string =>
  `${withClauseReplaced(answerForm, EXTRACTS_MEMBER, `${EXTRACTS_MEMBER}, ${EXAMPLES_MEMBER}`, "WEB_READER_EXTRACTS_MEMBER_MOVED")} ${WORDING_L25_EXAMPLES}`;

export const WEB_READ_ALL_EXAMPLE_CONTRACT_ID = "web.read-all.result.v2" as const;
export const WEB_READ_TOP_EXAMPLE_CONTRACT_ID = "web.read-top.result.v2" as const;

/** Reader 1: web.read-all.result.v1, its form with `examples`. */
export const WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: WEB_READ_ALL_EXAMPLE_CONTRACT_ID,
  instruction: WEB_READ_ALL_RESULT_PROMPT_CONTRACT.instruction,
  answerForm: withExamples(WEB_READ_ALL_RESULT_PROMPT_CONTRACT.answerForm)
});

/** Readers 2 and 3: web.read-top.result.v1, its form with `examples`. */
export const WEB_READ_TOP_EXAMPLE_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: WEB_READ_TOP_EXAMPLE_CONTRACT_ID,
  instruction: WEB_READ_TOP_RESULT_PROMPT_CONTRACT.instruction,
  answerForm: withExamples(WEB_READ_TOP_RESULT_PROMPT_CONTRACT.answerForm)
});

/** The two, reader 1 first: a new frozen list, in the engine seal only with the first wave of stage 2 (Task 32). */
export const WEB_EXAMPLE_READER_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT, WEB_READ_TOP_EXAMPLE_PROMPT_CONTRACT
]);

/** Whether a page reader asked this wording copies complete examples, and so must be given `wanted`. */
export const webReaderCopiesExamples = (contract: PromptContract): boolean =>
  WEB_EXAMPLE_READER_SEALED_CONTRACTS.some((entry) => entry.contractId === contract.contractId);

/** The boxes of the two: today's of each reader, with `wanted` right after the question. */
export const WEB_READ_ALL_EXAMPLE_MATERIAL_FIELDS = Object.freeze(["question", "wanted", "answer", "pages", "site_language"] as const);
export const WEB_READ_TOP_EXAMPLE_MATERIAL_FIELDS = Object.freeze(["question", "wanted", "answer", "pages"] as const);

const withWanted = ([question, ...rest]: readonly FramedMaterialField[], wanted: string): readonly FramedMaterialField[] =>
  Object.freeze([question!, Object.freeze({ name: "wanted", content: wanted }), ...rest]);

export const webReadAllExampleMaterialFields = (input: Parameters<typeof webReadAllMaterialFields>[0] & Readonly<{ wanted: string }>):
  readonly FramedMaterialField[] => withWanted(webReadAllMaterialFields(input), input.wanted);
export const webReadTopExampleMaterialFields = (input: Parameters<typeof webReadTopV2MaterialFields>[0] & Readonly<{ wanted: string }>):
  readonly FramedMaterialField[] => withWanted(webReadTopV2MaterialFields(input), input.wanted);

/** Readers 2 and 3's reply under L25: today's form, strict, with `examples` on every page. */
export const webReadTopExampleReplySchema = webReadTopReplySchema.extend({
  pages: z.array(webReadTopReplySchema.shape.pages.element.extend({ examples: z.array(z.string().trim().min(1)) }).strict())
}).strict();
export type WebReadTopExampleReply = z.infer<typeof webReadTopExampleReplySchema>;

/** The form a reply of readers 2 and 3 is read by: the one its contract asked for. */
export const webReadTopReplySchemaFor = (contract: PromptContract): z.ZodType<WebReadTopReply | WebReadTopExampleReply> =>
  webReaderCopiesExamples(contract) ? webReadTopExampleReplySchema : webReadTopReplySchema;
