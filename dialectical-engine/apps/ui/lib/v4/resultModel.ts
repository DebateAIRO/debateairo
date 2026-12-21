import type { DebateResult } from "@debateai/contract";

/*
 * Intent first, part 3b (spec 2026-12-21 §5 "The finished page, top"; plan decisions 2 and 5): the result a debate built, as the page
 * draws it. Pure: nothing here fetches, stores or words anything; the labels are the block's (components/v4/V4ResultBlock.tsx).
 *
 *  - Rows: code, never the dots the AI typed, makes the amount column. A line is a row when a leader (three or more dots, a run of
 *    ellipses, or a tab) or "name:" stands between a non-empty name and an amount side that starts as an amount does (a digit, a dot and
 *    a digit, or a fraction sign such as "½", with "~", "≈", "<", ">" or "±" before them if any) and is at most 32 characters; the
 *    name goes left, the amount right. Every other line is one plain
 *    line ("Step 2: bake 20 min" is an instruction, not an amount; final review C-M1). Line order is the result's own. This is the view's
 *    layout only: which lines the amounts check lists is the runner's own rule (apps/runner/src/result-amounts.ts, any digit anywhere).
 *  - A plain line that starts with an amount ("500 g קמח": digits, their marks and one short Latin unit) keeps that amount as one
 *    left-to-right piece, the rest of the line as it is, so a right-to-left line never reads "g 500" (the review of Task 1; decision 2
 *    kept: the line stays a plain line). The PDF can draw the same two pieces. In a right-to-left block (`resultLeadOf(line, true)`,
 *    the page's and the PDF's one rule) the leading number may also be a range, a time, a fraction or a decimal ("20–25", "9:30",
 *    "1½", "1/2", ".5", "1,5"; final review C-I2), so a row such as "מים: 20-25 דקות" keeps only that number apart, its words in the
 *    block's direction. Any other block keeps the narrower rule and its markup as it was.
 *  - A line no path argued is one the code check listed, matched exactly (the check copies the line as written).
 *  - "Builds on": each page is its title, else its site; its link is kept only when it is a web address (http or https).
 */

/** The longest amount side ("180 g", "2 tablespoons, softened") after "name:" or a leader; a longer one is a sentence. */
const COLON_TAIL_MAX = 32;
/** A leader: three or more dots, a run of ellipses, or a tab, with the spaces, dots and tabs around it (a dot before a digit is the amount's). */
const LEADER = /^(.*?)[ \t]*(?:\.{3,}|…+|\t)(?:[ \t…]|\.(?!\p{Nd}))*(.*)$/u;
/** The amount a line starts with: "~" or "≈" if any, digits and their marks, then at most one short Latin unit ("g", "kg", "°C", "%"),
 *  before a space or the end. */
const LEAD = /^[~≈]?\p{Nd}[\p{Nd}.,]*(?:\s?[\p{Script=Latin}°%]{1,4})?(?=\s|$)/u;
/** Final review C-I2, right to left only: "~", "≈", "<", ">" or "±" if any, then a number: digit runs (with their "." and ",")
 *  joined by ":", "/", "-", "–", "×" or "x" ("20-25", "9:30", "1/2", "2×3"), a decimal point first (".5"), a fraction sign after the
 *  digits or alone ("1½", "½"); then at most one short Latin unit or a "%" or "°", attached or after one space; before a space or the end. */
const RTL_LEAD = /^[~≈<>±]?(?:\.?\p{Nd}[\p{Nd}.,]*(?:[:/\-–×x]\p{Nd}[\p{Nd}.,]*)*\p{No}?|\p{No})(?:\s?[\p{Script=Latin}°%]{1,4})?(?=\s|$)/u;
/** "name: tail", the colon followed by a space (so a time such as 18:00 is never cut). */
const COLON = /^([^:]*?)[ \t]*:[ \t]+(.*)$/u;
/** An amount side starts as an amount does: a digit, a dot and a digit (".5 g"), a fraction sign ("½ cup"), "~", "≈", "<", ">" or "±"
 *  before them ("~200 g"); "then rest 2 hours" and "older pupils start at 9:30" are sentences. One rule for the leader and the colon
 *  (final review C-M1), and every amount it admits starts as the right-to-left number run does (RTL_LEAD). */
const AMOUNT_START = /^[~≈<>±]?(?:\.?\p{Nd}|\p{No})/u;

/** A line as a name and an amount (plan decision 2), or null when it is one plain line. */
export function resultRowOf(line: string): { name: string; amount: string } | null {
  const leader = LEADER.exec(line);
  if (leader !== null) {
    const name = leader[1]!.trim();
    const amount = leader[2]!.trim();
    if (name.length > 0 && AMOUNT_START.test(amount) && [...amount].length <= COLON_TAIL_MAX) return { name, amount };
  }
  const colon = COLON.exec(line);
  if (colon === null) return null;
  const name = colon[1]!.trim();
  const amount = colon[2]!.trim();
  return name.length > 0 && AMOUNT_START.test(amount) && [...amount].length <= COLON_TAIL_MAX ? { name, amount } : null;
}

/**
 * The amount a plain line (or a row's amount) starts with and the rest (amount + rest is the line), or null when it starts with none.
 * `rtl`: the block reads right to left, so the wider number run applies (final review C-I2); the page and the PDF both ask it this way.
 */
export function resultLeadOf(line: string, rtl = false): { amount: string; rest: string } | null {
  const lead = (rtl ? RTL_LEAD : LEAD).exec(line);
  return lead === null ? null : { amount: lead[0], rest: line.slice(lead[0].length) };
}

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

/** A web address, else null: nothing but http and https is ever drawn as a link. */
function webLink(link: string | null): string | null {
  if (link === null) return null;
  try {
    const protocol = new URL(link).protocol;
    return protocol === "https:" || protocol === "http:" ? link : null;
  } catch {
    return null;
  }
}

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
