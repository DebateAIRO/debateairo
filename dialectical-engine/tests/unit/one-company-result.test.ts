/**
 * The end game, stage 1 (Task 5): a debate whose person asked for a thing and whose AIs all come from one company. Its receipt keeps
 * the plan's attackers, 0 to 3, as a ceiling; the attackers are that company's own AIs, each model once, so the seats taken and the price
 * are the smaller of the receipt's count and the number of that company's models. The receipt's rule is held in three places: the
 * resolver (`resolveDebateShapeV2`), the shape's check (`assertDebateShapeV2Input`) and the whole receipt's parser. Several companies
 * stay capped by the companies other than the writer's. The estimate reads the attackers from the receipt and prices them on
 * the company's own models. Each receipt here is minted by the register as the door mints it (`computeStructuralCeilingBasis` with
 * `oneCompany`); the door itself, on a database, is walked by tests/integration/one-company-result-door.test.ts. Every value is made up.
 */
import { describe, expect, it } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis, receiptIsOneCompany } from "@debateai/budget";
import {
  DEBATE_SHAPE_PLAN_KEYS, DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION, END_GAME_ATTACKERS_START, assertDebateShapeV2Input,
  computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeV2FormulaOf, engineSettingsOf,
  engineVersionPolicyStartValues, isShapeReceiptV2, lengthGuidancePolicyStartValues, resolveDebateShapeV2, resolveLengthGuidance,
  withEndGamePolicy, type DebateShapePlanKey, type DebateShapeV2Input
} from "@debateai/register";
import {
  estimatePreviewGateNeeds, previewCallShares, type PreviewCallOutputTokens, type PreviewPanelMember, type PreviewRoleModels
} from "../../apps/api/src/preview-budget-estimate.js";

const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
/** A settings version written by this release: its debate shape row carries the result policy (`endGameAttackers`). */
const POLICY = withEndGamePolicy(debateShapePolicyStartValues());
const SETTINGS = Object.freeze({ depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const);
const askedOn = (plan: DebateShapePlanKey, result: boolean) =>
  ({ ...SETTINGS, paths: plan === "free" ? 3 : 5, pathsSource: "MENU", ...(result ? { result: true } : {}) } as const);
const refusalOf = (basis: unknown): string => {
  try {
    parseCostEnvelopeBasis(basis);
  } catch (error) {
    return (error as Error).message;
  }
  return "accepted";
};
const shapeRefusalOf = (shape: DebateShapeV2Input, panel: number, oneCompany: boolean): string | null => {
  try {
    assertDebateShapeV2Input(shape, panel, oneCompany);
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  return null;
};

/** A path debate's receipt as admission mints it for `members` AIs of `makers` companies (engine 2, length guidance), for `shapeV2`. */
function mintedBasis(shapeV2: DebateShapeV2Input, makers: number, plan: DebateShapePlanKey, members = makers): Receipt {
  return computeStructuralCeilingBasis({ ...TERMS, panelSize: members, depth: 1, shapeV2, ...(makers === 1 ? { oneCompany: true } : {}),
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan, answerLength: "standard" }),
    engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers, mapOpening: false }) }) as unknown as Receipt;
}
type Receipt = Readonly<Record<string, unknown>> & { shape: Record<string, unknown>; call_sites: Record<string, unknown> };
/**
 * The one-company receipt of `plan` for a panel of `members` AIs of one company, as the door mints it. `attackers` rewrites the count on
 * it by hand, in the shape, the serve leg and the numbers they make (nothing mints that), to see what refuses.
 */
function oneCompanyBasis(plan: DebateShapePlanKey, members: number, options: Readonly<{ attackers?: number; result?: boolean }> = {}): Receipt {
  const minted = mintedBasis(resolveDebateShapeV2(POLICY, plan, askedOn(plan, options.result ?? true), 1, true), 1, plan, members);
  if (options.attackers === undefined) return minted;
  const serve = 6 + options.attackers;
  return { ...minted, shape: { ...minted.shape, end_game_attackers: options.attackers },
    serve_leg: { ...(minted.serve_leg as object), attack_sites: options.attackers },
    call_sites: { ...minted.call_sites, serve }, serve_reserve_attempts: serve * 3 };
}

describe("one rule: a one-company debate keeps its plan's attackers", () => {
  it("the resolver and the shape's check: the plan's attackers on one model or on several of the company", () => {
    for (const plan of DEBATE_SHAPE_PLAN_KEYS) {
      const one = resolveDebateShapeV2(POLICY, plan, askedOn(plan, true), 1, true);
      const several = resolveDebateShapeV2(POLICY, plan, askedOn(plan, true), 4);
      expect(several.endGameAttackers, plan).toBe(END_GAME_ATTACKERS_START[plan]);
      // One company: the same sizes with no grader, and the same attackers.
      expect(one, plan).toEqual({ ...several, graders: 0, closeCallExtraGraders: 0 });
      expect(debateShapeV2FormulaOf(one), plan).toBe(DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION);
      for (const panel of [1, 2, 4]) expect(shapeRefusalOf(one, panel, true), `${plan} on ${String(panel)}`).toBeNull();
    }
  });

  it("two companies: never the writer's own, so one attacker at most, on every plan", () => {
    for (const plan of DEBATE_SHAPE_PLAN_KEYS) {
      expect(resolveDebateShapeV2(POLICY, plan, askedOn(plan, true), 2).endGameAttackers, plan).toBe(Math.min(END_GAME_ATTACKERS_START[plan], 1));
    }
  });

  it("the shape's check: one company with more than 3, or a count that is no whole number, is refused; several stay capped by the others", () => {
    const one = resolveDebateShapeV2(POLICY, "pro", askedOn("pro", true), 1, true);
    for (const attackers of [4, -1, 1.5]) {
      for (const panel of [1, 4]) {
        expect(shapeRefusalOf({ ...one, endGameAttackers: attackers }, panel, true), `${attackers} on ${panel}`).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
      }
    }
    const several = resolveDebateShapeV2(POLICY, "pro", askedOn("pro", true), 4);
    expect(shapeRefusalOf(several, 4, false)).toBeNull();
    expect(shapeRefusalOf({ ...several, endGameAttackers: 3 }, 3, false)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
  });

  it("the receipt: the one-company member beside the plan's attackers, billed in the answer's leg, and it parses", () => {
    for (const plan of DEBATE_SHAPE_PLAN_KEYS) {
      for (const members of [1, 2]) {
        const attackers = END_GAME_ATTACKERS_START[plan];
        const receipt = oneCompanyBasis(plan, members);
        expect(refusalOf(receipt), `${plan} ${members}`).toBe("accepted");
        const parsed = parseCostEnvelopeBasis(receipt);
        expect(receipt.formula_version).toBe(DEBATE_SHAPE_V2_END_GAME_FORMULA_VERSION);
        expect(parsed.wire[ONE_COMPANY_RECEIPT_MEMBER]).toBe(true);
        expect(receiptIsOneCompany(parsed.wire)).toBe(true);
        expect(parsed.shapeV2).toEqual(resolveDebateShapeV2(POLICY, plan, askedOn(plan, true), 1, true));
        expect(parsed.shapeV2?.endGameAttackers).toBe(attackers);
        expect(receipt.serve_leg).toMatchObject({ synthesis_loop_sites: 6, attack_sites: attackers });
        expect(receipt.call_sites.serve).toBe(6 + attackers);
        // This release's own reader takes it as a path debate (the run read and the Answer read it so).
        expect(isShapeReceiptV2(receipt)).toBe(true);
      }
    }
  });

  it("the receipt: one company with more than 3 attackers is refused, by the mint and by the parser", () => {
    const one = resolveDebateShapeV2(POLICY, "max", askedOn("max", true), 1, true);
    expect(() => mintedBasis({ ...one, endGameAttackers: 4 }, 1, "max", 2)).toThrow(expect.objectContaining({ code: "STRUCTURAL_CEILING_SHAPE_INVALID" }));
    for (const attackers of [0, 1, 2, 3]) expect(refusalOf(oneCompanyBasis("max", 2, { attackers })), String(attackers)).toBe("accepted");
    expect(() => parseCostEnvelopeBasis(oneCompanyBasis("max", 2, { attackers: 4 }))).toThrow(expect.objectContaining({ code: "RUN_COST_ENVELOPE_UNRESOLVED" }));
    // Control: the several-company receipt, as minted, parses; with the one-company member it is refused for its graders.
    const several = mintedBasis(resolveDebateShapeV2(POLICY, "max", askedOn("max", true), 4), 4, "max");
    expect(refusalOf(several)).toBe("accepted");
    expect(refusalOf({ ...several, [ONE_COMPANY_RECEIPT_MEMBER]: true })).toContain("a one-company debate has no grader");
  });
});

describe("the estimate prices both: the one-company pricing and its attackers", () => {
  const GLM = "zai-org/GLM-5.3-Flash";
  const DS = "deepseek-ai/DeepSeek-V4.1-Flash";
  const DS17 = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  const HAIKU = "claude-haiku-5-5";
  const OUTPUT: PreviewCallOutputTokens = Object.freeze({ debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 });
  const ROLES: PreviewRoleModels = Object.freeze({ answerWriter: HAIKU, answerChecker: GLM, storyteller: HAIKU, storyChecker: GLM });
  const settings = Object.freeze({ roleModels: ROLES, roleProviderRefs: ["preview:claude-haiku-5-5", "preview:fixture-a"],
    storyRounds: 2, callOutputTokens: OUTPUT, maxCooldownHoldsPerRun: 2 });
  /** One company's panel: DeepSeek's two models, or Haiku alone. */
  const panelOf = (models: readonly string[]): readonly PreviewPanelMember[] =>
    Object.freeze(models.map((model_id, index) => Object.freeze({ provider_ref: `preview:m${index}`, model_id })));
  const sharesOf = (basis: Readonly<Record<string, unknown>>, panel: readonly PreviewPanelMember[]) => previewCallShares({
    ...settings, basis, panel, dearestFor: (models) => models[models.length - 1]! });

  it("the plan's attackers are priced on the company's own models, each model once; nothing else is added", () => {
    for (const models of [[DS, DS17], [HAIKU]]) {
      const panel = panelOf(models);
      for (const plan of ["free", "plus", "max"] as const) {
        const withAttackers = sharesOf(oneCompanyBasis(plan, models.length), panel);
        const without = sharesOf(oneCompanyBasis(plan, models.length, { result: false }), panel);
        // A share is `numerator / denominator` calls; the two debates' denominators differ, so both are read over their product.
        const both = withAttackers.denominator * without.denominator;
        const sum = (of: typeof withAttackers, type: string) => of.shares.filter((share) => share.type === type)
          .reduce((total, share) => total + share.numerator * (both / of.denominator), 0n);
        // One gate: each attacker is one call there, with its unbilled retry; a model never sits twice (`oneCompanyAttackerSeats`).
        const attacks = BigInt(Math.min(END_GAME_ATTACKERS_START[plan], models.length)) * both;
        expect(sum(withAttackers, "END_GAME_ATTACK"), `${models.join()} ${plan}`).toBe(attacks);
        expect(sum(without, "END_GAME_ATTACK")).toBe(0n);
        // Three checks beside three writes. The new kind of answer has one write and one repair, so there is room for the check by the
        // writer's own model when the other one's fails.
        expect(sum(withAttackers, "ANSWER_CHECKER"), `${models.join()} ${plan}`).toBeGreaterThanOrEqual(3n * both);
        expect(sum(withAttackers, "UNBILLED_RETRY") - sum(without, "UNBILLED_RETRY"), `${models.join()} ${plan}`).toBe(attacks);
        for (const type of new Set([...withAttackers.shares, ...without.shares].map((share) => share.type))) {
          if (type !== "END_GAME_ATTACK" && type !== "UNBILLED_RETRY") expect(sum(withAttackers, type), type).toBe(sum(without, type));
        }
        for (const share of withAttackers.shares.filter((one) => one.type !== "PROBE")) expect(models, `${share.model} ${share.type}`).toContain(share.model);
      }
    }
  });

  it("its gates are its own company's only, as without a result", () => {
    for (const models of [[DS, DS17], [HAIKU]]) {
      const panel = panelOf(models);
      const needs = (basis: Readonly<Record<string, unknown>>) => estimatePreviewGateNeeds({ ...settings, basis, panel })
        .map((need) => [need.gate, need.modelIds] as const);
      expect(needs(oneCompanyBasis("pro", models.length)), models.join()).toEqual(needs(oneCompanyBasis("pro", models.length, { result: false })));
      expect(needs(oneCompanyBasis("pro", models.length)).map(([gate]) => gate)).toEqual([models[0] === HAIKU ? "anthropic" : "deepinfra"]);
    }
  });
});
