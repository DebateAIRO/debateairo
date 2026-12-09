import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type ToolsUnlockClient = ReturnType<typeof createToolsUnlockClient>;

/**
 * The team tools' lock on the Team page (migration 0245): whether they are locked, being unlocked or unlocked until when, and the
 * ask for the hour right after a key touch. The ask names nothing: who asks is the staff session, and whether the key was touched
 * just now is the server's to say. Where the server cannot start the hour itself, both answer 404.
 */
export function createToolsUnlockClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/tools-unlock", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: () => request("", contract.ToolsUnlockStateSchema),
    ask: () => request("", contract.ToolsUnlockStateSchema, "POST", {})
  });
}
