/**
 * Code's checks of the texts that say what a dig gave back ("What this dig settled", "Still open"), shared by the dig's own rewrite
 * (path-rewrite.ts) and the main-answer update that writes them for a dig that added a path (investigation-report.ts).
 */

/** The fewest words a sentence must have for its repeat to count, as the short answer's repeat check counts them. */
export const DUG_POINT_REPEAT_MIN_WORDS = 6 as const;

const SENTENCE_END = /(?<=[.!?…。！？])\s+/u;
const wordsOf = (text: string): string => text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The sentences of a text: each ends in a full stop, a question or an exclamation mark; what is left at the end is one more. */
export function sentencesOf(text: string): readonly string[] {
  return text.trim() === "" ? [] : text.trim().split(SENTENCE_END).filter((sentence) => sentence.trim() !== "");
}

/**
 * Whether a text says the dug point again, read as the short answer's repeat check reads a repeat (case and punctuation aside): the
 * same words; or the whole point, when it has at least DUG_POINT_REPEAT_MIN_WORDS words, found word for word inside the text; or one of
 * the text's sentences of at least that many words found word for word inside the point. A short "No." may say what the point says; a
 * sentence copied from it may not.
 */
export function restatesTheDugPoint(text: string, point: string): boolean {
  const [own, dug] = [wordsOf(text), wordsOf(point)];
  if (own === "" || dug === "") return false;
  if (own === dug) return true;
  const long = (words: string): boolean => words.split(" ").length >= DUG_POINT_REPEAT_MIN_WORDS;
  if (long(dug) && ` ${own} `.includes(` ${dug} `)) return true;
  return sentencesOf(text).map(wordsOf).some((sentence) => long(sentence) && ` ${dug} `.includes(` ${sentence} `));
}
