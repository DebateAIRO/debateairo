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
 * merely repeat (the whole text; for the question, its first part, the part the person reads as the dig's question).
 */
export type TypedTextsForCheck = Readonly<{ typed: readonly TypedTextForCheck[]; context: readonly TypedTextForCheck[];
  compareWith: ReadonlyMap<string, string> }>;

/** A chosen path as the server verified it: the words of it the person wrote. */
export type TypedPath = Readonly<{ ownWords: readonly string[] }>;

const same = (a: string, b: string): boolean => a.trim() === b.trim();
/** Spaces closed up to one, as the page writes each line of a dig's question (apps/ui/lib/v4/askText.ts oneLine). */
const oneLine = (value: string): string => value.replace(/\s+/gu, " ").trim();
const BLANK_LINE = /\n[^\S\n]*\n/u;
const QUOTE_OPEN = "“";
const QUOTE_CLOSE = "”";
const ELLIPSIS = "…";
/** A numbered item of a dig of several things, as the page writes it ("2. …"). */
const NUMBERED = /^\d+\.\s+/u;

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
 * Texts the server can prove are not this person's typing: every string the public page it read holds (whatever its field), each also as
 * its first part and line by line, and the dig's picks (the typed ones are judged as picks of their own). A text is proven when it is
 * one of them word for word, spaces closed up, or the page's cut of one ("…" after a part of it).
 */
export type ProvenTexts = Readonly<{ has: (text: string) => boolean }>;

export function provenTextsOf(texts: readonly string[]): ProvenTexts {
  const all = new Set<string>();
  for (const text of texts) {
    const at = text.search(BLANK_LINE);
    for (const part of [text, at === -1 ? text : text.slice(0, at), ...text.split("\n")]) {
      const words = oneLine(part);
      if (words.length > 0) all.add(words);
    }
  }
  const list = [...all];
  return Object.freeze({
    has: (text: string): boolean => {
      const words = oneLine(text);
      if (words.length === 0) return false;
      if (all.has(words)) return true;
      if (!words.endsWith(ELLIPSIS)) return false;
      const kept = words.slice(0, -ELLIPSIS.length).trimEnd();
      return kept.length > 0 && list.some((one) => one.startsWith(kept));
    }
  });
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
 * What of a dig's question line the person wrote, line by line, from what the server can prove; null when every line is proven not
 * theirs. A line is not theirs when, its item number ("2. ") aside, it is word for word:
 * - a line of the brief the server signed for this person, debate, point and page, within its lifetime (`briefLines`, their hashes;
 *   null: no brief that verifies);
 * - a proven text (`proven`), alone or in the page's quote marks;
 * - or one of the page's framing sentences, in any language the site ships, around a proven text, or alone (`framing`).
 * Any other line is theirs: an edited question, an answer typed under "Other…", a word added to a pick's line, or a page that writes
 * something no shipped page writes. The first part (before the first blank line) is the dig's own question: when it is one line and theirs,
 * a rewrite of it can go back in the brief's question box. `known`: the lines proven, which go to the judge as context.
 */
export function questionLineTypedPart(input: Readonly<{ questionLine: string; briefLines: ReadonlySet<string> | null; proven: ProvenTexts;
  framing: DigFraming; hashOf: (line: string) => string }>): Readonly<{ typed: QuestionTypedPart | null; known: readonly string[] }> {
  const text = input.questionLine.trim();
  const at = text.search(BLANK_LINE);
  const linesOf = (part: string): string[] => part.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const firstLines = linesOf(at === -1 ? text : text.slice(0, at));
  const rest = at === -1 ? [] : linesOf(text.slice(at));
  const isBrief = (line: string): boolean => input.briefLines?.has(input.hashOf(line)) === true;
  const provenAlone = (words: string): boolean => {
    if (isBrief(words) || input.proven.has(words)) return true;
    return words.length > QUOTE_OPEN.length + QUOTE_CLOSE.length && words.startsWith(QUOTE_OPEN) && words.endsWith(QUOTE_CLOSE)
      && input.proven.has(words.slice(QUOTE_OPEN.length, -QUOTE_CLOSE.length));
  };
  const isKnown = (line: string): boolean => {
    for (const words of NUMBERED.test(line) ? [line, line.replace(NUMBERED, "")] : [line]) {
      if (provenAlone(words) || input.framing.frames(words, provenAlone)) return true;
    }
    return false;
  };
  const firstTheirs = firstLines.filter((line) => !isKnown(line));
  const restTheirs = rest.filter((line) => !isKnown(line));
  const known = [...firstLines, ...rest].filter((line) => isKnown(line));
  if (firstTheirs.length === 0 && restTheirs.length === 0) return Object.freeze({ typed: null, known: Object.freeze(known) });
  const words = [firstTheirs.join("\n"), restTheirs.join("\n")].filter((part) => part.length > 0).join("\n\n");
  return Object.freeze({ typed: Object.freeze({ text: words, rewritable: firstLines.length === 1 && firstTheirs.length === 1 }),
    known: Object.freeze(known) });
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
  return Object.freeze({
    forJudge: Object.freeze({ typed: Object.freeze(typed.map((one) => Object.freeze({ ...one }))),
      context: Object.freeze(contextOnce.map((text, at) => Object.freeze({ id: `context:${String(at)}`, text }))), compareWith }),
    refsOf: (id: string) => Object.freeze([...(refs.get(id) ?? [])])
  });
}
