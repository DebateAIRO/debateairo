import { TypedDomainError } from "@debateai/kernel";

/**
 * THE RESULT'S CALL SITES (intent first, part 3a; plan decision 3). The calls that build the thing the person asked for run inside the
 * paths' serve step, before the main answer, under their own prefix, `RESULT:`: the build at `RESULT:BUILD`, each tester at
 * `RESULT:TEST:<n>` (1 to 3), each repair at `RESULT:REPAIR:<r>` (1 after the testers, 2 after the answer's check). Their money is a path's
 * answer so far's: the debate's attempts (BODY), never walled (apps/runner/src/index.ts tests the prefix where it tests PATH_OUTCOME:).
 * The build and the repair write (SYNTHESIZER), a tester checks (EVALUATOR).
 */
export type ResultSite = "BUILD" | "TEST" | "REPAIR";
export const RESULT_CALL_SITE_PREFIX = "RESULT:" as const;
/** How many testers one result has at most, and how many repairs. */
const RESULT_SITE_MOST = Object.freeze({ TEST: 3, REPAIR: 2 } as const);
const RESULT_SITE_ROLES = Object.freeze({ BUILD: "SYNTHESIZER", TEST: "EVALUATOR", REPAIR: "SYNTHESIZER" } as const);
const RESULT_CALL_SITE = /^RESULT:(?:(BUILD)|(TEST):([1-3])|(REPAIR):([1-2]))$/u;

/** `RESULT:BUILD` (no number), `RESULT:TEST:<n>` (n 1 to 3), `RESULT:REPAIR:<r>` (r 1 or 2); anything else is refused. */
export function resultCallSiteKey(site: ResultSite, n?: number): string {
  if (site === "BUILD" && n === undefined) return `${RESULT_CALL_SITE_PREFIX}BUILD`;
  if ((site === "TEST" || site === "REPAIR") && n !== undefined && Number.isInteger(n) && n >= 1 && n <= RESULT_SITE_MOST[site]) {
    return `${RESULT_CALL_SITE_PREFIX}${site}:${String(n)}`;
  }
  throw new TypedDomainError("RESULT_CALL_SITE_INVALID", "A result call is the build, a tester 1 to 3 or a repair 1 or 2");
}

/** The role a result call site carries (the build and a repair write, a tester checks), or null for any other key. */
export function resultCallSiteRole(callSiteKey: string): "SYNTHESIZER" | "EVALUATOR" | null {
  const site = RESULT_CALL_SITE.exec(callSiteKey);
  if (site === null) return null;
  return RESULT_SITE_ROLES[(site[1] ?? site[2] ?? site[4]) as ResultSite];
}
