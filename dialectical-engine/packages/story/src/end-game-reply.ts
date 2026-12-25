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
 * through untouched. What stays refused is what only the AI can give: a finding with no text, an answer without its texts.
 */

export type ReplyRepairs = Set<ModelJsonRepair>;
type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isBlank = (value: unknown): boolean => value === undefined || value === null || (typeof value === "string" && value.trim() === "");

/** `kept`: a list some of whose items were left out, and where each item kept stood in the reply, so a refusal names the reply's own place. */
export type Tidied = Readonly<{ value: unknown; kept?: Readonly<{ member: string; at: readonly number[] }>;
  /** The places (dotted, in `value`) of the texts that were cut to their limit: no person reads half a text. */
  cut?: ReadonlySet<string> }>;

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

/** A text as two copies of it are compared: no quotation marks, emphasis, upper case, dot at its end or sign before its first word. */
function plain(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/["'“”„‟«»‹›‘’‚‛`´*_]/gu, "").replace(/[‐-―−]/gu, "-").replace(/\s+/gu, " ")
    .replace(/^[^\p{L}\p{N}\p{M}]+/u, "").replace(/(?<![\s.,;:!?)\]}>|-])[\s.,;:!?)\]}>|-]+$/u, "");
}

/** Whether a text cut at `at` cuts a number in two. */
const cutsNumber = (text: string, at: number): boolean => /\p{N}[.,]?$/u.test(text.slice(0, at)) && /^[.,]?\p{N}/u.test(text.slice(at));
/** Whether it cuts a word in two; writing without spaces between its words has no such cut. */
const cutsWord = (text: string, at: number): boolean => /[\p{L}\p{N}]$/u.test(text.slice(0, at)) && /^[\p{L}\p{N}]/u.test(text.slice(at))
  && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Lao}]$/u.test(text.slice(0, at));
const PART_MIN_CHARS = 12;
const WHOLE_MIN_CHARS = 8;
/** A member that says where is a few words; a longer one is read by its start. */
const PLACE_MAX_CHARS = 4_000;

/** The marks of one kind: which there are, its name in words, the texts a reader may copy for each, and the texts beside them without a mark. */
type Marked = Readonly<{ refs: ReadonlySet<string>; letter: "L" | "N"; texts: ReadonlyMap<string, readonly string[]>; unmarked: readonly string[] }>;

/**
 * Whose words `said` copies: the whole text, a part of it, or the text with more words around it. SEVERAL: two texts fit as well, or a text
 * without a mark does; then nobody can tell, and the caller never picks one.
 */
function copiedFrom(said: string, { texts, unmarked }: Readonly<{ texts: ReadonlyMap<string, readonly string[]>; unmarked: readonly string[] }>): string | "SEVERAL" | null {
  const copy = plain(said);
  if (copy === "") return null;
  const having = (fits: (text: string) => boolean): string[] => [...texts].filter(([, forms]) => forms.some(fits)).map(([ref]) => ref);
  const only = (refs: readonly string[], elsewhere: boolean): string | "SEVERAL" => (refs.length === 1 && !elsewhere ? refs[0]! : "SEVERAL");
  const whole = having((text) => text === copy);
  if (whole.length > 0) return only(whole, unmarked.includes(copy));
  // Digits alone stand in too many lines to be a part of one.
  if (!/\p{L}/u.test(copy)) return null;
  const within = having((text) => text.includes(copy));
  const elsewhere = unmarked.some((text) => text.includes(copy));
  if (within.length > 0 || elsewhere) {
    const ref = only(within, elsewhere);
    if (ref === "SEVERAL") return ref;
    const isFair = texts.get(ref)!.some((text) => {
      const at = text.indexOf(copy);
      if (at < 0 || cutsNumber(text, at) || cutsNumber(text, at + copy.length)) return false;
      return copy.length >= PART_MIN_CHARS || (at === 0 && !cutsWord(text, copy.length));
    });
    return isFair ? ref : "SEVERAL";
  }
  const isInside = (text: string): boolean => {
    const at = text.length < WHOLE_MIN_CHARS ? -1 : copy.indexOf(text);
    return at >= 0 && ![at, at + text.length].some((place) => cutsWord(copy, place) || cutsNumber(copy, place));
  };
  const inside = [...texts].flatMap(([ref, forms]) => (isInside(forms[0]!) ? [{ ref, text: forms[0]! }] : []));
  // A line that is itself part of a longer one inside the copy was not copied for itself.
  const longest = inside.filter((one) => !inside.some((other) => other.text !== one.text && other.text.includes(one.text)));
  return longest.length === 0 ? null : only(longest.map(({ ref }) => ref), unmarked.some(isInside));
}

const WHOLE_MARK = /^[^\p{L}\p{N}]*([apgwnl])\s*(\d{1,4}(?:\.d\d+)?)[^\p{L}\p{N}]*$/iu;
const WHOLE_NUMBER = /^[^\p{L}\p{N}]*(\d{1,4})[^\p{L}\p{N}]*$/u;
const LEADING_MARK = /^[^\p{L}\p{N}]*([apgwnl]\d{1,4}(?:\.d\d+)?)(?![\p{L}\p{N}])(.*)$/isu;
/** The kind named in English, as the form names it, then its number: "line 3", "Line no. 3: …". */
const LEADING_WORD = Object.freeze({ L: /^[^\p{L}\p{N}]*lines?\s*(?:no\.?|number|#)?\s*(\d{1,4})(?![\p{L}\p{N}])(.*)$/isu,
  N: /^[^\p{L}\p{N}]*(?:notebook\s+)?entry\s*(?:no\.?|number|#)?\s*(\d{1,4})(?![\p{L}\p{N}])(.*)$/isu });
const LEADING_NUMBER = /^[^\p{L}\p{N}]*\d{1,4}(?![\p{L}\p{N}])(.*)$/su;

function placeOfText(said: string, marked: Marked): Place {
  const text = said.trim();
  const { refs, letter } = marked;
  if (refs.has(text)) return { ref: text, how: "AS_ASKED" };
  const by = (ref: string, how: "MARK" | "COPY"): Place => ({ ref, how });
  const alone = WHOLE_MARK.exec(text);
  const aloneRef = alone === null ? null : `${alone[1]}${alone[2]}`.toUpperCase();
  if (aloneRef !== null && refs.has(aloneRef)) return by(aloneRef, "MARK");
  const copied = copiedFrom(text, marked);
  const number = WHOLE_NUMBER.exec(text)?.[1];
  if (number !== undefined) {
    const ref = `${letter}${String(Number(number))}`;
    return refs.has(ref) && (copied === null || copied === "SEVERAL" || copied === ref) ? by(ref, "MARK") : NOT_FOUND;
  }
  const marksIn = (part: string): readonly string[] => [...new Set(part.match(REF_WORD) ?? [])].filter((ref) => refs.has(ref));
  const leading = LEADING_MARK.exec(text);
  const named = LEADING_WORD[letter].exec(text);
  const ledBy = leading !== null ? leading[1]!.toUpperCase() : named !== null ? `${letter}${String(Number(named[1]))}` : null;
  if (ledBy !== null && refs.has(ledBy)) {
    // The mark and the words after it must agree; words that fit no text are the AI's own.
    const rest = (leading ?? named)![2]!;
    const after = copiedFrom(rest, marked);
    if (after === ledBy) return by(ledBy, "COPY");
    if ((after !== null && after !== "SEVERAL") || marksIn(rest).some((ref) => ref !== ledBy)) return NOT_FOUND;
    return by(ledBy, "MARK");
  }
  if (copied !== null && copied !== "SEVERAL") return by(copied, "COPY");
  const numbered = LEADING_NUMBER.exec(text)?.[1];
  const afterNumber = numbered === undefined ? null : copiedFrom(numbered, marked);
  if (afterNumber !== null && afterNumber !== "SEVERAL") return by(afterNumber, "COPY");
  const within = marksIn(text);
  return within.length === 1 ? by(within[0]!, "MARK") : NOT_FOUND;
}

/** Every text and number a value holds, a few at most: `{ "ref": "L3" }` and `["L3"]` say what "L3" says. */
function scalarsIn(value: unknown, depth = 0): string[] {
  if (typeof value === "string") return value.trim() === "" ? [] : [value.slice(0, PLACE_MAX_CHARS)];
  if (typeof value === "number") return [String(value)];
  if (typeof value !== "object" || value === null || depth > 2) return [];
  return Object.values(value).slice(0, 8).flatMap((member) => scalarsIn(member, depth + 1));
}

function placeOf(said: unknown, marked: Marked): Place {
  if (isBlank(said)) return { ref: null, how: "NONE" };
  const texts = scalarsIn(said);
  if (typeof said === "string") return placeOfText(texts[0]!, marked);
  const refs = new Set(texts.flatMap((text) => placeOfText(text, marked).ref ?? []));
  return refs.size === 1 ? { ref: [...refs][0]!, how: "MARK" } : NOT_FOUND;
}

/** The answer an AI was shown (null: none with numbered lines), and the material's marks. */
export function shownToAi(input: Readonly<{ draft: EndGameDraft | null; refs: ReadonlySet<string>; wordsOfRef?: ((ref: string) => string | null) | undefined;
  ordinary?: ReadonlySet<string> | undefined }>): ShownToAi {
  const { draft, refs, wordsOfRef = () => null, ordinary = new Set<string>() } = input;
  const lines = draft?.parts.flatMap((part) => part.lines) ?? [];
  const texts: ReadonlyMap<string, string> = new Map(lines.map((line, at) => [`L${String(at + 1)}`, line.text]));
  const lineRefs: ReadonlySet<string> = new Set(texts.keys());
  const unmarked = draft === null ? [] : [draft.title, ...draft.parts.flatMap((part) => part.heading ?? []), draft.why_this_version, draft.stands_against,
    draft.what_next, draft.checking_changed ?? "", ...draft.choices.flatMap(({ choice, why }) => [choice, why])].map(plain).filter((text) => text !== "");
  const line: Marked = { refs: lineRefs, letter: "L",
    texts: new Map(lines.map((one, at) => [`L${String(at + 1)}`, [plain(one.text), plain(markedLineOf(one))]] as const)), unmarked };
  const entry: Marked = { refs, letter: "N", unmarked: [],
    texts: new Map([...refs].filter((ref) => ref.startsWith("N")).flatMap((ref) => {
      const text = wordsOfRef(ref);
      return text === null ? [] : [[ref, [plain(text)]] as const];
    })) };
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
  const markOf = (value: unknown, read: ShownToAi["lineOf"]): string | null => {
    const place = typeof value === "string" ? read(value) : NOT_FOUND;
    return place.ref !== null && WHOLE_MARK.test(value as string) ? place.ref : null;
  };
  const lineInEntry = entry.how === "NOT_FOUND" ? markOf(said.entry, shown.lineOf) : null;
  const entryInLine = line.how === "NOT_FOUND" ? markOf(said.line, shown.entryOf) : null;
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
 * An attacker's reply in its form. It found something when `found` says so, whatever else is missing; it found nothing when `found` is null
 * and it asks for no change, whatever it says beside. `entry` is the entry it named where a line is meant, else null: the form has no such
 * member, so it is handed back beside the reply.
 */
export function tidyAttack(reply: unknown, shown: ShownToAi, repairs: ReplyRepairs): Tidied & Readonly<{ entry: string | null }> {
  const found = isRecord(reply) ? textOf(reply.found) : undefined;
  if (!isRecord(reply) || found === undefined || (found === null && !isBlank(reply.fix))) return { value: reply, entry: null };
  unasked(reply, ["found", "why", "fix", "line"], repairs);
  if (found === null) {
    if (!isBlank(reply.why) || !isBlank(reply.line)) repairs.add("NOTHING_FOUND_EXPLAINED");
    return { value: { found, why: null, fix: null, line: null }, entry: null };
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
  return { value: { found: told("found", found), why: told("why", why), fix: changeOf(reply.fix, repairs), line }, entry, cut };
}

/**
 * A checker's reply in its form. A gap without a text is left out when another has one. `forPerson`: only a person reads these findings, no
 * writer after them, so nothing is left out or cut: such a reply is refused, and asked again.
 */
export function tidyCheck(reply: unknown, shown: ShownToAi, repairs: ReplyRepairs, forPerson: boolean): Tidied {
  if (!isRecord(reply) || !Array.isArray(reply.gaps)) return { value: reply };
  unasked(reply, ["gaps"], repairs);
  const cut = new Set<string>();
  const usable = (gap: unknown): gap is Json => isRecord(gap) && typeof textOf(gap.gap) === "string";
  const someUsable = reply.gaps.some(usable);
  const at: number[] = [];
  const gaps = reply.gaps.flatMap((gap: unknown, index): unknown[] => {
    if (!usable(gap)) {
      if (someUsable && !forPerson) {
        repairs.add("FINDING_LEFT_OUT");
        return [];
      }
      at.push(index);
      return [gap];
    }
    at.push(index);
    unasked(gap, ["gap", "entry", "line", "change"], repairs);
    if (gap.line === undefined) repairs.add("LINE_NOT_FOUND");
    if (gap.entry === undefined) repairs.add("ENTRY_NOT_FOUND");
    let text = textOf(gap.gap)!;
    if (holdsMark(text, shown)) repairs.add("MARK_IN_TEXT_TOLD");
    if (isTooLong(text) && !forPerson) {
      cut.add(`gaps.${String(at.length - 1)}.gap`);
      repairs.add("FINDING_TEXT_CUT");
      text = cutToLimit(text);
    }
    return [{ gap: text, ...placesOf({ line: gap.line, entry: gap.entry }, shown, repairs), change: changeOf(gap.change, repairs) }];
  });
  return { value: { gaps }, cut, ...(gaps.length === reply.gaps.length ? {} : { kept: { member: "gaps", at } }) };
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
    // The state is what was asked; what belongs to another state goes.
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
        // An entry nobody can tell, or set aside without a reason, is as good as not named: code then says it is not accounted for.
        if (ref === null || (entry.used === false && isBlank(entry.why))) {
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
