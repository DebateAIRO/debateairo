/**
 * The start-of-debate estimate prices a one-company path debate's receipt (the `one_company` member: no grader, no close-call
 * extra), as admission mints it when the person chose to start on one company. These cases pin what the estimate does:
 * - its grading share is 0, never a refusal, so an unfinished one-company debate among the held ones does not turn every new ask
 *   into "not available right now";
 * - its final calls (the main answer, every path's answer so far, the story) are priced on its own panel's members, never on the
 *   fixed final seats of other companies, nor on the register's roles: it needs only its own company's gates;
 * - a held debate that cannot be priced still refuses every ask (no per-debate catch), and a receipt with no grader WITHOUT the
 *   member never reaches the estimate as a priced debate: the parser refuses it, and so does the estimate.
 * - the runner's same-company backups are priced: any member but the writer and the checker may write as a backup (the main answer's,
 *   at most two, and each path's one), with no backup checker; its web part is planned and read by its own models only;
 * - it is admitted in the commonest outages (only Anthropic, only OpenAI up), and the needs name no gate of another company.
 * Every receipt without the member is priced as before (the other estimate suites, unchanged). Every value is made up.
 */
import { describe, expect, it, vi } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis } from "@debateai/budget";
import { PREVIEW_V2_FINAL_SEATS, type PreviewGateRemaining } from "@debateai/providers";
import {
  computeStructuralCeilingBasis, debateShapePolicyStartValues, engineSettingsOf, engineVersionPolicyStartValues,
  lengthGuidancePolicyStartValues, resolveDebateShapeV2, resolveLengthGuidance, webSitesOf, type WebSites
} from "@debateai/register";
import { admittedShapeV2Of, expectedCallsByRoleFromBasis } from "../../apps/api/src/ask-model-picker.js";
import {
  PreviewDailyLimitRefusal, PreviewGateUnavailableRefusal, assertPreviewBudgetAdmits, estimatePreviewGateNeeds,
  estimateUnfinishedRunHolds, previewCallShares, previewGateKeyOf, previewShapedGradingShare, previewStructureRepairShut,
  type PreviewBudgetGateSettings, type PreviewCallOutputTokens, type PreviewCallShare, type PreviewPanelMember,
  type PreviewRoleModels, type PreviewUnfinishedRun
} from "../../apps/api/src/preview-budget-estimate.js";

const GLM = "zai-org/GLM-5.3-Flash";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const DS = "deepseek-ai/DeepSeek-V4.1-Flash";
const DS17 = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const HAIKU = "claude-haiku-5-5";
const LUNA_NANO = "openai/gpt-6-luna";
const LUNA_OPENAI = "gpt-6-luna";
const OUTPUT: PreviewCallOutputTokens = Object.freeze({ debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 });
const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
const POLICY = debateShapePolicyStartValues();
const SETTINGS = Object.freeze({ depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const);
const STORY_ROUNDS = 2;
/** The register's roles sit on the fixed seats' companies (Haiku, GLM): a one-company debate of another company asks neither. */
const ROLES: PreviewRoleModels = Object.freeze({ answerWriter: HAIKU, answerChecker: GLM, storyteller: HAIKU, storyChecker: GLM });
const panelOf = (models: readonly string[]): readonly PreviewPanelMember[] =>
  Object.freeze(models.map((model_id, index) => Object.freeze({ provider_ref: `preview:m${index}`, model_id })));
/** A several-company panel: three DeepInfra makers and Haiku, alone on the Anthropic gate. */
const SEVERAL = panelOf([GLM, MIMO, DS17, HAIKU]);

/** A path debate's receipt as admission mints it for several companies: engine 2, length guidance. */
function severalBasis(makers: number, plan: "free" | "plus" = "plus"): Readonly<Record<string, unknown>> {
  const shapeV2 = resolveDebateShapeV2(POLICY, plan, { ...SETTINGS, paths: 5, pathsSource: "MENU" }, makers);
  return computeStructuralCeilingBasis({ ...TERMS, panelSize: makers, depth: 1, shapeV2,
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan, answerLength: "standard" }),
    engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers, mapOpening: false }) }) as Readonly<Record<string, unknown>>;
}
type Receipt = Readonly<Record<string, unknown>> & { shape: Record<string, unknown>; call_sites: Record<string, unknown> };
/**
 * A one-company receipt for a panel of `members` AIs, minted as admission mints it (`computeStructuralCeilingBasis` with `oneCompany`:
 * the one-company shape, no grader, no close-call extra, no grading leg, engine 2 at one maker, the member last); with `member: false`,
 * the same receipt WITHOUT the member, which the parser refuses. `web`: the web part, as a paid path debate with web search has it.
 */
function oneCompanyBasis(members: number, options: Readonly<{ member?: boolean; plan?: "free" | "plus"; web?: WebSites }> = {}): Receipt {
  const plan = options.plan ?? "plus";
  const shapeV2 = resolveDebateShapeV2(POLICY, plan, { ...SETTINGS, paths: 5, pathsSource: "MENU" }, 1, true);
  const minted = computeStructuralCeilingBasis({ ...TERMS, panelSize: members, depth: 1, shapeV2, oneCompany: true,
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan, answerLength: "standard" }),
    engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers: 1, mapOpening: false }),
    ...(options.web === undefined ? {} : { web: options.web }) }) as unknown as Receipt;
  if (options.member !== false) return minted;
  const { [ONE_COMPANY_RECEIPT_MEMBER]: _member, ...without } = minted;
  return without as Receipt;
}
const settings = Object.freeze({ roleModels: ROLES, roleProviderRefs: ["preview:claude-haiku-5-5", "preview:fixture-a"],
  storyRounds: STORY_ROUNDS, callOutputTokens: OUTPUT, maxCooldownHoldsPerRun: 2 });
const needsOf = (basis: Readonly<Record<string, unknown>>, panel: readonly PreviewPanelMember[], rotated = false) =>
  estimatePreviewGateNeeds({ ...settings, basis, panel, ...(rotated ? { rotated: true } : {}) });
const sharesOf = (basis: Readonly<Record<string, unknown>>, panel: readonly PreviewPanelMember[]) => previewCallShares({
  ...settings, basis, panel, dearestFor: (models) => models[models.length - 1]! });
const FINAL_TYPES: readonly PreviewCallShare["type"][] = ["ANSWER_WRITER", "ANSWER_CHECKER", "PATH_OUTCOME_WRITER", "PATH_OUTCOME_CHECKER",
  "STORYTELLER", "STORYTELLER_RETRY", "STORY_CHECKER", "STORY_CHECKER_RETRY"];

describe("the receipts these cases use", () => {
  it("the one-company receipt parses, has no grader and bills no grading site; it still bills its reviews", () => {
    for (const members of [1, 2]) {
      const basis = oneCompanyBasis(members);
      expect(() => parseCostEnvelopeBasis(basis)).not.toThrow();
      expect(admittedShapeV2Of(basis)!.shape).toMatchObject({ graders: 0, closeCallExtraGraders: 0 });
      const roles = expectedCallsByRoleFromBasis(basis);
      // JUDGE holds only engine 2's comparing judges: the receipt has no grading site.
      expect(roles.JUDGE).toBe((basis.engine as { sites: { comparing_judges: number } }).sites.comparing_judges);
      expect(roles.REVIEWER).toBeGreaterThan(0);
    }
  });

  it("the same receipt without the member cannot be built: the parser refuses a path debate with no grader", () => {
    expect(() => parseCostEnvelopeBasis(oneCompanyBasis(2, { member: false }))).toThrow(/a debate of several companies has one grader at least/u);
  });
});

describe("the grading share of a one-company debate", () => {
  it("is 0 with the member and no grader, for any gate size", () => {
    for (const gateMembers of [1, 2, 5]) {
      expect(previewShapedGradingShare({ gateMembers, graders: 0, closeCallExtraGraders: 0, oneCompany: true }))
        .toEqual({ numerator: 0n, denominator: 1n });
    }
  });

  it("no grader without the member, a grader with it, or no gate member: refused, as before", () => {
    expect(() => previewShapedGradingShare({ gateMembers: 2, graders: 0, closeCallExtraGraders: 0 })).toThrow("PREVIEW_SHAPED_GRADING_SHARE_INVALID");
    expect(() => previewShapedGradingShare({ gateMembers: 2, graders: 0, closeCallExtraGraders: 0, oneCompany: false }))
      .toThrow("PREVIEW_SHAPED_GRADING_SHARE_INVALID");
    expect(() => previewShapedGradingShare({ gateMembers: 2, graders: 1, closeCallExtraGraders: 0, oneCompany: true }))
      .toThrow("PREVIEW_SHAPED_GRADING_SHARE_INVALID");
    expect(() => previewShapedGradingShare({ gateMembers: 2, graders: 0, closeCallExtraGraders: 1, oneCompany: true }))
      .toThrow("PREVIEW_SHAPED_GRADING_SHARE_INVALID");
    expect(() => previewShapedGradingShare({ gateMembers: 0, graders: 0, closeCallExtraGraders: 0, oneCompany: true }))
      .toThrow("PREVIEW_SHAPED_GRADING_SHARE_INVALID");
    // A several-company receipt keeps its share exactly.
    expect(previewShapedGradingShare({ gateMembers: 1, graders: 3, closeCallExtraGraders: 0 })).toEqual({ numerator: 1n, denominator: 3n });
  });
});

describe("a one-company debate is priced on its own company's gates only", () => {
  it("two DeepSeek models: only the DeepInfra gate, its own models listed, a finite positive price", () => {
    const panel = panelOf([DS, DS17]);
    const needs = needsOf(oneCompanyBasis(2), panel);
    expect(needs.map((need) => need.gate)).toEqual(["deepinfra"]);
    expect(needs[0]!.modelIds).toEqual([DS, DS17]);
    expect(needs[0]!.callsNanoUsd).toBeGreaterThan(0n);
    expect(needs[0]!.expectedCalls).toBeGreaterThan(0);
    expect(Number.isFinite(needs[0]!.callsWithMargin)).toBe(true);
    // The same panel on the same receipt without the member would be several companies: it is priced on the fixed seats.
    const several = needsOf(severalBasis(2), panel);
    expect(several.map((need) => need.gate)).toEqual(["deepinfra", "anthropic"]);
  });

  it("Haiku alone: only the Anthropic gate; GLM, the fixed checker, is on no gate's list", () => {
    const needs = needsOf(oneCompanyBasis(1), panelOf([HAIKU]));
    expect(needs.map((need) => need.gate)).toEqual(["anthropic"]);
    expect(needs[0]!.modelIds).toEqual([HAIKU]);
    expect(needs[0]!.callsNanoUsd).toBeGreaterThan(0n);
  });

  it("one company served through two gates: exactly those two gates", () => {
    const panel = panelOf([LUNA_NANO, LUNA_OPENAI]);
    const gates = panel.map((member) => previewGateKeyOf(member.model_id)!);
    expect(new Set(gates).size).toBe(2);
    const needs = needsOf(oneCompanyBasis(2), panel);
    expect(needs.map((need) => need.gate).sort()).toEqual([...gates].sort());
    for (const need of needs) expect(need.callsNanoUsd).toBeGreaterThan(0n);
  });

  it("rotated or not, and held while debating or while writing its story: the same gates", () => {
    const panel = panelOf([DS, DS17]);
    expect(needsOf(oneCompanyBasis(2), panel, true).map((need) => need.gate)).toEqual(["deepinfra"]);
    for (const phase of ["DEBATE", "STORY"] as const) {
      for (const rotated of [false, true]) {
        const held = estimateUnfinishedRunHolds({ basis: oneCompanyBasis(2), panel, phase, registerVersion: 31, rotated }, settings);
        expect(held.map((need) => need.gate), `${phase} ${String(rotated)}`).toEqual(["deepinfra"]);
        expect(held[0]!.callsNanoUsd).toBeGreaterThan(0n);
      }
    }
  });

  it("every final call is on the panel's own members, and no share is a grading share", () => {
    const panel = panelOf([DS, DS17]);
    const { shares } = sharesOf(oneCompanyBasis(2), panel);
    const finals = shares.filter((share) => FINAL_TYPES.includes(share.type));
    expect(new Set(finals.map((share) => share.type))).toEqual(new Set(FINAL_TYPES));
    // Only the register's off-panel roles' health checks name another company's model, and those add no gate (see above).
    for (const share of shares.filter((candidate) => candidate.type !== "PROBE")) expect([DS, DS17], share.type).toContain(share.model);
    expect(shares.filter((share) => share.model === PREVIEW_V2_FINAL_SEATS.writer || share.model === PREVIEW_V2_FINAL_SEATS.checker)
      .map((share) => share.type)).toEqual(["PROBE", "PROBE"]);
  });

  it("the debate calls are the authored sites and the reviews by the rule every path debate has, with no grading leg", () => {
    const debateOf = (shares: readonly PreviewCallShare[]) =>
      shares.filter((share) => share.type === "DEBATE").reduce((sum, share) => sum + share.numerator, 0n);
    const engineOf = (basis: Readonly<Record<string, unknown>>) =>
      (basis.engine as { sites: { comparing_judges: number; investigations: number; answer_check: number } }).sites;
    // Two DeepSeek models, one gate of two members: every authored site, every review the receipt bills, engine 2's comparing
    // judges (at most one per member), investigations and check, all in full; no grading site.
    const two = oneCompanyBasis(2);
    const twoRoles = expectedCallsByRoleFromBasis(two);
    const twoShares = sharesOf(two, panelOf([DS, DS17]));
    expect(debateOf(twoShares.shares)).toBe(BigInt(twoRoles.POSITION + twoRoles.SUPPORT_ATTACK + twoRoles.REVIEWER
      + Math.min(2, engineOf(two).comparing_judges)) * twoShares.denominator);
    // Haiku alone, one gate of one member: the same, but a member never reviews its own company's nodes, so no review (the rule
    // every debate's reviews are priced by, unchanged).
    const one = oneCompanyBasis(1);
    const oneRoles = expectedCallsByRoleFromBasis(one);
    const oneShares = sharesOf(one, panelOf([HAIKU]));
    expect(debateOf(oneShares.shares)).toBe(BigInt(oneRoles.POSITION + oneRoles.SUPPORT_ATTACK
      + Math.min(1, engineOf(one).comparing_judges) + engineOf(one).investigations) * oneShares.denominator);
  });
});

describe("admission with an unfinished one-company debate among the held ones", () => {
  const remaining = (remainingNanoUsd: bigint): PreviewGateRemaining => Object.freeze({ state: "active", windowOpen: true, remainingNanoUsd,
    remainingCalls: 10_000_000, maxConcurrentCalls: 0, largestReservationNanoUsd: 0n, enabledModels: [GLM, MIMO, DS, DS17, HAIKU] });
  const gate = (unfinished: readonly PreviewUnfinishedRun[], money = 10n ** 15n): PreviewBudgetGateSettings => Object.freeze({
    remaining: { deepinfra: async () => remaining(money), anthropic: async () => remaining(money) }, ...settings, askProbeModelIds: [],
    readUnfinishedRuns: async () => unfinished,
    termsForVersion: async () => Object.freeze({ ...settings })
  });
  const held = (basis: Readonly<Record<string, unknown>>, phase: "DEBATE" | "STORY" = "DEBATE"): PreviewUnfinishedRun =>
    Object.freeze({ basis, panel: panelOf([DS, DS17]), phase, registerVersion: 31 });
  const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      return await run();
    } finally {
      quiet.mockRestore();
    }
  };

  it("a new several-company ask is admitted, whether the held debate is debating or writing its story", async () => {
    for (const phase of ["DEBATE", "STORY"] as const) {
      await expect(assertPreviewBudgetAdmits(gate([held(oneCompanyBasis(2), phase)]), { basis: severalBasis(4), panel: SEVERAL }),
        phase).resolves.toBeUndefined();
    }
  });

  it("the held one-company debate holds money on its own gate: a gate too short for both refuses with the daily limit", async () => {
    const run = held(oneCompanyBasis(2));
    const oneOwn = estimateUnfinishedRunHolds(run, settings)[0]!.callsNanoUsd;
    const newNeed = needsOf(severalBasis(4), SEVERAL).find((need) => need.gate === "deepinfra")!.callsNanoUsd;
    // Enough for the new debate alone, not for it and the held one: the held one is counted, so the ask is refused for money.
    const error = await quietly(() => assertPreviewBudgetAdmits(gate([run], newNeed + oneOwn - 1n), { basis: severalBasis(4), panel: SEVERAL })
      .then(() => null, (refusal: unknown) => refusal));
    expect(error).toBeInstanceOf(PreviewDailyLimitRefusal);
    expect((error as Error).message).toContain(`${String(oneOwn)} held by unfinished debates`);
  });

  it("a held debate that cannot be priced still refuses every ask: a path receipt with no grader and no member", async () => {
    const error = await quietly(() => assertPreviewBudgetAdmits(gate([held(oneCompanyBasis(2, { member: false }))]),
      { basis: severalBasis(4), panel: SEVERAL }).then(() => null, (refusal: unknown) => refusal));
    expect(error).toBeInstanceOf(PreviewGateUnavailableRefusal);
    // The estimate itself never prices one: it refuses before any share.
    expect(() => estimateUnfinishedRunHolds(held(oneCompanyBasis(2, { member: false })), settings)).toThrow(/one grader at least/u);
  });
});

describe("the structure-repair check reads the same seats", () => {
  it("a one-company debate with no seat on the repair model's shut gate goes without repairs; the same panel of several companies does not", async () => {
    const shut: PreviewBudgetGateSettings = Object.freeze({ remaining: {}, ...settings, askProbeModelIds: [], structureRepairModel: HAIKU,
      readUnfinishedRuns: async () => [], termsForVersion: async () => Object.freeze({ ...settings }) });
    const panel = panelOf([DS, DS17]);
    await expect(previewStructureRepairShut(shut, { basis: oneCompanyBasis(2), panel, rotated: false })).resolves.toBe(true);
    // Several companies: the register's roles and the fixed writer seat are on the repair model's gate.
    await expect(previewStructureRepairShut(shut, { basis: severalBasis(2), panel, rotated: false })).resolves.toBe(false);
  });
});

describe("the runner's same-company backups are priced, by members", () => {
  /** Calls of one kind, per gate, in whole calls (PER_STEP: one call per site, so a share's numerator over the denominator). */
  const callsOf = (members: readonly string[], type: PreviewCallShare["type"]) => {
    const { denominator, shares } = sharesOf(oneCompanyBasis(members.length), panelOf(members));
    return shares.filter((share) => share.type === type).reduce((sum, share) => sum + share.numerator, 0n) / denominator;
  };
  const sites = (members: number) => {
    const roles = expectedCallsByRoleFromBasis(oneCompanyBasis(members));
    const outcomes = (admittedShapeV2Of(oneCompanyBasis(members))!.counts.pathOutcomeSites) / 2;
    return { rounds: BigInt(roles.ANSWER_WRITER), checks: BigInt(roles.ANSWER_CHECKER), outcomes: BigInt(outcomes) };
  };

  it("one model, and two models: the writer and the checker are all there is, so no backup is priced", () => {
    for (const members of [[HAIKU], [DS, DS17]]) {
      const { rounds, checks, outcomes } = sites(members.length);
      expect(callsOf(members, "ANSWER_WRITER"), members.join()).toBe(rounds);
      expect(callsOf(members, "ANSWER_CHECKER"), members.join()).toBe(checks);
      expect(callsOf(members, "PATH_OUTCOME_WRITER"), members.join()).toBe(outcomes);
    }
  });

  it("three members: one backup writer of the main answer (its loop, checked by the checker) and of each path; no backup checker", () => {
    const members = [DS, DS17, DS17];
    const { rounds, checks, outcomes } = sites(3);
    expect(callsOf(members, "ANSWER_WRITER")).toBe(rounds + rounds);
    expect(callsOf(members, "ANSWER_CHECKER")).toBe(checks + rounds);
    expect(callsOf(members, "PATH_OUTCOME_WRITER")).toBe(outcomes + outcomes);
  });

  it("four members: two backup writers of the main answer (one failed first write and a whole loop), as the runner allows at most", () => {
    const members = [DS, DS17, DS, DS17];
    const { rounds, checks } = sites(4);
    expect(callsOf(members, "ANSWER_WRITER")).toBe(rounds + 1n + rounds);
    expect(callsOf(members, "ANSWER_CHECKER")).toBe(checks + rounds);
  });

  it("one company on two gates (OpenAI): each gate carries the backups its own members could make", () => {
    const members = [LUNA_NANO, LUNA_OPENAI, LUNA_NANO];
    const { denominator, shares } = sharesOf(oneCompanyBasis(3), panelOf(members));
    const writersOn = (gate: string) => shares.filter((share) => share.type === "ANSWER_WRITER" && previewGateKeyOf(share.model) === gate)
      .reduce((sum, share) => sum + share.numerator, 0n) / denominator;
    const { rounds } = sites(3);
    // Each gate: its main writes (the writer may sit on either) and one backup loop.
    expect(writersOn("nanogpt")).toBe(rounds + rounds);
    expect(writersOn("openai")).toBe(rounds + rounds);
  });
});

describe("a one-company debate's web part is planned and read by its own models only", () => {
  const web = webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 5, origin: "START" });
  const needsWith = (members: readonly string[], withWeb: boolean) =>
    needsOf(oneCompanyBasis(members.length, withWeb ? { web } : {}), panelOf(members));

  it("Haiku alone with web on: only the Anthropic gate; no DeepInfra web backup and no web-only need of another company", () => {
    const needs = needsWith([HAIKU], true);
    expect(needs.map((need) => need.gate)).toEqual(["anthropic"]);
    expect(needs.some((need) => need.webOnly === true)).toBe(false);
    expect(needs[0]!.callsNanoUsd).toBeGreaterThan(needsWith([HAIKU], false)[0]!.callsNanoUsd);
  });

  it("two DeepSeek models with web on: only the DeepInfra gate, each planner and reader-1 call counted twice (the backup)", () => {
    const one = needsWith([DS17], true)[0]!;
    const two = needsWith([DS, DS17], true)[0]!;
    const oneOff = needsWith([DS17], false)[0]!;
    const twoOff = needsWith([DS, DS17], false)[0]!;
    expect(needsWith([DS, DS17], true).map((need) => need.gate)).toEqual(["deepinfra"]);
    // The web part's own calls: twice as many with a backup model as with one model.
    const webCalls = (on: typeof one, off: typeof one) => on.expectedCalls - off.expectedCalls;
    expect(webCalls(two, twoOff)).toBeGreaterThan(webCalls(one, oneOff));
  });

  it("the same web part on a several-company debate of Haiku and MiMo still needs both gates, DeepInfra carrying the web backups", () => {
    const shapeV2 = resolveDebateShapeV2(POLICY, "plus", { ...SETTINGS, paths: 5, pathsSource: "MENU" }, 2);
    const basis = computeStructuralCeilingBasis({ ...TERMS, panelSize: 2, depth: 1, shapeV2, web,
      length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: "plus", answerLength: "standard" }),
      engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers: 2, mapOpening: false }) }) as Readonly<Record<string, unknown>>;
    const withWeb = needsOf(basis, panelOf([HAIKU, MIMO]));
    const without = needsOf(severalBasis(2), panelOf([HAIKU, MIMO]));
    const deepinfra = (needs: typeof withWeb) => needs.find((need) => need.gate === "deepinfra")!.callsNanoUsd;
    // Readers 2 and 3 and reader 1's backups are counted on DeepInfra for several companies, so its web share is larger there.
    expect(deepinfra(withWeb) - deepinfra(without)).toBeGreaterThan(0n);
  });
});

describe("a one-company debate is admitted in the commonest outages, needing no other company's gate", () => {
  const up = (enabledModels: readonly string[]): PreviewGateRemaining => Object.freeze({ state: "active", windowOpen: true,
    remainingNanoUsd: 10n ** 15n, remainingCalls: 10_000_000, maxConcurrentCalls: 0, largestReservationNanoUsd: 0n, enabledModels: [...enabledModels] });
  const down = async (): Promise<PreviewGateRemaining> => { throw new Error("unreachable"); };
  const gateWith = (remaining: PreviewBudgetGateSettings["remaining"]): PreviewBudgetGateSettings => Object.freeze({
    remaining, ...settings, askProbeModelIds: [], structureRepairModel: HAIKU, readUnfinishedRuns: async () => [],
    termsForVersion: async () => Object.freeze({ ...settings }) });
  const web = webSitesOf({ kind: "PATHS", depth: "QUICK", paths: 5, origin: "START" });
  const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try { return await run(); } finally { quiet.mockRestore(); }
  };

  it("only Anthropic up: Haiku alone, web on, admitted; its needs name the Anthropic gate only", async () => {
    const basis = { ...oneCompanyBasis(1, { web }), no_structure_repair: true };
    const gate = gateWith({ anthropic: async () => up([HAIKU]), deepinfra: down, openai: down, nanogpt: down });
    await expect(quietly(() => assertPreviewBudgetAdmits(gate, { basis, panel: panelOf([HAIKU]) }))).resolves.toBeUndefined();
    expect(needsOf(basis, panelOf([HAIKU])).map((need) => need.gate)).toEqual(["anthropic"]);
  });

  it("only OpenAI up: Luna through its two gates, web on, admitted; its needs name those two gates only", async () => {
    const panel = panelOf([LUNA_NANO, LUNA_OPENAI]);
    const basis = { ...oneCompanyBasis(2, { web }), no_structure_repair: true };
    const gate = gateWith({ nanogpt: async () => up([LUNA_NANO]), openai: async () => up([LUNA_OPENAI]), anthropic: down, deepinfra: down });
    await expect(quietly(() => assertPreviewBudgetAdmits(gate, { basis, panel }))).resolves.toBeUndefined();
    expect(needsOf(basis, panel).map((need) => need.gate).sort()).toEqual(["nanogpt", "openai"]);
  });

  it("only DeepInfra up: two DeepSeek models (one company), web on, admitted; the DeepInfra gate only", async () => {
    const panel = panelOf([DS, DS17]);
    const basis = { ...oneCompanyBasis(2, { web }), no_structure_repair: true };
    const gate = gateWith({ deepinfra: async () => up([DS, DS17]), anthropic: down, openai: down, nanogpt: down });
    await expect(quietly(() => assertPreviewBudgetAdmits(gate, { basis, panel }))).resolves.toBeUndefined();
    expect(needsOf(basis, panel).map((need) => need.gate)).toEqual(["deepinfra"]);
  });

  it("the same receipt without the member's sign of one company is refused there: Anthropic down and the fixed writer on it", async () => {
    const panel = panelOf([DS17, GLM]);
    const several = needsOf(severalBasis(2), panel);
    expect(several.map((need) => need.gate)).toContain("anthropic");
    const gate = gateWith({ deepinfra: async () => up([DS17, GLM]), anthropic: down });
    await expect(quietly(() => assertPreviewBudgetAdmits(gate, { basis: severalBasis(2), panel }))).rejects.toBeInstanceOf(PreviewGateUnavailableRefusal);
  });
});
