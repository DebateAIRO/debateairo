/**
 * The typical figure shown before a start (packages/budget/src/typical-estimate.ts): what similar finished runs were really
 * charged, normalised per path, as a median and a 90th percentile for the asked number of paths; a start figure per path while
 * a class has fewer than five runs. It decides nothing. Every figure here is made up, but the start table's, which the module
 * keeps to itself and these tests pin.
 */
import { describe, expect, it } from "vitest";
import {
  RecentChargesTypicalEstimator,
  TYPICAL_RUN_SPEND_SOURCES,
  typicalRunCostFromSamples,
  typicalStartPerPathMicros,
  type TypicalRunClass,
  type TypicalRunSample,
  type TypicalRunSampleSource
} from "@debateai/budget";

const MAX = 10_000_000;
const START = 1_000;

/** Samples of one path each at these costs. */
const onePath = (...costs: number[]): TypicalRunSample[] => costs.map((costMicros) => ({ costMicros, paths: 1 }));

describe("typicalRunCostFromSamples", () => {
  it("from five samples: the median and the 90th percentile (nearest rank) per path, times the paths", () => {
    // Per path 100, 200, 300, 400, 500: median 300; rank ceil(5 x 0.9) = 5, 500.
    expect(typicalRunCostFromSamples({ samples: onePath(500, 100, 400, 200, 300), paths: 3, maximumMicros: MAX, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 900, highMicros: 1_500, basis: "RUNS" });
  });

  it("an even sample's median is the mean of the middle two; the 90th percentile of ten is the ninth", () => {
    const samples = onePath(10, 20, 30, 40, 50, 60, 70, 80, 90, 1_000);
    expect(typicalRunCostFromSamples({ samples, paths: 1, maximumMicros: MAX, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 55, highMicros: 90, basis: "RUNS" });
    const twenty = onePath(...Array.from({ length: 20 }, (_, index) => (index + 1) * 10));
    // Median of 10 … 200: (100 + 110) / 2; rank ceil(20 x 0.9) = 18, 180.
    expect(typicalRunCostFromSamples({ samples: twenty, paths: 2, maximumMicros: MAX, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 210, highMicros: 360, basis: "RUNS" });
  });

  it("normalises each run per path, so runs of every width teach every width", () => {
    const samples: TypicalRunSample[] = [
      { costMicros: 300, paths: 3 }, { costMicros: 500, paths: 5 }, { costMicros: 700, paths: 7 },
      { costMicros: 200, paths: 1 }, { costMicros: 60, paths: 2 }
    ];
    // Per path: 100, 100, 100, 200, 30 → sorted 30, 100, 100, 100, 200: median 100, 90th 200.
    expect(typicalRunCostFromSamples({ samples, paths: 5, maximumMicros: MAX, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 500, highMicros: 1_000, basis: "RUNS" });
    // A fractional figure per path is rounded only once multiplied: 10 / 3 per path, for 3 paths, is 10.
    const thirds = Array.from({ length: 5 }, () => ({ costMicros: 10, paths: 3 }));
    expect(typicalRunCostFromSamples({ samples: thirds, paths: 3, maximumMicros: MAX, startPerPathMicros: START }).typicalMicros).toBe(10);
  });

  it("is trusted from five samples; with four, the start figure per path, and its high 140 hundredths of it", () => {
    expect(typicalRunCostFromSamples({ samples: onePath(5, 5, 5, 5), paths: 4, maximumMicros: MAX, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 4_000, highMicros: 5_600, basis: "START" });
    expect(typicalRunCostFromSamples({ samples: [], paths: 1, maximumMicros: MAX, startPerPathMicros: 17_000 }))
      .toEqual({ typicalMicros: 17_000, highMicros: 23_800, basis: "START" });
    expect(typicalRunCostFromSamples({ samples: onePath(5, 5, 5, 5, 5), paths: 4, maximumMicros: MAX, startPerPathMicros: START }).basis)
      .toBe("RUNS");
  });

  it("caps both at the most one run may spend, and the high one never below the typical one", () => {
    expect(typicalRunCostFromSamples({ samples: onePath(100, 200, 300, 400, 500), paths: 3, maximumMicros: 1_000, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 900, highMicros: 1_000, basis: "RUNS" });
    expect(typicalRunCostFromSamples({ samples: onePath(100, 200, 300, 400, 500), paths: 7, maximumMicros: 1_000, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 1_000, highMicros: 1_000, basis: "RUNS" });
    expect(typicalRunCostFromSamples({ samples: [], paths: 7, maximumMicros: 5_000, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 5_000, highMicros: 5_000, basis: "START" });
    for (const result of [
      typicalRunCostFromSamples({ samples: onePath(1, 1, 1, 1, 1), paths: 1, maximumMicros: MAX, startPerPathMicros: START }),
      typicalRunCostFromSamples({ samples: onePath(9, 9, 9, 9, 9), paths: 2, maximumMicros: MAX, startPerPathMicros: START })
    ]) expect(result.highMicros).toBeGreaterThanOrEqual(result.typicalMicros);
  });

  it("is at least one micro-unit, even for runs that were charged nothing", () => {
    expect(typicalRunCostFromSamples({ samples: onePath(0, 0, 0, 0, 0), paths: 2, maximumMicros: MAX, startPerPathMicros: START }))
      .toEqual({ typicalMicros: 1, highMicros: 1, basis: "RUNS" });
  });

  it("refuses a sample, a width, a maximum or a start figure that is not a whole number in range", () => {
    const bad: Array<Parameters<typeof typicalRunCostFromSamples>[0]> = [
      { samples: [{ costMicros: -1, paths: 1 }], paths: 1, maximumMicros: MAX, startPerPathMicros: START },
      { samples: [{ costMicros: 1, paths: 0 }], paths: 1, maximumMicros: MAX, startPerPathMicros: START },
      { samples: [{ costMicros: 1.5, paths: 1 }], paths: 1, maximumMicros: MAX, startPerPathMicros: START },
      { samples: [], paths: 0, maximumMicros: MAX, startPerPathMicros: START },
      { samples: [], paths: 1, maximumMicros: 0, startPerPathMicros: START },
      { samples: [], paths: 1, maximumMicros: MAX, startPerPathMicros: 0 }
    ];
    for (const input of bad) expect(() => typicalRunCostFromSamples(input)).toThrowError(TypeError);
  });
});

describe("typicalStartPerPathMicros: the start table", () => {
  const policy = { minSamples: 5, startMicrosByDepth: new Map([[1, 300], [2, 600], [3, 1_000]]) };

  it("Free, paid without web search, paid with web search, per path; a Free class with web takes Free's", () => {
    expect(typicalStartPerPathMicros({ planTier: "free", depth: 1, web: false }, null)).toBe(17_000);
    expect(typicalStartPerPathMicros({ planTier: "free", depth: 1, web: true }, null)).toBe(17_000);
    expect(typicalStartPerPathMicros({ planTier: "premium", depth: 1, web: false }, null)).toBe(37_000);
    expect(typicalStartPerPathMicros({ planTier: "premium", depth: 1, web: true }, null)).toBe(75_000);
  });

  it("a depth above 1 scales by the policy's figures (that depth's over depth 1's); without the policy or a figure, no scaling", () => {
    expect(typicalStartPerPathMicros({ planTier: "premium", depth: 2, web: false }, policy)).toBe(74_000);
    expect(typicalStartPerPathMicros({ planTier: "premium", depth: 3, web: true }, policy)).toBe(250_000);
    expect(typicalStartPerPathMicros({ planTier: "free", depth: 1, web: false }, policy)).toBe(17_000);
    expect(typicalStartPerPathMicros({ planTier: "premium", depth: 2, web: false }, null)).toBe(37_000);
    expect(typicalStartPerPathMicros({ planTier: "premium", depth: 4, web: false }, policy)).toBe(37_000);
  });
});

describe("RecentChargesTypicalEstimator", () => {
  const PAID_WEB: TypicalRunClass = Object.freeze({ planTier: "premium", depth: 1, web: true, origin: "START" });

  function recording(samples: readonly TypicalRunSample[]): TypicalRunSampleSource & { reads: Array<Parameters<TypicalRunSampleSource["readTypicalRunSamples"]>[0]> } {
    const reads: Array<Parameters<TypicalRunSampleSource["readTypicalRunSamples"]>[0]> = [];
    return { reads, readTypicalRunSamples: async (input) => { reads.push(input); return samples; } };
  }

  it("reads the newest 20 of the last 60 days, at most 3 per owner, once per class per minute for every width", async () => {
    let now = new Date("2026-11-30T12:00:00.000Z");
    const source = recording(onePath(100, 200, 300, 400, 500));
    const estimator = new RecentChargesTypicalEstimator({ source, maximumMicros: MAX, clock: () => now });
    await expect(estimator.typicalCostMicros(PAID_WEB, 1)).resolves.toEqual({ typicalMicros: 300, highMicros: 500, basis: "RUNS" });
    await expect(estimator.typicalCostMicros(PAID_WEB, 7)).resolves.toEqual({ typicalMicros: 2_100, highMicros: 3_500, basis: "RUNS" });
    expect(source.reads).toEqual([{ runClass: PAID_WEB, since: new Date("2026-10-01T12:00:00.000Z"), limit: 20, maxPerOwner: 3 }]);
    // Another class is its own sample: a dig, no web, another depth, another plan.
    for (const other of [{ ...PAID_WEB, origin: "DIG" }, { ...PAID_WEB, web: false }, { ...PAID_WEB, depth: 2 }, { ...PAID_WEB, planTier: "free" }] as const) {
      await estimator.typicalCostMicros(other, 1);
    }
    expect(source.reads).toHaveLength(5);
    now = new Date(now.getTime() + 60_000);
    await estimator.typicalCostMicros(PAID_WEB, 3);
    expect(source.reads).toHaveLength(6);
  });

  it("short of samples, the start table scaled by the policy, capped at the maximum", async () => {
    const policy = { minSamples: 5, startMicrosByDepth: new Map([[1, 300], [2, 600]]) };
    const estimator = new RecentChargesTypicalEstimator({ source: recording(onePath(1, 1)), maximumMicros: 400_000, start: policy });
    await expect(estimator.typicalCostMicros({ ...PAID_WEB, depth: 2 }, 2)).resolves.toEqual({ typicalMicros: 300_000, highMicros: 400_000, basis: "START" });
    await expect(estimator.typicalCostMicros({ planTier: "free", depth: 1, web: false, origin: "DIG" }, 3))
      .resolves.toEqual({ typicalMicros: 51_000, highMicros: 71_400, basis: "START" });
  });

  it("refuses an unknown class, a width below 1 and a maximum below 1", async () => {
    const estimator = new RecentChargesTypicalEstimator({ source: recording([]), maximumMicros: MAX });
    await expect(estimator.typicalCostMicros({ ...PAID_WEB, origin: "OTHER" } as unknown as TypicalRunClass, 1)).rejects.toThrowError(TypeError);
    await expect(estimator.typicalCostMicros(PAID_WEB, 0)).rejects.toThrowError(TypeError);
    expect(() => new RecentChargesTypicalEstimator({ source: recording([]), maximumMicros: 0 })).toThrowError(TypeError);
  });

  it("sums the run's own work: its calls and searches, its story and what follows a dig, never a report or a site check", () => {
    expect(TYPICAL_RUN_SPEND_SOURCES).toEqual(["RUN", "STORY", "PATH_REWRITE", "PATH_CLIMB", "ANSWER_UPDATE", "CONTRIBUTION_CHECK"]);
    expect(Object.isFrozen(TYPICAL_RUN_SPEND_SOURCES)).toBe(true);
  });
});
