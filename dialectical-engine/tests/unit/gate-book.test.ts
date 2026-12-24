// What the runner knows of a gate's count (gate-book.ts) by itself: one failure told twice, a check that is just leaving, and many looks at once.
import { describe, expect, it } from "vitest";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { gateStateFor } from "../support/other-company-gates.js";

const GATE = "deepinfra";
const THERE = async (): Promise<void> => undefined;

describe("the gate book", () => {
  it("one failure counts once, whoever tells it; another one counts too", async () => {
    const book = createGateBook({ readGate: async (gate) => gateStateFor(gate) });
    const failure = new Error("lost");
    book.lost(GATE, failure);
    book.lost(GATE, failure);
    expect(await book.look(GATE, (seen) => seen.lost)).toBe(1);
    book.lost(GATE, new Error("lost"));
    expect(await book.look(GATE, (seen) => seen.lost)).toBe(2);
  });

  it("a check of a one-company debate that is just leaving is seen by the other rules", async () => {
    const book = createGateBook({ readGate: async (gate) => gateStateFor(gate) });
    const over = await book.placeAt(GATE, async () => undefined, 7_000, true, THERE);
    expect(await book.look(GATE, (seen) => [seen.young, seen.leaving])).toEqual([1, true]);
    over!();
    expect(await book.look(GATE, (seen) => [seen.young, seen.leaving])).toEqual([0, false]);
  });

  it("many looks at the same moment share a read, and none gets one that began before it asked", async () => {
    let reads = 0;
    let unsent = 0;
    const answers: (() => void)[] = [];
    const book = createGateBook({ readGate: (gate) => {
      reads += 1;
      const state = gateStateFor(gate, { unsent });
      return new Promise((resolve) => { answers.push(() => { resolve(state); }); });
    } });
    const lost = () => book.look(GATE, (seen) => seen.lost);
    const early = lost();
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    unsent = 1;
    const late = Array.from({ length: 144 }, lost);
    answers.shift()!();
    expect(await early).toBe(0);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    answers.shift()!();
    expect([new Set(await Promise.all(late)), reads]).toEqual([new Set([1]), 2]);
  });

  it("a read that fails is nobody's next one", async () => {
    let reads = 0;
    const book = createGateBook({ readGate: async (gate) => { reads += 1; if (reads === 1) throw new Error("no answer"); return gateStateFor(gate); } });
    expect([await book.stateOf(GATE), (await book.stateOf(GATE))?.state]).toEqual([null, "active"]);
  });
});
