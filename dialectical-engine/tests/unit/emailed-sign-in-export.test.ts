/**
 * Sign in with an emailed code (migration 0200) IN THE DATA EXPORT. security.json gains `email_codes` (the switch as the account
 * last set it, null when never changed, so on) and `sign_in_steps` (for each session made since 0200, its first and second step
 * and which passkey). No code, keyed hash or sealed mail exists to export: those live minutes and are erased. The worker reaches
 * 0200's reader: its function count is one more (twenty-nine, after 0198's). Every reference here is made up.
 */
import { describe, expect, it } from "vitest";
import { KEEP_COLUMNS, RAW_SECTIONS, collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";
import type { ExportSnapshot } from "../../apps/api/src/data-export/types.js";
import { assertDataExportDatabaseRoles, PostgresDataExportSource } from "../../packages/db/src/data-export.js";
import { readZip } from "../support/zip-reader.js";

const READER = "identity.read_data_export_email_sign_in(uuid,uuid)";
const SESSION = "0200a000-0000-4000-8000-000000000001", PASSKEY = "0200a000-0000-4000-8000-000000000002";
const SETTING = [{ enabled: false, changed_at: "2026-12-01T09:00:00+00:00", user_id: "secret-user" }];
const STEPS = [
  { session_id: SESSION, first_step: "PASSWORD", second_step: "EMAIL_CODE", passkey_id: null, recorded_at: "2026-12-01T08:00:00+00:00", code_hash: "secret-hash" },
  { session_id: SESSION.replace("1", "3"), first_step: "PASSKEY", second_step: "PASSKEY", passkey_id: PASSKEY, recorded_at: "2026-12-01T08:30:00+00:00" }
];

function rawRows(setting: unknown, steps: unknown): Record<string, unknown> {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map((section) => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null, phone_source: null,
    phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z", adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map((key) => [key, []]));
  raw.email_code_setting = setting;
  raw.sign_in_steps = steps;
  // 0201's section, after these two.
  raw.new_passkeys = [];
  raw.remembered_devices = [];
  return raw;
}
function collect(raw: Record<string, unknown>): Promise<ExportSnapshot> {
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session", locale: "en", requestedAt: new Date("2026-12-01T10:00:00.000Z"), attempt: 1 },
    workerId: "worker", source: { readRaw: async () => raw as never }, ownerView: {} as never,
    decrypt: { openPublicFlag: async () => { throw new Error("no report"); }, openUserField: async () => "ada@example.test", openRecord: () => "",
      openSupport: async () => "", openRunContent: async () => [] },
    now: () => new Date("2026-12-01T11:00:00.000Z")
  });
}

describe("the emailed sign-in codes' switch and what signed each session in, in security.json", () => {
  it("holds the switch as last set and each session's steps, and nothing else", async () => {
    const snapshot = await collect(rawRows(SETTING, STEPS));
    expect(snapshot.security.email_codes).toEqual({ enabled: false, changed_at: "2026-12-01T09:00:00.000Z" });
    expect(snapshot.security.sign_in_steps).toEqual([
      { session_id: SESSION, first_step: "PASSWORD", second_step: "EMAIL_CODE", passkey_id: null, recorded_at: "2026-12-01T08:00:00.000Z" },
      { session_id: SESSION.replace("1", "3"), first_step: "PASSKEY", second_step: "PASSKEY", passkey_id: PASSKEY, recorded_at: "2026-12-01T08:30:00.000Z" }
    ]);
    const files = readZip(buildArchive(snapshot, loadArchiveCatalog("en")).zip);
    const text = files.find((entry) => entry.name === "security.json")!.bytes.toString("utf8");
    // 0201's new passkeys and 0208's remembered devices follow them.
    expect(Object.keys(JSON.parse(text) as object).slice(-4, -2)).toEqual(["email_codes", "sign_in_steps"]);
    for (const absent of ["secret-user", "secret-hash", "code_hash", "user_id"]) expect(text, absent).not.toContain(absent);
  });

  it("an account that never used the switch and has no new session has email_codes: null and sign_in_steps: []", async () => {
    const snapshot = await collect(rawRows([], []));
    expect(snapshot.security.email_codes).toBeNull();
    expect(snapshot.security.sign_in_steps).toEqual([]);
  });

  it("refuses the export when a section is missing or is not a list", async () => {
    const missing = rawRows([], []);
    delete missing.sign_in_steps;
    await expect(collect(missing)).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    for (const bad of [null, {}]) await expect(collect(rawRows(bad, [])), JSON.stringify(bad)).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
  });

  it("the README names them on security.json's line", () => {
    const lines = renderReadme().split("\n").filter((line) => line.startsWith("security.json — "));
    expect(lines).toEqual(["security.json — sign-in factors, sessions, identities and recovery history, whether you switched emailed sign-in codes off or on, which steps signed each session in, each passkey added after a sign-in with an emailed code, with from when it was trusted, and each browser you asked us to remember for 30 days, with when it ends and when it was last used."]);
  });
});

describe("the worker reads 0200's reader", () => {
  it("as the twenty-ninth function of its role witness (of thirty since 0201), right after 0198's, never the request role's", async () => {
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({ principal: name, authorization_member: name === "request",
      worker_member: name === "worker", request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 34) as never)).resolves.toBeUndefined();
    const listed = seen[1]?.[1] as string[];
    expect(listed).toHaveLength(34);
    expect(listed.indexOf(READER)).toBe(listed.indexOf("identity.read_data_export_report_mail_wishes(uuid,uuid)") + 1);
    expect(seen[1]?.[0]).not.toContain(READER);
  });

  it("and in readRaw's one statement, split into its two sections; a reader that answers nothing leaves them missing", async () => {
    const sql: string[] = [];
    const answer = (email_sign_in: unknown) => ({ query: async (text: string) => {
      sql.push(text);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: null, email_sign_in }] };
    } });
    const raw = await new PostgresDataExportSource(answer({ email_code_setting: SETTING, sign_in_steps: STEPS }) as never).readRaw("export", "worker");
    expect(sql[0]).toContain("identity.read_data_export_email_sign_in($1,$2) email_sign_in");
    expect(raw.email_code_setting).toEqual(SETTING);
    expect(raw.sign_in_steps).toEqual(STEPS);
    // 0201's one, 0208's one and 0241's two follow them.
    expect(RAW_SECTIONS.slice(-6, -4)).toEqual(["email_code_setting", "sign_in_steps"]);
    const empty = await new PostgresDataExportSource(answer(null) as never).readRaw("export", "worker");
    expect("email_code_setting" in empty || "sign_in_steps" in empty).toBe(false);
  });
});
