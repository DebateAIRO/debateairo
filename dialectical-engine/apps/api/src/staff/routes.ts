import { parseCanonicalRegisterJson } from '@debateai/register';
import type { InternalAllowanceCommandState } from '@debateai/db';
import type { StaffInternalFundingApplication } from './internal-allowances.js';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteOptions } from 'fastify';
import type { z } from 'zod';
import * as contract from '@debateai/contract';
import type { ActionBinding, Reason, SecurityReceipt, StaffCapability, TeamLimitAuthority } from '@debateai/kernel';
import type { AuthSourceContext, StaffManagementRepository } from '@debateai/db';
import type { AuthenticatedSession, SessionApplication } from '../sessions.js';
import { exactStaffCookie, exactStaffCsrfPair, staffCookies, staffTokenHash, STAFF_COOKIE_NAME, STAFF_CSRF_COOKIE_NAME, STAFF_CSRF_HEADER, type StaffAccessApplication, type StaffAuthentication } from './access.js';
import { StaffAlertError, type StaffAlertIntentProducer, type StaffTargetInvitationTransport } from './alerts.js';
import type { StaffWebAuthnService } from './webauthn.js';
import { PublicationReviewRefusal } from '@debateai/serve';
import type { PublicationReviewIntent, PublicationReviewStaffService } from '../publication-review/staff.js';
import { canonicalTeamAllowanceActionBinding, isTeamAllowanceIntent, readTeamAllowanceState, registerTeamAllowanceRoutes, TeamAllowanceHttpError, type TeamAllowanceState } from './team-allowances.js';
import { canonicalPublicFlagBinding, isPublicFlagIntent, publicFlagQueueOf, type PublicFlagIntent, type PublicFlagStaffService } from '../public-flag.js';
import { canonicalPublicReviewBinding, isPublicReviewIntent, PublicReviewHttpError, registerPublicReviewRoutes, type PublicReviewIntent, type PublicReviewStaffService } from './public-review.js';
import { canonicalTeamLimitActionBinding, isTeamLimitIntent, registerTeamLimitRoutes, TeamLimitHttpError, type TeamLimitIntent, type TeamLimitStaffService } from './team-limit.js';
import { isPreviewBuyerIntent, PreviewBuyerHttpError, previewBuyerBinding, registerPreviewBuyerRoutes, type PreviewBuyerIntent, type PreviewBuyerStaffService } from './preview-buyers.js';
import { isRecoveryPermitIntent, RecoveryPermitHttpError, recoveryPermitBinding, registerRecoveryPermitRoutes, type RecoveryPermitIntent, type RecoveryPermitStaffService } from './recovery-permits.js';
import { FailedStepsHttpError, registerFailedStepRoutes, type FailedStepsStaffService } from './failed-steps.js';
import { AiCostHttpError, registerAiCostRoutes, type AiCostStaffService } from './ai-cost.js';
import { AiProblemsHttpError, registerAiProblemRoutes, type AiProblemsStaffService } from './ai-problems.js';
import { LateWorkHttpError, registerLateWorkRoutes, type LateWorkStaffService } from './late-work.js';
import { FailedTasksHttpError, registerFailedTaskRoutes, type FailedTasksStaffService } from './failed-tasks.js';
import { AiWorkReadHttpError, canonicalAiWorkReaderBinding, isAiWorkReaderIntent, registerAiWorkReadRoutes, type AiWorkReaderIntent, type AiWorkReadStaffService } from './ai-work-read.js';
import { canonicalHelpChatReaderBinding, HelpChatReadHttpError, isHelpChatReaderIntent, registerHelpChatReadRoutes, type HelpChatReaderIntent, type HelpChatReadStaffService } from './help-chat-read.js';
import { gateReopenBinding, GatesHttpError, isGateReopenIntent, registerGateRoutes, type GateReopenIntent, type GatesStaffService } from './gates.js';
import { registerToolsUnlockRoutes, TOOLS_UNLOCK_AUDIT_REFERENCE, ToolsUnlockHttpError, type ToolsUnlockStaffService } from './tools-unlock.js';
import { FailedTaskDoorHttpError, registerFailedTaskDoorRoutes, type FailedTaskDoorStaffService } from './failed-task-door.js';
import { isAuthorityFault } from '../authority-fault.js';
import { registerRightNowRoutes, RIGHT_NOW_ROUTE, RightNowHttpError, type RightNowStaffService } from './right-now.js';
import { registerTeamAlarmRoutes, TeamAlarmsHttpError, type TeamAlarmsStaffService } from './team-alarms.js';
export const staffAuthorizationPolicyInventory = Object.freeze([
    { route: 'GET /v1/admin/enrollment', auth: 'user', resource: 'staff-self', action: 'enrollment' },
    { route: 'POST /v1/admin/prerequisites/step-up', auth: 'user', resource: 'staff-self', action: 'prerequisite' },
    { route: 'POST /v1/admin/webauthn/registration/options', auth: 'user', resource: 'staff-self', action: 'registration-options' },
    { route: 'POST /v1/admin/webauthn/registration/verify', auth: 'user', resource: 'staff-self', action: 'registration-verify' },
    { route: 'POST /v1/admin/webauthn/elevation/options', auth: 'user', resource: 'staff-self', action: 'elevation-options' },
    { route: 'POST /v1/admin/webauthn/elevation/verify', auth: 'user', resource: 'staff-self', action: 'elevation-verify' },
    { route: 'POST /v1/admin/webauthn/action/options', auth: 'staff', resource: 'staff-self', action: 'action-options' },
    { route: 'POST /v1/admin/webauthn/action/verify', auth: 'staff', resource: 'staff-self', action: 'action-verify' },
    { route: 'GET /v1/admin/team', auth: 'staff', staffCapability: 'TEAM_READ', resource: 'staff-team', action: 'list' },
    { route: 'POST /v1/admin/team/invitations', auth: 'staff', staffCapability: 'TEAM_INVITE', resource: 'staff-team', action: 'invite' },
    { route: 'POST /v1/admin/team/invitations/find', auth: 'staff', staffCapability: 'TEAM_INVITE', resource: 'staff-team', action: 'invite-find' },
    { route: 'POST /v1/admin/team/invitations/accept/options', auth: 'user', resource: 'staff-invitation', action: 'accept-options' },
    { route: 'POST /v1/admin/team/invitations/accept/verify', auth: 'user', resource: 'staff-invitation', action: 'accept-verify' },
    { route: 'POST /v1/admin/team/invitations/accept', auth: 'user', resource: 'staff-invitation', action: 'accept' },
    { route: 'POST /v1/admin/owner-possession/options', auth: 'user', resource: 'owner-possession', action: 'options' },
    { route: 'POST /v1/admin/owner-possession/verify', auth: 'user', resource: 'owner-possession', action: 'verify' },
    { route: 'PATCH /v1/admin/team/{staffId}/grants', auth: 'staff', staffCapability: 'TEAM_GRANT', resource: 'staff-team', action: 'grant' },
    // The strict mode selects TEAM_DISABLE or EMERGENCY_DISABLE inside the handler.
    { route: 'POST /v1/admin/team/{staffId}/disable', auth: 'staff', resource: 'staff-team', action: 'disable' },
    { route: 'GET /v1/admin/audit', auth: 'staff', staffCapability: 'AUDIT_READ', resource: 'staff-audit', action: 'list' },
    { route: 'GET /v1/admin/publication-reviews', auth: 'staff', staffCapability: 'PUBLICATION_REVIEW', resource: 'staff-publication-review', action: 'list' },
    { route: 'GET /v1/admin/publication-reviews/{reviewRef}', auth: 'staff', staffCapability: 'PUBLICATION_REVIEW', resource: 'staff-publication-review', action: 'read' },
    { route: 'POST /v1/admin/publication-reviews/{reviewRef}/approve', auth: 'staff', staffCapability: 'PUBLICATION_REVIEW', resource: 'staff-publication-review', action: 'approve' },
    { route: 'POST /v1/admin/publication-reviews/{reviewRef}/refuse', auth: 'staff', staffCapability: 'PUBLICATION_REVIEW', resource: 'staff-publication-review', action: 'refuse' },
    { route: 'POST /v1/admin/internal-allowances', auth: 'staff', staffCapability: 'ALLOWANCE_WRITE', resource: 'staff-self', action: 'allowance-configure' },
    { route: 'DELETE /v1/admin/internal-allowances/{grantId}', auth: 'staff', staffCapability: 'ALLOWANCE_WRITE', resource: 'staff-self', action: 'allowance-revoke' },
    // Decision 32: the Owner's allowance for a member. ALLOWANCE_WRITE, which only the active Owner ever has; the database asks again.
    { route: 'GET /v1/admin/team-allowances', auth: 'staff', staffCapability: 'ALLOWANCE_WRITE', resource: 'staff-team', action: 'allowance-read' },
    { route: 'POST /v1/admin/team-allowances/{staffId}', auth: 'staff', staffCapability: 'ALLOWANCE_WRITE', resource: 'staff-team', action: 'allowance-give' },
    { route: 'DELETE /v1/admin/team-allowances/{staffId}/{grantId}', auth: 'staff', staffCapability: 'ALLOWANCE_WRITE', resource: 'staff-team', action: 'allowance-take-back' },
    // Decision 24: the team-limit authority is no capability, so each handler asks the database (0142's staff.authorize_action) itself.
    { route: 'GET /v1/admin/team-limit', auth: 'staff', resource: 'staff-team', action: 'read' },
    { route: 'POST /v1/admin/team-limit', auth: 'staff', resource: 'staff-team', action: 'set' },
    { route: 'POST /v1/admin/team-limit/partner/{staffId}', auth: 'staff', resource: 'staff-team', action: 'partner-grant' },
    { route: 'DELETE /v1/admin/team-limit/partner/{staffId}', auth: 'staff', resource: 'staff-team', action: 'partner-revoke' },
    { route: 'POST /v1/admin/team-limit/practice', auth: 'staff', resource: 'staff-team', action: 'practice-record' },
    // Decision 33: the same two accounts, the same rule.
    { route: 'GET /v1/admin/public-review', auth: 'staff', resource: 'staff-team', action: 'public-review-list' },
    { route: 'GET /v1/admin/public-review/{id}', auth: 'staff', resource: 'staff-team', action: 'public-review-read' },
    { route: 'POST /v1/admin/public-review/{id}/hide', auth: 'staff', resource: 'staff-team', action: 'public-review-hide' },
    { route: 'POST /v1/admin/public-review/{id}/step', auth: 'staff', resource: 'staff-team', action: 'public-review-step' },
    { route: 'GET /v1/admin/public-reports', auth: 'staff', resource: 'staff-team', action: 'public-report-queue' },
    { route: 'POST /v1/admin/public-reports/{id}/dismiss', auth: 'staff', resource: 'staff-team', action: 'public-report-dismiss' },
    // 0186: the preview's approved buyers. The Owner alone (TEAM_GRANT and the owner designation), asked inside each handler before anything is read.
    { route: 'GET /v1/admin/preview-buyers', auth: 'staff', resource: 'staff-team', action: 'preview-buyers-read' },
    { route: 'POST /v1/admin/preview-buyers/find', auth: 'staff', resource: 'staff-team', action: 'preview-buyers-find' },
    { route: 'POST /v1/admin/preview-buyers', auth: 'staff', resource: 'staff-team', action: 'preview-buyers-add' },
    { route: 'DELETE /v1/admin/preview-buyers/{ref}', auth: 'staff', resource: 'staff-team', action: 'preview-buyers-remove' },
    // 0188: the Owner's permit for a locked-out account. The Owner alone (TEAM_GRANT and the owner designation), asked inside each handler before anything is read.
    { route: 'GET /v1/admin/recovery-permits', auth: 'staff', resource: 'staff-team', action: 'recovery-permits-read' },
    { route: 'POST /v1/admin/recovery-permits/{ref}/approve', auth: 'staff', resource: 'staff-team', action: 'recovery-permits-approve' },
    { route: 'POST /v1/admin/recovery-permits/{ref}/refuse', auth: 'staff', resource: 'staff-team', action: 'recovery-permits-refuse' },
    // 0196: a public dig's last step that failed, and another try. The Owner alone (TEAM_GRANT and the owner designation), asked inside each handler before anything is read.
    { route: 'GET /v1/admin/failed-steps', auth: 'staff', resource: 'staff-team', action: 'failed-steps-read' },
    { route: 'POST /v1/admin/failed-steps/{dig}/retry', auth: 'staff', resource: 'staff-team', action: 'failed-steps-retry' },
    // The Owner's AI cost: a span of days and one debate. The Owner alone (TEAM_GRANT and the owner designation), asked inside each handler before anything is read.
    { route: 'GET /v1/admin/ai-cost', auth: 'staff', resource: 'staff-team', action: 'ai-cost-read' },
    { route: 'GET /v1/admin/ai-cost/debate/{ref}', auth: 'staff', resource: 'staff-team', action: 'ai-cost-debate-read' },
    { route: 'GET /v1/admin/ai-cost/expected', auth: 'staff', resource: 'staff-team', action: 'ai-cost-expected-read' },
    // The AI problems (0234): a span of days. The Owner or a member who may read AI work (0235), asked inside the database before anything is read.
    { route: 'GET /v1/admin/ai-problems', auth: 'staff', resource: 'staff-team', action: 'ai-problems-read' },
    // Every AI call of one debate (0236): a page of its calls. The Owner or a member who may read AI work (0235), asked inside the database before anything is read.
    { route: 'GET /v1/admin/ai-calls/{ref}', auth: 'staff', resource: 'staff-team', action: 'ai-calls-read' },
    // "Read this reply" (0235): one stored AI reply. The Owner or a member who may read AI work, asked inside the database, which also decides which replies may be opened.
    { route: 'POST /v1/admin/ai-work/{ref}/read', auth: 'staff', resource: 'staff-team', action: 'ai-work-read' },
    // Who may read AI work (0235): the Owner's list, a gift and a taking back with the key. The Owner alone (TEAM_GRANT and the owner designation), asked before anything is read.
    { route: 'GET /v1/admin/ai-work/readers', auth: 'staff', resource: 'staff-team', action: 'ai-work-readers-read' },
    { route: 'POST /v1/admin/ai-work/readers/{staffId}', auth: 'staff', resource: 'staff-team', action: 'ai-work-reader-give' },
    { route: 'DELETE /v1/admin/ai-work/readers/{staffId}', auth: 'staff', resource: 'staff-team', action: 'ai-work-reader-take-back' },
    // The help chat's saved conversations (0252): the list and an opening, for the Owner or a member the Owner allowed to read help chats,
    // asked inside the database before anything is read (an opening is written in the staff audit trail before the turns are handed out).
    { route: 'GET /v1/admin/help-chats', auth: 'staff', resource: 'staff-team', action: 'help-chats-read' },
    { route: 'POST /v1/admin/help-chats/{id}/read', auth: 'staff', resource: 'staff-team', action: 'help-chat-read' },
    // Who may read help chats (0252): the Owner's list, a gift and a taking back with the key. The Owner alone (TEAM_GRANT and the owner designation), asked before anything is read.
    { route: 'GET /v1/admin/help-chats/readers', auth: 'staff', resource: 'staff-team', action: 'help-chat-readers-read' },
    { route: 'POST /v1/admin/help-chats/readers/{staffId}', auth: 'staff', resource: 'staff-team', action: 'help-chat-reader-give' },
    { route: 'DELETE /v1/admin/help-chats/readers/{staffId}', auth: 'staff', resource: 'staff-team', action: 'help-chat-reader-take-back' },
    // The Owner's spending gates: every gate's state, and a re-open with the key. The Owner alone (TEAM_GRANT and the owner designation), asked inside each handler before any gate is asked.
    { route: 'GET /v1/admin/gates', auth: 'staff', resource: 'staff-team', action: 'gates-read' },
    { route: 'POST /v1/admin/gates/{gate}/reopen', auth: 'staff', resource: 'staff-team', action: 'gates-reopen' },
    // The stories and reports that did not finish (0242): the list, for the Owner or a member who may read AI work (0235), asked inside the
    // database before anything is read; and "Try again", the Owner alone (TEAM_GRANT and the owner designation), asked before anything is read.
    { route: 'GET /v1/admin/late-work', auth: 'staff', resource: 'staff-team', action: 'late-work-read' },
    { route: 'POST /v1/admin/late-work/{kind}/{item}/retry', auth: 'staff', resource: 'staff-team', action: 'late-work-retry' },
    // The debates and digs that did not finish (0257): the list and Reopen (one, or all with a code), for the Owner or a member who may
    // read AI work (0235), asked inside the database before anything is read or done.
    { route: 'GET /v1/admin/failed-tasks', auth: 'staff', resource: 'staff-team', action: 'failed-tasks-read' },
    { route: 'POST /v1/admin/failed-tasks/{run}/reopen', auth: 'staff', resource: 'staff-team', action: 'failed-task-reopen' },
    { route: 'POST /v1/admin/failed-tasks/reopen-code', auth: 'staff', resource: 'staff-team', action: 'failed-tasks-reopen-code' },
    { route: 'POST /v1/admin/failed-tasks/{run}/end', auth: 'staff', resource: 'staff-team', action: 'failed-task-end' },
    // The team tools' lock (0245): any active member with a current staff session reads it, and asks for the hour with a fresh key
    // touch; the database decides who may ask, inside the request.
    { route: 'GET /v1/admin/tools-unlock', auth: 'staff', resource: 'staff-self', action: 'tools-unlock-read' },
    { route: 'POST /v1/admin/tools-unlock', auth: 'staff', resource: 'staff-self', action: 'tools-unlock-request' },
    // The door to a failed task's content (0258): what it holds and one opening, for the Owner or a member who may read AI work while
    // it is offered, asked inside the database before anything is read; and the team alarms' list, under the late-work list's rule.
    { route: 'GET /v1/admin/failed-task-content/{run}', auth: 'staff', resource: 'staff-team', action: 'failed-task-content-read' },
    { route: 'POST /v1/admin/failed-task-content/{run}/{kind}/{item}/open', auth: 'staff', resource: 'staff-team', action: 'failed-task-content-open' },
    { route: 'GET /v1/admin/team-alarms', auth: 'staff', resource: 'staff-team', action: 'team-alarms-read' },
    { route: 'GET /v1/admin/right-now', auth: 'staff', resource: 'staff-team', action: 'right-now-read' }
] as const);
/** Explicit v2 composition only. No ready flags, command prepare/commit, or private content readers. */
export interface StaffHttpApplication {
    access: StaffAccessApplication;
    sessions: SessionApplication;
    repository: StaffManagementRepository;
    webauthn: Pick<StaffWebAuthnService, 'beginRegistration' | 'finishRegistration' | 'beginElevation' | 'finishElevation' | 'beginAction' | 'finishAction' | 'beginInvitationAcceptance' | 'finishInvitationAcceptance' | 'beginOwnerPossession' | 'finishOwnerPossession'>;
    intents: Pick<StaffAlertIntentProducer, 'mutation' | 'newInvitation' | 'enrollment'>;
    /** An address's blind index under the API's key, as sign-up and sign-in compute it; throws on a malformed address. */
    emailBlindIndex(address: string): Buffer;
    targetInvitationTransport?: StaffTargetInvitationTransport;
    funding?: StaffInternalFundingApplication;
    publicationReviews?: PublicationReviewStaffService;
    teamLimit?: TeamLimitStaffService;
    publicReview?: PublicReviewStaffService;
    publicFlags?: PublicFlagStaffService;
    /** 0186: the preview's approved buyers; absent off the preview and with billing off, where the routes answer 404. */
    previewBuyers?: PreviewBuyerStaffService;
    /** 0188: the asks to get back into an account that wait for the Owner; absent, the routes answer 404. */
    recoveryPermits?: RecoveryPermitStaffService;
    /** 0196: a public dig's last steps that failed, and another try; absent, the routes answer 404. */
    failedSteps?: FailedStepsStaffService;
    /** The Owner's AI cost reads; absent, the routes answer 404. */
    aiCost?: AiCostStaffService;
    /** The AI problems read (0234) and every AI call of one debate (0236), for the Owner or a reader; absent, the routes answer 404. */
    aiProblems?: AiProblemsStaffService;
    /** Late, not lost (0242): the stories and reports that did not finish, and the Owner's "Try again"; absent, the routes answer 404. */
    lateWork?: LateWorkStaffService;
    /** 0257: the debates and digs that did not finish, and Reopen; absent, the routes answer 404. */
    failedTasks?: FailedTasksStaffService;
    /** Reading the AIs' work (0235): "Read this reply" and the Owner's list of who may read; absent, the routes answer 404. */
    aiWork?: AiWorkReadStaffService;
    /** Reading the help chat's saved conversations (0252): the list, an opening and the Owner's list of who may read; absent, the routes answer 404. */
    helpChats?: HelpChatReadStaffService;
    /** The door to a failed task's content (0258): what it holds and one opening; absent, the routes answer 404. */
    failedTaskDoor?: FailedTaskDoorStaffService;
    /** The team alarms kept as rows (0258); absent, the route answers 404. */
    teamAlarms?: TeamAlarmsStaffService;
    rightNow?: RightNowStaffService;
    /** The Owner's spending gates (one port per gate socket of the preview's settings); absent off the preview, where the routes answer 404. */
    gates?: GatesStaffService;
    /** The key touch unlocks the team tools (0245): the member's note and root's request service; absent without the server's
     * STAFF_TOOLS_UNLOCK_SOCKET_PATH, where the routes answer 404 and the tools are unlocked by hand only, as before. */
    toolsUnlock?: ToolsUnlockStaffService;
    /** Early lock check before any key ceremony (not the authority: the alert producer and the DB guard
     * still check every mutation). Production passes the runtime's readiness; absent, only those run. */
    readiness?: Readonly<{ readIndependentAlertReadiness(): Promise<'READY' | 'UNAVAILABLE'> }>;
}
export interface StaffRouteTransport {
    sourceFor(request: FastifyRequest): AuthSourceContext;
    refreshedCookies(input: Readonly<{
        sessionToken: string;
        csrfToken: string | null;
    }>): readonly string[];
}
type RoutePolicy = (route: string) => Pick<RouteOptions, 'config'>;
class StaffHttpRefusal extends Error {
    constructor(readonly status: number, readonly code: string) { super(code); }
}
function refuse(): never { throw new StaffHttpRefusal(403, 'STAFF_REQUEST_REFUSED'); }
/** The database's own readiness refusal: staff.require_alert_operation RAISEs exactly this message with
 * the default SQLSTATE P0001 (row guard or the deferred COMMIT guard), e.g. readiness lapsed after the
 * request-time checks. It means "Team tools are locked", not a refused request. */
function lockedByDatabaseGuard(error: unknown): boolean {
    return error instanceof Error && (error as { code?: unknown }).code === 'P0001' && error.message === 'STAFF_ALERT_UNAVAILABLE';
}
/**
 * References the site writes on audit rows of its own, which a reason a person types may not carry: the Team page's audit list
 * names the row of an hour asked by a key touch by its reference (0245), so a typed ticket must never produce that name.
 */
const SITE_TICKET_REFERENCES: ReadonlySet<string> = new Set([TOOLS_UNLOCK_AUDIT_REFERENCE]);
/** True when the intent carries a person's reason whose ticket is one of the site's own references. */
export function typedReasonTakesSiteReference(intent: unknown): boolean {
    const reason = intent !== null && typeof intent === 'object' ? (intent as { reason?: unknown }).reason : undefined;
    const ticket = reason !== null && typeof reason === 'object' ? (reason as { ticket_ref?: unknown }).ticket_ref : undefined;
    return typeof ticket === 'string' && SITE_TICKET_REFERENCES.has(ticket);
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
    const result = schema.safeParse(value);
    if (!result.success)
        throw new StaffHttpRefusal(422, 'STAFF_INPUT_INVALID');
    return result.data;
}
function project<T>(schema: z.ZodType<T>, value: unknown): T {
    const result = schema.safeParse(value);
    if (!result.success)
        throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
    return result.data;
}
const ordinary = (base: AuthenticatedSession) => ({ userId: base.userId, ordinarySessionId: base.session.session_id });
const reason = (wire: z.infer<typeof contract.ReasonSchema>): Reason => ({ code: wire.code, ...(wire.ticket_ref === undefined ? {} : { ticketRef: wire.ticket_ref }) });
const receipt = (value: SecurityReceipt) => ({ operation_id: value.operationId, outcome: value.outcome, recorded_at: value.recordedAt.toISOString() });
/** Fixed field order + sorted sets make the proof independent of browser object/key ordering. */
export function canonicalStaffActionBinding(intent: Exclude<contract.StaffActionIntent, PublicationReviewIntent | TeamLimitIntent | PublicReviewIntent | PublicFlagIntent | PreviewBuyerIntent | RecoveryPermitIntent | GateReopenIntent | AiWorkReaderIntent | HelpChatReaderIntent>, auth: StaffAuthentication): ActionBinding {
    if (intent.action === 'CREDENTIAL_REGISTER') {
        const body = { action: intent.action, target_id: auth.context.userId, expected_revision: auth.context.grantRevision, operation_id: intent.operation_id };
        return { action: intent.action, targetId: auth.context.userId, expectedRevision: auth.context.grantRevision,
            operationId: intent.operation_id, bodySha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
    }
    const targetId = intent.action === 'TEAM_INVITE' ? intent.target_user_id : intent.target_staff_id;
    const body = { action: intent.action, target_id: targetId,
        ...('capabilities' in intent ? { capabilities: [...intent.capabilities].sort() } : { mode: intent.mode }),
        expected_revision: intent.expected_revision, operation_id: intent.operation_id,
        reason: { code: intent.reason.code, ...(intent.reason.ticket_ref === undefined ? {} : { ticket_ref: intent.reason.ticket_ref }) } };
    return { action: intent.action, targetId, expectedRevision: intent.expected_revision, operationId: intent.operation_id,
        bodySha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
}
/** The browser supplies only self business intent; state is produced by the guarded SQL reader. */
export function canonicalInternalAllowanceActionBinding(input: contract.InternalAllowanceIntent, state: InternalAllowanceCommandState): ActionBinding {
    const intent = parse(contract.FundedStaffActionIntentSchema, input);
    if (intent.action !== 'ALLOWANCE_CONFIGURE' && intent.action !== 'ALLOWANCE_REVOKE') refuse();
    const targetId = intent.action === 'ALLOWANCE_CONFIGURE' ? state.ownerRef : intent.grant_id;
    const body = {
        action: intent.action, target_id: targetId,
        ...(intent.action === 'ALLOWANCE_CONFIGURE' ? {
            amount_micros: intent.amount_micros, day_micros: intent.day_micros, week_micros: intent.week_micros,
            starts_at: new Date(intent.starts_at).toISOString(), expires_at: new Date(intent.expires_at).toISOString(),
            funding_approval_ref: intent.funding_approval_ref
        } : { owner_ref: state.ownerRef }),
        expected_revision: state.expectedRevision, policy_register_version: state.policyRegisterVersion,
        operation_id: intent.operation_id,
        reason: { code: intent.reason.code, ...(intent.reason.ticket_ref === undefined ? {} : { ticket_ref: intent.reason.ticket_ref }) }
    };
    return { action: intent.action, targetId, expectedRevision: state.expectedRevision, operationId: intent.operation_id,
        bodySha256: createHash('sha256').update(parseCanonicalRegisterJson(Buffer.from(JSON.stringify(body)))).digest('hex') };
}
function capability(intent: contract.FundedStaffActionIntent): StaffCapability | TeamLimitAuthority | null {
    if (intent.action === 'TEAM_LIMIT_SET' || intent.action === 'TEAM_PRACTICE_RECORD' || intent.action === 'PUBLIC_REVIEW_HIDE' || intent.action === 'PUBLIC_REVIEW_STEP' || intent.action === 'PUBLIC_REPORT_DISMISS') return 'TEAM_LIMIT_SET';
    if (intent.action === 'TEAM_LIMIT_PARTNER_GRANT' || intent.action === 'TEAM_LIMIT_PARTNER_REVOKE') return 'TEAM_GRANT';
    if (intent.action === 'ALLOWANCE_CONFIGURE' || intent.action === 'ALLOWANCE_REVOKE' || isTeamAllowanceIntent(intent)) return 'ALLOWANCE_WRITE';
    if (intent.action === 'PUBLICATION_REVIEW_APPROVE' || intent.action === 'PUBLICATION_REVIEW_REFUSE') return 'PUBLICATION_REVIEW';
    // 0186: both changes of the preview's buyers are the Owner's TEAM_GRANT, the action their proof is made under.
    if (isPreviewBuyerIntent(intent)) return 'TEAM_GRANT';
    // 0188: both decisions on an ask are the Owner's TEAM_GRANT, the action their proof is made under.
    if (isRecoveryPermitIntent(intent)) return 'TEAM_GRANT';
    // A gate's re-open is the Owner's TEAM_GRANT, the action its proof is made under.
    if (isGateReopenIntent(intent)) return 'TEAM_GRANT';
    // 0235: giving and taking back "may read AI work" are the Owner's TEAM_GRANT, the action their proof is made under.
    if (isAiWorkReaderIntent(intent)) return 'TEAM_GRANT';
    // 0252: giving and taking back "may read help chats" are the Owner's TEAM_GRANT, the action their proof is made under.
    if (isHelpChatReaderIntent(intent)) return 'TEAM_GRANT';
    return intent.action === 'CREDENTIAL_REGISTER' ? null : intent.action;
}
export function registerStaffRoutes(api: FastifyInstance, application: StaffHttpApplication | undefined, routePolicy: RoutePolicy, transport: StaffRouteTransport): void {
    async function current(base: AuthenticatedSession): Promise<void> {
        if (application?.sessions.assertCurrent === undefined)
            throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        await application.sessions.assertCurrent(base);
    }
    const auth = (request: FastifyRequest): StaffAuthentication => request.staffAuthentication ?? refuse();
    /** Team tools locked: refuse before a challenge is issued or a ceremony finished. DISABLE/OFFBOARD never call this. */
    async function requireUnlocked(): Promise<void> {
        if (application!.readiness !== undefined && await application!.readiness.readIndependentAlertReadiness() !== 'READY')
            throw new StaffAlertError('STAFF_ALERT_UNAVAILABLE');
    }
    async function actionAuthority(request: FastifyRequest, intent: contract.FundedStaffActionIntent): Promise<Readonly<{
        authentication: StaffAuthentication;
        binding: ActionBinding;
        allowanceState?: InternalAllowanceCommandState;
        memberState?: TeamAllowanceState;
    }>> {
        const authentication = auth(request), required = capability(intent);
        // Every reason a person types reaches the database through here (each change, its key ceremony and its final request).
        if (typedReasonTakesSiteReference(intent))
            throw new StaffHttpRefusal(422, 'STAFF_INPUT_INVALID');
        // Containment (TEAM_DISABLE = OFFBOARD, EMERGENCY_DISABLE = COMPROMISE, decision 33's hide, 0186's removal of a buyer and 0188's refusal of an ask)
        // stays available while locked, and so does the Owner's addition of a test-payment buyer (0191): the key proof alone, recorded with no alert.
        if (intent.action !== 'TEAM_DISABLE' && intent.action !== 'EMERGENCY_DISABLE' && intent.action !== 'PUBLIC_REVIEW_HIDE' && intent.action !== 'PREVIEW_BUYER_REMOVE'
            && intent.action !== 'PREVIEW_BUYER_ADD' && intent.action !== 'RECOVERY_PERMIT_REFUSE')
            await requireUnlocked();
        let binding: ActionBinding;
        let allowanceState: InternalAllowanceCommandState | undefined;
        let memberState: TeamAllowanceState | undefined;
        if (isTeamAllowanceIntent(intent)) {
            if (application!.funding === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
            await application!.funding.requireReady();
            // The authority first: the state a ceremony is bound to goes to nobody else.
            await application!.access.requireCapability(authentication, 'ALLOWANCE_WRITE');
            if (authentication.context.designation !== 'OWNER') refuse();
            memberState = await readTeamAllowanceState(application!.funding.allowances, authentication, intent);
            if (intent.action === 'TEAM_ALLOWANCE_CONFIGURE') await application!.funding.requireNewGrantPolicy(memberState.policyRegisterVersion);
            binding = canonicalTeamAllowanceActionBinding(intent, memberState);
        } else if (intent.action === 'ALLOWANCE_CONFIGURE' || intent.action === 'ALLOWANCE_REVOKE') {
            if (application!.funding === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
            await application!.funding.requireReady();
            allowanceState = await application!.funding.allowances.readSelfCommand(authentication.context,
                authentication.baseSession.tokenHash, intent.action === 'ALLOWANCE_REVOKE' ? intent.grant_id : null);
            if (authentication.context.designation !== 'OWNER' || allowanceState.ownerRef !== authentication.baseSession.ownerRef) refuse();
            // Side-by-side C17 review: a new grant needs this release's env policy to equal the sealed policy of the
            // version it is issued under (the one bound into the proof); a revoke names its grant's version and narrows.
            if (intent.action === 'ALLOWANCE_CONFIGURE') await application!.funding.requireNewGrantPolicy(allowanceState.policyRegisterVersion);
            binding = canonicalInternalAllowanceActionBinding(intent, allowanceState);
        } else if (intent.action === 'PUBLICATION_REVIEW_APPROVE' || intent.action === 'PUBLICATION_REVIEW_REFUSE') {
            if (application!.publicationReviews === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
            binding = await application!.publicationReviews.decisionBinding(authentication, intent);
        } else if (isTeamLimitIntent(intent)) {
            if (application!.teamLimit === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
            // The authority first: the state a ceremony is bound to goes to nobody else.
            await application!.access.requireCapability(authentication, required!);
            binding = canonicalTeamLimitActionBinding(intent, authentication.context.staffId,
                intent.action === 'TEAM_LIMIT_SET' ? await application!.teamLimit.repository.readCommand(authentication.context, authentication.baseSession.tokenHash) : null);
        } else if (isPublicFlagIntent(intent)) {
            if (application!.publicFlags === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
            await application!.access.requireCapability(authentication, required!);
            binding = canonicalPublicFlagBinding(intent);
        } else if (isPublicReviewIntent(intent)) {
            if (application!.publicReview === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
            // The authority first: the state a ceremony is bound to goes to nobody else.
            await application!.access.requireCapability(authentication, required!);
            binding = canonicalPublicReviewBinding(intent, await application!.publicReview.repository.readCommand(authentication.context, authentication.baseSession.tokenHash, intent.publication_ref));
        } else if (isPreviewBuyerIntent(intent)) {
            // The Owner first: whether an address has an account, and who is listed, goes to nobody else.
            await application!.access.requireCapability(authentication, 'TEAM_GRANT');
            if (authentication.context.designation !== 'OWNER') refuse();
            if (application!.previewBuyers === undefined) throw new PreviewBuyerHttpError(404, 'NOT_FOUND');
            binding = await previewBuyerBinding(application!.previewBuyers, authentication, intent);
        } else if (isRecoveryPermitIntent(intent)) {
            // The Owner first: which accounts asked goes to nobody else.
            await application!.access.requireCapability(authentication, 'TEAM_GRANT');
            if (authentication.context.designation !== 'OWNER') refuse();
            if (application!.recoveryPermits === undefined) throw new RecoveryPermitHttpError(404, 'NOT_FOUND');
            binding = await recoveryPermitBinding(application!.recoveryPermits, authentication, intent);
        } else if (isGateReopenIntent(intent)) {
            // The Owner first: the gates' state goes to nobody else. Then the gate is asked whether this halt may be re-opened now.
            await application!.access.requireCapability(authentication, 'TEAM_GRANT');
            if (authentication.context.designation !== 'OWNER') refuse();
            if (application!.gates === undefined) throw new GatesHttpError(404, 'NOT_FOUND');
            binding = await gateReopenBinding(application!.gates, authentication, intent);
        } else if (isAiWorkReaderIntent(intent)) {
            // The Owner first: who is on the team, and who may read AI work, goes to nobody else.
            await application!.access.requireCapability(authentication, 'TEAM_GRANT');
            if (authentication.context.designation !== 'OWNER') refuse();
            if (application!.aiWork === undefined) throw new AiWorkReadHttpError(404, 'NOT_FOUND');
            binding = canonicalAiWorkReaderBinding(intent);
        } else if (isHelpChatReaderIntent(intent)) {
            // The Owner first: who is on the team, and who may read help chats, goes to nobody else.
            await application!.access.requireCapability(authentication, 'TEAM_GRANT');
            if (authentication.context.designation !== 'OWNER') refuse();
            if (application!.helpChats === undefined) throw new HelpChatReadHttpError(404, 'NOT_FOUND');
            binding = canonicalHelpChatReaderBinding(intent);
        } else binding = canonicalStaffActionBinding(intent, authentication);
        await application!.access.assertCurrent(authentication);
        if (required !== null)
            await application!.access.requireCapability(authentication, required, binding);
        return { authentication, binding, ...(allowanceState === undefined ? {} : { allowanceState }), ...(memberState === undefined ? {} : { memberState }) };
    }
    async function scopedInvitation(request: FastifyRequest, handle: string) {
        const context = await application!.access.readInvitationContext(request.authenticatedSession!, handle);
        return context ?? refuse();
    }
    function route(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>): void {
        api.route({ method, url: path, ...routePolicy(`${method} ${path.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, '{$1}')}`), bodyLimit: 32768,
            handler: async (request, reply) => {
                try {
                    if (application === undefined)
                        throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
                    // No bearer in a URL, no search or implicit parameterized self lookup.
                    if (method !== 'GET' || path === '/v1/admin/enrollment')
                        parse(contract.StaffElevationOptionsRequestSchema, request.query);
                    await current(request.authenticatedSession!);
                    const result = await handler(request, reply);
                    await current(request.authenticatedSession!);
                    return result;
                }
                catch (error) {
                    if (error instanceof StaffHttpRefusal)
                        return reply.code(error.status).send({ error: error.code });
                    if (error instanceof TeamLimitHttpError || error instanceof TeamAllowanceHttpError || error instanceof PublicReviewHttpError || error instanceof PreviewBuyerHttpError || error instanceof RecoveryPermitHttpError || error instanceof FailedStepsHttpError || error instanceof AiCostHttpError || error instanceof AiProblemsHttpError || error instanceof AiWorkReadHttpError || error instanceof HelpChatReadHttpError || error instanceof GatesHttpError || error instanceof LateWorkHttpError || error instanceof FailedTasksHttpError || error instanceof ToolsUnlockHttpError || error instanceof FailedTaskDoorHttpError || error instanceof TeamAlarmsHttpError || error instanceof RightNowHttpError)
                        return reply.code(error.status).send({ error: error.code });
                    if (error instanceof PublicationReviewRefusal) {
                        const status = error.code === 'PUBLICATION_REVIEW_NOT_FOUND' ? 404
                            : error.code === 'PUBLICATION_REVIEW_OWN_DEBATE' || error.code === 'PUBLICATION_REVIEW_SAME_REVIEWER' ? 403
                            : error.code === 'PUBLICATION_REVIEW_UNAVAILABLE' ? 503 : 409;
                        return reply.code(status).send({ error: error.code });
                    }
                    // Team tools are locked: no fresh independent alert readiness for this action (no destination exposed).
                    if ((error instanceof StaffAlertError && error.code === 'STAFF_ALERT_UNAVAILABLE') || lockedByDatabaseGuard(error))
                        return reply.code(503).send({ error: 'STAFF_ALERT_UNAVAILABLE' });
                    if (error instanceof StaffAlertError || error instanceof Error && error.message === 'STAFF_UNAVAILABLE') {
                        return reply.code(503).send({ error: 'STAFF_UNAVAILABLE' });
                    }
                    // This read says only a real refusal as one: a check around it that could not be made is a passing fault.
                    if (`${method} ${path}` === RIGHT_NOW_ROUTE && isAuthorityFault(error))
                        return reply.code(503).send({ error: 'STAFF_UNAVAILABLE' });
                    return reply.code(403).send({ error: 'STAFF_REQUEST_REFUSED' });
                }
            } });
    }
    route('GET', '/v1/admin/enrollment', async (request) => {
        const base = request.authenticatedSession!, value = await application!.repository.readEnrollment({ ...ordinary(base), ordinaryTokenHash: base.tokenHash });
        if (value === null || value.user_id !== base.userId)
            refuse();
        return application!.funding === undefined ? project(contract.StaffEnrollmentResponseSchema, value)
          : project(contract.FundedStaffEnrollmentResponseSchema, {...value,funding_policy_version:1});
    });
    route('POST', '/v1/admin/prerequisites/step-up', async (request, reply) => {
        const input = parse(contract.StaffPrerequisiteStepUpRequestSchema, request.body);
        if (application!.sessions.stepUpStaffPrerequisite === undefined)
            throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        const controller = new AbortController();
        const abort = () => controller.abort();
        const closed = () => { if (!reply.raw.writableEnded) abort(); };
        request.raw.once('aborted', abort); reply.raw.once('close', closed);
        if (request.raw.aborted || reply.raw.destroyed) abort();
        let result: Awaited<ReturnType<NonNullable<SessionApplication['stepUpStaffPrerequisite']>>>;
        try {
          result = await application!.sessions.stepUpStaffPrerequisite({ session: request.authenticatedSession!, password: input.password, code: input.totp_code,
              ...(input.purpose === 'KEY_PREREGISTRATION' ? { purpose: input.purpose }
                  : { purpose: input.purpose, commandId: input.command_id, commandNonce: input.command_nonce }) }, transport.sourceFor(request), controller.signal);
          if (controller.signal.aborted) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        } finally { request.raw.removeListener('aborted', abort); reply.raw.removeListener('close', closed); }
        const base = await application!.sessions.authenticate(result.sessionToken, transport.sourceFor(request));
        if (base === null || base.userId !== request.authenticatedSession!.userId || base.session.session_id !== request.authenticatedSession!.session.session_id)
            refuse();
        request.authenticatedSession = base;
        request.cookieRefresh = { sessionToken: result.sessionToken, csrfToken: result.csrfToken };
        reply.header('set-cookie', transport.refreshedCookies(request.cookieRefresh));
        return project(contract.StaffPrerequisiteResponseSchema, { prerequisite_handle: result.prerequisiteHandle, expires_at: result.expiresAt.toISOString() });
    });
    route('POST', '/v1/admin/webauthn/registration/options', async (request) => {
        const input = parse(contract.StaffRegistrationOptionsRequestSchema, request.body), base = request.authenticatedSession!;
        await requireUnlocked();
        if ('prerequisite_handle' in input)
            return project(contract.StaffRegistrationOptionsResponseSchema, await application!.webauthn.beginRegistration(ordinary(base), { kind: 'PREREQUISITE', prerequisiteHandle: input.prerequisite_handle, operationId: randomUUID() }));
        const rawCookie = request.headers.cookie, staffToken = exactStaffCookie(rawCookie, STAFF_COOKIE_NAME);
        const csrf = exactStaffCsrfPair(request.headers[STAFF_CSRF_HEADER], exactStaffCookie(rawCookie, STAFF_CSRF_COOKIE_NAME));
        if (staffToken === null || csrf === null)
            refuse();
        const authentication = await application!.access.authenticate(base, staffToken);
        if (authentication === null || !await application!.access.verifyCsrf(authentication, csrf))
            refuse();
        request.staffAuthentication = authentication;
        const binding = canonicalStaffActionBinding({ action: 'CREDENTIAL_REGISTER', operation_id: input.operation_id }, authentication);
        if (await application!.access.readActionProof(authentication, input.proof_handle, binding) === null)
            refuse();
        return project(contract.StaffRegistrationOptionsResponseSchema, await application!.webauthn.beginRegistration(ordinary(base), { kind: 'STAFF_PROOF', context: authentication.context, proofHandle: input.proof_handle, binding, operationId: binding.operationId }));
    });
    route('POST', '/v1/admin/webauthn/registration/verify', async (request) => {
        const input = parse(contract.StaffRegistrationVerifyRequestSchema, request.body);
        await requireUnlocked();
        const result = await application!.webauthn.finishRegistration(ordinary(request.authenticatedSession!), input, application!.intents.enrollment, transport.sourceFor(request));
        return project(contract.StaffRegistrationResponseSchema, { receipt: receipt(result.receipt), credentialId: result.credentialId });
    });
    route('POST', '/v1/admin/webauthn/elevation/options', async (request) => {
        parse(contract.StaffElevationOptionsRequestSchema, request.body);
        return project(contract.StaffAuthenticationOptionsResponseSchema, await application!.webauthn.beginElevation(ordinary(request.authenticatedSession!)));
    });
    route('POST', '/v1/admin/webauthn/elevation/verify', async (request, reply) => {
        const input = parse(contract.StaffAuthenticationVerifyRequestSchema, request.body);
        const result = await application!.webauthn.finishElevation(ordinary(request.authenticatedSession!), input);
        const authentication = await application!.access.authenticate(request.authenticatedSession!, result.staffToken);
        if (authentication === null || authentication.context.staffId !== result.staffId)
            refuse();
        request.staffAuthentication = authentication;
        reply.header('set-cookie', [...transport.refreshedCookies(request.cookieRefresh!), ...staffCookies(result)]);
        return project(application!.funding === undefined ? contract.StaffElevationResponseSchema : contract.FundedStaffElevationResponseSchema, { staff_id: result.staffId, capabilities: [...result.capabilities], grant_revision: result.grantRevision, expires_at: result.expiresAt.toISOString() });
    });
    route('POST', '/v1/admin/webauthn/action/options', async (request) => {
        const { intent } = parse(application!.funding === undefined ? contract.StaffActionOptionsRequestSchema : contract.FundedStaffActionOptionsRequestSchema, request.body), { authentication, binding } = await actionAuthority(request, intent);
        return project(contract.StaffAuthenticationOptionsResponseSchema, await application!.webauthn.beginAction(authentication.context, binding));
    });
    route('POST', '/v1/admin/webauthn/action/verify', async (request) => {
        const input = parse(application!.funding === undefined ? contract.StaffActionVerifyRequestSchema : contract.FundedStaffActionVerifyRequestSchema, request.body), { authentication, binding } = await actionAuthority(request, input.intent);
        const result = await application!.webauthn.finishAction(authentication.context, binding, { challenge_handle: input.challenge_handle, credential: input.credential });
        return project(contract.StaffActionProofResponseSchema, { proof_handle: result.proofHandle, expires_at: result.proof.expiresAt.toISOString() });
    });
    route('GET', '/v1/admin/team', async (request) => {
        const query = parse(contract.StaffTeamQuerySchema, request.query), authentication = auth(request);
        await application!.access.requireCapability(authentication, 'TEAM_READ');
        return project(application!.funding === undefined ? contract.StaffTeamPageSchema : contract.FundedStaffTeamPageSchema, await application!.repository.readTeamPage({ context: authentication.context, ordinaryTokenHash: authentication.baseSession.tokenHash, limit: query.limit, ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }));
    });
    route('GET', '/v1/admin/audit', async (request) => {
        const query = parse(contract.StaffAuditQuerySchema, request.query), authentication = auth(request);
        await application!.access.requireCapability(authentication, 'AUDIT_READ');
        return project(contract.StaffAuditPageSchema, await application!.repository.readAuditPage({ context: authentication.context, ordinaryTokenHash: authentication.baseSession.tokenHash, limit: query.limit, ...(query.cursor === undefined ? {} : { cursor: query.cursor }) }));
    });
    // Decision 35: the Report button's queue. The same two accounts; a dismissal takes a passkey and waits while team tools are locked.
    route('GET', '/v1/admin/public-reports', async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const authentication = auth(request);
        await application!.access.requireCapability(authentication, 'TEAM_LIMIT_SET');
        const service = application!.publicFlags;
        if (service === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        return publicFlagQueueOf(service, await service.repository.readQueue(authentication.context, authentication.baseSession.tokenHash));
    });
    route('POST', '/v1/admin/public-reports/:id/dismiss', async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const flagId = parse(contract.PublicReviewPageSchema.shape.publication_ref, (request.params as { id?: unknown }).id);
        const input = parse(contract.PublicFlagDismissRequestSchema, request.body);
        const service = application!.publicFlags;
        if (service === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        const { authentication, binding } = await actionAuthority(request, { action: 'PUBLIC_REPORT_DISMISS', flag_id: flagId, outcome: input.outcome, operation_id: input.operation_id });
        const proof = await application!.access.readActionProof(authentication, input.proof_handle, binding);
        if (proof === null) throw new StaffHttpRefusal(403, 'STAFF_REQUEST_REFUSED');
        const alertIntent = await application!.intents.mutation({ event: 'PUBLIC_REVIEW_CHANGED', operationId: binding.operationId, keyUserId: authentication.context.userId, actorStaffId: authentication.context.staffId, subjectStaffId: authentication.context.staffId, reason: { code: 'SECURITY_RESPONSE' } });
        try {
            const done = await service.repository.close({ actor: authentication.context, proof, flagId, outcome: input.outcome, operationId: input.operation_id, alertIntent });
            return { operation_id: done.operationId, outcome: done.outcome, recorded_at: done.recordedAt.toISOString() };
        } catch (error) {
            const message = error instanceof Error ? error.message : '';
            if (message === 'PUBLIC_FLAG_ALREADY_DISMISSED') throw new StaffHttpRefusal(409, message);
            if (message === 'PUBLIC_REVIEW_PIECE_UNKNOWN') throw new StaffHttpRefusal(404, message);
            throw error;
        }
    });
    registerPublicReviewRoutes(route, () => application!.publicReview, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } }, actionAuthority);
    registerTeamLimitRoutes(route, () => application!.teamLimit, () => application!.access, () => application!.intents, auth, actionAuthority);
    registerTeamAllowanceRoutes(route, () => application!.funding, () => application!.access, () => application!.intents, auth, actionAuthority);
    registerPreviewBuyerRoutes(route, () => application!.previewBuyers, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } }, actionAuthority);
    registerRecoveryPermitRoutes(route, () => application!.recoveryPermits, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } }, actionAuthority);
    registerFailedStepRoutes(route, () => application!.failedSteps, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } });
    registerAiCostRoutes(route, () => application!.aiCost, () => application!.access, auth);
    registerAiProblemRoutes(route, () => application!.aiProblems, () => application!.access, auth);
    registerLateWorkRoutes(route, () => application!.lateWork, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } });
    registerFailedTaskRoutes(route, () => application!.failedTasks, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } });
    registerAiWorkReadRoutes(route, () => application!.aiWork, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } }, actionAuthority);
    registerHelpChatReadRoutes(route, () => application!.helpChats, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } }, actionAuthority);
    registerGateRoutes(route, () => application!.gates, () => application!.access, () => application!.intents, auth, actionAuthority);
    registerFailedTaskDoorRoutes(route, () => application!.failedTaskDoor, () => application!.access, () => application!.intents, auth,
        async () => { try { await requireUnlocked(); return true; } catch { return false; } });
    registerTeamAlarmRoutes(route, () => application!.teamAlarms, () => application!.access, auth);
    registerRightNowRoutes(route, () => application!.rightNow, auth);
    // Unlocked only with a fresh alert proof the runtime read now; with no readiness composed the tools never read as unlocked.
    registerToolsUnlockRoutes(route, () => application!.toolsUnlock, () => application!.access, auth,
        async () => application!.readiness !== undefined && await application!.readiness.readIndependentAlertReadiness() === 'READY');
    const reviewRef = (request: FastifyRequest): string => {
        const value = (request.params as { reviewRef?: unknown }).reviewRef;
        if (!contract.PublicationReviewQueueItemSchema.shape.review_ref.safeParse(value).success)
            throw new StaffHttpRefusal(404, 'PUBLICATION_REVIEW_NOT_FOUND');
        return value as string;
    };
    route('GET', '/v1/admin/publication-reviews', async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const authentication = auth(request);
        await application!.access.requireCapability(authentication, 'PUBLICATION_REVIEW');
        if (application!.publicationReviews === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        return project(contract.PublicationReviewQueuePageSchema, await application!.publicationReviews.list(authentication));
    });
    route('GET', '/v1/admin/publication-reviews/:reviewRef', async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const authentication = auth(request);
        await application!.access.requireCapability(authentication, 'PUBLICATION_REVIEW');
        if (application!.publicationReviews === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        return project(contract.PublicationReviewSnapshotSchema, await application!.publicationReviews.read(authentication, reviewRef(request)));
    });
    async function decideReview(request: FastifyRequest, action: 'PUBLICATION_REVIEW_APPROVE' | 'PUBLICATION_REVIEW_REFUSE') {
        const ref = reviewRef(request);
        let intent: PublicationReviewIntent;
        let proofHandle: string;
        if (action === 'PUBLICATION_REVIEW_APPROVE') {
            const input = parse(contract.PublicationReviewApproveRequestSchema, request.body);
            intent = { action, review_ref: ref, operation_id: input.operation_id };
            proofHandle = input.proof_handle;
        } else {
            const input = parse(contract.PublicationReviewRefuseRequestSchema, request.body);
            intent = { action, review_ref: ref, operation_id: input.operation_id, reason: input.reason };
            proofHandle = input.proof_handle;
        }
        const { authentication, binding } = await actionAuthority(request, intent);
        const proof = await application!.access.readActionProof(authentication, proofHandle, binding);
        if (proof === null) refuse();
        return project(contract.PublicationReviewDecisionResponseSchema,
            await application!.publicationReviews!.decide(authentication, intent, proof.proofId, binding));
    }
    route('POST', '/v1/admin/publication-reviews/:reviewRef/approve', request => decideReview(request, 'PUBLICATION_REVIEW_APPROVE'));
    route('POST', '/v1/admin/publication-reviews/:reviewRef/refuse', request => decideReview(request, 'PUBLICATION_REVIEW_REFUSE'));
    route('POST', '/v1/admin/team/invitations', async (request) => {
        const input = parse(contract.StaffInviteRequestSchema, request.body);
        const intent: contract.StaffActionIntent = { action: 'TEAM_INVITE', target_user_id: input.target_user_id, capabilities: input.capabilities,
            expected_revision: input.expected_revision, operation_id: input.operation_id, reason: input.reason };
        const { authentication, binding } = await actionAuthority(request, intent);
        const proof = await application!.access.readActionProof(authentication, input.proof_handle, binding);
        if (proof === null)
            refuse();
        if (application!.targetInvitationTransport === undefined)
            throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        const alertIntent = await application!.intents.mutation({ event: 'INVITE', operationId: binding.operationId, keyUserId: input.target_user_id,
            actorStaffId: authentication.context.staffId, subjectStaffId: null, reason: reason(input.reason) });
        const delivery = await application!.intents.newInvitation({ operationId: binding.operationId, targetUserId: input.target_user_id });
        await application!.access.requireCapability(authentication, 'TEAM_INVITE', binding);
        const result = await application!.repository.invite({ actor: authentication.context, proof, operationId: binding.operationId, reason: reason(input.reason), alertIntent,
            targetUserId: input.target_user_id, capabilities: [...input.capabilities].sort(), ...delivery });
        const issued = await application!.repository.readIssuedInvitation({ context: authentication.context, ordinaryTokenHash: authentication.baseSession.tokenHash, operationId: binding.operationId });
        if (issued === null)
            refuse();
        return project(contract.StaffInviteResponseSchema, { receipt: receipt(result), invitation_id: issued.invitationId, expires_at: issued.expiresAt.toISOString() });
    });
    // The account a typed address names, so that an invitation can be bound to its id. It asks what the invitation asks (the tools unlocked,
    // and TEAM_INVITE, which only the active Owner has) before anything is read, so nobody else learns whether an address has an account.
    // The address becomes its blind index and is dropped: it is in no row, no answer and no log. No account, and an account that is not
    // active, answer alike.
    route('POST', '/v1/admin/team/invitations/find', async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const authentication = auth(request);
        await requireUnlocked();
        await application!.access.requireCapability(authentication, 'TEAM_INVITE');
        const input = parse(contract.StaffInviteFindRequestSchema, request.body);
        let index: Buffer;
        try { index = application!.emailBlindIndex(input.address); }
        catch { throw new StaffHttpRefusal(422, 'STAFF_INPUT_INVALID'); }
        const account = await application!.repository.findAccount(index);
        if (account === null || !account.active)
            throw new StaffHttpRefusal(404, 'STAFF_INVITE_ACCOUNT_UNKNOWN');
        return project(contract.StaffInviteFindResponseSchema, { user_id: account.userId });
    });
    route('POST', '/v1/admin/team/invitations/accept/options', async (request) => {
        const input = parse(contract.StaffInvitationOptionsRequestSchema, request.body), context = await scopedInvitation(request, input.invitation_handle);
        await requireUnlocked();
        const options = await application!.webauthn.beginInvitationAcceptance(context, { invitationHandle: input.invitation_handle });
        return project(contract.StaffInvitationOptionsResponseSchema, { ...options, invitation_revision: context.invitationRevision });
    });
    route('POST', '/v1/admin/team/invitations/accept/verify', async (request) => {
        const input = parse(contract.StaffInvitationVerifyRequestSchema, request.body), context = await scopedInvitation(request, input.invitation_handle);
        await requireUnlocked();
        const result = await application!.webauthn.finishInvitationAcceptance(context, { invitationHandle: input.invitation_handle }, { challenge_handle: input.challenge_handle, credential: input.credential });
        return project(contract.StaffActionProofResponseSchema, { proof_handle: result.proofHandle, expires_at: result.proof.expiresAt.toISOString() });
    });
    route('POST', '/v1/admin/team/invitations/accept', async (request) => {
        const input = parse(contract.StaffInvitationAcceptRequestSchema, request.body), context = await scopedInvitation(request, input.invitation_handle);
        await requireUnlocked();
        if (context.invitationRevision !== input.expected_revision)
            refuse();
        const proof = await application!.repository.readInvitationProof({ context, ordinaryTokenHash: request.authenticatedSession!.tokenHash, proofHandleHash: staffTokenHash(input.proof_handle)! });
        if (proof === null)
            refuse();
        const purpose: Reason = { code: 'TEAM_ONBOARDING' };
        const alertIntent = await application!.intents.mutation({ event: 'ACCEPT', operationId: input.operation_id, keyUserId: context.targetUserId,
            actorStaffId: context.issuerStaffId, subjectStaffId: null, reason: purpose });
        return project(contract.SecurityReceiptSchema, receipt(await application!.repository.accept({ context, proof, operationId: input.operation_id, reason: purpose, alertIntent })));
    });
    route('POST', '/v1/admin/owner-possession/options', async (request) => {
        const input = parse(contract.OwnerPossessionOptionsRequestSchema, request.body);
        const context = await application!.access.readOwnerPossessionContext(request.authenticatedSession!, input.command_id, input.command_nonce, input.credential_id, input.prerequisite_handle);
        if (context === null)
            refuse();
        return project(contract.StaffAuthenticationOptionsResponseSchema, await application!.webauthn.beginOwnerPossession(context, { credentialId: input.credential_id, commandNonce: input.command_nonce, prerequisiteHandle: input.prerequisite_handle }));
    });
    route('POST', '/v1/admin/owner-possession/verify', async (request) => {
        const input = parse(contract.OwnerPossessionVerifyRequestSchema, request.body);
        const result = await application!.webauthn.finishOwnerPossession(ordinary(request.authenticatedSession!), input);
        return project(contract.OwnerPossessionResponseSchema, { receipt_id: result.receiptId, expires_at: result.expiresAt.toISOString() });
    });
    async function mutate(request: FastifyRequest, kind: 'GRANT' | 'DISABLE') {
        const { staffId } = parse(contract.StaffTargetParamsSchema, request.params);
        const input = kind === 'GRANT' ? parse(contract.StaffGrantRequestSchema, request.body) : parse(contract.StaffDisableRequestSchema, request.body);
        const intent: contract.StaffActionIntent = 'capabilities' in input
            ? { action: 'TEAM_GRANT', target_staff_id: staffId, capabilities: input.capabilities, expected_revision: input.expected_revision, operation_id: input.operation_id, reason: input.reason }
            : input.mode === 'OFFBOARD'
                ? { action: 'TEAM_DISABLE', target_staff_id: staffId, mode: input.mode, expected_revision: input.expected_revision, operation_id: input.operation_id, reason: input.reason }
                : { action: 'EMERGENCY_DISABLE', target_staff_id: staffId, mode: input.mode, expected_revision: input.expected_revision, operation_id: input.operation_id, reason: input.reason };
        const { authentication, binding } = await actionAuthority(request, intent), required = capability(intent) as 'TEAM_GRANT' | 'TEAM_DISABLE' | 'EMERGENCY_DISABLE';
        const proof = await application!.access.readActionProof(authentication, input.proof_handle, binding);
        if (proof === null)
            refuse();
        const keyUserId = await application!.repository.readMutationTarget({ context: authentication.context, ordinaryTokenHash: authentication.baseSession.tokenHash, targetStaffId: staffId, capability: required });
        if (keyUserId === null)
            refuse();
        const alertIntent = await application!.intents.mutation({ event: kind, operationId: binding.operationId, keyUserId,
            actorStaffId: authentication.context.staffId, subjectStaffId: staffId, reason: reason(input.reason) });
        await application!.access.requireCapability(authentication, required, binding);
        const common = { actor: authentication.context, proof, operationId: binding.operationId, reason: reason(input.reason), alertIntent, targetStaffId: staffId };
        const result = 'capabilities' in input ? await application!.repository.grant({ ...common, capabilities: [...input.capabilities].sort() })
            : await application!.repository.disable({ ...common, mode: input.mode });
        return project(contract.SecurityReceiptSchema, receipt(result));
    }
    route('PATCH', '/v1/admin/team/:staffId/grants', request => mutate(request, 'GRANT'));
    route('POST', '/v1/admin/team/:staffId/disable', request => mutate(request, 'DISABLE'));
    async function mutateAllowance(request: FastifyRequest, action: 'ALLOWANCE_CONFIGURE' | 'ALLOWANCE_REVOKE') {
        if (application!.funding === undefined) throw new StaffHttpRefusal(503, 'STAFF_UNAVAILABLE');
        const configure = action === 'ALLOWANCE_CONFIGURE' ? parse(contract.InternalAllowanceConfigureRequestSchema, request.body) : null;
        const revoke = action === 'ALLOWANCE_REVOKE' ? parse(contract.InternalAllowanceRevokeRequestSchema, request.body) : null;
        const intent: contract.InternalAllowanceIntent = configure !== null
            ? { action: 'ALLOWANCE_CONFIGURE', amount_micros: configure.amount_micros, day_micros: configure.day_micros,
                week_micros: configure.week_micros, starts_at: configure.starts_at, expires_at: configure.expires_at,
                funding_approval_ref: configure.funding_approval_ref, operation_id: configure.operation_id, reason: configure.reason }
            : { action: 'ALLOWANCE_REVOKE', grant_id: parse(contract.InternalAllowanceTargetParamsSchema, request.params).grantId,
                operation_id: revoke!.operation_id, reason: revoke!.reason };
        const { authentication, binding, allowanceState } = await actionAuthority(request, intent);
        if (allowanceState === undefined) refuse();
        const proof = await application!.access.readActionProof(authentication, (configure ?? revoke)!.proof_handle, binding);
        if (proof === null) refuse();
        const purpose = reason(intent.reason);
        const alertIntent = await application!.intents.mutation({ event: action === 'ALLOWANCE_CONFIGURE' ? 'ALLOWANCE_CONFIGURED' : 'ALLOWANCE_REVOKED',
            operationId: binding.operationId, keyUserId: authentication.context.userId, actorStaffId: authentication.context.staffId,
            subjectStaffId: authentication.context.staffId, reason: purpose });
        await application!.access.requireCapability(authentication, 'ALLOWANCE_WRITE', binding);
        const common = { ...allowanceState, actor: authentication.context, proof, operationId: binding.operationId, reason: purpose, alertIntent };
        const result = intent.action === 'ALLOWANCE_CONFIGURE'
            ? await application!.funding.allowances.configure({ ...common, amountMicros: intent.amount_micros, dayMicros: intent.day_micros,
                weekMicros: intent.week_micros, startsAt: new Date(intent.starts_at), expiresAt: new Date(intent.expires_at), fundingApprovalRef: intent.funding_approval_ref })
            : await application!.funding.allowances.revoke({ ...common, grantId: intent.grant_id });
        return project(contract.SecurityReceiptSchema, receipt(result));
    }
    route('POST', '/v1/admin/internal-allowances', request => mutateAllowance(request, 'ALLOWANCE_CONFIGURE'));
    route('DELETE', '/v1/admin/internal-allowances/:grantId', request => mutateAllowance(request, 'ALLOWANCE_REVOKE'));

}
