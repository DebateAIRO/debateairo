/**
 * The two retired debate steps (the composer and the conformance check) keep no setting that anything reads. Every
 * figure that used to be worked out with them is worked out from the bounds the live calls really run under, and each
 * figure is the same as before, computed here by the real readers and functions:
 *  - the attempt ceiling: the answer leg's attempts come from the answer writer's and checker's own bounds; the receipts
 *    of several debate shapes are byte for byte the receipts minted when the retired steps' bounds were read;
 *  - the claim time: the runner's claim gate covers the judge's, the writer's and the checker's deadlines, and the
 *    smallest claim it accepts is the same, off the live site (1,740,000 ms plus the margin) and on it (4,980,000 ms plus
 *    the margin);
 *  - the estimate: every debate call is priced at 8,192 output tokens on the live site, as before;
 *  - check-version's list of call bounds and the practice's writer and checker bounds name no retired step.
 * The sealed row `acceptanceOrganCostBounds` now holds the judge's bound alone; every reader takes both its forms (the
 * older one with the two retired members, never read) and gives the same figures from each, and refuses, by a typed
 * code, a row with one retired member and not the other. A version in the older form loads through the runner's own
 * per-version loader, so a late story or report pinned to an old version is refused for its real reason (the engine
 * seal), typed, and falls back to today's settings. The publish kits accept a base in the older form and write the new.
 * The runner's settings file no longer carries the two retired steps' six limit lines: they are no keys of its shape.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { settingsRefusalCode } from "@debateai/db";
import {
  callTokenCeilingsFromValues,
  canonicalRegisterJson,
  computeRegisterSnapshotSha256,
  computeStructuralCeilingBasis,
  debateShapePolicyStartValues,
  engineVersionPolicyRow,
  engineVersionPolicyStartValues,
  INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW,
  judgeTokenCeilingFromValue,
  lengthGuidancePolicyRow,
  lengthGuidancePolicyStartValues,
  loadBootstrapRegister,
  ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED,
  parseCanonicalRegisterJson,
  readCallTokenCeilings,
  readEnvelopeFormulaInputs,
  readJudgeTokenCeiling,
  readStructuralCeilingPolicyInputs,
  resolveDebateShape,
  resolveDebateShapeV2,
  STAFF_ACCESS_POLICY_REGISTER_ROW
} from "@debateai/register";
import {
  parsePreviewProviderTestConfig,
  parseProviderDiscoveryTargets,
  PREVIEW_REVIEWED_PROVIDER_REFS,
  previewModelRow,
  previewTargetJsonRow
} from "@debateai/providers";
import { buildPreviewSourceRowsV2, composePreviewSnapshotV2 } from "../../deploy/preview-auth-dev/v1/publish-register-v2.js";
import { buildPreviewSourceRowsV3, composePreviewSnapshotV3 } from "../../deploy/preview-auth-dev/v1/publish-register-v3.js";
import { DEVELOPMENT_ORGAN_COST_BOUNDS } from "../../apps/runner/src/dev-deployment-register.js";
import { loadRunnerVersionSettings, runVersionMapper, type RunnerSiteContext, type RunnerVersionReaders } from "../../apps/runner/src/run-settings.js";
import { TEST_OWNER_LIMIT_ROWS } from "../support/hostedRegisterRows.js";
import { parseRunnerEnvironment, RUNNER_ENVIRONMENT_KEYS } from "../../packages/register/src/runtime-environment.js";
import { validRunnerEnvironmentFixture } from "../support/apiEnvironmentFixture.js";
import { previewCallOutputTokens, readPreviewBudgetGateSettings } from "../../apps/api/src/preview-budget-estimate.js";
import { readDevelopmentRunnerPolicy } from "../../apps/runner/src/dev-runner-policy.js";
import { developmentRunnerClaimMs } from "../../apps/runner/src/dev-runner-process.js";
import { assertRunnerSettingsGates } from "../../apps/runner/src/index.js";
import { runnerSettingsOfVersion } from "../../apps/runner/src/run-debate-members.js";
import { readRunnerCallBounds } from "../../apps/runner/src/settings-check.js";
import { previewRunnerPolicy } from "../../packages/providers/src/preview-test.js";
import { practiceRunnerPolicy } from "../../tools/preview-practice/practice-formats.js";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const runtime = { nodeVersion: "v26.8.2", pnpmVersion: "11.20.0", sourceRevision: "a".repeat(40), sourceTree: "b".repeat(40),
  operatorSha256: "c".repeat(64), observedAt: "2026-12-15T12:00:00.000Z" };

/** The value every settings version published so far holds: the judge's bound and the two retired steps' bounds. */
const OLD_FORM = Object.freeze({ kind: "ACCEPTANCE_ORGAN_COST_BOUNDS", organs: {
  COMPOSER: { deadlineMs: 60000, maxAttempts: 3, tokenCeiling: 2048 },
  CONFORMANCE: { deadlineMs: 60000, maxAttempts: 3, tokenCeiling: 2048 },
  JUDGE: { deadlineMs: 180000, maxAttempts: 3, tokenCeiling: 2048 } } });
/** The value this code publishes: the judge's bound alone. */
const NEW_FORM = Object.freeze({ kind: "ACCEPTANCE_ORGAN_COST_BOUNDS", organs: {
  JUDGE: { deadlineMs: 180000, maxAttempts: 3, tokenCeiling: 2048 } } });
const FORMS = Object.freeze([["the older form", OLD_FORM], ["the new form", NEW_FORM]] as const);
/** The canonical texts of the two forms, as a sealed version stores them. */
const OLD_FORM_TEXT = "{\"kind\":\"ACCEPTANCE_ORGAN_COST_BOUNDS\",\"organs\":{\"COMPOSER\":{\"deadlineMs\":60000,\"maxAttempts\":3,\"tokenCeiling\":2048},"
  + "\"CONFORMANCE\":{\"deadlineMs\":60000,\"maxAttempts\":3,\"tokenCeiling\":2048},\"JUDGE\":{\"deadlineMs\":180000,\"maxAttempts\":3,\"tokenCeiling\":2048}}}";
const NEW_FORM_TEXT = "{\"kind\":\"ACCEPTANCE_ORGAN_COST_BOUNDS\",\"organs\":{\"JUDGE\":{\"deadlineMs\":180000,\"maxAttempts\":3,\"tokenCeiling\":2048}}}";
/** The engine seal of the release before this one: every version it published carries it (read on the live site). */
const EARLIER_ENGINE_SEAL = "18292cc89b1821554c8b8b0db97428caf3391c8f5f9f7b4de8fe713470916348";

type Rows = Map<string, { value_json: unknown; source_ref: string }>;
/**
 * The rows a new settings version of the preview is built from (the publish kit's own rows), by key; with `engine`,
 * the engine row and the length row it needs, as the live site's versions hold them.
 */
async function codeRows(engine = false): Promise<Rows> {
  const build = buildPreviewSourceRowsV2 as (...args: unknown[]) => ReturnType<typeof buildPreviewSourceRowsV2>;
  const rows = await build(await loadBootstrapRegister(), runtime,
    ...(engine ? [undefined, undefined, null, null, null, lengthGuidancePolicyStartValues(), engineVersionPolicyStartValues()] : []));
  return new Map(rows.map((row) => [row.rowKey, { value_json: JSON.parse(row.valueJsonText) as unknown, source_ref: row.sourceRef }]));
}
/** One version's rows: the code's rows with the changes given (undefined removes a row). */
async function versionRows(changes: Readonly<Record<string, unknown>> = {}, engine = false): Promise<Rows> {
  const rows = await codeRows(engine);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) rows.delete(key);
    else rows.set(key, { value_json: value, source_ref: rows.get(key)!.source_ref });
  }
  return rows;
}
/** A stand-in register holding the versions given, answering each read by its version ($1) and row keys. */
function poolOf(versions: ReadonlyMap<number, Rows>): Pool {
  return { query: async (sql: string, params: readonly unknown[] = []) => {
    if (!sql.includes("register.register_row")) throw new Error(`unexpected query: ${sql}`);
    const rows = versions.get(Number(params[0])) ?? new Map();
    const literal = /row_key\s*=\s*'([A-Za-z]+)'/u.exec(sql)?.[1];
    const keys = literal !== undefined ? [literal] : Array.isArray(params[1]) ? params[1] as string[] : [params[1] as string];
    return { rows: keys.filter((key) => rows.has(key)).map((key) => ({ row_key: key, ...rows.get(key)! })) };
  } } as unknown as Pool;
}
/** A stand-in register holding one version, number 1. */
async function registerPool(changes: Readonly<Record<string, unknown>> = {}): Promise<Pool> {
  return poolOf(new Map([[1, await versionRows(changes)]]));
}

const S = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const;
const POLICY = debateShapePolicyStartValues();
/**
 * Debate shapes and the receipts minted for them while the answer leg's attempts were read from the retired steps'
 * bounds (the max of the two, 3): the attempt ceiling, the answer's held-back attempts and the sha256 of the receipt.
 */
const SHAPES = Object.freeze([
  { name: "three AIs, depth 1", input: { panelSize: 3, depth: 1 }, max: 228, reserve: 18,
    receipt: "ffc23880f000e610fbe38f8633530aad1458824e3affae47d2ad71e2f01ec33f" },
  { name: "three AIs, depth 1, one backup", input: { panelSize: 3, depth: 1, backupSequencesProvisioned: 1 as const }, max: 408,
    reserve: 36, receipt: "451c9bf900152a810c915d4215613397ffad5ae815602a3065fd1a7fdb60a6f8" },
  { name: "two AIs, depth 2", input: { panelSize: 2, depth: 2 }, max: 194, reserve: 18,
    receipt: "8e161a02d9b16bad8389f7f21f6cc25de6e7c7b67d986715b077bae49ae475dc" },
  { name: "one AI, depth 1", input: { panelSize: 1, depth: 1 }, max: 22, reserve: 18,
    receipt: "4c93ebbdac063c0f41a1fcc58773591af92a80757d48b00ba9d0023a78adb9e0" },
  { name: "four AIs, depth 3, one backup", input: { panelSize: 4, depth: 3, backupSequencesProvisioned: 1 as const }, max: 2304,
    reserve: 36, receipt: "0125df5430e339af635195e0b271646d226ad17bcd4321644a71599c954b0712" },
  { name: "shaped (v1), five AIs, depth 3, one backup", input: { panelSize: 5, depth: 3, backupSequencesProvisioned: 1 as const,
    shape: resolveDebateShape({ policy: POLICY, plan: "pro", makers: 5,
      settings: { depthMode: "fixed", scrutiny: "deep", answerLength: "detailed" } })! }, max: 4385, reserve: 36,
  receipt: "cddbc625f01d6676fa0d141a11201e671425cc528da0d6c82fe33583668f9bbf" },
  { name: "a path debate (shape v2), four AIs", input: { panelSize: 4, depth: 1,
    shapeV2: resolveDebateShapeV2(POLICY, "plus", { ...S, paths: 5, pathsSource: "MENU" }, 4) }, max: 531, reserve: 18,
  receipt: "ac2ea82617614275c0262e8b4ec206b01cb4818ca386e409041a558893aaae98" }
]);

/** The ceiling terms one version gives, read by the same two readers admission uses. */
async function ceilingTerms(pool: Pool) {
  const structural = await readStructuralCeilingPolicyInputs(pool, 1);
  const envelope = await readEnvelopeFormulaInputs(pool, 1);
  return { ...structural, branchingFactor: envelope.branchingFactor, compositionSegmentCap: envelope.compositionSegmentCap,
    fixedOrgansPerComposition: envelope.fixedOrgansPerComposition, maxRecompose: envelope.maxRecompose,
    reviewerCallsPerNode: envelope.reviewerCallsPerNode, synthesizerMaxRounds: envelope.synthesizerMaxRounds,
    evaluatorMaxRounds: envelope.evaluatorMaxRounds, maxDepth: envelope.maxDepth };
}

describe("the attempt ceiling reads the answer writer's and checker's own attempts", () => {
  it("mints the same receipts, byte for byte, for every shape, from either form of the row", async () => {
    for (const [form, organs] of FORMS) {
      const terms = await ceilingTerms(await registerPool({ acceptanceOrganCostBounds: organs }));
      expect(terms, form).toMatchObject({ judgeMaxAttempts: 3, organMaxAttempts: 3 });
      for (const shape of SHAPES) {
        const basis = computeStructuralCeilingBasis({ ...terms, ...shape.input });
        expect({ max: basis.max_model_attempts, reserve: basis.serve_reserve_attempts, receipt: sha(JSON.stringify(basis)) },
          `${form}: ${shape.name}`).toEqual({ max: shape.max, reserve: shape.reserve, receipt: shape.receipt });
      }
    }
  });

  it("takes the answer's attempts from the writer's and checker's bounds, never from the retired steps' members", async () => {
    const rows = await codeRows();
    const writer = rows.get("synthesizerCallBound")!.value_json as Record<string, unknown>;
    const checker = rows.get("evaluatorCallBound")!.value_json as Record<string, unknown>;
    expect([writer.maxAttempts, checker.maxAttempts]).toEqual([3, 3]);
    const retiredRaised = { ...OLD_FORM, organs: { ...OLD_FORM.organs, COMPOSER: { ...OLD_FORM.organs.COMPOSER, maxAttempts: 9 },
      CONFORMANCE: { ...OLD_FORM.organs.CONFORMANCE, maxAttempts: 7 } } };
    expect((await readStructuralCeilingPolicyInputs(await registerPool({ acceptanceOrganCostBounds: retiredRaised }), 1)).organMaxAttempts)
      .toBe(3);
    expect((await readStructuralCeilingPolicyInputs(await registerPool({ synthesizerCallBound: { ...writer, maxAttempts: 4 } }), 1))
      .organMaxAttempts).toBe(4);
    expect((await readStructuralCeilingPolicyInputs(await registerPool({ evaluatorCallBound: { ...checker, maxAttempts: 5 } }), 1))
      .organMaxAttempts).toBe(5);
  });

  it("refuses a version without the writer's or the checker's bound by the ceiling's own typed code", async () => {
    for (const missing of ["synthesizerCallBound", "evaluatorCallBound"]) {
      await expect(readStructuralCeilingPolicyInputs(await registerPool({ [missing]: undefined }), 1))
        .rejects.toMatchObject({ code: "STRUCTURAL_CEILING_INPUTS_UNRESOLVED" });
    }
  });
});

/** A live-site configuration (made up): its gate part is what puts the preview's floor and deadline on every bound. */
const PREVIEW = parsePreviewProviderTestConfig(JSON.stringify({
  deployment: "v3-preview", free_model_ids: ["zai-org/GLM-5.3-Flash"], premium_model_ids: ["zai-org/GLM-5.3-Flash"],
  requested_thinking_level: "high", budget_socket: "/run/debateai-v3-preview/provider-budget.sock", scope_id: "fixture"
}))!;
const MARGIN_MS = 1_000;

/**
 * The smallest claim the runner's claim gate accepts for one version, found by asking the gate itself: the version's
 * policy is read by the runner's own reader, given the live site's bounds when `live`, mapped to a debate's settings
 * as the runner maps it, and every gate after the claim's is ignored.
 */
async function smallestClaimMs(pool: Pool, live: boolean): Promise<number> {
  const policy = previewRunnerPolicy(await readDevelopmentRunnerPolicy(pool, 1), live ? PREVIEW : undefined);
  const members = runnerSettingsOfVersion({ registerVersion: 1, policy, debateShape: null, engine: null, storyPolicy: null,
    callLaneLimits: null, panelScoring: "PER_ARGUMENT" } as never);
  const covers = (claimMs: number): boolean => {
    try {
      assertRunnerSettingsGates({ settings: { ...members, claimMs, claimMarginMs: MARGIN_MS } as never, configuredMakerRefs: ["a"] });
      return true;
    } catch (error) {
      return !String((error as Error).message).startsWith("CLAIM_BOUND_MISMATCH");
    }
  };
  let refused = 0;
  let accepted = 100_000_000;
  expect(covers(accepted)).toBe(true);
  while (accepted - refused > 1) {
    const middle = Math.floor((refused + accepted) / 2);
    if (covers(middle)) accepted = middle;
    else refused = middle;
  }
  return accepted;
}

describe("the claim time covers the bounds the debate's calls run under, and keeps its value", () => {
  it("is 2 x (cooldown + 180,000) + 180,000 ms plus the margin off the live site, and 2 x (cooldown + 1,260,000) + 1,260,000 on it", async () => {
    for (const [form, organs] of FORMS) {
      const pool = await registerPool({ acceptanceOrganCostBounds: organs });
      expect(await smallestClaimMs(pool, false), form).toBe(2 * (600_000 + 180_000) + 180_000 + MARGIN_MS);
      expect(await smallestClaimMs(pool, true), form).toBe(4_980_000 + MARGIN_MS);
    }
    // The local runner's own claim time is the same figure with its own margin.
    expect(developmentRunnerClaimMs()).toBe(1_740_000 + MARGIN_MS);
  });

  it("never reads a retired step's deadline: a longer one changes nothing", async () => {
    const longer = { ...OLD_FORM, organs: { ...OLD_FORM.organs, COMPOSER: { ...OLD_FORM.organs.COMPOSER, deadlineMs: 900_000 },
      CONFORMANCE: { ...OLD_FORM.organs.CONFORMANCE, deadlineMs: 900_000 } } };
    expect(await smallestClaimMs(await registerPool({ acceptanceOrganCostBounds: longer }), false)).toBe(1_740_000 + MARGIN_MS);
  });

  it("follows the answer writer's deadline when it is the longest, and the answer checker's when that is", async () => {
    const rows = await codeRows();
    const writer = rows.get("synthesizerCallBound")!.value_json as Record<string, unknown>;
    const checker = rows.get("evaluatorCallBound")!.value_json as Record<string, unknown>;
    // The writer's deadline above the judge's (180,000): 2 x (600,000 + 400,000) + 400,000 + 1,000 = 2,401,000.
    expect(await smallestClaimMs(await registerPool({ synthesizerCallBound: { ...writer, deadlineMs: 400_000 } }), false))
      .toBe(2_401_000);
    // The checker's above both: 2 x (600,000 + 500,000) + 500,000 + 1,000 = 2,701,000.
    expect(await smallestClaimMs(await registerPool({ synthesizerCallBound: { ...writer, deadlineMs: 400_000 },
      evaluatorCallBound: { ...checker, deadlineMs: 500_000 } }), false)).toBe(2_701_000);
  });
});

describe("the estimate prices every debate call as before", () => {
  it("sends 8,192 output tokens for every debate call on the live site, from either form of the row", async () => {
    for (const [form, organs] of FORMS) {
      const settings = await readPreviewBudgetGateSettings(await registerPool({ acceptanceOrganCostBounds: organs }), 1, PREVIEW, []);
      expect(settings.callOutputTokens.debate, form).toBe(8192);
    }
    // The judge's, the writer's and the checker's ceilings (2,048 each) all sit under the 8,192 floor, as the two
    // retired steps' ceilings did, so leaving those out moves nothing.
    expect(previewCallOutputTokens(PREVIEW, { debate: [2048, 2048, 2048], story: null }).debate)
      .toBe(previewCallOutputTokens(PREVIEW, { debate: [2048, 2048, 2048, 2048, 2048], story: null }).debate);
  });

  it("never reads a retired step's ceiling", async () => {
    const raised = { ...OLD_FORM, organs: { ...OLD_FORM.organs, COMPOSER: { ...OLD_FORM.organs.COMPOSER, tokenCeiling: 99_000 },
      CONFORMANCE: { ...OLD_FORM.organs.CONFORMANCE, tokenCeiling: 99_000 } } };
    const settings = await readPreviewBudgetGateSettings(await registerPool({ acceptanceOrganCostBounds: raised }), 1, PREVIEW, []);
    expect(settings.callOutputTokens.debate).toBe(8192);
  });
});

describe("check-version and the practice name no retired step", () => {
  it("lists the judge's, the writer's, the checker's and the story's bounds", async () => {
    for (const [form, organs] of FORMS) {
      const bounds = await readRunnerCallBounds(await registerPool({ acceptanceOrganCostBounds: organs }), 1);
      expect(bounds.map((bound) => bound.rowKey), form).toEqual(["acceptanceOrganCostBounds.JUDGE", "synthesizerCallBound",
        "evaluatorCallBound", "storytellerCallBound", "storyCheckerCallBound"]);
    }
  });

  it("gives the practice's writer and checker the sealed bounds with the live site's floor and deadline, as before", () => {
    const policy = practiceRunnerPolicy(PREVIEW);
    const live = { maxAttempts: 3, tokenCeiling: 8192, deadlineMs: 1_260_000 };
    expect(policy.bounds).toEqual({ JUDGE: live });
    expect(policy.synthesisRolePolicy.synthesizerBound).toEqual(live);
    expect(policy.synthesisRolePolicy.evaluatorBound).toEqual(live);
  });
});

/** A refusal's typed code, as the settings caches keep it (null: untyped). */
async function codeOf(work: () => unknown): Promise<string | null | "accepted"> {
  try {
    await work();
  } catch (error) {
    return settingsRefusalCode(error);
  }
  return "accepted";
}

/** Every reader of the row, on one version's register: what each gives, for comparing the two forms. */
async function everyReader(pool: Pool, value: unknown) {
  return {
    structural: await readStructuralCeilingPolicyInputs(pool, 1),
    judgeCeiling: await readJudgeTokenCeiling(pool, 1),
    judgeCeilingFromValue: judgeTokenCeilingFromValue(value),
    callCeilings: await readCallTokenCeilings(pool, 1),
    callCeilingsFromValues: callTokenCeilingsFromValues((key) => key === "acceptanceOrganCostBounds" ? value
      : key === "synthesizerCallBound" ? { tokenCeiling: 2048 } : key === "evaluatorCallBound" ? { tokenCeiling: 2048 } : undefined),
    runnerBounds: (await readDevelopmentRunnerPolicy(pool, 1)).bounds,
    estimate: (await readPreviewBudgetGateSettings(pool, 1, PREVIEW, [])).callOutputTokens
  };
}
/** Every reader of the row, each refusing (or not) on its own: the typed code of each. */
async function everyRefusal(value: unknown) {
  const pool = await registerPool({ acceptanceOrganCostBounds: value });
  return {
    structural: await codeOf(() => readStructuralCeilingPolicyInputs(pool, 1)),
    judgeCeiling: await codeOf(() => readJudgeTokenCeiling(pool, 1)),
    judgeCeilingFromValue: await codeOf(() => judgeTokenCeilingFromValue(value)),
    callCeilings: await codeOf(() => readCallTokenCeilings(pool, 1)),
    runner: await codeOf(() => readDevelopmentRunnerPolicy(pool, 1)),
    estimate: await codeOf(() => readPreviewBudgetGateSettings(pool, 1, PREVIEW, []))
  };
}

describe("the row acceptanceOrganCostBounds: the judge's bound alone, and the older form still read", () => {
  it("is published in the new form: the judge's bound alone", async () => {
    expect((await codeRows()).get("acceptanceOrganCostBounds")!.value_json).toEqual(NEW_FORM);
    expect(DEVELOPMENT_ORGAN_COST_BOUNDS).toEqual(NEW_FORM);
    const canonical = (value: unknown) => parseCanonicalRegisterJson(Buffer.from(JSON.stringify(value)));
    expect(canonical(NEW_FORM)).toBe(NEW_FORM_TEXT);
    expect(canonical(OLD_FORM)).toBe(OLD_FORM_TEXT);
    const kitRow = (await buildPreviewSourceRowsV2(await loadBootstrapRegister(), runtime)).find((row) => row.rowKey === "acceptanceOrganCostBounds")!;
    expect(kitRow.valueJsonText).toBe(NEW_FORM_TEXT);
  });

  it("gives the same from both forms in every reader, and the runner keeps the judge's bound alone", async () => {
    const older = await everyReader(await registerPool({ acceptanceOrganCostBounds: OLD_FORM }), OLD_FORM);
    const newer = await everyReader(await registerPool({ acceptanceOrganCostBounds: NEW_FORM }), NEW_FORM);
    expect(older).toEqual(newer);
    expect(newer.runnerBounds).toEqual({ JUDGE: NEW_FORM.organs.JUDGE });
    expect(newer.structural).toMatchObject({ judgeMaxAttempts: 3, organMaxAttempts: 3 });
    expect([newer.judgeCeiling, newer.judgeCeilingFromValue, newer.callCeilings.judge]).toEqual([2048, 2048, 2048]);
  });

  it("refuses one retired member without the other, or one that is not a whole bound, by one typed code in every reader", async () => {
    const { COMPOSER, CONFORMANCE, JUDGE } = OLD_FORM.organs;
    const broken = {
      "composer alone": { JUDGE, COMPOSER },
      "conformance alone": { JUDGE, CONFORMANCE },
      "a retired member without its deadline": { JUDGE, COMPOSER: { maxAttempts: 3, tokenCeiling: 2048 }, CONFORMANCE },
      "a retired member with one more field": { JUDGE, COMPOSER, CONFORMANCE: { ...CONFORMANCE, note: "x" } },
      "a retired member that is not a bound": { JUDGE, COMPOSER: null, CONFORMANCE }
    };
    for (const [name, organs] of Object.entries(broken)) {
      const codes = await everyRefusal({ kind: "ACCEPTANCE_ORGAN_COST_BOUNDS", organs });
      expect(codes, name).toEqual({ structural: ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED, judgeCeiling: ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED,
        judgeCeilingFromValue: ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED, callCeilings: ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED,
        runner: ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED, estimate: ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED });
    }
  });

  it("keeps every other refusal as it was: no judge's bound, or another member beside it", async () => {
    // Without the judge's bound: refused by each reader's own code, as before (the runner's strict parse is untyped, as before).
    expect(await everyRefusal({ kind: "ACCEPTANCE_ORGAN_COST_BOUNDS", organs: {} })).toEqual({
      structural: "STRUCTURAL_CEILING_INPUTS_UNRESOLVED", judgeCeiling: "STRUCTURAL_CEILING_INPUTS_UNRESOLVED",
      judgeCeilingFromValue: "STRUCTURAL_CEILING_INPUTS_UNRESOLVED", callCeilings: "CALL_TOKEN_CEILINGS_UNRESOLVED", runner: null,
      estimate: "STRUCTURAL_CEILING_INPUTS_UNRESOLVED" });
    // A member no code ever published is still refused by the runner's strict parse; nothing else is relaxed.
    expect((await everyRefusal({ kind: "ACCEPTANCE_ORGAN_COST_BOUNDS", organs: { ...NEW_FORM.organs, CLASSIFIER: NEW_FORM.organs.JUDGE } })).runner)
      .toBeNull();
    await expect(readDevelopmentRunnerPolicy(await registerPool({ acceptanceOrganCostBounds:
      { kind: "ACCEPTANCE_ORGAN_COST_BOUNDS", organs: { ...NEW_FORM.organs, CLASSIFIER: NEW_FORM.organs.JUDGE } } }), 1)).rejects.toThrow();
  });
});

/** The made-up local site the runner's loader runs at: the reviewed targets, the kit's two answer roles' makers. */
function localSite(siteVersion: number): RunnerSiteContext {
  const targets = parseProviderDiscoveryTargets(JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow)),
    PREVIEW_REVIEWED_PROVIDER_REFS.map((providerRef) => {
      const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
      return { providerRef, maker: row.maker, adapterKind: row.adapterKind };
    }));
  return Object.freeze({ siteVersion, deploymentMode: "local", preview: undefined, declaredProviderTargets: targets,
    siteCostEnvelopePolicy: null, envelopeBand: null, claim: { claimMs: 7_200_000, claimMarginMs: MARGIN_MS },
    configuredMakerRefs: ["preview:fixture-a", "preview:fixture-b"], money: null }) as unknown as RunnerSiteContext;
}
/**
 * The runner's per-version loader with its own readers for everything the row and the engine decide (the runner's
 * policy, the story, the line-up, the shape, the engine); the scorecard, the money row and the two optional lane rows
 * stand in as absent.
 */
const READERS: Partial<RunnerVersionReaders> = Object.freeze({
  readModelScorecard: async () => ({ state: "ABSENT" }) as never,
  readEngineVersion: async () => "engine-fixture",
  readCostEnvelopePolicy: async () => null as never,
  readCallConcurrencyPolicy: async () => ({ state: "ABSENT" as const }),
  readPanelScoringPolicy: async () => ({ state: "ABSENT" as const, mode: "PER_ARGUMENT" as const })
});
const loadAt = (pool: Pool, siteVersion: number) => (version: number) =>
  loadRunnerVersionSettings(pool, version, localSite(siteVersion), { readers: READERS, log: () => undefined });

describe("a late story or report pinned to an older version falls back to today's settings, typed", () => {
  const TODAY = 50;
  const EARLIER = 48;
  const PARTIAL = 47;
  async function register() {
    return poolOf(new Map([
      [TODAY, await versionRows({}, true)],
      // The live site's older versions: the older row form, the earlier release's engine seal.
      [EARLIER, await versionRows({ acceptanceOrganCostBounds: OLD_FORM, engineContractHash: EARLIER_ENGINE_SEAL }, true)],
      [PARTIAL, await versionRows({ acceptanceOrganCostBounds: { ...OLD_FORM, organs: { JUDGE: OLD_FORM.organs.JUDGE,
        COMPOSER: OLD_FORM.organs.COMPOSER } } }, true)]
    ]));
  }

  it("loads a version in either row form through the runner's own loader, with the same debate members", async () => {
    const older = await loadAt(poolOf(new Map([[1, await versionRows({ acceptanceOrganCostBounds: OLD_FORM }, true)]])), 1)(1);
    const newer = await loadAt(poolOf(new Map([[1, await versionRows({}, true)]])), 1)(1);
    expect(older.policy.bounds).toEqual({ JUDGE: NEW_FORM.organs.JUDGE });
    expect(runnerSettingsOfVersion(older)).toEqual(runnerSettingsOfVersion(newer));
  });

  it("refuses an older version for its engine seal, typed, never for the row's form", async () => {
    const pool = await register();
    expect(await codeOf(() => loadAt(pool, TODAY)(EARLIER))).toBe("ENGINE_CONTRACT_HASH_MISMATCH");
    expect(await codeOf(() => loadAt(pool, TODAY)(PARTIAL))).toBe(ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED);
    expect(await codeOf(() => loadAt(pool, TODAY)(TODAY))).toBe("accepted");
  });

  it("maps the run to today's version, with one line naming the refusal, as the late-work sweep does", async () => {
    const pool = await register();
    const mapped = new Map<string, number>();
    const lines: Readonly<Record<string, unknown>>[] = [];
    const pinned = new Map([["run-earlier", EARLIER], ["run-partial", PARTIAL]]);
    const mapper = runVersionMapper({
      readVersion: async (runId) => pinned.get(runId)!,
      requireSettings: loadAt(pool, TODAY),
      versions: { setByLane: (runId, version) => { mapped.set(runId, version); }, versionOf: (runId) => mapped.get(runId) },
      switchedOnVersion: async () => TODAY,
      siteVersion: TODAY,
      log: (line) => { lines.push(line); }
    });
    await mapper("run-earlier");
    await mapper("run-partial");
    expect(Object.fromEntries(mapped)).toEqual({ "run-earlier": TODAY, "run-partial": TODAY });
    expect(lines).toEqual([
      { kind: "DEBATEAI_RUNNER_RUN_SETTINGS_TODAY", runId: "run-earlier", ownVersion: String(EARLIER), usedVersion: String(TODAY),
        switchedOnVersion: String(TODAY), code: "ENGINE_CONTRACT_HASH_MISMATCH" },
      { kind: "DEBATEAI_RUNNER_RUN_SETTINGS_TODAY", runId: "run-partial", ownVersion: String(PARTIAL), usedVersion: String(TODAY),
        switchedOnVersion: String(TODAY), code: ORGAN_COST_BOUNDS_RETIRED_MEMBERS_UNRESOLVED }
    ]);
  });
});

describe("the publish kits: a base in the older form is accepted, and the new version carries the new form", () => {
  type Row = { rowKey: string; valueJsonText: string; sourceRef: string };
  const owned = (): Row[] => [STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW]
    .map((row) => ({ rowKey: row.rowKey, valueJsonText: canonicalRegisterJson(row.valueAst), sourceRef: row.sourceRef }));
  const sorted = (rows: Row[]) => [...rows].sort((a, b) => a.rowKey.localeCompare(b.rowKey, "en"));
  /**
   * A base as the live site holds it: the kit's own rows, the organ row in the older form, the owner's two rows, and the
   * engine row in force with its length row (every live version from 20 to 50; the kits refuse a version without the
   * engine row, engine-row-required).
   */
  const engineRows = (): Row[] => [engineVersionPolicyRow(engineVersionPolicyStartValues(), "live versions 20 to 50: the engine row in force (test fixture)"),
    lengthGuidancePolicyRow(lengthGuidancePolicyStartValues(), "live versions 20 to 50: the length row (test fixture)")]
    .map((row) => ({ rowKey: row.rowKey, valueJsonText: row.valueJsonText, sourceRef: row.sourceRef }));
  const olderBase = (rows: readonly Row[]) => sorted([...rows.map((row) => row.rowKey === "acceptanceOrganCostBounds"
    ? { ...row, valueJsonText: OLD_FORM_TEXT } : row), ...owned(), ...engineRows()]);
  const organEntry = (delta: readonly { rowKey: string }[]) => delta.find((entry) => entry.rowKey === "acceptanceOrganCostBounds");

  it("kit v2", async () => {
    const source = [...await buildPreviewSourceRowsV2(await loadBootstrapRegister(), runtime)] as Row[];
    const base = olderBase(source);
    const plan = composePreviewSnapshotV2({ sourceRows: source as never, baseRows: base as never, baseRegisterVersion: "48",
      baseSnapshotSha256: computeRegisterSnapshotSha256(base as never) });
    expect(plan.rows.find((row) => row.rowKey === "acceptanceOrganCostBounds")!.valueJsonText).toBe(NEW_FORM_TEXT);
    expect(plan.changedKeys).toEqual(["acceptanceOrganCostBounds"]);
    expect(organEntry(plan.delta)).toMatchObject({ change: "changed", oldValueJsonText: OLD_FORM_TEXT, newValueJsonText: NEW_FORM_TEXT });
  });

  it("kit v3", async () => {
    const bootstrap = await loadBootstrapRegister();
    const v2 = [...await buildPreviewSourceRowsV2(bootstrap, runtime)] as Row[];
    const ON = { billing: "on", perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000,
      askRoomReads: { limit: 60, windowMs: 60_000, capacity: 65_536 }, ...TEST_OWNER_LIMIT_ROWS } as const;
    const source = [...await buildPreviewSourceRowsV3(bootstrap, runtime, ON)] as Row[];
    const base = olderBase(v2);
    const plan = composePreviewSnapshotV3({ sourceRows: source as never, baseRows: base as never, baseRegisterVersion: "48",
      baseSnapshotSha256: computeRegisterSnapshotSha256(base as never) });
    expect(plan.rows.find((row) => row.rowKey === "acceptanceOrganCostBounds")!.valueJsonText).toBe(NEW_FORM_TEXT);
    expect(plan.changedKeys).toContain("acceptanceOrganCostBounds");
    expect(organEntry(plan.delta)).toMatchObject({ change: "changed", oldValueJsonText: OLD_FORM_TEXT, newValueJsonText: NEW_FORM_TEXT });
  });
});

describe("the runner's settings file: the retired steps' six limit lines are no keys of its shape", () => {
  const RETIRED_KEYS = ["COMPOSER_MAX_ATTEMPTS", "COMPOSER_TOKEN_CEILING", "COMPOSER_DEADLINE_MS",
    "CONFORMANCE_MAX_ATTEMPTS", "CONFORMANCE_TOKEN_CEILING", "CONFORMANCE_DEADLINE_MS"];

  it("lists none of the six, and keeps the writer's and checker's two seal keys and the judge's three limits", () => {
    const keys = [...RUNNER_ENVIRONMENT_KEYS.required, ...RUNNER_ENVIRONMENT_KEYS.optional];
    for (const key of RETIRED_KEYS) expect(keys, key).not.toContain(key);
    expect(RUNNER_ENVIRONMENT_KEYS.required).toEqual(expect.arrayContaining(["COMPOSER_CONTRACT_HASH", "CONFORMANCE_CONTRACT_HASH",
      "JUDGE_MAX_ATTEMPTS", "JUDGE_TOKEN_CEILING", "JUDGE_DEADLINE_MS", "MAX_RECOMPOSE"]));
  });

  it("parses a runner's settings without the six lines; the process's own parser reads only its shape's keys", () => {
    const parsed = parseRunnerEnvironment(validRunnerEnvironmentFixture());
    expect(Object.keys(parsed).filter((key) => RETIRED_KEYS.includes(key))).toEqual([]);
    // The process's parser never sees a key outside its shape; the launcher's key rule is what refuses a leftover line
    // (tests/unit/preview-auth-dev-environment.test.ts).
    const withLeftover = parseRunnerEnvironment({ ...validRunnerEnvironmentFixture(), COMPOSER_MAX_ATTEMPTS: "3" });
    expect(Object.keys(withLeftover)).not.toContain("COMPOSER_MAX_ATTEMPTS");
  });
});
