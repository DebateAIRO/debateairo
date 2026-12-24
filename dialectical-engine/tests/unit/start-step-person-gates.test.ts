/**
 * The guard on the calls of a person's press before Start (start-step/person-gates.ts): each asks its spending gate for its count first, and
 * none may be the fifth in a row that never reached the vendor, which stops the gate for everybody. Here over a gate stood in, whose calls
 * are answered when the test says so; start-step-transport-charge.test.ts has it under the real transport, start-step-real-gate.test.ts over the
 * real gate programs.
 */
import { describe, expect, it, vi } from "vitest";
import { PreviewGateUnavailable, PreviewGateUnsent, PreviewUnbilledRefusal } from "@debateai/providers";
import { PERSON_GATE, createPersonGates, type PersonGateGoes } from "../../apps/api/src/start-step/person-gates.js";
import { GATE_READING } from "../../apps/api/src/start-step/gates.js";

type Call = { readonly at: number; held: boolean; answer(): void; unsent(): void; other(): void };

/**
 * One gate as it counts: it holds `places` calls beside each other and the next ones wait in its queue; calls it held together when the first
 * of them failed count once together; and its state may be read up to a second late.
 */
function world(options: Readonly<{ count?: number; provider?: string; state?: string; windowOpen?: boolean; silent?: boolean; aSecondLate?: boolean;
  places?: number; silentReads?: number; noPlaces?: boolean; lastTry?: () => boolean }> = {}) {
  const places = options.places ?? 10;
  let time = 1_000_000;
  const waits: { at: number; go(): void }[] = [];
  const pause = (ms: number): Promise<void> => new Promise((go) => { waits.push({ at: time + ms, go }); });
  const settle = async (): Promise<void> => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); };
  const pass = async (ms: number): Promise<void> => {
    const until = time + ms;
    await settle();
    for (;;) {
      const next = waits.filter((one) => one.at <= until).sort((a, b) => a.at - b.at)[0];
      if (next === undefined) break;
      waits.splice(waits.indexOf(next), 1);
      time = Math.max(time, next.at);
      next.go();
      await settle();
    }
    time = until;
  };
  let count = options.count ?? 0;
  let most = count;
  /** The calls by the order the gate took them in, and the place in that order at its last counted failure. */
  let taken = 0;
  let countedAt = -1;
  let reads = 0;
  let reading: { at: number; count: number; inFlight: number } | null = null;
  const calls: Call[] = [];
  const queue: (() => void)[] = [];
  let inFlight = 0;
  const release = (): void => { inFlight -= 1; queue.shift()?.(); };
  const port = { places: async () => { if (options.noPlaces === true) throw new Error("no answer"); return places; }, state: async () => {
    reads += 1;
    if (options.silent === true || reads <= (options.silentReads ?? 0)) throw new Error("no answer");
    if (options.aSecondLate !== true || reading === null || time - reading.at >= 1_000) reading = { at: time, count, inFlight };
    return { provider: options.provider ?? "anthropic", state: options.state ?? (count >= 5 ? "halted" : "active"), windowOpen: options.windowOpen ?? true,
      counts: { unsent_streak: reading.count, in_flight: reading.inFlight } } as never;
  } };
  const gates = createPersonGates({ anthropic: port }, pause, () => time, options.lastTry === undefined ? {} : { mayTryLast: options.lastTry });
  const ends: string[] = [];
  const ask = (name: string, signal?: AbortSignal, goes?: PersonGateGoes): void => {
    void gates.send("anthropic", () => new Promise<string>((resolve, reject) => {
      let order = -1;
      const call: Call = { at: time, held: false,
        answer: () => { count = 0; release(); resolve("answered"); }, other: () => { release(); reject(new PreviewUnbilledRefusal()); },
        unsent: () => {
          if (order > countedAt) { count += 1; countedAt = taken; }
          most = Math.max(most, count);
          release();
          reject(new PreviewGateUnsent());
        } };
      const hold = (): void => { inFlight += 1; taken += 1; order = taken; call.held = true; };
      calls.push(call);
      if (inFlight < places) hold();
      else queue.push(hold);
    }), signal, undefined, goes).then((value) => { ends.push(`${name} ${value}`); }, (error: unknown) => {
      ends.push(`${name} ${error instanceof PreviewGateUnavailable ? "kept back" : error instanceof PreviewGateUnsent ? "unsent" : "ended"}`);
    });
  };
  /** Somebody else's calls of the site, which hold places of the gate for good. */
  const others = (many: number): void => { inFlight += many; };
  /** A call of somebody else that never reached the vendor. */
  const missed = (): void => { count += 1; };
  return { calls, ends, ask, pass, others, missed, now: () => time, reads: () => reads, count: () => count, most: () => most };
}
const LOOK = PERSON_GATE.lookAgainMs;
const [, SECOND_TRY, THIRD_TRY] = PERSON_GATE.tryAfterMs;
/** A gate found at `count` so long ago that a try may go. */
async function waitedOut(options: Parameters<typeof world>[0] & Readonly<{ count: number }>): Promise<ReturnType<typeof world>> {
  const one = world(options);
  if (options.count < 3) return one;
  one.ask("too early");
  await one.pass(THIRD_TRY);
  expect(one.ends.splice(0)).toEqual(["too early kept back"]);
  return one;
}

describe("a gate is asked for its count before every call", () => {
  it.each([["a stopped gate", { state: "halted" }], ["a gate not started", { state: "initialized" }], ["a gate whose window is shut", { windowOpen: false }],
    ["another gate's answer", { provider: "deepinfra" }], ["a count of four", { count: 4 }]] as const)(
    "%s gets no call, and the caller is told at once as by a shut gate", async (_name, options) => {
      const one = world(options);
      one.ask("a");
      await one.pass(0);
      expect([one.reads(), one.calls.length, one.ends]).toEqual([1, 0, ["a kept back"]]);
    });

  it("a gate that does not answer is asked once more when it looks anew, and its answer then counts; silent twice, it gets no call", async () => {
    const once = world({ silentReads: 1 });
    once.ask("a");
    await once.pass(GATE_READING.settlesMs - 1);
    expect([once.reads(), once.calls.length, once.ends]).toEqual([1, 0, []]);
    await once.pass(1);
    expect([once.reads(), once.calls.length]).toEqual([2, 1]);
    const twice = world({ silent: true });
    twice.ask("a");
    await twice.pass(60_000);
    expect([twice.reads(), twice.calls.length, twice.ends]).toEqual([2, 0, ["a kept back"]]);
    const atFour = world({ silentReads: 1, count: 4 });
    atFour.ask("a");
    await atFour.pass(GATE_READING.settlesMs);
    expect([atFour.calls.length, atFour.ends]).toEqual([0, ["a kept back"]]);
  });

  it("a call wanted only for so long: it goes when its turn comes in that time, and is told so once; past it, it is kept back at the next look and never goes", async () => {
    for (const [turnComesAt, goes] of [[10_000, true], [30_000, false]] as const) {
      const one = world({ noPlaces: true });
      for (const name of ["a", "b", "c"]) one.ask(name);
      await one.pass(0);
      const left: number[] = [];
      const until = one.now() + 15_000;
      one.ask("d", undefined, { wanted: () => one.now() < until, left: () => { left.push(one.now()); } });
      await one.pass(turnComesAt);
      expect(one.ends).toEqual(goes ? [] : ["d kept back"]);
      for (const call of one.calls.slice(0, 3)) call.answer();
      await one.pass(120_000);
      expect([one.calls.length, left.length]).toEqual(goes ? [4, 1] : [3, 0]);
      if (goes) expect(left[0]).toBeLessThan(until);
    }
  });

  it("one no longer wanted when the gate's answer comes does not go", async () => {
    const one = world();
    let wanted = true;
    one.ask("a", undefined, { wanted: () => wanted, left: () => { throw new Error("it went"); } });
    wanted = false;
    await one.pass(0);
    expect([one.reads(), one.calls.length, one.ends]).toEqual([1, 0, ["a kept back"]]);
  });

  it("no gate of that name here: no call", async () => {
    await expect(createPersonGates({}).send("deepinfra", async () => "sent")).rejects.toBeInstanceOf(PreviewGateUnavailable);
  });

  it("nobody failed: every call of a press goes, the first three at once and the others within a few seconds", async () => {
    const one = world();
    for (let at = 0; at < 9; at += 1) one.ask(String(at));
    await one.pass(0);
    expect(one.calls).toHaveLength(3);
    await one.pass(GATE_READING.settlesMs * 4 + 4 * LOOK);
    expect(one.calls).toHaveLength(9);
    for (const call of one.calls) call.answer();
    await one.pass(0);
    expect(one.ends.filter((end) => end.endsWith("answered"))).toHaveLength(9);
  });

  it("a call not answered by the vendor, and one the caller's own way ended, change nothing here: only a call never sent does", async () => {
    const one = world();
    one.ask("a");
    await one.pass(0);
    one.calls[0]!.other();
    await one.pass(0);
    one.ask("b");
    await one.pass(0);
    expect([one.ends, one.calls.length]).toEqual([["a ended"], 2]);
  });
});

describe("a try at a count of one to three", () => {
  it.each([1, 2, 3])("at %i one call goes; answered, the others go after it", async (count) => {
    const one = await waitedOut({ count });
    for (const name of ["a", "b", "c", "d"]) one.ask(name);
    await one.pass(2_000);
    expect(one.calls).toHaveLength(1);
    one.calls[0]!.answer();
    await one.pass(GATE_READING.settlesMs + 4 * LOOK);
    expect(one.calls).toHaveLength(4);
    expect(one.most()).toBe(count);
  });

  it.each([1, 2, 3])("at %i, not answered: none of the others is sent, and all are told", async (count) => {
    const one = await waitedOut({ count, aSecondLate: true });
    for (const name of ["a", "b", "c", "d"]) one.ask(name);
    await one.pass(LOOK);
    one.calls[0]!.unsent();
    await one.pass(GATE_READING.settlesMs + 2 * LOOK);
    expect([one.calls.length, one.count()]).toEqual([1, count + 1]);
    expect([...one.ends].sort()).toEqual(["a unsent", "b kept back", "c kept back", "d kept back"]);
  });

  it("a try whose vendor writes a long answer: the vendor was reached, so the next one goes some sixteen seconds later", async () => {
    const one = world({ count: 2 });
    one.ask("a");
    one.ask("b");
    await one.pass(PERSON_GATE.reachedAfterMs - 2 * LOOK);
    expect([one.calls.length, one.ends]).toEqual([1, []]);
    await one.pass(GATE_READING.settlesMs + 4 * LOOK);
    expect([one.calls.length, one.ends]).toEqual([2, []]);
  });

  it("at three, with a call that is still written: that one could count too, so the next waits for its answer and goes then", async () => {
    const one = await waitedOut({ count: 3 });
    one.ask("a");
    one.ask("b");
    await one.pass(PERSON_GATE.reachedAfterMs + 20_000);
    expect([one.calls.length, one.ends]).toEqual([1, []]);
    one.calls[0]!.answer();
    await one.pass(2 * GATE_READING.settlesMs);
    expect([one.calls.length, one.ends]).toEqual([2, ["a answered"]]);
  });

  it("a try that has not reached its vendor after twenty seconds: the others are told", async () => {
    const one = world({ count: 1, places: 1 });
    one.others(1);
    one.ask("a");
    one.ask("b");
    await one.pass(PERSON_GATE.tryWaitMs + 2 * LOOK);
    expect([one.calls.length, one.ends]).toEqual([1, ["b kept back"]]);
  });

  for (const count of [1, 2, 3]) for (const writes of [5_000, 25_000, 40_000, 60_000]) {
    it(`one stray failure or more (${String(count)}) and a healthy vendor whose lists take ${String(writes / 1_000)} s: a press gets all five`, async () => {
      const one = await waitedOut({ count });
      for (let at = 0; at < 5; at += 1) one.ask(String(at));
      const over = new Set<Call>();
      for (let ms = 0; ms < 160_000; ms += LOOK) {
        await one.pass(LOOK);
        for (const call of one.calls) if (!over.has(call) && call.held && one.now() - call.at >= writes) { over.add(call); call.answer(); }
      }
      expect(one.ends).toHaveLength(5);
      expect(one.ends.every((end) => end.endsWith("answered"))).toBe(true);
      expect(one.most()).toBe(count);
    });
  }

  it("a waiting call whose caller gives up is not sent", async () => {
    const one = world({ count: 1 });
    const gone = new AbortController();
    one.ask("a");
    await one.pass(0);
    one.ask("b", gone.signal);
    await one.pass(LOOK);
    gone.abort();
    await one.pass(LOOK);
    expect(one.ends).toEqual(["b ended"]);
    one.calls[0]!.answer();
    await one.pass(5_000);
    expect(one.calls).toHaveLength(1);
  });
});

describe("when a try may go", () => {
  /** Whether a call asked for now is sent; it ends unsent. */
  const tried = async (one: ReturnType<typeof world>): Promise<boolean> => {
    const before = one.calls.length;
    one.ask("x");
    await one.pass(GATE_READING.settlesMs);
    if (one.calls.length === before) return false;
    one.calls.at(-1)!.unsent();
    await one.pass(0);
    return true;
  };

  it("in an outage: at once after the first failure, two minutes after the second, half an hour after the third, and never at four", async () => {
    const one = world();
    expect([await tried(one), await tried(one), one.count()]).toEqual([true, true, 2]);
    expect(await tried(one)).toBe(false);
    await one.pass(SECOND_TRY - 3 * GATE_READING.settlesMs);
    expect(await tried(one)).toBe(false);
    await one.pass(2 * GATE_READING.settlesMs);
    expect([await tried(one), one.count()]).toEqual([true, 3]);
    await one.pass(THIRD_TRY - 3 * GATE_READING.settlesMs);
    expect(await tried(one)).toBe(false);
    await one.pass(2 * GATE_READING.settlesMs);
    expect([await tried(one), one.count()]).toEqual([true, 4]);
    await one.pass(50 * THIRD_TRY);
    expect([await tried(one), one.count()]).toEqual([false, 4]);
  });

  it("the call kept back is told at once, not after a wait", async () => {
    const one = world({ count: 3 });
    one.ask("a");
    await one.pass(0);
    expect(one.ends).toEqual(["a kept back"]);
  });

  it("others' failures count too: the time runs from when the count was seen to grow", async () => {
    const one = world({ count: 1 });
    one.ask("a");
    await one.pass(0);
    one.calls[0]!.answer();
    await one.pass(GATE_READING.settlesMs);
    one.missed();
    one.missed();
    expect(await tried(one)).toBe(false);
    one.missed();
    expect(await tried(one)).toBe(false);
    await one.pass(SECOND_TRY);
    expect(await tried(one)).toBe(false);
    await one.pass(THIRD_TRY);
    expect([await tried(one), one.count()]).toEqual([true, 4]);
  });

  it("others' failures while nobody pressed for a while: their age is not known, so a second try goes at once and a third does not", async () => {
    for (const [missed, sent] of [[1, 1], [2, 1], [3, 0]] as const) {
      const one = world();
      one.ask("a");
      await one.pass(0);
      one.calls[0]!.answer();
      await one.pass(SECOND_TRY);
      for (let at = 0; at < missed; at += 1) one.missed();
      one.ask("b");
      await one.pass(0);
      expect(one.calls.length - 1, String(missed)).toBe(sent);
    }
  });

  it("the last try does not go beside a call of somebody else's, which could fail too; the earlier ones do", async () => {
    const last = await waitedOut({ count: 3 });
    last.others(1);
    last.ask("a");
    await last.pass(PERSON_GATE.tryWaitMs - 2 * LOOK);
    expect([last.calls.length, last.ends]).toEqual([0, []]);
    await last.pass(4 * LOOK);
    expect([last.calls.length, last.ends]).toEqual([0, ["a kept back"]]);
    last.others(-1);
    expect(await tried(last)).toBe(true);
    const second = world({ count: 2 });
    second.others(1);
    expect(await tried(second)).toBe(true);
  });

  it("a count that others brought back after it was gone is a new one, and its time runs from when it was seen", async () => {
    const one = world({ count: 2 });
    for (const name of ["a", "b"]) {
      one.ask(name);
      await one.pass(GATE_READING.settlesMs + LOOK);
      one.calls.at(-1)!.answer();
      await one.pass(GATE_READING.settlesMs);
    }
    one.missed();
    one.missed();
    expect(await tried(one)).toBe(false);
    await one.pass(SECOND_TRY);
    expect([await tried(one), one.count()]).toEqual([true, 3]);
  });

  it("an answered call ends it: the next failure is a first one again", async () => {
    const one = world({ count: 2 });
    one.ask("a");
    await one.pass(0);
    one.calls[0]!.answer();
    await one.pass(GATE_READING.settlesMs);
    expect([await tried(one), await tried(one), await tried(one), one.count()]).toEqual([true, true, false, 2]);
  });
});

describe("which server may send the last try", () => {
  it("another one is the site's current server: at three nothing goes, however long; at one and two its tries go as before", async () => {
    const last = world({ count: 3, lastTry: () => false });
    for (let hour = 0; hour < 5; hour += 1) {
      last.ask("a");
      await last.pass(2 * THIRD_TRY);
    }
    expect([last.calls.length, last.ends]).toEqual([0, Array.from({ length: 5 }, () => "a kept back")]);
    for (const count of [1, 2]) {
      const one = world({ count, lastTry: () => false });
      one.ask("a");
      await one.pass(0);
      expect(one.calls).toHaveLength(1);
    }
  });

  it("asked anew at each call: once this server is the current one, its last try goes", async () => {
    let current = false;
    const one = world({ count: 3, lastTry: () => current });
    one.ask("a");
    await one.pass(THIRD_TRY);
    current = true;
    one.ask("b");
    await one.pass(0);
    expect([one.ends, one.calls.length]).toEqual([["a kept back"], 1]);
  });
});

describe("a gate with no place free", () => {
  it("three calls go there, two of them into its queue, and no fourth; when the first of ours is answered the next one goes", async () => {
    const one = world({ places: 10 });
    one.others(9);
    for (let at = 0; at < 9; at += 1) one.ask(String(at));
    await one.pass(10_000);
    expect(one.calls.map(({ held }) => held)).toEqual([true, false, false]);
    one.calls[0]!.answer();
    await one.pass(LOOK);
    expect(one.calls.map(({ held }) => held)).toEqual([true, true, false, false]);
    expect(one.ends).toEqual(["0 answered"]);
  });

  it("a call whose caller has gone may still fail at the gate, so it counts as out until its vendor must have been reached", async () => {
    const one = world({ count: 1 });
    const gone = new AbortController();
    one.ask("a", gone.signal);
    await one.pass(0);
    gone.abort();
    one.calls[0]!.other();
    await one.pass(0);
    expect(one.ends).toEqual(["a ended"]);
    one.ask("b");
    await one.pass(PERSON_GATE.reachedAfterMs - 2 * LOOK);
    expect(one.calls).toHaveLength(1);
    await one.pass(GATE_READING.settlesMs + 4 * LOOK);
    expect(one.calls).toHaveLength(2);
  });

  it("how many places the gate has cannot be read: ours are then never taken as held together, so each counts by itself", async () => {
    const one = world({ noPlaces: true });
    for (let at = 0; at < 9; at += 1) one.ask(String(at));
    await one.pass(PERSON_GATE.reachedAfterMs + 10_000);
    expect([one.calls.length, one.ends]).toEqual([3, []]);
  });

  it("ours that are held together count once more beside those that are not: with one held, two more go and no third", async () => {
    const one = world({ places: 3 });
    one.ask("a");
    await one.pass(GATE_READING.settlesMs + LOOK);
    one.ask("b");
    await one.pass(0);
    one.others(1);
    for (const name of ["c", "d", "e"]) one.ask(name);
    await one.pass(5_000);
    expect(one.calls.map(({ held }) => held)).toEqual([true, true, false]);
  });

  it("nothing of it ever answered: a waiting call is told after eighty seconds, and none waits for ever", async () => {
    const one = world({ places: 1 });
    one.others(1);
    for (let at = 0; at < 6; at += 1) one.ask(String(at));
    await one.pass(PERSON_GATE.waitMs + LOOK);
    expect(one.calls.length + one.ends.length).toBeGreaterThanOrEqual(6);
  });
});

describe("a vendor out of reach, however the calls fall", () => {
  /** Each call fails `fails` milliseconds after the gate held it, and is sent once more a minute later, as the transport does. */
  async function pressed(presses: number, apart: number, fails: number, aSecondLate: boolean, places: number) {
    const one = world({ aSecondLate, places });
    let time = 0;
    const heldAt = new Map<Call, number>();
    const over = new Set<Call>();
    const due: { at: number; name: string }[] = [];
    for (let press = 0; press < presses; press += 1) for (let call = 0; call < 9; call += 1) due.push({ at: press * apart, name: `${String(press)}.${String(call)}` });
    let ended = 0;
    while (time <= presses * apart + 240_000) {
      for (const next of due.filter(({ at }) => at <= time)) {
        due.splice(due.indexOf(next), 1);
        one.ask(next.name);
      }
      await one.pass(50);
      time += 50;
      for (const call of one.calls) if (call.held && !heldAt.has(call)) heldAt.set(call, time);
      for (const [call, at] of heldAt) if (!over.has(call) && time - at >= fails) { over.add(call); call.unsent(); }
      await one.pass(0);
      for (const end of one.ends.slice(ended)) {
        ended += 1;
        if (end.endsWith("unsent") && !end.includes("again")) due.push({ at: time + 60_000, name: `${end.split(" ")[0]!}again` });
      }
    }
    return one;
  }
  for (const places of [10, 2, 1]) {
    for (const aSecondLate of [false, true]) {
      for (const [name, presses, apart] of [["one press", 1, 0], ["ten presses at once", 10, 0], ["ten presses, one every 700 ms", 10, 700], ["ten presses, one every 20 s", 10, 20_000]] as const) {
        it.each([0, 300, 15_000])(`${name}, ${String(places)} place(s), the gate read ${aSecondLate ? "up to a second late" : "at once"}, each call failing after %i ms: never the fifth, and the gate keeps its last try`, async (fails) => {
          const one = await pressed(presses, apart, fails, aSecondLate, places);
          // The last try is kept for half an hour later.
          expect(one.most()).toBeLessThanOrEqual(3);
          expect(one.most()).toBeGreaterThan(0);
          // Nobody is left waiting.
          expect(one.ends.length).toBeGreaterThanOrEqual(9 * presses);
        }, 60_000);
      }
    }
  }
});

describe("the calls that are not a press before Start", () => {
  it.each([[0, 1], [1, 1], [2, 0], [3, 0], [4, 0]])("at a count of %i, %i of them goes, however long ago the last failure was", async (count, sent) => {
    let now = 1_000_000;
    const gate = { state: async () => ({ provider: "anthropic", state: "active", windowOpen: true, counts: { unsent_streak: count, in_flight: 0 } }) as never, places: async () => 10 };
    const guard = createPersonGates({ anthropic: gate }, async (ms) => { now += ms; }, () => now);
    const next = vi.fn(async () => new Response("{}"));
    const other = guard.behind(next as never, PERSON_GATE.othersUpTo);
    const call = () => other("https://a.example", { method: "POST", body: JSON.stringify({ model: "claude-haiku-5-5" }) }).catch(() => undefined);
    if (count > 1) { await call(); now += 10 * THIRD_TRY; }
    await call();
    expect(next).toHaveBeenCalledTimes(sent);
  });
});

describe("the fetch a press uses", () => {
  const body = (model: string): RequestInit => ({ method: "POST", body: JSON.stringify({ model }) });
  const state = (provider: string, count: number) => ({ state: vi.fn(async () => ({ provider, state: "active", windowOpen: true, counts: { unsent_streak: count, in_flight: 0 } }) as never), places: async () => 10 });

  it("asks the gate of the model the call names, and leaves a request that names none alone", async () => {
    const ports = { anthropic: state("anthropic", 4), deepinfra: state("deepinfra", 0) };
    const sent = vi.fn(async () => new Response("{}"));
    const press = createPersonGates(ports).behind(sent as never);
    await expect(press("https://a.example", body("claude-haiku-5-5"))).rejects.toBeInstanceOf(PreviewGateUnavailable);
    expect(sent).not.toHaveBeenCalled();
    await press("https://d.example", body("zai-org/GLM-5.3-Flash"));
    expect([ports.anthropic.state.mock.calls.length, ports.deepinfra.state.mock.calls.length, sent.mock.calls.length]).toEqual([1, 1, 1]);
    await press("https://d.example", { method: "GET" });
    await press("https://d.example", body("no-such-model"));
    expect([ports.deepinfra.state.mock.calls.length, sent.mock.calls.length]).toEqual([1, 3]);
  });

  it("one guard over two fetches keeps one book", async () => {
    let count = 0;
    const port = { state: async () => ({ provider: "anthropic", state: "active", windowOpen: true, counts: { unsent_streak: count, in_flight: 0 } }) as never, places: async () => 10 };
    const guard = createPersonGates({ anthropic: port }, async () => { await new Promise((go) => { setTimeout(go, 1); }); });
    const never = (async () => { count += 1; throw new PreviewGateUnsent(); }) as never;
    const [first, second] = [guard.behind(never), guard.behind(never)];
    await Promise.allSettled(Array.from({ length: 20 }, (_, at) => (at % 2 === 0 ? first : second)("https://a.example", body("claude-haiku-5-5"))));
    expect(count).toBeLessThanOrEqual(4);
  });
});
