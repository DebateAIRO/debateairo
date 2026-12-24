import type { ContractClient } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { throughSignIn } from "../signInAgain.js";

/**
 * Migration 0257: "Email me when it has finished", on a debate or dig whose page no longer offers Continue (its run read says
 * `keeps_failing`). POST /v1/runs/{id}/finished-mail through the typed client: the saved state (true: the email waits; false: none), or
 * null when it could not be saved (the page then says so and keeps the box as it was). Never throws.
 */
export async function saveFinishedMail(runId: string, on: boolean, client: Pick<ContractClient, "setFinishedMail"> = contractClient): Promise<boolean | null> {
  try {
    return (await throughSignIn(async () => client.setFinishedMail(runId, on), { again: { call: "setFinishedMail", args: [runId, on] } })).on;
  } catch {
    return null;
  }
}
