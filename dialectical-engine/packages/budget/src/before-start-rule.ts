/**
 * What the small calls before Start (the clarifying questions, a dig's brief, the path lists and what is done with them) took from a person's
 * quota, and which of the two rules reads it.
 *
 * The rule in force: such a call counts at once, stays counted while its debate can still go on, and comes back when the site stops that debate
 * for good or sets it aside (0277's readers). The rule before it never gave a clarifying question's or a brief's call back, and gave a path
 * list's back as soon as its debate had failed with no chosen paths, even one its person could continue (0168's readers).
 *
 * THIS IS THE ONE PLACE that says which calls the rule in force reads. Every reader of a person's use and of a failed debate's "was anything
 * taken" follows it; nothing else has to change with it.
 *   EVERYTHING   every call ever made, old debates included. A month that has already ended may then read lower than it did, and where the rule
 *                before gave a path list back for a debate its person can still continue, that month reads higher from the day this runs.
 *   CALLS_FROM   only the calls recorded from `at` on. An older call reads as it always did, and an older debate says what it always said.
 *                `at` is a time with its zone, such as "2027-01-01T00:00:00.000Z"; it must be at or after the time this code went live.
 */
export type BeforeStartRule = Readonly<{ kind: "EVERYTHING" }> | Readonly<{ kind: "CALLS_FROM"; at: string }>;
export const BEFORE_START_RULE: BeforeStartRule = Object.freeze({ kind: "EVERYTHING" });

/** `at` as SQL text: only a time JavaScript itself writes back the same, so nothing else can reach a statement. */
function atSql(at: string): string {
  const time = new Date(at);
  if (Number.isNaN(time.getTime()) || time.toISOString() !== at) throw new TypeError("BEFORE_START_RULE_TIME_INVALID");
  return `'${at}'::timestamptz`;
}

/** SQL: what a person's calls before Start recorded in [from, to) take from their own plan. `owner`, `from`, `to`: SQL text of the caller's. */
export function beforeStartSpentSql(rule: BeforeStartRule, owner: string, from: string, to: string): string {
  if (rule.kind === "EVERYTHING") return `identity.read_before_start_spent(${owner}, ${from}, ${to})`;
  // The window in two halves at `at`, each call in exactly one: the readers from before for the first, the rule in force for the second.
  const at = atSql(rule.at);
  const until = `least(${to}, ${at})`;
  return `(identity.read_ask_clarify_spent(${owner}, ${from}, ${until}) + identity.read_pre_start_spent(${owner}, ${from}, ${until})`
    + ` + identity.read_before_start_spent(${owner}, greatest(${from}, ${at}), ${to}))`;
}

/**
 * SQL: what to subtract from billing.read_internal_grant_spent, asked with the same arguments, for a person whose use the team pays for. That
 * total still reads the calls before Start by the rule before (it cannot change while the release before may run), so this is the difference.
 */
export function beforeStartGivenBackSql(rule: BeforeStartRule, args: Readonly<{ owner: string; grant: string; event: string; from: string; to: string; whole: string }>): string {
  const { owner, grant, event, from, to, whole } = args;
  if (rule.kind === "EVERYTHING") return `identity.read_before_start_given_back(${owner}, ${grant}, ${event}, ${from}, ${to}, ${whole})`;
  const at = atSql(rule.at);
  return `identity.read_before_start_given_back(${owner}, ${grant}, ${event}, CASE WHEN ${whole} THEN ${at} ELSE greatest(${from}, ${at}) END,`
    + ` CASE WHEN ${whole} THEN 'infinity'::timestamptz ELSE ${to} END, false)`;
}

/** SQL: SOME or NONE, whether a person's debate `run` used any of their quota (null: not theirs). */
export function runQuotaUsedSql(rule: BeforeStartRule, owner: string, run: string): string {
  if (rule.kind === "EVERYTHING") return `identity.read_run_quota_used_v2(${owner}, ${run})`;
  // A debate admitted before `at`, or one with no admission on record, says what it always said.
  return `CASE WHEN EXISTS (SELECT 1 FROM billing.run_charge_scope AS scope WHERE scope.run_id = ${run} AND scope.admitted_at >= ${atSql(rule.at)})`
    + ` THEN identity.read_run_quota_used_v2(${owner}, ${run}) ELSE identity.read_run_quota_used(${owner}, ${run}) END`;
}
