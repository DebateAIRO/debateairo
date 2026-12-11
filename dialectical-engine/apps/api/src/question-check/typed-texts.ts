import { purposeAnswerSentence, WEB_CONTRACT_LIMITS, type DigBrief, type DigPick } from "@debateai/contract";
import type { DigFraming } from "./dig-framing.js";
import { questionCheckFirstPart } from "./verdict.js";

/**
 * A dig on a public debate is judged text by text: what the person typed apart from what they did not write. Only a typed text can be
 * the reason details that could identify a person are found, and only a typed text gets a rewrite. Which texts are typed is decided
 * here, from what the server holds, never from what the page says about them.
 */

/**
 * One text as the judge is given it: the id the server issued and its words. A typed text's id is `pick:<n>`, `path:<n>` or
 * `question`; a context text's is `context:<n>`.
 */
export type TypedTextForCheck = Readonly<{ id: string; text: string }>;

/**
 * What the judge is given for a dig on a public debate: the typed texts, each once, and the texts the person did not write (`context`),
 * which help the judge read the typed ones and are never rewritten. `compareWith`: for each typed id, the words a rewrite of it must not
 * merely repeat (the whole text; for the question, its first part, the part the person reads as the dig's question). `contextHolds`: for a
 * context text that holds a typed text's words (it never should), the typed ids it holds: a judge naming that context text names them.
 */
export type TypedTextsForCheck = Readonly<{ typed: readonly TypedTextForCheck[]; context: readonly TypedTextForCheck[];
  compareWith: ReadonlyMap<string, string>; contextHolds: ReadonlyMap<string, readonly string[]> }>;

/** A chosen path as the server verified it: the words of it the person wrote. */
export type TypedPath = Readonly<{ ownWords: readonly string[] }>;

const same = (a: string, b: string): boolean => a.trim() === b.trim();
/** Spaces closed up to one, as the page writes each line of a dig's question (apps/ui/lib/v4/askText.ts oneLine). */
const oneLine = (value: string): string => value.replace(/\s+/gu, " ").trim();
const BLANK_LINE = /\n[^\S\n]*\n/u;
const QUOTE_OPEN = "“";
const QUOTE_CLOSE = "”";
const ELLIPSIS = "…";

/**
 * A dig brief's own lines as the page writes them into the dig's question when the person keeps them (apps/ui/lib/v4/askText.ts
 * briefParts): its goal question, its two notes for the debaters, and each offered answer as the sentence it is carried in. An answer typed
 * under "Other…" is never one of them. What the brief's route signs (start-step/signing.ts signDigBriefWords).
 */
export function digBriefLinesOf(brief: DigBrief): readonly string[] {
  const line = (text: string): string => oneLine(text).slice(0, WEB_CONTRACT_LIMITS.purposeLineMaxChars);
  return Object.freeze([
    oneLine(brief.goal_question), oneLine(brief.note_for_debaters), ...(brief.note_per_candidate === undefined ? [] : [oneLine(brief.note_per_candidate)]),
    ...brief.questions.flatMap((asked) => asked.answers.map((answer) => purposeAnswerSentence({ question: line(asked.text), answer: line(answer) })))
  ]);
}

/**
 * A set of texts a line of a dig's question is compared with: `has` is true for one of them word for word (spaces closed up), or for the
 * page's cut of one ("…" after its first part). Indexed once (a set, and a sorted list searched by halves), so a line costs a few
 * comparisons however many texts the page holds.
 */
export type ProvenTexts = Readonly<{ has: (text: string) => boolean }>;

/**
 * The shortest part of a text the page keeps when it cuts one to fit a dig's question (apps/ui/lib/v4/askText.ts fitDig): an item is never
 * cut below DIG_ITEM_FLOOR (80 characters) and the earlier question never below ROOT_QUESTION_KEEP (160). A cut shorter than this is no cut
 * the page makes, and 80 characters cannot be a short code (a phone number, an identity number, a date) passing as a text's beginning.
 */
export const TYPED_TEXT_LIMITS = Object.freeze({ pageCutMinChars: 80,
  /** A typed text this long ties to a context text that holds it (see contextHolds): long enough that it is not a common phrase. */
  holdsMinChars: 20 });

/**
 * A text a person reads on the page: it has letters and spaces between words, and is not a link. Ids, dates, numbers and links the page
 * holds are never texts a dig's question carries, so they prove nothing.
 */
export function isReadableText(text: string): boolean {
  return /\p{L}/u.test(text) && /\s/u.test(text.trim()) && !/^(?:https?:\/\/|www\.)/iu.test(text.trim());
}

/**
 * The texts given, each also as its first part and line by line. `readableOnly`: only texts a person reads (isReadableText): for the strings
 * of a public page, which also holds ids, dates and links.
 */
export function provenTextsOf(texts: readonly string[], readableOnly = false,
  /** A test's count of the work: one per text compared while searching for a cut. */
  probe?: { comparisons: number }): ProvenTexts {
  const all = new Set<string>();
  for (const text of texts) {
    const at = text.search(BLANK_LINE);
    for (const part of [text, at === -1 ? text : text.slice(0, at), ...text.split("\n")]) {
      const words = oneLine(part);
      if (words.length > 0 && (!readableOnly || isReadableText(words))) all.add(words);
    }
  }
  const sorted = [...all].sort();
  const startsOne = (kept: string): boolean => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      if (probe !== undefined) probe.comparisons += 1;
      const middle = (low + high) >> 1;
      if (sorted[middle]! < kept) low = middle + 1;
      else high = middle;
    }
    return low < sorted.length && sorted[low]!.startsWith(kept);
  };
  return Object.freeze({
    has: (text: string): boolean => {
      const words = oneLine(text);
      if (words.length === 0) return false;
      if (all.has(words)) return true;
      if (!words.endsWith(ELLIPSIS)) return false;
      const kept = words.slice(0, -ELLIPSIS.length).trimEnd();
      return Array.from(kept).length >= TYPED_TEXT_LIMITS.pageCutMinChars && startsOne(kept);
    }
  });
}

/** Texts proven by either set. */
export function eitherProven(one: ProvenTexts, other: ProvenTexts): ProvenTexts {
  return Object.freeze({ has: (text: string): boolean => one.has(text) || other.has(text) });
}

/**
 * The suggestions a public page offers to dig, word for word: the `text` of every item of a `suggestions` list at any depth. Suggestions are
 * sentences by what they are, so even one with no space ("Corruption?") is one; nothing else of the page counts.
 */
export function suggestionTextsOf(value: unknown, into: Set<string> = new Set()): ReadonlySet<string> {
  if (Array.isArray(value)) for (const item of value) suggestionTextsOf(item, into);
  else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "suggestions" && Array.isArray(item)) {
        for (const one of item) {
          const text: unknown = one !== null && typeof one === "object" ? (one as Readonly<Record<string, unknown>>).text : undefined;
          if (typeof text === "string" && oneLine(text).length > 0) into.add(oneLine(text));
        }
      }
      suggestionTextsOf(item, into);
    }
  }
  return into;
}

/** Every string a public page holds, at any depth: the texts a dig's question may carry from it. */
export function stringsOf(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsOf(item, into);
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) stringsOf(item, into);
  return into;
}

/** What of a dig's question line the person wrote: its words, and whether its first part is among them (a rewrite can go back there). */
export type QuestionTypedPart = Readonly<{ text: string; rewritable: boolean }>;

/**
 * What of a dig's question line the person wrote, line by line, from what the server can prove; null when no line is theirs beyond the
 * picks and paths already judged. A line is proven when it is word for word:
 * - a line of the brief the server signed for this person, debate, point and page, within its lifetime (`briefLines`, their hashes;
 *   null: no brief that verifies);
 * - a text nobody typed (`proven`: the public page's readable texts, the dug card, the picks taken as stored), alone or in the page's quote
 *   marks;
 * - a typed pick or path the check judges on its own (`typedWords`), alone or in the page's quote marks;
 * - or one of the page's framing sentences, in any language the site ships, around one of those, or alone (`framing`).
 * In the first part (before the first blank line), when it holds several items, each after the first framing sentence carries the item
 * number the page writes, "1. ", "2. " and so on in order, which is set aside; no other number is. Any other line is theirs: an edited
 * question, an answer typed under "Other…", a word added to a pick's line, or a page that writes something no shipped page writes. When the
 * first part is one line and theirs, a rewrite of it can go back in the brief's question box. `known`: the lines proven only by texts
 * nobody typed, which go to the judge as context (a line that carries a typed pick or path is never context: that text is judged as its own).
 */
export function questionLineTypedPart(input: Readonly<{ questionLine: string; briefLines: ReadonlySet<string> | null; proven: ProvenTexts;
  typedWords: ProvenTexts; framing: DigFraming; hashOf: (line: string) => string }>): Readonly<{ typed: QuestionTypedPart | null; known: readonly string[] }> {
  const text = input.questionLine.trim();
  const at = text.search(BLANK_LINE);
  const linesOf = (part: string): string[] => part.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const firstLines = linesOf(at === -1 ? text : text.slice(0, at));
  const rest = at === -1 ? [] : linesOf(text.slice(at));
  const isBrief = (line: string): boolean => input.briefLines?.has(input.hashOf(line)) === true;
  const quoted = (words: string): string | null => words.length > QUOTE_OPEN.length + QUOTE_CLOSE.length && words.startsWith(QUOTE_OPEN)
    && words.endsWith(QUOTE_CLOSE) ? words.slice(QUOTE_OPEN.length, -QUOTE_CLOSE.length) : null;
  const byNobody = (words: string): boolean => isBrief(words) || input.proven.has(words) || input.proven.has(quoted(words) ?? "");
  const byTyped = (words: string): boolean => input.typedWords.has(words) || input.typedWords.has(quoted(words) ?? "");
  /** "context": proven by texts nobody typed; "judged": it carries a typed pick or path; null: the person's. */
  const proofOf = (words: string): "context" | "judged" | null => {
    if (byNobody(words) || input.framing.frames(words, byNobody)) return "context";
    if (byTyped(words) || input.framing.frames(words, byTyped)) return "judged";
    return null;
  };
  // The page's item numbers: only in a first part of several lines, after its first line when that is a framing sentence alone, in order.
  let item = 1;
  const numbered = firstLines.map((line, index) => {
    if (firstLines.length < 2 || (index === 0 && input.framing.frames(line, () => false))) return line;
    const mark = `${String(item)}. `;
    if (!line.startsWith(mark)) return line;
    item += 1;
    return line.slice(mark.length);
  });
  const firstProofs = numbered.map(proofOf);
  const restProofs = rest.map(proofOf);
  const firstTheirs = firstLines.filter((_line, index) => firstProofs[index] === null);
  const restTheirs = rest.filter((_line, index) => restProofs[index] === null);
  const known = [...firstLines.filter((_line, index) => firstProofs[index] === "context"), ...rest.filter((_line, index) => restProofs[index] === "context")];
  if (firstTheirs.length === 0 && restTheirs.length === 0) return Object.freeze({ typed: null, known: Object.freeze(known) });
  const words = [firstTheirs.join("\n"), restTheirs.join("\n")].filter((part) => part.length > 0).join("\n\n");
  return Object.freeze({ typed: Object.freeze({ text: words, rewritable: firstLines.length === 1 && firstTheirs.length === 1 }),
    known: Object.freeze(known) });
}

/** A pick is a suggestion as the server holds it: not an own view, and word for word the stored suggestion (both trimmed). */
export function pickAsStored(pick: DigPick, stored: string | null): boolean {
  return pick.kind !== "OWN_VIEW" && stored !== null && same(stored, pick.text);
}

/**
 * The suggestion the server holds for each pick of a dig on a public debate, or null where it holds none (an own view; an id or text it
 * never offered; a read that fails). On the person's own map, their debate's answer by the pick's suggestion id (`ownSuggestionText`); on
 * someone else's page, the pick's own words when that page offers them as a suggestion, spaces closed up as the page writes them
 * (`pageSuggestions`, suggestionTextsOf).
 */
export async function storedSuggestionsOfPublicDig(picks: readonly DigPick[], from: Readonly<{ pageSuggestions: ReadonlySet<string> }>
  | Readonly<{ ownSuggestionText: (suggestionId: string) => Promise<string | null> }>): Promise<readonly (string | null)[]> {
  return Object.freeze(await Promise.all(picks.map(async (pick) => {
    if (pick.suggestion_id === null) return null;
    if ("pageSuggestions" in from) return from.pageSuggestions.has(oneLine(pick.text)) ? pick.text : null;
    return await from.ownSuggestionText(pick.suggestion_id).catch(() => null);
  })));
}

/**
 * Which texts of a dig on a public debate the person typed, by the server's own records:
 * - each own view (`OWN_VIEW` pick);
 * - each pick naming a suggestion whose text is not exactly the suggestion the server holds for it (`storedSuggestions[n]`, null when the
 *   server holds none it can read for this person: a reworded suggestion, or a page that only says a text was one);
 * - each chosen path's words the person wrote (`paths`, verified at Start); the words that are a pick's own text, its first line or the
 *   page's cut of it (a path title the page writes from a pick) are that pick's;
 * - what of the dig's question line the person wrote (`question`, questionLineTypedPart: null when every line is proven not theirs).
 * A pick that is the stored suggestion word for word, and `context` (the public debate's own question, the dug card's text, the question's
 * proven lines), go to the judge as context only. A text typed twice is given once, under its first id; `refsOf` names every place it was
 * typed. Nothing typed at all: `typed` is empty, and no call is made.
 * The same answer is kept with the dig when it joins the public debate, so the one check after the dig reads Start's decision and never
 * makes its own: `picksAsStored` (each pick, in order: true only for a suggestion picked as the server holds it) and `nothingTyped` (no
 * text of the dig is the person's).
 */
export function typedTextsOfPublicDig(input: Readonly<{
  picks: readonly DigPick[];
  storedSuggestions: readonly (string | null)[];
  paths: readonly TypedPath[] | null;
  question: QuestionTypedPart | null;
  context: readonly string[];
}>): Readonly<{ forJudge: TypedTextsForCheck; refsOf: (id: string) => readonly string[]; picksAsStored: readonly boolean[]; nothingTyped: boolean }> {
  const typed: Array<{ id: string; text: string }> = [];
  const refs = new Map<string, string[]>();
  const add = (ref: string, text: string): void => {
    const words = text.trim();
    if (words.length === 0) return;
    const earlier = typed.find((one) => same(one.text, words));
    if (earlier !== undefined) {
      refs.get(earlier.id)!.push(ref);
      return;
    }
    typed.push({ id: ref, text: words });
    refs.set(ref, [ref]);
  };
  const context: string[] = [];
  const picksAsStored = input.picks.map((pick, at) => {
    if (pickAsStored(pick, input.storedSuggestions[at] ?? null)) {
      context.push(pick.text.trim());
      return true;
    }
    add(`pick:${String(at)}`, pick.text);
    return false;
  });
  const pickWords = provenTextsOf(input.picks.map((pick) => pick.text));
  (input.paths ?? []).forEach((path, at) => {
    const words = [...new Set(path.ownWords.map((word) => word.trim()))].filter((word) => word.length > 0 && !pickWords.has(word));
    if (words.length > 0) add(`path:${String(at)}`, words.join("\n"));
  });
  if (input.question !== null) add("question", input.question.text);
  const typedWords = new Set(typed.map((one) => one.text));
  const contextOnce = [...new Set([...context, ...input.context.map((text) => text.trim())])]
    .filter((text) => text.length > 0 && !typedWords.has(text));
  // A question whose own first part is not one line of the person's holds only lines carried below it: no rewrite of it could go back in
  // a box, so any rewrite of it is compared with its whole text, and dropped by the caller (`rewritable`).
  const compareWith = new Map(typed.map((one) => [one.id,
    one.id === "question" && input.question?.rewritable === true ? questionCheckFirstPart(one.text) : one.text] as const));
  const contextTexts = contextOnce.map((text, at) => Object.freeze({ id: `context:${String(at)}`, text }));
  // A second guard: a context text that holds a typed text's words, spaces closed up, stands for that typed text when a judge names it.
  // A short typed text ("the town") turns up inside many texts nobody typed, so it ties to a context text only when it is the whole of it, or
  // long enough to be a real match: three words or more and TYPED_TEXT_LIMITS.holdsMinChars characters (a short phrase such as "the town pier"
  // turns up in a public question without being the person's; the guard is for a whole view carried in a page line).
  const holds = (context: string, mine: string): boolean => {
    const words = oneLine(mine);
    return oneLine(context) === words || ((words.split(" ").length >= 3 && words.length >= TYPED_TEXT_LIMITS.holdsMinChars)
      && oneLine(context).includes(words));
  };
  const contextHolds = new Map(contextTexts.map((one) => [one.id,
    Object.freeze(typed.filter((mine) => holds(one.text, mine.text)).map((mine) => mine.id))] as const)
    .filter(([, held]) => held.length > 0));
  return Object.freeze({
    forJudge: Object.freeze({ typed: Object.freeze(typed.map((one) => Object.freeze({ ...one }))),
      context: Object.freeze(contextTexts), compareWith, contextHolds }),
    refsOf: (id: string) => Object.freeze([...(refs.get(id) ?? [])]),
    picksAsStored: Object.freeze(picksAsStored),
    nothingTyped: typed.length === 0 && picksAsStored.every((asStored) => asStored)
  });
}
