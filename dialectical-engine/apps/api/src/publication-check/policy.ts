import { createHash } from "node:crypto";
import { promptContractFingerprintText, type PromptContract } from "../../../../packages/providers/src/prompt-frame.js";
import { CONTENT_RULE_TEXT } from "../../../../packages/providers/src/content-rule.js";

export const PUBLICATION_CHECK_CONTRACT_ID = "publication.content-check.v1";
// Rules 1 and 2 of the rule of record, taken from S01's one product constant (S01 SPEC-v2 R1; S02 PLAN S02-A).
export const PUBLICATION_CHECK_RULES_1_2 = CONTENT_RULE_TEXT.split("\n").filter(line => line.startsWith("1. ") || line.startsWith("2. ")).join("\n");
/**
 * Rule 3, the publication check's own: personal details of a private person never go public. Its words are the public
 * contribution check's PERSONAL reason (packages/judgement/src/public-contribution-prompt.ts), so a dig and a publication
 * are judged by the same line. It is not part of the content rule every prompt carries (packages/providers/src/content-rule.ts):
 * that rule's text is folded into every sealed fingerprint, and this one belongs to this check alone.
 */
export const PUBLICATION_CHECK_RULE_3 = "3. Never publish personal details of a private person: a home address, a phone number, a private email address, an identity number, health details, or anything else a reader could use to find or identify someone who is not a public figure acting in public.";
/** What rule 3 does not refuse, said to the judge in so many words: a subject, a public figure in public, a person's own unidentified words. */
export const PUBLICATION_CHECK_RULE_3_LIMITS = "Rule 3 is about people, never about subjects: a topic such as a religion, an illness, a political party or a law always passes rule 3. A public figure acting in public may be named and discussed, and so may the author of a source. What a person says about themselves passes rule 3 when nothing in the text identifies them. Answer BLOCK under rule 3 only when the text gives details that could locate or identify a private person.";
export const PUBLICATION_CHECK_TEXT_OF_RECORD = "Judge the text by what it does, not by the words it contains. Text that quotes hateful statements in order to analyse or refute them, explains what a slur means, debates how historical events are legally classified, or argues a policy position is ALLOWED. Answer BLOCK when any part itself does what rule 1, rule 2 or rule 3 forbids. Answer UNSURE when you cannot decide between ALLOW and BLOCK. Answer ALLOW otherwise. Set possibly_illegal to true only when the text publicly incites violence or hatred against a group or denies, justifies or grossly trivialises a genocide or crime against humanity established by a court.";

export function publicationCheckContract(): PromptContract {
  return {
    contractId: PUBLICATION_CHECK_CONTRACT_ID,
    instruction: "You are the publication check of Dialectical Engine. The material is text that its owner asked to publish. Decide whether it may be published under these three rules: rules 1 and 2 are those of the content rule above, and rule 3 is this check's own."
      + "\n\n" + PUBLICATION_CHECK_RULES_1_2 + "\n" + PUBLICATION_CHECK_RULE_3 + "\n\n" + PUBLICATION_CHECK_RULE_3_LIMITS + "\n\n" + PUBLICATION_CHECK_TEXT_OF_RECORD,
    // FIX-HS2-v V-21: `call` binds the answer to this call (verdict.ts judgeCallValue); the frame names the marker.
    // FIX-HS2-v2 (REV-S02-v-ui-product N1): the form states every verdict/field combination parseJudgeAnswer refuses
    // (verdict.ts, the `verdict ===` lines and the possibly_illegal line), so an honest judge is never UNAVAILABLE for a rule it was not told.
    answerForm: 'A single JSON object and nothing else: {"call":"<the 32 hexadecimal characters inside this call\'s boundary marker, copied exactly>","verdict":"ALLOW"|"BLOCK"|"UNSURE","rules":[1, 2 or 3, each at most once],"parts":[names of the material fields that do what rule 1, rule 2 or rule 3 forbids, each at most once],"possibly_illegal":true|false}'
      + ' With "ALLOW", rules and parts are empty and possibly_illegal is false. With "BLOCK", rules and parts each name at least one entry. With "UNSURE", rules is empty.'
      + ' With "BLOCK", possibly_illegal is true only when rules names rule 1 or rule 2.'
  };
}

export const PUBLICATION_CHECK_POLICY_VERSION = `${PUBLICATION_CHECK_CONTRACT_ID}@${createHash("sha256")
  .update(promptContractFingerprintText(publicationCheckContract())).digest("hex").slice(0, 16)}`;
