import { namedBefore, numberBeside, numberIsNamed, numberProblem, type NumberProblem } from "./cleaned-version-numbers.js";
import {
  AMOUNT, ARTICLE_BEFORE_A_NAME, bendsItsNouns, commaMayGoBefore, endsAsAStreet, endsWithATitle, foldWord, heavyWordsOf, isAddressWord, isAFirstName, isAlsoAName, isAndOrWord, isArticle, isGermanNounBeforeAName, isInAPlace, comesBeforeADay, comesBeforeAMonth, isKinWord, isOfficeHolder, isPlaceLink, isPossessive, isRoleWord, isSpaceless, knowsOpeners, isStreetWord,
  goesOnAfterAComma, knowsAndOr, languageOf, monthsOf, opensAQuestion, opensAsWhoActs, opensSentences, saysWhatIsDone, sameWord, saysTheRole, weekdaysOf, wordsOf, type Word
} from "./cleaned-version-words.js";
import { isPersonRole, standInsOf, type StandInRole } from "./cleaned-version-stand-ins.js";

/**
 * WHAT CODE HOLDS A CLEANED VERSION OF A DEBATE TO. The AI names the details that cannot be public, and for each place the
 * words that go and which stand-in of a fixed list stands there. It writes no text. Code makes the replacement, so every word and sign
 * outside the detail stays as it was, in its order, and nothing but a listed stand-in can come. What these guards hold is the detail itself:
 * a name, an address or a number, never a claim.
 *
 * All pure: no AI, no store, no clock. No message here carries a text of the debate: a refusal is a code.
 */

/* ----------------------------------------------------------------- the page, as places */

/** The kinds of text the publication check reads (packages/contract PUBLICATION_PART_KINDS), in the order it reads them. */
export const CLEAN_KINDS = Object.freeze(["QUESTION", "SUMMARY", "ARGUMENTS", "REVIEWS", "STORY"] as const);
export type CleanKind = typeof CLEAN_KINDS[number];

/** One text of the page. `ref`: the short name an AI knows it by; `pointer`: its place in the page's copy; `mayGo`: the page can do without it. */
export type CleanText = Readonly<{ ref: string; pointer: string; kind: CleanKind; text: string; mayGo: boolean }>;
/** One web source, whole: the page's copy shows all of its texts or none. */
export type CleanSource = Readonly<{ ref: string; pointer: string; kind: CleanKind; link: string | null; texts: Readonly<Record<string, string>> }>;
/** Every text of a page the publication check reads. `fixed`: the page's own words and codes (a badge, a band), which no AI may change. */
export type CleanPage = Readonly<{ language: string; texts: readonly CleanText[]; sources: readonly CleanSource[]; fixed: readonly CleanText[] }>;

/** Paths that hold a code or a word of the page's own, never prose of the debate. */
const FIXED_PATH = /^answer\.(?:confidence_band|badges\[\]|nodes\[\]\.(?:base_score\.\w+|final_strength\.\w+|locator|abstention\.\w+))$/u;
/** The lists of web pages on a page: a point's sources, and the pages the thing asked for builds on. Each holds a page's own title, site and link. */
const SOURCE_LISTS: readonly string[] = ["sources", "builds_on"];
/** A text inside a web source. */
const inASource = (path: string): boolean => path.split(".").slice(0, -1).some((step) => SOURCE_LISTS.some((list) => step === `${list}[]`));
/** Texts a page still makes sense without: one of several points, reasons, objections or sentences of what changed. */
const MAY_GO_PATH = new RegExp(`^(?:${["answer\\.residual_objections\\[\\]", "answer\\.nodes\\[\\]\\.claim", "answer\\.nodes\\[\\]\\.review\\.reasons\\[\\]", "map_view\\.also_raised\\[\\]",
  "branches\\.also_raised\\[\\]", "branches\\.paths\\[\\]\\.outcome\\.what_changed\\[\\]", "contributions\\[\\]\\.what_changed\\[\\]", "contributions\\[\\]\\.dig_paths\\[\\]\\.points\\[\\]",
  "reports\\[\\]\\.paths\\[\\]\\.points\\[\\]\\.text", "reports\\[\\]\\.paths\\[\\]\\.dig\\.changed\\[\\]", "reports\\[\\]\\.story\\.still_open\\[\\]"].join("|")})$`, "u");
/** What a text at a path of the page is to a cleaned version. */
export function cleanRoleOf(path: string): "SOURCE" | "FIXED" | "MAY_GO" | "STAYS" {
  return inASource(path) ? "SOURCE" : FIXED_PATH.test(path) ? "FIXED" : MAY_GO_PATH.test(path) ? "MAY_GO" : "STAYS";
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
function leavesAt(value: unknown, steps: readonly string[], at: string): readonly Readonly<{ pointer: string; text: string }>[] {
  const [step, ...rest] = steps;
  if (step === undefined) return typeof value === "string" ? [{ pointer: at, text: value }] : [];
  if (!isRecord(value)) return [];
  const key = step.endsWith("[]") ? step.slice(0, -2) : step;
  const child = value[key];
  if (!step.endsWith("[]")) return leavesAt(child, rest, `${at}/${key}`);
  return Array.isArray(child) ? child.flatMap((item, index) => leavesAt(item, rest, `${at}/${key}/${String(index)}`)) : [];
}

/**
 * A page's texts by place. `paths` is the publication check's own list of what it reads (apps/api publication-check/material.ts
 * CHECKED_TEXT_PATHS), handed in so that the two can never read different texts. A pointer is the one `correctedPiece` takes.
 */
export function cleanPageOf(snapshot: unknown, paths: readonly Readonly<{ path: string; kind: CleanKind }>[], language: string): CleanPage {
  const texts: CleanText[] = [];
  const fixed: CleanText[] = [];
  const sources = new Map<string, { kind: CleanKind; texts: Record<string, string> }>();
  for (const { path, kind } of paths) {
    const role = cleanRoleOf(path);
    for (const leaf of leavesAt(snapshot, path.split("."), "")) {
      if (role === "SOURCE") {
        const parts = leaf.pointer.split("/");
        const own = Math.max(...SOURCE_LISTS.map((list) => parts.lastIndexOf(list))) + 2;
        const whole = parts.slice(0, own).join("/");
        const source = sources.get(whole) ?? { kind, texts: {} };
        source.texts[parts.slice(own).join("/")] = leaf.text;
        sources.set(whole, source);
      } else if (role === "FIXED") fixed.push(Object.freeze({ ref: `f${String(fixed.length + 1)}`, pointer: leaf.pointer, kind, text: leaf.text, mayGo: false }));
      else texts.push(Object.freeze({ ref: `t${String(texts.length + 1)}`, pointer: leaf.pointer, kind, text: leaf.text, mayGo: role === "MAY_GO" }));
    }
  }
  return Object.freeze({ language, texts: Object.freeze(texts), fixed: Object.freeze(fixed), sources: Object.freeze([...sources].map(([pointer, source], at) =>
    Object.freeze({ ref: `s${String(at + 1)}`, pointer, kind: source.kind, link: source.texts.link ?? null, texts: Object.freeze(source.texts) }))) });
}

/* ----------------------------------------------------------------- finding a detail */

/** What a detail says: who a private person is, or who the person who asked is. */
export const CLEAN_DETAIL_REASONS = Object.freeze(["PRIVATE_PERSON", "THE_PERSON_THEMSELVES"] as const);
export type CleanDetailReason = typeof CLEAN_DETAIL_REASONS[number];
/** One person, place or number that cannot be public: every way the texts say it, and the one role that stands in its place. */
export type CleanDetail = Readonly<{ id: string; reason: CleanDetailReason; role: StandInRole; forms: readonly string[] }>;
/**
 * Where a text holds a detail. SURE: one of its forms, however it is cased, accented, spaced or bent, or one part of a person's name alone
 * ("Popescu"). MAYBE: a part of a name that stands with somebody else's ("Radu Popescu"), of an address, or initials: an AI must read it.
 */
export type DetailHit = Readonly<{ id: string; start: number; end: number; sure: boolean;
  /** A part of the name that stands beside somebody else's: "Radu Popescu". */
  shared?: boolean }>;

/**
 * What the page itself shows of its words: those it writes with a small letter, those it writes with a capital inside a sentence and never with
 * a small one, and the `pairs` of capital words that stand side by side ("ana pop"), each with the way the page writes it.
 */
export type PageWords = Readonly<{ ordinary: ReadonlySet<string>; names: ReadonlySet<string>; pairs: ReadonlyMap<string, string> }>;
export function pageWordsOf(texts: readonly string[], language: string): PageWords {
  const [ordinary, names, pairs] = [new Set<string>(), new Set<string>(), new Map<string, string>()];
  const read = texts.map((text) => { const words = wordsOf(text, language); return { text, words, cased: tellsNames(text, words) }; });
  const pairAt = (text: string, words: readonly Word[], at: number): string | null => at + 1 < words.length && /^[^\S\n]+$/u.test(text.slice(words[at]!.end, words[at + 1]!.start)) ? `${words[at]!.fold} ${words[at + 1]!.fold}` : null;
  for (const { text, words, cased } of read) if (cased) for (const [at, word] of words.entries()) {
    if (!word.capital) continue;
    if (at > 0 && !startsASentence(text, word.start)) names.add(word.fold);
    const pair = words[at + 1]?.capital === true ? pairAt(text, words, at) : null;
    if (pair !== null) pairs.set(pair, text.slice(word.start, words[at + 1]!.end));
  }
  for (const { text, words } of read) {
    // "should i sue ana pop now?": who types no capitals writes names small too, so such a text does not tell which words are ordinary.
    if (typedWithoutCapitals(text, words, language)) continue;
    // "Should I sue ana pop now?": two words side by side that the page writes with capitals elsewhere are that name.
    const typedSmall = new Set(words.flatMap((word, at) => { const pair = word.capital ? null : pairAt(text, words, at); return pair !== null && pairs.has(pair) ? [at, at + 1] : []; }));
    for (const [at, word] of words.entries()) if (!word.capital && !typedSmall.has(at)) ordinary.add(word.fold);
  }
  for (const word of ordinary) names.delete(word);
  return Object.freeze({ ordinary, names, pairs });
}
const NO_WORDS: PageWords = Object.freeze({ ordinary: new Set<string>(), names: new Set<string>(), pairs: new Map<string, string>() });
/** A text that opens with a small letter, or that writes the English "I" small: whoever typed it did not use capitals. */
const typedWithoutCapitals = (text: string, words: readonly Word[], language: string): boolean => /\p{Ll}/u.test(text)
  && (!/\p{Lu}/u.test(text) || (languageOf(language) === "en" && words.some((word) => word.fold === "i" && !word.capital && !/[.\p{N}]/u.test(text[word.end] ?? ""))));
/** The same, for one text alone. */
export const isTypedSmall = (text: string, language: string): boolean => typedWithoutCapitals(text, wordsOf(text, language), language);
/**
 * A name typed small, with its capitals, or null. As the page writes it elsewhere: "Ana Pop" for "ana pop". Else, for words of a text typed
 * without capitals (`small`), only a title and one word, or two words, that no list and no other text of the page shows to be ordinary ones:
 * there code can tell no more than in a script without capitals, and the check is asked whether a claim went.
 */
export function withItsCapitals(words: string, small: boolean, page: PageWords, language: string): string | null {
  const own = wordsOf(words, language);
  if (own.some((word) => word.capital) || !/\p{Ll}/u.test(words)) return null;
  const written = own.length === 2 ? page.pairs.get(`${own[0]!.fold} ${own[1]!.fold}`) : undefined;
  if (written !== undefined) return written;
  const names = own.filter((word) => !isAddressWord(word.fold, language));
  if (!small || !knowsOpeners(language) || names.length === 0 || names.length > 2 || own.length !== 2) return null;
  if (names.some((word) => hasDigit(word) || lettersOf(word) < 2 || page.ordinary.has(word.fold) || opensSentences(word.fold, language, true) || saysWhatIsDone(word.fold, "to", language) || isAndOrWord(word.fold, language)
    || isRoleWord(word.fold, language) || isArticle(word.fold, language) || isPlaceLink(word.fold, language) || isPossessive(word.fold, language))) return null;
  return own.reduceRight((text, word) => `${text.slice(0, word.start)}${text.slice(word.start, word.end).replace(/^./u, (letter) => letter.toLocaleUpperCase(languageOf(language)))}${text.slice(word.end)}`, words);
}

/** The limits of an answer. What is over them is refused before any search, so that the work grows with the page alone. */
export const CLEAN_LIMITS = Object.freeze({ detailsMax: 24, formsMax: 12, formsInAllMax: 80, formMaxChars: 120, formMaxWords: 14, editsMax: 400, answerMaxChars: 60_000, pageMaxChars: 300_000,
  /** Places of one text that may change. */
  placesMax: 300,
  /** Names one detail may hold: a person's and their street's and town's. */
  namesMax: 6 });

const digitsOf = (text: string): string => foldWord(text).replace(/[^0-9]/gu, "");
/** A run of digits as people write a phone or an identity number: figures with single spaces, dots, dashes, slashes or brackets between. */
const DIGIT_RUN = /\p{Nd}(?:[\s().\-/\u2010-\u2015]{0,2}\p{Nd}){4,}/gu;
/** The last figures two spellings of one number share ("0722 123 456", "+40 722 123 456"). */
const SAME_NUMBER_DIGITS = 9;
/** A run of digits this long is a number of somebody's, not a count. */
const OWN_NUMBER_DIGITS = 5;
/** A form shorter than this, spaces apart, is not looked for written together: too many ordinary words hold it. */
const TOGETHER_MIN_LETTERS = 6;

const lettersOf = (word: Word): number => [...word.fold].length;
const hasDigit = (word: Word): boolean => /[0-9]/u.test(word.fold);
/** The end of a sentence stands between two words. A mark after one or two letters is an abbreviation's or an initial's. */
const sentenceBetween = (text: string, a: Word, b: Word): boolean => lettersOf(a) > 2 && /[.!?…]\s|[。！？]/u.test(text.slice(a.end, b.start + 1));

/** A text's script has capital letters and uses them for names: not Arabic or Chinese, not a line all in capitals or a Title In Capitals. */
function tellsNames(text: string, words: readonly Word[]): boolean {
  if (!/\p{Ll}/u.test(text)) return false;
  const lettered = words.filter((word) => lettersOf(word) > 3 && !hasDigit(word));
  return lettered.length < 2 || lettered.filter((word) => word.capital).length <= lettered.length * 0.8;
}

/** "R.", "Gh.": one letter or two with a full stop, before or after a surname. */
const isAnInitial = (text: string, word: Word): boolean => word.capital && lettersOf(word) <= 2 && text[word.end] === ".";

/** Whether a word that starts at `at` owes its capital to its place: after a full stop, a colon, a closing mark or a line end. */
function startsASentence(text: string, at: number): boolean {
  const lead = text.slice(Math.max(0, at - 40), at);
  const last = lead.trimEnd();
  return lead.slice(last.length).includes("\n") || /[.!?…:;»”"“„«]$/u.test(last);
}

/**
 * Whether a capital says that a word is a name. The first word of a sentence always has one ("Did Popescu lie?"): there the page must show
 * elsewhere that it is a name.
 */
const capitalOfAName = (text: string, word: Word, page: PageWords, language: string): boolean =>
  ((/[\p{L}\p{N}]/u.test(text.slice(Math.max(0, word.start - 40), word.start)) && !startsASentence(text, word.start)) || page.names.has(word.fold)) && !isADay(text, word, language);
/**
 * "On Monday Popescu paid", "In March Popescu paid", "On 5 May Popescu paid". A month that is also a first name ("June", "Jan") is one only beside the
 * figure of a day or a year or after "in" or "last", and such a day ("Sunday") only after "on" or "last".
 */
function isADay(text: string, word: Word, language: string): boolean {
  const weekday = weekdaysOf(language).has(word.fold);
  if (!weekday && !monthsOf(language).has(word.fold)) return false;
  if (!isAlsoAName(word.fold, language)) return true;
  if (!weekday && /^\s(?:[0-3]?\d|(?:19|20)\d\d)(?!\d)/u.test(text.slice(word.end, word.end + 6))) return true;
  const before = wordsOf(text.slice(Math.max(0, word.start - 40), word.start), language).at(-1);
  return before !== undefined && (weekday ? comesBeforeADay(before.fold, language) : isInAPlace(before.fold, language) || comesBeforeAMonth(before.fold, language) || hasDigit(before));
}

type Wanted = Readonly<{ detail: CleanDetail; form: string; words: readonly Word[]; together: string; digits: string; sureAlone: boolean; overEnds: boolean }>;
/** The words of a person's name in a form: those before its first comma, address or number, without a title. */
function namePartsOf(form: string, language: string): readonly Word[] {
  const words = wordsOf(form, language);
  const cased = /\p{Lu}/u.test(form) && /\p{Ll}/u.test(form);
  const parts: Word[] = [];
  for (const [at, word] of words.entries()) {
    const own = !isAddressWord(word.fold, language) && !isArticle(word.fold, language) && !isPlaceLink(word.fold, language) && !hasDigit(word) && (!cased || word.capital);
    if (!own) { if (parts.length > 0) break; continue; }
    // "Pop, Ana" is one name; "Ana Pop, Cluj" is a name and a town.
    if (at > 0 && parts.length > 0 && /[,(–;]/u.test(form.slice(words[at - 1]!.end, word.start)) && !(parts.length === 1 && at === words.length - 1)) break;
    parts.push(word);
  }
  return parts;
}
/** Whether a detail names a person: by its role, or because nothing in the form says it is a place or a number. */
const namesAPerson = (detail: CleanDetail, form: string, language: string): boolean => isPersonRole(detail.role)
  || !wordsOf(form, language).some((word) => hasDigit(word) || isAddressWord(word.fold, language));

function wantedOf(detail: CleanDetail, form: string, language: string): Wanted {
  const words = wordsOf(form, language);
  return { detail, form, words, together: words.map((word) => word.fold).join(""), digits: digitsOf(form),
    // One lower-case word alone is an ordinary word: finding it says nothing sure.
    sureAlone: words.length > 1 || words.some((word) => word.capital) || !/\p{Ll}/u.test(form),
    // A form with a full stop of its own ("str. Izvorului 8") is looked for over one; any other form ends where a sentence does.
    overEnds: words.some((word, index) => index > 0 && sentenceBetween(form, words[index - 1]!, word)) };
}

/** A text split once for all the forms looked for in it. */
type Read = Readonly<{ text: string; words: readonly Word[]; letters: string; starts: readonly number[]; at: ReadonlyMap<string, readonly number[]>; wordAt: (letter: number) => number; numbers: readonly Readonly<{ start: number; end: number; digits: string }>[] }>;
function readText(text: string, language: string): Read {
  const words = wordsOf(text, language);
  const starts: number[] = [];
  let length = 0;
  const at = new Map<string, number[]>();
  for (const [index, word] of words.entries()) {
    starts.push(length);
    length += word.fold.length;
    const same = at.get(word.fold);
    if (same === undefined) at.set(word.fold, [index]); else same.push(index);
  }
  const wordAt = (letter: number): number => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle]! <= letter) low = middle; else high = middle - 1; }
    return low;
  };
  return { text, words, starts, at, wordAt, letters: words.map((word) => word.fold).join(""),
    numbers: [...text.matchAll(DIGIT_RUN)].map((run) => ({ start: run.index, end: run.index + run[0].length, digits: digitsOf(run[0]) })) };
}

function formHits(read: Read, wanted: Wanted, language: string): readonly DetailHit[] {
  const { text, words, letters, starts } = read;
  const hits: DetailHit[] = [];
  const hit = (start: number, end: number, sure: boolean): void => { hits.push(Object.freeze({ id: wanted.detail.id, start, end, sure })); };
  if (wanted.digits.length >= OWN_NUMBER_DIGITS) {
    const tail = wanted.digits.slice(-SAME_NUMBER_DIGITS);
    for (const run of read.numbers) if (run.digits.endsWith(tail)) hit(run.start, run.end, true);
  }
  const count = wanted.words.length;
  if (count === 0) return hits;
  const cutBySentence = (first: number, last: number): boolean => {
    if (wanted.overEnds) return false;
    for (let at = first; at < last; at++) if (sentenceBetween(text, words[at]!, words[at + 1]!)) return true;
    return false;
  };
  const same = (word: Word, name: Word): boolean => sameWord(word.fold, name.fold, language) && (word.fold === name.fold || !name.capital || word.capital);
  // Each different word of the text is compared once with the first word of the form, and only its places with the rest.
  for (const [fold, places] of read.at) {
    if (!sameWord(fold, wanted.words[0]!.fold, language)) continue;
    for (const at of places) {
      if (at + count <= words.length && wanted.words.every((name, index) => same(words[at + index]!, name)) && !cutBySentence(at, at + count - 1)) hit(words[at]!.start, words[at + count - 1]!.end, wanted.sureAlone);
    }
  }
  // Written together or apart ("AnaPop", "A n a P o p", "ana.pop"): the letters alone, from the start of a word to the end of one, or inside one word.
  const { together } = wanted;
  if (together.length >= (isSpaceless(language) ? 2 : TOGETHER_MIN_LETTERS)) {
    for (let from = letters.indexOf(together), next = 0; from >= 0; from = letters.indexOf(together, next)) {
      const first = read.wordAt(from);
      const last = read.wordAt(from + together.length - 1);
      // One word that holds it is one hit, however often it does.
      next = first === last ? starts[last]! + words[last]!.fold.length : from + 1;
      const whole = starts[first] === from && starts[last]! + words[last]!.fold.length === from + together.length;
      if ((whole || first === last || isSpaceless(language)) && !cutBySentence(first, last)) hit(words[first]!.start, words[last]!.end, wanted.sureAlone);
    }
  }
  return hits;
}

/** The parts of the details' names and addresses, each word alone, and a person's initials. */
function partHits(read: Read, details: readonly CleanDetail[], language: string, page: PageWords): readonly DetailHit[] {
  const { text, words } = read;
  const cased = tellsNames(text, words);
  // A few small words are a label ("pop music"); from four on, somebody typed a sentence without capitals.
  const small = words.length > 3 && typedWithoutCapitals(text, words, language);
  const parts = details.map((detail) => {
    const names = new Map<string, { word: Word; own: boolean }>();
    const initials = new Set<string>();
    for (const form of detail.forms) {
      const person = namesAPerson(detail, form, language) ? namePartsOf(form, language) : [];
      if (person.length > 1) initials.add(person.map((word) => [...word.fold][0]!).join(""));
      const hasCase = /\p{Lu}/u.test(form);
      const ordinary = !hasCase && /\p{Ll}/u.test(form);
      for (const [at, word] of wordsOf(form, language).entries()) {
        // "Ada An": a last word with a capital is a surname, whatever else it means.
        const surname = at > 0 && word.capital && word.end === form.length;
        if (hasDigit(word) || isAddressWord(word.fold, language) || (isArticle(word.fold, language) && !surname) || isPlaceLink(word.fold, language) || (hasCase && !word.capital)) continue;
        const own = !ordinary && person.some((one) => one.start === word.start) && lettersOf(word) >= 2;
        if (lettersOf(word) >= 2) names.set(word.fold, { word, own: own || names.get(word.fold)?.own === true });
      }
    }
    return { id: detail.id, names: [...names.values()], initials };
  });
  type Name = Readonly<{ word: Word; own: boolean }>;
  const byFold = new Map<string, readonly Readonly<{ id: string; names: readonly Name[] }>[]>();
  /** The names a word is a form of, by detail; each different word of the text is compared once. */
  const namesLike = (word: Word): readonly Readonly<{ id: string; names: readonly Name[] }>[] => {
    const known = byFold.get(word.fold) ?? parts.flatMap(({ id, names }) => { const like = names.filter((name) => sameWord(word.fold, name.word.fold, language)); return like.length === 0 ? [] : [{ id, names: like }]; });
    byFold.set(word.fold, known);
    return known;
  };
  const isName = (word: Word): boolean => namesLike(word).length > 0;
  /** The word beside is a name of nobody named here, or a public office: "Radu Popescu", "Ministrul Popescu". */
  const somebodyElse = (at: number, beside: number): boolean => {
    const word = words[beside];
    if (!cased || word === undefined || lettersOf(word) < 2 || isName(word)) return false;
    const [a, b] = at < beside ? [words[at]!, word] : [word, words[at]!];
    if (!/^[\s\-]+$/u.test(text.slice(a.end, b.start))) return false;
    if (beside < at && isOfficeHolder(word.fold, language)) return true;
    // In German every noun has a capital.
    return word.capital && languageOf(language) !== "de" && !isAddressWord(word.fold, language) && !isArticle(word.fold, language) && capitalOfAName(text, word, page, language);
  };
  const hits: DetailHit[] = [];
  for (const [at, word] of words.entries()) {
    for (const { id, names } of namesLike(word)) {
      const found = names.filter((name) => !cased || !name.word.capital || word.capital || (small && !page.ordinary.has(word.fold)));
      if (found.length === 0) continue;
      const shared = somebodyElse(at, at - 1) || somebodyElse(at, at + 1);
      // "May I" beside a Ms May, "An hour" beside a Mr An: where any word has a capital, one the page also writes small may be the ordinary one.
      const ordinary = cased && page.ordinary.has(word.fold) && (at === 0 || startsASentence(text, word.start));
      hits.push(Object.freeze({ id, start: word.start, end: word.end, sure: !shared && !ordinary && found.some((name) => name.own), ...(shared ? { shared } : {}) }));
    }
  }
  for (const run of text.matchAll(/(?<![\p{L}\p{N}])(?:\p{Lu}\.[\s\-]?){2,4}/gu)) {
    const letters = foldWord(run[0]).replace(/[^\p{L}]/gu, "");
    for (const { id, initials } of parts) if (initials.has(letters) || initials.has([...letters].reverse().join(""))) hits.push(Object.freeze({ id, start: run.index, end: run.index + run[0].trimEnd().length, sure: false }));
  }
  return hits;
}

/** Every place a text holds one of the details, in order; a hit inside a longer sure one of the same detail is not told twice. */
export function detailHitsOf(text: string, details: readonly CleanDetail[], language: string, page: PageWords = NO_WORDS): readonly DetailHit[] {
  if (details.length === 0 || text === "") return Object.freeze([]);
  const read = readText(text, language);
  const before = ARTICLE_BEFORE_A_NAME.get(languageOf(language));
  const wordAt = new Map(before === undefined ? [] : read.words.map((word, at) => [word.start, at] as const));
  const hits = [...details.flatMap((detail) => detail.forms.flatMap((form) => formHits(read, wantedOf(detail, form, language), language))), ...partHits(read, details, language, page)].map((hit) => {
    const lead = before === undefined ? undefined : read.words[(wordAt.get(hit.start) ?? 0) - 1];
    return lead !== undefined && before!.has(lead.fold) && /^\s+$/u.test(text.slice(lead.end, hit.start)) ? Object.freeze({ ...hit, start: lead.start }) : hit;
  });
  const kept: DetailHit[] = [];
  /** How far the hits of a detail kept so far go: the sure ones, and the last maybe. */
  const reach = new Map<string, { sure: number; maybe: number }>();
  for (const hit of hits.sort((a, b) => a.start - b.start || b.end - a.end || Number(b.sure) - Number(a.sure))) {
    const far = reach.get(hit.id) ?? { sure: -1, maybe: -1 };
    if (hit.end <= far.sure || (!hit.sure && hit.start === far.maybe)) continue;
    kept.push(hit);
    reach.set(hit.id, hit.sure ? { ...far, sure: hit.end } : { ...far, maybe: hit.start });
  }
  return Object.freeze(kept);
}
/**
 * Whether a text holds a detail or one part of a person's name. A caller that shows a text from outside the page (a path left out before
 * Start, a pen name) holds it back when this is true, and has it read when only `detailHitsOf` finds a maybe.
 */
export const holdsDetail = (text: string, details: readonly CleanDetail[], language: string, page?: PageWords): boolean => detailHitsOf(text, details, language, page).some((hit) => hit.sure);

/**
 * The texts of one list that hold a detail only together: its first half ends one text and its second half opens the next. Both are named.
 */
export function detailsAcrossTexts(texts: readonly CleanText[], details: readonly CleanDetail[], language: string): ReadonlySet<string> {
  const found = new Set<string>();
  const forms = details.flatMap((detail) => detail.forms.map((form) => wantedOf(detail, form, language))).filter((wanted) => wanted.words.length > 1);
  if (forms.length === 0) return found;
  // Only the words at the seam can hold a detail together.
  const nearSeam = CLEAN_LIMITS.formMaxChars * 2;
  texts.forEach((text, at) => {
    const next = texts[at + 1];
    if (next === undefined || listOf(next.pointer) !== listOf(text.pointer) || !text.pointer.includes("/", 1)) return;
    const first = openEnded(text.text.slice(-nearSeam));
    const read = readText(`${first} ${next.text.slice(0, nearSeam)}`, language);
    if (forms.some((wanted) => formHits(read, wanted, language).some((hit) => hit.start < first.length && hit.end > first.length + 1))) { found.add(text.ref); found.add(next.ref); }
  });
  return found;
}
/** The list a text is in: its place with its own number in the list left out. */
function listOf(pointer: string): string {
  const parts = pointer.split("/");
  const at = [parts.length - 2, parts.length - 1].find((one) => /^\d+$/u.test(parts[one] ?? ""));
  return parts.map((part, index) => index === at ? "*" : part).join("/");
}
/** A text without the marks it ends with, so that a full stop between two texts does not hide what they say together. */
function openEnded(text: string): string {
  let end = text.length;
  while (end > 0 && /[\s.!?…。]/u.test(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/* ----------------------------------------------------------------- what a detail may hold */

export type SpanProblem = "NO_NAME_IN_IT" | "TOO_LONG" | "HOLDS_OTHER_WORDS" | "HOLDS_OTHER_SIGNS" | "HOLDS_A_NEGATION" | "HOLDS_AN_OFFICE" | "OVER_A_SENTENCE" | NumberProblem;

/** The signs an address or a number is written with. None is left behind half: quotation marks and brackets go in pairs. */
const SPAN_SIGNS = /^[\p{L}\p{M}\p{N}\s.,'’\-\u2010-\u2013/()„“”"«»#+&:@_]*$/u;
const inPairs = (text: string): boolean => (text.match(/[„“”"«»]/gu) ?? []).length % 2 === 0 && (text.match(/\(/gu) ?? []).length === (text.match(/\)/gu) ?? []).length;
/** Tells the words of an email address in a span: they stand in one piece without a space, with an "@" and a full stop after it. */
function inAnEmail(span: string): (word: Word) => boolean {
  const places: Array<readonly [number, number]> = [];
  let at = 0;
  for (const piece of span.split(/\s/u)) {
    if (piece.indexOf("@") > 0 && piece.lastIndexOf(".") > piece.indexOf("@")) places.push([at, at + piece.length]);
    at += piece.length + 1;
  }
  return (word) => places.some(([start, end]) => start <= word.start && word.end <= end);
}
/** Letters a name may have in a script without capitals and spaces. */
const SPACELESS_NAME_LETTERS = 4;
/** Japanese surnames and given names may have three signs each. */
const JAPANESE_NAME_LETTERS = 6;
const CASELESS_NAME_WORDS = 3;

/**
 * Why some words of a text are not a detail, or null: they may only be a name, an address, a workplace's name or a personal number. Every
 * word is a name (a capital, where the script has them), a figure of an address or somebody's own number, or a word of the closed lists: an
 * article, a word of place between names, a word such as "street" or "Dr". So no verb, no "who lied to us", no "2 years" or "12.03.2021" can
 * go with a name.
 * `ordinary`: the words the page writes with a small letter; a capital that only opens a sentence is told by them. `named`: the text says
 * right before the span that somebody's number follows.
 * In a script without capitals code cannot tell a name from another short word: there it bounds the length, and the check is asked.
 */
export function spanProblem(span: string, language: string, ordinary: ReadonlySet<string>, inTitle: boolean, named = false): SpanProblem | null {
  if (span.length > CLEAN_LIMITS.formMaxChars) return "TOO_LONG";
  const words = wordsOf(span, language);
  if (words.length === 0) return "NO_NAME_IN_IT";
  if (!isSpaceless(language) && words.length > CLEAN_LIMITS.formMaxWords) return "TOO_LONG";
  if (!SPAN_SIGNS.test(span) || !inPairs(span) || /^[^\p{L}\p{N}„“"«(+#@]|[^\p{L}\p{M}\p{N}”“"»)]$/u.test(/\.\p{L}\.$/u.test(span) ? span.slice(0, -1) : span)) return "HOLDS_OTHER_SIGNS";
  if (span.match(AMOUNT) !== null) return "HOLDS_AN_AMOUNT";
  const heavy = heavyWordsOf(span, language);
  if (heavy.some((word) => word.kind === "NEGATION" && !isAddressWord(word.fold, language))) return "HOLDS_A_NEGATION";
  if (heavy.some((word) => word.kind === "OFFICE" && !isAddressWord(word.fold, language))) return "HOLDS_AN_OFFICE";
  if (heavy.some((word) => word.kind === "NUMBER" && !/[0-9]/u.test(word.fold))) return "HOLDS_A_NUMBER";
  const cased = /\p{Lu}|\p{Ll}/u.test(span);
  const plain = (word: Word): boolean => isAddressWord(word.fold, language) || isArticle(word.fold, language) || isPlaceLink(word.fold, language);
  // An email address is one thing, however many words are in it.
  const emails = inAnEmail(span);
  const names = words.filter((word) => !plain(word) && !hasDigit(word) && !emails(word));
  const figures = numberProblem(span, language, named, emails);
  if (figures !== null) return figures;
  if (cased) {
    if (names.some((word) => !word.capital)) return "HOLDS_OTHER_WORDS";
    // The first word may owe its capital to the sentence, and in a title every word does.
    // After two words of a name a third that the page also writes small is no name either: "Ana Pop Fraud".
    if (names.some((word, at) => (inTitle || at === 0 || at > 1) && ordinary.has(word.fold) && !isAnInitial(span, word))) return "HOLDS_OTHER_WORDS";
    // "Did Popescu": the word is the sentence's, not the name's.
    if (names.length > 1 && !isAnInitial(span, names[0]!) && opensSentences(names[0]!.fold, language, true) && !isAlsoAName(names[0]!.fold, language)) return "HOLDS_OTHER_WORDS";
    // All in capitals nothing tells a name from a verb: "ANA POP LIED".
    if (!/\p{Ll}/u.test(span) && names.filter((word) => lettersOf(word) > 1).length > 2) return "HOLDS_OTHER_WORDS";
    if (names.length > (inTitle ? CASELESS_NAME_WORDS : CLEAN_LIMITS.namesMax)) return "HOLDS_OTHER_WORDS";
  } else if (isSpaceless(language) ? names.reduce((sum, word) => sum + lettersOf(word), 0) > (languageOf(language) === "ja" ? JAPANESE_NAME_LETTERS : SPACELESS_NAME_LETTERS) || /[\u3041-\u309f]/u.test(names.map((word) => span.slice(word.start, word.end)).join(""))
    : names.length > CASELESS_NAME_WORDS) return "HOLDS_OTHER_WORDS";
  if (names.length === 0 && !words.some((word) => hasDigit(word) || emails(word))) return "NO_NAME_IN_IT";
  // After "in", a name or a figure must follow: "Ana Pop in court" holds more than a name. Nor does a detail start with "at" or end with "of".
  const solid = (word: Word): boolean => !plain(word) || hasDigit(word) || emails(word);
  if (isPlaceLink(words[0]!.fold, language) && !isArticle(words[0]!.fold, language) || words.some((word, at) => isPlaceLink(word.fold, language) && !words.slice(at + 1).some(solid))) return "HOLDS_OTHER_WORDS";
  if (words.some((word, at) => at > 0 && /[!?…。！？\n]|\.\s/u.test(span.slice(words[at - 1]!.end, word.start)) && lettersOf(words[at - 1]!) > 2 && !isAddressWord(words[at - 1]!.fold, language))) return "OVER_A_SENTENCE";
  return null;
}

/* ----------------------------------------------------------------- the replacements of one text */

/** One replacement in one text: these words, exactly as they stand there, are this detail, and that form of its role stands there (0: nothing). */
export type CleanEdit = Readonly<{ words: string; detail: CleanDetail; form: number }>;
/** The same as made: what went and what stands there. */
export type CleanChange = Readonly<{ words: string; put: string }>;
export type EditProblem = SpanProblem | "WORDS_NOT_THERE" | "OVERLAPS" | "NAMES_NO_DETAIL" | "ANOTHER_DETAIL" | "NO_SUCH_FORM" | "MAY_NOT_BE_EMPTY" | "NOTHING_CHANGES" | "QUOTE_CHANGED" | "DETAIL_LEFT" | "ALREADY_REFUSED" | "TITLE_LEFT" | "TWO_ARTICLES" | "ROLE_TWICE" | "PEOPLE_CHANGED";

/** A quotation of this many words or more is somebody's words, not a name in quotation marks ("Unirea"). */
const QUOTED_WORDS_MIN = 4;
/** What opens a quotation and what may close it. Where two languages share a mark, the one already open is closed first. */
const QUOTATION_MARKS: readonly (readonly [opens: string, closes: string])[] = [["“", "”"], ["„", "”“\""], ["«", "»"], ["»", "«»"], ["”", "”"], ["\"", "\""], ["「", "」"], ["『", "』"], ["‘", "’"], ["'", "'"]];
/** Marks that are also apostrophes: one between two letters is no quotation mark. */
const APOSTROPHES = "'’";
/** One pass over the text, whatever it holds: an opening mark that is never closed costs nothing more. */
export function quotationsOf(text: string, language: string): readonly Readonly<{ start: number; end: number }>[] {
  const found: Array<Readonly<{ start: number; end: number }>> = [];
  const openAt = QUOTATION_MARKS.map(() => -1);
  for (let at = 0; at < text.length; at++) {
    const sign = text[at]!;
    if (sign === "\n") { openAt[QUOTATION_MARKS.length - 1] = -1; continue; }
    if (APOSTROPHES.includes(sign) && isLetter(text[at + 1]) && isLetter(text[at - 1])) continue;
    const closing = QUOTATION_MARKS.findIndex(([, closes], kind) => openAt[kind]! >= 0 && closes.includes(sign));
    if (closing >= 0) {
      found.push({ start: openAt[closing]!, end: at + 1 });
      openAt[closing] = -1;
    } else {
      const opening = QUOTATION_MARKS.findIndex(([opens]) => opens === sign);
      if (opening >= 0 && openAt[opening] === -1 && !(sign === "'" && isLetter(text[at - 1]))) openAt[opening] = at;
    }
  }
  return found.filter(({ start, end }) => wordsOf(text.slice(start, end), language).length >= QUOTED_WORDS_MIN);
}

const isLetter = (sign: string | undefined): boolean => sign !== undefined && /[\p{L}\p{M}\p{N}]/u.test(sign);
/** Each place `words` stands in a text as whole words. */
function placesOf(text: string, words: string, language: string): readonly number[] {
  const found: number[] = [];
  for (let at = text.indexOf(words); at >= 0 && words !== ""; at = text.indexOf(words, at + words.length)) {
    const cut = !isSpaceless(language) && ((isLetter(text[at - 1]) && isLetter(words[0])) || (isLetter(words.at(-1)) && isLetter(text[at + words.length])));
    if (!cut) found.push(at);
  }
  return found;
}

/** "van der" between a first name and a surname. */
const NAME_PARTICLES = /\s(?:van|von|bin|ibn)(?: (?:der|den|de|la))?\s$/u;
/**
 * Whether a part of a name would be left beside some words when they go: a first name or initials nobody named, right before them ("Radu
 * Popescu", "R. Popescu", "Dr. Radu Popescu"). A first name beside a role still says who it is.
 *
 * Inside a sentence a capital says that the word before is a name. The first word of a sentence always has one, so there it is a name unless
 * something shows that it is not: the page writes it small too, it is a day or a month, or it is one of the words sentences begin with. The
 * same holds for German nouns anywhere, where a role, a title or a listed noun may stand before a surname ("dem Anwalt Popescu"). A word no
 * list knows counts as a name, and the place is left for another proposal or the person's own words.
 */
function partOfANameLeft(text: string, place: number, words: string, detail: CleanDetail, language: string, page: PageWords, others: readonly DetailHit[]): boolean {
  const [own, person, german] = [wordsOf(words, language), isPersonRole(detail.role), languageOf(language) === "de"];
  const from = Math.max(0, place - 80);
  const near = text.slice(from, place);
  const lead = german ? near : near.replace(NAME_PARTICLES, " ");
  const last = wordsOf(lead, language).at(-1);
  if (last === undefined) return false;
  const [word, gap, letters] = [{ ...last, start: from + last.start, end: from + last.end }, lead.slice(last.end), lettersOf(last)];
  // A title or a public office there is told by its own rule.
  if (isAddressWord(word.fold, language) || isOfficeHolder(word.fold, language)) return false;
  if (person && (word.capital ? letters <= 2 : letters === 1 && !own[0]!.capital) && /^\.[\s\-]*$/u.test(gap)) return true;
  if (!/^[\s\-"”»]+$/u.test(gap)) return false;
  const opener = opensSentences(word.fold, language, /^[^.!?…\n]*\?/u.test(text.slice(place, place + 400)));
  // "Hans" is a Danish name, and "his" before a surname says nothing; so with the Italian "Mia" and "Nella".
  const said = isRoleWord(word.fold, language) || ((isArticle(word.fold, language) || isPlaceLink(word.fold, language) || isPossessive(word.fold, language)) && !(word.capital && isAlsoAName(word.fold, language)));
  if (said || (letters === 1 && opener)) return false;
  // Typed without capitals, "radu popescu" shows only by what the lists know.
  if (!word.capital) return person && own.length === 1 && !own[0]!.capital && /\p{Ll}/u.test(words) && !opener && !isAndOrWord(word.fold, language) && !goesOnAfterAComma(word.fold, language)
    && !saysWhatIsDone(word.fold, wordsOf(lead, language).at(-2)?.fold, language);
  if (own.length > 1 && (!person || !own[0]!.capital || others.some((hit) => hit.sure && hit.id !== detail.id && hit.end === word.end))) return false;
  if (isADay(text, word, language) || (page.ordinary.has(word.fold) && !isAlsoAName(word.fold, language))) return false;
  const inside = capitalOfAName(text, word, page, language);
  if (!person) return !german && inside && letters > 1;
  if (german) return !opener && !isGermanNounBeforeAName(word.fold);
  // "In Exampleford Ana Pop paid": a town. In a title every word has a capital.
  if (inside && own.length > 1 && isInAPlace(wordsOf(lead, language).at(-2)?.fold ?? "", language)) return false;
  if (inside && tellsNames(text, wordsOf(text, language))) return true;
  // Before two words of a name a third is rare, and a noun is not: "Poziția Anei Pop".
  if (own.length > 1 && (!knowsOpeners(language) || isBentIn(own[0]!, detail, language)) && !isAlsoAName(word.fold, language) && !/-/u.test(gap)) return false;
  return !opener;
}
/**
 * The same after a surname: "Popescu Radu", as papers and forms write it and Hungarian always does, or "Popescu R.". Inside a sentence a capital
 * says that the word is a name, unless the page writes it small too, or it is a day, a month, a title, a street or an office, or it begins the
 * name of another person known. In German any noun may follow a surname ("Hat Popescu Geld?"), so there the word is a name only where the
 * sentence opens with the surname, since a verb would come next, where the page writes the two the other way round as well, or where it is a
 * name whatever else it means, or a common one. In a text whose words all have capitals, and in one typed without them, only the page and the lists can tell.
 */
function followedByAName(text: string, start: number, end: number, own: readonly Word[], detail: CleanDetail, language: string, page: PageWords, others: readonly DetailHit[]): boolean {
  const tail = text.slice(end, end + 80);
  if (/^\s\p{Lu}\p{Ll}?\.(?=\s*\p{Ll}|[\s,]*$)|^\s\p{Lu}\./u.test(tail.slice(0, 12)) || (!own.at(-1)!.capital && /^\s\p{Ll}\./u.test(tail.slice(0, 3)))) return true;
  const [next] = wordsOf(tail, language);
  if (next === undefined || hasDigit(next)) return false;
  const surname = own.at(-1)!;
  // "Popescu, Radu" may be two people, unless the page writes them as one.
  if (/^,[^\S\n]+$/u.test(tail.slice(0, next.start))) return page.pairs.has(`${next.fold} ${surname.fold}`);
  if (!/^(?:[^\S\n]+["“„«]?|-)$/u.test(tail.slice(0, next.start))) return false;
  const word = { ...next, start: end + next.start, end: end + next.end };
  if (others.some((hit) => hit.sure && hit.id !== detail.id && hit.start === word.start)) return false;
  const elsewhere = page.names.has(word.fold) || page.pairs.has(`${word.fold} ${surname.fold}`);
  if (!word.capital) return !surname.capital && elsewhere;
  const alsoAName = isAlsoAName(word.fold, language) || isAFirstName(word.fold);
  if (isAddressWord(word.fold, language) || isOfficeHolder(word.fold, language) || isADay(text, word, language) || (page.ordinary.has(word.fold) && !alsoAName)) return false;
  // "Am I", "WAS POPESCU A …": one letter without a full stop.
  if (lettersOf(word) === 1 && (isArticle(word.fold, language) || opensSentences(word.fold, language, false))) return false;
  const every = wordsOf(text, language);
  // "Popescu Radu ist weg.": a statement with small words, though all its long words are names. A title has none, or no full stop.
  const states = every.some((one) => !one.capital) && (/\.["”’»)\]]*\s*$/u.test(text.slice(-12)) || every.filter((one) => lettersOf(one) > 3).length <= 2);
  if (!tellsNames(text, every) && !states) return alsoAName || elsewhere;
  return languageOf(language) !== "de" || alsoAName || page.pairs.has(`${word.fold} ${surname.fold}`) || opensASentence(text.slice(Math.max(0, start - 40), start));
}
/** Whether a first name stands in a form that says "of" or "to", which another form of the detail shows: "Anei Pop" beside "Ana Pop". */
const isBentIn = (word: Word, detail: CleanDetail, language: string): boolean => detail.forms.some((form) => {
  const other = wordsOf(form, language)[0]?.fold ?? "";
  return other !== word.fold && sameWord(word.fold, other, language) && (word.fold.startsWith(other) || (/[aая]$/u.test(other) && !/[aая]$/u.test(word.fold)));
});

/** The words right before a place, and right after it, with what stands between. */
function besideOf(text: string, start: number, end: number, language: string) {
  const [lead, tail] = [text.slice(Math.max(0, start - 200), start), text.slice(end, end + 80)];
  const [before, after] = [wordsOf(lead, language), wordsOf(tail, language)];
  return { lead, before, after, gap: lead.slice(before.at(-1)?.end ?? 0), next: tail.slice(0, after[0]?.start ?? tail.length) };
}
const PAIRED = /^\s*[,–—]\s*$/u;
/**
 * Whether a detail only says again who the words right before it name, so that they are one: "the landlord, Ana Pop, who …" where Ana Pop
 * is the landlord, "sora mea, Ana Pop, care …". The word before must say this detail's own role, or a relation ("my sister"). Then
 * - in brackets, or between a comma and the end of the sentence, or between two commas where nothing goes on with a list ("the landlord,
 *   Ana Pop, and Eva" may be three people), or
 * - with no mark at all, only where those words open the sentence as who acts: "My sister Ana Pop sued". Never "She told the landlord Ana Pop
 *   stole it", never after a bent word ("Surorii mele Ana Pop i-a furat banii"), and never with a comma only before: "With the help of the
 *   neighbour, Ana Pop stole the bike".
 */
function sameAsBefore(text: string, start: number, end: number, role: StandInRole, language: string): boolean {
  const { lead, before, after, gap, next } = besideOf(text, start, end, language);
  let at = before.length - 1;
  const says = (word: Word | undefined): boolean => word !== undefined && (saysTheRole(word.fold, role, language) || (isPersonRole(role) && isKinWord(word.fold, language)));
  while (at > 0 && isPossessive(before[at]!.fold, language) && !says(before[at])) at--;
  if (!says(before[at])) at = whoseBefore(before, at, language);
  if (!says(before[at])) return false;
  const who = before[at]!;
  // Only spaces between the words that say who it is.
  if (!/^[\p{L}\p{M}\s]*$/u.test(lead.slice(before[at]!.end, before.at(-1)!.end))) return false;
  while (at > 0 && (isPossessive(before[at - 1]!.fold, language) || isBareArticle(lead, before[at - 1]!, language)) && /^\s+$/u.test(lead.slice(before[at - 1]!.end, before[at]!.start))) at--;
  const first = before[at]!;
  if (/^\s*\($/u.test(gap)) return next.startsWith(")");
  if (PAIRED.test(gap)) {
    // A name and a comma before it, too, is a list: "Eva, the landlord, Ana Pop, …".
    if (at > 0 && before[at - 1]!.capital && /,/u.test(lead.slice(before[at - 1]!.end, first.start))) return false;
    if (/^[.!?…](?:\s|$)/u.test(next)) return true;
    const [word] = after;
    if (!PAIRED.test(next) || word === undefined || !knowsAndOr(language) || word.capital || hasDigit(word)) return false;
    // "Unlike my sister, Ana Pop, however, never paid": here the name is who the sentence goes on about.
    const aside = after.slice(0, 4).findIndex((one, index) => text[end + one.end] === "," && index < 3);
    if (aside >= 0 && !goesOnAfterAComma(word.fold, language)) return false;
    // "…, my brother": the next one of a list. In Romanian that word follows its noun, and "să" reads like one.
    const ownNext = languageOf(language) !== "ro" && isPossessive(word.fold, language);
    return !ownNext && !isAndOrWord(word.fold, language) && !isArticle(word.fold, language) && !isRoleWord(word.fold, language)
      && !heavyWordsOf(word.fold, language).some((heavy) => heavy.kind === "NEGATION");
  }
  if (!/^\s+$/u.test(gap) || after.length === 0 || !/^\s|^,\s/u.test(next)) return false;
  if (!opensAsWhoActs(who.fold, language)) return false;
  const opens = (word: Word): boolean => opensASentence(lead.slice(0, word.start)) && (word.start > 0 || start <= 200);
  return opens(first) || (at > 0 && opensAQuestion(before[at - 1]!.fold, language) && opens(before[at - 1]!) && /^\s+$/u.test(lead.slice(before[at - 1]!.end, first.start)));
}
/** Where the role stands when it is somebody's or something's: "administratorul blocului nostru", "the manager of our block". */
function whoseBefore(before: readonly Word[], at: number, language: string): number {
  if (languageOf(language) === "ro") return at > 0 && !before[at]!.capital && /..(?:ului|elui|ilor|elor|ei)$/u.test(before[at]!.fold) ? at - 1 : at;
  if (languageOf(language) !== "en" || at < 2 || before[at]!.capital) return at;
  const thing = isArticle(before[at - 1]!.fold, language) || isPossessive(before[at - 1]!.fold, language) ? at - 2 : at - 1;
  return thing > 0 && before[thing]!.fold === "of" ? thing - 1 : at;
}
/** An article and nothing more: in Portuguese "À minha irmã" is "to my sister", though without its accent it reads like "a". */
const isBareArticle = (text: string, word: Word, language: string): boolean => isArticle(word.fold, language) && !/\u0300/u.test(text.slice(word.start, word.end).normalize("NFD"));

type Named = Readonly<{ start: number; end: number; role: StandInRole }>;
/** Romanian words in a form that says "to" or "of" somebody: "surorii", "fratelui", "vecinei", "vecinilor". */
const TO_OR_OF_SOMEBODY = /(?:ei|ii|lui|lor)$/u;
/**
 * How many people some places of a text name, each place one, unless the text itself shows that the words before it are the same person: by a
 * mark on both sides of the name, or, with no mark, by a sentence that has nothing before the name but words for that person, none of them in
 * a form that could be somebody else's. It is a second reading, made of the signs and the grammar and not of `sameAsBefore`, so that a fault
 * there still shows as a person missing here.
 */
const peopleAt = (text: string, places: readonly Named[], language: string): number => places.filter((place) => isPersonRole(place.role) && !readsAsOne(text, place, language)).length;
function readsAsOne(text: string, { start, end, role }: Named, language: string): boolean {
  const { lead, before, after, gap, next } = besideOf(text, start, end, language);
  const person = (word: Word | undefined): boolean => word !== undefined && (saysTheRole(word.fold, role, language) || isKinWord(word.fold, language));
  let at = before.length - 1;
  while (at > 0 && isPossessive(before[at]!.fold, language)) at--;
  if (!person(before[at])) at = whoseBefore(before, at, language);
  if (!person(before[at])) return false;
  const [open, close] = [gap.trim(), next.trim()[0] ?? ""];
  if (open === "(") return close === ")";
  if (open !== "") return [",", "–", "—"].includes(open) && [",", "–", "—", ".", "!", "?", "…"].includes(close) && !(after[0] !== undefined && [",", "–", "—"].includes(close) && isAndOrWord(after[0].fold, language));
  if (bendsItsNouns(language) && !(languageOf(language) === "ro" && !TO_OR_OF_SOMEBODY.test(before[at]!.fold))) return false;
  return before.slice(0, at).every((word) => word.end <= sentenceStart(lead) || isBareArticle(lead, word, language) || isPossessive(word.fold, language) || opensAQuestion(word.fold, language));
}
/** Where the last sentence of some words begins. */
function sentenceStart(lead: string): number {
  let at = lead.length;
  while (at > 0 && !/[.!?…:;\n]/u.test(lead[at - 1]!)) at--;
  return at;
}

/** Why a stand-in may not stand at a place, or null: what is left beside it would say an office, a title, an article or the role twice. */
function besideProblem(text: string, start: number, end: number, put: string, role: StandInRole, language: string): EditProblem | null {
  const { lead, before, after, gap, next } = besideOf(text, start, end, language);
  const word = before.at(-1);
  if (word !== undefined && isPersonRole(role) && /^\.?\s+$/u.test(gap)) {
    // "Mayor Edna Fairlop": the text names a public figure, who is not cleaned.
    if (isOfficeHolder(word.fold, language)) return "HOLDS_AN_OFFICE";
    if (endsWithATitle(before, language)) return "TITLE_LEFT";
  }
  if (put === "") return null;
  // "Edna Fairlop, the mayor, closed it".
  const office = [",", "(", "–", "—"].includes(next.trim()) ? after.find((one) => !isArticle(one.fold, language)) : undefined;
  if (office !== undefined && isPersonRole(role) && isOfficeHolder(office.fold, language) && /^(?:\s?[,.;)!?–—]|$)/u.test(text.slice(end + office.end, end + office.end + 2))) return "HOLDS_AN_OFFICE";
  if (word !== undefined && /^\s+$/u.test(gap) && isArticle(word.fold, language) && isArticle(wordsOf(put, language)[0]!.fold, language)) return "TWO_ARTICLES";
  if (!isPersonRole(role)) return null;
  const following = after.find((one) => !isArticle(one.fold, language));
  // "The neighbour and Ana Pop": the same word for her would name two people alike.
  const [joins, beyond] = [before.at(-2), after.slice(1).find((one) => !isArticle(one.fold, language))];
  if (word !== undefined && joins !== undefined && isAndOrWord(word.fold, language) && saysTheRole(joins.fold, role, language) && ["", ","].includes(lead.slice(joins.end, word.start).trim())) return "ROLE_TWICE";
  if (after[0] !== undefined && beyond !== undefined && isAndOrWord(after[0].fold, language) && saysTheRole(beyond.fold, role, language) && ["", ","].includes(next.trim())) return "ROLE_TWICE";
  if (word !== undefined && ["", ",", "(", "–", "—"].includes(gap.trim()) && saysTheRole(word.fold, role, language)) return "ROLE_TWICE";
  return following !== undefined && [",", "(", "–", "—"].includes(next.trim()) && saysTheRole(following.fold, role, language) ? "ROLE_TWICE" : null;
}

/** The comma that closed what was set apart goes with it, unless the words after it need it. */
const withoutClosingComma = (after: string, language: string): string | null => /^,\s/u.test(after) && commaMayGoBefore(wordsOf(after.slice(1, 60), language)[0], language) ? after.slice(1) : null;
/** After words went and nothing came: no space before a mark, no double space, no comma left of a pair, no empty brackets. Only at the seam. */
function joinedEmpty(before: string, after: string, language: string): string {
  const left = before.trimEnd();
  const right = after.trimStart();
  if (left.endsWith("(") && right.startsWith(")")) return joinedEmpty(left.slice(0, -1), right.slice(1), language);
  const open = left.endsWith(",") ? withoutClosingComma(right, language) : null;
  if (open !== null) return `${left.slice(0, -1)} ${open.trimStart()}`;
  if (left.endsWith(",") && /^[,.;:!?)]/u.test(right)) return `${left.slice(0, -1)}${right}`;
  return after === "" || /^[\s.,;:!?)»”'’]/u.test(after) ? `${left}${after}` : `${before}${after}`;
}
/** The stand-in opens a sentence: it takes the capital the name had. */
function opensASentence(before: string): boolean {
  const lead = /["“„«(]$/u.test(before) ? before.slice(0, -1) : before;
  const last = lead.trimEnd();
  const gap = lead.slice(last.length);
  return last === "" || gap.includes("\n") || (gap !== "" && /[.!?…]["”’»)]?$/u.test(last));
}

export type EditedText = Readonly<{ ok: true; text: string; changes: readonly CleanChange[] }> | Readonly<{ ok: false; problem: EditProblem }>;
/**
 * One text with its replacements made by code, or why not. The AI gives an edit for each place, in order; places left with words it already
 * named get the last form it gave them. The text that comes out holds none of the details, and is no text refused at this place before.
 */
export function editedTextOf(text: string, edits: readonly CleanEdit[], details: readonly CleanDetail[], language: string, page: PageWords, refused: ReadonlySet<string> = new Set()): EditedText {
  const no = (problem: EditProblem): EditedText => Object.freeze({ ok: false, problem });
  if (edits.length === 0) return no("NOTHING_CHANGES");
  const own = languageOf(language);
  const inTitle = !tellsNames(text, wordsOf(text, language)) && /\p{Lu}/u.test(text);
  const quotations = quotationsOf(text, language);
  const inText = detailHitsOf(text, details, language, page);
  const cuts: Array<Readonly<{ start: number; end: number; put: string; words: string; role: StandInRole; closing: number }>> = [];
  const byWords = new Map<string, CleanEdit[]>();
  for (const edit of edits) byWords.set(edit.words, [...(byWords.get(edit.words) ?? []), edit]);
  // The longest words first, so that "Pop" is never cut out of "Ana Pop".
  for (const [words, group] of [...byWords].toSorted(([a], [b]) => b.length - a.length)) {
    const problem = spanProblem(words, language, page.ordinary, inTitle, numberIsNamed(text, words, language));
    // "ana pop", in a question typed without capitals, is the name another text writes with them.
    const lowered = problem === "HOLDS_OTHER_WORDS" && details.some((detail) => detail.forms.some((form) => comparedText(form, language) === comparedText(words, language)))
      // "ene", in such a question, is a part of the "Ion Ene" of another text.
      || (problem === "HOLDS_OTHER_WORDS" && typedWithoutCapitals(text, wordsOf(text, language), language) && isPartOfANameIn(words, group, language, page));
    if (problem !== null && !lowered) return no(problem);
    if (moreThanTheName(words, details, language)) return no("HOLDS_OTHER_WORDS");
    const places = placesOf(text, words, language).filter((start) => !cuts.some((cut) => cut.start <= start && start + words.length <= cut.end));
    // Every place of these words went with longer ones: there is nothing left to do for them.
    if (places.length === 0 && placesOf(text, words, language).length > 0) continue;
    if (group.length > places.length) return no("WORDS_NOT_THERE");
    if (cuts.length + places.length > CLEAN_LIMITS.placesMax) return no("TOO_LONG");
    for (const [at, place] of places.entries()) {
      const { detail, form } = group[Math.min(at, group.length - 1)]!;
      const end = place + words.length;
      const hits = inText.filter((hit) => hit.start < end && hit.end > place);
      if (!hits.some((hit) => hit.id === detail.id && hit.shared !== true)) return no("NAMES_NO_DETAIL");
      // "lui Ion": the article is the name's.
      const start = Math.min(place, ...hits.filter((hit) => hit.id === detail.id && hit.sure && hit.end >= end).map((hit) => hit.start));
      if (start < place && !/^\p{Ll}{1,5}\s$/u.test(text.slice(start, place))) return no("DETAIL_LEFT");
      // "Popescu Radu", also after an article that is the name's ("lui Popescu Radu").
      if (isPersonRole(detail.role) && followedByAName(text, place, end, wordsOf(words, language), detail, language, page, inText)) return no("ANOTHER_DETAIL");
      // A surname alone beside a first name nobody named: "Radu Pop left" is about somebody else, or about a name not fully given.
      if (partOfANameLeft(text, place, words, detail, language, page, inText) && !hits.some((hit) => hit.id === detail.id && hit.sure && hit.start < place)) return no("ANOTHER_DETAIL");
      // Initials keep their last full stop: "A.P. paid" is not "A.P" and a new sentence.
      if (/\.\p{L}$/u.test(words) && text[end] === ".") return no("WORDS_NOT_THERE");
      // The words are one person's: a form of somebody else in them would make one person of two.
      if (hits.some((hit) => hit.sure && hit.id !== detail.id && !hits.some((mine) => mine.id === detail.id && mine.start <= hit.start && hit.end <= mine.end))) return no("ANOTHER_DETAIL");
      if (cuts.some((cut) => start < cut.end && end > cut.start)) return no("OVERLAPS");
      // Words somebody else said stay as they were said.
      if (quotations.some((quote) => start < quote.end && end > quote.start)) return no("QUOTE_CHANGED");
      const beside = numberBeside(text, start, end, language);
      if (beside !== null) return no(beside);
      const phrase = form === 0 ? "" : standInsOf(own)[detail.role]?.[form - 1];
      if (phrase === undefined) return no("NO_SUCH_FORM");
      const left = besideProblem(text, start, end, phrase, detail.role, own);
      if (left !== null) return no(left);
      if (phrase === "" && !sameAsBefore(text, start, end, detail.role, own)) return no("MAY_NOT_BE_EMPTY");
      // "Ana Pop of Elm Street, Cluj, paid": the comma that closed the address goes with it.
      const closing = words.includes(",") && phrase !== "" && withoutClosingComma(text.slice(end, end + 80), own) !== null ? 1 : 0;
      // The full stop of "A.P." may also end the sentence.
      const stop = words.endsWith(".") && /^(?:$|\n|\s["“„«(]?\p{Lu})/u.test(text.slice(end, end + 4)) ? "." : "";
      // "account no. 12345678", "tel. 0722 …": that full stop ends no sentence.
      const opens = start === 0 || (opensASentence(text.slice(Math.max(0, start - 40), start)) && !(/^[+(]{0,2}\p{Nd}/u.test(words) && namedBefore(text.slice(Math.max(0, start - 60), start), own)));
      cuts.push({ start, end: end + closing, closing, role: detail.role, words: text.slice(start, end), put: `${opens && phrase !== "" ? phrase[0]!.toLocaleUpperCase(own) + phrase.slice(1) : phrase}${stop}` });
    }
  }
  let after = text;
  /** Where each stand-in stands, counted from the end of the text: what is before it is still to change. */
  const standing: Array<Readonly<{ fromEnd: number; length: number; role: StandInRole }>> = [];
  for (const cut of cuts.toSorted((a, b) => b.start - a.start)) {
    const [left, right] = [after.slice(0, cut.start), after.slice(cut.end)];
    after = cut.put === "" ? joinedEmpty(left, right, own) : `${left}${cut.put}${right}`;
    if (cut.put !== "") standing.push({ fromEnd: right.length + cut.put.length, length: cut.put.length, role: cut.role });
  }
  // As many people as before, counted from the names the text had: nobody went who was somebody else than the one named beside, and no stand-in came to stand for two.
  const people = peopleAt(text, cuts.map((cut) => ({ start: cut.start, end: cut.end - cut.closing, role: cut.role })), own);
  if (peopleAt(after, standing.map(({ fromEnd, length, role }) => ({ start: after.length - fromEnd, end: after.length - fromEnd + length, role })), own) !== people) return no("PEOPLE_CHANGED");
  if (holdsDetail(after, details, language, page)) return no("DETAIL_LEFT");
  if (refused.has(comparedText(after, language))) return no("ALREADY_REFUSED");
  return Object.freeze({ ok: true, text: after, changes: Object.freeze(cuts.toSorted((a, b) => a.start - b.start).map(({ words, put }) => Object.freeze({ words, put }))) });
}
/** Whether one small word is a part of the name of the person it is said to be, and no ordinary word of the page. */
function isPartOfANameIn(span: string, group: readonly CleanEdit[], language: string, page: PageWords): boolean {
  const [word, more] = wordsOf(span, language);
  return word !== undefined && more === undefined && !page.ordinary.has(word.fold)
    && group.every(({ detail }) => isPersonRole(detail.role) && detail.forms.some((form) => namePartsOf(form, language).some((name) => name.capital && sameWord(word.fold, name.fold, language))));
}
/**
 * In German every noun has a capital, so a capital does not say that a word is a name. Words that hold a detail's name of two words or more
 * and something else are refused there, unless the rest is a title or an address: "Ana Pop Betrug".
 */
function moreThanTheName(span: string, details: readonly CleanDetail[], language: string): boolean {
  if (languageOf(language) !== "de") return false;
  const words = wordsOf(span, language);
  if (words.some((word) => isStreetWord(word.fold, language) || endsAsAStreet(word.fold, language))) return false;
  const rest = words.filter((word) => !isAddressWord(word.fold, language) && !isArticle(word.fold, language) && !isPlaceLink(word.fold, language) && !hasDigit(word)).map((word) => word.fold);
  const names = details.flatMap((detail) => detail.forms.map((form) => namePartsOf(form, language).map((word) => word.fold)));
  return names.some((name) => name.length > 1 && name.length < rest.length && ` ${rest.join(" ")} `.includes(` ${name.join(" ")} `));
}
/** A text as compared with one refused before: its folded words. */
export const comparedText = (text: string, language: string): string => wordsOf(text, language).map((word) => word.fold).join(" ");

/* ----------------------------------------------------------------- the details of several answers */

/** Whether two details name the same thing: they share a form. */
const sameDetail = (a: CleanDetail, forms: readonly string[], language: string): boolean =>
  a.forms.some((form) => forms.some((other) => comparedText(form, language) === comparedText(other, language)));

export type JoinProblem = "ROLE_CHANGED" | "ROLE_SHARED" | "ROLE_OF_ANOTHER_KIND" | "TOO_MANY_FORMS";
/** Whether a form can be somebody's name: it has a name that is not a street's, and it is no email address. */
function mayNameAPerson(form: string, language: string): boolean {
  const [first] = namePartsOf(form, language);
  if (first === undefined || form.includes("@")) return false;
  const words = wordsOf(form, language);
  const parts = namePartsOf(form, language).length;
  const at = words.findIndex((word) => word.start === first.start);
  const street = (word: Word | undefined): boolean => word !== undefined && (isStreetWord(word.fold, language) || endsAsAStreet(word.fold, language));
  return isSpaceless(language) || !(street(first) || street(words[at - 1]) || (street(words[at + parts]) && /^\s+$/u.test(form.slice(words[at + parts - 1]!.end, words[at + parts]!.start))));
}
/** Whether a role is of another kind than what its forms say: a street for a person, a name for a phone number. */
function ofAnotherKind(role: StandInRole, forms: readonly string[], language: string): boolean {
  if (role === "EMAIL") return !forms.some((form) => form.includes("@"));
  if (role === "PHONE" || role === "NUMBER") return !forms.some((form) => /\p{Nd}/u.test(form));
  return isPersonRole(role) && !forms.some((form) => mayNameAPerson(form, language));
}
/**
 * The details of one more answer beside those already found. The same detail keeps its role and gains the new forms. Two people under one
 * role would make one person of them, and one person under two roles two: both are refused.
 */
export function joinedDetails(known: readonly CleanDetail[], found: Omit<CleanDetail, "id">, language: string, twinId?: string): Readonly<{ ok: true; details: readonly CleanDetail[]; id: string }> | Readonly<{ ok: false; problem: JoinProblem }> {
  const no = (problem: JoinProblem) => Object.freeze({ ok: false as const, problem });
  const twin = known.find((detail) => detail.id === twinId) ?? known.find((detail) => sameDetail(detail, found.forms, language));
  const fresh = found.forms.filter((form, at) => ![...(twin?.forms ?? []), ...found.forms.slice(0, at)].some((own) => comparedText(own, language) === comparedText(form, language)));
  if (known.reduce((sum, detail) => sum + detail.forms.length, 0) + fresh.length > CLEAN_LIMITS.formsInAllMax) return no("TOO_MANY_FORMS");
  if (twin !== undefined) {
    if (twin.role !== found.role) return no("ROLE_CHANGED");
    return Object.freeze({ ok: true, id: twin.id, details: Object.freeze(known.map((detail) => detail === twin ? Object.freeze({ ...twin, forms: Object.freeze([...twin.forms, ...fresh]) }) : detail)) });
  }
  if (ofAnotherKind(found.role, found.forms, language)) return no("ROLE_OF_ANOTHER_KIND");
  if (isPersonRole(found.role) && known.some((detail) => detail.role === found.role)) return no("ROLE_SHARED");
  const id = `d${String(known.length + 1)}`;
  return Object.freeze({ ok: true, id, details: Object.freeze([...known, Object.freeze({ ...found, forms: Object.freeze(fresh), id })]) });
}
