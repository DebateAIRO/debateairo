/**
 * Whether a check of who is asking said no, or could not be made. The checks answer every failure with the same refusal, so that nobody
 * learns more from one than from another; the reason stays in the refusal's `cause`, for the few places that must tell a passing fault of
 * the database from a session or a membership that is gone.
 */
const REFUSALS: ReadonlySet<string> = new Set(["SESSION_REQUIRED", "STAFF_AUTHORITY_INVALID"]);
const CAUSES_LOOKED_AT = 8;

/** True unless the error is a refusal all the way down: a refusal whose cause is something else is a check that failed. */
export function isAuthorityFault(error: unknown): boolean {
  let at = error;
  for (let step = 0; step < CAUSES_LOOKED_AT; step += 1) {
    if (!(at instanceof Error) || !REFUSALS.has(at.message)) return true;
    if (at.cause === undefined) return false;
    at = at.cause;
  }
  return true;
}
