import { describe, expect, it, vi } from "vitest";
import { RAW_SECTIONS, KEEP_COLUMNS, collectSnapshot } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { renderReadme } from "../../apps/api/src/data-export/readme.js";
import { readZip } from "../support/zip-reader.js";
import { assertDataExportDatabaseRoles, PostgresDataExportSource } from "../../packages/db/src/data-export.js";

/**
 * V4 account memory (owner rulings N7 and N11, migration 0131): the person's data export carries the reading level, the
 * debate visits and the dig links in account.json, under the archive's own names (a debate is a "reference", as in
 * debates.json; never a raw run_id key), with only the columns listed here.
 */
const PARENT = "11111111-1111-4111-8111-111111111111";
const CHILD = "22222222-2222-4222-8222-222222222222";

function rawRows() {
  const raw: Record<string, unknown> = Object.fromEntries(RAW_SECTIONS.map(section => [section, []]));
  raw.user = { pseudonym: "Ada", email_ciphertext: {}, recovery_email_ciphertext: null, phone_ciphertext: null,
    phone_source: null, phone_verification_status: null, state: "active", created_at: "2026-01-01T00:00:00.000Z",
    adult_affirmed_at: "2026-01-01T00:00:00.000Z" };
  raw.registration_region = null;
  raw.recovery_codes = null;
  raw.billing = Object.fromEntries(Object.keys(KEEP_COLUMNS.billing).map(key => [key, []]));
  raw.page_reading_level = { reading_level: "expert", updated_at: "2026-10-29T10:00:00.123456+02:00", owner_ref: "secret-owner" };
  raw.debate_visits = [{ run_id: PARENT, seen_at: "2026-10-29T08:00:00+00:00", owner_ref: "secret-owner",
    items: [{ item: `dig:${CHILD}`, word: "DONE" }, { item: "point:n-1", word: "SURE" }] }];
  raw.dig_links = [{ parent_run_id: PARENT, child_run_id: CHILD, places: ["w"], mode: "thorough", created_at: "2026-10-29T08:30:00+00:00", owner_ref: "secret-owner" }];
  // Both runs are the person's own (listed as deleted, so no owner read is needed): a dig link may name its parent only then.
  const ownRun = (run_id: string) => ({ run_id, as_of: "2026-10-29T08:00:00+00:00", composition_budget_tier: "STANDARD", depth_params: {}, plan_tier: "BASIC", role_rotation: null });
  raw.runs = [ownRun(PARENT), ownRun(CHILD)];
  raw.erasure_tombstones = [{ run_id: PARENT, completed_at: "2026-10-30T00:00:00+00:00" }, { run_id: CHILD, completed_at: "2026-10-30T00:00:00+00:00" }];
  return raw;
}

/** No report in the ordinary fixture: opening one would be a fault. */
const NO_REPORT = async (): Promise<unknown> => { throw new Error("no report in this fixture"); };

async function collect(raw: Record<string, unknown>, openPublicFlag: (publicationRef: string, runId: string, envelope: unknown) => Promise<unknown> = NO_REPORT) {
  return collectSnapshot({
    claim: { exportId: "export", userId: "user", ownerRef: "owner", sessionId: "session",
      locale: "en", requestedAt: new Date("2026-10-29T10:00:00.000Z"), attempt: 1 }, workerId: "worker",
    source: { readRaw: async () => raw as never }, ownerView: { resolveRunRef: async (run: string) => run } as never,
    decrypt: { openPublicFlag, openUserField: async () => "ada@example.test", openRecord: () => "", openSupport: async () => "", openRunContent: async () => [] },
    now: () => new Date("2026-10-29T11:00:00.000Z")
  });
}

describe("V4 account memory in the data export", () => {
  it("puts the level, the visits and the dig links in account.json, with archive names and UTC times only", async () => {
    const snapshot = await collect(rawRows());
    const archive = readZip(buildArchive(snapshot, loadArchiveCatalog("en")).zip);
    const account = JSON.parse(archive.find(entry => entry.name === "account.json")!.bytes.toString("utf8"));
    // UTC, keeping PostgreSQL's microseconds as the archive does for every time.
    expect(account.reading_level).toEqual({ reading_level: "expert", updated_at: "2026-10-29T08:00:00.123456Z" });
    expect(account.debate_visits).toEqual([{ debate_reference: PARENT, seen_at: "2026-10-29T08:00:00.000Z",
      items: [{ item: `dig:${CHILD}`, word: "DONE" }, { item: "point:n-1", word: "SURE" }] }]);
    expect(account.dig_links).toEqual([{ debate_reference: CHILD, dug_from_reference: PARENT, places: ["w"], mode: "thorough",
      created_at: "2026-10-29T08:30:00.000Z" }]);
    const text = archive.find(entry => entry.name === "account.json")!.bytes.toString("utf8");
    expect(text).not.toContain("secret-owner");
    expect(text).not.toContain('"run_id"');
  });

  it("never names another person's run a dig was dug from: says so, with the public debate a contribution names", async () => {
    const raw = rawRows();
    const theirs = "99999999-9999-4999-8999-999999999999", publicRef = "88888888-8888-4888-8888-888888888888";
    raw.dig_links = [{ parent_run_id: theirs, child_run_id: CHILD, places: ["p"], mode: "quick", created_at: "2026-10-29T09:00:00+00:00" }];
    raw.public_debates = { public_contributions: [{ dig_run_id: CHILD, publication_ref: publicRef, root_run_id: theirs, parent_run_id: theirs,
      position_ref: "p", contributed_at: "2026-10-29T09:00:00+00:00", outcome: "ALLOWED", checked_at: "2026-10-29T09:05:00+00:00" }],
      free_public_asks: [], public_reports: [] };
    const snapshot = await collect(raw);
    expect(snapshot.account.dig_links).toEqual([{ debate_reference: CHILD, dug_from_reference: null, dug_from_a_debate_not_yours: true,
      public_debate_reference: publicRef, places: ["p"], mode: "quick", created_at: "2026-10-29T09:00:00.000Z" }]);
    expect(JSON.stringify(snapshot)).not.toContain(theirs);
    // With no contribution naming a public debate, it says only that the debate is not theirs.
    raw.public_debates = [];
    expect((await collect(raw)).account.dig_links[0]).toMatchObject({ dug_from_reference: null, dug_from_a_debate_not_yours: true, public_debate_reference: null });
  });

  it("decision 31: when step 2's small AI read the question is there, the time only, never the cost or the person's key", async () => {
    const raw = rawRows();
    raw.ask_clarify_calls = [{ recorded_at: "2026-10-29T08:00:00+00:00", charge_micros: 40, owner_ref: "secret-owner" }];
    const snapshot = await collect(raw);
    expect(snapshot.account.question_readings).toEqual([{ recorded_at: "2026-10-29T08:00:00.000Z" }]);
  });

  describe("the reports the person made (0152)", () => {
    const PUBLICATION = "33333333-3333-4333-8333-333333333333";
    const RUN_BEHIND_IT = "44444444-4444-4444-8444-444444444444";
    const SEALED = { ciphertext: "SEALED-WORDS", key_ref: "SEALED-KEY" };
    const report = (changes: Record<string, unknown> = {}) => ({ publication_ref: PUBLICATION, run_id: RUN_BEHIND_IT, created_at: "2026-10-29T10:30:00+02:00",
      state: "QUEUED", dismissed_at: "2026-10-30T08:00:00+00:00", content: SEALED, ...changes });
    const accountOf = async (raw: Record<string, unknown>, open: (publicationRef: string, runId: string, envelope: unknown) => Promise<unknown>) =>
      readZip(buildArchive(await collect(raw, open), loadArchiveCatalog("en")).zip).find(entry => entry.name === "account.json")!.bytes.toString("utf8");

    it("projects a report under the archive's names, opens its words under the debate's key, and shows no run id and no ciphertext", async () => {
      const raw = rawRows();
      raw.public_flags = [report()];
      const open = vi.fn(async () => ({ where: "The second paragraph.", claim: "This line gives a home address.", verdict: "AGREE", reason: "SECRET-REASON" }));
      const text = await accountOf(raw, open);
      expect(open.mock.calls).toEqual([[PUBLICATION, RUN_BEHIND_IT, SEALED]]);
      expect(JSON.parse(text).reports_you_made).toEqual([{ debate_reference: PUBLICATION, made_at: "2026-10-29T08:30:00.000Z", outcome: "QUEUED",
        closed_at: "2026-10-30T08:00:00.000Z", where: "The second paragraph.", what_you_wrote: "This line gives a home address.", closed_as: null, emails: [] }]);
      for (const absent of ["run_id", RUN_BEHIND_IT, "SEALED-WORDS", "SEALED-KEY", "ciphertext", "SECRET-REASON", "AGREE"]) expect(text, absent).not.toContain(absent);
    });

    it("a report still open has no closing time", async () => {
      const raw = rawRows();
      raw.public_flags = [report({ state: "CHECKING", dismissed_at: null })];
      const snapshot = await collect(raw, async () => ({ where: "w", claim: "c" }));
      expect(snapshot.account.reports_you_made).toMatchObject([{ outcome: "CHECKING", closed_at: null, where: "w", what_you_wrote: "c" }]);
    });

    it("a report whose words are gone keeps its record, with null words, and opens nothing", async () => {
      const raw = rawRows();
      raw.public_flags = [report({ content: null })];
      const open = vi.fn(NO_REPORT);
      const snapshot = await collect(raw, open);
      expect(open).not.toHaveBeenCalled();
      expect(snapshot.account.reports_you_made).toEqual([{ debate_reference: PUBLICATION, made_at: "2026-10-29T08:30:00.000Z", outcome: "QUEUED",
        closed_at: "2026-10-30T08:00:00.000Z", where: null, what_you_wrote: null, closed_as: null, emails: [] }]);
    });

    it("0157 (D4): a report shows how a person closed it and which emails told you, matched by debate and time; nothing of the person who closed it", async () => {
      const raw = rawRows();
      raw.public_flags = [report()];
      raw.moderation = { statements: [], earlier_notices: [], report_answers: [{ publication_ref: PUBLICATION, created_at: "2026-10-29T08:30:00+00:00", closed_as: "NO_BREACH",
        emails: [{ kind: "RECEIPT", emailed_at: "2026-10-29T08:31:00+00:00" }, { kind: "NO_BREACH", emailed_at: null }], actor_staff_id: "SECRET-STAFF" }] };
      const text = await accountOf(raw, async () => ({ where: "w", claim: "c" }));
      expect(JSON.parse(text).reports_you_made[0]).toMatchObject({ closed_as: "NO_BREACH", emails: [{ kind: "RECEIPT", emailed_at: "2026-10-29T08:31:00.000Z" }, { kind: "NO_BREACH", emailed_at: null }] });
      expect(text).not.toContain("SECRET-STAFF");
    });

    it("0157 (D1), 0172 (M7): each statement of reasons in full, with the law an illegal ground names, its facts and quote opened under the debate's key; 0156's earlier notices; no run id, no ciphertext", async () => {
      const raw = rawRows();
      const FACTS = { ciphertext: "SEALED-FACTS" }, QUOTE = { ciphertext: "SEALED-QUOTE" };
      raw.moderation = { report_answers: [], earlier_notices: [{ kind: "DEBATE_HIDDEN", publication_ref: PUBLICATION, happened_at: "2026-11-02T08:00:00+00:00", emailed_at: "2026-11-02T08:01:00+00:00" }],
        statements: [{ statement_id: "s-1", kind: "CONTRIBUTION_REMOVED", publication_ref: PUBLICATION, run_id: RUN_BEHIND_IT, happened_at: "2026-11-05T08:00:00+00:00", piece_kind: "DIG",
          places: [], ground: { recorded: true, interim: false, grounds: ["ILLEGAL"], suspected: [], sources: ["AUTHORITY_ORDER"], automated_detection: false, automated_decision: false, law: "Legea nr. 8/1996, art. 139" },
          hidden_now: false, facts: [FACTS], facts_deleted: false, quote: QUOTE, emailed_at: "2026-11-05T08:01:00+00:00" }] };
      const open = vi.fn(async (_ref: string, _run: string, envelope: unknown) => envelope === FACTS ? { facts: "It names a home address." } : { quote: "the words found" });
      const account = JSON.parse(await accountOf(raw, open));
      expect(open.mock.calls.map(([ref, run]) => [ref, run])).toEqual([[PUBLICATION, RUN_BEHIND_IT], [PUBLICATION, RUN_BEHIND_IT]]);
      expect(account.moderation_notices).toEqual([{ kind: "CONTRIBUTION_REMOVED", debate_reference: PUBLICATION, happened_at: "2026-11-05T08:00:00.000Z", piece_kind: "DIG",
        ground: { recorded: true, interim: false, grounds: ["ILLEGAL"], suspected: [], sources: ["AUTHORITY_ORDER"], automated_detection: false, automated_decision: false, law: "Legea nr. 8/1996, art. 139" },
        places: [], facts: ["It names a home address."], facts_deleted: false, quote: "the words found", emailed_at: "2026-11-05T08:01:00.000Z" }]);
      expect(account.earlier_moderation_notices).toEqual([{ kind: "DEBATE_HIDDEN", debate_reference: PUBLICATION, happened_at: "2026-11-02T08:00:00.000Z", emailed_at: "2026-11-02T08:01:00.000Z" }]);
      for (const absent of [RUN_BEHIND_IT, "SEALED-FACTS", "SEALED-QUOTE", "ciphertext", "s-1"]) expect(JSON.stringify(account), absent).not.toContain(absent);
    });

    it("words that cannot be opened fail the export rather than leave the report out", async () => {
      const raw = rawRows();
      raw.public_flags = [report({ content: null }), report()];
      await expect(collect(raw, async () => { throw new Error("key gone"); })).rejects.toMatchObject({ code: "DATA_EXPORT_DECRYPT_FAILED" });
    });

    it("refuses a raw source that lacks the section", async () => {
      const raw = rawRows();
      delete raw.public_flags;
      await expect(collect(raw)).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
    });
  });

  it("reads an account with nothing saved as no level and empty lists", async () => {
    const raw = rawRows();
    raw.page_reading_level = null;
    raw.debate_visits = [];
    raw.dig_links = [];
    const snapshot = await collect(raw);
    expect(snapshot.account.reading_level).toBeNull();
    expect(snapshot.account.debate_visits).toEqual([]);
    expect(snapshot.account.dig_links).toEqual([]);
  });

  it("refuses a raw source that lacks one of the three sections", async () => {
    const raw = rawRows();
    delete raw.dig_links;
    await expect(collect(raw)).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
  });

  it("reads the three sections through 0131's reader, beside the snapshot and the kept questions", async () => {
    const seen: string[] = [];
    const pool = { query: async (sql: string) => {
      seen.push(sql);
      return { rows: [{ snapshot: { user: {} }, threat_reports: [], page_memory: { page_reading_level: null, debate_visits: [], dig_links: [] } }] };
    } };
    const raw = await new PostgresDataExportSource(pool as never).readRaw("export", "worker");
    expect(seen[0]).toContain("identity.read_data_export_page_memory($1,$2) page_memory");
    expect(raw).toMatchObject({ threat_reports: [], page_reading_level: null, debate_visits: [], dig_links: [] });
  });

  // Ten with 0131; twelve since the Perplexity plan's 0132 and 0133 added their two readers; thirteen with 0134's;
  // fourteen with 0135's; fifteen with 0136's; eighteen with 0137 to 0139's (three readers); nineteen with 0141's; twenty-one with 0144's and 0147's; twenty-two with 0152's; twenty-three with 0157's;
  // twenty-four with 0158's; twenty-five with 0162's (Task 39e); twenty-six with 0194's; twenty-seven with 0196's; twenty-eight with 0198's; twenty-nine with 0200's; thirty with 0201's; thirty-one with 0208's; thirty-three with 0241's two; thirty-four with 0252's; thirty-five with 0256's.
  it("requires the page memory reader in the worker role witness (twenty-eight functions)", async () => {
    const seen: unknown[][] = [];
    const principal = (name: string, workerCount: number) => ({
      principal: name, authorization_member: name === "request", worker_member: name === "worker",
      request_count: name === "request" ? 4 : 0, worker_count: workerCount, privileged: false });
    const pool = (name: string, workerCount: number) => ({ query: async (_sql: string, params: unknown[]) => {
      seen.push(params); return { rows: [principal(name, workerCount)] }; } });
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 35) as never)).resolves.toBeUndefined();
    expect(seen[1]?.[1]).toContain("identity.read_data_export_page_memory(uuid,uuid)");
    await expect(assertDataExportDatabaseRoles(pool("request", 0) as never, pool("worker", 29) as never)).rejects.toThrow("DATA_EXPORT_DATABASE_ROLE_MUST_BE_ISOLATED");
  });

  it("names the new account records in the README", () => {
    expect(renderReadme()).toContain(
      // 0132/0133 (the Perplexity plan) append the investigations and the reserve events to the same line.
      "account.json — account, channels, region, age checks, erasure requests, any questions an earlier question check kept for staff review, reading level, debate visits, dig links, "
        + "investigations and reserve events, and when an AI read your question before a debate, when the AIs before Start ran for you and which kind each was, the reports you made with the Report button with how each was closed and which emails we sent you about it, and your moderation notices: each statement of reasons in full, and the earlier notices we emailed.");
  });
});
