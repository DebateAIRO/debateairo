/**
 * V4 start step, Task 13 (spec 2026-11-03 §5): the structural ceiling mints a v2 receipt (DR-185-shape-v2) and the strict
 * receipt parser reads it beside v1. A v2 debate's author sites are its map, its nodes and every path's answer so far
 * (decided 3 Nov: they stay author sites; the runner books them as the debate's own calls, so the answer's reserve is
 * the serve leg's, whole); it has no cross-exchange sites; its graders and reviewers sit on every node. A receipt whose
 * numbers its own sizes do not give is refused, never priced.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseCostEnvelopeBasis } from "@debateai/budget";
import {
  DEBATE_SHAPE_V2_FORMULA_VERSION, DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION, computeStructuralCeilingBasis, debateShapePolicyStartValues,
  engineSettingsOf, engineVersionPolicyStartValues, isShapeReceiptV2, lengthGuidancePolicyStartValues, resolveDebateShape, RESULT_TESTERS_START, resolveDebateShapeV2,
  resolveLengthGuidance, webSitesOf, type DebateShapeV2Input, type StructuralCeilingInput
} from "@debateai/register";

const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
const POLICY = debateShapePolicyStartValues();
const S = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const;
const plusMenu: DebateShapeV2Input = resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 5, pathsSource: "MENU" }, 4);
const v2 = (changes: Partial<StructuralCeilingInput> = {}) =>
  computeStructuralCeilingBasis({ ...TERMS, panelSize: 4, depth: 1, shapeV2: plusMenu, ...changes });
const refusalOf = (basis: unknown): string => {
  try {
    parseCostEnvelopeBasis(basis);
  } catch (error) {
    return (error as Error).message;
  }
  return "accepted";
};

describe("the ceiling mints shape receipt v2", () => {
  it("counts every path's root, points and answer so far as author sites, with no cross exchange", () => {
    expect(v2()).toMatchObject({ formula_version: "DR-185-shape-v2", max_model_attempts: 531,
      call_sites: { author: 47, panel: 75, reviewer: 25, serve: 6 }, shape: { version: 2, nodes: 25, path_outcome_sites: 20 } });
    expect((v2().per_site_attempts as Record<string, unknown>).cross_exchange_site).toBeUndefined();
    expect(v2({ shapeV2: { ...plusMenu, pathsSource: "RUN_BUILT", runListWriters: 4 } }).max_model_attempts).toBe(555);
  });

  it("adds every path's web pack", () => {
    // Task 91k (owner 9 Nov): 2 more reader-1 calls a path, 10 calls x 3 attempts over the 696 before.
    expect(v2({ web: webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 5, origin: "START" }) }).max_model_attempts).toBe(726);
  });

  it("refuses both shapes at once, and a v2 shape with the backup provision", () => {
    const v1 = resolveDebateShape({ policy: POLICY, plan: "plus", makers: 4, settings: S })!;
    expect(() => v2({ shape: v1 })).toThrow(expect.objectContaining({ code: "STRUCTURAL_CEILING_SHAPE_INVALID" }));
    expect(() => v2({ backupSequencesProvisioned: 1 })).toThrow(expect.objectContaining({ code: "STRUCTURAL_CEILING_SHAPE_INVALID" }));
  });
});

describe("the strict parser reads v2 beside v1", () => {
  const web = v2({ web: webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 5, origin: "START" }) });

  it("reads the v2 sizes, never as a v1 shape, and the web part of either version", () => {
    const parsed = parseCostEnvelopeBasis(web);
    expect(parsed.shapeV2).toEqual(plusMenu);
    expect("shape" in parsed).toBe(false);
    expect(parsed.web).toMatchObject({ kind: "PATHS", packs: 5, packReadsPerCall: 5 });
    expect(parsed.serveReserveAttempts).toBe(18);
  });

  it("refuses a v2 receipt its own sizes do not give", () => {
    const shape = web.shape as Record<string, unknown>;
    const callSites = web.call_sites as Record<string, unknown>;
    expect(refusalOf({ ...web, shape: { ...shape, nodes: 26 } })).toContain("shape sites");
    expect(refusalOf({ ...web, formula_version: "DR-185-shape-v1" })).toContain("formula");
    expect(refusalOf({ ...web, call_sites: { ...callSites, author: 46 } })).toContain("author sites");
  });
});

/**
 * Intent first, part 3a, Task 7: a result debate's receipt (`DR-185-shape-v2-result`) bills its result's sites as author sites, and
 * both re-checks read author = map + nodes + path outcomes + result sites. Every other debate keeps today's bytes.
 */
describe("a result debate's receipt and its re-checks", () => {
  // Final review B-I1: a version with the result policy (only such a version builds results).
  const plusResult: DebateShapeV2Input = resolveDebateShapeV2({ ...POLICY, resultTesters: RESULT_TESTERS_START }, "plus",
    { ...S, paths: 5, pathsSource: "MENU", result: true }, 4);
  const result = v2({ shapeV2: plusResult });
  const refusals = (basis: unknown): string => refusalOf(basis);

  it("Plus: the new formula, 2 testers and 5 result sites, billed as author sites at the cooldown allowance", () => {
    expect(result).toMatchObject({ formula_version: "DR-185-shape-v2-result", call_sites: { author: 47 + 5, panel: 75, reviewer: 25, serve: 6 },
      shape: { version: 2, nodes: 25, path_outcome_sites: 20, result_testers: 2, result_sites: 5 } });
    // 5 more author sites at 3 + 1 attempts each over the 531 before.
    expect(result.max_model_attempts).toBe(531 + 5 * 4);
    expect(result.serve_reserve_attempts).toBe(v2().serve_reserve_attempts);
    expect(isShapeReceiptV2(result)).toBe(true);
    expect(parseCostEnvelopeBasis(result).shapeV2).toEqual(plusResult);
    expect(parseCostEnvelopeBasis(result).shapeV2!.resultTesters).toBe(2);
  });

  it("every other debate keeps today's receipt byte for byte (hashes captured before this task)", () => {
    const pinned = {
      "plus-5-MENU": "e64c10445a4af5a5eda4895a8ee5c84080c9104ee0b1977ddde5a9fd703a7731",
      "free-3-MENU": "004c28eb2e2c1efffe91f784df8cc61b4325766a8df72db970b386e801a71396",
      "pro-7-RUN_BUILT": "b99b9cf3e9ff723cda90958f9aa7244a11418c48478e19c9688cdf6dc24858f8",
      "max-2-DIG_PICKS": "d440b1189c6aed36fdacdaff5c6daf4c365dd03136c0567b0e5acd54bed441b2"
    } as Readonly<Record<string, string>>;
    for (const [plan, paths, source, makers] of [["plus", 5, "MENU", 4], ["free", 3, "MENU", 4], ["pro", 7, "RUN_BUILT", 5],
      ["max", 2, "DIG_PICKS", 5]] as const) {
      for (const asked of [{}, { result: false }] as const) {
        const shapeV2 = resolveDebateShapeV2(POLICY, plan, { ...S, paths, pathsSource: source, ...asked }, makers);
        const basis = computeStructuralCeilingBasis({ ...TERMS, panelSize: makers, depth: 2, shapeV2,
          length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan, answerLength: "standard" }),
          engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers, mapOpening: false }),
          ...(plan === "free" ? {} : { web: webSitesOf({ kind: "PATHS", depth: "QUICK", paths, origin: source === "DIG_PICKS" ? "DIG" : "START" }) }) });
        expect(createHash("sha256").update(JSON.stringify(basis)).digest("hex"), `${plan} ${String(paths)} ${source}`)
          .toBe(pinned[`${plan}-${String(paths)}-${source}`]);
      }
    }
  });

  it("a stored receipt of today's formula still passes the reader and the parser", () => {
    const today = v2();
    expect(today.formula_version).toBe(DEBATE_SHAPE_V2_FORMULA_VERSION);
    expect(isShapeReceiptV2(today)).toBe(true);
    expect(parseCostEnvelopeBasis(today).shapeV2).toEqual(plusMenu);
  });

  it("refuses the members under today's formula, their absence under the new one, and sites its sizes do not give", () => {
    const shape = result.shape as Record<string, unknown>;
    const today = v2();
    const todayShape = today.shape as Record<string, unknown>;
    const callSites = result.call_sites as Record<string, unknown>;
    expect(refusals({ ...result, formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION })).toContain("formula");
    expect(refusals({ ...today, formula_version: DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION })).toContain("formula");
    expect(refusals({ ...today, shape: { ...todayShape, result_testers: 2, result_sites: 5 } })).toContain("formula");
    expect(refusals({ ...result, shape: { ...shape, result_sites: 6 } })).toContain("shape sites");
    expect(refusals({ ...result, call_sites: { ...callSites, author: 47 } })).toContain("author sites");
    expect(isShapeReceiptV2({ ...today, shape: { ...todayShape, result_testers: 2, result_sites: 5 } })).toBe(false);
    expect(isShapeReceiptV2({ ...result, formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION })).toBe(false);
  });
});
