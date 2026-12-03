/**
 * Whether what a person typed in an ask will be public, so the question check also gives the judge the subjects kept for public text.
 * The one rule the step before Start (Next) and Start both read, each from the same facts:
 * - a new question goes public when the site keeps public pages, the person's plan as the server decides it is Free, and the Free notice
 *   was shown (Start reads the flag the page sent; Next is reached only by a page that shows the notice to every Free person before
 *   Start, and Start refuses a Free question sent without it);
 * - a dig goes public when it joins a public debate (named by its page, or by the person's own map once their debate is public);
 * - a dig the server starts by itself for the person (the carry-on to the report) types nothing of theirs: its line is an AI's
 *   suggestion, so it is judged as every other line, never with the subjects for public text.
 */
export type AskTextFacts = Readonly<{
  newQuestion: boolean;
  publicPages: boolean;
  freePlan: boolean;
  noticeShown: boolean;
  joinsPublicDebate: boolean;
  serverCarryOn: boolean;
}>;

export function askTextGoesPublic(facts: AskTextFacts): boolean {
  if (facts.serverCarryOn) return false;
  return facts.newQuestion ? facts.publicPages && facts.freePlan && facts.noticeShown : facts.joinsPublicDebate;
}
