import {
  engineVersionPolicyStartValues,
  lengthGuidancePolicyStartValues,
  type EngineVersionPolicy,
  type LengthGuidancePolicy
} from "@debateai/register";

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
