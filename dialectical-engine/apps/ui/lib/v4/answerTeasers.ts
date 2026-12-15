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
 * The Greek question mark: written as a semicolon, and read as one only where it follows a Greek letter in text written in Greek
 * (inGreek). In other writing a Greek letter is a symbol ("the value of μ; then we compare it") and the mark after it a semicolon.
 */
const GREEK_ASKS = String.raw`\p{Script=Greek}[;\u037E]`;
/**
 * The end of a sentence, with the space after it: a Latin-style stop and a space (group 1: the stop); a Chinese or Japanese stop,
 * with or without a space; an Arabic question mark, an Urdu stop or a Hindi danda and a space; a Greek question mark and a space
 * (group 2; the match then begins at the letter before it, which changes nothing: only its end is read).
 */
const ENDS = new RegExp(
  String.raw`([.!?…‽]+)[${CLOSERS}]*\s+|[。！？｡]+[${CLOSERS}]*\s*|[؟۔।॥]+[${CLOSERS}]*\s+|(${GREEK_ASKS}+)[${CLOSERS}]*\s+`,
  "gu"
);
/** What a new sentence may begin with after a Latin-style stop: a capital, a letter of a script with no capitals, a number, an opening mark. */
const STARTS = /^[\p{Lu}\p{Lt}\p{Lo}\p{N}"'“„‘«‹([¿¡]/u;
const WORD_BEFORE = /(\p{L}+|\p{N}+)$/u;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/**
 * Whether a text is written in Greek: more than half of its letters are Greek. The whole text is counted, not the sentence
 * around the mark: a short stretch ("α, β, γ; then ...") can be all Greek letters in text that is not Greek, and a cut that is
 * missed costs nothing while a wrong one shows half a sentence.
 */
function inGreek(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const greek = text.match(/(?=\p{L})\p{Script=Greek}/gu)?.length ?? 0;
  return greek * 2 > letters;
}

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
  const greek = inGreek(paragraph);
  let from = 0;
  for (const found of paragraph.matchAll(ENDS)) {
    const end = found.index + found[0].length;
    if (end >= paragraph.length) break;
    if (found[2] !== undefined && !greek) continue;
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

/**
 * V 2026-12-14 (UX review, finding 26; draft "B. Two lines that fade"): a long debate title is held to a few lines, the last of
 * which fades out. The lines cut it, not this rule. The rule says which of its words stand in full ink, and which stand lighter
 * behind them: `lead` is the title's own sentence, `before` and `after` are what the person wrote around it. Put together in that
 * order they are the title to the letter, typed on one line. `parts` is how many marks to draw for what stands behind.
 */
export type TitleInk = Readonly<{ before: string; lead: string; after: string; parts: number }>;

/** The most a title may hold and stay all in full ink. */
const TITLE_WHOLE_MAX = 110;
/** The most one sentence may hold and stay whole as the lead; a longer one is cut where the person paused. */
const TITLE_SENTENCE_MAX = 140;
/** The least a cut sentence may leave as the lead: a pause after a word or two ("Honestly, ...") is no place to cut. */
const TITLE_LEAD_MIN = 40;

/** A sentence that asks: it ends in a question mark (Latin-style, Chinese or Japanese, Arabic), with whatever closes it. */
const ASKS = new RegExp(String.raw`[?？؟‽][${CLOSERS}]*\s*$`, "u");
/** A sentence that ends in the Greek question mark: it asks only in a title written in Greek (inGreek). */
const ASKS_IN_GREEK = new RegExp(String.raw`${GREEK_ASKS}[${CLOSERS}]*\s*$`, "u");
/** Where a person pauses inside a sentence: after a comma, a semicolon or a colon; before a dash that stands between two spaces. */
const PAUSES = /[,;:،؛]\s+|[，；：、]\s*|\s+(?=[—–-]\s)/gu;

/** Where a sentence too long for a title is cut: at its last pause that leaves no more than a title's worth. -1: nowhere. */
function pauseOf(sentence: string): number {
  if (width(sentence) <= TITLE_SENTENCE_MAX) return -1;
  let at = -1;
  for (const found of sentence.matchAll(PAUSES)) {
    const end = found.index + found[0].length;
    if (width(sentence.slice(0, end)) > TITLE_WHOLE_MAX) break;
    at = end;
  }
  return at !== -1 && width(sentence.slice(0, at)) >= TITLE_LEAD_MIN ? at : -1;
}

/**
 * The words of a long title that stand in full ink; null when the title stays whole, all in full ink (short, or too little to
 * set lighter). The lead is the first sentence that asks: people often give the background first, and the background is a poor
 * title. When no sentence asks, it is the first sentence. A lead of a few letters ("Why?") takes the sentence before it.
 */
export function titleInkOf(title: string): TitleInk | null {
  const text = title.replace(/\s+/gu, " ").trim();
  if (width(text) <= TITLE_WHOLE_MAX) return null;
  const sentences = sentencesOf(text);
  const greek = inGreek(text);
  let from = Math.max(0, sentences.findIndex((sentence) => ASKS.test(sentence) || (greek && ASKS_IN_GREEK.test(sentence))));
  let to = from + 1;
  while (width(sentences.slice(from, to).join("")) < FIRST_MIN && (from > 0 || to < sentences.length)) {
    if (from > 0) from -= 1;
    else to += 1;
  }
  const before = sentences.slice(0, from).join("");
  let lead = sentences.slice(from, to).join("");
  let after = sentences.slice(to).join("");
  let parts = sentences.length - (to - from);
  const pause = to - from === 1 ? pauseOf(lead) : -1;
  if (pause !== -1) {
    after = lead.slice(pause) + after;
    lead = lead.slice(0, pause);
    parts += 1;
  }
  if (width(before) + width(after) < REST_MIN) return null;
  return { before, lead, after, parts: Math.min(parts, TEASER_MARKS_MAX) };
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
