/*
 * What an AI call was for (./run-calls.ts says what a call is and what each kind means).
 *
 * The list alone, with no schema beside it (phone loading, 7 Dec 2026): the website's totals line is on the landing
 * page and needs only the order of the kinds, and reading it from ./call-counts.ts sent that page the schema library
 * too. ./call-counts.ts exports both names as before.
 */
export const CALL_KINDS = Object.freeze(["WEB", "ARGUING", "SCORING", "CHECKING", "SUMMING", "ANSWER", "STORY", "OTHER"] as const);
export type CallKind = typeof CALL_KINDS[number];
