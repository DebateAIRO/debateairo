import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type AiProblemsClient = ReturnType<typeof createAiProblemsClient>;

/**
 * The Owner's "AI problems" on the Team page: the AI calls of today, the last 7 or the last 30 days that were cut off, refused by
 * their check or never answered, how each ended, and the tasks that ended failed. Reads only.
 */
export function createAiProblemsClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/ai-problems", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    readSpan: (days: number) => request(`?days=${encodeURIComponent(String(days))}`, contract.AiProblemsPageSchema)
  });
}
