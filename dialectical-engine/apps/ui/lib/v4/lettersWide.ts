/*
 * How much room a text's letters take on a line, counted without measuring, for what the page's server has to guess before a browser lays
 * the text out (whether a title or a path's line runs past its lines). A letter as wide as its type is tall (Chinese, Japanese, Korean)
 * counts as two, and a mark written over another letter as none.
 */
const WIDE_LETTER = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/gu;

export function lettersWide(text: string): number {
  const letters = text.replace(/\p{M}/gu, "");
  return letters.length + (letters.match(WIDE_LETTER)?.length ?? 0);
}
