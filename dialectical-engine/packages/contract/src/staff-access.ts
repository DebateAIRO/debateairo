import { z } from "zod";
import type { ActionBinding, Reason, SecurityReceipt, StaffCapability, DelegatedStaffCapability, StaffDisableMode } from "@debateai/kernel";
import { PublicationReviewAuditEventSchema } from "./publication-review.js";
import { FailedTaskEndRequestSchema, FailedTaskEndResponseSchema, FailedTaskReopenCodeRequestSchema, FailedTaskReopenCodeResponseSchema,
    FailedTaskReopenParamsSchema, FailedTaskReopenRequestSchema, FailedTaskReopenResponseSchema, FailedTasksPageSchema, FailedTasksQuerySchema } from "./failed-tasks.js";
import { FailedTaskContentParamsSchema, FailedTaskContentSchema, FailedTaskOpenParamsSchema, FailedTaskOpenRequestSchema, FailedTaskOpenedSchema,
    TeamAlarmsPageSchema, TeamAlarmsQuerySchema } from "./failed-task-door.js";
import { GATE_NAMES } from "./gate-names.js";
import { RightNowPageSchema } from "./right-now.js";
export const StaffCapabilitySchema = z.enum([
    "TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE", "ALLOWANCE_WRITE", "PUBLICATION_REVIEW", "THREAT_REPORT"
]) satisfies z.ZodType<StaffCapability>;
const DelegatedStaffCapabilitySchema = z.enum(["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE", "PUBLICATION_REVIEW", "THREAT_REPORT"]) satisfies z.ZodType<DelegatedStaffCapability>;
export const DelegatedStaffCapabilitiesSchema = z.array(DelegatedStaffCapabilitySchema).max(5)
    .refine((values) => new Set(values).size === values.length, "Capabilities must be unique");
export const ActiveStaffCapabilitiesSchema = z.array(z.enum([
    "TEAM_READ", "TEAM_INVITE", "TEAM_GRANT", "TEAM_DISABLE", "AUDIT_READ", "EMERGENCY_DISABLE", "PUBLICATION_REVIEW", "THREAT_REPORT"
])).max(8).refine((values) => new Set(values).size === values.length, "Capabilities must be unique");
export const StaffActionSchema = z.enum([
    "TEAM_INVITE", "INVITATION_ACCEPT", "TEAM_GRANT", "TEAM_DISABLE", "EMERGENCY_DISABLE",
    "CREDENTIAL_REGISTER", "CREDENTIAL_REVOKE", "PUBLICATION_REVIEW_APPROVE", "PUBLICATION_REVIEW_REFUSE",
    "THREAT_REPORT_REPORTED", "THREAT_REPORT_NOT_REPORTED",
    "TEAM_LIMIT_SET", "TEAM_LIMIT_PARTNER_GRANT", "TEAM_LIMIT_PARTNER_REVOKE", "TEAM_PRACTICE_RECORD",
    "PUBLIC_REVIEW_HIDE", "PUBLIC_REVIEW_STEP", "PUBLIC_REPORT_DISMISS"
]);
const RevisionSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/u);
const OpaqueHandleSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
const CredentialIdSchema = z.string().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/u);
const TicketReferenceSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u);
export type ReasonWire = Omit<Reason, "ticketRef"> & {
    ticket_ref?: Reason["ticketRef"];
};
export const ReasonSchema = z.object({
    code: z.enum(["TEAM_ONBOARDING", "GRANT_CHANGE", "OFFBOARDING", "SECURITY_RESPONSE", "KEY_MAINTENANCE", "FUNDING_APPROVAL"]),
    ticket_ref: TicketReferenceSchema.optional()
}).strict() satisfies z.ZodType<ReasonWire>;
export type ActionBindingWire = {
    action: ActionBinding["action"];
    target_id: ActionBinding["targetId"];
    body_sha256: ActionBinding["bodySha256"];
    expected_revision: ActionBinding["expectedRevision"];
    operation_id: ActionBinding["operationId"];
};
export const ActionBindingSchema = z.object({
    action: StaffActionSchema, target_id: z.uuid(), body_sha256: DigestSchema,
    expected_revision: RevisionSchema, operation_id: z.uuid()
}).strict() satisfies z.ZodType<ActionBindingWire>;
export type SecurityReceiptWire = {
    operation_id: SecurityReceipt["operationId"];
    outcome: SecurityReceipt["outcome"];
    recorded_at: string;
};
export const SecurityReceiptSchema = z.object({
    operation_id: z.uuid(), outcome: z.literal("COMPLETED"), recorded_at: z.iso.datetime()
}).strict() satisfies z.ZodType<SecurityReceiptWire>;
const FreshFactorShape = { password: z.string().min(1).max(1024), totp_code: z.string().regex(/^[0-9]{6}$/u) };
export const StaffPrerequisiteStepUpRequestSchema = z.discriminatedUnion("purpose", [
    z.object({ purpose: z.literal("KEY_PREREGISTRATION"), ...FreshFactorShape }).strict(),
    z.object({ purpose: z.literal("OWNER_POSSESSION"), ...FreshFactorShape,
        command_id: z.uuid(), command_nonce: OpaqueHandleSchema }).strict()
]);
/** Ordinary rotated cookies travel through the existing transport, never in this DTO. */
export const StaffPrerequisiteResponseSchema = z.object({
    prerequisite_handle: OpaqueHandleSchema, expires_at: z.iso.datetime()
}).strict();
export const StaffEnrollmentResponseSchema = z.object({
    user_id: z.uuid(), readiness: z.object({
        account_active: z.boolean(), email_verified: z.boolean(), totp_active: z.boolean(), security_hold: z.boolean(),
        verified_credential_count: RevisionSchema, owner_credential_requirement_met: z.boolean(), delegated_credential_requirement_met: z.boolean()
    }).strict()
}).strict();
export const FundedStaffEnrollmentResponseSchema = StaffEnrollmentResponseSchema.extend({funding_policy_version:z.literal(1)}).strict();
export const SelectedStaffEnrollmentResponseSchema = z.union([StaffEnrollmentResponseSchema,FundedStaffEnrollmentResponseSchema]);
const TransportSchema = z.enum(["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"]);
const TransportsSchema = z.array(TransportSchema).max(7).refine((values) => new Set(values).size === values.length);
const EncodedCeremonyValueSchema = z.string().min(1).max(32768).regex(/^[A-Za-z0-9_-]+$/u);
const ExtensionResultsSchema = z.object({ credProps: z.object({ rk: z.boolean().optional() }).strict().optional() }).strict();
export const WebAuthnRegistrationCredentialSchema = z.object({
    id: CredentialIdSchema, rawId: CredentialIdSchema, type: z.literal("public-key"),
    response: z.object({ clientDataJSON: EncodedCeremonyValueSchema, attestationObject: EncodedCeremonyValueSchema,
        transports: TransportsSchema.optional(), publicKeyAlgorithm: z.union([z.literal(-7), z.literal(-257)]).optional(),
        publicKey: EncodedCeremonyValueSchema.optional(), authenticatorData: EncodedCeremonyValueSchema.optional() }).strict(),
    clientExtensionResults: ExtensionResultsSchema,
    authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional()
}).strict();
export const WebAuthnAuthenticationCredentialSchema = z.object({
    id: CredentialIdSchema, rawId: CredentialIdSchema, type: z.literal("public-key"),
    response: z.object({ clientDataJSON: EncodedCeremonyValueSchema, authenticatorData: EncodedCeremonyValueSchema,
        signature: EncodedCeremonyValueSchema, userHandle: EncodedCeremonyValueSchema.nullable().optional() }).strict(),
    clientExtensionResults: ExtensionResultsSchema,
    authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional()
}).strict();
function ceremonyBodyBound(value: unknown, context: z.RefinementCtx): void {
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 32768) {
        context.addIssue({ code: "custom", message: "Ceremony body exceeds the sealed 32 KiB bound" });
    }
}
export const StaffRegistrationOptionsRequestSchema = z.union([
    z.object({ prerequisite_handle: OpaqueHandleSchema }).strict(),
    z.object({ proof_handle: OpaqueHandleSchema, operation_id: z.uuid() }).strict()
]);
export const StaffRegistrationVerifyRequestSchema = z.object({
    challenge_handle: OpaqueHandleSchema, credential: WebAuthnRegistrationCredentialSchema
}).strict().superRefine(ceremonyBodyBound);
/** Only its own authenticated registrant receives the verified public credential identifier. */
export const StaffRegistrationResponseSchema = z.object({ receipt: SecurityReceiptSchema, credentialId: CredentialIdSchema }).strict();
export const StaffElevationOptionsRequestSchema = z.object({}).strict();
export const StaffAuthenticationVerifyRequestSchema = z.object({
    challenge_handle: OpaqueHandleSchema, credential: WebAuthnAuthenticationCredentialSchema
}).strict().superRefine(ceremonyBodyBound);
/** Own display metadata only, produced after verified elevation and session issuance. */
export const StaffElevationResponseSchema = z.object({
    staff_id: z.uuid(), capabilities: ActiveStaffCapabilitiesSchema, grant_revision: RevisionSchema, expires_at: z.iso.datetime()
}).strict();
/** Business inputs only: the server derives every binding field and digest. */
const ActionMutationShape = { expected_revision: RevisionSchema, operation_id: z.uuid(), reason: ReasonSchema };
/**
 * Decision 24: the new amount, and the amount and log revision the person is looking at (0 and 0 before any limit), so a page or a
 * ceremony made against another value never applies. Whole micros; made-up numbers only in examples.
 */
const TeamLimitMicrosSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const TeamLimitSetShape = { amount_micros: TeamLimitMicrosSchema, current_micros: TeamLimitMicrosSchema, expected_revision: RevisionSchema, operation_id: z.uuid() };
const TeamPracticeShape = { practice_ref: z.uuid(), charge_micros: TeamLimitMicrosSchema, operation_id: z.uuid() };
/**
 * Decision 33: a public debate under review. Each passkey is bound to the debate, the step, the piece and the log's revision (and to the text's digest for a correction, whose words never enter the proof).
 */
export const PublicReviewPieceKindSchema = z.enum(["SNAPSHOT", "UPDATE", "REPORT", "DIG"]);
export const PublicReviewStepSchema = z.enum(["REPUBLISH", "REMOVE_DIG", "PUT_BACK", "CORRECT", "HIDE_REPORT", "DECIDE"]);
/**
 * The DSA notices (migration 0157; DSA Art 17(3)): what a statement of reasons needs from each step. The ground is one or more fixed codes (Terms §7's rules, or
 * the law), never free text; the source says where the facts came from (the Report button names its report). A removal, a hidden report, a correction and
 * DECIDE (the final ground of a debate that stays hidden) need all of it and the facts a person typed; a hide may carry a suspected ground and a source, and
 * never waits for them; a re-publish and a put-back carry none. The facts' words never enter the proof: their digest does, as a correction's text.
 */
export const ModerationGroundSchema = z.enum(["UNLAWFUL", "HATE_SPEECH", "WEAPONS_OR_DRUGS", "SUICIDE_OR_HARM", "RELIGIOUS_INSULT", "PERSONAL_DATA", "ILLEGAL"]);
export type ModerationGround = z.infer<typeof ModerationGroundSchema>;
export const ModerationSourceSchema = z.enum(["REPORT_BUTTON", "EMAIL_NOTICE", "OWN_INITIATIVE", "AUTHORITY_ORDER"]);
export type ModerationSource = z.infer<typeof ModerationSourceSchema>;
const ModerationGroundsSchema = z.array(ModerationGroundSchema).max(7).refine((grounds) => new Set(grounds).size === grounds.length, "MODERATION_GROUND_REPEATED");
const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/u);
const ModerationFactsSchema = z.string().trim().min(1).max(4000);
/** 0172 (M7; DSA Art 17(3)(d)): the law an ILLEGAL ground relies on, as a person types it (3-200 characters once trimmed). The request takes any length up to
 * 1000 so that a wrong one is refused by name (MODERATION_GROUND_LAW_INVALID); the passkey's intent takes only a whole one. Never in a mail. */
export const ModerationLawSchema = z.string().trim().min(3).max(200);
const PublicReviewPointerSchema = z.string().regex(/^(\/[A-Za-z0-9_]{1,64}){1,12}$/u);
const PublicReviewGroundShape = { grounds: ModerationGroundsSchema, source: ModerationSourceSchema.nullable(), flag_id: z.uuid().nullable() };
const PublicReviewHideShape = { publication_ref: z.uuid(), expected_revision: RevisionSchema, operation_id: z.uuid(), ...PublicReviewGroundShape };
const PublicReviewStepShape = { ...PublicReviewHideShape, step: PublicReviewStepSchema, piece_kind: PublicReviewPieceKindSchema.nullable(), piece_id: z.uuid().nullable(),
    pointer: PublicReviewPointerSchema.nullable(), text_sha256: Sha256HexSchema.nullable(), facts_sha256: Sha256HexSchema.nullable(), law: ModerationLawSchema.nullable() };
/** 0157 (D4): a close of a report: NO_BREACH (nothing to act on) or ACTED (a person acted on it). The reporter is told which. */
export const PublicFlagOutcomeSchema = z.enum(["NO_BREACH", "ACTED"]);
export type PublicFlagOutcome = z.infer<typeof PublicFlagOutcomeSchema>;
/** An account's address as a person types it on the Team page, so that the server finds the account: only its rough shape is asked. */
const TypedAccountAddressSchema = z.string().trim().min(3).max(320).regex(/^[^@\s]+@[^@\s]+$/u);
/**
 * The preview's approved buyers (migration 0186): the Owner allows an account to buy while the site is open with test
 * payments, or stops it. The address is typed on the Owner's page and travels only in a POST body; the server turns it
 * into the account and binds the proof to the account, never to the address. A removal names the row by its ref.
 */
const PreviewBuyerAddShape = { address: TypedAccountAddressSchema, expected_revision: RevisionSchema, operation_id: z.uuid() };
const PreviewBuyerRemoveShape = { buyer_ref: z.uuid(), expected_revision: RevisionSchema, operation_id: z.uuid() };
/**
 * The Owner's permit for a locked-out account (migration 0188): the Owner approves or refuses one ask, named by its ref.
 * The proof binds the decision, the ask, its account and the revision the page showed. No address is typed or sent.
 */
const RecoveryPermitRevisionSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const RecoveryPermitDecisionShape = { request_ref: z.uuid(), expected_revision: RecoveryPermitRevisionSchema, operation_id: z.uuid() };
export { GATE_NAMES };
export const GateNameSchema = z.enum(GATE_NAMES);
export type GateName = z.infer<typeof GateNameSchema>;
/** A moment as the gate writes it (ISO 8601 with its offset), passed on byte for byte: a re-open names the halt by it. */
export const GateInstantSchema = z.string().min(20).max(40)
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u);
/** A halt reason as the gate writes it: a short lower-case code. */
export const GateHaltReasonSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);
/** The Owner's re-open of a halted gate: bound to the gate, the halt it means (its time and reason) and the operation. */
const GateReopenShape = { gate: GateNameSchema, halted_at: GateInstantSchema, reason: GateHaltReasonSchema, operation_id: z.uuid() };
export const StaffActionIntentSchema = z.discriminatedUnion("action", [
    z.object({ action: z.literal("TEAM_INVITE"), target_user_id: z.uuid(), capabilities: DelegatedStaffCapabilitiesSchema, ...ActionMutationShape }).strict(),
    z.object({ action: z.literal("TEAM_GRANT"), target_staff_id: z.uuid(), capabilities: DelegatedStaffCapabilitiesSchema, ...ActionMutationShape }).strict(),
    z.object({ action: z.literal("TEAM_DISABLE"), target_staff_id: z.uuid(), mode: z.literal("OFFBOARD"), ...ActionMutationShape }).strict(),
    z.object({ action: z.literal("EMERGENCY_DISABLE"), target_staff_id: z.uuid(), mode: z.literal("COMPROMISE"), ...ActionMutationShape }).strict(),
    z.object({ action: z.literal("CREDENTIAL_REGISTER"), operation_id: z.uuid() }).strict(),
    z.object({ action: z.literal("PUBLICATION_REVIEW_APPROVE"), review_ref: z.uuid(), operation_id: z.uuid() }).strict(),
    z.object({ action: z.literal("PUBLICATION_REVIEW_REFUSE"), review_ref: z.uuid(), reason: z.string().trim().min(1).max(500), operation_id: z.uuid() }).strict(),
    z.object({ action: z.literal("TEAM_LIMIT_SET"), ...TeamLimitSetShape }).strict(),
    z.object({ action: z.literal("TEAM_LIMIT_PARTNER_GRANT"), target_staff_id: z.uuid(), ...ActionMutationShape }).strict(),
    z.object({ action: z.literal("TEAM_LIMIT_PARTNER_REVOKE"), target_staff_id: z.uuid(), ...ActionMutationShape }).strict(),
    z.object({ action: z.literal("TEAM_PRACTICE_RECORD"), ...TeamPracticeShape }).strict(),
    z.object({ action: z.literal("PUBLIC_REVIEW_HIDE"), ...PublicReviewHideShape }).strict(),
    z.object({ action: z.literal("PUBLIC_REVIEW_STEP"), ...PublicReviewStepShape }).strict(),
    // 0157 (D4): the close says what the person found; it is bound into the passkey's body.
    z.object({ action: z.literal("PUBLIC_REPORT_DISMISS"), flag_id: z.uuid(), outcome: PublicFlagOutcomeSchema, operation_id: z.uuid() }).strict(),
    // 0186: both bound under the existing action TEAM_GRANT, which only the Owner holds; the change is in the proof's body.
    z.object({ action: z.literal("PREVIEW_BUYER_ADD"), ...PreviewBuyerAddShape }).strict(),
    z.object({ action: z.literal("PREVIEW_BUYER_REMOVE"), ...PreviewBuyerRemoveShape }).strict(),
    // 0188: both bound under the existing action TEAM_GRANT, which only the Owner holds; the decision and the ask are in the proof's body.
    z.object({ action: z.literal("RECOVERY_PERMIT_APPROVE"), ...RecoveryPermitDecisionShape }).strict(),
    z.object({ action: z.literal("RECOVERY_PERMIT_REFUSE"), ...RecoveryPermitDecisionShape }).strict(),
    // Bound under the existing action TEAM_GRANT, which only the Owner holds; the gate and the halt it means are in the proof's body.
    z.object({ action: z.literal("GATE_REOPEN"), ...GateReopenShape }).strict(),
    // 0235: both bound under the existing action TEAM_GRANT, which only the Owner holds; the change and the member are in the proof's body.
    z.object({ action: z.literal("AI_WORK_READER_GIVE"), target_staff_id: z.uuid(), operation_id: z.uuid() }).strict(),
    z.object({ action: z.literal("AI_WORK_READER_TAKE_BACK"), target_staff_id: z.uuid(), operation_id: z.uuid() }).strict(),
    // 0252: both bound under the existing action TEAM_GRANT, which only the Owner holds; the change and the member are in the proof's body.
    z.object({ action: z.literal("HELP_CHAT_READER_GIVE"), target_staff_id: z.uuid(), operation_id: z.uuid() }).strict(),
    z.object({ action: z.literal("HELP_CHAT_READER_TAKE_BACK"), target_staff_id: z.uuid(), operation_id: z.uuid() }).strict()
]);
export const StaffActionOptionsRequestSchema = z.object({ intent: StaffActionIntentSchema }).strict();
export const StaffActionVerifyRequestSchema = z.object({ intent: StaffActionIntentSchema,
    challenge_handle: OpaqueHandleSchema, credential: WebAuthnAuthenticationCredentialSchema
}).strict().superRefine(ceremonyBodyBound);
export const TeamLimitSetRequestSchema = z.object({ ...TeamLimitSetShape, proof_handle: OpaqueHandleSchema }).strict();
export const TeamLimitPartnerRequestSchema = z.object({ ...ActionMutationShape, proof_handle: OpaqueHandleSchema }).strict();
export const TeamPracticeRequestSchema = z.object({ ...TeamPracticeShape, proof_handle: OpaqueHandleSchema }).strict();
const TeamLimitLogEntrySchema = z.object({
    kind: z.enum(["LIMIT", "PARTNER_GRANTED", "PARTNER_REVOKED", "PRACTICE"]), at: z.iso.datetime({ offset: true }),
    amount_micros: TeamLimitMicrosSchema.optional(), previous_micros: TeamLimitMicrosSchema.nullable().optional(),
    actor_staff_id: z.uuid().nullable(), subject_staff_id: z.uuid().optional(),
    cause: z.enum(["OWNER_REVOKED", "STAFF_DISABLED", "ACCOUNT_ERASED", "OWNER_CHANGED"]).optional(),
    notice: z.enum(["NONE", "WAITING", "SENT", "FAILED"])
}).strict();
/** The private team panel: only the two accounts ever receive it. A null amount: no limit yet, so the team has no room. */
export const TeamLimitPageSchema = z.object({
    amount_micros: TeamLimitMicrosSchema.nullable(), revision: RevisionSchema, spent_micros: TeamLimitMicrosSchema, committed_micros: TeamLimitMicrosSchema,
    month_starts_at: z.iso.datetime({ offset: true }), month_ends_at: z.iso.datetime({ offset: true }), is_owner: z.boolean(),
    partner: z.object({ staff_id: z.uuid(), pseudonym: z.string().regex(/^staff-[0-9a-f]{32}$/u), grant_revision: RevisionSchema }).strict().nullable(),
    log: z.array(TeamLimitLogEntrySchema).max(100)
}).strict();
export type TeamLimitPage = z.infer<typeof TeamLimitPageSchema>;
export const PublicReviewHideRequestSchema = z.object({ expected_revision: RevisionSchema, operation_id: z.uuid(), ...PublicReviewGroundShape, proof_handle: OpaqueHandleSchema }).strict();
export const PublicReviewStepRequestSchema = z.object({ step: PublicReviewStepSchema, piece_kind: PublicReviewPieceKindSchema.nullable(), piece_id: z.uuid().nullable(),
    pointer: PublicReviewPointerSchema.nullable(), text: z.string().trim().min(1).max(20000).nullable(), expected_revision: RevisionSchema, operation_id: z.uuid(),
    ...PublicReviewGroundShape, facts: ModerationFactsSchema.nullable(), law: z.string().trim().max(1000).nullable(), proof_handle: OpaqueHandleSchema }).strict();
export type PublicReviewStepRequest = z.infer<typeof PublicReviewStepRequestSchema>;
const PublicReviewPieceSchema = z.object({ pointer: PublicReviewPointerSchema, original: z.string(), corrected: z.string().nullable() }).strict();
const PublicReviewLogEntrySchema = z.object({ revision: z.number().int().positive(), action: z.enum(["HIDE", "REPUBLISH", "REMOVE_DIG", "PUT_BACK", "CORRECT", "HIDE_REPORT"]), piece_kind: PublicReviewPieceKindSchema.nullable(),
    actor_staff_id: z.uuid(), at: z.iso.datetime({ offset: true }) }).strict();
/** The whole debate for the two accounts. The originals are here and nowhere else now: no-store, and each read is logged. */
export const PublicReviewPageSchema = z.object({
    publication_ref: z.uuid(), hidden: z.boolean(), revision: RevisionSchema, question: z.string(), published_at: z.iso.datetime({ offset: true }),
    snapshot_unreadable: z.boolean(), snapshot: z.array(PublicReviewPieceSchema),
    digs: z.array(z.object({ dig_run_id: z.uuid(), parent_run_id: z.uuid(), position_ref: z.string().nullable(), contributor: z.string().nullable(), contributed_at: z.iso.datetime({ offset: true }), removed: z.boolean() }).strict()),
    updates: z.array(z.object({ update_id: z.uuid(), update_seq: z.number().int().positive(), dig_run_id: z.uuid().nullable(), kind: z.enum(["PATH", "MAIN_ANSWER"]), position_ref: z.string().nullable(), recorded_at: z.iso.datetime({ offset: true }),
        state: z.enum(["ON_THE_PAGE", "ITS_DIG_REMOVED", "AFFECTED"]), before: z.string().nullable(), pieces: z.array(PublicReviewPieceSchema) }).strict()),
    reports: z.array(z.object({ report_id: z.uuid(), report_version: z.number().int().positive(), writer: z.string().nullable(), requested_at: z.iso.datetime({ offset: true }), recorded_at: z.iso.datetime({ offset: true }),
        state: z.enum(["ON_THE_PAGE", "HIDDEN", "AFFECTED"]), pieces: z.array(PublicReviewPieceSchema) }).strict()),
    log: z.array(PublicReviewLogEntrySchema)
}).strict();
export type PublicReviewPage = z.infer<typeof PublicReviewPageSchema>;
export const PublicReviewListSchema = z.object({
    hidden: z.array(z.object({ publication_ref: z.uuid(), hidden_at: z.iso.datetime({ offset: true }) }).strict()),
    log: z.array(PublicReviewLogEntrySchema.extend({ publication_ref: z.uuid() }).strict()).max(100)
}).strict();
export type PublicReviewList = z.infer<typeof PublicReviewListSchema>;
/** Decision 35: the Report button's queue, for the same two accounts. The reporter's name is here and nowhere else, and each read is logged. `claim` and `where` go null six months after a report closed. */
export const PublicFlagQueueSchema = z.object({ reports: z.array(z.object({
    flag_id: z.uuid(), publication_ref: z.uuid(), reporter: z.string().nullable(), state: z.enum(["CHECKING", "QUEUED", "NOT_FOUND", "HIDDEN"]), verdict: z.enum(["AGREE", "NOT_FOUND", "UNSURE", "UNAVAILABLE"]).nullable(), reason: z.enum(["CONTENT", "PERSONAL"]).nullable(),
    created_at: z.iso.datetime({ offset: true }), judged_at: z.iso.datetime({ offset: true }).nullable(), dismissed_at: z.iso.datetime({ offset: true }).nullable(), where: z.string().nullable(), claim: z.string().nullable(), debate_hidden: z.boolean(),
    /** 0157 (D4): what the close found; null while open, or closed by the release before's Dismiss. */
    outcome: PublicFlagOutcomeSchema.nullable(),
    /** 0172 (M6): a person's review step or decision that named the report closed it, as ACTED; the panel offers no Close on it. */
    closed_by_step: z.boolean() }).strict()).max(200) }).strict();
export type PublicFlagQueue = z.infer<typeof PublicFlagQueueSchema>;
export const PublicFlagDismissRequestSchema = z.object({ operation_id: z.uuid(), outcome: PublicFlagOutcomeSchema, proof_handle: OpaqueHandleSchema }).strict();
/** 0186: the Owner's look-up before the key is touched. The answer is the shortened address the page shows, or a refusal by name. */
export const PreviewBuyerFindRequestSchema = z.object({ address: TypedAccountAddressSchema }).strict();
const PreviewBuyerMaskedAddressSchema = z.string().min(4).max(400).regex(/^[^@\s]+@[^@\s]+$/u);
export const PreviewBuyerFindResponseSchema = z.object({ masked_address: PreviewBuyerMaskedAddressSchema }).strict();
export const PreviewBuyerAddRequestSchema = z.object({ ...PreviewBuyerAddShape, proof_handle: OpaqueHandleSchema }).strict();
export const PreviewBuyerRemoveRequestSchema = z.object({ expected_revision: RevisionSchema, operation_id: z.uuid(), proof_handle: OpaqueHandleSchema }).strict();
export const PreviewBuyerRefParamsSchema = z.object({ ref: z.uuid() }).strict();
/**
 * 0186: the Owner's list. `applies`: this API runs the site open to everyone with buying kept to listed accounts, so the
 * list counts now. `environment`: the payment system a listed account buys with, NETOPIA's sandbox (test payments) or
 * live (real money), the same value the billing answers carry. `team_count` and `cap`: the team line's accounts and the
 * most that may buy at once, the team included. Each row: the ref of its latest addition, the shortened address (null
 * when it cannot be read now) and since when. The full address and the account id never leave the server.
 */
export const PreviewBuyersPageSchema = z.object({
    applies: z.boolean(), environment: z.enum(["sandbox", "live"]),
    team_count: z.number().int().min(0).max(1000), cap: z.number().int().positive().max(1000), revision: RevisionSchema,
    buyers: z.array(z.object({ ref: z.uuid(), masked_address: PreviewBuyerMaskedAddressSchema.nullable(), since: z.iso.datetime({ offset: true }) }).strict()).max(1000)
}).strict();
export type PreviewBuyersPage = z.infer<typeof PreviewBuyersPageSchema>;
/** 0188: one decision of the Owner on one ask; the ask is the route's ref. */
export const RecoveryPermitDecideRequestSchema = z.object({ expected_revision: RecoveryPermitRevisionSchema, operation_id: z.uuid(), proof_handle: OpaqueHandleSchema }).strict();
export const RecoveryPermitRefParamsSchema = z.object({ ref: z.uuid() }).strict();
/**
 * 0188: the Owner's list of asks to get back into an account. Each row is facts the system knows and nothing the person
 * typed: the shortened sign-in address (null when it cannot be read now), where the ask stands (REQUESTED: the Owner
 * decides; WAITING: approved, the 72 hours and then the finish link's 7 days; OPENED: the finish link was used and the
 * new sign-in method is being set up), its times, when the account was made and last signed in, its sign-in methods,
 * whether a saved code is left, a security hold or a risk mark, whether it ever paid (null when that cannot be read
 * now) and how many asks it made before. `approved_today` of `daily_cap`: the approvals of the last 24 hours and the
 * most there may be. The full address and the account id never leave the server.
 */
const RecoveryPermitInstantSchema = z.iso.datetime({ offset: true });
export const RecoveryPermitsPageSchema = z.object({
    daily_cap: z.number().int().positive().max(1000), approved_today: z.number().int().min(0).max(1000),
    requests: z.array(z.object({
        ref: z.uuid(), revision: RecoveryPermitRevisionSchema, stage: z.enum(["REQUESTED", "WAITING", "OPENED"]),
        masked_address: PreviewBuyerMaskedAddressSchema.nullable(),
        requested_at: RecoveryPermitInstantSchema, request_expires_at: RecoveryPermitInstantSchema,
        approved_at: RecoveryPermitInstantSchema.nullable(), not_before: RecoveryPermitInstantSchema.nullable(), finish_expires_at: RecoveryPermitInstantSchema.nullable(),
        account_created_at: RecoveryPermitInstantSchema, last_sign_in_at: RecoveryPermitInstantSchema.nullable(),
        passkeys: z.number().int().min(0).max(1000), authenticator_app: z.boolean(), saved_codes_left: z.boolean(),
        security_hold: z.boolean(), risk_mark: z.boolean(), ever_paid: z.boolean().nullable(),
        earlier_requests: z.number().int().min(0).max(100000)
    }).strict()).max(200)
}).strict();
export type RecoveryPermitsPage = z.infer<typeof RecoveryPermitsPageSchema>;
export const StaffActionProofResponseSchema = z.object({ proof_handle: OpaqueHandleSchema, expires_at: z.iso.datetime() }).strict();
const CredentialDescriptorSchema = z.object({ id: CredentialIdSchema, type: z.literal("public-key"), transports: TransportsSchema.optional() }).strict();
export const StaffRegistrationOptionsResponseSchema = z.object({
    challenge_handle: OpaqueHandleSchema, options: z.object({
        challenge: OpaqueHandleSchema, rp: z.object({ id: z.string().min(1).max(253), name: z.string().min(1).max(128) }).strict(),
        user: z.object({ id: EncodedCeremonyValueSchema, name: z.string().min(1).max(128), displayName: z.string().min(1).max(128) }).strict(),
        pubKeyCredParams: z.tuple([
            z.object({ type: z.literal("public-key"), alg: z.literal(-7) }).strict(),
            z.object({ type: z.literal("public-key"), alg: z.literal(-257) }).strict()
        ]), timeout: z.literal(300000), attestation: z.literal("none"),
        authenticatorSelection: z.object({ userVerification: z.literal("required"), authenticatorAttachment: z.literal("cross-platform") }).strict(),
        excludeCredentials: z.array(CredentialDescriptorSchema).max(100)
    }).strict()
}).strict();
export const StaffAuthenticationOptionsResponseSchema = z.object({
    challenge_handle: OpaqueHandleSchema, options: z.object({
        challenge: OpaqueHandleSchema, rpId: z.string().min(1).max(253), timeout: z.literal(300000),
        userVerification: z.literal("required"), allowCredentials: z.array(CredentialDescriptorSchema).min(1).max(100)
    }).strict()
}).strict();
/** Only the authenticated invitation target receives its current revision. */
export const StaffInvitationOptionsResponseSchema = StaffAuthenticationOptionsResponseSchema.extend({
    invitation_revision: RevisionSchema
}).strict();
export const OwnerPossessionOptionsRequestSchema = z.object({
    command_id: z.uuid(), command_nonce: OpaqueHandleSchema, credential_id: CredentialIdSchema, prerequisite_handle: OpaqueHandleSchema
}).strict();
export const OwnerPossessionVerifyRequestSchema = z.object({
    command_id: z.uuid(), command_nonce: OpaqueHandleSchema, credential_id: CredentialIdSchema,
    challenge_handle: OpaqueHandleSchema, credential: WebAuthnAuthenticationCredentialSchema
}).strict().superRefine(ceremonyBodyBound);
export const OwnerPossessionResponseSchema = z.object({ receipt_id: z.uuid(), expires_at: z.iso.datetime() }).strict();
const MutationShape = { expected_revision: RevisionSchema, operation_id: z.uuid(), proof_handle: OpaqueHandleSchema, reason: ReasonSchema };
export const StaffInviteRequestSchema = z.object({ target_user_id: z.uuid(), capabilities: DelegatedStaffCapabilitiesSchema, ...MutationShape }).strict();
/** The look-up before an invitation, for a person who knows the address and not the account's id: the answer is the id the invitation and
 * its proof are bound to, or a refusal by name. The address travels only in this body. */
export const StaffInviteFindRequestSchema = z.object({ address: TypedAccountAddressSchema }).strict();
export const StaffInviteFindResponseSchema = z.object({ user_id: z.uuid() }).strict();
/** Raw invitation handles are delivered only to the verified target through the protected outbox. */
export const StaffInviteResponseSchema = z.object({ receipt: SecurityReceiptSchema, invitation_id: z.uuid(), expires_at: z.iso.datetime() }).strict();
export const StaffInvitationOptionsRequestSchema = z.object({ invitation_handle: OpaqueHandleSchema }).strict();
export const StaffInvitationVerifyRequestSchema = z.object({ invitation_handle: OpaqueHandleSchema,
    challenge_handle: OpaqueHandleSchema, credential: WebAuthnAuthenticationCredentialSchema }).strict().superRefine(ceremonyBodyBound);
export const StaffInvitationAcceptRequestSchema = z.object({ invitation_handle: OpaqueHandleSchema,
    proof_handle: OpaqueHandleSchema, expected_revision: RevisionSchema, operation_id: z.uuid() }).strict();
export const StaffTargetParamsSchema = z.object({ staffId: z.uuid() }).strict();
export const StaffGrantRequestSchema = z.object({ capabilities: DelegatedStaffCapabilitiesSchema, ...MutationShape }).strict();
export const StaffDisableModeSchema = z.enum(["OFFBOARD", "COMPROMISE"]) satisfies z.ZodType<StaffDisableMode>;
export const StaffDisableRequestSchema = z.object({ mode: StaffDisableModeSchema, ...MutationShape }).strict();
/** ASCII base64url cursors are opaque to callers and have a byte bound, not a character loophole. */
const CursorSchema = z.string().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/u);
const PageLimitSchema = z.union([z.number(), z.string().regex(/^[1-9][0-9]{0,2}$/u).transform(Number)])
    .pipe(z.number().int().min(1).max(100));
export const StaffPageQuerySchema = z.object({ limit: PageLimitSchema, cursor: CursorSchema.optional() }).strict();
export const StaffTeamQuerySchema = StaffPageQuerySchema;
export const StaffAuditQuerySchema = StaffPageQuerySchema;
const DeliveryStateSchema = z.enum(["PENDING", "DELIVERED", "FAILED"]);
export const StaffTeamMemberSchema = z.object({
    staff_id: z.uuid(), pseudonym: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u),
    status: z.enum(["ACTIVE", "REVOKED", "DISABLED"]), capabilities: ActiveStaffCapabilitiesSchema,
    grant_revision: RevisionSchema, credential_count: RevisionSchema,
    last_privilege_at: z.iso.datetime().nullable(), delivery_state: DeliveryStateSchema
}).strict();
export const StaffTeamPageSchema = z.object({
    members: z.array(StaffTeamMemberSchema).max(100), next_cursor: CursorSchema.nullable(), order: z.literal("CREATED_AT_ID_ASC")
}).strict();
export const StaffAuditEventSchema = z.object({
    event_id: z.uuid(), actor_staff_id: z.uuid().nullable(), subject_staff_id: z.uuid().nullable(),
    event: z.enum(["OWNER_BOOTSTRAPPED", "INVITATION_ISSUED", "INVITATION_ACCEPTED", "GRANTS_CHANGED", "STAFF_DISABLED",
        "OWNER_RECOVERED", "CREDENTIAL_REGISTERED", "CREDENTIAL_REVOKED", "ALLOWANCE_CONFIGURED", "ALLOWANCE_REVOKED"]),
    recorded_at: z.iso.datetime(), reason: ReasonSchema.nullable(), delivery_state: DeliveryStateSchema
}).strict();
export const ThreatReportAuditEventSchema = z.object({
    event_id: z.uuid(), actor_staff_id: z.uuid(),
    event: z.enum(["THREAT_REPORT_LIST", "THREAT_REPORT_READ", "THREAT_REPORT_REPORTED", "THREAT_REPORT_NOT_REPORTED"]),
    threat_report_ref: z.uuid().nullable(), recorded_at: z.iso.datetime()
}).strict();
export const StaffAuditPageSchema = z.object({
    events: z.array(z.union([StaffAuditEventSchema, PublicationReviewAuditEventSchema, ThreatReportAuditEventSchema])).max(100), next_cursor: CursorSchema.nullable(), order: z.literal("RECORDED_AT_ID_ASC")
}).strict();
export type StaffActionIntent = z.infer<typeof StaffActionIntentSchema>;
export type StaffPrerequisiteStepUpRequest = z.infer<typeof StaffPrerequisiteStepUpRequestSchema>;
export type StaffPrerequisiteResponse = z.infer<typeof StaffPrerequisiteResponseSchema>;
export type StaffEnrollmentResponse = z.infer<typeof StaffEnrollmentResponseSchema>;
export type StaffRegistrationResponse = z.infer<typeof StaffRegistrationResponseSchema>;
export type StaffElevationResponse = z.infer<typeof StaffElevationResponseSchema>;
export type StaffPageQuery = z.infer<typeof StaffPageQuerySchema>;
export type StaffTeamPage = z.infer<typeof StaffTeamPageSchema>;
export type StaffAuditPage = z.infer<typeof StaffAuditPageSchema>;
/**
 * 0196: the Owner's list of a public dig's last steps that ended in a failure or stand still (the Team page's "Failed steps"): ids, codes,
 * models and times only, never the person's words. `charged`: what the dig's calls of its last step were charged, by kind, in micro-units.
 * `panel`: the models its debate's panel holds, which "Try again with…" may choose from.
 */
const FailedStepInstantSchema = z.string().min(1).max(64);
const FailedStepCodeSchema = z.string().min(1).max(200).nullable();
export const FailedDigStepSchema = z.object({
    /** 0197: a dig on a person's own (private) debate: no publication; its step 0 is its rewrite, the only step "Try again" reopens for it. */
    private: z.literal(true).optional(),
    dig_run_id: z.uuid(), debate_run_id: z.uuid(), publication_ref: z.uuid().nullable(), position_ref: z.string().max(150).nullable(), pseudonym: z.string().max(200).nullable(),
    contributed_at: FailedStepInstantSchema, outcome: z.enum(["ALLOWED", "REFUSED", "UNAVAILABLE"]).nullable(), checked_at: FailedStepInstantSchema.nullable(),
    // 0250: a turn of a version its owner sent after a refusal names its round (2 on) and its try in that round (1 to 3) as `attempt`.
    levels: z.array(z.object({ update_id: z.uuid(), step: z.number().int().min(0).max(10), attempt: z.number().int().min(1).max(3),
        round: z.number().int().min(2).max(9999).optional(), taken_at: FailedStepInstantSchema,
        outcome: z.string().max(40), failure_code: FailedStepCodeSchema, recorded_at: FailedStepInstantSchema.nullable(), rounds: z.number().int().min(0).max(32).nullable(),
        // A dig's turns: its levels, each attempt's, and each round's tries (0250); never more than a dig can take, never cut at a small count.
        writer: FailedStepCodeSchema, checker: FailedStepCodeSchema })).max(2000),
    answers: z.array(z.object({ update_id: z.uuid(), outcome: z.string().max(40), failure_code: FailedStepCodeSchema, recorded_at: FailedStepInstantSchema })).max(64),
    attempts: z.array(z.object({ attempt: z.number().int().min(2).max(3), step: z.enum(["CONTRIBUTION", "CLIMB", "REWRITE"]), opened_by: z.enum(["SWEEP", "STAFF"]),
        release_key: FailedStepCodeSchema, writer_ref: FailedStepCodeSchema, checker_ref: FailedStepCodeSchema, opened_at: FailedStepInstantSchema,
        ended_at: FailedStepInstantSchema.nullable(), end_outcome: z.enum(["FINISHED", "FAILED"]).nullable() })).max(2),
    failed_calls: z.array(z.object({ call_site_key: z.string().max(200), subject: z.string().max(200), model: z.string().max(200), outcome: z.string().max(40),
        finished_at: FailedStepInstantSchema, reply_ref: z.uuid().nullable(), parse_status: FailedStepCodeSchema, maker: FailedStepCodeSchema })).max(12),
    charged: z.record(z.string().max(40), z.number().int().min(0)),
    panel: z.array(z.string().max(200)).max(32)
});
export type FailedDigStep = z.infer<typeof FailedDigStepSchema>;
export const FailedDigStepsPageSchema = z.object({ steps: z.array(FailedDigStepSchema).max(200) }).strict();
export type FailedDigStepsPage = z.infer<typeof FailedDigStepsPageSchema>;
/** 0196: the Owner's "Try again" (no models: today's order) or "Try again with…" (a writer and/or a checker of the dig's panel). */
export const DigRetryRequestSchema = z.object({
    operation_id: z.uuid(), writer_ref: z.string().min(1).max(200).nullable(), checker_ref: z.string().min(1).max(200).nullable()
}).strict().refine((input) => input.writer_ref === null || input.checker_ref === null || input.writer_ref !== input.checker_ref, { message: "the checker is never the writer" });
export const DigRetryParamsSchema = z.object({ dig: z.uuid() }).strict();
export const DigRetryResponseSchema = z.object({
    outcome: z.enum(["OPENED", "ALREADY", "NOT_FOUND", "NO_ATTEMPT_LEFT", "NOT_FAILED"]), attempt: z.number().int().min(2).max(3).nullable()
}).strict();

/**
 * Late, not lost (migration 0242): the stories and reports whose writers all failed on our side, as the AI problems tab lists them
 * under "Stories and reports that did not finish". Ids, codes, counts and times: never the account, the question or a reply. A story
 * given up after its day of tries may be pressed "Try again" by whoever may read the list (`may_press`: the Owner, or a member given
 * "may read AI work" while it is offered); a report was stored FAILED and its person may write it again.
 */
const LateWorkInstantSchema = z.iso.datetime({ offset: true });
export const LateWorkKindSchema = z.enum(["STORY", "REPORT", "PUBLIC_REPORT"]);
export const LateWorkItemSchema = z.object({
    kind: LateWorkKindSchema, item_id: z.uuid(), run_id: z.uuid(), answer_version: z.number().int().min(1).nullable(),
    investigation_id: z.uuid().nullable(), report_version: z.number().int().min(1).nullable(), first_failed_at: LateWorkInstantSchema,
    round: z.number().int().min(1).max(20), tries: z.number().int().min(1).max(1000), last_tried_at: LateWorkInstantSchema,
    last_failure_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,95}$/u), last_failure_step: z.string().regex(/^[a-z0-9][a-z0-9:._-]{0,63}$/u),
    next_try_at: LateWorkInstantSchema,
    state: z.enum(["RETRYING", "GIVEN_UP", "FINISHED", "ENDED"]), state_at: LateWorkInstantSchema,
    // Why the tries stopped: the day was over, the same failure twice at the same step, or no later try could help.
    given_up_reason: z.enum(["DAY", "REPEATED", "FINAL"]).nullable(),
    end_reason: z.enum(["WRITTEN", "FAILED_STORED", "GONE", "REOPENED", "EXPIRED", "UNREADABLE", "WRITTEN_AGAIN"]).nullable(),
    pressed_at: LateWorkInstantSchema.nullable(),
    // The staff member who pressed "Try again" last: the Owner or a member given "may read AI work"; null when nobody pressed.
    pressed_by: z.uuid().nullable(),
    mail_state: z.enum(["QUEUED", "SENT", "FAILED"]).nullable()
}).strict();
export type LateWorkItem = z.infer<typeof LateWorkItemSchema>;
export const LateWorkPageSchema = z.object({ items: z.array(LateWorkItemSchema).max(200), may_press: z.boolean() }).strict();
export type LateWorkPage = z.infer<typeof LateWorkPageSchema>;
export const LateWorkQuerySchema = z.object({
    // The spans the AI problems tab offers: today, the last 7 and the last 30 UTC days.
    days: z.coerce.number().int().refine((days) => days === 1 || days === 7 || days === 30).default(7)
}).strict();
export const LateWorkPressParamsSchema = z.object({ kind: LateWorkKindSchema, item: z.uuid() }).strict();
export const LateWorkPressRequestSchema = z.object({ operation_id: z.uuid() }).strict();
export const LateWorkPressResponseSchema = z.object({
    // MATERIAL_GONE: the story was given up more than 30 days ago and its kept material is gone; it can no longer be tried again.
    // MONEY_USED: the story stopped because its money was used up; another try could not make a call, so it cannot be tried again.
    outcome: z.enum(["PRESSED", "ALREADY", "NOT_FOUND", "NOT_LIVE", "NOT_STUCK", "MATERIAL_GONE", "MONEY_USED"]), round: z.number().int().min(1).max(20).nullable()
}).strict();
export type LateWorkPressResponse = z.infer<typeof LateWorkPressResponseSchema>;

/**
 * The team tools' lock on the Team page (migration 0245). Every change there needs the independent security alert's fresh proof,
 * which root's unlock service keeps for one hour at a time. Where the server has the request service, a team member's fresh key
 * touch asks for that hour by itself: LOCKED (nothing asked, or the hour ended), UNLOCKING (asked; it takes about a minute) or
 * UNLOCKED, `until` the end of an hour asked this way (null for an hour started by hand on the server). `used_today` hours were
 * asked this way this UTC day, at most `day_limit`. Where the server has no request service the routes answer 404 and the page is
 * as before.
 */
export const ToolsUnlockStateSchema = z.object({
    state: z.enum(["LOCKED", "UNLOCKING", "UNLOCKED"]),
    until: z.iso.datetime({ offset: true }).nullable(),
    used_today: z.number().int().min(0).max(1000),
    day_limit: z.number().int().min(1).max(100)
}).strict();
export type ToolsUnlockState = z.infer<typeof ToolsUnlockStateSchema>;
/** The request names nothing: who asks is the staff session, and whether the key was touched just now is the database's to say. */
export const ToolsUnlockRequestSchema = z.object({}).strict();
/** Refusals by name: the key was not touched in the last minutes, the day's limit, and the server's service that did not start the hour. */
export const ToolsUnlockRefusalSchema = z.enum(["TOOLS_UNLOCK_TOUCH_STALE", "TOOLS_UNLOCK_DAY_LIMIT", "TOOLS_UNLOCK_UNAVAILABLE"]);

/**
 * The Owner's "AI cost" on the Team page: what the vendors were paid for AI calls and web searches, as the spend ledger keeps it.
 * Amounts are whole millionths of a US dollar. Ids, codes, counts and amounts only: nothing a person or a model wrote.
 */
const AiCostMicrosSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const AiCostCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const AiCostInstantSchema = z.string().min(1).max(64);
const AiCostDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
/** A step's short name for a table cell ("Dig: path rewrite"); its `words` beside it are the longer hover hint. Null when the server has none. */
const AiCostStepNameSchema = z.string().max(200).nullable();
/**
 * One sum of charges. `list_micros` is what the charges that recorded a list price would have cost at that price,
 * `listed_charge_micros` what those same charges were charged, and `listed_charges` how many they are: a charge made
 * before list prices were recorded is in `charge_micros` only, so the saving is read from the two listed sums.
 * `fallback_charges` counts the charges that took the list price because the vendor's own figure could not be used.
 * `cached_input_tokens` is counted over the `cached_reported_charges` whose vendor reported a count at all.
 */
export const AiCostTotalsSchema = z.object({
    charge_micros: AiCostMicrosSchema, charges: AiCostCountSchema,
    input_tokens: AiCostCountSchema, output_tokens: AiCostCountSchema,
    cached_input_tokens: AiCostCountSchema, cached_reported_charges: AiCostCountSchema,
    list_micros: AiCostMicrosSchema, listed_charge_micros: AiCostMicrosSchema, listed_charges: AiCostCountSchema,
    fallback_charges: AiCostCountSchema
}).strict();
export type AiCostTotals = z.infer<typeof AiCostTotalsSchema>;
/**
 * One debate in the list: the debate, its digs and its story added together, over all its days. `site_paid_micros` and
 * `site_paid_charges` (migration 0267): the part of those same charges a person's quota would have counted and the site gave back (the
 * ledger's give-backs: End, an upload's set-aside, a call a Continue bought again, a late story's or report's later tries), never above
 * the total.
 */
export const AiCostDebateLineSchema = z.object({
    root_run_id: z.uuid(), started_at: AiCostInstantSchema.nullable(), plan_tier: z.string().max(40).nullable(),
    publication_ref: z.uuid().nullable(), digs: AiCostCountSchema,
    charge_micros: AiCostMicrosSchema, charges: AiCostCountSchema,
    list_micros: AiCostMicrosSchema, listed_charge_micros: AiCostMicrosSchema, listed_charges: AiCostCountSchema,
    // Null: the figure the database gave was above the line's total, so it is not shown (the team is alarmed which debate).
    site_paid_micros: AiCostMicrosSchema.nullable(), site_paid_charges: AiCostCountSchema.nullable()
}).strict();
export type AiCostDebateLine = z.infer<typeof AiCostDebateLineSchema>;
export const AiCostQuerySchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }).strict();
/**
 * A span of days. `debates` are the debates charged at least once in the span, each with its whole cost; `outside` the
 * charges of the span that belong to no debate (the small AIs before Start, the checks), by their source; `vendors`
 * each vendor's charges by UTC month, for this month and the two before it, to hold against that vendor's invoice.
 */
export const AiCostPageSchema = z.object({
    days: z.number().int().min(1).max(90), from: AiCostDaySchema, to: AiCostDaySchema,
    // site_paid_*: the span's charges the site paid instead of the person, as each debate's (0267).
    total: z.object({ charge_micros: AiCostMicrosSchema, charges: AiCostCountSchema, site_paid_micros: AiCostMicrosSchema.nullable(),
        site_paid_charges: AiCostCountSchema.nullable() }).strict(),
    debates: z.object({
        count: AiCostCountSchema, median_micros: AiCostMicrosSchema.nullable(), ninetieth_micros: AiCostMicrosSchema.nullable(),
        dearest: z.array(AiCostDebateLineSchema).max(50)
    }).strict(),
    outside: z.array(z.object({ source: z.string().min(1).max(40), name: AiCostStepNameSchema, words: z.string().max(200).nullable(),
        charge_micros: AiCostMicrosSchema, charges: AiCostCountSchema }).strict()).max(64),
    vendors: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/u), vendor: z.string().min(1).max(200),
        charge_micros: AiCostMicrosSchema, charges: AiCostCountSchema }).strict()).max(200)
}).strict();
export type AiCostPage = z.infer<typeof AiCostPageSchema>;
export const AiCostDebateParamsSchema = z.object({ ref: z.uuid() }).strict();
const AiCostLineShape = AiCostTotalsSchema.shape;
/**
 * One debate, asked by the id of the debate, of one of its digs or of its public page. `parts`: the debate itself first,
 * then its story, then each dig, oldest first. `steps`: the same money by the step of the flow that spent it, dearest
 * first, with plain words where the server has them. `models`: by the model called. `unanswered`: the calls that were
 * sent and never answered, which are in every sum above too.
 */
export const AiCostDebateSchema = z.object({
    root_run_id: z.uuid(), started_at: AiCostInstantSchema.nullable(), plan_tier: z.string().max(40).nullable(), publication_ref: z.uuid().nullable(),
    total: AiCostTotalsSchema,
    parts: z.array(z.object({ kind: z.enum(["DEBATE", "STORY", "DIG"]), run_id: z.uuid(), started_at: AiCostInstantSchema.nullable(),
        public_dig: z.boolean(), ...AiCostLineShape }).strict()).max(600),
    steps: z.array(z.object({ code: z.string().min(1).max(240), name: AiCostStepNameSchema, words: z.string().max(200).nullable(), ...AiCostLineShape }).strict()).max(400),
    models: z.array(z.object({ provider_ref: z.string().min(1).max(200), maker: z.string().max(200).nullable(), model_id: z.string().max(200).nullable(),
        ...AiCostLineShape }).strict()).max(200),
    unanswered: z.object({ charge_micros: AiCostMicrosSchema, charges: AiCostCountSchema }).strict(),
    /**
     * Migration 0267: the part of the total a person's quota would have counted and the site gave back (the ledger's give-backs: End, an
     * upload's set-aside, a call a Continue bought again, a late story's or report's later tries); in the total too, never above it. Null:
     * the database's figure was above the total, so it is not shown.
     */
    site_paid: z.object({ charge_micros: AiCostMicrosSchema, charges: AiCostCountSchema }).strict().nullable()
}).strict();
export type AiCostDebate = z.infer<typeof AiCostDebateSchema>;

/** The expected figures' comparison takes no question: it is always the last 30 days. */
export const AiCostExpectedQuerySchema = z.object({}).strict();
/**
 * What the debates of the last days were expected to take and what they took (migration 0243's staff.read_expected_comparison, the
 * Owner's door): each debate or dig whose figure was stored, newest first, with the figure as stored before Start (typical, low and high,
 * its basis, how many finished runs it was measured from) and what its own work was charged (its debate, its story and what follows a
 * dig, never a report: the scope the figure predicts); one summary over the finished ones: how many, the median of what each took over
 * its typical figure (null when none finished), how many took more than their high figure, how many were first estimates.
 */
export const AiCostExpectedSchema = z.object({
    from: AiCostDaySchema, to: AiCostDaySchema, debates: AiCostCountSchema,
    rows: z.array(z.object({
        run_id: z.uuid(), recorded_at: AiCostInstantSchema, dig: z.boolean(), basis: z.enum(["MEASURED", "FIRST"]),
        measured_runs: z.number().int().min(0).max(1000), typical_micros: AiCostMicrosSchema, low_micros: AiCostMicrosSchema,
        high_micros: AiCostMicrosSchema, took_micros: AiCostMicrosSchema, state: z.enum(["RUNNING", "STOPPED", "FINISHED"])
    }).strict()).max(500),
    summary: z.object({
        finished: AiCostCountSchema, median_took_over_typical: z.number().min(0).nullable(), above_high: AiCostCountSchema, first: AiCostCountSchema
    }).strict()
}).strict();
export type AiCostExpected = z.infer<typeof AiCostExpectedSchema>;

/**
 * The Owner's "AI problems" on the Team page (migration 0234): the AI calls of a span of days that were cut off at their output
 * limit, refused by their step's own check or not answered by the vendor, and the backups asked, each with how it ended, what it
 * was charged and which rules a refused reply broke; and the reports, first-debate stories and debates that ended failed. Every
 * send of an AI call counts as one AI call, as the AI cost tab counts them. Amounts are whole millionths of a US dollar. Ids,
 * codes, counts, amounts and times only: nothing a person or a model wrote. A private debate is named by its id, its date and its
 * plan; a public one also by its page.
 */
const AiProblemCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const AiProblemInstantSchema = z.string().min(1).max(64);
const AiProblemStepSchema = z.string().min(1).max(240);
const AiProblemModelSchema = z.string().min(1).max(200);
const AiProblemCodeSchema = z.string().regex(/^[A-Za-z0-9_:.>-]{1,200}$/u);
/** CUT_OFF: the reply stopped at its output limit. FORM_REFUSED: the step's own check refused it. NO_ANSWER: the vendor failed, took too long or refused. BACKUP_ASKED: a backup checker answered in the planned one's place. */
export const AiProblemKindSchema = z.enum(["CUT_OFF", "FORM_REFUSED", "NO_ANSWER", "BACKUP_ASKED"]);
export type AiProblemKind = z.infer<typeof AiProblemKindSchema>;
/** ASKED_AGAIN: the same AI answered when asked again. REPAIRED: the repair AI put the reply into its form. BACKUP: another AI answered. NOT_ANSWERED: nobody did. UNKNOWN: the page cannot tell. */
export const AiProblemEndingSchema = z.enum(["ASKED_AGAIN", "REPAIRED", "BACKUP", "NOT_ANSWERED", "UNKNOWN"]);
export type AiProblemEnding = z.infer<typeof AiProblemEndingSchema>;
/** A broken rule as 0233 keeps it: the rule's code and where in the reply (the answer form's own names, list positions, `?`). */
const AiProblemRuleSchema = z.object({ code: z.string().regex(/^[A-Za-z0-9_]{1,64}$/u), path: z.string().min(1).max(96).nullable() }).strict();
/** The spans the page offers: today, the last 7 and the last 30 UTC days. */
export const AI_PROBLEM_SPANS = Object.freeze([1, 7, 30] as const);
export const AiProblemsQuerySchema = z.object({
    days: z.coerce.number().int().refine((days) => (AI_PROBLEM_SPANS as readonly number[]).includes(days)).default(7)
}).strict();
/**
 * One line of "Where it goes wrong": one step, one AI, one kind. `count` of the step's `sends` by that AI in the span; `ended` how
 * the `count` ended; `backup_sends` how many of them were sent as a backup checker; `levels` the thinking levels they ran at.
 * `cut_off` for CUT_OFF: the largest limit asked, and the cut-off whose thinking took the largest share of its limit. `refused` for
 * FORM_REFUSED: the most frequent broken rules, and how many refused replies have no rule on record.
 */
export const AiProblemLineSchema = z.object({
    step: AiProblemStepSchema, name: AiCostStepNameSchema, words: z.string().max(200).nullable(), model: AiProblemModelSchema, kind: AiProblemKindSchema,
    levels: z.array(z.string().min(1).max(40)).max(16), count: AiProblemCountSchema, sends: AiProblemCountSchema,
    ended: z.object({ asked_again: AiProblemCountSchema, repaired: AiProblemCountSchema, backup: AiProblemCountSchema,
        not_answered: AiProblemCountSchema, unknown: AiProblemCountSchema }).strict(),
    backup_sends: AiProblemCountSchema, charge_micros: AiProblemCountSchema,
    cut_off: z.object({ limit: AiProblemCountSchema.nullable(),
        most_thinking: z.object({ thinking_tokens: AiProblemCountSchema, limit: AiProblemCountSchema }).strict().nullable() }).strict().nullable(),
    refused: z.object({ issues: z.array(AiProblemRuleSchema.extend({ count: AiProblemCountSchema }).strict()).max(5),
        unrecorded: AiProblemCountSchema }).strict().nullable()
}).strict();
export type AiProblemLine = z.infer<typeof AiProblemLineSchema>;
/**
 * One "Rescued" line, after the problems' lines and counted among none of them: `count` of the step's `sends` by that AI came back in another
 * form than asked and could still be used, at the first or a later send. `issues`: the codes of what was put right or left out, the most first.
 */
export const AiRescuedLineSchema = z.object({
    step: AiProblemStepSchema, name: AiCostStepNameSchema, words: z.string().max(200).nullable(), model: AiProblemModelSchema, kind: z.literal("RESCUED"),
    levels: z.array(z.string().min(1).max(40)).max(16), count: AiProblemCountSchema, sends: AiProblemCountSchema,
    issues: z.array(z.object({ code: z.string().regex(/^[A-Za-z0-9_]{1,64}$/u), count: AiProblemCountSchema }).strict()).max(8)
}).strict();
export type AiRescuedLine = z.infer<typeof AiRescuedLineSchema>;
/**
 * One of "Latest problems": one problem send. Its debate is the root of the run it was sent for (a dig's run names its debate);
 * `site` the call site's key with each id in it read as '#'; `issues` null when no rule is on record; `reply_ref` the id of the
 * stored reply, for a later look at it, never the reply itself.
 */
export const AiProblemRowSchema = z.object({
    at: AiProblemInstantSchema, run_id: z.uuid().nullable(), root_run_id: z.uuid().nullable(), started_at: AiProblemInstantSchema.nullable(),
    plan_tier: z.string().max(40).nullable(), publication_ref: z.uuid().nullable(),
    step: AiProblemStepSchema, name: AiCostStepNameSchema, words: z.string().max(200).nullable(), site: z.string().min(1).max(400).nullable(), model: AiProblemModelSchema,
    level: z.string().min(1).max(40).nullable(), kind: AiProblemKindSchema, backup: z.boolean(), issues: z.array(AiProblemRuleSchema).max(8).nullable(),
    input_tokens: AiProblemCountSchema.nullable(), output_tokens: AiProblemCountSchema.nullable(), thinking_tokens: AiProblemCountSchema.nullable(),
    limit: AiProblemCountSchema.nullable(), charge_micros: AiProblemCountSchema.nullable(), ended: AiProblemEndingSchema, reply_ref: z.uuid().nullable()
}).strict();
export type AiProblemRow = z.infer<typeof AiProblemRowSchema>;
/** One source of tasks that ended failed: how many in the span, and the newest 50. */
const aiProblemTasks = <T extends z.ZodType>(row: T) => z.object({ count: AiProblemCountSchema, newest: z.array(row).max(50) }).strict();
export const AiProblemsPageSchema = z.object({
    days: z.number().int().min(1).max(30), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    sends: AiProblemCountSchema, problems: AiProblemCountSchema,
    lines_total: AiProblemCountSchema, lines: z.array(AiProblemLineSchema).max(300), latest: z.array(AiProblemRowSchema).max(200),
    // Absent: the server that answered is of the release before.
    rescued: z.array(AiRescuedLineSchema).max(300).optional(),
    tasks: z.object({
        reports: aiProblemTasks(z.object({ report_id: z.uuid(), root_run_id: z.uuid(), version: z.number().int().min(1).max(1_000_000),
            failure_code: AiProblemCodeSchema.nullable(), at: AiProblemInstantSchema }).strict()),
        stories: aiProblemTasks(z.object({ story_id: z.uuid(), run_id: z.uuid(), failure_code: AiProblemCodeSchema.nullable(),
            at: AiProblemInstantSchema }).strict()),
        debates: aiProblemTasks(z.object({ work_item_id: z.uuid(), run_id: z.uuid(), reason: AiProblemCodeSchema.nullable(),
            started_at: AiProblemInstantSchema.nullable() }).strict())
    }).strict()
}).strict();
export type AiProblemsPage = z.infer<typeof AiProblemsPageSchema>;
/**
 * What GET /v1/admin/ai-problems answers: the page, `reading`, whether a row's stored reply may be opened here ("Read this reply",
 * 0235: the server offers the reading, IMPROVE_READING_OFFERED), and `money`. The Owner's page has `money` true and every charge. A
 * member the Owner allowed to read AI work gets `money` false and every `charge_micros` null: the AI cost figures are the Owner's
 * alone, and the database leaves them out of a member's answer.
 */
export const AiProblemsTabSchema = z.discriminatedUnion("money", [
    z.object({ ...AiProblemsPageSchema.shape, reading: z.boolean(), money: z.literal(true) }).strict(),
    z.object({ ...AiProblemsPageSchema.shape, reading: z.boolean(), money: z.literal(false),
        lines: z.array(AiProblemLineSchema.extend({ charge_micros: z.null() }).strict()).max(300),
        latest: z.array(AiProblemRowSchema.extend({ charge_micros: z.null() }).strict()).max(200) }).strict()
]);
export type AiProblemsTab = z.infer<typeof AiProblemsTabSchema>;

/**
 * "Every AI call" of one debate (migration 0236): every call of the debate's tree (the debate, its digs and the digs made on its
 * public page), good or failed, in the order they ended, 500 at a time. Asked by the id of the debate, of one of its digs or of
 * its public page, as the AI cost tab's "One debate" is. The Owner sees it under "One debate"; the Owner and a member the Owner
 * allowed to read AI work (0235) reach it from a row of the AI problems tab. Ids, codes, counts, amounts and times only: nothing a
 * person or a model wrote. `after` is the `next` of the page before; `only=problems` lists the calls with a problem alone.
 */
export const AI_CALLS_PAGE_ROWS = 500 as const;
export const AiCallsParamsSchema = z.object({ ref: z.uuid() }).strict();
export const AiCallsQuerySchema = z.object({
    after: z.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number).pipe(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)).optional(),
    only: z.literal("problems").optional()
}).strict();
/** How the call's ledger row ended: answered (OK), failed, timed out, refused by the vendor, blocked, or skipped for the budget. */
export const AiCallOutcomeSchema = z.enum(["OK", "FAILED", "TIMED_OUT", "REFUSED", "BLOCKED", "SKIPPED_BY_BUDGET"]);
export type AiCallOutcome = z.infer<typeof AiCallOutcomeSchema>;
/**
 * One call. `sequence` is its place in the ledger, taken when the call ended (the order of the pages and their cursor). `run_id`
 * names the debate's own run or one of its digs. `kind` the AI problems tab's kind of problem, null for a call with none.
 * `second_send`: the same AI asked again at the same call site, a numbered retry (not a backup writer's first round), or a
 * follow-up its reply records. `backup`: a backup checker, a seat's runner-up, another AI at the same call site, a backup writer
 * (a path debate's main answer's too), or a contribution check's later maker. `repair`: the repair AI's call. Tokens
 * in and out and the charge from the call's charges, on the newest ledger row of its attempt only; thinking tokens, the tokens read
 * from the vendor's prompt cache (`cached_tokens`), the tokens written to it (`cache_write_tokens`) and the limit from its reply;
 * null where none is on record. `reply_ref` the stored reply's id, never the reply.
 */
export const AiCallRowSchema = z.object({
    sequence: AiProblemCountSchema.min(1), run_id: z.uuid(), started_at: AiProblemInstantSchema, finished_at: AiProblemInstantSchema,
    step: AiProblemStepSchema, name: AiCostStepNameSchema, words: z.string().max(200).nullable(), site: z.string().min(1).max(400).nullable(),
    model: AiProblemModelSchema, level: z.string().min(1).max(40).nullable(), outcome: AiCallOutcomeSchema, kind: AiProblemKindSchema.nullable(),
    second_send: z.boolean(), backup: z.boolean(), repair: z.boolean(),
    input_tokens: AiProblemCountSchema.nullable(), output_tokens: AiProblemCountSchema.nullable(), thinking_tokens: AiProblemCountSchema.nullable(),
    cached_tokens: AiProblemCountSchema.nullable(), cache_write_tokens: AiProblemCountSchema.nullable(), limit: AiProblemCountSchema.nullable(),
    charge_micros: AiProblemCountSchema.nullable(), reply_ref: z.uuid().nullable()
}).strict();
export type AiCallRow = z.infer<typeof AiCallRowSchema>;
/**
 * One page. `runs`: the debate's own run first, then each dig by when it was asked, with the run it was dug from. `calls` and
 * `problems` count the whole tree; `only_problems` says which of the two the pages walk. `next`: the `after` of the next page,
 * null on the last.
 */
export const AiCallsPageSchema = z.object({
    root_run_id: z.uuid(),
    runs: z.array(z.object({ run_id: z.uuid(), parent_run_id: z.uuid().nullable(), started_at: AiProblemInstantSchema.nullable(),
        public_dig: z.boolean() }).strict()).max(500),
    calls: AiProblemCountSchema, problems: AiProblemCountSchema, only_problems: z.boolean(),
    rows: z.array(AiCallRowSchema).max(AI_CALLS_PAGE_ROWS), next: AiProblemCountSchema.min(1).nullable()
}).strict();
export type AiCallsPage = z.infer<typeof AiCallsPageSchema>;
/**
 * What GET /v1/admin/ai-calls/{ref} answers: the page, `reading` (a row's stored reply may be opened here, as on the AI problems
 * tab), and `money`. The Owner's page has `money` true and every charge; a member's has `money` false and every `charge_micros`
 * null: the database leaves them out of a member's answer.
 */
export const AiCallsTabSchema = z.discriminatedUnion("money", [
    // Migration 0242: on the Owner's page, `site`: the charges of these runs the site took over (no person's month counts them).
    z.object({ ...AiCallsPageSchema.shape, reading: z.boolean(), money: z.literal(true),
        site: z.object({ charge_micros: AiProblemCountSchema, charges: AiProblemCountSchema }).strict().optional() }).strict(),
    z.object({ ...AiCallsPageSchema.shape, reading: z.boolean(), money: z.literal(false),
        rows: z.array(AiCallRowSchema.extend({ charge_micros: z.null() }).strict()).max(AI_CALLS_PAGE_ROWS) }).strict()
]);
export type AiCallsTab = z.infer<typeof AiCallsTabSchema>;

/**
 * "Read this reply" (migration 0235): the Owner, or a team member the Owner gave "may read AI work", opens one stored AI reply, good
 * or failed, with its technical facts, to find faults and make the answers better. Only while the server offers it
 * (IMPROVE_READING_OFFERED); a debate asked on Free that the publication check did not keep private, and a public debate's report
 * call, always; any other debate only while its person's "Help us improve" is on. `ref` is the row's `reply_ref`; the body is empty.
 * Every opening is written in the staff audit trail (reference `ai-work-read:<ref>`) before the reply is opened.
 */
export const AiWorkReadParamsSchema = z.object({ ref: z.uuid() }).strict();
export const AiWorkReadRequestSchema = z.object({}).strict();
const AiWorkCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/**
 * What the reader sees, on the page only: the reply as the AI wrote it, the step's check's own words on why it refused it (null when
 * it gave none), what allowed the opening, and the facts the ledger keeps beside the reply: its call (call site, model, how it ended,
 * thinking level, when it started and finished), how it was read (parse status, failure class, finish reason), its limit, its
 * thinking tokens and the broken rules' codes. Never logged, cached or stored elsewhere; answered with no-store.
 */
export const AiWorkReadResponseSchema = z.object({
    reply: z.string().max(2_000_000), refusal_detail: z.string().max(200_000).nullable(),
    basis: z.enum(["FREE", "PUBLIC_REPORT", "PAID"]),
    facts: z.object({
        site: z.string().max(400).nullable(), model: z.string().max(200).nullable(), outcome: z.string().max(40).nullable(), level: z.string().max(40).nullable(),
        started_at: z.string().max(64).nullable(), finished_at: z.string().max(64).nullable(),
        parse_status: z.enum(["PARSED", "UNPARSED", "PARSE_FAILED", "SCHEMA_FAILED"]), failure_class: z.string().max(64).nullable(),
        finish_reason: z.string().max(64).nullable(), limit: AiWorkCountSchema.nullable(), thinking_tokens: AiWorkCountSchema.nullable(),
        issues: z.array(z.string().max(200)).max(64).nullable()
    }).strict()
}).strict();
export type AiWorkReadResponse = z.infer<typeof AiWorkReadResponseSchema>;
/**
 * Why a reply was not opened, each answered as `{ error: code }`: AI_WORK_READ_NOT_OFFERED (the server does not offer the reading),
 * AI_WORK_READ_NOT_FOUND (no such reply, or not an AI's reply), AI_WORK_READ_ACCOUNT_CLOSED (the debate's account is closed or
 * closing), AI_WORK_READ_CHANGED_HANDS (the debate changed hands), AI_WORK_READ_DEBATE_GONE (the debate was erased or its key is
 * gone), AI_WORK_READ_TURNED_OFF (a paid-plan debate whose person turned "Help us improve" off, now or while it was being opened),
 * AI_WORK_READ_EXPIRED (the opening took too long; ask again). Nothing was opened in any of them.
 */
export const AI_WORK_READ_REFUSALS = Object.freeze(["AI_WORK_READ_NOT_OFFERED", "AI_WORK_READ_NOT_FOUND", "AI_WORK_READ_ACCOUNT_CLOSED",
    "AI_WORK_READ_CHANGED_HANDS", "AI_WORK_READ_DEBATE_GONE", "AI_WORK_READ_TURNED_OFF", "AI_WORK_READ_EXPIRED"] as const);
export type AiWorkReadRefusalCode = typeof AI_WORK_READ_REFUSALS[number];
/**
 * The Owner's list of who may read AI work (0235), on the AI problems tab: every active member but the Owner, named as the
 * Allowances tab names them, with since when they may (null: they may not). The Owner gives it and takes it back with the key;
 * the proof binds the change, the member and the operation.
 */
export const AiWorkReadersPageSchema = z.object({
    members: z.array(z.object({ staff_id: z.uuid(), pseudonym: z.string().regex(/^staff-[0-9a-f]{32}$/u), since: z.iso.datetime({ offset: true }).nullable() }).strict()).max(100)
}).strict();
export type AiWorkReadersPage = z.infer<typeof AiWorkReadersPageSchema>;
export const AiWorkReaderParamsSchema = z.object({ staffId: z.uuid() }).strict();
export const AiWorkReaderChangeRequestSchema = z.object({ operation_id: z.uuid(), proof_handle: OpaqueHandleSchema }).strict();

/**
 * The Team page's "Help chats" (migration 0252): the help chat's saved conversations, for the Owner and the team members the Owner
 * allows ("may read help chats", a permission of its own, not "may read AI work"). The list shows no words: when each started, its
 * last message, its language, whether the person was signed in, how many turns it holds and its reference (the first eight
 * characters of its id, upper case, the one the chat shows the person). Newest last message first, `limit` at a time (1 to 100, 50
 * when not named); `before` is the page before's `next_before`, passed back as it came; `reference` keeps the conversations whose
 * reference starts with it (1 to 8 of 0-9 and A-F, either case). Nothing is written in the audit trail for the list.
 */
const HelpChatInstantSchema = z.string().min(20).max(40)
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u);
const HelpChatLanguageSchema = z.string().regex(/^[a-z]{2,3}$/u);
const HelpChatReferenceSchema = z.string().regex(/^[0-9A-F]{8}$/u);
/** How the help chat answered a saved message: the outcomes 0252's turn table accepts (a crisis reply is never saved). */
export const HELP_CHAT_OUTCOMES = Object.freeze(["ANSWER_GROUNDED", "NO_SOURCE", "OFF_TOPIC", "THREAT", "REFUSE_SAFETY", "REFUSE_ZONE",
    "REFUSE_INJECTION", "ANSWER_INCIDENT", "NO_INCIDENT", "DEGRADED", "DISABLED", "RATE_LIMITED"] as const);
export const HelpChatOutcomeSchema = z.enum(HELP_CHAT_OUTCOMES);
export type HelpChatOutcome = z.infer<typeof HelpChatOutcomeSchema>;
export const HelpChatsQuerySchema = z.object({
    before: HelpChatInstantSchema.optional(),
    limit: z.string().regex(/^[1-9][0-9]{0,2}$/u).transform(Number).pipe(z.number().int().min(1).max(100)).default(50),
    reference: z.string().regex(/^[0-9A-Fa-f]{1,8}$/u).transform((value) => value.toUpperCase()).optional()
}).strict();
export const HelpChatListedSchema = z.object({
    id: z.uuid(), reference: HelpChatReferenceSchema, started_at: HelpChatInstantSchema, last_message_at: HelpChatInstantSchema,
    language: HelpChatLanguageSchema, signed_in: z.boolean(), turns: z.number().int().min(0).max(400)
}).strict();
export type HelpChatListed = z.infer<typeof HelpChatListedSchema>;
export const HelpChatsPageSchema = z.object({
    conversations: z.array(HelpChatListedSchema).max(100), next_before: HelpChatInstantSchema.nullable()
}).strict();
export type HelpChatsPage = z.infer<typeof HelpChatsPageSchema>;
/**
 * Opening one conversation (POST /v1/admin/help-chats/{id}/read, the body empty): the Owner or a reader, with the team tools
 * unlocked. The database writes the opening in the staff audit trail (reference `help-chat-read:<id>`) before it hands out the
 * sealed turns; the API opens them, asks the database again, and only then answers, with no-store. Each turn: who wrote it (the
 * person, or the help chat), when, how the message was answered, the text, and for the help chat's turn the ids of the help
 * articles it answered from, the ids of the buttons it offered and its one link (null when none).
 */
export const HelpChatReadParamsSchema = z.object({ id: z.uuid() }).strict();
export const HelpChatReadRequestSchema = z.object({}).strict();
export const HelpChatTurnSchema = z.object({
    seq: z.number().int().min(1).max(400), role: z.enum(["person", "helper"]), at: HelpChatInstantSchema, outcome: HelpChatOutcomeSchema,
    text: z.string().max(200_000), sources: z.array(z.string().min(1).max(200)).max(100), actions: z.array(z.string().min(1).max(200)).max(100),
    link: z.string().min(1).max(2_000).nullable()
}).strict();
export type HelpChatTurn = z.infer<typeof HelpChatTurnSchema>;
export const HelpChatReadResponseSchema = z.object({
    id: z.uuid(), reference: HelpChatReferenceSchema, language: HelpChatLanguageSchema, signed_in: z.boolean(),
    started_at: HelpChatInstantSchema, last_message_at: HelpChatInstantSchema, turns: z.array(HelpChatTurnSchema).max(400)
}).strict();
export type HelpChatReadResponse = z.infer<typeof HelpChatReadResponseSchema>;
/**
 * Why a conversation was not shown, each answered as `{ error: code }`: HELP_CHAT_READ_NOT_FOUND (404: no such conversation, or it
 * is past its 12 months; nothing was written), HELP_CHAT_READ_GONE (409: deleted while it was being opened, by its 12 months or its
 * account's closing), HELP_CHAT_READ_EXPIRED (409: the opening took too long; ask again).
 */
export const HELP_CHAT_READ_REFUSALS = Object.freeze(["HELP_CHAT_READ_NOT_FOUND", "HELP_CHAT_READ_GONE", "HELP_CHAT_READ_EXPIRED"] as const);
export type HelpChatReadRefusalCode = typeof HELP_CHAT_READ_REFUSALS[number];
/**
 * The Owner's list of who may read help chats (0252), on the Help chats tab: every active member but the Owner, named as the
 * Allowances tab names them, with since when they may (null: they may not). The Owner gives it and takes it back with the key; the
 * proof binds the change, the member and the operation.
 */
export const HelpChatReadersPageSchema = z.object({
    members: z.array(z.object({ staff_id: z.uuid(), pseudonym: z.string().regex(/^staff-[0-9a-f]{32}$/u), since: z.iso.datetime({ offset: true }).nullable() }).strict()).max(100)
}).strict();
export type HelpChatReadersPage = z.infer<typeof HelpChatReadersPageSchema>;
export const HelpChatReaderParamsSchema = z.object({ staffId: z.uuid() }).strict();
export const HelpChatReaderChangeRequestSchema = z.object({ operation_id: z.uuid(), proof_handle: OpaqueHandleSchema }).strict();

/**
 * The Owner's "Gates" tab on the Team page: each spending gate as the gate itself answers (on or stopped, since when, why,
 * today's counts, its past halts, whether the page may re-open it). Counts, codes and times only: no amount of money.
 */
const GateCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const GateDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
/** Why the gate would refuse a re-open from the page right now, in the gate's own words (the same check its re-open makes). */
export const GateReopenRefusalSchema = z.enum(["REOPEN_NOT_OFFERED", "REOPEN_NOT_HALTED", "REOPEN_HALT_CHANGED", "REOPEN_REASON_NOT_ALLOWED",
    "REOPEN_GO_CHANGED", "REOPEN_WINDOW_ENDED", "REOPEN_DAY_LIMIT_REACHED", "REOPEN_SERVER_STOPPING"]);
export type GateReopenRefusal = z.infer<typeof GateReopenRefusalSchema>;
/** The gate's counts for its Bucharest day (and the runs it is counting towards a halt), by the gate's own names. */
export const GateCountsSchema = z.object({
    today_posts: GateCountSchema, max_paid_posts_per_day: GateCountSchema, today_booked_max: GateCountSchema,
    today_unbilled_releases: GateCountSchema, today_uncertain: GateCountSchema, today_refused_or_lost: GateCountSchema,
    today_undelivered: GateCountSchema, undelivered_streak: GateCountSchema, today_vendor_cost_unreported: GateCountSchema,
    vendor_cost_unreported_streak: GateCountSchema, unsent_streak: GateCountSchema, in_flight: GateCountSchema
}).strict();
export type GateCounts = z.infer<typeof GateCountsSchema>;
/** The call the current halt names, when it names one: which model, how the gate left its record, the vendor's status, the failed check. */
export const GateHaltEntrySchema = z.object({
    model: z.string().min(1).max(200).nullable(), entry_state: z.string().min(1).max(64).nullable(), entry_reason: z.string().min(1).max(64).nullable(),
    http_status: z.number().int().min(100).max(999).nullable(), invalid_reason: z.string().min(1).max(200).nullable(),
    elapsed_seconds: z.number().min(0).max(10_000_000).nullable(), reserved_at: GateInstantSchema.nullable()
}).strict();
/** One gate that answered. */
export const GateStateSchema = z.object({
    gate: GateNameSchema, reachable: z.literal(true),
    state: z.enum(["active", "initialized", "halted"]), reason: GateHaltReasonSchema.nullable(), halted_at: GateInstantSchema.nullable(),
    activated_at: GateInstantSchema.nullable(), open_until_utc: GateInstantSchema.nullable(), window_open: z.boolean(),
    today: GateDaySchema, enabled_models: z.array(z.string().min(1).max(200)).max(64),
    counts: GateCountsSchema,
    /** The newest halts first, at most 20; `halts_total` counts every halt the gate kept. */
    halts: z.array(z.object({ reason: GateHaltReasonSchema, at: GateInstantSchema, entry_id: z.string().min(1).max(512).nullable() }).strict()).max(20),
    halts_total: GateCountSchema,
    halt_entry: GateHaltEntrySchema.nullable(),
    reopen: z.object({ offered: z.boolean(), allowed_now: z.boolean(), refusal: GateReopenRefusalSchema.nullable(),
        used_today: GateCountSchema, day_limit: z.number().int().min(1).max(100) }).strict(),
    /** The page's re-opens, newest first, at most 10. */
    reopens: z.array(z.object({ at: GateInstantSchema, reason: GateHaltReasonSchema }).strict()).max(10),
    /** The command root runs on the server to open the gate again. */
    server_command: z.string().min(1).max(2048),
    /** When a halted gate next tries its vendor by itself; absent when it does not try, or is too old to say. */
    next_try_at: GateInstantSchema.optional()
}).strict();
export type GateState = z.infer<typeof GateStateSchema>;
/** One gate the site has a socket for that did not answer in time, or answered something else. */
export const GateUnreachableSchema = z.object({ gate: GateNameSchema, reachable: z.literal(false) }).strict();
export const GateRowSchema = z.discriminatedUnion("reachable", [GateStateSchema, GateUnreachableSchema]);
export type GateRow = z.infer<typeof GateRowSchema>;
/**
 * Every gate the site has a socket for, in GATE_NAMES order. `waiting_off`: the gates that answered and whose program does not bring a count of
 * failures back by itself: while there is one, no debate or dig waits in line for busy AIs. Absent: none.
 */
export const GatesPageSchema = z.object({
    gates: z.array(GateRowSchema).max(GATE_NAMES.length), waiting_off: z.array(GateNameSchema).min(1).max(GATE_NAMES.length).optional()
}).strict();
export type GatesPage = z.infer<typeof GatesPageSchema>;
export const GateParamsSchema = z.object({ gate: GateNameSchema }).strict();
/** The Owner's re-open: the halt the page showed (its time and reason, as the gate wrote them), with the key's proof. */
export const GateReopenRequestSchema = z.object({
    proof_handle: OpaqueHandleSchema, operation_id: z.uuid(), halted_at: GateInstantSchema, reason: GateHaltReasonSchema
}).strict();

export const staffContractInventory = Object.freeze({
    policyVersion: 2 as const,
    routes: Object.freeze([
        "GET /v1/admin/enrollment", "POST /v1/admin/prerequisites/step-up",
        "POST /v1/admin/webauthn/registration/options", "POST /v1/admin/webauthn/registration/verify",
        "POST /v1/admin/webauthn/elevation/options", "POST /v1/admin/webauthn/elevation/verify",
        "POST /v1/admin/webauthn/action/options", "POST /v1/admin/webauthn/action/verify",
        "GET /v1/admin/team", "POST /v1/admin/team/invitations", "POST /v1/admin/team/invitations/find",
        "POST /v1/admin/team/invitations/accept/options", "POST /v1/admin/team/invitations/accept/verify", "POST /v1/admin/team/invitations/accept",
        "POST /v1/admin/owner-possession/options", "POST /v1/admin/owner-possession/verify",
        "PATCH /v1/admin/team/{staffId}/grants", "POST /v1/admin/team/{staffId}/disable", "GET /v1/admin/audit",
        "GET /v1/admin/publication-reviews", "GET /v1/admin/publication-reviews/{reviewRef}",
        "POST /v1/admin/publication-reviews/{reviewRef}/approve", "POST /v1/admin/publication-reviews/{reviewRef}/refuse",
        "GET /v1/admin/team-limit", "POST /v1/admin/team-limit", "POST /v1/admin/team-limit/partner/{staffId}",
        "DELETE /v1/admin/team-limit/partner/{staffId}", "POST /v1/admin/team-limit/practice",
        "GET /v1/admin/public-review", "GET /v1/admin/public-review/{id}", "POST /v1/admin/public-review/{id}/hide", "POST /v1/admin/public-review/{id}/step",
        "GET /v1/admin/public-reports", "POST /v1/admin/public-reports/{id}/dismiss",
        "GET /v1/admin/preview-buyers", "POST /v1/admin/preview-buyers/find", "POST /v1/admin/preview-buyers", "DELETE /v1/admin/preview-buyers/{ref}",
        "GET /v1/admin/recovery-permits", "POST /v1/admin/recovery-permits/{ref}/approve", "POST /v1/admin/recovery-permits/{ref}/refuse",
        "GET /v1/admin/failed-steps", "POST /v1/admin/failed-steps/{dig}/retry",
        "GET /v1/admin/ai-cost", "GET /v1/admin/ai-cost/debate/{ref}", "GET /v1/admin/ai-cost/expected", "GET /v1/admin/ai-problems", "GET /v1/admin/ai-calls/{ref}", "POST /v1/admin/ai-work/{ref}/read",
        "GET /v1/admin/ai-work/readers", "POST /v1/admin/ai-work/readers/{staffId}", "DELETE /v1/admin/ai-work/readers/{staffId}",
        "GET /v1/admin/help-chats", "POST /v1/admin/help-chats/{id}/read",
        "GET /v1/admin/help-chats/readers", "POST /v1/admin/help-chats/readers/{staffId}", "DELETE /v1/admin/help-chats/readers/{staffId}",
        "GET /v1/admin/gates", "POST /v1/admin/gates/{gate}/reopen",
        "GET /v1/admin/late-work", "POST /v1/admin/late-work/{kind}/{item}/retry",
        "GET /v1/admin/failed-tasks", "POST /v1/admin/failed-tasks/{run}/reopen", "POST /v1/admin/failed-tasks/reopen-code",
        "POST /v1/admin/failed-tasks/{run}/end",
        "GET /v1/admin/tools-unlock", "POST /v1/admin/tools-unlock",
        "GET /v1/admin/failed-task-content/{run}", "POST /v1/admin/failed-task-content/{run}/{kind}/{item}/open", "GET /v1/admin/team-alarms", "GET /v1/admin/right-now"
    ]),
    resources: Object.freeze({
        StaffCapabilitySchema, DelegatedStaffCapabilitiesSchema, ActiveStaffCapabilitiesSchema, StaffActionSchema,
        ReasonSchema, ActionBindingSchema, SecurityReceiptSchema, StaffPrerequisiteStepUpRequestSchema, StaffPrerequisiteResponseSchema,
        StaffEnrollmentResponseSchema, WebAuthnRegistrationCredentialSchema, WebAuthnAuthenticationCredentialSchema,
        StaffRegistrationOptionsRequestSchema, StaffRegistrationVerifyRequestSchema, StaffRegistrationResponseSchema,
        StaffElevationOptionsRequestSchema, StaffAuthenticationVerifyRequestSchema, StaffElevationResponseSchema,
        StaffActionIntentSchema, StaffActionOptionsRequestSchema, StaffActionVerifyRequestSchema, StaffActionProofResponseSchema, StaffRegistrationOptionsResponseSchema, StaffAuthenticationOptionsResponseSchema,
        OwnerPossessionOptionsRequestSchema, OwnerPossessionVerifyRequestSchema, OwnerPossessionResponseSchema,
        StaffInviteFindRequestSchema, StaffInviteFindResponseSchema, StaffInviteRequestSchema, StaffInviteResponseSchema, StaffInvitationOptionsRequestSchema, StaffInvitationOptionsResponseSchema, StaffInvitationVerifyRequestSchema,
        StaffInvitationAcceptRequestSchema, StaffTargetParamsSchema, StaffGrantRequestSchema, StaffDisableModeSchema, StaffDisableRequestSchema,
        StaffPageQuerySchema, StaffTeamQuerySchema, StaffAuditQuerySchema, StaffTeamMemberSchema, StaffTeamPageSchema, StaffAuditEventSchema, ThreatReportAuditEventSchema, StaffAuditPageSchema,
        TeamLimitSetRequestSchema, TeamLimitPartnerRequestSchema, TeamPracticeRequestSchema, TeamLimitPageSchema,
        PublicReviewHideRequestSchema, PublicReviewStepRequestSchema, PublicReviewPageSchema, PublicReviewListSchema,
        PublicFlagQueueSchema, PublicFlagDismissRequestSchema,
        PreviewBuyerFindRequestSchema, PreviewBuyerFindResponseSchema, PreviewBuyerAddRequestSchema, PreviewBuyerRemoveRequestSchema,
        PreviewBuyerRefParamsSchema, PreviewBuyersPageSchema,
        RecoveryPermitDecideRequestSchema, RecoveryPermitRefParamsSchema, RecoveryPermitsPageSchema,
        FailedDigStepsPageSchema, DigRetryRequestSchema, DigRetryParamsSchema, DigRetryResponseSchema,
        AiCostQuerySchema, AiCostPageSchema, AiCostDebateParamsSchema, AiCostDebateSchema,
        AiProblemsQuerySchema, AiProblemsPageSchema, AiProblemsTabSchema, AiCallsParamsSchema, AiCallsQuerySchema, AiCallsPageSchema, AiCallsTabSchema,
        AiWorkReadParamsSchema, AiWorkReadRequestSchema, AiWorkReadResponseSchema,
        AiWorkReadersPageSchema, AiWorkReaderParamsSchema, AiWorkReaderChangeRequestSchema,
        HelpChatOutcomeSchema, HelpChatsQuerySchema, HelpChatListedSchema, HelpChatsPageSchema, HelpChatReadParamsSchema, HelpChatReadRequestSchema,
        HelpChatTurnSchema, HelpChatReadResponseSchema, HelpChatReadersPageSchema, HelpChatReaderParamsSchema, HelpChatReaderChangeRequestSchema,
        GatesPageSchema, GateStateSchema, GateParamsSchema, GateReopenRequestSchema,
        LateWorkPageSchema, LateWorkQuerySchema, LateWorkPressParamsSchema, LateWorkPressRequestSchema, LateWorkPressResponseSchema,
        FailedTasksPageSchema, FailedTasksQuerySchema, FailedTaskReopenParamsSchema, FailedTaskReopenRequestSchema, FailedTaskReopenResponseSchema,
        FailedTaskReopenCodeRequestSchema, FailedTaskReopenCodeResponseSchema, FailedTaskEndRequestSchema, FailedTaskEndResponseSchema,
        ToolsUnlockStateSchema, ToolsUnlockRequestSchema, ToolsUnlockRefusalSchema,
        FailedTaskContentParamsSchema, FailedTaskContentSchema, FailedTaskOpenParamsSchema, FailedTaskOpenRequestSchema, FailedTaskOpenedSchema,
        TeamAlarmsQuerySchema, TeamAlarmsPageSchema, RightNowPageSchema
    })
});

/** Funded v2 is explicitly selected; the historical core-A schemas above stay strict. */
export const FundedActiveStaffCapabilitiesSchema = z.array(StaffCapabilitySchema).max(9)
    .refine(values => new Set(values).size === values.length, "Capabilities must be unique");
export const FundedStaffActionSchema = z.enum([
    ...StaffActionSchema.options, "ALLOWANCE_CONFIGURE", "ALLOWANCE_REVOKE"
]);
export const FundedActionBindingSchema = ActionBindingSchema.extend({ action: FundedStaffActionSchema }).strict();
export const FundedStaffElevationResponseSchema = StaffElevationResponseSchema.extend({ capabilities: FundedActiveStaffCapabilitiesSchema }).strict();
export const FundedStaffTeamMemberSchema = StaffTeamMemberSchema.extend({ capabilities: FundedActiveStaffCapabilitiesSchema }).strict();
export const FundedStaffTeamPageSchema = StaffTeamPageSchema.extend({ members: z.array(FundedStaffTeamMemberSchema).max(100) }).strict();
const FiniteFundingMicrosSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const FundingReasonSchema = z.object({ code: z.literal("FUNDING_APPROVAL"), ticket_ref: TicketReferenceSchema.optional() }).strict();
const FundingMutationShape = { operation_id: z.uuid(), reason: FundingReasonSchema };
const FundingConfigureShape = {
    amount_micros: FiniteFundingMicrosSchema, day_micros: FiniteFundingMicrosSchema, week_micros: FiniteFundingMicrosSchema,
    starts_at: z.iso.datetime(), expires_at: z.iso.datetime(), funding_approval_ref: TicketReferenceSchema,
    ...FundingMutationShape
};
function finiteFundingWindow(value: { amount_micros: number; day_micros: number; week_micros: number; starts_at: string; expires_at: string }, context: z.RefinementCtx): void {
    const duration = Date.parse(value.expires_at) - Date.parse(value.starts_at);
    if (value.day_micros > value.week_micros || value.week_micros > value.amount_micros
        || !Number.isFinite(duration) || duration <= 0 || duration > 2678400000) {
        context.addIssue({ code: "custom", message: "Funding limits and window must be finite and ordered" });
    }
}
const FundedConfigureIntentSchema = z.object({ action: z.literal("ALLOWANCE_CONFIGURE"), ...FundingConfigureShape }).strict().superRefine(finiteFundingWindow);
const FundedRevokeIntentSchema = z.object({ action: z.literal("ALLOWANCE_REVOKE"), grant_id: z.uuid(), ...FundingMutationShape }).strict();
/** Decision 32: the Owner's allowance for a member. The revision is the one the page was looking at; the database's own is what the proof binds. */
const TeamAllowanceMemberShape = { target_staff_id: z.uuid(), expected_revision: RevisionSchema };
const TeamAllowanceConfigureIntentSchema = z.object({ action: z.literal("TEAM_ALLOWANCE_CONFIGURE"), ...TeamAllowanceMemberShape, ...FundingConfigureShape }).strict().superRefine(finiteFundingWindow);
const TeamAllowanceRevokeIntentSchema = z.object({ action: z.literal("TEAM_ALLOWANCE_REVOKE"), ...TeamAllowanceMemberShape, grant_id: z.uuid(), ...FundingMutationShape }).strict();
export type TeamAllowanceIntent = z.infer<typeof TeamAllowanceConfigureIntentSchema> | z.infer<typeof TeamAllowanceRevokeIntentSchema>;
export const FundedStaffActionIntentSchema = z.union([StaffActionIntentSchema, FundedConfigureIntentSchema, FundedRevokeIntentSchema, TeamAllowanceConfigureIntentSchema, TeamAllowanceRevokeIntentSchema]);
export const FundedStaffActionOptionsRequestSchema = z.object({ intent: FundedStaffActionIntentSchema }).strict();
export const FundedStaffActionVerifyRequestSchema = z.object({ intent: FundedStaffActionIntentSchema,
    challenge_handle: OpaqueHandleSchema, credential: WebAuthnAuthenticationCredentialSchema }).strict().superRefine(ceremonyBodyBound);
export const InternalAllowanceConfigureRequestSchema = z.object({ ...FundingConfigureShape, proof_handle: OpaqueHandleSchema }).strict().superRefine(finiteFundingWindow);
export const InternalAllowanceRevokeRequestSchema = z.object({ ...FundingMutationShape, proof_handle: OpaqueHandleSchema }).strict();
export const InternalAllowanceTargetParamsSchema = z.object({ grantId: z.uuid() }).strict();
export const TeamAllowanceConfigureRequestSchema = z.object({ expected_revision: RevisionSchema, ...FundingConfigureShape, proof_handle: OpaqueHandleSchema }).strict().superRefine(finiteFundingWindow);
export const TeamAllowanceRevokeRequestSchema = z.object({ expected_revision: RevisionSchema, ...FundingMutationShape, proof_handle: OpaqueHandleSchema }).strict();
export const TeamAllowanceRevokeParamsSchema = z.object({ staffId: z.uuid(), grantId: z.uuid() }).strict();
const TeamAllowanceMicrosSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const TeamAllowanceLogEntrySchema = z.object({
    kind: z.enum(["GIVEN", "TAKEN_BACK", "ENDED"]), subject_staff_id: z.uuid(), actor_staff_id: z.uuid().nullable(), at: z.string(),
    amount_micros: FiniteFundingMicrosSchema.optional(), day_micros: FiniteFundingMicrosSchema.optional(), week_micros: FiniteFundingMicrosSchema.optional(), expires_at: z.string().optional(),
    cause: z.enum(["STAFF_DISABLED", "ACCOUNT_ERASED", "OWNER_CHANGED"]).optional(), notice: z.enum(["NONE", "WAITING", "SENT", "FAILED"])
}).strict();
export const TeamAllowancePageSchema = z.object({
    limits: z.object({ maximum_grant_micros: FiniteFundingMicrosSchema, maximum_day_micros: FiniteFundingMicrosSchema, maximum_week_micros: FiniteFundingMicrosSchema, maximum_lifetime_ms: FiniteFundingMicrosSchema }).strict(),
    members: z.array(z.object({
        staff_id: z.uuid(), pseudonym: z.string().regex(/^staff-[0-9a-f]{32}$/u), is_owner: z.boolean(), revision: RevisionSchema,
        allowance: z.object({ grant_id: z.uuid(), amount_micros: FiniteFundingMicrosSchema, day_micros: FiniteFundingMicrosSchema, week_micros: FiniteFundingMicrosSchema,
            starts_at: z.string(), expires_at: z.string(), spent_micros: TeamAllowanceMicrosSchema }).strict().nullable()
    }).strict()).max(100),
    log: z.array(TeamAllowanceLogEntrySchema).max(100)
}).strict();
export type TeamAllowancePage = z.infer<typeof TeamAllowancePageSchema>;
export type InternalAllowanceIntent = z.infer<typeof FundedConfigureIntentSchema> | z.infer<typeof FundedRevokeIntentSchema>;
export type FundedStaffActionIntent = z.infer<typeof FundedStaffActionIntentSchema>;
export const fundedStaffContractInventory = Object.freeze({
    fundingPolicyVersion: 1 as const,
    routes: Object.freeze(["POST /v1/admin/internal-allowances", "DELETE /v1/admin/internal-allowances/{grantId}",
        "GET /v1/admin/team-allowances", "POST /v1/admin/team-allowances/{staffId}", "DELETE /v1/admin/team-allowances/{staffId}/{grantId}"] as const),
    resources: Object.freeze({ FundedStaffEnrollmentResponseSchema, SelectedStaffEnrollmentResponseSchema, FundedActiveStaffCapabilitiesSchema, FundedStaffActionSchema, FundedActionBindingSchema,
        FundedStaffElevationResponseSchema, FundedStaffTeamMemberSchema, FundedStaffTeamPageSchema,
        FundedStaffActionIntentSchema, FundedStaffActionOptionsRequestSchema, FundedStaffActionVerifyRequestSchema,
        InternalAllowanceConfigureRequestSchema, InternalAllowanceRevokeRequestSchema, InternalAllowanceTargetParamsSchema,
        TeamAllowanceConfigureRequestSchema, TeamAllowanceRevokeRequestSchema, TeamAllowanceRevokeParamsSchema, TeamAllowancePageSchema })
});
