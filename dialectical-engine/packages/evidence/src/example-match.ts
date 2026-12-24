import { findVerbatim } from "./verbatim.js";

/**
 * A COMPLETE EXAMPLE, FOUND ON ITS PAGE (the end game, stage 2, Task 27).
 *
 * Plain words: the AIs that read web pages copy each complete example of what the person asked for, whole. A recipe often stands in a
 * table or a list, and the copy comes back without its bars and dashes, so the word-for-word check (verbatim.ts) does not find it. This
 * second check cuts both texts into tokens and asks that the example's tokens are ONE unbroken run of the page's.
 *
 * - Ignored between tokens: white space, `|`, the rules of a table (`---`, `:--:`), the signs that open a line (`#`, `-`, `*`, `•`, `>`
 *   and a checkbox, each followed by a space), and the emphasis signs `*` and `_`. A soft hyphen or zero-width sign is not there at all,
 *   so the halves it stands between are one word. Everything else counts, digits and marks included, in the one normal form (NFC).
 * - An amount is never changed: tokens parted on the page are never read as one (`1 | 80 g` is not `180 g`), and one is never read as two.
 *   Only between two characters of a script written without spaces is a missing space no difference. An emphasis sign between two
 *   letters or digits (`1*80`) may be the text's own, so there it counts.
 * - A find holds whole words and whole amounts: it never begins or ends inside a word (`Salt 2 t` in `Salt 2 tbsp`), and never between two
 *   numbers side by side in one line and cell, for they may be one amount written with a space (`500 g` in `1 500 g`, `500` in `R1 500`).
 *   It never holds one end of a range alone (`15 minutes` in `10 – 15 minutes`).
 * - What is handed back is always the page's own words at that place, never the AI's copy.
 */

export const EXAMPLE_LIMITS = Object.freeze({
  /** The longest example kept, in bytes of the page's own words (UTF-8). */
  maxBytes: 40_000,
  /** How many examples one path keeps. */
  perPath: 3,
  /** The most characters between two tokens of one run, a table's rules not counted: more is a break. */
  gapMaxChars: 200
});

export type ExampleFound = Readonly<{ kind: "FOUND"; text: string }> | Readonly<{ kind: "NOT_READ"; why: "NOT_ON_PAGE" | "TOO_LONG" }>;

const NOT_ON_PAGE = Object.freeze({ kind: "NOT_READ", why: "NOT_ON_PAGE" } as const);
const TOO_LONG = Object.freeze({ kind: "NOT_READ", why: "TOO_LONG" } as const);

/* ----------------------------------------------------------------- the characters */

const LINE_END = /\r\n|[\n\r\u0085\u2028\u2029]/gu;
/** Unicode's white space, which does not hold U+FEFF (JavaScript's `\s` does). */
const SPACE = /\p{White_Space}/u;
/** The soft hyphen and the zero-width signs. */
const UNSEEN = /[\u00AD\u200B\u2060\uFEFF]/u;
const EMPHASIS = /[*_]/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}\p{M}]/u;
const MARK = /\p{M}/u;
/** Han, kana (with its long-vowel sign), Thai, Lao, Khmer and Myanmar: written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30FC\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** The Unicode tag characters and the two direction overrides: a passage that holds one can read otherwise than it is written. */
const UNSAFE = /[\u{E0000}-\u{E007F}\u202D\u202E]/u;

/** What opens a line: quote signs, then one heading or list sign, then one checkbox, each followed by a space. */
const LINE_OPENING = new RegExp([
  "^[\\p{White_Space}\\u00AD\\u200B\\u2060\\uFEFF]*",
  "(?:>(?=\\p{White_Space}|$)\\p{White_Space}*)*",
  "(?:(?:#{1,6}|[-*•])(?=\\p{White_Space}|$)\\p{White_Space}*)?",
  "(?:(?:\\[[ xX]\\]|[☐☑☒▢])(?=\\p{White_Space}|$))?"
].join(""), "u");
/** A cell of a table's rule; in a line that also holds other cells, only the forms no row would write as its content. */
const RULE_CELL = /^\p{White_Space}*:?-+:?\p{White_Space}*$/u;
const PLAIN_RULE_CELL = /^\p{White_Space}*(?::-+:?|-+:|-{3,})\p{White_Space}*$/u;

/* ----------------------------------------------------------------- the tokens */

/** Per character of a text: read as it is, passed over, or passed over and not counted in a gap (a table's rules). */
const READ = 0;
const PASSED = 1;
const RULE = 2;

/** The parts of a text that are a line's opening signs or a table's rules. */
function passedOver(text: string): Uint8Array {
  const passed = new Uint8Array(text.length);
  const line = (start: number, end: number): void => {
    const words = text.slice(start, end);
    const cells = words.split("|");
    const onlyRules = cells.every((cell) => cell.trim() === "" || RULE_CELL.test(cell));
    if (onlyRules && cells.some((cell) => (cells.length > 1 ? RULE_CELL : PLAIN_RULE_CELL).test(cell))) {
      passed.fill(RULE, start, end);
      return;
    }
    passed.fill(PASSED, start, start + LINE_OPENING.exec(words)![0].length);
    // A page that lost its line breaks: a rule's cell stands between two bars.
    let at = start;
    cells.forEach((cell, index) => {
      if (index > 0 && index < cells.length - 1 && PLAIN_RULE_CELL.test(cell)) passed.fill(RULE, at, at + cell.length);
      at += cell.length + 1;
    });
  };
  let start = 0;
  for (const end of text.matchAll(LINE_END)) {
    line(start, end.index);
    start = end.index + end[0].length;
  }
  line(start, text.length);
  return passed;
}

/** A token, and its place in the text; `far` when more than `gapMaxChars` stand between it and the token before. */
type Token = Readonly<{ text: string; start: number; end: number; far: boolean }>;

/** The token being read: its characters so far, its place, and its last letter, digit or sign. */
type OpenToken = Readonly<{ words: string; start: number; end: number; last: string }>;

function tokensOf(text: string): readonly Token[] {
  const passed = passedOver(text);
  const tokens: Token[] = [];
  let open = null as OpenToken | null;
  /** The emphasis signs met since the open token's last character: kept only between two letters or digits. */
  let held = "";
  /** How many characters of a table's rules were passed, in all and up to the token before. */
  let rules = 0;
  let before = null as Readonly<{ end: number; rules: number }> | null;
  const close = (): void => {
    if (open !== null) {
      const far = before !== null && open.start - before.end - (rules - before.rules) > EXAMPLE_LIMITS.gapMaxChars;
      tokens.push(Object.freeze({ text: open.words.normalize("NFC"), start: open.start, end: open.end, far }));
      before = { end: open.end, rules };
    }
    open = null;
    held = "";
  };
  for (let at = 0; at < text.length;) {
    const character = String.fromCodePoint(text.codePointAt(at)!);
    const end = at + character.length;
    if (passed[at] !== READ || character === "|" || SPACE.test(character)) {
      close();
      if (passed[at] === RULE) rules += character.length;
    } else if (EMPHASIS.test(character)) {
      held += character;
    } else if (!UNSEEN.test(character)) {
      const was = open;
      const bothUnspaced = was !== null && UNSPACED.test(was.last) && UNSPACED.test(character);
      const signs = was !== null && !bothUnspaced && LETTER_OR_DIGIT.test(was.last) && LETTER_OR_DIGIT.test(character) ? held : "";
      // Two characters of a script without spaces are two tokens, so a space between them makes no difference. A mark stays with its letter.
      if (was === null || at - was.end > EXAMPLE_LIMITS.gapMaxChars || (bothUnspaced && !MARK.test(character))) {
        close();
        open = { words: character, start: at, end, last: character };
      } else {
        open = { words: was.words + signs + character, start: was.start, end, last: MARK.test(character) ? was.last : character };
      }
      held = "";
    }
    at = end;
  }
  close();
  return Object.freeze(tokens);
}

/**
 * Where `sought` stands in `page` as one unbroken run that `taken` lets through: the index of its first token, or -1. One pass (Knuth,
 * Morris, Pratt).
 */
function runOf(page: readonly Token[], sought: readonly Token[], taken: (first: number) => boolean): number {
  const back: number[] = [0];
  for (let at = 1, matched = 0; at < sought.length; at += 1) {
    while (matched > 0 && sought[at]!.text !== sought[matched]!.text) matched = back[matched - 1]!;
    if (sought[at]!.text === sought[matched]!.text) matched += 1;
    back.push(matched);
  }
  for (let at = 0, matched = 0; at < page.length; at += 1) {
    if (page[at]!.far) matched = 0;
    while (matched > 0 && page[at]!.text !== sought[matched]!.text) matched = back[matched - 1]!;
    if (page[at]!.text === sought[matched]!.text) matched += 1;
    if (matched === sought.length) {
      if (taken(at - matched + 1)) return at - matched + 1;
      matched = back[matched - 1]!;
    }
  }
  return -1;
}

/* ----------------------------------------------------------------- the check */

const NUMBER = "[\\p{Nd}¼-¾⅐-⅞]";
const STARTS_WITH_NUMBER = new RegExp(`^${NUMBER}`, "u");
const ENDS_WITH_NUMBER = new RegExp(`${NUMBER}$`, "u");
/** A number still going on before a place: a digit, one sign of a number after a digit (`1'500` too), or a minus that does not open its line. */
const NUMBER_BEFORE = new RegExp(`(?:${NUMBER}[.,'’/⁄٫٬−–-]?|[^\\p{White_Space}][ \\t]*[−-])$`, "u");
const NUMBER_AFTER = new RegExp(`^[.,'’/⁄٫٬−–-]?${NUMBER}`, "u");

/** Whether the exact check's place begins or ends inside a number of the page that holds a sign: `5 kg` in `1.5 kg` is another amount. */
function cutsANumber(pageText: string, start: number, end: number): boolean {
  const found = pageText.slice(start, end);
  return STARTS_WITH_NUMBER.test(found) && NUMBER_BEFORE.test(pageText.slice(Math.max(0, start - 8), start))
    || ENDS_WITH_NUMBER.test(found.slice(-2)) && NUMBER_AFTER.test(pageText.slice(end, end + 4));
}

/** The nearest character before (-1) or after (1) a place, emphasis signs and signs nobody sees passed over; "" when there is none. */
function characterBeside(text: string, place: number, side: -1 | 1): string {
  for (let at = place; ;) {
    const pair = side === 1 ? text.slice(at, at + 2) : text.slice(Math.max(0, at - 2), at);
    const character = (side === 1 ? [...pair][0] : [...pair].at(-1)) ?? "";
    if (character === "" || !EMPHASIS.test(character) && !UNSEEN.test(character)) return character;
    at += side * character.length;
  }
}

/** Whether a place parts a word: a letter, digit or mark on both sides, unless both are of a script written without spaces. */
function partsAWord(text: string, place: number): boolean {
  const before = characterBeside(text, place, -1);
  const after = characterBeside(text, place, 1);
  return LETTER_OR_DIGIT.test(before) && LETTER_OR_DIGIT.test(after) && !(UNSPACED.test(before) && UNSPACED.test(after));
}

/** A token that ends as a number (`1`, `(1`, `1/2`; not `W350`). */
const TOKEN_ENDS_AS_NUMBER = new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{Nd}.,/⁄٫٬])${NUMBER}(?:[.,/⁄٫٬]?${NUMBER})*$`, "u");

/** Letters with one to three digits behind them, and three digits that open a token: `R1 500` and `CHF12 500` are prices (and `W350 500 g` reads alike). */
const TOKEN_ENDS_GLUED = /\p{L}\p{M}*\p{Nd}{1,3}$/u;
const STARTS_WITH_THOUSANDS = /^\p{Nd}{3}(?!\p{Nd})/u;

/** What ends an amount between two numbers: a line break (so also the sign that opens the next line) or a table's bar. */
const LINE_OR_CELL_END = /[|\n\r\u0085\u2028\u2029]/u;

/**
 * Whether two neighbour tokens of the page may be the parts of one amount written with a space: `1 500`, `R1 500`, `1 1/2`, `1 ½`, on one
 * line and in one cell. A find never stops between two such tokens, for the part it leaves out would make it another amount. A number on another
 * line or in another cell (`Serves 4` above a list, a numbered row) is no part of it; the cost is an amount the page breaks over two lines.
 */
const maybeOneAmount = (pageText: string, before: Token | undefined, after: Token | undefined): boolean =>
  before !== undefined && after !== undefined && (TOKEN_ENDS_AS_NUMBER.test(before.text) && STARTS_WITH_NUMBER.test(after.text)
    || TOKEN_ENDS_GLUED.test(before.text) && STARTS_WITH_THOUSANDS.test(after.text))
  && !LINE_OR_CELL_END.test(pageText.slice(before.end, after.start));

/** A range's dash between its two numbers, with or without spaces, on one line and in one cell; the place looked at is before or after the dash. */
const SAME_LINE = "[^\\S\\n\\r\\v\\f\\u0085\\u2028\\u2029]*";
const RANGE_DASH = `${SAME_LINE}[−–—-]${SAME_LINE}`;
const RANGE_BEFORE = new RegExp(`${NUMBER}${RANGE_DASH}$`, "u");
const RANGE_AFTER = new RegExp(`^${RANGE_DASH}${NUMBER}`, "u");
const NUMBER_JUST_BEFORE = new RegExp(`${NUMBER}${SAME_LINE}$`, "u");
const NUMBER_JUST_AFTER = new RegExp(`^${SAME_LINE}${NUMBER}`, "u");
/** How far on each side of a place a range is looked for. */
const RANGE_CHARS = 32;

/** Whether a place parts a range (`10 – 15`): one of its numbers would be left out of the find, and the other read as an amount of its own. */
function partsARange(text: string, place: number): boolean {
  const shown = (part: string): string => [...part].filter((character) => !EMPHASIS.test(character) && !UNSEEN.test(character)).join("");
  const before = shown(text.slice(Math.max(0, place - RANGE_CHARS), place));
  const after = shown(text.slice(place, place + RANGE_CHARS));
  return RANGE_BEFORE.test(before) && NUMBER_JUST_AFTER.test(after) || NUMBER_JUST_BEFORE.test(before) && RANGE_AFTER.test(after);
}

/** Where an example stands on its page (`start` up to `end`), or why its words are not used: HIDDEN_SIGN when they hold a sign that hides or turns text. */
export type ExamplePlace = Readonly<{ kind: "FOUND"; start: number; end: number }>
  | Readonly<{ kind: "NOT_READ"; why: "NOT_ON_PAGE" | "TOO_LONG" | "HIDDEN_SIGN" }>;

/**
 * A page read once for many examples: `find` gives the page's own words, `place` where they stand, so two copies of one passage can be told
 * to overlap. To `find`, words that hold a hidden sign are as good as not on the page.
 */
export type ExamplePage = Readonly<{ find: (example: string) => ExampleFound; place: (example: string) => ExamplePlace }>;

export function examplePage(pageText: string): ExamplePage {
  let read: readonly Token[] | null = null;
  const pageTokens = (): readonly Token[] => read ??= tokensOf(pageText);
  /** Whether the exact check's place holds whole words and whole amounts of the page. */
  const whole = (start: number, end: number): boolean => {
    if (cutsANumber(pageText, start, end) || partsAWord(pageText, start) || partsAWord(pageText, end)
      || partsARange(pageText, start) || partsARange(pageText, end)) return false;
    const page = pageTokens();
    // The tokens the place touches; a token it holds only a part of (`45` of `45.`) goes on without a space, so it is no amount's part.
    const touched = page.findIndex((token) => token.end > start);
    const beyond = page.findIndex((token) => token.start >= end);
    const first = touched < 0 ? page.length : touched;
    const next = beyond < 0 ? page.length : beyond;
    return !((page[first]?.start ?? -1) >= start && maybeOneAmount(pageText, page[first - 1], page[first])
      || (page[next - 1]?.end ?? Infinity) <= end && maybeOneAmount(pageText, page[next - 1], page[next]));
  };
  /** The page's words at a place, if they may be used. */
  const used = (start: number, end: number): ExamplePlace => {
    const text = pageText.slice(start, end);
    if (UNSAFE.test(text)) return Object.freeze({ kind: "NOT_READ", why: "HIDDEN_SIGN" });
    return Buffer.byteLength(text, "utf8") > EXAMPLE_LIMITS.maxBytes ? TOO_LONG : Object.freeze({ kind: "FOUND", start, end });
  };
  const place = (example: string): ExamplePlace => {
    const sought = tokensOf(example);
    if (sought.length === 0) return NOT_ON_PAGE;
    const exact = findVerbatim(pageText, example);
    if (exact !== null && whole(exact.start, exact.end)) return used(exact.start, exact.end);
    const page = pageTokens();
    const first = runOf(page, sought, (from) => {
      const last = from + sought.length - 1;
      return !maybeOneAmount(pageText, page[from - 1], page[from]) && !maybeOneAmount(pageText, page[last], page[last + 1])
        && !partsARange(pageText, page[from]!.start) && !partsARange(pageText, page[last]!.end);
    });
    return first < 0 ? NOT_ON_PAGE : used(page[first]!.start, page[first + sought.length - 1]!.end);
  };
  return Object.freeze({
    place,
    find(example: string): ExampleFound {
      const found = place(example);
      if (found.kind === "FOUND") return Object.freeze({ kind: "FOUND", text: pageText.slice(found.start, found.end) });
      return found.why === "TOO_LONG" ? TOO_LONG : NOT_ON_PAGE;
    }
  });
}

/** An example an AI copied from a page: `text` is always the page's own words there. NOT_ON_PAGE also when the words may not be used. */
export function findExample(pageText: string, example: string): ExampleFound {
  return examplePage(pageText).find(example);
}
