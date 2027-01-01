import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { WebSearchCostSeam } from "@debateai/budget";
import type { PerplexitySearchPort, ProviderCallRequest, ProviderCallResult } from "@debateai/providers";
import { createRunnerAskedStop, RUNNER_ASKED_STOP_TIMING, withCountedSearches } from "../../apps/runner/src/asked-stop.js";
import { countModelCalls, createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";

const T = RUNNER_ASKED_STOP_TIMING;
const settle = () => new Promise<void>((done) => { setImmediate(done); });

function stopped() {
  let now = 0;
  let waiting: { at: number; wake: () => void }[] = [];
  const signal = createRunnerRetirementSignal(), calls = createModelCallCounter(), executions = createTaskExecutionCounter();
  const lines: Readonly<Record<string, string | number>>[] = [];
  const end = vi.fn();
  const stop = createRunnerAskedStop({ signal, calls, executions, log: (line) => { lines.push(line); }, end,
    clock: { now: () => now, wait: (ms) => new Promise((wake) => { waiting.push({ at: now + ms, wake }); }) } });
  const advance = async (ms: number) => {
    const until = now + ms;
    for (;;) {
      await settle();
      const next = [...waiting].sort((left, right) => left.at - right.at)[0];
      if (next === undefined || next.at > until) break;
      waiting = waiting.filter((entry) => entry !== next);
      now = next.at;
      next.wake();
    }
    now = until;
    await settle();
  };
  return { stop, signal, calls, executions, lines, end, advance, last: () => lines.at(-1) };
}
const pending = async (promise: Promise<unknown>): Promise<boolean> => {
  const settled = await Promise.race([promise.then(() => true, () => true), settle().then(settle).then(() => false)]);
  return !settled;
};

describe("a stop someone asks the runner for", () => {
  it("waits longer than the longest call and its one resend", () => {
    // The longest call is the 21 minutes of a gate, and a refusal that cost nothing is asked again a minute later.
    expect(T.limitMs).toBe(23 * 60 * 1_000);
    expect(T.limitMs).toBeGreaterThan(1_260_000 + 60_000);
  });

  it("turns both stops on at once, says what it waits for every ten seconds, and ends once the calls are recorded", async () => {
    const s = stopped();
    const leave = s.calls.enter();
    s.stop.ask();
    expect([s.signal.claimsStopped(), s.signal.callsStopped(), s.stop.asked()]).toEqual([true, true, true]);
    await s.advance(25_000);
    expect(s.lines).toEqual([0, 1, 2].map(() => ({ kind: "DEBATEAI_RUNNER_STOP", event: "RUNNER_STOPPING", calls: 1, tasks: 0 })));
    leave();
    await s.advance(T.quietMs - T.checkMs);
    expect(s.end).not.toHaveBeenCalled();
    await s.advance(T.checkMs * 2);
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(s.last()).toEqual({ kind: "DEBATEAI_RUNNER_STOP", event: "RUNNER_STOP_CALLS_RECORDED", calls: 0, recorded: 0, notWritten: 0, onCostPage: 0 });
  });

  it("starts its quiet time again when a call follows the last one", async () => {
    const s = stopped();
    const first = s.calls.enter();
    s.stop.ask();
    await s.advance(1_000);
    first();
    await s.advance(T.quietMs - T.checkMs);
    const second = s.calls.enter();
    await s.advance(10 * T.quietMs);
    expect(s.end).not.toHaveBeenCalled();
    second();
    await s.advance(T.quietMs + T.checkMs);
    expect(s.end).toHaveBeenCalledTimes(1);
  });

  it("gives a task fifteen seconds after the last call, no more: a task that waits before a send never ends", async () => {
    const s = stopped();
    s.executions.enter();
    s.stop.ask();
    await s.advance(T.tasksMs - T.checkMs);
    expect(s.end).not.toHaveBeenCalled();
    await s.advance(T.checkMs * 2);
    expect(s.end).toHaveBeenCalledTimes(1);
  });

  it("cuts what is still open at the limit, once, and says how many", async () => {
    const s = stopped();
    s.calls.enter(); s.calls.enter();
    s.stop.ask();
    await s.advance(T.limitMs - T.checkMs);
    expect(s.end).not.toHaveBeenCalled();
    expect(s.stop.cut.aborted).toBe(false);
    await s.advance(T.checkMs * 4 + T.cutMs);
    expect(s.stop.cut.aborted).toBe(true);
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(s.last()).toEqual({ kind: "DEBATEAI_RUNNER_STOP", event: "RUNNER_STOP_CALLS_CUT", calls: 2, recorded: 0, notWritten: 0, onCostPage: 0 });
  });

  it("a second ask within a second is the same ask; a later one cuts what is open and ends it", async () => {
    const s = stopped();
    s.calls.enter();
    s.stop.ask();
    await s.advance(T.secondSignalMs - 1);
    s.stop.ask();
    expect(s.end).not.toHaveBeenCalled();
    expect(s.stop.cut.aborted).toBe(false);
    await s.advance(1);
    s.stop.ask();
    s.stop.ask();
    // Cut in that moment; what is written of a cut call gets a few seconds, no more.
    expect(s.stop.cut.aborted).toBe(true);
    await s.advance(T.cutMs);
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(s.last()).toMatchObject({ event: "RUNNER_STOP_CALLS_CUT", calls: 1 });
  });

  it("asked for while this release's last-hours stop already waits for its calls, it waits for the same calls and ends", async () => {
    const s = stopped();
    s.signal.stopClaims(); s.signal.stopCalls();
    const leave = s.calls.enter();
    s.stop.ask();
    await s.advance(60_000);
    expect(s.end).not.toHaveBeenCalled();
    leave();
    await s.advance(T.quietMs + T.checkMs);
    expect(s.end).toHaveBeenCalledTimes(1);
    expect(s.last()).toMatchObject({ event: "RUNNER_STOP_CALLS_RECORDED" });
  });

  it("with the database away the call's record cannot be written, its call ends in that error, and the process still ends", async () => {
    const s = stopped();
    let reply: () => void = () => undefined;
    const call = countModelCalls({ async call() {
      await new Promise<void>((done) => { reply = done; });
      throw Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
    } }, s.calls, s.stop).call({} as ProviderCallRequest);
    s.stop.ask();
    const heard = expect(call).rejects.toMatchObject({ code: "ECONNREFUSED" });
    await s.advance(30_000);
    expect(s.end).not.toHaveBeenCalled();
    reply();
    await heard;
    await s.advance(T.quietMs + T.checkMs);
    expect(s.end).toHaveBeenCalledTimes(1);
  });

  for (const [name, beforeEnd] of [["never ends", () => new Promise<never>(() => undefined)], ["fails", () => Promise.reject(new Error("closed"))]] as const) {
    it(`a last write that ${name} does not keep the process up`, async () => {
      let now = 0;
      const end = vi.fn();
      const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls: createModelCallCounter(), executions: createTaskExecutionCounter(), log: () => undefined,
        beforeEnd, end, clock: { now: () => now, wait: async (ms) => { now += ms; await settle(); } } });
      stop.ask();
      for (let turn = 0; turn < 40 && end.mock.calls.length === 0; turn += 1) await settle();
      expect(end).toHaveBeenCalledTimes(1);
      expect(now).toBeLessThanOrEqual(T.quietMs + T.checkMs + T.cutMs);
    });
  }

  it("a line that cannot be written changes nothing", async () => {
    const end = vi.fn();
    const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls: createModelCallCounter(), executions: createTaskExecutionCounter(),
      log: () => { throw new Error("closed"); }, end, timing: { ...T, quietMs: 0, checkMs: 1 } });
    stop.ask();
    await settle(); await settle();
    expect(end).toHaveBeenCalledTimes(1);
  });
});

describe("nothing is sent once the stop was asked for", () => {
  const answered = {} as ProviderCallResult;

  it("a call's next try waits for good and leaves the count; the caller hears no failure", async () => {
    const s = stopped();
    const sends: number[] = [];
    let reply: () => void = () => undefined;
    const own = vi.fn();
    const gateway = countModelCalls({ async call(request: ProviderCallRequest) {
      for (const attempt of [1, 2]) {
        await request.admitAttempt?.({ attempt } as never);
        sends.push(attempt);
        await new Promise<void>((done) => { reply = done; });
      }
      return answered;
    } }, s.calls, s.stop);
    const call = gateway.call({ admitAttempt: own } as never);
    await settle();
    expect(sends).toEqual([1]);
    s.stop.ask();
    expect(s.calls.count()).toBe(1);
    reply();
    await settle(); await settle();
    expect(sends).toEqual([1]);
    expect(s.calls.count()).toBe(0);
    expect(await pending(call)).toBe(true);
    // The caller's own check of a send is still asked, before each send that is made.
    expect(own.mock.calls).toEqual([[{ attempt: 1 }]]);
  });

  it("a call that waits has left its gateway, so it holds none of the places a call on its way needs for its record", async () => {
    const s = stopped();
    let inside = 0, entered = 0, reply: () => void = () => undefined;
    const gateway = countModelCalls({ async call(request: ProviderCallRequest) {
      inside += 1; entered += 1;
      try {
        for (const attempt of [1, 2]) {
          await request.admitAttempt?.({ attempt } as never);
          await new Promise<void>((done) => { reply = done; });
        }
        return answered;
      } finally { inside -= 1; }
    } }, s.calls, s.stop);
    const tried = gateway.call({} as never);
    await settle();
    s.stop.ask();
    // One that starts after the stop never enters; one between two tries leaves.
    const late = gateway.call({} as never);
    await settle();
    expect([entered, inside]).toEqual([1, 1]);
    reply();
    await settle(); await settle();
    expect([entered, inside, s.calls.count()]).toEqual([1, 0, 0]);
    expect([await pending(tried), await pending(late)]).toEqual([true, true]);
  });

  it("a stop asked for while the caller's own check runs still holds that send", async () => {
    const s = stopped();
    const send = vi.fn();
    const call = countModelCalls({ async call(request: ProviderCallRequest) { await request.admitAttempt?.({} as never); send(); return answered; } }, s.calls, s.stop)
      .call({ admitAttempt: async () => { s.stop.ask(); await settle(); } } as never);
    expect(await pending(call)).toBe(true);
    await settle();
    expect(send).not.toHaveBeenCalled();
    expect(s.calls.count()).toBe(0);
  });

  it("a caller's own refusal of a send still ends the call, and a call before a stop is untouched", async () => {
    const s = stopped();
    const gateway = countModelCalls({ async call(request: ProviderCallRequest) { await request.admitAttempt?.({} as never); return answered; } }, s.calls, s.stop);
    const refusal = new Error("over the budget");
    await expect(gateway.call({ admitAttempt: () => { throw refusal; } } as never)).rejects.toBe(refusal);
    await expect(gateway.call({} as never)).resolves.toBe(answered);
    expect(s.calls.count()).toBe(0);
  });

  it("a look at an AI that was refused for free does not ask again a minute later", async () => {
    const s = stopped();
    const sent = vi.fn(async () => new Response("busy", { status: 503 }));
    const leave = s.calls.enter();
    const held = s.stop.holdingFetch({ fetchImplementation: sent }, leave).fetchImplementation;
    const look = async (): Promise<void> => {
      await held("http://127.0.0.1:9/");
      s.stop.ask();
      await held("http://127.0.0.1:9/");
    };
    const looking = look();
    await settle();
    expect(await pending(looking)).toBe(true);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(s.calls.count()).toBe(0);
  });

  it("the write of a search's charge is waited for, and the last line says whether it was written", async () => {
    for (const fails of [false, true]) {
      const s = stopped();
      let write: () => void = () => undefined;
      const recordSearch = vi.fn(() => new Promise<void>((done, refuse) => { write = () => { if (fails) refuse(new Error("closed")); else done(); }; }));
      const settings = withCountedSearches({ search: { search: vi.fn() } as unknown as PerplexitySearchPort,
        searchSeamOf: (_runId: string) => ({ recordSearch }) as unknown as WebSearchCostSeam }, s.stop);
      const recording = settings.searchSeamOf("run").recordSearch({ outcome: "SUCCEEDED" } as never).then(() => "written", () => "refused");
      s.stop.ask();
      await s.advance(30_000);
      expect([s.calls.count(), s.end.mock.calls.length]).toEqual([1, 0]);
      write();
      expect(await recording).toBe(fails ? "refused" : "written");
      await s.advance(T.quietMs + T.checkMs);
      expect(s.end).toHaveBeenCalledTimes(1);
      expect(s.last()).toMatchObject(fails ? { event: "RUNNER_STOP_CALLS_NOT_WRITTEN", recorded: 0, notWritten: 1 } : { event: "RUNNER_STOP_CALLS_RECORDED", recorded: 1, notWritten: 0 });
    }
  });

  it("a free count on its way is waited for, inside a call or by itself; its caller then goes on to no send", async () => {
    for (const asked of ["INSIDE_A_CALL", "BY_ITSELF"] as const) {
      const s = stopped();
      let reply: () => void = () => undefined;
      const count = s.stop.heldCount(() => new Promise<number>((done) => { reply = () => { done(7); }; }), asked)!;
      const counting = count({} as never);
      await settle();
      s.stop.ask();
      await s.advance(5_000);
      expect([s.calls.count(), s.end.mock.calls.length]).toEqual([1, 0]);
      reply();
      if (asked === "INSIDE_A_CALL") await expect(counting).rejects.toMatchObject({ name: "SendHeldError" });
      else expect(await pending(counting)).toBe(true);
      await s.advance(T.quietMs + T.checkMs);
      expect(s.end).toHaveBeenCalledTimes(1);
    }
  });

  it("a web search on its way is waited for, and none is sent after", async () => {
    const s = stopped();
    let reply: () => void = () => undefined;
    const search = vi.fn((_request: unknown) => new Promise<never>((done) => { reply = () => done({ outcome: "EMPTY" } as never); }));
    const settings = withCountedSearches({ search: { search } }, s.stop);
    const first = settings.search.search({} as never);
    await settle();
    expect(s.calls.count()).toBe(1);
    s.stop.ask();
    const second = settings.search.search({} as never);
    reply();
    await expect(first).resolves.toEqual({ outcome: "EMPTY" });
    expect(await pending(second)).toBe(true);
    expect(search).toHaveBeenCalledTimes(1);
    expect(s.calls.count()).toBe(0);
    const none = { search: null };
    expect(withCountedSearches(none, s.stop)).toBe(none);
  });
});

describe("how the process ends around the worker", () => {
  it("with no stop asked for, the worker's end and its failure are its own", async () => {
    const s = stopped();
    await expect(s.stop.untilEnded(Promise.resolve("ended"))).resolves.toBe("ended");
    const failure = new Error("the engine refused");
    await expect(s.stop.untilEnded(Promise.reject(failure))).rejects.toBe(failure);
  });

  for (const how of ["ends", "fails", "never ends"] as const) {
    it(`asked to stop, it goes on until the calls are recorded, though the worker ${how}`, async () => {
      const s = stopped();
      const leave = s.calls.enter();
      s.stop.ask();
      const running = s.stop.untilEnded(how === "ends" ? Promise.resolve() : how === "fails" ? Promise.reject(new Error("closed")) : new Promise<void>(() => undefined));
      await s.advance(5_000);
      expect(await pending(running)).toBe(true);
      leave();
      await s.advance(T.quietMs + T.checkMs);
      await expect(running).resolves.toBeUndefined();
    });
  }
});

/** main.ts opens every connection as it loads, so its wiring is read as text. */
describe("the runner's own wiring", () => {
  const main = readFileSync("apps/runner/src/main.ts", "utf8");
  it("the worker never ends the process, and both signals ask for the stop before the first connection to the engine", () => {
    expect(main).toContain("slots: RUNNER_CAPACITY.concurrentRuns, handleKill: false }");
    const asks = main.indexOf('for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { askedStop.ask(); });');
    expect(asks).toBeGreaterThan(0);
    expect(asks).toBeLessThan(main.indexOf("await hatchet.worker("));
    expect(main).toContain("const started = askedStop.untilEnded(worker.start());");
    expect(main).toContain("await askedStop.untilEnded(worker.waitUntilReady(30_000));");
  });
  it("every look at an AI stands behind the stop, and so does every web search", () => {
    const look = main.slice(main.indexOf("function observeClaimTarget("), main.indexOf("const workFence ="));
    expect(look).toContain("...askedStop.holdingFetch({ fetchImplementation: through ?? previewFetch }, leaveSent),");
    expect(look).toContain("return looking.finally(leaveSent);");
    // Around the recording gateway alone, so a call that waits for a slot, a busy AI or its repair is not waited for.
    expect(main).toContain("=> countModelCalls(composeProviderGateway(...input), sentCalls, askedStop);");
    expect(main.match(/composeProviderGateway/g)).toHaveLength(3);
    expect(main).toContain("signal: retirementSignal, calls: sentCalls, executions,");
    // One composer in this file, and it is the counted one: the shipped one is only named in it and in its import.
    expect(main).toContain("=> withCountedSearches(composeWebSearchSettings(...input), askedStop);");
    expect(main.match(/composeWebSearchSettings/g)).toHaveLength(3);
    expect(main.match(/= runnerWebSearchSettings\(\{|: runnerWebSearchSettings\(\{/g)).toHaveLength(2);
  });
});
