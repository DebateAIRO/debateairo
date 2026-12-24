import type { CorrectedEndGame, EndGame, EndGameLineState, MainAnswerVersion } from "@debateai/contract";
import { t, type MessageCatalog } from "../i18n/translate.js";

/*
 * The end game (design 2026-12-22, parts 5, 9 and 10): when a person asked for a thing (a recipe, a plan, a letter), that thing is the
 * answer. This is its view-model, as components/v4/V4EndGame.tsx draws it. Pure: nothing here fetches or stores anything.
 *
 *  - Marks come from the structure alone: a line's state, its other option, the open points and what was set aside. A line whose words
 *    look like a mark ("[still open: or 200 g]") is an ordinary line; nothing is read out of a text.
 *  - Rows: code, never the dots the AI typed, makes the amount column. A line is a row when a leader (three or more dots, a run of
 *    ellipses, or a tab) or "name:" stands between a non-empty name and an amount side that starts as an amount does (a digit, a dot and
 *    a digit, or a fraction sign such as "½", with "~", "≈", "<", ">" or "±" before them if any) and is at most 32 characters; the
 *    name goes left, the amount right. Every other line is one plain line ("Step 2: bake 20 min" is an instruction, not an amount). The
 *    runner's checks read a line by the same rule (apps/runner/src/end-game-checks.ts `itemOf`); tests/support/end-game-samples.ts holds
 *    both to the same lines.
 *  - A plain line that starts with an amount ("500 g קמח": digits, their marks and one short Latin unit) keeps that amount as one
 *    left-to-right piece, the rest of the line as it is, so a right-to-left line never reads "g 500". In a block not known to be left to
 *    right (right to left, or of unknown language: `resultLeadOf(line, true)`, the page's and the PDF's one rule) the leading number may
 *    also be a range, a time, a fraction or a decimal ("20–25", "9:30", "1½", "1/2", ".5", "1,5", "١٫٥"), so a row such as
 *    "מים: 20-25 דקות" keeps only that number apart, its words in the block's direction.
 */

/** How many headings and lines the card shows before "Show all"; a thing at most FOLD_SLACK longer is shown whole. */
export const END_GAME_FOLD_LINES = 15;
const FOLD_SLACK = 3;
/** How many of `lineCount` headings and lines show at first: all of them when folding would hide only a few. */
export const endGameShownAtFirst = (lineCount: number): number => (lineCount <= END_GAME_FOLD_LINES + FOLD_SLACK ? lineCount : END_GAME_FOLD_LINES);

/** The longest amount side ("180 g", "2 tablespoons, softened") after "name:" or a leader; a longer one is a sentence. */
const COLON_TAIL_MAX = 32;
/** A leader: three or more dots, a run of ellipses, or a tab, with the spaces, dots and tabs around it (a dot before a digit is the amount's). */
const LEADER = /^(.*?)[ \t]*(?:\.{3,}|…+|\t)(?:[ \t…]|\.(?!\p{Nd}))*(.*)$/u;
/** The amount a line starts with: "~" or "≈" if any, digits and their marks, then at most one short Latin unit ("g", "kg", "°C", "%"),
 *  before a space or the end. */
const LEAD = /^[~≈]?\p{Nd}[\p{Nd}.,]*(?:\s?[\p{Script=Latin}°%]{1,4})?(?=\s|$)/u;
/** Final review C-I2, any block not known to be left to right: "~", "≈", "<", ">" or "±" if any, then a number: digit groups joined
 *  by ".", ",", "٫", "٬", ":", "/", "-", "–", "×" or "x" ("1,5", "١٫٥", "20-25", "9:30", "1/2", "2×3"), a decimal point first (".5"),
 *  a number sign after the digits ("1½"), or a vulgar fraction alone ("½", "⅓"; never "¹" or "②" alone); then "%", "٪" or "°"
 *  attached, or at most one short Latin unit, attached or after one space. It ends on a digit, a fraction, a percent or a degree,
 *  before a space, a comma or the end, so "2, 3" keeps only "2" and its comma stays with the words. */
const RTL_LEAD = /^[~≈<>±]?(?:\.?\p{Nd}+(?:[.,\u066B\u066C:/\-–×x]\p{Nd}+)*\p{No}?|[\u00BC-\u00BE\u2150-\u215E])[%\u066A°]?(?:\s?[\p{Script=Latin}°%]{1,4})?(?=[\s,\u060C]|$)/u;
/** "name: tail", the colon followed by a space (so a time such as 18:00 is never cut); the full-width colon of Chinese and Japanese
 *  ("黄油：180克") needs none, unless it stands between two digits, where it is a time or a ratio. */
const COLON = /^([^:：]*?)[ \t]*(?:[:：][ \t]+|(?<!\p{Nd})：|：(?!\p{Nd}))(.*)$/u;
/** An amount side starts as an amount does: a digit, a dot and a digit (".5 g"), a vulgar fraction ("½ cup"; never a superscript or a
 *  circled digit alone: "Note: ¹ see below"), "~", "≈", "<", ">" or "±" before them ("~200 g"); "then rest 2 hours" and "older pupils
 *  start at 9:30" are sentences. One rule for the leader and the colon (final review C-M1), and every amount it admits starts as the
 *  wide number run does (RTL_LEAD). */
const AMOUNT_START = /^[~≈<>±]?(?:\.?\p{Nd}|[\u00BC-\u00BE\u2150-\u215E])/u;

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
 * `rtl`: the block is not known to read left to right (right to left, or of unknown language), so the wider number run applies (final
 * review C-I2); the page and the PDF both ask it this way.
 */
export function resultLeadOf(line: string, rtl = false): { amount: string; rest: string } | null {
  const lead = (rtl ? RTL_LEAD : LEAD).exec(line);
  return lead === null ? null : { amount: lead[0], rest: line.slice(lead[0].length) };
}

/**
 * "Updated after your dig" is said only when the answer's current version says its dig was the owner's own (`dug_by`): a visitor's dig of a
 * public debate, or a version that does not say whose it was, is never called the reader's.
 */
export function updatedByOwnersDig(version: Pick<MainAnswerVersion, "dug_by"> | null | undefined): boolean {
  return version?.dug_by === "OWNER";
}

/** A web address, else null: nothing but http and https is ever drawn as a link. */
export function webLink(link: string | null): string | null {
  if (link === null) return null;
  try {
    const protocol = new URL(link).protocol;
    return protocol === "https:" || protocol === "http:" ? link : null;
  } catch {
    return null;
  }
}

/** One line of the thing: its name and amount when it reads as one, its state, a still-open line's other option, whether its amount was
 *  argued by no path (its "*"), and whether the dig that wrote this version changed it: said only on the person's own debate page, after
 *  their own dig (`updatedByOwnersDig`). */
export type V4EndGameLine = { text: string; row: { name: string; amount: string } | null; state: EndGameLineState; other: string | null; unargued: boolean;
  changed: boolean };

export type V4EndGame = {
  /** null when the team corrected it: the page is not told what was asked for. */
  askedFor: string | null;
  /** null when the team corrected it: only its plain lines are left. */
  title: string | null;
  parts: { heading: string | null; lines: V4EndGameLine[] }[];
  /** The team's correction (a public page only): its two texts, line by line, and nothing of the structure. */
  corrected: { answer: string[]; details: string[] } | null;
  /** Headings and lines together: what the fold counts. */
  lineCount: number;
  /** Why this version, what stands against it (left out when nothing does), what to do next. */
  reasons: string[];
  choices: { choice: string; why: string }[];
  /** Each with its mark and `would_change`, what it would change, as the server checked it; null: it sent none, and nothing is said of it. */
  open: EndGame["open"];
  /** `site`: the reason is the site's own words ("not read in full"), not the debate's text. */
  setAside: { what: string; why: string; site?: true }[];
  /** The debate was too long for the AI that wrote the answer to read whole: the last line of "Set aside, and why" says so. */
  shortened?: true;
  checkingChanged: string | null;
  /** Any line of it, behind the fold too, holds an amount that was not argued. */
  anyUnargued: boolean;
  /** null: written from the AIs' own knowledge; []: nothing is said of it (pages were given and the answer names none, or the team corrected
   *  it and the page is not told). */
  buildsOn: { label: string; link: string | null }[] | null;
  harm: boolean;
  /** No AI could check it: the pages and the PDF say so, and never how sure it is. */
  unchecked: boolean;
  /** The debate's language (its text is marked with it); undefined when the page does not know it. */
  lang: string | undefined;
};

/** The answer that is the thing asked for, as the page draws it; null when the answer has no such structure. */
export function v4EndGameOf(endGame: EndGame | CorrectedEndGame | undefined, lang: string | undefined, catalog: MessageCatalog): V4EndGame | null {
  if (endGame === undefined) return null;
  // Tested first: a corrected one holds its two texts and its two marks, and no other member of the full shape.
  if ("corrected" in endGame) {
    const { answer, details } = endGame.corrected;
    return { askedFor: null, title: null, parts: [], corrected: { answer: [...answer], details: [...details] }, lineCount: answer.length, reasons: [],
      choices: [], open: [], setAside: [], checkingChanged: null, anyUnargued: false, buildsOn: [], harm: endGame.harm,
      unchecked: endGame.unchecked === true, lang };
  }
  const parts = endGame.parts.map((part) => ({
    heading: part.heading,
    lines: part.lines.map((line): V4EndGameLine =>
      ({ text: line.text, row: resultRowOf(line.text), state: line.state, other: line.other, unargued: line.unargued_amount,
        changed: line.changed === true }))
  }));
  const { why_this_version, stands_against, what_next } = endGame.reasons;
  return {
    askedFor: endGame.asked_for,
    title: endGame.title,
    parts,
    corrected: null,
    lineCount: parts.reduce((sum, part) => sum + part.lines.length + (part.heading === null ? 0 : 1), 0),
    reasons: [why_this_version, stands_against, what_next].filter((text) => text !== ""),
    choices: endGame.choices.map(({ choice, why }) => ({ choice, why })),
    open: [...endGame.open],
    setAside: endGame.set_aside.map(({ what, why }) =>
      (why === null ? { what, why: t(catalog, "v4.endGame.notReadInFull"), site: true as const } : { what, why })),
    ...(endGame.shortened === true ? { shortened: true as const } : {}),
    // Never on one no AI could check: another AI's objection may have changed it, but nobody checked it.
    checkingChanged: endGame.unchecked === true ? null : endGame.checking_changed,
    anyUnargued: parts.some((part) => part.lines.some((line) => line.unargued)),
    buildsOn: endGame.builds_on === null ? null
      : endGame.builds_on.map((page) => ({ label: page.title ?? page.site, link: webLink(page.link) })),
    harm: endGame.harm,
    unchecked: endGame.unchecked === true,
    lang
  };
}
