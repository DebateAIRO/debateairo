/**
 * Code's checks of the texts that say what a dig gave back ("What this dig settled", "Still open", "What moved"), shared by the dig's own
 * rewrite (path-rewrite.ts) and the main-answer update (investigation-report.ts). Every one of them is best-effort: a text that breaks a
 * rule here is left out of what is stored, and never costs the rewrite or the answer it came with.
 */

/** The fewest words a text must have for a near-copy to count, as the short answer's repeat check counts them; shorter ones count only when the same. */
export const DUG_POINT_REPEAT_MIN_WORDS = 6 as const;
/**
 * A near-copy shares at least this share of the longer text's words (counted with repeats) with the other: a paraphrase that swaps a word or
 * three of a twelve-word point still shares three quarters of it.
 */
export const DUG_POINT_SHARED_SHARE = 0.7 as const;
/**
 * ...and the shorter text has at least this share of the longer one's words: a narrower point that quotes the whole dug point and adds what
 * narrows it ("Whether <the point> holds for the army") is longer by more than a fifth, and is allowed.
 */
export const DUG_POINT_LENGTH_SHARE = 0.8 as const;

const wordsOf = (text: string): readonly string[] => text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter((word) => word !== "");

/**
 * The sentences of a text in the debate's language (`languageCode`, ISO 639-1; absent: the host's rules), by the host's own sentence breaks,
 * so "art. 5" or "U.S. troops" is one sentence. A text with no full stop at its end is one sentence.
 */
export function sentencesOf(text: string, languageCode?: string): readonly string[] {
  const trimmed = text.trim();
  if (trimmed === "") return [];
  let segmenter: Intl.Segmenter;
  try {
    segmenter = new Intl.Segmenter(languageCode ?? "und", { granularity: "sentence" });
  } catch {
    segmenter = new Intl.Segmenter("und", { granularity: "sentence" });
  }
  return [...segmenter.segment(trimmed)].map((part) => part.segment.trim()).filter((sentence) => sentence !== "");
}

/**
 * Whether a text is a near-copy of the dug point (case and punctuation aside): the same words; or, when both have at least
 * DUG_POINT_REPEAT_MIN_WORDS words, most words shared (DUG_POINT_SHARED_SHARE of the longer) AND of about the same length
 * (DUG_POINT_LENGTH_SHARE). Only a near-copy is refused: whether a point is truly narrower is the second AI's judgement, not code's.
 */
export function restatesTheDugPoint(text: string, point: string): boolean {
  const [own, dug] = [wordsOf(text), wordsOf(point)];
  if (own.length === 0 || dug.length === 0) return false;
  if (own.join(" ") === dug.join(" ")) return true;
  const [shorter, longer] = own.length <= dug.length ? [own, dug] : [dug, own];
  if (shorter.length < DUG_POINT_REPEAT_MIN_WORDS || shorter.length / longer.length < DUG_POINT_LENGTH_SHARE) return false;
  const counts = new Map<string, number>();
  for (const word of longer) counts.set(word, (counts.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of shorter) {
    const held = counts.get(word) ?? 0;
    if (held > 0) { counts.set(word, held - 1); shared += 1; }
  }
  return shared / longer.length >= DUG_POINT_SHARED_SHARE;
}
