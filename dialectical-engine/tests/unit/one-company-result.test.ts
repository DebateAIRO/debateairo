/**
 * Integration step 3 (the one-company work joined with intent first): a debate whose person asked for a thing (a result debate) and
 * whose AIs all come from one company. The result's testers are AIs of companies OTHER than the builder's, so such a debate has none, on
 * every plan: one definition, in the shape (`resolveDebateShapeV2` caps the plan's testers by the makers other than the writer's, 0 for
 * one company), held by the shape's check and the whole receipt's parser, read by the estimate and the runner from the receipt. The
 * result is still built, and repaired after the answer's check, as on Free. Nothing mints a one-company receipt yet (the ceiling passes
 * no `oneCompany`; the runner sets such a debate aside before any call: tests/integration/one-company-set-aside.test.ts), so each
 * receipt here is the minted several-company one rewritten as admission would write it for one company. Every value is made up.
 */
import { describe, expect, it } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis, receiptIsOneCompany } from "@debateai/budget";
import {
  DEBATE_SHAPE_PLAN_KEYS, DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION, RESULT_TESTERS_START, assertDebateShapeV2Input,
  computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeSiteCountsV2, debateShapeV2FormulaOf, engineSettingsOf,
  engineVersionPolicyStartValues, isShapeReceiptV2, lengthGuidancePolicyStartValues, resolveDebateShapeV2, resolveLengthGuidance,
  withResultPolicy, type DebateShapePlanKey, type DebateShapeV2Input
} from "@debateai/register";
import {
  estimatePreviewGateNeeds, previewCallShares, type PreviewCallOutputTokens, type PreviewPanelMember, type PreviewRoleModels
} from "../../apps/api/src/preview-budget-estimate.js";

const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
/** A settings version written by this release: its debate shape row carries the result policy (`resultTesters`). */
const POLICY = withResultPolicy(debateShapePolicyStartValues());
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

/** A path debate's receipt as admission mints it for `makers` companies (engine 2, length guidance), for `shapeV2`. */
function mintedBasis(shapeV2: DebateShapeV2Input, makers: number, plan: DebateShapePlanKey): Receipt {
  return computeStructuralCeilingBasis({ ...TERMS, panelSize: makers, depth: 1, shapeV2,
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan, answerLength: "standard" }),
    engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers, mapOpening: false }) }) as unknown as Receipt;
}
type Receipt = Readonly<Record<string, unknown>> & { shape: Record<string, unknown>; call_sites: Record<string, unknown> };
/**
 * The one-company receipt of `plan` for a panel of `members` AIs of one company, as admission would write it: the several-company receipt
 * of the same ask with no grader, no close-call extra, no grading leg, the result's testers as the one-company shape resolves them, and
 * the member. `testers` (default: the one-company shape's own, 0) rewrites the result's testers and its sites, to see what refuses.
 */
function oneCompanyResultBasis(plan: DebateShapePlanKey, members: number, options: Readonly<{ testers?: number; result?: boolean }> = {}): Receipt {
  const result = options.result ?? true;
  const one = resolveDebateShapeV2(POLICY, plan, askedOn(plan, result), 1, true);
  // The ceiling mints only a shape with a grader (it passes no `oneCompany`): mint the several-company shape of the same ask, then write
  // what one company changes.
  const makers = Math.max(2, members);
  const minted = mintedBasis(resolveDebateShapeV2(POLICY, plan, askedOn(plan, result), makers), makers, plan);
  const testers = options.testers ?? one.resultTesters;
  const sites = testers === undefined ? 0 : debateShapeSiteCountsV2({ ...one, resultTesters: testers }, 1).resultSites;
  const mintedSites = (minted.shape.result_sites as number | undefined) ?? 0;
  return {
    ...minted,
    panel_size: members,
    shape: { ...minted.shape, graders: 0, close_call_extra_graders: 0,
      ...(testers === undefined ? {} : { result_testers: testers, result_sites: sites }) },
    call_sites: { ...minted.call_sites, panel: 0, author: (minted.call_sites.author as number) - mintedSites + sites },
    [ONE_COMPANY_RECEIPT_MEMBER]: true
  };
}

describe("one definition: a one-company result debate has no tester, on every plan", () => {
  it("the shape: the plan's testers capped by the makers other than the writer's, 0 for one company; the result is still asked for", () => {
    for (const plan of DEBATE_SHAPE_PLAN_KEYS) {
      const one = resolveDebateShapeV2(POLICY, plan, askedOn(plan, true), 1, true);
      const several = resolveDebateShapeV2(POLICY, plan, askedOn(plan, true), 4);
      // Several companies: the plan's own testers (Free 0, Plus 2, Pro, Max and Premium 3).
      expect(several.resultTesters, plan).toBe(RESULT_TESTERS_START[plan]);
      // One company: the same sizes with no grader and no tester; it is still a result debate (its own formula, its build and the check's
      // repair: two result sites).
      expect(one, plan).toEqual({ ...several, graders: 0, closeCallExtraGraders: 0, resultTesters: 0 });
      expect(debateShapeV2FormulaOf(one), plan).toBe(DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION);
      expect(debateShapeSiteCountsV2(one, 1).resultSites, plan).toBe(2);
      // One model of the company, or two of it.
      expect(shapeRefusalOf(one, 1, true), plan).toBeNull();
      expect(shapeRefusalOf(one, 2, true), plan).toBeNull();
    }
  });

  it("the shape's check: one company with a tester is refused, however many AIs of that company sit on the panel", () => {
    const one = resolveDebateShapeV2(POLICY, "pro", askedOn("pro", true), 1, true);
    for (const testers of [1, 2, 3]) {
      for (const panel of [2, 3, 4]) {
        expect(shapeRefusalOf({ ...one, resultTesters: testers }, panel, true), `${testers} on ${panel}`).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
      }
    }
    expect(() => assertDebateShapeV2Input({ ...one, resultTesters: 1 }, 4, true)).toThrow("The debate shape's result testers does not fit");
    // Several companies keep their testers, up to the panel's other makers (today's rule).
    const several = resolveDebateShapeV2(POLICY, "pro", askedOn("pro", true), 4);
    expect(shapeRefusalOf(several, 4, false)).toBeNull();
    expect(shapeRefusalOf({ ...several, resultTesters: 3 }, 3, false)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
  });

  it("the receipt: a one-company result receipt parses under both features' rules, and keeps every member of each", () => {
    for (const plan of DEBATE_SHAPE_PLAN_KEYS) {
      for (const members of [1, 2]) {
        const receipt = oneCompanyResultBasis(plan, members);
        expect(refusalOf(receipt), `${plan} ${members}`).toBe("accepted");
        const parsed = parseCostEnvelopeBasis(receipt);
        // The result's formula and members (intent first) beside the one-company member and its zero graders (dev).
        expect(receipt.formula_version).toBe(DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION);
        expect(parsed.wire[ONE_COMPANY_RECEIPT_MEMBER]).toBe(true);
        expect(receiptIsOneCompany(parsed.wire)).toBe(true);
        expect(parsed.shapeV2).toEqual(resolveDebateShapeV2(POLICY, plan, askedOn(plan, true), 1, true));
        expect(parsed.shapeV2?.resultTesters).toBe(0);
        expect([receipt.shape.result_testers, receipt.shape.result_sites]).toEqual([0, 2]);
        // This release's own reader takes it as a path debate (the run read and the Answer read it so).
        expect(isShapeReceiptV2(receipt)).toBe(true);
      }
    }
  });

  it("the receipt: one company with a tester is refused, as is a tester's site billed without the tester", () => {
    for (const testers of [1, 3]) {
      expect(refusalOf(oneCompanyResultBasis("max", 2, { testers })), String(testers)).toContain("a one-company debate's result has no tester");
    }
    // The result's sites must still be the receipt's own testers' (the result's rule, unchanged by one company).
    const billedTester = oneCompanyResultBasis("max", 2);
    const wrong = { ...billedTester, shape: { ...billedTester.shape, result_sites: 4 },
      call_sites: { ...billedTester.call_sites, author: (billedTester.call_sites.author as number) + 2 } };
    expect(refusalOf(wrong)).toContain("disagree with its sizes");
    // Control: the several-company result receipt, as minted, keeps its testers and parses; with the member it is refused for its graders.
    const several = mintedBasis(resolveDebateShapeV2(POLICY, "max", askedOn("max", true), 4), 4, "max");
    expect(refusalOf(several)).toBe("accepted");
    expect(several.shape.result_testers).toBe(RESULT_TESTERS_START.max);
    expect(refusalOf({ ...several, [ONE_COMPANY_RECEIPT_MEMBER]: true })).toContain("a one-company debate has no grader");
  });
});

describe("the estimate prices both: the one-company pricing and the result's calls", () => {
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

  it("the result's build and its repair are priced on the company's own panel; no tester is priced; nothing else is added", () => {
    for (const models of [[DS, DS17], [HAIKU]]) {
      const panel = panelOf(models);
      const withResult = sharesOf(oneCompanyResultBasis("plus", models.length), panel);
      const without = sharesOf(oneCompanyResultBasis("plus", models.length, { result: false }), panel);
      const kinds = (shares: typeof withResult.shares) => [...new Set(shares.map((share) => `${share.model} ${share.type}`))].sort();
      const resultShares = withResult.shares.filter((share) => share.type.startsWith("RESULT_"));
      expect([...new Set(resultShares.map((share) => share.type))].sort(), models.join()).toEqual(["RESULT_BUILD", "RESULT_REPAIR"]);
      // Every call, the result's included, on the panel's own models only: never a fixed final seat of another company, never the
      // register's roles (dev's one-company pricing). (The health probes of the register's role refs are priced as dev prices them.)
      for (const share of withResult.shares.filter((one) => one.type !== "PROBE")) expect(models, `${share.model} ${share.type}`).toContain(share.model);
      // The build once and the check's repair once per call (no tester, so no repair after testers): the repair's share is the build's.
      const sum = (type: string) => resultShares.filter((share) => share.type === type).reduce((total, share) => total + share.numerator, 0n);
      expect(sum("RESULT_BUILD")).toBeGreaterThan(0n);
      expect(sum("RESULT_REPAIR")).toBe(sum("RESULT_BUILD"));
      // The same kinds of call on the same models as the debate without a result, plus the result's two (its retries ride as every
      // call's do, UNBILLED_RETRY on the same models).
      expect(kinds(withResult.shares)).toEqual([...kinds(without.shares), ...kinds(resultShares)].filter((one, at, all) => all.indexOf(one) === at).sort());
    }
  });

  it("its gates are its own company's only, as without a result", () => {
    for (const models of [[DS, DS17], [HAIKU]]) {
      const panel = panelOf(models);
      const needs = (basis: Readonly<Record<string, unknown>>) => estimatePreviewGateNeeds({ ...settings, basis, panel })
        .map((need) => [need.gate, need.modelIds] as const);
      expect(needs(oneCompanyResultBasis("pro", models.length)), models.join()).toEqual(needs(oneCompanyResultBasis("pro", models.length, { result: false })));
      expect(needs(oneCompanyResultBasis("pro", models.length)).map(([gate]) => gate)).toEqual([models[0] === HAIKU ? "anthropic" : "deepinfra"]);
    }
  });
});
