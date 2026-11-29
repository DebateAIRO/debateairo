import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type FailedStepsClient = ReturnType<typeof createFailedStepsClient>;

/**
 * The Owner's "Failed steps" on the Team page (migration 0196): the public digs whose last step ended in a failure or stands still, and
 * another try of one, with today's order of AIs or with a writer and/or a checker chosen from the dig's panel. Ids and codes only.
 */
export function createFailedStepsClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/failed-steps", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: () => request("", contract.FailedDigStepsPageSchema),
    retry: (dig: string, choice: Readonly<{ writerRef: string | null; checkerRef: string | null }>) => request(`/${encodeURIComponent(dig)}/retry`, contract.DigRetryResponseSchema, "POST",
      { operation_id: crypto.randomUUID(), writer_ref: choice.writerRef, checker_ref: choice.checkerRef })
  });
}
