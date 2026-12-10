import type { DigPick } from "@debateai/contract";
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

/**
 * Which texts of a dig on a public debate the person typed, by the server's own records:
 * - each own view (`OWN_VIEW` pick);
 * - each pick naming a suggestion whose text is not exactly the suggestion the server stored under that id (`storedSuggestions[n]`,
 *   null when the server holds none it can read for this person: a reworded suggestion, or a page that only says a text was one);
 * - each chosen path's words the person wrote (`paths`, verified at Start; the words that are a pick's own text are that pick's);
 * - the dig's own question line, always: the page writes it, and nothing the server holds tells an untouched AI wording apart from
 *   the person's (an edited brief question, an answer typed under "Other…").
 * A pick that is the stored suggestion word for word, and `context` (the public debate's own question, the dug card's text), go to the
 * judge as context only. A text typed twice is given once, under its first id; `refsOf` names every place it was typed.
 */
export function typedTextsOfPublicDig(input: Readonly<{
  picks: readonly DigPick[];
  storedSuggestions: readonly (string | null)[];
  paths: readonly TypedPath[] | null;
  questionLine: string;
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
  add("question", input.questionLine);
  const typedWords = new Set(typed.map((one) => one.text));
  const contextOnce = [...new Set([...context, ...input.context.map((text) => text.trim())])]
    .filter((text) => text.length > 0 && !typedWords.has(text));
  const compareWith = new Map(typed.map((one) => [one.id, one.id === "question" ? questionCheckFirstPart(one.text) : one.text] as const));
  return Object.freeze({
    forJudge: Object.freeze({ typed: Object.freeze(typed.map((one) => Object.freeze({ ...one }))), context: Object.freeze(contextOnce), compareWith }),
    refsOf: (id: string) => Object.freeze([...(refs.get(id) ?? [])])
  });
}
