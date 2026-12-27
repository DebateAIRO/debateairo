// tests/unit/tree-sweep-rounds.test.ts
// The tree's sweep (apps/runner path-climb.ts) when more digs stand still than one pass walks: every one of them has its turn, a dig that
// needs no walk takes no place, and newer ones never push an older one back. The list is one in memory that keeps the database reader's
// promises (those that stood still between the two times, longest first, at most `limit`); no dig is really advanced. Made-up ids.
import { describe, expect, it } from "vitest";
import {
  TREE_SWEEP_DEFAULTS, delayedDigs, newTreeSweepRound, startTreeSweep, sweepTreeUpdates, writtenWhile, type TreeSweepSettings, type TreeUpdateSettings
} from "../../apps/runner/src/path-climb.js";
import { createPathRewriteInFlight } from "../../apps/runner/src/path-rewrite.js";

const LIMIT = TREE_SWEEP_DEFAULTS.limit;
const START = Date.parse("2026-12-20T12:00:00.000Z");
const MINUTE = 60_000;
const digNo = (no: number): string => `00000000-0000-4000-8000-${String(no).padStart(12, "0")}`;
const digs = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, at) => digNo(from + at));

/** Digs standing still since a time each, and a tree that notes each one it is asked to advance and leaves it as it was (its store away). */
function world(more: Partial<TreeUpdateSettings> = {}) {
  const stoodStill = new Map<string, number>();
  const walked: string[] = [];
  let clock = START;
  const tree = { writerRoleRef: "w", checkerRoleRef: "c", roles: {}, ...more,
    ports: { ownRewriteOf: async (dig: string) => { walked.push(dig); throw new Error("test: the store is away"); } } } as unknown as TreeUpdateSettings;
  const settings: TreeSweepSettings = { tree, now: () => new Date(clock),
    list: async (since, before, limit) => [...stoodStill].filter(([, at]) => at >= since.getTime() && at < before.getTime())
      .sort((one, other) => one[1] - other[1] || one[0].localeCompare(other[0])).slice(0, limit).map(([dig]) => dig) };
  const finished = new Set<string>();
  const waiting = new Map<string, number>();
  const round = newTreeSweepRound();
  return { stoodStill, settings, finished, waiting, round, walked,
    stop: (ids: readonly string[], at: number) => { ids.forEach((dig, no) => stoodStill.set(dig, at + no)); },
    clock: () => clock,
    pass: async (minutesOn = 5) => {
      walked.length = 0;
      const outcome = await sweepTreeUpdates(settings, finished, waiting, round);
      clock += minutesOn * MINUTE;
      return { ...outcome, walked: [...walked] };
    } };
}

describe("the tree's sweep with more digs than one pass walks", () => {
  it("the second and third pass reach the digs the first did not; then the oldest has its turn again", async () => {
    const sweep = world();
    sweep.stop(digs(0, 2 * LIMIT + 50), START - 120 * MINUTE);
    expect((await sweep.pass()).walked).toEqual(digs(0, LIMIT));
    expect((await sweep.pass()).walked).toEqual(digs(LIMIT, 2 * LIMIT));
    expect((await sweep.pass()).walked).toEqual(digs(2 * LIMIT, 2 * LIMIT + 50));
    expect((await sweep.pass()).walked).toEqual(digs(0, LIMIT));
  });

  it("newer digs that keep stopping, more on each pass than it walks, never hold back the older ones: each has its turn, and its next one, in time", async () => {
    const sweep = world();
    sweep.stop(digs(0, LIMIT + 50), START - 120 * MINUTE);
    const turnsOfOldest: number[] = [];
    const reached = new Set<string>();
    for (let pass = 0; pass < 6; pass += 1) {
      const { walked } = await sweep.pass();
      walked.forEach((dig) => reached.add(dig));
      if (walked.includes(digNo(0))) turnsOfOldest.push(pass);
      // The first round is the digs that stood still when it began, whatever stopped since.
      if (pass === 1) expect([...reached].sort()).toEqual(digs(0, LIMIT + 50));
      const from = 10_000 * (pass + 1);
      sweep.stop(digs(from, from + LIMIT + 50), sweep.clock() - 21 * MINUTE);
    }
    expect(turnsOfOldest).toEqual([0, 2]);
    // The second round: everything there when it began, three passes long, the first digs among them.
    expect(reached.size).toBeGreaterThan(3 * LIMIT);
  });

  it("a dig about to grow older than the window while it waits its turn still has it", async () => {
    const sweep = world();
    sweep.stop(digs(0, LIMIT + 1), START - TREE_SWEEP_DEFAULTS.windowMs + MINUTE);
    expect((await sweep.pass()).walked).toEqual(digs(0, LIMIT));
    expect((await sweep.pass()).walked).toEqual([digNo(LIMIT)]);
  });

  it("digs finished in this process, waiting for a suggestions ask, or whose next try is not due take no place of the pass", async () => {
    const delays = delayedDigs();
    const sweep = world({ delays });
    sweep.stop(digs(0, 3 * LIMIT + 5), START - 120 * MINUTE);
    digs(0, LIMIT).forEach((dig) => sweep.finished.add(dig));
    digs(LIMIT, 2 * LIMIT).forEach((dig) => sweep.waiting.set(dig, START + 60 * MINUTE));
    digs(2 * LIMIT, 3 * LIMIT).forEach((dig) => delays.failed(dig, START));
    // The first pass may end on digs it only passes over; the next one goes on behind them.
    const walked = [...(await sweep.pass(1)).walked, ...(await sweep.pass(1)).walked];
    expect(walked).toEqual(digs(3 * LIMIT, 3 * LIMIT + 5));
  });

  it("digs this process finished that the list no longer holds (too old by now): a pass that stops at its share still leaves the rest to the next", async () => {
    const sweep = world();
    digs(90_000, 90_000 + 3 * LIMIT).forEach((dig) => sweep.finished.add(dig));
    sweep.stop(digs(0, LIMIT + 50), START - 120 * MINUTE);
    expect((await sweep.pass()).walked).toEqual(digs(0, LIMIT));
    expect((await sweep.pass()).walked).toEqual(digs(LIMIT, LIMIT + 50));
  });

  it("as many digs as one pass walks, or fewer: every pass walks them all, oldest first, with what stopped since", async () => {
    const sweep = world();
    sweep.stop(digs(0, LIMIT - 1), START - 120 * MINUTE);
    expect((await sweep.pass()).walked).toEqual(digs(0, LIMIT - 1));
    sweep.stop([digNo(LIMIT - 1)], START - 60 * MINUTE);
    expect((await sweep.pass()).walked).toEqual(digs(0, LIMIT));
    expect((await sweep.pass()).walked).toEqual(digs(0, LIMIT));
  });

  it("a list that cannot be read keeps the round: the next pass goes on where the last one stopped", async () => {
    const sweep = world();
    sweep.stop(digs(0, LIMIT + 10), START - 120 * MINUTE);
    await sweep.pass();
    const away = { ...sweep.settings, list: async () => { throw new Error("test: the database is away"); } };
    expect(await sweepTreeUpdates(away, sweep.finished, sweep.waiting, sweep.round)).toEqual({ listed: 0, advanced: 0, skipped: 0 });
    expect((await sweep.pass()).walked).toEqual(digs(LIMIT, LIMIT + 10));
  });

  it("a dig something else is working on is passed over, never advanced beside it", async () => {
    const inFlight = createPathRewriteInFlight();
    const sweep = world({ inFlight });
    sweep.stop(digs(0, 3), START - 120 * MINUTE);
    const release = inFlight.begin(digNo(1))!;
    expect(await sweep.pass()).toMatchObject({ skipped: 3, walked: [digNo(0), digNo(2)] });
    release();
    expect((await sweep.pass()).walked).toEqual(digs(0, 3));
  });

  it("the runner's own timer keeps the round between its passes", async () => {
    const sweep = world();
    sweep.stop(digs(0, 5), START - 120 * MINUTE);
    const timer = startTreeSweep({ ...sweep.settings, limit: 2, everyMs: 1 });
    for (let at = 0; at < 2_000 && sweep.walked.length < 7; at += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    timer.stop();
    await timer.idle();
    expect(sweep.walked.slice(0, 7)).toEqual([...digs(0, 5), ...digs(0, 2)]);
  });
});

describe("a store under a claim on a dig", () => {
  it("takes every write while the claim is held; once it is lost its writes are refused, and it is still read", async () => {
    const kept: string[] = [];
    let held = true;
    const store = writtenWhile({ record: async (text: string) => { kept.push(text); return "RECORDED"; }, readLine: async () => [...kept] }, () => held, ["record"]);
    expect(await store.record("the first text")).toBe("RECORDED");
    held = false;
    expect(() => store.record("a text cut short by the loss")).toThrow(expect.objectContaining({ code: "RUNNER_CLAIM_LOST" }));
    expect(await store.readLine()).toEqual(["the first text"]);
  });
});
