/**
 * The cleaned versions of a person's debates IN THE DATA EXPORT (0299's cleaned_version.read_data_export): each is listed under its own
 * debate with the person's answers to it, each text opened under the debate's own key and bound to its row; internal ids are left out, and
 * a text that can no longer be opened is said so. Rows are made up.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectSnapshot, type RawExportRows, type RunContentItem, type RunRecordOpened } from "../../apps/api/src/data-export/snapshot.js";

const rawA = JSON.parse(readFileSync(new URL("../fixtures/data-export/raw-a.json", import.meta.url), "utf8"));
const claim = { exportId: "export-1", userId: "user-1", ownerRef: "owner-1", sessionId: "session-1", locale: "en",
  requestedAt: new Date("2026-12-12T00:00:00.000Z"), attempt: 1 };
const REFUSED = [{ kind: "ARGUMENTS", refusedFor: ["PERSONAL"] }];
const CLEANED = {
  proposals: [
    { proposal_id: "version-1", run_id: "debate-1", round: 1, opened_at: "2026-12-10T01:00:00.000Z", state: "OUT_OF_DATE", state_since: "2026-12-10T02:00:00.000Z",
      outcome: "READY", refused: REFUSED, publication_ref: null, content: null },
    { proposal_id: "version-2", run_id: "debate-1", round: 2, opened_at: "2026-12-10T03:00:00.000Z", state: "PUBLISHED", state_since: "2026-12-10T05:00:00.000Z",
      outcome: "READY", refused: REFUSED, publication_ref: "pub-ref-3", content: { sealed: "version" } }],
  answers: [{ answer_id: "said-1", proposal_id: "version-2", run_id: "debate-1", answered_at: "2026-12-10T04:00:00.000Z", kind: "OWN_WORDS", words_result: "PASSED",
    words_refused: null, words_checked_at: "2026-12-10T04:30:00.000Z", content: { sealed: "words" } }]
};

function harness(cleaned: unknown, opened = true) {
  const raw = structuredClone(rawA) as Record<string, any>;
  raw.runs = [...raw.runs, { run_id: "debate-1", as_of: "2026-12-10T00:00:00.000Z", composition_budget_tier: "STANDARD", depth_params: {}, plan_tier: "PREMIUM", role_rotation: null }];
  raw.cleaned_versions = cleaned;
  const ownerView = {
    runKeyPresent: vi.fn(async () => true), runRemovedByCheck: vi.fn(async () => false), readSynthesisChecks: vi.fn(async () => []),
    readPublicationReviews: vi.fn(async () => []),
    readRun: vi.fn(async (_owner: string, id: string) => ({ run_ref: id, question_line: `Q:${id}`, state: "SETTLED", terminal_reason: null, hold_until: null })),
    readRunAnswer: vi.fn(async () => null),
    readAnswer: vi.fn(), readInspection: vi.fn(), readLedgerDigest: vi.fn(), readStory: vi.fn(), readDisclosure: vi.fn(), readNode: vi.fn(),
    resolveRunRef: vi.fn(async (id: string) => id),
  };
  const decrypt = {
    openPublicFlag: vi.fn(async () => { throw new Error("none"); }), openUserField: vi.fn(async (_user: string, field: string) => `PLAIN:${field}`),
    openRecord: vi.fn(() => "PLAIN:record"), openSupport: vi.fn(async () => "PLAIN:support"), openRunContent: vi.fn(async (): Promise<readonly unknown[] | null> => []),
    openRunRecords: vi.fn(async (run: string, items: readonly RunContentItem[]): Promise<readonly RunRecordOpened[] | null> => opened
      ? items.map((item) => ({ opened: true as const, value: { opened: `${run}|${item.carrier}|${item.primaryKey}` } })) : null),
  };
  return collectSnapshot({ claim, workerId: "worker-1", source: { readRaw: async () => raw as unknown as RawExportRows }, ownerView: ownerView as never,
    decrypt, now: () => new Date("2026-12-12T01:00:00.000Z") });
}
const debateOf = async (snapshot: ReturnType<typeof harness>) => (await snapshot).debates.debates.find((entry) => entry.reference === "debate-1")!;

describe("data export: the cleaned versions of a debate", () => {
  it("lists each version under its debate with the person's answers, every text opened under that debate's key", async () => {
    const entry = await debateOf(harness(CLEANED));
    expect(entry.cleaned_versions).toEqual([
      { round: 1, opened_at: "2026-12-10T01:00:00.000Z", state: "OUT_OF_DATE", state_since: "2026-12-10T02:00:00.000Z", outcome: "READY", refused: REFUSED,
        content: null, public_debate_reference: null, your_answers: [] },
      { round: 2, opened_at: "2026-12-10T03:00:00.000Z", state: "PUBLISHED", state_since: "2026-12-10T05:00:00.000Z", outcome: "READY", refused: REFUSED,
        content: { opened: "debate-1|cleaned_version.proposal|version-2" }, public_debate_reference: "pub-ref-3",
        your_answers: [{ answered_at: "2026-12-10T04:00:00.000Z", kind: "OWN_WORDS", words_result: "PASSED", words_refused: null, words_checked_at: "2026-12-10T04:30:00.000Z",
          content: { opened: "debate-1|cleaned_version.answer|said-1" } }] }]);
    expect(entry.records_content_status).toBe("READABLE");
    expect(JSON.stringify(entry.cleaned_versions)).not.toMatch(/"(?:proposal_id|answer_id|run_id)"/u);
  });

  it("says when a text can no longer be opened, and lists the rest", async () => {
    const entry = await debateOf(harness(CLEANED, false));
    expect(entry.cleaned_versions).toHaveLength(2);
    expect(entry.cleaned_versions![1]).toMatchObject({ content: null });
    expect(entry.records_content_status).not.toBe("READABLE");
  });

  it("a debate without one has no such member, and an answer of the reader that lacks a part fails the export", async () => {
    const none = await debateOf(harness({ proposals: [], answers: [] }));
    expect(none).not.toHaveProperty("cleaned_versions");
    expect(none).toEqual(await debateOf(harness([])));
    await expect(harness({ proposals: [] })).rejects.toThrow();
  });
});
