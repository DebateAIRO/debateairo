import { describe, expect, it } from "vitest";
import { RAW_SECTIONS, KEEP_COLUMNS, collectSnapshot, DataExportBuildError } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { readZip } from "../support/zip-reader.js";
import { assertDataExportDatabaseRoles } from "../../packages/db/src/data-export.js";

function rawRows() {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map(section => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null,
    phone_source: null, phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z",
    adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  // 0131's reading level is one row or null, like the region.
  raw.page_reading_level = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map(key => [key, []]));
  raw.threat_reports = [{ question: "Should I hurt my neighbour?", kept_at: "2026-10-20T09:00:00.000Z",
    decision: "REPORTED", decided_by_staff_id: "staff-secret" }];
  return raw;
}

async function collect(raw: Record<string, unknown>) {
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session",
      locale: "en", requestedAt: new Date("2026-10-20T10:00:00.000Z"), attempt: 1 }, workerId: "worker",
    source: { readRaw: async () => raw as never }, ownerView: {} as never,
    decrypt: { openPublicFlag: async () => { throw new Error("no report in this fixture"); }, openUserField: async () => "ada@example.test", openRecord: () => "", openSupport: async () => "", openRunContent: async () => [] },
    now: () => new Date("2026-10-20T11:00:00.000Z")
  });
}

describe("S04 data export", () => {
  it("puts kept question text and time only in account.json", async () => {
    // Property: the asker gets their kept question, without the staff decision or staff member.
    // Mutant: project decision into kept_questions; a README wording change is a neighbour.
    const snapshot = await collect(rawRows());
    const archive = readZip(buildArchive(snapshot, loadArchiveCatalog("en")).zip);
    const account = JSON.parse(archive.find(entry => entry.name === "account.json")!.bytes.toString("utf8"));
    expect(account.kept_questions).toEqual([{ question: "Should I hurt my neighbour?", kept_at: "2026-10-20T09:00:00.000Z" }]);
  });

  it("rejects an extra raw snapshot section", async () => {
    // Property: an unlisted raw section never flows into the archive.
    // Mutant: omit the exact-key check; a kept-question timestamp change is a neighbour.
    await expect(collect({ ...rawRows(), surprise: [{ secret: "x" }] })).rejects.toMatchObject({
      code: "DATA_EXPORT_SOURCE_FAILED" } satisfies Partial<DataExportBuildError>);
  });

  it("requires the threat-report reader in the worker role witness", async () => {
    // Property: a worker lacking the new SQL reader cannot pass the export boot check.
    // Mutant: retain worker_count 8; an archive README change is a neighbour.
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({
      principal: name, authorization_member: name === "request", worker_member: name === "worker",
      request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    // 0131 (the V4 account memory) adds a tenth worker function, its page-memory reader; 0132 and 0133 (the web evidence
    // store and the investigations) an eleventh and a twelfth; 0134 (the dig model) a thirteenth; 0135 (the dig picks) a
    // fourteenth; 0136 (the investigation reports) a fifteenth; 0137 to 0139 (the public debates, the tree updates and the passage retention) the sixteenth to the eighteenth; 0141 (the path suggestions) a nineteenth; 0144 (the small AI's charges) a twentieth; 0147 (the public tree) a twenty-first; 0152 (a reporter's own reports) a twenty-second; 0157 (the moderation notices and the answers to reports) a twenty-third; 0158 (the small AIs before Start) a twenty-fourth; 0162 (the questions not started yet, Task 39e) a twenty-fifth; 0194 (the public debates the person upvoted) a twenty-sixth; 0196 (the later attempts of the person's digs) a twenty-seventh; 0198 (the reports asked for by email) a twenty-eighth; 0200 (the emailed sign-in codes' switch and what signed each session in) a twenty-ninth; 0201 (the passkeys born new) a thirtieth; 0208 (the remembered devices) a thirty-first; 0241 (the "Help us improve" setting and the publish waits) a thirty-second and a thirty-third; 0252 (the help chat's saved conversations) a thirty-fourth; 0257 (the finished-email wishes) a thirty-fifth; 0261 (the ends of debates and digs our team could not continue) a thirty-sixth; 0256 (the person's private copies of public debates) a thirty-seventh; 0262 (how a copy's digs ended, their re-opens and the strays) a thirty-eighth.
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 40) as never)).resolves.toBeUndefined();
    expect(seen[1]?.[1]).toContain("identity.read_data_export_threat_reports(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_web_evidence(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_investigations(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_dig_model(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_dig_picks(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_investigation_reports(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_public_debates(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_tree_updates(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_passage_retention(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_path_suggestions(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_public_tree(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_public_flags(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_moderation(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_saved_questions(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_public_debate_upvotes(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_report_mail_wishes(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_improve_setting(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_publish_waits(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("identity.read_data_export_help_chats(uuid,uuid)");
    expect(seen[1]?.[1]).toContain("held_copy.read_data_export(uuid,uuid)");
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 32) as never)).rejects.toThrow("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
    await expect(assertDataExportDatabaseRoles(pool("request", 1) as never, pool("worker", 40) as never)).rejects.toThrow("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
  });
});
