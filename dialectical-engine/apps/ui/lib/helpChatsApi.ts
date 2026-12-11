import * as contract from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { createStaffApiClient, type StaffBrowser } from "./staffApi.js";
import { createStaffWebAuthnBrowser } from "./staffWebAuthn.js";
import { privateAdminRequester } from "./teamLimitApi.js";

export type HelpChatsClient = ReturnType<typeof createHelpChatsClient>;
export type HelpChatReadersClient = ReturnType<typeof createHelpChatReadersClient>;

/**
 * The "Help chats" tab of the Team page (migration 0252), for the Owner and the members the Owner allowed to read help chats: the
 * help chat's saved conversations, newest last message first, without a word of them (`before` is the page before's
 * `next_before`; `reference` keeps those whose reference starts with it), and one conversation opened, written in the team's audit
 * trail before it is opened. Every answer is asked with no-store and kept by nobody but the panel that shows it.
 */
export function createHelpChatsClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/help-chats", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    list: (choice: Readonly<{ before?: string | null; reference?: string | null }> = {}) => {
      const query = new URLSearchParams();
      if (choice.before !== undefined && choice.before !== null) query.set("before", choice.before);
      if (choice.reference !== undefined && choice.reference !== null && choice.reference !== "") query.set("reference", choice.reference);
      const asked = query.toString();
      return request(asked === "" ? "" : `?${asked}`, contract.HelpChatsPageSchema);
    },
    read: (id: string) => request(`/${encodeURIComponent(id)}/read`, contract.HelpChatReadResponseSchema, "POST", {})
  });
}

/**
 * The Owner's list of who may read help chats (0252), on the same tab: every active member but the Owner, with since when they
 * may. A gift or a taking back names the member; the key is touched for exactly that change, and the proof handle stays in the
 * ceremony that made it. Each press makes a new operation, so a second press needs a new touch.
 */
export function createHelpChatReadersClient({ fetchImplementation = fetch, apiBase = API_BASE, browser = createStaffWebAuthnBrowser() }: {
  fetchImplementation?: typeof fetch;
  apiBase?: string;
  browser?: StaffBrowser;
} = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const staff = createStaffApiClient({ fetchImplementation, apiBase, browser });
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/help-chats/readers", transport, origin, () => generation);
  async function change(action: "HELP_CHAT_READER_GIVE" | "HELP_CHAT_READER_TAKE_BACK", staffId: string) {
    const operationId = crypto.randomUUID();
    const proof = await staff.proveAction({ action, target_staff_id: staffId, operation_id: operationId });
    return request(`/${encodeURIComponent(staffId)}`, contract.SecurityReceiptSchema, action === "HELP_CHAT_READER_GIVE" ? "POST" : "DELETE",
      contract.HelpChatReaderChangeRequestSchema.parse({ operation_id: operationId, proof_handle: proof.proof_handle }));
  }
  return Object.freeze({
    cancel() { generation++; staff.cancel(); },
    read: () => request("", contract.HelpChatReadersPageSchema),
    give: (staffId: string) => change("HELP_CHAT_READER_GIVE", staffId),
    takeBack: (staffId: string) => change("HELP_CHAT_READER_TAKE_BACK", staffId)
  });
}
