// A COMPANY THAT REFUSES WITHIN A MILLISECOND USES UP NO GATE'S LAST TRY, by whatever the runner sends more than one of at the same moment beside what debates
// write: the reviews of ordinary debates, the attackers of a composed answer, the copies that rescue broken replies, all of them with a one-company
// debate's own checks on one book, and the small calls of many pickups. On the real gate program with real threads and the real
// clock: it holds everybody's calls back at a count of four, so calls sent as they come end there, and the runner's end at three at most.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STRUCTURE_REPAIR_CALL_SITE_PREFIX } from "@debateai/kernel";
import { GATE_COUNT, PreviewGateUnsent, createPersonGates, observeClaimTimeTarget, parseProviderDiscoveryTargets, previewModelRowForRef, previewTargetJsonRow, type PreviewGateState, type ProviderCallRequest } from "@debateai/providers";
import { createChecksSpareGates } from "../../apps/runner/src/checks-spare-gates.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { createOwnCompanyChecks } from "../../apps/runner/src/own-company-checks.js";
import { createPickupChecks } from "../../apps/runner/src/pickup-checks.js";
import { gateTrials, trialsOf, type TrialGate } from "../support/gate-trials.js";

const TRIALS = Number(process.env.REFUSED_AT_ONCE_TRIALS ?? 6);
const REFS = ["preview:deepseek-v4-1-flash-1017", "preview:qwen-3-8-flash", "preview:mimo-v2-6-pro"] as const;
const modelOf = (ref: string): string => previewModelRowForRef(ref)!.model;
const subjects = { subjectOf: (ref: string) => ({ model: modelOf(ref), vendor: "deepinfra", gate: "deepinfra" }) };
const asked = (callSiteKey: string) => ({ callSiteKey }) as unknown as ProviderCallRequest;
const SIZES = [[6, 0], [6, 1], [6, 2], [10, 0], [10, 1], [10, 2]] as const;
/** The minute before a resend, shortened: longer than the second a gate's answer may be old. */
const sleep = () => new Promise<void>((resolve) => { setTimeout(resolve, 1_500); });

let gates: ReturnType<typeof gateTrials>;
beforeAll(() => { gates = gateTrials(); });
afterAll(() => { gates.close(); });

async function keepsATry(name: string, one: (gate: TrialGate, many: number, after: number) => Promise<unknown>): Promise<void> {
  const spent: Record<string, number> = {};
  for (const [many, after] of SIZES) {
    const ends = await trialsOf(gates, TRIALS, async (gate) => { await one(gate, many, after); });
    if (process.env.REFUSED_AT_ONCE_FIGURES === "1") console.log(`FIGURES ${name} ${String(many)} at once, refused after ${String(after)} ms: ${JSON.stringify(ends)}`);
    expect(ends.lost, name).toBeGreaterThan(0);
    // At four the gate itself holds every caller back: a rule of the runner that let it come there would hide behind that.
    expect(ends.most, name).toBeLessThanOrEqual(GATE_COUNT.leaveAtMost);
    spent[`${String(many)} at once, ${String(after)} ms`] = ends.spent;
  }
  expect(Object.entries(spent).filter(([, gone]) => gone > 0), name).toEqual([]);
}

describe("the checks of ordinary debates", () => {
  const RESCUE = `${STRUCTURE_REPAIR_CALL_SITE_PREFIX}JUDGE`;
  it.each([
    ["reviews", ["JUDGE:review:a"], 1, false],
    ["attackers of a composed answer", ["ENDGAME:ATTACK:1"], 3, false],
    ["copies that rescue a broken reply", [RESCUE], 1, false],
    ["all of them", ["JUDGE:review:a", "ENDGAME:ATTACK:1", RESCUE], 3, false],
    ["all of them, their company gone after an answer to each AI", ["JUDGE:review:a", "ENDGAME:ATTACK:1", RESCUE], 3, true]
  ] as const)("%s: the gate keeps its last try", async (name, keys, ais, answeredFirst) => {
    await keepsATry(name, async (gate, many, after) => {
      const rule = createChecksSpareGates({ subjects, book: createGateBook({ readGate: () => gate.readGate() }), sleep });
      let away = !answeredFirst;
      const through = (ref: string) => rule.gateway(ref, { call: () => gate.call(modelOf(ref), !away, after) });
      if (answeredFirst) await Promise.all(REFS.map((ref) => through(ref).call(asked("JUDGE"))));
      away = true;
      await Promise.allSettled(Array.from({ length: many }, (_, n) => through(REFS[n % ais]!).call(asked(keys[n % keys.length]!))));
    });
  }, 1_800_000);

  it("beside a one-company debate's own checks, on one book: the gate keeps its last try", async () => {
    await keepsATry("ordinary and own-company checks", async (gate, many, after) => {
      const book = createGateBook({ readGate: () => gate.readGate() });
      const rule = createChecksSpareGates({ subjects, book, sleep });
      const debate = createOwnCompanyChecks({ subjects, book, sleep })
        .ofDebate((request) => request.callSiteKey.startsWith("own") ? { writerRef: REFS[0], writerIsLast: true } : null);
      let away = false;
      const through = (ref: string) => debate.inTurn(ref, debate.guarded(ref, rule.gateway(ref, { call: () => gate.call(modelOf(ref), !away, after) })));
      // An answered check of its own: from here on the debate's checks of that AI need not wait for one another.
      await through(REFS[0]).call(asked("own"));
      away = true;
      await Promise.allSettled(Array.from({ length: many }, (_, n) => through(REFS[n % 2]!).call(asked(n % 2 === 0 ? "own" : "JUDGE:review:a"))));
    });
  }, 1_800_000);
});

describe("the small calls of many pickups at the same moment", () => {
  const TARGETS = Object.fromEntries(REFS.map((ref) => {
    const maker = previewModelRowForRef(ref)!.maker;
    return [ref, parseProviderDiscoveryTargets(JSON.stringify([previewTargetJsonRow(ref)]), [{ providerRef: ref, maker }])[0]!];
  }));
  const THERE = async (): Promise<boolean> => true;
  /** The gate's answer, with its own word that it brings a count back by itself, or from a program that says nothing of it. */
  const saying = async (gate: TrialGate, clears: boolean): Promise<PreviewGateState> => {
    const { trials: _trials, ...state } = await gate.readGate();
    return clears ? { ...state, trials: { clearsFrom: 1 } } as PreviewGateState : state;
  };
  /** Many pickups, each asking its own AIs; `held`: by the runner's rule, or as they come. */
  const pickups = (gate: TrialGate, many: number, after: number, ais: number, held: boolean, clears = true,
    book = createGateBook({ readGate: () => saying(gate, clears) })): Promise<unknown> => {
    const refused: typeof fetch = async (_url, asking) => {
      const { model } = JSON.parse(String(asking!.body)) as { model: string };
      await gate.call(model, false, after).catch(() => { throw new PreviewGateUnsent(); });
      return new Response("{}");
    };
    const observe = (ref: string, through: typeof fetch, preview: boolean) =>
      observeClaimTimeTarget({ preview, target: TARGETS[ref]!, timeoutMs: 60_000, clock: () => new Date(), sleep, fetchImplementation: through });
    const checks = createPickupChecks({ subjects, book, gates: { deepinfra: { places: async () => 10 } }, fetch: refused,
      observe: (ref, through) => observe(ref, through, false), sleep });
    const ofPickup = (n: number): string[] => Array.from({ length: ais }, (_, k) => REFS[(n + k) % ais]!);
    return Promise.all(Array.from({ length: many }, async (_, n) => {
      if (held) return checks.panel(ofPickup(n), THERE);
      for (const ref of ofPickup(n)) await observe(ref, refused, true);
    }));
  };
  it.each([
    ["of one AI", 1, true], ["of three AIs behind one gate", 3, true],
    ["of one AI, at a gate that does not bring its count back", 1, false], ["of three AIs behind such a gate", 3, false]
  ] as const)("%s: the gate keeps its last try", async (name, ais, clears) => {
    await keepsATry(`pickups ${name}`, (gate, many, after) => pickups(gate, many, after, ais, true, clears));
  }, 1_800_000);

  it.each([[true], [false]])("beside the reviews of debates that go on, on one book (the gate brings its count back: %s): the gate keeps its last try", async (clears) => {
    await keepsATry("pickups and reviews", async (gate, many, after) => {
      const book = createGateBook({ readGate: () => saying(gate, clears) });
      const rule = createChecksSpareGates({ subjects, book, sleep });
      await Promise.allSettled([pickups(gate, many, after, 3, true, clears, book), ...Array.from({ length: many }, (_, n) =>
        rule.gateway(REFS[n % 3]!, { call: () => gate.call(modelOf(REFS[n % 3]!), false, after) }).call(asked("JUDGE:review:a")))]);
    });
  }, 1_800_000);

  it("the moment of an upload, two runners with their pickups and two servers with people's presses, the last try with one of them: the gate stays open", async () => {
    for (const after of [0, 2, 300]) {
      const ends = await trialsOf(gates, TRIALS, async (gate) => {
        const model = modelOf(REFS[0]);
        const server = (front: boolean) => createPersonGates({ deepinfra: { places: async () => 10, state: () => gate.readGate() } } as never, undefined, undefined,
          { mayTryLast: () => front } as never);
        await Promise.allSettled([true, false].flatMap((front) => {
          const guard = server(front);
          return [pickups(gate, 10, after, 3, true), ...Array.from({ length: 8 }, () => guard.send("deepinfra", async () => { await gate.call(model, false, after); }))];
        }));
      });
      if (process.env.REFUSED_AT_ONCE_FIGURES === "1") console.log(`FIGURES an upload, refused after ${String(after)} ms: ${JSON.stringify(ends)}`);
      expect(ends.lost).toBeGreaterThan(0);
      // Four runners and servers, each with its own book: together they may bring it to four, where the gate holds everybody back.
      expect([ends.closed, ends.most <= GATE_COUNT.closesAt - 1], `refused after ${String(after)} ms`).toEqual([0, true]);
    }
  }, 1_800_000);

  it("sent as they come, ten of them bring it to the count at which it holds everybody's calls back, and it does not close", async () => {
    const ends = await trialsOf(gates, TRIALS, async (gate) => { await pickups(gate, 10, 0, 1, false); });
    if (process.env.REFUSED_AT_ONCE_FIGURES === "1") console.log(`FIGURES pickups as they come 10 at once, refused after 0 ms: ${JSON.stringify(ends)}`);
    expect(ends.spent).toBeGreaterThan(0);
    expect([ends.closed, ends.most]).toEqual([0, GATE_COUNT.closesAt - 1]);
  }, 600_000);
});
