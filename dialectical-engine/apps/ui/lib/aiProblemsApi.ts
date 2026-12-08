import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type AiProblemsClient = ReturnType<typeof createAiProblemsClient>;

/**
 * The "AI problems" tab of the Team page, for the Owner and the members the Owner allowed to read AI work: the AI calls of today,
 * the last 7 or the last 30 days that were cut off, refused by their check or never answered, how each ended, and the tasks that
 * ended failed. Reads only, but for "Read this reply" (0235): one stored AI reply opened, written in the team's audit trail before
 * it is opened. The answer is asked with no-store and kept by nobody but the page that shows it.
 *
 * `readCalls` (migration 0236): every AI call of one debate, named by the id of the debate, of one of its digs or of its public page,
 * 500 at a time in the order they were made (`after` is the page before's `next`), or its calls with a problem alone. The AI cost
 * tab's "One debate" uses it too, so a call's stored reply can be read from there.
 */
export function createAiProblemsClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/ai-problems", transport, origin, () => generation);
  const calls = privateAdminRequester("/v1/admin/ai-calls", transport, origin, () => generation);
  const work = privateAdminRequester("/v1/admin/ai-work", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    readSpan: (days: number) => request(`?days=${encodeURIComponent(String(days))}`, contract.AiProblemsTabSchema),
    readCalls: (ref: string, choice: Readonly<{ after?: number | null; problems?: boolean }> = {}) => {
      const query = new URLSearchParams();
      if (choice.after !== undefined && choice.after !== null) query.set("after", String(choice.after));
      if (choice.problems === true) query.set("only", "problems");
      const asked = query.toString();
      return calls(`/${encodeURIComponent(ref)}${asked === "" ? "" : `?${asked}`}`, contract.AiCallsTabSchema);
    },
    readReply: (replyRef: string) => work(`/${encodeURIComponent(replyRef)}/read`, contract.AiWorkReadResponseSchema, "POST", {})
  });
}
