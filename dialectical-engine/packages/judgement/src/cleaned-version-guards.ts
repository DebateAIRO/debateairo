import { textReplacementProblem } from "./public-dig-check-prompt.js";
import {
  AMOUNT, ARTICLE_BEFORE_A_NAME, foldWord, heavyWordsOf, isSmallWord, isSpaceless, languageOf, sameWord, wordsOf, type HeavyKind, type Word
} from "./cleaned-version-words.js";

/**
 * WHAT CODE HOLDS A CLEANED VERSION OF A DEBATE TO. The AI names the details that cannot be public and proposes, for each place, which
 * words go and what stands in their place. It never sends a whole text, so everything outside the words it names stays by construction.
 * These guards hold the words it does name to one rule: a replacement takes a detail out or says it more generally, and does nothing else.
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
const SOURCE_PATH = /^(.*\bsources\[\])\.(.+)$/u;
/** Texts a page still makes sense without: one of several points, reasons, objections or sentences of what changed. */
const MAY_GO_PATH = new RegExp(`^(?:${["answer\\.residual_objections\\[\\]", "answer\\.nodes\\[\\]\\.claim", "answer\\.nodes\\[\\]\\.review\\.reasons\\[\\]", "map_view\\.also_raised\\[\\]",
  "branches\\.also_raised\\[\\]", "branches\\.paths\\[\\]\\.outcome\\.what_changed\\[\\]", "contributions\\[\\]\\.what_changed\\[\\]", "contributions\\[\\]\\.dig_paths\\[\\]\\.points\\[\\]",
  "reports\\[\\]\\.paths\\[\\]\\.points\\[\\]\\.text", "reports\\[\\]\\.paths\\[\\]\\.dig\\.changed\\[\\]", "reports\\[\\]\\.story\\.still_open\\[\\]"].join("|")})$`, "u");
/** What a text at a path of the page is to a cleaned version. */
export function cleanRoleOf(path: string): "SOURCE" | "FIXED" | "MAY_GO" | "STAYS" {
  return SOURCE_PATH.test(path) ? "SOURCE" : FIXED_PATH.test(path) ? "FIXED" : MAY_GO_PATH.test(path) ? "MAY_GO" : "STAYS";
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
function leavesAt(value: unknown, steps: readonly string[], at: string): readonly Readonly<{ pointer: string; text: string }>[] {
  const [step, ...rest] = steps;
  if (step === undefined) return typeof value === "string" ? [{ pointer: at, text: value }] : [];
  if (!isRecord(value)) return [];
  const key = step.replace(/\[\]$/u, "");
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
        const [, whole, member] = /^(.*\/sources\/\d+)\/(.+)$/u.exec(leaf.pointer)!;
        const source = sources.get(whole!) ?? { kind, texts: {} };
        source.texts[member!] = leaf.text;
        sources.set(whole!, source);
      } else if (role === "FIXED") fixed.push(Object.freeze({ ref: `f${String(fixed.length + 1)}`, pointer: leaf.pointer, kind, text: leaf.text, mayGo: false }));
      else texts.push(Object.freeze({ ref: `t${String(texts.length + 1)}`, pointer: leaf.pointer, kind, text: leaf.text, mayGo: role === "MAY_GO" }));
    }
  }
  return Object.freeze({ language, texts: Object.freeze(texts), fixed: Object.freeze(fixed), sources: Object.freeze([...sources].map(([pointer, source], at) =>
    Object.freeze({ ref: `s${String(at + 1)}`, pointer, kind: source.kind, link: source.texts.link ?? null, texts: Object.freeze(source.texts) }))) });
}

/* ----------------------------------------------------------------- finding a detail */

/** Why a place changes, as the AI says it: a private person, the person who asked, or the content rules. */
export const CLEAN_DETAIL_REASONS = Object.freeze(["PRIVATE_PERSON", "THE_PERSON_THEMSELVES", "CONTENT_RULES"] as const);
export type CleanDetailReason = typeof CLEAN_DETAIL_REASONS[number];
/** One thing that cannot be public: every way the texts say it, and what stands in its place ("" when nothing does). */
export type CleanDetail = Readonly<{ id: string; reason: CleanDetailReason; forms: readonly string[]; standIn: string }>;
/**
 * Where a text holds a detail. SURE: one of its forms, however it is cased, accented, spaced or bent. MAYBE: one word of a name alone
 * ("Pop" of "Ana Pop"), which can be somebody or something else, so an AI decides.
 */
export type DetailHit = Readonly<{ id: string; start: number; end: number; sure: boolean }>;

const digitsOf = (text: string): string => foldWord(text).replace(/[^0-9]/gu, "");
/** A run of digits as people write a phone or an identity number: figures with single spaces, dots, dashes, slashes or brackets between. */
const DIGIT_RUN = /\p{Nd}(?:[\s().\-/\u2010-\u2015]{0,2}\p{Nd}){4,}/gu;
/** The last figures two spellings of one number share ("0722 123 456", "+40 722 123 456"). */
const SAME_NUMBER_DIGITS = 9;
/** A form shorter than this, spaces apart, is not looked for written together: too many ordinary words hold it. */
const TOGETHER_MIN_LETTERS = 6;

/** Whether a sentence ends between two words. */
const sentenceBetween = (text: string, a: Word, b: Word): boolean => [...a.fold].length > 2 && /[.!?…]\s|[。！？]/u.test(text.slice(a.end, b.start + 1));

function formHits(text: string, words: readonly Word[], form: string, detail: CleanDetail, language: string): readonly DetailHit[] {
  const hits: DetailHit[] = [];
  const hit = (start: number, end: number, sure: boolean): void => { hits.push(Object.freeze({ id: detail.id, start, end, sure })); };
  const personal = detail.reason !== "CONTENT_RULES";
  const number = digitsOf(form);
  if (personal && number.length >= 5) {
    const tail = number.slice(-SAME_NUMBER_DIGITS);
    for (const run of text.matchAll(DIGIT_RUN)) if (digitsOf(run[0]).endsWith(tail)) hit(run.index, run.index + run[0].length, true);
  }
  const wanted = wordsOf(form, language);
  if (wanted.length === 0) return hits;
  const cased = wanted.some((word) => word.capital);
  // A form with a full stop of its own ("str. Izvorului 8") is looked for over one; any other form ends where a sentence does.
  const overEnds = wanted.some((word, index) => index > 0 && sentenceBetween(form, wanted[index - 1]!, word));
  const cutBySentence = (window: readonly Word[]): boolean => !overEnds && window.some((word, index) => index > 0 && sentenceBetween(text, window[index - 1]!, word));
  const same = (word: Word, name: Word): boolean => sameWord(word.fold, name.fold, language) && (word.fold === name.fold || !name.capital || word.capital);
  // One lower-case word alone ("baker") is an ordinary word: finding it says nothing sure.
  const sureAlone = wanted.length > 1 || cased || isSpaceless(language) || !/\p{Ll}/u.test(form);
  const orders = personal && cased && wanted.length === 2 && wanted.every((word) => word.capital) ? [wanted, [wanted[1]!, wanted[0]!]] : [wanted];
  for (let at = 0; at + wanted.length <= words.length; at++) {
    if (!orders.some((order) => order.every((name, index) => same(words[at + index]!, name)))) continue;
    const window = words.slice(at, at + wanted.length);
    if (!cutBySentence(window)) hit(window[0]!.start, window.at(-1)!.end, sureAlone);
  }
  // Written together or apart ("AnaPop", "A n a P o p", "ana.pop"): the letters alone, from the start of a word to the end of one, or inside one word.
  const together = wanted.map((word) => word.fold).join("");
  if ([...together].length >= TOGETHER_MIN_LETTERS || (isSpaceless(language) && [...together].length >= 2)) {
    const starts: number[] = [];
    let letters = "";
    for (const word of words) { starts.push(letters.length); letters += word.fold; }
    for (let from = letters.indexOf(together); from >= 0; from = letters.indexOf(together, from + 1)) {
      const first = starts.findLastIndex((start) => start <= from);
      const last = starts.findLastIndex((start) => start < from + together.length);
      if (cutBySentence(words.slice(first, last + 1))) continue;
      const whole = starts[first] === from && starts[last]! + words[last]!.fold.length === from + together.length;
      if (whole || first === last || isSpaceless(language)) hit(words[first]!.start, words[last]!.end, sureAlone);
    }
  }
  if (!personal) return hits;
  const names = wanted.length > 1 || !sureAlone ? wanted.filter((word) => [...word.fold].length >= (isSpaceless(language) ? 2 : 3) && !/^[0-9]+$/u.test(word.fold)
    && (cased ? word.capital : wanted.length <= 4)) : [];
  for (const word of words) if (names.some((name) => same(word, name) && (!name.capital || word.capital))) hit(word.start, word.end, false);
  return hits;
}

/** Every place a text holds one of the details, in order; a MAYBE inside a SURE of the same detail is not told twice. */
export function detailHitsOf(text: string, details: readonly CleanDetail[], language: string): readonly DetailHit[] {
  const words = wordsOf(text, language);
  const before = ARTICLE_BEFORE_A_NAME.get(languageOf(language));
  const hits = details.flatMap((detail) => detail.forms.flatMap((form) => formHits(text, words, form, detail, language))).map((hit) => {
    const lead = before === undefined ? undefined : words.findLast((word) => word.end <= hit.start);
    return lead !== undefined && before!.has(lead.fold) && /^\s+$/u.test(text.slice(lead.end, hit.start)) ? Object.freeze({ ...hit, start: lead.start }) : hit;
  });
  const sure = hits.filter((hit) => hit.sure);
  const maybe = hits.filter((hit) => !hit.sure && !sure.some((one) => one.start <= hit.start && hit.end <= one.end));
  const seen = new Set<string>();
  return Object.freeze([...sure, ...maybe].sort((a, b) => a.start - b.start || b.end - a.end)
    .filter((hit) => { const key = `${hit.id}:${String(hit.start)}:${String(hit.end)}`; if (seen.has(key)) return false; seen.add(key); return true; }));
}
/** Whether a text surely holds a detail. A caller that shows a text from outside the page (a path left out before Start) asks this first. */
export const holdsDetail = (text: string, details: readonly CleanDetail[], language: string): boolean => detailHitsOf(text, details, language).some((hit) => hit.sure);

/**
 * The texts of one list that hold a detail only together: its first half ends one text and its second half opens the next. Both are named.
 */
export function detailsAcrossTexts(texts: readonly CleanText[], details: readonly CleanDetail[], language: string): ReadonlySet<string> {
  const found = new Set<string>();
  const listOf = (text: CleanText): string => text.pointer.replace(/\/\d+(?=\/[^/]*$|$)/u, "/*");
  texts.forEach((text, at) => {
    const next = texts[at + 1];
    if (next === undefined || listOf(next) !== listOf(text) || !text.pointer.includes("/", 1)) return;
    const seam = text.text.length;
    // The last mark of the first text goes, so that a full stop between the two does not hide what they say together.
    const joined = `${text.text.replace(/[.!?…。]+\s*$/u, (end) => " ".repeat(end.length))} ${next.text}`;
    if (detailHitsOf(joined, details, language).some((hit) => hit.sure && hit.start < seam && hit.end > seam + 1)) { found.add(text.ref); found.add(next.ref); }
  });
  return found;
}

/* ----------------------------------------------------------------- what an AI's detail may be */

/** The limits of a proposal. A form or a stand-in longer than these is a sentence of the debate, not a detail. */
export const CLEAN_LIMITS = Object.freeze({ detailsMax: 24, formsMax: 12, formMaxChars: 200, formMaxWords: 14, standInMaxChars: 60, standInMaxWords: 7,
  /** How much longer than the words it replaces a replacement may be: a stand-in is a few words, a name can be three letters. */
  growthMaxChars: 24,
  /** How many small words ("a", "the") one replacement may bring or drop beside its detail. */
  smallWordsMax: 3,
  textMaxChars: 20_000 });

export type DetailProblem = "NO_FORM" | "FORM_TOO_LONG" | "HOLDS_A_NEGATION" | "HOLDS_AN_AMOUNT" | "HOLDS_AN_OFFICE" | "HOLDS_A_NUMBER"
  | "STAND_IN_TOO_LONG" | "STAND_IN_NOT_PLAIN" | "STAND_IN_ADDS_A_NUMBER" | "STAND_IN_ADDS_A_NEGATION" | "STAND_IN_ADDS_AN_OFFICE" | "STAND_IN_ADDS_A_NAME" | "STAND_IN_IS_THE_DETAIL";

/** A quotation mark, a line end or the end of a sentence: no stand-in has one. */
const NOT_PLAIN = /["“”„«»‹›「」『』\n\r.!?;:…。！？@\\/<>{}[\]|]/u;
const heavyIn = (text: string, language: string, kind: HeavyKind): readonly string[] => heavyWordsOf(text, language).filter((word) => word.kind === kind).map((word) => word.fold);

/**
 * Why a detail is not one, or null. A form that says "not", states an amount or names a public office would let a claim go out under the
 * name of a detail; a stand-in that brings a number, a "not", an office or a name would let one in. `pageWords`: every word of the page,
 * folded, so that a stand-in may use a capitalised word the page already has.
 */
export function detailProblem(detail: CleanDetail, language: string, pageWords: ReadonlySet<string>): DetailProblem | null {
  if (detail.forms.length === 0 || detail.forms.some((form) => wordsOf(form, language).length === 0)) return "NO_FORM";
  for (const form of detail.forms) {
    if (form.length > CLEAN_LIMITS.formMaxChars || (!isSpaceless(language) && wordsOf(form, language).length > CLEAN_LIMITS.formMaxWords)) return "FORM_TOO_LONG";
    if (heavyIn(form, language, "NEGATION").length > 0) return "HOLDS_A_NEGATION";
    if (form.match(AMOUNT) !== null) return "HOLDS_AN_AMOUNT";
    if (heavyIn(form, language, "OFFICE").length > 0) return "HOLDS_AN_OFFICE";
    if (detail.reason === "CONTENT_RULES" && heavyIn(form, language, "NUMBER").length > 0) return "HOLDS_A_NUMBER";
  }
  const { standIn } = detail;
  if (standIn === "") return null;
  if (standIn.length > CLEAN_LIMITS.standInMaxChars || (!isSpaceless(language) && wordsOf(standIn, language).length > CLEAN_LIMITS.standInMaxWords)) return "STAND_IN_TOO_LONG";
  if (NOT_PLAIN.test(standIn) || textReplacementProblem(CLEAN_LIMITS.standInMaxChars, "", standIn) === "HIDDEN_CHARACTERS" || standIn.trim() !== standIn) return "STAND_IN_NOT_PLAIN";
  for (const [kind, problem] of [["NUMBER", "STAND_IN_ADDS_A_NUMBER"], ["NEGATION", "STAND_IN_ADDS_A_NEGATION"], ["OFFICE", "STAND_IN_ADDS_AN_OFFICE"]] as const) {
    if (heavyIn(standIn, language, kind).length > 0) return problem;
  }
  if (detailHitsOf(standIn, [detail], language).length > 0) return "STAND_IN_IS_THE_DETAIL";
  if (wordsOf(standIn, language).some((word) => word.capital && !pageWords.has(word.fold))) return "STAND_IN_ADDS_A_NAME";
  return null;
}

/* ----------------------------------------------------------------- what one replacement may do */

/** One replacement in one text: these words, exactly as they stand there, become those ("" when nothing stands in their place). */
export type CleanEdit = Readonly<{ words: string; put: string }>;
export type EditProblem = "WORDS_NOT_THERE" | "OVERLAPS" | "NAMES_NO_DETAIL" | "NOTHING_CHANGES" | "TOO_LONG" | "HIDDEN_CHARACTERS" | "NEW_DETAIL" | "NEGATION_CHANGED"
  | "NUMBER_CHANGED" | "AMOUNT_CHANGED" | "OFFICE_CHANGED" | "WORDS_LOST" | "WORDS_ADDED" | "WHO_CHANGED" | "QUOTE_CHANGED" | "DETAIL_LEFT" | "NOTHING_LEFT" | "ALREADY_REFUSED";

const QUOTED = /“[^”]*”|„[^”“]*[”“]|«[^»]*»|"[^"]*"|「[^」]*」|『[^』]*』/gu;
/** A quotation of this many words or more is somebody's words, not a name in quotation marks ("Unirea"). */
const QUOTED_WORDS_MIN = 4;
const quotationsOf = (text: string, language: string): readonly Readonly<{ start: number; end: number }>[] => [...text.matchAll(QUOTED)]
  .filter((match) => wordsOf(match[0], language).length >= QUOTED_WORDS_MIN).map((match) => ({ start: match.index, end: match.index + match[0].length }));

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

/** The first of a list's items not found, in order, in another. */
function leftOut<T>(wanted: readonly T[], given: readonly T[], same: (a: T, b: T) => boolean): readonly T[] {
  let at = 0;
  return wanted.filter((item) => {
    const found = given.findIndex((other, index) => index >= at && same(item, other));
    if (found < 0) return true;
    at = found + 1;
    return false;
  });
}

/**
 * Why one replacement may not be made, or null. `hits`: the details inside `words`. The rule, in this order:
 *  - it takes out or covers a named detail, brings no invisible sign, address or link, and is no longer than a stand-in needs;
 *  - its negations, amounts and public offices are the same before and after, in order; a number goes only as part of a detail, and none comes;
 *  - every word that is not part of a detail stays, in order (a few small words such as "the" may go);
 *  - every word it brings is one it had, or a stand-in's (a few small words may come);
 *  - the stand-ins of two people stand in the order the people did.
 */
export function editProblem(edit: CleanEdit, details: readonly CleanDetail[], language: string): EditProblem | null {
  const { words, put } = edit;
  if (words === put) return "NOTHING_CHANGES";
  if (put.length > words.length + CLEAN_LIMITS.growthMaxChars) return "TOO_LONG";
  if (put !== "") {
    const problem = textReplacementProblem(CLEAN_LIMITS.textMaxChars, words, put);
    if (problem === "HIDDEN_CHARACTERS") return problem;
    if (problem === "NEW_DETAIL") return /\p{Nd}/u.test(put) ? "NUMBER_CHANGED" : "NEW_DETAIL";
  }
  const hits = detailHitsOf(words, details, language);
  if (hits.length === 0) return "NAMES_NO_DETAIL";
  const inDetail = (at: Readonly<{ start: number; end: number }>): boolean => hits.some((hit) => hit.start <= at.start && at.end <= hit.end);
  const before = heavyWordsOf(words, language);
  const after = heavyWordsOf(put, language);
  const of = (list: typeof before, kind: HeavyKind) => list.filter((word) => word.kind === kind);
  const sameHeavy = (a: Readonly<{ fold: string }>, b: Readonly<{ fold: string }>): boolean => a.fold === b.fold;
  const exactly = (kind: HeavyKind): boolean => of(before, kind).length === of(after, kind).length && leftOut(of(before, kind), of(after, kind), sameHeavy).length === 0;
  if (!exactly("NEGATION")) return "NEGATION_CHANGED";
  const amounts = (text: string): readonly string[] => (text.match(AMOUNT) ?? []).map((amount) => foldWord(amount).replace(/\s+/gu, ""));
  if (amounts(words).join("|") !== amounts(put).join("|")) return "AMOUNT_CHANGED";
  if (!exactly("OFFICE")) return "OFFICE_CHANGED";
  if (leftOut(of(after, "NUMBER"), of(before, "NUMBER"), sameHeavy).length > 0) return "NUMBER_CHANGED";
  if (leftOut(of(before, "NUMBER"), of(after, "NUMBER"), sameHeavy).some((number) => !inDetail(number))) return "NUMBER_CHANGED";
  const had = wordsOf(words, language);
  const has = wordsOf(put, language);
  const bent = (a: Word, b: Word): boolean => sameWord(a.fold, b.fold, language) || sameWord(b.fold, a.fold, language);
  const lost = leftOut(had.filter((word) => !inDetail(word)), has, bent);
  if (lost.some((word) => !isSmallWord(word, language)) || lost.length > CLEAN_LIMITS.smallWordsMax) return "WORDS_LOST";
  const near = details.filter((detail) => hits.some((hit) => hit.id === detail.id));
  const added = has.filter((word) => ![...had, ...near.flatMap((detail) => wordsOf(detail.standIn, language))].some((known) => bent(word, known)));
  if (added.some((word) => !isSmallWord(word, language)) || added.length > CLEAN_LIMITS.smallWordsMax) return "WORDS_ADDED";
  // Two people in one replacement stay in the order they were in: "Ana sued Eva" never becomes "the neighbour sued the tenant".
  const standIns = near.filter((detail) => detail.standIn !== "").map((detail) => ({ ...detail, forms: [wordsOf(detail.standIn, language).filter((word) => !isSmallWord(word, language))
    .map((word) => word.fold).join(" ")] }));
  const [was, is] = [hits.map((hit) => hit.id), detailHitsOf(put, standIns, language).map((hit) => hit.id)];
  if (new Set(is).size > 1 && leftOut(is, was, (a, b) => a === b).length > 0) return "WHO_CHANGED";
  return null;
}

/** After words went and nothing came: no space before a comma, no double space. Only at the seam; the rest of the text is not touched. */
function joinedAt(before: string, put: string, after: string): string {
  if (put !== "") return `${before}${put}${after}`;
  if (/\s$/u.test(before) && (after === "" || /^[\s.,;:!?)»”]/u.test(after))) return `${before.replace(/\s+$/u, "")}${after}`;
  return before === "" ? after.replace(/^\s+/u, "") : `${before}${after}`;
}

/** A text shorter than a third of what it was, in words, is no longer that text. */
const WORDS_LEFT_MIN = 1 / 3;
export type EditedText = Readonly<{ ok: true; text: string; hits: readonly DetailHit[] }> | Readonly<{ ok: false; problem: EditProblem }>;
/**
 * One text with its replacements made, or why not. Each replacement is made at every place its words stand in the text. The text that
 * comes out holds none of the details, however written, and is no text refused at this place before (`refused`, folded).
 */
export function editedTextOf(text: string, edits: readonly CleanEdit[], details: readonly CleanDetail[], language: string, refused: ReadonlySet<string> = new Set()): EditedText {
  const no = (problem: EditProblem): EditedText => Object.freeze({ ok: false, problem });
  if (edits.length === 0) return no("NOTHING_CHANGES");
  const cuts: Array<Readonly<{ start: number; end: number; put: string }>> = [];
  const quotations = quotationsOf(text, language);
  for (const edit of edits) {
    const places = placesOf(text, edit.words, language);
    if (places.length === 0) return no("WORDS_NOT_THERE");
    const problem = editProblem(edit, details, language);
    if (problem !== null) return no(problem);
    for (const start of places) {
      const end = start + edit.words.length;
      // Words somebody else said stay as they were said: a quotation goes whole or not at all.
      if (quotations.some((quote) => start < quote.end && end > quote.start && !(start <= quote.start && end >= quote.end))) return no("QUOTE_CHANGED");
      if (quotationsOf(edit.put, language).length > 0) return no("QUOTE_CHANGED");
      if (cuts.some((cut) => start < cut.end && end > cut.start)) return no("OVERLAPS");
      cuts.push({ start, end, put: edit.put });
    }
  }
  let after = text;
  for (const cut of cuts.toSorted((a, b) => b.start - a.start)) after = joinedAt(after.slice(0, cut.start), cut.put, after.slice(cut.end));
  if (after.trim() === "" || wordsOf(after, language).length < wordsOf(text, language).length * WORDS_LEFT_MIN) return no("NOTHING_LEFT");
  if (holdsDetail(after, details, language)) return no("DETAIL_LEFT");
  if (refused.has(comparedText(after, language))) return no("ALREADY_REFUSED");
  return Object.freeze({ ok: true, text: after, hits: detailHitsOf(after, details, language) });
}
/** A text as compared with one refused before: its folded words. */
export const comparedText = (text: string, language: string): string => wordsOf(text, language).map((word) => word.fold).join(" ");

/* ----------------------------------------------------------------- the details of several answers */

/** The words a detail is known by: those with a capital, or every word in a script that has none. */
const nameWordsOf = (detail: CleanDetail, language: string): readonly string[] => detail.forms.flatMap((form) =>
  wordsOf(form, language).filter((word) => word.capital || !/\p{Ll}/u.test(form)).map((word) => word.fold));
/** Whether two details name the same thing: they share a form. */
export const sameDetail = (a: CleanDetail, b: CleanDetail, language: string): boolean =>
  a.forms.some((form) => b.forms.some((other) => comparedText(form, language) === comparedText(other, language)));

export type JoinProblem = "STAND_IN_CHANGED" | "STAND_IN_SHARED";
/**
 * The details of one more answer beside those already found. The same detail keeps the stand-in it has and gains the new forms, however many. Two
 * different people under one stand-in would make one person of them, and one person under two stand-ins two: both are refused.
 */
export function joinedDetails(known: readonly CleanDetail[], found: CleanDetail, language: string): Readonly<{ ok: true; details: readonly CleanDetail[]; id: string }> | Readonly<{ ok: false; problem: JoinProblem }> {
  const standIn = comparedText(found.standIn, language);
  const twin = known.find((detail) => sameDetail(detail, found, language));
  if (twin !== undefined) {
    if (standIn !== "" && comparedText(twin.standIn, language) !== standIn) return Object.freeze({ ok: false, problem: "STAND_IN_CHANGED" });
    const forms = [...twin.forms, ...found.forms.filter((form) => !twin.forms.some((own) => comparedText(own, language) === comparedText(form, language)))];
    return Object.freeze({ ok: true, id: twin.id, details: Object.freeze(known.map((detail) => detail === twin ? Object.freeze({ ...twin, forms: Object.freeze(forms) }) : detail)) });
  }
  const names = nameWordsOf(found, language);
  const shared = standIn !== "" && found.reason !== "CONTENT_RULES" && known.some((detail) => detail.reason !== "CONTENT_RULES" && comparedText(detail.standIn, language) === standIn
    && !nameWordsOf(detail, language).some((name) => names.some((other) => sameWord(name, other, language) || sameWord(other, name, language))));
  if (shared) return Object.freeze({ ok: false, problem: "STAND_IN_SHARED" });
  const id = `d${String(known.length + 1)}`;
  return Object.freeze({ ok: true, id, details: Object.freeze([...known, Object.freeze({ ...found, id })]) });
}
