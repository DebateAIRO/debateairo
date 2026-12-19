// The new grading for a test debate, as the API admits it and main.ts boots the runner for it: the receipt's two members
// (`envelope_basis.length` and `envelope_basis.engine`) at the code's own start values, and the runner's engine seal. A
// debate admitted with them is graded by the comparing judges; one admitted without the engine member is graded the older
// way, which only the tests about that grading still ask for.
import type { AnswerLength } from "@debateai/contract";
import {
  engineReceipt, engineSettingsOf, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, lengthGuidanceReceipt,
  resolveLengthGuidance, type DebateShapePlanKey, type EngineSettings, type LengthGuidance
} from "@debateai/register";
import type { EngineRunnerSettings } from "../../apps/runner/src/engine-boot.js";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";

/**
 * The receipt members of a debate on the new grading. `makers` is the number of distinct makers on the admitted panel
 * (the comparing judges are capped by it); `mapOpening` is true when the shape's map opens the debate (the answer check
 * is then one more call). The length numbers are the plan's at the answer length: the new grading reads its word
 * targets from them, so it never runs without them.
 */
export function newGradingReceipt(input: Readonly<{
  makers: number; mapOpening?: boolean; plan?: DebateShapePlanKey; answerLength?: AnswerLength;
}>): Readonly<{ length: LengthGuidance; engine: EngineSettings }> {
  return Object.freeze({
    length: resolveLengthGuidance({ policy: lengthGuidancePolicyStartValues(), plan: input.plan ?? "free", answerLength: input.answerLength ?? "standard" }),
    engine: engineSettingsOf(engineVersionPolicyStartValues(), { makers: input.makers, mapOpening: input.mapOpening ?? false })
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
