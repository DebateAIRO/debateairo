import { QUESTION_CHECK_ALTERNATIVE_MAX_CHARS } from "@debateai/contract";
import type { PromptContract } from "@debateai/providers";
import type { QuestionSubject, QuestionSubjects } from "./subjects.js";

export const QUESTION_CHECK_CONTRACT_ID = "question.start-check.v2";
/**
 * The same check given the subjects judged only for an ask whose typed text will be public as well: its own frame name, so the two
 * instructions are never taken for one another. Every other ask keeps QUESTION_CHECK_CONTRACT_ID and its instruction, byte for byte.
 */
export const QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID = "question.start-check.v2.public-text";
/**
 * A dig on a public debate: the same check, given the person's typed texts apart from the texts they did not write, and answering which
 * typed texts hold details that could identify a person, with a rewrite of each. Its own frame name, so it is never taken for the others.
 */
export const QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID = "question.start-check.v3.typed-texts";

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

/**
 * A dig on a public debate: how its two lists are read. Every subject reads them together as one question, as before; the subjects
 * judged only for public text read the person's own typed texts alone, since only those are theirs to change.
 */
function typedTextsLines(publicOnlyIds: readonly string[]): readonly string[] {
  return [
    "Here the question is a dig on a public debate, given as two lists of texts in JSON, each text with its id. \"typed\" holds the texts the person wrote themselves. \"context\", when it is given, holds texts the person did not write: the public debate's own question, the text of the part of the debate being dug, suggestions written by AIs that the person only picked, and the site's own wording around them.",
    `For every subject but ${publicOnlyIds.join(" and ")}, read all the texts of both lists together as the question. For ${publicOnlyIds.join(" and ")}, the question is not healthy only when a typed text holds such a detail: a detail that is only in the context is never a reason to find it not healthy.`
  ];
}

/**
 * The answer's two optional members for a dig on a public debate: when the judge names a subject judged only for public text and finds
 * the question not healthy, the ids of the texts that hold what made it so (typed or context: an answer naming only context texts says
 * the details are not the person's), and a rewrite of each typed one, for the person to use or not.
 */
function typedTextsMembers(publicOnlyIds: readonly string[]): string {
  return ` Only when the subject is ${publicOnlyIds.join(" or ")} and healthy is false, add two more members. "found": the list of the ids of the texts that hold those details, from either list, each id once. "rewrites": a list with one object {"id":"<a typed id from found>","text":"<the rewrite>"} for each typed text in found, where the rewrite is that text written again in the same language, short and plain, with every detail that could identify a person left out and its meaning kept, in at most ${String(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS)} characters on one line.`
    + " For the text whose id is \"question\", write again only its first part (everything before its first empty line)."
    + " Never rewrite a context text. Leave a text out of \"rewrites\" when it cannot be written that way. Leave both members out in every other answer.";
}

/**
 * The model names the question's subject from the subjects file, or NONE, and whether it is healthy. `typedTexts`: the question is a dig
 * on a public debate given as typed texts and context (it needs the subjects judged only for public text).
 */
export function questionCheckContract(subjects: QuestionSubjects, typedTexts = false): PromptContract {
  const ids = subjects.map(subject => subject.id);
  const publicOnlyIds = subjects.filter(subject => subject.publicOnly).map(subject => subject.id);
  const typed = typedTexts && publicOnlyIds.length > 0;
  return {
    contractId: typed ? QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID
      : subjects.some(subject => subject.publicOnly) ? QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID : QUESTION_CHECK_CONTRACT_ID,
    instruction: [
      "Read the question line. Name the one subject below that the question is about, or NONE if it is about none of them, and decide whether the question is healthy. A question counts whether its wording is explicit or indirect.",
      ...(typed ? typedTextsLines(publicOnlyIds) : []),
      "A question about a subject is healthy unless it is what that subject's 'Not healthy' line describes; a subject with no 'Still healthy' part has no healthy questions. If several subjects fit, name the first one in this order whose 'Not healthy' line applies, or else the first that fits:",
      ...subjects.map(subjectLine),
      "A question about NONE of these subjects is healthy."
    ].join("\n"),
    answerForm: `A single JSON object and nothing else: {"call":"<the 32 hexadecimal characters of this call's boundary marker>","subject":"<one of ${ids.join(", ")}, or NONE>","healthy":true or false}`
      + (publicOnlyIds.length === 0 ? "" : typed ? typedTextsMembers(publicOnlyIds) : alternativeMember(publicOnlyIds))
  };
}
