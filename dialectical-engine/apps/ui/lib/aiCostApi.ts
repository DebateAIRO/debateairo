import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type AiCostClient = ReturnType<typeof createAiCostClient>;

/**
 * The Owner's "AI cost" on the Team page: what the debates of the last days cost in AI money, and one debate taken apart
 * by part, by step and by model. `readDebate` takes the id of a debate, of one of its digs or of its public page.
 * Reads only.
 */
export function createAiCostClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/ai-cost", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    readSpan: (days: number) => request(`?days=${encodeURIComponent(String(days))}`, contract.AiCostPageSchema),
    readDebate: (ref: string) => request(`/debate/${encodeURIComponent(ref)}`, contract.AiCostDebateSchema)
  });
}
