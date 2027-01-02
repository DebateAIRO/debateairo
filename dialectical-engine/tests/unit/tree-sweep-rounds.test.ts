// tests/unit/tree-sweep-rounds.test.ts
// The tree's sweep (apps/runner path-climb.ts) when more digs stand still than one pass walks: every one of them has its turn, a dig that
// needs no walk takes no place, newer ones never push an older one back, and one with something to do now never waits for a round. The list is one in memory that keeps the database reader's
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

/**
 * Digs standing still since a time each, and a tree that notes each one it is asked to advance and leaves it as it was (its store away).
 * `nothingOwed`: the digs that answer as one whose rewrite failed does: nothing is owed them, and they are never remembered as finished.
 */
function world(more: Partial<TreeUpdateSettings> = {}, nothingOwed: ReadonlySet<string> = new Set()) {
  const stoodStill = new Map<string, number>();
  const walked: string[] = [];
  let clock = START;
  const tree = { writerRoleRef: "w", checkerRoleRef: "c", roles: {}, ...more,
    ports: { tree: { markDigSettled: async () => undefined }, ownRewriteOf: async (dig: string) => {
      walked.push(dig);
      if (nothingOwed.has(dig)) return { entry: { state: "FAILED" }, text: null };
      throw new Error("test: the store is away");
    } } } as unknown as TreeUpdateSettings;
  const settings: TreeSweepSettings = { tree, now: () => new Date(clock),
    list: async (since, before, limit) => [...stoodStill].filter(([, at]) => at >= since.getTime() && at < before.getTime())
      .sort((one, other) => one[1] - other[1] || one[0].localeCompare(other[0])).slice(0, limit).map(([dig]) => dig) };
  const finished = new Set<string>();
  const waiting = new Map<string, number>();
  const round = newTreeSweepRound();
  return { stoodStill, settings, finished, waiting, round, walked,
    stop: (ids: readonly string[], at: number) => { ids.forEach((dig, no) => stoodStill.set(dig, at + no)); },
    clock: () => clock,
    tick: (minutes: number) => { clock += minutes * MINUTE; },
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
      // The first round is the digs that stood still when it began: two passes reach them all, whatever stopped since. Beside them the second
      // pass walks only digs that stopped after the first one and have stood still long enough: half of it, and the places the round left.
      if (pass === 0) expect(walked).toEqual(digs(0, LIMIT));
      if (pass === 1) expect(walked).toEqual([...digs(10_000, 10_000 + LIMIT / 2), ...digs(LIMIT, LIMIT + 50), ...digs(10_000 + LIMIT / 2, 10_000 + LIMIT - 50)]);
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

  it("a dig that stops behind two thousand digs nothing is owed is walked by the first pass after it stood still long enough, and the round still reaches them all", async () => {
    const many = digs(0, 10 * LIMIT);
    const sweep = world({}, new Set(many));
    sweep.stop(many, START - 10 * 60 * MINUTE);
    const late = digNo(50_000);
    sweep.stop([late], START + 7 * MINUTE);
    const reached = new Set<string>();
    const walkedLateAt: number[] = [];
    for (let minutes = 0; minutes <= 55; minutes += 5) {
      const { walked } = await sweep.pass();
      walked.forEach((dig) => reached.add(dig));
      if (walked.includes(late)) walkedLateAt.push(minutes);
      expect(walked.length).toBeLessThanOrEqual(LIMIT);
    }
    // It stopped at minute 7 and has to stand still for 20.
    expect(walkedLateAt[0]).toBe(30);
    expect(many.filter((dig) => !reached.has(dig))).toEqual([]);
  });

  it("a dig left in the middle during a long round is tried again once it has stood still again, not a round later", async () => {
    const many = digs(0, 10 * LIMIT);
    const sweep = world({}, new Set(many));
    sweep.stop(many, START - 10 * 60 * MINUTE);
    const left = digNo(50_000);
    sweep.stop([left], START - 30 * MINUTE);
    const walkedAt: number[] = [];
    for (let minutes = 0; minutes <= 45; minutes += 5) if ((await sweep.pass()).walked.includes(left)) walkedAt.push(minutes);
    // The first pass of a process takes what stopped lately first.
    expect(walkedAt).toEqual([0, 20, 40]);
  });

  it("more digs that go first than half a pass: they take their half, the round has the other, so the oldest is reached all the same", async () => {
    const sweep = world({}, new Set(digs(0, 3 * LIMIT)));
    sweep.stop(digs(0, 3 * LIMIT), START - 10 * 60 * MINUTE);
    await sweep.pass();
    sweep.stop(digs(20_000, 20_000 + LIMIT), START - 18 * MINUTE);
    const { walked } = await sweep.pass();
    expect(walked).toEqual([...digs(20_000, 20_000 + LIMIT / 2), ...digs(LIMIT, LIMIT + LIMIT / 2)]);
    expect((await sweep.pass()).walked).toEqual([...digs(20_000 + LIMIT / 2, 20_000 + LIMIT), ...digs(LIMIT + LIMIT / 2, 2 * LIMIT)]);
  });

  it("a failed set of suggestions is asked again when it is due, though the round is long", async () => {
    const many = digs(0, 10 * LIMIT);
    const sweep = world({}, new Set(many));
    sweep.stop(many, START - 10 * 60 * MINUTE);
    const failed = many.at(-1)!;
    sweep.waiting.set(failed, START + 12 * MINUTE);
    const asked: number[] = [];
    const settings = { ...sweep.settings, owed: async (dig: string) => { if (dig === failed) asked.push((sweep.clock() - START) / MINUTE); return null; } };
    for (let pass = 0; pass < 4; pass += 1) {
      await sweepTreeUpdates(settings, sweep.finished, sweep.waiting, sweep.round);
      sweep.tick(5);
    }
    expect(asked).toEqual([15]);
    expect([sweep.waiting.size, [...sweep.finished]]).toEqual([0, [failed]]);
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

  it("does the same over a frozen store, and over one whose methods read their own fields", async () => {
    let held = true;
    const frozen = writtenWhile(Object.freeze({ record: async () => "RECORDED" }), () => held, ["record"]);
    class Counter { #count = 0; async record() { this.#count += 1; return this.#count; } }
    const counter = writtenWhile(new Counter(), () => held, ["record"]);
    expect([await frozen.record(), await counter.record(), await counter.record()]).toEqual(["RECORDED", 1, 2]);
    held = false;
    expect(() => frozen.record()).toThrow(expect.objectContaining({ code: "RUNNER_CLAIM_LOST" }));
    expect(() => counter.record()).toThrow(expect.objectContaining({ code: "RUNNER_CLAIM_LOST" }));
  });
});
