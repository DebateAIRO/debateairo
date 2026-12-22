import type { DebateResult } from "@debateai/contract";

import { resultLeadOf, resultRowOf, webLink } from "./endGameModel.js";

/*
 * Intent first, part 3b (spec 2026-12-21 §5 "The finished page, top"; plan decision 5): the older result a debate built, as the report
 * page, its PDF and the public page draw it. Pure: nothing here fetches, stores or words anything; the labels are the block's
 * (components/v4/V4ResultBlock.tsx). Which lines are a name and an amount is the one rule of ./endGameModel.ts.
 *
 *  - A line no path argued is one the code check listed, matched exactly (the check copies the line as written).
 *  - "Builds on": each page is its title, else its site; its link is kept only when it is a web address (http or https).
 */
export { resultLeadOf, resultRowOf };

/** A line: a row (name and amount), or a plain line, which may start with an amount kept in one piece (`lead`, only when `row` is null). */
export type V4ResultLine = {
  text: string;
  row: { name: string; amount: string } | null;
  lead: { amount: string; rest: string } | null;
  unargued: boolean;
};

export type V4Result = {
  parts: { heading: string | null; lines: V4ResultLine[] }[];
  stillArgued: string[];
  notArgued: string[];
  testingChanged: string | null;
  /** Some line's amounts no path argued: the block then shows the note its marks point to. */
  anyUnargued: boolean;
  /** null: written from the AIs' own knowledge; []: pages were given and the result names none. */
  buildsOn: { label: string; link: string | null }[] | null;
  harm: boolean;
  /** The debate's language (its AI text is marked with it); undefined when the page does not know it. */
  lang: string | undefined;
};

/** The result the page draws, or null when the debate has none (every debate that asked for no thing). */
export function v4ResultOf(result: DebateResult | undefined, lang: string | undefined): V4Result | null {
  if (result === undefined) return null;
  const unargued = new Set(result.unargued_amount_lines);
  const parts = result.parts.map((part) => ({
    heading: part.heading,
    lines: part.lines.map((text) => {
      const row = resultRowOf(text);
      return { text, row, lead: row === null ? resultLeadOf(text) : null, unargued: unargued.has(text) };
    })
  }));
  const buildsOn = result.builds_on === null ? null : result.builds_on.map((page) => {
    const title = page.title?.trim() ?? "";
    return { label: title.length > 0 ? title : page.site, link: webLink(page.link) };
  });
  return {
    parts,
    stillArgued: [...result.still_argued],
    notArgued: [...result.not_argued],
    testingChanged: result.testing_changed,
    anyUnargued: parts.some((part) => part.lines.some((line) => line.unargued)),
    buildsOn,
    harm: result.harm,
    lang
  };
}
