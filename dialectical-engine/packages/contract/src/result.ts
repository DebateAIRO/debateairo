import { z } from "zod";
import { WEB_CONTRACT_LIMITS } from "./web.js";

/**
 * THE RESULT A DEBATE HANDS THE PERSON (intent first, part 3a; spec 2026-12-21 §6 part 4, plan decision 1). When the person asked to be
 * given a thing (a recipe, a plan, a list), one call writes that thing whole from what every path settled. It is structured data, never one
 * free text: the AI fills the parts and the two lists, and code places every label ("Builds on:", "Still argued", "Not argued in this debate",
 * "What testing changed", the amounts no path argued, the warning on a question that could harm). A debate that asked for no thing has none.
 *
 *  - `parts`: the result itself, each part an optional short heading and its lines, one item to a line; at least one part, each with at
 *    least one line, and no line break inside a heading, a line or an item of the two lists (code keeps the lines as given);
 *  - `still_argued`: what a path left disputed, the better supported side used in the parts;
 *  - `not_argued`: what no path settled, which the writer supplied itself;
 *  - `testing_changed`: the repair's sentence on what testing changed (both repairs: the first then the second, one space between); null
 *    when nothing was tested or nothing changed;
 *  - `unargued_amount_lines`: the part lines whose amounts code found in none of what was argued (no AI decides it);
 *  - `builds_on`: the pages the result rests on, from the refs it returned (never from names inside its text); null = written from the
 *    AIs' own knowledge (no page was given to the build); [] = pages were given and the result names none;
 *  - `harm`: the question was marked as able to harm the person's health, legal position or money.
 */
export const DEBATE_RESULT_LIMITS = Object.freeze({
  partsMax: 12,
  linesPerPartMax: 60,
  lineMaxChars: 400,
  headingMaxChars: 120,
  listMax: 12,
  listItemMaxChars: 600,
  testingChangedMaxChars: 1200,
  buildsOnMax: 12
});

/**
 * A text that holds no line break: a line, a heading or a list item of the result is one line on the page. Every break a page or a
 * PDF may draw is refused: line feed, carriage return, vertical tab, form feed, next line (U+0085), line and paragraph separators.
 */
const ONE_LINE = /^[^\n\r\u000B\u000C\u0085\u2028\u2029]*$/u;
const oneLine = (max: number) => z.string().trim().min(1).max(max).regex(ONE_LINE);
const item = oneLine(DEBATE_RESULT_LIMITS.listItemMaxChars);

/** One part of the result: its heading (null: a result with one part needs none) and its lines. */
export const DebateResultPartSchema = z.object({
  heading: oneLine(DEBATE_RESULT_LIMITS.headingMaxChars).nullable(),
  lines: z.array(oneLine(DEBATE_RESULT_LIMITS.lineMaxChars)).min(1).max(DEBATE_RESULT_LIMITS.linesPerPartMax)
}).strict();
export type DebateResultPart = z.infer<typeof DebateResultPartSchema>;

/** One page the result builds on, as the page names it: its title, its site and its address (each as the sources carry them). */
export const DebateResultSourceSchema = z.object({
  title: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.titleMaxChars).nullable(),
  site: z.string().trim().min(1).max(WEB_CONTRACT_LIMITS.siteMaxChars),
  link: z.url({ protocol: /^https?$/u }).max(WEB_CONTRACT_LIMITS.linkMaxChars).nullable()
}).strict();
export type DebateResultSource = z.infer<typeof DebateResultSourceSchema>;

export const DebateResultSchema = z.object({
  parts: z.array(DebateResultPartSchema).min(1).max(DEBATE_RESULT_LIMITS.partsMax),
  still_argued: z.array(item).max(DEBATE_RESULT_LIMITS.listMax),
  not_argued: z.array(item).max(DEBATE_RESULT_LIMITS.listMax),
  testing_changed: z.string().trim().min(1).max(DEBATE_RESULT_LIMITS.testingChangedMaxChars).nullable(),
  /** Lines of the parts, as written there, so at most every line of every part. */
  unargued_amount_lines: z.array(oneLine(DEBATE_RESULT_LIMITS.lineMaxChars))
    .max(DEBATE_RESULT_LIMITS.partsMax * DEBATE_RESULT_LIMITS.linesPerPartMax),
  builds_on: z.array(DebateResultSourceSchema).max(DEBATE_RESULT_LIMITS.buildsOnMax).nullable(),
  harm: z.boolean()
}).strict();
export type DebateResult = z.infer<typeof DebateResultSchema>;

/**
 * The result as the AIs read it (the answer, its check, the story, the update): each part's heading then its lines, one per line, a blank
 * line between parts; then, when not empty, "Still argued:" and "Not argued in this debate:", each followed by its items one per line.
 * Nothing else: no pages it builds on, no amounts code listed, no sentence on what testing changed. The labels are fixed English words
 * inside the AIs' material only, never a text a person reads.
 */
export function debateResultText(result: DebateResult): string {
  const parts = result.parts.map((part) => [...(part.heading === null ? [] : [part.heading]), ...part.lines].join("\n"));
  const list = (label: string, items: readonly string[]) => (items.length === 0 ? [] : [[`${label}:`, ...items].join("\n")]);
  return [...parts, ...list("Still argued", result.still_argued), ...list("Not argued in this debate", result.not_argued)].join("\n\n");
}
