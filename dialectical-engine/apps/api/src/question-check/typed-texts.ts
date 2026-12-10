import { purposeAnswerSentence, WEB_CONTRACT_LIMITS, type DigBrief, type DigPick } from "@debateai/contract";
import { questionCheckFirstPart } from "./verdict.js";

/**
 * A dig on a public debate is judged text by text: what the person typed apart from what they did not write. Only a typed text can be
 * the reason details that could identify a person are found, and only a typed text gets a rewrite. Which texts are typed is decided
 * here, from what the server holds, never from what the page says about them.
 */

/** One typed text as the judge is given it: the id the server issued (`pick:<n>`, `path:<n>` or `question`) and its words. */
export type TypedTextForCheck = Readonly<{ id: string; text: string }>;

/**
 * What the judge is given for a dig on a public debate: the typed texts, each once, and the texts the person did not write (`context`),
 * which help the judge read the typed ones and are never named or rewritten. `compareWith`: for each id, the words a rewrite of it must
 * not merely repeat (the whole text; for the question, its first part, the part the person reads as the dig's question).
 */
export type TypedTextsForCheck = Readonly<{ typed: readonly TypedTextForCheck[]; context: readonly string[];
  compareWith: ReadonlyMap<string, string> }>;

/** A chosen path as the server verified it: who wrote it and the words of it the person wrote. */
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

/** What of a dig's question line the person wrote: its words, and whether its first part is among them (a rewrite can go back there). */
export type QuestionTypedPart = Readonly<{ text: string; rewritable: boolean }>;

/**
 * What of a dig's question line the person wrote, from what the server can prove; null when it can prove every line is not theirs. A
 * line is not theirs when it is, word for word:
 * - a line of the brief the server signed for this person, debate and point (`briefLines`, its hashes; null: no brief that verifies);
 * - or the debate's own question as the page carries it below the dig's (quoted, perhaps cut with "…"), or one of that question's own
 *   added lines (`parentQuestion`, the public debate's question).
 * The first part (before the first blank line) is the dig's own question: a brief's kept as it was, or the person's. Everything else is
 * theirs: an edited question, an answer typed under "Other…", a page with no brief or one whose reference does not verify. `known`: the
 * lines of the brief found, which go to the judge as context.
 */
export function questionLineTypedPart(input: Readonly<{ questionLine: string; briefLines: ReadonlySet<string> | null; parentQuestion: string | null;
  hashOf: (line: string) => string }>): Readonly<{ typed: QuestionTypedPart | null; known: readonly string[] }> {
  const text = input.questionLine.trim();
  const at = text.search(BLANK_LINE);
  const first = (at === -1 ? text : text.slice(0, at)).trim();
  const rest = at === -1 ? [] : text.slice(at).split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const isBrief = (line: string): boolean => input.briefLines?.has(input.hashOf(line)) === true;
  const parent = input.parentQuestion?.trim() ?? "";
  const parentAt = parent.search(BLANK_LINE);
  const parentOwn = oneLine(parentAt === -1 ? parent : parent.slice(0, parentAt));
  const parentAdded = parentAt === -1 ? [] : parent.slice(parentAt).split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const isParent = (line: string): boolean => {
    if (parent.length === 0) return false;
    if (parentAdded.includes(line)) return true;
    if (!line.startsWith(QUOTE_OPEN) || !line.endsWith(QUOTE_CLOSE)) return false;
    const quoted = line.slice(QUOTE_OPEN.length, -QUOTE_CLOSE.length);
    if (quoted === parentOwn) return true;
    const kept = quoted.endsWith(ELLIPSIS) ? quoted.slice(0, -ELLIPSIS.length).trimEnd() : null;
    return kept !== null && kept.length > 0 && parentOwn.startsWith(kept);
  };
  const firstTheirs = first.length > 0 && !isBrief(first);
  const unknown = rest.filter((line) => !isBrief(line) && !isParent(line));
  const known = [...(first.length > 0 && !firstTheirs ? [first] : []), ...rest.filter(isBrief)];
  if (!firstTheirs && unknown.length === 0) return Object.freeze({ typed: null, known: Object.freeze(known) });
  const words = firstTheirs ? [first, ...(unknown.length === 0 ? [] : ["", unknown.join("\n")])].join("\n") : unknown.join("\n");
  return Object.freeze({ typed: Object.freeze({ text: words, rewritable: firstTheirs }), known: Object.freeze(known) });
}

/**
 * Which texts of a dig on a public debate the person typed, by the server's own records:
 * - each own view (`OWN_VIEW` pick);
 * - each pick naming a suggestion whose text is not exactly the suggestion the server stored under that id (`storedSuggestions[n]`,
 *   null when the server holds none it can read for this person: a reworded suggestion, or a page that only says a text was one);
 * - each chosen path's words the person wrote (`paths`, verified at Start; the words that are a pick's own text are that pick's);
 * - what of the dig's question line the person wrote (`question`, questionLineTypedPart: null when every line of it is known not to
 *   be theirs).
 * A pick that is the stored suggestion word for word, and `context` (the public debate's own question, the dug card's text, the brief's
 * lines the question kept as they were), go to the judge as context only. A text typed twice is given once, under its first id; `refsOf`
 * names every place it was typed. Nothing typed at all: `typed` is empty, and no call is made.
 */
export function typedTextsOfPublicDig(input: Readonly<{
  picks: readonly DigPick[];
  storedSuggestions: readonly (string | null)[];
  paths: readonly TypedPath[] | null;
  question: QuestionTypedPart | null;
  context: readonly string[];
}>): Readonly<{ forJudge: TypedTextsForCheck; refsOf: (id: string) => readonly string[] }> {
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
  input.picks.forEach((pick, at) => {
    const stored = pick.kind === "OWN_VIEW" ? null : input.storedSuggestions[at] ?? null;
    if (stored !== null && same(stored, pick.text)) context.push(pick.text.trim());
    else add(`pick:${String(at)}`, pick.text);
  });
  const pickTexts = input.picks.map((pick) => pick.text.trim());
  (input.paths ?? []).forEach((path, at) => {
    const words = [...new Set(path.ownWords.map((word) => word.trim()))].filter((word) => word.length > 0 && !pickTexts.includes(word));
    if (words.length > 0) add(`path:${String(at)}`, words.join("\n"));
  });
  if (input.question !== null) add("question", input.question.text);
  const typedWords = new Set(typed.map((one) => one.text));
  const contextOnce = [...new Set([...context, ...input.context.map((text) => text.trim())])]
    .filter((text) => text.length > 0 && !typedWords.has(text));
  // A question whose own first part is the brief's, kept, holds only lines carried below it: no rewrite of it could go back in its box,
  // so any rewrite of it is compared with its whole text, and dropped by the caller (`rewritable`).
  const compareWith = new Map(typed.map((one) => [one.id,
    one.id === "question" && input.question?.rewritable === true ? questionCheckFirstPart(one.text) : one.text] as const));
  return Object.freeze({
    forJudge: Object.freeze({ typed: Object.freeze(typed.map((one) => Object.freeze({ ...one }))), context: Object.freeze(contextOnce), compareWith }),
    refsOf: (id: string) => Object.freeze([...(refs.get(id) ?? [])])
  });
}
