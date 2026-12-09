import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { createAiProblemsClient } from "./aiProblemsApi.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type AiCostClient = ReturnType<typeof createAiCostClient>;

/**
 * The Owner's "AI cost" on the Team page: what the debates of the last days cost in AI money, one debate taken apart
 * by part, by step and by model, and what the debates of the last 30 days were expected to take beside what they took. `readDebate` takes the id of a debate, of one of its digs or of its public page.
 * Under it, every AI call of that debate and "Read this reply" (`readCalls`, `readReply`): the AI problems tab's own two reads,
 * over the same transport. Reads only, but for "Read this reply", which the team's audit trail records.
 */
export function createAiCostClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/ai-cost", transport, origin, () => generation);
  const calls = createAiProblemsClient({ fetchImplementation, apiBase });
  return Object.freeze({
    cancel() { generation++; calls.cancel(); },
    readSpan: (days: number) => request(`?days=${encodeURIComponent(String(days))}`, contract.AiCostPageSchema),
    readDebate: (ref: string) => request(`/debate/${encodeURIComponent(ref)}`, contract.AiCostDebateSchema),
    /** What the debates of the last 30 days were expected to take before Start, and what they took. */
    readExpected: () => request("/expected", contract.AiCostExpectedSchema),
    readCalls: calls.readCalls,
    readReply: calls.readReply
  });
}
