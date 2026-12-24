// A COMPANY THAT REFUSES WITHIN A MILLISECOND CLOSES NO GATE, however many checks want to leave at once. A gate counts calls that were under way
// together once, but a call refused in a millisecond is counted before the gate takes the next one in, so each of them counts. On the real gate
// program with real threads and the real clock: many calls sent as they come close it (the measure bites), and the runner's checks do not.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GATE_COUNT, previewModelRowForRef, type ProviderCallRequest, type ProviderGateway } from "@debateai/providers";
import { createOwnCompanyChecks } from "../../apps/runner/src/own-company-checks.js";
import { gateTrials, trialsOf, type TrialGate } from "../support/gate-trials.js";

const TRIALS = Number(process.env.REFUSED_AT_ONCE_TRIALS ?? 6);
const REF = "preview:deepseek-v4-1-flash-1017";
const BESIDE = "preview:mimo-v2-6-pro";
const modelOf = (ref: string): string => previewModelRowForRef(ref)!.model;
const subjects = { subjectOf: (ref: string) => ({ model: modelOf(ref), vendor: "deepinfra", gate: "deepinfra" }) };
const request = (callSiteKey: string) => ({ callSiteKey }) as unknown as ProviderCallRequest;
const SIZES = [[6, 0], [6, 1], [6, 2], [10, 0], [10, 1], [10, 2]] as const;
const told = (name: string, many: number, after: number, ends: object): void => {
  if (process.env.REFUSED_AT_ONCE_FIGURES === "1") console.log(`FIGURES ${name} ${String(many)} at once, refused after ${String(after)} ms: ${JSON.stringify(ends)}`);
};

let gates: ReturnType<typeof gateTrials>;
beforeAll(() => { gates = gateTrials(); });
afterAll(() => { gates.close(); });

it("sent as they come, ten calls at once bring the gate to the last count before its stop, where it holds every caller back", async () => {
  for (const [many, after] of SIZES) {
    const ends = await trialsOf(gates, TRIALS, async (gate) => {
      await Promise.allSettled(Array.from({ length: many }, () => gate.call(modelOf(REF), false, after)));
    });
    told("as they come", many, after, ends);
    // At its last count before the stop the gate holds every caller back, so it does not close: it stands there.
    if (many === 10 && after === 0) expect(ends.most).toBe(GATE_COUNT.closesAt - 1);
  }
}, 600_000);

describe("a one-company debate's checks by its own company", () => {
  /**
   * `many` checks at once behind one of each debate that is answered: at that answer they all may leave, and their company is gone.
   */
  const checks = async (gate: TrialGate, many: number, after: number, debates: number, over: Readonly<{ checker: string; writerIsLast: boolean }>): Promise<string[]> => {
    const rule = createOwnCompanyChecks({ subjects, readGate: () => gate.readGate(), sleep: () => new Promise((resolve) => { setTimeout(resolve, 1_500); }) });
    let answered = 0;
    const askOf = () => {
      const debate = rule.ofDebate(() => ({ writerRef: REF, writerIsLast: over.writerIsLast }));
      let first = true;
      const through = (ref: string): ProviderGateway => debate.inTurn(ref, debate.guarded(ref, { call: async () => {
        if (!first) return gate.call(modelOf(ref), false, after);
        first = false;
        const result = await gate.call(modelOf(ref), true, 20);
        // Every debate's first is answered before one of the others leaves: from here on nobody answers.
        for (answered += 1; answered < debates;) await new Promise((resolve) => { setTimeout(resolve, 1); });
        return result;
      } }));
      for (const ref of [REF, BESIDE]) through(ref);
      return () => through(over.checker).call(request("check")).then(() => "ANSWERED", (error: { cause?: { code?: string } }) => error.cause?.code ?? "NOT_REACHED");
    };
    return Promise.all(Array.from({ length: debates }, askOf).flatMap((ask) => Array.from({ length: Math.ceil(many / debates) + 1 }, () => ask())));
  };
  it("the first check of each of many debates, none of which knows yet whether the model answers: the gate stays open", async () => {
    const closed: Record<string, number> = {};
    for (const [many, after] of SIZES) {
      const ends = await trialsOf(gates, TRIALS, async (gate) => {
        const rule = createOwnCompanyChecks({ subjects, readGate: () => gate.readGate(), sleep: () => new Promise((resolve) => { setTimeout(resolve, 1_500); }) });
        await Promise.allSettled(Array.from({ length: many }, () => {
          const debate = rule.ofDebate(() => ({ writerRef: REF, writerIsLast: true }));
          return debate.inTurn(REF, debate.guarded(REF, { call: () => gate.call(modelOf(REF), false, after) })).call(request("check"));
        }));
      });
      told("the first of each debate", many, after, ends);
      closed[`${String(many)} at once, ${String(after)} ms`] = Math.max(ends.closed, ends.most - GATE_COUNT.leaveAtMost);
    }
    expect(Object.entries(closed).filter(([, gone]) => gone > 0)).toEqual([]);
  }, 900_000);
  it.each([
    ["of the writer's own model, one debate", 1, { checker: REF, writerIsLast: false }],
    ["of the model nobody stands behind, one debate", 1, { checker: REF, writerIsLast: true }],
    ["of another model, one debate", 1, { checker: BESIDE, writerIsLast: false }],
    ["of the model nobody stands behind, three debates", 3, { checker: REF, writerIsLast: true }]
  ] as const)("%s: the gate stays open", async (name, debates, over) => {
    const closed: Record<string, number> = {};
    for (const [many, after] of SIZES) {
      const ends = await trialsOf(gates, TRIALS, async (gate) => { await checks(gate, many, after, debates, over); });
      told(name, many, after, ends);
      closed[`${String(many)} at once, ${String(after)} ms`] = Math.max(ends.closed, ends.most - GATE_COUNT.leaveAtMost);
    }
    expect(Object.entries(closed).filter(([, gone]) => gone > 0)).toEqual([]);
  }, 900_000);
});
