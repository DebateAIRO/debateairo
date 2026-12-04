import { createPreviewBudgetRpcPorts, createPreviewGuardedFetch, type PreviewGateSettings } from "@debateai/providers";

/**
 * The two guarded fetches the API reaches the spending gates through, from the env's gate part (one pair per process).
 *
 * - `fetch`: every caller's, the probes' among them. A caller that gives up tears its gate connection down.
 * - `halfCloseFetch`: the callers whose own time limit is far inside the gate's 1,200 s (the fast language check, and the
 *   content checks: publication-check/gate-transport.ts). Its ports half-close on an abort, so a call the gate already sent
 *   is delivered and dropped, never a lost paid reply that halts the team's gate, and a call still in the gate's queue is
 *   cancelled before it is sent.
 *
 * main.ts builds the site's pair here, and the operator's trial of the two AI checks (tools/check-trial) builds its pair
 * here too, so the trial's calls take exactly the route the site's checks take.
 */
export type PreviewGateFetches = Readonly<{ fetch: typeof fetch; halfCloseFetch: typeof fetch }>;

export function createPreviewGateFetches(gate: PreviewGateSettings): PreviewGateFetches {
  return Object.freeze({
    fetch: createPreviewGuardedFetch(createPreviewBudgetRpcPorts(gate)),
    halfCloseFetch: createPreviewGuardedFetch(createPreviewBudgetRpcPorts(gate, { onAbort: "HALF_CLOSE" }))
  });
}
