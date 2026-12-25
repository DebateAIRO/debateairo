import { digResultOf, isDecisiveFate, type DigResult, type DigStillOpen, type PathSettles, type StoryFate } from "@debateai/contract";
import { itemForm, namesItem, sameNameAndAmounts, saidAgain, textWordsOf } from "./end-game-checks.js";
import { isPutBack, settledItemForm } from "./path-rewrite-material.js";

/**
 * A path's text as the climb compares it: its line, its summary (none on a story's line), its fate, and what it settles item by item, when the
 * rewrite was asked in items (null: it settled nothing).
 */
export type PathChangeText = Readonly<{ line: string; summary: string | null; fate: StoryFate; settles?: PathSettles | null }>;
/** The same of a rewrite just written. */
export type PathTextAfter = Readonly<{ line: string; summary: string; fate: StoryFate; settles?: PathSettles }>;

/** How much of a text's words must differ for a rewrite to count as a real change (a rewording of a word or two does not). */
const PATH_TEXT_CHANGE_SHARE = 0.2;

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
  const [was, now] = [textWordsOf(before), textWordsOf(after)];
  const [figuresWere, figuresNow] = [figuresOf(was), figuresOf(now)];
  if (figuresWere.size !== figuresNow.size || [...figuresWere].some((figure) => !figuresNow.has(figure))) return true;
  return differingShare(was, now) >= PATH_TEXT_CHANGE_SHARE;
}

type Settled = PathSettles["items"][number];
/**
 * Whether what a path settles changed: an item came, went, or differs in its text, its dispute or its other side. No change: the order; an item
 * code put back as disputed (`isPutBack`), and beside as many of those as there are, a new item that rests on nothing, which may be the same one
 * in other words; an item under the same name with the same amounts, written a little differently, that names no point it did not rest on; one that
 * went with no reason given, where one came that may be it said again (`saidAgain`): code lets an item go without a reason only to one that took its
 * place. An item refused, or replaced by one on a point of the dig, is a change the dig made.
 */
export function settlesChanged(before: PathSettles | null, after: PathSettles): boolean {
  const gone = [...before?.items ?? []];
  const without = (items: readonly Settled[], same: (earlier: Settled, one: Settled) => boolean): readonly Settled[] => items.filter((one) => {
    const at = gone.findIndex((earlier) => same(earlier, one));
    if (at !== -1) gone.splice(at, 1);
    return at === -1;
  });
  const other = without(after.items, (earlier, one) => settledItemForm(earlier) === settledItemForm(one));
  const notPutBack = without(other, isPutBack);
  const come = without(notPutBack, (earlier, one) => earlier.disputed === one.disputed && itemForm(earlier.other ?? "") === itemForm(one.other ?? "")
    && sameNameAndAmounts(earlier.item, one.item) && one.rests_on.every((id) => earlier.rests_on.includes(id)));
  const refused = (one: Settled): boolean => after.not_taken.some((refusal) => namesItem(refusal.what, one.item));
  const added = without(come, (earlier, one) => !refused(earlier) && saidAgain(earlier, one));
  return gone.length > 0 || added.some((one) => one.rests_on.length > 0) || added.length > other.length - notPutBack.length;
}

/**
 * "REALLY CHANGED", decided by code, the same on every run: the fate moved; or a figure in the line or the summary appeared or went; or at
 * least PATH_TEXT_CHANGE_SHARE of the line's words or the summary's differ. A path with no summary yet (a story's line, a dig's own line)
 * is compared on its line and fate. And, where both sides say what the path settles, an item that changed (`settlesChanged`). Any language: words are the host's own word breaks, a text with no spaces included.
 */
export function pathReallyChanged(before: PathChangeText, after: PathTextAfter): boolean {
  if (before.fate !== after.fate) return true;
  if (before.settles !== undefined && after.settles !== undefined && settlesChanged(before.settles, after.settles)) return true;
  if (textMoved(before.line, after.line)) return true;
  return before.summary !== null && textMoved(before.summary, after.summary);
}

/**
 * Whether a level's row changed its path: always when the path was not there before (`newPath`, a path a dig adds from a card under the
 * main question: its first text is the change, whatever it says), so the climb and the main answer go on; otherwise `pathReallyChanged`.
 */
export function levelReallyChanged(before: PathChangeText & Readonly<{ newPath?: true }>, after: PathTextAfter): boolean {
  return before.newPath === true || pathReallyChanged(before, after);
}

/** A text's distinct words, once each, in order: the same words said twice are no new words. */
const distinctWords = (text: string): string => [...new Set(textWordsOf(text))].join(" ");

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
  after: PathTextAfter & Readonly<{ settled?: string | undefined; still_open?: DigStillOpen | null | undefined }>): DigResult {
  const isNew = before.newPath === true;
  return digResultOf({ settled: after.settled ?? null, stillOpen: after.still_open ?? null,
    reallyChanged: isNew ? newPathReallyChanged(before.line, after) : pathReallyChanged(before, after),
    newPathDecided: isNew && isDecisiveFate(after.fate) });
}
