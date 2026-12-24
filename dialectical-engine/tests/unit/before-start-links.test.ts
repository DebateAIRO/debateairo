import { describe, expect, it } from "vitest";
import { BEFORE_START_GIVING, createBeforeStartLinks, runOfFailedStart, startFailedWithRun } from "../../apps/api/src/start-step/before-start.js";

/**
 * The calls before Start and the Start they were made for: given at Start; given again when a call that was running at Start writes its charge
 * after it; never to a Start that came before the call began.
 */
const QUESTION = "a".repeat(64);
const OTHER = "b".repeat(64);

function world(fails: { times: number } = { times: 0 }) {
  const given: string[] = [];
  const lines: unknown[] = [];
  const waits: number[] = [];
  const give = (where: string) => async (input: Readonly<{ ownerRef: string; tryRef: string; runId: string }>) => {
    given.push(`${where} ${input.ownerRef} ${input.tryRef[0]!} ${input.runId}`);
    if (fails.times > 0) {
      fails.times -= 1;
      throw Object.assign(new Error("could not serialize"), { code: "40001" });
    }
    return 1;
  };
  const links = createBeforeStartLinks({ give: give("start"), giveLate: give("late"), report: (line) => { lines.push(line); }, wait: async (ms) => { waits.push(ms); } });
  return { links, given, lines, waits };
}

describe("the calls before Start and the debate they were made for", () => {
  it("a Start gives each of its tries once, whoever named one twice", async () => {
    const w = world();
    await w.links.started({ ownerRef: "ana", tryRefs: [QUESTION, OTHER, QUESTION], runId: "r1" });
    expect(w.given).toEqual(["start ana a r1", "start ana b r1"]);
    await w.links.started({ ownerRef: "ana", tryRefs: [], runId: "r2" });
    expect(w.given).toHaveLength(2);
  });

  it("a call still running at Start is given when its charge is written; one that ended before Start is not given twice", async () => {
    const w = world();
    const ended = w.links.making(QUESTION);
    await ended();
    expect(w.given).toEqual([]);
    const running = w.links.making(QUESTION);
    const another = w.links.making(OTHER);
    await w.links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r1" });
    await running();
    await another();
    expect(w.given).toEqual(["start ana a r1", "late ana a r1"]);
  });

  it("a call begun after a Start is never given to it, but to the next Start of the same reading", async () => {
    const w = world();
    await w.links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r1" });
    const later = w.links.making(QUESTION);
    await later();
    expect(w.given).toEqual(["start ana a r1"]);
    const running = w.links.making(QUESTION);
    await w.links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r2" });
    await w.links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r3" });
    await running();
    expect(w.given.at(-1)).toBe("late ana a r2");
  });

  it("the brief another box paid for goes with the dig of the box it was given to, a call of it still running too; no other box's does", async () => {
    const w = world();
    const reloaded = "c".repeat(64);
    const running = w.links.making(QUESTION);
    w.links.reused(reloaded, QUESTION);
    w.links.reused(reloaded, QUESTION);
    w.links.reused(OTHER, OTHER);
    await w.links.started({ ownerRef: "ana", tryRefs: [OTHER], runId: "r1" });
    expect(w.given).toEqual(["start ana b r1"]);
    await w.links.started({ ownerRef: "ana", tryRefs: [reloaded], runId: "r2" });
    expect(w.given.slice(1)).toEqual(["start ana c r2", "start ana a r2"]);
    await running();
    expect(w.given.slice(3)).toEqual(["late ana a r2"]);
  });

  it("a call whose charge is written while the calls are being given is given too", async () => {
    const order: string[] = [];
    let open: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { open = resolve; });
    const links = createBeforeStartLinks({ give: async () => { order.push("start"); await held; return 0; }, giveLate: async () => { order.push("late"); return 1; }, report: () => undefined });
    const running = links.making(QUESTION);
    const starting = links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r1" });
    await running();
    open();
    await starting;
    expect(order).toEqual(["start", "late"]);
  });

  it("a giving turned away is tried again, a few times, and then says so in one line with the debate and no person", async () => {
    const once = world({ times: 1 });
    await once.links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r1" });
    expect([once.given.length, once.waits, once.lines]).toEqual([2, [100], []]);
    const never = world({ times: 99 });
    await never.links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r1" });
    expect([never.given.length, never.waits]).toEqual([3, [...BEFORE_START_GIVING.waitsMs]]);
    expect(never.lines).toEqual([{ event: "api.start_step.try_link_failed", run_id: "r1" }]);
  });

  it("remembers so many tries and no more, the oldest forgotten first", async () => {
    const w = world();
    const running = w.links.making(QUESTION);
    await w.links.started({ ownerRef: "ana", tryRefs: [QUESTION], runId: "r1" });
    await w.links.started({ ownerRef: "bo", tryRefs: Array.from({ length: BEFORE_START_GIVING.tries }, (_one, at) => `t${String(at)}`), runId: "r2" });
    await running();
    expect(w.given.some((line) => line.startsWith("late"))).toBe(false);
  });

  it("a failed Start says which run it had made, on the same error; none when it made none", () => {
    const error = new Error("queue down");
    expect(runOfFailedStart(error)).toBeNull();
    expect(startFailedWithRun(error, undefined)).toBe(error);
    expect(runOfFailedStart(error)).toBeNull();
    expect(startFailedWithRun(error, "r1")).toBe(error);
    expect(runOfFailedStart(error)).toBe("r1");
    expect(startFailedWithRun("a string", "r1")).toBe("a string");
    expect(runOfFailedStart("a string")).toBeNull();
  });
});
