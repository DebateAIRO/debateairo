/**
 * The passes that finish the readings that stopped before their end: in which order they ask, whom they leave alone, and what happens when no
 * AI can be reached. What a resumed reading asks is in start-step-api-lists.test.ts, which copies are opened in saved-questions-finish.test.ts,
 * and the whole way back to the page in v4-nothing-bought-twice.test.tsx.
 */
import { describe, expect, it } from "vitest";
import { STOPPED_READING, type StoppedReading } from "../../apps/api/src/saved-questions/service.js";
import { LOOK_FOR_OTHERS, createStartResume, type StartResumeDeps } from "../../apps/api/src/start-step/resume.js";
import type { StartResumed } from "../../apps/api/src/start-step/step.js";

const BINDING = { ownerScope: "scope", planKey: "premium", settingsVersion: 30 } as never;
const MINUTE = 60_000;

function world(over: Partial<StartResumeDeps> = {}, due: readonly StoppedReading[] = [{ id: "q1", ownerRef: "ana", tries: 0 }], how: (line: string) => StartResumed = () => "DONE") {
  const asked: string[] = [];
  const state = { now: Date.parse("2026-12-23T09:00:00.000Z"), due };
  const looks: boolean[] = [];
  const resumed: string[] = [];
  const lasts: boolean[] = [];
  const clarified: string[] = [];
  const ended: string[] = [];
  const reported: unknown[] = [];
  const deps: StartResumeDeps = {
    userOf: async (ownerRef) => { asked.push("account"); return `user-${ownerRef}`; },
    savedQuestions: {
      stopped: async (_now, look) => { looks.push(look); return { due: state.due, waiting: state.due.length > 0 }; },
      takeUp: async (_caller, _binding, id) => { asked.push(`open ${id}`); return { readLine: `line of ${id}`, readingLevel: "plain", choice: null, clarifyMissing: id === "q1" }; },
      takenUp: async ({ id }, as) => { ended.push(`${id} ${as}`); }
    },
    mayAsk: async () => { asked.push("consent"); return true; }, bindingOf: async () => { asked.push("plan"); return BINDING; },
    readPersonPool: async () => { asked.push("allowance"); return { empty: false, funding: null }; }, textGoesPublic: () => false,
    step: { resume: async (input, _keeper, last) => { resumed.push(`${input.ownerRef}: ${input.question_line}`); lasts.push(last); return how(input.question_line); } },
    clarify: async (_ownerRef, line) => { clarified.push(line); return { source: "NONE" }; },
    keeping: { finish: async () => undefined, keeperFor: () => ({}) as never },
    clock: () => new Date(state.now), report: (line) => { reported.push(line); }, ...over
  };
  return { pass: createStartResume(deps), state, asked, looks, resumed, lasts, clarified, ended, reported };
}
const readings = (count: number): readonly StoppedReading[] => Array.from({ length: count }, (_, at) => ({ id: `q${String(at)}`, ownerRef: "ana", tries: 0 }));

describe("the passes over the readings that stopped before their end", () => {
  it("each is taken up as its own person, with the clarifying questions only where they are missing", async () => {
    const w = world({}, [{ id: "q1", ownerRef: "ana", tries: 0 }, { id: "q2", ownerRef: "ana", tries: 2 }, { id: "q3", ownerRef: "bo", tries: 0 }]);
    expect(await w.pass()).toBe(3);
    expect([...w.resumed].sort()).toEqual(["ana: line of q1", "ana: line of q2", "bo: line of q3"]);
    expect(w.lasts).toEqual([false, false, true]);
    expect(w.clarified).toEqual(["line of q1"]);
    expect([...w.ended].sort()).toEqual(["q1 OVER", "q2 OVER", "q3 OVER"]);
    expect(w.reported).toEqual([{ event: "api.start_step.resumed", readings: 3 }]);
  });

  it("the account, the consent, the plan and the allowance are asked before a copy is opened, and any of them says no for it", async () => {
    const all = world();
    await all.pass();
    expect(all.asked).toEqual(["account", "consent", "plan", "allowance", "open q1"]);
    for (const [why, over] of Object.entries({
      "the account closed or frozen": { userOf: async () => null },
      "the consent withdrawn, or not one who may ask": { mayAsk: async () => false },
      "no plan that reads before Start": { bindingOf: async () => null },
      "nothing left in the allowance": { readPersonPool: async () => ({ empty: true, funding: null }) },
      "the consent could not be read": { mayAsk: async () => { throw new Error("made up"); } }
    } satisfies Record<string, Partial<StartResumeDeps>>)) {
      const w = world(over);
      expect(await w.pass(), why).toBe(0);
      expect(w.asked.filter((one) => one.startsWith("open")), why).toEqual([]);
      expect([w.resumed, w.clarified, w.ended], why).toEqual([[], [], []]);
    }
  });

  it("one another server took, or that the person deleted, is left alone; one that fails stops no other", async () => {
    const gone = world({ savedQuestions: { stopped: async () => ({ due: readings(1), waiting: true }), takeUp: async () => null, takenUp: async () => undefined } });
    expect(await gone.pass()).toBe(0);
    expect(gone.resumed).toEqual([]);
    const w = world({ userOf: async (ownerRef) => { if (ownerRef === "ana") throw new Error("made up"); return "user"; } }, [...readings(1), { id: "q2", ownerRef: "bo", tries: 0 }]);
    expect(await w.pass()).toBe(1);
    expect(w.resumed).toEqual(["bo: line of q2"]);
  });

  it("no AI to be reached: the first one tells, the others are not tried and lose nothing, and no pass begins for a quarter of an hour", async () => {
    let reachable = false;
    const w = world({}, readings(6), () => reachable ? "DONE" : "UNREACHED");
    expect(await w.pass()).toBe(1);
    expect(w.ended).toEqual(["q0 AGAIN"]);
    expect(w.clarified).toEqual([]);
    reachable = true;
    for (let minute = 1; minute < STOPPED_READING.againMs / MINUTE; minute += 1) {
      w.state.now += MINUTE;
      expect(await w.pass()).toBe(0);
    }
    expect(w.resumed).toHaveLength(1);
    w.state.now += MINUTE;
    expect(await w.pass()).toBe(6);
  });

  it("nothing was asked for a reason that may pass: another try for it, and the others go on; what is left for the person's Next is over", async () => {
    const w = world({}, readings(3), (line) => line.endsWith("q0") ? "NOT_NOW" : line.endsWith("q1") ? "LEFT" : "DONE");
    expect(await w.pass()).toBe(3);
    expect([...w.ended].sort()).toEqual(["q0 AGAIN", "q1 OVER", "q2 OVER"]);
    // Only a reading that came to its end is asked its clarifying questions too.
    expect(w.clarified).toEqual([]);
  });

  it("the first goes alone, then at most four beside each other", async () => {
    let now = 0;
    const beside: number[] = [];
    const w = world({ step: { resume: async () => { now += 1; beside.push(now); await new Promise((done) => { setTimeout(done, 5); }); now -= 1; return "DONE"; } } }, readings(11));
    expect(await w.pass()).toBe(11);
    expect(beside.slice(0, 2)).toEqual([1, 1]);
    expect(Math.max(...beside)).toBe(4);
  });

  it("looks for marks other servers made only for a while after this process begins to answer, and again after a pause", async () => {
    const w = world({}, []);
    const minutes = LOOK_FOR_OTHERS.forMs / MINUTE;
    for (let minute = 0; minute < minutes + 3; minute += 1) {
      await w.pass();
      w.state.now += MINUTE;
    }
    expect(w.looks).toEqual([...Array<boolean>(minutes).fill(true), false, false, false]);
    w.state.now += LOOK_FOR_OTHERS.pauseMs;
    await w.pass();
    expect(w.looks.at(-1)).toBe(true);
  });
});
