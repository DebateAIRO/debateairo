import { digResultOf, isDecisiveFate, type DigResult, type DigStillOpen, type StoryFate } from "@debateai/contract";

/** A path's text as the climb compares it: its line, its summary (none on a story's line) and its fate. */
export type PathChangeText = Readonly<{ line: string; summary: string | null; fate: StoryFate }>;

/** How much of a text's words must differ for a rewrite to count as a real change (a rewording of a word or two does not). */
const PATH_TEXT_CHANGE_SHARE = 0.2;

const WORD_SEGMENTER = new Intl.Segmenter("und", { granularity: "word" });
function wordsOf(text: string): readonly string[] {
  const words: string[] = [];
  for (const segment of WORD_SEGMENTER.segment(text.normalize("NFKC").toLocaleLowerCase("und"))) {
    if (segment.isWordLike === true) words.push(segment.segment);
  }
  return words;
}
/** The share of words that differ, 0 (the same words, whatever the order) to 1 (none in common). */
function differingShare(left: readonly string[], right: readonly string[]): number {
  if (left.length === 0 && right.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const word of left) counts.set(word, (counts.get(word) ?? 0) + 1);
  let common = 0;
  for (const word of right) {
    const held = counts.get(word) ?? 0;
    if (held > 0) { counts.set(word, held - 1); common += 1; }
  }
  return 1 - (2 * common) / (left.length + right.length);
}
const figuresOf = (words: readonly string[]): ReadonlySet<string> => new Set(words.filter((word) => /\p{Nd}/u.test(word)));
function textMoved(before: string, after: string): boolean {
  const [was, now] = [wordsOf(before), wordsOf(after)];
  const [figuresWere, figuresNow] = [figuresOf(was), figuresOf(now)];
  if (figuresWere.size !== figuresNow.size || [...figuresWere].some((figure) => !figuresNow.has(figure))) return true;
  return differingShare(was, now) >= PATH_TEXT_CHANGE_SHARE;
}

/**
 * "REALLY CHANGED", decided by code, the same on every run: the fate moved; or a figure in the line or the summary appeared or went; or at
 * least PATH_TEXT_CHANGE_SHARE of the line's words or the summary's differ. A path with no summary yet (a story's line, a dig's own line)
 * is compared on its line and fate. Any language: words are the host's own word breaks, a text with no spaces included.
 */
export function pathReallyChanged(before: PathChangeText, after: Readonly<{ line: string; summary: string; fate: StoryFate }>): boolean {
  if (before.fate !== after.fate) return true;
  if (textMoved(before.line, after.line)) return true;
  return before.summary !== null && textMoved(before.summary, after.summary);
}

/**
 * Whether a level's row changed its path: always when the path was not there before (`newPath`, a path a dig adds from a card under the
 * main question: its first text is the change, whatever it says), so the climb and the main answer go on; otherwise `pathReallyChanged`.
 */
export function levelReallyChanged(before: PathChangeText & Readonly<{ newPath?: true }>, after: Readonly<{ line: string; summary: string; fate: StoryFate }>): boolean {
  return before.newPath === true || pathReallyChanged(before, after);
}

/** A text's distinct words, once each, in order: the same words said twice are no new words. */
const distinctWords = (text: string): string => [...new Set(wordsOf(text))].join(" ");

/**
 * Whether a path a dig made from a card really changed: code's own measure (`textMoved`: a figure that appeared or went, or a fifth of the
 * words) of its line and summary against the card's words, or a fate that decides it (HELD_UP or FELL). The words are compared once each:
 * a line and a summary that both say the card again bring no new words, so a path that only says the card again did not change, however
 * long it is.
 */
export function newPathReallyChanged(cardText: string, after: Readonly<{ line: string; summary: string | null; fate: StoryFate }>): boolean {
  return isDecisiveFate(after.fate) || textMoved(distinctWords(cardText), distinctWords(after.summary === null ? after.line : `${after.line} ${after.summary}`));
}

/**
 * A dig's own rewrite's result word (the contract's `digResultOf`, the one rule): what the writer said it settled and left open (as code
 * kept them), and code's "really changed": for a path a dig made from a card (`newPath`), measured against the card's words (`before.line`).
 */
export function resultOfRewrite(before: PathChangeText & Readonly<{ newPath?: true }>,
  after: Readonly<{ line: string; summary: string; fate: StoryFate; settled?: string | undefined; still_open?: DigStillOpen | null | undefined }>): DigResult {
  const isNew = before.newPath === true;
  return digResultOf({ settled: after.settled ?? null, stillOpen: after.still_open ?? null,
    reallyChanged: isNew ? newPathReallyChanged(before.line, after) : pathReallyChanged(before, after),
    newPathDecided: isNew && isDecisiveFate(after.fate) });
}
