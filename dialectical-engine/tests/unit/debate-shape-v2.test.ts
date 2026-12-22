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
  DEBATE_SHAPE_V2_FORMULA_VERSION, DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, END_GAME_ATTACKERS_START, assertDebateShapeV2Input,
  debateShapePolicyRow, debateShapePolicyStartValues, debateShapeReceiptSchema, debateShapeReceiptV2, debateShapeReceiptV2Schema,
  debateShapeSiteCountsV2, debateShapeStartStepStartValues, debateShapeV2OfReceipt, isShapeReceiptV2, parseDebateShapePolicy, resolveDebateShapeV2,
  endGameAttackersOf, FORMULAS_NEW_TO_THIS_RELEASE, type DebateShapePlanKey, type DebateShapePolicy, type DebateShapeV2Input
} from "@debateai/register";

const POLICY = debateShapePolicyStartValues();
const S = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const;
const refusalOf = (shape: DebateShapeV2Input, panel: number, oneCompany = false): string | null => {
  try {
    assertDebateShapeV2Input(shape, panel, oneCompany);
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
      nodes: 25, pathOutcomeSites: 20 });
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
 * The end game, stage 1 (Task 5): a debate where the person asked for a thing has it written as THE answer, and on a paid plan attackers
 * (AIs of other companies; in a one-company debate, that company's own) try it before it is shown. The receipt's shape carries how many
 * (`end_game_attackers`), under a formula of its own; every other debate keeps today's formula and bytes.
 */
describe("the receipt of a debate that writes an end game", () => {
  const plusMenu = resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 5, pathsSource: "MENU" }, 4);
  // Only a version with the end-game policy writes end games.
  const WRITES = { ...POLICY, endGameAttackers: END_GAME_ATTACKERS_START };
  const askForAThing = { ...S, paths: 3, pathsSource: "MENU", result: true } as const;
  const endGame = (plan: DebateShapePlanKey, makers: number, oneCompany = false) => resolveDebateShapeV2(WRITES, plan, askForAThing, makers, oneCompany);

  it("the policy's attackers: the start values unless a row says otherwise; never written by the start values", () => {
    expect(END_GAME_ATTACKERS_START).toEqual({ free: 0, plus: 2, pro: 3, max: 3, premium: 3 });
    expect("endGameAttackers" in POLICY).toBe(false);
    for (const plan of ["free", "plus", "pro", "max", "premium"] as const) expect(endGameAttackersOf(POLICY, plan)).toBe(END_GAME_ATTACKERS_START[plan]);
    const own = parseDebateShapePolicy({ ...POLICY, endGameAttackers: { free: 1, plus: 0, pro: 2, max: 3, premium: 1 } });
    expect([endGameAttackersOf(own, "free"), endGameAttackersOf(own, "plus"), endGameAttackersOf(own, "pro")]).toEqual([1, 0, 2]);
  });

  it("a policy row without attackers keeps its canonical bytes; one with a count above 3, or a plan missing, is refused", () => {
    const row = { ...POLICY, startStep: debateShapeStartStepStartValues() };
    const bytes = debateShapePolicyRow(parseDebateShapePolicy(JSON.parse(JSON.stringify(row))), "src").valueJsonText;
    // Captured before intent first: the start values with the start step, as the publisher seals them.
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("8ef8f5fc942577b72edef5cba2bf77ca50b58f39f3636dc515386ed4943289e0");
    expect(JSON.parse(bytes)).not.toHaveProperty("endGameAttackers");
    expect(() => parseDebateShapePolicy({ ...POLICY, endGameAttackers: { ...END_GAME_ATTACKERS_START, plus: 4 } }))
      .toThrow("DEBATE_SHAPE_POLICY_INVALID:endGameAttackers.plus");
    expect(() => parseDebateShapePolicy({ ...POLICY, endGameAttackers: { free: 0, plus: 2, pro: 3, max: 3 } }))
      .toThrow("DEBATE_SHAPE_POLICY_INVALID:endGameAttackers.premium");
    const sealed = debateShapePolicyRow(parseDebateShapePolicy({ ...POLICY, endGameAttackers: END_GAME_ATTACKERS_START }), "src").valueJsonText;
    expect(JSON.parse(sealed).endGameAttackers).toEqual(END_GAME_ATTACKERS_START);
    expect(endGameAttackersOf(parseDebateShapePolicy(JSON.parse(sealed)), "plus")).toBe(2);
  });

  it("several companies: the plan's attackers, capped by the companies less the writer's; only for an ask for a thing", () => {
    expect(endGame("plus", 4).endGameAttackers).toBe(2);
    expect(endGame("pro", 5).endGameAttackers).toBe(3);
    expect(endGame("pro", 3).endGameAttackers).toBe(2);
    expect(endGame("max", 2).endGameAttackers).toBe(1);
    expect(endGame("free", 4).endGameAttackers).toBe(0);
    const plain = resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 3, pathsSource: "MENU" }, 4);
    expect("endGameAttackers" in plain).toBe(false);
    expect(resolveDebateShapeV2(WRITES, "plus", { ...S, paths: 3, pathsSource: "MENU", result: false }, 4)).toEqual(plain);
    expect(Object.keys(resolveDebateShapeV2(WRITES, "plus", { ...S, paths: 3, pathsSource: "MENU", result: false }, 4))).toEqual(Object.keys(plain));
    // Under a version without the end-game policy an ask for a thing adds nothing: today's shape, key for key.
    expect(resolveDebateShapeV2(POLICY, "plus", askForAThing, 4)).toEqual(plain);
  });

  it("one company keeps its plan's attackers, whatever the number of its models", () => {
    for (const plan of ["free", "plus", "pro", "max", "premium"] as const) {
      expect(endGame(plan, 1, true).endGameAttackers, plan).toBe(END_GAME_ATTACKERS_START[plan]);
      for (const panel of [1, 2, 4]) {
        expect(refusalOf(endGame(plan, 1, true), panel, true), `${plan} on ${String(panel)}`).toBeNull();
      }
    }
    for (const wrong of [-1, 1.5, 4]) {
      expect(refusalOf({ ...endGame("max", 1, true), endGameAttackers: wrong }, 4, true), String(wrong)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    }
  });

  it("a debate admitted again keeps its own receipt's attackers (`keptAttackers`), whatever the plan's count now is, only when it asked for a thing", () => {
    const off = { ...WRITES, endGame: false } as const;
    expect("endGameAttackers" in resolveDebateShapeV2(off, "plus", askForAThing, 4)).toBe(false);
    const kept = (keptAttackers: number, makers: number, policy: DebateShapePolicy = WRITES, plan: DebateShapePlanKey = "plus", oneCompany = false) =>
      resolveDebateShapeV2(policy, plan, { ...askForAThing, keptAttackers }, makers, oneCompany).endGameAttackers;
    expect(kept(2, 4, off)).toBe(2);
    expect("endGameAttackers" in resolveDebateShapeV2(off, "plus", { ...askForAThing, result: false, keptAttackers: 2 }, 4)).toBe(false);
    // The plan's count raised to 3 or lowered to 0 since: still 2. Free's 0 stays 0.
    for (const plus of [3, 0]) expect(kept(2, 4, { ...WRITES, endGameAttackers: { ...END_GAME_ATTACKERS_START, plus } }), String(plus)).toBe(2);
    expect(kept(0, 4)).toBe(0);
    // Started on two companies, four back: never raised. Several companies: at most the companies less one. One company: unchanged.
    expect(kept(1, 4, WRITES, "pro")).toBe(1);
    expect([kept(3, 2, WRITES, "pro"), kept(3, 3, WRITES, "pro")]).toEqual([1, 2]);
    for (const count of [0, 1, 2, 3]) expect(kept(count, 1, off, "plus", true)).toBe(count);
    for (const wrong of [-1, 1.5, 4]) expect(() => kept(wrong, 2), String(wrong)).toThrow("DEBATE_SHAPE_ATTACKERS_INVALID");
  });

  it("on Plus: the member last, the formula of its own, read back whole; today's receipt as today", () => {
    const shape = endGame("plus", 4);
    const receipt = debateShapeReceiptV2(shape, debateShapeSiteCountsV2(shape, 1), 0);
    expect(DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION).toBe("DR-185-shape-v2-end-game");
    expect(FORMULAS_NEW_TO_THIS_RELEASE).toEqual(["DR-185-shape-v2-end-game"]);
    expect(Object.keys(receipt).slice(-2)).toEqual(["map_merge_bound", "end_game_attackers"]);
    expect(receipt.end_game_attackers).toBe(2);
    expect(debateShapeV2OfReceipt(receipt)).toEqual(shape);
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, shape: receipt })).toBe(true);
    // Under today's formula the member is refused; under the new one its absence is.
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION, shape: receipt })).toBe(false);
    const today = debateShapeReceiptV2(plusMenu, debateShapeSiteCountsV2(plusMenu, 1), 0);
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION, shape: today })).toBe(true);
    expect(isShapeReceiptV2({ formula_version: DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, shape: today })).toBe(false);
    expect("endGameAttackers" in debateShapeV2OfReceipt(today)).toBe(false);
    // The end game has no sites of its own among the debate's: the attackers are the answer's (the receipt's serve leg).
    expect(debateShapeSiteCountsV2(shape, 1)).toEqual(debateShapeSiteCountsV2({ ...plusMenu, paths: 3 }, 1));
  });

  it("the schema refuses a count outside 0 to 3, and the members of this branch's earlier draft", () => {
    const shape = endGame("plus", 4);
    const receipt = debateShapeReceiptV2(shape, debateShapeSiteCountsV2(shape, 1), 0) as Record<string, unknown>;
    for (const wrong of [4, -1, 1.5]) expect(debateShapeReceiptV2Schema.safeParse({ ...receipt, end_game_attackers: wrong }).success, String(wrong)).toBe(false);
    expect(debateShapeReceiptV2Schema.safeParse({ ...receipt, result_sites: 5 }).success).toBe(false);
    const { end_game_attackers: _attackers, ...today } = receipt;
    expect(debateShapeReceiptV2Schema.safeParse(today).success).toBe(true);
    expect(debateShapeReceiptV2Schema.safeParse({ ...today, result_testers: 2, result_sites: 5 }).success).toBe(false);
  });

  it("admission refuses attackers outside 0 to 3, or in several companies more than the panel's other debaters", () => {
    const shape = endGame("plus", 4);
    expect(refusalOf(shape, 4)).toBeNull();
    expect(refusalOf({ ...shape, endGameAttackers: 4 }, 8)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(refusalOf({ ...shape, endGameAttackers: 2, graders: 1, closeCallExtraGraders: 0 }, 2)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(refusalOf({ ...shape, endGameAttackers: 1, graders: 1, closeCallExtraGraders: 0 }, 2)).toBeNull();
  });
});
