import { START_STEP_LIMITS, cutPathText } from "@debateai/kernel";
import { openPointPathOf } from "./dig-result.js";

/**
 * An open question of a debate as a pick of a dig: what would change the answer ("w"), an objection ("o:<n>"), a point still argued
 * ("p:<point>") and a narrower point a dig left open ("open:<path>"). The page sends what this gives and the server compares with what
 * this gives for its own text, so the two never differ in how an open question is named or cut.
 */
export type OpenQuestionPick = Readonly<{ kind: "HELPS_MAIN_QUESTION"; suggestion_id: string; place: string; text: string }>;

const OBJECTION_PLACE = /^o:\d{1,6}$/u;
const POINT_PLACE = /^p:[\x21\x23-\x5b\x5d-\x7e]{1,150}$/u;
const NOT_IN_AN_ID = /[^A-Za-z0-9_-]/gu;
/** The longest suggestion id a pick may carry. */
const PICK_ID_MAX_CHARS = 64;

const isOpenQuestionPlace = (place: string): boolean =>
  place === "w" || OBJECTION_PLACE.test(place) || POINT_PLACE.test(place) || openPointPathOf(place) !== null;

/**
 * The pick for the open question at `place` with the words `text`; null when the place names no open question, its id would be too long
 * for a pick, or it has no words. The id is the place with every sign an id may not hold written "-". The words are cut to a path's
 * question, since each pick of a dig may become a path.
 */
export function openQuestionPickOf(question: Readonly<{ place: string; text: string }>): OpenQuestionPick | null {
  const words = question.text.trim();
  if (words.length === 0 || !isOpenQuestionPlace(question.place)) return null;
  const id = question.place.replace(NOT_IN_AN_ID, "-");
  if (id.length > PICK_ID_MAX_CHARS) return null;
  return Object.freeze({ kind: "HELPS_MAIN_QUESTION", suggestion_id: id, place: question.place, text: cutPathText(words, START_STEP_LIMITS.pathQuestionMaxChars) });
}
