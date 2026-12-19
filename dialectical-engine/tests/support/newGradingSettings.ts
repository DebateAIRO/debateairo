// The new grading for a test, written once from the code's own start values: the settings rows an API admits on, the
// receipt members a debate admitted on them carries, and the runner's engine seal. A debate admitted without the engine
// member is graded the older way; a test that is about that grading asks for it with OLDER_GRADING.
import type { AnswerLength } from "@debateai/contract";
import {
  engineReceipt,
  engineSettingsOf,
  engineVersionPolicyStartValues,
  lengthGuidancePolicyStartValues,
  lengthGuidanceReceipt,
  resolveLengthGuidance,
  type DebateShapePlanKey,
  type EngineSettings,
  type EngineVersionPolicy,
  type LengthGuidance,
  type LengthGuidancePolicy
} from "@debateai/register";
import type { EngineRunnerSettings } from "../../apps/runner/src/engine-boot.js";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";

/**
 * The grading a test admits its debates on unless it is about the older grading itself: the engine row in force, with
 * the length row it needs beside it, at the code's own start values (what the local seeder seals).
 *
 * Spread into a hand-built `RunCreationSettings` (or a version's members of it), so an ask is admitted the way every
 * version with the engine row admits it: engine and length numbers are resolved for the admitted panel and handed to the
 * receipt. A test about a version without these rows leaves them out on purpose and says so.
 */
export const NEW_GRADING_RUN_SETTINGS: Readonly<{
  engineVersionPolicy: EngineVersionPolicy;
  lengthGuidancePolicy: LengthGuidancePolicy;
}> = Object.freeze({
  engineVersionPolicy: engineVersionPolicyStartValues(),
  lengthGuidancePolicy: lengthGuidancePolicyStartValues()
});

/**
 * Asks a harness for the older grading: a receipt with no engine member (and no length member unless one is given), on
 * a runner with no engine settings. Only the tests about that grading, or about settings without the engine row, use it.
 */
export const OLDER_GRADING = null;
export type OlderGrading = typeof OLDER_GRADING;

/**
 * The receipt members of a debate on the new grading, resolved from NEW_GRADING_RUN_SETTINGS as the API resolves them.
 * `makers` is the number of distinct makers on the admitted panel (the comparing judges are capped by it); `mapOpening`
 * is true when the shape's map opens the debate (the answer check is then one more call). The length numbers are the
 * plan's at the answer length: the new grading reads its word targets from them, so it never runs without them.
 */
export function newGradingReceipt(input: Readonly<{
  makers: number; mapOpening?: boolean; plan?: DebateShapePlanKey; answerLength?: AnswerLength;
}>): Readonly<{ length: LengthGuidance; engine: EngineSettings }> {
  return Object.freeze({
    length: resolveLengthGuidance({ policy: NEW_GRADING_RUN_SETTINGS.lengthGuidancePolicy, plan: input.plan ?? "free",
      answerLength: input.answerLength ?? "standard" }),
    engine: engineSettingsOf(NEW_GRADING_RUN_SETTINGS.engineVersionPolicy, { makers: input.makers, mapOpening: input.mapOpening ?? false })
  });
}

/**
 * The same two members as a stored receipt writes them, for a test that writes its receipt by hand instead of minting
 * it with `computeStructuralCeilingBasis`: the engine's added calls are billed at `panelMemberAttempts` each, the
 * receipt's own `per_site_attempts.panel_member`, so the receipt's reader accepts the pair. The caller's ceiling must
 * leave room for them (`engine.sites.added_model_attempts`).
 */
export function newGradingReceiptMembers(input: Parameters<typeof newGradingReceipt>[0] & Readonly<{ panelMemberAttempts: number }>) {
  const { length, engine } = newGradingReceipt(input);
  return Object.freeze({ length: lengthGuidanceReceipt(length), engine: engineReceipt(engine, input.panelMemberAttempts) });
}

/** The runner's engine settings for the new grading: this code's own engine seal, as main.ts reads it from the settings. */
export const NEW_GRADING_RUNNER: EngineRunnerSettings = Object.freeze({ engineContractHash: engineContractHash() });
