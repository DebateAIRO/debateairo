/**
 * The person's "Email me when it has finished" ticks (migration 0257) IN THE DATA EXPORT. account.json gains its last section,
 * `emails_when_finished`: each debate or dig the person asked to be emailed about once it has finished, which one, whether a dig, when
 * they ticked it and how it ended (null: waiting; SENT, DROPPED or GAVE_UP). Never an address, a claim, a try or the mail's language. The
 * worker reaches the reader: its function count is one more (thirty-five). Every reference here is made up.
 */
import { describe, expect, it } from "vitest";
import { KEEP_COLUMNS, RAW_SECTIONS, collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";
import type { ExportSnapshot } from "../../apps/api/src/data-export/types.js";
import { assertDataExportDatabaseRoles, PostgresDataExportSource } from "../../packages/db/src/data-export.js";

const DEBATE = "0257a000-0000-4000-8000-000000000001";
const DIG = "0257a000-0000-4000-8000-000000000002";
const READER = "identity.read_data_export_finished_mail_wishes(uuid,uuid)";
// As 0257's reader answers (the times in UTC). The stray keys stand for anything the reader must never pass on.
const WISHES = [
  { run_id: DEBATE, dig: false, requested_at: "2026-12-12T09:00:00+00:00", outcome: "SENT", settled_at: "2026-12-13T09:00:00+00:00",
    claim_token: "secret-claim", mail_locale: "ro", attempts: 1 },
  { run_id: DIG, dig: true, requested_at: "2026-12-12T10:00:00+00:00", outcome: null, settled_at: null }
];
const WISHES_OUT = [
  { debate_reference: DEBATE, dig: false, ticked_at: "2026-12-12T09:00:00.000Z", outcome: "SENT", settled_at: "2026-12-13T09:00:00.000Z" },
  { debate_reference: DIG, dig: true, ticked_at: "2026-12-12T10:00:00.000Z", outcome: null, settled_at: null }
];

function rawRows(wishes: unknown): Record<string, unknown> {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map((section) => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null, phone_source: null,
    phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z", adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map((key) => [key, []]));
  raw.finished_mail_wishes = wishes;
  return raw;
}

function collect(raw: Record<string, unknown>): Promise<ExportSnapshot> {
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session", locale: "en",
      requestedAt: new Date("2026-12-12T14:00:00.000Z"), attempt: 1 }, workerId: "worker",
    source: { readRaw: async () => raw as never }, ownerView: {} as never,
    decrypt: { openPublicFlag: async () => { throw new Error("no report"); }, openUserField: async () => "ada@example.test", openRecord: () => "",
      openSupport: async () => "", openRunContent: async () => [] },
    now: () => new Date("2026-12-12T15:00:00.000Z")
  });
}

describe("the \"Email me when it has finished\" ticks, in account.json", () => {
  it("hold which debate or dig, when it was ticked and how it ended, and nothing else; last in account.json", async () => {
    const snapshot = await collect(rawRows(WISHES));
    expect(snapshot.account.emails_when_finished).toEqual(WISHES_OUT);
    // 0261: the ends of the person's debates follow it.
    expect(Object.keys(snapshot.account).at(-2)).toBe("emails_when_finished");
    expect(JSON.stringify(snapshot.account.emails_when_finished)).not.toMatch(/secret|"ro"|attempts/u);
    // A reader that answers nothing fails the export.
    const missing = rawRows(WISHES);
    delete missing.finished_mail_wishes;
    await expect(collect(missing)).rejects.toThrow();
  });

  it("the README names them on account.json's line", () => {
    const lines = renderReadme().split("\n").filter((line) => line.includes("asked us to email you about once it has finished"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("account.json — ")).toBe(true);
  });
});

describe("the worker reads 0257's reader", () => {
  it("as the thirty-fifth function of its role witness, right after 0252's reader, never the request role's", async () => {
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({ principal: name, authorization_member: name === "request",
      worker_member: name === "worker", request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 36) as never)).resolves.toBeUndefined();
    const listed = seen[1]?.[1] as string[];
    expect(listed).toHaveLength(36);
    expect(listed.indexOf(READER)).toBe(listed.indexOf("identity.read_data_export_help_chats(uuid,uuid)") + 1);
    expect(seen[1]?.[0]).not.toContain(READER);
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 34) as never))
      .rejects.toThrow("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
  });

  it("and in readRaw's one statement, beside the other readers", async () => {
    const sql: string[] = [];
    const reader = { query: async (text: string) => {
      sql.push(text);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: null, finished_mail_wishes: WISHES }] };
    } };
    const raw = await new PostgresDataExportSource(reader as never).readRaw("export", "worker");
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain("identity.read_data_export_finished_mail_wishes($1,$2) finished_mail_wishes");
    expect(raw.finished_mail_wishes).toEqual(WISHES);
    expect(RAW_SECTIONS.at(-2)).toBe("finished_mail_wishes");
    expect(KEEP_COLUMNS.finished_mail_wishes).toEqual(["run_id", "dig", "requested_at", "outcome", "settled_at"]);
  });
});

// Migration 0261: the ends of the person's debates and digs our team could not continue, last in account.json, never the staff member.
describe("the ends of the person's debates, in account.json", () => {
  const ENDS = [
    { run_id: DEBATE, ended_at: "2026-12-14T09:00:00+00:00", ended_by: "TEAM", reason: "NO_FIX", waived_calls: 3, staff_id: "0257a000-0000-4000-8000-0000000000ff",
      operation_id: "0257a000-0000-4000-8000-0000000000fe" },
    { run_id: DIG, ended_at: "2026-12-15T09:00:00+00:00", ended_by: "FIFTH_REOPEN", reason: "FIFTH_REOPEN_FAILED", waived_calls: 0 }
  ];
  it("hold which one, when, by the team or by itself, why and the calls taken out of the quota; never who pressed; last in account.json", async () => {
    const raw = rawRows(WISHES);
    raw.run_ends = ENDS;
    const snapshot = await collect(raw);
    expect(snapshot.account.debates_ended).toEqual([
      { debate_reference: DEBATE, ended_at: "2026-12-14T09:00:00.000Z", ended_by: "TEAM", reason: "NO_FIX", ai_calls_taken_out_of_quota: 3 },
      { debate_reference: DIG, ended_at: "2026-12-15T09:00:00.000Z", ended_by: "FIFTH_REOPEN", reason: "FIFTH_REOPEN_FAILED", ai_calls_taken_out_of_quota: 0 }]);
    expect(Object.keys(snapshot.account).at(-1)).toBe("debates_ended");
    expect(JSON.stringify(snapshot.account.debates_ended)).not.toContain("0257a000-0000-4000-8000-0000000000f");
    const missing = rawRows(WISHES);
    delete missing.run_ends;
    await expect(collect(missing)).rejects.toThrow();
  });

  it("the README says so on account.json's line, and the worker reads 0261's reader right after 0257's, in readRaw's one statement", async () => {
    const lines = renderReadme().split("\n").filter((line) => line.includes("that we ended because it could not continue"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("account.json — ")).toBe(true);
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({ principal: name, authorization_member: name === "request",
      worker_member: name === "worker", request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 36) as never)).resolves.toBeUndefined();
    const listed = seen[1]?.[1] as string[];
    expect(listed.indexOf("identity.read_data_export_run_ends(uuid,uuid)")).toBe(listed.indexOf(READER) + 1);
    const sql: string[] = [];
    const reader = { query: async (text: string) => {
      sql.push(text);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: null, run_ends: ENDS }] };
    } };
    const read = await new PostgresDataExportSource(reader as never).readRaw("export", "worker");
    expect(sql[0]).toContain("identity.read_data_export_run_ends($1,$2) run_ends");
    expect(read.run_ends).toEqual(ENDS);
    expect(RAW_SECTIONS.at(-1)).toBe("run_ends");
    expect(KEEP_COLUMNS.run_ends).toEqual(["run_id", "ended_at", "ended_by", "reason", "waived_calls"]);
  });
});
