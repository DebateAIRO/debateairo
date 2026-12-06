import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { createStaffApiClient, type StaffBrowser } from "./staffApi.js";
import { createStaffWebAuthnBrowser } from "./staffWebAuthn.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type GatesClient = ReturnType<typeof createGatesClient>;

/**
 * The Owner's "Gates" tab on the Team page: every spending gate's state as the gate itself answers, and a re-open of a halted
 * one. A re-open names the gate and the halt the page showed (its time and reason, exactly as the gate wrote them); the key is
 * touched for exactly that, and the proof handle stays in the ceremony that made it. Each press makes a new operation, so a
 * second press needs a new touch.
 */
export function createGatesClient({ fetchImplementation = fetch, apiBase = API_BASE, browser = createStaffWebAuthnBrowser() }: {
  fetchImplementation?: typeof fetch;
  apiBase?: string;
  browser?: StaffBrowser;
} = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const staff = createStaffApiClient({ fetchImplementation, apiBase, browser });
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/gates", transport, origin, () => generation);
  async function reopen(gate: contract.GateName, halt: Readonly<{ haltedAt: string; reason: string }>) {
    const fields = { halted_at: halt.haltedAt, reason: halt.reason, operation_id: crypto.randomUUID() };
    const proof = await staff.proveAction({ action: "GATE_REOPEN", gate, ...fields });
    return request(`/${encodeURIComponent(gate)}/reopen`, contract.GateStateSchema, "POST",
      contract.GateReopenRequestSchema.parse({ ...fields, proof_handle: proof.proof_handle }));
  }
  return Object.freeze({
    cancel() { generation++; staff.cancel(); },
    read: () => request("", contract.GatesPageSchema),
    reopen
  });
}
