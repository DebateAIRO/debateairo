import { describe, expect, it } from "vitest";
import type { Answer } from "@debateai/contract";
import type { SynthesisCheckRepository } from "@debateai/serve";
import type { SynthesisCheckDeps } from "../../apps/api/src/synthesis-check/check.js";
import { createSynthesisPublishGate } from "../../apps/api/src/synthesis-check/publish-gate.js";
import { SynthesisCheckWorker } from "../../apps/api/src/synthesis-check/worker.js";

/** A debate deleted while its end-of-debate check runs: neither the worker nor Make public's gate writes a result about it. */
const RUN = "11111111-1111-4111-8111-111111111111", ANSWER = "22222222-2222-4222-8222-222222222222", OWNER = "33333333-3333-4333-8333-333333333333";
const answer = { run_ref: RUN, answer_id: ANSWER, answer_version: 1, serve_state: "COMPOSED", composed_text: [{ text: "The conclusion" }] } as unknown as Answer;

function world(stays: () => boolean) {
  const sent: string[] = [], results: unknown[] = [];
  let claimed = false;
  const repository = {
    claimNextRequests: async () => claimed ? [] : (claimed = true, [{ attemptId: "attempt", runId: RUN, answerId: ANSWER, answerVersion: 1, requestedAt: new Date(), startedAt: new Date() }]),
    ownerRefOfRun: async () => OWNER, readRecords: async () => [], readInFlightAttempts: async () => [], startPublishAttempt: async () => ({ attemptId: "attempt" }),
    insertResult: async (row: unknown) => { results.push(row); return "INSERTED"; }, purgeExpiredRemovalNotices: async () => 0
  } as unknown as SynthesisCheckRepository;
  const check: SynthesisCheckDeps = {
    port: () => ({ providerRef: "anthropic", modelId: "claude-haiku-5-5", complete: async () => { sent.push("call"); return { text: "not json" }; } }) as never,
    deadlineMs: 5_000, recordSpend: async () => {}, priceOf: () => ({ inputUsdPerM: "0.10", outputUsdPerM: "0.50" }), clock: () => new Date(), log: () => {},
    mayStillSend: async () => stays()
  };
  const lease = { run: <T>(use: () => Promise<T>) => use(), readAnswer: async () => answer };
  const gate = createSynthesisPublishGate({ repository, readAnswerVersions: async () => new Map([[1, "The conclusion"]]), check, deadlineMs: 5_000,
    clock: () => new Date(), sleep: async () => {} });
  const worker = new SynthesisCheckWorker({ repository, erasure: { reconcile: async () => [] }, withContentLease: (_run, use) => use(), readAnswer: async () => answer,
    check, deadlineMs: 5_000, log: () => {} });
  return { sent, results, decide: () => gate.decide({ runId: RUN, answer, contentLease: lease, startedAt: new Date() }), work: () => worker.runOnce() };
}

describe("a debate deleted while its end-of-debate check runs", () => {
  it("Make public's gate: gone as a removed debate, no result written; not deleted, its failed check is written", async () => {
    const gone = world(() => gone.sent.length === 0);
    expect(await gone.decide()).toBe("REMOVED");
    expect([gone.sent.length, gone.results.length]).toEqual([1, 0]);
    const there = world(() => true);
    expect(await there.decide()).toBe("UNAVAILABLE");
    expect([there.sent.length, there.results.length]).toEqual([2, 1]);
  });

  it("the worker: no result written; not deleted, one is", async () => {
    const gone = world(() => gone.sent.length === 0);
    await gone.work();
    expect([gone.sent.length, gone.results.length]).toEqual([1, 0]);
    const there = world(() => true);
    await there.work();
    expect(there.results).toHaveLength(1);
  });
});
