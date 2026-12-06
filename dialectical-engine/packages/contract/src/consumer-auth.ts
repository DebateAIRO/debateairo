import { z } from "zod";
import { isMailAddress, parseDeclaredRegion } from "@debateai/kernel";
import { LegalDocumentPairSchema, SessionSchema, TurnstileTokenSchema } from "./auth-shared.js";

import { CatalogLocaleCodeSchema, LocaleCodeSchema } from "./locale.js";
export { CatalogLocaleCodeSchema, LocaleCodeSchema, type CatalogLocaleCode, type LocaleCode } from "./locale.js";

/** The one shared address rule (packages/kernel/src/mail-address.ts), the one the mail step asks before sending. */
const EmailSchema = z.string().max(254).refine((value) => isMailAddress(value), { message: "Invalid email address" });
const LocalePreferenceShape = {
  locale: CatalogLocaleCodeSchema,
  ui_locale: LocaleCodeSchema,
  time_zone: z.string().min(1).max(128).nullable(),
  turnstile_token: TurnstileTokenSchema
};

/** Submitted facts only: age, account identity and verification are server decisions. */
export const RegisterRequestFieldsSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(1024),
  // Optional (owner ruling 2026-10-09): absent means no phone is stored; given, it must parse.
  phone: z.string().trim().min(1).max(128).optional(),
  // The ticked "I am 18 or over." box; anything else is refused. No date of birth is asked.
  age_confirmed: z.literal(true),
  country: z.string().regex(/^[A-Z]{2}$/u),
  us_state: z.string().regex(/^[A-Z]{2}$/u).nullable().optional(),
  // Italy clause approval: only the ticked box is sent; absent means not approved. The leg is a server decision.
  italy_approval: z.literal(true).optional(),
  terms: LegalDocumentPairSchema,
  privacy: LegalDocumentPairSchema,
  ...LocalePreferenceShape
}).strict();
export const RegisterRequestSchema = RegisterRequestFieldsSchema.refine(input => parseDeclaredRegion(input) !== null, { message: "Invalid declared region" });
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;
export const ResendVerificationRequestSchema = z.object({ email: EmailSchema, ...LocalePreferenceShape }).strict();
export type ResendVerificationRequest = z.infer<typeof ResendVerificationRequestSchema>;
/**
 * NV-14 Revision 3: the body of POST /v1/auth/verify-email/password: the mailed token plus the password the token
 * holder chooses, which replaces any password a registrant set at sign-up. Required here; POST /v1/auth/verify-email
 * (the release before's page) stays token-only. The server applies the registration policy; the contract keeps
 * register's request bound. The schema documents the accepted shape and is not enforced at the route: the route
 * requires a string password within 1024 UTF-8 bytes, ignores extra keys, passes an empty password to the service's
 * policy (AUTH_INPUT_INVALID), and leaves a malformed token to the service (VERIFICATION_TOKEN_INVALID).
 */
export const VerifyEmailRequestSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  password: z.string().min(1).max(1024)
}).strict();
export type VerifyEmailRequest = z.infer<typeof VerifyEmailRequestSchema>;

export const REGISTRATION_PUBLIC_MESSAGE =
  "If this address can be registered, verification instructions will arrive. Check your spam folder." as const;
export const RESEND_VERIFICATION_PUBLIC_MESSAGE =
  "If this address is awaiting verification, new instructions will arrive. Check your spam folder." as const;
export const RegistrationVerificationAckSchema = z.object({
  message: z.literal(REGISTRATION_PUBLIC_MESSAGE), retry_after_seconds: z.literal(60)
}).strict();
export const ResendVerificationAckSchema = z.object({
  message: z.literal(RESEND_VERIFICATION_PUBLIC_MESSAGE), retry_after_seconds: z.literal(60)
}).strict();
export const VerificationAckSchema = z.union([RegistrationVerificationAckSchema, ResendVerificationAckSchema]);
export type VerificationAck = z.infer<typeof VerificationAckSchema>;

// Design note 2026-10-09 item 3: a used recovery code is never refilled; the strict shape refuses a replacement code.
export const AuthenticationResponseSchema = z.object({
  status: z.literal("authenticated"),
  csrf_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  session: SessionSchema
}).strict();
export type AuthenticationResponse = z.infer<typeof AuthenticationResponseSchema>;

const EncodedValueSchema = z.string().min(1).max(32768).regex(/^[A-Za-z0-9_-]+$/u);
const CredentialIdSchema = z.string().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/u);
const HandleSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
export const BeginTotpEnrollmentRequestSchema = z.union([
  z.object({ enrollment_token: HandleSchema }).strict(),
  z.object({ step_up_grant: HandleSchema }).strict()
]);
export type BeginTotpEnrollmentRequest = z.infer<typeof BeginTotpEnrollmentRequestSchema>;
export const CompleteTotpEnrollmentRequestSchema = z.object({ enrollment_token: HandleSchema, code: z.string().regex(/^\d{6}$/u) }).strict();
export type CompleteTotpEnrollmentRequest = z.infer<typeof CompleteTotpEnrollmentRequestSchema>;
export const TotpEnrollmentOptionsResponseSchema = z.object({
  status: z.literal("verification_required"), secret: z.string().regex(/^[A-Z2-7]{32}$/u),
  otpauthUri: z.string().startsWith("otpauth://totp/"), enrollment_token: HandleSchema, expires_at: z.iso.datetime()
}).strict();
export type TotpEnrollmentOptionsResponse = z.infer<typeof TotpEnrollmentOptionsResponseSchema>;
export const TotpEnrollmentResponseSchema = z.union([AuthenticationResponseSchema, z.object({ status: z.literal("enrolled") }).strict()]);
export type TotpEnrollmentResponse = z.infer<typeof TotpEnrollmentResponseSchema>;
/**
 * POST /v1/auth/login, first step's answer. `email_code`: the account may finish with a code emailed to its sign-in
 * address (POST /v1/auth/login/email-code/send, then …/complete); it is offered only after a password, never after a
 * provider's first step, and is the last choice a page shows.
 */
export const LoginContinuationResponseSchema = z.object({ status: z.literal("mfa_required"), challenge_token: HandleSchema,
  available_methods: z.array(z.enum(["passkey", "totp", "recovery_code", "email_code"])).min(1).max(4)
}).strict();
export type LoginContinuationResponse = z.infer<typeof LoginContinuationResponseSchema>;
/**
 * POST /v1/auth/login, first step. `turnstile_token` is the sign-in widget's proof (action
 * "login"): the server requires it only while TURNSTILE_LOGIN_REQUIRED is on (2026-10-09).
 */
export const LoginBeginRequestSchema = z.object({
  email: z.string().min(1).max(320), password: z.string().min(1).max(1024),
  turnstile_token: TurnstileTokenSchema.optional()
}).strict();
export type LoginBeginRequest = z.infer<typeof LoginBeginRequestSchema>;
/**
 * POST /v1/auth/login, second step: bound to the first by its challenge, so it carries no proof. `remember_device` (0208):
 * the person ticked "Remember this device for 30 days"; honoured only for an authenticator code, never a recovery code.
 */
export const LoginCompleteRequestSchema = z.object({ challenge_token: HandleSchema, code: z.string().min(1).max(64), remember_device: z.boolean().optional() }).strict();
export type LoginCompleteRequest = z.infer<typeof LoginCompleteRequestSchema>;
/** How long an emailed sign-in code works, counted from when it was sent; the sign-in ends with it (database step 0200). */
export const EMAIL_SIGN_IN_CODE_LIFETIME_SECONDS = 600 as const;
/** The least time between two codes for one sign-in. */
export const EMAIL_SIGN_IN_CODE_RESEND_SECONDS = 60 as const;
/** Wrong tries one code takes; the fifth wrong one ends it, and a new code must be asked for. */
export const EMAIL_SIGN_IN_CODE_TRIES = 5 as const;
/** Codes one sign-in may ask for, and codes one account may be sent in any 24 hours. */
export const EMAIL_SIGN_IN_CODES_PER_SIGN_IN = 3 as const;
export const EMAIL_SIGN_IN_CODES_PER_DAY = 10 as const;
/** An emailed code is six digits; leading zeros count. */
export const EMAIL_SIGN_IN_CODE_PATTERN = /^\d{6}$/u;
/**
 * POST /v1/auth/login/email-code/send: the challenge the first step answered (the password is proven), from the browser
 * that typed it. A code is emailed to the sign-in address; asking again ends the code before. Refusals: 401
 * AUTH_CREDENTIALS_INVALID for every sign-in that may not have a code, 429 MFA_RATE_LIMITED for a limit.
 */
export const EmailSignInCodeSendRequestSchema = z.object({ challenge_token: HandleSchema }).strict();
export type EmailSignInCodeSendRequest = z.infer<typeof EmailSignInCodeSendRequestSchema>;
/**
 * `expires_at`: when this code and the sign-in end. `resend_after`: from when another code may be asked for, or null when
 * this sign-in may have no more (three sent, the account's daily ten reached, or no time left before it ends).
 */
export const EmailSignInCodeSentResponseSchema = z.object({
  status: z.literal("code_sent"), expires_at: z.iso.datetime(), resend_after: z.iso.datetime().nullable()
}).strict();
export type EmailSignInCodeSentResponse = z.infer<typeof EmailSignInCodeSentResponseSchema>;
/**
 * POST /v1/auth/login/email-code/complete: the six digits the person typed. Answered as the other sign-ins are
 * (AuthenticationResponse, the session's cookies). A wrong code is 401 AUTH_CREDENTIALS_INVALID; 429 MFA_RATE_LIMITED
 * when the code's tries or the sign-in budget are used up (ask for a new code).
 */
export const EmailSignInCodeCompleteRequestSchema = z.object({ challenge_token: HandleSchema, code: z.string().regex(EMAIL_SIGN_IN_CODE_PATTERN), remember_device: z.boolean().optional() }).strict();
export type EmailSignInCodeCompleteRequest = z.infer<typeof EmailSignInCodeCompleteRequestSchema>;
/**
 * Remember this device (0208). How long a remembered browser skips the second step after its password, counted from when it
 * was remembered; using it does not extend it. A changed password, emailed codes switched off (for a browser remembered with
 * one), "Forget remembered devices" or "Sign out everywhere" end it sooner.
 */
export const REMEMBERED_DEVICE_DAYS = 30 as const;
/**
 * POST /v1/auth/login, first step, on a remembered browser: the session itself (AuthenticationResponse, status 200) instead of
 * the second step (LoginContinuationResponse, status 202).
 */
export const LoginBeginResponseSchema = z.union([LoginContinuationResponseSchema, AuthenticationResponseSchema]);
export type LoginBeginResponse = z.infer<typeof LoginBeginResponseSchema>;
/** GET /v1/auth/remembered-devices: how many browsers the signed-in account has remembered and not yet ended. */
export const RememberedDevicesResponseSchema = z.object({ remembered: z.number().int().min(0).max(10) }).strict();
export type RememberedDevicesResponse = z.infer<typeof RememberedDevicesResponseSchema>;
/** DELETE /v1/auth/remembered-devices: every one forgotten, and this browser's device cookie cleared. */
export const ForgottenRememberedDevicesResponseSchema = z.object({ forgotten: z.number().int().min(0) }).strict();
export type ForgottenRememberedDevicesResponse = z.infer<typeof ForgottenRememberedDevicesResponseSchema>;
/** POST /v1/auth/recovery/start; `turnstile_token` (action "account-recovery") as for sign-in, under TURNSTILE_RECOVERY_REQUIRED. */
export const RecoveryStartRequestSchema = z.object({ email: z.string().min(1).max(320), turnstile_token: TurnstileTokenSchema.optional() }).strict();
export type RecoveryStartRequest = z.infer<typeof RecoveryStartRequestSchema>;

const TransportSchema = z.enum(["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"]);
const TransportsSchema = z.array(TransportSchema).max(7).refine((values) => new Set(values).size === values.length);
const AttachmentSchema = z.enum(["platform", "cross-platform"]);
const ExtensionResultsSchema = z.object({
  credProps: z.object({ rk: z.boolean().optional() }).strict().optional()
}).strict();
const CredentialDescriptorSchema = z.object({
  id: CredentialIdSchema, type: z.literal("public-key"), transports: TransportsSchema.optional()
}).strict();
function ceremonyBodyBound(value: unknown, context: z.RefinementCtx): void {
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 32768) {
    context.addIssue({ code: "custom", message: "Consumer WebAuthn body exceeds 32 KiB" });
  }
}

/** Browser JSON convenience fields are data; only server verification can establish authority. */
export const ConsumerRegistrationCredentialSchema = z.object({
  id: CredentialIdSchema, rawId: CredentialIdSchema, type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: EncodedValueSchema, attestationObject: EncodedValueSchema,
    transports: TransportsSchema.optional(),
    publicKeyAlgorithm: z.number().int().min(-65536).max(65536).optional(),
    publicKey: EncodedValueSchema.optional(), authenticatorData: EncodedValueSchema.optional()
  }).strict(),
  clientExtensionResults: ExtensionResultsSchema,
  authenticatorAttachment: AttachmentSchema.optional()
}).strict().superRefine(ceremonyBodyBound);
export type ConsumerRegistrationCredential = z.infer<typeof ConsumerRegistrationCredentialSchema>;
export const ConsumerAuthenticationCredentialSchema = z.object({
  id: CredentialIdSchema, rawId: CredentialIdSchema, type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: EncodedValueSchema, authenticatorData: EncodedValueSchema, signature: EncodedValueSchema,
    userHandle: EncodedValueSchema.optional()
  }).strict(),
  clientExtensionResults: ExtensionResultsSchema,
  authenticatorAttachment: AttachmentSchema.optional()
}).strict().superRefine(ceremonyBodyBound);
export type ConsumerAuthenticationCredential = z.infer<typeof ConsumerAuthenticationCredentialSchema>;

export const ConsumerRegistrationOptionsSchema = z.object({
  challenge: HandleSchema,
  rp: z.object({ id: z.string().min(1).max(253), name: z.string().min(1).max(128) }).strict(),
  user: z.object({
    id: z.string().min(1).max(86).regex(/^[A-Za-z0-9_-]+$/u),
    name: z.string().min(1).max(254), displayName: z.string().min(1).max(254)
  }).strict(),
  pubKeyCredParams: z.array(z.object({
    type: z.literal("public-key"), alg: z.number().int().min(-65536).max(65536)
  }).strict()).min(1).max(16),
  timeout: z.number().int().positive().max(300000).optional(),
  attestation: z.literal("none").optional(),
  authenticatorSelection: z.object({
    userVerification: z.literal("required"),
    residentKey: z.enum(["preferred", "required"]).optional(), requireResidentKey: z.boolean().optional(),
    authenticatorAttachment: AttachmentSchema.optional()
  }).strict(),
  excludeCredentials: z.array(CredentialDescriptorSchema).max(100).optional(),
  extensions: z.object({ credProps: z.boolean().optional() }).strict().optional(),
  hints: z.array(z.enum(["security-key", "client-device", "hybrid"])).max(3).optional()
}).strict();
export type ConsumerRegistrationOptions = z.infer<typeof ConsumerRegistrationOptionsSchema>;
export const ConsumerAuthenticationOptionsSchema = z.object({
  challenge: HandleSchema, rpId: z.string().min(1).max(253),
  timeout: z.number().int().positive().max(300000).optional(),
  userVerification: z.literal("required"),
  allowCredentials: z.array(CredentialDescriptorSchema).max(100).optional(),
  hints: z.array(z.enum(["security-key", "client-device", "hybrid"])).max(3).optional()
}).strict();
export type ConsumerAuthenticationOptions = z.infer<typeof ConsumerAuthenticationOptionsSchema>;
export const PasskeyRegistrationOptionsResponseSchema = z.object({
  challenge_handle: HandleSchema, expires_at: z.iso.datetime(), options: ConsumerRegistrationOptionsSchema
}).strict().superRefine(ceremonyBodyBound);
export type PasskeyRegistrationOptionsResponse = z.infer<typeof PasskeyRegistrationOptionsResponseSchema>;
export const PasskeyAuthenticationOptionsResponseSchema = z.object({
  challenge_handle: HandleSchema, expires_at: z.iso.datetime(), options: ConsumerAuthenticationOptionsSchema
}).strict().superRefine(ceremonyBodyBound);
export type PasskeyAuthenticationOptionsResponse = z.infer<typeof PasskeyAuthenticationOptionsResponseSchema>;

export const BeginPasskeyEnrollmentRequestSchema = z.union([
  z.object({enrollment_token:HandleSchema}).strict(), z.object({step_up_grant:HandleSchema}).strict()
]);
export const CompletePasskeyEnrollmentRequestSchema = z.object({
  challenge_handle:HandleSchema, credential:ConsumerRegistrationCredentialSchema, label:z.string().trim().min(1).max(128).optional()
}).strict().superRefine(ceremonyBodyBound);
export const BeginPasskeyLoginRequestSchema = z.object({continuation_token:HandleSchema.optional()}).strict();
export const CompletePasskeyLoginRequestSchema = z.object({challenge_handle:HandleSchema,credential:ConsumerAuthenticationCredentialSchema}).strict().superRefine(ceremonyBodyBound);
export const PasskeyEnrollmentResponseSchema = z.union([AuthenticationResponseSchema,z.object({status:z.literal("enrolled")}).strict()]);
export type BeginPasskeyEnrollmentRequest=z.infer<typeof BeginPasskeyEnrollmentRequestSchema>;
export type CompletePasskeyEnrollmentRequest=z.infer<typeof CompletePasskeyEnrollmentRequestSchema>;
export type BeginPasskeyLoginRequest=z.infer<typeof BeginPasskeyLoginRequestSchema>;
export type CompletePasskeyLoginRequest=z.infer<typeof CompletePasskeyLoginRequestSchema>;
export type PasskeyEnrollmentResponse=z.infer<typeof PasskeyEnrollmentResponseSchema>;


export const ConsumerRecoveryProveRequestSchema=z.object({token:HandleSchema,recovery_code:z.string().min(1).max(128),method:z.enum(['passkey','totp'])}).strict();
export const ConsumerRecoveryProofResponseSchema=z.object({status:z.literal('RECOVERY_ENROLL_ONLY'),available_methods:z.array(z.enum(['passkey','totp'])).min(1).max(2),totp_unavailable_reason:z.literal('PASSWORD_UNAVAILABLE').nullable(),recovery_capability:HandleSchema,expires_at:z.iso.datetime()}).strict();
export const RecoveryEnrollmentBeginRequestSchema=z.object({recovery_capability:HandleSchema,method:z.enum(['passkey','totp'])}).strict();
export const RecoveryEnrollmentCompleteRequestSchema=z.union([
 z.object({recovery_capability:HandleSchema,challenge_handle:HandleSchema,credential:ConsumerRegistrationCredentialSchema,label:z.string().trim().min(1).max(128).optional()}).strict(),
 z.object({recovery_capability:HandleSchema,challenge_handle:HandleSchema,code:z.string().regex(/^\d{6}$/)}).strict()
]);
export const RecoveryEnrollmentOptionsResponseSchema=z.union([
 PasskeyRegistrationOptionsResponseSchema.extend({method:z.literal('passkey')}),
 z.object({method:z.literal('totp'),challenge_handle:HandleSchema,secret:z.string().regex(/^[A-Z2-7]{32}$/),otpauthUri:z.string().startsWith('otpauth://totp/'),expires_at:z.iso.datetime()}).strict()
]);
const evidenceFields={locale:CatalogLocaleCodeSchema,terms:LegalDocumentPairSchema,privacy:LegalDocumentPairSchema,terms_accepted:z.literal(true),privacy_acknowledged:z.literal(true),adult_affirmed:z.literal(true),age_confirmed:z.literal(true).optional()};
export const PendingOnboardingStatusRequestSchema=z.object({enrollment_token:HandleSchema,locale:CatalogLocaleCodeSchema}).strict();
export const PendingOnboardingCompleteRequestSchema=z.object({enrollment_token:HandleSchema,...evidenceFields}).strict();
export const RecoveryEvidenceStatusRequestSchema=z.object({recovery_capability:HandleSchema,locale:CatalogLocaleCodeSchema}).strict();
export const RecoveryEvidenceCompleteRequestSchema=z.object({recovery_capability:HandleSchema,...evidenceFields}).strict();
export const OnboardingRequirementsResponseSchema=z.object({status:z.enum(['pending_mfa','RECOVERY_ENROLL_ONLY']),country:z.string().nullable(),age_confirmation_required:z.boolean(),legal_acceptance_required:z.boolean(),terms:LegalDocumentPairSchema.extend({locale:CatalogLocaleCodeSchema,url:z.string()}),privacy:LegalDocumentPairSchema.extend({locale:CatalogLocaleCodeSchema,url:z.string()})}).strict();
export type ConsumerRecoveryProveRequest=z.infer<typeof ConsumerRecoveryProveRequestSchema>;
export type RecoveryEnrollmentBeginRequest=z.infer<typeof RecoveryEnrollmentBeginRequestSchema>;
export type RecoveryEnrollmentCompleteRequest=z.infer<typeof RecoveryEnrollmentCompleteRequestSchema>;
export type PendingOnboardingStatusRequest=z.infer<typeof PendingOnboardingStatusRequestSchema>;
export type PendingOnboardingCompleteRequest=z.infer<typeof PendingOnboardingCompleteRequestSchema>;
export type RecoveryEvidenceStatusRequest=z.infer<typeof RecoveryEvidenceStatusRequestSchema>;
export type RecoveryEvidenceCompleteRequest=z.infer<typeof RecoveryEvidenceCompleteRequestSchema>;
export type ConsumerRecoveryProofResponse=z.infer<typeof ConsumerRecoveryProofResponseSchema>;
export type RecoveryEnrollmentOptionsResponse=z.infer<typeof RecoveryEnrollmentOptionsResponseSchema>;
export type OnboardingRequirementsResponse=z.infer<typeof OnboardingRequirementsResponseSchema>;
export const consumerAuthContractSchemas = Object.freeze({
 ConsumerRecoveryProveRequestSchema,ConsumerRecoveryProofResponseSchema,RecoveryEnrollmentBeginRequestSchema,RecoveryEnrollmentCompleteRequestSchema,RecoveryEnrollmentOptionsResponseSchema,PendingOnboardingStatusRequestSchema,PendingOnboardingCompleteRequestSchema,RecoveryEvidenceStatusRequestSchema,RecoveryEvidenceCompleteRequestSchema,OnboardingRequirementsResponseSchema,
  BeginTotpEnrollmentRequestSchema, CompleteTotpEnrollmentRequestSchema, TotpEnrollmentOptionsResponseSchema, TotpEnrollmentResponseSchema, LoginContinuationResponseSchema,
  LoginBeginRequestSchema, LoginCompleteRequestSchema, RecoveryStartRequestSchema,
  EmailSignInCodeSendRequestSchema, EmailSignInCodeSentResponseSchema, EmailSignInCodeCompleteRequestSchema,
  LoginBeginResponseSchema, RememberedDevicesResponseSchema, ForgottenRememberedDevicesResponseSchema,
  BeginPasskeyEnrollmentRequestSchema, CompletePasskeyEnrollmentRequestSchema, BeginPasskeyLoginRequestSchema, CompletePasskeyLoginRequestSchema, PasskeyEnrollmentResponseSchema,
  CatalogLocaleCodeSchema, LocaleCodeSchema, RegisterRequestSchema, ResendVerificationRequestSchema, VerifyEmailRequestSchema,
  RegistrationVerificationAckSchema, ResendVerificationAckSchema, VerificationAckSchema, AuthenticationResponseSchema,
  ConsumerRegistrationCredentialSchema, ConsumerAuthenticationCredentialSchema,
  ConsumerRegistrationOptionsSchema, ConsumerAuthenticationOptionsSchema,
  PasskeyRegistrationOptionsResponseSchema, PasskeyAuthenticationOptionsResponseSchema
});
