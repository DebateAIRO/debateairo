/**
 * A dig's last step gets another try (0196): THE LATER ATTEMPTS OF A PERSON'S OWN DIGS IN THE DATA EXPORT.
 * account.json gains `dig_attempts`, its last section: per attempt, the dig, the step, the attempt's number, who opened it as a word
 * (SITE or STAFF), when it opened, and when and how it ended (null while it runs), oldest first as 0196's reader gives them. Never the
 * staff member, the release, the staff operation or the models. A reader that answers nothing fails the export; it does not empty the
 * section. The worker reaches 0196's reader: its function count is twenty-seven (twenty-eight with 0198's). Every reference here is made up.
 */
import { describe, expect, it } from "vitest";
import { KEEP_COLUMNS, RAW_SECTIONS, collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";
import type { ExportSnapshot } from "../../apps/api/src/data-export/types.js";
import { assertDataExportDatabaseRoles, PostgresDataExportSource } from "../../packages/db/src/data-export.js";
import { readZip } from "../support/zip-reader.js";

const DIG = "01960000-0000-4000-8000-000000000001";
const READER = "identity.read_data_export_dig_attempts(uuid,uuid)";
const UPVOTES_READER = "identity.read_data_export_public_debate_upvotes(uuid,uuid)";
// As 0196's reader answers: oldest first. The stray fields stand for what the reader must never pass on.
const TWO = [
  { dig_run_id: DIG, step: "CONTRIBUTION", attempt: 2, opened_by: "SITE", opened_at: "2026-11-29T15:00:00.123456+02:00",
    ended_at: "2026-11-29T15:05:00+02:00", outcome: "FINISHED", release_key: "r2-fix-0001", actor_staff_id: "secret-staff" },
  { dig_run_id: DIG, step: "CLIMB", attempt: 3, opened_by: "STAFF", opened_at: "2026-11-29T14:00:00+00:00", ended_at: null, outcome: null, writer_ref: "secret-model" }
];
const TWO_OUT = [
  { dig_reference: DIG, step: "CONTRIBUTION", attempt: 2, opened_by: "SITE", opened_at: "2026-11-29T13:00:00.123456Z", ended_at: "2026-11-29T13:05:00.000Z", outcome: "FINISHED" },
  { dig_reference: DIG, step: "CLIMB", attempt: 3, opened_by: "STAFF", opened_at: "2026-11-29T14:00:00.000Z", ended_at: null, outcome: null }
];

function rawRows(attempts: unknown): Record<string, unknown> {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map((section) => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null, phone_source: null,
    phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z", adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map((key) => [key, []]));
  raw.dig_attempts = attempts;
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

async function accountJson(attempts: unknown): Promise<{ text: string; account: Record<string, any>; records: number }> {
  const files = readZip(buildArchive(await collect(rawRows(attempts)), loadArchiveCatalog("en")).zip);
  const text = files.find((entry) => entry.name === "account.json")!.bytes.toString("utf8");
  const manifest = JSON.parse(files.find((entry) => entry.name === "manifest.json")!.bytes.toString("utf8")) as
    { entries: Array<{ name: string; records: number }> };
  return { text, account: JSON.parse(text) as Record<string, any>, records: manifest.entries.find((entry) => entry.name === "account.json")!.records };
}

describe("the later attempts of the person's digs in account.json", () => {
  it("holds each attempt as its dig, step, number, who opened it as a word and the times in UTC, and nothing else", async () => {
    const snapshot = await collect(rawRows(TWO));
    expect(snapshot.account.dig_attempts).toEqual(TWO_OUT);
    expect(Object.keys(snapshot.account).slice(-7, -5)).toEqual(["debates_you_upvoted", "dig_attempts"]);
    expect((await collect(rawRows([]))).account.dig_attempts).toEqual([]);
  });

  it("refuses the export when the section is missing, is not a list, or a row lacks one of its fields", async () => {
    const missing = rawRows([]);
    delete missing.dig_attempts;
    await expect(collect(missing)).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    const { outcome: _outcome, ...noOutcome } = TWO[0]!;
    for (const bad of [null, undefined, {}, [noOutcome], [{ ...TWO[0], dig_run_id: 7 }]]) {
      await expect(collect(rawRows(bad)), String(JSON.stringify(bad))).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    }
  });

  it("account.json carries the section after the upvotes and before the reports by email, counted in the manifest, and never the staff member, the release or a model", async () => {
    const { text, account, records } = await accountJson(TWO);
    expect(account.dig_attempts).toEqual(TWO_OUT);
    // The reports asked for by email (0198) and 0241's two sections come after it.
    expect(Object.keys(account).at(-6)).toBe("dig_attempts");
    for (const absent of ["secret-staff", "secret-model", "r2-fix-0001", "actor_staff_id", "release_key", "writer_ref", "dig_run_id"]) expect(text, absent).not.toContain(absent);
    expect(records - (await accountJson([])).records).toBe(2);
  });

  it("the README names them on account.json's line, after the upvotes", () => {
    const lines = renderReadme().split("\n").filter((line) => line.includes("later try of a public dig"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.startsWith("account.json — ")).toBe(true);
    // The report by email (0198) follows it on the same line.
    expect(lines[0]!).toContain("It also holds the public debates you upvoted, and when. It also holds each later try of a public dig's last step: "
      + "which dig, which step, the try's number, whether the site or our team opened it, and when and how it ended.");
  });
});

describe("the worker reads 0196's reader", () => {
  it("as the twenty-seventh of the twenty-eight functions of its role witness, listed directly after 0194's reader", async () => {
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({ principal: name, authorization_member: name === "request",
      worker_member: name === "worker", request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 38) as never)).resolves.toBeUndefined();
    const listed = seen[1]?.[1] as string[];
    expect(listed).toHaveLength(38);
    expect(listed.indexOf(READER)).toBe(listed.indexOf(UPVOTES_READER) + 1);
    expect(seen[1]?.[0]).not.toContain(READER);
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 32) as never))
      .rejects.toThrow("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
  });

  it("and in readRaw's one statement, beside the other readers", async () => {
    const sql: string[] = [];
    const reader = { query: async (text: string) => {
      sql.push(text);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: null, dig_attempts: TWO }] };
    } };
    const raw = await new PostgresDataExportSource(reader as never).readRaw("export", "worker");
    expect(sql).toHaveLength(1);
    expect(sql[0]).toContain("identity.read_data_export_dig_attempts($1,$2) dig_attempts");
    expect(raw.dig_attempts).toEqual(TWO);
    // 0198's section, then 0200's two, 0201's one, 0208's one and 0241's two, follow it.
    expect(RAW_SECTIONS.at(-10)).toBe("dig_attempts");
    expect(KEEP_COLUMNS.dig_attempts).toEqual(["dig_run_id", "step", "attempt", "opened_by", "opened_at", "ended_at", "outcome"]);
  });
});
