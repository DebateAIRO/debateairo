// apps/runner/src/companies-away.ts
/**
 * ARE THERE ENOUGH COMPANIES FOR THIS STEP? A debate needs the AIs of more than one company at certain moments, and any of them can be away
 * by then. The runner asks one question at each of those moments, before it writes down what the missing AIs cost the debate: such a line
 * ("this path has no answer") is never taken back.
 *
 * Today the answer is always "go on", so each moment ends as it always did.
 */

/** The moments, by name. */
export const COMPANIES_AWAY_MOMENTS = Object.freeze([
  /** The debate is picked up for the first time, and one company is left. */
  "FIRST_PICKUP",
  /** It is picked up again, and too few companies are left. */
  "LATER_PICKUP",
  /** It is picked up, for the first time or again, and none of its AIs is there. */
  "PICKUP_NOBODY",
  /** Nobody opened a path, or the debate's first position. */
  "OPENING",
  /** Too few are left to go on arguing. */
  "ARGUING",
  /** A path is about to be stored without an answer. */
  "PATH_ANSWER",
  /** The thing the person asked for could not be written, or nobody could check it. */
  "RESULT",
  /** The main answer could not be written. */
  "MAIN_ANSWER"
] as const);
export type CompaniesAwayMoment = (typeof COMPANIES_AWAY_MOMENTS)[number];

export interface CompaniesAway {
  /**
   * Null: go on, at once. A promise: wait for it, and go on when it settles; it rejects with a planned stop (./planned-stops.ts) when this
   * copy ends here. Null rather than a settled promise, because waiting for one, however short, lets the debate's other paths move ahead.
   */
  ensureEnough(moment: CompaniesAwayMoment): Promise<void> | null;
}

/** One debate's question, for this copy of it. */
export function companiesAwayOfDebate(): CompaniesAway {
  return Object.freeze({ ensureEnough: () => null });
}
