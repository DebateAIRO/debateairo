import type { QuestionNotStarted } from "@debateai/contract";
import { t, type MessageCatalog } from "../i18n/translate.js";

/*
 * The question check's refusal of details that could identify a person, which it judges only in an ask whose typed text will be public
 * (a new question on the Free plan, a dig on a public debate). The judge names no detail and no place, so the words name neither: that
 * what the person wrote seems to hold such details (perhaps their own), that the debate would be public for good, that nothing was used,
 * and what they can do. When the judge offered a wording without the details, the screen shows it, marked as AI-written, with a button
 * that puts it where the person typed: nothing starts by itself and nothing of it is kept.
 */

/** The question check's subject id for it (apps/api/src/question-check/subjects.json). */
export const PERSONAL_DETAILS_SUBJECT = "PERSONAL_DETAILS";

export function isPersonalDetailsRefusal(refusal: QuestionNotStarted | "UNAVAILABLE" | null): boolean {
  return refusal !== null && refusal !== "UNAVAILABLE" && refusal.kind === PERSONAL_DETAILS_SUBJECT;
}

/**
 * The refusal screen's own lines (what was found, why it matters, that nothing was used, then what to do), for a new question or for a
 * dig; null for every other subject.
 */
export function personalDetailsLinesFor(catalog: MessageCatalog): (refusal: QuestionNotStarted, dig: boolean) => readonly string[] | null {
  return (refusal, dig) => refusal.kind !== PERSONAL_DETAILS_SUBJECT ? null : dig
    ? [t(catalog, "v4.dig.personalDetails.found"), t(catalog, "v4.dig.personalDetails.public"), t(catalog, "v4.ask.personalDetails.nothingUsed"),
      t(catalog, "v4.dig.personalDetails.takeOut")]
    : [t(catalog, "v4.ask.personalDetails.found"), t(catalog, "v4.ask.personalDetails.public"), t(catalog, "v4.ask.personalDetails.nothingUsed"),
      t(catalog, "v4.ask.personalDetails.takeOut")];
}

/** What the screen shows with an offered wording: the line before it, the AI mark's words and the button's words. */
export type PersonalDetailsAlternativeWords = Readonly<{ intro: string; mark: string; button: string }>;

/** The words around an offered wording, for a new question (the question box) or a dig (the person's own view). */
export function personalDetailsAlternativeWords(catalog: MessageCatalog, dig: boolean): PersonalDetailsAlternativeWords {
  return Object.freeze({
    intro: t(catalog, dig ? "v4.dig.personalDetails.alternativeIntro" : "v4.ask.personalDetails.alternativeIntro"),
    mark: t(catalog, "v4.ask.personalDetails.alternativeMark"),
    button: t(catalog, "v4.ask.personalDetails.useAlternative")
  });
}
