/**
 * V4 start step, Task 12 (spec 2026-11-03 §4.3, §5): shape receipt v2 (DR-185-shape-v2). A chosen path is its own root,
 * argued for and against, so the debate counts one position per path and no cross replies; the map before Start is
 * not the run's (a menu's lists were written before Start), except when the run builds its own list (RUN_BUILT, an old
 * page's ask); Free and a dig have no gap round; each path has its answer so far (2 calls a round, 2 rounds paid, 1 Free).
 * R22.1's v1 schema refuses a v2 receipt, so an older runner never claims a v2 run.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DEBATE_SHAPE_V2_FORMULA_VERSION, DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION, RESULT_TESTERS_START, assertDebateShapeV2Input,
  debateShapePolicyRow, debateShapePolicyStartValues, debateShapeReceiptSchema, debateShapeReceiptV2, debateShapeReceiptV2Schema,
  debateShapeSiteCountsV2, debateShapeStartStepStartValues, debateShapeV2OfReceipt, isShapeReceiptV2, parseDebateShapePolicy, resolveDebateShapeV2,
  resultTestersOf, type DebateShapeV2Input
} from "@debateai/register";

const POLICY = debateShapePolicyStartValues();
const S = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const;
const refusalOf = (shape: DebateShapeV2Input, panel: number): string | null => {
  try {
    assertDebateShapeV2Input(shape, panel);
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  return null;
};

describe("shape receipt v2", () => {
  const plusMenu = resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 5, pathsSource: "MENU" }, 4);

  it("resolves a plan's sizes for its chosen paths", () => {
    expect(DEBATE_SHAPE_V2_FORMULA_VERSION).toBe("DR-185-shape-v2");
    expect(plusMenu).toMatchObject({ paths: 5, pathsSource: "MENU", runListWriters: 0, graders: 3, pointsPerPath: 4, deeperTopPoints: 2, gapRounds: 2,
      closeCallExtraGraders: 0, writerBound: 12_288, mapMergeBound: 32_768 });
    expect(resolveDebateShapeV2(POLICY, "free", { ...S, paths: 3, pathsSource: "RUN_BUILT" }, 2))
      .toMatchObject({ runListWriters: 3, graders: 1, gapRounds: 0, pointsPerPath: 3 });
    expect(resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 2, pathsSource: "DIG_PICKS" }, 4).gapRounds).toBe(0);
  });

  it("refuses too few makers, paths outside 1 to 8, and settings the plan does not allow", () => {
    expect(() => resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 5, pathsSource: "MENU" }, 1)).toThrow("DEBATE_SHAPE_MAKERS_INVALID");
    for (const paths of [0, 9]) expect(() => resolveDebateShapeV2(POLICY, "plus", { ...S, paths, pathsSource: "MENU" }, 4)).toThrow("DEBATE_SHAPE_PATHS_INVALID");
    expect(() => resolveDebateShapeV2(POLICY, "free", { ...S, depthMode: "fixed", paths: 3, pathsSource: "MENU" }, 2))
      .toThrow("DEBATE_SHAPE_SETTINGS_NOT_NORMALISED:depthMode");
    expect(() => resolveDebateShapeV2(POLICY, "free", { ...S, scrutiny: "deep", paths: 3, pathsSource: "MENU" }, 2))
      .toThrow("DEBATE_SHAPE_SETTINGS_NOT_NORMALISED:scrutiny");
  });

  it("counts one root per path, its points, the deeper rounds and each path's answer so far", () => {
    expect(debateShapeSiteCountsV2(plusMenu, 1)).toEqual({ mapSites: 2, positionNodes: 5, pointNodes: 20, deeperNodes: 0, scrutinyNodes: 0,
      nodes: 25, pathOutcomeSites: 20, resultSites: 0 });
    expect(debateShapeSiteCountsV2(plusMenu, 2).nodes).toBe(45);
    expect(debateShapeSiteCountsV2({ ...plusMenu, pathsSource: "RUN_BUILT", runListWriters: 4 }, 1).mapSites).toBe(8);
    const free = resolveDebateShapeV2(POLICY, "free", { ...S, paths: 3, pathsSource: "MENU" }, 2);
    expect(debateShapeSiteCountsV2(free, 1)).toMatchObject({ mapSites: 0, pathOutcomeSites: 6 });
  });

  it("refuses a shape that does not fit its panel or its own rules; paths are not bounded by the panel", () => {
    for (const [shape, panel] of [
      [{ ...plusMenu, graders: 3 }, 2], [plusMenu, 1], [{ ...plusMenu, graders: 3, closeCallExtraGraders: 1 }, 4],
      [{ ...plusMenu, pathsSource: "RUN_BUILT", runListWriters: 0 }, 4], [{ ...plusMenu, runListWriters: 2 }, 4],
      [{ ...plusMenu, plan: "free", gapRounds: 1 }, 4], [{ ...plusMenu, pathsSource: "DIG_PICKS", gapRounds: 1 }, 4],
      [{ ...plusMenu, scrutiny: "deep", scrutinyRoundsPerPoint: 0, scrutinyPointsPerDebate: 0 }, 4]
    ] as const) {
      expect(refusalOf(shape as DebateShapeV2Input, panel), JSON.stringify(shape).slice(0, 80)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    }
    expect(refusalOf({ ...plusMenu, paths: 8, graders: 1 }, 2)).toBeNull();
  });

  it("mints a strict receipt that reads back to the same sizes, and R22.1's schema refuses it", () => {
    const receipt = debateShapeReceiptV2(plusMenu, debateShapeSiteCountsV2(plusMenu, 1), 0);
    expect(Object.keys(receipt)).toEqual(["version", "plan", "depth_mode", "scrutiny", "answer_length", "paths", "paths_source", "run_list_writers",
      "graders", "points_per_path", "deeper_top_points", "gap_rounds", "close_call_extra_graders", "scrutiny_rounds_per_point",
      "scrutiny_points_per_debate", "scrutiny_leverage_min", "scrutiny_weak_below", "answer_words", "writer_bound", "map_sites", "nodes",
      "path_outcome_sites", "backup_sequences", "map_merge_bound"]);
    expect(debateShapeV2OfReceipt(receipt)).toEqual(plusMenu);
    expect(debateShapeReceiptV2Schema.safeParse(receipt).success).toBe(true);
    expect(debateShapeReceiptV2Schema.safeParse({ ...receipt, backup_sequences: 1 }).success).toBe(false);
    expect(debateShapeReceiptSchema.safeParse(receipt).success).toBe(false);
    expect(isShapeReceiptV2({ formula_version: "DR-185-shape-v2", shape: receipt })).toBe(true);
    expect(isShapeReceiptV2({ formula_version: "DR-185-shape-v1", shape: receipt })).toBe(false);
  });
});

/**
 * Intent first, part 3a, Task 7 (plan decision 3, "Money"): a debate where the person asked for a thing builds it (one build call; on a
 * paid plan up to three testers of other companies and their repair; a repair after the answer's check). Those calls are on the receipt:
 * a result debate is minted with its own formula and two more members; every other debate keeps today's formula and bytes.
 */
describe("a result debate's receipt (intent first, part 3a)", () => {
  const plusMenu = resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 5, pathsSource: "MENU" }, 4);
  // Final review B-I1: only a version with the result policy builds results.
  const BUILDS_RESULTS = { ...POLICY, resultTesters: RESULT_TESTERS_START };
  const result = (plan: "free" | "plus" | "pro", makers: number) =>
    resolveDebateShapeV2(BUILDS_RESULTS, plan, { ...S, paths: 3, pathsSource: "MENU", result: true }, makers);

  it("the policy's testers: the start values unless a row says otherwise; never written by the start values", () => {
    expect(RESULT_TESTERS_START).toEqual({ free: 0, plus: 2, pro: 3, max: 3, premium: 3 });
    expect("resultTesters" in POLICY).toBe(false);
    for (const plan of ["free", "plus", "pro", "max", "premium"] as const) expect(resultTestersOf(POLICY, plan)).toBe(RESULT_TESTERS_START[plan]);
    const own = parseDebateShapePolicy({ ...POLICY, resultTesters: { free: 1, plus: 0, pro: 2, max: 3, premium: 1 } });
    expect([resultTestersOf(own, "free"), resultTestersOf(own, "plus"), resultTestersOf(own, "pro")]).toEqual([1, 0, 2]);
  });

  it("a policy row without testers keeps its canonical bytes; one with a count above 3, or a plan missing, is refused", () => {
    const row = { ...POLICY, startStep: debateShapeStartStepStartValues() };
    const bytes = debateShapePolicyRow(parseDebateShapePolicy(JSON.parse(JSON.stringify(row))), "src").valueJsonText;
    // Captured before this task's change: the start values with the start step, as the publisher seals them.
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("8ef8f5fc942577b72edef5cba2bf77ca50b58f39f3636dc515386ed4943289e0");
    expect(JSON.parse(bytes)).not.toHaveProperty("resultTesters");
    expect(() => parseDebateShapePolicy({ ...POLICY, resultTesters: { ...RESULT_TESTERS_START, plus: 4 } }))
      .toThrow("DEBATE_SHAPE_POLICY_INVALID:resultTesters.plus");
    expect(() => parseDebateShapePolicy({ ...POLICY, resultTesters: { free: 0, plus: 2, pro: 3, max: 3 } }))
      .toThrow("DEBATE_SHAPE_POLICY_INVALID:resultTesters.premium");
    const sealed = debateShapePolicyRow(parseDebateShapePolicy({ ...POLICY, resultTesters: RESULT_TESTERS_START }), "src").valueJsonText;
    expect(JSON.parse(sealed).resultTesters).toEqual(RESULT_TESTERS_START);
    expect(resultTestersOf(parseDebateShapePolicy(JSON.parse(sealed)), "plus")).toBe(2);
  });

  it("resolves the testers only for a result ask: the plan's, capped by the makers present less the writer's", () => {
    expect(result("plus", 4).resultTesters).toBe(2);
    expect(result("pro", 5).resultTesters).toBe(3);
    expect(result("pro", 3).resultTesters).toBe(2);
    expect(result("plus", 2).resultTesters).toBe(1);
    expect(result("free", 4).resultTesters).toBe(0);
    const plain = resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 3, pathsSource: "MENU" }, 4);
    expect("resultTesters" in plain).toBe(false);
    expect(resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 3, pathsSource: "MENU", result: false }, 4)).toEqual(plain);
    expect(Object.keys(resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 3, pathsSource: "MENU", result: false }, 4))).toEqual(Object.keys(plain));
    // Under a version without the result policy a result ask adds nothing: today's shape, key for key.
    expect(resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 3, pathsSource: "MENU", result: true }, 4)).toEqual(plain);
  });

  it("counts the result's sites: the build, each tester, their repair and the check's repair", () => {
    expect(debateShapeSiteCountsV2(result("plus", 4), 1).resultSites).toBe(5);
    expect(debateShapeSiteCountsV2(result("pro", 5), 1).resultSites).toBe(6);
    expect(debateShapeSiteCountsV2(result("free", 4), 1).resultSites).toBe(2);
    expect(debateShapeSiteCountsV2(plusMenu, 1).resultSites).toBe(0);
  });

  it("a result debate on Plus: the two members last, the new formula, read back whole; the old receipt as today", () => {
    const shape = result("plus", 4);
    const receipt = debateShapeReceiptV2(shape, debateShapeSiteCountsV2(shape, 1), 0);
    expect(DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION).toBe("DR-185-shape-v2-result");
    expect(Object.keys(receipt).slice(-3)).toEqual(["map_merge_bound", "result_testers", "result_sites"]);
    expect(receipt).toMatchObject({ result_testers: 2, result_sites: 5 });
    expect(debateShapeV2OfReceipt(receipt)).toEqual(shape);
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION, shape: receipt })).toBe(true);
    // Under the old formula the two members are refused; under the new one their absence is.
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION, shape: receipt })).toBe(false);
    const today = debateShapeReceiptV2(plusMenu, debateShapeSiteCountsV2(plusMenu, 1), 0);
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION, shape: today })).toBe(true);
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION, shape: today })).toBe(false);
    expect("resultTesters" in debateShapeV2OfReceipt(today)).toBe(false);
  });

  it("the schema refuses one member without the other, and counts outside their bounds", () => {
    const shape = result("plus", 4);
    const receipt = debateShapeReceiptV2(shape, debateShapeSiteCountsV2(shape, 1), 0) as Record<string, unknown>;
    const { result_sites: _sites, ...withoutSites } = receipt;
    const { result_testers: _testers, ...withoutTesters } = receipt;
    expect(debateShapeReceiptV2Schema.safeParse(withoutSites).success).toBe(false);
    expect(debateShapeReceiptV2Schema.safeParse(withoutTesters).success).toBe(false);
    expect(debateShapeReceiptV2Schema.safeParse({ ...receipt, result_testers: 4 }).success).toBe(false);
    expect(debateShapeReceiptV2Schema.safeParse({ ...receipt, result_sites: 1 }).success).toBe(false);
  });

  it("admission refuses testers outside 0 to 3 or more than the panel's other debaters", () => {
    const shape = result("plus", 4);
    expect(refusalOf(shape, 4)).toBeNull();
    expect(refusalOf({ ...shape, resultTesters: 4 }, 8)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(refusalOf({ ...shape, resultTesters: 2, graders: 1 }, 2)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
  });
});
