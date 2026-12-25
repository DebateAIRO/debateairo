import { DigStillOpenSchema, END_GAME_LIMITS } from "@debateai/contract";
import { cutOnWholeCharacters, replyProseFieldsAt } from "@debateai/kernel";
import type { ModelJsonRepair } from "@debateai/providers";
import type { EndGameDraft } from "./end-game.js";
import { markedLineOf, onOneLine, withoutMarks } from "./end-game-prompts.js";

/**
 * AN END GAME'S REPLY, READ GENEROUSLY. A reply is paid for when it arrives, so code mends its form before anybody is asked again: a small
 * member written another way than asked (which line, which entry, a line's state) never costs the reply it stands in, and one finding that
 * says nothing never costs the others. What is mended is only ever the form or the place a text points at. A text a person reads keeps its
 * words, but for the marks that mean nothing to them (L3, N4), which are told in the words they stand for.
 *
 * Every mend is named (`END_GAME_REPLY_REPAIRS`, packages/providers model-json.ts) and stored with the reply. A reply as asked passes
 * through untouched. What stays refused is what only the AI can give: a finding with no text or that nobody can tell from "I found nothing",
 * an answer without its texts.
 */

export type ReplyRepairs = Set<ModelJsonRepair>;
type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
/** Nothing said: no value, an empty text, or a text that only spells the form's own null. */
const isBlank = (value: unknown): boolean => value === undefined || value === null
  || (typeof value === "string" && /^\s*(?:(?:null|none|nil|undefined|n\/a)\.?|[-–—]*)\s*$/iu.test(value));

/** `kept`: a list some of whose items were left out, and where each item kept stood in the reply, so a refusal names the reply's own place. */
export type Tidied = Readonly<{ value: unknown; kept?: Readonly<{ member: string; at: readonly number[] }>;
  /** The places (dotted, in `value`) of the texts that were cut to their limit: no person reads half a text. */
  cut?: ReadonlySet<string>;
  /** The places (in `value`) of what is missing from a text that may be a finding and may be "I found nothing": the reply is sent back for them. */
  unclear?: readonly (readonly (string | number)[])[] }>;

/* ----------------------------------------------------------------- the marks */

/** A word shaped like a mark: the dossier's (investigation-report.ts REPORT_REF_WORD), a notebook entry's (N4) or an answer line's (L12). */
export const REF_WORD = /(?<![\p{L}\p{N}])[APGWNL]\d+(?:\.D\d+)?(?![\p{L}\p{N}])/gu;

/** What an AI was shown: the answer's lines, and the material's marks with the text behind each. */
export type ShownToAi = Readonly<{
  /** The line marks: L1, L2, … over all parts; empty when it was shown no numbered answer. */
  lineRefs: ReadonlySet<string>;
  refs: ReadonlySet<string>;
  /** What a mark stands for, in words; null when nothing tells. */
  wordsOf: (ref: string) => string | null;
  /** Words shaped like a mark that the material's own texts use. */
  ordinary: ReadonlySet<string>;
  /** Which line, or which entry, a member of the reply means. */
  lineOf: (said: unknown) => Place;
  entryOf: (said: unknown) => Place;
}>;
/** AS_ASKED: the mark alone. MARK: the mark, written another way. COPY: the words behind it. NONE: nothing said. */
export type Place = Readonly<{ ref: string | null; how: "AS_ASKED" | "MARK" | "COPY" | "NOT_FOUND" | "NONE" }>;
const NOT_FOUND: Place = Object.freeze({ ref: null, how: "NOT_FOUND" });

/** A text as two copies of it are compared: no quotation marks, emphasis, upper case, dot at its end or bullet before its first word. */
function plain(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/["'“”„‟«»‹›‘’‚‛`´*_]/gu, "").replace(/[‐-―−]/gu, "-").replace(/\s+/gu, " ")
    // The sign of a number belongs to it: -5 is not 5.
    .replace(/^[^\p{L}\p{N}\p{M}]+/u, (signs, _at, whole: string) => (/[-+<>=~±≤≥$€£]$/u.test(signs) && /^\p{N}/u.test(whole.slice(signs.length)) ? signs.at(-1)! : ""))
    .replace(/(?<![\s.,;:!?)\]}>|-])[\s.,;:!?)\]}>|-]+$/u, "");
}

/** Whether a text cut at `at` cuts a number in two. */
const cutsNumber = (text: string, at: number): boolean => /\p{N}[.,]?$/u.test(text.slice(0, at)) && /^[.,]?\p{N}/u.test(text.slice(at));
/** Whether it cuts a word in two; writing without spaces between its words has no such cut. */
const cutsWord = (text: string, at: number): boolean => /[\p{L}\p{N}]$/u.test(text.slice(0, at)) && /^[\p{L}\p{N}]/u.test(text.slice(at))
  && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}]$/u.test(text.slice(0, at));
const hasLetter = (text: string): boolean => /\p{L}/u.test(text);

/**
 * WHICH LINE (OR ENTRY) IS MEANT. Only what can mean one line and no other is that line; everything else is no line, and the finding is then
 * kept on the answer as a whole. A line is named in one of three ways:
 *
 *  1. ITS MARK ALONE, in any spelling: "L4", "[l4]", "line 4", 4. A number alone is no line when another line carries that number itself
 *     ("4. Let it cool"): two could be meant.
 *  2. ITS WORDS, copied: the whole line, or its beginning. A whole line goes before one that only begins so. When two fit alike, or a title, a
 *     heading or a choice fits, it is no line. A copy that says it was cut ("…") is only ever a beginning. A copy that differs in a word, that
 *     goes on after the line, or that starts in its middle is not that line.
 *  3. ITS MARK AND ITS WORDS together, before or after them. The words may then be a poor copy, but they must be nearer to that line than to
 *     any other.
 *
 * So a range ("L12-14"), a pair, a part beside a line ("line 2 of Steps") or a remark beside a mark ("everything except L3") is no line: what is
 * there beside the mark is not the line's own words. Of a list or an object, every value must name the same one line.
 */
const NEAR_MIN_CHARS = 12;
const BEGINNING_MIN_CHARS = 4;
const WHOLE_MIN_CHARS = 8;
const PLACE_MAX_CHARS = 4_000;
const PLACE_MAX_VALUES = 8;

/** A text that can be copied, as copies are compared: whose it is (null: a text without a mark), and whether it ends in "…" itself. */
type Copied = Readonly<{ ref: string | null; text: string; endsCut: boolean }>;
/** The marks of one kind: which there are, its name in words, and every text a copy may be of. */
type Marked = Readonly<{ refs: ReadonlySet<string>; letter: "L" | "N"; texts: readonly Copied[] }>;
const ENDS_CUT = /(?:…|\.{3})[^\p{L}\p{N}]*$/u;
const copiedOf = (ref: string | null, text: string): Copied => ({ ref, text: plain(text), endsCut: ENDS_CUT.test(text) });

/** Whether `copy` is the beginning of `text`: never half a number, and only a longer copy may stop inside a word. */
const begins = (text: string, copy: string): boolean => text.startsWith(copy) && !cutsNumber(text, copy.length)
  && (copy.length >= NEAR_MIN_CHARS || (copy.length >= BEGINNING_MIN_CHARS && !cutsWord(text, copy.length)));

/** Whose words `said` copies (way 2): one ref when a single line fits best, more when nobody can tell, a null for a text without a mark. */
function copiesOf(said: string, texts: readonly Copied[]): readonly (string | null)[] {
  const copy = plain(said);
  // Digits alone are a number, not a line's words.
  if (!hasLetter(copy)) return [];
  const isCut = ENDS_CUT.test(said);
  const whole = texts.filter((one) => one.text === copy && (!isCut || one.endsCut));
  const fits = whole.length > 0 ? whole
    : texts.filter(({ text }) => (isCut ? copy.length >= BEGINNING_MIN_CHARS && text.startsWith(copy) : begins(text, copy)));
  return [...new Set(fits.map(({ ref }) => ref))];
}

function sharedStart(left: string, right: string): number {
  let at = 0;
  while (at < left.length && at < right.length && left[at] === right[at]) at += 1;
  return at;
}
/** Whether the words beside a mark are that line's own (way 3), nearer to it than to any other, with no second line named among them. */
function areWordsOf(ref: string, said: string, { refs, texts }: Marked): boolean {
  const words = plain(said);
  if (!hasLetter(words)) return false;
  const own = texts.filter((one) => one.ref === ref);
  const near = Math.max(0, ...own.map(({ text }) => sharedStart(words, text)));
  const isOwn = near >= NEAR_MIN_CHARS || own.some(({ text }) => begins(text, words) || (text.length >= BEGINNING_MIN_CHARS && near === text.length && !cutsWord(words, near)));
  if (!isOwn) return false;
  const others = texts.filter((one) => one.ref !== ref);
  const rest = words.slice(near);
  return !others.some(({ text }) => sharedStart(words, text) > near || (text.length >= WHOLE_MIN_CHARS && rest.includes(text)))
    && !(said.match(REF_WORD) ?? []).some((word) => word !== ref && refs.has(word) && !own.some(({ text }) => text.includes(word.toLowerCase())));
}

/** What may stand around a mark without saying anything: brackets, quotation marks, emphasis, a number sign, a stop. */
const AROUND = "[\\s#\"'“”„«»‘’`*_()[\\]{}.:,;]*";
const MARK = "([apgwnl]) ?([1-9]\\d{0,3}(?:\\.d\\d+)?)";
const NUMBER = "([1-9]\\d{0,3})";
/** The kind named in English, as the form names it: "line 3", "Line no. 3". */
const KIND = Object.freeze({ L: "lines?\\s*(?:no\\.?|number|#|:)?\\s*", N: "(?:notebook\\s+)?entry\\s*(?:no\\.?|number|#|:)?\\s*" });
const NO_WORD = "(?![\\p{L}\\p{N}])";
const MARK_ALONE = new RegExp(`^${AROUND}${MARK}${AROUND}$`, "iu");
const NUMBER_ALONE = new RegExp(`^${AROUND}${NUMBER}${AROUND}$`, "u");
const KIND_ALONE = Object.freeze({ L: new RegExp(`^${AROUND}${KIND.L}${NUMBER}${AROUND}$`, "iu"), N: new RegExp(`^${AROUND}${KIND.N}${NUMBER}${AROUND}$`, "iu") });
const MARK_FIRST = new RegExp(`^${AROUND}${MARK}${NO_WORD}(.*)$`, "isu");
const NUMBER_FIRST = Object.freeze({ L: new RegExp(`^${AROUND}(?:${KIND.L})?${NUMBER}${NO_WORD}(.*)$`, "isu"), N: new RegExp(`^${AROUND}(?:${KIND.N})?${NUMBER}${NO_WORD}(.*)$`, "isu") });
const MARK_LAST = new RegExp(`^(.*[^\\p{L}\\p{N}])${MARK}${AROUND}$`, "isu");
const markOf = (letter: string, number: string): string => `${letter}${number}`.toUpperCase();
/** Whether a line carries the number itself: "4. Let it cool", "Step 4: …". */
const isNumbered = (text: string, number: string): boolean => new RegExp(`^(?:\\p{L}+ )?${number}(?:$|[.):](?!\\d))`, "u").test(text);

function placeOfText(said: string, marked: Marked): Place {
  const text = said.trim();
  const { refs, letter, texts } = marked;
  if (refs.has(text)) return { ref: text, how: "AS_ASKED" };
  const alone = MARK_ALONE.exec(text);
  if (alone !== null) {
    const ref = markOf(alone[1]!, alone[2]!);
    return refs.has(ref) ? { ref, how: "MARK" } : NOT_FOUND;
  }
  const kind = KIND_ALONE[letter].exec(text)?.[1];
  const number = kind ?? NUMBER_ALONE.exec(text)?.[1];
  if (number !== undefined) {
    const ref = markOf(letter, number);
    return refs.has(ref) && (kind !== undefined || !texts.some((one) => one.ref !== ref && isNumbered(one.text, number))) ? { ref, how: "MARK" } : NOT_FOUND;
  }
  const copies = copiesOf(text, texts);
  const [first, bare, last] = [MARK_FIRST.exec(text), NUMBER_FIRST[letter].exec(text), MARK_LAST.exec(text)];
  const marks: readonly (readonly [ref: string, words: string])[] = [
    ...(first === null ? [] : [[markOf(first[1]!, first[2]!), first[3]!] as const]),
    ...(bare === null ? [] : [[markOf(letter, bare[1]!), bare[2]!] as const]),
    ...(last === null ? [] : [[markOf(last[2]!, last[3]!), last[1]!] as const])
  ];
  // A number in front of a whole line copied is that line's own.
  const isWhole = copies.length === 1 && texts.some((one) => one.text === plain(text));
  const beside = marks.filter(([ref, words]) => !isWhole && refs.has(ref) && areWordsOf(ref, words, marked)).map(([ref]) => ref);
  // A copy that fits several is told apart by the mark beside it; one that fits a single line must agree with any mark.
  const named = new Set<string | null>([...(copies.length === 1 ? copies : []), ...beside]);
  const [ref] = named;
  return named.size === 1 && typeof ref === "string" && (beside.length > 0 || ref.startsWith(letter)) ? { ref, how: "COPY" } : NOT_FOUND;
}

/** The names under which a number is a line's or an entry's own; under any other ("part", "from", "of") it counts something else. */
const NAMES_PLACE = /^(?:line|entry|ref|reference|mark|number|no|nr|id)(?:[_ ]?(?:number|no|nr|ref|id|mark))?$/iu;
/** Every text and number a value holds, each with the name it stands under; null when it holds too much to be a place. */
function valuesIn(value: unknown, name: string | null = null, depth = 0): readonly Readonly<{ name: string | null; said: string }>[] | null {
  if (isBlank(value) || typeof value === "boolean") return [];
  if (typeof value === "string" || typeof value === "number") return [{ name, said: String(value).slice(0, PLACE_MAX_CHARS) }];
  if (typeof value !== "object" || depth > 2) return null;
  const members = Array.isArray(value) ? value.map((one: unknown) => [name, one] as const) : Object.entries(value as Json);
  if (members.length > PLACE_MAX_VALUES) return null;
  const inside = members.map(([key, one]) => valuesIn(one, key, depth + 1));
  return inside.some((one) => one === null) ? null : inside.flatMap((one) => one!);
}

function placeOf(said: unknown, marked: Marked): Place {
  if (isBlank(said)) return { ref: null, how: "NONE" };
  const values = valuesIn(said);
  if (values === null || values.length === 0) return NOT_FOUND;
  if (typeof said === "string") return placeOfText(values[0]!.said, marked);
  const refs = new Set(values.map(({ name, said: one }) => (name !== null && !NAMES_PLACE.test(name) && NUMBER_ALONE.test(one) ? null : placeOfText(one, marked).ref)));
  const [ref] = refs;
  return refs.size === 1 && typeof ref === "string" ? { ref, how: "MARK" } : NOT_FOUND;
}

/** The answer an AI was shown (null: none with numbered lines), and the material's marks. */
export function shownToAi(input: Readonly<{ draft: EndGameDraft | null; refs: ReadonlySet<string>; wordsOfRef?: ((ref: string) => string | null) | undefined;
  ordinary?: ReadonlySet<string> | undefined }>): ShownToAi {
  const { draft, refs, wordsOfRef = () => null, ordinary = new Set<string>() } = input;
  const lines = draft?.parts.flatMap((part) => part.lines) ?? [];
  const texts: ReadonlyMap<string, string> = new Map(lines.map((line, at) => [`L${String(at + 1)}`, line.text]));
  const lineRefs: ReadonlySet<string> = new Set(texts.keys());
  const unmarked = draft === null ? [] : [draft.title, ...draft.parts.flatMap((part) => part.heading ?? []), draft.why_this_version, draft.stands_against,
    draft.what_next, draft.checking_changed ?? "", ...draft.choices.flatMap(({ choice, why }) => [choice, why])].filter((text) => text.trim() !== "");
  const line: Marked = { refs: lineRefs, letter: "L", texts: [
    ...lines.flatMap((one, at) => [one.text, markedLineOf(one)].map((text) => copiedOf(`L${String(at + 1)}`, text))),
    ...unmarked.map((text) => copiedOf(null, text))
  ] };
  const entry: Marked = { refs, letter: "N", texts: [...refs].flatMap((ref) => {
    const text = wordsOfRef(ref);
    return text === null ? [] : [copiedOf(ref, text)];
  }) };
  return Object.freeze({ lineRefs, refs, ordinary, wordsOf: (ref: string) => texts.get(ref) ?? wordsOfRef(ref),
    lineOf: (said: unknown) => placeOf(said, line), entryOf: (said: unknown) => placeOf(said, entry) });
}

/* ----------------------------------------------------------------- a mark in a text a person reads */

/** Whether a word is a mark this AI was shown, and no word the debate uses itself (an N95 mask). */
export const isShownMark = (word: string, shown: ShownToAi): boolean => (shown.refs.has(word) || shown.lineRefs.has(word)) && !shown.ordinary.has(word);
const namesMark = (text: string, shown: ShownToAi): boolean => (text.match(REF_WORD) ?? []).some((word) => isShownMark(word, shown));

/** Brackets that hold marks and nothing else, but for a word such as "see" before them and "and" between them. */
// Each run of white space is tried from its start alone, or a long one would be read once for every character in it.
const BRACKETED = /(?<!\s)\s*[([（【]([^()[\]（）【】]{1,160})[)\]）】]/gu;
const ONLY_MARKS = /^\s*(?:(?:see|cf|vezi|line|lines|entry|entries)\b\.?:?\s*)?[APGWNL]\d+(?:\.D\d+)?(?:[\s,;/&+–-]*(?:\p{L}{1,4}\s+)?[APGWNL]\d+(?:\.D\d+)?)*\s*$/iu;

/** The text without the brackets that only cite marks: the sentence stands without them. */
export function withoutCitations(text: string, shown: ShownToAi): string {
  if (!namesMark(text, shown)) return text;
  const cleaned = text.replace(BRACKETED, (whole, inner: string) =>
    (ONLY_MARKS.test(inner) && (inner.match(REF_WORD) ?? []).every((word) => isShownMark(word, shown)) ? "" : whole));
  return cleaned === text || cleaned.trim() === "" ? text : cleaned.trim();
}

const QUOTED_MAX_CHARS = 80;
/** What a mark stands for, short enough to stand in a sentence, between quotation marks. */
function quoted(words: string): string {
  const line = onOneLine(words).trim().replaceAll("\"", "'");
  if (line.length <= QUOTED_MAX_CHARS) return line.replace(/[.,;:]+$/u, "");
  const cut = cutOnWholeCharacters(line, QUOTED_MAX_CHARS);
  return `${(cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut).replace(/[\s.,;:]+$/u, "")}…`;
}

/**
 * A text as a person may read it, within `max`: the brackets that only cite marks are gone, every other mark is told in the words it stands
 * for, and no mark of a line's state is left. Where a mark has no words, or they make the text too long, the marks are only taken out. Null
 * when nothing is left.
 */
export function toldInWords(text: string, shown: ShownToAi, max: number): string | null {
  const unmarked = withoutMarks(text);
  if (!namesMark(unmarked, shown)) return unmarked === text ? text : unmarked.trim() || null;
  const source = withoutCitations(unmarked, shown);
  const bare = (): string | null => source.replace(REF_WORD, (word) => (isShownMark(word, shown) ? "" : word)).replace(/[^\S\n]{2,}/gu, " ")
    .replace(/(?<!\s)\s+(?=[.,;:!?)])/gu, "").replace(/^[\s.,;:–—-]+/u, "").trim() || null;
  let told = "";
  let from = 0;
  for (const match of source.matchAll(REF_WORD)) {
    const [word] = match;
    if (match.index < from || !isShownMark(word, shown)) continue;
    const words = shown.wordsOf(word);
    if (words === null) return bare();
    told += source.slice(from, match.index);
    from = match.index + word.length;
    // "L3 Rest it overnight …": the words stand there already, so only the mark goes.
    const after = source.slice(from, from + words.length + 100);
    const gap = /^[\s:.–—-]*/u.exec(after)![0].length;
    if (shown.lineRefs.has(word) && plain(words) !== "" && plain(after.slice(gap)).startsWith(plain(words))) from += gap;
    else {
      const isQuoted = /["“„«'‘]/u.test(told.at(-1) ?? "") && /^["”“»'’]/u.test(after);
      told += isQuoted ? quoted(words) : `"${quoted(words)}"`;
    }
  }
  const whole = `${told}${source.slice(from)}`.trim();
  return whole === "" || whole.length > max ? bare() : whole;
}

/* ----------------------------------------------------------------- what a checker or an attacker found */

const FINDING_MAX_CHARS = END_GAME_LIMITS.reasonMaxChars;
/** A text given as a list of texts, or as a number, is that text. Undefined: it holds none. */
function textOf(value: unknown): string | null | undefined {
  if (typeof value === "number") return String(value);
  if (Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === "string")) return value.join("\n").trim() || null;
  return isBlank(value) ? (value === undefined ? undefined : null) : typeof value === "string" ? value : undefined;
}
function cutToLimit(text: string): string {
  const cut = cutOnWholeCharacters(text.trim(), FINDING_MAX_CHARS);
  return cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")).trimEnd() : cut;
}
const isTooLong = (text: string | null | undefined): text is string => typeof text === "string" && text.trim().length > FINDING_MAX_CHARS;

/** The whole sentences of a text that was cut, for a person; one that holds none ends in "…". */
const wholeSentencesOf = (text: string): string => /^[\s\S]*[.!?。！？]["”»’)\]]*(?=\s|$)/u.exec(text)?.[0] ?? `${text}…`;

/** A finding's texts, and whether each is its reply's own or was cut. */
type FindingTexts = Readonly<{ found: string; why: string | null }>;
/** A finding as a person may read it: without the AIs' marks and without half a sentence. Null when nothing is left to read. */
export function findingForPerson({ found, why }: FindingTexts, cut: Readonly<{ found: boolean; why: boolean }>, shown: ShownToAi): FindingTexts | null {
  const tell = (text: string, isCut: boolean): string | null => toldInWords(isCut ? wholeSentencesOf(text) : text, shown, FINDING_MAX_CHARS);
  const told = { found: tell(found, cut.found), why: why === null ? null : tell(why, cut.why) };
  return told.found !== null ? { found: told.found, why: told.why } : told.why !== null ? { found: told.why, why: null } : null;
}
/** Whether a finding's text holds a mark that a person is told in words. */
const holdsMark = (text: string | null, shown: ShownToAi): boolean => text !== null && (namesMark(text, shown) || withoutMarks(text) !== text);

/** The two members that say where, each read, and changed over when a line stands where the entry is meant or the other way round. */
function placesOf(said: Readonly<{ line: unknown; entry: unknown }>, shown: ShownToAi, repairs: ReplyRepairs): Readonly<{ line: string | null; entry: string | null }> {
  const line = shown.lineOf(said.line);
  const entry = shown.entryOf(said.entry);
  const note = (place: Place, kind: "LINE" | "ENTRY"): void => {
    if (place.how === "MARK") repairs.add(`${kind}_MARK_READ`);
    if (place.how === "COPY") repairs.add(`${kind}_COPY_MATCHED`);
  };
  note(line, "LINE");
  note(entry, "ENTRY");
  // Only a whole mark is read as the other kind's: a copied text of one kind may well hold words of the other.
  const wholeMark = (value: unknown, read: ShownToAi["lineOf"]): string | null => (typeof value === "string" && MARK_ALONE.test(value) ? read(value).ref : null);
  const lineInEntry = entry.how === "NOT_FOUND" ? wholeMark(said.entry, shown.lineOf) : null;
  const entryInLine = line.how === "NOT_FOUND" ? wholeMark(said.line, shown.entryOf) : null;
  if (lineInEntry !== null || entryInLine !== null) repairs.add("LINE_AND_ENTRY_SWAPPED");
  if (line.how === "NOT_FOUND" && entryInLine === null) repairs.add("LINE_NOT_FOUND");
  if (entry.how === "NOT_FOUND" && lineInEntry === null) repairs.add("ENTRY_NOT_FOUND");
  return { line: line.ref ?? lineInEntry, entry: entry.ref ?? entryInLine };
}

/** A writer-only text (the change asked for): missing, it is null; over the limit, it is cut. */
function changeOf(value: unknown, repairs: ReplyRepairs): string | null {
  const text = textOf(value) ?? null;
  if (text === null) repairs.add("FINDING_PART_MISSING");
  if (!isTooLong(text)) return text;
  repairs.add("FINDING_TEXT_CUT");
  return cutToLimit(text);
}

const unasked = (reply: Json, names: readonly string[], repairs: ReplyRepairs): void => {
  if (Object.keys(reply).some((name) => !names.includes(name))) repairs.add("UNASKED_KEYS");
};

/**
 * FOUND, OR FOUND NOTHING? The form says "nothing" with nulls or an empty list, but the instruction also asks an AI that found nothing to say
 * so, and it may write that down where a finding goes, in any language. No word is read to tell the two apart, only what stands beside the
 * text: a finding brings its change, and an attacker its reason. A text with nothing of that:
 *
 *  - is "found nothing" when it is a remark: one short sentence with no number in it and nothing at all beside it;
 *  - is sent back otherwise, for what is missing: it may be a finding written into one member, which must not be lost, and must not be shown
 *    to a person as an open point while it may be the opposite ("Nothing is wrong here", with a line).
 */
const REMARK_MAX_CHARS = 200;
const isRemark = (text: string): boolean => text.trim().length <= REMARK_MAX_CHARS && !/[\p{N}\n;:]|[.!?]["”»’)\]]*\s+\S|[。！？]["”»’)\]]*\S/u.test(text.trim());

/**
 * An attacker's reply in its form. A finding with its reason and its change is one, wherever it is; with one of the two, it is one when it also
 * points at a line or an entry. `found` null is "nothing", unless a change is asked for or a reason names a place: that is a finding written
 * in the wrong member, and is sent back. `entry` is the entry it named where a line is meant, else null: the form has no such member, so
 * it is handed back beside the reply.
 */
export function tidyAttack(reply: unknown, shown: ShownToAi, repairs: ReplyRepairs): Tidied & Readonly<{ entry: string | null }> {
  const asItCame = { value: reply, entry: null };
  const found = isRecord(reply) ? textOf(reply.found) : undefined;
  if (!isRecord(reply) || found === undefined) return asItCame;
  if (found === null && (!isBlank(reply.fix) || (!isBlank(reply.why) && !isBlank(reply.line)))) return asItCame;
  unasked(reply, ["found", "why", "fix", "line"], repairs);
  const nothing = (): ReturnType<typeof tidyAttack> => ({ value: { found: null, why: null, fix: null, line: null }, entry: null });
  if (found === null) {
    if (!isBlank(reply.why) || !isBlank(reply.line)) repairs.add("NOTHING_FOUND_EXPLAINED");
    return nothing();
  }
  if (isBlank(reply.why) && isBlank(reply.fix) && isBlank(reply.line) && isRemark(found)) {
    repairs.add("NOTHING_FOUND_EXPLAINED");
    return nothing();
  }
  const cut = new Set<string>();
  const told = (name: "found" | "why", text: string | null): string | null => {
    if (!isTooLong(text)) return text;
    cut.add(name);
    repairs.add("FINDING_TEXT_CUT");
    return cutToLimit(text);
  };
  const why = textOf(reply.why) ?? null;
  if (why === null) repairs.add("FINDING_PART_MISSING");
  if (holdsMark(found, shown) || holdsMark(why, shown)) repairs.add("MARK_IN_TEXT_TOLD");
  if (reply.line === undefined) repairs.add("LINE_NOT_FOUND");
  const { line, entry } = placesOf({ line: reply.line, entry: null }, shown, repairs);
  const fix = changeOf(reply.fix, repairs);
  const missing = [...(why === null ? [["why"]] : []), ...(fix === null ? [["fix"]] : [])];
  return { value: { found: told("found", found), why: told("why", why), fix, line }, entry, cut,
    ...(missing.length === 2 || (missing.length === 1 && line === null && entry === null) ? { unclear: missing } : {}) };
}

/** The text of a gap: its own, or, where it has none under that name, the one text it holds under a name nobody asked for, or that it is. */
function gapTextOf(gap: unknown): string | null {
  if (typeof gap === "string") return textOf(gap) ?? null;
  if (!isRecord(gap)) return null;
  if (!isBlank(gap.gap)) return textOf(gap.gap) ?? null;
  const others = Object.entries(gap).filter(([name, value]) => !["gap", "entry", "line", "change"].includes(name) && !isBlank(value));
  return others.length === 1 && typeof others[0]![1] === "string" ? others[0]![1] : null;
}

/**
 * A checker's reply in its form, by the same rule: a gap is one when it brings its change. Where nothing but remarks stand in the list, nothing
 * was found. One bad gap never costs the others: beside a gap that is one, a gap without its change stays when it points at a line or an entry,
 * and is left out when it does not. `forPerson`: only a person reads these findings, no writer after them, so nothing is left out, cut or taken
 * for "nothing": such a reply is sent back.
 */
export function tidyCheck(reply: unknown, shown: ShownToAi, repairs: ReplyRepairs, forPerson: boolean): Tidied {
  if (!isRecord(reply) || !Array.isArray(reply.gaps)) return { value: reply };
  unasked(reply, ["gaps"], repairs);
  // What each gap needed is noted only for those that stay.
  const read = reply.gaps.map((gap: unknown, index) => {
    const notes: ReplyRepairs = new Set();
    const text = gapTextOf(gap);
    if (text === null) return { gap, index, text, isClear: false, isPlaced: false, remark: false, notes, places: null, change: null };
    const members: Json = isRecord(gap) ? gap : {};
    unasked(members, ["gap", "entry", "line", "change"], notes);
    if (members.line === undefined) notes.add("LINE_NOT_FOUND");
    if (members.entry === undefined) notes.add("ENTRY_NOT_FOUND");
    const places = placesOf({ line: members.line, entry: members.entry }, shown, notes);
    const change = changeOf(members.change, notes);
    const remark = isBlank(members.change) && isBlank(members.line) && isBlank(members.entry) && isRemark(text);
    return { gap, index, text, isClear: change !== null, isPlaced: places.line !== null || places.entry !== null, remark, notes, places, change };
  });
  if (!forPerson && read.length > 0 && read.every(({ remark }) => remark)) {
    repairs.add("NOTHING_FOUND_EXPLAINED");
    return { value: { gaps: [] } };
  }
  const someClear = read.some(({ isClear }) => isClear);
  const kept = read.filter(({ isClear, isPlaced }) => !someClear || forPerson || isClear || isPlaced);
  if (kept.length < read.length) repairs.add("FINDING_LEFT_OUT");
  const cut = new Set<string>();
  const unclear: (readonly (string | number)[])[] = [];
  const gaps = kept.map(({ gap, text, isClear, notes, places, change }, at): unknown => {
    if (text === null) return gap;
    for (const note of notes) repairs.add(note);
    if (!isClear && (!someClear || forPerson)) unclear.push(["gaps", at, "change"]);
    if (holdsMark(text, shown)) repairs.add("MARK_IN_TEXT_TOLD");
    const isCut = isTooLong(text) && !forPerson;
    if (isCut) {
      cut.add(`gaps.${String(at)}.gap`);
      repairs.add("FINDING_TEXT_CUT");
    }
    return { gap: isCut ? cutToLimit(text) : text, line: places!.line, entry: places!.entry, change };
  });
  return { value: { gaps }, cut, ...(unclear.length === 0 ? {} : { unclear }),
    ...(kept.length === read.length ? {} : { kept: { member: "gaps", at: kept.map(({ index }) => index) } }) };
}

/* ----------------------------------------------------------------- the writer's reply */

const STATES: ReadonlySet<string> = new Set(["settled", "still_open", "not_argued"]);
/** The notes beside a writer's texts: a mark in one is told in words. In every other text only a citation in brackets goes. */
const NOTES = Object.freeze({ "parts.*.lines.*.why": END_GAME_LIMITS.noteMaxChars, "choices.*.why": END_GAME_LIMITS.noteMaxChars,
  "entries.*.why": END_GAME_LIMITS.entryTextMaxChars, checking_changed: END_GAME_LIMITS.checkingChangedMaxChars });

/** No text of an answer may be this long, so one that is stays as it came, and the schema refuses it. */
const RETOLD_MAX_CHARS = 2 * END_GAME_LIMITS.entryTextMaxChars;

/** Sets `value` at a path that `replyProseFieldsAt` gave. */
function setAt(root: unknown, path: readonly (string | number)[], value: unknown): void {
  const parent = path.slice(0, -1).reduce<unknown>((node, key) => (node as Record<string | number, unknown>)[key], root);
  (parent as Record<string | number, unknown>)[path.at(-1)!] = value;
}

/** The marks a line or a choice names as its support: each read, and one that names nothing the writer was shown left out. */
function supportOf(said: unknown, shown: ShownToAi, count: (kept: boolean, how: Place["how"]) => void): string[] {
  const named = typeof said === "string" ? said.split(/[,;]/u) : Array.isArray(said) ? said : said === null || said === undefined ? [] : [said];
  return named.filter((one) => !isBlank(one)).flatMap((one) => {
    const { ref, how } = shown.entryOf(one);
    count(ref !== null, how);
    return ref ?? [];
  });
}

/** A yes or no written as a text. */
const YES_OR_NO: ReadonlyMap<string, boolean> = new Map([["true", true], ["yes", true], ["false", false], ["no", false]]);

/**
 * A writer's reply in its form. Support it names wrongly is left out, so a line never claims more than it can show: code then finds the entry
 * missing, or marks the line as not argued. A reply none of whose support is known is left as it came, and refused. `prose`: its texts a
 * person reads.
 */
export function tidyWriter(reply: unknown, shown: ShownToAi, repairs: ReplyRepairs, prose: readonly string[]): Tidied {
  if (!isRecord(reply)) return { value: reply };
  const value = structuredClone(reply);
  const records = (list: unknown): Json[] => (Array.isArray(list) ? list.filter(isRecord) : []);
  const parts = records(value.parts);
  const lines = parts.flatMap((part) => records(part.lines));
  for (const line of lines) {
    const state = typeof line.state === "string" ? line.state.trim().toLowerCase().replace(/[\s-]+/gu, "_") : null;
    if (state !== null && state !== line.state && STATES.has(state)) {
      line.state = state;
      repairs.add("LINE_STATE_READ");
    }
    if (line.state !== "settled" && line.state !== "not_argued") continue;
    if (line.state === "settled" && (!isBlank(line.other) || !isBlank(line.why))) {
      // Settled, with the other option and why the two differ: the line is as open as its own words say. With only one of the two nobody can
      // tell which of the reply's two words holds, so the writer is asked.
      if (!isBlank(line.other) && !isBlank(line.why)) {
        line.state = "still_open";
        repairs.add("LINE_DISPUTE_KEPT");
      }
      continue;
    }
    // Nobody argued it: what belongs to another state goes.
    if (!isBlank(line.other) || !isBlank(line.why)) repairs.add("LINE_NOTE_DROPPED");
    line.other = null;
    line.why = null;
    if (line.state === "not_argued" && Array.isArray(line.rests_on) && line.rests_on.length > 0) {
      line.rests_on = [];
      repairs.add("LINE_NOTE_DROPPED");
    }
  }

  const known = { support: 0 };
  const lost = { support: 0 };
  const readings = new Set<ModelJsonRepair>();
  const supports = [...lines, ...records(value.choices)].map((holder) => {
    if (!Array.isArray(holder.rests_on) && typeof holder.rests_on !== "string") readings.add("SUPPORT_NOT_FOUND");
    return { holder, refs: supportOf(holder.rests_on, shown, (kept, how) => {
      if (kept) known.support += 1;
      else lost.support += 1;
      if (!kept) readings.add("SUPPORT_NOT_FOUND");
      else if (how !== "AS_ASKED") readings.add("SUPPORT_MARK_READ");
    }) };
  });
  if (known.support > 0 || lost.support === 0) {
    for (const { holder, refs } of supports) holder.rests_on = refs;
    for (const repair of readings) repairs.add(repair);
  }

  let kept: Tidied["kept"];
  if (Array.isArray(value.entries)) {
    const at: number[] = [];
    const entries = value.entries.flatMap((entry: unknown, index): unknown[] => {
      if (isRecord(entry) && "entry" in entry && !isBlank(entry.entry)) {
        const { ref, how } = shown.entryOf(entry.entry);
        const used = typeof entry.used === "string" ? YES_OR_NO.get(entry.used.trim().toLowerCase()) : undefined;
        if (used !== undefined) {
          entry.used = used;
          repairs.add("ENTRY_USED_READ");
        }
        // An entry nobody can tell, set aside without a reason, or with no word on whether it was used, is as good as not named: code then says
        // it is not accounted for.
        if (ref === null || typeof entry.used !== "boolean" || (!entry.used && isBlank(entry.why))) {
          repairs.add("ENTRY_LEFT_OUT");
          return [];
        }
        if (how !== "AS_ASKED") repairs.add("ENTRY_MARK_READ");
        entry.entry = ref;
      }
      at.push(index);
      return [entry];
    });
    if (entries.length < value.entries.length) kept = { member: "entries", at };
    value.entries = entries;
  }

  // A null, or a heading left out, says that there is none.
  for (const [holder, name, none] of [[value, "choices", []], [value, "stands_against", ""], ...parts.map((part) => [part, "heading", null] as const)] as const) {
    if (name === "heading" ? holder[name] !== undefined : holder[name] !== null) continue;
    holder[name] = none;
    repairs.add("EMPTY_MEMBER_READ");
  }

  for (const [holder, name] of [[value, "title"], ...parts.map((part) => [part, "heading"] as const), ...lines.map((line) => [line, "other"] as const)] as const) {
    const text = holder[name];
    if (typeof text !== "string" || onOneLine(text.trim()) === text.trim()) continue;
    holder[name] = onOneLine(text.trim());
    repairs.add("LINE_BREAK_JOINED");
  }

  // After a dig: a part that says nothing, or not in its form, is left out; the answer beside it stands.
  for (const name of ["moved", "settled"]) if (value[name] === null) value[name] = "";
  if (!isBlank(value.still_open) && !DigStillOpenSchema.safeParse(value.still_open).success) {
    value.still_open = null;
    repairs.add("DIG_PART_LEFT_OUT");
  }

  const retell = (patterns: readonly string[], tell: (text: string) => string | null): void => {
    for (const { path, text } of replyProseFieldsAt(value, patterns)) {
      if (text.length > RETOLD_MAX_CHARS) continue;
      const told = tell(text);
      if (told === null || told === text) continue;
      setAt(value, path, told);
      repairs.add("MARK_IN_TEXT_TOLD");
    }
  };
  // A mark of a line's state stays as the reply has it: `withoutEndMarks` takes it off the ends of the lines, and the log counts the rest.
  for (const [name, max] of Object.entries(NOTES)) retell([name], (text) => (namesMark(text, shown) ? toldInWords(text, shown, max) : text));
  retell(prose, (text) => withoutCitations(text, shown));
  return { value, ...(kept === undefined ? {} : { kept }) };
}
