/**
 * V4 start step, Task 13 (spec 2026-11-03 §5): the structural ceiling mints a v2 receipt (DR-185-shape-v2) and the strict
 * receipt parser reads it beside v1. A v2 debate's author sites are its map, its nodes and every path's answer so far
 * (decided 3 Nov: they stay author sites; the runner books them as the debate's own calls, so the answer's reserve is
 * the serve leg's, whole); it has no cross-exchange sites; its graders and reviewers sit on every node. A receipt whose
 * numbers its own sizes do not give is refused, never priced.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { attemptCeilingForPhase, parseCostEnvelopeBasis } from "@debateai/budget";
import {
  DEBATE_SHAPE_V2_FORMULA_VERSION, DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, SERVE_LEG, computeStructuralCeilingBasis, debateShapePolicyStartValues,
  engineSettingsOf, engineVersionPolicyStartValues, isShapeReceiptV2, lengthGuidancePolicyStartValues, resolveDebateShape, END_GAME_ATTACKERS_START, resolveDebateShapeV2,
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
 * The end game, stage 1 (Task 5; spec part 11): the receipt of a debate that writes an end game (`DR-185-shape-v2-end-game`) bills its
 * attackers in the answer's own leg (`serve_leg.attack_sites`), so they are paid from the reserve that protects the answer and never
 * from the arguing calls. The parser holds the leg to the shape's `end_game_attackers`. Every other debate keeps today's bytes.
 */
describe("the receipt of a debate that writes an end game, and its re-checks", () => {
  type Minted = Readonly<Record<string, unknown>> & Readonly<{ shape: Record<string, unknown>; call_sites: Record<string, number>;
    serve_leg: Record<string, unknown>; max_model_attempts: number; serve_reserve_attempts: number }>;
  /** Plus, five chosen paths: as admission mints it for four companies, or for one; `endGameAttackers` absent, a debate without an end game. */
  const mint = (options: Readonly<{ endGameAttackers?: number; oneCompany?: boolean; companies?: number }> = {}): Minted => {
    const companies = options.oneCompany === true ? 1 : options.companies ?? 4;
    const plain = resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 5, pathsSource: "MENU" }, companies, options.oneCompany === true);
    return v2({ panelSize: companies, ...(options.oneCompany === true ? { oneCompany: true } : {}),
      shapeV2: { ...plain, ...(options.endGameAttackers === undefined ? {} : { endGameAttackers: options.endGameAttackers }) } }) as unknown as Minted;
  };
  const withAttackSites = (basis: Minted, sites: number | undefined): Minted => {
    const { attack_sites: _sites, ...leg } = basis.serve_leg;
    return { ...basis, serve_leg: sites === undefined ? leg : { ...leg, attack_sites: sites } };
  };
  /** The receipt with its attack sites rewritten and every other number made to agree with them. */
  const billedFor = (basis: Minted, sites: number | undefined): Minted => {
    const serve = 6 + (sites ?? 0);
    return { ...withAttackSites(basis, sites), call_sites: { ...basis.call_sites, serve }, serve_reserve_attempts: serve * 3 };
  };
  const unresolved = expect.objectContaining({ code: "RUN_COST_ENVELOPE_UNRESOLVED" });

  /** Captured from the code before this task: the debate above without an end game, for four companies and for one. */
  const TODAYS_RECEIPT_BYTES = '{"kind":"COMPUTED_STRUCTURAL_CEILING","max_model_attempts":531,"panel_size":4,"depth":1,"per_site_attempts":{"judge":3,"organ":3,"panel_member":3,"cooldown_site":4},"call_sites":{"author":47,"panel":75,"reviewer":25,"serve":6},"serve_leg":{"synthesis_loop_sites":6,"selected":"SYNTHESIS_LOOP"},"serve_reserve_attempts":18,"hold_cap":2,"final_retry_attempts":1,"formula_version":"DR-185-shape-v2","bounds_source_ref":"engine-exports+register","shape":{"version":2,"plan":"plus","depth_mode":"adaptive","scrutiny":"standard","answer_length":"standard","paths":5,"paths_source":"MENU","run_list_writers":0,"graders":3,"points_per_path":4,"deeper_top_points":2,"gap_rounds":2,"close_call_extra_graders":0,"scrutiny_rounds_per_point":0,"scrutiny_points_per_debate":0,"scrutiny_leverage_min":0.05,"scrutiny_weak_below":0.5,"answer_words":350,"writer_bound":12288,"map_sites":2,"nodes":25,"path_outcome_sites":20,"backup_sequences":0,"map_merge_bound":32768}}';
  const TODAYS_ONE_COMPANY_BYTES = '{"kind":"COMPUTED_STRUCTURAL_CEILING","max_model_attempts":306,"panel_size":1,"depth":1,"per_site_attempts":{"judge":3,"organ":3,"panel_member":3,"cooldown_site":4},"call_sites":{"author":47,"panel":0,"reviewer":25,"serve":6},"serve_leg":{"synthesis_loop_sites":6,"selected":"SYNTHESIS_LOOP"},"serve_reserve_attempts":18,"hold_cap":2,"final_retry_attempts":1,"formula_version":"DR-185-shape-v2","bounds_source_ref":"engine-exports+register","shape":{"version":2,"plan":"plus","depth_mode":"adaptive","scrutiny":"standard","answer_length":"standard","paths":5,"paths_source":"MENU","run_list_writers":0,"graders":0,"points_per_path":4,"deeper_top_points":2,"gap_rounds":2,"close_call_extra_graders":0,"scrutiny_rounds_per_point":0,"scrutiny_points_per_debate":0,"scrutiny_leverage_min":0.05,"scrutiny_weak_below":0.5,"answer_words":350,"writer_bound":12288,"map_sites":2,"nodes":25,"path_outcome_sites":20,"backup_sequences":0,"map_merge_bound":32768},"one_company":true}';

  it("a debate without an end game: today's bytes, for several companies and for one", () => {
    expect(JSON.stringify(mint({}))).toBe(TODAYS_RECEIPT_BYTES);
    expect(JSON.stringify(mint({ oneCompany: true }))).toBe(TODAYS_ONE_COMPANY_BYTES);
    // The version's switch off: an ask for a thing is minted the same.
    const off = resolveDebateShapeV2({ ...POLICY, endGameAttackers: END_GAME_ATTACKERS_START, endGame: false }, "plus",
      { ...S, paths: 5, pathsSource: "MENU", result: true }, 4);
    expect(JSON.stringify(v2({ shapeV2: off }))).toBe(TODAYS_RECEIPT_BYTES);
  });

  it("the attackers sit in the answer's leg and its reserve; the author sites count no end-game call", () => {
    const plain = mint({});
    for (const endGameAttackers of [0, 1, 2, 3]) {
      const basis = mint({ endGameAttackers });
      expect(basis.formula_version).toBe(DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION);
      expect(basis.call_sites).toEqual({ ...plain.call_sites, serve: plain.call_sites.serve! + endGameAttackers });
      expect(basis.serve_leg).toEqual({ synthesis_loop_sites: 6, selected: "SYNTHESIS_LOOP", attack_sites: endGameAttackers });
      expect(basis.serve_reserve_attempts).toBe(plain.serve_reserve_attempts + endGameAttackers * 3);
      // What the arguing may spend is unchanged: the ceiling and the reserve grow by the same attempts.
      expect(basis.max_model_attempts - basis.serve_reserve_attempts).toBe(plain.max_model_attempts - plain.serve_reserve_attempts);
      expect(basis.shape).toEqual({ ...plain.shape, end_game_attackers: endGameAttackers });
      const parsed = parseCostEnvelopeBasis(basis);
      expect(parsed.shapeV2).toEqual({ ...plusMenu, endGameAttackers });
      expect(parsed.serveReserveAttempts).toBe(basis.serve_reserve_attempts);
      expect(attemptCeilingForPhase(parsed, "BODY")).toBe(attemptCeilingForPhase(parseCostEnvelopeBasis(plain), "BODY"));
      expect(attemptCeilingForPhase(parsed, "SERVE")).toBe(basis.max_model_attempts);
      expect(isShapeReceiptV2(basis)).toBe(true);
    }
  });

  it("the leg's billed sites are the loop's and the attackers'", () => {
    expect(SERVE_LEG.billed({ synthesis_loop_sites: 6 })).toBe(6);
    expect(SERVE_LEG.billed({ synthesis_loop_sites: 6, attack_sites: 0 })).toBe(6);
    expect(SERVE_LEG.billed({ synthesis_loop_sites: 6, attack_sites: 3 })).toBe(9);
  });

  it("one company keeps its plan's attackers; several companies never more than the companies less one", () => {
    const alone = mint({ endGameAttackers: 2, oneCompany: true });
    expect(alone.shape.end_game_attackers).toBe(2);
    expect(alone).toMatchObject({ panel_size: 1, one_company: true, call_sites: { panel: 0, serve: 8 }, serve_reserve_attempts: 24 });
    expect(parseCostEnvelopeBasis(alone).shapeV2!.endGameAttackers).toBe(2);
    expect(parseCostEnvelopeBasis(mint({ endGameAttackers: 3, oneCompany: true })).shapeV2!.endGameAttackers).toBe(3);
    expect(() => mint({ endGameAttackers: 4, oneCompany: true })).toThrow(expect.objectContaining({ code: "STRUCTURAL_CEILING_SHAPE_INVALID" }));
    expect(() => mint({ endGameAttackers: 2, companies: 2 })).toThrow(expect.objectContaining({ code: "STRUCTURAL_CEILING_SHAPE_INVALID" }));
    expect(parseCostEnvelopeBasis(mint({ endGameAttackers: 1, companies: 2 })).shapeV2!.endGameAttackers).toBe(1);
  });

  it("the parser refuses a receipt of several companies that names more attackers than its other debaters", () => {
    const two = mint({ endGameAttackers: 1, companies: 2 });
    const wrong = billedFor({ ...two, shape: { ...two.shape, end_game_attackers: 2 } }, 2);
    expect(() => parseCostEnvelopeBasis(wrong)).toThrow(unresolved);
    expect(refusalOf(wrong)).toContain("attackers exceed 2 debaters");
  });

  it("the parser refuses attack sites that are not the shape's attackers, even where every other number agrees", () => {
    const paid = mint({ endGameAttackers: 2 });
    expect(refusalOf(paid)).toBe("accepted");
    expect(() => parseCostEnvelopeBasis(withAttackSites(paid, 1))).toThrow(unresolved);
    for (const sites of [1, 3, undefined]) {
      expect(() => parseCostEnvelopeBasis(billedFor(paid, sites)), String(sites)).toThrow(unresolved);
      expect(refusalOf(billedFor(paid, sites)), String(sites)).toContain("attack sites");
    }
    // Free's zero is written out: a receipt with an end game and no attack sites is refused too.
    expect(refusalOf(billedFor(mint({ endGameAttackers: 0 }), undefined))).toContain("attack sites");
    for (const wrong of [-1, 1.5, "2", null]) {
      expect(() => parseCostEnvelopeBasis({ ...paid, serve_leg: { ...paid.serve_leg, attack_sites: wrong } }), String(wrong)).toThrow(unresolved);
    }
    // The reserve and the leg's count stay held to each other.
    expect(refusalOf({ ...paid, serve_reserve_attempts: 18 })).toContain("serve reserve");
    expect(refusalOf({ ...paid, call_sites: { ...paid.call_sites, serve: 6 } })).toContain("serve call sites");
    expect(refusalOf({ ...paid, call_sites: { ...paid.call_sites, author: 49 } })).toContain("author sites");
  });

  it("attack sites belong to the new formula alone: refused on today's receipt, on a v1 one and on one without a shape", () => {
    const v1 = v2({ shapeV2: undefined, shape: resolveDebateShape({ policy: POLICY, plan: "plus", makers: 4, settings: S })! } as never) as unknown as Minted;
    const plain = v2({ shapeV2: undefined } as never) as unknown as Minted;
    for (const [name, basis] of [["today's", mint({})], ["v1", v1], ["no shape", plain]] as const) {
      expect(refusalOf(basis), name).toBe("accepted");
      for (const sites of [0, 2]) expect(refusalOf(billedFor(basis, sites)), `${name} ${String(sites)}`).toContain("attack sites");
    }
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

  it("refuses the member under today's formula, and its absence under the new one", () => {
    const paid = mint({ endGameAttackers: 2 });
    const today = mint({});
    expect(refusalOf({ ...paid, formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION })).toContain("formula");
    expect(refusalOf({ ...today, formula_version: DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION })).toContain("formula");
    expect(refusalOf({ ...today, shape: { ...today.shape, end_game_attackers: 2 } })).toContain("formula");
    const { shape: _shape, ...shapeless } = paid;
    expect(refusalOf(shapeless)).toContain("formula");
    expect(isShapeReceiptV2({ ...today, shape: { ...today.shape, end_game_attackers: 2 } })).toBe(false);
    expect(isShapeReceiptV2({ ...paid, formula_version: DEBATE_SHAPE_V2_FORMULA_VERSION })).toBe(false);
  });

  it("a receipt of this branch's earlier draft (its `-result` formula, only ever in a local test database) is refused, never read as another", () => {
    const today = mint({});
    const draft = { ...today, formula_version: "DR-185-shape-v2-result", call_sites: { ...today.call_sites, author: 52 },
      max_model_attempts: 551, shape: { ...today.shape, result_testers: 2, result_sites: 5 } };
    expect(() => parseCostEnvelopeBasis(draft)).toThrow(unresolved);
    expect(isShapeReceiptV2(draft)).toBe(false);
    const { shape: _shape, ...shapeless } = draft;
    expect(refusalOf(shapeless)).toContain("formula");
  });
});
