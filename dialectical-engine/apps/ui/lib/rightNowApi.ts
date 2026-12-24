import { RightNowPageSchema, type RightNowPage } from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type RightNowClient = ReturnType<typeof createRightNowClient>;

/** What is going on right now, for the whole team: counts, times and the names of companies and AIs. Reads only. */
export function createRightNowClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/right-now", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: (): Promise<RightNowPage> => request("", RightNowPageSchema)
  });
}
