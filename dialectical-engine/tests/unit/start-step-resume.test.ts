/**
 * The pass that finishes the readings a stopped server left behind: who it asks for, and who it leaves alone. What a resumed reading asks
 * is in start-step-api-lists.test.ts, and the whole way back to the page in v4-nothing-bought-twice.test.tsx.
 */
import { describe, expect, it } from "vitest";
import { resumeStoppedReadings, type StartResumeDeps } from "../../apps/api/src/start-step/resume.js";

const BINDING = { ownerScope: "scope", planKey: "premium", settingsVersion: 30 } as never;

function world(over: Partial<StartResumeDeps> = {}, kept: Readonly<Record<string, readonly string[]>> = { ana: ["q1"] }) {
  const resumed: string[] = [];
  const clarified: string[] = [];
  const taken: string[] = [];
  const reported: unknown[] = [];
  const deps: StartResumeDeps = {
    owners: async () => Object.keys(kept), userOf: async (ownerRef) => `user-${ownerRef}`,
    savedQuestions: {
      interrupted: async ({ ownerRef }) => kept[ownerRef]!,
      takeUp: async (_caller, _binding, id) => {
        taken.push(id);
        return { readLine: `line of ${id}`, readingLevel: "plain", choice: null, clarifyMissing: id === "q1" };
      }
    },
    mayAsk: async () => true, bindingOf: async () => BINDING, readPersonPool: async () => ({ empty: false, funding: null }), textGoesPublic: () => false,
    step: { resume: async (input) => { resumed.push(`${input.ownerRef}: ${input.question_line}`); } },
    clarify: async (_ownerRef, line) => { clarified.push(line); return { source: "NONE" }; },
    keeping: { finish: async () => undefined, keeperFor: () => ({}) as never },
    clock: () => new Date(), report: (line) => { reported.push(line); }, ...over
  };
  return { deps, resumed, clarified, taken, reported };
}

describe("the pass over the readings a stopped server left behind", () => {
  it("takes each up as its own person, with the clarifying questions only where they are missing", async () => {
    const w = world({}, { ana: ["q1", "q2"], bo: ["q3"], cy: [] });
    expect(await resumeStoppedReadings(w.deps)).toBe(3);
    expect([...w.resumed].sort()).toEqual(["ana: line of q1", "ana: line of q2", "bo: line of q3"]);
    expect(w.clarified).toEqual(["line of q1"]);
    expect(w.reported).toEqual([{ event: "api.start_step.resumed", readings: 3 }]);
  });

  it("asks nothing, and does not use up the one resume, when the person could not ask now", async () => {
    for (const [why, over] of Object.entries({
      "the account closed or frozen": { userOf: async () => null },
      "the consent withdrawn, or not one who may ask": { mayAsk: async () => false },
      "nothing left in the allowance": { readPersonPool: async () => ({ empty: true, funding: null }) },
      "no plan that reads before Start": { bindingOf: async () => null }
    } satisfies Record<string, Partial<StartResumeDeps>>)) {
      const w = world(over);
      expect(await resumeStoppedReadings(w.deps), why).toBe(0);
      expect([w.taken, w.resumed, w.clarified], why).toEqual([[], [], []]);
    }
  });

  it("one another server took, or that the person deleted, is left alone; one that fails stops no other", async () => {
    const gone = world({ savedQuestions: { interrupted: async () => ["q1"], takeUp: async () => null } });
    expect(await resumeStoppedReadings(gone.deps)).toBe(0);
    expect(gone.resumed).toEqual([]);
    const w = world({ userOf: async (ownerRef) => { if (ownerRef === "ana") throw new Error("made up"); return "user"; } }, { ana: ["q1"], bo: ["q2"] });
    expect(await resumeStoppedReadings(w.deps)).toBe(1);
    expect(w.resumed).toEqual(["bo: line of q2"]);
  });

  it("at most four are read beside each other", async () => {
    let now = 0;
    let most = 0;
    const w = world({ step: { resume: async () => { now += 1; most = Math.max(most, now); await new Promise((done) => { setTimeout(done, 5); }); now -= 1; } } },
      { ana: Array.from({ length: 11 }, (_, at) => `q${String(at)}`) });
    expect(await resumeStoppedReadings(w.deps)).toBe(11);
    expect(most).toBe(4);
  });
});
