/*
 * The person's own words in a question_line, in a file of its own: the bar at the foot of every page (V4RunDock, UX review
 * finding 24) shows them, and askText.ts reads values of the contract that every page must not download
 * (tests/architecture/every-page-scripts.test.ts).
 */

/** The first blank line: what the person wrote comes before it, the added lines after it. */
export const BLANK_LINE = /\n[^\S\n]*\n/;

/**
 * The person's own words in a question_line: the text before the first blank line, trimmed (the whole trimmed text when
 * there is none). Fix wave 1: every V4 title shows this, never the added sentences.
 */
export function ownWords(questionLine: string): string {
  const text = questionLine.trim();
  const at = text.search(BLANK_LINE);
  return at === -1 ? text : text.slice(0, at).trim();
}
