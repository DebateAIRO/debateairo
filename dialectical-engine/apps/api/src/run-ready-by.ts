import { readyByOf, type ExpectedReadyEstimator, type OwnRunReadyKindSource } from "@debateai/budget";

/*
 * UX review finding 24 (design C as the owner picked it on 14 Dec 2026, at the foot of every page): while a person's debate runs, the bar
 * at the foot of every page says "Usually ready by 14:38". GET /v1/runs/{id} sends it to the debate's owner as `ready_by`: the debate's
 * first AI call plus the high minutes of how long five or more finished debates of its kind took until their answer was ready (0270's
 * figure, the same the start bar says before Start). The kind and the first call come from 0274's read, inside the person's own request.
 * Measured, never guessed: no call yet, too few of its kind finished, a debate of an older shape, or a read that fails, and nothing is said.
 */

/** The run read's port: when the owner's running debate is usually ready, as an ISO time, or null when it cannot be said. */
export function runReadyByOf(kinds: OwnRunReadyKindSource, estimator: ExpectedReadyEstimator):
  (ownerRef: string, runId: string) => Promise<string | null> {
  return async (ownerRef, runId) => {
    const kind = await kinds.readOwnRunReadyKind(ownerRef, runId);
    if (kind === null) return null;
    const readyBy = await readyByOf(kind, estimator);
    return readyBy === null ? null : readyBy.toISOString();
  };
}
