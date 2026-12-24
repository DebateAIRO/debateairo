import type { ContractClient } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { throughSignIn } from "../signInAgain.js";

/*
 * A debate or a dig that waits for its turn can be taken back by its person (POST /v1/runs/{id}/cancel, migration 0293). It then never
 * starts. Its own page and its place on a map say so as the person's own act, never as something that went wrong.
 */

export type CancelWaitingOutcome =
  /** It never starts. `questionKept`: its question is back under "Not started yet". */
  | Readonly<{ kind: "CANCELLED"; questionKept: boolean }>
  /** It had started, or was closed for another reason: nothing changed, and its page, read again, says which. */
  | Readonly<{ kind: "NOT_WAITING" }>
  /** No clear answer came: the page is read again, and Cancel can be pressed again while it still waits. */
  | Readonly<{ kind: "FAILED" }>;

/** One press of Cancel. A sign-in that ended is asked for over the page, and the press goes on after it. Never throws. */
export async function cancelWaiting(runId: string, client: Pick<ContractClient, "cancelRun"> = contractClient): Promise<CancelWaitingOutcome> {
  try {
    const answer = await throughSignIn(async () => client.cancelRun(runId));
    if ("error" in answer) return { kind: "NOT_WAITING" };
    return { kind: "CANCELLED", questionKept: answer.question_kept };
  } catch {
    return { kind: "FAILED" };
  }
}
