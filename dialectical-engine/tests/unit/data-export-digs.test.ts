/**
 * The data export lists each dig under the debate it was dug from (a dig of a dig under its dig), never as a debate of its own;
 * the digs on someone else's public debate and the digs whose debate is gone in their own named groups; and beside each dig the
 * records the account keeps of it (apps/api/src/data-export/digs.ts). raw-digs.json lays these over raw-a.json:
 *   run-root      a debate of the person's, later published; dig-1 is dug from it, dig-2 from dig-1, and pub-own is the person's
 *                 own dig on their own public debate.
 *   pub-allowed   a dig on someone else's public debate, allowed; pub-refused, one the check refused (its records do not open).
 *   deleted-root  a deleted debate; dig-orphan was dug from it (only its picks still say so).
 *   dig-lost      dug from a debate the account no longer has at all.
 *   run-unlisted  records of a run that is not among the listed debates.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectSnapshot, type RawExportRows, type RunContentItem } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { readZip } from "../support/zip-reader.js";
import type { DebateEntry } from "../../apps/api/src/data-export/types.js";

const rawA = JSON.parse(readFileSync(new URL("../fixtures/data-export/raw-a.json", import.meta.url), "utf8"));
const rawDigs = JSON.parse(readFileSync(new URL("../fixtures/data-export/raw-digs.json", import.meta.url), "utf8"));
const claim = { exportId: "export-1", userId: "user-1", ownerRef: "owner-1", sessionId: "session-1", locale: "en",
  requestedAt: new Date("2026-10-10T00:00:00.000Z"), attempt: 1 };

function harness() {
  const raw = { ...structuredClone(rawA), ...structuredClone(rawDigs) } as Record<string, any>;
  const ownerView = {
    // dig-2's key is gone: its records stay listed, without their text.
    runKeyPresent: vi.fn(async (run: string) => run !== "dig-2"),
    runRemovedByCheck: vi.fn(async () => false),
    readSynthesisChecks: vi.fn(async () => []),
    readPublicationReviews: vi.fn(async () => []),
    readRun: vi.fn(async (_owner: string, run: string) => ({ run_ref: run, question_line: `Q:${run}`, state: "SETTLED", terminal_reason: null, hold_until: null })),
    readRunAnswer: vi.fn(async () => null),
    readAnswer: vi.fn(), readInspection: vi.fn(), readLedgerDigest: vi.fn(), readStory: vi.fn(), readDisclosure: vi.fn(), readNode: vi.fn(),
    resolveRunRef: vi.fn(async (run: string) => run),
  };
  const decrypt = {
    openPublicFlag: vi.fn(async () => { throw new Error("no report in this fixture"); }),
    openUserField: vi.fn(async (_user: string, field: string) => `PLAIN:${field}`),
    openRecord: vi.fn(() => "PLAIN:record"),
    openSupport: vi.fn(async () => "PLAIN:support"),
    // pub-refused's records do not open: the export lists them without text and still succeeds.
    openRunContent: vi.fn(async (run: string, items: readonly RunContentItem[]): Promise<readonly unknown[] | null> => {
      if (run === "pub-refused") throw new Error("does not open");
      return items.map((item) => ({ opened: `${item.carrier}|${item.primaryKey}` }));
    }),
  };
  const collect = () => collectSnapshot({ claim, workerId: "worker-1", source: { readRaw: async () => raw as unknown as RawExportRows },
    ownerView: ownerView as never, decrypt, now: () => new Date("2026-10-10T01:00:00.000Z") });
  return { raw, ownerView, decrypt, collect };
}

const refs = (list: readonly DebateEntry[] | undefined) => (list ?? []).map((entry) => entry.reference);
const opened = (carrier: string, key: string) => ({ opened: `${carrier}|${key}` });

describe("data export: digs under their debate", () => {
  it("lists each dig under the debate it was dug from, a dig of a dig under its dig, and never among the debates", async () => {
    const { debates } = await harness().collect();
    expect(refs(debates.debates)).toEqual(["run-root", "deleted-root"]);
    const root = debates.debates[0]!;
    expect(refs(root.digs)).toEqual(["dig-1", "pub-own"]);
    expect(refs(root.digs![0]!.digs)).toEqual(["dig-2"]);
    expect(root.digs![0]!.digs![0]!.digs).toBeUndefined();
    // The dig's own content moves, it is not lost: the same question and run as a debate's.
    expect(root.digs![0]).toMatchObject({ reference: "dig-1", content_status: "READABLE", question: "Q:dig-1", created_at: "2026-10-02T00:00:00.000Z" });
    expect(root).not.toHaveProperty("dig");
    // A deleted debate stays listed without content.
    expect(debates.debates[1]).toMatchObject({ reference: "deleted-root", content_status: "UNRECOVERABLE", deleted_at: "2026-10-07T00:00:00.000Z" });
    expect(debates.debates[1]).not.toHaveProperty("question");
  });

  it("says what each dig is: where it was dug from, its level, places, mode, picks, material, rewrites and updates", async () => {
    const { debates } = await harness().collect();
    const dig1 = debates.debates[0]!.digs![0]!;
    expect(dig1.dig).toEqual({
      dug_from_reference: "run-root", public_debate_reference: null, level: 1, places: ["path:p1"], mode: "QUICK",
      dug_at: "2026-10-02T00:00:00.000Z", picked_on_path: "path:p1", picked_at: "2026-10-02T00:00:00.000Z",
      picks: [{ pick_no: 1, kind: "OWN", suggestion_id: null, place: "path:p1", author: "PERSON", content: opened("identity.dig_pick", "1") }],
      material_given: [{ work_item_id: "w-1", recorded_at: "2026-10-02T00:30:00.000Z", content: opened("identity.path_rewrite_input", "dig-1") }],
      path_rewrites: [{ position_ref: "path:p1", path_seq: 1, attempt: 1, taken_at: "2026-10-02T01:00:00.000Z", state: "READY",
        parent_answer_version: 1, failure_code: null, fate_before: "OPEN", fate_after: "SETTLED", verdict_outcome: "CHANGED", verdict_scope: "PATH",
        recorded_at: "2026-10-02T02:00:00.000Z", content: opened("identity.path_rewrite", "rw-1") }],
      path_updates: [{ position_ref: "path:root", kind: "CLIMB", climb_step: 1, cause_kind: "PATH_REWRITE", taken_at: "2026-10-02T03:00:00.000Z",
        outcome: "READY", failure_code: null, changed: true, fate_before: "OPEN", fate_after: "OPEN", recorded_at: "2026-10-02T04:00:00.000Z",
        content: opened("identity.path_update", "pu-2"), on_debate_reference: "run-root" }],
      public_contribution: null, public_material_given: [], public_answer_updates: [],
    });
    expect(dig1.records_content_status).toBe("READABLE");
    expect(debates.debates[0]!.digs![0]!.digs![0]!.dig).toMatchObject({ dug_from_reference: "dig-1", level: 2, places: ["path:d1"], mode: "THOROUGH" });
  });

  it("lists on the debate the main answer's versions its digs caused, its purpose lines, pauses, web plans and Free publication", async () => {
    const root = (await harness().collect()).debates.debates[0]!;
    expect(root.main_answer_updates).toEqual([{ answer_seq: 1, trigger_kind: "PATH_UPDATE", outcome: "READY", failure_code: null,
      recorded_at: "2026-10-02T05:00:00.000Z", content: opened("identity.main_answer_update", "ma-1"), made_by_dig_reference: "dig-1" }]);
    expect(root.purpose_lines).toEqual([{ recorded_at: "2026-10-01T00:00:01.000Z", content: opened("identity.run_purpose_lines", "run-root") }]);
    expect(root.pauses).toEqual([{ event_no: 1, kind: "PAUSED", reason: "MONTH_LIMIT", resumable_at: "2026-11-01T00:00:00.000Z", planned_calls: 11,
      planned_searches: 0, recorded_at: "2026-10-01T05:00:00.000Z" }]);
    expect(root.web_plans).toEqual([{ path_ref: "path:p2", status: "NO_SEARCH_PLANNED", searches_to_send: 0, decided_at: "2026-10-01T01:00:00.000Z",
      content: opened("identity.web_plan_path", "path:p2") }]);
    expect(root.free_plan_publication).toEqual([{ notice_at: "2026-10-03T00:00:00.000Z", outcome: "PUBLISHED", public_debate_reference: "pub-ref-own",
      decided_at: "2026-10-03T12:00:00.000Z" }]);
    expect(root.records_content_status).toBe("READABLE");
  });

  it("puts the person's own dig on their own public debate under it, with the contribution", async () => {
    const pubOwn = (await harness().collect()).debates.debates[0]!.digs![1]!;
    expect(pubOwn.dig).toMatchObject({ dug_from_reference: "run-root", public_debate_reference: "pub-ref-own",
      public_contribution: { public_debate_reference: "pub-ref-own", position_ref: "path:p3", contributed_at: "2026-10-04T00:00:00.000Z",
        outcome: "ALLOWED", checked_at: "2026-10-04T00:05:00.000Z" } });
  });

  it("groups the digs on someone else's public debate by its public reference, allowed and refused, never naming that person's debate", async () => {
    const { debates } = await harness().collect();
    expect(debates.digs_on_public_debates.map((group) => [group.public_debate_reference, refs(group.digs)])).toEqual([["pub-ref-1", ["pub-allowed", "pub-refused"]]]);
    const [allowed, refused] = debates.digs_on_public_debates[0]!.digs;
    expect(allowed!.dig).toMatchObject({ dug_from_reference: null, public_debate_reference: "pub-ref-1",
      public_contribution: { public_debate_reference: "pub-ref-1", position_ref: "path:x", outcome: "ALLOWED" },
      public_material_given: [{ recorded_at: "2026-10-05T00:01:00.000Z", content: opened("identity.public_dig_input", "pub-allowed") }],
      path_updates: [{ kind: "PUBLIC_DIG", content: opened("identity.path_update", "pu-1"), on_debate_reference: null }] });
    expect(refused!.dig?.public_contribution).toMatchObject({ outcome: "REFUSED", checked_at: "2026-10-06T00:05:00.000Z" });
    const text = JSON.stringify(debates);
    expect(text).not.toContain("other-root");
    expect(text).not.toContain("other-dig");
  });

  it("lists a dig whose records do not open without their text, and the export still succeeds", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const refused = (await harness().collect()).debates.digs_on_public_debates[0]!.digs[1]!;
      expect(refused.records_content_status).toBe("UNREADABLE");
      expect(refused.dig?.public_answer_updates).toEqual([{ answer_seq: 1, outcome: "FAILED", recorded_at: "2026-10-06T00:02:00.000Z", content: null }]);
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([JSON.stringify({ event: "api.data_export.dig_records_unreadable" })]);
    } finally { errors.mockRestore(); }
  });

  it("lists a dig whose key is gone with its records and no text, and opens nothing under that key", async () => {
    const h = harness();
    const dig2 = (await h.collect()).debates.debates[0]!.digs![0]!.digs![0]!;
    expect(dig2.records_content_status).toBe("UNRECOVERABLE");
    expect(dig2.dig?.path_rewrites).toEqual([expect.objectContaining({ state: "READY", content: null })]);
    expect(h.decrypt.openRunContent.mock.calls.map(([run]) => run)).not.toContain("dig-2");
    expect(h.decrypt.openRunContent.mock.calls.find(([run]) => run === "dig-1")?.[1]).toEqual([
      { carrier: "identity.path_rewrite", primaryKey: "rw-1", envelope: { sealed: "rw-1" } },
      { carrier: "identity.dig_pick", primaryKey: "1", envelope: { sealed: "pick" } },
      { carrier: "identity.path_rewrite_input", primaryKey: "dig-1", envelope: { sealed: "input" } },
      { carrier: "identity.path_update", primaryKey: "pu-2", envelope: { sealed: "climb" } },
    ]);
  });

  it("groups the digs whose debate is gone: deleted (still listed without content) or no longer found", async () => {
    const { debates } = await harness().collect();
    expect(debates.digs_whose_debate_is_gone.map(({ digs, ...group }) => ({ ...group, digs: refs(digs) }))).toEqual([
      { debate_reference: "deleted-root", debate_status: "DELETED", deleted_at: "2026-10-07T00:00:00.000Z", digs: ["dig-orphan"] },
      { debate_reference: "run-gone", debate_status: "NOT_FOUND", deleted_at: null, digs: ["dig-lost"] },
    ]);
    // The dig itself is readable and keeps its own content; only its debate is gone.
    expect(debates.digs_whose_debate_is_gone[0]!.digs[0]).toMatchObject({ content_status: "READABLE", question: "Q:dig-orphan",
      dig: { dug_from_reference: "deleted-root", picked_on_path: "path:o1" } });
  });

  it("keeps the records of a debate that is not listed, and the public reports asked for and written", async () => {
    const { debates } = await harness().collect();
    expect(debates.records_of_debates_not_listed).toEqual([{ debate_reference: "run-unlisted", pauses: [{ event_no: 1, kind: "PAUSED",
      reason: "MONTH_LIMIT", resumable_at: "2026-11-01T00:00:00.000Z", planned_calls: 22, planned_searches: 0, recorded_at: "2026-10-01T06:00:00.000Z" }] }]);
    expect(debates.public_report_requests).toEqual([{ investigation_id: "inv-1", report_version: 1, requested_at: "2026-10-08T00:00:00.000Z" }]);
    expect(debates.public_reports_written).toEqual([{ public_debate_reference: "pub-ref-1", report_version: 2, requested_at: "2026-10-09T00:00:00.000Z", outcome: "WRITTEN" }]);
  });

  it("leaves out the AIs' lineage, rounds, internal references, run ids and the pseudonym the readers return", async () => {
    const text = JSON.stringify((await harness().collect()).debates);
    for (const left of ["MARK-LINEAGE", "MARK-ARTIFACT", "MARK-PSEUDONYM", "\"rounds\"", "\"rewrite_id\"", "\"update_id\"", "\"trigger_id\"",
      "\"cause_id\"", "\"run_id\"", "\"parent_run_id\"", "\"dig_run_id\"", "\"root_run_id\"", "\"publication_ref\""]) {
      expect(text, left).not.toContain(left);
    }
  });

  it("builds the archive from it: the safe-key check passes and debates.json carries the same groups", async () => {
    const snapshot = await harness().collect();
    // raw-a.json's support message carries a column the archive's key check refuses; it has nothing to do with digs.
    const files = readZip(buildArchive({ ...snapshot, support: { sessions: [], cases: [] } }, loadArchiveCatalog("en"), "https://site.example.test").zip);
    const debatesJson = JSON.parse(files.find((file) => file.name === "debates.json")!.bytes.toString("utf8"));
    expect(debatesJson.debates).toEqual(JSON.parse(JSON.stringify(snapshot.debates.debates)));
    expect(debatesJson.digs_on_public_debates[0].public_debate_reference).toBe("pub-ref-1");
    const html = files.find((file) => file.name === "your-data.html")!.bytes.toString("utf8");
    expect(html).toContain("Made on the public debate at https://site.example.test/public/debate/pub-ref-1");
    expect(html).toContain("Digs whose debate no longer exists");
    expect(html.indexOf("<h3>Q:dig-1</h3>")).toBeGreaterThan(html.indexOf("<h3>Q:run-root</h3>"));
    expect(html.indexOf("<h3>Q:run-root</h3>")).toBeGreaterThan(-1);
  });

  it("reads a fixture from before the readers (each an empty list) as no dig records, and refuses a reader that lacks a member", async () => {
    const before = harness();
    for (const section of ["dig_model", "dig_picks", "public_debates", "public_tree", "tree_updates"]) before.raw[section] = [];
    const { debates } = await before.collect();
    // The account's dig links and investigations still place the digs.
    expect(refs(debates.debates[0]!.digs)).toEqual(["dig-1"]);
    const broken = harness();
    delete broken.raw.tree_updates.purpose_lines;
    await expect(broken.collect()).rejects.toMatchObject({ code: "DATA_EXPORT_SOURCE_FAILED" });
  });
});
