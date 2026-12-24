/**
 * A person's private copies of public debates IN THE DATA EXPORT (0256's held_copy.read_data_export, wired by 0262's pull request). Each dig
 * kept on a copy is listed under the debate it belongs to: under the public debate it is a copy of (by that debate's public reference,
 * never its run), or under the person's own dig it was dug from on the copy; beside it the copy (when made, the moment it rests on, when
 * deleted), the dig's place on it, and what it wrote there (the copy's rows and main-answer versions, and its own paths), each opened under
 * the dig's own key. The page's own text the dig read (its material) is not the person's and is never exported. Rows are made up.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectSnapshot, type RawExportRows, type RunContentItem, type RunRecordOpened } from "../../apps/api/src/data-export/snapshot.js";
import type { DebateEntry } from "../../apps/api/src/data-export/types.js";

const rawA = JSON.parse(readFileSync(new URL("../fixtures/data-export/raw-a.json", import.meta.url), "utf8"));
const claim = { exportId: "export-1", userId: "user-1", ownerRef: "owner-1", sessionId: "session-1", locale: "en",
  requestedAt: new Date("2026-12-12T00:00:00.000Z"), attempt: 1 };
const run = (id: string) => ({ run_id: id, as_of: "2026-12-10T00:00:00.000Z", composition_budget_tier: "STANDARD", depth_params: {}, plan_tier: "PREMIUM", role_rotation: null });
const HELD = {
  copies: [{ copy_id: "copy-1", publication_ref: "pub-ref-9", made_at: "2026-12-10T01:00:00.000Z", rests_on_at: "2026-12-10T01:00:00.000Z", version: 1,
    deleted_at: null, digs: [
      { run_id: "held-1", dig_order: 1, dig_level: 1, parent_kind: "PUBLIC", position_ref: "b1", holds_private_text: false, joined_at: "2026-12-10T01:00:00.000Z" },
      { run_id: "held-2", dig_order: 2, dig_level: 2, parent_kind: "HELD", position_ref: "x1", holds_private_text: true, joined_at: "2026-12-10T02:00:00.000Z" }] }],
  line_updates: [{ update_id: "hl-1", run_id: "held-1", copy_id: "copy-1", position_ref: "b1", outcome: "READY", recorded_at: "2026-12-10T03:00:00.000Z",
    content: { sealed: "row" } }],
  answers: [{ update_id: "ha-1", run_id: "held-1", copy_id: "copy-1", answer_seq: 1, outcome: "READY", recorded_at: "2026-12-10T04:00:00.000Z", content: { sealed: "answer" } }],
  inputs: [{ run_id: "held-1", copy_id: "copy-1", recorded_at: "2026-12-10T02:30:00.000Z", content: { sealed: "input" } }]
};

const WAY_OUT = {
  ends: [{ run_id: "held-1", round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_GAVE_UP", recorded_at: "2026-12-10T05:00:00.000Z" },
    { run_id: "held-1", round: 1, outcome: "WRITTEN", failure_code: null, recorded_at: "2026-12-10T07:00:00.000Z" }],
  reopens: [{ run_id: "held-1", round: 1, reopened_at: "2026-12-10T06:00:00.000Z" }],
  strays: [{ run_id: "stray-1", publication_ref: "pub-ref-9", reason: "COPY_GONE", recorded_at: "2026-12-10T08:00:00.000Z" }]
};

function harness(held: unknown = HELD, wayOut: unknown = { ends: [], reopens: [], strays: [] }, asked: string[] = []) {
  const raw = structuredClone(rawA) as Record<string, any>;
  raw.runs = [...raw.runs, run("held-1"), run("held-2"), run("stray-1")];
  // held-2 was dug from held-1 on the copy: its pick set names it.
  raw.dig_picks = { dig_picks: [{ run_id: "held-2", parent_run_id: "held-1", position_ref: null, recorded_at: "2026-12-10T02:00:00.000Z", picks: [] }], rewrite_inputs: [] };
  raw.held_copies = held;
  raw.held_copy_ends = wayOut;
  const ownerView = {
    runKeyPresent: vi.fn(async () => true), runRemovedByCheck: vi.fn(async () => false), readSynthesisChecks: vi.fn(async () => []),
    readPublicationReviews: vi.fn(async () => []),
    readRun: vi.fn(async (_owner: string, id: string) => ({ run_ref: id, question_line: `Q:${id}`, state: "SETTLED", terminal_reason: null, hold_until: null })),
    readRunAnswer: vi.fn(async () => null),
    readAnswer: vi.fn(), readInspection: vi.fn(), readLedgerDigest: vi.fn(), readStory: vi.fn(), readDisclosure: vi.fn(), readNode: vi.fn(),
    readExportableVersions: async () => new Set<string>(), resolveRunRef: vi.fn(async (id: string) => id),
  };
  const decrypt = {
    openPublicFlag: vi.fn(async () => { throw new Error("none"); }), openUserField: vi.fn(async (_user: string, field: string) => `PLAIN:${field}`),
    openRecord: vi.fn(() => "PLAIN:record"), openSupport: vi.fn(async () => "PLAIN:support"), openRunContent: vi.fn(async (): Promise<readonly unknown[] | null> => []),
    openRunRecords: vi.fn(async (_run: string, items: readonly RunContentItem[]): Promise<readonly RunRecordOpened[] | null> =>
      items.map((item) => {
        asked.push(`${item.carrier}|${item.primaryKey}`);
        return { opened: true as const, value: { opened: `${item.carrier}|${item.primaryKey}` } };
      })),
  };
  return collectSnapshot({ claim, workerId: "worker-1", source: { readRaw: async () => raw as unknown as RawExportRows }, ownerView: ownerView as never,
    decrypt, now: () => new Date("2026-12-12T01:00:00.000Z") });
}
const refs = (list: readonly DebateEntry[] | undefined) => (list ?? []).map((entry) => entry.reference);

describe("data export: a person's private copies of public debates", () => {
  it("lists each dig kept on a copy under the public debate it is a copy of, a dig dug from it under it, with what each wrote on the copy", async () => {
    const { debates } = await harness();
    const group = debates.digs_on_public_debates.find((one) => one.public_debate_reference === "pub-ref-9")!;
    expect(refs(group.digs)).toEqual(["held-1"]);
    const first = group.digs[0]!;
    expect(refs(first.digs)).toEqual(["held-2"]);
    expect(first.dig?.private_copy).toEqual({ public_debate_reference: "pub-ref-9", copy_made_at: "2026-12-10T01:00:00.000Z", copy_as_of: "2026-12-10T01:00:00.000Z",
      copy_deleted_at: null, dig_order: 1, dig_level: 1, parent_kind: "PUBLIC", position_ref: "b1", holds_private_text: false, joined_at: "2026-12-10T01:00:00.000Z",
      rows: [{ position_ref: "b1", outcome: "READY", recorded_at: "2026-12-10T03:00:00.000Z", content: { opened: "held_copy.line_update|hl-1" } }],
      main_answer_versions: [{ answer_seq: 1, outcome: "READY", recorded_at: "2026-12-10T04:00:00.000Z", content: { opened: "held_copy.answer|ha-1" } }],
      material_given: [{ recorded_at: "2026-12-10T02:30:00.000Z", content: { opened: "held_copy.input|held-1" } }], ends: [], reopens: [] });
    expect(first.records_content_status).toBe("READABLE");
    expect(first.digs![0]!.dig).toMatchObject({ dug_from_reference: "held-1", private_copy: { dig_order: 2, parent_kind: "HELD", holds_private_text: true,
      rows: [], main_answer_versions: [], material_given: [] } });
    // Nothing of the copy names an internal id, and nothing of the page's own text it read is there.
    expect(JSON.stringify(group)).not.toMatch(/copy-1|"update_id"|"copy_id"|held_copy\.material/u);
  });

  it("a version of the copy's answer is exported as its texts: its structure and its notebook are sealed parts no export reads, and nothing says they are there", async () => {
    const asked: string[] = [];
    const { debates } = await harness(HELD, undefined, asked);
    expect(asked).toContain("held_copy.answer|ha-1");
    expect(asked.filter((item) => /path_result_part|endgame:|notebook:/u.test(item))).toEqual([]);
    expect(JSON.stringify(debates)).not.toMatch(/endgame:|notebook:|path_result_part|end_game/u);
  });

  it("an export from before the reader existed (an empty section) lists no copy, and every other debate as before", async () => {
    const before = await harness([]);
    const after = await harness({ copies: [], line_updates: [], answers: [], inputs: [] });
    expect(before.debates.digs_on_public_debates.find((one) => one.public_debate_reference === "pub-ref-9")).toBeUndefined();
    expect(JSON.stringify(after.debates)).toBe(JSON.stringify(before.debates));
  });

  it("a reader answer that lacks a member fails the export rather than leaving records out", async () => {
    await expect(harness({ copies: [], line_updates: [], answers: [] })).rejects.toThrow();
  });

  it("lists how each round of a copy's dig ended and its owner's re-opens beside the dig, and a stray under the public debate it was kept on", async () => {
    const { debates } = await harness(HELD, WAY_OUT);
    const group = debates.digs_on_public_debates.find((one) => one.public_debate_reference === "pub-ref-9")!;
    expect(refs(group.digs)).toEqual(["held-1", "stray-1"]);
    expect(group.digs[0]!.dig?.private_copy).toMatchObject({
      ends: [{ round: 0, outcome: "UNWRITTEN", failure_code: "HELD_COPY_DIG_GAVE_UP", recorded_at: "2026-12-10T05:00:00.000Z" },
        { round: 1, outcome: "WRITTEN", failure_code: null, recorded_at: "2026-12-10T07:00:00.000Z" }],
      reopens: [{ round: 1, reopened_at: "2026-12-10T06:00:00.000Z" }] });
    expect(group.digs[1]!.dig?.private_copy_stray).toEqual({ public_debate_reference: "pub-ref-9", reason: "COPY_GONE", recorded_at: "2026-12-10T08:00:00.000Z" });
  });

  it("a way-out answer that lacks a member fails the export rather than leaving records out", async () => {
    await expect(harness(HELD, { ends: [], reopens: [] })).rejects.toThrow();
  });
});
