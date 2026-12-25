/**
 * The expected figure (packages/budget/src/expected-estimate.ts): what a debate or a dig about to start will take, MEASURED from
 * five or more finished runs of its exact kind, or FIRST, built from its planned AI calls times what such calls really cost lately.
 * Every figure here is made up (multiples of eleven where they stand for a charge). The first block replays the three misses the
 * live records showed: each is shown failing today's typical figure (typical-estimate.ts) and held by the expected one.
 */
import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EXPECTED_PLAN_FAMILIES,
  PostgresCallChargeSource,
  PostgresExpectedRunSampleSource,
  RecentChargesExpectedEstimator,
  RecentRunsReadyEstimator,
  callCostTableOf,
  expectedCallKindOf,
  expectedFamilyKey,
  expectedFigureOf,
  expectedKindKey,
  plannedCallsOfPathDebate,
  readyMinutesOf,
  typicalRunCostFromSamples,
  typicalStartPerPathMicros,
  type CallCharge,
  type ExpectedRunKind,
  type PlannedCall,
  type PlannedDebate,
  type TypicalRunSample
} from "@debateai/budget";
import { webSitesOf, type DebateShapeV2Input } from "@debateai/register";

const MAX = 50_000_000;

/** A made-up path debate's sizes: two points a path, one grader, no deeper round, no scrutiny, no gap round. */
function shape(paths: number, pathsSource: DebateShapeV2Input["pathsSource"] = "MENU", lists: Readonly<{ writers: number; gaps: number }> =
  { writers: 0, gaps: 0 }): DebateShapeV2Input {
  return Object.freeze({
    plan: "plus", depthMode: "adaptive", scrutiny: "standard", answerLength: "standard", paths, pathsSource, runListWriters: lists.writers,
    graders: 1, pointsPerPath: 2, deeperTopPoints: 1, gapRounds: lists.gaps, closeCallExtraGraders: 0, scrutinyRoundsPerPoint: 0,
    scrutinyPointsPerDebate: 0, scrutinyLeverageMin: 0.5, scrutinyWeakBelow: 0.5, answerWords: 300, writerBound: 4_096, mapMergeBound: 4_096
  }) as DebateShapeV2Input;
}

const PANEL = Object.freeze(["ai-one", "ai-two"]);

function debate(paths: number, options: Partial<Pick<PlannedDebate, "web" | "origin" | "digLevel" | "shape">> = {}): PlannedDebate {
  return Object.freeze({ shape: options.shape ?? shape(paths, options.origin === "DIG" ? "DIG_PICKS" : "MENU"), depth: 1, panelModels: PANEL,
    comparingJudges: 0, investigations: 0, web: options.web ?? null, origin: options.origin ?? "START", digLevel: options.digLevel ?? 1 });
}

/** The three settings a person chooses, at their standard values. */
const STANDARD = Object.freeze({ depthMode: "adaptive" as const, scrutiny: "standard" as const, answerLength: "standard" as const });

/** A sample source of made-up finished runs by family and width; it counts its reads. */
function samplesOf(byFamily: Readonly<Record<string, Readonly<Record<number, readonly number[]>>>>) {
  const reads: string[] = [];
  const source = {
    readExpectedRunSamples: async ({ family }: Readonly<{ family: Omit<ExpectedRunKind, "paths"> }>) => {
      const key = expectedFamilyKey(family);
      reads.push(key);
      return new Map(Object.entries(byFamily[key] ?? {}).map(([paths, costs]) => [Number(paths), costs] as const));
    }
  };
  return { source, reads };
}

/** Three answered calls of one kind on one AI at 0.9, 1 and 1.1 times `micros`. */
function threeCalls(kind: string, model: string, micros: number): CallCharge[] {
  return [Math.round(micros * 0.9), micros, Math.round(micros * 1.1)].map((chargeMicros) => ({ kind, model, chargeMicros }));
}

/** The site's recent answered calls: every kind a path debate, a dig or a web part plans, on both AIs where the panel calls them. */
const CALLS: readonly CallCharge[] = Object.freeze([
  ...["ai-one", "ai-two"].flatMap((model) => [
    ...threeCalls("JUDGE:root", model, 2_200), ...threeCalls("JUDGE:points", model, 1_650), ...threeCalls("PANEL", model, 1_100),
    ...threeCalls("JUDGE:review", model, 1_100)
  ]),
  ...threeCalls("PATH_OUTCOME:WRITER", "seat-writer", 3_300), ...threeCalls("PATH_OUTCOME:CHECKER", "seat-checker", 1_100),
  ...threeCalls("COMPOSER:SYNTHESIZER", "seat-writer", 11_000), ...threeCalls("POST_COMPOSE_R9:EVALUATOR", "seat-checker", 3_300),
  ...threeCalls("STORY:STORYTELLER", "seat-writer", 22_000), ...threeCalls("STORY:CHECKER", "seat-checker", 5_500),
  ...threeCalls("PATH_REWRITE:WRITER", "seat-writer", 5_500), ...threeCalls("PATH_REWRITE:CHECKER", "seat-checker", 2_200),
  ...threeCalls("ANSWER_UPDATE:ANSWER", "seat-writer", 11_000), ...threeCalls("ANSWER_UPDATE:ANSWER_CHECK", "seat-checker", 3_300),
  ...threeCalls("WEB:plan", "web-ai", 4_400), ...threeCalls("WEB_SEARCH", "search", 1_100), ...threeCalls("WEB:read1", "web-ai", 6_600),
  ...threeCalls("WEB:pick", "web-ai", 2_200), ...threeCalls("WEB:read-top", "web-ai", 8_800), ...threeCalls("WEB:prepick", "web-ai", 1_100),
  ...threeCalls("STORY:CHARTS", "seat-writer", 2_200), ...threeCalls("PATH_REWRITE:SUGGEST", "web-ai", 1_100),
  ...threeCalls("PATH_CLIMB:WRITER", "seat-writer", 5_500), ...threeCalls("PATH_CLIMB:CHECKER", "seat-checker", 2_200),
  ...threeCalls("MAP:list", "ai-one", 3_300), ...threeCalls("MAP:merge", "ai-one", 4_400), ...threeCalls("MAP:choose", "ai-one", 2_200)
]);
const TABLE = callCostTableOf(CALLS);

/** What a run of this plan really took: each planned call at its kind's middle charge, times `factor`. */
function tookFor(plan: readonly PlannedCall[], factor: number): number {
  let total = 0;
  for (const call of plan) total += call.calls * TABLE.perCall(call.kind, call.models)!.medianMicros;
  return Math.round(total * factor);
}

const PREMIUM_START = typicalStartPerPathMicros({ planTier: "premium", depth: 1, web: false }, null);

describe("the three misses the live records showed", () => {
  it("a web debate on the small panel: today's guess has no web part; the expected figure counts the web reading", () => {
    const web = webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 3, origin: "START" });
    const plan = plannedCallsOfPathDebate(debate(3, { web }));
    const took = tookFor(plan, 1.05);
    // Today: the room asks for a class without web (no caller sets it), short of runs: the start figure, high 140 hundredths of it.
    const today = typicalRunCostFromSamples({ samples: [], paths: 3, maximumMicros: MAX, startPerPathMicros: PREMIUM_START });
    expect(took).toBeGreaterThan(today.highMicros);
    const expected = expectedFigureOf({ samples: [], plan, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: PREMIUM_START * 3 });
    expect(expected.basis).toBe("FIRST");
    expect(expected.lowMicros).toBeLessThanOrEqual(took);
    expect(took).toBeLessThanOrEqual(expected.highMicros);
    // The web part is in it: the same debate without web reading is expected well below what this one took.
    const noWeb = expectedFigureOf({ samples: [], plan: plannedCallsOfPathDebate(debate(3)), table: TABLE, maximumMicros: MAX,
      fallbackTypicalMicros: PREMIUM_START * 3 });
    expect(noWeb.typicalMicros).toBeLessThan(expected.typicalMicros);
  });

  it("a debate stored with no path count: today prices it as one path; the expected figure prices the paths it planned", () => {
    const plan = plannedCallsOfPathDebate(debate(3, { origin: "START" }));
    const took = tookFor(plan, 1.1);
    const today = typicalRunCostFromSamples({ samples: [], paths: 1, maximumMicros: MAX, startPerPathMicros: PREMIUM_START });
    expect(took).toBeGreaterThan(today.highMicros);
    const expected = expectedFigureOf({ samples: [], plan, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: PREMIUM_START * 3 });
    expect(expected.lowMicros).toBeLessThanOrEqual(took);
    expect(took).toBeLessThanOrEqual(expected.highMicros);
  });

  it("a one-path dig with web reading: today divides wider digs by their paths and scales the fixed parts away", async () => {
    const web = (paths: number) => webSitesOf({ kind: "PATHS", depth: "QUICK", paths, origin: "DIG" });
    const onePath = plannedCallsOfPathDebate(debate(1, { web: web(1), origin: "DIG" }));
    const fivePaths = plannedCallsOfPathDebate(debate(5, { web: web(5), origin: "DIG" }));
    const took = tookFor(onePath, 1.05);
    // Today: five finished five-path web digs, each per path, teach the one-path dig.
    const wide: TypicalRunSample[] = Array.from({ length: 5 }, () => ({ costMicros: tookFor(fivePaths, 1), paths: 5 }));
    const today = typicalRunCostFromSamples({ samples: wide, paths: 1, maximumMicros: MAX, startPerPathMicros: PREMIUM_START });
    expect(today.basis).toBe("RUNS");
    expect(took).toBeGreaterThan(today.highMicros);
    // The expected figure's kind is the exact width: the five-path digs are not one-path samples, so it is built from the plan.
    const kind: ExpectedRunKind = { planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: true, origin: "DIG", paths: 1 };
    const { paths: _one, ...family } = kind;
    const estimator = new RecentChargesExpectedEstimator({
      samples: samplesOf({ [expectedFamilyKey(family)]: { 5: wide.map((sample) => sample.costMicros) } }).source,
      calls: { readCallCharges: async () => CALLS },
      maximumMicros: MAX
    });
    const expected = await estimator.expectedCost({ kind, plan: onePath });
    expect(expected.basis).toBe("FIRST");
    expect(expected.lowMicros).toBeLessThanOrEqual(took);
    expect(took).toBeLessThanOrEqual(expected.highMicros);
  });
});

describe("expectedFigureOf", () => {
  it("MEASURED from five runs of the kind: the median, the 10th and 90th percentiles, widened to the measured spread", () => {
    // Sorted 1100, 2200, 3300, 4400, 5500: median 3300; 10th: rank 1 = 1100; 90th: rank 5 = 5500.
    expect(expectedFigureOf({ samples: [5_500, 1_100, 4_400, 2_200, 3_300], plan: null, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 11 }))
      .toEqual({ typicalMicros: 3_300, lowMicros: 1_100, highMicros: 5_500, basis: "MEASURED", measuredRuns: 5 });
    // A tight sample is widened: low at most 80 hundredths of the typical figure, high at least 125.
    expect(expectedFigureOf({ samples: [1_100, 1_100, 1_100, 1_100, 1_100, 1_100], plan: null, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 11 }))
      .toEqual({ typicalMicros: 1_100, lowMicros: 880, highMicros: 1_375, basis: "MEASURED", measuredRuns: 6 });
  });

  it("FIRST with four runs: every planned call at its kind's median on its AIs, low and high from their spread, widened", () => {
    const plan: PlannedCall[] = [{ kind: "JUDGE:root", calls: 2, models: PANEL }, { kind: "STORY:STORYTELLER", calls: 1, models: [] }];
    const figure = expectedFigureOf({ samples: [11, 11, 11, 11], plan, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 11 });
    // 2 x 2200 + 22000 = 26400; the spread (0.9 to 1.1) is narrower than the first figure's band: 75 and 180 hundredths.
    expect(figure).toEqual({ typicalMicros: 26_400, lowMicros: 19_800, highMicros: 47_520, basis: "FIRST", measuredRuns: 0 });
  });

  it("an AI with no recent calls of a kind takes the nearest stored figure: that kind on every AI, then every answered call", () => {
    const own = TABLE.perCall("JUDGE:root", ["ai-one"]);
    expect(own).toEqual({ medianMicros: 2_200, lowMicros: 1_980, highMicros: 2_420, from: "MODEL" });
    // A model never called here: the same kind on every AI together (six calls of 1980, 2200, 2420).
    expect(TABLE.perCall("JUDGE:root", ["a-new-ai"])).toEqual({ medianMicros: 2_200, lowMicros: 1_980, highMicros: 2_420, from: "KIND" });
    // Spread over a known and a new AI: the mean of the two figures, named by the nearer one's source.
    expect(TABLE.perCall("PANEL", ["ai-one", "a-new-ai"])?.from).toBe("KIND");
    // A kind never called lately: every answered call together.
    expect(TABLE.perCall("VERDICT:judge", ["a-new-ai"])?.from).toBe("ANY");
    // No call at all: nothing to price with, so the start constants answer, and the figure is FIRST.
    const empty = callCostTableOf([]);
    expect(empty.perCall("JUDGE:root", ["ai-one"])).toBeNull();
    expect(expectedFigureOf({ samples: [], plan: [{ kind: "JUDGE:root", calls: 3, models: PANEL }], table: empty, maximumMicros: MAX,
      fallbackTypicalMicros: 11_000 })).toEqual({ typicalMicros: 11_000, lowMicros: 8_250, highMicros: 19_800, basis: "FIRST", measuredRuns: 0 });
  });

  it("a kind with fewer than three calls on an AI is not trusted for that AI", () => {
    const table = callCostTableOf([
      { kind: "PANEL", model: "x", chargeMicros: 99_000 }, { kind: "PANEL", model: "x", chargeMicros: 99_000 },
      ...threeCalls("PANEL", "y", 1_100)
    ]);
    // Every PANEL call together: 990, 1100, 1210, 99000, 99000.
    expect(table.perCall("PANEL", ["x"])).toEqual({ medianMicros: 1_210, lowMicros: 990, highMicros: 99_000, from: "KIND" });
  });

  it("no plan: the start constants; every figure capped at the most one run may spend, and at least one micro-unit", () => {
    expect(expectedFigureOf({ samples: [], plan: null, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 2_200 }))
      .toEqual({ typicalMicros: 2_200, lowMicros: 1_650, highMicros: 3_960, basis: "FIRST", measuredRuns: 0 });
    expect(expectedFigureOf({ samples: [], plan: null, table: TABLE, maximumMicros: 3_000, fallbackTypicalMicros: 2_200 }))
      .toEqual({ typicalMicros: 2_200, lowMicros: 1_650, highMicros: 3_000, basis: "FIRST", measuredRuns: 0 });
    expect(expectedFigureOf({ samples: [0, 0, 0, 0, 0], plan: null, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 11 }))
      .toEqual({ typicalMicros: 1, lowMicros: 1, highMicros: 1, basis: "MEASURED", measuredRuns: 5 });
  });

  it("refuses inputs that are not whole numbers in range", () => {
    expect(() => expectedFigureOf({ samples: [-1], plan: null, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 11 })).toThrowError(TypeError);
    expect(() => expectedFigureOf({ samples: [], plan: null, table: TABLE, maximumMicros: 0, fallbackTypicalMicros: 11 })).toThrowError(TypeError);
    expect(() => expectedFigureOf({ samples: [], plan: [{ kind: "PANEL", calls: 1.5, models: [] }], table: TABLE, maximumMicros: MAX,
      fallbackTypicalMicros: 11 })).toThrowError(TypeError);
    expect(() => callCostTableOf([{ kind: "PANEL", model: "x", chargeMicros: -11 }])).toThrowError(TypeError);
  });
});

describe("the kinds", () => {
  it("a run's kind names its plan tier, panel, depth, the person's three settings, web part, origin and exact paths", () => {
    expect(expectedKindKey({ planTier: "premium", panel: "plus", depth: 2, ...STANDARD, web: true, origin: "DIG", paths: 3 }))
      .toBe("premium|plus|2|adaptive|standard|standard|web|DIG|3");
    expect(expectedKindKey({ planTier: "premium", panel: "plus", depth: 2, depthMode: "fixed", scrutiny: "deep", answerLength: "detailed", web: true,
      origin: "DIG", paths: 3 })).toBe("premium|plus|2|fixed|deep|detailed|web|DIG|3");
    expect(() => expectedKindKey({ planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: false, origin: "START", paths: 9 })).toThrowError(TypeError);
    expect(() => expectedKindKey({ planTier: "premium", panel: "other" as "plus", depth: 1, ...STANDARD, web: false, origin: "START", paths: 1 }))
      .toThrowError(TypeError);
    expect(() => expectedKindKey({ planTier: "premium", panel: "plus", depth: 1, ...STANDARD, scrutiny: "loud" as "deep", web: false, origin: "START",
      paths: 1 })).toThrowError(TypeError);
  });

  it("five standard runs do not make a thorough, detailed ask MEASURED: a finer kind stays FIRST", async () => {
    const standard: ExpectedRunKind = { planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: false, origin: "START", paths: 2 };
    const { paths: _two, ...family } = standard;
    const { source } = samplesOf({ [expectedFamilyKey(family)]: { 2: [11_000, 22_000, 33_000, 44_000, 55_000] } });
    const estimator = new RecentChargesExpectedEstimator({ samples: source, calls: { readCallCharges: async () => CALLS }, maximumMicros: MAX });
    const plan = plannedCallsOfPathDebate(debate(2));
    expect((await estimator.expectedCost({ kind: standard, plan })).basis).toBe("MEASURED");
    for (const finer of [{ scrutiny: "deep" as const }, { answerLength: "detailed" as const }, { depthMode: "fixed" as const }]) {
      expect((await estimator.expectedCost({ kind: { ...standard, ...finer }, plan })).basis, JSON.stringify(finer)).toBe("FIRST");
    }
  });

  it("a call's kind is its step, with a point's two sides as one kind", () => {
    expect(expectedCallKindOf({ spendSource: "RUN", callSiteKey: "JUDGE:defender:root0:r0:p0", providerRef: "x" })).toBe("JUDGE:points");
    expect(expectedCallKindOf({ spendSource: "RUN", callSiteKey: "JUDGE:critic:root1:r0:p1", providerRef: "x" })).toBe("JUDGE:points");
    expect(expectedCallKindOf({ spendSource: "RUN", callSiteKey: "PANEL:JUDGE:critic:root1", providerRef: "x" })).toBe("PANEL");
    expect(expectedCallKindOf({ spendSource: "STORY", callSiteKey: "STORY:STORYTELLER:1", providerRef: "x" })).toBe("STORY:STORYTELLER");
  });
});

describe("plannedCallsOfPathDebate", () => {
  /** A path's text sent back once by code: a call that may be made. */
  const SEND_BACK = (kind: string, calls: number): PlannedCall => ({ kind, calls, models: [], endGame: true, possible: true });

  it("a first debate: each path's position, points, grades, reviews and answer so far, the main answer and the story, once each", () => {
    const plan = plannedCallsOfPathDebate(debate(3));
    const calls = Object.fromEntries(plan.map((call) => [call.kind, call.calls]));
    // 3 positions, 6 points: 9 nodes, 1 grader each, one review each.
    expect(calls).toEqual({ "JUDGE:root": 3, "JUDGE:points": 6, PANEL: 9, "JUDGE:review": 9, "PATH_OUTCOME:WRITER": 3,
      "PATH_OUTCOME:CHECKER": 3, "COMPOSER:SYNTHESIZER": 1, "POST_COMPOSE_R9:EVALUATOR": 1, "STORY:STORYTELLER": 1, "STORY:CHECKER": 1,
      "STORY:CHARTS": 1 });
    expect(plan.find((call) => call.kind === "PANEL")?.models).toEqual(PANEL);
    expect(plan.find((call) => call.kind === "STORY:STORYTELLER")?.models).toEqual([]);
  });

  it("a dig: no story or main answer of its own, but its rewrite and the answer's update; a web part when it reads the web", () => {
    const web = webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 1, origin: "DIG" });
    const calls = Object.fromEntries(plannedCallsOfPathDebate(debate(1, { origin: "DIG", web })).map((call) => [call.kind, call.calls]));
    expect(calls["STORY:STORYTELLER"]).toBeUndefined();
    expect(calls["COMPOSER:SYNTHESIZER"]).toBeUndefined();
    expect(calls["PATH_CLIMB:WRITER"]).toBeUndefined();
    expect(calls).toMatchObject({ "PATH_REWRITE:WRITER": 1, "PATH_REWRITE:CHECKER": 1, "PATH_REWRITE:SUGGEST": 2,
      "ANSWER_UPDATE:ANSWER": 1, "ANSWER_UPDATE:ANSWER_CHECK": 1, "WEB:plan": web.plannerCalls, WEB_SEARCH: web.searches,
      "WEB:read1": web.readerOneBatchesPerPack * web.packs, "WEB:prepick": 1, "WEB:pick": web.pickCalls, "WEB:read-top": web.topReaderCalls });
  });

  it("a deeper dig climbs: a writer and a checker for every path above it", () => {
    const calls = Object.fromEntries(plannedCallsOfPathDebate(debate(1, { origin: "DIG", digLevel: 3 })).map((call) => [call.kind, call.calls]));
    expect(calls).toMatchObject({ "PATH_CLIMB:WRITER": 2, "PATH_CLIMB:CHECKER": 2 });
  });

  it("a dig with no pick builds its own list: its list writers, their merge, its choose and its gap rounds", () => {
    const own = debate(1, { origin: "DIG", shape: shape(1, "RUN_BUILT", { writers: 3, gaps: 1 }) });
    const calls = Object.fromEntries(plannedCallsOfPathDebate(own).map((call) => [call.kind, call.calls]));
    expect(calls).toMatchObject({ "MAP:list": 3, "MAP:merge": 1, "MAP:choose": 1, "MAP:gap-paths": 1 });
    // A dig of picks builds none.
    const picked = Object.fromEntries(plannedCallsOfPathDebate(debate(1, { origin: "DIG" })).map((call) => [call.kind, call.calls]));
    expect(picked["MAP:list"]).toBeUndefined();
  });

  it("a dig of a debate with an end game: on a paid plan one repair and one check of it, on Free its one possible repair, over every call it had", () => {
    const paid = debate(1, { origin: "DIG", digLevel: 2 });
    const free = { ...paid, shape: { ...paid.shape, plan: "free" as const } };
    for (const [dig, added] of [[paid, [{ kind: "ANSWER_UPDATE:ANSWER", calls: 1, models: [], endGame: true },
      { kind: "ANSWER_UPDATE:ANSWER_CHECK", calls: 1, models: [], endGame: true }]],
    [free, [{ kind: "ANSWER_UPDATE:ANSWER", calls: 1, models: [], endGame: true, possible: true }]]] as const) {
      const planned = plannedCallsOfPathDebate({ ...dig, endGameUpdate: true });
      expect(planned.filter((call) => call.endGame === true)).toEqual(added);
      expect(planned.filter((call) => call.endGame !== true)).toEqual(plannedCallsOfPathDebate(dig));
    }
  });

  it("a dig that works for an end game may send its path back once: one rewrite more, in the high figure only, on every plan", () => {
    const paid = debate(1, { origin: "DIG", digLevel: 2 });
    const free = { ...paid, shape: { ...paid.shape, plan: "free" as const } };
    for (const dig of [paid, free]) {
      const marked = plannedCallsOfPathDebate({ ...dig, endGameUpdate: true, digEndGame: true });
      const without = plannedCallsOfPathDebate({ ...dig, endGameUpdate: true });
      expect(marked.filter((call) => !(call.kind === "PATH_REWRITE:WRITER" && call.possible === true))).toEqual(without);
      expect(marked.filter((call) => call.kind === "PATH_REWRITE:WRITER" && call.possible === true)).toEqual([SEND_BACK("PATH_REWRITE:WRITER", 1)]);
    }
  });

  // The end game, stage 1 (Task 6): a debate where the person asked for a thing plans the answer calls it adds.
  const thing = (attackers: number, paths = 3): PlannedDebate => ({ ...debate(paths), endGame: { attackers, attackerModels: ["ai-two"] } });
  const answerCalls = (planned: PlannedDebate, kind: string): number =>
    plannedCallsOfPathDebate(planned).filter((call) => call.kind === kind).reduce((sum, call) => sum + call.calls, 0);

  it("a debate with an end game: one repair, one check of it, each attacker once and one possible send-back a path, on top of every call it had", () => {
    for (const attackers of [0, 1, 2, 3]) {
      const planned = plannedCallsOfPathDebate(thing(attackers));
      const added = planned.filter((call) => call.endGame === true);
      expect(added, String(attackers)).toEqual([
        { kind: "COMPOSER:SYNTHESIZER", calls: 1, models: [], endGame: true }, { kind: "POST_COMPOSE_R9:EVALUATOR", calls: 1, models: [], endGame: true },
        ...(attackers === 0 ? [] : [{ kind: "ENDGAME:ATTACK", calls: attackers, models: ["ai-two"], endGame: true }]), SEND_BACK("PATH_OUTCOME:WRITER", 3)]);
      expect(planned.filter((call) => call.endGame !== true)).toEqual(plannedCallsOfPathDebate(debate(3)));
      expect([answerCalls(thing(attackers), "COMPOSER:SYNTHESIZER"), answerCalls(thing(attackers), "POST_COMPOSE_R9:EVALUATOR")]).toEqual([2, 2]);
    }
  });

  it("Free: every call it had, its one possible repair (a writer's call, with no check of it) and a send-back a path, marked for the high figure only", () => {
    const free = { ...debate(3), shape: { ...shape(3), plan: "free" as const } };
    expect(plannedCallsOfPathDebate(free).some((call) => call.possible === true)).toBe(false);
    const planned = plannedCallsOfPathDebate({ ...free, endGame: { attackers: 0, attackerModels: [] } });
    expect(planned.filter((call) => call.possible !== true)).toEqual(plannedCallsOfPathDebate(free));
    expect(planned.filter((call) => call.possible === true)).toEqual([{ kind: "COMPOSER:SYNTHESIZER", calls: 1, models: [], endGame: true, possible: true }, SEND_BACK("PATH_OUTCOME:WRITER", 3)]);
    // A paid plan's repair is planned, never only possible: a path's send-back is the one call it may not need.
    expect(plannedCallsOfPathDebate(thing(2)).filter((call) => call.possible === true)).toEqual([SEND_BACK("PATH_OUTCOME:WRITER", 3)]);
  });

  it("refuses an end game with more than 3 attackers, with attackers and no AI to price them on, or on a dig", () => {
    expect(() => plannedCallsOfPathDebate(thing(4))).toThrow(TypeError);
    expect(() => plannedCallsOfPathDebate({ ...debate(3), endGame: { attackers: 1, attackerModels: [] } })).toThrow(TypeError);
    expect(() => plannedCallsOfPathDebate({ ...debate(1, { origin: "DIG" }), endGame: { attackers: 1, attackerModels: ["ai-two"] } })).toThrow(TypeError);
  });

  it("no plan counts a RESULT: call any more; an attack is counted under its own kind", () => {
    expect(plannedCallsOfPathDebate(thing(3)).filter((call) => call.kind.startsWith("RESULT"))).toEqual([]);
    expect(Object.keys(EXPECTED_PLAN_FAMILIES).filter((family) => family.includes("RESULT"))).toEqual([]);
    expect(EXPECTED_PLAN_FAMILIES["ENDGAME:ATTACK"]).toEqual({ counted: "ENDGAME:ATTACK" });
    // The two calls on what the debate left open are counted where rounds are held for them (Task 35a).
    for (const family of ["LEFTOVER:ATTACK", "LEFTOVER:REPLY"]) expect(EXPECTED_PLAN_FAMILIES[family]).toEqual({ counted: family });
  });

  // The end game, stage 2, Task 35a: a first debate that writes an answer holds half of its extra rounds; their calls leave the plan.
  describe("the extra rounds held for what is left open", () => {
    const extra = (rounds: number, points: number, over: Partial<PlannedDebate> = {}): PlannedDebate => ({ ...debate(3), ...over, depth: 2,
      shape: { ...shape(3), graders: 2, scrutiny: rounds === 0 ? "standard" : "deep", scrutinyRoundsPerPoint: rounds, scrutinyPointsPerDebate: points } });
    const asks = (one: PlannedDebate, over: Partial<PlannedDebate> = {}): PlannedDebate => ({ ...one, endGame: { attackers: 2, attackerModels: ["ai-two"] }, ...over });
    const countsOf = (one: PlannedDebate) => ["JUDGE:points", "PANEL", "JUDGE:review", "LEFTOVER:ATTACK", "LEFTOVER:REPLY"].map((kind) => answerCalls(one, kind));

    it("half of the rounds, rounded up, leaves the points, the scores and the reviews; as many leftovers are planned, an attack and a reply each", () => {
      for (const [rounds, points, held] of [[2, 6, 6], [3, 15, 30], [1, 6, 6]] as const) {
        const [pointCalls, scores, reviews] = countsOf(extra(rounds, points));
        expect(countsOf(asks(extra(rounds, points))), `${String(rounds)} rounds`).toEqual([pointCalls! - 2 * held, scores! - 2 * held * 2, reviews! - 2 * held, held, held]);
      }
    });

    it("a quick look, a judgement, a dig, and a debate that argues every round: no call leaves and no leftover is planned", () => {
      expect(countsOf(asks(extra(0, 0)))).toEqual(countsOf(extra(0, 0)));
      expect(countsOf(asks(extra(2, 6), { arguesEveryRound: true }))).toEqual(countsOf(extra(2, 6)));
      for (const one of [extra(0, 0), extra(2, 6), extra(2, 6, { origin: "DIG", endGameUpdate: true, digEndGame: true })]) expect(countsOf(one).slice(3)).toEqual([0, 0]);
    });

    it("a leftover's two calls are priced as a point until they have their own, and are not the end game's own calls, which a measured figure adds", () => {
      const own = plannedCallsOfPathDebate(asks(extra(2, 6))).filter((call) => call.kind.startsWith("LEFTOVER:"));
      expect(own).toEqual([{ kind: "LEFTOVER:ATTACK", calls: 6, models: PANEL }, { kind: "LEFTOVER:REPLY", calls: 6, models: PANEL }]);
      const table = callCostTableOf(CALLS);
      for (const kind of ["LEFTOVER:ATTACK", "LEFTOVER:REPLY"]) expect(table.perCall(kind, PANEL)?.medianMicros).toBe(table.perCall("JUDGE:points", PANEL)!.medianMicros);
    });

    it("the figure never rises for it: with calls to price it by, with none at all, and measured, where it stays", () => {
      const measured = [11_000, 22_000, 33_000, 44_000, 55_000];
      for (const [rounds, points] of [[2, 6], [3, 15], [1, 6]] as const) {
        const [held, whole] = [asks(extra(rounds, points)), asks(extra(rounds, points), { arguesEveryRound: true })].map(plannedCallsOfPathDebate);
        for (const [charges, samples] of [[CALLS, []], [[], []], [CALLS, measured], [[], measured]] as const) {
          const of = (plan: readonly PlannedCall[]) => expectedFigureOf({ samples, plan, table: callCostTableOf(charges), maximumMicros: MAX, fallbackTypicalMicros: 90_000 });
          const [now, before] = [of(held!), of(whole!)];
          const name = `${String(rounds)} rounds, ${String(charges.length)} calls, ${String(samples.length)} runs`;
          expect(now.basis, name).toBe(before.basis);
          for (const member of ["lowMicros", "typicalMicros", "highMicros"] as const) expect(now[member], `${name} ${member}`).toBeLessThanOrEqual(before[member]);
          if (charges.length > 0 && samples.length === 0) expect(now.highMicros, name).toBeLessThan(before.highMicros);
          if (charges.length > 0 && samples.length > 0) expect(now, name).toEqual(before);
        }
      }
    });

    // Fix rounds 1 and 2 of Task 35a: the kind of a finished debate does not say whether it wrote an answer, and one that did held a round.
    describe("a debate that writes no answer argues every round, whatever the finished debates of its kind held", () => {
      const KIND: ExpectedRunKind = { planTier: "premium", panel: "plus", depth: 2, ...STANDARD, scrutiny: "deep", web: false, origin: "START", paths: 3 };
      /** The debate that asks, and the one that does not, on a site with results on and on one with results off. */
      const [held, on, off] = [asks(extra(2, 6)), extra(2, 6, { answersHoldRounds: true }), extra(2, 6)].map(plannedCallsOfPathDebate) as [readonly PlannedCall[], readonly PlannedCall[], readonly PlannedCall[]];
      const [heldTook, wholeTook] = [tookFor(held.filter((call) => call.possible !== true), 1), tookFor(off, 1)];
      const times = (took: number, factors: readonly number[]) => factors.map((factor) => Math.round(took * factor));
      const SPREAD = [0.8, 0.9, 1, 1.1, 1.2];
      /** The round held: a reply and a defence on each of 6 points, each scored by two AIs and reviewed once, at the middle price. */
      const HELD_ROUND = 12 * 1_650 + 24 * 1_100 + 12 * 1_100;
      /** Five finished debates of the kind: all of them held a round, or three did and two argued every one. */
      const FINISHED = { "all held a round": times(heldTook, SPREAD), "three held a round, two did not": [...times(heldTook, [0.9, 0.95, 1]), wholeTook, wholeTook] };
      /** The site's calls with one in three far dearer: `dear` times its kind's middle price. */
      const uneven = (dear: number): readonly CallCharge[] => CALLS.map((call, at) => at % 3 === 2 ? { ...call, chargeMicros: Math.round(CALLS[at - 1]!.chargeMicros * dear) } : call);
      const priced = (plan: readonly PlannedCall[], costs: readonly number[], calls: () => Promise<readonly CallCharge[]>, kind: ExpectedRunKind = KIND) => {
        const { paths, ...family } = kind;
        return new RecentChargesExpectedEstimator({ samples: samplesOf({ [expectedFamilyKey(family)]: { [paths]: costs } }).source,
          calls: { readCallCharges: calls }, maximumMicros: MAX }).expectedCost({ kind, plan });
      };
      /** The low, the usual and the high figure where one call in three costs `dear` times the middle one. */
      const threeOf = async (plan: readonly PlannedCall[], costs: readonly number[], dear: number, kind?: ExpectedRunKind) => {
        const { lowMicros, typicalMicros, highMicros } = await priced(plan, costs, async () => uneven(dear), kind);
        return [lowMicros, typicalMicros, highMicros];
      };

      // The figures of the code at 41e3d8d810, the commit before Task 35a, for the same input.
      it.each([
        [1.5, { asPlanned: [201_520, 251_900, 314_875], below: [161_216, 201_520, 251_900], none: [188_925, 251_900, 453_420] }],
        [2, { asPlanned: [201_520, 251_900, 314_875], below: [161_216, 201_520, 251_900], none: [188_925, 251_900, 503_800] }]
      ])("(1) results off, a dear call %d times the middle one: priced as before the rounds were held", async (dear, before) => {
        expect({ asPlanned: await threeOf(off, times(wholeTook, SPREAD), dear), below: await threeOf(off, times(wholeTook * 0.8, SPREAD), dear), none: await threeOf(off, [], dear) })
          .toEqual(before);
      });

      it.each([1.5, 2])("(2) results on, a dear call %d times the middle one: finished debates that argued every round and cost their plan lift nothing", async (dear) => {
        const asPlanned = times(wholeTook, [1, 1, 1, 1, 1]);
        expect(await threeOf(on, asPlanned, dear)).toEqual([Math.round(wholeTook * 0.8), wholeTook, Math.round(wholeTook * 1.25)]);
        expect(await threeOf(on, times(wholeTook, SPREAD), dear)).toEqual(await threeOf(off, times(wholeTook, SPREAD), dear));
      });

      it.each(Object.entries(FINISHED).flatMap(([name, costs]) => [1.1, 1.5, 2].map((dear) => [name, dear, costs] as const)))(
        "(3) results on, %s, a dear call %d times the middle one: the usual figure is its plan's, and one lift is on all three", async (_name, dear, costs) => {
          const [low, usual, high] = await threeOf(off, costs, dear);
          const lift = wholeTook - usual!;
          expect(lift).toBeGreaterThan(0);
          expect(lift).toBeLessThanOrEqual(HELD_ROUND);
          expect(await threeOf(on, costs, dear)).toEqual([low! + lift, wholeTook, high! + lift]);
        });

      it.each([1.5, 2])("(3) far below the plan, a dear call %d times the middle one: never lifted by more than the held round is worth", async (dear) => {
        const costs = times(wholeTook * 0.6, SPREAD);
        expect(await threeOf(on, costs, dear)).toEqual((await threeOf(off, costs, dear)).map((micros) => micros + HELD_ROUND));
      });

      it("finished debates that cost more than the plan stand as they are, and so do they with no recent call to price the plan by", async () => {
        const dearer = times(wholeTook, [1.2, 1.3, 1.4, 1.5, 1.6]);
        expect(await threeOf(on, dearer, 2)).toEqual(await threeOf(off, dearer, 2));
        const costs = FINISHED["all held a round"];
        const asMeasured = { typicalMicros: heldTook, highMicros: Math.round(heldTook * 1.25), basis: "MEASURED", measuredRuns: 5 };
        expect(await priced(on, costs, async () => [])).toMatchObject(asMeasured);
        expect(await priced(on, costs, async () => { throw new Error("canceling statement due to statement timeout"); })).toMatchObject(asMeasured);
        expect(expectedFigureOf({ samples: costs, plan: on, table: TABLE, maximumMicros: 1_000, fallbackTypicalMicros: 1 }))
          .toMatchObject({ lowMicros: 1_000, typicalMicros: 1_000, highMicros: 1_000 });
      });

      // The figures of the code at 042ffd2dce, before fix round 1.
      it.each([
        [1.1, { all: [203_280, 254_100, 328_515], some: [203_280, 254_100, 328_515], none: [174_900, 233_200, 430_650] }],
        [1.5, { all: [203_280, 254_100, 332_475], some: [203_280, 254_100, 332_475], none: [174_900, 233_200, 434_610] }],
        [2, { all: [203_280, 254_100, 341_440], some: [203_280, 254_100, 337_425], none: [174_900, 233_200, 486_200] }]
      ])("(4) a debate that holds a round, a dear call %d times the middle one: priced as before any floor, to the micro-unit", async (dear, before) => {
        expect({ all: await threeOf(held, FINISHED["all held a round"], dear), some: await threeOf(held, FINISHED["three held a round, two did not"], dear), none: await threeOf(held, [], dear) })
          .toEqual(before);
      });

      it("(4) a quick look, Free and a dig take the finished debates' cost as it is", async () => {
        const quick = extra(0, 0, { answersHoldRounds: true });
        const free = { ...quick, shape: { ...quick.shape, plan: "free" as const } };
        for (const [name, one, kind] of [["quick look", quick, { ...KIND, scrutiny: "standard" }], ["Free", free, { ...KIND, scrutiny: "standard", planTier: "free", panel: "free" }],
          ["dig", extra(2, 6, { origin: "DIG", answersHoldRounds: true }), { ...KIND, origin: "DIG" }]] as const) {
          for (const dear of [1.5, 2]) expect(await threeOf(plannedCallsOfPathDebate(one), [11_000, 22_000, 33_000, 44_000, 55_000], dear, kind), name).toEqual([11_000, 33_000, 55_000]);
          expect(plannedCallsOfPathDebate(one).filter((call) => call.othersHold !== undefined), name).toEqual([]);
        }
      });
    });
  });
});

describe("the figure of a debate with an end game", () => {
  const KIND: ExpectedRunKind = { planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: false, origin: "START", paths: 2 };
  const plain = plannedCallsOfPathDebate(debate(2));
  const asked = plannedCallsOfPathDebate({ ...debate(2), endGame: { attackers: 2, attackerModels: ["ai-two"] } });
  const { paths: _paths, ...family } = KIND;
  const measured = { [expectedFamilyKey(family)]: { 2: [11_000, 22_000, 33_000, 44_000, 55_000] } };
  const typicalOf = async (plan: readonly PlannedCall[], calls: readonly CallCharge[], runs: Parameters<typeof samplesOf>[0]) =>
    new RecentChargesExpectedEstimator({ samples: samplesOf(runs).source, calls: { readCallCharges: async () => calls }, maximumMicros: MAX })
      .expectedCost({ kind: KIND, plan });
  /** The site's calls, with one of the panel's AIs checking answers too. */
  const answerOnly: readonly CallCharge[] = [...CALLS, ...threeCalls("POST_COMPOSE_R9:EVALUATOR", "ai-two", 5_500)];

  it("an attack with no calls of its own is priced as the same AI's check of an answer, never as an average call", () => {
    const table = callCostTableOf(answerOnly);
    expect(table.perCall("ENDGAME:ATTACK", ["ai-two"])).toMatchObject({ medianMicros: 5_500, from: "KIND" });
    // An AI with no check of its own: every AI's checks together.
    expect(table.perCall("ENDGAME:ATTACK", ["ai-new"])?.medianMicros).toBe(table.perCall("POST_COMPOSE_R9:EVALUATOR", [])!.medianMicros);
    // Once there are attacks, their own price.
    expect(callCostTableOf([...answerOnly, ...threeCalls("ENDGAME:ATTACK", "ai-two", 9_900)]).perCall("ENDGAME:ATTACK", ["ai-two"]))
      .toMatchObject({ medianMicros: 9_900, from: "MODEL" });
  });

  it("FIRST: the plan's own price, the end game's calls in it", async () => {
    const checks = callCostTableOf(answerOnly).perCall("POST_COMPOSE_R9:EVALUATOR", [])!.medianMicros;
    const [without, asks_] = [await typicalOf(plain, answerOnly, {}), await typicalOf(asked, answerOnly, {})];
    expect([without.basis, asks_.basis]).toEqual(["FIRST", "FIRST"]);
    expect(asks_.typicalMicros - without.typicalMicros).toBe(11_000 + checks + 2 * 5_500);
  });

  it("MEASURED: the kind's finished runs may hold no end game, so its calls are added to what they cost", async () => {
    const checks = callCostTableOf(answerOnly).perCall("POST_COMPOSE_R9:EVALUATOR", [])!.medianMicros;
    const [without, asks_] = [await typicalOf(plain, answerOnly, measured), await typicalOf(asked, answerOnly, measured)];
    expect(without).toMatchObject({ basis: "MEASURED", typicalMicros: 33_000, measuredRuns: 5 });
    expect(asks_).toMatchObject({ basis: "MEASURED", typicalMicros: 33_000 + 11_000 + checks + 11_000, measuredRuns: 5 });
    expect(asks_.highMicros).toBeGreaterThan(without.highMicros);
  });

  it("with no recent call to price them by, the end game's calls still add their share of the debate's calls", async () => {
    // The calls it surely makes: one it may make is in the high figure alone.
    const count = (plan: readonly PlannedCall[]) => plan.filter((call) => call.possible !== true).reduce((sum, call) => sum + call.calls, 0);
    for (const runs of [{}, measured]) {
      const [without, asks_] = [await typicalOf(plain, [], runs), await typicalOf(asked, [], runs)];
      expect(asks_.typicalMicros).toBe(Math.round(without.typicalMicros * (count(asked) / count(plain))));
    }
  });

  // Free's one possible repair and each path's possible send-back are in the figure's upper member, whatever that member rests on, and in no other.
  describe("on Free, the calls that may be made", () => {
    const freeDebate = { ...debate(2), shape: { ...shape(2), plan: "free" as const } };
    const freePlain = plannedCallsOfPathDebate(freeDebate);
    const freeAsked = plannedCallsOfPathDebate({ ...freeDebate, endGame: { attackers: 0, attackerModels: [] } });
    const runsOf = (costs: readonly number[]) => ({ [expectedFamilyKey(family)]: { 2: costs } });
    const cases = [
      ["FIRST", {}],
      ["MEASURED, the 90th percentile already above 125% of the median", runsOf([11_000, 22_000, 33_000, 44_000, 55_000])],
      ["MEASURED, the least band above the 90th percentile", runsOf([33_000, 33_000, 33_000, 33_000, 33_000])]
    ] as const;
    for (const [name, runs] of cases) {
      it(`${name}: the repair and the two paths' send-backs at their high price on the upper figure, the typical and the low one as they were`, async () => {
        const [without, asks_] = [await typicalOf(freePlain, answerOnly, runs), await typicalOf(freeAsked, answerOnly, runs)];
        const high = (kind: string): number => callCostTableOf(answerOnly).perCall(kind, [])!.highMicros;
        expect(asks_).toEqual({ ...without, highMicros: without.highMicros + high("COMPOSER:SYNTHESIZER") + 2 * high("PATH_OUTCOME:WRITER") });
      });

      it(`${name}: with no recent call to price them by, the share they are of the debate's calls`, async () => {
        const [without, asks_] = [await typicalOf(freePlain, [], runs), await typicalOf(freeAsked, [], runs)];
        const count = freePlain.reduce((sum, call) => sum + call.calls, 0);
        expect(asks_).toEqual({ ...without, highMicros: Math.round(without.highMicros * (1 + 3 / count)) });
      });
    }

    it("never past the most one run may spend", async () => {
      const figure = expectedFigureOf({ samples: [], plan: freeAsked, table: TABLE, maximumMicros: 60_000, fallbackTypicalMicros: 50_000 });
      expect(figure.highMicros).toBe(60_000);
    });
  });
});

/** The end game, stage 2, Task 28b, fix round 1: what reading a path's own examples costs, which no planned call and no older run knows. */
describe("the figure of a debate whose paths read their own examples", () => {
  const plan = plannedCallsOfPathDebate(debate(3));
  const base = { plan, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 1_100 } as const;
  const five = [11_000, 22_000, 33_000, 44_000, 55_000];

  it("FIRST, from the plan or from the start constants: added to the high member alone, in full, on top of its band", () => {
    for (const ask of [{ ...base, samples: [] }, { ...base, samples: five.slice(1) }, { ...base, samples: [], plan: null }]) {
      const without = expectedFigureOf(ask);
      expect(without.basis).toBe("FIRST");
      expect(expectedFigureOf({ ...ask, ownExamplesMicros: 54_603 })).toEqual({ ...without, highMicros: without.highMicros + 54_603 });
      expect(expectedFigureOf({ ...ask, ownExamplesMicros: 0 })).toEqual(without);
    }
  });

  it("MEASURED: never added, for the finished debates carry what such debates read", () => {
    const measured = { ...base, samples: five };
    expect(expectedFigureOf({ ...measured, ownExamplesMicros: 54_603 })).toEqual(expectedFigureOf(measured));
  });

  it("never past the most one run may spend, and only a whole number of micro-units", () => {
    expect(expectedFigureOf({ ...base, samples: [], maximumMicros: 60_000, ownExamplesMicros: 10_000_000 }).highMicros).toBe(60_000);
    for (const ownExamplesMicros of [-1, 0.5, Number.NaN]) expect(() => expectedFigureOf({ ...base, samples: [], ownExamplesMicros })).toThrow();
  });
});

describe("the estimator's reads end within their time, the wait for a connection included", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const family = { planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: false, origin: "START" } as const;
  const sampleRead = (pool: Pool) => new PostgresExpectedRunSampleSource(pool).readExpectedRunSamples({ family, since: new Date(0),
    perPaths: 20, perOwner: 3 });

  it("a pool with no connection to give: the samples' read ends at 1.5 s and the calls' at 3 s; a connection given later goes straight back", async () => {
    vi.useFakeTimers();
    const given: Array<(client: unknown) => void> = [];
    const pool = { connect: () => new Promise((resolve) => { given.push(resolve); }) } as unknown as Pool;
    const samples = expect(sampleRead(pool)).rejects.toThrow("EXPECTED_READ_TIMEOUT");
    const calls = expect(new PostgresCallChargeSource(pool).readCallCharges({ since: new Date(0), limit: 10 })).rejects.toThrow("EXPECTED_READ_TIMEOUT");
    let samplesOver = false;
    void samples.then(() => { samplesOver = true; });
    await vi.advanceTimersByTimeAsync(1_499);
    expect(samplesOver).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await samples;
    await vi.advanceTimersByTimeAsync(1_500);
    await calls;
    const late = { query: vi.fn(), release: vi.fn() };
    for (const give of given) give(late);
    await vi.advanceTimersByTimeAsync(0);
    expect(late.release.mock.calls).toEqual([[], []]);
    expect(late.query).not.toHaveBeenCalled();
  });

  it("a connection given after 1 s: its statements stop at the 0.5 s left, and a read still running then is not given back", async () => {
    vi.useFakeTimers();
    const statements: string[] = [];
    const client = {
      query: vi.fn((sql: string) => {
        statements.push(sql);
        return sql.startsWith("SELECT") ? new Promise(() => undefined) : Promise.resolve({ rows: [] });
      }),
      release: vi.fn()
    };
    const pool = { connect: () => new Promise((resolve) => { setTimeout(() => resolve(client), 1_000); }) } as unknown as Pool;
    const read = expect(sampleRead(pool)).rejects.toThrow("EXPECTED_READ_TIMEOUT");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(statements.slice(0, 2)).toEqual(["BEGIN READ ONLY", "SET LOCAL statement_timeout = '500ms'"]);
    await vi.advanceTimersByTimeAsync(500);
    await read;
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release.mock.calls[0]![0]).toBeInstanceOf(Error);
  });
});

describe("what the figure is measured from", () => {
  it("a run that took nothing from its person (a dig given back) is no sample: the figure stays that of the runs that were charged", async () => {
    const family = { planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: false, origin: "DIG" } as const;
    const costs = [["2", 0], ["2", 90_000], ["2", 0], ["2", 100_000], ["2", 0], ["2", 110_000], ["2", 0], ["2", 120_000], ["2", 130_000], ["3", 0]] as const;
    const client = { release: vi.fn(), query: vi.fn(async (sql: string) => ({ rows: sql.startsWith("SELECT")
      ? costs.map(([paths, cost]) => ({ paths: Number(paths), cost_micros: String(cost) })) : [] })) };
    const pool = { connect: async () => client } as unknown as Pool;
    const byWidth = await new PostgresExpectedRunSampleSource(pool).readExpectedRunSamples({ family, since: new Date(0), perPaths: 20, perOwner: 3 });
    expect([...byWidth]).toEqual([[2, [90_000, 100_000, 110_000, 120_000, 130_000]]]);
    const figure = expectedFigureOf({ samples: byWidth.get(2)!, plan: null, table: TABLE, maximumMicros: MAX, fallbackTypicalMicros: 50_000 });
    expect(figure).toMatchObject({ basis: "MEASURED", measuredRuns: 5, typicalMicros: 110_000 });
    expect(figure.lowMicros).toBeGreaterThan(50_000);
  });
});

describe("RecentChargesExpectedEstimator", () => {
  const kind: ExpectedRunKind = { planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: false, origin: "START", paths: 2 };

  it("reads every width of a family in one read, once a minute, and the call table only while the kind is short of runs", async () => {
    let now = new Date("2026-12-09T10:00:00Z");
    let sampleReads = 0;
    let callReads = 0;
    let runs: number[] = [];
    const estimator = new RecentChargesExpectedEstimator({
      samples: { readExpectedRunSamples: async () => { sampleReads += 1; return new Map([[2, runs]]); } },
      calls: { readCallCharges: async () => { callReads += 1; return CALLS; } },
      maximumMicros: MAX, clock: () => now
    });
    const plan = plannedCallsOfPathDebate(debate(2));
    const first = await estimator.expectedCost({ kind, plan });
    expect(first.basis).toBe("FIRST");
    await estimator.expectedCost({ kind, plan });
    // Another width of the same family: the same read.
    await estimator.expectedCost({ kind: { ...kind, paths: 3 }, plan: plannedCallsOfPathDebate(debate(3)) });
    expect([sampleReads, callReads]).toEqual([1, 1]);
    runs = [11_000, 22_000, 33_000, 44_000, 55_000];
    now = new Date(now.getTime() + 61_000);
    // Past its minute: the last good sample at once, while one read refreshes it behind; then the fresh one.
    expect((await estimator.expectedCost({ kind, plan })).basis).toBe("FIRST");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const measured = await estimator.expectedCost({ kind, plan });
    expect(measured).toMatchObject({ typicalMicros: 33_000, basis: "MEASURED", measuredRuns: 5 });
    expect([sampleReads, callReads]).toEqual([2, 1]);
  });

  it("a read that fails keeps the last good figure; with none yet, the failure is the caller's (the room then keeps today's figure)", async () => {
    let now = new Date("2026-12-09T10:00:00Z");
    let failing = false;
    const estimator = new RecentChargesExpectedEstimator({
      samples: { readExpectedRunSamples: async () => { if (failing) throw new Error("canceling statement due to statement timeout"); return new Map(); } },
      calls: { readCallCharges: async () => { if (failing) throw new Error("canceling statement due to statement timeout"); return CALLS; } },
      maximumMicros: MAX, clock: () => now
    });
    const plan = plannedCallsOfPathDebate(debate(2));
    const good = await estimator.expectedCost({ kind, plan });
    failing = true;
    now = new Date(now.getTime() + 10 * 60_000);
    expect(await estimator.expectedCost({ kind, plan })).toEqual(good);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await estimator.expectedCost({ kind, plan })).toEqual(good);
    const cold = new RecentChargesExpectedEstimator({
      samples: { readExpectedRunSamples: async () => { throw new Error("canceling statement due to statement timeout"); } },
      calls: { readCallCharges: async () => CALLS }, maximumMicros: MAX
    });
    await expect(cold.expectedCost({ kind, plan })).rejects.toThrow("statement timeout");
  });

  it("a cold process asks for the sample and the call table together, so it waits for the slower read only", async () => {
    const order: string[] = [];
    let releaseSamples: (value: ReadonlyMap<number, readonly number[]>) => void = () => undefined;
    const estimator = new RecentChargesExpectedEstimator({
      samples: { readExpectedRunSamples: () => { order.push("samples asked"); return new Promise((resolve) => { releaseSamples = resolve; }); } },
      calls: { readCallCharges: async () => { order.push("calls asked"); return CALLS; } },
      maximumMicros: MAX
    });
    const figure = estimator.expectedCost({ kind, plan: plannedCallsOfPathDebate(debate(2)) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["calls asked", "samples asked"]);
    releaseSamples(new Map());
    expect((await figure).basis).toBe("FIRST");
  });

  it("with no plan, prices the start constants for the kind's paths", async () => {
    const estimator = new RecentChargesExpectedEstimator({
      samples: { readExpectedRunSamples: async () => new Map() }, calls: { readCallCharges: async () => [] }, maximumMicros: MAX
    });
    expect(await estimator.expectedCost({ kind, plan: null })).toMatchObject({ typicalMicros: PREMIUM_START * 2, basis: "FIRST" });
  });
});

describe("how long a debate usually takes until its answer is ready (finding 22, design C)", () => {
  it("from five runs of a width: the 10th percentile rounded down and the 90th rounded up, in whole minutes; fewer runs say nothing", () => {
    // 200 s to 700 s: the 10th percentile is the first (3 min 20 s → 3), the 90th the last (11 min 40 s → 12).
    expect(readyMinutesOf([700, 600, 500, 400, 300, 200])).toEqual({ lowMinutes: 3, highMinutes: 12, measuredRuns: 6 });
    expect(readyMinutesOf([400, 300, 200, 100])).toBeNull();
    expect(readyMinutesOf([])).toBeNull();
  });

  it("never under a minute, never a high below its low, never above six hours", () => {
    expect(readyMinutesOf([5, 10, 20, 30, 40])).toEqual({ lowMinutes: 1, highMinutes: 1, measuredRuns: 5 });
    expect(readyMinutesOf([60, 60, 60, 60, 60])).toEqual({ lowMinutes: 1, highMinutes: 1, measuredRuns: 5 });
    expect(readyMinutesOf(Array.from({ length: 5 }, () => 30_000))).toEqual({ lowMinutes: 360, highMinutes: 360, measuredRuns: 5 });
  });

  it("refuses a time that is not a whole number of seconds of at least one", () => {
    for (const bad of [[0, 60, 60, 60, 60], [1.5, 60, 60, 60, 60], [-1, 60, 60, 60, 60]]) expect(() => readyMinutesOf(bad)).toThrow();
  });

  it("reads every width of a family in one read, once a minute; a width short of runs has none", async () => {
    let reads = 0;
    let now = new Date("2026-12-14T10:00:00Z");
    const kind: ExpectedRunKind = { planTier: "premium", panel: "plus", depth: 1, ...STANDARD, web: false, origin: "START", paths: 3 };
    let byWidth = new Map<number, number[]>([[3, [240, 300, 360, 420, 480]], [5, [600, 660]]]);
    const estimator = new RecentRunsReadyEstimator({
      samples: { readExpectedReadySamples: async ({ family }) => { reads += 1; expect(family).not.toHaveProperty("paths"); return byWidth; } },
      clock: () => now
    });
    expect(await estimator.readyMinutes(kind)).toEqual({ lowMinutes: 4, highMinutes: 8, measuredRuns: 5 });
    expect(await estimator.readyMinutes({ ...kind, paths: 5 })).toBeNull();
    expect(await estimator.readyMinutes({ ...kind, paths: 1 })).toBeNull();
    expect(reads).toBe(1);
    byWidth = new Map([[5, [600, 660, 720, 780, 840]]]);
    now = new Date(now.getTime() + 61_000);
    // Past its minute: the last good sample at once, while one read refreshes it behind; then the fresh one.
    expect(await estimator.readyMinutes({ ...kind, paths: 5 })).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await estimator.readyMinutes({ ...kind, paths: 5 })).toEqual({ lowMinutes: 10, highMinutes: 14, measuredRuns: 5 });
    expect(reads).toBe(2);
  });
});
