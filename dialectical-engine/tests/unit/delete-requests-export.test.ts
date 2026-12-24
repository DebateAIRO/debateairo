/**
 * The debates a person asked to delete (migration 0295) IN THE DATA EXPORT: account.json's last section, `delete_requests`: which debate,
 * when, how far it got and when it was finished, for as long as the note of it is kept. No words of a debate. Every reference is made up.
 */
import { describe, expect, it } from "vitest";
import { KEEP_COLUMNS, RAW_SECTIONS, collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";
import type { ExportSnapshot } from "../../apps/api/src/data-export/types.js";
import { assertDataExportDatabaseRoles, PostgresDataExportSource } from "../../packages/db/src/data-export.js";

const GONE = "0295a000-0000-4000-8000-000000000001", BUSY = "0295a000-0000-4000-8000-000000000002";
const READER = "debate_deletion.read_data_export(uuid,uuid)";
// As 0295's reader answers. The stray keys stand for anything it must never pass on.
const ASKED = [
  { run_id: GONE, asked_at: "2026-12-24T09:00:00+00:00", state: "DONE", finished_at: "2026-12-24T09:00:04+00:00", session_id: "secret-session", grant_id: "secret-grant" },
  { run_id: BUSY, asked_at: "2026-12-24T10:00:00+00:00", state: "MARKED", finished_at: null, tries: 3, last_code: "BUSY" }
];

function collect(asked: unknown): Promise<ExportSnapshot> {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map((section) => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null, phone_source: null,
    phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z", adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map((key) => [key, []]));
  if (asked === undefined) delete raw.delete_requests;
  else raw.delete_requests = asked;
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session", locale: "en",
      requestedAt: new Date("2026-12-24T14:00:00.000Z"), attempt: 1 }, workerId: "worker",
    source: { readRaw: async () => raw as never }, ownerView: {} as never,
    decrypt: { openPublicFlag: async () => { throw new Error("no report"); }, openUserField: async () => "ada@example.test", openRecord: () => "",
      openSupport: async () => "", openRunContent: async () => [] },
    now: () => new Date("2026-12-24T15:00:00.000Z")
  });
}

describe("the debates a person asked to delete, in account.json", () => {
  it("which one, when, how far it got and when it was finished, and nothing else; last in account.json", async () => {
    const { account } = await collect(ASKED);
    expect(account.delete_requests).toEqual([
      { debate_reference: GONE, asked_at: "2026-12-24T09:00:00.000Z", state: "DONE", finished_at: "2026-12-24T09:00:04.000Z" },
      { debate_reference: BUSY, asked_at: "2026-12-24T10:00:00.000Z", state: "MARKED", finished_at: null }]);
    expect(Object.keys(account).at(-1)).toBe("delete_requests");
    expect(JSON.stringify(account.delete_requests)).not.toMatch(/secret|tries|BUSY/u);
  });

  it("a reader that answers nothing fails the export instead of leaving them out", async () => {
    await expect(collect(undefined)).rejects.toThrow();
  });

  it("the README says so on account.json's line", () => {
    const lines = renderReadme().split("\n").filter((line) => line.includes("each debate you asked us to delete"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("account.json — ")).toBe(true);
  });

  it("the worker's start-up check counts the reader, and readRaw asks it in its one statement", async () => {
    const seen: unknown[][] = [];
    const pool = (name: string, count: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params);
      return { rows: [{ principal: name, authorization_member: name === "request", worker_member: name === "worker",
        request_count: name === "request" ? 4 : 0, worker_count: count, privileged: false }] };
    } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 39) as never)).resolves.toBeUndefined();
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 38) as never)).rejects.toThrow();
    expect(seen[1]?.[1]).toContain(READER);
    const sql: string[] = [];
    const reader = { query: async (text: string) => {
      sql.push(text);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: null, delete_requests: ASKED }] };
    } };
    const read = await new PostgresDataExportSource(reader as never).readRaw("export", "worker");
    expect(sql[0]).toContain("debate_deletion.read_data_export($1,$2) delete_requests");
    expect(read.delete_requests).toEqual(ASKED);
    expect(RAW_SECTIONS.at(-1)).toBe("delete_requests");
  });
});
