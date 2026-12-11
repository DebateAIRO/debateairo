/**
 * The help chat's saved conversations IN THE DATA EXPORT (migration 0252). support.json gains `help_chats`: each of the account's
 * signed-in conversations still kept, with its reference, language and times, and its turns opened under the conversation's own key
 * through the export's support opener: the person's text as saved and what the helper showed, with the ids of the articles and
 * buttons it offered and its link. A reader that answers nothing, or a turn that does not open, fails the export. The worker reaches
 * the reader, and readRaw reads it in its one statement. Every reference here is made up.
 */
import { describe, expect, it } from "vitest";
import { KEEP_COLUMNS, RAW_SECTIONS, collectSnapshot, type ExportDecryptors } from "../../apps/api/src/data-export/snapshot.js";
import { PostgresDataExportSource } from "../../packages/db/src/data-export.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";

const CONVERSATION = "0252a000-0000-4000-8000-000000000001";
const READER = "identity.read_data_export_help_chats(uuid,uuid)";
const hex = (text: string) => Buffer.from(text, "utf8").toString("hex");
const CHAT = [{
  id: CONVERSATION, reference: "0252A000", language: "en", started_at: "2026-12-01T09:00:00+00:00", last_message_at: "2026-12-01T09:01:00+00:00",
  wrapped_key: hex("wrapped"),
  turns: [
    { turn_id: "t-1", seq: 1, role: "person", outcome: "ANSWER_GROUNDED", at: "2026-12-01T09:00:00+00:00", content: hex("person sealed") },
    { turn_id: "t-2", seq: 2, role: "helper", outcome: "ANSWER_GROUNDED", at: "2026-12-01T09:00:00+00:00", content: hex("helper sealed") }
  ]
}];

function rawRows(helpChats: unknown): Record<string, unknown> {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map((section) => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null, phone_source: null,
    phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z", adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map((key) => [key, []]));
  raw.help_chats = helpChats;
  return raw;
}

function collect(raw: Record<string, unknown>, openSupport: ExportDecryptors["openSupport"]) {
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session", locale: "en",
      requestedAt: new Date("2026-12-08T14:00:00.000Z"), attempt: 1 }, workerId: "worker",
    source: { readRaw: async () => raw as never }, ownerView: {} as never,
    decrypt: { openPublicFlag: async () => null, openUserField: async () => "ada@example.test", openRecord: () => "", openSupport,
      openRunContent: async () => [] },
    now: () => new Date("2026-12-08T15:00:00.000Z")
  });
}

describe("0252: the help chats in support.json", () => {
  it("opens each turn under its conversation's key and its own authenticated data, and lists what was shown", async () => {
    const calls: unknown[][] = [];
    const snapshot = await collect(rawRows(CHAT), async (handle, wrapped, context, ciphertext) => {
      calls.push([handle, wrapped.toString("utf8"), context, ciphertext.toString("utf8")]);
      return (context as { role: string }).role === "person" ? "How do I publish? [REDACTED_SECRET_LIKE]"
        : JSON.stringify({ text: "Open the debate and press Publish.", sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" });
    });
    expect(calls).toEqual([
      [{ kind: "conversation", ref: CONVERSATION }, "wrapped",
        { kind: "conversation-turn", conversationId: CONVERSATION, turnId: "t-1", role: "person", outcome: "ANSWER_GROUNDED", purpose: "content" }, "person sealed"],
      [{ kind: "conversation", ref: CONVERSATION }, "wrapped",
        { kind: "conversation-turn", conversationId: CONVERSATION, turnId: "t-2", role: "helper", outcome: "ANSWER_GROUNDED", purpose: "content" }, "helper sealed"]
    ]);
    expect(snapshot.support.help_chats).toEqual([{
      reference: "0252A000", language: "en", started_at: "2026-12-01T09:00:00.000Z", last_message_at: "2026-12-01T09:01:00.000Z",
      turns: [
        { seq: 1, role: "person", outcome: "ANSWER_GROUNDED", at: "2026-12-01T09:00:00.000Z", text: "How do I publish? [REDACTED_SECRET_LIKE]" },
        { seq: 2, role: "helper", outcome: "ANSWER_GROUNDED", at: "2026-12-01T09:00:00.000Z", text: "Open the debate and press Publish.",
          sources: ["publish-a-debate"], actions: ["open-settings"], link: "/help" }
      ]
    }]);
    // Never the key, the ciphertext, the id or a turn's id.
    expect(JSON.stringify(snapshot.support.help_chats)).not.toMatch(/wrapped|sealed|turn_id|t-1|0252a000-0000/u);
  });

  it("an account with none has help_chats: []; a reader that answers nothing, or a turn that does not open, fails the export", async () => {
    expect((await collect(rawRows([]), async () => "")).support.help_chats).toEqual([]);
    await expect(collect(rawRows(null), async () => "")).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    await expect(collect(rawRows(CHAT), async () => { throw new Error("SUPPORT_KEY_AUTHENTICATION_FAILED"); }))
      .rejects.toMatchObject({ code: "DATA_EXPORT_DECRYPT_FAILED" });
    await expect(collect(rawRows(CHAT), async () => "not json")).rejects.toMatchObject({ code: "DATA_EXPORT_DECRYPT_FAILED" });
  });

  it("is read in readRaw's one statement, and the README says what support.json holds of the help chat", async () => {
    const sql: string[] = [];
    const reader = { query: async (text: string) => { sql.push(text); return { rows: [{ snapshot: { user: {} }, help_chats: CHAT }] }; } };
    const raw = await new PostgresDataExportSource(reader as never).readRaw("export", "worker");
    expect(sql[0]).toContain("identity.read_data_export_help_chats($1,$2) help_chats");
    expect(raw.help_chats).toEqual(CHAT);
    expect(RAW_SECTIONS[RAW_SECTIONS.indexOf("support_key_states") + 1]).toBe("help_chats");
    expect(READER).toMatch(/^identity\.read_data_export_help_chats/u);
    expect(renderReadme()).toContain("help chat conversations you had while signed in");
  });
});
