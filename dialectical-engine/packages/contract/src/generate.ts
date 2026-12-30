import { passwordResetEndpointContracts, passwordResetContractSchemas } from "./password-reset.js";
import { mfaRecoveryEndpointContracts, backupEmailEndpointContracts, mfaRecoveryContractSchemas, recoveryPermitEndpointContracts, recoveryPermitContractSchemas } from "./mfa-recovery.js";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { contractInventory, staffContractInventory, fundedStaffContractInventory,
  consumerAuthContractSchemas, consumerSecurityContractSchemas, accountProfileContractSchemas, SocialLoginStatusRequestSchema, SocialLoginStatusResponseSchema,
  BillingUsageResponseSchema, AskRoomResponseSchema, AskClarifyRequestSchema, AskClarifyResponseSchema, DigBriefRequestSchema, DigBriefResponseSchema,
  StaffEnrollmentResponseSchema, FundedStaffEnrollmentResponseSchema,
  StaffElevationResponseSchema, FundedStaffElevationResponseSchema, StaffTeamPageSchema, FundedStaffTeamPageSchema,
  StaffActionOptionsRequestSchema, FundedStaffActionOptionsRequestSchema, StaffActionVerifyRequestSchema, FundedStaffActionVerifyRequestSchema,
  StaffAuthenticationOptionsResponseSchema, StaffActionProofResponseSchema,
  InternalAllowanceConfigureRequestSchema, InternalAllowanceRevokeRequestSchema, SecurityReceiptSchema,
  StartListsRequestSchema, StartListsEventSchema, StartMergeRequestSchema, StartMergeEventSchema, StartCombineRequestSchema,
  StartCombineResponseSchema, StartFitRequestSchema, StartFitResponseSchema, StartCheckRequestSchema, StartCheckEventSchema,
  SavedQuestionCreateSchema, SavedQuestionSaveSchema, SavedQuestionListSchema, SavedQuestionReadSchema, SavedQuestionWrittenSchema,
  PublicFlagToTeamSchema, PublicFlagToTeamRequestSchema, PublicFlagToTeamAnswerSchema, PublicVoteRequestSchema, PublicVoteAnswerSchema, OwnPublicVotesSchema, OwnPublicDebateSchema, LiveLineFrameSchema, LiveLineLookSchema,
  PrivateCopyPageSchema, PrivateCopyOfferSchema, PrivateCopyDeleteRequestSchema, PrivateCopyDeleteAnswerSchema, PrivateCopyRetryAnswerSchema, PrivateCopyDebateSchema, PrivateCopyListSchema, PublicDebateSchema,
  GATE_NAMES, GatesPageSchema, GateStateSchema, GateReopenRequestSchema, ToolsUnlockStateSchema, ToolsUnlockRequestSchema } from "./index.js";

const endpointSchemas = {
  ...passwordResetContractSchemas,
  ...mfaRecoveryContractSchemas,
  ...recoveryPermitContractSchemas,
  SocialLoginStatusRequestSchema, SocialLoginStatusResponseSchema,
  ...consumerAuthContractSchemas,
  ...consumerSecurityContractSchemas,
  ...accountProfileContractSchemas,
  BillingUsageResponseSchema, AskRoomResponseSchema, AskClarifyRequestSchema, AskClarifyResponseSchema,
  // The dig brief.
  DigBriefRequestSchema, DigBriefResponseSchema,
  StaffEnrollmentResponseSchema, FundedStaffEnrollmentResponseSchema,
  StaffElevationResponseSchema, FundedStaffElevationResponseSchema, StaffTeamPageSchema, FundedStaffTeamPageSchema,
  StaffActionOptionsRequestSchema, FundedStaffActionOptionsRequestSchema, StaffActionVerifyRequestSchema, FundedStaffActionVerifyRequestSchema,
  StaffAuthenticationOptionsResponseSchema, StaffActionProofResponseSchema,
  InternalAllowanceConfigureRequestSchema, InternalAllowanceRevokeRequestSchema, SecurityReceiptSchema,
  // V4 start step, Task 30: the four calls before Start.
  StartListsRequestSchema, StartListsEventSchema, StartMergeRequestSchema, StartMergeEventSchema, StartCombineRequestSchema,
  StartCombineResponseSchema, StartFitRequestSchema, StartFitResponseSchema,
  // Intent first (plan 2026-12-21, Task 5): the check at Next.
  StartCheckRequestSchema, StartCheckEventSchema,
  // V4 start step, Task 39e: the five saved-question routes.
  SavedQuestionCreateSchema, SavedQuestionSaveSchema, SavedQuestionListSchema, SavedQuestionReadSchema, SavedQuestionWrittenSchema,
  // Upvotes on public debates: the three vote routes.
  PublicFlagToTeamSchema, PublicFlagToTeamRequestSchema, PublicFlagToTeamAnswerSchema, PublicVoteRequestSchema, PublicVoteAnswerSchema, OwnPublicVotesSchema,
  // Whether a public debate is the signed-in person's own.
  OwnPublicDebateSchema,
  // The line an open page keeps (./live-line.ts).
  LiveLineFrameSchema, LiveLineLookSchema,
  // A private copy of a public debate, for its owner: what they keep private on it, the copy as a debate, whether they may, its Delete and a
  // dig's "try again".
  PrivateCopyPageSchema, PrivateCopyOfferSchema, PrivateCopyDeleteRequestSchema, PrivateCopyDeleteAnswerSchema, PrivateCopyRetryAnswerSchema, PrivateCopyDebateSchema, PrivateCopyListSchema, PublicDebateSchema,
  // The Owner's Gates tab: every gate's state, and a re-open of one.
  GatesPageSchema, GateStateSchema, GateReopenRequestSchema,
  // The team tools' lock on the Team page: its state, and the hour asked for by a fresh key touch.
  ToolsUnlockStateSchema, ToolsUnlockRequestSchema
};
type EndpointSchemaName = keyof typeof endpointSchemas;
const reference = (name: EndpointSchemaName) => ({ $ref: `#/components/schemas/${name}` });
const variants = (...names: EndpointSchemaName[]) => ({ anyOf: names.map(reference) });
const request = (schema: unknown) => ({ requestBody: { required: true, content: { "application/json": { schema } } } });
const response = (schema: unknown, status = "200") => ({ responses: { [status]: { description: status === "202" ? "Generic verification acknowledgement" : "Current selected policy response", content: { "application/json": { schema } } } } });
/** V4 start step, Task 30: an answer as an event stream, each frame one event of `schema` (its name as the frame's event, its data as the data). */
const eventStream = (schema: unknown) => ({ responses: { "200": { description: "An event stream: one frame per event, a keep-alive comment while it runs, exactly one end, last", content: { "text/event-stream": { schema } } } } });
/** The API's retryable busy answer: `retry-after` in seconds, no-store. */
const cannotBeReadNow = { "503": { description: "Cannot be read for the moment, to be asked again: error SERVICE_BUSY, no-store", headers: { "retry-after": { schema: { type: "integer" } } } } };
const liveLine = { responses: { "200": { description: "A line that stays open, or with once=1 the token alone",
  content: { "text/event-stream": { schema: reference("LiveLineFrameSchema") }, "application/json": { schema: reference("LiveLineLookSchema") } } } } };
const liveOnce = { name: "once", in: "query", required: false, schema: { type: "string", enum: ["1"] } };
const staffEndpointContracts: Record<string, Record<string, unknown>> = {
  // Decision 33: a public debate hidden under review answers 410, with no text of it. One that only cannot be read for the moment answers 503:
  // neither gone nor hidden, to be asked again, the same whatever the address. The owner's read of what its page added does the same.
  "GET /v1/public/debates/{id}": { responses: { "200": { description: "The public debate" }, "404": { description: "No public debate here" }, "410": { description: "Hidden under review: error DEBATE_UNDER_REVIEW, no-store" }, ...cannotBeReadNow } },
  "GET /v1/runs/{id}/public-changes": { responses: { "200": { description: "What the debate's public page shows that its own answer does not" }, "404": { description: "Not the caller's debate, or not public" }, ...cannotBeReadNow } },
  // The line an open page keeps: frames named PAGE, CARDS, DEBATE or LIST, each with a token and the time to spread the next read over; with
  // `once=1` no line, only the token. Too many lines or looks: 429 with Retry-After.
  "GET /v1/public/debates/{id}/live": { ...liveLine,
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }, liveOnce] },
  "GET /v1/live": { ...liveLine, parameters: [{ name: "publication", in: "query", required: false, schema: { type: "string", format: "uuid" } },
    { name: "run", in: "query", required: false, schema: { type: "string", format: "uuid" } }, liveOnce] },
  // A report the automatic check stopped, sent straight to the team: three a day for each person. A debate that is not public now and a guessed id
  // answer the POST with 404 DEBATE_NOT_FOUND; the GET says nothing of the debate.
  "GET /v1/public/debates/{id}/flag/team": { ...response(reference("PublicFlagToTeamSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "POST /v1/public/debates/{id}/flag/team": { requestBody: { required: true, content: { "application/json": { schema: reference("PublicFlagToTeamRequestSchema") } } }, ...response(reference("PublicFlagToTeamAnswerSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  // Upvotes on public debates: the signed-in account's own vote. A debate that is not public now, a hidden one and a guessed id all answer 404 DEBATE_NOT_FOUND.
  "PUT /v1/public/debates/{id}/vote": { requestBody: { required: false, content: { "application/json": { schema: reference("PublicVoteRequestSchema") } } }, ...response(reference("PublicVoteAnswerSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "DELETE /v1/public/debates/{id}/vote": { ...response(reference("PublicVoteAnswerSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "GET /v1/account/public-debate-votes": { ...response(reference("OwnPublicVotesSchema")),
    parameters: [{ name: "refs", in: "query", required: true, schema: { type: "string" }, description: "1 to 100 debate references, comma-separated" }] },
  // A page that does not exist, one not public now and one someone else owns all answer 200 with a null run_id.
  "GET /v1/account/own-public-debates/{id}": { ...response(reference("OwnPublicDebateSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "GET /v1/account/private-copies/{id}": { ...response(reference("PrivateCopyPageSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "GET /v1/account/private-copies/{id}/debate": { ...response(reference("PrivateCopyDebateSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "GET /v1/account/private-copy-offer": { ...response(reference("PrivateCopyOfferSchema")) },
  "GET /v1/account/private-copies": { ...response(reference("PrivateCopyListSchema")) },
  "DELETE /v1/account/private-copies/{id}": { ...request(reference("PrivateCopyDeleteRequestSchema")), ...response(reference("PrivateCopyDeleteAnswerSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "POST /v1/account/private-copies/{id}/digs/{run_id}/retry": { ...response(reference("PrivateCopyRetryAnswerSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
      { name: "run_id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "POST /v1/auth/social/login/status": {...request(reference("SocialLoginStatusRequestSchema")),...response(reference("SocialLoginStatusResponseSchema"))},
  "POST /v1/auth/recovery/prove": {...request(reference("ConsumerRecoveryProveRequestSchema")),...response(reference("ConsumerRecoveryProofResponseSchema"))},
  "POST /v1/auth/recovery/enrollment/options": {...request(reference("RecoveryEnrollmentBeginRequestSchema")),...response(reference("RecoveryEnrollmentOptionsResponseSchema"))},
  "POST /v1/auth/recovery/enrollment/complete": {...request(reference("RecoveryEnrollmentCompleteRequestSchema")),...response(reference("AuthenticationResponseSchema"))},
  "POST /v1/auth/recovery/enrollment/status": {...request(reference("RecoveryEvidenceStatusRequestSchema")),...response(reference("OnboardingRequirementsResponseSchema"))},
  "POST /v1/auth/recovery/enrollment/complete-evidence": {...request(reference("RecoveryEvidenceCompleteRequestSchema")),responses:{"204":{description:"Current evidence recorded; no session or capability renewal"}}},
  "POST /v1/auth/onboarding/status": {...request(reference("PendingOnboardingStatusRequestSchema")),...response(reference("OnboardingRequirementsResponseSchema"))},
  "POST /v1/auth/onboarding/complete": {...request(reference("PendingOnboardingCompleteRequestSchema")),responses:{"204":{description:"Current pending evidence recorded; no session or factor reset"}}},
  "POST /v1/auth/passkeys/step-up/options": {...request(reference("BeginPasskeyStepUpRequestSchema")),...response(reference("PasskeyAuthenticationOptionsResponseSchema"))},
  "POST /v1/auth/passkeys/step-up/complete": {...request(reference("CompletePasskeyStepUpRequestSchema")),...response(reference("StepUpResponseSchema"))},
  "POST /v1/auth/passkeys/after-sign-in": {...request(reference("PasskeyAfterSignInRequestSchema")),...response(reference("StepUpResponseSchema"))},
  "POST /v1/account/email-codes/off": {...request(reference("EmailCodesOffRequestSchema")),...response(reference("EmailCodesResponseSchema"))},
  "POST /v1/account/email-codes/on": {...request(reference("EmailCodesOnRequestSchema")),...response(reference("EmailCodesResponseSchema"))},
  // Settings' "Help us improve" (0235): on unless the person turned it off; shown only while the server offers the reading.
  "GET /v1/account/help-improve": response(reference("ImproveSettingSchema")),
  "POST /v1/account/help-improve/off": {...request(reference("ImproveSettingRequestSchema")),...response(reference("ImproveSettingSchema"))},
  "POST /v1/account/help-improve/on": {...request(reference("ImproveSettingRequestSchema")),...response(reference("ImproveSettingSchema"))},
  "GET /v1/account/new-passkeys": response(reference("NewPasskeysResponseSchema")),
  "POST /v1/account/new-passkeys/trust": {...request(reference("NewPasskeyDecisionRequestSchema")),responses:{"204":{description:"The new passkey is trusted from now"}}},
  "POST /v1/account/new-passkeys/remove": {...request(reference("NewPasskeyDecisionRequestSchema")),responses:{"204":{description:"The new passkey is removed and the sessions it let in ended"}}},
  "POST /v1/auth/step-up/email-code/send": {...request(reference("EmailConfirmCodeSendRequestSchema")),...response(reference("EmailConfirmCodeSentResponseSchema"))},
  "POST /v1/auth/step-up/email-code/complete": {...request(reference("EmailConfirmCodeCompleteRequestSchema")),...response(reference("StepUpResponseSchema"))},
  "GET /v1/account/auth-methods": response(reference("AuthMethodsResponseSchema")),
  "POST /v1/account/auth-methods/remove": {...request(reference("RemoveAuthMethodRequestSchema")),responses:{"204":{description:"Authentication method removed with a viable sign-in path retained"}}},
  "POST /v1/account/recovery-codes/regenerate": {...request(reference("RegenerateRecoveryCodesRequestSchema")),...response(reference("RecoveryCodesResponseSchema"))},
  "GET /v1/account/mfa-recovery": response(reference("MfaRecoveryPendingResponseSchema")),
  "POST /v1/account/mfa-recovery/cancel": {...request(reference("MfaRecoveryPendingCancelRequestSchema")),...response(reference("MfaRecoveryPendingCancelledSchema"))},

  "POST /v1/auth/mfa/totp/begin": {...request(reference("BeginTotpEnrollmentRequestSchema")),...response(reference("TotpEnrollmentOptionsResponseSchema"))},
  "POST /v1/auth/mfa/totp/verify": {...request(reference("CompleteTotpEnrollmentRequestSchema")),...response(reference("TotpEnrollmentResponseSchema"))},
  "POST /v1/auth/passkeys/enrollment/options": {...request(reference("BeginPasskeyEnrollmentRequestSchema")),...response(reference("PasskeyRegistrationOptionsResponseSchema"))},
  "POST /v1/auth/passkeys/enrollment/complete": {...request(reference("CompletePasskeyEnrollmentRequestSchema")),...response(reference("PasskeyEnrollmentResponseSchema"))},
  "POST /v1/auth/passkeys/login/options": {...request(reference("BeginPasskeyLoginRequestSchema")),...response(reference("PasskeyAuthenticationOptionsResponseSchema"))},
  "POST /v1/auth/passkeys/login/complete": {...request(reference("CompletePasskeyLoginRequestSchema")),...response(reference("AuthenticationResponseSchema"))},
  "POST /v1/auth/login": { ...request(variants("LoginBeginRequestSchema", "LoginCompleteRequestSchema")), responses: {
    "202": { description: "Second factor required", content: { "application/json": { schema: reference("LoginContinuationResponseSchema") } } },
    "200": { description: "Authenticated", content: { "application/json": { schema: reference("AuthenticationResponseSchema") } } } } },
  "POST /v1/auth/login/email-code/send": {...request(reference("EmailSignInCodeSendRequestSchema")),...response(reference("EmailSignInCodeSentResponseSchema"))},
  "POST /v1/auth/login/email-code/complete": {...request(reference("EmailSignInCodeCompleteRequestSchema")),...response(reference("AuthenticationResponseSchema"))},
  // Remember this device (0208): how many browsers the signed-in account has remembered, and forget them all.
  "GET /v1/auth/remembered-devices": response(reference("RememberedDevicesResponseSchema")),
  "DELETE /v1/auth/remembered-devices": response(reference("ForgottenRememberedDevicesResponseSchema")),
  "POST /v1/auth/recovery/start": request(reference("RecoveryStartRequestSchema")),
  "POST /v1/auth/register": { ...request(reference("RegisterRequestSchema")), ...response(reference("RegistrationVerificationAckSchema"), "202") },
  "POST /v1/auth/resend-verification": { ...request(reference("ResendVerificationRequestSchema")), ...response(reference("ResendVerificationAckSchema"), "202") },
  "POST /v1/auth/verify-email/password": { ...request(reference("VerifyEmailRequestSchema")) },
  "GET /v1/account/profile": response(reference("AccountPhoneProfileSchema")),
  "POST /v1/account/profile/reveal": { ...request(reference("PhoneProfileRevealRequestSchema")), ...response(reference("PhoneProfileRevealSchema")) },
  "POST /v1/account/profile": { ...request(reference("PhoneProfileUpdateRequestSchema")), ...response(reference("AccountPhoneProfileSchema")) },
  "GET /v1/account/recovery-email": response(reference("RecoveryEmailSettingsSchema")),
  "POST /v1/account/recovery-email": { ...request(reference("RecoveryEmailRequestSchema")), ...response(reference("RecoveryEmailSettingsSchema"), "202") },
  "DELETE /v1/account/recovery-email": { ...request(reference("RecoveryEmailRemoveRequestSchema")), responses: { "204": {description:"Optional recovery address removed"} } },
  "POST /v1/account/recovery-email/confirm": { ...request(reference("EmailChangeLinkRequestSchema")), ...response(reference("EmailChangeConfirmedSchema")) },
  "GET /v1/billing/usage": response(reference("BillingUsageResponseSchema")),
  "GET /v1/asks/room": response(reference("AskRoomResponseSchema")),
  "POST /v1/asks/clarify": { ...request(reference("AskClarifyRequestSchema")), ...response(reference("AskClarifyResponseSchema")) },
  "POST /v1/asks/dig-brief": { ...request(reference("DigBriefRequestSchema")), ...response(reference("DigBriefResponseSchema")) },
  // V4 start step, Task 30: the four calls before Start; a reference that does not verify is 400 START_PATHS_INVALID or 409 START_PATHS_STALE.
  // Intent first (plan 2026-12-21, Task 5): the check at Next, its own call; it writes no list.
  "POST /v1/asks/paths/check": { ...request(reference("StartCheckRequestSchema")), ...eventStream(reference("StartCheckEventSchema")) },
  "POST /v1/asks/paths/lists": { ...request(reference("StartListsRequestSchema")), ...eventStream(reference("StartListsEventSchema")) },
  "POST /v1/asks/paths/merge": { ...request(reference("StartMergeRequestSchema")), ...eventStream(reference("StartMergeEventSchema")) },
  "POST /v1/asks/paths/combine": { ...request(reference("StartCombineRequestSchema")), ...response(reference("StartCombineResponseSchema")) },
  "POST /v1/asks/paths/fit": { ...request(reference("StartFitRequestSchema")), ...response(reference("StartFitResponseSchema")) },
  // V4 start step, Task 39e: the questions not started yet, the signed-in person's own; every answer no-store. Another person's id answers
  // as a missing one (404 SAVED_QUESTION_GONE, DELETE 204); a refused save answers its code (saved questions spec 2026-11-04 §3.14).
  "GET /v1/account/saved-questions": response(reference("SavedQuestionListSchema")),
  "POST /v1/account/saved-questions": { ...request(reference("SavedQuestionCreateSchema")), ...response(reference("SavedQuestionWrittenSchema"), "201") },
  "PUT /v1/account/saved-questions/{id}": { ...request(reference("SavedQuestionSaveSchema")), ...response(reference("SavedQuestionWrittenSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "GET /v1/account/saved-questions/{id}": { ...response(reference("SavedQuestionReadSchema")),
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "DELETE /v1/account/saved-questions/{id}": { responses: { "204": { description: "Gone, or never there: its key destroyed first" } },
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  "GET /v1/admin/enrollment": response(variants("StaffEnrollmentResponseSchema","FundedStaffEnrollmentResponseSchema")),
  "POST /v1/admin/webauthn/elevation/verify": response(variants("StaffElevationResponseSchema", "FundedStaffElevationResponseSchema")),
  "GET /v1/admin/team": response(variants("StaffTeamPageSchema", "FundedStaffTeamPageSchema")),
  "POST /v1/admin/webauthn/action/options": { ...request(variants("StaffActionOptionsRequestSchema", "FundedStaffActionOptionsRequestSchema")), ...response(reference("StaffAuthenticationOptionsResponseSchema")) },
  "POST /v1/admin/webauthn/action/verify": { ...request(variants("StaffActionVerifyRequestSchema", "FundedStaffActionVerifyRequestSchema")), ...response(reference("StaffActionProofResponseSchema")) },
  "POST /v1/admin/internal-allowances": { ...request(reference("InternalAllowanceConfigureRequestSchema")), ...response(reference("SecurityReceiptSchema")) },
  "DELETE /v1/admin/internal-allowances/{grantId}": { ...request(reference("InternalAllowanceRevokeRequestSchema")), ...response(reference("SecurityReceiptSchema")),
    parameters: [{ name: "grantId", in: "path", required: true, schema: { type: "string", format: "uuid" } }] },
  // The Owner's Gates tab, no-store. A gate that does not answer is a row {gate, reachable: false}; a re-open the gate refuses
  // answers 409 with the gate's own REOPEN_* code, and one the gate did not answer 503 GATE_DID_NOT_ANSWER.
  "GET /v1/admin/gates": response(reference("GatesPageSchema")),
  "POST /v1/admin/gates/{gate}/reopen": { ...request(reference("GateReopenRequestSchema")), ...response(reference("GateStateSchema")),
    parameters: [{ name: "gate", in: "path", required: true, schema: { type: "string", enum: [...GATE_NAMES] } }] },
  // The team tools' lock, no-store; 404 where the server has no request service. A request refused answers 409
  // TOOLS_UNLOCK_TOUCH_STALE (touch the key again), 429 TOOLS_UNLOCK_DAY_LIMIT or 503 TOOLS_UNLOCK_UNAVAILABLE.
  "GET /v1/admin/tools-unlock": response(reference("ToolsUnlockStateSchema")),
  "POST /v1/admin/tools-unlock": { ...request(reference("ToolsUnlockRequestSchema")), ...response(reference("ToolsUnlockStateSchema")) }
};

const generatedDirectory = fileURLToPath(new URL("../generated", import.meta.url));
await mkdir(generatedDirectory, { recursive: true });
const fieldInventory = {
  contractVersion: "v1",
  staffPolicyVersion: staffContractInventory.policyVersion,
  routes: contractInventory.routes,
  resources: Object.fromEntries(Object.entries(contractInventory.resources).map(([name, schema]) => [
    name,
    "shape" in schema ? Object.keys(schema.shape) : []
  ]))
};
await writeFile(
  new URL("../generated/field-inventory.json", import.meta.url),
  `${JSON.stringify(fieldInventory, null, 2)}\n`,
  "utf8"
);
await writeFile(
  new URL("../generated/openapi.json", import.meta.url),
  `${JSON.stringify({
    openapi: "3.1.0",
    info: { title: "Dialectical Engine V3", version: "v1" },
    components: { schemas: Object.fromEntries(Object.entries(endpointSchemas).map(([name, schema]) => [name, z.toJSONSchema(schema)])) },
    paths: contractInventory.routes.reduce<Record<string, Record<string, unknown>>>((paths, route) => {
      const separator = route.indexOf(" ");
      const method = route.slice(0, separator).toLowerCase();
      const path = route.slice(separator + 1);
      (paths[path] ??= {})[method] = {
        operationId: route.replaceAll(/[^A-Za-z0-9]+/g, "_"),
        ...staffEndpointContracts[route],
        ...passwordResetEndpointContracts[route],
        ...mfaRecoveryEndpointContracts[route],
        ...recoveryPermitEndpointContracts[route],
        ...backupEmailEndpointContracts[route],
        ...(staffContractInventory.routes.includes(route) || fundedStaffContractInventory.routes.some(funded => funded === route)
          ? { "x-required-product-role-policy-version": staffContractInventory.policyVersion } : {}),
        ...(fundedStaffContractInventory.routes.some(funded => funded === route) ? { "x-required-internal-funding-policy-version": 1 } : {}),
        ...(staffEndpointContracts[route] !== undefined && staffContractInventory.routes.includes(route) && !fundedStaffContractInventory.routes.some(funded => funded === route)
          ? { "x-staff-policy-variants": { coreA: { internalFunding: "DISABLED" }, fundedV2: { internalFundingPolicyVersion: 1, sealedSelectionRequired: true } } } : {})
      };
      return paths;
    }, {})
  }, null, 2)}\n`,
  "utf8"
);
await writeFile(
  new URL("../generated/client.ts", import.meta.url),
  `// Generated from packages/contract/src/index.ts; do not edit.\n` +
  `export * from "../src/index.js";\n` +
  `export * from "../src/client.js";\n` +
  `export * from "../src/consumer-auth.js";\n`,
  "utf8"
);
