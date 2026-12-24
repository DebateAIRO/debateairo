// HOW A ONE-COMPANY DEBATE ASKS ANOTHER COMPANY'S AI TO CHECK (apps/runner/src/other-company-checkers.ts), over the two REAL gate programs
// (offline): however many checks of however many debates want an AI whose company cannot be reached, its gate counts at most one more
// undelivered call, none when it already counts one, and stays open; and the preview's call policy sends such a check once.
import { afterEach, describe, expect, it, vi } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import {
  PreviewGateUnsent, PreviewUnbilledRefusal, PreviewVendorRefusedUnbilled, ProviderCallFailedError, ProviderContentUnacceptedError,
  buildFramedPrompt, parsePreviewProviderTestConfig, withPreviewProviderCallPolicy, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway
} from "@debateai/providers";
import { STORY_CHECKER_V4_CONTRACT_ID } from "@debateai/story";
import { OTHER_COMPANY_NOT_ASKED, neverAsked, notAskedAsFailed, type OtherCompanyCheckers } from "../../apps/runner/src/other-company-checkers.js";
import { gateStateFor, otherCompanyCheckersOf, realGates, type NamedForTest, type RealGate } from "../support/other-company-gates.js";

const HAIKU = "preview:claude-haiku-5-5";
const MIMO = "preview:mimo-v2-6-pro";
const QWEN = "preview:qwen-3-8-flash";
const DEEPSEEK_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const MODEL_OF: Readonly<Record<string, string>> = { [HAIKU]: "claude-haiku-5-5", [MIMO]: "XiaomiMiMo/MiMo-V2.6-Pro", [QWEN]: "Qwen/Qwen3.8-Flash" };
const GATE_OF: Readonly<Record<string, RealGate>> = { [HAIKU]: "anthropic", [MIMO]: "deepinfra", [QWEN]: "deepinfra" };
const named = (ref: string, seenAt = 1): NamedForTest => ({ providerRef: ref, maker: `maker of ${ref}`, model: MODEL_OF[ref]!, seenAt });
const REQUEST = { runId: "run", subjectItemId: "item", callSiteKey: "JUDGE:review:one" } as unknown as ProviderCallRequest;
const RESULT = { content: "{}" } as unknown as ProviderCallResult;
const failed = (cause: unknown): ProviderCallFailedError => new ProviderCallFailedError(cause, 1, "FAILED", "row");
const settled = async (calls: readonly Promise<unknown>[]) => (await Promise.allSettled(calls)).map((end) => end.status === "fulfilled" ? "ANSWERED"
  : end.reason instanceof TypedDomainError && end.reason.code === OTHER_COMPANY_NOT_ASKED ? "NOT_ASKED" : "FAILED");
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

let gates: ReturnType<typeof realGates> | undefined;
afterEach(() => { gates?.close(); gates = undefined; vi.useRealTimers(); });

/** An AI's gateway whose calls leave through its real gate; `reached` false: the gate cannot connect to its company. */
const through = (ref: string, reached: () => boolean): ProviderGateway => ({ call: async () => {
  const answered = await gates!.call(GATE_OF[ref]!, MODEL_OF[ref]!, reached());
  await pause(5);
  if (answered !== "ANSWERED") throw failed(new PreviewGateUnsent());
  return RESULT;
} });
const asks = (checkers: OtherCompanyCheckers, runId: string, ref: string, provider: ProviderGateway) =>
  checkers.inTurn(runId, ref, checkers.guarded(runId, ref, provider));

describe("an AI whose company cannot be reached, asked by every check at once", () => {
  it("adds one undelivered call to its gate, whatever the number of checks and of debates; the gate stays open", async () => {
    gates = realGates();
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU)], gates.readGate);
    const ends = await settled(["a", "b", "c"].flatMap((run) => Array.from({ length: 20 }, () => asks(checkers, run, HAIKU, through(HAIKU, () => false)).call(REQUEST))));
    expect(ends.filter((end) => end === "FAILED")).toHaveLength(1);
    expect(ends.filter((end) => end === "NOT_ASKED")).toHaveLength(59);
    expect(checkers.askableNow("a")).toEqual([]);
    expect(await settled([asks(checkers, "later", HAIKU, through(HAIKU, () => false)).call(REQUEST)])).toEqual(["NOT_ASKED"]);
    expect(gates.sent.anthropic).toHaveLength(1);
    expect(await gates.figures("anthropic")).toEqual({ state: "active", reason: null, count: 1 });
  });

  it("goes away after it answered, with the checks of three debates waiting to leave: one undelivered call, though the gate would count each of those sent at once", async () => {
    gates = realGates();
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU)], gates.readGate);
    let answered = 0;
    const calls = ["a", "b", "c"].flatMap((run) => Array.from({ length: 6 }, () =>
      asks(checkers, run, HAIKU, through(HAIKU, () => (answered += 1) <= 2)).call(REQUEST)));
    const ends = await settled(calls);
    expect([ends.filter((end) => end === "ANSWERED").length, ends.filter((end) => end === "FAILED").length]).toEqual([2, 1]);
    expect(gates.unreached("anthropic")).toBe(1);
    expect(await gates.figures("anthropic")).toEqual({ state: "active", reason: null, count: 1 });
    // What the spacing is for: the same calls sent in one moment, each lost at once, close the gate.
    await Promise.all(Array.from({ length: 6 }, () => gates!.call("anthropic", MODEL_OF[HAIKU]!, false)));
    expect(await gates.figures("anthropic")).toMatchObject({ state: "halted", count: 5 });
  }, 20_000);

  it("two AIs behind one gate, which also carries the company that writes: one undelivered call between them", async () => {
    gates = realGates();
    const checkers = otherCompanyCheckersOf(() => [named(MIMO), named(QWEN), named(HAIKU)], gates.readGate);
    await gates.call("deepinfra", DEEPSEEK_MODEL, true);
    const ends = await settled([MIMO, QWEN, HAIKU, MIMO, QWEN, HAIKU].map((ref) => asks(checkers, "run", ref, through(ref, () => false)).call(REQUEST)));
    expect(ends.filter((end) => end === "FAILED")).toHaveLength(2);
    expect([gates.unreached("deepinfra"), gates.unreached("anthropic")]).toEqual([1, 1]);
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 1 });
  });

  it("a gate that already counts undelivered calls (1, 3 or 4), or is stopped, or cannot be read, is not called at all", async () => {
    for (const before of [1, 3, 4, 5]) {
      gates = realGates();
      await gates.alreadyAt("anthropic", MODEL_OF[HAIKU]!, before);
      const checkers = otherCompanyCheckersOf(() => [named(HAIKU)], gates.readGate);
      expect(await settled(Array.from({ length: 4 }, () => asks(checkers, "run", HAIKU, through(HAIKU, () => false)).call(REQUEST))), String(before))
        .toEqual(Array.from({ length: 4 }, () => "NOT_ASKED"));
      expect(gates.sent.anthropic, String(before)).toEqual([]);
      expect(await gates.figures("anthropic")).toMatchObject({ state: before === 5 ? "halted" : "active", count: before });
      gates.close();
    }
    const never = vi.fn(async () => RESULT);
    for (const state of [gateStateFor("anthropic", { state: "halted" }), gateStateFor("anthropic", { windowOpen: false }), gateStateFor("deepinfra"), null]) {
      const checkers = otherCompanyCheckersOf(() => [named(HAIKU)], async () => { if (state === null) throw new Error("no answer"); return state; });
      expect(await settled([asks(checkers, "run", HAIKU, { call: never }).call(REQUEST)])).toEqual(["NOT_ASKED"]);
      expect(checkers.askableNow("run")).toEqual([]);
    }
    expect(never).not.toHaveBeenCalled();
  });

  it("is asked again once it is named on a look made after the failure, and not on an older one", async () => {
    gates = realGates();
    let seenAt = Date.now();
    let reached = false;
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU, seenAt)], gates.readGate);
    const ask = () => settled([asks(checkers, "run", HAIKU, through(HAIKU, () => reached)).call(REQUEST)]);
    await pause(5);
    expect(await ask()).toEqual(["FAILED"]);
    reached = true;
    expect(await ask()).toEqual(["NOT_ASKED"]);
    // The good look itself went through the gate and was answered.
    await gates.call("anthropic", MODEL_OF[HAIKU]!, true);
    await pause(1_100);
    seenAt = Date.now();
    expect(checkers.askableNow("run")).toHaveLength(1);
    expect(await ask()).toEqual(["ANSWERED"]);
    expect(await gates.figures("anthropic")).toMatchObject({ state: "active", count: 0 });
  });
});

describe("when a call leaves, and what passes an AI over", () => {
  const slow = () => {
    const ends: ((error?: unknown) => void)[] = [];
    const provider: ProviderGateway = { call: () => new Promise((resolve, reject) => { ends.push((error) => error === undefined ? resolve(RESULT) : reject(error)); }) };
    return { ends, provider };
  };

  /** The checks of one debate by one AI: how many have a place in the lane, and how many calls left. */
  const debate = (checkers: OtherCompanyCheckers, runId: string, ref: string, provider: ProviderGateway) => {
    const seen = { inLane: 0 };
    const lane = checkers.guarded(runId, ref, provider);
    return { seen, asked: checkers.inTurn(runId, ref, { call: (request) => { seen.inLane += 1; return lane.call(request); } }) };
  };

  it("the first goes alone and the debate's others hold no place; once it is answered they leave a second apart, none waiting for another's end, another debate's too", async () => {
    vi.useFakeTimers();
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU)]);
    const { ends, provider } = slow();
    const one = debate(checkers, "one", HAIKU, provider);
    const two = debate(checkers, "two", HAIKU, provider);
    const calls = [...Array.from({ length: 4 }, () => one.asked.call(REQUEST)), ...Array.from({ length: 3 }, () => two.asked.call(REQUEST))];
    await vi.advanceTimersByTimeAsync(5_000);
    expect([one.seen.inLane, two.seen.inLane, ends.length]).toEqual([1, 1, 1]);
    ends[0]!();
    await vi.advanceTimersByTimeAsync(1);
    expect([one.seen.inLane, two.seen.inLane, ends.length]).toEqual([4, 3, 2]);
    await vi.advanceTimersByTimeAsync(998);
    expect(ends).toHaveLength(2);
    for (let left = 3; left <= 7; left += 1) {
      await vi.advanceTimersByTimeAsync(left === 3 ? 2 : 1_000);
      expect(ends).toHaveLength(left);
    }
    ends.slice(1).forEach((end) => end());
    expect(await settled(calls)).toEqual(calls.map(() => "ANSWERED"));
    // Nobody wants the gate any more: the next first goes alone again.
    await vi.advanceTimersByTimeAsync(1_000);
    const later = [one.asked.call(REQUEST), one.asked.call(REQUEST)];
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ends).toHaveLength(8);
    ends[7]!();
    await vi.advanceTimersByTimeAsync(1);
    expect(ends).toHaveLength(9);
    ends[8]!();
    expect(await settled(later)).toEqual(["ANSWERED", "ANSWERED"]);
  });

  it("without news for its turn's seconds the others leave too; a first that is lost takes them all with it, unsent", async () => {
    vi.useFakeTimers();
    for (const lost of [false, true]) {
      const checkers = otherCompanyCheckersOf(() => [named(HAIKU)]);
      const { ends, provider } = slow();
      const { asked } = debate(checkers, "one", HAIKU, provider);
      const calls = Array.from({ length: 5 }, () => asked.call(REQUEST));
      const over = settled(calls);
      await vi.advanceTimersByTimeAsync(7_000 - 1);
      expect(ends).toHaveLength(1);
      if (lost) ends[0]!(failed(new PreviewGateUnsent()));
      await vi.advanceTimersByTimeAsync(2);
      expect(ends).toHaveLength(lost ? 1 : 2);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(ends).toHaveLength(lost ? 1 : 5);
      if (!lost) ends.forEach((end) => end());
      expect(await over).toEqual(lost ? ["FAILED", ...Array.from({ length: 4 }, () => "NOT_ASKED")] : calls.map(() => "ANSWERED"));
    }
  });

  it("after a loss the next first goes alone again, also when an answer to a call from before the loss comes in", async () => {
    vi.useFakeTimers();
    let seenAt = 1;
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU, seenAt)]);
    const { ends, provider } = slow();
    const { asked } = debate(checkers, "one", HAIKU, provider);
    const calls = [asked.call(REQUEST), asked.call(REQUEST), asked.call(REQUEST)];
    // The lost one is read at the end; until then its rejection has a reader here.
    calls[1]!.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(ends).toHaveLength(3);
    ends[1]!(failed(new PreviewGateUnsent()));
    await vi.advanceTimersByTimeAsync(1);
    seenAt = Date.now() + 1;
    calls.push(asked.call(REQUEST), asked.call(REQUEST));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ends).toHaveLength(4);
    ends[0]!();
    // Longer than two calls are apart, shorter than a first is waited for.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(ends).toHaveLength(4);
    ends[3]!();
    await vi.advanceTimersByTimeAsync(1);
    expect(ends).toHaveLength(5);
    ends[2]!();
    ends[4]!();
    expect(await settled(calls)).toEqual(["ANSWERED", "FAILED", "ANSWERED", "ANSWERED", "ANSWERED"]);
  });

  it("tells who answered and when that call left, and who dropped out of which debate: never for a call not made, nor for money, a limit or an error of ours", async () => {
    vi.useFakeTimers();
    const told: string[] = [];
    const began = Date.now();
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU), named(MIMO)], undefined, {
      answered: (ref, leftAt) => { told.push(`${ref} answered ${String(leftAt - began)}`); },
      droppedOut: (runId, ref) => { told.push(`${ref} out of ${runId}`); }
    });
    const ends = async (ref: string, error: Error | null, after = 0): Promise<readonly string[]> => {
      told.length = 0;
      const over = settled([asks(checkers, "one", ref, { call: async () => { await pause(after); if (error !== null) throw error; return RESULT; } }).call(REQUEST)]);
      await vi.advanceTimersByTimeAsync(after + 1_000);
      await over;
      return [...told];
    };
    expect(await ends(HAIKU, null, 3_000)).toEqual([`${HAIKU} answered 0`]);
    expect(await ends(HAIKU, new ProviderContentUnacceptedError(1, "SCHEMA_FAILED" as never, "unusable", "artifact", "row"))).toEqual([`${HAIKU} answered 4000`]);
    for (const error of [failed(new PreviewUnbilledRefusal()), new TypedDomainError("PERSON_ALLOWANCE_REACHED", "their limit"), new Error("ours"),
      new TypedDomainError("CALL_LANE_STOPPED", "the debate ended")]) expect(await ends(HAIKU, error), String(error)).toEqual([]);
    expect(await ends(HAIKU, failed(new TypedDomainError("PROVIDER_HTTP_ERROR", "500")))).toEqual([`${HAIKU} out of one`]);
    expect(await ends(HAIKU, null)).toEqual([]);
    expect(await ends(MIMO, new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "its gate's day"))).toEqual([]);
    expect(checkers.askableNow("one")).toEqual([]);
  });

  it("an address that does not answer: the calls that left before the gate gave up on the first count with it, and one more at most leaves", async () => {
    vi.useFakeTimers();
    for (const givesUpAfter of [15_000, 30_000, 45_000, 60_000]) {
      const checkers = otherCompanyCheckersOf(() => [named(HAIKU)]);
      const left: number[] = [];
      const lost: { leftAt: number; at: number }[] = [];
      const began = Date.now();
      const calls = Array.from({ length: 30 }, () => asks(checkers, "run", HAIKU, { call: async () => {
        const leftAt = Date.now() - began;
        left.push(leftAt);
        await pause(givesUpAfter);
        lost.push({ leftAt, at: Date.now() - began });
        // The news of it takes a moment to come back from the gate.
        await pause(200);
        throw failed(new PreviewGateUnsent());
      } }).call(REQUEST));
      const ends = settled(calls);
      await vi.advanceTimersByTimeAsync(givesUpAfter * 3);
      expect((await ends).filter((end) => end === "FAILED")).toHaveLength(left.length);
      expect(Math.max(...left)).toBeLessThan(givesUpAfter + 200);
      // As the gate counts: a call it had taken in before it last counted a loss is not counted again.
      let countedAt = Number.NEGATIVE_INFINITY;
      let count = 0;
      for (const call of lost) if (call.leftAt >= countedAt) { count += 1; countedAt = call.at; }
      expect(count).toBeLessThanOrEqual(2);
    }
  });

  it("a check that waited for a place looks again just before it leaves", async () => {
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU)]);
    const sent = vi.fn(async () => { throw failed(new PreviewGateUnsent()); });
    let place = (): void => undefined;
    const waited = new Promise<void>((resolve) => { place = resolve; });
    const guarded = checkers.guarded("one", HAIKU, { call: sent });
    const waiting = checkers.inTurn("run", HAIKU, { call: async (request) => { await waited; return guarded.call(request); } }).call(REQUEST);
    expect(await settled([asks(checkers, "two", HAIKU, { call: sent }).call(REQUEST)])).toEqual(["FAILED"]);
    place();
    expect(await settled([waiting])).toEqual(["NOT_ASKED"]);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("one whose reading of the gate outlasted its turn still leaves a second after the one that left meanwhile", async () => {
    vi.useFakeTimers();
    let reads = 0;
    const checkers = otherCompanyCheckersOf(() => [named(HAIKU)], async () => {
      if ((reads += 1) === 1) await pause(7_500);
      return gateStateFor("anthropic");
    });
    const began = Date.now();
    const left: number[] = [];
    const calls = [1, 2].map(() => checkers.guarded("run", HAIKU, { call: async () => { left.push(Date.now() - began); await pause(20_000); return RESULT; } }).call(REQUEST));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await settled(calls)).toEqual(["ANSWERED", "ANSWERED"]);
    expect(left).toEqual([7_000, 8_000]);
  });

  it("one that waited for its gate's state meets what was lost meanwhile, whichever AI behind that gate lost it", async () => {
    let read = async (): Promise<ReturnType<typeof gateStateFor>> => gateStateFor("deepinfra");
    const checkers = otherCompanyCheckersOf(() => [named(MIMO), named(QWEN)], () => read());
    const { ends, provider } = slow();
    const first = checkers.guarded("run", MIMO, { call: async () => RESULT });
    // Another check still under way keeps the gate's word that its calls may leave together.
    const kept = checkers.inTurn("run", MIMO, { call: async (request) => { await first.call(request); await pause(4_000); return RESULT; } }).call(REQUEST);
    await pause(5);
    const losing = asks(checkers, "run", MIMO, provider).call(REQUEST);
    const lost = settled([losing]);
    await pause(1_100);
    expect(ends).toHaveLength(1);
    let answer = (): void => undefined;
    read = () => new Promise((resolve) => { answer = () => { resolve(gateStateFor("deepinfra")); }; });
    const sent = vi.fn(async () => RESULT);
    const waiting = settled([asks(checkers, "run", QWEN, { call: sent }).call(REQUEST)]);
    await pause(1_100);
    ends[0]!(failed(new PreviewGateUnsent()));
    expect(await lost).toEqual(["FAILED"]);
    answer();
    expect(await waiting).toEqual(["NOT_ASKED"]);
    expect(sent).not.toHaveBeenCalled();
    await kept;
  });

  it("no answer passes the AI over for every debate; an unusable reply, full places, a person's limit and an error of ours only end that check", async () => {
    const PASSED = [failed(new TypedDomainError("PROVIDER_HTTP_ERROR", "500")), failed(new PreviewVendorRefusedUnbilled()),
      new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "its gate's day")];
    const KEPT = [new ProviderContentUnacceptedError(1, "SCHEMA_FAILED" as never, "unusable", "artifact", "row"),
      failed(new PreviewUnbilledRefusal()), new TypedDomainError("PERSON_ALLOWANCE_REACHED", "their limit"),
      new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "this debate's"), new Error("ours")];
    for (const [errors, left] of [[PASSED, [QWEN]], [KEPT, [MIMO, QWEN]]] as const) for (const error of errors) {
      const checkers = otherCompanyCheckersOf(() => [named(MIMO), named(QWEN)]);
      const ended = await asks(checkers, "one", MIMO, { call: async () => { throw error; } }).call(REQUEST).then(() => null, (reason: unknown) => reason);
      expect(ended, String(error)).toBe(error);
      expect(checkers.askableNow("another").map((checker) => checker.providerRef), String(error)).toEqual(left);
    }
  });

  it("an AI nobody names is never called", async () => {
    const never = vi.fn(async () => RESULT);
    expect(await settled([asks(otherCompanyCheckersOf(() => []), "run", HAIKU, { call: never }).call(REQUEST), neverAsked(HAIKU).call(REQUEST)]))
      .toEqual(["NOT_ASKED", "NOT_ASKED"]);
    expect(never).not.toHaveBeenCalled();
  });
});

describe("the preview's call policy and a check marked for one send", () => {
  const MODEL = "zai-org/GLM-5.3-Flash";
  const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({ deployment: "v3-preview", free_model_ids: [MODEL], requested_thinking_level: "high",
    budget_socket: "/run/debateai-v3-preview/provider-budget.sock", scope_id: "preview-single-send" }))!;
  const framed = buildFramedPrompt({ contract: { contractId: STORY_CHECKER_V4_CONTRACT_ID, instruction: "Check the story.", answerForm: "One JSON object." },
    material: [{ name: "story_material", content: "One position." }] });
  const REVIEW = { ...REQUEST, role: "JUDGE", lane: "body", bound: { maxAttempts: 3, tokenCeiling: 2_048, deadlineMs: 5_000 }, contractHash: "c",
    providerRef: MIMO, packet: framed.packet } as unknown as ProviderCallRequest;
  const STORY_CHECK = { ...REVIEW, callSiteKey: "STORY:CHECKER:1", role: "EVALUATOR", lane: "story", preferredResponseFormat: "json_object", packet: framed.packet,
    classifyContent: () => ({ parseStatus: "OK" }), buildRepairPacket: () => framed.packet } as unknown as ProviderCallRequest;
  const sends = async (request: ProviderCallRequest, cause: Error) => {
    const seen: ProviderCallRequest[] = [];
    const sleep = vi.fn(async () => undefined);
    const admit = vi.fn(async () => undefined);
    const busy = { admit, answered: () => undefined, refusedBusy: async () => "PROBE", probeOutcome: () => undefined } as never;
    await withPreviewProviderCallPolicy({ call: async (sent) => { seen.push(sent); throw failed(cause); } }, CONFIG, { model: MODEL }, { sleep, busy })
      .call(request).catch(() => undefined);
    return { seen, slept: sleep.mock.calls.length, admitted: admit.mock.calls.length };
  };

  it("is sent once, waits for nothing, and only a refused reply gets its repair; every other call keeps its resend", async () => {
    for (const cause of [new PreviewGateUnsent(), new PreviewVendorRefusedUnbilled(), new PreviewUnbilledRefusal()]) {
      const kept = await sends(REVIEW, cause);
      expect([kept.seen.length, kept.slept, kept.admitted]).toEqual([2, 1, 1]);
      const once = await sends({ ...REVIEW, singleSend: true }, cause);
      expect([once.seen.length, once.slept, once.admitted]).toEqual([1, 0, 0]);
    }
    const [story] = (await sends(STORY_CHECK, new PreviewGateUnsent())).seen;
    const [once] = (await sends({ ...STORY_CHECK, singleSend: true }, new PreviewGateUnsent())).seen;
    expect(once!.maxAttemptsThisCall).toBe(story!.maxAttemptsThisCall);
    expect([story!.retryOnlyAfterContentRejection, once!.retryOnlyAfterContentRejection]).toEqual([undefined, true]);
  });
});

describe("an AI not asked, for the steps that only know a call that failed", () => {
  it("is a call that failed, as when the day's cost limit held it; an answer and every other failure pass as they are", async () => {
    const through = (error?: unknown) => notAskedAsFailed({ call: async () => { if (error !== undefined) throw error; return RESULT; } }).call(REQUEST);
    expect(await through()).toBe(RESULT);
    for (const code of [OTHER_COMPANY_NOT_ASKED, "DAILY_COST_ENVELOPE_REACHED"]) {
      await expect(through(new TypedDomainError(code, "held")), code).rejects.toBeInstanceOf(ProviderCallFailedError);
    }
    for (const error of [failed(new Error("late")), new TypedDomainError("SOMETHING_ELSE", "other"), new Error("plain")]) await expect(through(error)).rejects.toBe(error);
  });
});
