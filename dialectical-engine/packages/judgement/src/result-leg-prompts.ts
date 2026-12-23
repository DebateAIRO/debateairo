import { LENGTH_SENTENCE_WRITING, TypedDomainError } from "@debateai/kernel";
import type { PromptContract } from "@debateai/providers";
import {
  JUDGE_ANSWER_FORM, JUDGE_CLAIM_TYPE_INSTRUCTIONS, JUDGE_CONSIDERATION_SENTENCE, JUDGE_INSTRUCTIONS, JUDGE_LEG_DIRECTIVES, type JudgeConsiderationLegKind
} from "./prompts.js";
import { judgeInstructionsWithSources } from "./web-prompts.js";
import { JUDGE_PATH_ROOT_V2_DIRECTIVE, PATH_ROOT_JUDGE_INSTRUCTIONS, PATH_ROOT_JUDGE_INSTRUCTIONS_WITH_SOURCES } from "./path-root-prompts.js";

/**
 * Intent first, part 2 (spec 2026-12-21 §6 part 2, §7 wordings C, D and E; plan decisions 3 and 4): in a result debate, one where the
 * person asked to be given a thing, a path's opening settles the path's question for that thing, and its first-round attack and support
 * test whether that answer works for the person. Each contract here is today's counterpart (the path root's v2, the lengthed leg, the
 * consideration leg, the sources legs at version 2) with only the directive swapped, in the same answer form, so the reply is read as
 * today's. Asked only for a leg marked `result: true`; every other leg keeps today's contract, byte for byte. Sealed as new versions in
 * their own frozen list, RESULT_LEG_SEALED_CONTRACTS, in the engine seal only (never the judge seal); no existing contract changes.
 */

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
const WORDING_C_OPENING = "Settle this path's question for what the person asked to be given. Give the concrete answer first: the choice you "
  + "would make for this person, with its amounts and steps where it has them, one item to a line. Then give the reasons, with the views and "
  + "the points you were given, where they help. Build on the pages you were given where they help, and never copy a page's wording. Where an "
  + "amount or a step is your own judgement and not from a page, say so in a few words. Say plainly in one line what about it is not proven. "
  + "Never mention the material you were given or how the debate works. Speak to the person as \"you\".";

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
const WORDING_D_ATTACK = "An answer is only worth having if it survives being tested. Find the one thing most likely to make the answer named "
  + "in position_under_debate fail for this person, say why, and give the exact change that fixes it, with its amounts.";

// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.
const WORDING_E_SUPPORT = "State and defend the strongest evidence that the answer named in position_under_debate works as written for this person.";

/** `text` from the first `from` through the end of `through`, or a typed refusal if the sealed text no longer holds it. */
function sealedSlice(text: string, from: string, through: string): string {
  const start = text.indexOf(from);
  const end = start < 0 ? -1 : text.indexOf(through, start);
  if (start < 0 || end < 0) throw new TypedDomainError("JUDGE_RESULT_KEPT_SENTENCE_MOVED", `a kept sentence no longer reads "${from}…${through}"`);
  return text.slice(start, end + through.length);
}

/**
 * Decision 3: wording C, then three sentences of today's opening directive (JUDGE_PATH_ROOT_V2_DIRECTIVE, sealed, never edited), taken
 * from it: the person's words as theirs and the assumption about the world, then where the person lives and the role, which ends at
 * "reader" with a full stop (its ": speak to them as …" tail is left out; wording C already says how to speak to the person).
 */
export const JUDGE_PATH_ROOT_RESULT_DIRECTIVE: string = [
  WORDING_C_OPENING,
  sealedSlice(JUDGE_PATH_ROOT_V2_DIRECTIVE, "Words the person wrote are theirs", "does not provide."),
  `${sealedSlice(JUDGE_PATH_ROOT_V2_DIRECTIVE, "Do not assume where the person lives", "such as voter or reader")}.`
].join(" ");

/** Decision 4: the attack is wording D whole; the support keeps today's first sentence, then wording E. */
export const JUDGE_RESULT_LEG_DIRECTIVES: Readonly<{ support: string; attack: string }> = Object.freeze({
  support: `${sealedSlice(JUDGE_LEG_DIRECTIVES.support, "A fair debate requires", "judged on its own merits.")} ${WORDING_E_SUPPORT}`,
  attack: WORDING_D_ATTACK
});

type Claim = keyof typeof JUDGE_CLAIM_TYPE_INSTRUCTIONS;
/** The sources rules' version the result legs are built on: the one the arguing legs ask now (2), fixed here so a sealed text cannot move. */
const RESULT_SOURCES_VERSION = 2;

/** The result opening: judge.path-root.<claim>.v2 with wording C's directive. Always lengthed. */
export function judgePathRootResultPromptContract(claim: Claim): PromptContract {
  return Object.freeze({
    contractId: `judge.path-root.result.${claim}.v1`,
    instruction: [JUDGE_PATH_ROOT_RESULT_DIRECTIVE, PATH_ROOT_JUDGE_INSTRUCTIONS, JUDGE_CLAIM_TYPE_INSTRUCTIONS[claim], LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: JUDGE_ANSWER_FORM
  });
}

/** The result opening with the path's sources: judge.path-root.<claim>.sources.v2 with wording C's directive. */
export function judgePathRootResultSourcesPromptContract(claim: Claim): PromptContract {
  return Object.freeze({
    contractId: `judge.path-root.result.${claim}.sources.v1`,
    instruction: [JUDGE_PATH_ROOT_RESULT_DIRECTIVE, PATH_ROOT_JUDGE_INSTRUCTIONS_WITH_SOURCES, JUDGE_CLAIM_TYPE_INSTRUCTIONS[claim],
      LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: JUDGE_ANSWER_FORM
  });
}

/** The result support or attack: judge.<polarity>.<claim>.length.v1 with wording D or E's directive. */
export function judgeResultLegPromptContract(polarity: JudgeConsiderationLegKind, claim: Claim): PromptContract {
  return Object.freeze({
    contractId: `judge.${polarity}.result.${claim}.length.v1`,
    instruction: [JUDGE_RESULT_LEG_DIRECTIVES[polarity], JUDGE_INSTRUCTIONS, JUDGE_CLAIM_TYPE_INSTRUCTIONS[claim], LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: JUDGE_ANSWER_FORM
  });
}

/** Built on one viewpoint line: judge.<polarity>.consideration.<claim>.length.v1 with wording D or E's directive. */
export function judgeResultConsiderationPromptContract(polarity: JudgeConsiderationLegKind, claim: Claim): PromptContract {
  return Object.freeze({
    contractId: `judge.${polarity}.result.consideration.${claim}.length.v1`,
    instruction: [`${JUDGE_RESULT_LEG_DIRECTIVES[polarity]} ${JUDGE_CONSIDERATION_SENTENCE}`, JUDGE_INSTRUCTIONS, JUDGE_CLAIM_TYPE_INSTRUCTIONS[claim],
      LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: JUDGE_ANSWER_FORM
  });
}

/** With the path's sources: judge.<polarity>.<claim>.length.sources.v2 with wording D or E's directive. */
export function judgeResultSourcesPromptContract(polarity: JudgeConsiderationLegKind, claim: Claim): PromptContract {
  return Object.freeze({
    contractId: `judge.${polarity}.result.${claim}.sources.v1`,
    instruction: [JUDGE_RESULT_LEG_DIRECTIVES[polarity], judgeInstructionsWithSources(RESULT_SOURCES_VERSION), JUDGE_CLAIM_TYPE_INSTRUCTIONS[claim],
      LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: JUDGE_ANSWER_FORM
  });
}

/** Built on one viewpoint line, with sources: judge.<polarity>.consideration.<claim>.length.sources.v2 with wording D or E's directive. */
export function judgeResultConsiderationSourcesPromptContract(polarity: JudgeConsiderationLegKind, claim: Claim): PromptContract {
  return Object.freeze({
    contractId: `judge.${polarity}.result.consideration.${claim}.sources.v1`,
    instruction: [`${JUDGE_RESULT_LEG_DIRECTIVES[polarity]} ${JUDGE_CONSIDERATION_SENTENCE}`, judgeInstructionsWithSources(RESULT_SOURCES_VERSION),
      JUDGE_CLAIM_TYPE_INSTRUCTIONS[claim], LENGTH_SENTENCE_WRITING].join(" "),
    answerForm: JUDGE_ANSWER_FORM
  });
}

/**
 * The twenty, in the order the engine seal will append them: the opening (plain unknown, plain resolved, sources unknown, sources
 * resolved); then for the support and then the attack: plain, consideration, sources, consideration with sources, each unknown then
 * resolved. A new frozen list: PATH_ROOT_V2_SEALED_CONTRACTS and the judge seal never grow.
 */
export const RESULT_LEG_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  judgePathRootResultPromptContract("unknown"), judgePathRootResultPromptContract("resolved"),
  judgePathRootResultSourcesPromptContract("unknown"), judgePathRootResultSourcesPromptContract("resolved"),
  ...(["support", "attack"] as const).flatMap((polarity) => [
    judgeResultLegPromptContract(polarity, "unknown"), judgeResultLegPromptContract(polarity, "resolved"),
    judgeResultConsiderationPromptContract(polarity, "unknown"), judgeResultConsiderationPromptContract(polarity, "resolved"),
    judgeResultSourcesPromptContract(polarity, "unknown"), judgeResultSourcesPromptContract(polarity, "resolved"),
    judgeResultConsiderationSourcesPromptContract(polarity, "unknown"), judgeResultConsiderationSourcesPromptContract(polarity, "resolved")
  ])
]);

/* ----------------------------------------------- the end game, stage 2: every round works on the answer */

/**
 * The end game, stage 2 (spec 2026-12-22 §7, wordings D′, E′ and R; plan Rulings 40 to 42 and 78; the owner's L19 and L36): in a path
 * debate that works on the answer, every arguing leg tests that answer, and its words follow what stands in position_under_debate, so
 * that every sentence is true of the material beside it:
 *  - POINT: the answer itself (the path's opening). An attack is asked with D′, a support with E′.
 *  - REPLY: a point that speaks against the answer. R, then L19, which says what path_answer is.
 *  - THROUGH: a point that defends the answer. L36.
 * A REPLY and a THROUGH also read the path's first answer (path_answer) and are always an attack without a consideration. Each contract
 * is today's lengthed counterpart (judge.<polarity>[.consideration].<claim>.length.v1 or its .sources.v2) with only the directive
 * swapped, in the same answer form, so the reply is read and scored as today's. Asked only for a leg marked `answer`; every other leg
 * keeps its contract, byte for byte. In their own frozen list, ANSWER_LEG_SEALED_CONTRACTS, never in the judge seal.
 */
export type AnswerLeg = "POINT" | "REPLY" | "THROUGH";
const ANSWER_LEGS: readonly AnswerLeg[] = Object.freeze(["POINT", "REPLY", "THROUGH"]);

// OWNER WORDING — APPROVED 22 Dec 2026.
const WORDING_D_PRIME_ATTACK = "An answer is only worth having if it survives being tested. Find the one thing most likely to make the answer "
  + "named in position_under_debate fail or be wrong for this person, say why, and give the exact change that fixes it, with its amounts where "
  + "it has them.";

// OWNER WORDING — APPROVED 22 Dec 2026.
const WORDING_E_PRIME_SUPPORT = "State and defend the strongest evidence that the answer named in position_under_debate holds as written for "
  + "this person.";

// OWNER WORDING — APPROVED 22 Dec 2026.
const WORDING_R_REPLY = "The point named in position_under_debate objects to an answer given to this person, or offers a fix for it. Say whether "
  + "the objection really makes that answer fail or be wrong for them. If it does, give the answer as it should now stand, with its amounts "
  + "where it has them. If it does not, say why the answer still holds. Say plainly whether you take the fix, and if not, why.";

// OWNER WORDING — APPROVED 23 Dec 2026.
const WORDING_L19_PATH_ANSWER = "The answer, as it was first given, is in path_answer. Where position_under_debate speaks of a corrected version "
  + "of it, that version counts.";

// OWNER WORDING — APPROVED 23 Dec 2026.
const WORDING_L36_THROUGH = "The point named in position_under_debate defends the answer given in path_answer, or gives that answer as it should "
  + "now stand after an objection. An answer is only worth having if it survives being tested. Find the one thing most likely to make the "
  + "answer, as it now stands, fail or be wrong for this person in spite of that point, say why, and give the exact change that fixes it, with "
  + "its amounts where it has them.";

/** A REPLY's and a THROUGH's closed tables: today's arguing leg with the path's first answer right after the point argued about. */
export const JUDGE_PATH_ANSWER_MATERIAL_FIELDS: readonly string[] =
  Object.freeze(["question_line", "position_under_debate", "path_answer", "length"]);
export const JUDGE_PATH_ANSWER_SOURCES_MATERIAL_FIELDS: readonly string[] =
  Object.freeze(["question_line", "position_under_debate", "path_answer", "sources", "length"]);

/** The contract an arguing leg on the answer is asked under. Always lengthed (`judgeLegFrameSpec` refuses one without a length). */
export function judgeAnswerLegPromptContract(input: Readonly<{
  leg: AnswerLeg; polarity: JudgeConsiderationLegKind; claim: Claim; considered: boolean; sourced: boolean;
}>): PromptContract {
  const { leg, polarity, claim, considered, sourced } = input;
  // An unknown mark would be asked as a test of the answer itself, beside material that may hold something else.
  if (!ANSWER_LEGS.includes(leg)) throw new TypedDomainError("JUDGE_RESULT_LEG_UNLENGTHED", "A leg on the answer is a POINT, a REPLY or a THROUGH");
  if (leg !== "POINT" && (polarity !== "attack" || considered)) {
    throw new TypedDomainError("JUDGE_RESULT_LEG_UNLENGTHED", "A reply or a test through a defending point is an attack without a consideration");
  }
  const name = leg === "REPLY" ? "judge.reply.answer" : leg === "THROUGH" ? "judge.attack.through.answer"
    : `judge.${polarity}.answer${considered ? ".consideration" : ""}`;
  const directive = leg === "REPLY" ? `${WORDING_R_REPLY} ${WORDING_L19_PATH_ANSWER}` : leg === "THROUGH" ? WORDING_L36_THROUGH
    : polarity === "attack" ? WORDING_D_PRIME_ATTACK : WORDING_E_PRIME_SUPPORT;
  return Object.freeze({
    contractId: `${name}.${claim}.${sourced ? "sources" : "length"}.v1`,
    instruction: [
      considered ? `${directive} ${JUDGE_CONSIDERATION_SENTENCE}` : directive,
      sourced ? judgeInstructionsWithSources(RESULT_SOURCES_VERSION) : JUDGE_INSTRUCTIONS,
      JUDGE_CLAIM_TYPE_INSTRUCTIONS[claim],
      LENGTH_SENTENCE_WRITING
    ].join(" "),
    answerForm: JUDGE_ANSWER_FORM
  });
}

/**
 * The 24, in the order the engine seal will append them: for the support and then the attack on the answer itself: plain, consideration,
 * sources, consideration with sources; then the reply and then the test through a defending point: plain, sources; each unknown then
 * resolved. A new frozen list.
 */
export const ANSWER_LEG_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([
  ...(["support", "attack"] as const).flatMap((polarity) => [false, true].flatMap((sourced) => [false, true].flatMap((considered) =>
    (["unknown", "resolved"] as const).map((claim) => judgeAnswerLegPromptContract({ leg: "POINT", polarity, claim, considered, sourced }))))),
  ...(["REPLY", "THROUGH"] as const).flatMap((leg) => [false, true].flatMap((sourced) =>
    (["unknown", "resolved"] as const).map((claim) => judgeAnswerLegPromptContract({ leg, polarity: "attack", claim, considered: false, sourced }))))
]);
