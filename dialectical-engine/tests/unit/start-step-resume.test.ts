/**
 * The passes that finish the readings that stopped before their end: in which order they ask, whom they leave alone, and what happens when no
 * AI can be reached. What a resumed reading asks is in start-step-api-lists.test.ts, which copies are opened in saved-questions-finish.test.ts,
 * and the whole way back to the page in v4-nothing-bought-twice.test.tsx.
 */
import { describe, expect, it } from "vitest";
import { STOPPED_READING, SavedQuestionUnwritableError, type StoppedReading } from "../../apps/api/src/saved-questions/service.js";
import { createStartGates } from "../../apps/api/src/start-step/gates.js";
import { CANNOT_WRITE, LOOK_FOR_OTHERS, ONE_PASS, createStartResume, type StartResumeDeps } from "../../apps/api/src/start-step/resume.js";
import type { StartResumed } from "../../apps/api/src/start-step/step.js";

const BINDING = { ownerScope: "scope", planKey: "premium", settingsVersion: 30 } as never;
const MINUTE = 60_000;
const HAIKU = "claude-haiku-5-5";
const GLM = "zai-org/GLM-5.3-Flash";

function world(over: Partial<StartResumeDeps> = {}, due: readonly StoppedReading[] = [{ id: "q1", ownerRef: "ana", tries: 0 }], how: (line: string) => StartResumed = () => "DONE") {
  const asked: string[] = [];
  const state = { now: Date.parse("2026-12-23T09:00:00.000Z"), due };
  const looks: boolean[] = [];
  const resumed: string[] = [];
  /** Each vendor's count of calls that never reached it. */
  const counts: Record<string, number> = { anthropic: 0, deepinfra: 0 };
  const port = (provider: string) => ({ state: async () => ({ provider, state: "active", windowOpen: true, counts: { unsent_streak: counts[provider] } }) as never });
  const keepers: unknown[] = [];
  const clarified: string[] = [];
  const ended: string[] = [];
  const reported: unknown[] = [];
  const deps: StartResumeDeps = {
    userOf: async (ownerRef) => { asked.push("account"); return `user-${ownerRef}`; },
    savedQuestions: {
      stopped: async (_now, look) => { looks.push(look); return { due: state.due, waiting: state.due.length > 0 }; },
      takeUp: async (_caller, _binding, id) => { asked.push(`open ${id}`); return { readLine: `line of ${id}`, readingLevel: "plain", choice: null, clarifyMissing: id === "q1", beforeStartId: null, checkRef: `check of ${id}` }; },
      takenUp: async ({ id }, as) => { ended.push(`${id} ${as}`); }
    },
    mayAsk: async () => { asked.push("consent"); return true; }, bindingOf: async () => { asked.push("plan"); return BINDING; },
    readPersonPool: async () => { asked.push("allowance"); return { empty: false, funding: null }; }, textGoesPublic: () => false,
    step: { asks: async () => { asked.push("gates"); return [HAIKU, GLM]; }, resume: async (input, _keeper, gates) => {
      resumed.push(`${input.ownerRef}: ${input.question_line}`);
      const end = how(input.question_line);
      await gates.call(GLM, { queue: true, wanted: () => true, send: async () => ({ value: null, answered: end !== "UNREACHED" }) });
      return end;
    } },
    gates: createStartGates({ anthropic: port("anthropic"), deepinfra: port("deepinfra") }, async () => undefined),
    oneAtATime: async (pass) => pass(() => true),
    clarify: async (_ownerRef, line) => { clarified.push(line); return { source: "NONE" }; },
    keeping: { finish: async () => undefined, keeperFor: (...given) => { keepers.push(given.at(-1)); return {} as never; } },
    clock: () => new Date(state.now), report: (line) => { reported.push(line); }, ...over
  };
  return { pass: createStartResume(deps), state, counts, keepers, asked, looks, resumed, clarified, ended, reported };
}
const readings = (count: number): readonly StoppedReading[] => Array.from({ length: count }, (_, at) => ({ id: `q${String(at)}`, ownerRef: "ana", tries: 0 }));

describe("the passes over the readings that stopped before their end", () => {
  it("each is taken up as its own person, with the clarifying questions only where they are missing", async () => {
    const w = world({}, [{ id: "q1", ownerRef: "ana", tries: 0 }, { id: "q2", ownerRef: "ana", tries: 2 }, { id: "q3", ownerRef: "bo", tries: 0 }]);
    expect(await w.pass()).toBe(3);
    expect([...w.resumed].sort()).toEqual(["ana: line of q1", "ana: line of q2", "bo: line of q3"]);
    // Each is told which one kept question it is of.
    expect([...w.keepers].sort()).toEqual(["q1", "q2", "q3"]);
    expect(w.clarified).toEqual(["line of q1"]);
    expect([...w.ended].sort()).toEqual(["q1 OVER", "q2 OVER", "q3 OVER"]);
    expect(w.reported).toEqual([{ event: "api.start_step.resumed", readings: 3 }]);
  });

  it("the small calls it makes are of the question the copy says: its own id for the lists, and its id and its check for the questions", async () => {
    const lists: unknown[] = [];
    const questions: unknown[] = [];
    for (const beforeStartId of ["77777777-7777-4777-8777-777777777777", null]) {
      const w = world({ clarify: async (_ownerRef, _line, _funding, made) => { questions.push(made); return { source: "NONE" }; },
        step: { asks: async () => [HAIKU], resume: async (input: { before_start_id?: string }) => { lists.push(input.before_start_id); return "DONE"; } } as never,
        savedQuestions: { stopped: async () => ({ due: [{ id: "q1", ownerRef: "ana", tries: 0 }], waiting: true }), takenUp: async () => undefined,
          takeUp: async () => ({ readLine: "line", readingLevel: "plain", choice: null, clarifyMissing: true, beforeStartId, checkRef: "check" }) } as never });
      await w.pass();
    }
    expect(lists).toEqual(["77777777-7777-4777-8777-777777777777", undefined]);
    expect(questions).toEqual([{ beforeStartId: "77777777-7777-4777-8777-777777777777", checkRef: "check" }, { beforeStartId: null, checkRef: "check" }]);
  });

  it("another server makes the pass: nothing is asked and nothing opened here; with no reading that stopped, the turn is not even asked for", async () => {
    let turns = 0;
    const w = world({ oneAtATime: async () => { turns += 1; return null; } });
    expect(await w.pass()).toBe(0);
    expect([turns, w.asked, w.ended, w.reported]).toEqual([1, [], [], []]);
    const none = world({ oneAtATime: async () => { turns += 1; return null; } }, []);
    await none.pass();
    expect(turns).toBe(1);
  });

  it("the turn lost in the middle: no further question is begun, and none after it is asked about", async () => {
    let mine = true;
    const w = world({ oneAtATime: async (pass) => pass(() => mine) }, readings(3), () => { mine = false; return "DONE"; });
    expect(await w.pass()).toBe(1);
    expect(w.resumed).toHaveLength(1);
  });

  it("the account, the consent, the plan, the gates and the allowance are asked before a copy is opened, and any of them says no for it", async () => {
    const all = world();
    await all.pass();
    expect(all.asked).toEqual(["account", "consent", "plan", "gates", "allowance", "open q1"]);
    for (const [why, over] of Object.entries({
      "the account closed or frozen": { userOf: async () => null },
      "the consent withdrawn, or not one who may ask": { mayAsk: async () => false },
      "no plan that reads before Start": { bindingOf: async () => null },
      "no AI that reads before Start": { step: { asks: async () => [], resume: async () => "DONE" } },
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

  it("one after another, and none is begun once the pass has run for a minute: the next pass goes on with them", async () => {
    const w = world({}, readings(5), () => { w.state.now += 25_000; return "DONE"; });
    expect(await w.pass()).toBe(3);
    expect(ONE_PASS.beginsForMs).toBe(MINUTE);
    expect(w.resumed).toEqual(["ana: line of q0", "ana: line of q1", "ana: line of q2"]);
  });

  it("a gate that lets nothing of ours through: nothing is opened and no try is used, however long; once it opens again they go on", async () => {
    for (const [provider, before] of [["anthropic", []], ["deepinfra", ["account", "consent", "plan", "gates"]]] as const) {
      const w = world({}, readings(1));
      w.counts[provider] = 1;
      for (let minute = 0; minute < 90; minute += 1) {
        expect(await w.pass(), provider).toBe(0);
        w.state.now += MINUTE;
      }
      expect(w.asked.slice(0, 4), provider).toEqual(before);
      expect(w.asked.filter((one) => one.startsWith("open") || one === "allowance"), provider).toEqual([]);
      expect([w.resumed, w.ended], provider).toEqual([[], []]);
      w.counts[provider] = 0;
      expect(await w.pass(), provider).toBe(1);
    }
  });

  it("held in the middle: no try is used, and the others of the pass go on; its questions are asked only while their gate lets them", async () => {
    const w = world({}, readings(3), (line) => line.endsWith("q0") ? "HELD" : "DONE");
    expect(await w.pass()).toBe(3);
    expect(w.ended).toEqual(["q0 HELD", "q1 OVER", "q2 OVER"]);
    expect(w.clarified).toEqual(["line of q1"]);
    const shut = world({}, [{ id: "q1", ownerRef: "ana", tries: 0 }], () => { shut.counts.anthropic = 1; return "DONE"; });
    expect(await shut.pass()).toBe(1);
    expect([shut.clarified, shut.ended]).toEqual([[], ["q1 OVER"]]);
  });

  it("the clarifying questions that could not be reached end the pass too: the gate's own count says so", async () => {
    const w = world({ clarify: async () => { w.counts.anthropic = 1; return { source: "NONE" }; } }, [{ id: "q1", ownerRef: "ana", tries: 0 }, { id: "q2", ownerRef: "ana", tries: 0 }]);
    expect(await w.pass()).toBe(1);
    expect(w.resumed).toEqual(["ana: line of q1"]);
  });

  it("nothing can be written: nothing is asked, and the passes wait longer and longer; another question that can be is not held for it", async () => {
    let unwritable: readonly string[] = ["q0", "q1"];
    let tried = 0;
    const saved = { stopped: async () => ({ due: readings(2), waiting: true }), takenUp: async () => undefined, takeUp: async (_caller: unknown, _binding: unknown, id: string) => {
      tried += 1;
      if (unwritable.includes(id)) throw new SavedQuestionUnwritableError();
      return { readLine: `line of ${id}`, readingLevel: "plain" as const, choice: null, clarifyMissing: false, beforeStartId: null, checkRef: `check of ${id}` };
    } };
    const w = world({ savedQuestions: saved });
    const at: number[] = [];
    for (let minute = 0; minute < 6 * 60; minute += 1) {
      const before = tried;
      expect(await w.pass()).toBe(0);
      if (tried > before) at.push(minute);
      w.state.now += MINUTE;
    }
    expect(at).toEqual([0, 2, 6, 14, 30, 62, 122, 182, 242, 302]);
    expect(CANNOT_WRITE).toEqual({ firstMs: 2 * MINUTE, mostMs: 60 * MINUTE });
    expect(w.resumed).toEqual([]);
    unwritable = ["q0"];
    w.state.now += 60 * MINUTE;
    expect(await w.pass()).toBe(1);
    w.state.now += MINUTE;
    expect(await w.pass()).toBe(1);
    expect(w.resumed).toEqual(["ana: line of q1", "ana: line of q1"]);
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
