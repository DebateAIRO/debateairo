// Grouped panel scoring, the runner's batcher (apps/runner/src/panel-path-batch.ts): which positions form a path's round, when the round
// is asked (every position arrived or given up), one call per grading model with two arguments or more, what each argument gets back
// (an assessment, nothing: today's single call, or the stop), and what a late or ungrouped position gets. No model, no clock. Made-up data.
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import type { JudgeAssessment } from "@debateai/judgement";
import { createPanelPathBatcher, panelPathGroupsOf, type PanelPathGroupCall } from "../../apps/runner/src/panel-path-batch.js";

const assessment = (grade: number): JudgeAssessment => ({
  steelman: { summary: "Fair.", fidelity: grade }, critic: { summary: "A counter.", counterargumentStrength: 1 - grade, basis: "PLAUSIBLE_COUNTER" },
  evidence: { quality: grade, relevance: grade }, context: { fit: grade, ambiguityFlags: [] }, fallacy: { severity: 1 - grade, fatalFlags: [] }
});
const request = (key: string, graders: readonly string[]) =>
  ({ node: { key, statement: `${key} says something.` }, graders: graders.map((providerRef) => ({ providerRef, member: providerRef })) });
const settled = async (): Promise<void> => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };

describe("the groups of a path debate's plan", () => {
  it("are each path's root with its first round, and each later planned round; a leg answering its own round, a cross-reply and scrutiny stay out", () => {
    // Two roots (0, 1); root 0's round 1: 2, 3 (and 4 answers 3 in the same round); round 2: 5 (answers 2); scrutiny round 3: 6. Root 1: 7, a cross 8.
    const legs = [
      { rootIndex: 0, round: 1, parentIndex: 0, childIndex: 2, cross: false }, { rootIndex: 0, round: 1, parentIndex: 0, childIndex: 3, cross: false },
      { rootIndex: 0, round: 1, parentIndex: 3, childIndex: 4, cross: false }, { rootIndex: 0, round: 2, parentIndex: 2, childIndex: 5, cross: false },
      { rootIndex: 0, round: 3, parentIndex: 5, childIndex: 6, cross: false }, { rootIndex: 1, round: 1, parentIndex: 1, childIndex: 7, cross: false },
      { rootIndex: 1, round: 1, parentIndex: 1, childIndex: 8, cross: true }
    ];
    expect(panelPathGroupsOf({ roots: 2, legs, planned: 2 }).map((group) => [group.key, group.positions])).toEqual([
      ["root0:r1", [0, 2, 3]], ["root1:r1", [1, 7]]
    ]);
    // A round of one position is no group (its panel is per argument anyway).
    expect(panelPathGroupsOf({ roots: 1, legs: [], planned: 1 })).toEqual([]);
  });
});

describe("the batcher", () => {
  it("asks once every position arrived or was given up: one call per model with two arguments or more, each argument getting its own", async () => {
    const calls: { providerRef: string; keys: string[] }[] = [];
    const askGroup: PanelPathGroupCall<string> = async ({ providerRef, nodes }) => {
      calls.push({ providerRef, keys: nodes.map((node) => node.key) });
      return { judgementRef: `artifact:${providerRef}`, assessed: new Map(nodes.map((node) => [node.key, assessment(0.5)] as const)), missing: [] };
    };
    const batch = createPanelPathBatcher<string>({ askGroup, isStop: () => false });
    batch.open("root0:r1", [0, 2, 3, 9]);
    expect(batch.groupOf(3)).toBe("root0:r1");
    expect(batch.groupOf(5)).toBeNull();
    const answers: Map<number, ReadonlyMap<string, unknown>> = new Map();
    void batch.arrive(3, request("c", ["m1", "m2"])).then((got) => answers.set(3, got));
    void batch.arrive(0, request("a", ["m1", "m3"])).then((got) => answers.set(0, got));
    await settled();
    expect(calls).toEqual([]);
    void batch.arrive(2, request("b", ["m1", "m2"])).then((got) => answers.set(2, got));
    await settled();
    expect(calls).toEqual([]);
    // Position 9 is given up (its leg was never asked): the round is asked now, in plan order.
    batch.release(9);
    await settled();
    expect(calls).toEqual([{ providerRef: "m1", keys: ["a", "b", "c"] }, { providerRef: "m2", keys: ["b", "c"] }]);
    // m3 grades one argument only: never grouped, so its panel asks today's single call.
    expect([...answers.get(0)!.keys()]).toEqual(["m1"]);
    expect(answers.get(2)!.get("m2")).toEqual({ kind: "ASSESSED", assessment: assessment(0.5), judgementRef: "artifact:m2" });
    // Late, or in no group: nothing, at once.
    await expect(batch.arrive(9, request("late", ["m1"]))).resolves.toEqual(new Map());
    await expect(batch.arrive(42, request("x", ["m1"]))).resolves.toEqual(new Map());
  });

  it("an argument a grouped reply misses, or a call that fails, gets nothing for that model (today's single call); a stop is handed on", async () => {
    const stop = new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "stop");
    const askGroup: PanelPathGroupCall<string> = async ({ providerRef, nodes }) => {
      if (providerRef === "down") throw new Error("PROVIDER_ERROR");
      if (providerRef === "broke") throw stop;
      return { judgementRef: "artifact", assessed: new Map([[nodes[0]!.key, assessment(0.4)]]), missing: nodes.slice(1).map((node) => node.key) };
    };
    const batch = createPanelPathBatcher<string>({ askGroup, isStop: (error) => error === stop });
    batch.open("root1:r1", [1, 7]);
    const [first, second] = await Promise.all([batch.arrive(1, request("a", ["ok", "down", "broke"])), batch.arrive(7, request("b", ["ok", "down", "broke"]))]);
    expect(first.get("ok")?.kind).toBe("ASSESSED");
    expect(second.get("ok")).toBeUndefined();
    expect(first.get("down")).toBeUndefined();
    expect(first.get("broke")).toEqual({ kind: "STOPPED", error: stop });
    expect(second.get("broke")).toEqual({ kind: "STOPPED", error: stop });
  });

  it("Task 28c: points that name one long example go in parts, each told its number, every point scored; the short ones go whole, with no number", async () => {
    const calls: { keys: number; part: unknown }[] = [];
    const askGroup: PanelPathGroupCall<string> = async (input) => {
      calls.push({ keys: input.nodes.length, part: "part" in input ? input.part : "whole" });
      return { judgementRef: "artifact", assessed: new Map(input.nodes.map((node) => [node.key, assessment(0.5)] as const)), missing: [] };
    };
    const scored = async (group: string, first: number, citedExtract?: string) => {
      const batch = createPanelPathBatcher<string>({ askGroup, isStop: () => false });
      const places = Array.from({ length: 12 }, (_unused, at) => first + at);
      batch.open(group, places);
      const answers = await Promise.all(places.map((place) => { const asked = request(`k${String(place)}`, ["m1"]);
        return batch.arrive(place, citedExtract === undefined ? asked : { ...asked, node: { ...asked.node, citedExtract } }); }));
      expect(answers.map((answer) => answer.get("m1")?.kind)).toEqual(places.map(() => "ASSESSED"));
      return calls.splice(0);
    };
    expect(await scored("root0:r1", 0)).toEqual([{ keys: 12, part: "whole" }]);
    expect(await scored("root0:r1", 0, JSON.stringify({ id: "S1-1", quote: "r".repeat(16_000) }))).toEqual([{ keys: 9, part: 1 }, { keys: 3, part: 2 }]);
  });

  it("a group whose every position is given up asks nothing; a position is in one group only", async () => {
    let asked = 0;
    const batch = createPanelPathBatcher<string>({ askGroup: async () => { asked += 1; throw new Error("never"); }, isStop: () => false });
    batch.open("root0:r1", [0, 2]);
    batch.release(0);
    batch.release(2);
    await settled();
    expect(asked).toBe(0);
    expect(() => batch.open("root0:r2", [2])).toThrow("PANEL_PATH_POSITION_IN_TWO_GROUPS");
    expect(() => batch.open("root0:r1", [5])).toThrow("PANEL_PATH_GROUP_OPENED_TWICE");
  });
});
