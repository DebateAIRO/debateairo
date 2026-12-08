import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { createStaffApiClient, type StaffBrowser } from "./staffApi.js";
import { createStaffWebAuthnBrowser } from "./staffWebAuthn.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type AiWorkReadersClient = ReturnType<typeof createAiWorkReadersClient>;

/**
 * The Owner's list of who may read AI work (0235), on the Team page: every active member but the Owner, with since when they may.
 * A gift or a taking back names the member; the key is touched for exactly that change, and the proof handle stays in the ceremony
 * that made it. Each press makes a new operation, so a second press needs a new touch.
 */
export function createAiWorkReadersClient({ fetchImplementation = fetch, apiBase = API_BASE, browser = createStaffWebAuthnBrowser() }: {
  fetchImplementation?: typeof fetch;
  apiBase?: string;
  browser?: StaffBrowser;
} = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const staff = createStaffApiClient({ fetchImplementation, apiBase, browser });
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/ai-work/readers", transport, origin, () => generation);
  async function change(action: "AI_WORK_READER_GIVE" | "AI_WORK_READER_TAKE_BACK", staffId: string) {
    const operationId = crypto.randomUUID();
    const proof = await staff.proveAction({ action, target_staff_id: staffId, operation_id: operationId });
    return request(`/${encodeURIComponent(staffId)}`, contract.SecurityReceiptSchema, action === "AI_WORK_READER_GIVE" ? "POST" : "DELETE",
      contract.AiWorkReaderChangeRequestSchema.parse({ operation_id: operationId, proof_handle: proof.proof_handle }));
  }
  return Object.freeze({
    cancel() { generation++; staff.cancel(); },
    read: () => request("", contract.AiWorkReadersPageSchema),
    give: (staffId: string) => change("AI_WORK_READER_GIVE", staffId),
    takeBack: (staffId: string) => change("AI_WORK_READER_TAKE_BACK", staffId)
  });
}
