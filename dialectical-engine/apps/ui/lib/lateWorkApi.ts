import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type LateWorkClient = ReturnType<typeof createLateWorkClient>;

/**
 * Late, not lost (migration 0239) on the Team page: the stories and reports whose writers all failed on our side, still late or
 * changed in the last days, and the Owner's "Try again" for a story given up after its day of tries. Ids and codes only.
 */
export function createLateWorkClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/late-work", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: (days: number) => request(`?days=${encodeURIComponent(String(days))}`, contract.LateWorkPageSchema),
    retry: (kind: contract.LateWorkItem["kind"], item: string) => request(`/${encodeURIComponent(kind)}/${encodeURIComponent(item)}/retry`,
      contract.LateWorkPressResponseSchema, "POST", { operation_id: crypto.randomUUID() })
  });
}
