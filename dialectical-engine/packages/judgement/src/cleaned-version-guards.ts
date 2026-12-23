import {
  AMOUNT, ARTICLE_BEFORE_A_NAME, commaMayGoBefore, endsAsAStreet, foldWord, heavyWordsOf, isAddressWord, isArticle, isPlaceLink, isPossessive, isRoleWord, isSpaceless, languageOf, sameWord, wordsOf, type Word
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
/** A text inside a web source. */
const inASource = (path: string): boolean => path.split(".").slice(0, -1).includes("sources[]");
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
        const own = parts.lastIndexOf("sources") + 2;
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

/** What the page itself shows of its words: those it writes with a small letter, and those it writes with a capital inside a sentence and never with a small one. */
export type PageWords = Readonly<{ ordinary: ReadonlySet<string>; names: ReadonlySet<string> }>;
export function pageWordsOf(texts: readonly string[], language: string): PageWords {
  const [ordinary, names] = [new Set<string>(), new Set<string>()];
  for (const text of texts) {
    const words = wordsOf(text, language);
    const cased = tellsNames(text, words);
    for (const [at, word] of words.entries()) if (!word.capital) ordinary.add(word.fold); else if (cased && at > 0 && !startsASentence(text, word.start)) names.add(word.fold);
  }
  for (const word of ordinary) names.delete(word);
  return Object.freeze({ ordinary, names });
}
const NO_WORDS: PageWords = Object.freeze({ ordinary: new Set<string>(), names: new Set<string>() });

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

/** Whether a word that starts at `at` owes its capital to its place: after a full stop, a colon, a closing mark or a line end. */
function startsASentence(text: string, at: number): boolean {
  const lead = text.slice(Math.max(0, at - 40), at);
  const last = lead.trimEnd();
  return lead.slice(last.length).includes("\n") || /[.!?…:;»”"“„«]$/u.test(last);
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
    if (beside < at && heavyWordsOf(word.fold, language).some((heavy) => heavy.kind === "OFFICE")) return true;
    // In German every noun has a capital. The first word of a sentence always has one: there the page must show elsewhere that it is a name.
    return word.capital && languageOf(language) !== "de" && !isAddressWord(word.fold, language) && !isArticle(word.fold, language)
      && ((beside > 0 && !startsASentence(text, word.start)) || page.names.has(word.fold));
  };
  const hits: DetailHit[] = [];
  for (const [at, word] of words.entries()) {
    for (const { id, names } of namesLike(word)) {
      const found = names.filter((name) => !cased || !name.word.capital || word.capital);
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

export type SpanProblem = "NO_NAME_IN_IT" | "TOO_LONG" | "HOLDS_OTHER_WORDS" | "HOLDS_OTHER_SIGNS" | "HOLDS_A_NEGATION" | "HOLDS_AN_AMOUNT" | "HOLDS_AN_OFFICE" | "HOLDS_A_NUMBER" | "OVER_A_SENTENCE";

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
 * word is a name (a capital, where the script has them), a figure of an address or a long number, or a word of the closed lists: an
 * article, a word of place between names, a word such as "street" or "Dr". So no verb, no "who lied to us", no "2 years" can go with a name.
 * `ordinary`: the words the page writes with a small letter; a capital that only opens a sentence is told by them.
 * In a script without capitals code cannot tell a name from another short word: there it bounds the length, and the check is asked.
 */
export function spanProblem(span: string, language: string, ordinary: ReadonlySet<string>, inTitle: boolean): SpanProblem | null {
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
  const longNumber = (word: Word): boolean => [...span.matchAll(DIGIT_RUN)].some((run) => run.index <= word.start && word.end <= run.index + run[0].length);
  // An email address is one thing, however many words are in it.
  const emails = inAnEmail(span);
  const names = words.filter((word) => !plain(word) && !hasDigit(word) && !emails(word));
  const address = words.some((word) => isAddressWord(word.fold, language) || endsAsAStreet(word.fold, language));
  if (words.some((word) => hasDigit(word) && !longNumber(word) && !address && !emails(word))) return "HOLDS_A_NUMBER";
  if (cased) {
    if (names.some((word) => !word.capital)) return "HOLDS_OTHER_WORDS";
    // The first word may owe its capital to the sentence, and in a title every word does.
    if (names.some((word, at) => (inTitle || at === 0) && ordinary.has(word.fold))) return "HOLDS_OTHER_WORDS";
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
export type EditProblem = SpanProblem | "WORDS_NOT_THERE" | "OVERLAPS" | "NAMES_NO_DETAIL" | "ANOTHER_DETAIL" | "NO_SUCH_FORM" | "MAY_NOT_BE_EMPTY" | "NOTHING_CHANGES" | "QUOTE_CHANGED" | "DETAIL_LEFT" | "ALREADY_REFUSED";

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

/** One name word that comes right after a word with a capital of its own, which no list and no other text of the page shows to be an ordinary one. */
function partOfAName(text: string, place: number, words: string, language: string, ordinary: ReadonlySet<string>): boolean {
  if (languageOf(language) === "de" || wordsOf(words, language).length !== 1) return false;
  const lead = text.slice(Math.max(0, place - 80), place);
  const word = wordsOf(lead, language).at(-1);
  return word !== undefined && word.capital && lettersOf(word) > 1 && /^[\s-]+$/u.test(lead.slice(word.end)) && !ordinary.has(word.fold)
    && !isArticle(word.fold, language) && !isPlaceLink(word.fold, language) && !isAddressWord(word.fold, language) && !isPossessive(word.fold, language) && !isRoleWord(word.fold, language);
}
/**
 * Whether a detail may go with nothing in its place. Only where the sentence keeps who did what without it: right after a word that already
 * says who it is ("my sister Ana Pop"), or set apart by commas or brackets ("sora mea, Ana Pop, care"). Never "hit Eva Rusu in the hall".
 */
function mayGoEmpty(text: string, start: number, end: number, language: string): boolean {
  const lead = text.slice(Math.max(0, start - 200), start);
  const before = wordsOf(lead, language);
  let at = before.length - 1;
  const [left, right] = [lead.trimEnd(), text.slice(end, end + 40).trimStart()];
  if (left.endsWith("(") && right.startsWith(")")) return true;
  // Between commas it says more of the word before; after another name it may be the next one of a list ("Dan, Ana Pop, and Eva").
  if (/[,–]$/u.test(left) && /^[,–]/u.test(right) && at >= 0 && languageOf(language) !== "de" && !before[at]!.capital && /\p{Ll}/u.test(lead.slice(before[at]!.start, before[at]!.end))) return true;
  if (at < 0 || !/^,?\s*$/u.test(lead.slice(before[at]!.end))) return false;
  while (at > 0 && isPossessive(before[at]!.fold, language) && !isRoleWord(before[at]!.fold, language)) at--;
  return isRoleWord(before[at]!.fold, language);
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
  const cuts: Array<Readonly<{ start: number; end: number; put: string; words: string }>> = [];
  const byWords = new Map<string, CleanEdit[]>();
  for (const edit of edits) byWords.set(edit.words, [...(byWords.get(edit.words) ?? []), edit]);
  // The longest words first, so that "Pop" is never cut out of "Ana Pop".
  for (const [words, group] of [...byWords].toSorted(([a], [b]) => b.length - a.length)) {
    const problem = spanProblem(words, language, page.ordinary, inTitle);
    // "ana pop", in a question typed without capitals, is the name another text writes with them.
    const lowered = problem === "HOLDS_OTHER_WORDS" && details.some((detail) => detail.forms.some((form) => comparedText(form, language) === comparedText(words, language)));
    if (problem !== null && !lowered) return no(problem);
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
      // A surname alone after a first name nobody named: "Radu Pop left" is about somebody else, or about a name not fully given.
      if (partOfAName(text, place, words, language, page.ordinary) && !hits.some((hit) => hit.id === detail.id && hit.sure && hit.start < place)) return no("ANOTHER_DETAIL");
      // Initials keep their last full stop: "A.P. paid" is not "A.P" and a new sentence.
      if (/\.\p{L}$/u.test(words) && text[end] === ".") return no("WORDS_NOT_THERE");
      // The words are one person's: a form of somebody else in them would make one person of two.
      if (hits.some((hit) => hit.sure && hit.id !== detail.id && !hits.some((mine) => mine.id === detail.id && mine.start <= hit.start && hit.end <= mine.end))) return no("ANOTHER_DETAIL");
      if (cuts.some((cut) => start < cut.end && end > cut.start)) return no("OVERLAPS");
      // Words somebody else said stay as they were said.
      if (quotations.some((quote) => start < quote.end && end > quote.start)) return no("QUOTE_CHANGED");
      const phrase = form === 0 ? "" : standInsOf(own)[detail.role]?.[form - 1];
      if (phrase === undefined) return no("NO_SUCH_FORM");
      if (phrase === "" && !mayGoEmpty(text, start, end, language)) return no("MAY_NOT_BE_EMPTY");
      // "Ana Pop of Elm Street, Cluj, paid": the comma that closed the address goes with it.
      const closing = words.includes(",") && phrase !== "" && withoutClosingComma(text.slice(end, end + 80), own) !== null ? 1 : 0;
      // The full stop of "A.P." may also end the sentence.
      const stop = words.endsWith(".") && /^(?:$|\n|\s["“„«(]?\p{Lu})/u.test(text.slice(end, end + 4)) ? "." : "";
      const opens = start === 0 || opensASentence(text.slice(Math.max(0, start - 40), start));
      cuts.push({ start, end: end + closing, words: text.slice(start, end), put: `${opens && phrase !== "" ? phrase[0]!.toLocaleUpperCase(own) + phrase.slice(1) : phrase}${stop}` });
    }
  }
  let after = text;
  for (const cut of cuts.toSorted((a, b) => b.start - a.start)) {
    const [left, right] = [after.slice(0, cut.start), after.slice(cut.end)];
    after = cut.put === "" ? joinedEmpty(left, right, own) : `${left}${cut.put}${right}`;
  }
  if (holdsDetail(after, details, language, page)) return no("DETAIL_LEFT");
  if (refused.has(comparedText(after, language))) return no("ALREADY_REFUSED");
  return Object.freeze({ ok: true, text: after, changes: Object.freeze(cuts.toSorted((a, b) => a.start - b.start).map(({ words, put }) => Object.freeze({ words, put }))) });
}
/** A text as compared with one refused before: its folded words. */
export const comparedText = (text: string, language: string): string => wordsOf(text, language).map((word) => word.fold).join(" ");

/* ----------------------------------------------------------------- the details of several answers */

/** Whether two details name the same thing: they share a form. */
const sameDetail = (a: CleanDetail, forms: readonly string[], language: string): boolean =>
  a.forms.some((form) => forms.some((other) => comparedText(form, language) === comparedText(other, language)));

export type JoinProblem = "ROLE_CHANGED" | "ROLE_SHARED" | "TOO_MANY_FORMS";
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
  if (isPersonRole(found.role) && known.some((detail) => detail.role === found.role)) return no("ROLE_SHARED");
  const id = `d${String(known.length + 1)}`;
  return Object.freeze({ ok: true, id, details: Object.freeze([...known, Object.freeze({ ...found, forms: Object.freeze(fresh), id })]) });
}
