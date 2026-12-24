/**
 * The sweep that finishes Make public (apps/api/src/publish-request.ts) and its calls at the spending gates (publication-check/own-calls.ts):
 * no gate is ever sent a call before its count is read, an outage never piles up calls that were not answered, and an answer once given is
 * kept before anything else happens. On the real database: tests/integration/publish-requests-0296.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicDebate } from "@debateai/contract";
import { SYNTHESIS_CHECK_CATEGORIES } from "../../packages/contract/src/synthesis-check.js";
import type { PublishRequestResult, PublishRequestTry } from "@debateai/db";
import { createPublicationContentCheck, judgeParts, passedCopyKeyOf, PublicationJudgeFailure, type PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import { ownCheckCalls } from "../../apps/api/src/publication-check/own-calls.js";
import {
  createPublishRequestSweep, olderWaitOf, PUBLISH_REQUEST_NOT_CHECKED, PUBLISH_REQUEST_STUCK, publishRequestStateOf, type PublishRequestSweepDeps, type PublishTryHands, type RequestedPublishOutcome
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

  it("what passed under one version of the rules does not stand under another, the whole copy and each call", async () => {
    const kept = new Set<string>();
    await judgeParts({ judge: judge([]), deadlineMs: 60_000, allowed: (key) => kept.add(key) }, PARTS);
    vi.resetModules();
    vi.doMock("../../apps/api/src/publication-check/policy.js", async (original) =>
      ({ ...await original<typeof import("../../apps/api/src/publication-check/policy.js")>(), PUBLICATION_CHECK_POLICY_VERSION: "other-rules" }));
    try {
      const later = await import("../../apps/api/src/publication-check/check.js");
      const asked = judge([]);
      await later.judgeParts({ judge: asked, deadlineMs: 60_000, allowedBefore: kept }, PARTS);
      expect([asked.asked.length, later.passedCopyKeyOf("a") === passedCopyKeyOf("a")]).toEqual([PARTS.length, false]);
    } finally {
      vi.doUnmock("../../apps/api/src/publication-check/policy.js");
      vi.resetModules();
    }
  });
});

const RUN = "11111111-1111-4111-8111-111111111111";
const tryOf = (runId: string, tries = 1): PublishRequestTry => ({ claimId: `claim-${runId}`, runId, ownerRef: "o", userId: "u", answerId: "a", answerVersion: 1,
  publicCopyDigest: "0".repeat(64), askedAt: "2026-12-23T10:00:00.123456+00:00", passedCopyDigest: null, passedCalls: [], tries, uselessAnswers: 0, refusedBefore: null });

/** A store of due requests: each is due until it is taken. */
function store(due: string[], tries = 1, uselessAnswers = 0) {
  const log: unknown[] = [];
  let live = true;
  const requests: PublishRequestSweepDeps["requests"] = {
    settle: async () => { log.push("settle"); return 0; },
    readDue: async () => [...due],
    takeTry: async (runId) => { const at = due.indexOf(runId); if (at < 0) return null; due.splice(at, 1); return { ...tryOf(runId, tries), uselessAnswers }; },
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
    [{ kind: "ENDED", reason: "REFUSED", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" }, refused: [{ kind: "QUESTION", refusedFor: ["CONTENT"] }] },
      { stage: "ENDED", reason: "REFUSED", statement: { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" },
        refusal: { refused: [{ kind: "QUESTION", refusedFor: ["CONTENT"] }], copyDigest: "0".repeat(64), askedAt: "2026-12-23T10:00:00.123456+00:00" } }]
  ])("writes how a try ended: %j", async (outcome, written) => {
    const s = store([RUN]);
    await run(s, async () => outcome);
    expect(s.log.filter((line) => Array.isArray(line))).toEqual(written === null ? [] : [["record", written]]);
  });

  it("the site's own failure is told as its own, and to the team once, from the third in a row; before that it lets go of its claim and says nothing", async () => {
    // After an evening without AIs too: only the failures of its own count.
    const s = store([], 12);
    const told: unknown[] = [];
    let failing = true;
    const sweep = createPublishRequestSweep({ requests: s.requests, tellTeam: (...alarm) => { told.push(alarm); }, publishOne: async () => {
      if (failing) throw new Error("no database");
      return { kind: "WAITING_FOR_AIS" };
    } });
    const pass = async () => { s.log.length = 0; s.due.push(RUN); sweep.wake(); await sweep.idle(); return s.log.filter((line) => Array.isArray(line)); };
    const [nothing, ours] = [[["hold", 30]], [["record", { stage: "WAITING_FOR_SITE" }]]];
    expect([await pass(), await pass(), await pass(), await pass()]).toEqual([nothing, nothing, ours, ours]);
    expect(told).toEqual([[PUBLISH_REQUEST_STUCK, { runId: RUN, tries: 12 }]]);
    failing = false;
    await pass();
    failing = true;
    expect(await pass()).toEqual(nothing);
  });

  it("the debate's own check that has still not answered at the third try is an AI that is missing", async () => {
    for (const [tries, written] of [[2, ["hold", 30]], [3, ["record", { stage: "WAITING_FOR_AIS" }]]] as const) {
      const s = store([RUN], tries);
      await run(s, async () => ({ kind: "LATER", ours: false }));
      expect(s.log.filter((line) => Array.isArray(line))).toEqual([written]);
    }
  });

  it("counts a try whose AI answered to no use, and ends at the eighth, telling the team; a request stopped meanwhile tells nobody", async () => {
    for (const [before, written, alarms] of [[0, { stage: "CHECKING" }, []], [6, { stage: "CHECKING" }, []],
      [7, { stage: "ENDED", reason: "NOT_CHECKED" }, [[PUBLISH_REQUEST_NOT_CHECKED, { runId: RUN, tries: 8 }]]]] as const) {
      const s = store([RUN], 30, before);
      const told: unknown[] = [];
      await run(s, async () => ({ kind: "NO_USABLE_ANSWER" }), { tellTeam: (...alarm) => { told.push(alarm); } });
      expect([s.log.filter((line) => Array.isArray(line)), told]).toEqual([[["record", written]], alarms]);
    }
    const stopped = store([RUN], 30, 7);
    const told: unknown[] = [];
    await run({ ...stopped, requests: { ...stopped.requests, record: async () => "NOT_TAKEN" } }, async () => ({ kind: "NO_USABLE_ANSWER" }), { tellTeam: (...alarm) => { told.push(alarm); } });
    expect(told).toEqual([]);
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

describe("an AI that replied, or did not", () => {
  const refusal = (answered: boolean) => new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true, true, false, false, answered);
  /** One try over a check that asks its AIs once each, and a publish path that only runs the two checks. */
  async function tried(judge: PublicationJudgePort, end: SynthesisCheckPort, backups: readonly PublicationJudgePort[] = []) {
    const attempt = createPublishRequestTry({
      publications: { publishRequestedDebate: async (input) => {
        const decided = await input.endCheck.decide({ runId: RUN, answer: { answer_id: "a", answer_version: 1 } as never,
          contentLease: { run: (use) => use(), readAnswer: async () => null }, startedAt: new Date() });
        if (decided !== "PROCEED") return { kind: "WAITING_FOR_AIS" };
        const checked = await input.contentCheck.check({ runId: RUN, snapshot: {} as never });
        return checked.outcome === "ALLOW" ? { kind: "PUBLISHED" } : { kind: "WAITING_FOR_AIS" };
      } }, requests: {} as never, gates: null, judge: () => judge, backupJudges: backups,
      contentCheck: ({ judge: first, backups: next, allowed }) => ({ check: async () =>
        (await judgeParts({ judge: first(), backups: next, deadlineMs: 60_000, maxConcurrentCalls: 1, allowed }, PARTS)).result }),
      endGate: { repository: { ownerRefOfRun: async () => "o", readInFlightAttempts: async () => [], startPublishAttempt: async () => ({ attemptId: "x" }),
        insertResult: async ({ outcome }: { outcome: { verdict: string } }) => { stored = outcome; },
        readRecords: async () => stored === undefined || stored.verdict === "UNAVAILABLE" ? [] : [{ final: true, synthesisOriginVersion: 1, answerVersion: 1, checkedAt: new Date(), outcome: stored }] } as never,
      readAnswerVersions: async () => new Map([[1, "text"]]), approvalCovers: async () => false,
      check: { port: () => end, deadlineMs: 60_000, recordSpend: async () => undefined, priceOf: () => ({ inputUsdPerM: 1, outputUsdPerM: 1 }), clock: () => new Date(), log: () => undefined },
      deadlineMs: 60_000, clock: () => new Date(), sleep: async () => undefined },
      stateOf: async () => "SHOW", withContentLease: (_run, use) => use(), readAnswer: async () => null
    });
    let stored: { verdict: string } | undefined;
    return (await attempt(tryOf(RUN), { stillMine: () => true, allowedBefore: new Set(), allowed: () => undefined, keepPassed: async () => undefined })).kind;
  }
  const judging = (answer: (at: number) => string | Error): PublicationJudgePort => {
    let at = 0;
    return { providerRef: "anthropic", modelId: HAIKU, async complete({ packet }) {
      const said = answer(at++);
      if (said instanceof Error) throw said;
      return { text: bindJudgeAnswer(said, packet) };
    } };
  };
  const ending = (said: string | Error): SynthesisCheckPort => ({ providerRef: "anthropic", modelId: HAIKU, async complete({ packet }) {
    if (said instanceof Error) throw said;
    return { text: bindJudgeAnswer(said, packet) };
  } });
  const CLEAR = JSON.stringify(Object.fromEntries(SYNTHESIS_CHECK_CATEGORIES.map((category) => [category, 0])));

  it.each<readonly [string, PublicationJudgePort, SynthesisCheckPort, string]>([
    ["replies that cannot be read", judging(() => "no"), ending(CLEAR), "NO_USABLE_ANSWER"],
    ["an AI that declines", judging(() => refusal(true)), ending(CLEAR), "NO_USABLE_ANSWER"],
    ["an end-of-debate check whose replies cannot be read", judging(() => ALLOW), ending("no"), "NO_USABLE_ANSWER"],
    ["an end-of-debate check whose AI declines", judging(() => ALLOW), ending(new SynthesisCheckFailure("TRANSPORT_FAILED", true, true, true, false, false, true)), "NO_USABLE_ANSWER"],
    ["no reply at all", judging(() => refusal(false)), ending(CLEAR), "WAITING_FOR_AIS"],
    ["an end-of-debate check with no reply", judging(() => ALLOW), ending(new SynthesisCheckFailure("TRANSPORT_FAILED", true, true)), "WAITING_FOR_AIS"],
    ["one part more that passed, beside a reply that cannot be read", judging((at) => at === 0 ? ALLOW : "no"), ending(CLEAR), "WAITING_FOR_AIS"],
    ["answers", judging(() => ALLOW), ending(CLEAR), "PUBLISHED"]
  ])("%s", async (_what, judge, end, kind) => { expect(await tried(judge, end)).toBe(kind); });

  it("a backup's useless reply counts as the first AI's does", async () => {
    expect(await tried(judging(() => new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED", true)), ending(CLEAR),
      [{ ...judging(() => "no"), providerRef: "deepinfra", modelId: GLM }])).toBe("NO_USABLE_ANSWER");
  });
});

describe("what the pages are told", () => {
  const read = { asked_at: "2026-12-23T10:00:00Z", stage_since: "2026-12-23T10:00:00Z", next_try_at: null, reason: null, statement: null, publication_ref: null, same_text: false };
  const statement = { outcome: "BLOCK", parts: ["QUESTION"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
  it("each stage, and for a page that knows only the older wait, only what its words say truly", () => {
    const rows = [
      [null, { state: "NONE" }, null], [{ stage: "CHECKING" }, { state: "CHECKING" }, "WAITING"],
      [{ stage: "WAITING_FOR_AIS", next_try_at: "2026-12-23T10:04:00+00:00" }, { state: "WAITING_FOR_AIS", next_try_at: "2026-12-23T10:04:00.000Z" }, "WAITING"],
      [{ stage: "WAITING_FOR_SITE" }, { state: "WAITING_FOR_SITE" }, "WAITING"], [{ stage: "ENDED", reason: "NOT_CHECKED" }, { state: "ENDED", reason: "NOT_CHECKED" }, "NOT_CHECKED"],
      [{ stage: "NEEDS_TEAM" }, { state: "NEEDS_TEAM" }, "APPROVAL_REQUIRED"], [{ stage: "WITH_TEAM" }, { state: "WITH_TEAM" }, "WAITING"],
      [{ stage: "PUBLIC", publication_ref: RUN }, { state: "PUBLIC", public_ref: RUN }, null], [{ stage: "STOPPED" }, { state: "NONE" }, null],
      [{ stage: "ENDED", reason: "REFUSED", statement }, { state: "ENDED", reason: "REFUSED", statement }, "REFUSED"],
      [{ stage: "ENDED", reason: "REFUSED", statement, same_text: true }, { state: "ENDED", reason: "REFUSED", statement, same_text: true }, "REFUSED"],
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
