import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type FailedTasksClient = ReturnType<typeof createFailedTasksClient>;

/**
 * Failed debates and digs (migration 0257) on the Team page: every debate and dig that stopped on our side in the last days, and every one
 * still waiting for a Reopen or for room, with its failures and state; Reopen, one at a time or every one waiting with a code. Ids and
 * codes only. Migration 0261: "End: cannot be continued", one at a time, with one reason from the fixed list. Migration 0268: the read also
 * carries the AI turns skipped in the same days (`skipped_turns`), which offer no press.
 */
export function createFailedTasksClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/failed-tasks", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: (days: number) => request(`?days=${encodeURIComponent(String(days))}`, contract.FailedTasksPageSchema),
    reopen: (runId: string) => request(`/${encodeURIComponent(runId)}/reopen`, contract.FailedTaskReopenResponseSchema, "POST",
      { operation_id: crypto.randomUUID() }),
    reopenAll: (code: string) => request("/reopen-code", contract.FailedTaskReopenCodeResponseSchema, "POST", { code }),
    end: (runId: string, reason: contract.FailedTaskEndReason) => request(`/${encodeURIComponent(runId)}/end`, contract.FailedTaskEndResponseSchema,
      "POST", { operation_id: crypto.randomUUID(), reason })
  });
}
