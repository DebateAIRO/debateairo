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
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import {
  computeStructuralCeilingBasis,
  debateShapePolicyStartValues,
  loadBootstrapRegister,
  readEnvelopeFormulaInputs,
  readStructuralCeilingPolicyInputs,
  resolveDebateShape,
  resolveDebateShapeV2
} from "@debateai/register";
import { parsePreviewProviderTestConfig } from "@debateai/providers";
import { buildPreviewSourceRowsV2 } from "../../deploy/preview-auth-dev/v1/publish-register-v2.js";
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

type Rows = Map<string, { value_json: unknown; source_ref: string }>;
/** The rows a new settings version of the preview is built from (the publish kit's own rows), by key. */
async function codeRows(): Promise<Rows> {
  const rows = await buildPreviewSourceRowsV2(await loadBootstrapRegister(), runtime);
  return new Map(rows.map((row) => [row.rowKey, { value_json: JSON.parse(row.valueJsonText) as unknown, source_ref: row.sourceRef }]));
}
/** A stand-in register holding one version: the code's rows with the changes given (undefined removes a row). */
async function registerPool(changes: Readonly<Record<string, unknown>> = {}): Promise<Pool> {
  const rows = await codeRows();
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) rows.delete(key);
    else rows.set(key, { value_json: value, source_ref: rows.get(key)!.source_ref });
  }
  return { query: async (sql: string, params: readonly unknown[] = []) => {
    if (!sql.includes("register.register_row")) throw new Error(`unexpected query: ${sql}`);
    const literal = /row_key\s*=\s*'([A-Za-z]+)'/u.exec(sql)?.[1];
    const keys = literal !== undefined ? [literal] : Array.isArray(params[1]) ? params[1] as string[] : [params[1] as string];
    return { rows: keys.filter((key) => rows.has(key)).map((key) => ({ row_key: key, ...rows.get(key)! })) };
  } } as unknown as Pool;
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
  it("mints the same receipts, byte for byte, for every shape", async () => {
    const terms = await ceilingTerms(await registerPool({ acceptanceOrganCostBounds: OLD_FORM }));
    expect(terms).toMatchObject({ judgeMaxAttempts: 3, organMaxAttempts: 3 });
    for (const shape of SHAPES) {
      const basis = computeStructuralCeilingBasis({ ...terms, ...shape.input });
      expect({ max: basis.max_model_attempts, reserve: basis.serve_reserve_attempts, receipt: sha(JSON.stringify(basis)) }, shape.name)
        .toEqual({ max: shape.max, reserve: shape.reserve, receipt: shape.receipt });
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
    const pool = await registerPool({ acceptanceOrganCostBounds: OLD_FORM });
    expect(await smallestClaimMs(pool, false)).toBe(2 * (600_000 + 180_000) + 180_000 + MARGIN_MS);
    expect(await smallestClaimMs(pool, true)).toBe(4_980_000 + MARGIN_MS);
    // The local runner's own claim time is the same figure with its own margin.
    expect(developmentRunnerClaimMs()).toBe(1_740_000 + MARGIN_MS);
  });

  it("never reads a retired step's deadline: a longer one changes nothing", async () => {
    const longer = { ...OLD_FORM, organs: { ...OLD_FORM.organs, COMPOSER: { ...OLD_FORM.organs.COMPOSER, deadlineMs: 900_000 },
      CONFORMANCE: { ...OLD_FORM.organs.CONFORMANCE, deadlineMs: 900_000 } } };
    expect(await smallestClaimMs(await registerPool({ acceptanceOrganCostBounds: longer }), false)).toBe(1_740_000 + MARGIN_MS);
  });
});

describe("the estimate prices every debate call as before", () => {
  it("sends 8,192 output tokens for every debate call on the live site", async () => {
    const settings = await readPreviewBudgetGateSettings(await registerPool({ acceptanceOrganCostBounds: OLD_FORM }), 1, PREVIEW, []);
    expect(settings.callOutputTokens.debate).toBe(8192);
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
    const bounds = await readRunnerCallBounds(await registerPool({ acceptanceOrganCostBounds: OLD_FORM }), 1);
    expect(bounds.map((bound) => bound.rowKey)).toEqual(["acceptanceOrganCostBounds.JUDGE", "synthesizerCallBound",
      "evaluatorCallBound", "storytellerCallBound", "storyCheckerCallBound"]);
  });

  it("gives the practice's writer and checker the sealed bounds with the live site's floor and deadline, as before", () => {
    const policy = practiceRunnerPolicy(PREVIEW);
    const live = { maxAttempts: 3, tokenCeiling: 8192, deadlineMs: 1_260_000 };
    expect(policy.bounds).toEqual({ JUDGE: live });
    expect(policy.synthesisRolePolicy.synthesizerBound).toEqual(live);
    expect(policy.synthesisRolePolicy.evaluatorBound).toEqual(live);
  });
});
