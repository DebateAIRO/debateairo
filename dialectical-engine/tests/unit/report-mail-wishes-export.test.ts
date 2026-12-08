/**
 * The report by email (migration 0198) IN THE DATA EXPORT. account.json gains `reports_by_email`, its last section: per wish, the
 * debate, whether it was the public page's report, the version, when it was asked for, how it ended (null while it waits) and when.
 * No address and no report text exist in a wish, so none can go out. A reader that answers nothing fails the export. The worker
 * reaches 0198's reader: its function count is one more (twenty-eight, after 0196's). Every reference here is made up.
 */
import { describe, expect, it } from "vitest";
import { KEEP_COLUMNS, RAW_SECTIONS, collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";
import type { ExportSnapshot } from "../../apps/api/src/data-export/types.js";
import { assertDataExportDatabaseRoles, PostgresDataExportSource } from "../../packages/db/src/data-export.js";
import { readZip } from "../support/zip-reader.js";

const DEBATE = "0198a000-0000-4000-8000-000000000001";
const READER = "identity.read_data_export_report_mail_wishes(uuid,uuid)";
const UPVOTES_READER = "identity.read_data_export_public_debate_upvotes(uuid,uuid)";
// As 0198's reader answers: oldest first (the times come out in UTC). The stray owner_ref stands for anything the reader must never pass on.
const TWO = [
  { run_id: DEBATE, public: false, report_version: 1, requested_at: "2026-11-29T10:00:00+00:00", outcome: "SENT", settled_at: "2026-11-29T10:12:00+00:00", owner_ref: "secret-owner" },
  { run_id: DEBATE, public: true, report_version: 3, requested_at: "2026-11-29T11:00:00+00:00", outcome: null, settled_at: null }
];
const TWO_OUT = [
  { debate_reference: DEBATE, public_report: false, report_version: 1, asked_at: "2026-11-29T10:00:00.000Z", outcome: "SENT", settled_at: "2026-11-29T10:12:00.000Z" },
  { debate_reference: DEBATE, public_report: true, report_version: 3, asked_at: "2026-11-29T11:00:00.000Z", outcome: null, settled_at: null }
];

function rawRows(wishes: unknown): Record<string, unknown> {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map((section) => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null, phone_source: null,
    phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z", adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map((key) => [key, []]));
  raw.report_mail_wishes = wishes;
  return raw;
}

function collect(raw: Record<string, unknown>): Promise<ExportSnapshot> {
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session", locale: "en",
      requestedAt: new Date("2026-11-29T14:00:00.000Z"), attempt: 1 }, workerId: "worker",
    source: { readRaw: async () => raw as never }, ownerView: {} as never,
    decrypt: { openPublicFlag: async () => { throw new Error("no report"); }, openUserField: async () => "ada@example.test", openRecord: () => "",
      openSupport: async () => "", openRunContent: async () => [] },
    now: () => new Date("2026-11-29T15:00:00.000Z")
  });
}

describe("the reports a person asked to get by email, in account.json", () => {
  it("holds each wish as the debate, the version, when, and how it ended, oldest first, and nothing else; before 0241's two sections", async () => {
    const snapshot = await collect(rawRows(TWO));
    expect(snapshot.account.reports_by_email).toEqual(TWO_OUT);
    expect(Object.keys(snapshot.account).at(-3)).toBe("reports_by_email");
    const files = readZip(buildArchive(snapshot, loadArchiveCatalog("en")).zip);
    const text = files.find((entry) => entry.name === "account.json")!.bytes.toString("utf8");
    const account = JSON.parse(text) as Record<string, unknown>;
    expect(account.reports_by_email).toEqual(TWO_OUT);
    expect(Object.keys(account).at(-3)).toBe("reports_by_email");
    for (const absent of ["secret-owner", "owner_ref"]) expect(text, absent).not.toContain(absent);
  });

  it("an account with no wishes has reports_by_email: []", async () => {
    expect((await collect(rawRows([]))).account.reports_by_email).toEqual([]);
  });

  it("refuses the export when the section is missing or is not a list", async () => {
    const missing = rawRows([]);
    delete missing.report_mail_wishes;
    await expect(collect(missing)).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    for (const bad of [null, {}]) await expect(collect(rawRows(bad)), JSON.stringify(bad)).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
  });

  it("the README names them on account.json's line", () => {
    const lines = renderReadme().split("\n").filter((line) => line.includes("by email"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("account.json — ")).toBe(true);
    // 0241's sentence follows it on the same line.
    expect(lines[0]!).toContain("It also holds each report you asked to get by email, with how that ended. It also holds your \"Help us improve\" setting");
  });
});

describe("the worker reads 0198's reader", () => {
  it("as the twenty-eighth function of its role witness, listed directly after 0196's reader (0194's, then 0196's), never the request role's", async () => {
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({ principal: name, authorization_member: name === "request",
      worker_member: name === "worker", request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 33) as never)).resolves.toBeUndefined();
    const listed = seen[1]?.[1] as string[];
    expect(listed).toHaveLength(33);
    expect(listed.indexOf(READER)).toBe(listed.indexOf("identity.read_data_export_dig_attempts(uuid,uuid)") + 1);
    expect(seen[1]?.[0]).not.toContain(READER);
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 32) as never))
      .rejects.toThrow("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
  });

  it("and in readRaw's one statement, beside the other readers", async () => {
    const sql: string[] = [];
    const reader = { query: async (text: string) => {
      sql.push(text);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: null, report_mail_wishes: TWO }] };
    } };
    const raw = await new PostgresDataExportSource(reader as never).readRaw("export", "worker");
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain("identity.read_data_export_report_mail_wishes($1,$2) report_mail_wishes");
    expect(raw.report_mail_wishes).toEqual(TWO);
    // 0200's two sections, 0201's one, 0208's one and 0241's two follow it.
    expect(RAW_SECTIONS.at(-7)).toBe("report_mail_wishes");
    expect(KEEP_COLUMNS.report_mail_wishes).toEqual(["run_id", "public", "report_version", "requested_at", "outcome", "settled_at"]);
  });
});
