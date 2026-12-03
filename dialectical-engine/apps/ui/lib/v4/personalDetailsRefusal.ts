import type { QuestionNotStarted } from "@debateai/contract";
import { t, type MessageCatalog } from "../i18n/translate.js";

/*
 * The question check's refusal of personal details of a private person, which it judges only in an ask whose typed text will be public
 * (a new question on the Free plan, a dig on a public debate). The judge names no kind and no place, so the words name neither: that the
 * question seems to hold such details, that what is typed there goes public, and that the person can take them out and start again.
 */

/** The question check's subject id for it (apps/api/src/question-check/subjects.json). */
export const PERSONAL_DETAILS_SUBJECT = "PERSONAL_DETAILS";

export function isPersonalDetailsRefusal(refusal: QuestionNotStarted | "UNAVAILABLE" | null): boolean {
  return refusal !== null && refusal !== "UNAVAILABLE" && refusal.kind === PERSONAL_DETAILS_SUBJECT;
}

/** The refusal screen's own lines for a new question (what was found, then what to do); null for every other subject. */
export function personalDetailsLinesFor(catalog: MessageCatalog): (refusal: QuestionNotStarted) => readonly string[] | null {
  return (refusal) => refusal.kind !== PERSONAL_DETAILS_SUBJECT ? null
    : [t(catalog, "v4.ask.personalDetails.found"), t(catalog, "v4.ask.personalDetails.public")];
}

/** A dig's line, said where a dig's refusals are said: what it adds to a public debate is public too. */
export function personalDetailsDigLine(catalog: MessageCatalog): string {
  return t(catalog, "v4.dig.personalDetails");
}
