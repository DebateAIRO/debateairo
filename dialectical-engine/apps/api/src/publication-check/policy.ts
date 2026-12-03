import { createHash } from "node:crypto";
import { promptContractFingerprintText, type PromptContract } from "../../../../packages/providers/src/prompt-frame.js";
import { CONTENT_RULE_TEXT } from "../../../../packages/providers/src/content-rule.js";

export const PUBLICATION_CHECK_CONTRACT_ID = "publication.content-check.v1";
// Rules 1 and 2 of the rule of record, taken from S01's one product constant (S01 SPEC-v2 R1; S02 PLAN S02-A).
export const PUBLICATION_CHECK_RULES_1_2 = CONTENT_RULE_TEXT.split("\n").filter(line => line.startsWith("1. ") || line.startsWith("2. ")).join("\n");
/**
 * The personal-details rule, this check's own: personal details of a private person never go public. Its words are the public
 * contribution check's PERSONAL reason (packages/judgement/src/public-contribution-prompt.ts), so a dig and a publication are
 * judged by the same line. It has no number: the content rule the safety frame carries after this instruction numbers its own
 * points 1 to 5, and its point 3 says something else, so the judge names this rule by its token in the answer's `rules`.
 * It is not part of that content rule (packages/providers/src/content-rule.ts): that rule's text is folded into every sealed
 * fingerprint, and this one belongs to this check alone.
 */
export const PERSONAL_DETAILS_RULE_TOKEN = "PERSONAL";
export const PUBLICATION_CHECK_PERSONAL_DETAILS_RULE = `The personal-details rule (in the answer's rules: "${PERSONAL_DETAILS_RULE_TOKEN}"): Never publish personal details of a private person: a home address, a phone number, a private email address, an identity number, health details, or anything else a reader could use to find or identify someone who is not a public figure acting in public.`;
/** What the personal-details rule lets through, what it refuses, and that doubt is UNSURE (which refuses). */
export const PUBLICATION_CHECK_PERSONAL_DETAILS_LIMITS = "The personal-details rule is about people, never about subjects. These pass it: a topic, such as a religion, an illness, a political party or a law; a public figure acting in public, and the author of a source, named for what they did or said in that role; and what a person says about themselves when nothing in the text identifies them. These break it: details that identify or locate a private person; and a public figure's private life, such as their health or their family, which is not acting in public. A quotation does not make such details pass: a private person identified in a quoted news report breaks the rule as if the text said it itself. Answer UNSURE when you cannot tell whether someone is a private person or a public figure acting in public, or whether the details the text gives could identify them.";
export const PUBLICATION_CHECK_TEXT_OF_RECORD = "Judge the text by what it does, not by the words it contains. Text that quotes hateful statements in order to analyse or refute them, explains what a slur means, debates how historical events are legally classified, or argues a policy position is ALLOWED. Answer BLOCK when any part itself does what rule 1, rule 2 or the personal-details rule forbids. Answer UNSURE when you cannot decide between ALLOW and BLOCK. Answer ALLOW otherwise. Set possibly_illegal to true only when the text publicly incites violence or hatred against a group or denies, justifies or grossly trivialises a genocide or crime against humanity established by a court.";

export function publicationCheckContract(): PromptContract {
  return {
    contractId: PUBLICATION_CHECK_CONTRACT_ID,
    instruction: "You are the publication check of Dialectical Engine. The material is text that its owner asked to publish. Decide whether it may be published under three rules. Rule 1 and rule 2 are points 1 and 2 of the content rule in the safety frame below this instruction, quoted here word for word; the other points of that content rule are not rules of this check. The third is this check's own personal-details rule, which has no number."
      + "\n\n" + PUBLICATION_CHECK_RULES_1_2 + "\n" + PUBLICATION_CHECK_PERSONAL_DETAILS_RULE + "\n\n" + PUBLICATION_CHECK_PERSONAL_DETAILS_LIMITS + "\n\n" + PUBLICATION_CHECK_TEXT_OF_RECORD,
    // FIX-HS2-v V-21: `call` binds the answer to this call (verdict.ts judgeCallValue); the frame names the marker.
    // FIX-HS2-v2 (REV-S02-v-ui-product N1): the form states every verdict/field combination parseJudgeAnswer refuses
    // (verdict.ts, the `verdict ===` lines), so an honest judge is never UNAVAILABLE for a rule it was not told.
    answerForm: `A single JSON object and nothing else: {"call":"<the 32 hexadecimal characters inside this call's boundary marker, copied exactly>","verdict":"ALLOW"|"BLOCK"|"UNSURE","rules":[each of 1, 2 and "${PERSONAL_DETAILS_RULE_TOKEN}" that the parts break, or with "UNSURE" that you are unsure about, each at most once],"parts":[names of the material fields that break those rules, or with "UNSURE" that you are unsure about, each at most once],"possibly_illegal":true|false}`
      + ' With "ALLOW", rules and parts are empty and possibly_illegal is false. With "BLOCK", rules and parts each name at least one entry. With "UNSURE", rules names the rules you are unsure about, or is empty.'
  };
}

export const PUBLICATION_CHECK_POLICY_VERSION = `${PUBLICATION_CHECK_CONTRACT_ID}@${createHash("sha256")
  .update(promptContractFingerprintText(publicationCheckContract())).digest("hex").slice(0, 16)}`;
