import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type TeamAlarmsClient = ReturnType<typeof createTeamAlarmsClient>;

/**
 * Team alarms (migration 0256) on the Team page: each time one of our own checks let paid work go on in a softer way, for today or the
 * last 7, 30 or 90 days, and the alarms past a day's cap, counted. Codes and ids only.
 */
export function createTeamAlarmsClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/team-alarms", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: (days: number) => request(`?days=${encodeURIComponent(String(days))}`, contract.TeamAlarmsPageSchema)
  });
}
