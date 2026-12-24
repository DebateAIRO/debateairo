/**
 * The calls the server makes by itself before Start, at the spending gates (start-step/gates.ts): asked first, one at a time, and none after
 * the first that is not answered. Beside a whole pass and the real gate program: start-step-real-gate.test.ts.
 */
import { describe, expect, it } from "vitest";
import { GATE_READING, GATE_TRIES, createStartGates } from "../../apps/api/src/start-step/gates.js";

const HAIKU = "claude-haiku-5-5";
const GLM = "zai-org/GLM-5.3-Flash";
const QWEN = "Qwen/Qwen3.8-Flash";
type State = Readonly<{ provider?: string; state?: string; windowOpen?: boolean; count?: number }>;

function world(states: Partial<Record<"anthropic" | "deepinfra", State | "SILENT">> = {}) {
  const reads: string[] = [];
  const pauses: number[] = [];
  const letOn: (() => void)[] = [];
  const now = { anthropic: {}, deepinfra: {}, ...states } as Record<"anthropic" | "deepinfra", State | "SILENT">;
  /** A gate's answer waits for this. */
  const slow: { anthropic?: Promise<void> } = {};
  const port = (gate: "anthropic" | "deepinfra") => ({ state: async () => {
    reads.push(gate);
    if (gate === "anthropic") await slow.anthropic;
    const is = now[gate];
    if (is === "SILENT") throw new Error("PREVIEW_GATE_UNREACHABLE");
    return { provider: is.provider ?? gate, state: is.state ?? "active", windowOpen: is.windowOpen ?? true, counts: { unsent_streak: is.count ?? 0 } } as never;
  } });
  const clock = { ms: 1_000_000 };
  const gates = createStartGates({ anthropic: port("anthropic"), deepinfra: port("deepinfra") },
    (ms) => { pauses.push(ms); return new Promise((resolve) => { letOn.push(resolve); }); }, () => clock.ms);
  const settle = async () => { for (let round = 0; round < 20; round += 1) { for (const go of letOn.splice(0)) go(); await Promise.resolve(); } };
  return { gates, clock, slow, now, reads, pauses, letOn, settle };
}
/** One call held open until `end`. */
function call(pass: ReturnType<ReturnType<typeof createStartGates>["pass"]>, model: string, over: Partial<{ queue: boolean; wanted(): boolean }> = {}) {
  const seen = { sent: false, how: undefined as unknown };
  let end!: (answered: boolean | null) => void;
  const ending = new Promise<boolean | null>((resolve) => { end = resolve; });
  const done = pass.call(model, { queue: true, wanted: () => true, ...over, send: async () => {
    seen.sent = true;
    return { value: model, answered: await ending };
  } }).then((how) => { seen.how = how; });
  return { seen, end, done };
}
const turns = async () => { for (let round = 0; round < 20; round += 1) await Promise.resolve(); };

describe("the gates before a call the server makes by itself", () => {
  it("no call through a gate that is stopped, not open, not itself, silent, or whose count is above zero; the other gate is not held for it", async () => {
    for (const [why, shut] of Object.entries({
      stopped: { state: "halted" }, "never opened": { state: "initialized" }, "window over": { windowOpen: false }, "another gate's answer": { provider: "openai" },
      silent: "SILENT", "one call not answered": { count: 1 }, "one from its stop": { count: 4 }
    } satisfies Record<string, State | "SILENT">)) {
      const w = world({ deepinfra: shut });
      const pass = w.gates.pass();
      expect(await pass.ready([HAIKU, GLM]), why).toBe(false);
      expect(await pass.ready([HAIKU]), why).toBe(true);
      const held = call(pass, GLM);
      await held.done;
      expect([held.seen.sent, held.seen.how, pass.over()], why).toEqual([false, "HELD", false]);
      const sent = call(pass, HAIKU);
      sent.end(true);
      await sent.done;
      expect(sent.seen.how, why).toEqual({ value: HAIKU });
    }
    expect(await world().gates.pass().ready([])).toBe(false);
    expect(await world().gates.pass().ready([HAIKU, "no-such/model"])).toBe(false);
    expect(await createStartGates({}).pass().ready([HAIKU])).toBe(false);
  });

  it("the gate is asked again before every call; one found shut is not asked again in that pass, and is in the next", async () => {
    const w = world();
    const pass = w.gates.pass();
    for (const at of [1, 2]) {
      const one = call(pass, HAIKU);
      one.end(true);
      await one.done;
      await w.settle();
      expect(w.reads).toHaveLength(at);
    }
    w.now.anthropic = { count: 1 };
    const held = [call(pass, HAIKU), call(pass, HAIKU)];
    await Promise.all(held.map((one) => one.done));
    expect(held.map((one) => one.seen.sent)).toEqual([false, false]);
    expect(await pass.ready([HAIKU])).toBe(false);
    expect(w.reads).toHaveLength(3);
    w.now.anthropic = {};
    expect(await w.gates.pass().ready([HAIKU])).toBe(true);
  });

  it("one call at a time through one gate, also for two of its models and two passes; the next only once the gate's reading counts the one before", async () => {
    const w = world();
    const pass = w.gates.pass();
    const [first, second, other] = [call(pass, GLM), call(pass, QWEN), call(pass, HAIKU)];
    await turns();
    expect([first.seen.sent, second.seen.sent, other.seen.sent]).toEqual([true, false, true]);
    // Not one that would not wait, and no question is taken up beside it.
    const now = call(w.gates.pass(), GLM, { queue: false });
    await now.done;
    expect(now.seen.how).toBe("HELD");
    expect(await w.gates.pass().ready([GLM])).toBe(false);
    first.end(true);
    await turns();
    expect(second.seen.sent).toBe(false);
    expect(w.pauses).toEqual([GATE_READING.settlesMs]);
    expect(GATE_READING.settlesMs).toBeGreaterThan(1_000);
    const waits = call(pass, GLM, { queue: false });
    await w.settle();
    expect(second.seen.sent).toBe(true);
    expect(waits.seen.how).toBe("HELD");
    second.end(true);
    other.end(true);
    await Promise.all([first.done, second.done, other.done]);
  });

  it("the first call that is not answered is the pass's last: what waits is not sent, at that gate or another, and a call already out runs on", async () => {
    const w = world();
    const pass = w.gates.pass();
    const [first, second, other] = [call(pass, GLM), call(pass, QWEN), call(pass, HAIKU)];
    const behind = call(pass, HAIKU);
    await turns();
    first.end(false);
    await turns();
    await w.settle();
    expect(pass.over()).toBe(true);
    other.end(true);
    await turns();
    await w.settle();
    await Promise.all([first.done, second.done, other.done, behind.done]);
    expect([second.seen.sent, behind.seen.sent, second.seen.how, behind.seen.how, other.seen.how]).toEqual([false, false, "HELD", "HELD", { value: HAIKU }]);
    expect(await pass.ready([HAIKU])).toBe(false);
    const thrown = w.gates.pass();
    await expect(thrown.call(HAIKU, { queue: false, wanted: () => true, send: async () => { throw new Error("made up"); } })).rejects.toThrow("made up");
    expect(thrown.over()).toBe(true);
  });

  it("a call whose gate is still being asked when another one is not answered is not sent", async () => {
    const w = world();
    let answers!: () => void;
    w.slow.anthropic = new Promise((resolve) => { answers = resolve; });
    const pass = w.gates.pass();
    const [first, other] = [call(pass, GLM), call(pass, HAIKU)];
    await turns();
    expect([first.seen.sent, other.seen.sent]).toEqual([true, false]);
    first.end(false);
    await turns();
    answers();
    await turns();
    expect(other.seen).toEqual({ sent: false, how: "HELD" });
    await first.done;
  });

  it("a call that cannot say whether it was answered: the gate's own count says it, read once it counts that call", async () => {
    for (const count of [0, 1]) {
      const w = world();
      const pass = w.gates.pass();
      const one = call(pass, HAIKU);
      await turns();
      w.now.anthropic = { count };
      one.end(null);
      await turns();
      expect(w.reads).toHaveLength(1);
      await w.settle();
      await one.done;
      expect(w.reads).toHaveLength(2);
      expect(pass.over()).toBe(count > 0);
    }
  });

  it("a gate that counted one call gets one of ours as a try, an hour after it was found so or after our own last one; answered, the pass goes on", async () => {
    expect(GATE_TRIES.afterMs).toEqual([60 * 60_000]);
    const HOUR = GATE_TRIES.afterMs[0]!;
    const w = world({ deepinfra: { count: 1 } });
    const found = async () => w.gates.pass().ready([GLM]);
    expect(await found()).toBe(false);
    w.clock.ms += HOUR - 1;
    expect(await found()).toBe(false);
    w.clock.ms += 1;
    expect(await found()).toBe(true);
    // One, though two wait: not answered, it is the pass's last, and the next hour begins at its end.
    const pass = w.gates.pass();
    const [first, second] = [call(pass, GLM), call(pass, QWEN)];
    await turns();
    expect([first.seen.sent, second.seen.sent]).toEqual([true, false]);
    w.clock.ms += HOUR;
    first.end(false);
    await turns();
    await w.settle();
    await second.done;
    expect([second.seen.sent, pass.over()]).toEqual([false, true]);
    expect(await found()).toBe(false);
    w.clock.ms += HOUR - 1;
    expect(await found()).toBe(false);
    w.clock.ms += 1;
    const again = w.gates.pass();
    const [third, fourth] = [call(again, GLM), call(again, QWEN)];
    await turns();
    expect(third.seen.sent).toBe(true);
    w.now.deepinfra = {};
    third.end(true);
    await turns();
    await w.settle();
    expect(fourth.seen.sent).toBe(true);
    fourth.end(true);
    await fourth.done;
    await w.settle();
    // Counting again later: another hour from when it is found.
    expect(await found()).toBe(true);
    w.clock.ms += 5 * HOUR;
    w.now.deepinfra = { count: 1 };
    expect(await found()).toBe(false);
  });

  it("a gate that counted two or more, or that is stopped, gets no try, however long it was left alone", async () => {
    for (const shut of [{ count: 2 }, { count: 3 }, { count: 4 }, { count: 1, state: "halted" }, { count: 1, windowOpen: false }]) {
      const w = world({ deepinfra: shut });
      for (let hour = 0; hour < 30; hour += 1) {
        expect(await w.gates.pass().ready([GLM])).toBe(false);
        w.clock.ms += 60 * 60_000;
      }
    }
  });

  it("a pass whose turn is over sends nothing more, also a call whose gate was being asked", async () => {
    const w = world();
    let mine = true;
    const pass = w.gates.pass(() => mine);
    let answers!: () => void;
    w.slow.anthropic = new Promise((resolve) => { answers = resolve; });
    const asking = call(pass, HAIKU);
    await turns();
    mine = false;
    answers();
    await turns();
    const later = call(pass, GLM);
    await Promise.all([asking.done, later.done]);
    expect([asking.seen, later.seen]).toEqual([{ sent: false, how: "HELD" }, { sent: false, how: "HELD" }]);
    expect([pass.over(), await pass.ready([GLM])]).toEqual([true, false]);
  });

  it("a call no longer wanted when its turn comes is not sent, and the gate is free for the next", async () => {
    const w = world();
    const pass = w.gates.pass();
    let wanted = true;
    const [first, second] = [call(pass, GLM), call(pass, QWEN, { wanted: () => wanted })];
    await turns();
    wanted = false;
    first.end(true);
    await turns();
    await w.settle();
    await second.done;
    expect(second.seen).toEqual({ sent: false, how: "HELD" });
    const next = call(pass, GLM, { queue: false });
    next.end(true);
    await next.done;
    expect(next.seen.sent).toBe(true);
  });
});

describe("a call that keeps others waiting for a set time only", () => {
  /** A call of a person's press, which keeps others for 20 ms. */
  const press = (w: ReturnType<typeof world>) => {
    const seen = { sent: false, how: undefined as unknown };
    let end!: (answered: boolean) => void;
    const ending = new Promise<boolean>((resolve) => { end = resolve; });
    const done = w.gates.pass().call(HAIKU, { queue: true, keepsOthersMs: 20, wanted: () => true,
      send: async () => { seen.sent = true; return { value: "own", answered: await ending }; } }).then((how) => { seen.how = how; });
    return { seen, end, done };
  };
  const realMs = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

  it("past it whoever waited, and whoever comes, is told HELD at once and nothing goes beside it; it is not cut, and once it has ended the next goes", async () => {
    const w = world();
    const hung = press(w);
    await turns();
    const waited = press(w);
    await turns();
    expect([hung.seen.sent, waited.seen]).toEqual([true, { sent: false, how: undefined }]);
    await realMs(40);
    expect(waited.seen).toEqual({ sent: false, how: "HELD" });
    const later = press(w);
    await turns();
    expect([later.seen, hung.seen.how]).toEqual([{ sent: false, how: "HELD" }, undefined]);
    hung.end(true);
    await hung.done;
    expect(hung.seen.how).toEqual({ value: "own" });
    const next = press(w);
    await w.settle();
    await turns();
    expect(next.seen.sent).toBe(true);
    next.end(true);
    await next.done;
  });

  it("one that ends in time only makes the next wait its turn", async () => {
    const w = world();
    const first = press(w);
    const second = press(w);
    await turns();
    first.end(true);
    await first.done;
    await w.settle();
    await turns();
    expect([first.seen.how, second.seen.sent]).toEqual([{ value: "own" }, true]);
    second.end(true);
    await second.done;
  });

  /** The same, whose call may wait once more on its way: it says itself when it goes. */
  const pressOnItsWay = (w: ReturnType<typeof world>) => {
    const seen = { asked: false, how: undefined as unknown };
    let left!: () => void;
    let end!: (answered: boolean) => void;
    const ending = new Promise<boolean>((resolve) => { end = resolve; });
    const done = w.gates.pass().call(HAIKU, { queue: true, keepsOthersMs: 20, saysWhenItLeft: true, wanted: () => true,
      send: async (goes) => { seen.asked = true; left = goes; return { value: "own", answered: await ending }; } }).then((how) => { seen.how = how; });
    return { seen, left: () => { left(); }, end: (answered: boolean) => { end(answered); }, done };
  };

  it("one that waits once more on its way: the others' time runs from when it went, not from when it was asked for", async () => {
    const w = world();
    const first = pressOnItsWay(w);
    const second = press(w);
    await turns();
    await realMs(60);
    expect([first.seen, second.seen]).toEqual([{ asked: true, how: undefined }, { sent: false, how: undefined }]);
    first.left();
    // A second sending of the same call (its answer's form asked for again) does not start the time anew.
    await realMs(10);
    first.left();
    await realMs(60);
    expect(second.seen).toEqual({ sent: false, how: "HELD" });
    first.end(true);
    await first.done;
    expect(first.seen.how).toEqual({ value: "own" });
  });

  it("one kept back on its way was not sent: HELD, the next one goes at once, and the gate's one try an hour is still there", async () => {
    const w = world({ anthropic: { count: 1 } });
    expect(await w.gates.pass().ready([HAIKU])).toBe(false);
    w.clock.ms += GATE_TRIES.afterMs[0]!;
    const kept = pressOnItsWay(w);
    await turns();
    expect(kept.seen.asked).toBe(true);
    kept.end(false);
    await kept.done;
    expect([kept.seen.how, w.pauses]).toEqual(["HELD", []]);
    const next = pressOnItsWay(w);
    await turns();
    expect(next.seen.asked).toBe(true);
    // This one went, and was not answered: that was the try.
    next.left();
    next.end(false);
    await next.done;
    await w.settle();
    expect(next.seen.how).toEqual({ value: "own" });
    const late = pressOnItsWay(w);
    await late.done;
    expect(late.seen).toEqual({ asked: false, how: "HELD" });
  });

  it("how many calls several processes can lose together, by the count they start from: five takes three of them at a count of one", async () => {
    const lost = async (processes: number, at: number): Promise<number> => {
      const gate = { count: at };
      const clock = { ms: 0 };
      const ports = { anthropic: { state: async () => ({ provider: "anthropic", state: gate.count >= 5 ? "halted" : "active", windowOpen: true,
        counts: { unsent_streak: gate.count } }) as never } };
      // Of each process the lane of people's presses; of the server's own passes one, as they are made one at a time over all processes.
      const lanes = Array.from({ length: processes + 1 }, () => createStartGates(ports, async () => undefined, () => clock.ms));
      for (let wave = 0; wave < 4; wave += 1) {
        await Promise.all(lanes.map((lane) => lane.pass().call(HAIKU, { queue: true, wanted: () => true, send: async () => {
          await realMs(5);
          gate.count += 1;
          return { value: null, answered: false };
        } })));
        clock.ms += GATE_TRIES.afterMs[0]! + 1;
      }
      return gate.count;
    };
    expect(await Promise.all([[1, 0], [1, 1], [2, 0], [2, 1], [3, 0], [3, 1], [3, 2]].map(([processes, at]) => lost(processes!, at!)))).toEqual([2, 3, 3, 4, 4, 5, 2]);
  });
});
