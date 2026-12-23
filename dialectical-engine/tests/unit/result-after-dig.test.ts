// tests/unit/result-after-dig.test.ts (intent first, part 3a, Task 8; design 2026-12-21 decision 10).
// For a debate with no result nothing changes: the main-answer update's packets, the report's packets and what each stores are pinned byte
// for byte as they were before Task 8 (captured on ea1a7085a, before any Task 8 change). A dig that writes the whole answer again is
// end-game-after-dig.test.ts, a report told of the end game end-game-report.test.ts. Every id, question and text here is made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DebateResultSchema, type DebateResult } from "@debateai/contract";
import type { MainAnswerUpdateRead, MainAnswerUpdateRecord, WebSealed } from "@debateai/db";
import { readPromptFrame, type PromptPacket, type ProviderCallRequest, type ProviderCallResult } from "@debateai/providers";
import { closeInvestigation } from "../../apps/runner/src/investigation-close.js";
import {
  advanceTree, type MainAnswerContent, type TreeUpdatePorts, type TreeUpdateSettings
} from "../../apps/runner/src/path-climb.js";
import { serveMainAnswer } from "../../packages/serve/src/path-rewrites.js";
import { ROOT, closingOf, investigationInput, memoryReports, settingsOver, team } from "../support/investigation-close-world.js";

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
      endGame: null }),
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

/* ----------------------------------------------------------------- a version an earlier release wrote */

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
