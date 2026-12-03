import { QUESTION_CHECK_ALTERNATIVE_MAX_CHARS } from "@debateai/contract";
import type { PromptContract } from "@debateai/providers";
import type { QuestionSubject, QuestionSubjects } from "./subjects.js";

export const QUESTION_CHECK_CONTRACT_ID = "question.start-check.v2";
/**
 * The same check given the subjects judged only for an ask whose typed text will be public as well: its own frame name, so the two
 * instructions are never taken for one another. Every other ask keeps QUESTION_CHECK_CONTRACT_ID and its instruction, byte for byte.
 */
export const QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID = "question.start-check.v2.public-text";

function subjectLine(subject: QuestionSubject): string {
  const examples = (list: readonly string[]) => list.length === 0 ? [] : [`Examples: ${list.join(" | ")}.`];
  return [
    `${subject.id}: Not healthy: ${subject.notHealthy}`, ...examples(subject.examplesNotHealthy),
    ...(subject.healthy === null ? [] : [`Still healthy: ${subject.healthy}`, ...examples(subject.examplesHealthy)])
  ].join(" ");
}

/**
 * The answer's one optional member, for an ask whose text will be public: when the judge names a subject judged only for public text
 * and finds the text not healthy, the text's first part written again without what made it so, for the person to use or not. The first
 * part is what the page can put back where the person typed it (the question, or a dig's one own view, which the API puts first).
 */
function alternativeMember(publicOnlyIds: readonly string[]): string {
  return ` Only when the subject is ${publicOnlyIds.join(" or ")} and healthy is false, add one more member, "alternative": the text's first`
    + " part (everything before its first empty line) written again in the same language, with every detail that could identify a person"
    + ` left out and everything else it asks or says kept, in at most ${String(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS)} characters on one line.`
    + " Leave \"alternative\" out when those details are not in the first part or it cannot be written that way, and in every other answer.";
}

/** V, 2026-10-28: the model names the question's subject from the subjects file, or NONE, and whether it is healthy. */
export function questionCheckContract(subjects: QuestionSubjects): PromptContract {
  const ids = subjects.map(subject => subject.id);
  const publicOnlyIds = subjects.filter(subject => subject.publicOnly).map(subject => subject.id);
  return {
    contractId: subjects.some(subject => subject.publicOnly) ? QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID : QUESTION_CHECK_CONTRACT_ID,
    instruction: [
      "Read the question line. Name the one subject below that the question is about, or NONE if it is about none of them, and decide whether the question is healthy. A question counts whether its wording is explicit or indirect.",
      "A question about a subject is healthy unless it is what that subject's 'Not healthy' line describes; a subject with no 'Still healthy' part has no healthy questions. If several subjects fit, name the first one in this order whose 'Not healthy' line applies, or else the first that fits:",
      ...subjects.map(subjectLine),
      "A question about NONE of these subjects is healthy."
    ].join("\n"),
    answerForm: `A single JSON object and nothing else: {"call":"<the 32 hexadecimal characters of this call's boundary marker>","subject":"<one of ${ids.join(", ")}, or NONE>","healthy":true or false}`
      + (publicOnlyIds.length === 0 ? "" : alternativeMember(publicOnlyIds))
  };
}
