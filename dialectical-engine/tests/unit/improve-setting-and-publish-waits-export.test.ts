/**
 * The "Help us improve" setting and the publish waits (migration 0241) IN THE DATA EXPORT. account.json gains its last two
 * sections: `help_us_improve`, the person's choice (on or off, since when it is off), when they last changed it, and whether it
 * applies to a debate of theirs now; and `publish_waits`, each time the account pressed Publish and it waited for its checks (the
 * debate, when they pressed, how it stands or ended, when, and a refusal's statement of codes). Never
 * the session that pressed, the digest of the copy pressed on, the tries or the team's record of openings. A reader that answers
 * nothing fails the export. The worker reaches both readers: its function count is two more (thirty-three). Every reference here
 * is made up.
 */
import { describe, expect, it } from "vitest";
import { KEEP_COLUMNS, RAW_SECTIONS, collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";
import type { ExportSnapshot } from "../../apps/api/src/data-export/types.js";
import { assertDataExportDatabaseRoles, PostgresDataExportSource } from "../../packages/db/src/data-export.js";
import { readZip } from "../support/zip-reader.js";

const DEBATE = "0241a000-0000-4000-8000-000000000001";
const OTHER_DEBATE = "0241a000-0000-4000-8000-000000000002";
const IMPROVE_READER = "identity.read_data_export_improve_setting(uuid,uuid)";
const WAITS_READER = "identity.read_data_export_publish_waits(uuid,uuid)";
const REQUESTS_READER = "identity.read_data_export_publish_requests(uuid,uuid)";
const REFUSAL = { outcome: "BLOCK", parts: ["ANSWER"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
// As 0241's readers answer (the times in UTC). The stray keys stand for anything the readers must never pass on.
const SETTING = [{ applies_to_a_debate_now: true, state: "off", turned_off_at: "2026-12-01T09:00:00+00:00", changed_at: "2026-12-01T09:00:00+00:00",
  opened_by_staff: "secret-opening" }];
const SETTING_OUT = { applies_to_a_debate_now: true, state: "off", turned_off_at: "2026-12-01T09:00:00.000Z", changed_at: "2026-12-01T09:00:00.000Z" };
const WAITS = [
  { run_id: DEBATE, asked_at: "2026-12-02T10:00:00+00:00", state: "REFUSED", ended_at: "2026-12-02T10:05:00+00:00", refusal: REFUSAL,
    session_id: "secret-session", public_copy_digest: "secret-digest", tries: 3 },
  { run_id: OTHER_DEBATE, asked_at: "2026-12-03T10:00:00+00:00", state: "WAITING", ended_at: null, refusal: null }
];
const WAITS_OUT = [
  { debate_reference: DEBATE, pressed_at: "2026-12-02T10:00:00.000Z", state: "REFUSED", ended_at: "2026-12-02T10:05:00.000Z", refusal: REFUSAL },
  { debate_reference: OTHER_DEBATE, pressed_at: "2026-12-03T10:00:00.000Z", state: "WAITING", ended_at: null, refusal: null }
];

function rawRows(setting: unknown, waits: unknown): Record<string, unknown> {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map((section) => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null, phone_source: null,
    phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z", adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map((key) => [key, []]));
  raw.improve_setting = setting;
  raw.publish_waits = waits;
  return raw;
}

function collect(raw: Record<string, unknown>): Promise<ExportSnapshot> {
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session", locale: "en",
      requestedAt: new Date("2026-12-08T14:00:00.000Z"), attempt: 1 }, workerId: "worker",
    source: { readRaw: async () => raw as never }, ownerView: {} as never,
    decrypt: { openPublicFlag: async () => { throw new Error("no report"); }, openUserField: async () => "ada@example.test", openRecord: () => "",
      openSupport: async () => "", openRunContent: async () => [] },
    now: () => new Date("2026-12-08T15:00:00.000Z")
  });
}

describe("the \"Help us improve\" setting and the publish waits, in account.json", () => {
  it("holds the choice, its last change and whether it applies to a debate now, and each wait the account pressed, and nothing else; last in account.json", async () => {
    const snapshot = await collect(rawRows(SETTING, WAITS));
    expect(snapshot.account.help_us_improve).toEqual(SETTING_OUT);
    expect(snapshot.account.publish_waits).toEqual(WAITS_OUT);
    expect(Object.keys(snapshot.account).slice(-5, -2)).toEqual(["reports_by_email", "help_us_improve", "publish_waits"]);
    const files = readZip(buildArchive(snapshot, loadArchiveCatalog("en")).zip);
    const text = files.find((entry) => entry.name === "account.json")!.bytes.toString("utf8");
    const account = JSON.parse(text) as Record<string, unknown>;
    expect(account.help_us_improve).toEqual(SETTING_OUT);
    expect(account.publish_waits).toEqual(WAITS_OUT);
    expect(Object.keys(account).slice(-4, -2)).toEqual(["help_us_improve", "publish_waits"]);
    for (const absent of ["secret-opening", "opened_by_staff", "secret-session", "session_id", "secret-digest", "public_copy_digest", "tries"]) {
      expect(text, absent).not.toContain(absent);
    }
    // manifest.json counts the setting as one record and each wait as one.
    const manifest = JSON.parse(files.find((entry) => entry.name === "manifest.json")!.bytes.toString("utf8")) as { entries: { name: string; records: number | null }[] };
    const empty = readZip(buildArchive(await collect(rawRows(SETTING, [])), loadArchiveCatalog("en")).zip);
    const emptyManifest = JSON.parse(empty.find((entry) => entry.name === "manifest.json")!.bytes.toString("utf8")) as typeof manifest;
    const records = (of: typeof manifest) => of.entries.find((entry) => entry.name === "account.json")!.records!;
    expect(records(manifest) - records(emptyManifest)).toBe(2);
  });

  it("a setting never changed reads on, with no times; an account with no wait has publish_waits: []", async () => {
    const snapshot = await collect(rawRows([{ applies_to_a_debate_now: false, state: "on", turned_off_at: null, changed_at: null }], []));
    expect(snapshot.account.help_us_improve).toEqual({ applies_to_a_debate_now: false, state: "on", turned_off_at: null, changed_at: null });
    expect(snapshot.account.publish_waits).toEqual([]);
  });

  it("refuses the export when a section is missing, or is not a list", async () => {
    for (const section of ["improve_setting", "publish_waits"]) {
      const missing = rawRows(SETTING, WAITS);
      delete missing[section];
      await expect(collect(missing), section).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    }
    for (const bad of [null, {}]) {
      await expect(collect(rawRows(bad, [])), `setting ${JSON.stringify(bad)}`).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
      await expect(collect(rawRows(SETTING, bad)), `waits ${JSON.stringify(bad)}`).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    }
    // A row missing one of its columns fails rather than leaves it out.
    await expect(collect(rawRows([{ state: "on" }], []))).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
  });

  it("the README names them on account.json's line", () => {
    const lines = renderReadme().split("\n").filter((line) => line.includes("Help us improve"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("account.json — ")).toBe(true);
    // 0257's sentence follows it on the same line.
    expect(lines[0]!).toContain("It also holds your \"Help us improve\" choice (on or off, and since when it is off), when you last changed it, and "
      + "whether you have a debate it applies to now. It also holds the times you pressed Publish and it waited for its checks, with how each ended.");
    // It names what the database knows, never what Settings draws.
    expect(lines[0]!).not.toContain("as Settings shows it");
  });
});

describe("the worker reads 0241's two readers", () => {
  it("as the thirty-second and thirty-third functions of its role witness, right after 0208's reader, never the request role's", async () => {
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({ principal: name, authorization_member: name === "request",
      worker_member: name === "worker", request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 40) as never)).resolves.toBeUndefined();
    const listed = seen[1]?.[1] as string[];
    expect(listed).toHaveLength(40);
    expect(listed.indexOf(IMPROVE_READER)).toBe(listed.indexOf("identity.read_data_export_remembered_devices(uuid,uuid)") + 1);
    expect(listed.indexOf(WAITS_READER)).toBe(listed.indexOf(IMPROVE_READER) + 1);
    // 0296's reader of the kept requests, whose rows join the waits' in one list.
    expect(listed.indexOf(REQUESTS_READER)).toBe(listed.indexOf(WAITS_READER) + 1);
    for (const reader of [IMPROVE_READER, WAITS_READER, REQUESTS_READER]) expect(seen[1]?.[0]).not.toContain(reader);
    // A worker that reaches only the thirty-one before them is refused at boot.
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 31) as never))
      .rejects.toThrow("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
  });

  it("and in readRaw's one statement, beside the other readers", async () => {
    const sql: string[] = [];
    const reader = { query: async (text: string) => {
      sql.push(text);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: null, improve_setting: SETTING, publish_waits: WAITS }] };
    } };
    const raw = await new PostgresDataExportSource(reader as never).readRaw("export", "worker");
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain("identity.read_data_export_improve_setting($1,$2) improve_setting");
    expect(sql[0]).toContain("identity.read_data_export_publish_waits($1,$2) || identity.read_data_export_publish_requests($1,$2) publish_waits");
    expect(raw.improve_setting).toEqual(SETTING);
    expect(raw.publish_waits).toEqual(WAITS);
    expect(RAW_SECTIONS.slice(-4, -2)).toEqual(["improve_setting", "publish_waits"]);
    expect(KEEP_COLUMNS.improve_setting).toEqual(["applies_to_a_debate_now", "state", "turned_off_at", "changed_at"]);
    expect(KEEP_COLUMNS.publish_waits).toEqual(["run_id", "asked_at", "state", "ended_at", "refusal"]);
  });
});
