/**
 * The sweep that finishes Make public (apps/api/src/publish-request.ts) and its calls at the spending gates (publication-check/own-calls.ts):
 * no gate is ever sent a call before its count is read, an outage never piles up calls that were not answered, and an answer once given is
 * kept before anything else happens. On the real database: tests/integration/publish-requests-0284.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicDebate } from "@debateai/contract";
import type { PublishRequestResult, PublishRequestTry } from "@debateai/db";
import { createPublicationContentCheck, judgeParts, passedCopyKeyOf, PublicationJudgeFailure, type PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import { ownCheckCalls } from "../../apps/api/src/publication-check/own-calls.js";
import {
  createPublishRequestSweep, olderWaitOf, publishRequestStateOf, type PublishRequestSweepDeps, type PublishTryHands, type RequestedPublishOutcome
} from "../../apps/api/src/publish-request.js";
import { createPublishRequestTry, type PublishRequestTryDeps } from "../../apps/api/src/publish-request-try.js";
import { createStartGates } from "../../apps/api/src/start-step/gates.js";
import { SynthesisCheckFailure, type SynthesisCheckPort } from "../../apps/api/src/synthesis-check/transport.js";
import { bindJudgeAnswer } from "../support/hs-s02-judge-stub.js";

const HAIKU = "claude-haiku-5-5";
const GLM = "zai-org/GLM-5.3-Flash";
const ALLOW = JSON.stringify({ verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false });
const PARTS = [{ kind: "QUESTION" as const, text: "Should the ferry run at dawn?" }, { kind: "SUMMARY" as const, text: "It should." }, { kind: "ARGUMENTS" as const, text: "People work." }];

/** Two gates that count as the real ones do: a call that is not answered is one more, and an answered one sets the count back. */
function world() {
  const gates = { anthropic: { count: 0, state: "active", down: false, sent: 0 }, deepinfra: { count: 0, state: "active", down: false, sent: 0 } };
  const reads: string[] = [];
  const port = (name: keyof typeof gates) => ({ state: async () => {
    reads.push(name);
    return { provider: name, state: gates[name].state, windowOpen: true, counts: { unsent_streak: gates[name].count } } as never;
  } });
  const call = (name: keyof typeof gates) => {
    const gate = gates[name];
    gate.sent += 1;
    if (gate.down) { gate.count += 1; if (gate.count >= 5) gate.state = "halted"; throw new Error("not reached"); }
    gate.count = 0;
  };
  const judge = (name: keyof typeof gates, modelId: string): PublicationJudgePort => ({ providerRef: name, modelId, async complete({ packet }) {
    try { call(name); } catch { throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED"); }
    return { text: bindJudgeAnswer(ALLOW, packet) };
  } });
  const start = createStartGates({ anthropic: port("anthropic"), deepinfra: port("deepinfra") }, async () => undefined);
  return { gates, reads, start, judge, haiku: judge("anthropic", HAIKU), glm: judge("deepinfra", GLM) };
}

describe("a check nobody waits for, at the gates", () => {
  const check = (w: ReturnType<typeof world>, mine: () => boolean = () => true) => {
    const calls = ownCheckCalls(w.start, mine);
    return judgeParts({ judge: calls.publication([w.haiku])[0]!, backups: calls.publication([w.glm]), deadlineMs: 60_000, maxConcurrentCalls: 1 }, PARTS);
  };

  it("reads the gate's count before its first call and sends every part to the first AI while it answers", async () => {
    const w = world();
    expect((await check(w)).result).toEqual({ outcome: "ALLOW" });
    expect([w.gates.anthropic.sent, w.gates.deepinfra.sent, w.reads[0]]).toEqual([3, 0, "anthropic"]);
  });

  it("a hundred checks through an evening without AIs leave each gate far from its stop, and the next AI is asked instead", async () => {
    const w = world();
    w.gates.anthropic.down = true;
    const first = await check(w);
    expect(first.result).toEqual({ outcome: "ALLOW" });
    // One call to the AI that did not answer, never a second; only calls that left are counted.
    expect([w.gates.anthropic.sent, w.gates.deepinfra.sent, first.judgeCallCount]).toEqual([1, 3, 4]);
    w.gates.deepinfra.down = true;
    for (let tries = 0; tries < 100; tries += 1) expect((await check(w)).result).toMatchObject({ outcome: "UNAVAILABLE" });
    expect(w.gates).toMatchObject({ anthropic: { sent: 1, count: 1, state: "active" }, deepinfra: { count: 1, state: "active" } });
    // Someone else's call was answered: the count is gone, and the check runs again.
    w.gates.anthropic.down = false;
    w.gates.anthropic.count = 0;
    expect((await check(w)).result).toEqual({ outcome: "ALLOW" });
  });

  it("sends nothing once the request is no longer its own, and tells a gate that is open from one that is not", async () => {
    const w = world();
    expect((await check(w, () => false)).result).toMatchObject({ outcome: "UNAVAILABLE" });
    expect(w.gates.anthropic.sent + w.gates.deepinfra.sent).toBe(0);
    expect(await ownCheckCalls(w.start, () => true).anyOpen([HAIKU, GLM])).toBe(true);
    w.gates.anthropic.count = 1;
    expect(await ownCheckCalls(w.start, () => true).anyOpen([HAIKU])).toBe(false);
    expect(await ownCheckCalls(w.start, () => true).anyOpen([HAIKU, GLM])).toBe(true);
  });

  it("the end-of-debate check's calls go by the same rule, a held one marked as never sent", async () => {
    const w = world();
    w.gates.anthropic.count = 2;
    let sent = 0;
    const port: SynthesisCheckPort = { providerRef: "anthropic", modelId: HAIKU, complete: async () => { sent += 1; return { text: "{}" }; } };
    const [guarded] = ownCheckCalls(w.start, () => true).synthesis([port]);
    const failure = await guarded!.complete({ packet: {} as never, signal: AbortSignal.timeout(1_000) }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SynthesisCheckFailure);
    expect(failure).toMatchObject({ code: "TRANSPORT_FAILED", responded: false, refused: true, noBackup: false, notSent: true });
    expect(sent).toBe(0);
  });
});

describe("an answer once given is not asked for again", () => {
  const judge = (steps: readonly boolean[]): PublicationJudgePort & { asked: string[] } => {
    const asked: string[] = [];
    return { providerRef: "test:judge", modelId: "test-model", asked, async complete({ packet }) {
      asked.push(packet.messages[1]!.content);
      if (steps[asked.length - 1] === false) throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true);
      return { text: bindJudgeAnswer(ALLOW, packet) };
    } };
  };
  it("the calls allowed before stand; a changed text and a part that failed are asked", async () => {
    const kept: string[] = [];
    const first = judge([true, false, true]);
    expect((await judgeParts({ judge: first, deadlineMs: 60_000, maxConcurrentCalls: 1, allowed: (key) => kept.push(key) }, PARTS)).result).toMatchObject({ outcome: "UNAVAILABLE" });
    expect(kept).toHaveLength(2);
    const second = judge([]);
    expect(await judgeParts({ judge: second, deadlineMs: 60_000, allowedBefore: new Set(kept) }, PARTS)).toMatchObject({ result: { outcome: "ALLOW" }, judgeCallCount: 1 });
    expect(second.asked[0]).toContain("It should.");
    const changed = judge([]);
    await judgeParts({ judge: changed, deadlineMs: 60_000, allowedBefore: new Set(kept) }, [{ ...PARTS[0]!, text: "Another question?" }, PARTS[1]!, PARTS[2]!]);
    expect(changed.asked).toHaveLength(2);
  });

  it("a check whose every call was allowed before asks nobody and adds no record; a kept copy's key changes with the copy", async () => {
    const records: unknown[] = [];
    const kept = new Set<string>();
    const snapshot = { question: "Should the ferry run at dawn?" } as unknown as PublicDebate;
    const over = { recorder: { record: async (row: unknown) => { records.push(row); } }, clock: () => new Date(), deadlineMs: 60_000 };
    const first = judge([]);
    await createPublicationContentCheck({ ...over, judge: () => first, allowed: (key) => kept.add(key) }).check({ runId: "r", snapshot }).catch(() => undefined);
    const again = judge([]);
    const result = await createPublicationContentCheck({ ...over, judge: () => again, allowedBefore: kept }).check({ runId: "r", snapshot });
    expect([result.outcome, again.asked.length, records.length]).toEqual(["ALLOW", 0, 1]);
    expect(passedCopyKeyOf("a")).not.toBe(passedCopyKeyOf("b"));
  });
});

const RUN = "11111111-1111-4111-8111-111111111111";
const tryOf = (runId: string, tries = 1): PublishRequestTry => ({ claimId: `claim-${runId}`, runId, ownerRef: "o", userId: "u", answerId: "a", answerVersion: 1,
  publicCopyDigest: "0".repeat(64), passedCopyDigest: null, passedCalls: [], tries });

/** A store of due requests: each is due until it is taken. */
function store(due: string[], tries = 1) {
  const log: unknown[] = [];
  let live = true;
  const requests: PublishRequestSweepDeps["requests"] = {
    settle: async () => { log.push("settle"); return 0; },
    readDue: async () => [...due],
    takeTry: async (runId) => { const at = due.indexOf(runId); if (at < 0) return null; due.splice(at, 1); return tryOf(runId, tries); },
    holdTry: async (_runId, _claim, seconds) => { log.push(["hold", seconds]); return live; },
    keepChecks: async (_runId, _claim, kept) => { log.push(["keep", kept.passedCopyDigest, [...kept.passedCalls]]); return live; },
    record: async (_runId, _claim, result: PublishRequestResult) => { log.push(["record", result]); return "RECORDED"; }
  };
  return { requests, log, due, lose: () => { live = false; } };
}
const run = async (s: ReturnType<typeof store>, publishOne: PublishRequestSweepDeps["publishOne"], over: Partial<PublishRequestSweepDeps> = {}) => {
  const sweep = createPublishRequestSweep({ requests: s.requests, publishOne, ...over });
  sweep.wake();
  await sweep.idle();
};

describe("the sweep", () => {
  afterEach(() => { vi.useRealTimers(); });

  it.each<readonly [RequestedPublishOutcome, unknown]>([
    [{ kind: "PUBLISHED" }, null], [{ kind: "NOT_TAKEN" }, null],
    [{ kind: "WAITING_FOR_AIS" }, { stage: "WAITING_FOR_AIS" }], [{ kind: "NEEDS_TEAM", reviewOrigin: 3 }, { stage: "NEEDS_TEAM", reviewOrigin: 3 }],
    [{ kind: "ENDED", reason: "ANSWER_CHANGED" }, { stage: "ENDED", reason: "ANSWER_CHANGED" }],
    [{ kind: "ENDED", reason: "REFUSED", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" } },
      { stage: "ENDED", reason: "REFUSED", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" } }]
  ])("writes how a try ended: %j", async (outcome, written) => {
    const s = store([RUN]);
    await run(s, async () => outcome);
    expect(s.log.filter((line) => Array.isArray(line))).toEqual(written === null ? [] : [["record", written]]);
  });

  it("the site's own failure is not told as busy AIs until it has happened three times in a row; it lets go of its claim soon", async () => {
    for (const tries of [1, 2]) {
      const s = store([RUN], tries);
      await run(s, async () => { throw new Error("no database"); });
      expect(s.log.filter((line) => Array.isArray(line))).toEqual([["hold", 30]]);
    }
    const third = store([RUN], 3);
    await run(third, async () => { throw new Error("no database"); });
    expect(third.log.at(-2)).toEqual(["record", { stage: "WAITING_FOR_AIS" }]);
  });

  it("keeps each allowed answer as it comes, in order, and before the end is written", async () => {
    const s = store([RUN]);
    await run(s, async (_request, hands) => { hands.allowed("k1"); hands.allowed("k2"); await hands.keepPassed("copy"); return { kind: "NEEDS_TEAM", reviewOrigin: 1 }; });
    expect(s.log.filter((line) => Array.isArray(line))).toEqual([["keep", null, ["k1"]], ["keep", null, ["k1", "k2"]], ["keep", "copy", []], ["record", { stage: "NEEDS_TEAM", reviewOrigin: 1 }]]);
  });

  it("an answer still being written when the try ends is written first: the end lets go of the claim it is written under", async () => {
    const s = store([RUN]);
    const keepChecks: typeof s.requests.keepChecks = async (...kept) => {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      return s.requests.keepChecks(...kept);
    };
    await run({ ...s, requests: { ...s.requests, keepChecks } }, async (_request, hands) => { hands.allowed("k1"); return { kind: "WAITING_FOR_AIS" }; });
    expect(s.log.filter((line) => Array.isArray(line))).toEqual([["keep", null, ["k1"]], ["record", { stage: "WAITING_FOR_AIS" }]]);
  });

  it("holds its claim while it works, and knows when it has lost it", async () => {
    vi.useFakeTimers();
    const s = store([RUN]);
    let hands: PublishTryHands | undefined, end!: () => void;
    const working = run(s, async (_request, given) => { hands = given; await new Promise<void>((resolve) => { end = resolve; }); return { kind: "NOT_TAKEN" }; });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(hands!.stillMine()).toBe(true);
    s.lose();
    await vi.advanceTimersByTimeAsync(30_000);
    expect([hands!.stillMine(), s.log.filter((line) => Array.isArray(line)).length]).toEqual([false, 2]);
    end();
    await working;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(s.log.filter((line) => Array.isArray(line))).toHaveLength(2);
  });

  it("works on three at once, one slow check holds back nobody else's press, and each is tried once", async () => {
    const s = store(["a", "b", "c", "d", "e"]);
    let atOnce = 0, most = 0;
    const tried: string[] = [];
    await run(s, async ({ runId }) => { tried.push(runId); most = Math.max(most, ++atOnce); await new Promise((resolve) => setTimeout(resolve, 5)); atOnce -= 1; return { kind: "PUBLISHED" }; });
    expect([most, tried.sort()]).toEqual([3, ["a", "b", "c", "d", "e"]]);
  });

  it("does nothing on a release that does not serve the site, and a database that fails is not asked in a circle", async () => {
    const s = store([RUN]);
    await run(s, async () => ({ kind: "PUBLISHED" }), { current: () => false });
    expect(s.log).toEqual([]);
    let asked = 0;
    await run({ ...s, requests: { ...s.requests, takeTry: async () => { asked += 1; throw new Error("down"); } } }, async () => ({ kind: "PUBLISHED" }));
    expect(asked).toBe(1);
  });
});

describe("one try's two checks", () => {
  const deps = (w: ReturnType<typeof world>, over: Partial<PublishRequestTryDeps> = {}) => {
    const written: string[] = [];
    const asked: Parameters<PublishRequestTryDeps["publications"]["publishRequestedDebate"]>[0][] = [];
    const given: PublishRequestTryDeps = {
      publications: { publishRequestedDebate: async (input) => { asked.push(input); return { kind: "PUBLISHED" }; } }, requests: {} as never, gates: w.start,
      judge: () => w.haiku, backupJudges: [w.glm],
      contentCheck: ({ judge, ...rest }) => createPublicationContentCheck({ ...rest, judge, recorder: { record: async () => { written.push("record"); } }, clock: () => new Date(), deadlineMs: 60_000 }),
      endGate: { repository: { ownerRefOfRun: async () => "o", readInFlightAttempts: async () => [], readRecords: async () => [],
        startPublishAttempt: async () => { written.push("attempt"); return { attemptId: "x" }; }, insertResult: async () => undefined } as never,
      readAnswerVersions: async () => new Map([[1, "text"]]), approvalCovers: async () => false,
      check: { port: () => ({ providerRef: "anthropic", modelId: HAIKU, complete: async () => ({ text: "{}" }) }), deadlineMs: 60_000, recordSpend: async () => undefined,
        priceOf: () => ({ inputUsdPerM: 1, outputUsdPerM: 1 }), clock: () => new Date(), log: () => undefined },
      deadlineMs: 60_000, clock: () => new Date(), sleep: async () => undefined },
      stateOf: async () => "SHOW", withContentLease: (_run, use) => use(), readAnswer: async () => null, ...over
    };
    return { given, written, asked };
  };
  const hands: PublishTryHands = { stillMine: () => true, allowedBefore: new Set(), allowed: () => undefined, keepPassed: async () => undefined };
  const LEASE = { run: <T>(use: () => Promise<T>) => use(), readAnswer: async () => null };

  it("begins neither check while every AI's gate is shut or counting, so an evening of tries leaves no attempt and no record", async () => {
    const w = world();
    w.gates.anthropic.count = 1;
    w.gates.deepinfra.state = "halted";
    const { given, written, asked } = deps(w);
    await createPublishRequestTry(given)(tryOf(RUN), hands);
    const input = asked[0]!;
    expect(await input.contentCheck.check({ runId: RUN, snapshot: {} as never })).toEqual({ outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" });
    expect(await input.endCheck.decide({ runId: RUN, answer: { answer_id: "a", answer_version: 1 } as never, contentLease: LEASE, startedAt: new Date() })).toBe("UNAVAILABLE");
    expect([written, w.gates.anthropic.sent, w.gates.deepinfra.sent]).toEqual([[], 0, 0]);
    w.gates.anthropic.count = 0;
    await input.endCheck.decide({ runId: RUN, answer: { answer_id: "a", answer_version: 1 } as never, contentLease: LEASE, startedAt: new Date() });
    expect(written).toEqual(["attempt"]);
  });
});

describe("what the pages are told", () => {
  const read = { asked_at: "2026-12-23T10:00:00Z", stage_since: "2026-12-23T10:00:00Z", next_try_at: null, reason: null, statement: null, publication_ref: null };
  const statement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
  it("each stage, and for a page that knows only the older wait, only what its words say truly", () => {
    const rows = [
      [null, { state: "NONE" }, null], [{ stage: "CHECKING" }, { state: "CHECKING" }, "WAITING"],
      [{ stage: "WAITING_FOR_AIS", next_try_at: "2026-12-23T10:04:00+00:00" }, { state: "WAITING_FOR_AIS", next_try_at: "2026-12-23T10:04:00.000Z" }, "WAITING"],
      [{ stage: "NEEDS_TEAM" }, { state: "NEEDS_TEAM" }, "APPROVAL_REQUIRED"], [{ stage: "WITH_TEAM" }, { state: "WITH_TEAM" }, "WAITING"],
      [{ stage: "PUBLIC", publication_ref: RUN }, { state: "PUBLIC", public_ref: RUN }, null], [{ stage: "STOPPED" }, { state: "NONE" }, null],
      [{ stage: "ENDED", reason: "REFUSED", statement }, { state: "ENDED", reason: "REFUSED", statement }, "REFUSED"],
      [{ stage: "ENDED", reason: "REFUSED", statement: { outcome: "SOMETHING" } }, { state: "ENDED", reason: "NOT_ALLOWED" }, null],
      [{ stage: "ENDED", reason: "ANSWER_CHANGED" }, { state: "ENDED", reason: "ANSWER_CHANGED" }, "CHANGED"],
      // The older page would say "for example, the session was signed out" here, which is not why.
      [{ stage: "ENDED", reason: "TEAM_REFUSED" }, { state: "ENDED", reason: "TEAM_REFUSED" }, null], [{ stage: "ENDED", reason: "ACCOUNT_LOCKED" }, { state: "ENDED", reason: "ACCOUNT_LOCKED" }, null]
    ] as const;
    for (const [stored, state, older] of rows) {
      const view = publishRequestStateOf(stored === null ? null : { ...read, ...stored } as never);
      expect(view).toEqual(state);
      expect(olderWaitOf(view)?.state ?? null).toBe(older);
    }
  });
});
