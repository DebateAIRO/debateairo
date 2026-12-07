/**
 * Age gate — the one rule shared by the sign-up pages (UX) and the API (the authority).
 *
 * One minimum age for every country. A person confirms it by ticking the required
 * "I am 18 or over." box; no date of birth is asked. The age record keeps the result,
 * the age that was applied, the country the request came from and the rule version below.
 */
export const MIN_AGE = 18 as const;

/**
 * The rule an age record was decided under. v1 was a per-country table of minimum ages; v2 is
 * a single minimum age of 18 for every country. It stayed v2 when the "I am 18 or over." box
 * replaced the date of birth: the database's onboarding step accepts only this version
 * (identity.read_onboarding_requirements, migration 0100) and counts an age record of any other
 * version as not done, so a new version needs a database change first.
 */
export const AGE_RULE_VERSION = "age-gate/v2-single-min-age-18" as const;
