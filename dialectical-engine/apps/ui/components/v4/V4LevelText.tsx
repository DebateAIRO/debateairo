"use client";

import { useState, type CSSProperties } from "react";

/*
 * What the picked level gives, on a plate under the level choice (owner, 28 Dec 2026, draft A). The sentence used to be swapped in
 * one frame; now the old one fades and the new one's words settle in reading order. The rules are in 10-ask.css.
 *
 *  - Every level's sentence holds its room (.a4LvHold), so the plate is as tall as the longest and nothing below it moves.
 *  - The held sentences and the one that leaves are drawn from an attribute: they are not in the page's text.
 *  - A screen reader hears the whole sentence from one place that stays (.a4AskSample); the drawn words are hidden from it.
 *  - Nothing plays when the page opens; only a change of level does (data-moved).
 */

/** A run of letters longer than this is a sentence written without spaces (Chinese, Japanese), not a word. */
const LONGEST_WORD = 24;
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/** The words that settle one by one, or null when the sentence settles as one piece. A no-break space stays inside its word. */
function wordsOf(text: string): readonly string[] | null {
  const words = text.split(/ +/u).filter((word) => word !== "");
  return NO_SPACES.test(text) || words.some((word) => word.length > LONGEST_WORD) ? null : words;
}

export function V4LevelText<T extends string>({ options, value, textOf }: Readonly<{
  options: readonly T[];
  value: T;
  textOf: (option: T) => string;
}>) {
  const [move, setMove] = useState<Readonly<{ to: T; from: T | null; count: number }>>({ to: value, from: null, count: 0 });
  if (move.to !== value) setMove({ to: value, from: move.to, count: move.count + 1 });
  const text = textOf(value), words = wordsOf(text);
  return (
    <div className="a4LvPlate" data-moved={move.count > 0 ? "1" : undefined}>
      <p className="sr a4AskSample" aria-live="polite">{text}</p>
      <div className="a4LvSays" aria-hidden="true">
        {options.map((option) => <span key={option} className="a4LvHold" data-text={textOf(option)} />)}
        {move.from === null ? null : <span key={`gone-${move.count}`} className="a4LvGone" data-text={textOf(move.from)} />}
        <span key={`say-${move.count}`} className="a4LvSay">
          {words === null ? text : words.map((word, i) => [
            i === 0 ? null : " ",
            <span key={i} className="a4LvW" style={{ "--i": i } as CSSProperties}>{word}</span>
          ])}
        </span>
      </div>
    </div>
  );
}
