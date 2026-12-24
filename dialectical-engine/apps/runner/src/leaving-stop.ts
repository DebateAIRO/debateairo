import type { Pool } from "pg";
import { privateContentStays, runIsLeaving } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import type { WebSearchCostSeam } from "@debateai/budget";

/**
 * NOTHING IS BOUGHT FOR A DEBATE ITS PERSON HAS DELETED. The Delete closes the debate's work in the database, and the copy that argues it
 * learns so at its next renewal; this asks again right before each AI call and each web search is sent, so none starts after the press.
 * What was already sent is left to finish, and is charged and recorded as always.
 *
 * DEBATE: a call of the debate or dig itself. Its claim has ended with the Delete, so the copy stops as for any claim it no longer holds:
 * nothing more is sent or saved, no failure is recorded over the person's own, and nothing is retried.
 * BESIDE: work done for a debate outside its own claim (its story, a report, a check): its content is no longer there to work on.
 */
export async function assertNotLeaving(pool: Pick<Pool, "query">, runId: string, work: "DEBATE" | "BESIDE"): Promise<void> {
  if (!await runIsLeaving(pool, runId)) return;
  if (work === "DEBATE") throw new TypedDomainError("RUNNER_CLAIM_LOST", "The debate's person deleted it, which ended this copy's claim");
  throw new TypedDomainError("PRIVATE_CONTENT_ERASED", "Private content is no longer available");
}

/**
 * Whether an AI may still be asked something for this debate: asked by a check before it looks at its gate and after every wait there, and
 * by a pickup before each of its small calls. False once its private content is gone, and from the moment its person asked to delete it, also
 * while something still reads it. The Delete is read last: one kept while the first answer was on its way is seen too.
 */
export async function mayStillBeAsked(pool: Pick<Pool, "query">, runId: string): Promise<boolean> {
  return await privateContentStays(pool, runId) && !await runIsLeaving(pool, runId);
}

/** A web search's money seam with the same question asked last, right before the search is sent. */
export function withLeavingStopSearch(seam: WebSearchCostSeam, runId: string, pool: Pick<Pool, "query">): WebSearchCostSeam {
  return Object.freeze({
    ...seam,
    assertSearchAllowed: async (options?: Parameters<WebSearchCostSeam["assertSearchAllowed"]>[0]) => {
      const admission = await seam.assertSearchAllowed(options);
      try { await assertNotLeaving(pool, runId, "DEBATE"); }
      catch (error) {
        // Admitted and never sent: it no longer counts as a search on its way.
        seam.releaseInFlight();
        throw error;
      }
      return admission;
    }
  });
}
