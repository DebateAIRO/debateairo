/**
 * The data export lists each dig under the debate it was dug from (a dig of a dig under its dig), never as a debate of its own;
 * the digs on someone else's public debate and the digs whose debate is gone in their own named groups; and beside each dig the
 * records the account keeps of it (apps/api/src/data-export/digs.ts). raw-digs.json lays these over raw-a.json:
 *   run-root      a debate of the person's, later published; dig-1 is dug from it, dig-2 from dig-1, and pub-own is the person's
 *                 own dig on their own public debate.
 *   pub-allowed   a dig on someone else's public debate, allowed; pub-refused, one the check refused (one of its records does
 *                 not open, the other does).
 *   deleted-root  a deleted debate; dig-orphan was dug from it (only its picks still say so); pub-after-deleted, the person's
 *                 own public dig on deleted-root (its contribution names pub-ref-2 and has no check result).
 *   pub-own-via-other  the person's own public dig on their public debate run-root, dug from another person's dig there.
 *   dig-lost      dug from run-gone, which is not the person's run, and no contribution names a public debate.
 *   stranger-dig  another person's run, a member of the person's investigation.
 *   run-unlisted  records of a run that is not among the listed debates.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectSnapshot, type RawExportRows, type RunContentItem, type RunRecordOpened } from "../../apps/api/src/data-export/snapshot.js";
import { buildArchive } from "../../apps/api/src/data-export/archive.js";
import { loadArchiveCatalog } from "../../apps/api/src/data-export/archive-catalog.js";
import { SETTLED_ITEMS_FIXTURE, SETTLES_FIXTURE, SETTLES_MEMBERS } from "../support/branchesFixture.js";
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
    readExportableVersions: vi.fn(async (_owner: string, _run: string): Promise<ReadonlySet<string>> => new Set(["ma-1"])),
  };
  const decrypt = {
    openPublicFlag: vi.fn(async () => { throw new Error("no report in this fixture"); }),
    openUserField: vi.fn(async (_user: string, field: string) => `PLAIN:${field}`),
    openRecord: vi.fn(() => "PLAIN:record"),
    openSupport: vi.fn(async () => "PLAIN:support"),
    // The web sources' opener: this fixture has none.
    openRunContent: vi.fn(async (): Promise<readonly unknown[] | null> => []),
    // pub-refused's public answer update (pa-1) does not authenticate; every other record opens.
    openRunRecords: vi.fn(async (_run: string, items: readonly RunContentItem[]): Promise<readonly RunRecordOpened[] | null> =>
      items.map((item) => item.primaryKey === "pa-1" ? { opened: false as const } : { opened: true as const, value: { opened: `${item.carrier}|${item.primaryKey}` } })),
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
    expect(refs(root.digs)).toEqual(["dig-1", "pub-own", "pub-own-via-other"]);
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

  it("shows what a path rewritten in items settles as the pages do, never its points or what was not taken; a damaged one is left out", async () => {
    const world = harness();
    const text = { line: "Bake it slowly.", summary: "It holds.", fate: "HELD_UP" };
    world.decrypt.openRunRecords.mockImplementation(async (_run: string, items: readonly RunContentItem[]) => items.map((item) => ({ opened: true as const,
      value: item.carrier === "identity.path_rewrite" ? { text, settles: SETTLES_FIXTURE } : item.carrier === "identity.path_update" ? { text, settles: { items: "?" } }
        : { opened: item.primaryKey } })));
    const { debates } = await world.collect();
    const dig1 = debates.debates[0]!.digs![0]!.dig!;
    expect(dig1.path_rewrites[0]!.content).toEqual({ text, settled_items: SETTLED_ITEMS_FIXTURE });
    expect(dig1.path_updates[0]!.content).toEqual({ text });
    expect(JSON.stringify(debates)).not.toMatch(SETTLES_MEMBERS);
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

  it("names every card of a dig made of several cards of someone else's public debate, first to last; a dig on one card says no list", async () => {
    const at = harness();
    at.raw.linked_cards = { also_cards: [{ dig_run_id: "pub-allowed", card_no: 2, position_ref: "added:o:0" }, { dig_run_id: "pub-allowed", card_no: 3, position_ref: "added:o:2" }] };
    const [allowed, refused] = (await at.collect()).debates.digs_on_public_debates[0]!.digs;
    expect(allowed!.dig?.public_contribution).toMatchObject({ position_ref: "path:x", card_position_refs: ["path:x", "added:o:0", "added:o:2"] });
    expect(refused!.dig?.public_contribution).not.toHaveProperty("card_position_refs");
    // A reader's answer without its list is refused, never exported as if there were no more cards.
    at.raw.linked_cards = {};
    await expect(at.collect()).rejects.toThrow();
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

  it("lists one record that does not open without its text, the run's other records still open, and the export succeeds", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const refused = (await harness().collect()).debates.digs_on_public_debates[0]!.digs[1]!;
      expect(refused.reference).toBe("pub-refused");
      expect(refused.records_content_status).toBe("UNREADABLE");
      expect(refused.dig?.public_answer_updates).toEqual([{ answer_seq: 1, outcome: "FAILED", recorded_at: "2026-10-06T00:02:00.000Z", content: null }]);
      expect(refused.dig?.public_material_given).toEqual([{ recorded_at: "2026-10-06T00:01:00.000Z", content: opened("identity.public_dig_input", "pub-refused") }]);
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([JSON.stringify({ event: "api.data_export.dig_record_unreadable" })]);
    } finally { errors.mockRestore(); }
  });

  it("fails the whole export, so the worker tries again, when opening a run's records meets any other fault", async () => {
    const h = harness();
    h.decrypt.openRunRecords.mockImplementation(async (run: string, items: readonly RunContentItem[]) => {
      if (run === "dig-1") throw new Error("connection terminated");
      return items.map(() => ({ opened: true as const, value: null }));
    });
    await expect(h.collect()).rejects.toMatchObject({ code: "DATA_EXPORT_DECRYPT_FAILED" });
    const absent = harness();
    delete (absent.decrypt as { openRunRecords?: unknown }).openRunRecords;
    await expect(absent.collect()).rejects.toMatchObject({ code: "DATA_EXPORT_DECRYPT_FAILED" });
  });

  it("lists a dig whose key is gone with its records and no text, and opens nothing under that key", async () => {
    const h = harness();
    const dig2 = (await h.collect()).debates.debates[0]!.digs![0]!.digs![0]!;
    expect(dig2.records_content_status).toBe("UNRECOVERABLE");
    expect(dig2.dig?.path_rewrites).toEqual([expect.objectContaining({ state: "READY", content: null })]);
    expect(h.decrypt.openRunRecords.mock.calls.map(([run]) => run)).not.toContain("dig-2");
    expect(h.decrypt.openRunRecords.mock.calls.find(([run]) => run === "dig-1")?.[1]).toEqual([
      { carrier: "identity.path_rewrite", primaryKey: "rw-1", envelope: { sealed: "rw-1" } },
      { carrier: "identity.dig_pick", primaryKey: "1", envelope: { sealed: "pick" } },
      { carrier: "identity.path_rewrite_input", primaryKey: "dig-1", envelope: { sealed: "input" } },
      { carrier: "identity.path_update", primaryKey: "pu-2", envelope: { sealed: "climb" } },
    ]);
  });

  it("leaves out the engine's own mark of what a text was written on, and keeps all else of it", async () => {
    const { decrypt, collect } = harness();
    decrypt.openRunRecords.mockImplementation(async (_run: string, items: readonly RunContentItem[]) => items.map((item) => ({ opened: true as const,
      value: item.carrier === "identity.path_update" ? { text: { line: "Partly." }, from_unshown: ["11111111-1111-4111-8111-111111111111"], not_checked: true } : { text: "Kept.", from_unshown: true } } as RunRecordOpened)));
    const { debates } = await collect();
    const files = JSON.stringify(debates);
    expect(files).toContain('{"text":{"line":"Partly."},"not_checked":true}');
    expect(files).toContain('"content":{"text":"Kept."}');
    expect(files).not.toContain("from_unshown");
  });

  it("groups the digs whose own debate was deleted, that debate still listed without content", async () => {
    const { debates } = await harness().collect();
    expect(debates.digs_whose_debate_is_gone.map(({ digs, ...group }) => ({ ...group, digs: refs(digs) }))).toEqual([
      { debate_reference: "deleted-root", deleted_at: "2026-10-07T00:00:00.000Z", digs: ["dig-orphan", "pub-after-deleted"] },
    ]);
    // The dig itself is readable and keeps its own content; only its debate is gone.
    expect(debates.digs_whose_debate_is_gone[0]!.digs[0]).toMatchObject({ content_status: "READABLE", question: "Q:dig-orphan",
      dig: { dug_from_reference: "deleted-root", picked_on_path: "path:o1" } });
  });

  it("lists a dig dug from a debate that is not the person's, with no contribution, apart and naming no debate", async () => {
    const { debates } = await harness().collect();
    expect(refs(debates.digs_on_debates_not_yours)).toEqual(["dig-lost"]);
    expect(debates.digs_on_debates_not_yours[0]!.dig).toMatchObject({ dug_from_reference: null, public_debate_reference: null, picked_on_path: "path:l1" });
    const text = JSON.stringify(debates);
    expect(text).not.toContain("run-gone");
    expect(text).not.toContain("NOT_FOUND");
    expect(refs(debates.debates)).not.toContain("dig-lost");
  });

  it("never names another person's run that is a member of the person's investigation", async () => {
    const { debates } = await harness().collect();
    expect(JSON.stringify(debates)).not.toContain("stranger-dig");
    expect(debates.records_of_debates_not_listed.map((listed) => listed.debate_reference)).toEqual(["run-unlisted"]);
    expect(refs(debates.debates[0]!.digs)).toEqual(["dig-1", "pub-own", "pub-own-via-other"]);
  });

  it("never lists the person's own public dig among other people's public debates: its deleted debate's group, or its own debate", async () => {
    const { debates } = await harness().collect();
    // Dug from the person's own debate, since deleted: among the digs whose debate is gone, with its contribution kept.
    const afterDeleted = debates.digs_whose_debate_is_gone[0]!.digs.find((dig) => dig.reference === "pub-after-deleted");
    expect(afterDeleted?.dig).toMatchObject({ dug_from_reference: "deleted-root", public_debate_reference: "pub-ref-2",
      public_contribution: { outcome: null, checked_at: null } });
    // Dug from another person's dig on the person's own public debate: under that debate, by the contribution's root.
    const viaOther = debates.debates[0]!.digs!.find((dig) => dig.reference === "pub-own-via-other");
    expect(viaOther?.dig).toMatchObject({ dug_from_reference: null, public_debate_reference: "pub-ref-own", public_contribution: { outcome: "UNAVAILABLE" } });
    const listedAsOthers = debates.digs_on_public_debates.flatMap((group) => refs(group.digs));
    expect(listedAsOthers).toEqual(["pub-allowed", "pub-refused"]);
    expect(JSON.stringify(debates)).not.toContain("other-dig-on-root");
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
    const files = readZip(buildArchive({ ...snapshot, support: { sessions: [], cases: [], help_chats: [] } }, loadArchiveCatalog("en"), "https://site.example.test").zip);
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

describe("data export: which versions of a debate's answer are its author's to have", () => {
  /** Beside dig-1's version: a visitor's the page refused, one that waits, one the page shows, and the version of dig-1's added path. */
  function withVisitors() {
    const h = harness();
    const version = (id: string, seq: number, kind: string, trigger: string) => ({ update_id: id, run_id: "run-root", answer_seq: seq, trigger_kind: kind, trigger_id: trigger,
      outcome: "READY", failure_code: null, recorded_at: `2026-10-02T05:0${seq}:00.000Z`, content: { sealed: id } });
    h.raw.tree_updates.main_answer_updates.push(version("ma-refused", 2, "PATH_UPDATE", "pu-visitor-1"), version("ma-waiting", 3, "PATH_ADDED", "visitor-dig"),
      version("ma-shown", 4, "PATH_UPDATE", "pu-visitor-2"), version("ma-added", 5, "PATH_ADDED", "dig-1"),
      version("ma-own-public", 6, "PATH_ADDED", "pub-own"));
    return h;
  }
  const seqs = (listed: unknown) => (listed as { answer_seq: number }[]).map((one) => one.answer_seq);

  it("leaves out each version the author's view does not name, without opening it, and says nothing of it", async () => {
    const h = withVisitors();
    h.ownerView.readExportableVersions.mockResolvedValue(new Set(["ma-1", "ma-shown", "ma-added", "ma-own-public"]));
    const { debates } = await h.collect();
    expect(seqs(debates.debates[0]!.main_answer_updates)).toEqual([1, 4, 5, 6]);
    const openedKeys = h.decrypt.openRunRecords.mock.calls.flatMap(([, items]) => items.map((item) => item.primaryKey));
    expect(openedKeys).toEqual(expect.arrayContaining(["ma-1", "ma-shown", "ma-added"]));
    for (const left of ["ma-refused", "ma-waiting"]) {
      expect(openedKeys).not.toContain(left);
      expect(JSON.stringify(debates)).not.toContain(left);
    }
    // Asked once for the one debate that has versions, under the export's own person.
    expect(h.ownerView.readExportableVersions.mock.calls).toEqual([["owner-1", "run-root"]]);
  });

  it("when the author's view cannot be read, keeps only the versions the author's own private digs wrote, with one line without content", async () => {
    const h = withVisitors();
    h.ownerView.readExportableVersions.mockRejectedValue(new Error("SECRET-DETAIL"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { debates } = await h.collect();
      expect(seqs(debates.debates[0]!.main_answer_updates)).toEqual([1, 5]);
      // Their own public dig's may hold a visitor's text the page refused, and nothing here can tell: left out too.
      for (const left of ["ma-refused", "ma-waiting", "ma-shown", "ma-own-public"]) expect(JSON.stringify(debates)).not.toContain(left);
      expect(errors.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("versions_unread")))
        .toEqual([JSON.stringify({ event: "api.data_export.versions_unread" })]);
      expect(JSON.stringify(errors.mock.calls)).not.toContain("SECRET-DETAIL");
    } finally { errors.mockRestore(); }
  });
});
