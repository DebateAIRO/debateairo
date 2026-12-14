/*
 * V 2026-12-09 (canvas "C. Focus: ring, knots and peek"): the answer is not shown all at once. A long paragraph shows its first
 * sentence; the rest opens when the reader presses it. This file holds the two rules that need no page: where a paragraph is cut,
 * and how far the page follows a paragraph that opens low in the window.
 *
 * The cut is made by plain rules, the same on the server and in the browser (the browser's own sentence finder answers
 * differently from one browser to the next, and a page drawn twice must come out the same twice). The rules are careful on one
 * side only: a cut that is missed joins two sentences, which costs nothing; a wrong cut would show half a sentence as the teaser.
 */

/** A paragraph cut for its teaser. `first` and the parts of `rest`, put together in order, are the paragraph to the letter. */
export type Teaser = Readonly<{ first: string; rest: readonly string[] }>;

/** The most marks drawn for what is inside (knots, arcs of the ring): a longer rest is kept whole, in this many parts. */
export const TEASER_MARKS_MAX = 4;
/** The least a teaser may be: a shorter first sentence takes the next one with it (a stub, or an abbreviation that cut it short). */
const FIRST_MIN = 20;
/** The least worth hiding: about a line. A shorter rest stays in view, and the paragraph is not cut. */
const REST_MIN = 80;

const CLOSERS = String.raw`)\]"'”’»›」』）`;
/**
 * The end of a sentence, with the space after it: a Latin-style stop and a space (group 1: the stop); a Chinese or Japanese stop,
 * with or without a space; an Arabic question mark, an Urdu stop or a Hindi danda and a space.
 */
const ENDS = new RegExp(String.raw`([.!?…‽]+)[${CLOSERS}]*\s+|[。！？｡]+[${CLOSERS}]*\s*|[؟۔।॥]+[${CLOSERS}]*\s+`, "gu");
/** What a new sentence may begin with after a Latin-style stop: a capital, a letter of a script with no capitals, a number, an opening mark. */
const STARTS = /^[\p{Lu}\p{Lt}\p{Lo}\p{N}"'“„‘«‹([¿¡]/u;
const WORD_BEFORE = /(\p{L}+|\p{N}+)$/u;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/** How much room a text takes, in Latin letters: a Chinese, Japanese or Korean sign counts as two. */
function width(text: string): number {
  const clean = text.trim();
  return clean.length + (clean.match(WIDE)?.length ?? 0);
}

/**
 * Whether a single full stop here is an abbreviation's, not a sentence's: "J. Okafor", "Dr. Smith", "art. 5", "nr. 3", "am 5. Dezember".
 * A short capitalised word before the stop is taken for a title ("Dr", "Prof", "Dna"); when it was a name ("Rome."), two sentences
 * stay together, which costs nothing.
 */
function abbreviation(before: string, next: string): boolean {
  const word = WORD_BEFORE.exec(before)?.[1];
  if (word === undefined) return false;
  if (/^\p{N}/u.test(word)) return word.length <= 2;
  if (word.length === 1 || /^\p{Lu}\p{Ll}{1,3}$/u.test(word)) return true;
  const small = word === word.toLowerCase() && word !== word.toUpperCase();
  return /^\p{N}/u.test(next) && small && word.length <= 5;
}

/** The paragraph's sentences, each with the space that follows it. Put together they are the paragraph. */
function sentencesOf(paragraph: string): string[] {
  const sentences: string[] = [];
  let from = 0;
  for (const found of paragraph.matchAll(ENDS)) {
    const end = found.index + found[0].length;
    if (end >= paragraph.length) break;
    const stop = found[1];
    if (stop !== undefined) {
      if (!STARTS.test(paragraph.slice(end))) continue;
      const bare = stop === "." && found[0].trimEnd() === ".";
      if (bare && abbreviation(paragraph.slice(0, found.index), paragraph.slice(end))) continue;
    }
    sentences.push(paragraph.slice(from, end));
    from = end;
  }
  sentences.push(paragraph.slice(from));
  return sentences;
}

/** `items` in at most `most` parts, in order, as even as they come, the longer parts first. */
function inParts(items: readonly string[], most: number): string[] {
  const count = Math.min(items.length, most);
  const each = Math.floor(items.length / count);
  const longer = items.length % count;
  const parts: string[] = [];
  let at = 0;
  for (let part = 0; part < count; part += 1) {
    const size = each + (part < longer ? 1 : 0);
    parts.push(items.slice(at, at + size).join(""));
    at += size;
  }
  return parts;
}

/**
 * The paragraph cut for its teaser; null when it stays whole (one sentence, or too little to hide). `marks`: how many parts the rest may
 * take (a point keeps one of the four marks for what is listed under its words).
 */
export function teaserOf(paragraph: string, marks: number = TEASER_MARKS_MAX): Teaser | null {
  const sentences = sentencesOf(paragraph);
  let first = sentences[0] ?? "";
  let taken = 1;
  while (taken < sentences.length && width(first) < FIRST_MIN) {
    first += sentences[taken]!;
    taken += 1;
  }
  const rest = sentences.slice(taken);
  if (rest.length === 0 || width(rest.join("")) < REST_MIN) return null;
  return { first, rest: inParts(rest, Math.max(1, Math.min(marks, TEASER_MARKS_MAX))) };
}

/**
 * V 2026-12-10: a panel's heading that is a whole answer (a path's line with no short label of its own) is not set all in heading
 * type. Its first sentence is the heading; the rest stands under it in paragraphs, which the page draws as teasers.
 */
export type HeadingCut = Readonly<{ first: string; paragraphs: readonly string[] }>;

/** The most a heading may hold and stay whole: a few sentences, a few lines (the answer card's own rule for its headline). */
const HEADING_SENTENCES_MAX = 3;
const HEADING_WIDTH_MAX = 320;
/** How many sentences make one paragraph of a text that came with no paragraphs of its own. */
const PARAGRAPH_SENTENCES = 3;

/**
 * A long heading cut: its first sentence, and the rest in paragraphs. The text's own paragraphs (a blank line) are kept; a
 * paragraph of many sentences is cut into even ones of about three. Null when the heading stays whole (short, or one sentence).
 * The words are the text's own, in order; only the space between two pieces is dropped.
 */
export function headingCutOf(text: string): HeadingCut | null {
  const blocks = text.split(/\n\s*\n/u).map((block) => block.replace(/\s+/gu, " ").trim()).filter((block) => block.length > 0);
  const sentences = blocks.map((block) => sentencesOf(block));
  const count = sentences.reduce((sum, block) => sum + block.length, 0);
  if (count < 2 || (count <= HEADING_SENTENCES_MAX && width(blocks.join(" ")) <= HEADING_WIDTH_MAX)) return null;
  const opening = sentences[0] ?? [];
  let first = opening[0] ?? "";
  let taken = 1;
  while (taken < opening.length && width(first) < FIRST_MIN) {
    first += opening[taken]!;
    taken += 1;
  }
  const paragraphs = [opening.slice(taken), ...sentences.slice(1)]
    .filter((block) => block.length > 0)
    .flatMap((block) => inParts(block, Math.ceil(block.length / PARAGRAPH_SENTENCES)).map((paragraph) => paragraph.trim()));
  return paragraphs.length === 0 ? null : { first: first.trim(), paragraphs };
}

/** A box's top and bottom edges, in the window's own pixels. */
export type Edges = Readonly<{ top: number; bottom: number }>;

/**
 * How far to scroll (down when above zero) so a paragraph that is opening stays in view: by what hangs under the view's bottom
 * edge, and never so far that its first sentence leaves the top. Zero when it fits. Below zero when its top went above the view
 * (the paragraph above it folded as this one opened).
 */
export function followShift(box: Edges, view: Edges, margin: number): number {
  const under = box.bottom + margin - view.bottom;
  const room = box.top - margin - view.top;
  if (under > 0) return Math.min(under, Math.max(0, room));
  return room < 0 ? room : 0;
}
