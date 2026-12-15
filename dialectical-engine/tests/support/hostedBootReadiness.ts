import type { Pool } from "pg";
import { readDeploymentMakerCapability } from "@debateai/critique";
import {
  assertDeploymentProviderTargets,
  assertPricedProviderTargets,
  parseProviderDiscoveryTargets,
  previewModelRow,
  promptTextHasReservedToken
} from "@debateai/providers";
import {
  assertAskRoomAdmissionSealed,
  assertBillingReady,
  assertHostedCostEnvelopesSealed,
  assertHostedSupportAdmissionSealed,
  debateShapeInForce,
  questionLanguagePolicyStartValues,
  readAbuseLimits,
  readAdmissionPolicy,
  readAnswerRoleRotationPolicy,
  readAuthPolicy,
  readBillingPlans,
  readBillingPolicy,
  readCallConcurrencyPolicy,
  readCostEnvelopePolicy,
  readCostEstimateStartPolicy,
  readCountryPolicy,
  readDebateShapePolicy,
  readDeploymentRiskTier,
  readEngineVersion,
  readEnvelopeFormulaInputs,
  readLengthGuidancePolicy,
  readMfaPolicy,
  readModelScorecard,
  readOutboundMailPolicy,
  readPanelDiscoveryPolicy,
  readProductRolePolicy,
  readPublicationCheckPolicy,
  readQuestionLanguagePolicy,
  readRecoveryPolicy,
  readSessionPolicy,
  readStructuralCeilingPolicyInputs,
  registerVersionToSafeLegacyNumber,
  type QuestionLanguagePolicy,
  type RegisterVersionText
} from "@debateai/register";
import { readDevelopmentRunnerPolicy } from "../../apps/runner/src/dev-runner-policy.js";
import { readDebateShapeRunnerSettings } from "../../apps/runner/src/debate-shape-boot.js";
import { readEngineRunnerSettings } from "../../apps/runner/src/engine-boot.js";

/**
 * The start-up questions a hosted API and its runner ask of one sealed settings version, in their order, by the same
 * readers they call, asked here over a test database. A test uses it to show that a version a publish kit sealed is one
 * both programs would start on. Each reader refuses with its own code; the few checks the programs make on top of the
 * readers refuse with the program's own code, or with `HOSTED_BOOT_CHECK_REFUSED:` and what failed.
 */
export async function verifyHostedBootReadiness(
  pool: Pool,
  registerVersion: RegisterVersionText,
  providerTargetsJson: string
): Promise<void> {
  const version = registerVersionToSafeLegacyNumber(registerVersion);
  assertHostedCostEnvelopesSealed("hosted");
  await readAuthPolicy(pool, version);
  await readMfaPolicy(pool, version);
  await readSessionPolicy(pool, version);
  await readRecoveryPolicy(pool, version);
  const admission = await readAdmissionPolicy(pool, version);
  // The API's country-policy and country-gate-admission stages, in their order.
  const countryPolicy = await readCountryPolicy(pool, version);
  if (countryPolicy !== null && admission.geoAvailability === null) refuse("GEO_AVAILABILITY_ADMISSION_UNSEALED");
  assertHostedSupportAdmissionSealed("hosted", admission);
  const envelope = await readCostEnvelopePolicy(pool, version);
  // Optional (absent = the estimate as before), but a malformed row refuses the API's start.
  await readCostEstimateStartPolicy(pool, version);
  // The billing readiness question the API asks at start-up. The runner reads no billing policy.
  const billingPolicy = await readBillingPolicy(pool, version);
  assertBillingReady({ policy: billingPolicy, plans: await readBillingPlans(pool, version), envelope });
  // The API's ask-room stage asks this next, of the same rows.
  assertAskRoomAdmissionSealed({ envelope, admission });
  // The API's billing-runtime stage: the country policy first, then the admission scopes.
  if (billingPolicy?.enabled === true && countryPolicy === null) refuse("BILLING_CONFIGURATION_INCOMPLETE");
  if (billingPolicy?.enabled === true && (admission.billingQuote === null || admission.billingCheckout === null
    || admission.billingNotify === null || admission.billingCancelLink === null)) refuse("BILLING_ADMISSION_UNSEALED");
  await readProductRolePolicy(pool, version);
  const makers = await readDeploymentMakerCapability(pool, version);
  if (!makers.deploymentMakerCapability) refuse("HOSTED_BOOT_CHECK_REFUSED:MAKER_CAPABILITY_INSUFFICIENT");
  await readPanelDiscoveryPolicy(pool, version);
  await readStructuralCeilingPolicyInputs(pool, version);
  await readEnvelopeFormulaInputs(pool, version);
  await readDeploymentRiskTier(pool, version);
  await readPublicationCheckPolicy(pool, version);
  await readAbuseLimits(pool, version);
  await readOutboundMailPolicy(pool, version);
  // Optional rows: absent keeps today's behaviour, a malformed row refuses the start that reads it.
  await readAnswerRoleRotationPolicy(pool, version);
  await readCallConcurrencyPolicy(pool, version);
  // The runner's own debate-shape read: a row, enabled or not, needs its sealed map hash.
  await readDebateShapeRunnerSettings(pool, version);
  await assertQuestionLanguageBootReady(pool, version);
  await readLengthGuidancePolicy(pool, version);
  // The runner's own engine read: an engine row, enabled or not, needs the length row and this code's engine seal.
  await readEngineRunnerSettings(pool, version);
  // Optional, but a sealed scorecard the API would refuse at start-up is refused here, by its reason.
  const modelScorecard = await readModelScorecard(pool, version, await readEngineVersion());
  if (modelScorecard.state === "REFUSED") refuse(`HOSTED_BOOT_CHECK_REFUSED:MODEL_SCORECARD:${modelScorecard.reason}`);
  await readDevelopmentRunnerPolicy(pool, version);
  const targets = parseProviderDiscoveryTargets(providerTargetsJson, makers.configuredProviders);
  assertDeploymentProviderTargets(targets, { mode: "hosted", nodeEnv: "production" });
  assertPricedProviderTargets(targets, "hosted");
}

/**
 * The API's question-language start-up step, asked only with the debate shape in force (absent, or `enabled: false`,
 * means the row is never read). The row absent means the start values. A sealed row the hosted API would refuse (an
 * instruction carrying a token the safety frame reserves, a fast check whose model is not an Anthropic row of the
 * reviewed price table) is refused.
 */
async function assertQuestionLanguageBootReady(pool: Pick<Pool, "query">, version: number): Promise<void> {
  if (debateShapeInForce(await readDebateShapePolicy(pool, version)) === null) return;
  const policy: QuestionLanguagePolicy = (await readQuestionLanguagePolicy(pool, version)) ?? questionLanguagePolicyStartValues();
  if (promptTextHasReservedToken(policy.instruction)) refuse("HOSTED_BOOT_CHECK_REFUSED:QUESTION_LANGUAGE");
  if (policy.fastCheck !== null && previewModelRow(policy.fastCheck.model)?.provider !== "anthropic") {
    refuse("HOSTED_BOOT_CHECK_REFUSED:QUESTION_LANGUAGE");
  }
}

function refuse(code: string): never {
  throw new TypeError(code);
}
