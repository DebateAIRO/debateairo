import type { CorrectedEndGame, EndGame, Notebook } from "@debateai/contract";
import { isSaidBefore, lineTextsOf } from "./end-game-checks.js";

/**
 * WHICH LINES OF AN ANSWER A DIG CHANGED (the end game, stage 2; Ruling 69). Worked out by code, against the version the new one was written
 * from: nobody asks an AI what it changed. A line is marked when both hold:
 *  - no line before says the same with the same other option (`isSaidBefore`: its words and signs, spelled or ordered differently). Where it stands does
 *    not count, nor the number that counts a list, so one new step does not mark every step after it;
 *  - it rests on something this dig brought or closed. The whole answer is written again after every dig, so a line may be said in other words with
 *    nothing of the dig behind it, and a person is never told that their dig changed such a line.
 * A line that went is not listed, and a line's state and reason alone are no change of it.
 *
 * Only for a person's own answer, changed by their own dig (Ruling 89); the caller knows whose it is.
 */

type SaidLine = Readonly<{ heading: string | null; text: string; other: string }>;
const linesOf = (endGame: EndGame): readonly SaidLine[] => lineTextsOf(endGame.parts).map(({ heading, line, text }) => ({ heading, text, other: line.other ?? "" }));

/** Each line before stands for one line now. Which one is told first by the very same words in the same part, then by the same words, then by what they say. */
const RULES: readonly ((now: SaidLine, before: SaidLine) => boolean)[] = Object.freeze([
  (now, before) => now.heading === before.heading && now.text === before.text && now.other === before.other,
  (now, before) => now.text === before.text && now.other === before.other,
  (now, before) => isSaidBefore(now.text, before.text) && isSaidBefore(now.other, before.other)
]);

/** What a dig brought to an answer or closed in it, by the names a line may rest on (none: it settled nothing), and what each line rests on, as its notebook keeps it. */
export type BroughtByDig = Readonly<{ refs: ReadonlySet<string>; rests_on: Notebook["rests_on"] }>;

/** The answer with its changed lines marked. `before` null, or as staff corrected it: nothing tells what changed, so no line is marked. */
export function withChangedLines(after: EndGame, before: EndGame | CorrectedEndGame | null, dig: BroughtByDig): EndGame {
  const lines = linesOf(after);
  const unmatched = new Set(lines.keys());
  if (before === null || "corrected" in before) unmatched.clear();
  else {
    const left = [...linesOf(before)];
    for (const rule of RULES) {
      for (const at of [...unmatched]) {
        const found = left.findIndex((line) => rule(lines[at]!, line));
        if (found === -1) continue;
        left.splice(found, 1);
        unmatched.delete(at);
      }
    }
  }
  const restsOnDig = (part: number, line: number): boolean =>
    dig.rests_on.some((one) => one.part === part && one.line === line && one.refs.some((ref) => dig.refs.has(ref)));
  let at = -1;
  return { ...after, parts: after.parts.map((part, partAt) => ({ ...part, lines: part.lines.map(({ changed: _changed, ...line }, lineAt) => {
    at += 1;
    return unmatched.has(at) && restsOnDig(partAt, lineAt) ? { ...line, changed: true as const } : line;
  }) })) };
}
