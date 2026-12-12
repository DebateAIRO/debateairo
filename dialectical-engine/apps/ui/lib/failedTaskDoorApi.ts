import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type FailedTaskDoorClient = ReturnType<typeof createFailedTaskDoorClient>;

/**
 * The door to a failed task's content (migration 0257) on the Team page: what a debate or a dig that stopped on our side holds, by ids and
 * kinds, and one item opened (the message sent to an AI, an AI's reply, a page's text with its quotes, the message our check stopped),
 * written in the team's audit trail before it is opened. Asked with no-store; what was opened is kept by nobody but the panel showing it.
 */
export function createFailedTaskDoorClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/failed-task-content", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: (runId: string) => request(`/${encodeURIComponent(runId)}`, contract.FailedTaskContentSchema),
    open: (runId: string, kind: contract.FailedTaskItemKind, itemId: string) =>
      request(`/${encodeURIComponent(runId)}/${encodeURIComponent(kind)}/${encodeURIComponent(itemId)}/open`, contract.FailedTaskOpenedSchema, "POST", {})
  });
}
