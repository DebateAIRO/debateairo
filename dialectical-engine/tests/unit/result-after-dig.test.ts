// tests/unit/result-after-dig.test.ts (intent first, part 3a, Task 8; design 2026-12-21 decision 10).
// For a debate with no result nothing changes: the main-answer update's packets, the report's packets and what each stores are pinned byte
// for byte as they were before Task 8 (captured on ea1a7085a, before any Task 8 change). Then the final report keeps the result it was
// written over: told of it with today's check, kept beside the version, served to its owner. A dig that writes the whole answer again is
// end-game-after-dig.test.ts. Every id, question and text here is made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DebateResultSchema, InvestigationReportsSchema, debateResultText, type DebateResult } from "@debateai/contract";
import type { MainAnswerUpdateRead, MainAnswerUpdateRecord, WebSealed } from "@debateai/db";
import { readPromptFrame, type PromptPacket, type ProviderCallRequest, type ProviderCallResult } from "@debateai/providers";
import { ANSWER_RESULT_FIELD } from "@debateai/story";
import { readInvestigationReports, type InvestigationReportPorts } from "../../apps/api/src/investigation-report.js";
import * as wayBack from "../fixtures/way-back-835a6d892/strict-shapes.js";
import { publicReportCopyOf } from "../../apps/api/src/public-tree.js";
import { closeInvestigation, fittedReportContent, type InvestigationReportContent } from "../../apps/runner/src/investigation-close.js";
import {
  advanceTree, type MainAnswerContent, type TreeUpdatePorts, type TreeUpdateSettings
} from "../../apps/runner/src/path-climb.js";
import { serveMainAnswer } from "../../packages/serve/src/path-rewrites.js";
import { ROOT, closingOf, contractOf, fieldsOf, investigationInput, memoryReports, settingsOver, team } from "../support/investigation-close-world.js";

const MORE_DIG = "66666666-6666-4666-8666-666666666666";
const QUESTION = "Should the city build a second ferry pier?";
const AT = "2026-11-05T10:00:00.000Z";

/** A framed packet with its random fence and canary named in their place: the bytes the AI reads, as one hash. */
function packetHash(packet: PromptPacket): string {
  const frame = readPromptFrame({ messages: packet.messages.slice(0, 2) });
  const text = JSON.stringify(packet.messages).split(frame.fence).join("<FENCE>").split(frame.canary).join("<CANARY>");
  return createHash("sha256").update(text, "utf8").digest("hex");
}
const hashOf = (value: unknown): string => createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");

type Sent = Readonly<{ request: ProviderCallRequest; content: string }>;

/**
 * A tree in memory for one '+ N more' dig under the question (main-answer-path-added.test.ts's, cut down). `sent`: every call each
 * member was asked and what it answered, in order.
 */
function treeOf() {
  const recorded: MainAnswerUpdateRecord[] = [];
  const sealed: Array<Readonly<{ rootRunId: string; updateId: string; content: MainAnswerContent }>> = [];
  const logged: Array<Readonly<{ event: string; detail: unknown }>> = [];
  const sent: Sent[] = [];
  const vendors = team();
  const recording = (provider: { call: (request: ProviderCallRequest) => Promise<ProviderCallResult> }) => ({
    call: async (request: ProviderCallRequest) => {
      const result = await provider.call(request);
      sent.push(Object.freeze({ request, content: result.content }));
      return result;
    }
  });
  const readOf = (record: MainAnswerUpdateRecord, at: number): MainAnswerUpdateRead => ({ update_id: record.updateId, answer_seq: at + 1,
    based_on_update_id: record.basedOnUpdateId, trigger_kind: record.triggerKind, trigger_id: record.triggerId, trigger_run_id: record.triggerRunId,
    paid_by_owner_ref: record.paidByOwnerRef, outcome: record.outcome, failure_code: record.failureCode, recorded_at: AT,
    content: record.content?.envelope ?? null });
  const refused = (what: string) => async (): Promise<never> => { throw new Error(`test: ${what} is not read here`); };
  const ports: TreeUpdatePorts = {
    tree: {
      takeTurn: refused("takeTurn"), readTurn: refused("readTurn"), record: refused("record"), readLine: async () => [],
      readClimbNext: async () => null,
      recordMainAnswer: async (record: MainAnswerUpdateRecord) => {
        if (recorded.some((entry) => entry.triggerKind === record.triggerKind && entry.triggerId === record.triggerId)) {
          return Object.freeze({ outcome: "ALREADY" as const, answerSeq: 1 });
        }
        recorded.push(record);
        return Object.freeze({ outcome: "RECORDED" as const, answerSeq: recorded.length });
      },
      readMainAnswers: async () => recorded.map(readOf),
      markDigSettled: async () => undefined
    },
    digOf: async () => null,
    ownRewriteOf: async () => null,
    parentPathOf: refused("parentPathOf"),
    childOf: refused("childOf"),
    sealUpdate: refused("sealUpdate"),
    sealMainAnswer: async (rootRunId: string, updateId: string, content: MainAnswerContent): Promise<WebSealed> => {
      sealed.push(Object.freeze({ rootRunId, updateId, content }));
      return Object.freeze({ envelope: { sealed: updateId } as never, attestation: Buffer.from("made-up") });
    },
    openMainAnswer: async () => ["The answer before."],
    answerInputOf: async (_rootRunId, earlier) => Object.freeze({ input: investigationInput({ earlier }), free: false, questionLine: QUESTION,
      result: null, endGame: null }),
    payerOf: async () => "owner-ref",
    answerSpentMicros: async () => 0,
    addedPathOf: async (runId: string) => (runId === MORE_DIG ? Object.freeze({ rootRunId: ROOT, positionRef: "more-kp07", free: false }) : null)
  };
  const settings: TreeUpdateSettings = {
    ports, writerRoleRef: "ref-haiku", checkerRoleRef: "ref-glm",
    roles: Object.freeze({
      resolveProvider: (roleRef: string) => roleRef === "ref-haiku" ? { provider: recording(vendors.haiku.provider), providerRef: "ref-haiku" }
        : roleRef === "ref-glm" ? { provider: recording(vendors.glm.provider), providerRef: "ref-glm" } : null,
      backupCandidates: [], backupMakers: []
    }),
    log: (event, detail) => { logged.push(Object.freeze({ event, detail })); }
  };
  return { settings, recorded, sealed, logged, vendors, sent };
}

/* ----------------------------------------------------------------- no result: today's bytes (decision 9) */

describe("Task 8: a debate with no result keeps today's bytes", () => {
  // Captured on ea1a7085a, before Task 8 changed anything.
  const TODAY_UPDATE_WRITER = ["ead1bc02b7593d4572b1730a3811399b8a2e0b02d82aead7ba4f00f470419498"];
  const TODAY_UPDATE_CHECK = ["9a995bd168a8f3244f7274d1f2eaf2248da7c2d93228c19ae60bcf8956fd55e6"];
  const TODAY_UPDATE_SEALED = "5b3c87335ec7130d59b91c1f16f22b72cd84c11ed27cc47c1e44dff2568f4c3b";
  const TODAY_REPORT_WRITER = ["56c056ace8a84ef80bf45d5a77f5f826f49a571b516c8f221f3446edcc230a04",
    "ef187533afd815bcb2d4e80effd250d1423d6a2980eb8a3196717208bc097a48"];
  const TODAY_REPORT_CHECK = ["e1d979f2cf536bf67a72a09989f59c184be2a7a34653ddd0c5304140e1c9c6dd",
    "e0005d01285870fb8477feea40766395562d3511d9d663cf1af1d284073fec3f"];
  const TODAY_REPORT_STORED = "94315eca191e369ab276c151ab798f82876e4bef5ac1b0923c6b19f95fac28e1";

  it("the update after a dig: the writer's and the check's packets and the sealed version, byte for byte as before; no result call", async () => {
    const tree = treeOf();
    expect(await advanceTree(tree.settings, MORE_DIG)).toBe("ANSWER_UPDATED");
    expect({ writer: tree.vendors.haiku.requests.map((request) => packetHash(request.packet)),
      check: tree.vendors.glm.requests.map((request) => packetHash(request.packet)), sealed: hashOf(tree.sealed) })
      .toEqual({ writer: TODAY_UPDATE_WRITER, check: TODAY_UPDATE_CHECK, sealed: TODAY_UPDATE_SEALED });
    expect(tree.sent.map((call) => call.request.callSiteKey)).toEqual(["ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1"]);
  });

  it("the final report: the writers' and the checks' packets and the stored content, byte for byte as before", async () => {
    const store = memoryReports();
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("RECORDED");
    expect({ writer: vendors.haiku.requests.map((request) => packetHash(request.packet)),
      check: vendors.glm.requests.map((request) => packetHash(request.packet)), stored: hashOf([...store.contents.values()]) })
      .toEqual({ writer: TODAY_REPORT_WRITER, check: TODAY_REPORT_CHECK, stored: TODAY_REPORT_STORED });
  });
});

/* ----------------------------------------------------------------- the result a report is told of */

const PANETTONE_PAGE = Object.freeze({ title: "Panettone at home", site: "bake.example.org", link: "https://bake.example.org/panettone" });

/** The result the root served before this dig: one part, one page it built on. */
function earlierResult(over: Partial<DebateResult> = {}): DebateResult {
  return DebateResultSchema.parse({ parts: [{ heading: null, lines: ["Plan the pier for rush hour only."] }], still_argued: [], not_argued: [],
    testing_changed: "A tester found a missing step; it was added.", unargued_amount_lines: [], builds_on: [PANETTONE_PAGE], harm: false, ...over });
}

describe("Task 8: a version that kept a result", () => {
  it("a version written before this change (no result member) is served as before, and one with a result serves the same answer", () => {
    const row = (seq: number): MainAnswerUpdateRead => ({ update_id: `00000000-0000-4000-8000-00000000000${String(seq)}`, answer_seq: seq,
      based_on_update_id: null, trigger_kind: "PATH_ADDED", trigger_id: MORE_DIG, trigger_run_id: MORE_DIG, paid_by_owner_ref: null, outcome: "READY",
      failure_code: null, recorded_at: AT, content: null });
    const plain = { v: 1, segments: ["The answer."], position_ref: "more-kp07", trigger: "PATH_ADDED" };
    const served = serveMainAnswer([{ row: row(1), opened: plain }, { row: row(2), opened: { ...plain, result: earlierResult() } }], false);
    expect(served?.history.map((entry) => entry.segments)).toEqual([[{ text: "The answer." }], [{ text: "The answer." }]]);
  });
});

/* ----------------------------------------------------------------- the report keeps the result it was written over (decision 10) */

describe("Task 8: the final report of a result debate", () => {
  it("its answer is asked told of the result (report.answer.*.result.v1) and checked by today's report.answer-check.v5 over today's material", async () => {
    const store = memoryReports();
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors, result: earlierResult() }), closingOf())).toBe("RECORDED");
    const writer = vendors.haiku.requests.find((request) => request.callSiteKey === "INVESTIGATION_REPORT:ANSWER:1")!;
    expect(contractOf(writer.packet)).toMatch(/^report\.answer\.(?:follow-ups\.)?result\.v1$/u);
    expect(fieldsOf(writer.packet).get(ANSWER_RESULT_FIELD)).toBe(debateResultText(earlierResult()));
    const check = vendors.glm.requests.find((request) => request.callSiteKey === "INVESTIGATION_REPORT:ANSWER_CHECK:1")!;
    expect(contractOf(check.packet)).toBe("report.answer-check.v5");
    expect(fieldsOf(check.packet).has(ANSWER_RESULT_FIELD)).toBe(false);
    // The story is told as today: no result in its material.
    const story = vendors.haiku.requests.find((request) => request.callSiteKey === "INVESTIGATION_REPORT:STORY:1")!;
    expect(fieldsOf(story.packet).has(ANSWER_RESULT_FIELD)).toBe(false);
  });

  // Task 8 review, fix 6, as the final review's C-I1 moved it: a report too large for its row is shortened, and the result it was written
  // over is never what is cut, for it is kept beside the report, never in what is shortened.
  it("fittedReportContent shrinks the report; the result it was told of is kept whole beside it", async () => {
    const paths = Array.from({ length: 300 }, (_, at) => ({ line: `Path ${String(at)}`, summary: null, fate: "HELD_UP" as const, level: at % 5,
      points: [{ text: "p".repeat(3000), trust: "SURE" as const, side: "for" as const, sources: [] }],
      dig: { picks: ["what"], own_words: [], view: null, changed: ["c".repeat(500)] } }));
    const content: InvestigationReportContent = { v: 1, answer: { segments: ["A."] }, story: null, sources: [], paths, shortened: false };
    const fitted = fittedReportContent(content);
    expect(fitted.shortened).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(fitted), "utf8")).toBeLessThanOrEqual(700 * 1024);
    expect(fittedReportContent(content, 50 * 1024)).not.toHaveProperty("result");
    const store = memoryReports();
    await closeInvestigation(settingsOver({ store, vendors: team(), result: earlierResult() }), closingOf());
    expect([...store.results.values()]).toEqual([earlierResult()]);
  });

  // Final review C-I1: the release before (835a6d892) reads a report's content strictly, so the result is never in it.
  it("the version keeps that result beside its content, which the release before reads; the page's copy of a public report never holds it", async () => {
    const store = memoryReports();
    await closeInvestigation(settingsOver({ store, vendors: team(), result: earlierResult() }), closingOf());
    const [reportId] = [...store.contents.keys()];
    const content = store.contents.get(reportId!) as Record<string, unknown>;
    expect(content).not.toHaveProperty("result");
    expect(wayBack.InvestigationReportContentSchema.safeParse(content).success).toBe(true);
    expect(store.results.get(reportId!)).toEqual(earlierResult());
    expect(Object.isFrozen(store.results.get(reportId!))).toBe(true);
    expect(publicReportCopyOf(content)).not.toHaveProperty("result");
    // A debate with no result keeps none.
    const plain = memoryReports();
    await closeInvestigation(settingsOver({ store: plain, vendors: team() }), closingOf());
    expect(plain.results.size).toBe(0);
  });

  it("a result that could not be kept costs the version its result, never the report", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const settings = { ...settingsOver({ store, vendors: team(), result: earlierResult(), logged }),
      recordReportResult: async () => { throw new Error("test: the part's write fails"); } };
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(store.records).toHaveLength(1);
    expect(logged.map((entry) => entry.event)).toContain("INVESTIGATION_REPORT_RESULT_NOT_KEPT");
  });

  // Final review, completion round: a copy that stored the report but not its result (it stopped, or the write failed) is made whole by
  // the next run of the same closing (the report ALREADY stored); a run after that writes nothing more and logs nothing.
  it("a run again after the result was not kept keeps it then, once; the report stays the first copy's", async () => {
    const store = memoryReports();
    const failing = { ...settingsOver({ store, vendors: team(), result: earlierResult() }),
      recordReportResult: async () => { throw new Error("test: the copy stops before the part"); } };
    expect(await closeInvestigation(failing, closingOf())).toBe("RECORDED");
    expect(store.results.size).toBe(0);
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    let writes = 0;
    const again = settingsOver({ store, vendors: team(), result: earlierResult(), logged });
    const counted = { ...again, recordReportResult: async (root: string, reportId: string, result: DebateResult) => {
      writes += 1;
      return await again.recordReportResult!(root, reportId, result);
    } };
    expect(await closeInvestigation(counted, closingOf())).toBe("ALREADY");
    expect(store.records).toHaveLength(1);
    expect([...store.results.entries()]).toEqual([[store.records[0]!.reportId, earlierResult()]]);
    expect(await closeInvestigation(counted, closingOf())).toBe("ALREADY");
    expect(writes).toBe(2);
    expect(store.results.size).toBe(1);
    expect(logged.map((entry) => entry.event)).not.toContain("INVESTIGATION_REPORT_RESULT_NOT_KEPT");
  });
});

describe("Task 8: the owner's report read serves the result each version was written over", () => {
  const RUN = "c1000000-0000-4000-8000-000000000001";
  const ids = ["c4000000-0000-4000-8000-000000000004", "c5000000-0000-4000-8000-000000000005", "c6000000-0000-4000-8000-000000000006"];
  const contentOf = () => ({ v: 1, answer: { segments: ["Plan the pier for rush hour."] }, story: null, sources: [], shortened: false });
  const portsOf = (results: readonly unknown[]): InvestigationReportPorts => ({
    reports: {
      read: async () => ({ investigation: { investigation_id: "c2000000-0000-4000-8000-000000000002", root_run_id: RUN, state: "closed", members: [],
        closings: results.map((_, at) => ({ report_version: at + 1, closed_at: "2026-12-10T10:00:00Z", reopened_at: null })) },
        reports: results.map((_, at) => ({ report_version: at + 1, report_id: ids[at]!, outcome: "READY", story_outcome: "READY", failure_code: null,
          recorded_at: "2026-12-10T10:10:00Z", content: { sealed: ids[at]! } })), waiting: 0 }) as never
    },
    investigations: {} as never,
    owns: async () => true,
    openRootContent: async () => results.map(contentOf),
    // Final review C-I1: kept beside each report by its id (the store hands them back lower-case), never in its content.
    readReportResults: async () => new Map(results.flatMap((result, at) => (result === undefined ? [] : [[ids[at]!, result as DebateResult] as const])))
  });

  it("a version with a result serves it; one written before (none) and one whose result does not read are served without, never FAILED", async () => {
    const read = await readInvestigationReports({ ownerRef: "c3000000-0000-4000-8000-000000000003", runId: RUN },
      portsOf([earlierResult(), undefined, { parts: "not a result" }]));
    expect(read!.versions.map((version) => version.state)).toEqual(["READY", "READY", "READY"]);
    expect(read!.versions[0]).toMatchObject({ result: earlierResult() });
    expect(read!.versions[1]).not.toHaveProperty("result");
    expect(read!.versions[2]).not.toHaveProperty("result");
    expect(InvestigationReportsSchema.parse(read)).toEqual(read);
  });

  it("a read of the kept results that fails serves every version without one, never FAILED", async () => {
    const ports = { ...portsOf([earlierResult()]), readReportResults: async () => { throw new Error("test: the parts do not read"); } };
    const read = await readInvestigationReports({ ownerRef: "c3000000-0000-4000-8000-000000000003", runId: RUN }, ports);
    expect(read!.versions.map((version) => version.state)).toEqual(["READY"]);
    expect(read!.versions[0]).not.toHaveProperty("result");
  });
});
